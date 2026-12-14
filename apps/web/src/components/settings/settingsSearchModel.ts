import { normalizeSearchText } from "~/lib/utils";

/**
 * One search model for every settings surface: app Settings, Project settings
 * and the command palette. A section is the root of its rows, so a query that
 * names a section returns that section first with its rows grouped under it.
 */
export interface SearchableSettingsSection<Section extends string> {
  readonly section: Section;
  readonly label: string;
  readonly searchTerms?: ReadonlyArray<string>;
}

export interface SearchableSettingsRow {
  readonly id: string;
  readonly title: string;
  readonly searchTerms?: ReadonlyArray<string>;
  /** Exact intent phrases that should rank like a primary title match for this row. */
  readonly primaryTerms?: ReadonlyArray<string>;
  /** Sorts after every other match in its group. */
  readonly secondary?: boolean;
}

export type GroupedSettingsSearchResult<Section extends string, Row> =
  | {
      readonly kind: "section";
      readonly id: string;
      readonly section: Section;
      readonly label: string;
      /** The query names this section, not only some of its rows. */
      readonly matched: boolean;
    }
  | { readonly kind: "row"; readonly id: string; readonly section: Section; readonly row: Row };

export function settingsSectionResultId(section: string) {
  return `section:${section}`;
}

function rankTitle(
  title: string,
  query: string,
  tokens: readonly string[],
  phrase: boolean,
  primaryTerms?: ReadonlyArray<string>,
) {
  if (title === query) return 5;
  if (title.startsWith(query)) return 4;
  if (primaryTerms?.some((term) => term === query)) return 4;
  if (title.includes(query)) return 3;
  if (tokens.every((token) => title.includes(token))) return 2;
  return phrase ? 1 : 0;
}

const SETTINGS_SEARCH_SYNONYMS: ReadonlyMap<string, readonly string[]> = new Map([
  ["ssh", ["remote login", "machines", "file transfer", "sharing"]],
  ["scp", ["file transfer", "machines", "sharing"]],
  ["rsync", ["file transfer", "machines", "sharing"]],
  ["sftp", ["file transfer", "machines", "sharing"]],
  ["airdrop", ["file transfer", "machines", "sharing"]],
  ["remote", ["machines", "sharing", "connect"]],
  ["login", ["remote login", "sign in", "sharing"]],
  ["sharing", ["machines", "file transfer", "sharing"]],
  ["share", ["machines", "file transfer", "sharing"]],
  ["transfer", ["file transfer", "machines"]],
  ["drive", ["volume"]],
  ["volume", ["drive"]],
  ["transfers", ["file transfer", "machines"]],
  ["keybinding", ["keybindings"]],
  ["shortcut", ["keybindings"]],
  ["shortcuts", ["keybindings"]],
  ["hotkey", ["keybindings"]],
  ["theme", ["appearance"]],
]);

const FUZZY_MIN_TOKEN_LENGTH = 4;

/** True when `a` and `b` are within Damerau-Levenshtein edit distance 1. */
function isWithinEditDistanceOne(a: string, b: string): boolean {
  const lenA = a.length;
  const lenB = b.length;
  if (Math.abs(lenA - lenB) > 1) return false;
  if (a === b) return true;

  if (lenA === lenB) {
    let firstDiff = -1;
    for (let i = 0; i < lenA; i++) {
      if (a[i] !== b[i]) {
        if (firstDiff === -1) {
          firstDiff = i;
        } else {
          // Allow one adjacent transposition (e.g. "shairng" vs "sharing").
          if (
            i === firstDiff + 1 &&
            a[firstDiff] === b[i] &&
            a[i] === b[firstDiff] &&
            a.slice(i + 1) === b.slice(i + 1)
          ) {
            return true;
          }
          return false;
        }
      }
    }
    return firstDiff !== -1;
  }

  const shorter = lenA < lenB ? a : b;
  const longer = lenA < lenB ? b : a;
  let i = 0;
  let j = 0;
  let skipped = false;
  while (i < shorter.length && j < longer.length) {
    if (shorter[i] === longer[j]) {
      i++;
      j++;
    } else if (skipped) {
      return false;
    } else {
      skipped = true;
      j++;
    }
  }
  return true;
}

