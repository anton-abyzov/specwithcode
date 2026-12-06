/**
 * How risky a change under review is, from its changed files, and how many
 * review rounds a branch gets for each tier. Most work ships in one or two
 * rounds; later rounds pay off on auth, security, fleet sync and migrations,
 * and almost never on documentation. Every round below the ceiling starts
 * with no person involved; the ceiling only stops a loop (reviewRounds.ts).
 *
 * @module reviewRisk
 */

export type ReviewRiskTier = "docs" | "standard" | "high";

export interface ReviewRoundCap {
  /** Rounds such a change usually needs. Guidance in briefs; nothing is refused at it. */
  readonly usual: number;
  /** Rounds after which the branch's review stops by itself: a loop guard, never a question for a person. */
  readonly ceiling: number;
}

/** Rounds per tier. Every round below `ceiling` starts automatically (reviewRounds.ts). */
export const REVIEW_ROUND_CAPS: Record<ReviewRiskTier, ReviewRoundCap> = {
  docs: { usual: 1, ceiling: 4 },
  standard: { usual: 2, ceiling: 6 },
  high: { usual: 4, ceiling: 8 },
};

export const REVIEW_RISK_LABELS: Record<ReviewRiskTier, string> = {
  docs: "documentation and copy",
  standard: "a standard change",
  high: "high-risk work (auth, security, fleet sync or migrations)",
};

const DOC_EXTENSIONS =
  /\.(md|mdx|markdown|txt|rst|adoc|png|jpe?g|gif|webp|svg|avif|mp4|webm|mov|pdf)$/iu;
/** A `.txt` that is a dependency or build list, not prose. */
const MANIFEST_TXT = /(^|\/)(requirements[^/]*|constraints[^/]*|cmakelists)\.txt$/iu;
/** A project's standing documents, with no extension or a prose one. */
const DOC_NAMES =
  /(^|\/)(readme|changelog|license|notice|contributing|authors)(\.(md|mdx|markdown|txt|rst|adoc))?$/iu;
const DOC_FOLDERS = /(^|\/)(docs?|\.specweave)\//iu;
/** Code and scripts: never documentation, wherever they are kept. */
const CODE_EXTENSIONS =
  /\.(m?[jt]sx?|c[jt]s|py|rb|go|rs|swift|kt|kts|java|c|cc|cpp|h|hpp|cs|php|sh|bash|zsh|ps1|sql|lua|pl|vue|svelte)$/iu;

/**
 * Path words of code where a missed defect is costly. A word must be a whole
 * path segment or a camel-case or dashed part of one ("fleetSync", "auth-token").
 */
const HIGH_RISK_WORDS = [
  "auth",
  "authz",
  "authn",
  "authorization",
  "authentication",
  "oauth",
  "dpop",
  "security",
  "secret",
  "secrets",
  "credential",
  "credentials",
  "crypto",
  "encryption",
  "keychain",
  "token",
  "tokens",
  "password",
  "permission",
  "permissions",
  "grant",
  "grants",
  "pairing",
  "fleet",
  "sync",
  "migration",
  "migrations",
  "migrate",
];
const HIGH_RISK = new Set(HIGH_RISK_WORDS);

/** A path's words: segments split at dots, dashes, underscores and camel-case humps, lower-cased. */
function pathWords(path: string): ReadonlyArray<string> {
  return path
    .replace(/([a-z0-9])([A-Z])/gu, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/u)
    .filter((word) => word.length > 0);
}

/** Whether a changed file is documentation, copy or increment bookkeeping. */
export function isDocsPath(path: string): boolean {
  const file = path.replace(/\\/gu, "/");
  if (CODE_EXTENSIONS.test(file) || MANIFEST_TXT.test(file)) return false;
  return DOC_EXTENSIONS.test(file) || DOC_NAMES.test(file) || DOC_FOLDERS.test(file);
}

/** Whether a changed file is code of a high-risk area. Documentation about one is not. */
export function isHighRiskPath(path: string): boolean {
  if (isDocsPath(path)) return false;
  return pathWords(path).some((word) => HIGH_RISK.has(word));
}

/**
 * The tier of a change from its changed files. No files (the change could not
 * be read) is a standard change: never the short docs cap by accident.
 */
export function reviewRiskTier(paths: ReadonlyArray<string>): ReviewRiskTier {
  const files = paths.map((path) => path.trim()).filter((path) => path.length > 0);
  if (files.length === 0) return "standard";
  if (files.some(isHighRiskPath)) return "high";
  return files.every(isDocsPath) ? "docs" : "standard";
}
