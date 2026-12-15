import { Rpc } from "effect/rpc";
import * as Schema from "effect/Schema";
import { EnvironmentAuthorizationError } from "./auth.ts";
import { VOICE_RPC_METHODS } from "./voiceMethods.ts";

/**
 * Voice for Persi (1690): a phone, CarPlay or Siri sends what the person said
 * to this machine's Persi and hears the answer, on the built-in engine
 * (`ask`, `reply`) or a GPT-Live session the machine opens on the owner's own
 * OpenAI key (D-08): `liveStart`, then audio both ways over `liveStream`
 * (machine to phone) and `liveSend` (phone to machine), then `liveEnd`. The
 * machine holds the GPT-Live WebSocket; the key never leaves it and no call
 * returns it.
 *
 * A `voice:converse` session (a locked phone) may make only the calls in
 * `VOICE_CONVERSE_RPC_METHODS`; every other call is refused.
 */
const bounded = (min: number, max: number) =>
  Schema.String.check(Schema.isMinLength(min), Schema.isMaxLength(max));
const between = (min: number, max: number) =>
  Schema.Number.check(Schema.isGreaterThanOrEqualTo(min), Schema.isLessThanOrEqualTo(max));

/** Where the person is talking from. */
export const VoiceSurface = Schema.Literals(["phone", "carplay", "siri", "watch"]);
export type VoiceSurface = typeof VoiceSurface.Type;

/**
 * A language or locale the phone names: a BCP 47 tag (`en-US`,
 * `en-US-u-ca-japanese`) or an Apple `Locale.identifier` (`en_US`, `zh-Hans_CN`,
 * `es_419`), including the `@` keywords iOS adds for a calendar or region
 * override (`en_US@calendar=japanese;rg=gbzzzz`). The machine does not read it
 * yet, so it is only kept under 256 characters and free of spaces, never checked against a
 * grammar a valid phone setting could fail.
 */
const VoiceLanguage = Schema.String.check(
  Schema.isMaxLength(255),
  Schema.isPattern(/^[A-Za-z]{2,3}(?:[-_@;=][A-Za-z0-9]{1,16})*$/),
);

/**
 * A message the person said aloud (1886): where, in what language, and whether
 * they want a short reply to hear or the full answer. The message text is their
 * words alone; the server adds one short instruction to the provider turn only
 * (`spokenTurnNote.ts`). Sent to a coordinator only where the machine reports
 * the `spokenCoordinatorSend` capability.
 */
export const SpokenMessageOrigin = Schema.Struct({
  surface: VoiceSurface,
  locale: Schema.optional(VoiceLanguage),
  reply: Schema.Literals(["short", "full"]),
});
export type SpokenMessageOrigin = typeof SpokenMessageOrigin.Type;

/** Chosen by the phone once per utterance; a retry sends the same id and is not sent twice. */
export const VoiceUtteranceId = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{8,64}$/));

export const VoiceAskInput = Schema.Struct({
  utteranceId: VoiceUtteranceId,
  text: bounded(1, 2000),
  surface: VoiceSurface,
  language: Schema.optionalKey(VoiceLanguage),
});
export type VoiceAskInput = typeof VoiceAskInput.Type;

export const VoiceAskResult = Schema.Struct({
  requestId: bounded(1, 200),
  delivery: Schema.Literals(["started", "queued"]),
});
export type VoiceAskResult = typeof VoiceAskResult.Type;

/** Waits up to `waitMs` for the answer; 0 answers at once. */
export const VoiceReplyInput = Schema.Struct({
  requestId: bounded(1, 200),
  waitMs: between(0, 25_000),
});
export type VoiceReplyInput = typeof VoiceReplyInput.Type;

export const VOICE_REPLY_MAX_CHARACTERS = 4_000;

/**
 * `spoken` is already shortened for reading aloud. `needs-you`: Persi waits
 * for an answer on the phone, which voice never gives.
 */
