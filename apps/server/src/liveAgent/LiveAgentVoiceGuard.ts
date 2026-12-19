/**
 * The reply gates of GPT-Live voice for Persi Jarvis (1953), with no I/O and no clock of their
 * own: every rule is tested without a socket. The service feeds one gate per session every
 * released line (`say`), every output transcript delta, every reply audio chunk and the time; the
 * gate answers what to play now and which lines are settled (`spoken`, or the desktop has this
 * Mac speak the exact line). Persi's bubble text stays the record in both.
 *
 * Shipped: the reply window (`ReplyWindowGuard`). Owner decision, December 18, 2026: GPT-Live may
 * reword Persi's answers. Audio plays only inside the window a released line opened, and only for
 * an output transcript sentence that shares the line's facts, so the model never speaks before
 * Persi released a line, an answer of its own still running then stays silent, and a sentence of
 * its own after the line is dropped. Inside the window a sentence may reword the line freely. Lines that report a refusal, a failure, a blocked step
 * or "nothing changed" never reach GPT-Live: the desktop speaks them on this Mac.
 *
 * Kept off (`VOICE_WORD_MATCH`): the strict word matcher (`ReplyGuard`). On the real model GPT-Live
 * also spoke words of its own (11 of 18 turns on December 18, 2026) and paraphrased (a line came
 * out as "Done."). In that mode reply audio reaches the player only for a span whose own output
 * transcript (`session.output_transcript.delta`) says the released line:
 *
 * - Words are normalised first (`lineTokens`): case, contractions ("couldn't" is "could not"),
 *   paths ("main.py" is "main dot py"), number words ("five" is "5") and plurals.
 * - The span's words must follow the line's words in order. Only filler words (`FILLER`: "the",
 *   "and", "so", ...) may be added or left out, a few at most. Every other word must match.
 *   Numbers, path parts and negations ("not", "nothing", "refused", ...) are never filler, so a
 *   refusal cannot come out as a success and a number or a path cannot change: they are compared
 *   as written (no plural rule) and never joined with a neighbour ("205" is not "twenty five").
 * - Nothing may follow the last word but filler: an extra sentence ends the span.
 * - The span starts at a sentence start whose first words match the line. Its audio is the first
 *   burst of reply audio that begins after that text arrived, and none of it plays until
 *   `CONFIRM_WORDS` of the line matched.
 * - A word is judged once it is whole: whitespace follows it, or a quiet ends it. On the real
 *   socket a word's text and its audio often arrive together, so audio from `TEXT_LATE_MS` before
 *   the word in flight began stays held until that word is judged, unless its letters so far
 *   already are the line's next word (never a number). Every chunk is held at least `HOLD_MS`. A
 *   wrong word, the last one included, is dropped before its audio plays; only a word that grows
 *   into another after a pause between its pieces can play part of itself first.
 *
 * On a mismatch, no matching text in time, an extra sentence, a stop, or the end of the session,
 * the rest of that audio is dropped. A line whose words all matched before that keeps its audio
 * and the verdict `true`; each other line gets `false`, and the desktop has this Mac speak the
 * exact line.
 */

/**
 * The strict word matcher (`ReplyGuard`) instead of the reply window (`ReplyWindowGuard`). Off:
 * GPT-Live may reword Persi's lines (owner decision, December 18, 2026). Tests turn it on.
 */
export const VOICE_WORD_MATCH = false;

/** What the voice service needs of a reply gate; both gates below have this shape. */
export interface ReplyGate {
  /** Lines still waiting for a verdict. */
  readonly pending: number;
  /** The next time `time` has something to do, or null. */
  readonly dueAt: number | null;
  /** A line the server sent as commentary. */
  say(line: number, text: string, at: number): GuardOut;
  /** One `session.output_transcript.delta`. */
  transcript(delta: string, at: number): GuardOut;
  /** One `session.output_audio.delta` chunk. */
  audio(chunk: GuardChunk): GuardOut;
  /** The time passed. */
  time(at: number): GuardOut;
  /** The person spoke again, or the talk shortcut. */
  interrupt(at: number): GuardOut;
  /** The session ends. */
  close(at: number): GuardOut;
}

/** A sentence start that waits this long for its first words may be the line. */
const SENTENCE_GAP_MS = 1_000;
/** Words of the line that must match before any of its audio plays. */
export const CONFIRM_WORDS = 2;
/** Each chunk of the span waits this long, so text that comes late can still stop it. */
export const HOLD_MS = 250;
/** Text may come this much after the start of its audio (10 of 495 words came up to 104 ms late). */
export const TEXT_LATE_MS = 150;
/**
 * A burst that begins this soon after a word of the model's own may be that word's audio: it is
 * never taken as the line's. Its own words ended 537 ms or more before the line in the proof.
 */
export const OWN_AUDIO_MS = 600;
/** Quiet between bursts of reply audio: the model's own words end, or the line's do. */
export const BURST_QUIET_MS = 300;
/** No matching text this long after the line went up: this Mac speaks it. */
export const GUARD_START_MS = 5_000;
/**
 * The model spoke after the line went up but not the line, then stayed quiet this long: it
 * reworded the line, so this Mac speaks it. Its own words came 537 to 1,603 ms before the line.
 */
export const GUARD_SILENT_MS = 2_000;
/** No new matching word this long while the line is said: the rest is dropped. */
export const GUARD_GAP_MS = 2_500;
/** After the last word, the line's audio must end within this long. */
export const GUARD_END_MS = 2_500;

/** One normalised word. `critical` words (numbers, path parts, negations) must match exactly. */
export interface GuardToken {
  /** The word, with the plural rule applied ("pods" is "pod"). */
  readonly w: string;
  /** The word as written: critical words compare this. */
  readonly raw: string;
  readonly critical: boolean;
  readonly filler: boolean;
}

/** Words that may be added to or left out of a line without changing what it says. */
const FILLER = new Set([
  "a",
  "an",
  "the",
  "and",
  "so",
  "now",
  "just",
  "also",
  "then",
  "well",
  "because",
  "that",
]);

const NEGATION = new Set([
  "not",
  "no",
  "never",
  "nothing",
  "none",
  "nobody",
  "nowhere",
  "neither",
  "nor",
  "without",
  "refused",
  "denied",
  "failed",
  "blocked",
  "unable",
  "cancelled",
  "canceled",
]);

