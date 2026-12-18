import * as Schema from "effect/Schema";

import { ProjectId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import {
  ThreadIncrementCriterion,
  ThreadIncrementReview,
  ThreadIncrementTask,
} from "./threadIncrementProgress.ts";

/**
 * The project's SpecWeave increments as a board: one card per increment
 * folder, in the column its files put it in. Read-only and from disk
 * (`metadata.json`, `spec.md`, `ledger.jsonl`): no CLI, no network.
 */
export const PROJECT_BOARD_COLUMNS = ["planned", "active", "review", "done"] as const;
export const ProjectBoardColumn = Schema.Literals(PROJECT_BOARD_COLUMNS);
export type ProjectBoardColumn = typeof ProjectBoardColumn.Type;

/** Done cards returned when the client names no limit, and the most it may ask for. */
export const PROJECT_BOARD_DONE_DEFAULT = 30;
export const PROJECT_BOARD_DONE_MAX = 300;
export const PROJECT_BOARD_PULL_REQUESTS = 5;
/** Blockers a card carries; the increment view lists them all. */
export const PROJECT_BOARD_CARD_BLOCKERS = 3;
/** The Problem text the increment view gets, in characters. */
export const PROJECT_BOARD_PROBLEM_CHARS = 1_200;
/** Files of the increment's `reports/` folder the view can open. */
export const PROJECT_BOARD_REPORTS = 30;

export const ProjectBoardInput = Schema.Struct({
  projectId: ProjectId,
  /** Words that must all appear in the folder name or title. */
  query: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
  /** How many Done cards to return, newest first; the other columns are never cut. */
  doneLimit: Schema.optional(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(PROJECT_BOARD_DONE_MAX),
    ),
  ),
});
export type ProjectBoardInput = typeof ProjectBoardInput.Type;

/** One blocked task: what is stuck, why, and who said so. */
export const ProjectBoardBlocker = Schema.Struct({
  taskId: TrimmedNonEmptyString,
  title: Schema.String,
  /** The reason the ledger's `block` event gives; null when it gave none. */
  note: Schema.NullOr(Schema.String),
  /** The ledger `by` of that event, such as `agent@host`. */
  by: Schema.NullOr(Schema.String),
  /** When it was blocked, as an ISO time. */
  at: Schema.NullOr(Schema.String),
  /** The block is younger than the two-hour lease, so its owner still holds the task. */
  leased: Schema.optional(Schema.Boolean),
});
export type ProjectBoardBlocker = typeof ProjectBoardBlocker.Type;

/**
 * Why a card sits in its column: `status` is what `metadata.json` says;
 * `tasks` means every task is done or skipped; `ledger` means the status file
 * still says planned but the ledger shows live work (a blocked task, or a
 * claim inside its lease). Finished tasks alone do not: that is history.
 */
export const ProjectBoardColumnReason = Schema.Literals(["status", "tasks", "ledger"]);
export type ProjectBoardColumnReason = typeof ProjectBoardColumnReason.Type;

/**
 * Where a card's files were read from when that is not the project folder:
 * a linked worktree of the project's repository, or the remote's default
 * branch as last fetched. The board shows the newest copy of each increment.
 */
export const ProjectBoardCardSource = Schema.Struct({
  kind: Schema.Literals(["worktree", "remote"]),
  /** The worktree's folder name, or the branch such as `origin/main`. */
  name: Schema.String.check(Schema.isMaxLength(200)),
  /** For `remote`: when the repository last fetched, as an ISO time; null when unknown. */
  fetchedAt: Schema.optional(Schema.NullOr(Schema.String)),
});
export type ProjectBoardCardSource = typeof ProjectBoardCardSource.Type;

/** The project folder's checkout against the remote's default branch as last fetched. */
export const ProjectBoardBehind = Schema.Struct({
  /** The branch, such as `origin/main`. */
  ref: Schema.String.check(Schema.isMaxLength(200)),
  /** Commits on that branch the project folder's checkout does not have. */
  count: Schema.Int,
  /** When the repository last fetched, as an ISO time; null when unknown. */
  fetchedAt: Schema.NullOr(Schema.String),
});
export type ProjectBoardBehind = typeof ProjectBoardBehind.Type;

