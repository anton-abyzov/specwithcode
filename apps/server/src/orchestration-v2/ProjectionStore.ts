import { withReadSnapshot } from "@specweave-studio/shared/nodeSqliteClient";
import { summarizeLifecycleReceipt } from "@specweave-studio/shared/threadLifecycleEvidence";
import {
  answeredRuntimeRequestCopy,
  supersededMessageUserInputRequest,
} from "@specweave-studio/shared/projectAttention";
import {
  limitFallbackPairing,
  threadModelIdentity,
} from "@specweave-studio/shared/threadModelIdentity";
import {
  heldQueuedRunCount,
  latestRootProviderFailure,
  latestUnheldRun,
  threadErrorSummary,
  usageLimitRunPresentedAsLatest,
} from "@specweave-studio/shared/orchestrationV2ThreadError";
import { threadPullRequestsOf } from "@specweave-studio/shared/threadPullRequests";
import { reportWaitReason } from "@specweave-studio/shared/reportDocument";
import type {
  ModelSelection,
  OrchestrationProjectShell,
  OrchestrationV2AppThread,
  OrchestrationV2CheckpointScope,
  OrchestrationV2ExecutionNode,
  OrchestrationV2PlanArtifact,
  PlanId,
  OrchestrationV2ConversationMessage,
  OrchestrationV2DomainEvent,
  OrchestrationV2ProjectedTurnItem,
  OrchestrationV2ProviderThread,
  OrchestrationV2ProviderTurn,
  OrchestrationV2Run,
  OrchestrationV2Subagent,
  OrchestrationV2ThreadShellSnapshot,
  OrchestrationV2ShellThreadStatus,
  OrchestrationV2ThreadShell,
  OrchestrationV2ThreadProjection,
  OrchestrationV2TurnItem,
  ProviderInstanceId,
  ProviderSessionId,
  ProviderThreadId,
  ProviderTurnId,
  RunAttemptId,
  MessageId,
} from "@specweave-studio/contracts";
import {
  hasRunlessHistory,
  ModelSelection as ModelSelectionSchema,
  OrchestrationV2AppThreadJson as OrchestrationV2AppThreadJsonSchema,
  OrchestrationV2CheckpointJson as OrchestrationV2CheckpointJsonSchema,
  OrchestrationV2CheckpointScopeJson as OrchestrationV2CheckpointScopeJsonSchema,
  OrchestrationV2ContextHandoffJson as OrchestrationV2ContextHandoffJsonSchema,
  OrchestrationV2ContextTransferJson as OrchestrationV2ContextTransferJsonSchema,
  OrchestrationV2ConversationMessageJson as OrchestrationV2ConversationMessageJsonSchema,
  OrchestrationV2ExecutionNodeJson as OrchestrationV2ExecutionNodeJsonSchema,
  OrchestrationV2PlanArtifact as OrchestrationV2PlanArtifactSchema,
  OrchestrationV2ProviderSessionJson as OrchestrationV2ProviderSessionJsonSchema,
  OrchestrationV2ProviderThreadJson as OrchestrationV2ProviderThreadJsonSchema,
  OrchestrationV2PromptSuggestion,
  OrchestrationV2ProviderTurnJson as OrchestrationV2ProviderTurnJsonSchema,
  OrchestrationV2RunAttemptJson as OrchestrationV2RunAttemptJsonSchema,
  OrchestrationV2RunJson as OrchestrationV2RunJsonSchema,
  OrchestrationV2RuntimeRequestJson as OrchestrationV2RuntimeRequestJsonSchema,
  OrchestrationV2SubagentJson as OrchestrationV2SubagentJsonSchema,
  OrchestrationV2TurnItemJson as OrchestrationV2TurnItemJsonSchema,
  OrchestrationV2ThreadShell as OrchestrationV2ThreadShellSchema,
  isProviderNativeSubagentThread,
  orchestrationV2RunWorkStartedAt,
  RunId,
  RuntimeRequestId,
  CheckpointScopeId,
  ThreadId,
  TurnItemId,
  NodeId,
  threadExecutionSummary,
} from "@specweave-studio/contracts";
import {
  createOrchestrationV2TurnItemVisibility,
  isOrchestrationV2SupersededInterrupt,
  isOrchestrationV2TurnItemVisible,
} from "@specweave-studio/shared/orchestrationV2Timeline";
import {
  deriveActiveRunWork,
  derivePendingBackgroundWork,
} from "@specweave-studio/shared/orchestrationV2PendingBackgroundWork";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { threadHtmlRenderAttachmentIds } from "../attachmentStore.ts";
import * as ShellSnapshotCache from "./ShellSnapshotCache.ts";
import { selectArchivedThreads } from "./ShellCompaction.ts";
import { lostBackgroundWorkField, lostBackgroundWorkLabels } from "./ShellLostBackgroundWork.ts";
import { cancelledForUpdate } from "./RestartQueueHold.ts";
import { isDismissedAtTurnEnd, isDismissedTurnEndCard } from "./ClaudeFormResponses.ts";
import {
  parsePendingQuestionSource,
  pendingRequestPrompt,
  pendingRequestUnreadablePage,
} from "./pendingQuestionPrompt.ts";
import { reportGoesToParentAgent } from "./openDecisionNote.ts";
import {
  REPORT_BLOCKER_CARRY_SINCE,
  reportedBlockerState,
  isCoordinatorThread,
  storedBlockerVerdict,
} from "./reportedBlockerState.ts";
import {
  isBlockingRuntimeRequest,
  type PendingRequestSummary,
  withPendingRequestDetail,
} from "./blockingRuntimeRequest.ts";
import { summarizeTodoPlanPayload } from "@specweave-studio/shared/planProgress";
import {
  isThreadHistoryUserTurn,
  isThreadHistoryTurnStart,
  THREAD_HISTORY_MAX_RAW_TURNS,
  THREAD_HISTORY_PAGE_POLICY,
  THREAD_HISTORY_TURN_SNAPSHOT_ROW_LIMIT,
} from "./threadHistoryPaging.ts";

export class ProjectionStoreApplyEventError extends Schema.TaggedError<ProjectionStoreApplyEventError>()(
  "ProjectionStoreApplyEventError",
  {
    eventType: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `Failed to apply orchestration projection event ${this.eventType}.`;
  }
}

export class ProjectionStoreSetupError extends Schema.TaggedError<ProjectionStoreSetupError>()(
  "ProjectionStoreSetupError",
  {
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return "Failed to initialize orchestration projection store.";
  }
}

export class ProjectionStoreThreadNotFoundError extends Schema.TaggedError<ProjectionStoreThreadNotFoundError>()(
  "ProjectionStoreThreadNotFoundError",
  {
    threadId: ThreadId,
  },
) {
  override get message(): string {
    return `No orchestration projection exists for thread ${this.threadId}.`;
  }
}

export class ProjectionStoreReadError extends Schema.TaggedError<ProjectionStoreReadError>()(
  "ProjectionStoreReadError",
  {
    threadId: ThreadId,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `Failed to read orchestration projection for thread ${this.threadId}.`;
  }
}

export const ProjectionStoreV2Error = Schema.Union([
  ProjectionStoreSetupError,
  ProjectionStoreApplyEventError,
  ProjectionStoreThreadNotFoundError,
  ProjectionStoreReadError,
]);
export type ProjectionStoreV2Error = typeof ProjectionStoreV2Error.Type;

export type ProjectionRecoveryKind =
  | "deferred-resolutions"
  | "queued-runs"
  | "runtime"
  | "subagent-results"
  | "delegated-completions"
  // Latest run was stopped for a service update and has not been continued.
  | "update-interrupted"
  // A service update cancelled queued messages that the restart queues again.
  | "update-requeue"
  // Open provider-native subagent state: rows, items, or a child's runless root turn.
  | "stranded-subagents"
  // A roster of background work, or a settled latest run that lost some (see LostBackgroundWorkWake).
  | "lost-background-work";

/** Persisted state needed for limit recovery, without transcript or fork history. */
/** A pending request with the detail that tells whether it holds the thread. */
export type PendingLimitRecoveryRequest = NonNullable<
  OrchestrationV2ThreadShell["pendingRuntimeRequest"]
> &
  PendingRequestSummary;

export type ProjectionLimitRecoveryCandidate = Pick<
  OrchestrationV2ThreadShell,
  | "id"
  | "providerInstanceId"
  | "status"
  | "lastErrorClass"
  | "latestRunId"
  | "usageLimitResetAt"
  | "archivedAt"
  | "settledOverride"
  | "latestRunCompletedAt"
  | "updatedAt"
  | "limitRecovery"
  | "snoozedUntil"
> & {
  readonly pendingRuntimeRequest: PendingLimitRecoveryRequest | null;
  /** The model the stopped thread runs on, so a model weekly counts only for it. */
  readonly model?: string | undefined;
};

/** The thread fields pull request sync reads, for a thread with at least one link. */
export type ProjectionThreadPullRequests = Pick<
  OrchestrationV2AppThread,
  "id" | "projectId" | "lineage" | "settledOverride" | "settledAt" | "pullRequests"
>;

/** The thread fields a plan card needs to find its SpecWeave increment. */
export type ProjectionThreadSummary = Pick<
  OrchestrationV2AppThread,
  "id" | "projectId" | "title" | "branch" | "worktreePath"
>;

/**
 * Thread activity needed by settlement, without transcript or fork history.
 * Settlement always loads `latestUserAuthoredMessageAt`, so it is required here.
 */
export type ProjectionSettlementCandidate = Pick<
  OrchestrationV2ThreadShell,
  | "id"
  | "projectId"
  | "branch"
  | "worktreePath"
  | "pullRequests"
  | "linkedPullRequest"
  | "branchPullRequest"
  | "createdAt"
  | "updatedAt"
  | "archivedAt"
  | "settledOverride"
  | "pinnedAt"
  | "autoSettleDisabledAt"
  | "snoozedUntil"
  | "snoozedAt"
  | "latestRunId"
  | "latestRunRequestedAt"
  | "latestRunStartedAt"
  | "latestRunCompletedAt"
  | "latestUserMessageAt"
  | "status"
  | "activityRunStartedAt"
  | "activityRunStatus"
  | "pendingRuntimeRequest"
  | "pendingBackgroundTasks"
  | "reportedBlocker"
> &
  Pick<OrchestrationV2AppThread, "lifecycleReceipt"> & {
    readonly latestUserAuthoredMessageAt: DateTime.Utc | null;
  };

const ProjectionCheckpointContext = Schema.Struct({
  runs: Schema.Array(
    OrchestrationV2RunJsonSchema.mapFields(({ id, ordinal, status }) => ({ id, ordinal, status })),
  ),
  checkpointScopes: Schema.Array(
    OrchestrationV2CheckpointScopeJsonSchema.mapFields(({ id, runId, kind, cwd }) => ({
      id,
      runId,
      kind,
      cwd,
    })),
  ),
  checkpoints: Schema.Array(
    OrchestrationV2CheckpointJsonSchema.mapFields(
      ({ scopeId, runId, appRunOrdinal, status, ref, ordinalWithinScope, cwd }) => ({
        scopeId,
        runId,
        appRunOrdinal,
        status,
        ref,
        // Optional so callers that build a context by hand need not supply them.
        ordinalWithinScope: Schema.optional(ordinalWithinScope),
        cwd,
        // Paths only: the turn diff keeps the patch blocks of the files the card lists.
        files: Schema.optional(Schema.Array(Schema.Struct({ path: Schema.String }))),
      }),
    ),
  ),
});
export type ProjectionCheckpointContext = typeof ProjectionCheckpointContext.Type;
const decodeCheckpointContext = Schema.decodeUnknownEffect(ProjectionCheckpointContext);

interface CheckpointContextRow {
  readonly scopeId: string;
  readonly runId: string | null;
  readonly appRunOrdinal: number | null;
  readonly status: string;
  readonly ordinalWithinScope: number;
  readonly ref: string;
  readonly cwd: string | null;
  readonly filePaths: string | null;
}

/**
 * A checkpoint context row. A file list in an older or unexpected shape is left
 * out rather than read as empty, so the turn diff is never filtered to nothing.
 */
function checkpointContextFromRow({ cwd, filePaths, ...row }: CheckpointContextRow) {
  const paths: unknown = filePaths === null ? null : JSON.parse(filePaths);
  const files =
    Array.isArray(paths) && paths.every((path) => typeof path === "string")
      ? paths.map((path: string) => ({ path }))
      : undefined;
  return {
    ...row,
    ...(cwd === null ? {} : { cwd }),
    ...(files === undefined ? {} : { files }),
  };
}

/** Durable capture targets, without transcript or checkpoint file payloads. */
export interface ProjectionCheckpointCaptureContext {
  readonly run: OrchestrationV2Run | undefined;
  readonly rootNode: OrchestrationV2ExecutionNode | undefined;
  readonly scope: OrchestrationV2CheckpointScope | undefined;
  readonly providerThread: OrchestrationV2ProviderThread | undefined;
  readonly readyCheckpointOrdinals: ReadonlyArray<number>;
}

/** Exact durable targets used by interrupt, restart, and steering effects. */
export interface ProjectionProviderControlContext {
  readonly providerThread: OrchestrationV2ThreadProjection["providerThreads"][number] | undefined;
  readonly providerTurn: OrchestrationV2ProviderTurn | undefined;
  readonly attempt: OrchestrationV2ThreadProjection["attempts"][number] | undefined;
  readonly message: OrchestrationV2ConversationMessage | undefined;
  readonly run: OrchestrationV2Run | undefined;
}

export interface ProjectionProviderControlTarget {
  readonly providerThreadId: ProviderThreadId;
  readonly providerTurnId: ProviderTurnId;
  readonly attemptId?: RunAttemptId;
  readonly messageId?: MessageId;
}

export type ProjectionRuntimeRecoveryState = Pick<
  OrchestrationV2ThreadProjection,
  | "thread"
  | "runs"
  | "attempts"
  | "nodes"
  | "subagents"
  | "providerSessions"
  | "providerThreads"
  | "providerTurns"
  | "runtimeRequests"
  | "messages"
  | "turnItems"
>;

export type ProjectionPendingUserInputs = Pick<
  OrchestrationV2ThreadProjection,
  "runtimeRequests" | "nodes" | "turnItems"
>;

export type ProjectionThreadProviderContext = Pick<
  OrchestrationV2ThreadProjection,
  "thread" | "providerSessions" | "providerThreads"
>;
export interface ProjectionRuntimeResponseContext {
  readonly request: OrchestrationV2ThreadProjection["runtimeRequests"][number] | undefined;
  readonly node: OrchestrationV2ThreadProjection["nodes"][number] | undefined;
  readonly item: OrchestrationV2ThreadProjection["turnItems"][number] | undefined;
  readonly session: OrchestrationV2ThreadProjection["providerSessions"][number] | undefined;
}

export interface ProjectionRecordFilter {
  /** Restricts providerThreads only, within the existing ownership scope. */
  readonly providerThreadId?: ProviderThreadId;
  /** Restricts providerTurns only. An attempt can span multiple provider turns. */
  readonly providerTurnAttemptId?: RunAttemptId;
  readonly messageRoles?: ReadonlyArray<OrchestrationV2ConversationMessage["role"]>;
  readonly turnItemRunId?: RunId;
  readonly messageIds?: ReadonlyArray<MessageId>;
  readonly messageRunIds?: ReadonlyArray<RunId>;
  readonly turnItemRunIds?: ReadonlyArray<RunId | null>;
  readonly runIds?: ReadonlyArray<RunId>;
  readonly turnItemTypes?: ReadonlyArray<OrchestrationV2TurnItem["type"]>;
  readonly turnItemStatuses?: ReadonlyArray<OrchestrationV2TurnItem["status"]>;
  /** Restricts subagents only to rows linked to this child thread ID. */
  readonly subagentChildThreadId?: ThreadId;
  /** Restricts subagents only to rows with this origin. */
  readonly subagentOrigin?: OrchestrationV2Subagent["origin"];
}
export type ProjectionRecordField = Exclude<
  keyof OrchestrationV2ThreadProjection,
  "thread" | "updatedAt" | "visibleTurnItems"
>;
export type ProjectionRecords<K extends ProjectionRecordField> = Pick<
  OrchestrationV2ThreadProjection,
  "thread" | K
>;

export interface ProjectionTimelinePageOptions {
  readonly afterPosition?: number;
  /** Reads backward: the newest `limit` items before this position. */
  readonly beforePosition?: number;
  readonly itemId?: TurnItemId;
  readonly view?: "messages" | "activity";
  readonly limit: number;
}
export interface ProjectionTimelinePage {
  readonly items: ReadonlyArray<OrchestrationV2ProjectedTurnItem>;
  readonly totalItems: number;
  readonly hasMore: boolean;
  /** A backward read left older matching items before the page. */
  readonly hasEarlier?: boolean;
}

/** One page of a thread's visible items, forward from afterPosition or backward from beforePosition. */
export const selectTimelinePage = <Row extends { readonly position: number }>(
  matching: ReadonlyArray<Row>,
  options: ProjectionTimelinePageOptions,
): {
  readonly page: ReadonlyArray<Row>;
  readonly hasMore: boolean;
  readonly hasEarlier: boolean;
} => {
  if (options.beforePosition === undefined) {
    const page = matching.slice(0, options.limit);
    return { page, hasMore: matching.length > page.length, hasEarlier: false };
  }
  const before = options.beforePosition;
  const older = matching.filter((row) => row.position < before);
  const page = older.slice(Math.max(0, older.length - options.limit));
  const last = page.at(-1)?.position ?? before - 1;
  return {
    page,
    hasMore: matching.some((row) => row.position > last),
    hasEarlier: older.length > page.length,
  };
};

export interface ProjectionStoreV2Shape {
  readonly getThreadAttachmentIds: (
    threadId: ThreadId,
  ) => Effect.Effect<ReadonlyArray<string>, ProjectionStoreV2Error>;
  readonly getTimelinePage: (
    threadId: ThreadId,
    options: ProjectionTimelinePageOptions,
  ) => Effect.Effect<ProjectionTimelinePage, ProjectionStoreV2Error>;
  readonly getMessageCount: (threadId: ThreadId) => Effect.Effect<number, ProjectionStoreV2Error>;
  readonly getNextTurnItemOrdinal: (
    threadId: ThreadId,
  ) => Effect.Effect<number, ProjectionStoreV2Error>;
  /** One persisted turn item, or null when the thread has no such item. */
  readonly getTurnItem: (input: {
    readonly threadId: ThreadId;
    readonly itemId: TurnItemId;
  }) => Effect.Effect<OrchestrationV2TurnItem | null, ProjectionStoreV2Error>;
  readonly getThreadRecords: <K extends ProjectionRecordField>(
    threadId: ThreadId,
    fields: ReadonlyArray<K>,
    filter?: ProjectionRecordFilter,
  ) => Effect.Effect<ProjectionRecords<K>, ProjectionStoreV2Error>;

  readonly apply: (
    event: OrchestrationV2DomainEvent,
  ) => Effect.Effect<void, ProjectionStoreV2Error>;
  /**
   * `unsettledOnly` is for background sweeps, not clients: it skips settled
   * threads before any of their run, item or session rows are read.
   * `maxAgeMs` is for background sweeps too: they share one recent snapshot
   * (see ShellSnapshotCache.ts) instead of each scanning every thread.
   */
  readonly getShellSnapshot: (
    options?: ShellSnapshotCache.ShellSnapshotCacheOptions & {
      /** Select archive members for a compact client, without sharing a sweep snapshot. */
      readonly compactArchiveProjects?: ReadonlyArray<OrchestrationProjectShell>;
    },
  ) => Effect.Effect<OrchestrationV2ThreadShellSnapshot, ProjectionStoreV2Error>;
  /**
   * Projection writes applied so far in this process. A sweep that found
   * nothing compares it to skip the same read until something changes.
   * Test doubles may leave it out: every sweep then reads.
   */
  readonly writeCount?: Effect.Effect<number>;
  /**
   * Counts a projection write made without `apply` and without an event (a
   * retention purge), once it has committed: the next sweep reads every
   * thread instead of reusing or refreshing its snapshot. Test doubles may
   * leave it out.
   */
  readonly invalidateShellSnapshots?: Effect.Effect<void>;
  /**
   * Call after every write transaction that may have applied events ends
   * (committed or not). `apply` counts its write before the commit, so a
   * sweep read on another connection in between sees the database without
   * it; this marks such a read as older than the database. Test doubles may
   * leave it out.
   */
  readonly shellWritesCommitted?: Effect.Effect<void>;
  /**
   * How the sweep snapshots of this process were read: in full, or brought
   * up to date from the previous one. Test doubles may leave it out.
   */
  readonly shellSnapshotReadCounts?: Effect.Effect<
    ShellSnapshotCache.ShellSnapshotReadCounts & {
      /** Reused shells the refresh check found out of date (and replaced). */
      readonly drifted: number;
    }
  >;
  readonly getThreadShell: (
    threadId: ThreadId,
  ) => Effect.Effect<OrchestrationV2ThreadShell | null, ProjectionStoreV2Error>;
  /**
   * Title, branch and worktree of the listed threads that belong to
   * `projectId` and are not deleted, in one statement and no transaction.
   * Unknown ids are left out. Test doubles may leave it out: callers then
   * fall back to `getThreadShell`.
   */
  readonly getThreadSummaries?: (
    projectId: OrchestrationV2AppThread["projectId"],
    threadIds: ReadonlyArray<ThreadId>,
  ) => Effect.Effect<ReadonlyArray<ProjectionThreadSummary>, ProjectionStoreV2Error>;
  readonly getThread: (
    threadId: ThreadId,
  ) => Effect.Effect<OrchestrationV2AppThread, ProjectionStoreV2Error>;
  readonly getLimitRecoveryCandidates: (options: {
    readonly now: DateTime.Utc;
    readonly autoResume: boolean;
    readonly snooze: boolean;
  }) => Effect.Effect<ReadonlyArray<ProjectionLimitRecoveryCandidate>, ProjectionStoreV2Error>;
  /** Every candidate, or only `threadId` when a sweep checks one thread. */
  readonly getSettlementCandidates: (
    threadId?: ThreadId,
    options?: { readonly receiptsOnly: boolean },
  ) => Effect.Effect<ReadonlyArray<ProjectionSettlementCandidate>, ProjectionStoreV2Error>;
  /**
   * Active threads with pull request links, or only `threadId` when given.
   * Cleanup also needs archived links, after active ones as in a shell snapshot.
   * Neither mode reads deleted threads, runs, messages or turn items.
   */
  readonly getThreadsWithPullRequests: (
    threadId?: ThreadId,
    options?: { readonly includeArchived: boolean },
  ) => Effect.Effect<ReadonlyArray<ProjectionThreadPullRequests>, ProjectionStoreV2Error>;
  readonly getTurnStartContext: (
    threadId: ThreadId,
    runId: RunId,
  ) => Effect.Effect<
    Pick<
      OrchestrationV2ThreadProjection,
      | "thread"
      | "runs"
      | "attempts"
      | "nodes"
      | "subagents"
      | "providerSessions"
      | "providerThreads"
      | "providerTurns"
      | "messages"
      | "checkpointScopes"
      | "contextHandoffs"
      | "contextTransfers"
      | "turnItems"
    > & { readonly hasConversation: boolean },
    ProjectionStoreV2Error
  >;
  readonly getTurnStartHistory: (
    threadId: ThreadId,
    runIds?: ReadonlyArray<RunId>,
  ) => Effect.Effect<ReadonlyArray<OrchestrationV2TurnItem>, ProjectionStoreV2Error>;
  readonly getThreadProjection: (
    threadId: ThreadId,
  ) => Effect.Effect<OrchestrationV2ThreadProjection, ProjectionStoreV2Error>;
  readonly getRuntimeRecoveryProjection: (
    threadId: ThreadId,
  ) => Effect.Effect<ProjectionRuntimeRecoveryState, ProjectionStoreV2Error>;
  readonly getPendingNativeUserInputs: (
    threadId: ThreadId,
    providerTurnId: ProviderTurnId,
  ) => Effect.Effect<ProjectionPendingUserInputs, ProjectionStoreV2Error>;
  readonly getPlan: (
    threadId: ThreadId,
    planId: PlanId,
  ) => Effect.Effect<OrchestrationV2PlanArtifact | undefined, ProjectionStoreV2Error>;
  readonly hasUnpairedRunInterruptRequest: (
    threadId: ThreadId,
    requestId: TurnItemId,
    resultId: TurnItemId,
  ) => Effect.Effect<boolean, ProjectionStoreV2Error>;
  /**
   * Whether the projection already holds exactly this node. Adapters resend an
   * unchanged node with every tool or text update; storing it again only grows
   * the event log.
   */
  readonly isNodeStored: (
    node: OrchestrationV2ExecutionNode,
  ) => Effect.Effect<boolean, ProjectionStoreV2Error>;
  /**
   * The stored `updatedAt` (epoch milliseconds) of this item when the projection already holds it
   * with nothing else different (its ordinal is the one the position table
   * would give it again); null when anything else changed or it is new.
   */
  readonly getUnchangedTurnItemUpdatedAtMillis: (
    item: OrchestrationV2TurnItem,
  ) => Effect.Effect<number | null, ProjectionStoreV2Error>;
  readonly getRuntimeRequest: (
    threadId: ThreadId,
    requestId: RuntimeRequestId,
  ) => Effect.Effect<
    OrchestrationV2ThreadProjection["runtimeRequests"][number] | undefined,
    ProjectionStoreV2Error
  >;
  readonly getProviderControlContext: (
    threadId: ThreadId,
    target: ProjectionProviderControlTarget,
  ) => Effect.Effect<ProjectionProviderControlContext, ProjectionStoreV2Error>;
  readonly getRunningTurnContext: (
    threadId: ThreadId,
  ) => Effect.Effect<
    Pick<ProjectionProviderControlContext, "run" | "providerThread" | "providerTurn">,
    ProjectionStoreV2Error
  >;
  readonly getThreadProviderContext: (
    threadId: ThreadId,
    targetInstanceId?: ProviderInstanceId,
  ) => Effect.Effect<ProjectionThreadProviderContext, ProjectionStoreV2Error>;
  readonly getRuntimeResponseContext: (
    threadId: ThreadId,
    requestId: RuntimeRequestId,
  ) => Effect.Effect<ProjectionRuntimeResponseContext, ProjectionStoreV2Error>;
  readonly getCheckpointContext: (
    threadId: ThreadId,
  ) => Effect.Effect<ProjectionCheckpointContext, ProjectionStoreV2Error>;
  readonly getCheckpointCaptureContext: (
    threadId: ThreadId,
    target: { readonly runId: RunId; readonly scopeId: CheckpointScopeId },
  ) => Effect.Effect<ProjectionCheckpointCaptureContext, ProjectionStoreV2Error>;
  readonly getRunMessage: (
    threadId: ThreadId,
    runId: RunId,
  ) => Effect.Effect<OrchestrationV2ConversationMessage | undefined, ProjectionStoreV2Error>;
  readonly canStartQueuedRun: (
    threadId: ThreadId,
  ) => Effect.Effect<boolean, ProjectionStoreV2Error>;
  /** All threads visible in an unfiltered snapshot, including the archive. */
  readonly countThreads: () => Effect.Effect<number, ProjectionStoreV2Error>;
  /** Count of live threads that have an active run, active runless subagent turn, or runnable queued run. */
  readonly countActiveOrRunnableThreads: () => Effect.Effect<number, ProjectionStoreV2Error>;
  /** The thread's held queued runs, in queue order. */
  readonly getHeldQueuedRuns: (
    threadId: ThreadId,
  ) => Effect.Effect<ReadonlyArray<OrchestrationV2Run>, ProjectionStoreV2Error>;
  readonly getRecoveryThreadIds: (
    kind: ProjectionRecoveryKind,
    options?: {
      /** `lost-background-work`: the oldest run end still considered. Default: a day ago. */
      readonly since?: DateTime.Utc | undefined;
    },
  ) => Effect.Effect<ReadonlyArray<ThreadId>, ProjectionStoreV2Error>;
  readonly getUnreadableThreadIds: () => Effect.Effect<
    ReadonlyArray<ThreadId>,
    ProjectionStoreV2Error
  >;
  readonly getThreadSnapshot: (threadId: ThreadId) => Effect.Effect<
    {
      readonly schemaVersion: number;
      readonly snapshotSequence: number;
      readonly projection: OrchestrationV2ThreadProjection;
    },
    ProjectionStoreV2Error
  >;
  readonly getThreadSnapshotWindow: (
    threadId: ThreadId,
    options: {
      /** Row fallback for histories without turn starts. */
      readonly rowLimit: number;
      /** User-turn window, with extra anchors for the inclusive cursor and has-more check. */
      readonly userTurnLimit?: number | undefined;
      readonly anchorItemId?: TurnItemId | undefined;
      readonly anchorThreadId?: ThreadId | undefined;
      readonly requiredRunId?: RunId | undefined;
      /**
       * Cut a user turn longer than the turn row budget into pages. Without
       * it user turns stay whole, as older clients expect.
       */
      readonly boundLongTurns?: boolean | undefined;
    },
  ) => Effect.Effect<
    {
      readonly schemaVersion: number;
      readonly snapshotSequence: number;
      readonly projection: OrchestrationV2ThreadProjection;
      /**
       * The thread's newest user turn start, set only for a bounded window
       * without an anchor whose rows hold none (the inside of one long turn).
       */
      readonly latestUserTurnStart?: OrchestrationV2ProjectedTurnItem | null | undefined;
      /** Rows older than the window's first row stay in the store. */
      readonly olderRowsUnloaded?: boolean | undefined;
    },
    ProjectionStoreV2Error
  >;
}

export class ProjectionStoreV2 extends Context.Service<ProjectionStoreV2, ProjectionStoreV2Shape>()(
  "specweave-studio/orchestration-v2/ProjectionStore/ProjectionStoreV2",
) {}

export const ORCHESTRATION_V2_PROJECTION_SCHEMA_VERSION = 2;

function needsRecovery(
  projection: OrchestrationV2ThreadProjection,
  kind: ProjectionRecoveryKind,
): boolean {
  if (projection.thread.deletedAt !== null) return false;
  switch (kind) {
    case "queued-runs":
      return (
        projection.thread.archivedAt === null &&
        projection.runs.some((run) => run.status === "queued") &&
        !projection.runs.some((run) =>
          ["preparing", "starting", "running", "waiting"].includes(run.status),
        )
      );
    case "deferred-resolutions":
      return (
        projection.thread.deferredResolution != null &&
        projection.thread.deferredResolution.revoked !== true
      );
    case "delegated-completions":
      return projection.runs.some((run) => run.delegatedCompletion?.delivery != null);
    case "update-interrupted": {
      // Messages an update cancelled never started and keep their later ordinals.
      const latest = projection.runs.findLast(
        (run) => run.status !== "queued" && !cancelledForUpdate(run),
      );
      return (
        latest?.status === "interrupted" &&
        projection.turnItems.some(
          (item) =>
            item.runId === latest.id &&
            item.type === "run_interrupt_request" &&
            item.cause === "service_update",
        )
      );
    }
    case "update-requeue":
      return (
        projection.thread.archivedAt === null &&
        projection.runs.some((run) => run.status === "cancelled" && run.cancelledForUpdate === true)
      );
    case "subagent-results": {
      const parentThreadId = projection.thread.lineage.parentThreadId;
      return (
        projection.thread.lineage.relationshipToParent === "subagent" &&
        parentThreadId !== null &&
        projection.thread.forkedFrom?.type === "node" &&
        ["completed", "interrupted", "failed", "cancelled", "rolled_back"].includes(
          projection.runs.at(-1)?.status ?? "idle",
        ) &&
        !projection.contextTransfers.some(
          (transfer) =>
            transfer.type === "subagent_result" &&
            transfer.sourceThreadId === projection.thread.id &&
            transfer.targetThreadId === parentThreadId &&
            (transfer.sourcePoint.runId === undefined ||
              transfer.sourcePoint.runId === projection.runs.at(-1)?.id),
        )
      );
    }
    case "stranded-subagents":
      return (
        projection.subagents.some(
          (subagent) =>
            subagent.origin === "provider_native" &&
            ["pending", "running", "waiting"].includes(subagent.status),
        ) ||
        projection.turnItems.some(
          (item) =>
            item.type === "subagent" &&
            item.origin === "provider_native" &&
            ["pending", "running", "waiting"].includes(item.status),
        ) ||
        (projection.thread.lineage.relationshipToParent === "subagent" &&
          projection.nodes.some(
            (node) =>
              node.kind === "root_turn" &&
              node.runId === null &&
              ["pending", "running", "waiting"].includes(node.status),
          ))
      );
    case "lost-background-work": {
      const latest = projection.runs.reduce<(typeof projection.runs)[number] | undefined>(
        (found, run) =>
          run.status !== "rolled_back" && (found === undefined || run.ordinal > found.ordinal)
            ? run
            : found,
        undefined,
      );
      return (
        projection.providerThreads.some(
          (thread) =>
            thread.ownerNodeId === null && (thread.pendingBackgroundTasks?.length ?? 0) > 0,
        ) ||
        (latest !== undefined &&
          (((latest.status === "completed" || latest.status === "cancelled") &&
            (latest.restartCancelledBackgroundWork?.length ?? 0) > 0) ||
            (latest.status === "failed" &&
              latest.userMessageId.startsWith("message:restart-continuation:"))))
      );
    }
    case "runtime":
      return (
        projection.runs.some(
          (run) =>
            ["preparing", "starting", "running", "waiting"].includes(run.status) ||
            (run.status === "queued" && run.queueHeld !== true),
        ) ||
        projection.runtimeRequests.some((request) => request.status === "pending") ||
        projection.providerSessions.some(
          (session) => session.status !== "stopped" && session.status !== "error",
        ) ||
        projection.providerThreads.some(
          (thread) =>
            thread.status === "active" || (thread.pendingBackgroundTasks?.length ?? 0) > 0,
        ) ||
        projection.turnItems.some(
          (item) =>
            ["command_execution", "dynamic_tool", "subagent"].includes(item.type) &&
            ["pending", "running", "waiting"].includes(item.status) &&
            !projection.runs.some((run) => run.id === item.runId && run.status === "rolled_back"),
        )
      );
  }
}

/** The shell's held-queue count, omitted when nothing is held (as the SQL shell does). */
function heldQueuedCountField(runs: ReadonlyArray<OrchestrationV2Run>): {
  readonly heldQueuedCount?: number;
} {
  const heldQueuedCount = heldQueuedRunCount(runs);
  return heldQueuedCount > 0 ? { heldQueuedCount } : {};
}

function upsertById<T extends { readonly id: string }>(items: ReadonlyArray<T>, next: T): Array<T> {
  const index = items.findIndex((item) => item.id === next.id);
  if (index === -1) {
    return [...items, next];
  }

  const updated = [...items];
  updated[index] = next;
  return updated;
}

function upsertProviderTurn(
  turns: ReadonlyArray<OrchestrationV2ProviderTurn>,
  next: OrchestrationV2ProviderTurn,
): Array<OrchestrationV2ProviderTurn> {
  const current = turns.find((turn) => turn.id === next.id);
  return upsertById(turns, {
    ...next,
    ...((next.tokenUsage ?? current?.tokenUsage) === undefined
      ? {}
      : { tokenUsage: next.tokenUsage ?? current?.tokenUsage }),
  });
}

/** A stale run snapshot must not erase fields that other events recorded on the run. */
function preserveRunRecordedFields(
  current: OrchestrationV2Run | undefined,
  next: OrchestrationV2Run,
): OrchestrationV2Run {
  if (current === undefined) return next;
  return {
    ...next,
    ...(next.delegatedCompletion === undefined && current.delegatedCompletion !== undefined
      ? { delegatedCompletion: current.delegatedCompletion }
      : {}),
    ...(next.restartCancelledBackgroundWork === undefined &&
    current.restartCancelledBackgroundWork !== undefined
      ? { restartCancelledBackgroundWork: current.restartCancelledBackgroundWork }
      : {}),
    ...(next.promptSuggestion === undefined && current.promptSuggestion !== undefined
      ? { promptSuggestion: current.promptSuggestion }
      : {}),
  };
}

function preserveCompletionDelivery(
  current: OrchestrationV2Subagent | undefined,
  next: OrchestrationV2Subagent,
): OrchestrationV2Subagent {
  if (next.completionDelivery !== undefined || current?.completionDelivery === undefined) {
    return next;
  }
  return { ...next, completionDelivery: current.completionDelivery };
}

export function emptyProjection(
  event: Extract<OrchestrationV2DomainEvent, { readonly type: "thread.created" }>,
): OrchestrationV2ThreadProjection {
  return {
    thread: event.payload,
    runs: [],
    attempts: [],
    nodes: [],
    subagents: [],
    providerSessions: [],
    providerThreads: [],
    providerTurns: [],
    runtimeRequests: [],
    messages: [],
    plans: [],
    turnItems: [],
    checkpointScopes: [],
    checkpoints: [],
    contextHandoffs: [],
    contextTransfers: [],
    visibleTurnItems: [],
    updatedAt: event.occurredAt,
  };
}

// A future queued provider has a reserved thread record but is not active until delivery.
function isQueuedProviderThreadPlaceholder(providerThread: OrchestrationV2ProviderThread): boolean {
  return (
    providerThread.status === "not_loaded" &&
    providerThread.firstRunOrdinal === null &&
    providerThread.nativeThreadRef === null &&
    providerThread.providerSessionId === null
  );
}

export function applyToProjection(
  projection: OrchestrationV2ThreadProjection,
  event: OrchestrationV2DomainEvent,
): OrchestrationV2ThreadProjection {
  const base = {
    ...projection,
    thread: {
      ...projection.thread,
      updatedAt: event.occurredAt,
    },
    updatedAt: event.occurredAt,
  };

  switch (event.type) {
    case "thread.created":
    case "thread.archived":
    case "thread.unarchived":
    case "thread.deleted":
    case "thread.settled":
    case "thread.unsettled":
    case "thread.snoozed":
    case "thread.unsnoozed":
    case "thread.auto-settle-set":
    case "thread.pinned":
    case "thread.unpinned":
    case "thread.pin-reordered":
    case "thread.active-reordered":
    case "thread.metadata-updated":
    case "thread.pull-request-synced":
    case "thread.runtime-mode-updated":
    case "thread.interaction-mode-updated":
    case "thread.model-selection-updated":
    case "thread.provider-switched":
      return {
        ...base,
        thread: event.payload,
      };
    // Visited tracking is read state, not activity: skip the updatedAt bump so
    // viewing a thread does not surface it as recently active.
    case "thread.visited":
    case "thread.marked-unread":
      return {
        ...projection,
        thread: event.payload,
      };
    case "run.created":
    case "run.updated":
      return withLocalVisibleTurnItems({
        ...base,
        runs: upsertById(
          base.runs,
          preserveRunRecordedFields(
            base.runs.find((run) => run.id === event.payload.id),
            event.payload,
          ),
        ),
      });
    case "run.background-work-cancelled":
      return {
        ...base,
        runs: base.runs.map((run) =>
          run.id === event.payload.runId
            ? {
                ...run,
                restartCancelledBackgroundWork: event.payload.restartCancelledBackgroundWork,
              }
            : run,
        ),
      };
    case "run.prompt-suggested":
      return {
        ...base,
        runs: base.runs.map((run) =>
          run.id === event.payload.runId
            ? { ...run, promptSuggestion: event.payload.promptSuggestion }
            : run,
        ),
      };
    case "run-attempt.created":
    case "run-attempt.updated":
      return withLocalVisibleTurnItems({
        ...base,
        attempts: upsertById(base.attempts, event.payload),
      });
    case "node.updated":
      return {
        ...base,
        nodes: upsertById(base.nodes, event.payload),
      };
    case "subagent.updated":
      return {
        ...base,
        subagents: upsertById(
          base.subagents,
          preserveCompletionDelivery(
            base.subagents.find((task) => task.id === event.payload.id),
            event.payload,
          ),
        ),
      };
    case "provider-session.attached":
    case "provider-session.updated":
      return {
        ...base,
        providerSessions: upsertById(base.providerSessions, event.payload),
      };
    case "provider-session.detached":
      return {
        ...base,
        providerSessions: base.providerSessions.filter(
          (session) => session.id !== event.payload.providerSessionId,
        ),
      };
    case "provider-thread.updated":
      return {
        ...base,
        thread:
          event.payload.appThreadId === base.thread.id &&
          !isQueuedProviderThreadPlaceholder(event.payload)
            ? {
                ...base.thread,
                activeProviderThreadId: event.payload.id,
              }
            : base.thread,
        providerThreads: upsertById(base.providerThreads, event.payload),
      };
    case "provider-turn.updated":
      return {
        ...base,
        providerTurns: upsertProviderTurn(base.providerTurns, event.payload),
      };
    case "runtime-request.updated":
      return {
        ...base,
        runtimeRequests: upsertById(base.runtimeRequests, event.payload),
      };
    case "message.updated":
      return {
        ...base,
        messages: upsertById(base.messages, event.payload),
      };
    case "turn-item.updated":
      return withLocalVisibleTurnItems({
        ...base,
        turnItems: upsertById(base.turnItems, event.payload),
      });
    case "plan.updated":
      return {
        ...base,
        plans: upsertById(base.plans, event.payload),
      };
    case "checkpoint-scope.created":
      return {
        ...base,
        checkpointScopes: upsertById(base.checkpointScopes, event.payload),
      };
    case "checkpoint.captured":
      return {
        ...base,
        checkpoints: upsertById(base.checkpoints, event.payload),
      };
    case "checkpoint.rollback-requested":
      return base;
    case "context-handoff.updated":
      return {
        ...base,
        contextHandoffs: upsertById(base.contextHandoffs, event.payload),
      };
    case "context-transfer.created":
    case "context-transfer.updated":
      return {
        ...base,
        contextTransfers: upsertById(base.contextTransfers, event.payload),
      };
  }
}

/**
 * Replay state for entities whose persisted projection is shared across thread bindings.
 *
 * Provider sessions are process-scoped: one session row can be bound to several app
 * threads. Updating that row changes what every bound thread reads, even though the
 * application event itself belongs to one thread stream. Keeping the binding index here
 * makes in-memory replay match the normalized SQL projection without scanning every
 * thread for every session event.
 */
export interface ProjectionReplayState {
  readonly projections: Map<ThreadId, OrchestrationV2ThreadProjection>;
  readonly providerSessionThreadIds: Map<ProviderSessionId, ReadonlySet<ThreadId>>;
}

function makeProjectionReplayState(): ProjectionReplayState {
  return {
    projections: new Map(),
    providerSessionThreadIds: new Map(),
  };
}

function applyToProjectionReplayState(
  state: ProjectionReplayState,
  event: OrchestrationV2DomainEvent,
): boolean {
  if (event.type === "thread.created" && !state.projections.has(event.threadId)) {
    state.projections.set(event.threadId, emptyProjection(event));
    return true;
  }

  const current = state.projections.get(event.threadId);
  if (current === undefined) {
    return false;
  }

  let next = applyToProjection(current, event);
  if (event.type === "provider-session.updated") {
    const boundThreadIds = state.providerSessionThreadIds.get(event.payload.id);
    if (boundThreadIds?.has(event.threadId) !== true) {
      // The SQL projection updates the global session row but does not implicitly
      // create a thread binding for an update event.
      next = { ...next, providerSessions: current.providerSessions };
    }
  }
  state.projections.set(event.threadId, next);

  switch (event.type) {
    case "provider-session.attached": {
      const boundThreadIds = new Set(state.providerSessionThreadIds.get(event.payload.id) ?? []);
      boundThreadIds.add(event.threadId);
      state.providerSessionThreadIds.set(event.payload.id, boundThreadIds);
      for (const threadId of boundThreadIds) {
        if (threadId === event.threadId) continue;
        const projection = state.projections.get(threadId);
        if (projection === undefined) continue;
        state.projections.set(threadId, {
          ...projection,
          providerSessions: upsertById(projection.providerSessions, event.payload),
        });
      }
      break;
    }
    case "provider-session.updated": {
      const boundThreadIds = state.providerSessionThreadIds.get(event.payload.id) ?? [];
      for (const threadId of boundThreadIds) {
        if (threadId === event.threadId) continue;
        const projection = state.projections.get(threadId);
        if (projection === undefined) continue;
        state.projections.set(threadId, {
          ...projection,
          providerSessions: upsertById(projection.providerSessions, event.payload),
        });
      }
      break;
    }
    case "provider-session.detached": {
      const boundThreadIds = new Set(
        state.providerSessionThreadIds.get(event.payload.providerSessionId) ?? [],
      );
      boundThreadIds.delete(event.threadId);
      if (boundThreadIds.size === 0) {
        state.providerSessionThreadIds.delete(event.payload.providerSessionId);
      } else {
        state.providerSessionThreadIds.set(event.payload.providerSessionId, boundThreadIds);
      }
      break;
    }
  }

  return true;
}

/** Facts the window query reports beside its rows. */
type ThreadWindowReport = {
  /** Some segment left eligible rows older than its window in the store. */
  olderRowsUnloaded: boolean;
  /** The prompt of the newest user turn when that turn is longer than the window. */
  latestUserTurnStart: OrchestrationV2TurnItem | null;
  /** Rows loaded as dependencies of the window, outside its range. */
  readonly dependencyItemIds: Set<string>;
};

type WindowPayloadRow = {
  readonly payload_json: string | null;
  /** 0 window row, 1 newest long turn's prompt, 2 older rows remain. */
  readonly row_kind: number;
  readonly turn_item_id: string | null;
  /** 1 for an interrupt request kept only for a visible result's sake. */
  readonly dependency_only: number;
};

type PayloadRow = {
  readonly payload_json: string;
};

/** Threads read by one shell list statement; see `selectShellThreadRowPages`. */
const SHELL_THREAD_ROWS_PAGE_SIZE = 50;
/**
 * A sweep snapshot whose event tail is longer than this is read in full
 * rather than refreshed (see `refreshShellSnapshot`).
 */
const SHELL_REFRESH_MAX_TAIL_EVENTS = 20_000;
/** Reused shells a refresh reads again to check them, at most once per interval. */
const SHELL_REFRESH_VERIFY_SLICE = 64;
const SHELL_REFRESH_VERIFY_INTERVAL_MS = 30_000;
/**
 * How long a thread that lost a provider thread or subagent row to another
 * thread is rebuilt by every refresh. Its event names only the new owner, so
 * the tail cannot show it. Twice the full read ceiling: every snapshot read
 * before the move has been replaced by a full read by then.
 */
const SHELL_MOVED_ROW_OWNER_MS = 2 * ShellSnapshotCache.REFRESH_BASE_MAX_AGE_MS;

const sameThreadShell = Schema.toEquivalence(OrchestrationV2ThreadShellSchema);
// Cold archived histories are expensive even after selection. Keep the
// event loop available for input while the compact snapshot is assembled.
const COMPACT_ARCHIVE_PAGE_SIZE = 6;

function compactArchiveProjects(
  options: Parameters<ProjectionStoreV2Shape["getShellSnapshot"]>[0],
) {
  return options?.location === "archive" && !options.unsettledOnly && options.maxAgeMs === undefined
    ? options.compactArchiveProjects
    : undefined;
}

/** Bound synchronous transfer and latest-run lookups during recovery. */
const RECOVERY_THREAD_PAGE_SIZE = 128;

type ShellThreadRow = {
  readonly running_model_json: string | null;
  readonly fallback_pairing_json: string | null;
  readonly thread_id: string;
  readonly payload_json: string;
  readonly forked_from_run_source_thread_id: string | null;
  readonly latest_run_id: string | null;
  readonly latest_run_status: string | null;
  readonly latest_run_requested_at: string | null;
  readonly latest_run_started_at: string | null;
  readonly latest_run_completed_at: string | null;
  readonly active_run_id: string | null;
  readonly active_run_activity_at?: string | null;
  readonly activity_run_status: string | null;
  readonly activity_run_started_at: string | null;
  readonly last_error: string | null;
  readonly terminal_failure_payload_json: string | null;
  readonly blocking_run_id: string | null;
  readonly blocking_run_requested_at: string | null;
  readonly blocking_run_started_at: string | null;
  readonly blocking_run_completed_at: string | null;
  readonly blocking_failure_payload_json: string | null;
  readonly native_subagent_status: OrchestrationV2Subagent["status"] | null;
  readonly native_subagent_completed_at: string | null;
  readonly pending_request_payload_json: string | null;
  readonly pending_question_json: string | null;
  readonly pending_secret_request_payload_json: string | null;
  readonly latest_user_message_at: string | null;
  readonly latest_user_authored_message_at: string | null;
  readonly latest_assistant_message_at: string | null;
  readonly latest_assistant_text: string | null;
  readonly blocker_verdict_message_at: string | null;
  readonly blocker_verdict_text: string | null;
  readonly has_actionable_proposed_plan: number;
  readonly latest_todo_plan_json: string | null;
  readonly item_count: number;
  readonly runless_item_count: number;
  readonly held_queued_count: number;
  /** JSON of the newest run's lost background work; see lostBackgroundWorkField. */
  readonly lost_background_work_json?: string | null;
};

type ShellRunRow = {
  readonly thread_id: string;
  readonly run_id: string;
  readonly ordinal: number;
};

type SettlementThreadRow = Pick<
  ShellThreadRow,
  | "thread_id"
  | "payload_json"
  | "latest_run_id"
  | "latest_run_status"
  | "latest_run_requested_at"
  | "latest_run_started_at"
  | "latest_run_completed_at"
  | "latest_user_message_at"
  | "latest_user_authored_message_at"
  | "latest_assistant_message_at"
  | "latest_assistant_text"
  | "blocker_verdict_message_at"
  | "blocker_verdict_text"
>;

type ShellRunItemCountRow = {
  readonly thread_id: string;
  readonly run_id: string;
  readonly item_count: number;
};

const encodeIdList = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));
const decodeLostBackgroundWork = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Array(Schema.Struct({ label: Schema.String }))),
);

const encodeThreadPayload = Schema.encodeEffect(
  Schema.fromJsonString(OrchestrationV2AppThreadJsonSchema),
);
// The codec of the thread payload's `updatedAt`, so a touch writes the very
// string a full payload encode would.
const encodeThreadUpdatedAt = Schema.encodeSync(
  OrchestrationV2AppThreadJsonSchema.fields.updatedAt,
);
const encodeRunPayload = Schema.encodeEffect(Schema.fromJsonString(OrchestrationV2RunJsonSchema));
const encodeRestartCancelledBackgroundWork = Schema.encodeEffect(
  Schema.fromJsonString(OrchestrationV2RunJsonSchema.fields.restartCancelledBackgroundWork),
);
const encodePromptSuggestion = Schema.encodeEffect(
  Schema.fromJsonString(OrchestrationV2PromptSuggestion),
);
const encodeRunAttemptPayload = Schema.encodeEffect(
  Schema.fromJsonString(OrchestrationV2RunAttemptJsonSchema),
);
const encodeNodePayload = Schema.encodeEffect(
  Schema.fromJsonString(OrchestrationV2ExecutionNodeJsonSchema),
);
const encodeSubagentPayload = Schema.encodeEffect(
  Schema.fromJsonString(OrchestrationV2SubagentJsonSchema),
);
const encodeProviderSessionPayload = Schema.encodeEffect(
  Schema.fromJsonString(OrchestrationV2ProviderSessionJsonSchema),
);
const encodeProviderThreadPayload = Schema.encodeEffect(
  Schema.fromJsonString(OrchestrationV2ProviderThreadJsonSchema),
);
const encodeProviderTurnPayload = Schema.encodeEffect(
  Schema.fromJsonString(OrchestrationV2ProviderTurnJsonSchema),
);
const encodeRuntimeRequestPayload = Schema.encodeEffect(
  Schema.fromJsonString(OrchestrationV2RuntimeRequestJsonSchema),
);
const encodeMessagePayload = Schema.encodeEffect(
  Schema.fromJsonString(OrchestrationV2ConversationMessageJsonSchema),
);
const encodePlanPayload = Schema.encodeEffect(
  Schema.fromJsonString(OrchestrationV2PlanArtifactSchema),
);
const encodeTurnItemPayload = Schema.encodeEffect(
  Schema.fromJsonString(OrchestrationV2TurnItemJsonSchema),
);
const encodeCheckpointScopePayload = Schema.encodeEffect(
  Schema.fromJsonString(OrchestrationV2CheckpointScopeJsonSchema),
);
const encodeCheckpointPayload = Schema.encodeEffect(
  Schema.fromJsonString(OrchestrationV2CheckpointJsonSchema),
);
const encodeContextHandoffPayload = Schema.encodeEffect(
  Schema.fromJsonString(OrchestrationV2ContextHandoffJsonSchema),
);
const encodeContextTransferPayload = Schema.encodeEffect(
  Schema.fromJsonString(OrchestrationV2ContextTransferJsonSchema),
);

const decodeThreadPayload = Schema.decodeUnknownEffect(
  Schema.fromJsonString(OrchestrationV2AppThreadJsonSchema),
);
const decodeRunPayload = Schema.decodeUnknownEffect(
  Schema.fromJsonString(OrchestrationV2RunJsonSchema),
);
const decodeRunAttemptPayload = Schema.decodeUnknownEffect(
  Schema.fromJsonString(OrchestrationV2RunAttemptJsonSchema),
);
const decodeNodePayload = Schema.decodeUnknownEffect(
  Schema.fromJsonString(OrchestrationV2ExecutionNodeJsonSchema),
);
const decodeSubagentPayload = Schema.decodeUnknownEffect(
  Schema.fromJsonString(OrchestrationV2SubagentJsonSchema),
);
const decodeProviderSessionPayload = Schema.decodeUnknownEffect(
  Schema.fromJsonString(OrchestrationV2ProviderSessionJsonSchema),
);
const decodeProviderThreadPayload = Schema.decodeUnknownEffect(
  Schema.fromJsonString(OrchestrationV2ProviderThreadJsonSchema),
);
const decodeProviderTurnPayload = Schema.decodeUnknownEffect(
  Schema.fromJsonString(OrchestrationV2ProviderTurnJsonSchema),
);
const decodeRuntimeRequestPayload = Schema.decodeUnknownEffect(
  Schema.fromJsonString(OrchestrationV2RuntimeRequestJsonSchema),
);
const decodeMessagePayload = Schema.decodeUnknownEffect(
  Schema.fromJsonString(OrchestrationV2ConversationMessageJsonSchema),
);
const decodePlanArtifact = Schema.decodeUnknownEffect(OrchestrationV2PlanArtifactSchema);
const decodePlanPayload = (json: string) => decodePlanArtifact(parseEncodedPayload(json));
const decodeTurnItemPayload = Schema.decodeUnknownEffect(
  Schema.fromJsonString(OrchestrationV2TurnItemJsonSchema),
);
const decodeCheckpointScopePayload = Schema.decodeUnknownEffect(
  Schema.fromJsonString(OrchestrationV2CheckpointScopeJsonSchema),
);
const decodeCheckpointPayload = Schema.decodeUnknownEffect(
  Schema.fromJsonString(OrchestrationV2CheckpointJsonSchema),
);
const decodeContextHandoffPayload = Schema.decodeUnknownEffect(
  Schema.fromJsonString(OrchestrationV2ContextHandoffJsonSchema),
);
const decodeContextTransferPayload = Schema.decodeUnknownEffect(
  Schema.fromJsonString(OrchestrationV2ContextTransferJsonSchema),
);

const isProjectionStoreThreadNotFoundError = Schema.is(ProjectionStoreThreadNotFoundError);
const isProjectionStoreReadError = Schema.is(ProjectionStoreReadError);

/**
 * The stored item's `updatedAt` in epoch milliseconds when two encoded items
 * differ in nothing else, or null. Encoded timestamps have one length, so a length mismatch
 * settles most changes without parsing either payload.
 */
function storedUpdatedAtIfOnlyTimeChanged(storedJson: string, nextJson: string): number | null {
  if (storedJson.length !== nextJson.length) return null;
  const stored = parseEncodedPayload(storedJson);
  const storedUpdatedAt = typeof stored.updatedAt === "string" ? stored.updatedAt : null;
  if (storedUpdatedAt === null) return null;
  if (storedJson !== nextJson) {
    const next = parseEncodedPayload(nextJson);
    stored.updatedAt = null;
    next.updatedAt = null;
    if (JSON.stringify(stored) !== JSON.stringify(next)) return null;
  }
  const parsed = DateTime.make(storedUpdatedAt);
  return Option.isSome(parsed) ? DateTime.toEpochMillis(parsed.value) : null;
}

function parseEncodedPayload(json: string): Record<string, unknown> {
  return JSON.parse(json) as Record<string, unknown>;
}

function stringField(payload: Record<string, unknown>, field: string): string {
  const value = payload[field];
  return typeof value === "string" ? value : String(value);
}

function nullableStringField(payload: Record<string, unknown>, field: string): string | null {
  const value = payload[field];
  if (value === null || value === undefined) {
    return null;
  }
  return typeof value === "string" ? value : String(value);
}

function booleanInt(value: boolean): 0 | 1 {
  return value ? 1 : 0;
}

const decodeRows =
  <A, E>(decode: (json: string) => Effect.Effect<A, E>, threadId: ThreadId) =>
  (rows: ReadonlyArray<PayloadRow>): Effect.Effect<Array<A>, ProjectionStoreReadError> =>
    Effect.forEach(rows, (row) => decode(row.payload_json)).pipe(
      Effect.mapError(
        (cause) =>
          new ProjectionStoreReadError({
            threadId,
            cause,
          }),
      ),
    );

function messageIdForTurnItem(item: OrchestrationV2TurnItem): string | null {
  switch (item.type) {
    case "user_message":
    case "assistant_message":
      return item.messageId;
    default:
      return null;
  }
}

function sortMessagesByTurnItemOrder(
  messages: ReadonlyArray<OrchestrationV2ConversationMessage>,
  turnItems: ReadonlyArray<OrchestrationV2TurnItem>,
  messageOrdinals = new Map<string, number>(),
): Array<OrchestrationV2ConversationMessage> {
  for (const turnItem of turnItems) {
    const messageId = messageIdForTurnItem(turnItem);
    if (messageId === null) {
      continue;
    }
    const existing = messageOrdinals.get(messageId);
    if (existing === undefined || turnItem.ordinal < existing) {
      messageOrdinals.set(messageId, turnItem.ordinal);
    }
  }

  return messages.toSorted((left, right) => {
    const leftOrdinal = messageOrdinals.get(left.id) ?? Number.MAX_SAFE_INTEGER;
    const rightOrdinal = messageOrdinals.get(right.id) ?? Number.MAX_SAFE_INTEGER;
    if (leftOrdinal !== rightOrdinal) {
      return leftOrdinal - rightOrdinal;
    }

    const leftCreatedAt = DateTime.toEpochMillis(left.createdAt);
    const rightCreatedAt = DateTime.toEpochMillis(right.createdAt);
    if (leftCreatedAt !== rightCreatedAt) {
      return leftCreatedAt - rightCreatedAt;
    }

    return left.id.localeCompare(right.id);
  });
}

function activeLocalTurnItems(
  projection: OrchestrationV2ThreadProjection,
): Array<OrchestrationV2ProjectedTurnItem> {
  return projection.turnItems
    .filter((item) =>
      isOrchestrationV2TurnItemVisible({
        item,
        runs: projection.runs,
        attempts: projection.attempts,
        items: projection.turnItems,
      }),
    )
    .map((item, position) => ({
      position,
      visibility: "local" as const,
      sourceThreadId: item.threadId,
      sourceItemId: item.id,
      item,
    }));
}

function localVisibleTurnItems(
  projection: OrchestrationV2ThreadProjection,
): Array<OrchestrationV2ProjectedTurnItem> {
  return activeLocalTurnItems(projection);
}

function inheritedVisibleTurnItemsFromLocalItems(
  items: ReadonlyArray<OrchestrationV2TurnItem>,
): Array<Omit<OrchestrationV2ProjectedTurnItem, "position">> {
  return items.map((item) => ({
    visibility: "inherited" as const,
    sourceThreadId: item.threadId,
    sourceItemId: item.id,
    item,
  }));
}

function withLocalVisibleTurnItems(
  projection: OrchestrationV2ThreadProjection,
): OrchestrationV2ThreadProjection {
  return {
    ...projection,
    visibleTurnItems: localVisibleTurnItems(projection),
  };
}

function renumberVisibleTurnItems(
  rows: ReadonlyArray<Omit<OrchestrationV2ProjectedTurnItem, "position">>,
): Array<OrchestrationV2ProjectedTurnItem> {
  return rows.map((row, position) => ({ ...row, position }));
}

function makeForkMarkerTurnItem(input: {
  readonly targetProjection: Pick<OrchestrationV2ThreadProjection, "thread">;
  readonly sourceThreadId: ThreadId;
  readonly sourceRunId: NonNullable<OrchestrationV2TurnItem["runId"]>;
}): Extract<OrchestrationV2TurnItem, { type: "fork" }> {
  const createdAt = input.targetProjection.thread.createdAt;
  return {
    id: TurnItemId.make(`turn-item:fork:${input.targetProjection.thread.id}`),
    threadId: input.targetProjection.thread.id,
    runId: null,
    nodeId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 0,
    status: "completed",
    title: "Forked from conversation",
    startedAt: null,
    completedAt: createdAt,
    updatedAt: createdAt,
    type: "fork",
    source: { type: "run", threadId: input.sourceThreadId, runId: input.sourceRunId },
    targetThreadId: input.targetProjection.thread.id,
  };
}

export function isTurnItemAtOrBeforeRun(input: {
  readonly historyOrigin: OrchestrationV2ThreadProjection["thread"]["historyOrigin"];
  readonly continuationOrigin?: OrchestrationV2ThreadProjection["thread"]["continuationOrigin"];
  readonly itemRunId: OrchestrationV2TurnItem["runId"];
  readonly runOrdinalById: ReadonlyMap<NonNullable<OrchestrationV2TurnItem["runId"]>, number>;
  readonly sourceRunOrdinal: number;
}): boolean {
  if (input.itemRunId === null) {
    return hasRunlessHistory(input);
  }
  const ordinal = input.runOrdinalById.get(input.itemRunId);
  return ordinal !== undefined && ordinal <= input.sourceRunOrdinal;
}

function visibleTurnItemsThroughRun(input: {
  readonly sourceProjection: OrchestrationV2ThreadProjection;
  readonly sourceRunId: NonNullable<OrchestrationV2TurnItem["runId"]>;
}): Array<Omit<OrchestrationV2ProjectedTurnItem, "position">> {
  const sourceRun = input.sourceProjection.runs.find((run) => run.id === input.sourceRunId);
  if (sourceRun === undefined) {
    return [];
  }

  const runOrdinalById = new Map(input.sourceProjection.runs.map((run) => [run.id, run.ordinal]));
  const inheritedPrefix = input.sourceProjection.visibleTurnItems
    .filter(
      (row) => row.item.threadId !== input.sourceProjection.thread.id || row.item.type === "fork",
    )
    .map((row) => ({
      visibility: "inherited" as const,
      sourceThreadId: row.sourceThreadId,
      sourceItemId: row.sourceItemId,
      item: row.item,
    }));
  const localPrefix = inheritedVisibleTurnItemsFromLocalItems(
    input.sourceProjection.turnItems.filter((item) => {
      if (
        isOrchestrationV2SupersededInterrupt({
          item,
          attempts: input.sourceProjection.attempts,
          items: input.sourceProjection.turnItems,
        })
      ) {
        return false;
      }
      return isTurnItemAtOrBeforeRun({
        historyOrigin: input.sourceProjection.thread.historyOrigin,
        continuationOrigin: input.sourceProjection.thread.continuationOrigin,
        itemRunId: item.runId,
        runOrdinalById,
        sourceRunOrdinal: sourceRun.ordinal,
      });
    }),
  );

  return [...inheritedPrefix, ...localPrefix];
}

function buildVisibleTurnItems(input: {
  readonly projection: OrchestrationV2ThreadProjection;
  readonly sourceProjection: OrchestrationV2ThreadProjection | null;
}): Array<OrchestrationV2ProjectedTurnItem> {
  const forkedFrom = input.projection.thread.forkedFrom;
  if (forkedFrom?.type !== "run" || input.sourceProjection === null) {
    return localVisibleTurnItems(input.projection);
  }

  const inherited = visibleTurnItemsThroughRun({
    sourceProjection: input.sourceProjection,
    sourceRunId: forkedFrom.runId,
  });
  const markerItem = makeForkMarkerTurnItem({
    targetProjection: input.projection,
    sourceThreadId: forkedFrom.threadId,
    sourceRunId: forkedFrom.runId,
  });
  const local = activeLocalTurnItems(input.projection).map((row) => ({
    visibility: "local" as const,
    sourceThreadId: row.sourceThreadId,
    sourceItemId: row.sourceItemId,
    item: row.item,
  }));

  return renumberVisibleTurnItems([
    ...inherited,
    {
      visibility: "synthetic",
      sourceThreadId: forkedFrom.threadId,
      sourceItemId: markerItem.id,
      item: markerItem,
    },
    ...local,
  ]);
}

/** A secret or access card still waiting on the person, in a run that has not ended. */
const isPendingPersonCard = (item: OrchestrationV2TurnItem, liveRunIds: ReadonlySet<RunId>) =>
  (item.type === "secret_request" || item.type === "access_request") &&
  item.status === "waiting" &&
  item.runId !== null &&
  liveRunIds.has(item.runId);

/** The cards above in a thread, which the shell stands in as its pending request. */
export const pendingPersonCardCount = (
  projection: Pick<OrchestrationV2ThreadProjection, "runs" | "turnItems">,
): number => {
  const liveRunIds = new Set(projection.runs.filter(isActivityRunForShell).map((run) => run.id));
  return projection.turnItems.filter((item) => isPendingPersonCard(item, liveRunIds)).length;
};

/**
 * An agent waiting on a secret or on access is waiting on the user just like
 * a question, so the shell reports it as a pending request. Secret requests have no
 * runtime request of their own; this stands one in for the shell summary
 * only, keyed by the card's turn item.
 */
function secretRequestAsPendingInput(item: OrchestrationV2TurnItem | null):
  | (OrchestrationV2ThreadProjection["runtimeRequests"][number] & {
      readonly secretRequest?: true;
    })
  | null {
  if (
    (item?.type !== "secret_request" && item?.type !== "access_request") ||
    item.nodeId === null
  ) {
    return null;
  }
  return {
    id: RuntimeRequestId.make(item.id),
    nodeId: item.nodeId,
    providerTurnId: item.providerTurnId,
    nativeRequestRef: null,
    // An access card is an approval; a secret card is a question.
    kind: item.type === "access_request" ? "permission" : "user_input",
    status: "pending",
    responseCapability: { type: "message" },
    createdAt: item.startedAt ?? item.updatedAt,
    resolvedAt: null,
    ...(item.type === "secret_request" ? { secretRequest: true as const } : {}),
    ...(item.type === "access_request"
      ? {
          access: {
            accessTitle: item.accessTitle,
            reason: item.reason,
            subjects: item.subjects.map((subject) => ({
              kind: subject.kind,
              label: subject.label,
              ...(subject.hostLabel === undefined ? {} : { hostLabel: subject.hostLabel }),
            })),
          },
        }
      : {}),
  };
}

/** Node statuses of a live runless root turn, as the shell's activity status. */
function runlessTurnActivityStatus(status: string): ShellActivityRunStatus | null {
  switch (status) {
    case "pending":
      return "starting";
    case "running":
    case "waiting":
      return status;
    default:
      return null;
  }
}

/**
 * Provider-native subagent threads never get app runs: their work is a runless
 * root turn whose status follows the subagent. The shell reports that turn the
 * way it reports a run, so thread lists show the subagent working while it works.
 */
function runlessSubagentActivity(projection: OrchestrationV2ThreadProjection): {
  readonly status: ShellActivityRunStatus;
  readonly startedAt: DateTime.Utc | null;
} | null {
  if (!isProviderNativeSubagentThread(projection.thread)) return null;
  const node = projection.nodes.findLast(
    (candidate) => candidate.kind === "root_turn" && candidate.runId === null,
  );
  const status = node === undefined ? null : runlessTurnActivityStatus(node.status);
  return status === null || node === undefined ? null : { status, startedAt: node.startedAt };
}

function lifecycleSummaryField(
  thread: Pick<OrchestrationV2ThreadProjection["thread"], "lifecycleReceipt" | "lifecycleRevision">,
): Pick<OrchestrationV2ThreadShell, "lifecycleSummary"> {
  const summary = summarizeLifecycleReceipt(thread.lifecycleReceipt, thread.lifecycleRevision);
  return summary === null ? {} : { lifecycleSummary: summary };
}

export function threadShellFromProjection(
  projection: OrchestrationV2ThreadProjection,
  nativeSubagent: Pick<OrchestrationV2Subagent, "status" | "completedAt"> | null = null,
): OrchestrationV2ThreadShell {
  const providerSession =
    projection.providerSessions
      .filter((session) => session.providerInstanceId === projection.thread.providerInstanceId)
      .toSorted(
        (left, right) =>
          DateTime.toEpochMillis(right.updatedAt) - DateTime.toEpochMillis(left.updatedAt),
      )[0] ?? null;
  const latestRun =
    usageLimitRunPresentedAsLatest(
      projection.runs,
      projection.turnItems,
      providerSession?.lastError ?? null,
    ) ?? latestUnheldRun(projection.runs);
  const activeRun =
    projection.runs
      .filter(isInterruptibleRunForShell)
      .toSorted((left, right) => right.ordinal - left.ordinal)[0] ?? null;
  const activityRun =
    projection.runs
      .filter(isActivityRunForShell)
      .toSorted((left, right) => right.ordinal - left.ordinal)[0] ?? null;
  const subagentActivity = activityRun === null ? runlessSubagentActivity(projection) : null;
  const liveRunIds = new Set(projection.runs.filter(isActivityRunForShell).map((run) => run.id));
  const pendingRuntimeRequest =
    projection.runtimeRequests
      .filter(
        (request) =>
          request.status === "pending" &&
          !answeredRuntimeRequestCopy(request, projection.runtimeRequests) &&
          !supersededMessageUserInputRequest(request, {
            runs: projection.runs,
            nodes: projection.nodes,
            runtimeRequests: projection.runtimeRequests,
          }),
      )
      .toSorted(
        (left, right) =>
          DateTime.toEpochMillis(right.createdAt) - DateTime.toEpochMillis(left.createdAt),
      )[0] ??
    secretRequestAsPendingInput(
      projection.turnItems
        .filter((item) => isPendingPersonCard(item, liveRunIds))
        .toSorted(
          (left, right) =>
            DateTime.toEpochMillis(right.updatedAt) - DateTime.toEpochMillis(left.updatedAt),
        )[0] ?? null,
    );
  const userMessages = projection.messages
    .filter((message) => message.role === "user")
    .toSorted(
      (left, right) =>
        DateTime.toEpochMillis(right.updatedAt) - DateTime.toEpochMillis(left.updatedAt),
    );
  const latestUserMessage = userMessages[0] ?? null;
  // Newest first, with the id breaking a tie the way the list queries do
  // (`created_at DESC, message_id DESC`), so both pick the same report.
  const assistantMessages = projection.messages
    .filter((message) => message.role === "assistant" && !message.streaming)
    .toSorted(
      (left, right) =>
        DateTime.toEpochMillis(right.createdAt) - DateTime.toEpochMillis(left.createdAt) ||
        (String(right.id) > String(left.id) ? 1 : String(right.id) < String(left.id) ? -1 : 0),
    );
  const latestAssistantMessage = assistantMessages[0] ?? null;
  const blockerVerdictMessage = newestBlockerVerdictMessage(assistantMessages);
  const pendingBackgroundTasks = derivePendingBackgroundWork({
    latestRun,
    providerThreads: projection.providerThreads,
    turnItems: projection.turnItems,
    activeProviderThreadId: projection.thread.activeProviderThreadId,
    runs: projection.runs,
    pullRequests: projection.thread.pullRequests,
  });
  const activeWork = deriveActiveRunWork<DateTime.Utc, OrchestrationV2TurnItem>({
    activeRunId: activeRun?.id ?? null,
    turnItems: projection.turnItems,
    toMillis: DateTime.toEpochMillis,
  });
  let latestActiveRunItemAt: DateTime.Utc | null = null;
  for (const item of projection.turnItems) {
    if (activeRun === null || item.runId !== activeRun.id) continue;
    if (
      latestActiveRunItemAt === null ||
      DateTime.toEpochMillis(item.updatedAt) > DateTime.toEpochMillis(latestActiveRunItemAt)
    )
      latestActiveRunItemAt = item.updatedAt;
  }
  const modelRun = projection.runs
    .filter(
      (run) =>
        ["preparing", "queued", "starting", "running", "waiting"].includes(run.status) &&
        run.queueHeld !== true,
    )
    .toSorted(
      (a, b) =>
        Number(a.status === "queued") - Number(b.status === "queued") || b.ordinal - a.ordinal,
    )[0];
  return {
    createdBy: projection.thread.createdBy,
    creationSource: projection.thread.creationSource,
    id: projection.thread.id,
    projectId: projection.thread.projectId,
    title: projection.thread.title,
    providerInstanceId: projection.thread.providerInstanceId,
    modelSelection: projection.thread.modelSelection,
    runtimeMode: projection.thread.runtimeMode,
    interactionMode: projection.thread.interactionMode,
    branch: projection.thread.branch,
    worktreePath: projection.thread.worktreePath,
    pullRequests: threadPullRequestsOf(projection.thread),
    ...(projection.thread.linkedPullRequest === undefined
      ? {}
      : { linkedPullRequest: projection.thread.linkedPullRequest }),
    ...(projection.thread.branchPullRequest === undefined
      ? {}
      : { branchPullRequest: projection.thread.branchPullRequest }),
    ...(projection.thread.activeOrderKey === undefined
      ? {}
      : { activeOrderKey: projection.thread.activeOrderKey }),
    lineage: projection.thread.lineage,
    forkedFrom: projection.thread.forkedFrom,
    ...(projection.thread.movedTo == null ? {} : { movedTo: projection.thread.movedTo }),
    ...(projection.thread.movedFrom == null ? {} : { movedFrom: projection.thread.movedFrom }),
    ...threadExecutionSummary(projection.thread),
    activeProviderThreadId: projection.thread.activeProviderThreadId,
    ...(projection.thread.historyOrigin === undefined
      ? {}
      : { historyOrigin: projection.thread.historyOrigin }),
    ...(projection.thread.continuationOrigin === undefined
      ? {}
      : { continuationOrigin: projection.thread.continuationOrigin }),
    ...(projection.thread.origin === undefined ? {} : { origin: projection.thread.origin }),
    latestRunId: latestRun?.id ?? null,
    latestRunRequestedAt: latestRun?.requestedAt ?? null,
    latestRunStartedAt: latestRun?.startedAt ?? null,
    latestRunCompletedAt: latestRun?.completedAt ?? null,
    modelIdentity: (() => {
      const pairing = limitFallbackPairing(
        projection.messages,
        projection.runs,
        projection.thread.modelSelection,
        projection.thread.launchFallbackFrom,
        projection.thread.limitPreswitchFrom,
      );
      return threadModelIdentity({
        thread: projection.thread.modelSelection,
        running: modelRun
          ? { ...modelRun.modelSelection, instanceId: modelRun.providerInstanceId }
          : null,
        fallbackFrom: (pairing?.original as ModelSelection | undefined) ?? null,
        launched: pairing?.launched === true,
        preswitched: pairing?.preswitched === true,
      });
    })(),
    activeRunId: activeRun?.id ?? null,
    activityRunStatus: activityRun?.status ?? subagentActivity?.status ?? null,
    activityRunStartedAt:
      activityRun === null
        ? (subagentActivity?.startedAt ?? null)
        : orchestrationV2RunWorkStartedAt(activityRun),
    activeRunActivityAt: activeRunActivityAt(activeRun, latestActiveRunItemAt),
    activeWork,
    status: latestRun?.status ?? "idle",
    ...threadErrorSummary(
      latestRootProviderFailure(latestRun, projection.turnItems),
      providerSession?.lastError ?? null,
      latestRun?.status ?? null,
    ),
    nativeSubagentStatus: nativeSubagent?.status ?? null,
    nativeSubagentCompletedAt: nativeSubagent?.completedAt ?? null,
    pendingRuntimeRequest:
      pendingRuntimeRequest === null
        ? null
        : {
            id: pendingRuntimeRequest.id,
            kind: pendingRuntimeRequest.kind,
            createdAt: pendingRuntimeRequest.createdAt,
            ...(pendingRuntimeRequest.reopenedFromAskedAt === undefined
              ? {}
              : { reopenedFromAskedAt: pendingRuntimeRequest.reopenedFromAskedAt }),
            ...(pendingRuntimeRequest.access === undefined
              ? {}
              : { access: pendingRuntimeRequest.access }),
            ...("secretRequest" in pendingRuntimeRequest &&
            pendingRuntimeRequest.secretRequest === true
              ? { secretRequest: true }
              : {}),
            ...(() => {
              const source = projection.turnItems.find(
                (item) =>
                  item.type === "user_input_request" && item.requestId === pendingRuntimeRequest.id,
              );
              return {
                ...pendingRequestPrompt(pendingRuntimeRequest, source),
                ...pendingRequestUnreadablePage(pendingRuntimeRequest, source),
              };
            })(),
          },
    // Thread detail owns message bodies. Keeping them out of shell rows makes
    // initial hydration and streaming updates independent of transcript size.
    latestVisibleMessage: null,
    latestUserMessageAt: latestUserMessage?.updatedAt ?? null,
    latestUserAuthoredMessageAt:
      userMessages.find((message) => message.createdBy === "user")?.updatedAt ?? null,
    hasActionableProposedPlan: projection.plans.some(
      (plan) => plan.kind === "proposed_plan" && plan.status === "active",
    ),
    planProgress: summarizeTodoPlanPayload(latestTodoPlan(projection)),
    reportedBlocker: reportedBlockerState({
      latest:
        latestAssistantMessage === null
          ? null
          : {
              text: latestAssistantMessage.text,
              reportedAt: DateTime.formatIso(latestAssistantMessage.updatedAt),
            },
      verdictReport:
        blockerVerdictMessage === null
          ? null
          : {
              text: blockerVerdictMessage.text,
              reportedAt: DateTime.formatIso(blockerVerdictMessage.updatedAt),
            },
      latestUserMessageAt:
        latestUserMessage === null ? null : DateTime.formatIso(latestUserMessage.updatedAt),
      dismissedAt: dismissedAtOf(projection.thread),
      carries: !reportGoesToParentAgent(projection.thread),
      coordinator: isCoordinatorThread(projection.thread.id),
    }),
    reportedWait: shellReportedWait({
      text: latestAssistantMessage?.text ?? null,
      reportedAt:
        latestAssistantMessage === null
          ? null
          : DateTime.formatIso(latestAssistantMessage.updatedAt),
      latestUserMessageAt:
        latestUserMessage === null ? null : DateTime.formatIso(latestUserMessage.updatedAt),
    }),
    pendingBackgroundTasks: [...pendingBackgroundTasks],
    providerInstanceHistory: providerInstanceHistoryForShell({
      threadId: projection.thread.id,
      providerThreads: projection.providerThreads,
    }),
    goal: activeProviderGoalForShell(
      projection.providerThreads,
      projection.thread.activeProviderThreadId,
    ),
    ...heldQueuedCountField(projection.runs),
    ...lostBackgroundWorkField({
      thread: projection.thread,
      labels: lostBackgroundWorkLabels(projection.runs),
    }),
    itemCount: activeLocalTurnItems(projection).length,
    visibleItemCount: projection.visibleTurnItems.length,
    createdAt: projection.thread.createdAt,
    updatedAt: projection.updatedAt,
    archivedAt: projection.thread.archivedAt,
    settledOverride: projection.thread.settledOverride,
    settledAt: projection.thread.settledAt,
    unsettledAt: projection.thread.unsettledAt ?? null,
    ...lifecycleSummaryField(projection.thread),
    snoozedUntil: projection.thread.snoozedUntil ?? null,
    snoozedAt: projection.thread.snoozedAt ?? null,
    pinnedAt: projection.thread.pinnedAt ?? null,

    autoSettleDisabledAt: projection.thread.autoSettleDisabledAt ?? null,
    ...(projection.thread.advisorMode == null
      ? {}
      : { advisorMode: projection.thread.advisorMode }),
    ...(projection.thread.reviewOf === undefined ? {} : { reviewOf: projection.thread.reviewOf }),
    ...(projection.thread.reviewMode == null ? {} : { reviewMode: projection.thread.reviewMode }),
    ...(projection.thread.purpose === undefined ? {} : { purpose: projection.thread.purpose }),
    pinOrderKey: projection.thread.pinOrderKey ?? null,
    lastVisitedAt: projection.thread.lastVisitedAt,
    titleRegeneration: projection.thread.titleRegeneration ?? null,
    limitRecovery: projection.thread.limitRecovery ?? null,
    routing: projection.thread.routing ?? null,
    deletedAt: projection.thread.deletedAt,
  };
}

/**
 * Provider instances that have owned this thread's root conversation, oldest
 * first. Subagent provider threads carry an owner node and are excluded so a
 * delegated Codex child does not make a Claude thread look handed off.
 */
function providerInstanceHistoryForShell(input: {
  readonly threadId: ThreadId;
  readonly providerThreads: ReadonlyArray<
    OrchestrationV2ThreadProjection["providerThreads"][number]
  >;
}): ReadonlyArray<ProviderInstanceId> {
  const history: Array<ProviderInstanceId> = [];
  for (const providerThread of input.providerThreads
    .filter((thread) => thread.appThreadId === input.threadId && thread.ownerNodeId === null)
    .toSorted(
      (left, right) =>
        DateTime.toEpochMillis(left.createdAt) - DateTime.toEpochMillis(right.createdAt) ||
        left.id.localeCompare(right.id),
    )) {
    if (!history.includes(providerThread.providerInstanceId)) {
      history.push(providerThread.providerInstanceId);
    }
  }
  return history;
}

/** The native goal lives on the provider thread that currently owns the conversation. */
function activeProviderGoalForShell(
  providerThreads: ReadonlyArray<OrchestrationV2ThreadProjection["providerThreads"][number]>,
  activeProviderThreadId: OrchestrationV2ThreadProjection["thread"]["activeProviderThreadId"],
): OrchestrationV2ThreadShell["goal"] {
  return providerThreads.find((thread) => thread.id === activeProviderThreadId)?.goal ?? null;
}

/**
 * The active run's latest provider activity: the newer of its start and its
 * newest item change (`latestItemAt`). Null without an active run.
 */
function activeRunActivityAt(
  run: Pick<OrchestrationV2Run, "startedAt" | "requestedAt"> | null,
  latestItemAt: DateTime.Utc | null,
): DateTime.Utc | null {
  if (run === null) return null;
  const startedAt = run.startedAt ?? run.requestedAt;
  return latestItemAt !== null &&
    DateTime.toEpochMillis(latestItemAt) > DateTime.toEpochMillis(startedAt)
    ? latestItemAt
    : startedAt;
}

function isInterruptibleRunForShell(run: OrchestrationV2ThreadProjection["runs"][number]): boolean {
  return run.status === "preparing" || run.status === "starting" || run.status === "running";
}

type ShellActivityRunStatus = "preparing" | "running" | "starting" | "waiting";

function isActivityRunForShell(
  run: OrchestrationV2ThreadProjection["runs"][number],
): run is OrchestrationV2ThreadProjection["runs"][number] & {
  readonly status: ShellActivityRunStatus;
} {
  return isInterruptibleRunForShell(run) || run.status === "waiting";
}

type ShellThreadState = {
  readonly modelIdentity: OrchestrationV2ThreadShell["modelIdentity"];
  readonly thread: OrchestrationV2ThreadProjection["thread"];
  readonly latestRunId: RunId | null;
  readonly latestRunStatus: OrchestrationV2ShellThreadStatus;
  readonly latestRunRequestedAt: DateTime.Utc | null;
  readonly latestRunStartedAt: DateTime.Utc | null;
  readonly latestRunCompletedAt: DateTime.Utc | null;
  readonly activeRunId: RunId | null;
  readonly activityRunStatus: ShellActivityRunStatus | null;
  readonly activityRunStartedAt: DateTime.Utc | null;
  readonly activeWork: NonNullable<OrchestrationV2ThreadShell["activeWork"]> | null;
  readonly activeRunActivityAt: DateTime.Utc | null;
  readonly lastError: string | null;
  readonly lastErrorClass: OrchestrationV2ThreadShell["lastErrorClass"];
  readonly usageLimitResetAt: OrchestrationV2ThreadShell["usageLimitResetAt"];
  readonly pendingRuntimeRequest:
    | (OrchestrationV2ThreadProjection["runtimeRequests"][number] & {
        readonly secretRequest?: true;
      })
    | null;
  /** The open question card in a row's words; see pendingRequestPrompt. */
  readonly pendingQuestionPrompt?: string | undefined;
  /** True when a payment probe only reports an unreadable page; see pendingRequestUnreadablePage. */
  readonly pendingUnreadablePage?: true | undefined;
  readonly latestUserMessageAt: DateTime.Utc | null;
  readonly latestUserAuthoredMessageAt: DateTime.Utc | null;
  readonly hasActionableProposedPlan: boolean;
  readonly planProgress: OrchestrationV2ThreadShell["planProgress"];
  readonly reportedBlocker: string | null;
  readonly reportedWait: string | null;
  readonly nativeSubagentStatus: OrchestrationV2ThreadShell["nativeSubagentStatus"];
  readonly nativeSubagentCompletedAt: OrchestrationV2ThreadShell["nativeSubagentCompletedAt"];
  readonly pendingBackgroundTasks: OrchestrationV2ThreadShell["pendingBackgroundTasks"];
  readonly providerInstanceHistory: OrchestrationV2ThreadShell["providerInstanceHistory"];
  readonly goal: OrchestrationV2ThreadShell["goal"];
  readonly itemCount: number;
  readonly runlessItemCount: number;
  readonly heldQueuedCount: number;
  /** Labels of the newest run's lost background work; null while another run is queued or active. */
  readonly lostBackgroundWorkLabels: ReadonlyArray<string> | null;
  readonly updatedAt: OrchestrationV2ThreadProjection["updatedAt"];
  readonly runOrdinalById: ReadonlyMap<RunId, number>;
  readonly itemCountByRunId: ReadonlyMap<RunId, number>;
};

/** The todo list of the thread's newest run that has one; the last listed breaks a tie. */
function latestTodoPlan(projection: OrchestrationV2ThreadProjection) {
  const ordinals = new Map(projection.runs.map((run) => [run.id, run.ordinal]));
  let latest: OrchestrationV2ThreadProjection["plans"][number] | null = null;
  let latestOrdinal = -1;
  for (const plan of projection.plans) {
    if (plan.kind !== "todo_list") continue;
    const ordinal = plan.runId === null ? -1 : (ordinals.get(plan.runId) ?? -1);
    if (latest === null || ordinal >= latestOrdinal) {
      latest = plan;
      latestOrdinal = ordinal;
    }
  }
  return latest;
}

/** The shell's todo-list summary from a stored plan payload; unreadable reads as none. */
function todoPlanProgressFromJson(json: string | null): OrchestrationV2ThreadShell["planProgress"] {
  if (json === null) return null;
  try {
    return summarizeTodoPlanPayload(JSON.parse(json));
  } catch {
    return null;
  }
}

/**
 * The blocker the thread's last report names, until someone writes to the
 * thread after it: a reply or a follow-up is the answer the report waited for.
 */
function shellReportedWait(input: {
  readonly text: string | null;
  readonly reportedAt: string | null;
  readonly latestUserMessageAt: string | null;
}): string | null {
  if (input.text === null || input.reportedAt === null) return null;
  if (
    input.latestUserMessageAt !== null &&
    Date.parse(input.latestUserMessageAt) >= Date.parse(input.reportedAt)
  )
    return null;
  return reportWaitReason(input.text);
}

type AssistantReport = OrchestrationV2ThreadProjection["messages"][number];

/** A message's Blockers verdict is read once; a shell is rebuilt on every event. */
const blockerVerdictKinds = new WeakMap<AssistantReport, "open" | "none" | null>();

/**
 * The newest finished assistant message since the carry began whose text has
 * a Blockers part, from messages sorted newest first: the in-memory twin of
 * the blocker verdicts table the list queries read.
 */
function newestBlockerVerdictMessage(
  newestFirst: ReadonlyArray<AssistantReport>,
): AssistantReport | null {
  for (const message of newestFirst) {
    if (DateTime.formatIso(message.createdAt) < REPORT_BLOCKER_CARRY_SINCE) return null;
    let kind = blockerVerdictKinds.get(message);
    if (kind === undefined) {
      kind = storedBlockerVerdict(message);
      blockerVerdictKinds.set(message, kind);
    }
    if (kind !== null) return message;
  }
  return null;
}

const dismissedAtOf = (thread: {
  readonly reportBlockerDismissedAt?: DateTime.Utc | null | undefined;
}): string | null =>
  thread.reportBlockerDismissedAt == null
    ? null
    : DateTime.formatIso(thread.reportBlockerDismissedAt);

/** The open decision of a thread read by a list query; see reportedBlockerState. */
function shellRowReportedBlocker(
  row: Pick<
    ShellThreadRow,
    | "latest_assistant_text"
    | "latest_assistant_message_at"
    | "blocker_verdict_text"
    | "blocker_verdict_message_at"
    | "latest_user_message_at"
  >,
  thread: Parameters<typeof reportGoesToParentAgent>[0] & {
    readonly id: string;
    readonly reportBlockerDismissedAt?: DateTime.Utc | null | undefined;
  },
): string | null {
  return reportedBlockerState({
    latest:
      row.latest_assistant_text === null || row.latest_assistant_message_at === null
        ? null
        : { text: row.latest_assistant_text, reportedAt: row.latest_assistant_message_at },
    verdictReport:
      row.blocker_verdict_text === null || row.blocker_verdict_message_at === null
        ? null
        : { text: row.blocker_verdict_text, reportedAt: row.blocker_verdict_message_at },
    latestUserMessageAt: row.latest_user_message_at,
    dismissedAt: dismissedAtOf(thread),
    carries: !reportGoesToParentAgent(thread),
    coordinator: isCoordinatorThread(thread.id),
  });
}

function shellStatusFromStoredRunStatus(status: string | null): OrchestrationV2ShellThreadStatus {
  switch (status) {
    case null:
      return "idle";
    case "preparing":
    case "queued":
    case "starting":
    case "running":
    case "waiting":
    case "completed":
    case "interrupted":
    case "failed":
    case "cancelled":
    case "rolled_back":
      return status;
    default:
      return "failed";
  }
}

function itemCountThroughRun(input: {
  readonly state: ShellThreadState;
  readonly runId: RunId;
}): number {
  const runOrdinal = input.state.runOrdinalById.get(input.runId);
  if (runOrdinal === undefined) {
    return 0;
  }

  let count = hasRunlessHistory(input.state.thread) ? input.state.runlessItemCount : 0;
  for (const [runId, itemCount] of input.state.itemCountByRunId) {
    const itemRunOrdinal = input.state.runOrdinalById.get(runId);
    if (itemRunOrdinal !== undefined && itemRunOrdinal <= runOrdinal) {
      count += itemCount;
    }
  }
  return count;
}

/**
 * Threads that some shell row forks from at a run. Only these need run
 * ordinals and per-run item counts, to count the inherited prefix, so a thread
 * nobody forked from never pays for a scan of its run history.
 */
function shellForkSourceIds(
  rows: ReadonlyArray<{ readonly forked_from_run_source_thread_id: string | null }>,
): ReadonlyArray<ThreadId> {
  return [
    ...new Set(
      rows.flatMap((row) =>
        row.forked_from_run_source_thread_id === null
          ? []
          : [ThreadId.make(row.forked_from_run_source_thread_id)],
      ),
    ),
  ];
}

/**
 * The threads `visibleItemCountForShell` looks up for `threadId`: its run-fork
 * source, that source's source, and so on, including a source it found
 * missing. A shell outside this chain cannot change the count.
 */
function shellForkChain(
  threadId: ThreadId,
  statesByThreadId: ReadonlyMap<ThreadId, ShellThreadState>,
): ReadonlyArray<ThreadId> {
  const chain: Array<ThreadId> = [];
  const seen = new Set<ThreadId>([threadId]);
  let state = statesByThreadId.get(threadId);
  while (state !== undefined && state.thread.forkedFrom?.type === "run") {
    const sourceId = state.thread.forkedFrom.threadId;
    chain.push(sourceId);
    if (seen.has(sourceId)) break;
    seen.add(sourceId);
    state = statesByThreadId.get(sourceId);
  }
  return chain;
}

function visibleItemCountForShell(input: {
  readonly threadId: ThreadId;
  readonly statesByThreadId: ReadonlyMap<ThreadId, ShellThreadState>;
  readonly seenThreadIds?: ReadonlySet<ThreadId>;
}): number {
  const state = input.statesByThreadId.get(input.threadId);
  if (state === undefined) {
    return 0;
  }

  const forkedFrom = state.thread.forkedFrom;
  if (forkedFrom?.type !== "run") {
    return state.itemCount;
  }

  const seenThreadIds = input.seenThreadIds ?? new Set<ThreadId>();
  if (seenThreadIds.has(state.thread.id)) {
    return state.itemCount;
  }

  const sourceState = input.statesByThreadId.get(forkedFrom.threadId);
  if (sourceState === undefined) {
    return state.itemCount;
  }

  const sourceForkedFrom = sourceState.thread.forkedFrom;
  const inheritedPrefixCount =
    sourceForkedFrom?.type === "run"
      ? visibleItemCountForShell({
          threadId: sourceState.thread.id,
          statesByThreadId: input.statesByThreadId,
          seenThreadIds: new Set([...seenThreadIds, state.thread.id]),
        }) - sourceState.itemCount
      : 0;

  return (
    inheritedPrefixCount +
    itemCountThroughRun({ state: sourceState, runId: forkedFrom.runId }) +
    1 +
    state.itemCount
  );
}

function shellFromState(input: {
  readonly state: ShellThreadState;
  readonly visibleItemCount: number;
}): OrchestrationV2ThreadShell {
  return {
    createdBy: input.state.thread.createdBy,
    creationSource: input.state.thread.creationSource,
    id: input.state.thread.id,
    projectId: input.state.thread.projectId,
    title: input.state.thread.title,
    providerInstanceId: input.state.thread.providerInstanceId,
    modelSelection: input.state.thread.modelSelection,
    runtimeMode: input.state.thread.runtimeMode,
    interactionMode: input.state.thread.interactionMode,
    branch: input.state.thread.branch,
    worktreePath: input.state.thread.worktreePath,
    pullRequests: threadPullRequestsOf(input.state.thread),
    ...(input.state.thread.linkedPullRequest === undefined
      ? {}
      : { linkedPullRequest: input.state.thread.linkedPullRequest }),
    ...(input.state.thread.branchPullRequest === undefined
      ? {}
      : { branchPullRequest: input.state.thread.branchPullRequest }),
    ...(input.state.thread.activeOrderKey === undefined
      ? {}
      : { activeOrderKey: input.state.thread.activeOrderKey }),
    lineage: input.state.thread.lineage,
    forkedFrom: input.state.thread.forkedFrom,
    ...(input.state.thread.movedTo == null ? {} : { movedTo: input.state.thread.movedTo }),
    ...(input.state.thread.movedFrom == null ? {} : { movedFrom: input.state.thread.movedFrom }),
    ...threadExecutionSummary(input.state.thread),
    activeProviderThreadId: input.state.thread.activeProviderThreadId,
    ...(input.state.thread.historyOrigin === undefined
      ? {}
      : { historyOrigin: input.state.thread.historyOrigin }),
    ...(input.state.thread.continuationOrigin === undefined
      ? {}
      : { continuationOrigin: input.state.thread.continuationOrigin }),
    ...(input.state.thread.origin === undefined ? {} : { origin: input.state.thread.origin }),
    latestRunId: input.state.latestRunId,
    latestRunRequestedAt: input.state.latestRunRequestedAt,
    latestRunStartedAt: input.state.latestRunStartedAt,
    latestRunCompletedAt: input.state.latestRunCompletedAt,
    modelIdentity: input.state.modelIdentity,
    activeRunId: input.state.activeRunId,
    activityRunStatus: input.state.activityRunStatus,
    activityRunStartedAt: input.state.activityRunStartedAt,
    activeRunActivityAt: input.state.activeRunActivityAt,
    activeWork: input.state.activeWork,
    status: input.state.latestRunStatus,
    lastError: input.state.lastError,
    lastErrorClass: input.state.lastErrorClass,
    usageLimitResetAt: input.state.usageLimitResetAt,
    pendingRuntimeRequest:
      input.state.pendingRuntimeRequest === null
        ? null
        : {
            id: input.state.pendingRuntimeRequest.id,
            kind: input.state.pendingRuntimeRequest.kind,
            createdAt: input.state.pendingRuntimeRequest.createdAt,
            ...(input.state.pendingRuntimeRequest.reopenedFromAskedAt === undefined
              ? {}
              : { reopenedFromAskedAt: input.state.pendingRuntimeRequest.reopenedFromAskedAt }),
            ...(input.state.pendingRuntimeRequest.access === undefined
              ? {}
              : { access: input.state.pendingRuntimeRequest.access }),
            ...(input.state.pendingQuestionPrompt === undefined
              ? {}
              : { prompt: input.state.pendingQuestionPrompt }),
            ...(input.state.pendingUnreadablePage === true ? { unreadablePage: true } : {}),
            ...(input.state.pendingRuntimeRequest.secretRequest === true
              ? { secretRequest: true }
              : {}),
          },
    latestVisibleMessage: null,
    latestUserMessageAt: input.state.latestUserMessageAt,
    latestUserAuthoredMessageAt: input.state.latestUserAuthoredMessageAt,
    hasActionableProposedPlan: input.state.hasActionableProposedPlan,
    planProgress: input.state.planProgress,
    reportedBlocker: input.state.reportedBlocker,
    reportedWait: input.state.reportedWait,
    nativeSubagentStatus: input.state.nativeSubagentStatus,
    nativeSubagentCompletedAt: input.state.nativeSubagentCompletedAt,
    pendingBackgroundTasks: input.state.pendingBackgroundTasks,
    providerInstanceHistory: input.state.providerInstanceHistory,
    goal: input.state.goal,
    ...(input.state.heldQueuedCount > 0 ? { heldQueuedCount: input.state.heldQueuedCount } : {}),
    ...lostBackgroundWorkField({
      thread: input.state.thread,
      labels: input.state.lostBackgroundWorkLabels,
    }),
    itemCount: input.state.itemCount,
    visibleItemCount: input.visibleItemCount,
    createdAt: input.state.thread.createdAt,
    updatedAt: input.state.updatedAt,
    archivedAt: input.state.thread.archivedAt,
    settledOverride: input.state.thread.settledOverride,
    settledAt: input.state.thread.settledAt,
    unsettledAt: input.state.thread.unsettledAt ?? null,
    ...lifecycleSummaryField(input.state.thread),
    snoozedUntil: input.state.thread.snoozedUntil ?? null,
    snoozedAt: input.state.thread.snoozedAt ?? null,
    pinnedAt: input.state.thread.pinnedAt ?? null,

    autoSettleDisabledAt: input.state.thread.autoSettleDisabledAt ?? null,
    ...(input.state.thread.advisorMode == null
      ? {}
      : { advisorMode: input.state.thread.advisorMode }),
    ...(input.state.thread.reviewOf === undefined ? {} : { reviewOf: input.state.thread.reviewOf }),
    ...(input.state.thread.reviewMode == null ? {} : { reviewMode: input.state.thread.reviewMode }),
    ...(input.state.thread.purpose === undefined ? {} : { purpose: input.state.thread.purpose }),
    pinOrderKey: input.state.thread.pinOrderKey ?? null,
    lastVisitedAt: input.state.thread.lastVisitedAt,
    titleRegeneration: input.state.thread.titleRegeneration ?? null,
    limitRecovery: input.state.thread.limitRecovery ?? null,
    routing: input.state.thread.routing ?? null,
    deletedAt: input.state.thread.deletedAt,
  };
}

/**
 * A type-filtered read of a thread's items, with no run filter, seeks the
 * (thread, type) index: the planner otherwise walks every item of the thread
 * in ordinal order and checks each one's type, which on a thread of thousands
 * of items held the event loop for seconds. Sorting the few matches is cheap.
 */
const turnItemsByType = (filter: ProjectionRecordFilter | undefined): boolean =>
  filter?.turnItemTypes !== undefined &&
  filter.turnItemTypes.length > 0 &&
  filter.turnItemRunId === undefined &&
  filter.turnItemRunIds === undefined;

export const layer: Layer.Layer<ProjectionStoreV2, never, SqlClient.SqlClient> = Layer.effect(
  ProjectionStoreV2,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const shellSnapshots = yield* ShellSnapshotCache.make(
      (options) => readSweepShellSnapshot(options),
      (input) => refreshShellSnapshot(input),
    );

    // For run upserts: a snapshot without `path` keeps the value another event recorded there.
    const keepRecordedRunField = (payload: Statement.Fragment, path: string) => sql`
      CASE
        WHEN json_type(excluded.payload_json, ${path}) IS NULL
          AND json_type(orchestration_v2_projection_runs.payload_json, ${path}) IS NOT NULL
        THEN json_set(
          ${payload},
          ${path},
          json_extract(orchestration_v2_projection_runs.payload_json, ${path})
        )
        ELSE ${payload}
      END
    `;

    /**
     * Threads that lost a provider thread or subagent row to another thread,
     * with when; `refreshShellSnapshot` rebuilds them (SHELL_MOVED_ROW_OWNER_MS).
     */
    const movedRowOwners = new Map<ThreadId, number>();
    const recordMovedRowOwner = (rows: ReadonlyArray<{ readonly owner: string | null }>) =>
      Effect.gen(function* () {
        const owner = rows[0]?.owner;
        if (owner === undefined || owner === null) return;
        movedRowOwners.set(ThreadId.make(owner), yield* Clock.currentTimeMillis);
      });

    const apply: ProjectionStoreV2Shape["apply"] = (event) =>
      Effect.gen(function* () {
        switch (event.type) {
          case "thread.created":
          case "thread.archived":
          case "thread.unarchived":
          case "thread.deleted":
          case "thread.settled":
          case "thread.unsettled":
          case "thread.snoozed":
          case "thread.unsnoozed":
          case "thread.auto-settle-set":
          case "thread.pinned":
          case "thread.unpinned":
          case "thread.pin-reordered":
          case "thread.active-reordered":
          case "thread.visited":
          case "thread.marked-unread":
          case "thread.metadata-updated":
          case "thread.pull-request-synced":
          case "thread.runtime-mode-updated":
          case "thread.interaction-mode-updated":
          case "thread.model-selection-updated":
          case "thread.provider-switched": {
            const payloadJson = yield* encodeThreadPayload(event.payload);
            const payload = parseEncodedPayload(payloadJson);
            yield* sql`
              INSERT INTO orchestration_v2_projection_threads (
                thread_id,
                project_id,
                title,
                default_provider,
                provider_instance_id,
                runtime_mode,
                interaction_mode,
                active_provider_thread_id,
                created_at,
                updated_at,
                archived_at,
                deleted_at,
                payload_json
              )
              VALUES (
                ${event.payload.id},
                ${event.payload.projectId},
                ${event.payload.title},
                ${event.payload.providerInstanceId},
                ${event.payload.providerInstanceId},
                ${event.payload.runtimeMode},
                ${event.payload.interactionMode},
                ${event.payload.activeProviderThreadId},
                ${stringField(payload, "createdAt")},
                ${stringField(payload, "updatedAt")},
                ${nullableStringField(payload, "archivedAt")},
                ${nullableStringField(payload, "deletedAt")},
                ${payloadJson}
              )
              ON CONFLICT(thread_id)
              DO UPDATE SET
                project_id = excluded.project_id,
                title = excluded.title,
                default_provider = excluded.default_provider,
                provider_instance_id = excluded.provider_instance_id,
                runtime_mode = excluded.runtime_mode,
                interaction_mode = excluded.interaction_mode,
                active_provider_thread_id = excluded.active_provider_thread_id,
                created_at = excluded.created_at,
                updated_at = excluded.updated_at,
                archived_at = excluded.archived_at,
                deleted_at = excluded.deleted_at,
                payload_json = excluded.payload_json
            `;
            break;
          }
          case "run.created":
          case "run.updated": {
            const payloadJson = yield* encodeRunPayload(event.payload);
            const payload = parseEncodedPayload(payloadJson);
            yield* sql`
              INSERT INTO orchestration_v2_projection_runs (
                run_id,
                thread_id,
                ordinal,
                provider,
                provider_instance_id,
                provider_thread_id,
                status,
                requested_at,
                completed_at,
                payload_json
              )
              VALUES (
                ${event.payload.id},
                ${event.payload.threadId},
                ${event.payload.ordinal},
                ${event.payload.providerInstanceId},
                ${event.payload.providerInstanceId},
                ${event.payload.providerThreadId},
                ${event.payload.status},
                ${stringField(payload, "requestedAt")},
                ${nullableStringField(payload, "completedAt")},
                ${payloadJson}
              )
              ON CONFLICT(run_id)
              DO UPDATE SET
                thread_id = excluded.thread_id,
                ordinal = excluded.ordinal,
                provider = excluded.provider,
                provider_instance_id = excluded.provider_instance_id,
                provider_thread_id = excluded.provider_thread_id,
                status = excluded.status,
                requested_at = excluded.requested_at,
                completed_at = excluded.completed_at,
                payload_json = ${keepRecordedRunField(
                  keepRecordedRunField(
                    keepRecordedRunField(sql`excluded.payload_json`, "$.delegatedCompletion"),
                    "$.restartCancelledBackgroundWork",
                  ),
                  "$.promptSuggestion",
                )}
            `;
            break;
          }
          case "run.background-work-cancelled": {
            // Only this field changes, so a concurrent lifecycle write is never regressed.
            const workJson = yield* encodeRestartCancelledBackgroundWork(
              event.payload.restartCancelledBackgroundWork,
            );
            yield* sql`
              UPDATE orchestration_v2_projection_runs
              SET payload_json = json_set(
                payload_json,
                '$.restartCancelledBackgroundWork',
                json(${workJson})
              )
              WHERE run_id = ${event.payload.runId} AND thread_id = ${event.threadId}
            `;
            break;
          }
          case "run.prompt-suggested": {
            // Only this field changes, so a concurrent lifecycle write is never regressed.
            const suggestionJson = yield* encodePromptSuggestion(event.payload.promptSuggestion);
            yield* sql`
              UPDATE orchestration_v2_projection_runs
              SET payload_json = json_set(payload_json, '$.promptSuggestion', json(${suggestionJson}))
              WHERE run_id = ${event.payload.runId} AND thread_id = ${event.threadId}
            `;
            break;
          }
          case "run-attempt.created":
          case "run-attempt.updated": {
            const payloadJson = yield* encodeRunAttemptPayload(event.payload);
            yield* sql`
              INSERT INTO orchestration_v2_projection_run_attempts (
                attempt_id,
                thread_id,
                run_id,
                attempt_ordinal,
                root_node_id,
                provider,
                provider_instance_id,
                provider_thread_id,
                provider_turn_id,
                status,
                payload_json
              )
              VALUES (
                ${event.payload.id},
                ${event.threadId},
                ${event.payload.runId},
                ${event.payload.attemptOrdinal},
                ${event.payload.rootNodeId},
                ${event.payload.providerInstanceId},
                ${event.payload.providerInstanceId},
                ${event.payload.providerThreadId},
                ${event.payload.providerTurnId},
                ${event.payload.status},
                ${payloadJson}
              )
              ON CONFLICT(attempt_id)
              DO UPDATE SET
                thread_id = excluded.thread_id,
                run_id = excluded.run_id,
                attempt_ordinal = excluded.attempt_ordinal,
                root_node_id = excluded.root_node_id,
                provider = excluded.provider,
                provider_instance_id = excluded.provider_instance_id,
                provider_thread_id = excluded.provider_thread_id,
                provider_turn_id = excluded.provider_turn_id,
                status = excluded.status,
                payload_json = excluded.payload_json
            `;
            break;
          }
          case "node.updated": {
            const payloadJson = yield* encodeNodePayload(event.payload);
            const payload = parseEncodedPayload(payloadJson);
            yield* sql`
              INSERT INTO orchestration_v2_projection_nodes (
                node_id,
                thread_id,
                run_id,
                parent_node_id,
                root_node_id,
                kind,
                status,
                provider_thread_id,
                provider_turn_id,
                runtime_request_id,
                checkpoint_scope_id,
                started_at,
                completed_at,
                payload_json
              )
              VALUES (
                ${event.payload.id},
                ${event.payload.threadId},
                ${event.payload.runId},
                ${event.payload.parentNodeId},
                ${event.payload.rootNodeId},
                ${event.payload.kind},
                ${event.payload.status},
                ${event.payload.providerThreadId},
                ${event.payload.providerTurnId},
                ${event.payload.runtimeRequestId},
                ${event.payload.checkpointScopeId},
                ${nullableStringField(payload, "startedAt")},
                ${nullableStringField(payload, "completedAt")},
                ${payloadJson}
              )
              ON CONFLICT(node_id)
              DO UPDATE SET
                thread_id = excluded.thread_id,
                run_id = excluded.run_id,
                parent_node_id = excluded.parent_node_id,
                root_node_id = excluded.root_node_id,
                kind = excluded.kind,
                status = excluded.status,
                provider_thread_id = excluded.provider_thread_id,
                provider_turn_id = excluded.provider_turn_id,
                runtime_request_id = excluded.runtime_request_id,
                checkpoint_scope_id = excluded.checkpoint_scope_id,
                started_at = excluded.started_at,
                completed_at = excluded.completed_at,
                payload_json = excluded.payload_json
            `;
            break;
          }
          case "subagent.updated": {
            const payloadJson = yield* encodeSubagentPayload(event.payload);
            const payload = parseEncodedPayload(payloadJson);
            // The child's shell reads this row (native subagent status).
            yield* recordMovedRowOwner(
              yield* sql<{ readonly owner: string | null }>`
                SELECT child_thread_id AS owner
                FROM orchestration_v2_projection_subagents
                WHERE subagent_id = ${event.payload.id}
                  AND child_thread_id IS NOT ${event.payload.childThreadId}
              `,
            );
            yield* sql`
              INSERT INTO orchestration_v2_projection_subagents (
                subagent_id,
                thread_id,
                run_id,
                parent_node_id,
                provider,
                driver,
                provider_instance_id,
                provider_thread_id,
                child_thread_id,
                origin,
                status,
                started_at,
                completed_at,
                updated_at,
                payload_json
              )
              VALUES (
                ${event.payload.id},
                ${event.payload.threadId},
                ${event.payload.runId},
                ${event.payload.parentNodeId},
                ${event.payload.providerInstanceId},
                ${event.payload.driver},
                ${event.payload.providerInstanceId},
                ${event.payload.providerThreadId},
                ${event.payload.childThreadId},
                ${event.payload.origin},
                ${event.payload.status},
                ${nullableStringField(payload, "startedAt")},
                ${nullableStringField(payload, "completedAt")},
                ${stringField(payload, "updatedAt")},
                ${payloadJson}
              )
              ON CONFLICT(subagent_id)
              DO UPDATE SET
                thread_id = excluded.thread_id,
                run_id = excluded.run_id,
                parent_node_id = excluded.parent_node_id,
                provider = excluded.provider,
                driver = excluded.driver,
                provider_instance_id = excluded.provider_instance_id,
                provider_thread_id = excluded.provider_thread_id,
                child_thread_id = excluded.child_thread_id,
                origin = excluded.origin,
                status = excluded.status,
                started_at = excluded.started_at,
                completed_at = excluded.completed_at,
                updated_at = excluded.updated_at,
                payload_json = CASE
                  WHEN json_type(excluded.payload_json, '$.completionDelivery') IS NULL
                    AND json_type(orchestration_v2_projection_subagents.payload_json, '$.completionDelivery') IS NOT NULL
                  THEN json_set(
                    excluded.payload_json,
                    '$.completionDelivery',
                    json_extract(
                      orchestration_v2_projection_subagents.payload_json,
                      '$.completionDelivery'
                    )
                  )
                  ELSE excluded.payload_json
                END
            `;
            break;
          }
          case "provider-session.attached":
          case "provider-session.updated": {
            const payloadJson = yield* encodeProviderSessionPayload(event.payload);
            const payload = parseEncodedPayload(payloadJson);
            yield* sql`
              INSERT INTO orchestration_v2_projection_provider_sessions (
                provider_session_id,
                thread_id,
                provider,
                driver,
                provider_instance_id,
                status,
                model,
                updated_at,
                payload_json
              )
              VALUES (
                ${event.payload.id},
                ${event.threadId},
                ${event.payload.providerInstanceId},
                ${event.payload.driver},
                ${event.payload.providerInstanceId},
                ${event.payload.status},
                ${event.payload.model},
                ${stringField(payload, "updatedAt")},
                ${payloadJson}
              )
              ON CONFLICT(provider_session_id)
              DO UPDATE SET
                thread_id = excluded.thread_id,
                provider = excluded.provider,
                driver = excluded.driver,
                provider_instance_id = excluded.provider_instance_id,
                status = excluded.status,
                model = excluded.model,
                updated_at = excluded.updated_at,
                payload_json = excluded.payload_json
            `;
            if (event.type === "provider-session.attached") {
              yield* sql`
                INSERT OR IGNORE INTO orchestration_v2_projection_provider_session_bindings (
                  provider_session_id,
                  thread_id
                )
                VALUES (${event.payload.id}, ${event.threadId})
              `;
            }
            break;
          }
          case "provider-session.detached": {
            yield* sql`
              DELETE FROM orchestration_v2_projection_provider_session_bindings
              WHERE provider_session_id = ${event.payload.providerSessionId}
                AND thread_id = ${event.threadId}
            `;
            break;
          }
          case "provider-thread.updated": {
            const payloadJson = yield* encodeProviderThreadPayload(event.payload);
            const payload = parseEncodedPayload(payloadJson);
            // A thread's shell reads the provider threads set on it.
            yield* recordMovedRowOwner(
              yield* sql<{ readonly owner: string | null }>`
                SELECT thread_id AS owner
                FROM orchestration_v2_projection_provider_threads
                WHERE provider_thread_id = ${event.payload.id}
                  AND thread_id IS NOT ${event.payload.appThreadId}
              `,
            );
            yield* sql`
              INSERT INTO orchestration_v2_projection_provider_threads (
                provider_thread_id,
                thread_id,
                owner_node_id,
                provider,
                driver,
                provider_instance_id,
                provider_session_id,
                status,
                first_run_ordinal,
                last_run_ordinal,
                updated_at,
                payload_json
              )
              VALUES (
                ${event.payload.id},
                ${event.payload.appThreadId},
                ${event.payload.ownerNodeId},
                ${event.payload.providerInstanceId},
                ${event.payload.driver},
                ${event.payload.providerInstanceId},
                ${event.payload.providerSessionId},
                ${event.payload.status},
                ${event.payload.firstRunOrdinal},
                ${event.payload.lastRunOrdinal},
                ${stringField(payload, "updatedAt")},
                ${payloadJson}
              )
              ON CONFLICT(provider_thread_id)
              DO UPDATE SET
                thread_id = excluded.thread_id,
                owner_node_id = excluded.owner_node_id,
                provider = excluded.provider,
                driver = excluded.driver,
                provider_instance_id = excluded.provider_instance_id,
                provider_session_id = excluded.provider_session_id,
                status = excluded.status,
                first_run_ordinal = excluded.first_run_ordinal,
                last_run_ordinal = excluded.last_run_ordinal,
                updated_at = excluded.updated_at,
                payload_json = excluded.payload_json
            `;
            if (
              event.payload.appThreadId !== null &&
              !isQueuedProviderThreadPlaceholder(event.payload)
            ) {
              const threadRows = yield* sql<PayloadRow>`
                SELECT payload_json
                FROM orchestration_v2_projection_threads
                WHERE thread_id = ${event.payload.appThreadId}
                LIMIT 1
              `;
              const threadRow = threadRows[0];
              if (threadRow !== undefined) {
                const thread = yield* decodeThreadPayload(threadRow.payload_json);
                const updatedThread = {
                  ...thread,
                  activeProviderThreadId: event.payload.id,
                  updatedAt: event.payload.updatedAt,
                };
                const updatedThreadPayloadJson = yield* encodeThreadPayload(updatedThread);
                yield* sql`
                  UPDATE orchestration_v2_projection_threads
                  SET
                    active_provider_thread_id = ${event.payload.id},
                    updated_at = ${stringField(parseEncodedPayload(updatedThreadPayloadJson), "updatedAt")},
                    payload_json = ${updatedThreadPayloadJson}
                  WHERE thread_id = ${event.payload.appThreadId}
                `;
              }
            }
            break;
          }
          case "provider-turn.updated": {
            const existingRows =
              event.payload.tokenUsage === undefined
                ? yield* sql<PayloadRow>`
                    SELECT payload_json
                    FROM orchestration_v2_projection_provider_turns
                    WHERE provider_turn_id = ${event.payload.id}
                    LIMIT 1
                  `
                : [];
            const existing = existingRows[0];
            const providerTurn =
              existing === undefined
                ? event.payload
                : upsertProviderTurn(
                    [yield* decodeProviderTurnPayload(existing.payload_json)],
                    event.payload,
                  )[0]!;
            const payloadJson = yield* encodeProviderTurnPayload(providerTurn);
            const payload = parseEncodedPayload(payloadJson);
            yield* sql`
              INSERT INTO orchestration_v2_projection_provider_turns (
                provider_turn_id,
                thread_id,
                provider_thread_id,
                node_id,
                run_attempt_id,
                ordinal,
                status,
                started_at,
                completed_at,
                payload_json
              )
              VALUES (
                ${event.payload.id},
                ${event.threadId},
                ${providerTurn.providerThreadId},
                ${providerTurn.nodeId},
                ${providerTurn.runAttemptId},
                ${providerTurn.ordinal},
                ${providerTurn.status},
                ${nullableStringField(payload, "startedAt")},
                ${nullableStringField(payload, "completedAt")},
                ${payloadJson}
              )
              ON CONFLICT(provider_turn_id)
              DO UPDATE SET
                thread_id = excluded.thread_id,
                provider_thread_id = excluded.provider_thread_id,
                node_id = excluded.node_id,
                run_attempt_id = excluded.run_attempt_id,
                ordinal = excluded.ordinal,
                status = excluded.status,
                started_at = excluded.started_at,
                completed_at = excluded.completed_at,
                payload_json = excluded.payload_json
            `;
            break;
          }
          case "runtime-request.updated": {
            const payloadJson = yield* encodeRuntimeRequestPayload(event.payload);
            const payload = parseEncodedPayload(payloadJson);
            yield* sql`
              INSERT INTO orchestration_v2_projection_runtime_requests (
                runtime_request_id,
                thread_id,
                node_id,
                provider_turn_id,
                kind,
                status,
                created_at,
                resolved_at,
                payload_json
              )
              VALUES (
                ${event.payload.id},
                ${event.threadId},
                ${event.payload.nodeId},
                ${event.payload.providerTurnId},
                ${event.payload.kind},
                ${event.payload.status},
                ${stringField(payload, "createdAt")},
                ${nullableStringField(payload, "resolvedAt")},
                ${payloadJson}
              )
              ON CONFLICT(runtime_request_id)
              DO UPDATE SET
                thread_id = excluded.thread_id,
                node_id = excluded.node_id,
                provider_turn_id = excluded.provider_turn_id,
                kind = excluded.kind,
                status = excluded.status,
                created_at = excluded.created_at,
                resolved_at = excluded.resolved_at,
                payload_json = excluded.payload_json
            `;
            break;
          }
          case "message.updated": {
            const payloadJson = yield* encodeMessagePayload(event.payload);
            const payload = parseEncodedPayload(payloadJson);
            // A streamed delta repeats every key column. Rewrite only the body
            // and time then, so the indexes on those columns are not rewritten;
            // a new row or a changed key column takes the full upsert below,
            // which leaves the same row either way.
            const touchedMessage = yield* sql<{ readonly hit: number }>`
              UPDATE orchestration_v2_projection_messages
              SET
                updated_at = ${stringField(payload, "updatedAt")},
                payload_json = ${payloadJson}
              WHERE message_id = ${event.payload.id}
                AND thread_id IS ${event.payload.threadId}
                AND run_id IS ${event.payload.runId}
                AND node_id IS ${event.payload.nodeId}
                AND role IS ${event.payload.role}
                AND streaming IS ${booleanInt(event.payload.streaming)}
                AND created_at IS ${stringField(payload, "createdAt")}
              RETURNING 1 AS hit
            `;
            if (touchedMessage.length === 0)
              yield* sql`
              INSERT INTO orchestration_v2_projection_messages (
                message_id,
                thread_id,
                run_id,
                node_id,
                role,
                streaming,
                created_at,
                updated_at,
                payload_json
              )
              VALUES (
                ${event.payload.id},
                ${event.payload.threadId},
                ${event.payload.runId},
                ${event.payload.nodeId},
                ${event.payload.role},
                ${booleanInt(event.payload.streaming)},
                ${stringField(payload, "createdAt")},
                ${stringField(payload, "updatedAt")},
                ${payloadJson}
              )
              ON CONFLICT(message_id)
              DO UPDATE SET
                thread_id = excluded.thread_id,
                run_id = excluded.run_id,
                node_id = excluded.node_id,
                role = excluded.role,
                streaming = excluded.streaming,
                created_at = excluded.created_at,
                updated_at = excluded.updated_at,
                payload_json = excluded.payload_json
            `;
            // The Blockers verdict of a finished report, where the list
            // queries can read it. A streaming message has none yet, and its
            // row here (if any) is ignored until it finishes.
            if (event.payload.role === "assistant" && !event.payload.streaming) {
              const verdict = storedBlockerVerdict(event.payload);
              if (verdict === null) {
                yield* sql`
                  DELETE FROM orchestration_v2_projection_blocker_verdicts
                  WHERE message_id = ${event.payload.id}
                `;
              } else {
                yield* sql`
                  INSERT INTO orchestration_v2_projection_blocker_verdicts (
                    message_id, thread_id, created_at, verdict
                  )
                  VALUES (
                    ${event.payload.id},
                    ${event.payload.threadId},
                    ${stringField(payload, "createdAt")},
                    ${verdict}
                  )
                  ON CONFLICT(message_id)
                  DO UPDATE SET
                    thread_id = excluded.thread_id,
                    created_at = excluded.created_at,
                    verdict = excluded.verdict
                `;
              }
            }
            break;
          }
          case "plan.updated": {
            const payloadJson = yield* encodePlanPayload(event.payload);
            yield* sql`
              INSERT INTO orchestration_v2_projection_plans (
                plan_id,
                thread_id,
                run_id,
                node_id,
                kind,
                status,
                payload_json
              )
              VALUES (
                ${event.payload.id},
                ${event.payload.threadId},
                ${event.payload.runId},
                ${event.payload.nodeId},
                ${event.payload.kind},
                ${event.payload.status},
                ${payloadJson}
              )
              ON CONFLICT(plan_id)
              DO UPDATE SET
                thread_id = excluded.thread_id,
                run_id = excluded.run_id,
                node_id = excluded.node_id,
                kind = excluded.kind,
                status = excluded.status,
                payload_json = excluded.payload_json
            `;
            break;
          }
          case "turn-item.updated": {
            const payloadJson = yield* encodeTurnItemPayload(event.payload);
            const payload = parseEncodedPayload(payloadJson);
            // As for messages: a streamed delta rewrites only the body and time,
            // and leaves the ten indexes on the key columns alone.
            const touchedItem = yield* sql<{ readonly hit: number }>`
              UPDATE orchestration_v2_projection_turn_items
              SET
                updated_at = ${stringField(payload, "updatedAt")},
                payload_json = ${payloadJson}
              WHERE turn_item_id = ${event.payload.id}
                AND thread_id IS ${event.payload.threadId}
                AND run_id IS ${event.payload.runId}
                AND node_id IS ${event.payload.nodeId}
                AND provider_thread_id IS ${event.payload.providerThreadId}
                AND provider_turn_id IS ${event.payload.providerTurnId}
                AND parent_item_id IS ${event.payload.parentItemId}
                AND ordinal IS ${event.payload.ordinal}
                AND type IS ${event.payload.type}
                AND status IS ${event.payload.status}
              RETURNING 1 AS hit
            `;
            if (touchedItem.length === 0)
              yield* sql`
              INSERT INTO orchestration_v2_projection_turn_items (
                turn_item_id,
                thread_id,
                run_id,
                node_id,
                provider_thread_id,
                provider_turn_id,
                parent_item_id,
                ordinal,
                type,
                status,
                updated_at,
                payload_json
              )
              VALUES (
                ${event.payload.id},
                ${event.payload.threadId},
                ${event.payload.runId},
                ${event.payload.nodeId},
                ${event.payload.providerThreadId},
                ${event.payload.providerTurnId},
                ${event.payload.parentItemId},
                ${event.payload.ordinal},
                ${event.payload.type},
                ${event.payload.status},
                ${stringField(payload, "updatedAt")},
                ${payloadJson}
              )
              ON CONFLICT(turn_item_id)
              DO UPDATE SET
                thread_id = excluded.thread_id,
                run_id = excluded.run_id,
                node_id = excluded.node_id,
                provider_thread_id = excluded.provider_thread_id,
                provider_turn_id = excluded.provider_turn_id,
                parent_item_id = excluded.parent_item_id,
                ordinal = excluded.ordinal,
                type = excluded.type,
                status = excluded.status,
                updated_at = excluded.updated_at,
                payload_json = excluded.payload_json
            `;
            break;
          }
          case "checkpoint-scope.created": {
            const payloadJson = yield* encodeCheckpointScopePayload(event.payload);
            const payload = parseEncodedPayload(payloadJson);
            yield* sql`
              INSERT INTO orchestration_v2_projection_checkpoint_scopes (
                scope_id,
                thread_id,
                run_id,
                node_id,
                parent_scope_id,
                provider_thread_id,
                kind,
                ordinal_within_parent,
                advances_app_run_count,
                created_at,
                payload_json
              )
              VALUES (
                ${event.payload.id},
                ${event.payload.threadId},
                ${event.payload.runId},
                ${event.payload.nodeId},
                ${event.payload.parentScopeId},
                ${event.payload.providerThreadId},
                ${event.payload.kind},
                ${event.payload.ordinalWithinParent},
                ${booleanInt(event.payload.advancesAppRunCount)},
                ${stringField(payload, "createdAt")},
                ${payloadJson}
              )
              ON CONFLICT(scope_id)
              DO UPDATE SET
                thread_id = excluded.thread_id,
                run_id = excluded.run_id,
                node_id = excluded.node_id,
                parent_scope_id = excluded.parent_scope_id,
                provider_thread_id = excluded.provider_thread_id,
                kind = excluded.kind,
                ordinal_within_parent = excluded.ordinal_within_parent,
                advances_app_run_count = excluded.advances_app_run_count,
                created_at = excluded.created_at,
                payload_json = excluded.payload_json
            `;
            break;
          }
          case "checkpoint.captured": {
            const payloadJson = yield* encodeCheckpointPayload(event.payload);
            const payload = parseEncodedPayload(payloadJson);
            yield* sql`
              INSERT INTO orchestration_v2_projection_checkpoints (
                checkpoint_id,
                thread_id,
                scope_id,
                run_id,
                node_id,
                parent_checkpoint_id,
                ordinal_within_scope,
                app_run_ordinal,
                status,
                captured_at,
                payload_json
              )
              VALUES (
                ${event.payload.id},
                ${event.payload.threadId},
                ${event.payload.scopeId},
                ${event.payload.runId},
                ${event.payload.nodeId},
                ${event.payload.parentCheckpointId},
                ${event.payload.ordinalWithinScope},
                ${event.payload.appRunOrdinal},
                ${event.payload.status},
                ${stringField(payload, "capturedAt")},
                ${payloadJson}
              )
              ON CONFLICT(checkpoint_id)
              DO UPDATE SET
                thread_id = excluded.thread_id,
                scope_id = excluded.scope_id,
                run_id = excluded.run_id,
                node_id = excluded.node_id,
                parent_checkpoint_id = excluded.parent_checkpoint_id,
                ordinal_within_scope = excluded.ordinal_within_scope,
                app_run_ordinal = excluded.app_run_ordinal,
                status = excluded.status,
                captured_at = excluded.captured_at,
                payload_json = excluded.payload_json
            `;
            break;
          }
          case "checkpoint.rollback-requested":
            break;
          case "context-handoff.updated": {
            const payloadJson = yield* encodeContextHandoffPayload(event.payload);
            const payload = parseEncodedPayload(payloadJson);
            yield* sql`
              INSERT INTO orchestration_v2_projection_context_handoffs (
                context_handoff_id,
                thread_id,
                target_run_id,
                to_provider_thread_id,
                strategy,
                status,
                updated_at,
                payload_json
              )
              VALUES (
                ${event.payload.id},
                ${event.payload.threadId},
                ${event.payload.targetRunId},
                ${event.payload.toProviderThreadId},
                ${event.payload.strategy},
                ${event.payload.status},
                ${stringField(payload, "updatedAt")},
                ${payloadJson}
              )
              ON CONFLICT(context_handoff_id)
              DO UPDATE SET
                thread_id = excluded.thread_id,
                target_run_id = excluded.target_run_id,
                to_provider_thread_id = excluded.to_provider_thread_id,
                strategy = excluded.strategy,
                status = excluded.status,
                updated_at = excluded.updated_at,
                payload_json = excluded.payload_json
            `;
            break;
          }
          case "context-transfer.created":
          case "context-transfer.updated": {
            const payloadJson = yield* encodeContextTransferPayload(event.payload);
            const payload = parseEncodedPayload(payloadJson);
            yield* sql`
              INSERT INTO orchestration_v2_projection_context_transfers (
                context_transfer_id,
                source_thread_id,
                target_thread_id,
                target_run_id,
                type,
                status,
                source_provider,
                target_provider,
                source_provider_instance_id,
                target_provider_instance_id,
                updated_at,
                payload_json
              )
              VALUES (
                ${event.payload.id},
                ${event.payload.sourceThreadId},
                ${event.payload.targetThreadId},
                ${event.payload.targetRunId},
                ${event.payload.type},
                ${event.payload.status},
                ${event.payload.sourceProviderInstanceId},
                ${event.payload.targetProviderInstanceId},
                ${event.payload.sourceProviderInstanceId},
                ${event.payload.targetProviderInstanceId},
                ${stringField(payload, "updatedAt")},
                ${payloadJson}
              )
              ON CONFLICT(context_transfer_id)
              DO UPDATE SET
                source_thread_id = excluded.source_thread_id,
                target_thread_id = excluded.target_thread_id,
                target_run_id = excluded.target_run_id,
                type = excluded.type,
                status = excluded.status,
                source_provider = excluded.source_provider,
                target_provider = excluded.target_provider,
                source_provider_instance_id = excluded.source_provider_instance_id,
                target_provider_instance_id = excluded.target_provider_instance_id,
                updated_at = excluded.updated_at,
                payload_json = excluded.payload_json
            `;
            break;
          }
        }

        if (
          event.type !== "thread.created" &&
          event.type !== "thread.archived" &&
          event.type !== "thread.unarchived" &&
          event.type !== "thread.deleted" &&
          event.type !== "thread.settled" &&
          event.type !== "thread.unsettled" &&
          event.type !== "thread.snoozed" &&
          event.type !== "thread.unsnoozed" &&
          event.type !== "thread.auto-settle-set" &&
          event.type !== "thread.pinned" &&
          event.type !== "thread.unpinned" &&
          event.type !== "thread.pin-reordered" &&
          event.type !== "thread.visited" &&
          event.type !== "thread.marked-unread" &&
          event.type !== "thread.metadata-updated" &&
          event.type !== "thread.runtime-mode-updated" &&
          event.type !== "thread.interaction-mode-updated" &&
          event.type !== "thread.model-selection-updated" &&
          event.type !== "thread.provider-switched"
        ) {
          // Every streamed delta lands here. Set the one field in SQL instead of
          // a read, a payload decode and a re-encode per event, and skip the
          // write when the thread already carries this time.
          const updatedAt = encodeThreadUpdatedAt(event.occurredAt);
          yield* sql`
            UPDATE orchestration_v2_projection_threads
            SET
              updated_at = ${updatedAt},
              payload_json = json_set(payload_json, '$.updatedAt', ${updatedAt})
            WHERE thread_id = ${event.threadId}
              AND (
                updated_at IS NOT ${updatedAt}
                OR json_extract(payload_json, '$.updatedAt') IS NOT ${updatedAt}
              )
          `;
        }
      }).pipe(
        Effect.mapError(
          (cause) =>
            new ProjectionStoreApplyEventError({
              eventType: event.type,
              cause,
            }),
        ),
      );

    // A list subquery can make SQLite scan the thread in date or ordinal
    // order just to return a single message or run. Both IDs are primary keys.
    const recordIds = (column: Statement.Fragment, ids: readonly string[] | undefined) =>
      ids === undefined
        ? sql``
        : ids.length === 1
          ? sql`AND ${column} = ${ids[0]!}`
          : sql`AND ${column} IN (SELECT value FROM json_each(${encodeIdList(ids)}))`;

    const readCanonicalProjection = (
      threadId: ThreadId,
      window?: {
        readonly rowLimit: number;
        readonly userTurnLimit?: number | undefined;
        readonly anchorItemId?: TurnItemId | undefined;
        readonly requiredRunId?: RunId | undefined;
        readonly suppressLocal?: boolean | undefined;
        readonly boundLongTurns?: boolean | undefined;
        readonly report?: ThreadWindowReport | undefined;
      },
      fields?: ReadonlyArray<ProjectionRecordField>,
      filter?: ProjectionRecordFilter,
    ) =>
      Effect.gen(function* () {
        const threadRows = yield* sql<PayloadRow>`
          SELECT payload_json
          FROM orchestration_v2_projection_threads
          WHERE thread_id = ${threadId}
          LIMIT 1
        `;
        const threadRow = threadRows[0];
        if (!threadRow) {
          return yield* new ProjectionStoreThreadNotFoundError({ threadId });
        }

        // A caller asking about just one run can otherwise walk the entire
        // thread to satisfy ORDER BY. Keep the general list and runless
        // cases separate so the two-column seek can use a plain equality.
        const itemRuns = filter?.turnItemRunIds;
        const firstRunId = itemRuns?.[0];
        const onlyRunId =
          firstRunId != null && itemRuns?.every((id) => id === firstRunId) ? firstRunId : undefined;
        const boundedTurnItemRows =
          fields !== undefined && !fields.includes("turnItems")
            ? []
            : window === undefined
              ? yield* sql<PayloadRow>`
                SELECT payload_json
                FROM orchestration_v2_projection_turn_items
                ${
                  onlyRunId !== undefined || filter?.turnItemRunId !== undefined
                    ? sql`INDEXED BY orchestration_v2_projection_turn_items_thread_run_idx`
                    : turnItemsByType(filter)
                      ? sql`INDEXED BY project_context_compaction_lookup`
                      : sql``
                }
                WHERE thread_id = ${threadId}
                  ${filter?.turnItemTypes === undefined ? sql`` : sql`AND type IN (SELECT value FROM json_each(${encodeIdList(filter.turnItemTypes)}))`}
                  ${filter?.turnItemStatuses === undefined ? sql`` : sql`AND status IN (SELECT value FROM json_each(${encodeIdList(filter.turnItemStatuses)}))`}
                  ${filter?.turnItemRunId === undefined ? sql`` : sql`AND run_id = ${filter.turnItemRunId}`}
                  ${
                    onlyRunId !== undefined
                      ? sql`AND run_id = ${onlyRunId}`
                      : itemRuns === undefined
                        ? sql``
                        : sql`AND (run_id IN (SELECT value FROM json_each(${encodeIdList(itemRuns.filter((id): id is RunId => id !== null))})) OR (${itemRuns.includes(null) ? 1 : 0} = 1 AND run_id IS NULL))`
                  }
                ORDER BY ordinal ASC, turn_item_id ASC
              `
              : yield* sql<WindowPayloadRow>`
                WITH eligible AS NOT MATERIALIZED (
                  SELECT item.payload_json, item.ordinal, item.turn_item_id,
                    item.run_id, item.node_id, item.type, item.rowid AS row_id
                  FROM orchestration_v2_projection_turn_items AS item
                  LEFT JOIN orchestration_v2_projection_runs AS run
                    ON run.run_id = item.run_id
                  WHERE item.thread_id = ${threadId}
                    AND item.ordinal <= COALESCE(
                      (
                        SELECT ordinal
                        FROM orchestration_v2_projection_turn_items
                        WHERE thread_id = ${threadId}
                          AND turn_item_id = ${window.anchorItemId ?? null}
                        LIMIT 1
                      ),
                      9223372036854775807
                    )
                    AND (
                      ${window.requiredRunId ?? null} IS NOT NULL
                      OR (
                        (run.status IS NULL OR run.status <> 'rolled_back')
                        AND NOT (
                          item.type = 'user_message'
                          AND json_extract(item.payload_json, '$.inputIntent') = 'queued_turn'
                          AND run.status IS 'cancelled'
                        )
                      )
                    )
                    AND (
                      ${window.requiredRunId ?? null} IS NULL
                      OR (
                        item.run_id IS NULL
                        AND EXISTS (
                          SELECT 1
                          FROM orchestration_v2_projection_threads AS source_thread
                          WHERE source_thread.thread_id = item.thread_id
                            AND (
                              json_extract(source_thread.payload_json, '$.historyOrigin') = 'v1_import'
                              OR json_extract(source_thread.payload_json, '$.continuationOrigin') = 'personal_continuation'
                            )
                        )
                      )
                      OR run.ordinal <= (
                        SELECT required_run.ordinal
                        FROM orchestration_v2_projection_runs AS required_run
                        WHERE required_run.thread_id = item.thread_id
                          AND required_run.run_id = ${window.requiredRunId ?? null}
                        LIMIT 1
                      )
                    )
                    AND NOT (
                      item.type = 'run_interrupt_result'
                      AND EXISTS (
                        SELECT 1
                        FROM orchestration_v2_projection_run_attempts AS attempt
                        WHERE attempt.run_id = item.run_id
                          AND attempt.root_node_id = item.node_id
                          AND attempt.status = 'superseded'
                      )
                      AND NOT EXISTS (
                        SELECT 1
                        FROM orchestration_v2_projection_turn_items AS request
                        WHERE request.thread_id = item.thread_id
                          AND request.run_id = item.run_id
                          AND request.type = 'run_interrupt_request'
                      )
                    )
                ), turn_anchors AS (
                  -- The walk goes newest first over (thread_id, ordinal) until
                  -- it finds enough anchors, which is often the whole thread.
                  -- The rowid list lets it skip every other item on the index
                  -- entry alone instead of reading that item's table row.
                  SELECT ordinal, payload_json
                  FROM eligible
                  WHERE row_id IN (
                    SELECT rowid FROM orchestration_v2_projection_turn_items INDEXED BY project_context_compaction_lookup
                    WHERE thread_id = ${threadId} AND type = 'user_message'
                  )
                    AND type = 'user_message'
                    AND json_extract(payload_json, '$.inputIntent') IN ('turn_start', 'queued_turn')
                    AND ${window.userTurnLimit ?? null} IS NOT NULL
                  ORDER BY ordinal DESC
                  LIMIT ${THREAD_HISTORY_MAX_RAW_TURNS + 2}
                ), user_anchors AS (
                  SELECT ordinal
                  FROM turn_anchors
                  WHERE json_extract(payload_json, '$.createdBy') = 'user'
                  ORDER BY ordinal DESC
                  LIMIT ${(window.userTurnLimit ?? 0) + 2}
                ), boundary AS (
                  SELECT CASE
                    WHEN COUNT(*) >= ${(window.userTurnLimit ?? 0) + 2} THEN MIN(ordinal)
                    WHEN (SELECT COUNT(*) FROM turn_anchors) >= ${THREAD_HISTORY_MAX_RAW_TURNS + 2}
                      THEN (SELECT MIN(ordinal) FROM turn_anchors)
                    ELSE 0
                  END AS ordinal
                  FROM user_anchors
                ), latest_user_turn AS (
                  -- Mirrors selectOlderTimelinePage: whole turns while the
                  -- newest user turn fits the turn row budget; otherwise the
                  -- window pages from inside that turn with the row limit.
                  SELECT COUNT(*) AS row_count
                  FROM (
                    SELECT 1
                    FROM eligible
                    WHERE ordinal >= (SELECT MAX(ordinal) FROM user_anchors)
                    LIMIT ${THREAD_HISTORY_PAGE_POLICY.maxTurnItems + 1}
                  )
                ), selected AS (
                  SELECT payload_json, ordinal, turn_item_id, run_id, type
                  FROM eligible
                  WHERE ordinal >= (SELECT ordinal FROM boundary)
                  ORDER BY ordinal DESC, turn_item_id DESC
                  LIMIT CASE
                    WHEN ${window.rowLimit} = 0 THEN 0
                    -- Older clients keep whole user turns.
                    WHEN ${window.boundLongTurns === true ? 0 : 1} = 1
                      AND (SELECT COUNT(*) FROM user_anchors) > 0 THEN -1
                    WHEN (SELECT row_count FROM latest_user_turn)
                      BETWEEN 1 AND ${THREAD_HISTORY_PAGE_POLICY.maxTurnItems}
                      THEN ${THREAD_HISTORY_TURN_SNAPSHOT_ROW_LIMIT}
                    ELSE ${window.rowLimit}
                  END
                ), oldest_selected AS (
                  SELECT ordinal, turn_item_id
                  FROM selected
                  ORDER BY ordinal ASC, turn_item_id ASC
                  LIMIT 1
                ), retained AS (
                  SELECT payload_json, ordinal, turn_item_id, 0 AS dependency_only
                  FROM selected
                  UNION
                  -- A visible result needs its run's requests, which can sit
                  -- far outside the window. They are turn items only, never
                  -- window rows, so paging still starts at the window's edge.
                  SELECT request.payload_json, request.ordinal, request.turn_item_id, 1
                  FROM orchestration_v2_projection_turn_items AS request
                  WHERE request.run_id IN (
                      SELECT run_id FROM selected
                      WHERE type = 'run_interrupt_result' AND run_id IS NOT NULL
                    )
                    AND request.type = 'run_interrupt_request'
                    AND request.turn_item_id NOT IN (SELECT turn_item_id FROM selected)
                  UNION
                  -- Pending controls are live dependencies, even when an update
                  -- restored their card at an old run ordinal outside this page.
                  SELECT card.payload_json, card.ordinal, card.turn_item_id, 1
                  FROM orchestration_v2_projection_runtime_requests AS pending
                  INNER JOIN orchestration_v2_projection_turn_items AS card
                    ON card.thread_id = pending.thread_id
                    AND json_extract(card.payload_json, '$.requestId') = pending.runtime_request_id
                  WHERE pending.thread_id = ${threadId} AND pending.status = 'pending'
                    AND card.type IN ('user_input_request', 'approval_request')
                    AND card.turn_item_id NOT IN (SELECT turn_item_id FROM selected)
                  UNION
                  SELECT latest.payload_json, latest.ordinal, latest.turn_item_id, 0
                  FROM (
                    SELECT payload_json, ordinal, turn_item_id
                    FROM orchestration_v2_projection_turn_items
                    WHERE thread_id = ${threadId}
                      AND ${window.anchorItemId ?? null} IS NULL
                      AND ${window.requiredRunId ?? null} IS NULL
                    ORDER BY ordinal DESC, turn_item_id DESC
                    LIMIT 1
                  ) AS latest
                )
                SELECT payload_json, 0 AS row_kind, ordinal, turn_item_id, dependency_only
                FROM retained
                UNION ALL
                -- The prompt of a newest user turn too long for the window,
                -- found by the anchor walk above rather than a second one.
                SELECT payload_json, 1, ordinal, turn_item_id, 0
                FROM (
                  SELECT payload_json, ordinal, NULL AS turn_item_id
                  FROM turn_anchors
                  WHERE ${window.boundLongTurns === true ? 1 : 0} = 1
                    AND ${window.anchorItemId ?? null} IS NULL
                    AND ${window.requiredRunId ?? null} IS NULL
                    AND ordinal = (SELECT MAX(ordinal) FROM user_anchors)
                    AND json_extract(payload_json, '$.createdBy') = 'user'
                    AND (SELECT row_count FROM latest_user_turn)
                      > ${THREAD_HISTORY_PAGE_POLICY.maxTurnItems}
                  LIMIT 1
                )
                UNION ALL
                -- Eligible rows older than the window stay in the store.
                SELECT NULL, 2, NULL, NULL, 0
                WHERE EXISTS (
                  SELECT 1
                  FROM eligible
                  WHERE (ordinal, turn_item_id) < (SELECT ordinal, turn_item_id FROM oldest_selected)
                )
                ORDER BY row_kind ASC, ordinal ASC, turn_item_id ASC
              `;
        const windowTurnItemRows: PayloadRow[] = [];
        for (const row of boundedTurnItemRows as ReadonlyArray<Partial<WindowPayloadRow>>) {
          if (row.row_kind === undefined || row.row_kind === 0) {
            windowTurnItemRows.push(row as PayloadRow);
            if (row.dependency_only === 1 && window?.report && row.turn_item_id != null) {
              window.report.dependencyItemIds.add(row.turn_item_id);
            }
          } else if (row.row_kind === 1 && row.payload_json != null && window?.report) {
            const item = yield* decodeTurnItemPayload(row.payload_json);
            if (isThreadHistoryUserTurn(item)) window.report.latestUserTurnStart = item;
          } else if (row.row_kind === 2 && window?.report) {
            window.report.olderRowsUnloaded = true;
          }
        }
        // Reuse the decoded items for cohort IDs and the resulting projection.
        // Parsing these rows separately duplicates every retained tool output.
        const turnItems = yield* decodeRows(decodeTurnItemPayload, threadId)(windowTurnItemRows);
        const cohortJson = (field: string) =>
          JSON.stringify(
            turnItems.flatMap((payload) => {
              const value = nullableStringField(payload, field);
              return value === null ? [] : [value];
            }),
          );
        const cohortRunIds = cohortJson("runId");
        // A run can contain thousands of completed nodes. Load the visible
        // nodes and live control dependencies, then walk only their ancestors.
        const cohortNodeIds =
          window === undefined
            ? cohortJson("nodeId")
            : encodeIdList(
                (yield* sql<{ readonly node_id: string }>`
            WITH RECURSIVE retained(node_id) AS (
              SELECT value FROM json_each(${cohortJson("nodeId")})
              UNION
              SELECT node_id FROM orchestration_v2_projection_nodes
              WHERE thread_id = ${threadId} AND status IN ('pending','starting','running','waiting')
              UNION
              SELECT root_node_id FROM orchestration_v2_projection_run_attempts
              WHERE thread_id = ${threadId} AND (
                status IN ('pending','starting','running','waiting')
                OR run_id IN (SELECT value FROM json_each(${cohortRunIds}))
                OR run_id = ${window.requiredRunId ?? null})
              UNION
              SELECT json_extract(payload_json, '$.rootNodeId') FROM orchestration_v2_projection_runs
              WHERE thread_id = ${threadId} AND (
                status IN ('queued','preparing','starting','running','waiting')
                OR run_id IN (SELECT value FROM json_each(${cohortRunIds}))
                OR run_id = ${window.requiredRunId ?? null})
              UNION
              SELECT node_id FROM orchestration_v2_projection_runtime_requests
              WHERE thread_id = ${threadId} AND status IN ('pending','waiting')
              UNION
              SELECT parent_node_id FROM orchestration_v2_projection_subagents
              WHERE thread_id = ${threadId} AND status IN ('pending','starting','running','waiting')
              UNION
              SELECT node_id FROM orchestration_v2_projection_provider_turns
              WHERE thread_id = ${threadId} AND status IN ('starting','running','waiting')
              UNION
              SELECT parent.parent_node_id FROM orchestration_v2_projection_nodes AS parent
              INNER JOIN retained ON parent.node_id = retained.node_id
              WHERE parent.thread_id = ${threadId} AND parent.parent_node_id IS NOT NULL
            )
            SELECT node_id FROM retained WHERE node_id IS NOT NULL
          `).map((row) => row.node_id),
              );
        const cohortProviderThreadIds = cohortJson("providerThreadId");
        const cohortProviderTurnIds = cohortJson("providerTurnId");
        const cohortMessageIds = cohortJson("messageId");
        const cohortPlanIds = cohortJson("planId");
        const cohortCheckpointIds = cohortJson("checkpointId");
        const cohortHandoffIds = cohortJson("contextHandoffId");

        const [
          thread,
          runRows,
          attemptRows,
          nodeRows,
          subagentRows,
          providerSessionRows,
          providerThreadRows,
          providerTurnRows,
          runtimeRequestRows,
          messageRows,
          planRows,
          checkpointScopeRows,
          checkpointRows,
          contextHandoffRows,
          contextTransferRows,
        ] = yield* Effect.all([
          decodeThreadPayload(threadRow.payload_json),
          fields !== undefined && !fields.includes("runs")
            ? Effect.succeed([])
            : window === undefined
              ? sql<PayloadRow>`
            SELECT payload_json
            FROM orchestration_v2_projection_runs
            WHERE thread_id = ${threadId}
              ${recordIds(sql`run_id`, filter?.runIds)}
            ORDER BY ordinal ASC
          `
              : sql<PayloadRow>`
            SELECT payload_json FROM orchestration_v2_projection_runs
            WHERE thread_id = ${threadId}
              AND (status IN ('queued','preparing','starting','running','waiting')
                OR run_id IN (SELECT value FROM json_each(${cohortRunIds}))
                OR run_id = ${window.requiredRunId ?? null})
            ORDER BY ordinal ASC
          `,
          fields !== undefined && !fields.includes("attempts")
            ? Effect.succeed([])
            : window === undefined
              ? sql<PayloadRow>`
            SELECT payload_json
            FROM orchestration_v2_projection_run_attempts
            WHERE thread_id = ${threadId}
            ORDER BY run_id ASC, attempt_ordinal ASC
          `
              : sql<PayloadRow>`
            SELECT payload_json FROM orchestration_v2_projection_run_attempts
            WHERE thread_id = ${threadId}
              AND (status IN ('pending','starting','running','waiting')
                OR run_id IN (SELECT value FROM json_each(${cohortRunIds})))
            ORDER BY run_id ASC, attempt_ordinal ASC
          `,
          fields !== undefined && !fields.includes("nodes")
            ? Effect.succeed([])
            : window === undefined
              ? sql<PayloadRow>`
            SELECT payload_json
            FROM orchestration_v2_projection_nodes
            WHERE thread_id = ${threadId}
            ORDER BY COALESCE(started_at, ''), node_id ASC
          `
              : sql<PayloadRow>`
            -- Driven by the id list: a primary-key lookup per retained node instead
            -- of walking every node of the thread through the thread index.
            SELECT node.payload_json FROM json_each(${cohortNodeIds}) AS retained
            CROSS JOIN orchestration_v2_projection_nodes AS node
              ON node.node_id = retained.value
            WHERE node.thread_id = ${threadId}
            ORDER BY COALESCE(node.started_at, ''), node.node_id ASC
          `,
          fields !== undefined && !fields.includes("subagents")
            ? Effect.succeed([])
            : window === undefined
              ? sql<PayloadRow>`
            SELECT payload_json
            FROM orchestration_v2_projection_subagents
            WHERE thread_id = ${threadId}
              ${filter?.subagentChildThreadId === undefined ? sql`` : sql`AND child_thread_id = ${filter.subagentChildThreadId}`}
              ${filter?.subagentOrigin === undefined ? sql`` : sql`AND origin = ${filter.subagentOrigin}`}
            ORDER BY COALESCE(started_at, ''), subagent_id ASC
          `
              : sql<PayloadRow>`
            SELECT payload_json FROM orchestration_v2_projection_subagents
            WHERE thread_id = ${threadId}
              ${filter?.subagentChildThreadId === undefined ? sql`` : sql`AND child_thread_id = ${filter.subagentChildThreadId}`}
              ${filter?.subagentOrigin === undefined ? sql`` : sql`AND origin = ${filter.subagentOrigin}`}
              AND (status IN ('pending','starting','running','waiting')
                OR run_id IN (SELECT value FROM json_each(${cohortRunIds}))
                OR parent_node_id IN (SELECT value FROM json_each(${cohortNodeIds})))
            ORDER BY COALESCE(started_at, ''), subagent_id ASC
          `,
          fields !== undefined && !fields.includes("providerSessions")
            ? Effect.succeed([])
            : window === undefined
              ? sql<PayloadRow>`
            SELECT sessions.payload_json
            FROM orchestration_v2_projection_provider_sessions AS sessions
            INNER JOIN orchestration_v2_projection_provider_session_bindings AS bindings
              ON bindings.provider_session_id = sessions.provider_session_id
            WHERE bindings.thread_id = ${threadId}
            ORDER BY sessions.updated_at ASC, sessions.provider_session_id ASC
          `
              : sql<PayloadRow>`
            SELECT DISTINCT sessions.payload_json
            FROM orchestration_v2_projection_provider_sessions AS sessions
            INNER JOIN orchestration_v2_projection_provider_session_bindings AS bindings
              ON bindings.provider_session_id = sessions.provider_session_id
            LEFT JOIN orchestration_v2_projection_provider_threads AS threads
              ON threads.provider_session_id = sessions.provider_session_id
            WHERE bindings.thread_id = ${threadId}
              AND (sessions.status IN ('starting','running','waiting')
                OR threads.provider_thread_id IN (SELECT value FROM json_each(${cohortProviderThreadIds})))
            ORDER BY sessions.updated_at ASC, sessions.provider_session_id ASC
          `,
          // For one provider ID, probe its owner node and subagent by key.
          // The list query below would build both sets for the whole parent.
          fields !== undefined && !fields.includes("providerThreads")
            ? Effect.succeed([])
            : window === undefined && filter?.providerThreadId !== undefined
              ? sql<PayloadRow>`
            SELECT payload_json
            FROM orchestration_v2_projection_provider_threads AS pt
            WHERE (
              pt.thread_id = ${threadId}
              OR EXISTS (
                SELECT 1 FROM orchestration_v2_projection_nodes AS n
                WHERE n.node_id = pt.owner_node_id AND n.thread_id = ${threadId}
              )
              OR EXISTS (
                SELECT 1 FROM orchestration_v2_projection_subagents AS s
                  INDEXED BY orchestration_v2_projection_subagents_provider_thread_idx
                WHERE s.provider_thread_id = pt.provider_thread_id AND s.thread_id = ${threadId}
              )
            ) AND pt.provider_thread_id = ${filter.providerThreadId}
          `
              : window === undefined
                ? sql<PayloadRow>`
            SELECT payload_json
            FROM orchestration_v2_projection_provider_threads
            WHERE thread_id = ${threadId}
              OR owner_node_id IN (
                SELECT node_id
                FROM orchestration_v2_projection_nodes
                WHERE thread_id = ${threadId}
              )
              OR provider_thread_id IN (
                SELECT provider_thread_id
                FROM orchestration_v2_projection_subagents
                WHERE thread_id = ${threadId}
                  AND provider_thread_id IS NOT NULL
              )
            ORDER BY COALESCE(first_run_ordinal, 0), provider_thread_id ASC
          `
                : sql<PayloadRow>`
            SELECT payload_json FROM orchestration_v2_projection_provider_threads
            WHERE (thread_id = ${threadId} AND status = 'active')
              OR provider_thread_id IN (SELECT value FROM json_each(${cohortProviderThreadIds}))
              OR owner_node_id IN (SELECT value FROM json_each(${cohortNodeIds}))
            ORDER BY COALESCE(first_run_ordinal, 0), provider_thread_id ASC
          `,
          fields !== undefined && !fields.includes("providerTurns")
            ? Effect.succeed([])
            : window === undefined
              ? sql<PayloadRow>`
            SELECT payload_json
            FROM orchestration_v2_projection_provider_turns
            WHERE thread_id = ${threadId}
              ${filter?.providerTurnAttemptId === undefined ? sql`` : sql`AND run_attempt_id = ${filter.providerTurnAttemptId}`}
            ORDER BY provider_thread_id ASC, ordinal ASC
          `
              : sql<PayloadRow>`
            SELECT payload_json FROM orchestration_v2_projection_provider_turns
            WHERE thread_id = ${threadId}
              AND (status IN ('starting','running','waiting')
                OR provider_turn_id IN (SELECT value FROM json_each(${cohortProviderTurnIds}))
                OR node_id IN (SELECT value FROM json_each(${cohortNodeIds})))
            ORDER BY provider_thread_id ASC, ordinal ASC
          `,
          fields !== undefined && !fields.includes("runtimeRequests")
            ? Effect.succeed([])
            : window === undefined
              ? sql<PayloadRow>`
            SELECT payload_json
            FROM orchestration_v2_projection_runtime_requests
            WHERE thread_id = ${threadId}
            ORDER BY created_at ASC, runtime_request_id ASC
          `
              : sql<PayloadRow>`
            SELECT payload_json FROM orchestration_v2_projection_runtime_requests
            WHERE thread_id = ${threadId}
              AND (status IN ('pending','waiting')
                OR node_id IN (SELECT value FROM json_each(${cohortNodeIds}))
                OR provider_turn_id IN (SELECT value FROM json_each(${cohortProviderTurnIds}))
                -- Keep answer receipts for restored request families too. The
                -- same predicate drives shells and detailed request controls.
                OR EXISTS (
                  SELECT 1 FROM orchestration_v2_projection_runtime_requests pending
                  WHERE pending.thread_id = ${threadId} AND pending.status = 'pending'
                    AND REPLACE(REPLACE(pending.runtime_request_id, 'update-reopen:', ''), 'update-reopen-approval:', '') = REPLACE(REPLACE(orchestration_v2_projection_runtime_requests.runtime_request_id, 'update-reopen:', ''), 'update-reopen-approval:', '')
                ))
            ORDER BY created_at ASC, runtime_request_id ASC
          `,
          fields !== undefined && !fields.includes("messages")
            ? Effect.succeed([])
            : window === undefined
              ? sql<PayloadRow>`
                SELECT payload_json FROM orchestration_v2_projection_messages
                WHERE thread_id = ${threadId}
                  ${recordIds(sql`message_id`, filter?.messageIds)}
                  ${filter?.messageRoles === undefined ? sql`` : sql`AND role IN (SELECT value FROM json_each(${encodeIdList(filter.messageRoles)}))`}
                  ${filter?.messageRunIds === undefined ? sql`` : sql`AND run_id IN (SELECT value FROM json_each(${encodeIdList(filter.messageRunIds)}))`}
                ORDER BY created_at ASC, message_id ASC
              `
              : sql<PayloadRow>`
                SELECT payload_json FROM orchestration_v2_projection_messages AS message
                WHERE message.thread_id = ${threadId}
                  AND (
                    message.message_id IN (
                      SELECT value FROM json_each(${cohortMessageIds})
                    )
                    OR message.run_id IN (
                      SELECT run_id FROM orchestration_v2_projection_runs
                      WHERE thread_id = ${threadId}
                        AND status IN ('queued', 'preparing', 'starting', 'running', 'waiting')
                    )
                  )
                ORDER BY created_at ASC, message_id ASC
              `,
          fields !== undefined && !fields.includes("plans")
            ? Effect.succeed([])
            : window === undefined
              ? sql<PayloadRow>`
                SELECT payload_json FROM orchestration_v2_projection_plans
                WHERE thread_id = ${threadId} ORDER BY plan_id ASC
              `
              : sql<PayloadRow>`
                SELECT payload_json FROM orchestration_v2_projection_plans AS plan
                WHERE plan.thread_id = ${threadId}
                  AND (
                    plan.status = 'active'
                    OR plan.plan_id IN (
                      SELECT value FROM json_each(${cohortPlanIds})
                    )
                  )
                ORDER BY plan_id ASC
              `,
          fields !== undefined && !fields.includes("checkpointScopes")
            ? Effect.succeed([])
            : window === undefined
              ? sql<PayloadRow>`
            SELECT payload_json
            FROM orchestration_v2_projection_checkpoint_scopes
            WHERE thread_id = ${threadId}
            ORDER BY ordinal_within_parent ASC, scope_id ASC
          `
              : sql<PayloadRow>`
            SELECT payload_json FROM orchestration_v2_projection_checkpoint_scopes
            WHERE thread_id = ${threadId}
              AND (run_id IN (SELECT value FROM json_each(${cohortRunIds}))
                OR node_id IN (SELECT value FROM json_each(${cohortNodeIds})))
            ORDER BY ordinal_within_parent ASC, scope_id ASC
          `,
          fields !== undefined && !fields.includes("checkpoints")
            ? Effect.succeed([])
            : window === undefined
              ? sql<PayloadRow>`
            SELECT payload_json
            FROM orchestration_v2_projection_checkpoints
            WHERE thread_id = ${threadId}
            ORDER BY scope_id ASC, ordinal_within_scope ASC
          `
              : sql<PayloadRow>`
            SELECT payload_json FROM orchestration_v2_projection_checkpoints
            WHERE thread_id = ${threadId}
              AND (status IN ('pending','capturing')
                OR checkpoint_id IN (SELECT value FROM json_each(${cohortCheckpointIds}))
                OR run_id IN (SELECT value FROM json_each(${cohortRunIds}))
                OR node_id IN (SELECT value FROM json_each(${cohortNodeIds})))
            ORDER BY scope_id ASC, ordinal_within_scope ASC
          `,
          fields !== undefined && !fields.includes("contextHandoffs")
            ? Effect.succeed([])
            : window === undefined
              ? sql<PayloadRow>`
                SELECT payload_json FROM orchestration_v2_projection_context_handoffs
                WHERE thread_id = ${threadId} ORDER BY rowid ASC
              `
              : sql<PayloadRow>`
                SELECT payload_json FROM orchestration_v2_projection_context_handoffs AS handoff
                WHERE handoff.thread_id = ${threadId}
                  AND (
                    handoff.status IN ('pending', 'ready')
                    OR handoff.context_handoff_id IN (
                      SELECT value FROM json_each(${cohortHandoffIds})
                    )
                  )
                ORDER BY rowid ASC
              `,
          fields !== undefined && !fields.includes("contextTransfers")
            ? Effect.succeed([])
            : window === undefined
              ? sql<PayloadRow>`
            SELECT payload_json
            FROM orchestration_v2_projection_context_transfers
            WHERE source_thread_id = ${threadId} OR target_thread_id = ${threadId}
            ORDER BY rowid ASC
          `
              : sql<PayloadRow>`
            SELECT payload_json FROM orchestration_v2_projection_context_transfers
            WHERE (source_thread_id = ${threadId} OR target_thread_id = ${threadId})
              AND (status IN ('pending','running','waiting')
                OR target_run_id IN (SELECT value FROM json_each(${cohortRunIds}))
                OR json_extract(payload_json, '$.contextHandoffId') IN
                  (SELECT value FROM json_each(${cohortHandoffIds})))
            ORDER BY rowid ASC
          `,
        ]);

        const [
          runs,
          attempts,
          nodes,
          subagents,
          providerSessions,
          providerThreads,
          providerTurns,
          runtimeRequests,
          messages,
          plans,
          checkpointScopes,
          checkpoints,
          contextHandoffs,
          contextTransfers,
        ] = yield* Effect.all([
          decodeRows(decodeRunPayload, threadId)(runRows),
          decodeRows(decodeRunAttemptPayload, threadId)(attemptRows),
          decodeRows(decodeNodePayload, threadId)(nodeRows),
          decodeRows(decodeSubagentPayload, threadId)(subagentRows),
          decodeRows(decodeProviderSessionPayload, threadId)(providerSessionRows),
          decodeRows(decodeProviderThreadPayload, threadId)(providerThreadRows),
          decodeRows(decodeProviderTurnPayload, threadId)(providerTurnRows),
          decodeRows(decodeRuntimeRequestPayload, threadId)(runtimeRequestRows),
          decodeRows(decodeMessagePayload, threadId)(messageRows),
          decodeRows(decodePlanPayload, threadId)(planRows),
          decodeRows(decodeCheckpointScopePayload, threadId)(checkpointScopeRows),
          decodeRows(decodeCheckpointPayload, threadId)(checkpointRows),
          decodeRows(decodeContextHandoffPayload, threadId)(contextHandoffRows),
          decodeRows(decodeContextTransferPayload, threadId)(contextTransferRows),
        ]);
        // A metadata read must preserve message ordering without decoding tool output.
        const messageOrdinals = new Map<string, number>();
        if (fields !== undefined && fields.includes("messages") && messages.length > 1) {
          const rows = yield* sql<{ message_id: string; ordinal: number }>`
            SELECT json_extract(payload_json, '$.messageId') AS message_id, MIN(ordinal) AS ordinal
            FROM orchestration_v2_projection_turn_items
            WHERE thread_id = ${threadId} AND type IN ('user_message', 'assistant_message')
            GROUP BY json_extract(payload_json, '$.messageId')
          `;
          for (const row of rows) messageOrdinals.set(row.message_id, row.ordinal);
        }
        const orderedMessages = sortMessagesByTurnItemOrder(messages, turnItems, messageOrdinals);
        const projection = {
          thread,
          runs,
          attempts,
          nodes,
          subagents,
          providerSessions,
          providerThreads,
          providerTurns,
          runtimeRequests,
          messages: orderedMessages,
          plans,
          turnItems,
          checkpointScopes,
          checkpoints,
          contextHandoffs,
          contextTransfers,
          visibleTurnItems: [],
          updatedAt: thread.updatedAt,
        } satisfies OrchestrationV2ThreadProjection;
        return fields === undefined ? withLocalVisibleTurnItems(projection) : projection;
      }).pipe(
        Effect.mapError((cause) =>
          isProjectionStoreThreadNotFoundError(cause)
            ? cause
            : new ProjectionStoreReadError({
                threadId,
                cause,
              }),
        ),
      );

    const readProjection = (
      threadId: ThreadId,
      seenThreadIds: ReadonlySet<ThreadId>,
      window?: {
        readonly rowLimit: number;
        readonly userTurnLimit?: number | undefined;
        readonly anchorItemId?: TurnItemId | undefined;
        readonly requiredRunId?: RunId | undefined;
        readonly suppressLocal?: boolean | undefined;
        readonly boundLongTurns?: boolean | undefined;
        readonly report?: ThreadWindowReport | undefined;
        readonly historyAnchor?:
          | { readonly threadId: ThreadId; readonly itemId: TurnItemId }
          | undefined;
      },
    ): Effect.Effect<OrchestrationV2ThreadProjection, ProjectionStoreV2Error> =>
      Effect.gen(function* () {
        const localWindow =
          window?.suppressLocal === true ||
          (window?.historyAnchor !== undefined && window.historyAnchor.threadId !== threadId)
            ? { ...window, rowLimit: 0, anchorItemId: undefined }
            : window;
        const projection = yield* readCanonicalProjection(threadId, localWindow);
        const forkedFrom = projection.thread.forkedFrom;
        if (forkedFrom?.type !== "run" || seenThreadIds.has(forkedFrom.threadId)) {
          return withLocalVisibleTurnItems(projection);
        }

        // A row-limited segment without turn anchors must finish paging locally
        // before inherited user turns can influence the page boundary.
        if (
          window?.userTurnLimit !== undefined &&
          localWindow !== undefined &&
          localWindow.rowLimit > 0 &&
          projection.turnItems.length >= localWindow.rowLimit &&
          !projection.turnItems.some(isThreadHistoryUserTurn)
        ) {
          // The source's rows wait behind this segment's cursor.
          if (window.report) window.report.olderRowsUnloaded = true;
          return withLocalVisibleTurnItems(projection);
        }

        const sourceWindow =
          window === undefined
            ? undefined
            : yield* Effect.gen(function* () {
                const historyAnchor = window.historyAnchor;
                const anchorBelongsToSource = historyAnchor?.threadId === forkedFrom.threadId;
                const rows = yield* sql<{ readonly turn_item_id: string }>`
                  WITH fork_run AS (
                    SELECT ordinal
                    FROM orchestration_v2_projection_runs
                    WHERE thread_id = ${forkedFrom.threadId}
                      AND run_id = ${forkedFrom.runId}
                    LIMIT 1
                  ), fork_boundary AS (
                    SELECT (
                      SELECT item.ordinal
                      FROM orchestration_v2_projection_turn_items AS item
                      WHERE item.run_id = run.run_id
                      ORDER BY item.ordinal DESC
                      LIMIT 1
                    ) AS ordinal
                    FROM orchestration_v2_projection_runs AS run
                    WHERE run.thread_id = ${forkedFrom.threadId}
                      AND run.ordinal <= (SELECT ordinal FROM fork_run)
                      AND EXISTS (
                        SELECT 1
                        FROM orchestration_v2_projection_turn_items AS item
                        WHERE item.run_id = run.run_id
                        LIMIT 1
                      )
                    ORDER BY run.ordinal DESC
                    LIMIT 1
                  ), effective_boundary AS (
                    SELECT COALESCE(
                      (SELECT ordinal FROM fork_boundary),
                      (
                        SELECT ordinal
                        FROM orchestration_v2_projection_turn_items
                        WHERE thread_id = ${forkedFrom.threadId}
                          AND run_id IS NULL
                          AND (
                            json_extract(payload_json, '$.historyOrigin') = 'v1_import'
                            OR EXISTS (
                              SELECT 1
                              FROM orchestration_v2_projection_threads AS source_thread
                              WHERE source_thread.thread_id = ${forkedFrom.threadId}
                                AND json_extract(source_thread.payload_json, '$.continuationOrigin') = 'personal_continuation'
                            )
                          )
                        ORDER BY ordinal DESC, turn_item_id DESC
                        LIMIT 1
                      ),
                      -1
                    ) AS ordinal
                  )
                  SELECT turn_item_id
                  FROM orchestration_v2_projection_turn_items
                  WHERE thread_id = ${forkedFrom.threadId}
                    AND ordinal <= COALESCE(
                      (SELECT ordinal FROM effective_boundary),
                      -1
                    )
                    AND (
                      ${anchorBelongsToSource ? 1 : 0} = 0
                      OR ordinal <= COALESCE(
                        (SELECT ordinal FROM orchestration_v2_projection_turn_items
                         WHERE thread_id = ${forkedFrom.threadId}
                           AND turn_item_id = ${historyAnchor?.itemId ?? null}
                         LIMIT 1),
                        (SELECT ordinal FROM effective_boundary),
                        -1
                      )
                    )
                  ORDER BY ordinal DESC, turn_item_id DESC
                  LIMIT 1
                `;
                const anchor = rows[0]?.turn_item_id;
                const anchorIsInDescendant =
                  historyAnchor !== undefined &&
                  historyAnchor.threadId !== threadId &&
                  historyAnchor.threadId !== forkedFrom.threadId;
                return {
                  rowLimit: window.rowLimit,
                  userTurnLimit: window.userTurnLimit,
                  boundLongTurns: window.boundLongTurns,
                  report: window.report,
                  requiredRunId: forkedFrom.runId,
                  suppressLocal: anchor === undefined || anchorIsInDescendant,
                  ...(anchor === undefined || anchorIsInDescendant
                    ? {}
                    : { anchorItemId: TurnItemId.make(anchor) }),
                  ...(historyAnchor === undefined || historyAnchor.threadId === threadId
                    ? {}
                    : { historyAnchor }),
                };
              });

        const sourceProjection = yield* readProjection(
          forkedFrom.threadId,
          new Set([...seenThreadIds, threadId]),
          sourceWindow,
        );
        return {
          ...projection,
          visibleTurnItems: buildVisibleTurnItems({
            projection,
            sourceProjection,
          }),
        };
      }).pipe(
        Effect.mapError((cause) =>
          isProjectionStoreThreadNotFoundError(cause) || isProjectionStoreReadError(cause)
            ? cause
            : new ProjectionStoreReadError({ threadId, cause }),
        ),
      );

    const getLimitRecoveryCandidates = Effect.fn("ProjectionStore.getLimitRecoveryCandidates")(
      function* (options: Parameters<ProjectionStoreV2Shape["getLimitRecoveryCandidates"]>[0]) {
        // Indexed latest-run and root-error lookups avoid reading run histories,
        // counting transcript items, or walking fork ancestors on scheduler ticks.
        // A pending request holds the thread only when it really waits (see
        // isBlockingRuntimeRequest): a question the next message answers, or a
        // request an earlier run left behind, does not. A request whose run
        // cannot be found counts as the stopped run's, so it holds.
        const rows = yield* sql<{
          readonly payload_json: string;
          readonly run_id: string;
          readonly completed_at: string | null;
          readonly failure_payload_json: string;
          readonly last_error: string | null;
          readonly pending_request_payload_json: string | null;
          readonly pending_request_run_id: string | null;
        }>`
          SELECT t.payload_json, r.run_id, r.completed_at,
            item.payload_json AS failure_payload_json,
            (
              SELECT request.payload_json
              FROM orchestration_v2_projection_runtime_requests request
              WHERE request.thread_id = t.thread_id AND request.status = 'pending'
                  AND NOT (
                    request.kind = 'user_input'
                    AND json_extract(request.payload_json, '$.responseCapability.type') IS 'message'
                    AND EXISTS (
                      SELECT 1
                      FROM orchestration_v2_projection_runtime_requests origin
                      LEFT JOIN orchestration_v2_projection_nodes origin_node
                        ON origin_node.node_id = origin.node_id
                      LEFT JOIN orchestration_v2_projection_runs asking_run
                        ON asking_run.thread_id = request.thread_id
                        AND (
                          asking_run.run_id = origin_node.run_id
                          OR json_extract(asking_run.payload_json, '$.rootNodeId') = origin.node_id
                        )
                      WHERE origin.thread_id = request.thread_id
                        AND (
                          origin.runtime_request_id = request.runtime_request_id
                          OR (
                            request.runtime_request_id LIKE 'update-reopen%'
                            AND origin.runtime_request_id = REPLACE(REPLACE(request.runtime_request_id, 'update-reopen:', ''), 'update-reopen-approval:', '')
                          )
                        )
                        AND (
                          (
                            asking_run.run_id IS NOT NULL
                            AND asking_run.status IN ('completed', 'failed', 'cancelled', 'interrupted', 'rolled_back')
                            AND EXISTS (
                              SELECT 1
                              FROM orchestration_v2_projection_runs later
                              WHERE later.thread_id = request.thread_id
                                AND later.status = 'completed'
                                AND later.ordinal > asking_run.ordinal
                                AND json_extract(later.payload_json, '$.restartContinuationOfRunId') IS NULL
                                AND json_extract(later.payload_json, '$.usageLimitContinuationOfRunId') IS NULL
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-resume:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-fallback:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-reset:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-credits:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-billing:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-api:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-return:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-resume:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-fallback:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-reset:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-credits:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-billing:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-api:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-return:%'
                                AND json_extract(later.payload_json, '$.delegatedCompletion') IS NULL
                                AND NOT EXISTS (
                                  SELECT 1
                                  FROM orchestration_v2_projection_runtime_requests reasked
                                  LEFT JOIN orchestration_v2_projection_nodes reasked_node
                                    ON reasked_node.node_id = reasked.node_id
                                  WHERE reasked.thread_id = request.thread_id
                                    AND reasked.runtime_request_id <> request.runtime_request_id
                                    AND reasked.runtime_request_id NOT LIKE 'update-reopen%'
                                    AND REPLACE(REPLACE(reasked.runtime_request_id, 'update-reopen:', ''), 'update-reopen-approval:', '') = REPLACE(REPLACE(request.runtime_request_id, 'update-reopen:', ''), 'update-reopen-approval:', '')
                                    AND (
                                      reasked_node.run_id = later.run_id
                                      OR json_extract(later.payload_json, '$.rootNodeId') = reasked.node_id
                                    )
                                )
                            )
                          )
                          OR (
                            asking_run.run_id IS NULL
                            AND EXISTS (
                              SELECT 1
                              FROM orchestration_v2_projection_runs later
                              WHERE later.thread_id = request.thread_id
                                AND later.status = 'completed'
                                AND julianday(COALESCE(json_extract(later.payload_json, '$.startedAt'), later.completed_at)) > julianday(origin.created_at)
                                AND json_extract(later.payload_json, '$.restartContinuationOfRunId') IS NULL
                                AND json_extract(later.payload_json, '$.usageLimitContinuationOfRunId') IS NULL
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-resume:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-fallback:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-reset:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-credits:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-billing:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-api:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-return:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-resume:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-fallback:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-reset:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-credits:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-billing:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-api:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-return:%'
                                AND json_extract(later.payload_json, '$.delegatedCompletion') IS NULL
                                AND NOT EXISTS (
                                  SELECT 1
                                  FROM orchestration_v2_projection_runtime_requests reasked
                                  LEFT JOIN orchestration_v2_projection_nodes reasked_node
                                    ON reasked_node.node_id = reasked.node_id
                                  WHERE reasked.thread_id = request.thread_id
                                    AND reasked.runtime_request_id <> request.runtime_request_id
                                    AND reasked.runtime_request_id NOT LIKE 'update-reopen%'
                                    AND REPLACE(REPLACE(reasked.runtime_request_id, 'update-reopen:', ''), 'update-reopen-approval:', '') = REPLACE(REPLACE(request.runtime_request_id, 'update-reopen:', ''), 'update-reopen-approval:', '')
                                    AND (
                                      reasked_node.run_id = later.run_id
                                      OR json_extract(later.payload_json, '$.rootNodeId') = reasked.node_id
                                    )
                                )
                            )
                          )
                        )
                    )
                  )
              ORDER BY request.created_at DESC, request.runtime_request_id DESC
              LIMIT 1
            ) AS pending_request_payload_json,
            (
              SELECT COALESCE(node.run_id, owner.run_id)
              FROM orchestration_v2_projection_runtime_requests request
              LEFT JOIN orchestration_v2_projection_nodes node ON node.node_id = request.node_id
              LEFT JOIN orchestration_v2_projection_runs owner
                ON owner.thread_id = t.thread_id
                AND json_extract(owner.payload_json, '$.rootNodeId') = request.node_id
              WHERE request.thread_id = t.thread_id AND request.status = 'pending'
                  AND NOT (
                    request.kind = 'user_input'
                    AND json_extract(request.payload_json, '$.responseCapability.type') IS 'message'
                    AND EXISTS (
                      SELECT 1
                      FROM orchestration_v2_projection_runtime_requests origin
                      LEFT JOIN orchestration_v2_projection_nodes origin_node
                        ON origin_node.node_id = origin.node_id
                      LEFT JOIN orchestration_v2_projection_runs asking_run
                        ON asking_run.thread_id = request.thread_id
                        AND (
                          asking_run.run_id = origin_node.run_id
                          OR json_extract(asking_run.payload_json, '$.rootNodeId') = origin.node_id
                        )
                      WHERE origin.thread_id = request.thread_id
                        AND (
                          origin.runtime_request_id = request.runtime_request_id
                          OR (
                            request.runtime_request_id LIKE 'update-reopen%'
                            AND origin.runtime_request_id = REPLACE(REPLACE(request.runtime_request_id, 'update-reopen:', ''), 'update-reopen-approval:', '')
                          )
                        )
                        AND (
                          (
                            asking_run.run_id IS NOT NULL
                            AND asking_run.status IN ('completed', 'failed', 'cancelled', 'interrupted', 'rolled_back')
                            AND EXISTS (
                              SELECT 1
                              FROM orchestration_v2_projection_runs later
                              WHERE later.thread_id = request.thread_id
                                AND later.status = 'completed'
                                AND later.ordinal > asking_run.ordinal
                                AND json_extract(later.payload_json, '$.restartContinuationOfRunId') IS NULL
                                AND json_extract(later.payload_json, '$.usageLimitContinuationOfRunId') IS NULL
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-resume:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-fallback:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-reset:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-credits:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-billing:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-api:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-return:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-resume:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-fallback:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-reset:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-credits:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-billing:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-api:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-return:%'
                                AND json_extract(later.payload_json, '$.delegatedCompletion') IS NULL
                                AND NOT EXISTS (
                                  SELECT 1
                                  FROM orchestration_v2_projection_runtime_requests reasked
                                  LEFT JOIN orchestration_v2_projection_nodes reasked_node
                                    ON reasked_node.node_id = reasked.node_id
                                  WHERE reasked.thread_id = request.thread_id
                                    AND reasked.runtime_request_id <> request.runtime_request_id
                                    AND reasked.runtime_request_id NOT LIKE 'update-reopen%'
                                    AND REPLACE(REPLACE(reasked.runtime_request_id, 'update-reopen:', ''), 'update-reopen-approval:', '') = REPLACE(REPLACE(request.runtime_request_id, 'update-reopen:', ''), 'update-reopen-approval:', '')
                                    AND (
                                      reasked_node.run_id = later.run_id
                                      OR json_extract(later.payload_json, '$.rootNodeId') = reasked.node_id
                                    )
                                )
                            )
                          )
                          OR (
                            asking_run.run_id IS NULL
                            AND EXISTS (
                              SELECT 1
                              FROM orchestration_v2_projection_runs later
                              WHERE later.thread_id = request.thread_id
                                AND later.status = 'completed'
                                AND julianday(COALESCE(json_extract(later.payload_json, '$.startedAt'), later.completed_at)) > julianday(origin.created_at)
                                AND json_extract(later.payload_json, '$.restartContinuationOfRunId') IS NULL
                                AND json_extract(later.payload_json, '$.usageLimitContinuationOfRunId') IS NULL
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-resume:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-fallback:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-reset:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-credits:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-billing:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-api:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-return:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-resume:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-fallback:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-reset:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-credits:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-billing:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-api:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-return:%'
                                AND json_extract(later.payload_json, '$.delegatedCompletion') IS NULL
                                AND NOT EXISTS (
                                  SELECT 1
                                  FROM orchestration_v2_projection_runtime_requests reasked
                                  LEFT JOIN orchestration_v2_projection_nodes reasked_node
                                    ON reasked_node.node_id = reasked.node_id
                                  WHERE reasked.thread_id = request.thread_id
                                    AND reasked.runtime_request_id <> request.runtime_request_id
                                    AND reasked.runtime_request_id NOT LIKE 'update-reopen%'
                                    AND REPLACE(REPLACE(reasked.runtime_request_id, 'update-reopen:', ''), 'update-reopen-approval:', '') = REPLACE(REPLACE(request.runtime_request_id, 'update-reopen:', ''), 'update-reopen-approval:', '')
                                    AND (
                                      reasked_node.run_id = later.run_id
                                      OR json_extract(later.payload_json, '$.rootNodeId') = reasked.node_id
                                    )
                                )
                            )
                          )
                        )
                    )
                  )
              ORDER BY request.created_at DESC, request.runtime_request_id DESC
              LIMIT 1
            ) AS pending_request_run_id,
            (
              SELECT json_extract(session.payload_json, '$.lastError')
              -- Bindings first (CROSS JOIN pins the order): about one binding per thread.
              -- Sessions first walked every session of the provider instance per thread.
              FROM orchestration_v2_projection_provider_session_bindings binding
              CROSS JOIN orchestration_v2_projection_provider_sessions session
                ON session.provider_session_id = binding.provider_session_id
              WHERE binding.thread_id = t.thread_id
                AND session.provider_instance_id = t.provider_instance_id
              ORDER BY session.updated_at DESC, session.provider_session_id DESC
              LIMIT 1
            ) AS last_error
          FROM orchestration_v2_projection_threads t
          INNER JOIN orchestration_v2_projection_runs r ON r.run_id = (
            SELECT latest.run_id FROM orchestration_v2_projection_runs latest
            WHERE latest.thread_id = t.thread_id
              AND latest.status <> 'queued'
              AND NOT (
                latest.status = 'cancelled'
                AND json_extract(latest.payload_json, '$.startedAt') IS NULL
              )
            -- latestExecutedRun: the run that ended last (runRanAfter).
            ORDER BY latest.completed_at IS NULL DESC, latest.completed_at DESC,
              latest.ordinal DESC, latest.run_id DESC
            LIMIT 1
          ) AND r.status = 'failed'
          INNER JOIN orchestration_v2_projection_turn_items item ON item.turn_item_id = (
            SELECT error.turn_item_id FROM orchestration_v2_projection_turn_items error
            WHERE error.thread_id = t.thread_id AND error.run_id = r.run_id
              AND error.type = 'error' AND error.status = 'failed'
              AND error.node_id IS json_extract(r.payload_json, '$.rootNodeId')
            ORDER BY error.updated_at DESC, error.ordinal DESC, error.turn_item_id DESC
            LIMIT 1
          )
          WHERE t.deleted_at IS NULL
            AND t.archived_at IS NULL
            AND json_extract(t.payload_json, '$.archivedAt') IS NULL
            AND json_extract(t.payload_json, '$.settledOverride') IS NOT 'settled'
            AND json_extract(item.payload_json, '$.failure.class') = 'usage_limit'
            AND (
              (
                json_extract(t.payload_json, '$.limitRecovery.runId') IS r.run_id
                AND json_extract(t.payload_json, '$.limitRecovery.resetAt') IS json_extract(item.payload_json, '$.failure.resetAt')
                AND (
                  json_extract(t.payload_json, '$.limitRecovery.autoResume') = 1
                  OR json_extract(t.payload_json, '$.limitRecovery.checkNow') = 1
                  -- Auto-continue off: still watched for a new subscription
                  -- (no resume) while the old limit's reset is ahead.
                  OR julianday(json_extract(t.payload_json, '$.limitRecovery.resetAt')) > julianday(${DateTime.formatIso(options.now)})
                )
                AND (
                  json_extract(t.payload_json, '$.snoozedUntil') IS NULL
                  OR julianday(json_extract(t.payload_json, '$.snoozedUntil')) <= julianday(${DateTime.formatIso(options.now)})
                  OR (json_extract(t.payload_json, '$.limitRecovery.snooze') = 1
                    AND julianday(json_extract(t.payload_json, '$.snoozedUntil')) = julianday(json_extract(t.payload_json, '$.limitRecovery.resetAt')))
                )
              )
              OR (
                (
                  json_extract(t.payload_json, '$.limitRecovery.runId') IS NOT r.run_id
                  OR json_extract(t.payload_json, '$.limitRecovery.resetAt') IS NOT json_extract(item.payload_json, '$.failure.resetAt')
                )
                AND (
                  ${booleanInt(options.autoResume)}
                  OR (${booleanInt(options.snooze)} AND julianday(json_extract(item.payload_json, '$.failure.resetAt')) > julianday(${DateTime.formatIso(options.now)}))
                )
              )
            )
            AND NOT EXISTS (
              SELECT 1 FROM orchestration_v2_projection_runtime_requests request
              LEFT JOIN orchestration_v2_projection_nodes node ON node.node_id = request.node_id
              LEFT JOIN orchestration_v2_projection_runs owner
                ON owner.thread_id = t.thread_id
                AND json_extract(owner.payload_json, '$.rootNodeId') = request.node_id
              WHERE request.thread_id = t.thread_id AND request.status = 'pending'
                AND NOT (
                  request.kind = 'user_input'
                  AND json_extract(request.payload_json, '$.responseCapability.type') IS 'message'
                )
                AND COALESCE(node.run_id, owner.run_id, r.run_id) = r.run_id
            )
          ORDER BY t.thread_id
        `;
        const candidates: Array<ProjectionLimitRecoveryCandidate> = [];
        for (const row of rows) {
          const thread = yield* decodeThreadPayload(row.payload_json);
          const item = yield* decodeTurnItemPayload(row.failure_payload_json);
          const summary = threadErrorSummary(
            item.type === "error" ? item.failure : null,
            row.last_error,
          );
          if (summary.lastErrorClass !== "usage_limit") continue;
          const request =
            row.pending_request_payload_json === null
              ? null
              : yield* decodeRuntimeRequestPayload(row.pending_request_payload_json);
          // With its detail, so the worker sees the request holds nothing too.
          const pendingRuntimeRequest: PendingLimitRecoveryRequest | null =
            request === null
              ? null
              : {
                  id: request.id,
                  kind: request.kind,
                  createdAt: request.createdAt,
                  responseCapability: request.responseCapability,
                  runId:
                    row.pending_request_run_id === null
                      ? undefined
                      : RunId.make(row.pending_request_run_id),
                };
          candidates.push({
            id: thread.id,
            providerInstanceId: thread.providerInstanceId,
            model: thread.modelSelection.model,
            status: "failed",
            lastErrorClass: summary.lastErrorClass,
            usageLimitResetAt: summary.usageLimitResetAt,
            latestRunId: RunId.make(row.run_id),
            latestRunCompletedAt:
              row.completed_at === null ? null : DateTime.makeUnsafe(row.completed_at),
            updatedAt: thread.updatedAt,
            archivedAt: thread.archivedAt,
            settledOverride: thread.settledOverride,
            pendingRuntimeRequest,
            limitRecovery: thread.limitRecovery ?? null,
            snoozedUntil: thread.snoozedUntil ?? null,
          });
        }
        return candidates;
      },
      Effect.mapError((cause) => new ProjectionStoreSetupError({ cause })),
    );

    const getRecoveryThreadIds = Effect.fn("ProjectionStore.getRecoveryThreadIds")(
      function* (
        kind: ProjectionRecoveryKind,
        options?: { readonly since?: DateTime.Utc | undefined },
      ) {
        const ordered = (candidates: Statement.Fragment) =>
          sql<{ readonly thread_id: string }>`
            SELECT thread_id FROM orchestration_v2_projection_threads
            WHERE deleted_at IS NULL
              AND thread_id IN (${candidates})
              ${kind === "queued-runs" || kind === "update-interrupted" || kind === "update-requeue" || kind === "lost-background-work" ? sql`AND archived_at IS NULL` : sql``}
            ORDER BY updated_at ASC, thread_id ASC
          `.pipe(Effect.map((rows) => rows.map((row) => ThreadId.make(row.thread_id))));

        if (kind === "subagent-results") {
          // A parent can own hundreds of children. Seek transfers by source
          // and yield between ID ranges, all from one consistent snapshot.
          // Apply the deletion filter and delivery order once across pages.
          return yield* withReadSnapshot(
            sql,
            Effect.gen(function* () {
              const ids = yield* sql<{ readonly thread_id: string }>`
                SELECT thread_id FROM orchestration_v2_projection_threads
                WHERE thread_id IS NOT NULL ORDER BY thread_id ASC
              `;
              const matches: string[] = [];
              for (let start = 0; start < ids.length; start += RECOVERY_THREAD_PAGE_SIZE) {
                if (start > 0) yield* Effect.yieldNow;
                const first = ids[start]!.thread_id;
                const last =
                  ids[Math.min(start + RECOVERY_THREAD_PAGE_SIZE, ids.length) - 1]!.thread_id;
                const page = yield* sql<{ readonly thread_id: string }>`
                  SELECT child.thread_id FROM orchestration_v2_projection_threads AS child
                  WHERE child.thread_id BETWEEN ${first} AND ${last}
                    AND child.deleted_at IS NULL
                    AND CASE WHEN json_valid(child.payload_json) THEN
                      json_extract(child.payload_json, '$.lineage.relationshipToParent') = 'subagent'
                      AND json_extract(child.payload_json, '$.lineage.parentThreadId') IS NOT NULL
                      AND json_extract(child.payload_json, '$.forkedFrom.type') = 'node'
                      AND (
                        SELECT status FROM orchestration_v2_projection_runs
                        WHERE thread_id = child.thread_id
                        ORDER BY ordinal DESC LIMIT 1
                      ) IN ('completed', 'interrupted', 'failed', 'cancelled', 'rolled_back')
                      AND NOT EXISTS (
                        SELECT 1 FROM orchestration_v2_projection_context_transfers
                          INDEXED BY orchestration_v2_projection_context_transfers_source_thread_idx
                        WHERE source_thread_id = child.thread_id
                          AND target_thread_id = json_extract(child.payload_json, '$.lineage.parentThreadId')
                          AND type = 'subagent_result'
                          AND (json_extract(payload_json, '$.sourcePoint.runId') IS NULL
                            OR json_extract(payload_json, '$.sourcePoint.runId') = (
                              SELECT run_id FROM orchestration_v2_projection_runs
                              WHERE thread_id = child.thread_id
                              ORDER BY ordinal DESC LIMIT 1
                            ))
                      )
                      -- finalizeAppOwnedSubagent returns for these without writing,
                      -- after reading the parent's whole projection (~115 ms for a
                      -- parent with hundreds of tasks). They matched on every boot
                      -- and held the connection for most of recovery.
                      -- No app-owned task row for this child in the parent.
                      AND EXISTS (
                        SELECT 1 FROM orchestration_v2_projection_subagents AS task
                        WHERE task.subagent_id = json_extract(child.payload_json, '$.forkedFrom.nodeId')
                          AND task.thread_id = json_extract(child.payload_json, '$.lineage.parentThreadId')
                          AND task.child_thread_id = child.thread_id
                          AND task.origin = 'app_owned'
                      )
                      -- An earlier result is final: its run completed or is gone, or
                      -- the parent disposed of the task's delivery.
                      AND NOT EXISTS (
                        SELECT 1 FROM orchestration_v2_projection_context_transfers AS result
                          INDEXED BY orchestration_v2_projection_context_transfers_source_thread_idx
                        LEFT JOIN orchestration_v2_projection_runs AS source
                          ON source.thread_id = child.thread_id
                          AND source.run_id = json_extract(result.payload_json, '$.sourcePoint.runId')
                        WHERE result.source_thread_id = child.thread_id
                          AND result.target_thread_id = json_extract(child.payload_json, '$.lineage.parentThreadId')
                          AND result.type = 'subagent_result'
                          AND (source.run_id IS NULL
                            OR source.status = 'completed'
                            OR EXISTS (
                              SELECT 1 FROM orchestration_v2_projection_subagents AS task
                              WHERE task.subagent_id = json_extract(child.payload_json, '$.forkedFrom.nodeId')
                                AND CASE WHEN json_valid(task.payload_json)
                                  THEN json_extract(task.payload_json, '$.completionDelivery.state') = 'disposed'
                                  ELSE 0 END
                            ))
                      )
                    ELSE 0 END
                `;
                for (const row of page) matches.push(row.thread_id);
              }
              if (matches.length === 0) return [];
              return yield* ordered(sql`SELECT value FROM json_each(${encodeIdList(matches)})`);
            }),
          );
        }

        const candidates = (() => {
          switch (kind) {
            case "deferred-resolutions":
              return sql`
                SELECT thread_id FROM orchestration_v2_projection_threads
                WHERE json_extract(payload_json, '$.deferredResolution.runId') IS NOT NULL
                  AND json_extract(payload_json, '$.deferredResolution.revoked') IS NOT 1
              `;
            case "queued-runs":
              return sql`
                SELECT thread_id FROM orchestration_v2_projection_runs
                WHERE status = 'queued'
                  AND NOT EXISTS (
                    SELECT 1 FROM orchestration_v2_projection_runs AS active
                    WHERE active.thread_id = orchestration_v2_projection_runs.thread_id
                      AND active.status IN ('preparing', 'starting', 'running', 'waiting')
                  )
              `;
            case "delegated-completions":
              return sql`
                SELECT thread_id FROM orchestration_v2_projection_runs
                WHERE CASE WHEN json_valid(payload_json)
                  THEN json_type(payload_json, '$.delegatedCompletion.delivery') = 'object'
                  ELSE 0 END
              `;
            case "update-interrupted":
              return sql`
                SELECT latest.thread_id FROM orchestration_v2_projection_runs AS latest
                WHERE latest.status = 'interrupted'
                  -- An update restarts within minutes; older stops stay put.
                  AND latest.completed_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 day')
                  AND NOT EXISTS (
                    SELECT 1 FROM orchestration_v2_projection_runs AS later
                    WHERE later.thread_id = latest.thread_id
                      AND later.status <> 'queued'
                      AND later.ordinal > latest.ordinal
                      -- The update cancelled the messages queued behind it first;
                      -- they never started and keep their later ordinals.
                      AND NOT (
                        later.status = 'cancelled'
                        AND CASE WHEN json_valid(later.payload_json)
                          THEN json_extract(later.payload_json, '$.cancelledForUpdate') IS 1
                          ELSE 0 END
                      )
                  )
                  AND EXISTS (
                    SELECT 1 FROM orchestration_v2_projection_turn_items AS item
                    WHERE item.run_id = latest.run_id
                      AND item.type = 'run_interrupt_request'
                      AND CASE WHEN json_valid(item.payload_json)
                        THEN json_extract(item.payload_json, '$.cause') = 'service_update'
                        ELSE 0 END
                  )
              `;
            case "update-requeue":
              return sql`
                SELECT thread_id FROM orchestration_v2_projection_runs
                WHERE status = 'cancelled'
                  -- An update restarts within minutes; older cancellations stay put.
                  AND completed_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 day')
                  AND CASE WHEN json_valid(payload_json)
                    THEN json_extract(payload_json, '$.cancelledForUpdate') = 1
                    ELSE 0 END
              `;
            case "stranded-subagents":
              return sql`
                SELECT thread_id FROM orchestration_v2_projection_subagents
                WHERE origin = 'provider_native'
                  AND status IN ('pending', 'starting', 'running', 'waiting')
                UNION
                SELECT thread_id FROM orchestration_v2_projection_turn_items
                WHERE type = 'subagent'
                  AND status IN ('pending', 'running', 'waiting')
                  AND CASE WHEN json_valid(payload_json)
                    THEN json_extract(payload_json, '$.origin') = 'provider_native'
                    ELSE 0 END
                UNION
                SELECT subagents.child_thread_id FROM orchestration_v2_projection_subagents AS subagents
                WHERE subagents.child_thread_id IS NOT NULL
                  AND subagents.origin = 'provider_native'
                  AND EXISTS (
                    SELECT 1 FROM orchestration_v2_projection_nodes AS node
                    WHERE node.thread_id = subagents.child_thread_id
                      AND node.run_id IS NULL
                      AND node.kind = 'root_turn'
                      AND node.status IN ('pending', 'running', 'waiting')
                  )
              `;
            case "lost-background-work":
              return sql`
                SELECT latest.thread_id FROM orchestration_v2_projection_runs AS latest
                WHERE latest.status IN ('completed', 'cancelled', 'failed')
                  -- Older losses wait for a person, like turns an update cut off.
                  AND latest.completed_at >= ${
                    options?.since === undefined
                      ? sql`strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 day')`
                      : DateTime.formatIso(options.since)
                  }
                  -- Lost work on a settled run, or the automatic turn for it that failed to start.
                  -- The text test keeps the JSON parse to the few rows that can match.
                  AND CASE
                    WHEN latest.status = 'failed'
                      THEN instr(latest.payload_json, '"userMessageId":"message:restart-continuation:') > 0
                    WHEN instr(latest.payload_json, '"restartCancelledBackgroundWork"') > 0
                      AND json_valid(latest.payload_json)
                      THEN json_array_length(latest.payload_json, '$.restartCancelledBackgroundWork') > 0
                    ELSE 0 END
                  AND NOT EXISTS (
                    SELECT 1 FROM orchestration_v2_projection_runs AS later
                    WHERE later.thread_id = latest.thread_id
                      AND later.ordinal > latest.ordinal
                      -- A rolled-back run left no turn behind.
                      AND later.status <> 'rolled_back'
                  )
                UNION
                SELECT thread_id FROM orchestration_v2_projection_provider_threads
                WHERE owner_node_id IS NULL
                  AND instr(payload_json, '"pendingBackgroundTasks":[]') = 0
                  AND CASE WHEN json_valid(payload_json)
                    THEN json_array_length(payload_json, '$.pendingBackgroundTasks') > 0
                    ELSE 0 END
              `;
            case "runtime":
              return sql`
                WITH pending_provider_threads AS MATERIALIZED (
                  SELECT provider_thread_id, thread_id, owner_node_id
                  FROM orchestration_v2_projection_provider_threads
                  WHERE status = 'active'
                    OR CASE WHEN json_valid(payload_json)
                      THEN json_array_length(payload_json, '$.pendingBackgroundTasks') > 0
                      ELSE 0 END
                )
                -- The partial index covers both branches. A separate queued
                -- lookup would scan every historical run on a cold database.
                SELECT thread_id FROM orchestration_v2_projection_runs
                  INDEXED BY orchestration_v2_projection_runs_recovery_idx
                WHERE status IN ('queued', 'preparing', 'starting', 'running', 'waiting')
                  AND (status <> 'queued'
                    OR CASE WHEN json_valid(payload_json)
                      THEN json_extract(payload_json, '$.queueHeld') IS NOT 1
                      ELSE 1 END)
                UNION
                SELECT thread_id FROM orchestration_v2_projection_runtime_requests
                WHERE status = 'pending'
                UNION
                SELECT bindings.thread_id
                FROM orchestration_v2_projection_provider_sessions AS sessions
                CROSS JOIN orchestration_v2_projection_provider_session_bindings AS bindings
                  ON bindings.provider_session_id = sessions.provider_session_id
                WHERE sessions.status NOT IN ('stopped', 'error')
                UNION
                SELECT thread_id FROM pending_provider_threads
                UNION
                SELECT nodes.thread_id FROM pending_provider_threads
                CROSS JOIN orchestration_v2_projection_nodes AS nodes
                  ON nodes.node_id = pending_provider_threads.owner_node_id
                UNION
                SELECT subagents.thread_id FROM pending_provider_threads
                CROSS JOIN orchestration_v2_projection_subagents AS subagents
                  ON subagents.provider_thread_id = pending_provider_threads.provider_thread_id
                UNION
                SELECT subagents.child_thread_id FROM orchestration_v2_projection_subagents AS subagents
                WHERE subagents.child_thread_id IS NOT NULL
                  AND EXISTS (
                    SELECT 1 FROM orchestration_v2_projection_nodes AS node
                    WHERE node.thread_id = subagents.child_thread_id
                      AND node.run_id IS NULL
                      AND node.kind = 'root_turn'
                      AND node.status IN ('pending', 'running', 'waiting')
                  )
                UNION
                SELECT item.thread_id FROM orchestration_v2_projection_turn_items AS item
                WHERE NOT EXISTS (
                    SELECT 1 FROM orchestration_v2_projection_runs AS run
                    WHERE run.run_id = item.run_id AND run.status = 'rolled_back'
                  )
                  AND type IN ('command_execution', 'dynamic_tool', 'subagent')
                  AND status IN ('pending', 'running', 'waiting')
                UNION
                SELECT thread_id FROM orchestration_v2_effect_outbox
                WHERE status IN ('pending', 'running')
              `;
          }
        })();
        return yield* ordered(candidates);
      },
      Effect.mapError((cause) => new ProjectionStoreSetupError({ cause })),
    );

    // Decode every canonical row once. Full thread reads repeat shared sessions,
    // provider threads, transfers, and inherited fork histories for each owner.
    const getUnreadableThreadIds = Effect.fn("ProjectionStore.getUnreadableThreadIds")(
      function* () {
        const actualThreadIds = new Set<ThreadId>();
        const unreadable = new Set<ThreadId>();
        const forkChildren = new Map<ThreadId, Array<ThreadId>>();
        const tables: ReadonlyArray<{
          readonly name: string;
          readonly id: string;
          readonly decode: (payload: string, entityId: string) => Effect.Effect<unknown, unknown>;
        }> = [
          {
            name: "threads",
            id: "thread_id",
            decode: (payload: string, entityId: string) =>
              decodeThreadPayload(payload).pipe(
                Effect.tap((thread) =>
                  Effect.sync(() => {
                    if (thread.forkedFrom?.type !== "run") return;
                    const sourceId = thread.forkedFrom.threadId;
                    const children = forkChildren.get(sourceId) ?? [];
                    children.push(ThreadId.make(entityId));
                    forkChildren.set(sourceId, children);
                  }),
                ),
              ),
          },
          { name: "runs", id: "run_id", decode: (payload) => decodeRunPayload(payload) },
          {
            name: "run_attempts",
            id: "attempt_id",
            decode: (payload) => decodeRunAttemptPayload(payload),
          },
          { name: "nodes", id: "node_id", decode: (payload) => decodeNodePayload(payload) },
          {
            name: "subagents",
            id: "subagent_id",
            decode: (payload) => decodeSubagentPayload(payload),
          },
          {
            name: "provider_sessions",
            id: "provider_session_id",
            decode: (payload) => decodeProviderSessionPayload(payload),
          },
          {
            name: "provider_threads",
            id: "provider_thread_id",
            decode: (payload) => decodeProviderThreadPayload(payload),
          },
          {
            name: "provider_turns",
            id: "provider_turn_id",
            decode: (payload) => decodeProviderTurnPayload(payload),
          },
          {
            name: "runtime_requests",
            id: "runtime_request_id",
            decode: (payload) => decodeRuntimeRequestPayload(payload),
          },
          {
            name: "messages",
            id: "message_id",
            decode: (payload) => decodeMessagePayload(payload),
          },
          { name: "plans", id: "plan_id", decode: decodePlanPayload },
          {
            name: "turn_items",
            id: "turn_item_id",
            decode: (payload) => decodeTurnItemPayload(payload),
          },
          {
            name: "checkpoint_scopes",
            id: "scope_id",
            decode: (payload) => decodeCheckpointScopePayload(payload),
          },
          {
            name: "checkpoints",
            id: "checkpoint_id",
            decode: (payload) => decodeCheckpointPayload(payload),
          },
          {
            name: "context_handoffs",
            id: "context_handoff_id",
            decode: (payload) => decodeContextHandoffPayload(payload),
          },
          {
            name: "context_transfers",
            id: "context_transfer_id",
            decode: (payload) => decodeContextTransferPayload(payload),
          },
        ];
        const pageSize = 500;
        for (const table of tables) {
          let afterRowId = 0;
          while (true) {
            const rows = yield* sql<{
              readonly row_id: number;
              readonly entity_id: string;
              readonly thread_id: string | null;
              readonly target_thread_id: string | null;
              readonly payload_json: string;
            }>`
              SELECT rowid AS row_id, ${sql(table.id)} AS entity_id,
                ${sql(table.name === "context_transfers" ? "source_thread_id" : "thread_id")} AS thread_id,
                ${table.name === "context_transfers" ? sql`target_thread_id` : sql`NULL`} AS target_thread_id,
                payload_json
              FROM ${sql(`orchestration_v2_projection_${table.name}`)}
              WHERE rowid > ${afterRowId}
              ORDER BY rowid ASC LIMIT ${pageSize}
            `;
            for (const row of rows) {
              if (table.name === "threads") actualThreadIds.add(ThreadId.make(row.entity_id));
              const decoded = yield* Effect.exit(
                Effect.suspend(() => table.decode(row.payload_json, row.entity_id)),
              );
              if (decoded._tag === "Success") continue;
              if (table.name === "provider_sessions") {
                const bindings = yield* sql<{ readonly thread_id: string }>`
                  SELECT thread_id FROM orchestration_v2_projection_provider_session_bindings
                  WHERE provider_session_id = ${row.entity_id}
                `;
                for (const binding of bindings) unreadable.add(ThreadId.make(binding.thread_id));
              } else {
                if (row.thread_id !== null) unreadable.add(ThreadId.make(row.thread_id));
                if (row.target_thread_id !== null)
                  unreadable.add(ThreadId.make(row.target_thread_id));
              }
              if (table.name === "provider_threads") {
                const owners = yield* sql<{ readonly thread_id: string }>`
                  SELECT thread_id FROM orchestration_v2_projection_nodes
                  WHERE node_id = (
                    SELECT owner_node_id FROM orchestration_v2_projection_provider_threads
                    WHERE provider_thread_id = ${row.entity_id}
                  )
                  UNION
                  SELECT thread_id FROM orchestration_v2_projection_subagents
                  WHERE provider_thread_id = ${row.entity_id}
                `;
                for (const owner of owners) unreadable.add(ThreadId.make(owner.thread_id));
              }
            }
            if (rows.length < pageSize) break;
            afterRowId = rows[rows.length - 1]!.row_id;
            yield* Effect.yieldNow;
          }
        }
        // A full fork projection also reads its source. Propagate decode failures
        // and missing sources through the same ancestry without loading history.
        const pending = [
          ...unreadable,
          ...[...forkChildren.keys()].filter((sourceId) => !actualThreadIds.has(sourceId)),
        ];
        for (let index = 0; index < pending.length; index += 1) {
          for (const childId of forkChildren.get(pending[index]!) ?? []) {
            if (unreadable.has(childId)) continue;
            unreadable.add(childId);
            pending.push(childId);
          }
        }
        return [...unreadable].filter((threadId) => actualThreadIds.has(threadId)).sort();
      },
      Effect.mapError((cause) => new ProjectionStoreSetupError({ cause })),
    );

    // SQLite trim defaults to ASCII spaces; compact recognition uses JavaScript trim.
    const javascriptTrimWhitespace =
      " \t\n\r\v\f\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff";

    // Startup needs execution metadata, not the transcript or inherited fork history.
    const getTurnStartContext: ProjectionStoreV2Shape["getTurnStartContext"] = (threadId, runId) =>
      withReadSnapshot(
        sql,
        Effect.gen(function* () {
          const thread = yield* getThread(threadId);
          const runs = yield* sql<PayloadRow>`
              SELECT payload_json FROM orchestration_v2_projection_runs
              WHERE thread_id = ${threadId} ORDER BY ordinal ASC
            `.pipe(Effect.flatMap(decodeRows(decodeRunPayload, threadId)));
          const attempts = yield* sql<PayloadRow>`
              SELECT payload_json FROM orchestration_v2_projection_run_attempts
              WHERE thread_id = ${threadId} ORDER BY run_id ASC, attempt_ordinal ASC
            `.pipe(Effect.flatMap(decodeRows(decodeRunAttemptPayload, threadId)));
          const nodes = yield* sql<PayloadRow>`
              SELECT payload_json FROM orchestration_v2_projection_nodes
              WHERE thread_id = ${threadId} AND node_id IN (SELECT json_extract(payload_json, '$.rootNodeId') FROM orchestration_v2_projection_runs WHERE thread_id = ${threadId} AND run_id = ${runId}) ORDER BY node_id ASC
            `.pipe(Effect.flatMap(decodeRows(decodeNodePayload, threadId)));
          const subagents = yield* sql<PayloadRow>`
              SELECT payload_json FROM orchestration_v2_projection_subagents
              WHERE thread_id = ${threadId} ORDER BY subagent_id ASC
            `.pipe(Effect.flatMap(decodeRows(decodeSubagentPayload, threadId)));
          const providerThreads = yield* sql<PayloadRow>`
              SELECT payload_json FROM orchestration_v2_projection_provider_threads
              WHERE thread_id = ${threadId} ORDER BY COALESCE(first_run_ordinal, 0), provider_thread_id ASC
            `.pipe(Effect.flatMap(decodeRows(decodeProviderThreadPayload, threadId)));
          const providerTurns = yield* sql<PayloadRow>`
              SELECT payload_json FROM orchestration_v2_projection_provider_turns
              WHERE thread_id = ${threadId} ORDER BY provider_thread_id ASC, ordinal ASC
            `.pipe(Effect.flatMap(decodeRows(decodeProviderTurnPayload, threadId)));
          const checkpointScopes = yield* sql<PayloadRow>`
              SELECT payload_json FROM orchestration_v2_projection_checkpoint_scopes
              WHERE thread_id = ${threadId} AND scope_id IN ${sql.in(nodes.flatMap((node) => (node.checkpointScopeId === null ? [] : [node.checkpointScopeId])))} ORDER BY ordinal_within_parent ASC, scope_id ASC
            `.pipe(Effect.flatMap(decodeRows(decodeCheckpointScopePayload, threadId)));
          const contextHandoffs = yield* sql<PayloadRow>`
              SELECT payload_json FROM orchestration_v2_projection_context_handoffs
              WHERE thread_id = ${threadId} ORDER BY rowid ASC
            `.pipe(Effect.flatMap(decodeRows(decodeContextHandoffPayload, threadId)));
          const contextTransfers = yield* sql<PayloadRow>`
              SELECT payload_json FROM orchestration_v2_projection_context_transfers
              WHERE source_thread_id = ${threadId} OR target_thread_id = ${threadId} ORDER BY rowid ASC
            `.pipe(Effect.flatMap(decodeRows(decodeContextTransferPayload, threadId)));
          const turnItems = yield* sql<PayloadRow>`
              SELECT payload_json FROM orchestration_v2_projection_turn_items
              WHERE thread_id = ${threadId} AND run_id = ${runId} ORDER BY ordinal ASC, turn_item_id ASC
            `.pipe(Effect.flatMap(decodeRows(decodeTurnItemPayload, threadId)));
          const providerSessions = yield* sql<PayloadRow>`
              SELECT sessions.payload_json FROM orchestration_v2_projection_provider_sessions AS sessions
              INNER JOIN orchestration_v2_projection_provider_session_bindings AS bindings
                ON bindings.provider_session_id = sessions.provider_session_id
              WHERE bindings.thread_id = ${threadId}
              ORDER BY sessions.updated_at ASC, sessions.provider_session_id ASC
            `.pipe(Effect.flatMap(decodeRows(decodeProviderSessionPayload, threadId)));
          // Compact retries need their original markers; emptiness is an existence check.
          const messages = yield* sql<PayloadRow>`
              SELECT payload_json FROM orchestration_v2_projection_messages
              WHERE thread_id = ${threadId} AND (
                message_id IN (SELECT json_extract(payload_json, '$.userMessageId') FROM orchestration_v2_projection_runs
                  WHERE thread_id = ${threadId} AND run_id = ${runId})
                OR (role = 'user' AND lower(trim(json_extract(payload_json, '$.text'), ${javascriptTrimWhitespace})) = '/compact')
              ) ORDER BY created_at ASC, message_id ASC
            `.pipe(Effect.flatMap(decodeRows(decodeMessagePayload, threadId)));
          const conversation = yield* sql<{ present: number }>`
              SELECT EXISTS(
                SELECT 1 FROM orchestration_v2_projection_messages
                WHERE thread_id = ${threadId} AND role = 'user'
                    AND (lower(trim(json_extract(payload_json, '$.text'), ${javascriptTrimWhitespace})) <> '/compact'
                      OR json_array_length(payload_json, '$.attachments') > 0)
              ) AS present
            `;
          return {
            hasConversation: conversation[0]?.present === 1,
            thread,
            runs,
            attempts,
            nodes,
            subagents,
            providerSessions,
            providerThreads,
            providerTurns,
            messages,
            checkpointScopes,
            contextHandoffs,
            contextTransfers,
            turnItems,
          };
        }),
      ).pipe(
        Effect.mapError((cause) =>
          isProjectionStoreThreadNotFoundError(cause)
            ? cause
            : new ProjectionStoreReadError({ threadId, cause }),
        ),
      );

    const getTurnStartHistory: ProjectionStoreV2Shape["getTurnStartHistory"] = (threadId, runIds) =>
      Effect.gen(function* () {
        const rows = yield* sql<PayloadRow>`
          SELECT payload_json FROM orchestration_v2_projection_turn_items
          WHERE thread_id = ${threadId}
            AND type IN ('user_message','assistant_message','command_execution','error',
              'run_interrupt_result','file_change','proposed_plan','todo_list','thread_created','subagent',
              'dynamic_tool','user_input_request')
            AND ${runIds === undefined ? sql`1` : sql`run_id IN ${sql.in(runIds)}`}
          ORDER BY ordinal ASC, turn_item_id ASC
        `;
        return yield* decodeRows(decodeTurnItemPayload, threadId)(rows);
      }).pipe(Effect.mapError((cause) => new ProjectionStoreReadError({ threadId, cause })));

    const getThreadProjection: ProjectionStoreV2Shape["getThreadProjection"] = (threadId) =>
      readProjection(threadId, new Set());

    const getRuntimeRecoveryProjection: ProjectionStoreV2Shape["getRuntimeRecoveryProjection"] = (
      threadId,
    ) =>
      Effect.gen(function* () {
        const threadRows = yield* sql<PayloadRow>`
            SELECT payload_json FROM orchestration_v2_projection_threads
            WHERE thread_id = ${threadId}
          `;
        if (threadRows[0] === undefined) {
          return yield* new ProjectionStoreThreadNotFoundError({ threadId });
        }
        const [
          thread,
          runRows,
          attemptRows,
          nodeRows,
          subagentRows,
          providerSessionRows,
          providerThreadRows,
          providerTurnRows,
          runtimeRequestRows,
          messageRows,
          turnItemRows,
        ] = yield* Effect.all([
          decodeThreadPayload(threadRows[0].payload_json),
          sql<PayloadRow>`
              SELECT payload_json FROM orchestration_v2_projection_runs AS run
              WHERE run.thread_id = ${threadId}
                AND (
                  run.status IN ('queued', 'preparing', 'starting', 'running', 'waiting')
                  OR run.run_id = (
                    SELECT latest.run_id FROM orchestration_v2_projection_runs AS latest
                    WHERE latest.thread_id = ${threadId}
                    ORDER BY latest.ordinal DESC LIMIT 1
                  )
                  -- Retain the latest run for each provider thread with lost
                  -- background work, including owners used before a handoff.
                  OR run.run_id IN (
                    SELECT (
                      SELECT ended.run_id FROM orchestration_v2_projection_runs AS ended
                      WHERE ended.thread_id = ${threadId}
                        AND ended.provider_thread_id = roster.provider_thread_id
                        AND ended.status NOT IN ('queued', 'rolled_back')
                      ORDER BY ended.completed_at IS NULL DESC, ended.completed_at DESC,
                        ended.ordinal DESC
                      LIMIT 1
                    )
                    FROM orchestration_v2_projection_provider_threads AS roster
                    WHERE roster.thread_id = ${threadId}
                      AND CASE WHEN json_valid(roster.payload_json)
                        THEN json_array_length(roster.payload_json, '$.pendingBackgroundTasks') > 0
                        ELSE 0 END
                  )
                  OR run.run_id IN (
                    SELECT item.run_id FROM orchestration_v2_projection_turn_items AS item
                    WHERE item.thread_id = ${threadId}
                      AND item.type IN ('command_execution', 'dynamic_tool', 'subagent')
                      AND item.status IN ('pending', 'running', 'waiting')
                      AND item.run_id IS NOT NULL
                  )
                )
              ORDER BY run.ordinal ASC
            `,
          sql<PayloadRow>`
              SELECT attempt.payload_json
              FROM orchestration_v2_projection_run_attempts AS attempt
              WHERE attempt.thread_id = ${threadId}
                AND attempt.run_id IN (
                  SELECT run_id FROM orchestration_v2_projection_runs
                  WHERE thread_id = ${threadId}
                    AND status IN ('queued', 'preparing', 'starting', 'running', 'waiting')
                )
              ORDER BY attempt.run_id ASC, attempt.attempt_ordinal ASC
            `,
          sql<PayloadRow>`
              SELECT node.payload_json FROM orchestration_v2_projection_nodes AS node
              WHERE node.thread_id = ${threadId}
                AND node.status IN ('pending', 'starting', 'running', 'waiting')
                AND (
                  (node.run_id IS NULL AND node.kind = 'root_turn')
                  OR node.run_id IN (
                    SELECT run_id FROM orchestration_v2_projection_runs
                    WHERE thread_id = ${threadId}
                      AND status IN ('queued', 'preparing', 'starting', 'running', 'waiting')
                  )
                  OR node.node_id IN (
                    SELECT item.node_id FROM orchestration_v2_projection_turn_items AS item
                    WHERE item.thread_id = ${threadId}
                      AND item.type IN ('command_execution', 'dynamic_tool', 'subagent')
                      AND item.status IN ('pending', 'running', 'waiting')
                  )
                  OR node.node_id IN (
                    SELECT json_extract(item.payload_json, '$.subagentId')
                    FROM orchestration_v2_projection_turn_items AS item
                    WHERE item.thread_id = ${threadId} AND item.type = 'subagent'
                      AND item.status IN ('pending', 'running', 'waiting')
                  )
                  -- An open provider-native subagent row whose item already settled.
                  OR node.node_id IN (
                    SELECT subagent_id FROM orchestration_v2_projection_subagents
                    WHERE thread_id = ${threadId} AND origin = 'provider_native'
                      AND status IN ('pending', 'starting', 'running', 'waiting')
                  )
                )
              ORDER BY COALESCE(node.started_at, ''), node.node_id ASC
            `,
          sql<PayloadRow>`
              SELECT subagent.payload_json FROM orchestration_v2_projection_subagents AS subagent
              WHERE subagent.thread_id = ${threadId}
                AND subagent.status IN ('pending', 'starting', 'running', 'waiting')
                AND (
                  subagent.run_id IN (
                    SELECT run_id FROM orchestration_v2_projection_runs
                    WHERE thread_id = ${threadId}
                      AND status IN ('queued', 'preparing', 'starting', 'running', 'waiting')
                  )
                  OR subagent.subagent_id IN (
                    SELECT json_extract(item.payload_json, '$.subagentId')
                    FROM orchestration_v2_projection_turn_items AS item
                    WHERE item.thread_id = ${threadId} AND item.type = 'subagent'
                      AND item.status IN ('pending', 'running', 'waiting')
                  )
                  -- Provider-native rows stay open only while a process runs them.
                  OR subagent.origin = 'provider_native'
                )
              ORDER BY COALESCE(subagent.started_at, ''), subagent.subagent_id ASC
            `,
          sql<PayloadRow>`
              SELECT DISTINCT session.payload_json
              FROM orchestration_v2_projection_provider_sessions AS session
              JOIN orchestration_v2_projection_provider_session_bindings AS binding
                ON binding.provider_session_id = session.provider_session_id
              WHERE binding.thread_id = ${threadId}
                AND (
                  session.status NOT IN ('stopped', 'error')
                  OR session.provider_session_id IN (
                    SELECT provider_thread.provider_session_id
                    FROM orchestration_v2_projection_provider_threads AS provider_thread
                    WHERE provider_thread.provider_thread_id IN (
                      SELECT run.provider_thread_id
                      FROM orchestration_v2_projection_runs AS run
                      WHERE run.thread_id = ${threadId}
                        AND run.status IN ('queued', 'preparing', 'starting', 'running', 'waiting')
                    )
                  )
                )
              ORDER BY session.updated_at ASC, session.provider_session_id ASC
            `,
          sql<PayloadRow>`
              SELECT provider_thread.payload_json
              FROM orchestration_v2_projection_provider_threads AS provider_thread
              WHERE (
                  provider_thread.thread_id = ${threadId}
                  OR EXISTS (
                    SELECT 1 FROM orchestration_v2_projection_nodes AS owner
                    WHERE owner.node_id = provider_thread.owner_node_id
                      AND owner.thread_id = ${threadId}
                  )
                  OR EXISTS (
                    SELECT 1 FROM orchestration_v2_projection_subagents AS subagent
                    WHERE subagent.provider_thread_id = provider_thread.provider_thread_id
                      AND subagent.thread_id = ${threadId}
                  )
                )
                AND (
                  provider_thread.status = 'active'
                  OR CASE WHEN json_valid(provider_thread.payload_json)
                    THEN json_array_length(provider_thread.payload_json, '$.pendingBackgroundTasks') > 0
                    ELSE 0 END
                  OR provider_thread.provider_thread_id IN (
                    SELECT run.provider_thread_id FROM orchestration_v2_projection_runs AS run
                    WHERE run.thread_id = ${threadId}
                      AND run.status IN ('queued', 'preparing', 'starting', 'running', 'waiting')
                  )
                  OR provider_thread.provider_thread_id IN (
                    SELECT item.provider_thread_id
                    FROM orchestration_v2_projection_turn_items AS item
                    WHERE item.thread_id = ${threadId}
                      AND item.status IN ('pending', 'running', 'waiting')
                  )
                )
              ORDER BY COALESCE(provider_thread.first_run_ordinal, 0), provider_thread.provider_thread_id ASC
            `,
          sql<PayloadRow>`
              SELECT provider_turn.payload_json
              FROM orchestration_v2_projection_provider_turns AS provider_turn
              WHERE provider_turn.thread_id = ${threadId}
                AND provider_turn.status IN ('pending', 'starting', 'running', 'waiting')
                AND provider_turn.run_attempt_id IN (
                  SELECT attempt_id FROM orchestration_v2_projection_run_attempts
                  WHERE thread_id = ${threadId}
                    AND run_id IN (
                      SELECT run_id FROM orchestration_v2_projection_runs
                      WHERE thread_id = ${threadId}
                        AND status IN ('queued', 'preparing', 'starting', 'running', 'waiting')
                    )
                )
              ORDER BY provider_turn.provider_thread_id ASC, provider_turn.ordinal ASC
            `,
          sql<PayloadRow>`
              SELECT payload_json FROM orchestration_v2_projection_runtime_requests
              WHERE thread_id = ${threadId} AND status = 'pending'
              ORDER BY created_at ASC, runtime_request_id ASC
            `,
          sql<PayloadRow>`
              SELECT message.payload_json FROM orchestration_v2_projection_messages AS message
              WHERE message.thread_id = ${threadId} AND message.streaming = 1
                AND message.run_id IN (
                  SELECT run_id FROM orchestration_v2_projection_runs
                  WHERE thread_id = ${threadId}
                    AND status IN ('queued', 'preparing', 'starting', 'running', 'waiting')
                )
              ORDER BY message.created_at ASC, message.message_id ASC
            `,
          sql<PayloadRow>`
              SELECT item.payload_json FROM orchestration_v2_projection_turn_items AS item
              WHERE item.thread_id = ${threadId}
                AND item.status IN ('pending', 'running', 'waiting')
                AND (
                  item.run_id IN (
                    SELECT run_id FROM orchestration_v2_projection_runs
                    WHERE thread_id = ${threadId}
                      AND status IN ('queued', 'preparing', 'starting', 'running', 'waiting')
                  )
                  OR item.type IN ('command_execution', 'dynamic_tool', 'subagent')
                  OR (
                    item.run_id IS NULL
                    AND item.node_id IN (
                      SELECT node_id FROM orchestration_v2_projection_nodes
                      WHERE thread_id = ${threadId}
                        AND run_id IS NULL
                        AND kind = 'root_turn'
                        AND status IN ('pending', 'running', 'waiting')
                    )
                  )
                )
              ORDER BY item.ordinal ASC, item.turn_item_id ASC
            `,
        ]);
        const [
          runs,
          attempts,
          nodes,
          subagents,
          providerSessions,
          providerThreads,
          providerTurns,
          runtimeRequests,
          messages,
          turnItems,
        ] = yield* Effect.all([
          decodeRows(decodeRunPayload, threadId)(runRows),
          decodeRows(decodeRunAttemptPayload, threadId)(attemptRows),
          decodeRows(decodeNodePayload, threadId)(nodeRows),
          decodeRows(decodeSubagentPayload, threadId)(subagentRows),
          decodeRows(decodeProviderSessionPayload, threadId)(providerSessionRows),
          decodeRows(decodeProviderThreadPayload, threadId)(providerThreadRows),
          decodeRows(decodeProviderTurnPayload, threadId)(providerTurnRows),
          decodeRows(decodeRuntimeRequestPayload, threadId)(runtimeRequestRows),
          decodeRows(decodeMessagePayload, threadId)(messageRows),
          decodeRows(decodeTurnItemPayload, threadId)(turnItemRows),
        ]);
        return {
          thread,
          runs,
          attempts,
          nodes,
          subagents,
          providerSessions,
          providerThreads,
          providerTurns,
          runtimeRequests,
          messages,
          turnItems,
        } satisfies ProjectionRuntimeRecoveryState;
      }).pipe(
        Effect.mapError((cause) =>
          isProjectionStoreThreadNotFoundError(cause)
            ? cause
            : new ProjectionStoreReadError({ threadId, cause }),
        ),
      );

    const getThread: ProjectionStoreV2Shape["getThread"] = (threadId) =>
      Effect.gen(function* () {
        const rows = yield* sql<PayloadRow>`
          SELECT payload_json FROM orchestration_v2_projection_threads
          WHERE thread_id = ${threadId}
        `;
        if (rows[0] === undefined) {
          return yield* new ProjectionStoreThreadNotFoundError({ threadId });
        }
        return yield* decodeThreadPayload(rows[0].payload_json);
      }).pipe(
        Effect.mapError((cause) =>
          isProjectionStoreThreadNotFoundError(cause)
            ? cause
            : new ProjectionStoreReadError({ threadId, cause }),
        ),
      );

    const requireThread = (threadId: ThreadId) =>
      Effect.gen(function* () {
        const rows = yield* sql<{ readonly thread_id: string }>`
        SELECT thread_id FROM orchestration_v2_projection_threads WHERE thread_id = ${threadId} LIMIT 1
      `;
        if (rows.length === 0) return yield* new ProjectionStoreThreadNotFoundError({ threadId });
      });
    const controlReadError = (threadId: ThreadId) => (cause: unknown) =>
      isProjectionStoreThreadNotFoundError(cause)
        ? cause
        : new ProjectionStoreReadError({ threadId, cause });

    const getPendingNativeUserInputs: ProjectionStoreV2Shape["getPendingNativeUserInputs"] = (
      threadId,
      providerTurnId,
    ) =>
      withReadSnapshot(
        sql,
        Effect.gen(function* () {
          const rows = yield* sql<PayloadRow>`
          SELECT payload_json FROM orchestration_v2_projection_runtime_requests
          WHERE thread_id = ${threadId} AND provider_turn_id = ${providerTurnId}
            AND kind IN ('user_input', 'mcp-elicitation') AND status = 'pending'
        `;
          const runtimeRequests = (yield* decodeRows(
            decodeRuntimeRequestPayload,
            threadId,
          )(rows)).filter(isDismissedAtTurnEnd);
          if (runtimeRequests.length === 0) return { runtimeRequests, nodes: [], turnItems: [] };
          const nodeRows = yield* sql<PayloadRow>`
          SELECT payload_json FROM orchestration_v2_projection_nodes
          WHERE thread_id = ${threadId} AND ${sql.in(
            "node_id",
            runtimeRequests.map((request) => request.nodeId),
          )}
        `;
          const itemRows = yield* sql<PayloadRow>`
          SELECT payload_json FROM orchestration_v2_projection_turn_items
          WHERE thread_id = ${threadId} AND provider_turn_id = ${providerTurnId}
            AND type IN ('user_input_request', 'approval_request')
        `;
          const requestIds = new Set(runtimeRequests.map((request) => request.id));
          return {
            runtimeRequests,
            nodes: yield* decodeRows(decodeNodePayload, threadId)(nodeRows),
            turnItems: (yield* decodeRows(decodeTurnItemPayload, threadId)(itemRows)).filter(
              (item) => isDismissedTurnEndCard(item, requestIds),
            ),
          };
        }),
      ).pipe(Effect.mapError(controlReadError(threadId)));

    const getPlan: ProjectionStoreV2Shape["getPlan"] = (threadId, planId) =>
      withReadSnapshot(
        sql,
        Effect.gen(function* () {
          yield* requireThread(threadId);
          const rows =
            yield* sql<PayloadRow>`SELECT payload_json FROM orchestration_v2_projection_plans
          WHERE thread_id = ${threadId} AND plan_id = ${planId}`;
          return rows[0] === undefined ? undefined : yield* decodePlanPayload(rows[0].payload_json);
        }),
      ).pipe(Effect.mapError(controlReadError(threadId)));

    const hasUnpairedRunInterruptRequest: ProjectionStoreV2Shape["hasUnpairedRunInterruptRequest"] =
      (threadId, requestId, resultId) =>
        Effect.gen(function* () {
          const rows = yield* sql<{ pending: number }>`
        SELECT EXISTS (
          SELECT 1 FROM orchestration_v2_projection_turn_items
          WHERE thread_id = ${threadId} AND turn_item_id = ${requestId}
        ) AND NOT EXISTS (
          SELECT 1 FROM orchestration_v2_projection_turn_items
          WHERE thread_id = ${threadId} AND turn_item_id = ${resultId}
        ) AS pending
      `;
          return rows[0]?.pending === 1;
        }).pipe(Effect.mapError(controlReadError(threadId)));

    const getUnchangedTurnItemUpdatedAtMillis: ProjectionStoreV2Shape["getUnchangedTurnItemUpdatedAtMillis"] =
      (item) =>
        Effect.gen(function* () {
          const rows = yield* sql<{
            readonly payload_json: string;
            readonly ordinal: number;
            readonly position: number | null;
          }>`
          SELECT item.payload_json, item.ordinal, position.ordinal AS position
          FROM orchestration_v2_projection_turn_items AS item
          LEFT JOIN orchestration_v2_turn_item_positions AS position
            ON position.thread_id = item.thread_id AND position.turn_item_id = item.turn_item_id
          WHERE item.turn_item_id = ${item.id} AND item.thread_id = ${item.threadId}
        `;
          const row = rows[0];
          if (row === undefined || row.position === null || row.position !== row.ordinal)
            return null;
          const payloadJson = yield* encodeTurnItemPayload({ ...item, ordinal: row.ordinal });
          return storedUpdatedAtIfOnlyTimeChanged(row.payload_json, payloadJson);
        }).pipe(Effect.mapError(controlReadError(item.threadId)));

    const isNodeStored: ProjectionStoreV2Shape["isNodeStored"] = (node) =>
      Effect.gen(function* () {
        const payloadJson = yield* encodeNodePayload(node);
        const rows = yield* sql<PayloadRow>`
          SELECT payload_json FROM orchestration_v2_projection_nodes WHERE node_id = ${node.id}
        `;
        return rows[0]?.payload_json === payloadJson;
      }).pipe(Effect.mapError(controlReadError(node.threadId)));

    const getRuntimeRequest: ProjectionStoreV2Shape["getRuntimeRequest"] = (threadId, requestId) =>
      withReadSnapshot(
        sql,
        Effect.gen(function* () {
          yield* requireThread(threadId);
          const rows = yield* sql<PayloadRow>`
          SELECT payload_json FROM orchestration_v2_projection_runtime_requests
          WHERE thread_id = ${threadId} AND runtime_request_id = ${requestId}
        `;
          return rows[0] === undefined
            ? undefined
            : yield* decodeRuntimeRequestPayload(rows[0].payload_json);
        }),
      ).pipe(Effect.mapError(controlReadError(threadId)));

    const getProviderControlContext: ProjectionStoreV2Shape["getProviderControlContext"] = (
      threadId,
      target,
    ) =>
      withReadSnapshot(
        sql,
        Effect.gen(function* () {
          yield* requireThread(threadId);
          // Match the full projection's ownership scope, but fetch only the target
          // records. Transcript items and fork ancestors are never read here.
          const [threadRows, turnRows, attemptRows, messageRows] = yield* Effect.all([
            sql<PayloadRow>`SELECT payload_json FROM orchestration_v2_projection_provider_threads
            WHERE provider_thread_id = ${target.providerThreadId} AND (
              thread_id = ${threadId}
              OR owner_node_id IN (SELECT node_id FROM orchestration_v2_projection_nodes WHERE thread_id = ${threadId})
              OR provider_thread_id IN (SELECT provider_thread_id FROM orchestration_v2_projection_subagents WHERE thread_id = ${threadId})
            )`,
            sql<PayloadRow>`SELECT payload_json FROM orchestration_v2_projection_provider_turns
            WHERE thread_id = ${threadId} AND provider_turn_id = ${target.providerTurnId}`,
            target.attemptId === undefined
              ? Effect.succeed([] as ReadonlyArray<PayloadRow>)
              : sql<PayloadRow>`SELECT payload_json FROM orchestration_v2_projection_run_attempts
              WHERE thread_id = ${threadId} AND attempt_id = ${target.attemptId}`,
            target.messageId === undefined
              ? Effect.succeed([] as ReadonlyArray<PayloadRow>)
              : sql<PayloadRow>`SELECT payload_json FROM orchestration_v2_projection_messages
              WHERE thread_id = ${threadId} AND message_id = ${target.messageId}`,
          ]);
          const providerThread =
            threadRows[0] === undefined
              ? undefined
              : yield* decodeProviderThreadPayload(threadRows[0].payload_json);
          const providerTurn =
            turnRows[0] === undefined
              ? undefined
              : yield* decodeProviderTurnPayload(turnRows[0].payload_json);
          const attempt =
            attemptRows[0] === undefined
              ? undefined
              : yield* decodeRunAttemptPayload(attemptRows[0].payload_json);
          const message =
            messageRows[0] === undefined
              ? undefined
              : yield* decodeMessagePayload(messageRows[0].payload_json);
          let run: OrchestrationV2Run | undefined;
          if (target.messageId !== undefined && providerTurn !== undefined) {
            const rows =
              yield* sql<PayloadRow>`SELECT payload_json FROM orchestration_v2_projection_runs
            WHERE thread_id = ${threadId} AND json_extract(payload_json, '$.activeAttemptId') IS ${providerTurn.runAttemptId}
            ORDER BY ordinal ASC LIMIT 1`;
            if (rows[0] !== undefined) run = yield* decodeRunPayload(rows[0].payload_json);
          }
          return { providerThread, providerTurn, attempt, message, run };
        }),
      ).pipe(Effect.mapError(controlReadError(threadId)));

    const getRunningTurnContext: ProjectionStoreV2Shape["getRunningTurnContext"] = (threadId) =>
      withReadSnapshot(
        sql,
        Effect.gen(function* () {
          yield* requireThread(threadId);
          const rows =
            yield* sql<PayloadRow>`SELECT payload_json FROM orchestration_v2_projection_runs
          WHERE thread_id = ${threadId} AND status = 'running' ORDER BY ordinal ASC LIMIT 1`;
          const run =
            rows[0] === undefined ? undefined : yield* decodeRunPayload(rows[0].payload_json);
          if (run === undefined) return { run, providerThread: undefined, providerTurn: undefined };
          const threadRows =
            yield* sql<PayloadRow>`SELECT payload_json FROM orchestration_v2_projection_provider_threads WHERE provider_thread_id = ${run.providerThreadId}`;
          const turnRows =
            yield* sql<PayloadRow>`SELECT payload_json FROM orchestration_v2_projection_provider_turns
          WHERE provider_thread_id = ${run.providerThreadId}
            AND run_attempt_id = ${run.activeAttemptId}
            AND node_id = ${run.rootNodeId}
            AND status = 'running'`;
          return {
            run,
            providerThread:
              threadRows[0] === undefined
                ? undefined
                : yield* decodeProviderThreadPayload(threadRows[0].payload_json),
            providerTurn:
              turnRows[0] === undefined
                ? undefined
                : yield* decodeProviderTurnPayload(turnRows[0].payload_json),
          };
        }),
      ).pipe(Effect.mapError(controlReadError(threadId)));

    const getThreadProviderContext: ProjectionStoreV2Shape["getThreadProviderContext"] = (
      threadId,
      targetInstanceId,
    ) =>
      withReadSnapshot(
        sql,
        Effect.gen(function* () {
          const thread = yield* getThread(threadId);
          const sessionRows = yield* sql<PayloadRow>`
          SELECT session.payload_json FROM orchestration_v2_projection_provider_sessions AS session
          JOIN orchestration_v2_projection_provider_session_bindings AS binding
            ON binding.provider_session_id = session.provider_session_id
          WHERE binding.thread_id = ${threadId}
          ORDER BY session.updated_at ASC, session.provider_session_id ASC
        `;
          const threadRows =
            targetInstanceId === undefined
              ? []
              : yield* sql<PayloadRow>`
          SELECT payload_json FROM orchestration_v2_projection_provider_threads
          WHERE provider_thread_id = ${thread.activeProviderThreadId}
             OR provider_thread_id = (
               SELECT provider_thread_id FROM orchestration_v2_projection_provider_threads
               WHERE thread_id = ${threadId} AND owner_node_id IS NULL
                 AND provider_instance_id = ${targetInstanceId}
               ORDER BY updated_at DESC, provider_thread_id ASC LIMIT 1
             )
          ORDER BY updated_at ASC, provider_thread_id ASC
        `;
          return {
            thread,
            providerSessions: yield* decodeRows(
              decodeProviderSessionPayload,
              threadId,
            )(sessionRows),
            providerThreads: yield* decodeRows(decodeProviderThreadPayload, threadId)(threadRows),
          };
        }),
      ).pipe(Effect.mapError(controlReadError(threadId)));

    const getRuntimeResponseContext: ProjectionStoreV2Shape["getRuntimeResponseContext"] = (
      threadId,
      requestId,
    ) =>
      withReadSnapshot(
        sql,
        Effect.gen(function* () {
          yield* requireThread(threadId);
          const request = yield* getRuntimeRequest(threadId, requestId);
          if (request === undefined)
            return { request, node: undefined, item: undefined, session: undefined };
          const nodeRows =
            yield* sql<PayloadRow>`SELECT payload_json FROM orchestration_v2_projection_nodes
          WHERE thread_id = ${threadId} AND node_id = ${request.nodeId}`;
          const itemRows =
            yield* sql<PayloadRow>`SELECT payload_json FROM orchestration_v2_projection_turn_items
          WHERE thread_id = ${threadId} AND node_id = ${request.nodeId} AND type IN ('approval_request', 'user_input_request')
            AND json_extract(payload_json, '$.requestId') = ${requestId}
          ORDER BY ordinal ASC LIMIT 1`;
          const sessionRows =
            request.responseCapability.type !== "live"
              ? []
              : yield* sql<PayloadRow>`
          SELECT session.payload_json FROM orchestration_v2_projection_provider_sessions AS session
          JOIN orchestration_v2_projection_provider_session_bindings AS binding
            ON binding.provider_session_id = session.provider_session_id
          WHERE binding.thread_id = ${threadId} AND session.provider_session_id = ${request.responseCapability.providerSessionId}`;
          return {
            request,
            node:
              nodeRows[0] === undefined
                ? undefined
                : yield* decodeNodePayload(nodeRows[0].payload_json),
            item:
              itemRows[0] === undefined
                ? undefined
                : yield* decodeTurnItemPayload(itemRows[0].payload_json),
            session:
              sessionRows[0] === undefined
                ? undefined
                : yield* decodeProviderSessionPayload(sessionRows[0].payload_json),
          };
        }),
      ).pipe(Effect.mapError(controlReadError(threadId)));

    const getCheckpointContext: ProjectionStoreV2Shape["getCheckpointContext"] = (threadId) =>
      withReadSnapshot(
        sql,
        Effect.gen(function* () {
          const threads = yield* sql<{ readonly thread_id: string }>`
            SELECT thread_id FROM orchestration_v2_projection_threads
            WHERE thread_id = ${threadId} LIMIT 1
          `;
          if (threads.length === 0) {
            return yield* new ProjectionStoreThreadNotFoundError({ threadId });
          }
          // Checkpoint diffs need no transcript or fork ancestry. Select just the
          // metadata columns so large run/checkpoint JSON payloads stay in SQLite.
          const [runs, checkpointScopes, checkpoints] = yield* Effect.all([
            sql`
              SELECT run_id AS id, ordinal, status
              FROM orchestration_v2_projection_runs
              WHERE thread_id = ${threadId}
              ORDER BY ordinal ASC
            `,
            sql`
              SELECT scope_id AS id, run_id AS "runId", kind,
                json_extract(payload_json, '$.cwd') AS cwd
              FROM orchestration_v2_projection_checkpoint_scopes
              WHERE thread_id = ${threadId}
              ORDER BY ordinal_within_parent ASC, scope_id ASC
            `,
            sql<CheckpointContextRow>`
              SELECT scope_id AS "scopeId", run_id AS "runId",
                app_run_ordinal AS "appRunOrdinal", status,
                ordinal_within_scope AS "ordinalWithinScope",
                json_extract(payload_json, '$.ref') AS ref,
                json_extract(payload_json, '$.cwd') AS cwd,
                CASE WHEN json_type(payload_json, '$.files') = 'array' THEN
                  (SELECT json_group_array(CASE WHEN file.type = 'object'
                      THEN json_extract(file.value, '$.path') END)
                    FROM json_each(payload_json, '$.files') AS file)
                END AS "filePaths"
              FROM orchestration_v2_projection_checkpoints
              WHERE thread_id = ${threadId}
              ORDER BY scope_id ASC, ordinal_within_scope ASC
            `,
          ]);
          return yield* decodeCheckpointContext({
            runs,
            checkpointScopes,
            checkpoints: checkpoints.map(checkpointContextFromRow),
          });
        }),
      ).pipe(
        Effect.mapError((cause) =>
          isProjectionStoreThreadNotFoundError(cause)
            ? cause
            : new ProjectionStoreReadError({ threadId, cause }),
        ),
      );

    const getCheckpointCaptureContext: ProjectionStoreV2Shape["getCheckpointCaptureContext"] = (
      threadId,
      target,
    ) =>
      withReadSnapshot(
        sql,
        Effect.gen(function* () {
          yield* requireThread(threadId);
          const runRows = yield* sql<PayloadRow>`
          SELECT payload_json FROM orchestration_v2_projection_runs
          WHERE thread_id = ${threadId} AND run_id = ${target.runId}`;
          const run =
            runRows[0] === undefined ? undefined : yield* decodeRunPayload(runRows[0].payload_json);
          const [nodeRows, scopeRows, providerRows, readyRows] = yield* Effect.all([
            sql<PayloadRow>`SELECT payload_json FROM orchestration_v2_projection_nodes
            WHERE thread_id = ${threadId} AND node_id = ${run?.rootNodeId ?? null}`,
            sql<PayloadRow>`SELECT payload_json FROM orchestration_v2_projection_checkpoint_scopes
            WHERE thread_id = ${threadId} AND scope_id = ${target.scopeId}`,
            sql<PayloadRow>`SELECT payload_json FROM orchestration_v2_projection_provider_threads
            WHERE provider_thread_id = ${run?.providerThreadId ?? null}
              AND (thread_id = ${threadId}
                OR owner_node_id IN (SELECT node_id FROM orchestration_v2_projection_nodes WHERE thread_id = ${threadId})
                OR provider_thread_id IN (SELECT provider_thread_id FROM orchestration_v2_projection_subagents WHERE thread_id = ${threadId}))`,
            sql<{ readonly ordinal: number }>`SELECT ordinal_within_scope AS ordinal
            FROM orchestration_v2_projection_checkpoints
            WHERE thread_id = ${threadId} AND scope_id = ${target.scopeId} AND status = 'ready'`,
          ]);
          return {
            run,
            rootNode:
              nodeRows[0] === undefined
                ? undefined
                : yield* decodeNodePayload(nodeRows[0].payload_json),
            scope:
              scopeRows[0] === undefined
                ? undefined
                : yield* decodeCheckpointScopePayload(scopeRows[0].payload_json),
            providerThread:
              providerRows[0] === undefined
                ? undefined
                : yield* decodeProviderThreadPayload(providerRows[0].payload_json),
            readyCheckpointOrdinals: readyRows.map(({ ordinal }) => ordinal),
          };
        }),
      ).pipe(Effect.mapError(controlReadError(threadId)));

    const getRunMessage: ProjectionStoreV2Shape["getRunMessage"] = (threadId, runId) =>
      withReadSnapshot(
        sql,
        Effect.gen(function* () {
          yield* requireThread(threadId);
          const rows = yield* sql<PayloadRow>`
          SELECT message.payload_json FROM orchestration_v2_projection_messages AS message
          JOIN orchestration_v2_projection_runs AS run
            ON message.message_id = json_extract(run.payload_json, '$.userMessageId')
          WHERE run.thread_id = ${threadId} AND run.run_id = ${runId}
            AND message.thread_id = ${threadId}`;
          return rows[0] === undefined
            ? undefined
            : yield* decodeMessagePayload(rows[0].payload_json);
        }),
      ).pipe(Effect.mapError(controlReadError(threadId)));

    const getHeldQueuedRuns: ProjectionStoreV2Shape["getHeldQueuedRuns"] = (threadId) =>
      sql<PayloadRow>`
        SELECT payload_json FROM orchestration_v2_projection_runs
        WHERE thread_id = ${threadId} AND status = 'queued'
          AND json_extract(payload_json, '$.queueHeld') IS 1
        ORDER BY ordinal ASC
      `.pipe(
        Effect.flatMap(decodeRows(decodeRunPayload, threadId)),
        Effect.mapError(controlReadError(threadId)),
      );

    const canStartQueuedRun: ProjectionStoreV2Shape["canStartQueuedRun"] = (threadId) =>
      withReadSnapshot(
        sql,
        Effect.gen(function* () {
          yield* requireThread(threadId);
          const rows = yield* sql<{ readonly ready: number }>`
          SELECT 1 AS ready FROM orchestration_v2_projection_threads AS thread
          WHERE thread.thread_id = ${threadId} AND thread.archived_at IS NULL AND thread.deleted_at IS NULL
            AND EXISTS (SELECT 1 FROM orchestration_v2_projection_runs
              WHERE thread_id = ${threadId} AND status = 'queued')
            AND NOT EXISTS (SELECT 1 FROM orchestration_v2_projection_runs
              WHERE thread_id = ${threadId}
                AND (status IN ('preparing', 'starting', 'running', 'waiting')
                  OR (status = 'queued' AND json_extract(payload_json, '$.queueHeld') = 1)))`;
          return rows.length > 0;
        }),
      ).pipe(Effect.mapError(controlReadError(threadId)));

    // An older root can still be live after a newer one finishes. Use the
    // partial index to rule out idle children, then check the newest root
    // of any status before counting or presenting activity.
    const liveRunlessRoots = sql`
      SELECT live.thread_id FROM orchestration_v2_projection_nodes live
        INDEXED BY orchestration_v2_projection_nodes_active_root_idx
      WHERE live.run_id IS NULL AND live.kind = 'root_turn'
        AND live.status IN ('pending', 'running', 'waiting')
    `;
    const hasLiveRunlessRoot = sql`EXISTS (${liveRunlessRoots} AND live.thread_id = t.thread_id)`;

    // Load probes run even when the machine has no work. Start from the
    // small partial indexes, then apply the exact queue and activity rules
    // once per candidate thread, even if it has several live runs or roots.
    const countActiveOrRunnableThreads: ProjectionStoreV2Shape["countActiveOrRunnableThreads"] =
      () =>
        sql<{ readonly count: number }>`
          SELECT COUNT(*) AS count
          FROM orchestration_v2_projection_threads t
          WHERE t.deleted_at IS NULL
            AND t.thread_id IN (
              SELECT thread_id FROM orchestration_v2_projection_runs
                INDEXED BY orchestration_v2_projection_runs_recovery_idx
              WHERE status IN ('queued', 'preparing', 'starting', 'running', 'waiting')
              UNION ALL
              ${liveRunlessRoots}
            )
            AND (
              EXISTS (
                SELECT 1
                FROM orchestration_v2_projection_runs r
                  INDEXED BY orchestration_v2_projection_runs_active_latest_idx
                WHERE r.thread_id = t.thread_id
                  AND r.status IN ('preparing', 'starting', 'running')
              )
              OR (
                ${hasLiveRunlessRoot}
                AND json_extract(t.payload_json, '$.creationSource') = 'provider'
                AND json_extract(t.payload_json, '$.lineage.relationshipToParent') = 'subagent'
                AND (
                  SELECT n.status
                  FROM orchestration_v2_projection_nodes n
                  WHERE n.thread_id = t.thread_id
                    AND n.kind = 'root_turn'
                    AND n.run_id IS NULL
                  ORDER BY n.started_at DESC, n.node_id DESC
                  LIMIT 1
                ) IN ('pending', 'running')
              )
              OR (
                t.archived_at IS NULL
                AND EXISTS (
                  SELECT 1
                  FROM orchestration_v2_projection_runs rq
                  WHERE rq.thread_id = t.thread_id
                    AND rq.status = 'queued'
                )
                AND NOT EXISTS (
                  SELECT 1
                  FROM orchestration_v2_projection_runs rb
                  WHERE rb.thread_id = t.thread_id
                    AND (
                      rb.status IN ('preparing', 'starting', 'running', 'waiting')
                      OR (rb.status = 'queued' AND json_extract(rb.payload_json, '$.queueHeld') = 1)
                    )
                )
              )
            )`.pipe(
          Effect.map((rows) => Number(rows[0]?.count ?? 0)),
          Effect.mapError(controlReadError(ThreadId.make("thread:shell"))),
        );

    const getMessageCount: ProjectionStoreV2Shape["getMessageCount"] = (threadId) =>
      sql<{
        count: number;
      }>`SELECT COUNT(*) AS count FROM orchestration_v2_projection_messages WHERE thread_id = ${threadId}`.pipe(
        Effect.map((rows) => rows[0]?.count ?? 0),
        Effect.mapError(controlReadError(threadId)),
      );
    const getNextTurnItemOrdinal: ProjectionStoreV2Shape["getNextTurnItemOrdinal"] = (threadId) =>
      sql<{ ordinal: number | null }>`SELECT MAX(ordinal) AS ordinal
        FROM orchestration_v2_projection_turn_items WHERE thread_id = ${threadId}`.pipe(
        Effect.map((rows) => (rows[0]?.ordinal ?? 0) + 1),
        Effect.mapError(controlReadError(threadId)),
      );

    const getTurnItem: ProjectionStoreV2Shape["getTurnItem"] = ({ threadId, itemId }) =>
      sql<{ payload_json: string }>`SELECT payload_json
        FROM orchestration_v2_projection_turn_items
        WHERE turn_item_id = ${itemId} AND thread_id = ${threadId}`.pipe(
        Effect.flatMap((rows) =>
          rows[0] === undefined
            ? Effect.succeed(null)
            : decodeTurnItemPayload(rows[0].payload_json),
        ),
        Effect.mapError(controlReadError(threadId)),
      );

    const getThreadAttachmentIds: ProjectionStoreV2Shape["getThreadAttachmentIds"] = (threadId) =>
      Effect.all([
        sql<{ id: string }>`
      SELECT DISTINCT json_extract(attachment.value, '$.id') AS id
      FROM orchestration_v2_projection_messages AS message,
        json_each(message.payload_json, '$.attachments') AS attachment
      WHERE message.thread_id = ${threadId}
    `,
        // Pages published by html_render live in the attachment store too.
        sql<{ payload_json: string }>`
      SELECT payload_json
      FROM orchestration_v2_projection_turn_items
      WHERE thread_id = ${threadId}
        AND type = 'dynamic_tool'
        AND payload_json LIKE '%htmlRender%'
    `,
      ]).pipe(
        Effect.map(([messages, renders]) => [
          ...new Set([
            ...messages.map((row) => row.id),
            ...threadHtmlRenderAttachmentIds(
              threadId,
              renders.map((row) => {
                const item = parseEncodedPayload(row.payload_json);
                return {
                  toolName: typeof item.toolName === "string" ? item.toolName : null,
                  output: item.output,
                };
              }),
            ),
          ]),
        ]),
        Effect.mapError((cause) => new ProjectionStoreReadError({ threadId, cause })),
      );

    const getThreadRecords: ProjectionStoreV2Shape["getThreadRecords"] = (
      threadId,
      fields,
      filter,
    ) =>
      withReadSnapshot(sql, readCanonicalProjection(threadId, undefined, fields, filter)).pipe(
        Effect.map(
          (projection) =>
            Object.fromEntries([
              ["thread", projection.thread],
              ...fields.map((field) => [field, projection[field]]),
            ]) as ProjectionRecords<(typeof fields)[number]>,
        ),
        Effect.mapError(controlReadError(threadId)),
      );

    const getThreadSnapshot: ProjectionStoreV2Shape["getThreadSnapshot"] = (threadId) =>
      withReadSnapshot(
        sql,
        Effect.gen(function* () {
          const projection = yield* getThreadProjection(threadId);
          // Deleting keeps the rows for forks that still read them; a reader gets nothing.
          if (projection.thread.deletedAt !== null) {
            return yield* new ProjectionStoreThreadNotFoundError({ threadId });
          }
          const rows = yield* sql<{ readonly snapshot_sequence: number | null }>`
            SELECT MAX(sequence) AS snapshot_sequence
            FROM orchestration_events
            WHERE application_event_version = 2
              AND aggregate_kind = 'thread'
              AND stream_id = ${threadId}
          `;
          return {
            schemaVersion: ORCHESTRATION_V2_PROJECTION_SCHEMA_VERSION,
            snapshotSequence: rows[0]?.snapshot_sequence ?? 0,
            projection,
          };
        }),
      ).pipe(
        Effect.mapError((cause) =>
          isProjectionStoreThreadNotFoundError(cause) || isProjectionStoreReadError(cause)
            ? cause
            : new ProjectionStoreReadError({ threadId, cause }),
        ),
      );

    // Only the timeline index is assembled across fork ancestry. Payloads are read
    // after page selection, so a small MCP page never hydrates all tool output.
    type TimelineIndexItem = Pick<
      OrchestrationV2TurnItem,
      "id" | "threadId" | "runId" | "nodeId" | "type"
    > & {
      readonly inputIntent?: "queued_turn";
    };
    type TimelineIndexRow = {
      readonly sourceThreadId: ThreadId;
      readonly sourceItemId: TurnItemId;
      readonly visibility: OrchestrationV2ProjectedTurnItem["visibility"];
      readonly item: TimelineIndexItem;
      readonly synthetic?: OrchestrationV2TurnItem;
    };
    const readTimelineIndex = (
      threadId: ThreadId,
      seen: ReadonlySet<ThreadId>,
    ): Effect.Effect<
      {
        readonly records: ProjectionRecords<"runs" | "attempts">;
        readonly local: ReadonlyArray<TimelineIndexRow>;
        readonly visible: ReadonlyArray<TimelineIndexRow>;
      },
      ProjectionStoreV2Error
    > =>
      Effect.gen(function* () {
        const records = yield* getThreadRecords(threadId, ["runs", "attempts"]);
        const rows = yield* sql<{
          turn_item_id: string;
          run_id: string | null;
          node_id: string | null;
          type: OrchestrationV2TurnItem["type"];
          input_intent: string | null;
        }>`SELECT turn_item_id, run_id, node_id, type,
          CASE WHEN type = 'user_message' THEN json_extract(payload_json, '$.inputIntent') END AS input_intent
        FROM orchestration_v2_projection_turn_items WHERE thread_id = ${threadId}
        ORDER BY ordinal ASC, turn_item_id ASC`;
        const items: Array<TimelineIndexItem> = rows.map((row) => ({
          id: TurnItemId.make(row.turn_item_id),
          threadId,
          runId: row.run_id === null ? null : RunId.make(row.run_id),
          nodeId: row.node_id === null ? null : NodeId.make(row.node_id),
          type: row.type,
          ...(row.input_intent === "queued_turn" ? { inputIntent: "queued_turn" as const } : {}),
        }));
        const local: Array<TimelineIndexRow> = items.map((item) => ({
          sourceThreadId: threadId,
          sourceItemId: item.id,
          visibility: "local",
          item,
        }));
        const isVisible = createOrchestrationV2TurnItemVisibility({
          runs: records.runs,
          attempts: records.attempts,
          items,
        });
        const visible = local.filter((row) => isVisible(row.item));
        const fork = records.thread.forkedFrom;
        if (fork?.type !== "run" || seen.has(fork.threadId)) return { records, local, visible };
        const source = yield* readTimelineIndex(fork.threadId, new Set([...seen, threadId]));
        const sourceRun = source.records.runs.find((run) => run.id === fork.runId);
        let inherited: Array<TimelineIndexRow> = [];
        if (sourceRun !== undefined) {
          const ordinals = new Map(source.records.runs.map((run) => [run.id, run.ordinal]));
          const sourceItems = source.local.map((row) => row.item);
          inherited = [
            ...source.visible.filter(
              (row) => row.item.threadId !== fork.threadId || row.item.type === "fork",
            ),
            ...source.local.filter(
              (row) =>
                !isOrchestrationV2SupersededInterrupt({
                  item: row.item,
                  attempts: source.records.attempts,
                  items: sourceItems,
                }) &&
                isTurnItemAtOrBeforeRun({
                  historyOrigin: source.records.thread.historyOrigin,
                  continuationOrigin: source.records.thread.continuationOrigin,
                  itemRunId: row.item.runId,
                  runOrdinalById: ordinals,
                  sourceRunOrdinal: sourceRun.ordinal,
                }),
            ),
          ].map((row) => ({ ...row, visibility: "inherited" }));
        }
        const marker = makeForkMarkerTurnItem({
          targetProjection: records,
          sourceThreadId: fork.threadId,
          sourceRunId: fork.runId,
        });
        return {
          records,
          local,
          visible: [
            ...inherited,
            {
              sourceThreadId: fork.threadId,
              sourceItemId: marker.id,
              visibility: "synthetic" as const,
              item: marker,
              synthetic: marker,
            },
            ...visible,
          ],
        };
      }).pipe(
        Effect.mapError((cause) =>
          isProjectionStoreThreadNotFoundError(cause) || isProjectionStoreReadError(cause)
            ? cause
            : new ProjectionStoreReadError({ threadId, cause }),
        ),
      );

    const getTimelinePage: ProjectionStoreV2Shape["getTimelinePage"] = (threadId, options) =>
      withReadSnapshot(
        sql,
        Effect.gen(function* () {
          const index = yield* readTimelineIndex(threadId, new Set());
          const matching = index.visible
            .map((row, position) => ({ ...row, position }))
            .filter((row) =>
              options.itemId === undefined
                ? row.position > (options.afterPosition ?? -1) &&
                  (options.view === "activity" ||
                    ["user_message", "assistant_message", "proposed_plan"].includes(row.item.type))
                : row.sourceItemId === options.itemId,
            );
          const { page, hasMore, hasEarlier } = selectTimelinePage(matching, options);
          const items = yield* Effect.forEach(page, (row) =>
            Effect.gen(function* () {
              if (row.synthetic !== undefined)
                return {
                  position: row.position,
                  sourceThreadId: row.sourceThreadId,
                  sourceItemId: row.sourceItemId,
                  visibility: row.visibility,
                  item: row.synthetic,
                };
              const payloads =
                yield* sql<PayloadRow>`SELECT payload_json FROM orchestration_v2_projection_turn_items
          WHERE thread_id = ${row.sourceThreadId} AND turn_item_id = ${row.sourceItemId}`;
              const decoded = yield* decodeRows(
                decodeTurnItemPayload,
                row.sourceThreadId,
              )(payloads);
              const item = decoded[0];
              if (item === undefined)
                return yield* new ProjectionStoreReadError({
                  threadId,
                  cause: "Timeline item disappeared during snapshot",
                });
              return {
                position: row.position,
                sourceThreadId: row.sourceThreadId,
                sourceItemId: row.sourceItemId,
                visibility: row.visibility,
                item,
              };
            }),
          );
          return {
            items,
            totalItems: index.visible.length,
            hasMore,
            ...(options.beforePosition === undefined ? {} : { hasEarlier }),
          };
        }),
      ).pipe(
        Effect.mapError((cause) =>
          isProjectionStoreThreadNotFoundError(cause) || isProjectionStoreReadError(cause)
            ? cause
            : new ProjectionStoreReadError({ threadId, cause }),
        ),
      );

    const getThreadSnapshotWindow: ProjectionStoreV2Shape["getThreadSnapshotWindow"] = (
      threadId,
      options,
    ) =>
      withReadSnapshot(
        sql,
        Effect.gen(function* () {
          const historyAnchor =
            options.anchorItemId === undefined
              ? undefined
              : {
                  itemId: options.anchorItemId,
                  threadId:
                    options.anchorThreadId ??
                    (yield* sql<{ readonly thread_id: string }>`
                        SELECT thread_id
                        FROM orchestration_v2_projection_turn_items
                        WHERE turn_item_id = ${options.anchorItemId}
                        LIMIT 1
                      `).map((row) => ThreadId.make(row.thread_id))[0] ??
                    threadId,
                };
          const report: ThreadWindowReport = {
            olderRowsUnloaded: false,
            latestUserTurnStart: null,
            dependencyItemIds: new Set(),
          };
          const boundLongTurns = options.boundLongTurns === true;
          const windowProjection = yield* readProjection(threadId, new Set(), {
            rowLimit: options.rowLimit,
            userTurnLimit: options.userTurnLimit,
            boundLongTurns,
            report,
            ...(historyAnchor?.threadId === threadId ? { anchorItemId: historyAnchor.itemId } : {}),
            ...(historyAnchor === undefined ? {} : { historyAnchor }),
          });
          if (windowProjection.thread.deletedAt !== null) {
            return yield* new ProjectionStoreThreadNotFoundError({ threadId });
          }
          // Dependencies stay in turnItems but out of the paged rows, whose
          // first row is where the next page starts.
          const projection =
            report.dependencyItemIds.size === 0
              ? windowProjection
              : {
                  ...windowProjection,
                  visibleTurnItems: windowProjection.visibleTurnItems
                    .filter((row) => !report.dependencyItemIds.has(String(row.sourceItemId)))
                    .map((row, position) =>
                      row.position === position ? row : { ...row, position },
                    ),
                };
          const rows = yield* sql<{ readonly snapshot_sequence: number | null }>`
              SELECT MAX(sequence) AS snapshot_sequence
              FROM orchestration_events
              WHERE application_event_version = 2
                AND aggregate_kind = 'thread'
                AND stream_id = ${threadId}
            `;
          const turnStart = report.latestUserTurnStart;
          const latestUserTurnStart =
            boundLongTurns &&
            historyAnchor === undefined &&
            options.userTurnLimit !== undefined &&
            !projection.visibleTurnItems.some((row) => isThreadHistoryUserTurn(row.item))
              ? turnStart === null
                ? null
                : ({
                    position: 0,
                    visibility: "local",
                    sourceThreadId: threadId,
                    sourceItemId: turnStart.id,
                    item: turnStart,
                  } satisfies OrchestrationV2ProjectedTurnItem)
              : undefined;
          return {
            schemaVersion: ORCHESTRATION_V2_PROJECTION_SCHEMA_VERSION,
            snapshotSequence: rows[0]?.snapshot_sequence ?? 0,
            projection,
            olderRowsUnloaded: report.olderRowsUnloaded,
            ...(latestUserTurnStart === undefined ? {} : { latestUserTurnStart }),
          };
        }),
      ).pipe(
        Effect.mapError((cause) =>
          isProjectionStoreThreadNotFoundError(cause) || isProjectionStoreReadError(cause)
            ? cause
            : new ProjectionStoreReadError({ threadId, cause }),
        ),
      );

    const shellThreadLocationFilter = (
      location: "active" | "archive" | undefined,
      unsettledOnly: boolean,
    ) =>
      sql`${
        location === "active"
          ? sql` AND t.archived_at IS NULL`
          : location === "archive"
            ? sql` AND t.archived_at IS NOT NULL`
            : sql``
      }${
        unsettledOnly
          ? sql` AND json_extract(t.payload_json, '$.settledAt') IS NULL AND json_extract(t.payload_json, '$.settledOverride') IS NOT 'settled'`
          : sql``
      }`;

    // The run subqueries below are pinned to the partial indexes of migration
    // 074, which hold only live runs. Unpinned, the planner walks every run of
    // the thread on (thread_id, ordinal) to find that none is live.
    const selectShellThreadRows = (
      threadId?: ThreadId,
      location?: "active" | "archive",
      unsettledOnly = false,
      pageThreadIds?: ReadonlyArray<string>,
    ) =>
      sql<ShellThreadRow>`
            SELECT
              t.thread_id,
              t.payload_json,
              (
                SELECT json_set(json_extract(r.payload_json, '$.modelSelection'), '$.instanceId', r.provider_instance_id)
                FROM orchestration_v2_projection_runs r
                WHERE r.thread_id = t.thread_id AND r.status IN ('preparing', 'queued', 'starting', 'running', 'waiting')
                  AND COALESCE(json_extract(r.payload_json, '$.queueHeld'), 0) = 0
                ORDER BY CASE WHEN r.status = 'queued' THEN 1 ELSE 0 END, r.ordinal DESC LIMIT 1
              ) AS running_model_json,
              COALESCE(
                -- Mirrors limitFallbackPairing's pre-switch origin, which comes first: the model
                -- the usage pre-switch moved the idle thread off, until it goes back or a pick
                -- clears it. A pick clears it at write time, so it is newer than any continuation.
                (
                  SELECT json_object('original', json_extract(t.payload_json, '$.limitPreswitchFrom.modelSelection'), 'source', 'preswitch')
                  WHERE json_type(t.payload_json, '$.limitPreswitchFrom.modelSelection') = 'object'
                    AND NOT (
                      json_extract(t.payload_json, '$.limitPreswitchFrom.modelSelection.instanceId') = json_extract(t.payload_json, '$.modelSelection.instanceId')
                      AND (CASE WHEN instr(json_extract(t.payload_json, '$.limitPreswitchFrom.modelSelection.model'), '[') > 1 THEN substr(json_extract(t.payload_json, '$.limitPreswitchFrom.modelSelection.model'), 1, instr(json_extract(t.payload_json, '$.limitPreswitchFrom.modelSelection.model'), '[') - 1) ELSE json_extract(t.payload_json, '$.limitPreswitchFrom.modelSelection.model') END) = (CASE WHEN instr(json_extract(t.payload_json, '$.modelSelection.model'), '[') > 1 THEN substr(json_extract(t.payload_json, '$.modelSelection.model'), 1, instr(json_extract(t.payload_json, '$.modelSelection.model'), '[') - 1) ELSE json_extract(t.payload_json, '$.modelSelection.model') END)
                    )
                ),
                (
                  SELECT json_object('original', json_extract(stopped.payload_json, '$.modelSelection'))
                  FROM orchestration_v2_projection_messages continuation
                  JOIN orchestration_v2_projection_runs stopped
                    ON stopped.thread_id = t.thread_id
                    AND substr(continuation.message_id, -length(stopped.run_id) - 1) = ':' || stopped.run_id
                  LEFT JOIN orchestration_v2_projection_runs resumed
                    ON resumed.run_id = continuation.run_id
                  WHERE continuation.thread_id = t.thread_id
                    AND continuation.message_id = (
                      SELECT m.message_id FROM orchestration_v2_projection_messages m
                      WHERE m.thread_id = t.thread_id
                        AND (m.message_id LIKE 'limit-fallback:%' OR m.message_id LIKE 'provider-fallback:%')
                      ORDER BY m.created_at DESC, m.message_id DESC LIMIT 1
                    )
                    AND continuation.message_id LIKE 'limit-fallback:%'
                    -- Mirrors limitFallbackPairing: another provider, or another model on the
                    -- same one; a bracketed variant ([1m]) is the same model.
                    AND NOT (
                      json_extract(stopped.payload_json, '$.modelSelection.instanceId') = json_extract(t.payload_json, '$.modelSelection.instanceId')
                      AND (CASE WHEN instr(json_extract(stopped.payload_json, '$.modelSelection.model'), '[') > 1 THEN substr(json_extract(stopped.payload_json, '$.modelSelection.model'), 1, instr(json_extract(stopped.payload_json, '$.modelSelection.model'), '[') - 1) ELSE json_extract(stopped.payload_json, '$.modelSelection.model') END) = (CASE WHEN instr(json_extract(t.payload_json, '$.modelSelection.model'), '[') > 1 THEN substr(json_extract(t.payload_json, '$.modelSelection.model'), 1, instr(json_extract(t.payload_json, '$.modelSelection.model'), '[') - 1) ELSE json_extract(t.payload_json, '$.modelSelection.model') END)
                    )
                    AND NOT EXISTS (
                      SELECT 1 FROM orchestration_v2_projection_runs returned
                      WHERE returned.thread_id = t.thread_id AND returned.ordinal > resumed.ordinal
                        AND json_extract(returned.payload_json, '$.modelSelection.instanceId') = json_extract(stopped.payload_json, '$.modelSelection.instanceId')
                        AND (CASE WHEN instr(json_extract(returned.payload_json, '$.modelSelection.model'), '[') > 1 THEN substr(json_extract(returned.payload_json, '$.modelSelection.model'), 1, instr(json_extract(returned.payload_json, '$.modelSelection.model'), '[') - 1) ELSE json_extract(returned.payload_json, '$.modelSelection.model') END) = (CASE WHEN instr(json_extract(stopped.payload_json, '$.modelSelection.model'), '[') > 1 THEN substr(json_extract(stopped.payload_json, '$.modelSelection.model'), 1, instr(json_extract(stopped.payload_json, '$.modelSelection.model'), '[') - 1) ELSE json_extract(stopped.payload_json, '$.modelSelection.model') END)
                    )
                  ORDER BY length(stopped.run_id) DESC LIMIT 1
                ),
                -- Mirrors launchFallbackPairing: a thread whose launch moved off a model with
                -- no room stands in for it while it is not set on the original and no run has
                -- gone there. A pick by hand clears launchFallbackFrom at write time.
                (
                  SELECT json_object('original', json_extract(t.payload_json, '$.launchFallbackFrom'), 'source', 'launch')
                  WHERE json_type(t.payload_json, '$.launchFallbackFrom') = 'object'
                    AND NOT (
                      json_extract(t.payload_json, '$.launchFallbackFrom.instanceId') = json_extract(t.payload_json, '$.modelSelection.instanceId')
                      AND (CASE WHEN instr(json_extract(t.payload_json, '$.launchFallbackFrom.model'), '[') > 1 THEN substr(json_extract(t.payload_json, '$.launchFallbackFrom.model'), 1, instr(json_extract(t.payload_json, '$.launchFallbackFrom.model'), '[') - 1) ELSE json_extract(t.payload_json, '$.launchFallbackFrom.model') END) = (CASE WHEN instr(json_extract(t.payload_json, '$.modelSelection.model'), '[') > 1 THEN substr(json_extract(t.payload_json, '$.modelSelection.model'), 1, instr(json_extract(t.payload_json, '$.modelSelection.model'), '[') - 1) ELSE json_extract(t.payload_json, '$.modelSelection.model') END)
                    )
                    AND NOT EXISTS (
                      SELECT 1 FROM orchestration_v2_projection_runs launched
                      WHERE launched.thread_id = t.thread_id
                        AND json_extract(launched.payload_json, '$.modelSelection.instanceId') = json_extract(t.payload_json, '$.launchFallbackFrom.instanceId')
                        AND (CASE WHEN instr(json_extract(launched.payload_json, '$.modelSelection.model'), '[') > 1 THEN substr(json_extract(launched.payload_json, '$.modelSelection.model'), 1, instr(json_extract(launched.payload_json, '$.modelSelection.model'), '[') - 1) ELSE json_extract(launched.payload_json, '$.modelSelection.model') END) = (CASE WHEN instr(json_extract(t.payload_json, '$.launchFallbackFrom.model'), '[') > 1 THEN substr(json_extract(t.payload_json, '$.launchFallbackFrom.model'), 1, instr(json_extract(t.payload_json, '$.launchFallbackFrom.model'), '[') - 1) ELSE json_extract(t.payload_json, '$.launchFallbackFrom.model') END)
                    )
                )
              ) AS fallback_pairing_json,
              CASE
                WHEN json_extract(t.payload_json, '$.forkedFrom.type') = 'run'
                  THEN json_extract(t.payload_json, '$.forkedFrom.threadId')
                ELSE NULL
              END AS forked_from_run_source_thread_id,
              presented.run_id AS latest_run_id,
              presented.status AS latest_run_status,
              presented.requested_at AS latest_run_requested_at,
              json_extract(presented.payload_json, '$.startedAt') AS latest_run_started_at,
              presented.completed_at AS latest_run_completed_at,
              (
                SELECT r.run_id
                FROM orchestration_v2_projection_runs r
                  INDEXED BY orchestration_v2_projection_runs_active_latest_idx
                WHERE r.thread_id = t.thread_id
                  AND r.status IN ('preparing', 'starting', 'running')
                ORDER BY r.ordinal DESC, r.run_id DESC
                LIMIT 1
              ) AS active_run_id,
              (
                -- Mirrors activeRunActivityAt: the newer of the run's start and its newest item.
                SELECT max(
                  COALESCE(json_extract(r.payload_json, '$.startedAt'), r.requested_at),
                  COALESCE(
                    (
                      SELECT MAX(item.updated_at)
                      FROM orchestration_v2_projection_turn_items item
                        INDEXED BY orchestration_v2_projection_turn_items_thread_run_idx
                      WHERE item.thread_id = t.thread_id AND item.run_id = r.run_id
                    ),
                    ''
                  )
                )
                FROM orchestration_v2_projection_runs r
                  INDEXED BY orchestration_v2_projection_runs_active_latest_idx
                WHERE r.thread_id = t.thread_id
                  AND r.status IN ('preparing', 'starting', 'running')
                ORDER BY r.ordinal DESC, r.run_id DESC
                LIMIT 1
              ) AS active_run_activity_at,
              COALESCE(
                (
                  SELECT r.status
                  FROM orchestration_v2_projection_runs r
                    INDEXED BY orchestration_v2_projection_runs_working_latest_idx
                  WHERE r.thread_id = t.thread_id
                    AND r.status IN ('preparing', 'starting', 'running', 'waiting')
                  ORDER BY r.ordinal DESC, r.run_id DESC
                  LIMIT 1
                ),
                -- Mirrors runlessSubagentActivity: a provider-native subagent's live runless root turn.
                CASE
                  WHEN json_extract(t.payload_json, '$.creationSource') = 'provider'
                    AND json_extract(t.payload_json, '$.lineage.relationshipToParent') = 'subagent'
                    AND ${hasLiveRunlessRoot}
                  THEN (
                    SELECT CASE
                      WHEN n.status = 'pending' THEN 'starting'
                      WHEN n.status IN ('running', 'waiting') THEN n.status
                    END
                    FROM orchestration_v2_projection_nodes n
                    WHERE n.thread_id = t.thread_id
                      AND n.kind = 'root_turn'
                      AND n.run_id IS NULL
                    ORDER BY n.started_at DESC, n.node_id DESC
                    LIMIT 1
                  )
                END
              ) AS activity_run_status,
              COALESCE(
                (
                  -- Mirrors orchestrationV2RunWorkStartedAt.
                  SELECT COALESCE(
                    json_extract(r.payload_json, '$.workStartedAt'),
                    json_extract(r.payload_json, '$.startedAt'),
                    r.requested_at
                  )
                  FROM orchestration_v2_projection_runs r
                    INDEXED BY orchestration_v2_projection_runs_working_latest_idx
                  WHERE r.thread_id = t.thread_id
                    AND r.status IN ('preparing', 'starting', 'running', 'waiting')
                  ORDER BY r.ordinal DESC, r.run_id DESC
                  LIMIT 1
                ),
                -- The same root turn as activity_run_status, so status and start agree.
                CASE
                  WHEN json_extract(t.payload_json, '$.creationSource') = 'provider'
                    AND json_extract(t.payload_json, '$.lineage.relationshipToParent') = 'subagent'
                    AND ${hasLiveRunlessRoot}
                  THEN (
                    SELECT CASE
                      WHEN n.status IN ('pending', 'running', 'waiting') THEN n.started_at
                    END
                    FROM orchestration_v2_projection_nodes n
                    WHERE n.thread_id = t.thread_id
                      AND n.kind = 'root_turn'
                      AND n.run_id IS NULL
                    ORDER BY n.started_at DESC, n.node_id DESC
                    LIMIT 1
                  )
                END
              ) AS activity_run_started_at,
              (
                SELECT json_extract(session.payload_json, '$.lastError')
                -- Bindings first (CROSS JOIN pins the order): about one binding per thread.
                -- Sessions first walked every session of the provider instance per thread.
                FROM orchestration_v2_projection_provider_session_bindings binding
                CROSS JOIN orchestration_v2_projection_provider_sessions session
                  ON session.provider_session_id = binding.provider_session_id
                WHERE binding.thread_id = t.thread_id
                  AND session.provider_instance_id = t.provider_instance_id
                ORDER BY session.updated_at DESC, session.provider_session_id DESC
                LIMIT 1
              ) AS last_error,
              (
                SELECT item.payload_json
                FROM orchestration_v2_projection_turn_items item
                  INDEXED BY orchestration_v2_projection_turn_items_thread_run_idx
                INNER JOIN orchestration_v2_projection_runs r ON r.run_id = item.run_id
                WHERE r.run_id = presented.run_id
                  AND r.status = 'failed'
                  AND item.thread_id = t.thread_id
                  AND item.type = 'error' AND item.status = 'failed'
                  AND item.node_id IS json_extract(r.payload_json, '$.rootNodeId')
                ORDER BY item.updated_at DESC, item.ordinal DESC, item.turn_item_id DESC
                LIMIT 1
              ) AS terminal_failure_payload_json,
              blocked.run_id AS blocking_run_id,
              blocked.requested_at AS blocking_run_requested_at,
              json_extract(blocked.payload_json, '$.startedAt') AS blocking_run_started_at,
              blocked.completed_at AS blocking_run_completed_at,
              (
                SELECT item.payload_json
                FROM orchestration_v2_projection_turn_items item
                  INDEXED BY orchestration_v2_projection_turn_items_thread_run_idx
                WHERE item.thread_id = t.thread_id
                  AND item.run_id = blocked.run_id
                  AND item.type = 'error' AND item.status = 'failed'
                  AND item.node_id IS json_extract(blocked.payload_json, '$.rootNodeId')
                ORDER BY item.updated_at DESC, item.ordinal DESC, item.turn_item_id DESC
                LIMIT 1
              ) AS blocking_failure_payload_json,
              (
                SELECT child.status FROM orchestration_v2_projection_subagents child
                WHERE child.child_thread_id = t.thread_id AND child.origin = 'provider_native'
                ORDER BY child.updated_at DESC, child.subagent_id DESC LIMIT 1
              ) AS native_subagent_status,
              (
                SELECT child.completed_at FROM orchestration_v2_projection_subagents child
                WHERE child.child_thread_id = t.thread_id AND child.origin = 'provider_native'
                ORDER BY child.updated_at DESC, child.subagent_id DESC LIMIT 1
              ) AS native_subagent_completed_at,
              (
                SELECT request.payload_json
                FROM orchestration_v2_projection_runtime_requests request
                WHERE request.thread_id = t.thread_id
                  AND request.status = 'pending'
                  AND (request.runtime_request_id NOT LIKE 'update-reopen%' OR NOT EXISTS (
                    SELECT 1 FROM orchestration_v2_projection_runtime_requests answered
                    WHERE answered.thread_id = request.thread_id AND answered.status = 'resolved'
                      AND REPLACE(REPLACE(answered.runtime_request_id, 'update-reopen:', ''), 'update-reopen-approval:', '') = REPLACE(REPLACE(request.runtime_request_id, 'update-reopen:', ''), 'update-reopen-approval:', '')
                      AND (json_extract(answered.payload_json, '$.decision') IS NOT NULL AND json_extract(answered.payload_json, '$.decision') <> 'cancel'
                        OR json_extract(answered.payload_json, '$.answers') NOT IN ('{}', 'null') AND json_extract(answered.payload_json, '$.answers') IS NOT NULL)
                  ))
                  AND NOT (
                    request.kind = 'user_input'
                    AND json_extract(request.payload_json, '$.responseCapability.type') IS 'message'
                    AND EXISTS (
                      SELECT 1
                      FROM orchestration_v2_projection_runtime_requests origin
                      LEFT JOIN orchestration_v2_projection_nodes origin_node
                        ON origin_node.node_id = origin.node_id
                      LEFT JOIN orchestration_v2_projection_runs asking_run
                        ON asking_run.thread_id = request.thread_id
                        AND (
                          asking_run.run_id = origin_node.run_id
                          OR json_extract(asking_run.payload_json, '$.rootNodeId') = origin.node_id
                        )
                      WHERE origin.thread_id = request.thread_id
                        AND (
                          origin.runtime_request_id = request.runtime_request_id
                          OR (
                            request.runtime_request_id LIKE 'update-reopen%'
                            AND origin.runtime_request_id = REPLACE(REPLACE(request.runtime_request_id, 'update-reopen:', ''), 'update-reopen-approval:', '')
                          )
                        )
                        AND (
                          (
                            asking_run.run_id IS NOT NULL
                            AND asking_run.status IN ('completed', 'failed', 'cancelled', 'interrupted', 'rolled_back')
                            AND EXISTS (
                              SELECT 1
                              FROM orchestration_v2_projection_runs later
                              WHERE later.thread_id = request.thread_id
                                AND later.status = 'completed'
                                AND later.ordinal > asking_run.ordinal
                                AND json_extract(later.payload_json, '$.restartContinuationOfRunId') IS NULL
                                AND json_extract(later.payload_json, '$.usageLimitContinuationOfRunId') IS NULL
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-resume:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-fallback:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-reset:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-credits:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-billing:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-api:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-return:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-resume:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-fallback:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-reset:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-credits:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-billing:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-api:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-return:%'
                                AND json_extract(later.payload_json, '$.delegatedCompletion') IS NULL
                                AND NOT EXISTS (
                                  SELECT 1
                                  FROM orchestration_v2_projection_runtime_requests reasked
                                  LEFT JOIN orchestration_v2_projection_nodes reasked_node
                                    ON reasked_node.node_id = reasked.node_id
                                  WHERE reasked.thread_id = request.thread_id
                                    AND reasked.runtime_request_id <> request.runtime_request_id
                                    AND reasked.runtime_request_id NOT LIKE 'update-reopen%'
                                    AND REPLACE(REPLACE(reasked.runtime_request_id, 'update-reopen:', ''), 'update-reopen-approval:', '') = REPLACE(REPLACE(request.runtime_request_id, 'update-reopen:', ''), 'update-reopen-approval:', '')
                                    AND (
                                      reasked_node.run_id = later.run_id
                                      OR json_extract(later.payload_json, '$.rootNodeId') = reasked.node_id
                                    )
                                )
                            )
                          )
                          OR (
                            asking_run.run_id IS NULL
                            AND EXISTS (
                              SELECT 1
                              FROM orchestration_v2_projection_runs later
                              WHERE later.thread_id = request.thread_id
                                AND later.status = 'completed'
                                AND julianday(COALESCE(json_extract(later.payload_json, '$.startedAt'), later.completed_at)) > julianday(origin.created_at)
                                AND json_extract(later.payload_json, '$.restartContinuationOfRunId') IS NULL
                                AND json_extract(later.payload_json, '$.usageLimitContinuationOfRunId') IS NULL
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-resume:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-fallback:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-reset:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-credits:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-billing:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-api:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-return:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-resume:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-fallback:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-reset:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-credits:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-billing:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-api:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-return:%'
                                AND json_extract(later.payload_json, '$.delegatedCompletion') IS NULL
                                AND NOT EXISTS (
                                  SELECT 1
                                  FROM orchestration_v2_projection_runtime_requests reasked
                                  LEFT JOIN orchestration_v2_projection_nodes reasked_node
                                    ON reasked_node.node_id = reasked.node_id
                                  WHERE reasked.thread_id = request.thread_id
                                    AND reasked.runtime_request_id <> request.runtime_request_id
                                    AND reasked.runtime_request_id NOT LIKE 'update-reopen%'
                                    AND REPLACE(REPLACE(reasked.runtime_request_id, 'update-reopen:', ''), 'update-reopen-approval:', '') = REPLACE(REPLACE(request.runtime_request_id, 'update-reopen:', ''), 'update-reopen-approval:', '')
                                    AND (
                                      reasked_node.run_id = later.run_id
                                      OR json_extract(later.payload_json, '$.rootNodeId') = reasked.node_id
                                    )
                                )
                            )
                          )
                        )
                    )
                  )
                ORDER BY request.created_at DESC, request.runtime_request_id DESC
                LIMIT 1
              ) AS pending_request_payload_json,
              (
                -- The newest open ask_user or update-reopened card's questions,
                -- for the row's words. Used only when its requestId is the
                -- pending request above. Such a card has a node of its own, so
                -- the node lookup reads one item, never a run's history.
                SELECT json_object(
                  'requestId', json_extract(question.payload_json, '$.requestId'),
                  'questions', json(json_extract(question.payload_json, '$.questions'))
                )
                FROM orchestration_v2_projection_runtime_requests request
                CROSS JOIN orchestration_v2_projection_turn_items question
                  INDEXED BY orchestration_v2_projection_turn_items_node_ordinal_idx
                  ON question.node_id = request.node_id
                WHERE request.thread_id = t.thread_id
                  AND request.status = 'pending'
                  AND request.kind = 'user_input'
                  AND (request.runtime_request_id LIKE 'ask-user:%'
                    OR request.runtime_request_id LIKE 'update-reopen%'
                    OR request.runtime_request_id LIKE 'payment:%')
                  AND (request.runtime_request_id NOT LIKE 'update-reopen%' OR NOT EXISTS (
                    SELECT 1 FROM orchestration_v2_projection_runtime_requests answered
                    WHERE answered.thread_id = request.thread_id AND answered.status = 'resolved'
                      AND REPLACE(REPLACE(answered.runtime_request_id, 'update-reopen:', ''), 'update-reopen-approval:', '') = REPLACE(REPLACE(request.runtime_request_id, 'update-reopen:', ''), 'update-reopen-approval:', '')
                      AND (json_extract(answered.payload_json, '$.decision') IS NOT NULL AND json_extract(answered.payload_json, '$.decision') <> 'cancel'
                        OR json_extract(answered.payload_json, '$.answers') NOT IN ('{}', 'null') AND json_extract(answered.payload_json, '$.answers') IS NOT NULL)
                  ))
                  AND NOT (
                    request.kind = 'user_input'
                    AND json_extract(request.payload_json, '$.responseCapability.type') IS 'message'
                    AND EXISTS (
                      SELECT 1
                      FROM orchestration_v2_projection_runtime_requests origin
                      LEFT JOIN orchestration_v2_projection_nodes origin_node
                        ON origin_node.node_id = origin.node_id
                      LEFT JOIN orchestration_v2_projection_runs asking_run
                        ON asking_run.thread_id = request.thread_id
                        AND (
                          asking_run.run_id = origin_node.run_id
                          OR json_extract(asking_run.payload_json, '$.rootNodeId') = origin.node_id
                        )
                      WHERE origin.thread_id = request.thread_id
                        AND (
                          origin.runtime_request_id = request.runtime_request_id
                          OR (
                            request.runtime_request_id LIKE 'update-reopen%'
                            AND origin.runtime_request_id = REPLACE(REPLACE(request.runtime_request_id, 'update-reopen:', ''), 'update-reopen-approval:', '')
                          )
                        )
                        AND (
                          (
                            asking_run.run_id IS NOT NULL
                            AND asking_run.status IN ('completed', 'failed', 'cancelled', 'interrupted', 'rolled_back')
                            AND EXISTS (
                              SELECT 1
                              FROM orchestration_v2_projection_runs later
                              WHERE later.thread_id = request.thread_id
                                AND later.status = 'completed'
                                AND later.ordinal > asking_run.ordinal
                                AND json_extract(later.payload_json, '$.restartContinuationOfRunId') IS NULL
                                AND json_extract(later.payload_json, '$.usageLimitContinuationOfRunId') IS NULL
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-resume:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-fallback:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-reset:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-credits:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-billing:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-api:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-return:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-resume:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-fallback:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-reset:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-credits:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-billing:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-api:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-return:%'
                                AND json_extract(later.payload_json, '$.delegatedCompletion') IS NULL
                                AND NOT EXISTS (
                                  SELECT 1
                                  FROM orchestration_v2_projection_runtime_requests reasked
                                  LEFT JOIN orchestration_v2_projection_nodes reasked_node
                                    ON reasked_node.node_id = reasked.node_id
                                  WHERE reasked.thread_id = request.thread_id
                                    AND reasked.runtime_request_id <> request.runtime_request_id
                                    AND reasked.runtime_request_id NOT LIKE 'update-reopen%'
                                    AND REPLACE(REPLACE(reasked.runtime_request_id, 'update-reopen:', ''), 'update-reopen-approval:', '') = REPLACE(REPLACE(request.runtime_request_id, 'update-reopen:', ''), 'update-reopen-approval:', '')
                                    AND (
                                      reasked_node.run_id = later.run_id
                                      OR json_extract(later.payload_json, '$.rootNodeId') = reasked.node_id
                                    )
                                )
                            )
                          )
                          OR (
                            asking_run.run_id IS NULL
                            AND EXISTS (
                              SELECT 1
                              FROM orchestration_v2_projection_runs later
                              WHERE later.thread_id = request.thread_id
                                AND later.status = 'completed'
                                AND julianday(COALESCE(json_extract(later.payload_json, '$.startedAt'), later.completed_at)) > julianday(origin.created_at)
                                AND json_extract(later.payload_json, '$.restartContinuationOfRunId') IS NULL
                                AND json_extract(later.payload_json, '$.usageLimitContinuationOfRunId') IS NULL
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-resume:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-fallback:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-reset:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-credits:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-billing:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-api:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-return:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-resume:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-fallback:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-reset:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-credits:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-billing:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-api:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-return:%'
                                AND json_extract(later.payload_json, '$.delegatedCompletion') IS NULL
                                AND NOT EXISTS (
                                  SELECT 1
                                  FROM orchestration_v2_projection_runtime_requests reasked
                                  LEFT JOIN orchestration_v2_projection_nodes reasked_node
                                    ON reasked_node.node_id = reasked.node_id
                                  WHERE reasked.thread_id = request.thread_id
                                    AND reasked.runtime_request_id <> request.runtime_request_id
                                    AND reasked.runtime_request_id NOT LIKE 'update-reopen%'
                                    AND REPLACE(REPLACE(reasked.runtime_request_id, 'update-reopen:', ''), 'update-reopen-approval:', '') = REPLACE(REPLACE(request.runtime_request_id, 'update-reopen:', ''), 'update-reopen-approval:', '')
                                    AND (
                                      reasked_node.run_id = later.run_id
                                      OR json_extract(later.payload_json, '$.rootNodeId') = reasked.node_id
                                    )
                                )
                            )
                          )
                        )
                    )
                  )
                  AND question.thread_id = t.thread_id
                  AND question.type = 'user_input_request'
                  AND json_extract(question.payload_json, '$.requestId') = request.runtime_request_id
                ORDER BY request.created_at DESC, request.runtime_request_id DESC
                LIMIT 1
              ) AS pending_question_json,
              (
                SELECT secret.payload_json
                -- Keep runs outermost so completed history is never scanned for a pending secret.
                FROM orchestration_v2_projection_runs r
                  INDEXED BY orchestration_v2_projection_runs_working_latest_idx
                CROSS JOIN orchestration_v2_projection_turn_items secret
                  INDEXED BY orchestration_v2_projection_turn_items_thread_run_idx
                WHERE r.thread_id = t.thread_id
                  AND r.status IN ('preparing', 'starting', 'running', 'waiting')
                  AND secret.thread_id = t.thread_id AND secret.run_id = r.run_id
                  AND secret.type IN ('secret_request', 'access_request')
                  AND secret.status = 'waiting'
                ORDER BY secret.updated_at DESC, secret.turn_item_id DESC
                LIMIT 1
              ) AS pending_secret_request_payload_json,
              (
                SELECT message.updated_at
                FROM orchestration_v2_projection_messages message
                WHERE message.thread_id = t.thread_id
                  AND message.role = 'user'
                ORDER BY message.updated_at DESC, message.message_id DESC
                LIMIT 1
              ) AS latest_user_message_at,
              (
                SELECT message.updated_at
                FROM orchestration_v2_projection_messages message
                WHERE message.thread_id = t.thread_id
                  AND message.role = 'user'
                  AND json_extract(message.payload_json, '$.createdBy') = 'user'
                ORDER BY message.updated_at DESC, message.message_id DESC
                LIMIT 1
              ) AS latest_user_authored_message_at,
              (
                SELECT message.updated_at
                FROM orchestration_v2_projection_messages message
                WHERE message.thread_id = t.thread_id
                  AND message.role = 'assistant' AND message.streaming = 0
                ORDER BY message.created_at DESC, message.message_id DESC
                LIMIT 1
              ) AS latest_assistant_message_at,
              (
                -- The newest report since the carry began that has a Blockers
                -- part: an open decision outlives later reports without one.
                SELECT message.updated_at
                FROM orchestration_v2_projection_blocker_verdicts verdict                JOIN orchestration_v2_projection_messages message                  ON message.message_id = verdict.message_id                WHERE verdict.thread_id = t.thread_id                  AND message.role = 'assistant' AND message.streaming = 0                  AND verdict.created_at >= ${sql.literal(`'${REPORT_BLOCKER_CARRY_SINCE}'`)}                ORDER BY verdict.created_at DESC, verdict.message_id DESC
                LIMIT 1
              ) AS blocker_verdict_message_at,
              (
                SELECT json_extract(message.payload_json, '$.text')
                FROM orchestration_v2_projection_blocker_verdicts verdict                JOIN orchestration_v2_projection_messages message                  ON message.message_id = verdict.message_id                WHERE verdict.thread_id = t.thread_id                  AND message.role = 'assistant' AND message.streaming = 0                  AND verdict.created_at >= ${sql.literal(`'${REPORT_BLOCKER_CARRY_SINCE}'`)}                ORDER BY verdict.created_at DESC, verdict.message_id DESC
                LIMIT 1
              ) AS blocker_verdict_text,
              (
                SELECT json_extract(message.payload_json, '$.text')
                FROM orchestration_v2_projection_messages message
                WHERE message.thread_id = t.thread_id
                  AND message.role = 'assistant' AND message.streaming = 0
                ORDER BY message.created_at DESC, message.message_id DESC
                LIMIT 1
              ) AS latest_assistant_text,
              EXISTS (
                SELECT 1
                FROM orchestration_v2_projection_plans plan
                WHERE plan.thread_id = t.thread_id
                  AND plan.kind = 'proposed_plan'
                  AND plan.status = 'active'
              ) AS has_actionable_proposed_plan,
              -- The newest run's todo list, matching latestTodoPlan; within a run the
              -- first-inserted row order (kept across updates) breaks the tie.
              (
                SELECT plan.payload_json
                FROM orchestration_v2_projection_plans plan
                LEFT JOIN orchestration_v2_projection_runs plan_run
                  ON plan_run.run_id = plan.run_id
                WHERE plan.thread_id = t.thread_id
                  AND plan.kind = 'todo_list'
                ORDER BY COALESCE(plan_run.ordinal, -1) DESC, plan.rowid DESC
                LIMIT 1
              ) AS latest_todo_plan_json,
              -- Count per run on the covering (thread_id, run_id) index, then
              -- look up each run once, instead of one run lookup per item.
              (
                SELECT COALESCE(SUM(per_run.item_count), 0)
                FROM (
                  SELECT i.run_id, COUNT(*) AS item_count
                  FROM orchestration_v2_projection_turn_items i
                  WHERE i.thread_id = t.thread_id
                  GROUP BY i.run_id
                ) per_run
                LEFT JOIN orchestration_v2_projection_runs r
                  ON r.run_id = per_run.run_id
                WHERE per_run.run_id IS NULL OR r.status <> 'rolled_back'
              ) AS item_count,
              (
                SELECT COUNT(*)
                FROM orchestration_v2_projection_turn_items i
                WHERE i.thread_id = t.thread_id
                  AND i.run_id IS NULL
              ) AS runless_item_count,
              -- Queued messages in a held queue, matching heldQueuedRunCount.
              (
                SELECT COUNT(*)
                FROM orchestration_v2_projection_runs held
                WHERE held.thread_id = t.thread_id
                  AND held.status = 'queued'
                  AND json_extract(held.payload_json, '$.queueHeld') IS 1
              ) AS held_queued_count,
              -- Mirrors lostBackgroundWorkLabels: the newest run's lost work while no
              -- run is queued (held or not) or active, so presented is the newest run.
              CASE
                WHEN instr(presented.payload_json, '"restartCancelledBackgroundWork"') > 0
                  AND NOT EXISTS (
                    SELECT 1 FROM orchestration_v2_projection_runs busy
                    WHERE busy.thread_id = t.thread_id
                      AND busy.status IN ('queued', 'preparing', 'starting', 'running', 'waiting')
                  )
                THEN json_extract(presented.payload_json, '$.restartCancelledBackgroundWork')
              END AS lost_background_work_json
            FROM orchestration_v2_projection_threads t
            -- The newest run not waiting in a held queue, matching latestUnheldRun.
            LEFT JOIN orchestration_v2_projection_runs presented ON presented.run_id = (
              SELECT candidate.run_id
              FROM orchestration_v2_projection_runs candidate
              WHERE candidate.thread_id = t.thread_id
                AND NOT (
                  candidate.status = 'queued'
                  AND json_extract(candidate.payload_json, '$.queueHeld') IS 1
                )
              ORDER BY candidate.ordinal DESC, candidate.run_id DESC
              LIMIT 1
            )
            LEFT JOIN orchestration_v2_projection_runs blocked ON blocked.run_id = (
              SELECT candidate.run_id
              FROM orchestration_v2_projection_runs candidate
              WHERE candidate.thread_id = t.thread_id
                AND candidate.status <> 'queued'
                AND NOT (
                  candidate.status = 'cancelled'
                  AND json_extract(candidate.payload_json, '$.startedAt') IS NULL
                )
              -- latestExecutedRun: the run that ended last (runRanAfter).
              ORDER BY candidate.completed_at IS NULL DESC, candidate.completed_at DESC,
                candidate.ordinal DESC, candidate.run_id DESC
              LIMIT 1
            ) AND blocked.status = 'failed'
            WHERE t.deleted_at IS NULL${threadId === undefined ? sql`` : sql` AND t.thread_id = ${threadId}`}${
              pageThreadIds === undefined
                ? sql``
                : sql` AND t.thread_id IN (SELECT value FROM json_each(${encodeIdList(pageThreadIds)}))`
            }${shellThreadLocationFilter(location, unsettledOnly)}
            ORDER BY t.updated_at ASC, t.thread_id ASC
          `;

    // Keep archived rows in wire order. An active parent can bridge two
    // archived generations, but only a retained nested child needs a bridge.
    const archiveLinks = (location: "active" | "archive") =>
      sql<{
        readonly id: ThreadId;
        readonly projectId: OrchestrationV2AppThread["projectId"];
        readonly parentThreadId: ThreadId | null;
        readonly relationshipToParent: OrchestrationV2AppThread["lineage"]["relationshipToParent"];
        readonly purpose: OrchestrationV2AppThread["purpose"] | null;
        readonly pinnedAt: string | null;
      }>`
        SELECT t.thread_id AS id, t.project_id AS "projectId",
          json_extract(t.payload_json, '$.lineage.parentThreadId') AS "parentThreadId",
          json_extract(t.payload_json, '$.lineage.relationshipToParent') AS "relationshipToParent",
          json_extract(t.payload_json, '$.purpose') AS purpose,
          json_extract(t.payload_json, '$.pinnedAt') AS "pinnedAt"
        FROM orchestration_v2_projection_threads t
        WHERE t.deleted_at IS NULL${shellThreadLocationFilter(location, false)}
        ORDER BY t.updated_at ASC, t.thread_id ASC
      `.pipe(
        Effect.map((rows) =>
          rows.map((row) => ({
            id: row.id,
            projectId: row.projectId,
            purpose: row.purpose ?? undefined,
            pinnedAt: row.pinnedAt,
            deletedAt: null,
            lineage: {
              parentThreadId: row.parentThreadId,
              relationshipToParent: row.relationshipToParent,
            },
          })),
        ),
      );

    const compactArchiveIds = (projects: ReadonlyArray<OrchestrationProjectShell>) =>
      Effect.gen(function* () {
        const threads = yield* archiveLinks("archive");
        const active = threads.some((t) => t.pinnedAt !== null && t.lineage.parentThreadId !== null)
          ? yield* archiveLinks("active")
          : [];
        const { archived } = selectArchivedThreads({
          threads,
          projects,
          extraThreads: new Map(active.map((thread) => [thread.id, thread])),
        });
        return archived.map((thread) => thread.id);
      });

    // SQLite runs synchronously. Even 200 rows can tie up the event loop
    // for nearly a second on a cold start. Yield between smaller pages from
    // the same transaction, in the same order as a single statement.
    /** The ids a shell list holds, in its order. */
    const selectShellThreadIdsInOrder = (
      location: "active" | "archive" | undefined,
      unsettledOnly: boolean,
    ) =>
      sql<{ readonly thread_id: string }>`
            SELECT t.thread_id
            FROM orchestration_v2_projection_threads t
            WHERE t.deleted_at IS NULL${shellThreadLocationFilter(location, unsettledOnly)}
            ORDER BY t.updated_at ASC, t.thread_id ASC
          `.pipe(Effect.map((rows) => rows.map((row) => row.thread_id)));

    const selectShellThreadRowPages = (
      location?: "active" | "archive",
      unsettledOnly = false,
      compactProjects?: ReadonlyArray<OrchestrationProjectShell>,
    ) =>
      Effect.gen(function* () {
        const ordered =
          compactProjects !== undefined
            ? yield* compactArchiveIds(compactProjects)
            : yield* selectShellThreadIdsInOrder(location, unsettledOnly);
        const pageSize =
          compactProjects === undefined ? SHELL_THREAD_ROWS_PAGE_SIZE : COMPACT_ARCHIVE_PAGE_SIZE;
        const rows: Array<ShellThreadRow> = [];
        for (let start = 0; start < ordered.length; start += pageSize) {
          if (start > 0) yield* Effect.yieldNow;
          const page = yield* selectShellThreadRows(
            undefined,
            undefined,
            false,
            ordered.slice(start, start + pageSize),
          );
          for (const row of page) rows.push(row);
        }
        return rows;
      });

    const selectShellRunRows = (threadIds?: ReadonlyArray<ThreadId>) =>
      threadIds === undefined
        ? sql<ShellRunRow>`
            SELECT thread_id, run_id, ordinal
            FROM orchestration_v2_projection_runs
          `
        : sql<ShellRunRow>`
            SELECT thread_id, run_id, ordinal
            FROM orchestration_v2_projection_runs
            WHERE thread_id IN (SELECT value FROM json_each(${encodeIdList(threadIds)}))
          `;

    const selectShellRunItemCounts = (threadIds?: ReadonlyArray<ThreadId>) =>
      threadIds === undefined
        ? sql<ShellRunItemCountRow>`
            SELECT thread_id, run_id, COUNT(*) AS item_count
            FROM orchestration_v2_projection_turn_items
            WHERE run_id IS NOT NULL
            GROUP BY thread_id, run_id
          `
        : sql<ShellRunItemCountRow>`
            SELECT thread_id, run_id, COUNT(*) AS item_count
            FROM orchestration_v2_projection_turn_items
            WHERE run_id IS NOT NULL
              AND thread_id IN (SELECT value FROM json_each(${encodeIdList(threadIds)}))
            GROUP BY thread_id, run_id
          `;

    const selectShellProviderThreadRows = (threadIds?: ReadonlyArray<ThreadId>) =>
      threadIds === undefined
        ? sql<PayloadRow & { readonly thread_id: string }>`
            SELECT thread_id, payload_json
            FROM orchestration_v2_projection_provider_threads
            WHERE thread_id IS NOT NULL
          `
        : sql<PayloadRow & { readonly thread_id: string }>`
            SELECT thread_id, payload_json
            FROM orchestration_v2_projection_provider_threads
            WHERE thread_id IN (SELECT value FROM json_each(${encodeIdList(threadIds)}))
          `;

    const selectShellPendingTurnItemRows = (threadIds?: ReadonlyArray<ThreadId>) =>
      threadIds === undefined
        ? sql<PayloadRow & { readonly thread_id: string }>`
            SELECT i.thread_id, i.payload_json
            FROM orchestration_v2_projection_turn_items i
            LEFT JOIN orchestration_v2_projection_runs r
              ON r.run_id = i.run_id
            WHERE i.type IN ('command_execution', 'dynamic_tool', 'subagent')
              AND i.status NOT IN ('completed', 'interrupted', 'failed', 'cancelled')
              -- A rolled-back run's items are abandoned, not pending. Without
              -- this the shell reports Waiting for work no one will finish,
              -- matching the item_count query's exclusion above.
              AND (i.run_id IS NULL OR r.status <> 'rolled_back')
          `
        : sql<PayloadRow & { readonly thread_id: string }>`
            SELECT i.thread_id, i.payload_json
            FROM orchestration_v2_projection_turn_items i
              -- Pin the partial pending index. The wider compaction lookup index
              -- from migration 060 otherwise wins the plan and walks every
              -- historical tool item of each thread instead of the pending few.
              -- SQLite has no index solution for an empty id list, so it is unpinned.
              ${threadIds.length === 0 ? sql`` : sql`INDEXED BY orchestration_v2_projection_turn_items_shell_pending_idx`}
            LEFT JOIN orchestration_v2_projection_runs r
              ON r.run_id = i.run_id
            WHERE i.type IN ('command_execution', 'dynamic_tool', 'subagent')
              AND i.status NOT IN ('completed', 'interrupted', 'failed', 'cancelled')
              AND (i.run_id IS NULL OR r.status <> 'rolled_back')
              AND i.thread_id IN (SELECT value FROM json_each(${encodeIdList(threadIds)}))
          `;

    const runMapsByThreadId = (input: {
      readonly runRows: ReadonlyArray<ShellRunRow>;
      readonly itemCountRows: ReadonlyArray<ShellRunItemCountRow>;
    }) => {
      const runOrdinalsByThreadId = new Map<ThreadId, Map<RunId, number>>();
      for (const row of input.runRows) {
        const threadId = ThreadId.make(row.thread_id);
        const runId = RunId.make(row.run_id);
        const existing = runOrdinalsByThreadId.get(threadId) ?? new Map<RunId, number>();
        existing.set(runId, row.ordinal);
        runOrdinalsByThreadId.set(threadId, existing);
      }
      const itemCountsByThreadId = new Map<ThreadId, Map<RunId, number>>();
      for (const row of input.itemCountRows) {
        const threadId = ThreadId.make(row.thread_id);
        const runId = RunId.make(row.run_id);
        const existing = itemCountsByThreadId.get(threadId) ?? new Map<RunId, number>();
        existing.set(runId, row.item_count);
        itemCountsByThreadId.set(threadId, existing);
      }
      return { runOrdinalsByThreadId, itemCountsByThreadId };
    };

    const pendingBackgroundDataByThreadId = (input: {
      readonly providerThreadRows: ReadonlyArray<PayloadRow & { readonly thread_id: string }>;
      readonly pendingTurnItemRows: ReadonlyArray<PayloadRow & { readonly thread_id: string }>;
    }) =>
      Effect.gen(function* () {
        const providerThreadsByThreadId = new Map<
          ThreadId,
          Array<OrchestrationV2ThreadProjection["providerThreads"][number]>
        >();
        for (const row of input.providerThreadRows) {
          const providerThread = yield* decodeProviderThreadPayload(row.payload_json);
          const threadId =
            row.thread_id.length > 0 ? ThreadId.make(row.thread_id) : providerThread.appThreadId;
          if (threadId === null) {
            continue;
          }
          const existing = providerThreadsByThreadId.get(threadId) ?? [];
          existing.push(providerThread);
          providerThreadsByThreadId.set(threadId, existing);
        }

        const pendingTurnItemsByThreadId = new Map<ThreadId, Array<OrchestrationV2TurnItem>>();
        for (const row of input.pendingTurnItemRows) {
          const turnItem = yield* decodeTurnItemPayload(row.payload_json);
          const threadId = ThreadId.make(row.thread_id);
          const existing = pendingTurnItemsByThreadId.get(threadId) ?? [];
          existing.push(turnItem);
          pendingTurnItemsByThreadId.set(threadId, existing);
        }

        return { providerThreadsByThreadId, pendingTurnItemsByThreadId };
      });

    const getSettlementCandidates: ProjectionStoreV2Shape["getSettlementCandidates"] = (
      threadId,
      options,
    ) =>
      withReadSnapshot(
        sql,
        Effect.gen(function* () {
          // Settlement needs activity timestamps, not item counts, run history,
          // provider sessions or inherited fork rows. Reject parked and busy
          // threads before loading the remaining candidates' background work.
          const rows = yield* sql<SettlementThreadRow>`
            SELECT t.thread_id, t.payload_json,
              r.run_id AS latest_run_id,
              r.status AS latest_run_status,
              r.requested_at AS latest_run_requested_at,
              json_extract(r.payload_json, '$.startedAt') AS latest_run_started_at,
              r.completed_at AS latest_run_completed_at,
              (
                SELECT message.updated_at
                FROM orchestration_v2_projection_messages message
                WHERE message.thread_id = t.thread_id AND message.role = 'user'
                ORDER BY message.updated_at DESC, message.message_id DESC
                LIMIT 1
              ) AS latest_user_message_at,
              (
                SELECT message.updated_at
                FROM orchestration_v2_projection_messages message
                WHERE message.thread_id = t.thread_id AND message.role = 'user'
                  AND json_extract(message.payload_json, '$.createdBy') = 'user'
                ORDER BY message.updated_at DESC, message.message_id DESC
                LIMIT 1
              ) AS latest_user_authored_message_at,
              (
                SELECT message.updated_at
                FROM orchestration_v2_projection_messages message
                WHERE message.thread_id = t.thread_id
                  AND message.role = 'assistant' AND message.streaming = 0
                ORDER BY message.created_at DESC, message.message_id DESC
                LIMIT 1
              ) AS latest_assistant_message_at,
              (
                -- The newest report since the carry began that has a Blockers
                -- part: an open decision outlives later reports without one.
                SELECT message.updated_at
                FROM orchestration_v2_projection_blocker_verdicts verdict                JOIN orchestration_v2_projection_messages message                  ON message.message_id = verdict.message_id                WHERE verdict.thread_id = t.thread_id                  AND message.role = 'assistant' AND message.streaming = 0                  AND verdict.created_at >= ${sql.literal(`'${REPORT_BLOCKER_CARRY_SINCE}'`)}                ORDER BY verdict.created_at DESC, verdict.message_id DESC
                LIMIT 1
              ) AS blocker_verdict_message_at,
              (
                SELECT json_extract(message.payload_json, '$.text')
                FROM orchestration_v2_projection_blocker_verdicts verdict                JOIN orchestration_v2_projection_messages message                  ON message.message_id = verdict.message_id                WHERE verdict.thread_id = t.thread_id                  AND message.role = 'assistant' AND message.streaming = 0                  AND verdict.created_at >= ${sql.literal(`'${REPORT_BLOCKER_CARRY_SINCE}'`)}                ORDER BY verdict.created_at DESC, verdict.message_id DESC
                LIMIT 1
              ) AS blocker_verdict_text,
              (
                SELECT json_extract(message.payload_json, '$.text')
                FROM orchestration_v2_projection_messages message
                WHERE message.thread_id = t.thread_id
                  AND message.role = 'assistant' AND message.streaming = 0
                ORDER BY message.created_at DESC, message.message_id DESC
                LIMIT 1
              ) AS latest_assistant_text
            FROM orchestration_v2_projection_threads t
            LEFT JOIN orchestration_v2_projection_runs r ON r.run_id = (
              SELECT latest.run_id FROM orchestration_v2_projection_runs latest
              WHERE latest.thread_id = t.thread_id
              ORDER BY latest.ordinal DESC, latest.run_id DESC
              LIMIT 1
            )
            WHERE t.deleted_at IS NULL${threadId === undefined ? sql`` : sql` AND t.thread_id = ${threadId}`}
              ${options?.receiptsOnly ? sql`AND json_extract(t.payload_json, '$.lifecycleReceipt') IS NOT NULL` : sql``}
              AND t.archived_at IS NULL
              AND json_extract(t.payload_json, '$.settledOverride') IS NULL
              AND json_extract(t.payload_json, '$.pinnedAt') IS NULL
              AND json_extract(t.payload_json, '$.autoSettleDisabledAt') IS NULL
              AND NOT EXISTS (
                SELECT 1 FROM orchestration_v2_projection_runs active
                WHERE active.thread_id = t.thread_id
                  AND active.status IN ('preparing', 'starting', 'running', 'waiting')
              )
              AND NOT EXISTS (
                SELECT 1 FROM orchestration_v2_projection_runtime_requests request
                WHERE request.thread_id = t.thread_id AND request.status = 'pending'
                  AND NOT (
                    request.kind = 'user_input'
                    AND json_extract(request.payload_json, '$.responseCapability.type') IS 'message'
                    AND EXISTS (
                      SELECT 1
                      FROM orchestration_v2_projection_runtime_requests origin
                      LEFT JOIN orchestration_v2_projection_nodes origin_node
                        ON origin_node.node_id = origin.node_id
                      LEFT JOIN orchestration_v2_projection_runs asking_run
                        ON asking_run.thread_id = request.thread_id
                        AND (
                          asking_run.run_id = origin_node.run_id
                          OR json_extract(asking_run.payload_json, '$.rootNodeId') = origin.node_id
                        )
                      WHERE origin.thread_id = request.thread_id
                        AND (
                          origin.runtime_request_id = request.runtime_request_id
                          OR (
                            request.runtime_request_id LIKE 'update-reopen%'
                            AND origin.runtime_request_id = REPLACE(REPLACE(request.runtime_request_id, 'update-reopen:', ''), 'update-reopen-approval:', '')
                          )
                        )
                        AND (
                          (
                            asking_run.run_id IS NOT NULL
                            AND asking_run.status IN ('completed', 'failed', 'cancelled', 'interrupted', 'rolled_back')
                            AND EXISTS (
                              SELECT 1
                              FROM orchestration_v2_projection_runs later
                              WHERE later.thread_id = request.thread_id
                                AND later.status = 'completed'
                                AND later.ordinal > asking_run.ordinal
                                AND json_extract(later.payload_json, '$.restartContinuationOfRunId') IS NULL
                                AND json_extract(later.payload_json, '$.usageLimitContinuationOfRunId') IS NULL
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-resume:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-fallback:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-reset:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-credits:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-billing:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-api:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-return:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-resume:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-fallback:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-reset:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-credits:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-billing:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-api:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-return:%'
                                AND json_extract(later.payload_json, '$.delegatedCompletion') IS NULL
                                AND NOT EXISTS (
                                  SELECT 1
                                  FROM orchestration_v2_projection_runtime_requests reasked
                                  LEFT JOIN orchestration_v2_projection_nodes reasked_node
                                    ON reasked_node.node_id = reasked.node_id
                                  WHERE reasked.thread_id = request.thread_id
                                    AND reasked.runtime_request_id <> request.runtime_request_id
                                    AND reasked.runtime_request_id NOT LIKE 'update-reopen%'
                                    AND REPLACE(REPLACE(reasked.runtime_request_id, 'update-reopen:', ''), 'update-reopen-approval:', '') = REPLACE(REPLACE(request.runtime_request_id, 'update-reopen:', ''), 'update-reopen-approval:', '')
                                    AND (
                                      reasked_node.run_id = later.run_id
                                      OR json_extract(later.payload_json, '$.rootNodeId') = reasked.node_id
                                    )
                                )
                            )
                          )
                          OR (
                            asking_run.run_id IS NULL
                            AND EXISTS (
                              SELECT 1
                              FROM orchestration_v2_projection_runs later
                              WHERE later.thread_id = request.thread_id
                                AND later.status = 'completed'
                                AND julianday(COALESCE(json_extract(later.payload_json, '$.startedAt'), later.completed_at)) > julianday(origin.created_at)
                                AND json_extract(later.payload_json, '$.restartContinuationOfRunId') IS NULL
                                AND json_extract(later.payload_json, '$.usageLimitContinuationOfRunId') IS NULL
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-resume:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-fallback:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-reset:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-credits:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-billing:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-api:%'
                                AND COALESCE(json_extract(later.payload_json, '$.startMessageId'), '') NOT LIKE 'limit-return:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-resume:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-fallback:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-reset:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-credits:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-billing:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-api:%'
                                AND COALESCE(json_extract(later.payload_json, '$.userMessageId'), '') NOT LIKE 'limit-return:%'
                                AND json_extract(later.payload_json, '$.delegatedCompletion') IS NULL
                                AND NOT EXISTS (
                                  SELECT 1
                                  FROM orchestration_v2_projection_runtime_requests reasked
                                  LEFT JOIN orchestration_v2_projection_nodes reasked_node
                                    ON reasked_node.node_id = reasked.node_id
                                  WHERE reasked.thread_id = request.thread_id
                                    AND reasked.runtime_request_id <> request.runtime_request_id
                                    AND reasked.runtime_request_id NOT LIKE 'update-reopen%'
                                    AND REPLACE(REPLACE(reasked.runtime_request_id, 'update-reopen:', ''), 'update-reopen-approval:', '') = REPLACE(REPLACE(request.runtime_request_id, 'update-reopen:', ''), 'update-reopen-approval:', '')
                                    AND (
                                      reasked_node.run_id = later.run_id
                                      OR json_extract(later.payload_json, '$.rootNodeId') = reasked.node_id
                                    )
                                )
                            )
                          )
                        )
                    )
                  )
              )
              -- A provider-native subagent working without a run is busy too.
              AND NOT (
                json_extract(t.payload_json, '$.creationSource') IS 'provider'
                AND json_extract(t.payload_json, '$.lineage.relationshipToParent') IS 'subagent'
                AND ${hasLiveRunlessRoot}
                AND COALESCE((
                  SELECT n.status IN ('pending', 'running', 'waiting')
                  FROM orchestration_v2_projection_nodes n
                  WHERE n.thread_id = t.thread_id
                    AND n.kind = 'root_turn'
                    AND n.run_id IS NULL
                  ORDER BY n.started_at DESC, n.node_id DESC
                  LIMIT 1
                ), 0)
              )
            ORDER BY t.updated_at ASC, t.thread_id ASC
          `;
          if (rows.length === 0) return [];
          const threadIds = rows.map((row) => ThreadId.make(row.thread_id));
          const { providerThreadsByThreadId, pendingTurnItemsByThreadId } =
            yield* pendingBackgroundDataByThreadId({
              providerThreadRows: yield* selectShellProviderThreadRows(threadIds),
              pendingTurnItemRows: yield* selectShellPendingTurnItemRows(threadIds),
            });
          return yield* Effect.forEach(rows, (row) =>
            Effect.gen(function* () {
              const thread = yield* decodeThreadPayload(row.payload_json);
              const status = shellStatusFromStoredRunStatus(row.latest_run_status);
              const latestRunId = row.latest_run_id === null ? null : RunId.make(row.latest_run_id);
              return {
                ...thread,
                pinnedAt: thread.pinnedAt ?? null,

                autoSettleDisabledAt: thread.autoSettleDisabledAt ?? null,
                snoozedUntil: thread.snoozedUntil ?? null,
                snoozedAt: thread.snoozedAt ?? null,
                status,
                latestRunId,
                latestRunRequestedAt:
                  row.latest_run_requested_at === null
                    ? null
                    : DateTime.makeUnsafe(row.latest_run_requested_at),
                latestRunStartedAt:
                  row.latest_run_started_at === null
                    ? null
                    : DateTime.makeUnsafe(row.latest_run_started_at),
                latestRunCompletedAt:
                  row.latest_run_completed_at === null
                    ? null
                    : DateTime.makeUnsafe(row.latest_run_completed_at),
                latestUserMessageAt:
                  row.latest_user_message_at === null
                    ? null
                    : DateTime.makeUnsafe(row.latest_user_message_at),
                latestUserAuthoredMessageAt:
                  row.latest_user_authored_message_at === null
                    ? null
                    : DateTime.makeUnsafe(row.latest_user_authored_message_at),
                reportedBlocker: shellRowReportedBlocker(row, thread),
                activityRunStatus: null,
                activityRunStartedAt: null,
                pendingRuntimeRequest: null,
                pendingBackgroundTasks: derivePendingBackgroundWork({
                  latestRun:
                    latestRunId === null || status === "idle"
                      ? null
                      : { id: latestRunId, ordinal: 0, status },
                  providerThreads: providerThreadsByThreadId.get(thread.id) ?? [],
                  turnItems: pendingTurnItemsByThreadId.get(thread.id) ?? [],
                  activeProviderThreadId: thread.activeProviderThreadId,
                  hasActiveRun: false,
                  pullRequests: thread.pullRequests,
                }),
              } satisfies ProjectionSettlementCandidate;
            }),
          );
        }),
      ).pipe(Effect.mapError((cause) => new ProjectionStoreSetupError({ cause })));

    const getThreadsWithPullRequests: ProjectionStoreV2Shape["getThreadsWithPullRequests"] = (
      threadId,
      options,
    ) =>
      Effect.gen(function* () {
        const rows = yield* sql<PayloadRow>`
          SELECT payload_json
          FROM orchestration_v2_projection_threads
          WHERE deleted_at IS NULL${threadId === undefined ? sql`` : sql` AND thread_id = ${threadId}`}
            ${
              options?.includeArchived
                ? sql`AND CASE WHEN json_valid(payload_json)
                          THEN json_array_length(payload_json, '$.pullRequests') > 0
                          ELSE 0 END
                      ORDER BY archived_at IS NOT NULL,
                        updated_at ASC, thread_id ASC`
                : sql`AND json_array_length(payload_json, '$.pullRequests') > 0
                      AND archived_at IS NULL
                      ORDER BY updated_at ASC, thread_id ASC`
            }
        `;
        return yield* Effect.forEach(rows, (row) =>
          decodeThreadPayload(row.payload_json).pipe(
            Effect.map((thread): ProjectionThreadPullRequests => ({
              id: thread.id,
              projectId: thread.projectId,
              lineage: thread.lineage,
              settledOverride: thread.settledOverride,
              settledAt: thread.settledAt,
              pullRequests: thread.pullRequests ?? [],
            })),
          ),
        );
      }).pipe(Effect.mapError((cause) => new ProjectionStoreSetupError({ cause })));

    const shellThreadStateFromRow = (input: {
      readonly row: ShellThreadRow;
      readonly runOrdinalsByThreadId: ReadonlyMap<ThreadId, Map<RunId, number>>;
      readonly itemCountsByThreadId: ReadonlyMap<ThreadId, Map<RunId, number>>;
      readonly providerThreadsByThreadId: ReadonlyMap<
        ThreadId,
        ReadonlyArray<OrchestrationV2ThreadProjection["providerThreads"][number]>
      >;
      readonly pendingTurnItemsByThreadId: ReadonlyMap<
        ThreadId,
        ReadonlyArray<OrchestrationV2TurnItem>
      >;
    }) =>
      Effect.gen(function* () {
        const {
          row,
          runOrdinalsByThreadId,
          itemCountsByThreadId,
          providerThreadsByThreadId,
          pendingTurnItemsByThreadId,
        } = input;
        const thread = yield* decodeThreadPayload(row.payload_json);
        const pendingRuntimeRequest =
          row.pending_request_payload_json !== null
            ? yield* decodeRuntimeRequestPayload(row.pending_request_payload_json)
            : row.pending_secret_request_payload_json !== null
              ? secretRequestAsPendingInput(
                  yield* decodeTurnItemPayload(row.pending_secret_request_payload_json),
                )
              : null;
        let terminalFailureItem =
          row.terminal_failure_payload_json === null
            ? null
            : yield* decodeTurnItemPayload(row.terminal_failure_payload_json);
        let latestRunId = row.latest_run_id === null ? null : RunId.make(row.latest_run_id);
        let latestRunStatus = shellStatusFromStoredRunStatus(row.latest_run_status);
        let latestRunRequestedAt =
          row.latest_run_requested_at === null
            ? null
            : DateTime.makeUnsafe(row.latest_run_requested_at);
        let latestRunStartedAt =
          row.latest_run_started_at === null
            ? null
            : DateTime.makeUnsafe(row.latest_run_started_at);
        let latestRunCompletedAt =
          row.latest_run_completed_at === null
            ? null
            : DateTime.makeUnsafe(row.latest_run_completed_at);
        if (row.blocking_run_id !== null && row.blocking_failure_payload_json !== null) {
          const blockingFailure = yield* decodeTurnItemPayload(
            row.blocking_failure_payload_json,
          ).pipe(Effect.orElseSucceed(() => null));
          const blocksQueue =
            threadErrorSummary(
              blockingFailure?.type === "error" ? blockingFailure.failure : null,
              row.last_error,
            ).lastErrorClass === "usage_limit";
          if (blocksQueue && blockingFailure !== null) {
            terminalFailureItem = blockingFailure;
            latestRunId = RunId.make(row.blocking_run_id);
            latestRunStatus = "failed";
            latestRunRequestedAt =
              row.blocking_run_requested_at === null
                ? null
                : DateTime.makeUnsafe(row.blocking_run_requested_at);
            latestRunStartedAt =
              row.blocking_run_started_at === null
                ? null
                : DateTime.makeUnsafe(row.blocking_run_started_at);
            latestRunCompletedAt =
              row.blocking_run_completed_at === null
                ? null
                : DateTime.makeUnsafe(row.blocking_run_completed_at);
          }
        }
        const pendingBackgroundTasks = [
          ...derivePendingBackgroundWork({
            latestRun:
              latestRunId === null || latestRunStatus === "idle"
                ? null
                : {
                    id: latestRunId,
                    ordinal: 0,
                    status: latestRunStatus,
                  },
            providerThreads: providerThreadsByThreadId.get(thread.id) ?? [],
            turnItems: pendingTurnItemsByThreadId.get(thread.id) ?? [],
            activeProviderThreadId: thread.activeProviderThreadId,
            hasActiveRun: row.active_run_id !== null,
            pullRequests: thread.pullRequests,
          }),
        ];
        return {
          thread,
          latestRunId,
          latestRunStatus,
          latestRunRequestedAt,
          latestRunStartedAt,
          latestRunCompletedAt,
          activeRunId: row.active_run_id === null ? null : RunId.make(row.active_run_id),
          activeRunActivityAt:
            row.active_run_activity_at == null
              ? null
              : DateTime.makeUnsafe(row.active_run_activity_at),
          activeWork: deriveActiveRunWork<DateTime.Utc, OrchestrationV2TurnItem>({
            activeRunId: row.active_run_id,
            turnItems: pendingTurnItemsByThreadId.get(thread.id) ?? [],
            toMillis: DateTime.toEpochMillis,
          }),
          activityRunStartedAt:
            row.activity_run_started_at === null
              ? null
              : DateTime.makeUnsafe(row.activity_run_started_at),
          activityRunStatus:
            row.activity_run_status === "preparing" ||
            row.activity_run_status === "starting" ||
            row.activity_run_status === "running" ||
            row.activity_run_status === "waiting"
              ? row.activity_run_status
              : null,
          ...threadErrorSummary(
            terminalFailureItem?.type === "error" ? terminalFailureItem.failure : null,
            row.last_error,
            latestRunStatus,
          ),
          pendingRuntimeRequest,
          ...(() => {
            const source = parsePendingQuestionSource(row.pending_question_json);
            return {
              pendingQuestionPrompt: pendingRequestPrompt(pendingRuntimeRequest, source).prompt,
              pendingUnreadablePage: pendingRequestUnreadablePage(pendingRuntimeRequest, source)
                .unreadablePage,
            };
          })(),
          latestUserMessageAt:
            row.latest_user_message_at === null
              ? null
              : DateTime.makeUnsafe(row.latest_user_message_at),
          latestUserAuthoredMessageAt:
            row.latest_user_authored_message_at === null
              ? null
              : DateTime.makeUnsafe(row.latest_user_authored_message_at),
          hasActionableProposedPlan: row.has_actionable_proposed_plan === 1,
          planProgress: todoPlanProgressFromJson(row.latest_todo_plan_json),
          reportedBlocker: shellRowReportedBlocker(row, thread),
          nativeSubagentStatus: row.native_subagent_status,
          nativeSubagentCompletedAt:
            row.native_subagent_completed_at === null
              ? null
              : DateTime.makeUnsafe(row.native_subagent_completed_at),
          reportedWait: shellReportedWait({
            text: row.latest_assistant_text,
            reportedAt: row.latest_assistant_message_at,
            latestUserMessageAt: row.latest_user_message_at,
          }),
          pendingBackgroundTasks,
          providerInstanceHistory: providerInstanceHistoryForShell({
            threadId: thread.id,
            providerThreads: providerThreadsByThreadId.get(thread.id) ?? [],
          }),
          goal: activeProviderGoalForShell(
            providerThreadsByThreadId.get(thread.id) ?? [],
            thread.activeProviderThreadId,
          ),
          modelIdentity: threadModelIdentity({
            thread: thread.modelSelection,
            running:
              row.running_model_json === null
                ? null
                : yield* Schema.decodeUnknownEffect(Schema.fromJsonString(ModelSelectionSchema))(
                    row.running_model_json,
                  ),
            ...(row.fallback_pairing_json === null
              ? {}
              : yield* Schema.decodeUnknownEffect(
                  Schema.fromJsonString(
                    Schema.Struct({
                      original: ModelSelectionSchema,
                      source: Schema.optional(Schema.Literals(["launch", "preswitch"])),
                    }),
                  ),
                )(row.fallback_pairing_json).pipe(
                  Effect.map((pairing) => ({
                    fallbackFrom: pairing.original,
                    launched: pairing.source === "launch",
                    preswitched: pairing.source === "preswitch",
                  })),
                )),
          }),
          itemCount: row.item_count,
          runlessItemCount: row.runless_item_count,
          heldQueuedCount: Number(row.held_queued_count ?? 0),
          lostBackgroundWorkLabels:
            row.lost_background_work_json == null
              ? null
              : // A label that does not decode costs the hint, not the list.
                yield* decodeLostBackgroundWork(row.lost_background_work_json).pipe(
                  Effect.map((work) => work.map((entry) => entry.label)),
                  Effect.orElseSucceed(() => null),
                ),
          updatedAt: thread.updatedAt,
          runOrdinalById: runOrdinalsByThreadId.get(ThreadId.make(row.thread_id)) ?? new Map(),
          itemCountByRunId: itemCountsByThreadId.get(ThreadId.make(row.thread_id)) ?? new Map(),
        } satisfies ShellThreadState;
      });

    /**
     * Reads, inside the caller's read transaction, what the shells of
     * `targetThreadRows` need: the rows of their run-fork source chains (a
     * fork counts its source's history up to the run) and the run, item,
     * provider-thread and pending-item rows the shells are built from.
     */
    const readShellBundle = (targetThreadRows: ReadonlyArray<ShellThreadRow>) =>
      Effect.gen(function* () {
        const targetThreadIds = new Set(
          targetThreadRows.map((row) => ThreadId.make(row.thread_id)),
        );
        const rowsByThreadId = new Map(
          targetThreadRows.map((row) => [ThreadId.make(row.thread_id), row] as const),
        );
        const pendingSourceIds = targetThreadRows.flatMap((row) =>
          row.forked_from_run_source_thread_id === null
            ? []
            : [ThreadId.make(row.forked_from_run_source_thread_id)],
        );
        while (pendingSourceIds.length > 0) {
          const sourceId = pendingSourceIds.pop();
          if (sourceId === undefined || rowsByThreadId.has(sourceId)) continue;
          const source = (yield* selectShellThreadRows(sourceId))[0];
          if (source === undefined) continue;
          rowsByThreadId.set(sourceId, source);
          if (source.forked_from_run_source_thread_id !== null) {
            pendingSourceIds.push(ThreadId.make(source.forked_from_run_source_thread_id));
          }
        }
        const threadRows = [...rowsByThreadId.values()];
        const threadIds = [...rowsByThreadId.keys()];
        const forkSourceIds = shellForkSourceIds(threadRows);
        const readForThreadIds = <A>(
          read: (ids: ReadonlyArray<ThreadId>) => Effect.Effect<ReadonlyArray<A>, unknown>,
          ids: ReadonlyArray<ThreadId> = threadIds,
        ) => (ids.length === 0 ? Effect.succeed([] as ReadonlyArray<A>) : read(ids));
        const [runRows, itemCountRows, sequenceRows, providerThreadRows, pendingTurnItemRows] =
          yield* Effect.all([
            readForThreadIds(selectShellRunRows, forkSourceIds),
            readForThreadIds(selectShellRunItemCounts, forkSourceIds),
            sql<{ readonly snapshot_sequence: number | null }>`
            SELECT MAX(sequence) AS snapshot_sequence
            FROM orchestration_events
            WHERE application_event_version = 2
              AND aggregate_kind = 'thread'
          `,
            readForThreadIds(selectShellProviderThreadRows),
            readForThreadIds(selectShellPendingTurnItemRows),
          ]);
        return {
          targetThreadIds,
          threadRows,
          runRows,
          itemCountRows,
          sequenceRows,
          providerThreadRows,
          pendingTurnItemRows,
        };
      });

    /**
     * Builds the shells of a bundle's target threads, in row order, after the
     * transaction: the JSON and schema work for every thread no longer holds
     * the reader permit (or pins the WAL) while it runs. Also returns, for
     * each target whose item count reads another thread, the threads it read.
     */
    const decodeShellBundle = ({
      targetThreadIds,
      threadRows,
      runRows,
      itemCountRows,
      providerThreadRows,
      pendingTurnItemRows,
    }: Effect.Success<ReturnType<typeof readShellBundle>>) =>
      Effect.gen(function* () {
        const { runOrdinalsByThreadId, itemCountsByThreadId } = runMapsByThreadId({
          runRows,
          itemCountRows,
        });
        const { providerThreadsByThreadId, pendingTurnItemsByThreadId } =
          yield* pendingBackgroundDataByThreadId({ providerThreadRows, pendingTurnItemRows });
        const states = yield* Effect.forEach(threadRows, (row) =>
          shellThreadStateFromRow({
            row,
            runOrdinalsByThreadId,
            itemCountsByThreadId,
            providerThreadsByThreadId,
            pendingTurnItemsByThreadId,
          }),
        );
        const statesByThreadId = new Map(states.map((state) => [state.thread.id, state]));

        const shells = states
          .filter((state) => targetThreadIds.has(state.thread.id))
          .map((state) =>
            shellFromState({
              state,
              visibleItemCount: visibleItemCountForShell({
                threadId: state.thread.id,
                statesByThreadId,
              }),
            }),
          );
        const forkChains = new Map<ThreadId, ReadonlyArray<ThreadId>>();
        for (const threadId of targetThreadIds) {
          const chain = shellForkChain(threadId, statesByThreadId);
          if (chain.length > 0) forkChains.set(threadId, chain);
        }
        return { shells, forkChains };
      });

    const readShellSnapshotWithBasis = (
      options: ShellSnapshotCache.ShellSnapshotReadOptions,
      compactProjects?: ReadonlyArray<OrchestrationProjectShell>,
    ) =>
      withReadSnapshot(
        sql,
        Effect.gen(function* () {
          const targetThreadRows = yield* selectShellThreadRowPages(
            options?.location,
            options?.unsettledOnly ?? false,
            compactProjects,
          );
          return yield* readShellBundle(targetThreadRows);
        }),
      ).pipe(
        Effect.flatMap((bundle) =>
          Effect.map(decodeShellBundle(bundle), ({ shells, forkChains }) => ({
            snapshot: {
              schemaVersion: ORCHESTRATION_V2_PROJECTION_SCHEMA_VERSION,
              snapshotSequence: bundle.sequenceRows[0]?.snapshot_sequence ?? 0,
              threads: shells.filter((thread) => thread.archivedAt === null),
              archivedThreads: shells.filter((thread) => thread.archivedAt !== null),
            } satisfies OrchestrationV2ThreadShellSnapshot,
            forkChains,
          })),
        ),
        Effect.mapError(
          (cause) =>
            new ProjectionStoreReadError({
              threadId: ThreadId.make("thread:shell"),
              cause,
            }),
        ),
      );

    const readShellSnapshot = (
      options: ShellSnapshotCache.ShellSnapshotReadOptions,
      compactProjects?: ReadonlyArray<OrchestrationProjectShell>,
    ) =>
      readShellSnapshotWithBasis(options, compactProjects).pipe(
        Effect.map(({ snapshot }) => snapshot),
      );

    /**
     * What a sweep snapshot was built from, so the next sweep can bring it up
     * to date instead of reading every thread again (`refreshShellSnapshot`).
     * Keyed by the snapshot object: a snapshot nobody holds takes its basis
     * with it.
     */
    let shellRefreshDrifted = 0;
    const shellSnapshotBases = new WeakMap<
      OrchestrationV2ThreadShellSnapshot,
      {
        readonly forkChains: ReadonlyMap<ThreadId, ReadonlyArray<ThreadId>>;
        readonly verifyCursor: number;
        readonly verifiedAtMs: number;
      }
    >();

    const readSweepShellSnapshot = (options: ShellSnapshotCache.ShellSnapshotReadOptions) =>
      Effect.gen(function* () {
        const readAtMs = yield* Clock.currentTimeMillis;
        const { snapshot, forkChains } = yield* readShellSnapshotWithBasis(options);
        if (options.unsettledOnly !== true) {
          shellSnapshotBases.set(snapshot, { forkChains, verifyCursor: 0, verifiedAtMs: readAtMs });
        }
        return snapshot;
      });

    /**
     * The threads whose shells the thread events after `afterSequence` may
     * have changed, read in the caller's transaction. A projection write
     * comes from applying a stored event in the transaction that stores it
     * (EventSink), and these are the threads `apply` writes rows of for it:
     * the event's stream (`event.threadId`), the thread a row names in its
     * payload (`threadId`; the thread itself, `id`, for thread events; the
     * app thread a provider thread is set on), the child whose shell reads a
     * subagent row, and every thread bound to a provider session that
     * changed (a shell reads its last error through the binding).
     */
    const selectShellTouchedThreadIds = (afterSequence: number) =>
      Effect.gen(function* () {
        // One pass over the tail; a payload is parsed only for the types that
        // name a thread or session in it.
        const rows = yield* sql<{
          readonly stream_id: string;
          readonly named: string | null;
          readonly child: string | null;
          readonly session: string | null;
        }>`
          SELECT
            stream_id,
            CASE
              WHEN event_type LIKE 'thread.%' THEN json_extract(payload_json, '$.id')
              WHEN event_type = 'provider-thread.updated'
                THEN json_extract(payload_json, '$.appThreadId')
              WHEN event_type IN (
                'run.created', 'run.updated', 'node.updated', 'subagent.updated',
                'message.updated', 'plan.updated', 'turn-item.updated',
                'checkpoint-scope.created', 'checkpoint.captured', 'context-handoff.updated'
              ) THEN json_extract(payload_json, '$.threadId')
            END AS named,
            CASE
              WHEN event_type = 'subagent.updated' THEN json_extract(payload_json, '$.childThreadId')
            END AS child,
            CASE
              WHEN event_type IN ('provider-session.attached', 'provider-session.updated')
                THEN json_extract(payload_json, '$.id')
            END AS session
          FROM orchestration_events
          WHERE sequence > ${afterSequence}
            AND application_event_version = 2
            AND aggregate_kind = 'thread'
        `;
        const touched = new Set<ThreadId>();
        const sessions = new Set<string>();
        for (const row of rows) {
          touched.add(ThreadId.make(row.stream_id));
          if (row.named !== null) touched.add(ThreadId.make(row.named));
          if (row.child !== null) touched.add(ThreadId.make(row.child));
          if (row.session !== null) sessions.add(row.session);
        }
        if (sessions.size > 0) {
          const bound = yield* sql<{ readonly thread_id: string }>`
            SELECT thread_id
            FROM orchestration_v2_projection_provider_session_bindings
            WHERE provider_session_id IN (SELECT value FROM json_each(${encodeIdList([...sessions])}))
          `;
          for (const row of bound) touched.add(ThreadId.make(row.thread_id));
        }
        return touched;
      });

    /**
     * Brings a sweep snapshot up to date in one read transaction: the thread
     * list (membership and order) is read again, and only the shells of
     * threads that are new to it or that a thread event since the snapshot
     * may have changed (see `selectShellTouchedThreadIds`, plus forks whose
     * source chain holds such a thread) are built again. Every other shell
     * is reused as it was: nothing it is built from was written since.
     *
     * Gives up (null, so the caller reads in full) when this process applied
     * more projection writes since the snapshot than the event log holds
     * after it, which a projection write without a stored event (a rebuild,
     * a test that applies events directly) causes; when the tail is long;
     * or when most threads changed anyway.
     *
     * A rolling slice of the reused shells is read again each half minute and
     * compared, as a check of the rule above; a difference is logged and the
     * sweep reads every thread instead.
     */
    const refreshShellSnapshot: ShellSnapshotCache.ShellSnapshotRefresh<ProjectionStoreV2Error> = ({
      options,
      previous,
      writesSince,
    }) =>
      Effect.gen(function* () {
        const basis = shellSnapshotBases.get(previous);
        if (basis === undefined || options.unsettledOnly === true) return null;
        const nowMs = yield* Clock.currentTimeMillis;
        const previousById = new Map<ThreadId, OrchestrationV2ThreadShell>();
        for (const shell of previous.threads) previousById.set(shell.id, shell);
        for (const shell of previous.archivedThreads) previousById.set(shell.id, shell);
        const verifyDue = nowMs - basis.verifiedAtMs >= SHELL_REFRESH_VERIFY_INTERVAL_MS;

        const read = yield* withReadSnapshot(
          sql,
          Effect.gen(function* () {
            const tail = yield* sql<{ readonly count: number }>`
              SELECT COUNT(*) AS count
              FROM orchestration_events
              WHERE sequence > ${previous.snapshotSequence}
                AND application_event_version = 2
                AND aggregate_kind = 'thread'
            `;
            const tailCount = Number(tail[0]?.count ?? 0);
            if (tailCount < writesSince || tailCount > SHELL_REFRESH_MAX_TAIL_EVENTS) return null;
            const touched =
              tailCount === 0
                ? new Set<ThreadId>()
                : yield* selectShellTouchedThreadIds(previous.snapshotSequence);
            for (const [owner, movedAtMs] of movedRowOwners) {
              if (nowMs - movedAtMs >= SHELL_MOVED_ROW_OWNER_MS) movedRowOwners.delete(owner);
              else touched.add(owner);
            }
            const ordered = (yield* selectShellThreadIdsInOrder(options.location, false)).map(
              (id) => ThreadId.make(id),
            );
            const verified = new Set<ThreadId>();
            if (verifyDue && ordered.length > 0) {
              const start = basis.verifyCursor % ordered.length;
              for (let offset = 0; offset < SHELL_REFRESH_VERIFY_SLICE; offset += 1) {
                if (offset >= ordered.length) break;
                verified.add(ordered[(start + offset) % ordered.length]!);
              }
            }
            const changed = ordered.filter(
              (id) =>
                !previousById.has(id) ||
                touched.has(id) ||
                (basis.forkChains.get(id)?.some((source) => touched.has(source)) ?? false),
            );
            if (changed.length > Math.max(SHELL_THREAD_ROWS_PAGE_SIZE, ordered.length / 2)) {
              return null;
            }
            const changedIds = new Set(changed);
            const targets = ordered.filter((id) => changedIds.has(id) || verified.has(id));
            const targetRows: Array<ShellThreadRow> = [];
            for (let start = 0; start < targets.length; start += SHELL_THREAD_ROWS_PAGE_SIZE) {
              if (start > 0) yield* Effect.yieldNow;
              const page = yield* selectShellThreadRows(
                undefined,
                undefined,
                false,
                targets.slice(start, start + SHELL_THREAD_ROWS_PAGE_SIZE),
              );
              for (const row of page) targetRows.push(row);
            }
            return {
              ordered,
              verified,
              changedIds,
              bundle: yield* readShellBundle(targetRows),
            };
          }),
        ).pipe(
          Effect.mapError(
            (cause) =>
              new ProjectionStoreReadError({ threadId: ThreadId.make("thread:shell"), cause }),
          ),
        );
        if (read === null) return null;

        const { shells, forkChains: freshChains } = yield* decodeShellBundle(read.bundle).pipe(
          Effect.mapError(
            (cause) =>
              new ProjectionStoreReadError({ threadId: ThreadId.make("thread:shell"), cause }),
          ),
        );
        const fresh = new Map(shells.map((shell) => [shell.id, shell] as const));
        const drifted: Array<ThreadId> = [];
        for (const id of read.verified) {
          const before = previousById.get(id);
          const after = fresh.get(id);
          // Only reused shells check the rule; a changed one was due anyway.
          if (before === undefined || after === undefined || read.changedIds.has(id)) continue;
          if (!sameThreadShell(before, after)) drifted.push(id);
        }
        if (drifted.length > 0) {
          // A write this refresh cannot see reached the tables: trust none
          // of the reused shells, and read every thread again.
          shellRefreshDrifted += drifted.length;
          yield* Effect.logWarning("orchestration-v2.shell-snapshot.refresh-drift", {
            threadIds: drifted.slice(0, 10),
            count: drifted.length,
          });
          return null;
        }

        const all: Array<OrchestrationV2ThreadShell> = [];
        const forkChains = new Map<ThreadId, ReadonlyArray<ThreadId>>();
        for (const id of read.ordered) {
          const shell = fresh.get(id) ?? previousById.get(id);
          // The id list and the rows come from one transaction: a target is
          // always read, and every other id was in the previous snapshot.
          if (shell === undefined) return null;
          all.push(shell);
          const chain = fresh.has(id) ? freshChains.get(id) : basis.forkChains.get(id);
          if (chain !== undefined) forkChains.set(id, chain);
        }
        const snapshot: OrchestrationV2ThreadShellSnapshot = {
          schemaVersion: ORCHESTRATION_V2_PROJECTION_SCHEMA_VERSION,
          snapshotSequence: read.bundle.sequenceRows[0]?.snapshot_sequence ?? 0,
          threads: all.filter((thread) => thread.archivedAt === null),
          archivedThreads: all.filter((thread) => thread.archivedAt !== null),
        };
        shellSnapshotBases.set(snapshot, {
          forkChains,
          verifyCursor: verifyDue
            ? basis.verifyCursor + SHELL_REFRESH_VERIFY_SLICE
            : basis.verifyCursor,
          verifiedAtMs: verifyDue ? nowMs : basis.verifiedAtMs,
        });
        return snapshot;
      });

    // One statement outside a transaction: the plan cards poll this for up to
    // 100 threads, and a shell transaction per thread held the connection.
    const getThreadSummaries: NonNullable<ProjectionStoreV2Shape["getThreadSummaries"]> = (
      projectId,
      threadIds,
    ) =>
      threadIds.length === 0
        ? Effect.succeed([])
        : sql<{
            readonly thread_id: string;
            readonly title: string;
            readonly branch: string | null;
            readonly worktree_path: string | null;
          }>`
            SELECT
              thread_id,
              json_extract(payload_json, '$.title') AS title,
              json_extract(payload_json, '$.branch') AS branch,
              json_extract(payload_json, '$.worktreePath') AS worktree_path
            FROM orchestration_v2_projection_threads
            WHERE deleted_at IS NULL
              AND project_id = ${projectId}
              AND thread_id IN (SELECT value FROM json_each(${encodeIdList(threadIds)}))
          `.pipe(
            Effect.map((rows) =>
              rows.map((row) => ({
                id: ThreadId.make(row.thread_id),
                projectId,
                title: row.title,
                branch: row.branch,
                worktreePath: row.worktree_path,
              })),
            ),
            Effect.mapError(
              (cause) =>
                new ProjectionStoreReadError({
                  threadId: ThreadId.make("thread:summaries"),
                  cause,
                }),
            ),
          );

    // Per-thread shell for the live shell streams: reads only the target thread
    // plus its fork-source chain instead of materializing every thread. Returns
    // null when the thread is deleted or unknown.
    const getThreadShell: ProjectionStoreV2Shape["getThreadShell"] = (threadId) =>
      withReadSnapshot(
        sql,
        Effect.gen(function* () {
          const rowsByThreadId = new Map<ThreadId, ShellThreadRow>();
          const pending: Array<ThreadId> = [threadId];
          while (pending.length > 0) {
            const nextId = pending.pop();
            if (nextId === undefined || rowsByThreadId.has(nextId)) {
              continue;
            }
            const rows = yield* selectShellThreadRows(nextId);
            const row = rows[0];
            if (row === undefined) {
              continue;
            }
            rowsByThreadId.set(nextId, row);
            if (row.forked_from_run_source_thread_id !== null) {
              pending.push(ThreadId.make(row.forked_from_run_source_thread_id));
            }
          }
          if (!rowsByThreadId.has(threadId)) {
            return null;
          }

          const threadIds = [...rowsByThreadId.keys()];
          const forkSourceIds = shellForkSourceIds([...rowsByThreadId.values()]);
          const [runRows, itemCountRows, providerThreadRows, pendingTurnItemRows] =
            yield* Effect.all([
              forkSourceIds.length === 0
                ? Effect.succeed([] as ReadonlyArray<ShellRunRow>)
                : selectShellRunRows(forkSourceIds),
              forkSourceIds.length === 0
                ? Effect.succeed([] as ReadonlyArray<ShellRunItemCountRow>)
                : selectShellRunItemCounts(forkSourceIds),
              selectShellProviderThreadRows(threadIds),
              selectShellPendingTurnItemRows(threadIds),
            ]);
          return {
            rowsByThreadId,
            runRows,
            itemCountRows,
            providerThreadRows,
            pendingTurnItemRows,
          };
        }),
      ).pipe(
        // Decode after the transaction, as readShellSnapshot does.
        Effect.flatMap((read) =>
          read === null
            ? Effect.succeed(null)
            : Effect.gen(function* () {
                const {
                  rowsByThreadId,
                  runRows,
                  itemCountRows,
                  providerThreadRows,
                  pendingTurnItemRows,
                } = read;
                const { runOrdinalsByThreadId, itemCountsByThreadId } = runMapsByThreadId({
                  runRows,
                  itemCountRows,
                });
                const { providerThreadsByThreadId, pendingTurnItemsByThreadId } =
                  yield* pendingBackgroundDataByThreadId({
                    providerThreadRows,
                    pendingTurnItemRows,
                  });

                const states = yield* Effect.forEach([...rowsByThreadId.values()], (row) =>
                  shellThreadStateFromRow({
                    row,
                    runOrdinalsByThreadId,
                    itemCountsByThreadId,
                    providerThreadsByThreadId,
                    pendingTurnItemsByThreadId,
                  }),
                );
                const statesByThreadId = new Map(states.map((state) => [state.thread.id, state]));
                const state = statesByThreadId.get(threadId);
                if (state === undefined) {
                  return null;
                }
                return shellFromState({
                  state,
                  visibleItemCount: visibleItemCountForShell({ threadId, statesByThreadId }),
                });
              }),
        ),
        Effect.mapError((cause) => new ProjectionStoreReadError({ threadId, cause })),
      );

    return {
      // Counted after the write, so a snapshot read during it is not trusted as
      // current; the writer's `shellWritesCommitted` covers a read that starts
      // between this and the commit.
      apply: (event) => apply(event).pipe(Effect.ensuring(shellSnapshots.invalidate)),
      // Exact full reads also seed the sweep cache. Never publish a partial
      // inventory there, even if a sweep follows immediately.
      getShellSnapshot: (options) => {
        const projects = compactArchiveProjects(options);
        return projects === undefined
          ? shellSnapshots.get(options)
          : readShellSnapshot({ location: "archive" }, projects);
      },
      writeCount: shellSnapshots.writeCount,
      invalidateShellSnapshots: shellSnapshots.reset,
      shellWritesCommitted: shellSnapshots.committed,
      shellSnapshotReadCounts: Effect.map(shellSnapshots.readCounts, (counts) => ({
        ...counts,
        drifted: shellRefreshDrifted,
      })),
      getThreadShell,
      getThreadSummaries,
      getThread,
      getSettlementCandidates,
      getThreadsWithPullRequests,
      getThreadProjection,
      getTurnStartContext,
      getTurnStartHistory,
      getRuntimeRecoveryProjection,
      getRunningTurnContext,
      getThreadProviderContext,
      getRuntimeResponseContext,
      getCheckpointContext,
      getCheckpointCaptureContext,
      getRunMessage,
      canStartQueuedRun,
      countThreads: () =>
        sql<{ readonly count: number }>`
          SELECT COUNT(*) AS count FROM orchestration_v2_projection_threads WHERE deleted_at IS NULL
        `.pipe(
          Effect.map((rows) => Number(rows[0]?.count ?? 0)),
          Effect.mapError((cause) => new ProjectionStoreSetupError({ cause })),
        ),
      countActiveOrRunnableThreads,
      getHeldQueuedRuns,
      getPendingNativeUserInputs,
      hasUnpairedRunInterruptRequest,
      isNodeStored,
      getUnchangedTurnItemUpdatedAtMillis,
      getMessageCount,
      getNextTurnItemOrdinal,
      getTurnItem,
      getThreadRecords,
      getRuntimeRequest,
      getPlan,
      getProviderControlContext,
      getLimitRecoveryCandidates,
      getRecoveryThreadIds,
      getUnreadableThreadIds,
      getThreadSnapshot,
      getThreadSnapshotWindow,
      getTimelinePage,
      getThreadAttachmentIds,
    } satisfies ProjectionStoreV2Shape;
  }),
);

export const layerMemory: Layer.Layer<ProjectionStoreV2> = Layer.effect(
  ProjectionStoreV2,
  Effect.gen(function* () {
    const replayState = yield* Ref.make(makeProjectionReplayState());
    const sequence = yield* Ref.make(0);

    const service: ProjectionStoreV2Shape = {
      apply: (event) =>
        Effect.gen(function* () {
          const result = yield* Ref.modify(replayState, (existing) => {
            const next: ProjectionReplayState = {
              projections: new Map(existing.projections),
              providerSessionThreadIds: new Map(existing.providerSessionThreadIds),
            };
            if (!applyToProjectionReplayState(next, event)) {
              return [
                new ProjectionStoreThreadNotFoundError({ threadId: event.threadId }),
                existing,
              ] as const;
            }
            return [undefined, next] as const;
          });

          if (result) {
            return yield* result;
          }
          yield* Ref.update(sequence, (current) => current + 1);
        }),
      writeCount: Ref.get(sequence),
      getShellSnapshot: (options) =>
        Effect.gen(function* () {
          const existing = (yield* Ref.get(replayState)).projections;
          const projects = compactArchiveProjects(options);
          const selectedThreadIds =
            projects !== undefined
              ? selectArchivedThreads({
                  threads: [...existing.values()]
                    .map(({ thread }) => thread)
                    .filter((thread) => thread.deletedAt === null && thread.archivedAt !== null),
                  projects,
                  extraThreads: new Map(
                    [...existing].map(([id, projection]) => [id, projection.thread]),
                  ),
                }).archived.map((thread) => thread.id)
              : [...existing.entries()]
                  .filter(([, projection]) => {
                    if (
                      options?.unsettledOnly &&
                      (projection.thread.settledAt !== null ||
                        projection.thread.settledOverride === "settled")
                    ) {
                      return false;
                    }
                    if (options?.location === "active")
                      return projection.thread.archivedAt === null;
                    if (options?.location === "archive")
                      return projection.thread.archivedAt !== null;
                    return true;
                  })
                  .map(([threadId]) => threadId);
          const shells = yield* Effect.forEach(
            selectedThreadIds.toSorted((left, right) => String(left).localeCompare(String(right))),
            (threadId) =>
              service
                .getThreadProjection(threadId)
                .pipe(
                  Effect.map((projection) =>
                    threadShellFromProjection(
                      projection,
                      existing
                        .get(projection.thread.lineage.parentThreadId as ThreadId)
                        ?.subagents.find(
                          (agent) =>
                            agent.childThreadId === threadId && agent.origin === "provider_native",
                        ) ?? null,
                    ),
                  ),
                ),
          );
          const visible = shells.filter((thread) => thread.deletedAt === null);
          return {
            schemaVersion: ORCHESTRATION_V2_PROJECTION_SCHEMA_VERSION,
            snapshotSequence: yield* Ref.get(sequence),
            threads: visible.filter((thread) => thread.archivedAt === null),
            archivedThreads: visible.filter((thread) => thread.archivedAt !== null),
          };
        }),
      getThreadShell: (threadId) =>
        Effect.gen(function* () {
          const existing = (yield* Ref.get(replayState)).projections;
          if (!existing.has(threadId)) {
            return null;
          }
          const shell = yield* service
            .getThreadProjection(threadId)
            .pipe(
              Effect.map((projection) =>
                threadShellFromProjection(
                  projection,
                  existing
                    .get(projection.thread.lineage.parentThreadId as ThreadId)
                    ?.subagents.find(
                      (agent) =>
                        agent.childThreadId === threadId && agent.origin === "provider_native",
                    ) ?? null,
                ),
              ),
            );
          return shell.deletedAt === null ? shell : null;
        }),
      getThreadSummaries: (projectId, threadIds) =>
        Effect.gen(function* () {
          const projections = (yield* Ref.get(replayState)).projections;
          return threadIds.flatMap((threadId) => {
            const thread = projections.get(threadId)?.thread;
            return thread === undefined ||
              thread.deletedAt !== null ||
              thread.projectId !== projectId
              ? []
              : [
                  {
                    id: thread.id,
                    projectId: thread.projectId,
                    title: thread.title,
                    branch: thread.branch,
                    worktreePath: thread.worktreePath,
                  },
                ];
          });
        }),
      getThread: (threadId) =>
        Effect.gen(function* () {
          const projection = (yield* Ref.get(replayState)).projections.get(threadId);
          if (projection === undefined) {
            return yield* new ProjectionStoreThreadNotFoundError({ threadId });
          }
          return projection.thread;
        }),
      getSettlementCandidates: (threadId, options) =>
        Effect.gen(function* () {
          const projections = (yield* Ref.get(replayState)).projections;
          return [...projections.values()]
            .filter(
              ({ thread, runs, runtimeRequests }) =>
                (threadId === undefined || thread.id === threadId) &&
                (!options?.receiptsOnly || thread.lifecycleReceipt != null) &&
                thread.deletedAt === null &&
                thread.archivedAt === null &&
                thread.settledOverride === null &&
                thread.pinnedAt == null &&
                thread.autoSettleDisabledAt == null &&
                !runs.some(isActivityRunForShell) &&
                !runtimeRequests.some((request) => request.status === "pending"),
            )
            .map((projection) => {
              const shell = threadShellFromProjection(projection);
              return {
                ...shell,
                lifecycleReceipt: projection.thread.lifecycleReceipt,
                latestUserAuthoredMessageAt: shell.latestUserAuthoredMessageAt ?? null,
              };
            })
            .toSorted(
              (left, right) =>
                DateTime.toEpochMillis(left.updatedAt) - DateTime.toEpochMillis(right.updatedAt) ||
                left.id.localeCompare(right.id),
            );
        }),
      countThreads: () =>
        Ref.get(replayState).pipe(
          Effect.map(({ projections }) => {
            let count = 0;
            for (const { thread } of projections.values()) {
              if (thread.deletedAt === null) count++;
            }
            return count;
          }),
        ),
      getThreadsWithPullRequests: (threadId, options) =>
        Ref.get(replayState).pipe(
          Effect.map((state) =>
            [...state.projections.values()]
              .map(({ thread }) => thread)
              .filter(
                (thread) =>
                  (threadId === undefined || thread.id === threadId) &&
                  thread.deletedAt === null &&
                  (options?.includeArchived || thread.archivedAt === null) &&
                  (thread.pullRequests ?? []).length > 0,
              )
              .toSorted((left, right) => {
                // In-memory snapshots list each group by ID.
                const order = options?.includeArchived
                  ? Number(left.archivedAt !== null) - Number(right.archivedAt !== null)
                  : DateTime.toEpochMillis(left.updatedAt) -
                    DateTime.toEpochMillis(right.updatedAt);
                return order || left.id.localeCompare(right.id);
              })
              .map((thread): ProjectionThreadPullRequests => ({
                id: thread.id,
                projectId: thread.projectId,
                lineage: thread.lineage,
                settledOverride: thread.settledOverride,
                settledAt: thread.settledAt,
                pullRequests: thread.pullRequests ?? [],
              })),
          ),
        ),
      getLimitRecoveryCandidates: (options) =>
        Ref.get(replayState).pipe(
          Effect.map((state) =>
            [...state.projections.values()]
              .filter(
                ({ thread }) =>
                  thread.deletedAt === null &&
                  thread.archivedAt === null &&
                  thread.settledOverride !== "settled",
              )
              .flatMap((projection) => {
                const thread = threadShellFromProjection(projection);
                return thread.status === "failed" &&
                  thread.lastErrorClass === "usage_limit" &&
                  !isBlockingRuntimeRequest(projection, thread.latestRunId)
                  ? [withPendingRequestDetail(thread, projection)]
                  : [];
              })
              .filter((thread) => {
                const resetMs = Date.parse(thread.usageLimitResetAt!);
                const nowMs = DateTime.toEpochMillis(options.now);
                if (
                  thread.limitRecovery?.runId !== thread.latestRunId ||
                  thread.limitRecovery.resetAt !== thread.usageLimitResetAt
                ) {
                  return options.autoResume || (options.snooze && resetMs > nowMs);
                }
                return (
                  (thread.limitRecovery.autoResume ||
                    thread.limitRecovery.checkNow === true ||
                    // Auto-continue off: watched for a new subscription only.
                    Date.parse(thread.limitRecovery.resetAt ?? "") > nowMs) &&
                  (thread.snoozedUntil == null ||
                    DateTime.toEpochMillis(thread.snoozedUntil) <= nowMs ||
                    (thread.limitRecovery.snooze === true &&
                      DateTime.toEpochMillis(thread.snoozedUntil) === resetMs))
                );
              })
              .toSorted((left, right) => left.id.localeCompare(right.id)),
          ),
        ),
      getRecoveryThreadIds: (kind) =>
        Effect.gen(function* () {
          const projections = (yield* Ref.get(replayState)).projections;
          return [...projections.values()]
            .filter((projection) => needsRecovery(projection, kind))
            .toSorted(
              (left, right) =>
                DateTime.toEpochMillis(left.thread.updatedAt) -
                  DateTime.toEpochMillis(right.thread.updatedAt) ||
                left.thread.id.localeCompare(right.thread.id),
            )
            .map((projection) => projection.thread.id);
        }),
      getUnreadableThreadIds: () => Effect.succeed([]),
      getPendingNativeUserInputs: (threadId, providerTurnId) =>
        Effect.gen(function* () {
          const projection = (yield* Ref.get(replayState)).projections.get(threadId);
          if (projection === undefined) return { runtimeRequests: [], nodes: [], turnItems: [] };
          const runtimeRequests = projection.runtimeRequests.filter(
            (request) =>
              request.providerTurnId === providerTurnId &&
              request.status === "pending" &&
              isDismissedAtTurnEnd(request),
          );
          const requestIds = new Set(runtimeRequests.map((request) => request.id));
          const nodeIds = new Set(runtimeRequests.map((request) => request.nodeId));
          return {
            runtimeRequests,
            nodes: projection.nodes.filter((node) => nodeIds.has(node.id)),
            turnItems: projection.turnItems.filter((item) =>
              isDismissedTurnEndCard(item, requestIds),
            ),
          };
        }),
      getPlan: (threadId, planId) =>
        Effect.gen(function* () {
          const projection = (yield* Ref.get(replayState)).projections.get(threadId);
          if (projection === undefined)
            return yield* new ProjectionStoreThreadNotFoundError({ threadId });
          return projection.plans.find((plan) => plan.id === planId);
        }),
      hasUnpairedRunInterruptRequest: (threadId, requestId, resultId) =>
        Effect.gen(function* () {
          const projection = (yield* Ref.get(replayState)).projections.get(threadId);
          return (
            projection !== undefined &&
            projection.turnItems.some((item) => item.id === requestId) &&
            !projection.turnItems.some((item) => item.id === resultId)
          );
        }),
      isNodeStored: (node) =>
        Effect.gen(function* () {
          const stored = (yield* Ref.get(replayState)).projections
            .get(node.threadId)
            ?.nodes.find((candidate) => candidate.id === node.id);
          if (stored === undefined) return false;
          return (yield* encodeNodePayload(stored)) === (yield* encodeNodePayload(node));
        }).pipe(
          Effect.mapError(
            (cause) => new ProjectionStoreReadError({ threadId: node.threadId, cause }),
          ),
        ),
      getUnchangedTurnItemUpdatedAtMillis: (item) =>
        Effect.gen(function* () {
          const stored = (yield* Ref.get(replayState)).projections
            .get(item.threadId)
            ?.turnItems.find((candidate) => candidate.id === item.id);
          if (stored === undefined) return null;
          return storedUpdatedAtIfOnlyTimeChanged(
            yield* encodeTurnItemPayload(stored),
            yield* encodeTurnItemPayload({ ...item, ordinal: stored.ordinal }),
          );
        }).pipe(
          Effect.mapError(
            (cause) => new ProjectionStoreReadError({ threadId: item.threadId, cause }),
          ),
        ),
      getMessageCount: (threadId) =>
        Ref.get(replayState).pipe(
          Effect.map((state) => state.projections.get(threadId)?.messages.length ?? 0),
        ),
      getNextTurnItemOrdinal: (threadId) =>
        Ref.get(replayState).pipe(
          Effect.map(
            (state) =>
              (state.projections
                .get(threadId)
                ?.turnItems.reduce((max, item) => Math.max(max, item.ordinal), 0) ?? 0) + 1,
          ),
        ),
      getTurnItem: ({ threadId, itemId }) =>
        Ref.get(replayState).pipe(
          Effect.map(
            (state) =>
              state.projections.get(threadId)?.turnItems.find((item) => item.id === itemId) ?? null,
          ),
        ),
      getThreadAttachmentIds: (threadId) =>
        service.getThreadProjection(threadId).pipe(
          Effect.map((projection) => [
            ...new Set([
              ...projection.messages.flatMap((message) =>
                message.attachments.map((attachment) => attachment.id),
              ),
              ...threadHtmlRenderAttachmentIds(
                threadId,
                projection.turnItems.flatMap((item) =>
                  item.type === "dynamic_tool" ? [item] : [],
                ),
              ),
            ]),
          ]),
        ),
      getThreadRecords: (threadId, fields, filter) =>
        Effect.gen(function* () {
          const projection = (yield* Ref.get(replayState)).projections.get(threadId);
          if (projection === undefined)
            return yield* new ProjectionStoreThreadNotFoundError({ threadId });
          const selected = {
            ...projection,
            providerThreads:
              filter?.providerThreadId === undefined
                ? projection.providerThreads
                : projection.providerThreads.filter((row) => row.id === filter.providerThreadId),
            providerTurns:
              filter?.providerTurnAttemptId === undefined
                ? projection.providerTurns
                : projection.providerTurns.filter(
                    (row) => row.runAttemptId === filter.providerTurnAttemptId,
                  ),
            messages: projection.messages.filter(
              (row) =>
                (filter?.messageRunIds === undefined ||
                  (row.runId !== null && filter.messageRunIds.includes(row.runId))) &&
                (filter?.messageIds === undefined || filter.messageIds.includes(row.id)) &&
                (filter?.messageRoles === undefined || filter.messageRoles.includes(row.role)),
            ),
            runs:
              filter?.runIds === undefined
                ? projection.runs
                : projection.runs.filter((row) => filter.runIds!.includes(row.id)),
            turnItems: projection.turnItems.filter(
              (row) =>
                (filter?.turnItemRunIds === undefined ||
                  filter.turnItemRunIds.includes(row.runId)) &&
                (filter?.turnItemTypes === undefined || filter.turnItemTypes.includes(row.type)) &&
                (filter?.turnItemStatuses === undefined ||
                  filter.turnItemStatuses.includes(row.status)) &&
                (filter?.turnItemRunId === undefined || filter.turnItemRunId === row.runId),
            ),
          };
          return Object.fromEntries([
            ["thread", projection.thread],
            ...fields.map((field) => [field, selected[field]]),
          ]) as ProjectionRecords<(typeof fields)[number]>;
        }),
      getRuntimeRequest: (threadId, requestId) =>
        Effect.gen(function* () {
          const projection = (yield* Ref.get(replayState)).projections.get(threadId);
          if (projection === undefined)
            return yield* new ProjectionStoreThreadNotFoundError({ threadId });
          return projection.runtimeRequests.find((request) => request.id === requestId);
        }),
      getProviderControlContext: (threadId, target) =>
        Effect.gen(function* () {
          const projection = (yield* Ref.get(replayState)).projections.get(threadId);
          if (projection === undefined)
            return yield* new ProjectionStoreThreadNotFoundError({ threadId });
          const providerTurn = projection.providerTurns.find(
            (turn) => turn.id === target.providerTurnId,
          );
          return {
            providerThread: projection.providerThreads.find(
              (thread) => thread.id === target.providerThreadId,
            ),
            providerTurn,
            attempt:
              target.attemptId === undefined
                ? undefined
                : projection.attempts.find((attempt) => attempt.id === target.attemptId),
            message:
              target.messageId === undefined
                ? undefined
                : projection.messages.find((message) => message.id === target.messageId),
            run:
              target.messageId === undefined || providerTurn === undefined
                ? undefined
                : projection.runs.find((run) => run.activeAttemptId === providerTurn.runAttemptId),
          };
        }),
      getRunningTurnContext: (threadId) =>
        Effect.gen(function* () {
          const projection = (yield* Ref.get(replayState)).projections.get(threadId);
          if (projection === undefined)
            return yield* new ProjectionStoreThreadNotFoundError({ threadId });
          const run = projection.runs.find((run) => run.status === "running");
          return {
            run,
            providerThread: projection.providerThreads.find(
              (thread) => thread.id === run?.providerThreadId,
            ),
            providerTurn: projection.providerTurns.find(
              (turn) =>
                turn.providerThreadId === run?.providerThreadId &&
                turn.runAttemptId === run?.activeAttemptId &&
                turn.nodeId === run?.rootNodeId &&
                turn.status === "running",
            ),
          };
        }),
      getThreadProviderContext: (threadId, targetInstanceId) =>
        Effect.gen(function* () {
          const projection = (yield* Ref.get(replayState)).projections.get(threadId);
          if (projection === undefined)
            return yield* new ProjectionStoreThreadNotFoundError({ threadId });
          const target = projection.providerThreads
            .filter(
              (thread) =>
                thread.appThreadId === threadId &&
                thread.ownerNodeId === null &&
                thread.providerInstanceId === targetInstanceId,
            )
            .toSorted(
              (a, b) =>
                DateTime.toEpochMillis(b.updatedAt) - DateTime.toEpochMillis(a.updatedAt) ||
                a.id.localeCompare(b.id),
            )[0];
          return {
            thread: projection.thread,
            providerSessions: projection.providerSessions,
            providerThreads:
              targetInstanceId === undefined
                ? []
                : projection.providerThreads.filter(
                    (thread) =>
                      thread.id === projection.thread.activeProviderThreadId ||
                      thread.id === target?.id,
                  ),
          };
        }),
      getRuntimeResponseContext: (threadId, requestId) =>
        Effect.gen(function* () {
          const projection = (yield* Ref.get(replayState)).projections.get(threadId);
          if (projection === undefined)
            return yield* new ProjectionStoreThreadNotFoundError({ threadId });
          const request = projection.runtimeRequests.find((request) => request.id === requestId);
          return {
            request,
            node: projection.nodes.find((node) => node.id === request?.nodeId),
            item: projection.turnItems.find(
              (item) =>
                item.nodeId === request?.nodeId &&
                (item.type === "approval_request" || item.type === "user_input_request") &&
                item.requestId === requestId,
            ),
            session: projection.providerSessions.find(
              (session) =>
                request?.responseCapability.type === "live" &&
                session.id === request.responseCapability.providerSessionId,
            ),
          };
        }),
      getCheckpointContext: (threadId) =>
        Effect.gen(function* () {
          const projection = (yield* Ref.get(replayState)).projections.get(threadId);
          if (projection === undefined) {
            return yield* new ProjectionStoreThreadNotFoundError({ threadId });
          }
          return {
            runs: projection.runs.map(({ id, ordinal, status }) => ({ id, ordinal, status })),
            checkpointScopes: projection.checkpointScopes.map(({ id, runId, kind, cwd }) => ({
              id,
              runId,
              kind,
              cwd,
            })),
            checkpoints: projection.checkpoints.map(
              ({ scopeId, runId, appRunOrdinal, status, ref, ordinalWithinScope, cwd, files }) => ({
                scopeId,
                runId,
                appRunOrdinal,
                status,
                ref,
                ordinalWithinScope,
                ...(cwd === undefined ? {} : { cwd }),
                files: files.map(({ path }) => ({ path })),
              }),
            ),
          };
        }),
      getCheckpointCaptureContext: (threadId, target) =>
        Effect.gen(function* () {
          const projection = (yield* Ref.get(replayState)).projections.get(threadId);
          if (projection === undefined)
            return yield* new ProjectionStoreThreadNotFoundError({ threadId });
          const run = projection.runs.find((candidate) => candidate.id === target.runId);
          return {
            run,
            rootNode: projection.nodes.find((candidate) => candidate.id === run?.rootNodeId),
            scope: projection.checkpointScopes.find((candidate) => candidate.id === target.scopeId),
            providerThread: projection.providerThreads.find(
              (candidate) => candidate.id === run?.providerThreadId,
            ),
            readyCheckpointOrdinals: projection.checkpoints
              .filter(
                (candidate) => candidate.scopeId === target.scopeId && candidate.status === "ready",
              )
              .map((candidate) => candidate.ordinalWithinScope),
          };
        }),
      getRunMessage: (threadId, runId) =>
        Effect.gen(function* () {
          const projection = (yield* Ref.get(replayState)).projections.get(threadId);
          if (projection === undefined)
            return yield* new ProjectionStoreThreadNotFoundError({ threadId });
          const run = projection.runs.find((candidate) => candidate.id === runId);
          return projection.messages.find((message) => message.id === run?.userMessageId);
        }),
      getHeldQueuedRuns: (threadId) =>
        Effect.gen(function* () {
          const projection = (yield* Ref.get(replayState)).projections.get(threadId);
          if (projection === undefined)
            return yield* new ProjectionStoreThreadNotFoundError({ threadId });
          return projection.runs
            .filter((run) => run.status === "queued" && run.queueHeld === true)
            .toSorted((left, right) => left.ordinal - right.ordinal);
        }),
      canStartQueuedRun: (threadId) =>
        Effect.gen(function* () {
          const projection = (yield* Ref.get(replayState)).projections.get(threadId);
          if (projection === undefined)
            return yield* new ProjectionStoreThreadNotFoundError({ threadId });
          return (
            projection.thread.archivedAt === null &&
            projection.thread.deletedAt === null &&
            projection.runs.some((run) => run.status === "queued") &&
            !projection.runs.some(
              (run) =>
                run.status === "preparing" ||
                run.status === "starting" ||
                run.status === "running" ||
                run.status === "waiting" ||
                (run.status === "queued" && run.queueHeld === true),
            )
          );
        }),
      countActiveOrRunnableThreads: () =>
        Effect.map(Ref.get(replayState), (state) => {
          let count = 0;
          for (const projection of state.projections.values()) {
            if (projection.thread.deletedAt !== null) continue;
            const hasActiveRun = projection.runs.some(
              (run) =>
                run.status === "preparing" || run.status === "starting" || run.status === "running",
            );
            const subagentActivity = runlessSubagentActivity(projection);
            const hasLiveRunlessSubagent =
              subagentActivity !== null &&
              (subagentActivity.status === "starting" || subagentActivity.status === "running");
            const hasRunnableQueued =
              projection.thread.archivedAt === null &&
              projection.runs.some((run) => run.status === "queued") &&
              !projection.runs.some(
                (run) =>
                  run.status === "preparing" ||
                  run.status === "starting" ||
                  run.status === "running" ||
                  run.status === "waiting" ||
                  (run.status === "queued" && run.queueHeld === true),
              );
            if (hasActiveRun || hasLiveRunlessSubagent || hasRunnableQueued) {
              count += 1;
            }
          }
          return count;
        }),
      getThreadProjection: (threadId) =>
        Effect.gen(function* () {
          const existing = (yield* Ref.get(replayState)).projections;
          const readProjection = (
            targetThreadId: ThreadId,
            seenThreadIds: ReadonlySet<ThreadId>,
          ): OrchestrationV2ThreadProjection | null => {
            const projection = existing.get(targetThreadId);
            if (!projection) {
              return null;
            }
            const forkedFrom = projection.thread.forkedFrom;
            if (forkedFrom?.type !== "run" || seenThreadIds.has(forkedFrom.threadId)) {
              return withLocalVisibleTurnItems(projection);
            }
            const sourceProjection = readProjection(
              forkedFrom.threadId,
              new Set([...seenThreadIds, targetThreadId]),
            );
            return {
              ...projection,
              visibleTurnItems: buildVisibleTurnItems({
                projection,
                sourceProjection,
              }),
            };
          };
          const projection = readProjection(threadId, new Set());
          if (!projection) {
            return yield* new ProjectionStoreThreadNotFoundError({ threadId });
          }
          return projection;
        }),
      getTurnStartContext: (threadId, runId) =>
        service.getThreadProjection(threadId).pipe(
          Effect.map((projection) => ({
            ...projection,
            hasConversation: projection.messages.some(
              (message) =>
                message.role === "user" &&
                (message.text.trim().toLowerCase() !== "/compact" ||
                  message.attachments.length > 0),
            ),
            turnItems: projection.turnItems.filter((item) => item.runId === runId),
          })),
        ),
      getTurnStartHistory: (threadId, runIds) =>
        service
          .getThreadProjection(threadId)
          .pipe(
            Effect.map((projection) =>
              projection.turnItems.filter(
                (item) =>
                  [
                    "user_message",
                    "assistant_message",
                    "command_execution",
                    "error",
                    "run_interrupt_result",
                    "file_change",
                    "proposed_plan",
                    "todo_list",
                    "thread_created",
                    "subagent",
                    "dynamic_tool",
                    "user_input_request",
                  ].includes(item.type) &&
                  (runIds === undefined || (item.runId !== null && runIds.includes(item.runId))),
              ),
            ),
          ),
      getRuntimeRecoveryProjection: (threadId) => service.getThreadProjection(threadId),
      getThreadSnapshot: (threadId) =>
        service.getThreadProjection(threadId).pipe(
          Effect.flatMap((projection) =>
            projection.thread.deletedAt !== null
              ? Effect.fail(new ProjectionStoreThreadNotFoundError({ threadId }))
              : Effect.succeed(projection),
          ),
          Effect.flatMap((projection) =>
            Ref.get(sequence).pipe(
              Effect.map((snapshotSequence) => ({
                schemaVersion: ORCHESTRATION_V2_PROJECTION_SCHEMA_VERSION,
                snapshotSequence,
                projection,
              })),
            ),
          ),
        ),
      getTimelinePage: (threadId, options) =>
        service.getThreadProjection(threadId).pipe(
          Effect.map((projection) => {
            const matching = projection.visibleTurnItems.filter((row) =>
              options.itemId === undefined
                ? row.position > (options.afterPosition ?? -1) &&
                  (options.view === "activity" ||
                    ["user_message", "assistant_message", "proposed_plan"].includes(row.item.type))
                : row.sourceItemId === options.itemId,
            );
            const { page, hasMore, hasEarlier } = selectTimelinePage(matching, options);
            return {
              items: page,
              totalItems: projection.visibleTurnItems.length,
              hasMore,
              ...(options.beforePosition === undefined ? {} : { hasEarlier }),
            };
          }),
        ),
      getThreadSnapshotWindow: (threadId, options) =>
        service.getThreadSnapshot(threadId).pipe(
          Effect.map((snapshot) => {
            const anchorIndex =
              options.anchorItemId === undefined
                ? snapshot.projection.visibleTurnItems.length
                : snapshot.projection.visibleTurnItems.findIndex(
                    (row) => row.sourceItemId === options.anchorItemId,
                  ) + 1;
            const candidates = snapshot.projection.visibleTurnItems.slice(0, anchorIndex);
            const turnAnchors =
              options.userTurnLimit === undefined
                ? []
                : candidates.flatMap((row, index) =>
                    isThreadHistoryTurnStart(row.item) ? [index] : [],
                  );
            const rawStart = turnAnchors.at(-(THREAD_HISTORY_MAX_RAW_TURNS + 2)) ?? 0;
            const anchors = turnAnchors.filter(
              (index) => index >= rawStart && isThreadHistoryUserTurn(candidates[index]!.item),
            );
            const anchorLimit = (options.userTurnLimit ?? 0) + 2;
            const start =
              anchors.length > 0
                ? anchors.length < anchorLimit
                  ? rawStart
                  : anchors.at(-anchorLimit)!
                : Math.max(0, anchorIndex - options.rowLimit);
            // Mirrors the SQL window: whole turns for older clients; with
            // bounded long turns, whole turns while the newest user turn fits
            // the turn row budget, otherwise the row limit.
            const boundLongTurns = options.boundLongTurns === true;
            const latestTurnRows = anchors.length > 0 ? anchorIndex - anchors.at(-1)! : 0;
            const rowLimit =
              !boundLongTurns && anchors.length > 0
                ? candidates.length
                : options.rowLimit > 0 &&
                    latestTurnRows > 0 &&
                    latestTurnRows <= THREAD_HISTORY_PAGE_POLICY.maxTurnItems
                  ? THREAD_HISTORY_TURN_SNAPSHOT_ROW_LIMIT
                  : options.rowLimit;
            const sliceStart = Math.max(start, anchorIndex - Math.max(0, rowLimit));
            const visibleTurnItems = candidates.slice(sliceStart);
            const latestUserTurnStart =
              boundLongTurns &&
              options.anchorItemId === undefined &&
              options.userTurnLimit !== undefined &&
              !visibleTurnItems.some((row) => isThreadHistoryUserTurn(row.item))
                ? (snapshot.projection.visibleTurnItems.findLast(
                    (row) => row.sourceThreadId === threadId && isThreadHistoryUserTurn(row.item),
                  ) ?? null)
                : undefined;
            return {
              ...snapshot,
              projection: { ...snapshot.projection, visibleTurnItems },
              olderRowsUnloaded: sliceStart > 0,
              ...(latestUserTurnStart === undefined ? {} : { latestUserTurnStart }),
            };
          }),
        ),
    };

    return service;
  }),
);
