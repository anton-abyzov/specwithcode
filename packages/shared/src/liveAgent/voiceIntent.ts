/**
 * Decides when to start planning on partial speech and how to settle it with the final transcript.
 * Pure: the caller feeds partials, finals, ticks, mute and speaking changes with its own monotonic
 * clock and carries out the returned actions.
 *
 * - plan: a partial of at least `minWords` words, unchanged for `stableMs`, starts a speculative
 *   plan bound to `{utterance, revision}`. Phrases the instant grammar covers wait for the final.
 *   A speculative plan may only fly the companion and draw.
 * - drop: the plan bound to that revision is void (the words changed, a newer utterance started,
 *   the person muted, Persi started speaking, or the final came back empty). Drop its held lines.
 * - promote: the final reads the planned text, sign, digits and punctuation included (`planKey`);
 *   held lines may now be assessed as final.
 * - replace: the final differs; drop the plan and run the final text.
 * - run: a final with no plan.
 * - stop: a stop word as the whole final or as the first word of a partial. It is emitted once,
 *   at once, and latches: nothing more from that utterance runs.
 *
 * Every utterance at or below the retired high-water mark is closed, so a replayed, repeated or
 * late final never runs. Speech heard while muted, while Persi speaks or within the tail after it
 * retires its utterance.
 *
 * Revisions: the helper raises the revision on every changed partial, and a final's revision is at
 * least the last partial's. A plan is bound to `{utterance, revision}` and a revision is planned at
 * most once, so words that change without a new revision never revive an old plan's id. A final
 * older than the last partial closes the utterance without running it.
 */
import { matchInstant, namedControl } from "./instantCommands.ts";

export const VOICE_STABLE_MS = 350;
export const VOICE_MIN_WORDS = 3;
export const VOICE_SPEAKING_TAIL_MS = 600;
export const VOICE_STOP_PHRASES: readonly string[] = [
  "stop",
  "cancel",
  "no",
  "wait",
  "never mind",
  "nevermind",
  "hold on",
];

export type VoiceAction =
  | {
      readonly type: "plan";
      readonly utterance: number;
      readonly revision: number;
      readonly text: string;
      readonly speculative: true;
    }
  | { readonly type: "drop"; readonly utterance: number; readonly revision: number }
  /** `revision` is the plan's; the final read the same words. */
  | {
      readonly type: "promote";
      readonly utterance: number;
      readonly revision: number;
      readonly text: string;
    }
  | {
      readonly type: "replace";
      readonly utterance: number;
      /** The final's revision. */
      readonly revision: number;
      readonly planRevision: number;
      readonly text: string;
    }
  | {
      readonly type: "run";
      readonly utterance: number;
      readonly revision: number;
      readonly text: string;
    }
  | { readonly type: "stop"; readonly utterance: number };

export interface VoiceIntentOptions {
  readonly stableMs?: number;
  readonly minWords?: number;
  /** Speech within this long after Persi stops speaking is treated as echo. */
  readonly speakingTailMs?: number;
  /** Whether a phrase belongs to the instant grammar; those never plan on a partial. */
  readonly isInstant?: (text: string) => boolean;
}

/**
 * Lower case, spaces collapsed, punctuation removed unless it sits between two letters or digits:
 * "Find the weather." equals "find the weather", but "A-B" differs from "A B" and "1,000" from
 * "1000".
 */