const NUMBER_WORDS: Record<string, string> = {
  zero: "0",
  one: "1",
  two: "2",
  three: "3",
  four: "4",
  five: "5",
  six: "6",
  seven: "7",
  eight: "8",
  nine: "9",
  ten: "10",
  eleven: "11",
  twelve: "12",
  thirteen: "13",
  fourteen: "14",
  fifteen: "15",
  sixteen: "16",
  seventeen: "17",
  eighteen: "18",
  nineteen: "19",
  twenty: "20",
  thirty: "30",
  forty: "40",
  fifty: "50",
  sixty: "60",
  seventy: "70",
  eighty: "80",
  ninety: "90",
  hundred: "100",
  thousand: "1000",
};

const IS_SUBJECT = new Set([
  "it",
  "that",
  "there",
  "here",
  "what",
  "who",
  "where",
  "how",
  "he",
  "she",
]);

const token = (w: string, critical = false): GuardToken => {
  const number = NUMBER_WORDS[w];
  if (number !== undefined) return { w: number, raw: number, critical: true, filler: false };
  const isCritical = critical || NEGATION.has(w) || /\p{N}/u.test(w);
  // Plurals: "pods" is "pod", on both sides alike. Short words and numbers stay as they are.
  const stem = /^\p{L}{4,}$/u.test(w) && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w;
  return { w: stem, raw: w, critical: isCritical, filler: !isCritical && FILLER.has(stem) };
};

