// @effect-diagnostics nodeBuiltinImport:off -- synthetic signed archive and isolated loopback transport.
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeSqliteClient from "@specweave-studio/shared/nodeSqliteClient";
import * as Tracer from "effect/Tracer";
import * as TestClock from "effect/testing/TestClock";
import * as Context from "effect/Context";
import * as SqlClient from "effect/sql/SqlClient";
import { HttpRouter } from "effect/http";
import { ServerSecretStore } from "../auth/ServerSecretStore.ts";
import {
  makeServerSensitivePathGuard,
  SensitivePathsHomeDirectory,
} from "../workspace/WorkspaceSensitivePaths.ts";
import { BundleStore } from "./BundleStore.ts";
import { makeGrants } from "./Grants.ts";
import { makeRoutes } from "./ShareLinkHttp.ts";
import { linkSigner } from "./linkSigning.ts";
import { makeStreamGate } from "./streamGate.ts";
import migrate from "../persistence/Migrations/082_ShareGrantsAndEvents.ts";
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeZlib from "node:zlib";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { vi } from "vite-plus/test";
import {
  AuthFilesystemReadScope,
  AuthFilesystemWriteScope,
  ProjectId,
  ShareBundleId,
  type ShareBundleManifest,
  type CardAnswerProvenance,
  WS_METHODS,
  WsShareBundlesRpcGroup,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as FileSystem from "effect/FileSystem";
import * as RpcTest from "effect/rpc/RpcTest";
import * as Fiber from "effect/Fiber";
import * as RpcAuthorization from "../auth/RpcAuthorization.ts";
import {
  RpcInstrumentation,
  rpcInstrumentationLayer,
} from "../observability/RpcInstrumentation.ts";
import { BundleService } from "./BundleService.ts";
import { layerRpcHandlers } from "./BundleRpc.ts";
import { guardedClient } from "../network/publicHttpsGet.ts";
import * as ServerConfig from "../config.ts";
import { make, shareBundleRootHash } from "./BundleStore.ts";
import { canonicalJson, signedBytes } from "./BundleSigning.ts";
import { zipLayout } from "./zipLayout.ts";
import { zipRange } from "./ZipWriter.ts";
import { importZip } from "./ZipImport.ts";
import { receiveLink } from "./ReceiveLink.ts";

vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof NodeFSP>();
  return { ...fs, open: vi.fn(fs.open) };
});