export function normalizeUtterance(text: string): string {
  return text
    .toLowerCase()
    .replace(/(?<![\p{L}\p{N}])\p{P}+|\p{P}+(?![\p{L}\p{N}])/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The words as a plan reads them: spacing, the case of the first letter and one trailing full stop
 * or exclamation mark ignored, nothing else. Inner case, signs, a decimal point, commas, quotes, a
 * question mark and identifiers all count, so "Set the value to -1" never promotes a plan made for
 * "Set the value to 1", and "type ABC123" never promotes a plan made for "type abc123".
 */
export function planKey(text: string): string {
  const words = text
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\s*[.!]$/u, "")
    .trim();
  return words.charAt(0).toLowerCase() + words.slice(1);
}

/**
 * Whether the words stop the running task: `whole` when they are only stop words ("no", "stop
 * stop"), `first` when a stop word opens them ("wait, not that one"), otherwise null.
 */
export function stopPhrase(text: string): "whole" | "first" | null {
  const words = normalizeUtterance(text).split(" ").filter(Boolean);
  if (words.length === 0) return null;
  const at = (i: number): number => {
    for (const phrase of VOICE_STOP_PHRASES) {
      const parts = phrase.split(" ");
      if (parts.every((part, k) => words[i + k] === part)) return parts.length;
    }
    return 0;
  };
  const first = at(0);
  if (first === 0) return null;
  for (let i = first; i < words.length;) {
    const n = at(i);
    if (n === 0) return "first";
    i += n;
  }
  return "whole";
}

const LESSON_REPEAT = new Set([
  "repeat",
  "repeat that",
  "repeat the step",
  "repeat the last step",
  "repeat this step",
  "say that again",
  "say it again",
  "show me again",
  "show that again",
  "again",
  "one more time",
]);

const LESSON_BACK = new Set([
  "back",
  "go back",
  "step back",
  "go back a step",
  "go back one step",
  "back one step",
  "previous step",
  "the previous step",
  "show the previous step",
]);

/**
 * A Guide lesson command, matched as whole words only: `repeat` shows the current step again,
 * `back` the one before it. A longer request ("go back to the inbox") is not one.
 */
export function lessonCommand(text: string): "repeat" | "back" | null {
  const words = normalizeUtterance(text)
    .replace(/^please /, "")
    .replace(/ please$/, "");
  if (LESSON_REPEAT.has(words)) return "repeat";
  if (LESSON_BACK.has(words)) return "back";
  return null;
}

/** The instant grammar and the lesson commands never plan on a partial. */
const instantByDefault = (text: string): boolean =>
  lessonCommand(text) !== null ||
  namedControl(text) !== null ||
  // "Put Safari and Notes" may still become a local split. Wait for the complete phrase.
  /^(?:please\s+)?(?:(?:put|tile|snap|split|arrange|switch to|bring up)\s|move (?:the window|this|it)\b|maximize (?:this|the)\b|fill the screen\b)/i.test(
    text.trim(),
  ) ||
  // "Open a Google Chrome tab and open LinkedIn" may still become a local site visit: an opening
  // that so far names only a browser, a tab or courtesy words waits for the complete phrase.
  /^(?:(?:please|can|could|would|will|you|hey|ok|okay)\s+)*(?:open|go to|visit|launch)(?:\s+(?:a|the|new|google|chrome|safari|firefox|arc|brave|edge|microsoft|browser|tab|window|in|on|and|then|with|to|for|open|go|visit))*[\s.!?]*$/i.test(
    text.trim(),
  ) ||
  // A prior scroll is only needed at dispatch. Defer every possible repeat until the final.
  matchInstant(text, {
    pointer: { x: 0, y: 0 },
    frame: { width: 1, height: 1 },
    nowMs: 0,
    lastScroll: { dy: 1, atMs: 0 },
  }) !== null;

interface Utterance {
  readonly id: number;
  revision: number;
  text: string;
  normalized: string;
  /** `planKey` of the words: what a plan is bound to and compared with. */
  key: string;
  changedAt: number;
  plan: { readonly revision: number; readonly key: string } | null;
  /** The highest revision a plan was bound to; a new plan needs a higher one. */
  planned: number;
  stopped: boolean;
}

export class VoiceIntent {
  readonly #stableMs: number;
  readonly #minWords: number;
  readonly #tailMs: number;
  readonly #isInstant: (text: string) => boolean;
  #current: Utterance | null = null;
  #retired = 0;
  #latched = false;
  #muted = false;
  #speaking = false;
  #quietUntil = Number.NEGATIVE_INFINITY;

  constructor(options: VoiceIntentOptions = {}) {
    this.#stableMs = options.stableMs ?? VOICE_STABLE_MS;
    this.#minWords = options.minWords ?? VOICE_MIN_WORDS;
    this.#tailMs = options.speakingTailMs ?? VOICE_SPEAKING_TAIL_MS;
    // Overrides can add local commands but cannot make the fixed grammar speculative.
    this.#isInstant = options.isInstant
      ? (text) => instantByDefault(text) || options.isInstant!(text)
      : instantByDefault;
  }

  /** The open utterance, or null. */
  get utterance(): number | null {
    return this.#current?.id ?? null;
  }

  /** Every utterance at or below this is closed. */
  get retired(): number {
    return this.#retired;
  }

  /** A stop word was heard and no newer utterance has started. */
  get latched(): boolean {
    return this.#latched;
  }

  /** Whether the plan bound to `{utterance, revision}` is still live. Check before each effect. */
  isLive(utterance: number, revision: number): boolean {
    const u = this.#current;
    return !!u && u.id === utterance && !u.stopped && u.plan?.revision === revision;
  }

  #deaf(nowMs: number): boolean {
    return this.#muted || this.#speaking || nowMs < this.#quietUntil;
  }

  /** Closes the open utterance; its live plan is dropped. */
  #retire(): VoiceAction[] {
    const u = this.#current;
    if (!u) return [];
    this.#current = null;
    this.#retired = Math.max(this.#retired, u.id);
    return u.plan ? [{ type: "drop", utterance: u.id, revision: u.plan.revision }] : [];
  }

  /** The utterance this event belongs to, opening it if it is new; null when it is closed. */
  #open(utterance: number, revision: number, nowMs: number, out: VoiceAction[]): Utterance | null {
    if (!Number.isInteger(utterance) || utterance <= this.#retired) return null;
    const known = this.#current;
    if (known && utterance < known.id) return null;
    if (known && utterance === known.id) return known;
    out.push(...this.#retire());
    this.#latched = false;
    const next: Utterance = {
      id: utterance,
      revision,
      text: "",
      normalized: "",
      key: "",
      changedAt: nowMs,
      plan: null,
      planned: 0,
      stopped: false,
    };
    this.#current = next;
    return next;
  }

  #stop(u: Utterance): VoiceAction[] {
    const out: VoiceAction[] = u.plan
      ? [{ type: "drop", utterance: u.id, revision: u.plan.revision }]
      : [];
    u.plan = null;
    u.stopped = true;
    this.#latched = true;
    out.push({ type: "stop", utterance: u.id });
    return out;
  }

  onPartial(utterance: number, revision: number, text: string, nowMs: number): VoiceAction[] {
    if (this.#deaf(nowMs)) return this.#ignore(utterance);
    const out: VoiceAction[] = [];
    const u = this.#open(utterance, revision, nowMs, out);
    if (!u || u.stopped || revision < u.revision) return out;
    const normalized = normalizeUtterance(text);
    const key = planKey(text);
    if (stopPhrase(text) !== null) return [...out, ...this.#stop(u)];
    u.revision = revision;
    if (key !== u.key) {
      u.normalized = normalized;
      u.key = key;
      u.text = text.trim();
      u.changedAt = nowMs;
      if (u.plan && u.plan.key !== key) {
        out.push({ type: "drop", utterance: u.id, revision: u.plan.revision });
        u.plan = null;
      }
    }
    return [...out, ...this.#evaluate(nowMs)];
  }

  onTick(nowMs: number): VoiceAction[] {
    return this.#evaluate(nowMs);
  }

  #evaluate(nowMs: number): VoiceAction[] {
    const u = this.#current;
    if (!u || u.stopped || u.plan || this.#deaf(nowMs)) return [];
    if (nowMs - u.changedAt < this.#stableMs) return [];
    const words = u.normalized ? u.normalized.split(" ").length : 0;
    if (words < this.#minWords || this.#isInstant(u.text)) return [];
    if (u.revision <= u.planned) return [];
    u.plan = { revision: u.revision, key: u.key };
    u.planned = u.revision;
    return [
      { type: "plan", utterance: u.id, revision: u.revision, text: u.text, speculative: true },
    ];
  }

  onFinal(utterance: number, revision: number, text: string, nowMs: number): VoiceAction[] {
    if (this.#deaf(nowMs)) return this.#ignore(utterance);
    const out: VoiceAction[] = [];
    const u = this.#open(utterance, revision, nowMs, out);
    if (!u) return out;
    if (revision < u.revision) return [...out, ...this.#retire()];
    const plan = u.plan;
    const stopped = u.stopped;
    u.plan = null;
    this.#current = null;
    this.#retired = Math.max(this.#retired, u.id);
    if (stopped) return out;
    const normalized = normalizeUtterance(text);
    if (stopPhrase(text) !== null) {
      this.#latched = true;
      if (plan) out.push({ type: "drop", utterance: u.id, revision: plan.revision });
      out.push({ type: "stop", utterance: u.id });
      return out;
    }
    if (!plan)
      return normalized
        ? [...out, { type: "run", utterance: u.id, revision, text: text.trim() }]
        : out;
    if (!normalized) return [...out, { type: "drop", utterance: u.id, revision: plan.revision }];
    // Promotion compares the plan's exact words: a dropped sign or comma means a new plan.
    // Direct finals always re-read the current view and run the local grammar.
    // A normalized text match alone cannot authorize a speculative target.
    return !this.#isInstant(text) && planKey(text) === plan.key
      ? [...out, { type: "promote", utterance: u.id, revision: plan.revision, text: text.trim() }]
      : [
          ...out,
          {
            type: "replace",
            utterance: u.id,
            revision,
            planRevision: plan.revision,
            text: text.trim(),
          },
        ];
  }

  /** Speech while deaf retires its utterance, so its later final never runs either. */
  #ignore(utterance: number): VoiceAction[] {
    if (!Number.isInteger(utterance) || utterance <= this.#retired) return [];
    const out = this.#current && this.#current.id <= utterance ? this.#retire() : [];
    this.#retired = Math.max(this.#retired, utterance);
    return out;
  }

  /**
   * Closes the open utterance: its plan is dropped and its later partials and final never run.
   * Call it for a typed request before running the typed text, which has no utterance of its own.
   */
  retire(): VoiceAction[] {
    return this.#retire();
  }

  /** Mute stops listening without ending the session; the open utterance is dropped. */
  onMute(on: boolean): VoiceAction[] {
    this.#muted = on;
    return on ? this.#retire() : [];
  }

  /** Persi started or stopped speaking. Listening resumes `speakingTailMs` after it stops. */
  onSpeaking(on: boolean, nowMs: number): VoiceAction[] {
    if (on) {
      this.#speaking = true;
      return this.#retire();
    }
    if (this.#speaking) this.#quietUntil = nowMs + this.#tailMs;
    this.#speaking = false;
    return [];
  }
}
