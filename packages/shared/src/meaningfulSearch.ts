// @effect-diagnostics globalDate:off -- Spoken time windows are wall-clock days in the user's zone; callers on the web and phone pass a plain Date.
/**
 * Meaning-aware matching for spoken and typed finder queries.
 *
 * A query such as "the thread where we fixed the iPhone notifications last
 * week" becomes the terms ["fix", "iphone", "notification"] plus a time
 * window. Terms match words by prefix, through a light English stemmer and a
 * small synonym table, so "notifications", "notify" and "alerts" all count.
 *
 * The server's thread search, the desktop finders and the iPhone finders use
 * the same rules (the iPhone keeps a Swift mirror of these tables).
 */

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const MAX_TERMS = 8;

/** Words that describe the request rather than its subject. */
export const MEANINGFUL_SEARCH_STOP_WORDS: ReadonlySet<string> = new Set([
  "a",
  "about",
  "after",
  "again",
  "all",
  "also",
  "am",
  "an",
  "and",
  "any",
  "are",
  "around",
  "as",
  "at",
  "be",
  "been",
  "before",
  "being",
  "but",
  "by",
  "can",
  "chat",
  "chats",
  "could",
  "conversation",
  "conversations",
  "did",
  "discuss",
  "discussed",
  "discussing",
  "discussion",
  "do",
  "does",
  "doing",
  "done",
  "for",
  "from",
  "get",
  "go",
  "got",
  "had",
  "has",
  "have",
  "he",
  "her",
  "here",
  "him",
  "his",
  "how",
  "i",
  "if",
  "in",
  "into",
  "is",
  "it",
  "its",
  "just",
  "like",
  "look",
  "looking",
  "me",
  "mentioned",
  "my",
  "of",
  "on",
  "one",
  "ones",
  "open",
  "or",
  "our",
  "out",
  "please",
  "project",
  "projects",
  "remember",
  "she",
  "show",
  "so",
  "some",
  "something",
  "stuff",
  "talk",
  "talked",
  "talking",
  "that",
  "the",
  "their",
  "them",
  "then",
  "there",
  "these",
  "they",
  "thing",
  "things",
  "this",
  "thread",
  "threads",
  "those",
  "to",
  "up",
  "us",
  "was",
  "we",
  "were",
  "what",
  "when",
  "where",
  "which",
  "while",
  "who",
  "why",
  "with",
  "work",
  "worked",
  "working",
  "would",
  "you",
  "your",
  "find",
  "session",
  "sessions",
  "said",
  "asked",
  "ask",
  "tell",
  "told",
  "want",
  "wanted",
  "need",
  "needed",
  "let",
  "lets",
  "let's",
  "we're",
  "we've",
  "i'm",
  "i've",
  "it's",
  "that's",
  "there's",
  "where's",
  "what's",
  "um",
  "uh",
  "okay",
  "ok",
  "hey",
]);

/**
 * Synonym groups. Each entry is a word root matched as a word prefix; roots
 * shorter than three characters, and the few in WHOLE_WORD_ROOTS, must match a
 * whole word.
 */
export const MEANINGFUL_SEARCH_SYNONYM_GROUPS: ReadonlyArray<ReadonlyArray<string>> = [
  ["fix", "bug", "repair", "resolv", "patch", "broke", "issue"],
  ["notif", "alert", "toast", "popup", "banner"],
  ["iphone", "ios", "mobile", "phone"],
  ["error", "crash", "fail", "exception"],
  ["deploy", "release", "ship", "rollout", "publish"],
  ["test", "vitest", "e2e"],
  ["docs", "documentation", "readme"],
  ["login", "signin", "auth", "credential", "password"],
  ["search", "lookup", "quer", "finder"],
  ["voice", "speech", "dictat", "microphone", "mic", "transcri"],
  ["slow", "perf", "latency", "lag", "speed"],
  ["delet", "remov"],
  ["updat", "upgrad", "bump"],
  ["database", "db", "sqlite", "sql", "postgres"],
  ["payment", "billing", "invoice", "stripe", "subscription"],
  ["video", "reel", "clip"],
  ["build", "compil"],
  ["merg", "pr", "pull"],
  ["screenshot", "capture"],
  ["mac", "macos", "desktop"],
];

