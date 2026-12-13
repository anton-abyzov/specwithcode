// @effect-diagnostics nodeBuiltinImport:off - a real socket, so the peer is real, and real files in a temp folder.
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  AuthAccessWriteScope,
  AuthFilesystemReadScope,
  AuthFilesystemWriteScope,
  LOOSE_FILE_GRANT_PATH,
} from "@specweave-studio/contracts";
import { currentScreenShareHostProof } from "@specweave-studio/shared/desktopBootstrapToken";
import { DESKTOP_OWNER_PROOF_HEADER } from "@specweave-studio/shared/httpObservability";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";

import { DESKTOP_OWNER_SUBJECT } from "../auth/deviceApprover.ts";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as SessionStore from "../auth/SessionStore.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as LooseFileGrantHttp from "./LooseFileGrantHttp.ts";
import * as LooseFileGrants from "./LooseFileGrants.ts";
import type { ProjectPathResolver } from "./ProjectPathResolver.ts";
import * as SharedProjectPathResolver from "./SharedProjectPathResolver.ts";

const SECRET = "launch-secret-for-route-tests";
const appScopes = [AuthAccessWriteScope, AuthFilesystemReadScope, AuthFilesystemWriteScope];

/** Every log line the route writes, to prove what never reaches them. */
const logged: string[] = [];
const captureLogs = Logger.layer([
  Logger.make((entry) => {
    logged.push(JSON.stringify(entry.message));
  }),
]);

const layerConfig = Layer.effect(
  ServerConfig.ServerConfig,
  Effect.map(ServerConfig.ServerConfig, (config) =>
    ServerConfig.make({ ...config, desktopBootstrapSecret: SECRET }),
  ),
).pipe(Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "studio-loose-grant-" })));

/** The real route on a real loopback socket of a private test machine. */
const layerRoute = () =>
  HttpRouter.serve(LooseFileGrantHttp.routeLayer, {
    disableListenLog: true,
    disableLogger: true,
  }).pipe(
    Layer.provideMerge(SharedProjectPathResolver.layer),
    Layer.provideMerge(LooseFileGrants.layer),
    Layer.provideMerge(EnvironmentAuth.layer),
    Layer.provideMerge(SqlitePersistence.layerMemory),
    Layer.provideMerge(ServerSecretStore.layer),
    Layer.provideMerge(ServerEnvironment.layerIdentity),
    Layer.provideMerge(layerConfig),
    Layer.provideMerge(NodeServices.layer),
    Layer.provideMerge(
      NodeHttpServer.layer(() => NodeHttp.createServer(), { host: "127.0.0.1", port: 0 }),
    ),
    Layer.provide(captureLogs),
  );

interface Reply {
  readonly status: number;
  readonly text: string;
  readonly cacheControl: string | null;
  readonly allowOrigin: string | null;
}

const makeWire = Effect.gen(function* () {
  const address = (yield* HttpServer.HttpServer).address;
  if (!("port" in address)) throw new Error("expected a TCP test server");
  const url = `http://127.0.0.1:${address.port}${LOOSE_FILE_GRANT_PATH}`;
  return (body: string, headers: Record<string, string> = {}) =>
    Effect.promise(async (): Promise<Reply> => {
      // @effect-diagnostics-next-line globalFetchInEffect:off -- a real client on a real socket.
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body,
      });
      return {
        status: response.status,
        text: await response.text(),
        cacheControl: response.headers.get("cache-control"),
        allowOrigin: response.headers.get("access-control-allow-origin"),
      };
    });
});

const resolverSaying = (owned: boolean): ProjectPathResolver =>
  ({
    resolve: async () => ({ kind: "resolved", matches: owned ? [{}] : [] }),
  }) as unknown as ProjectPathResolver;

const withBoard = <A, E, R>(use: (board: string, folder: string) => Effect.Effect<A, E, R>) =>
  Effect.acquireUseRelease(
    Effect.promise(async () => {
      const folder = await NodeFSP.realpath(
        await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "loose-grant-route-")),
      );
      const board = NodePath.join(folder, "plan.excalidraw");
      await NodeFSP.writeFile(board, JSON.stringify({ type: "excalidraw", elements: [] }));
      return { folder, board };
    }),
    ({ board, folder }) => use(board, folder),
    ({ folder }) => Effect.promise(() => NodeFSP.rm(folder, { recursive: true, force: true })),
  );

