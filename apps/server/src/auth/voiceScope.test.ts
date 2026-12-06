import {
  type AuthEnvironmentScope,
  type AuthPrincipal,
  AuthAdministrativeScopes,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  AuthStandardClientScopes,
  AuthVoiceConverseScope,
  CLIENT_GUARDED_RPC_SCOPES,
  ORCHESTRATION_V2_WS_METHODS,
  RpcScopeAuthorization,
  VOICE_CONVERSE_RPC_METHODS,
  VOICE_RPC_METHODS,
  VOICE_RPC_SCOPES,
  WS_METHODS,
} from "@specweave-studio/contracts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { lockedPhoneVoiceAt, mintAllowed, mintGrantOf, mintPairingOf } from "../cloud/voiceMint.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ConnectDeviceTrust from "../fleet/ConnectDeviceTrust.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as EnvironmentAuth from "./EnvironmentAuth.ts";
import { personDeviceCandidate } from "./personDevice.ts";
import * as RpcAuthorization from "./RpcAuthorization.ts";
import * as ServerSecretStore from "./ServerSecretStore.ts";
import { approveConnectPhone } from "./voicePhoneApproval.testkit.ts";

/**
 * The voice:converse scope (1690 AC-02): a locked phone may talk to Percy and
 * nothing else. It cannot answer cards, read threads or change settings.
 */
const voiceOnly = [AuthVoiceConverseScope] as const;
const missing = (scope: AuthEnvironmentScope) => RpcAuthorization.rpcAuthorizationError(scope);

/** The approved phone behind the voice connections here; any other key is not approved. */
const PHONE_DEVICE = ConnectDeviceTrust.deviceKeyOfThumbprint("phone-key");
const approvedPhoneOnly = {
  isApproved: (key: string) => Effect.succeed(key === PHONE_DEVICE),
} as unknown as ConnectDeviceTrust.ConnectDeviceTrustShape;

/** One call through the check a connection with `scopes` gets; "ran" when it reaches its handler. */
const attempt = (
  scopes: ReadonlyArray<AuthEnvironmentScope>,
  method: string,
  payload: unknown = {},
  principal?: AuthPrincipal,
  deviceKey: string | null = PHONE_DEVICE,
) =>
  Effect.gen(function* () {
    const authorize = yield* RpcScopeAuthorization;
    return yield* authorize(
      Effect.succeed("ran") as never,
      {
        rpc: { _tag: method },
        payload,
      } as never,
    ).pipe(
      Effect.match({
        onFailure: (error) => (error as { message?: string }).message ?? "refused",
        onSuccess: (value) => String(value),
      }),
    );
  }).pipe(
    Effect.provide(RpcAuthorization.layer(scopes, principal, deviceKey ?? undefined)),
    Effect.provideService(ConnectDeviceTrust.ConnectDeviceTrust, approvedPhoneOnly),
  );

const ALLOWED = [
  VOICE_RPC_METHODS.ask,
  VOICE_RPC_METHODS.reply,
  VOICE_RPC_METHODS.liveStart,
  VOICE_RPC_METHODS.liveStream,
  VOICE_RPC_METHODS.liveSend,
  VOICE_RPC_METHODS.liveEnd,
  VOICE_RPC_METHODS.status,
] as const;
const SETTINGS = [
  VOICE_RPC_METHODS.setLiveKey,
  VOICE_RPC_METHODS.clearLiveKey,
  VOICE_RPC_METHODS.updatePreferences,
] as const;

