// @effect-diagnostics globalDate:off - Pure shared helper; Effect callers pass explicit Clock timestamps via nowMs.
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
  return /^(planned|backlog|paused|stopped)$/iu.test(status.trim());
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
 * fix-first pause, `parked` for any other pause and for backlog, `scheduled`
 * for future-scheduled planned items. Null for everything else, ready `planned`
 * included: that is the queue of what is next.
 */
export type IncrementShelf = "parked" | "needsFix" | "scheduled";
export function incrementShelf(
  status: string,
  pause: {
    readonly pauseKind?: string | null | undefined;
    readonly pausedReason?: string | null | undefined;
    readonly scheduledFor?: string | null | undefined;
    readonly nowMs?: number | undefined;
  } = {},
): IncrementShelf | null {
  const normalized = status.trim().toLowerCase();
  if (normalized === "backlog") return "parked";
  if (normalized === "paused") return isFixFirstPause(pause) ? "needsFix" : "parked";
  if (normalized === "planned" && isFutureScheduleTimestamp(pause.scheduledFor, pause.nowMs)) {
    return "scheduled";
  }
  return null;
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

/** Explicit reasons a planned or waiting Board card is not actively executing. */
export const BOARD_WAIT_STATES = [
  "ready",
  "queued",
  "proposal",
  "plan-only",
  "stopped",
  "scheduled",
  "approval",
  "blocked",
  "incomplete-spec",
  "unconfirmed",
] as const;
export type BoardWaitState = (typeof BOARD_WAIT_STATES)[number];

/** Publish lifecycle for social/marketing drafts that require owner approval before posting. */
export const BOARD_PUBLISH_STATES = ["draft", "ready-to-post", "approved", "published"] as const;
export type BoardPublishState = (typeof BOARD_PUBLISH_STATES)[number];

export const BOARD_EXECUTION_MODES = ["auto", "manual", "plan-only"] as const;
export type BoardExecutionMode = (typeof BOARD_EXECUTION_MODES)[number];

export interface IncrementWaitMetadata {
  readonly authorized?: boolean | null | undefined;
  readonly origin?: string | null | undefined;
  readonly executionMode?: string | null | undefined;
  readonly planOnly?: boolean | null | undefined;
  readonly proposal?: boolean | null | undefined;
  readonly proposalReason?: string | null | undefined;
  readonly stopped?: boolean | null | undefined;
  readonly stopReason?: string | null | undefined;
  readonly scheduledFor?: string | null | undefined;
  readonly notBefore?: string | null | undefined;
  readonly approvalRequired?: boolean | null | undefined;
  readonly approvalReason?: string | null | undefined;
  readonly publishState?: string | null | undefined;
  readonly blockedBy?: ReadonlyArray<string> | null | undefined;
  readonly waitReason?: string | null | undefined;
}

const AUTHORIZED_ORIGINS: ReadonlySet<string> = new Set([
  "user",
  "user-request",
  "user-requested",
  "explicit-user",
  "owner",
  "owner-request",
]);

const PROPOSAL_ORIGINS: ReadonlySet<string> = new Set([
  "proposal",
  "agent-proposal",
  "suggested",
  "suggestion",
  "agent-suggestion",
]);

const SPEC_SCAFFOLD_PLACEHOLDER_PATTERNS: ReadonlyArray<RegExp> = [
  /\[What is wrong today\b/iu,
  /\[what this increment ships\]/iu,
  /\[what it does not include\]/iu,
  /\[Specific,\s*testable criterion\]/iu,
  /\[Files that change,\s*in order/iu,
  /\[First task\]/iu,
  /\[Second task\]/iu,
  /\[src\/file\.ts/iu,
  /\[command that checks\b/iu,
];

/** Detect unfilled SpecWeave scaffold placeholders in `spec.md`. */
export function specHasPlaceholders(specText: string | null | undefined): boolean {
  if (!specText) return false;
  return SPEC_SCAFFOLD_PLACEHOLDER_PATTERNS.some((pattern) => pattern.test(specText));
}

/** Normalize a valid ISO timestamp string or return null. */
export function normalizeScheduleTimestamp(
  scheduledFor?: string | null | undefined,
  notBefore?: string | null | undefined,
): string | null {
  for (const raw of [scheduledFor, notBefore]) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (trimmed === "") continue;
    if (Number.isFinite(Date.parse(trimmed))) return trimmed;
  }
  return null;
}

/** True when a schedule timestamp parses cleanly and is strictly in the future. */
export function isFutureScheduleTimestamp(
  value: string | null | undefined,
  nowMs = Date.now(),
): boolean {
  if (!value) return false;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && parsed > nowMs;
}

export function normalizePublishState(value: string | null | undefined): BoardPublishState | null {
  const token = normalizeKindToken(value);
  if (token === "ready-to-post" || token === "ready-for-post" || token === "awaiting-post") {
    return "ready-to-post";
  }
  if (token === "draft" || token === "approved" || token === "published") return token;
  return null;
}

/** True only when metadata explicitly authorizes automatic execution. */
export function isIncrementExecutionAuthorized(meta: IncrementWaitMetadata): boolean {
  if (meta.authorized === false) return false;
  if (meta.authorized === true) return true;
  if (normalizeKindToken(meta.executionMode) === "auto") return true;
  return AUTHORIZED_ORIGINS.has(normalizeKindToken(meta.origin));
}

/**
 * True when an increment is a completed social/marketing draft waiting on owner
 * approval to post. Never true once published, completed, or abandoned.
 */
export function isIncrementReadyToPost(input: {
  readonly status: string;
  readonly workKind?: BoardWorkKind | null | undefined;
  readonly publishState?: string | null | undefined;
  readonly allTasksDone?: boolean | undefined;
}): boolean {
  const status = normalizeKindToken(input.status);
  if (
    status === "completed" ||
    status === "done" ||
    status === "abandoned" ||
    status === "cancelled" ||
    status === "superseded"
  ) {
    return false;
  }
  const publishState = normalizePublishState(input.publishState);
  if (publishState === "published" || publishState === "approved") return false;
  if (publishState === "ready-to-post") return true;
  if (status === "ready-to-post" || status === "ready-for-post") return true;
  if (input.workKind === "social-post" && input.allTasksDone === true) return true;
  return false;
}

function trimmedNonEmpty(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  return trimmed === "" ? null : trimmed;
}

export interface ClassifiedBoardWait {
  readonly state: BoardWaitState;
  readonly reason: string;
}

/**
 * Deterministic wait-state classification for a planned or waiting increment.
 * Priority guarantees safety gates (Stop, plan-only, proposal, future schedule,
 * genuine approval, blocker, incomplete spec, unconfirmed legacy) always beat
 * `ready` / `queued`.
 */
export function classifyBoardWaitState(input: {
  readonly status: string;
  readonly metadata?: IncrementWaitMetadata | null | undefined;
  readonly hasSpec: boolean;
  readonly tasksTotal: number;
  readonly hasPlaceholders?: boolean | undefined;
  readonly blocked?: boolean | undefined;
  readonly blockedTasks?: number | undefined;
  readonly firstBlockerNote?: string | null | undefined;
  readonly queuedForCapacity?: boolean | undefined;
  readonly capacityReason?: string | null | undefined;
  readonly nowMs?: number | undefined;
}): ClassifiedBoardWait {
  const meta = input.metadata ?? {};
  const status = normalizeKindToken(input.status);
  const executionMode = normalizeKindToken(meta.executionMode);
  const origin = normalizeKindToken(meta.origin);
  const waitReason = trimmedNonEmpty(meta.waitReason);

  // 1. Explicit Stop — never revived automatically.
  if (
    meta.stopped === true ||
    status === "stopped" ||
    (meta.stopped !== false && trimmedNonEmpty(meta.stopReason) !== null)
  ) {
    return {
      state: "stopped",
      reason:
        trimmedNonEmpty(meta.stopReason) ?? waitReason ?? "Stopped — will not resume automatically",
    };
  }

  // 2. Explicit plan-only request.
  if (meta.planOnly === true || executionMode === "plan-only") {
    return {
      state: "plan-only",
      reason: waitReason ?? "Plan only — execution not requested",
    };
  }

  // 3. Agent proposal awaiting owner confirmation.
  if (meta.proposal === true || PROPOSAL_ORIGINS.has(origin)) {
    return {
      state: "proposal",
      reason:
        trimmedNonEmpty(meta.proposalReason) ??
        waitReason ??
        "Agent proposal awaiting owner confirmation",
    };
  }

  // 4. Future schedule (not due yet).
  const scheduleIso = normalizeScheduleTimestamp(meta.scheduledFor, meta.notBefore);
  if (isFutureScheduleTimestamp(scheduleIso, input.nowMs)) {
    return {
      state: "scheduled",
      reason: waitReason ?? `Scheduled for ${scheduleIso}`,
    };
  }

  // 5. Genuine owner approval gate.
  if (
    meta.approvalRequired === true ||
    trimmedNonEmpty(meta.approvalReason) !== null ||
    status === "awaiting-approval"
  ) {
    return {
      state: "approval",
      reason: trimmedNonEmpty(meta.approvalReason) ?? waitReason ?? "Waiting for owner approval",
    };
  }

  // 6. Explicit or ledger blocker.
  const blockedByList = (meta.blockedBy ?? [])
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "");
  if (
    input.blocked === true ||
    (input.blockedTasks ?? 0) > 0 ||
    blockedByList.length > 0 ||
    status === "blocked"
  ) {
    return {
      state: "blocked",
      reason:
        trimmedNonEmpty(input.firstBlockerNote) ??
        (blockedByList.length > 0 ? `Blocked by ${blockedByList.join(", ")}` : null) ??
        waitReason ??
        "Blocked on a dependency or external input",
    };
  }

  // 7. Incomplete spec (missing spec, unfilled scaffold placeholders, or zero tasks).
  if (!input.hasSpec || input.hasPlaceholders === true || input.tasksTotal <= 0) {
    return {
      state: "incomplete-spec",
      reason: !input.hasSpec
        ? "Missing spec.md"
        : input.hasPlaceholders === true
          ? "Spec still has template placeholders"
          : "Spec has no executable tasks yet",
    };
  }

  // 8. Legacy or unconfirmed planned item without explicit execution authorization.
  if (!isIncrementExecutionAuthorized(meta)) {
    return {
      state: "unconfirmed",
      reason: waitReason ?? "Not yet authorized for automatic start",
    };
  }

  // 9. Authorized & ready, currently waiting on worker capacity.
  if (input.queuedForCapacity === true) {
    return {
      state: "queued",
      reason:
        trimmedNonEmpty(input.capacityReason) ?? "Authorized — waiting for an open worker slot",
    };
  }

  // 10. Authorized, spec-complete, unblocked, eligible to auto-start.
  return {
    state: "ready",
    reason: waitReason ?? "Authorized and ready to start",
  };
}
