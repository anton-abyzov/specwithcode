import { AuthOrchestrationOperateScope } from "@specweave-studio/contracts";
import {
  LIVE_SELECTION_MAX_BYTES,
  LIVE_SELECTION_PATH,
  LIVE_SELECTION_TIMEOUT_MS,
  parseLiveSelection,
} from "@specweave-studio/shared/liveSelection";
import * as ByteSize from "effect/ByteSize";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";
import { DESKTOP_OWNER_VERIFIER_SECRET, desktopOwnerProofOf } from "../auth/deviceApprover.ts";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import { isOwnApp, ownAppProofKind } from "../auth/personDevice.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import { selectLiveControl } from "./LiveSelection.ts";

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));
const response = (status: number, id: string | null = null) =>
  HttpServerResponse.jsonUnsafe({ id }, { status, headers: { "cache-control": "no-store" } });

/** Main-process proof and the local app's session are both required. No tool, renderer or
 * peer route receives the proof. Capture settings while the route layer is being built. */
export const routeLayer = HttpRouter.use((router) =>
  Effect.gen(function* () {
    const secrets = yield* ServerSecretStore.ServerSecretStore;
    const config = yield* ServerConfig.ServerConfig;
    const settings = yield* ServerSettings.ServerSettingsService;
    yield* router.add(
      "POST",
      LIVE_SELECTION_PATH,
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const auth = yield* EnvironmentAuth.EnvironmentAuth;
        const session = yield* auth.authenticateHttpRequest(request).pipe(Effect.option);
        if (Option.isNone(session)) return response(401);
        const proof = desktopOwnerProofOf(request);
        if (
          !proof ||
          !isOwnApp(session.value, request) ||
          !session.value.scopes.includes(AuthOrchestrationOperateScope) ||
          ownAppProofKind({
            proof,
            launchSecret: config.desktopBootstrapSecret,
            verifier: yield* secrets.get(DESKTOP_OWNER_VERIFIER_SECRET).pipe(
              Effect.map(Option.getOrNull),
              Effect.orElseSucceed(() => null),
            ),
            nowMs: yield* Clock.currentTimeMillis,
          }) === null
        )
          return response(403);
        const length = Number(request.headers["content-length"]);
        if (!Number.isSafeInteger(length) || length < 1 || length > LIVE_SELECTION_MAX_BYTES)
          return response(413);
        const body = yield* request.text.pipe(
          Effect.provideService(
            HttpIncomingMessage.MaxBodySize,
            ByteSize.bytes(LIVE_SELECTION_MAX_BYTES),
          ),
          Effect.option,
        );
        if (Option.isNone(body)) return response(413);
        const query = parseLiveSelection(Option.getOrNull(decode(body.value)));
        if (!query) return response(400);
        const id = yield* selectLiveControl(query).pipe(
          Effect.provideService(ServerSettings.ServerSettingsService, settings),
          Effect.timeout(LIVE_SELECTION_TIMEOUT_MS),
          Effect.orElseSucceed(() => null),
        );
        return response(200, id);
      }),
    );
  }),
);
