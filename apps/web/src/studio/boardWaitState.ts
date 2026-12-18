/**
 * Pure Board wait-state, ready-to-post, and stale-active classification helpers.
 * Kept separate from projectBoardModel.ts so each module stays concise and focused.
 */
import type { ProjectBoardCard, ProjectBoardWaitState } from "@specweave-studio/contracts";
import {
  type BoardCardKind,
  classifyBoardCardKind,
} from "@specweave-studio/shared/specweaveIncrement";

export type BoardWaitChipTone = "muted" | "info" | "warning" | "ready" | "stopped";

export interface BoardWaitChip {
  readonly state: ProjectBoardWaitState;
  readonly label: string;
  readonly tone: BoardWaitChipTone;
  readonly reason: string;
}

const WAIT_STATE_META: Record<
  ProjectBoardWaitState,
  { readonly label: string; readonly tone: BoardWaitChipTone; readonly defaultReason: string }
> = {
  proposal: {
    label: "Proposal",
    tone: "muted",
    defaultReason: "Proposal not yet authorized for execution",
  },
  "plan-only": {
    label: "Plan only",
    tone: "muted",
    defaultReason: "Plan-only increment; execution not requested",
  },
  stopped: {
    label: "Stopped",
    tone: "stopped",
    defaultReason: "Explicitly stopped; will not auto-start",
  },
  scheduled: {
    label: "Scheduled",
    tone: "info",
    defaultReason: "Scheduled for a future run window",
  },
  approval: {
    label: "Needs approval",
    tone: "warning",
    defaultReason: "Waiting on explicit approval before starting",
  },
  blocked: {
    label: "Blocked",
    tone: "warning",
    defaultReason: "Blocked by unresolved dependencies",
  },
  "incomplete-spec": {
    label: "Needs spec",
    tone: "warning",
    defaultReason: "Spec or tasks incomplete",
  },
  queued: {
    label: "Queued",
    tone: "info",
    defaultReason: "Authorized; waiting for worker capacity",
  },
  ready: {
    label: "Ready",
    tone: "ready",
    defaultReason: "Authorized and ready to start",
  },
  unconfirmed: {
    label: "Unconfirmed",
    tone: "muted",
    defaultReason: "Planned without explicit execution authorization",
  },
};

export function boardWaitStateLabel(state: ProjectBoardWaitState): string {
  return WAIT_STATE_META[state].label;
}

export function boardWaitStateTone(state: ProjectBoardWaitState): BoardWaitChipTone {
  return WAIT_STATE_META[state].tone;
}

/**
 * True when an open card holds a completed social/marketing draft waiting for
 * owner publish approval. Never ready for automatic posting or SpecWeave Done.
 */
export function boardCardReadyToPost(
  card: Pick<ProjectBoardCard, "column"> &
    Partial<Pick<ProjectBoardCard, "readyToPost" | "publishState">>,
): boolean {
  if (card.column === "done") return false;
  return card.readyToPost === true || card.publishState === "ready-to-post";
}

/**
 * Format an ISO schedule timestamp compactly in UTC/local readable form for a
 * 1-line card wait reason when the server did not already embed it.
 */
function formatScheduledReason(scheduledFor: string | null | undefined): string {
  if (!scheduledFor) return WAIT_STATE_META.scheduled.defaultReason;
  const parsed = Date.parse(scheduledFor);
  if (!Number.isFinite(parsed)) return `Scheduled for ${scheduledFor}`;
  const formatted = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(parsed));
  return `Scheduled for ${formatted}`;
}

/**
 * The explicit wait-state chip + 1-line reason for a planned, scheduled, or
 * waiting card. Returns null for done, paused/parked/needsFix (which already
 * carry their own pause/fix chips), and active/review cards without a waitState.
 */
export function boardWaitStateChip(
  card: Pick<ProjectBoardCard, "column" | "status" | "tasks"> &
    Partial<
      Pick<
        ProjectBoardCard,
        "waitState" | "waitReason" | "scheduledFor" | "shelf" | "paused" | "readyToPost"
      >
    >,
): BoardWaitChip | null {
  if (card.column === "done") return null;
  if (card.readyToPost === true) return null;
  if (card.shelf === "needsFix" || card.shelf === "parked") return null;
  if (card.paused === true && card.waitState !== "stopped" && card.waitState !== "scheduled") {
    return null;
  }

  let state: ProjectBoardWaitState | null = card.waitState ?? null;
  if (state === null) {
    if (card.shelf === "scheduled") {
      state = "scheduled";
    } else if (card.column === "planned") {
      const normalized = card.status.trim().toLowerCase();
      if (normalized === "paused" || normalized === "backlog") return null;
      state = card.tasks.total <= 0 ? "incomplete-spec" : "unconfirmed";
    }
  }
  if (state === null) return null;

  const meta = WAIT_STATE_META[state];
  const explicitReason = card.waitReason?.trim();
  const reason =
    explicitReason && explicitReason.length > 0
      ? explicitReason
      : state === "scheduled"
        ? formatScheduledReason(card.scheduledFor)
        : meta.defaultReason;

  return {
    state,
    label: meta.label,
    tone: meta.tone,
    reason,
  };
}