/** The most recorded reviews a card lists. */
export const PROJECT_BOARD_CARD_REVIEWS = 10;

/**
 * One recorded review of the increment (`reports/review*.md`,
 * `reports/reviews/*.md`), as `specweave review` writes its record line.
 */
export const ProjectBoardCardReview = Schema.Struct({
  repo: Schema.optional(Schema.String),
  /** The reviewer model, such as `muse-wonder-full-1.0`; null when the record names none. */
  model: Schema.NullOr(Schema.String),
  /** The reviewer's family, canonical (`claude`, `openai`, `meta`, ...); `unknown` when unnamed. */
  family: Schema.String,
  /** The family that built the work, canonical: the record's own, else the ledger's; null when unknown. */
  author: Schema.NullOr(Schema.String),
  verdict: Schema.NullOr(Schema.Literals(["ship", "fix first"])),
  /** When the review ran, as an ISO time (the file's time for a report without a record line). */
  at: Schema.String,
});
export type ProjectBoardCardReview = typeof ProjectBoardCardReview.Type;

/** Where a card sits when it is off the sprint columns (specweaveIncrement.ts `incrementShelf`). */
export const PROJECT_BOARD_SHELVES = ["needsFix", "parked", "scheduled"] as const;
export const ProjectBoardShelf = Schema.Literals(PROJECT_BOARD_SHELVES);
export type ProjectBoardShelf = typeof ProjectBoardShelf.Type;