export const VoiceReplyResult = Schema.Struct({
  state: Schema.Literals(["working", "done", "needs-you", "failed"]),
  spoken: Schema.NullOr(bounded(0, VOICE_REPLY_MAX_CHARACTERS)),
  more: Schema.Boolean,
});
export type VoiceReplyResult = typeof VoiceReplyResult.Type;

/** Base64 (standard alphabet, padded) of 24 kHz mono 16-bit little-endian PCM. */
const VOICE_PCM_MAX_BASE64 = 6_400; // 100 ms
export const VoicePcm = Schema.String.check(
  Schema.isPattern(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/),
  Schema.isMinLength(4),
  Schema.isMaxLength(VOICE_PCM_MAX_BASE64),
);

/** Frames per `voice.liveSend` call: 25 frames of 20 ms is half a second. */
export const VOICE_LIVE_SEND_MAX = 25;

const Empty = Schema.Struct({});

/**
 * What the phone sends on a live session (1690 D-08). The shape is exactly
 * what Swift's synthesized `Codable` writes for `LiveUplink` on the phone, so
 * the phone encodes it with a plain `JSONEncoder`:
 * `{"audio":{"seq":0,"pcm":"..."}}`, `{"interrupt":{}}`, `{"close":{}}`.
 * `seq` counts from 0 per session; the machine drops a seq it already has.
 */
export const VoiceLiveUplink = Schema.Union([
  Schema.Struct({
    audio: Schema.Struct({
      seq: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2_147_483_647 })),
      pcm: VoicePcm,
    }),
  }),
  Schema.Struct({ interrupt: Empty }),
  Schema.Struct({ close: Empty }),
]);
export type VoiceLiveUplink = typeof VoiceLiveUplink.Type;

/** Why a live session ended, as the phone's `LiveUnavailable` raw values; absent is a normal end. */
export const VoiceLiveEndReason = Schema.Literals([
  "notSetUp",
  "unreachable",
  "spendLimit",
  "sessionLimit",
  "unsupported",
]);
export type VoiceLiveEndReason = typeof VoiceLiveEndReason.Type;

/**
 * A live voice (1705): `gpt:<name>` for a GPT-Live built-in voice, or
 * `elevenlabs:<voiceId>` for a voice in the owner's ElevenLabs account, which
 * the machine speaks GPT-Live's answers in.
 */
export const VoiceLiveVoiceId = Schema.String.check(
  Schema.isPattern(/^(?:gpt|elevenlabs):[A-Za-z0-9_-]{1,100}$/),
);
export type VoiceLiveVoiceId = typeof VoiceLiveVoiceId.Type;

/**
 * What the machine sends back on `voice.liveStream`, in the phone's
 * `LiveDownlink` `Codable` shape: `{"audio":{"pcm":"..."}}`,
 * `{"speechStarted":{}}`, `{"heard":{"text":"..."}}`, `{"interrupted":{}}`,
 * `{"ended":{}}` or `{"ended":{"reason":"spendLimit"}}`. `heard` carries
 * transcript fragments in order; `ended` is always the last value.
 * `interrupted` (1886) confirms an interrupt: the machine dropped what it had
 * queued, and audio after it belongs to a new answer. A phone that does not
 * know it skips it. `voice` (1886) names the voice the audio after it is in,
 * sent when that changes: an answer ElevenLabs could not speak plays in
 * GPT-Live's voice, and the next one is the chosen voice again.
 */
export const VoiceLiveDownlink = Schema.Union([
  Schema.Struct({ audio: Schema.Struct({ pcm: VoicePcm }) }),
  Schema.Struct({ speechStarted: Empty }),
  Schema.Struct({ heard: Schema.Struct({ text: bounded(1, 2_000) }) }),
  Schema.Struct({ interrupted: Empty }),
  Schema.Struct({ voice: Schema.Struct({ id: VoiceLiveVoiceId }) }),
  Schema.Struct({ ended: Schema.Struct({ reason: Schema.optionalKey(VoiceLiveEndReason) }) }),
]);
export type VoiceLiveDownlink = typeof VoiceLiveDownlink.Type;

