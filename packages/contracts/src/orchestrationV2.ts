import { TeamRulesCarried } from "./teamRules.ts";
import {
  LifecycleReceipt,
  LifecycleReceiptReport,
  ThreadLifecycleSummary,
} from "./threadLifecycleEvidence.ts";
import { ThreadRuntimeModeSetCommand } from "./threadRuntimeModeCommand.ts";
import { ManualCodexCreditIntent } from "./manualCodexCredits.ts";
import {
  StartAdversarialReviewInput,
  StartAdversarialReviewResult,
  ThreadReviewMode,
} from "./adversarialReview.ts";
import { AdvisorTaskPurpose, ThreadAdvisorMode } from "./advisor.ts";
import { SkillUseStamp } from "./skillUse.ts";
export {
  ManualCodexCreditIntent,
  manualCreditBindingMatches,
  manualCreditDispatchAllowed,
  MANUAL_CREDIT_OBSERVATION_MAX_AGE_MS,
} from "./manualCodexCredits.ts";
import {
  OrchestrationV2LimitAvailability,
  OrchestrationV2LimitRecovery,
  OrchestrationV2LimitRecoveryUpdate,
} from "./orchestrationV2LimitRecovery.ts";
export {
  OrchestrationV2LimitAvailability,
  OrchestrationV2LimitRecovery,
  OrchestrationV2LimitRecoveryUpdate,
} from "./orchestrationV2LimitRecovery.ts";
import { OrchestrationMessageContext } from "./composerContext.ts";
import { CoordinatorPeerMessage } from "./coordinatorMessage.ts";
export * from "./coordinatorMessage.ts";
import {
  AccessRequestScope,
  AccessRequestSubject,
  AccessRequestSubjectKind,
} from "./accessRequest.ts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SchemaAST from "effect/SchemaAST";
import * as SchemaGetter from "effect/SchemaGetter";
import * as SchemaTransformation from "effect/SchemaTransformation";

import {
  CheckpointId,
  CheckpointRef,
  CheckpointScopeId,
  CommandId,
  ContextHandoffId,
  ContextTransferId,
  EnvironmentId,
  EventId,
  IsoDateTime,
  MessageId,
  NodeId,
  ForwardCompatibleUnion,
  ForwardCompatibleUnionArray,
  hasUnknownUnionTag,
  isUnknownUnionMember,
  NonNegativeInt,
  PlanId,
  PositiveInt,
  ProjectId,
  ProviderSessionId,
  ProviderThreadId,
  ProviderTurnId,
  RawEventId,
  RunAttemptId,
  RunId,
  RuntimeRequestId,
  ScheduledTaskId,
  ThreadId,
  TrimmedNonEmptyString,
  TurnItemId,
} from "./baseSchemas.ts";
import { CardAnswerProvenance } from "./cardAnswerProvenance.ts";
import {
  OrchestrationV2FullAccessRaise,
  OrchestrationV2FullAccessRaiseJson,
} from "./fullAccessRaise.ts";
import { ChatAttachment } from "./chatAttachment.ts";
import { SpokenMessageOrigin } from "./voice.ts";
import { OrchestrationV2McpElicitation } from "./mcpElicitation.ts";
import {
  OrchestrationGetFullThreadDiffInput,
  OrchestrationGetFullThreadDiffResult,
  OrchestrationGetTurnDiffInput,
  OrchestrationGetTurnDiffResult,
} from "./checkpointDiff.ts";
import { ModelSelection } from "./modelSelection.ts";
import { TaskRoutingDecision } from "./taskRouting.ts";
import {
  ThreadLinkedPullRequest,
  ThreadPullRequestLink,
  ThreadPullRequestKey,
  ThreadPullRequestLinkSource,
  ThreadPullRequestSnapshot,
  ThreadPullRequestStack,
  ThreadPullRequestWatch,
} from "./threadPullRequest.ts";
import {
  ProviderApprovalDecision,
  ProviderApprovalOption,
  ProviderInteractionMode,
  ProviderRequestKind,
  ProviderUserInputAnswers,
  UserInputAttachments,
  UserInputAttachmentAnswerPayload,
  RuntimeMode,
} from "./providerPolicy.ts";
import { ProviderDriverKind, ProviderInstanceId } from "./providerInstance.ts";
import { OrchestrationProjectShell } from "./orchestrationProject.ts";
import { ThreadExecutionRecord, ThreadExecutionSummaryFields } from "./threadExecution.ts";
import {
  TurnTokenUsage,
  ToolActivitySurface,
  ToolActivityIcon,
  ToolActivitySource,
} from "./providerRuntime.ts";
import { ThreadTokenUsageSnapshot } from "./providerRuntime.ts";

export const OrchestrationV2Actor = Schema.Literals(["user", "agent", "system"]);
export type OrchestrationV2Actor = typeof OrchestrationV2Actor.Type;

export const OrchestrationV2CreationSource = Schema.Literals([
  "web",
  "mobile",
  "mcp",
  "provider",
  "server",
]);
export type OrchestrationV2CreationSource = typeof OrchestrationV2CreationSource.Type;

// Keep this closed set compatible with older clients decoding the whole
// machine shell. An older reader ignores the separate continuation field.
export const OrchestrationV2ThreadHistoryOrigin = Schema.Literals(["native", "v1_import"]);
export type OrchestrationV2ThreadHistoryOrigin = typeof OrchestrationV2ThreadHistoryOrigin.Type;

/** These threads begin with local transcript items created before any provider run. */
export function hasRunlessHistory(
  thread: Pick<OrchestrationV2AppThread, "historyOrigin" | "continuationOrigin">,
): boolean {
  return (
    thread.historyOrigin === "v1_import" || thread.continuationOrigin === "personal_continuation"
  );
}

const OrchestrationV2CreationFields = {
  createdBy: OrchestrationV2Actor,
  creationSource: OrchestrationV2CreationSource,
} as const;

export const OrchestrationV2NativeRefStrength = Schema.Literals(["strong", "weak", "none"]);
export type OrchestrationV2NativeRefStrength = typeof OrchestrationV2NativeRefStrength.Type;

export const OrchestrationV2ProviderRef = Schema.Struct({
  driver: ProviderDriverKind,
  nativeId: Schema.NullOr(TrimmedNonEmptyString),
  strength: OrchestrationV2NativeRefStrength,
  fingerprint: Schema.optional(TrimmedNonEmptyString),
  ordinal: Schema.optional(NonNegativeInt),
});
export type OrchestrationV2ProviderRef = typeof OrchestrationV2ProviderRef.Type;

export const OrchestrationV2AppThreadLineage = Schema.Struct({
  parentThreadId: Schema.NullOr(ThreadId),
  relationshipToParent: Schema.NullOr(Schema.Literals(["fork", "subagent"])),
  rootThreadId: ThreadId,
});
export type OrchestrationV2AppThreadLineage = typeof OrchestrationV2AppThreadLineage.Type;

export const OrchestrationV2ContextTransferType = Schema.Literals([
  "fork",
  "provider_handoff",
  "merge_back",
  "subagent_spawn",
  "subagent_result",
]);
export type OrchestrationV2ContextTransferType = typeof OrchestrationV2ContextTransferType.Type;

export const OrchestrationV2ContextSourcePoint = Schema.Struct({
  threadId: ThreadId,
  runId: Schema.optional(RunId),
  checkpointId: Schema.optional(CheckpointId),
  turnItemId: Schema.optional(TurnItemId),
  providerThreadRef: Schema.optional(OrchestrationV2ProviderRef),
  providerTurnRef: Schema.optional(OrchestrationV2ProviderRef),
});
export type OrchestrationV2ContextSourcePoint = typeof OrchestrationV2ContextSourcePoint.Type;

export const OrchestrationV2ThreadForkSourcePoint = Schema.Union([
  Schema.Struct({ type: Schema.Literal("latest_stable") }),
  Schema.Struct({ type: Schema.Literal("run"), runId: RunId }),
  Schema.Struct({ type: Schema.Literal("checkpoint"), checkpointId: CheckpointId }),
]);
export type OrchestrationV2ThreadForkSourcePoint = typeof OrchestrationV2ThreadForkSourcePoint.Type;

export const OrchestrationV2ContextTransferResolution = Schema.Union([
  Schema.Struct({
    strategy: Schema.Literal("native_fork"),
    providerThreadRef: OrchestrationV2ProviderRef,
  }),
  Schema.Struct({
    strategy: Schema.Literal("portable_context"),
    contextHandoffId: ContextHandoffId,
  }),
  Schema.Struct({
    strategy: Schema.Literal("delta_context"),
    contextHandoffId: ContextHandoffId,
  }),
  Schema.Struct({
    strategy: Schema.Literal("fork_delta_context"),
    contextHandoffId: ContextHandoffId,
  }),
  Schema.Struct({
    strategy: Schema.Literal("checkpoint_context"),
    contextHandoffId: ContextHandoffId,
  }),
]);
export type OrchestrationV2ContextTransferResolution =
  typeof OrchestrationV2ContextTransferResolution.Type;

export const OrchestrationV2ContextTransfer = Schema.Struct({
  id: ContextTransferId,
  type: OrchestrationV2ContextTransferType,
  sourceThreadId: ThreadId,
  targetThreadId: ThreadId,
  sourcePoint: OrchestrationV2ContextSourcePoint,
  basePoint: Schema.NullOr(OrchestrationV2ContextSourcePoint),
  sourceProviderInstanceId: Schema.NullOr(ProviderInstanceId),
  targetProviderInstanceId: Schema.NullOr(ProviderInstanceId),
  targetRunId: Schema.NullOr(RunId),
  /** Native child receipt revision and the exact prompt attempt that carried it. */
  sourceRevision: Schema.optional(Schema.String),
  targetRunAttemptId: Schema.optional(RunAttemptId),
  status: Schema.Literals([
    "pending",
    "resolved_native",
    "resolved_portable",
    "failed",
    "consumed",
    "superseded",
  ]),
  resolution: Schema.NullOr(OrchestrationV2ContextTransferResolution),
  createdBy: OrchestrationV2Actor,
  error: Schema.NullOr(Schema.String),
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
  consumedAt: Schema.NullOr(Schema.DateTimeUtc),
});
export type OrchestrationV2ContextTransfer = typeof OrchestrationV2ContextTransfer.Type;

export const OrchestrationV2SessionCapabilities = Schema.Struct({
  supportsMultipleProviderThreadsPerSession: Schema.Boolean,
  supportsModelSwitchInSession: Schema.Boolean,
  supportsProviderSwitchingViaHandoff: Schema.Boolean,
  supportsRuntimeModeSwitchInSession: Schema.Boolean,
  pendingRequestsSurviveRestart: Schema.Boolean,
});
export type OrchestrationV2SessionCapabilities = typeof OrchestrationV2SessionCapabilities.Type;

export const OrchestrationV2ThreadCapabilities = Schema.Struct({
  canCreateEmptyThread: Schema.Boolean,
  canReadThreadSnapshot: Schema.Boolean,
  canRollbackThread: Schema.Boolean,
  canForkThread: Schema.Boolean,
  canForkFromTurn: Schema.Boolean,
  canForkFromSubagentThread: Schema.Boolean,
  exposesNativeThreadId: Schema.Boolean,
});
export type OrchestrationV2ThreadCapabilities = typeof OrchestrationV2ThreadCapabilities.Type;

export const OrchestrationV2TurnCapabilities = Schema.Struct({
  exposesNativeTurnId: Schema.Boolean,
  emitsTurnStarted: Schema.Boolean,
  emitsTurnCompleted: Schema.Boolean,
  supportsInterrupt: Schema.Boolean,
  supportsActiveSteering: Schema.Boolean,
  // Some native steering mechanisms cancel pending tools before consuming the message.
  activeSteeringInterruptsTools: Schema.optional(Schema.Boolean),
  supportsSteeringByInterruptRestart: Schema.Boolean,
  supportsQueuedMessages: Schema.Boolean,
  terminalStatusQuality: Schema.Literals(["strong", "weak", "none"]),
});
export type OrchestrationV2TurnCapabilities = typeof OrchestrationV2TurnCapabilities.Type;

export const OrchestrationV2StreamingCapabilities = Schema.Struct({
  streamsAssistantText: Schema.Boolean,
  streamsReasoning: Schema.Boolean,
  streamsToolOutput: Schema.Boolean,
  streamsPlanText: Schema.Boolean,
  emitsMessageCompleted: Schema.Boolean,
});
export type OrchestrationV2StreamingCapabilities = typeof OrchestrationV2StreamingCapabilities.Type;

export const OrchestrationV2ToolCapabilities = Schema.Struct({
  exposesToolItemIds: Schema.Boolean,
  emitsToolStarted: Schema.Boolean,
  emitsToolCompleted: Schema.Boolean,
  emitsToolOutput: Schema.Boolean,
  supportsMcpTools: Schema.Boolean,
  supportsDynamicToolCallbacks: Schema.Boolean,
});
export type OrchestrationV2ToolCapabilities = typeof OrchestrationV2ToolCapabilities.Type;

export const OrchestrationV2ApprovalCapabilities = Schema.Struct({
  supportsCommandApproval: Schema.Boolean,
  supportsFileReadApproval: Schema.Boolean,
  supportsFileChangeApproval: Schema.Boolean,
  supportsApplyPatchApproval: Schema.Boolean,
  approvalsHaveNativeRequestIds: Schema.Boolean,
  approvalCallbacksAreLiveOnly: Schema.Boolean,
  approvalsCanOriginateFromSubagents: Schema.Boolean,
});
export type OrchestrationV2ApprovalCapabilities = typeof OrchestrationV2ApprovalCapabilities.Type;

export const OrchestrationV2PlanningCapabilities = Schema.Struct({
  emitsPlanUpdated: Schema.Boolean,
  emitsTodoList: Schema.Boolean,
  emitsProposedPlan: Schema.Boolean,
  supportsStructuredQuestions: Schema.Boolean,
  planDeltasHaveItemIds: Schema.Boolean,
});
export type OrchestrationV2PlanningCapabilities = typeof OrchestrationV2PlanningCapabilities.Type;

export const OrchestrationV2SubagentCapabilities = Schema.Struct({
  supportsSubagents: Schema.Boolean,
  exposesSubagentThreadIds: Schema.Boolean,
  emitsSubagentLifecycle: Schema.Boolean,
  canWaitForSubagents: Schema.Boolean,
  canCloseSubagents: Schema.Boolean,
  canForkSubagentThread: Schema.Boolean,
});
export type OrchestrationV2SubagentCapabilities = typeof OrchestrationV2SubagentCapabilities.Type;

export const OrchestrationV2ContextCapabilities = Schema.Struct({
  acceptsSystemContext: Schema.Boolean,
  acceptsDeveloperContext: Schema.Boolean,
  acceptsSyntheticUserContext: Schema.Boolean,
  canGenerateSummaries: Schema.Boolean,
  canConsumeHandoffSummaries: Schema.Boolean,
  supportsDeltaHandoff: Schema.Boolean,
  supportsFullThreadHandoff: Schema.Boolean,
  maxRecommendedHandoffChars: Schema.NullOr(PositiveInt),
});
export type OrchestrationV2ContextCapabilities = typeof OrchestrationV2ContextCapabilities.Type;

export const OrchestrationV2CheckpointCapabilities = Schema.Struct({
  appCanCheckpointFilesystem: Schema.Boolean,
  supportsNestedCheckpointScopes: Schema.Boolean,
  providerCanRollbackConversation: Schema.Boolean,
  providerRollbackReturnsSnapshot: Schema.Boolean,
  providerCanReadConversationSnapshot: Schema.Boolean,
});
export type OrchestrationV2CheckpointCapabilities =
  typeof OrchestrationV2CheckpointCapabilities.Type;

export const OrchestrationV2RuntimePolicyCapabilities = Schema.Struct({
  /**
   * Where Studio runtime modes are actually enforced. "native" providers receive
   * the approval and sandbox policy each turn and confine their own execution.
   * "client-boundary" providers only have policy applied where Studio mediates the
   * work (permission requests and client fs/terminal handlers); provider-owned
   * execution is not confined, so sandbox guarantees are reduced.
   */
  enforcement: Schema.Literals(["native", "client-boundary"]),
});
export type OrchestrationV2RuntimePolicyCapabilities =
  typeof OrchestrationV2RuntimePolicyCapabilities.Type;

export const OrchestrationV2IdentityCapabilities = Schema.Struct({
  nativeThreadIds: OrchestrationV2NativeRefStrength,
  nativeTurnIds: OrchestrationV2NativeRefStrength,
  nativeItemIds: OrchestrationV2NativeRefStrength,
  nativeRequestIds: OrchestrationV2NativeRefStrength,
});
export type OrchestrationV2IdentityCapabilities = typeof OrchestrationV2IdentityCapabilities.Type;

export const OrchestrationV2ProviderCapabilities = Schema.Struct({
  sessions: OrchestrationV2SessionCapabilities,
  threads: OrchestrationV2ThreadCapabilities,
  turns: OrchestrationV2TurnCapabilities,
  streaming: OrchestrationV2StreamingCapabilities,
  tools: OrchestrationV2ToolCapabilities,
  approvals: OrchestrationV2ApprovalCapabilities,
  planning: OrchestrationV2PlanningCapabilities,
  subagents: OrchestrationV2SubagentCapabilities,
  context: OrchestrationV2ContextCapabilities,
  checkpointing: OrchestrationV2CheckpointCapabilities,
  identity: OrchestrationV2IdentityCapabilities,
  // Events persisted before this field existed decode to the weaker
  // client-boundary guarantee so replay never overclaims enforcement.
  runtimePolicy: OrchestrationV2RuntimePolicyCapabilities.pipe(
    Schema.withDecodingDefault(Effect.succeed({ enforcement: "client-boundary" as const })),
  ),
});
export type OrchestrationV2ProviderCapabilities = typeof OrchestrationV2ProviderCapabilities.Type;

/** A resolved thread's closing note: one short line. */
export const OrchestrationV2ThreadSettledNote = TrimmedNonEmptyString.check(
  Schema.isMaxLength(500),
);

/**
 * One end of a move between projects. A move never carries a conversation:
 * the source thread is stopped and archived, and a fresh thread starts in the
 * target project, so each side only points at the other.
 */
export const OrchestrationV2ThreadProjectMoveLink = Schema.Struct({
  threadId: ThreadId,
  projectId: ProjectId,
  title: TrimmedNonEmptyString,
  movedAt: IsoDateTime,
  /**
   * "handoff": the thread continued on another machine or model (handoff mode).
   * The source stays readable and unarchived; it refuses new work and links on.
   * Omitted for a project move.
   */
  kind: Schema.optional(Schema.Literals(["project", "handoff"])),
  /** The machine that continued it; omitted when it is this one. */
  environmentId: Schema.optional(EnvironmentId),
  machineLabel: Schema.optional(TrimmedNonEmptyString),
  /**
   * Why it moved, shown on the thread: "Hit 95% of Claude on M4 · continued
   * on Minis with Claude Opus 5.5". Omitted when nothing explains it.
   */
  note: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(300))),
});
export type OrchestrationV2ThreadProjectMoveLink = typeof OrchestrationV2ThreadProjectMoveLink.Type;

/**
 * Where the usage pre-switch (`limit-preswitch:`) moved an idle thread from,
 * so the way back finds it after a restart: the model it ran before, the
 * pre-switch command, and when the usage window it moved in resets, when the
 * provider said. A pick by a person or an agent clears it.
 */
export const OrchestrationV2LimitPreswitchOrigin = Schema.Struct({
  modelSelection: ModelSelection,
  commandId: CommandId,
  resetAt: Schema.NullOr(Schema.String),
});
export type OrchestrationV2LimitPreswitchOrigin = typeof OrchestrationV2LimitPreswitchOrigin.Type;

/**
 * Who outside this machine's own UI started a thread: an outside agent signed
 * in through MCP (OAuth or a static token), or another machine's fleet work.
 * Optional, so rows written before it existed still decode; never changed
 * after the thread is created.
 */
export const OrchestrationV2ThreadOrigin = Schema.Struct({
  kind: Schema.Literals(["mcp_client", "fleet_machine"]),
  /** The MCP client's name, or the app that sent the fleet work. */
  label: TrimmedNonEmptyString,
  /** The machine the work came from, when known. */
  machineLabel: Schema.optional(TrimmedNonEmptyString),
  environmentId: Schema.optional(EnvironmentId),
  /** The thread that started it, on the origin machine. */
  parentThreadRef: Schema.optional(
    Schema.Struct({
      environmentId: Schema.optional(EnvironmentId),
      threadId: ThreadId,
    }),
  ),
  /**
   * The project of the thread that started it, as that machine names it: a
   * helper on a machine without that project still reads as its work.
   */
  parentProjectLabel: Schema.optional(TrimmedNonEmptyString),
  /** The ceiling the work brought from the machine it came from. */
  carried: Schema.optional(TeamRulesCarried),
});
export type OrchestrationV2ThreadOrigin = typeof OrchestrationV2ThreadOrigin.Type;

/**
 * What a review thread reviews: the thread whose work it reads and that
 * thread's increment, null when it had none. Written once, when the review
 * starts.
 */
export const OrchestrationV2ReviewOf = Schema.Struct({
  threadId: ThreadId,
  incrementId: Schema.NullOr(TrimmedNonEmptyString),
});
export type OrchestrationV2ReviewOf = typeof OrchestrationV2ReviewOf.Type;

export const OrchestrationV2AppThread = Schema.Struct({
  ...OrchestrationV2CreationFields,
  id: ThreadId,
  projectId: ProjectId,
  title: TrimmedNonEmptyString,
  providerInstanceId: ProviderInstanceId,
  modelSelection: ModelSelection,
  runtimeMode: RuntimeMode,
  interactionMode: ProviderInteractionMode,
  branch: Schema.NullOr(TrimmedNonEmptyString),
  worktreePath: Schema.NullOr(TrimmedNonEmptyString),
  /** Pull request the user linked to this thread (#8160); optional so
      pre-linking servers still decode. */
  linkedPullRequest: Schema.optional(Schema.NullOr(ThreadLinkedPullRequest)),
  pullRequests: Schema.optional(Schema.Array(ThreadPullRequestLink)),
  /** Pull request discovered from the thread's current branch. */
  branchPullRequest: Schema.optional(Schema.NullOr(ThreadLinkedPullRequest)),
  activeProviderThreadId: Schema.NullOr(ProviderThreadId),
  historyOrigin: Schema.optional(OrchestrationV2ThreadHistoryOrigin),
  continuationOrigin: Schema.optional(Schema.Literal("personal_continuation")),
  origin: Schema.optional(OrchestrationV2ThreadOrigin),
  lineage: OrchestrationV2AppThreadLineage,
  forkedFrom: Schema.NullOr(
    Schema.Union([
      Schema.Struct({ type: Schema.Literal("run"), threadId: ThreadId, runId: RunId }),
      Schema.Struct({ type: Schema.Literal("node"), nodeId: NodeId }),
      Schema.Struct({
        type: Schema.Literal("provider_thread"),
        providerThreadId: ProviderThreadId,
        providerTurnId: Schema.optional(ProviderTurnId),
      }),
    ]),
  ),
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
  archivedAt: Schema.NullOr(Schema.DateTimeUtc),
  settledOverride: Schema.NullOr(Schema.Literals(["settled", "active"])).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  settledAt: Schema.NullOr(Schema.DateTimeUtc).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  /** Why the thread was resolved, shown with the resolved banner. */
  settledNote: Schema.optional(Schema.NullOr(OrchestrationV2ThreadSettledNote)),
  /** Structured adjudication; absent on legacy threads, never inferred from runtime status. */
  lifecycleReceipt: Schema.optional(Schema.NullOr(LifecycleReceipt)),
  /** Rotated when acceptance is reopened or superseded. */
  lifecycleRevision: Schema.optional(Schema.String),
  /** An agent's request to resolve only after this exact run succeeds. */
  deferredResolution: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        runId: RunId,
        /** Explicit user-requested closure, not affirmative delivery acceptance. */
        userRequested: Schema.optional(Schema.Literal(true)),
        /** A durable tombstone: late tools cannot re-arm this run. */
        revoked: Schema.optional(Schema.Literal(true)),
        note: Schema.optional(OrchestrationV2ThreadSettledNote),
      }),
    ),
  ),
  unsettledAt: Schema.optional(Schema.NullOr(Schema.DateTimeUtc)),
  snoozedUntil: Schema.optional(Schema.NullOr(Schema.DateTimeUtc)),
  snoozedAt: Schema.optional(Schema.NullOr(Schema.DateTimeUtc)),
  limitRecovery: Schema.optional(Schema.NullOr(OrchestrationV2LimitRecovery)),
  /** The Auto routing decision the thread was created with; absent when nothing routed it. */
  routing: Schema.optional(Schema.NullOr(TaskRoutingDecision)),
  /** The model this thread stands in for: its launch moved off it because it had no room. */
  launchFallbackFrom: Schema.optional(Schema.NullOr(ModelSelection)),
  /** The model a usage pre-switch moved this thread off, until it goes back or a pick replaces it. */
  limitPreswitchFrom: Schema.optional(Schema.NullOr(OrchestrationV2LimitPreswitchOrigin)),
  /** Earlier fallback runs cannot undo a manual selection or repeat a completed return. */
  limitSelectionBoundary: Schema.optional(
    Schema.Struct({
      atMs: Schema.Number,
      returned: Schema.Boolean,
    }),
  ),
  pinnedAt: Schema.optional(Schema.NullOr(Schema.DateTimeUtc)),
  autoSettleDisabledAt: Schema.optional(Schema.NullOr(Schema.DateTimeUtc)),
  /**
   * When the person last dismissed the decision the thread's report asked
   * them for. A Blockers part reported after it is a new decision.
   */
  reportBlockerDismissedAt: Schema.optional(Schema.NullOr(Schema.DateTimeUtc)),
  /** The thread's own advisor choice; absent or null follows the project. */
  advisorMode: Schema.optional(Schema.NullOr(ThreadAdvisorMode)),
  /** The thread's own adversarial review choice; absent or null follows the project. */
  reviewMode: Schema.optional(Schema.NullOr(ThreadReviewMode)),
  /** Set on a child that exists only to advise its parent; never changed. */
  purpose: Schema.optional(AdvisorTaskPurpose),
  /** Set on a review thread: the work it reviews. A review thread is known by this, not its title. */
  reviewOf: Schema.optional(OrchestrationV2ReviewOf),
  // Fractional-index slot in the user-arranged pinned order. Optional so
  // payloads from pre-reorder servers still decode.
  pinOrderKey: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  /** Fractional-index slot in the user-arranged active order. */
  activeOrderKey: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  lastVisitedAt: Schema.NullOr(Schema.DateTimeUtc).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  /** Automatic fork placeholder; explicit titles clear it. Missing legacy provenance is preserved. */
  automaticTitleSeed: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  /** In-flight title regeneration marker; cleared when a new title lands. */
  titleRegeneration: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        requestId: CommandId,
        startedAt: Schema.DateTimeUtc,
      }),
    ),
  ),
  /** When the thread last entered Full access and who raised it (1550 AC-10); server-written. */
  fullAccessRaise: Schema.optional(OrchestrationV2FullAccessRaise),
  /** Latest accepted rollback. Only its failure is recorded in `rollbackFailure`. */
  rollbackRequestId: Schema.optional(CommandId),
  /** Latest rollback that failed after every retry; cleared when the next rollback starts. */
  rollbackFailure: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        requestId: CommandId,
        message: TrimmedNonEmptyString,
      }),
    ),
  ),
  /** Set once this thread was moved to another project; it then takes no new turns. */
  movedTo: Schema.optional(Schema.NullOr(OrchestrationV2ThreadProjectMoveLink)),
  /** The thread this one replaced when it was moved here from another project. */
  movedFrom: Schema.optional(Schema.NullOr(OrchestrationV2ThreadProjectMoveLink)),
  /**
   * Owner and execution machines once the thread has moved or arrived through
   * handoff mode. Absent: it lives and runs on the machine that stores it.
   */
  execution: Schema.optional(Schema.NullOr(ThreadExecutionRecord)),
  deletedAt: Schema.NullOr(Schema.DateTimeUtc),
});
export type OrchestrationV2AppThread = typeof OrchestrationV2AppThread.Type;

