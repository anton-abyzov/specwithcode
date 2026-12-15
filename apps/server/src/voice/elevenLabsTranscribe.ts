import {
  VOICE_TRANSCRIBE_MAX_CHARACTERS,
  VOICE_TRANSCRIBE_MAX_PCM_BYTES,
  VOICE_TRANSCRIBE_MIN_PCM_BYTES,
  type VoiceTranscribeError,
  voiceTraceLanguage,
} from "@specweave-studio/contracts";

/** ElevenLabs' batch model for recorded speech (Scribe v3). */
export const SCRIBE_MODEL_ID = "scribe_v3";
/** The machine's own bound; the phone waits only 2 s and then keeps its words. */
export const SCRIBE_TIMEOUT_MS = 8_000;
const MAX_RESPONSE_BYTES = 1024 * 1024;

type Reason = VoiceTranscribeError["reason"];

export class ScribeFailure extends Error {
  readonly reason: Reason;
  constructor(reason: Reason) {
    super(reason);
    this.reason = reason;
  }
}

/**
 * One utterance (16 kHz mono 16-bit PCM) to ElevenLabs speech-to-text. The
 * audio is sent once and kept nowhere; the key, the audio and the provider's
 * body never appear in an error.
 */
export async function transcribeElevenLabs(
  input: { readonly pcm: Uint8Array; readonly language?: string | undefined },
  apiKey: string,
  signal: AbortSignal,
  request: typeof fetch = fetch,
): Promise<{ readonly text: string; readonly language?: string }> {
  if (
    input.pcm.byteLength < VOICE_TRANSCRIBE_MIN_PCM_BYTES ||
    input.pcm.byteLength > VOICE_TRANSCRIBE_MAX_PCM_BYTES
  ) {
    throw new ScribeFailure("too-large");
  }
  const form = new FormData();
  form.append("model_id", SCRIBE_MODEL_ID);
  form.append("file_format", "pcm_s16le_16");
  // "(laughter)" in the text would be sent to Persi as words.
  form.append("tag_audio_events", "false");
  form.append("diarize", "false");
  const language = voiceTraceLanguage(input.language);
  if (language !== undefined) form.append("language_code", language);
  form.append("file", new Blob([input.pcm], { type: "application/octet-stream" }), "utterance.pcm");

  let response: Response;
  try {
    response = await request("https://api.elevenlabs.io/v1/speech-to-text", {
      method: "POST",
      headers: { "xi-api-key": apiKey, Accept: "application/json" },
      body: form,
      signal,
      redirect: "error",
    });
  } catch {
    throw new ScribeFailure(signal.aborted ? "timeout" : "unreachable");
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new ScribeFailure(
      response.status === 401 || response.status === 403
        ? "refused"
        : response.status === 429
          ? "limit"
          : "failed",
    );
  }
  let body: unknown;
  try {
    const bytes = await readBounded(response);
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch (cause) {
    throw cause instanceof ScribeFailure
      ? cause
      : new ScribeFailure(signal.aborted ? "timeout" : "failed");
  }
  const record = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
  const text =
    typeof record.text === "string"
      ? record.text.trim().slice(0, VOICE_TRANSCRIBE_MAX_CHARACTERS)
      : "";
  if (text === "") throw new ScribeFailure("empty");
  const heard =
    typeof record.language_code === "string" && /^[a-z]{2,3}$/.test(record.language_code)
      ? record.language_code
      : undefined;
  return heard === undefined ? { text } : { text, language: heard };
}

async function readBounded(response: Response): Promise<Uint8Array> {
  const reader = response.body?.getReader();
  if (!reader) throw new ScribeFailure("failed");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw new ScribeFailure("failed");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const all = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    all.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return all;
}
