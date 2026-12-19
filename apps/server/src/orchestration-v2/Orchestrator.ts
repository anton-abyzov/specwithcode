import { reopensClosedCard, userInputRuntimeRequest } from "./userInputRuntimeRequest.ts";
import * as ClaudeForms from "./ClaudeFormResponses.ts";
import * as CardAnswerGate from "./CardAnswerGate.ts";
import * as FullAccessCommit from "./FullAccessCommit.ts";
import { withCreationRaise, withRuntimeModeSet } from "./FullAccessRaise.ts";
import { pendingAtFullAccessRaise } from "./FullAccessRaisePending.ts";
import { systemAnswerProvenance } from "../auth/answerProvenance.ts";
import * as InactiveThreadArchiveGuard from "./InactiveThreadArchiveGuard.ts";
import {
  hasCurrentLifecycleAcceptance,
  LifecycleEvidenceActivation,
  lifecycleAcceptanceDecision,
  settledNoteFromScope,
} from "./ThreadLifecycleAcceptance.ts";
import {
  currentLifecycleRequest,
  lifecycleGoalUpdateError,
  pendingLifecycleGoalObligations,
} from "@specweave-studio/shared/threadLifecycleEvidence";
import {
  deferredResolutionBlocked,
  DeferredResolutionActivation,
  invalidatesDeferredResolution,
} from "./DeferredThreadResolution.ts";
import { runtimeModeSessionsToDetach } from "./RuntimeModeSessions.ts";
import { makeAdvisorFallback } from "./AdvisorFallback.ts";
import { isAdvisorGatewayFailure } from "./AdvisorGateway.ts";
import {
  LIMIT_FALLBACK_MESSAGE_PREFIX,
  PROVIDER_FALLBACK_MESSAGE_PREFIX,
  fallbackMove,
} from "./providerOpenFailure.ts";
import { delegatedCompletionWakeText } from "./DelegatedCompletionText.ts";
import * as ProjectAdmission from "../project/ProjectAdmission.ts";
import { guardProjectCreation } from "../project/ProjectCommandAdmission.ts";
import { limitLiftedResumeText } from "./limitLifted.ts";
import {
  accountChangeOf,
  earlyRoomOf,
  signInOf,
  applyLimitObservation,
  derivedLimitResumeAt,
  hasFreshLimitPermission,
  limitRecoveryChain,
  limitResumeDisarm,
  personStopHoldsRun,
  STOPPED_THREAD_REFUSAL,
  recoverySnoozeBlocks,
  threadWithLimitRecovery,
} from "./usageLimitRecovery.ts";
import {
  isBlockingRuntimeRequest,
  openMessageQuestionIds,
  openQuestionReminder,
} from "./blockingRuntimeRequest.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import { answersWithoutAttachmentPaths } from "../provider/userInputAttachments.ts";
import {
  questionAnswerLabels,
  questionAnswerMessageId,
  questionAnswerMessageText,
  type QuestionAnswerReply,
} from "./questionAnswerText.ts";
import {
  canAutomaticallyResolve,
  makeAutomaticResolutionGuard,
} from "./ThreadAutomaticResolutionGuard.ts";
import { runTerminalRunReactor } from "./TerminalRunReactor.ts";
import {
  isContinuableProviderFailure,
  latestExecutedRun,
  latestRootProviderFailure,
  runRanAfter,
  usageLimitBlockedRun,
} from "@specweave-studio/shared/orchestrationV2ThreadError";
import { threadPullRequestsOf } from "@specweave-studio/shared/threadPullRequests";
import {
  normalizeThreadPullRequestKey,
  visibleThreadPullRequests,
  threadPullRequestKeysEqual,
  legacyThreadPullRequestKey,
} from "@specweave-studio/shared/threadPullRequests";
import {
  ORCHESTRATION_V2_WORKSPACE_PREPARATION_FAILURE_CODE,
  readBlockedPageQuestion,
  manualCreditBindingMatches,
  manualCreditDispatchAllowed,
  type ChatAttachment,
  CommandId,
  isProviderNativeSubagentThread,
  MessageId,
  type ModelSelection,
  OrchestrationV2Command,
  type OrchestrationV2InternalCommand,
  type OrchestrationV2ServerCommand,
  type OrchestrationV2Actor,
  type ProjectId,
  type ThreadPullRequestLink,
  type ThreadPullRequestWatch,
  type OrchestrationV2AppThread,
  type OrchestrationV2ContextHandoff,
  type OrchestrationV2ContextSourcePoint,
  type OrchestrationV2ContextTransfer,
  type OrchestrationV2ContextTransferResolution,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2DelegatedCompletionCohort,
  type OrchestrationV2DelegatedCompletionDelivery,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ExecutionNode,
  type OrchestrationV2RuntimeRequest,
  type OrchestrationV2ProviderThread,
  type OrchestrationV2ProviderTurn,
  type OrchestrationV2Run,
  type OrchestrationV2RunAttempt,
  type OrchestrationV2ThreadShell,
  type OrchestrationV2ThreadShellSnapshot,
  type OrchestrationV2StoredEvent,
  type OrchestrationV2Subagent,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2TurnItem,
  latestProviderTurnForAttempt,
  hasRunlessHistory,
  orchestrationV2RunWorkStartedAt,
  orchestrationV2SteeredStartMessageId,
  ProviderInstanceId,
  ProviderInteractionMode,
  type ProviderSessionId,
  RunId,
  RuntimeMode,
  type TeamRulesCarried,
  type OrchestrationV2ThreadOrigin,
  TeamRulesRefusal,
  ThreadExecutionRecord,
  ThreadLinkedPullRequest,
  ThreadId,
  type LifecycleReceipt,
  type TurnItemId,
} from "@specweave-studio/contracts";
import { isReviewThread } from "@specweave-studio/shared/adversarialReview";
import { modelSelectionsEqual } from "@specweave-studio/shared/model";
import {
  teamRulesCarriedRefusal,
  workerPickerCeiling,
  teamRulesClampToCarried,
  teamRulesClampMode,
  teamRulesHoldRefusal,
  teamRulesInstanceDriver,
  teamRulesModeRefusal,
  teamRulesSelectionRefusal,
  type TeamRulesState,
} from "@specweave-studio/shared/teamRules";
import { resolveProjectSettings } from "@specweave-studio/shared/projectSettings";
import { apiCreditDetourResumeRefused } from "./providerOpenFailure.ts";
import { PRESWITCH_TURN_STARTED, preswitchMoveRefusal } from "./limitPreswitchGuard.ts";
import {
  commitDeadline,
  continuesUnofferedStartOnlyRun,
  deadlineRefusal,
  START_AUTHORITY_ENDED,
  START_ONLY_NOT_CONTINUED,
  START_ONLY_WOULD_QUEUE,
  startOnlyRunFields,
  withoutStartOnly,
} from "./startOnlyDispatch.ts";
import {
  LIMIT_PRESWITCH_COMMAND_PREFIX,
  launchFallbackAfterMove,
  limitPreswitchAfterMove,
  sameRunModel,
} from "@specweave-studio/shared/threadModelIdentity";
import {
  derivePendingBackgroundWork,
  pendingBackgroundTurnItems,
} from "@specweave-studio/shared/orchestrationV2PendingBackgroundWork";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Cause from "effect/Cause";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import * as ProjectStore from "./ProjectStore.ts";
import {
  isCheckpointRestoreIsolated,
  SHARED_WORKSPACE_RESTORE_MESSAGE,
} from "./CheckpointRestoreSafety.ts";
import { CheckpointServiceV2 } from "./CheckpointService.ts";
import { CommandPolicyV2, resolveMessageDispatchIntent } from "./CommandPolicy.ts";
import { CommandReceiptStoreV2 } from "./CommandReceiptStore.ts";
import { executedHistory, historyAfter, historyRange } from "./handoffRunHistory.ts";
import { ContextHandoffServiceV2 } from "./ContextHandoffService.ts";
import {
  CONTEXT_COMPACT_MESSAGE_PREFIX,
  CONTEXT_RETRY_MESSAGE_PREFIX,
} from "./contextRecoveryIds.ts";
import { notificationTurnItem } from "./Notification.ts";
import {
  continuationFailedBeforePrompt,
  continuationStartRetryDelayMs,
  isRestartNoteSource,
} from "./RestartBackgroundNote.ts";
import { isUndeliveredMailboxSteer } from "./NotificationMailbox.ts";
import { EventSinkV2 } from "./EventSink.ts";
import * as EffectOutbox from "./EffectOutbox.ts";
import type { OrchestrationEffectRequestV2, PendingOrchestrationEffectV2 } from "./EffectOutbox.ts";
import { IdAllocatorV2 } from "./IdAllocator.ts";
import * as ThreadCommandExecutor from "./ThreadCommandExecutor.ts";
import { DispatchModeLimit, exceededDispatchModeLimit } from "./DispatchModeLimit.ts";
import { currentTeamRules, teamRulesForThread } from "../teamRules/TeamRules.ts";
import {
  applyToProjection,
  emptyProjection,
  threadShellFromProjection,
  ProjectionStoreV2,
  ProjectionStoreThreadNotFoundError,
  type ProjectionRecordField,
  type ProjectionTimelinePage,
  type ProjectionTimelinePageOptions,
  type ProjectionRecordFilter,
  type ProjectionRecords,
  type ProjectionCheckpointContext,
} from "./ProjectionStore.ts";
import type { ProviderAdapterV2Shape } from "./ProviderAdapter.ts";
import { ProviderAdapterRegistryV2 } from "./ProviderAdapterRegistry.ts";
import { ProviderContinuationRequests } from "./ProviderContinuationRequests.ts";
import { acceptsPromptSuggestion } from "./PromptSuggestions.ts";
import { makeProviderFailure, shouldHoldQueueAfterFailure } from "./ProviderFailure.ts";
import * as RunExecutionService from "./RunExecutionService.ts";
import { ProviderSessionManagerV2 } from "./ProviderSessionManager.ts";
import { ProviderSwitchServiceV2 } from "./ProviderSwitchService.ts";
import { isAutomaticCompletionRun, queuedRunsInDeliveryOrder } from "./QueuedRunOrder.ts";
import { isLimitWayBack, isServerSelectionMove } from "./limitFallbackReturn.ts";
import {
  inheritedRunsLeftOnPreviousSelection,
  isNativeMaintenanceCommand,
  isServerContinuation,
  queuedRunStartSelection,
  wakesLeftOnAnotherInstance,
} from "./QueueFollowsThread.ts";
import {
  failedRunBreakerRefusal,
  isBreakerGuardedQueuedMessage,
  isBreakerGuardedRun,
} from "./RunFailureBreaker.ts";
import {
  cancelledForUpdate,
  holdForPerson,
  holdForRestart,
  isRestartDelivery,
  personHoldsQueue,
  releaseHold,
} from "./RestartQueueHold.ts";

export { isNativeMaintenanceCommand };
import { RuntimePolicyV2 } from "./RuntimePolicy.ts";
import {
  makeSubagentChildThread,
  subagentResultForRun,
  delegatedTaskProgress,
  subagentThreadTitle,
} from "./SubagentProjection.ts";
import {
  forkableSourceRunStatusError,
  isForkableSourceRunStatus,
  ThreadForkServiceV2,
} from "./ThreadForkService.ts";
import { planThreadDeletion } from "./ThreadDeletion.ts";
import * as HandoffTurnGate from "../handoff/HandoffTurnGate.ts";
import * as CoordinatorWakeGate from "../project/CoordinatorWakeGate.ts";
import { ThreadIncrementProgressService } from "../project/ThreadIncrementProgressService.ts";
import * as ServiceUpdateHold from "../serviceUpdate/ServiceUpdateHold.ts";
import { cardsClosedByStop } from "./stopClosesCards.ts";
import { isPersonStopRequest } from "./systemInterruptReasons.ts";
import * as SteersInFlight from "./SteersInFlight.ts";
import {
  lostWorkNoteEvents,
  settleNativeSubagents,
  settleRunlessRootTurns,
  stopIntent,
  stopSettlement,
} from "./SubagentSettlement.ts";
import {
  incrementReadyForClosurePass,
  mergedWatchDisposition,
  nonPrClosureMessagePrefixFor,
  nonPrClosureThreadEligible,
  nonPrClosureWakeAlreadySent,
  nonPrClosureWakePrompt,
} from "./pullRequestClosure.ts";
import { defersPullRequestWatchToParent } from "./pullRequestWatchPolicy.ts";

export class OrchestratorDispatchError extends Schema.TaggedError<OrchestratorDispatchError>()(
  "OrchestratorDispatchError",
  {
    commandId: CommandId,
    commandType: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `Failed to dispatch orchestration command ${this.commandType} (${this.commandId}).`;
  }
}

/** A start-only refusal (`startOnlyDispatch.ts`). */
const startRefusal = (
  command: { readonly commandId: CommandId; readonly type: string },
  cause: string,
) =>
  new OrchestratorDispatchError({ commandId: command.commandId, commandType: command.type, cause });

export class OrchestratorCommandRejectedError extends Schema.TaggedError<OrchestratorCommandRejectedError>()(
  "OrchestratorCommandRejectedError",
  { commandId: CommandId, commandType: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {
  override get message(): string {
    return `Orchestration command ${this.commandType} (${this.commandId}) was rejected before commit.`;
  }
}

const isProjectionThreadNotFound = Schema.is(ProjectionStoreThreadNotFoundError);

export class OrchestratorProjectionError extends Schema.TaggedError<OrchestratorProjectionError>()(
  "OrchestratorProjectionError",
  {
    threadId: ThreadId,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `Failed to load orchestration projection for thread ${this.threadId}.`;
  }
}

export class OrchestratorDomainEventStreamError extends Schema.TaggedError<OrchestratorDomainEventStreamError>()(
  "OrchestratorDomainEventStreamError",
  {
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return "Failed while streaming orchestration domain events.";
  }
}

export class OrchestratorProviderAdapterError extends Schema.TaggedError<OrchestratorProviderAdapterError>()(
  "OrchestratorProviderAdapterError",
  {
    commandId: CommandId,
    providerInstanceId: ProviderInstanceId,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `Provider adapter failed while dispatching orchestration command ${this.commandId}.`;
  }
}

export class OrchestratorSubagentThreadReadOnlyError extends Schema.TaggedError<OrchestratorSubagentThreadReadOnlyError>()(
  "OrchestratorSubagentThreadReadOnlyError",
  { commandId: CommandId, threadId: ThreadId },
) {
  override get message(): string {
    return "This subagent is run by its provider and cannot take messages. Message the parent thread instead.";
  }
}

/** The command's thread runs above the modes its sender may touch (see `DispatchModeLimit`). */
export class OrchestratorThreadAboveModeLimitError extends Schema.TaggedError<OrchestratorThreadAboveModeLimitError>()(
  "OrchestratorThreadAboveModeLimitError",
  {
    commandId: CommandId,
    threadId: ThreadId,
    mode: Schema.Literals(["runtime", "interaction"]),
    runtimeMode: RuntimeMode,
    interactionMode: ProviderInteractionMode,
  },
) {
  override get message(): string {
    return `Thread ${this.threadId} now runs in ${this.runtimeMode}/${this.interactionMode} mode, above what this caller may change.`;
  }
}

/** Team rules refuse the command; the message names who set them. */
export class OrchestratorTeamRulesRefusedError extends Schema.TaggedError<OrchestratorTeamRulesRefusedError>()(
  "OrchestratorTeamRulesRefusedError",
  {
    commandId: CommandId,
    threadId: ThreadId,
    refusal: TeamRulesRefusal,
  },
) {
  override get message(): string {
    return this.refusal.message;
  }
}

export class OrchestratorCommandPreviouslyRejectedError extends Schema.TaggedError<OrchestratorCommandPreviouslyRejectedError>()(
  "OrchestratorCommandPreviouslyRejectedError",
  {
    commandId: CommandId,
    commandType: Schema.String,
    detail: Schema.String,
  },
) {
  override get message(): string {
    return `Command ${this.commandId} was previously rejected: ${this.detail}`;
  }
}

export class OrchestratorCommandIdConflictError extends Schema.TaggedError<OrchestratorCommandIdConflictError>()(
  "OrchestratorCommandIdConflictError",
  {
    commandId: CommandId,
    commandType: Schema.String,
    receiptThreadId: ThreadId,
    commandThreadId: ThreadId,
  },
) {
  override get message(): string {
    return `Command ${this.commandId} was already handled for thread ${this.receiptThreadId} and cannot be replayed for ${this.commandThreadId}.`;
  }
}

/**
 * A command receipt only proves that this exact command already ran for the
 * thread it was recorded against. Replaying it for a command aimed at another
 * thread would report success for work that never happened there, so the
 * dispatcher rejects the reuse instead (mirrors v1's command-id conflict).
 */
export function canReplayCommandReceipt(
  receiptThreadId: ThreadId,
  commandThreadId: ThreadId,
): boolean {
  return receiptThreadId === commandThreadId;
}

export const OrchestratorV2Error = Schema.Union([
  OrchestratorDispatchError,
  OrchestratorCommandRejectedError,
  OrchestratorProjectionError,
  OrchestratorDomainEventStreamError,
  OrchestratorProviderAdapterError,
  OrchestratorCommandPreviouslyRejectedError,
  OrchestratorCommandIdConflictError,
  OrchestratorSubagentThreadReadOnlyError,
  OrchestratorThreadAboveModeLimitError,
  OrchestratorTeamRulesRefusedError,
]);
export type OrchestratorV2Error = typeof OrchestratorV2Error.Type;

export interface OrchestratorV2DispatchResult {
  readonly sequence: number;
  readonly storedEvents: ReadonlyArray<OrchestrationV2StoredEvent>;
}

export interface OrchestratorV2Shape {
  readonly resumeQueuedRuns: Effect.Effect<number, OrchestratorV2Error>;
  /** Startup pass that settles delegated-task results and deliveries runs left behind. */
  readonly recoverDelegatedTasks: Effect.Effect<void>;
  /** Settles a delegated child whose restart continuation of `sourceRunId` declined or failed. */
  readonly recoverDelegatedTask: (threadId: ThreadId, sourceRunId: RunId) => Effect.Effect<void>;
  /**
   * Whether a delegated child's apparent result is not final yet: a restart
   * continuation is pending, a move into its worktree waits for its
   * continuation, or the child is working again.
   */
  readonly delegatedTaskResultPending: (
    childThreadId: ThreadId,
  ) => Effect.Effect<boolean, OrchestratorProjectionError>;
  readonly dispatch: (
    command: OrchestrationV2ServerCommand,
  ) => Effect.Effect<OrchestratorV2DispatchResult, OrchestratorV2Error>;
  readonly getTimelinePage: (
    threadId: ThreadId,
    options: ProjectionTimelinePageOptions,
  ) => Effect.Effect<ProjectionTimelinePage, OrchestratorProjectionError>;
  readonly getMessageCount: (threadId: ThreadId) => Effect.Effect<number, OrchestratorV2Error>;
  readonly getTurnItem: (input: {
    readonly threadId: ThreadId;
    readonly itemId: TurnItemId;
  }) => Effect.Effect<OrchestrationV2TurnItem | null, OrchestratorV2Error>;
  readonly getThreadRecords: <K extends ProjectionRecordField>(
    threadId: ThreadId,
    fields: ReadonlyArray<K>,
    filter?: ProjectionRecordFilter,
  ) => Effect.Effect<ProjectionRecords<K>, OrchestratorV2Error>;
  readonly getThreadProjection: (
    threadId: ThreadId,
  ) => Effect.Effect<OrchestrationV2ThreadProjection, OrchestratorV2Error>;
  readonly getCheckpointContext: (
    threadId: ThreadId,
  ) => Effect.Effect<ProjectionCheckpointContext, OrchestratorV2Error>;
  readonly getThreadSnapshot: (threadId: ThreadId) => Effect.Effect<
    {
      readonly schemaVersion: number;
      readonly snapshotSequence: number;
      readonly projection: OrchestrationV2ThreadProjection;
    },
    OrchestratorV2Error
  >;
  readonly getThreadSnapshotWindow: (
    threadId: ThreadId,
    options: Parameters<ProjectionStoreV2["Service"]["getThreadSnapshotWindow"]>[1],
  ) => Effect.Effect<
    Effect.Success<ReturnType<ProjectionStoreV2["Service"]["getThreadSnapshotWindow"]>>,
    OrchestratorV2Error
  >;
  readonly withProjectPermissionUpdate: <A, E, R>(
    effect: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E, R>;
  readonly getShellSnapshot: (
    options?: Parameters<ProjectionStoreV2["Service"]["getShellSnapshot"]>[0],
  ) => Effect.Effect<OrchestrationV2ThreadShellSnapshot, OrchestratorV2Error>;
  readonly countActiveOrRunnableThreads?: () => Effect.Effect<number, OrchestratorV2Error>;
  readonly getThreadShell: (
    threadId: ThreadId,
  ) => Effect.Effect<OrchestrationV2ThreadShell | null, OrchestratorV2Error>;
  readonly getThreadEventSequence: (
    threadId: ThreadId,
  ) => Effect.Effect<number, OrchestratorV2Error>;
  readonly streamStoredEvents: Stream.Stream<OrchestrationV2StoredEvent, OrchestratorV2Error>;
  readonly streamStoredEventsFrom: (input?: {
    readonly threadId?: ThreadId;
    readonly afterSequence?: number;
    /** Keep only this type, before the bounded buffer retains anything. */
    readonly eventType?: OrchestrationV2DomainEvent["type"];
  }) => Stream.Stream<OrchestrationV2StoredEvent, OrchestratorV2Error>;
  readonly streamDomainEvents: Stream.Stream<OrchestrationV2DomainEvent, OrchestratorV2Error>;
}

export class OrchestratorV2 extends Context.Service<OrchestratorV2, OrchestratorV2Shape>()(
  "specweave-studio/orchestration-v2/Orchestrator/OrchestratorV2",
) {}

function nextRunOrdinal(projection: Pick<OrchestrationV2ThreadProjection, "runs">): number {
  return projection.runs.length + 1;
}

/**
 * A wake (background notification, delegated task result, restart
 * continuation) carries on the work of the run that started last, so it keeps
 * that work's start. Stamp it when the wake run starts, not when it queues:
 * a queued prompt ahead of it has no start yet, and delegated results jump
 * the queue. Other runs start new work.
 */
function wakeWorkStartedAt(
  runs: ReadonlyArray<OrchestrationV2Run>,
  trigger: {
    readonly notification?: unknown;
    readonly delegatedCompletion?: unknown;
    readonly restartContinuationOfRunId?: RunId | undefined;
  },
): Pick<OrchestrationV2Run, "workStartedAt"> {
  if (
    trigger.notification === undefined &&
    trigger.delegatedCompletion === undefined &&
    trigger.restartContinuationOfRunId === undefined
  ) {
    return {};
  }
  const previous = runs
    .flatMap((run) => (run.startedAt === null ? [] : [{ run, startedAt: run.startedAt }]))
    .toSorted(
      (left, right) =>
        DateTime.Order(right.startedAt, left.startedAt) || right.run.ordinal - left.run.ordinal,
    )[0]?.run;
  return previous === undefined ? {} : { workStartedAt: orchestrationV2RunWorkStartedAt(previous) };
}

/**
 * A wake, delivered result or scheduled run the server sends, not a person.
 * A scheduled run keeps the createdBy of whoever made the task, often "user",
 * yet nobody is sending it now, so it counts whatever its createdBy.
 */
function isAutomaticDelivery(command: {
  readonly notification?: unknown;
  readonly delegatedCompletion?: unknown;
  readonly scheduledTaskId?: unknown;
  readonly createdBy: string;
}): boolean {
  return (
    command.scheduledTaskId !== undefined ||
    (command.createdBy !== "user" &&
      (command.notification !== undefined || command.delegatedCompletion !== undefined))
  );
}

// Drain, Resume and Resolve must agree on a queue held implicitly by a
// provider refusal. The pending turn may belong to a different account.
function queueBlockedByLimit(
  projection: Pick<
    OrchestrationV2ThreadProjection,
    "thread" | "runs" | "turnItems" | "providerSessions"
  >,
) {
  const sessionError =
    projection.providerSessions
      .filter((session) => session.providerInstanceId === projection.thread.providerInstanceId)
      .toSorted(
        (left, right) =>
          DateTime.toEpochMillis(right.updatedAt) - DateTime.toEpochMillis(left.updatedAt),
      )[0]?.lastError ?? null;
  return usageLimitBlockedRun(projection.runs, projection.turnItems, sessionError) !== null;
}

/**
 * Whether the thread's last run stopped on a usage limit that has not reset
 * yet, or reported no reset. Past a reported reset a new turn may run.
 */
function limitStopStillHolds(projection: OrchestrationV2ThreadProjection, nowMs: number): boolean {
  const run = usageLimitBlockedRun(projection.runs, projection.turnItems, null);
  if (run === null) return false;
  const resetMs = Date.parse(latestRootProviderFailure(run, projection.turnItems)?.resetAt ?? "");
  return !Number.isFinite(resetMs) || resetMs > nowMs;
}

// A context-window suffix changes the variant, not the selected model.
// Re-selecting the exact same fallback is a deliberate choice to keep it.
const variantOnly = (from: ModelSelection, to: ModelSelection) =>
  from.model !== to.model && sameRunModel(from, to);

/**
 * The `launchFallbackFrom` and `limitPreswitchFrom` a selection move writes,
 * each present only when the thread stands in for a model, so other thread
 * payloads stay as they were. `commandId` names a model-selection command,
 * which a usage pre-switch is.
 */
function launchFallbackFields(
  thread: Pick<
    OrchestrationV2AppThread,
    "launchFallbackFrom" | "limitPreswitchFrom" | "modelSelection"
  >,
  to: ModelSelection,
  byServer: boolean,
  commandId?: string,
): Pick<OrchestrationV2AppThread, "launchFallbackFrom" | "limitPreswitchFrom"> {
  // Only explicit selection commands pass an id. Choosing the current fallback
  // is still a pick; routine sends carry no id and retain their origin.
  const preswitch =
    commandId !== undefined &&
    !byServer &&
    thread.limitPreswitchFrom != null &&
    !variantOnly(thread.modelSelection, to)
      ? null
      : limitPreswitchAfterMove(
          thread.limitPreswitchFrom,
          thread.modelSelection,
          to,
          byServer,
          commandId,
        );
  return {
    ...(thread.launchFallbackFrom == null
      ? {}
      : {
          launchFallbackFrom:
            commandId !== undefined &&
            !byServer &&
            thread.modelSelection.instanceId === to.instanceId &&
            thread.modelSelection.model === to.model
              ? null
              : launchFallbackAfterMove(
                  thread.launchFallbackFrom,
                  thread.modelSelection,
                  to,
                  byServer,
                ),
        }),
    ...(preswitch == null && thread.limitPreswitchFrom == null
      ? {}
      : {
          limitPreswitchFrom:
            preswitch == null
              ? null
              : { ...preswitch, commandId: CommandId.make(preswitch.commandId) },
        }),
  };
}

/** Usage-limit recovery's own resume of a stopped run (`limit-resume:`). */
function isLimitRecoveryResume(command: {
  readonly commandId: string;
  readonly creationSource?: string | undefined;
}): boolean {
  return command.creationSource === "server" && command.commandId.startsWith("limit-resume:");
}

/** How often a queue a resume hold refused is looked at again, and how many times at most. */
const RESUME_QUEUE_RETRY_MS = 2_000;
const RESUME_QUEUE_RETRIES = 12;

/**
 * Provider fallback's continuations of a limit stop on the same provider:
 * after a redeemed reset, on Codex credits or on billing
 * (`sameProviderContinuation` in ProviderFallbackWorker). API credits
 * (`limit-api:`) is a server continuation already.
 */
const SAME_PROVIDER_CONTINUATION_PREFIXES = [
  "limit-reset:",
  "limit-credits:",
  "limit-billing:",
] as const;

/**
 * The server's own continuation of a stopped thread, other than usage-limit
 * recovery's resume (which its gates check): every provider fallback, on the
 * same provider or another one (`limit-fallback:`, `provider-fallback:`,
 * `limit-api:`), the way back (`limit-return:`) and the ready-provider retry.
 */
function isFallbackContinuation(
  command: Extract<OrchestrationV2Command, { readonly type: "message.dispatch" }>,
): boolean {
  return (
    command.creationSource === "server" &&
    !isLimitRecoveryResume(command) &&
    !isNativeMaintenanceCommand(command) &&
    (isServerContinuation(command) ||
      SAME_PROVIDER_CONTINUATION_PREFIXES.some((prefix) => command.commandId.startsWith(prefix)))
  );
}

const RESOLUTION_HOLD_REASON =
  "Resolve kept this queue on hold. Continue the thread or resume its queue before running more work.";

function hasResolutionHold(runs: ReadonlyArray<OrchestrationV2Run>): boolean {
  return runs.some((run) => run.status === "queued" && run.queueHeldForResolution === true);
}

// The server also carries real replies from a person. Only recovery and
// scheduled work are refused. A notification can arrive without releasing the hold.
function resolutionBlocksDelivery(
  command: Extract<OrchestrationV2Command, { readonly type: "message.dispatch" }>,
): boolean {
  return (
    command.scheduledTaskId !== undefined ||
    command.usageLimitContinuationOfRunId !== undefined ||
    command.limitBlockedReportRunId !== undefined ||
    isRestartDelivery(command) ||
    isServerContinuation(command) ||
    isFallbackContinuation(command) ||
    (command.creationSource === "server" &&
      (command.manualContinuationOfRunId !== undefined ||
        command.messageId.startsWith(CONTEXT_COMPACT_MESSAGE_PREFIX) ||
        command.messageId.startsWith(CONTEXT_RETRY_MESSAGE_PREFIX) ||
        command.commandId.startsWith("server:idle-compact:") ||
        command.commandId.startsWith("command:lost-work-wake:")))
  );
}

/**
 * Whether usage-limit recovery may still resume `runId`, read under the thread
 * lock. The stop must still be the thread's usage-limit stop, armed for an
 * automatic resume by the arm `armedBy` accepts, on the provider it stopped
 * on, past its reset (or its derived wait, for a stop with no usable reset),
 * neither settled nor snoozed, and with nothing waiting on a person. A
 * request answered by a message or left by an earlier run does not wait on
 * one (see `isBlockingRuntimeRequest`).
 */
function limitRecoveryResumeAllowed(
  projection: OrchestrationV2ThreadProjection,
  runId: RunId,
  armedBy: (requestId: CommandId | undefined) => boolean,
  nowMs: number,
  commandId?: string,
): boolean {
  const run = usageLimitBlockedRun(projection.runs, projection.turnItems, null);
  const failure = latestRootProviderFailure(run, projection.turnItems);
  const recovery = projection.thread.limitRecovery;
  const shell = threadShellFromProjection(projection);
  // A resume the worker sent because the instance moved to another account
  // with room (see accountChangeShowsRoom) needs no wait for the old reset.
  const changedMs = commandId === undefined ? null : accountChangeOf(commandId);
  // One the worker sent because a read of the same subscription showed the
  // limit cleared before its reset (see earlyRoomShowsRoom) is keyed on the
  // stop it was read for, and only before that reset.
  const roomStopMs = commandId === undefined ? null : earlyRoomOf(commandId);
  // One the worker sent because the stopped instance was signed in again
  // (see signInWatch.ts) skips only a derived wait: a stop that names no
  // usable reset, or one back in the window an earlier resume used.
  const signedInMs = commandId === undefined ? null : signInOf(commandId);
  // Pending requests are judged on the full records instead.
  const derivedAt = derivedLimitResumeAt({ ...shell, pendingRuntimeRequest: null });
  const permitted =
    hasFreshLimitPermission(shell, nowMs) ||
    (changedMs !== null &&
      run?.completedAt != null &&
      changedMs > DateTime.toEpochMillis(run.completedAt) &&
      changedMs <= nowMs) ||
    (roomStopMs !== null &&
      run?.completedAt != null &&
      roomStopMs === DateTime.toEpochMillis(run.completedAt) &&
      recovery?.availability === undefined &&
      limitRecoveryChain(recovery?.requestId).attempt === 0 &&
      Date.parse(recovery?.resetAt ?? "") > nowMs) ||
    (signedInMs !== null &&
      run?.completedAt != null &&
      signedInMs > DateTime.toEpochMillis(run.completedAt) &&
      signedInMs <= nowMs &&
      derivedAt !== null &&
      recovery?.availability === undefined &&
      // A reset the stop reported and that is still ahead is the provider's
      // own answer: no sign-in to the same account moves it.
      !(Date.parse(recovery?.resetAt ?? "") > nowMs));
  // A stop with no usable reset, or one back after an automatic resume in the
  // same window, resumes once its derived wait is over, the way the recovery
  // worker decides (it sends only after a fresh read shows room).
  return !(
    run == null ||
    run.id !== runId ||
    failure?.class !== "usage_limit" ||
    shell.lastErrorClass !== "usage_limit" ||
    !recovery?.autoResume ||
    !armedBy(recovery.requestId) ||
    recovery.runId !== run.id ||
    recovery.resetAt !== (failure.resetAt ?? null) ||
    (!permitted &&
      (derivedAt === null
        ? !recovery.resetAt || Date.parse(recovery.resetAt) > nowMs
        : derivedAt > nowMs)) ||
    // A Codex availability check binds the old account's pool; a proven
    // change to another subscription is its own permission.
    (recovery.availability !== undefined && !permitted) ||
    projection.thread.archivedAt !== null ||
    projection.thread.deletedAt !== null ||
    projection.thread.settledOverride === "settled" ||
    projection.thread.providerInstanceId !== run.providerInstanceId ||
    isBlockingRuntimeRequest(projection, run.id) ||
    recoverySnoozeBlocks(shell, nowMs, permitted)
  );
}

/** A native `/goal` command. It changes the provider's goal, so it never steers a running turn. */
function isGoalCommand(message: {
  readonly text: string;
  readonly attachments: ReadonlyArray<ChatAttachment>;
}): boolean {
  return message.attachments.length === 0 && /^\/goal(?:\s|$)/u.test(message.text.trim());
}

const threadPullRequestLinksEqual = Schema.toEquivalence(Schema.NullOr(ThreadLinkedPullRequest));
const threadExecutionRecordsEqual = Schema.toEquivalence(ThreadExecutionRecord);

function commandThreadId(command: OrchestrationV2ServerCommand): ThreadId {
  switch (command.type) {
    case "thread.create":
    case "thread.archive":
    case "thread.unarchive":
    case "thread.delete":
    case "thread.deferred-resolution.request":
    case "thread.deferred-resolution.finish":
    case "run.prompt-suggestion.record":
    case "thread.lifecycle-receipt.record":
    case "thread.settle":
    case "thread.auto-settle":
    case "thread.unsettle":
    case "thread.snooze":
    case "thread.unsnooze":
    case "thread.auto-settle.set":
    case "thread.pin":
    case "thread.unpin":
    case "thread.pin.reorder":
    case "thread.active.reorder":
    case "thread.visit":
    case "thread.mark-unread":
    case "thread.metadata.update":
    case "thread.pull-request.link":
    case "thread.pull-request.unlink":
    case "thread.pull-request-link.sync":
    case "thread.pull-request.watch":
    case "thread.pull-request-watch.sync":
    case "thread.pull-request.sync":
    case "thread.title.regeneration.complete":
    case "thread.runtime-mode.set":
    case "thread.interaction-mode.set":
    case "thread.model-selection.set":
    case "thread.advisor-mode.set":
    case "thread.review-mode.set":
    case "provider-session.detach":
    case "message.dispatch":
    case "notification.delivery.accept":
    case "prepared-run.release":
    case "prepared-run.progress":
    case "prepared-run.fail":
    case "prepared-run.retry":
    case "run.interrupt":
    case "queued-message.promote-to-steer":
    case "queued-message.steer-settle":
    case "queue.resume":
    case "queued-run.reorder":
    case "queued-run.cancel":
    case "queued-run.edit":
    case "runtime-request.respond":
    case "thread.user-input.dismiss":
    case "checkpoint.rollback":
    case "checkpoint.rollback.fail":
    case "thread.background-work.settle":
    case "thread.stop":
    case "thread.project-move.record":
    case "thread.execution.record":
    case "thread.project.adopt":
    case "thread.move-to-project":
    case "provider.switch":
      return command.threadId;
    case "delegated_task.request":
    case "delegated_task.wake-policy":
    case "delegated_task.completion-delivery.acknowledge":
    case "delegated_task.completion-delivery.dispose":
    case "thread.created.record":
      return command.parentThreadId;
    case "secret_request.record":
    case "access_request.record":
    case "user_input_request.record":
      return command.threadId;
    case "thread.fork":
    case "thread.merge_back":
      return command.targetThreadId;
  }
}

function pendingThreadTitleGenerationEffect(
  commandId: CommandId,
  threadId: ThreadId,
  kind:
    | { readonly type: "initial"; readonly messageId: MessageId }
    | { readonly type: "regenerate" },
): PendingOrchestrationEffectV2 {
  return {
    id: `effect:${commandId}:thread-title.generate`,
    commandId,
    threadId,
    request: { type: "thread-title.generate", kind },
  };
}

const WORKSPACE_PREPARATION_INPUT = "Preparing workspace";
/** Why a turn stopped when the user switched its provider or model mid-turn. */
export const MODEL_SWITCH_STOP_MESSAGE = "Switched to another model";
export const WORKSPACE_MOVE_STOP_MESSAGE = "Moved to another workspace";
/**
 * Why a turn stopped when its agent moved the thread into a worktree and
 * queued the prompt that goes on there. A delegated task's result waits for
 * that continuation (see finalizeAppOwnedSubagent).
 */
export const WORKSPACE_MOVE_CONTINUES_MESSAGE = "Moved to a worktree; the work continues there";
/**
 * How long a moved child's result waits for its continuation's run. The
 * continuation is queued right after the move commits, so it normally appears
 * within a second; one that failed to queue or was cancelled releases the
 * result once this passes.
 */
export const WORKSPACE_MOVE_CONTINUATION_WAIT_MS = 60_000;
/** A failed recheck of a moved child tries again this often, this many times. */
const MOVED_CHILD_RECHECK_RETRY_MS = 5_000;
const MOVED_CHILD_RECHECK_ATTEMPTS = 3;

/** A reopened preparation item drops the output and exit code of the attempt it replaces. */
function withoutPreparationResult(
  item: Extract<OrchestrationV2TurnItem, { readonly type: "command_execution" }>,
) {
  const { output: _output, exitCode: _exitCode, outputIndicatesFailure: _failure, ...rest } = item;
  return rest;
}

function isBlockingRun(run: OrchestrationV2Run): boolean {
  return (
    run.status === "preparing" ||
    run.status === "starting" ||
    run.status === "running" ||
    run.status === "waiting"
  );
}

/**
 * A turn that already completed still takes a delegated task while it is the
 * thread's last turn and nothing runs, failed or was stopped after it: the
 * provider's own background agents and workflows keep working after the turn
 * that started them, and the task's result wakes the thread like the result
 * of any task that outlives its turn.
 */
function takesDelegationAfterItEnded(
  runs: ReadonlyArray<OrchestrationV2Run>,
  run: OrchestrationV2Run,
): boolean {
  const disposition = run.delegatedCompletion?.disposition;
  return (
    run.status === "completed" &&
    run.rootNodeId !== null &&
    disposition !== "stopped" &&
    disposition !== "disposed" &&
    !runs.some(
      (other) =>
        isBlockingRun(other) ||
        (other.id !== run.id && other.status !== "queued" && other.ordinal > run.ordinal),
    )
  );
}

/**
 * Whether a message sent to a thread releases the thread's held queue. Someone
 * sending to the thread (the user, another thread, a restart or manual
 * continuation) continues it: the held messages are delivered in their order,
 * after a message that starts a run or together with one queued behind the active
 * run. Automatic deliveries (wakes, scheduled tasks, delegated results, a
 * usage-limit continuation that is not the recovery's own `limit-resume:`, the
 * server's own idle /compact) do not decide that for the user; the hold stays,
 * they join it when they queue, and the thread keeps showing its held queue. A native /compact or /logout is maintenance, not work, so it
 * leaves the hold too. The server's continuations of a stopped thread (provider
 * fallback, the way back, usage-limit recovery) do continue it, so they release
 * the hold like a send, and the deliveries held behind the failure follow them.
 * Given the thread's runs, the restart's own deliveries (its continuation, the
 * messages an update cancelled) release only a hold the restart set, never one a
 * person set with Stop, one a failure set for them, or one saved without the mark.
 */
export function messageReleasesHeldQueue(
  command: Pick<
    Extract<OrchestrationV2Command, { readonly type: "message.dispatch" }>,
    | "notification"
    | "scheduledTaskId"
    | "delegatedCompletion"
    | "usageLimitContinuationOfRunId"
    | "usageLimitRecoveryRequestId"
    | "createdBy"
    | "text"
    | "attachments"
  > &
    Partial<
      Pick<
        Extract<OrchestrationV2Command, { readonly type: "message.dispatch" }>,
        "commandId" | "messageId" | "creationSource"
      >
    >,
  runs?: ReadonlyArray<OrchestrationV2Run>,
): boolean {
  if (runs !== undefined && isRestartDelivery(command) && personHoldsQueue(runs)) return false;
  if (isServerContinuation(command) && !isNativeMaintenanceCommand(command)) return true;
  return (
    command.createdBy !== "system" &&
    !isNativeMaintenanceCommand(command) &&
    command.notification === undefined &&
    command.scheduledTaskId === undefined &&
    command.delegatedCompletion === undefined &&
    command.usageLimitContinuationOfRunId === undefined &&
    command.usageLimitRecoveryRequestId === undefined
  );
}

/**
 * Auto routing's one escalation: a thread still on the cheaper model Auto
 * picked continues its failed run on the model Auto recorded as the
 * escalation. Any other failed run stays closed to manual continuation.
 */
function isRoutedEscalation(
  thread: OrchestrationV2ThreadProjection["thread"],
  command: { readonly modelSelection?: ModelSelection | undefined },
): boolean {
  const routing = thread.routing;
  const target = command.modelSelection;
  return (
    routing != null &&
    routing.moved &&
    routing.escalation !== null &&
    target !== undefined &&
    target.instanceId === routing.escalation.instanceId &&
    target.model === routing.escalation.model &&
    thread.providerInstanceId === routing.selection.instanceId &&
    thread.modelSelection.model === routing.selection.model
  );
}

/**
 * A parent thread is "live" for wake purposes while a run is still producing
 * agent output. A run parked at "waiting" is post-terminal drain, so its agent
 * turn is over and a wake is still needed.
 */
function hasLiveRun(projection: Pick<OrchestrationV2ThreadProjection, "runs">): boolean {
  return projection.runs.some(
    (run) => run.status === "preparing" || run.status === "starting" || run.status === "running",
  );
}

/** The link with its watch replaced, or removed when `watch` is undefined. */
function withPullRequestWatch(
  link: ThreadPullRequestLink,
  watch: ThreadPullRequestWatch | undefined,
): ThreadPullRequestLink {
  const { watch: _previous, ...rest } = link;
  return watch === undefined ? rest : { ...rest, watch };
}

/** A legacy single-PR link as a link entry. Re-linking a pull request keeps its watch. */
function legacyPullRequestLink(
  thread: OrchestrationV2AppThread,
  linked: ThreadLinkedPullRequest,
  now: DateTime.Utc,
): ThreadPullRequestLink {
  const key = legacyThreadPullRequestKey(linked);
  return withPullRequestWatch(
    {
      ...key,
      url: linked.url,
      source: "manual",
      linkedAt: DateTime.formatIso(now),
      snapshot: null,
      stack: null,
    },
    threadPullRequestsOf(thread).find((link) => threadPullRequestKeysEqual(link, key))?.watch,
  );
}

function isTerminalDelegatedTaskStatus(status: OrchestrationV2Subagent["status"]): boolean {
  return (
    status === "completed" ||
    status === "failed" ||
    status === "cancelled" ||
    status === "interrupted"
  );
}

function delegatedTaskTerminalStatus(
  status: OrchestrationV2Run["status"],
): OrchestrationV2Subagent["status"] | null {
  switch (status) {
    case "completed":
    case "failed":
    case "cancelled":
    case "interrupted":
      return status;
    case "rolled_back":
      return "cancelled";
    case "preparing":
    case "queued":
    case "starting":
    case "running":
    case "waiting":
      return null;
  }
}

/** Failed worktree setup keeps the queue held so queued messages cannot start in the project checkout. */
function worktreeSetupPending(
  projection: Pick<OrchestrationV2ThreadProjection, "thread" | "runs">,
): boolean {
  return (
    projection.thread.worktreePath === null &&
    projection.runs.some(
      (run) =>
        (run.status === "failed" || run.status === "interrupted") &&
        run.workspacePreparation?.type === "worktree",
    )
  );
}

function nextQueuedRun(
  projection: Pick<OrchestrationV2ThreadProjection, "runs" | "messages">,
): OrchestrationV2Run | undefined {
  return queuedRunsInDeliveryOrder(projection)[0];
}

const QUEUED_MESSAGE_STEERING_REFUSAL =
  "This message is already being steered into the current turn. It returns to the queue if the steer fails.";

/**
 * A queued run whose message Steer now moved into a turn that is still
 * active: the provider has not accepted (or refused) the steer yet. The row
 * stays queued meanwhile and must not be steered or edited again.
 */
function queuedMessageSteering(
  projection: Pick<OrchestrationV2ThreadProjection, "runs">,
  queuedRun: OrchestrationV2Run,
  message: Pick<OrchestrationV2ConversationMessage, "runId">,
): boolean {
  if (message.runId === null || message.runId === queuedRun.id) return false;
  const target = projection.runs.find((run) => run.id === message.runId);
  return target !== undefined && isBlockingRun(target);
}

function latestStableRun(
  projection: Pick<OrchestrationV2ThreadProjection, "runs">,
): OrchestrationV2Run | null {
  return (
    projection.runs
      .filter((run) => run.status === "completed" && run.checkpointId !== null)
      .toSorted((left, right) => right.ordinal - left.ordinal)[0] ?? null
  );
}

function runForSourcePoint(
  projection: Pick<OrchestrationV2ThreadProjection, "runs" | "checkpoints">,
  sourcePoint: Extract<
    OrchestrationV2Command,
    { readonly type: "thread.fork" | "thread.merge_back" }
  >["sourcePoint"],
): OrchestrationV2Run | null {
  switch (sourcePoint.type) {
    case "latest_stable":
      return latestStableRun(projection);
    case "run":
      return projection.runs.find((run) => run.id === sourcePoint.runId) ?? null;
    case "checkpoint": {
      const checkpoint = projection.checkpoints.find(
        (candidate) => candidate.id === sourcePoint.checkpointId,
      );
      return checkpoint?.runId === null || checkpoint === undefined
        ? null
        : (projection.runs.find((run) => run.id === checkpoint.runId) ?? null);
    }
  }
}

function providerThreadForRun(
  projection: Pick<OrchestrationV2ThreadProjection, "providerThreads">,
  run: OrchestrationV2Run,
): OrchestrationV2ProviderThread | undefined {
  return run.providerThreadId === null
    ? undefined
    : projection.providerThreads.find((candidate) => candidate.id === run.providerThreadId);
}

function providerTurnForRun(
  projection: Pick<OrchestrationV2ThreadProjection, "providerTurns" | "attempts">,
  run: OrchestrationV2Run,
): OrchestrationV2ProviderTurn | undefined {
  if (run.activeAttemptId === null) {
    return undefined;
  }

  return (
    latestProviderTurnForAttempt(projection.providerTurns, run.activeAttemptId) ??
    projection.providerTurns.find((turn) => {
      const attempt = projection.attempts.find((candidate) => candidate.id === run.activeAttemptId);
      return attempt?.providerTurnId === turn.id;
    })
  );
}

function contextSourcePointForRun(
  projection: Pick<
    OrchestrationV2ThreadProjection,
    "thread" | "providerThreads" | "providerTurns" | "attempts"
  >,
  run: OrchestrationV2Run,
): OrchestrationV2ContextSourcePoint {
  const providerThread = providerThreadForRun(projection, run);
  const providerTurn = providerTurnForRun(projection, run);
  return {
    threadId: projection.thread.id,
    runId: run.id,
    ...(run.checkpointId === null ? {} : { checkpointId: run.checkpointId }),
    ...(providerThread?.nativeThreadRef === null || providerThread?.nativeThreadRef === undefined
      ? {}
      : { providerThreadRef: providerThread.nativeThreadRef }),
    ...(providerTurn?.nativeTurnRef === null || providerTurn?.nativeTurnRef === undefined
      ? {}
      : { providerTurnRef: providerTurn.nativeTurnRef }),
  };
}

function pendingForkTransferForThread(
  projection: Pick<OrchestrationV2ThreadProjection, "contextTransfers" | "thread">,
): OrchestrationV2ContextTransfer | undefined {
  return projection.contextTransfers.find(
    (transfer) =>
      transfer.type === "fork" &&
      transfer.targetThreadId === projection.thread.id &&
      transfer.status === "pending",
  );
}

function pendingMergeBackTransfersForThread(
  projection: Pick<OrchestrationV2ThreadProjection, "contextTransfers" | "thread">,
): ReadonlyArray<OrchestrationV2ContextTransfer> {
  return projection.contextTransfers.filter(
    (transfer) =>
      transfer.type === "merge_back" &&
      transfer.targetThreadId === projection.thread.id &&
      transfer.status === "pending",
  );
}

function latestContextTransfer(
  transfers: ReadonlyArray<OrchestrationV2ContextTransfer>,
): OrchestrationV2ContextTransfer | undefined {
  return transfers.reduce<OrchestrationV2ContextTransfer | undefined>((latest, transfer) => {
    if (latest === undefined) {
      return transfer;
    }
    return DateTime.toEpochMillis(transfer.updatedAt) >= DateTime.toEpochMillis(latest.updatedAt)
      ? transfer
      : latest;
  }, undefined);
}

function visibleDeltaRunOrdinals(
  projection: Pick<OrchestrationV2ThreadProjection, "runs">,
  items: ReadonlyArray<OrchestrationV2TurnItem>,
): OrchestrationV2ContextHandoff["coveredRunOrdinals"] {
  const ordinals = items.flatMap((item) => {
    if (item.runId === null) {
      return [];
    }
    const run = projection.runs.find((candidate) => candidate.id === item.runId);
    return run === undefined ? [] : [run.ordinal];
  });
  if (ordinals.length === 0) {
    return { from: 1, to: 1 };
  }
  return {
    from: Math.min(...ordinals),
    to: Math.max(...ordinals),
  };
}

// A successful local command settles its run without opening a provider
// turn. In a copied topic it cannot consume the first delivery of history.
// Count maintenance sent to a real provider, and keep legacy import behavior.
function latestCompletedHistoryRun(
  projection: Pick<
    OrchestrationV2ThreadProjection,
    "thread" | "runs" | "messages" | "providerTurns"
  >,
) {
  const latest = projection.runs.findLast((run) => run.status === "completed");
  if (!latest || projection.thread.continuationOrigin !== "personal_continuation") return latest;
  const maintenance = new Set(
    projection.messages
      .filter((message) => message.runId !== null && isNativeMaintenanceCommand(message))
      .map((message) => message.id),
  );
  if (!maintenance.has(latest.userMessageId)) return latest;
  const delivered = new Set(projection.providerTurns.map((turn) => turn.runAttemptId));
  return projection.runs.findLast(
    (run) =>
      run.status === "completed" &&
      (!maintenance.has(run.userMessageId) ||
        (run.activeAttemptId !== null && delivered.has(run.activeAttemptId))),
  );
}

export function shouldPrepareLegacyImportHandoff(input: {
  readonly hasCompletedRun: boolean;
  readonly historyOrigin: OrchestrationV2AppThread["historyOrigin"];
  readonly continuationOrigin?: OrchestrationV2AppThread["continuationOrigin"];
  readonly legacyImportItemCount: number;
}): boolean {
  return hasRunlessHistory(input) && !input.hasCompletedRun && input.legacyImportItemCount > 0;
}

export function appendContextHandoffId(
  handoffIds: OrchestrationV2ProviderThread["handoffIds"],
  handoffId: OrchestrationV2ContextHandoff["id"] | null,
): OrchestrationV2ProviderThread["handoffIds"] {
  return handoffId === null ? handoffIds : Array.from(new Set([...handoffIds, handoffId]));
}

function rootProviderThreadsForProvider(
  projection: Pick<OrchestrationV2ThreadProjection, "providerThreads" | "thread">,
  providerInstanceId: ModelSelection["instanceId"],
): ReadonlyArray<OrchestrationV2ProviderThread> {
  return projection.providerThreads
    .filter(
      (providerThread) =>
        providerThread.providerInstanceId === providerInstanceId &&
        providerThread.appThreadId === projection.thread.id &&
        providerThread.ownerNodeId === null,
    )
    .toSorted(
      (left, right) =>
        (right.lastRunOrdinal ?? 0) - (left.lastRunOrdinal ?? 0) ||
        DateTime.toEpochMillis(right.updatedAt) - DateTime.toEpochMillis(left.updatedAt),
    );
}

function lastDeliveredRunForProviderThread(
  history: readonly OrchestrationV2Run[],
  projection: Pick<OrchestrationV2ThreadProjection, "runs" | "providerTurns">,
  providerThreadId: OrchestrationV2ProviderThread["id"],
): OrchestrationV2Run | undefined {
  return history.findLast(
    (run) =>
      run.providerThreadId === providerThreadId &&
      (run.status === "completed" ||
        projection.providerTurns.some((turn) => turn.runAttemptId === run.activeAttemptId)),
  );
}

/** Resolve the mode change against the same ceiling at admission and commit. */
function modeChangeCeiling(
  origin: OrchestrationV2ThreadOrigin | undefined,
  command: Extract<OrchestrationV2ServerCommand, { type: "thread.runtime-mode.set" }>,
): TeamRulesCarried | undefined {
  return command.raisedBy?.presence === "person" &&
    command.ownerWorkerFrom !== undefined &&
    command.ownerWorkerFrom === origin?.environmentId
    ? workerPickerCeiling(origin)
    : origin?.carried;
}

const makeOrchestrator = Effect.fn("orchestrationV2.Orchestrator.layer")(function* () {
  const deferredResolutionEnabled = yield* DeferredResolutionActivation;
  const lifecycleEvidenceRequired = yield* LifecycleEvidenceActivation;
  const checkpointService = yield* CheckpointServiceV2;
  const commandPolicy = yield* CommandPolicyV2;
  const contextHandoffService = yield* ContextHandoffServiceV2;
  const eventSink = yield* EventSinkV2;
  const automaticResolutionAllowed = yield* makeAutomaticResolutionGuard;
  const commandReceipts = yield* CommandReceiptStoreV2;
  const idAllocator = yield* IdAllocatorV2;
  const admission = yield* ProjectAdmission.ProjectAdmission;
  // While the service is held for an update, nothing may start new work.
  const updateHold = yield* ServiceUpdateHold.optional;
  const handoffGate = yield* HandoffTurnGate.HandoffTurnGate;
  // Automatic takeover: a coordinator whose standby went quiet starts no turn.
  const coordinatorGate = yield* CoordinatorWakeGate.CoordinatorWakeGate;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const serverSettings = yield* Effect.serviceOption(ServerSettingsService);
  const incrementProgress = yield* Effect.serviceOption(ThreadIncrementProgressService);
  const inactiveArchiveGuard = yield* InactiveThreadArchiveGuard.InactiveThreadArchiveGuard;
  const projectPermissionUpdates = yield* Semaphore.make(1);
  const projectionStore = yield* ProjectionStoreV2;
  const effectOutbox = yield* EffectOutbox.EffectOutboxV2;
  const steersInFlight = yield* SteersInFlight.SteersInFlight;
  // Names this machine when the card gate refuses an accept (1550 AC-03).
  const cardAnswerRefusalText = yield* CardAnswerGate.makeCardAnswerRefusalText;
  const nextTurnItemOrdinal = (
    projection: Pick<OrchestrationV2ThreadProjection, "thread"> &
      Partial<Pick<OrchestrationV2ThreadProjection, "turnItems">>,
  ) =>
    projectionStore.getNextTurnItemOrdinal(projection.thread.id).pipe(
      Effect.mapError(
        (cause) => new OrchestratorProjectionError({ threadId: projection.thread.id, cause }),
      ),
      Effect.map((next) =>
        (projection.turnItems ?? []).reduce(
          (ordinal, item) => Math.max(ordinal, item.ordinal + 1),
          next,
        ),
      ),
    );

  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const advisorFallback = yield* makeAdvisorFallback;
  const providerAdapters = yield* ProviderAdapterRegistryV2;
  const continuationRequests = yield* ProviderContinuationRequests;
  const providerSessions = yield* ProviderSessionManagerV2;
  const providerSwitchService = yield* ProviderSwitchServiceV2;
  const runtimePolicy = yield* RuntimePolicyV2;
  const threadForkService = yield* ThreadForkServiceV2;
  const threadDispatch = yield* ThreadCommandExecutor.ThreadCommandExecutor;

  const mapDispatchError =
    (command: OrchestrationV2ServerCommand) =>
    <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, OrchestratorDispatchError, R> =>
      effect.pipe(
        Effect.mapError(
          (cause) =>
            new OrchestratorDispatchError({
              commandId: command.commandId,
              commandType: command.type,
              cause,
            }),
        ),
      );

  const mapDelegatedCompletionError = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.mapError(
        (cause) =>
          new OrchestratorDispatchError({
            commandId: CommandId.make("command:system:delegated-completion-delivery"),
            commandType: "delegated_task.completion-delivery",
            cause,
          }),
      ),
    );

  const providerSessionIdFor = (input: {
    readonly adapter: ProviderAdapterV2Shape;
    readonly providerInstanceId: ProviderInstanceId;
    readonly threadId: ThreadId;
  }) =>
    input.adapter.getCapabilities().pipe(
      Effect.flatMap((capabilities) =>
        capabilities.sessions.supportsMultipleProviderThreadsPerSession
          ? Effect.succeed(
              idAllocator.derive.providerSession({
                providerInstanceId: input.providerInstanceId,
              }),
            )
          : idAllocator.allocate.providerSession({
              providerInstanceId: input.providerInstanceId,
              threadId: input.threadId,
            }),
      ),
    );

  const enforceCommandPolicy =
    (command: OrchestrationV2Command) =>
    <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, OrchestratorDispatchError, R> =>
      effect.pipe(
        Effect.mapError(
          (cause) =>
            new OrchestratorDispatchError({
              commandId: command.commandId,
              commandType: command.type,
              cause,
            }),
        ),
      );

  const makeEvent = <Event extends OrchestrationV2DomainEvent>(
    command: OrchestrationV2ServerCommand,
    event: Omit<Event, "id">,
  ) =>
    Effect.gen(function* () {
      const eventId = yield* mapDispatchError(command)(
        idAllocator.allocate.event({
          threadId: event.threadId,
          commandId: command.commandId,
        }),
      );
      return {
        ...event,
        id: eventId,
      } as Event;
    });

  const emit =
    (events: Ref.Ref<Array<OrchestrationV2DomainEvent>>, command: OrchestrationV2ServerCommand) =>
    <Event extends OrchestrationV2DomainEvent>(event: Omit<Event, "id">) =>
      Effect.gen(function* () {
        const withId = yield* makeEvent(command, event);
        yield* Ref.update(events, (existing) => [...existing, withId]);
        return withId;
      });

  // Command decisions need control records, not historical assistant/tool output.
  // Handoff preparation explicitly reads its history after choosing a strategy.
  const readCommandProjection = (threadId: ThreadId) =>
    projectionStore
      .getThreadRecords(
        threadId,
        [
          "runs",
          "attempts",
          "nodes",
          "subagents",
          "providerSessions",
          "providerThreads",
          "providerTurns",
          "runtimeRequests",
          "messages",
          "turnItems",
          "checkpointScopes",
          "contextTransfers",
        ],
        {
          turnItemTypes: ["user_message", "error", "secret_request", "access_request"],
          messageRoles: ["user"],
        },
      )
      .pipe(
        Effect.map((records): OrchestrationV2ThreadProjection => ({
          ...records,
          checkpoints: [],
          plans: [],
          contextHandoffs: [],
          visibleTurnItems: [],
          updatedAt: records.thread.updatedAt,
        })),
        Effect.mapError((cause) => new OrchestratorProjectionError({ threadId, cause })),
      );

  const readHandoffItems = (threadId: ThreadId, runIds?: ReadonlyArray<RunId | null>) =>
    projectionStore
      .getThreadRecords(
        threadId,
        ["turnItems"],
        runIds === undefined ? undefined : { turnItemRunIds: runIds },
      )
      .pipe(
        Effect.map((records) => records.turnItems),
        Effect.mapError((cause) => new OrchestratorProjectionError({ threadId, cause })),
      );

  const getProjectionWithPendingEvents = (
    threadId: ThreadId,
    events: Ref.Ref<Array<OrchestrationV2DomainEvent>>,
  ) =>
    Effect.gen(function* () {
      const pending = (yield* Ref.get(events)).filter((event) => event.threadId === threadId);
      const stored = yield* Effect.option(readCommandProjection(threadId));
      let projection: OrchestrationV2ThreadProjection;
      if (Option.isSome(stored)) {
        projection = stored.value;
      } else {
        const created = pending.find(
          (
            event,
          ): event is Extract<OrchestrationV2DomainEvent, { readonly type: "thread.created" }> =>
            event.type === "thread.created",
        );
        if (created === undefined) {
          return yield* new OrchestratorProjectionError({ threadId });
        }
        projection = emptyProjection(created);
      }

      for (const event of pending) {
        if (event.type === "thread.created" && projection.thread.id === event.payload.id) {
          projection = { ...projection, thread: event.payload, updatedAt: event.occurredAt };
          continue;
        }
        projection = applyToProjection(projection, event);
      }
      return projection;
    });

  const makeSystemEvent = <Event extends OrchestrationV2DomainEvent>(event: Omit<Event, "id">) =>
    Effect.gen(function* () {
      const eventId = yield* idAllocator.allocate.event({
        threadId: event.threadId,
      });
      return {
        ...event,
        id: eventId,
      } as Event;
    });

  const writeSystemEvents = (
    events: ReadonlyArray<Omit<OrchestrationV2DomainEvent, "id">>,
    effects: ReadonlyArray<PendingOrchestrationEffectV2> = [],
  ) =>
    Effect.gen(function* () {
      const withIds = yield* Effect.forEach(events, (event) =>
        makeSystemEvent(event as Omit<OrchestrationV2DomainEvent, "id">),
      );
      yield* eventSink.writeWithEffects({ events: withIds, effects });
    });

  /**
   * A task's state once the wake-up carrying its result reached the parent.
   * An advisor consult's wake-up holds the advice itself, so reading it is
   * the acknowledgment; other results wait for task_status to be read.
   */
  const handedOverDelivery = (
    task: Pick<OrchestrationV2Subagent, "purpose">,
    observedByRunId: RunId | null,
  ): NonNullable<OrchestrationV2Subagent["completionDelivery"]> =>
    task.purpose === "advisor"
      ? { state: "acknowledged", observedByRunId }
      : { state: "delivered", observedByRunId: null };

  const completionDeliveryRun = (
    projection: Pick<OrchestrationV2ThreadProjection, "messages" | "runs">,
    delivery: OrchestrationV2DelegatedCompletionDelivery | null | undefined,
  ) => {
    if (delivery == null) return undefined;
    const message = projection.messages.find((candidate) => candidate.id === delivery.messageId);
    return projection.runs.find((candidate) => candidate.id === message?.runId);
  };

  const completionDeliveryMessage = (
    projection: Pick<OrchestrationV2ThreadProjection, "messages">,
    delivery: OrchestrationV2DelegatedCompletionDelivery | null | undefined,
  ) =>
    delivery === null || delivery === undefined
      ? undefined
      : projection.messages.find((candidate) => candidate.id === delivery.messageId);

  const offerDelegatedCompletionDelivery = (threadId: ThreadId, parentRunId: RunId) =>
    Effect.gen(function* () {
      // All callers hold the thread lock. Read the current reservation, then
      // only its message. Most replays already have their own delivery run.
      const { thread, runs } = yield* projectionStore.getThreadRecords(threadId, ["runs"], {
        runIds: [parentRunId],
      });
      const parentRun = runs.find((candidate) => candidate.id === parentRunId);
      const cohort = parentRun?.delegatedCompletion;
      const delivery = cohort?.delivery;
      if (
        parentRun === undefined ||
        parentRun.providerThreadId === null ||
        cohort?.disposition !== "open" ||
        delivery == null ||
        delivery.taskIds.length === 0 ||
        thread.archivedAt !== null ||
        thread.deletedAt !== null
      ) {
        return;
      }
      const { messages } = yield* projectionStore.getThreadRecords(threadId, ["messages"], {
        messageRoles: ["user"],
        messageIds: [delivery.messageId],
      });
      const message = messages.find((candidate) => candidate.id === delivery.messageId);
      if (message !== undefined) {
        if (message.delegatedCompletion === undefined || message.runId === null) return;
        const { runs: deliveryRuns } = yield* projectionStore.getThreadRecords(threadId, ["runs"], {
          runIds: [message.runId],
        });
        const run = deliveryRuns.find((candidate) => candidate.id === message.runId);
        if (run === undefined || run.userMessageId === message.id) return;

        // A terminal run is enough to retry an unaccepted steer. Only a
        // live run needs the last provider turn of its current attempt.
        const providerTurns =
          run.activeAttemptId === null || delegatedTaskTerminalStatus(run.status) !== null
            ? []
            : (yield* projectionStore.getThreadRecords(threadId, ["providerTurns"], {
                providerTurnAttemptId: run.activeAttemptId,
              })).providerTurns;
        if (
          !isUndeliveredMailboxSteer({ messages, runs: deliveryRuns, providerTurns }, message.id)
        ) {
          return;
        }
      }

      const { providerThreads } = yield* projectionStore.getThreadRecords(
        threadId,
        ["providerThreads"],
        {
          providerThreadId: parentRun.providerThreadId,
        },
      );
      const providerThread = providerThreads.find(
        (candidate) => candidate.id === parentRun.providerThreadId,
      );
      if (providerThread === undefined) return;
      yield* continuationRequests.offer({
        threadId,
        providerThreadId: providerThread.id,
        driver: providerThread.driver,
        detail: null,
        delivery: "message_text",
        delegatedCompletion: {
          parentRunId,
          generation: delivery.generation,
          messageId: delivery.messageId,
        },
      });
    });

  const offerDelegatedCompletionDeliveries = (threadId: ThreadId) =>
    Effect.gen(function* () {
      const projection = yield* projectionStore.getThreadRecords(threadId, ["runs"]);
      for (const run of projection.runs) {
        if (
          run.delegatedCompletion?.delivery !== undefined &&
          run.delegatedCompletion.delivery !== null
        ) {
          yield* offerDelegatedCompletionDelivery(threadId, run.id);
        }
      }
    });

  const emitQueuedRunCancellation = (input: {
    readonly command: OrchestrationV2ServerCommand;
    readonly events: Ref.Ref<Array<OrchestrationV2DomainEvent>>;
    readonly projection: Pick<OrchestrationV2ThreadProjection, "nodes" | "attempts">;
    readonly run: OrchestrationV2Run;
    readonly now: DateTime.Utc;
  }) =>
    Effect.gen(function* () {
      const rootNode =
        input.run.rootNodeId === null
          ? undefined
          : input.projection.nodes.find((candidate) => candidate.id === input.run.rootNodeId);
      const attempt =
        input.run.activeAttemptId === null
          ? undefined
          : input.projection.attempts.find(
              (candidate) => candidate.id === input.run.activeAttemptId,
            );
      const emitEvent = emit(input.events, input.command);
      yield* emitEvent({
        type: "run.updated",
        threadId: input.run.threadId,
        runId: input.run.id,
        ...(input.run.rootNodeId === null ? {} : { nodeId: input.run.rootNodeId }),
        providerInstanceId: input.run.providerInstanceId,
        occurredAt: input.now,
        payload: {
          ...input.run,
          status: "cancelled",
          queuePosition: null,
          completedAt: input.now,
        },
      });
      if (attempt !== undefined && rootNode !== undefined) {
        yield* emitEvent({
          type: "run-attempt.updated",
          threadId: input.run.threadId,
          runId: input.run.id,
          nodeId: rootNode.id,
          providerInstanceId: input.run.providerInstanceId,
          occurredAt: input.now,
          payload: {
            ...attempt,
            status: "cancelled",
            completedAt: input.now,
          },
        });
      }
      if (rootNode !== undefined) {
        yield* emitEvent({
          type: "node.updated",
          threadId: input.run.threadId,
          runId: input.run.id,
          nodeId: rootNode.id,
          providerInstanceId: input.run.providerInstanceId,
          occurredAt: input.now,
          payload: {
            ...rootNode,
            status: "cancelled",
            completedAt: input.now,
          },
        });
      }
    });

  const failQueuedRunStart = (threadId: ThreadId, cause: unknown) =>
    Effect.gen(function* () {
      const projection = yield* projectionStore.getThreadRecords(
        threadId,
        ["runs", "nodes", "attempts", "providerThreads", "turnItems", "messages"],
        { turnItemTypes: [], messageRoles: ["user"] },
      );
      const queuedRun = nextQueuedRun(projection);
      if (queuedRun === undefined) return;
      const now = yield* DateTime.now;
      const rootNode = projection.nodes.find((node) => node.id === queuedRun.rootNodeId);
      const attempt = projection.attempts.find((entry) => entry.id === queuedRun.activeAttemptId);
      const providerThread = projection.providerThreads.find(
        (entry) => entry.id === queuedRun.providerThreadId,
      );
      const handoffUnsupported =
        typeof cause === "object" &&
        cause !== null &&
        "_tag" in cause &&
        cause._tag === "CommandPolicyCapabilityUnsupportedError";
      const failureCause =
        typeof cause === "object" &&
        cause !== null &&
        "_tag" in cause &&
        cause._tag === "OrchestratorDispatchError" &&
        "cause" in cause
          ? cause.cause
          : cause;
      const failure = makeProviderFailure({
        cause: failureCause,
        code: handoffUnsupported ? "context_handoff_unsupported" : "queued_start_failed",
        class: handoffUnsupported ? "validation_error" : "unknown",
      });
      yield* writeSystemEvents([
        ...(attempt !== undefined && rootNode !== undefined
          ? [
              {
                type: "run-attempt.updated" as const,
                threadId,
                runId: queuedRun.id,
                nodeId: rootNode.id,
                providerInstanceId: queuedRun.providerInstanceId,
                occurredAt: now,
                payload: { ...attempt, status: "failed" as const, completedAt: now },
              },
            ]
          : []),
        ...(rootNode === undefined
          ? []
          : [
              {
                type: "node.updated" as const,
                threadId,
                runId: queuedRun.id,
                nodeId: rootNode.id,
                providerInstanceId: queuedRun.providerInstanceId,
                occurredAt: now,
                payload: { ...rootNode, status: "failed" as const, completedAt: now },
              },
            ]),
        ...(rootNode === undefined || providerThread === undefined
          ? []
          : [
              {
                type: "turn-item.updated" as const,
                threadId,
                runId: queuedRun.id,
                nodeId: rootNode.id,
                providerInstanceId: queuedRun.providerInstanceId,
                occurredAt: now,
                payload: {
                  id: idAllocator.derive.turnItemFromProviderItem({
                    driver: providerThread.driver,
                    nativeItemId: `queued-start-failure:${queuedRun.id}`,
                  }),
                  threadId,
                  runId: queuedRun.id,
                  nodeId: rootNode.id,
                  providerThreadId: providerThread.id,
                  providerTurnId: null,
                  nativeItemRef: null,
                  parentItemId: null,
                  ordinal: yield* nextTurnItemOrdinal(projection),
                  status: "failed" as const,
                  title: "Queued provider could not start",
                  startedAt: now,
                  completedAt: now,
                  updatedAt: now,
                  type: "error" as const,
                  failure,
                },
              },
            ]),
        {
          type: "run.updated",
          threadId,
          runId: queuedRun.id,
          ...(rootNode === undefined ? {} : { nodeId: rootNode.id }),
          providerInstanceId: queuedRun.providerInstanceId,
          occurredAt: now,
          payload: { ...queuedRun, status: "failed", queuePosition: null, completedAt: now },
        },
      ]);
    });

  // Threads whose queue start an update hold skipped. Nothing else starts them
  // again (no terminal event follows), so one waiter retries them once the hold
  // is released or expires. The failed run that asked for the start is kept so
  // a queue behind a provider failure is still held then.
  const heldQueueThreadIds = new Map<ThreadId, RunId | undefined>();
  // A person's Resume after a failed-run streak lets one queued run past the
  // breaker. It is bound to the run that is next when the queue is first
  // checked after it ("next" until then), so a retry that checks later still
  // honours it and no other run ever passes on it. Only a Resume's first
  // commit grants it; a replay of its receipt does not.
  const breakerConsent = new Map<ThreadId, RunId | "next">();
  let heldQueueWaiter = false;
  const startQueuesAfterHold: Effect.Effect<void> = Effect.gen(function* () {
    yield* updateHold.awaitReleased;
    const heldQueues = [...heldQueueThreadIds];
    heldQueueThreadIds.clear();
    heldQueueWaiter = false;
    yield* Effect.forEach(
      heldQueues,
      ([threadId, failedRunId]) =>
        threadDispatch
          .withLock(
            threadId,
            startNextQueuedRun(threadId, failedRunId === undefined ? undefined : { failedRunId }),
          )
          .pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Failed to start a queued V2 run after the update hold ended", {
                threadId,
                cause,
              }),
            ),
          ),
      { discard: true },
    );
  });

  // Threads whose queue a resume hold refused: each is looked at again every
  // few seconds, a bounded number of times, which outlasts the hold.
  const resumeQueueRetries = new Map<ThreadId, number>();
  const startQueueAfterResume = (
    threadId: ThreadId,
    failedRunId: RunId | undefined,
  ): Effect.Effect<void> =>
    Effect.gen(function* () {
      const tries = resumeQueueRetries.get(threadId);
      if (tries !== undefined && tries < 0) return;
      const attempt = (tries ?? 0) + 1;
      if (attempt > RESUME_QUEUE_RETRIES) {
        resumeQueueRetries.delete(threadId);
        return;
      }
      // Negative while a retry waits, so a second refusal meanwhile adds none.
      resumeQueueRetries.set(threadId, -attempt);
      yield* Effect.forkDetach(
        Effect.sleep(Duration.millis(RESUME_QUEUE_RETRY_MS)).pipe(
          Effect.andThen(Effect.sync(() => resumeQueueRetries.set(threadId, attempt))),
          Effect.andThen(
            threadDispatch.withLock(
              threadId,
              startNextQueuedRun(threadId, failedRunId === undefined ? undefined : { failedRunId }),
            ),
          ),
          Effect.andThen(
            Effect.sync(() => {
              // Not refused again: the queue started or no longer waits on the hold.
              if (resumeQueueRetries.get(threadId) === attempt) resumeQueueRetries.delete(threadId);
            }),
          ),
          Effect.catchCause((cause) =>
            Effect.sync(() => resumeQueueRetries.delete(threadId)).pipe(
              Effect.andThen(
                Effect.logWarning("Failed to start a queued V2 run after a resume hold", {
                  threadId,
                  cause,
                }),
              ),
            ),
          ),
        ),
      );
    });

  /**
   * The queued run as it starts on `selection`. A run that follows the thread
   * onto another selection moves to the thread's root provider thread for that
   * instance, or a new one when the thread never ran there.
   */
  const followThreadSelection = (
    projection: OrchestrationV2ThreadProjection,
    run: OrchestrationV2Run,
    selection: ModelSelection,
  ) =>
    Effect.gen(function* () {
      // A run a continuation re-pointed already carries the selection but still
      // sits on the instance it was queued on, so it moves here.
      if (
        modelSelectionsEqual(run.modelSelection, selection) &&
        run.providerInstanceId === selection.instanceId
      ) {
        return { run, moved: false, newProviderThread: undefined } as const;
      }
      if (run.providerInstanceId === selection.instanceId) {
        return {
          run: { ...run, modelSelection: selection },
          moved: false,
          newProviderThread: undefined,
        } as const;
      }
      const activeProviderThread = projection.providerThreads.find(
        (candidate) => candidate.id === projection.thread.activeProviderThreadId,
      );
      const existing =
        activeProviderThread?.providerInstanceId === selection.instanceId
          ? activeProviderThread
          : rootProviderThreadsForProvider(projection, selection.instanceId)[0];
      const newProviderThread: OrchestrationV2ProviderThread | undefined =
        existing !== undefined
          ? undefined
          : yield* providerAdapters.get(selection.instanceId).pipe(
              Effect.mapError(
                (cause) =>
                  new OrchestratorDispatchError({
                    commandId: CommandId.make(`command:system:start-queued:${run.id}`),
                    commandType: "message.dispatch",
                    cause,
                  }),
              ),
              Effect.flatMap((adapter) =>
                Effect.map(DateTime.now, (now) => ({
                  id: idAllocator.derive.providerThread({
                    driver: adapter.driver,
                    nativeThreadId: `pending:${run.id}`,
                  }),
                  driver: adapter.driver,
                  providerInstanceId: selection.instanceId,
                  providerSessionId: null,
                  appThreadId: projection.thread.id,
                  ownerNodeId: null,
                  nativeThreadRef: null,
                  nativeConversationHeadRef: null,
                  status: "not_loaded" as const,
                  firstRunOrdinal: null,
                  lastRunOrdinal: null,
                  handoffIds: [],
                  forkedFrom: null,
                  createdAt: now,
                  updatedAt: now,
                })),
              ),
            );
      const providerThreadId = existing?.id ?? newProviderThread!.id;
      return {
        run: {
          ...run,
          providerInstanceId: selection.instanceId,
          modelSelection: selection,
          providerThreadId,
        },
        moved: true,
        newProviderThread,
      } as const;
    });

  const startNextQueuedRun = (threadId: ThreadId, options?: { readonly failedRunId?: RunId }) =>
    Effect.gen(function* () {
      // An update hold keeps the queue where it is; the drain cancels it. A
      // queue left after the hold ends starts then.
      if (yield* updateHold.isHeld) {
        heldQueueThreadIds.set(threadId, options?.failedRunId ?? heldQueueThreadIds.get(threadId));
        if (!heldQueueWaiter) {
          heldQueueWaiter = true;
          yield* Effect.forkDetach(startQueuesAfterHold);
        }
        return;
      }
      // Terminal and queued transitions check the queue. Only a deliverable run
      // needs the transcript for provider handoff and legacy import context.
      if (!(yield* projectionStore.canStartQueuedRun(threadId))) return;
      // A fenced handoff copy keeps its queue; the machine running it now takes the work.
      if ((yield* handoffGate.check(threadId)) !== null) return;
      const coordinatorRefusal = yield* coordinatorGate.check(threadId);
      if (coordinatorRefusal !== null) {
        // A resume hold ends by itself within seconds, with no queue transition to start it.
        if (coordinatorRefusal === CoordinatorWakeGate.COORDINATOR_RESUME_REFUSAL)
          yield* startQueueAfterResume(threadId, options?.failedRunId);
        return;
      }
      const projection = yield* readCommandProjection(threadId);
      if (
        projection.thread.archivedAt !== null ||
        projection.thread.deletedAt !== null ||
        projection.runs.some(isBlockingRun) ||
        projection.runs.some((run) => run.status === "queued" && run.queueHeld === true)
      ) {
        return;
      }

      // The limit already stopped this thread. Starting the queue would send
      // every waiting message and drop it from the queue as each one fails.
      if (queueBlockedByLimit(projection)) {
        return;
      }
      const nextRun = nextQueuedRun(projection);
      if (nextRun === undefined) {
        return;
      }
      // Steer now moved this row's message into a turn and the provider has not
      // answered yet. Delivering the row now would send it twice if the steer is
      // accepted, so the queue waits for that answer and then checks again.
      const nextMessageId = nextRun.userMessageId;
      const nextMessage = projection.messages.find((candidate) => candidate.id === nextMessageId);
      if (
        nextMessage !== undefined &&
        nextMessage.runId !== nextRun.id &&
        (yield* steersInFlight.inFlight(nextMessageId))
      ) {
        const startAfterSteer: Effect.Effect<void> = steersInFlight
          .awaitSettled(nextMessageId)
          .pipe(
            Effect.andThen(
              Effect.suspend(() =>
                threadDispatch.withLock(threadId, startNextQueuedRun(threadId, options)),
              ),
            ),
            Effect.catchCause((cause) =>
              Effect.logWarning("Failed to start a queued V2 run after its steer settled", {
                threadId,
                cause,
              }),
            ),
          );
        yield* Effect.forkDetach(startAfterSteer);
        return;
      }
      // A persisted offer without an outcome survives process loss. Its delivery
      // is uncertain, so keep the row for inspection/removal instead of sending
      // it again. Only a definite refusal makes it eligible for queue delivery.
      if (nextMessage !== undefined && nextMessage.runId !== nextRun.id) {
        const steering = yield* projectionStore
          .getTurnItem({
            threadId,
            itemId: idAllocator.derive.userTurnItem({ messageId: nextMessageId }),
          })
          .pipe(Effect.mapError((cause) => new OrchestratorProjectionError({ threadId, cause })));
        if (
          steering?.type !== "user_message" ||
          steering.inputIntent !== "promoted_queued_to_steer" ||
          steering.status !== "failed"
        )
          return;
      }
      // A notification or delegated result follows the thread: it starts on the
      // thread's selection, never pulling the thread back to the instance it was
      // queued on.
      const startSelection = queuedRunStartSelection(projection, nextRun);
      // Hold the queue after a failure the next message would repeat, so the
      // user decides when to resume it (see shouldHoldQueueAfterFailure).
      const failedRun = latestExecutedRun(projection.runs);
      const failure =
        failedRun?.id === options?.failedRunId
          ? latestRootProviderFailure(failedRun, projection.turnItems)
          : undefined;
      // The server's /compact before a context retry holds the queue like the
      // failure it recovers from: a wake that started now would take the turn
      // the failed request is resent in. The context retry, a send, releases it.
      const compactedForRetry =
        failedRun?.status === "completed" &&
        failedRun.userMessageId.startsWith(`${CONTEXT_COMPACT_MESSAGE_PREFIX}${threadId}:`);
      // A routine fire or provider retry queued before the streak began would
      // start as the thread's next failure; it waits for a person like a
      // dispatched one is refused (RunFailureBreaker). A person's Resume
      // starts the one run it is bound to; an automatic release does not count.
      if (breakerConsent.get(threadId) === "next") breakerConsent.set(threadId, nextRun.id);
      const breakerHolds =
        breakerConsent.get(threadId) !== nextRun.id &&
        failedRunBreakerRefusal(
          isBreakerGuardedQueuedMessage(
            nextRun.userMessageId,
            threadId,
            nextMessage?.scheduledTaskId,
          ),
          projection.runs,
          projection.messages,
        ) !== null;
      if (
        breakerHolds ||
        compactedForRetry ||
        shouldHoldQueueAfterFailure({
          failure: failure ?? undefined,
          failedProviderInstanceId: failedRun?.providerInstanceId,
          queuedProviderInstanceId: startSelection.instanceId,
        })
      ) {
        const now = yield* DateTime.now;
        yield* writeSystemEvents(
          projection.runs
            .filter((run) => run.status === "queued")
            .map((run) => ({
              type: "run.updated" as const,
              threadId,
              runId: run.id,
              providerInstanceId: run.providerInstanceId,
              occurredAt: now,
              payload: holdForPerson(run),
            })),
        );
        return;
      }
      const followed = yield* followThreadSelection(projection, nextRun, startSelection);
      const queuedRun = followed.run;
      const rootNodeId = queuedRun.rootNodeId;
      const attemptId = queuedRun.activeAttemptId;
      const providerThreadId = queuedRun.providerThreadId;
      if (rootNodeId === null || attemptId === null || providerThreadId === null) {
        return yield* new OrchestratorDispatchError({
          commandId: CommandId.make(`command:system:start-queued:${queuedRun.id}`),
          commandType: "message.dispatch",
          cause: `Queued run ${queuedRun.id} is missing execution identity.`,
        });
      }

      const storedRootNode = projection.nodes.find((candidate) => candidate.id === rootNodeId);
      const storedAttempt = projection.attempts.find((candidate) => candidate.id === attemptId);
      // A run that follows the thread moves its attempt and root node with it.
      const rootNode =
        storedRootNode === undefined || !followed.moved
          ? storedRootNode
          : { ...storedRootNode, providerThreadId };
      const attempt =
        storedAttempt === undefined || !followed.moved
          ? storedAttempt
          : {
              ...storedAttempt,
              providerInstanceId: queuedRun.providerInstanceId,
              providerThreadId,
            };
      const queuedMessage = projection.messages.find(
        (candidate) => candidate.id === queuedRun.userMessageId,
      );
      const legacyQueuedTurnItem = projection.turnItems.find(
        (
          candidate,
        ): candidate is Extract<OrchestrationV2TurnItem, { readonly type: "user_message" }> =>
          candidate.type === "user_message" &&
          candidate.runId === queuedRun.id &&
          candidate.messageId === queuedRun.userMessageId,
      );
      const queuedProviderThread =
        projection.providerThreads.find((candidate) => candidate.id === providerThreadId) ??
        followed.newProviderThread;
      const storedCheckpointScope = projection.checkpointScopes.find(
        (scope) => scope.id === rootNode?.checkpointScopeId,
      );
      if (
        rootNode === undefined ||
        attempt === undefined ||
        queuedMessage === undefined ||
        queuedProviderThread === undefined ||
        (rootNode.checkpointScopeId !== null && storedCheckpointScope === undefined)
      ) {
        return yield* new OrchestratorDispatchError({
          commandId: CommandId.make(`command:system:start-queued:${queuedRun.id}`),
          commandType: "message.dispatch",
          cause: `Queued run ${queuedRun.id} is missing projection state.`,
        });
      }

      const commandId = CommandId.make(`command:system:start-queued:${queuedRun.id}:${attempt.id}`);
      const now = yield* DateTime.now;
      const selectionChanged = !modelSelectionsEqual(
        projection.thread.modelSelection,
        queuedRun.modelSelection,
      );
      const switchPlan = selectionChanged
        ? yield* providerSwitchService
            .plan({ projection, targetModelSelection: queuedRun.modelSelection })
            .pipe(
              Effect.mapError(
                (cause) =>
                  new OrchestratorDispatchError({
                    commandId,
                    commandType: "message.dispatch",
                    cause,
                  }),
              ),
            )
        : null;
      const activeProviderThread = projection.providerThreads.find(
        (candidate) => candidate.id === projection.thread.activeProviderThreadId,
      );
      const canResumeAcrossInstances =
        switchPlan?.instanceChanged === true &&
        switchPlan.transition.type === "restart_and_resume" &&
        activeProviderThread !== undefined &&
        activeProviderThread.nativeThreadRef !== null;
      const deliveryProviderThread =
        canResumeAcrossInstances && activeProviderThread !== undefined
          ? {
              ...queuedProviderThread,
              nativeThreadRef: activeProviderThread.nativeThreadRef,
              nativeConversationHeadRef: activeProviderThread.nativeConversationHeadRef,
              nativeMetadata: activeProviderThread.nativeMetadata,
            }
          : queuedProviderThread;
      const targetAdapter = yield* providerAdapters.get(queuedRun.providerInstanceId).pipe(
        Effect.mapError(
          (cause) =>
            new OrchestratorDispatchError({
              commandId,
              commandType: "message.dispatch",
              cause,
            }),
        ),
      );
      const targetCapabilities = yield* targetAdapter.getCapabilities().pipe(
        Effect.mapError(
          (cause) =>
            new OrchestratorDispatchError({
              commandId,
              commandType: "message.dispatch",
              cause,
            }),
        ),
      );
      const latestCompletedRun = latestCompletedHistoryRun(projection);
      const history = executedHistory(projection.runs);
      const latestHandoffRun = history.at(-1);
      const targetLastCompletedRun = lastDeliveredRunForProviderThread(
        history,
        projection,
        queuedProviderThread.id,
      );
      const coveredRuns =
        canResumeAcrossInstances ||
        latestHandoffRun === undefined ||
        latestHandoffRun.providerInstanceId === queuedRun.providerInstanceId
          ? []
          : historyAfter(
              history,
              deliveryProviderThread.nativeThreadRef === null ? undefined : targetLastCompletedRun,
            );
      const needsFullContext = deliveryProviderThread.nativeThreadRef === null;
      const legacyImportItems =
        hasRunlessHistory(projection.thread) &&
        (latestCompletedRun === undefined || (needsFullContext && coveredRuns.length > 0))
          ? yield* readHandoffItems(threadId, [null])
          : [];
      const handoffStrategy = needsFullContext
        ? ("full_thread_summary" as const)
        : ("delta_since_target_last_seen" as const);
      const transferId =
        coveredRuns.length === 0
          ? null
          : yield* idAllocator.allocate
              .contextTransfer({
                sourceThreadId: threadId,
                targetThreadId: threadId,
                type: "provider_handoff",
              })
              .pipe(
                Effect.mapError(
                  (cause) =>
                    new OrchestratorDispatchError({
                      commandId,
                      commandType: "message.dispatch",
                      cause,
                    }),
                ),
              );
      if (transferId !== null) {
        yield* commandPolicy.ensureContextHandoff({
          commandId,
          threadId,
          providerInstanceId: queuedRun.providerInstanceId,
          capabilities: targetCapabilities,
          strategy: needsFullContext ? "full_thread_summary" : "delta_context",
        });
      }
      const handoff =
        transferId === null || latestHandoffRun === undefined
          ? null
          : yield* contextHandoffService
              .prepareProviderHandoff({
                threadId,
                targetRunId: queuedRun.id,
                transferId,
                fromProviderThreadIds: Array.from(
                  new Set(
                    coveredRuns.flatMap((run) =>
                      run.providerThreadId === null ? [] : [run.providerThreadId],
                    ),
                  ),
                ),
                toProviderThreadId: queuedProviderThread.id,
                fromProviderInstanceId: latestHandoffRun.providerInstanceId,
                toProviderInstanceId: queuedRun.providerInstanceId,
                coveredRunOrdinals: historyRange(coveredRuns),
                runs: projection.runs,
                strategy: handoffStrategy,
                items: [
                  ...(needsFullContext && latestCompletedRun !== undefined
                    ? legacyImportItems
                    : []),
                  ...(yield* readHandoffItems(
                    threadId,
                    coveredRuns.map((run) => run.id),
                  )),
                ],
                createdAt: now,
              })
              .pipe(
                Effect.mapError(
                  (cause) =>
                    new OrchestratorDispatchError({
                      commandId,
                      commandType: "message.dispatch",
                      cause,
                    }),
                ),
              );
      const legacyImportRecoveryHandoff =
        latestCompletedRun === undefined &&
        (needsFullContext || projection.thread.continuationOrigin === "personal_continuation") &&
        legacyImportItems.length > 0
          ? yield* contextHandoffService
              .prepareLegacyImport({
                continuationOrigin: projection.thread.continuationOrigin,
                threadId,
                targetRunId: queuedRun.id,
                toProviderThreadId: queuedProviderThread.id,
                toProviderInstanceId: queuedRun.providerInstanceId,
                items: legacyImportItems,
                createdAt: now,
              })
              .pipe(
                Effect.mapError(
                  (cause) =>
                    new OrchestratorDispatchError({
                      commandId,
                      commandType: "message.dispatch",
                      cause,
                    }),
                ),
              )
          : null;
      const activeHandoff = handoff ?? legacyImportRecoveryHandoff;
      const checkpointScope =
        storedCheckpointScope ??
        (yield* runtimePolicy
          .resolve({ thread: projection.thread, modelSelection: queuedRun.modelSelection })
          .pipe(
            Effect.flatMap((resolvedRuntimePolicy) =>
              checkpointService.prepareRootRunScope({
                threadId,
                runId: queuedRun.id,
                rootNodeId: rootNode.id,
                providerThreadId: queuedProviderThread.id,
                cwd: resolvedRuntimePolicy.cwd ?? projection.thread.worktreePath ?? process.cwd(),
                createdAt: now,
              }),
            ),
            Effect.mapError(
              (cause) =>
                new OrchestratorDispatchError({
                  commandId,
                  commandType: "message.dispatch",
                  cause,
                }),
            ),
          ));
      const providerSessionId =
        (!canResumeAcrossInstances &&
        queuedProviderThread.providerSessionId !== null &&
        !switchPlan?.releaseProviderSessionIds.includes(queuedProviderThread.providerSessionId)
          ? queuedProviderThread.providerSessionId
          : null) ??
        (yield* providerAdapters.get(queuedRun.providerInstanceId).pipe(
          Effect.flatMap((adapter) =>
            providerSessionIdFor({
              adapter,
              providerInstanceId: queuedRun.providerInstanceId,
              threadId,
            }),
          ),
          Effect.mapError(
            (cause) =>
              new OrchestratorDispatchError({
                commandId,
                commandType: "message.dispatch",
                cause,
              }),
          ),
        ));
      const providerThread: OrchestrationV2ProviderThread = {
        ...deliveryProviderThread,
        providerSessionId,
        status: "not_loaded",
        firstRunOrdinal: queuedProviderThread.firstRunOrdinal ?? queuedRun.ordinal,
        lastRunOrdinal: queuedRun.ordinal,
        handoffIds: appendContextHandoffId(
          appendContextHandoffId(queuedProviderThread.handoffIds, handoff?.id ?? null),
          legacyImportRecoveryHandoff?.id ?? null,
        ),
        updatedAt: now,
      };
      const startingRun: OrchestrationV2Run = {
        ...queuedRun,
        status: "starting",
        queuePosition: null,
        startedAt: null,
        contextHandoffId: activeHandoff?.id ?? null,
        ...wakeWorkStartedAt(projection.runs, {
          notification: queuedMessage.notification,
          delegatedCompletion: queuedMessage.delegatedCompletion,
          restartContinuationOfRunId: queuedRun.restartContinuationOfRunId,
        }),
      };
      const userTurnItem: OrchestrationV2TurnItem = {
        ...(legacyQueuedTurnItem ?? {
          id: idAllocator.derive.userTurnItem({ messageId: queuedMessage.id }),
          threadId,
          runId: queuedRun.id,
          nodeId: rootNodeId,
          providerThreadId: queuedProviderThread.id,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: queuedRun.ordinal * 100,
          status: "completed",
          title: null,
          type: "user_message",
          messageId: queuedMessage.id,
          text: queuedMessage.text,
          attachments: queuedMessage.attachments,
          ...(queuedMessage.context ? { context: queuedMessage.context } : {}),
          createdBy: queuedMessage.createdBy,
          creationSource: queuedMessage.creationSource,
          ...(queuedMessage.scheduledTaskId === undefined
            ? {}
            : { scheduledTaskId: queuedMessage.scheduledTaskId }),
          ...(queuedMessage.senderThreadId === undefined
            ? {}
            : { senderThreadId: queuedMessage.senderThreadId }),
        }),
        inputIntent: "queued_turn",
        status: "completed",
        startedAt: now,
        completedAt: now,
        updatedAt: now,
      };
      const handoffTurnItem: OrchestrationV2TurnItem | null =
        activeHandoff === null
          ? null
          : {
              id: idAllocator.derive.runSignalTurnItem({
                runId: queuedRun.id,
                signal: `context-handoff:${activeHandoff.id}`,
              }),
              threadId,
              runId: queuedRun.id,
              nodeId: rootNodeId,
              providerThreadId: queuedProviderThread.id,
              providerTurnId: null,
              nativeItemRef: null,
              parentItemId: null,
              ordinal: queuedRun.ordinal * 100 - 1,
              status: "completed",
              title: handoff === null ? "Imported context" : "Provider handoff",
              startedAt: now,
              completedAt: now,
              updatedAt: now,
              type: "handoff",
              contextHandoffId: activeHandoff.id,
              fromProviderThreadIds: activeHandoff.fromProviderThreadIds,
              toProviderThreadId: activeHandoff.toProviderThreadId,
              fromProviderInstanceIds: Array.from(
                new Set(coveredRuns.map((run) => run.providerInstanceId)),
              ),
              toProviderInstanceId: queuedRun.providerInstanceId,
              fromModelSelections: Array.from(
                new Map(
                  coveredRuns.map((run) => [
                    `${run.modelSelection.instanceId}\0${run.modelSelection.model}`,
                    run.modelSelection,
                  ]),
                ).values(),
              ),
              toModel: queuedRun.modelSelection.model,
              strategy: activeHandoff.strategy,
              summary: activeHandoff.summaryText,
            };
      const checkpointEvents: ReadonlyArray<Omit<OrchestrationV2DomainEvent, "id">> =
        storedCheckpointScope === undefined
          ? [
              {
                type: "checkpoint-scope.created",
                threadId,
                runId: queuedRun.id,
                nodeId: rootNode.id,
                providerInstanceId: queuedRun.providerInstanceId,
                occurredAt: now,
                payload: checkpointScope,
              },
              {
                type: "node.updated",
                threadId,
                runId: queuedRun.id,
                nodeId: rootNode.id,
                providerInstanceId: queuedRun.providerInstanceId,
                occurredAt: now,
                payload: { ...rootNode, checkpointScopeId: checkpointScope.id },
              },
            ]
          : [];
      const sessionsToDetach = projection.providerSessions.filter(
        (session) =>
          switchPlan?.releaseProviderSessionIds.includes(session.id) &&
          session.status !== "stopped" &&
          session.status !== "error",
      );
      yield* writeSystemEvents(
        [
          ...(followed.moved
            ? [
                ...(followed.newProviderThread === undefined
                  ? []
                  : [
                      {
                        type: "provider-thread.updated" as const,
                        threadId,
                        providerInstanceId: queuedRun.providerInstanceId,
                        occurredAt: now,
                        payload: followed.newProviderThread,
                      },
                    ]),
                {
                  type: "run-attempt.updated" as const,
                  threadId,
                  runId: queuedRun.id,
                  nodeId: rootNode.id,
                  providerInstanceId: queuedRun.providerInstanceId,
                  occurredAt: now,
                  payload: attempt,
                },
                {
                  type: "node.updated" as const,
                  threadId,
                  runId: queuedRun.id,
                  nodeId: rootNode.id,
                  providerInstanceId: queuedRun.providerInstanceId,
                  occurredAt: now,
                  payload: rootNode,
                },
              ]
            : []),
          ...(selectionChanged
            ? [
                {
                  type:
                    queuedRun.providerInstanceId === projection.thread.providerInstanceId
                      ? ("thread.model-selection-updated" as const)
                      : ("thread.provider-switched" as const),
                  threadId,
                  providerInstanceId: queuedRun.providerInstanceId,
                  occurredAt: now,
                  payload: {
                    ...projection.thread,
                    providerInstanceId: queuedRun.providerInstanceId,
                    modelSelection: queuedRun.modelSelection,
                    // A queued run carries no command; its message says who sent it.
                    ...launchFallbackFields(
                      projection.thread,
                      queuedRun.modelSelection,
                      queuedMessage.creationSource === "server",
                    ),
                    updatedAt: now,
                  },
                },
              ]
            : []),
          ...(handoff === null || transferId === null || latestHandoffRun === undefined
            ? []
            : [
                {
                  type: "context-transfer.created" as const,
                  threadId,
                  runId: queuedRun.id,
                  providerInstanceId: queuedRun.providerInstanceId,
                  occurredAt: now,
                  payload: {
                    id: transferId,
                    type: "provider_handoff" as const,
                    sourceThreadId: threadId,
                    targetThreadId: threadId,
                    sourcePoint: contextSourcePointForRun(projection, latestHandoffRun),
                    basePoint:
                      needsFullContext || targetLastCompletedRun === undefined
                        ? null
                        : contextSourcePointForRun(projection, targetLastCompletedRun),
                    sourceProviderInstanceId: latestHandoffRun.providerInstanceId,
                    targetProviderInstanceId: queuedRun.providerInstanceId,
                    targetRunId: queuedRun.id,
                    status: "consumed" as const,
                    resolution: {
                      strategy: needsFullContext
                        ? ("portable_context" as const)
                        : ("delta_context" as const),
                      contextHandoffId: handoff.id,
                    },
                    createdBy: queuedMessage.createdBy,
                    error: null,
                    createdAt: now,
                    updatedAt: now,
                    consumedAt: now,
                  },
                },
                {
                  type: "context-handoff.updated" as const,
                  threadId,
                  runId: queuedRun.id,
                  providerInstanceId: queuedRun.providerInstanceId,
                  occurredAt: now,
                  payload: handoff,
                },
              ]),
          ...(legacyImportRecoveryHandoff === null
            ? []
            : [
                {
                  type: "context-handoff.updated" as const,
                  threadId,
                  runId: queuedRun.id,
                  providerInstanceId: queuedRun.providerInstanceId,
                  occurredAt: now,
                  payload: legacyImportRecoveryHandoff,
                },
              ]),
          ...(handoffTurnItem === null
            ? []
            : [
                {
                  type: "turn-item.updated" as const,
                  threadId,
                  runId: queuedRun.id,
                  nodeId: rootNodeId,
                  providerInstanceId: queuedRun.providerInstanceId,
                  occurredAt: now,
                  payload: handoffTurnItem,
                },
              ]),
          ...sessionsToDetach.map((session) => ({
            type: "provider-session.detached" as const,
            threadId,
            driver: session.driver,
            providerInstanceId: session.providerInstanceId,
            occurredAt: now,
            payload: {
              providerSessionId: session.id,
              detachedAt: now,
              reason: "Provider or model selection changed.",
            },
          })),
          ...checkpointEvents,
          {
            type: "provider-thread.updated",
            threadId,
            providerInstanceId: queuedRun.providerInstanceId,
            occurredAt: now,
            payload: providerThread,
          },
          // A Steer now the provider never took left the message on the turn it
          // targeted; it is delivered here instead, so it moves back with the run.
          ...(queuedMessage.runId === queuedRun.id
            ? []
            : [
                {
                  type: "message.updated" as const,
                  threadId,
                  runId: queuedRun.id,
                  nodeId: rootNodeId,
                  providerInstanceId: queuedRun.providerInstanceId,
                  occurredAt: now,
                  payload: {
                    ...queuedMessage,
                    runId: queuedRun.id,
                    nodeId: rootNodeId,
                    updatedAt: now,
                  },
                },
              ]),
          {
            type: "turn-item.updated",
            threadId,
            runId: queuedRun.id,
            nodeId: rootNodeId,
            providerInstanceId: queuedRun.providerInstanceId,
            occurredAt: now,
            payload: notificationTurnItem(userTurnItem, queuedMessage, projection.subagents),
          },
          {
            type: "run.updated",
            threadId,
            runId: queuedRun.id,
            nodeId: rootNodeId,
            providerInstanceId: queuedRun.providerInstanceId,
            occurredAt: now,
            payload: startingRun,
          },
        ],
        [
          ...sessionsToDetach.map((session) => ({
            id: `effect:${commandId}:provider-session.detach:${session.id}`,
            commandId,
            threadId,
            request: {
              type: "provider-session.detach" as const,
              providerSessionId: session.id,
              detail: "Provider or model selection changed.",
            },
          })),
          {
            id: `effect:${commandId}:provider-turn.start:${queuedRun.id}`,
            commandId,
            threadId,
            request: { type: "provider-turn.start", runId: queuedRun.id },
          },
        ],
      );
    }).pipe(Effect.catch((cause) => failQueuedRunStart(threadId, cause)));

  // Under load a resumed provider can time out before taking the prompt; the restart still owes the turn.
  const retryContinuationStart = Effect.fn("Orchestrator.retryContinuationStart")(function* (
    threadId: ThreadId,
    runId: RunId,
  ) {
    const projection = yield* projectionStore.getThreadRecords(
      threadId,
      ["runs", "providerTurns", "turnItems"],
      { turnItemTypes: ["error"], turnItemRunIds: [runId] },
    );
    const run = projection.runs.find((candidate) => candidate.id === runId);
    if (run === undefined) return;
    const delayMs = continuationStartRetryDelayMs(run, projection);
    if (delayMs === undefined) return;
    const commandId = CommandId.make(`command:restart-continuation-retry:${run.id}`);
    yield* writeSystemEvents(
      [],
      [
        {
          id: `effect:restart-continuation:${run.id}`,
          commandId,
          threadId,
          request: { type: "provider-runtime.continue", sourceRunId: run.id },
          availableAt: DateTime.add(yield* DateTime.now, { milliseconds: delayMs }),
        },
      ],
    );
  });

  // A hold waits for a person to review what they queued. Nobody reviews messages from agents,
  // the server or scheduled tasks, so a later completed run releases those unless it was stopped.
  const releaseUnattendedHolds = Effect.fn("Orchestrator.releaseUnattendedHolds")(function* (
    threadId: ThreadId,
    completedRunId: RunId,
  ) {
    const held = yield* projectionStore.getHeldQueuedRuns(threadId);
    // Maintenance and notification turns can finish without anyone continuing
    // the parked work. Only a deliberate send or queue resume releases it.
    if (held.length === 0 || hasResolutionHold(held)) return;
    const projection = yield* projectionStore.getThreadRecords(
      threadId,
      ["runs", "messages", "turnItems"],
      {
        messageIds: held.map((run) => run.userMessageId),
        turnItemTypes: ["run_interrupt_request"],
        turnItemRunIds: [completedRunId],
      },
    );
    // Only the newest run completing shows the thread moved past the hold; a late or
    // bookkeeping update to an older run, overtaken by a failure or Stop, does not.
    if (
      latestExecutedRun(projection.runs)?.id !== completedRunId ||
      projection.turnItems.length > 0 ||
      worktreeSetupPending(projection)
    )
      return;
    const unattended = new Set(
      projection.messages
        .filter((message) => message.createdBy !== "user" || message.scheduledTaskId !== undefined)
        .map((message) => message.id),
    );
    const released = held.filter((run) => unattended.has(run.userMessageId));
    if (released.length === 0) return;
    const now = yield* DateTime.now;
    yield* writeSystemEvents(
      released.map((run) => ({
        type: "run.updated" as const,
        threadId,
        runId: run.id,
        providerInstanceId: run.providerInstanceId,
        occurredAt: now,
        payload: releaseHold(run),
      })),
    );
  });

  const resumeQueuedRuns = Effect.gen(function* () {
    const threadIds = yield* projectionStore.getRecoveryThreadIds("queued-runs");
    let resumed = 0;
    for (const threadId of threadIds) {
      const resumedThread = yield* Effect.gen(function* () {
        if (!(yield* projectionStore.canStartQueuedRun(threadId))) return false;
        yield* threadDispatch.withLock(threadId, startNextQueuedRun(threadId));
        return true;
      }).pipe(
        Effect.catch((cause) =>
          Effect.logWarning("Failed to resume queued V2 run after recovery", {
            threadId,
            cause,
          }).pipe(Effect.as(false)),
        ),
      );
      if (resumedThread) {
        resumed += 1;
      }
    }
    return resumed;
  }).pipe(
    Effect.mapError(
      (cause) =>
        new OrchestratorDispatchError({
          commandId: CommandId.make("command:system:resume-queued-runs"),
          commandType: "message.dispatch",
          cause,
        }),
    ),
  );

  const dispatchDelegatedTaskCompletionDeliveryResolution = (
    command: Extract<
      OrchestrationV2Command,
      {
        readonly type:
          | "delegated_task.completion-delivery.acknowledge"
          | "delegated_task.completion-delivery.dispose";
      }
    >,
    events: Ref.Ref<Array<OrchestrationV2DomainEvent>>,
  ) =>
    Effect.gen(function* () {
      const projection = yield* projectionStore
        .getThreadRecords(
          command.parentThreadId,
          ["subagents", "runs", "messages", "nodes", "attempts", "turnItems", "contextTransfers"],
          { turnItemTypes: [], messageRoles: ["user"], subagentOrigin: "app_owned" },
        )
        .pipe(
          Effect.mapError(
            (cause) =>
              new OrchestratorProjectionError({
                threadId: command.parentThreadId,
                cause,
              }),
          ),
        );
      const task = projection.subagents.find(
        (candidate) => candidate.id === command.taskId && candidate.origin === "app_owned",
      );
      if (task === undefined) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Delegated task ${command.taskId} is not an app-owned task of thread ${command.parentThreadId}.`,
        });
      }
      const state =
        command.type === "delegated_task.completion-delivery.acknowledge"
          ? "acknowledged"
          : "disposed";
      const now = yield* DateTime.now;
      const emitEvent = emit(events, command);
      // task_status and studio_thread_read use distinct command IDs, so two
      // valid observations can race after their read preflight. Re-emit the
      // existing task row so the second dispatch is a successful idempotent
      // no-op rather than "already acknowledged/disposed" or empty-events.
      const observedResultIsStale =
        command.type === "delegated_task.completion-delivery.acknowledge" &&
        command.expectedResultContextTransferId !== undefined &&
        (projection.contextTransfers.findLast(
          (transfer) =>
            transfer.type === "subagent_result" &&
            transfer.sourceThreadId === task.childThreadId &&
            transfer.targetThreadId === command.parentThreadId,
        )?.id ?? null) !== command.expectedResultContextTransferId;
      if (
        observedResultIsStale ||
        task.completionDelivery?.state === state ||
        (command.type === "delegated_task.completion-delivery.acknowledge" &&
          task.completionDelivery?.state === "disposed")
      ) {
        yield* emitEvent({
          type: "subagent.updated",
          threadId: command.parentThreadId,
          ...(task.runId === null ? {} : { runId: task.runId }),
          nodeId: task.id,
          driver: task.driver,
          providerInstanceId: task.providerInstanceId,
          occurredAt: now,
          payload: task,
        });
        return;
      }
      const updatedTask: OrchestrationV2Subagent = {
        ...task,
        completionDelivery: {
          state,
          observedByRunId:
            command.type === "delegated_task.completion-delivery.acknowledge"
              ? command.observedByRunId
              : null,
        },
        updatedAt: now,
      };
      yield* emitEvent({
        type: "subagent.updated",
        threadId: command.parentThreadId,
        ...(task.runId === null ? {} : { runId: task.runId }),
        nodeId: task.id,
        driver: task.driver,
        providerInstanceId: task.providerInstanceId,
        occurredAt: now,
        payload: updatedTask,
      });

      const parentRun =
        task.runId === null
          ? undefined
          : projection.runs.find((candidate) => candidate.id === task.runId);
      const cohort = parentRun?.delegatedCompletion;
      const delivery = cohort?.delivery;
      if (
        parentRun === undefined ||
        cohort === undefined ||
        delivery === null ||
        delivery === undefined
      ) {
        return;
      }
      if (!delivery.taskIds.includes(task.id)) {
        return;
      }

      const remainingTaskIds = delivery.taskIds.filter((taskId) => taskId !== task.id);
      const deliveryRun = completionDeliveryRun(projection, delivery);
      const clearDelivery =
        remainingTaskIds.length === 0 &&
        (deliveryRun === undefined || deliveryRun.status === "queued");
      const updatedCohort: OrchestrationV2DelegatedCompletionCohort = {
        ...cohort,
        delivery: clearDelivery
          ? null
          : {
              ...delivery,
              taskIds: remainingTaskIds,
            },
      };
      yield* emitEvent({
        type: "run.updated",
        threadId: command.parentThreadId,
        runId: parentRun.id,
        ...(parentRun.rootNodeId === null ? {} : { nodeId: parentRun.rootNodeId }),
        providerInstanceId: parentRun.providerInstanceId,
        occurredAt: now,
        payload: {
          ...parentRun,
          delegatedCompletion: updatedCohort,
        },
      });

      if (deliveryRun?.status === "queued") {
        if (remainingTaskIds.length === 0) {
          yield* emitQueuedRunCancellation({
            command,
            events,
            projection,
            run: deliveryRun,
            now,
          });
          return;
        }
        const message = completionDeliveryMessage(projection, delivery);
        if (message !== undefined) {
          yield* emitEvent({
            type: "message.updated",
            threadId: command.parentThreadId,
            runId: deliveryRun.id,
            ...(deliveryRun.rootNodeId === null ? {} : { nodeId: deliveryRun.rootNodeId }),
            providerInstanceId: deliveryRun.providerInstanceId,
            occurredAt: now,
            payload: {
              ...message,
              text: delegatedCompletionWakeText(remainingTaskIds, projection.subagents),
              delegatedCompletion: {
                parentRunId: parentRun.id,
                generation: delivery.generation,
                taskIds: remainingTaskIds,
              },
              updatedAt: now,
            },
          });
        }
      }
    });

  const disposeDelegatedCompletionCohort = (input: {
    readonly command: OrchestrationV2ServerCommand;
    readonly events: Ref.Ref<Array<OrchestrationV2DomainEvent>>;
    readonly projection: Pick<
      OrchestrationV2ThreadProjection,
      "runs" | "subagents" | "messages" | "nodes" | "attempts"
    >;
    readonly parentRunId: RunId;
    readonly disposition: "stopped" | "disposed";
    readonly now: DateTime.Utc;
    readonly cancelQueuedDelivery?: boolean;
  }) =>
    Effect.gen(function* () {
      const parentRun = input.projection.runs.find(
        (candidate) => candidate.id === input.parentRunId,
      );
      if (parentRun === undefined) {
        return;
      }
      const cohort = parentRun.delegatedCompletion;
      const tasks = input.projection.subagents.filter(
        (candidate) => candidate.origin === "app_owned" && candidate.runId === input.parentRunId,
      );
      if (cohort === undefined && tasks.length === 0) {
        return;
      }
      const emitEvent = emit(input.events, input.command);
      const nextDisposition = cohort?.disposition === "disposed" ? "disposed" : input.disposition;
      const nextCohort = {
        disposition: nextDisposition,
        nextGeneration: cohort?.nextGeneration ?? 1,
        delivery: null,
      } as const;
      yield* emitEvent({
        type: "run.updated",
        threadId: parentRun.threadId,
        runId: parentRun.id,
        ...(parentRun.rootNodeId === null ? {} : { nodeId: parentRun.rootNodeId }),
        providerInstanceId: parentRun.providerInstanceId,
        occurredAt: input.now,
        payload: {
          ...parentRun,
          delegatedCompletion: nextCohort,
        },
      });
      for (const task of tasks) {
        if (
          task.completionDelivery?.state === "acknowledged" ||
          task.completionDelivery?.state === "delivered" ||
          task.completionDelivery?.state === "disposed"
        ) {
          continue;
        }
        yield* emitEvent({
          type: "subagent.updated",
          threadId: parentRun.threadId,
          ...(task.runId === null ? {} : { runId: task.runId }),
          nodeId: task.id,
          driver: task.driver,
          providerInstanceId: task.providerInstanceId,
          occurredAt: input.now,
          payload: {
            ...task,
            completionDelivery: {
              state: "disposed",
              observedByRunId: null,
            },
            updatedAt: input.now,
          },
        });
      }
      const deliveryRun = completionDeliveryRun(input.projection, cohort?.delivery ?? null);
      if (input.cancelQueuedDelivery !== false && deliveryRun?.status === "queued") {
        yield* emitQueuedRunCancellation({
          command: input.command,
          events: input.events,
          projection: input.projection,
          run: deliveryRun,
          now: input.now,
        });
      }
    });

  const disposeAllDelegatedCompletionCohorts = (input: {
    readonly command: OrchestrationV2ServerCommand;
    readonly events: Ref.Ref<Array<OrchestrationV2DomainEvent>>;
    readonly projection: Pick<
      OrchestrationV2ThreadProjection,
      "runs" | "subagents" | "messages" | "nodes" | "attempts"
    >;
    readonly now: DateTime.Utc;
    readonly cancelQueuedDelivery?: boolean;
  }) =>
    Effect.forEach(
      Array.from(
        new Set([
          ...input.projection.runs
            .filter((run) => run.delegatedCompletion !== undefined)
            .map((run) => run.id),
          ...input.projection.subagents
            .filter((task) => task.origin === "app_owned" && task.runId !== null)
            .map((task) => task.runId!),
        ]),
      ),
      (parentRunId) =>
        disposeDelegatedCompletionCohort({
          ...input,
          parentRunId,
          disposition: "disposed",
        }),
      { concurrency: 1, discard: true },
    );

  const dispatchThreadCreate = Effect.fn("orchestrationV2.dispatch.threadCreate")(function* (
    command: Extract<OrchestrationV2ServerCommand, { readonly type: "thread.create" }>,
    events: Ref.Ref<Array<OrchestrationV2DomainEvent>>,
  ) {
    yield* Effect.annotateCurrentSpan({
      "orchestration_v2.command_id": command.commandId,
      "orchestration_v2.command_type": command.type,
      "orchestration_v2.thread_id": command.threadId,
      "orchestration_v2.driver": command.modelSelection.instanceId,
    });

    const runtimeMode = yield* creationRuntimeMode(command, command.projectId, command.runtimeMode);
    yield* refuseAboveDispatchModeLimit(command, command.threadId, {
      runtimeMode,
      interactionMode: command.interactionMode,
    });
    yield* refuseNewThreadByTeamRules(
      command,
      command.threadId,
      runtimeMode,
      command.modelSelection,
      command.origin?.carried,
      { projectId: command.projectId, worktreePath: command.worktreePath },
    );
    const now = yield* DateTime.now;
    const emitEvent = emit(events, command);
    const thread: OrchestrationV2AppThread = {
      createdBy: command.createdBy,
      creationSource: command.creationSource,
      id: command.threadId,
      projectId: command.projectId,
      title: command.title,
      providerInstanceId: command.modelSelection.instanceId,
      modelSelection: command.modelSelection,
      runtimeMode,
      interactionMode: command.interactionMode,
      branch: command.branch,
      worktreePath: command.worktreePath,
      ...(command.routing === undefined ? {} : { routing: command.routing }),
      ...(command.launchFallbackFrom == null
        ? {}
        : { launchFallbackFrom: command.launchFallbackFrom }),
      ...(command.origin === undefined ? {} : { origin: command.origin }),
      ...(command.reviewOf === undefined ? {} : { reviewOf: command.reviewOf }),
      activeProviderThreadId: null,
      lineage: {
        parentThreadId: null,
        relationshipToParent: null,
        rootThreadId: command.threadId,
      },
      forkedFrom: null,
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
      settledOverride: null,
      settledAt: null,
      snoozedUntil: null,
      snoozedAt: null,
      lastVisitedAt: null,
      deletedAt: null,
    };

    yield* emitEvent({
      type: "thread.created",
      threadId: command.threadId,
      providerInstanceId: command.modelSelection.instanceId,
      occurredAt: now,
      payload: withCreationRaise(thread),
    });
    if (command.importedNativeThread !== undefined) {
      yield* emitEvent({
        type: "provider-thread.updated",
        threadId: command.threadId,
        driver: command.importedNativeThread.ref.driver,
        providerInstanceId: command.modelSelection.instanceId,
        occurredAt: now,
        payload: {
          id: idAllocator.derive.providerThread({
            driver: command.importedNativeThread.ref.driver,
            providerInstanceId: command.modelSelection.instanceId,
            nativeThreadId: command.importedNativeThread.ref.nativeId,
          }),
          driver: command.importedNativeThread.ref.driver,
          providerInstanceId: command.modelSelection.instanceId,
          providerSessionId: null,
          appThreadId: command.threadId,
          ownerNodeId: null,
          nativeThreadRef: command.importedNativeThread.ref,
          nativeConversationHeadRef: null,
          status: "not_loaded",
          firstRunOrdinal: null,
          lastRunOrdinal: null,
          handoffIds: [],
          forkedFrom: null,
          contextUsage: null,
          nativeMetadata: command.importedNativeThread.metadata ?? null,
          createdAt: now,
          updatedAt: now,
        },
      });
    }
  });

  const dispatchThreadVisit = Effect.fn("orchestrationV2.dispatch.threadVisit")(function* (
    command: Extract<OrchestrationV2Command, { readonly type: "thread.visit" }>,
    events: Ref.Ref<Array<OrchestrationV2DomainEvent>>,
  ) {
    const thread = yield* projectionStore
      .getThread(command.threadId)
      .pipe(
        Effect.mapError(
          (cause) => new OrchestratorProjectionError({ threadId: command.threadId, cause }),
        ),
      );
    if (thread.deletedAt !== null) {
      return yield* new OrchestratorDispatchError({
        commandId: command.commandId,
        commandType: command.type,
        cause: `Thread ${command.threadId} is deleted.`,
      });
    }
    const visitedAt = DateTime.make(command.visitedAt);
    if (Option.isNone(visitedAt)) {
      return yield* new OrchestratorDispatchError({
        commandId: command.commandId,
        commandType: command.type,
        cause: `Thread ${command.threadId} visit time ${command.visitedAt} is not a valid timestamp.`,
      });
    }
    const movesForward =
      thread.lastVisitedAt === null ||
      DateTime.toEpochMillis(visitedAt.value) > DateTime.toEpochMillis(thread.lastVisitedAt);
    // Viewing a thread changes read state only. Loading its transcript (or
    // bumping updatedAt) makes a routine read receipt scale with its history.
    yield* emit(
      events,
      command,
    )({
      type: "thread.visited",
      threadId: command.threadId,
      providerInstanceId: thread.providerInstanceId,
      occurredAt: yield* DateTime.now,
      payload: movesForward ? { ...thread, lastVisitedAt: visitedAt.value } : thread,
    });
  });

  // Checked under the thread lock: the watch or the thread can change while the host is read.
  // The watch is recorded first so the wake's own thread events carry it.
  const dispatchPullRequestWatchSync = Effect.fn("orchestrationV2.dispatch.pullRequestWatchSync")(
    function* (
      command: Extract<
        OrchestrationV2ServerCommand,
        { readonly type: "thread.pull-request-watch.sync" }
      >,
      events: Ref.Ref<Array<OrchestrationV2DomainEvent>>,
      effects: Ref.Ref<Array<PendingOrchestrationEffectV2>>,
    ) {
      // A wake queues a turn, which a service update hold refuses like any message.
      // Nothing is recorded, so the first sweep after the update wakes the thread again.
      if (command.wake !== undefined) {
        yield* updateHold.refuse(command.type).pipe(
          Effect.mapError(
            (cause) =>
              new OrchestratorDispatchError({
                commandId: command.commandId,
                commandType: command.type,
                cause,
              }),
          ),
        );
      }
      const thread = yield* projectionStore
        .getThread(command.threadId)
        .pipe(
          Effect.mapError(
            (cause) => new OrchestratorProjectionError({ threadId: command.threadId, cause }),
          ),
        );
      const key = normalizeThreadPullRequestKey(command);
      const link = threadPullRequestsOf(thread).find(
        (candidate) =>
          candidate.source !== "stack-dismissed" && threadPullRequestKeysEqual(candidate, key),
      );
      // Same rule as a direct message.dispatch: a provider-native subagent takes no messages.
      const inactive =
        thread.archivedAt !== null ||
        thread.settledOverride === "settled" ||
        thread.settledAt !== null ||
        isProviderNativeSubagentThread(thread);
      if (link?.watch?.startedAt !== command.startedAt || (command.wake && inactive)) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: "The pull request watch ended or its thread settled while it was read.",
        });
      }
      if (
        command.finishMergedDelivery &&
        (link === undefined ||
          command.watch !== null ||
          mergedWatchDisposition(link, threadPullRequestsOf(thread)) !== "close-increment")
      ) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: "The watched delivery changed while its closure was being checked.",
        });
      }
      yield* dispatchThreadMutation(command, events, effects);
      if (command.wake === undefined) return;
      yield* dispatchMessage(
        {
          type: "message.dispatch",
          commandId: command.commandId,
          threadId: command.threadId,
          messageId: command.wake.messageId,
          text: command.wake.text,
          notification: command.wake.notification,
          attachments: [],
          dispatchMode: { type: "queue_after_active" },
          createdBy: "agent",
          creationSource: "server",
        },
        events,
        effects,
      );
    },
  );

  const dispatchThreadMutation = Effect.fn("orchestrationV2.dispatch.threadMutation")(function* (
    command: Extract<
      OrchestrationV2ServerCommand,
      {
        readonly type:
          | "thread.archive"
          | "thread.unarchive"
          | "thread.settle"
          | "thread.unsettle"
          | "thread.snooze"
          | "thread.unsnooze"
          | "thread.auto-settle.set"
          | "thread.pin"
          | "thread.unpin"
          | "thread.pin.reorder"
          | "thread.active.reorder"
          | "thread.mark-unread"
          | "thread.metadata.update"
          | "thread.pull-request.link"
          | "thread.pull-request.unlink"
          | "thread.pull-request-link.sync"
          | "thread.pull-request.watch"
          | "thread.pull-request-watch.sync"
          | "thread.pull-request.sync"
          | "thread.title.regeneration.complete"
          | "thread.runtime-mode.set"
          | "thread.interaction-mode.set"
          | "thread.model-selection.set"
          | "thread.advisor-mode.set"
          | "thread.review-mode.set"
          | "provider.switch";
      }
    >,
    events: Ref.Ref<Array<OrchestrationV2DomainEvent>>,
    effects: Ref.Ref<Array<PendingOrchestrationEffectV2>>,
    /** Fields a composite command sets in the same event (a move archives with its link). */
    extra?: Partial<Pick<OrchestrationV2AppThread, "movedTo" | "lifecycleReceipt">>,
  ) {
    const thread = yield* projectionStore
      .getThread(command.threadId)
      .pipe(
        Effect.mapError(
          (cause) => new OrchestratorProjectionError({ threadId: command.threadId, cause }),
        ),
      );
    if (thread.deletedAt !== null) {
      return yield* new OrchestratorDispatchError({
        commandId: command.commandId,
        commandType: command.type,
        cause: `Thread ${command.threadId} is deleted.`,
      });
    }
    // A move planned from one selection never replaces another: a pick that
    // landed after the plan wins (1089).
    if (
      command.type === "thread.model-selection.set" &&
      command.expectedModelSelection !== undefined &&
      !modelSelectionsEqual(thread.modelSelection, command.expectedModelSelection)
    )
      return yield* new OrchestratorDispatchError({
        commandId: command.commandId,
        commandType: command.type,
        cause: "The thread's model changed since this move was planned.",
      });
    if (command.type === "thread.model-selection.set" && command.expectedReturnRunId) {
      const shell = yield* projectionStore
        .getThreadShell(thread.id)
        .pipe(mapDispatchError(command));
      if (
        !shell ||
        shell.latestRunId !== command.expectedReturnRunId ||
        shell.activeRunId !== null ||
        shell.activityRunStatus != null ||
        (command.expectedReturnUpdatedAtMs !== undefined &&
          DateTime.toEpochMillis(thread.updatedAt) !== command.expectedReturnUpdatedAtMs) ||
        thread.settledOverride === "settled" ||
        thread.archivedAt !== null ||
        (yield* stopHoldsLimitResume(command, { thread }, command.expectedReturnRunId))
      ) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: "The thread changed while checking its original model.",
        });
      }
    }
    // The move before the limit (1089) is judged again here, on the thread as
    // it is when the move lands: the sweep's checks run before this command
    // is applied, and a Stop or a new turn can land in between.
    if (
      command.type === "thread.model-selection.set" &&
      command.commandId.startsWith(LIMIT_PRESWITCH_COMMAND_PREFIX)
    ) {
      const refusal = yield* preswitchRefusal(command, thread);
      if (refusal !== null)
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: refusal,
        });
    }
    if (
      command.type === "thread.pull-request.watch" &&
      command.watching &&
      isProviderNativeSubagentThread(thread)
    ) {
      return yield* new OrchestratorSubagentThreadReadOnlyError({
        commandId: command.commandId,
        threadId: command.threadId,
      });
    }
    if (
      command.type === "thread.pull-request.watch" &&
      command.watching &&
      (thread.settledOverride === "settled" ||
        thread.settledAt !== null ||
        thread.archivedAt !== null)
    ) {
      return yield* new OrchestratorDispatchError({
        commandId: command.commandId,
        commandType: command.type,
        cause: `Thread ${command.threadId} is settled or archived and cannot watch pull requests.`,
      });
    }
    // A subagent or delegated task reports to its parent thread, which owns the pull request.
    // Its own watch would wake it on every change of a PR it was not asked to babysit. A
    // coordinator's worker owns its pull requests and watches them itself.
    if (
      command.type === "thread.pull-request.watch" &&
      command.watching &&
      defersPullRequestWatchToParent(thread)
    ) {
      return yield* new OrchestratorDispatchError({
        commandId: command.commandId,
        commandType: command.type,
        cause: `Thread ${command.threadId} is a subagent; its parent thread watches pull requests.`,
      });
    }
    // Only the agent's watch_pull_request links as "agent". A call that raced a Stop may land
    // after its run ended, so the latest run that executed decides. A user can still watch.
    if (
      command.type === "thread.pull-request.watch" &&
      command.watching &&
      command.link?.source === "agent"
    ) {
      const { runs } = yield* projectionStore
        .getThreadRecords(command.threadId, ["runs"])
        .pipe(mapDispatchError(command));
      const latest = latestExecutedRun(runs);
      if (latest !== null && (yield* stopReachedRun(command, command.threadId, latest.id))) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Thread ${command.threadId} was stopped.`,
        });
      }
    }
    if (
      command.type === "thread.metadata.update" &&
      command.expectedWorktreePath !== undefined &&
      command.expectedWorktreePath !== thread.worktreePath
    ) {
      return yield* new OrchestratorDispatchError({
        commandId: command.commandId,
        commandType: command.type,
        cause: `Thread ${command.threadId} worktree changed before the metadata update could be applied.`,
      });
    }
    if (command.type === "thread.metadata.update" && command.expectedEmpty === true) {
      const records = yield* projectionStore
        .getThreadRecords(command.threadId, ["runs"])
        .pipe(mapDispatchError(command));
      const messageCount = yield* projectionStore
        .getMessageCount(command.threadId)
        .pipe(mapDispatchError(command));
      if (messageCount > 0 || records.runs.length > 0)
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Thread ${command.threadId} is no longer empty.`,
        });
    }
    if (
      command.type === "thread.pull-request.watch" &&
      command.watching &&
      thread.movedTo != null
    ) {
      return yield* new OrchestratorDispatchError({
        commandId: command.commandId,
        commandType: command.type,
        cause:
          thread.movedTo.kind === "handoff"
            ? "This thread continues on another machine, which watches its pull requests now."
            : "This thread moved to another project, so it no longer watches pull requests.",
      });
    }
    if (command.type === "thread.archive" && thread.archivedAt !== null) {
      return yield* new OrchestratorDispatchError({
        commandId: command.commandId,
        commandType: command.type,
        cause: `Thread ${command.threadId} is already archived.`,
      });
    }
    if (command.type === "thread.unarchive" && thread.archivedAt === null) {
      return yield* new OrchestratorDispatchError({
        commandId: command.commandId,
        commandType: command.type,
        cause: `Thread ${command.threadId} is not archived.`,
      });
    }
    if (
      (command.type === "thread.settle" ||
        command.type === "thread.unsettle" ||
        command.type === "thread.snooze" ||
        command.type === "thread.unsnooze" ||
        command.type === "thread.auto-settle.set" ||
        command.type === "thread.pin" ||
        command.type === "thread.unpin" ||
        command.type === "thread.pin.reorder" ||
        command.type === "thread.active.reorder" ||
        command.type === "thread.pull-request.sync") &&
      thread.archivedAt !== null
    ) {
      return yield* new OrchestratorDispatchError({
        commandId: command.commandId,
        commandType: command.type,
        cause: `Thread ${command.threadId} is archived.`,
      });
    }
    // Only pinned threads have a slot in the arranged order. Rejecting
    // (rather than silently pinning) keeps a raced reorder-after-unpin from
    // resurrecting a pin the user just cleared.
    if (command.type === "thread.pin.reorder" && thread.pinnedAt == null) {
      return yield* new OrchestratorDispatchError({
        commandId: command.commandId,
        commandType: command.type,
        cause: `Thread ${command.threadId} is not pinned and cannot be reordered.`,
      });
    }
    if (
      command.type === "thread.active.reorder" &&
      (thread.pinnedAt != null || thread.settledOverride === "settled")
    ) {
      return yield* new OrchestratorDispatchError({
        commandId: command.commandId,
        commandType: command.type,
        cause: `Thread ${command.threadId} is not active and cannot be reordered.`,
      });
    }
    if (command.type === "thread.pull-request.sync") {
      const project = yield* projects.get(command.projectId).pipe(mapDispatchError(command));
      const currentSequence = yield* eventSink.latestSequence({ threadId: command.threadId }).pipe(
        Effect.mapError(
          (cause) =>
            new OrchestratorProjectionError({
              threadId: command.threadId,
              cause,
            }),
        ),
      );
      if (
        Option.isNone(project) ||
        project.value.deletedAt !== null ||
        project.value.workspaceRoot !== command.expected.workspaceRoot ||
        currentSequence > command.snapshotSequence ||
        thread.projectId !== command.projectId ||
        thread.branch !== command.expected.branch ||
        thread.worktreePath !== command.expected.worktreePath ||
        !threadPullRequestLinksEqual(
          thread.linkedPullRequest ?? null,
          command.expected.linkedPullRequest,
        ) ||
        !threadPullRequestLinksEqual(
          thread.branchPullRequest ?? null,
          command.expected.branchPullRequest,
        )
      ) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Thread ${command.threadId} changed before pull request discovery.`,
        });
      }
    }
    if (command.type === "thread.settle") {
      // Shared by direct, automatic, deferred and independently verified delivery.
      // A source milestone never erases the broader goal, even after a new run.
      const goalReceipt = extra?.lifecycleReceipt ?? thread.lifecycleReceipt;
      const pendingGoal = pendingLifecycleGoalObligations(
        goalReceipt?.goal,
        DateTime.toEpochMillis(yield* DateTime.now),
        Date.parse(goalReceipt?.recordedAt ?? ""),
      );
      if (pendingGoal.length > 0) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `The goal is still open: ${pendingGoal.map((item) => `${item.reason} (owner: ${item.owner})`).join("; ")}. Record verified completion evidence before resolving it.`,
        });
      }
      const projection = yield* loadProjectionForCommand(
        command,
        ["runs", "runtimeRequests", "messages"],
        {
          turnItemTypes: [],
          messageRoles: ["user"],
        },
      );
      // Queued notification and delegated-completion runs only wake the agent.
      // They are not user messages and are hidden from the queue UI, so they
      // must not block settling; they are cancelled below instead.
      const automaticMessageIds = new Set(
        projection.messages
          .filter(
            (message) =>
              message.notification !== undefined || message.delegatedCompletion !== undefined,
          )
          .map((message) => message.id),
      );
      const automaticQueuedRuns = projection.runs.filter(
        (run) => run.status === "queued" && automaticMessageIds.has(run.userMessageId),
      );
      // A usage limit keeps scheduled messages queued without a queueHeld
      // bit. Match the queue drain's decision under this same thread lock.
      // Only an explicit app Resolve may retain held work. Delivery receipts
      // and automatic settlement must still account for every pending run.
      const queued = projection.runs.filter(
        (run) => run.status === "queued" && !automaticMessageIds.has(run.userMessageId),
      );
      let retainQueue = false;
      if (command.directResolve && queued.length > 0) {
        retainQueue = queued.every((run) => run.queueHeld === true);
        if (!retainQueue) {
          const { turnItems, providerSessions } = yield* loadProjectionForCommand(
            command,
            ["turnItems", "providerSessions"],
            { turnItemTypes: ["error"] },
          );
          retainQueue = queueBlockedByLimit({
            thread,
            runs: projection.runs,
            turnItems,
            providerSessions,
          });
        }
      }
      const activeRuns = projection.runs.filter(
        (run) =>
          ["preparing", "starting", "running", "waiting"].includes(run.status) ||
          (!retainQueue && run.status === "queued" && !automaticMessageIds.has(run.userMessageId)),
      );
      const pendingRequests = projection.runtimeRequests.filter(
        (request) => request.status === "pending",
      );
      const blockingRequestExists = pendingRequests.some(
        (request) =>
          retainQueue ||
          request.kind !== "user_input" ||
          request.responseCapability.type !== "message",
      );
      if (activeRuns.length > 0 || blockingRequestExists) {
        const blockers = [
          ...(activeRuns.some((run) => run.status !== "queued") ? ["a turn is still running"] : []),
          ...(activeRuns.some((run) => run.status === "queued")
            ? ["a queued message has not started"]
            : []),
          ...(blockingRequestExists ? ["a request is waiting for an answer"] : []),
        ];
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `This thread can't be resolved yet: ${blockers.join(" and ")}. Stop it first, then resolve.`,
        });
      }

      if (retainQueue) {
        const now = yield* DateTime.now;
        for (const run of queued) {
          if (run.queueHeldForResolution && run.queueHeld && !run.queueHeldForRestart) continue;
          yield* emit(
            events,
            command,
          )({
            type: "run.updated",
            threadId: command.threadId,
            runId: run.id,
            providerInstanceId: run.providerInstanceId,
            occurredAt: now,
            payload: { ...holdForPerson(run), queueHeldForResolution: true },
          });
        }
      }

      // Message-capable async questions do not keep provider callbacks alive.
      // Resolve them in the settle transaction so a settled thread never has
      // an actionable question attached to it.
      for (const request of pendingRequests) {
        yield* dispatchRuntimeRequestRespond(
          {
            type: "runtime-request.respond",
            commandId: command.commandId,
            threadId: command.threadId,
            requestId: request.id,
            decision: "cancel",
            answeredBy: systemAnswerProvenance(),
          },
          events,
          effects,
        );
      }
      for (const run of automaticQueuedRuns) {
        yield* dispatchQueuedRunCancel(
          {
            type: "queued-run.cancel",
            commandId: command.commandId,
            threadId: command.threadId,
            runId: run.id,
          },
          events,
        );
      }
    }

    const needsProviderState =
      command.type === "thread.runtime-mode.set" ||
      command.type === "thread.model-selection.set" ||
      command.type === "provider.switch" ||
      command.type === "thread.archive" ||
      command.type === "thread.settle" ||
      (command.type === "thread.metadata.update" &&
        command.worktreePath !== undefined &&
        command.worktreePath !== thread.worktreePath);
    const providerContext = needsProviderState
      ? yield* projectionStore
          .getThreadProviderContext(
            command.threadId,
            command.type === "thread.model-selection.set" || command.type === "provider.switch"
              ? command.modelSelection.instanceId
              : undefined,
          )
          .pipe(mapDispatchError(command))
      : null;
    const providerSwitchPlan =
      command.type === "thread.model-selection.set" || command.type === "provider.switch"
        ? yield* Effect.gen(function* () {
            yield* providerAdapters.get(command.modelSelection.instanceId).pipe(
              Effect.mapError(
                (cause) =>
                  new OrchestratorProviderAdapterError({
                    commandId: command.commandId,
                    providerInstanceId: command.modelSelection.instanceId,
                    cause,
                  }),
              ),
            );
            return yield* providerSwitchService
              .plan({
                projection: providerContext!,
                targetModelSelection: command.modelSelection,
              })
              .pipe(mapDispatchError(command));
          })
        : null;

    const now = yield* DateTime.now;
    if (command.type === "thread.metadata.update" && command.limitAvailability) {
      const projection = yield* loadProjectionForCommand(
        command,
        ["runs", "runtimeRequests", "turnItems", "nodes"],
        { turnItemTypes: ["error"] },
      );
      const blocked = usageLimitBlockedRun(projection.runs, projection.turnItems, null);
      const observed =
        blocked?.id === command.limitAvailability.runId &&
        !isBlockingRuntimeRequest(projection, blocked.id)
          ? applyLimitObservation(thread, command, now)
          : null;
      yield* emit(
        events,
        command,
      )({
        type: "thread.metadata-updated",
        threadId: thread.id,
        occurredAt: now,
        payload: observed ? { ...observed, updatedAt: now } : thread,
      });
      return;
    }
    if (command.type === "thread.metadata.update" && command.limitRecovery != null) {
      const projection = yield* loadProjectionForCommand(
        command,
        ["runs", "runtimeRequests", "turnItems", "nodes"],
        { turnItemTypes: ["error"] },
      );
      const run = usageLimitBlockedRun(projection.runs, projection.turnItems, null);
      const failure = latestRootProviderFailure(run, projection.turnItems);
      const resetMs = Date.parse(command.limitRecovery.resetAt ?? "");
      if (
        command.limitRecovery.snooze === true &&
        (!Number.isFinite(resetMs) || resetMs <= DateTime.toEpochMillis(now))
      ) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: "The reset time has passed. Retry the thread manually.",
        });
      }
      if (
        thread.archivedAt !== null ||
        thread.settledOverride === "settled" ||
        run?.id !== command.limitRecovery.runId ||
        failure?.class !== "usage_limit" ||
        (failure.resetAt ?? null) !== command.limitRecovery.resetAt ||
        thread.providerInstanceId !== run.providerInstanceId ||
        // A question the next message answers, or one an earlier run left, holds nothing.
        isBlockingRuntimeRequest(projection, run.id)
      ) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: "The provider limit changed before recovery could be configured.",
        });
      }
    }
    let snoozedUntil: DateTime.Utc | null = null;
    if (command.type === "thread.snooze") {
      const projection = yield* loadProjectionForCommand(command, ["runs", "runtimeRequests"], {
        turnItemTypes: [],
      });
      const parsedSnoozedUntil = DateTime.make(command.snoozedUntil);
      if (
        Option.isNone(parsedSnoozedUntil) ||
        DateTime.toEpochMillis(parsedSnoozedUntil.value) <= DateTime.toEpochMillis(now)
      ) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Thread ${command.threadId} snooze wake time ${command.snoozedUntil} is not in the future.`,
        });
      }
      if (projection.runtimeRequests.some((request) => request.status === "pending")) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Thread ${command.threadId} has a pending approval or user-input request and cannot be snoozed.`,
        });
      }
      if (projection.runs.some((run) => run.status === "queued")) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Thread ${command.threadId} has a queued run and cannot be snoozed.`,
        });
      }
      snoozedUntil = parsedSnoozedUntil.value;
    }
    let markUnreadVisitedAt: DateTime.Utc | null = null;
    if (command.type === "thread.mark-unread") {
      const projection = yield* loadProjectionForCommand(command, ["runs"]);
      const latestRunCompletedAt = projection.runs.at(-1)?.completedAt ?? null;
      if (latestRunCompletedAt === null) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Thread ${command.threadId} has no completed run to mark unread.`,
        });
      }
      markUnreadVisitedAt = DateTime.subtract(latestRunCompletedAt, { milliseconds: 1 });
    }
    // The way back moves the thread home with no turn of its own. Queued sends
    // that took the fallback's model go home with it, held or not: left on
    // the fallback, the first to start would switch the thread straight back.
    const runsFollowingWayBack =
      command.type === "thread.model-selection.set" && isLimitWayBack(command.commandId)
        ? yield* Effect.gen(function* () {
            const { runs } = yield* loadProjectionForCommand(command, ["runs"]);
            const queued = runs.filter((run) => run.status === "queued");
            if (queued.length === 0) return [];
            const { messages } = yield* loadProjectionForCommand(command, ["messages"], {
              messageIds: queued.map((run) => run.userMessageId),
            });
            return inheritedRunsLeftOnPreviousSelection(
              { thread, runs: queued, messages },
              command.modelSelection,
            );
          })
        : [];
    // The cards waiting as the thread enters Full access, in persisted order (1550 AC-10).
    const pendingAtRaise =
      command.type !== "thread.runtime-mode.set"
        ? undefined
        : yield* pendingAtFullAccessRaise(projectionStore, thread, command.runtimeMode).pipe(
            Effect.mapError(() => new OrchestratorProjectionError({ threadId: command.threadId })),
          );
    const updatedThread: OrchestrationV2AppThread = (() => {
      switch (command.type) {
        case "thread.archive":
          // An archived thread takes no wakes, so its watches end like a settled thread's.
          return {
            ...thread,
            archivedAt: now,
            titleRegeneration: null,
            pullRequests: thread.pullRequests?.map((link) => withPullRequestWatch(link, undefined)),
            updatedAt: now,
          };
        case "thread.unarchive":
          return { ...thread, archivedAt: null, updatedAt: now };
        case "thread.settle": {
          // Settling is "I'm done with this": it clears a pin the same way it
          // parks the thread (mirrors the v1 decider's settle/pin exclusion).
          const wasPinned = thread.pinnedAt != null;
          const settledNote =
            command.note ??
            (thread.settledOverride === "settled" ? (thread.settledNote ?? null) : null);
          const alreadySettled =
            thread.settledOverride === "settled" &&
            thread.settledAt !== null &&
            !wasPinned &&
            settledNote === (thread.settledNote ?? null);
          return {
            ...thread,
            settledOverride: "settled",
            deferredResolution: null,
            settledNote,
            settledAt:
              thread.settledOverride === "settled" && thread.settledAt !== null && !wasPinned
                ? thread.settledAt
                : (command.settledAt ?? now),
            pullRequests: thread.pullRequests?.map((link) => withPullRequestWatch(link, undefined)),
            unsettledAt: null,
            pinnedAt: null,
            pinOrderKey: null,
            activeOrderKey: null,
            updatedAt: alreadySettled ? thread.updatedAt : now,
          };
        }
        case "thread.unsettle": {
          const alreadyPinnedActive = thread.settledOverride === "active";
          return {
            ...thread,
            settledOverride: "active",
            // Reopening invalidates turn acceptance, not recorded goal obligations.
            lifecycleReceipt: thread.lifecycleReceipt?.goal ? thread.lifecycleReceipt : null,
            lifecycleRevision: command.commandId,
            settledAt: null,
            settledNote: null,
            unsettledAt: alreadyPinnedActive ? (thread.unsettledAt ?? null) : now,
            updatedAt: alreadyPinnedActive ? thread.updatedAt : now,
          };
        }
        case "thread.snooze": {
          const sameWakeTime =
            thread.snoozedUntil != null &&
            snoozedUntil !== null &&
            DateTime.toEpochMillis(thread.snoozedUntil) === DateTime.toEpochMillis(snoozedUntil);
          const existingSnoozedAt = sameWakeTime ? (thread.snoozedAt ?? null) : null;
          return {
            ...thread,
            snoozedUntil,
            limitRecovery: thread.limitRecovery ? { ...thread.limitRecovery, snooze: false } : null,
            snoozedAt: existingSnoozedAt ?? now,
            updatedAt: existingSnoozedAt === null ? now : thread.updatedAt,
          };
        }
        case "thread.unsnooze": {
          const alreadyAwake = thread.snoozedUntil == null;
          return {
            ...thread,
            snoozedUntil: null,
            snoozedAt: null,
            updatedAt: alreadyAwake ? thread.updatedAt : now,
          };
        }
        case "thread.auto-settle.set": {
          const unchanged = command.enabled === (thread.autoSettleDisabledAt == null);
          return {
            ...thread,
            autoSettleDisabledAt: command.enabled ? null : (thread.autoSettleDisabledAt ?? now),
            updatedAt: unchanged ? thread.updatedAt : now,
          };
        }
        case "thread.pin": {
          // Pinning is a promotion: it clears the parked states rather than
          // silently outranking them — an explicit settle is un-settled and a
          // snooze's return ticket is spent (the thread is on top NOW).
          const alreadyPinned = thread.pinnedAt != null;
          const promotes = thread.settledOverride === "settled" || thread.snoozedUntil != null;
          return {
            ...thread,
            pinnedAt: alreadyPinned ? thread.pinnedAt : now,
            // A fresh pin takes the client's slot in the arranged order; on a
            // re-pin the existing key wins so raced duplicates cannot move a
            // thread the user already placed.
            ...(alreadyPinned || command.orderKey === undefined
              ? {}
              : { pinOrderKey: command.orderKey }),
            settledOverride:
              thread.settledOverride === "settled" ? "active" : thread.settledOverride,
            settledAt: thread.settledOverride === "settled" ? null : thread.settledAt,
            snoozedUntil: null,
            snoozedAt: null,
            updatedAt: alreadyPinned && !promotes ? thread.updatedAt : now,
          };
        }
        case "thread.unpin": {
          const alreadyUnpinned = thread.pinnedAt == null;
          return {
            ...thread,
            pinnedAt: null,
            // Unpin clears the slot: re-pinning is "pin again", not "restore
            // an ancient position".
            pinOrderKey: null,
            updatedAt: alreadyUnpinned ? thread.updatedAt : now,
          };
        }
        case "thread.pin.reorder": {
          // Idempotent by re-emission (see thread.settle): a duplicate drop on
          // the same slot keeps the existing updatedAt so it projects as a
          // no-op.
          const keyUnchanged = thread.pinOrderKey === command.orderKey;
          return {
            ...thread,
            pinOrderKey: command.orderKey,
            updatedAt: keyUnchanged ? thread.updatedAt : now,
          };
        }
        case "thread.active.reorder": {
          return {
            ...thread,
            activeOrderKey: command.orderKey,
            // Arranging the active list is not thread activity.
            updatedAt: thread.updatedAt,
          };
        }
        case "thread.mark-unread": {
          // A wake whose time has passed is retired before the visit rewinds,
          // so marking unread does not bring back a dismissed wake.
          const snoozeExpired =
            thread.snoozedUntil != null &&
            DateTime.toEpochMillis(thread.snoozedUntil) <= DateTime.toEpochMillis(now);
          return {
            ...thread,
            lastVisitedAt: markUnreadVisitedAt,
            ...(snoozeExpired ? { snoozedUntil: null, snoozedAt: null } : {}),
          };
        }
        case "thread.metadata.update": {
          return {
            ...(command.limitRecovery === undefined
              ? thread
              : threadWithLimitRecovery(
                  thread,
                  command.limitRecovery,
                  command.commandId,
                  now,
                  command.limitRecoveryPolicyArm,
                  command.limitRecoveryAffinity,
                )),
            ...(command.title === undefined
              ? {}
              : { title: command.title, automaticTitleSeed: null }),
            ...(command.branch === undefined ? {} : { branch: command.branch }),
            ...(command.worktreePath === undefined ? {} : { worktreePath: command.worktreePath }),
            ...(command.dismissReportBlocker === true ? { reportBlockerDismissedAt: now } : {}),
            ...(command.linkedPullRequest === undefined
              ? {}
              : {
                  linkedPullRequest: command.linkedPullRequest,
                  pullRequests: [
                    ...threadPullRequestsOf(thread).filter(
                      (link) =>
                        !(
                          thread.linkedPullRequest &&
                          threadPullRequestKeysEqual(
                            link,
                            legacyThreadPullRequestKey(thread.linkedPullRequest),
                          )
                        ) &&
                        !(
                          command.linkedPullRequest &&
                          threadPullRequestKeysEqual(
                            link,
                            legacyThreadPullRequestKey(command.linkedPullRequest),
                          )
                        ),
                    ),
                    ...(command.linkedPullRequest
                      ? [legacyPullRequestLink(thread, command.linkedPullRequest, now)]
                      : []),
                  ],
                }),
            // regenerateTitle: true arms the in-flight marker; a landing title
            // or an explicit false (generation failed/abandoned) clears it.
            ...(command.regenerateTitle === true
              ? { titleRegeneration: { requestId: command.commandId, startedAt: now } }
              : command.regenerateTitle === false || command.title !== undefined
                ? { titleRegeneration: null }
                : {}),
            updatedAt: now,
          };
        }
        case "thread.pull-request.link":
        case "thread.pull-request.unlink":
        case "thread.pull-request-link.sync": {
          const key = normalizeThreadPullRequestKey(command);
          const links = threadPullRequestsOf(thread);
          const existing = links.find((link) => threadPullRequestKeysEqual(link, key));
          let pullRequests = links;
          if (command.type === "thread.pull-request.link") {
            const undismisses =
              existing?.source === "stack-dismissed" &&
              command.source !== "stack" &&
              command.source !== "stack-dismissed";
            if (existing && !undismisses) return thread;
            const link = existing
              ? { ...existing, source: command.source, url: command.url }
              : {
                  ...key,
                  url: command.url,
                  source: command.source,
                  linkedAt: DateTime.formatIso(now),
                  snapshot: null,
                  stack: null,
                };
            const branch = thread.branchPullRequest;
            const branchKey = branch ? legacyThreadPullRequestKey(branch) : null;
            pullRequests = [
              ...(command.source === "manual" &&
              branch &&
              branchKey &&
              visibleThreadPullRequests(links).length === 0 &&
              !threadPullRequestKeysEqual(branchKey, key) &&
              !links.some((entry) => threadPullRequestKeysEqual(entry, branchKey))
                ? [
                    {
                      ...branchKey,
                      url: branch.url,
                      source: "manual" as const,
                      linkedAt: DateTime.formatIso(now),
                      snapshot: null,
                      stack: null,
                    },
                  ]
                : []),
              ...links.filter((entry) => !threadPullRequestKeysEqual(entry, key)),
              link,
            ];
          } else if (command.type === "thread.pull-request.unlink") {
            if (!existing) return thread;
            const belongsToStack =
              existing.source === "stack" ||
              existing.stack !== null ||
              links.some(
                (link) =>
                  link.host.toLowerCase() === key.host &&
                  link.repository.toLowerCase() === key.repository &&
                  link.stack?.layers.some((layer) => layer.number === key.number),
              );
            pullRequests = belongsToStack
              ? links.map((link) =>
                  link === existing
                    ? {
                        ...withPullRequestWatch(link, undefined),
                        source: "stack-dismissed" as const,
                      }
                    : link,
                )
              : links.filter((link) => link !== existing);
          } else {
            if (!existing) return thread;
            pullRequests = links.map((link) =>
              link === existing
                ? { ...link, snapshot: command.snapshot, stack: command.stack }
                : link,
            );
          }
          return {
            ...thread,
            pullRequests,
            linkedPullRequest:
              thread.linkedPullRequest &&
              pullRequests.some(
                (link) =>
                  link.source !== "stack-dismissed" &&
                  threadPullRequestKeysEqual(
                    link,
                    legacyThreadPullRequestKey(thread.linkedPullRequest!),
                  ),
              )
                ? thread.linkedPullRequest
                : null,
            updatedAt: command.type === "thread.pull-request-link.sync" ? thread.updatedAt : now,
          };
        }
        case "thread.pull-request.watch":
        case "thread.pull-request-watch.sync": {
          const key = normalizeThreadPullRequestKey(command);
          const startedAt = DateTime.formatIso(now);
          const linked = threadPullRequestsOf(thread);
          const visible = (link: ThreadPullRequestLink) =>
            link.source !== "stack-dismissed" && threadPullRequestKeysEqual(link, key);
          // A watch started on an unlinked (or dismissed) pull request links it in the same step.
          const links =
            command.type === "thread.pull-request.watch" &&
            command.watching &&
            command.link !== undefined &&
            !linked.some(visible)
              ? [
                  ...linked.filter((link) => !threadPullRequestKeysEqual(link, key)),
                  {
                    ...key,
                    url: command.link.url,
                    source: command.link.source,
                    linkedAt: startedAt,
                    snapshot: null,
                    stack: null,
                  },
                ]
              : linked;
          const existing = links.find(visible);
          if (existing === undefined) return thread;
          const watch =
            command.type === "thread.pull-request-watch.sync"
              ? // Progress read before a stop or restart must not bring the old watch back.
                existing.watch?.startedAt === command.startedAt
                ? (command.watch ?? undefined)
                : existing.watch
              : !command.watching
                ? undefined
                : (existing.watch ?? {
                    startedAt,
                    headSha: null,
                    failedChecks: [],
                    passed: false,
                    passedChecks: [],
                    remarksThrough: startedAt,
                    remarkIds: [],
                    conflicting: false,
                    wakes: 0,
                  });
          if (watch === existing.watch && links === linked) return thread;
          return {
            ...thread,
            pullRequests: links.map((link) =>
              command.type === "thread.pull-request-watch.sync" && command.finishMergedDelivery
                ? withPullRequestWatch(link, undefined)
                : link === existing
                  ? withPullRequestWatch(link, watch)
                  : link,
            ),
            // A user or agent starting or stopping a watch is activity; recorded progress is not.
            updatedAt: command.type === "thread.pull-request.watch" ? now : thread.updatedAt,
          };
        }
        case "thread.pull-request.sync":
          return {
            ...thread,
            branchPullRequest: command.branchPullRequest,
            ...(command.linkedPullRequest === undefined
              ? {}
              : {
                  linkedPullRequest: command.linkedPullRequest,
                  pullRequests: [
                    ...threadPullRequestsOf(thread).filter(
                      (link) =>
                        !(
                          thread.linkedPullRequest &&
                          threadPullRequestKeysEqual(
                            link,
                            legacyThreadPullRequestKey(thread.linkedPullRequest),
                          )
                        ) &&
                        !(
                          command.linkedPullRequest &&
                          threadPullRequestKeysEqual(
                            link,
                            legacyThreadPullRequestKey(command.linkedPullRequest),
                          )
                        ),
                    ),
                    ...(command.linkedPullRequest
                      ? [legacyPullRequestLink(thread, command.linkedPullRequest, now)]
                      : []),
                  ],
                }),
            updatedAt: thread.updatedAt,
          };
        case "thread.title.regeneration.complete":
          return thread.titleRegeneration?.requestId === command.requestId
            ? {
                ...thread,
                ...(command.title === undefined ? {} : { title: command.title }),
                titleRegeneration: null,
                updatedAt: now,
              }
            : thread;
        case "thread.runtime-mode.set": {
          const origin = thread.origin;
          const carried = origin?.carried;
          const allowed = modeChangeCeiling(origin, command);
          // Persist the owner's choice with the mode. Future turns, retries and
          // agent commands see exactly that ceiling, including after a downgrade.
          const changed =
            origin && carried && (carried.workerPolicyCeiling !== undefined || allowed !== carried)
              ? {
                  ...thread,
                  origin: {
                    ...origin,
                    carried: {
                      ...carried,
                      workerPolicyCeiling: carried.workerPolicyCeiling ?? null,
                      ceiling: teamRulesClampToCarried(command.runtimeMode, allowed),
                    },
                  },
                }
              : thread;
          return withRuntimeModeSet(
            changed,
            command.runtimeMode,
            now,
            command.raisedBy,
            pendingAtRaise,
          );
        }
        case "thread.interaction-mode.set":
          return { ...thread, interactionMode: command.interactionMode, updatedAt: now };
        case "thread.advisor-mode.set":
          // An advisor child has no advisor of its own to turn on.
          return thread.purpose === "advisor" ||
            (thread.advisorMode ?? null) === command.advisorMode
            ? thread
            : { ...thread, advisorMode: command.advisorMode, updatedAt: now };
        case "thread.review-mode.set":
          // A review thread never reviews its own work, and an advisor child is not
          // the author of the work it advises on.
          return thread.purpose === "advisor" ||
            isReviewThread(thread) ||
            (thread.reviewMode ?? null) === command.reviewMode
            ? thread
            : { ...thread, reviewMode: command.reviewMode, updatedAt: now };
        case "thread.model-selection.set":
        case "provider.switch":
          return {
            ...thread,
            providerInstanceId: command.modelSelection.instanceId,
            modelSelection: command.modelSelection,
            ...((!isServerSelectionMove(command.commandId) &&
              !variantOnly(thread.modelSelection, command.modelSelection)) ||
            isLimitWayBack(command.commandId)
              ? {
                  limitSelectionBoundary: {
                    atMs: DateTime.toEpochMillis(now),
                    returned: isLimitWayBack(command.commandId),
                  },
                }
              : {}),
            // Neither command carries a creation source; the server's own moves
            // are told by their ids.
            ...launchFallbackFields(
              thread,
              command.modelSelection,
              isServerSelectionMove(command.commandId),
              command.commandId,
            ),
            updatedAt: now,
          };
      }
    })();
    const eventType = (() => {
      switch (command.type) {
        case "thread.archive":
          return "thread.archived" as const;
        case "thread.unarchive":
          return "thread.unarchived" as const;
        case "thread.settle":
          return "thread.settled" as const;
        case "thread.unsettle":
          return "thread.unsettled" as const;
        case "thread.snooze":
          return "thread.snoozed" as const;
        case "thread.unsnooze":
          return "thread.unsnoozed" as const;
        case "thread.auto-settle.set":
          return "thread.auto-settle-set" as const;
        case "thread.pin":
          return "thread.pinned" as const;
        case "thread.unpin":
          return "thread.unpinned" as const;
        case "thread.pin.reorder":
          return "thread.pin-reordered" as const;
        case "thread.active.reorder":
          return "thread.active-reordered" as const;
        case "thread.mark-unread":
          return "thread.marked-unread" as const;
        case "thread.metadata.update":
        case "thread.title.regeneration.complete":
          return "thread.metadata-updated" as const;
        case "thread.pull-request.link":
        case "thread.pull-request.unlink":
        case "thread.pull-request-link.sync":
        case "thread.pull-request.watch":
        case "thread.pull-request-watch.sync":
        case "thread.pull-request.sync":
          return "thread.pull-request-synced" as const;
        case "thread.runtime-mode.set":
          return "thread.runtime-mode-updated" as const;
        case "thread.interaction-mode.set":
          return "thread.interaction-mode-updated" as const;
        // An existing event type, so clients from before the advisor still read the stream.
        case "thread.advisor-mode.set":
        case "thread.review-mode.set":
          return "thread.metadata-updated" as const;
        case "thread.model-selection.set":
          return thread.providerInstanceId === command.modelSelection.instanceId
            ? ("thread.model-selection-updated" as const)
            : ("thread.provider-switched" as const);
        case "provider.switch":
          return "thread.provider-switched" as const;
      }
    })();
    yield* emit(
      events,
      command,
    )({
      type: eventType,
      threadId: command.threadId,
      providerInstanceId: updatedThread.providerInstanceId,
      occurredAt: now,
      payload: extra === undefined ? updatedThread : { ...updatedThread, ...extra },
    });
    for (const { run } of runsFollowingWayBack) {
      yield* emit(
        events,
        command,
      )({
        type: "run.updated",
        threadId: command.threadId,
        runId: run.id,
        providerInstanceId: run.providerInstanceId,
        occurredAt: now,
        payload: { ...run, modelSelection: updatedThread.modelSelection },
      });
    }

    if (command.type === "thread.metadata.update" && command.regenerateTitle === true) {
      yield* Ref.update(effects, (existing) => [
        ...existing,
        pendingThreadTitleGenerationEffect(command.commandId, command.threadId, {
          type: "regenerate",
        }),
      ]);
    }

    if (command.type === "thread.archive" && command.inactive === undefined) {
      const projection = yield* loadProjectionForCommand(
        command,
        ["runs", "attempts", "nodes", "subagents", "messages"],
        { turnItemTypes: [], messageRoles: ["user"] },
      );
      const emitEvent = emit(events, command);
      const activeRunIds = new Set(
        projection.runs.filter((run) => run.status === "queued").map((run) => run.id),
      );
      for (const run of projection.runs.filter((candidate) => activeRunIds.has(candidate.id))) {
        yield* emitEvent({
          type: "run.updated",
          threadId: command.threadId,
          runId: run.id,
          providerInstanceId: run.providerInstanceId,
          occurredAt: now,
          payload: { ...run, status: "cancelled", queuePosition: null, completedAt: now },
        });
      }
      for (const attempt of projection.attempts.filter(
        (candidate) =>
          activeRunIds.has(candidate.runId) &&
          (candidate.status === "pending" || candidate.status === "running"),
      )) {
        const run = projection.runs.find((candidate) => candidate.id === attempt.runId)!;
        yield* emitEvent({
          type: "run-attempt.updated",
          threadId: command.threadId,
          runId: attempt.runId,
          nodeId: attempt.rootNodeId,
          providerInstanceId: run.providerInstanceId,
          occurredAt: now,
          payload: { ...attempt, status: "cancelled", completedAt: now },
        });
      }
      for (const node of projection.nodes.filter(
        (candidate) =>
          candidate.runId !== null &&
          activeRunIds.has(candidate.runId) &&
          ["pending", "running", "waiting"].includes(candidate.status),
      )) {
        const run = projection.runs.find((candidate) => candidate.id === node.runId)!;
        yield* emitEvent({
          type: "node.updated",
          threadId: command.threadId,
          runId: run.id,
          nodeId: node.id,
          providerInstanceId: run.providerInstanceId,
          occurredAt: now,
          payload: { ...node, status: "cancelled", completedAt: now },
        });
      }
      yield* disposeAllDelegatedCompletionCohorts({
        command,
        events,
        projection: yield* getProjectionWithPendingEvents(command.threadId, events),
        now,
        cancelQueuedDelivery: false,
      });
    }

    // Settle joins archive here: both mean "done with this
    // thread", so a live provider session must not keep running background
    // work (PR monitors, dev servers, subagent fleets) after any of them
    // lands. The settle guard above already rejects active or blocked runs,
    // so for settle this only ever stops an idle session; commands are
    // decided serially against the projection, so a turn start that
    // re-engages the thread cannot race this detach.
    const detachSessionIds = new Set(
      (command.type === "thread.archive" && command.inactive === undefined) ||
        command.type === "thread.settle"
        ? (providerContext?.providerSessions ?? []).map((session) => session.id)
        : command.type === "thread.metadata.update" &&
            command.worktreePath !== undefined &&
            command.worktreePath !== thread.worktreePath &&
            command.sameWorkingFolder !== true
          ? (providerContext?.providerSessions ?? []).map((session) => session.id)
          : command.type === "thread.runtime-mode.set"
            ? runtimeModeSessionsToDetach(command, providerContext?.providerSessions ?? [])
            : (providerSwitchPlan?.releaseProviderSessionIds ?? []),
    );
    // A switch or a workspace move releases the session a turn is still
    // running on. Record who stopped it first, so the turn ends as stopped
    // when its stream breaks instead of as a provider error (October 31,
    // 2026: Gemini to Claude; November 14, 2026: studio_worktree_handoff).
    // The server's own moves wait for an idle thread and record nothing; an
    // agent's switch (MCP) is an agent's Stop, so it never reads as final.
    const workspaceMove = command.type === "thread.metadata.update";
    if (
      detachSessionIds.size > 0 &&
      (workspaceMove ||
        command.type === "thread.model-selection.set" ||
        command.type === "provider.switch") &&
      !isServerSelectionMove(command.commandId)
    ) {
      const switchCause =
        command.commandId.startsWith("mcp:") || command.commandId.startsWith("command:mcp:")
          ? "agent"
          : "user";
      const releasedProviderThreadIds = new Set(
        (providerContext?.providerThreads ?? [])
          .filter(
            (providerThread) =>
              providerThread.providerSessionId !== null &&
              detachSessionIds.has(providerThread.providerSessionId),
          )
          .map((providerThread) => providerThread.id),
      );
      const { runs } = yield* loadProjectionForCommand(command, ["runs"], { turnItemTypes: [] });
      for (const run of runs) {
        // A workspace move detaches every session of the thread, so any running
        // run streams on a released one (its provider threads are not loaded).
        // A starting run counts when its start reuses a released session: the
        // detach queues behind that start and breaks the stream it opens.
        if (
          run.rootNodeId === null ||
          run.providerThreadId === null ||
          !(run.status === "running"
            ? workspaceMove || releasedProviderThreadIds.has(run.providerThreadId)
            : run.status === "starting" && releasedProviderThreadIds.has(run.providerThreadId))
        ) {
          continue;
        }
        const pendingItems = (yield* Ref.get(events)).flatMap((event) =>
          event.type === "turn-item.updated" ? [event.payload] : [],
        );
        // A Stop already recorded for this run keeps its own reason and cause.
        const recorded =
          pendingItems.some(
            (item) => item.runId === run.id && item.type === "run_interrupt_request",
          ) ||
          (yield* readInterruptRequests(command, run.id).pipe(mapDispatchError(command))).some(
            (item) => item.runId === run.id && item.type === "run_interrupt_request",
          );
        if (recorded) continue;
        yield* emit(
          events,
          command,
        )({
          type: "turn-item.updated",
          threadId: thread.id,
          runId: run.id,
          nodeId: run.rootNodeId,
          providerInstanceId: run.providerInstanceId,
          occurredAt: now,
          payload: {
            id: idAllocator.derive.runSignalTurnItem({
              runId: run.id,
              signal: "interrupt-request",
            }),
            threadId: thread.id,
            runId: run.id,
            nodeId: run.rootNodeId,
            providerThreadId: run.providerThreadId,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: yield* nextTurnItemOrdinal({ thread, turnItems: pendingItems }),
            status: "completed",
            title: "Interrupt requested",
            startedAt: now,
            completedAt: now,
            updatedAt: now,
            type: "run_interrupt_request",
            message: !workspaceMove
              ? MODEL_SWITCH_STOP_MESSAGE
              : switchCause === "agent" &&
                  command.type === "thread.metadata.update" &&
                  command.continuesInWorktree === true
                ? WORKSPACE_MOVE_CONTINUES_MESSAGE
                : WORKSPACE_MOVE_STOP_MESSAGE,
            cause: switchCause,
          },
        });
      }
    }
    if (detachSessionIds.size > 0) {
      const liveSessions = (providerContext?.providerSessions ?? []).filter(
        (session) =>
          detachSessionIds.has(session.id) &&
          session.status !== "stopped" &&
          session.status !== "error",
      );
      yield* Effect.forEach(
        liveSessions,
        (session) =>
          Effect.gen(function* () {
            yield* emit(
              events,
              command,
            )({
              type: "provider-session.detached",
              threadId: command.threadId,
              driver: session.driver,
              providerInstanceId: session.providerInstanceId,
              occurredAt: now,
              payload: {
                providerSessionId: session.id,
                detachedAt: now,
                reason:
                  command.type === "thread.archive"
                    ? "Thread archived."
                    : command.type === "thread.settle"
                      ? "Thread settled."
                      : command.type === "thread.metadata.update"
                        ? "Workspace changed."
                        : command.type === "thread.runtime-mode.set"
                          ? "Runtime mode changed."
                          : "Provider or model selection changed.",
              },
            });
            const pendingEffect = {
              id: `effect:${command.commandId}:provider-session.detach:${session.id}`,
              commandId: command.commandId,
              threadId: command.threadId,
              request: {
                type: "provider-session.detach",
                providerSessionId: session.id,
                detail:
                  command.type === "thread.archive"
                    ? "Thread archived."
                    : command.type === "thread.settle"
                      ? "Thread settled."
                      : command.type === "thread.metadata.update"
                        ? "Workspace changed."
                        : command.type === "thread.runtime-mode.set"
                          ? "Runtime mode changed."
                          : "Provider or model selection changed.",
                // Terminal detaches revoke the thread's MCP credentials; other
                // detach reasons keep them so a re-attaching provider process
                // stays authorized.
                ...(command.type === "thread.archive" ? { revokeMcpCredential: true } : {}),
              },
            } satisfies PendingOrchestrationEffectV2;
            yield* Ref.update(effects, (existing) => [...existing, pendingEffect]);
          }),
        { concurrency: 1, discard: true },
      );
    }

    if (command.type === "thread.archive" && command.inactive === undefined) {
      yield* Ref.update(effects, (existing) => [
        ...existing,
        {
          id: `effect:${command.commandId}:terminal.cleanup`,
          commandId: command.commandId,
          threadId: command.threadId,
          request: { type: "terminal.cleanup" },
        } satisfies PendingOrchestrationEffectV2,
        {
          id: `effect:${command.commandId}:mcp-credential.invalidate`,
          commandId: command.commandId,
          threadId: command.threadId,
          request: { type: "mcp-credential.invalidate" },
        } satisfies PendingOrchestrationEffectV2,
      ]);
    }
  });

  const dispatchProviderSessionDetach = Effect.fn("orchestrationV2.dispatch.providerSessionDetach")(
    function* (
      command: Extract<OrchestrationV2Command, { readonly type: "provider-session.detach" }>,
      events: Ref.Ref<Array<OrchestrationV2DomainEvent>>,
      effects: Ref.Ref<Array<PendingOrchestrationEffectV2>>,
    ) {
      const projection = yield* projectionStore
        .getThreadRecords(command.threadId, ["providerSessions"])
        .pipe(
          Effect.mapError(
            (cause) => new OrchestratorProjectionError({ threadId: command.threadId, cause }),
          ),
        );
      const session = projection.providerSessions.find(
        (candidate) => candidate.id === command.providerSessionId,
      );
      if (session === undefined) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Provider session ${command.providerSessionId} does not belong to thread ${command.threadId}.`,
        });
      }
      const now = yield* DateTime.now;
      yield* emit(
        events,
        command,
      )({
        type: "provider-session.detached",
        threadId: command.threadId,
        driver: session.driver,
        providerInstanceId: session.providerInstanceId,
        occurredAt: now,
        payload: {
          providerSessionId: session.id,
          detachedAt: now,
          ...(command.reason === undefined ? {} : { reason: command.reason }),
        },
      });
      const pendingEffect = {
        id: `effect:${command.commandId}:provider-session.detach:${command.providerSessionId}`,
        commandId: command.commandId,
        threadId: command.threadId,
        request: {
          type: "provider-session.detach",
          providerSessionId: command.providerSessionId,
          ...(command.reason === undefined ? {} : { detail: command.reason }),
        },
      } satisfies PendingOrchestrationEffectV2;
      yield* Ref.update(effects, (existing) => [...existing, pendingEffect]);
    },
  );

  const refuseByTeamRules = (
    command: OrchestrationV2ServerCommand,
    threadId: ThreadId,
    refusal: TeamRulesRefusal | null,
  ) =>
    refusal === null
      ? Effect.void
      : Effect.fail(
          new OrchestratorTeamRulesRefusedError({
            commandId: command.commandId,
            threadId,
            refusal,
          }),
        );

  /** The final provider and model a command would run on, judged by the Team rules. */
  const teamRulesSelectionRefusalOf = Effect.fn("orchestrationV2.dispatch.teamRulesSelection")(
    function* (state: TeamRulesState, selection: ModelSelection) {
      if (state.status !== "active") return null;
      const settings = Option.isNone(serverSettings)
        ? undefined
        : yield* serverSettings.value.getSettings.pipe(Effect.orElseSucceed(() => undefined));
      return teamRulesSelectionRefusal(state, {
        driver:
          settings === undefined
            ? selection.instanceId
            : teamRulesInstanceDriver(settings, selection.instanceId),
        model: selection.model,
      });
    },
  );

  /** A new thread's mode and model. People and agents get the same answer. */
  const refuseNewThreadByTeamRules = Effect.fn("orchestrationV2.dispatch.teamRulesNewThread")(
    function* (
      command: OrchestrationV2ServerCommand,
      threadId: ThreadId,
      runtimeMode: RuntimeMode,
      selection: ModelSelection,
      carried: TeamRulesCarried | undefined,
      folder: { readonly projectId: ProjectId; readonly worktreePath?: string | null | undefined },
    ) {
      const state = yield* teamRulesForThread(projects, folder);
      yield* refuseByTeamRules(command, threadId, teamRulesModeRefusal(state, runtimeMode));
      yield* refuseByTeamRules(command, threadId, teamRulesCarriedRefusal(carried, runtimeMode));
      yield* refuseByTeamRules(
        command,
        threadId,
        yield* teamRulesSelectionRefusalOf(state, selection),
      );
    },
  );

  /**
   * Commands that change an existing thread's limits or start work on it. Other
   * commands pass, so a thread above a new ceiling can still be read, lowered,
   * stopped or archived.
   */
  const refuseCommandByTeamRules = Effect.fn("orchestrationV2.dispatch.teamRules")(function* (
    command: OrchestrationV2ServerCommand,
  ) {
    switch (command.type) {
      case "thread.runtime-mode.set":
      case "thread.model-selection.set":
      case "provider.switch":
      case "message.dispatch":
      case "queued-message.promote-to-steer":
        break;
      default:
        return;
    }
    const threadId = commandThreadId(command);
    const shell = yield* projectionStore
      .getThreadShell(threadId)
      .pipe(Effect.mapError((cause) => new OrchestratorProjectionError({ threadId, cause })));
    const state =
      shell === null ? yield* currentTeamRules : yield* teamRulesForThread(projects, shell);
    switch (command.type) {
      case "thread.runtime-mode.set": {
        const origin = shell?.origin;
        const ceiling = modeChangeCeiling(origin, command);
        const refusal = teamRulesCarriedRefusal(ceiling, command.runtimeMode);
        // Distinguish a missing or mismatched worker record from a real policy.
        // The picker is a hint only. The same server-side refusal still applies.
        const unverifiedWorker =
          refusal !== null &&
          command.raisedBy?.presence === "person" &&
          ceiling === origin?.carried &&
          teamRulesCarriedRefusal(
            workerPickerCeiling(origin, shell?.lineage.parentThreadId),
            command.runtimeMode,
          ) === null;
        const local = teamRulesModeRefusal(state, command.runtimeMode);
        return yield* refuseByTeamRules(
          command,
          threadId,
          unverifiedWorker && refusal !== null
            ? (local ?? {
                ...refusal,
                message:
                  "The machine running this chat could not verify its original worker record. Access is unchanged. Keep this chat for its history.",
              })
            : (refusal ?? local),
        );
      }
      case "thread.model-selection.set":
      case "provider.switch":
        if (state.status === "none") return;
        return yield* refuseByTeamRules(
          command,
          threadId,
          yield* teamRulesSelectionRefusalOf(state, command.modelSelection),
        );
      case "message.dispatch":
      case "queued-message.promote-to-steer": {
        yield* refuseByTeamRules(command, threadId, teamRulesHoldRefusal(state));
        if (shell === null) return;
        yield* refuseByTeamRules(command, threadId, teamRulesModeRefusal(state, shell.runtimeMode));
        yield* refuseByTeamRules(
          command,
          threadId,
          teamRulesCarriedRefusal(shell.origin?.carried, shell.runtimeMode),
        );
        if (state.status === "none") return;
        const selection =
          (command.type === "message.dispatch" ? command.modelSelection : undefined) ??
          shell.modelSelection;
        return yield* refuseByTeamRules(
          command,
          threadId,
          yield* teamRulesSelectionRefusalOf(state, selection),
        );
      }
    }
  });

  /** Fails when a limited sender's command would touch a thread running above its limit. */
  const refuseAboveDispatchModeLimit = Effect.fn("orchestrationV2.dispatch.refuseAboveModeLimit")(
    function* (
      command: OrchestrationV2ServerCommand,
      threadId: ThreadId,
      modes: {
        readonly runtimeMode: RuntimeMode;
        readonly interactionMode: ProviderInteractionMode;
      },
    ) {
      const limit = yield* DispatchModeLimit;
      const exceeded = limit === undefined ? undefined : exceededDispatchModeLimit(limit, modes);
      if (limit === undefined || exceeded === undefined) return;
      const refusal = {
        threadId,
        mode: exceeded,
        runtimeMode: modes.runtimeMode,
        interactionMode: modes.interactionMode,
      };
      if (limit.refused !== undefined) yield* Ref.set(limit.refused, refusal);
      return yield* new OrchestratorThreadAboveModeLimitError({
        commandId: command.commandId,
        ...refusal,
      });
    },
  );

  /**
   * The mode a new chat starts in. An agent's command carries its caller's
   * mode, already inherited and capped to that caller, so it is kept: a Full
   * access coordinator's workers run on Full access even when the project's
   * saved mode is lower. A non-review system launch (such as a handoff
   * arrival, already clamped to the source mode, grant ceiling and rules) also
   * keeps its own mode. A person's draft — and an automatic adversarial review
   * (`reviewOf` set) — takes the project's saved mode, falling back to the
   * command's own.
   */
  const creationRuntimeMode = Effect.fn("orchestrationV2.dispatch.creationRuntimeMode")(function* (
    command: OrchestrationV2ServerCommand & { readonly createdBy: OrchestrationV2Actor },
    projectId: ProjectId,
    commandMode: RuntimeMode,
  ) {
    const isAdversarialReview = "reviewOf" in command && command.reviewOf !== undefined;
    const keepsCommandMode =
      command.createdBy === "agent" || (command.createdBy === "system" && !isAdversarialReview);
    if (keepsCommandMode || Option.isNone(serverSettings)) return commandMode;
    const settings = yield* serverSettings.value.getSettings.pipe(mapDispatchError(command));
    const saved = settings.projectSettingsOverrides[projectId]?.defaultRuntimeMode;
    // A saved default from before the rules is nobody's request, so it lowers.
    return saved === undefined
      ? commandMode
      : teamRulesClampMode(yield* teamRulesForThread(projects, { projectId }), saved);
  });

  const dispatchThreadFork = Effect.fn("orchestrationV2.dispatch.threadFork")(function* (
    command: Extract<OrchestrationV2Command, { readonly type: "thread.fork" }>,
    events: Ref.Ref<Array<OrchestrationV2DomainEvent>>,
  ) {
    yield* Effect.annotateCurrentSpan({
      "orchestration_v2.command_id": command.commandId,
      "orchestration_v2.command_type": command.type,
      "orchestration_v2.source_thread_id": command.sourceThreadId,
      "orchestration_v2.target_thread_id": command.targetThreadId,
      "orchestration_v2.source_point_type": command.sourcePoint.type,
    });

    const sourceProjection = yield* projectionStore
      .getThreadRecords(command.sourceThreadId, [
        "runs",
        "checkpoints",
        "providerThreads",
        "providerTurns",
        "attempts",
        "contextTransfers",
      ])
      .pipe(
        Effect.mapError(
          (cause) =>
            new OrchestratorProjectionError({
              threadId: command.sourceThreadId,
              cause,
            }),
        ),
      );
    // The source is not under this command's lock, so check the modes this
    // command copies, not an earlier read the source's user could outrun.
    yield* refuseAboveDispatchModeLimit(command, command.sourceThreadId, sourceProjection.thread);

    const sourceRun = runForSourcePoint(sourceProjection, command.sourcePoint);

    if (sourceRun === null) {
      return yield* new OrchestratorDispatchError({
        commandId: command.commandId,
        commandType: command.type,
        cause: `No stable source run was found for fork source ${command.sourcePoint.type}.`,
      });
    }
    if (!isForkableSourceRunStatus(sourceRun.status)) {
      return yield* new OrchestratorDispatchError({
        commandId: command.commandId,
        commandType: command.type,
        cause: forkableSourceRunStatusError(sourceRun),
      });
    }
    const sourceProviderThread = providerThreadForRun(sourceProjection, sourceRun);
    const now = command.createdAt ?? (yield* DateTime.now);
    const emitEvent = emit(events, command);
    const transferId = yield* mapDispatchError(command)(
      idAllocator.allocate.contextTransfer({
        sourceThreadId: sourceProjection.thread.id,
        targetThreadId: command.targetThreadId,
        type: "fork",
      }),
    );
    const { targetThread, transfer } = yield* threadForkService
      .plan({
        sourceProjection,
        sourceRun,
        sourceProviderThread,
        canonicalSourcePoint: contextSourcePointForRun(sourceProjection, sourceRun),
        transferId,
        targetThreadId: command.targetThreadId,
        ...(command.title === undefined ? {} : { title: command.title }),
        createdBy: command.createdBy,
        creationSource: command.creationSource,
        createdAt: now,
      })
      .pipe(mapDispatchError(command));

    const runtimeMode = yield* creationRuntimeMode(
      command,
      targetThread.projectId,
      targetThread.runtimeMode,
    );
    yield* refuseAboveDispatchModeLimit(command, command.targetThreadId, {
      runtimeMode,
      interactionMode: targetThread.interactionMode,
    });
    yield* refuseNewThreadByTeamRules(
      command,
      command.targetThreadId,
      runtimeMode,
      targetThread.modelSelection,
      targetThread.origin?.carried,
      targetThread,
    );
    yield* emitEvent({
      type: "thread.created",
      threadId: command.targetThreadId,
      providerInstanceId: targetThread.providerInstanceId,
      occurredAt: now,
      payload: withCreationRaise({ ...targetThread, runtimeMode }),
    });
    yield* emitEvent({
      type: "context-transfer.created",
      threadId: command.targetThreadId,
      providerInstanceId: sourceRun.providerInstanceId,
      occurredAt: now,
      payload: transfer,
    });
  });

  const dispatchThreadMergeBack = Effect.fn("orchestrationV2.dispatch.threadMergeBack")(function* (
    command: Extract<OrchestrationV2Command, { readonly type: "thread.merge_back" }>,
    events: Ref.Ref<Array<OrchestrationV2DomainEvent>>,
  ) {
    yield* Effect.annotateCurrentSpan({
      "orchestration_v2.command_id": command.commandId,
      "orchestration_v2.command_type": command.type,
      "orchestration_v2.source_thread_id": command.sourceThreadId,
      "orchestration_v2.target_thread_id": command.targetThreadId,
      "orchestration_v2.source_point_type": command.sourcePoint.type,
    });

    const sourceProjection = yield* projectionStore
      .getThreadRecords(command.sourceThreadId, [
        "runs",
        "checkpoints",
        "providerThreads",
        "providerTurns",
        "attempts",
        "contextTransfers",
      ])
      .pipe(
        Effect.mapError(
          (cause) =>
            new OrchestratorProjectionError({
              threadId: command.sourceThreadId,
              cause,
            }),
        ),
      );
    // The source is not under this command's lock, so check the modes this
    // command copies, not an earlier read the source's user could outrun.
    yield* refuseAboveDispatchModeLimit(command, command.sourceThreadId, sourceProjection.thread);
    const targetProjection = yield* projectionStore
      .getThreadRecords(command.targetThreadId, ["contextTransfers"])
      .pipe(
        Effect.mapError(
          (cause) =>
            new OrchestratorProjectionError({
              threadId: command.targetThreadId,
              cause,
            }),
        ),
      );

    if (
      sourceProjection.thread.lineage.relationshipToParent !== "fork" ||
      sourceProjection.thread.lineage.parentThreadId !== command.targetThreadId
    ) {
      return yield* new OrchestratorDispatchError({
        commandId: command.commandId,
        commandType: command.type,
        cause: `Thread ${command.sourceThreadId} is not a fork of ${command.targetThreadId}.`,
      });
    }

    const sourceRun = runForSourcePoint(sourceProjection, command.sourcePoint);
    if (sourceRun === null) {
      return yield* new OrchestratorDispatchError({
        commandId: command.commandId,
        commandType: command.type,
        cause: `No stable source run was found for merge-back source ${command.sourcePoint.type}.`,
      });
    }
    if (sourceRun.status !== "completed" && sourceRun.status !== "waiting") {
      return yield* new OrchestratorDispatchError({
        commandId: command.commandId,
        commandType: command.type,
        cause: `Merge-back source run ${sourceRun.id} is ${sourceRun.status}; only provider-finished runs are supported.`,
      });
    }

    const forkTransfer = sourceProjection.contextTransfers.findLast(
      (transfer) =>
        transfer.type === "fork" &&
        transfer.sourceThreadId === command.targetThreadId &&
        transfer.targetThreadId === command.sourceThreadId,
    );
    if (forkTransfer === undefined) {
      return yield* new OrchestratorDispatchError({
        commandId: command.commandId,
        commandType: command.type,
        cause: `No fork transfer exists between ${command.targetThreadId} and ${command.sourceThreadId}.`,
      });
    }

    const sourceProviderThread = providerThreadForRun(sourceProjection, sourceRun);
    const now = command.createdAt ?? (yield* DateTime.now);
    const emitEvent = emit(events, command);
    const transferId = yield* mapDispatchError(command)(
      idAllocator.allocate.contextTransfer({
        sourceThreadId: command.sourceThreadId,
        targetThreadId: command.targetThreadId,
        type: "merge_back",
      }),
    );
    const pendingMergeBackTransfersForPair = targetProjection.contextTransfers.filter(
      (transfer) =>
        transfer.type === "merge_back" &&
        transfer.status === "pending" &&
        transfer.sourceThreadId === command.sourceThreadId &&
        transfer.targetThreadId === command.targetThreadId,
    );
    const transfer: OrchestrationV2ContextTransfer = {
      id: transferId,
      type: "merge_back",
      sourceThreadId: command.sourceThreadId,
      targetThreadId: command.targetThreadId,
      sourcePoint: contextSourcePointForRun(sourceProjection, sourceRun),
      basePoint: forkTransfer.sourcePoint,
      sourceProviderInstanceId: sourceRun.providerInstanceId,
      targetProviderInstanceId: targetProjection.thread.modelSelection.instanceId,
      targetRunId: null,
      status: "pending",
      resolution: null,
      createdBy: command.createdBy,
      error:
        sourceProviderThread === undefined ? "Source merge-back run has no provider thread." : null,
      createdAt: now,
      updatedAt: now,
      consumedAt: null,
    };

    for (const pendingTransfer of pendingMergeBackTransfersForPair) {
      yield* emitEvent({
        type: "context-transfer.updated",
        threadId: command.targetThreadId,
        providerInstanceId: sourceRun.providerInstanceId,
        occurredAt: now,
        payload: {
          ...pendingTransfer,
          status: "superseded",
          error: `Superseded by merge-back transfer ${transferId}.`,
          updatedAt: now,
        },
      });
    }
    yield* emitEvent({
      type: "context-transfer.created",
      threadId: command.targetThreadId,
      providerInstanceId: sourceRun.providerInstanceId,
      occurredAt: now,
      payload: transfer,
    });
  });

  const dispatchSteerIntoRun = (input: {
    readonly command: Extract<
      OrchestrationV2Command,
      { readonly type: "message.dispatch" | "queued-message.promote-to-steer" }
    >;
    readonly events: Ref.Ref<Array<OrchestrationV2DomainEvent>>;
    readonly effects: Ref.Ref<Array<PendingOrchestrationEffectV2>>;
    readonly projection: Pick<
      OrchestrationV2ThreadProjection,
      | "runs"
      | "messages"
      | "providerSessions"
      | "providerThreads"
      | "providerTurns"
      | "subagents"
      | "attempts"
      | "nodes"
      | "thread"
      | "turnItems"
    >;
    readonly modelSelection: ModelSelection;
    readonly targetRunId: OrchestrationV2Run["id"];
    readonly messageId: OrchestrationV2ConversationMessage["id"];
    readonly text: string;
    readonly attachments: ReadonlyArray<ChatAttachment>;
    readonly context?:
      | import("@specweave-studio/contracts").OrchestrationMessageContext
      | undefined;
    readonly createdBy: OrchestrationV2ConversationMessage["createdBy"];
    readonly creationSource: OrchestrationV2ConversationMessage["creationSource"];
    readonly scheduledTaskId?: OrchestrationV2ConversationMessage["scheduledTaskId"];
    readonly senderThreadId?: OrchestrationV2ConversationMessage["senderThreadId"];
    readonly senderRunId?: OrchestrationV2ConversationMessage["senderRunId"] | null;
    readonly spoken?: OrchestrationV2ConversationMessage["spoken"];
    readonly delegatedCompletion?: OrchestrationV2ConversationMessage["delegatedCompletion"];
    readonly forceRestart: boolean;
  }) =>
    Effect.gen(function* () {
      const targetRun = input.projection.runs.find(
        (candidate) => candidate.id === input.targetRunId,
      );
      if (targetRun === undefined) {
        return yield* new OrchestratorDispatchError({
          commandId: input.command.commandId,
          commandType: input.command.type,
          cause: `Target run ${input.targetRunId} was not found.`,
        });
      }
      if (isNativeMaintenanceCommand(input)) {
        return yield* new OrchestratorDispatchError({
          commandId: input.command.commandId,
          commandType: input.command.type,
          cause:
            input.text.trim().toLowerCase() === "/compact"
              ? "Context compaction must run as a separate turn. Queue it or wait for the active turn to finish."
              : "Signing out must run as a separate turn. Queue it or wait for the active turn to finish.",
        });
      }
      if (isGoalCommand(input)) {
        return yield* new OrchestratorDispatchError({
          commandId: input.command.commandId,
          commandType: input.command.type,
          cause:
            "Goal commands must run as a separate turn. Queue it or wait for the active turn to finish.",
        });
      }
      const targetMessage = input.projection.messages.find(
        (message) => message.id === targetRun.userMessageId,
      );
      if (targetMessage !== undefined && isNativeMaintenanceCommand(targetMessage)) {
        return yield* new OrchestratorDispatchError({
          commandId: input.command.commandId,
          commandType: input.command.type,
          cause:
            targetMessage.text.trim().toLowerCase() === "/compact"
              ? "Wait for context compaction to finish before steering the thread."
              : "Wait for sign-out to finish before steering the thread.",
        });
      }
      const rootNodeId = targetRun.rootNodeId;
      if (rootNodeId === null) {
        return yield* new OrchestratorDispatchError({
          commandId: input.command.commandId,
          commandType: input.command.type,
          cause: `Target run ${targetRun.id} has no root node.`,
        });
      }
      if (targetRun.status !== "running") {
        return yield* new OrchestratorDispatchError({
          commandId: input.command.commandId,
          commandType: input.command.type,
          cause: `Target run ${targetRun.id} is ${targetRun.status} and cannot be steered.`,
        });
      }
      const providerThread = input.projection.providerThreads.find(
        (candidate) => candidate.id === targetRun.providerThreadId,
      );
      if (providerThread === undefined || providerThread.providerSessionId === null) {
        return yield* new OrchestratorDispatchError({
          commandId: input.command.commandId,
          commandType: input.command.type,
          cause: `Provider thread ${targetRun.providerThreadId} has no active provider session for steering.`,
        });
      }
      const providerSessionId = providerThread.providerSessionId;
      const providerTurn = input.projection.providerTurns.find(
        (candidate) =>
          candidate.runAttemptId === targetRun.activeAttemptId && candidate.status === "running",
      );
      if (providerTurn === undefined) {
        return yield* new OrchestratorDispatchError({
          commandId: input.command.commandId,
          commandType: input.command.type,
          cause: `No running provider turn found for active run ${targetRun.id}.`,
        });
      }
      const sessionOption = yield* providerSessions.get(providerSessionId).pipe(
        Effect.mapError(
          (cause) =>
            new OrchestratorDispatchError({
              commandId: input.command.commandId,
              commandType: input.command.type,
              cause,
            }),
        ),
      );
      if (Option.isNone(sessionOption)) {
        return yield* new OrchestratorDispatchError({
          commandId: input.command.commandId,
          commandType: input.command.type,
          cause: `Provider session ${providerThread.providerSessionId} is not active.`,
        });
      }

      const session = sessionOption.value;
      const now = yield* DateTime.now;
      const emitEvent = emit(input.events, input.command);
      const selectionChanged = !modelSelectionsEqual(
        targetRun.modelSelection,
        input.modelSelection,
      );
      const providerInstanceChanged =
        targetRun.providerInstanceId !== input.modelSelection.instanceId;
      const selectionTransition =
        selectionChanged && !providerInstanceChanged
          ? yield* providerAdapters.get(targetRun.providerInstanceId).pipe(
              Effect.flatMap((adapter) =>
                adapter.planSelectionTransition({
                  current: targetRun.modelSelection,
                  target: input.modelSelection,
                  sessionCapabilities: session.providerSession.capabilities,
                }),
              ),
              Effect.mapError(
                (cause) =>
                  new OrchestratorProviderAdapterError({
                    commandId: input.command.commandId,
                    providerInstanceId: targetRun.providerInstanceId,
                    cause,
                  }),
              ),
            )
          : null;
      if (selectionTransition?.type === "reject") {
        return yield* new OrchestratorDispatchError({
          commandId: input.command.commandId,
          commandType: input.command.type,
          cause: selectionTransition.reason,
        });
      }
      const appendSteeringMessage = (messageInput: {
        readonly runId: OrchestrationV2Run["id"];
        readonly nodeId: OrchestrationV2ExecutionNode["id"];
        readonly providerTurnId: typeof providerTurn.id | null;
        readonly providerThreadId: OrchestrationV2ProviderThread["id"];
        readonly providerInstanceId: ProviderInstanceId;
      }) =>
        Effect.gen(function* () {
          const message: OrchestrationV2ConversationMessage = {
            createdBy: input.createdBy,
            creationSource: input.creationSource,
            ...(input.delegatedCompletion === undefined
              ? {}
              : { delegatedCompletion: input.delegatedCompletion }),
            ...(input.scheduledTaskId === undefined
              ? {}
              : { scheduledTaskId: input.scheduledTaskId }),
            ...(input.senderThreadId === undefined ? {} : { senderThreadId: input.senderThreadId }),
            ...(input.senderRunId == null ? {} : { senderRunId: input.senderRunId }),
            ...(input.spoken === undefined ? {} : { spoken: input.spoken }),
            id: input.messageId,
            threadId: input.command.threadId,
            runId: messageInput.runId,
            nodeId: messageInput.nodeId,
            role: "user",
            text: input.text,
            attachments: input.attachments,
            ...(input.context ? { context: input.context } : {}),
            streaming: false,
            createdAt: now,
            updatedAt: now,
          };
          const turnItem: OrchestrationV2TurnItem = {
            createdBy: input.createdBy,
            creationSource: input.creationSource,
            ...(input.scheduledTaskId === undefined
              ? {}
              : { scheduledTaskId: input.scheduledTaskId }),
            ...(input.senderThreadId === undefined ? {} : { senderThreadId: input.senderThreadId }),
            id: idAllocator.derive.userTurnItem({ messageId: input.messageId }),
            threadId: input.command.threadId,
            runId: messageInput.runId,
            nodeId: messageInput.nodeId,
            providerThreadId: messageInput.providerThreadId,
            providerTurnId: messageInput.providerTurnId,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: yield* nextTurnItemOrdinal(input.projection),
            status:
              input.command.type === "queued-message.promote-to-steer" &&
              steeringPolicy === "active_steering"
                ? "running"
                : "completed",
            title: null,
            startedAt: now,
            completedAt:
              input.command.type === "queued-message.promote-to-steer" &&
              steeringPolicy === "active_steering"
                ? null
                : now,
            updatedAt: now,
            type: "user_message",
            messageId: input.messageId,
            inputIntent:
              input.command.type === "queued-message.promote-to-steer"
                ? "promoted_queued_to_steer"
                : "steer",
            text: input.text,
            attachments: input.attachments,
            ...(input.context ? { context: input.context } : {}),
          };
          yield* emitEvent({
            type: "message.updated",
            threadId: input.command.threadId,
            runId: messageInput.runId,
            nodeId: messageInput.nodeId,
            providerInstanceId: messageInput.providerInstanceId,
            occurredAt: now,
            payload: message,
          });
          yield* emitEvent({
            type: "turn-item.updated",
            threadId: input.command.threadId,
            runId: messageInput.runId,
            nodeId: messageInput.nodeId,
            providerInstanceId: messageInput.providerInstanceId,
            occurredAt: now,
            payload: notificationTurnItem(turnItem, message, input.projection.subagents),
          });
        });

      // A selection the provider applies on its next turn restarts the run when
      // the provider can restart it. Otherwise the steer joins the running turn
      // and the selection waits for the next one, rather than failing the steer.
      const turnCapabilities = session.providerSession.capabilities.turns;
      const selectionMustApplyNow =
        selectionChanged &&
        (providerInstanceChanged || selectionTransition?.type !== "apply_on_next_turn");
      const steeringPolicy = yield* enforceCommandPolicy(input.command)(
        commandPolicy.decideSteeringExecution({
          commandId: input.command.commandId,
          threadId: input.command.threadId,
          providerInstanceId: targetRun.providerInstanceId,
          capabilities: session.providerSession.capabilities,
          forceRestart:
            input.forceRestart ||
            selectionMustApplyNow ||
            (selectionChanged &&
              turnCapabilities.supportsInterrupt &&
              turnCapabilities.supportsSteeringByInterruptRestart),
        }),
      );

      if (steeringPolicy === "active_steering") {
        // The steer's selection becomes the saved next-turn choice, even when it
        // matches the running run again. A delegated completion carries the
        // run's selection, not a user choice, so it never replaces the saved one.
        // The saved choice may name another instance, so it moves with the steer.
        const instanceChanged =
          input.projection.thread.providerInstanceId !== input.modelSelection.instanceId;
        if (
          input.delegatedCompletion === undefined &&
          (instanceChanged ||
            !modelSelectionsEqual(input.projection.thread.modelSelection, input.modelSelection))
        ) {
          yield* emitEvent({
            type: instanceChanged ? "thread.provider-switched" : "thread.model-selection-updated",
            threadId: input.command.threadId,
            providerInstanceId: input.modelSelection.instanceId,
            occurredAt: now,
            payload: {
              ...input.projection.thread,
              providerInstanceId: input.modelSelection.instanceId,
              modelSelection: input.modelSelection,
              // A promoted steer has no creation source of its own; its message's says who sent it.
              ...launchFallbackFields(
                input.projection.thread,
                input.modelSelection,
                input.creationSource === "server",
              ),
              updatedAt: now,
            },
          });
        }
        yield* appendSteeringMessage({
          runId: targetRun.id,
          nodeId: rootNodeId,
          providerTurnId: providerTurn.id,
          providerThreadId: providerThread.id,
          providerInstanceId: targetRun.providerInstanceId,
        });
        yield* Ref.update(input.effects, (existing) => [
          ...existing,
          {
            id: `effect:${input.command.commandId}:provider-turn.steer:${providerTurn.id}`,
            commandId: input.command.commandId,
            threadId: input.command.threadId,
            request: {
              type: "provider-turn.steer",
              providerSessionId,
              providerThreadId: providerThread.id,
              providerTurnId: providerTurn.id,
              messageId: input.messageId,
            },
          } satisfies PendingOrchestrationEffectV2,
        ]);
        return;
      }

      const currentAttempt = input.projection.attempts.find(
        (candidate) => candidate.id === targetRun.activeAttemptId,
      );
      const currentRootNode = input.projection.nodes.find(
        (candidate) => candidate.id === rootNodeId,
      );
      const attemptOrdinal =
        Math.max(
          0,
          ...input.projection.attempts
            .filter((candidate) => candidate.runId === targetRun.id)
            .map((candidate) => candidate.attemptOrdinal),
        ) + 1;
      const nextAttemptId = idAllocator.derive.runAttempt({
        runId: targetRun.id,
        attemptOrdinal,
      });
      const nextRootNodeId = idAllocator.derive.rootNodeAttempt({
        runId: targetRun.id,
        attemptOrdinal,
      });
      let restartProviderThread = providerThread;
      let restartSessionTransition:
        | {
            readonly type: "replace";
            readonly replacementProviderSessionId: ProviderSessionId;
          }
        | { readonly type: "detach" }
        | null = null;
      let restartHandoff: OrchestrationV2ContextHandoff | null = null;
      let restartTransfer: OrchestrationV2ContextTransfer | null = null;
      const canResumeAcrossInstances =
        providerInstanceChanged &&
        providerThread.nativeThreadRef !== null &&
        (yield* providerSwitchService
          .plan({
            projection: {
              ...input.projection,
              thread: { ...input.projection.thread, modelSelection: targetRun.modelSelection },
            },
            targetModelSelection: input.modelSelection,
          })
          .pipe(mapDispatchError(input.command))).transition.type === "restart_and_resume";
      const requiresProviderThreadHandoff =
        (providerInstanceChanged && !canResumeAcrossInstances) ||
        selectionTransition?.type === "create_with_handoff";
      const requiresProviderSessionRestart =
        canResumeAcrossInstances || selectionTransition?.type === "restart_session";
      if (requiresProviderThreadHandoff) {
        const targetAdapter = yield* providerAdapters.get(input.modelSelection.instanceId).pipe(
          Effect.mapError(
            (cause) =>
              new OrchestratorProviderAdapterError({
                commandId: input.command.commandId,
                providerInstanceId: input.modelSelection.instanceId,
                cause,
              }),
          ),
        );
        const targetCapabilities = yield* targetAdapter.getCapabilities().pipe(
          Effect.mapError(
            (cause) =>
              new OrchestratorProviderAdapterError({
                commandId: input.command.commandId,
                providerInstanceId: input.modelSelection.instanceId,
                cause,
              }),
          ),
        );
        yield* enforceCommandPolicy(input.command)(
          commandPolicy.ensureContextHandoff({
            commandId: input.command.commandId,
            threadId: input.command.threadId,
            providerInstanceId: input.modelSelection.instanceId,
            capabilities: targetCapabilities,
            strategy: "full_thread_summary",
          }),
        );
        const existingTargetProviderThread = rootProviderThreadsForProvider(
          input.projection,
          input.modelSelection.instanceId,
        ).find((candidate) => candidate.id !== providerThread.id);
        const targetProviderSessionId =
          existingTargetProviderThread?.providerSessionId ??
          (yield* mapDispatchError(input.command)(
            providerSessionIdFor({
              adapter: targetAdapter,
              providerInstanceId: input.modelSelection.instanceId,
              threadId: input.command.threadId,
            }),
          ));
        const targetProviderThreadBase: OrchestrationV2ProviderThread =
          existingTargetProviderThread === undefined
            ? {
                id: idAllocator.derive.providerThread({
                  driver: targetAdapter.driver,
                  nativeThreadId: `pending:${targetRun.id}:attempt:${attemptOrdinal}`,
                }),
                driver: targetAdapter.driver,
                providerInstanceId: input.modelSelection.instanceId,
                providerSessionId: targetProviderSessionId,
                appThreadId: input.command.threadId,
                ownerNodeId: null,
                nativeThreadRef: null,
                nativeConversationHeadRef: null,
                status: "not_loaded",
                firstRunOrdinal: targetRun.ordinal,
                lastRunOrdinal: targetRun.ordinal,
                handoffIds: [],
                forkedFrom: null,
                createdAt: now,
                updatedAt: now,
              }
            : {
                ...existingTargetProviderThread,
                providerSessionId: targetProviderSessionId,
                lastRunOrdinal: targetRun.ordinal,
                updatedAt: now,
              };
        const transferId = yield* mapDispatchError(input.command)(
          idAllocator.allocate.contextTransfer({
            sourceThreadId: input.command.threadId,
            targetThreadId: input.command.threadId,
            type: "provider_handoff",
          }),
        );
        restartHandoff = yield* contextHandoffService
          .prepareProviderHandoff({
            threadId: input.command.threadId,
            targetRunId: targetRun.id,
            transferId,
            fromProviderThreadIds: [providerThread.id],
            toProviderThreadId: targetProviderThreadBase.id,
            fromProviderInstanceId: targetRun.providerInstanceId,
            toProviderInstanceId: input.modelSelection.instanceId,
            coveredRunOrdinals: { from: 1, to: targetRun.ordinal },
            strategy: "full_thread_summary",
            items: yield* readHandoffItems(input.command.threadId),
            runs: input.projection.runs,
            createdAt: now,
          })
          .pipe(mapDispatchError(input.command));
        restartProviderThread = {
          ...targetProviderThreadBase,
          handoffIds: Array.from(
            new Set([...targetProviderThreadBase.handoffIds, restartHandoff.id]),
          ),
        };
        restartTransfer = {
          id: transferId,
          type: "provider_handoff",
          sourceThreadId: input.command.threadId,
          targetThreadId: input.command.threadId,
          sourcePoint: contextSourcePointForRun(input.projection, targetRun),
          basePoint: null,
          sourceProviderInstanceId: targetRun.providerInstanceId,
          targetProviderInstanceId: input.modelSelection.instanceId,
          targetRunId: targetRun.id,
          status: "consumed",
          resolution: {
            strategy: "portable_context",
            contextHandoffId: restartHandoff.id,
          },
          createdBy: input.createdBy,
          error: null,
          createdAt: now,
          updatedAt: now,
          consumedAt: now,
        };
        restartSessionTransition = { type: "detach" };
      } else if (requiresProviderSessionRestart) {
        const nextProviderSessionId = yield* mapDispatchError(input.command)(
          idAllocator.allocate.providerSession({
            providerInstanceId: input.modelSelection.instanceId,
            threadId: input.command.threadId,
          }),
        );
        restartProviderThread = {
          ...providerThread,
          providerInstanceId: input.modelSelection.instanceId,
          providerSessionId: nextProviderSessionId,
          status: "not_loaded",
          updatedAt: now,
        };
        restartSessionTransition = {
          type: "replace",
          replacementProviderSessionId: nextProviderSessionId,
        };
      }
      const resolvedRuntimePolicy = yield* runtimePolicy
        .resolve({ thread: input.projection.thread, modelSelection: input.modelSelection })
        .pipe(
          Effect.mapError(
            (cause) =>
              new OrchestratorDispatchError({
                commandId: input.command.commandId,
                commandType: input.command.type,
                cause,
              }),
          ),
        );
      const checkpointScope = yield* checkpointService
        .prepareRootRunScope({
          threadId: input.command.threadId,
          runId: targetRun.id,
          rootNodeId: nextRootNodeId,
          providerThreadId: restartProviderThread.id,
          cwd:
            resolvedRuntimePolicy.cwd ??
            input.projection.thread.worktreePath ??
            session.providerSession.cwd,
          createdAt: now,
        })
        .pipe(
          Effect.mapError(
            (cause) =>
              new OrchestratorDispatchError({
                commandId: input.command.commandId,
                commandType: input.command.type,
                cause,
              }),
          ),
        );
      const ensuredCheckpointScope = yield* checkpointService.ensureScope(checkpointScope).pipe(
        Effect.mapError(
          (cause) =>
            new OrchestratorDispatchError({
              commandId: input.command.commandId,
              commandType: input.command.type,
              cause,
            }),
        ),
      );
      const restartedRun: OrchestrationV2Run = {
        ...withoutStartOnly(targetRun),
        providerInstanceId: input.modelSelection.instanceId,
        modelSelection: input.modelSelection,
        providerThreadId: restartProviderThread.id,
        rootNodeId: nextRootNodeId,
        activeAttemptId: nextAttemptId,
        userMessageId: input.messageId,
        startMessageId: orchestrationV2SteeredStartMessageId(
          targetRun,
          input.modelSelection.instanceId,
        ),
        status: "starting",
        contextHandoffId: restartHandoff?.id ?? targetRun.contextHandoffId,
      };
      const nextAttempt: OrchestrationV2RunAttempt = {
        id: nextAttemptId,
        runId: targetRun.id,
        attemptOrdinal,
        rootNodeId: nextRootNodeId,
        providerInstanceId: input.modelSelection.instanceId,
        providerThreadId: restartProviderThread.id,
        providerTurnId: null,
        reason: "steering_restart",
        status: "pending",
        startedAt: null,
        completedAt: null,
      };
      const nextRootNode: OrchestrationV2ExecutionNode = {
        id: nextRootNodeId,
        threadId: input.command.threadId,
        runId: targetRun.id,
        parentNodeId: null,
        rootNodeId: nextRootNodeId,
        kind: "root_turn",
        status: "pending",
        countsForRun: true,
        providerThreadId: restartProviderThread.id,
        providerTurnId: null,
        nativeItemRef: null,
        runtimeRequestId: null,
        checkpointScopeId: ensuredCheckpointScope.id,
        startedAt: null,
        completedAt: null,
      };
      if (currentAttempt !== undefined) {
        yield* emitEvent({
          type: "run-attempt.updated",
          threadId: input.command.threadId,
          runId: targetRun.id,
          nodeId: rootNodeId,
          providerInstanceId: targetRun.providerInstanceId,
          occurredAt: now,
          payload: { ...currentAttempt, status: "superseded", completedAt: now },
        });
      }
      if (currentRootNode !== undefined) {
        yield* emitEvent({
          type: "node.updated",
          threadId: input.command.threadId,
          runId: targetRun.id,
          nodeId: rootNodeId,
          providerInstanceId: targetRun.providerInstanceId,
          occurredAt: now,
          payload: { ...currentRootNode, status: "interrupted", completedAt: now },
        });
      }
      if (selectionChanged) {
        yield* emitEvent({
          type: providerInstanceChanged
            ? "thread.provider-switched"
            : "thread.model-selection-updated",
          threadId: input.command.threadId,
          providerInstanceId: input.modelSelection.instanceId,
          occurredAt: now,
          payload: {
            ...input.projection.thread,
            providerInstanceId: input.modelSelection.instanceId,
            modelSelection: input.modelSelection,
            ...launchFallbackFields(
              input.projection.thread,
              input.modelSelection,
              input.creationSource === "server",
            ),
            updatedAt: now,
          },
        });
      }
      if (requiresProviderThreadHandoff || requiresProviderSessionRestart) {
        yield* emitEvent({
          type: "provider-thread.updated",
          threadId: input.command.threadId,
          driver: restartProviderThread.driver,
          providerInstanceId: input.modelSelection.instanceId,
          occurredAt: now,
          payload: restartProviderThread,
        });
      }
      if (restartHandoff !== null) {
        yield* emitEvent({
          type: "context-handoff.updated",
          threadId: input.command.threadId,
          runId: targetRun.id,
          providerInstanceId: input.modelSelection.instanceId,
          occurredAt: now,
          payload: restartHandoff,
        });
      }
      if (restartTransfer !== null) {
        yield* emitEvent({
          type: "context-transfer.created",
          threadId: input.command.threadId,
          runId: targetRun.id,
          providerInstanceId: input.modelSelection.instanceId,
          occurredAt: now,
          payload: restartTransfer,
        });
      }
      yield* emitEvent({
        type: "run.updated",
        threadId: input.command.threadId,
        runId: targetRun.id,
        nodeId: nextRootNodeId,
        providerInstanceId: input.modelSelection.instanceId,
        occurredAt: now,
        payload: restartedRun,
      });
      yield* emitEvent({
        type: "run-attempt.created",
        threadId: input.command.threadId,
        runId: targetRun.id,
        nodeId: nextRootNodeId,
        providerInstanceId: input.modelSelection.instanceId,
        occurredAt: now,
        payload: nextAttempt,
      });
      yield* emitEvent({
        type: "node.updated",
        threadId: input.command.threadId,
        runId: targetRun.id,
        nodeId: nextRootNodeId,
        providerInstanceId: input.modelSelection.instanceId,
        occurredAt: now,
        payload: nextRootNode,
      });
      yield* emitEvent({
        type: "checkpoint-scope.created",
        threadId: input.command.threadId,
        runId: targetRun.id,
        nodeId: nextRootNodeId,
        providerInstanceId: input.modelSelection.instanceId,
        occurredAt: now,
        payload: ensuredCheckpointScope,
      });
      yield* appendSteeringMessage({
        runId: targetRun.id,
        nodeId: nextRootNodeId,
        providerTurnId: null,
        providerThreadId: restartProviderThread.id,
        providerInstanceId: input.modelSelection.instanceId,
      });
      const interruptedAttemptId = targetRun.activeAttemptId;
      if (interruptedAttemptId === null) {
        return yield* new OrchestratorDispatchError({
          commandId: input.command.commandId,
          commandType: input.command.type,
          cause: `Active run ${targetRun.id} has no attempt to interrupt.`,
        });
      }
      yield* Ref.update(input.effects, (existing) => [
        ...existing,
        {
          id: `effect:${input.command.commandId}:provider-turn.restart:${providerTurn.id}`,
          commandId: input.command.commandId,
          threadId: input.command.threadId,
          request: {
            type: "provider-turn.restart",
            providerSessionId,
            providerThreadId: providerThread.id,
            providerTurnId: providerTurn.id,
            interruptedAttemptId,
            runId: targetRun.id,
            ...(restartSessionTransition === null
              ? {}
              : { sessionTransition: restartSessionTransition }),
          },
        } satisfies PendingOrchestrationEffectV2,
      ]);
    });

  // A refused usage-limit resume is accepted without effect, so the worker's
  // delivery is not retried. A snooze since the arm retires the arm: the
  // resume after the snooze needs a fresh one.
  const refuseLimitResume = (
    command: Extract<OrchestrationV2Command, { readonly type: "message.dispatch" }>,
    events: Ref.Ref<Array<OrchestrationV2DomainEvent>>,
    projection: OrchestrationV2ThreadProjection,
    runId: RunId,
    armedBy: (requestId: CommandId | undefined) => boolean,
    nowMs: number,
  ) =>
    Effect.gen(function* () {
      const recovery = projection.thread.limitRecovery;
      yield* emit(
        events,
        command,
      )({
        type: "thread.metadata-updated",
        threadId: command.threadId,
        occurredAt: DateTime.makeUnsafe(nowMs),
        payload: {
          ...projection.thread,
          ...(recovery?.autoResume &&
          armedBy(recovery.requestId) &&
          recovery.runId === runId &&
          projection.thread.snoozedUntil != null &&
          DateTime.toEpochMillis(projection.thread.snoozedUntil) > nowMs
            ? { limitRecovery: { ...recovery, requestId: command.commandId } }
            : {}),
        },
      });
    });

  const dispatchMessage = (
    command: Extract<OrchestrationV2ServerCommand, { readonly type: "message.dispatch" }>,
    events: Ref.Ref<Array<OrchestrationV2DomainEvent>>,
    effects: Ref.Ref<Array<PendingOrchestrationEffectV2>>,
  ) =>
    Effect.gen(function* () {
      let projection = yield* getProjectionWithPendingEvents(command.threadId, events);
      // A thread moved to another project would work in the wrong project's
      // folder and memory, whatever starts the turn: a send, a wake or an
      // answer to a question it asked. Its replacement thread takes the work.
      const movedTo = projection.thread.movedTo;
      if (movedTo != null) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause:
            movedTo.kind === "handoff"
              ? `This thread continues on ${movedTo.machineLabel ?? "another machine"} in "${movedTo.title}" (${movedTo.threadId}); it no longer starts turns here.`
              : `This thread moved to another project. Continue in its new thread "${movedTo.title}" (${movedTo.threadId}).`,
        });
      }
      // Handoff mode: one execution owner per thread. A fenced or stale copy never starts a turn.
      const handoffRefusal =
        (yield* handoffGate.check(command.threadId)) ??
        (yield* coordinatorGate.check(command.threadId));
      if (handoffRefusal !== null) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: handoffRefusal,
        });
      }
      // A tick or recovery selected before Resolve may arrive after it.
      // Reject it before it can clear settlement or re-enqueue the work.
      if (resolutionBlocksDelivery(command) && hasResolutionHold(projection.runs)) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: RESOLUTION_HOLD_REASON,
        });
      }
      if (continuesUnofferedStartOnlyRun(command, projection))
        return yield* startRefusal(command, START_ONLY_NOT_CONTINUED);
      // Advisor retries exhaust a finite configured order. Recheck the source
      // failure below before admitting this server continuation.
      const gatewayRetry =
        projection.thread.purpose === "advisor" &&
        command.creationSource === "server" &&
        command.manualContinuationOfRunId !== undefined &&
        command.messageId ===
          PROVIDER_FALLBACK_MESSAGE_PREFIX +
            command.threadId +
            ":" +
            command.manualContinuationOfRunId &&
        command.commandId.toString() === command.messageId.toString();
      // A thread whose last runs all failed stops re-running itself.
      const breakerRefusal = failedRunBreakerRefusal(
        !gatewayRetry && isBreakerGuardedRun(command),
        projection.runs,
        projection.messages,
      );
      if (breakerRefusal !== null) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: breakerRefusal,
        });
      }
      // Stop can land after the recovery worker reads the blocked report.
      if (command.limitBlockedReportRunId !== undefined) {
        const latest = latestExecutedRun(projection.runs);
        if (latest?.id !== command.limitBlockedReportRunId || latest.status !== "completed")
          return yield* startRefusal(command, "The blocked report is no longer current.");
        if (yield* stopHoldsLimitResume(command, projection, latest.id))
          return yield* startRefusal(command, STOPPED_THREAD_REFUSAL);
      }
      // Provider fallback continues a stopped thread by itself, on the same
      // provider or another one. After a person's Stop it waits for them, like
      // recovery's resume. The run it names and the thread's last run both count:
      // a later hop names the first run, and Stop marks the last.
      if (isFallbackContinuation(command)) {
        const named =
          command.manualContinuationOfRunId ??
          fallbackMove(command.threadId, command.messageId)?.runId;
        const latest = latestExecutedRun(projection.runs)?.id;
        for (const runId of new Set([named, latest])) {
          if (runId === undefined) continue;
          if (yield* stopHoldsLimitResume(command, projection, RunId.make(runId))) {
            return yield* new OrchestratorDispatchError({
              commandId: command.commandId,
              commandType: command.type,
              cause: STOPPED_THREAD_REFUSAL,
            });
          }
        }
      }
      if (command.manualContinuationOfRunId !== undefined) {
        const source = projection.runs.find((run) => run.id === command.manualContinuationOfRunId);
        const limited = latestRootProviderFailure(source ?? null, projection.turnItems);
        if (
          command.dispatchMode.type !== "start_immediately" ||
          source === undefined ||
          (source.status !== "interrupted" &&
            !(
              source.status === "failed" &&
              (limited?.class === "usage_limit" ||
                (gatewayRetry && isAdvisorGatewayFailure(limited)))
            ) &&
            // A person's Continue after a provider, storage or busy-turn
            // failure. Server automation never reopens a failed run this way.
            !(
              source.status === "failed" &&
              command.createdBy === "user" &&
              command.creationSource !== "server" &&
              isContinuableProviderFailure(limited)
            ) &&
            !(source.status === "failed" && isRoutedEscalation(projection.thread, command))) ||
          latestExecutedRun(projection.runs)?.id !== source.id ||
          projection.thread.archivedAt !== null ||
          projection.thread.deletedAt !== null ||
          isBlockingRuntimeRequest(projection, source.id)
        ) {
          return yield* new OrchestratorDispatchError({
            commandId: command.commandId,
            commandType: command.type,
            cause: "This thread can no longer be resumed from that run.",
          });
        }
        // A person's Continue on a limit stop would start on a shared CLI
        // process still signed in to the previous subscription (it is
        // replaced once its other turns end), and stop on the same limit.
        // Checked for the instance it continues on, which a "Continue with
        // <another provider>" choice changes.
        const continuesOn = (command.modelSelection ?? projection.thread.modelSelection).instanceId;
        if (
          !isLimitRecoveryResume(command) &&
          source.status === "failed" &&
          (limited?.class === "usage_limit" ||
            (gatewayRetry && isAdvisorGatewayFailure(limited))) &&
          (yield* providerSessions.replacementPending?.(continuesOn) ?? Effect.succeed(false))
        ) {
          return yield* new OrchestratorDispatchError({
            commandId: command.commandId,
            commandType: command.type,
            cause:
              "Another thread is still running on the previous subscription in this CLI. Continue again when its turn ends.",
          });
        }
        // Usage-limit recovery may resume a derived stop as a plain
        // continuation. It is still the recovery's own resume, so it takes the
        // recovery's checks here, under the thread lock: a cancel, Settle,
        // snooze, switch or newer arm committed since the worker read the
        // thread wins over it. Its id ends with the arm's request id.
        if (isLimitRecoveryResume(command)) {
          const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
          const armedBy = (requestId: CommandId | undefined) =>
            command.commandId.endsWith(`:${requestId ?? "legacy"}`);
          if (
            !limitRecoveryResumeAllowed(projection, source.id, armedBy, nowMs, command.commandId) ||
            (yield* stopHoldsLimitResume(command, projection, source.id))
          ) {
            yield* refuseLimitResume(command, events, projection, source.id, armedBy, nowMs);
            return;
          }
        }
      }
      if (command.usageLimitContinuationOfRunId !== undefined) {
        const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
        if (
          command.dispatchMode.type !== "start_immediately" ||
          command.modelSelection !== undefined ||
          !limitRecoveryResumeAllowed(
            projection,
            command.usageLimitContinuationOfRunId,
            (requestId) => requestId === command.usageLimitRecoveryRequestId,
            nowMs,
            isLimitRecoveryResume(command) ? command.commandId : undefined,
          ) ||
          (yield* stopHoldsLimitResume(command, projection, command.usageLimitContinuationOfRunId))
        ) {
          yield* refuseLimitResume(
            command,
            events,
            projection,
            command.usageLimitContinuationOfRunId,
            (requestId) => requestId === command.usageLimitRecoveryRequestId,
            nowMs,
          );
          return;
        }
      }

      // Recovery never resumes a detour onto API credits the project's rule
      // no longer allows; the way back takes the thread home instead.
      if (
        (command.usageLimitContinuationOfRunId !== undefined || isLimitRecoveryResume(command)) &&
        Option.isSome(serverSettings)
      ) {
        const settings = yield* serverSettings.value.getSettings.pipe(mapDispatchError(command));
        const rule = resolveProjectSettings(settings, projection.thread.projectId).settings;
        const stoppedRunId =
          command.usageLimitContinuationOfRunId ?? latestExecutedRun(projection.runs)?.id;
        if (
          stoppedRunId !== undefined &&
          apiCreditDetourResumeRefused(projection.thread, projection.runs, rule)
        ) {
          const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
          yield* refuseLimitResume(command, events, projection, stoppedRunId, () => false, nowMs);
          return;
        }
      }

      if (command.restartContinuationOfRunId !== undefined) {
        const source = projection.runs.find((run) => run.id === command.restartContinuationOfRunId);
        if (
          !source ||
          // A continuation the provider never took is started again.
          (((source.status !== "cancelled" && source.status !== "interrupted") ||
            isRestartNoteSource(source, projection.providerTurns)) &&
            !continuationFailedBeforePrompt(
              source,
              projection.providerTurns,
              projection.attempts,
            )) ||
          projection.thread.archivedAt !== null ||
          projection.thread.deletedAt !== null ||
          projection.thread.providerInstanceId !== source.providerInstanceId ||
          // Held queued runs never started; they wait behind the continuation.
          // Neither did the queued messages the update cancelled before it stopped the run.
          projection.runs.some(
            (run) =>
              run.id !== source.id &&
              run.status !== "queued" &&
              !cancelledForUpdate(run) &&
              runRanAfter(run, source),
          ) ||
          !(yield* onlyUpdateStoppedRun(command, command.threadId, source))
        ) {
          // Preserve the current row so stale automatic deliveries receive an
          // accepted receipt without changing work or repeatedly retrying.
          yield* emit(
            events,
            command,
          )({
            type: "thread.metadata-updated",
            threadId: command.threadId,
            occurredAt: yield* DateTime.now,
            payload: projection.thread,
          });
          return;
        }
      }

      if (projection.thread.settledOverride !== null) {
        const now = yield* DateTime.now;
        const thread: OrchestrationV2AppThread = {
          ...projection.thread,
          settledOverride: null,
          settledAt: null,
          unsettledAt:
            projection.thread.settledOverride === "active"
              ? (projection.thread.unsettledAt ?? null)
              : now,
          updatedAt: now,
        };
        yield* emit(
          events,
          command,
        )({
          type: "thread.unsettled",
          threadId: command.threadId,
          providerInstanceId: thread.providerInstanceId,
          occurredAt: now,
          payload: thread,
        });
        projection = yield* getProjectionWithPendingEvents(command.threadId, events);
      }
      if (projection.thread.snoozedUntil != null) {
        const now = yield* DateTime.now;
        const thread: OrchestrationV2AppThread = {
          ...projection.thread,
          snoozedUntil: null,
          snoozedAt: null,
          updatedAt: now,
        };
        yield* emit(
          events,
          command,
        )({
          type: "thread.unsnoozed",
          threadId: command.threadId,
          providerInstanceId: thread.providerInstanceId,
          occurredAt: now,
          payload: thread,
        });
        projection = yield* getProjectionWithPendingEvents(command.threadId, events);
      }
      const userMessages = projection.messages.filter((message) => message.role === "user");
      const onlyMaintenanceHistory =
        userMessages.length > 0 && userMessages.every(isNativeMaintenanceCommand);
      // A name someone gave the thread before its first real message stays. Generation only
      // replaces the default, this message's seed, a maintenance command's text or a fork's name.
      const currentTitle = projection.thread.title.trim();
      const automaticTitleSeed = projection.thread.automaticTitleSeed;
      const titleIsAutomatic =
        automaticTitleSeed === undefined
          ? currentTitle === "New thread" ||
            currentTitle === command.titleSeed?.trim() ||
            userMessages.some((message) => message.text.trim() === currentTitle)
          : automaticTitleSeed === currentTitle;
      if (
        !isNativeMaintenanceCommand(command) &&
        titleIsAutomatic &&
        ((command.titleSeed !== undefined &&
          (yield* projectionStore
            .getMessageCount(command.threadId)
            .pipe(mapDispatchError(command))) === 0) ||
          (command.createdBy === "user" && onlyMaintenanceHistory))
      ) {
        const now = yield* DateTime.now;
        const thread: OrchestrationV2AppThread = {
          ...projection.thread,
          title: command.titleSeed ?? projection.thread.title,
          automaticTitleSeed: null,
          titleRegeneration: { requestId: command.commandId, startedAt: now },
          updatedAt: now,
        };
        yield* emit(
          events,
          command,
        )({
          type: "thread.metadata-updated",
          threadId: command.threadId,
          providerInstanceId: thread.providerInstanceId,
          occurredAt: now,
          payload: thread,
        });
        yield* Ref.update(effects, (existing) => [
          ...existing,
          pendingThreadTitleGenerationEffect(command.commandId, command.threadId, {
            type: "initial",
            messageId: command.messageId,
          }),
        ]);
        projection = yield* getProjectionWithPendingEvents(command.threadId, events);
      }
      // The message that says a reported usage limit is gone is the answer to
      // that blocker. An open decision outlives ordinary messages, so this one
      // closes it by name (1301 AC-05, 1737 AC-06).
      if (command.limitBlockedReportRunId !== undefined) {
        const now = yield* DateTime.now;
        yield* emit(
          events,
          command,
        )({
          type: "thread.metadata-updated",
          threadId: command.threadId,
          providerInstanceId: projection.thread.providerInstanceId,
          occurredAt: now,
          payload: { ...projection.thread, reportBlockerDismissedAt: now, updatedAt: now },
        });
        projection = yield* getProjectionWithPendingEvents(command.threadId, events);
      }
      if (
        command.authorityEndsAt !== undefined &&
        DateTime.toEpochMillis(yield* DateTime.now) >= command.authorityEndsAt
      )
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: START_AUTHORITY_ENDED,
        });
      const modelSelection = command.modelSelection ?? projection.thread.modelSelection;
      let dispatchMode = resolveMessageDispatchIntent(
        projection,
        command.dispatchMode,
        command.deliveryIntent,
      );
      if (dispatchMode.type === "steer_active") {
        const targetRunId = dispatchMode.targetRunId;
        const target = projection.runs.find((run) => run.id === targetRunId);
        const turn = latestProviderTurnForAttempt(
          projection.providerTurns.filter((candidate) => candidate.nodeId === target?.rootNodeId),
          target?.activeAttemptId,
        );
        // The client may still show a running turn while its completion is being
        // projected. Preserve the submission as a new turn when steering is too late.
        if (
          target !== undefined &&
          (target.status === "completed" ||
            ((target.status === "running" || target.status === "waiting") &&
              turn !== undefined &&
              turn.status === "completed"))
        ) {
          dispatchMode = { type: "start_immediately" };
        }
      }
      if (
        command.manualCodexCreditIntent !== undefined &&
        (!manualCreditDispatchAllowed({ ...command, dispatchMode: command.dispatchMode.type }) ||
          !manualCreditDispatchAllowed({ ...command, dispatchMode: dispatchMode.type }) ||
          !manualCreditBindingMatches(
            command.manualCodexCreditIntent,
            modelSelection,
            DateTime.toEpochMillis(yield* DateTime.now),
          ) ||
          projection.runs.some(isBlockingRun))
      ) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: "Existing credits require a fresh explicit human Send on this account and model.",
        });
      }
      if (
        command.notification !== undefined &&
        (command.createdBy !== "agent" ||
          (command.creationSource !== "server" && command.creationSource !== "provider") ||
          dispatchMode.type !== "queue_after_active")
      ) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: "Notifications must be server- or provider-created queued messages.",
        });
      }
      let delegatedCompletion:
        | OrchestrationV2ConversationMessage["delegatedCompletion"]
        | undefined;
      if (command.delegatedCompletion !== undefined) {
        const requestedCompletion = command.delegatedCompletion;
        if (
          command.createdBy !== "agent" ||
          command.creationSource !== "server" ||
          dispatchMode.type !== "queue_after_active"
        ) {
          return yield* new OrchestratorDispatchError({
            commandId: command.commandId,
            commandType: command.type,
            cause: "Delegated completion delivery must be a server-created queued message.",
          });
        }
        const parentRun = projection.runs.find(
          (candidate) => candidate.id === requestedCompletion.parentRunId,
        );
        const delivery = parentRun?.delegatedCompletion?.delivery;
        if (
          parentRun?.delegatedCompletion?.disposition !== "open" ||
          delivery === null ||
          delivery === undefined ||
          delivery.generation !== requestedCompletion.generation ||
          delivery.messageId !== command.messageId ||
          (projection.messages.some((candidate) => candidate.id === command.messageId) &&
            !isUndeliveredMailboxSteer(projection, command.messageId))
        ) {
          return yield* new OrchestratorDispatchError({
            commandId: command.commandId,
            commandType: command.type,
            cause: "Delegated completion delivery is no longer dispatchable.",
          });
        }
        delegatedCompletion = {
          parentRunId: requestedCompletion.parentRunId,
          generation: delivery.generation,
          taskIds: delivery.taskIds,
        };
      }
      // Route durable mailbox deliveries under the thread lock, using the live
      // session's capabilities. Never interrupt/restart a turn for a notification.
      if (
        delegatedCompletion !== undefined &&
        delegatedCompletion.taskIds.every(
          (id) => projection.subagents.find((task) => task.id === id)?.completionWake === "always",
        )
      ) {
        const active = projection.runs.find((run) => run.status === "running");
        const providerThread = projection.providerThreads.find(
          (row) => row.id === active?.providerThreadId,
        );
        const activeTurn = projection.providerTurns.find(
          (turn) => turn.runAttemptId === active?.activeAttemptId && turn.status === "running",
        );
        const activeMessage = projection.messages.find(
          (message) => message.id === active?.userMessageId,
        );
        if (
          active !== undefined &&
          activeTurn !== undefined &&
          providerThread?.providerSessionId != null &&
          (activeMessage === undefined || !isNativeMaintenanceCommand(activeMessage))
        ) {
          const session = yield* providerSessions
            .get(providerThread.providerSessionId)
            .pipe(Effect.orElseSucceed(() => Option.none()));
          if (
            Option.isSome(session) &&
            session.value.providerSession.capabilities.turns.supportsActiveSteering &&
            session.value.providerSession.capabilities.turns.activeSteeringInterruptsTools !== true
          ) {
            dispatchMode = { type: "steer_active", targetRunId: active.id };
          }
        }
      }
      // An idle handoff continuation carries its note and transcript into its first turn.
      const handoffContext =
        delegatedCompletion === undefined &&
        projection.runs.length === 0 &&
        handoffGate.pendingSeed !== undefined
          ? yield* handoffGate.pendingSeed(command.threadId)
          : null;
      // A server continuation of a run whose question to the person is still
      // open repeats the question: the open question does not hold the thread,
      // and "continue" alone would leave the provider past it.
      const continuedRunId =
        isServerContinuation(command) && !isNativeMaintenanceCommand(command)
          ? (command.usageLimitContinuationOfRunId ??
            command.manualContinuationOfRunId ??
            latestExecutedRun(projection.runs)?.id ??
            null)
          : null;
      const openQuestionIds =
        continuedRunId === null ? [] : openMessageQuestionIds(projection, continuedRunId);
      const questionReminder =
        openQuestionIds.length === 0
          ? ""
          : openQuestionReminder(
              (yield* projectionStore
                .getThreadRecords(command.threadId, ["turnItems"], {
                  turnItemTypes: ["user_input_request"],
                  turnItemRunIds: [continuedRunId],
                })
                .pipe(mapDispatchError(command))).turnItems.flatMap((item) =>
                item.type === "user_input_request" && openQuestionIds.includes(item.requestId)
                  ? item.questions
                  : [],
              ),
            );
      // A resume the account change allowed says the limit is gone, and
      // repeats a message the limit kept from the provider.
      const commandText = limitLiftedResumeText(command, projection) ?? command.text;
      const dispatchText =
        delegatedCompletion === undefined
          ? `${handoffContext === null ? "" : `${handoffContext}\n\n---\n\n`}${commandText}${questionReminder}`
          : delegatedCompletionWakeText(delegatedCompletion.taskIds, projection.subagents);
      const sourcePlanProjection =
        command.sourcePlanRef === undefined
          ? null
          : yield* getProjectionWithPendingEvents(command.sourcePlanRef.threadId, events);
      // Command projections leave plans out, so read the source plan directly.
      const sourcePlanArtifact =
        command.sourcePlanRef === undefined
          ? undefined
          : yield* projectionStore
              .getPlan(command.sourcePlanRef.threadId, command.sourcePlanRef.planId)
              .pipe(mapDispatchError(command));
      const sourcePlan = sourcePlanArtifact?.kind === "proposed_plan" ? sourcePlanArtifact : null;
      if (command.sourcePlanRef !== undefined && sourcePlan === null) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Proposed plan ${command.sourcePlanRef.planId} does not exist on thread ${command.sourcePlanRef.threadId}.`,
        });
      }
      if (
        sourcePlanProjection !== null &&
        sourcePlanProjection.thread.projectId !== projection.thread.projectId
      ) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Proposed plan ${command.sourcePlanRef?.planId} belongs to a different project.`,
        });
      }
      if (sourcePlan !== null && sourcePlan.status !== "active") {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Proposed plan ${sourcePlan.id} is not active.`,
        });
      }
      const completeSourcePlan = (occurredAt: DateTime.Utc) =>
        sourcePlan === null
          ? Effect.void
          : emit(
              events,
              command,
            )({
              type: "plan.updated",
              threadId: sourcePlan.threadId,
              ...(sourcePlan.runId === null ? {} : { runId: sourcePlan.runId }),
              nodeId: sourcePlan.nodeId,
              occurredAt,
              payload: { ...sourcePlan, status: "completed" },
            });

      // A busy composer defers its pick until send. Record the choice even
      // when the person re-selects the stand-in, steers or queues the run.
      // Inherited model echoes and context-window variants keep their origin.
      if (
        command.modelSelectionExplicit &&
        command.modelSelection &&
        command.createdBy === "user" &&
        (command.creationSource === "web" || command.creationSource === "mobile") &&
        !command.manualCodexCreditIntent &&
        !isNativeMaintenanceCommand(command) &&
        !variantOnly(projection.thread.modelSelection, modelSelection)
      ) {
        const pickedAt = yield* DateTime.now;
        // Later option changes in this dispatch also spread the projection.
        // They must not restore the origin just cancelled by the person.
        projection = {
          ...projection,
          thread: {
            ...projection.thread,
            launchFallbackFrom: null,
            limitPreswitchFrom: null,
            limitSelectionBoundary: { atMs: DateTime.toEpochMillis(pickedAt), returned: false },
            updatedAt: pickedAt,
          },
        };
        yield* emit(
          events,
          command,
        )({
          type: "thread.model-selection-updated",
          threadId: command.threadId,
          providerInstanceId: projection.thread.providerInstanceId,
          occurredAt: pickedAt,
          payload: projection.thread,
        });
      }
      if (dispatchMode.type === "steer_active" || dispatchMode.type === "restart_active") {
        yield* dispatchSteerIntoRun({
          command,
          events,
          effects,
          projection,
          modelSelection:
            delegatedCompletion === undefined
              ? modelSelection
              : (projection.runs.find((run) => run.id === dispatchMode.targetRunId)
                  ?.modelSelection ?? modelSelection),
          delegatedCompletion,
          targetRunId: dispatchMode.targetRunId,
          messageId: command.messageId,
          text: dispatchText,
          ...(command.context ? { context: command.context } : {}),
          attachments: command.attachments,
          createdBy: command.createdBy,
          creationSource: command.creationSource,
          ...(command.scheduledTaskId === undefined
            ? {}
            : { scheduledTaskId: command.scheduledTaskId }),
          ...(command.senderThreadId === undefined
            ? {}
            : { senderThreadId: command.senderThreadId }),
          senderRunId: command.senderRunId,
          ...(command.spoken === undefined ? {} : { spoken: command.spoken }),
          forceRestart: dispatchMode.type === "restart_active",
        });
        return;
      }

      // A server continuation moving the thread off a provider that is limited or
      // cannot open: wakes buffered by that provider are delivered as plain text,
      // so they follow the thread like the server's own notifications. Queued
      // sends that took the thread's model go with the thread too; left on the
      // old model, the first one to start would switch the thread back.
      // The hold releases below rewrite held runs, so they carry the new model too.
      const runsFollowingContinuation = new Set<RunId>();
      const releasedHeldRun = (run: OrchestrationV2Run): OrchestrationV2Run => ({
        ...releaseHold(run),
        ...(runsFollowingContinuation.has(run.id) ? { modelSelection } : {}),
      });
      if (isServerContinuation(command) && !isNativeMaintenanceCommand(command)) {
        const now = yield* DateTime.now;
        for (const { run } of inheritedRunsLeftOnPreviousSelection(projection, modelSelection)) {
          runsFollowingContinuation.add(run.id);
          if (run.queueHeld === true) continue;
          yield* emit(
            events,
            command,
          )({
            type: "run.updated",
            threadId: command.threadId,
            runId: run.id,
            providerInstanceId: run.providerInstanceId,
            occurredAt: now,
            payload: { ...run, modelSelection },
          });
        }
        for (const { run, message } of wakesLeftOnAnotherInstance(projection, modelSelection)) {
          yield* emit(
            events,
            command,
          )({
            type: "message.updated",
            threadId: command.threadId,
            runId: run.id,
            ...(run.rootNodeId === null ? {} : { nodeId: run.rootNodeId }),
            providerInstanceId: run.providerInstanceId,
            occurredAt: now,
            payload: { ...message, creationSource: "server", updatedAt: now },
          });
        }
      }
      const activeProviderThread = projection.providerThreads.find(
        (candidate) => candidate.id === projection.thread.activeProviderThreadId,
      );
      const activeRun = projection.runs.find(isBlockingRun);
      const pendingMergeBackTransfers = pendingMergeBackTransfersForThread(projection);
      // A wake or delivered result for a thread the usage limit stopped would
      // only hit the limit again and push its recovery back. It queues without
      // a hold: startNextQueuedRun leaves the queue alone while the limit stop
      // is the latest run, so it follows the recovery's resume, a person's send
      // or any later turn, and never takes a person's hold shape.
      const heldBehindLimit =
        activeRun === undefined &&
        dispatchMode.type === "queue_after_active" &&
        isAutomaticDelivery(command) &&
        limitStopStillHolds(projection, DateTime.toEpochMillis(yield* DateTime.now));
      const shouldQueue =
        heldBehindLimit ||
        (activeRun !== undefined &&
          (dispatchMode.type === "defer_start" ||
            dispatchMode.type === "start_immediately" ||
            dispatchMode.type === "queue_after_active"));
      if (shouldQueue) {
        if (command.startOnly === true)
          return yield* new OrchestratorDispatchError({
            commandId: command.commandId,
            commandType: command.type,
            cause: START_ONLY_WOULD_QUEUE,
          });
        if (pendingMergeBackTransfers.length > 0) {
          return yield* new OrchestratorDispatchError({
            commandId: command.commandId,
            commandType: command.type,
            cause: `Thread ${command.threadId} has a pending merge-back transfer; queued merge-back consumption is not implemented yet.`,
          });
        }
        const queueBehind = activeRun ?? latestExecutedRun(projection.runs);
        const queueProviderThread =
          activeProviderThread ??
          projection.providerThreads.find(
            (candidate) => candidate.id === queueBehind?.providerThreadId,
          );
        if (queueProviderThread === undefined) {
          return yield* new OrchestratorDispatchError({
            commandId: command.commandId,
            commandType: command.type,
            cause: `Run ${queueBehind?.id ?? "(none)"} has no provider thread for queued dispatch.`,
          });
        }
        const now = yield* DateTime.now;
        const ordinal = nextRunOrdinal(projection);
        const runId = idAllocator.derive.run({ threadId: command.threadId, ordinal });
        const releasesHeldQueue = messageReleasesHeldQueue(command, projection.runs);
        const targetProviderThread =
          modelSelection.instanceId === queueProviderThread.providerInstanceId
            ? queueProviderThread
            : rootProviderThreadsForProvider(projection, modelSelection.instanceId)[0];
        const queuedAdapter = yield* providerAdapters
          .get(modelSelection.instanceId)
          .pipe(mapDispatchError(command));
        const selectedProviderSession =
          targetProviderThread?.providerSessionId === null ||
          targetProviderThread?.providerSessionId === undefined
            ? undefined
            : projection.providerSessions.find(
                (candidate) => candidate.id === targetProviderThread.providerSessionId,
              );
        const queuedCapabilities =
          selectedProviderSession?.capabilities ??
          (yield* queuedAdapter.getCapabilities().pipe(mapDispatchError(command)));
        yield* enforceCommandPolicy(command)(
          commandPolicy.ensureQueuedMessages({
            commandId: command.commandId,
            threadId: command.threadId,
            providerInstanceId: modelSelection.instanceId,
            capabilities: queuedCapabilities,
          }),
        );
        const queuedProviderThread: OrchestrationV2ProviderThread = targetProviderThread ?? {
          id: idAllocator.derive.providerThread({
            driver: queuedAdapter.driver,
            nativeThreadId: `pending:${runId}`,
          }),
          driver: queuedAdapter.driver,
          providerInstanceId: modelSelection.instanceId,
          providerSessionId: null,
          appThreadId: command.threadId,
          ownerNodeId: null,
          nativeThreadRef: null,
          nativeConversationHeadRef: null,
          status: "not_loaded",
          firstRunOrdinal: null,
          lastRunOrdinal: null,
          handoffIds: [],
          forkedFrom: null,
          createdAt: now,
          updatedAt: now,
        };
        const attemptId = idAllocator.derive.runAttempt({ runId, attemptOrdinal: 1 });
        const rootNodeId = idAllocator.derive.rootNode({ runId });
        const checkpointScope =
          activeRun?.status === "preparing"
            ? null
            : yield* runtimePolicy.resolve({ thread: projection.thread, modelSelection }).pipe(
                Effect.flatMap((resolvedRuntimePolicy) =>
                  checkpointService.prepareRootRunScope({
                    threadId: command.threadId,
                    runId,
                    rootNodeId,
                    providerThreadId: queuedProviderThread.id,
                    cwd:
                      resolvedRuntimePolicy.cwd ??
                      selectedProviderSession?.cwd ??
                      projection.thread.worktreePath ??
                      process.cwd(),
                    createdAt: now,
                  }),
                ),
                Effect.mapError(
                  (cause) =>
                    new OrchestratorDispatchError({
                      commandId: command.commandId,
                      commandType: command.type,
                      cause,
                    }),
                ),
              );
        const run: OrchestrationV2Run = {
          id: runId,
          threadId: command.threadId,
          ordinal,
          providerInstanceId: modelSelection.instanceId,
          modelSelection,
          providerThreadId: queuedProviderThread.id,
          userMessageId: command.messageId,
          rootNodeId,
          activeAttemptId: attemptId,
          status: "queued",
          // Behind a held queue an automatic delivery is held too, keeping the order;
          // a message someone sent releases the hold instead (below).
          ...(heldBehindLimit
            ? {}
            : !releasesHeldQueue &&
                projection.runs.some(
                  (candidate) => candidate.status === "queued" && candidate.queueHeld === true,
                )
              ? personHoldsQueue(projection.runs)
                ? { queueHeld: true }
                : { queueHeld: true, queueHeldForRestart: true }
              : {}),
          queuePosition:
            Math.max(
              0,
              ...projection.runs
                .filter((candidate) => candidate.status === "queued")
                .map((candidate) => candidate.queuePosition ?? candidate.ordinal),
            ) + 1,
          requestedAt: now,
          startedAt: null,
          completedAt: null,
          checkpointId: null,
          contextHandoffId: null,
          ...(command.sourcePlanRef === undefined ? {} : { sourcePlanRef: command.sourcePlanRef }),
          ...(command.restartContinuationOfRunId === undefined
            ? {}
            : { restartContinuationOfRunId: command.restartContinuationOfRunId }),
        };
        const attempt: OrchestrationV2RunAttempt = {
          id: attemptId,
          runId,
          attemptOrdinal: 1,
          rootNodeId,
          providerInstanceId: modelSelection.instanceId,
          providerThreadId: queuedProviderThread.id,
          providerTurnId: null,
          reason: "initial",
          status: "pending",
          startedAt: null,
          completedAt: null,
        };
        const rootNode: OrchestrationV2ExecutionNode = {
          id: rootNodeId,
          threadId: command.threadId,
          runId,
          parentNodeId: null,
          rootNodeId,
          kind: "root_turn",
          status: "pending",
          countsForRun: true,
          providerThreadId: queuedProviderThread.id,
          providerTurnId: null,
          nativeItemRef: null,
          runtimeRequestId: null,
          checkpointScopeId: checkpointScope?.id ?? null,
          startedAt: null,
          completedAt: null,
        };
        const message: OrchestrationV2ConversationMessage = {
          createdBy: command.createdBy,
          creationSource: command.creationSource,
          ...(command.scheduledTaskId === undefined
            ? {}
            : { scheduledTaskId: command.scheduledTaskId }),
          ...(command.senderThreadId === undefined
            ? {}
            : { senderThreadId: command.senderThreadId }),
          ...(command.senderRunId == null ? {} : { senderRunId: command.senderRunId }),
          ...(command.spoken === undefined ? {} : { spoken: command.spoken }),
          id: command.messageId,
          threadId: command.threadId,
          runId,
          nodeId: rootNodeId,
          role: "user",
          text: dispatchText,
          ...(command.context ? { context: command.context } : {}),
          attachments: command.attachments,
          streaming: false,
          createdAt: now,
          updatedAt: now,
          ...(delegatedCompletion === undefined ? {} : { delegatedCompletion }),
          ...(command.notification === undefined ? {} : { notification: command.notification }),
        };
        const emitEvent = emit(events, command);
        if (releasesHeldQueue) {
          for (const held of projection.runs) {
            if (held.status !== "queued" || held.queueHeld !== true) continue;
            yield* emitEvent({
              type: "run.updated",
              threadId: command.threadId,
              runId: held.id,
              providerInstanceId: held.providerInstanceId,
              occurredAt: now,
              payload: releasedHeldRun(held),
            });
          }
        }
        if (targetProviderThread === undefined) {
          yield* emitEvent({
            type: "provider-thread.updated",
            threadId: command.threadId,
            providerInstanceId: modelSelection.instanceId,
            occurredAt: now,
            payload: queuedProviderThread,
          });
        }
        yield* emitEvent({
          type: "run.created",
          threadId: command.threadId,
          runId,
          nodeId: rootNodeId,
          providerInstanceId: modelSelection.instanceId,
          occurredAt: now,
          payload: run,
        });
        yield* completeSourcePlan(now);
        yield* emitEvent({
          type: "run-attempt.created",
          threadId: command.threadId,
          runId,
          nodeId: rootNodeId,
          providerInstanceId: modelSelection.instanceId,
          occurredAt: now,
          payload: attempt,
        });
        yield* emitEvent({
          type: "node.updated",
          threadId: command.threadId,
          runId,
          nodeId: rootNodeId,
          providerInstanceId: modelSelection.instanceId,
          occurredAt: now,
          payload: rootNode,
        });
        if (checkpointScope !== null) {
          yield* emitEvent({
            type: "checkpoint-scope.created",
            threadId: command.threadId,
            runId,
            nodeId: rootNodeId,
            providerInstanceId: modelSelection.instanceId,
            occurredAt: now,
            payload: yield* checkpointService.ensureScope(checkpointScope).pipe(
              Effect.mapError(
                (cause) =>
                  new OrchestratorDispatchError({
                    commandId: command.commandId,
                    commandType: command.type,
                    cause,
                  }),
              ),
            ),
          });
        }
        yield* emitEvent({
          type: "message.updated",
          threadId: command.threadId,
          runId,
          nodeId: rootNodeId,
          providerInstanceId: modelSelection.instanceId,
          occurredAt: now,
          payload: message,
        });
        const existingItem = projection.turnItems.find(
          (item) => item.type === "user_message" && item.messageId === command.messageId,
        );
        if (existingItem?.type === "user_message") {
          yield* emitEvent({
            type: "turn-item.updated",
            threadId: command.threadId,
            runId,
            nodeId: rootNodeId,
            providerInstanceId: modelSelection.instanceId,
            occurredAt: now,
            payload: {
              ...existingItem,
              runId,
              nodeId: rootNodeId,
              providerThreadId: queuedProviderThread.id,
              providerTurnId: null,
              inputIntent: "queued_turn",
              status: "pending",
              startedAt: null,
              completedAt: null,
              updatedAt: now,
            },
          });
        }
        return;
      }
      const pendingForkTransfer = pendingForkTransferForThread(projection);
      const pendingMergeBackSourceThreadIds = new Set(
        pendingMergeBackTransfers.map((transfer) => transfer.sourceThreadId),
      );
      if (pendingMergeBackSourceThreadIds.size > 1) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Thread ${command.threadId} has pending merge-back transfers from multiple forks.`,
        });
      }
      const pendingMergeBackTransfer = latestContextTransfer(pendingMergeBackTransfers);
      const supersededMergeBackTransfers = pendingMergeBackTransfers.filter(
        (transfer) => transfer.id !== pendingMergeBackTransfer?.id,
      );
      const now = yield* DateTime.now;
      // A held queue waits until someone continues the thread, and a message sent to
      // run now does. Left held, those messages would never start (the queue drains
      // only when nothing in it is held), and every message queued behind this run
      // would be held with them.
      if (messageReleasesHeldQueue(command, projection.runs)) {
        for (const run of projection.runs) {
          if (run.status !== "queued" || run.queueHeld !== true) continue;
          yield* emit(
            events,
            command,
          )({
            type: "run.updated",
            threadId: command.threadId,
            runId: run.id,
            providerInstanceId: run.providerInstanceId,
            occurredAt: now,
            payload: releasedHeldRun(run),
          });
        }
      }
      if (
        !modelSelectionsEqual(projection.thread.modelSelection, modelSelection) ||
        projection.thread.providerInstanceId !== modelSelection.instanceId
      ) {
        yield* emit(
          events,
          command,
        )({
          type:
            projection.thread.providerInstanceId === modelSelection.instanceId
              ? "thread.model-selection-updated"
              : "thread.provider-switched",
          threadId: command.threadId,
          providerInstanceId: modelSelection.instanceId,
          occurredAt: now,
          payload: {
            ...projection.thread,
            providerInstanceId: modelSelection.instanceId,
            modelSelection,
            ...launchFallbackFields(
              projection.thread,
              modelSelection,
              command.creationSource === "server",
            ),
            updatedAt: now,
          },
        });
      }
      const ordinal = nextRunOrdinal(projection);
      const runId = idAllocator.derive.run({ threadId: command.threadId, ordinal });
      const latestCompletedRun = latestCompletedHistoryRun(projection);
      const history = executedHistory(projection.runs);
      const latestHandoffRun = history.at(-1);
      const isProviderSwitch =
        activeProviderThread !== undefined &&
        activeProviderThread.providerInstanceId !== modelSelection.instanceId;
      const legacyImportItems =
        hasRunlessHistory(projection.thread) &&
        (latestCompletedRun === undefined || isProviderSwitch)
          ? yield* readHandoffItems(command.threadId, [null])
          : [];
      // Account overlays share native history. Selection commands may already
      // have updated the app thread, so classify against the native thread's owner.
      const canResumeAcrossInstances =
        isProviderSwitch &&
        activeProviderThread.nativeThreadRef !== null &&
        (yield* providerSwitchService
          .plan({
            projection: {
              ...projection,
              thread: {
                ...projection.thread,
                modelSelection: {
                  ...projection.thread.modelSelection,
                  instanceId: activeProviderThread.providerInstanceId,
                },
              },
            },
            targetModelSelection: modelSelection,
          })
          .pipe(mapDispatchError(command))).transition.type === "restart_and_resume";

      if (
        pendingForkTransfer === undefined &&
        pendingMergeBackTransfer === undefined &&
        !isProviderSwitch
      ) {
        const adapter = yield* providerAdapters.get(modelSelection.instanceId).pipe(
          Effect.mapError(
            (cause) =>
              new OrchestratorProviderAdapterError({
                commandId: command.commandId,
                providerInstanceId: modelSelection.instanceId,
                cause,
              }),
          ),
        );
        const providerSessionId =
          activeProviderThread?.providerSessionId ??
          (yield* mapDispatchError(command)(
            providerSessionIdFor({
              adapter,
              providerInstanceId: modelSelection.instanceId,
              threadId: command.threadId,
            }),
          ));
        const providerThreadId =
          activeProviderThread?.id ??
          idAllocator.derive.providerThread({
            driver: adapter.driver,
            nativeThreadId: `pending:${runId}`,
          });
        const legacyImportHandoff = shouldPrepareLegacyImportHandoff({
          historyOrigin: projection.thread.historyOrigin,
          continuationOrigin: projection.thread.continuationOrigin,
          hasCompletedRun: latestCompletedRun !== undefined,
          legacyImportItemCount: legacyImportItems.length,
        })
          ? yield* contextHandoffService
              .prepareLegacyImport({
                continuationOrigin: projection.thread.continuationOrigin,
                threadId: command.threadId,
                targetRunId: runId,
                toProviderThreadId: providerThreadId,
                toProviderInstanceId: modelSelection.instanceId,
                items: legacyImportItems,
                createdAt: now,
              })
              .pipe(mapDispatchError(command))
          : null;
        const providerThread: OrchestrationV2ProviderThread =
          activeProviderThread === undefined
            ? {
                id: providerThreadId,
                driver: adapter.driver,
                providerInstanceId: modelSelection.instanceId,
                providerSessionId,
                appThreadId: command.threadId,
                ownerNodeId: null,
                nativeThreadRef: null,
                nativeConversationHeadRef: null,
                status: "not_loaded",
                firstRunOrdinal: ordinal,
                lastRunOrdinal: ordinal,
                handoffIds: legacyImportHandoff === null ? [] : [legacyImportHandoff.id],
                forkedFrom: null,
                createdAt: now,
                updatedAt: now,
              }
            : {
                ...activeProviderThread,
                providerSessionId,
                lastRunOrdinal: ordinal,
                handoffIds: appendContextHandoffId(
                  activeProviderThread.handoffIds,
                  legacyImportHandoff?.id ?? null,
                ),
                updatedAt: now,
              };
        const attemptId = idAllocator.derive.runAttempt({ runId, attemptOrdinal: 1 });
        const rootNodeId = idAllocator.derive.rootNode({ runId });
        const checkpointScope =
          dispatchMode.type === "defer_start"
            ? null
            : yield* runtimePolicy
                .resolve({
                  thread: projection.thread,
                  modelSelection,
                })
                .pipe(
                  mapDispatchError(command),
                  Effect.flatMap((resolvedRuntimePolicy) =>
                    checkpointService.prepareRootRunScope({
                      threadId: command.threadId,
                      runId,
                      rootNodeId,
                      providerThreadId,
                      cwd:
                        resolvedRuntimePolicy.cwd ??
                        projection.thread.worktreePath ??
                        process.cwd(),
                      createdAt: now,
                    }),
                  ),
                  mapDispatchError(command),
                );
        const run: OrchestrationV2Run = {
          id: runId,
          threadId: command.threadId,
          ordinal,
          providerInstanceId: modelSelection.instanceId,
          modelSelection,
          providerThreadId,
          userMessageId: command.messageId,
          rootNodeId,
          activeAttemptId: attemptId,
          status: dispatchMode.type === "defer_start" ? "preparing" : "starting",
          queuePosition: null,
          requestedAt: now,
          startedAt: null,
          completedAt: null,
          checkpointId: null,
          contextHandoffId: legacyImportHandoff?.id ?? null,
          ...(command.manualCodexCreditIntent === undefined
            ? {}
            : { manualCodexCreditIntent: command.manualCodexCreditIntent }),
          ...(command.sourcePlanRef === undefined ? {} : { sourcePlanRef: command.sourcePlanRef }),
          ...startOnlyRunFields(command),
          ...(command.restartContinuationOfRunId === undefined
            ? {}
            : { restartContinuationOfRunId: command.restartContinuationOfRunId }),
          ...(dispatchMode.type === "defer_start" && dispatchMode.workspaceStrategy !== undefined
            ? { workspacePreparation: dispatchMode.workspaceStrategy }
            : {}),
          ...wakeWorkStartedAt(projection.runs, command),
        };
        const attempt: OrchestrationV2RunAttempt = {
          id: attemptId,
          runId,
          attemptOrdinal: 1,
          rootNodeId,
          providerInstanceId: modelSelection.instanceId,
          providerThreadId,
          providerTurnId: null,
          reason: "initial",
          status: "pending",
          startedAt: null,
          completedAt: null,
        };
        const rootNode: OrchestrationV2ExecutionNode = {
          id: rootNodeId,
          threadId: command.threadId,
          runId,
          parentNodeId: null,
          rootNodeId,
          kind: "root_turn",
          status: "pending",
          countsForRun: true,
          providerThreadId,
          providerTurnId: null,
          nativeItemRef: null,
          runtimeRequestId: null,
          checkpointScopeId: checkpointScope?.id ?? null,
          startedAt: null,
          completedAt: null,
        };
        const message: OrchestrationV2ConversationMessage = {
          createdBy: command.createdBy,
          creationSource: command.creationSource,
          ...(command.scheduledTaskId === undefined
            ? {}
            : { scheduledTaskId: command.scheduledTaskId }),
          ...(command.senderThreadId === undefined
            ? {}
            : { senderThreadId: command.senderThreadId }),
          ...(command.senderRunId == null ? {} : { senderRunId: command.senderRunId }),
          ...(command.spoken === undefined ? {} : { spoken: command.spoken }),
          id: command.messageId,
          threadId: command.threadId,
          runId,
          nodeId: rootNodeId,
          role: "user",
          text: dispatchText,
          ...(command.context ? { context: command.context } : {}),
          attachments: command.attachments,
          streaming: false,
          createdAt: now,
          updatedAt: now,
          ...(delegatedCompletion === undefined ? {} : { delegatedCompletion }),
          ...(command.notification === undefined ? {} : { notification: command.notification }),
        };
        const turnItem: OrchestrationV2TurnItem = {
          createdBy: command.createdBy,
          creationSource: command.creationSource,
          ...(command.scheduledTaskId === undefined
            ? {}
            : { scheduledTaskId: command.scheduledTaskId }),
          ...(command.senderThreadId === undefined
            ? {}
            : { senderThreadId: command.senderThreadId }),
          id: idAllocator.derive.userTurnItem({ messageId: command.messageId }),
          threadId: command.threadId,
          runId,
          nodeId: rootNodeId,
          providerThreadId,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: yield* nextTurnItemOrdinal(projection),
          status: "completed",
          title: null,
          startedAt: now,
          completedAt: now,
          updatedAt: now,
          type: "user_message",
          messageId: command.messageId,
          inputIntent: "turn_start",
          text: dispatchText,
          ...(command.context ? { context: command.context } : {}),
          attachments: command.attachments,
        };
        const preparationTurnItem: OrchestrationV2TurnItem | null =
          dispatchMode.type === "defer_start"
            ? {
                id: idAllocator.derive.turnItemFromProviderItem({
                  driver: adapter.driver,
                  nativeItemId: `workspace-preparation:${runId}`,
                }),
                threadId: command.threadId,
                runId,
                nodeId: rootNodeId,
                providerThreadId,
                providerTurnId: null,
                nativeItemRef: null,
                parentItemId: null,
                ordinal: turnItem.ordinal + 1,
                status: "running",
                title: WORKSPACE_PREPARATION_INPUT,
                startedAt: now,
                completedAt: null,
                updatedAt: now,
                type: "command_execution",
                input: WORKSPACE_PREPARATION_INPUT,
              }
            : null;
        const emitEvent = emit(events, command);
        yield* emitEvent({
          type: "provider-thread.updated",
          threadId: command.threadId,
          driver: adapter.driver,
          providerInstanceId: modelSelection.instanceId,
          occurredAt: now,
          payload: providerThread,
        });
        if (legacyImportHandoff !== null) {
          yield* emitEvent({
            type: "context-handoff.updated",
            threadId: command.threadId,
            runId,
            providerInstanceId: modelSelection.instanceId,
            occurredAt: now,
            payload: legacyImportHandoff,
          });
        }
        yield* emitEvent({
          type: "run.created",
          threadId: command.threadId,
          runId,
          nodeId: rootNodeId,
          providerInstanceId: modelSelection.instanceId,
          occurredAt: now,
          payload: run,
        });
        yield* completeSourcePlan(now);
        yield* emitEvent({
          type: "run-attempt.created",
          threadId: command.threadId,
          runId,
          nodeId: rootNodeId,
          providerInstanceId: modelSelection.instanceId,
          occurredAt: now,
          payload: attempt,
        });
        yield* emitEvent({
          type: "node.updated",
          threadId: command.threadId,
          runId,
          nodeId: rootNodeId,
          providerInstanceId: modelSelection.instanceId,
          occurredAt: now,
          payload: rootNode,
        });
        if (checkpointScope !== null) {
          yield* emitEvent({
            type: "checkpoint-scope.created",
            threadId: command.threadId,
            runId,
            nodeId: rootNodeId,
            providerInstanceId: modelSelection.instanceId,
            occurredAt: now,
            payload: checkpointScope,
          });
        }
        yield* emitEvent({
          type: "message.updated",
          threadId: command.threadId,
          runId,
          nodeId: rootNodeId,
          providerInstanceId: modelSelection.instanceId,
          occurredAt: now,
          payload: message,
        });
        yield* emitEvent({
          type: "turn-item.updated",
          threadId: command.threadId,
          runId,
          nodeId: rootNodeId,
          providerInstanceId: modelSelection.instanceId,
          occurredAt: now,
          payload: notificationTurnItem(turnItem, message, projection.subagents),
        });
        if (preparationTurnItem !== null) {
          yield* emitEvent({
            type: "turn-item.updated",
            threadId: command.threadId,
            runId,
            nodeId: rootNodeId,
            providerInstanceId: modelSelection.instanceId,
            occurredAt: now,
            payload: preparationTurnItem,
          });
        }
        const pendingEffect = {
          id: `effect:${command.commandId}:provider-turn.start:${runId}`,
          commandId: command.commandId,
          threadId: command.threadId,
          request: { type: "provider-turn.start", runId },
        } satisfies PendingOrchestrationEffectV2;
        if (dispatchMode.type !== "defer_start") {
          yield* Ref.update(effects, (existing) => [...existing, pendingEffect]);
        }
        return;
      }
      const sourceProjection =
        pendingForkTransfer === undefined
          ? null
          : yield* projectionStore
              .getThreadRecords(pendingForkTransfer.sourceThreadId, [
                "runs",
                "attempts",
                "providerThreads",
                "providerTurns",
              ])
              .pipe(
                Effect.mapError(
                  (cause) =>
                    new OrchestratorProjectionError({
                      threadId: pendingForkTransfer.sourceThreadId,
                      cause,
                    }),
                ),
              );
      const sourceRun =
        pendingForkTransfer?.sourcePoint.runId === undefined || sourceProjection === null
          ? null
          : (sourceProjection.runs.find(
              (candidate) => candidate.id === pendingForkTransfer.sourcePoint.runId,
            ) ?? null);
      const sourceProviderThread =
        sourceProjection === null || sourceRun === null
          ? undefined
          : providerThreadForRun(sourceProjection, sourceRun);
      const sourceProviderTurnId =
        sourceProjection === null || sourceRun === null || sourceRun.activeAttemptId === null
          ? undefined
          : (latestProviderTurnForAttempt(sourceProjection.providerTurns, sourceRun.activeAttemptId)
              ?.id ??
            sourceProjection.attempts.find(
              (candidate) => candidate.id === sourceRun.activeAttemptId,
            )?.providerTurnId ??
            undefined);
      if (pendingForkTransfer !== undefined) {
        if (sourceRun === null || sourceProviderThread === undefined) {
          return yield* new OrchestratorDispatchError({
            commandId: command.commandId,
            commandType: command.type,
            cause: `Pending fork transfer ${pendingForkTransfer.id} has no resolvable source provider thread.`,
          });
        }
        if (pendingForkTransfer.sourceProviderInstanceId === null) {
          return yield* new OrchestratorDispatchError({
            commandId: command.commandId,
            commandType: command.type,
            cause: `Pending fork transfer ${pendingForkTransfer.id} has no source provider.`,
          });
        }
      }

      const adapter = yield* providerAdapters.get(modelSelection.instanceId).pipe(
        Effect.mapError(
          (cause) =>
            new OrchestratorProviderAdapterError({
              commandId: command.commandId,
              providerInstanceId: modelSelection.instanceId,
              cause,
            }),
        ),
      );
      const targetProviderThread =
        isProviderSwitch && !canResumeAcrossInstances
          ? rootProviderThreadsForProvider(projection, modelSelection.instanceId)[0]
          : activeProviderThread;
      const providerSessionId =
        (canResumeAcrossInstances ? undefined : targetProviderThread?.providerSessionId) ??
        (yield* mapDispatchError(command)(
          providerSessionIdFor({
            adapter,
            providerInstanceId: modelSelection.instanceId,
            threadId: command.threadId,
          }),
        ));
      const existingProviderSession = projection.providerSessions.find(
        (candidate) => candidate.id === providerSessionId,
      );
      const resolvedRuntimePolicy = yield* runtimePolicy
        .resolve({ thread: projection.thread, modelSelection })
        .pipe(
          Effect.mapError(
            (cause) =>
              new OrchestratorDispatchError({
                commandId: command.commandId,
                commandType: command.type,
                cause,
              }),
          ),
        );

      const capabilities = yield* adapter.getCapabilities().pipe(
        Effect.mapError(
          (cause) =>
            new OrchestratorProviderAdapterError({
              commandId: command.commandId,
              providerInstanceId: modelSelection.instanceId,
              cause,
            }),
        ),
      );
      const forkExecution =
        pendingForkTransfer === undefined || sourceRun === null
          ? null
          : yield* enforceCommandPolicy(command)(
              commandPolicy.decideForkExecution({
                commandId: command.commandId,
                threadId: command.threadId,
                providerInstanceId: modelSelection.instanceId,
                capabilities,
                sameProvider:
                  pendingForkTransfer.sourceProviderInstanceId === modelSelection.instanceId,
                hasStrongNativeSource: sourceProviderThread?.nativeThreadRef?.strength === "strong",
                sourceRunStatus: sourceRun.status,
                fromSpecificTurn: sourceRun !== null,
              }),
            );
      const canResolveForkNatively = forkExecution === "native_fork";
      const requiresPortableFork = forkExecution === "portable_context";

      if (canResolveForkNatively) {
        yield* enforceCommandPolicy(command)(
          commandPolicy.ensureNativeFork({
            commandId: command.commandId,
            threadId: command.threadId,
            providerInstanceId: modelSelection.instanceId,
            capabilities,
            fromSpecificTurn: sourceRun !== null,
          }),
        );
      }

      const ensuredProviderThread: OrchestrationV2ProviderThread =
        targetProviderThread === undefined
          ? {
              id: idAllocator.derive.providerThread({
                driver: adapter.driver,
                nativeThreadId: `pending:${runId}`,
              }),
              driver: adapter.driver,
              providerInstanceId: modelSelection.instanceId,
              providerSessionId,
              appThreadId: command.threadId,
              ownerNodeId: null,
              nativeThreadRef: null,
              nativeConversationHeadRef: null,
              status: "not_loaded",
              firstRunOrdinal: ordinal,
              lastRunOrdinal: ordinal,
              handoffIds: [],
              forkedFrom:
                canResolveForkNatively && sourceProviderThread !== undefined
                  ? {
                      providerThreadId: sourceProviderThread.id,
                      ...(sourceProviderTurnId === undefined
                        ? {}
                        : { providerTurnId: sourceProviderTurnId }),
                    }
                  : null,
              createdAt: now,
              updatedAt: now,
            }
          : {
              ...targetProviderThread,
              providerInstanceId: modelSelection.instanceId,
              providerSessionId,
              updatedAt: now,
            };
      const portableForkItems =
        !requiresPortableFork || sourceProjection === null || sourceRun === null
          ? []
          : yield* readHandoffItems(sourceProjection.thread.id, [
              ...sourceProjection.runs
                .filter((run) => run.ordinal <= sourceRun.ordinal)
                .map((run) => run.id),
              ...(hasRunlessHistory(sourceProjection.thread) ? [null] : []),
            ]);
      const portableForkHandoff =
        !requiresPortableFork ||
        pendingForkTransfer === undefined ||
        sourceProjection === null ||
        sourceRun === null
          ? null
          : yield* contextHandoffService
              .prepareProviderHandoff({
                threadId: command.threadId,
                targetRunId: runId,
                transferId: pendingForkTransfer.id,
                fromProviderThreadIds:
                  sourceProviderThread === undefined ? [] : [sourceProviderThread.id],
                toProviderThreadId: ensuredProviderThread.id,
                fromProviderInstanceId: sourceRun.providerInstanceId,
                toProviderInstanceId: modelSelection.instanceId,
                coveredRunOrdinals: visibleDeltaRunOrdinals(sourceProjection, portableForkItems),
                strategy: "full_thread_summary",
                items: portableForkItems,
                runs: sourceProjection.runs,
                createdAt: now,
              })
              .pipe(
                Effect.mapError(
                  (cause) =>
                    new OrchestratorDispatchError({
                      commandId: command.commandId,
                      commandType: command.type,
                      cause,
                    }),
                ),
              );
      const requiresFullProviderSwitchContext =
        isProviderSwitch &&
        (pendingMergeBackTransfer !== undefined || targetProviderThread?.nativeThreadRef === null);
      const targetLastCompletedRun =
        targetProviderThread === undefined
          ? undefined
          : lastDeliveredRunForProviderThread(history, projection, targetProviderThread.id);
      // An Advisor retry already supplies the complete brief. Do not replay
      // earlier failed attempts (including raw gateway text) into the prompt.
      const advisorRetry =
        projection.thread.purpose === "advisor" && isFallbackContinuation(command);
      const providerSwitchCoveredRuns =
        advisorRetry ||
        !isProviderSwitch ||
        canResumeAcrossInstances ||
        latestHandoffRun === undefined
          ? []
          : historyAfter(
              history,
              requiresFullProviderSwitchContext ? undefined : targetLastCompletedRun,
            );
      const providerSwitchItems =
        providerSwitchCoveredRuns.length === 0
          ? []
          : [
              ...(latestCompletedRun !== undefined &&
              (targetProviderThread === undefined || requiresFullProviderSwitchContext)
                ? legacyImportItems
                : []),
              ...(yield* readHandoffItems(
                command.threadId,
                providerSwitchCoveredRuns.map((run) => run.id),
              )),
            ];
      const providerSwitchTransferId =
        providerSwitchCoveredRuns.length === 0 || latestHandoffRun === undefined
          ? null
          : yield* mapDispatchError(command)(
              idAllocator.allocate.contextTransfer({
                sourceThreadId: command.threadId,
                targetThreadId: command.threadId,
                type: "provider_handoff",
              }),
            );
      if (providerSwitchTransferId !== null) {
        yield* enforceCommandPolicy(command)(
          commandPolicy.ensureContextHandoff({
            commandId: command.commandId,
            threadId: command.threadId,
            providerInstanceId: modelSelection.instanceId,
            capabilities,
            strategy:
              targetProviderThread === undefined || requiresFullProviderSwitchContext
                ? "full_thread_summary"
                : "delta_context",
          }),
        );
      }
      const providerSwitchHandoff =
        providerSwitchTransferId === null || latestHandoffRun === undefined
          ? null
          : yield* contextHandoffService
              .prepareProviderHandoff({
                threadId: command.threadId,
                targetRunId: runId,
                transferId: providerSwitchTransferId,
                fromProviderThreadIds: Array.from(
                  new Set(
                    providerSwitchCoveredRuns.flatMap((run) =>
                      run.providerThreadId === null ? [] : [run.providerThreadId],
                    ),
                  ),
                ),
                toProviderThreadId: ensuredProviderThread.id,
                fromProviderInstanceId: latestHandoffRun.providerInstanceId,
                toProviderInstanceId: modelSelection.instanceId,
                coveredRunOrdinals: historyRange(providerSwitchCoveredRuns),
                strategy:
                  targetProviderThread === undefined || requiresFullProviderSwitchContext
                    ? "full_thread_summary"
                    : "delta_since_target_last_seen",
                items: providerSwitchItems,
                runs: projection.runs,
                createdAt: now,
              })
              .pipe(
                Effect.mapError(
                  (cause) =>
                    new OrchestratorDispatchError({
                      commandId: command.commandId,
                      commandType: command.type,
                      cause,
                    }),
                ),
              );
      const legacyImportRecoveryHandoff =
        isProviderSwitch &&
        !canResumeAcrossInstances &&
        latestCompletedRun === undefined &&
        legacyImportItems.length > 0
          ? yield* contextHandoffService
              .prepareLegacyImport({
                continuationOrigin: projection.thread.continuationOrigin,
                threadId: command.threadId,
                targetRunId: runId,
                toProviderThreadId: ensuredProviderThread.id,
                toProviderInstanceId: modelSelection.instanceId,
                items: legacyImportItems,
                createdAt: now,
              })
              .pipe(mapDispatchError(command))
          : null;
      const providerThread: OrchestrationV2ProviderThread = {
        ...ensuredProviderThread,
        status: "active",
        firstRunOrdinal: ensuredProviderThread.firstRunOrdinal ?? ordinal,
        lastRunOrdinal: ordinal,
        handoffIds: [
          ...ensuredProviderThread.handoffIds,
          ...[portableForkHandoff, providerSwitchHandoff, legacyImportRecoveryHandoff].flatMap(
            (handoff) => (handoff === null ? [] : [handoff.id]),
          ),
        ],
        updatedAt: now,
      };

      const attemptId = idAllocator.derive.runAttempt({ runId, attemptOrdinal: 1 });
      const rootNodeId = idAllocator.derive.rootNode({ runId });
      const emitEvent = emit(events, command);
      const mergeBackSourceProjection =
        pendingMergeBackTransfer === undefined
          ? null
          : yield* projectionStore
              .getThreadRecords(pendingMergeBackTransfer.sourceThreadId, [
                "runs",
                "attempts",
                "providerThreads",
                "providerTurns",
              ])
              .pipe(
                Effect.mapError(
                  (cause) =>
                    new OrchestratorProjectionError({
                      threadId: pendingMergeBackTransfer.sourceThreadId,
                      cause,
                    }),
                ),
              );
      const mergeBackSourceRun =
        pendingMergeBackTransfer?.sourcePoint.runId === undefined ||
        mergeBackSourceProjection === null
          ? null
          : (mergeBackSourceProjection.runs.find(
              (candidate) => candidate.id === pendingMergeBackTransfer.sourcePoint.runId,
            ) ?? null);
      if (pendingMergeBackTransfer !== undefined && mergeBackSourceRun === null) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Pending merge-back transfer ${pendingMergeBackTransfer.id} has no resolvable source run.`,
        });
      }
      const mergeBackSourceProviderThread =
        mergeBackSourceProjection === null || mergeBackSourceRun === null
          ? undefined
          : providerThreadForRun(mergeBackSourceProjection, mergeBackSourceRun);
      if (pendingMergeBackTransfer !== undefined && mergeBackSourceProviderThread === undefined) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Pending merge-back transfer ${pendingMergeBackTransfer.id} has no resolvable source provider thread.`,
        });
      }
      if (pendingMergeBackTransfer !== undefined) {
        yield* enforceCommandPolicy(command)(
          commandPolicy.ensureContextHandoff({
            commandId: command.commandId,
            threadId: command.threadId,
            providerInstanceId: modelSelection.instanceId,
            capabilities,
            strategy: "fork_delta_context",
          }),
        );
      }
      const mergeBackDeltaItems =
        mergeBackSourceProjection === null || mergeBackSourceRun === null
          ? []
          : yield* readHandoffItems(
              mergeBackSourceProjection.thread.id,
              mergeBackSourceProjection.runs
                .filter((run) => run.ordinal <= mergeBackSourceRun.ordinal)
                .map((run) => run.id),
            );
      const mergeBackHandoff =
        pendingMergeBackTransfer === undefined ||
        mergeBackSourceProjection === null ||
        mergeBackSourceRun === null ||
        mergeBackSourceProviderThread === undefined
          ? null
          : yield* contextHandoffService
              .prepareForkDelta({
                sourceThreadId: pendingMergeBackTransfer.sourceThreadId,
                targetThreadId: command.threadId,
                targetRunId: runId,
                transferId: pendingMergeBackTransfer.id,
                fromProviderThreadIds: [mergeBackSourceProviderThread.id],
                toProviderThreadId: providerThread.id,
                fromProviderInstanceId: mergeBackSourceRun.providerInstanceId,
                toProviderInstanceId: modelSelection.instanceId,
                coveredRunOrdinals: visibleDeltaRunOrdinals(
                  mergeBackSourceProjection,
                  mergeBackDeltaItems,
                ),
                deltaItems: mergeBackDeltaItems,
                createdAt: now,
              })
              .pipe(
                Effect.mapError(
                  (cause) =>
                    new OrchestratorDispatchError({
                      commandId: command.commandId,
                      commandType: command.type,
                      cause,
                    }),
                ),
              );
      const checkpointScope = yield* checkpointService
        .prepareRootRunScope({
          threadId: command.threadId,
          runId,
          rootNodeId,
          providerThreadId: providerThread.id,
          cwd:
            resolvedRuntimePolicy.cwd ??
            existingProviderSession?.cwd ??
            projection.thread.worktreePath ??
            process.cwd(),
          createdAt: now,
        })
        .pipe(
          Effect.mapError(
            (cause) =>
              new OrchestratorDispatchError({
                commandId: command.commandId,
                commandType: command.type,
                cause,
              }),
          ),
        );
      const run: OrchestrationV2Run = {
        id: runId,
        threadId: command.threadId,
        ordinal,
        providerInstanceId: modelSelection.instanceId,
        modelSelection,
        providerThreadId: providerThread.id,
        userMessageId: command.messageId,
        rootNodeId,
        activeAttemptId: attemptId,
        status: "starting",
        queuePosition: null,
        requestedAt: now,
        startedAt: null,
        completedAt: null,
        checkpointId: null,
        contextHandoffId:
          portableForkHandoff?.id ??
          providerSwitchHandoff?.id ??
          mergeBackHandoff?.id ??
          legacyImportRecoveryHandoff?.id ??
          null,
        ...(command.manualCodexCreditIntent === undefined
          ? {}
          : { manualCodexCreditIntent: command.manualCodexCreditIntent }),
        ...(command.sourcePlanRef === undefined ? {} : { sourcePlanRef: command.sourcePlanRef }),
        ...startOnlyRunFields(command),
        ...(command.restartContinuationOfRunId === undefined
          ? {}
          : { restartContinuationOfRunId: command.restartContinuationOfRunId }),
        ...wakeWorkStartedAt(projection.runs, command),
      };
      const attempt: OrchestrationV2RunAttempt = {
        id: attemptId,
        runId,
        attemptOrdinal: 1,
        rootNodeId,
        providerInstanceId: modelSelection.instanceId,
        providerThreadId: providerThread.id,
        providerTurnId: null,
        reason: "initial",
        status: "pending",
        startedAt: null,
        completedAt: null,
      };
      const rootNode: OrchestrationV2ExecutionNode = {
        id: rootNodeId,
        threadId: command.threadId,
        runId,
        parentNodeId: null,
        rootNodeId,
        kind: "root_turn",
        status: "pending",
        countsForRun: true,
        providerThreadId: providerThread.id,
        providerTurnId: null,
        nativeItemRef: null,
        runtimeRequestId: null,
        checkpointScopeId: checkpointScope.id,
        startedAt: null,
        completedAt: null,
      };
      const message: OrchestrationV2ConversationMessage = {
        createdBy: command.createdBy,
        creationSource: command.creationSource,
        ...(command.scheduledTaskId === undefined
          ? {}
          : { scheduledTaskId: command.scheduledTaskId }),
        ...(command.senderThreadId === undefined ? {} : { senderThreadId: command.senderThreadId }),
        ...(command.senderRunId == null ? {} : { senderRunId: command.senderRunId }),
        ...(command.spoken === undefined ? {} : { spoken: command.spoken }),
        id: command.messageId,
        threadId: command.threadId,
        runId,
        nodeId: rootNodeId,
        role: "user",
        text: dispatchText,
        ...(command.context ? { context: command.context } : {}),
        attachments: command.attachments,
        streaming: false,
        createdAt: now,
        updatedAt: now,
        ...(delegatedCompletion === undefined ? {} : { delegatedCompletion }),
        ...(command.notification === undefined ? {} : { notification: command.notification }),
      };
      const turnItem: OrchestrationV2TurnItem = {
        createdBy: command.createdBy,
        creationSource: command.creationSource,
        ...(command.scheduledTaskId === undefined
          ? {}
          : { scheduledTaskId: command.scheduledTaskId }),
        ...(command.senderThreadId === undefined ? {} : { senderThreadId: command.senderThreadId }),
        id: idAllocator.derive.userTurnItem({ messageId: command.messageId }),
        threadId: command.threadId,
        runId,
        nodeId: rootNodeId,
        providerThreadId: providerThread.id,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: ordinal * 100,
        status: "completed",
        title: null,
        startedAt: now,
        completedAt: now,
        updatedAt: now,
        type: "user_message",
        messageId: command.messageId,
        inputIntent: "turn_start",
        text: dispatchText,
        ...(command.context ? { context: command.context } : {}),
        attachments: command.attachments,
      };
      const activeHandoff = portableForkHandoff ?? mergeBackHandoff ?? providerSwitchHandoff;
      const handoffSourceRuns =
        portableForkHandoff !== null
          ? sourceRun === null
            ? []
            : [sourceRun]
          : providerSwitchHandoff === null
            ? mergeBackSourceRun === null
              ? []
              : [mergeBackSourceRun]
            : providerSwitchCoveredRuns;
      const handoffFromModelSelections = Array.from(
        new Map(
          handoffSourceRuns.map((run) => [
            `${run.modelSelection.instanceId}\0${run.modelSelection.model}`,
            run.modelSelection,
          ]),
        ).values(),
      );
      const handoffTurnItem: OrchestrationV2TurnItem | null =
        activeHandoff === null
          ? null
          : {
              id: idAllocator.derive.runSignalTurnItem({
                runId,
                signal: `context-handoff:${activeHandoff.id}`,
              }),
              threadId: command.threadId,
              runId,
              nodeId: rootNodeId,
              providerThreadId: providerThread.id,
              providerTurnId: null,
              nativeItemRef: null,
              parentItemId: null,
              ordinal: ordinal * 100 - 1,
              status: "completed",
              title:
                portableForkHandoff !== null
                  ? "Fork context"
                  : providerSwitchHandoff !== null
                    ? "Provider handoff"
                    : "Merge-back context",
              startedAt: now,
              completedAt: now,
              updatedAt: now,
              type: "handoff",
              contextHandoffId: activeHandoff.id,
              fromProviderThreadIds: activeHandoff.fromProviderThreadIds,
              toProviderThreadId: activeHandoff.toProviderThreadId,
              fromProviderInstanceIds: Array.from(
                new Set(handoffSourceRuns.map((run) => run.providerInstanceId)),
              ),
              toProviderInstanceId: modelSelection.instanceId,
              fromModelSelections: handoffFromModelSelections,
              toModel: modelSelection.model,
              strategy: activeHandoff.strategy,
              summary: activeHandoff.summaryText,
            };
      const nativeForkResolution: OrchestrationV2ContextTransferResolution | null =
        !canResolveForkNatively || providerThread.nativeThreadRef === null
          ? null
          : {
              strategy: "native_fork",
              providerThreadRef: providerThread.nativeThreadRef,
            };
      const portableForkResolution: OrchestrationV2ContextTransferResolution | null =
        pendingForkTransfer === undefined || portableForkHandoff === null
          ? null
          : {
              strategy: "portable_context",
              contextHandoffId: portableForkHandoff.id,
            };
      const mergeBackResolution: OrchestrationV2ContextTransferResolution | null =
        pendingMergeBackTransfer === undefined || mergeBackHandoff === null
          ? null
          : {
              strategy: "fork_delta_context",
              contextHandoffId: mergeBackHandoff.id,
            };

      if (pendingForkTransfer !== undefined && canResolveForkNatively) {
        yield* emitEvent({
          type: "context-transfer.updated",
          threadId: command.threadId,
          runId,
          providerInstanceId: modelSelection.instanceId,
          occurredAt: now,
          payload: {
            ...pendingForkTransfer,
            targetProviderInstanceId: modelSelection.instanceId,
            targetRunId: runId,
            status: "pending",
            resolution: null,
            error: null,
            updatedAt: now,
          },
        });
      }
      if (pendingForkTransfer !== undefined && portableForkResolution !== null) {
        yield* emitEvent({
          type: "context-transfer.updated",
          threadId: command.threadId,
          runId,
          providerInstanceId: modelSelection.instanceId,
          occurredAt: now,
          payload: {
            ...pendingForkTransfer,
            targetProviderInstanceId: modelSelection.instanceId,
            targetRunId: runId,
            status: "resolved_portable",
            resolution: portableForkResolution,
            error: null,
            updatedAt: now,
          },
        });
      }
      yield* emitEvent({
        type: "provider-thread.updated",
        threadId: command.threadId,
        providerInstanceId: modelSelection.instanceId,
        occurredAt: now,
        payload: providerThread,
      });
      if (portableForkHandoff !== null) {
        yield* emitEvent({
          type: "context-handoff.updated",
          threadId: command.threadId,
          runId,
          providerInstanceId: modelSelection.instanceId,
          occurredAt: now,
          payload: portableForkHandoff,
        });
      }
      if (legacyImportRecoveryHandoff !== null) {
        yield* emitEvent({
          type: "context-handoff.updated",
          threadId: command.threadId,
          runId,
          providerInstanceId: modelSelection.instanceId,
          occurredAt: now,
          payload: legacyImportRecoveryHandoff,
        });
      }
      if (
        providerSwitchTransferId !== null &&
        providerSwitchHandoff !== null &&
        latestHandoffRun !== undefined
      ) {
        const transfer: OrchestrationV2ContextTransfer = {
          id: providerSwitchTransferId,
          type: "provider_handoff",
          sourceThreadId: command.threadId,
          targetThreadId: command.threadId,
          sourcePoint: contextSourcePointForRun(projection, latestHandoffRun),
          basePoint:
            requiresFullProviderSwitchContext || targetLastCompletedRun === undefined
              ? null
              : contextSourcePointForRun(projection, targetLastCompletedRun),
          sourceProviderInstanceId: latestHandoffRun.providerInstanceId,
          targetProviderInstanceId: modelSelection.instanceId,
          targetRunId: runId,
          status: "consumed",
          resolution: {
            strategy:
              providerSwitchHandoff.strategy === "full_thread_summary"
                ? "portable_context"
                : "delta_context",
            contextHandoffId: providerSwitchHandoff.id,
          },
          createdBy: command.createdBy,
          error: null,
          createdAt: now,
          updatedAt: now,
          consumedAt: now,
        };
        yield* emitEvent({
          type: "context-transfer.created",
          threadId: command.threadId,
          runId,
          providerInstanceId: modelSelection.instanceId,
          occurredAt: now,
          payload: transfer,
        });
        yield* emitEvent({
          type: "context-handoff.updated",
          threadId: command.threadId,
          runId,
          providerInstanceId: modelSelection.instanceId,
          occurredAt: now,
          payload: providerSwitchHandoff,
        });
      }
      if (mergeBackHandoff !== null) {
        yield* emitEvent({
          type: "context-handoff.updated",
          threadId: command.threadId,
          runId,
          providerInstanceId: modelSelection.instanceId,
          occurredAt: now,
          payload: mergeBackHandoff,
        });
      }
      for (const supersededTransfer of supersededMergeBackTransfers) {
        yield* emitEvent({
          type: "context-transfer.updated",
          threadId: command.threadId,
          runId,
          providerInstanceId: modelSelection.instanceId,
          occurredAt: now,
          payload: {
            ...supersededTransfer,
            status: "superseded",
            error:
              pendingMergeBackTransfer === undefined
                ? "Superseded while consuming merge-back transfer."
                : `Superseded by merge-back transfer ${pendingMergeBackTransfer.id}.`,
            updatedAt: now,
          },
        });
      }
      if (pendingMergeBackTransfer !== undefined && mergeBackResolution !== null) {
        yield* emitEvent({
          type: "context-transfer.updated",
          threadId: command.threadId,
          runId,
          providerInstanceId: modelSelection.instanceId,
          occurredAt: now,
          payload: {
            ...pendingMergeBackTransfer,
            targetProviderInstanceId: modelSelection.instanceId,
            targetRunId: runId,
            status: "consumed",
            resolution: mergeBackResolution,
            error: null,
            updatedAt: now,
            consumedAt: now,
          },
        });
      }
      yield* emitEvent({
        type: "run.created",
        threadId: command.threadId,
        runId,
        nodeId: rootNodeId,
        providerInstanceId: modelSelection.instanceId,
        occurredAt: now,
        payload: run,
      });
      yield* completeSourcePlan(now);
      yield* emitEvent({
        type: "run-attempt.created",
        threadId: command.threadId,
        runId,
        nodeId: rootNodeId,
        providerInstanceId: modelSelection.instanceId,
        occurredAt: now,
        payload: attempt,
      });
      yield* emitEvent({
        type: "node.updated",
        threadId: command.threadId,
        runId,
        nodeId: rootNodeId,
        providerInstanceId: modelSelection.instanceId,
        occurredAt: now,
        payload: rootNode,
      });
      yield* emitEvent({
        type: "checkpoint-scope.created",
        threadId: command.threadId,
        runId,
        nodeId: rootNodeId,
        providerInstanceId: modelSelection.instanceId,
        occurredAt: now,
        payload: yield* checkpointService.ensureScope(checkpointScope).pipe(
          Effect.mapError(
            (cause) =>
              new OrchestratorDispatchError({
                commandId: command.commandId,
                commandType: command.type,
                cause,
              }),
          ),
        ),
      });
      if (handoffTurnItem !== null) {
        yield* emitEvent({
          type: "turn-item.updated",
          threadId: command.threadId,
          runId,
          nodeId: rootNodeId,
          providerInstanceId: modelSelection.instanceId,
          occurredAt: now,
          payload: handoffTurnItem,
        });
      }
      yield* emitEvent({
        type: "message.updated",
        threadId: command.threadId,
        runId,
        nodeId: rootNodeId,
        providerInstanceId: modelSelection.instanceId,
        occurredAt: now,
        payload: message,
      });
      yield* emitEvent({
        type: "turn-item.updated",
        threadId: command.threadId,
        runId,
        nodeId: rootNodeId,
        providerInstanceId: modelSelection.instanceId,
        occurredAt: now,
        payload: notificationTurnItem(turnItem, message, projection.subagents),
      });
      const forkResolution = nativeForkResolution ?? portableForkResolution;
      if (pendingForkTransfer !== undefined && forkResolution !== null) {
        yield* emitEvent({
          type: "context-transfer.updated",
          threadId: command.threadId,
          runId,
          providerInstanceId: modelSelection.instanceId,
          occurredAt: now,
          payload: {
            ...pendingForkTransfer,
            targetProviderInstanceId: modelSelection.instanceId,
            targetRunId: runId,
            status: "consumed",
            resolution: forkResolution,
            error: null,
            updatedAt: now,
            consumedAt: now,
          },
        });
      }

      if (canResumeAcrossInstances && activeProviderThread.providerSessionId !== null) {
        const previousProviderSessionId = activeProviderThread.providerSessionId;
        yield* emitEvent({
          type: "provider-session.detached",
          threadId: command.threadId,
          driver: activeProviderThread.driver,
          providerInstanceId: activeProviderThread.providerInstanceId,
          occurredAt: now,
          payload: {
            providerSessionId: previousProviderSessionId,
            detachedAt: now,
            reason: "Provider account changed; continuing the native thread.",
          },
        });
        yield* Ref.update(effects, (existing) => [
          ...existing,
          {
            id: `effect:${command.commandId}:provider-session.detach:${previousProviderSessionId}`,
            commandId: command.commandId,
            threadId: command.threadId,
            request: {
              type: "provider-session.detach",
              providerSessionId: previousProviderSessionId,
              detail: "Provider account changed; continuing the native thread.",
            },
          } satisfies PendingOrchestrationEffectV2,
        ]);
      }
      const pendingEffect = {
        id: `effect:${command.commandId}:provider-turn.start:${runId}`,
        commandId: command.commandId,
        threadId: command.threadId,
        request: { type: "provider-turn.start", runId },
      } satisfies PendingOrchestrationEffectV2;
      yield* Ref.update(effects, (existing) => [...existing, pendingEffect]);
    });

  const dispatchDelegatedTaskRequest = Effect.fn("orchestrationV2.dispatch.delegatedTaskRequest")(
    function* (
      command: Extract<OrchestrationV2ServerCommand, { readonly type: "delegated_task.request" }>,
      events: Ref.Ref<Array<OrchestrationV2DomainEvent>>,
      effects: Ref.Ref<Array<PendingOrchestrationEffectV2>>,
    ) {
      const parentProjection = yield* projectionStore
        .getThreadRecords(command.parentThreadId, [
          "runs",
          "nodes",
          "subagents",
          "providerThreads",
          "providerTurns",
          "attempts",
        ])
        .pipe(
          Effect.mapError(
            (cause) =>
              new OrchestratorProjectionError({
                threadId: command.parentThreadId,
                cause,
              }),
          ),
        );
      // An advisor only answers its parent: it starts no work and consults nobody.
      if (parentProjection.thread.purpose === "advisor") {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: "An advisor cannot delegate work or consult another advisor.",
        });
      }
      const parentRun = parentProjection.runs.find(
        (candidate) => candidate.id === command.parentRunId,
      );
      if (
        parentRun === undefined ||
        !(isBlockingRun(parentRun) || takesDelegationAfterItEnded(parentProjection.runs, parentRun))
      ) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Parent run ${command.parentRunId} is not active.`,
        });
      }
      if (yield* stopReachedRun(command, command.parentThreadId, parentRun.id)) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Parent run ${command.parentRunId} is stopping.`,
        });
      }
      const parentNode = parentProjection.nodes.find(
        (candidate) => candidate.id === command.parentNodeId,
      );
      if (
        parentNode === undefined ||
        parentNode.runId !== parentRun.id ||
        parentRun.rootNodeId === null
      ) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Parent node ${command.parentNodeId} is not part of active run ${parentRun.id}.`,
        });
      }

      const targetAdapter = yield* providerAdapters.get(command.modelSelection.instanceId).pipe(
        Effect.mapError(
          (cause) =>
            new OrchestratorProviderAdapterError({
              commandId: command.commandId,
              providerInstanceId: command.modelSelection.instanceId,
              cause,
            }),
        ),
      );

      const now = command.createdAt ?? (yield* DateTime.now);
      const taskNodeId = idAllocator.derive.delegatedTaskNode({
        commandId: command.commandId,
      });
      const childThreadId = idAllocator.derive.delegatedTaskThread({
        commandId: command.commandId,
      });
      const childMessageId = idAllocator.derive.delegatedTaskMessage({
        commandId: command.commandId,
      });
      const taskTurnItemId = idAllocator.derive.delegatedTaskTurnItem({
        commandId: command.commandId,
      });
      const taskTitle = subagentThreadTitle({
        parentTitle: parentProjection.thread.title,
        prompt: command.task,
        ...(command.title === undefined ? {} : { title: command.title }),
        ordinal: parentProjection.subagents.length + 1,
      });
      // An advisor runs in the strictest mode whatever the caller asked for:
      // a provider without a read-only sandbox then asks before it writes.
      const runtimeMode =
        command.purpose === "advisor"
          ? ("approval-required" as const)
          : yield* creationRuntimeMode(
              command,
              parentProjection.thread.projectId,
              command.runtimeMode,
            );
      yield* refuseAboveDispatchModeLimit(command, childThreadId, {
        runtimeMode,
        interactionMode: command.interactionMode,
      });
      yield* refuseNewThreadByTeamRules(
        command,
        childThreadId,
        runtimeMode,
        command.modelSelection,
        parentProjection.thread.origin?.carried,
        parentProjection.thread,
      );
      const childThread: OrchestrationV2AppThread = {
        ...makeSubagentChildThread({
          parentThread: parentProjection.thread,
          childThreadId,
          parentNodeId: taskNodeId,
          activeProviderThreadId: null,
          providerInstanceId: command.modelSelection.instanceId,
          modelSelection: command.modelSelection,
          title: taskTitle,
          now,
          createdBy: command.createdBy,
          creationSource: command.creationSource,
          ...(command.purpose === undefined ? {} : { purpose: command.purpose }),
        }),
        runtimeMode,
        interactionMode: command.purpose === "advisor" ? "default" : command.interactionMode,
        ...(command.routing === undefined ? {} : { routing: command.routing }),
        ...(command.reviewOf === undefined ? {} : { reviewOf: command.reviewOf }),
        // In the creation event, so the first turn already reads it.
        ...(command.advisorMode === undefined ? {} : { advisorMode: command.advisorMode }),
        launchFallbackFrom: command.launchFallbackFrom ?? null,
      };
      const task: OrchestrationV2Subagent = {
        id: taskNodeId,
        threadId: command.parentThreadId,
        runId: parentRun.id,
        parentNodeId: command.parentNodeId,
        origin: "app_owned",
        createdBy: command.createdBy,
        driver: targetAdapter.driver,
        providerInstanceId: command.modelSelection.instanceId,
        providerThreadId: null,
        childThreadId,
        nativeTaskRef: null,
        prompt: command.task,
        title: command.title ?? null,
        model: command.modelSelection.model,
        ...(command.routing === undefined ? {} : { routing: command.routing }),
        ...(command.completionWake === undefined ? {} : { completionWake: command.completionWake }),
        ...(command.purpose === undefined ? {} : { purpose: command.purpose }),
        status: "running",
        result: null,
        startedAt: now,
        completedAt: null,
        updatedAt: now,
      };
      const taskNode: OrchestrationV2ExecutionNode = {
        id: taskNodeId,
        threadId: command.parentThreadId,
        runId: parentRun.id,
        parentNodeId: command.parentNodeId,
        rootNodeId: parentRun.rootNodeId,
        kind: "subagent",
        status: "running",
        countsForRun: false,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        runtimeRequestId: null,
        checkpointScopeId: null,
        startedAt: now,
        completedAt: null,
      };
      const parentProviderTurn = providerTurnForRun(parentProjection, parentRun);
      const taskTurnItem: OrchestrationV2TurnItem = {
        id: taskTurnItemId,
        threadId: command.parentThreadId,
        runId: parentRun.id,
        nodeId: taskNodeId,
        providerThreadId: parentRun.providerThreadId,
        providerTurnId: parentProviderTurn?.id ?? null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: yield* nextTurnItemOrdinal(parentProjection),
        status: "running",
        title: command.title ?? taskTitle,
        startedAt: now,
        completedAt: null,
        updatedAt: now,
        type: "subagent",
        subagentId: taskNodeId,
        origin: "app_owned",
        driver: targetAdapter.driver,
        providerInstanceId: command.modelSelection.instanceId,
        childThreadId,
        prompt: command.task,
        result: null,
      };
      const emitEvent = emit(events, command);

      yield* emitEvent({
        type: "thread.created",
        threadId: childThreadId,
        driver: targetAdapter.driver,
        providerInstanceId: command.modelSelection.instanceId,
        occurredAt: now,
        payload: withCreationRaise(childThread),
      });
      yield* emitEvent({
        type: "node.updated",
        threadId: command.parentThreadId,
        runId: parentRun.id,
        nodeId: taskNodeId,
        driver: targetAdapter.driver,
        providerInstanceId: command.modelSelection.instanceId,
        occurredAt: now,
        payload: taskNode,
      });
      yield* emitEvent({
        type: "subagent.updated",
        threadId: command.parentThreadId,
        runId: parentRun.id,
        nodeId: taskNodeId,
        driver: targetAdapter.driver,
        providerInstanceId: command.modelSelection.instanceId,
        occurredAt: now,
        payload: task,
      });
      yield* emitEvent({
        type: "turn-item.updated",
        threadId: command.parentThreadId,
        runId: parentRun.id,
        nodeId: taskNodeId,
        driver: targetAdapter.driver,
        providerInstanceId: command.modelSelection.instanceId,
        occurredAt: now,
        payload: taskTurnItem,
      });

      const childMessageCommand = {
        type: "message.dispatch",
        createdBy: command.createdBy,
        creationSource: command.creationSource,
        commandId: command.commandId,
        threadId: childThreadId,
        senderThreadId: command.parentThreadId,
        senderRunId: parentRun.id,
        messageId: childMessageId,
        text: command.task,
        attachments: [],
        modelSelection: command.modelSelection,
        dispatchMode: { type: "start_immediately" },
      } satisfies Extract<OrchestrationV2ServerCommand, { readonly type: "message.dispatch" }>;
      yield* dispatchMessage(childMessageCommand, events, effects);

      const childProjection = yield* getProjectionWithPendingEvents(childThreadId, events);
      const childRun = childProjection.runs[0];
      if (childRun === undefined) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Delegated child thread ${childThreadId} did not create a run.`,
        });
      }
      const spawnTransferId = yield* mapDispatchError(command)(
        idAllocator.allocate.contextTransfer({
          sourceThreadId: command.parentThreadId,
          targetThreadId: childThreadId,
          type: "subagent_spawn",
        }),
      );
      const spawnTransfer: OrchestrationV2ContextTransfer = {
        id: spawnTransferId,
        type: "subagent_spawn",
        sourceThreadId: command.parentThreadId,
        targetThreadId: childThreadId,
        sourcePoint: {
          ...contextSourcePointForRun(parentProjection, parentRun),
          turnItemId: taskTurnItemId,
        },
        basePoint: null,
        sourceProviderInstanceId: parentRun.providerInstanceId,
        targetProviderInstanceId: command.modelSelection.instanceId,
        targetRunId: childRun.id,
        status: "consumed",
        resolution: null,
        createdBy: command.createdBy,
        error: null,
        createdAt: now,
        updatedAt: now,
        consumedAt: now,
      };
      yield* emitEvent({
        type: "context-transfer.created",
        threadId: childThreadId,
        runId: childRun.id,
        providerInstanceId: command.modelSelection.instanceId,
        occurredAt: now,
        payload: spawnTransfer,
      });
    },
  );

  // Rewrites a delegated task's completionWake after creation. The wait path
  // uses this when its blocking window ends without a terminal (timeout), so
  // a child that later terminalizes mid-parent-turn still wakes the parent.
  // Runs under the parent thread's dispatch lock, which is also what finalize
  // takes for its parent-side writes, so the two never interleave on this row.
  const dispatchDelegatedTaskWakePolicy = Effect.fn(
    "orchestrationV2.dispatch.delegatedTaskWakePolicy",
  )(function* (
    command: Extract<OrchestrationV2Command, { readonly type: "delegated_task.wake-policy" }>,
    events: Ref.Ref<Array<OrchestrationV2DomainEvent>>,
  ) {
    const parentProjection = yield* projectionStore
      .getThreadRecords(command.parentThreadId, ["subagents", "runs", "messages", "providerTurns"])
      .pipe(
        Effect.mapError(
          (cause) =>
            new OrchestratorProjectionError({
              threadId: command.parentThreadId,
              cause,
            }),
        ),
      );
    const task = parentProjection.subagents.find(
      (candidate) => candidate.id === command.taskId && candidate.origin === "app_owned",
    );
    // No-op commands reject with a descriptive cause, matching the thread
    // mutation handlers ("already archived", "not archived").
    if (task === undefined) {
      return yield* new OrchestratorDispatchError({
        commandId: command.commandId,
        commandType: command.type,
        cause: `Delegated task ${command.taskId} is not an app-owned task of thread ${command.parentThreadId}.`,
      });
    }
    if (task.completionWake === command.completionWake) {
      return yield* new OrchestratorDispatchError({
        commandId: command.commandId,
        commandType: command.type,
        cause: `Delegated task ${command.taskId} already wakes the parent with completionWake ${command.completionWake}.`,
      });
    }
    const now = yield* DateTime.now;
    const emitEvent = emit(events, command);
    const updatedTask: OrchestrationV2Subagent = {
      ...task,
      completionWake: command.completionWake,
      updatedAt: now,
    };
    // A non-terminal task needs no offer here: finalize reads the upgraded
    // policy when the child terminalizes. Both writers hold this parent lock,
    // so a terminal task means finalize already committed the terminal row and
    // already made its offer decision under the pre-upgrade policy: under
    // settled_only it offered iff the spawning run was not live. Plan a
    // delivery only when that run is live now, which is precisely the case
    // where finalize skipped. The mailbox steers a capable active session or
    // queues behind that run. When that run is not live, finalize already
    // offered and a second offer would wake the parent twice. (If the parent settled in between,
    // this skips a wake that finalize also skipped; a missed wake is cheaper
    // than a duplicate one, and the result is already in the projection.)
    const parentRun =
      task.runId === null
        ? undefined
        : parentProjection.runs.find((candidate) => candidate.id === task.runId);
    const completionPlan =
      command.completionWake === "always" &&
      isTerminalDelegatedTaskStatus(task.status) &&
      parentRun !== undefined &&
      hasLiveRun({ runs: [parentRun] })
        ? yield* planDelegatedCompletionDelivery({
            parentProjection,
            parentRun,
            task: updatedTask,
            updatedTask,
            now,
          })
        : undefined;
    yield* emitEvent({
      type: "subagent.updated",
      threadId: command.parentThreadId,
      ...(task.runId === null ? {} : { runId: task.runId }),
      nodeId: task.id,
      driver: task.driver,
      providerInstanceId: task.providerInstanceId,
      occurredAt: now,
      payload: completionPlan?.task ?? updatedTask,
    });
    if (completionPlan === undefined) {
      return;
    }
    if (completionPlan.parentRun !== undefined) {
      yield* emitEvent({
        type: "run.updated",
        threadId: command.parentThreadId,
        runId: completionPlan.parentRun.id,
        ...(completionPlan.parentRun.rootNodeId === null
          ? {}
          : { nodeId: completionPlan.parentRun.rootNodeId }),
        providerInstanceId: completionPlan.parentRun.providerInstanceId,
        occurredAt: now,
        payload: completionPlan.parentRun,
      });
    }
    if (completionPlan.message !== undefined) {
      yield* emitEvent({
        type: "message.updated",
        threadId: command.parentThreadId,
        ...(completionPlan.message.runId === null ? {} : { runId: completionPlan.message.runId }),
        ...(completionPlan.message.nodeId === null
          ? {}
          : { nodeId: completionPlan.message.nodeId }),
        providerInstanceId:
          completionPlan.parentRun?.providerInstanceId ??
          parentProjection.thread.providerInstanceId,
        occurredAt: now,
        payload: completionPlan.message,
      });
    }
  });

  const dispatchCreatedThreadRecord = Effect.fn("orchestrationV2.dispatch.createdThreadRecord")(
    function* (
      command: Extract<OrchestrationV2Command, { readonly type: "thread.created.record" }>,
      events: Ref.Ref<Array<OrchestrationV2DomainEvent>>,
    ) {
      const parentProjection = yield* projectionStore
        .getThreadRecords(
          command.parentThreadId,
          ["runs", "nodes", "turnItems", "attempts", "providerTurns"],
          { turnItemTypes: [], messageRoles: ["user"] },
        )
        .pipe(
          Effect.mapError(
            (cause) =>
              new OrchestratorProjectionError({
                threadId: command.parentThreadId,
                cause,
              }),
          ),
        );
      const targetProjection = yield* projectionStore
        .getThreadRecords(
          command.targetThreadId,
          ["runs", "nodes", "turnItems", "attempts", "providerTurns"],
          { turnItemTypes: [], messageRoles: ["user"] },
        )
        .pipe(
          Effect.mapError(
            (cause) =>
              new OrchestratorProjectionError({
                threadId: command.targetThreadId,
                cause,
              }),
          ),
        );
      const parentRun = parentProjection.runs.find(
        (candidate) => candidate.id === command.parentRunId,
      );
      const parentNode = parentProjection.nodes.find(
        (candidate) => candidate.id === command.parentNodeId,
      );
      if (
        parentRun === undefined ||
        parentNode === undefined ||
        parentNode.runId !== command.parentRunId ||
        parentRun.rootNodeId !== command.parentNodeId
      ) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Parent node ${command.parentNodeId} is not the root of run ${command.parentRunId}.`,
        });
      }
      if (parentProjection.thread.projectId !== targetProjection.thread.projectId) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Target thread ${command.targetThreadId} belongs to another project.`,
        });
      }
      if (
        command.targetRunId !== null &&
        !targetProjection.runs.some((candidate) => candidate.id === command.targetRunId)
      ) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Target run ${command.targetRunId} does not belong to thread ${command.targetThreadId}.`,
        });
      }

      const now = yield* DateTime.now;
      const parentProviderTurn = providerTurnForRun(parentProjection, parentRun);
      const turnItem: OrchestrationV2TurnItem = {
        id: idAllocator.derive.createdThreadTurnItem({ commandId: command.commandId }),
        threadId: command.parentThreadId,
        runId: command.parentRunId,
        nodeId: command.parentNodeId,
        providerThreadId: parentRun.providerThreadId,
        providerTurnId: parentProviderTurn?.id ?? null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: yield* nextTurnItemOrdinal(parentProjection),
        status: "completed",
        title: targetProjection.thread.title,
        startedAt: now,
        completedAt: now,
        updatedAt: now,
        type: "thread_created",
        targetThreadId: command.targetThreadId,
        targetRunId: command.targetRunId,
        targetProviderInstanceId: targetProjection.thread.modelSelection.instanceId,
        targetModel: targetProjection.thread.modelSelection.model,
      };

      yield* emit(
        events,
        command,
      )({
        type: "turn-item.updated",
        threadId: command.parentThreadId,
        runId: command.parentRunId,
        nodeId: command.parentNodeId,
        providerInstanceId: parentRun.providerInstanceId,
        occurredAt: now,
        payload: turnItem,
      });
    },
  );

  /**
   * Records or updates the card for a secret an agent asked the user for. The
   * item carries the request and its status only; the value goes straight to
   * the server's secret store and never through orchestration.
   */
  const dispatchSecretRequestRecord = Effect.fn("orchestrationV2.dispatch.secretRequestRecord")(
    function* (
      command: Extract<OrchestrationV2InternalCommand, { readonly type: "secret_request.record" }>,
      events: Ref.Ref<Array<OrchestrationV2DomainEvent>>,
    ) {
      const projection = yield* projectionStore
        .getThreadRecords(
          command.threadId,
          ["runs", "nodes", "turnItems", "attempts", "providerTurns"],
          { turnItemTypes: ["secret_request"], messageRoles: [] },
        )
        .pipe(
          Effect.mapError(
            (cause) => new OrchestratorProjectionError({ threadId: command.threadId, cause }),
          ),
        );
      const run = projection.runs.find((candidate) => candidate.id === command.runId);
      if (run === undefined || run.rootNodeId !== command.nodeId) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Node ${command.nodeId} is not the root of run ${command.runId}.`,
        });
      }
      const existing = projection.turnItems.find((item) => item.id === command.turnItemId);
      if (existing !== undefined && existing.type !== "secret_request") {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Turn item ${command.turnItemId} is not a secret request.`,
        });
      }
      if (existing !== undefined && existing.runId !== command.runId) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Secret request ${command.turnItemId} belongs to another run.`,
        });
      }
      const now = yield* DateTime.now;
      // A request is answered once, and a retry finds its card as it was
      // asked: either one records the card unchanged.
      const unchanged =
        existing !== undefined &&
        (existing.secretStatus !== "pending" || command.secretStatus === "pending");
      const pending = command.secretStatus === "pending";
      const turnItem: OrchestrationV2TurnItem = unchanged
        ? existing
        : {
            id: command.turnItemId,
            threadId: command.threadId,
            runId: command.runId,
            nodeId: command.nodeId,
            providerThreadId: run.providerThreadId,
            providerTurnId: providerTurnForRun(projection, run)?.id ?? null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: existing?.ordinal ?? (yield* nextTurnItemOrdinal(projection)),
            status: pending
              ? "waiting"
              : command.secretStatus === "saved"
                ? "completed"
                : "cancelled",
            title: command.label,
            startedAt: existing?.startedAt ?? now,
            completedAt: pending ? null : now,
            updatedAt: now,
            type: "secret_request",
            label: command.label,
            reason: command.reason,
            ...(command.placeholder === undefined ? {} : { placeholder: command.placeholder }),
            secretStatus: command.secretStatus,
            ...(pending || command.answeredBy === undefined
              ? {}
              : { answeredBy: command.answeredBy }),
          };
      yield* emit(
        events,
        command,
      )({
        type: "turn-item.updated",
        threadId: command.threadId,
        runId: command.runId,
        nodeId: command.nodeId,
        providerInstanceId: run.providerInstanceId,
        occurredAt: now,
        payload: turnItem,
      });
    },
  );

  /**
   * Records or updates an access request card. The item carries what was
   * asked and how it was answered; the grants themselves are written by
   * AccessRequests before an Allow is recorded.
   */
  const dispatchAccessRequestRecord = Effect.fn("orchestrationV2.dispatch.accessRequestRecord")(
    function* (
      command: Extract<OrchestrationV2InternalCommand, { readonly type: "access_request.record" }>,
      events: Ref.Ref<Array<OrchestrationV2DomainEvent>>,
    ) {
      const projection = yield* projectionStore
        .getThreadRecords(
          command.threadId,
          ["runs", "nodes", "turnItems", "attempts", "providerTurns"],
          { turnItemTypes: ["access_request"], messageRoles: [] },
        )
        .pipe(
          Effect.mapError(
            (cause) => new OrchestratorProjectionError({ threadId: command.threadId, cause }),
          ),
        );
      const run = projection.runs.find((candidate) => candidate.id === command.runId);
      if (run === undefined || run.rootNodeId !== command.nodeId) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Node ${command.nodeId} is not the root of run ${command.runId}.`,
        });
      }
      const existing = projection.turnItems.find((item) => item.id === command.turnItemId);
      if (existing !== undefined && existing.type !== "access_request") {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Turn item ${command.turnItemId} is not an access request.`,
        });
      }
      if (existing !== undefined && existing.runId !== command.runId) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Access request ${command.turnItemId} belongs to another run.`,
        });
      }
      const now = yield* DateTime.now;
      // A request is answered once, and a retry finds its card as it was asked.
      const unchanged =
        existing !== undefined &&
        (existing.accessStatus !== "pending" || command.accessStatus === "pending");
      const pending = command.accessStatus === "pending";
      const turnItem: OrchestrationV2TurnItem = unchanged
        ? existing
        : {
            id: command.turnItemId,
            threadId: command.threadId,
            runId: command.runId,
            nodeId: command.nodeId,
            providerThreadId: run.providerThreadId,
            providerTurnId: providerTurnForRun(projection, run)?.id ?? null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: existing?.ordinal ?? (yield* nextTurnItemOrdinal(projection)),
            status: pending
              ? "waiting"
              : command.accessStatus === "allowed"
                ? "completed"
                : "cancelled",
            title: command.accessTitle,
            startedAt: existing?.startedAt ?? now,
            completedAt: pending ? null : now,
            updatedAt: now,
            type: "access_request",
            accessTitle: command.accessTitle,
            reason: command.reason,
            subjects: command.subjects,
            accessStatus: command.accessStatus,
            ...(command.accessScope === undefined ? {} : { accessScope: command.accessScope }),
            ...(pending || command.answeredBy === undefined
              ? {}
              : { answeredBy: command.answeredBy }),
          };
      yield* emit(
        events,
        command,
      )({
        type: "turn-item.updated",
        threadId: command.threadId,
        runId: command.runId,
        nodeId: command.nodeId,
        providerInstanceId: run.providerInstanceId,
        occurredAt: now,
        payload: turnItem,
      });
    },
  );

  /**
   * Records a question an agent asked through `ask_user`: its own node, a
   * message-mode runtime request and the card's turn item. A retry with the
   * same ids leaves an existing card, answered or not, as it is, except a
   * card an update reopened and a later update closed: that one is put back.
   */
  const dispatchUserInputRequestRecord = Effect.fn(
    "orchestrationV2.dispatch.userInputRequestRecord",
  )(function* (
    command: Extract<
      OrchestrationV2InternalCommand,
      { readonly type: "user_input_request.record" }
    >,
    events: Ref.Ref<Array<OrchestrationV2DomainEvent>>,
  ) {
    const projection = yield* projectionStore
      .getThreadRecords(
        command.threadId,
        ["runs", "nodes", "turnItems", "attempts", "providerTurns", "runtimeRequests"],
        { turnItemTypes: ["user_input_request"], messageRoles: [] },
      )
      .pipe(
        Effect.mapError(
          (cause) => new OrchestratorProjectionError({ threadId: command.threadId, cause }),
        ),
      );
    const run = projection.runs.find((candidate) => candidate.id === command.runId);
    if (run === undefined || run.rootNodeId !== command.nodeId) {
      return yield* new OrchestratorDispatchError({
        commandId: command.commandId,
        commandType: command.type,
        cause: `Node ${command.nodeId} is not the root of run ${command.runId}.`,
      });
    }
    const existing = projection.runtimeRequests.find((request) => request.id === command.requestId);
    if (existing !== undefined && !reopensClosedCard(command, existing)) return;
    const now = yield* DateTime.now;
    const providerTurnId = providerTurnForRun(projection, run)?.id ?? null;
    const node: OrchestrationV2ExecutionNode = {
      id: command.requestNodeId,
      threadId: command.threadId,
      runId: command.runId,
      parentNodeId: command.nodeId,
      rootNodeId: command.nodeId,
      kind: "user_input_request",
      status: "waiting",
      countsForRun: false,
      providerThreadId: run.providerThreadId,
      providerTurnId,
      nativeItemRef: null,
      runtimeRequestId: command.requestId,
      checkpointScopeId: null,
      startedAt: now,
      completedAt: null,
    };
    const request = userInputRuntimeRequest(command, providerTurnId, now);
    const turnItem: OrchestrationV2TurnItem = {
      id: command.turnItemId,
      threadId: command.threadId,
      runId: command.runId,
      nodeId: command.requestNodeId,
      providerThreadId: run.providerThreadId,
      providerTurnId,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: yield* nextTurnItemOrdinal(projection),
      status: "waiting",
      title: null,
      startedAt: now,
      completedAt: null,
      updatedAt: now,
      type: "user_input_request",
      requestId: command.requestId,
      questions: command.questions,
      responseMode: "message",
    };
    const emitEvent = emit(events, command);
    const base = {
      threadId: command.threadId,
      runId: command.runId,
      nodeId: command.requestNodeId,
      providerInstanceId: run.providerInstanceId,
      occurredAt: now,
    };
    yield* emitEvent({ ...base, type: "node.updated", payload: node });
    yield* emitEvent({ ...base, type: "runtime-request.updated", payload: request });
    yield* emitEvent({ ...base, type: "turn-item.updated", payload: turnItem });
  });

  const dispatchRuntimeRequestRespond = (
    command: Extract<OrchestrationV2ServerCommand, { readonly type: "runtime-request.respond" }>,
    events: Ref.Ref<Array<OrchestrationV2DomainEvent>>,
    effects: Ref.Ref<Array<PendingOrchestrationEffectV2>>,
  ) =>
    Effect.gen(function* () {
      const context = yield* projectionStore
        .getRuntimeResponseContext(command.threadId, command.requestId)
        .pipe(
          Effect.mapError(() => new OrchestratorProjectionError({ threadId: command.threadId })),
        );
      const runtimeRequest = context.request;
      if (runtimeRequest === undefined) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Runtime request ${command.requestId} was not found.`,
        });
      }
      // Who answered, as this machine derived it. None counts as code at the
      // gate (1550 D-08) but is never recorded: such a card shows no line (AC-09).
      const answeredBy = CardAnswerGate.provenanceOf(command);
      const recorded = command.answeredBy === undefined ? {} : { answeredBy: command.answeredBy };
      // An MCP server's form in a Claude thread takes the person's checked answers only (1481).
      const form = ClaudeForms.checkFormResponse(
        { ...context, request: runtimeRequest },
        { ...command, answeredBy },
      );
      if (form?.refusal !== undefined) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: form.needsPerson === true ? yield* cardAnswerRefusalText : form.refusal,
        });
      }
      // Every other card: who may accept it (1550 AC-03). The card stays open.
      if (
        form === undefined &&
        runtimeRequest.status === "pending" &&
        !CardAnswerGate.cardAnswerAllowed(
          { request: runtimeRequest, item: context.item },
          command,
          answeredBy,
        )
      ) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: yield* cardAnswerRefusalText,
        });
      }
      // Full access answers as the app only if it still may, now (1550 review round 5).
      if (
        form === undefined &&
        runtimeRequest.status === "pending" &&
        !(yield* FullAccessCommit.systemAcceptStillAllowed(
          projectionStore,
          command.threadId,
          { request: runtimeRequest, item: context.item },
          command,
          answeredBy,
        ).pipe(
          Effect.mapError(() => new OrchestratorProjectionError({ threadId: command.threadId })),
        ))
      ) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: FullAccessCommit.FULL_ACCESS_NO_LONGER_COVERS,
        });
      }
      const storedAnswers = form === undefined ? command.answers : form.storedAnswers;
      if (runtimeRequest.status !== "pending") {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Runtime request ${command.requestId} is ${runtimeRequest.status}.`,
        });
      }
      if (runtimeRequest.responseCapability.type === "not_resumable") {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: runtimeRequest.responseCapability.reason,
        });
      }
      const providerSessionId =
        runtimeRequest.responseCapability.type === "live"
          ? runtimeRequest.responseCapability.providerSessionId
          : null;
      const providerSession = context.session;
      if (providerSessionId !== null && providerSession === undefined) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Provider session ${providerSessionId} was not found.`,
        });
      }

      const now = yield* DateTime.now;
      const resolvedRequest = {
        ...runtimeRequest,
        status: "resolved" as const,
        resolvedAt: now,
        ...(command.decision === undefined ? {} : { decision: command.decision }),
        ...(storedAnswers === undefined ? {} : { answers: storedAnswers }),
        ...recorded,
      };
      const emitEvent = emit(events, command);
      const requestNode = context.node;
      const resolvedNodeStatus =
        command.decision === "decline" || command.decision === "cancel"
          ? ("cancelled" as const)
          : ("completed" as const);
      yield* emitEvent({
        type: "runtime-request.updated",
        threadId: command.threadId,
        ...(requestNode?.runId == null ? {} : { runId: requestNode.runId }),
        nodeId: runtimeRequest.nodeId,
        ...(providerSession === undefined
          ? {}
          : {
              driver: providerSession.driver,
              providerInstanceId: providerSession.providerInstanceId,
            }),
        occurredAt: now,
        payload: resolvedRequest,
      });
      if (requestNode !== undefined) {
        yield* emitEvent({
          type: "node.updated",
          threadId: command.threadId,
          ...(requestNode.runId === null ? {} : { runId: requestNode.runId }),
          nodeId: requestNode.id,
          ...(providerSession === undefined
            ? {}
            : {
                driver: providerSession.driver,
                providerInstanceId: providerSession.providerInstanceId,
              }),
          occurredAt: now,
          payload: {
            ...requestNode,
            status: resolvedNodeStatus,
            completedAt: now,
          },
        });
      }

      // Keep the decision and its provenance verbatim. The conversation uses
      // the same question and label the person saw, including on older cards.
      const blockedPreview =
        runtimeRequest.responseCapability.type === "message" &&
        context.item?.type === "user_input_request"
          ? readBlockedPageQuestion(command.requestId, context.item.questions)
          : null;
      const approvalTurnItem: typeof context.item =
        blockedPreview && context.item?.type === "user_input_request"
          ? { ...context.item, questions: [blockedPreview] }
          : context.item;
      if (approvalTurnItem !== undefined) {
        yield* emitEvent({
          type: "turn-item.updated",
          threadId: command.threadId,
          ...(approvalTurnItem.runId === null ? {} : { runId: approvalTurnItem.runId }),
          ...(approvalTurnItem.nodeId === null ? {} : { nodeId: approvalTurnItem.nodeId }),
          ...(providerSession === undefined
            ? {}
            : {
                driver: providerSession.driver,
                providerInstanceId: providerSession.providerInstanceId,
              }),
          occurredAt: now,
          payload: {
            ...approvalTurnItem,
            // On the item whatever the answer, so a dismissal records who too (1550 AC-01).
            ...(approvalTurnItem.type === "approval_request" ||
            approvalTurnItem.type === "user_input_request"
              ? recorded
              : {}),
            ...(approvalTurnItem.type === "user_input_request" && command.answers !== undefined
              ? {
                  questionAnswer: {
                    requestId: command.requestId,
                    // The card lists the files itself; their server paths stay out of it.
                    answers: answersWithoutAttachmentPaths(
                      command.answers ?? {},
                      command.attachmentsByQuestionId ?? {},
                    ),
                    attachmentsByQuestionId: command.attachmentsByQuestionId ?? {},
                    questionTextById: Object.fromEntries(
                      approvalTurnItem.questions.map((question) => [
                        question.id,
                        question.question,
                      ]),
                    ),
                    ...(command.answeredByThreadId === undefined
                      ? {}
                      : { answeredByThreadId: command.answeredByThreadId }),
                    ...(command.answeredInChat === true ? { answeredInChat: true } : {}),
                    ...recorded,
                  },
                }
              : {}),
            status: resolvedNodeStatus,
            completedAt: now,
            updatedAt: now,
          },
        });
      }
      if (runtimeRequest.responseCapability.type === "message") {
        if (resolvedNodeStatus === "cancelled") return;
        if (approvalTurnItem?.type !== "user_input_request") {
          return yield* new OrchestratorDispatchError({
            commandId: command.commandId,
            commandType: command.type,
            cause: "The question for this request was not found.",
          });
        }
        // The reply carries the files themselves, so the path lines added for
        // provider answer protocols are dropped from its text.
        const replies: Array<QuestionAnswerReply> = [];
        const attachments: ChatAttachment[] = [];
        const labels = questionAnswerLabels(approvalTurnItem.questions);
        for (const [index, question] of approvalTurnItem.questions.entries()) {
          const files = command.attachmentsByQuestionId?.[question.id] ?? [];
          const answer = answersWithoutAttachmentPaths(
            command.answers ?? {},
            command.attachmentsByQuestionId ?? {},
          )[question.id];
          const text = (
            typeof answer === "string"
              ? answer
              : Array.isArray(answer)
                ? answer.filter((entry) => typeof entry === "string").join(", ")
                : ""
          ).trim();
          if (text.length === 0 && files.length === 0) {
            if (question.required === false) continue;
            return yield* new OrchestratorDispatchError({
              commandId: command.commandId,
              commandType: command.type,
              cause: "Answer each question before sending.",
            });
          }
          attachments.push(...files);
          const answerText =
            blockedPreview && text === blockedPreview.options[0].value
              ? blockedPreview.options[0].label
              : text;
          replies.push({ label: labels[index]!, answer: answerText, files });
        }
        if (replies.length === 0) {
          return yield* new OrchestratorDispatchError({
            commandId: command.commandId,
            commandType: command.type,
            cause: "Enter an answer before sending.",
          });
        }
        let dispatchMode: Extract<
          OrchestrationV2Command,
          { type: "message.dispatch" }
        >["dispatchMode"] = {
          type: "queue_after_active",
        };
        const {
          run: activeRun,
          providerThread: activeProviderThread,
          providerTurn: activeProviderTurn,
        } = yield* projectionStore
          .getRunningTurnContext(command.threadId)
          .pipe(mapDispatchError(command));
        if (activeRun && activeProviderTurn && activeProviderThread?.providerSessionId) {
          const activeSession = yield* providerSessions
            .get(activeProviderThread.providerSessionId)
            .pipe(
              Effect.mapError(
                (cause) =>
                  new OrchestratorDispatchError({
                    commandId: command.commandId,
                    commandType: command.type,
                    cause,
                  }),
              ),
            );
          if (
            Option.isSome(activeSession) &&
            activeSession.value.providerSession.capabilities.turns.supportsActiveSteering
          ) {
            dispatchMode = { type: "steer_active", targetRunId: activeRun.id };
          }
        }
        // The resolution and normal message dispatch share one event transaction.
        return yield* dispatchMessage(
          {
            type: "message.dispatch",
            commandId: command.commandId,
            threadId: command.threadId,
            messageId: MessageId.make(questionAnswerMessageId(command.requestId)),
            // The person's words only, from chat or the card alike: the agent reads
            // its questions beside them when the message reaches the provider.
            text: questionAnswerMessageText(replies, approvalTurnItem.questions.length),
            attachments,
            createdBy: "user",
            creationSource: "server",
            dispatchMode,
          },
          events,
          effects,
        );
      }
      if (providerSessionId === null) return;
      if (!ClaudeForms.handOffClaudeFormAnswers(command.requestId, form, command.commandId)) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: ClaudeForms.FORM_CLOSED,
        });
      }
      yield* Ref.update(effects, (existing) => [
        ...existing,
        {
          id: `effect:${command.commandId}:runtime-request.respond:${command.requestId}`,
          commandId: command.commandId,
          threadId: command.threadId,
          request: {
            type: "runtime-request.respond",
            providerSessionId,
            requestId: command.requestId,
            ...(command.decision === undefined ? {} : { decision: command.decision }),
            ...(storedAnswers === undefined ? {} : { answers: storedAnswers }),
          },
        } satisfies PendingOrchestrationEffectV2,
      ]);
    });

  const dispatchThreadUserInputDismiss = (
    command: Extract<OrchestrationV2ServerCommand, { readonly type: "thread.user-input.dismiss" }>,
    events: Ref.Ref<Array<OrchestrationV2DomainEvent>>,
    effects: Ref.Ref<Array<PendingOrchestrationEffectV2>>,
  ) =>
    Effect.gen(function* () {
      const request = yield* projectionStore
        .getRuntimeRequest(command.threadId, command.requestId)
        .pipe(
          Effect.mapError(() => new OrchestratorProjectionError({ threadId: command.threadId })),
        );
      if (request === undefined || request.status !== "pending") {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: "This question has already been answered.",
        });
      }
      if (request.kind !== "user_input" || request.responseCapability.type !== "message") {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: "This question needs an answer. Answer it or stop the turn.",
        });
      }
      yield* dispatchRuntimeRequestRespond(
        {
          type: "runtime-request.respond",
          commandId: command.commandId,
          threadId: command.threadId,
          requestId: command.requestId,
          decision: "cancel",
          // Whoever dismissed it: the caller's own provenance (1550 AC-01).
          answeredBy: command.answeredBy,
        },
        events,
        effects,
      );
    });

  const dispatchQueuedMessagePromoteToSteer = (
    command: Extract<OrchestrationV2Command, { readonly type: "queued-message.promote-to-steer" }>,
    events: Ref.Ref<Array<OrchestrationV2DomainEvent>>,
    effects: Ref.Ref<Array<PendingOrchestrationEffectV2>>,
  ) =>
    Effect.gen(function* () {
      const projection = yield* projectionStore
        .getThreadRecords(
          command.threadId,
          [
            "runs",
            "nodes",
            "attempts",
            "messages",
            "providerThreads",
            "providerTurns",
            "providerSessions",
            "turnItems",
            "runtimeRequests",
            "subagents",
          ],
          { turnItemTypes: [], messageRoles: ["user"] },
        )
        .pipe(
          Effect.mapError(() => new OrchestratorProjectionError({ threadId: command.threadId })),
        );
      if (projection.thread.archivedAt !== null || projection.thread.deletedAt !== null) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Thread ${command.threadId} is not active.`,
        });
      }
      const queuedRun = projection.runs.find((candidate) => candidate.id === command.queuedRunId);
      if (queuedRun === undefined || queuedRun.status !== "queued") {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Queued run ${command.queuedRunId} is not queued.`,
        });
      }
      const queuedRootNode =
        queuedRun.rootNodeId === null
          ? undefined
          : projection.nodes.find((candidate) => candidate.id === queuedRun.rootNodeId);
      const queuedAttempt =
        queuedRun.activeAttemptId === null
          ? undefined
          : projection.attempts.find((candidate) => candidate.id === queuedRun.activeAttemptId);
      const queuedMessage = projection.messages.find(
        (candidate) => candidate.id === queuedRun.userMessageId,
      );
      if (
        queuedRootNode === undefined ||
        queuedAttempt === undefined ||
        queuedMessage === undefined
      ) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Queued run ${queuedRun.id} is missing message or execution state.`,
        });
      }
      if (
        queuedMessage.delegatedCompletion !== undefined ||
        queuedMessage.notification !== undefined
      ) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: "Automatic completion deliveries cannot be promoted to Steer.",
        });
      }
      if (queuedMessageSteering(projection, queuedRun, queuedMessage)) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: QUEUED_MESSAGE_STEERING_REFUSAL,
        });
      }

      // A person's row picked for another model cannot join this turn: steering it
      // would drop the pick and put the words on the running model. It runs next on
      // its pick instead, in this thread, and the queue carries on.
      const targetRun = projection.runs.find((candidate) => candidate.id === command.targetRunId);
      // A stale Run now must not stop background work left by a finished turn.
      // Preserve the queued row and let its normal completion/recovery path start it.
      if (targetRun !== undefined && targetRun.status !== "running") {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Target run ${targetRun.id} is ${targetRun.status} and cannot be steered.`,
        });
      }
      if (
        targetRun !== undefined &&
        queuedMessage.createdBy === "user" &&
        queuedMessage.senderThreadId === undefined &&
        (queuedRun.modelSelection.instanceId !== targetRun.modelSelection.instanceId ||
          queuedRun.modelSelection.model !== targetRun.modelSelection.model)
      ) {
        // A held queue would not start after the stop: it waits for its own Resume.
        if (projection.runs.some((run) => run.status === "queued" && run.queueHeld === true)) {
          return yield* new OrchestratorDispatchError({
            commandId: command.commandId,
            commandType: command.type,
            cause: "This queue is held. Resume it to run this message on its model.",
          });
        }
        const reorderable = queuedRunsInDeliveryOrder(projection).filter(
          (run) => !isAutomaticCompletionRun(projection, run),
        );
        if (reorderable[0] !== undefined && reorderable[0].id !== queuedRun.id) {
          yield* dispatchQueuedRunReorder(
            {
              type: "queued-run.reorder",
              commandId: command.commandId,
              threadId: command.threadId,
              runId: queuedRun.id,
              beforeRunId: reorderable[0].id,
            },
            events,
          );
        }
        // The stop restarts on this row, so it counts as requested now: delegated
        // results already queued still run ahead of it.
        const restartRequestedAt = yield* DateTime.now;
        const reorderedRun = (yield* Ref.get(events)).findLast(
          (event) => event.type === "run.updated" && event.runId === queuedRun.id,
        );
        yield* emit(
          events,
          command,
        )({
          type: "run.updated",
          threadId: command.threadId,
          runId: queuedRun.id,
          nodeId: queuedRootNode.id,
          providerInstanceId: queuedRun.providerInstanceId,
          occurredAt: restartRequestedAt,
          payload: {
            ...(reorderedRun?.type === "run.updated" ? reorderedRun.payload : queuedRun),
            requestedAt: restartRequestedAt,
          },
        });
        return yield* dispatchRunInterrupt(
          {
            type: "run.interrupt",
            commandId: command.commandId,
            threadId: command.threadId,
            runId: targetRun.id,
            reason: `Stopped to run the next message on ${queuedRun.modelSelection.model}`,
            cause: command.commandId.startsWith("mcp:") ? "agent" : "user",
          },
          events,
          effects,
        );
      }

      yield* dispatchSteerIntoRun({
        command,
        events,
        effects,
        projection,
        modelSelection: projection.thread.modelSelection,
        targetRunId: command.targetRunId,
        messageId: queuedMessage.id,
        text: queuedMessage.text,
        attachments: queuedMessage.attachments,
        ...(queuedMessage.context ? { context: queuedMessage.context } : {}),
        createdBy: queuedMessage.createdBy,
        creationSource: queuedMessage.creationSource,
        ...(queuedMessage.scheduledTaskId === undefined
          ? {}
          : { scheduledTaskId: queuedMessage.scheduledTaskId }),
        ...(queuedMessage.senderThreadId === undefined
          ? {}
          : { senderThreadId: queuedMessage.senderThreadId }),
        senderRunId: queuedMessage.senderRunId,
        ...(queuedMessage.spoken === undefined ? {} : { spoken: queuedMessage.spoken }),
        forceRestart: false,
      });

      // Steering into the running turn: the queued row stays until the
      // provider accepts the message (EffectWorker removes it then). If the
      // steer fails the row is still queued and starts after the turn, so the
      // message is neither dropped nor delivered twice.
      const steersActiveTurn = (yield* Ref.get(effects)).some(
        (effect) =>
          effect.request.type === "provider-turn.steer" &&
          effect.request.messageId === queuedMessage.id,
      );
      if (steersActiveTurn) return undefined;

      // An interrupt-restart steer makes the message the restarted attempt's
      // prompt, so the queued row ends now.
      const now = yield* DateTime.now;
      const emitEvent = emit(events, command);
      yield* emitEvent({
        type: "run.updated",
        threadId: command.threadId,
        runId: queuedRun.id,
        nodeId: queuedRootNode.id,
        providerInstanceId: queuedRun.providerInstanceId,
        occurredAt: now,
        payload: {
          ...queuedRun,
          status: "cancelled",
          queuePosition: null,
          completedAt: now,
        },
      });
      yield* emitEvent({
        type: "run-attempt.updated",
        threadId: command.threadId,
        runId: queuedRun.id,
        nodeId: queuedRootNode.id,
        providerInstanceId: queuedRun.providerInstanceId,
        occurredAt: now,
        payload: {
          ...queuedAttempt,
          status: "cancelled",
          completedAt: now,
        },
      });
      yield* emitEvent({
        type: "node.updated",
        threadId: command.threadId,
        runId: queuedRun.id,
        nodeId: queuedRootNode.id,
        providerInstanceId: queuedRun.providerInstanceId,
        occurredAt: now,
        payload: {
          ...queuedRootNode,
          status: "cancelled",
          completedAt: now,
        },
      });
      return undefined;
    });

  const dispatchQueuedRunReorder = (
    command: Extract<OrchestrationV2Command, { readonly type: "queued-run.reorder" }>,
    events: Ref.Ref<Array<OrchestrationV2DomainEvent>>,
  ) =>
    Effect.gen(function* () {
      const projection = yield* projectionStore
        .getThreadRecords(command.threadId, ["runs", "messages"], { messageRoles: ["user"] })
        .pipe(
          Effect.mapError(() => new OrchestratorProjectionError({ threadId: command.threadId })),
        );
      const queuedRuns = queuedRunsInDeliveryOrder(projection);
      const moving = queuedRuns.find((run) => run.id === command.runId);
      if (moving === undefined) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Run ${command.runId} is not queued.`,
        });
      }
      const movingMessage = projection.messages.find(
        (candidate) => candidate.id === moving.userMessageId,
      );
      if (
        movingMessage?.delegatedCompletion !== undefined ||
        movingMessage?.notification !== undefined
      ) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: "Automatic completion deliveries cannot be reordered.",
        });
      }
      const automaticRuns = queuedRuns.filter((run) => isAutomaticCompletionRun(projection, run));
      const beforeMessage =
        command.beforeRunId === null
          ? undefined
          : projection.messages.find(
              (candidate) =>
                candidate.id ===
                queuedRuns.find((run) => run.id === command.beforeRunId)?.userMessageId,
            );
      if (
        command.beforeRunId !== null &&
        (automaticRuns.some((run) => run.id === command.beforeRunId) ||
          beforeMessage?.notification !== undefined)
      ) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: "Queued messages cannot be reordered ahead of automatic completion delivery.",
        });
      }
      const reorderableRuns = queuedRuns.filter(
        (run) => !isAutomaticCompletionRun(projection, run),
      );
      const withoutMoving = reorderableRuns.filter((run) => run.id !== command.runId);
      const beforeIndex =
        command.beforeRunId === null
          ? withoutMoving.length
          : withoutMoving.findIndex((run) => run.id === command.beforeRunId);
      if (beforeIndex === -1) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Queue target ${command.beforeRunId} is not queued.`,
        });
      }
      const reordered = [
        ...automaticRuns,
        ...withoutMoving.slice(0, beforeIndex),
        moving,
        ...withoutMoving.slice(beforeIndex),
      ];
      const now = yield* DateTime.now;
      const emitEvent = emit(events, command);
      yield* Effect.forEach(
        reordered,
        (run, index) =>
          Effect.gen(function* () {
            const queuePosition = index + 1;
            if (run.queuePosition === queuePosition) {
              return;
            }
            yield* emitEvent({
              type: "run.updated",
              threadId: command.threadId,
              runId: run.id,
              ...(run.rootNodeId === null ? {} : { nodeId: run.rootNodeId }),
              providerInstanceId: run.providerInstanceId,
              occurredAt: now,
              payload: {
                ...run,
                queuePosition,
              },
            });
          }),
        { concurrency: 1 },
      );
    });

  const dispatchQueuedRunCancel = (
    command: Extract<OrchestrationV2Command, { readonly type: "queued-run.cancel" }>,
    events: Ref.Ref<Array<OrchestrationV2DomainEvent>>,
  ) =>
    Effect.gen(function* () {
      const projection = yield* projectionStore
        .getThreadRecords(
          command.threadId,
          ["runs", "messages", "nodes", "attempts", "subagents", "turnItems"],
          { turnItemTypes: [], messageRoles: ["user"] },
        )
        .pipe(
          Effect.mapError(() => new OrchestratorProjectionError({ threadId: command.threadId })),
        );
      const queuedRun = projection.runs.find((candidate) => candidate.id === command.runId);
      if (queuedRun === undefined || queuedRun.status !== "queued") {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Run ${command.runId} is not queued.`,
        });
      }
      const queuedMessage = projection.messages.find(
        (candidate) => candidate.id === queuedRun.userMessageId,
      );
      // An update cancels only the queued delivery run below: the terminal-run
      // listener returns its claimed tasks to pending and restart recovery
      // offers them again, so the cohort stays open for children still working.
      if (queuedMessage?.delegatedCompletion !== undefined && command.cause !== "service_update") {
        const now = yield* DateTime.now;
        yield* disposeDelegatedCompletionCohort({
          command,
          events,
          projection,
          parentRunId: queuedMessage.delegatedCompletion.parentRunId,
          disposition: "disposed",
          now,
        });
        return;
      }
      const queuedRootNode =
        queuedRun.rootNodeId === null
          ? undefined
          : projection.nodes.find((candidate) => candidate.id === queuedRun.rootNodeId);
      const queuedAttempt =
        queuedRun.activeAttemptId === null
          ? undefined
          : projection.attempts.find((candidate) => candidate.id === queuedRun.activeAttemptId);

      const now = yield* DateTime.now;
      const emitEvent = emit(events, command);
      yield* emitEvent({
        type: "run.updated",
        threadId: command.threadId,
        runId: queuedRun.id,
        ...(queuedRun.rootNodeId === null ? {} : { nodeId: queuedRun.rootNodeId }),
        providerInstanceId: queuedRun.providerInstanceId,
        occurredAt: now,
        payload: {
          ...queuedRun,
          status: "cancelled",
          queuePosition: null,
          completedAt: now,
          ...(command.cause === "service_update" ? { cancelledForUpdate: true } : {}),
        },
      });
      if (queuedAttempt !== undefined && queuedRootNode !== undefined) {
        yield* emitEvent({
          type: "run-attempt.updated",
          threadId: command.threadId,
          runId: queuedRun.id,
          nodeId: queuedRootNode.id,
          providerInstanceId: queuedRun.providerInstanceId,
          occurredAt: now,
          payload: {
            ...queuedAttempt,
            status: "cancelled",
            completedAt: now,
          },
        });
      }
      if (queuedRootNode !== undefined) {
        yield* emitEvent({
          type: "node.updated",
          threadId: command.threadId,
          runId: queuedRun.id,
          nodeId: queuedRootNode.id,
          providerInstanceId: queuedRun.providerInstanceId,
          occurredAt: now,
          payload: {
            ...queuedRootNode,
            status: "cancelled",
            completedAt: now,
          },
        });
      }
    });

  const dispatchQueuedSteerSettle = (
    command: Extract<
      OrchestrationV2InternalCommand,
      { readonly type: "queued-message.steer-settle" }
    >,
    events: Ref.Ref<Array<OrchestrationV2DomainEvent>>,
  ) =>
    Effect.gen(function* () {
      const projection = yield* projectionStore
        .getThreadRecords(command.threadId, ["runs", "turnItems"], {
          turnItemTypes: ["user_message"],
        })
        .pipe(mapDispatchError(command));
      const item = projection.turnItems.find(
        (candidate) =>
          candidate.type === "user_message" &&
          candidate.messageId === command.messageId &&
          candidate.inputIntent === "promoted_queued_to_steer",
      );
      if (item === undefined || item.status !== "running") return;
      const now = yield* DateTime.now;
      yield* emit(
        events,
        command,
      )({
        type: "turn-item.updated",
        threadId: command.threadId,
        ...(item.runId === null ? {} : { runId: item.runId }),
        occurredAt: now,
        payload: {
          ...item,
          status: command.accepted ? "completed" : "failed",
          completedAt: now,
          updatedAt: now,
        },
      });
      const queued = projection.runs.find(
        (run) => run.userMessageId === command.messageId && run.status === "queued",
      );
      if (command.accepted && queued !== undefined) {
        yield* dispatchQueuedRunCancel(
          {
            type: "queued-run.cancel",
            commandId: command.commandId,
            threadId: command.threadId,
            runId: queued.id,
          },
          events,
        );
      }
    });

  const dispatchQueuedRunEdit = (
    command: Extract<OrchestrationV2Command, { readonly type: "queued-run.edit" }>,
    events: Ref.Ref<Array<OrchestrationV2DomainEvent>>,
  ) =>
    Effect.gen(function* () {
      if (command.text.trim().length === 0) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Queued run ${command.runId} cannot be edited to an empty message.`,
        });
      }
      const projection = yield* projectionStore
        .getThreadRecords(command.threadId, ["runs", "messages", "turnItems"], {
          turnItemTypes: ["user_message"],
          messageRoles: ["user"],
        })
        .pipe(
          Effect.mapError(() => new OrchestratorProjectionError({ threadId: command.threadId })),
        );
      const queuedRun = projection.runs.find((candidate) => candidate.id === command.runId);
      if (queuedRun === undefined || queuedRun.status !== "queued") {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Run ${command.runId} is not queued.`,
        });
      }
      const queuedMessage = projection.messages.find(
        (candidate) => candidate.id === queuedRun.userMessageId,
      );
      if (queuedMessage === undefined) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Queued run ${queuedRun.id} has no user message.`,
        });
      }
      if (
        queuedMessage.delegatedCompletion !== undefined ||
        queuedMessage.notification !== undefined
      ) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: "Automatic completion deliveries cannot be edited.",
        });
      }
      if (queuedMessageSteering(projection, queuedRun, queuedMessage)) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: QUEUED_MESSAGE_STEERING_REFUSAL,
        });
      }
      const queuedTurnItem = projection.turnItems.find(
        (candidate) =>
          candidate.type === "user_message" && candidate.messageId === queuedMessage.id,
      );

      const now = yield* DateTime.now;
      const emitEvent = emit(events, command);
      const editedAttachments =
        command.attachments === undefined ? {} : { attachments: command.attachments };
      yield* emitEvent({
        type: "message.updated",
        threadId: command.threadId,
        runId: queuedRun.id,
        ...(queuedRun.rootNodeId === null ? {} : { nodeId: queuedRun.rootNodeId }),
        providerInstanceId: queuedRun.providerInstanceId,
        occurredAt: now,
        payload: {
          ...queuedMessage,
          text: command.text,
          ...editedAttachments,
          ...(command.context ? { context: command.context } : {}),
          updatedAt: now,
        },
      });
      if (queuedTurnItem !== undefined && queuedTurnItem.type === "user_message") {
        yield* emitEvent({
          type: "turn-item.updated",
          threadId: command.threadId,
          runId: queuedRun.id,
          ...(queuedRun.rootNodeId === null ? {} : { nodeId: queuedRun.rootNodeId }),
          providerInstanceId: queuedRun.providerInstanceId,
          occurredAt: now,
          payload: {
            ...queuedTurnItem,
            text: command.text,
            ...editedAttachments,
            ...(command.context ? { context: command.context } : {}),
            updatedAt: now,
          },
        });
      }
    });

  const loadProjectionForCommand = <K extends ProjectionRecordField>(
    command: OrchestrationV2ServerCommand,
    fields: ReadonlyArray<K>,
    filter?: ProjectionRecordFilter,
  ) =>
    projectionStore
      .getThreadRecords(commandThreadId(command), fields, filter)
      .pipe(
        Effect.mapError(
          () => new OrchestratorProjectionError({ threadId: commandThreadId(command) }),
        ),
      );

  const preparedRunState = (
    command: Extract<
      OrchestrationV2Command,
      {
        readonly type:
          | "prepared-run.release"
          | "prepared-run.progress"
          | "prepared-run.fail"
          | "prepared-run.retry";
      }
    >,
    projection: Pick<
      OrchestrationV2ThreadProjection,
      "runs" | "attempts" | "nodes" | "providerThreads" | "turnItems"
    >,
  ) => {
    const run = projection.runs.find((candidate) => candidate.id === command.runId);
    const attempt = projection.attempts.find((candidate) => candidate.id === run?.activeAttemptId);
    const rootNode = projection.nodes.find((candidate) => candidate.id === run?.rootNodeId);
    const providerThread = projection.providerThreads.find(
      (candidate) => candidate.id === run?.providerThreadId,
    );
    const preparationItem = projection.turnItems.find(
      (
        candidate,
      ): candidate is Extract<OrchestrationV2TurnItem, { readonly type: "command_execution" }> =>
        candidate.runId === command.runId &&
        candidate.type === "command_execution" &&
        candidate.input === WORKSPACE_PREPARATION_INPUT,
    );
    if (
      run?.status !== (command.type === "prepared-run.retry" ? "failed" : "preparing") ||
      attempt === undefined ||
      rootNode === undefined ||
      providerThread === undefined ||
      preparationItem === undefined
    ) {
      return null;
    }
    return { run, attempt, rootNode, providerThread, preparationItem } as const;
  };

  const dispatchPreparedRunProgress = (
    command: Extract<OrchestrationV2Command, { readonly type: "prepared-run.progress" }>,
    events: Ref.Ref<Array<OrchestrationV2DomainEvent>>,
  ) =>
    Effect.gen(function* () {
      const projection = yield* loadProjectionForCommand(
        command,
        ["runs", "attempts", "nodes", "providerThreads", "turnItems"],
        { turnItemTypes: ["command_execution"], turnItemRunId: command.runId },
      );
      const state = preparedRunState(command, projection);
      if (state === null) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Run ${command.runId} is not awaiting workspace preparation.`,
        });
      }
      const now = yield* DateTime.now;
      yield* emit(
        events,
        command,
      )({
        type: "turn-item.updated",
        threadId: command.threadId,
        runId: state.run.id,
        nodeId: state.rootNode.id,
        providerInstanceId: state.run.providerInstanceId,
        occurredAt: now,
        payload: {
          ...state.preparationItem,
          title: command.phase === "worktree" ? "Preparing worktree" : "Starting setup script",
          updatedAt: now,
        },
      });
    });

  const dispatchPreparedRunRelease = (
    command: Extract<OrchestrationV2Command, { readonly type: "prepared-run.release" }>,
    events: Ref.Ref<Array<OrchestrationV2DomainEvent>>,
    effects: Ref.Ref<Array<PendingOrchestrationEffectV2>>,
  ) =>
    Effect.gen(function* () {
      const projection = yield* loadProjectionForCommand(
        command,
        ["runs", "attempts", "nodes", "providerThreads", "turnItems"],
        { turnItemTypes: ["command_execution"], turnItemRunId: command.runId },
      );
      const state = preparedRunState(command, projection);
      if (state === null) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Run ${command.runId} is not awaiting workspace preparation.`,
        });
      }
      const now = yield* DateTime.now;
      const resolvedRuntimePolicy = yield* runtimePolicy
        .resolve({ thread: projection.thread, modelSelection: state.run.modelSelection })
        .pipe(mapDispatchError(command));
      const checkpointScope = yield* checkpointService
        .prepareRootRunScope({
          threadId: command.threadId,
          runId: state.run.id,
          rootNodeId: state.rootNode.id,
          providerThreadId: state.providerThread.id,
          cwd: resolvedRuntimePolicy.cwd ?? projection.thread.worktreePath ?? process.cwd(),
          createdAt: now,
        })
        .pipe(mapDispatchError(command));
      const emitEvent = emit(events, command);
      yield* emitEvent({
        type: "checkpoint-scope.created",
        threadId: command.threadId,
        runId: state.run.id,
        nodeId: state.rootNode.id,
        providerInstanceId: state.run.providerInstanceId,
        occurredAt: now,
        payload: checkpointScope,
      });
      yield* emitEvent({
        type: "node.updated",
        threadId: command.threadId,
        runId: state.run.id,
        nodeId: state.rootNode.id,
        providerInstanceId: state.run.providerInstanceId,
        occurredAt: now,
        payload: { ...state.rootNode, checkpointScopeId: checkpointScope.id },
      });
      yield* emitEvent({
        type: "turn-item.updated",
        threadId: command.threadId,
        runId: state.run.id,
        nodeId: state.rootNode.id,
        providerInstanceId: state.run.providerInstanceId,
        occurredAt: now,
        payload: {
          ...state.preparationItem,
          status: "completed",
          title: "Workspace ready",
          output: "Workspace preparation completed.",
          exitCode: 0,
          completedAt: now,
          updatedAt: now,
        },
      });
      yield* emitEvent({
        type: "run.updated",
        threadId: command.threadId,
        runId: state.run.id,
        nodeId: state.rootNode.id,
        providerInstanceId: state.run.providerInstanceId,
        occurredAt: now,
        payload: { ...state.run, status: "starting" },
      });
      yield* Ref.update(effects, (existing) => [
        ...existing,
        {
          id: `effect:${command.commandId}:provider-turn.start:${state.run.id}`,
          commandId: command.commandId,
          threadId: command.threadId,
          request: { type: "provider-turn.start", runId: state.run.id },
        } satisfies PendingOrchestrationEffectV2,
      ]);
    });

  const dispatchPreparedRunFail = (
    command: Extract<OrchestrationV2Command, { readonly type: "prepared-run.fail" }>,
    events: Ref.Ref<Array<OrchestrationV2DomainEvent>>,
  ) =>
    Effect.gen(function* () {
      const projection = yield* loadProjectionForCommand(
        command,
        ["runs", "attempts", "nodes", "providerThreads", "turnItems"],
        { turnItemTypes: ["command_execution"], turnItemRunId: command.runId },
      );
      const state = preparedRunState(command, projection);
      if (state === null) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Run ${command.runId} is not awaiting workspace preparation.`,
        });
      }
      const now = yield* DateTime.now;
      const emitEvent = emit(events, command);
      yield* emitEvent({
        type: "run-attempt.updated",
        threadId: command.threadId,
        runId: state.run.id,
        nodeId: state.rootNode.id,
        providerInstanceId: state.run.providerInstanceId,
        occurredAt: now,
        payload: { ...state.attempt, status: "failed", completedAt: now },
      });
      yield* emitEvent({
        type: "node.updated",
        threadId: command.threadId,
        runId: state.run.id,
        nodeId: state.rootNode.id,
        providerInstanceId: state.run.providerInstanceId,
        occurredAt: now,
        payload: { ...state.rootNode, status: "failed", completedAt: now },
      });
      yield* emitEvent({
        type: "turn-item.updated",
        threadId: command.threadId,
        runId: state.run.id,
        nodeId: state.rootNode.id,
        providerInstanceId: state.run.providerInstanceId,
        occurredAt: now,
        payload: {
          ...state.preparationItem,
          status: "failed",
          title: "Workspace preparation failed",
          output: command.failure.message,
          exitCode: 1,
          completedAt: now,
          updatedAt: now,
        },
      });
      yield* emitEvent({
        type: "turn-item.updated",
        threadId: command.threadId,
        runId: state.run.id,
        nodeId: state.rootNode.id,
        providerInstanceId: state.run.providerInstanceId,
        occurredAt: now,
        payload: {
          id: idAllocator.derive.turnItemFromProviderItem({
            driver: state.providerThread.driver,
            nativeItemId: `workspace-preparation-failure:${state.run.id}`,
          }),
          threadId: command.threadId,
          runId: state.run.id,
          nodeId: state.rootNode.id,
          providerThreadId: state.providerThread.id,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: yield* nextTurnItemOrdinal(projection),
          status: "failed",
          title: "Workspace preparation failed",
          startedAt: now,
          completedAt: now,
          updatedAt: now,
          type: "error",
          failure: {
            ...command.failure,
            code: ORCHESTRATION_V2_WORKSPACE_PREPARATION_FAILURE_CODE,
          },
        },
      });
      yield* emitEvent({
        type: "run.updated",
        threadId: command.threadId,
        runId: state.run.id,
        nodeId: state.rootNode.id,
        providerInstanceId: state.run.providerInstanceId,
        occurredAt: now,
        payload: { ...state.run, status: "failed", completedAt: now },
      });
    });

  /**
   * Returns a run whose workspace preparation failed to preparing. The failure
   * item turns cancelled so clients stop offering the retry; ThreadLaunchService
   * runs the recorded preparation again once this commits.
   */
  const dispatchPreparedRunRetry = (
    command: Extract<OrchestrationV2Command, { readonly type: "prepared-run.retry" }>,
    events: Ref.Ref<Array<OrchestrationV2DomainEvent>>,
  ) =>
    Effect.gen(function* () {
      const projection = yield* loadProjectionForCommand(
        command,
        ["runs", "attempts", "nodes", "providerThreads", "turnItems"],
        { turnItemTypes: ["command_execution", "error"], turnItemRunId: command.runId },
      );
      const state = preparedRunState(command, projection);
      const failureItem = projection.turnItems.find(
        (candidate): candidate is Extract<OrchestrationV2TurnItem, { readonly type: "error" }> =>
          candidate.type === "error" &&
          candidate.status === "failed" &&
          candidate.failure.code === ORCHESTRATION_V2_WORKSPACE_PREPARATION_FAILURE_CODE,
      );
      if (
        state === null ||
        state.run.workspacePreparation === undefined ||
        failureItem === undefined ||
        projection.thread.archivedAt !== null ||
        projection.thread.deletedAt !== null
      ) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Run ${command.runId} has no failed workspace preparation to retry.`,
        });
      }
      if (projection.runs.some((run) => run.id !== state.run.id && isBlockingRun(run))) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: "Another run is active on this thread.",
        });
      }
      const now = yield* DateTime.now;
      const emitEvent = emit(events, command);
      const scope = {
        threadId: command.threadId,
        runId: state.run.id,
        nodeId: state.rootNode.id,
        providerInstanceId: state.run.providerInstanceId,
        occurredAt: now,
      };
      yield* emitEvent({
        ...scope,
        type: "turn-item.updated",
        payload: { ...failureItem, status: "cancelled", updatedAt: now },
      });
      yield* emitEvent({
        ...scope,
        type: "turn-item.updated",
        payload: {
          ...withoutPreparationResult(state.preparationItem),
          status: "running",
          title: WORKSPACE_PREPARATION_INPUT,
          completedAt: null,
          updatedAt: now,
        },
      });
      yield* emitEvent({
        ...scope,
        type: "run-attempt.updated",
        payload: { ...state.attempt, status: "pending", completedAt: null },
      });
      yield* emitEvent({
        ...scope,
        type: "node.updated",
        payload: { ...state.rootNode, status: "pending", completedAt: null },
      });
      yield* emitEvent({
        ...scope,
        type: "run.updated",
        payload: { ...state.run, status: "preparing", completedAt: null },
      });
    });

  /**
   * Ends the background work a settled thread still shows that no provider
   * process will report on: work on the provider thread whose interrupt just
   * returned (`stoppedProviderThreadId`), and work on provider threads with no
   * live session at all. Only the stopped run's work and older runs' is ended
   * (`throughRunOrdinal`); a later run's work is its own. A dead process's
   * roster goes too, as on restart.
   */
  const settleBackgroundWork = (input: {
    readonly command: Extract<
      OrchestrationV2ServerCommand,
      { readonly type: "run.interrupt" | "thread.background-work.settle" }
    >;
    readonly events: Ref.Ref<Array<OrchestrationV2DomainEvent>>;
    readonly projection: Pick<
      OrchestrationV2ThreadProjection,
      "runs" | "turnItems" | "providerThreads"
    >;
    readonly stoppedProviderThreadId: OrchestrationV2ProviderThread["id"] | null;
    readonly throughRunOrdinal: number;
    readonly now: DateTime.Utc;
  }) =>
    Effect.gen(function* () {
      const emitEvent = emit(input.events, input.command);
      const runOrdinals = new Map(input.projection.runs.map((run) => [run.id, run.ordinal]));
      const liveness = new Map<string, boolean>();
      const hasLiveSession = (providerThreadId: OrchestrationV2ProviderThread["id"]) =>
        Effect.gen(function* () {
          const known = liveness.get(providerThreadId);
          if (known !== undefined) return known;
          const sessionId = input.projection.providerThreads.find(
            (candidate) => candidate.id === providerThreadId,
          )?.providerSessionId;
          const live =
            sessionId !== null &&
            sessionId !== undefined &&
            Option.isSome(
              yield* providerSessions
                .get(sessionId)
                .pipe(Effect.orElseSucceed(() => Option.none())),
            );
          liveness.set(providerThreadId, live);
          return live;
        });
      yield* settleStoppedNativeSubagents({ ...input, hasLiveSession });
      // Subagent items the settlement above (or the run's own cascade) ended.
      const endedItemIds = new Set(
        (yield* Ref.get(input.events)).flatMap((event) =>
          event.type === "turn-item.updated" ? [event.payload.id] : [],
        ),
      );
      for (const item of pendingBackgroundTurnItems({
        turnItems: input.projection.turnItems,
        runs: input.projection.runs,
      })) {
        if (endedItemIds.has(item.id)) continue;
        // An item without a run counts as the stopped run's.
        const itemRunOrdinal = item.runId === null ? undefined : runOrdinals.get(item.runId);
        if (itemRunOrdinal !== undefined && itemRunOrdinal > input.throughRunOrdinal) continue;
        const providerThreadId = item.providerThreadId ?? null;
        if (
          providerThreadId !== null &&
          providerThreadId !== input.stoppedProviderThreadId &&
          (yield* hasLiveSession(providerThreadId))
        ) {
          continue;
        }
        const run = input.projection.runs.find((candidate) => candidate.id === item.runId);
        yield* emitEvent({
          type: "turn-item.updated",
          threadId: input.command.threadId,
          ...(item.runId === null ? {} : { runId: item.runId }),
          ...(item.nodeId === null ? {} : { nodeId: item.nodeId }),
          ...(run === undefined ? {} : { providerInstanceId: run.providerInstanceId }),
          occurredAt: input.now,
          payload: {
            ...item,
            status: "interrupted",
            completedAt: input.now,
            updatedAt: input.now,
          },
        });
      }
      for (const providerThread of input.projection.providerThreads) {
        // A live process owns its roster and reports clearing it.
        if (
          (providerThread.pendingBackgroundTasks?.length ?? 0) === 0 ||
          (yield* hasLiveSession(providerThread.id))
        ) {
          continue;
        }
        yield* emitEvent({
          type: "provider-thread.updated",
          threadId: input.command.threadId,
          driver: providerThread.driver,
          providerInstanceId: providerThread.providerInstanceId,
          occurredAt: input.now,
          payload: {
            ...providerThread,
            status:
              providerThread.status === "active" &&
              providerThread.lastRunOrdinal !== null &&
              providerThread.lastRunOrdinal <= input.throughRunOrdinal
                ? "idle"
                : providerThread.status,
            pendingBackgroundTasks: [],
            updatedAt: input.now,
          },
        });
      }
    });

  /**
   * Ends the provider-native subagents a Stop leaves showing on provider
   * threads that no process runs any more: their parent rows and items, and
   * each child's runless root turn. A person's Stop is final ("Stopped by
   * you"); one for a service update is an outage the parent is told about.
   * Rows and items an earlier event of this command ended are left alone.
   */
  const settleStoppedNativeSubagents = (input: {
    readonly command: Extract<
      OrchestrationV2ServerCommand,
      { readonly type: "run.interrupt" | "thread.background-work.settle" }
    >;
    readonly events: Ref.Ref<Array<OrchestrationV2DomainEvent>>;
    readonly stoppedProviderThreadId: OrchestrationV2ProviderThread["id"] | null;
    readonly throughRunOrdinal: number;
    readonly now: DateTime.Utc;
    readonly hasLiveSession: (
      providerThreadId: OrchestrationV2ProviderThread["id"],
    ) => Effect.Effect<boolean>;
  }) =>
    Effect.gen(function* () {
      const recovery = yield* projectionStore
        .getRuntimeRecoveryProjection(input.command.threadId)
        .pipe(mapDispatchError(input.command));
      const pending = yield* Ref.get(input.events);
      const ended = new Set(
        pending.flatMap((event) =>
          event.type === "subagent.updated"
            ? [event.payload.id]
            : event.type === "turn-item.updated" && event.payload.type === "subagent"
              ? [event.payload.subagentId]
              : [],
        ),
      );
      const providerThreadIds = new Set<OrchestrationV2ProviderThread["id"]>();
      for (const providerThread of recovery.providerThreads) {
        if (
          providerThread.id === input.stoppedProviderThreadId ||
          !(yield* input.hasLiveSession(providerThread.id))
        ) {
          providerThreadIds.add(providerThread.id);
        }
      }
      if (input.stoppedProviderThreadId !== null)
        providerThreadIds.add(input.stoppedProviderThreadId);
      const projection = {
        ...recovery,
        subagents: recovery.subagents.filter((subagent) => !ended.has(subagent.id)),
        turnItems: recovery.turnItems.filter(
          (item) => item.type !== "subagent" || !ended.has(item.subagentId),
        ),
      };
      const stoppedRun = recovery.runs.find((run) => run.ordinal === input.throughRunOrdinal);
      // The watchdog's and start timeout's interrupts carry no cause, like a
      // person's Stop: their reason makes them an outage, never "Stopped by you".
      const intent =
        input.command.type === "run.interrupt"
          ? stopIntent({ cause: input.command.cause, message: input.command.reason })
          : stoppedRun === undefined
            ? null
            : stopIntent(
                RunExecutionService.latestRunInterruptRequest(
                  yield* readInterruptRequests(input.command, stoppedRun.id),
                  stoppedRun.id,
                ),
              );
      const stop = stopSettlement(intent ?? "person", null);
      const outage = stop.outage;
      const allocateEventId = () =>
        idAllocator.allocate.event({
          threadId: input.command.threadId,
          commandId: input.command.commandId,
        });
      const settlement = yield* settleNativeSubagents({
        projection,
        scope: { throughRunOrdinal: input.throughRunOrdinal, providerThreadIds },
        status: stop.status,
        progress: stop.progress,
        now: input.now,
        allocateEventId,
      }).pipe(mapDispatchError(input.command));
      const notes = yield* lostWorkNoteEvents({
        projection,
        lostWork: settlement.lostWork,
        now: input.now,
        allocateEventId,
      }).pipe(mapDispatchError(input.command));
      const children: Array<OrchestrationV2DomainEvent> = [];
      for (const childThreadId of settlement.childThreadIds) {
        const child = yield* projectionStore
          .getRuntimeRecoveryProjection(childThreadId)
          .pipe(Effect.orElseSucceed(() => undefined));
        if (child === undefined) continue;
        children.push(
          ...(yield* settleRunlessRootTurns({
            projection: child,
            status: outage ? "interrupted" : "cancelled",
            now: input.now,
            allocateEventId,
            settledNodeIds: new Set(),
            settledItemIds: new Set(),
          }).pipe(mapDispatchError(input.command))),
        );
      }
      yield* Ref.update(input.events, (events) => [
        ...events,
        ...settlement.events,
        ...notes,
        ...children,
      ]);
    });

  // A successful Stop may have no terminal event to ingest: the session or
  // native turn already died, or its final write failed when storage filled.
  const settleInterruptedRun = (input: {
    readonly command: Extract<
      OrchestrationV2ServerCommand,
      { readonly type: "run.interrupt" | "thread.background-work.settle" }
    >;
    readonly projection: Pick<
      OrchestrationV2ThreadProjection,
      | "runs"
      | "attempts"
      | "nodes"
      | "subagents"
      | "runtimeRequests"
      | "messages"
      | "turnItems"
      | "providerThreads"
    >;
    readonly providerTurn: OrchestrationV2ProviderTurn;
    readonly events: Ref.Ref<Array<OrchestrationV2DomainEvent>>;
    readonly effects: Ref.Ref<Array<PendingOrchestrationEffectV2>>;
    readonly now: DateTime.Utc;
  }) =>
    Effect.gen(function* () {
      const attempt = input.projection.attempts.find(
        (candidate) => candidate.id === input.providerTurn.runAttemptId,
      );
      const run = input.projection.runs.find((candidate) => candidate.id === attempt?.runId);
      const rootNode = input.projection.nodes.find((candidate) => candidate.id === run?.rootNodeId);
      if (
        attempt === undefined ||
        run === undefined ||
        rootNode === undefined ||
        run.activeAttemptId !== attempt.id ||
        run.status !== "running" ||
        attempt.status !== "running"
      )
        return;
      const emitEvent = emit(input.events, input.command);
      const base = {
        threadId: input.command.threadId,
        runId: run.id,
        nodeId: rootNode.id,
        providerInstanceId: run.providerInstanceId,
        occurredAt: input.now,
      };
      if (input.providerTurn.status === "running") {
        yield* emitEvent({
          ...base,
          type: "provider-turn.updated",
          payload: {
            ...input.providerTurn,
            status: "interrupted",
            completedAt: input.now,
          },
        });
      }
      yield* emitEvent({
        ...base,
        type: "run-attempt.updated",
        payload: {
          ...attempt,
          status: "interrupted",
          completedAt: input.now,
        },
      });
      const providerThread = input.projection.providerThreads.find(
        (candidate) => candidate.id === input.providerTurn.providerThreadId,
      );
      if (providerThread?.status === "active" && providerThread.lastRunOrdinal === run.ordinal) {
        yield* emitEvent({
          ...base,
          type: "provider-thread.updated",
          payload: { ...providerThread, status: "idle", updatedAt: input.now },
        });
      }
      for (const message of input.projection.messages) {
        if (message.runId !== run.id || !message.streaming) continue;
        yield* emitEvent({
          ...base,
          ...(message.nodeId === null ? {} : { nodeId: message.nodeId }),
          type: "message.updated",
          payload: { ...message, streaming: false, updatedAt: input.now },
        });
      }
      const delegatedNodeIds = new Set(
        input.projection.subagents
          .filter((subagent) => subagent.origin === "app_owned")
          .map((subagent) => subagent.id),
      );
      const cascaded = yield* RunExecutionService.cascadeTerminalizeRunOwnedSubagents({
        run,
        status: "interrupted",
        completedAt: input.now,
        allocateEventId: () =>
          idAllocator.allocate.event({
            threadId: input.command.threadId,
            commandId: input.command.commandId,
          }),
        open: {
          subagents: new Map(
            input.projection.subagents
              .filter((task) => task.runId === run.id && task.origin !== "app_owned")
              .map((task) => [task.id, task]),
          ),
          nodes: new Map(
            input.projection.nodes
              .filter((node) => node.runId === run.id && !delegatedNodeIds.has(node.id))
              .map((node) => [node.id, node]),
          ),
          turnItems: new Map(),
          childTurnItems: new Map(
            input.projection.turnItems
              .filter(
                (item) =>
                  item.runId === run.id &&
                  (item.type === "assistant_message" || item.type === "reasoning"),
              )
              .map((item) => [item.id, item]),
          ),
          linkedChildThreadIds: new Set([run.threadId]),
        },
      }).pipe(mapDispatchError(input.command));
      yield* Ref.update(input.events, (events) => [...events, ...cascaded]);
      // A request this command already answered (a Stop's declined card) keeps that answer.
      const answeredHere = new Set(
        (yield* Ref.get(input.events)).flatMap((event) =>
          event.type === "runtime-request.updated" && event.payload.status !== "pending"
            ? [event.payload.id]
            : [],
        ),
      );
      for (const request of input.projection.runtimeRequests) {
        if (
          request.status !== "pending" ||
          answeredHere.has(request.id) ||
          !input.projection.nodes.some(
            (node) => node.id === request.nodeId && node.runId === run.id,
          )
        )
          continue;
        yield* emitEvent({
          ...base,
          nodeId: request.nodeId,
          type: "runtime-request.updated",
          payload: {
            ...request,
            status: "cancelled",
            resolvedAt: input.now,
            responseCapability: { type: "not_resumable", reason: "The run was interrupted." },
          },
        });
      }
      if (providerThread !== undefined) {
        // An earlier command recorded the Stop, or this one just did.
        const pendingItems = (yield* Ref.get(input.events)).flatMap((event) =>
          event.type === "turn-item.updated" ? [event.payload] : [],
        );
        const recordedRequests = yield* readInterruptRequests(input.command, run.id);
        yield* emitEvent({
          ...base,
          type: "turn-item.updated",
          payload: RunExecutionService.makeInterruptResultTurnItem({
            idAllocator,
            run,
            rootNode,
            providerThread,
            completedAt: input.now,
            cause: RunExecutionService.runInterruptRequestCause(
              [...recordedRequests, ...input.projection.turnItems, ...pendingItems],
              run.id,
            ),
          }),
        });
      }
      const { delegatedCompletion: _delegatedCompletion, ...runWithoutDelegatedCompletion } = run;
      yield* emitEvent({
        ...base,
        type: "run.updated",
        payload: {
          ...runWithoutDelegatedCompletion,
          status: "interrupted",
          completedAt: input.now,
        },
      });
      const scopeId = rootNode.checkpointScopeId;
      if (scopeId !== null) {
        yield* Ref.update(input.effects, (effects) => [
          ...effects,
          {
            id: `effect:checkpoint.capture:${run.id}`,
            commandId: CommandId.make(`command:effect:checkpoint.capture:${run.id}`),
            threadId: input.command.threadId,
            request: {
              type: "checkpoint.capture",
              runId: run.id,
              scopeId,
            },
          } satisfies PendingOrchestrationEffectV2,
        ]);
      }
    });

  /**
   * Whether Stop reached a run, as its interrupt request records. Its agent can call tools
   * until the provider stops it, and a slow call can land after that, but nothing it starts
   * may outlive the Stop. A restart continuation of that run must not start either.
   */
  const stopReachedRun = (
    command: OrchestrationV2ServerCommand,
    threadId: ThreadId,
    runId: RunId,
  ) =>
    projectionStore
      .getThreadRecords(threadId, ["turnItems"], {
        turnItemTypes: ["run_interrupt_request"],
        turnItemRunIds: [runId],
      })
      .pipe(
        Effect.map(({ turnItems }) => turnItems.length > 0),
        mapDispatchError(command),
      );

  /** `preswitchMoveRefusal`, then a person's Stop on the latest turn. */
  const preswitchRefusal = (
    command: Extract<OrchestrationV2ServerCommand, { type: "thread.model-selection.set" }>,
    thread: OrchestrationV2AppThread,
  ) =>
    Effect.gen(function* () {
      // Settled or snoozed since the sweep planned it: the thread stays put.
      if (thread.settledOverride === "settled") return "The thread was settled.";
      const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
      if (thread.snoozedUntil != null && DateTime.toEpochMillis(thread.snoozedUntil) > nowMs)
        return "The thread is snoozed.";
      const { runs } = yield* loadProjectionForCommand(command, ["runs"]);
      const { refusal, latest } = preswitchMoveRefusal(runs);
      if (refusal !== null || latest === null) return refusal;
      if (yield* stopHoldsLimitResume(command, { thread }, latest.id))
        return STOPPED_THREAD_REFUSAL;
      return null;
    });

  /**
   * Whether a person's Stop holds a run that recovery or provider fallback
   * would continue by itself (see `personStopHoldsRun`). Stop turns recovery's
   * resume off (see holdStoppedThread); this refuses one a policy armed anyway,
   * and every fallback continuation.
   */
  const stopHoldsLimitResume = (
    command: OrchestrationV2ServerCommand,
    projection: Pick<OrchestrationV2ThreadProjection, "thread">,
    runId: RunId,
  ) =>
    projectionStore
      .getThreadRecords(projection.thread.id, ["turnItems"], {
        turnItemTypes: ["run_interrupt_request"],
        turnItemRunIds: [runId],
      })
      .pipe(
        Effect.map(({ turnItems }) =>
          personStopHoldsRun(projection.thread.limitRecovery, runId, turnItems),
        ),
        mapDispatchError(command),
      );

  /**
   * A restart continuation may follow only a run nobody asked to stop, or one a
   * service update interrupted. Any other stop (the user, an agent) is final.
   */
  const onlyUpdateStoppedRun = (
    command: OrchestrationV2ServerCommand,
    threadId: ThreadId,
    run: OrchestrationV2Run,
  ) =>
    projectionStore
      .getThreadRecords(threadId, ["turnItems"], {
        turnItemTypes: ["run_interrupt_request"],
        turnItemRunIds: [run.id],
      })
      .pipe(
        Effect.map(({ turnItems }) => {
          const interrupts = turnItems.flatMap((item) =>
            item.runId === run.id && item.type === "run_interrupt_request" ? [item] : [],
          );
          if (interrupts.some((item) => item.cause !== "service_update")) return false;
          // A failed continuation start is retried only when nobody asked it to stop.
          return run.status === "cancelled" || run.status === "failed" || interrupts.length > 0;
        }),
        mapDispatchError(command),
      );

  /**
   * Records Stop for a run. A marker its interrupt already wrote stays, unless
   * only an agent, an update or a watchdog wrote it and this is a person's
   * Stop: theirs replaces it (same id), so the run counts as stopped by them.
   */
  const markStoppedRun = Effect.fnUntraced(function* (input: {
    readonly command: Extract<
      OrchestrationV2ServerCommand,
      { readonly type: "run.interrupt" | "thread.stop" }
    >;
    readonly events: Ref.Ref<Array<OrchestrationV2DomainEvent>>;
    readonly thread: OrchestrationV2AppThread;
    readonly run: OrchestrationV2Run;
    readonly now: DateTime.Utc;
  }) {
    const { command, events, thread, run, now } = input;
    if (run.rootNodeId === null || run.providerThreadId === null) return;
    const pendingItems = (yield* Ref.get(events)).flatMap((event) =>
      event.type === "turn-item.updated" ? [event.payload] : [],
    );
    const pendingMarkers = pendingItems.filter(
      (item) => item.runId === run.id && item.type === "run_interrupt_request",
    );
    const markers =
      pendingMarkers.length > 0
        ? pendingMarkers
        : (yield* readInterruptRequests(command, run.id).pipe(mapDispatchError(command))).filter(
            (item) => item.runId === run.id && item.type === "run_interrupt_request",
          );
    const message = command.reason ?? "Interrupt requested";
    if (
      markers.length > 0 &&
      (!isPersonStopRequest({ cause: command.cause, message }) ||
        markers.some((item) => item.type === "run_interrupt_request" && isPersonStopRequest(item)))
    ) {
      return;
    }
    const id = idAllocator.derive.runSignalTurnItem({ runId: run.id, signal: "interrupt-request" });
    const replaced = markers.find((item) => item.id === id);
    yield* emit(
      events,
      command,
    )({
      type: "turn-item.updated",
      threadId: thread.id,
      runId: run.id,
      nodeId: run.rootNodeId,
      providerInstanceId: run.providerInstanceId,
      occurredAt: now,
      payload: {
        id,
        threadId: thread.id,
        runId: run.id,
        nodeId: run.rootNodeId,
        providerThreadId: run.providerThreadId,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal:
          replaced?.ordinal ?? (yield* nextTurnItemOrdinal({ thread, turnItems: pendingItems })),
        status: "completed",
        title: "Interrupt requested",
        startedAt: now,
        completedAt: now,
        updatedAt: now,
        type: "run_interrupt_request",
        message,
        ...(command.cause === undefined ? {} : { cause: command.cause }),
      },
    });
  });

  /**
   * What Stop holds besides the run it interrupts: queued runs wait for the user, the
   * thread's pull request watches end, and every wake its delegated tasks still owe is
   * dropped, since Stop stops those tasks too. Nothing automatic starts the thread again.
   * `cohortRunIds` are dropped even when they owe nothing, like a plain interrupt's.
   * An update's own Stop resumes on its own: it keeps the watches and the owed wakes,
   * so a task that finishes after the update still wakes its parent.
   */
  const holdStoppedThread = (input: {
    readonly command: Extract<
      OrchestrationV2ServerCommand,
      { readonly type: "run.interrupt" | "thread.stop" }
    >;
    readonly events: Ref.Ref<Array<OrchestrationV2DomainEvent>>;
    readonly projection: Pick<OrchestrationV2ThreadProjection, "thread" | "runs" | "subagents">;
    readonly cohortRunIds: ReadonlyArray<RunId>;
    readonly now: DateTime.Utc;
    /**
     * A coordinator cancelled this task. Passed apart from the command's cause,
     * which stays a person's when they stopped the turn first.
     */
    readonly cancelledTask: boolean;
  }) =>
    Effect.gen(function* () {
      const emitEvent = emit(input.events, input.command);
      const { thread, runs, subagents } = input.projection;
      const personStop = isPersonStopRequest({
        cause: input.command.cause,
        message: input.command.reason ?? "Interrupt requested",
      });
      for (const run of runs) {
        // A person's Stop is final for the messages an update's drain cancelled
        // before it: no later restart or hold end may queue them again.
        if (personStop && cancelledForUpdate(run)) {
          const { cancelledForUpdate: _drained, ...settled } = run;
          yield* emitEvent({
            type: "run.updated",
            threadId: thread.id,
            runId: run.id,
            providerInstanceId: run.providerInstanceId,
            occurredAt: input.now,
            payload: settled,
          });
        }
        // A resumed queue can have a lower ordinal than a pending continuation source.
        // Stop must reach those sources even when interrupting the resumed run succeeds.
        if (
          (run.status === "cancelled" ||
            (run.status === "failed" && run.restartContinuationOfRunId !== undefined)) &&
          (yield* awaitsRestartContinuation(run).pipe(mapDispatchError(input.command)))
        ) {
          yield* markStoppedRun({ ...input, thread, run });
        }
        if (run.status !== "queued") continue;
        // The update's own Stop holds the queue for the restart to release. A person's
        // Stop makes the queue theirs, including one the restart held.
        const forUpdate = input.command.cause === "service_update";
        if (run.queueHeld === true && (forUpdate || run.queueHeldForRestart !== true)) continue;
        yield* emitEvent({
          type: "run.updated",
          threadId: thread.id,
          runId: run.id,
          providerInstanceId: run.providerInstanceId,
          occurredAt: input.now,
          payload: forUpdate ? holdForRestart(run) : holdForPerson(run),
        });
      }
      // A person's Stop also closes the cards that would keep the stopped thread
      // in Needs you (see stopClosesCards).
      if (personStop) {
        const { runtimeRequests } = yield* projectionStore
          .getThreadRecords(thread.id, ["runtimeRequests"])
          .pipe(mapDispatchError(input.command));
        for (const request of cardsClosedByStop(runtimeRequests, input)) {
          yield* dispatchRuntimeRequestRespond(
            {
              type: "runtime-request.respond",
              commandId: input.command.commandId,
              threadId: thread.id,
              requestId: request.id,
              decision: "decline",
              answeredBy: systemAnswerProvenance(),
            },
            input.events,
            yield* Ref.make<Array<PendingOrchestrationEffectV2>>([]),
          );
        }
      }
      // A thread its usage limit stopped would resume by itself at the reset. A
      // person's Stop turns that off, and their explicit arm with it; an
      // update's Stop resumes on its own and leaves the choice as it was.
      let current = thread;
      if (input.command.cause !== "service_update") {
        const { turnItems } = yield* projectionStore
          .getThreadRecords(thread.id, ["turnItems"], { turnItemTypes: ["error"] })
          .pipe(mapDispatchError(input.command));
        const disarm = limitResumeDisarm(thread, runs, turnItems);
        // An arm the person made before the Stop no longer speaks for them,
        // even one already turned off (see personStopHoldsRun).
        const recovery = thread.limitRecovery;
        if (disarm !== null || recovery?.explicitArm === true) {
          current = {
            ...(disarm === null
              ? { ...thread, limitRecovery: recovery && { ...recovery, explicitArm: false } }
              : threadWithLimitRecovery(thread, disarm, input.command.commandId, input.now)),
            updatedAt: input.now,
          };
          yield* emitEvent({
            type: "thread.metadata-updated",
            threadId: thread.id,
            occurredAt: input.now,
            payload: current,
          });
        }
      }
      if (input.command.cause === "service_update") return;
      const pullRequests = current.pullRequests ?? [];
      if (pullRequests.some((link) => link.watch !== undefined)) {
        yield* emitEvent({
          type: "thread.pull-request-synced",
          threadId: thread.id,
          providerInstanceId: thread.providerInstanceId,
          occurredAt: input.now,
          payload: {
            ...current,
            pullRequests: pullRequests.map((link) => withPullRequestWatch(link, undefined)),
          },
        });
      }
      const cohortRunIds = new Set(input.cohortRunIds);
      for (const run of runs) {
        if (run.delegatedCompletion?.delivery != null) cohortRunIds.add(run.id);
      }
      for (const task of subagents) {
        const delivery = task.completionDelivery?.state;
        if (
          task.origin === "app_owned" &&
          task.runId !== null &&
          delivery !== "acknowledged" &&
          delivery !== "delivered" &&
          delivery !== "disposed"
        ) {
          cohortRunIds.add(task.runId);
        }
      }
      // Each disposal reads the events the ones before it wrote.
      for (const parentRunId of cohortRunIds) {
        yield* disposeDelegatedCompletionCohort({
          command: input.command,
          events: input.events,
          projection: yield* getProjectionWithPendingEvents(thread.id, input.events),
          parentRunId,
          disposition: "stopped",
          now: input.now,
        });
      }
    });

  /** The run's recorded Stop requests; the command projections leave them out. */
  const readInterruptRequests = (
    command: { readonly commandId: CommandId; readonly threadId: ThreadId },
    runId: RunId,
  ) =>
    projectionStore
      .getThreadRecords(command.threadId, ["turnItems"], {
        turnItemRunIds: [runId],
        turnItemTypes: ["run_interrupt_request"],
      })
      .pipe(
        Effect.map((records) => records.turnItems),
        Effect.mapError(
          (cause) => new OrchestratorProjectionError({ threadId: command.threadId, cause }),
        ),
      );

  const dispatchBackgroundWorkSettle = (
    command: Extract<
      OrchestrationV2InternalCommand,
      { readonly type: "thread.background-work.settle" }
    >,
    events: Ref.Ref<Array<OrchestrationV2DomainEvent>>,
    effects: Ref.Ref<Array<PendingOrchestrationEffectV2>>,
  ) =>
    Effect.gen(function* () {
      const [projection, stopped] = yield* Effect.all([
        projectionStore.getThreadRecords(
          command.threadId,
          [
            "runs",
            "attempts",
            "nodes",
            "subagents",
            "runtimeRequests",
            "turnItems",
            "providerThreads",
          ],
          {
            turnItemTypes: [
              "command_execution",
              "dynamic_tool",
              "subagent",
              "assistant_message",
              "reasoning",
            ],
            turnItemStatuses: ["pending", "running", "waiting"],
          },
        ),
        projectionStore.getProviderControlContext(command.threadId, {
          providerThreadId: command.providerThreadId,
          providerTurnId: command.providerTurnId,
        }),
      ]).pipe(
        Effect.mapError(
          (cause) => new OrchestratorProjectionError({ threadId: command.threadId, cause }),
        ),
      );
      const stoppedRunId = projection.attempts.find(
        (attempt) => attempt.id === stopped.providerTurn?.runAttemptId,
      )?.runId;
      const stoppedRun = projection.runs.find((run) => run.id === stoppedRunId);
      if (
        stoppedRun === undefined ||
        (["preparing", "starting", "running"].includes(stoppedRun.status) &&
          stoppedRun.activeAttemptId !== stopped.providerTurn?.runAttemptId)
      )
        return;
      const now = yield* DateTime.now;
      if (stopped.providerTurn !== undefined && stoppedRun.status === "running") {
        const output = yield* projectionStore
          .getThreadRecords(command.threadId, ["messages"], {
            messageRunIds: [stoppedRun.id],
            messageRoles: ["assistant"],
          })
          .pipe(mapDispatchError(command));
        yield* settleInterruptedRun({
          command,
          projection: { ...projection, messages: output.messages },
          providerTurn: stopped.providerTurn,
          events,
          effects,
          now,
        });
      }
      // A new turn may have started since Stop; its work is not this Stop's.
      if (
        projection.runs.some(
          (run) =>
            run.id !== stoppedRun.id &&
            (run.status === "preparing" || run.status === "starting" || run.status === "running"),
        )
      ) {
        return;
      }
      yield* settleBackgroundWork({
        command,
        events,
        projection,
        stoppedProviderThreadId: command.providerThreadId,
        throughRunOrdinal: stoppedRun.ordinal,
        now,
      });
    });

  const dispatchRunInterrupt = (
    requested: Extract<OrchestrationV2Command, { readonly type: "run.interrupt" }>,
    events: Ref.Ref<Array<OrchestrationV2DomainEvent>>,
    effects: Ref.Ref<Array<PendingOrchestrationEffectV2>>,
  ) =>
    Effect.gen(function* () {
      // A person's Stop on a turn its provider has not ended yet stays theirs: an
      // update or agent interrupting it again must not turn it into one the
      // restart continues.
      const userStop = RunExecutionService.userInterruptRequest(
        yield* readInterruptRequests(requested, requested.runId),
        requested.runId,
      );
      const command =
        userStop === undefined || (requested.cause ?? "user") === "user"
          ? requested
          : { ...requested, reason: userStop.message, cause: "user" as const };
      const projection = yield* loadProjectionForCommand(
        command,
        [
          "runs",
          "nodes",
          "providerThreads",
          "providerTurns",
          "messages",
          "attempts",
          "turnItems",
          "subagents",
          "runtimeRequests",
        ],
        // Thread-wide, like the Waiting strip: a settled thread's background
        // work can belong to an earlier run than the one Stop targets.
        {
          turnItemTypes: [
            "command_execution",
            "dynamic_tool",
            "subagent",
            "assistant_message",
            "reasoning",
          ],
          turnItemStatuses: ["pending", "running", "waiting"],
        },
      );
      const run = projection.runs.find((candidate) => candidate.id === command.runId);
      const rootNode =
        run?.rootNodeId === null
          ? undefined
          : projection.nodes.find((candidate) => candidate.id === run?.rootNodeId);
      const providerThread =
        run?.providerThreadId === null
          ? undefined
          : projection.providerThreads.find((candidate) => candidate.id === run?.providerThreadId);
      const hasBackgroundWork =
        run?.id === projection.runs.findLast((candidate) => candidate.status !== "queued")?.id &&
        derivePendingBackgroundWork({
          latestRun: run,
          providerThreads: projection.providerThreads,
          turnItems: projection.turnItems,
          activeProviderThreadId: projection.thread.activeProviderThreadId,
          runs: projection.runs,
        }).length > 0;
      // A failed start has no provider turn. Background work still belongs
      // to the provider thread, so Stop reaches its latest accepted turn.
      const providerTurn =
        projection.providerTurns.findLast(
          (candidate) =>
            candidate.runAttemptId === run?.activeAttemptId &&
            (run?.status === "running" || candidate.status === "running" || hasBackgroundWork),
        ) ??
        (hasBackgroundWork
          ? projection.providerTurns.findLast(
              (candidate) => candidate.providerThreadId === run?.providerThreadId,
            )
          : undefined);
      if (run === undefined || rootNode === undefined || providerThread === undefined) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Run ${command.runId} is not interruptible.`,
        });
      }
      const now = yield* DateTime.now;
      const completionMessage = projection.messages.find(
        (candidate) => candidate.id === run.userMessageId,
      );
      const completionCohortRunId = completionMessage?.delegatedCompletion?.parentRunId ?? run.id;
      // Stop holds the rest of the thread too. A plain interrupt only drops the wakes owed by
      // this run's delegated tasks, or on a wake run, by the cohort that woke it. An update's
      // interrupt drops none: the thread resumes after it and its tasks still report back.
      const stopRemainingWork = () =>
        command.holdQueue === true
          ? holdStoppedThread({
              command,
              events,
              projection,
              cohortRunIds: [completionCohortRunId],
              now,
              cancelledTask: requested.cause === "delegated_cancel",
            })
          : Effect.gen(function* () {
              if (command.cause === "service_update") return;
              yield* disposeDelegatedCompletionCohort({
                command,
                events,
                projection: yield* getProjectionWithPendingEvents(command.threadId, events),
                parentRunId: completionCohortRunId,
                disposition: "stopped",
                now,
              });
            });

      const emitEvent = emit(events, command);
      const interruptRequestItem: OrchestrationV2TurnItem = {
        id: idAllocator.derive.runSignalTurnItem({
          runId: run.id,
          signal: "interrupt-request",
        }),
        threadId: command.threadId,
        runId: run.id,
        nodeId: rootNode.id,
        providerThreadId: providerThread.id,
        providerTurnId: providerTurn?.id ?? null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: yield* nextTurnItemOrdinal(projection),
        status: "completed",
        title: "Interrupt requested",
        startedAt: now,
        completedAt: now,
        updatedAt: now,
        type: "run_interrupt_request",
        message: command.reason ?? "Interrupt requested",
        ...(command.cause === undefined ? {} : { cause: command.cause }),
      };

      // Background work can outlive a provider switch, such as a Codex dev
      // server left running when the thread moved to Claude. Stop also reaches
      // each other live provider thread that owns pending work; that
      // interrupt's settle follow-up ends what its provider leaves behind.
      // Work on a dead session is settled with this run's below.
      const otherProviderInterrupts: Array<PendingOrchestrationEffectV2> = [];
      if (hasBackgroundWork || command.holdQueue === true) {
        const runOrdinals = new Map(
          projection.runs.map((candidate) => [candidate.id, candidate.ordinal]),
        );
        const runOrdinalOf = (item: (typeof projection.turnItems)[number]) =>
          item.runId === null ? -1 : (runOrdinals.get(item.runId) ?? -1);
        // Each provider thread is interrupted at its latest pending work: that
        // turn's run bounds the settle follow-up, which must cover all of the
        // thread's work. The target comes from the item's provider turn, since
        // a native subagent item names its own provider thread but its
        // parent's turn; interrupting the parent's turn reaches the subagent.
        const latestTurnByProviderThread = new Map<
          OrchestrationV2ProviderThread["id"],
          { readonly turn: (typeof projection.providerTurns)[number]; readonly runOrdinal: number }
        >();
        for (const item of pendingBackgroundTurnItems({
          turnItems: projection.turnItems,
          runs: projection.runs,
        })) {
          const turn = projection.providerTurns.find(
            (candidate) => candidate.id === item.providerTurnId,
          );
          if (turn === undefined || turn.providerThreadId === providerThread.id) continue;
          const runOrdinal = runOrdinalOf(item);
          const latest = latestTurnByProviderThread.get(turn.providerThreadId);
          if (latest === undefined || runOrdinal > latest.runOrdinal) {
            latestTurnByProviderThread.set(turn.providerThreadId, { turn, runOrdinal });
          }
        }
        for (const { turn } of latestTurnByProviderThread.values()) {
          const owner = projection.providerThreads.find(
            (candidate) => candidate.id === turn.providerThreadId,
          );
          if (owner === undefined || owner.providerSessionId === null) continue;
          const ownerSession = yield* providerSessions
            .get(owner.providerSessionId)
            .pipe(Effect.orElseSucceed(() => Option.none()));
          if (Option.isNone(ownerSession)) continue;
          otherProviderInterrupts.push({
            id: `effect:${command.commandId}:provider-turn.interrupt:${turn.id}`,
            commandId: command.commandId,
            threadId: command.threadId,
            request: {
              type: "provider-turn.interrupt",
              providerSessionId: owner.providerSessionId,
              providerThreadId: owner.id,
              providerTurnId: turn.id,
            },
          });
        }
      }

      if (
        providerTurn === undefined &&
        (run.status === "preparing" || run.status === "starting" || run.status === "running")
      ) {
        const attempt = projection.attempts.find(
          (candidate) => candidate.id === run.activeAttemptId,
        );
        if (attempt === undefined) {
          return yield* new OrchestratorDispatchError({
            commandId: command.commandId,
            commandType: command.type,
            cause: `Run ${command.runId} has no active attempt to interrupt.`,
          });
        }
        const interruptResultItem: OrchestrationV2TurnItem = {
          id: idAllocator.derive.runSignalTurnItem({
            runId: run.id,
            signal: "interrupt-result",
          }),
          threadId: command.threadId,
          runId: run.id,
          nodeId: rootNode.id,
          providerThreadId: providerThread.id,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: interruptRequestItem.id,
          ordinal: interruptRequestItem.ordinal + 1,
          status: "interrupted",
          title: "Interrupted",
          startedAt: now,
          completedAt: now,
          updatedAt: now,
          type: "run_interrupt_result",
          message: "Run interrupted before provider start",
        };
        yield* emitEvent({
          type: "turn-item.updated",
          threadId: command.threadId,
          runId: run.id,
          nodeId: rootNode.id,
          providerInstanceId: run.providerInstanceId,
          occurredAt: now,
          payload: interruptRequestItem,
        });
        yield* emitEvent({
          type: "turn-item.updated",
          threadId: command.threadId,
          runId: run.id,
          nodeId: rootNode.id,
          providerInstanceId: run.providerInstanceId,
          occurredAt: now,
          payload: interruptResultItem,
        });
        const preparationItem = projection.turnItems.find(
          (
            candidate,
          ): candidate is Extract<
            OrchestrationV2TurnItem,
            { readonly type: "command_execution" }
          > =>
            candidate.runId === run.id &&
            candidate.type === "command_execution" &&
            candidate.input === WORKSPACE_PREPARATION_INPUT &&
            candidate.status === "running",
        );
        if (preparationItem !== undefined) {
          yield* emitEvent({
            type: "turn-item.updated",
            threadId: command.threadId,
            runId: run.id,
            nodeId: rootNode.id,
            providerInstanceId: run.providerInstanceId,
            occurredAt: now,
            payload: {
              ...preparationItem,
              status: "interrupted",
              title: "Workspace preparation interrupted",
              output: command.reason ?? "Interrupted before provider start",
              completedAt: now,
              updatedAt: now,
            },
          });
        }
        yield* emitEvent({
          type: "run-attempt.updated",
          threadId: command.threadId,
          runId: run.id,
          nodeId: rootNode.id,
          providerInstanceId: run.providerInstanceId,
          occurredAt: now,
          payload: { ...attempt, status: "interrupted", completedAt: now },
        });
        yield* emitEvent({
          type: "node.updated",
          threadId: command.threadId,
          runId: run.id,
          nodeId: rootNode.id,
          providerInstanceId: run.providerInstanceId,
          occurredAt: now,
          payload: { ...rootNode, status: "interrupted", completedAt: now },
        });
        yield* emitEvent({
          type: "run.updated",
          threadId: command.threadId,
          runId: run.id,
          nodeId: rootNode.id,
          providerInstanceId: run.providerInstanceId,
          occurredAt: now,
          payload: { ...run, status: "interrupted", completedAt: now },
        });
        yield* stopRemainingWork();
        yield* Ref.update(effects, (existing) => [...existing, ...otherProviderInterrupts]);
        return {
          effectTypes: ["provider-turn.start", "provider-turn.restart"],
          reason: `Run ${run.id} was interrupted before its provider turn started.`,
        } satisfies {
          readonly effectTypes: ReadonlyArray<OrchestrationEffectRequestV2["type"]>;
          readonly reason: string;
        };
      }

      if (providerTurn === undefined) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Run ${command.runId} is not interruptible.`,
        });
      }
      // A dead session cannot report a terminal event for either a running
      // turn or a settled turn's background work. Stop ends both locally.
      const sessionOption =
        providerThread.providerSessionId === null
          ? Option.none()
          : yield* providerSessions.get(providerThread.providerSessionId).pipe(
              Effect.mapError(
                (cause) =>
                  new OrchestratorProviderAdapterError({
                    commandId: command.commandId,
                    providerInstanceId: run.providerInstanceId,
                    cause,
                  }),
              ),
            );
      if (Option.isNone(sessionOption)) {
        yield* emitEvent({
          type: "turn-item.updated",
          threadId: command.threadId,
          runId: run.id,
          nodeId: rootNode.id,
          providerInstanceId: run.providerInstanceId,
          occurredAt: now,
          payload: interruptRequestItem,
        });
        yield* stopRemainingWork();
        yield* settleInterruptedRun({ command, projection, providerTurn, events, effects, now });
        yield* settleBackgroundWork({
          command,
          events,
          projection,
          stoppedProviderThreadId: providerThread.id,
          throughRunOrdinal: run.ordinal,
          now,
        });
        yield* Ref.update(effects, (existing) => [...existing, ...otherProviderInterrupts]);
        return undefined;
      }
      if (providerThread.providerSessionId === null) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Provider thread ${providerThread.id} has no active provider session.`,
        });
      }
      const providerSessionId = providerThread.providerSessionId;
      yield* enforceCommandPolicy(command)(
        commandPolicy.ensureInterrupt({
          commandId: command.commandId,
          threadId: command.threadId,
          providerInstanceId: run.providerInstanceId,
          capabilities: sessionOption.value.providerSession.capabilities,
        }),
      );

      // Open interrupt edge cases are tracked in https://github.com/anton-abyzov/persi/issues/15013.
      yield* emitEvent({
        type: "turn-item.updated",
        threadId: command.threadId,
        runId: run.id,
        nodeId: rootNode.id,
        providerInstanceId: run.providerInstanceId,
        occurredAt: now,
        payload: interruptRequestItem,
      });
      yield* stopRemainingWork();
      yield* Ref.update(effects, (existing) => [
        ...existing,
        {
          id: `effect:${command.commandId}:provider-turn.interrupt:${providerTurn.id}`,
          commandId: command.commandId,
          threadId: command.threadId,
          request: {
            type: "provider-turn.interrupt",
            providerSessionId,
            providerThreadId: providerThread.id,
            providerTurnId: providerTurn.id,
          },
        } satisfies PendingOrchestrationEffectV2,
        ...otherProviderInterrupts,
      ]);
      return undefined;
    });

  /**
   * Stop for a thread whatever it is doing, the way the Stop button stops the run it
   * shows: the running turn (or one whose background work is still pending) is interrupted,
   * and the rest of the thread is held. A turn that cannot be interrupted still leaves the
   * thread held. Delegated tasks under the thread are stopped by the sender.
   */
  const dispatchThreadStop = (
    command: Extract<OrchestrationV2ServerCommand, { readonly type: "thread.stop" }>,
    events: Ref.Ref<Array<OrchestrationV2DomainEvent>>,
    effects: Ref.Ref<Array<PendingOrchestrationEffectV2>>,
  ) =>
    Effect.gen(function* () {
      const projection = yield* projectionStore
        .getThreadRecords(command.threadId, ["runs", "providerThreads", "turnItems", "subagents"], {
          turnItemTypes: ["command_execution", "dynamic_tool", "subagent"],
          turnItemStatuses: ["pending", "running", "waiting"],
        })
        .pipe(
          Effect.mapError(
            (cause) => new OrchestratorProjectionError({ threadId: command.threadId, cause }),
          ),
        );
      if (projection.thread.deletedAt !== null) return undefined;
      // Queued messages never started and cannot own background work.
      const latestRun = projection.runs.findLast((run) => run.status !== "queued");
      if (command.expectedLatestRunId !== undefined) {
        const live = projection.runs.some(
          (run) =>
            run.status === "preparing" || run.status === "starting" || run.status === "running",
        );
        if (live || (latestRun?.id ?? null) !== command.expectedLatestRunId) {
          return yield* new OrchestratorDispatchError({
            commandId: command.commandId,
            commandType: command.type,
            cause: `Thread ${command.threadId} started other work after the sender looked.`,
          });
        }
      }
      const target =
        projection.runs.findLast(
          (run) =>
            run.status === "preparing" || run.status === "starting" || run.status === "running",
        ) ??
        (derivePendingBackgroundWork({
          latestRun,
          providerThreads: projection.providerThreads,
          turnItems: projection.turnItems,
          activeProviderThreadId: projection.thread.activeProviderThreadId,
          runs: projection.runs,
        }).length > 0
          ? latestRun
          : undefined);
      if (target !== undefined) {
        const interruptEvents = yield* Ref.make<Array<OrchestrationV2DomainEvent>>([]);
        const interruptEffects = yield* Ref.make<Array<PendingOrchestrationEffectV2>>([]);
        const interrupted = yield* Effect.exit(
          dispatchRunInterrupt(
            {
              type: "run.interrupt",
              commandId: command.commandId,
              threadId: command.threadId,
              runId: target.id,
              holdQueue: true,
              ...(command.reason === undefined ? {} : { reason: command.reason }),
              ...(command.cause === undefined ? {} : { cause: command.cause }),
            },
            interruptEvents,
            interruptEffects,
          ),
        );
        // A failed interrupt may have written part of its events, so they are kept apart.
        if (Exit.isSuccess(interrupted)) {
          const written = yield* Ref.get(interruptEvents);
          const enqueued = yield* Ref.get(interruptEffects);
          yield* Ref.update(events, (existing) => [...existing, ...written]);
          yield* Ref.update(effects, (existing) => [...existing, ...enqueued]);
          return interrupted.value;
        }
        yield* Effect.logWarning("thread.stop could not interrupt the running turn", {
          threadId: command.threadId,
          runId: target.id,
          cause: interrupted.cause,
        });
      }
      const now = yield* DateTime.now;
      // Record that Stop reached the turn it could not interrupt and the thread's last executed
      // run, so a late tool call from their agent starts nothing.
      const executed = latestExecutedRun(projection.runs);
      const reached = new Map<RunId, OrchestrationV2Run>();
      if (target !== undefined) reached.set(target.id, target);
      if (executed !== null && !hasLiveRun({ runs: [executed] }))
        reached.set(executed.id, executed);
      for (const run of reached.values()) {
        yield* markStoppedRun({ command, events, thread: projection.thread, run, now });
      }
      yield* holdStoppedThread({
        command,
        events,
        projection,
        cohortRunIds: [],
        now,
        cancelledTask: command.cause === "delegated_cancel",
      });
      return undefined;
    });

  /** A Scratch thread given to a project in place; see `thread.project.adopt`. */
  const dispatchProjectAdopt = Effect.fn("orchestrationV2.dispatch.projectAdopt")(function* (
    command: Extract<OrchestrationV2ServerCommand, { readonly type: "thread.project.adopt" }>,
    events: Ref.Ref<Array<OrchestrationV2DomainEvent>>,
  ) {
    const thread = yield* projectionStore
      .getThread(command.threadId)
      .pipe(
        Effect.mapError(
          (cause) => new OrchestratorProjectionError({ threadId: command.threadId, cause }),
        ),
      );
    if (thread.deletedAt !== null) {
      return yield* new OrchestratorDispatchError({
        commandId: command.commandId,
        commandType: command.type,
        cause: `Thread ${command.threadId} is deleted.`,
      });
    }
    if (thread.projectId === command.projectId) return;
    if (thread.projectId !== command.fromProjectId) {
      return yield* new OrchestratorDispatchError({
        commandId: command.commandId,
        commandType: command.type,
        cause: `Thread ${command.threadId} moved to another project while this move was pending.`,
      });
    }
    const now = yield* DateTime.now;
    yield* emit(
      events,
      command,
    )({
      type: "thread.metadata-updated",
      threadId: command.threadId,
      providerInstanceId: thread.providerInstanceId,
      occurredAt: now,
      payload: { ...thread, projectId: command.projectId, updatedAt: now },
    });
  });

  /** One end of a move between projects; see `thread.project-move.record`. */
  const dispatchProjectMoveRecord = Effect.fn("orchestrationV2.dispatch.projectMoveRecord")(
    function* (
      command: Extract<
        OrchestrationV2ServerCommand,
        { readonly type: "thread.project-move.record" }
      >,
      events: Ref.Ref<Array<OrchestrationV2DomainEvent>>,
      effects: Ref.Ref<Array<PendingOrchestrationEffectV2>>,
    ) {
      const thread = yield* projectionStore
        .getThread(command.threadId)
        .pipe(
          Effect.mapError(
            (cause) => new OrchestratorProjectionError({ threadId: command.threadId, cause }),
          ),
        );
      const reject = (cause: string) =>
        new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause,
        });
      if (thread.deletedAt !== null) {
        return yield* reject(`Thread ${command.threadId} is deleted.`);
      }
      if (command.link.threadId === command.threadId) {
        return yield* reject("A thread cannot be moved onto itself.");
      }
      const current = command.side === "source" ? thread.movedTo : thread.movedFrom;
      let link = command.link;
      if (current != null) {
        // Repeating the same move records nothing (a new note only replaces the note);
        // a different one is refused.
        if (current.threadId === command.link.threadId) {
          if (link.note === undefined || link.note === current.note) return;
          link = { ...current, note: link.note };
        } else {
          return yield* reject(
            command.side === "source"
              ? `Thread ${command.threadId} already moved to ${current.threadId}.`
              : `Thread ${command.threadId} already replaced ${current.threadId}.`,
          );
        }
      }
      // A handoff keeps the source readable and unarchived: it is fenced (it
      // refuses new turns) and links to the machine that continues it.
      if (
        command.side === "source" &&
        current == null &&
        thread.archivedAt === null &&
        link.kind !== "handoff"
      ) {
        // Archiving cancels the queue and ends pull request watches, so nothing
        // the source still holds can start in the wrong project.
        yield* dispatchThreadMutation(
          { type: "thread.archive", commandId: command.commandId, threadId: command.threadId },
          events,
          effects,
          { movedTo: link },
        );
        return;
      }
      const now = yield* DateTime.now;
      yield* emit(
        events,
        command,
      )({
        type: "thread.metadata-updated",
        threadId: command.threadId,
        providerInstanceId: thread.providerInstanceId,
        occurredAt: now,
        payload: {
          ...thread,
          ...(command.side === "source" ? { movedTo: link } : { movedFrom: link }),
          updatedAt: now,
        },
      });
    },
  );

  /** Where a thread lives and runs; see `thread.execution.record`. */
  const dispatchExecutionRecord = Effect.fn("orchestrationV2.dispatch.executionRecord")(function* (
    command: Extract<OrchestrationV2ServerCommand, { readonly type: "thread.execution.record" }>,
    events: Ref.Ref<Array<OrchestrationV2DomainEvent>>,
  ) {
    const thread = yield* projectionStore
      .getThread(command.threadId)
      .pipe(
        Effect.mapError(
          (cause) => new OrchestratorProjectionError({ threadId: command.threadId, cause }),
        ),
      );
    if (thread.deletedAt !== null) {
      return yield* new OrchestratorDispatchError({
        commandId: command.commandId,
        commandType: command.type,
        cause: `Thread ${command.threadId} is deleted.`,
      });
    }
    const current = thread.execution ?? null;
    if (current !== null && current.epoch > command.execution.epoch) {
      return yield* new OrchestratorDispatchError({
        commandId: command.commandId,
        commandType: command.type,
        cause: `Thread ${command.threadId} already runs under epoch ${current.epoch}; epoch ${command.execution.epoch} is stale.`,
      });
    }
    if (current !== null && threadExecutionRecordsEqual(current, command.execution)) return;
    const now = yield* DateTime.now;
    yield* emit(
      events,
      command,
    )({
      type: "thread.metadata-updated",
      threadId: command.threadId,
      providerInstanceId: thread.providerInstanceId,
      occurredAt: now,
      payload: { ...thread, execution: command.execution, updatedAt: now },
    });
  });

  const dispatchCheckpointRollback = (
    command: Extract<OrchestrationV2Command, { readonly type: "checkpoint.rollback" }>,
    events: Ref.Ref<Array<OrchestrationV2DomainEvent>>,
    effects: Ref.Ref<Array<PendingOrchestrationEffectV2>>,
  ) =>
    Effect.gen(function* () {
      const projection = yield* loadProjectionForCommand(
        command,
        ["providerThreads", "checkpoints", "checkpointScopes", "runs", "providerTurns", "attempts"],
        { turnItemTypes: [], messageRoles: ["user"] },
      );
      const providerThread = projection.providerThreads.find(
        (candidate) => candidate.id === projection.thread.activeProviderThreadId,
      );
      if (providerThread === undefined) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: "No active provider thread exists for rollback.",
        });
      }
      if (providerThread.providerSessionId === null) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Provider thread ${providerThread.id} has no provider session.`,
        });
      }

      const modelSelection = projection.thread.modelSelection;
      const capabilities = yield* providerAdapters.get(modelSelection.instanceId).pipe(
        Effect.flatMap((adapter) => adapter.getCapabilities()),
        Effect.mapError(
          (cause) =>
            new OrchestratorProviderAdapterError({
              commandId: command.commandId,
              providerInstanceId: modelSelection.instanceId,
              cause,
            }),
        ),
      );
      yield* enforceCommandPolicy(command)(
        commandPolicy.ensureRollback({
          commandId: command.commandId,
          threadId: command.threadId,
          providerInstanceId: modelSelection.instanceId,
          capabilities,
        }),
      );

      const targetCheckpoint = projection.checkpoints.find(
        (candidate) => candidate.id === command.checkpointId,
      );
      if (targetCheckpoint === undefined) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Checkpoint ${command.checkpointId} was not found.`,
        });
      }
      if (targetCheckpoint.status !== "ready") {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Checkpoint ${command.checkpointId} is ${targetCheckpoint.status} and cannot be restored.`,
        });
      }
      const targetScope = projection.checkpointScopes.find(
        (candidate) => candidate.id === targetCheckpoint.scopeId,
      );
      if (targetScope === undefined) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Checkpoint scope ${targetCheckpoint.scopeId} was not found.`,
        });
      }
      if (targetScope.id !== command.scopeId) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Checkpoint ${command.checkpointId} belongs to scope ${targetScope.id}, not ${command.scopeId}.`,
        });
      }
      if (command.restoreFiles !== false) {
        const isolated = yield* isCheckpointRestoreIsolated(projection.thread, targetScope, {
          projects,
          path,
          fileSystem,
          projections: projectionStore,
        }).pipe(
          Effect.mapError(
            (cause) =>
              new OrchestratorDispatchError({
                commandId: command.commandId,
                commandType: command.type,
                cause,
              }),
          ),
        );
        if (!isolated)
          return yield* new OrchestratorDispatchError({
            commandId: command.commandId,
            commandType: command.type,
            cause: SHARED_WORKSPACE_RESTORE_MESSAGE,
          });
      }

      const targetOrdinal = targetCheckpoint.appRunOrdinal ?? 0;
      if (targetOrdinal > 0) {
        const targetRun = projection.runs.find((run) => run.ordinal === targetOrdinal);
        const targetProviderTurn =
          targetRun === undefined ? undefined : providerTurnForRun(projection, targetRun);
        if (targetRun === undefined || targetProviderTurn === undefined) {
          return yield* new OrchestratorDispatchError({
            commandId: command.commandId,
            commandType: command.type,
            cause: `Cannot roll back to checkpoint ${targetCheckpoint.id}: its provider turn is unavailable.`,
          });
        }
        if (targetProviderTurn.providerThreadId !== providerThread.id) {
          return yield* new OrchestratorDispatchError({
            commandId: command.commandId,
            commandType: command.type,
            cause: `Cannot roll back provider thread ${providerThread.id} to checkpoint ${targetCheckpoint.id}: target provider turn ${targetProviderTurn.id} belongs to provider thread ${targetProviderTurn.providerThreadId}.`,
          });
        }
      }

      const now = yield* DateTime.now;
      // This rollback becomes the only one whose failure the thread records.
      yield* emit(
        events,
        command,
      )({
        type: "thread.metadata-updated",
        threadId: command.threadId,
        providerInstanceId: projection.thread.providerInstanceId,
        occurredAt: now,
        payload: {
          ...projection.thread,
          rollbackRequestId: command.commandId,
          rollbackFailure: null,
          updatedAt: now,
        },
      });
      yield* emit(
        events,
        command,
      )({
        type: "checkpoint.rollback-requested",
        threadId: command.threadId,
        providerInstanceId: modelSelection.instanceId,
        occurredAt: now,
        payload: {
          scopeId: targetScope.id,
          checkpointId: targetCheckpoint.id,
          requestedAt: now,
        },
      });
      yield* Ref.update(effects, (existing) => [
        ...existing,
        {
          id: `effect:${command.commandId}:provider-thread.rollback:${providerThread.id}:${targetCheckpoint.id}`,
          commandId: command.commandId,
          threadId: command.threadId,
          request: {
            type: "provider-thread.rollback",
            ...(command.restoreFiles === undefined ? {} : { restoreFiles: command.restoreFiles }),
            providerThreadId: providerThread.id,
            checkpointId: targetCheckpoint.id,
            scopeId: targetScope.id,
          },
        } satisfies PendingOrchestrationEffectV2,
      ]);
    });

  /**
   * Records a provider rollback that failed after every retry, so clients
   * waiting on it stop and show the reason. A newer rollback clears it, and a
   * late failure from a rollback it superseded is rejected.
   */
  const dispatchCheckpointRollbackFail = (
    command: Extract<OrchestrationV2InternalCommand, { readonly type: "checkpoint.rollback.fail" }>,
    events: Ref.Ref<Array<OrchestrationV2DomainEvent>>,
  ) =>
    Effect.gen(function* () {
      const thread = yield* projectionStore
        .getThread(command.threadId)
        .pipe(mapDispatchError(command));
      if (thread.deletedAt !== null) return;
      if (thread.rollbackRequestId !== command.requestId) {
        return yield* new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: `Rollback ${command.requestId} is no longer the thread's current rollback.`,
        });
      }
      const now = yield* DateTime.now;
      yield* emit(
        events,
        command,
      )({
        type: "thread.metadata-updated",
        threadId: command.threadId,
        providerInstanceId: thread.providerInstanceId,
        occurredAt: now,
        payload: {
          ...thread,
          rollbackFailure: { requestId: command.requestId, message: command.message },
          updatedAt: now,
        },
      });
    });

  /**
   * Parent thread of an app-owned delegated child, or undefined when the
   * thread is not one. Thread lineage and fork origin are immutable, so this
   * is safe to read without holding either thread's dispatch lock.
   */
  const appOwnedSubagentParentThreadId = (childThreadId: ThreadId) =>
    Effect.gen(function* () {
      const childThread = yield* projectionStore.getThread(childThreadId);
      const lineage = childThread.lineage;
      return lineage.relationshipToParent === "subagent" &&
        lineage.parentThreadId !== null &&
        childThread.forkedFrom?.type === "node"
        ? lineage.parentThreadId
        : undefined;
    });

  /**
   * A run with a pending restart continuation has no outcome yet: restart
   * reconciliation cancelled it mid-turn, or cancelled the background work a
   * settled turn was waiting on. The continuation's own run settles it, or
   * RestartContinuation recovers the thread when it declines to continue.
   */
  const awaitsRestartContinuation = (run: OrchestrationV2Run) =>
    effectOutbox
      .get(`effect:restart-continuation:${run.id}`)
      .pipe(
        Effect.map(
          Option.exists((effect) => effect.status === "pending" || effect.status === "running"),
        ),
      );

  /**
   * A delegated child's result is held while its result run, or a run after it
   * that a second restart cut before it started, still has a continuation pending.
   */
  const childAwaitsRestartContinuation = (
    runs: ReadonlyArray<OrchestrationV2Run>,
    resultRun: OrchestrationV2Run,
    settledContinuationOf?: RunId,
  ) =>
    Effect.forEach(
      runs.filter(
        (run) =>
          run.id !== settledContinuationOf &&
          (run.id === resultRun.id || runRanAfter(run, resultRun)),
      ),
      awaitsRestartContinuation,
    ).pipe(Effect.map((pending) => pending.includes(true)));

  const planDelegatedCompletionDelivery = Effect.fn(
    "orchestrationV2.planDelegatedCompletionDelivery",
  )(function* (input: {
    readonly parentProjection: Pick<
      OrchestrationV2ThreadProjection,
      "thread" | "messages" | "runs" | "subagents" | "providerTurns"
    >;
    readonly parentRun: OrchestrationV2Run | undefined;
    readonly task: OrchestrationV2Subagent;
    readonly updatedTask: OrchestrationV2Subagent;
    readonly now: DateTime.Utc;
  }) {
    const taskDelivery = input.updatedTask.completionDelivery;
    // delivered ownership has already settled through a completed wake run.
    // A later wake-policy upgrade must not re-claim the task or offer again.
    if (
      taskDelivery?.state === "acknowledged" ||
      taskDelivery?.state === "delivered" ||
      taskDelivery?.state === "disposed"
    ) {
      return {
        task: input.updatedTask,
        parentRun: undefined,
        message: undefined,
        offer: false,
      };
    }
    const cohort = input.parentRun?.delegatedCompletion;
    if (
      input.parentRun === undefined ||
      input.parentProjection.thread.archivedAt !== null ||
      input.parentProjection.thread.deletedAt !== null ||
      (cohort !== undefined && cohort.disposition !== "open")
    ) {
      return {
        task: {
          ...input.updatedTask,
          completionDelivery: {
            state: "disposed" as const,
            observedByRunId: null,
          },
        },
        parentRun: undefined,
        message: undefined,
        offer: false,
      };
    }
    // settled_only defers to a blocking delegate_task wait, which lives only as
    // long as the turn that spawned the task. Once that turn is over (a restart
    // continues it as a new run), nothing else delivers the result.
    if (
      (input.task.completionWake ?? "settled_only") === "settled_only" &&
      hasLiveRun({ runs: [input.parentRun] })
    ) {
      return {
        task: input.updatedTask,
        parentRun: undefined,
        message: undefined,
        offer: false,
      };
    }

    const delivery = cohort?.delivery ?? null;
    const deliveryRun = completionDeliveryRun(input.parentProjection, delivery);
    if (delivery !== null) {
      if (deliveryRun?.status === "queued" && deliveryRun.userMessageId === delivery?.messageId) {
        const taskIds = Array.from(new Set([...delivery.taskIds, input.task.id]));
        const message = completionDeliveryMessage(input.parentProjection, delivery);
        const nextCohort = {
          ...cohort!,
          delivery: {
            ...delivery,
            taskIds,
          },
        };
        return {
          task: {
            ...input.updatedTask,
            completionDelivery: {
              state: "claimed" as const,
              observedByRunId: null,
            },
          },
          parentRun: {
            ...input.parentRun,
            delegatedCompletion: nextCohort,
          },
          message:
            message === undefined
              ? undefined
              : {
                  ...message,
                  // The parent's rows still hold this task as it was before it finished.
                  text: delegatedCompletionWakeText(taskIds, [
                    input.updatedTask,
                    ...input.parentProjection.subagents.filter(
                      (candidate) => candidate.id !== input.updatedTask.id,
                    ),
                  ]),
                  delegatedCompletion: {
                    parentRunId: input.parentRun.id,
                    generation: delivery.generation,
                    taskIds,
                  },
                  updatedAt: input.now,
                },
          offer: false,
        };
      }
      if (deliveryRun !== undefined && isBlockingRun(deliveryRun)) {
        return {
          task: {
            ...input.updatedTask,
            completionDelivery: {
              state: "pending" as const,
              observedByRunId: null,
            },
          },
          parentRun: undefined,
          message: undefined,
          offer: false,
        };
      }
      if (deliveryRun !== undefined) {
        // The terminal-run listener owns reconciliation of a completed wake.
        // A sibling that wins the parent lock first remains pending for the
        // successor that listener reserves, rather than creating a competing
        // delivery.
        return {
          task: {
            ...input.updatedTask,
            completionDelivery: {
              state: "pending" as const,
              observedByRunId: null,
            },
          },
          parentRun: undefined,
          message: undefined,
          offer: false,
        };
      }
      const taskIds = Array.from(new Set([...delivery.taskIds, input.task.id]));
      const nextCohort = {
        ...cohort!,
        delivery: {
          ...delivery,
          taskIds,
        },
      };
      return {
        task: {
          ...input.updatedTask,
          completionDelivery: {
            state: "claimed" as const,
            observedByRunId: null,
          },
        },
        parentRun: {
          ...input.parentRun,
          delegatedCompletion: nextCohort,
        },
        message: undefined,
        offer: true,
      };
    }

    const generation = cohort?.nextGeneration ?? 1;
    const messageId = yield* mapDelegatedCompletionError(
      idAllocator.allocate.message({
        threadId: input.parentRun.threadId,
        ordinal:
          (yield* mapDelegatedCompletionError(
            projectionStore.getMessageCount(input.parentRun.threadId),
          )) + 1,
      }),
    );
    const nextCohort = {
      disposition: "open" as const,
      nextGeneration: generation + 1,
      delivery: {
        generation,
        messageId,
        taskIds: [input.task.id],
      },
    };
    return {
      task: {
        ...input.updatedTask,
        completionDelivery: {
          state: "claimed" as const,
          observedByRunId: null,
        },
      },
      parentRun: {
        ...input.parentRun,
        delegatedCompletion: nextCohort,
      },
      message: undefined,
      offer: true,
    };
  });

  /**
   * How much longer a child's result waits for the continuation of a move into
   * its worktree, or undefined when it does not wait. It waits while its
   * result run is the move's interrupted run, no later run exists (one that
   * does owns the result), and the wait has not ended.
   */
  const movedChildHoldMs = (
    childThreadId: ThreadId,
    runs: ReadonlyArray<OrchestrationV2Run>,
    resultRun: OrchestrationV2Run,
  ) =>
    Effect.gen(function* () {
      if (
        resultRun.status !== "interrupted" ||
        runs.some((run) => run.ordinal > resultRun.ordinal)
      ) {
        return undefined;
      }
      const moved = (yield* readInterruptRequests(
        { commandId: CommandId.make(`finalize:${resultRun.id}`), threadId: childThreadId },
        resultRun.id,
      )).find(
        (item) =>
          item.type === "run_interrupt_request" &&
          item.cause === "agent" &&
          item.message === WORKSPACE_MOVE_CONTINUES_MESSAGE,
      );
      if (moved === undefined) return undefined;
      const waitedMs =
        DateTime.toEpochMillis(yield* DateTime.now) -
        DateTime.toEpochMillis(moved.completedAt ?? moved.updatedAt);
      return waitedMs < WORKSPACE_MOVE_CONTINUATION_WAIT_MS
        ? WORKSPACE_MOVE_CONTINUATION_WAIT_MS - waitedMs
        : undefined;
    });

  // Moved children whose result waits for a continuation, each rechecked when
  // its wait ends, and again a few times if that recheck fails. Server
  // recovery rechecks any wait a restart cut short.
  const movedChildRechecks = new Set<RunId>();
  const recheckMovedChildLater = (
    parentThreadId: ThreadId,
    childThreadId: ThreadId,
    childRunId: RunId,
    delayMs: number,
    attempt = 1,
  ): Effect.Effect<void> =>
    movedChildRechecks.has(childRunId)
      ? Effect.void
      : Effect.sync(() => movedChildRechecks.add(childRunId)).pipe(
          Effect.andThen(
            Effect.forkDetach(
              Effect.sleep(Duration.millis(delayMs)).pipe(
                Effect.andThen(Effect.sync(() => movedChildRechecks.delete(childRunId))),
                Effect.andThen(
                  threadDispatch.withLock(parentThreadId, finalizeAppOwnedSubagent(childThreadId)),
                ),
                Effect.catchCause((cause) =>
                  Effect.sync(() => movedChildRechecks.delete(childRunId)).pipe(
                    Effect.andThen(
                      Effect.logWarning("Failed to settle a child moved into a worktree", {
                        childThreadId,
                        attempt,
                        cause,
                      }),
                    ),
                    Effect.andThen(
                      Cause.hasInterruptsOnly(cause) || attempt >= MOVED_CHILD_RECHECK_ATTEMPTS
                        ? Effect.void
                        : recheckMovedChildLater(
                            parentThreadId,
                            childThreadId,
                            childRunId,
                            MOVED_CHILD_RECHECK_RETRY_MS,
                            attempt + 1,
                          ),
                    ),
                  ),
                ),
              ),
            ),
          ),
          Effect.asVoid,
        );

  /**
   * Transfers a terminal child's result into its parent and offers the parent
   * wake. Every mutation here targets the PARENT thread, so callers must hold
   * the parent thread's dispatch lock rather than the child's: the
   * delegated_task.wake-policy handler rewrites the same subagent row under
   * that lock with a full-row payload, and unserialized writers clobber each
   * other (stale policy on the terminal row, or a terminal row regressed to
   * running). `settledContinuationOf` names the restart continuation that just
   * declined or failed, so its own still-running effect does not hold the child.
   */
  const finalizeAppOwnedSubagent = (
    childThreadId: ThreadId,
    options?: { readonly settledContinuationOf?: RunId },
  ) =>
    Effect.gen(function* () {
      const childControls = yield* projectionStore.getThreadRecords(
        childThreadId,
        ["runs", "messages", "subagents", "providerThreads", "providerTurns", "attempts"],
        { messageRoles: ["user"] },
      );
      const forkedFrom = childControls.thread.forkedFrom;
      if (
        childControls.thread.lineage.relationshipToParent !== "subagent" ||
        childControls.thread.lineage.parentThreadId === null ||
        forkedFrom?.type !== "node"
      ) {
        return;
      }
      const progress = delegatedTaskProgress(childControls);
      if (progress.state !== "result_available") return;
      const childRun = progress.resultRun;
      if (childRun === undefined) return;
      const terminalStatus = delegatedTaskTerminalStatus(childRun.status);
      if (terminalStatus === null) {
        return;
      }
      if (
        yield* childAwaitsRestartContinuation(
          childControls.runs,
          childRun,
          options?.settledContinuationOf,
        )
      ) {
        return;
      }
      // The child moved itself into a worktree and queued its continuation:
      // that run's end delivers the result, so the parent never hears of a
      // stop that was only the move (November 18, 2026: "Stopped" on a
      // subagent already working in its worktree).
      const moveHoldMs = yield* movedChildHoldMs(childThreadId, childControls.runs, childRun);
      if (moveHoldMs !== undefined) {
        yield* recheckMovedChildLater(
          childControls.thread.lineage.parentThreadId,
          childThreadId,
          childRun.id,
          moveHoldMs,
        );
        return;
      }

      const parentThreadId = childControls.thread.lineage.parentThreadId;
      // The parent lock covers both reads. On restart an older failed turn
      // can match the recovery query even though its result already arrived.
      // Check the task and transfers before reading child output or parent history.
      const { subagents, contextTransfers } = yield* projectionStore.getThreadRecords(
        parentThreadId,
        ["subagents", "contextTransfers"],
      );
      // getRecoveryThreadIds("subagent-results") leaves out children that the
      // missing-task, final-result and disposed returns below always skip, so
      // startup does not pay this parent read for them. Change both together.
      const task = subagents.find(
        (candidate) =>
          candidate.id === forkedFrom.nodeId &&
          candidate.origin === "app_owned" &&
          candidate.childThreadId === childThreadId,
      );
      if (task === undefined) {
        return;
      }
      const resultTransfers = contextTransfers.filter(
        (transfer) =>
          transfer.type === "subagent_result" &&
          transfer.sourceThreadId === childThreadId &&
          transfer.targetThreadId === parentThreadId,
      );
      // A limit failure can reach the parent before fallback starts. Its result
      // must not suppress the later recovery, but replay and a successful result
      // remain final. Compare source runs rather than transfer arrival order.
      // A Stop on the delivered run or any run after it keeps that earlier
      // result too, including a Stop that reached the child while it waited
      // for fallback or a reset: Stop never wakes the parent again (see
      // holdStoppedThread). A service update resumes on its own, an agent's
      // interrupt (a handoff, studio_thread_interrupt) expects the child to go
      // on, and the server's own interrupts (watchdog, start timeout) are no Stop.
      if (
        (resultTransfers.length > 0 && task.completionDelivery?.state === "disposed") ||
        resultTransfers.some((transfer) => {
          const previous = childControls.runs.find((run) => run.id === transfer.sourcePoint.runId);
          return (
            previous === undefined ||
            previous.status === "completed" ||
            !runRanAfter(childRun, previous)
          );
        })
      ) {
        return;
      }
      const stoppedRunIds = new Set(
        resultTransfers.length === 0
          ? []
          : (yield* projectionStore.getThreadRecords(childThreadId, ["turnItems"], {
              turnItemTypes: ["run_interrupt_request"],
            })).turnItems.flatMap((item) =>
              item.type === "run_interrupt_request" && isPersonStopRequest(item)
                ? [item.runId]
                : [],
            ),
      );
      const recoveryStopped = resultTransfers.some((transfer) => {
        const delivered = childControls.runs.find((run) => run.id === transfer.sourcePoint.runId);
        return childControls.runs.some(
          (run) =>
            stoppedRunIds.has(run.id) &&
            (run.id === delivered?.id ||
              (delivered !== undefined &&
                runRanAfter(run, delivered) &&
                !runRanAfter(run, childRun))),
        );
      });
      if (recoveryStopped) return;
      const recoveredResult = resultTransfers.length > 0;

      const childResult = yield* projectionStore.getThreadRecords(
        childThreadId,
        ["messages", "turnItems"],
        {
          messageRoles: ["assistant"],
          messageRunIds: [childRun.id],
          turnItemRunId: childRun.id,
          turnItemTypes: ["assistant_message", "error"],
        },
      );
      const childProjection = {
        ...childControls,
        messages: childResult.messages,
        turnItems: childResult.turnItems,
      };
      const parentProjection = yield* projectionStore.getThreadRecords(
        parentThreadId,
        ["runs", "messages", "providerThreads", "providerTurns", "nodes", "turnItems"],
        { turnItemTypes: ["subagent"], messageRoles: ["user"] },
      );
      const now = yield* DateTime.now;
      const result = subagentResultForRun(childProjection, childRun);
      const parentRun =
        task.runId === null
          ? undefined
          : parentProjection.runs.find((candidate) => candidate.id === task.runId);
      const parentNode = parentProjection.nodes.find((candidate) => candidate.id === task.id);
      const parentTurnItem = parentProjection.turnItems.find(
        (candidate) => candidate.type === "subagent" && candidate.subagentId === task.id,
      );
      const updatedTask: OrchestrationV2Subagent = {
        ...task,
        ...(task.purpose === "advisor"
          ? {
              driver:
                childControls.providerThreads.find(
                  (provider) => provider.id === childRun.providerThreadId,
                )?.driver ?? task.driver,
              providerInstanceId: childRun.providerInstanceId,
              model: childRun.modelSelection.model,
            }
          : {}),
        providerThreadId: childRun.providerThreadId,
        status: terminalStatus,
        result: result.text,
        completedAt: now,
        updatedAt: now,
        ...(recoveredResult
          ? { completionDelivery: { state: "pending" as const, observedByRunId: null } }
          : {}),
      };
      const completionPlan = yield* planDelegatedCompletionDelivery({
        parentProjection: { ...parentProjection, subagents },
        parentRun,
        task,
        updatedTask,
        now,
      });
      const resultTransferId = yield* idAllocator.allocate.contextTransfer({
        sourceThreadId: childThreadId,
        targetThreadId: parentThreadId,
        type: "subagent_result",
      });
      const childProviderThread =
        childRun.providerThreadId === null
          ? undefined
          : childProjection.providerThreads.find(
              (candidate) => candidate.id === childRun.providerThreadId,
            );
      const parentProviderThread =
        parentRun?.providerThreadId === null || parentRun?.providerThreadId === undefined
          ? undefined
          : parentProjection.providerThreads.find(
              (candidate) => candidate.id === parentRun.providerThreadId,
            );
      const resultHandoff: OrchestrationV2ContextHandoff | null =
        parentRun === undefined ||
        childProviderThread === undefined ||
        parentProviderThread === undefined
          ? null
          : {
              id: yield* idAllocator.allocate.contextHandoff({
                threadId: parentThreadId,
                fromProviderInstanceId: childRun.providerInstanceId,
                toProviderInstanceId: parentRun.providerInstanceId,
              }),
              transferId: resultTransferId,
              threadId: parentThreadId,
              targetRunId: parentRun.id,
              fromProviderThreadIds: [childProviderThread.id],
              toProviderThreadId: parentProviderThread.id,
              coveredRunOrdinals: {
                from: childRun.ordinal,
                to: childRun.ordinal,
              },
              strategy: "manual_context",
              status: "ready",
              summaryMessageId: result.messageId,
              summaryText: result.text,
              createdByProviderInstanceId: childRun.providerInstanceId,
              createdAt: now,
              updatedAt: now,
            };
      const resultTransfer: OrchestrationV2ContextTransfer = {
        id: resultTransferId,
        type: "subagent_result",
        sourceThreadId: childThreadId,
        targetThreadId: parentThreadId,
        sourcePoint: {
          ...contextSourcePointForRun(childProjection, childRun),
          ...(result.turnItemId === null ? {} : { turnItemId: result.turnItemId }),
        },
        basePoint: null,
        sourceProviderInstanceId: childRun.providerInstanceId,
        targetProviderInstanceId:
          parentRun?.providerInstanceId ?? parentProjection.thread.providerInstanceId,
        targetRunId: parentRun?.id ?? null,
        status: "consumed",
        resolution:
          resultHandoff === null
            ? null
            : {
                strategy: "portable_context",
                contextHandoffId: resultHandoff.id,
              },
        createdBy: "system",
        error: null,
        createdAt: now,
        updatedAt: now,
        consumedAt: now,
      };

      yield* writeSystemEvents([
        {
          type: "subagent.updated",
          threadId: parentThreadId,
          ...(task.runId === null ? {} : { runId: task.runId }),
          nodeId: task.id,
          driver: updatedTask.driver,
          occurredAt: now,
          payload: completionPlan.task,
        },
        ...(completionPlan.parentRun === undefined
          ? []
          : [
              {
                type: "run.updated" as const,
                threadId: parentThreadId,
                runId: completionPlan.parentRun.id,
                ...(completionPlan.parentRun.rootNodeId === null
                  ? {}
                  : { nodeId: completionPlan.parentRun.rootNodeId }),
                providerInstanceId: completionPlan.parentRun.providerInstanceId,
                occurredAt: now,
                payload: completionPlan.parentRun,
              },
            ]),
        ...(completionPlan.message === undefined
          ? []
          : [
              {
                type: "message.updated" as const,
                threadId: parentThreadId,
                ...(completionPlan.message.runId === null
                  ? {}
                  : { runId: completionPlan.message.runId }),
                ...(completionPlan.message.nodeId === null
                  ? {}
                  : { nodeId: completionPlan.message.nodeId }),
                providerInstanceId:
                  completionPlan.parentRun?.providerInstanceId ??
                  parentProjection.thread.providerInstanceId,
                occurredAt: now,
                payload: completionPlan.message,
              },
            ]),
        ...(parentNode === undefined
          ? []
          : [
              {
                type: "node.updated" as const,
                threadId: parentThreadId,
                ...(parentNode.runId === null ? {} : { runId: parentNode.runId }),
                nodeId: parentNode.id,
                driver: updatedTask.driver,
                occurredAt: now,
                payload: {
                  ...parentNode,
                  status: terminalStatus,
                  providerThreadId: childRun.providerThreadId,
                  completedAt: now,
                },
              },
            ]),
        ...(parentTurnItem === undefined
          ? []
          : [
              {
                type: "turn-item.updated" as const,
                threadId: parentThreadId,
                ...(parentTurnItem.runId === null ? {} : { runId: parentTurnItem.runId }),
                ...(parentTurnItem.nodeId === null ? {} : { nodeId: parentTurnItem.nodeId }),
                driver: updatedTask.driver,
                occurredAt: now,
                payload: {
                  ...parentTurnItem,
                  status: terminalStatus,
                  result: result.text,
                  completedAt: now,
                  updatedAt: now,
                },
              },
            ]),
        ...(resultHandoff === null
          ? []
          : [
              {
                type: "context-handoff.updated" as const,
                threadId: parentThreadId,
                ...(parentRun === undefined ? {} : { runId: parentRun.id }),
                providerInstanceId: childRun.providerInstanceId,
                occurredAt: now,
                payload: resultHandoff,
              },
            ]),
        {
          type: "context-transfer.created",
          threadId: parentThreadId,
          ...(parentRun === undefined ? {} : { runId: parentRun.id }),
          providerInstanceId: childRun.providerInstanceId,
          occurredAt: now,
          payload: resultTransfer,
        },
      ]);

      if (completionPlan.offer && completionPlan.parentRun !== undefined) {
        yield* offerDelegatedCompletionDelivery(parentThreadId, completionPlan.parentRun.id);
      }
    });

  const finalizeDelegatedCompletionDelivery = (threadId: ThreadId, runId: RunId) =>
    Effect.gen(function* () {
      // Ordinary turns do not own a delegated delivery. Read just their input
      // before loading the cohort state needed to settle an actual delivery.
      const message = yield* projectionStore.getRunMessage(threadId, runId);
      if (message?.delegatedCompletion === undefined) return;
      const projection = yield* projectionStore.getThreadRecords(
        threadId,
        ["runs", "messages", "subagents"],
        { messageRoles: ["user"] },
      );
      const deliveryRun = projection.runs.find((candidate) => candidate.id === runId);
      const deliveryMessage =
        deliveryRun === undefined
          ? undefined
          : projection.messages.find((candidate) => candidate.id === deliveryRun.userMessageId);
      const messageOwnership = deliveryMessage?.delegatedCompletion;
      if (deliveryRun === undefined || messageOwnership === undefined) {
        return;
      }
      const parentRun = projection.runs.find(
        (candidate) => candidate.id === messageOwnership.parentRunId,
      );
      const cohort = parentRun?.delegatedCompletion;
      const delivery = cohort?.delivery;
      if (
        parentRun === undefined ||
        cohort === undefined ||
        delivery === null ||
        delivery === undefined ||
        delivery.messageId !== deliveryRun.userMessageId ||
        delivery.generation !== messageOwnership.generation
      ) {
        return;
      }

      const now = yield* DateTime.now;
      const nextTaskStates = new Map<
        OrchestrationV2Subagent["id"],
        OrchestrationV2Subagent["completionDelivery"]
      >();
      for (const task of projection.subagents) {
        if (
          task.origin !== "app_owned" ||
          task.runId !== parentRun.id ||
          !delivery.taskIds.includes(task.id) ||
          task.completionDelivery?.state !== "claimed"
        ) {
          continue;
        }
        nextTaskStates.set(
          task.id,
          deliveryRun.status === "cancelled"
            ? { state: "pending", observedByRunId: null }
            : handedOverDelivery(task, deliveryRun.id),
        );
      }
      const pendingTaskIds = projection.subagents
        .filter(
          (task) =>
            task.origin === "app_owned" &&
            task.runId === parentRun.id &&
            isTerminalDelegatedTaskStatus(task.status) &&
            (task.completionDelivery?.state === "pending" ||
              nextTaskStates.get(task.id)?.state === "pending"),
        )
        .map((task) => task.id);
      // Results that arrived while this delivery was outstanding go out
      // together in one successor. Each child becomes pending once, so a
      // cohort's successors are bounded by its children.
      const canReserveFollowUp =
        cohort.disposition === "open" &&
        projection.thread.archivedAt === null &&
        projection.thread.deletedAt === null &&
        pendingTaskIds.length > 0;
      const nextDelivery = canReserveFollowUp
        ? {
            generation: cohort.nextGeneration,
            messageId: yield* mapDelegatedCompletionError(
              idAllocator.allocate.message({
                threadId,
                ordinal:
                  (yield* mapDelegatedCompletionError(
                    projectionStore.getMessageCount(projection.thread.id),
                  )) + 1,
              }),
            ),
            taskIds: pendingTaskIds,
          }
        : null;
      if (nextDelivery !== null) {
        for (const taskId of pendingTaskIds) {
          nextTaskStates.set(taskId, {
            state: "claimed",
            observedByRunId: null,
          });
        }
      }
      const updatedParentRun: OrchestrationV2Run = {
        ...parentRun,
        delegatedCompletion: {
          ...cohort,
          nextGeneration: nextDelivery === null ? cohort.nextGeneration : cohort.nextGeneration + 1,
          delivery: nextDelivery,
        },
      };
      const taskEvents = projection.subagents.flatMap((task) => {
        const completionDelivery = nextTaskStates.get(task.id);
        if (completionDelivery === undefined) {
          return [];
        }
        return [
          {
            type: "subagent.updated" as const,
            threadId,
            ...(task.runId === null ? {} : { runId: task.runId }),
            nodeId: task.id,
            driver: task.driver,
            providerInstanceId: task.providerInstanceId,
            occurredAt: now,
            payload: {
              ...task,
              completionDelivery,
              updatedAt: now,
            },
          },
        ];
      });
      yield* writeSystemEvents([
        ...taskEvents,
        {
          type: "run.updated",
          threadId,
          runId: updatedParentRun.id,
          ...(updatedParentRun.rootNodeId === null ? {} : { nodeId: updatedParentRun.rootNodeId }),
          providerInstanceId: updatedParentRun.providerInstanceId,
          occurredAt: now,
          payload: updatedParentRun,
        },
      ]);
      // An update that drains without holding dispatch would start the successor
      // at once and cancel it again each stop round. It stays reserved on the
      // cohort, and startup recovery offers it after the restart.
      if (
        nextDelivery !== null &&
        (!cancelledForUpdate(deliveryRun) || (yield* updateHold.isHeld))
      ) {
        yield* offerDelegatedCompletionDelivery(threadId, parentRun.id);
      }
    });

  const dispatchNotificationAccepted = Effect.fn("orchestrationV2.notificationAccepted")(function* (
    command: Extract<OrchestrationV2Command, { type: "notification.delivery.accept" }>,
    events: Ref.Ref<Array<OrchestrationV2DomainEvent>>,
  ) {
    const projection = yield* getProjectionWithPendingEvents(command.threadId, events);
    const message = projection.messages.find((row) => row.id === command.messageId);
    const ownership = message?.delegatedCompletion;
    const parentRun = projection.runs.find((run) => run.id === ownership?.parentRunId);
    const cohort = parentRun?.delegatedCompletion;
    const delivery = cohort?.delivery;
    const now = yield* DateTime.now;
    const emitEvent = emit(events, command);
    if (
      parentRun === undefined ||
      cohort === undefined ||
      cohort.disposition !== "open" ||
      delivery == null ||
      delivery.messageId !== command.messageId ||
      delivery.generation !== ownership?.generation
    ) {
      yield* emitEvent({
        type: "thread.metadata-updated",
        threadId: command.threadId,
        occurredAt: now,
        payload: projection.thread,
      });
      return;
    }
    // settled_only tasks defer only to a blocking wait in their spawning run.
    const parentIsLive = hasLiveRun({ runs: [parentRun] });
    const pendingTaskIds =
      projection.thread.archivedAt === null && projection.thread.deletedAt === null
        ? projection.subagents
            .filter(
              (task) =>
                task.origin === "app_owned" &&
                task.runId === parentRun.id &&
                task.completionDelivery?.state === "pending" &&
                isTerminalDelegatedTaskStatus(task.status) &&
                (!parentIsLive || task.completionWake === "always"),
            )
            .map((task) => task.id)
        : [];
    const nextDelivery =
      pendingTaskIds.length === 0
        ? null
        : {
            generation: cohort.nextGeneration,
            messageId: yield* mapDelegatedCompletionError(
              idAllocator.allocate.message({
                threadId: command.threadId,
                ordinal:
                  (yield* mapDelegatedCompletionError(
                    projectionStore.getMessageCount(projection.thread.id),
                  )) + 1,
              }),
            ),
            taskIds: pendingTaskIds,
          };
    const acceptedIds = new Set(delivery.taskIds);
    const pendingIds = new Set(pendingTaskIds);
    for (const task of projection.subagents) {
      const completionDelivery = pendingIds.has(task.id)
        ? { state: "claimed" as const, observedByRunId: null }
        : acceptedIds.has(task.id) && task.completionDelivery?.state === "claimed"
          ? handedOverDelivery(task, message?.runId ?? null)
          : undefined;
      if (completionDelivery === undefined) continue;
      yield* emitEvent({
        type: "subagent.updated",
        threadId: command.threadId,
        runId: parentRun.id,
        nodeId: task.id,
        driver: task.driver,
        providerInstanceId: task.providerInstanceId,
        occurredAt: now,
        payload: { ...task, completionDelivery, updatedAt: now },
      });
    }
    // Provider acceptance drains this batch but does not acknowledge its results.
    // task_status owns acknowledgment.
    yield* emitEvent({
      type: "run.updated",
      threadId: command.threadId,
      runId: parentRun.id,
      providerInstanceId: parentRun.providerInstanceId,
      occurredAt: now,
      payload: {
        ...parentRun,
        delegatedCompletion: {
          ...cohort,
          nextGeneration: cohort.nextGeneration + (nextDelivery === null ? 0 : 1),
          delivery: nextDelivery,
        },
      },
    });
  });

  const dispatchUnsupported = (command: OrchestrationV2ServerCommand) =>
    Effect.fail(
      new OrchestratorDispatchError({
        commandId: command.commandId,
        commandType: command.type,
      }),
    );

  const dispatchOnce = Effect.fn("orchestrationV2.dispatch.once")(function* (
    command: OrchestrationV2ServerCommand,
  ): Effect.fn.Return<
    {
      readonly events: ReadonlyArray<OrchestrationV2DomainEvent>;
      readonly effects: ReadonlyArray<PendingOrchestrationEffectV2>;
      readonly cancelUnsettledEffects?: {
        readonly effectTypes: ReadonlyArray<OrchestrationEffectRequestV2["type"]>;
        readonly reason: string;
      };
    },
    OrchestratorV2Error
  > {
    yield* Effect.annotateCurrentSpan({
      "orchestration_v2.command_id": command.commandId,
      "orchestration_v2.command_type": command.type,
      "orchestration_v2.thread_id": commandThreadId(command),
    });

    const events = yield* Ref.make<Array<OrchestrationV2DomainEvent>>([]);
    const effects = yield* Ref.make<Array<PendingOrchestrationEffectV2>>([]);
    let cancelUnsettledEffects:
      | {
          readonly effectTypes: ReadonlyArray<OrchestrationEffectRequestV2["type"]>;
          readonly reason: string;
        }
      | undefined;
    switch (command.type) {
      case "thread.create":
        yield* dispatchThreadCreate(command, events);
        break;
      case "thread.visit":
        yield* dispatchThreadVisit(command, events);
        break;
      case "thread.auto-settle": {
        // Automatic settlement (#8600): the sweep evaluated a shell snapshot,
        // so re-check against the live thread before settling. Any change
        // after the snapshot — or any explicit override, including the
        // un-settle button's "active" — wins over the sweep.
        const thread = yield* projectionStore
          .getThread(command.threadId)
          .pipe(
            Effect.mapError(
              (cause) => new OrchestratorProjectionError({ threadId: command.threadId, cause }),
            ),
          );
        const guard = {
          thread,
          snapshotAt: command.snapshotAt,
          snapshotSequence: command.snapshotSequence,
          currentSequence: yield* eventSink
            .latestSequence({ threadId: command.threadId })
            .pipe(Effect.orDie),
        };
        const allowed = command.fromDeliveryReceipt
          ? canAutomaticallyResolve(guard)
          : yield* automaticResolutionAllowed(guard);
        if (!allowed) {
          return yield* new OrchestratorDispatchError({
            commandId: command.commandId,
            commandType: command.type,
            cause: `Thread ${command.threadId} changed before automatic settlement.`,
          });
        }
        let note: string | undefined;
        if (
          command.fromDeliveryReceipt ||
          lifecycleEvidenceRequired ||
          thread.lifecycleReceipt != null
        ) {
          const currentProjection = yield* getProjectionWithPendingEvents(command.threadId, events);
          const acceptanceNow = yield* DateTime.now;
          const receipt = currentProjection.thread.lifecycleReceipt;
          if (
            receipt == null ||
            !hasCurrentLifecycleAcceptance(
              currentProjection,
              DateTime.toEpochMillis(acceptanceNow),
            ) ||
            deferredResolutionBlocked(
              command.fromDeliveryReceipt
                ? {
                    ...currentProjection,
                    thread: { ...currentProjection.thread, deferredResolution: null },
                  }
                : currentProjection,
              RunId.make(receipt.runId),
            ) ||
            (yield* stopReachedRun(command, command.threadId, RunId.make(receipt.runId)))
          ) {
            return yield* new OrchestratorDispatchError({
              commandId: command.commandId,
              commandType: command.type,
              cause:
                "Automatic resolution requires verified delivery evidence for the current request and acceptance revision.",
            });
          }
          if (command.fromDeliveryReceipt) note = settledNoteFromScope(receipt.scope);
        }
        yield* dispatchThreadMutation(
          {
            type: "thread.settle",
            commandId: command.commandId,
            threadId: command.threadId,
            ...(command.settledAt === undefined ? {} : { settledAt: command.settledAt }),
            ...(note === undefined ? {} : { note }),
          },
          events,
          effects,
        );
        break;
      }
      case "thread.deferred-resolution.request": {
        const now = yield* DateTime.now;
        const projection = yield* getProjectionWithPendingEvents(command.threadId, events);
        const run = projection.runs.find((candidate) => candidate.id === command.runId);
        if (
          deferredResolutionBlocked(projection, command.runId) ||
          run === undefined ||
          !["starting", "running", "waiting"].includes(run.status) ||
          (yield* stopReachedRun(command, command.threadId, command.runId))
        ) {
          return yield* new OrchestratorDispatchError({
            commandId: command.commandId,
            commandType: command.type,
            cause:
              "This thread can't be resolved after this turn: Stop, newer or pending work, a user override, or automatic resolution policy prevents it.",
          });
        }
        const previousIntent = projection.thread.deferredResolution;
        const sameRunIntent = previousIntent?.runId === run.id ? previousIntent : undefined;
        const userRequested =
          command.userRequested === true || sameRunIntent?.userRequested === true;
        const note = command.note ?? sameRunIntent?.note;
        yield* emit(
          events,
          command,
        )({
          type: "thread.metadata-updated",
          threadId: command.threadId,
          occurredAt: now,
          payload: {
            ...projection.thread,
            deferredResolution: {
              runId: run.id,
              ...(userRequested ? { userRequested: true as const } : {}),
              ...(note === undefined ? {} : { note }),
            },
            updatedAt: now,
          },
        });
        break;
      }
      case "thread.lifecycle-receipt.record": {
        const now = yield* DateTime.now;
        const nowMs = DateTime.toEpochMillis(now);
        const projection = yield* getProjectionWithPendingEvents(command.threadId, events);
        // The turn that executed last, once complete with nothing else waiting.
        const request = currentLifecycleRequest(projection);
        const latest =
          request === null ? undefined : projection.runs.find((run) => run.id === request.runId);
        const refuse = (cause: string) =>
          new OrchestratorDispatchError({
            commandId: command.commandId,
            commandType: command.type,
            cause,
          });
        if (projection.thread.deletedAt !== null) {
          return yield* refuse(`Thread ${command.threadId} is deleted.`);
        }
        if (latest === undefined || latest.id !== command.runId) {
          return yield* refuse(
            "Delivery evidence must name this thread's latest completed turn. A running, newer or unfinished turn supersedes it.",
          );
        }
        const goalError = lifecycleGoalUpdateError(
          projection.thread.lifecycleReceipt?.goal,
          command.report.goal,
          nowMs,
        );
        if (goalError !== null) return yield* refuse(goalError);
        const goal = command.report.goal ?? projection.thread.lifecycleReceipt?.goal;
        const receipt: LifecycleReceipt = {
          requestId: latest.userMessageId,
          runId: latest.id,
          acceptanceRevision: projection.thread.lifecycleRevision ?? latest.id,
          requestedAt: DateTime.formatIso(latest.requestedAt),
          ...command.report,
          ...(goal === undefined ? {} : { goal }),
          recordedAt: DateTime.formatIso(now),
          reportedBy: command.reportedBy,
        };
        // Evidence resolves on its own: an agent's earlier self-resolution intent,
        // pending or revoked, neither enables nor blocks it.
        const withReceipt = {
          ...projection,
          thread: { ...projection.thread, lifecycleReceipt: receipt, deferredResolution: null },
        };
        const decision = lifecycleAcceptanceDecision(withReceipt, nowMs);
        // The current request has moved on (a newer message): this evidence is for old work.
        if (decision === "superseded_request" || decision === "stale_evidence") {
          return yield* refuse(
            decision === "stale_evidence"
              ? "Delivery evidence must expire after it is recorded (validUntil in the future)."
              : "A newer request supersedes this turn; adjudicate the current request instead.",
          );
        }
        if (
          decision === "accepted" &&
          !deferredResolutionBlocked(withReceipt, latest.id) &&
          !(yield* stopReachedRun(command, command.threadId, latest.id))
        ) {
          // One event: settling from the stored thread would drop the receipt.
          yield* dispatchThreadMutation(
            {
              type: "thread.settle",
              commandId: command.commandId,
              threadId: command.threadId,
              note: settledNoteFromScope(receipt.scope),
            },
            events,
            effects,
            { lifecycleReceipt: receipt },
          );
          break;
        }
        yield* emit(
          events,
          command,
        )({
          type: "thread.metadata-updated",
          threadId: command.threadId,
          occurredAt: now,
          payload: {
            ...projection.thread,
            // A newly recorded pending goal reopens delivery, never execution or Stop.
            ...(projection.thread.settledOverride === "settled" &&
            pendingLifecycleGoalObligations(receipt.goal, nowMs, nowMs).length > 0
              ? { settledOverride: null, settledAt: null, settledNote: null }
              : {}),
            lifecycleReceipt: receipt,
            updatedAt: now,
          },
        });
        break;
      }
      case "run.prompt-suggestion.record": {
        const projection = yield* getProjectionWithPendingEvents(command.threadId, events);
        const run = projection.runs.find((candidate) => candidate.id === command.runId);
        if (
          run === undefined ||
          !acceptsPromptSuggestion(projection.runs, command.runId, command.promptSuggestion)
        )
          break;
        yield* emit(
          events,
          command,
        )({
          type: "run.prompt-suggested",
          threadId: command.threadId,
          runId: run.id,
          providerInstanceId: run.providerInstanceId,
          occurredAt: yield* DateTime.now,
          payload: { runId: run.id, promptSuggestion: command.promptSuggestion },
        });
        break;
      }
      case "thread.deferred-resolution.finish": {
        const projection = yield* getProjectionWithPendingEvents(command.threadId, events);
        const intent = projection.thread.deferredResolution;
        if (intent == null || intent.revoked === true || intent.runId !== command.runId) break;
        if (!deferredResolutionEnabled && intent.userRequested !== true) break;
        const run = projection.runs.find((candidate) => candidate.id === intent.runId);
        if (
          run !== undefined &&
          ["starting", "running", "waiting", "preparing", "queued"].includes(run.status)
        )
          break;
        const thread = {
          ...projection.thread,
          deferredResolution: { ...intent, revoked: true as const },
        };
        const acceptanceNow = yield* DateTime.now;
        if (
          (intent.userRequested === true ||
            hasCurrentLifecycleAcceptance(projection, DateTime.toEpochMillis(acceptanceNow))) &&
          run?.status === "completed" &&
          !deferredResolutionBlocked(projection, intent.runId) &&
          !(yield* stopReachedRun(command, command.threadId, intent.runId))
        ) {
          yield* dispatchThreadMutation(
            {
              type: "thread.settle",
              commandId: command.commandId,
              threadId: command.threadId,
              ...(intent.note === undefined ? {} : { note: intent.note }),
            },
            events,
            effects,
          );
        } else {
          const now = yield* DateTime.now;
          yield* emit(
            events,
            command,
          )({
            type: "thread.metadata-updated",
            threadId: command.threadId,
            occurredAt: now,
            payload: { ...thread, updatedAt: now },
          });
        }
        break;
      }
      case "thread.delete": {
        const projection = yield* projectionStore
          .getThreadRecords(command.threadId, [
            "runs",
            "attempts",
            "nodes",
            "runtimeRequests",
            "subagents",
            "providerSessions",
          ])
          .pipe(
            Effect.mapError(
              (cause) => new OrchestratorProjectionError({ threadId: command.threadId, cause }),
            ),
          );
        return yield* mapDispatchError(command)(
          planThreadDeletion({
            command,
            projection,
            attachmentIds: yield* projectionStore
              .getThreadAttachmentIds(command.threadId)
              .pipe(mapDispatchError(command)),
            now: yield* DateTime.now,
            idAllocator,
          }),
        );
      }
      case "thread.archive":
      case "thread.unarchive":
      case "thread.settle":
      case "thread.unsettle":
      case "thread.snooze":
      case "thread.unsnooze":
      case "thread.auto-settle.set":
      case "thread.pin":
      case "thread.unpin":
      case "thread.pin.reorder":
      case "thread.active.reorder":
      case "thread.mark-unread":
      case "thread.metadata.update":
      case "thread.pull-request.link":
      case "thread.pull-request.unlink":
      case "thread.pull-request-link.sync":
      case "thread.pull-request.watch":
      case "thread.pull-request.sync":
      case "thread.title.regeneration.complete":
      case "thread.runtime-mode.set":
      case "thread.interaction-mode.set":
      case "thread.model-selection.set":
      case "thread.advisor-mode.set":
      case "thread.review-mode.set":
      case "provider.switch":
        yield* dispatchThreadMutation(command, events, effects);
        break;
      case "thread.pull-request-watch.sync":
        yield* dispatchPullRequestWatchSync(command, events, effects);
        break;
      case "provider-session.detach":
        yield* dispatchProviderSessionDetach(command, events, effects);
        break;
      case "message.dispatch": {
        // The provider owns a native subagent's conversation, so a sent
        // message has nowhere to go. Answers to a subagent's questions never
        // target it either: adapters ask them on the top-level parent thread.
        const thread = yield* projectionStore
          .getThread(command.threadId)
          .pipe(
            Effect.mapError(
              (cause) => new OrchestratorProjectionError({ threadId: command.threadId, cause }),
            ),
          );
        if (isProviderNativeSubagentThread(thread)) {
          return yield* new OrchestratorSubagentThreadReadOnlyError({
            commandId: command.commandId,
            threadId: command.threadId,
          });
        }
        yield* dispatchMessage(command, events, effects);
        break;
      }
      case "notification.delivery.accept":
        yield* dispatchNotificationAccepted(command, events);
        break;
      case "prepared-run.release":
        yield* dispatchPreparedRunRelease(command, events, effects);
        break;
      case "prepared-run.progress":
        yield* dispatchPreparedRunProgress(command, events);
        break;
      case "prepared-run.fail":
        yield* dispatchPreparedRunFail(command, events);
        break;
      case "prepared-run.retry":
        yield* dispatchPreparedRunRetry(command, events);
        break;
      case "runtime-request.respond":
        yield* dispatchRuntimeRequestRespond(command, events, effects);
        break;
      case "thread.user-input.dismiss":
        yield* dispatchThreadUserInputDismiss(command, events, effects);
        break;
      case "run.interrupt":
        cancelUnsettledEffects = yield* dispatchRunInterrupt(command, events, effects);
        // Stop also stops every delegated task under the thread once it commits.
        if (command.holdQueue === true) {
          yield* Ref.update(effects, (existing) => [
            ...existing,
            {
              id: `effect:${command.commandId}:delegated-tasks.stop`,
              commandId: command.commandId,
              threadId: command.threadId,
              request: {
                type: "delegated-tasks.stop",
                ...(command.reason === undefined ? {} : { reason: command.reason }),
              },
            } satisfies PendingOrchestrationEffectV2,
          ]);
        }
        break;
      case "thread.stop":
        cancelUnsettledEffects = yield* dispatchThreadStop(command, events, effects);
        break;
      case "thread.project-move.record":
        yield* dispatchProjectMoveRecord(command, events, effects);
        break;
      case "thread.execution.record":
        yield* dispatchExecutionRecord(command, events);
        break;
      case "thread.project.adopt":
        yield* dispatchProjectAdopt(command, events);
        break;
      case "queued-message.promote-to-steer":
        cancelUnsettledEffects = yield* dispatchQueuedMessagePromoteToSteer(
          command,
          events,
          effects,
        );
        break;
      case "queue.resume": {
        const projection = yield* loadProjectionForCommand(
          command,
          ["runs", "turnItems", "providerSessions"],
          { turnItemTypes: ["error"] },
        );
        if (projection.thread.archivedAt !== null || projection.thread.deletedAt !== null) {
          return yield* new OrchestratorDispatchError({
            commandId: command.commandId,
            commandType: command.type,
            cause: `Thread ${command.threadId} is not active.`,
          });
        }
        // Releasing an update or away hold cannot release a later Resolve hold.
        // Check again here under the same thread lock as settlement.
        if (
          hasResolutionHold(projection.runs) &&
          (command.commandId.startsWith("command:restart-queue-resume:") ||
            command.commandId.startsWith("command:away-hold-released:"))
        ) {
          return yield* new OrchestratorDispatchError({
            commandId: command.commandId,
            commandType: command.type,
            cause: RESOLUTION_HOLD_REASON,
          });
        }
        if (queueBlockedByLimit(projection)) {
          return yield* new OrchestratorDispatchError({
            commandId: command.commandId,
            commandType: command.type,
            cause: "Continue the limited thread before resuming its queue.",
          });
        }
        const now = yield* DateTime.now;
        const queued = projection.runs.filter((run) => run.status === "queued");
        for (const run of queued) {
          yield* emit(
            events,
            command,
          )({
            type: "run.updated",
            threadId: command.threadId,
            runId: run.id,
            providerInstanceId: run.providerInstanceId,
            occurredAt: now,
            payload: releaseHold(run),
          });
        }
        if (queued.length === 0) {
          yield* emit(
            events,
            command,
          )({
            type: "thread.metadata-updated",
            threadId: command.threadId,
            occurredAt: now,
            payload: projection.thread,
          });
        }
        break;
      }
      case "queued-run.reorder":
        yield* dispatchQueuedRunReorder(command, events);
        break;
      case "queued-message.steer-settle":
        yield* dispatchQueuedSteerSettle(command, events);
        break;
      case "queued-run.cancel":
        yield* dispatchQueuedRunCancel(command, events);
        break;
      case "queued-run.edit":
        yield* dispatchQueuedRunEdit(command, events);
        break;
      case "checkpoint.rollback":
        yield* dispatchCheckpointRollback(command, events, effects);
        break;
      case "checkpoint.rollback.fail":
        yield* dispatchCheckpointRollbackFail(command, events);
        break;
      case "thread.background-work.settle":
        yield* dispatchBackgroundWorkSettle(command, events, effects);
        break;
      case "thread.fork":
        yield* dispatchThreadFork(command, events);
        break;
      case "thread.merge_back":
        yield* dispatchThreadMergeBack(command, events);
        break;
      case "delegated_task.request":
        yield* dispatchDelegatedTaskRequest(command, events, effects);
        break;
      case "delegated_task.wake-policy":
        yield* dispatchDelegatedTaskWakePolicy(command, events);
        break;
      case "delegated_task.completion-delivery.acknowledge":
      case "delegated_task.completion-delivery.dispose":
        yield* dispatchDelegatedTaskCompletionDeliveryResolution(command, events);
        break;
      case "thread.created.record":
        yield* dispatchCreatedThreadRecord(command, events);
        break;
      case "secret_request.record":
        yield* dispatchSecretRequestRecord(command, events);
        break;
      case "access_request.record":
        yield* dispatchAccessRequestRecord(command, events);
        break;
      case "user_input_request.record":
        yield* dispatchUserInputRequestRecord(command, events);
        break;
      default:
        return yield* dispatchUnsupported(command);
    }
    // User work and explicit lifecycle changes discard the intent in their
    // own transaction, even if that work is later cancelled or undone.
    const threadId = commandThreadId(command);
    const plannedEvents = (yield* Ref.get(events)).filter((event) => event.threadId === threadId);
    const pendingThread = [...plannedEvents]
      .reverse()
      .find((event) => "settledOverride" in event.payload);
    const storedThread =
      pendingThread === undefined
        ? yield* projectionStore.getThread(threadId).pipe(mapDispatchError(command))
        : undefined;
    const intent =
      pendingThread !== undefined && "settledOverride" in pendingThread.payload
        ? pendingThread.payload.deferredResolution
        : storedThread?.deferredResolution;
    if (intent != null && intent.revoked !== true) {
      const projection = yield* getProjectionWithPendingEvents(threadId, events);
      if (
        plannedEvents.some((event) => invalidatesDeferredResolution(event, intent.runId)) ||
        deferredResolutionBlocked(projection, intent.runId)
      ) {
        const now = yield* DateTime.now;
        yield* emit(
          events,
          command,
        )({
          type: "thread.metadata-updated",
          threadId,
          occurredAt: now,
          payload: {
            ...projection.thread,
            deferredResolution: { ...intent, revoked: true },
            updatedAt: now,
          },
        });
      }
    }
    return {
      events: yield* Ref.get(events),
      effects: yield* Ref.get(effects),
      ...(cancelUnsettledEffects === undefined ? {} : { cancelUnsettledEffects }),
    };
  });

  const dispatchWithReceiptEffect = Effect.fn("orchestrationV2.dispatch.withReceipt")(function* (
    command: OrchestrationV2ServerCommand,
  ): Effect.fn.Return<OrchestratorV2DispatchResult, OrchestratorV2Error> {
    yield* Effect.annotateCurrentSpan({
      "orchestration_v2.command_id": command.commandId,
      "orchestration_v2.command_type": command.type,
      "orchestration_v2.thread_id": commandThreadId(command),
    });

    const existingReceipt = yield* commandReceipts.getByCommandId(command.commandId).pipe(
      Effect.mapError(
        (cause) =>
          new OrchestratorDispatchError({
            commandId: command.commandId,
            commandType: command.type,
            cause,
          }),
      ),
    );

    if (Option.isSome(existingReceipt)) {
      const receipt = existingReceipt.value;
      if (receipt.status === "rejected") {
        return yield* new OrchestratorCommandPreviouslyRejectedError({
          commandId: command.commandId,
          commandType: command.type,
          detail: receipt.error ?? "Previously rejected.",
        });
      }
      // A receipt only proves this exact command was handled for its own
      // thread. Replaying it for a command aimed at another thread would
      // report success for work that never happened.
      const dispatchThreadId = commandThreadId(command);
      if (!canReplayCommandReceipt(receipt.threadId, dispatchThreadId)) {
        return yield* new OrchestratorCommandIdConflictError({
          commandId: command.commandId,
          commandType: command.type,
          receiptThreadId: receipt.threadId,
          commandThreadId: dispatchThreadId,
        });
      }
      const storedEvents = yield* eventSink.readByCommandId({ commandId: command.commandId }).pipe(
        Stream.runCollect,
        Effect.map((events): ReadonlyArray<OrchestrationV2StoredEvent> => Array.from(events)),
        Effect.mapError(
          (cause) =>
            new OrchestratorDispatchError({
              commandId: command.commandId,
              commandType: command.type,
              cause,
            }),
        ),
      );
      // A replayed Resume grants nothing: only its first commit is the person's choice.
      if (command.type === "queue.resume" || command.type === "queued-message.steer-settle") {
        yield* mapDispatchError(command)(startNextQueuedRun(command.threadId));
      }
      return {
        sequence: receipt.resultSequence,
        storedEvents,
      } satisfies OrchestratorV2DispatchResult;
    }

    // A limited sender checked these modes before dispatching; the thread's
    // user may have raised them since, and only here can they not change.
    const limit = yield* DispatchModeLimit;
    if (limit !== undefined) {
      // A fork or merge-back source is not under this lock: its dispatch
      // checks the copy it reads instead.
      const threadId = commandThreadId(command);
      const shell = yield* projectionStore
        .getThreadShell(threadId)
        .pipe(Effect.mapError((cause) => new OrchestratorProjectionError({ threadId, cause })));
      if (shell !== null) {
        yield* refuseAboveDispatchModeLimit(command, threadId, shell);
        // A steer joins a turn that keeps the modes it started with, which can
        // be above the thread's since it was lowered. Only a running attempt's
        // modes are its own: one still starting (a requeued attempt carries
        // the previous one's) may start above the thread's, so it counts as
        // Full access. A running turn recorded without its modes (before
        // attempts kept them) is checked against the thread's, as before.
        const joins =
          command.type === "queued-message.promote-to-steer"
            ? { runId: command.targetRunId }
            : command.type !== "message.dispatch"
              ? undefined
              : command.dispatchMode.type === "steer_active"
                ? { runId: command.dispatchMode.targetRunId }
                : command.deliveryIntent === "steer" || command.deliveryIntent === "auto"
                  ? { intent: command.deliveryIntent }
                  : undefined;
        if (joins !== undefined) {
          const { runs, attempts } = yield* projectionStore
            .getThreadRecords(threadId, ["runs", "attempts"])
            .pipe(Effect.mapError((cause) => new OrchestratorProjectionError({ threadId, cause })));
          const target =
            "runId" in joins
              ? runs.find((run) => run.id === joins.runId)
              : runs.findLast((run) =>
                  joins.intent === "steer"
                    ? run.status === "preparing" ||
                      run.status === "starting" ||
                      run.status === "running" ||
                      run.status === "waiting"
                    : run.status === "running" || run.status === "waiting",
                );
          if (target !== undefined) {
            const attempt = attempts.find((candidate) => candidate.id === target.activeAttemptId);
            yield* refuseAboveDispatchModeLimit(
              command,
              threadId,
              attempt?.status === "running"
                ? (attempt.startedModes ?? shell)
                : { runtimeMode: "full-access", interactionMode: "default" },
            );
          }
        }
      }
    }
    yield* refuseCommandByTeamRules(command);

    const expectedThreadSequence =
      command.type === "thread.auto-settle"
        ? command.snapshotSequence
        : command.type === "thread.deferred-resolution.request" ||
            command.type === "thread.deferred-resolution.finish" ||
            command.type === "thread.lifecycle-receipt.record" ||
            (command.type === "thread.archive" && command.inactive !== undefined)
          ? yield* eventSink
              .latestSequence({ threadId: command.threadId })
              .pipe(mapDispatchError(command))
          : undefined;
    const plan = yield* dispatchOnce(command).pipe(
      Effect.flatMap((planned) =>
        // A settle that finds the provider already ended everything, or a
        // stop that finds nothing running, has nothing to record. That is
        // its expected outcome, not a failure.
        planned.events.length > 0 ||
        command.type === "queued-message.steer-settle" ||
        command.type === "thread.background-work.settle" ||
        command.type === "thread.deferred-resolution.finish" ||
        command.type === "run.prompt-suggestion.record" ||
        command.type === "thread.stop" ||
        command.type === "thread.project-move.record" ||
        command.type === "thread.execution.record" ||
        command.type === "thread.project.adopt"
          ? Effect.succeed(planned)
          : Effect.fail(
              new OrchestratorDispatchError({
                commandId: command.commandId,
                commandType: command.type,
                cause: "Command produced no domain events.",
              }),
            ),
      ),
      Effect.catch((cause) =>
        Effect.gen(function* () {
          // Refused like the check above: nothing recorded, so the same command
          // can go through once the thread's user lowers it again.
          if (
            cause._tag === "OrchestratorThreadAboveModeLimitError" ||
            cause._tag === "OrchestratorTeamRulesRefusedError" ||
            // A turn beat the move before the limit: it may go out after that turn.
            (cause._tag === "OrchestratorDispatchError" &&
              (cause.cause === PRESWITCH_TURN_STARTED ||
                cause.cause === START_ONLY_WOULD_QUEUE ||
                cause.cause === START_AUTHORITY_ENDED))
          )
            return yield* cause;
          // An answer's id is stable per request and answer, so a retry after a
          // refusal that has since cleared (a handoff fence, a session not yet
          // projected) must be judged again, not replay that refusal.
          if (
            command.type === "runtime-request.respond" ||
            (command.type === "thread.auto-settle" && command.fromDeliveryReceipt)
          )
            return yield* cause;
          const rejectedAt = yield* DateTime.now;
          const receipt = yield* eventSink
            .commitRejectedCommand({
              commandId: command.commandId,
              threadId: commandThreadId(command),
              commandType: command.type,
              rejectedAt,
              error: cause instanceof Error ? cause.message : String(cause),
            })
            .pipe(
              Effect.mapError(
                (receiptCause) =>
                  new OrchestratorDispatchError({
                    commandId: command.commandId,
                    commandType: command.type,
                    cause: receiptCause,
                  }),
              ),
            );
          if (
            command.type === "queued-run.edit" &&
            receipt.status === "rejected" &&
            cause._tag === "OrchestratorDispatchError"
          ) {
            return yield* new OrchestratorCommandRejectedError({
              commandId: cause.commandId,
              commandType: cause.commandType,
              cause: cause.cause,
            });
          }
          return yield* cause;
        }),
      ),
    );

    if (plan.events.length === 0) {
      // A settle that ended nothing still records its receipt: a replayed Stop
      // effect then finds it instead of settling work that appeared since.
      const resultSequence = yield* Effect.gen(function* () {
        const sequence = yield* eventSink.latestSequence({ threadId: commandThreadId(command) });
        yield* commandReceipts.insertIfAbsent({
          commandId: command.commandId,
          threadId: commandThreadId(command),
          commandType: command.type,
          acceptedAt: yield* DateTime.now,
          resultSequence: sequence,
          status: "accepted",
          error: null,
        });
        return sequence;
      }).pipe(
        Effect.mapError(
          (cause) =>
            new OrchestratorDispatchError({
              commandId: command.commandId,
              commandType: command.type,
              cause,
            }),
        ),
      );
      return { sequence: resultSequence, storedEvents: [] } satisfies OrchestratorV2DispatchResult;
    }
    const acceptedAt = plan.events.at(-1)?.occurredAt ?? (yield* DateTime.now);
    const committed = yield* eventSink
      .commitCommand({
        commandId: command.commandId,
        threadId: commandThreadId(command),
        commandType: command.type,
        acceptedAt,
        ...(expectedThreadSequence === undefined ? {} : { expectedThreadSequence }),
        // An accept by the app is judged once more where it is written (1550 review round 6).
        ...FullAccessCommit.commitPreconditionOf(projectionStore, command),
        events: plan.events,
        effects: plan.effects,
        ...commitDeadline(command),
        ...(plan.cancelUnsettledEffects === undefined
          ? {}
          : { cancelUnsettledEffects: plan.cancelUnsettledEffects }),
      })
      .pipe(
        Effect.mapError(
          (cause) =>
            new OrchestratorDispatchError({
              commandId: command.commandId,
              commandType: command.type,
              cause,
            }),
        ),
        Effect.mapError((error) => deadlineRefusal(error, (cause) => startRefusal(command, cause))),
      );

    if (committed.receipt.status === "rejected") {
      return yield* new OrchestratorCommandPreviouslyRejectedError({
        commandId: command.commandId,
        commandType: command.type,
        detail: committed.receipt.error ?? "Previously rejected.",
      });
    }
    if (command.type === "queue.resume") breakerConsent.set(command.threadId, "next");
    if (command.type === "queue.resume" || command.type === "queued-message.steer-settle") {
      yield* mapDispatchError(command)(startNextQueuedRun(command.threadId));
    }
    if (command.type === "notification.delivery.accept") {
      yield* mapDispatchError(command)(offerDelegatedCompletionDeliveries(command.threadId));
    }
    if (command.type === "delegated_task.wake-policy") {
      yield* mapDispatchError(command)(offerDelegatedCompletionDeliveries(command.parentThreadId));
    }

    return {
      sequence: committed.receipt.resultSequence,
      storedEvents: committed.storedEvents,
    } satisfies OrchestratorV2DispatchResult;
  });

  const admitCreation = guardProjectCreation({
    admission,
    projects,
    projections: projectionStore,
    // A command for a thread that does not exist was never accepted: report it
    // as a projection miss so callers can release what they prepared for it.
    reject: (command, cause): OrchestratorDispatchError | OrchestratorProjectionError =>
      isProjectionThreadNotFound(cause)
        ? new OrchestratorProjectionError({ threadId: cause.threadId, cause })
        : new OrchestratorDispatchError({
            commandId: command.commandId,
            commandType: command.type,
            cause,
          }),
  });
  /**
   * When an app-owned subagent thread is archived, dispose any still-pending
   * completion delivery on its parent so an archived child cannot block
   * settlement forever. Claimed deliveries keep blocking until observed.
   */
  const disposeArchivedChildPendingDeliveries = (
    parentThreadId: ThreadId,
    childThreadId: ThreadId,
    sourceCommandId: CommandId,
  ) =>
    threadDispatch
      .withLock(
        parentThreadId,
        Effect.gen(function* () {
          const { subagents } = yield* projectionStore.getThreadRecords(
            parentThreadId,
            ["subagents"],
            {
              subagentChildThreadId: childThreadId,
              subagentOrigin: "app_owned",
            },
          );
          const pendingTasks = subagents.filter(
            (task) =>
              task.origin === "app_owned" &&
              task.childThreadId === childThreadId &&
              task.completionDelivery?.state === "pending",
          );
          let lastSequence = 0;
          for (const task of pendingTasks) {
            const disposed = yield* dispatchWithReceiptEffect({
              type: "delegated_task.completion-delivery.dispose",
              commandId: CommandId.make(`command:archive-dispose:${sourceCommandId}:${task.id}`),
              parentThreadId,
              taskId: task.id,
            });
            lastSequence = disposed.sequence;
          }
          return { disposedCount: pendingTasks.length, lastSequence };
        }),
      )
      .pipe(
        Effect.catch((cause) =>
          isProjectionThreadNotFound(cause)
            ? Effect.succeed({ disposedCount: 0, lastSequence: 0 })
            : Effect.fail(
                new OrchestratorDispatchError({
                  commandId: sourceCommandId,
                  commandType: "thread.archive",
                  cause,
                }),
              ),
        ),
      );

  const dispatchWithoutPermissionGate = (command: OrchestrationV2ServerCommand) => {
    const dispatch = admitCreation(
      command,
      threadDispatch.withLock(
        commandThreadId(command),
        command.type === "thread.archive" && command.inactive !== undefined
          ? // A thread another machine runs, holds or may continue is never swept here.
            handoffGate.check(command.threadId).pipe(
              Effect.flatMap((refusal) =>
                refusal === null
                  ? inactiveArchiveGuard.protect(command, dispatchWithReceiptEffect(command))
                  : Effect.fail(
                      new InactiveThreadArchiveGuard.InactiveArchiveError({ cause: refusal }),
                    ),
              ),
              Effect.mapError(
                (cause) =>
                  new OrchestratorDispatchError({
                    commandId: command.commandId,
                    commandType: command.type,
                    cause,
                  }),
              ),
            )
          : dispatchWithReceiptEffect(command).pipe(
              // However the dispatch ends, a Claude form answer it handed off is settled (1493).
              Effect.onExit((exit) =>
                ClaudeForms.settleFormAnswerDispatch(command, Exit.isSuccess(exit)),
              ),
            ),
      ),
    );
    // Count the command through persistence, including admission and thread-lock waits.
    // A conditional update closes this gate and awaits every previously admitted command.
    const dispatched =
      command.type === "thread.archive"
        ? dispatch.pipe(
            Effect.flatMap((result) => {
              const archivedEvent = result.storedEvents.find(
                (stored) => stored.event.type === "thread.archived",
              );
              const archivedThread =
                archivedEvent?.event.type === "thread.archived"
                  ? archivedEvent.event.payload
                  : null;
              if (
                archivedThread === null ||
                archivedThread.lineage.relationshipToParent !== "subagent" ||
                archivedThread.lineage.parentThreadId === null
              ) {
                return Effect.succeed(result);
              }
              return disposeArchivedChildPendingDeliveries(
                archivedThread.lineage.parentThreadId,
                archivedThread.id,
                command.commandId,
              ).pipe(Effect.as(result));
            }),
            Effect.catch((error) => {
              const isAlreadyArchived =
                error._tag === "OrchestratorDispatchError" &&
                typeof error.cause === "string" &&
                error.cause.includes("is already archived");
              if (!isAlreadyArchived) {
                return Effect.fail(error);
              }
              return Effect.gen(function* () {
                const existing = yield* projectionStore
                  .getThread(command.threadId)
                  .pipe(Effect.catch(() => Effect.succeed(null)));
                if (
                  existing === null ||
                  existing.archivedAt === null ||
                  existing.lineage.relationshipToParent !== "subagent" ||
                  existing.lineage.parentThreadId === null
                ) {
                  return yield* Effect.fail(error);
                }
                const cleanup = yield* disposeArchivedChildPendingDeliveries(
                  existing.lineage.parentThreadId,
                  existing.id,
                  command.commandId,
                );
                if (cleanup.disposedCount === 0) {
                  return yield* Effect.fail(error);
                }
                return {
                  sequence: cleanup.lastSequence,
                  storedEvents: [],
                };
              });
            }),
          )
        : dispatch;
    return ServiceUpdateHold.isHeldCommand(command)
      ? updateHold.admit(command.type, dispatched).pipe(
          Effect.catchTags({
            ServiceUpdateInProgressError: (cause) =>
              Effect.fail(
                new OrchestratorDispatchError({
                  commandId: command.commandId,
                  commandType: command.type,
                  cause,
                }),
              ),
          }),
        )
      : dispatched;
  };

  // Lock before the per-thread lock. Permission fanout dispatches metadata only,
  // so it never re-enters this creation gate while holding it.
  const dispatchWithReceipt = (command: OrchestrationV2ServerCommand) => {
    const dispatch = dispatchWithoutPermissionGate(command);
    return command.type === "thread.create" ||
      command.type === "thread.fork" ||
      command.type === "delegated_task.request"
      ? projectPermissionUpdates.withPermits(1)(dispatch)
      : dispatch;
  };

  const finishDeferredResolution = (threadId: ThreadId) =>
    Effect.gen(function* () {
      const thread = yield* projectionStore.getThread(threadId);
      const intent = thread.deferredResolution;
      if (intent == null || intent.revoked === true) return;
      if (!deferredResolutionEnabled && intent.userRequested !== true) return;
      const { runs } = yield* projectionStore.getThreadRecords(threadId, ["runs"]);
      const run = runs.find((candidate) => candidate.id === intent.runId);
      if (
        run !== undefined &&
        ["preparing", "queued", "starting", "running", "waiting"].includes(run.status)
      )
        return;
      yield* dispatchWithReceiptEffect({
        type: "thread.deferred-resolution.finish",
        commandId: CommandId.make(`command:deferred-resolution:${threadId}:${intent.runId}`),
        threadId,
        runId: intent.runId,
      });
    });

  const nonPrClosureWokenKeys = new Set<string>();
  const nonPrClosureWakeInFlight = new Map<string, Promise<boolean>>();

  // Before the parent sees a terminal result, give an unavailable advisor another
  // source. Dispatch outside both locks. The ordinary limit continuation
  // rechecks Stop, the latest run, archive state and pending requests.
  const retryAdvisor = (parentId: ThreadId, run: OrchestrationV2Run) =>
    Effect.gen(function* () {
      const threadId = run.threadId;
      const child = yield* projectionStore.getThread(threadId);
      if (child.purpose !== "advisor" || child.archivedAt !== null || child.deletedAt !== null)
        return;
      const records = yield* projectionStore.getThreadRecords(threadId, ["turnItems", "runs"], {
        turnItemTypes: ["error"],
      });
      const failure = latestRootProviderFailure(run, records.turnItems);
      if (
        !failure ||
        (failure.class !== "usage_limit" && !isAdvisorGatewayFailure(failure)) ||
        latestExecutedRun(records.runs)?.id !== run.id
      )
        return;
      const parent = yield* projectionStore.getThreadRecords(parentId, ["subagents"]);
      const task = parent.subagents.find(
        (entry) => entry.childThreadId === threadId && entry.purpose === "advisor",
      );
      if (
        !task ||
        task.result !== null ||
        task.completionDelivery?.state === "disposed" ||
        parent.thread.archivedAt !== null ||
        parent.thread.deletedAt !== null
      )
        return;
      const target = yield* advisorFallback(
        parent.thread,
        run,
        records.runs,
        failure,
        records.turnItems,
      );
      if (!target || !task.prompt) return;
      const prefix =
        failure.class === "usage_limit"
          ? LIMIT_FALLBACK_MESSAGE_PREFIX
          : PROVIDER_FALLBACK_MESSAGE_PREFIX;
      const identity = prefix + threadId + ":" + run.id;
      yield* dispatchWithReceipt({
        type: "message.dispatch",
        commandId: CommandId.make(identity),
        messageId: MessageId.make(identity),
        threadId,
        manualContinuationOfRunId: run.id,
        modelSelection: target,
        text: task.prompt,
        attachments: [],
        dispatchMode: { type: "start_immediately" },
        createdBy: "user",
        creationSource: "server",
      });
      return true;
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Advisor fallback declined", { runId: run.id, cause }),
      ),
    );

  const handleTerminalRun = (stored: OrchestrationV2StoredEvent) =>
    Effect.gen(function* () {
      const threadId = stored.event.threadId;
      if (stored.event.type === "run.updated" && stored.event.payload.status === "queued") {
        // A refused start can requeue after its owner's terminal queue check.
        // Recheck through the ordinary holds, permissions and billing guards.
        yield* threadDispatch.withLock(
          threadId,
          Effect.gen(function* () {
            const { runs } = yield* projectionStore.getThreadRecords(threadId, ["runs"]);
            const latest = latestExecutedRun(runs);
            yield* startNextQueuedRun(
              threadId,
              latest?.status === "failed" ? { failedRunId: latest.id } : undefined,
            );
          }),
        );
        return;
      }
      // finalize writes the parent thread and startNextQueuedRun writes this
      // thread, so each takes its own thread's lock, sequentially and never
      // nested: dispatchDelegatedTaskRequest already writes child events
      // while holding the parent lock, so nesting the parent lock inside the
      // child lock here would invert that order, and the keyed executor's
      // semaphores are neither reentrant nor deadlock-aware.
      // Before the parent hears of the failure: a pending continuation keeps the task open.
      if (
        stored.event.type === "run.updated" &&
        stored.event.payload.status === "failed" &&
        stored.event.payload.restartContinuationOfRunId !== undefined
      ) {
        const failedRunId = stored.event.payload.id;
        yield* threadDispatch
          .withLock(threadId, retryContinuationStart(threadId, failedRunId))
          .pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Failed to schedule a restart continuation retry", {
                threadId,
                runId: failedRunId,
                cause,
              }),
            ),
          );
      }
      const parentThreadId = yield* appOwnedSubagentParentThreadId(threadId);
      if (parentThreadId !== undefined) {
        // A fast replacement can already have failed by the time dispatch
        // returns. Its own terminal event must decide whether to retry it.
        const continued =
          stored.event.type === "run.updated" &&
          stored.event.payload.status === "failed" &&
          (yield* retryAdvisor(parentThreadId, stored.event.payload));
        if (!continued)
          yield* threadDispatch.withLock(parentThreadId, finalizeAppOwnedSubagent(threadId));
      }
      if (stored.event.type === "run.updated") {
        yield* threadDispatch.withLock(
          threadId,
          finalizeDelegatedCompletionDelivery(threadId, stored.event.payload.id),
        );
      }
      yield* threadDispatch.withLock(threadId, finishDeferredResolution(threadId));
      yield* threadDispatch.withLock(
        threadId,
        (stored.event.type === "run.updated" && stored.event.payload.status === "completed"
          ? releaseUnattendedHolds(threadId, stored.event.payload.id)
          : Effect.void
        ).pipe(
          Effect.andThen(
            startNextQueuedRun(
              threadId,
              stored.event.type === "run.updated" && stored.event.payload.status === "failed"
                ? { failedRunId: stored.event.payload.id }
                : undefined,
            ),
          ),
        ),
      );
      if (
        stored.event.type === "run.updated" &&
        stored.event.payload.status === "completed" &&
        Option.isSome(incrementProgress)
      ) {
        const completedRunId = stored.event.payload.id;
        yield* Effect.gen(function* () {
          const thread = yield* projectionStore.getThread(threadId);
          const projectOption = yield* projects.get(thread.projectId);
          if (Option.isNone(projectOption)) {
            return;
          }
          const projectSettings = projectOption.value.workspaceSettings;
          const coordinatorThreadId = projectSettings?.coordinatorThreadId ?? null;
          const [{ runs }, heldQueued] = yield* Effect.all([
            projectionStore.getThreadRecords(threadId, ["runs"]),
            projectionStore.getHeldQueuedRuns(threadId),
          ]);
          if (
            !nonPrClosureThreadEligible(
              thread,
              runs,
              defersPullRequestWatchToParent(thread),
              coordinatorThreadId,
              {
                projectPaused: projectSettings?.paused === true,
                projectArchived: projectSettings?.archived === true,
                hasHeldQueuedRuns: heldQueued.length > 0,
              },
            )
          ) {
            return;
          }
          const snapshot = yield* incrementProgress.value.read({
            projectId: thread.projectId,
            threadIds: [threadId],
          });
          const increment = snapshot.threads.find((entry) => entry.threadId === threadId);
          if (
            increment === undefined ||
            !incrementReadyForClosurePass(increment) ||
            nonPrClosureWakeAlreadySent(runs, increment.incrementId)
          ) {
            return;
          }
          const wakeKey = `${thread.projectId}\u0000${increment.incrementId}`;
          while (true) {
            if (nonPrClosureWokenKeys.has(wakeKey)) {
              return;
            }
            const existing = nonPrClosureWakeInFlight.get(wakeKey);
            if (existing === undefined) break;
            const succeeded = yield* Effect.promise(() => existing);
            if (succeeded) {
              return;
            }
          }
          // Coordinate concurrent sibling completions with an in-flight promise
          // so another sibling awaits this attempt and can retry only if it fails.
          let resolveInFlight!: (succeeded: boolean) => void;
          const inFlightPromise = new Promise<boolean>((resolve) => {
            resolveInFlight = resolve;
          });
          nonPrClosureWakeInFlight.set(wakeKey, inFlightPromise);
          let wakeSucceeded = false;
          yield* Effect.gen(function* () {
            // Avoid waking a second sibling thread bound to the same increment across restarts.
            const shellSnapshot = yield* projectionStore.getShellSnapshot();
            for (const sibling of shellSnapshot.threads) {
              if (
                sibling.id === threadId ||
                sibling.projectId !== thread.projectId ||
                sibling.archivedAt !== null
              ) {
                continue;
              }
              const siblingRuns = yield* projectionStore
                .getThreadRecords(sibling.id, ["runs"])
                .pipe(Effect.map((rec) => rec.runs));
              if (nonPrClosureWakeAlreadySent(siblingRuns, increment.incrementId)) {
                nonPrClosureWokenKeys.add(wakeKey);
                wakeSucceeded = true;
                return;
              }
            }
            yield* dispatchWithReceiptEffect({
              type: "message.dispatch",
              commandId: CommandId.make(
                `server:increment-closure:${threadId}:${increment.incrementId}:${completedRunId}`,
              ),
              threadId,
              messageId: MessageId.make(
                `${nonPrClosureMessagePrefixFor(increment.incrementId)}${completedRunId}`,
              ),
              text: nonPrClosureWakePrompt(increment.incrementId),
              notification: {
                source: { kind: "monitor" },
                replySources: [],
                outcome: "completed",
                summary: `${increment.incrementId}: all tasks done — finish increment closure`,
              },
              attachments: [],
              dispatchMode: { type: "queue_after_active" },
              createdBy: "agent",
              creationSource: "server",
            });
            nonPrClosureWokenKeys.add(wakeKey);
            wakeSucceeded = true;
          }).pipe(
            Effect.catchCause((cause) =>
              Effect.logDebug("Non-PR increment closure wake dispatch failed", {
                threadId,
                runId: completedRunId,
                cause,
              }),
            ),
            Effect.ensuring(
              Effect.sync(() => {
                if (nonPrClosureWakeInFlight.get(wakeKey) === inFlightPromise) {
                  nonPrClosureWakeInFlight.delete(wakeKey);
                }
                resolveInFlight(wakeSucceeded);
              }),
            ),
          );
        }).pipe(
          Effect.catchCause((cause) =>
            Effect.logDebug("Non-PR increment closure wake skipped", {
              threadId,
              runId: completedRunId,
              cause,
            }),
          ),
        );
      }
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Failed to react to terminal V2 run", {
          threadId: stored.event.threadId,
          sequence: stored.sequence,
          cause,
        }),
      ),
    );

  // Historical terminal events are already represented by the projections
  // below. Replaying the full event table on every server start delays live
  // queue promotion in proportion to the lifetime size of the database.
  const terminalEventsAfterSequence = yield* eventSink.latestSequence().pipe(Effect.orDie);
  // Queue promotion can wait on a provider or a thread lock. Subscribe to run
  // updates before buffering so that wait never retains unrelated tool bodies.
  yield* eventSink
    .stream({ afterSequence: terminalEventsAfterSequence, eventType: "run.updated" })
    .pipe(
      Stream.filter(
        (stored) =>
          stored.event.type === "run.updated" &&
          !String(stored.commandId).startsWith("command:runtime-reconcile:") &&
          (stored.event.payload.status === "queued" ||
            stored.event.payload.status === "completed" ||
            stored.event.payload.status === "interrupted" ||
            stored.event.payload.status === "failed" ||
            stored.event.payload.status === "cancelled" ||
            stored.event.payload.status === "rolled_back"),
      ),
      runTerminalRunReactor(handleTerminalRun),
      Effect.forkDetach,
    );

  // An advisor consult whose advice reached its caller in a wake-up leaves
  // the project's thread lists: its child is archived once that delivery
  // settles. This runs apart from the wake-up, so a failed archive never
  // holds it back. A restart in between leaves the child for the caller's
  // next consult, which archives settled consults (AdvisorConsult.ts).
  const advisorChildArchived = (childThreadId: ThreadId) =>
    projectionStore
      .getThreadShell(childThreadId)
      .pipe(
        Effect.map(
          (shell) => shell === null || shell.archivedAt !== null || shell.deletedAt !== null,
        ),
      );
  const archiveSettledAdvisorChild = (stored: OrchestrationV2StoredEvent) =>
    Effect.gen(function* () {
      if (stored.event.type !== "subagent.updated") return;
      const task = stored.event.payload;
      const childThreadId = task.childThreadId;
      const state = task.completionDelivery?.state;
      if (
        task.purpose !== "advisor" ||
        childThreadId === null ||
        (state !== "acknowledged" && state !== "delivered") ||
        (yield* advisorChildArchived(childThreadId))
      ) {
        return;
      }
      yield* dispatchWithReceipt({
        type: "thread.archive",
        commandId: CommandId.make(
          `command:advisor-settled-archive:${childThreadId}:${stored.sequence}`,
        ),
        threadId: childThreadId,
      }).pipe(
        // The advisor call that returned the advice inline archives it too.
        Effect.catchCause((cause) =>
          advisorChildArchived(childThreadId).pipe(
            Effect.orElseSucceed(() => false),
            Effect.flatMap((archived) =>
              archived
                ? Effect.void
                : Effect.logWarning("orchestration-v2.advisor.settled-archive-failed", {
                    threadId: childThreadId,
                    cause,
                  }),
            ),
          ),
        ),
      );
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("orchestration-v2.advisor.settled-archive-failed", {
          sequence: stored.sequence,
          cause,
        }),
      ),
    );
  yield* eventSink
    .stream({ afterSequence: terminalEventsAfterSequence, eventType: "subagent.updated" })
    .pipe(
      Stream.filter(
        (stored) =>
          stored.event.type === "subagent.updated" && stored.event.payload.purpose === "advisor",
      ),
      // Each archive runs on its own, so one slow child never holds the next.
      Stream.runForEach((stored) =>
        archiveSettledAdvisorChild(stored).pipe(Effect.forkDetach, Effect.asVoid),
      ),
      Effect.catchCause((cause) =>
        Effect.logWarning("orchestration-v2.advisor.settled-archive-stream-failed", { cause }),
      ),
      Effect.forkDetach,
    );

  // Settles child results and completion deliveries whose runs ended without
  // the listener above: before this boot, or in runtime reconciliation, which
  // it skips. Startup runs this after reconciliation and before the effect
  // worker. Queue recovery instead holds unstarted runs until an explicit
  // queue.resume command arrives.
  const recoverDelegatedTasks = Effect.gen(function* () {
    yield* projectionStore.getRecoveryThreadIds("deferred-resolutions").pipe(
      Effect.flatMap((threadIds) =>
        Effect.forEach(
          threadIds,
          (threadId) =>
            threadDispatch.withLock(threadId, finishDeferredResolution(threadId)).pipe(
              Effect.catchCause((cause) =>
                Effect.logWarning("Failed to recover deferred thread resolution", {
                  threadId,
                  cause,
                }),
              ),
            ),
          { concurrency: 8, discard: true },
        ),
      ),
      Effect.catchCause((cause) =>
        Effect.logWarning("Failed to inspect deferred thread resolutions during recovery", {
          cause,
        }),
      ),
    );
    yield* projectionStore.getRecoveryThreadIds("subagent-results").pipe(
      Effect.flatMap((threadIds) =>
        Effect.forEach(
          threadIds,
          (threadId) =>
            Effect.gen(function* () {
              const thread = yield* projectionStore.getThreadShell(threadId);
              const parentThreadId = thread?.lineage.parentThreadId;
              if (parentThreadId === undefined || parentThreadId === null) return;
              yield* threadDispatch.withLock(parentThreadId, finalizeAppOwnedSubagent(threadId));
            }).pipe(
              Effect.catchCause((cause) =>
                Effect.logWarning("Failed to recover terminal app-owned subagent", {
                  childThreadId: threadId,
                  cause,
                }),
              ),
            ),
          { concurrency: 8, discard: true },
        ),
      ),
      Effect.catchCause((cause) =>
        Effect.logWarning("Failed to inspect app-owned subagents during recovery", {
          cause,
        }),
      ),
    );
    yield* projectionStore.getRecoveryThreadIds("delegated-completions").pipe(
      Effect.flatMap((threadIds) =>
        Effect.forEach(
          threadIds,
          (threadId) =>
            threadDispatch
              .withLock(
                threadId,
                Effect.gen(function* () {
                  const projection = yield* projectionStore.getThreadRecords(threadId, ["runs"]);
                  // Only a parent's current reservation can settle. Revisiting old attempts
                  // reloads the entire cohort once per historical delivery on every startup.
                  // The finalizer still verifies message ownership and generation under this lock.
                  const outstanding = new Set<MessageId>();
                  for (const run of projection.runs) {
                    const delivery = run.delegatedCompletion?.delivery;
                    if (delivery) outstanding.add(delivery.messageId);
                  }
                  const terminalDeliveryRunIds = projection.runs
                    .filter(
                      (run) =>
                        outstanding.has(run.userMessageId) &&
                        delegatedTaskTerminalStatus(run.status) !== null,
                    )
                    .map((run) => run.id);
                  for (const runId of terminalDeliveryRunIds) {
                    yield* finalizeDelegatedCompletionDelivery(threadId, runId);
                  }
                  const refreshed =
                    terminalDeliveryRunIds.length === 0
                      ? projection
                      : yield* projectionStore.getThreadRecords(threadId, ["runs"]);
                  for (const run of refreshed.runs) {
                    if (
                      run.delegatedCompletion?.delivery !== null &&
                      run.delegatedCompletion !== undefined
                    ) {
                      yield* offerDelegatedCompletionDelivery(threadId, run.id);
                    }
                  }
                }),
              )
              .pipe(
                Effect.catchCause((cause) =>
                  Effect.logWarning("Failed to recover delegated completion delivery", {
                    threadId,
                    cause,
                  }),
                ),
              ),
          { concurrency: 8, discard: true },
        ),
      ),
      Effect.catchCause((cause) =>
        Effect.logWarning("Failed to inspect delegated completion delivery during recovery", {
          cause,
        }),
      ),
    );
  });

  const delegatedTaskResultPending = (childThreadId: ThreadId) =>
    Effect.gen(function* () {
      const child = yield* projectionStore.getThreadRecords(
        childThreadId,
        ["runs", "messages", "subagents", "providerThreads", "providerTurns", "attempts"],
        { messageRoles: ["user"] },
      );
      const progress = delegatedTaskProgress(child);
      // A caller's older read saw a result; newer work since then means it is not final.
      if (progress.state !== "result_available") return true;
      if (progress.resultRun === undefined) return false;
      if (yield* childAwaitsRestartContinuation(child.runs, progress.resultRun)) return true;
      // A move into its worktree holds the result for the continuation too.
      return (yield* movedChildHoldMs(childThreadId, child.runs, progress.resultRun)) !== undefined;
    }).pipe(
      Effect.mapError(
        (cause) => new OrchestratorProjectionError({ threadId: childThreadId, cause }),
      ),
    );

  const recoverDelegatedTask = (threadId: ThreadId, sourceRunId: RunId) =>
    Effect.gen(function* () {
      const parentThreadId = yield* appOwnedSubagentParentThreadId(threadId);
      if (parentThreadId === undefined) return;
      yield* threadDispatch.withLock(
        parentThreadId,
        finalizeAppOwnedSubagent(threadId, { settledContinuationOf: sourceRunId }),
      );
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Failed to recover delegated task after restart", {
          childThreadId: threadId,
          cause,
        }),
      ),
    );

  return OrchestratorV2.of({
    resumeQueuedRuns,
    recoverDelegatedTasks,
    recoverDelegatedTask,
    delegatedTaskResultPending,
    dispatch: dispatchWithReceipt,
    withProjectPermissionUpdate: projectPermissionUpdates.withPermits(1),
    getTimelinePage: (threadId, options) =>
      projectionStore
        .getTimelinePage(threadId, options)
        .pipe(Effect.mapError((cause) => new OrchestratorProjectionError({ threadId, cause }))),
    getMessageCount: (threadId) =>
      projectionStore
        .getMessageCount(threadId)
        .pipe(Effect.mapError((cause) => new OrchestratorProjectionError({ threadId, cause }))),
    getTurnItem: (input) =>
      projectionStore
        .getTurnItem(input)
        .pipe(
          Effect.mapError(
            (cause) => new OrchestratorProjectionError({ threadId: input.threadId, cause }),
          ),
        ),
    getThreadRecords: (threadId, fields, filter) =>
      projectionStore
        .getThreadRecords(threadId, fields, filter)
        .pipe(Effect.mapError((cause) => new OrchestratorProjectionError({ threadId, cause }))),
    getThreadProjection: (threadId) =>
      projectionStore
        .getThreadProjection(threadId)
        .pipe(Effect.mapError((cause) => new OrchestratorProjectionError({ threadId, cause }))),
    getCheckpointContext: (threadId) =>
      projectionStore
        .getCheckpointContext(threadId)
        .pipe(Effect.mapError((cause) => new OrchestratorProjectionError({ threadId, cause }))),
    getThreadSnapshot: (threadId) =>
      projectionStore
        .getThreadSnapshot(threadId)
        .pipe(Effect.mapError((cause) => new OrchestratorProjectionError({ threadId, cause }))),
    getThreadSnapshotWindow: (threadId, options) =>
      projectionStore
        .getThreadSnapshotWindow(threadId, options)
        .pipe(Effect.mapError((cause) => new OrchestratorProjectionError({ threadId, cause }))),
    getShellSnapshot: (options) =>
      projectionStore.getShellSnapshot(options).pipe(
        Effect.mapError(
          (cause) =>
            new OrchestratorProjectionError({
              threadId: ThreadId.make("thread:shell"),
              cause,
            }),
        ),
      ),
    countActiveOrRunnableThreads: () =>
      projectionStore.countActiveOrRunnableThreads().pipe(
        Effect.mapError(
          (cause) =>
            new OrchestratorProjectionError({
              threadId: ThreadId.make("thread:shell"),
              cause,
            }),
        ),
      ),
    getThreadShell: (threadId) =>
      projectionStore
        .getThreadShell(threadId)
        .pipe(Effect.mapError((cause) => new OrchestratorProjectionError({ threadId, cause }))),
    getThreadEventSequence: (threadId) =>
      eventSink
        .latestSequence({ threadId })
        .pipe(Effect.mapError((cause) => new OrchestratorProjectionError({ threadId, cause }))),
    streamStoredEvents: eventSink.stream().pipe(
      Stream.mapError(
        (cause) =>
          new OrchestratorDomainEventStreamError({
            cause,
          }),
      ),
    ),
    streamStoredEventsFrom: (input) =>
      eventSink.stream({ ...input, bounded: true }).pipe(
        Stream.mapError(
          (cause) =>
            new OrchestratorDomainEventStreamError({
              cause,
            }),
        ),
      ),
    // Live tail only. eventSink.stream() with no cursor replays the whole
    // store from genesis first; domain-event subscribers (the awareness relay)
    // react to new activity, and startup replay made them grind through the
    // entire event history doing per-event work after every boot.
    streamDomainEvents: Stream.unwrap(
      eventSink
        .latestSequence()
        .pipe(Effect.map((latest) => eventSink.stream({ afterSequence: latest }))),
    ).pipe(
      Stream.map((stored) => stored.event),
      Stream.mapError(
        (cause) =>
          new OrchestratorDomainEventStreamError({
            cause,
          }),
      ),
    ),
  });
});

export const layer: Layer.Layer<
  OrchestratorV2,
  never,
  | CheckpointServiceV2
  | FileSystem.FileSystem
  | Path.Path
  | CommandPolicyV2
  | CommandReceiptStoreV2
  | ContextHandoffServiceV2
  | EffectOutbox.EffectOutboxV2
  | EventSinkV2
  | IdAllocatorV2
  | ProjectStore.ProjectStoreV2
  | ProviderAdapterRegistryV2
  | ProviderSessionManagerV2
  | ProviderSwitchServiceV2
  | ProjectionStoreV2
  | RuntimePolicyV2
  | ServerSettingsService
  | ThreadForkServiceV2
> = Layer.effect(OrchestratorV2, makeOrchestrator()).pipe(
  Layer.provide(ThreadCommandExecutor.layer),
  Layer.provide(ProjectAdmission.layer),
);

const layerUnavailable: Layer.Layer<OrchestratorV2> = Layer.succeed(
  OrchestratorV2,
  OrchestratorV2.of({
    resumeQueuedRuns: Effect.fail(
      new OrchestratorDispatchError({
        commandId: CommandId.make("command:system:resume-queued-runs"),
        commandType: "message.dispatch",
        cause: "Orchestration V2 live runtime is not configured.",
      }),
    ),
    recoverDelegatedTasks: Effect.void,
    recoverDelegatedTask: () => Effect.void,
    delegatedTaskResultPending: () => Effect.succeed(false),
    dispatch: (command) =>
      Effect.fail(
        new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: "Orchestration V2 live runtime is not configured.",
        }),
      ),
    getTimelinePage: (threadId) => Effect.fail(new OrchestratorProjectionError({ threadId })),
    getMessageCount: (threadId) => Effect.fail(new OrchestratorProjectionError({ threadId })),
    getTurnItem: ({ threadId }) => Effect.fail(new OrchestratorProjectionError({ threadId })),
    getThreadRecords: (threadId) => Effect.fail(new OrchestratorProjectionError({ threadId })),
    getThreadProjection: (threadId) =>
      Effect.fail(
        new OrchestratorProjectionError({
          threadId,
          cause: "Orchestration V2 live runtime is not configured.",
        }),
      ),
    getCheckpointContext: (threadId) =>
      Effect.fail(
        new OrchestratorProjectionError({
          threadId,
          cause: "Orchestration V2 live runtime is not configured.",
        }),
      ),
    getThreadSnapshot: (threadId) =>
      Effect.fail(
        new OrchestratorProjectionError({
          threadId,
          cause: "Orchestration V2 live runtime is not configured.",
        }),
      ),
    getThreadSnapshotWindow: (threadId) =>
      Effect.fail(
        new OrchestratorProjectionError({
          threadId,
          cause: "Orchestration V2 live runtime is not configured.",
        }),
      ),
    withProjectPermissionUpdate: (effect) => effect,
    getShellSnapshot: () =>
      Effect.fail(
        new OrchestratorProjectionError({
          threadId: ThreadId.make("thread:shell"),
          cause: "Orchestration V2 live runtime is not configured.",
        }),
      ),
    getThreadShell: (threadId) =>
      Effect.fail(
        new OrchestratorProjectionError({
          threadId,
          cause: "Orchestration V2 live runtime is not configured.",
        }),
      ),
    getThreadEventSequence: (threadId) =>
      Effect.fail(
        new OrchestratorProjectionError({
          threadId,
          cause: "Orchestration V2 live runtime is not configured.",
        }),
      ),
    streamStoredEvents: Stream.fail(
      new OrchestratorDomainEventStreamError({
        cause: "Orchestration V2 live runtime is not configured.",
      }),
    ),
    streamStoredEventsFrom: () =>
      Stream.fail(
        new OrchestratorDomainEventStreamError({
          cause: "Orchestration V2 live runtime is not configured.",
        }),
      ),
    streamDomainEvents: Stream.fail(
      new OrchestratorDomainEventStreamError({
        cause: "Orchestration V2 live runtime is not configured.",
      }),
    ),
  } satisfies OrchestratorV2Shape),
);