/**
 * A subagent the provider spawned on its own (Claude's Agent tool, Codex or
 * Cursor native subagents). The provider owns its conversation, so it cannot
 * take messages; Studio delegate_task children (`creationSource: "mcp"`) can.
 */
export function isProviderNativeSubagentThread(
  thread: Pick<OrchestrationV2AppThread, "lineage" | "creationSource">,
): boolean {
  return thread.lineage.relationshipToParent === "subagent" && thread.creationSource === "provider";
}

export const OrchestrationV2RunStatus = Schema.Literals([
  "preparing",
  "queued",
  "starting",
  "running",
  "waiting",
  "completed",
  "interrupted",
  "failed",
  "cancelled",
  "rolled_back",
]);
export type OrchestrationV2RunStatus = typeof OrchestrationV2RunStatus.Type;

export const OrchestrationV2DelegatedCompletionTaskDeliveryState = Schema.Literals([
  "pending",
  "claimed",
  "acknowledged",
  "delivered",
  "disposed",
]);
export type OrchestrationV2DelegatedCompletionTaskDeliveryState =
  typeof OrchestrationV2DelegatedCompletionTaskDeliveryState.Type;

export const OrchestrationV2DelegatedCompletionTaskDelivery = Schema.Struct({
  state: OrchestrationV2DelegatedCompletionTaskDeliveryState,
  observedByRunId: Schema.NullOr(RunId),
});
export type OrchestrationV2DelegatedCompletionTaskDelivery =
  typeof OrchestrationV2DelegatedCompletionTaskDelivery.Type;

export const OrchestrationV2DelegatedCompletionDelivery = Schema.Struct({
  generation: PositiveInt,
  messageId: MessageId,
  taskIds: Schema.Array(NodeId),
});
export type OrchestrationV2DelegatedCompletionDelivery =
  typeof OrchestrationV2DelegatedCompletionDelivery.Type;

export const OrchestrationV2DelegatedCompletionCohort = Schema.Struct({
  disposition: Schema.Literals(["open", "stopped", "disposed"]),
  nextGeneration: PositiveInt,
  delivery: Schema.NullOr(OrchestrationV2DelegatedCompletionDelivery),
});
export type OrchestrationV2DelegatedCompletionCohort =
  typeof OrchestrationV2DelegatedCompletionCohort.Type;

/** Background work that restart recovery cancelled; the next provider turn is told once. */
export const OrchestrationV2RestartCancelledBackgroundWork = Schema.Struct({
  kind: Schema.Literals(["subagent", "shell", "monitor", "task"]),
  label: TrimmedNonEmptyString,
  /** Stable identity (turn item or provider task id) so same-named work is not merged. */
  id: Schema.optional(TrimmedNonEmptyString),
});
export type OrchestrationV2RestartCancelledBackgroundWork =
  typeof OrchestrationV2RestartCancelledBackgroundWork.Type;

/** Replaces a run's recorded restart-cancelled work without touching its lifecycle. */
export const OrchestrationV2RunBackgroundWorkCancelled = Schema.Struct({
  runId: RunId,
  restartCancelledBackgroundWork: Schema.Array(OrchestrationV2RestartCancelledBackgroundWork),
});
export type OrchestrationV2RunBackgroundWorkCancelled =
  typeof OrchestrationV2RunBackgroundWorkCancelled.Type;

/** A predicted next prompt for the user, offered once the run finishes. */
export const OrchestrationV2PromptSuggestion = Schema.Struct({
  text: TrimmedNonEmptyString,
  /** `provider` came with the reply (Claude); `generated` is the text-generation fallback. */
  source: Schema.Literals(["provider", "generated"]),
});
export type OrchestrationV2PromptSuggestion = typeof OrchestrationV2PromptSuggestion.Type;

/** Records a finished run's suggested next prompt without touching its lifecycle. */
export const OrchestrationV2RunPromptSuggested = Schema.Struct({
  runId: RunId,
  promptSuggestion: OrchestrationV2PromptSuggestion,
});
export type OrchestrationV2RunPromptSuggested = typeof OrchestrationV2RunPromptSuggested.Type;

/**
 * The checkout a worktree launch targets: the id of one of the project's
 * environment repositories, or the absolute path of that repository's checkout.
 * Omitted means the project root.
 */
export const OrchestrationV2ThreadLaunchRepository = TrimmedNonEmptyString.annotate({
  description:
    "Nested repository to run git in: an id from the project's environment repositories (studio_project_read lists them under workspaceSettings.environment.repositories) or the absolute path of that repository's checkout. Omit to use the project root.",
});

/**
 * A worktree set: one thread folder holding a worktree of each named
 * repository, all on the same branch, each at its path relative to the
 * project root. Entries are environment repository ids or paths relative to
 * the project root ("." is the root's own repository).
 */
export const OrchestrationV2ThreadLaunchWorktreeSet = Schema.Array(TrimmedNonEmptyString).annotate({
  description:
    'Repositories for one thread folder holding a worktree of each, on one branch: environment repository ids or paths relative to the project root ("." is the root). Omit for a single worktree.',
});

export const OrchestrationV2ThreadLaunchWorkspaceStrategy = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("root"),
    branch: Schema.optional(TrimmedNonEmptyString),
  }),
  Schema.Struct({
    type: Schema.Literal("existing_worktree"),
    worktreePath: TrimmedNonEmptyString,
    branch: Schema.optional(TrimmedNonEmptyString),
    repository: Schema.optional(OrchestrationV2ThreadLaunchRepository),
  }),
  Schema.Struct({
    type: Schema.Literal("worktree"),
    baseRef: TrimmedNonEmptyString,
    branch: Schema.optional(
      TrimmedNonEmptyString.annotate({
        description:
          "A new branch, which also names the worktree folder: 3 to 5 words and at most 40 characters including any prefix, such as card-answer-provenance; a longer name gets a hashed folder. Omitted: the app names it from the first message.",
      }),
    ),
    startFromOrigin: Schema.optional(Schema.Boolean),
    repository: Schema.optional(OrchestrationV2ThreadLaunchRepository),
    repositories: Schema.optional(OrchestrationV2ThreadLaunchWorktreeSet),
    /** With exactly one entry in `repositories`: the branch of that repository to start from. */
    repositoryBaseRef: Schema.optional(TrimmedNonEmptyString),
  }),
]);
export type OrchestrationV2ThreadLaunchWorkspaceStrategy =
  typeof OrchestrationV2ThreadLaunchWorkspaceStrategy.Type;

/** Failure code on the error item a failed workspace preparation leaves. */
export const ORCHESTRATION_V2_WORKSPACE_PREPARATION_FAILURE_CODE = "workspace_preparation_failed";

/**
 * Failure code on the error item of a run whose thread folder is gone (or is
 * a file) and could not be recreated. Every provider fails the same way, so
 * the queue is held and recovery is about the folder, not the model.
 */
export const ORCHESTRATION_V2_WORKSPACE_MISSING_FAILURE_CODE = "workspace_missing";

/**
 * Failure code on the error item of a run whose thread folder and branch were
 * both deleted, so the folder cannot be recreated from the branch.
 */
export const ORCHESTRATION_V2_WORKSPACE_BRANCH_MISSING_FAILURE_CODE = "workspace_branch_missing";

/**
 * Failure code on a `provider_error` whose provider cannot run on this machine
 * until its setup is fixed (see `ProviderSetupError.unavailable`). The limit
 * fallback treats it like a stop and moves the thread to another provider.
 */
export const ORCHESTRATION_V2_PROVIDER_UNAVAILABLE_FAILURE_CODE = "provider_unavailable";

/**
 * Failure code on a `provider_error` whose provider session would not open
 * after every start retry, for any other reason (a transport or handshake
 * error, a crash, a session that never answered). One such failure can be
 * transient, so the limit fallback moves on it only when retrying clearly did
 * not help. `provider_unavailable` takes precedence.
 */
export const ORCHESTRATION_V2_PROVIDER_OPEN_FAILED_FAILURE_CODE = "provider_open_failed";

/**
 * Failure code on a `provider_error` whose native session history can no
 * longer be replayed to the model (for example Gemini rejecting a restored
 * conversation whose tool calls lost their thought signatures). The native
 * session is unusable as-is; the next turn starts a fresh native session
 * with a context handoff instead of loading it again.
 */
export const ORCHESTRATION_V2_NATIVE_HISTORY_INVALID_FAILURE_CODE = "native_history_invalid";

export const OrchestrationV2Run = Schema.Struct({
  manualCodexCreditIntent: Schema.optional(ManualCodexCreditIntent),
  id: RunId,
  threadId: ThreadId,
  ordinal: PositiveInt,
  providerInstanceId: ProviderInstanceId,
  modelSelection: ModelSelection,
  providerThreadId: Schema.NullOr(ProviderThreadId),
  userMessageId: MessageId,
  rootNodeId: Schema.NullOr(NodeId),
  activeAttemptId: Schema.NullOr(RunAttemptId),
  status: OrchestrationV2RunStatus,
  queuePosition: Schema.optional(Schema.NullOr(PositiveInt)),
  /** Restart recovery holds the queue until the user explicitly resumes it. */
  queueHeld: Schema.optional(Schema.Boolean),
  /**
   * The restart (or update) held this queue, so its continuation releases it. A hold
   * without this mark (Stop, a failure, or one saved before the mark existed) is the
   * person's, and only the person releases it.
   */
  queueHeldForRestart: Schema.optional(Schema.Boolean),
  /** Resolve retained this message. Automatic recovery cannot release it, even after Reopen. */
  queueHeldForResolution: Schema.optional(Schema.Boolean),
  /** A service update cancelled this queued run; the restart queues its message again. */
  cancelledForUpdate: Schema.optional(Schema.Boolean),
  /** Starts at once or never: not queued or continued before a provider takes it (1427). */
  startOnly: Schema.optional(Schema.Boolean),
  /** Epoch milliseconds a start-only run must reach its provider before. */
  authorityEndsAt: Schema.optional(Schema.Number),
  requestedAt: Schema.DateTimeUtc,
  startedAt: Schema.NullOr(Schema.DateTimeUtc),
  completedAt: Schema.NullOr(Schema.DateTimeUtc),
  checkpointId: Schema.NullOr(CheckpointId),
  contextHandoffId: Schema.NullOr(ContextHandoffId),
  /** Links server-generated restart continuations to the interrupted run. */
  restartContinuationOfRunId: Schema.optional(RunId),
  /**
   * The message that started the run, kept when a steer restarts it under the
   * steering message (`userMessageId` then names that one). A limit-fallback
   * continuation keeps its way home through this. Read it through
   * orchestrationV2RunStartMessageId.
   */
  startMessageId: Schema.optional(MessageId),
  /**
   * Set on wake runs (background notifications, delegated task results,
   * restart continuations): when the work they continue started. Read it
   * through orchestrationV2RunWorkStartedAt.
   */
  workStartedAt: Schema.optional(Schema.DateTimeUtc),
  /**
   * Set by restart recovery on the thread's latest started run. Delivered to
   * the provider with the first later run that reaches a provider turn.
   */
  restartCancelledBackgroundWork: Schema.optional(
    Schema.Array(OrchestrationV2RestartCancelledBackgroundWork),
  ),
  sourcePlanRef: Schema.optional(
    Schema.Struct({
      threadId: ThreadId,
      planId: PlanId,
    }),
  ),
  delegatedCompletion: Schema.optional(OrchestrationV2DelegatedCompletionCohort),
  /** How a launch prepares this run's workspace; prepared-run.retry repeats it. */
  workspacePreparation: Schema.optional(OrchestrationV2ThreadLaunchWorkspaceStrategy),
  /** Set by run.prompt-suggested only, so a run snapshot never erases it. */
  promptSuggestion: Schema.optional(OrchestrationV2PromptSuggestion),
});
export type OrchestrationV2Run = typeof OrchestrationV2Run.Type;

/**
 * When the work a run belongs to started. A wake does not start new work, so
 * working timers count from the prompt that did, not from the latest wake.
 */
export function orchestrationV2RunWorkStartedAt(
  run: Pick<OrchestrationV2Run, "workStartedAt" | "startedAt" | "requestedAt">,
): OrchestrationV2Run["requestedAt"] {
  return run.workStartedAt ?? run.startedAt ?? run.requestedAt;
}

/**
 * The start id a steer restart keeps: the run's own, while the steer stays on
 * the run's instance. A steer that moves the run to another instance is the
 * person's move, not the fallback's, so it starts its own chain.
 */
export function orchestrationV2SteeredStartMessageId(
  run: Pick<OrchestrationV2Run, "startMessageId" | "userMessageId" | "providerInstanceId">,
  nextInstanceId: OrchestrationV2Run["providerInstanceId"],
): OrchestrationV2Run["userMessageId"] | undefined {
  return nextInstanceId === run.providerInstanceId
    ? orchestrationV2RunStartMessageId(run)
    : undefined;
}

/** The message that started a run, even after a steer restarted it under another. */
export function orchestrationV2RunStartMessageId(
  run: Pick<OrchestrationV2Run, "startMessageId" | "userMessageId">,
): OrchestrationV2Run["userMessageId"] {
  return run.startMessageId ?? run.userMessageId;
}

export const OrchestrationV2RunAttempt = Schema.Struct({
  id: RunAttemptId,
  // Provider-thread rows can be reused after recovery; retain the native input destination.
  nativeThreadId: Schema.optional(Schema.String),
  runId: RunId,
  attemptOrdinal: PositiveInt,
  rootNodeId: NodeId,
  providerInstanceId: ProviderInstanceId,
  providerThreadId: ProviderThreadId,
  providerTurnId: Schema.NullOr(ProviderTurnId),
  reason: Schema.Literals(["initial", "steering_restart", "retry", "provider_recovery"]),
  status: Schema.Literals([
    "pending",
    "running",
    "completed",
    "interrupted",
    "failed",
    "cancelled",
    "superseded",
  ]),
  startedAt: Schema.NullOr(Schema.DateTimeUtc),
  completedAt: Schema.NullOr(Schema.DateTimeUtc),
  /**
   * The thread's modes when this attempt's turn started; a later change
   * reaches only the next turn. Absent on attempts recorded before it was kept.
   */
  startedModes: Schema.optional(
    Schema.Struct({ runtimeMode: RuntimeMode, interactionMode: ProviderInteractionMode }),
  ),
});
export type OrchestrationV2RunAttempt = typeof OrchestrationV2RunAttempt.Type;

export const OrchestrationV2ExecutionNode = Schema.Struct({
  id: NodeId,
  threadId: ThreadId,
  runId: Schema.NullOr(RunId),
  parentNodeId: Schema.NullOr(NodeId),
  rootNodeId: NodeId,
  kind: Schema.Literals([
    "root_turn",
    "assistant_message",
    "reasoning",
    "plan",
    "todo_list",
    "tool_call",
    "approval_request",
    "user_input_request",
    "subagent",
    "hook",
    "system",
  ]),
  status: Schema.Literals([
    "idle",
    "pending",
    "running",
    "waiting",
    "completed",
    "interrupted",
    "failed",
    "cancelled",
    "rolled_back",
  ]),
  countsForRun: Schema.Boolean,
  providerThreadId: Schema.NullOr(ProviderThreadId),
  providerTurnId: Schema.NullOr(ProviderTurnId),
  nativeItemRef: Schema.NullOr(OrchestrationV2ProviderRef),
  runtimeRequestId: Schema.NullOr(RuntimeRequestId),
  checkpointScopeId: Schema.NullOr(CheckpointScopeId),
  startedAt: Schema.NullOr(Schema.DateTimeUtc),
  completedAt: Schema.NullOr(Schema.DateTimeUtc),
});
export type OrchestrationV2ExecutionNode = typeof OrchestrationV2ExecutionNode.Type;

export const OrchestrationV2Subagent = Schema.Struct({
  id: NodeId,
  threadId: ThreadId,
  runId: Schema.NullOr(RunId),
  parentNodeId: NodeId,
  origin: Schema.Literals(["provider_native", "app_owned"]),
  createdBy: OrchestrationV2Actor,
  driver: ProviderDriverKind,
  providerInstanceId: ProviderInstanceId,
  providerThreadId: Schema.NullOr(ProviderThreadId),
  childThreadId: Schema.NullOr(ThreadId),
  nativeTaskRef: Schema.NullOr(OrchestrationV2ProviderRef),
  prompt: Schema.String,
  title: Schema.NullOr(Schema.String),
  model: Schema.NullOr(Schema.String),
  /** The Auto routing decision that chose `model`; absent when nothing routed it. */
  routing: Schema.optional(Schema.NullOr(TaskRoutingDecision)),
  // Parent-wake policy for app-owned tasks: "always" offers a continuation on
  // every terminal (async delegations; queue_after_active sequences it behind
  // a live parent run), "settled_only" offers only when the parent has no
  // live run (wait-mode delegations, whose result returns through the
  // blocking tool call). Absent on legacy records; treated as settled_only.
  completionWake: Schema.optional(Schema.Literals(["always", "settled_only"])),
  completionDelivery: Schema.optional(OrchestrationV2DelegatedCompletionTaskDelivery),
  /** Set when the task is an advisor consult rather than delegated work. */
  purpose: Schema.optional(AdvisorTaskPurpose),
  status: Schema.Literals([
    "idle",
    "pending",
    "running",
    "waiting",
    "completed",
    "failed",
    "cancelled",
    "interrupted",
  ]),
  progress: Schema.optional(Schema.String),
  result: Schema.NullOr(Schema.String),
  startedAt: Schema.NullOr(Schema.DateTimeUtc),
  completedAt: Schema.NullOr(Schema.DateTimeUtc),
  updatedAt: Schema.DateTimeUtc,
});
export type OrchestrationV2Subagent = typeof OrchestrationV2Subagent.Type;

/** Idle work is resumable, but does not keep a turn or its subscription alive. */
export function isOrchestrationV2WorkActive(
  status: OrchestrationV2ExecutionNode["status"],
): boolean {
  return status === "pending" || status === "running" || status === "waiting";
}

export const OrchestrationV2CheckpointScope = Schema.Struct({
  id: CheckpointScopeId,
  threadId: ThreadId,
  runId: Schema.NullOr(RunId),
  nodeId: NodeId,
  parentScopeId: Schema.NullOr(CheckpointScopeId),
  providerThreadId: Schema.NullOr(ProviderThreadId),
  kind: Schema.Literals(["root_run", "subagent", "tool", "provider_thread", "manual"]),
  ordinalWithinParent: NonNegativeInt,
  advancesAppRunCount: Schema.Boolean,
  cwd: TrimmedNonEmptyString,
  createdAt: Schema.DateTimeUtc,
});
export type OrchestrationV2CheckpointScope = typeof OrchestrationV2CheckpointScope.Type;

export const OrchestrationV2ProviderSession = Schema.Struct({
  id: ProviderSessionId,
  driver: ProviderDriverKind,
  providerInstanceId: ProviderInstanceId,
  status: Schema.Literals(["starting", "ready", "running", "waiting", "stopped", "error"]),
  cwd: TrimmedNonEmptyString,
  model: Schema.NullOr(TrimmedNonEmptyString),
  capabilities: OrchestrationV2ProviderCapabilities,
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
  lastError: Schema.NullOr(Schema.String),
});
export type OrchestrationV2ProviderSession = typeof OrchestrationV2ProviderSession.Type;

export const OrchestrationV2ProviderSessionDetached = Schema.Struct({
  providerSessionId: ProviderSessionId,
  detachedAt: Schema.DateTimeUtc,
  reason: Schema.optional(Schema.String),
});
export type OrchestrationV2ProviderSessionDetached =
  typeof OrchestrationV2ProviderSessionDetached.Type;

/** The literal `kind` a union member is stored and sent with. */
function encodedKind(member: Schema.Top): string {
  const encoded = SchemaAST.toEncoded(member.ast);
  const kind = SchemaAST.isObjects(encoded)
    ? encoded.propertySignatures.find((property) => property.name === "kind")?.type
    : undefined;
  if (kind !== undefined && SchemaAST.isLiteral(kind) && typeof kind.literal === "string") {
    return kind.literal;
  }
  throw new Error("Each member of a kind union needs a literal string `kind`.");
}

/**
 * A union tagged by `kind` that tolerates kinds this build does not know.
 * After the known members comes a decode-only arm: an object with an unknown
 * `kind`, or none, decodes through `fallback` to a known member instead of
 * failing, so a newer server can add kinds without breaking older clients and
 * rows written before a kind existed still load. `unknown` builds that arm's
 * input around the given `kind` field. A known kind whose fields do not decode
 * still fails. Kinds are the encoded ones, which a member may rename on decode.
 * The arm never encodes; values always match a known member first.
 */
function kindUnionWithFallback<
  const Members extends ReadonlyArray<Schema.Top & { readonly Encoded: { readonly kind: string } }>,
  Unknown extends Schema.Top,
>(
  members: Members,
  unknown: (kind: Schema.optional<Schema.String>) => Unknown,
  fallback: (value: Unknown["Type"]) => Schema.Union<Members>["Encoded"],
) {
  const knownKinds: ReadonlySet<string> = new Set(members.map(encodedKind));
  const unknownKind = unknown(
    Schema.optional(
      Schema.String.check(
        Schema.makeFilter(
          (kind: string) => !knownKinds.has(kind) || "A known kind must decode in full.",
        ),
      ),
    ),
  ).pipe(
    Schema.decodeTo(Schema.Union(members), {
      decode: SchemaGetter.transform(fallback),
      encode: SchemaGetter.forbidden(() => "Unknown kinds are decode-only."),
    }),
  );
  // Members are tried in order, so the fallback must come last.
  return Schema.Union([...members, unknownKind]);
}

const PendingBackgroundTaskFields = {
  taskId: TrimmedNonEmptyString,
  /** The work's name: a subagent's title, a command's description, a monitor's. */
  description: Schema.optional(TrimmedNonEmptyString),
};

/**
 * Provider-owned background work that can outlive the root turn (for example a
 * Claude background Bash task). Associated with the provider thread so shared
 * runtimes cannot make an unrelated app thread look busy. Adapters pick the
 * kind; `background_task` is work they cannot name. Rosters persisted before
 * kinds existed carry no `kind` and load as `background_task`.
 */
