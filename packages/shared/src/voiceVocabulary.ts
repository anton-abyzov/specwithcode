export type VocabularyTerm = {
  readonly phrase: string;
  /** Written instead of `phrase` when the transcript contains it. */
  readonly replacement?: string;
  /** Offered to the recognizer but never rewritten. Built-in terms only; never stored. */
  readonly hintOnly?: true;
};

export const VOCABULARY_MAX_TERMS = 2_000;
const TERM_MAX_LENGTH = 80;
const REPLACEMENT_SEPARATOR = /\s*=>\s*/;

const SECRET_PATTERNS: readonly RegExp[] = [
  /\b(?:sk|pk|rk)[-_](?:[a-z]{2,8}[-_])*[A-Za-z0-9_-]{12,}/,
  /\b(?:gh[oprsu]_|github_pat_|glpat-|xox[abprs]-|ya29\.)[A-Za-z0-9_.-]{8,}/,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
  /\bAIza[0-9A-Za-z_-]{20,}/,
  /\beyJ[A-Za-z0-9_-]{8,}/,
  /-----BEGIN /,
  /\b(?:password|passwd|passphrase|secret|api[ _-]?key|token|bearer)\b\s*[:=]/i,
  /[^\s@]+@[^\s@]+\.[^\s@]+/,
  /\b[a-z][a-z0-9+.-]*:\/\/\S+/i,
  /\b[0-9a-fA-F]{16,}\b/,
  // Phone, card and account numbers.
  /(?<![\p{L}\p{N}-])(?:\+?\(?\d[\s().-]{0,2}){9,}/u,
];

function characterClass(character: string): number {
  if (/\d/.test(character)) return 0;
  return character === character.toLowerCase() ? 1 : 2;
}

/**
 * Generated strings flip between digits and cases more than every other character
 * (about 0.6 of the time for base62); names like iPhone15ProMax flip less, and are
 * shorter than a key.
 */
function looksRandom(word: string): boolean {
  if (word.length < 12 || !/^[A-Za-z0-9+/=]+$/.test(word)) return false;
  const hasDigit = /\d/.test(word);
  const hasBothCases = /[a-z]/.test(word) && /[A-Z]/.test(word);
  if (word.length >= 24 && hasDigit && hasBothCases) return true;
  if (!hasDigit && !hasBothCases) return false;
  let changes = 0;
  for (let index = 1; index < word.length; index += 1) {
    if (characterClass(word[index]!) !== characterClass(word[index - 1]!)) changes += 1;
  }
  return changes / word.length >= 0.55;
}

export function looksSecret(text: string): boolean {
  if (SECRET_PATTERNS.some((pattern) => pattern.test(text))) return true;
  if (text.split(/[\s_-]+/).some(looksRandom)) return true;
  // A long token cut into short pieces by its separators is still one token.
  return text
    .split(/\s+/)
    .some(
      (word) =>
        word.length >= 24 &&
        /^[\w-]+$/.test(word) &&
        /\d/.test(word) &&
        /[a-z]/.test(word) &&
        /[A-Z]/.test(word),
    );
}

function validTerm(text: string): boolean {
  return (
    text.length > 0 &&
    text.length <= TERM_MAX_LENGTH &&
    !/[\r\n\t]/.test(text) &&
    /[\p{L}\p{N}]/u.test(text)
  );
}

export type ParsedVocabulary = {
  readonly terms: readonly VocabularyTerm[];
  /** Lines refused because they look like a secret or are too long. Never echoed. */
  readonly refused: number;
};

/** One term per line, or `heard => written`. A line starting with # is a comment. */
export function parseVocabulary(text: string): ParsedVocabulary {
  const terms: VocabularyTerm[] = [];
  const seen = new Set<string>();
  let refused = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const [phrase = "", replacement, ...rest] = line.split(REPLACEMENT_SEPARATOR);
    const ok =
      rest.length === 0 &&
      validTerm(phrase) &&
      (replacement === undefined || validTerm(replacement)) &&
      !looksSecret(line);
    if (!ok) {
      refused += 1;
      continue;
    }
    const key = phrase.toLocaleLowerCase();
    if (seen.has(key) || terms.length >= VOCABULARY_MAX_TERMS) continue;
    seen.add(key);
    terms.push(replacement === undefined ? { phrase } : { phrase, replacement });
  }
  return { terms, refused };
}

export function formatVocabulary(terms: readonly VocabularyTerm[]): string {
  return terms
    .map((term) => (term.replacement ? `${term.phrase} => ${term.replacement}` : term.phrase))
    .join("\n");
}

/** Reads the stored file; anything unreadable is treated as no vocabulary. */
export function decodeStoredVocabulary(json: string): readonly VocabularyTerm[] {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return [];
  }
  const stored = (value as { terms?: unknown } | null)?.terms;
  if (!Array.isArray(stored)) return [];
  const lines = stored.flatMap((entry) => {
    const term = entry as { phrase?: unknown; replacement?: unknown } | null;
    if (typeof term?.phrase !== "string") return [];
    return [
      typeof term.replacement === "string" && term.replacement
        ? `${term.phrase} => ${term.replacement}`
        : term.phrase,
    ];
  });
  // Stored files can be edited by hand, so they pass the same filter as the editor.
  return parseVocabulary(lines.join("\n")).terms;
}

export function encodeStoredVocabulary(
  terms: readonly VocabularyTerm[],
  watchLive = false,
): string {
  return `${JSON.stringify({ version: 1, terms, watchLive }, null, 2)}\n`;
}

/** Consent is local to this voice host. Older and damaged files opt out. */
export function watchLiveEnabled(json: string): boolean {
  try {
    const stored = JSON.parse(json);
    return stored?.version === 1 && stored.watchLive === true && Array.isArray(stored.terms);
  } catch {
    return false;
  }
}