/** One written word (no spaces), lower case, as normalised words. */
function wordTokens(raw: string): GuardToken[] {
  let w = raw
    .toLowerCase()
    .replace(/[\u2018\u2019\u02bc`]/g, "'")
    .replace(/^["'(\[{<]+/, "")
    .replace(/["')\]}>,;:!?]+$/, "")
    .replace(/\.+$/, (dots) => (raw.length > dots.length ? "" : dots));
  if (w === "") return [];
  // Contractions.
  if (w === "cannot") return [token("can"), token("not")];
  const contraction = (base: string, rest: string): GuardToken[] => [
    ...wordTokens(base),
    ...rest.split(" ").map((part) => token(part)),
  ];
  let m: RegExpMatchArray | null;
  if (w === "won't") return [token("will"), token("not")];
  if (w === "can't") return [token("can"), token("not")];
  if (w === "shan't") return [token("shall"), token("not")];
  if ((m = w.match(/^(.+)n't$/))) return contraction(m[1]!, "not");
  if ((m = w.match(/^(.+)'re$/))) return contraction(m[1]!, "are");
  if ((m = w.match(/^(.+)'ve$/))) return contraction(m[1]!, "have");
  if ((m = w.match(/^(.+)'ll$/))) return contraction(m[1]!, "will");
  if ((m = w.match(/^(.+)'m$/))) return contraction(m[1]!, "am");
  if ((m = w.match(/^(.+)'d$/))) return contraction(m[1]!, "would");
  if (w === "let's") return [token("let"), token("us")];
  if ((m = w.match(/^(.+)'s$/)))
    return IS_SUBJECT.has(m[1]!) ? contraction(m[1]!, "is") : wordTokens(m[1]!);
  if ((m = w.match(/^(.+)s'$/))) return wordTokens(`${m[1]!}s`);
  // Numbers: "1,000" is 1000, "3.5" is "3 point 5", "20%" is "20 percent".
  if (/^\d[\d,]*(?:\.\d+)?%?$/.test(w)) {
    const percent = w.endsWith("%");
    const [whole, fraction] = w.replace(/%$/, "").replace(/,/g, "").split(".");
    return [
      token(whole!, true),
      ...(fraction === undefined ? [] : [token("point", true), token(fraction, true)]),
      ...(percent ? [token("percent", true)] : []),
    ];
  }
  // Paths and dotted names: every part is critical. A hyphen or underscore only joins words.
  if (/[./\\]/.test(w)) {
    const out: GuardToken[] = [];
    for (const part of w.split(/([./\\])/)) {
      if (part === ".") out.push(token("dot", true));
      else if (part === "/") out.push(token("slash", true));
      else if (part === "\\") out.push(token("backslash", true));
      else
        for (const piece of part.split(/[-_]+/)) {
          const clean = piece.replace(/[^\p{L}\p{N}]/gu, "");
          if (clean !== "") out.push(token(clean, true));
        }
    }
    return out;
  }
  return w
    .split(/[-_]+/)
    .map((piece) => piece.replace(/[^\p{L}\p{N}']/gu, "").replace(/'/g, ""))
    .filter((piece) => piece !== "")
    .map((piece) => token(piece));
}

/** A whole text (a released line, or a finished transcript) as normalised words. */
export function lineTokens(text: string): GuardToken[] {
  return text
    .split(/\s+/)
    .filter((word) => word !== "")
    .flatMap(wordTokens);
}

type MatchStep =
  | { readonly kind: "match"; readonly expected: number; readonly spoken: number }
  | { readonly kind: "insert" }
  | { readonly kind: "mismatch" };

/** A critical word (number, path part, negation) on either side is compared as written. */
const same = (e: GuardToken, s: GuardToken): boolean =>
  e.critical || s.critical ? e.raw === s.raw : e.w === s.w;

/**
 * Whether written words may be joined into one ("ts" "config" is "tsconfig"). Never with a digit,
 * so "205" is not "20" "5", and never into or out of a negation, so "nowhere" is not "now here".
 */
const joins = (a: GuardToken, b: GuardToken, whole: GuardToken): boolean =>
  [a, b, whole].every((t) => !/\p{N}/u.test(t.raw) && !NEGATION.has(t.raw)) &&
  a.raw + b.raw === whole.raw;

/**
 * How spoken word `s` (and the one after it, `next`, for joined words such as "ts config")
 * continues the line at `pos`: it matches after skipping at most two filler words of the line,
 * it is an added filler word, or it does not fit.
 */
function stepMatch(
  expected: readonly GuardToken[],
  pos: number,
  s: GuardToken,
  next: GuardToken | undefined,
): MatchStep {
  for (let skip = 0; skip <= 2 && pos + skip < expected.length; skip += 1) {
    if (skip > 0 && !expected[pos + skip - 1]!.filler) break;
    const e = expected[pos + skip]!;
    if (same(e, s)) return { kind: "match", expected: skip + 1, spoken: 1 };
    // "tsconfig" said as "ts config", or "spec weave" written "specweave".
    if (next !== undefined && joins(s, next, e))
      return { kind: "match", expected: skip + 1, spoken: 2 };
    const after = expected[pos + skip + 1];
    if (after !== undefined && joins(e, after, s))
      return { kind: "match", expected: skip + 2, spoken: 1 };
  }
  return s.filler ? { kind: "insert" } : { kind: "mismatch" };
}

export interface MatchResult {
  /** Every word of the line was said, in order, with nothing but filler added or left out. */
  readonly matches: boolean;
  /** Matched words over the longer of the two texts. */
  readonly overlap: number;
}

/**
 * Whether a finished transcript says the line: the same rule the streaming guard applies, on
 * whole texts. Filler words added or left out are allowed up to a quarter of the line (at
 * least 2).
 */
export function matchLine(line: string, spoken: string): MatchResult {
  const expected = lineTokens(line);
  const said = lineTokens(spoken);
  const slack = Math.max(2, Math.floor(expected.length / 4));
  let pos = 0;
  let matched = 0;
  let added = 0;
  let dropped = 0;
  let i = 0;
  while (i < said.length) {
    const s = said[i]!;
    if (pos >= expected.length) {
      if (!s.filler)
        return { matches: false, overlap: matched / Math.max(expected.length, said.length) };
      added += 1;
      i += 1;
      continue;
    }
    const step = stepMatch(expected, pos, s, said[i + 1]);
    if (step.kind === "mismatch")
      return { matches: false, overlap: matched / Math.max(expected.length, said.length) };
    if (step.kind === "insert") {
      added += 1;
      i += 1;
    } else {
      dropped += step.expected - 1;
      matched += 1;
      pos += step.expected;
      i += step.spoken;
    }
    if (added > slack || dropped > slack)
      return { matches: false, overlap: matched / Math.max(expected.length, said.length) };
  }
  // Filler left at the end of the line may go unsaid.
  while (pos < expected.length && expected[pos]!.filler) {
    pos += 1;
    dropped += 1;
  }
  const overlap = matched / Math.max(1, Math.max(expected.length, said.length));
  return { matches: pos === expected.length && dropped <= slack, overlap };
}

// The streaming guard -------------------------------------------------------------------------

/** One chunk of reply audio, as GPT-Live sent it. */
export interface GuardChunk {
  readonly at: number;
  /** Base64 PCM. */
  readonly pcm: string;
  readonly ms: number;
  readonly voiced: boolean;
}

/** A released line's outcome: `spoken` when GPT-Live said it and its audio played. */
export interface GuardVerdict {
  readonly line: number;
  readonly spoken: boolean;
}

export interface GuardOut {
  readonly play: ReadonlyArray<GuardChunk>;
  readonly verdicts: ReadonlyArray<GuardVerdict>;
}

const NOTHING: GuardOut = { play: [], verdicts: [] };

type Phase = "seeking" | "confirming" | "speaking" | "ending";

interface WindowLine {
  readonly line: number;
  /** Index in `expected` just after this line's last word. */
  readonly end: number;
  readonly sayMs: number;
  /** When its last word matched; null before. */
  matchedAt: number | null;
  /** When the first word after it began to arrive; null before. Its audio ends there. */
  nextAt: number | null;
}

interface ReplyWindow {
  phase: Phase;
  readonly lines: WindowLine[];
  expected: GuardToken[];
  pos: number;
  /** Line words (not filler) matched so far. */
  words: number;
  added: number;
  dropped: number;
  /** When the current phase began waiting for progress (a say, a match). */
  progressAt: number;
  /** Arrival of the text the span starts at. */
  startAt: number;
  /** The span's audio began (its first burst after `startAt`). */
  audio: boolean;
  held: GuardChunk[];
  playedMs: number;
  completeAt: number | null;
  /** Line words that must match before audio plays: `CONFIRM_WORDS`, or fewer for a short first line. */
  readonly confirm: number;
  /** The model's last voiced audio since the line went up; null before. */
  voicedAt: number | null;
}

/** A word still being written after the line's last word: only the start of a filler word may wait. */
const mayBeFiller = (fragment: string): boolean => {
  const word = fragment
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
  return word === "" || [...FILLER].some((filler) => filler.startsWith(word));
};

/**
 * The guard for one voice session. Feed it every released line (`say`), every output
 * transcript delta, every reply audio chunk and the time; it answers what to play now and which
 * lines are settled. Lines settle in order.
 */
export class ReplyGuard implements ReplyGate {
  #window: ReplyWindow | null = null;
  /** Output transcript text not yet whole words. */
  #pending = "";
  /** When the text in `#pending` began to arrive: a word's start is when its first letters came. */
  #pendingAt = 0;
  #textAt: number | null = null;
  /** The next token starts a sentence. */
  #startNext = true;
  /** Quiet reply audio since the last voiced chunk; Infinity before any. */
  #quietMs = Infinity;
  /** The current burst of reply audio began at this arrival; null while quiet. */
  #burstAt: number | null = null;
  /** Its chunks so far, so a span whose text became whole after its audio began keeps its start. */
  #burst: GuardChunk[] = [];
  /** When the latest word that is not part of the span began to arrive (the model's own). */
  #ownWordAt = -Infinity;
  /** Filler words opening the current sentence ("That was ...") began here; null if none. */
  #leadFillerAt: number | null = null;

  /** Lines still waiting for a verdict. */
  get pending(): number {
    return this.#window?.lines.length ?? 0;
  }

  /** The next time `time` has something to do, or null. */
  get dueAt(): number | null {
    const w = this.#window;
    if (w === null) return null;
    const held = w.held[0];
    const deadline =
      w.phase === "seeking"
        ? Math.min(
            w.progressAt + GUARD_START_MS,
            w.voicedAt === null ? Infinity : w.voicedAt + GUARD_SILENT_MS,
          ) + 1
        : w.phase === "ending"
          ? (w.completeAt ?? w.progressAt) + GUARD_END_MS + 1
          : w.progressAt + GUARD_GAP_MS + 1;
    return held === undefined ? deadline : Math.min(deadline, held.at + HOLD_MS);
  }

  /** A line the server sent as commentary. It joins the open span, or opens a new one. */
  say(line: number, text: string, at: number): GuardOut {
    const tokens = lineTokens(text);
    const sayMs = 1_000 + 80 * text.length;
    const w = this.#window;
    if (w !== null) {
      w.expected = [...w.expected, ...tokens];
      w.lines.push({ line, end: w.expected.length, sayMs, matchedAt: null, nextAt: null });
      if (w.phase === "ending") {
        w.phase = "speaking";
        w.completeAt = null;
      }
      w.progressAt = Math.max(w.progressAt, at);
      return NOTHING;
    }
    this.#ownFiller();
    this.#window = {
      phase: "seeking",
      lines: [{ line, end: tokens.length, sayMs, matchedAt: null, nextAt: null }],
      expected: tokens,
      pos: 0,
      words: 0,
      added: 0,
      dropped: 0,
      progressAt: at,
      startAt: at,
      audio: false,
      held: [],
      playedMs: 0,
      completeAt: null,
      confirm: Math.min(CONFIRM_WORDS, Math.max(1, tokens.filter((t) => !t.filler).length)),
      voicedAt: null,
    };
    return tokens.length === 0 ? this.#fail(at, "drop") : NOTHING;
  }

  /** One `session.output_transcript.delta`. */
  transcript(delta: string, at: number): GuardOut {
    if (delta === "") return NOTHING;
    // A pause in the model's text also starts a sentence.
    if (
      this.#textAt !== null &&
      at - this.#textAt >= SENTENCE_GAP_MS &&
      this.#pending.trim() === ""
    )
      this.#startNext = true;
    this.#textAt = at;
    const text = this.#pending + delta;
    const firstAt = this.#pending.trim() === "" ? at : this.#pendingAt;
    // Words are whole once whitespace follows them; the rest waits for the next delta.
    const cut = Math.max(text.lastIndexOf(" "), text.lastIndexOf("\n"), text.lastIndexOf("\t"));
    const whole = cut < 0 ? "" : text.slice(0, cut + 1);
    this.#pending = cut < 0 ? text : text.slice(cut + 1);
    if (cut >= 0 || this.#pending.trim() === "") this.#pendingAt = at;
    if (cut < 0) this.#pendingAt = firstAt;
    const outs = [this.#words(whole, firstAt, at)];
    // After the line's last word, any further word is extra: it ends the span now.
    const w = this.#window;
    if (w !== null && w.phase === "ending" && !mayBeFiller(this.#pending)) {
      this.#next(w, this.#pendingAt);
      outs.push(this.#fail(at));
    }
    outs.push(this.time(at));
    return merge(outs);
  }

  /** One `session.output_audio.delta` chunk. */
  audio(chunk: GuardChunk): GuardOut {
    const at = chunk.at;
    const burstStarts = chunk.voiced && this.#quietMs >= BURST_QUIET_MS;
    if (chunk.voiced) {
      if (burstStarts) {
        this.#burstAt = at;
        this.#burst = [];
      }
      this.#quietMs = 0;
    } else this.#quietMs += chunk.ms;
    if (this.#burstAt !== null) {
      this.#burst.push(chunk);
      // Only the start of a burst can belong to a span found later; a long one is not kept.
      if (this.#burst.length > 40) this.#burst.shift();
    }
    const outs: GuardOut[] = [];
    const quietNow = !chunk.voiced && this.#quietMs >= BURST_QUIET_MS;
    // A quiet ends the words in flight: the last word of a line has no space after it. A span
    // found now takes the burst that just ended, this chunk included. Text that came during the
    // quiet leads audio still to come (the "P" of "Pnpm"), so it waits for its next letters.
    const textQuiet = this.#textAt === null || at - this.#textAt >= BURST_QUIET_MS;
    if (quietNow && textQuiet && this.#pending.trim() !== "") {
      const rest = this.#pending;
      this.#pending = "";
      outs.push(this.#words(`${rest} `, this.#pendingAt, at));
      this.#startNext = true;
    }
    if (quietNow) {
      this.#burstAt = null;
      this.#burst = [];
    }
    const w = this.#window;
    if (w !== null && chunk.voiced) w.voicedAt = at;
    if (w !== null && w.phase !== "seeking") {
      if (!w.audio) {
        // The span's audio is the first burst that begins after its text arrived. A burst that
        // was already under way is the model's own words still playing out.
        if (burstStarts && this.#spanBurst(at, w.startAt)) {
          // Text leads audio: if more of the line was already written than leads its first
          // sound, the line began earlier, unheard, and must not play from its middle.
          if (w.words > CONFIRM_WORDS + 2) outs.push(this.#fail(at, "drop"));
          else {
            w.audio = true;
            w.held.push(chunk);
          }
        }
      } else if (w.held.at(-1) !== chunk) w.held.push(chunk);
    }
    // The line's audio ended after its last word: the span is done.
    const after = this.#window;
    if (
      after !== null &&
      after.phase === "ending" &&
      after.audio &&
      !chunk.voiced &&
      this.#quietMs >= BURST_QUIET_MS
    )
      outs.push(this.#done(at));
    // A quiet inside a span of several lines: a line whose words all matched is spoken.
    else if (after !== null && after.audio && !chunk.voiced && this.#quietMs >= BURST_QUIET_MS)
      outs.push(this.#settleMatched(at));
    outs.push(this.time(at));
    return merge(outs);
  }

  /** The time passed: held audio plays, and a span that waited too long ends. */
  time(at: number): GuardOut {
    const w = this.#window;
    if (w === null) return NOTHING;
    if (w.phase === "seeking" && at - w.progressAt > GUARD_START_MS) return this.#fail(at);
    if (w.phase === "seeking" && w.voicedAt !== null && at - w.voicedAt > GUARD_SILENT_MS)
      return this.#fail(at);
    if ((w.phase === "confirming" || w.phase === "speaking") && at - w.progressAt > GUARD_GAP_MS)
      return this.#fail(at);
    // The line's audio never went quiet after its last word: what still plays has no text.
    if (w.phase === "ending" && at - (w.completeAt ?? at) > GUARD_END_MS)
      return this.#fail(at, "drop");
    if (w.phase !== "speaking" && w.phase !== "ending") return NOTHING;
    const play: GuardChunk[] = [];
    const budget = w.lines.reduce((sum, line) => sum + line.sayMs, 0) * 2;
    const judged = this.#judgedBefore();
    while (w.held.length > 0 && at - w.held[0]!.at >= HOLD_MS && w.held[0]!.at < judged) {
      const chunk = w.held.shift()!;
      w.playedMs += chunk.ms;
      // Far longer than the lines take to say: the model is not saying them any more.
      if (w.playedMs > budget) return merge([{ play, verdicts: [] }, this.#fail(at, "drop")]);
      play.push(chunk);
    }
    return { play, verdicts: [] };
  }

  /** The person spoke again, or the talk shortcut: the lines in flight are not spoken by GPT-Live. */
  interrupt(at: number): GuardOut {
    return this.#fail(at, "drop");
  }

  /** The session ends: every line still in flight goes to this Mac. */
  close(at: number): GuardOut {
    return this.#fail(at, "drop");
  }

  /**
   * Audio from this arrival on may be the word still being written: it waits for its verdict,
   * unless the letters so far already are the line's next words or added filler. A number waits
   * until whole ("3" may become "30"). A word that then grows into another ("main" into
   * "maintain", "a" into "approved") may have played some of it before the verdict: 24 of the
   * recorded deltas were word pieces, up to 512 ms apart.
   */
  #judgedBefore(): number {
    if (this.#pending.trim() === "") return Infinity;
    return this.#fits(this.#pending) ? Infinity : this.#pendingAt - TEXT_LATE_MS;
  }

  /** Whether every word of `fragment` continues the span as written so far: no number, no mismatch. */
  #fits(fragment: string): boolean {
    const w = this.#window;
    if (w === null || (w.phase !== "confirming" && w.phase !== "speaking")) return false;
    const said = lineTokens(fragment);
    let pos = w.pos;
    for (let i = 0; i < said.length; i += 1) {
      if (/\p{N}/u.test(said[i]!.raw)) return false;
      const step = stepMatch(w.expected, pos, said[i]!, said[i + 1]);
      if (step.kind === "mismatch") return false;
      if (step.kind === "match") {
        pos += step.expected;
        i += step.spoken - 1;
      }
    }
    return said.length > 0;
  }

  /** The first word after a matched line began at `began`: that line's audio ends there. */
  #next(w: ReplyWindow, began: number): void {
    for (const line of w.lines) if (line.matchedAt !== null) line.nextAt ??= began;
  }

  /**
   * Whole words of output text. The first began to arrive at `firstAt` (its first letters may
   * have come in an earlier delta), the rest at `at`.
   */
  #words(text: string, firstAt: number, at: number): GuardOut {
    const outs: GuardOut[] = [];
    // Whether a sentence ended before each word.
    const words = text.split(/(\s+)/).filter((part) => part.trim() !== "");
    const tokens = words.flatMap((word, index) => {
      const start = this.#startNext;
      const ends = /[.!?]["')\]]*$/.test(word);
      this.#startNext = ends;
      const began = index === 0 ? firstAt : at;
      const parts = lineTokens(word);
      return parts.map((t, i) => ({
        t,
        start: start && i === 0,
        began,
        ends: ends && i === parts.length - 1,
      }));
    });
    // A filler word at a sentence start keeps the next word a start, in this delta too.
    let keptStart = false;
    for (let i = 0; i < tokens.length; i += 1) {
      const { t, start, began, ends } = tokens[i]!;
      const next = tokens[i + 1]?.t;
      const step = this.#token(t, start || keptStart, next, at, began);
      keptStart = step.keptStart === true;
      // A sentence of filler alone ("Well.") is the model's own.
      if (keptStart && ends) this.#ownFiller();
      outs.push(step.out);
      if (step.joined) i += 1;
    }
    return merge(outs);
  }

  #token(
    t: GuardToken,
    start: boolean,
    next: GuardToken | undefined,
    at: number,
    began: number = at,
  ): { readonly out: GuardOut; readonly joined: boolean; readonly keptStart?: boolean } {
    const w = this.#window;
    if (w === null) {
      this.#ownWordAt = began;
      return { out: NOTHING, joined: false };
    }
    const slack = Math.max(2, Math.floor(w.expected.length / 4));
    if (w.phase === "seeking") {
      // A filler word at a sentence start keeps it a start ("So, opened ...").
      // Its time counts as the span's start if the span begins next; it is not the model's own
      // word yet, or "That" of "That was refused." would bar that line's own audio.
      if (start && t.filler) {
        this.#startNext = true;
        this.#leadFillerAt ??= began;
        return { out: NOTHING, joined: false, keptStart: true };
      }
      const leadAt = this.#leadFillerAt;
      this.#leadFillerAt = null;
      const step = start ? stepMatch(w.expected, 0, t, next) : null;
      if (step === null || step.kind !== "match") {
        if (leadAt !== null) this.#ownWordAt = Math.max(this.#ownWordAt, leadAt);
        this.#ownWordAt = Math.max(this.#ownWordAt, began);
        return { out: NOTHING, joined: false };
      }
      began = leadAt ?? began;
      w.phase = "confirming";
      w.startAt = began;
      w.pos = step.expected;
      w.words = 1;
      w.added = 0;
      w.dropped = step.expected - 1;
      w.progressAt = at;
      // The span's first word became whole only after its audio began: that burst is its audio,
      // if it began after the word's first letters arrived.
      w.audio =
        this.#burstAt !== null && this.#spanBurst(this.#burstAt, began) && this.#burst.length <= 20;
      w.held = w.audio ? [...this.#burst] : [];
      return { out: this.#afterMatch(at), joined: step.spoken === 2 };
    }
    this.#next(w, began);
    if (w.phase === "ending") {
      return { out: t.filler ? NOTHING : this.#fail(at), joined: false };
    }
    const step = stepMatch(w.expected, w.pos, t, next);
    if (step.kind === "insert") {
      w.added += 1;
      return { out: w.added > slack ? this.#mismatch(at) : NOTHING, joined: false };
    }
    if (step.kind === "mismatch")
      return { out: this.#mismatch(at, t, start, next, began), joined: false };
    w.dropped += step.expected - 1;
    if (w.dropped > slack) return { out: this.#mismatch(at), joined: false };
    w.pos += step.expected;
    w.words += 1;
    w.progressAt = at;
    return { out: this.#afterMatch(at), joined: step.spoken === 2 };
  }

  #ownFiller(): void {
    if (this.#leadFillerAt !== null)
      this.#ownWordAt = Math.max(this.#ownWordAt, this.#leadFillerAt);
    this.#leadFillerAt = null;
  }

  /** Whether a burst that began at `burstAt` can be the audio of span text that began at `began`. */
  #spanBurst(burstAt: number, began: number): boolean {
    return burstAt >= began - TEXT_LATE_MS && burstAt - this.#ownWordAt >= OWN_AUDIO_MS;
  }

  #afterMatch(at: number): GuardOut {
    const w = this.#window!;
    for (const line of w.lines)
      if (line.matchedAt === null && w.pos >= line.end) line.matchedAt = at;
    if (w.phase === "confirming" && w.words >= w.confirm) w.phase = "speaking";
    // Filler left at the end of the line may go unsaid.
    let end = w.pos;
    while (end < w.expected.length && w.expected[end]!.filler) end += 1;
    if (end >= w.expected.length && w.phase === "speaking") {
      w.pos = w.expected.length;
      for (const line of w.lines) line.matchedAt ??= at;
      w.phase = "ending";
      w.completeAt = at;
    }
    return NOTHING;
  }

  /**
   * A word that does not fit. Before any audio played the span may still start later (the
   * model's own words began like the line); after that, the rest is dropped.
   */
  #mismatch(
    at: number,
    t?: GuardToken,
    start?: boolean,
    next?: GuardToken,
    began?: number,
  ): GuardOut {
    const w = this.#window!;
    if (w.phase === "confirming") {
      w.phase = "seeking";
      w.pos = 0;
      w.words = 0;
      w.audio = false;
      w.held = [];
      if (t !== undefined && start === true) return this.#token(t, true, next, at, began).out;
      return NOTHING;
    }
    return this.#fail(at);
  }

  /** Lines whose words all matched and whose audio went quiet after: GPT-Live said them. */
  #settleMatched(at: number): GuardOut {
    const w = this.#window;
    if (w === null) return NOTHING;
    const flushed = this.time(at + HOLD_MS);
    const verdicts: GuardVerdict[] = [];
    while (w.lines.length > 0 && w.lines[0]!.matchedAt !== null && w.held.length === 0) {
      const line = w.lines.shift()!;
      verdicts.push({ line: line.line, spoken: true });
    }
    return merge([flushed, { play: [], verdicts }]);
  }

  #done(at: number): GuardOut {
    const w = this.#window!;
    // The rest of the held audio is the end of the line: it plays now.
    const play = w.held.filter((chunk, i, all) => all.slice(i).some((c) => c.voiced));
    this.#window = null;
    return {
      play,
      verdicts: w.lines.map((line) => ({ line: line.line, spoken: true })),
    };
  }

  /**
   * The span ends without its quiet. A leading line whose words all matched was said: with
   * `keep`, its audio still held (up to the first word after it, less `TEXT_LATE_MS`) plays and
   * it gets `true`; with `drop` (a stop, the end of the session, a span too long), nothing more
   * plays and it gets `true` only if all of its audio already played. Every other line: `false`.
   */
  #fail(at: number, mode: "keep" | "drop" = "keep"): GuardOut {
    const w = this.#window;
    if (w === null) return NOTHING;
    this.#window = null;
    let said = 0;
    while (said < w.lines.length && w.lines[said]!.matchedAt !== null) said += 1;
    const last = said > 0 ? w.lines[said - 1]! : null;
    const cut = last === null ? -Infinity : (last.nextAt ?? at) - TEXT_LATE_MS;
    const tail = w.held.filter((chunk) => chunk.at < cut);
    const keep = mode === "keep" && w.audio;
    // A line counts as said only if its audio was heard, all of it.
    const heard = w.audio && (w.playedMs > 0 || (keep && tail.length > 0));
    if (!heard || (!keep && tail.length > 0)) said = 0;
    return {
      play: keep ? tail : [],
      verdicts: w.lines.map((line, i) => ({ line: line.line, spoken: i < said })),
    };
  }
}

// The reply window (shipped) ----------------------------------------------------------------

/**
 * The reply window closes after this long with no voiced reply audio. Far longer than a pause
 * between the sentences of one reply, so a pause never cuts the line's tail; a reply that ends
 * settles this long after its last sound.
 */
export const WINDOW_GAP_MS = 1_500;
/**
 * The output transcript runs ahead of its audio (100 to 400 ms on the real model, December 18,
 * 2026). Once the next sentence's text came, audio stays the sentence before it this long, or
 * until a new burst begins.
 */
export const TEXT_LEAD_MS = 400;

/**
 * Words that carry no fact of a line: a sentence that shares only these with a line does not say
 * it ("I'll check the pod status" does not say "I opened the logs of the pod").
 */
const PLAIN = new Set(
  [
    ...FILLER,
    ..."i you we they it its is are was were be been am to of in on for at with by from as will would can could do did does this these those my your our me us has have had there here what which who or but if into up out about ok okay yes yeah sure got right let point".split(
      " ",
    ),
  ].flatMap((word) => lineTokens(word).map((t) => t.w)),
);

const isNumber = (t: GuardToken) => /^\p{N}+$/u.test(t.w);

/**
 * Words of a step still to come ("I'll check", "let me", "going to"): the model's own plan, never
 * a result Persi released, unless the line says it too.
 */
const INTENT = new Set(["will", "shall", "let", "going", "gonna"]);

interface ReplyLine {
  readonly line: number;
  /** When it went up. */
  readonly at: number;
  /** Its words that carry a fact (`PLAIN` words left out). */
  readonly facts: ReadonlySet<string>;
  readonly numbers: ReadonlySet<string>;
  readonly negations: ReadonlySet<string>;
  readonly intents: ReadonlySet<string>;
  /**
   * Sentences that say it and whose voiced audio played. It was said (in GPT-Live's words or
   * Persi's) while one of them still says it: a sentence that then adds a number or a "not" no
   * longer does, and this Mac speaks the line.
   */
  readonly heardBy: Set<Sentence>;
}

const heard = (line: ReplyLine) => [...line.heardBy].some((s) => s.status === "line");

interface OpenWindow {
  readonly lines: ReplyLine[];
  /** Reply audio from a burst begun after a line went up, before any sentence of its text came. */
  pre: GuardChunk[];
  /** The last voiced chunk it played; null before one. */
  voicedAt: number | null;
  /** Audio forwarded so far, against `budgetMs`. */
  playedMs: number;
  /** Twice the time its lines take to say: past it the model is not saying them any more. */
  budgetMs: number;
  /** The budget ran out: nothing more plays until another line joins. */
  spent: boolean;
}

/** One sentence of the output transcript and its audio. */
interface Sentence {
  text: string;
  /** When its first text came: it may say only a line that went up before. */
  readonly startedAt: number;
  /**
   * `open` until it says a line (`line`: its audio plays) or ends without one, began before every
   * open line went up, or adds a number or a negation no line has (`own`: its audio is dropped).
   */
  status: "open" | "line" | "own";
  /** The one line it says, once it says one. */
  readonly lines: Set<number>;
  /** Its audio while `open`. */
  held: GuardChunk[];
}

const sayMsOf = (text: string) => 1_000 + 80 * text.length;

/** Audio held past what the window may still play could never play: it is not kept. */
const fits = (w: OpenWindow, held: ReadonlyArray<GuardChunk>, chunk: GuardChunk) =>
  held.reduce((ms, c) => ms + c.ms, chunk.ms) <= w.budgetMs - w.playedMs;

/**
 * The shipped gate: a released line opens a window; reply audio plays only inside it, as it
 * comes, sentence by sentence (owner decision, December 18, 2026: GPT-Live may reword a line).
 * Rules:
 *
 * - No window, no audio: the model never speaks before Persi released a line.
 * - The output transcript is cut into sentences. A sentence says a line that went up before it
 *   began when it shares at least two of the line's fact words (`PLAIN` words do not count; one
 *   for a line with only one), in any order and wording; it says one line at most, one not yet
 *   said first. Its audio is held until then, and plays as it comes after.
 * - A sentence that ends without saying a line is the model's own ("Starting Vite now." after a
 *   line about the install): its audio is dropped. So is a sentence that began before every open
 *   line went up (an answer of its own still running then, across any pause), and one with a
 *   number, a negation or a step still to come (`INTENT`: "I'll", "let me") no open line has.
 *   One that adds such a word after it began to play stops there. A claim added inside a
 *   sentence that does say the line still plays.
 * - Audio belongs to the sentence whose text came last, except for `TEXT_LEAD_MS` after the next
 *   sentence's text came (unless a new burst begins first). Audio before any text of the reply
 *   counts only from a burst begun after the line went up.
 * - A line counts as said only once voiced audio of a sentence that says it played, and only
 *   while that sentence was not stopped. Nothing more plays once twice the lines' speaking time
 *   has played.
 * - A line released while the window is open joins it, with its own `GUARD_START_MS` to be said.
 *   The window ends `WINDOW_GAP_MS` after the last voiced chunk it played once every line was
 *   said or waited its time: audio that does not play never holds a verdict back. Each line said gets `spoken: true`; each other line gets `false`, and this
 *   Mac speaks it. A talk press, a new utterance or the end of the session ends it the same way.
 */
export class ReplyWindowGuard implements ReplyGate {
  #window: OpenWindow | null = null;
  /** The model's last voiced chunk, played or not; null before any. */
  #voicedAt: number | null = null;
  /** The sentence whose text came last; null before any, or after a talk press. */
  #sentence: Sentence | null = null;
  /** Its text ends a sentence ("." and the like): the next words begin another. */
  #endPending = false;
  #textAt = -Infinity;
  /** The sentence before `#sentence`, which keeps the audio until `#prevUntil`. */
  #prev: Sentence | null = null;
  #prevUntil = -Infinity;

  get pending(): number {
    return this.#window?.lines.length ?? 0;
  }

  get dueAt(): number | null {
    const w = this.#window;
    if (w === null) return null;
    return this.#endsAt(w) + 1;
  }

  say(line: number, text: string, at: number): GuardOut {
    const settled = this.time(at);
    // A sentence already under way as the window opens is the model's own, however it goes on.
    if (this.#window === null)
      for (const s of [this.#sentence, this.#prev]) if (s !== null) this.#own(s);
    const tokens = lineTokens(text);
    const entry: ReplyLine = {
      line,
      at,
      facts: new Set(tokens.filter((t) => !t.filler && !PLAIN.has(t.w)).map((t) => t.w)),
      numbers: new Set(tokens.filter(isNumber).map((t) => t.w)),
      negations: new Set(tokens.filter((t) => NEGATION.has(t.w)).map((t) => t.w)),
      intents: new Set(tokens.filter((t) => INTENT.has(t.w)).map((t) => t.w)),
      heardBy: new Set(),
    };
    const w = this.#window;
    if (w !== null) {
      w.lines.push(entry);
      w.budgetMs += sayMsOf(text) * 2;
      w.spent = false;
      return settled;
    }
    this.#window = {
      lines: [entry],
      pre: [],
      voicedAt: null,
      playedMs: 0,
      budgetMs: sayMsOf(text) * 2,
      spent: false,
    };
    return settled;
  }

  transcript(delta: string, at: number): GuardOut {
    const outs: GuardOut[] = [this.time(at)];
    const gap = at - this.#textAt;
    this.#textAt = at;
    let current = this.#sentence;
    const words = /\S/.test(delta);
    if (current !== null && words) {
      const ended =
        (this.#endPending && (/\s$/.test(current.text) || /^[\s\p{Lu}"'(]/u.test(delta))) ||
        gap >= SENTENCE_GAP_MS;
      if (ended) {
        outs.push(this.#judge(current, true));
        this.#prev = current;
        this.#prevUntil = at + TEXT_LEAD_MS;
        current = null;
      } else if (this.#window !== null) {
        // Audio held for a next sentence was this one going on.
        this.#window.pre = [];
      }
    }
    if (current === null) {
      if (!words) return merge(outs);
      current = { text: "", startedAt: at, status: "open", lines: new Set(), held: [] };
      const w = this.#window;
      if (w === null) this.#own(current);
      else {
        current.held = w.pre;
        w.pre = [];
      }
      this.#sentence = current;
    }
    current.text += delta;
    this.#endPending = /[.!?]["')\]]*\s*$/.test(current.text);
    outs.push(this.#judge(current, false));
    return merge(outs);
  }

  audio(chunk: GuardChunk): GuardOut {
    const at = chunk.at;
    const previous = this.#voicedAt;
    if (chunk.voiced) this.#voicedAt = at;
    const settled = this.time(at);
    const w = this.#window;
    if (w === null) return settled;
    const burstStarts = chunk.voiced && (previous === null || at - previous >= BURST_QUIET_MS);
    // Quiet long after the last sound is not sent: a longer pause is shortened, never cut.
    if (!chunk.voiced && (previous === null || at - previous > BURST_QUIET_MS)) return settled;
    if (burstStarts || at >= this.#prevUntil) this.#prev = null;
    const s = this.#prev ?? this.#sentence;
    const between =
      s === null ||
      (this.#prev === null &&
        this.#endPending &&
        s.status === "own" &&
        at - this.#textAt >= TEXT_LEAD_MS);
    if (between) {
      // No text of the reply yet: only a burst begun after the line went up, or after a sentence
      // of the model's own ended, may be its audio.
      if ((burstStarts || w.pre.length > 0) && fits(w, w.pre, chunk)) w.pre.push(chunk);
      return settled;
    }
    if (s.status === "own") return settled;
    if (s.status === "open") {
      if (fits(w, s.held, chunk)) s.held.push(chunk);
      return settled;
    }
    return merge([settled, this.#play(w, s, [chunk])]);
  }

  time(at: number): GuardOut {
    const w = this.#window;
    if (w === null || at <= this.#endsAt(w)) return NOTHING;
    return this.#end();
  }

  interrupt(_at: number): GuardOut {
    // The person spoke: whatever the model says next is a new answer.
    this.#sentence = null;
    this.#prev = null;
    this.#endPending = false;
    return this.#end();
  }

  close(_at: number): GuardOut {
    return this.#end();
  }

  #own(s: Sentence): void {
    s.status = "own";
    s.held = [];
  }

  /** Decides what `s` is from its words so far; `whole` once it ended. */
  #judge(s: Sentence, whole: boolean): GuardOut {
    const w = this.#window;
    if (s.status === "own") return NOTHING;
    if (w === null) {
      this.#own(s);
      return NOTHING;
    }
    // A word still coming is judged once it is whole.
    const text = whole || !/[\p{L}\p{N}]$/u.test(s.text) ? s.text : s.text.replace(/\S+$/, "");
    const tokens = lineTokens(text);
    // Only a line that went up before the sentence began can be what it says.
    const lines = w.lines.filter((line) => line.at <= s.startedAt);
    // A number still coming that no line's number begins with is not the line's already.
    const coming = text === s.text ? "" : (s.text.match(/(\p{N}+)$/u)?.[1] ?? "");
    const adds =
      lines.length === 0 ||
      (coming !== "" &&
        !lines.some((line) => [...line.numbers].some((n) => n.startsWith(coming)))) ||
      tokens.some(
        (t) =>
          (isNumber(t) && !lines.some((line) => line.numbers.has(t.w))) ||
          (NEGATION.has(t.w) && !lines.some((line) => line.negations.has(t.w))) ||
          (INTENT.has(t.w) && !lines.some((line) => line.intents.has(t.w))),
      );
    if (adds) {
      this.#own(s);
      return NOTHING;
    }
    if (s.lines.size === 0) {
      // It says one line: one not yet said first, then the one it shares most with.
      const words = new Set(tokens.map((t) => t.w));
      let best: { line: ReplyLine; score: number } | null = null;
      for (const line of lines) {
        let shared = 0;
        for (const fact of line.facts) if (words.has(fact)) shared += 1;
        if (line.facts.size === 0 || shared < Math.min(2, line.facts.size)) continue;
        const score = (heard(line) ? 0 : 1_000) + shared;
        if (best === null || score > best.score) best = { line, score };
      }
      if (best !== null) s.lines.add(best.line.line);
    }
    if (s.status === "open" && s.lines.size > 0) {
      s.status = "line";
      const held = s.held;
      s.held = [];
      return this.#play(w, s, held);
    }
    if (s.status === "open" && whole) this.#own(s);
    return NOTHING;
  }

  #play(w: OpenWindow, s: Sentence, chunks: ReadonlyArray<GuardChunk>): GuardOut {
    const play: GuardChunk[] = [];
    for (const chunk of chunks) {
      if (w.spent) break;
      if (w.playedMs + chunk.ms > w.budgetMs) {
        w.spent = true;
        break;
      }
      w.playedMs += chunk.ms;
      play.push(chunk);
      if (!chunk.voiced) continue;
      // Only audio that played says the line, and only it keeps the window open.
      w.voicedAt = Math.max(w.voicedAt ?? -Infinity, chunk.at);
      for (const line of w.lines) if (s.lines.has(line.line)) line.heardBy.add(s);
    }
    return play.length === 0 ? NOTHING : { play, verdicts: [] };
  }

  /** The window ends after this: its reply went quiet, and no line still has time to be said. */
  #endsAt(w: OpenWindow): number {
    let due = w.voicedAt === null ? -Infinity : w.voicedAt + WINDOW_GAP_MS;
    for (const line of w.lines) if (!heard(line)) due = Math.max(due, line.at + GUARD_START_MS);
    return due;
  }

  #end(): GuardOut {
    const w = this.#window;
    if (w === null) return NOTHING;
    this.#window = null;
    // Audio still held was never shown to say a line: it is dropped.
    for (const s of [this.#sentence, this.#prev])
      if (s !== null && s.status === "open") this.#own(s);
    return {
      play: [],
      verdicts: w.lines.map((line) => ({ line: line.line, spoken: heard(line) })),
    };
  }
}

const merge = (outs: ReadonlyArray<GuardOut>): GuardOut => {
  const play: GuardChunk[] = [];
  const verdicts: GuardVerdict[] = [];
  for (const out of outs) {
    play.push(...out.play);
    verdicts.push(...out.verdicts);
  }
  return { play, verdicts };
};