/**
 * True when an `Active` card has no active runner thread and no recorded task
 * execution yet, so the Board can visibly badge it as stale (`No active runner`).
 */
export function boardCardStaleActive(
  card: Pick<ProjectBoardCard, "column" | "tasks"> &
    Partial<Pick<ProjectBoardCard, "hasTaskEvents" | "staleActive">>,
  hasLiveRunner: boolean,
): boolean {
  if (card.column !== "active") return false;
  if (hasLiveRunner) return false;
  if (card.staleActive === true) return true;
  return card.tasks.done === 0 && (card.tasks.active ?? 0) === 0 && card.hasTaskEvents !== true;
}

/* Kind filter & exception-only routines ------------------------------------- */

export const BOARD_KIND_FILTERS = ["all", "engineering", "marketing", "routines"] as const;
export type BoardKindFilterId = (typeof BOARD_KIND_FILTERS)[number];

export const BOARD_KIND_LABELS: Record<BoardKindFilterId, string> = {
  all: "All",
  engineering: "Engineering",
  marketing: "Marketing",
  routines: "Routines",
};

/** Resolve a card's workstream kind, falling back conservatively for older servers. */
export function boardCardKind(
  card: Pick<ProjectBoardCard, "incrementId" | "title"> & Partial<Pick<ProjectBoardCard, "kind">>,
): BoardCardKind {
  return card.kind ?? classifyBoardCardKind({ incrementId: card.incrementId, title: card.title });
}

export function boardCardMatchesKind(
  card: Pick<ProjectBoardCard, "incrementId" | "title"> & Partial<Pick<ProjectBoardCard, "kind">>,
  filter: BoardKindFilterId,
): boolean {
  if (filter === "all") return true;
  if (filter === "routines") return false;
  return boardCardKind(card) === filter;
}

export type BoardRoutineExceptionKind = "failed" | "waiting" | "draft" | "schedule";

export interface BoardRoutineException {
  readonly id: string;
  readonly title: string;
  readonly kind: BoardCardKind;
  readonly exception: BoardRoutineExceptionKind;
  readonly statusLabel: string;
  readonly reason: string;
  readonly threadId: string | null;
  readonly environmentId?: string | undefined;
  readonly lastRunAt: string | null;
  readonly updatedAt: string | null;
}

export interface BoardRoutineInput {
  readonly id: string;
  readonly projectId: string;
  readonly title: string;
  readonly enabled: boolean;
  readonly threadId?: string | null | undefined;
  readonly environmentId?: string | undefined;
  readonly lastRunStatus?: string | null | undefined;
  readonly lastRunError?: string | null | undefined;
  readonly lastRunAt?: string | null | undefined;
  readonly updatedAt?: string | null | undefined;
  readonly brief?: { readonly prepareOnly?: boolean | undefined } | null | undefined;
}

export interface BoardRoutineThreadState {
  readonly tone: string;
  readonly status: string;
  readonly needsYou?: boolean | undefined;
}

function routineThreadKey(environmentId: string | undefined, threadId: string): string {
  return environmentId !== undefined ? `${environmentId}\u0000${threadId}` : threadId;
}

/**
 * Scheduled routines that need a person's attention right now, scoped to the
 * active project (or pre-scoped across linked runner + local copy when
 * `projectId` is `null`) and enabled routines only. Quiet healthy routines
 * never appear on the Board. Failed routines always surface; waiting/draft
 * routines whose thread is already shown on a visible Needs you increment card
 * are skipped so they are not duplicated.
 */
