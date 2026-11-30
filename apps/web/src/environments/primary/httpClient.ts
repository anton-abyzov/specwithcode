import { makeEnvironmentHttpApiClient } from "@specweave-studio/client-runtime/rpc";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { HttpClient } from "effect/http";

import { resolvePrimaryEnvironmentHttpUrl } from "./target";

type PrimaryEnvironmentHttpApiClient = Effect.Success<
  ReturnType<typeof makeEnvironmentHttpApiClient>
>;

export interface PrimaryEnvironmentHttpClient {
  readonly PrimaryEnvironmentHttpClient: unique symbol;
}

export const PrimaryEnvironmentHttpClient: Context.Service<
  PrimaryEnvironmentHttpClient,
  PrimaryEnvironmentHttpApiClient
> = Context.Service(
  "@specweave-studio/web/environments/primary/httpClient/PrimaryEnvironmentHttpClient",
);

const make = Effect.suspend(() =>
  makeEnvironmentHttpApiClient(resolvePrimaryEnvironmentHttpUrl("/")),
);

/** A client fixed to the address resolved when the layer is built. */
export const layer = Layer.effect(PrimaryEnvironmentHttpClient, make);

/**
 * A client for the service's address as it is now. The desktop follows an
 * installed service that restarts on another port (an update hands off to a
 * new server) and serves the new address to windows; a client built once would
 * keep calling the old port until a reload, so every retry failed the same way.
 * The client is rebuilt only when the address changes.
 */
export function makeCurrentAddressClient(): Effect.Effect<
  PrimaryEnvironmentHttpApiClient,
  never,
  HttpClient.HttpClient
> {
  let cached: { readonly url: string; readonly client: PrimaryEnvironmentHttpApiClient } | null =
    null;
  return Effect.suspend(() => {
    const url = resolvePrimaryEnvironmentHttpUrl("/");
    if (cached?.url === url) return Effect.succeed(cached.client);
    return makeEnvironmentHttpApiClient(url).pipe(
      Effect.tap((client) =>
        Effect.sync(() => {
          cached = { url, client };
        }),
      ),
    );
  });
}

/** Provides the current-address client to one request. */
export function provideCurrentAddressClient(
  current: Effect.Effect<PrimaryEnvironmentHttpApiClient, never, HttpClient.HttpClient>,
) {
  return <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(Effect.provideServiceEffect(PrimaryEnvironmentHttpClient, current));
}
