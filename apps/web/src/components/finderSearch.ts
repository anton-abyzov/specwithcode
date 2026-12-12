/**
 * Meaning search for the desktop finders (sidebar thread search, project
 * scope menu, command palette). A typed or spoken query is ranked the same
 * way: exact matches keep their place, then names that carry the query's
 * meaningful words, then the threads whose messages the server matched, in
 * the order the server returned them. A time clue ("last week") moves the
 * results inside its window ahead of the ones outside it; nothing is hidden
 * because of it. Only items the caller already lists are ranked, so a finder
 * never shows a thread or project it would not show for a typed query.
 */
import {
  matchesSearchTerms,
  meaningfulSearchTerms,
  minimumSearchTermMatches,
  searchTimeWindow,
} from "@specweave-studio/shared/meaningfulSearch";

export interface FinderTimeWindow {
  readonly fromMs: number;
  readonly toMs: number;
}

/** What a finder needs from the server's ordered thread search matches. */
export interface FinderContentMatch {
  readonly environmentId: string;
  readonly threadId: string;
  readonly projectId: string;
  readonly messageCreatedAt: string | null;
}

export interface FinderThread {
  readonly environmentId: string;
  readonly id: string;
  readonly title: string;
  readonly createdAt?: string | undefined;
  readonly updatedAt?: string | undefined;
  readonly latestUserMessageAt?: string | null | undefined;
}

export interface FinderQuery {
  readonly terms: ReadonlyArray<string>;
  readonly window: FinderTimeWindow | null;
}

export function parseFinderQuery(query: string, now: Date): FinderQuery {
  const trimmed = query.trim();
  if (trimmed.length === 0) return { terms: [], window: null };
  return { terms: meaningfulSearchTerms(trimmed), window: searchTimeWindow(trimmed, now) };
}

export function finderThreadKey(environmentId: string, threadId: string): string {
  return `${environmentId}\u0000${threadId}`;
}

function parseMs(value: string | null | undefined): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

/** A thread was active in the window when its life (created to last update) overlaps it. */
export function threadActiveInWindow(thread: FinderThread, window: FinderTimeWindow): boolean {
  const created = parseMs(thread.createdAt);
  const latest = Math.max(
    parseMs(thread.updatedAt) ?? Number.NEGATIVE_INFINITY,
    parseMs(thread.latestUserMessageAt) ?? Number.NEGATIVE_INFINITY,
    created ?? Number.NEGATIVE_INFINITY,
  );
  if (created === null || !Number.isFinite(latest)) return false;
  return created <= window.toMs && latest >= window.fromMs;
}

function messageInWindow(match: FinderContentMatch, window: FinderTimeWindow): boolean {
  const at = parseMs(match.messageCreatedAt);
  return at !== null && at >= window.fromMs && at <= window.toMs;
}

/** Stable: the in-window entries keep their order, then the rest keep theirs. */
function windowFirst<T>(items: ReadonlyArray<T>, inWindow: (item: T) => boolean): T[] {
  const inside: T[] = [];
  const outside: T[] = [];
  for (const item of items) (inWindow(item) ? inside : outside).push(item);
  return [...inside, ...outside];
}

/**
 * Threads the query reaches by meaning, best first, leaving out `exclude`
 * (the exact matches the caller already lists first). Title matches by
 * meaningful words come before server content matches, which keep the
 * server's order. A query made only of a time clue lists the threads active
 * in that window.
 */
