/**
 * GPT-Live voice for Persi Jarvis (1953), the desktop's half: it relays the helper's microphone
 * frames to this Mac's server, which holds the GPT-Live socket on the person's own OpenAI key,
 * and plays back only what GPT-Live says about lines the planner released.
 *
 * - A turn starts only from the helper's own endpoint (its `final`) or the talk shortcut, never
 *   from GPT-Live. The helper's recognizer on this Mac keeps running beside GPT-Live: its final
 *   is held here until GPT-Live's settled transcript of the same speech comes, which then gives
 *   the turn its words. Past `VOICE_FINAL_WAIT_MS`, or once GPT-Live fell back, the turn uses
 *   the words from this Mac. A GPT-Live transcript with no final from the helper starts nothing.
 * - The server forwards only reply audio inside the window a released line (`say`) opened, for
 *   sentences that share the line's facts, and sends a verdict for each line; GPT-Live may reword
 *   the line there (owner decision, December 18, 2026). A line that reports a refusal, a failure, a blocked step or "nothing changed" is
 *   never sent here (`SayKind` in the loop). A line GPT-Live did not say is spoken by the voice on this Mac,
 *   the exact words, and so is the rest of that turn; a line still waiting when the stream ends is
 *   too. After a talk press, Stop or new speech, nothing more of a waiting line is spoken, by
 *   either voice. After a talk press, what GPT-Live still sends is dropped until the next line.
 * - GPT-Live's words from before the helper's current utterance opened, or that a released final
 *   already used or passed over, never give a later turn its words.
 * - Half duplex: the helper sends no frames while reply audio plays, and its `voicePlaying`
 *   becomes `mute` and `unmute` here, so GPT-Live hears nothing while it talks.
 * - Any refusal, a stream that drops, or no answer in time falls back to this Mac for the rest of
 *   the session (the helper keeps the system voice until the next hello). Nothing reopens then.
 */
import {
  LIVE_AGENT_MAX_SAY_TEXT,
  LIVE_AGENT_MAX_TEXT,
} from "@specweave-studio/shared/liveAgent/limits";
import {
  LIVE_AGENT_LIVE_VOICE_BACKEND,
  LIVE_AGENT_VOICE_MAX_CHUNK_BYTES,
  LIVE_AGENT_VOICE_SAMPLE_RATE,
  isVoicePcm,
  toSayText,
  type HelperEvent,
  type LiveAgentBridgeError,
  type LiveAgentBridgeResult,
  type LiveAgentVoiceChunk,
  type LiveAgentVoiceFallbackReason,
  type LiveAgentVoiceSend,
} from "@specweave-studio/shared/liveAgent/protocol";

import type { VoiceStreamResult } from "./LiveAgentServer.ts";

/** Bytes of one second of 24 kHz mono PCM16. */
const SECOND_BYTES = LIVE_AGENT_VOICE_SAMPLE_RATE * 2;

/**
 * How long the helper's final waits for GPT-Live's settled transcript. Measured on December 18,
 * 2026 (`reports/measurement.md`): GPT-Live's last input words came 1.3 s after the end of
 * speech (median, gpt-live-1.2), and the server settles a transcript 0.9 s after its last words.
 * The helper's own final comes about 0.7 s after the end of speech, so the wait is about 1.5 s
 * at the median and 1.8 s at worst; 2.5 s leaves room for a slow one before the words from this
 * Mac are used.
 */
export const VOICE_FINAL_WAIT_MS = 2_500;

/**
 * A line the server took and gave no verdict for by then is spoken on this Mac. The server's own
 * guard decides within 8 s of the line for the start, then 2.5 s per word gap.
 */
export const VOICE_LINE_WAIT_MS = 20_000;

/** No `open` and no `fallback` by then: GPT-Live is unreachable for this session. */
export const VOICE_OPEN_WAIT_MS = 25_000;

/** Microphone audio queued for the server, at most: older frames are dropped first. */
export const VOICE_BACKLOG_BYTES = 5 * SECOND_BYTES;

/** Kept while no session is open, so a reopen still hears the first word. */
export const VOICE_PREROLL_BYTES = SECOND_BYTES;