/** Roots matched only as whole words (an optional plural "s" allowed). */
const WHOLE_WORD_ROOTS: ReadonlySet<string> = new Set([
  "mac",
  "mic",
  "clip",
  "pull",
  "lag",
  "ship",
]);

export interface SearchTimeWindow {
  readonly fromMs: number;
  readonly toMs: number;
}

export interface SearchTimeWindowOptions {
  /** Minutes behind UTC, as Date#getTimezoneOffset reports. Defaults to the runtime's. */
  readonly timeZoneOffsetMinutes?: number;
}

const NUMBER_WORDS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  couple: 2,
  "a couple of": 2,
  "a couple": 2,
  few: 3,
  "a few": 3,
  several: 4,
};
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

const AMOUNT = String.raw`(\d{1,3}|a couple of|a couple|a few|couple|few|several|an?|one|two|three|four|five|six|seven|eight|nine|ten)`;
const UNIT = String.raw`(hours?|days?|weeks?|months?|years?)`;

type TimeRule = {
  readonly pattern: RegExp;
  readonly window: (match: RegExpExecArray, clock: LocalClock) => SearchTimeWindow;
};

/** Wall-clock arithmetic in the user's zone, expressed as UTC fields. */
class LocalClock {
  readonly nowMs: number;
  readonly offsetMs: number;
  readonly local: Date;
  constructor(nowMs: number, offsetMinutes: number) {
    this.nowMs = nowMs;
    this.offsetMs = offsetMinutes * 60_000;
    this.local = new Date(nowMs - this.offsetMs);
  }
  /** Epoch ms of local midnight `days` days from today. */
  dayStart(days = 0): number {
    const day = Date.UTC(
      this.local.getUTCFullYear(),
      this.local.getUTCMonth(),
      this.local.getUTCDate() + days,
    );
    return day + this.offsetMs;
  }
  /** Epoch ms of local midnight on Monday of this week, shifted by `weeks`. */
  weekStart(weeks = 0): number {
    const sinceMonday = (this.local.getUTCDay() + 6) % 7;
    return this.dayStart(-sinceMonday + weeks * 7);
  }
  monthStart(year: number, month: number): number {
    return Date.UTC(year, month, 1) + this.offsetMs;
  }
  get year(): number {
    return this.local.getUTCFullYear();
  }
  get month(): number {
    return this.local.getUTCMonth();
  }
  get weekday(): number {
    return this.local.getUTCDay();
  }
}

function amountValue(raw: string): number {
  const numeric = Number.parseInt(raw, 10);
  if (Number.isFinite(numeric)) return numeric;
  return NUMBER_WORDS[raw] ?? 1;
}

function unitMs(unit: string): number {
  if (unit.startsWith("hour")) return HOUR_MS;
  if (unit.startsWith("day")) return DAY_MS;
  if (unit.startsWith("week")) return 7 * DAY_MS;
  if (unit.startsWith("month")) return 30 * DAY_MS;
  return 365 * DAY_MS;
}

const range = (fromMs: number, toMs: number): SearchTimeWindow => ({ fromMs, toMs });

