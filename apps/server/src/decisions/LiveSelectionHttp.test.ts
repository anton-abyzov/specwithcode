// @effect-diagnostics nodeBuiltinImport:off globalFetchInEffect:off -- real loopback socket and ephemeral identity.
import * as NodeHttp from "node:http";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { AuthAccessWriteScope, AuthOrchestrationOperateScope } from "@specweave-studio/contracts";
import { currentScreenShareHostProof } from "@specweave-studio/shared/desktopBootstrapToken";
import { DESKTOP_OWNER_PROOF_HEADER } from "@specweave-studio/shared/httpObservability";
import { LIVE_SELECTION_PATH } from "@specweave-studio/shared/liveSelection";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import { DESKTOP_OWNER_SUBJECT } from "../auth/deviceApprover.ts";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as SessionStore from "../auth/SessionStore.ts";
import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { routeLayer } from "./LiveSelectionHttp.ts";

const secret = "live-route-fixture";
const config = Layer.effect(
  ServerConfig.ServerConfig,
  Effect.map(ServerConfig.ServerConfig, (c) =>
    ServerConfig.make({ ...c, desktopBootstrapSecret: secret }),
  ),
).pipe(Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "persi-selection-" })));

const socket = HttpRouter.serve(routeLayer, { disableListenLog: true, disableLogger: true }).pipe(
  Layer.provide(ServerSettings.layerTest({ decisionModel: { provider: "off" } })),
  Layer.provideMerge(EnvironmentAuth.layer),
  Layer.provideMerge(SqlitePersistence.layerMemory),
  Layer.provideMerge(ServerSecretStore.layer),
  Layer.provideMerge(ServerEnvironment.layerIdentity),
  Layer.provideMerge(config),
  Layer.provideMerge(NodeServices.layer),
  Layer.provideMerge(
    NodeHttpServer.layer(() => NodeHttp.createServer(), { host: "127.0.0.1", port: 0 }),
  ),
);

it.live(
  "denies remote, tool or renderer traffic before decoding and never falls back from an unconfigured provider",
  () =>
    Effect.gen(function* () {
      const address = (yield* HttpServer.HttpServer).address;
      if (!("port" in address)) throw new Error("TCP fixture unavailable");
      const url = "http://127.0.0.1:" + address.port + LIVE_SELECTION_PATH;
      const sessions = yield* SessionStore.SessionStore;
      const scopes = [AuthAccessWriteScope, AuthOrchestrationOperateScope];
      const session = yield* sessions.issue({
        subject: DESKTOP_OWNER_SUBJECT,
        method: "bearer-access-token",
        client: { deviceType: "desktop" },
        scopes,
      });
      const auth = yield* EnvironmentAuth.EnvironmentAuth;
      const tool = yield* auth.issueSession({ subject: DESKTOP_OWNER_SUBJECT, scopes });
      const proof = currentScreenShareHostProof(secret, yield* Clock.currentTimeMillis);
      const bearer = { authorization: "Bearer " + session.token };
      const main = { ...bearer, [DESKTOP_OWNER_PROOF_HEADER]: proof };
      const send = (headers: Record<string, string>, body = "{}") =>
        Effect.promise(async () => {
          const res = await fetch(url, {
            method: "POST",
            headers: { "content-type": "application/json", ...headers },
            body,
          });
          expect(res.headers.get("cache-control")).toBe("no-store");
          expect(await res.text()).toEqual('{"id":null}');
          return res.status;
        });
      expect(yield* send({})).toBe(401);
      expect(yield* send(bearer)).toBe(403);
      expect(yield* send({ ...main, authorization: "Bearer " + tool.token })).toBe(403);
      expect(yield* send({ ...main, "x-forwarded-for": "203.0.113.2" })).toBe(403);
      expect(yield* send(main, "X".repeat(8193))).toBe(413);
      expect(yield* send(main)).toBe(400);
      expect(
        yield* send(
          main,
          JSON.stringify({
            engine: "typesafe",
            request: "larger",
            controls: [{ name: "zoom in", id: "AABBCCDDEEFF" }],
          }),
        ),
      ).toBe(200);
    }).pipe(Effect.provide(socket)),
);