export const OrchestrationV2PendingBackgroundTask = kindUnionWithFallback(
  [
    Schema.Struct({
      ...PendingBackgroundTaskFields,
      kind: Schema.Literal("subagent"),
      /** The subagent's own thread, when it has one. */
      childThreadId: Schema.optional(ThreadId),
    }),
    Schema.Struct({ ...PendingBackgroundTaskFields, kind: Schema.Literal("command") }),
    Schema.Struct({ ...PendingBackgroundTaskFields, kind: Schema.Literal("monitor") }),
    Schema.Struct({
      ...PendingBackgroundTaskFields,
      kind: Schema.Literal("workflow"),
      /** Current phase/worker description provided by the native runtime. */
      progress: Schema.optional(TrimmedNonEmptyString),
    }),
    Schema.Struct({ ...PendingBackgroundTaskFields, kind: Schema.Literal("background_task") }),
  ],
  (kind) => Schema.Struct({ ...PendingBackgroundTaskFields, kind }),
  ({ taskId, description }) => ({
    taskId,
    ...(description === undefined ? {} : { description }),
    kind: "background_task",
  }),
);
export type OrchestrationV2PendingBackgroundTask = typeof OrchestrationV2PendingBackgroundTask.Type;

/** Provider and adapter metadata that should not overwrite the app thread's title. */
export const OrchestrationV2ProviderThreadNativeMetadata = Schema.Struct({
  /** Provider-reported selection for display, separate from the app's saved preferences. */
  modelSelection: Schema.optional(ModelSelection),
  title: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  updatedAt: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  /** Version 2 scopes provider-derived item ids by provider instance. */
  itemIdentityVersion: Schema.optional(Schema.Literal(2)),
});
export type OrchestrationV2ProviderThreadNativeMetadata =
  typeof OrchestrationV2ProviderThreadNativeMetadata.Type;

export const OrchestrationV2ProviderGoalStatus = Schema.Literals([
  "active",
  "paused",
  "blocked",
  "usage_limited",
  "budget_limited",
  "complete",
]);
export type OrchestrationV2ProviderGoalStatus = typeof OrchestrationV2ProviderGoalStatus.Type;

/**
 * A provider-native goal set with `/goal` (Codex and Claude). The provider
 * keeps working until it judges the objective met and owns this state; Studio
 * mirrors the latest native report. Usage fields are provider-specific.
 */
export const OrchestrationV2ProviderGoal = Schema.Struct({
  objective: TrimmedNonEmptyString,
  status: OrchestrationV2ProviderGoalStatus,
  /** Codex accounting for the goal across its turns. */
  tokensUsed: Schema.optional(NonNegativeInt),
  tokenBudget: Schema.optional(Schema.NullOr(NonNegativeInt)),
  timeUsedSeconds: Schema.optional(NonNegativeInt),
  /** Claude: evaluator checks that found the goal unmet, and the latest reason. */
  checks: Schema.optional(NonNegativeInt),
  lastCheck: Schema.optional(Schema.String),
});
export type OrchestrationV2ProviderGoal = typeof OrchestrationV2ProviderGoal.Type;

export const OrchestrationV2ProviderThread = Schema.Struct({
  id: ProviderThreadId,
  driver: ProviderDriverKind,
  providerInstanceId: ProviderInstanceId,
  providerSessionId: Schema.NullOr(ProviderSessionId),
  appThreadId: Schema.NullOr(ThreadId),
  ownerNodeId: Schema.NullOr(NodeId),
  nativeThreadRef: Schema.NullOr(OrchestrationV2ProviderRef),
  nativeConversationHeadRef: Schema.NullOr(OrchestrationV2ProviderRef),
  status: Schema.Literals(["not_loaded", "idle", "active", "archived", "closed", "error"]),
  firstRunOrdinal: Schema.NullOr(PositiveInt),
  lastRunOrdinal: Schema.NullOr(PositiveInt),
  handoffIds: Schema.Array(ContextHandoffId),
  forkedFrom: Schema.NullOr(
    Schema.Struct({
      providerThreadId: ProviderThreadId,
      providerTurnId: Schema.optional(ProviderTurnId),
      checkpointId: Schema.optional(CheckpointId),
    }),
  ),
  // Optional Type so adapters can omit empty rosters; historical JSON decodes to [].
  pendingBackgroundTasks: Schema.optional(Schema.Array(OrchestrationV2PendingBackgroundTask)).pipe(
    Schema.withDecodingDefault(Effect.succeed([])),
  ),
  contextUsage: Schema.optional(Schema.NullOr(ThreadTokenUsageSnapshot)).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  nativeMetadata: Schema.optional(Schema.NullOr(OrchestrationV2ProviderThreadNativeMetadata)).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  /** Native goal on this provider thread; rows written before goals decode to null. */
  goal: Schema.optional(Schema.NullOr(OrchestrationV2ProviderGoal)).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
});
export type OrchestrationV2ProviderThread = typeof OrchestrationV2ProviderThread.Type;

export const OrchestrationV2HistoricalMessage = Schema.Struct({
  role: Schema.Literals(["user", "assistant"]),
  text: Schema.String,
  runStatus: Schema.optional(Schema.String),
  threadId: ThreadId,
  runId: Schema.NullOr(RunId),
  itemId: TurnItemId,
  providerThreadId: Schema.NullOr(ProviderThreadId),
  status: Schema.String,
  kind: Schema.String,
  /** The turn item's ordinal in its thread; absent on older handoffs. */
  ordinal: Schema.optional(NonNegativeInt),
  /** Compact identity for bounded worker selection; absent on older handoffs. */
  worker: Schema.optional(
    Schema.Struct({
      key: Schema.String,
      origin: Schema.String,
      status: Schema.String,
    }),
  ),
});
export type OrchestrationV2HistoricalMessage = typeof OrchestrationV2HistoricalMessage.Type;

export const OrchestrationV2ContextHandoff = Schema.Struct({
  id: ContextHandoffId,
  transferId: Schema.optional(Schema.NullOr(ContextTransferId)),
  threadId: ThreadId,
  targetRunId: RunId,
  fromProviderThreadIds: Schema.Array(ProviderThreadId),
  toProviderThreadId: ProviderThreadId,
  coveredRunOrdinals: Schema.Struct({
    from: PositiveInt,
    to: PositiveInt,
  }),
  strategy: Schema.Literals([
    "delta_since_target_last_seen",
    "fork_delta_summary",
    "full_thread_summary",
    "checkpoint_summary",
    "manual_context",
  ]),
  status: Schema.Literals(["pending", "ready", "failed", "superseded"]),
  summaryMessageId: Schema.NullOr(MessageId),
  summaryText: Schema.String,
  // Optional fields keep existing preview events and projections readable without a migration.
  history: Schema.optional(
    Schema.Struct({
      messages: Schema.Array(OrchestrationV2HistoricalMessage),
      coverage: Schema.String,
      omittedItems: NonNegativeInt,
      omittedWorkers: Schema.optional(NonNegativeInt),
      // IDs omitted during preparation, before the target's delivery budget is known.
      omittedItemIds: Schema.optional(Schema.Array(TurnItemId)),
    }),
  ),
  delivery: Schema.optional(
    Schema.Struct({
      nativeThreadId: Schema.String,
      status: Schema.Literals(["pending", "injected", "inline"]),
      itemIds: Schema.Array(TurnItemId),
      // Covered by recovery instructions, but not present in native model history.
      omittedItemIds: Schema.optional(Schema.Array(TurnItemId)),
    }),
  ),
  detailInTurnItem: Schema.optional(Schema.Literal(true)),
  createdByProviderInstanceId: Schema.NullOr(ProviderInstanceId),
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
});
export type OrchestrationV2ContextHandoff = typeof OrchestrationV2ContextHandoff.Type;

/** Live context usage reported by the provider mid-turn (#8144). */
export const OrchestrationV2ProviderTurnTokenUsage = Schema.Struct({
  usedTokens: NonNegativeInt,
  maxTokens: Schema.optional(Schema.NullOr(NonNegativeInt)),
  inputTokens: Schema.optional(NonNegativeInt),
  cachedInputTokens: Schema.optional(NonNegativeInt),
  outputTokens: Schema.optional(NonNegativeInt),
  reasoningOutputTokens: Schema.optional(NonNegativeInt),
  /** Tokens at which the provider compacts on its own, when it is known. */
  autoCompactThreshold: Schema.optional(NonNegativeInt),
  /** ISO timestamp of the provider's report; string so wire encoding is stable. */
  updatedAt: Schema.String,
});
export type OrchestrationV2ProviderTurnTokenUsage =
  typeof OrchestrationV2ProviderTurnTokenUsage.Type;

export const OrchestrationV2ProviderTurn = Schema.Struct({
  id: ProviderTurnId,
  providerThreadId: ProviderThreadId,
  nodeId: NodeId,
  runAttemptId: Schema.NullOr(RunAttemptId),
  nativeTurnRef: Schema.NullOr(OrchestrationV2ProviderRef),
  ordinal: PositiveInt,
  status: Schema.Literals([
    "pending",
    "running",
    "completed",
    "interrupted",
    "failed",
    "cancelled",
  ]),
  startedAt: Schema.NullOr(Schema.DateTimeUtc),
  completedAt: Schema.NullOr(Schema.DateTimeUtc),
  tokenUsage: Schema.optional(OrchestrationV2ProviderTurnTokenUsage),
  turnTokenUsage: Schema.optional(TurnTokenUsage),
});
export type OrchestrationV2ProviderTurn = typeof OrchestrationV2ProviderTurn.Type;

export { latestProviderTurnForAttempt } from "./latestProviderTurnForAttempt.ts";

/**
 * What a waiting access request asks for, small enough for thread lists:
 * the title, the agent's reason and each subject's name and machine. Icons
 * stay on the turn item.
 */
export const OrchestrationV2PendingAccessRequest = Schema.Struct({
  accessTitle: Schema.String,
  reason: Schema.String,
  subjects: Schema.Array(
    Schema.Struct({
      kind: AccessRequestSubjectKind,
      label: Schema.String,
      hostLabel: Schema.optional(Schema.String),
    }),
  ),
});
export type OrchestrationV2PendingAccessRequest = typeof OrchestrationV2PendingAccessRequest.Type;

export const OrchestrationV2RuntimeRequest = Schema.Struct({
  /** Set only on the stand-in for a waiting access request card. */
  access: Schema.optional(OrchestrationV2PendingAccessRequest),
  /** Original ask time of an update-reopened card; null means unknown, never the reopen time. */
  reopenedFromAskedAt: Schema.optional(Schema.NullOr(Schema.String)),
  id: RuntimeRequestId,
  nodeId: NodeId,
  providerTurnId: Schema.NullOr(ProviderTurnId),
  nativeRequestRef: Schema.NullOr(OrchestrationV2ProviderRef),
  kind: Schema.Union([
    ProviderRequestKind,
    Schema.Literals(["dynamic_tool_call", "user_input", "auth_refresh"]),
  ]),
  status: Schema.Literals(["pending", "resolved", "expired", "cancelled"]),
  responseCapability: Schema.Union([
    Schema.Struct({ type: Schema.Literal("live"), providerSessionId: ProviderSessionId }),
    Schema.Struct({ type: Schema.Literal("message") }),
    Schema.Struct({ type: Schema.Literal("not_resumable"), reason: Schema.String }),
  ]),
  createdAt: Schema.DateTimeUtc,
  resolvedAt: Schema.NullOr(Schema.DateTimeUtc),
  decision: Schema.optional(ProviderApprovalDecision),
  answers: Schema.optional(ProviderUserInputAnswers),
  /**
   * Who answered, as this machine derived it when the card closed (1550): a
   * snapshot, never a session reference, and never the answer itself. Absent
   * on cards a provider or an update closed and on cards from before it.
   */
  answeredBy: Schema.optional(CardAnswerProvenance),
});
export type OrchestrationV2RuntimeRequest = typeof OrchestrationV2RuntimeRequest.Type;

const SubagentNotificationSource = Schema.Struct({
  kind: Schema.Literal("subagent"),
  /** The subagent's own thread, when the notification reports one subagent. */
  childThreadId: Schema.optional(ThreadId),
});
const CommandNotificationSource = Schema.Struct({ kind: Schema.Literal("command") });

/**
 * What a notification reports on. Several pieces of work of one kind share
 * that kind; mixed or unnamed work is `background_task`.
 *
 * Sources are stored and sent in the shape clients before `subagent` and
 * `command` existed decode, since they reject a kind they do not know: a
 * command is `background_command`, and a subagent is `background_task` with
 * `work: "subagent"`, a field those clients ignore. Encoding picks the first
 * member that fits, so those come first. The plain `subagent` and `command`
 * members after them decode values that were already decoded once.
 */
export const OrchestrationV2NotificationSource = kindUnionWithFallback(
  [
    Schema.Struct({
      kind: Schema.Literal("delegated_task"),
      taskIds: Schema.Array(NodeId),
      /** The task's own thread, when the notification reports one task. */
      childThreadId: Schema.optional(ThreadId),
    }),
    Schema.Struct({
      kind: Schema.Literal("background_task"),
      work: Schema.Literal("subagent"),
      childThreadId: Schema.optional(ThreadId),
    }).pipe(
      Schema.decodeTo(Schema.toType(SubagentNotificationSource), {
        decode: SchemaGetter.transform(({ childThreadId }) =>
          childThreadId === undefined
            ? { kind: "subagent" as const }
            : { kind: "subagent" as const, childThreadId },
        ),
        encode: SchemaGetter.transform(({ childThreadId }) => ({
          kind: "background_task" as const,
          work: "subagent" as const,
          ...(childThreadId === undefined ? {} : { childThreadId }),
        })),
      }),
    ),
    Schema.Struct({ kind: Schema.Literal("background_command").transform("command") }),
    SubagentNotificationSource,
    CommandNotificationSource,
    Schema.Struct({ kind: Schema.Literal("monitor") }),
    Schema.Struct({ kind: Schema.Literal("background_task") }),
  ],
  (kind) => Schema.Struct({ kind }),
  () => ({ kind: "background_task" }),
);
export type OrchestrationV2NotificationSource = typeof OrchestrationV2NotificationSource.Type;

/** Navigation provenance supplied by the event producer, never inferred from prose. */
export const CoordinatorReplySource = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("thread"),
    threadId: ThreadId,
    environmentId: Schema.optional(EnvironmentId),
    title: Schema.optional(Schema.String),
  }),
  Schema.Struct({ kind: Schema.Literal("pull_request"), url: Schema.String, title: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("event"), title: Schema.String }),
]);

// A notification records an observed event, not whether its payload has reached the agent.
// Provider delivery, wake policy, and agent-facing instructions belong to the backend.
export const OrchestrationV2Notification = Schema.Struct({
  replySources: Schema.optional(Schema.Array(CoordinatorReplySource)),
  source: OrchestrationV2NotificationSource,
  // Item status describes this timeline record; outcome describes the reported work.
  outcome: Schema.Literals(["completed", "failed", "cancelled", "updated", "unknown"]),
  summary: TrimmedNonEmptyString,
  detail: Schema.optional(Schema.String),
});
export type OrchestrationV2Notification = typeof OrchestrationV2Notification.Type;

export const OrchestrationV2ConversationMessage = Schema.Struct({
  notification: Schema.optional(OrchestrationV2Notification),
  ...OrchestrationV2CreationFields,
  scheduledTaskId: Schema.optional(ScheduledTaskId),
  // The sending agent's thread in this environment, separate from the receiving thread.
  senderThreadId: Schema.optional(ThreadId),
  /**
   * The sending thread's run that was going when it sent this, written by the
   * server. The automatic review walks it back to who started the work.
   */
  senderRunId: Schema.optional(RunId),
  peerMessage: Schema.optional(CoordinatorPeerMessage), // Another machine's coordinator message.
  /** Said aloud, written by the server from the send (1886); the text is the words alone. */
  spoken: Schema.optional(SpokenMessageOrigin),
  id: MessageId,
  threadId: ThreadId,
  runId: Schema.NullOr(RunId),
  nodeId: Schema.NullOr(NodeId),
  role: Schema.Literals(["user", "assistant", "system"]),
  text: Schema.String,
  context: Schema.optional(OrchestrationMessageContext),
  attachments: Schema.Array(ChatAttachment),
  streaming: Schema.Boolean,
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
  delegatedCompletion: Schema.optional(
    Schema.Struct({
      parentRunId: RunId,
      generation: PositiveInt,
      taskIds: Schema.Array(NodeId),
    }),
  ),
});
export type OrchestrationV2ConversationMessage = typeof OrchestrationV2ConversationMessage.Type;

export const OrchestrationV2PlanStep = Schema.Struct({
  id: TrimmedNonEmptyString,
  text: TrimmedNonEmptyString,
  status: Schema.Literals(["pending", "running", "completed"]),
  /** Durable server-owned boundary used to calculate elapsed time. */
  durationAnchorAt: Schema.optional(IsoDateTime),
  /** Elapsed time for a completed step. */
  durationMs: Schema.optional(NonNegativeInt),
});
export type OrchestrationV2PlanStep = typeof OrchestrationV2PlanStep.Type;

export const OrchestrationV2UserInputQuestion = Schema.Struct({
  id: TrimmedNonEmptyString,
  header: TrimmedNonEmptyString,
  question: TrimmedNonEmptyString,
  options: Schema.Array(
    Schema.Struct({
      label: TrimmedNonEmptyString,
      description: TrimmedNonEmptyString,
      value: Schema.optional(Schema.String),
      /** The asker's suggested choice, shown with a Recommended badge. */
      recommended: Schema.optional(Schema.Boolean),
    }),
  ),
  multiSelect: Schema.optional(Schema.Boolean),
  allowCustomAnswer: Schema.optional(Schema.Boolean),
  required: Schema.optional(Schema.Boolean),
});
export type OrchestrationV2UserInputQuestion = typeof OrchestrationV2UserInputQuestion.Type;

const OrchestrationV2PlanArtifactBaseFields = {
  id: PlanId,
  threadId: ThreadId,
  runId: Schema.NullOr(RunId),
  nodeId: NodeId,
  status: Schema.Literals(["draft", "active", "completed", "superseded"]),
  detailInTurnItem: Schema.optional(Schema.Literal(true)),
} as const;

export const OrchestrationV2PlanArtifact = Schema.Union([
  Schema.Struct({
    ...OrchestrationV2PlanArtifactBaseFields,
    kind: Schema.Literal("proposed_plan"),
    markdown: Schema.String,
  }),
  Schema.Struct({
    ...OrchestrationV2PlanArtifactBaseFields,
    kind: Schema.Literal("todo_list"),
    steps: Schema.Array(OrchestrationV2PlanStep),
    explanation: Schema.optional(Schema.String),
  }),
]);
export type OrchestrationV2PlanArtifact = typeof OrchestrationV2PlanArtifact.Type;

export const OrchestrationV2CheckpointFileSummary = Schema.Struct({
  path: TrimmedNonEmptyString,
  kind: TrimmedNonEmptyString,
  additions: NonNegativeInt,
  deletions: NonNegativeInt,
});
export type OrchestrationV2CheckpointFileSummary = typeof OrchestrationV2CheckpointFileSummary.Type;

export const OrchestrationV2Checkpoint = Schema.Struct({
  id: CheckpointId,
  threadId: ThreadId,
  scopeId: CheckpointScopeId,
  runId: Schema.NullOr(RunId),
  nodeId: NodeId,
  parentCheckpointId: Schema.NullOr(CheckpointId),
  ordinalWithinScope: NonNegativeInt,
  appRunOrdinal: Schema.NullOr(PositiveInt),
  ref: CheckpointRef,
  status: Schema.Literals(["ready", "missing", "error", "stale"]),
  files: Schema.Array(OrchestrationV2CheckpointFileSummary),
  capturedAt: Schema.DateTimeUtc,
  // Provenance stamped at capture. Older checkpoints carry none of these.
  /** The folder the snapshot staged; its diff runs there. */
  cwd: Schema.optional(TrimmedNonEmptyString),
  /** The repository root of `cwd`. Patch paths are relative to it, not to `cwd`. */
  repoRoot: Schema.optional(TrimmedNonEmptyString),
  /** The checked-out branch, or null when HEAD was detached. */
  branch: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  headOid: Schema.optional(TrimmedNonEmptyString),
  /** The machine whose server took the snapshot. */
  capturedOnEnvironmentId: Schema.optional(EnvironmentId),
  /** The folder was not a Git repository, so no snapshot could be taken. */
  notGitRepository: Schema.optional(Schema.Boolean),
});
export type OrchestrationV2Checkpoint = typeof OrchestrationV2Checkpoint.Type;

export const OrchestrationV2CheckpointRollbackRequest = Schema.Struct({
  scopeId: CheckpointScopeId,
  checkpointId: CheckpointId,
  requestedAt: Schema.DateTimeUtc,
});
export type OrchestrationV2CheckpointRollbackRequest =
  typeof OrchestrationV2CheckpointRollbackRequest.Type;

export class OrchestrationV2CheckpointUnavailableError extends Schema.TaggedError<OrchestrationV2CheckpointUnavailableError>()(
  "OrchestrationV2CheckpointUnavailableError",
  {
    threadId: ThreadId,
    target: Schema.String,
  },
) {
  override get message(): string {
    return `Rollback target ${this.target} is unavailable for thread ${this.threadId}.`;
  }
}

export const OrchestrationV2TurnItemStatus = Schema.Literals([
  "idle",
  "pending",
  "running",
  "waiting",
  "completed",
  "failed",
  "cancelled",
  "interrupted",
]);

export type OrchestrationV2TurnItemStatus = typeof OrchestrationV2TurnItemStatus.Type;

/**
 * Why an edit body is not an exact provider patch, or why there is none:
 * `input_snippet` was built from the tool input; `git_patch` is a git diff of
 * the whole file, so it may include changes this edit did not make;
 * `line_numbers_synthesized` got file headers and ranges the provider did not
 * report; `too_large_to_compute` and `overwrite_without_diff` carry no patch.
 * Carried as a string so a newer server's reason never fails an older client;
 * read it with `fileChangeDiffNote`.
 */
export const FILE_CHANGE_DIFF_NOTES = [
  "input_snippet",
  "git_patch",
  "line_numbers_synthesized",
  "too_large_to_compute",
  "overwrite_without_diff",
] as const;
export type OrchestrationV2FileChangeDiffNote = (typeof FILE_CHANGE_DIFF_NOTES)[number];

/** A known diff note, or undefined for none or one this build does not know. */
export function fileChangeDiffNote(
  value: string | undefined,
): OrchestrationV2FileChangeDiffNote | undefined {
  return (FILE_CHANGE_DIFF_NOTES as ReadonlyArray<string>).includes(value ?? "")
    ? (value as OrchestrationV2FileChangeDiffNote)
    : undefined;
}

/**
 * A file path exactly as the provider sent it. Leading and trailing spaces, including a
 * no-break space, can be part of a valid name, so a path is never trimmed; a blank path is
 * still refused.
 */
const ExactPathString = Schema.String.check(
  Schema.makeFilter((value: string) => value.trim().length > 0, {
    expected: "a non-blank path",
    toJsonSchema: () => [{ minLength: 1 }, true],
    arbitraryConstraint: { minLength: 1 },
  }),
);

/** One structured file operation reported by a provider inside a file_change item. */
export const OrchestrationV2FileChangeDetail = Schema.Struct({
  operation: TrimmedNonEmptyString,
  path: ExactPathString,
  oldPath: Schema.optional(ExactPathString),
  /** Exact provider patch for this operation, independent of the item's combined diff. */
  diffStr: Schema.optional(Schema.String),
  fileType: Schema.optional(TrimmedNonEmptyString),
  mimeType: Schema.optional(TrimmedNonEmptyString),
  /** Lines added and removed, from the provider or counted from the full patch. */
  additions: Schema.optional(NonNegativeInt),
  deletions: Schema.optional(NonNegativeInt),
  /** See FILE_CHANGE_DIFF_NOTES. */
  diffNote: Schema.optional(TrimmedNonEmptyString),
});
export type OrchestrationV2FileChangeDetail = typeof OrchestrationV2FileChangeDetail.Type;

/**
 * What a shell command did, as Codex typed it (`read`, `listFiles`, `search`,
 * `unknown`). The type stays a string so a newer kind decodes; clients treat
 * any kind they do not know as a plain command.
 */
export const OrchestrationV2CommandAction = Schema.Struct({
  type: TrimmedNonEmptyString,
  command: Schema.optional(Schema.String),
  name: Schema.optional(Schema.String),
  path: Schema.optional(Schema.String),
  query: Schema.optional(Schema.String),
});
export type OrchestrationV2CommandAction = typeof OrchestrationV2CommandAction.Type;

/**
 * What Persi cut from a tool item's body when it saved it: the item
 * keeps a head and a tail of each named field with a note between them. Old
 * clients ignore it and show the kept text as the output.
 */
export const OrchestrationV2TurnItemBodyCut = Schema.Struct({
  /** The cut fields, e.g. `output`, `input`, `diffStr`. */
  fields: Schema.Array(TrimmedNonEmptyString),
  /** UTF-8 bytes of the cut fields as the provider sent them, and as kept. */
  originalBytes: NonNegativeInt,
  keptBytes: NonNegativeInt,
  /** SHA-256 (hex) of the cut fields' original text, to tell whether a re-read matches. */
  sha256: Schema.optional(TrimmedNonEmptyString),
  /** `write-cap` when saved; a string so later reasons decode. */
  reason: TrimmedNonEmptyString,
});
export type OrchestrationV2TurnItemBodyCut = typeof OrchestrationV2TurnItemBodyCut.Type;