// Order matters: the first rule that matches wins.
const TIME_RULES: ReadonlyArray<TimeRule> = [
  {
    pattern: new RegExp(String.raw`\b${AMOUNT}\s+${UNIT}\s+ago\b`),
    window: (match, clock) => {
      const span = amountValue(match[1]!) * unitMs(match[2]!);
      const center = clock.nowMs - span;
      const slack = Math.max(match[2]!.startsWith("hour") ? HOUR_MS : DAY_MS, span * 0.25);
      return range(center - slack, Math.min(clock.nowMs, center + slack));
    },
  },
  {
    pattern: new RegExp(
      String.raw`\b(?:in the |over the |during the )?(?:last|past)\s+${AMOUNT}\s+${UNIT}\b`,
    ),
    window: (match, clock) =>
      range(clock.nowMs - amountValue(match[1]!) * unitMs(match[2]!) - HOUR_MS, clock.nowMs),
  },
  {
    pattern: /\b(?:earlier today|this morning|this afternoon|this evening|tonight|today)\b/,
    window: (_match, clock) => range(clock.dayStart() - 3 * HOUR_MS, clock.nowMs),
  },
  {
    pattern: /\blast night\b/,
    window: (_match, clock) =>
      range(clock.dayStart() - 8 * HOUR_MS, clock.dayStart() + 6 * HOUR_MS),
  },
  {
    pattern: /\b(?:the day before yesterday)\b/,
    window: (_match, clock) =>
      range(clock.dayStart(-2) - 3 * HOUR_MS, clock.dayStart(-1) + 3 * HOUR_MS),
  },
  {
    pattern: /\byesterday\b/,
    window: (_match, clock) =>
      range(clock.dayStart(-1) - 3 * HOUR_MS, clock.dayStart() + 3 * HOUR_MS),
  },
  {
    pattern: /\b(?:the )?other day\b/,
    window: (_match, clock) => range(clock.dayStart(-6), clock.dayStart() + 3 * HOUR_MS),
  },
  {
    pattern: /\b(?:recently|lately|(?:in )?the past (?:few|couple of) days)\b/,
    window: (_match, clock) => range(clock.nowMs - 7 * DAY_MS, clock.nowMs),
  },
  {
    pattern: /\b(?:earlier )?this week\b/,
    window: (_match, clock) => range(clock.weekStart() - 3 * HOUR_MS, clock.nowMs),
  },
  {
    pattern: /\b(?:last|previous|past) week\b/,
    window: (match, clock) =>
      match[0].startsWith("past")
        ? range(clock.nowMs - 8 * DAY_MS, clock.nowMs)
        : range(clock.weekStart(-1) - DAY_MS, clock.weekStart() + DAY_MS),
  },
  {
    pattern: /\bthis month\b/,
    window: (_match, clock) =>
      range(clock.monthStart(clock.year, clock.month) - DAY_MS, clock.nowMs),
  },
  {
    pattern: /\b(?:last|previous|past) month\b/,
    window: (match, clock) =>
      match[0].startsWith("past")
        ? range(clock.nowMs - 31 * DAY_MS, clock.nowMs)
        : range(
            clock.monthStart(clock.year, clock.month - 1) - 2 * DAY_MS,
            clock.monthStart(clock.year, clock.month) + 2 * DAY_MS,
          ),
  },
  {
    pattern: /\bthis year\b/,
    window: (_match, clock) => range(clock.monthStart(clock.year, 0), clock.nowMs),
  },
  {
    pattern: /\b(?:last|previous|past) year\b/,
    window: (_match, clock) =>
      range(clock.monthStart(clock.year - 1, 0), clock.monthStart(clock.year, 0)),
  },
  {
    pattern: new RegExp(String.raw`\b(?:(last|on|this|past)\s+)?(${WEEKDAYS.join("|")})\b`),
    window: (match, clock) => {
      const target = WEEKDAYS.indexOf(match[2]!);
      let daysBack = (clock.weekday - target + 7) % 7;
      if (daysBack === 0 && match[1] === "last") daysBack = 7;
      return range(
        clock.dayStart(-daysBack) - 3 * HOUR_MS,
        Math.min(clock.nowMs, clock.dayStart(-daysBack + 1) + 3 * HOUR_MS),
      );
    },
  },
  {
    // Month names need a lead word: "may" and "march" are also verbs.
    pattern: new RegExp(
      String.raw`\b(in|during|from|last|this|back in|since)\s+(${MONTHS.join("|")})\b`,
    ),
    window: (match, clock) => {
      const target = MONTHS.indexOf(match[2]!);
      let year = clock.year;
      if (target > clock.month || (target === clock.month && match[1] === "last")) year -= 1;
      const from = clock.monthStart(year, target);
      if (match[1] === "since") return range(from - DAY_MS, clock.nowMs);
      return range(
        from - DAY_MS,
        Math.min(clock.nowMs, clock.monthStart(year, target + 1) + DAY_MS),
      );
    },
  },
];

