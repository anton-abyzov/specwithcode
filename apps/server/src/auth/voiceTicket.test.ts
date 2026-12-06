/**
 * A voice-only phone login (1690) gets no WebSocket ticket: a ticket is a
 * bearer credential the upgrade accepts without the phone's key, and minting
 * it is not a voice call. The phone opens its voice socket with DPoP instead.
 * It gets no session details from `/api/auth/session` either.
 */
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  AuthStandardClientScopes,
  AuthVoiceConverseScope,
  EnvironmentHttpApi,
} from "@specweave-studio/contracts";
import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Crypto from "effect/Crypto";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Etag from "effect/http/Etag";
import * as HttpPlatform from "effect/http/HttpPlatform";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";

import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as EnvironmentAuth from "./EnvironmentAuth.ts";
import * as AuthHttp from "./http.ts";
import * as ServerSecretStore from "./ServerSecretStore.ts";

class AuthTestApi extends HttpApi.make("environment").add(EnvironmentHttpApi.groups.auth) {}

const layerConfig = ServerConfig.layerTest(process.cwd(), { prefix: "studio-voice-ticket-test-" });
const layerRoutes = (capture: (auth: EnvironmentAuth.EnvironmentAuth["Service"]) => void) =>
  Layer.mergeAll(
    Layer.effectDiscard(
      EnvironmentAuth.EnvironmentAuth.pipe(Effect.tap((auth) => Effect.sync(() => capture(auth)))),
    ),
    HttpApiBuilder.layer(AuthTestApi).pipe(
      Layer.provide(AuthHttp.layer),
      Layer.provide(AuthHttp.layerAuthenticatedAuth),
    ),
  ).pipe(
    Layer.provideMerge(
      EnvironmentAuth.layer.pipe(
        Layer.provide(Sqlite.layerMemory),
        Layer.provideMerge(ServerSecretStore.layer),
        Layer.provideMerge(ServerEnvironment.layerIdentity),
        Layer.provide(layerConfig),
      ),
    ),
    Layer.provide(layerConfig),
    Layer.provideMerge(
      HttpPlatform.layer.pipe(
        Layer.provideMerge(NodeServices.layer),
        Layer.provideMerge(Etag.layerWeak),
      ),
    ),
    Layer.provide(NodeServices.layer),
  );

const ticketRequest = (token: string) =>
  new Request("http://127.0.0.1/api/auth/websocket-ticket", {
    method: "POST",
    headers: {
      host: "box.example.ts.net",
      "x-forwarded-proto": "https",
      authorization: `Bearer ${token}`,
    },
  });

it.live(
  "refuses a WebSocket ticket and the session details to a voice-only session, not a full one",
  () =>
    Effect.gen(function* () {
      const crypto = yield* Crypto.Crypto;
      let auth: EnvironmentAuth.EnvironmentAuth["Service"] | undefined;
      const web = HttpRouter.toWebHandler(
        layerRoutes((service) => {
          auth = service;
        }),
        { disableLogger: true },
      );
      const context = Context.make(Crypto.Crypto, crypto);
      const send = (request: Request) => Effect.promise(() => web.handler(request, context));
      try {
        // The router builds its layer on first request.
        yield* send(new Request("http://127.0.0.1/api/auth/session"));
        // A subject the device gate does not hold, so only the scope decides.
        const voice = yield* auth!.issueSession({
          subject: "voice-ticket-test",
          scopes: [AuthVoiceConverseScope],
        });
        const full = yield* auth!.issueSession({
          subject: "voice-ticket-test",
          scopes: AuthStandardClientScopes,
        });

        const refused = yield* send(ticketRequest(voice.token));
        expect(refused.status).toBe(403);
        const issued = yield* send(ticketRequest(full.token));
        expect(issued.status).toBe(200);

        // Nor the session details: a voice login has no use for them.
        const sessionRequest = (token: string) =>
          new Request("http://127.0.0.1/api/auth/session", {
            headers: { host: "box.example.ts.net", authorization: `Bearer ${token}` },
          });
        expect((yield* send(sessionRequest(voice.token))).status).toBe(403);
        expect((yield* send(sessionRequest(full.token))).status).toBe(200);
      } finally {
        yield* Effect.promise(() => web.dispose());
      }
    }).pipe(Effect.provide(NodeServices.layer)),
);