// Optional fields shared by the runtime and JSON item schemas below.
const OrchestrationV2FileChangeExtraFields = {
  bodyCut: Schema.optional(OrchestrationV2TurnItemBodyCut),
  /** Set on the wire when an edit body was withheld or cut; read it with getTurnItem. */
  diffOmitted: Schema.optional(Schema.Boolean),
  /** The user declined the change. Status stays `cancelled` for older clients. */
  declined: Schema.optional(Schema.Boolean),
  /** See FILE_CHANGE_DIFF_NOTES. */
  diffNote: Schema.optional(TrimmedNonEmptyString),
};

const OrchestrationV2CommandExtraFields = {
  bodyCut: Schema.optional(OrchestrationV2TurnItemBodyCut),
  /** Persi's ingestion kept only this many trailing characters of the output. */
  outputKeptTailChars: Schema.optional(NonNegativeInt),
  commandActions: Schema.optional(Schema.Array(OrchestrationV2CommandAction)),
  /** The user declined the command. Status stays `cancelled` for older clients. */
  declined: Schema.optional(Schema.Boolean),
  /** The skill this command read, stamped at ingest (1781). */
  skillUse: Schema.optional(SkillUseStamp),
};

const OrchestrationV2DynamicToolExtraFields = {
  bodyCut: Schema.optional(OrchestrationV2TurnItemBodyCut),
  /** Persi's ingestion kept only this many trailing characters of the output. */
  outputKeptTailChars: Schema.optional(NonNegativeInt),
  /** The skill this tool used, stamped at ingest (1781). */
  skillUse: Schema.optional(SkillUseStamp),
};

export const OrchestrationV2ProviderFailureClass = Schema.Literals([
  "usage_limit",
  "provider_error",
  "transport_error",
  "permission_error",
  "validation_error",
  "unknown",
]);
export type OrchestrationV2ProviderFailureClass = typeof OrchestrationV2ProviderFailureClass.Type;

const OrchestrationV2ProviderFailureMessage = TrimmedNonEmptyString.check(
  Schema.isMaxLength(4_096),
);
const OrchestrationV2ProviderFailureCode = TrimmedNonEmptyString.check(Schema.isMaxLength(128));

/**
 * Transport-safe failure information suitable for persistence and display.
 * Producers must redact credentials before constructing this value. The
 * schema bounds every provider-controlled string as a second line of defense.
 */
export const OrchestrationV2ProviderFailure = Schema.Struct({
  class: OrchestrationV2ProviderFailureClass,
  message: OrchestrationV2ProviderFailureMessage,
  code: Schema.NullOr(OrchestrationV2ProviderFailureCode),
  retryable: Schema.NullOr(Schema.Boolean),
  /** Reported reset time; absent when the provider cannot name one. */
  resetAt: Schema.optional(Schema.NullOr(IsoDateTime)),
});
export type OrchestrationV2ProviderFailure = typeof OrchestrationV2ProviderFailure.Type;

/**
 * Provider-reported retry progress. Some providers expose all fields (Claude),
 * while others only expose `willRetry` and encode counters in display text
 * (Codex), so the protocol-specific values remain nullable.
 */
export const OrchestrationV2ProviderRetry = Schema.Struct({
  attempt: PositiveInt,
  maxAttempts: Schema.NullOr(PositiveInt),
  retryDelayMs: Schema.NullOr(NonNegativeInt),
});
export type OrchestrationV2ProviderRetry = typeof OrchestrationV2ProviderRetry.Type;

export const OrchestrationV2ProviderThreadDisposition = Schema.Literals(["reusable", "broken"]);
export type OrchestrationV2ProviderThreadDisposition =
  typeof OrchestrationV2ProviderThreadDisposition.Type;

export const OrchestrationV2UserMessageInputIntent = Schema.Literals([
  "turn_start",
  "queued_turn",
  "steer",
  "promoted_queued_to_steer",
]);
export type OrchestrationV2UserMessageInputIntent =
  typeof OrchestrationV2UserMessageInputIntent.Type;

/**
 * Who stopped a run. `user` is a person's Stop (never resumed on its own);
 * `agent` an agent's tool call; `service_update` the server stopping work to
 * install an update, `delegated_cancel` a coordinator cancelling its worker.
 * Runs stopped for an update resume once the server is back.
 */
export const OrchestrationV2RunInterruptCause = Schema.Literals([
  "user",
  "agent",
  "service_update",
  "delegated_cancel",
]);
export type OrchestrationV2RunInterruptCause = typeof OrchestrationV2RunInterruptCause.Type;

/**
 * What an interrupted run's result says stopped it, from its Stop request's
 * cause: `null` when no request was recorded (the provider ended the turn).
 */
export function runInterruptResultMessage(cause: OrchestrationV2RunInterruptCause | null): string {
  switch (cause) {
    case "user":
      return "Stopped by the user";
    case "agent":
      return "Stopped by an agent";
    case "service_update":
      return "Stopped for the Persi update";
    case "delegated_cancel":
      return "Cancelled by its coordinator";
    case null:
      return "Run interrupted";
  }
}

/**
 * Before results recorded their cause, every one said this, whoever stopped
 * the run (updates included), so it is shown as no attribution at all.
 */
const LEGACY_RUN_INTERRUPT_RESULT_MESSAGE = "Run interrupted by user";

/** The detail an interrupted run's result shows, or null when it says nothing reliable. */
export function runInterruptResultDetail(item: {
  readonly message: string;
  readonly cause?: OrchestrationV2RunInterruptCause | undefined;
}): string | null {
  if (item.cause === undefined && item.message === LEGACY_RUN_INTERRUPT_RESULT_MESSAGE) return null;
  return item.message === "" ? null : item.message;
}

const OrchestrationV2TurnItemBaseFields = {
  toolNonExecutionKind: Schema.optional(Schema.String),
  toolSurface: Schema.optional(ToolActivitySurface),
  toolIcon: Schema.optional(ToolActivityIcon),
  toolSource: Schema.optional(ToolActivitySource),
  id: TurnItemId,
  threadId: ThreadId,
  runId: Schema.NullOr(RunId),
  nodeId: Schema.NullOr(NodeId),
  providerThreadId: Schema.NullOr(ProviderThreadId),
  providerTurnId: Schema.NullOr(ProviderTurnId),
  nativeItemRef: Schema.NullOr(OrchestrationV2ProviderRef),
  parentItemId: Schema.NullOr(TurnItemId),
  ordinal: NonNegativeInt,
  status: OrchestrationV2TurnItemStatus,
  title: Schema.NullOr(Schema.String),
  startedAt: Schema.NullOr(Schema.DateTimeUtc),
  completedAt: Schema.NullOr(Schema.DateTimeUtc),
  updatedAt: Schema.DateTimeUtc,
} as const;

export const OrchestrationV2FileSearchResult = Schema.Struct({
  fileName: TrimmedNonEmptyString,
  line: Schema.optional(PositiveInt),
  column: Schema.optional(PositiveInt),
  preview: Schema.optional(Schema.String),
});
export type OrchestrationV2FileSearchResult = typeof OrchestrationV2FileSearchResult.Type;

export const OrchestrationV2WebSearchResult = Schema.Struct({
  title: Schema.optional(Schema.String),
  url: Schema.optional(TrimmedNonEmptyString),
  snippet: Schema.optional(Schema.String),
});
export type OrchestrationV2WebSearchResult = typeof OrchestrationV2WebSearchResult.Type;

export const OrchestrationV2SecretRequestStatus = Schema.Literals([
  "pending",
  "saved",
  "declined",
  "cancelled",
]);
export type OrchestrationV2SecretRequestStatus = typeof OrchestrationV2SecretRequestStatus.Type;

/**
 * A secret an agent asked the user for. The value never passes through
 * orchestration: the item carries only what was asked and how it was answered.
 */
const OrchestrationV2SecretRequestFields = {
  type: Schema.Literal("secret_request"),
  label: TrimmedNonEmptyString,
  reason: Schema.String,
  placeholder: Schema.optional(Schema.String),
  secretStatus: OrchestrationV2SecretRequestStatus,
  /** Who answered, as the machine that holds the card derived it (1550); never client-set. */
  answeredBy: Schema.optional(CardAnswerProvenance),
} as const;

export const OrchestrationV2AccessRequestStatus = Schema.Literals([
  "pending",
  "allowed",
  "denied",
  "cancelled",
]);
export type OrchestrationV2AccessRequestStatus = typeof OrchestrationV2AccessRequestStatus.Type;

/**
 * Access an agent asked the user for: apps it wants to control, devices it
 * wants to drive. One answer covers every subject; an Allow carries its scope.
 */
const OrchestrationV2AccessRequestFields = {
  type: Schema.Literal("access_request"),
  /** What is asked, e.g. "Use System Settings and Activity Monitor". */
  accessTitle: TrimmedNonEmptyString,
  reason: Schema.String,
  subjects: Schema.Array(AccessRequestSubject).check(Schema.isMinLength(1)),
  accessStatus: OrchestrationV2AccessRequestStatus,
  accessScope: Schema.optional(AccessRequestScope),
  /** Who answered, as the machine that holds the card derived it (1550); never client-set. */
  answeredBy: Schema.optional(CardAnswerProvenance),
} as const;

export const OrchestrationV2TurnItem = Schema.Union([
  Schema.Struct({
    ...OrchestrationV2TurnItemBaseFields,
    type: Schema.Literal("notification"),
    ...OrchestrationV2Notification.fields,
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemBaseFields,
    ...OrchestrationV2CreationFields,
    type: Schema.Literal("user_message"),
    messageId: MessageId,
    scheduledTaskId: Schema.optional(ScheduledTaskId),
    senderThreadId: Schema.optional(ThreadId),
    inputIntent: OrchestrationV2UserMessageInputIntent,
    text: Schema.String,
    context: Schema.optional(OrchestrationMessageContext),
    attachments: Schema.Array(ChatAttachment),
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemBaseFields,
    type: Schema.Literal("assistant_message"),
    messageId: MessageId,
    text: Schema.String,
    attachments: Schema.optional(Schema.Array(ChatAttachment)),
    streaming: Schema.Boolean,
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemBaseFields,
    type: Schema.Literal("reasoning"),
    text: Schema.String,
    streaming: Schema.Boolean,
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemBaseFields,
    type: Schema.Literal("proposed_plan"),
    planId: PlanId,
    markdown: Schema.String,
    streaming: Schema.Boolean,
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemBaseFields,
    type: Schema.Literal("todo_list"),
    planId: PlanId,
    steps: Schema.Array(OrchestrationV2PlanStep),
    explanation: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemBaseFields,
    type: Schema.Literal("user_input_request"),
    requestId: RuntimeRequestId,
    questions: Schema.Array(OrchestrationV2UserInputQuestion),
    questionAnswer: Schema.optional(UserInputAttachmentAnswerPayload),
    responseMode: Schema.optional(Schema.Literal("message")),
    /** Who answered or dismissed it, as the machine that holds the card derived it (1550). */
    answeredBy: Schema.optional(CardAnswerProvenance),
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemBaseFields,
    type: Schema.Literal("file_change"),
    fileName: ExactPathString,
    additions: Schema.optional(NonNegativeInt),
    deletions: Schema.optional(NonNegativeInt),
    diffStr: Schema.optional(Schema.String),
    oldStr: Schema.optional(Schema.String),
    newStr: Schema.optional(Schema.String),
    changes: Schema.optional(Schema.Array(OrchestrationV2FileChangeDetail)),
    ...OrchestrationV2FileChangeExtraFields,
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemBaseFields,
    type: Schema.Literal("command_execution"),
    input: Schema.String,
    output: Schema.optional(Schema.String),
    /** Set on the wire when output was withheld; fetch it with getTurnItem. */
    outputOmitted: Schema.optional(Schema.Boolean),
    outputIndicatesFailure: Schema.optional(Schema.Boolean),
    exitCode: Schema.optional(Schema.Int),
    ...OrchestrationV2CommandExtraFields,
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemBaseFields,
    type: Schema.Literal("file_search"),
    pattern: Schema.optional(Schema.String),
    results: Schema.optional(Schema.Array(OrchestrationV2FileSearchResult)),
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemBaseFields,
    type: Schema.Literal("web_search"),
    patterns: Schema.optional(Schema.Array(Schema.String)),
    results: Schema.optional(Schema.Array(OrchestrationV2WebSearchResult)),
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemBaseFields,
    type: Schema.Literal("approval_request"),
    requestId: RuntimeRequestId,
    requestKind: ProviderRequestKind,
    prompt: Schema.optional(Schema.String),
    /** Provider file-write grant: null means explicitly absent; omitted means unknown. */
    grantRoot: Schema.optional(Schema.NullOr(Schema.String)),
    /** App requesting access, for mcp-elicitation approvals (#8058). */
    appName: Schema.optional(Schema.String),
    /** Approval choices advertised by the provider (#8058). */
    options: Schema.optional(Schema.Array(ProviderApprovalOption)),
    /** The form an MCP server asked the person to fill in (1481). */
    elicitation: Schema.optional(OrchestrationV2McpElicitation),
    /** Who answered, as the machine that holds the card derived it (1550); never client-set. */
    answeredBy: Schema.optional(CardAnswerProvenance),
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemBaseFields,
    type: Schema.Literal("checkpoint"),
    checkpointId: CheckpointId,
    scopeId: CheckpointScopeId,
    files: Schema.Array(OrchestrationV2CheckpointFileSummary),
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemBaseFields,
    type: Schema.Literal("run_interrupt_request"),
    message: Schema.String,
    /** Who asked; absent on older items, which count as the user's Stop. */
    cause: Schema.optional(OrchestrationV2RunInterruptCause),
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemBaseFields,
    type: Schema.Literal("run_interrupt_result"),
    message: Schema.String,
    /** Its request's cause; absent on older items, whose message is not reliable. */
    cause: Schema.optional(OrchestrationV2RunInterruptCause),
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemBaseFields,
    type: Schema.Literal("system_notice"),
    message: Schema.String,
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemBaseFields,
    type: Schema.Literal("error"),
    failure: OrchestrationV2ProviderFailure,
    retry: Schema.optional(OrchestrationV2ProviderRetry),
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemBaseFields,
    type: Schema.Literal("compaction"),
    driver: Schema.NullOr(ProviderDriverKind),
    summary: Schema.optional(Schema.String),
    beforeTokenCount: Schema.optional(NonNegativeInt),
    afterTokenCount: Schema.optional(NonNegativeInt),
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemBaseFields,
    type: Schema.Literal("handoff"),
    contextHandoffId: ContextHandoffId,
    fromProviderThreadIds: Schema.Array(ProviderThreadId),
    toProviderThreadId: ProviderThreadId,
    fromProviderInstanceIds: Schema.Array(ProviderInstanceId),
    toProviderInstanceId: ProviderInstanceId,
    // Model selections active on the covered source runs and the target
    // model, so timelines can label the handoff by model rather than by
    // provider instance id. Absent on items persisted before these fields.
    fromModelSelections: Schema.optional(Schema.Array(ModelSelection)),
    toModel: Schema.optional(Schema.String),
    strategy: Schema.Literals([
      "delta_since_target_last_seen",
      "fork_delta_summary",
      "full_thread_summary",
      "checkpoint_summary",
      "manual_context",
    ]),
    summary: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemBaseFields,
    type: Schema.Literal("fork"),
    source: Schema.Union([
      Schema.Struct({ type: Schema.Literal("run"), threadId: ThreadId, runId: RunId }),
      Schema.Struct({ type: Schema.Literal("node"), nodeId: NodeId }),
      Schema.Struct({
        type: Schema.Literal("provider_thread"),
        providerThreadId: ProviderThreadId,
        providerTurnId: Schema.optional(ProviderTurnId),
      }),
    ]),
    targetThreadId: ThreadId,
    providerThreadId: Schema.optional(ProviderThreadId),
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemBaseFields,
    type: Schema.Literal("thread_created"),
    targetThreadId: ThreadId,
    targetRunId: Schema.NullOr(RunId),
    targetProviderInstanceId: ProviderInstanceId,
    targetModel: TrimmedNonEmptyString,
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemBaseFields,
    ...OrchestrationV2SecretRequestFields,
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemBaseFields,
    ...OrchestrationV2AccessRequestFields,
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemBaseFields,
    type: Schema.Literal("subagent"),
    subagentId: NodeId,
    origin: Schema.Literals(["provider_native", "app_owned"]),
    driver: ProviderDriverKind,
    providerInstanceId: ProviderInstanceId,
    childThreadId: Schema.NullOr(ThreadId),
    prompt: Schema.String,
    progress: Schema.optional(Schema.String),
    result: Schema.NullOr(Schema.String),
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemBaseFields,
    type: Schema.Literal("dynamic_tool"),
    toolName: Schema.NullOr(TrimmedNonEmptyString),
    viewedImagePath: Schema.optional(TrimmedNonEmptyString),
    input: Schema.Unknown,
    output: Schema.optional(Schema.Unknown),
    /** Set on the wire when output was withheld; fetch it with getTurnItem. */
    outputOmitted: Schema.optional(Schema.Boolean),
    ...OrchestrationV2DynamicToolExtraFields,
  }),
]);
export type OrchestrationV2TurnItem = typeof OrchestrationV2TurnItem.Type;

/**
 * Turn item types grow over time, so clients decode them forward-compatibly:
 * an item whose type this build does not know is dropped from snapshots and
 * history instead of failing the thread. A known type that does not decode
 * still fails. Arrays of projected rows filter on the row's nested item.
 */
const isUnknownTurnItem = hasUnknownUnionTag(OrchestrationV2TurnItem.members, "type");

const turnItemArray = <Members extends ReadonlyArray<Schema.Top & { readonly fields: object }>>(
  union: Schema.Union<Members>,
) => ForwardCompatibleUnionArray(union.members, "type");

/** Projected rows whose nested item may be of a type this build does not know. */
const projectedTurnItemArray = <Row extends Schema.Top, Item extends Schema.Top>(
  row: Row,
  rowWithUnknownItem: Item,
) =>
  Schema.Array(rowWithUnknownItem).pipe(
    Schema.decodeTo(
      Schema.Array(Schema.toType(row)),
      SchemaTransformation.transform<ReadonlyArray<Row["Type"]>, ReadonlyArray<Item["Type"]>>({
        decode: (rows) =>
          rows.filter(
            (projected) => !isUnknownUnionMember((projected as { readonly item: unknown }).item),
          ) as ReadonlyArray<Row["Type"]>,
        encode: (rows) => rows,
      }),
    ),
  );

export const OrchestrationV2ProjectedTurnItem = Schema.Struct({
  position: NonNegativeInt,
  visibility: Schema.Literals(["local", "inherited", "synthetic"]),
  sourceThreadId: ThreadId,
  sourceItemId: TurnItemId,
  item: OrchestrationV2TurnItem,
});
export type OrchestrationV2ProjectedTurnItem = typeof OrchestrationV2ProjectedTurnItem.Type;

export const OrchestrationV2RawProviderEvent = Schema.Struct({
  id: RawEventId,
  driver: ProviderDriverKind,
  providerInstanceId: ProviderInstanceId,
  providerSessionId: ProviderSessionId,
  sequence: PositiveInt,
  direction: Schema.Literals(["incoming", "outgoing"]),
  messageKind: Schema.Literals(["request", "response", "notification", "error"]),
  method: Schema.NullOr(TrimmedNonEmptyString),
  jsonRpcId: Schema.NullOr(Schema.Union([Schema.String, Schema.Number])),
  payload: Schema.Unknown,
  observedAt: Schema.DateTimeUtc,
});
export type OrchestrationV2RawProviderEvent = typeof OrchestrationV2RawProviderEvent.Type;

const OrchestrationV2EventBase = Schema.Struct({
  id: EventId,
  threadId: ThreadId,
  runId: Schema.optional(RunId),
  nodeId: Schema.optional(NodeId),
  driver: Schema.optional(ProviderDriverKind),
  providerInstanceId: Schema.optional(ProviderInstanceId),
  rawEventId: Schema.optional(RawEventId),
  occurredAt: Schema.DateTimeUtc,
});

export const OrchestrationV2DomainEvent = Schema.Union([
  Schema.Struct({
    ...OrchestrationV2EventBase.fields,
    type: Schema.Literal("thread.created"),
    payload: OrchestrationV2AppThread,
  }),
  Schema.Struct({
    ...OrchestrationV2EventBase.fields,
    type: Schema.Literals([
      "thread.archived",
      "thread.unarchived",
      "thread.deleted",
      "thread.settled",
      "thread.unsettled",
      "thread.snoozed",
      "thread.unsnoozed",
      "thread.pinned",
      "thread.auto-settle-set",
      "thread.unpinned",
      "thread.pin-reordered",
      "thread.active-reordered",
      "thread.visited",
      "thread.marked-unread",
      "thread.metadata-updated",
      "thread.pull-request-synced",
      "thread.runtime-mode-updated",
      "thread.interaction-mode-updated",
      "thread.model-selection-updated",
      "thread.provider-switched",
    ]),
    payload: OrchestrationV2AppThread,
  }),
  Schema.Struct({
    ...OrchestrationV2EventBase.fields,
    type: Schema.Literal("run.created"),
    payload: OrchestrationV2Run,
  }),
  Schema.Struct({
    ...OrchestrationV2EventBase.fields,
    type: Schema.Literal("run.updated"),
    payload: OrchestrationV2Run,
  }),
  Schema.Struct({
    ...OrchestrationV2EventBase.fields,
    type: Schema.Literal("run.background-work-cancelled"),
    payload: OrchestrationV2RunBackgroundWorkCancelled,
  }),
  Schema.Struct({
    ...OrchestrationV2EventBase.fields,
    type: Schema.Literal("run.prompt-suggested"),
    payload: OrchestrationV2RunPromptSuggested,
  }),
  Schema.Struct({
    ...OrchestrationV2EventBase.fields,
    type: Schema.Literal("run-attempt.created"),
    payload: OrchestrationV2RunAttempt,
  }),
  Schema.Struct({
    ...OrchestrationV2EventBase.fields,
    type: Schema.Literal("run-attempt.updated"),
    payload: OrchestrationV2RunAttempt,
  }),
  Schema.Struct({
    ...OrchestrationV2EventBase.fields,
    type: Schema.Literal("node.updated"),
    payload: OrchestrationV2ExecutionNode,
  }),
  Schema.Struct({
    ...OrchestrationV2EventBase.fields,
    type: Schema.Literal("subagent.updated"),
    payload: OrchestrationV2Subagent,
  }),
  Schema.Struct({
    ...OrchestrationV2EventBase.fields,
    type: Schema.Literals(["provider-session.attached", "provider-session.updated"]),
    payload: OrchestrationV2ProviderSession,
  }),
  Schema.Struct({
    ...OrchestrationV2EventBase.fields,
    type: Schema.Literal("provider-session.detached"),
    payload: OrchestrationV2ProviderSessionDetached,
  }),
  Schema.Struct({
    ...OrchestrationV2EventBase.fields,
    type: Schema.Literal("provider-thread.updated"),
    payload: OrchestrationV2ProviderThread,
  }),
  Schema.Struct({
    ...OrchestrationV2EventBase.fields,
    type: Schema.Literal("provider-turn.updated"),
    payload: OrchestrationV2ProviderTurn,
  }),
  Schema.Struct({
    ...OrchestrationV2EventBase.fields,
    type: Schema.Literal("runtime-request.updated"),
    payload: OrchestrationV2RuntimeRequest,
  }),
  Schema.Struct({
    ...OrchestrationV2EventBase.fields,
    type: Schema.Literal("message.updated"),
    payload: OrchestrationV2ConversationMessage,
  }),
  Schema.Struct({
    ...OrchestrationV2EventBase.fields,
    type: Schema.Literal("turn-item.updated"),
    payload: OrchestrationV2TurnItem,
  }),
  Schema.Struct({
    ...OrchestrationV2EventBase.fields,
    type: Schema.Literal("plan.updated"),
    payload: OrchestrationV2PlanArtifact,
  }),
  Schema.Struct({
    ...OrchestrationV2EventBase.fields,
    type: Schema.Literal("checkpoint-scope.created"),
    payload: OrchestrationV2CheckpointScope,
  }),
  Schema.Struct({
    ...OrchestrationV2EventBase.fields,
    type: Schema.Literal("checkpoint.captured"),
    payload: OrchestrationV2Checkpoint,
  }),
  Schema.Struct({
    ...OrchestrationV2EventBase.fields,
    type: Schema.Literal("checkpoint.rollback-requested"),
    payload: OrchestrationV2CheckpointRollbackRequest,
  }),
  Schema.Struct({
    ...OrchestrationV2EventBase.fields,
    type: Schema.Literal("context-handoff.updated"),
    payload: OrchestrationV2ContextHandoff,
  }),
  Schema.Struct({
    ...OrchestrationV2EventBase.fields,
    type: Schema.Literal("context-transfer.created"),
    payload: OrchestrationV2ContextTransfer,
  }),
  Schema.Struct({
    ...OrchestrationV2EventBase.fields,
    type: Schema.Literal("context-transfer.updated"),
    payload: OrchestrationV2ContextTransfer,
  }),
]);
export type OrchestrationV2DomainEvent = typeof OrchestrationV2DomainEvent.Type;

