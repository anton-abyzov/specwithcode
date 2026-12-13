/**
 * The spend side of a live session, as the bridge sees it (1690 AC-04). The
 * real store, with the monthly cap, the per-session limit and the locked-phone
 * switch, is T-06's `VoiceSpend.ts`; it provides this service.
 *
 * `layerUnavailable` is the fail-closed stand-in for tests: every live start
 * is refused with `live-unavailable` and the phone stays on the built-in
 * engine, so a key can never bill without a limit.
 */
import type { VoiceConverseError, VoiceUpdatePreferencesInput } from "@specweave-studio/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type { GptLiveUsage } from "./gptLivePort.ts";
import { voiceRefusal } from "./voiceRefusal.ts";

export interface VoiceLivePreferences {
  readonly monthlyCapUsd: number;
  readonly sessionLimitMinutes: number;
  /** Whether this machine mints `voice:converse` credentials for a locked phone. */
  readonly lockedPhoneVoice: boolean;
}

/** D-07: $10 a month, 20 minutes a session; locked-phone voice off. */
export const DEFAULT_VOICE_LIVE_PREFERENCES: VoiceLivePreferences = {
  monthlyCapUsd: 10,
  sessionLimitMinutes: 20,
  lockedPhoneVoice: false,
};

export interface VoiceLiveReservation {
  readonly id: string;
  /** The session ends after this long: the session limit, or less near the monthly cap. */
  readonly grantedSeconds: number;
  readonly monthlySpentUsd: number;
  readonly monthlyCapUsd: number;
  /**
   * What set `grantedSeconds`: the per-session limit, or what is left of the
   * month's limit. The session ends at that time as this, so the phone names
   * the right limit even when no usage report reached the cap first.
   */
  readonly limitedBy: "session-limit" | "monthly-cap";
}

export interface VoiceLiveSpend {
  readonly usage: GptLiveUsage | null;
  /** True when `usage` is OpenAI's closing report, not a periodic sample. */
  readonly final: boolean;
  readonly wallSeconds: number;
}

export interface VoiceLiveBudgetShape {
  /** False while no spend store is installed; live voice is then refused. */
  readonly available: boolean;
  readonly snapshot: Effect.Effect<{
    readonly preferences: VoiceLivePreferences;
    readonly monthlySpentUsd: number;
  }>;
  /** Persisted before OpenAI is called, so a crash counts the session at its worst case. */
  readonly reserve: Effect.Effect<VoiceLiveReservation, VoiceConverseError>;
  readonly opened: (reservationId: string, sessionId: string) => Effect.Effect<void>;
  /** Each `session.usage.updated`; "stop" once committed plus this session reaches the cap. */
  readonly meter: (
    reservationId: string,
    usage: GptLiveUsage,
  ) => Effect.Effect<"continue" | "stop">;
  /**
   * The session's cost. `final` says `usage` is OpenAI's closing report; a
   * periodic report alone is a lower bound, so the wall clock at the active
   * rate is charged when it is more.
   */
  readonly commit: (reservationId: string, spend: VoiceLiveSpend) => Effect.Effect<number>;
  readonly updatePreferences: (
    patch: VoiceUpdatePreferencesInput,
  ) => Effect.Effect<VoiceLivePreferences, VoiceConverseError>;
}

export class VoiceLiveBudget extends Context.Service<VoiceLiveBudget, VoiceLiveBudgetShape>()(
  "specweave-studio/voice/live/liveBudget/VoiceLiveBudget",
) {}

/** No spend store yet: live voice is refused, nothing is billed. */
export const layerUnavailable = Layer.succeed(VoiceLiveBudget)({
  available: false,
  snapshot: Effect.succeed({ preferences: DEFAULT_VOICE_LIVE_PREFERENCES, monthlySpentUsd: 0 }),
  reserve: Effect.fail(voiceRefusal("live-unavailable")),
  opened: () => Effect.void,
  meter: () => Effect.succeed("stop"),
  commit: () => Effect.succeed(0),
  updatePreferences: () => Effect.fail(voiceRefusal("live-unavailable")),
});
