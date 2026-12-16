import { teamRulesHoldRefusal, teamRulesProviderAllowed } from "@specweave-studio/shared/teamRules";
import { currentTeamRules } from "../teamRules/TeamRules.ts";
import {
  VOICE_TRANSCRIBE_MAX_PCM_BYTES,
  VoiceSpeechError,
  VoiceTranscribeError,
  type VoiceTranscribeInput,
  type VoiceTranscribeResult,
  voiceTraceLanguage,
  WS_METHODS,
  WsVoiceRpcGroup,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";

import { RpcInstrumentation } from "../observability/RpcInstrumentation.ts";
import * as ServerSettings from "../serverSettings.ts";
import { elevenLabsConfigFromSettings, synthesizeElevenLabsVoice } from "./elevenLabsVoice.ts";
import { SCRIBE_TIMEOUT_MS, ScribeFailure, transcribeElevenLabs } from "./elevenLabsTranscribe.ts";
import { elevenLabsSettingsKey } from "./live/liveVoices.ts";

/** Check both a broken rules file and the active provider allowlist before synthesis. */
export const voiceReplyAllowed = currentTeamRules.pipe(
  Effect.map(
    (rules) => !teamRulesHoldRefusal(rules) && teamRulesProviderAllowed(rules, "elevenLabs"),
  ),
);

const messageOf = (cause: unknown) =>
  cause instanceof Error && cause.message ? cause.message : "Could not read the reply aloud.";

/**
 * Speaks one call reply with the ElevenLabs voice in the server's voice
 * settings. The key is read from the secret store here and never leaves the
 * server; a hang-up interrupts the request.
 */
export const synthesizeVoiceReply = (
  text: string,
  request: typeof fetch = fetch,
): Effect.Effect<
  { readonly audio: string },
  VoiceSpeechError,
  ServerSettings.ServerSettingsService
> =>
  Effect.gen(function* () {
    const settings = yield* (yield* ServerSettings.ServerSettingsService).getSettings.pipe(
      // No cause: a settings decode error can quote a hand-edited key.
      Effect.mapError(() => new VoiceSpeechError({ detail: "Could not read voice settings." })),
    );
    const config = yield* Effect.try({
      try: () => elevenLabsConfigFromSettings(settings.voice),
      catch: (cause) => new VoiceSpeechError({ detail: messageOf(cause) }),
    });
    if (config === null) {
      return yield* new VoiceSpeechError({
        detail: "ElevenLabs is not selected in Voice settings.",
      });
    }
    if (!(yield* voiceReplyAllowed)) {
      return yield* new VoiceSpeechError({
        detail: "Your team's rules do not approve ElevenLabs for spoken replies.",
      });
    }
    const audio = yield* Effect.tryPromise({
      try: (signal) => synthesizeElevenLabsVoice(text, config, signal, request),
      catch: (cause) => new VoiceSpeechError({ detail: messageOf(cause) }),
    });
    return { audio: Buffer.from(audio).toString("base64") };
  });

/**
 * Turns one utterance from the phone's built-in voice into text with
 * ElevenLabs Scribe, on the key saved here (1886). Only when a key is saved
 * and team rules allow ElevenLabs, the same test `voice.status` reports as
 * `transcribeAvailable`. One request, no retry; a hang-up or `timeoutMs`
 * ends it. The audio is never kept or logged.
 */
export const transcribeVoiceUtterance = (
  input: VoiceTranscribeInput,
  request: typeof fetch = fetch,
  timeoutMs: number = SCRIBE_TIMEOUT_MS,
): Effect.Effect<
  VoiceTranscribeResult,
  VoiceTranscribeError,
  ServerSettings.ServerSettingsService
> =>
  Effect.gen(function* () {
    // Checked before decoding, so an oversized string is never copied.
    if (input.pcm.length > Math.ceil(VOICE_TRANSCRIBE_MAX_PCM_BYTES / 3) * 4) {
      return yield* new VoiceTranscribeError({ reason: "too-large" });
    }
    const key = yield* elevenLabsSettingsKey;
    if (key === null) return yield* new VoiceTranscribeError({ reason: "unavailable" });
    const pcm = new Uint8Array(Buffer.from(input.pcm, "base64"));
    return yield* Effect.tryPromise({
      try: (signal) =>
        transcribeElevenLabs(
          { pcm, language: input.language },
          key,
          AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
          request,
        ),
      catch: (cause) =>
        new VoiceTranscribeError({
          reason: cause instanceof ScribeFailure ? cause.reason : "failed",
        }),
    });
  });

/** The transcription's span: audio length, engine time and outcome; never the words or audio. */
export function scribeTrace(input: {
  readonly pcmBase64Length: number;
  readonly engineMs: number;
  readonly result: Result.Result<VoiceTranscribeResult, VoiceTranscribeError>;
}): Record<string, string | number> {
  const bytes = Math.floor((input.pcmBase64Length * 3) / 4);
  const base = {
    "voice.engine": "elevenlabs-scribe",
    "voice.audioMs": Math.round(bytes / 32),
    "voice.engineMs": Math.round(input.engineMs),
  };
  return Result.isFailure(input.result)
    ? { ...base, "voice.outcome": "error", "voice.error": input.result.failure.reason }
    : { ...base, "voice.outcome": "text", "voice.characters": input.result.success.text.length };
}

/**
 * The reply's span in the trace, like the desktop's for an on-device voice:
 * engine, language, audio length, engine time and outcome. The words and the
 * audio are never written. The audio is 128 kb/s MP3, so its length here comes
 * from its size; the renderer that plays it decodes it and records length and
 * level on the desktop span (`recordVoiceReply`).
 */
export function elevenLabsReplyTrace(input: {
  readonly text: string;
  readonly language: string | undefined;
  readonly engineMs: number;
  readonly result: Result.Result<{ readonly audio: string }, VoiceSpeechError>;
}): Record<string, string | number> {
  const language = voiceTraceLanguage(input.language);
  const base = {
    "voice.engine": "elevenlabs",
    ...(language === undefined ? {} : { "voice.language": language }),
    "voice.characters": input.text.length,
    "voice.engineMs": Math.round(input.engineMs),
  };
  if (Result.isFailure(input.result)) {
    return { ...base, "voice.outcome": "error", "voice.error": input.result.failure.detail };
  }
  const bytes = Buffer.byteLength(input.result.success.audio, "base64");
  return {
    ...base,
    "voice.audioMs": Math.round((bytes * 8) / 128),
    "voice.outcome": "audio",
  };
}

/**
 * The `voice.*` handlers, registered apart from the rest of the WebSocket API
 * (see `WsVoiceRpcGroup`).
 */
export const layerRpcHandlers = WsVoiceRpcGroup.middleware(RpcInstrumentation).toLayer(
  Effect.gen(function* () {
    const settings = yield* ServerSettings.ServerSettingsService;
    return {
      [WS_METHODS.voiceSynthesize]: ({ text, language }) =>
        Effect.gen(function* () {
          const started = performance.now();
          const result = yield* synthesizeVoiceReply(text).pipe(
            Effect.provideService(ServerSettings.ServerSettingsService, settings),
            Effect.result,
          );
          yield* Effect.annotateCurrentSpan(
            elevenLabsReplyTrace({
              text,
              language,
              engineMs: performance.now() - started,
              result,
            }),
          );
          return yield* Result.isFailure(result)
            ? Effect.fail(result.failure)
            : Effect.succeed(result.success);
        }),
      [WS_METHODS.voiceTranscribe]: (input) =>
        Effect.gen(function* () {
          const started = performance.now();
          const result = yield* transcribeVoiceUtterance(input).pipe(
            Effect.provideService(ServerSettings.ServerSettingsService, settings),
            Effect.result,
          );
          yield* Effect.annotateCurrentSpan(
            scribeTrace({
              pcmBase64Length: input.pcm.length,
              engineMs: performance.now() - started,
              result,
            }),
          );
          return yield* Result.isFailure(result)
            ? Effect.fail(result.failure)
            : Effect.succeed(result.success);
        }),
    };
  }),
);