/** Explicit wait reason for a planned or waiting card. */
export const PROJECT_BOARD_WAIT_STATES = [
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
export const ProjectBoardWaitState = Schema.Literals(PROJECT_BOARD_WAIT_STATES);
export type ProjectBoardWaitState = typeof ProjectBoardWaitState.Type;

/** Publish lifecycle for social/marketing drafts waiting on owner confirmation. */
export const PROJECT_BOARD_PUBLISH_STATES = [
  "draft",
  "ready-to-post",
  "approved",
  "published",
] as const;
export const ProjectBoardPublishState = Schema.Literals(PROJECT_BOARD_PUBLISH_STATES);
export type ProjectBoardPublishState = typeof ProjectBoardPublishState.Type;

/** High-level workstream kind for filtering the Board. */
export const PROJECT_BOARD_CARD_KINDS = ["engineering", "marketing"] as const;
export const ProjectBoardCardKind = Schema.Literals(PROJECT_BOARD_CARD_KINDS);
export type ProjectBoardCardKind = typeof ProjectBoardCardKind.Type;

export const ProjectBoardCard = Schema.Struct({
  incrementId: TrimmedNonEmptyString,
  title: Schema.NullOr(Schema.String),
  /** Workstream kind (`engineering` or `marketing`); absent from older servers. */
  kind: Schema.optional(ProjectBoardCardKind),
  workKind: Schema.optional(
    Schema.Literals(["feature", "fix", "release", "marketing", "social-post", "owner-task"]),
  ),
  /** `metadata.json` status, lower case; `unknown` when it has none. */
  status: Schema.String,
  column: ProjectBoardColumn,
  /** Tasks in the spec and how many are done or skipped; zeros when it names none. */
  tasks: Schema.Struct({
    total: Schema.Int,
    done: Schema.Int,
    /** Tasks claimed inside the two-hour lease; absent from older servers. */
    active: Schema.optional(Schema.Int),
    /** Tasks done, skipped ones left out; absent from older servers. */
    finished: Schema.optional(Schema.Int),
  }),
  /** A task is blocked and the increment is not planned, backlog or paused. Older servers also set it for a pause. */
  blocked: Schema.Boolean,
  /** The increment is paused. Absent from older servers, like the fields below. */
  paused: Schema.optional(Schema.Boolean),
  /** `pausedReason` from `metadata.json`; null when it is not paused or gave none. */
  pausedReason: Schema.optional(Schema.NullOr(Schema.String)),
  /** How many tasks are blocked. */
  blockedTasks: Schema.optional(Schema.Int),
  /** The first blocked tasks, in spec order. */
  blockers: Schema.optional(
    Schema.Array(ProjectBoardBlocker).check(Schema.isMaxLength(PROJECT_BOARD_CARD_BLOCKERS)),
  ),
  /**
   * Set when the card is off the sprint columns: `parked` for backlog and for
   * a pause that is not fix-first, `needsFix` for a fix-first pause, `scheduled`
   * for future-scheduled planned items. Its `column` stays `planned`, where a
   * client that does not know shelves lists it. Absent for every other card,
   * and from older servers.
   */
  shelf: Schema.optional(ProjectBoardShelf),
  /** Explicit wait reason for planned/waiting increments; absent from older servers. */
  waitState: Schema.optional(ProjectBoardWaitState),
  /** Short 1-line explanation matching `waitState`; absent or null when not waiting. */
  waitReason: Schema.optional(Schema.NullOr(Schema.String)),
  /** ISO timestamp when a future-scheduled increment becomes due; absent otherwise. */
  scheduledFor: Schema.optional(Schema.NullOr(Schema.String)),
  /** True when a completed social/marketing draft awaits owner confirmation to post. */
  readyToPost: Schema.optional(Schema.Boolean),
  /** Publish lifecycle state for social/marketing drafts; absent otherwise. */
  publishState: Schema.optional(ProjectBoardPublishState),
  /** True when metadata explicitly authorizes automatic execution. */
  authorized: Schema.optional(Schema.Boolean),
  /** True when `column === "active"` but zero tasks have been started and no task lease is active. */
  staleActive: Schema.optional(Schema.Boolean),
  columnReason: Schema.optional(ProjectBoardColumnReason),
  /** The last change SpecWeave recorded, as an ISO time. */
  updatedAt: Schema.NullOr(Schema.String),
  /** The last ledger event time, as an ISO time; null when the ledger has none. Absent from older servers. */
  ledgerAt: Schema.optional(Schema.NullOr(Schema.String)),
  /** True when the ledger records any task work event (claim, done, skip, block, release). Absent from older servers. */
  hasTaskEvents: Schema.optional(Schema.Boolean),
  /** GitHub pull requests the ledger links, newest first. */
  pullRequests: Schema.Array(Schema.String).check(Schema.isMaxLength(PROJECT_BOARD_PULL_REQUESTS)),
  /** `spec.md` as an absolute path on the machine that answered; null when it has none. */
  specPath: Schema.NullOr(Schema.String),
  /**
   * The increment's recorded reviews, newest first, up to
   * PROJECT_BOARD_CARD_REVIEWS. Absent when it has none, and from older servers.
   */
  reviewComplete: Schema.optional(Schema.Boolean),
  reviews: Schema.optional(
    Schema.Array(ProjectBoardCardReview).check(Schema.isMaxLength(PROJECT_BOARD_CARD_REVIEWS)),
  ),
  /**
   * The copy shown, when it is not the project folder's. Absent for the
   * project folder's own copy, and from older servers.
   */
  source: Schema.optional(ProjectBoardCardSource),
});
export type ProjectBoardCard = typeof ProjectBoardCard.Type;

export const ProjectBoardResult = Schema.Struct({
  projectId: ProjectId,
  /** Planned, Active and In review in full; Done up to the limit. Newest change first. */
  cards: Schema.Array(ProjectBoardCard),
  /** Cards matching the query in each column, before the Done limit. */
  counts: Schema.Struct({
    planned: Schema.Int,
    active: Schema.Int,
    review: Schema.Int,
    done: Schema.Int,
    /** Of `planned`, the cards on the Parked shelf. Absent from older servers, like `needsFix`. */
    parked: Schema.optional(Schema.Int),
    /** Of `planned`, the cards on the Needs fix shelf. */
    needsFix: Schema.optional(Schema.Int),
    /** Of `planned`, the cards on the Scheduled shelf. */
    scheduled: Schema.optional(Schema.Int),
    /** Non-done cards waiting for owner publish approval (`readyToPost === true`). */
    readyToPost: Schema.optional(Schema.Int),
  }),
  /** The server answers `projects.boardIncrement`; absent from older servers. */
  detail: Schema.optional(Schema.Boolean),
  /**
   * Increments of the whole project that are not done (Planned, Active and
   * In review), whatever the query. Absent from older servers.
   */
  notDone: Schema.optional(Schema.Int),
  /**
   * Set when the project folder is behind the remote's default branch as last
   * fetched, or the remote branch was read for the cards. Absent when there
   * is no such branch, and from older servers.
   */
  behind: Schema.optional(ProjectBoardBehind),
});
export type ProjectBoardResult = typeof ProjectBoardResult.Type;

/** One increment in full, for the board's increment view (`projects.boardIncrement`). */
export const ProjectBoardIncrementInput = Schema.Struct({
  projectId: ProjectId,
  /** The increment folder name; anything that is not one is refused. */
  incrementId: TrimmedNonEmptyString.check(Schema.isMaxLength(160)),
  /** Also return the done and skipped tasks; without it only their count. */
  includeDone: Schema.optional(Schema.Boolean),
});
export type ProjectBoardIncrementInput = typeof ProjectBoardIncrementInput.Type;

export const ProjectBoardReport = Schema.Struct({
  /** Absolute path on the machine that answered. */
  path: Schema.String,
  name: Schema.String,
});
export type ProjectBoardReport = typeof ProjectBoardReport.Type;

export const ProjectBoardIncrement = Schema.Struct({
  card: ProjectBoardCard,
  /** The spec's Problem section as plain text, cut to a bounded length; null when it has none. */
  problem: Schema.NullOr(Schema.String),
  /** False when the spec names no tasks or its ledger could not be read. */
  readable: Schema.Boolean,
  /** Tasks that are not done or skipped, in spec order; all of them with `includeDone`. */
  tasks: Schema.Array(ThreadIncrementTask),
  /** How many tasks are done or skipped, whether or not they were returned. */
  doneTasks: Schema.Int,
  /** Every blocked task, in spec order. */
  blockers: Schema.Array(ProjectBoardBlocker),
  criteria: Schema.Array(ThreadIncrementCriterion),
  /** The last `specweave verify` run. */
  verify: Schema.NullOr(Schema.Struct({ ok: Schema.Boolean, ranAt: Schema.String })),
  review: Schema.NullOr(ThreadIncrementReview),
  /** The increment was abandoned, cancelled or superseded: it is off the board. */
  abandoned: Schema.Boolean,
  abandonedReason: Schema.NullOr(Schema.String),
  /** When a completed or abandoned increment was closed, as an ISO time. */
  closedAt: Schema.NullOr(Schema.String),
  /** Files of its `reports/` folder, newest first; the project folder's own follow when another copy is shown. */
  reports: Schema.Array(ProjectBoardReport).check(Schema.isMaxLength(PROJECT_BOARD_REPORTS)),
});
export type ProjectBoardIncrement = typeof ProjectBoardIncrement.Type;

export const ProjectBoardIncrementResult = Schema.Struct({
  projectId: ProjectId,
  incrementId: TrimmedNonEmptyString,
  /** Null when the folder is no longer on disk. */
  increment: Schema.NullOr(ProjectBoardIncrement),
});
export type ProjectBoardIncrementResult = typeof ProjectBoardIncrementResult.Type;

/**
 * Guarded status transitions allowed from the board. Every transition delegates
 * to the guarded `specweave` CLI (`plan`, `start`, `resume`, `pause`, or
 * `complete --yes` for `done`). Ready to close is derived from task completion.
 */
export const PROJECT_BOARD_MOVE_TARGETS = ["planned", "active", "paused", "done"] as const;
export const ProjectBoardMoveTarget = Schema.Literals(PROJECT_BOARD_MOVE_TARGETS);
export type ProjectBoardMoveTarget = typeof ProjectBoardMoveTarget.Type;

export const ProjectBoardMoveInput = Schema.Struct({
  projectId: ProjectId,
  incrementId: TrimmedNonEmptyString.check(Schema.isMaxLength(160)),
  target: ProjectBoardMoveTarget,
  /** Optional reason when pausing an increment. */
  reason: Schema.optional(Schema.String.check(Schema.isMaxLength(300))),
});
export type ProjectBoardMoveInput = typeof ProjectBoardMoveInput.Type;

export const ProjectBoardMoveResult = Schema.Struct({
  projectId: ProjectId,
  incrementId: TrimmedNonEmptyString,
  status: Schema.String,
  column: ProjectBoardColumn,
});
export type ProjectBoardMoveResult = typeof ProjectBoardMoveResult.Type;
