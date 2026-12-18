// @effect-diagnostics nodeBuiltinImport:off -- disposable signed files and synthetic fixture.
import { ServerSecretStore } from "../auth/ServerSecretStore.ts";
import { zipLayout } from "./zipLayout.ts";
import { canonicalBlobStore, zipRange, readBlobs } from "./ZipWriter.ts";
import * as Viewer from "./BundleViewHttp.ts";
import * as NodeHttp from "node:http";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";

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
  type ShareBundleEntry,
  shareEntryTypeOf,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Fiber from "effect/Fiber";
import * as Clock from "effect/Clock";
import * as TestClock from "effect/testing/TestClock";
import * as Option from "effect/Option";
import { HttpRouter, HttpServerResponse, HttpServerRequest } from "effect/http";

import * as ServerConfig from "../config.ts";
import { layerBrowserApiCors, layerHttpCompression, layerUnloggedSignedRequests } from "../http.ts";
import { BundleStore, shareBundleRootHash } from "./BundleStore.ts";
import * as Signing from "./BundleSigning.ts";
import { canonicalJson, signedBytes } from "./BundleSigning.ts";
import { byFolder, wrapperDocument } from "./bundlePolicy.ts";
import { makeRoutes } from "./ShareLinkHttp.ts";
import * as NodeSqliteClient from "@specweave-studio/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as SqlClient from "effect/sql/SqlClient";
import migrate from "../persistence/Migrations/082_ShareGrantsAndEvents.ts";
import { BundleService } from "./BundleService.ts";
import { makeGrants } from "./Grants.ts";
import { makeStreamGate } from "./streamGate.ts";
import { linkSigner } from "./linkSigning.ts";
const site = "https://prod-0123456789abcdef.spec-weave.com";
const files = ["index.html", "a.bin", "empty.pdf"];
async function fixture(extra: number, large: boolean) {
  const temp = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "bundle-http-"));
  const actual = NodePath.join(temp, "actual");
  const dir = NodePath.join(temp, "linked");
  await NodeFSP.mkdir(actual);
  await NodeFSP.symlink(actual, dir, "junction");
  const id = ShareBundleId.make("a".repeat(32));
  const folder = NodePath.join(dir, "userdata", "share-bundles", "bundles", id);
  await NodeFSP.mkdir(folder, { recursive: true });
  const entries: ShareBundleEntry[] = [];
  const blobPath = (hash: string) =>
    NodePath.join(dir, "userdata", "share-bundles", "blobs", hash.slice(0, 2), hash);
  for (const path of files) {
    const bytes =
      large && path === "index.html"
        ? Buffer.alloc(16 * 1024 * 1024, 65)
        : large && path === "a.bin"
          ? Buffer.alloc(40960, 65)
          : Buffer.from(path === "empty.pdf" ? "" : path.repeat(300));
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
  // The extra rows share one empty blob and exercise the full wrapper route.
  for (let i = 0; i < extra; i++)
    entries.push({ ...entries[2]!, path: `資料 ${i % 8}/café & 🌍 ${i}.pdf` });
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
  const replacement = {
    ...manifest,
    id: ShareBundleId.make("b".repeat(32)),
    title: "Updated",
    replaces: id,
    entries: entries.slice(0, 1),
    rootHash: shareBundleRootHash(entries.slice(0, 1)),
  };
  const nextFolder = NodePath.join(NodePath.dirname(folder), replacement.id);
  await NodeFSP.mkdir(nextFolder);
  await NodeFSP.writeFile(
    NodePath.join(nextFolder, "persi-share.json"),
    canonicalJson({
      ...replacement,
      publicKey: pair.publicKey.export({ type: "spki", format: "der" }).toString("base64"),
      signature: NodeCrypto.sign(null, signedBytes(replacement), pair.privateKey).toString(
        "base64",
      ),
    }),
  );
  const pause = {
    enabled: false,
    waiting: Promise.withResolvers<void>(),
    release: Promise.withResolvers<void>(),
  };
  const store = BundleStore.of({
    get: (requested) =>
      requested !== id && requested !== replacement.id
        ? Effect.fail(new ShareBundleError({ code: "not_found", message: "missing" }))
        : Effect.gen(function* () {
            if (pause.enabled && requested === id) {
              pause.waiting.resolve();
              yield* Effect.promise(() => pause.release.promise);
            }
            return {
              manifest: structuredClone(requested === id ? manifest : replacement),
              local: {
                origin: "own" as const,
                source: {
                  projectId: ProjectId.make("synthetic"),
                  items: [],
                  choices: { addBack: [], remove: [], includeFlagged: [] },
                },
                exclusions: {},
                findings: {},
                scan: { checked: 0, partlyChecked: 0, notCheckedBinary: 0, notCheckedBudget: 0 },
              },
            };
          }),
    put: () => Effect.die("write"),
    remove: () => Effect.die("remove"),
    list: Effect.succeed([]),
    blobPath,
  });
  const layout = zipLayout(manifest, signed);
  const canonical = await canonicalBlobStore(
    NodePath.join(dir, "userdata", "share-bundles"),
    blobPath,
  );
  const archive = large
    ? Buffer.alloc(0)
    : Buffer.concat(await Array.fromAsync(zipRange(layout, readBlobs(canonical.blobPath))));
  return { manifest, store, dir, temp, archive, replacement, pause };
}
const setupWith = (extra: number, compare?: Parameters<typeof makeRoutes>[0], large = false) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(10 * 86400000);
    const clock = yield* Clock.Clock;
    const { manifest, store, dir, archive, replacement, pause } = yield* Effect.acquireRelease(
      Effect.promise(() => fixture(extra, large)),
      ({ temp }) => Effect.promise(() => NodeFSP.rm(temp, { recursive: true, force: true })),
    );
    const db = yield* Layer.build(NodeSqliteClient.layer({ filename: ":memory:" }));
    const sql = Context.get(db, SqlClient.SqlClient);
    yield* migrate.pipe(Effect.provide(db));
    const state = { origin: site as string | null, checks: 0, peer: "127.0.0.1", failAt: 0 };
    const signer = linkSigner(Buffer.alloc(32, 3));
    const sharing = makeGrants(sql, store, {
      gate: makeStreamGate(),
      origin: Effect.sync(() => {
        state.checks++;
        return state.failAt === state.checks ? null : state.origin;
      }),
      signer: Effect.succeed(signer),
    });
    const app = Layer.mergeAll(
      makeRoutes(compare),
      HttpRouter.middleware(
        (app) =>
          Effect.flatMap(HttpServerRequest.HttpServerRequest, (request) =>
            app.pipe(
              Effect.provideService(
                HttpServerRequest.HttpServerRequest,
                request.modify({ remoteAddress: Option.some(state.peer) }),
              ),
              Effect.provideService(Clock.Clock, clock),
            ),
          ),
        { global: true },
      ),
      HttpRouter.add("GET", "*", HttpServerResponse.text("SPA")),
      layerBrowserApiCors,
      layerHttpCompression,
      layerUnloggedSignedRequests,
    ).pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.succeed(BundleStore, store),
          Layer.mock(BundleService)({ sharing }),
          Layer.succeed(SqlClient.SqlClient, sql),
          Layer.mock(ServerSecretStore)({
            getOrCreateRandom: () => Effect.succeed(Buffer.alloc(32, 5)),
          }),
          ServerConfig.layerTest(dir, dir),
        ),
      ),
      Layer.provideMerge(NodeHttpPlatform.layer),
      Layer.provide(NodeServices.layer),
    );
    const { handler, dispose } = HttpRouter.toWebHandler(app, { disableLogger: true });
    yield* Effect.addFinalizer(() => Effect.promise(dispose));
    const request = (
      url: string,
      headers: Record<string, string> = {},
      method = "GET",
      body?: string | ReadableStream<Uint8Array>,
    ) =>
      Effect.promise(async () => {
        const response = await handler(
          new Request(url, {
            method,
            headers: {
              host: new URL(site).host,
              origin: "studio://app",
              "accept-encoding": "gzip",
              "x-forwarded-proto": "https",
              ...headers,
            },
            ...(body === undefined ? {} : { body, duplex: "half" }),
          }),
        );
        expect(response.headers.get("cache-control")).toBe("private, no-store, no-transform");
        expect(response.headers.has("content-encoding")).toBe(false);
        const bytes = Buffer.from(await response.arrayBuffer());
        return {
          status: response.status,
          headers: response.headers,
          bytes,
          text: bytes.toString(),
        };
      });
    const grant = (
      permission: "view" | "copy",
      channel: "private-link" | "public-link" = "public-link",
    ) =>
      sharing.grant({
        channel,
        permission,
        bundleId: manifest.id,
        confirmedTitle: manifest.title,
        rootHash: manifest.rootHash,
      });
    return {
      app,
      request,
      grant,
      state,
      archive,
      dir,
      sharing,
      sql,
      signer,
      replacement,
      pause,
      manifest,
    };
  });
