import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import {
  AuthAdministrativeScopes,
  AuthEnvironmentScopes,
  AuthGrantScopes,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  AuthStandardClientScopes,
  AuthVoiceConverseScope,
  authScopeRequiredResponse,
  authScopeResponse,
} from "./auth.ts";
import { clientRpcRequiredScopes, rpcAllowedByVoiceScope } from "./clientRpcPermissions.ts";
import {
  RelayCloudMintCredentialProofPayload,
  RelayDpopAccessTokenScope,
  RelayEnvironmentConnectRequest,
} from "./relay.ts";
import {
  VoiceAskInput,
  VOICE_LIVE_SEND_MAX,
  VoiceLiveDownlink,
  VoiceLiveSendInput,
  VoiceLiveStartInput,
  VoiceLiveStartResult,
  VoiceLiveUplink,
  VoiceReplyInput,
  VoiceSetLiveKeyInput,
  VoiceUpdatePreferencesInput,
  voiceRpcs,
} from "./voice.ts";
import { VOICE_CONVERSE_RPC_METHODS, VOICE_RPC_METHODS } from "./voiceMethods.ts";

const decodeScopes = Schema.decodeUnknownSync(AuthEnvironmentScopes);
const decodeGrants = Schema.decodeUnknownSync(AuthGrantScopes);

/** Base64 of `bytes` zero bytes: silence in 24 kHz PCM16. */
const zeros = (bytes: number) => btoa("\0".repeat(bytes));

const decodes = (schema: Schema.Top, value: unknown) =>
  Schema.decodeUnknownExit(schema as never)(value)._tag === "Success";

describe("voice:converse scope (1690 AC-02)", () => {
  it("is a grantable scope that no existing kind of session carries", () => {
    expect(decodeScopes(["voice:converse"])).toEqual(["voice:converse"]);
    expect(decodeGrants(["voice:converse"])).toEqual(["voice:converse"]);
    expect(AuthStandardClientScopes).not.toContain(AuthVoiceConverseScope);
    expect(AuthAdministrativeScopes).not.toContain(AuthVoiceConverseScope);
  });

  it("stays readable by clients that know only the original scopes", () => {
    expect(authScopeResponse([AuthVoiceConverseScope])).toEqual({
      scopes: [],
      permissions: ["voice:converse"],
    });
    expect(authScopeRequiredResponse(AuthVoiceConverseScope)).toEqual({
      requiredScope: AuthOrchestrationOperateScope,
      requiredPermission: AuthVoiceConverseScope,
    });
  });

  it("allows exactly the seven conversation calls, by exact name", () => {
    expect([...VOICE_CONVERSE_RPC_METHODS].toSorted()).toEqual(
      [
        VOICE_RPC_METHODS.ask,
        VOICE_RPC_METHODS.liveEnd,
        VOICE_RPC_METHODS.liveSend,
        VOICE_RPC_METHODS.liveStart,
        VOICE_RPC_METHODS.liveStream,
        VOICE_RPC_METHODS.reply,
        VOICE_RPC_METHODS.status,
      ].toSorted(),
    );
    for (const method of Object.values(VOICE_RPC_METHODS))
      expect(rpcAllowedByVoiceScope(method)).toBe(VOICE_CONVERSE_RPC_METHODS.has(method));
    expect(rpcAllowedByVoiceScope("voice.synthesize")).toBe(false);
    expect(rpcAllowedByVoiceScope("voice.transcribe")).toBe(false);
    expect(rpcAllowedByVoiceScope("voice.ask2")).toBe(false);
    expect(rpcAllowedByVoiceScope("orchestration.dispatchCommand")).toBe(false);
  });

  it("asks a full session for operate, read or settings:write on each voice call", () => {
    const expected = {
      [VOICE_RPC_METHODS.ask]: [AuthOrchestrationOperateScope],
      [VOICE_RPC_METHODS.reply]: [AuthOrchestrationReadScope],
      [VOICE_RPC_METHODS.liveStart]: [AuthOrchestrationOperateScope],
      [VOICE_RPC_METHODS.liveStream]: [AuthOrchestrationOperateScope],
      [VOICE_RPC_METHODS.liveSend]: [AuthOrchestrationOperateScope],
      [VOICE_RPC_METHODS.liveEnd]: [AuthOrchestrationOperateScope],
      [VOICE_RPC_METHODS.status]: [AuthOrchestrationReadScope],
      [VOICE_RPC_METHODS.setLiveKey]: [AuthSettingsWriteScope],
      [VOICE_RPC_METHODS.clearLiveKey]: [AuthSettingsWriteScope],
      [VOICE_RPC_METHODS.updatePreferences]: [AuthSettingsWriteScope],
    };
    const actual = Object.fromEntries(
      Object.values(VOICE_RPC_METHODS).map((method) => [
        method,
        clientRpcRequiredScopes(method, {}),
      ]),
    );
    expect(actual).toEqual(expected);
  });

  it("has one RPC per method name", () => {
    expect(voiceRpcs.map((rpc) => rpc._tag).toSorted()).toEqual(
      Object.values(VOICE_RPC_METHODS).toSorted(),
    );
  });
});