export function boardExceptionRoutines(
  tasks: ReadonlyArray<BoardRoutineInput>,
  projectId: string | null,
  threadsById: ReadonlyMap<string, BoardRoutineThreadState>,
  incrementThreadIds: ReadonlySet<string>,
  includeSchedules = false,
): BoardRoutineException[] {
  const result: BoardRoutineException[] = [];
  for (const task of tasks) {
    if ((projectId !== null && task.projectId !== projectId) || !task.enabled) continue;
    const threadId = task.threadId ?? null;
    const lastRunAt = task.lastRunAt ?? null;
    const updatedAt = task.updatedAt ?? "";
    const scopedKey = threadId !== null ? routineThreadKey(task.environmentId, threadId) : null;
    const thread =
      threadId !== null ? (threadsById.get(scopedKey!) ?? threadsById.get(threadId)) : undefined;
    const kind = classifyBoardCardKind({ incrementId: "", title: task.title });
    if (task.lastRunStatus === "failed") {
      result.push({
        id: task.id,
        title: task.title,
        kind,
        exception: "failed",
        statusLabel: "Failed",
        reason: task.lastRunError?.trim() || "Last run failed",
        threadId,
        ...(task.environmentId !== undefined ? { environmentId: task.environmentId } : {}),
        lastRunAt,
        updatedAt,
      });
      continue;
    }
    if (
      threadId !== null &&
      (incrementThreadIds.has(scopedKey!) || incrementThreadIds.has(threadId))
    ) {
      continue;
    }
    if (thread?.needsYou === true || thread?.tone === "waiting" || thread?.tone === "limited") {
      result.push({
        id: task.id,
        title: task.title,
        kind,
        exception: "waiting",
        statusLabel: "Answer needed",
        reason: thread.status.trim() || "Waiting on your reply",
        threadId,
        ...(task.environmentId !== undefined ? { environmentId: task.environmentId } : {}),
        lastRunAt,
        updatedAt,
      });
      continue;
    }
    if (
      task.brief?.prepareOnly === true &&
      task.lastRunStatus === "succeeded" &&
      thread !== undefined &&
      thread.tone !== "resolved" &&
      thread.tone !== "working" &&
      thread.tone !== "background"
    ) {
      result.push({
        id: task.id,
        title: task.title,
        kind,
        exception: "draft",
        statusLabel: "Draft ready",
        reason: "Prepared for your review. Settle its thread once posted or dismissed.",
        threadId,
        ...(task.environmentId !== undefined ? { environmentId: task.environmentId } : {}),
        lastRunAt,
        updatedAt,
      });
    } else if (includeSchedules) {
      result.push({
        id: task.id,
        title: task.title,
        kind,
        exception: "schedule",
        statusLabel: task.lastRunStatus === "running" ? "Running" : "Scheduled",
        reason: "Recurring schedule",
        threadId,
        ...(task.environmentId !== undefined ? { environmentId: task.environmentId } : {}),
        lastRunAt,
        updatedAt,
      });
    }
  }
  return result.toSorted((left, right) =>
    (right.lastRunAt ?? right.updatedAt ?? "").localeCompare(
      left.lastRunAt ?? left.updatedAt ?? "",
    ),
  );
}

export function boardRoutineMatchesKind(
  routine: Pick<BoardRoutineException, "kind">,
  filter: BoardKindFilterId,
): boolean {
  if (filter === "all" || filter === "routines") return true;
  return routine.kind === filter;
}

/**
 * The Board group a surfaced routine belongs to:
 * - failed / waiting -> Needs you
 * - draft (prepareOnly completed) -> Ready to post
 * - schedule -> Scheduled drawer (never Planned)
 */
export function boardRoutineGroup(
  routine: Pick<BoardRoutineException, "exception">,
): "needsYou" | "readyToPost" | "scheduled" {
  if (routine.exception === "draft") return "readyToPost";
  if (routine.exception === "schedule") return "scheduled";
  return "needsYou";
}

/**
 * Consistent kind-strip counts from the single canonical set of open cards and
 * surfaced routines. Guarantees `engineering + marketing === all` and that each
 * pill count equals the exact visible open count when that filter is active.
 */
export function boardKindCounts(
  openCards: ReadonlyArray<
    Pick<ProjectBoardCard, "incrementId" | "title"> & Partial<Pick<ProjectBoardCard, "kind">>
  >,
  routines: ReadonlyArray<Pick<BoardRoutineException, "kind">>,
): Record<BoardKindFilterId, number> {
  let engineering = 0;
  let marketing = 0;
  for (const card of openCards) {
    if (boardCardKind(card) === "marketing") marketing += 1;
    else engineering += 1;
  }
  for (const routine of routines) {
    if (routine.kind === "marketing") marketing += 1;
    else engineering += 1;
  }
  return {
    all: engineering + marketing,
    engineering,
    marketing,
    routines: routines.length,
  };
}
