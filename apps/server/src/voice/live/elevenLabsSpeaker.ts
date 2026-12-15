/**
 * ElevenLabs speaks GPT-Live's answers (1705 AC-03). GPT-Live keeps hearing
 * and answering; its answer text (`session.output_transcript.delta`) comes
 * here, is cut into sentences and each sentence is streamed from ElevenLabs
 * as 24 kHz mono PCM16, the format the phone already plays. Sentences are
 * requested as soon as they are complete and played strictly in order.
 *
 * - GPT-Live sends no "answer done" event: text that stops arriving for
 *   `IDLE_FLUSH_MS` is spoken as it is.
 * - `cancel` (the person spoke or interrupted) aborts every request in flight
 *   and drops what they would still deliver.
 * - A refused key or a spent quota (401, 402, 403, a 429 that says quota)
 *   calls `failed(reason, true)` once and the speaker stops; the session then
 *   uses GPT-Live's own voice. Any other failure (no connection, a busy
 *   service, an unknown voice, silence) drops what the speaker has, as
 *   `cancel` does, and calls `failed(reason, false)`: only those answers fall
 *   back, and the next one is tried again (1886). The key, the text and
 *   ElevenLabs' error bodies are never logged or passed on.
 */
export const ELEVENLABS_LIVE_MODEL = "eleven_flash_v2_5";
/** Text that stops arriving for this long is an answer's end. */
export const IDLE_FLUSH_MS = 450;
/** A sentence longer than this is cut at the last comma or space before it. */
const SOFT_CUT = 220;
/** The first piece of an answer is cut early, at a comma, so it starts sooner. */
const FIRST_CUT = 45;
/** A piece worth speaking has a letter or a digit. */
const SPOKEN = /[\p{L}\p{N}]/u;
const SENTENCE_END = /[.!?…。！？]+["'”’»)\]]*\s+/g;

export type ElevenLabsFailure = "unreachable" | "refused" | "limit" | "busy" | "voice" | "invalid";

/** Failures that last the session: the key or the account, not this answer. */
const FATAL: ReadonlySet<ElevenLabsFailure> = new Set(["refused", "limit"]);

/**
 * Splits complete sentences off the front of `buffer`. With `final`, the rest
 * is a sentence too. `first` allows an earlier cut at a comma for the first
 * piece of an answer.
 */
export const takeSentences = (
  buffer: string,
  options: { readonly final: boolean; readonly first: boolean },
): { readonly sentences: ReadonlyArray<string>; readonly rest: string } => {
  const sentences: Array<string> = [];
  let start = 0;
  for (const match of buffer.matchAll(SENTENCE_END)) {
    const end = match.index + match[0].length;
    const sentence = buffer.slice(start, end).trim();
    if (sentence !== "") sentences.push(sentence);
    start = end;
  }
  let rest = buffer.slice(start);
  const cutAt = (limit: number, marks: RegExp) => {
    const head = rest.slice(0, limit);
    let cut = -1;
    for (const match of head.matchAll(marks)) cut = match.index + match[0].length;
    return cut;
  };
  if (options.first && sentences.length === 0 && rest.length > FIRST_CUT) {
    const cut = cutAt(rest.length, /[,;:]\s+/g);
    if (cut >= 20) {
      sentences.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut);
    }
  }
  while (rest.length > SOFT_CUT) {
    let cut = cutAt(SOFT_CUT, /[,;:]\s+/g);
    if (cut < 40) cut = cutAt(SOFT_CUT, /\s+/g);
    if (cut <= 0) cut = SOFT_CUT;
    const piece = rest.slice(0, cut).trim();
    if (piece !== "") sentences.push(piece);
    rest = rest.slice(cut);
  }
  if (options.final) {
    const last = rest.trim();
    if (last !== "") sentences.push(last);
    rest = "";
  }
  return { sentences, rest };
};

export interface ElevenLabsSpeakerConfig {
  readonly apiKey: string;
  readonly voiceId: string;
  readonly request?: typeof fetch;
  readonly idleFlushMs?: number;
}