describe("voice call inputs", () => {
  it("bounds an utterance", () => {
    const ask = { utteranceId: "utterance-1", text: "What needs me?", surface: "carplay" };
    expect(decodes(VoiceAskInput, ask)).toBe(true);
    expect(decodes(VoiceAskInput, { ...ask, language: "en-US" })).toBe(true);
    expect(decodes(VoiceAskInput, { ...ask, utteranceId: "short" })).toBe(false);
    expect(decodes(VoiceAskInput, { ...ask, utteranceId: "has space here" })).toBe(false);
    expect(decodes(VoiceAskInput, { ...ask, text: "" })).toBe(false);
    expect(decodes(VoiceAskInput, { ...ask, text: "a".repeat(2001) })).toBe(false);
    expect(decodes(VoiceAskInput, { ...ask, surface: "android-auto" })).toBe(false);
    expect(decodes(VoiceAskInput, { ...ask, language: "english please" })).toBe(false);
  });

  it("bounds a reply wait and a live start", () => {
    expect(decodes(VoiceReplyInput, { requestId: "voice:a:b", waitMs: 25_000 })).toBe(true);
    expect(decodes(VoiceReplyInput, { requestId: "voice:a:b", waitMs: 25_001 })).toBe(false);
    const start = { turnId: "turn-000001", locale: "en_US", surface: "carplay" };
    expect(decodes(VoiceLiveStartInput, start)).toBe(true);
    expect(decodes(VoiceLiveStartInput, { turnId: "turn-000001" })).toBe(true);
    expect(decodes(VoiceLiveStartInput, { ...start, locale: "en-US" })).toBe(true);
    expect(decodes(VoiceLiveStartInput, { ...start, locale: "english" })).toBe(false);
    // Every form iOS gives for Locale.current.identifier, `@` keywords included.
    const ask = { utteranceId: "utterance-1", text: "What needs me?", surface: "carplay" };
    for (const locale of [
      "en_US@calendar=japanese",
      "en_US@rg=gbzzzz",
      "en_US@calendar=islamic-civil;numbers=arab;rg=gbzzzz",
      "zh-Hans_CN",
      "sr-Latn_RS",
      "es_419",
      "en_US_POSIX",
      "en-US-u-ca-japanese",
      "zh-Hant_HK@calendar=islamic-umalqura;fw=mon;hours=h23;ms=uksystem;mu=fahrenheit;numbers=arab;rg=gbzzzz",
    ]) {
      expect(decodes(VoiceLiveStartInput, { ...start, locale })).toBe(true);
      expect(decodes(VoiceAskInput, { ...ask, language: locale })).toBe(true);
    }
    for (const locale of ["", "en US", "en_US\n", `en_${"A".repeat(255)}`])
      expect(decodes(VoiceLiveStartInput, { ...start, locale })).toBe(false);
    expect(decodes(VoiceLiveStartInput, { ...start, turnId: "short" })).toBe(false);
    // The WebRTC shape is gone (D-08): an SDP offer is refused, not read as a start.
    expect(decodes(VoiceLiveStartInput, { transport: { type: "webrtc-offer", sdp: "v=0" } })).toBe(
      false,
    );
  });

  it("answers a live start with a session id and no OpenAI credential", () => {
    const result = {
      sessionId: "live_1",
      secondsLeft: 1200,
      nextSeq: 0,
      endsAt: "2026-12-06T10:20:00.000Z",
      monthlySpentUsd: 0.4,
      monthlyCapUsd: 10,
    };
    expect(decodes(VoiceLiveStartResult, result)).toBe(true);
    expect(decodes(VoiceLiveStartResult, { ...result, secondsLeft: -1 })).toBe(false);
    const { nextSeq: _nextSeq, ...withoutSeq } = result;
    expect(decodes(VoiceLiveStartResult, withoutSeq)).toBe(false);
  });

  it("reads the phone's uplink and downlink in its Codable shapes", () => {
    const frame = zeros(960);
    expect(frame).toHaveLength(1_280);
    expect(decodes(VoiceLiveUplink, { audio: { seq: 0, pcm: frame } })).toBe(true);
    expect(decodes(VoiceLiveUplink, { interrupt: {} })).toBe(true);
    expect(decodes(VoiceLiveUplink, { close: {} })).toBe(true);
    expect(decodes(VoiceLiveUplink, { audio: { seq: -1, pcm: frame } })).toBe(false);
    expect(decodes(VoiceLiveUplink, { audio: { seq: 1.5, pcm: frame } })).toBe(false);
    expect(decodes(VoiceLiveUplink, { audio: { seq: 0, pcm: "not base64!" } })).toBe(false);
    // At most 100 ms per message.
    const tooLong = zeros(4_802);
    expect(decodes(VoiceLiveUplink, { audio: { seq: 0, pcm: tooLong } })).toBe(false);
    expect(decodes(VoiceLiveUplink, { hello: {} })).toBe(false);

    const piece = zeros(4_800);
    expect(decodes(VoiceLiveDownlink, { audio: { pcm: piece } })).toBe(true);
    expect(decodes(VoiceLiveDownlink, { speechStarted: {} })).toBe(true);
    expect(decodes(VoiceLiveDownlink, { interrupted: {} })).toBe(true);
    expect(decodes(VoiceLiveDownlink, { voice: { id: "gpt:marin" } })).toBe(true);
    expect(decodes(VoiceLiveDownlink, { voice: { id: "marin" } })).toBe(false);
    expect(decodes(VoiceLiveDownlink, { heard: { text: "Is CI green?" } })).toBe(true);
    expect(decodes(VoiceLiveDownlink, { ended: {} })).toBe(true);
    expect(decodes(VoiceLiveDownlink, { ended: { reason: "spendLimit" } })).toBe(true);
    expect(decodes(VoiceLiveDownlink, { ended: { reason: "spend-limit" } })).toBe(false);
    expect(decodes(VoiceLiveDownlink, { heard: { text: "" } })).toBe(false);
  });

  it("takes between 1 and 25 uplink messages per send", () => {
    const frame = { audio: { seq: 0, pcm: zeros(960) } };
    const send = (count: number) => ({
      sessionId: "live_1",
      messages: Array.from({ length: count }, () => frame),
    });
    expect(VOICE_LIVE_SEND_MAX).toBe(25);
    expect(decodes(VoiceLiveSendInput, send(25))).toBe(true);
    expect(decodes(VoiceLiveSendInput, send(26))).toBe(false);
    expect(decodes(VoiceLiveSendInput, send(0))).toBe(false);
  });

  it("bounds the key and the limits", () => {
    expect(decodes(VoiceSetLiveKeyInput, { key: "sk-test-0000000000000000000000" })).toBe(true);
    expect(decodes(VoiceSetLiveKeyInput, { key: "sk-test 'quoted' key value here" })).toBe(false);
    expect(decodes(VoiceSetLiveKeyInput, { key: "too-short" })).toBe(false);
    expect(decodes(VoiceUpdatePreferencesInput, { monthlyCapUsd: 10 })).toBe(true);
    expect(decodes(VoiceUpdatePreferencesInput, { monthlyCapUsd: 101 })).toBe(false);
    expect(decodes(VoiceUpdatePreferencesInput, { sessionLimitMinutes: 0 })).toBe(false);
    expect(decodes(VoiceUpdatePreferencesInput, { lockedPhoneVoice: true })).toBe(true);
  });
});

describe("relay voice credential", () => {
  it("lets a phone ask the relay for a voice-only token and connect", () => {
    expect(decodes(RelayDpopAccessTokenScope, "voice:converse")).toBe(true);
    expect(decodes(RelayEnvironmentConnectRequest, { scope: "voice:converse" })).toBe(true);
    expect(decodes(RelayEnvironmentConnectRequest, {})).toBe(true);
    expect(decodes(RelayEnvironmentConnectRequest, { scope: "environment:connect" })).toBe(false);
  });

  it("carries the voice scope in the relay's mint proof", () => {
    const proof = {
      iss: "https://relay.example.test",
      aud: "studio-env:env-1",
      sub: "user_123",
      jti: "jti-1",
      iat: 100,
      exp: 200,
      environmentId: "env-1",
      clientProofKeyThumbprint: "key",
      cnf: { jkt: "key" },
      nonce: "nonce-1",
    };
    for (const scope of [["environment:connect"], ["voice:converse"]])
      expect(decodes(RelayCloudMintCredentialProofPayload, { ...proof, scope })).toBe(true);
    expect(decodes(RelayCloudMintCredentialProofPayload, { ...proof, scope: ["admin"] })).toBe(
      false,
    );
  });
});
