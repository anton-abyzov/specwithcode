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
  ProjectId,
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
import { makeLayer, mintView } from "./BundleViewHttp.ts";
import { zipLayout } from "./zipLayout.ts";
import { canonicalBlobStore, zipRange, readBlobs } from "./ZipWriter.ts";
const commonHeaders = {
  "cache-control": "private, no-store, no-transform",
  "x-robots-tag": "noindex, nofollow",
  vary: "Sec-Fetch-Dest",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
  "x-content-type-options": "nosniff",
  "x-dns-prefetch-control": "off",
  "referrer-policy": "no-referrer",
};
const refused = { ...commonHeaders, "content-security-policy": "sandbox; default-src 'none'" };
async function empty(
  response: Response,
  status: number,
  headers: Record<string, string> = refused,
) {
  expect(response.status).toBe(status);
  expect(Object.fromEntries(response.headers)).toEqual(headers);
  expect(await response.text()).toBe("");
}
const wrapperFields = (base: string) => ({
  ...commonHeaders,
  "content-type": "text/html; charset=utf-8",
  "content-security-policy": `default-src 'none'; style-src 'unsafe-inline'; frame-src ${site}${base}f/; frame-ancestors 'self' studio://app studio-dev://app; base-uri 'none'; form-action 'none'`,
});
const entryFields = (base: string, mime: string, scripts = false, disposition = "inline") => {
  const f = site + base + "f/";
  const on = `sandbox allow-scripts; default-src 'none'; script-src ${f} 'unsafe-inline'; style-src ${f} 'unsafe-inline'; img-src ${f} data: blob:; media-src ${f} data: blob:; font-src ${f} data: blob:; connect-src ${f}; form-action 'none'; base-uri 'none'; frame-src 'none'; worker-src 'none'; object-src 'none'; frame-ancestors 'self' studio://app studio-dev://app`;
  const off = `sandbox; default-src 'none'; script-src 'none'; style-src ${f} 'unsafe-inline'; img-src ${f} data: blob:; media-src ${f} data: blob:; font-src ${f} data: blob:; connect-src ${f}; form-action 'none'; base-uri 'none'; frame-src 'none'; worker-src 'none'; object-src 'none'; frame-ancestors 'self' studio://app studio-dev://app`;
  const svg =
    "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self' studio://app studio-dev://app";
  return {
    ...commonHeaders,
    "access-control-allow-origin": "null",
    "content-type": mime,
    "content-disposition": disposition,
    "content-security-policy": mime === "image/svg+xml" ? svg : scripts ? on : off,
  };
};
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
  "a.png",
  "dir/café 1.bin",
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
  const state = { now, own: false, deleted: false, lookups: 0, reads: [] as string[] };
  const store = BundleStore.of({
    get: (requested) => {
      state.lookups++;
      return state.deleted || requested !== id
        ? Effect.fail(new ShareBundleError({ code: "not_found", message: "hidden" }))
        : Effect.succeed({
            manifest: structuredClone(manifest),
            local: state.own
              ? {
                  origin: "own" as const,
                  source: {
                    projectId: ProjectId.make("synthetic"),
                    items: [],
                    choices: { addBack: [], remove: [], includeFlagged: [] },
                  },
                  exclusions: {},
                  findings: {},
                  scan: { checked: 0, partlyChecked: 0, notCheckedBinary: 0, notCheckedBudget: 0 },
                }
              : {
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
  const app = Layer.mergeAll(
    makeLayer(Effect.sync(() => state.now)),
    layerBrowserApiCors,
    layerHttpCompression,
  ).pipe(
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
  return {
    manifest,
    base,
    enabled,
    state,
    request,
    now,
    signed,
    blobPath,
    folder,
    directory: NodePath.join(dir, "userdata", "share-bundles"),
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
  check(async ({ base, request, state }) => {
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
      await empty(await request(base + "f/" + path, dest), 404);
      await empty(await request(base + "?open=" + path), 404);
    }
    for (const path of ["%2e", "%2e%2e/x", "%", "%ff"])
      await empty(await request(base + "?open=" + path), 404);
    expect(state.lookups).toBe(0);
    const wrapper = await request(base + "?open=a.pdf");
    expect(wrapper.status).toBe(200);
    expect(Object.fromEntries(wrapper.headers)).toEqual(wrapperFields(base));
    const html = await wrapper.text();
    expect(html).not.toContain("sandbox=");
    await empty(await request(base, {}, "HEAD"), 200, wrapperFields(base));
    expect(html).toContain('src="' + site + base + 'f/a.pdf"');
    const path = "dir/100%252F%20%23%26.txt";
    expect(html).toContain('href="' + site + base + "?open=" + path + '"');
    expect(await (await request(base + "f/" + path + "?v=2", dest)).text()).toBe(
      "dir/100%2F #&.txt" + payload,
    );
    const redirect = await request(base + "f/" + path, { "sec-fetch-dest": "document" });
    await empty(redirect, 302, { ...refused, location: site + base + "?open=" + path });
    for (const value of ["worker", "sharedworker", "serviceworker", "object", "embed", undefined]) {
      await empty(await request(base + "f/a.pdf", value ? { "sec-fetch-dest": value } : {}), 403);
    }
    for (const method of ["POST", "OPTIONS", "DELETE"])
      for (const suffix of ["", "f/a.pdf", "zip"]) {
        await empty(await request(base + suffix, dest, method), 405, {
          ...refused,
          allow: "GET, HEAD",
        });
      }
  }),
);
it.live(
  "binds script consent to one signed prefix and keeps SVG inert",
  check(async ({ base, enabled, request }) => {
    for (const ext of ["js", "mjs", "cjs", "wasm"]) {
      const file = "f/a." + ext;
      await empty(await request(base + file, dest), 403);
      expect(await (await request(enabled + file, dest)).text()).toBe("a." + ext + payload);
      await empty(await request(base + file, dest), 403);
    }
  }),
);
it.live(
  "streams PDF, MP4, WebM and MP3 with exact headers, HEAD, If-Range and 416",
  check(async ({ manifest, request, base }) => {
    const etag = '"' + manifest.rootHash + '"';
    for (const [path, mime] of [
      ["a.pdf", "application/pdf"],
      ["a.mp4", "video/mp4"],
      ["a.webm", "video/webm"],
      ["a.mp3", "audio/mpeg"],
    ] as const) {
      const url = base + "f/" + path;
      const text = path === "a.pdf" ? payload : path + payload;
      const headers = {
        ...entryFields(base, mime),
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
    await empty(await request(base + "f/empty.pdf", { ...dest, range: "bytes=0-" }), 416, {
      ...entryFields(base, "application/pdf"),
      etag,
      "accept-ranges": "bytes",
      "content-length": "0",
      "content-range": "bytes */0",
    });
    for (const range of ["bytes=3-2", "bytes=0-1,3-4", "items=0-1", "garbage"]) {
      const full = await request(base + "f/a.pdf", { ...dest, range });
      expect(full.status).toBe(200);
      expect(Object.fromEntries(full.headers)).toEqual({
        ...entryFields(base, "application/pdf"),
        etag,
        "accept-ranges": "bytes",
        "content-length": "10",
      });
      expect(await full.text()).toBe(payload);
    }
  }),
);
it.live(
  "sends exact whole and partial zip bytes under gzip and touches only intersecting blobs",
  check(async ({ manifest, request, base, signed, state, blobPath, directory }) => {
    const layout = zipLayout(manifest, signed);
    const canonical = await canonicalBlobStore(directory, blobPath);
    const expected = Buffer.concat(
      await Array.fromAsync(zipRange(layout, readBlobs(canonical.blobPath))),
    );
    const member = layout.members[1]!;
    const start = member.dataOffset;
    const headers = {
      ...commonHeaders,
      "content-security-policy": "sandbox; default-src 'none'",
      "content-type": "application/zip",
      "content-disposition": `attachment; filename="Report.zip"; filename*=UTF-8''Report.zip`,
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
    await empty(bad, 416, {
      ...headers,
      "content-range": "bytes */" + expected.length,
      "content-length": "0",
    });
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
      expect(Object.fromEntries(response.headers)).toEqual(refused);
      expect(await response.text()).toBe("");
    };
    await missing(base.replace(".0.", ".1."));
    await missing(mintView(manifest, "received", false, now - 43_200_001).relativeUrl);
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
  check(async ({ manifest, blobPath, request, base, folder }) => {
    const path = blobPath(manifest.entries[1]!.sha256);
    const shard = NodePath.dirname(path);
    const original = shard + "-old";
    const entry = await request(base + "f/a.pdf", dest);
    expect(entry.status).toBe(200);
    expect(await entry.text()).toBe(payload);
    const zip = await request(base + "zip", {}, "HEAD");
    expect(zip.status).toBe(200);
    await NodeFSP.rename(folder, folder + "-old");
    await NodeFSP.symlink(folder + "-old", folder, "junction");
    for (const suffix of ["", "f/a.pdf", "zip"])
      await empty(await request(base + suffix, dest), 404);
    await NodeFSP.unlink(folder);
    await NodeFSP.rename(folder + "-old", folder);
    expect(await (await request(base + "f/a.pdf", dest)).text()).toBe(payload);
    await NodeFSP.rename(path, path + ".original");
    await NodeFSP.symlink(path + ".original", path);
    await empty(await request(base + "f/a.pdf", dest), 404);
    await empty(await request(base + "zip"), 404);
    await NodeFSP.unlink(path);
    await NodeFSP.rename(path + ".original", path);
    await NodeFSP.rename(shard, original);
    await NodeFSP.symlink(original, shard, "junction");
    await empty(await request(base + "f/a.pdf", dest), 404);
    await empty(await request(base + "zip"), 404);
  }),
);
it.live(
  "pins own and received CSP and filenames for every entry class",
  check(async ({ request, base, enabled, state, manifest, now }) => {
    const own = mintView(manifest, "own", false, now).relativeUrl;
    for (const [prefix, path, mime, disposition] of [
      [base, "index.html", "text/html; charset=utf-8", "inline"],
      [enabled, "index.html", "text/html; charset=utf-8", "inline"],
      [enabled, "a.svg", "image/svg+xml", "inline"],
      [enabled, "a.js", "text/javascript; charset=utf-8", "inline"],
      [base, "a.xml", "text/plain; charset=utf-8", "inline"],
      [base, "a.png", "image/png", "inline"],
      [
        base,
        "a.bin",
        "application/octet-stream",
        `attachment; filename="a.bin"; filename*=UTF-8''a.bin`,
      ],
      [
        base,
        "dir/café 1.bin",
        "application/octet-stream",
        `attachment; filename="caf_ 1.bin"; filename*=UTF-8''caf%C3%A9%201.bin`,
      ],
      [own, "index.html", "text/html; charset=utf-8", "inline"],
    ] as const) {
      state.own = prefix === own;
      const response = await request(
        prefix + "f/" + path.split("/").map(encodeURIComponent).join("/"),
        dest,
      );
      expect(response.status).toBe(200);
      expect(Object.fromEntries(response.headers)).toEqual({
        ...entryFields(prefix, mime, prefix !== base, disposition),
        etag: '"' + manifest.rootHash + '"',
        "content-length": String(Buffer.byteLength(path + payload)),
      });
      expect(await response.text()).toBe(path + payload);
    }
    const wrapper = await request(own);
    expect(Object.fromEntries(wrapper.headers)).toEqual(wrapperFields(own));
    expect(await wrapper.text()).not.toContain("sandbox=");
  }),
);
it.live(
  "serves a seek at 11 h 59 min and refuses it at 12 h 1 min",
  check(async ({ state, base, request, manifest, now }) => {
    const seek = () => request(base + "f/a.pdf", { ...dest, range: "bytes=9-" });
    state.now = now + 719 * 60_000;
    const last = await seek();
    expect(last.status).toBe(206);
    expect(Object.fromEntries(last.headers)).toEqual({
      ...entryFields(base, "application/pdf"),
      etag: '"' + manifest.rootHash + '"',
      "accept-ranges": "bytes",
      "content-length": "1",
      "content-range": "bytes 9-9/10",
    });
    expect(await last.text()).toBe("9");
    state.now = now + 721 * 60_000;
    await empty(await seek(), 404);
    expect(state.lookups).toBe(1);
  }),
);

it.live(
  "redirects only document requests to the wrapper",
  check(async ({ request, base }) => {
    const entry = base + "f/a.mp4?ignored";
    await empty(await request(entry, { "sec-fetch-dest": "document" }), 302, {
      ...refused,
      location: site + base + "?open=a.mp4",
    });
    for (const destination of ["iframe", "video", "empty"]) {
      const response = await request(entry, { "sec-fetch-dest": destination });
      expect(response.status).toBe(200);
      expect(response.headers.has("location")).toBe(false);
      expect(await response.text()).toBe("a.mp4" + payload);
    }
    await empty(await request(entry), 403);
  }),
);