/** The phone's `Locale.current.identifier`, in any form iOS gives (see `VoiceLanguage`). */
const VoiceLocale = VoiceLanguage;

/**
 * The phone's `LiveSessionRequest`. `turnId` makes a retry idempotent: the
 * same phone and turn get the session already open. `surface` defaults to
 * `phone`.
 */
/** One voice the phone may pick for a live session (1705 AC-01). */
export const VoiceLiveVoice = Schema.Struct({
  id: VoiceLiveVoiceId,
  name: bounded(1, 100),
  provider: Schema.Literals(["gptLive", "elevenLabs"]),
  description: Schema.optionalKey(bounded(1, 200)),
});
export type VoiceLiveVoice = typeof VoiceLiveVoice.Type;

export const VoiceLiveStartInput = Schema.Struct({
  turnId: VoiceUtteranceId,
  locale: Schema.optionalKey(VoiceLocale),
  surface: Schema.optionalKey(VoiceSurface),
  /** Absent, unknown or not usable now: the default voice (1705 AC-02). */
  voice: Schema.optionalKey(VoiceLiveVoiceId),
});
export type VoiceLiveStartInput = typeof VoiceLiveStartInput.Type;

/**
 * The phone's `LiveSessionInfo` (`sessionId`, `secondsLeft`) plus fields it
 * may ignore. `nextSeq` is the next uplink seq the machine expects: 0 for a
 * new session, more when a retried start finds the session open.
 */
export const VoiceLiveStartResult = Schema.Struct({
  sessionId: bounded(1, 200),
  secondsLeft: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  nextSeq: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  /** ISO time when the machine ends the session (session or monthly limit). */
  endsAt: Schema.String,
  monthlySpentUsd: Schema.Number,
  monthlyCapUsd: Schema.Number,
  /** The voice the session speaks in (1705 AC-02). */
  voice: Schema.optionalKey(VoiceLiveVoiceId),
});
export type VoiceLiveStartResult = typeof VoiceLiveStartResult.Type;

/**
 * Subscribes to a live session's downlink. Subscribing again with the same
 * `sessionId` (a dropped connection, within the grace window) resumes it and
 * ends the earlier subscription.
 */
export const VoiceLiveStreamInput = Schema.Struct({ sessionId: bounded(1, 200) });
export type VoiceLiveStreamInput = typeof VoiceLiveStreamInput.Type;

/** Uplink in order; keep one call in flight at a time. */
export const VoiceLiveSendInput = Schema.Struct({
  sessionId: bounded(1, 200),
  messages: Schema.Array(VoiceLiveUplink).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(VOICE_LIVE_SEND_MAX),
  ),
});
export type VoiceLiveSendInput = typeof VoiceLiveSendInput.Type;
export const VoiceLiveSendResult = Schema.Struct({
  nextSeq: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});
export type VoiceLiveSendResult = typeof VoiceLiveSendResult.Type;

export const VoiceLiveEndInput = Schema.Struct({ sessionId: bounded(1, 200) });
export type VoiceLiveEndInput = typeof VoiceLiveEndInput.Type;
export const VoiceLiveEndResult = Schema.Struct({
  spentUsd: Schema.Number,
  endedBy: Schema.Literals([
    "phone",
    "idle",
    "session-limit",
    "monthly-cap",
    // The owner turned locked-phone voice off while a locked phone was talking (1690).
    "locked-phone-off",
    "openai",
    "error",
  ]),
});
export type VoiceLiveEndResult = typeof VoiceLiveEndResult.Type;

export const VoicePercyState = Schema.Literals(["ready", "off", "missing", "not-started"]);
export type VoicePercyState = typeof VoicePercyState.Type;

