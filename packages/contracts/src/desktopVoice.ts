import * as Schema from "effect/Schema";

/**
 * Voice with the project coordinator (macOS and Linux). `microphone` mirrors the
 * system privacy state; `speech` says whether on-device speech is ready.
 */
export const DesktopVoiceAccessSchema = Schema.Literals([
  "granted",
  "denied",
  "restricted",
  "not-determined",
  "unknown",
]);
export type DesktopVoiceAccess = typeof DesktopVoiceAccessSchema.Type;

export const DesktopVoiceStatusSchema = Schema.Struct({
  supported: Schema.Boolean,
  microphone: DesktopVoiceAccessSchema,
  /** Why calls cannot run here, when `supported` is false. */
  reason: Schema.NullOr(Schema.String),
  /** Linux: bytes the first use still has to download. */
  setupBytes: Schema.optionalKey(Schema.Number),
  /** Linux: download progress from 0 to 100, while it runs. */
  setupPercent: Schema.optionalKey(Schema.NullOr(Schema.Number)),
});
export type DesktopVoiceStatus = typeof DesktopVoiceStatusSchema.Type;

/** At most about two minutes of 16 kHz 16-bit mono audio per utterance. */
export const DESKTOP_VOICE_MAX_AUDIO_BYTES = 4 * 1024 * 1024;
export const DESKTOP_VOICE_MAX_SPOKEN_CHARACTERS = 4_000;

/** The vocabulary as editable text, and how many saved lines were refused as secret-like. */
export const DesktopVoiceVocabularySchema = Schema.Struct({
  watchLive: Schema.optionalKey(Schema.Boolean),
  text: Schema.String,
  count: Schema.Number,
  refused: Schema.Number,
  /** The product's own words, always recognized; shown beside the editor, not editable. */
  builtIn: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type DesktopVoiceVocabulary = typeof DesktopVoiceVocabularySchema.Type;
export const DesktopVoiceVocabularySaveInputSchema = Schema.Struct({
  watchLive: Schema.optionalKey(Schema.Boolean),
  text: Schema.String.check(Schema.isMaxLength(256 * 1024)),
});

export const DesktopVoiceTranscribeInputSchema = Schema.Struct({
  audio: Schema.Uint8Array,
  locale: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(35))),
  /**
   * The person chose `locale` in Settings. `und` there asks the engine to detect the
   * language from the speech, where it can; without this the computer's language is used.
   */
  pinLanguage: Schema.optionalKey(Schema.Boolean),
});

const SpokenText = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(DESKTOP_VOICE_MAX_SPOKEN_CHARACTERS),
);

/** Local speech; the voice and pace come from the server's voice settings. */
export const DesktopVoiceSynthesizeInputSchema = Schema.Struct({
  text: SpokenText,
  voiceId: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
  rate: Schema.optionalKey(Schema.Number.check(Schema.isBetween({ minimum: 0.35, maximum: 0.6 }))),
  /** The call's language (BCP 47), recorded on the reply's trace span only. */
  language: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(35))),
});

/**
 * Voice settings an earlier build kept on this Mac, read once so the app can
 * move them into the server's settings. `apiKey` is empty when none was saved.
 */
export const DesktopLegacyVoicePreferencesSchema = Schema.Struct({
  provider: Schema.Literals(["local", "elevenlabs"]),
  localVoiceId: Schema.String,
  rate: Schema.Number,
  elevenLabsVoiceId: Schema.String,
  apiKey: Schema.String,
});
export type DesktopLegacyVoicePreferences = typeof DesktopLegacyVoicePreferencesSchema.Type;

/** A reply spoken by the server's cloud voice (ElevenLabs), with the key it keeps. */
export const VoiceSpeechInput = Schema.Struct({
  text: SpokenText,
  /** The call's language (BCP 47), recorded on the reply's trace span only. */
  language: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(35))),
});
export const VoiceSpeechResult = Schema.Struct({
  /** Base64 MP3. */
  audio: Schema.String,
});
export type VoiceSpeechResult = typeof VoiceSpeechResult.Type;