export interface ElevenLabsSpeakerEvents {
  /** PCM16 audio, an even number of bytes, in speaking order, with the `tag` its text was pushed with. */
  readonly audio: (pcm: Uint8Array, tag: number) => void;
  /** Everything given so far has been spoken (or dropped by `cancel`). */
  readonly idle: () => void;
  /**
   * `fatal`: once, and the speaker then ignores everything. Otherwise what it
   * had is dropped and it takes new text as before.
   */
  readonly failed: (reason: ElevenLabsFailure, fatal: boolean) => void;
  /** A request for text pushed with `tag` went out. */
  readonly requested?: (tag: number) => void;
  /** Everything pushed with `tag` so far (`pushes` pieces) is spoken, skipped or handed to a later tag. */
  readonly drained?: (tag: number, pushes: number) => void;
}

export interface ElevenLabsSpeaker {
  /** More of the answer's text, as GPT-Live writes it; `tag` names the answer it belongs to. */
  readonly push: (text: string, tag?: number) => void;
  /** Speaks what is left now instead of waiting for the idle flush. */
  readonly flush: () => void;
  /** The person spoke: stop now and drop everything not yet delivered. */
  readonly cancel: () => void;
  /** Ends the speaker for good (the session ended). */
  readonly close: () => void;
  readonly failed: () => boolean;
}

class SpeakerFailure extends Error {
  readonly reason: ElevenLabsFailure;
  constructor(reason: ElevenLabsFailure) {
    super(reason);
    this.reason = reason;
  }
}

const failureFor = (status: number): ElevenLabsFailure =>
  status === 401 || status === 403
    ? "refused"
    : status === 402
      ? "limit"
      : status === 429
        ? "busy"
        : status === 404 || status === 422
          ? "voice"
          : "invalid";

/**
 * A 429 is a spent quota only when its body says so (`quota_exceeded`);
 * otherwise too many requests at once, which passes. Read, never kept.
 */
const failureOf = async (response: Response): Promise<ElevenLabsFailure> => {
  if (response.status !== 429) {
    await response.body?.cancel().catch(() => undefined);
    return failureFor(response.status);
  }
  const body = await response.text().catch(() => "");
  return /quota/i.test(body.slice(0, 2_000)) ? "limit" : "busy";
};