export const VoiceStatus = Schema.Struct({
  liveKeySaved: Schema.Boolean,
  liveAvailable: Schema.Boolean,
  unavailable: Schema.optionalKey(bounded(1, 200)),
  monthlySpentUsd: Schema.Number,
  monthlyCapUsd: Schema.Number,
  sessionLimitMinutes: Schema.Number,
  /** Whether this machine mints `voice:converse` credentials for a locked phone (default off). */
  lockedPhoneVoice: Schema.Boolean,
  percy: VoicePercyState,
  /** Voices a live session can use, GPT-Live's first (1705 AC-01). */
  voices: Schema.optionalKey(Schema.Array(VoiceLiveVoice).check(Schema.isMaxLength(200))),
  /**
   * `voice.transcribe` can run here: an ElevenLabs key is saved and team rules
   * allow ElevenLabs (1886). Absent from an older computer, which reads as no.
   */
  transcribeAvailable: Schema.optionalKey(Schema.Boolean),
});
export type VoiceStatus = typeof VoiceStatus.Type;

/** Write-only: no call returns the key. */
export const VoiceSetLiveKeyInput = Schema.Struct({
  key: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{20,512}$/)),
});

export const VoiceUpdatePreferencesInput = Schema.Struct({
  monthlyCapUsd: Schema.optionalKey(between(0, 100)),
  sessionLimitMinutes: Schema.optionalKey(between(1, 60)),
  lockedPhoneVoice: Schema.optionalKey(Schema.Boolean),
});
export type VoiceUpdatePreferencesInput = typeof VoiceUpdatePreferencesInput.Type;

/**
 * Every refusal names one reason with a fixed message; provider text and keys
 * never appear. `fallback: "builtin"` tells the phone to carry on with the
 * built-in engine. `live-unavailable`: this machine cannot run a live session
 * now (its spend store cannot be read or saved).
 */
export class VoiceConverseError extends Schema.TaggedError<VoiceConverseError>()(
  "VoiceConverseError",
  {
    reason: Schema.Literals([
      "percy-off",
      "percy-missing",
      "percy-not-started",
      "no-live-key",
      "monthly-cap",
      "team-rules",
      "update-hold",
      "busy",
      "not-found",
      "upstream",
      "invalid",
      "live-unavailable",
    ]),
    message: bounded(1, 500),
    fallback: Schema.optionalKey(Schema.Literal("builtin")),
  },
) {}
export type VoiceConverseReason = VoiceConverseError["reason"];

const error = Schema.Union([VoiceConverseError, EnvironmentAuthorizationError]);
const M = VOICE_RPC_METHODS;
const none = Schema.Struct({});
export const voiceRpcs = [
  Rpc.make(M.ask, { payload: VoiceAskInput, success: VoiceAskResult, error }),
  Rpc.make(M.reply, { payload: VoiceReplyInput, success: VoiceReplyResult, error }),
  Rpc.make(M.liveStart, { payload: VoiceLiveStartInput, success: VoiceLiveStartResult, error }),
  Rpc.make(M.liveStream, {
    payload: VoiceLiveStreamInput,
    success: VoiceLiveDownlink,
    error,
    stream: true,
  }),
  Rpc.make(M.liveSend, { payload: VoiceLiveSendInput, success: VoiceLiveSendResult, error }),
  Rpc.make(M.liveEnd, { payload: VoiceLiveEndInput, success: VoiceLiveEndResult, error }),
  Rpc.make(M.status, { payload: none, success: VoiceStatus, error }),
  Rpc.make(M.setLiveKey, { payload: VoiceSetLiveKeyInput, success: VoiceStatus, error }),
  Rpc.make(M.clearLiveKey, { payload: none, success: VoiceStatus, error }),
  Rpc.make(M.updatePreferences, {
    payload: VoiceUpdatePreferencesInput,
    success: VoiceStatus,
    error,
  }),
] as const;
