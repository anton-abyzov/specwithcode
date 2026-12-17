/**
 * Local timings for one request, all read from one caller-supplied monotonic clock (the desktop's
 * `performance.now()` or a fake in tests). Helper times are never mixed in: the desktop marks each
 * moment when it learns of it. A mark is read once; a clock that goes backwards is refused.
 *
 * | Mark         | Moment                                                     |
 * | ------------ | ---------------------------------------------------------- |
 * | audioEnd     | the speech ended, as the helper reported it (or a typed request) |
 * | final        | the final transcript arrived                               |
 * | firstTarget  | the first fly or ink target was sent                       |
 * | landed       | the companion landed                                       |
 * | posted       | the first action that really posted was sent to the helper |
 * | acknowledged | the helper answered that action                            |
 *
 * A refused, failed or simulated action marks neither `posted` nor `acknowledged`, and a final
 * without the helper's end-of-speech time leaves `audioEnd` unset rather than guessing it.
 * | changed      | the screen changed after it                                |
 *
 * A row holds the kind, the outcome and numbers only, never text, coordinates or transcripts.
 * Spans may be negative when guidance starts before speech ends; that is a real result.
 */

export const CLOCK_MARKS = [
  "audioEnd",
  "final",
  "firstTarget",
  "landed",
  "posted",
  "acknowledged",
  "changed",
] as const;
export type ClockMark = (typeof CLOCK_MARKS)[number];

export const CLOCK_SPANS = {
  /** End of speech to the final transcript. */
  recognise: ["audioEnd", "final"],
  /** Final transcript to the first target. */
  plan: ["final", "firstTarget"],
  fly: ["firstTarget", "landed"],
  post: ["landed", "posted"],
  ack: ["posted", "acknowledged"],
  app: ["acknowledged", "changed"],
  /** End of speech to first guidance (AC-12). */
  toGuidance: ["audioEnd", "firstTarget"],
  /** End of speech to the first posted action (AC-12). */
  toAction: ["audioEnd", "posted"],
  /** End of speech to the observed result. */
  toChange: ["audioEnd", "changed"],
} as const satisfies Record<string, readonly [ClockMark, ClockMark]>;
export type ClockSpan = keyof typeof CLOCK_SPANS;
export const CLOCK_SPAN_NAMES = Object.keys(CLOCK_SPANS) as ClockSpan[];

export const ACTION_KINDS = ["instant", "guide", "act"] as const;
export type ActionKind = (typeof ACTION_KINDS)[number];

/**
 * How the request ended (AC-05): `done`, `asked` (it ended on a question or a hand-off offer to the
 * person), `stopped`, `failed`, `unverified`, `budget` (out of turns, time or spend) or `refused`
 * by a rule. Only `done` is a success; a failed or unverified task never says done.
 */
export const ACTION_OUTCOMES = [
  "done",
  "simulated",
  "asked",
  "stopped",
  "failed",
  "unverified",
  "budget",
  "refused",
] as const;
export type ActionOutcome = (typeof ACTION_OUTCOMES)[number];

export interface ClockRow {
  readonly kind: ActionKind;
  /** Null while the request is still running. */
  readonly outcome: ActionOutcome | null;
  readonly spans: Readonly<Record<ClockSpan, number | null>>;
}

export interface ActionClocksOptions {
  /** Monotonic milliseconds. */
  readonly clock: () => number;
  readonly kind: ActionKind;
}

export class ActionClocks {
  readonly #marks: Partial<Record<ClockMark, number>> = {};
  readonly #clock: () => number;
  #last = Number.NEGATIVE_INFINITY;
  #outcome: ActionOutcome | null = null;
  readonly kind: ActionKind;

  constructor(options: ActionClocksOptions) {
    this.#clock = options.clock;
    this.kind = options.kind;
  }

  /** Records a mark from the clock once. False for a repeat or a clock that went backwards. */
  mark(name: ClockMark): boolean {
    return this.markAt(name, this.#clock());
  }

  /**
   * Records a moment the caller read from the same clock earlier: the send time of an action
   * known to have posted only once its answer came, or the end of speech the helper reported.
   */
  markAt(name: ClockMark, t: number): boolean {
    if (this.#marks[name] !== undefined) return false;
    // A frame can change between dispatch and acknowledgement. It is
    // discovered later, but retains its real time relative to speech.
    const earliest = name === "changed" ? (this.#marks.posted ?? this.#last) : this.#last;
    if (!Number.isFinite(t) || t < earliest) return false;
    this.#last = Math.max(this.#last, t);
    this.#marks[name] = t;
    return true;
  }

  has(name: ClockMark): boolean {
    return this.#marks[name] !== undefined;
  }

  /** Sets the outcome once. */
  finish(outcome: ActionOutcome): boolean {
    if (this.#outcome !== null) return false;
    this.#outcome = outcome;
    return true;
  }

  /** One span in whole milliseconds, or null when either mark is missing. */
  span(name: ClockSpan): number | null {
    const [from, to] = CLOCK_SPANS[name];
    const a = this.#marks[from];
    const b = this.#marks[to];
    if (a === undefined || b === undefined) return null;
    return name === "app" ? Math.max(0, Math.round(b - a)) : Math.round(b - a);
  }

  row(): ClockRow {
    const spans = Object.fromEntries(CLOCK_SPAN_NAMES.map((name) => [name, this.span(name)])) as {
      [K in ClockSpan]: number | null;
    };
    return { kind: this.kind, outcome: this.#outcome, spans };
  }
}

export interface SpanStats {
  readonly count: number;
  readonly p50: number;
  readonly p95: number;
}

export interface ClockSummary {
  readonly count: number;
  /** Rows whose outcome is not `done`, unfinished ones included. */
  readonly failures: number;
  readonly spans: Readonly<Record<ClockSpan, SpanStats | null>>;
}

function percentile(sorted: readonly number[], p: number): number {
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[Math.min(sorted.length, rank) - 1]!;
}

/** Counts, failures and nearest-rank p50 and p95 per span over the rows that have it. */
export function summarise(list: readonly (ClockRow | ActionClocks)[]): ClockSummary {
  const rows = list.map((item) => (item instanceof ActionClocks ? item.row() : item));
  const spans = Object.fromEntries(
    CLOCK_SPAN_NAMES.map((name) => {
      const values = rows
        .map((row) => row.spans[name])
        .filter((value): value is number => value !== null)
        .sort((a, b) => a - b);
      return [
        name,
        values.length === 0
          ? null
          : { count: values.length, p50: percentile(values, 50), p95: percentile(values, 95) },
      ];
    }),
  ) as Record<ClockSpan, SpanStats | null>;
  return {
    count: rows.length,
    failures: rows.filter((row) => row.outcome !== "done").length,
    spans,
  };
}