export const OrchestrationV2ThreadProjection = Schema.Struct({
  thread: OrchestrationV2AppThread,
  runs: Schema.Array(OrchestrationV2Run),
  attempts: Schema.Array(OrchestrationV2RunAttempt),
  nodes: Schema.Array(OrchestrationV2ExecutionNode),
  subagents: Schema.Array(OrchestrationV2Subagent),
  providerSessions: Schema.Array(OrchestrationV2ProviderSession),
  providerThreads: Schema.Array(OrchestrationV2ProviderThread),
  providerTurns: Schema.Array(OrchestrationV2ProviderTurn),
  runtimeRequests: Schema.Array(OrchestrationV2RuntimeRequest),
  messages: Schema.Array(OrchestrationV2ConversationMessage),
  plans: Schema.Array(OrchestrationV2PlanArtifact),
  turnItems: turnItemArray(OrchestrationV2TurnItem),
  checkpointScopes: Schema.Array(OrchestrationV2CheckpointScope),
  checkpoints: Schema.Array(OrchestrationV2Checkpoint),
  contextHandoffs: Schema.Array(OrchestrationV2ContextHandoff),
  contextTransfers: Schema.Array(OrchestrationV2ContextTransfer),
  visibleTurnItems: projectedTurnItemArray(
    OrchestrationV2ProjectedTurnItem,
    OrchestrationV2ProjectedTurnItem.mapFields((fields) => ({
      ...fields,
      item: ForwardCompatibleUnion(OrchestrationV2TurnItem.members, "type"),
    })),
  ),
  updatedAt: Schema.DateTimeUtc,
});
export type OrchestrationV2ThreadProjection = typeof OrchestrationV2ThreadProjection.Type;

/**
 * What a running turn's newest unfinished step is: a shell command, a tool, a
 * subagent, a wait on another thread or on a delegated task.
 */
export const OrchestrationV2ActiveWorkKind = Schema.Literals([
  "command",
  "tool",
  "subagent",
  "thread",
  "task",
]);
export type OrchestrationV2ActiveWorkKind = typeof OrchestrationV2ActiveWorkKind.Type;

export const OrchestrationV2ShellThreadStatus = Schema.Union([
  Schema.Literal("idle"),
  OrchestrationV2RunStatus,
]);
export type OrchestrationV2ShellThreadStatus = typeof OrchestrationV2ShellThreadStatus.Type;

export const OrchestrationV2PendingRuntimeRequestSummary = Schema.Struct({
  id: RuntimeRequestId,
  kind: OrchestrationV2RuntimeRequest.fields.kind,
  createdAt: Schema.DateTimeUtc,
  /**
   * Original ask time of a card reopened by an update, when recorded.
   * Attention chronology compares it with settlement; without it the card
   * would look freshly asked (or never actionable) after every update.
   */
  reopenedFromAskedAt: Schema.optional(Schema.NullOr(Schema.String)),
  /** What a waiting access request asks for; absent for every other request. */
  access: Schema.optional(OrchestrationV2PendingAccessRequest),
  /**
   * A question card in a row's words ("MCP sign-in: Ship without it or I will
   * sign in once"), at most 160 characters. Absent for other requests and from
   * older servers, whose rows then say only "Answer needed".
   */
  prompt: Schema.optional(Schema.String),
  /**
   * True when a payment probe only reports an unreadable page (`Page unavailable`,
   * with no `Allow once` option). Real `Payment review` checkout cards never set this.
   */
  unreadablePage: Schema.optional(Schema.Boolean),
  /** True when this summary stands in for a pending `secret_request` turn item. */
  secretRequest: Schema.optional(Schema.Boolean),
});
export type OrchestrationV2PendingRuntimeRequestSummary =
  typeof OrchestrationV2PendingRuntimeRequestSummary.Type;

export const OrchestrationV2LatestVisibleMessageSummary = Schema.Struct({
  id: MessageId,
  role: OrchestrationV2ConversationMessage.fields.role,
  text: Schema.String,
  updatedAt: Schema.DateTimeUtc,
});
export type OrchestrationV2LatestVisibleMessageSummary =
  typeof OrchestrationV2LatestVisibleMessageSummary.Type;

/** A compact todo-list summary for thread rows: "3/5", the current step and the next. */
export const OrchestrationV2ThreadPlanProgress = Schema.Struct({
  completed: NonNegativeInt,
  total: NonNegativeInt,
  current: Schema.NullOr(Schema.String),
  next: Schema.NullOr(Schema.String),
});
export type OrchestrationV2ThreadPlanProgress = typeof OrchestrationV2ThreadPlanProgress.Type;

export const OrchestrationV2ThreadShell = Schema.Struct({
  reviewOf: Schema.optional(OrchestrationV2ReviewOf),
  /** Authoritative current and preferred models, independent of client drafts. */
  modelIdentity: Schema.optional(
    Schema.Struct({
      current: ModelSelection,
      preferred: Schema.NullOr(ModelSelection),
      kind: Schema.NullOr(Schema.Literals(["fallback", "running"])),
      /** The fallback dates from the launch (no room then), so no reset brings it back on its own. */
      launched: Schema.optional(Schema.Boolean),
      /** The usage pre-switch moved the idle thread before its limit; the way back follows room. */
      preswitched: Schema.optional(Schema.Boolean),
    }),
  ),
  ...OrchestrationV2CreationFields,
  id: ThreadId,
  projectId: ProjectId,
  title: Schema.String,
  providerInstanceId: ProviderInstanceId,
  modelSelection: ModelSelection,
  runtimeMode: RuntimeMode,
  interactionMode: ProviderInteractionMode,
  branch: Schema.NullOr(TrimmedNonEmptyString),
  worktreePath: Schema.NullOr(TrimmedNonEmptyString),
  /** Pull request the user linked to this thread (#8160). */
  linkedPullRequest: Schema.optional(Schema.NullOr(ThreadLinkedPullRequest)),
  pullRequests: Schema.optional(Schema.Array(ThreadPullRequestLink)),
  /** Pull request discovered from the thread's current branch. */
  branchPullRequest: Schema.optional(Schema.NullOr(ThreadLinkedPullRequest)),
  lineage: OrchestrationV2AppThreadLineage,
  forkedFrom: Schema.NullOr(OrchestrationV2AppThread.fields.forkedFrom),
  activeProviderThreadId: Schema.NullOr(ProviderThreadId),
  historyOrigin: Schema.optional(OrchestrationV2ThreadHistoryOrigin),
  continuationOrigin: OrchestrationV2AppThread.fields.continuationOrigin,
  origin: Schema.optional(OrchestrationV2ThreadOrigin),
  latestRunId: Schema.NullOr(RunId),
  latestRunRequestedAt: Schema.optional(Schema.NullOr(Schema.DateTimeUtc)),
  latestRunStartedAt: Schema.optional(Schema.NullOr(Schema.DateTimeUtc)),
  latestRunCompletedAt: Schema.optional(Schema.NullOr(Schema.DateTimeUtc)),
  activeRunId: Schema.NullOr(RunId),
  /**
   * orchestrationV2RunWorkStartedAt of the activity-owning run: a wake keeps
   * the start of the work it continues; request time while preparing.
   */
  activityRunStartedAt: Schema.optional(Schema.NullOr(Schema.DateTimeUtc)),
  activityRunStatus: Schema.optional(
    Schema.NullOr(Schema.Literals(["preparing", "starting", "running", "waiting"])),
  ),
  /**
   * The active run's latest provider activity: its newest item or subagent
   * change, or its start. Messages queued behind the run do not move it, so a
   * stalled turn stays stalled while other threads keep reporting to it.
   */
  activeRunActivityAt: Schema.optional(Schema.NullOr(Schema.DateTimeUtc)),
  /** The active run's newest unfinished command, tool or subagent. */
  activeWork: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        label: Schema.String,
        startedAt: Schema.DateTimeUtc,
        /** The thread a wait is on, so the UI can link it instead of calling it stalled. */
        waitThreadId: Schema.optional(Schema.String),
        /** What kind of step it is, so a summary can say it in words; absent from older servers. */
        kind: Schema.optional(OrchestrationV2ActiveWorkKind),
      }),
    ),
  ),
  status: OrchestrationV2ShellThreadStatus,
  lastError: Schema.optional(Schema.NullOr(Schema.String)),
  lastErrorClass: Schema.optional(Schema.NullOr(OrchestrationV2ProviderFailureClass)),
  usageLimitResetAt: Schema.optional(Schema.NullOr(IsoDateTime)),
  routing: Schema.optional(Schema.NullOr(TaskRoutingDecision)),
  pendingRuntimeRequest: Schema.NullOr(OrchestrationV2PendingRuntimeRequestSummary),
  latestVisibleMessage: Schema.NullOr(OrchestrationV2LatestVisibleMessageSummary),
  latestUserMessageAt: Schema.NullOr(Schema.DateTimeUtc),
  /**
   * The last message the user wrote. Wakes and agent messages also use the
   * user role, so they move latestUserMessageAt but not this.
   */
  latestUserAuthoredMessageAt: Schema.optional(Schema.NullOr(Schema.DateTimeUtc)),
  hasActionableProposedPlan: Schema.Boolean,
  /**
   * Where the agent's newest todo list stands (Claude TodoWrite, Codex plan
   * updates and the like). Omitted by servers that predate it and null when
   * the thread has no todo list.
   */
  planProgress: Schema.optional(Schema.NullOr(OrchestrationV2ThreadPlanProgress)),
  /**
   * The decision the thread's newest report with a Blockers part still asks
   * the person for. It stays through later turns until a report says none or
   * the person dismisses it. Null when none is open, and for a project
   * coordinator's blocker that links a thread: that thread holds the ask.
   */
  reportedBlocker: Schema.optional(Schema.NullOr(Schema.String)),
  /** Explicit dependency named by the latest report; never user attention. */
  reportedWait: Schema.optional(Schema.NullOr(Schema.String)),
  /**
   * Labels of the background work the latest run was left waiting on when a
   * restart or update ended it, while no later run has started. The thread is
   * stalled until something runs it again. Omitted by servers that predate it.
   */
  lostBackgroundWork: Schema.optional(Schema.Array(Schema.String)),
  /** Latest parent receipt for a provider-native child, even when parent detail is closed. */
  nativeSubagentStatus: Schema.optional(Schema.NullOr(OrchestrationV2Subagent.fields.status)),
  nativeSubagentCompletedAt: Schema.optional(Schema.NullOr(Schema.DateTimeUtc)),
  // Normalized post-settlement background work for sidebar Waiting pills.
  // Empty when the latest root run is still active or no pending work remains.
  pendingBackgroundTasks: Schema.optional(Schema.Array(OrchestrationV2PendingBackgroundTask)).pipe(
    Schema.withDecodingDefault(Effect.succeed([])),
  ),
  // Distinct provider instances that have owned a root provider thread here,
  // in first-use order, so lists can show where a handed-off thread has been.
  // Omitted by servers that predate it; decodes to [].
  providerInstanceHistory: Schema.optional(Schema.Array(ProviderInstanceId)).pipe(
    Schema.withDecodingDefault(Effect.succeed([])),
  ),
  /** Native goal on the active provider thread; omitted by servers without goals. */
  goal: Schema.optional(Schema.NullOr(OrchestrationV2ProviderGoal)),
  /**
   * Queued messages waiting in a held queue (after Stop, a restart or a provider
   * failure). They do not start until someone resumes or discards them, so lists
   * show the thread as waiting on the user. Omitted when none are held and by
   * servers that predate it.
   */
  heldQueuedCount: Schema.optional(NonNegativeInt),
  itemCount: NonNegativeInt,
  visibleItemCount: NonNegativeInt,
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
  archivedAt: Schema.NullOr(Schema.DateTimeUtc),
  settledOverride: Schema.NullOr(Schema.Literals(["settled", "active"])),
  settledAt: Schema.NullOr(Schema.DateTimeUtc),
  unsettledAt: Schema.optional(Schema.NullOr(Schema.DateTimeUtc)),
  /** Bounded projection of persisted lifecycleReceipt; omitted when absent or on older servers. */
  lifecycleSummary: Schema.optional(Schema.NullOr(ThreadLifecycleSummary)),
  snoozedUntil: Schema.optional(Schema.NullOr(Schema.DateTimeUtc)),
  snoozedAt: Schema.optional(Schema.NullOr(Schema.DateTimeUtc)),
  limitRecovery: Schema.optional(Schema.NullOr(OrchestrationV2LimitRecovery)),
  /** Omitted by servers that predate thread pinning. */
  pinnedAt: Schema.optional(Schema.NullOr(Schema.DateTimeUtc)),
  autoSettleDisabledAt: Schema.optional(Schema.NullOr(Schema.DateTimeUtc)),
  /** The thread's own advisor choice; absent or null follows the project. */
  advisorMode: Schema.optional(Schema.NullOr(ThreadAdvisorMode)),
  /** The thread's own adversarial review choice; absent or null follows the project. */
  reviewMode: Schema.optional(Schema.NullOr(ThreadReviewMode)),
  /** Set on a child that exists only to advise its parent; never changed. */
  purpose: Schema.optional(AdvisorTaskPurpose),
  /** Slot in the user-arranged pinned order; omitted by pre-reorder servers. */
  pinOrderKey: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  /** Slot in the user-arranged active order; omitted by pre-reorder servers. */
  activeOrderKey: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  /**
   * Omitted by servers that predate server-side visited tracking; clients fall
   * back to their local visited state when the field is absent.
   */
  lastVisitedAt: Schema.optional(Schema.NullOr(Schema.DateTimeUtc)),
  /** In-flight title regeneration marker; null/absent when no request is pending. */
  titleRegeneration: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        requestId: CommandId,
        startedAt: Schema.DateTimeUtc,
      }),
    ),
  ),
  /** Omitted by servers that predate moving threads between projects. */
  movedTo: Schema.optional(Schema.NullOr(OrchestrationV2ThreadProjectMoveLink)),
  movedFrom: Schema.optional(Schema.NullOr(OrchestrationV2ThreadProjectMoveLink)),
  /**
   * ownerMachineId, executionMachineId, executionState and friends. Omitted
   * when the serving machine owns and runs the thread, and by older servers;
   * read them through resolveThreadExecution.
   */
  ...ThreadExecutionSummaryFields,
  deletedAt: Schema.NullOr(Schema.DateTimeUtc),
});
export type OrchestrationV2ThreadShell = typeof OrchestrationV2ThreadShell.Type;

export const OrchestrationV2ThreadShellSnapshot = Schema.Struct({
  schemaVersion: PositiveInt,
  snapshotSequence: NonNegativeInt,
  threads: Schema.Array(OrchestrationV2ThreadShell),
  archivedThreads: Schema.Array(OrchestrationV2ThreadShell),
});
export type OrchestrationV2ThreadShellSnapshot = typeof OrchestrationV2ThreadShellSnapshot.Type;

export const OrchestrationV2ShellSnapshot = Schema.Struct({
  ...OrchestrationV2ThreadShellSnapshot.fields,
  projects: Schema.Array(OrchestrationProjectShell),
});
export type OrchestrationV2ShellSnapshot = typeof OrchestrationV2ShellSnapshot.Type;

export const OrchestrationV2ShellStreamItem = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("synchronized"),
  }),
  Schema.Struct({
    kind: Schema.Literal("snapshot"),
    snapshot: OrchestrationV2ShellSnapshot,
    /**
     * Workspace roots whose repository-identity resolution completed for this
     * enrichment refresh. Omitted on authoritative HTTP/initial WebSocket
     * snapshots. Older clients ignore the field.
     */
    resolvedRepositoryIdentityRoots: Schema.optionalKey(Schema.Array(Schema.String)),
  }),
  Schema.Struct({
    kind: Schema.Literal("project.updated"),
    sequence: NonNegativeInt,
    project: OrchestrationProjectShell,
  }),
  Schema.Struct({
    kind: Schema.Literal("project.removed"),
    sequence: NonNegativeInt,
    projectId: ProjectId,
  }),
  Schema.Struct({
    kind: Schema.Literal("thread.updated"),
    sequence: NonNegativeInt,
    location: Schema.Literals(["active", "archive"]),
    thread: OrchestrationV2ThreadShell,
    /**
     * Omitted nested-subagent ancestors restored atomically alongside a live
     * delta when subscribed in compact mode. Older clients never request
     * compact mode and never receive this field.
     */
    ancestors: Schema.optionalKey(Schema.Array(OrchestrationV2ThreadShell)),
  }),
  Schema.Struct({
    kind: Schema.Literal("thread.removed"),
    sequence: NonNegativeInt,
    location: Schema.Literals(["active", "archive"]),
    threadId: ThreadId,
  }),
]);
export type OrchestrationV2ShellStreamItem = typeof OrchestrationV2ShellStreamItem.Type;

export const OrchestrationV2StoredEvent = Schema.Struct({
  sequence: NonNegativeInt,
  commandId: Schema.NullOr(CommandId),
  event: OrchestrationV2DomainEvent,
});
export type OrchestrationV2StoredEvent = typeof OrchestrationV2StoredEvent.Type;

export const OrchestrationV2AppThreadJson = OrchestrationV2AppThread.mapFields((fields) => ({
  ...fields,
  createdAt: Schema.DateTimeUtcFromString,
  updatedAt: Schema.DateTimeUtcFromString,
  archivedAt: Schema.NullOr(Schema.DateTimeUtcFromString),
  settledAt: Schema.NullOr(Schema.DateTimeUtcFromString).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  unsettledAt: Schema.optional(Schema.NullOr(Schema.DateTimeUtcFromString)),
  snoozedUntil: Schema.optional(Schema.NullOr(Schema.DateTimeUtcFromString)),
  snoozedAt: Schema.optional(Schema.NullOr(Schema.DateTimeUtcFromString)),
  pinnedAt: Schema.optional(Schema.NullOr(Schema.DateTimeUtcFromString)),
  autoSettleDisabledAt: Schema.optional(Schema.NullOr(Schema.DateTimeUtcFromString)),
  reportBlockerDismissedAt: Schema.optional(Schema.NullOr(Schema.DateTimeUtcFromString)),
  lastVisitedAt: Schema.NullOr(Schema.DateTimeUtcFromString).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  titleRegeneration: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        requestId: CommandId,
        startedAt: Schema.DateTimeUtcFromString,
      }),
    ),
  ),
  fullAccessRaise: Schema.optional(OrchestrationV2FullAccessRaiseJson),
  deletedAt: Schema.NullOr(Schema.DateTimeUtcFromString),
}));
export type OrchestrationV2AppThreadJson = typeof OrchestrationV2AppThreadJson.Type;

export const OrchestrationV2RunJson = OrchestrationV2Run.mapFields((fields) => ({
  ...fields,
  requestedAt: Schema.DateTimeUtcFromString,
  startedAt: Schema.NullOr(Schema.DateTimeUtcFromString),
  completedAt: Schema.NullOr(Schema.DateTimeUtcFromString),
  workStartedAt: Schema.optional(Schema.DateTimeUtcFromString),
}));
export type OrchestrationV2RunJson = typeof OrchestrationV2RunJson.Type;

export const OrchestrationV2RunAttemptJson = OrchestrationV2RunAttempt.mapFields((fields) => ({
  ...fields,
  startedAt: Schema.NullOr(Schema.DateTimeUtcFromString),
  completedAt: Schema.NullOr(Schema.DateTimeUtcFromString),
}));
export type OrchestrationV2RunAttemptJson = typeof OrchestrationV2RunAttemptJson.Type;

export const OrchestrationV2ExecutionNodeJson = OrchestrationV2ExecutionNode.mapFields(
  (fields) => ({
    ...fields,
    startedAt: Schema.NullOr(Schema.DateTimeUtcFromString),
    completedAt: Schema.NullOr(Schema.DateTimeUtcFromString),
  }),
);
export type OrchestrationV2ExecutionNodeJson = typeof OrchestrationV2ExecutionNodeJson.Type;

export const OrchestrationV2SubagentJson = OrchestrationV2Subagent.mapFields((fields) => ({
  ...fields,
  startedAt: Schema.NullOr(Schema.DateTimeUtcFromString),
  completedAt: Schema.NullOr(Schema.DateTimeUtcFromString),
  updatedAt: Schema.DateTimeUtcFromString,
}));
export type OrchestrationV2SubagentJson = typeof OrchestrationV2SubagentJson.Type;

export const OrchestrationV2CheckpointScopeJson = OrchestrationV2CheckpointScope.mapFields(
  (fields) => ({
    ...fields,
    createdAt: Schema.DateTimeUtcFromString,
  }),
);
export type OrchestrationV2CheckpointScopeJson = typeof OrchestrationV2CheckpointScopeJson.Type;

export const OrchestrationV2ProviderSessionJson = OrchestrationV2ProviderSession.mapFields(
  (fields) => ({
    ...fields,
    createdAt: Schema.DateTimeUtcFromString,
    updatedAt: Schema.DateTimeUtcFromString,
  }),
);
export type OrchestrationV2ProviderSessionJson = typeof OrchestrationV2ProviderSessionJson.Type;

export const OrchestrationV2ProviderSessionDetachedJson =
  OrchestrationV2ProviderSessionDetached.mapFields((fields) => ({
    ...fields,
    detachedAt: Schema.DateTimeUtcFromString,
  }));
export type OrchestrationV2ProviderSessionDetachedJson =
  typeof OrchestrationV2ProviderSessionDetachedJson.Type;

export const OrchestrationV2ProviderThreadJson = OrchestrationV2ProviderThread.mapFields(
  (fields) => ({
    ...fields,
    createdAt: Schema.DateTimeUtcFromString,
    updatedAt: Schema.DateTimeUtcFromString,
  }),
);
export type OrchestrationV2ProviderThreadJson = typeof OrchestrationV2ProviderThreadJson.Type;

export const OrchestrationV2ContextHandoffJson = OrchestrationV2ContextHandoff.mapFields(
  (fields) => ({
    ...fields,
    createdAt: Schema.DateTimeUtcFromString,
    updatedAt: Schema.DateTimeUtcFromString,
  }),
);
export type OrchestrationV2ContextHandoffJson = typeof OrchestrationV2ContextHandoffJson.Type;

export const OrchestrationV2ContextTransferJson = OrchestrationV2ContextTransfer.mapFields(
  (fields) => ({
    ...fields,
    createdAt: Schema.DateTimeUtcFromString,
    updatedAt: Schema.DateTimeUtcFromString,
    consumedAt: Schema.NullOr(Schema.DateTimeUtcFromString),
  }),
);
export type OrchestrationV2ContextTransferJson = typeof OrchestrationV2ContextTransferJson.Type;

export const OrchestrationV2ProviderTurnJson = OrchestrationV2ProviderTurn.mapFields((fields) => ({
  ...fields,
  startedAt: Schema.NullOr(Schema.DateTimeUtcFromString),
  completedAt: Schema.NullOr(Schema.DateTimeUtcFromString),
}));
export type OrchestrationV2ProviderTurnJson = typeof OrchestrationV2ProviderTurnJson.Type;

export const OrchestrationV2RuntimeRequestJson = OrchestrationV2RuntimeRequest.mapFields(
  (fields) => ({
    ...fields,
    createdAt: Schema.DateTimeUtcFromString,
    resolvedAt: Schema.NullOr(Schema.DateTimeUtcFromString),
  }),
);
export type OrchestrationV2RuntimeRequestJson = typeof OrchestrationV2RuntimeRequestJson.Type;

export const OrchestrationV2ConversationMessageJson = OrchestrationV2ConversationMessage.mapFields(
  (fields) => ({
    ...fields,
    createdAt: Schema.DateTimeUtcFromString,
    updatedAt: Schema.DateTimeUtcFromString,
  }),
);
export type OrchestrationV2ConversationMessageJson =
  typeof OrchestrationV2ConversationMessageJson.Type;

export const OrchestrationV2CheckpointJson = OrchestrationV2Checkpoint.mapFields((fields) => ({
  ...fields,
  capturedAt: Schema.DateTimeUtcFromString,
}));
export type OrchestrationV2CheckpointJson = typeof OrchestrationV2CheckpointJson.Type;

export const OrchestrationV2CheckpointRollbackRequestJson =
  OrchestrationV2CheckpointRollbackRequest.mapFields((fields) => ({
    ...fields,
    requestedAt: Schema.DateTimeUtcFromString,
  }));

const OrchestrationV2TurnItemJsonBaseFields = {
  ...OrchestrationV2TurnItemBaseFields,
  startedAt: Schema.NullOr(Schema.DateTimeUtcFromString),
  completedAt: Schema.NullOr(Schema.DateTimeUtcFromString),
  updatedAt: Schema.DateTimeUtcFromString,
} as const;