const host = "sender.example.test";
const path = "/s/" + "a".repeat(32) + "." + "b".repeat(64) + "/";
const link = "https://" + host + path;
const input = { step: "fetch", link, confirmedHost: host } as const;
const cookie = "persi-share=12345." + "a".repeat(64);
const passcode = "one two three four five six";
const block = 16 * 1024 ** 2;
const config = ServerConfig.layerTest(process.cwd(), { prefix: "receive-" }).pipe(
  Layer.provideMerge(NodeServices.layer),
);
async function sample(size: number, replaces?: ShareBundleManifest["id"]) {
  const data = Buffer.alloc(size, 65);
  const entries = [
    {
      path: "page.txt",
      size,
      role: "original",
      type: "text",
      sha256: NodeCrypto.createHash("sha256").update(data).digest("hex"),
      crc32: NodeZlib.crc32(data).toString(16).padStart(8, "0"),
    },
  ] as const;
  const manifest: ShareBundleManifest = {
    version: 1,
    id: ShareBundleId.make((replaces ? "b" : "a").repeat(32)),
    ...(replaces ? { replaces } : {}),
    title: "Book",
    createdAt: "2026-12-18T00:00:00.000Z",
    entries,
    rootHash: shareBundleRootHash(entries),
  };
  const key = NodeCrypto.generateKeyPairSync("ed25519");
  const signed = Buffer.from(
    canonicalJson({
      ...manifest,
      publicKey: key.publicKey.export({ type: "spki", format: "der" }).toString("base64"),
      signature: NodeCrypto.sign(null, signedBytes(manifest), key.privateKey).toString("base64"),
    }),
  );
  const archive = Buffer.concat(
    await Array.fromAsync(
      zipRange(zipLayout(manifest, signed), async function* (_, start, end) {
        yield data.subarray(start, end);
      }),
    ),
  );
  return { archive, manifest, etag: '"' + manifest.rootHash + '"' };
}
const fixture = (mode: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const home = yield* fs.makeTempDirectoryScoped().pipe(Effect.flatMap(fs.realPath));
    const { stateDir } = yield* ServerConfig.ServerConfig;
    const store = yield* make({ maxStoreBytes: 3 * block, maxBundles: 10 });
    const guard = {
      isDenied: () => false,
      isProtectedFileIdentity: async () => false,
      matchesProtectedIdentity: async () => false,
    };
    const publish = vi.fn(({ path }: { path: string }) =>
      importZip(path, { home, stateDir, guard }, store),
    );
    const { archive, etag } = yield* Effect.promise(() =>
      sample(
        mode.startsWith("gateway") ||
          ["drop", "changed", "whole", "total", "private"].includes(mode)
          ? block
          : 123,
      ),
    );
    const requests: {
      method: string | undefined;
      url: string | undefined;
      headers: NodeHttp.IncomingHttpHeaders;
    }[] = [];
    const waiting = Promise.withResolvers<void>();
    const server = yield* Effect.acquireRelease(
      Effect.promise(
        () =>
          new Promise<NodeHttp.Server>((resolve) => {
            const endpoint = NodeHttp.createServer((req, res) => {
              requests.push({ method: req.method, url: req.url, headers: req.headers });
              if (mode === "forbidden") {
                res.writeHead(403);
                res.end();
                return;
              }
              if (mode === "hang") {
                waiting.resolve();
                return;
              }
              if (mode === "postDrop") {
                req.socket.destroy();
                return;
              }
              if ((mode === "bareFirst" || mode === "bareSecond") && requests.length <= 2) {
                const bare = (mode === "bareFirst") === (requests.length === 1);
                res.writeHead(
                  bare ? 503 : 429,
                  bare ? { "retry-after": "1" } : { "retry-after": "4" },
                );
                res.end();
                return;
              }
              if (
                mode.startsWith("postGateway") ||
                (mode.startsWith("gateway") &&
                  requests.length >= 2 &&
                  (requests.length === 2 || mode === "gatewayDown"))
              ) {
                res.writeHead(
                  mode === "gatewayDown" ? 503 : Number(mode.slice(-3)),
                  mode.includes("Short")
                    ? { "retry-after": "7" }
                    : mode.includes("Long")
                      ? { "retry-after": "61" }
                      : {},
                );
                res.end();
                return;
              }
              const retryAfter: Record<string, string> = {
                zero: "0",
                date: "Thu, 01 Jan 1970 00:00:10 GMT",
                badDate: "abc",
                negative: "-1",
                decimal: "5.5",
                loose: "1970-01-01",
                wrongDay: "Fri, 01 Jan 1970 00:00:10 GMT",
                past: "Wed, 31 Dec 1969 23:59:59 GMT",
                lateDate: "Thu, 01 Jan 1970 00:01:01 GMT",
              };
              if (requests.length === 1 && (mode === "postBusy" || retryAfter[mode])) {
                res.writeHead(
                  mode === "postBusy" ? 503 : 429,
                  mode === "postBusy"
                    ? { "retry-after": "1" }
                    : { "retry-after": retryAfter[mode] },
                );
                res.end();
                return;
              }
              if (mode === "locked" || mode === "alwaysBusy" || mode === "later") {
                res.writeHead(
                  429,
                  mode === "locked" ? {} : { "retry-after": mode === "later" ? "120" : "15" },
                );
                res.end();
                return;
              }
              if (mode === "midbody") {
                res.writeHead(206, { "content-range": "bytes 0-9/10", etag });
                res.write("a", () => waiting.resolve());
                return;
              }
              if (mode === "busy" && requests.length === 1) {
                res.writeHead(429, { "retry-after": "15" });
                res.end();
                return;
              }
              if (mode === "redirect") {
                res.writeHead(302, { location: "https://other.example.test/" });
                res.end();
                return;
              }
              if (req.method === "POST") {
                let body = "";
                req.on("data", (part) => {
                  body += part;
                });
                req.on("end", () => {
                  if (new URLSearchParams(body).get("passcode") !== passcode) {
                    res.writeHead(403);
                    res.end(passcode);
                    return;
                  }
                  const valid =
                    cookie + "; Path=" + path + "; HttpOnly; Secure; SameSite=Lax; Max-Age=43200";
                  const proxy =
                    "__cf_bm=synthetic; Domain=sender.example.test; Secure; HttpOnly; Path=/";
                  const variants: Record<string, string[]> = {
                    private: [proxy, valid, "__cflb=other; Secure"],
                    missing: [proxy],
                    duplicate: [valid, valid],
                    path: [valid.replace(path, "/")],
                    noSecure: [valid.replace("; Secure", "")],
                    noHttpOnly: [valid.replace("; HttpOnly", "")],
                    domain: [valid + "; Domain=" + host],
                    twoPaths: [valid + "; Path=/"],
                    malformed: [valid.replace(cookie, "persi-share=bad")],
                  };
                  res.writeHead(mode === "okCookie" ? 200 : 303, {
                    location: mode === "host" ? link.replace(host, "other.example.test") : link,
                    "set-cookie": variants[mode] ?? [valid],
                  });
                  res.end();
                });
                return;
              }
              if (mode === "private" && req.headers.cookie !== cookie) {
                res.writeHead(403);
                res.end();
                return;
              }
              const range = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range ?? "");
              if (!range) {
                res.writeHead(400);
                res.end();
                return;
              }
              const start = Number(range[1]),
                end = Math.min(Number(range[2]) + 1, archive.length);
              if (mode === "whole" && start) {
                res.writeHead(200);
                res.end();
                return;
              }
              const total =
                mode === "huge"
                  ? 5 * 1024 ** 3
                  : archive.length + (mode === "total" && start ? 1 : 0);
              const first = mode === "shifted" ? start + 1 : start;
              const final = mode === "short" ? end - 2 : end - 1;
              res.writeHead(206, {
                "content-length": end - start,
                ...(mode === "missingRange"
                  ? {}
                  : { "content-range": "bytes " + first + "-" + final + "/" + total }),
                ...(mode === "missingTag"
                  ? {}
                  : {
                      etag:
                        start && mode === "changed"
                          ? '"' + "9".repeat(64) + '"'
                          : mode === "weak"
                            ? "W/" + etag
                            : etag,
                    }),
              });
              if ((mode === "drop" && requests.length === 1) || mode === "broken") {
                res.write(archive.subarray(0, 10), () => res.destroy());
                return;
              }
              if (mode === "corrupt") archive.fill(0);
              res.end(archive.subarray(start, end));
            });
            endpoint.listen(0, "127.0.0.1", () => resolve(endpoint));
          }),
      ),
      (endpoint) =>
        Effect.promise(
          () =>
            new Promise<void>((resolve) => {
              endpoint.closeAllConnections();
              endpoint.close(() => resolve());
            }),
        ),
    );
    const address = server.address();
    if (!address || typeof address === "string") return yield* Effect.die("No loopback port");
    const lookup = vi.fn(async () => ["8.8.8.8"]);
    const client = guardedClient(lookup, (options, reply) =>
      NodeHttp.request({ ...options, hostname: "127.0.0.1", port: address.port }, reply),
    );
    const pause = vi.fn(async (_seconds: number) => {});
    const options = { client, temp: home, pause };
    const fetch = (code?: string) =>
      receiveLink(
        { ...input, ...(code !== undefined ? { passcode: code } : {}) },
        publish,
        options,
      );
    const clean = Effect.gen(function* () {
      expect(yield* Effect.promise(() => NodeFSP.readdir(home))).toEqual([]);
    });
    return { requests, fetch, publish, clean, store, options, lookup, pause, waiting, etag };
  });