export function rankThreadsByMeaning<T extends FinderThread>(input: {
  readonly threads: ReadonlyArray<T>;
  readonly query: string;
  /** Defaults to the current time; tests pass a frozen one. */
  readonly now?: Date;
  readonly contentMatches?: ReadonlyArray<FinderContentMatch>;
  readonly exclude?: ReadonlySet<string>;
}): T[] {
  const { terms, window } = parseFinderQuery(input.query, input.now ?? new Date());
  const exclude = input.exclude ?? new Set<string>();
  const byKey = new Map<string, T>();
  for (const thread of input.threads)
    byKey.set(finderThreadKey(thread.environmentId, thread.id), thread);

  type Candidate = { readonly thread: T; readonly inWindow: boolean };
  const seen = new Set<string>(exclude);
  const titleCandidates: Array<Candidate & { readonly score: number; readonly index: number }> = [];
  if (terms.length > 0) {
    // Same bar as the server and iPhone: all of one or two words, else half.
    const needed = minimumSearchTermMatches(terms.length);
    input.threads.forEach((thread, index) => {
      const key = finderThreadKey(thread.environmentId, thread.id);
      if (seen.has(key)) return;
      const score = matchesSearchTerms(thread.title, terms);
      if (score < needed) return;
      titleCandidates.push({
        thread,
        score,
        index,
        inWindow: window !== null && threadActiveInWindow(thread, window),
      });
    });
    titleCandidates.sort((left, right) => right.score - left.score || left.index - right.index);
  } else if (window !== null) {
    for (const thread of input.threads) {
      const key = finderThreadKey(thread.environmentId, thread.id);
      if (!seen.has(key) && threadActiveInWindow(thread, window)) {
        titleCandidates.push({ thread, score: 0, index: 0, inWindow: true });
      }
    }
  }
  for (const candidate of titleCandidates) {
    seen.add(finderThreadKey(candidate.thread.environmentId, candidate.thread.id));
  }

  const contentCandidates: Candidate[] = [];
  for (const match of input.contentMatches ?? []) {
    const key = finderThreadKey(match.environmentId, match.threadId);
    const thread = byKey.get(key);
    if (!thread || seen.has(key)) continue;
    seen.add(key);
    contentCandidates.push({
      thread,
      inWindow:
        window !== null && (messageInWindow(match, window) || threadActiveInWindow(thread, window)),
    });
  }

  const ordered: Candidate[] = [...titleCandidates, ...contentCandidates];
  return (window === null ? ordered : windowFirst(ordered, (candidate) => candidate.inWindow)).map(
    (candidate) => candidate.thread,
  );
}

/**
 * Projects the query reaches by meaning: names that carry its meaningful
 * words first (most words matched first), then projects whose threads the
 * server matched ("related work"), in the order of their first match.
 * `memberKeys` gives the `environmentId:projectId` keys a listed project
 * stands for, since one row can group the same project on several machines.
 */
export function rankProjectsByMeaning<P>(input: {
  readonly projects: ReadonlyArray<P>;
  readonly query: string;
  /** Defaults to the current time; tests pass a frozen one. */
  readonly now?: Date;
  readonly name: (project: P) => string;
  readonly memberKeys: (project: P) => ReadonlyArray<string>;
  readonly contentMatches?: ReadonlyArray<FinderContentMatch>;
  readonly exclude?: (project: P) => boolean;
  /**
   * Listed threads with their project, for a date-only query: a
   * project whose thread was active then is related work even before (or
   * without) a server answer.
   */
  readonly threads?: ReadonlyArray<FinderThread & { readonly projectId: string }>;
}): P[] {
  const { terms, window } = parseFinderQuery(input.query, input.now ?? new Date());
  const candidates = input.projects.filter((project) => !input.exclude?.(project));
  const named: Array<{ readonly project: P; readonly score: number; readonly index: number }> = [];
  if (terms.length > 0) {
    // The shared bar (all of one or two words, else half), capped by the
    // name's own length: "Football sim" cannot carry half of a long sentence,
    // so half of its own words is enough.
    const needed = minimumSearchTermMatches(terms.length);
    candidates.forEach((project, index) => {
      const name = input.name(project);
      const nameWords = Math.max(1, Math.ceil(meaningfulSearchTerms(name).length / 2));
      const score = matchesSearchTerms(name, terms);
      if (score > 0 && score >= Math.min(needed, nameWords)) named.push({ project, score, index });
    });
    named.sort((left, right) => right.score - left.score || left.index - right.index);
  }
  const result = named.map((entry) => entry.project);
  const listed = new Set<P>(result);

  const projectByKey = new Map<string, P>();
  for (const project of candidates) {
    for (const key of input.memberKeys(project)) projectByKey.set(key, project);
  }
  for (const match of input.contentMatches ?? []) {
    const project = projectByKey.get(projectMemberKey(match.environmentId, match.projectId));
    if (project === undefined || listed.has(project)) continue;
    listed.add(project);
    result.push(project);
  }
  if (window !== null && terms.length === 0) {
    for (const thread of input.threads ?? []) {
      if (!threadActiveInWindow(thread, window)) continue;
      const project = projectByKey.get(projectMemberKey(thread.environmentId, thread.projectId));
      if (project === undefined || listed.has(project)) continue;
      listed.add(project);
      result.push(project);
    }
  }
  return result;
}