function tokenMatchesExact(token: string, fields: readonly string[]): boolean {
  return fields.some((field) => field.includes(token));
}

function tokenMatchesSynonym(token: string, fields: readonly string[]): boolean {
  const synonyms = SETTINGS_SEARCH_SYNONYMS.get(token);
  if (!synonyms) return false;
  return synonyms.some((synonym) => fields.some((field) => field.includes(synonym)));
}

function tokenMatchesFuzzy(token: string, fieldWords: readonly string[]): boolean {
  if (token.length < FUZZY_MIN_TOKEN_LENGTH) return false;
  return fieldWords.some((word) => {
    if (word.length < FUZZY_MIN_TOKEN_LENGTH) return false;
    return isWithinEditDistanceOne(token, word);
  });
}

function extractFieldWords(fields: readonly string[]): string[] {
  const words: string[] = [];
  for (const field of fields) {
    for (const word of field.split(" ")) {
      if (word.length > 0) words.push(word);
    }
  }
  return words;
}

/**
 * Tiered match score (lower tier is better):
 * - 0: every token matches directly
 * - 1: every token matches directly or via a curated synonym
 * - 2: every token matches directly, via synonym, or within edit distance 1 (len >= 4)
 * - 3: partial-token fallback when query has >= 2 tokens and >= 1 token (len >= 4) matches
 */
interface MatchEvaluation {
  readonly tier: 0 | 1 | 2 | 3;
  readonly matchedTokens: number;
  readonly exactTokens: number;
}

function evaluateFieldsMatch(
  tokens: readonly string[],
  fields: readonly string[],
  fieldWords: readonly string[],
): MatchEvaluation | null {
  let maxTier: 0 | 1 | 2 = 0;
  let matchedTokens = 0;
  let exactTokens = 0;
  let hasSynonymMatch = false;
  let hasFuzzyMatch = false;
  let hasStrongMatch = false;

  for (const token of tokens) {
    if (tokenMatchesExact(token, fields)) {
      matchedTokens++;
      exactTokens++;
      if (token.length >= FUZZY_MIN_TOKEN_LENGTH) hasStrongMatch = true;
      continue;
    }
    if (tokenMatchesSynonym(token, fields)) {
      matchedTokens++;
      hasSynonymMatch = true;
      if (maxTier < 1) maxTier = 1;
      if (token.length >= FUZZY_MIN_TOKEN_LENGTH) hasStrongMatch = true;
      continue;
    }
    if (tokenMatchesFuzzy(token, fieldWords)) {
      matchedTokens++;
      hasFuzzyMatch = true;
      if (maxTier < 2) maxTier = 2;
      hasStrongMatch = true;
    }
  }

  // Require full typo matches (tier 2) to match the item's own text directly rather than
  // combining synonym expansion and edit-distance guessing across unrelated words.
  if (matchedTokens === tokens.length && !(hasSynonymMatch && hasFuzzyMatch)) {
    return { tier: maxTier, matchedTokens, exactTokens };
  }
  if (tokens.length >= 2 && hasStrongMatch) {
    return { tier: 3, matchedTokens, exactTokens };
  }
  return null;
}