it.effect("looks offline and binds confirmation to the parsed host", () =>
  Effect.gen(function* () {
    const { publish, options, lookup } = yield* fixture("public");
    expect(yield* receiveLink({ link, step: "look" }, publish, options)).toEqual({ host });
    const oversized = "https://" + "a".repeat(513 - 8 - path.length) + path;
    expect(
      (yield* receiveLink({ link: oversized, step: "look" }, publish, options).pipe(Effect.flip))
        .code,
    ).toBe("invalid");
    for (const value of [
      link + "zip",
      link + "?x",
      link.replace("https", "http"),
      link.replace(host, "else.test"),
    ])
      expect(
        (yield* receiveLink({ ...input, link: value }, publish, options).pipe(Effect.flip)).code,
      ).toBe("invalid");
    expect(lookup).not.toHaveBeenCalled();
  }).pipe(Effect.provide(config)),
);
it.effect.each(["public", "private", "drop", "busy"])(
  "imports a verified received bundle over %s",
  (mode) =>
    Effect.gen(function* () {
      const { requests, fetch, clean, pause, etag } = yield* fixture(mode);
      vi.mocked(NodeFSP.open).mockClear();
      const result = yield* fetch(mode === "private" ? passcode : undefined);
      expect(result).toMatchObject({
        local: { origin: "received", signerFingerprint: expect.any(String) },
      });
      expect(NodeFSP.open).toHaveBeenCalledWith(expect.stringContaining("bundle.zip"), "wx", 0o600);
      if (mode === "private") {
        expect(requests.map((r) => [r.method, r.url, r.headers.cookie, r.headers.host])).toEqual([
          ["POST", path, undefined, host],
          ["GET", path + "zip", cookie, host],
          ["GET", path + "zip", cookie, host],
        ]);
      }
      if (mode === "drop") {
        expect(requests.map((r) => r.headers.range)).toEqual([
          "bytes=0-16777215",
          "bytes=0-16777215",
          expect.stringMatching(/^bytes=16777216-/),
        ]);
        expect(requests.map((r) => r.headers["if-range"])).toEqual([undefined, etag, etag]);
      }
      if (mode === "busy") expect(pause.mock.calls[0]?.[0]).toBe(15);
      yield* clean;
    }).pipe(Effect.provide(config)),
);
it.effect.each([
  "forbidden",
  "shifted",
  "short",
  "missingRange",
  "total",
  "weak",
  "missingTag",
  "wrong",
  "host",
  "path",
  "redirect",
  "changed",
  "whole",
  "huge",
  "broken",
  "corrupt",
])("refuses %s without leaking secrets or partial files", (mode) =>
  Effect.gen(function* () {
    const { requests, fetch, clean, store } = yield* fixture(mode);
    const error = yield* fetch(
      mode === "wrong" ? "incorrect" : mode === "host" || mode === "path" ? passcode : undefined,
    ).pipe(Effect.flip);
    if (mode === "changed" || mode === "whole" || mode === "total")
      expect(error.message).toBe("The share changed, start again.");
    if (mode === "huge") expect(error.code).toBe("too_large");
    if (["changed", "whole", "total"].includes(mode)) expect(requests).toHaveLength(2);
    if (mode === "broken") expect(requests).toHaveLength(3);
    if (["host", "path", "redirect", "wrong", "forbidden"].includes(mode))
      expect(requests).toHaveLength(1);
    for (const value of [passcode, cookie, path, "incorrect"])
      expect(String(error)).not.toContain(value);
    expect(yield* store.list).toEqual([]);
    yield* clean;
  }).pipe(Effect.provide(config)),
);
it.effect.each([
  "missing",
  "duplicate",
  "noSecure",
  "noHttpOnly",
  "domain",
  "twoPaths",
  "malformed",
  "okCookie",
  "postDrop",
  "postGateway502",
  "postGateway503",
  "postGateway504",
])("stops after one POST for %s", (mode) =>
  Effect.gen(function* () {
    const { fetch, requests, clean } = yield* fixture(mode);
    yield* fetch(passcode).pipe(Effect.flip);
    expect(requests.map((r) => r.method)).toEqual(["POST"]);
    yield* clean;
  }).pipe(Effect.provide(config)),
);
it.effect.each(["bareFirst", "bareSecond"])(
  "honours explicit 503 and rate-limit delays for %s",
  (mode) =>
    Effect.gen(function* () {
      const { fetch, requests, pause, clean } = yield* fixture(mode);
      yield* fetch(passcode);
      expect(pause.mock.calls.map(([seconds]) => seconds)).toEqual(
        mode === "bareFirst" ? [1, 4] : [4, 1],
      );
      expect(requests.map((r) => r.method)).toEqual(["POST", "POST", "POST", "GET"]);
      yield* clean;
    }).pipe(Effect.provide(config)),
);
it.effect.each(["zero", "date", "past", "postBusy"])("waits once on %s", (mode) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(0);
    const { fetch, requests, pause, clean } = yield* fixture(mode);
    yield* fetch(mode === "postBusy" ? passcode : undefined);
    expect(pause.mock.calls).toEqual([[mode === "date" ? 10 : 1, expect.any(AbortSignal)]]);
    expect(requests.map((r) => r.method)).toEqual(
      mode === "postBusy" ? ["POST", "POST", "GET"] : ["GET", "GET"],
    );
    yield* clean;
  }).pipe(Effect.provide(config)),
);
it.effect.each(["negative", "decimal", "badDate", "loose", "wrongDay"])(
  "treats malformed Retry-After %s like a missing header",
  (mode) =>
    Effect.gen(function* () {
      const { fetch, pause, clean } = yield* fixture(mode);
      yield* fetch();
      expect(pause.mock.calls.map(([seconds]) => seconds)).toEqual([15]);
      yield* clean;
    }).pipe(Effect.provide(config)),
);
it.effect("uses rate-limit backoff for a malformed date and refuses an excessive date", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(0);
    const first = yield* fixture("negative");
    yield* first.fetch(passcode);
    expect(first.pause.mock.calls.map(([seconds]) => seconds)).toEqual([15]);
    yield* first.clean;
    const last = yield* fixture("lateDate");
    yield* last.fetch().pipe(Effect.flip);
    expect(last.pause).not.toHaveBeenCalled();
    expect(last.requests).toHaveLength(1);
    yield* last.clean;
  }).pipe(Effect.provide(config)),
);
it.effect.each(["gateway502", "gateway503", "gateway504", "gatewayDown"])(
  "retries only the affected range within three attempts on %s",
  (mode) =>
    Effect.gen(function* () {
      const { fetch, requests, etag, pause, clean } = yield* fixture(mode);
      const down = mode === "gatewayDown";
      if (down) yield* fetch().pipe(Effect.flip);
      else expect(yield* fetch()).toMatchObject({ local: { origin: "received" } });
      expect(requests).toHaveLength(down ? 4 : 3);
      expect(requests[1]?.headers.range).toMatch(/^bytes=16777216-/);
      for (const request of requests.slice(1)) {
        expect(request.headers.range).toBe(requests[1]?.headers.range);
        expect(request.headers["if-range"]).toBe(etag);
      }
      expect(pause.mock.calls.map(([seconds]) => seconds)).toEqual(down ? [1, 2] : [1]);
      yield* clean;
    }).pipe(Effect.provide(config)),
);
it.effect("rejects invalid passcodes before dialing and removes a transfer refused for space", () =>
  Effect.gen(function* () {
    const { fetch, options, lookup, publish, clean } = yield* fixture("public");
    for (const code of ["", "a".repeat(513)])
      expect((yield* fetch(code).pipe(Effect.flip)).code).toBe("invalid");
    expect(lookup).not.toHaveBeenCalled();
    const failure = yield* receiveLink(input, publish, {
      ...options,
      statfs: async () => ({ bavail: 0, bsize: 4096 }),
    }).pipe(Effect.flip);
    expect(failure.code).toBe("quota");
    expect(publish).not.toHaveBeenCalled();
    yield* clean;
  }).pipe(Effect.provide(config)),
);
it.effect.each(["hang", "midbody"])(
  "cancels an unfinished request before cleaning the temporary archive: %s",
  (mode) =>
    Effect.gen(function* () {
      const { fetch, waiting, clean } = yield* fixture(mode);
      const fiber = yield* Effect.forkChild(fetch());
      yield* Effect.promise(() => waiting.promise);
      yield* Fiber.interrupt(fiber);
      yield* clean;
    }).pipe(Effect.provide(config)),
);
it.effect("records the list RPC span but no receiveLink application span", () =>
  Effect.gen(function* () {
    const spans: string[] = [];
    const tracer = Tracer.make({
      span: (options) => {
        const span = new Tracer.NativeSpan(options);
        spans.push(span.name);
        return span;
      },
    });
    yield* Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(
        WsShareBundlesRpcGroup.middleware(RpcInstrumentation),
      ).pipe(
        Effect.provide(
          Layer.mergeAll(
            layerRpcHandlers(Effect.succeed({ presence: "person", route: "own-app" })),
            RpcAuthorization.layer([AuthFilesystemReadScope, AuthFilesystemWriteScope]),
          ).pipe(
            Layer.provideMerge(rpcInstrumentationLayer),
            Layer.provide(Layer.mock(BundleService)({ list: Effect.succeed({ bundles: [] }) })),
          ),
        ),
      );
      yield* client[WS_METHODS.shareBundlesList]({});
      expect(spans).toContain("ws.rpc." + WS_METHODS.shareBundlesList);
      spans.length = 0;
      yield* client[WS_METHODS.shareBundlesReceiveLink]({ step: "look", link });
      // RpcTest adds transport spans which the production websocket disables.
      expect(spans.filter((name) => !/^Rpc(Server|Client)\./.test(name))).toEqual([]);
    }).pipe(Effect.withTracer(tracer));
  }),
);
it.effect("allows only a person in the own app with filesystem write access", () =>
  Effect.gen(function* () {
    const clientFor = (by: CardAnswerProvenance) =>
      RpcTest.makeClient(WsShareBundlesRpcGroup).pipe(
        Effect.provide(
          Layer.mergeAll(
            layerRpcHandlers(Effect.succeed(by)),
            RpcAuthorization.layer([AuthFilesystemWriteScope]),
          ).pipe(
            Layer.provide(rpcInstrumentationLayer),
            Layer.provide(
              Layer.mock(BundleService)({ importZip: () => Effect.die("unexpected import") }),
            ),
          ),
        ),
      );
    const look = { step: "look", link } as const;
    const person = yield* clientFor({ presence: "person", route: "own-app" });
    expect(yield* person[WS_METHODS.shareBundlesReceiveLink](look)).toEqual({ host });
    for (const by of [
      { presence: "person", route: "connect-device" },
      { presence: "code", route: "worker-grant" },
      { presence: "system", route: "server" },
    ] as const) {
      const client = yield* clientFor(by);
      expect(
        yield* client[WS_METHODS.shareBundlesReceiveLink](look).pipe(Effect.flip),
      ).toMatchObject({ code: "person_only" });
    }
  }),
);
it.effect.each(["locked", "alwaysBusy", "later"])("bounds 429 waits on %s", (mode) =>
  Effect.gen(function* () {
    const { requests, fetch, clean, pause } = yield* fixture(mode);
    const error = yield* fetch(mode === "locked" ? passcode : undefined).pipe(Effect.flip);
    expect(error.message).toMatch(/Try again later/);
    expect(requests).toHaveLength(mode === "alwaysBusy" ? 3 : 1);
    if (mode === "locked") {
      expect(error.message).toBe("Too many attempts. Try again later.");
    }
    expect(pause).toHaveBeenCalledTimes(mode === "alwaysBusy" ? 2 : 0);
    yield* clean;
  }).pipe(Effect.provide(config)),
);

