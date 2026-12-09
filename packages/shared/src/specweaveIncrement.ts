/**
 * Ordering for SpecWeave increment folders (`0973-budget`, `10001-export`).
 * Folder numbers grow past 9999, so a plain string sort would put `10000-x`
 * before `9999-x`; these compare the leading number first.
 */

/** The number an increment folder starts with, or null when it starts with no digits. */
export function incrementNumber(name: string): number | null {
  const digits = /^\d+/.exec(name)?.[0];
  return digits === undefined ? null : Number(digits);
}

/** Oldest first: by leading number, then by name. Folders without a number sort first. */
export function compareIncrementFolders(left: string, right: string): number {
  const a = incrementNumber(left) ?? -1;
  const b = incrementNumber(right) ?? -1;
  if (a !== b) return a - b;
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Newest first: the reverse of {@link compareIncrementFolders}. */
export function compareIncrementFoldersNewestFirst(left: string, right: string): number {
  return compareIncrementFolders(right, left);
}

/** Explicit parking overrides progress inferred from task or thread activity. */
export function isParkedIncrementStatus(status: string): boolean {
  return /^(planned|backlog|paused)$/iu.test(status.trim());
}

/**
 * A pause that waits on fixes a review asked for, not a deliberate deferral:
 * `pauseKind: "fix-first"` in `metadata.json`, or a `pausedReason` that starts
 * with "Fix first" (how reviews and triage have written it so far).
 */
export function isFixFirstPause(pause: {
  readonly pauseKind?: string | null | undefined;
  readonly pausedReason?: string | null | undefined;
}): boolean {
  const kind = (pause.pauseKind ?? "")
    .trim()
    .toLowerCase()
    .replaceAll(/[_\s]+/gu, "-");
  if (kind !== "") return kind === "fix-first";
  return /^fix[\s_-]*first\b/iu.test((pause.pausedReason ?? "").trim());
}

/** The reason without its leading "Fix first:", for a line already labelled so. */
export function fixFirstReasonText(pausedReason: string): string {
  return pausedReason.trim().replace(/^fix[\s_-]*first\b\s*[:,.;-]?\s*/iu, "");
}

/**
 * Where an increment sits when it is off the sprint columns: `needsFix` for a
 * fix-first pause, `parked` for any other pause and for backlog. Null for
 * everything else, `planned` included: that is the queue of what is next.
 */
export type IncrementShelf = "parked" | "needsFix";
export function incrementShelf(
  status: string,
  pause: {
    readonly pauseKind?: string | null | undefined;
    readonly pausedReason?: string | null | undefined;
  } = {},
): IncrementShelf | null {
  const normalized = status.trim().toLowerCase();
  if (normalized === "backlog") return "parked";
  if (normalized !== "paused") return null;
  return isFixFirstPause(pause) ? "needsFix" : "parked";
}

/** High-level workstream kind for Board filtering. */
export const BOARD_CARD_KINDS = ["engineering", "marketing"] as const;
export type BoardCardKind = (typeof BOARD_CARD_KINDS)[number];

const EXPLICIT_ENGINEERING_KINDS: ReadonlySet<string> = new Set([
  "engineering",
  "feature",
  "fix",
  "release",
  "eng",
  "code",
  "infra",
  "infrastructure",
  "security",
  "platform",
  "backend",
  "frontend",
]);

const EXPLICIT_MARKETING_KINDS: ReadonlySet<string> = new Set([
  "marketing",
  "growth",
  "social",
  "content",
  "campaign",
  "outreach",
  "promo",
  "promotion",
  "posting",
  "social-post",
]);

const MARKETING_TAGS: ReadonlySet<string> = new Set([
  ...EXPLICIT_MARKETING_KINDS,
  "linkedin",
  "threads",
  "instagram",
  "youtube",
  "tiktok",
  "newsletter",
  "x",
  "postiz",
  "blotato",
]);

/**
 * Conservative whole-word/hyphen-token fallback for legacy increments without
 * explicit `kind` metadata. Intentionally excludes generic words like `launch`
 * or `post` so engineering slugs (`neon-to-hetzner-postgres-migration`,
 * `studio-first-launch-onboarding-polish`) never false-positive.
 */
const MARKETING_SLUG_OR_TITLE =
  /(?:^|[\s/_:-])(?:marketing|social|linkedin|instagram|tiktok|newsletter|outreach|promotion|promo|campaign|postiz|blotato|viral|x-promotion|demo-video|reels?|blog[ -](?:post|draft)|youtube[ -]short|content-calendar)(?=$|[\s/_:.,;!?-])/iu;

function normalizeKindToken(value: string | null | undefined): string {
  return (value ?? "")
    .trim()
    .toLowerCase()
    .replaceAll(/[_\s]+/gu, "-");
}

/**
 * Classify a Board card as `engineering` or `marketing`.
 * Explicit `kind` or `category` metadata always wins (including explicit
 * `engineering`), followed by marketing `type`/`tags`, then a conservative
 * slug/title fallback. Shared by server and client so legacy cards without
 * server-populated `kind` classify identically in All and filtered views.
 */
export function classifyBoardCardKind(input: {
  readonly kind?: string | null | undefined;
  readonly category?: string | null | undefined;
  readonly type?: string | null | undefined;
  readonly tags?: ReadonlyArray<string> | null | undefined;
  readonly incrementId?: string | null | undefined;
  readonly title?: string | null | undefined;
}): BoardCardKind {
  for (const raw of [input.kind, input.category]) {
    const token = normalizeKindToken(raw);
    if (token === "") continue;
    if (EXPLICIT_ENGINEERING_KINDS.has(token)) return "engineering";
    if (EXPLICIT_MARKETING_KINDS.has(token)) return "marketing";
  }
  const typeToken = normalizeKindToken(input.type);
  if (EXPLICIT_MARKETING_KINDS.has(typeToken)) return "marketing";
  for (const tag of input.tags ?? []) {
    if (MARKETING_TAGS.has(normalizeKindToken(tag))) return "marketing";
  }
  const text = `${input.incrementId ?? ""} ${input.title ?? ""}`;
  return MARKETING_SLUG_OR_TITLE.test(text) ? "marketing" : "engineering";
}

export const BOARD_WORK_KINDS = [
  "feature",
  "fix",
  "release",
  "marketing",
  "social-post",
  "owner-task",
] as const;
export type BoardWorkKind = (typeof BOARD_WORK_KINDS)[number];

export function boardWorkKind(input: Parameters<typeof classifyBoardCardKind>[0]): BoardWorkKind {
  const type = normalizeKindToken(input.type);
  let engineering = false;
  for (const raw of [input.kind, input.category]) {
    const token = normalizeKindToken(raw);
    const explicit = BOARD_WORK_KINDS.find((kind) => kind === token);
    if (explicit) return explicit;
    if (token === "social") return "social-post";
    if (EXPLICIT_ENGINEERING_KINDS.has(token)) {
      engineering = true;
      break;
    }
  }
  if (
    !engineering &&
    /\b(?:social post|instagram|linkedin|tiktok|reels?|youtube short)\b/i.test(input.title ?? "")
  )
    return "social-post";
  if (classifyBoardCardKind(input) === "marketing") return "marketing";
  if (["fix", "bug", "bugfix", "hotfix"].includes(type) || /^fix\b/i.test(input.title ?? ""))
    return "fix";
  if (type === "release" || /^release\b/i.test(input.title ?? "")) return "release";
  return "feature";
}