export class VoiceSpeechError extends Schema.TaggedError<VoiceSpeechError>()("VoiceSpeechError", {
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}

/**
 * One finished utterance from the phone's built-in voice, for ElevenLabs
 * Scribe on this machine (1886). Base64 (standard, padded) of 16 kHz mono
 * 16-bit little-endian PCM, from 100 ms to 60 s. Never stored or logged.
 */
export const VOICE_TRANSCRIBE_MIN_PCM_BYTES = 3_200;
export const VOICE_TRANSCRIBE_MAX_PCM_BYTES = 60 * 16_000 * 2;
const base64Length = (bytes: number) => Math.ceil(bytes / 3) * 4;
export const VOICE_TRANSCRIBE_MAX_CHARACTERS = 10_000;
export const VoiceTranscribeInput = Schema.Struct({
  pcm: Schema.String.check(
    Schema.isPattern(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/),
    Schema.isMinLength(base64Length(VOICE_TRANSCRIBE_MIN_PCM_BYTES)),
    Schema.isMaxLength(base64Length(VOICE_TRANSCRIBE_MAX_PCM_BYTES)),
  ),
  /** The phone's recognizer locale (BCP 47 or an Apple identifier); only its language is sent. */
  language: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(35))),
});
export type VoiceTranscribeInput = typeof VoiceTranscribeInput.Type;
export const VoiceTranscribeResult = Schema.Struct({
  text: Schema.String.check(
    Schema.isMinLength(1),
    Schema.isMaxLength(VOICE_TRANSCRIBE_MAX_CHARACTERS),
  ),
  /** The language ElevenLabs heard (ISO 639-1 or 639-3), when it said. */
  language: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(35))),
});
export type VoiceTranscribeResult = typeof VoiceTranscribeResult.Type;

/**
 * Why no transcript came back, one of a fixed set; the phone then keeps its
 * own words. `unavailable`: no ElevenLabs key here, or team rules refuse it.
 * Keys and provider text never appear.
 */
export class VoiceTranscribeError extends Schema.TaggedError<VoiceTranscribeError>()(
  "VoiceTranscribeError",
  {
    reason: Schema.Literals([
      "unavailable",
      "too-large",
      "timeout",
      "refused",
      "limit",
      "unreachable",
      "empty",
      "failed",
    ]),
  },
) {
  override get message(): string {
    return `Transcription unavailable (${this.reason}).`;
  }
}

export const DesktopLocalVoiceSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  language: Schema.String,
  quality: Schema.Number,
});
export type DesktopLocalVoice = typeof DesktopLocalVoiceSchema.Type;
export const DesktopLocalVoicePreviewSchema = Schema.Struct({
  voiceId: Schema.String.check(Schema.isMaxLength(200)),
  rate: Schema.Number.check(Schema.isBetween({ minimum: 0.35, maximum: 0.6 })),
});

const TRACE_LANGUAGE_NAMES = new Intl.DisplayNames(["en"], { type: "language", fallback: "none" });

/**
 * A voice language as it may appear in a trace span: the language subtag
 * alone (2 or 3 letters) that the platform has a name for. One code from a
 * closed list, so no text can ride in the field: a region is left out, since
 * two codes side by side can spell words ("is-IT").
 */
export function voiceTraceLanguage(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const { language } = new Intl.Locale(value.trim().replace(/_/g, "-"));
    if (!/^[a-z]{2,3}$/.test(language)) return undefined;
    return TRACE_LANGUAGE_NAMES.of(language) === undefined ? undefined : language;
  } catch {
    return undefined;
  }
}

/**
 * A spoken reply the renderer played from the server (ElevenLabs), measured
 * from the decoded audio, for its span in the desktop trace. Never the words
 * or the audio.
 */
export const DesktopVoiceReplyRecordSchema = Schema.Struct({
  engine: Schema.Literal("elevenlabs"),
  language: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(35))),
  characters: Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 100_000 })),
  audioMs: Schema.optionalKey(
    Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 3_600_000 })),
  ),
  peak: Schema.optionalKey(Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 1 }))),
  engineMs: Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 3_600_000 })),
  outcome: Schema.Literals(["audio", "error"]),
  /** On failure: one of a closed set of causes, never free text. */
  error: Schema.optionalKey(
    Schema.Literals([
      "settings-unreadable",
      "not-configured",
      "team-rules",
      "refused",
      "limit",
      "voice-not-found",
      "unreachable",
      "interrupted",
      "undecodable",
      "failed",
    ]),
  ),
});
export type DesktopVoiceReplyRecord = typeof DesktopVoiceReplyRecordSchema.Type;
