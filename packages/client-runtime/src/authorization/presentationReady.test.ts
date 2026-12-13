import { AuthStandardClientScopes, EnvironmentId } from "@specweave-studio/contracts";
import type { RelayEnvironmentConnectResponse } from "@specweave-studio/contracts/relay";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as ManagedRelay from "../relay/managedRelay.ts";
import * as RpcHttp from "../rpc/http.ts";
import * as ClientCapabilities from "../platform/capabilities.ts";
import * as RemoteEnvironmentAuthorization from "./service.ts";
import * as TokenStore from "./tokenStore.ts";

const ENVIRONMENT_ID = EnvironmentId.make("environment-1");
const ENDPOINT = {
  httpBaseUrl: "https://environment.example.test",
  wsBaseUrl: "wss://environment.example.test",
  providerKind: "cloudflare_tunnel" as const,
};
const BOOTSTRAP: RelayEnvironmentConnectResponse = {
  environmentId: ENVIRONMENT_ID,
  endpoint: ENDPOINT,
  credential: "relay-bootstrap",
  expiresAt: "2026-06-06T01:00:00.000Z",
};
const descriptor = () =>
  Response.json({
    environmentId: ENVIRONMENT_ID,
    label: "Remote environment",
    platform: { os: "linux", arch: "x64" },
    serverVersion: "0.0.0-test",
    capabilities: { repositoryIdentity: true },
  });
const accessToken = () =>
  Response.json({
    access_token: "fresh-access-token",
    issued_token_type: "urn:ietf:params:oauth:token-type:access_token",
    token_type: "DPoP",
    expires_in: 3_600,
    scope: AuthStandardClientScopes.join(" "),
  });
const websocketTicket = (ticket: string) =>
  Response.json({ ticket, expiresAt: "2026-06-06T01:00:00.000Z" });

/** The sign-in to a machine over Connect, with the client saying who it is as given. */
const signInWith = (
  presentation: ClientCapabilities.ClientPresentation["Service"],
  responses: ReadonlyArray<Response>,
) => {
  const calls: Array<readonly [RequestInfo | URL, RequestInit]> = [];
  let next = 0;
  const fetchFn = ((input, init) => {
    calls.push([input, init ?? {}]);
    const response = responses[next++];
    return response === undefined
      ? Promise.reject(new Error(`Unexpected fetch call to ${String(input)}`))
      : Promise.resolve(response);
  }) satisfies typeof fetch;
  const tokens = new Map<EnvironmentId, TokenStore.RemoteDpopAccessToken>();
  const unexpected = () => Effect.die("Unexpected relay request");
  const layer = RemoteEnvironmentAuthorization.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        RpcHttp.layerRemoteHttpClient(fetchFn),
        Layer.succeed(
          ManagedRelay.ManagedRelayDpopSigner,
          ManagedRelay.ManagedRelayDpopSigner.of({
            thumbprint: Effect.succeed("thumbprint-1"),
            createProof: (input) => Effect.succeed(`proof:${input.url}`),
          }),
        ),
        Layer.succeed(
          ManagedRelay.ManagedRelayClient,
          ManagedRelay.ManagedRelayClient.of({
            relayUrl: "https://relay.example.test",
            getManagedTunnelPolicy: unexpected,
            listEnvironments: unexpected,
            listDevices: unexpected,
            createEnvironmentLinkChallenge: unexpected,
            linkEnvironment: unexpected,
            unlinkEnvironment: unexpected,
            deleteAccount: unexpected,
            getEnvironmentStatus: unexpected,
            connectEnvironment: () => Effect.succeed(BOOTSTRAP),
            registerDevice: unexpected,
            unregisterDevice: unexpected,
            registerLiveActivity: unexpected,
            listPhones: unexpected,
            removePhone: unexpected,
            getAgentActivitySnapshot: unexpected,
            resetTokenCache: Effect.void,
          }),
        ),
        Layer.succeed(ClientCapabilities.CloudSession, {
          identity: Effect.succeedSome({ accountId: "account-1" }),
          clerkToken: Effect.succeed("clerk-session"),
        }),
        Layer.succeed(ClientCapabilities.RelayDeviceIdentity, {
          deviceId: Effect.succeedSome("device-1"),
        }),
        Layer.succeed(
          TokenStore.RemoteDpopAccessTokenStore,
          TokenStore.RemoteDpopAccessTokenStore.of({
            get: (id) => Effect.sync(() => Option.fromUndefinedOr(tokens.get(id))),
            put: (token) => Effect.sync(() => void tokens.set(token.environmentId, token)),
            remove: (id) => Effect.sync(() => void tokens.delete(id)),
          }),
        ),
        Layer.succeed(
          ClientCapabilities.ClientPresentation,
          ClientCapabilities.ClientPresentation.of(presentation),
        ),
      ),
    ),
  );
  const exchanges = () =>
    calls
      .filter(([url]) => String(url).endsWith("/oauth/token"))
      .map(([, init]) =>
        Object.fromEntries(
          new URLSearchParams(
            init.body instanceof Uint8Array
              ? new TextDecoder().decode(init.body)
              : String(init.body),
          ),
        ),
      );
  return { layer, exchanges };
};

const authorize = Effect.gen(function* () {
  const remote = yield* RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization;
  return yield* remote.authorizeDpop({ expectedEnvironmentId: ENVIRONMENT_ID });
});

describe("the name a client gives at its first sign-in to a machine", () => {
  it.effect("is waited for: the machine keeps the name this sign-in carries", () =>
    Effect.gen(function* () {
      // The app's window learns its own machine's name a moment after it starts.
      let label = "SpecWithCode Desktop";
      let waits = 0;
      const signIn = signInWith(
        {
          get metadata() {
            return { label, deviceType: "desktop" as const, os: "test" };
          },
          ready: Effect.sync(() => {
            waits += 1;
            label = "Office Mac";
          }),
        },
        [descriptor(), accessToken(), websocketTicket("first"), websocketTicket("second")],
      );
      yield* Effect.gen(function* () {
        yield* authorize;
        // A token already held gives no name to anyone: nothing is waited for again.
        yield* authorize;
      }).pipe(Effect.provide(signIn.layer));
      expect(signIn.exchanges()).toHaveLength(1);
      expect(signIn.exchanges()[0]).toMatchObject({
        client_label: "Office Mac",
        client_device_type: "desktop",
      });
      expect(waits).toBe(1);
    }),
  );

  it.effect("is sent at once by a client that has nothing to wait for", () =>
    Effect.gen(function* () {
      const signIn = signInWith(
        { metadata: { label: "A browser tab", deviceType: "desktop", os: "test" } },
        [descriptor(), accessToken(), websocketTicket("first")],
      );
      yield* authorize.pipe(Effect.provide(signIn.layer));
      expect(signIn.exchanges()).toMatchObject([{ client_label: "A browser tab" }]);
    }),
  );
});
