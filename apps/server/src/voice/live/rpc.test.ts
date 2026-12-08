import {
  AuthStandardClientScopes,
  AuthVoiceConverseScope,
  type AuthEnvironmentScope,
  VOICE_RPC_METHODS as M,
  WsVoiceTalkRpcGroup,
} from "@specweave-studio/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as RpcTest from "effect/rpc/RpcTest";
import * as Stream from "effect/Stream";

import * as RpcAuthorization from "../../auth/RpcAuthorization.ts";
import * as ConnectDeviceTrust from "../../fleet/ConnectDeviceTrust.ts";
import {
  RpcInstrumentation,
  rpcInstrumentationLayer,
} from "../../observability/RpcInstrumentation.ts";
import { layerRpcHandlers, LOCKED_PHONE_VOICE_OFF_MESSAGE } from "./rpc.ts";
import { layerLocalOnly } from "./VoiceLiveSync.ts";
import { voiceRefusal } from "./voiceRefusal.ts";
import { VoiceBridge, type VoiceBridgeShape } from "./VoiceBridge.ts";

const status = {
  liveKeySaved: true,
  liveAvailable: true,
  monthlySpentUsd: 0,
  monthlyCapUsd: 10,
  sessionLimitMinutes: 20,
  lockedPhoneVoice: false,
  percy: "ready" as const,
};

/** A bridge that records what reached it; the switch is the owner's, as the spend store holds it. */
const fakeBridge = (switchOn: { value: boolean }) => {
  const reached: Array<string> = [];
  const hit = <A>(name: string, value: A) => Effect.sync(() => (reached.push(name), value));
  const bridge: VoiceBridgeShape = {
    ask: () => hit("ask", { requestId: "voice:abc:utterance-1", delivery: "started" as const }),
    reply: () => hit("reply", { state: "done" as const, spoken: "Done.", more: false }),
    liveStart: () =>
      hit("liveStart", {
        sessionId: "live_1",
        secondsLeft: 1200,
        nextSeq: 0,
        endsAt: "2026-12-06T00:20:00.000Z",
        monthlySpentUsd: 0,
        monthlyCapUsd: 10,
      }),
    liveStream: () => Stream.unwrap(hit("liveStream", Stream.make({ ended: {} } as const))),
    liveSend: () => hit("liveSend", { nextSeq: 1 }),
    liveEnd: () => hit("liveEnd", { spentUsd: 0, endedBy: "phone" as const }),
    status: hit("status", status),
    lockedPhoneVoice: Effect.sync(() => switchOn.value),
    setLiveKey: () => hit("setLiveKey", status),
    clearLiveKey: hit("clearLiveKey", status),
    updatePreferences: () => hit("updatePreferences", status),
  };
  return { bridge, reached };
};

/** The approved phone behind these connections. */
const PHONE = ConnectDeviceTrust.deviceKeyOfThumbprint("phone-key");
const approvedPhone = {
  isApproved: (key: string) => Effect.succeed(key === PHONE),
} as unknown as ConnectDeviceTrust.ConnectDeviceTrustShape;

const clientFor = (scopes: ReadonlyArray<AuthEnvironmentScope>, bridge: VoiceBridgeShape) =>
  RpcTest.makeClient(WsVoiceTalkRpcGroup.middleware(RpcInstrumentation)).pipe(
    Effect.provide(
      layerRpcHandlers.pipe(
        Layer.provideMerge(Layer.succeed(VoiceBridge)(bridge)),
        Layer.provideMerge(layerLocalOnly),
        Layer.provideMerge(RpcAuthorization.layer(scopes, undefined, PHONE)),
        Layer.provideMerge(rpcInstrumentationLayer),
        Layer.provideMerge(Layer.succeed(ConnectDeviceTrust.ConnectDeviceTrust, approvedPhone)),
      ),
    ),
  );

const ask = { utteranceId: "utterance-1", text: "What needs me?", surface: "carplay" } as const;
const send = { sessionId: "live_1", messages: [{ interrupt: {} }] } as const;

describe("the locked-phone switch on each call (1690 AC-02, D-09)", () => {
  it.effect("stops a voice login minted while it was on, as soon as it goes off", () =>
    Effect.gen(function* () {
      const switchOn = { value: true };
      const { bridge, reached } = fakeBridge(switchOn);
      const client = yield* clientFor([AuthVoiceConverseScope], bridge);

      expect(yield* client[M.ask](ask)).toMatchObject({ delivery: "started" });
      expect(yield* client[M.liveStart]({ turnId: "turn-000001" })).toMatchObject({
        sessionId: "live_1",
      });

      switchOn.value = false;
      const refused = [
        yield* client[M.ask](ask).pipe(Effect.flip),
        yield* client[M.reply]({ requestId: "voice:abc:utterance-1", waitMs: 0 }).pipe(Effect.flip),
        yield* client[M.liveStart]({ turnId: "turn-000002" }).pipe(Effect.flip),
        yield* client[M.liveSend](send).pipe(Effect.flip),
        yield* Stream.runDrain(client[M.liveStream]({ sessionId: "live_1" })).pipe(Effect.flip),
        // Every call of a voice-only login, ending and status included.
        yield* client[M.liveEnd]({ sessionId: "live_1" }).pipe(Effect.flip),
        yield* client[M.status]({}).pipe(Effect.flip),
      ];
      for (const error of refused)
        expect(error).toMatchObject({
          _tag: "EnvironmentAuthorizationError",
          message: LOCKED_PHONE_VOICE_OFF_MESSAGE,
        });
      expect(LOCKED_PHONE_VOICE_OFF_MESSAGE).toContain("Persi");
      // The Mac ends the session itself when the switch goes off (VoiceBridge).
      expect(reached).toEqual(["ask", "liveStart"]);

      // On again: the same login talks again.
      switchOn.value = true;
      expect(yield* client[M.ask](ask)).toMatchObject({ delivery: "started" });
    }).pipe(Effect.scoped),
  );

  it.effect("a start or stream the switch cut while it ran says the switch is off", () =>
    Effect.gen(function* () {
      const switchOn = { value: true };
      const { bridge } = fakeBridge(switchOn);
      // The switch goes off after the entry check, and the bridge refuses.
      const cut = Effect.suspend(() => {
        switchOn.value = false;
        return Effect.fail(voiceRefusal("live-unavailable"));
      });
      const client = yield* clientFor([AuthVoiceConverseScope], {
        ...bridge,
        liveStart: () => cut,
        liveStream: () => Stream.unwrap(cut),
      });
      const started = yield* client[M.liveStart]({ turnId: "turn-000001" }).pipe(Effect.flip);
      switchOn.value = true;
      const streamed = yield* Stream.runDrain(client[M.liveStream]({ sessionId: "live_1" })).pipe(
        Effect.flip,
      );
      for (const error of [started, streamed]) {
        expect(error).toMatchObject({ message: LOCKED_PHONE_VOICE_OFF_MESSAGE });
      }
    }).pipe(Effect.scoped),
  );

  it.effect("never applies to the phone's full session", () =>
    Effect.gen(function* () {
      const { bridge, reached } = fakeBridge({ value: false });
      const client = yield* clientFor(AuthStandardClientScopes, bridge);
      yield* client[M.ask](ask);
      yield* client[M.liveStart]({ turnId: "turn-000001" });
      yield* client[M.liveSend](send);
      yield* client[M.liveEnd]({ sessionId: "live_1" });
      yield* client[M.status]({});
      expect(reached).toEqual(["ask", "liveStart", "liveSend", "liveEnd", "status"]);
    }).pipe(Effect.scoped),
  );
});