/** Reply chunks waiting for the helper, at most: older ones are dropped first. */
const MAX_PLAY_QUEUE = 64;

type FallbackReason = LiveAgentVoiceFallbackReason;

/** What the person reads in the pill when GPT-Live cannot serve. Shown, never spoken. */
const VOICE_WHY: Record<FallbackReason, string> = {
  not_built: "GPT-Live is not available in this version of Persi.",
  team_rules: "Team rules turn off GPT-Live.",
  no_key: "GPT-Live needs an OpenAI API key in Settings.",
  key_rejected: "OpenAI did not accept the API key.",
  consent_required: "Confirm in Settings that OpenAI GPT-Live receives your voice first.",
  budget: "This session reached its spending limit.",
  busy: "GPT-Live is already open for this session.",
  unreachable: "GPT-Live could not be reached.",
  refused: "OpenAI refused the GPT-Live session.",
  invalid_response: "GPT-Live sent an answer Persi does not accept.",
};

/** The pill's note for a GPT-Live fallback: this Mac hears and speaks for the rest of the session. */
export function voiceFallbackText(reason: FallbackReason): string {
  return `${VOICE_WHY[reason]} Using speech recognition and the voice on this Mac.`;
}

/** Shown when one request's words came from this Mac because GPT-Live's did not come in time. */
export const VOICE_SLOW_TEXT =
  "GPT-Live was slow, so this request used speech recognition on this Mac.";

/** A route refusal before any stream, as the fallback the person is told. */
function refusalReason(
  error: LiveAgentBridgeError | "malformed" | "too_large" | "no_end",
): FallbackReason {
  switch (error) {
    case "consent_required":
      return "consent_required";
    case "budget":
      return "budget";
    case "rules_hold":
      return "team_rules";
    case "no_speech_key":
      return "no_key";
    case "key_rejected":
      return "key_rejected";
    case "busy":
      return "busy";
    case "malformed":
    case "too_large":
      return "invalid_response";
    default:
      return "unreachable";
  }
}

export interface VoiceRelayServer {
  voice(
    session: string,
    signal: AbortSignal,
    onChunk: (chunk: LiveAgentVoiceChunk) => void,
  ): Promise<VoiceStreamResult>;
  voiceSend(
    body: LiveAgentVoiceSend,
    signal?: AbortSignal,
  ): Promise<LiveAgentBridgeResult<{ readonly ok: true }>>;
}

/** The helper heard at least this many more words than GPT-Live's settled transcript has. */
const VOICE_SHORT_WORDS = 2;

const wordCount = (text: string): number => (text.match(/[\p{L}\p{N}]+/gu) ?? []).length;

const wordsOf = (text: string): Set<string> =>
  new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);

/** Share of the shorter text's words found in the other. */
const overlap = (a: Set<string>, b: Set<string>): number => {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const word of a) if (b.has(word)) shared++;
  return shared / Math.min(a.size, b.size);
};

/**
 * Whether GPT-Live's words are the late transcript of a turn that already went out with this
 * Mac's words: they match that turn at least half, and no worse than the final now waiting.
 */
export const isLateWords = (text: string, owed: string, waiting?: string): boolean => {
  const words = wordsOf(text);
  const late = overlap(words, wordsOf(owed));
  if (late < 0.5) return false;
  return waiting === undefined || late >= overlap(words, wordsOf(waiting));
};

/** The helper requests the relay makes. A failed one is dropped; the pipe reports its own end. */
export type VoiceHelperRequest =
  | { readonly op: "voicePlay"; readonly seq: number; readonly pcm: string }
  | { readonly op: "voiceStop"; readonly fallback?: true };

export interface VoiceRelayDeps {
  readonly server: VoiceRelayServer;
  /** The live grant's session id, or null while there is none. */
  readonly session: () => string | null;
  readonly helper: (request: VoiceHelperRequest) => Promise<unknown>;
  readonly now: () => number;
  readonly after: (ms: number, run: () => void) => () => void;
  /** GPT-Live gave up for this session: show `voiceFallbackText`. */
  readonly fallback: (reason: FallbackReason) => void;
  /** One request's words came from this Mac: show `VOICE_SLOW_TEXT`. */
  readonly note: (text: string) => void;
}