export const OrchestrationV2TurnItemJson = Schema.Union([
  Schema.Struct({
    ...OrchestrationV2TurnItemJsonBaseFields,
    type: Schema.Literal("notification"),
    ...OrchestrationV2Notification.fields,
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemJsonBaseFields,
    ...OrchestrationV2CreationFields,
    type: Schema.Literal("user_message"),
    messageId: MessageId,
    scheduledTaskId: Schema.optional(ScheduledTaskId),
    senderThreadId: Schema.optional(ThreadId),
    inputIntent: OrchestrationV2UserMessageInputIntent,
    text: Schema.String,
    context: Schema.optional(OrchestrationMessageContext),
    attachments: Schema.Array(ChatAttachment),
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemJsonBaseFields,
    type: Schema.Literal("assistant_message"),
    messageId: MessageId,
    text: Schema.String,
    attachments: Schema.optional(Schema.Array(ChatAttachment)),
    streaming: Schema.Boolean,
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemJsonBaseFields,
    type: Schema.Literal("reasoning"),
    text: Schema.String,
    streaming: Schema.Boolean,
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemJsonBaseFields,
    type: Schema.Literal("proposed_plan"),
    planId: PlanId,
    markdown: Schema.String,
    streaming: Schema.Boolean,
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemJsonBaseFields,
    type: Schema.Literal("todo_list"),
    planId: PlanId,
    steps: Schema.Array(OrchestrationV2PlanStep),
    explanation: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemJsonBaseFields,
    type: Schema.Literal("user_input_request"),
    requestId: RuntimeRequestId,
    questions: Schema.Array(OrchestrationV2UserInputQuestion),
    questionAnswer: Schema.optional(UserInputAttachmentAnswerPayload),
    responseMode: Schema.optional(Schema.Literal("message")),
    /** Who answered or dismissed it, as the machine that holds the card derived it (1550). */
    answeredBy: Schema.optional(CardAnswerProvenance),
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemJsonBaseFields,
    type: Schema.Literal("file_change"),
    fileName: ExactPathString,
    additions: Schema.optional(NonNegativeInt),
    deletions: Schema.optional(NonNegativeInt),
    diffStr: Schema.optional(Schema.String),
    oldStr: Schema.optional(Schema.String),
    newStr: Schema.optional(Schema.String),
    changes: Schema.optional(Schema.Array(OrchestrationV2FileChangeDetail)),
    ...OrchestrationV2FileChangeExtraFields,
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemJsonBaseFields,
    type: Schema.Literal("command_execution"),
    input: Schema.String,
    output: Schema.optional(Schema.String),
    /** Set on the wire when output was withheld; fetch it with getTurnItem. */
    outputOmitted: Schema.optional(Schema.Boolean),
    outputIndicatesFailure: Schema.optional(Schema.Boolean),
    exitCode: Schema.optional(Schema.Int),
    ...OrchestrationV2CommandExtraFields,
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemJsonBaseFields,
    type: Schema.Literal("file_search"),
    pattern: Schema.optional(Schema.String),
    results: Schema.optional(Schema.Array(OrchestrationV2FileSearchResult)),
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemJsonBaseFields,
    type: Schema.Literal("web_search"),
    patterns: Schema.optional(Schema.Array(Schema.String)),
    results: Schema.optional(Schema.Array(OrchestrationV2WebSearchResult)),
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemJsonBaseFields,
    type: Schema.Literal("approval_request"),
    requestId: RuntimeRequestId,
    requestKind: ProviderRequestKind,
    prompt: Schema.optional(Schema.String),
    /** Provider file-write grant: null means explicitly absent; omitted means unknown. */
    grantRoot: Schema.optional(Schema.NullOr(Schema.String)),
    /** App requesting access, for mcp-elicitation approvals (#8058). */
    appName: Schema.optional(Schema.String),
    /** Approval choices advertised by the provider (#8058). */
    options: Schema.optional(Schema.Array(ProviderApprovalOption)),
    /** The form an MCP server asked the person to fill in (1481). */
    elicitation: Schema.optional(OrchestrationV2McpElicitation),
    /** Who answered, as the machine that holds the card derived it (1550); never client-set. */
    answeredBy: Schema.optional(CardAnswerProvenance),
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemJsonBaseFields,
    type: Schema.Literal("checkpoint"),
    checkpointId: CheckpointId,
    scopeId: CheckpointScopeId,
    files: Schema.Array(OrchestrationV2CheckpointFileSummary),
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemJsonBaseFields,
    type: Schema.Literal("run_interrupt_request"),
    message: Schema.String,
    /** Who asked; absent on older items, which count as the user's Stop. */
    cause: Schema.optional(OrchestrationV2RunInterruptCause),
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemJsonBaseFields,
    type: Schema.Literal("run_interrupt_result"),
    message: Schema.String,
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemJsonBaseFields,
    type: Schema.Literal("system_notice"),
    message: Schema.String,
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemJsonBaseFields,
    type: Schema.Literal("error"),
    failure: OrchestrationV2ProviderFailure,
    retry: Schema.optional(OrchestrationV2ProviderRetry),
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemJsonBaseFields,
    type: Schema.Literal("compaction"),
    driver: Schema.NullOr(ProviderDriverKind),
    summary: Schema.optional(Schema.String),
    beforeTokenCount: Schema.optional(NonNegativeInt),
    afterTokenCount: Schema.optional(NonNegativeInt),
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemJsonBaseFields,
    type: Schema.Literal("handoff"),
    contextHandoffId: ContextHandoffId,
    fromProviderThreadIds: Schema.Array(ProviderThreadId),
    toProviderThreadId: ProviderThreadId,
    fromProviderInstanceIds: Schema.Array(ProviderInstanceId),
    toProviderInstanceId: ProviderInstanceId,
    fromModelSelections: Schema.optional(Schema.Array(ModelSelection)),
    toModel: Schema.optional(Schema.String),
    strategy: Schema.Literals([
      "delta_since_target_last_seen",
      "fork_delta_summary",
      "full_thread_summary",
      "checkpoint_summary",
      "manual_context",
    ]),
    summary: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemJsonBaseFields,
    type: Schema.Literal("fork"),
    source: Schema.Union([
      Schema.Struct({ type: Schema.Literal("run"), threadId: ThreadId, runId: RunId }),
      Schema.Struct({ type: Schema.Literal("node"), nodeId: NodeId }),
      Schema.Struct({
        type: Schema.Literal("provider_thread"),
        providerThreadId: ProviderThreadId,
        providerTurnId: Schema.optional(ProviderTurnId),
      }),
    ]),
    targetThreadId: ThreadId,
    providerThreadId: Schema.optional(ProviderThreadId),
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemJsonBaseFields,
    type: Schema.Literal("thread_created"),
    targetThreadId: ThreadId,
    targetRunId: Schema.NullOr(RunId),
    targetProviderInstanceId: ProviderInstanceId,
    targetModel: TrimmedNonEmptyString,
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemJsonBaseFields,
    ...OrchestrationV2SecretRequestFields,
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemJsonBaseFields,
    ...OrchestrationV2AccessRequestFields,
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemJsonBaseFields,
    type: Schema.Literal("subagent"),
    subagentId: NodeId,
    origin: Schema.Literals(["provider_native", "app_owned"]),
    driver: ProviderDriverKind,
    providerInstanceId: ProviderInstanceId,
    childThreadId: Schema.NullOr(ThreadId),
    prompt: Schema.String,
    progress: Schema.optional(Schema.String),
    result: Schema.NullOr(Schema.String),
  }),
  Schema.Struct({
    ...OrchestrationV2TurnItemJsonBaseFields,
    type: Schema.Literal("dynamic_tool"),
    toolName: Schema.NullOr(TrimmedNonEmptyString),
    viewedImagePath: Schema.optional(TrimmedNonEmptyString),
    input: Schema.Unknown,
    output: Schema.optional(Schema.Unknown),
    /** Set on the wire when output was withheld; fetch it with getTurnItem. */
    outputOmitted: Schema.optional(Schema.Boolean),
    ...OrchestrationV2DynamicToolExtraFields,
  }),
]);
export type OrchestrationV2TurnItemJson = typeof OrchestrationV2TurnItemJson.Type;

export const OrchestrationV2ProjectedTurnItemJson = OrchestrationV2ProjectedTurnItem.mapFields(
  (fields) => ({
    ...fields,
    item: OrchestrationV2TurnItemJson,
  }),
);
export type OrchestrationV2ProjectedTurnItemJson = typeof OrchestrationV2ProjectedTurnItemJson.Type;

export const OrchestrationV2ThreadProjectionJson = OrchestrationV2ThreadProjection.mapFields(
  (fields) => ({
    ...fields,
    thread: OrchestrationV2AppThreadJson,
    runs: Schema.Array(OrchestrationV2RunJson),
    attempts: Schema.Array(OrchestrationV2RunAttemptJson),
    nodes: Schema.Array(OrchestrationV2ExecutionNodeJson),
    subagents: Schema.Array(OrchestrationV2SubagentJson),
    providerSessions: Schema.Array(OrchestrationV2ProviderSessionJson),
    providerThreads: Schema.Array(OrchestrationV2ProviderThreadJson),
    providerTurns: Schema.Array(OrchestrationV2ProviderTurnJson),
    runtimeRequests: Schema.Array(OrchestrationV2RuntimeRequestJson),
    messages: Schema.Array(OrchestrationV2ConversationMessageJson),
    plans: Schema.Array(OrchestrationV2PlanArtifact),
    turnItems: turnItemArray(OrchestrationV2TurnItemJson),
    checkpointScopes: Schema.Array(OrchestrationV2CheckpointScopeJson),
    checkpoints: Schema.Array(OrchestrationV2CheckpointJson),
    contextHandoffs: Schema.Array(OrchestrationV2ContextHandoffJson),
    contextTransfers: Schema.Array(OrchestrationV2ContextTransferJson),
    visibleTurnItems: projectedTurnItemArray(
      OrchestrationV2ProjectedTurnItemJson,
      OrchestrationV2ProjectedTurnItemJson.mapFields((fields) => ({
        ...fields,
        item: ForwardCompatibleUnion(OrchestrationV2TurnItemJson.members, "type"),
      })),
    ),
    updatedAt: Schema.DateTimeUtcFromString,
  }),
);
export type OrchestrationV2ThreadProjectionJson = typeof OrchestrationV2ThreadProjectionJson.Type;

export const OrchestrationV2PendingRuntimeRequestSummaryJson =
  OrchestrationV2PendingRuntimeRequestSummary.mapFields((fields) => ({
    ...fields,
    createdAt: Schema.DateTimeUtcFromString,
  }));
export type OrchestrationV2PendingRuntimeRequestSummaryJson =
  typeof OrchestrationV2PendingRuntimeRequestSummaryJson.Type;

export const OrchestrationV2LatestVisibleMessageSummaryJson =
  OrchestrationV2LatestVisibleMessageSummary.mapFields((fields) => ({
    ...fields,
    updatedAt: Schema.DateTimeUtcFromString,
  }));
export type OrchestrationV2LatestVisibleMessageSummaryJson =
  typeof OrchestrationV2LatestVisibleMessageSummaryJson.Type;

export const OrchestrationV2ThreadShellJson = OrchestrationV2ThreadShell.mapFields((fields) => ({
  ...fields,
  latestRunRequestedAt: Schema.optional(Schema.NullOr(Schema.DateTimeUtcFromString)),
  latestRunStartedAt: Schema.optional(Schema.NullOr(Schema.DateTimeUtcFromString)),
  latestRunCompletedAt: Schema.optional(Schema.NullOr(Schema.DateTimeUtcFromString)),
  activityRunStartedAt: Schema.optional(Schema.NullOr(Schema.DateTimeUtcFromString)),
  activeRunActivityAt: Schema.optional(Schema.NullOr(Schema.DateTimeUtcFromString)),
  activeWork: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        label: Schema.String,
        startedAt: Schema.DateTimeUtcFromString,
        waitThreadId: Schema.optional(Schema.String),
        kind: Schema.optional(OrchestrationV2ActiveWorkKind),
      }),
    ),
  ),
  pendingRuntimeRequest: Schema.NullOr(OrchestrationV2PendingRuntimeRequestSummaryJson),
  latestVisibleMessage: Schema.NullOr(OrchestrationV2LatestVisibleMessageSummaryJson),
  nativeSubagentCompletedAt: Schema.optional(Schema.NullOr(Schema.DateTimeUtcFromString)),
  latestUserMessageAt: Schema.NullOr(Schema.DateTimeUtcFromString),
  latestUserAuthoredMessageAt: Schema.optional(Schema.NullOr(Schema.DateTimeUtcFromString)),
  createdAt: Schema.DateTimeUtcFromString,
  updatedAt: Schema.DateTimeUtcFromString,
  archivedAt: Schema.NullOr(Schema.DateTimeUtcFromString),
  settledAt: Schema.NullOr(Schema.DateTimeUtcFromString),
  unsettledAt: Schema.optional(Schema.NullOr(Schema.DateTimeUtcFromString)),
  snoozedUntil: Schema.optional(Schema.NullOr(Schema.DateTimeUtcFromString)),
  snoozedAt: Schema.optional(Schema.NullOr(Schema.DateTimeUtcFromString)),
  pinnedAt: Schema.optional(Schema.NullOr(Schema.DateTimeUtcFromString)),
  autoSettleDisabledAt: Schema.optional(Schema.NullOr(Schema.DateTimeUtcFromString)),
  lastVisitedAt: Schema.optional(Schema.NullOr(Schema.DateTimeUtcFromString)),
  titleRegeneration: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        requestId: CommandId,
        startedAt: Schema.DateTimeUtcFromString,
      }),
    ),
  ),
  deletedAt: Schema.NullOr(Schema.DateTimeUtcFromString),
}));
export type OrchestrationV2ThreadShellJson = typeof OrchestrationV2ThreadShellJson.Type;

export const OrchestrationV2ShellSnapshotJson = OrchestrationV2ShellSnapshot.mapFields(
  (fields) => ({
    ...fields,
    threads: Schema.Array(OrchestrationV2ThreadShellJson),
    archivedThreads: Schema.Array(OrchestrationV2ThreadShellJson),
  }),
);
export type OrchestrationV2ShellSnapshotJson = typeof OrchestrationV2ShellSnapshotJson.Type;

const OrchestrationV2JsonEventBaseFields = {
  ...OrchestrationV2EventBase.fields,
  occurredAt: Schema.DateTimeUtcFromString,
} as const;

export const OrchestrationV2RawProviderEventJson = OrchestrationV2RawProviderEvent.mapFields(
  (fields) => ({
    ...fields,
    observedAt: Schema.DateTimeUtcFromString,
  }),
);
export type OrchestrationV2RawProviderEventJson = typeof OrchestrationV2RawProviderEventJson.Type;

export const OrchestrationV2DomainEventJson = Schema.Union([
  Schema.Struct({
    ...OrchestrationV2JsonEventBaseFields,
    type: Schema.Literal("thread.created"),
    payload: OrchestrationV2AppThreadJson,
  }),
  Schema.Struct({
    ...OrchestrationV2JsonEventBaseFields,
    type: Schema.Literals([
      "thread.archived",
      "thread.unarchived",
      "thread.deleted",
      "thread.settled",
      "thread.unsettled",
      "thread.snoozed",
      "thread.unsnoozed",
      "thread.pinned",
      "thread.auto-settle-set",
      "thread.unpinned",
      "thread.pin-reordered",
      "thread.active-reordered",
      "thread.visited",
      "thread.marked-unread",
      "thread.pull-request-synced",
      "thread.metadata-updated",
      "thread.runtime-mode-updated",
      "thread.interaction-mode-updated",
      "thread.model-selection-updated",
      "thread.provider-switched",
    ]),
    payload: OrchestrationV2AppThreadJson,
  }),
  Schema.Struct({
    ...OrchestrationV2JsonEventBaseFields,
    type: Schema.Literal("run.created"),
    payload: OrchestrationV2RunJson,
  }),
  Schema.Struct({
    ...OrchestrationV2JsonEventBaseFields,
    type: Schema.Literal("run.updated"),
    payload: OrchestrationV2RunJson,
  }),
  Schema.Struct({
    ...OrchestrationV2JsonEventBaseFields,
    type: Schema.Literal("run.background-work-cancelled"),
    payload: OrchestrationV2RunBackgroundWorkCancelled,
  }),
  Schema.Struct({
    ...OrchestrationV2JsonEventBaseFields,
    type: Schema.Literal("run.prompt-suggested"),
    payload: OrchestrationV2RunPromptSuggested,
  }),
  Schema.Struct({
    ...OrchestrationV2JsonEventBaseFields,
    type: Schema.Literal("run-attempt.created"),
    payload: OrchestrationV2RunAttemptJson,
  }),
  Schema.Struct({
    ...OrchestrationV2JsonEventBaseFields,
    type: Schema.Literal("run-attempt.updated"),
    payload: OrchestrationV2RunAttemptJson,
  }),
  Schema.Struct({
    ...OrchestrationV2JsonEventBaseFields,
    type: Schema.Literal("node.updated"),
    payload: OrchestrationV2ExecutionNodeJson,
  }),
  Schema.Struct({
    ...OrchestrationV2JsonEventBaseFields,
    type: Schema.Literal("subagent.updated"),
    payload: OrchestrationV2SubagentJson,
  }),
  Schema.Struct({
    ...OrchestrationV2JsonEventBaseFields,
    type: Schema.Literals(["provider-session.attached", "provider-session.updated"]),
    payload: OrchestrationV2ProviderSessionJson,
  }),
  Schema.Struct({
    ...OrchestrationV2JsonEventBaseFields,
    type: Schema.Literal("provider-session.detached"),
    payload: OrchestrationV2ProviderSessionDetachedJson,
  }),
  Schema.Struct({
    ...OrchestrationV2JsonEventBaseFields,
    type: Schema.Literal("provider-thread.updated"),
    payload: OrchestrationV2ProviderThreadJson,
  }),
  Schema.Struct({
    ...OrchestrationV2JsonEventBaseFields,
    type: Schema.Literal("provider-turn.updated"),
    payload: OrchestrationV2ProviderTurnJson,
  }),
  Schema.Struct({
    ...OrchestrationV2JsonEventBaseFields,
    type: Schema.Literal("runtime-request.updated"),
    payload: OrchestrationV2RuntimeRequestJson,
  }),
  Schema.Struct({
    ...OrchestrationV2JsonEventBaseFields,
    type: Schema.Literal("message.updated"),
    payload: OrchestrationV2ConversationMessageJson,
  }),
  Schema.Struct({
    ...OrchestrationV2JsonEventBaseFields,
    type: Schema.Literal("turn-item.updated"),
    payload: OrchestrationV2TurnItemJson,
  }),
  Schema.Struct({
    ...OrchestrationV2JsonEventBaseFields,
    type: Schema.Literal("plan.updated"),
    payload: OrchestrationV2PlanArtifact,
  }),
  Schema.Struct({
    ...OrchestrationV2JsonEventBaseFields,
    type: Schema.Literal("checkpoint-scope.created"),
    payload: OrchestrationV2CheckpointScopeJson,
  }),
  Schema.Struct({
    ...OrchestrationV2JsonEventBaseFields,
    type: Schema.Literal("checkpoint.captured"),
    payload: OrchestrationV2CheckpointJson,
  }),
  Schema.Struct({
    ...OrchestrationV2JsonEventBaseFields,
    type: Schema.Literal("checkpoint.rollback-requested"),
    payload: OrchestrationV2CheckpointRollbackRequestJson,
  }),
  Schema.Struct({
    ...OrchestrationV2JsonEventBaseFields,
    type: Schema.Literal("context-handoff.updated"),
    payload: OrchestrationV2ContextHandoffJson,
  }),
  Schema.Struct({
    ...OrchestrationV2JsonEventBaseFields,
    type: Schema.Literal("context-transfer.created"),
    payload: OrchestrationV2ContextTransferJson,
  }),
  Schema.Struct({
    ...OrchestrationV2JsonEventBaseFields,
    type: Schema.Literal("context-transfer.updated"),
    payload: OrchestrationV2ContextTransferJson,
  }),
]);
export type OrchestrationV2DomainEventJson = typeof OrchestrationV2DomainEventJson.Type;

export const OrchestrationV2StoredEventJson = Schema.Struct({
  sequence: NonNegativeInt,
  commandId: Schema.NullOr(CommandId),
  event: OrchestrationV2DomainEventJson,
});
export type OrchestrationV2StoredEventJson = typeof OrchestrationV2StoredEventJson.Type;