export function projectMemberKey(environmentId: string, projectId: string): string {
  return `${environmentId}:${projectId}`;
}

/**
 * Command palette rank for meaning matches: below every word match (those
 * rank 0 and up), in the order given.
 */
export function meaningRank(index: number): number {
  return -1 - index / 1_000;
}

/** Marks the items the query reaches by meaning; items it does not reach are returned as they were. */
export function applyMeaningRanks<I extends { readonly value: string }>(
  items: ReadonlyArray<I>,
  rankedValues: ReadonlyArray<string>,
): I[] {
  if (rankedValues.length === 0) return [...items];
  const rankByValue = new Map(
    rankedValues.map((value, index) => [value, meaningRank(index)] as const),
  );
  return items.map((item) => {
    const rank = rankByValue.get(item.value);
    return rank === undefined ? item : { ...item, meaningRank: rank };
  });
}

/** Whether a name carries enough of the query's meaningful words (see rankThreadsByMeaning and rankProjectsByMeaning). */
function nameReachedByMeaning(
  name: string,
  terms: ReadonlyArray<string>,
  kind: "thread" | "project",
): boolean {
  if (terms.length === 0 || name.length === 0) return false;
  const needed = minimumSearchTermMatches(terms.length);
  const score = matchesSearchTerms(name, [...terms]);
  if (kind === "thread") return score >= needed;
  const nameWords = Math.max(1, Math.ceil(meaningfulSearchTerms(name).length / 2));
  return score > 0 && score >= Math.min(needed, nameWords);
}

/**
 * A finder over a flat list (threads or projects): items whose texts contain
 * the query, exactly as before. When nothing contains it (a spoken sentence,
 * a paraphrase), items whose name the query reaches by meaning, then items
 * the caller marks as content matches (`contentMatch`, e.g. server thread
 * search). Each part keeps the input order; nothing outside `items` is ever
 * listed. A one-word query only matches exactly, as these finders always did.
 */
export function filterByFinderQuery<T>(
  items: ReadonlyArray<T>,
  query: string,
  options: {
    /** Texts the exact (substring) match looks at, as the finder did before. */
    readonly texts: (item: T) => ReadonlyArray<string | null | undefined>;
    /** The name the meaning match reads; defaults to the first text. */
    readonly name?: (item: T) => string;
    readonly kind: "thread" | "project";
    readonly contentMatch?: (item: T) => boolean;
    /**
     * The item's activity times (ISO): created, last update, last message.
     * With them a date clue works: a date alone ("yesterday") lists the
     * items active then, and with other words in-window items come first.
     */
    readonly activity?: (item: T) => ReadonlyArray<string | null | undefined>;
    /** Defaults to the current time; tests pass a frozen one. */
    readonly now?: Date;
  },
): T[] {
  const needle = query.trim().toLocaleLowerCase();
  if (needle.length === 0) return [...items];
  // One typed word (a name, a folder) stays the exact search it always was;
  // meaning starts with phrases, which is what dictation produces.
  const terms = /\s/.test(needle) ? meaningfulSearchTerms(query.trim()) : [];
  const window = options.activity
    ? searchTimeWindow(query.trim(), options.now ?? new Date())
    : null;
  const inWindow = (item: T) =>
    window !== null &&
    options.activity !== undefined &&
    activeInWindow(options.activity(item), window);
  const nameOf = options.name ?? ((item: T) => options.texts(item)[0] ?? "");
  const exact: T[] = [];
  const named: T[] = [];
  const content: T[] = [];
  for (const item of items) {
    if (options.texts(item).some((text) => text?.toLocaleLowerCase().includes(needle))) {
      exact.push(item);
    } else if (
      nameReachedByMeaning(nameOf(item), terms, options.kind) ||
      // A date alone: the items active then.
      (terms.length === 0 && inWindow(item))
    ) {
      named.push(item);
    } else if (options.contentMatch?.(item)) {
      content.push(item);
    }
  }
  // A typed query that already finds something keeps its exact result.
  if (exact.length > 0) return exact;
  const reached = [...named, ...content];
  return window === null ? reached : windowFirst(reached, inWindow);
}