/** The session the desktop app holds: its own subject, from a desktop client. */
const appSession = (scopes: ReadonlyArray<(typeof appScopes)[number]> = appScopes) =>
  Effect.gen(function* () {
    const sessions = yield* SessionStore.SessionStore;
    const session = yield* sessions.issue({
      subject: DESKTOP_OWNER_SUBJECT,
      method: "bearer-access-token",
      scopes,
      client: { deviceType: "desktop" },
    });
    return session.token;
  });

const proofAt = (nowMs: number) => ({
  [DESKTOP_OWNER_PROOF_HEADER]: currentScreenShareHostProof(SECRET, nowMs),
});
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

it.live("the grant route answers only the app's own process, straight from this machine", () =>
  withBoard((board) =>
    Effect.gen(function* () {
      logged.length = 0;
      const now = yield* Clock.currentTimeMillis;
      const proof = () => proofAt(now);
      const post = yield* makeWire;
      const shared = yield* SharedProjectPathResolver.SharedProjectPathResolver;
      const token = yield* appSession();
      const body = JSON.stringify({ path: board });
      const app = { ...bearer(token), ...proof() };

      // No session at all.
      const anonymous = yield* post(body, proof());
      expect(anonymous.status).toBe(401);
      expect(anonymous.cacheControl).toBe("no-store");

      // The app's session without the proof only its main process holds, or with a wrong one.
      expect((yield* post(body, bearer(token))).status).toBe(403);
      expect(
        (yield* post(body, { ...bearer(token), [DESKTOP_OWNER_PROOF_HEADER]: "not-the-proof" }))
          .status,
      ).toBe(403);

      // Anything that came through a proxy, even on this machine.
      for (const header of [{ "x-forwarded-for": "203.0.113.9" }, { forwarded: "for=203.0.113.9" }])
        expect((yield* post(body, { ...app, ...header })).status).toBe(403);

      // A session that is not the app's (a tool holds the app's subject, the startup link another),
      // or the app's without file write.
      const auth = yield* EnvironmentAuth.EnvironmentAuth;
      for (const subject of [DESKTOP_OWNER_SUBJECT, "reusable-dev-token"]) {
        const other = yield* auth.issueSession({ subject, scopes: appScopes });
        expect((yield* post(body, { ...bearer(other.token), ...proof() })).status).toBe(403);
      }
      const readOnly = yield* appSession([AuthAccessWriteScope, AuthFilesystemReadScope]);
      expect((yield* post(body, { ...bearer(readOnly), ...proof() })).status).toBe(403);

      // Before the list of projects is known there is no grant.
      const early = yield* post(body, app);
      expect(early.status).toBe(422);
      expect(JSON.parse(early.text)).toMatchObject({ reason: "protected" });

      // A file a live project owns opens in its project.
      shared.set(resolverSaying(true));
      const owned = yield* post(body, app);
      expect(owned.status).toBe(200);
      expect(JSON.parse(owned.text)).toEqual({ kind: "owned" });

      // A loose board gets its grant; no page origin is invited to read the answer.
      shared.set(resolverSaying(false));
      const granted = yield* post(body, { ...app, origin: "https://example.com" });
      expect(granted.status).toBe(200);
      expect(granted.cacheControl).toBe("no-store");
      expect(granted.allowOrigin).toBeNull();
      const answer = JSON.parse(granted.text) as { kind: string; grantId: string };
      expect(answer.kind).toBe("granted");
      expect(answer.grantId).toMatch(/^[\w-]{43}$/u);

      // A body over 32 KB is refused.
      const large = JSON.stringify({ path: `/${"a".repeat(40 * 1024)}` });
      expect((yield* post(large, app)).status).toBe(413);

      // A body that is no `{ path }`.
      expect((yield* post("not json", app)).status).toBe(400);

      // Nothing secret reached a log line.
      const lines = logged.join("\n");
      expect(lines).toContain("Answered a loose-file grant request.");
      expect(lines).toContain("Refused a loose-file grant request.");
      for (const secret of [answer.grantId, token, proof()[DESKTOP_OWNER_PROOF_HEADER], board])
        expect(lines).not.toContain(secret);
    }),
  ).pipe(Effect.provide(layerRoute())),
);
