/**
 * OpenAI real-time transcription for Persi Jarvis. The helper on this Mac streams audio straight
 * to OpenAI, so it needs a credential; it gets a short-lived client secret minted here, never the
 * saved key. The key stays on the server and the secret only passes through: neither is logged,
 * put in an error, or returned in a refusal. A failed mint answers one fixed code; OpenAI's own
 * error body is never read.
 *
 * OpenAI's Realtime docs (read December 17, 2026): `POST /v1/realtime/client_secrets` with the
 * API key answers `value` (the secret) and `expires_at` (Unix seconds).
 */
import {
  LIVE_AGENT_CLOUD_SPEECH,
  LIVE_AGENT_CLOUD_SPEECH_MODEL,
  parseSpeechSecret,
  type LiveAgentSpeechSecret,
} from "@specweave-studio/shared/liveAgent/protocol";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

export const OPENAI_CLIENT_SECRETS_URL = "https://api.openai.com/v1/realtime/client_secrets";
/** How long a minted secret may open new connections. The desktop asks again well before. */
export const SPEECH_SECRET_SECONDS = 7200;
/** One try, no retries: a turn falls back to the recognizer on this Mac instead of waiting. */
export const SPEECH_SECRET_TIMEOUT_MS = 10_000;

/** Whether OpenAI speech may be used at all. Tests set it; production reads the shared switch. */
export class LiveAgentCloudSpeech extends Context.Reference<boolean>(
  "specweave-studio/liveAgent/LiveAgentCloudSpeech",
  { defaultValue: () => LIVE_AGENT_CLOUD_SPEECH },
) {}

export type SpeechSecretRefusal = "key_rejected" | "speech_unavailable";

/** The client-secret request body for a transcription session with `model`. */
export const speechSecretBody = (model: string) => ({
  expires_after: { anchor: "created_at", seconds: SPEECH_SECRET_SECONDS },
  session: { type: "transcription", audio: { input: { transcription: { model } } } },
});

function speechSecretRequest(model: string): string {
  return JSON.stringify(speechSecretBody(model));
}

/**
 * A client secret minted with `key`, or a fixed code: `key_rejected` when OpenAI refuses the key
 * (401 or 403), `speech_unavailable` for anything else that is not a well-formed secret.
 */
export function mintSpeechSecret(
  key: Redacted.Redacted<string>,
  send: typeof fetch,
  options: { readonly model?: string; readonly timeoutMs?: number } = {},
): Effect.Effect<LiveAgentSpeechSecret | SpeechSecretRefusal> {
  const model = options.model ?? LIVE_AGENT_CLOUD_SPEECH_MODEL;
  const body = speechSecretRequest(model);
  return Effect.tryPromise({
    try: async (signal) => {
      const response = await send(OPENAI_CLIENT_SECRETS_URL, {
        method: "POST",
        headers: {
          authorization: `Bearer ${Redacted.value(key)}`,
          "content-type": "application/json",
        },
        body,
        signal,
      });
      if (!response.ok) {
        // OpenAI's error text can quote the key: drop it unread.
        await response.body?.cancel().catch(() => undefined);
        return response.status === 401 || response.status === 403
          ? ("key_rejected" as const)
          : ("speech_unavailable" as const);
      }
      const answer = (await response.json()) as { value?: unknown; expires_at?: unknown };
      const expiresAt = answer.expires_at;
      return (
        parseSpeechSecret({
          secret: answer.value,
          expiresAtMs: typeof expiresAt === "number" ? expiresAt * 1000 : null,
          model,
        }) ?? ("speech_unavailable" as const)
      );
    },
    // Never the cause: a network error may carry the request, and so the key.
    catch: () => "speech_unavailable" as const,
  }).pipe(
    Effect.timeout(options.timeoutMs ?? SPEECH_SECRET_TIMEOUT_MS),
    Effect.catch(() => Effect.succeed("speech_unavailable" as const)),
  );
}