export function searchSettingsGrouped<Section extends string, Row extends SearchableSettingsRow>(
  query: string,
  sections: ReadonlyArray<SearchableSettingsSection<Section>>,
  rows: ReadonlyArray<Row>,
  sectionOf: (row: Row) => Section,
): GroupedSettingsSearchResult<Section, Row>[] {
  const normalizedQuery = normalizeSearchText(query);
  if (normalizedQuery.length === 0) return [];
  const tokens = normalizedQuery.split(" ");

  const sectionOrder = new Map(sections.map((entry, index) => [entry.section, index]));
  interface SectionMatch {
    readonly tier: 0 | 1 | 2 | 3;
    readonly rank: number;
    readonly matchedTokens: number;
    readonly exactTokens: number;
  }
  interface RowMatch {
    readonly row: Row;
    readonly tier: 0 | 1 | 2 | 3;
    readonly rank: number;
    readonly matchedTokens: number;
    readonly exactTokens: number;
    readonly index: number;
  }
  const groups = new Map<
    Section,
    {
      label: string;
      sectionMatch: SectionMatch | null;
      rows: RowMatch[];
    }
  >();

  let hasStrongFullMatch = false;

  for (const entry of sections) {
    const label = normalizeSearchText(entry.label);
    const fields = [label, ...(entry.searchTerms ?? []).map(normalizeSearchText)];
    const evaluation = evaluateFieldsMatch(tokens, fields, extractFieldWords(fields));
    if (evaluation && evaluation.tier < 2) hasStrongFullMatch = true;
    groups.set(entry.section, {
      label: entry.label,
      sectionMatch: evaluation
        ? {
            tier: evaluation.tier,
            matchedTokens: evaluation.matchedTokens,
            exactTokens: evaluation.exactTokens,
            rank: rankTitle(
              label,
              normalizedQuery,
              tokens,
              fields.some((f) => f.includes(normalizedQuery)),
            ),
          }
        : null,
      rows: [],
    });
  }

  rows.forEach((row, index) => {
    const group = groups.get(sectionOf(row));
    if (!group) return;
    const title = normalizeSearchText(row.title);
    const primaryTerms = row.primaryTerms?.map(normalizeSearchText);
    const fields = [
      title,
      normalizeSearchText(group.label),
      ...(primaryTerms ?? []),
      ...(row.searchTerms ?? []).map(normalizeSearchText),
    ];
    const evaluation = evaluateFieldsMatch(tokens, fields, extractFieldWords(fields));
    if (!evaluation) return;
    if (evaluation.tier < 2) hasStrongFullMatch = true;
    const phrase = fields.some((field) => field.includes(normalizedQuery));
    group.rows.push({
      row,
      index,
      tier: evaluation.tier,
      matchedTokens: evaluation.matchedTokens,
      exactTokens: evaluation.exactTokens,
      rank: rankTitle(title, normalizedQuery, tokens, phrase, primaryTerms),
    });
  });

  // Drop partial-token fallback matches (tier 3) only when a strong full-query match (tier 0-1) exists,
  // so a weak fuzzy guess (e.g. "word" -> "work") does not suppress direct-token fallback results.
  const keepTier = (tier: 0 | 1 | 2 | 3) => !hasStrongFullMatch || tier < 3;

  const compareMatchQuality = (
    left: {
      readonly tier: 0 | 1 | 2 | 3;
      readonly exactTokens: number;
      readonly matchedTokens: number;
      readonly rank: number;
    },
    right: {
      readonly tier: 0 | 1 | 2 | 3;
      readonly exactTokens: number;
      readonly matchedTokens: number;
      readonly rank: number;
    },
  ) =>
    left.tier - right.tier ||
    (left.tier === 3 ? right.exactTokens - left.exactTokens : 0) ||
    right.matchedTokens - left.matchedTokens ||
    right.rank - left.rank;

  const byRow = (left: RowMatch, right: RowMatch) =>
    Number(left.row.secondary ?? false) - Number(right.row.secondary ?? false) ||
    compareMatchQuality(left, right) ||
    left.index - right.index;

  const ordered = [...groups.entries()]
    .map(([section, group]) => ({
      section,
      label: group.label,
      sectionMatch:
        group.sectionMatch && keepTier(group.sectionMatch.tier) ? group.sectionMatch : null,
      rows: group.rows.filter((entry) => keepTier(entry.tier)).toSorted(byRow),
    }))
    .filter((group) => group.sectionMatch !== null || group.rows.length > 0)
    .toSorted((left, right) => {
      // Sections the query names lead, best tier and name match first.
      if (left.sectionMatch !== null || right.sectionMatch !== null) {
        if (left.sectionMatch === null) return 1;
        if (right.sectionMatch === null) return -1;
        return (
          compareMatchQuality(left.sectionMatch, right.sectionMatch) ||
          sectionOrder.get(left.section)! - sectionOrder.get(right.section)!
        );
      }
      const a = left.rows[0]!;
      const b = right.rows[0]!;
      return byRow(a, b);
    });

  return ordered.flatMap((group) => [
    {
      kind: "section" as const,
      id: settingsSectionResultId(group.section),
      section: group.section,
      label: group.label,
      matched: group.sectionMatch !== null,
    },
    ...group.rows.map(({ row }) => ({
      kind: "row" as const,
      id: row.id,
      section: group.section,
      row,
    })),
  ]);
}
