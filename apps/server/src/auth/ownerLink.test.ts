/**
 * `pair --owner` (1736 AC-10): a headless machine with no app set up approves
 * its first device through a one-time owner link the running server gives the
 * local CLI credential only, since the service never prints its startup link.
 */
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  AuthAdministrativeScopes,
  AuthStandardClientScopes,
  EnvironmentHttpApi,
} from "@specweave-studio/contracts";
import * as Context from "effect/Context";
import * as Crypto from "effect/Crypto";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Etag from "effect/http/Etag";
import * as HttpPlatform from "effect/http/HttpPlatform";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";

import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { OWNER_LINK_LABEL } from "./deviceApprover.ts";
import * as EnvironmentAuth from "./EnvironmentAuth.ts";
import * as AuthHttp from "./http.ts";
import { LOCAL_CLI_CREDENTIAL_SUBJECT } from "./LocalCliCredential.ts";
import * as ServerSecretStore from "./ServerSecretStore.ts";

class AuthTestApi extends HttpApi.make("environment").add(EnvironmentHttpApi.groups.auth) {}

// A headless server: no dev token, and no desktop app has set up its proof here.
const layerConfig = Layer.effect(
  ServerConfig.ServerConfig,
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    return {
      ...config,
      mode: "web",
      devUrl: undefined,
    } satisfies ServerConfig.ServerConfig["Service"];
  }),
).pipe(Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "studio-owner-link-test-" })));

const layerEnvironmentAuth = EnvironmentAuth.layer.pipe(
  Layer.provide(SqlitePersistence.layerMemory),
  Layer.provide(ServerSecretStore.layer),
  Layer.provide(ServerEnvironment.layerIdentity),
  Layer.provide(layerConfig),
);

/** The routes and, through `capture`, the auth service they use. */
const makeLayerRoutes = (capture: (auth: EnvironmentAuth.EnvironmentAuth["Service"]) => void) =>
  Layer.mergeAll(
    Layer.effectDiscard(
      EnvironmentAuth.EnvironmentAuth.pipe(Effect.tap((auth) => Effect.sync(() => capture(auth)))),
    ),
    HttpApiBuilder.layer(AuthTestApi).pipe(
      Layer.provide(AuthHttp.layer),
      Layer.provide(AuthHttp.layerAuthenticatedAuth),
    ),
  ).pipe(
    Layer.provideMerge(layerEnvironmentAuth),
    Layer.provide(layerConfig),
    Layer.provideMerge(
      HttpPlatform.layer.pipe(
        Layer.provideMerge(NodeServices.layer),
        Layer.provideMerge(Etag.layerWeak),
      ),
    ),
    Layer.provide(NodeServices.layer),
  );

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const post = (path: string, body: unknown, headers: Readonly<Record<string, string>> = {}) =>
  new Request(`http://127.0.0.1${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://127.0.0.1", ...headers },
    body: encodeJson(body),
  });

it.live("gives the local CLI an owner link that approves a headless machine's first device", () =>
  Effect.gen(function* () {
    const crypto = yield* Crypto.Crypto;
    const context = Context.make(Crypto.Crypto, crypto);
    let routerAuth: EnvironmentAuth.EnvironmentAuth["Service"] | undefined;
    const layerRoutes = makeLayerRoutes((auth) => {
      routerAuth = auth;
    });
    return yield* Effect.acquireUseRelease(
      Effect.sync(() => HttpRouter.toWebHandler(layerRoutes, { disableLogger: true })),
      (web) =>
        Effect.gen(function* () {
          const call = (request: Request) => Effect.promise(() => web.handler(request, context));
          const json = (response: Response) =>
            Effect.promise(() => response.json() as Promise<Record<string, unknown>>);
          // The router builds its layer on the first request.
          yield* call(new Request("http://127.0.0.1/api/auth/session"));
          const auth = routerAuth!;
          const bearer = (subject: string) =>
            auth
              .issueSession({ subject, scopes: AuthAdministrativeScopes, inMemory: true })
              .pipe(Effect.map((issued) => issued.token));
          const localCli = yield* bearer(LOCAL_CLI_CREDENTIAL_SUBJECT);
          const other = yield* bearer("one-time-token");

          const mint = (token: string, label: string) =>
            call(
              post(
                "/api/auth/pairing-token",
                { scopes: AuthStandardClientScopes, label },
                { authorization: `Bearer ${token}` },
              ),
            ).pipe(Effect.flatMap(json));
          /** Redeems a credential in a browser and asks whether that session is the owner. */
          const ownerAfterRedeeming = (credential: unknown) =>
            Effect.gen(function* () {
              const signIn = yield* call(
                post("/api/auth/browser-session", { credential: String(credential) }),
              );
              expect(signIn.status).toBe(200);
              const cookie = signIn.headers.getSetCookie()[0]?.split(";", 1)[0] ?? "";
              const state = yield* json(
                yield* call(
                  new Request("http://127.0.0.1/api/auth/session", { headers: { cookie } }),
                ),
              );
              return state.machineOwner;
            });

          const owner = yield* mint(localCli, OWNER_LINK_LABEL);
          // The startup link carries no label; an ordinary token echoes the one asked for.
          expect(owner.label).toBeUndefined();
          expect(yield* ownerAfterRedeeming(owner.credential)).toBe(true);

          // Another session asking with that label gets an ordinary token, not the owner.
          const ordinary = yield* mint(other, OWNER_LINK_LABEL);
          expect(ordinary.label).toBe(OWNER_LINK_LABEL);
          expect(yield* ownerAfterRedeeming(ordinary.credential)).toBe(false);
          // So does the local CLI without the label.
          const plain = yield* mint(localCli, "specweave-studio pair");
          expect(yield* ownerAfterRedeeming(plain.credential)).toBe(false);
        }),
      (web) => Effect.promise(() => web.dispose()),
    );
  }).pipe(Effect.provide(NodeServices.layer)),
);