export const makeElevenLabsSpeaker = (
  config: ElevenLabsSpeakerConfig,
  events: ElevenLabsSpeakerEvents,
): ElevenLabsSpeaker => {
  const request = config.request ?? fetch;
  const idleFlushMs = config.idleFlushMs ?? IDLE_FLUSH_MS;
  let pending = "";
  /** The answer's text already sent, for ElevenLabs' prosody across sentences. */
  let previous = "";
  let firstOfAnswer = true;
  let generation = 0;
  let controller = new AbortController();
  /** Resolves when everything queued in this generation has played. */
  let tail: Promise<void> = Promise.resolve();
  let inFlight = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let dead = false;
  /** The tag of the latest text; a sentence carries the tag current when it is cut. */
  let tag = 0;
  /** Per tag: pieces pushed and sentences not yet played. */
  let tags = new Map<number, { pushes: number; inFlight: number }>();
  const tagState = (key: number) => {
    let state = tags.get(key);
    if (state === undefined) {
      state = { pushes: 0, inFlight: 0 };
      tags.set(key, state);
    }
    return state;
  };
  /** Reports a tag with nothing left to speak. */
  const checkDrained = (key: number) => {
    const state = tags.get(key);
    if (dead || state === undefined || state.inFlight > 0) return;
    if (key === tag && pending.trim() !== "") return;
    events.drained?.(key, state.pushes);
  };

  const clearTimer = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };

  const fail = (reason: ElevenLabsFailure) => {
    if (dead) return;
    if (!FATAL.has(reason)) {
      cancel();
      events.failed(reason, false);
      return;
    }
    dead = true;
    clearTimer();
    controller.abort();
    events.failed(reason, true);
  };

  const open = (text: string, previousText: string, signal: AbortSignal) =>
    request(
      `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(config.voiceId)}/stream?output_format=pcm_24000`,
      {
        method: "POST",
        headers: {
          "xi-api-key": config.apiKey,
          "Content-Type": "application/json",
          Accept: "audio/pcm",
        },
        body: JSON.stringify({
          text,
          model_id: ELEVENLABS_LIVE_MODEL,
          ...(previousText === "" ? {} : { previous_text: previousText.slice(-1_000) }),
          voice_settings: {
            stability: 0.5,
            similarity_boost: 0.75,
            style: 0,
            use_speaker_boost: true,
            speed: 1.0,
          },
        }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
        redirect: "error",
      },
    ).then(
      (response) => response,
      () => Promise.reject(new SpeakerFailure("unreachable")),
    );

  /** Reads one sentence's audio and hands it on in even-sized pieces. */
  const play = async (opened: Promise<Response>, mine: number, owner: number) => {
    const response = await opened;
    if (!response.ok) throw new SpeakerFailure(await failureOf(response));
    if (response.headers.get("content-type")?.includes("json") === true) {
      await response.body?.cancel().catch(() => undefined);
      throw new SpeakerFailure("invalid");
    }
    const reader = response.body?.getReader();
    if (reader === undefined) throw new SpeakerFailure("invalid");
    let odd: number | null = null;
    let delivered = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (mine !== generation || dead) {
          await reader.cancel().catch(() => undefined);
          return;
        }
        let bytes: Uint8Array = value;
        if (odd !== null) {
          const joined = new Uint8Array(bytes.length + 1);
          joined[0] = odd;
          joined.set(bytes, 1);
          bytes = joined;
          odd = null;
        }
        if (bytes.length % 2 === 1) {
          odd = bytes[bytes.length - 1]!;
          bytes = bytes.subarray(0, bytes.length - 1);
        }
        if (bytes.length > 0) {
          delivered += bytes.length;
          events.audio(bytes, owner);
        }
      }
    } catch {
      if (mine !== generation || dead) return;
      throw new SpeakerFailure("unreachable");
    } finally {
      reader.releaseLock();
    }
    // A sentence that came back silent would drop the answer without a word: a failure.
    if (delivered === 0 && mine === generation && !dead) throw new SpeakerFailure("invalid");
  };

  const speak = (sentence: string) => {
    const mine = generation;
    const owner = tag;
    tagState(owner).inFlight += 1;
    // Requested now, played after the sentences before it.
    const opened = open(sentence, previous, controller.signal);
    events.requested?.(owner);
    opened.catch(() => undefined);
    previous = `${previous} ${sentence}`.trim();
    inFlight += 1;
    const before = tail;
    tail = before
      .then(() => (mine === generation && !dead ? play(opened, mine, owner) : undefined))
      .catch((error: unknown) => {
        if (mine !== generation || dead) return;
        fail(error instanceof SpeakerFailure ? error.reason : "invalid");
      })
      .finally(() => {
        if (mine !== generation) return;
        inFlight -= 1;
        const state = tags.get(owner);
        if (state !== undefined) state.inFlight -= 1;
        checkDrained(owner);
        if (inFlight === 0 && pending.trim() === "" && !dead) {
          firstOfAnswer = true;
          previous = "";
          events.idle();
        }
      });
  };

  const drain = (final: boolean) => {
    if (dead) return;
    const { sentences, rest } = takeSentences(pending, { final, first: firstOfAnswer });
    pending = rest;
    for (const sentence of sentences) {
      // Punctuation alone has nothing to say.
      if (!SPOKEN.test(sentence)) continue;
      firstOfAnswer = false;
      speak(sentence);
    }
    checkDrained(tag);
  };

  const push = (text: string, next = tag) => {
    if (dead || text === "") return;
    const before = tag;
    tag = next;
    tagState(tag).pushes += 1;
    pending += text;
    // Text left from the earlier tag is spoken with this one now.
    if (before !== tag) checkDrained(before);
    drain(false);
    clearTimer();
    if (pending.trim() !== "") {
      // @effect-diagnostics-next-line globalTimers:off - a plain callback API, run outside Effect.
      timer = setTimeout(() => {
        timer = null;
        drain(true);
      }, idleFlushMs);
    }
  };

  function cancel() {
    clearTimer();
    generation += 1;
    controller.abort();
    controller = new AbortController();
    pending = "";
    previous = "";
    firstOfAnswer = true;
    inFlight = 0;
    tags = new Map();
    tail = Promise.resolve();
  }

  return {
    push,
    flush: () => {
      clearTimer();
      drain(true);
    },
    cancel,
    close: () => {
      cancel();
      dead = true;
    },
    failed: () => dead,
  };
};