function foldQuery(query: string): string {
  return query.normalize("NFKC").toLowerCase().replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim();
}

function defaultOffset(nowMs: number): number {
  return new Date(nowMs).getTimezoneOffset();
}

/**
 * The time window a query names ("last week", "yesterday", "3 days ago",
 * "on Monday", "in November"), widened by a little slack, or null.
 */
export function searchTimeWindow(
  query: string,
  now: Date,
  options: SearchTimeWindowOptions = {},
): SearchTimeWindow | null {
  const text = foldQuery(query);
  const nowMs = now.getTime();
  const clock = new LocalClock(nowMs, options.timeZoneOffsetMinutes ?? defaultOffset(nowMs));
  for (const rule of TIME_RULES) {
    const match = rule.pattern.exec(text);
    if (match) return rule.window(match, clock);
  }
  return null;
}

function stripTimePhrases(text: string): string {
  let result = text;
  for (const rule of TIME_RULES) {
    result = result.replace(new RegExp(rule.pattern.source, "g"), " ");
  }
  return result.replace(/\bago\b/g, " ");
}

/**
 * Light English stemmer for plural, -ing, -ed, -ies and -y endings. A
 * consonant + "y" ending is dropped so "query", "queries" and "querying" all
 * become "quer", a prefix of every form in message text.
 */
export function stemSearchWord(word: string): string {
  if (word.length <= 3 || /\d/.test(word)) return word;
  return dropFinalY(stripSuffix(word));
}

function stripSuffix(word: string): string {
  if (/(?:ies|ied)$/.test(word) && word.length > 5) return word.slice(0, -3);
  if (word.endsWith("ing") && word.length >= 6) return trimDoubled(word.slice(0, -3));
  if (word.endsWith("ed") && word.length >= 5) return trimDoubled(word.slice(0, -2));
  if (/(?:xes|ches|shes|sses)$/.test(word)) return word.slice(0, -2);
  if (word.endsWith("s") && !/(?:ss|us|is|os)$/.test(word)) return word.slice(0, -1);
  return word;
}

function dropFinalY(stem: string): string {
  return stem.length > 4 && /[^aeiouy]y$/.test(stem) ? stem.slice(0, -1) : stem;
}

function trimDoubled(stem: string): string {
  // "stopped" -> "stopp" -> "stop"; keep "ll" and "ss" ("installed", "passed").
  return /([^aeioulsz])\1$/.test(stem) ? stem.slice(0, -1) : stem;
}

function splitWords(text: string): string[] {
  return text.split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 0);
}

/**
 * The meaningful terms of a query: lowercased and stemmed, without filler
 * words or time phrases, at most eight. Words under three characters are kept
 * only when they are digits or a known short root (ios, db, pr). A query of
 * filler words alone ("the one where we") has no terms; the exact phrase
 * search and plain name matching still cover a typed "thread".
 */