describe("a voice:converse session", () => {
  it("is allowed exactly the seven voice calls", () => {
    expect([...VOICE_CONVERSE_RPC_METHODS].toSorted()).toEqual([...ALLOWED].toSorted());
  });

  it.effect("reaches each voice call", () =>
    Effect.gen(function* () {
      const outcomes = yield* Effect.forEach(ALLOWED, (method) => attempt(voiceOnly, method));
      expect(outcomes).toEqual(ALLOWED.map(() => "ran"));
    }),
  );

  it.effect("is refused every voice call once its phone is no longer approved", () =>
    Effect.gen(function* () {
      const removed = ConnectDeviceTrust.deviceKeyOfThumbprint("removed-phone-key");
      for (const deviceKey of [removed, null]) {
        const outcomes = yield* Effect.forEach(ALLOWED, (method) =>
          attempt(voiceOnly, method, {}, undefined, deviceKey),
        );
        expect(outcomes).toEqual(
          ALLOWED.map(() => RpcAuthorization.VOICE_PHONE_NOT_APPROVED_MESSAGE),
        );
      }
    }),
  );

  it.effect("cannot answer a card", () =>
    Effect.gen(function* () {
      const answer = {
        command: {
          type: "runtime-request.respond",
          commandId: "cmd-1",
          threadId: "thread-1",
          requestId: "request-1",
          decision: "accept",
        },
      };
      expect(yield* attempt(voiceOnly, ORCHESTRATION_V2_WS_METHODS.dispatchCommand, answer)).toBe(
        missing(AuthOrchestrationReadScope).message,
      );
    }),
  );

  it.effect("cannot read a thread", () =>
    Effect.gen(function* () {
      const reads = [
        ORCHESTRATION_V2_WS_METHODS.getThreadProjection,
        ORCHESTRATION_V2_WS_METHODS.subscribeThread,
        ORCHESTRATION_V2_WS_METHODS.subscribeShell,
        ORCHESTRATION_V2_WS_METHODS.searchThreads,
      ];
      const outcomes = yield* Effect.forEach(reads, (method) =>
        attempt(voiceOnly, method, { threadId: "thread-1" }),
      );
      expect(outcomes).toEqual(reads.map(() => missing(AuthOrchestrationReadScope).message));
    }),
  );

  it.effect("cannot change settings, even with an empty patch", () =>
    Effect.gen(function* () {
      // An empty patch asks for no scope at all; a voice session still never gets through.
      for (const patch of [{}, { enableAssistantStreaming: true }])
        expect(yield* attempt(voiceOnly, WS_METHODS.serverUpdateSettings, { patch })).toBe(
          missing(AuthOrchestrationReadScope).message,
        );
      const settings = yield* Effect.forEach(SETTINGS, (method) =>
        attempt(voiceOnly, method, { key: "sk-test-0000000000000000000000" }),
      );
      expect(settings).toEqual(SETTINGS.map(() => missing(AuthOrchestrationReadScope).message));
    }),
  );

  it.effect("cannot spend the owner's ElevenLabs credit", () =>
    Effect.gen(function* () {
      expect(yield* attempt(voiceOnly, WS_METHODS.voiceSynthesize, { text: "hello" })).toBe(
        missing(AuthOrchestrationReadScope).message,
      );
    }),
  );

  it.effect("is refused every other call on the socket", () =>
    Effect.gen(function* () {
      const everyMethod = new Set([
        ...Object.keys(RpcAuthorization.RPC_REQUIRED_SCOPES),
        ...Object.keys(CLIENT_GUARDED_RPC_SCOPES),
        ...Object.keys(VOICE_RPC_SCOPES),
      ]);
      const others = [...everyMethod].filter((method) => !VOICE_CONVERSE_RPC_METHODS.has(method));
      expect(others.length).toBeGreaterThan(300);
      const outcomes = yield* Effect.forEach(others, (method) => attempt(voiceOnly, method));
      const reached = others.filter((_, index) => outcomes[index] === "ran");
      expect(reached).toEqual([]);
    }),
  );

  it.effect("matches method names exactly, never by prefix", () =>
    Effect.gen(function* () {
      for (const method of ["voice.askAll", "voice.", "voice.ask ", "Voice.ask"])
        expect(yield* attempt(voiceOnly, method)).toBe(missing(AuthOrchestrationReadScope).message);
    }),
  );
});

describe("the voice calls for other sessions", () => {
  it.effect("a full phone session reaches the seven voice calls", () =>
    Effect.gen(function* () {
      const outcomes = yield* Effect.forEach(ALLOWED, (method) =>
        attempt(AuthStandardClientScopes, method),
      );
      expect(outcomes).toEqual(ALLOWED.map(() => "ran"));
    }),
  );

  it.effect("only settings:write may save the key or change the limits", () =>
    Effect.gen(function* () {
      const readAndOperate = [AuthOrchestrationReadScope, AuthOrchestrationOperateScope];
      const refused = yield* Effect.forEach(SETTINGS, (method) => attempt(readAndOperate, method));
      expect(refused).toEqual(SETTINGS.map(() => missing(AuthSettingsWriteScope).message));
      const allowed = yield* Effect.forEach(SETTINGS, (method) =>
        attempt([...readAndOperate, AuthSettingsWriteScope], method),
      );
      expect(allowed).toEqual(SETTINGS.map(() => "ran"));
    }),
  );

  it.effect("a session with no scope is refused each voice call", () =>
    Effect.gen(function* () {
      expect(yield* attempt([], VOICE_RPC_METHODS.ask)).toBe(
        missing(AuthOrchestrationOperateScope).message,
      );
      expect(yield* attempt([], VOICE_RPC_METHODS.reply)).toBe(
        missing(AuthOrchestrationReadScope).message,
      );
    }),
  );

  it("never grants the voice scope to an existing kind of session", () => {
    expect(AuthStandardClientScopes).not.toContain(AuthVoiceConverseScope);
    expect(AuthAdministrativeScopes).not.toContain(AuthVoiceConverseScope);
    for (const access of ["read-only", "full-access"] as const)
      expect(EnvironmentAuth.mcpClientScopes(access)).not.toContain(AuthVoiceConverseScope);
  });
});