export const OrchestrationV2Command = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("thread.create"),
    ...OrchestrationV2CreationFields,
    commandId: CommandId,
    threadId: ThreadId,
    projectId: ProjectId,
    title: TrimmedNonEmptyString,
    modelSelection: ModelSelection,
    runtimeMode: RuntimeMode,
    interactionMode: ProviderInteractionMode,
    branch: Schema.NullOr(TrimmedNonEmptyString),
    worktreePath: Schema.NullOr(TrimmedNonEmptyString),
    routing: Schema.optional(TaskRoutingDecision),
    /** The model the new thread stands in for: its launch moved off it because it had no room. */
    launchFallbackFrom: Schema.optional(Schema.NullOr(ModelSelection)),
    importedNativeThread: Schema.optional(
      Schema.Struct({
        ref: Schema.Struct({
          driver: ProviderDriverKind,
          nativeId: TrimmedNonEmptyString,
          strength: Schema.Literal("strong"),
        }),
        metadata: Schema.optional(OrchestrationV2ProviderThreadNativeMetadata),
      }),
    ),
  }),
  Schema.Struct({
    type: Schema.Literal("thread.archive"),
    commandId: CommandId,
    threadId: ThreadId,
    /** Server lifecycle sweep: conditionally archive without stopping or cleaning resources. */
    inactive: Schema.optional(
      Schema.Struct({
        expectedUpdatedAt: Schema.DateTimeUtc,
        /** Absent is the inactivity rule; overflow is the project's live-thread cap. */
        reason: Schema.optional(Schema.Literal("overflow")),
      }),
    ),
  }),
  Schema.Struct({
    type: Schema.Literal("thread.unarchive"),
    commandId: CommandId,
    threadId: ThreadId,
  }),
  Schema.Struct({
    type: Schema.Literal("thread.delete"),
    commandId: CommandId,
    threadId: ThreadId,
  }),
  Schema.Struct({
    type: Schema.Literal("thread.settle"),
    commandId: CommandId,
    threadId: ThreadId,
    settledAt: Schema.optional(Schema.DateTimeUtc),
    /** A short closing note, such as where the work landed. */
    note: Schema.optional(OrchestrationV2ThreadSettledNote),
  }),
  /**
   * Server-internal settlement (#8600): dispatched by the settlement sweep,
   * never by clients. Rejected when the thread changed after `snapshotAt` or
   * carries any explicit settled override, so automatic settlement can never
   * race a user action or clobber an explicit un-settle.
   */
  Schema.Struct({
    type: Schema.Literal("thread.auto-settle"),
    commandId: CommandId,
    threadId: ThreadId,
    snapshotAt: Schema.DateTimeUtc,
    snapshotSequence: NonNegativeInt,
    settledAt: Schema.optional(Schema.DateTimeUtc),
  }),
  Schema.Struct({
    type: Schema.Literal("thread.unsettle"),
    commandId: CommandId,
    threadId: ThreadId,
    reason: Schema.Literal("user"),
  }),
  Schema.Struct({
    type: Schema.Literal("thread.snooze"),
    commandId: CommandId,
    threadId: ThreadId,
    snoozedUntil: IsoDateTime,
  }),
  Schema.Struct({
    type: Schema.Literal("thread.unsnooze"),
    commandId: CommandId,
    threadId: ThreadId,
    reason: Schema.Literal("user"),
  }),
  Schema.Struct({
    type: Schema.Literal("thread.auto-settle.set"),
    commandId: CommandId,
    threadId: ThreadId,
    enabled: Schema.Boolean,
  }),
  Schema.Struct({
    type: Schema.Literal("thread.pin"),
    commandId: CommandId,
    threadId: ThreadId,
    // Initial slot in the user-arranged pinned order (see thread.pin.reorder).
    // Optional: clients on pre-reorder servers omit it, and the pinned block
    // falls back to creation order for keyless threads.
    orderKey: Schema.optional(TrimmedNonEmptyString),
  }),
  Schema.Struct({
    type: Schema.Literal("thread.unpin"),
    commandId: CommandId,
    threadId: ThreadId,
  }),
  Schema.Struct({
    type: Schema.Literal("thread.pin.reorder"),
    commandId: CommandId,
    threadId: ThreadId,
    // Fractional-index key: pinned threads sort lexicographically by these
    // keys, so a drag writes one key to one thread — neighbors are never
    // touched. Clients compute a key that sorts between the dropped
    // position's neighbors.
    orderKey: TrimmedNonEmptyString,
  }),
  Schema.Struct({
    type: Schema.Literal("thread.active.reorder"),
    commandId: CommandId,
    threadId: ThreadId,
    orderKey: TrimmedNonEmptyString,
  }),
  Schema.Struct({
    type: Schema.Literal("thread.visit"),
    commandId: CommandId,
    threadId: ThreadId,
    /**
     * Watermark of the thread state the viewer has seen (typically the shell's
     * updatedAt). The server keeps the maximum of the stored and supplied
     * values, so replays and out-of-order deliveries cannot move it backwards.
     */
    visitedAt: IsoDateTime,
  }),
  Schema.Struct({
    type: Schema.Literal("thread.mark-unread"),
    commandId: CommandId,
    threadId: ThreadId,
  }),
  Schema.Struct({
    type: Schema.Literal("thread.metadata.update"),
    commandId: CommandId,
    threadId: ThreadId,
    title: Schema.optional(TrimmedNonEmptyString),
    /** Kick off (true) or abandon (false) an async title regeneration. */
    regenerateTitle: Schema.optional(Schema.Boolean),
    branch: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
    worktreePath: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
    expectedWorktreePath: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
    /** Reject unless no message or run has landed on this thread. */
    expectedEmpty: Schema.optional(Schema.Boolean),
    limitRecovery: Schema.optional(Schema.NullOr(OrchestrationV2LimitRecoveryUpdate)),
    /** Link (object) or unlink (null) a pull request (#8160); absent leaves it unchanged. */
    linkedPullRequest: Schema.optional(Schema.NullOr(ThreadLinkedPullRequest)),
    /**
     * Close the decision the thread's last Blockers report asked the person
     * for: they answered it elsewhere or no longer need it. A server from
     * before this field ignores it.
     */
    dismissReportBlocker: Schema.optional(Schema.Literal(true)),
  }),
  Schema.Struct({
    type: Schema.Literal("thread.pull-request.link"),
    commandId: CommandId,
    threadId: ThreadId,
    ...ThreadPullRequestKey.fields,
    url: TrimmedNonEmptyString,
    source: ThreadPullRequestLinkSource,
  }),
  Schema.Struct({
    type: Schema.Literal("thread.pull-request.unlink"),
    commandId: CommandId,
    threadId: ThreadId,
    ...ThreadPullRequestKey.fields,
  }),
  Schema.Struct({
    type: Schema.Literal("thread.pull-request-link.sync"),
    commandId: CommandId,
    threadId: ThreadId,
    ...ThreadPullRequestKey.fields,
    snapshot: ThreadPullRequestSnapshot,
    stack: Schema.NullOr(ThreadPullRequestStack),
  }),
  /** Start or stop the server watching a linked pull request for this thread's agent. */
  Schema.Struct({
    type: Schema.Literal("thread.pull-request.watch"),
    commandId: CommandId,
    threadId: ThreadId,
    ...ThreadPullRequestKey.fields,
    watching: Schema.Boolean,
    /** Links the pull request first when starting a watch on one the thread has not linked. */
    link: Schema.optional(
      Schema.Struct({ url: TrimmedNonEmptyString, source: ThreadPullRequestLinkSource }),
    ),
  }),
  Schema.Struct({
    type: Schema.Literal("thread.pull-request.sync"),
    commandId: CommandId,
    threadId: ThreadId,
    projectId: ProjectId,
    snapshotSequence: NonNegativeInt,
    expected: Schema.Struct({
      workspaceRoot: TrimmedNonEmptyString,
      branch: Schema.NullOr(TrimmedNonEmptyString),
      worktreePath: Schema.NullOr(TrimmedNonEmptyString),
      linkedPullRequest: Schema.NullOr(ThreadLinkedPullRequest),
      branchPullRequest: Schema.NullOr(ThreadLinkedPullRequest),
    }),
    branchPullRequest: Schema.NullOr(ThreadLinkedPullRequest),
    linkedPullRequest: Schema.optional(ThreadLinkedPullRequest),
  }),
  Schema.Struct({
    type: Schema.Literal("thread.title.regeneration.complete"),
    commandId: CommandId,
    threadId: ThreadId,
    requestId: CommandId,
    title: Schema.optional(TrimmedNonEmptyString),
  }),
  ThreadRuntimeModeSetCommand,
  Schema.Struct({
    type: Schema.Literal("thread.interaction-mode.set"),
    commandId: CommandId,
    threadId: ThreadId,
    interactionMode: ProviderInteractionMode,
  }),
  Schema.Struct({
    type: Schema.Literal("thread.model-selection.set"),
    commandId: CommandId,
    threadId: ThreadId,
    modelSelection: ModelSelection,
    /**
     * The selection the move was planned from. When set, the move is refused
     * if the thread's selection changed since, so a server move never
     * replaces a pick made after it was planned.
     */
    expectedModelSelection: Schema.optional(ModelSelection),
    expectedReturnRunId: Schema.optional(RunId),
    expectedReturnUpdatedAtMs: Schema.optional(Schema.Number),
  }),
  Schema.Struct({
    type: Schema.Literal("thread.advisor-mode.set"),
    commandId: CommandId,
    threadId: ThreadId,
    /** null follows the project again. */
    advisorMode: Schema.NullOr(ThreadAdvisorMode),
  }),
  Schema.Struct({
    type: Schema.Literal("thread.review-mode.set"),
    commandId: CommandId,
    threadId: ThreadId,
    /** null follows the project again. */
    reviewMode: Schema.NullOr(ThreadReviewMode),
  }),
  Schema.Struct({
    type: Schema.Literal("provider-session.detach"),
    commandId: CommandId,
    threadId: ThreadId,
    providerSessionId: ProviderSessionId,
    reason: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    type: Schema.Literal("message.dispatch"),
    manualCodexCreditIntent: Schema.optional(ManualCodexCreditIntent),
    notification: Schema.optional(OrchestrationV2Notification),
    ...OrchestrationV2CreationFields,
    scheduledTaskId: Schema.optional(ScheduledTaskId),
    senderThreadId: Schema.optional(ThreadId),
    commandId: CommandId,
    threadId: ThreadId,
    messageId: MessageId,
    text: Schema.String,
    context: Schema.optional(OrchestrationMessageContext),
    attachments: Schema.Array(ChatAttachment),
    /** Seed the temporary title and generate a durable replacement for the first message. */
    titleSeed: Schema.optional(TrimmedNonEmptyString),
    modelSelection: Schema.optional(ModelSelection),
    /** The person selected this model even if it equals the current stand-in. */
    modelSelectionExplicit: Schema.optional(Schema.Boolean),
    sourcePlanRef: Schema.optional(Schema.Struct({ threadId: ThreadId, planId: PlanId })),
    restartContinuationOfRunId: Schema.optional(RunId),
    /** The completed report an automatic subscription-change message would continue. */
    limitBlockedReportRunId: Schema.optional(RunId),
    usageLimitContinuationOfRunId: Schema.optional(RunId),
    manualContinuationOfRunId: Schema.optional(RunId),
    usageLimitRecoveryRequestId: Schema.optional(CommandId),
    /** Start a turn now or refuse, never queue; the refusal is not recorded. */
    startOnly: Schema.optional(Schema.Boolean),
    /** Epoch milliseconds: refused, unrecorded, if the start commits at or after this. */
    authorityEndsAt: Schema.optional(Schema.Number),
    /** Resolve untargeted delivery against the server's serialized thread state. */
    deliveryIntent: Schema.optional(Schema.Literals(["auto", "steer", "restart"])),
    delegatedCompletion: Schema.optional(
      Schema.Struct({
        parentRunId: RunId,
        generation: PositiveInt,
        taskIds: Schema.Array(NodeId),
      }),
    ),
    dispatchMode: Schema.Union([
      Schema.Struct({
        type: Schema.Literal("defer_start"),
        workspaceStrategy: Schema.optional(OrchestrationV2ThreadLaunchWorkspaceStrategy),
      }),
      Schema.Struct({ type: Schema.Literal("steer_active"), targetRunId: RunId }),
      Schema.Struct({ type: Schema.Literal("restart_active"), targetRunId: RunId }),
      Schema.Struct({ type: Schema.Literal("queue_after_active") }),
      Schema.Struct({ type: Schema.Literal("start_immediately") }),
    ]),
  }),
  Schema.Struct({
    type: Schema.Literal("prepared-run.release"),
    commandId: CommandId,
    threadId: ThreadId,
    runId: RunId,
  }),
  /** Provider acceptance of a mailbox delivery; distinct from the agent reading its result. */
  Schema.Struct({
    type: Schema.Literal("notification.delivery.accept"),
    commandId: CommandId,
    threadId: ThreadId,
    messageId: MessageId,
  }),
  Schema.Struct({
    type: Schema.Literal("prepared-run.progress"),
    commandId: CommandId,
    threadId: ThreadId,
    runId: RunId,
    phase: Schema.Literals(["worktree", "setup"]),
  }),
  Schema.Struct({
    type: Schema.Literal("prepared-run.fail"),
    commandId: CommandId,
    threadId: ThreadId,
    runId: RunId,
    failure: OrchestrationV2ProviderFailure,
  }),
  /** Puts a run whose workspace preparation failed back into preparation. */
  Schema.Struct({
    type: Schema.Literal("prepared-run.retry"),
    commandId: CommandId,
    threadId: ThreadId,
    runId: RunId,
  }),
  Schema.Struct({
    type: Schema.Literal("run.interrupt"),
    commandId: CommandId,
    threadId: ThreadId,
    runId: RunId,
    reason: Schema.optional(Schema.String),
    /** Who asked; absent means the user. Only a non-user stop resumes on its own. */
    cause: Schema.optional(OrchestrationV2RunInterruptCause),
    /**
     * Set by the Stop button. Stop also holds the queue, ends the thread's pull request
     * watches, and stops every delegated task under the thread.
     */
    holdQueue: Schema.optional(Schema.Boolean),
  }),
  Schema.Struct({
    type: Schema.Literal("queued-message.promote-to-steer"),
    commandId: CommandId,
    threadId: ThreadId,
    queuedRunId: RunId,
    targetRunId: RunId,
  }),
  Schema.Struct({
    type: Schema.Literal("queue.resume"),
    commandId: CommandId,
    threadId: ThreadId,
  }),
  Schema.Struct({
    type: Schema.Literal("queued-run.reorder"),
    commandId: CommandId,
    threadId: ThreadId,
    runId: RunId,
    beforeRunId: Schema.NullOr(RunId),
  }),
  Schema.Struct({
    type: Schema.Literal("queued-run.cancel"),
    commandId: CommandId,
    threadId: ThreadId,
    runId: RunId,
    /** A service update cancels the queue; the restart sends those messages again. */
    cause: Schema.optional(Schema.Literal("service_update")),
  }),
  Schema.Struct({
    type: Schema.Literal("queued-run.edit"),
    context: Schema.optional(OrchestrationMessageContext),
    commandId: CommandId,
    threadId: ThreadId,
    runId: RunId,
    text: Schema.String,
    // Full replacement list. Absent = leave the message's attachments as-is,
    // so pre-attachment clients editing text keep the original attachments.
    attachments: Schema.optional(Schema.Array(ChatAttachment)),
  }),
  Schema.Struct({
    type: Schema.Literal("runtime-request.respond"),
    commandId: CommandId,
    threadId: ThreadId,
    requestId: RuntimeRequestId,
    decision: Schema.optional(ProviderApprovalDecision),
    answers: Schema.optional(ProviderUserInputAnswers),
    attachmentsByQuestionId: Schema.optional(UserInputAttachments),
    /** Set when an agent answered on the user's behalf; absent means the user chose. */
    answeredByThreadId: Schema.optional(ThreadId),
    /** The user replied from the chat composer; the reply stays in the conversation. */
    answeredInChat: Schema.optional(Schema.Boolean),
  }),
  Schema.Struct({
    type: Schema.Literal("thread.user-input.dismiss"),
    commandId: CommandId,
    threadId: ThreadId,
    requestId: RuntimeRequestId,
  }),
  Schema.Struct({
    type: Schema.Literal("checkpoint.rollback"),
    restoreFiles: Schema.optional(Schema.Boolean),
    commandId: CommandId,
    threadId: ThreadId,
    scopeId: CheckpointScopeId,
    checkpointId: CheckpointId,
  }),
  Schema.Struct({
    type: Schema.Literal("thread.fork"),
    ...OrchestrationV2CreationFields,
    commandId: CommandId,
    sourceThreadId: ThreadId,
    targetThreadId: ThreadId,
    sourcePoint: OrchestrationV2ThreadForkSourcePoint,
    title: Schema.optional(TrimmedNonEmptyString),
    createdAt: Schema.optional(Schema.DateTimeUtc),
  }),
  /**
   * Move a thread to another project on this machine by restarting it there:
   * the source is stopped, its queue discarded and the thread archived; a fresh
   * thread with no history, files or memory from the source is created in the
   * target project. `start` sends its opening request; without it the new
   * thread waits for the user.
   */
  Schema.Struct({
    type: Schema.Literal("thread.move-to-project"),
    ...OrchestrationV2CreationFields,
    commandId: CommandId,
    threadId: ThreadId,
    targetProjectId: ProjectId,
    targetThreadId: ThreadId,
    start: Schema.optional(
      Schema.Struct({
        messageId: MessageId,
        text: TrimmedNonEmptyString,
      }),
    ),
  }),
  Schema.Struct({
    type: Schema.Literal("thread.merge_back"),
    ...OrchestrationV2CreationFields,
    commandId: CommandId,
    sourceThreadId: ThreadId,
    targetThreadId: ThreadId,
    sourcePoint: OrchestrationV2ThreadForkSourcePoint,
    createdAt: Schema.optional(Schema.DateTimeUtc),
  }),
  Schema.Struct({
    type: Schema.Literal("delegated_task.request"),
    ...OrchestrationV2CreationFields,
    commandId: CommandId,
    parentThreadId: ThreadId,
    parentRunId: RunId,
    parentNodeId: NodeId,
    task: TrimmedNonEmptyString,
    title: Schema.optional(TrimmedNonEmptyString),
    modelSelection: ModelSelection,
    routing: Schema.optional(TaskRoutingDecision),
    /** The model the child stands in for: its launch moved off it because it had no room. */
    launchFallbackFrom: Schema.optional(Schema.NullOr(ModelSelection)),
    runtimeMode: RuntimeMode,
    interactionMode: ProviderInteractionMode,
    // Omitted behaves as "settled_only" (no wake while the parent has a live
    // run); producers that want fire-and-forget wakes must set "always".
    completionWake: Schema.optional(Schema.Literals(["always", "settled_only"])),
    /** An advisor consult: the child is read-only and cannot consult or delegate. */
    purpose: Schema.optional(AdvisorTaskPurpose),
    /** The child's own Advisor choice from the start; a review delegation starts with "off". */
    advisorMode: Schema.optional(ThreadAdvisorMode),
    createdAt: Schema.optional(Schema.DateTimeUtc),
  }),
  Schema.Struct({
    type: Schema.Literal("delegated_task.wake-policy"),
    commandId: CommandId,
    parentThreadId: ThreadId,
    taskId: NodeId,
    completionWake: Schema.Literals(["always", "settled_only"]),
  }),
  Schema.Struct({
    type: Schema.Literal("delegated_task.completion-delivery.acknowledge"),
    commandId: CommandId,
    parentThreadId: ThreadId,
    taskId: NodeId,
    observedByRunId: Schema.NullOr(RunId),
    /** The result actually read; a delayed observation cannot consume a newer result. */
    expectedResultContextTransferId: Schema.optional(Schema.NullOr(ContextTransferId)),
  }),
  Schema.Struct({
    type: Schema.Literal("delegated_task.completion-delivery.dispose"),
    commandId: CommandId,
    parentThreadId: ThreadId,
    taskId: NodeId,
  }),
  Schema.Struct({
    type: Schema.Literal("thread.created.record"),
    commandId: CommandId,
    parentThreadId: ThreadId,
    parentRunId: RunId,
    parentNodeId: NodeId,
    targetThreadId: ThreadId,
    targetRunId: Schema.NullOr(RunId),
  }),

  Schema.Struct({
    type: Schema.Literal("provider.switch"),
    commandId: CommandId,
    threadId: ThreadId,
    modelSelection: ModelSelection,
  }),
]);
export type OrchestrationV2Command = typeof OrchestrationV2Command.Type;

/**
 * Commands only the server dispatches. They stay out of
 * `OrchestrationV2Command`, the `dispatchCommand` payload, so no client can
 * send them.
 */
const OrchestrationV2InternalCommand = Schema.Union([
  /** A finished run's suggested next prompt; dropped unless the run is still the latest. */
  Schema.Struct({
    type: Schema.Literal("run.prompt-suggestion.record"),
    commandId: CommandId,
    threadId: ThreadId,
    runId: RunId,
    promptSuggestion: OrchestrationV2PromptSuggestion,
  }),
  Schema.Struct({
    type: Schema.Literal("thread.deferred-resolution.request"),
    commandId: CommandId,
    threadId: ThreadId,
    runId: RunId,
    userRequested: Schema.optional(Schema.Literal(true)),
    note: Schema.optional(OrchestrationV2ThreadSettledNote),
  }),
  Schema.Struct({
    type: Schema.Literal("thread.deferred-resolution.finish"),
    commandId: CommandId,
    threadId: ThreadId,
    runId: RunId,
  }),
  /**
   * Another thread's adjudication of this thread's latest completed turn. The
   * server binds the request identity; accepted evidence resolves the thread.
   */
  Schema.Struct({
    type: Schema.Literal("thread.lifecycle-receipt.record"),
    commandId: CommandId,
    threadId: ThreadId,
    runId: RunId,
    reportedBy: TrimmedNonEmptyString,
    report: LifecycleReceiptReport,
  }),
  /** Provider acknowledgement and removal of a promoted queue row commit together. */
  Schema.Struct({
    type: Schema.Literal("queued-message.steer-settle"),
    commandId: CommandId,
    threadId: ThreadId,
    messageId: MessageId,
    accepted: Schema.Boolean,
  }),
  /**
   * Records what a pull request watch saw, and wakes the agent in the same transaction when
   * `wake` is set. Rejected once the watch started at `startedAt` has ended, and a wake is
   * rejected on a settled or archived thread, so a read that raced either changes nothing.
   */
  Schema.Struct({
    type: Schema.Literal("thread.pull-request-watch.sync"),
    commandId: CommandId,
    threadId: ThreadId,
    ...ThreadPullRequestKey.fields,
    startedAt: IsoDateTime,
    /** The watch to record, or null to end it. */
    watch: Schema.NullOr(ThreadPullRequestWatch),
    /** End all watched links in the merged delivery under the same lock. */
    finishMergedDelivery: Schema.optional(Schema.Literal(true)),
    wake: Schema.optional(
      Schema.Struct({
        messageId: MessageId,
        text: Schema.String,
        notification: OrchestrationV2Notification,
      }),
    ),
  }),
  /** Records that the provider rollback `requestId` failed for good. */
  Schema.Struct({
    type: Schema.Literal("checkpoint.rollback.fail"),
    commandId: CommandId,
    threadId: ThreadId,
    requestId: CommandId,
    message: TrimmedNonEmptyString,
  }),
  /**
   * Follows a Stop once its provider returned: background work the settled
   * thread still shows on that provider thread is no longer reported by any
   * provider process, so it is marked interrupted. Only the stopped turn's run
   * and older runs are settled; a later run's work is its own.
   */
  Schema.Struct({
    type: Schema.Literal("thread.background-work.settle"),
    commandId: CommandId,
    threadId: ThreadId,
    providerThreadId: ProviderThreadId,
    providerTurnId: ProviderTurnId,
  }),
  /**
   * Records one end of a thread's move between projects. The source side also
   * archives the thread and ends its pull request watches; from then on it
   * refuses new turns. Repeating the same link is a no-op.
   */
  Schema.Struct({
    type: Schema.Literal("thread.project-move.record"),
    commandId: CommandId,
    threadId: ThreadId,
    side: Schema.Literals(["source", "target"]),
    link: OrchestrationV2ThreadProjectMoveLink,
  }),
  /**
   * Replaces where a thread lives and runs (handoff mode). Records nothing
   * when the record is unchanged; never archives or stops the thread.
   */
  Schema.Struct({
    type: Schema.Literal("thread.execution.record"),
    commandId: CommandId,
    threadId: ThreadId,
    execution: ThreadExecutionRecord,
  }),
  /**
   * Gives a thread outside every project (the Scratch project) to a project as
   * it is: conversation, folder, runs and queue stay. Already there is a no-op.
   * Refused when the thread is no longer in `fromProjectId` (a concurrent move won).
   */
  Schema.Struct({
    type: Schema.Literal("thread.project.adopt"),
    commandId: CommandId,
    threadId: ThreadId,
    fromProjectId: ProjectId,
    projectId: ProjectId,
  }),
  /**
   * Stop for one thread, whatever it is doing: interrupts its running turn, holds its queue,
   * ends its pull request watches, and drops pending delegated-task wakes. Nothing to stop is
   * an accepted no-op. Delegated tasks under the thread get their own `thread.stop`.
   */
  Schema.Struct({
    type: Schema.Literal("thread.stop"),
    commandId: CommandId,
    threadId: ThreadId,
    reason: Schema.optional(Schema.String),
    cause: Schema.optional(OrchestrationV2RunInterruptCause),
    /**
     * Stop only while nothing newer ran: refused when the thread's latest executed run
     * (its last run that is not queued) is no longer this one, and when a run is
     * preparing, starting or running. Checked inside the serialized dispatch,
     * so work that started after the sender looked is left alone.
     */
    expectedLatestRunId: Schema.optional(Schema.NullOr(RunId)),
  }),
  /**
   * Records or updates a secret an agent asked the user for. Internal so no
   * client can mark a request saved without the value being stored.
   */
  Schema.Struct({
    type: Schema.Literal("secret_request.record"),
    commandId: CommandId,
    threadId: ThreadId,
    runId: RunId,
    nodeId: NodeId,
    turnItemId: TurnItemId,
    label: TrimmedNonEmptyString,
    reason: Schema.String,
    placeholder: Schema.optional(Schema.String),
    secretStatus: OrchestrationV2SecretRequestStatus,
    /** Who answered (1550); absent on records that are not an answer. */
    answeredBy: Schema.optional(CardAnswerProvenance),
  }),
  /**
   * Records or updates an access request card. Internal so no client can mark
   * a request allowed without its grants being written.
   */
  Schema.Struct({
    type: Schema.Literal("access_request.record"),
    commandId: CommandId,
    threadId: ThreadId,
    runId: RunId,
    nodeId: NodeId,
    turnItemId: TurnItemId,
    accessTitle: TrimmedNonEmptyString,
    reason: Schema.String,
    subjects: Schema.Array(AccessRequestSubject).check(Schema.isMinLength(1)),
    accessStatus: OrchestrationV2AccessRequestStatus,
    accessScope: Schema.optional(AccessRequestScope),
    /** Who answered (1550); absent on records that are not an answer. */
    answeredBy: Schema.optional(CardAnswerProvenance),
  }),
  /**
   * Records a question an agent asked the user through `ask_user`. The answer
   * arrives back in the thread as a message, so the question outlives the run.
   */
  Schema.Struct({
    type: Schema.Literal("user_input_request.record"),
    reopenedFromAskedAt: Schema.optional(Schema.NullOr(Schema.String)),
    commandId: CommandId,
    threadId: ThreadId,
    runId: RunId,
    nodeId: NodeId,
    requestNodeId: NodeId,
    requestId: RuntimeRequestId,
    turnItemId: TurnItemId,
    questions: Schema.Array(OrchestrationV2UserInputQuestion),
  }),
]);
export type OrchestrationV2InternalCommand = typeof OrchestrationV2InternalCommand.Type;

/** Everything the server's orchestrator accepts: client commands plus internal ones. */
export type OrchestrationV2ServerCommand =
  | Exclude<
      OrchestrationV2Command,
      {
        readonly type:
          | "thread.metadata.update"
          | "thread.create"
          | "delegated_task.request"
          | "thread.auto-settle"
          | "thread.settle"
          | "thread.runtime-mode.set"
          | "runtime-request.respond"
          | "thread.user-input.dismiss"
          | "message.dispatch";
      }
    >
  | (Extract<OrchestrationV2Command, { readonly type: "thread.settle" }> & {
      /** The destination accepted a direct app action. Never sent over the wire. */
      readonly directResolve?: boolean;
    })
  | (Extract<OrchestrationV2Command, { readonly type: "thread.runtime-mode.set" }> & {
      /**
       * Server only (1550 AC-10): who raised the thread, derived on this
       * machine like `answeredBy`. Absent from the public command schema and
       * stripped at transport decoding. Missing counts as unknown, so a card
       * that waited from before the raise stays with the person.
       */
      readonly raisedBy?: CardAnswerProvenance;
      /** Server only. Direct single-hop origin verified on the destination for this owner action. */
      readonly ownerWorkerFrom?: EnvironmentId;
    })
  | (Extract<
      OrchestrationV2Command,
      { readonly type: "runtime-request.respond" | "thread.user-input.dismiss" }
    > & {
      /**
       * Server only (1550): who answered, derived on this machine from its own
       * session row or passed in-process by the app's own responders. Absent
       * from the public command schema and stripped at transport decoding, so
       * no client can set or raise it. Required, so every responder says who
       * it is.
       */
      readonly answeredBy: CardAnswerProvenance;
    })
  | (Extract<OrchestrationV2Command, { readonly type: "thread.auto-settle" }> & {
      /** Server only: retry a recorded receipt independently of the PR merge setting. */
      readonly fromDeliveryReceipt?: true;
    })
  | (Extract<OrchestrationV2Command, { readonly type: "delegated_task.request" }> & {
      /** Only the host can bind a review to the resolved increment. */
      readonly reviewOf?: OrchestrationV2ReviewOf;
    })
  | (Extract<OrchestrationV2Command, { readonly type: "thread.create" }> & {
      /**
       * Server only: who outside this machine's UI started the thread. Absent
       * from the public command schema and stripped at transport decoding, so
       * no client can set a thread's origin badge.
       */
      readonly origin?: OrchestrationV2ThreadOrigin;
      /** Server only, like `origin`: marks a review thread, so no client can pose as one. */
      readonly reviewOf?: OrchestrationV2ReviewOf;
    })
  | (Extract<OrchestrationV2Command, { readonly type: "message.dispatch" }> & {
      /**
       * Server only: the sending thread's live run, filled in from
       * `senderThreadId` when the command is taken. A replay of a stored
       * message passes that message's own value, null when it had none, so
       * a run going now is never named for it. Absent from the public command
       * schema and stripped at transport decoding.
       */
      readonly senderRunId?: RunId | null;
      /**
       * Server only: the words were said aloud (1886). Set from a coordinator
       * send or the machine's own voice link, never from a client command.
       */
      readonly spoken?: SpokenMessageOrigin;
    })
  | (Extract<OrchestrationV2Command, { readonly type: "thread.metadata.update" }> & {
      /** Server only: absent from the public command schema and stripped at transport decoding. */
      readonly limitRecoveryPolicyArm?: true;
      /**
       * Server only: the new worktreePath names the folder the thread already runs
       * in (a folder change pinning it to the old project folder), so its live
       * provider sessions stay attached.
       */
      readonly sameWorkingFolder?: true;
      /**
       * Server only: an agent moves its own thread into a worktree and has
       * queued the prompt that continues its work there, so the turn it stops
       * is a pause: a delegated task's parent is not told the child stopped.
       */
      readonly continuesInWorktree?: true;
      readonly limitRecoveryAffinity?: NonNullable<OrchestrationV2LimitAvailability["affinity"]>;
      readonly limitAvailability?: {
        readonly runId: RunId;
        readonly requestId: CommandId | undefined;
        readonly expectedUpdatedAt: string;
        readonly observation: OrchestrationV2LimitAvailability;
      };
    })
  | OrchestrationV2InternalCommand;