const setup = setupWith(0);
const frame = { "sec-fetch-dest": "iframe" };
it.effect("shares inline entries through the sandbox only and hides disabled or stale links", () =>
  Effect.gen(function* () {
    const { request, grant, state, sharing, sql } = yield* setup;
    const link = yield* grant("view");
    const url = link.url!;
    const record = vi.spyOn(sharing.access, "recordAccess");
    const wrapper = yield* request(url);
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({ grantId: link.grant.grantId }),
      expect.any(String),
      expect.any(Number),
      "bytes",
      wrapper.bytes.length,
    );
    record.mockRestore();
    expect(wrapper.status).toBe(200);
    expect(wrapper.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(wrapper.text).toContain("not shown on a view link");
    expect(wrapper.text).not.toMatch(/Download zip|Open in Persi|<script/);
    expect((yield* request(url + "zip")).status).toBe(403);
    expect((yield* request(url + "f/a.bin", frame)).status).toBe(403);
    expect(yield* sql`SELECT kind FROM share_events WHERE kind='refused'`).toHaveLength(2);
    const file = url + "f/index.html";
    for (const dest of ["", "worker", "sharedworker", "serviceworker", "object", "embed"])
      expect((yield* request(file, dest ? { "sec-fetch-dest": dest } : {})).status).toBe(403);
    const entry = yield* request(file + "?v=2", frame);
    expect((yield* sharing.get(link.grant.grantId)).bytesSent).toBe(
      wrapper.bytes.length + entry.bytes.length,
    );
    expect(entry.text).toBe("index.html".repeat(300));
    expect(entry.headers.get("access-control-allow-origin")).toBe("null");
    expect(entry.headers.get("content-security-policy")).toContain("sandbox allow-scripts");
    expect(entry.headers.get("content-security-policy")).toContain("frame-ancestors 'self'");
    expect((yield* request(file, frame, "POST")).status).toBe(405);
    const missing = yield* request(site + "/s");
    expect(missing.status).toBe(404);
    for (const bad of [site + "/s/", site + "/s/no/", url.replace("/s/", "/s/b")])
      expect(yield* request(bad)).toEqual(missing);
    expect(yield* request(url, { host: "wrong.example" })).toEqual(missing);
    state.origin = null;
    expect(yield* request(url)).toEqual(missing);
    state.origin = site;
    yield* sharing.revoke(link.grant.grantId);
    expect(yield* request(url)).toEqual(missing);
    const second = yield* grant("copy");
    yield* sql`UPDATE share_grants SET expires_at=1`;
    expect(yield* request(second.url!)).toEqual(missing);
  }),
);
it.effect("keeps private unlocks out of copy actions, redirects and ZIP bytes", () =>
  Effect.gen(function* () {
    const { request, grant, archive, signer, sql } = yield* setup;
    const link = yield* grant("copy", "private-link");
    const url = link.url!;
    const form = yield* request(url);
    expect(form.headers.get("content-type")).toContain("text/html");
    expect(form.text).not.toMatch(/<script|iframe/);
    expect(form.headers.get("content-security-policy")).toBe(
      `default-src 'none'; style-src 'unsafe-inline'; form-action ${url}; frame-ancestors 'none'; base-uri 'none'`,
    );
    const post = (body: string) =>
      request(url, { "content-type": "application/x-www-form-urlencoded" }, "POST", body);
    expect((yield* post("x".repeat(4097))).status).toBe(413);
    expect((yield* post("passcode=wrong")).status).toBe(403);
    const ok = yield* post(new URLSearchParams({ passcode: link.passcode! }).toString());
    expect(ok.status).toBe(303);
    expect(ok.headers.get("location")).toBe(url);
    const cookie = ok.headers.get("set-cookie")!;
    expect(cookie).toContain(
      "; Path=" + new URL(url).pathname + "; HttpOnly; Secure; SameSite=Lax; Max-Age=43200",
    );
    const auth = { cookie: cookie.split(";")[0]! };
    const cookieValue = auth.cookie.split("=")[1]!;
    const unlock = signer.frame(link.grant.grantId, Number(cookieValue.split(".")[0]));
    expect(unlock).not.toBe(cookieValue);
    const wrapper = yield* request(url, auth);
    expect(wrapper.text).not.toContain(cookieValue);
    const copied = { cookie: "persi-share=" + unlock };
    expect((yield* request(url, copied)).text).toContain("<form");
    expect((yield* request(url + "zip", copied)).status).toBe(403);
    expect((yield* request(url + "u/" + cookieValue + "/f/index.html", frame)).status).toBe(403);
    expect(wrapper.text).toContain(url + "u/" + unlock + "/f/index.html");
    expect(wrapper.text).toContain('href="' + url + 'zip">Download zip');
    expect(wrapper.text).toContain(
      "studio://app/share?link=" + encodeURIComponent(url) + '">Open in Persi',
    );
    expect(wrapper.text).not.toContain('href="' + url + "u/");
    expect((yield* request(url + "f/index.html", { ...auth, ...frame })).status).toBe(403);
    const file = url + "u/" + unlock + "/f/index.html";
    expect((yield* request(file, frame)).status).toBe(200);
    const redirect = yield* request(file, { "sec-fetch-dest": "document" });
    expect(redirect.status).toBe(302);
    expect(redirect.headers.get("location")).toBe(url + "?open=index.html");
    const zip = url + "zip";
    expect((yield* request(zip)).status).toBe(403);
    expect((yield* request(zip, { "sec-fetch-dest": "document" })).status).toBe(302);
    expect(
      (yield* request(zip, { cookie: "persi-share=" + signer.unlock(link.grant.grantId, 1) }))
        .status,
    ).toBe(403);
    expect((yield* request(zip, auth, "HEAD")).status).toBe(200);
    const full = yield* request(zip, auth);
    expect(full.bytes).toEqual(archive);
    expect(full.headers.has("access-control-allow-origin")).toBe(false);
    const etag = full.headers.get("etag")!;
    expect(etag).toBe('"' + link.grant.rootHash + '"');
    const range = yield* request(zip, { ...auth, range: "bytes=4-111", "if-range": etag });
    expect(range.status).toBe(206);
    expect(range.bytes).toEqual(archive.subarray(4, 112));
    expect(
      (yield* request(zip, { ...auth, range: "bytes=4-111", "if-range": "W/" + etag })).bytes,
    ).toEqual(archive);
    expect((yield* request(zip, { ...auth, range: "bytes=999999-" })).status).toBe(416);
    const rows = JSON.stringify(yield* sql`SELECT * FROM share_events`);
    for (const secret of [unlock, url, link.passcode!]) expect(rows).not.toContain(secret);
  }),
);
it.effect("limits wrong tokens separately and refuses exhausted grants before responding", () =>
  Effect.gen(function* () {
    const { request, grant, sql } = yield* setup;
    const link = yield* grant("copy");
    const missing = yield* request(site + "/s/invalid/");
    const id = link.grant.grantId;
    for (const token of [id + "." + "0".repeat(64), linkSigner(Buffer.alloc(32, 8)).token(id)])
      expect(yield* request(site + "/s/" + token + "/")).toEqual(missing);
    for (let i = 3; i < 30; i++) expect((yield* request(site + "/s/invalid/")).status).toBe(404);
    const blocked = yield* request(site + "/s/invalid/");
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("retry-after")).toBe("600");
    yield* TestClock.adjust(1250);
    expect((yield* request(site + "/s/invalid/")).headers.get("retry-after")).toBe("599");
    expect((yield* request(link.url!)).status).toBe(200);
    yield* sql`UPDATE share_access_rollup SET bytes_sent=${5 * 1024 ** 3 - 1}`;
    expect((yield* request(link.url! + "zip")).status).toBe(429);
    expect((yield* request(link.url!)).status).toBe(429);
  }),
);
it.effect(
  "a move during validation stops the old response and preserves the URL for the replacement",
  () =>
    Effect.gen(function* () {
      const { request, grant, sharing, replacement, pause } = yield* setup;
      const link = yield* grant("copy");
      pause.enabled = true;
      const pending = yield* Effect.forkChild(request(link.url!));
      yield* Effect.promise(() => pause.waiting.promise);
      yield* sharing
        .moveGrant({
          grantId: link.grant.grantId,
          bundleId: replacement.id,
          rootHash: replacement.rootHash,
          confirmedTitle: replacement.title,
        })
        .pipe(Effect.ensuring(Effect.sync(() => pause.release.resolve())));
      const old = yield* Fiber.join(pending);
      expect(old.status).toBe(404);
      expect(old.bytes.length).toBe(0);
      expect((yield* request(link.url!)).text).toContain("Updated");
    }),
);
it.effect(
  "checks eligibility per bounded UTF-8 wrapper chunk and preserves every escaped row",
  () =>
    Effect.gen(function* () {
      const { request, grant, state, manifest } = yield* setupWith(2000);
      const link = yield* grant("view");
      const wrapper = link.url!.slice(0, -1);
      const expected = Buffer.from(
        Array.from(
          wrapperDocument(
            { wrapper, files: wrapper, origin: "own", runScripts: true, permission: "view" },
            manifest.title,
            [...manifest.entries].sort(byFolder),
            "index.html",
          ),
        ).join(""),
      );
      state.checks = 0;
      const response = yield* request(link.url!);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-length")).toBe(String(expected.length));
      expect(response.bytes.equals(expected)).toBe(true);
      expect(response.text).toContain("café &amp; 🌍 1999.pdf");
      // Four fixed checks cover request, grant, response and transfer admission.
      expect(state.checks).toBeGreaterThanOrEqual(4 + Math.ceil(expected.length / 32768));
      expect(state.checks).toBeLessThanOrEqual(4 + Math.ceil(expected.length / 16384));
    }),
);
it.effect("accounts only successful empty file GETs and enforces the daily budget", () =>
  Effect.gen(function* () {
    const { request, grant, sql, sharing } = yield* setup;
    const transfers = vi.spyOn(sharing.links.gate, "transfer");
    const link = yield* grant("view");
    const file = link.url! + "f/empty.pdf";
    const counts = sql`SELECT sum(files) AS files,sum(bytes_sent) AS bytes FROM share_access_rollup`;
    expect((yield* request(file, frame, "HEAD")).status).toBe(200);
    expect((yield* request(file, { "sec-fetch-dest": "document" })).status).toBe(302);
    expect((yield* request(file, { ...frame, range: "bytes=0-" })).status).toBe(416);
    expect((yield* request(file)).status).toBe(403);
    expect(yield* counts).toEqual([{ files: null, bytes: null }]);
    expect(transfers).not.toHaveBeenCalled();
    const empty = yield* request(file, frame);
    expect(empty.status).toBe(200);
    expect(empty.headers.get("content-length")).toBe("0");
    expect(empty.bytes.length).toBe(0);
    expect(yield* counts).toEqual([{ files: 1, bytes: 0 }]);
    const budget = 5 * 1024 ** 3;
    yield* sql`UPDATE share_access_rollup SET bytes_sent=${budget}`;
    expect((yield* request(file, frame)).status).toBe(429);
    expect((yield* request(file, frame, "HEAD")).status).toBe(200);
    expect(yield* counts).toEqual([{ files: 1, bytes: budget }]);
    expect(transfers).toHaveBeenCalledTimes(2);
  }),
);

