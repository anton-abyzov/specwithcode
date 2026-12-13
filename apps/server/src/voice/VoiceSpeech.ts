import { teamRulesProviderAllowed } from "@specweave-studio/shared/teamRules";
import { currentTeamRules } from "../teamRules/TeamRules.ts";
import {
  VoiceSpeechError,
  voiceTraceLanguage,
  WS_METHODS,
  WsVoiceRpcGroup,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";

import { RpcInstrumentation } from "../observability/RpcInstrumentation.ts";
import * as ServerSettings from "../serverSettings.ts";
import { elevenLabsConfigFromSettings, synthesizeElevenLabsVoice } from "./elevenLabsVoice.ts";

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
    const rules = yield* currentTeamRules;
    if (!teamRulesProviderAllowed(rules, "elevenLabs")) {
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
    };
  }),
);