it.effect.each(["502", "503", "504"])("honours bounded Retry-After on a %s range", (status) =>
  Effect.gen(function* () {
    for (const delay of ["Short", "Long"]) {
      const { fetch, requests, pause, clean } = yield* fixture("gateway" + delay + status);
      if (delay === "Long") {
        expect((yield* fetch().pipe(Effect.flip)).message).toBe(
          "This share is busy. Try again later.",
        );
        expect(pause).not.toHaveBeenCalled();
        expect(requests).toHaveLength(2);
      } else {
        yield* fetch();
        expect(pause.mock.calls.map(([seconds]) => seconds)).toEqual([7]);
        expect(requests[2]?.headers.range).toBe(requests[1]?.headers.range);
      }
      yield* clean;
    }
  }).pipe(Effect.provide(config)),
);
it.live.each(["private", "public", "move", "wrong", "resume", "busy", "locked"])(
  "receives two ranges from the real share router with the guarded importer: %s",
  (mode) =>
    Effect.gen(function* () {
      const { archive, manifest } = yield* Effect.promise(() => sample(block + 1024 ** 2));
      const fs = yield* FileSystem.FileSystem;
      const home = yield* fs.makeTempDirectoryScoped().pipe(Effect.flatMap(fs.realPath));
      const { stateDir } = yield* ServerConfig.ServerConfig;
      const guard = yield* makeServerSensitivePathGuard.pipe(
        Effect.provideService(SensitivePathsHomeDirectory, home),
      );
      const policy = { home, stateDir, guard };
      const temp = home + "/incoming";
      yield* fs.makeDirectory(temp);
      const replacement =
        mode === "move" ? yield* Effect.promise(() => sample(200, manifest.id)) : undefined;
      const received = yield* make({ maxStoreBytes: 3 * block, maxBundles: 10 });
      const senderConfig = yield* Layer.build(
        ServerConfig.layerTest(process.cwd(), { prefix: "sender-" }),
      );
      const sender = yield* Effect.gen(function* () {
        const config = yield* ServerConfig.ServerConfig;
        const store = yield* make({ maxStoreBytes: 3 * block, maxBundles: 10 });
        const source = home + "/source.zip";
        yield* fs.writeFile(source, archive);
        yield* importZip(source, policy, store);
        if (replacement) {
          const next = home + "/next.zip";
          yield* fs.writeFile(next, replacement.archive);
          yield* importZip(next, policy, store);
        }
        // Only the synthetic sender's lookup owns the fixture. Keep both stores separate.
        const own = {
          ...store,
          get: (id: typeof manifest.id) =>
            store.get(id).pipe(
              Effect.map((detail) => ({
                ...detail,
                local: {
                  origin: "own" as const,
                  source: {
                    projectId: ProjectId.make("example"),
                    items: [],
                    choices: { addBack: [], remove: [], includeFlagged: [] },
                  },
                  exclusions: {},
                  findings: {},
                  scan: {
                    checked: 0,
                    partlyChecked: 0,
                    notCheckedBinary: 0,
                    notCheckedBudget: 0,
                  },
                },
              })),
            ),
        };
        return { config, own };
      }).pipe(Effect.provide(senderConfig));
      const db = yield* Layer.build(NodeSqliteClient.layer({ filename: ":memory:" }));
      const sql = Context.get(db, SqlClient.SqlClient);
      yield* migrate.pipe(Effect.provide(db));
      const sharing = makeGrants(sql, sender.own, {
        gate: makeStreamGate(),
        origin: Effect.succeed("https://" + host),
        signer: Effect.succeed(linkSigner(Buffer.alloc(32, 3))),
      });
      const sent = yield* sharing.grant({
        channel: mode === "public" ? "public-link" : "private-link",
        confirmedTitle: manifest.title,
        permission: "copy",
        bundleId: manifest.id,
        rootHash: manifest.rootHash,
      });
      const ready = Promise.withResolvers<void>(),
        release = Promise.withResolvers<boolean>();
      let comparisons = 0;
      const routes = makeRoutes(
        mode === "busy"
          ? async () => {
              if (++comparisons === 2) ready.resolve();
              return release.promise;
            }
          : mode === "locked"
            ? async () => false
            : undefined,
      ).pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.succeed(ServerConfig.ServerConfig, sender.config),
            Layer.succeed(BundleStore, sender.own),
            Layer.mock(BundleService)({ sharing }),
            Layer.succeed(SqlClient.SqlClient, sql),
            Layer.mock(ServerSecretStore)({
              getOrCreateRandom: () => Effect.succeed(Buffer.alloc(32, 5)),
            }),
          ),
        ),
      );
      const server = NodeHttp.createServer();
      yield* Layer.build(
        HttpRouter.serve(routes, { disableListenLog: true, disableLogger: true }).pipe(
          Layer.provide(NodeHttpServer.layer(() => server, { host: "127.0.0.1", port: 0 })),
        ),
      );
      const address = server.address();
      if (!address || typeof address === "string") return yield* Effect.die("Missing port");
      const methods: string[] = [];
      const ranges: string[] = [];
      const transport = guardedClient(
        async () => ["8.8.8.8"],
        (options, reply) => {
          methods.push(options.method!);
          return NodeHttp.request(
            {
              ...options,
              hostname: "127.0.0.1",
              port: address.port,
              headers: { ...options.headers, "cf-connecting-ip": "192.0.2.1" },
            },
            (response) => {
              if (options.method === "GET") {
                ranges.push(String((options.headers as NodeHttp.OutgoingHttpHeaders).range));
                if (mode === "resume" && ranges.length === 2)
                  response.once("data", () => response.destroy());
              }
              reply(response);
            },
          );
        },
      );
      const firstRange = Promise.withResolvers<void>();
      const moved = Promise.withResolvers<void>();
      const client: typeof transport = async (...args) => {
        const bytes = await transport(...args);
        if (replacement && ranges.length === 1) {
          firstRange.resolve();
          await moved.promise;
        }
        return bytes;
      };
      const pause = vi.fn(async (_seconds: number) => {});
      const receive = receiveLink(
        {
          ...input,
          link: sent.url!,
          ...(sent.passcode ? { passcode: mode === "wrong" ? "wrong" : sent.passcode } : {}),
        },
        ({ path }) => importZip(path, policy, received),
        { client, pause, ...(mode === "private" ? {} : { temp }) },
      );
      if (mode === "busy") {
        const a = yield* Effect.forkChild(Effect.flip(receive)),
          b = yield* Effect.forkChild(Effect.flip(receive));
        yield* Effect.promise(() => ready.promise);
        try {
          expect((yield* Effect.flip(receive)).message).toBe(
            "This share is busy. Try again later.",
          );
          expect(pause.mock.calls.map(([seconds]) => seconds)).toEqual([1, 1]);
          expect(comparisons).toBe(2);
          expect(yield* sql`SELECT * FROM share_link_misses`).toEqual([]);
        } finally {
          release.resolve(false);
        }
        yield* Fiber.join(a);
        yield* Fiber.join(b);
        expect(methods).toEqual(Array(5).fill("POST"));
      } else if (mode === "locked") {
        for (let i = 0; i < 6; i++)
          expect((yield* Effect.flip(receive)).message).toBe(
            i < 4 ? "Check the passcode." : "Too many attempts. Try again later.",
          );
        expect(methods).toEqual(Array(6).fill("POST"));
        expect(pause).not.toHaveBeenCalled();
      } else if (mode === "move" || mode === "wrong") {
        const fiber = yield* Effect.forkChild(receive.pipe(Effect.flip));
        if (replacement) {
          yield* Effect.gen(function* () {
            yield* Effect.promise(() => firstRange.promise);
            yield* sharing.moveGrant({
              grantId: sent.grant.grantId,
              bundleId: replacement.manifest.id,
              rootHash: replacement.manifest.rootHash,
            });
          }).pipe(Effect.ensuring(Effect.sync(() => moved.resolve())));
        }
        const error = yield* Fiber.join(fiber);
        if (replacement) expect(error.message).toBe("The share changed, start again.");
        expect(error.code).toBe(mode === "move" ? "changed" : "invalid");
        expect(methods).toEqual(mode === "move" ? ["POST", "GET", "GET"] : ["POST"]);
        expect(yield* received.list).toEqual([]);
      } else {
        const result = yield* receive;
        expect(result).toMatchObject({
          manifest: { rootHash: manifest.rootHash },
          local: { origin: "received" },
        });
        expect(methods).toEqual(
          mode === "public"
            ? ["GET", "GET"]
            : mode === "resume"
              ? ["POST", "GET", "GET", "GET"]
              : ["POST", "GET", "GET"],
        );
        if (mode === "resume") {
          expect(ranges[1]).toMatch(/^bytes=16777216-/);
          expect(ranges[2]).toBe(ranges[1]);
          expect(pause).toHaveBeenCalledTimes(1);
        }
      }
      if (mode !== "private") expect(yield* fs.readDirectory(temp)).toEqual([]);
    }).pipe(Effect.provide(config), Effect.scoped),
);