/** Activity times overlap the window: the span from the first to the last time touches it. */
function activeInWindow(
  times: ReadonlyArray<string | null | undefined>,
  window: FinderTimeWindow,
): boolean {
  const parsed = times.map(parseMs).filter((value): value is number => value !== null);
  if (parsed.length === 0) return false;
  return Math.min(...parsed) <= window.toMs && Math.max(...parsed) >= window.fromMs;
}

/**
 * The threads a filtering finder keeps for a query (titles containing it,
 * plus the threads `rankThreadsByMeaning` reaches), as `finderThreadKey`s.
 * For lists that keep their own grouping and sort, such as a project's
 * thread pane; null when the query is empty.
 */
export function finderThreadKeys<T extends FinderThread>(input: {
  readonly threads: ReadonlyArray<T>;
  readonly query: string;
  readonly now?: Date;
  readonly contentMatches?: ReadonlyArray<FinderContentMatch>;
}): ReadonlySet<string> | null {
  const needle = input.query.trim().toLocaleLowerCase();
  if (needle.length === 0) return null;
  const keys = new Set<string>();
  for (const thread of input.threads) {
    if (thread.title.toLocaleLowerCase().includes(needle)) {
      keys.add(finderThreadKey(thread.environmentId, thread.id));
    }
  }
  // As in filterByFinderQuery: one typed word, or a query that already finds
  // titles, stays an exact title search; a date alone ("yesterday") still
  // lists the threads active then.
  if (keys.size > 0) return keys;
  const isDate = searchTimeWindow(needle, input.now ?? new Date()) !== null;
  if (!/\s/.test(needle) && !isDate) return keys;
  for (const thread of rankThreadsByMeaning({ ...input, exclude: keys })) {
    keys.add(finderThreadKey(thread.environmentId, thread.id));
  }
  return keys;
}

/**
 * The query a finder sends to the server's message search, or "" to send
 * none. A message lookup costs about a second per 100,000 messages, so a
 * finder only asks when it can use the answer: at least two characters and
 * one meaningful word or a date (filler alone, "the thread where we", asks
 * nothing).
 * `phrasesOnly` is for finders that keep one typed word an exact title
 * search and so would drop the answer. `useThreadSearch` adds its own
 * 200 ms debounce on top, so typing and dictated phrases settle first.
 */
export function finderContentLookupQuery(
  query: string,
  options: { readonly phrasesOnly?: boolean; readonly now?: Date } = {},
): string {
  const trimmed = query.trim();
  if (trimmed.length < 2) return "";
  // A date alone ("yesterday", "last week") is a real question: the server
  // answers it with the messages in that window, even as one word.
  if (searchTimeWindow(trimmed, options.now ?? new Date()) !== null) return trimmed;
  if (options.phrasesOnly && !/\s/.test(trimmed)) return "";
  return meaningfulSearchTerms(trimmed).length > 0 ? trimmed : "";
}