export const ORCHESTRATION_V2_WS_METHODS = {
  dispatchCommand: "orchestration.dispatchCommand",
  getTurnDiff: "orchestration.getTurnDiff",
  getFullThreadDiff: "orchestration.getFullThreadDiff",
  searchThreads: "orchestration.searchThreads",
  getArchivedShellSnapshot: "orchestration.getArchivedShellSnapshot",
  getThreadProjection: "orchestration.getThreadProjection",
  getWorkflowScript: "orchestration.getWorkflowScript",
  getTurnItem: "orchestration.getTurnItem",
  launchThread: "orchestration.launchThread",
  startAdversarialReview: "orchestration.startAdversarialReview",
  subscribeArchivedShell: "orchestration.subscribeArchivedShell",
  subscribeShell: "orchestration.subscribeShell",
  subscribeThread: "orchestration.subscribeThread",
} as const;

export const OrchestrationV2ArchivedShellSnapshot = Schema.Struct({
  schemaVersion: PositiveInt,
  snapshotSequence: NonNegativeInt,
  projects: Schema.Array(OrchestrationProjectShell),
  threads: Schema.Array(OrchestrationV2ThreadShell),
});
export type OrchestrationV2ArchivedShellSnapshot = typeof OrchestrationV2ArchivedShellSnapshot.Type;

export const OrchestrationV2ArchivedShellStreamItem = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("snapshot"),
    snapshot: OrchestrationV2ArchivedShellSnapshot,
  }),
  Schema.Struct({
    kind: Schema.Literal("thread.updated"),
    sequence: NonNegativeInt,
    thread: OrchestrationV2ThreadShell,
  }),
  Schema.Struct({
    kind: Schema.Literal("thread.removed"),
    sequence: NonNegativeInt,
    threadId: ThreadId,
  }),
]);
export type OrchestrationV2ArchivedShellStreamItem =
  typeof OrchestrationV2ArchivedShellStreamItem.Type;

export const OrchestrationV2ThreadLaunchInput = Schema.Struct({
  commandId: CommandId,
  creationSource: Schema.optional(OrchestrationV2CreationSource),
  threadId: Schema.optional(ThreadId),
  reuseExistingThread: Schema.optional(Schema.Boolean),
  projectId: ProjectId,
  title: TrimmedNonEmptyString,
  generateTitle: Schema.optional(Schema.Boolean),
  modelSelection: ModelSelection,
  /**
   * Nobody picked `modelSelection`: it is only what the composer showed. A
   * project on Tracks then starts the thread on its Daily or Complex track.
   */
  modelUnnamed: Schema.optional(Schema.Boolean),
  /** The Auto routing decision behind `modelSelection`, kept on the thread. */
  routing: Schema.optional(TaskRoutingDecision),
  /** The model the thread stands in for: its launch moved off it because it had no room. */
  launchFallbackFrom: Schema.optional(Schema.NullOr(ModelSelection)),
  runtimeMode: RuntimeMode,
  interactionMode: ProviderInteractionMode,
  workspaceStrategy: OrchestrationV2ThreadLaunchWorkspaceStrategy,
  initialMessage: Schema.optional(
    Schema.Struct({
      manualCodexCreditIntent: Schema.optional(ManualCodexCreditIntent),
      messageId: Schema.optional(MessageId),
      text: Schema.String,
      context: Schema.optional(OrchestrationMessageContext),
      attachments: Schema.Array(ChatAttachment),
    }),
  ),
});
export type OrchestrationV2ThreadLaunchInput = typeof OrchestrationV2ThreadLaunchInput.Type;

export const OrchestrationV2ThreadLaunchResult = Schema.Struct({
  threadId: ThreadId,
  projection: OrchestrationV2ThreadProjection,
  resumed: Schema.Boolean,
});
export type OrchestrationV2ThreadLaunchResult = typeof OrchestrationV2ThreadLaunchResult.Type;

export const OrchestrationV2DispatchCommandResult = Schema.Struct({
  sequence: NonNegativeInt,
});
export type OrchestrationV2DispatchCommandResult = typeof OrchestrationV2DispatchCommandResult.Type;

export const OrchestrationV2GetThreadProjectionInput = Schema.Struct({
  threadId: ThreadId,
});
export type OrchestrationV2GetThreadProjectionInput =
  typeof OrchestrationV2GetThreadProjectionInput.Type;

export const OrchestrationV2SubscribeShellInput = Schema.Struct({
  /**
   * When provided, the server skips the initial full shell snapshot and instead
   * replays shell events after this sequence before streaming live events.
   * Clients that already hold a cached (or HTTP-loaded) shell snapshot pass its
   * sequence here so the subscription resumes without re-sending the entire
   * projects/threads list (overlapping events are deduped by sequence on the
   * client).
   */
  afterSequence: Schema.optionalKey(NonNegativeInt),
  /** Requests a marker between initial catch-up and live delivery. */
  requestCompletionMarker: Schema.optionalKey(Schema.Boolean),
  /**
   * Requests compact shell snapshots and deltas: historical idle nested
   * subagents and stale or non-essential shell fields are omitted until live
   * activity brings them back (with omitted ancestors attached). Older servers
   * ignore it.
   */
  compact: Schema.optionalKey(Schema.Boolean),
});
export type OrchestrationV2SubscribeShellInput = typeof OrchestrationV2SubscribeShellInput.Type;

export const OrchestrationV2ArchivedShellInput = Schema.Struct({
  /**
   * Requests compact archived shell snapshots and deltas: archived nested
   * subagents and stale or non-essential shell fields are omitted. Older
   * servers ignore it.
   */
  compact: Schema.optionalKey(Schema.Boolean),
});
export type OrchestrationV2ArchivedShellInput = typeof OrchestrationV2ArchivedShellInput.Type;

export const OrchestrationV2SubscribeThreadInput = Schema.Struct({
  threadId: ThreadId,
  /**
   * When provided, the server skips the initial snapshot frame and instead
   * replays events after this sequence before streaming live events. Clients
   * that load the snapshot over HTTP pass the snapshot's sequence here so the
   * live subscription resumes without a gap (overlapping events are deduped by
   * sequence on the client).
   */
  afterSequence: Schema.optionalKey(NonNegativeInt),
  /** Requests a marker between initial catch-up and live delivery. */
  requestCompletionMarker: Schema.optionalKey(Schema.Boolean),
  /** Allows snapshot fallbacks to contain a bounded, pageable history window. */
  acceptBoundedSnapshot: Schema.optionalKey(Schema.Boolean),
  /**
   * With `acceptBoundedSnapshot`, cuts a user turn longer than the turn row
   * budget into pages and sends its prompt as `windowTurnStart`. Clients that
   * cannot show earlier steps below that prompt leave it out and get whole
   * turns; older servers ignore it.
   */
  boundLongTurns: Schema.optionalKey(Schema.Boolean),
});
export type OrchestrationV2SubscribeThreadInput = typeof OrchestrationV2SubscribeThreadInput.Type;

export const OrchestrationV2ThreadDetailSnapshot = Schema.Struct({
  snapshotSequence: NonNegativeInt,
  projection: OrchestrationV2ThreadProjection,
  /**
   * Progressive history metadata. Omitted on full-projection caches and older
   * clients. When present with hasMoreHistory/cursor, the projection is a
   * bounded window and must not be treated as a complete timeline.
   */
  historyCursor: Schema.optionalKey(Schema.NullOr(TrimmedNonEmptyString)),
  hasMoreHistory: Schema.optionalKey(Schema.Boolean),
  /**
   * Max local turn ordinal from the authoritative full projection at snapshot
   * time. Optional for backward-compatible warm cache entries.
   */
  latestLocalTurnOrdinal: Schema.optionalKey(Schema.NullOr(NonNegativeInt)),
  /**
   * `sourceThreadId:sourceItemId` of a window turn start the client placed at
   * the head of `visibleTurnItems`. Older pages go below that row until a page
   * brings it again. Absent when there is no such gap.
   */
  windowTurnStartKey: Schema.optionalKey(TrimmedNonEmptyString),
});
export type OrchestrationV2ThreadDetailSnapshot = typeof OrchestrationV2ThreadDetailSnapshot.Type;

/**
 * The user message that opened the turn a bounded window starts inside. Sent
 * only when the window holds no user turn start, such as the tail of one long
 * agent turn. It is not in `projection`: clients that know it show it above
 * the window and merge older pages below it until a page brings this row.
 * Older clients ignore it and page as usual.
 */
const OrchestrationV2WindowTurnStart = Schema.optionalKey(OrchestrationV2ProjectedTurnItem);

/**
 * Progressive cold open: full control-plane projection arrays with only a
 * recent window of timeline rows. `historyCursor` is opaque; clients must not
 * parse it. Resume live events with `afterSequence = snapshotSequence`.
 */
export const OrchestrationV2ThreadBoundedSnapshot = Schema.Struct({
  snapshotSequence: NonNegativeInt,
  projection: OrchestrationV2ThreadProjection,
  historyCursor: Schema.NullOr(TrimmedNonEmptyString),
  hasMoreHistory: Schema.Boolean,
  /**
   * Max local turn ordinal over the authoritative full projection turnItems.
   * Clients use this as a partial-timeline watermark when the bounded window
   * has no local rows (inherited-only).
   */
  latestLocalTurnOrdinal: Schema.NullOr(NonNegativeInt),
  windowTurnStart: OrchestrationV2WindowTurnStart,
});
export type OrchestrationV2ThreadBoundedSnapshot = typeof OrchestrationV2ThreadBoundedSnapshot.Type;

/** Older timeline page for progressive history. Rows are chronological. */
export const OrchestrationV2ThreadHistoryPage = Schema.Struct({
  snapshotSequence: NonNegativeInt,
  items: projectedTurnItemArray(
    OrchestrationV2ProjectedTurnItem,
    OrchestrationV2ProjectedTurnItem.mapFields((fields) => ({
      ...fields,
      item: ForwardCompatibleUnion(OrchestrationV2TurnItem.members, "type"),
    })),
  ),
  nextCursor: Schema.NullOr(TrimmedNonEmptyString),
  hasMoreHistory: Schema.Boolean,
  /**
   * The messages the page's rows show. A bounded snapshot keeps only the
   * window's messages, so a view built from messages needs these to grow.
   * Older servers omit it.
   */
  messages: Schema.optional(Schema.Array(OrchestrationV2ConversationMessage)),
});
export type OrchestrationV2ThreadHistoryPage = typeof OrchestrationV2ThreadHistoryPage.Type;

const knownDomainEventTypes: ReadonlySet<string> = new Set(
  OrchestrationV2DomainEvent.members.flatMap((member) => {
    const type = member.fields.type;
    return "literals" in type ? type.literals : [type.literal];
  }),
);

/**
 * A thread event whose type this build does not know, or a turn-item.updated
 * carrying a turn item type it does not know. Newer servers add both; older
 * clients decode them to this case and skip them, still advancing their resume
 * cursor, instead of failing the whole subscription. A known type whose payload
 * does not decode still fails. Decode-only: servers never send it.
 */
const OrchestrationV2UnknownThreadStreamEvent = Schema.Struct({
  kind: Schema.Literal("event"),
  sequence: NonNegativeInt,
  event: Schema.Struct({
    type: Schema.String,
    payload: Schema.optional(Schema.Unknown),
  }).check(
    Schema.makeFilter(
      (event) =>
        !knownDomainEventTypes.has(event.type) ||
        (event.type === "turn-item.updated" && isUnknownTurnItem(event.payload)) ||
        "A known event type must decode in full.",
    ),
  ),
}).pipe(
  Schema.decodeTo(
    Schema.Struct({
      kind: Schema.Literal("unknown-event"),
      sequence: NonNegativeInt,
      eventType: Schema.String,
    }),
    {
      decode: SchemaGetter.transform((item) => ({
        kind: "unknown-event" as const,
        sequence: item.sequence,
        eventType: item.event.type,
      })),
      encode: SchemaGetter.forbidden(() => "Servers never send unknown thread events."),
    },
  ),
);

export const OrchestrationV2ThreadStreamItem = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("synchronized"),
  }),
  Schema.Struct({
    kind: Schema.Literal("snapshot"),
    snapshotSequence: NonNegativeInt,
    projection: OrchestrationV2ThreadProjection,
    /**
     * Progressive history metadata is present on bounded socket fallbacks and
     * absent on legacy-compatible full snapshots.
     */
    historyCursor: Schema.optionalKey(Schema.NullOr(TrimmedNonEmptyString)),
    hasMoreHistory: Schema.optionalKey(Schema.Boolean),
    latestLocalTurnOrdinal: Schema.optionalKey(Schema.NullOr(NonNegativeInt)),
    windowTurnStart: OrchestrationV2WindowTurnStart,
  }),
  Schema.Struct({
    kind: Schema.Literal("event"),
    sequence: NonNegativeInt,
    event: OrchestrationV2DomainEvent,
  }),
  // After the known arm: union members are tried in order.
  OrchestrationV2UnknownThreadStreamEvent,
]);
export type OrchestrationV2ThreadStreamItem = typeof OrchestrationV2ThreadStreamItem.Type;

export class OrchestrationV2DispatchCommandError extends Schema.TaggedError<OrchestrationV2DispatchCommandError>()(
  "OrchestrationV2DispatchCommandError",
  {
    commandId: CommandId,
    commandType: Schema.String,
    message: Schema.String,
    detail: Schema.optional(Schema.String),
    cause: Schema.optional(Schema.Defect()),
  },
) {}

export class OrchestrationV2GetThreadProjectionError extends Schema.TaggedError<OrchestrationV2GetThreadProjectionError>()(
  "OrchestrationV2GetThreadProjectionError",
  {
    threadId: ThreadId,
    message: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {}

export class OrchestrationV2GetShellSnapshotError extends Schema.TaggedError<OrchestrationV2GetShellSnapshotError>()(
  "OrchestrationV2GetShellSnapshotError",
  {
    message: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {}

export class OrchestrationV2ThreadLaunchError extends Schema.TaggedError<OrchestrationV2ThreadLaunchError>()(
  "OrchestrationV2ThreadLaunchError",
  {
    commandId: CommandId,
    projectId: ProjectId,
    message: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {}

export const OrchestrationV2RpcError = Schema.Union([
  OrchestrationV2DispatchCommandError,
  OrchestrationV2GetThreadProjectionError,
  OrchestrationV2GetShellSnapshotError,
  OrchestrationV2ThreadLaunchError,
]);
export type OrchestrationV2RpcError = typeof OrchestrationV2RpcError.Type;

export const OrchestrationV2GetWorkflowScriptInput = Schema.Struct({
  threadId: ThreadId,
  /** Absolute path from the workflow's runHandles.scriptPath. The server
   * re-derives containment; the client value is a hint, never trusted. */
  scriptPath: TrimmedNonEmptyString,
});
export type OrchestrationV2GetWorkflowScriptInput =
  typeof OrchestrationV2GetWorkflowScriptInput.Type;

export const OrchestrationV2GetWorkflowScriptResult = Schema.Struct({
  scriptPath: TrimmedNonEmptyString,
  contents: Schema.String,
  truncated: Schema.Boolean,
});
export type OrchestrationV2GetWorkflowScriptResult =
  typeof OrchestrationV2GetWorkflowScriptResult.Type;

/**
 * A text a detail read can page: a command's or tool's `output`, its `input`,
 * or an edit's `body` (`diffStr`, or `changes[changeIndex].diffStr`).
 * Structured values page over their compact JSON text.
 */
export const OrchestrationV2TurnItemDetailField = Schema.Literals(["output", "input", "body"]);
export type OrchestrationV2TurnItemDetailField = typeof OrchestrationV2TurnItemDetailField.Type;

export const OrchestrationV2GetTurnItemInput = Schema.Struct({
  threadId: ThreadId,
  itemId: TurnItemId,
  /** The item updatedAt the client last saw. Only keys the client cache. */
  revision: Schema.optional(Schema.String),
  /** Read one page of this field instead of the whole bounded item. */
  field: Schema.optional(OrchestrationV2TurnItemDetailField),
  /** For `body`: the change whose patch to read. Absent reads the item's own `diffStr`. */
  changeIndex: Schema.optional(NonNegativeInt),
  /** UTF-16 offset the page starts at. */
  offset: Schema.optional(NonNegativeInt),
  /** UTF-16 offset the page ends at, to read backward. Wins over `offset`. */
  before: Schema.optional(NonNegativeInt),
  /** With neither offset: `end` reads the last page, `start` (default) the first. */
  anchor: Schema.optional(Schema.Literals(["start", "end"])),
  /** UTF-8 byte budget for the page. The server never exceeds one 256 KiB page. */
  limit: Schema.optional(PositiveInt),
});
export type OrchestrationV2GetTurnItemInput = typeof OrchestrationV2GetTurnItemInput.Type;

const OrchestrationV2TurnItemPageFields = {
  field: OrchestrationV2TurnItemDetailField,
  changeIndex: Schema.optional(NonNegativeInt),
  /** UTF-16 offset of the page's first character. */
  offset: NonNegativeInt,
  /** UTF-16 offset just past the page's last character. */
  end: NonNegativeInt,
  /** UTF-16 length of the whole stored text. */
  totalLength: NonNegativeInt,
  /** Where the next page starts, or null on the last page. */
  nextOffset: Schema.NullOr(NonNegativeInt),
  /** The item updatedAt the page was read at. Pages of one text join only within a revision. */
  revision: Schema.String,
  /** The text is the compact JSON of a structured value. */
  structured: Schema.optional(Schema.Boolean),
};

/** Where a detail read cut a field to its first page. */
export const OrchestrationV2TurnItemPageInfo = Schema.Struct(OrchestrationV2TurnItemPageFields);
export type OrchestrationV2TurnItemPageInfo = typeof OrchestrationV2TurnItemPageInfo.Type;

/** One page of a field, exactly as stored, with no transport marker. */
export const OrchestrationV2TurnItemPage = Schema.Struct({
  ...OrchestrationV2TurnItemPageFields,
  text: Schema.String,
});
export type OrchestrationV2TurnItemPage = typeof OrchestrationV2TurnItemPage.Type;

/**
 * One persisted turn item with its full, size-bounded input and output. A read
 * that names a field returns the timeline item and that field's `page`; older
 * servers ignore the field and return the bounded item without a page.
 */
export const OrchestrationV2GetTurnItemResult = Schema.Struct({
  item: Schema.NullOr(OrchestrationV2TurnItem),
  page: Schema.optional(OrchestrationV2TurnItemPage),
  /**
   * Fields this read cut to their first page. The item's text for each is that
   * page followed by the transport marker, which older clients show as is.
   */
  truncated: Schema.optional(Schema.Array(OrchestrationV2TurnItemPageInfo)),
});
export type OrchestrationV2GetTurnItemResult = typeof OrchestrationV2GetTurnItemResult.Type;

const WORKFLOW_SCRIPT_ERROR_MESSAGES = {
  "invalid-path": "Workflow scripts must be absolute .js paths.",
  "root-unavailable": "Script root unavailable.",
  "not-found": "Script not found.",
  "outside-root": "Script path is outside the workflow scripts root.",
  "not-js": "Resolved script is not a .js file.",
  "not-regular-file": "Script is not a regular file.",
  "changed-during-read": "Script changed between resolution and open.",
  "read-failed": "Script read failed.",
} as const;

export class OrchestrationGetWorkflowScriptError extends Schema.TaggedError<OrchestrationGetWorkflowScriptError>()(
  "OrchestrationGetWorkflowScriptError",
  {
    reason: Schema.Literals([
      "invalid-path",
      "root-unavailable",
      "not-found",
      "outside-root",
      "not-js",
      "not-regular-file",
      "changed-during-read",
      "read-failed",
    ]),
    scriptPath: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return WORKFLOW_SCRIPT_ERROR_MESSAGES[this.reason];
  }
}

export const OrchestrationV2RpcSchemas = {
  dispatchCommand: {
    input: OrchestrationV2Command,
    output: OrchestrationV2DispatchCommandResult,
  },
  getTurnDiff: {
    input: OrchestrationGetTurnDiffInput,
    output: OrchestrationGetTurnDiffResult,
  },
  getFullThreadDiff: {
    input: OrchestrationGetFullThreadDiffInput,
    output: OrchestrationGetFullThreadDiffResult,
  },
  getArchivedShellSnapshot: {
    input: OrchestrationV2ArchivedShellInput,
    output: OrchestrationV2ArchivedShellSnapshot,
  },
  getThreadProjection: {
    input: OrchestrationV2GetThreadProjectionInput,
    output: OrchestrationV2ThreadProjection,
  },
  getWorkflowScript: {
    input: OrchestrationV2GetWorkflowScriptInput,
    output: OrchestrationV2GetWorkflowScriptResult,
  },
  getTurnItem: {
    input: OrchestrationV2GetTurnItemInput,
    output: OrchestrationV2GetTurnItemResult,
  },
  launchThread: {
    input: OrchestrationV2ThreadLaunchInput,
    output: OrchestrationV2ThreadLaunchResult,
  },
  startAdversarialReview: {
    input: StartAdversarialReviewInput,
    output: StartAdversarialReviewResult,
  },
  subscribeArchivedShell: {
    input: OrchestrationV2ArchivedShellInput,
    output: OrchestrationV2ArchivedShellStreamItem,
  },
  subscribeShell: {
    input: OrchestrationV2SubscribeShellInput,
    output: OrchestrationV2ShellStreamItem,
  },
  subscribeThread: {
    input: OrchestrationV2SubscribeThreadInput,
    output: OrchestrationV2ThreadStreamItem,
  },
} as const;

export const ProviderReplayEntry = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("expect_outbound"),
    label: Schema.optional(TrimmedNonEmptyString),
    frame: Schema.Unknown,
  }),
  Schema.Struct({
    type: Schema.Literal("emit_inbound"),
    label: Schema.optional(TrimmedNonEmptyString),
    frame: Schema.Unknown,
    afterMs: Schema.optional(NonNegativeInt),
  }),
  Schema.Struct({
    type: Schema.Literal("runtime_exit"),
    status: Schema.Literals(["success", "error", "cancelled"]),
    error: Schema.optional(Schema.Unknown),
  }),
]);
export type ProviderReplayEntry = typeof ProviderReplayEntry.Type;

export const ProviderReplayTranscript = Schema.Struct({
  provider: TrimmedNonEmptyString,
  protocol: TrimmedNonEmptyString,
  version: TrimmedNonEmptyString,
  scenario: TrimmedNonEmptyString,
  metadata: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  entries: Schema.Array(ProviderReplayEntry),
});
export type ProviderReplayTranscript = typeof ProviderReplayTranscript.Type;

export const ProviderReplayTranscriptHeader = Schema.Struct({
  type: Schema.Literal("transcript_start"),
  provider: TrimmedNonEmptyString,
  protocol: TrimmedNonEmptyString,
  version: TrimmedNonEmptyString,
  scenario: TrimmedNonEmptyString,
  metadata: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
});
export type ProviderReplayTranscriptHeader = typeof ProviderReplayTranscriptHeader.Type;

export const ProviderReplayNdjsonRecord = Schema.Union([
  ProviderReplayTranscriptHeader,
  ProviderReplayEntry,
]);
export type ProviderReplayNdjsonRecord = typeof ProviderReplayNdjsonRecord.Type;
