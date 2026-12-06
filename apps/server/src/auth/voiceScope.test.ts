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
  voiceRpcs,
} from "@specweave-studio/contracts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as FileSystem from "effect/FileSystem";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as RpcTest from "effect/rpc/RpcTest";
import * as Stream from "effect/Stream";

import { lockedPhoneVoiceAt, mintAllowed, mintGrantOf, mintPairingOf } from "../cloud/voiceMint.ts";
import { EMPTY_VOICE_SPEND, encodeVoiceSpend } from "../voice/live/VoiceSpend.ts";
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
 * The voice:converse scope (1690 AC-02): a locked phone may talk to Persi and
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

  it.effect("reaches the handler over a real RPC client, and nothing past the allowlist", () =>
    Effect.gen(function* () {
      const group = RpcGroup.make(...voiceRpcs).middleware(RpcScopeAuthorization);
      const handled: Array<string> = [];
      const status = {
        liveKeySaved: false,
        liveAvailable: false,
        monthlySpentUsd: 0,
        monthlyCapUsd: 10,
        sessionLimitMinutes: 20,
        lockedPhoneVoice: true,
        percy: "ready" as const,
      };
      const client = yield* RpcTest.makeClient(group).pipe(
        Effect.provide(
          Layer.mergeAll(
            group.toLayer({
              [VOICE_RPC_METHODS.ask]: () =>
                Effect.sync(() => handled.push("ask")).pipe(
                  Effect.as({ requestId: "voice:abc:utterance-1", delivery: "started" as const }),
                ),
              [VOICE_RPC_METHODS.reply]: () =>
                Effect.succeed({ state: "done" as const, spoken: "Done.", more: false }),
              [VOICE_RPC_METHODS.liveStart]: () => Effect.die("unused"),
              [VOICE_RPC_METHODS.liveStream]: () => Stream.die("unused"),
              [VOICE_RPC_METHODS.liveSend]: () => Effect.die("unused"),
              [VOICE_RPC_METHODS.liveEnd]: () => Effect.die("unused"),
              [VOICE_RPC_METHODS.status]: () => Effect.succeed(status),
              [VOICE_RPC_METHODS.setLiveKey]: () =>
                Effect.sync(() => handled.push("setLiveKey")).pipe(Effect.as(status)),
              [VOICE_RPC_METHODS.clearLiveKey]: () => Effect.die("unused"),
              [VOICE_RPC_METHODS.updatePreferences]: () => Effect.die("unused"),
            }),
            RpcAuthorization.layer(voiceOnly, undefined, PHONE_DEVICE, approvedPhoneOnly),
          ),
        ),
      );

      expect(
        yield* client[VOICE_RPC_METHODS.ask]({
          utteranceId: "utterance-1",
          text: "What needs me?",
          surface: "carplay",
        }),
      ).toEqual({ requestId: "voice:abc:utterance-1", delivery: "started" });
      expect(
        yield* client[VOICE_RPC_METHODS.setLiveKey]({ key: "sk-test-0000000000000000000000" }).pipe(
          Effect.flip,
        ),
      ).toMatchObject({ _tag: "EnvironmentAuthorizationError" });
      expect(handled).toEqual(["ask"]);
    }).pipe(Effect.scoped),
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

  it.effect("another machine's coordinator key cannot talk to Persi or change the voice key", () =>
    Effect.gen(function* () {
      const coordinator = { kind: "coordinator", environmentId: "env-other" } as AuthPrincipal;
      const ownerOnly = [
        VOICE_RPC_METHODS.ask,
        VOICE_RPC_METHODS.liveStart,
        VOICE_RPC_METHODS.liveStream,
        VOICE_RPC_METHODS.liveSend,
        VOICE_RPC_METHODS.setLiveKey,
        VOICE_RPC_METHODS.clearLiveKey,
        VOICE_RPC_METHODS.updatePreferences,
      ];
      for (const method of ownerOnly)
        expect(RpcAuthorization.refusesOwnerOnlyRpc(method, coordinator)).toBe(true);
      expect(yield* attempt(AuthAdministrativeScopes, VOICE_RPC_METHODS.ask, {}, coordinator)).toBe(
        "Only this machine's owner can talk to its Persi by voice or change its voice settings.",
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

it.layer(NodeServices.layer)("the locked-phone switch at mint (switch off refuses)", (it) => {
  it.effect("refuses a voice proof until the owner saves the switch on, and again after off", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const stateDir = yield* fs.makeTempDirectoryScoped({ prefix: "studio-voice-mint-" });
      const file = `${stateDir}/voice-live.json`;
      const voiceProof = [AuthVoiceConverseScope];
      const save = (lockedPhoneVoice: boolean) =>
        fs.writeFileString(
          file,
          encodeVoiceSpend({
            ...EMPTY_VOICE_SPEND,
            preferences: { ...EMPTY_VOICE_SPEND.preferences, lockedPhoneVoice },
          }),
        );

      // A fresh machine has no voice file: off, so the relay's mint is refused
      // (CloudLink answers CloudLinkProofRejectedError, HTTP 401).
      expect(yield* mintAllowed(voiceProof, lockedPhoneVoiceAt(stateDir))).toBe(false);
      yield* save(true);
      expect(yield* mintAllowed(voiceProof, lockedPhoneVoiceAt(stateDir))).toBe(true);
      yield* save(false);
      expect(yield* mintAllowed(voiceProof, lockedPhoneVoiceAt(stateDir))).toBe(false);
      // A broken file reads as off, never as on.
      yield* fs.writeFileString(file, "{ not json");
      expect(yield* mintAllowed(voiceProof, lockedPhoneVoiceAt(stateDir))).toBe(false);
      // The standard Connect mint never depends on it.
      expect(yield* mintAllowed(["environment:connect"], lockedPhoneVoiceAt(stateDir))).toBe(true);
    }).pipe(Effect.scoped),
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
