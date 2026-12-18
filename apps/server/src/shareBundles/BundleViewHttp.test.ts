// @effect-diagnostics nodeBuiltinImport:off -- disposable signed files and synthetic fixture.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it, vi } from "@effect/vitest";
import * as NodeHttpPlatform from "@effect/platform-node/NodeHttpPlatform";
import {
  ShareBundleId,
  ShareBundleError,
  type ShareBundleManifest,
  shareEntryTypeOf,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Clock from "effect/Clock";
import { HttpRouter } from "effect/http";
import * as Media from "../assets/MediaFile.ts";
import * as ServerConfig from "../config.ts";
import { layerBrowserApiCors, layerHttpCompression } from "../http.ts";
import { BundleStore, shareBundleRootHash } from "./BundleStore.ts";
import { canonicalJson, signedBytes } from "./BundleSigning.ts";
import { layer, mintView } from "./BundleViewHttp.ts";
import { zipLayout } from "./zipLayout.ts";
import { zipRange, readBlobs } from "./ZipWriter.ts";
import { commonHeaders, entryHeaders, wrapperHeaders } from "./bundlePolicy.ts";
import { bundleType } from "./bundleTypes.ts";

const site = "https://backend.example";
const payload = "0123456789";
const files = [
  "index.html",
  "a.pdf",
  "a.mp3",
  "a.webm",
  "a.mp4",
  "a.js",
  "a.mjs",
  "a.cjs",
  "a.wasm",
  "a.svg",
  "a.bin",
  "a.xml",
  "dir/100%2F #&.txt",
  "large.mp4",
  "empty.pdf",
];
async function fixture(now: number) {
  const temp = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "bundle-http-"));
  const actual = NodePath.join(temp, "actual");
  const dir = NodePath.join(temp, "linked");
  await NodeFSP.mkdir(actual);
  await NodeFSP.symlink(actual, dir, "junction");
  const id = ShareBundleId.make("a".repeat(32));
  const folder = NodePath.join(dir, "userdata", "share-bundles", "bundles", id);
  await NodeFSP.mkdir(folder, { recursive: true });
  const entries = [];
  const blobPath = (hash: string) =>
    NodePath.join(dir, "userdata", "share-bundles", "blobs", hash.slice(0, 2), hash);
  for (const path of files) {
    const bytes = Buffer.from(
      path === "large.mp4"
        ? payload.repeat(200000)
        : path === "empty.pdf"
          ? ""
          : path === "a.pdf"
            ? payload
            : path + payload,
    );
    const sha256 = NodeCrypto.createHash("sha256").update(bytes).digest("hex");
    await NodeFSP.mkdir(NodePath.dirname(blobPath(sha256)), { recursive: true });
    await NodeFSP.writeFile(blobPath(sha256), bytes);
    entries.push({
      path,
      type: shareEntryTypeOf(path),
      size: bytes.length,
      sha256,
      crc32: NodeZlib.crc32(bytes).toString(16).padStart(8, "0"),
      role: "original" as const,
    });
  }
  const manifest: ShareBundleManifest = {
    id,
    entries,
    version: 1,
    title: "Report",
    createdAt: "2026-12-18T00:00:00.000Z",
    startPage: "index.html",
    rootHash: shareBundleRootHash(entries),
  };
  const pair = NodeCrypto.generateKeyPairSync("ed25519");
  const signed = Buffer.from(
    canonicalJson({
      ...manifest,
      publicKey: pair.publicKey.export({ type: "spki", format: "der" }).toString("base64"),
      signature: NodeCrypto.sign(null, signedBytes(manifest), pair.privateKey).toString("base64"),
    }),
  );
  await NodeFSP.writeFile(NodePath.join(folder, "persi-share.json"), signed);
  const state = { deleted: false, lookups: 0, reads: [] as string[] };
  const store = BundleStore.of({
    get: (requested) => {
      state.lookups++;
      return state.deleted || requested !== id
        ? Effect.fail(new ShareBundleError({ code: "not_found", message: "hidden" }))
        : Effect.succeed({
            manifest: structuredClone(manifest),
            local: {
              origin: "received" as const,
              importedAt: manifest.createdAt,
              signerFingerprint: "fixture",
            },
          });
    },
    put: () => Effect.die("write"),
    remove: () => Effect.die("delete"),
    list: Effect.succeed([]),
    blobPath: (hash) => {
      state.reads.push(hash);
      return blobPath(hash);
    },
  });
  const app = Layer.mergeAll(layer, layerBrowserApiCors, layerHttpCompression).pipe(
    Layer.provide(Layer.succeed(BundleStore, store)),
    Layer.provide(ServerConfig.layerTest(dir, dir)),
    Layer.provideMerge(NodeHttpPlatform.layer),
    Layer.provide(NodeServices.layer),
  );
  const { handler, dispose } = HttpRouter.toWebHandler(app, { disableLogger: true });
  const base = mintView(manifest, "received", false, now).relativeUrl;
  const enabled = mintView(manifest, "received", true, now).relativeUrl;
  const request = (path: string, headers: Record<string, string> = {}, method = "GET") =>
    handler(
      new Request(site + path, {
        method,
        headers: {
          host: "backend.example",
          origin: "studio://app",
          "x-forwarded-proto": "https",
          "accept-encoding": "gzip",
          ...headers,
        },
      }),
    );
  const view = {
    wrapper: site + base.slice(0, -1),
    files: site + base.slice(0, -1),
    origin: "received",
    permission: "copy",
    runScripts: false,
    appAncestors: "'self' studio://app studio-dev://app",
  } as const;
  return {
    manifest,
    base,
    enabled,
    state,
    request,
    view,
    now,
    signed,
    blobPath,
    close: async () => {
      await dispose();
      await NodeFSP.rm(temp, { recursive: true, force: true });
    },
  };
}
const check = (run: (f: Awaited<ReturnType<typeof fixture>>) => Promise<void>) => () =>
  Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    yield* Effect.promise(async () => {
      const f = await fixture(now);
      try {
        await run(f);
      } finally {
        await f.close();
      }
    });
  });
