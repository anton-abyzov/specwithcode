// @effect-diagnostics nodeBuiltinImport:off -- synthetic signed archive and isolated loopback transport.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeZlib from "node:zlib";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it, vi } from "@effect/vitest";
import {
  AuthFilesystemWriteScope,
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
import { rpcInstrumentationLayer } from "../observability/RpcInstrumentation.ts";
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
async function sample(size: number) {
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
    id: ShareBundleId.make("a".repeat(32)),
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
  return { archive, etag: '"' + manifest.rootHash + '"' };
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
      sample(["drop", "changed", "whole"].includes(mode) ? block : 123),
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
              if (mode === "hang") {
                waiting.resolve();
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
                  res.writeHead(303, {
                    location: mode === "host" ? link.replace(host, "other.example.test") : link,
                    "set-cookie":
                      cookie +
                      "; Path=" +
                      (mode === "path" ? "/" : path) +
                      "; HttpOnly; Secure; SameSite=Lax; Max-Age=43200",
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
              const total = mode === "huge" ? 5 * 1024 ** 3 : archive.length;
              res.writeHead(206, {
                "content-length": end - start,
                "content-range": "bytes " + start + "-" + (end - 1) + "/" + total,
                etag: start && mode === "changed" ? '"' + "9".repeat(64) + '"' : etag,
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
      receiveLink({ ...input, ...(code ? { passcode: code } : {}) }, publish, options);
    const clean = Effect.gen(function* () {
      expect(yield* Effect.promise(() => NodeFSP.readdir(home))).toEqual([]);
    });
    return { requests, fetch, publish, clean, store, options, lookup, pause, waiting, etag };
  });
it.effect("looks offline and binds confirmation to the parsed host", () =>
  Effect.gen(function* () {
    const { publish, options, lookup } = yield* fixture("public");
    expect(yield* receiveLink({ link, step: "look" }, publish, options)).toEqual({ host });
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
      const result = yield* fetch(mode === "private" ? passcode : undefined);
      expect(result).toMatchObject({
        local: { origin: "received", signerFingerprint: expect.any(String) },
      });
      if (mode === "private") {
        expect(requests.map((r) => [r.method, r.url, r.headers.cookie, r.headers.host])).toEqual([
          ["POST", path, undefined, host],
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
    if (mode === "changed" || mode === "whole")
      expect(error.message).toBe("The share changed, start again.");
    if (mode === "huge") expect(error.code).toBe("too_large");
    if (mode === "broken") expect(requests).toHaveLength(3);
    if (["host", "path", "redirect", "wrong"].includes(mode)) expect(requests).toHaveLength(1);
    for (const value of [passcode, cookie, path, "incorrect"])
      expect(String(error)).not.toContain(value);
    expect(yield* store.list).toEqual([]);
    yield* clean;
  }).pipe(Effect.provide(config)),
);
it.effect("cancels an unfinished request before cleaning the temporary archive", () =>
  Effect.gen(function* () {
    const { fetch, waiting, clean } = yield* fixture("hang");
    const fiber = yield* Effect.forkChild(fetch());
    yield* Effect.promise(() => waiting.promise);
    yield* Fiber.interrupt(fiber);
    yield* clean;
  }).pipe(Effect.provide(config)),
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
