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