const dest = { "sec-fetch-dest": "iframe" };
it.live(
  "contains the frame, decodes paths once and refuses malformed inputs before lookup",
  check(async ({ base, request, view, state }) => {
    for (const path of [
      "dir%2Fa.pdf",
      "a%5Cb",
      "a%00",
      "a//b",
      "con.txt",
      "x%3Ay",
      "bad%20",
      "a%2Fb",
    ]) {
      expect((await request(base + "f/" + path, dest)).status, path).toBe(404);
      expect((await request(base + "?open=" + path)).status).toBe(404);
    }
    for (const path of ["%2e", "%2e%2e/x", "%", "%ff"])
      expect((await request(base + "?open=" + path)).status).toBe(404);
    expect(state.lookups).toBe(0);
    const wrapper = await request(base + "?open=a.pdf");
    expect(wrapper.status).toBe(200);
    expect(Object.fromEntries(wrapper.headers)).toEqual(wrapperHeaders(view));
    const html = await wrapper.text();
    expect(html).toContain('sandbox=""');
    expect(html).toContain('src="' + site + base + 'f/a.pdf"');
    const path = "dir/100%252F%20%23%26.txt";
    expect(html).toContain('href="' + site + base + "?open=" + path + '"');
    expect(await (await request(base + "f/" + path + "?v=2", dest)).text()).toBe(
      "dir/100%2F #&.txt" + payload,
    );
    const redirect = await request(base + "f/" + path, { "sec-fetch-dest": "document" });
    expect(redirect.status).toBe(302);
    expect(redirect.headers.get("location")).toBe(site + base + "?open=" + path);
    for (const headers of [{}, { "sec-fetch-dest": "worker" }])
      expect((await request(base + "f/a.pdf", headers)).status).toBe(403);
    for (const method of ["POST", "OPTIONS", "DELETE"]) {
      const response = await request(base, dest, method);
      expect(response.status).toBe(405);
      expect(response.headers.get("allow")).toBe("GET, HEAD");
    }
  }),
);
it.live(
  "binds script consent to one signed prefix and keeps SVG inert",
  check(async ({ base, enabled, request }) => {
    for (const ext of ["js", "mjs", "cjs", "wasm"]) {
      const file = "f/a." + ext;
      expect((await request(base + file, dest)).status).toBe(403);
      expect(await (await request(enabled + file, dest)).text()).toBe("a." + ext + payload);
      expect((await request(base + file, dest)).status).toBe(403);
    }
    const svg = await request(enabled + "f/a.svg", dest);
    expect(svg.headers.get("content-security-policy")).not.toContain("allow-scripts");
    expect(await svg.text()).toBe("a.svg" + payload);
    const unknown = await request(base + "f/a.bin", dest);
    expect(unknown.headers.get("content-disposition")).toBe("attachment");
    expect(await unknown.text()).toBe("a.bin" + payload);
  }),
);
it.live(
  "streams PDF, MP4, WebM and MP3 with exact headers, HEAD, If-Range and 416",
  check(async ({ manifest, request, base, view }) => {
    const etag = '"' + manifest.rootHash + '"';
    for (const path of ["a.pdf", "a.mp4", "a.webm", "a.mp3"]) {
      const url = base + "f/" + path;
      const text = path === "a.pdf" ? payload : path + payload;
      const headers = {
        ...entryHeaders(view, bundleType(path, false, "copy")),
        etag,
        "accept-ranges": "bytes",
      };
      const part = await request(url, { ...dest, range: "bytes=1-3", "if-range": etag });
      expect(part.status).toBe(206);
      expect(Object.fromEntries(part.headers)).toEqual({
        ...headers,
        "content-length": "3",
        "content-range": "bytes 1-3/" + text.length,
      });
      expect(await part.text()).toBe(text.slice(1, 4));
      const full = await request(url, { ...dest, range: "bytes=1-3", "if-range": '"old"' });
      expect(full.status).toBe(200);
      expect(Object.fromEntries(full.headers)).toEqual({
        ...headers,
        "content-length": String(text.length),
      });
      expect(await full.text()).toBe(text);
      const head = await request(url, { ...dest, range: "bytes=-1" }, "HEAD");
      expect(head.status).toBe(206);
      expect(head.headers.get("content-length")).toBe("1");
      expect(await head.text()).toBe("");
      const bad = await request(url, { ...dest, range: "bytes=500-" });
      expect(bad.status).toBe(416);
      expect(Object.fromEntries(bad.headers)).toEqual({
        ...headers,
        "content-length": "0",
        "content-range": "bytes */" + text.length,
      });
      expect(await bad.text()).toBe("");
    }
    expect((await request(base + "f/empty.pdf", { ...dest, range: "bytes=0-" })).status).toBe(416);
  }),
);
it.live(
  "sends exact whole and partial zip bytes under gzip and touches only intersecting blobs",
  check(async ({ manifest, request, base, signed, state, blobPath }) => {
    const layout = zipLayout(manifest, signed);
    const expected = Buffer.concat(await Array.fromAsync(zipRange(layout, readBlobs(blobPath))));
    const member = layout.members[1]!;
    const start = member.dataOffset;
    const headers = {
      ...commonHeaders,
      "content-type": "application/zip",
      "content-disposition": "attachment",
      "accept-ranges": "bytes",
      etag: '"' + manifest.rootHash + '"',
    };
    const part = await request(base + "zip", { range: `bytes=${start}-${start + 2}` });
    expect(part.status).toBe(206);
    expect(Object.fromEntries(part.headers)).toEqual({
      ...headers,
      "content-range": `bytes ${start}-${start + 2}/${expected.length}`,
      "content-length": "3",
    });
    expect(await part.text()).toBe("012");
    expect(new Set(state.reads)).toEqual(new Set([member.sha256]));
    const full = await request(base + "zip");
    expect(full.status).toBe(200);
    expect(Object.fromEntries(full.headers)).toEqual({
      ...headers,
      "content-length": String(expected.length),
    });
    expect(Buffer.from(await full.arrayBuffer()).equals(expected)).toBe(true);
    const bad = await request(base + "zip", { range: "bytes=" + expected.length + "-" });
    expect(bad.status).toBe(416);
    expect(bad.headers.get("content-range")).toBe("bytes */" + expected.length);
  }),
);
it.live(
  "closes the open descriptor on an abandoned request",
  check(async ({ request, base }) => {
    const spy = vi.spyOn(Media, "streamMediaFile");
    try {
      const response = await request(base + "f/large.mp4", dest);
      const reader = response.body!.getReader();
      const first = await reader.read();
      expect(first.value!.length).toBeLessThan(2000000);
      const handle = spy.mock.calls[0]![0].handle;
      expect(handle.fd).toBeGreaterThanOrEqual(0);
      await reader.cancel();
      await expect(handle.stat()).rejects.toMatchObject({ code: "EBADF" });
    } finally {
      spy.mockRestore();
    }
  }),
);
it.live(
  "gives one empty 404 for tampering, expiry, unknown, damaged and deleted bundles",
  check(async ({ base, request, state, manifest, now, blobPath }) => {
    const missing = async (path: string) => {
      const response = await request(path, dest);
      expect(response.status).toBe(404);
      expect(Object.fromEntries(response.headers)).toEqual(commonHeaders);
      expect(await response.text()).toBe("");
    };
    await missing(base.replace(".0.", ".1."));
    await missing(mintView(manifest, "received", false, now - 301000).relativeUrl);
    expect(state.lookups).toBe(0);
    await missing(
      mintView({ ...manifest, id: ShareBundleId.make("b".repeat(32)) }, "received", false, now)
        .relativeUrl,
    );
    await missing(mintView(manifest, "own", true, now).relativeUrl);
    await missing(base + "f/missing");
    await NodeFSP.truncate(blobPath(manifest.entries[1]!.sha256), 1);
    await missing(base + "f/a.pdf");
    await missing(base + "zip");
    state.deleted = true;
    for (const suffix of ["", "f/a.pdf", "zip"]) await missing(base + suffix);
  }),
);

it.live(
  "accepts a linked app home but refuses a linked blob shard for entries and zip",
  check(async ({ manifest, blobPath, request, base }) => {
    const path = blobPath(manifest.entries[1]!.sha256);
    const shard = NodePath.dirname(path);
    const original = shard + "-old";
    const entry = await request(base + "f/a.pdf", dest);
    expect(entry.status).toBe(200);
    expect(await entry.text()).toBe(payload);
    const zip = await request(base + "zip", {}, "HEAD");
    expect(zip.status).toBe(200);
    if (process.platform !== "win32") {
      await NodeFSP.rename(path, path + ".original");
      await NodeFSP.symlink(path + ".original", path);
      expect((await request(base + "f/a.pdf", dest)).status).toBe(404);
      expect((await request(base + "zip")).status).toBe(404);
      await NodeFSP.unlink(path);
      await NodeFSP.rename(path + ".original", path);
    }
    await NodeFSP.rename(shard, original);
    await NodeFSP.symlink(original, shard, "junction");
    expect((await request(base + "f/a.pdf", dest)).status).toBe(404);
    expect((await request(base + "zip")).status).toBe(404);
  }),
);