/** The helper's `final`: the partial-or-final speech event, as a final. */
export type FinalEvent = Extract<HelperEvent, { readonly event: "partial" | "final" }> & {
  readonly event: "final";
};

interface Held {
  readonly event: FinalEvent;
  readonly deliver: (event: FinalEvent) => void;
  readonly at: number;
  readonly cancel: () => void;
}

type Outgoing =
  | { readonly kind: "audio"; readonly pcm: Buffer }
  | {
      readonly kind: "control";
      readonly m: Exclude<LiveAgentVoiceSend["m"], "audio">;
      readonly item?: number;
      readonly line?: number;
      readonly text?: string;
      /** A released line: true once GPT-Live took it, false when this Mac must speak it. */
      readonly spoken?: (taken: boolean) => void;
    };

/**
 * A released line, in two steps. `taken`: true once the server took it for GPT-Live, so the
 * helper only shows it; false when this Mac speaks it now. After `taken` true, `heard`: true once
 * GPT-Live said it; false when this Mac must speak it now; null when nobody speaks it (Stop, a talk
 * press, or the person spoke again). `passed`: true once the person spoke again or pressed talk
 * after this line went out, so a line still queued for this Mac's voice is not spoken over them.
 */
export interface VoiceLine {
  readonly taken: Promise<boolean>;
  readonly heard: Promise<boolean | null>;
  readonly passed: () => boolean;
}

interface PendingLine {
  readonly item: number;
  readonly resolve: (heard: boolean | null) => void;
  readonly cancel: () => void;
}

/**
 * `closed`: none open, the next speech or talk press opens one. `opening`: asked, no `open` yet.
 * `open`: serving. `fallback`: this Mac serves for the rest of the session. `over`: stopped.
 */
export type VoiceRelayState = "closed" | "opening" | "open" | "fallback" | "over";

export class VoiceRelay {
  readonly #deps: VoiceRelayDeps;
  #state: VoiceRelayState = "closed";
  /** Moves with each stream, so a late answer of an ended one changes nothing. */
  #generation = 0;
  #abort: AbortController | null = null;
  #cancelOpenWait: (() => void) | null = null;
  #voice: string | null = null;
  /**
   * The grant the open stream belongs to. Every `voiceSend` names it, and a `revoked` end is final
   * only while no newer grant replaced it (a mode change issues a new grant and ends the old one).
   */
  #streamSession: string | null = null;
  /** Microphone audio kept while closed, and queued for the server while opening or open. */
  #preroll: Buffer[] = [];
  #prerollBytes = 0;
  #out: Outgoing[] = [];
  #outAudioBytes = 0;
  #sending = false;
  #audioSeq = 0;
  /** GPT-Live utterances heard but not settled yet, and settled ones no turn has used. */
  readonly #unsettled = new Set<number>();
  /** The newest GPT-Live utterance seen, and the last one no later turn may take words from. */
  #seenItem = 0;
  #floorItem = 0;
  #settled: { readonly item: number; readonly text: string }[] = [];
  /**
   * A turn that went out with this Mac's words before GPT-Live sent anything for it: the next new
   * GPT-Live utterance may be its late transcript. Its words are compared before any turn takes it.
   */
  #owed: string | null = null;
  #owedItem: number | null = null;
  /** The GPT-Live utterance the newest turn's words came from; null for words from this Mac. */
  #turnItem: number | null = null;
  #held: Held | null = null;
  /** After a talk press: reply audio is dropped until the next released line. */
  #squelched = false;
  #play: string[] = [];
  /** The first this many queued chunks are audio of lines GPT-Live said: a later `false` keeps them. */
  #playSaid = 0;
  #playing = false;
  #playSeq = 0;
  #muted = false;
  /** Released lines, numbered per voice session, that wait for the server's verdict. */
  #lineSeq = 0;
  readonly #lines = new Map<number, PendingLine>();
  /** Lines up to this number were passed over (Stop, a talk press, new speech): nobody speaks them. */
  #lineFloor = 0;
  /** Verdicts that came on the stream before the server's answer to their `say` did. */
  readonly #early = new Map<number, boolean>();
  /** The utterance a line fell to this Mac in: its later lines go to this Mac too. */
  #macItem: number | null = null;
  /** Counts the times the person spoke again or pressed talk; never reset. */
  #passes = 0;