export function meaningfulSearchTerms(query: string): string[] {
  const folded = foldQuery(query);
  const words = splitWords(stripTimePhrases(folded.replace(/'/g, "")));
  const keep = (word: string) => word.length >= 3 || /^\d+$/.test(word) || SHORT_ROOTS.has(word);
  const candidates = words.filter((word) => keep(word) && !MEANINGFUL_SEARCH_STOP_WORDS.has(word));
  const terms: string[] = [];
  for (const word of candidates) {
    const term = stemSearchWord(word);
    if (!terms.includes(term)) terms.push(term);
    if (terms.length === MAX_TERMS) break;
  }
  return terms;
}

const SHORT_ROOTS: ReadonlySet<string> = new Set(
  MEANINGFUL_SEARCH_SYNONYM_GROUPS.flat().filter((root) => root.length < 3),
);

/**
 * Every root a term may match: the term itself plus the roots of each synonym
 * group the term belongs to.
 */
export function searchTermVariants(term: string): string[] {
  const variants = [term];
  for (const group of MEANINGFUL_SEARCH_SYNONYM_GROUPS) {
    const member = group.some((root) =>
      root.length < 3 ? term === root : term === root || term.startsWith(root),
    );
    if (!member) continue;
    for (const root of group) if (!variants.includes(root)) variants.push(root);
  }
  return variants;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const matcherCache = new Map<string, RegExp>();

/** A word-prefix matcher for one term and its synonyms. */
export function searchTermPattern(term: string): RegExp {
  const cached = matcherCache.get(term);
  if (cached) return cached;
  const alternatives = searchTermVariants(term).map((variant) =>
    variant.length < 3 || (variant !== term && WHOLE_WORD_ROOTS.has(variant))
      ? `${escapeRegExp(variant)}s?(?![\\p{L}\\p{N}])`
      : escapeRegExp(variant),
  );
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])(?:${alternatives.join("|")})`, "iu");
  if (matcherCache.size > 512) matcherCache.clear();
  matcherCache.set(term, pattern);
  return pattern;
}

/** Indexes of the terms found in text as word prefixes (stems and synonyms included). */
export function matchedSearchTermIndexes(text: string, terms: readonly string[]): number[] {
  const indexes: number[] = [];
  terms.forEach((term, index) => {
    if (searchTermPattern(term).test(text)) indexes.push(index);
  });
  return indexes;
}

/** How many of the terms appear in text; 0 means no match. */
export function matchesSearchTerms(text: string, terms: readonly string[]): number {
  return matchedSearchTermIndexes(text, terms).length;
}

/** Character offset of the first word matching any term, or -1. */
export function firstSearchTermOffset(text: string, terms: readonly string[]): number {
  let first = -1;
  for (const term of terms) {
    const match = searchTermPattern(term).exec(text);
    if (match && (first === -1 || match.index < first)) first = match.index;
  }
  return first;
}

/**
 * The fewest terms a thread or name must match: all of one or two terms,
 * otherwise half (a spoken sentence rarely repeats every word it uses).
 */
export function minimumSearchTermMatches(termCount: number): number {
  return termCount <= 2 ? termCount : Math.ceil(termCount / 2);
}

/**
 * Names (thread titles, project names) ranked by meaning, best first. An item
 * qualifies when its name contains the plain query or enough terms; ties keep
 * the input order. Time words are ignored here: names carry no dates.
 */
export function rankNamesByMeaning<T>(
  items: readonly T[],
  getName: (item: T) => string,
  query: string,
): T[] {
  const folded = foldQuery(query);
  if (!folded) return [...items];
  const terms = meaningfulSearchTerms(query);
  const needed = minimumSearchTermMatches(terms.length);
  const scored: Array<{ item: T; score: number; index: number }> = [];
  items.forEach((item, index) => {
    const name = foldQuery(getName(item));
    const exact = name.includes(folded);
    const hits = terms.length > 0 ? matchesSearchTerms(name, terms) : 0;
    if (!exact && (terms.length === 0 || hits < needed)) return;
    const score = (exact ? 1000 : 0) + hits * 10 - Math.min(9, name.length / 16);
    scored.push({ item, score, index });
  });
  scored.sort((left, right) => right.score - left.score || left.index - right.index);
  return scored.map((entry) => entry.item);
}