describe("a voice session is not a person's device", () => {
  const connect = {
    subject: "cloud-connect",
    proofKeyThumbprint: "0vC2F1sT6mE8Yt7j3cQk9bZx5uPa4LdR1nWg0HsXyAe",
    principal: { kind: "device" },
    clientDeviceType: "mobile",
  } as const;

  it("refuses it screen sharing, machine links and a person's card answer", () => {
    expect(personDeviceCandidate({ ...connect, scopes: voiceOnly })).toEqual({
      refusal: "voice_only",
    });
    expect(personDeviceCandidate({ ...connect, scopes: new Set(voiceOnly) })).toEqual({
      refusal: "voice_only",
    });
    expect(personDeviceCandidate({ ...connect, scopes: AuthStandardClientScopes })).toMatchObject({
      device: { kind: "connect" },
    });
  });
});

describe("minting a voice credential", () => {
  it("is refused unless the owner turned locked-phone voice on", () => {
    expect(mintGrantOf([AuthVoiceConverseScope], false)).toBeNull();
    expect(mintGrantOf([AuthVoiceConverseScope], true)).toBe("voice");
    expect(mintGrantOf(["environment:connect"], false)).toBe("standard");
    expect(mintGrantOf(["environment:connect"], true)).toBe("standard");
  });

  it("asks for exactly one scope", () => {
    expect(mintGrantOf(["environment:connect", AuthVoiceConverseScope], true)).toBeNull();
    expect(mintGrantOf([AuthVoiceConverseScope, AuthVoiceConverseScope], true)).toBeNull();
    expect(mintGrantOf([], true)).toBeNull();
    expect(mintGrantOf(["environment:status"], true)).toBeNull();
  });

  it("issues only the voice scope, on the same Connect subject", () => {
    expect(mintPairingOf([AuthVoiceConverseScope])).toEqual({
      scopes: [AuthVoiceConverseScope],
      label: "SpecWithCode Connect voice",
    });
    expect(mintPairingOf(["environment:connect"])).toEqual({
      scopes: AuthStandardClientScopes,
      label: "SpecWithCode Connect connect",
    });
  });

  it.effect("reads the switch only for a voice proof", () =>
    Effect.gen(function* () {
      const never = Effect.die("the switch was read");
      expect(yield* mintAllowed(["environment:connect"], never)).toBe(true);
      expect(yield* mintAllowed(["environment:status"], never)).toBe(false);
      expect(yield* mintAllowed([AuthVoiceConverseScope], Effect.succeed(false))).toBe(false);
      expect(yield* mintAllowed([AuthVoiceConverseScope], Effect.succeed(true))).toBe(true);
    }),
  );
});

describe("the locked-phone switch at mint", () => {
  it.effect("is off until the voice settings land, so a voice proof is refused", () =>
    Effect.gen(function* () {
      expect(yield* mintAllowed([AuthVoiceConverseScope], lockedPhoneVoiceAt("/nowhere"))).toBe(
        false,
      );
      expect(yield* mintAllowed(["environment:connect"], lockedPhoneVoiceAt("/nowhere"))).toBe(
        true,
      );
    }),
  );
});

const layerEnvironmentAuth = EnvironmentAuth.layer.pipe(
  Layer.provideMerge(SqlitePersistence.layerMemory),
  Layer.provide(ServerSecretStore.layer),
  Layer.provide(ServerEnvironment.layerIdentity),
  Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "studio-voice-scope-test-" })),
);
const metadata = { deviceType: "mobile" as const, os: "iOS", browser: "App" };

it.layer(NodeServices.layer)("redeeming a voice credential", (it) => {
  it.effect("yields only voice:converse, whatever the phone asks for", () =>
    Effect.gen(function* () {
      const auth = yield* EnvironmentAuth.EnvironmentAuth;
      const proofKeyThumbprint = "voice-scope-phone-key";
      yield* approveConnectPhone(proofKeyThumbprint);
      const voiceLink = () =>
        auth.createPairingLink({
          ...mintPairingOf([AuthVoiceConverseScope]),
          subject: "cloud-connect",
          ttl: Duration.minutes(2),
          proofKeyThumbprint,
        });

      const omitted = yield* auth.exchangeBootstrapCredentialForAccessToken(
        (yield* voiceLink()).credential,
        undefined,
        metadata,
        { proofKeyThumbprint },
      );
      expect(omitted.scope).toBe("voice:converse");

      const exact = yield* auth.exchangeBootstrapCredentialForAccessToken(
        (yield* voiceLink()).credential,
        [AuthVoiceConverseScope],
        metadata,
        { proofKeyThumbprint },
      );
      expect(exact.scope).toBe("voice:converse");

      // Asking for the standard scopes gets nothing, not a wider session.
      const wider = yield* auth
        .exchangeBootstrapCredentialForAccessToken(
          (yield* voiceLink()).credential,
          AuthStandardClientScopes,
          metadata,
          { proofKeyThumbprint },
        )
        .pipe(Effect.flip);
      expect(wider._tag).toBe("ServerAuthScopeNotGrantedError");
    }).pipe(Effect.provide(layerEnvironmentAuth)),
  );
});
