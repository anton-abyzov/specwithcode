/**
 * How risky a change under review is, from its changed files, and how many
 * review rounds an agent may start on its own for each tier. Most work ships
 * in one or two rounds; later rounds pay off on auth, security, fleet sync
 * and migrations, and almost never on documentation.
 *
 * @module reviewRisk
 */

export type ReviewRiskTier = "docs" | "standard" | "high";

export interface ReviewRoundCap {
  /** Rounds that start with no condition. */
  readonly soft: number;
  /** Rounds an agent may start at all; the next one is the owner's call. */
  readonly hard: number;
}

/** Automatic rounds per tier. Between `soft` and `hard` a round needs a reason (reviewRounds.ts). */
export const REVIEW_ROUND_CAPS: Record<ReviewRiskTier, ReviewRoundCap> = {
  docs: { soft: 1, hard: 2 },
  standard: { soft: 2, hard: 3 },
  high: { soft: 4, hard: 4 },
};

export const REVIEW_RISK_LABELS: Record<ReviewRiskTier, string> = {
  docs: "documentation and copy",
  standard: "a standard change",
  high: "high-risk work (auth, security, fleet sync or migrations)",
};

const DOC_EXTENSIONS =
  /\.(md|mdx|markdown|txt|rst|adoc|png|jpe?g|gif|webp|svg|avif|mp4|webm|mov|pdf)$/iu;
const DOC_NAMES = /(^|\/)(readme|changelog|license|notice|contributing|authors)(\.[a-z0-9]+)?$/iu;
const DOC_FOLDERS = /(^|\/)(docs?|\.specweave)\//iu;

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