  constructor(deps: VoiceRelayDeps) {
    this.#deps = deps;
  }

  get state(): VoiceRelayState {
    return this.#state;
  }

  /** The GPT-Live utterance a released line is about; null when the turn's words came from here. */
  get turnItem(): number | null {
    return this.#turnItem;
  }

  /** The talk shortcut or speech on the helper: opens a session unless one is open or GPT-Live gave up. */
  open(): void {
    if (this.#state !== "closed") return;
    const session = this.#deps.session();
    if (session === null) return;
    const generation = ++this.#generation;
    const abort = new AbortController();
    this.#abort = abort;
    this.#state = "opening";
    this.#voice = null;
    this.#streamSession = session;
    this.#audioSeq = 0;
    this.#unsettled.clear();
    this.#settled = [];
    this.#seenItem = 0;
    this.#floorItem = 0;
    this.#owed = null;
    this.#owedItem = null;
    this.#lineSeq = 0;
    this.#lineFloor = 0;
    this.#macItem = null;
    this.#early.clear();
    // What was heard just before is the start of what the person says now.
    for (const pcm of this.#preroll) this.#queueAudio(pcm);
    this.#preroll = [];
    this.#prerollBytes = 0;
    this.#cancelOpenWait = this.#deps.after(VOICE_OPEN_WAIT_MS, () => {
      if (this.#generation === generation && this.#state === "opening")
        this.#fallBack("unreachable");
    });
    void this.#deps.server
      .voice(session, abort.signal, (chunk) => {
        if (this.#generation === generation) this.#chunk(chunk);
      })
      .catch((): VoiceStreamResult => ({ ok: false, error: "unavailable" }))
      .then((result) => {
        if (this.#generation === generation) this.#ended(result);
      });
  }

  /** One helper `voiceIn` frame. Audio goes up only while a session is opening or open. */
  input(pcm: string): void {
    if (this.#state === "fallback" || this.#state === "over" || !isVoicePcm(pcm)) return;
    const bytes = Buffer.from(pcm, "base64");
    if (this.#state === "closed") {
      this.#preroll.push(bytes);
      this.#prerollBytes += bytes.length;
      while (this.#prerollBytes > VOICE_PREROLL_BYTES && this.#preroll.length > 1)
        this.#prerollBytes -= this.#preroll.shift()!.length;
      return;
    }
    this.#queueAudio(bytes);
    this.#pump();
  }

  /**
   * The helper heard a new utterance start (its first partial). Settled GPT-Live words from before
   * it belong to no turn; a closed session reopens, since the person is talking.
   */
  utteranceOpened(): void {
    // A final still waiting would take the new utterance's words with its own: it uses this Mac's.
    // No GPT-Live wait ran out, so no slow note.
    this.#release(false);
    this.#passOver();
    // The person is talking: a line still waiting is not spoken over them, by either voice.
    this.#settleLines(null);
    this.open();
  }

  /**
   * The helper's final: the one place a voice turn starts. Delivered at once when GPT-Live is not
   * serving or the final is a cancel; else held until GPT-Live's settled words for it arrive.
   */
  final(event: FinalEvent, deliver: (event: FinalEvent) => void): void {
    this.#release(false);
    if (event.text.trim() === "" || (this.#state !== "open" && this.#state !== "opening")) {
      if (event.text.trim() !== "") this.#turnItem = null;
      deliver(event);
      return;
    }
    const cancel = this.#deps.after(VOICE_FINAL_WAIT_MS, () => {
      if (this.#held?.event === event) this.#release(false, true);
    });
    this.#held = { event, deliver, at: this.#deps.now(), cancel };
    this.#settle();
  }

  /** A typed request: its replies have no GPT-Live utterance to be about. */
  typed(): void {
    this.#turnItem = null;
  }

  /**
   * A line the planner released (`VoiceLine`). It goes to this Mac at once when GPT-Live is not
   * serving, when the turn's words came from this Mac, or when an earlier line of the same turn
   * already fell to this Mac (one voice, in order).
   */
  say(text: string): VoiceLine {
    const line = toSayText(text).slice(0, LIVE_AGENT_MAX_SAY_TEXT);
    const item = this.#turnItem;
    const passes = this.#passes;
    const passed = () => this.#passes !== passes;
    if (
      this.#state !== "open" ||
      this.#voice === null ||
      item === null ||
      line === "" ||
      this.#macItem === item
    )
      return { taken: Promise.resolve(false), heard: Promise.resolve(false), passed };
    this.#squelched = false;
    const taken = Promise.withResolvers<boolean>();
    const heard = Promise.withResolvers<boolean | null>();
    const number = ++this.#lineSeq;
    this.#out.push({
      kind: "control",
      m: "say",
      item,
      line: number,
      text: line,
      spoken: (ok) => {
        taken.resolve(ok);
        if (!ok) return heard.resolve(false);
        if (number <= this.#lineFloor) return heard.resolve(null);
        // A verdict that never comes still ends with this Mac speaking the line.
        const cancel = this.#deps.after(VOICE_LINE_WAIT_MS, () => this.#verdict(number, false));
        this.#lines.set(number, { item, resolve: heard.resolve, cancel });
        const early = this.#early.get(number);
        if (early !== undefined) {
          this.#early.delete(number);
          this.#verdict(number, early);
        }
      },
    });
    this.#pump();
    return { taken: taken.promise, heard: heard.promise, passed };
  }

  /**
   * A line of the current turn that this Mac speaks with Persi's exact words (an `exact` line:
   * a refusal, a failure, a blocked step, "nothing changed"). It never goes to GPT-Live, and the
   * rest of the turn speaks on this Mac too, one voice in order. The answer tells whether a talk
   * press, Stop or new speech came since.
   */
  macLine(): () => boolean {
    if (this.#turnItem !== null) this.#macItem = this.#turnItem;
    const passes = this.#passes;
    return () => this.#passes !== passes;
  }

  /** The helper's `voicePlaying`: GPT-Live hears nothing while its reply plays on the Mac. */
  playing(on: boolean): void {
    if (this.#muted === on) return;
    this.#muted = on;
    // A session still opening is told once it is open.
    if (this.#state !== "open") return;
    this.#out.push({ kind: "control", m: on ? "mute" : "unmute" });
    this.#pump();
  }

  /** The talk shortcut: the reply stops now, and what GPT-Live still sends of it is dropped. */
  interrupt(): void {
    this.#squelched = true;
    this.#play = [];
    this.#playSaid = 0;
    this.#settleLines(null);
    if (this.#state === "over") return;
    void this.#deps.helper({ op: "voiceStop" }).catch(() => undefined);
  }

  /** Stop or the end of the session: GPT-Live closes, and nothing more is sent or played. */
  close(): void {
    if (this.#state === "over") return;
    const wasServing = this.#state === "open" || this.#state === "opening";
    const voice = this.#voice;
    const session = this.#streamSession;
    this.#state = "over";
    this.#generation++;
    // Nothing speaks after Stop.
    this.#settleLines(null);
    this.#release(false);
    this.#cancelOpenWait?.();
    this.#cancelOpenWait = null;
    this.#dropOut();
    this.#preroll = [];
    this.#prerollBytes = 0;
    this.#play = [];
    this.#playSaid = 0;
    this.#squelched = true;
    const abort = this.#abort;
    this.#abort = null;
    if (wasServing && voice !== null && session !== null) {
      // The close goes first; the stream is dropped once the server took it or refused it.
      void this.#deps.server
        .voiceSend({ session, voice, m: "close" })
        .catch(() => undefined)
        .finally(() => abort?.abort());
    } else abort?.abort();
    void this.#deps.helper({ op: "voiceStop" }).catch(() => undefined);
  }

  #chunk(chunk: LiveAgentVoiceChunk): void {
    if (this.#state === "over" || this.#state === "fallback") return;
    switch (chunk.t) {
      case "open":
        if (this.#state !== "opening") return;
        this.#cancelOpenWait?.();
        this.#cancelOpenWait = null;
        this.#state = "open";
        this.#voice = chunk.voice;
        // A reply was playing while this session opened: GPT-Live starts deaf too.
        if (this.#muted) this.#out.unshift({ kind: "control", m: "mute" });
        this.#pump();
        return;
      case "transcript": {
        if (chunk.item <= this.#floorItem) return;
        this.#seenItem = Math.max(this.#seenItem, chunk.item);
        if (this.#owed !== null && this.#owedItem === null) this.#owedItem = chunk.item;
        if (chunk.final && chunk.item === this.#owedItem) {
          const owed = this.#owed!;
          this.#owed = null;
          this.#owedItem = null;
          if (isLateWords(chunk.text, owed, this.#held?.event.text)) {
            // The earlier turn's late words: dropped, and nothing up to them is used.
            this.#unsettled.delete(chunk.item);
            this.#floorItem = Math.max(this.#floorItem, chunk.item);
            this.#settle();
            return;
          }
        }
        if (chunk.final) {
          this.#unsettled.delete(chunk.item);
          const text = chunk.text.trim();
          // A corrected final (late words of the same utterance) replaces the words not used yet.
          if (text !== "")
            this.#settled = [
              ...this.#settled.filter((entry) => entry.item !== chunk.item),
              { item: chunk.item, text },
            ].sort((a, b) => a.item - b.item);
        } else this.#unsettled.add(chunk.item);
        this.#settle();
        return;
      }
      case "audio": {
        if (this.#state !== "open" || this.#squelched) return;
        this.#play.push(chunk.pcm);
        if (this.#play.length > MAX_PLAY_QUEUE) {
          this.#play.shift();
          this.#playSaid = Math.max(0, this.#playSaid - 1);
        }
        void this.#playNext();
        return;
      }
      case "line":
        this.#verdict(chunk.line, chunk.spoken);
        return;
      case "spend":
        // Counted by the server inside the session cap; nothing to do here.
        return;
      case "fallback":
        this.#fallBack(chunk.reason);
        return;
      case "end":
        return;
    }
  }

  #ended(result: VoiceStreamResult): void {
    this.#abort = null;
    this.#cancelOpenWait?.();
    this.#cancelOpenWait = null;
    if (this.#state === "over" || this.#state === "fallback") return;
    // The session ended before GPT-Live said a line it took: this Mac speaks it.
    this.#settleLines(false);
    if (result.ok && (result.end === "idle" || result.end === "closed")) {
      // Closed for quiet: the next speech or talk press opens a new one.
      this.#state = "closed";
      this.#voice = null;
      this.#dropOut();
      this.#release(false);
      return;
    }
    if (result.ok && result.end === "revoked") {
      const current = this.#deps.session();
      // A mode change swapped the grant: the next speech or talk press opens on the new one.
      // Otherwise the grant ended and nothing reopens on it.
      this.#state = current !== null && current !== this.#streamSession ? "closed" : "over";
      this.#voice = null;
      this.#dropOut();
      this.#release(false);
      return;
    }
    this.#fallBack(
      result.ok
        ? "unreachable"
        : refusalReason(result.error === "aborted" ? "unavailable" : result.error),
    );
  }

  #fallBack(reason: FallbackReason): void {
    if (this.#state === "over" || this.#state === "fallback") return;
    this.#state = "fallback";
    this.#cancelOpenWait?.();
    this.#cancelOpenWait = null;
    this.#dropOut();
    this.#preroll = [];
    this.#prerollBytes = 0;
    this.#play = [];
    this.#playSaid = 0;
    this.#squelched = true;
    this.#turnItem = null;
    // A line GPT-Live took but did not say yet goes to this Mac with the rest.
    this.#settleLines(false);
    // A stream still open (no answer in time) is dropped; after a `fallback` line it ends anyway.
    this.#abort?.abort();
    this.#abort = null;
    // The helper's recognizer and the system voice serve from now; a held final uses its words.
    this.#release(false);
    void this.#deps.helper({ op: "voiceStop", fallback: true }).catch(() => undefined);
    this.#deps.fallback(reason);
  }

  /**
   * The server's verdict on line `number`. A line GPT-Live did not say goes to this Mac, and so do
   * the later lines of its turn still waiting: their GPT-Live audio is dropped, so one voice
   * speaks, in order.
   */
  #verdict(number: number, spoken: boolean): void {
    const line = this.#lines.get(number);
    if (line === undefined) {
      if (number > 0 && number <= this.#lineSeq && this.#early.size < 64)
        this.#early.set(number, spoken);
      return;
    }
    if (spoken) {
      this.#lines.delete(number);
      line.cancel();
      line.resolve(true);
      // The server sent that line's audio before its verdict: it still plays.
      this.#playSaid = this.#play.length;
      return;
    }
    this.#macItem = line.item;
    this.#squelched = true;
    // Audio queued before an earlier line's `true` is that line's end; the rest is dropped.
    this.#play = this.#play.slice(0, this.#playSaid);
    for (const [later, pending] of [...this.#lines.entries()].sort((a, b) => a[0] - b[0])) {
      if (later < number || pending.item !== line.item) continue;
      this.#lines.delete(later);
      pending.cancel();
      pending.resolve(false);
    }
  }

  /** Every line still waiting: false, this Mac speaks it; null, nobody does. */
  #settleLines(heard: false | null): void {
    if (heard === null) {
      this.#lineFloor = this.#lineSeq;
      this.#passes += 1;
    }
    const lines = [...this.#lines.entries()].sort((a, b) => a[0] - b[0]);
    this.#lines.clear();
    for (const [, line] of lines) {
      line.cancel();
      line.resolve(heard);
    }
  }

  /**
   * A held final takes GPT-Live's words once every utterance it heard has settled, unless the
   * helper heard clearly more: a pause mid-sentence can settle GPT-Live's words before the rest
   * of the sentence arrives. Then it waits for them, at most until `VOICE_FINAL_WAIT_MS`, and uses
   * the words from this Mac after that.
   */
  #settle(): void {
    const held = this.#held;
    if (!held || this.#settled.length === 0 || this.#unsettled.size > 0) return;
    const live = wordCount(this.#settled.map((entry) => entry.text).join(" "));
    if (live + VOICE_SHORT_WORDS <= wordCount(held.event.text)) return;
    this.#release(true);
  }

  /** Lets the held final go: with GPT-Live's settled words, or with the words from this Mac. */
  #release(live: boolean, slow = false): void {
    const held = this.#held;
    if (!held) return;
    this.#held = null;
    held.cancel();
    const waited = Math.max(0, Math.round(this.#deps.now() - held.at));
    const later = (ms: number | undefined, max: number) =>
      ms === undefined ? undefined : Math.min(max, ms + waited);
    const timing: Partial<FinalEvent> = {};
    const audioEnd = later(held.event.audioEndMsAgo, 60_000);
    if (audioEnd !== undefined) Object.assign(timing, { audioEndMsAgo: audioEnd });
    for (const key of [
      "turnStartMsAgo",
      "firstSoundMsAgo",
      "firstSentMsAgo",
      "firstPartialMsAgo",
    ] as const) {
      const value = later(held.event[key], 120_000);
      if (value !== undefined) Object.assign(timing, { [key]: value });
    }
    const owes = this.#seenItem === this.#floorItem && this.#unsettled.size === 0;
    this.#owed = null;
    this.#owedItem = null;
    if (live && this.#settled.length > 0) {
      const words = this.#settled.map((entry) => entry.text).join(" ");
      this.#turnItem = Math.max(...this.#settled.map((entry) => entry.item));
      this.#floorItem = Math.max(this.#floorItem, this.#turnItem);
      this.#settled = [];
      held.deliver({
        ...held.event,
        ...timing,
        text: toSayText(words).slice(0, LIVE_AGENT_MAX_TEXT),
        speech: LIVE_AGENT_LIVE_VOICE_BACKEND,
      });
      return;
    }
    this.#turnItem = null;
    // What GPT-Live heard so far belonged to this final: no later turn takes it.
    this.#passOver();
    // GPT-Live sent nothing for it yet: its words may still come, as the next utterance.
    // While the session is still opening, the backlog of this speech goes up once it opens.
    if (
      owes &&
      (this.#state === "open" || this.#state === "opening") &&
      held.event.text.trim() !== ""
    )
      this.#owed = held.event.text;
    if (slow) this.#deps.note(VOICE_SLOW_TEXT);
    held.deliver({ ...held.event, ...timing });
  }

  /** Nothing queued goes up: a released line still waiting is spoken on this Mac. */
  #dropOut(): void {
    const out = this.#out;
    this.#out = [];
    this.#outAudioBytes = 0;
    for (const entry of out) if (entry.kind === "control") entry.spoken?.(false);
  }

  /** Every GPT-Live utterance seen so far is spent: its late words are dropped. */
  #passOver(): void {
    this.#floorItem = Math.max(this.#floorItem, this.#seenItem);
    this.#unsettled.clear();
    this.#settled = [];
  }

  #queueAudio(pcm: Buffer): void {
    this.#out.push({ kind: "audio", pcm });
    this.#outAudioBytes += pcm.length;
    while (this.#outAudioBytes > VOICE_BACKLOG_BYTES) {
      const index = this.#out.findIndex((entry) => entry.kind === "audio");
      if (index < 0) break;
      const [dropped] = this.#out.splice(index, 1);
      if (dropped?.kind === "audio") this.#outAudioBytes -= dropped.pcm.length;
    }
  }

  /** One `voiceSend` in flight; adjacent frames join in order up to the chunk cap. */
  #pump(): void {
    if (this.#sending || this.#state !== "open" || this.#voice === null) return;
    const session = this.#streamSession;
    const head = this.#out[0];
    if (session === null || head === undefined) return;
    let body: LiveAgentVoiceSend;
    if (head.kind === "audio") {
      const parts: Buffer[] = [];
      let bytes = 0;
      while (this.#out[0]?.kind === "audio") {
        const next = (this.#out[0] as { readonly pcm: Buffer }).pcm;
        if (bytes > 0 && bytes + next.length > LIVE_AGENT_VOICE_MAX_CHUNK_BYTES) break;
        this.#out.shift();
        this.#outAudioBytes -= next.length;
        parts.push(next);
        bytes += next.length;
      }
      const joined = Buffer.concat(parts);
      body = {
        session,
        voice: this.#voice,
        m: "audio",
        seq: ++this.#audioSeq,
        pcm: joined.subarray(0, LIVE_AGENT_VOICE_MAX_CHUNK_BYTES).toString("base64"),
      };
    } else {
      this.#out.shift();
      body =
        head.m === "say"
          ? {
              session,
              voice: this.#voice,
              m: "say",
              item: head.item!,
              line: head.line!,
              text: head.text!,
            }
          : { session, voice: this.#voice, m: head.m };
    }
    const spoken = head.kind === "control" ? head.spoken : undefined;
    const generation = this.#generation;
    this.#sending = true;
    void this.#deps.server
      .voiceSend(body, this.#abort?.signal)
      .catch(() => null)
      .then((result) => {
        this.#sending = false;
        // Taken only when the server answered ok for a session still serving.
        spoken?.(result?.ok === true && this.#generation === generation && this.#state === "open");
        if (this.#generation === generation) this.#pump();
      });
  }

  /** Reply audio to the helper, one request at a time, in order. */
  async #playNext(): Promise<void> {
    if (this.#playing) return;
    this.#playing = true;
    try {
      for (;;) {
        const pcm = this.#play.shift();
        if (pcm === undefined || this.#state !== "open") return;
        this.#playSaid = Math.max(0, this.#playSaid - 1);
        await this.#deps
          .helper({ op: "voicePlay", seq: ++this.#playSeq, pcm })
          .catch(() => undefined);
      }
    } finally {
      this.#playing = false;
    }
  }
}