const formHeaders = { "content-type": "application/x-www-form-urlencoded" };
it.effect("locks both wrapper and POST after five misses without setting a cookie", () =>
  Effect.gen(function* () {
    const { grant, request } = yield* setup;
    const link = yield* grant("copy", "private-link");
    const post = (code: string) =>
      request(link.url!, formHeaders, "POST", new URLSearchParams({ passcode: code }).toString());
    for (let i = 1; i <= 5; i++) expect((yield* post("wrong")).status).toBe(i === 5 ? 429 : 403);
    const correct = yield* post(link.passcode!);
    expect(correct.status).toBe(429);
    expect(correct.text).toContain("Too many attempts.");
    expect(correct.headers.has("retry-after")).toBe(false);
    expect((yield* request(link.url! + "zip", { range: "bytes=0-" })).status).toBe(403);
    expect(correct.headers.has("set-cookie")).toBe(false);
    expect((yield* request(link.url!)).status).toBe(429);
  }),
);
it.effect("refuses a busy hash and revocation during POST without issuing a cookie", () =>
  Effect.gen(function* () {
    const paused = Promise.withResolvers<boolean>();
    const ready = Promise.withResolvers<void>();
    let calls = 0;
    const { request, grant, sharing } = yield* setupWith(0, () => {
      if (++calls === 2) ready.resolve();
      return paused.promise;
    });
    const link = yield* grant("view", "private-link");
    const post = request(link.url!, formHeaders, "POST", "passcode=example");
    const a = yield* Effect.forkChild(post);
    const b = yield* Effect.forkChild(post);
    yield* Effect.promise(() => ready.promise);
    const pull = vi.fn((controller: ReadableStreamDefaultController<Uint8Array>) =>
      controller.close(),
    );
    const body = new ReadableStream({ pull }, { highWaterMark: 0 });
    const busy = yield* request(link.url!, formHeaders, "POST", body);
    expect(pull).not.toHaveBeenCalled();
    yield* sharing.revoke(link.grant.grantId);
    paused.resolve(true);
    expect(busy.status).toBe(503);
    expect(busy.headers.get("retry-after")).toBe("1");
    expect(busy.text).toContain("This share is busy.");
    expect(calls).toBe(2);
    expect(busy.headers.has("set-cookie")).toBe(false);
    for (const result of [yield* Fiber.join(a), yield* Fiber.join(b)]) {
      expect(result.status).toBe(404);
      expect(result.headers.has("set-cookie")).toBe(false);
    }
  }),
);
it.effect(
  "skips scrypt for an unlocked POST and caps fresh successes per client for 15 minutes",
  () =>
    Effect.gen(function* () {
      const compare = vi.fn(async () => true);
      const { request, grant } = yield* setupWith(0, compare);
      const link = yield* grant("copy", "private-link");
      const post = (headers: Record<string, string> = {}) =>
        request(link.url!, { ...formHeaders, ...headers }, "POST", "passcode=test");
      const cookie = (yield* post()).headers.get("set-cookie")!.split(";")[0]!;
      const repeat = yield* post({ cookie });
      expect(repeat.status).toBe(303);
      expect(repeat.headers.has("set-cookie")).toBe(false);
      expect(compare).toHaveBeenCalledTimes(1);
      for (let i = 1; i < 50; i++) expect((yield* post()).status).toBe(303);
      yield* TestClock.adjust(2500);
      const capped = yield* post();
      expect(capped.status).toBe(429);
      expect(capped.headers.get("retry-after")).toBe("898");
      expect(compare).toHaveBeenCalledTimes(50);
      expect((yield* post({ "cf-connecting-ip": "192.0.2.7" })).status).toBe(303);
      yield* TestClock.adjust("15 minutes");
      expect((yield* post()).status).toBe(303);
    }),
);
it.effect("requires a tunnel peer and rejects a frame prefix on a public link", () =>
  Effect.gen(function* () {
    const { request, grant, state } = yield* setup;
    const link = yield* grant("view");
    const missing = yield* request(site + "/s/no/");
    expect(yield* request(link.url! + "u/x/f/index.html", frame)).toEqual(missing);
    state.peer = "192.0.2.2";
    expect(yield* request(link.url!, { "cf-connecting-ip": "192.0.2.7" })).toEqual(missing);
  }),
);
it.effect("isolates wrapper and ZIP starts per grant from per-client entries and ranges", () =>
  Effect.gen(function* () {
    const { request, grant } = yield* setup;
    const url = (yield* grant("copy")).url!;
    for (let i = 0; i < 120; i++) expect((yield* request(url)).status).toBe(200);
    expect((yield* request(url)).status).toBe(429);
    expect(
      (yield* request(url, formHeaders, "POST", "passcode=test")).headers.get("retry-after"),
    ).toBe("60");
    expect((yield* request(url + "zip")).status).toBe(429);
    expect((yield* request((yield* grant("view")).url!)).status).toBe(200);
    const serve = vi.spyOn(Viewer, "serveBundle");
    try {
      for (const range of ["bytes=0-", "x", "bytes=0-3"])
        expect((yield* request(url + "zip", { range })).status).toBe(429);
      expect((yield* request(url + "zip", { range: "bytes=1-", "if-range": "stale" })).status).toBe(
        429,
      );
      expect(serve).not.toHaveBeenCalled();
    } finally {
      serve.mockRestore();
    }
    for (const range of ["bytes=-999999", "bytes=999999-"])
      expect((yield* request(url + "zip", { range })).status).toBe(429);
    expect((yield* request(url + "zip", { range: "bytes=1-" }, "HEAD")).status).toBe(429);
    expect((yield* request(url + "zip", { range: "bytes=1-3" })).status).toBe(206);
    const file = url + "f/index.html";
    for (let i = 0; i < 1193; i++)
      expect((yield* request(file, frame, i < 200 ? "GET" : "HEAD")).status).toBe(200);
    expect((yield* request(file, frame)).status).toBe(429);
    expect((yield* request(file, { ...frame, "cf-connecting-ip": "192.0.2.8" })).status).toBe(200);
    yield* TestClock.adjust("1 minute");
    expect((yield* request(file, frame)).status).toBe(200);
  }),
);
it.effect("denies a failed transfer.valid before either a streamed or empty access", () =>
  Effect.gen(function* () {
    const { request, grant, state, sql, sharing } = yield* setup;
    const url = (yield* grant("view")).url!;
    const gate = sharing.links.gate,
      transfer = gate.transfer;
    vi.spyOn(gate, "transfer").mockImplementationOnce((...args) =>
      transfer(...args).pipe(Effect.map((tx) => tx && { ...tx, valid: Effect.succeed(false) })),
    );
    expect((yield* request(url)).status).toBe(429);
    for (const path of ["index.html", "empty.pdf"]) {
      state.failAt = state.checks + 4;
      expect((yield* request(url + "f/" + path, frame)).status).toBe(404);
    }
    expect(yield* sql`SELECT * FROM share_access_rollup`).toHaveLength(0);
  }),
);
it.effect("checks ZIP saturation before serving and stops revoke during serveBundle", () =>
  Effect.gen(function* () {
    const { request, grant, sharing, sql } = yield* setup;
    const link = yield* grant("copy");
    yield* request(link.url!);
    yield* sql`UPDATE share_access_rollup SET bytes_sent=${5 * 1024 ** 3}`;
    const original = Viewer.serveBundle;
    const serve = vi.spyOn(Viewer, "serveBundle");
    try {
      expect((yield* request(link.url! + "zip")).status).toBe(429);
      expect((yield* request(link.url! + "zip", {}, "HEAD")).status).toBe(429);
      expect(serve).not.toHaveBeenCalled();
      yield* sql`UPDATE share_access_rollup SET bytes_sent=0`;
      serve.mockImplementationOnce((...args) =>
        original(...args).pipe(
          Effect.tap(() => sharing.revoke(link.grant.grantId).pipe(Effect.orDie)),
        ),
      );
      expect((yield* request(link.url! + "zip")).status).toBe(404);
      expect(serve).toHaveBeenCalledTimes(1);
    } finally {
      serve.mockRestore();
    }
  }),
);
it.effect("counts private frames as assets and stops them at unlock expiry", () =>
  Effect.gen(function* () {
    const { request, grant, signer, sharing } = yield* setup;
    const link = yield* grant("view", "private-link");
    const expiry = (yield* Clock.currentTimeMillis) + 1000;
    const file = link.url! + "u/" + signer.frame(link.grant.grantId, expiry) + "/f/index.html";
    for (let i = 0; i < 120; i++) expect((yield* request(link.url!, {}, "HEAD")).status).toBe(200);
    expect((yield* request(link.url!)).status).toBe(429);
    expect((yield* request(file, frame)).status).toBe(200);
    const gate = sharing.links.gate;
    const transfer = gate.transfer;
    vi.spyOn(gate, "transfer").mockImplementationOnce((...args) => {
      expect(args[7]).toBe(expiry);
      return transfer(...args).pipe(Effect.tap(() => TestClock.adjust(1000)));
    });
    expect((yield* request(file, frame)).status).toBe(404);
  }),
);
it.effect.each(["disabled", "expired", "unknown", "before", "cookie"])(
  "refuses POST without issuing an unlock on %s",
  (reason) =>
    Effect.gen(function* () {
      const pause = Promise.withResolvers<boolean>(),
        entered = Promise.withResolvers<void>();
      const compare = vi.fn(() => {
        entered.resolve();
        return pause.promise;
      });
      const { grant, request, state, signer, sql } = yield* setupWith(0, compare);
      const link = yield* grant("view", "private-link");
      const headers: Record<string, string> = { ...formHeaders };
      if (reason === "cookie")
        headers.cookie =
          "persi-share=" + signer.unlock(link.grant.grantId, yield* Clock.currentTimeMillis);
      if (reason === "before" || reason === "cookie") state.failAt = state.checks + 3;
      if (reason === "unknown") yield* sql`UPDATE share_grants SET passcode_hash=NULL`;
      const post = yield* Effect.forkChild(request(link.url!, headers, "POST", "passcode=test"));
      if (reason === "disabled" || reason === "expired") {
        yield* Effect.promise(() => entered.promise);
        if (reason === "disabled") state.origin = null;
        else yield* TestClock.setTime(link.grant.expiresAt);
      }
      pause.resolve(true);
      const result = yield* Fiber.join(post);
      expect(result.status).toBe(404);
      expect(result.headers.has("set-cookie")).toBe(false);
      expect(compare).toHaveBeenCalledTimes(reason === "expired" || reason === "disabled" ? 1 : 0);
    }),
);
it.effect("rechecks revoked metadata and redirects after serving and hides stopped admission", () =>
  Effect.gen(function* () {
    const { request, grant, sharing } = yield* setup;
    const missing = yield* request(site + "/s/no/");
    const original = Viewer.serveBundle;
    const serve = vi.spyOn(Viewer, "serveBundle");
    try {
      for (const [path, method, dest, status] of [
        ["zip", "HEAD", "iframe", 200],
        ["f/index.html", "HEAD", "iframe", 200],
        ["f/index.html", "GET", "document", 302],
      ] as const) {
        const link = yield* grant("copy");
        serve.mockImplementationOnce((...args) =>
          original(...args).pipe(
            Effect.tap((response) => {
              expect(response.status).toBe(status);
              return sharing.revoke(link.grant.grantId).pipe(Effect.orDie);
            }),
          ),
        );
        expect(yield* request(link.url! + path, { "sec-fetch-dest": dest }, method)).toEqual(
          missing,
        );
      }
      expect(serve).toHaveBeenCalledTimes(3);
    } finally {
      serve.mockRestore();
    }
    const gate = sharing.links.gate;
    const link = yield* grant("copy");
    vi.spyOn(gate, "transfer").mockImplementationOnce((ticket) => {
      gate.invalidate(ticket.id);
      return Effect.succeed(null);
    });
    expect(yield* request(link.url! + "f/index.html", frame)).toEqual(missing);
  }),
);
it.effect("destroys a backpressured Node socket on revoke and releases its file permit", () =>
  Effect.gen(function* () {
    const { app, grant, sharing } = yield* setupWith(0, undefined, true);
    const link = yield* grant("copy");
    const server = NodeHttp.createServer();
    const closed = Promise.withResolvers<void>();
    server.on("connection", (socket) => socket.once("close", () => closed.resolve()));
    yield* Layer.build(
      HttpRouter.serve(app, { disableListenLog: true, disableLogger: true }).pipe(
        Layer.provideMerge(NodeHttpServer.layer(() => server, { host: "127.0.0.1", port: 0 })),
      ),
    );
    const address = server.address();
    if (!address || typeof address === "string") return yield* Effect.die("No loopback port");
    const id = link.grant.grantId;
    const gate = sharing.links.gate;
    const transfer = gate.transfer;
    const aborted = vi.fn();
    vi.spyOn(gate, "transfer").mockImplementationOnce((...args) => {
      const abort = args[8];
      args[8] = () => {
        aborted();
        abort?.();
      };
      return transfer(...args);
    });
    const ready = Promise.withResolvers<NodeHttp.IncomingMessage>();
    yield* Effect.acquireRelease(
      Effect.sync(() =>
        NodeHttp.get(
          {
            host: "127.0.0.1",
            port: address.port,
            agent: false,
            path: new URL(link.url!).pathname + "f/index.html",
            headers: { ...frame, host: new URL(site).host, "x-forwarded-proto": "https" },
          },
          (response) => {
            response.pause();
            ready.resolve(response);
          },
        ).on("error", ready.reject),
      ),
      (req) =>
        Effect.sync(() => {
          req.destroy();
        }),
    );
    const response = yield* Effect.promise(() => ready.promise);
    expect(response.statusCode).toBe(200);
    expect(gate.occupied).toBe(1);
    yield* sharing.revoke(id);
    yield* Effect.promise(() => closed.promise);
    expect(aborted).toHaveBeenCalledTimes(1);
    expect(gate.occupied).toBe(0);
  }),
);
it.effect.each(["expiry", "invalidate"])("rechecks %s before a passcode comparison", (reason) =>
  Effect.gen(function* () {
    const compare = vi.fn(async () => true);
    const { request, grant, sharing } = yield* setupWith(0, compare);
    const link = yield* grant("view", "private-link");
    // A pull with highWaterMark zero proves the route is waiting for the form.
    const reading = Promise.withResolvers<ReadableStreamDefaultController<Uint8Array>>();
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          reading.resolve(controller);
        },
      },
      { highWaterMark: 0 },
    );
    const post = yield* Effect.forkChild(request(link.url!, formHeaders, "POST", body));
    const controller = yield* Effect.promise(() => reading.promise);
    if (reason === "expiry") yield* TestClock.setTime(link.grant.expiresAt);
    else sharing.links.gate.invalidate(link.grant.grantId);
    controller.enqueue(new TextEncoder().encode("passcode=test"));
    controller.close();
    const result = yield* Fiber.join(post);
    expect(result.status).toBe(404);
    expect(result.headers.has("set-cookie")).toBe(false);
    expect(compare).not.toHaveBeenCalled();
  }),
);
it.effect(
  "limits ranged ZIP refusals before resolution and stops recording at the client cap",
  () =>
    Effect.gen(function* () {
      const { request, grant, sharing, sql } = yield* setup;
      const link = yield* grant("view");
      const zip = link.url! + "zip";
      const attempt = request(zip, { range: "bytes=0-" });
      for (let i = 0; i < 120; i++) {
        expect((yield* attempt).status).toBe(403);
      }
      expect((yield* attempt).status).toBe(429);
      // A possible resume still spends an asset request even before authorization.
      const resume = request(zip, { range: "bytes=1-" });
      for (let i = 121; i < 1200; i++) expect((yield* resume).status).toBe(403);
      const resolve = vi.spyOn(sharing, "resolveLink");
      expect((yield* resume).status).toBe(429);
      expect((yield* attempt).status).toBe(429);
      expect(resolve).not.toHaveBeenCalled();
      expect(yield* sql`SELECT count(*) AS n FROM share_events WHERE kind='refused'`).toEqual([
        { n: 1199 },
      ]);
    }),
);
it.effect.each(["expired", "revoked"])(
  "counts ranged ZIP attempts before the %s lookup",
  (reason) =>
    Effect.gen(function* () {
      const { request, grant, sharing } = yield* setup;
      const link = yield* grant("copy");
      if (reason === "expired") yield* TestClock.setTime(link.grant.expiresAt);
      else yield* sharing.revoke(link.grant.grantId);
      const zip = request(link.url! + "zip", { range: "bytes=0-" });
      for (let i = 0; i < 120; i++) expect((yield* zip).status).toBe(404);
      expect((yield* zip).status).toBe(429);
    }),
);
it.effect(
  "queues large responses fairly while six parallel 40 KiB entries and HEAD bypass slots",
  () =>
    Effect.gen(function* () {
      const { request, grant, sharing } = yield* setupWith(0, undefined, true);
      const link = yield* grant("copy");
      const gate = sharing.links.gate;
      const original = gate.transfer;
      const big = link.url! + "f/index.html";
      const zip = link.url! + "zip";
      const headers = (client: number) => ({ ...frame, "cf-connecting-ip": "192.0.2." + client });
      // Hold real router admissions before the first pull, without relying on TCP buffer sizes.
      const hold = (client: number) =>
        Effect.gen(function* () {
          const entered = Promise.withResolvers<void>(),
            release = Promise.withResolvers<void>();
          vi.spyOn(gate, "transfer").mockImplementationOnce((...args) =>
            original(...args).pipe(
              Effect.tap(() =>
                Effect.promise(() => {
                  entered.resolve();
                  return release.promise;
                }),
              ),
            ),
          );
          const reader = yield* Effect.forkChild(request(big, headers(client)));
          yield* Effect.promise(() => entered.promise);
          return Effect.gen(function* () {
            release.resolve();
            return (yield* Fiber.join(reader)).status;
          });
        });
      const waitFor = (count: number) =>
        Effect.gen(function* () {
          while (gate.waiting !== count)
            yield* Effect.promise(() => new Promise<void>((done) => setImmediate(done)));
        });
      const held = [];
      for (const client of [1, 1, 1]) held.push(yield* hold(client));
      expect(gate.occupied).toBe(3);
      const small = yield* Effect.all(
        Array.from({ length: 6 }, () => request(link.url! + "f/a.bin", headers(1))),
        { concurrency: 6 },
      );
      expect(small.map((r) => [r.status, r.bytes.length])).toEqual(
        Array.from({ length: 6 }, () => [200, 40960]),
      );
      expect((yield* request(zip, headers(1), "HEAD")).status).toBe(200);
      const fourth = yield* Effect.forkChild(request(big, headers(1)));
      yield* waitFor(1);
      expect((yield* request(big, headers(2))).status).toBe(200);
      expect(yield* held.shift()!).toBe(200);
      expect((yield* Fiber.join(fourth)).status).toBe(200);
      held.push(yield* hold(1));
      const timed = yield* Effect.forkChild(request(zip, headers(1)));
      yield* waitFor(1);
      yield* TestClock.adjust(14999);
      expect(gate.waiting).toBe(1);
      yield* TestClock.adjust(1);
      const timeout = yield* Fiber.join(timed);
      expect(timeout.status).toBe(429);
      expect(timeout.headers.get("retry-after")).toBe("15");
      for (const client of [2, 2, 2, 3, 3]) held.push(yield* hold(client));
      expect(gate.occupied).toBe(8);
      const ninth = yield* Effect.forkChild(request(big, headers(4)));
      yield* waitFor(1);
      expect(yield* held.pop()!).toBe(200);
      expect((yield* Fiber.join(ninth)).status).toBe(200);
      const waiting = yield* Effect.forkChild(request(zip, headers(1)));
      yield* waitFor(1);
      yield* sharing.revoke(link.grant.grantId);
      expect((yield* Fiber.join(waiting)).status).toBe(404);
      expect(gate.waiting).toBe(0);
      for (const finish of held) expect(yield* finish).toBe(404);
      expect(gate.occupied).toBe(0);
    }),
);
it.effect(
  "counts only byte-zero ZIP responses including oversized suffixes, never HEAD or resumes",
  () =>
    Effect.gen(function* () {
      const { sql, grant, request } = yield* setup;
      const zip = (yield* grant("copy")).url! + "zip";
      const total = sql`SELECT coalesce(sum(zip_starts),0) AS starts FROM share_access_rollup`;
      expect((yield* request(zip, {}, "HEAD")).status).toBe(200);
      expect((yield* request(zip, { range: "bytes=5-7" })).status).toBe(206);
      expect(yield* total).toEqual([{ starts: 0 }]);
      for (const range of ["bytes=0-2", "bytes=3-5", "bytes=6-"]) {
        expect((yield* request(zip, { range })).status).toBe(206);
      }
      expect(yield* total).toEqual([{ starts: 1 }]);
      const suffix = yield* request(zip, { range: "bytes=-999999" });
      expect(suffix.headers.get("content-range")).toMatch(/^bytes 0-/);
      expect(yield* total).toEqual([{ starts: 2 }]);
      expect((yield* request(zip)).status).toBe(200);
      expect(yield* total).toEqual([{ starts: 3 }]);
    }),
);
it.effect("shares verified ZIP layouts across resumes and discards them on move and delete", () =>
  Effect.gen(function* () {
    const { sharing, request, grant, manifest, replacement, dir } = yield* setup;
    const first = yield* grant("copy"),
      second = yield* grant("copy");
    const read = (url: string) => request(url + "zip", { range: "bytes=1-1" });
    const verify = vi.spyOn(Signing, "verifyManifest");
    try {
      expect((yield* read(first.url!)).status).toBe(206);
      expect((yield* read(second.url!)).status).toBe(206);
      expect(verify).toHaveBeenCalledTimes(1);
      yield* sharing.moveGrant({
        grantId: first.grant.grantId,
        bundleId: replacement.id,
        rootHash: replacement.rootHash,
        confirmedTitle: replacement.title,
      });
      expect((yield* read(second.url!)).status).toBe(206);
      expect(verify).toHaveBeenCalledTimes(2);
      expect((yield* read(first.url!)).status).toBe(206);
      expect(verify).toHaveBeenCalledTimes(3);
      const folder = NodePath.join(dir, "userdata", "share-bundles", "bundles", replacement.id);
      yield* Effect.promise(() =>
        NodeFSP.writeFile(NodePath.join(folder, "persi-share.json"), "{}"),
      );
      expect((yield* read(first.url!)).status).toBe(404);
      expect(verify).toHaveBeenCalledTimes(4);
      yield* sharing.remove(manifest.id, () => Effect.void);
      expect(sharing.zipLayouts.has(manifest.id)).toBe(false);
    } finally {
      verify.mockRestore();
    }
  }),
);
