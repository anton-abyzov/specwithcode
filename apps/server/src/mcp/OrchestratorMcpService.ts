import { launchTierModel } from "./launchTier.ts";
import { mcpCallerProvenance } from "../orchestration-v2/CardAnswerGate.ts";
import {
  type ReviewDelegationDecision,
  reviewDelegationBrief,
  reviewDelegationOrder,
  reviewDelegationTarget,
  reviewerLabel,
} from "../review/reviewDelegation.ts";
import { openDecisionOf } from "../orchestration-v2/openDecisionNote.ts";
import { simulatedUsageLimitInstances } from "../orchestration-v2/ProviderFailure.ts";
import { ProviderFallbackEnv } from "../orchestration-v2/ProviderFallbackWorker.ts";
import { fallbackSelectionKey } from "@specweave-studio/shared/providerFallback";
import { accountInGrant } from "../fleet/workGrantPolicy.ts";
import { advisorHolds } from "../orchestration-v2/AdvisorFallback.ts";
import { heldInstances, heldLimitSources } from "../orchestration-v2/UnopenableHolds.ts";
import { readIncrementReviewPolicy } from "../review/incrementReview.ts";
import { selectionFamily } from "@specweave-studio/shared/adversarialReview";
import { readBranchReviewRounds } from "../review/reviewBranch.ts";
import { REVIEW_SKILL_LOAD_LINE, reviewSkillHintWith } from "./reviewSkillHint.ts";
import * as FileSystem from "effect/FileSystem";
import * as NodeOS from "node:os";
import { refreshReviewerUsage } from "../review/reviewerUsageRefresh.ts";
import {
  effectiveReviewRounds,
  shippedReview,
  withIncrementReviewLock,
  hasRunningReview,
  messageFromCoordinator,
  messageFromPerson,
  priorReviewRoundsByTitle,
  reviewsStartedInRun,
  reviewDeltaLines,
  reviewRoundRefusal,
} from "../review/reviewRounds.ts";
import { MODEL_FAMILY_LABELS } from "@specweave-studio/shared/fallbackOptions";
import { isPersonalAssistantProject } from "@specweave-studio/shared/personalAssistant";
import { repeatedOptionValue } from "@specweave-studio/shared/questionRecommendation";
import { type IncrementReviewPolicy, sameReviewModel } from "@specweave-studio/shared/reviewPolicy";
import { orchestratorFeatures } from "./orchestratorFeatures.ts";
import {
  compactCatalog,
  instanceCatalog,
  largestThatFits,
  MCP_RESULT_MAX_BYTES,
  newestItemsThatFit,
  serializedBytes,
} from "./mcpResultBudget.ts";
import { assertPersonalChatBoundary, PERSONAL_CHAT_PUSH_REFUSAL } from "./personalChatBoundary.ts";
import { modelBillingFlags } from "../fleet/remoteWorkerProbe.ts";
import {
  CommandId,
  type OrchestrationV2ThreadShell,
  isProjectCoordinatorThreadId,
  type RunId,
  isProviderAvailable,
  MessageId,
  DEFAULT_SERVER_SETTINGS,
  type ModelSelection,
  type ScheduledTaskGrantedBy,
  NodeId,
  RuntimeRequestId,
  TurnItemId,
  type AccessRequestSubject,
  type OrchestrationV2Run,
  type OrchestrationV2Subagent,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2TurnItem,
  type Project,
  OrchestratorMcpFailure,
  type OrchestratorMcpCapabilitiesInput,
  type OrchestratorMcpCapabilitiesResult,
  type OrchestratorMcpCreateThreadsInput,
  type OrchestratorMcpCreateThreadsResult,
  type OrchestratorMcpCreatedThread,
  type OrchestratorMcpDelegateTaskInput,
  type OrchestratorMcpAdvisorInput,
  type OrchestratorMcpAdvisorResult,
  type OrchestratorMcpDelegateReview,
  type OrchestratorMcpDelegateTaskResult,
  type OrchestratorMcpInteractionMode,
  type OrchestratorMcpDeleteScheduledTaskInput,
  type OrchestratorMcpAskUserInput,
  type OrchestratorMcpAskUserResult,
  type OrchestratorMcpRequestSecretInput,
  type OrchestratorMcpRequestSecretResult,
  type OrchestratorMcpDeleteScheduledTaskResult,
  type OrchestratorMcpListScheduledTasksResult,
  type OrchestratorMcpRuntimeMode,
  type OrchestratorMcpScheduledTask,
  type OrchestratorMcpScheduleTaskInput,
  type OrchestratorMcpScheduleTaskResult,
  type OrchestratorMcpTarget,
  type OrchestratorMcpTaskCancelInput,
  type OrchestratorMcpTaskCancelResult,
  type OrchestratorMcpUpdateScheduledTaskInput,
  type OrchestratorMcpListScheduledTasksInput,
  type ProjectId,
  type OrchestratorMcpThreadDetail,
  type OrchestratorMcpThreadInterruptInput,
  type OrchestratorMcpThreadInterruptResult,
  type OrchestratorMcpBulkThreadResult,
  type OrchestratorMcpThreadsBulkResult,
  type OrchestratorMcpThreadsContinueAllInput,
  type OrchestratorMcpThreadsStopAllInput,
  type OrchestratorMcpThreadListInput,
  type OrchestratorMcpThreadListResult,
  type OrchestratorMcpThreadReadInput,
  type OrchestratorMcpThreadReadResult,
  type OrchestratorMcpThreadRun,
  type OrchestratorMcpThreadSendInput,
  type OrchestratorMcpThreadSendResult,
  type OrchestratorMcpThreadTimelineItem,
  type OrchestratorMcpThreadWaitInput,
  type OrchestratorMcpThreadWaitResult,
  type ProviderInteractionMode,
  type ProviderOptionDescriptor,
  type ProviderOptionSelection,
  type RuntimeMode,
  type ScheduledTask,
  type ScheduledTaskUpsertInput,
  type ServerProvider,
  providerEnforcesNoShell,
  type ModelLane,
  type ProviderModelTiers,
  type TaskClass,
  type TaskRoutingDecision,
  type EnvironmentId,
  ThreadId,
  threadExecutionSummary,
  runInterruptResultDetail,
  type SpecweaveNeededLaunchResult,
} from "@specweave-studio/contracts";
import {
  heldQueuedRunCount,
  runRanAfter,
} from "@specweave-studio/shared/orchestrationV2ThreadError";
import { formatStudioThreadLink } from "@specweave-studio/shared/studioThreadLinks";
import { findSquashedText, squashedTextMessage } from "@specweave-studio/shared/threadReport";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Crypto from "effect/Crypto";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import { guardTopicLaunch, makeThreadLock } from "./topicLaunch.ts";
import { lastingThreadTitle } from "../orchestration-v2/LastingThreadTitle.ts";
import {
  subagentResultForRun,
  delegatedTaskProgress,
  taskSummary,
  subagentThreadTitle,
} from "../orchestration-v2/SubagentProjection.ts";
import {
  DispatchModeLimit,
  type DispatchModeRefusal,
} from "../orchestration-v2/DispatchModeLimit.ts";
import * as ServerConfig from "../config.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import type { ProjectionRecordField } from "../orchestration-v2/ProjectionStore.ts";
import { answeredCardByPerson } from "../orchestration-v2/messageSenderNote.ts";
import {
  assistantMayReach,
  NARROW_CONVERSATION_PROVIDER_MESSAGE,
} from "../project/assistantAccess.ts";
import { projectKeepsConversationsNarrow } from "../project/assistantNarrowMode.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import {
  listProjectThreadInventory,
  threadExecutionFields,
  threadSettlement,
} from "./OrchestratorMcpThreadList.ts";
import { afterStop, callerLiveness, lastTurnWasStopped } from "./McpCallerLiveness.ts";
import {
  BULK_CONTINUE_TEXT,
  bulkContinueTargets,
  bulkStopTargets,
} from "./OrchestratorMcpBulkThreads.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import {
  resolveProjectSettings,
  type ResolvedProjectSettings,
} from "@specweave-studio/shared/projectSettings";
import {
  holdsSeparateClones,
  launchWorkspaceDefault,
  projectUsesWorktrees,
} from "./toolkits/project/launchWorkspace.ts";
import { checkAllowedFor, isModelPinned } from "../scheduledTasks/ScheduledTaskCheck.ts";
import { providerUsageSummary } from "../usage/providerUsageSummary.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import { teamRulesForThread } from "../teamRules/TeamRules.ts";
import {
  clientRuntimeModeCeiling,
  type McpInvocationScope,
  type McpThreadInvocationScope,
  requireThreadScope,
} from "./McpInvocationContext.ts";
import * as Metrics from "../observability/Metrics.ts";
import {
  type AccessRequestCardInput,
  type AccessRequestCardResult,
  accessRequestKey,
  waitForAccessRequestCard,
} from "../access/accessRequestCard.ts";
import * as SecretRequests from "../secrets/SecretRequests.ts";
import {
  assertAccountInGrant,
  assertProjectReadable,
  assertThreadSignInInGrant,
  assertThreadWritable,
  projectReachable,
  recordLaunchOrigin,
  refuseGrantRoutineChange,
  refuseRevoked,
  type WorkGrantContext,
  workGrantOf,
} from "./workGrantAccess.ts";
import { refuseOthersRoutine as refuseOthersRoutineFor } from "./routineOwnership.ts";
import { launchOriginOf } from "./threadOrigin.ts";

const DEFAULT_WAIT_TIMEOUT_MS = 10 * 60 * 1_000;
// Nothing is written while a delegate_task wait blocks, and an MCP client over
// Node fetch drops a silent call at 300 s, before it learns the task id.
const DEFAULT_TASK_WAIT_TIMEOUT_MS = 4 * 60 * 1_000;
const MAX_WAIT_TIMEOUT_MS = 60 * 60 * 1_000;
// Events that can make a delegated task terminal: the parent's task record,
// and the child's runs, nested tasks, and pending provider background work.
const TASK_WAKE_EVENTS = [
  { thread: "parent", eventType: "subagent.updated" },
  { thread: "child", eventType: "run.updated" },
  { thread: "child", eventType: "subagent.updated" },
  { thread: "child", eventType: "provider-thread.updated" },
] as const;
/** A person answers the card, so a slower poll is plenty. */
const SECRET_REQUEST_POLL_INTERVAL_MS = 500;

export type { AccessRequestCardInput, AccessRequestCardResult };
const DEFAULT_THREAD_READ_LIMIT = 50;
const DEFAULT_THREAD_RUN_LIMIT = 10;
const DEFAULT_THREAD_ITEM_MAX_CHARS = 20_000;
/** Room the capabilities tool keeps for the fields its handler adds (platform, grant flags). */
const CAPABILITIES_HANDLER_RESERVE_BYTES = 1_024;
/** The handler may add `,"allowedByGrant":false` to every provider. */
const CAPABILITIES_GRANT_FLAG_BYTES = 24;

/**
 * `autoRouting: false` keeps Auto model routing off for this call: a caller
 * working under another machine's grant may only use the sign-ins it names.
 */
export interface WorkerRoutingOptions {
  readonly autoRouting?: boolean;
}

interface ResolvedTarget {
  /** The caller's top-level effort resolved to the separate Ultracode switch. */
  readonly ultracodeFromEffort?: boolean;
  readonly modelSelection: ModelSelection;
  /** The model an inheriting worker stands in for, because its parent stands in for it. */
  readonly launchFallbackFrom?: ModelSelection | null;
}

/**
 * A project that set its own model keeps unnamed workers on it: model lanes,
 * learned preferences and Auto apply only when it has none.
 */
function projectModelOptions(
  workerProject: Pick<Project, "defaultModelSelection">,
  requested: OrchestratorMcpTarget | undefined,
  delegationTarget: OrchestratorMcpTarget | undefined,
  options: WorkerRoutingOptions | undefined,
): WorkerRoutingOptions | undefined {
  return workerProject.defaultModelSelection !== null && delegationTarget !== requested
    ? { ...options, autoRouting: false }
    : options;
}

/**
 * The model a new worker stands in for: the project worker model the room
 * check moved it off, while the worker starts where that launch put it, else
 * the one its parent stands in for when it inherits the parent's model.
 */
function workerLaunchFallbackFrom(
  launch: WorkerLaunch | null,
  launchApplied: boolean,
  target: ResolvedTarget,
): ModelSelection | null {
  if (
    launch?.fallbackFrom != null &&
    launchApplied &&
    sameRunModel(target.modelSelection, launch.selection)
  )
    return launch.fallbackFrom;
  return target.launchFallbackFrom ?? null;
}

type TerminalTaskStatus = Extract<
  OrchestratorMcpDelegateTaskResult["status"],
  "completed" | "failed" | "cancelled" | "interrupted"
>;

export interface OrchestratorMcpServiceShape {
  readonly capabilities: (
    scope: McpInvocationScope,
    input?: OrchestratorMcpCapabilitiesInput,
  ) => Effect.Effect<OrchestratorMcpCapabilitiesResult, OrchestratorMcpFailure>;
  readonly delegateTask: (
    scope: McpInvocationScope,
    input: OrchestratorMcpDelegateTaskInput,
    options?: WorkerRoutingOptions,
  ) => Effect.Effect<
    OrchestratorMcpDelegateTaskResult | SpecweaveNeededLaunchResult,
    OrchestratorMcpFailure
  >;
  /**
   * A stronger model reviews the calling thread's work (AdvisorConsult.ts).
   * Refusals come back as results with status `refused`; only faults fail.
   */
  readonly consultAdvisor: (
    scope: McpInvocationScope,
    input: OrchestratorMcpAdvisorInput,
  ) => Effect.Effect<OrchestratorMcpAdvisorResult, OrchestratorMcpFailure>;
  readonly taskStatus: (
    scope: McpInvocationScope,
    taskId: NodeId,
  ) => Effect.Effect<OrchestratorMcpDelegateTaskResult, OrchestratorMcpFailure>;
  readonly cancelTask: (
    scope: McpInvocationScope,
    input: OrchestratorMcpTaskCancelInput,
  ) => Effect.Effect<OrchestratorMcpTaskCancelResult, OrchestratorMcpFailure>;
  readonly createThreads: (
    scope: McpInvocationScope,
    input: OrchestratorMcpCreateThreadsInput,
    options?: WorkerRoutingOptions,
  ) => Effect.Effect<
    OrchestratorMcpCreateThreadsResult | SpecweaveNeededLaunchResult,
    OrchestratorMcpFailure
  >;
  readonly scheduleTask: (
    scope: McpInvocationScope,
    input: OrchestratorMcpScheduleTaskInput,
  ) => Effect.Effect<OrchestratorMcpScheduleTaskResult, OrchestratorMcpFailure>;
  readonly listScheduledTasks: (
    scope: McpInvocationScope,
    input: OrchestratorMcpListScheduledTasksInput,
  ) => Effect.Effect<OrchestratorMcpListScheduledTasksResult, OrchestratorMcpFailure>;
  readonly updateScheduledTask: (
    scope: McpInvocationScope,
    input: OrchestratorMcpUpdateScheduledTaskInput,
  ) => Effect.Effect<OrchestratorMcpScheduleTaskResult, OrchestratorMcpFailure>;
  readonly deleteScheduledTask: (
    scope: McpInvocationScope,
    input: OrchestratorMcpDeleteScheduledTaskInput,
  ) => Effect.Effect<OrchestratorMcpDeleteScheduledTaskResult, OrchestratorMcpFailure>;
  /**
   * Asks the user for a secret through a card in the calling thread and waits
   * for the answer. The value never reaches the agent: the result is a status.
   */
  readonly requestSecret: (
    scope: McpInvocationScope,
    input: OrchestratorMcpRequestSecretInput,
  ) => Effect.Effect<OrchestratorMcpRequestSecretResult, OrchestratorMcpFailure>;
  /**
   * Shows an access request card in the calling thread and waits for the
   * user's Allow or Deny. Subjects come resolved (name, icon, grant key);
   * AccessRequests writes the grants when the user allows.
   */
  readonly requestAccess: (
    scope: McpInvocationScope,
    input: AccessRequestCardInput,
  ) => Effect.Effect<AccessRequestCardResult, OrchestratorMcpFailure>;
  /**
   * Shows a question card in the calling thread and returns at once. The
   * user's answer arrives in that thread as a message.
   */
  readonly askUser: (
    scope: McpInvocationScope,
    input: OrchestratorMcpAskUserInput,
  ) => Effect.Effect<OrchestratorMcpAskUserResult, OrchestratorMcpFailure>;
  readonly listThreads: (
    scope: McpInvocationScope,
    input: OrchestratorMcpThreadListInput,
  ) => Effect.Effect<OrchestratorMcpThreadListResult, OrchestratorMcpFailure>;
  readonly readThread: (
    scope: McpInvocationScope,
    input: OrchestratorMcpThreadReadInput,
  ) => Effect.Effect<OrchestratorMcpThreadReadResult, OrchestratorMcpFailure>;
  readonly sendToThread: (
    scope: McpInvocationScope,
    input: OrchestratorMcpThreadSendInput,
  ) => Effect.Effect<OrchestratorMcpThreadSendResult, OrchestratorMcpFailure>;
  /** The user's words in the caller's message, for a forward to another machine. */
  readonly forwardedMessageText: (
    scope: McpInvocationScope,
    messageId: MessageId,
  ) => Effect.Effect<string, OrchestratorMcpFailure>;
  readonly waitForThread: (
    scope: McpInvocationScope,
    input: OrchestratorMcpThreadWaitInput,
  ) => Effect.Effect<OrchestratorMcpThreadWaitResult, OrchestratorMcpFailure>;
  readonly interruptThread: (
    scope: McpInvocationScope,
    input: OrchestratorMcpThreadInterruptInput,
  ) => Effect.Effect<OrchestratorMcpThreadInterruptResult, OrchestratorMcpFailure>;
  /** Stops every running thread in a project but the caller's, as the user's Stop would. */
  readonly stopAllThreads: (
    scope: McpInvocationScope,
    input: OrchestratorMcpThreadsStopAllInput,
  ) => Effect.Effect<OrchestratorMcpThreadsBulkResult, OrchestratorMcpFailure>;
  /** Continues every thread in a project, but the caller's, whose latest run was interrupted. */
  readonly continueAllThreads: (
    scope: McpInvocationScope,
    input: OrchestratorMcpThreadsContinueAllInput,
  ) => Effect.Effect<OrchestratorMcpThreadsBulkResult, OrchestratorMcpFailure>;
}

export class OrchestratorMcpService extends Context.Service<
  OrchestratorMcpService,
  OrchestratorMcpServiceShape
>()("specweave-studio/mcp/OrchestratorMcpService") {}

const isThreadManagementError = Schema.is(ThreadManagementService.ThreadManagementError);

function failure(code: OrchestratorMcpFailure["code"], message: string): OrchestratorMcpFailure {
  return new OrchestratorMcpFailure({ code, message });
}

/**
 * A routine's check runs a shell command unattended, outside any approval
 * prompt, so only a caller (and a routine) already allowed full access may
 * set one.
 */
function assertCheckAllowed(
  check: unknown,
  modes: ReadonlyArray<{
    readonly runtimeMode: RuntimeMode;
    readonly interactionMode: ProviderInteractionMode;
  }>,
): Effect.Effect<void, OrchestratorMcpFailure> {
  if (check === undefined || check === null) return Effect.void;
  return checkAllowedFor(modes)
    ? Effect.void
    : Effect.fail(
        failure(
          "invalid_request",
          "check runs a shell command without approval, so it needs a full-access thread outside plan mode.",
        ),
      );
}

function threadManagementFailure(error: unknown): OrchestratorMcpFailure {
  if (!isThreadManagementError(error)) return failure("orchestration_error", errorMessage(error));
  switch (error._tag) {
    case "ThreadManagementThreadNotFoundError":
      return failure("thread_not_found", error.message);
    case "ThreadManagementRunNotFoundError":
      return failure("run_not_found", error.message);
    case "ThreadManagementThreadArchivedError":
    case "ThreadManagementNoSteerableRunError":
      return failure("thread_not_sendable", error.message);
    case "ThreadManagementThreadNotInterruptibleError":
      return failure("thread_not_interruptible", error.message);
    case "ThreadManagementProjectionLoadError":
    case "ThreadManagementProjectThreadsListError":
    case "ThreadManagementDurableRunProjectionError":
      return failure("orchestration_error", error.message);
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Whether the calling thread is the routine project's coordinator. */
function callerIsCoordinator(
  parent: { readonly thread: { readonly id: string } } | undefined,
  project: {
    readonly id: string;
    readonly workspaceSettings?: { readonly coordinatorThreadId?: string | null } | undefined;
  },
): boolean {
  return parent !== undefined && isProjectCoordinatorThreadId(parent.thread.id, project);
}

/**
 * Workspace strategy for a scheduled task created/updated over MCP: bound runs
 * post into the existing thread (the strategy is unused, keep root); unbound
 * runs follow the project's "Use worktrees" switch, as a launch naming no
 * workspace does: the project folder unless it is on, then a fresh worktree
 * per run. A routine runs later, so it starts from `main` rather than
 * whichever branch is checked out when it is made. `resolved` is null when the
 * server settings cannot be read, which keeps the project folder.
 */
export function scheduledTaskWorkspaceStrategy(input: {
  readonly boundToThread: boolean;
  readonly resolved: Pick<ResolvedProjectSettings, "settings" | "sources"> | null;
  /** The project folder holds separate clones a worktree of it would leave out. */
  readonly separateClones: boolean;
}): ScheduledTask["workspaceStrategy"] {
  if (input.boundToThread || input.resolved === null || input.separateClones) {
    return { type: "root" };
  }
  return launchWorkspaceDefault({ resolved: input.resolved, currentBranch: "main" });
}

/**
 * A scheduled task as an agent sees it. `mayRun` says whether the caller may
 * run it: a webhook's URL carries the secret that starts the task's runs, so
 * only such a caller sees it.
 */
function scheduledTaskSummary(task: ScheduledTask, mayRun: boolean): OrchestratorMcpScheduledTask {
  return {
    scheduledTaskId: task.id,
    title: task.title,
    prompt: task.prompt,
    enabled: task.enabled,
    projectId: task.projectId,
    boundThreadId: task.threadId,
    schedule: task.schedule,
    nextRunAt: task.nextRunAt,
    lastRunStatus: task.lastRunStatus,
    // A bare path is not a URL anyone can call, so agents never get one to share.
    ...(task.webhook?.url == null || !mayRun ? {} : { webhookUrl: task.webhook.url }),
    ...(task.webhook === undefined
      ? {}
      : { webhookSignature: task.webhook.hasSecret ? "set" : "none" }),
    ...(task.check ? { check: task.check } : {}),
    ...(task.brief ? { brief: task.brief } : {}),
    ...(task.ownThread ? { ownThread: true } : {}),
    ...(isModelPinned(task) ? { pinnedModel: task.modelSelection } : {}),
    ...(task.definitionHash === undefined ? {} : { definitionHash: task.definitionHash }),
  };
}

function providerConstraints(
  provider: ServerProvider | undefined,
  supportsOrchestrationV2: boolean,
): ReadonlyArray<string> {
  const constraints: Array<string> = [];
  if (!supportsOrchestrationV2) {
    constraints.push("No V2 provider adapter is registered.");
  }
  if (provider === undefined) return constraints;
  if (!provider.enabled) constraints.push("Provider instance is disabled.");
  if (!provider.installed) constraints.push("Provider executable is not installed.");
  if (!isProviderAvailable(provider)) {
    constraints.push(provider.unavailableReason ?? "Provider driver is unavailable.");
  }
  if (provider.status === "error" || provider.status === "disabled") {
    constraints.push(provider.message ?? `Provider status is ${provider.status}.`);
  }
  if (provider.auth.status === "unauthenticated") {
    constraints.push("Provider is not authenticated.");
  }
  return constraints;
}

/**
 * Checks requested option selections for duplicates and, when the model
 * advertises option descriptors, against those descriptors. Models without
 * descriptors skip the descriptor checks (mirroring how model slugs are only
 * validated when the provider advertises models), but duplicate ids always
 * fail: downstream consumers disagree on whether the first or last value of
 * a duplicated id wins.
 */
function invalidOptionSelections(
  selections: ReadonlyArray<ProviderOptionSelection>,
  descriptors: ReadonlyArray<ProviderOptionDescriptor> | undefined,
): ReadonlyArray<string> {
  const problems: Array<string> = [];
  const seen = new Set<string>();
  for (const selection of selections) {
    if (seen.has(selection.id)) {
      problems.push(`Option ${selection.id} was specified more than once.`);
      continue;
    }
    seen.add(selection.id);
    if (descriptors === undefined) continue;
    const descriptor = descriptors.find((candidate) => candidate.id === selection.id);
    if (descriptor === undefined) {
      const known = descriptors.map((candidate) => candidate.id).join(", ");
      problems.push(`Unknown option ${selection.id}; supported options: ${known || "none"}.`);
      continue;
    }
    if (descriptor.type === "boolean" && typeof selection.value !== "boolean") {
      problems.push(`Option ${selection.id} expects a boolean value.`);
      continue;
    }
    if (
      descriptor.type === "select" &&
      !descriptor.options.some((choice) => choice.id === selection.value)
    ) {
      const choices = descriptor.options.map((choice) => choice.id).join(", ");
      problems.push(`Option ${selection.id} must be one of: ${choices}.`);
    }
  }
  return problems;
}

function taskStatusForRun(
  run: Pick<OrchestrationV2Run, "status"> | undefined,
): OrchestratorMcpDelegateTaskResult["status"] {
  switch (run?.status) {
    case "queued":
      return "queued";
    case "waiting":
      return "waiting";
    case "completed":
      return "completed";
    case "failed":
      return "failed";
    case "cancelled":
    case "rolled_back":
      return "cancelled";
    case "interrupted":
      return "interrupted";
    case "preparing":
    case "starting":
    case "running":
    case undefined:
      return "running";
  }
}

export function delegatedTaskRun(
  childProjection: Pick<OrchestrationV2ThreadProjection, "runs" | "contextTransfers">,
  task: OrchestrationV2Subagent,
): OrchestrationV2Run | undefined {
  const spawnTransfer = childProjection.contextTransfers.find(
    (transfer) =>
      transfer.type === "subagent_spawn" &&
      transfer.sourceThreadId === task.threadId &&
      transfer.targetThreadId === task.childThreadId,
  );
  if (spawnTransfer === undefined) {
    // Legacy delegated-task projections predate the durable spawn transfer.
    return childProjection.runs[0];
  }
  return spawnTransfer.targetRunId === null
    ? undefined
    : childProjection.runs.find((run) => run.id === spawnTransfer.targetRunId);
}

export function hasPendingChildRuns(
  childProjection: Pick<OrchestrationV2ThreadProjection, "runs">,
  delegatedRun: OrchestrationV2Run | undefined,
): boolean {
  return childProjection.runs.some(
    (run) =>
      !ThreadManagementService.isTerminalRunStatus(run.status) &&
      (delegatedRun === undefined || run.ordinal > delegatedRun.ordinal),
  );
}

function isTerminalTaskStatus(
  status: OrchestratorMcpDelegateTaskResult["status"],
): status is TerminalTaskStatus {
  return (
    status === "completed" ||
    status === "failed" ||
    status === "cancelled" ||
    status === "interrupted"
  );
}

function directAppOwnedChildTask(
  parent: Pick<OrchestrationV2ThreadProjection, "thread" | "subagents">,
  target: Pick<OrchestrationV2ThreadProjection, "thread">,
): OrchestrationV2Subagent | undefined {
  if (
    target.thread.lineage.parentThreadId !== parent.thread.id ||
    target.thread.lineage.relationshipToParent !== "subagent"
  ) {
    return undefined;
  }
  return parent.subagents.find(
    (task) =>
      task.origin === "app_owned" &&
      task.threadId === parent.thread.id &&
      task.childThreadId === target.thread.id,
  );
}

function pageIncludesTerminalTaskResult(input: {
  readonly parent: Pick<OrchestrationV2ThreadProjection, "thread" | "contextTransfers">;
  readonly page: ReadonlyArray<OrchestrationV2ThreadProjection["visibleTurnItems"][number]>;
  readonly task: OrchestrationV2Subagent;
  readonly target: Pick<
    OrchestrationV2ThreadProjection,
    "thread" | "runs" | "contextTransfers" | "messages" | "turnItems"
  >;
  readonly maxChars: number;
}): boolean {
  const transfer = input.parent.contextTransfers.findLast(
    (transfer) =>
      transfer.type === "subagent_result" &&
      transfer.sourceThreadId === input.target.thread.id &&
      transfer.targetThreadId === input.parent.thread.id,
  );
  if (transfer === undefined) return false;
  const run =
    transfer.sourcePoint.runId === undefined
      ? delegatedTaskRun(input.target, input.task)
      : input.target.runs.find((run) => run.id === transfer.sourcePoint.runId);
  if (run === undefined || !isTerminalTaskStatus(taskStatusForRun(run))) return false;

  const result = subagentResultForRun(input.target, run);
  if (result.messageId === null && result.turnItemId === null) return false;

  return input.page.some((row) => {
    if (row.sourceThreadId !== input.target.thread.id) return false;
    const matchesResult =
      (result.turnItemId !== null && row.sourceItemId === result.turnItemId) ||
      (result.messageId !== null &&
        row.item.type === "assistant_message" &&
        row.item.messageId === result.messageId);
    if (!matchesResult) return false;

    const text = turnItemText(row.item);
    return text !== null && text.length <= input.maxChars;
  });
}

function latestTerminalResultRun(
  projection: Pick<OrchestrationV2ThreadProjection, "messages" | "runs">,
  delegatedRun: OrchestrationV2Run | undefined,
): OrchestrationV2Run | undefined {
  const monitorRunIds = new Set(
    projection.messages
      .filter((message) => message.notification?.source.kind === "monitor")
      .map((message) => message.runId),
  );
  return projection.runs
    .filter(
      (run) =>
        ThreadManagementService.isTerminalRunStatus(run.status) &&
        !monitorRunIds.has(run.id) &&
        run.status !== "rolled_back" &&
        (run.id === delegatedRun?.id || run.startedAt !== null),
    )
    .reduce<OrchestrationV2Run | undefined>(
      (latest, run) => (latest === undefined || runRanAfter(run, latest) ? run : latest),
      undefined,
    );
}

function canExposeTaskRunResult(run: OrchestrationV2Run | undefined): run is OrchestrationV2Run {
  return (
    run !== undefined && run.status !== "rolled_back" && isTerminalTaskStatus(taskStatusForRun(run))
  );
}

function runtimeModeRank(mode: RuntimeMode): number {
  switch (mode) {
    case "approval-required":
      return 0;
    case "auto-accept-edits":
      return 1;
    case "auto":
      return 2;
    case "full-access":
      return 3;
  }
}

function interactionModeRank(mode: ProviderInteractionMode): number {
  return mode === "plan" ? 0 : 1;
}

export function resolveRuntimeMode(
  parentMode: RuntimeMode,
  requested: OrchestratorMcpRuntimeMode | undefined,
): Effect.Effect<RuntimeMode, OrchestratorMcpFailure> {
  const resolved = requested === undefined || requested === "inherit" ? parentMode : requested;
  return runtimeModeRank(resolved) > runtimeModeRank(parentMode)
    ? Effect.fail(
        failure(
          "runtime_mode_escalation_denied",
          `Child runtime mode ${resolved} is broader than parent mode ${parentMode}.`,
        ),
      )
    : Effect.succeed(resolved);
}

export function resolveInteractionMode(
  parentMode: ProviderInteractionMode,
  requested: OrchestratorMcpInteractionMode | undefined,
): Effect.Effect<ProviderInteractionMode, OrchestratorMcpFailure> {
  const resolved = requested === undefined || requested === "inherit" ? parentMode : requested;
  return interactionModeRank(resolved) > interactionModeRank(parentMode)
    ? Effect.fail(
        failure(
          "interaction_mode_escalation_denied",
          `Child interaction mode ${resolved} is broader than parent mode ${parentMode}.`,
        ),
      )
    : Effect.succeed(resolved);
}

function stablePart(value: string): string {
  return encodeURIComponent(value);
}

function stableCommandId(input: {
  readonly scope: McpInvocationScope;
  readonly requestKey: string;
  readonly operation: string;
  readonly index?: number;
}): CommandId {
  return CommandId.make(
    [
      "command",
      "mcp",
      stablePart(input.scope.requestNamespace),
      stablePart(input.operation),
      stablePart(input.requestKey),
      ...(input.index === undefined ? [] : [String(input.index)]),
    ].join(":"),
  );
}

function stableThreadId(input: {
  readonly scope: McpInvocationScope;
  readonly requestKey: string;
  readonly index: number;
}): ThreadId {
  return ThreadId.make(
    [
      "thread",
      "mcp",
      stablePart(input.scope.requestNamespace),
      stablePart(input.requestKey),
      String(input.index),
    ].join(":"),
  );
}

function stableMessageId(input: {
  readonly scope: McpInvocationScope;
  readonly requestKey: string;
  readonly index: number;
}): MessageId {
  return MessageId.make(
    [
      "message",
      "mcp",
      stablePart(input.scope.requestNamespace),
      stablePart(input.requestKey),
      String(input.index),
    ].join(":"),
  );
}

function stableOperationMessageId(input: {
  readonly scope: McpInvocationScope;
  readonly requestKey: string;
  readonly operation: string;
}): MessageId {
  return MessageId.make(
    [
      "message",
      "mcp",
      stablePart(input.scope.requestNamespace),
      stablePart(input.operation),
      stablePart(input.requestKey),
    ].join(":"),
  );
}

function threadTitle(input: {
  readonly parentTitle: string;
  readonly prompt: string | undefined;
  readonly title: string | undefined;
  readonly index: number;
}): string {
  // Without a title the first sentence of the task stands in, and the caller
  // has the first message seed a generated title (see `titleSeed` below).
  const written = input.title?.trim() || (input.prompt ? taskSummary(input.prompt).trim() : "");
  if (!written) return `${input.parentTitle} thread ${input.index + 1}`;
  const detail = lastingThreadTitle(written);
  return detail.length > 80 ? `${detail.slice(0, 77)}...` : detail;
}

/** What a review delegation's result says about its reviewer. */
function reviewResultFields(
  review: Extract<ReviewDelegationDecision, { kind: "pick" | "named" }>,
  policy: IncrementReviewPolicy | null,
): OrchestratorMcpDelegateReview {
  return {
    reviewer: review.label,
    reviewerFamily: review.reviewerFamily,
    authorFamily: review.authorFamily,
    crossFamily: review.authorFamily === "other" || review.reviewerFamily !== review.authorFamily,
    chosenBy: review.kind === "pick" ? "review-order" : "caller",
    ...(policy === null
      ? {}
      : {
          policy: `${policy.family}${policy.model ? ` (${policy.model})` : ""}, ${policy.depth ?? "standard"}${policy.required ? ", required" : ""}`,
        }),
    skipped: review.skipped.map((skip) => ({ reviewer: skip.label, reason: skip.reason })),
    ...(review.warning === null ? {} : { warning: review.warning }),
  };
}

/**
 * The routing a review delegation's thread carries: its reviewer's family, so
 * limit fallback and machine handoff keep the review on that family
 * (TaskRoutingDecision.reviewFamily). Null for a reviewer of no known family.
 */
function reviewRouting(
  review: Extract<ReviewDelegationDecision, { kind: "pick" | "named" }>,
  routed: TaskRoutingDecision | null,
  author: ModelSelection,
  policy: IncrementReviewPolicy | null,
  decidedAt: string,
): TaskRoutingDecision | null {
  // A reviewer of no known family still runs a review: the round count reads it.
  if (review.reviewerFamily === "other")
    return routed !== null
      ? { ...routed, taskClass: "review" }
      : {
          taskClass: "review",
          confidence: "high",
          moved: false,
          tier: null,
          selection: review.selection,
          baseline: author,
          escalation: null,
          billing: "unknown",
          reason: `Review by ${review.label}.`,
          signals: [],
          decidedAt,
        };
  // A policy that pins a model keeps the review on it, not just on its family.
  const pinned =
    policy?.model !== undefined && sameReviewModel(review.selection.model, policy.model)
      ? { reviewModel: review.selection.model }
      : {};
  if (routed !== null) return { ...routed, reviewFamily: review.reviewerFamily, ...pinned };
  return {
    taskClass: "review",
    confidence: "high",
    moved: false,
    tier: null,
    selection: review.selection,
    baseline: author,
    escalation: null,
    billing: "unknown",
    reason: `Review by ${review.label}; it stays on ${MODEL_FAMILY_LABELS[review.reviewerFamily]} models.`,
    signals: [],
    reviewFamily: review.reviewerFamily,
    ...pinned,
    decidedAt,
  };
}

function taskPrompt(
  input: OrchestratorMcpDelegateTaskInput,
  increment: LaunchIncrementOutcome = {},
  reviewBrief: string | null = null,
  /** Where the worker finds sw-review, or null for none (reviewSkillHint.ts). */
  skillLine: string | null = REVIEW_SKILL_LOAD_LINE,
): string {
  const task = withIncrementBrief(input.task, increment);
  // `role` is deprecated: it adds no persona, only a pointer to the skill that
  // holds the procedure, and only where such a skill exists. A review task
  // also says who reviews whose work (review/reviewDelegation.ts).
  const body = reviewBrief === null ? task : `${reviewBrief}\n\n${task}`;
  return (input.role === "review" || reviewBrief !== null) && skillLine !== null
    ? `${skillLine}\n\n${body}`
    : body;
}

/**
 * The increment a worker started by `caller` works on (project/launchIncrement.ts),
 * resolved in the caller's checkout; a ref that does not resolve, or a
 * coordinator's missing one under `enforce`, fails the launch.
 */
function launchIncrementFor(
  project: Pick<Project, "id" | "workspaceRoot" | "workspaceSettings">,
  caller: Pick<
    OrchestrationV2ThreadProjection["thread"],
    "id" | "title" | "branch" | "worktreePath"
  >,
  input: { readonly ref: string | undefined },
  /** The state folder of the project's SpecWeave facts (1396); none in tests without a config. */
  stateDir?: string,
): Effect.Effect<LaunchIncrementOutcome, OrchestratorMcpFailure> {
  const workspaceRoot = project.workspaceRoot;
  // Plans live in an attached folder: a project with no folder runs its tasks without one.
  if (workspaceRoot === null)
    return Effect.succeed(
      input.ref === undefined || input.ref === "none"
        ? {}
        : {
            warning:
              "This project has no folder, so the task runs without an increment. Attach a folder or repository to plan increments.",
          },
    );
  return Effect.promise(async () =>
    resolveLaunchIncrement({
      workspaceRoot,
      worktreePath: caller.worktreePath ?? null,
      ref: input.ref,
      caller: {
        threadId: caller.id,
        title: caller.title ?? null,
        branch: caller.branch ?? null,
        worktreePath: caller.worktreePath ?? null,
      },
      isCoordinator: project.workspaceSettings?.coordinatorThreadId === caller.id,
      specweaveDeclined:
        stateDir === undefined
          ? project.workspaceSettings?.kind === "personal"
          : await launchPlansWithoutSpecweave(
              setupTargetOf({ ...project, workspaceRoot }, null, stateDir),
            ),
    }),
  ).pipe(
    Effect.flatMap((resolved) =>
      resolved.ok
        ? Effect.succeed(resolved.value)
        : Effect.fail(failure("invalid_request", resolved.message)),
    ),
  );
}

/**
 * Whether a delegated child's open question cards are its lead's to settle,
 * read the way the app's attention does (`subagentQuestionWait` in
 * client-runtime): a worker's own subagents report to it, but a project
 * coordinator's workers report to the person, so their cards stay the person's.
 * The coordinator is known by its default id or the project's own setting.
 */
export function childQuestionsGoToLead(
  leadThreadId: string,
  project: Parameters<typeof isProjectCoordinatorThreadId>[1],
): boolean {
  return (
    !leadThreadId.startsWith("project-coordinator:") &&
    !isProjectCoordinatorThreadId(leadThreadId, project)
  );
}

/** `heldQueuedMessages` for a thread whose queue holds messages; nothing otherwise. */
export function heldQueuedMessagesField(
  runs: ReadonlyArray<Pick<OrchestrationV2Run, "status" | "queueHeld">>,
): { readonly heldQueuedMessages?: number } {
  const heldQueuedMessages = heldQueuedRunCount(runs);
  return heldQueuedMessages > 0 ? { heldQueuedMessages } : {};
}

/**
 * What a sender is told when its message did not simply reach the thread: it
 * joined a held queue (not delivered), or it released one (those run after it).
 */
export function threadSendHeldQueueReport(input: {
  readonly run: Pick<OrchestrationV2Run, "status" | "queueHeld">;
  readonly runs: ReadonlyArray<Pick<OrchestrationV2Run, "status" | "queueHeld">>;
  readonly releasedHeldMessages: number;
}): Pick<
  OrchestratorMcpThreadSendResult,
  "queueHeld" | "heldQueuedMessages" | "releasedHeldMessages" | "notice"
> {
  const held = heldQueuedRunCount(input.runs);
  const plural = (count: number) => `${count} queued message${count === 1 ? "" : "s"}`;
  if (input.run.status === "queued" && input.run.queueHeld === true) {
    const others = held - 1;
    return {
      queueHeld: true,
      heldQueuedMessages: held,
      notice: `Not delivered: this thread's queue is held${
        others > 0 ? ` (${plural(others)} wait ahead of or with it)` : ""
      }, so the message waits until the queue is resumed by the user, by studio_queue_resume, or by another message sent there.`,
    };
  }
  if (input.releasedHeldMessages > 0)
    return {
      releasedHeldMessages: input.releasedHeldMessages,
      ...(held > 0 ? { heldQueuedMessages: held } : {}),
      notice: `${plural(input.releasedHeldMessages)} held on this thread will run after this one, in order.`,
    };
  if (held > 0)
    return {
      heldQueuedMessages: held,
      notice: `This thread's queue is held: ${plural(held)} will not run until the queue is resumed.`,
    };
  return {};
}

function threadDetail(
  projection: Pick<OrchestrationV2ThreadProjection, "thread" | "runs" | "runtimeRequests">,
  itemCount: number,
  servingEnvironmentId: EnvironmentId | null,
): OrchestratorMcpThreadDetail {
  const execution = projection.thread.execution ?? null;
  const latest = ThreadManagementService.latestRun(projection);
  const active = ThreadManagementService.latestActiveRun(projection);
  return {
    ...(projection.thread.lifecycleReceipt?.goal === undefined
      ? {}
      : { goal: projection.thread.lifecycleReceipt.goal }),
    threadId: projection.thread.id,
    projectId: projection.thread.projectId,
    title: projection.thread.title,
    createdBy: projection.thread.createdBy,
    creationSource: projection.thread.creationSource,
    status: active?.status ?? latest?.status ?? "idle",
    latestRunId: latest?.id ?? null,
    activeRunId: active?.id ?? null,
    providerInstanceId: projection.thread.modelSelection.instanceId,
    model: projection.thread.modelSelection.model,
    runtimeMode: projection.thread.runtimeMode,
    interactionMode: projection.thread.interactionMode,
    linkedPullRequest: projection.thread.linkedPullRequest ?? null,
    titleRegeneration:
      projection.thread.titleRegeneration === undefined ||
      projection.thread.titleRegeneration === null
        ? null
        : {
            requestId: projection.thread.titleRegeneration.requestId,
            startedAt: DateTime.formatIso(projection.thread.titleRegeneration.startedAt),
          },
    branch: projection.thread.branch,
    worktreePath: projection.thread.worktreePath,
    parentThreadId: projection.thread.lineage.parentThreadId,
    relationshipToParent: projection.thread.lineage.relationshipToParent,
    runCount: projection.runs.length,
    itemCount,
    pendingRequestCount: projection.runtimeRequests.filter(
      (request) => request.status === "pending",
    ).length,
    ...heldQueuedMessagesField(projection.runs),
    archived: projection.thread.archivedAt !== null,
    ...threadSettlement(projection.thread),
    ...threadExecutionFields(threadExecutionSummary(projection.thread), servingEnvironmentId),
    ...(execution === null || execution.history.length === 0
      ? {}
      : { executionHistory: execution.history }),
    ...(execution?.sourceRoot == null ? {} : { sourceRoot: execution.sourceRoot }),
    createdAt: DateTime.formatIso(projection.thread.createdAt),
    updatedAt: DateTime.formatIso(projection.thread.updatedAt),
  };
}

function threadRun(run: OrchestrationV2Run): OrchestratorMcpThreadRun {
  return {
    runId: run.id,
    ordinal: run.ordinal,
    status: run.status,
    providerInstanceId: run.modelSelection.instanceId,
    model: run.modelSelection.model,
    requestedAt: DateTime.formatIso(run.requestedAt),
    startedAt: run.startedAt === null ? null : DateTime.formatIso(run.startedAt),
    completedAt: run.completedAt === null ? null : DateTime.formatIso(run.completedAt),
  };
}

function jsonText(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function turnItemText(item: OrchestrationV2TurnItem): string | null {
  switch (item.type) {
    case "notification":
      return [item.summary, item.detail].filter((part) => part !== undefined).join("\n");
    case "user_message":
    case "assistant_message":
    case "reasoning":
      return item.text;
    case "proposed_plan":
      return item.markdown;
    case "todo_list":
      return [item.explanation, ...item.steps.map((step) => `[${step.status}] ${step.text}`)]
        .filter((line): line is string => line !== undefined)
        .join("\n");
    case "user_input_request":
      return jsonText(item.questions);
    case "file_change":
      return [
        item.fileName,
        item.additions === undefined && item.deletions === undefined
          ? undefined
          : `+${item.additions ?? 0} -${item.deletions ?? 0}`,
        fileChangePatchText(item) ?? item.newStr,
      ]
        .filter((line): line is string => line !== undefined)
        .join("\n");
    case "command_execution":
      return [`$ ${item.input}`, item.output]
        .filter((line): line is string => line !== undefined)
        .join("\n");
    case "file_search":
      return jsonText({ pattern: item.pattern, results: item.results });
    case "web_search":
      return jsonText({ patterns: item.patterns, results: item.results });
    case "approval_request":
      return item.prompt ?? item.requestKind;
    case "checkpoint":
      return jsonText(item.files);
    case "run_interrupt_result":
      return runInterruptResultDetail(item);
    case "run_interrupt_request":
    case "system_notice":
      return item.message;
    case "error":
      return item.failure.message;
    case "compaction":
      return item.summary ?? null;
    case "handoff":
      return item.summary ?? `${item.strategy} handoff to ${item.toProviderInstanceId}`;
    case "fork":
      return `Forked to thread ${item.targetThreadId}.`;
    case "thread_created":
      return `Created thread ${item.targetThreadId} with ${item.targetProviderInstanceId} (${item.targetModel}).`;
    case "secret_request":
      return `Asked the user for ${item.label}: ${item.secretStatus}.`;
    case "access_request":
      return `Asked the user for access (${item.accessTitle}): ${item.accessStatus}.`;
    case "subagent":
      return item.result ?? item.progress ?? item.prompt;
    case "dynamic_tool":
      return jsonText({ toolName: item.toolName, input: item.input, output: item.output });
  }
}

function timelineItem(input: {
  readonly row: OrchestrationV2ThreadProjection["visibleTurnItems"][number];
  readonly maxChars: number;
  readonly textOffset?: number;
  readonly messagesByThreadId: ReadonlyMap<ThreadId, OrchestrationV2ThreadProjection["messages"]>;
}): OrchestratorMcpThreadTimelineItem {
  const text = turnItemText(input.row.item);
  const offset = input.textOffset ?? 0;
  const end = offset + input.maxChars;
  const textTruncated = text !== null && text.length > end;
  const messageId =
    input.row.item.type === "user_message" || input.row.item.type === "assistant_message"
      ? input.row.item.messageId
      : null;
  const message =
    messageId === null
      ? undefined
      : input.messagesByThreadId
          .get(input.row.sourceThreadId)
          ?.find((candidate) => candidate.id === messageId);
  return {
    position: input.row.position,
    visibility: input.row.visibility,
    sourceThreadId: input.row.sourceThreadId,
    itemId: input.row.sourceItemId,
    runId: input.row.item.runId,
    messageId,
    createdBy: message?.createdBy ?? null,
    creationSource: message?.creationSource ?? null,
    type: input.row.item.type,
    status: input.row.item.status,
    title: input.row.item.title,
    text: text === null ? null : text.slice(offset, end),
    textTruncated,
    nextTextOffset: textTruncated ? end : null,
    updatedAt: DateTime.formatIso(input.row.item.updatedAt),
  };
}

import {
  projectDelegationTarget,
  projectUsesTracks,
  quotaBoostWorkerModel,
  callerWorkerModel,
  withProjectWorkerModel,
  workerModelUnderGrant,
  needsExplicitWorkerTarget,
  withProjectTrackRowOptions,
} from "../project/ProjectDelegation.ts";
import { type WorkerLaunch, workerLaunchWithRoom } from "../project/WorkerLaunchRoom.ts";
import {
  autoRoutingApplies,
  promptWithRoutingNote,
  routeWorkerTask,
  routedSelection,
  routedTarget,
  targetPinsModel,
  withStartEffort,
} from "../project/TaskRouting.ts";
import type { TaskClassificationInput } from "@specweave-studio/shared/taskRouting";
import { defaultWorkerModelSelection } from "@specweave-studio/shared/coordinatorDefault";
import { limitFallbackPairing, sameRunModel } from "@specweave-studio/shared/threadModelIdentity";
import {
  modelSelectionEffortValue,
  resolveEffort,
  withEffortSelection,
} from "@specweave-studio/shared/effortLevel";
import { upgradeLegacyUltracodeEffort } from "@specweave-studio/shared/model";
import {
  fitCodexSpeed,
  requestedCodexSpeed,
  requestedCodexSpeedUnavailable,
  withoutUnlistedCodexStandard,
  withTrackEntryCodexSpeed,
} from "@specweave-studio/shared/codexSpeed";
import { trackLaunchBaseline, withTrackEntryUltracode } from "@specweave-studio/shared/modelTracks";
import { workerFollowUpText } from "../project/workerFollowUp.ts";
import {
  launchIncrementFields,
  resolveLaunchIncrement,
  withIncrementBrief,
  type LaunchIncrementOutcome,
} from "../project/launchIncrement.ts";
import {
  launchPlansWithoutSpecweave,
  raiseSetupCardBeside,
  setupTargetOf,
  specweaveNeededLaunch,
} from "./toolkits/orchestrator/requestSpecweaveSetup.ts";
import { writeLaunchBinding } from "../project/ThreadIncrementProgress.ts";
import { delegatedRuntimeModeWarning, joinLaunchWarnings } from "./delegatedRuntimeMode.ts";
import { deriveDelegatedTaskThread } from "../orchestration-v2/IdAllocator.ts";
import { fileChangePatchText } from "../orchestration-v2/fileChangePatches.ts";
import { buildAdvisorBrief } from "../orchestration-v2/AdvisorBrief.ts";
import { resolveAdvisor } from "@specweave-studio/shared/advisor";
import { describeModel, isSameModel } from "@specweave-studio/shared/modelIdentity";
import { projectCompatibleProviders } from "../project/ProjectProviderCompatibility.ts";
import {
  type AdvisorCaller,
  type AdvisorPick,
  advisorFromResolution,
  advisorRefusal,
  advisorTaskTitle,
  consultAdvisor,
  type Refusable,
} from "./AdvisorConsult.ts";

/**
 * Harness-side limits on delegate_task fan-out and nesting. They sit at or
 * above what normal work needs (20 matches features.maxBatchThreads) and
 * stop runaway chains the prompt alone cannot stop.
 */
export const MAX_LIVE_CHILD_TASKS_PER_RUN = 20;
export const MAX_DELEGATION_DEPTH = 6;
/** Hard ceiling of the lineage walk, shared with stranded-subagent recovery. */
export const MAX_LINEAGE_WALK = 16;

export interface DelegationLimits {
  readonly maxLiveChildTasks: number;
  readonly maxDepth: number;
}

export const DEFAULT_DELEGATION_LIMITS: DelegationLimits = {
  maxLiveChildTasks: MAX_LIVE_CHILD_TASKS_PER_RUN,
  maxDepth: MAX_DELEGATION_DEPTH,
};

const TERMINAL_CHILD_TASK_STATUSES: ReadonlySet<OrchestrationV2Subagent["status"]> = new Set([
  "completed",
  "failed",
  "cancelled",
  "interrupted",
]);

/** Unfinished app-owned children that the given parent run started. */
export function liveChildTaskCount(
  parent: Pick<OrchestrationV2ThreadProjection, "thread" | "subagents">,
  parentRunId: RunId,
): number {
  return parent.subagents.filter(
    (task) =>
      task.origin === "app_owned" &&
      task.threadId === parent.thread.id &&
      task.runId === parentRunId &&
      !TERMINAL_CHILD_TASK_STATUSES.has(task.status),
  ).length;
}

/** Lineage may be absent on partial thread records; such a thread counts as a root. */
export interface LineageThread {
  readonly id: ThreadId;
  readonly lineage?: OrchestrationV2ThreadProjection["thread"]["lineage"] | undefined;
}

/**
 * One step of the lineage walk: the parent `thread` was delegated from, or
 * null when it is a root, not a subagent, or a parent already seen (a cycle).
 * The caller loads each parent and stops at MAX_LINEAGE_WALK steps or at a
 * parent it cannot load. Kept free of Effect so this module stays a plain
 * leaf of the large MCP service graph.
 */
export function delegationParentId(
  thread: LineageThread,
  seen: ReadonlySet<ThreadId>,
): ThreadId | null {
  const lineage = thread.lineage;
  if (lineage === undefined || lineage.relationshipToParent !== "subagent") return null;
  const parentId = lineage.parentThreadId;
  if (parentId === null || seen.has(parentId)) return null;
  return parentId;
}

/** A readable refusal when a new child would cross a limit, else null. */
export function delegationLimitRefusal(input: {
  readonly liveChildren: number;
  readonly parentDepth: number;
  readonly limits: DelegationLimits;
}): string | null {
  const { liveChildren, parentDepth, limits } = input;
  const advice = "Finish or cancel a child task, or do this step yourself.";
  if (liveChildren >= limits.maxLiveChildTasks) {
    return `Delegation limit reached: ${liveChildren} live child tasks in this run (max ${limits.maxLiveChildTasks}). ${advice}`;
  }
  if (parentDepth + 1 > limits.maxDepth) {
    return `Delegation limit reached: a new child would sit at depth ${parentDepth + 1} (max ${limits.maxDepth}). ${advice}`;
  }
  return null;
}

const effortField = (selection: Pick<ModelSelection, "options"> | undefined) => {
  const effort = modelSelectionEffortValue(selection);
  return effort === undefined ? {} : { effort };
};

const make = Effect.gen(function* () {
  // Where the projects' SpecWeave facts and setup cards are kept (1396).
  const stateDir = Option.getOrUndefined(
    Option.map(yield* Effect.serviceOption(ServerConfig.ServerConfig), (config) => config.stateDir),
  );
  const crypto = yield* Crypto.Crypto;
  const threadManagement = yield* ThreadManagementService.ThreadManagementService;
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  const serverSettings = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
  const providerAdapters = yield* ProviderAdapterRegistry.ProviderAdapterRegistryV2;
  const scheduledTasks = yield* ScheduledTaskService.ScheduledTaskService;
  const projects = yield* ProjectService.ProjectService;
  // Read only to find where a review worker can load sw-review (reviewSkillHint.ts).
  const reviewSkillFs = yield* Effect.serviceOption(FileSystem.FileSystem);
  // An advisor call reads its thread's consults and starts one under that
  // thread's lock, so calls from one thread cannot both start a child.
  const withAdvisorStartLock = makeThreadLock();
  // A review delegation checks its round limit and creates its child under
  // the delegating thread's lock, so parallel calls cannot share one slot.
  const withReviewStartLock = makeThreadLock();

  // Who answered an ask_user card, read from the card on the thread.
  const cardAnswers = {
    getRuntimeResponseContext: (threadId: ThreadId, requestId: RuntimeRequestId) =>
      threadManagement
        .getThreadRecords(threadId, ["turnItems"], { turnItemTypes: ["user_input_request"] })
        .pipe(
          Effect.map((records) => ({
            item: records.turnItems.find(
              (item) => item.type === "user_input_request" && item.requestId === requestId,
            ),
          })),
        ),
  };

  /** A caller-named project, which must exist before anything is recorded against it. */
  const requireProject = (projectId: ProjectId) =>
    projects.getById(projectId).pipe(
      Effect.mapError((error) =>
        failure("orchestration_error", `Unable to read project ${projectId}: ${error.message}`),
      ),
      Effect.flatMap(
        Option.match({
          onNone: () =>
            Effect.fail(failure("invalid_request", `Project ${projectId} was not found.`)),
          onSome: Effect.succeed,
        }),
      ),
    );

  /** Where an MCP-made routine's runs start; see scheduledTaskWorkspaceStrategy. */
  const routineWorkspaceStrategy = (
    boundToThread: boolean,
    project: Effect.Success<ReturnType<typeof requireProject>>,
  ) =>
    Effect.gen(function* () {
      if (boundToThread || Option.isNone(serverSettings)) return { type: "root" as const };
      const settings = yield* serverSettings.value.getSettings.pipe(
        Effect.orElseSucceed(() => null),
      );
      const resolved =
        settings === null ? null : resolveProjectSettings(settings, project.id, project);
      const separateClones =
        resolved !== null && projectUsesWorktrees(resolved)
          ? project.workspaceRoot === null
            ? false
            : yield* Effect.promise(() => holdsSeparateClones(project.workspaceRoot!))
          : false;
      return scheduledTaskWorkspaceStrategy({ boundToThread, resolved, separateClones });
    });

  /** The project's tier models, for a worker whose caller names a provider but no model. */
  const projectLaunchOptions = (
    project: Effect.Success<ReturnType<typeof requireProject>>,
    requested: OrchestratorMcpTarget | undefined,
    providers: ReadonlyArray<ServerProvider>,
    routing: WorkerRoutingOptions | undefined,
  ) =>
    Option.isNone(serverSettings)
      ? Effect.succeed({})
      : serverSettings.value.getSettings.pipe(
          Effect.flatMap((settings) =>
            DateTime.now.pipe(
              Effect.map((now) => ({
                modelTiers: resolveProjectSettings(settings, project.id, project).settings
                  .modelTiers,
                fitTrackSwitch:
                  routing?.autoRouting !== false &&
                  !targetPinsModel(requested) &&
                  projectUsesTracks(settings, project) &&
                  quotaBoostWorkerModel(
                    settings,
                    project,
                    providers,
                    DateTime.toEpochMillis(now),
                  ) === null,
              })),
            ),
          ),
          Effect.orElseSucceed(() => ({})),
        );

  /**
   * The project with its worker model resolved from Project settings (override
   * key first). A caller other than the coordinator working under a grant that
   * excludes that model's sign-in keeps its own model, as before.
   */
  const workerProjectOf = <P extends Effect.Success<ReturnType<typeof requireProject>>>(
    project: P,
    callerThreadId: ThreadId,
    work:
      | { readonly grant: { readonly accounts: Parameters<typeof workerModelUnderGrant>[2] & {} } }
      | undefined,
  ) =>
    (Option.isNone(serverSettings)
      ? Effect.succeed(project)
      : Effect.all([
          serverSettings.value.getSettings,
          providerRegistry.getProviders,
          DateTime.now,
        ]).pipe(
          Effect.map(([settings, providers, now]) =>
            withProjectWorkerModel(settings, project, providers, DateTime.toEpochMillis(now)),
          ),
          Effect.orElseSucceed(() => project),
        )
    ).pipe(
      Effect.map((resolved) => ({
        ...resolved,
        defaultModelSelection: workerModelUnderGrant(
          resolved.defaultModelSelection,
          project.workspaceSettings?.coordinatorThreadId === callerThreadId,
          work?.grant.accounts,
        ),
      })),
    );

  /** A client has no thread to inherit a model from, so it falls back to the project default. */
  const projectDefaultModelSelection = (
    project: Effect.Success<ReturnType<typeof requireProject>>,
  ) =>
    project.defaultModelSelection === null
      ? Effect.fail(
          failure(
            "invalid_request",
            `Project ${project.id} has no default model, so this caller cannot pick one for it.`,
          ),
        )
      : Effect.succeed(project.defaultModelSelection);
  const secretRequests = yield* SecretRequests.SecretRequests;
  const servingEnvironmentId = yield* Effect.serviceOption(
    ServerEnvironment.ServerEnvironment,
  ).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.succeed(null),
        onSome: (environment) => environment.getEnvironmentId,
      }),
    ),
  );

  const requireCapability = (scope: McpInvocationScope) =>
    scope.capabilities.has("orchestration")
      ? Effect.void
      : Effect.fail(
          failure(
            "capability_denied",
            "This MCP credential does not grant orchestration capabilities.",
          ),
        );

  const loadProjection = (threadId: ThreadId) =>
    threadManagement
      .getThreadRecords(
        threadId,
        [
          "runs",
          "messages",
          "subagents",
          "providerThreads",
          "providerTurns",
          "runtimeRequests",
          "contextTransfers",
          "turnItems",
        ],
        { turnItemTypes: [], messageRoles: ["user"] },
      )
      .pipe(
        Effect.mapError((error) =>
          failure(
            "orchestration_error",
            `Unable to read thread ${threadId}: ${errorMessage(error)}`,
          ),
        ),
      );

  /**
   * Only the named record kinds of a thread. The caller's own thread is read
   * on every MCP call, and on a long coordinator thread its messages, turn
   * items and provider turns run to thousands of rows; each tool reads the
   * kinds it uses.
   */
  const loadThreadKinds = <K extends ProjectionRecordField>(
    threadId: ThreadId,
    kinds: ReadonlyArray<K>,
  ) =>
    threadManagement
      .getThreadRecords(threadId, kinds, { turnItemTypes: [], messageRoles: ["user"] })
      .pipe(
        Effect.mapError((error) =>
          failure(
            "orchestration_error",
            `Unable to read thread ${threadId}: ${errorMessage(error)}`,
          ),
        ),
      );

  const loadProjectThread = (
    projectId: OrchestrationV2ThreadProjection["thread"]["projectId"],
    threadId: ThreadId,
  ) =>
    threadManagement
      .getProjectThreadRecords(
        { projectId, threadId },
        [
          "runs",
          "messages",
          "subagents",
          "providerThreads",
          "providerTurns",
          "runtimeRequests",
          "contextTransfers",
          "turnItems",
        ],
        { turnItemTypes: [], messageRoles: ["user"] },
      )
      .pipe(Effect.mapError(threadManagementFailure));

  /**
   * The caller's own thread and the most it may hand to threads it targets. A
   * thread caller is capped by its own modes; an OAuth client by the ceiling
   * chosen when it was approved.
   */
  const loadCaller = <K extends ProjectionRecordField = never>(
    scope: McpInvocationScope,
    kinds: ReadonlyArray<K> = [],
  ) =>
    Effect.gen(function* () {
      yield* requireCapability(scope);
      if (scope.thread === undefined) {
        return {
          parent: undefined,
          limits: {
            runtimeMode: clientRuntimeModeCeiling(scope.client),
            interactionMode: "default",
          } satisfies { runtimeMode: RuntimeMode; interactionMode: ProviderInteractionMode },
        } as const;
      }
      // Runs decide liveness and the caller's turn; other kinds only where a tool asks.
      const parent = yield* loadThreadKinds(scope.thread.threadId, ["runs", ...kinds]);
      return {
        parent,
        limits: {
          runtimeMode: parent.thread.runtimeMode,
          interactionMode: parent.thread.interactionMode,
        },
      } as const;
    });

  /** The caller's own thread, for operations that act as the caller. */
  const loadThreadCaller = <K extends ProjectionRecordField = never>(
    scope: McpInvocationScope,
    operation: string,
    kinds: ReadonlyArray<K> = [],
  ) =>
    Effect.gen(function* () {
      yield* requireCapability(scope);
      const threadScope = yield* requireThreadScope(scope, operation);
      const parent = yield* loadThreadKinds(threadScope.thread.threadId, ["runs", ...kinds]);
      return { scope: threadScope, parent } as const;
    });

  /** A target project: the one passed, else the calling thread's. */
  const resolveProjectTarget = (
    parent: Pick<OrchestrationV2ThreadProjection, "thread"> | undefined,
    projectId: ProjectId | undefined,
  ) =>
    projectId !== undefined
      ? Effect.succeed(projectId)
      : parent !== undefined
        ? Effect.succeed(parent.thread.projectId)
        : Effect.fail(
            failure(
              "target_required",
              "Pass projectId: this MCP client is not running inside a Persi thread.",
            ),
          );

  /** Any live thread in the environment. */
  const loadTargetThread = (threadId: ThreadId) =>
    Effect.gen(function* () {
      const shell = yield* threadManagement
        .getThreadShell(threadId)
        .pipe(Effect.mapError(threadManagementFailure));
      if (shell === null || shell.deletedAt !== null) {
        return yield* failure("thread_not_found", `Thread ${threadId} was not found.`);
      }
      return yield* loadProjectThread(shell.projectId, threadId);
    });

  /**
   * The text of a user message in the calling thread, without the wrapper a
   * worker follow-up carries. Only what the user wrote can be forwarded as theirs.
   */
  const forwardedUserText = (
    parent: Pick<OrchestrationV2ThreadProjection, "thread"> | undefined,
    messageId: MessageId,
  ) =>
    Effect.gen(function* () {
      if (parent === undefined)
        return yield* failure(
          "invalid_request",
          "forwardMessageId needs a caller running inside a Persi thread.",
        );
      const { messages } = yield* threadManagement
        .getThreadRecords(parent.thread.id, ["messages"], { messageIds: [messageId] })
        .pipe(Effect.mapError(threadManagementFailure));
      const message = messages.find((candidate) => candidate.id === messageId);
      if (message === undefined || message.role !== "user" || message.createdBy !== "user")
        return yield* failure(
          "invalid_request",
          `Message ${messageId} is not a message the user wrote in this thread.`,
        );
      const text = (workerFollowUpText(message) ?? message.text).trim();
      if (text === "")
        return yield* failure("invalid_request", `Message ${messageId} has no text to forward.`);
      return text;
    });

  /** The latest follow-up the user typed in the target thread that this message quotes whole. */
  const quotedFollowUpId = (
    parent: Pick<OrchestrationV2ThreadProjection, "thread"> | undefined,
    targetThreadId: ThreadId,
    message: string,
  ) =>
    Effect.gen(function* () {
      if (parent === undefined || parent.thread.id === targetThreadId) return undefined;
      const { messages } = yield* threadManagement
        .getThreadRecords(parent.thread.id, ["messages"])
        .pipe(Effect.mapError(threadManagementFailure));
      for (const candidate of messages.toReversed()) {
        if (
          candidate.role !== "user" ||
          candidate.createdBy !== "user" ||
          candidate.senderThreadId !== targetThreadId
        )
          continue;
        const words = workerFollowUpText(candidate)?.trim();
        // A short reply such as "ok" counts only when it stands alone or is quoted.
        if (
          words &&
          (message.trim() === words ||
            message.includes(`"${words}"`) ||
            (words.length >= 20 && message.includes(words)))
        )
          return candidate.id;
      }
      return undefined;
    });

  /**
   * Questions a thread still shows to the user that a message answers: async
   * ask_user cards, which stay open across turns until their card is answered.
   */
  const openMessageQuestions = (threadId: ThreadId) =>
    Effect.gen(function* () {
      // Only the cards still waiting are read, never the thread's answered history.
      const cards = yield* threadManagement.getThreadRecords(threadId, ["turnItems"], {
        turnItemTypes: ["user_input_request"],
        turnItemStatuses: ["waiting"],
        messageRoles: [],
      });
      const waiting = (cards.turnItems ?? []).flatMap((item) =>
        item.type === "user_input_request" && item.responseMode === "message" ? [item] : [],
      );
      if (waiting.length === 0) return [];
      // A Stop can cancel a request and leave its card waiting; only a pending request is open.
      const requests = yield* threadManagement.getThreadRecords(threadId, ["runtimeRequests"]);
      const pending = new Set(
        (requests.runtimeRequests ?? [])
          .filter((request) => request.status === "pending" && request.kind === "user_input")
          .map((request) => request.id),
      );
      return waiting
        .filter((item) => pending.has(item.requestId))
        .map((item) => ({
          requestId: item.requestId,
          header: item.questions[0]?.header ?? "Question",
          question: (item.questions[0]?.question ?? "").slice(0, 240),
        }));
    }).pipe(
      Effect.mapError((error) =>
        failure("orchestration_error", `Unable to read questions: ${errorMessage(error)}`),
      ),
    );

  const loadScopedThread = (scope: McpInvocationScope, threadId: ThreadId) =>
    Effect.gen(function* () {
      const caller = yield* loadCaller(scope);
      const target =
        caller.parent !== undefined && threadId === caller.parent.thread.id
          ? caller.parent
          : yield* loadTargetThread(threadId);
      return { ...caller, target } as const;
    });

  /**
   * A thread caller writes to another thread only while its own run is live,
   * so a credential that outlived its session cannot reach across threads.
   */
  const assertLiveCallerForOtherThread = (
    scope: McpInvocationScope,
    parent: Pick<OrchestrationV2ThreadProjection, "thread" | "runs"> | undefined,
    target: Pick<OrchestrationV2ThreadProjection, "thread">,
  ) =>
    Effect.gen(function* () {
      if (parent === undefined || target.thread.id === parent.thread.id) return;
      yield* assertLiveCaller(scope, parent);
      yield* assertPersonalChatBoundary(parent.thread.projectId, target.thread.projectId).pipe(
        Effect.provideService(ProjectService.ProjectService, projects),
      );
    });

  /**
   * Another machine's work under its grant: routines only when the grant
   * allows them, in a project it covers, and a bulk call reaches only a
   * project the grant covers and, in it, only the threads the grant's own
   * coordinator owns. A caller without a grant passes.
   */
  const refuseGrantRoutines = (
    scope: McpInvocationScope,
    parent: Pick<OrchestrationV2ThreadProjection, "thread"> | undefined,
    projectId: ProjectId | undefined,
  ) =>
    refuseGrantRoutineChange({ scope, caller: parent?.thread }, projectId).pipe(
      Effect.provideService(ProjectService.ProjectService, projects),
    );
  /**
   * What a routine saved under another machine's grant records, in the same
   * save: the grant, the sign-ins it allowed and the most the caller could run
   * with (no more than the grant's cap). The routine runs only within them
   * (ScheduledTaskGrantGate). Undefined for a caller without a grant.
   */
  const routineGrantOf = (
    work: WorkGrantContext | undefined,
    limits: { readonly runtimeMode: RuntimeMode },
    modelSelection: ModelSelection,
  ) =>
    work === undefined
      ? Effect.succeed(undefined)
      : assertAccountInGrant(work, modelSelection.instanceId).pipe(
          Effect.as({
            grantedBy: {
              coordinatorEnvironmentId: work.grant.coordinatorEnvironmentId,
              runtimeCap: limits.runtimeMode,
              accounts: work.grant.accounts,
              ...(work.grant.kind === "own" ? { kind: "own" as const } : {}),
            } satisfies ScheduledTaskGrantedBy,
          }),
        );
  /** See routineOwnership: a `team` grantee changes only routines its own grant made. */
  const refuseOthersRoutine = (
    work: WorkGrantContext | undefined,
    task: Pick<ScheduledTask, "id" | "title">,
  ) => refuseOthersRoutineFor(scheduledTasks.readGrant, work, task, "change");
  const grantForProject = (
    scope: McpInvocationScope,
    parent: Pick<OrchestrationV2ThreadProjection, "thread"> | undefined,
    projectId: ProjectId,
  ) =>
    assertProjectReadable({ scope, caller: parent?.thread }, projectId).pipe(
      Effect.provideService(ProjectService.ProjectService, projects),
    );

  /** Scheduled work outside the caller's project needs a live run and a writable boundary. */
  const assertLiveCallerForOtherProject = (
    scope: McpInvocationScope,
    parent: Pick<OrchestrationV2ThreadProjection, "thread" | "runs"> | undefined,
    projectId: ProjectId,
  ) =>
    Effect.gen(function* () {
      if (parent === undefined || projectId === parent.thread.projectId) return;
      yield* assertLiveCaller(scope, parent);
      yield* assertPersonalChatBoundary(parent.thread.projectId, projectId).pipe(
        Effect.provideService(ProjectService.ProjectService, projects),
      );
    });

  const assertLiveCaller = (
    scope: McpInvocationScope,
    parent: Pick<OrchestrationV2ThreadProjection, "thread" | "runs">,
  ) =>
    liveParent(scope, parent).pipe(
      Effect.flatMap((verdict) =>
        verdict.live
          ? Effect.void
          : Effect.fail(failure(verdict.code ?? "parent_not_active", verdict.message)),
      ),
    );

  /** Whether the calling thread's provider may still act; see `callerLiveness`. */
  const parentLiveness = (
    scope: McpInvocationScope,
    parent: Pick<OrchestrationV2ThreadProjection, "thread" | "runs">,
  ) =>
    scope.thread === undefined
      ? ({ live: false, message: "The calling provider has no thread." } as const)
      : callerLiveness({
          thread: parent.thread,
          activeTurnProviderInstanceId:
            ThreadManagementService.latestActiveRun(parent)?.providerInstanceId,
          caller: scope.thread,
        });

  /**
   * `parentLiveness` once Stop is counted: between turns, an agent a stopped
   * turn left running changes nothing until the thread's next message.
   */
  const liveParent = (
    scope: McpInvocationScope,
    parent: Pick<OrchestrationV2ThreadProjection, "thread" | "runs">,
  ) =>
    Effect.gen(function* () {
      const verdict = parentLiveness(scope, parent);
      if (!verdict.live || verdict.turn === "active") return verdict;
      const { turnItems } = yield* threadManagement
        .getThreadRecords(parent.thread.id, ["turnItems"], {
          turnItemTypes: ["run_interrupt_request"],
        })
        .pipe(
          Effect.mapError((error) =>
            failure(
              "orchestration_error",
              `Unable to read thread ${parent.thread.id}: ${errorMessage(error)}`,
            ),
          ),
        );
      return afterStop(
        verdict,
        parent.thread.id,
        lastTurnWasStopped({ runs: parent.runs, turnItems }),
      );
    });

  /**
   * The run whose timeline records what the caller starts: its live turn, or
   * between turns (a provider's background agent or workflow calling after
   * its turn ended) the thread's last turn. `delegate` needs that turn to have
   * completed, so the task's result can wake the thread; anything else that
   * ended it (Stop, a failure, a rollback) keeps it from taking new work.
   */
  const callerRun = (
    scope: McpThreadInvocationScope,
    parent: Pick<OrchestrationV2ThreadProjection, "thread" | "runs">,
    use: "delegate" | "record",
  ) =>
    Effect.gen(function* () {
      const verdict = yield* liveParent(scope, parent);
      if (!verdict.live)
        return yield* failure(verdict.code ?? "parent_not_active", verdict.message);
      const activeRun = ThreadManagementService.latestActiveRun(parent);
      if (activeRun !== undefined) {
        if (activeRun.rootNodeId === null) {
          return yield* failure(
            "parent_not_active",
            `Thread ${parent.thread.id}'s turn is still starting. Retry in a few seconds.`,
          );
        }
        return { ...activeRun, rootNodeId: activeRun.rootNodeId };
      }
      const lastTurn = parent.runs
        .filter((run) => run.status !== "queued" && run.rootNodeId !== null)
        .toSorted((left, right) => right.ordinal - left.ordinal)[0];
      const disposition = lastTurn?.delegatedCompletion?.disposition;
      if (
        lastTurn === undefined ||
        lastTurn.rootNodeId === null ||
        (use === "delegate" &&
          (lastTurn.status !== "completed" ||
            disposition === "stopped" ||
            disposition === "disposed"))
      ) {
        return yield* failure(
          "parent_not_active",
          lastTurn === undefined
            ? `Thread ${parent.thread.id} has no turn to record this in yet.`
            : `Thread ${parent.thread.id}'s last turn ended with status ${lastTurn.status}${
                disposition === "stopped" ? " and was stopped" : ""
              }, so it takes no new delegated tasks until its next message. Use studio_thread_launch to start the work as its own thread instead.`,
        );
      }
      return { ...lastTurn, rootNodeId: lastTurn.rootNodeId };
    });

  const loadReadableThread = (scope: McpInvocationScope, threadId: ThreadId) =>
    Effect.gen(function* () {
      const { parent } = yield* loadCaller(scope);
      const shell = yield* threadManagement
        .getThreadShell(threadId)
        .pipe(Effect.mapError(threadManagementFailure));
      if (shell === null || shell.deletedAt !== null) {
        return yield* failure("thread_not_found", `Thread ${threadId} is no longer available.`);
      }
      const isRemoteCoordinator = scope.client?.principal?.kind === "coordinator";
      if (
        isRemoteCoordinator ||
        (parent !== undefined && parent.thread.projectId !== shell.projectId)
      ) {
        const targetProject = yield* projects
          .getById(shell.projectId)
          .pipe(Effect.orElseSucceed(() => Option.none<Project>()));
        if (Option.isSome(targetProject) && isPersonalAssistantProject(targetProject.value)) {
          return yield* failure(
            isRemoteCoordinator ? "outside_grant_scope" : "capability_denied",
            `Personal assistant threads stay on this machine and cannot be read from another project or machine.${
              isRemoteCoordinator ? "" : ` ${PERSONAL_CHAT_PUSH_REFUSAL}`
            }`,
          );
        }
      }
      const target = yield* threadManagement
        .getProjectThreadRecords({ projectId: shell.projectId, threadId }, [
          "runs",
          "runtimeRequests",
          "contextTransfers",
        ])
        .pipe(Effect.mapError(threadManagementFailure));
      return { parent, target } as const;
    });

  const loadProviders = providerRegistry.getProviders;

  /**
   * The worker model a new thread in the project starts on when its caller
   * names none, moved off a provider with no room (see workerLaunchWithRoom).
   * Null when neither the project nor (for its coordinator) the host names one.
   */
  const coordinatorWorkerLaunch = (
    project: Effect.Success<ReturnType<typeof requireProject>>,
    caller: Pick<
      OrchestrationV2ThreadProjection["thread"],
      "id" | "modelSelection" | "runtimeMode" | "interactionMode"
    >,
    providers: ReadonlyArray<ServerProvider>,
    hostDefault: ModelSelection | null,
    // A review moved off a full source takes only its model and effort (1506).
    review = false,
  ) => {
    const preferred = callerWorkerModel(project, caller.id, hostDefault);
    return preferred === null
      ? Effect.succeed(null)
      : workerLaunchWithRoom({
          project,
          preferred,
          coordinator: caller.modelSelection,
          providers,
          review,
          runtimePolicy: {
            runtimeMode: caller.runtimeMode,
            interactionMode: caller.interactionMode,
          },
        });
  };

  /**
   * Instance ids the adapter registry resolves — the same lookup a
   * `delegated_task.request` performs when it runs. Capability reporting and
   * target resolution must not advertise a set narrower (or wider) than what
   * dispatch can actually serve.
   */
  const loadOrchestrationCapableInstanceIds = () =>
    providerAdapters.list().pipe(Effect.map((instanceIds) => new Set(instanceIds)));

  /**
   * Provider snapshots only re-probe while a client is in the foreground, so an
   * unattended agent can see a provider as unavailable after it was fixed.
   * Re-probe the requested instance once before refusing it.
   */
  const resolveTargetRechecking = (input: Parameters<typeof resolveTarget>[0]) => {
    const instanceId =
      input.target?.providerInstanceId ??
      (input.target?.driverKind === undefined
        ? input.parent.thread.modelSelection.instanceId
        : undefined);
    const resolved = resolveTarget(input);
    if (instanceId === undefined) return resolved;
    return resolved.pipe(
      Effect.catchIf(
        (error) => error.code === "provider_unavailable",
        () =>
          providerRegistry
            .refreshInstance(instanceId)
            .pipe(Effect.flatMap((providers) => resolveTarget({ ...input, providers }))),
      ),
    );
  };

  const resolveTarget = (input: {
    readonly parent: Pick<OrchestrationV2ThreadProjection, "thread"> &
      Partial<Pick<OrchestrationV2ThreadProjection, "messages" | "runs">>;
    readonly target: OrchestratorMcpTarget | undefined;
    readonly providers: ReadonlyArray<ServerProvider>;
    /** An unnamed launch may resolve against a different model after routing. */
    readonly fitTrackSwitch?: boolean;
    /** Picks the tier when a provider is named without a model: complex means frontier. */
    readonly taskLane?: ModelLane | undefined;
    readonly modelTiers?: ProviderModelTiers | undefined;
  }): Effect.Effect<ResolvedTarget, OrchestratorMcpFailure> =>
    Effect.gen(function* () {
      const requestedInstanceId = input.target?.providerInstanceId;
      const requestedDriver = input.target?.driverKind;
      const orchestrationCapableInstanceIds = yield* loadOrchestrationCapableInstanceIds();
      let instanceId = requestedInstanceId;

      if (instanceId === undefined && requestedDriver !== undefined) {
        const candidates = input.providers.filter(
          (provider) =>
            provider.driver === requestedDriver &&
            orchestrationCapableInstanceIds.has(provider.instanceId),
        );
        if (candidates.length === 0) {
          return yield* failure(
            "provider_unavailable",
            `No V2 provider adapter is registered for driver ${requestedDriver}.`,
          );
        }
        // Inherit the parent's instance only when it can actually serve the
        // child; an unavailable parent yields to a healthy instance of the
        // requested driver rather than failing the delegation.
        const inheritedCandidate = candidates.find(
          (candidate) =>
            candidate.instanceId === input.parent.thread.modelSelection.instanceId &&
            providerConstraints(candidate, true).length === 0,
        );
        const availableCandidate = candidates.find(
          (candidate) => providerConstraints(candidate, true).length === 0,
        );
        instanceId = inheritedCandidate?.instanceId ?? availableCandidate?.instanceId;
        if (instanceId === undefined) {
          return yield* failure(
            "provider_unavailable",
            `No available V2 provider instance for driver ${requestedDriver}.`,
          );
        }
      }
      instanceId ??= input.parent.thread.modelSelection.instanceId;

      const provider = input.providers.find((candidate) => candidate.instanceId === instanceId);
      if (provider === undefined) {
        return yield* failure(
          "provider_unavailable",
          `Provider instance ${instanceId} is not registered.`,
        );
      }
      if (requestedDriver !== undefined && provider.driver !== requestedDriver) {
        return yield* failure(
          "invalid_request",
          `Provider instance ${instanceId} uses driver ${provider.driver}, not ${requestedDriver}.`,
        );
      }
      const constraints = providerConstraints(
        provider,
        orchestrationCapableInstanceIds.has(provider.instanceId),
      );
      if (constraints.length > 0) {
        return yield* failure(
          "provider_unavailable",
          `Provider ${instanceId} cannot run a child task: ${constraints.join(" ")}`,
        );
      }

      const inheritedSelection = input.parent.thread.modelSelection;
      const requestedModel = input.target?.model;
      // A provider named without a model starts on its tier model.
      const tierModel =
        requestedModel === undefined &&
        (requestedInstanceId !== undefined || requestedDriver !== undefined)
          ? launchTierModel({
              provider,
              tier: input.target?.tier,
              taskLane: input.taskLane,
              tiers: input.modelTiers,
            })
          : undefined;
      const model =
        requestedModel ??
        tierModel ??
        (instanceId === inheritedSelection.instanceId
          ? inheritedSelection.model
          : provider?.models[0]?.slug);
      if (model === undefined) {
        return yield* failure(
          "model_unavailable",
          `Provider ${instanceId} has no model available for inheritance.`,
        );
      }
      if (
        requestedModel !== undefined &&
        provider !== undefined &&
        provider.models.length > 0 &&
        !provider.models.some((candidate) => candidate.slug === requestedModel)
      ) {
        return yield* failure(
          "model_unavailable",
          `Model ${requestedModel} is not advertised by provider ${instanceId}.`,
        );
      }

      const descriptors = provider.models.find((candidate) => candidate.slug === model)
        ?.capabilities?.optionDescriptors;
      // Callers written when Ultracode was an effort level keep working.
      const upgradedOptions =
        input.target?.options === undefined || descriptors === undefined
          ? input.target?.options
          : (upgradeLegacyUltracodeEffort(descriptors, input.target.options) ?? undefined);
      // Standard runs on every Codex model; where the catalog offers no speed
      // choice an explicit Standard is simply dropped, never refused (1570).
      const speedOptions =
        provider.driver === "codex"
          ? withoutUnlistedCodexStandard(upgradedOptions, descriptors)
          : upgradedOptions;
      // The original request goes to routedTarget again. An intermediate model
      // without the switch must not reject it before the track can choose.
      const switches = speedOptions?.filter((item) => item.id === "ultracode");
      const fitSwitch =
        input.fitTrackSwitch &&
        switches?.length === 1 &&
        typeof switches[0]?.value === "boolean" &&
        !descriptors?.some((item) => item.id === "ultracode" && item.type === "boolean");
      const requestedOptions = fitSwitch
        ? speedOptions?.length === 1
          ? undefined
          : speedOptions?.filter((item) => item.id !== "ultracode")
        : speedOptions;
      const unsupportedSpeed =
        provider.driver === "codex"
          ? requestedCodexSpeedUnavailable(requestedOptions, descriptors)
          : undefined;
      if (unsupportedSpeed !== undefined)
        return yield* failure(
          "invalid_request",
          `Codex speed "${unsupportedSpeed}" is unavailable for ${model} on ${instanceId}.`,
        );
      if (requestedOptions !== undefined) {
        const invalid = invalidOptionSelections(requestedOptions, descriptors);
        if (invalid.length > 0) {
          return yield* failure(
            "invalid_request",
            `Model ${model} on provider ${instanceId} rejected options: ${invalid.join(" ")}`,
          );
        }
      }
      const sameModelAsParent =
        instanceId === inheritedSelection.instanceId && model === inheritedSelection.model;
      let options = requestedOptions;
      let ultracodeFromEffort = false;
      const requestedEffort = input.target?.effort;
      if (requestedEffort !== undefined) {
        const resolved = resolveEffort(requestedEffort, descriptors);
        if (!resolved.ok) {
          return yield* failure(
            "invalid_request",
            `Model ${model} on provider ${instanceId} cannot run at effort "${requestedEffort}": ${resolved.message}`,
          );
        }
        ultracodeFromEffort = resolved.ultracode === true;
        // The effort the caller names wins over an inherited or default value.
        options = withEffortSelection(
          requestedOptions ?? (sameModelAsParent ? inheritedSelection.options : undefined),
          resolved,
        );
      }

      // A worker that inherits its parent's model stands in for what the parent
      // stands in for; one whose caller named a provider, driver or model does not.
      const parentStandsInFor =
        !(input.target?.providerInstanceId || input.target?.driverKind || input.target?.model) &&
        sameModelAsParent
          ? ((limitFallbackPairing(
              input.parent.messages ?? [],
              input.parent.runs ?? [],
              inheritedSelection,
              input.parent.thread.launchFallbackFrom,
            )?.original as ModelSelection | undefined) ?? null)
          : null;
      const selection =
        sameModelAsParent && options === undefined
          ? inheritedSelection
          : { instanceId, model, ...(options === undefined ? {} : { options }) };
      return {
        modelSelection: fitCodexSpeed(selection, input.providers),
        ...(ultracodeFromEffort ? { ultracodeFromEffort } : {}),
        ...(parentStandsInFor === null ? {} : { launchFallbackFrom: parentStandsInFor }),
      };
    });

  /**
   * The reviewer for a review delegation, from the project's reviewer order
   * and the increment's `## Review` policy (review/reviewDelegation.ts).
   * `named` is the model the caller picked, checked but never replaced.
   */
  const reviewDelegationFor = (input: {
    readonly project: Effect.Success<ReturnType<typeof requireProject>>;
    readonly parent: Pick<OrchestrationV2ThreadProjection, "thread">;
    readonly providers: ReadonlyArray<ServerProvider>;
    readonly policy: IncrementReviewPolicy | null;
    readonly named: ModelSelection | null;
    /** False when the round will be refused anyway: nothing is read for it. */
    readonly refreshUsage?: boolean | undefined;
  }) =>
    Effect.gen(function* () {
      const preferences = Option.isNone(serverSettings)
        ? DEFAULT_SERVER_SETTINGS
        : yield* serverSettings.value.getSettings.pipe(
            Effect.orElseSucceed(() => DEFAULT_SERVER_SETTINGS),
          );
      const settings = resolveProjectSettings(
        preferences,
        input.project.id,
        input.project,
      ).settings;
      // A named reviewer runs as asked; a pick first reads stale reviewer usage
      // again, within a bound (reviewerUsageRefresh.ts).
      const providers =
        input.named !== null || input.refreshUsage === false
          ? input.providers
          : yield* refreshReviewerUsage({
              registry: providerRegistry,
              providers: input.providers,
              // The same order the pick walks, the increment's policy applied.
              candidates: reviewDelegationOrder({
                providers: input.providers,
                reviewers: settings.adversarialReview.reviewers,
                tier: settings.adversarialReview.tier,
                tiers: settings.modelTiers,
                sourceOrder: settings.defaultModelProviders,
                policy: input.policy,
              }),
              author: input.parent.thread.modelSelection,
              nowMs: DateTime.toEpochMillis(yield* DateTime.now),
            });
      // Read after the refresh: a reading newer than the clock counts as unknown.
      const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
      const limited = new Set<string>(simulatedUsageLimitInstances(yield* ProviderFallbackEnv));
      for (const instanceId of yield* heldInstances(nowMs)) limited.add(instanceId);
      return reviewDelegationTarget({
        providers,
        author: input.parent.thread.modelSelection,
        named: input.named,
        reviewers: settings.adversarialReview.reviewers,
        tier: settings.adversarialReview.tier,
        tiers: settings.modelTiers,
        excludedModels: settings.providerLimitExcludedModels,
        sourceOrder: settings.defaultModelProviders,
        policy: input.policy,
        nowMs,
        limitedInstanceIds: limited,
        heldSelections: yield* heldLimitSources(nowMs),
      });
    });

  /**
   * The picked reviewer as a launch target. A deep policy asks for extra-high
   * effort; a model with no such option runs at its default rather than failing.
   */
  const reviewerTarget = (input: {
    readonly parent: Pick<OrchestrationV2ThreadProjection, "thread">;
    readonly providers: ReadonlyArray<ServerProvider>;
    readonly selection: ModelSelection;
    readonly effort: string | undefined;
    readonly deep: boolean;
    /** The caller's own options; only an explicit speed is taken from them (1570). */
    readonly requested?: ReadonlyArray<ProviderOptionSelection> | undefined;
  }) => {
    // The entry's own options (its saved effort) travel with it; a named effort replaces them.
    const fitted = fitCodexSpeed(input.selection, input.providers).options;
    // An explicit speed replaces the row's and is validated against the picked
    // reviewer, so a policy pick never drops or silently downgrades it.
    const requestedSpeed = input.requested?.find(({ id }) => id === "serviceTier");
    const codexReviewer = input.providers.some(
      ({ instanceId, driver }) => instanceId === input.selection.instanceId && driver === "codex",
    );
    const fasterTier = requestedCodexSpeed(input.requested);
    if (!codexReviewer && fasterTier !== undefined)
      return Effect.fail(
        failure(
          "invalid_request",
          `Codex speed "${fasterTier}" is unavailable for ${input.selection.model} on ${input.selection.instanceId}.`,
        ),
      );
    const saved =
      requestedSpeed === undefined || !codexReviewer
        ? fitted
        : [...(fitted ?? []).filter(({ id }) => id !== "serviceTier"), requestedSpeed];
    const base = {
      providerInstanceId: input.selection.instanceId,
      model: input.selection.model,
      ...(saved === undefined ? {} : { options: saved }),
    } as OrchestratorMcpTarget;
    if (input.effort !== undefined)
      return resolveTargetRechecking({
        parent: input.parent,
        target: { ...base, effort: input.effort } as OrchestratorMcpTarget,
        providers: input.providers,
      });
    // A saved effort is the person's choice and wins over the deep policy's extra high.
    if (!input.deep || modelSelectionEffortValue(input.selection) !== undefined)
      return resolveTargetRechecking({
        parent: input.parent,
        target: base,
        providers: input.providers,
      });
    return resolveTargetRechecking({
      parent: input.parent,
      target: { ...base, effort: "xhigh" } as OrchestratorMcpTarget,
      providers: input.providers,
    }).pipe(
      Effect.catchIf(
        (error) => error.code === "invalid_request",
        () =>
          resolveTargetRechecking({
            parent: input.parent,
            target: base,
            providers: input.providers,
          }),
      ),
    );
  };

  /** A named model on a Tracks project takes options from the row it matches. */
  const namedOnTrackRow = (
    settings: Parameters<typeof withProjectTrackRowOptions>[0],
    project: Parameters<typeof withProjectTrackRowOptions>[1],
    baseline: ResolvedTarget,
    providers: ReadonlyArray<ServerProvider>,
    unrouted: { readonly target: ResolvedTarget; readonly routing: TaskRoutingDecision | null },
  ) => {
    const modelSelection = withProjectTrackRowOptions(
      settings,
      project,
      baseline.modelSelection,
      providers,
    );
    return modelSelection === baseline.modelSelection
      ? unrouted
      : { ...unrouted, target: { ...baseline, modelSelection } };
  };

  /**
   * Auto model routing on top of a resolved worker target (see
   * project/TaskRouting.ts): only when nothing named a model and the app
   * picks it (a coordinator's worker) or the caller passed a task class.
   * A routed target that fails to resolve keeps the baseline.
   */
  const routeResolvedTarget = (input: {
    readonly project: Effect.Success<ReturnType<typeof requireProject>>;
    readonly parent: Pick<OrchestrationV2ThreadProjection, "thread">;
    readonly requested: OrchestratorMcpTarget | undefined;
    readonly taskClass: TaskClass | undefined;
    readonly taskLane: ModelLane | undefined;
    readonly task: TaskClassificationInput;
    readonly providers: ReadonlyArray<ServerProvider>;
    readonly baseline: ResolvedTarget;
    readonly appPicked: boolean;
    /** Review work (`role` or `taskClass`): a named reviewer never takes a row's Ultracode. */
    readonly review?: boolean;
    readonly options: WorkerRoutingOptions | undefined;
  }) =>
    Effect.gen(function* () {
      const unrouted = { target: input.baseline, routing: null as TaskRoutingDecision | null };
      const settings = Option.isNone(serverSettings)
        ? null
        : yield* serverSettings.value.getSettings.pipe(Effect.orElseSucceed(() => null));
      // A worker a quota boost started stays on the boost's model: the person
      // chose it for new threads until that quota resets.
      const boost =
        settings === null || targetPinsModel(input.requested)
          ? null
          : quotaBoostWorkerModel(
              settings,
              input.project,
              input.providers,
              DateTime.toEpochMillis(yield* DateTime.now),
            );
      if (
        boost !== null &&
        boost.instanceId === input.baseline.modelSelection.instanceId &&
        boost.model === input.baseline.modelSelection.model
      )
        return unrouted;
      const tracks = settings !== null && projectUsesTracks(settings, input.project);
      if (
        input.options?.autoRouting === false ||
        !autoRoutingApplies({
          pinned: targetPinsModel(input.requested),
          tracks,
          isCoordinator:
            input.project.workspaceSettings?.coordinatorThreadId === input.parent.thread.id,
          taskClass: input.taskClass,
          taskLane: input.taskLane,
        })
      )
        return settings !== null &&
          tracks &&
          targetPinsModel(input.requested) &&
          input.taskClass !== "review" &&
          input.review !== true
          ? namedOnTrackRow(settings, input.project, input.baseline, input.providers, unrouted)
          : unrouted;
      const decision = yield* routeWorkerTask({
        project: input.project,
        baseline: trackLaunchBaseline(
          input.baseline.modelSelection,
          tracks &&
            input.appPicked &&
            !input.baseline.ultracodeFromEffort &&
            !input.requested?.options?.some(
              (option) =>
                option.id === "ultracode" ||
                (option.id === "effort" && option.value === "ultracode"),
            ),
        ),
        providers: input.providers,
        task: { ...input.task, hint: input.taskClass },
        laneHint: input.taskLane,
        runnableInstanceIds: yield* loadOrchestrationCapableInstanceIds(),
        settings: serverSettings,
      });
      if (decision === null) return unrouted;
      // The worker keeps its own options when it stays on the baseline model.
      if (!decision.moved)
        return {
          target:
            decision.selection === input.baseline.modelSelection
              ? input.baseline
              : { ...input.baseline, modelSelection: decision.selection },
          routing: decision,
        };
      const moved = yield* resolveTarget({
        parent: input.parent,
        target: routedTarget(decision, input.requested),
        fitTrackSwitch: tracks,
        providers: input.providers,
      }).pipe(Effect.option);
      if (Option.isNone(moved)) {
        if (decision.lane !== undefined)
          return yield* failure(
            "model_unavailable",
            `Could not start the selected ${decision.lane} model ${decision.selection.model}. The lane's baseline was not substituted; choose compatible options or update the model lane.`,
          );
        return {
          target: input.baseline,
          routing: {
            ...decision,
            moved: false,
            selection: decision.baseline,
            escalation: null,
            reason: `Could not start on ${decision.selection.model}: kept ${decision.baseline.model}.`,
          },
        };
      }
      const modelSelection = routedSelection(
        decision,
        withTrackEntryCodexSpeed(
          withTrackEntryUltracode(moved.value.modelSelection, decision.selection, input.providers),
          decision.selection,
          input.providers,
        ),
        input.providers,
      );
      return {
        target: { ...moved.value, modelSelection },
        routing: { ...decision, selection: modelSelection },
      };
    });

  const requestKey = (clientRequestId: string | undefined): Effect.Effect<string> =>
    clientRequestId === undefined
      ? crypto.randomUUIDv4.pipe(Effect.orDie)
      : Effect.succeed(clientRequestId);

  const readTask = (
    scope: McpThreadInvocationScope,
    taskId: NodeId,
    waitTimedOut = false,
    acknowledgeTerminal = false,
    acknowledgementOperation = "task-status-acknowledge",
    observedResultTransferId?:
      | OrchestrationV2ThreadProjection["contextTransfers"][number]["id"]
      | null,
  ): Effect.Effect<OrchestratorMcpDelegateTaskResult, OrchestratorMcpFailure> =>
    Effect.gen(function* () {
      yield* requireCapability(scope);
      const parentProjection = yield* loadProjection(scope.thread.threadId);
      const task = parentProjection.subagents.find(
        (candidate) =>
          candidate.id === taskId &&
          candidate.origin === "app_owned" &&
          candidate.threadId === scope.thread.threadId,
      );
      if (task === undefined || task.childThreadId === null) {
        return yield* failure(
          "task_not_found",
          `Delegated task ${taskId} does not belong to thread ${scope.thread.threadId}.`,
        );
      }
      const childControls = yield* threadManagement
        .getThreadRecords(
          task.childThreadId,
          ["runs", "messages", "contextTransfers", "subagents", "providerThreads"],
          { messageRoles: ["user"] },
        )
        .pipe(Effect.mapError(threadManagementFailure));
      const childRun = delegatedTaskRun(childControls, task);
      const terminalRun = latestTerminalResultRun(childControls, childRun);
      const progress = delegatedTaskProgress(childControls);
      const resultRunIds = [
        ...new Set(
          [progress.resultRun?.id, terminalRun?.id].filter((id): id is RunId => id !== undefined),
        ),
      ];
      const resultRecords = yield* threadManagement
        .getThreadRecords(task.childThreadId, ["messages", "turnItems"], {
          messageRoles: ["assistant"],
          messageRunIds: resultRunIds,
          turnItemRunIds: resultRunIds,
          turnItemTypes: ["assistant_message", "error"],
        })
        .pipe(Effect.mapError(threadManagementFailure));
      const childProjection = {
        ...childControls,
        messages: [...childControls.messages, ...resultRecords.messages],
        turnItems: resultRecords.turnItems,
      };
      // A restart cut the child's run and its continuation has not settled, or
      // the child started working again after this read.
      // Wait for the parent projection before accepting an advisor failure.
      // A limit continuation may already be starting in that same child.
      const heldForContinuation =
        task.result === null &&
        progress.state === "result_available" &&
        ((task.purpose === "advisor" && progress.resultRun?.status === "failed") ||
          (yield* threadManagement
            .delegatedTaskResultPending(task.childThreadId)
            .pipe(Effect.mapError(threadManagementFailure))));
      const workState =
        task.result !== null
          ? "result_available"
          : heldForContinuation
            ? "working"
            : progress.state;
      const status =
        task.result !== null
          ? taskStatusForRun(
              task.status === "completed" ||
                task.status === "failed" ||
                task.status === "cancelled" ||
                task.status === "interrupted"
                ? { status: task.status }
                : childRun,
            )
          : workState === "result_available"
            ? taskStatusForRun(progress.resultRun ?? childRun)
            : taskStatusForRun(childRun) === "queued"
              ? "queued"
              : "running";
      const derivedResult =
        task.result !== null
          ? task.result
          : progress.resultRun !== undefined && isTerminalTaskStatus(status)
            ? subagentResultForRun(childProjection, progress.resultRun).text
            : null;
      const resultTransfers = parentProjection.contextTransfers.filter(
        (transfer) =>
          transfer.type === "subagent_result" &&
          transfer.sourceThreadId === task.childThreadId &&
          transfer.targetThreadId === scope.thread.threadId,
      );
      const resultTransferForRun = (run: OrchestrationV2Run | undefined) =>
        !canExposeTaskRunResult(run)
          ? null
          : (resultTransfers.find((transfer) => transfer.sourcePoint.runId === run.id) ??
            (run.id === childRun?.id
              ? resultTransfers.find((transfer) => transfer.sourcePoint.runId === undefined)
              : undefined) ??
            null);
      const resultTransfer = resultTransfers.at(-1) ?? null;
      const terminalStatus = terminalRun === undefined ? null : taskStatusForRun(terminalRun);
      // The child's own open question cards: its result may not name them,
      // and the app leaves them to this lead (see subagentQuestionWait). A
      // coordinator's worker asks the person, so the coordinator is not told.
      const childQuestions = scope.thread.threadId.startsWith("project-coordinator:")
        ? []
        : yield* openMessageQuestions(task.childThreadId).pipe(
            Effect.orElseSucceed(() => [] as const),
          );
      // The project is read only for open cards; an unreadable one tells the
      // lead nothing, so the person keeps the cards.
      const leadProject =
        childQuestions.length === 0
          ? Option.none()
          : yield* requireProject(parentProjection.thread.projectId).pipe(Effect.option);
      const openQuestions =
        Option.isSome(leadProject) &&
        childQuestionsGoToLead(scope.thread.threadId, leadProject.value)
          ? childQuestions
          : [];
      const advisorSelection =
        task.purpose === "advisor"
          ? ThreadManagementService.latestRun(childControls)?.modelSelection
          : undefined;
      const response = {
        taskId: task.id,
        childThreadId: task.childThreadId,
        threadLink: formatStudioThreadLink(
          task.childThreadId,
          childControls.thread.title || task.title || "worker",
        ),
        childRunId: childRun?.id ?? null,
        childNodeId: task.id,
        status,
        workState,
        hasPendingChildRuns: hasPendingChildRuns(childProjection, childRun),
        ...heldQueuedMessagesField(childControls.runs),
        providerInstanceId: advisorSelection?.instanceId ?? task.providerInstanceId,
        model: advisorSelection?.model ?? task.model,
        ...effortField(childControls.thread.modelSelection),
        ...(task.routing ? { routing: task.routing } : {}),
        summary: derivedResult,
        resultContextTransferId: resultTransfer?.id ?? null,
        latestTerminalRunId: terminalRun?.id ?? null,
        latestTerminalStatus:
          terminalStatus !== null && isTerminalTaskStatus(terminalStatus) ? terminalStatus : null,
        latestTerminalSummary: canExposeTaskRunResult(terminalRun)
          ? terminalRun.id === childRun?.id
            ? derivedResult
            : subagentResultForRun(childProjection, terminalRun).text
          : null,
        latestTerminalResultContextTransferId: resultTransferForRun(terminalRun)?.id ?? null,
        ...(openQuestions.length > 0 ? { openQuestions } : {}),
        waitTimedOut,
      } satisfies OrchestratorMcpDelegateTaskResult;
      if (
        acknowledgeTerminal &&
        isTerminalTaskStatus(status) &&
        task.completionDelivery?.state !== "acknowledged" &&
        task.completionDelivery?.state !== "disposed"
      ) {
        const observingRun = ThreadManagementService.latestActiveRun(parentProjection);
        const acknowledgementRequestKey = yield* requestKey(undefined);
        yield* threadManagement
          .dispatch({
            type: "delegated_task.completion-delivery.acknowledge",
            commandId: stableCommandId({
              scope,
              requestKey: acknowledgementRequestKey,
              operation: acknowledgementOperation,
            }),
            parentThreadId: scope.thread.threadId,
            taskId,
            expectedResultContextTransferId:
              observedResultTransferId !== undefined
                ? observedResultTransferId
                : (resultTransfer?.id ?? null),
            observedByRunId:
              observingRun?.providerInstanceId === scope.thread.providerInstanceId
                ? observingRun.id
                : null,
          })
          .pipe(
            Effect.mapError((error) =>
              failure(
                "orchestration_error",
                `Unable to acknowledge delegated task ${taskId}: ${errorMessage(error)}`,
              ),
            ),
          );
      }
      return response;
    });

  // Re-read the task only when an event on the parent or child thread can
  // change its status, instead of polling the projections every 50 ms.
  const waitForTask = (scope: McpThreadInvocationScope, taskId: NodeId, timeoutMs: number) =>
    Effect.gen(function* () {
      const streamError = (error: unknown) =>
        failure(
          "orchestration_error",
          `Unable to watch delegated task ${taskId}: ${errorMessage(error)}`,
        );
      // Sequences are global, so one cursor taken before the first read
      // replays anything either thread records after it.
      const afterSequence = yield* threadManagement
        .getThreadEventSequence(scope.thread.threadId)
        .pipe(Effect.mapError(streamError));
      const initial = yield* readTask(scope, taskId, false, true);
      if (isTerminalTaskStatus(initial.status)) return Option.some(initial);
      // One stream per event type, so transcript events never fill a buffer.
      return yield* Stream.mergeAll(
        TASK_WAKE_EVENTS.map(({ thread, eventType }) =>
          threadManagement.streamStoredEventsFrom({
            threadId: thread === "parent" ? scope.thread.threadId : initial.childThreadId,
            afterSequence,
            eventType,
          }),
        ),
        { concurrency: "unbounded" },
      ).pipe(
        Stream.mapError(streamError),
        Stream.mapEffect(() => readTask(scope, taskId, false, true)),
        Stream.filter((result) => isTerminalTaskStatus(result.status)),
        Stream.runHead,
      );
    }).pipe(Effect.timeoutOption(Duration.millis(timeoutMs)), Effect.map(Option.flatten));

  /**
   * The modes a task's runs execute at: its own, or for a task bound to a
   * thread, also that thread's modes as they are now, since its runs are
   * messages to that thread.
   */
  const scheduledTaskRunModes = (task: ScheduledTask) =>
    Effect.gen(function* () {
      const modes = [{ runtimeMode: task.runtimeMode, interactionMode: task.interactionMode }];
      if (task.threadId === null) {
        // A person's unbound routine takes the project's saved default (clamped
        // by team rules) on first run via ScheduledTaskService.routineFirstRunMode,
        // so callers must cover that too; fail closed if settings cannot be read.
        if (task.createdBy !== "agent" && Option.isSome(serverSettings)) {
          const settings = yield* serverSettings.value.getSettings.pipe(
            Effect.mapError(
              () =>
                new OrchestratorMcpFailure({
                  code: "orchestration_error",
                  message: `Failed to read server settings for scheduled task ${task.id}.`,
                }),
            ),
          );
          const rules = yield* teamRulesForThread(
            { get: (projectId) => projects.getById(projectId) },
            { projectId: task.projectId },
          );
          const firstRun = ScheduledTaskService.routineFirstRunMode(task, settings, rules);
          if (firstRun !== task.runtimeMode) {
            modes.push({ runtimeMode: firstRun, interactionMode: task.interactionMode });
          }
        }
        return modes;
      }
      const bound = yield* threadManagement
        .getThreadShell(task.threadId)
        .pipe(Effect.mapError(threadManagementFailure));
      return bound === null || bound.deletedAt !== null ? modes : [...modes, bound];
    });

  const withinLimits = (
    limits: {
      readonly runtimeMode: RuntimeMode;
      readonly interactionMode: ProviderInteractionMode;
    },
    modes: { readonly runtimeMode: RuntimeMode; readonly interactionMode: ProviderInteractionMode },
  ) =>
    runtimeModeRank(modes.runtimeMode) <= runtimeModeRank(limits.runtimeMode) &&
    interactionModeRank(modes.interactionMode) <= interactionModeRank(limits.interactionMode);

  /**
   * A task as the caller may see it. Its webhook URL starts runs, so only a
   * caller that may start one sees it: never a client approved for read-only
   * access, and a thread caller only with a live turn, at modes covering every
   * mode the task runs at.
   */
  const summarizeScheduledTask = (
    scope: McpInvocationScope,
    caller: {
      readonly parent: Pick<OrchestrationV2ThreadProjection, "thread" | "runs"> | undefined;
      readonly limits: {
        readonly runtimeMode: RuntimeMode;
        readonly interactionMode: ProviderInteractionMode;
      };
      /**
       * Another machine's work never gets a routine's webhook URL: a request
       * to it runs the routine as this machine's own work, outside the grant.
       */
      readonly underGrant?: boolean;
    },
    task: ScheduledTask,
  ) =>
    Effect.gen(function* () {
      if (caller.underGrant === true) return scheduledTaskSummary(task, false);
      const live =
        caller.parent === undefined
          ? scope.client?.access !== "read-only"
          : Exit.isSuccess(yield* Effect.exit(assertLiveCaller(scope, caller.parent)));
      // This runs after a save, so a failed lookup of the bound thread hides
      // the webhook URL instead of reporting a saved task as an error.
      const modes = yield* scheduledTaskRunModes(task).pipe(Effect.option);
      const writable = Exit.isSuccess(
        yield* assertPersonalChatBoundary(caller.parent?.thread.projectId, task.projectId).pipe(
          Effect.provideService(ProjectService.ProjectService, projects),
          Effect.exit,
        ),
      );
      return scheduledTaskSummary(
        task,
        live &&
          writable &&
          Option.isSome(modes) &&
          modes.value.every((mode) => withinLimits(caller.limits, mode)),
      );
    });

  /**
   * A scheduled task the caller may change: one whose runs execute at modes no
   * broader than the caller's own, so editing its prompt cannot run work above
   * the caller's limits.
   */
  const loadScheduledTask = (
    scheduledTaskId: ScheduledTask["id"],
    limits: {
      readonly runtimeMode: RuntimeMode;
      readonly interactionMode: ProviderInteractionMode;
    },
  ): Effect.Effect<ScheduledTask, OrchestratorMcpFailure> =>
    Effect.gen(function* () {
      const { tasks } = yield* scheduledTasks
        .list()
        .pipe(
          Effect.mapError((error) =>
            failure("orchestration_error", `Could not load scheduled task: ${error.message}`),
          ),
        );
      const task = tasks.find((candidate) => candidate.id === scheduledTaskId);
      if (task === undefined) {
        return yield* failure("task_not_found", `Scheduled task ${scheduledTaskId} was not found.`);
      }
      for (const modes of yield* scheduledTaskRunModes(task)) {
        yield* resolveRuntimeMode(limits.runtimeMode, modes.runtimeMode);
        yield* resolveInteractionMode(limits.interactionMode, modes.interactionMode);
      }
      return task;
    });

  /**
   * An `advisor` call wired to the delegated-task path: the consult is a
   * delegated task marked `purpose: "advisor"`, waited for and read back the
   * way `delegate_task` does (AdvisorConsult.ts holds the decisions).
   */
  const advisorPorts = (callerScope: McpInvocationScope) => {
    interface Context {
      readonly scope: McpThreadInvocationScope;
      readonly parent: Effect.Success<ReturnType<typeof loadThreadKinds<"runs" | "subagents">>>;
      readonly rootNodeId: NodeId;
      readonly project: Effect.Success<ReturnType<typeof requireProject>>;
      readonly providers: ReadonlyArray<ServerProvider>;
    }
    const noRun = (message: string) =>
      ({ kind: "refused", result: advisorRefusal("no-run", message) }) as const;
    const noAdvisor = (message: string) =>
      ({ kind: "refused", result: advisorRefusal("no-advisor", message) }) as const;
    const caller: Effect.Effect<
      Refusable<AdvisorCaller<Context>>,
      OrchestratorMcpFailure
    > = Effect.gen(function* () {
      // The tool is marked read-only so plan-mode threads may consult; that
      // must not let a read-only outside client spend on a stronger model.
      if (callerScope.client?.access === "read-only")
        return noRun(
          "This MCP client was approved for read-only access, so it cannot start an advisor consult.",
        );
      if (!callerScope.capabilities.has("orchestration"))
        return noRun("This MCP credential does not grant orchestration, which a consult needs.");
      if (callerScope.thread === undefined)
        return noRun(
          "The advisor reviews a Persi thread's work, so only an agent running inside a thread can consult it.",
        );
      const scope = callerScope as McpThreadInvocationScope;
      const parent = yield* loadThreadKinds(scope.thread.threadId, ["runs", "subagents"]);
      const run = yield* callerRun(scope, parent, "delegate").pipe(
        Effect.map((value) => ({ ok: true as const, value })),
        Effect.catch((error) => Effect.succeed({ ok: false as const, message: error.message })),
      );
      if (!run.ok) return noRun(run.message);
      const project = yield* requireProject(parent.thread.projectId);
      const providers = yield* loadProviders;
      return {
        kind: "ok",
        value: {
          thread: parent.thread,
          runId: run.value.id,
          driver: providers.find(
            (provider) => provider.instanceId === scope.thread.providerInstanceId,
          )?.driver,
          subagents: parent.subagents,
          context: { scope, parent, rootNodeId: run.value.rootNodeId, project, providers },
        },
      } as const;
    });
    const settings = (input: AdvisorCaller<Context>) =>
      Effect.gen(function* () {
        const preferences = Option.isNone(serverSettings)
          ? DEFAULT_SERVER_SETTINGS
          : yield* serverSettings.value.getSettings.pipe(
              Effect.orElseSucceed(() => DEFAULT_SERVER_SETTINGS),
            );
        const { project } = input.context;
        return resolveProjectSettings(preferences, project.id, project).settings;
      });
    const label = (providers: ReadonlyArray<ServerProvider>) => (selection: ModelSelection) =>
      reviewerLabel(providers, selection);
    type Settings = ResolvedProjectSettings["settings"];
    const pickAdvisor = (input: AdvisorCaller<Context>, effective: Settings) =>
      Effect.gen(function* () {
        const { scope, parent, project, providers } = input.context;
        const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
        const { heldSelections, limitedInstanceIds: limited } = yield* advisorHolds(nowMs);
        const work = yield* workGrantOf({ scope, caller: parent.thread });
        if (work) {
          yield* refuseRevoked(work);
          for (const provider of providers)
            if (!accountInGrant(work.grant.accounts, provider.instanceId))
              limited.add(provider.instanceId);
        }
        // The child runs approval-required in the caller's checkout. An
        // advisor is a delegate worker: the narrow mode does not thin its pick.
        const runnable = projectCompatibleProviders({
          project,
          providers,
          worker: true,
          cwd: parent.thread.worktreePath ?? project.workspaceRoot,
          runtimePolicy: { runtimeMode: "approval-required", interactionMode: "default" },
        });
        let rejected: string | undefined;
        while (true) {
          const resolution = resolveAdvisor({
            providers: runnable,
            model: effective.advisor.model,
            heldSelections,
            lanes: effective.modelLanes,
            sourceOrder: effective.defaultModelProviders,
            excludedModels: effective.providerLimitExcludedModels,
            thread: parent.thread.modelSelection,
            nowMs,
            limitedInstanceIds: limited,
          });
          const found = advisorFromResolution(resolution, label(providers));
          if (found.kind === "refused") return rejected ? noAdvisor(rejected) : found;
          heldSelections.add(fallbackSelectionKey(found.value));
          // The entry's saved effort travels with it.
          const target = yield* reviewerTarget({
            parent,
            providers,
            selection: found.value,
            effort: undefined,
            deep: false,
          }).pipe(
            Effect.map((resolved) => ({ ok: true as const, selection: resolved.modelSelection })),
            Effect.catch((error) => Effect.succeed({ ok: false as const, message: error.message })),
          );
          if (!target.ok) {
            rejected ??= target.message;
            continue;
          }
          // resolveAdvisor already skips the thread's model; resolving the
          // target can still land on it (an alias), and a model never advises itself.
          const providerOf = (instanceId: string) =>
            providers.find((provider) => provider.instanceId === instanceId);
          if (
            isSameModel(
              describeModel(
                providerOf(parent.thread.modelSelection.instanceId),
                parent.thread.modelSelection.model,
              ),
              describeModel(providerOf(target.selection.instanceId), target.selection.model),
            )
          ) {
            rejected ??= `${reviewerLabel(providers, target.selection)} is the model this thread runs on, and a model does not advise itself, so nothing was started.`;
            continue;
          }
          return {
            kind: "ok",
            value: {
              selection: target.selection,
              label: reviewerLabel(providers, target.selection),
            } satisfies AdvisorPick,
          } as const;
        }
      });
    const buildBrief = (
      input: AdvisorCaller<Context>,
      options: { readonly focus: string | undefined; readonly budgetTokens: number },
    ) =>
      threadManagement
        .getThreadRecords(input.thread.id, ["runs", "messages", "turnItems", "subagents"])
        .pipe(
          Effect.mapError(threadManagementFailure),
          Effect.flatMap((records) =>
            Effect.try({
              try: () => buildAdvisorBrief({ records, ...options }),
              catch: (error) =>
                failure(
                  "orchestration_error",
                  `Unable to build the advisor's brief: ${errorMessage(error)}`,
                ),
            }),
          ),
        );
    const start = (input: {
      readonly caller: AdvisorCaller<Context>;
      readonly advisor: AdvisorPick;
      readonly brief: { readonly text: string };
      readonly ordinal: number;
    }) =>
      Effect.gen(function* () {
        const { scope, rootNodeId } = input.caller.context;
        const request = (requestKey: string) =>
          threadManagement.dispatch({
            type: "delegated_task.request",
            createdBy: "agent",
            creationSource: "mcp",
            commandId: stableCommandId({ scope, requestKey, operation: "advisor-consult" }),
            parentThreadId: scope.thread.threadId,
            parentRunId: input.caller.runId,
            parentNodeId: rootNodeId,
            task: input.brief.text,
            title: advisorTaskTitle(input.caller.thread.title),
            modelSelection: input.advisor.selection,
            runtimeMode: "approval-required",
            interactionMode: "default",
            // The waiting call delivers the advice; a wake is armed if it gives up.
            completionWake: "settled_only",
            purpose: "advisor",
          });
        // One id per consult of a run, so two calls racing for the same
        // consult replay one command instead of starting two advisors. A
        // rejected start records no task, so its id is not reused.
        const consultKey = `${input.caller.runId}:${input.ordinal}`;
        const result = yield* request(consultKey).pipe(
          Effect.catchIf(
            (error) => error._tag === "OrchestratorCommandPreviouslyRejectedError",
            () =>
              requestKey(undefined).pipe(
                Effect.flatMap((fresh) => request(`${consultKey}:${fresh}`)),
              ),
          ),
          Effect.mapError((error) =>
            failure("orchestration_error", `Unable to start the advisor: ${errorMessage(error)}`),
          ),
        );
        const taskEvent = result.storedEvents.find(
          (stored) =>
            stored.event.type === "subagent.updated" && stored.event.payload.origin === "app_owned",
        );
        if (taskEvent?.event.type !== "subagent.updated")
          return yield* failure(
            "orchestration_error",
            "The advisor's task command did not produce a task projection.",
          );
        return taskEvent.event.payload.id;
      });
    const wait = (scope: McpThreadInvocationScope, taskId: NodeId, timeoutMs: number) =>
      Effect.gen(function* () {
        // As for a delegate_task wait: a wait that ends without the result
        // (timeout, or a cancelled tools/call) hands delivery to a wake-up.
        const key = yield* requestKey(undefined);
        // A consult an earlier call left working is already set to wake the
        // caller; asking again would be refused, so it is read first. A
        // concurrent call can still set it in between: that refusal is expected.
        const wakesAlready = loadThreadKinds(scope.thread.threadId, ["subagents"]).pipe(
          Effect.map(
            ({ subagents }) =>
              subagents.find((task) => task.id === taskId)?.completionWake === "always",
          ),
          Effect.orElseSucceed(() => false),
        );
        const upgradeWake = Effect.gen(function* () {
          if (yield* wakesAlready) return;
          yield* threadManagement
            .dispatch({
              type: "delegated_task.wake-policy",
              commandId: stableCommandId({
                scope,
                requestKey: key,
                operation: "advisor-wake-policy",
              }),
              parentThreadId: scope.thread.threadId,
              taskId,
              completionWake: "always",
            })
            .pipe(
              Effect.asVoid,
              Effect.catchCause((cause) =>
                wakesAlready.pipe(
                  Effect.flatMap((already) =>
                    already
                      ? Effect.void
                      : Effect.logWarning("orchestrator-mcp.advisor.wake-policy-failed", {
                          taskId,
                          cause,
                        }),
                  ),
                ),
              ),
            );
        });
        const waited = yield* waitForTask(scope, taskId, timeoutMs).pipe(
          Effect.onExit((exit) =>
            Exit.isSuccess(exit) && Option.isSome(exit.value) ? Effect.void : upgradeWake,
          ),
        );
        return Option.isSome(waited) ? waited.value : yield* readTask(scope, taskId, true, true);
      });
    const archive = (scope: McpThreadInvocationScope, childThreadIds: ReadonlyArray<ThreadId>) =>
      Effect.forEach(
        childThreadIds,
        (threadId) => {
          const archived = threadManagement
            .getThreadShell(threadId)
            .pipe(
              Effect.map(
                (shell) => shell === null || shell.archivedAt !== null || shell.deletedAt !== null,
              ),
            );
          // The orchestrator archives a consult's child once its wake-up
          // settles, so a refusal for a child archived meanwhile is no failure.
          const warn = (detail: { readonly error: unknown } | { readonly cause: unknown }) =>
            archived.pipe(
              Effect.orElseSucceed(() => false),
              Effect.flatMap((done) =>
                done
                  ? Effect.void
                  : Effect.logWarning("orchestrator-mcp.advisor.archive-failed", {
                      threadId,
                      ...detail,
                    }),
              ),
            );
          return archived.pipe(
            Effect.flatMap((done) =>
              done
                ? Effect.void
                : requestKey(undefined).pipe(
                    Effect.flatMap((key) =>
                      threadManagement.dispatch({
                        type: "thread.archive",
                        commandId: stableCommandId({
                          scope,
                          requestKey: key,
                          operation: "advisor-archive",
                        }),
                        threadId,
                      }),
                    ),
                  ),
            ),
            Effect.asVoid,
            Effect.catch((error) => warn({ error })),
            Effect.catchCause((cause) => warn({ cause })),
          );
        },
        { discard: true },
      );
    const blocked = (childThreadId: ThreadId) =>
      threadManagement.getThreadShell(childThreadId).pipe(
        Effect.map((shell) =>
          shell !== null && shell.deletedAt === null && shell.pendingRuntimeRequest !== null
            ? shell.modelSelection
            : null,
        ),
        Effect.catch(() => Effect.succeed(null)),
        Effect.catchCause(() => Effect.succeed(null)),
      );
    /**
     * A child that asked for an approval or an answer nobody gives an
     * advisor: its delivery is dropped first, so stopping it does not wake
     * the caller with a second notice, then it is stopped and archived.
     */
    const abandon = (
      scope: McpThreadInvocationScope,
      input: { readonly taskId: NodeId; readonly childThreadId: ThreadId },
    ) =>
      Effect.gen(function* () {
        const key = yield* requestKey(undefined);
        const step = <A, E>(name: string, effect: Effect.Effect<A, E>) =>
          effect.pipe(
            Effect.asVoid,
            Effect.catch((error) =>
              Effect.logWarning(`orchestrator-mcp.advisor.abandon-${name}-failed`, {
                taskId: input.taskId,
                error,
              }),
            ),
            Effect.catchCause((cause) =>
              Effect.logWarning(`orchestrator-mcp.advisor.abandon-${name}-failed`, {
                taskId: input.taskId,
                cause,
              }),
            ),
          );
        yield* step(
          "dispose",
          threadManagement.dispatch({
            type: "delegated_task.completion-delivery.dispose",
            commandId: stableCommandId({
              scope,
              requestKey: key,
              operation: "advisor-abandon-delivery",
            }),
            parentThreadId: scope.thread.threadId,
            taskId: input.taskId,
          }),
        );
        yield* step(
          "stop",
          threadManagement.dispatch({
            type: "thread.stop",
            commandId: stableCommandId({ scope, requestKey: key, operation: "advisor-abandon" }),
            threadId: input.childThreadId,
            reason: "The advisor waited on a request nobody answers.",
            cause: "delegated_cancel",
          }),
        );
        yield* archive(scope, [input.childThreadId]);
      });
    const threadScope = callerScope as McpThreadInvocationScope;
    return {
      caller,
      settings,
      pickAdvisor,
      buildBrief,
      start,
      // Only reached once `caller` found a thread scope.
      wait: (taskId: NodeId, timeoutMs: number) => wait(threadScope, taskId, timeoutMs),
      label: (input: AdvisorCaller<Context>, selection: ModelSelection) =>
        reviewerLabel(input.context.providers, selection),
      archive: (childThreadIds: ReadonlyArray<ThreadId>) => archive(threadScope, childThreadIds),
      blocked,
      serialize: <A, E>(effect: Effect.Effect<A, E>) =>
        callerScope.thread === undefined
          ? effect
          : withAdvisorStartLock(callerScope.thread.threadId, effect),
      abandon: (input: { readonly taskId: NodeId; readonly childThreadId: ThreadId }) =>
        abandon(threadScope, input),
    };
  };

  return OrchestratorMcpService.of({
    scheduleTask: (scope, input) =>
      Effect.gen(function* () {
        const { parent, limits } = yield* loadCaller(scope);
        // A routine holds no origin, so it would outlive the ceiling this work carries.
        const carried = parent?.thread.origin?.carried;
        if (carried !== undefined) {
          return yield* failure(
            "capability_denied",
            `This work came from a machine under ${carried.owner}'s rules, so it can't schedule routines here.`,
          );
        }
        const projectId = yield* resolveProjectTarget(parent, input.projectId);
        const work = yield* refuseGrantRoutines(scope, parent, projectId);
        yield* assertLiveCallerForOtherProject(scope, parent, projectId);
        const project = yield* requireProject(projectId);
        yield* assertCheckAllowed(input.check, [limits]);
        // Binding means "wake this thread", which only a worker in that project
        // has. Every other routine, and every routine a coordinator makes,
        // starts a thread of its own on its first run: the coordinator never
        // takes a routine's runs.
        const bindToCurrentThread =
          input.ownThread === true || callerIsCoordinator(parent, project)
            ? false
            : (input.bindToCurrentThread ??
              (parent !== undefined && parent.thread.projectId === projectId));
        if (
          bindToCurrentThread &&
          (parent === undefined || parent.thread.projectId !== projectId)
        ) {
          return yield* failure(
            "invalid_request",
            parent === undefined
              ? "bindToCurrentThread needs an agent running inside a Persi thread."
              : "bindToCurrentThread binds to this thread, which belongs to a different project.",
          );
        }
        // Recorded for a fresh thread's first run only; unless the caller pins
        // it, runs follow the thread's next-turn model instead.
        const modelSelection =
          input.modelSelection ??
          parent?.thread.modelSelection ??
          (yield* projectDefaultModelSelection(project));
        const derivedTitle = input.prompt.split("\n")[0]?.trim() ?? "";
        const title =
          input.title ?? (derivedTitle.length > 0 ? derivedTitle.slice(0, 80) : "Scheduled task");
        const upsertInput: ScheduledTaskUpsertInput = {
          title,
          prompt: input.prompt,
          enabled: input.enabled ?? true,
          schedule: input.schedule,
          projectId,
          threadId: bindToCurrentThread && parent !== undefined ? parent.thread.id : null,
          workspaceStrategy: yield* routineWorkspaceStrategy(bindToCurrentThread, project),
          modelSelection,
          runtimeMode: limits.runtimeMode,
          interactionMode: limits.interactionMode,
          createdBy: "agent",
          creationSource: "mcp",
          modelPinned: input.modelSelection !== undefined,
          ...(input.check === undefined ? {} : { check: input.check }),
          ...(input.brief === undefined ? {} : { brief: input.brief }),
          ...(bindToCurrentThread ? {} : { ownThread: true }),
          // Scope the idempotency key by provider session so two callers
          // reusing the same clientRequestId cannot collide on one task row.
          ...(input.clientRequestId === undefined
            ? {}
            : {
                commandId: stableCommandId({
                  scope,
                  requestKey: input.clientRequestId,
                  operation: "schedule-task",
                }),
              }),
        };
        const { task } = yield* scheduledTasks
          .upsert(upsertInput, {
            ...(yield* routineGrantOf(work, limits, modelSelection)),
            // An agent's or outside client's save is code (1550 AC-10).
            savedBy: mcpCallerProvenance(parent?.thread.id, scope.client),
          })
          .pipe(
            Effect.mapError((error) =>
              failure("orchestration_error", `Could not schedule task: ${error.message}`),
            ),
          );
        return yield* summarizeScheduledTask(scope, { parent, limits }, task);
      }),
    listScheduledTasks: (scope, input) =>
      Effect.gen(function* () {
        const { parent, limits } = yield* loadCaller(scope);
        const projectId = input.projectId ?? parent?.thread.projectId;
        // Another machine's work lists only routines in projects its grant covers.
        const work = yield* workGrantOf({ scope, caller: parent?.thread });
        const { tasks } = yield* scheduledTasks
          .list()
          .pipe(
            Effect.mapError((error) =>
              failure("orchestration_error", `Could not list scheduled tasks: ${error.message}`),
            ),
          );
        const listed = yield* Effect.filter(
          tasks.filter((task) => projectId === undefined || task.projectId === projectId),
          (task) =>
            projectReachable(work, task.projectId).pipe(
              Effect.provideService(ProjectService.ProjectService, projects),
            ),
        );
        // A personal assistant lists no routines of a project switched off for it (1687).
        const callerProject =
          parent === undefined || listed.length === 0
            ? undefined
            : Option.getOrUndefined(
                yield* projects
                  .getById(parent.thread.projectId)
                  .pipe(Effect.orElseSucceed(() => Option.none())),
              );
        const visible =
          callerProject === undefined || !isPersonalAssistantProject(callerProject)
            ? listed
            : yield* Effect.filter(listed, (task) =>
                task.projectId === callerProject.id
                  ? Effect.succeed(true)
                  : projects.getById(task.projectId).pipe(
                      Effect.map((found) =>
                        Option.isSome(found) ? assistantMayReach(found.value) : false,
                      ),
                      Effect.orElseSucceed(() => false),
                    ),
              );
        return {
          tasks: yield* Effect.forEach(visible, (task) =>
            summarizeScheduledTask(
              scope,
              // A legacy grant (the owner's own machines) keeps webhook URLs as before.
              { parent, limits, underGrant: work !== undefined && work.grant.legacy !== true },
              task,
            ),
          ),
        };
      }),
    updateScheduledTask: (scope, input) =>
      Effect.gen(function* () {
        const { parent, limits } = yield* loadCaller(scope);
        // The capability first, so a refused caller reads nothing; then the routine's project.
        yield* refuseGrantRoutines(scope, parent, undefined);
        const existing = yield* loadScheduledTask(input.scheduledTaskId, limits);
        const work = yield* refuseGrantRoutines(scope, parent, existing.projectId);
        yield* refuseOthersRoutine(work, existing);
        yield* assertLiveCallerForOtherProject(scope, parent, existing.projectId);
        yield* assertCheckAllowed(input.check, [limits, existing]);
        // A coordinator cannot bind a routine to itself; it keeps its own thread.
        // Asking for a thread of its own wins over binding, as it does at create.
        const bindToCurrentThread =
          input.bindToCurrentThread === true &&
          (input.ownThread === true ||
            callerIsCoordinator(parent, yield* requireProject(existing.projectId)))
            ? undefined
            : input.bindToCurrentThread;
        if (
          bindToCurrentThread === true &&
          (parent === undefined || parent.thread.projectId !== existing.projectId)
        ) {
          return yield* failure(
            "invalid_request",
            parent === undefined
              ? "bindToCurrentThread needs an agent running inside a Persi thread."
              : "bindToCurrentThread binds to this thread, which belongs to a different project.",
          );
        }
        const threadId =
          input.ownThread === true && !existing.ownThread
            ? null
            : bindToCurrentThread === undefined
              ? existing.threadId
              : bindToCurrentThread && parent !== undefined
                ? parent.thread.id
                : null;
        // Unbinding a person's routine makes its next run launch a fresh thread at
        // the project's saved default, so verify that mode is still within limits.
        if (threadId === null && existing.threadId !== null) {
          for (const modes of yield* scheduledTaskRunModes({ ...existing, threadId: null })) {
            yield* resolveRuntimeMode(limits.runtimeMode, modes.runtimeMode);
            yield* resolveInteractionMode(limits.interactionMode, modes.interactionMode);
          }
        }
        // Rebinding changes where runs execute, so the workspace strategy must
        // follow: an unbound routine takes the project's "Use worktrees" choice.
        const workspaceStrategy =
          bindToCurrentThread === undefined
            ? existing.workspaceStrategy
            : yield* routineWorkspaceStrategy(
                bindToCurrentThread,
                yield* requireProject(existing.projectId),
              );
        const upsertInput: ScheduledTaskUpsertInput = {
          id: existing.id,
          title: input.title ?? existing.title,
          prompt: input.prompt ?? existing.prompt,
          enabled: input.enabled ?? existing.enabled,
          schedule: input.schedule ?? existing.schedule,
          projectId: existing.projectId,
          threadId,
          workspaceStrategy,
          modelSelection: input.modelSelection ?? existing.modelSelection,
          runtimeMode: existing.runtimeMode,
          interactionMode: existing.interactionMode,
          createdBy: existing.createdBy,
          creationSource: existing.creationSource,
          ...(input.modelSelection === undefined
            ? {}
            : { modelPinned: input.modelSelection !== null }),
          ...(input.check === undefined ? {} : { check: input.check }),
          ...(input.brief === undefined ? {} : { brief: input.brief }),
          // A rebind decides whose thread runs it, as create does: a worker's
          // thread is the worker's, an unbound routine gets a thread of its own.
          ...(input.ownThread !== undefined
            ? { ownThread: input.ownThread }
            : bindToCurrentThread === undefined
              ? {}
              : { ownThread: !bindToCurrentThread }),
          // The definition the caller read, and only that: the read above is not
          // what the caller saw, and would pass for whatever the routine is now.
          ...(input.definitionHash === undefined
            ? {}
            : { expectedDefinition: input.definitionHash }),
        };
        const grant = yield* routineGrantOf(work, limits, upsertInput.modelSelection);
        // Own-machine work edits the owner's routine as the owner: it keeps whose it is.
        const { task } = yield* scheduledTasks
          .upsert(upsertInput, {
            ...(work?.grant.kind === "own" ? {} : grant),
            savedBy: mcpCallerProvenance(parent?.thread.id, scope.client),
          })
          .pipe(
            Effect.mapError((error) =>
              failure("orchestration_error", `Could not update scheduled task: ${error.message}`),
            ),
          );
        return yield* summarizeScheduledTask(scope, { parent, limits }, task);
      }),
    deleteScheduledTask: (scope, input) =>
      Effect.gen(function* () {
        const { parent, limits } = yield* loadCaller(scope);
        yield* refuseGrantRoutines(scope, parent, undefined);
        const existing = yield* loadScheduledTask(input.scheduledTaskId, limits);
        const work = yield* refuseGrantRoutines(scope, parent, existing.projectId);
        // Under a grant, only a routine that grant made; the owner's stay the owner's.
        yield* refuseOthersRoutineFor(scheduledTasks.readGrant, work, existing, "delete");
        yield* assertLiveCallerForOtherProject(scope, parent, existing.projectId);
        yield* scheduledTasks
          .delete({
            id: existing.id,
            ...(input.definitionHash === undefined
              ? {}
              : { expectedDefinition: input.definitionHash }),
          })
          .pipe(
            Effect.mapError((error) =>
              failure("orchestration_error", `Could not delete scheduled task: ${error.message}`),
            ),
          );
        return { scheduledTaskId: existing.id, deleted: true };
      }),
    requestSecret: (scope, input) =>
      Effect.gen(function* () {
        // The card is shown in, and answered from, the caller's own thread.
        const { scope: threadScope, parent } = yield* loadThreadCaller(scope, "request_secret");
        const threadId = threadScope.thread.threadId;
        const run = ThreadManagementService.latestActiveRun(parent);
        if (
          run === undefined ||
          run.rootNodeId === null ||
          run.providerInstanceId !== threadScope.thread.providerInstanceId
        ) {
          const verdict = parentLiveness(threadScope, parent);
          return yield* failure(
            "parent_not_active",
            verdict.live
              ? "Asking for a secret needs a live turn of this thread, and this call came between turns. Ask for it in the thread's next turn."
              : verdict.message,
          );
        }
        const runId = run.id;
        const nodeId = run.rootNodeId;
        const key = yield* requestKey(input.clientRequestId);
        // Turn item ids are global; scope the key to this thread. A retry with
        // the same clientRequestId finds this card, answered or not.
        const turnItemId = TurnItemId.make(
          `turn-item:secret-request:${stablePart(threadId)}:${stablePart(key)}`,
        );
        const record = (secretStatus: "pending" | "cancelled") =>
          threadManagement
            .dispatch({
              type: "secret_request.record",
              commandId: stableCommandId({
                scope,
                requestKey: key,
                operation: `secret-${secretStatus}`,
              }),
              threadId: threadId,
              runId,
              nodeId,
              turnItemId,
              label: input.label,
              reason: input.reason,
              ...(input.placeholder === undefined ? {} : { placeholder: input.placeholder }),
              secretStatus,
            })
            .pipe(
              Effect.mapError((error) =>
                failure(
                  "orchestration_error",
                  `Could not record the secret request: ${errorMessage(error)}`,
                ),
              ),
            );
        yield* record("pending");
        // Only this call can hand the agent its ref, so the card must not
        // outlive it: a timeout, a failed wait or an aborted call closes it as
        // cancelled. If even that fails, the server still refuses an answer
        // once the run ends, and an unused value expires.
        const closeCard = record("cancelled").pipe(
          Effect.catch((error) =>
            Effect.logWarning("Could not close a secret request card", { error: error.message }),
          ),
        );

        // The user answers the card (secrets.answerRequest), or it ends with
        // the run; poll it like a delegated task.
        const answered = yield* Effect.gen(function* () {
          while (true) {
            const projection = yield* threadManagement
              .getThreadRecords(threadId, ["runs", "turnItems"], {
                turnItemTypes: ["secret_request"],
                messageRoles: [],
              })
              .pipe(
                Effect.mapError((error) =>
                  failure(
                    "orchestration_error",
                    `Unable to read the secret request: ${errorMessage(error)}`,
                  ),
                ),
              );
            const item = projection.turnItems.find((candidate) => candidate.id === turnItemId);
            if (item?.type === "secret_request" && item.secretStatus !== "pending") {
              return item.secretStatus;
            }
            const current = projection.runs.find((candidate) => candidate.id === runId);
            if (
              current === undefined ||
              ThreadManagementService.isTerminalRunStatus(current.status)
            ) {
              yield* record("cancelled");
              return "cancelled" as const;
            }
            yield* Effect.sleep(Duration.millis(SECRET_REQUEST_POLL_INTERVAL_MS));
          }
        }).pipe(
          Effect.timeoutOption(
            Duration.millis(
              Math.min(input.timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS, MAX_WAIT_TIMEOUT_MS),
            ),
          ),
          Effect.onExit((exit) => (Exit.isSuccess(exit) ? Effect.void : closeCard)),
        );
        if (Option.isNone(answered)) yield* closeCard;
        // An answer that raced the timeout still wins: the card is answered once.
        const status = Option.isSome(answered)
          ? answered.value
          : yield* threadManagement
              .getThreadRecords(threadId, ["turnItems"], {
                turnItemTypes: ["secret_request"],
                messageRoles: [],
              })
              .pipe(
                Effect.map((records) => {
                  const item = records.turnItems.find((candidate) => candidate.id === turnItemId);
                  return item?.type === "secret_request" &&
                    (item.secretStatus === "saved" || item.secretStatus === "declined")
                    ? item.secretStatus
                    : ("timed_out" as const);
                }),
                Effect.orElseSucceed(() => "timed_out" as const),
              );
        yield* Effect.annotateCurrentSpan({ "secret_request.status": status });
        yield* Metrics.increment(Metrics.secretRequestsTotal, { status });
        if (status !== "saved") return { status };
        // Saved means the value was stored before the card said so; a missing
        // value is a storage fault, not an answer the agent can act on.
        const secretRef = yield* secretRequests.savedRef({ threadId: threadId, turnItemId });
        if (Option.isNone(secretRef)) {
          return yield* failure(
            "orchestration_error",
            "The user saved the secret, but it could not be read. Ask again with a new clientRequestId.",
          );
        }
        return { status, secretRef: secretRef.value };
      }).pipe(Effect.withSpan("OrchestratorMcpService.requestSecret")),
    requestAccess: (scope, input) =>
      Effect.gen(function* () {
        // The card is shown in, and answered from, the caller's own thread.
        const { scope: threadScope, parent } = yield* loadThreadCaller(scope, "request_access");
        const threadId = threadScope.thread.threadId;
        const run = ThreadManagementService.latestActiveRun(parent);
        if (
          run === undefined ||
          run.rootNodeId === null ||
          run.providerInstanceId !== threadScope.thread.providerInstanceId
        ) {
          const verdict = parentLiveness(threadScope, parent);
          return yield* failure(
            "parent_not_active",
            verdict.live
              ? "Asking for access needs a live turn of this thread, and this call came between turns. Ask for it in the thread's next turn."
              : verdict.message,
          );
        }
        const runId = run.id;
        const nodeId = run.rootNodeId;
        const subjects = input.subjects as AccessRequestSubject[];
        if (subjects.length === 0) {
          return yield* failure("invalid_request", "Name at least one app or device to ask for.");
        }
        // The same clientRequestId with other subjects is a new card, never another card's answer.
        const key = accessRequestKey(yield* requestKey(input.clientRequestId), subjects);
        const turnItemId = TurnItemId.make(
          `turn-item:access-request:${stablePart(threadId)}:${stablePart(key)}`,
        );
        return yield* waitForAccessRequestCard(
          {
            threadManagement,
            threadId,
            runId,
            nodeId,
            turnItemId,
            commandId: (accessStatus) =>
              stableCommandId({ scope, requestKey: key, operation: `access-${accessStatus}` }),
            timeoutMs: Math.min(input.timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS, MAX_WAIT_TIMEOUT_MS),
          },
          { ...input, subjects: [subjects[0]!, ...subjects.slice(1)] },
        );
      }).pipe(Effect.withSpan("OrchestratorMcpService.requestAccess")),
    askUser: (scope, input) =>
      Effect.gen(function* () {
        const { scope: threadScope, parent } = yield* loadThreadCaller(scope, "ask_user");
        const threadId = threadScope.thread.threadId;
        const run = ThreadManagementService.latestActiveRun(parent);
        if (
          run === undefined ||
          run.rootNodeId === null ||
          run.providerInstanceId !== threadScope.thread.providerInstanceId
        ) {
          const verdict = parentLiveness(threadScope, parent);
          return yield* failure(
            "parent_not_active",
            verdict.live
              ? "Asking the user needs a live turn of this thread, and this call came between turns. Put the question in your reply instead."
              : verdict.message,
          );
        }
        const key = yield* requestKey(input.clientRequestId);
        // Ids are global; scope the key to this thread so a retry finds its card.
        const suffix = `${stablePart(threadId)}:${stablePart(key)}`;
        const requestId = RuntimeRequestId.make(`ask-user:${suffix}`);
        const { runtimeRequests } = yield* loadThreadKinds(threadId, ["runtimeRequests"]);
        const existing = runtimeRequests.find((request) => request.id === requestId);
        if (existing !== undefined) {
          return {
            requestId,
            status:
              existing.status === "pending"
                ? ("asked" as const)
                : existing.status === "resolved" && existing.answers !== undefined
                  ? ("answered" as const)
                  : ("dismissed" as const),
          };
        }
        // Checked after the retry lookup, so a card already on screen is still
        // found. The answer to a card is the label picked: two options with one
        // label would both tick on a press of either, and the answer could
        // not say which was meant.
        for (const [index, question] of input.questions.entries()) {
          const repeated = repeatedOptionValue(question.options);
          if (repeated !== null) {
            return yield* failure(
              "invalid_request",
              `Question ${index + 1} has two options labelled "${repeated.value}" (options ${repeated.first + 1} and ${repeated.second + 1}). Give every option its own label, then ask again.`,
            );
          }
        }
        yield* threadManagement
          .dispatch({
            type: "user_input_request.record",
            commandId: stableCommandId({ scope, requestKey: key, operation: "ask-user" }),
            threadId,
            runId: run.id,
            nodeId: run.rootNodeId,
            requestNodeId: NodeId.make(`node:ask-user:${suffix}`),
            requestId,
            turnItemId: TurnItemId.make(`turn-item:ask-user:${suffix}`),
            questions: input.questions.map((question, index) => ({
              id: `q${index + 1}`,
              header: question.header ?? "Question",
              question: question.question,
              options: question.options.map((option) => ({
                label: option.label,
                description: option.description ?? option.label,
                ...(option.recommended === true ? { recommended: true } : {}),
              })),
              ...(question.multiSelect === true ? { multiSelect: true } : {}),
              allowCustomAnswer: true,
            })),
          })
          .pipe(
            Effect.mapError((error) =>
              failure("orchestration_error", `Could not show the question: ${errorMessage(error)}`),
            ),
          );
        return { requestId, status: "asked" as const };
      }).pipe(Effect.withSpan("OrchestratorMcpService.askUser")),

    capabilities: (scope, input) =>
      Effect.gen(function* () {
        const { parent, limits } = yield* loadCaller(scope);
        const providers = yield* loadProviders;
        const orchestrationCapableInstanceIds = yield* loadOrchestrationCapableInstanceIds();
        const nowMs = yield* Clock.currentTimeMillis;
        const full = {
          parentThreadId: parent?.thread.id ?? null,
          inheritedProviderInstanceId: parent?.thread.modelSelection.instanceId ?? null,
          inheritedModel: parent?.thread.modelSelection.model ?? null,
          runtimeMode: limits.runtimeMode,
          interactionMode: limits.interactionMode,
          providers: providers.map((provider) => {
            const constraints = providerConstraints(
              provider,
              orchestrationCapableInstanceIds.has(provider.instanceId),
            );
            return {
              providerInstanceId: provider.instanceId,
              driverKind: provider.driver,
              displayName: provider?.displayName ?? null,
              models:
                provider?.models.map((model) => ({
                  id: model.slug,
                  label: model.name ?? null,
                  ...(model.capabilities?.optionDescriptors === undefined
                    ? {}
                    : { options: model.capabilities.optionDescriptors }),
                  // The instance's own sign-in counts too: a Claude CLI on API
                  // credits or Gemini/Vertex bills every model per token, and a
                  // remote machine never offers such a model as a limit handoff.
                  ...modelBillingFlags(provider, model.slug),
                })) ?? [],
              canRunChildTask: constraints.length === 0,
              canRunCrossProviderChildTask: constraints.length === 0,
              constraints: [...constraints],
              usage: providerUsageSummary(provider, nowMs),
            };
          }),
          features: orchestratorFeatures(DEFAULT_DELEGATION_LIMITS),
        } satisfies OrchestratorMcpCapabilitiesResult;
        // A large catalog's model options alone run to hundreds of kilobytes.
        const maxBytes =
          MCP_RESULT_MAX_BYTES -
          CAPABILITIES_HANDLER_RESERVE_BYTES -
          full.providers.length * CAPABILITIES_GRANT_FLAG_BYTES;
        if (input?.providerInstanceId === undefined) return compactCatalog(full, maxBytes);
        const instance = instanceCatalog(
          full,
          input.providerInstanceId,
          input.modelOffset ?? 0,
          maxBytes,
        );
        if (instance === undefined)
          return yield* failure(
            "invalid_request",
            `No provider instance ${input.providerInstanceId}. Call orchestrator_capabilities without arguments to list them.`,
          );
        return instance;
      }),
    delegateTask: (callerScope, input, options) =>
      Effect.gen(function* () {
        // Tasks for the fan-out limits; user messages pair a limit fallback (resolveTarget).
        const { scope, parent } = yield* loadThreadCaller(callerScope, "delegate_task", [
          "subagents",
          "messages",
        ]);
        const parentRun = yield* callerRun(scope, parent, "delegate");
        const parentNodeId = parentRun.rootNodeId;
        const project = yield* requireProject(parent.thread.projectId);
        const work = yield* workGrantOf({ scope, caller: parent.thread });
        const workerProject = yield* workerProjectOf(project, parent.thread.id, work);
        const providers = yield* loadProviders;
        const hostDefault = defaultWorkerModelSelection(providers);
        // A review with no model named goes to the project's reviewer order,
        // another family than the author's (review/reviewDelegation.ts).
        const reviewTask = input.role === "review" || input.taskClass === "review";
        const reviewIncrement = reviewTask
          ? yield* launchIncrementFor(project, parent.thread, { ref: input.increment }, stateDir)
          : undefined;
        const reviewPolicy =
          reviewIncrement?.increment === undefined
            ? null
            : yield* Effect.promise(() =>
                readIncrementReviewPolicy(reviewIncrement.increment!.specPath),
              );
        // A re-review reads only the change since the last recorded round of
        // this branch; rounds start automatically up to a ceiling that stops
        // a loop by itself (reviewBranch.ts, reviewRounds.ts).
        // A project with no folder has no branch to count rounds on.
        const reviewRoot = parent.thread.worktreePath ?? project.workspaceRoot;
        const reviewRounds =
          reviewIncrement?.increment === undefined || reviewRoot === null
            ? null
            : yield* Effect.promise(() =>
                readBranchReviewRounds({
                  specPath: reviewIncrement.increment!.specPath,
                  root: reviewRoot,
                  projectRoot: project.workspaceRoot,
                  branch: parent.thread.branch,
                }),
              );
        const key = yield* requestKey(input.clientRequestId);
        const commandId = stableCommandId({
          scope,
          requestKey: key,
          operation: "delegate-task",
        });
        const retriedChildThreadId = deriveDelegatedTaskThread({ commandId });
        const shipped = shippedReview(
          reviewRounds?.headRecords ?? null,
          selectionFamily(providers, parent.thread.modelSelection),
          reviewPolicy,
        );
        if (
          shipped !== null &&
          !parent.subagents.some((task) => task.childThreadId === retriedChildThreadId)
        )
          return yield* failure(
            "invalid_request",
            `Another model family already approved the current commits. Use the recorded review at ${shipped.reportPath} and verify the remaining checks before closing.`,
          );
        const reviewPick =
          reviewTask && !targetPinsModel(input.target)
            ? yield* reviewDelegationFor({
                project,
                parent,
                providers,
                policy: reviewPolicy,
                named: null,
                // A round the gate below will refuse reads no usage. A run
                // its lead unlocked may be let through, so it reads usage
                // like any round that runs.
                refreshUsage:
                  reviewRounds === null ||
                  parent.messages?.some(
                    (message) =>
                      message.id === parentRun.userMessageId &&
                      (messageFromPerson(message) ||
                        messageFromCoordinator(message, (id) =>
                          isProjectCoordinatorThreadId(id, project),
                        )),
                  ) === true ||
                  reviewRoundRefusal({
                    rounds: reviewRounds,
                    tier: reviewRounds.tier,
                    headReviewed: reviewRounds.headReviewed,
                    unlocked: false,
                    lead: isProjectCoordinatorThreadId(parent.thread.id, project),
                    reviewsThisRun: reviewsStartedInRun(
                      parent.subagents,
                      parentRun.id,
                      input.title,
                    ),
                  }) === null,
              })
            : null;
        if (reviewPick?.kind === "none")
          return yield* failure("model_unavailable", reviewPick.message);
        if (
          reviewPick === null &&
          needsExplicitWorkerTarget(workerProject, parent.thread.id, input.target, hostDefault)
        )
          return yield* failure(
            "invalid_request",
            "Choose a project worker model or pass an explicit target.",
          );
        const launch = yield* coordinatorWorkerLaunch(
          workerProject,
          parent.thread,
          providers,
          hostDefault,
          reviewTask,
        );
        const delegationTarget = projectDelegationTarget(
          workerProject,
          parent.thread.id,
          input.target,
          hostDefault,
          launch?.selection,
        );
        const { target: chosenTarget, routing } =
          reviewPick?.kind === "pick"
            ? {
                target: yield* reviewerTarget({
                  parent,
                  providers,
                  selection: reviewPick.selection,
                  effort: input.target?.effort,
                  deep: reviewPolicy?.depth === "deep",
                  requested: input.target?.options,
                }),
                routing: null,
              }
            : yield* routeResolvedTarget({
                project,
                parent,
                requested: input.target,
                appPicked: delegationTarget !== input.target,
                review: reviewTask,
                taskClass: input.taskClass,
                taskLane: input.taskLane,
                task: { text: input.task, title: input.title },
                providers,
                options: projectModelOptions(
                  workerProject,
                  input.target,
                  delegationTarget,
                  options,
                ),
                baseline: yield* resolveTargetRechecking({
                  parent,
                  target: delegationTarget,
                  providers,
                  taskLane: input.taskLane,
                  ...(yield* projectLaunchOptions(
                    project,
                    input.target,
                    providers,
                    projectModelOptions(workerProject, input.target, delegationTarget, options),
                  )),
                }),
              });
        const target = withStartEffort(chosenTarget, providers, reviewTask);
        // A model the caller named for a review runs as asked, with a warning
        // when it is the author's family or not the one the policy asks for.
        const review =
          reviewPick?.kind === "pick"
            ? reviewPick
            : reviewTask
              ? yield* reviewDelegationFor({
                  project,
                  parent,
                  providers,
                  policy: reviewPolicy,
                  named: target.modelSelection,
                })
              : null;
        const launchFallbackFrom =
          reviewPick?.kind === "pick"
            ? null
            : workerLaunchFallbackFrom(launch, delegationTarget !== input.target, target);
        const threadRouting =
          review === null || review.kind === "none"
            ? routing
            : reviewRouting(
                review,
                routing,
                parent.thread.modelSelection,
                reviewPolicy,
                DateTime.formatIso(yield* DateTime.now),
              );
        // Whatever picked the model, a grant's work runs only on the sign-ins it allows.
        yield* assertAccountInGrant(work, target.modelSelection.instanceId);
        const runtimeMode = yield* resolveRuntimeMode(parent.thread.runtimeMode, input.runtimeMode);
        const interactionMode = yield* resolveInteractionMode(
          parent.thread.interactionMode,
          input.interactionMode,
        );
        if (project.workspaceSettings?.paused || project.workspaceSettings?.archived) {
          return yield* failure(
            "invalid_request",
            "Resume or restore the project before delegating work.",
          );
        }
        // Harness limits on fan-out and nesting. A retry of a round that
        // already created its child is not a new delegation.
        if (!parent.subagents.some((task) => task.childThreadId === retriedChildThreadId)) {
          // Subagent levels above the parent, bounded by a seen-set and
          // MAX_LINEAGE_WALK; a parent that cannot be loaded ends the walk.
          const seen = new Set<ThreadId>([parent.thread.id]);
          let current: LineageThread = parent.thread;
          let parentDepth = 0;
          while (parentDepth < MAX_LINEAGE_WALK) {
            const parentId = delegationParentId(current, seen);
            if (parentId === null) break;
            seen.add(parentId);
            parentDepth += 1;
            const next = yield* threadManagement.getThreadRecords(parentId, []).pipe(
              Effect.map((records) => records.thread),
              Effect.option,
            );
            if (Option.isNone(next)) break;
            current = next.value;
          }
          const refusal = delegationLimitRefusal({
            liveChildren: liveChildTaskCount(parent, parentRun.id),
            parentDepth,
            limits: DEFAULT_DELEGATION_LIMITS,
          });
          if (refusal !== null) return yield* failure("invalid_request", refusal);
        }
        // The child runs in the parent's checkout; a bad ref dispatches nothing.
        const increment =
          reviewIncrement ??
          (yield* launchIncrementFor(project, parent.thread, { ref: input.increment }, stateDir));
        // "new" without SpecWeave: a card for the user instead of a worker (1396).
        const setupTarget =
          stateDir === undefined || project.workspaceRoot === null
            ? null
            : setupTargetOf(
                { ...project, workspaceRoot: project.workspaceRoot },
                parent.thread,
                stateDir,
              );
        if (increment.needsSpecweave === true)
          return yield* Effect.promise(() => specweaveNeededLaunch(setupTarget));
        if (increment.raiseSetupCard === true && setupTarget !== null)
          yield* Effect.promise(() => raiseSetupCardBeside(setupTarget));
        // The child's increment binding, written only once the child will be
        // created (after the review round gate) and before it starts.
        const seedBinding =
          increment.increment === undefined
            ? Effect.void
            : Effect.promise(() =>
                writeLaunchBinding(deriveDelegatedTaskThread({ commandId }), increment.increment!),
              );
        const incrementFields = {
          ...launchIncrementFields(increment),
          ...(review === null || review.kind === "none"
            ? {}
            : { review: reviewResultFields(review, reviewPolicy) }),
        };
        const prompt = taskPrompt(
          input,
          increment,
          review === null || review.kind === "none"
            ? null
            : reviewDelegationBrief({
                decision: review,
                authorLabel: reviewerLabel(providers, parent.thread.modelSelection),
                policy: reviewPolicy,
                earlierRounds:
                  reviewRounds === null
                    ? undefined
                    : reviewDeltaLines(reviewRounds, reviewRounds.tier),
              }),
          // The worker runs in the parent's checkout (reviewRoot).
          reviewTask
            ? yield* reviewSkillHintWith(reviewSkillFs, {
                workerCwd: reviewRoot,
                projectRoot: project.workspaceRoot,
                home: yield* Effect.try(() => NodeOS.homedir() || null).pipe(
                  Effect.orElseSucceed(() => null),
                ),
              })
            : undefined,
        );
        // Rounds start automatically; only an already-reviewed commit and the
        // loop ceiling stop one, never by asking a person (reviewRounds.ts).
        // Checked under the thread's lock right before the child is created, on the
        // thread's current tasks, so parallel calls cannot share one slot; a
        // retry of a round that already created its child is not a new round.
        const reviewRoundGate = Effect.gen(function* () {
          if (!reviewTask) return;
          // The thread's current tasks or nothing: a stale snapshot could let
          // two calls share the last automatic round.
          const subagents = yield* threadManagement
            .getThreadRecords(parent.thread.id, ["subagents"])
            .pipe(
              Effect.map((records) => records.subagents),
              Effect.mapError(() =>
                failure(
                  "orchestration_error",
                  "Could not read this thread's earlier reviews to count rounds. Nothing was started; try again.",
                ),
              ),
            );
          if (subagents.some((task) => task.childThreadId === retriedChildThreadId)) return;
          if (increment.increment) {
            const peers = yield* threadManagement
              .listProjectThreads({ projectId: parent.thread.projectId, includeSubagents: true })
              .pipe(
                Effect.mapError(() =>
                  failure(
                    "orchestration_error",
                    "Could not check for an active review. Try again.",
                  ),
                ),
              );
            if (hasRunningReview(peers, increment.increment.incrementId))
              return yield* failure(
                "invalid_request",
                "A review is already running for this increment. Wait for its verdict.",
              );
          }
          const startMessage = parent.messages?.find(
            (message) => message.id === parentRun.userMessageId,
          );
          // The lead's word covers one round past a stop: the project
          // coordinator's message, or a person's own. An answer to an ask_user
          // card arrives as the person's message even when an agent answered
          // it; the card records who did.
          const unlocked =
            startMessage !== undefined &&
            (messageFromCoordinator(startMessage, (id) =>
              isProjectCoordinatorThreadId(id, project),
            ) ||
              (parentRun.workStartedAt === undefined &&
                messageFromPerson(startMessage) &&
                (yield* answeredCardByPerson(cardAnswers, startMessage))));
          const refusal = reviewRoundRefusal({
            rounds: effectiveReviewRounds(
              reviewRounds,
              priorReviewRoundsByTitle(subagents, input.title),
            ),
            tier: reviewRounds?.tier,
            headReviewed: reviewRounds?.headReviewed,
            unlocked,
            // The coordinator is the lead a worker's stop reports to: its own
            // delegation is the lead's word, whoever woke it.
            lead: isProjectCoordinatorThreadId(parent.thread.id, project),
            reviewsThisRun: reviewsStartedInRun(subagents, parentRun.id, input.title),
          });
          if (refusal !== null) return yield* failure("invalid_request", refusal);
        });
        const dispatchChild = threadManagement
          .dispatch({
            type: "delegated_task.request",
            createdBy: "agent",
            creationSource: "mcp",
            commandId,
            parentThreadId: scope.thread.threadId,
            parentRunId: parentRun.id,
            parentNodeId,
            task: promptWithRoutingNote(prompt, routing),
            ...(input.title === undefined ? {} : { title: input.title }),
            modelSelection: target.modelSelection,
            ...(threadRouting === null ? {} : { routing: threadRouting }),
            ...(launchFallbackFrom === null ? {} : { launchFallbackFrom }),
            // A review is the second opinion; it does not also consult the advisor.
            ...(reviewTask ? { advisorMode: "off" as const } : {}),
            ...(reviewTask && increment.increment
              ? {
                  reviewOf: {
                    threadId: parent.thread.id,
                    incrementId: increment.increment.incrementId,
                  },
                }
              : {}),
            runtimeMode,
            interactionMode,
            // Async delegations wake the parent on every child terminal; wait
            // delegations deliver through the blocking tool call, so a wake is
            // only needed if the parent settled first (timeout, disconnect).
            completionWake: input.mode === "wait" ? "settled_only" : "always",
          })
          .pipe(
            Effect.mapError((error) =>
              failure(
                "orchestration_error",
                `Unable to create delegated task: ${errorMessage(error)}`,
              ),
            ),
          );
        const result = reviewTask
          ? yield* withReviewStartLock(
              parent.thread.id,
              withIncrementReviewLock(
                parent.thread.projectId,
                increment.increment?.incrementId,
                reviewRoundGate.pipe(Effect.andThen(seedBinding), Effect.andThen(dispatchChild)),
              ),
            )
          : yield* guardTopicLaunch(
              {
                threads: threadManagement,
                parent: parent.thread,
                title: subagentThreadTitle({
                  parentTitle: parent.thread.title,
                  title: input.title ?? null,
                  prompt: promptWithRoutingNote(prompt, routing),
                  ordinal: parent.subagents.length + 1,
                }),
                coordinator: isProjectCoordinatorThreadId(parent.thread.id, project),
                threadId: retriedChildThreadId,
              },
              seedBinding.pipe(Effect.andThen(dispatchChild)),
            );
        const taskEvent = result.storedEvents.find(
          (stored) =>
            stored.event.type === "subagent.updated" && stored.event.payload.origin === "app_owned",
        );
        if (taskEvent?.event.type !== "subagent.updated") {
          return yield* failure(
            "orchestration_error",
            "Delegated task command did not produce a task projection.",
          );
        }
        const taskId = taskEvent.event.payload.id;
        // A provider without the asked mode runs the child Supervised
        // (RuntimePolicy providerRuntimeMode), so say so. Read the child that
        // dispatch created or replayed and the providers as they are now: a
        // retry replays the first child, and the target may have resolved
        // against a list refreshed after the one loaded above.
        const withModeWarning = <
          Task extends { readonly childThreadId: ThreadId; readonly providerInstanceId: string },
        >(
          task: Task,
        ) =>
          Effect.gen(function* () {
            const child = yield* threadManagement
              .getThreadRecords(task.childThreadId, [])
              .pipe(Effect.option);
            const current = yield* loadProviders;
            const warning = joinLaunchWarnings(
              incrementFields.warning,
              delegatedRuntimeModeWarning({
                requested: Option.isSome(child) ? child.value.thread.runtimeMode : runtimeMode,
                parentMode: parent.thread.runtimeMode,
                provider: current.find(
                  (provider) => provider.instanceId === task.providerInstanceId,
                ),
              }),
            );
            return { ...task, ...incrementFields, ...(warning === undefined ? {} : { warning }) };
          });

        if (input.mode !== "wait") {
          return yield* withModeWarning(yield* readTask(scope, taskId, false, true));
        }
        const timeoutMs = Math.min(
          MAX_WAIT_TIMEOUT_MS,
          Math.max(1, input.timeoutMs ?? DEFAULT_TASK_WAIT_TIMEOUT_MS),
        );
        // A wait that ends without the terminal result (timeout, failure, or a
        // tools/call cancelled by a steer or interrupt) no longer owns
        // delivery: upgrade the task so a later terminal wakes the parent even
        // mid-turn. Best effort; on failure the settled_only policy still
        // wakes a settled parent.
        const upgradeWake = threadManagement
          .dispatch({
            type: "delegated_task.wake-policy",
            commandId: stableCommandId({
              scope,
              requestKey: key,
              operation: "delegate-task-wake-policy",
            }),
            parentThreadId: scope.thread.threadId,
            taskId,
            completionWake: "always",
          })
          .pipe(
            // The tool result is the timed-out task either way, so failures
            // stay warnings. Keep the two shapes apart: a rejected receipt
            // means this exact command id already failed (a replay of a
            // no-op upgrade), while anything else is a fresh dispatch fault.
            Effect.catch((error) =>
              Effect.logWarning("orchestrator-mcp.delegate-task.wake-policy-failed", {
                taskId,
                outcome:
                  error._tag === "OrchestratorCommandPreviouslyRejectedError"
                    ? "previously_rejected"
                    : "dispatch_failed",
                error,
              }),
            ),
            Effect.catchCause((cause) =>
              Effect.logWarning("orchestrator-mcp.delegate-task.wake-policy-failed", {
                taskId,
                outcome: "defect",
                cause,
              }),
            ),
          );
        // The finalizer runs uninterruptibly, so a cancel that lands right
        // after the wait gave up still upgrades.
        const waited = yield* waitForTask(scope, taskId, timeoutMs).pipe(
          Effect.onExit((exit) =>
            Exit.isSuccess(exit) && Option.isSome(exit.value) ? Effect.void : upgradeWake,
          ),
        );
        if (Option.isSome(waited)) {
          return yield* withModeWarning(waited.value);
        }
        return yield* withModeWarning(yield* readTask(scope, taskId, true, true));
      }),
    consultAdvisor: (callerScope, input) => consultAdvisor(advisorPorts(callerScope), input),
    taskStatus: (callerScope, taskId) =>
      Effect.gen(function* () {
        const scope = yield* requireThreadScope(callerScope, "task_status");
        return yield* readTask(scope, taskId, false, true);
      }),
    cancelTask: (callerScope, input) =>
      Effect.gen(function* () {
        const scope = yield* requireThreadScope(callerScope, "task_cancel");
        const current = yield* readTask(scope, input.taskId);
        const key = yield* requestKey(input.clientRequestId);
        const parentProjection = yield* loadThreadKinds(scope.thread.threadId, ["subagents"]);
        // Cancelling stops the child and every task under it, each a write to a
        // thread its user may have raised above the parent's modes since it was
        // delegated. All of them are checked before anything is stopped.
        const assertStoppable = (threadId: ThreadId): Effect.Effect<void, OrchestratorMcpFailure> =>
          Effect.gen(function* () {
            const shell = yield* threadManagement
              .getThreadShell(threadId)
              .pipe(Effect.mapError(threadManagementFailure));
            // A deleted thread takes no stop, but the tasks under it still do.
            if (shell !== null && shell.deletedAt === null) {
              yield* resolveRuntimeMode(parentProjection.thread.runtimeMode, shell.runtimeMode);
              yield* resolveInteractionMode(
                parentProjection.thread.interactionMode,
                shell.interactionMode,
              );
            }
            const { subagents } = yield* threadManagement
              .getThreadRecords(threadId, ["subagents"])
              .pipe(Effect.mapError(threadManagementFailure));
            for (const task of subagents) {
              if (task.origin === "app_owned" && task.childThreadId !== null) {
                yield* assertStoppable(task.childThreadId);
              }
            }
          });
        yield* assertStoppable(current.childThreadId);
        const parentTask = parentProjection.subagents.find(
          (task) => task.id === input.taskId && task.origin === "app_owned",
        );
        const disposeCompletionDelivery =
          parentTask?.completionDelivery?.state === "disposed"
            ? Effect.void
            : threadManagement
                .dispatch({
                  type: "delegated_task.completion-delivery.dispose",
                  commandId: stableCommandId({
                    scope,
                    requestKey: key,
                    operation: "cancel-task-completion-delivery",
                  }),
                  parentThreadId: scope.thread.threadId,
                  taskId: input.taskId,
                })
                .pipe(
                  Effect.asVoid,
                  Effect.mapError((error) =>
                    failure(
                      "orchestration_error",
                      `Unable to dispose delegated task ${input.taskId} completion delivery: ${errorMessage(error)}`,
                    ),
                  ),
                );
        // Cancelling stops the child thread the way Stop does, including work that came
        // after a published result: follow-up runs, pull request watch wakes, and the
        // tasks it delegated. The published result stays terminal.
        const stopChild = Effect.gen(function* () {
          const commandId = stableCommandId({ scope, requestKey: key, operation: "cancel-task" });
          const reason = input.reason;
          yield* threadManagement
            .dispatch({
              type: "thread.stop",
              commandId,
              threadId: current.childThreadId,
              ...(reason === undefined ? {} : { reason }),
              cause: "delegated_cancel",
            })
            .pipe(
              Effect.mapError((error) =>
                failure(
                  "task_not_cancellable",
                  `Unable to stop delegated task ${input.taskId}: ${errorMessage(error)}`,
                ),
              ),
            );
          // A retry with the same clientRequestId repeats only the stops that failed.
          yield* threadManagement
            .stopDelegatedTasks({
              threadId: current.childThreadId,
              commandId,
              reason,
              cause: "delegated_cancel",
            })
            .pipe(
              Effect.mapError((error) =>
                failure(
                  "task_not_cancellable",
                  `Stopped delegated task ${input.taskId}, but not every task it delegated: ${errorMessage(error)}`,
                ),
              ),
            );
        });
        // Checked above; a user raising one of these threads meanwhile is
        // caught again under that thread's lock, which leaves it running.
        const refused = yield* Ref.make<DispatchModeRefusal | undefined>(undefined);
        const stopWithinLimit = stopChild.pipe(
          Effect.provideService(DispatchModeLimit, {
            runtimeMode: parentProjection.thread.runtimeMode,
            interactionMode: parentProjection.thread.interactionMode,
            refused,
          }),
          Effect.catch((error) =>
            Effect.flatMap(Ref.get(refused), (refusal) =>
              Effect.fail(
                refusal === undefined
                  ? error
                  : failure(
                      refusal.mode === "runtime"
                        ? "runtime_mode_escalation_denied"
                        : "interaction_mode_escalation_denied",
                      `Thread ${refusal.threadId} now runs in ${refusal.runtimeMode}/${refusal.interactionMode} mode, above this thread's; its user changed it while the task was being cancelled.`,
                    ),
              ),
            ),
          ),
        );
        if (isTerminalTaskStatus(current.status)) {
          yield* stopWithinLimit;
          yield* disposeCompletionDelivery;
          return {
            taskId: input.taskId,
            status: current.status,
          } satisfies OrchestratorMcpTaskCancelResult;
        }
        // A task waiting on its own delegates has work to stop below it. One with neither
        // a running turn nor delegates (such as one awaiting a restart) keeps its delivery.
        const child = yield* loadProjection(current.childThreadId);
        if (
          current.workState !== "waiting_for_children" &&
          ThreadManagementService.latestActiveRun(child) === undefined
        ) {
          return yield* failure(
            "task_not_cancellable",
            `Delegated task ${input.taskId} has no interruptible child run.`,
          );
        }
        yield* stopWithinLimit;
        yield* disposeCompletionDelivery.pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("orchestrator-mcp.cancel-task.delivery-dispose-failed", {
              taskId: input.taskId,
              cause,
            }),
          ),
        );
        return {
          taskId: input.taskId,
          status: "cancel_requested",
        };
      }),
    createThreads: (callerScope, input, options) =>
      Effect.gen(function* () {
        // User messages pair a limit fallback (resolveTarget).
        const { scope, parent } = yield* loadThreadCaller(callerScope, "create_threads", [
          "messages",
        ]);
        const parentRun = yield* callerRun(scope, parent, "record");
        const parentNodeId = parentRun.rootNodeId;
        const project = yield* requireProject(parent.thread.projectId);
        const providers = yield* loadProviders;
        const hostDefault = defaultWorkerModelSelection(providers);
        const key = yield* requestKey(input.clientRequestId);
        // Threads that another machine's work starts here stay under its grant.
        const work = yield* workGrantOf({ scope, caller: parent.thread });
        if (work !== undefined) yield* refuseRevoked(work);
        // Every entry's increment resolves before any thread exists: a bad ref creates none.
        const increments = yield* Effect.forEach(input.threads, (request) =>
          launchIncrementFor(project, parent.thread, { ref: request.increment }, stateDir),
        );
        // Any entry with "new" in a project without SpecWeave: none is created (1396).
        if (increments.some((entry) => entry.needsSpecweave === true))
          return yield* Effect.promise(() =>
            specweaveNeededLaunch(
              stateDir === undefined || project.workspaceRoot === null
                ? null
                : setupTargetOf(
                    { ...project, workspaceRoot: project.workspaceRoot },
                    parent.thread,
                    stateDir,
                  ),
            ),
          );
        const setupRoot = project.workspaceRoot;
        if (
          stateDir !== undefined &&
          setupRoot !== null &&
          increments.some((entry) => entry.raiseSetupCard === true)
        )
          yield* Effect.promise(() =>
            raiseSetupCardBeside(
              setupTargetOf({ ...project, workspaceRoot: setupRoot }, parent.thread, stateDir),
            ),
          );
        const created = yield* Effect.forEach(
          input.threads,
          (request, index) =>
            Effect.gen(function* () {
              const increment = increments[index]!;
              const latest = yield* requireProject(project.id);
              const workerProject = yield* workerProjectOf(latest, parent.thread.id, work);
              if (latest.workspaceSettings?.paused || latest.workspaceSettings?.archived)
                return yield* failure(
                  "invalid_request",
                  "Resume or restore the project before creating threads.",
                );
              if (
                needsExplicitWorkerTarget(
                  workerProject,
                  parent.thread.id,
                  request.target,
                  hostDefault,
                )
              )
                return yield* failure(
                  "invalid_request",
                  "Choose a project worker model or pass an explicit target.",
                );
              const launch = yield* coordinatorWorkerLaunch(
                workerProject,
                parent.thread,
                providers,
                hostDefault,
                request.taskClass === "review",
              );
              const delegationTarget = projectDelegationTarget(
                workerProject,
                parent.thread.id,
                request.target,
                hostDefault,
                launch?.selection,
              );
              // Threads this path creates are top-level conversations, not
              // delegate_task workers: in a narrow project routing stays on
              // providers that enforce the no-shell mode (1687 AC-05).
              const narrowConversations = projectKeepsConversationsNarrow(latest);
              const routingProviders = narrowConversations
                ? providers.filter((provider) => providerEnforcesNoShell(provider.driver))
                : providers;
              const { target: chosenTarget, routing } = yield* routeResolvedTarget({
                project: latest,
                parent,
                requested: request.target,
                appPicked: delegationTarget !== request.target,
                taskClass: request.taskClass,
                taskLane: request.taskLane,
                task: { text: request.prompt ?? "", title: request.title },
                providers: routingProviders,
                options: projectModelOptions(
                  workerProject,
                  request.target,
                  delegationTarget,
                  options,
                ),
                baseline: yield* resolveTargetRechecking({
                  parent,
                  target: delegationTarget,
                  providers: routingProviders,
                  taskLane: request.taskLane,
                  ...(yield* projectLaunchOptions(
                    latest,
                    request.target,
                    routingProviders,
                    projectModelOptions(workerProject, request.target, delegationTarget, options),
                  )),
                }),
              });
              const target = withStartEffort(
                chosenTarget,
                providers,
                request.taskClass === "review",
              );
              // Routing keeps a requested or preferred provider even when it
              // is not in the list, so the final pick is held here too.
              if (
                narrowConversations &&
                !providerEnforcesNoShell(
                  providers.find(
                    (provider) => provider.instanceId === target.modelSelection.instanceId,
                  )?.driver,
                )
              )
                return yield* failure("invalid_request", NARROW_CONVERSATION_PROVIDER_MESSAGE);
              const launchFallbackFrom = workerLaunchFallbackFrom(
                launch,
                delegationTarget !== request.target,
                target,
              );
              // Whatever picked the model, a grant's work runs only on the sign-ins it allows.
              yield* assertAccountInGrant(work, target.modelSelection.instanceId);
              const runtimeMode = yield* resolveRuntimeMode(
                parent.thread.runtimeMode,
                request.runtimeMode,
              );
              const interactionMode = yield* resolveInteractionMode(
                parent.thread.interactionMode,
                request.interactionMode,
              );
              const threadId = stableThreadId({
                scope,
                requestKey: key,
                index,
              });
              const title = threadTitle({
                parentTitle: parent.thread.title,
                prompt: request.prompt,
                title: request.title,
                index,
              });
              // Only another machine's work stamps it: the parent is this machine's thread.
              const origin = launchOriginOf({ scope, caller: parent.thread }, work);
              yield* guardTopicLaunch(
                {
                  threads: threadManagement,
                  parent: parent.thread,
                  title,
                  coordinator:
                    request.taskClass !== "review" &&
                    isProjectCoordinatorThreadId(parent.thread.id, project),
                  threadId,
                },
                Effect.gen(function* () {
                  // The thread shares the parent's checkout, where the increment resolved.
                  if (increment.increment !== undefined) {
                    const seeded = increment.increment;
                    yield* Effect.promise(() => writeLaunchBinding(threadId, seeded));
                  }
                  // The new thread is top-level, so its own record must carry the
                  // grant's origin before it can run: otherwise it, and everything
                  // it starts, would be this machine's own work and revoking the
                  // grant would never interrupt it.
                  yield* recordLaunchOrigin(work, threadId);
                  return yield* threadManagement
                    .dispatch({
                      type: "thread.create",
                      createdBy: "agent",
                      creationSource: "mcp",
                      commandId: stableCommandId({
                        scope,
                        requestKey: key,
                        operation: "create-thread",
                        index,
                      }),
                      threadId,
                      projectId: parent.thread.projectId,
                      title,
                      modelSelection: target.modelSelection,
                      ...(routing === null ? {} : { routing }),
                      ...(launchFallbackFrom === null ? {} : { launchFallbackFrom }),
                      ...(origin === undefined ? {} : { origin }),
                      runtimeMode,
                      interactionMode,
                      branch: parent.thread.branch,
                      worktreePath: parent.thread.worktreePath,
                    })
                    .pipe(
                      Effect.mapError((error) =>
                        failure(
                          "orchestration_error",
                          `Unable to create thread ${index + 1}: ${errorMessage(error)}`,
                        ),
                      ),
                    );
                }),
              );
              if (request.prompt !== undefined) {
                yield* threadManagement
                  .dispatch({
                    type: "message.dispatch",
                    createdBy: "agent",
                    creationSource: "mcp",
                    commandId: stableCommandId({
                      scope,
                      requestKey: key,
                      operation: "dispatch-thread",
                      index,
                    }),
                    threadId,
                    senderThreadId: scope.thread.threadId,
                    messageId: stableMessageId({
                      scope,
                      requestKey: key,
                      index,
                    }),
                    text: promptWithRoutingNote(
                      withIncrementBrief(request.prompt, increment),
                      routing,
                    ),
                    attachments: [],
                    modelSelection: target.modelSelection,
                    dispatchMode: { type: "start_immediately" },
                    // No title was passed, so the thread gets a generated one
                    // from its task instead of keeping the prompt's first words.
                    ...(request.title === undefined ? { titleSeed: title } : {}),
                  })
                  .pipe(
                    Effect.mapError((error) =>
                      failure(
                        "orchestration_error",
                        `Unable to start thread ${index + 1}: ${errorMessage(error)}`,
                      ),
                    ),
                  );
              }
              const projection = yield* loadProjection(threadId);
              const run = projection.runs.at(-1);
              yield* threadManagement
                .dispatch({
                  type: "thread.created.record",
                  commandId: stableCommandId({
                    scope,
                    requestKey: key,
                    operation: "record-created-thread",
                    index,
                  }),
                  parentThreadId: scope.thread.threadId,
                  parentRunId: parentRun.id,
                  parentNodeId,
                  targetThreadId: threadId,
                  targetRunId: run?.id ?? null,
                })
                .pipe(
                  Effect.mapError((error) =>
                    failure(
                      "orchestration_error",
                      `Unable to record thread ${index + 1} in the parent timeline: ${errorMessage(error)}`,
                    ),
                  ),
                );
              return {
                threadId,
                threadLink: formatStudioThreadLink(threadId, projection.thread.title),
                runId: run?.id ?? null,
                status: run?.status ?? "idle",
                title: projection.thread.title,
                createdBy: projection.thread.createdBy,
                creationSource: projection.thread.creationSource,
                providerInstanceId: target.modelSelection.instanceId,
                model: target.modelSelection.model,
                ...effortField(target.modelSelection),
                ...(routing === null ? {} : { routing }),
                ...launchIncrementFields(increment),
              } satisfies OrchestratorMcpCreatedThread;
            }),
          { concurrency: 1 },
        );
        return { threads: created };
      }),
    listThreads: (scope, input) =>
      Effect.gen(function* () {
        const { parent } = yield* loadCaller(scope);
        const projectId = yield* resolveProjectTarget(parent, input.projectId);
        return yield* listProjectThreadInventory({
          threadManagement,
          projectId,
          currentThreadId: parent?.thread.id ?? null,
          input,
          servingEnvironmentId,
        });
      }),
    readThread: (scope, input) =>
      Effect.gen(function* () {
        const { parent, target } = yield* loadReadableThread(scope, input.threadId);
        const view = input.view ?? "messages";
        const limit = input.limit ?? DEFAULT_THREAD_READ_LIMIT;
        const maxChars = input.maxCharsPerItem ?? DEFAULT_THREAD_ITEM_MAX_CHARS;
        if (input.afterPosition !== undefined && input.beforePosition !== undefined)
          return yield* failure(
            "invalid_request",
            "Pass afterPosition or beforePosition, not both.",
          );
        // afterPosition (and itemId) reads forward and keeps the oldest items
        // that fit; beforePosition, or no cursor, reads back from there (or
        // the thread's end) and keeps the newest. Neither leaves a gap.
        const forward = input.afterPosition !== undefined || input.itemId !== undefined;
        const timeline = yield* threadManagement
          .getTimelinePage(input.threadId, {
            limit,
            view,
            ...(input.itemId === undefined ? {} : { itemId: input.itemId }),
            ...(forward
              ? { afterPosition: input.afterPosition ?? -1 }
              : { beforePosition: input.beforePosition ?? Number.MAX_SAFE_INTEGER }),
          })
          .pipe(Effect.mapError(threadManagementFailure));
        const messageIdsByThread = new Map<ThreadId, Array<MessageId>>();
        for (const row of timeline.items) {
          if (row.item.type !== "user_message" && row.item.type !== "assistant_message") continue;
          const ids = messageIdsByThread.get(row.sourceThreadId) ?? [];
          ids.push(row.item.messageId);
          messageIdsByThread.set(row.sourceThreadId, ids);
        }
        const sourceMessages = yield* Effect.forEach(
          [...messageIdsByThread],
          ([threadId, messageIds]) =>
            threadManagement.getThreadRecords(threadId, ["messages"], { messageIds }).pipe(
              Effect.map((records) => [threadId, records.messages] as const),
              Effect.mapError(threadManagementFailure),
            ),
          { concurrency: 1 },
        );
        const messagesByThreadId = new Map(sourceMessages);
        const thread = threadDetail(target, timeline.totalItems, servingEnvironmentId);
        const runs = target.runs
          .toSorted((left, right) => right.ordinal - left.ordinal)
          .slice(0, input.runLimit ?? DEFAULT_THREAD_RUN_LIMIT)
          .map(threadRun);
        const render = (
          row: OrchestrationV2ThreadProjection["visibleTurnItems"][number],
          chars: number,
        ) =>
          timelineItem({
            row,
            maxChars: chars,
            messagesByThreadId,
            ...(input.itemId === undefined ? {} : { textOffset: input.textOffset ?? 0 }),
          });
        const rendered = timeline.items.map((row) => render(row, maxChars));
        // The result must fit an MCP client's output limit. Forward, the items
        // left out follow the page (hasMore); backward, they precede it
        // (omittedItems, earlierPosition).
        const shape = (
          recentRuns: ReadonlyArray<OrchestratorMcpThreadRun>,
          items: ReadonlyArray<OrchestratorMcpThreadTimelineItem>,
          omitted: number,
        ) =>
          ({
            thread,
            recentRuns,
            items,
            nextPosition: items.at(-1)?.position ?? null,
            hasMore: timeline.hasMore || (forward && omitted > 0),
            ...(omitted === 0 || forward ? {} : { omittedItems: omitted }),
            ...(!forward && (omitted > 0 || timeline.hasEarlier === true)
              ? { earlierPosition: items[0]?.position ?? null }
              : {}),
          }) satisfies OrchestratorMcpThreadReadResult;
        // Positions and counts are at most this wide when the fields are filled in.
        const fixedBytes = (recentRuns: ReadonlyArray<OrchestratorMcpThreadRun>) =>
          serializedBytes(shape(recentRuns, [], 0)) +
          `,"omittedItems":${rendered.length},"earlierPosition":${Number.MAX_SAFE_INTEGER}`.length +
          // nextPosition is null in the empty shape and a position in the real one.
          String(Number.MAX_SAFE_INTEGER).length;
        const recentRuns = runs.slice(
          0,
          newestItemsThatFit(runs.toReversed(), fixedBytes([]), MCP_RESULT_MAX_BYTES),
        );
        const kept = newestItemsThatFit(
          forward ? rendered.toReversed() : rendered,
          fixedBytes(recentRuns),
          MCP_RESULT_MAX_BYTES,
        );
        const keptRange = (length: number) =>
          forward ? ([0, kept] as const) : ([length - kept, length] as const);
        let effectiveMaxChars = maxChars;
        let items = rendered.slice(...keptRange(rendered.length));
        let page = timeline.items.slice(...keptRange(timeline.items.length));
        if (kept === 0 && timeline.items.length > 0) {
          // One item larger than the whole budget: shorten its text, which
          // nextTextOffset (with itemId) still reaches.
          const row = forward ? timeline.items[0]! : timeline.items.at(-1)!;
          const room = MCP_RESULT_MAX_BYTES - fixedBytes(recentRuns);
          effectiveMaxChars = largestThatFits(
            maxChars,
            (chars) => serializedBytes(render(row, chars)) <= room,
          );
          items = [render(row, effectiveMaxChars)];
          page = [row];
        }
        // The caller's tasks and transfers matter only when it reads its own child.
        const callerTasks =
          parent !== undefined &&
          target.thread.lineage.parentThreadId === parent.thread.id &&
          target.thread.lineage.relationshipToParent === "subagent"
            ? yield* loadThreadKinds(parent.thread.id, ["subagents", "contextTransfers"])
            : undefined;
        const task =
          callerTasks === undefined ? undefined : directAppOwnedChildTask(callerTasks, target);
        if (
          callerTasks !== undefined &&
          scope.thread !== undefined &&
          task !== undefined &&
          input.acknowledgeResult !== false &&
          (input.textOffset ?? 0) === 0
        ) {
          const transfer = callerTasks.contextTransfers.findLast(
            (transfer) =>
              transfer.type === "subagent_result" &&
              transfer.sourceThreadId === target.thread.id &&
              transfer.targetThreadId === callerTasks.thread.id,
          );
          const resultRunId = transfer?.sourcePoint.runId ?? delegatedTaskRun(target, task)?.id;
          const resultRunIds = resultRunId === undefined ? [] : [resultRunId];
          const resultRecords = yield* threadManagement
            .getThreadRecords(target.thread.id, ["messages", "turnItems"], {
              messageRoles: ["assistant"],
              messageRunIds: resultRunIds,
              turnItemRunIds: resultRunIds,
              turnItemTypes: ["assistant_message", "error"],
            })
            .pipe(Effect.mapError(threadManagementFailure));
          if (
            pageIncludesTerminalTaskResult({
              parent: callerTasks,
              // Only what the caller is shown counts as read.
              page,
              task,
              target: { ...target, ...resultRecords },
              maxChars: effectiveMaxChars,
            })
          ) {
            yield* readTask(
              scope as McpThreadInvocationScope,
              task.id,
              false,
              true,
              "thread-read-acknowledge",
              transfer?.id ?? null,
            );
          }
        }
        return shape(recentRuns, items, timeline.items.length - page.length);
      }),
    sendToThread: (scope, input) =>
      Effect.gen(function* () {
        const { parent, limits, target } = yield* loadScopedThread(scope, input.threadId);
        yield* assertLiveCallerForOtherThread(scope, parent, target);
        yield* resolveRuntimeMode(limits.runtimeMode, target.thread.runtimeMode);
        yield* resolveInteractionMode(limits.interactionMode, target.thread.interactionMode);
        // An agent must not keep driving workers after the user paused or archived the project.
        if (parent !== undefined && target.thread.id !== parent.thread.id) {
          const project = yield* projects
            .getById(target.thread.projectId)
            .pipe(
              Effect.mapError((error) =>
                failure("orchestration_error", `Unable to read project: ${error.message}`),
              ),
            );
          const settings = Option.isSome(project) ? project.value.workspaceSettings : undefined;
          if (settings?.paused || settings?.archived) {
            return yield* failure(
              "invalid_request",
              "Resume or restore the project before sending work to its threads.",
            );
          }
        }

        if (input.message !== undefined && input.forwardMessageId !== undefined)
          return yield* failure(
            "invalid_request",
            "Pass either message or forwardMessageId to studio_thread_send.",
          );
        // A relay that quotes the user's follow-up back to its own thread carries
        // only the user's words: the wrapper and any brief around them are dropped.
        const forwardMessageId =
          input.forwardMessageId ??
          (input.message === undefined
            ? undefined
            : yield* quotedFollowUpId(parent, target.thread.id, input.message));
        const forwarded =
          forwardMessageId === undefined
            ? undefined
            : yield* forwardedUserText(parent, forwardMessageId);
        const text = forwarded ?? input.message;
        if (text === undefined)
          return yield* failure(
            "invalid_request",
            "Pass either message or forwardMessageId to studio_thread_send.",
          );
        // An agent's own words must be readable; the user's forwarded words stay as written.
        const squashed = forwarded === undefined ? findSquashedText(text) : null;
        if (squashed !== null)
          return yield* failure("invalid_request", squashedTextMessage(squashed));

        const answers = [...new Set(input.answersRequestIds ?? [])];

        const mode = input.mode ?? "auto";
        // A forwarded message has one delivery per target, however often it is retried.
        const key = yield* requestKey(
          forwardMessageId === undefined
            ? input.clientRequestId
            : `forward:${forwardMessageId}:${input.threadId}`,
        );
        const messageId = stableOperationMessageId({
          scope,
          requestKey: key,
          operation: "thread-send",
        });
        const result = yield* threadManagement
          .sendToThread({
            projectId: target.thread.projectId,
            commandId: stableCommandId({
              scope,
              requestKey: key,
              operation: "thread-send",
            }),
            threadId: input.threadId,
            ...(parent === undefined ? {} : { senderThreadId: parent.thread.id }),
            messageId,
            text,
            attachments: [],
            mode,
            // The user's own words stay the user's; senderThreadId names who routed them.
            createdBy: forwarded === undefined ? "agent" : "user",
            creationSource: "mcp",
          })
          .pipe(
            Effect.mapError((error) =>
              isThreadManagementError(error)
                ? threadManagementFailure(error)
                : failure(
                    "orchestration_error",
                    `Unable to send to thread ${input.threadId}: ${errorMessage(error)}`,
                  ),
            ),
          );
        // The message carries the answer, so its cards close without a second reply.
        // An id that is no longer open (answered meanwhile, closed by an earlier try of
        // this send, or never asked) is reported, not refused: the message is delivered
        // once and a retry still closes whatever is left open.
        const before =
          answers.length > 0 || (parent !== undefined && target.thread.id !== parent.thread.id)
            ? yield* openMessageQuestions(input.threadId).pipe(
                Effect.orElseSucceed(() => [] as const),
              )
            : [];
        const openIds = new Set(before.map((question) => question.requestId));
        const notOpen = answers.filter((requestId) => !openIds.has(requestId));
        const closed = new Set<string>();
        // A message held in the queue has not reached the thread, so its cards stay open.
        const delivered = !(result.run.status === "queued" && result.run.queueHeld === true);
        for (const requestId of delivered ? answers : []) {
          if (!openIds.has(requestId)) continue;
          const dismissed = yield* threadManagement
            .dispatch({
              type: "thread.user-input.dismiss",
              commandId: stableCommandId({
                scope,
                requestKey: `${key}:${requestId}`,
                operation: "thread-send-answer",
              }),
              threadId: input.threadId,
              requestId,
              answeredBy: mcpCallerProvenance(parent?.thread.id, scope.client),
            })
            .pipe(
              Effect.as(true),
              Effect.orElseSucceed(() => false),
            );
          if (dismissed) closed.add(requestId);
        }
        // Whatever is still open keeps the thread under Needs you; say so to the sender.
        const openQuestions =
          parent !== undefined && target.thread.id !== parent.thread.id
            ? before.filter((question) => !closed.has(question.requestId))
            : [];
        const answerNotice =
          notOpen.length > 0
            ? `Not open in this thread, so nothing was closed for: ${notOpen.join(", ")}.`
            : undefined;
        // A decision the target's report asked the user for is not answered by a
        // message: it stays open until the target's report says otherwise or the
        // user dismisses it. The sender is told, so it does not report the
        // target as unblocked.
        const waitingOnUser =
          parent !== undefined && target.thread.id !== parent.thread.id
            ? openDecisionOf(
                yield* threadManagement
                  .getThreadShell(input.threadId)
                  .pipe(Effect.orElseSucceed(() => null)),
              )
            : null;
        const heldReport = threadSendHeldQueueReport({
          run: result.run,
          runs: result.projection.runs,
          releasedHeldMessages: result.releasedHeldRuns ?? 0,
        });
        const notice = [heldReport.notice, answerNotice].filter(Boolean).join(" ");
        return {
          threadId: input.threadId,
          threadLink: formatStudioThreadLink(input.threadId, target.thread.title || "thread"),
          messageId,
          runId: result.run.id,
          status: result.run.status,
          delivery: result.delivery,
          ...(openQuestions.length > 0 ? { openQuestions } : {}),
          ...(waitingOnUser === null ? {} : { waitingOnUser }),
          ...heldReport,
          ...(notice === "" ? {} : { notice }),
        } satisfies OrchestratorMcpThreadSendResult;
      }),
    forwardedMessageText: (scope, messageId) =>
      loadCaller(scope).pipe(Effect.flatMap(({ parent }) => forwardedUserText(parent, messageId))),
    waitForThread: (scope, input) =>
      Effect.gen(function* () {
        const { target } = yield* loadScopedThread(scope, input.threadId);
        const result = yield* threadManagement
          .waitForThread({
            projectId: target.thread.projectId,
            threadId: input.threadId,
            ...(input.runId === undefined ? {} : { runId: input.runId }),
            timeoutMs: Math.min(
              MAX_WAIT_TIMEOUT_MS,
              Math.max(1, input.timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS),
            ),
          })
          .pipe(Effect.mapError(threadManagementFailure));
        return {
          threadId: input.threadId,
          runId: result.run?.id ?? null,
          status: result.run?.status ?? "idle",
          timedOut: result.timedOut,
        } satisfies OrchestratorMcpThreadWaitResult;
      }),
    interruptThread: (scope, input) =>
      Effect.gen(function* () {
        const { parent, limits, target } = yield* loadScopedThread(scope, input.threadId);
        yield* assertLiveCallerForOtherThread(scope, parent, target);
        // Stopping another thread's work is a write: it must run within the caller's modes.
        yield* resolveRuntimeMode(limits.runtimeMode, target.thread.runtimeMode);
        yield* resolveInteractionMode(limits.interactionMode, target.thread.interactionMode);
        const key = yield* requestKey(input.clientRequestId);
        const result = yield* threadManagement
          .interruptThread({
            projectId: target.thread.projectId,
            commandId: stableCommandId({
              scope,
              requestKey: key,
              operation: "thread-interrupt",
            }),
            threadId: input.threadId,
            ...(input.runId === undefined ? {} : { runId: input.runId }),
            ...(input.reason === undefined ? {} : { reason: input.reason }),
          })
          .pipe(
            Effect.mapError((error) =>
              isThreadManagementError(error)
                ? threadManagementFailure(error)
                : failure(
                    "orchestration_error",
                    `Unable to interrupt thread ${input.threadId}: ${errorMessage(error)}`,
                  ),
            ),
          );
        if (result.type === "no_active_run") {
          return {
            threadId: input.threadId,
            runId: null,
            status: "no_active_run",
          } satisfies OrchestratorMcpThreadInterruptResult;
        }
        return {
          threadId: input.threadId,
          runId: result.run.id,
          status: result.type === "already_terminal" ? result.run.status : "interrupt_requested",
        } satisfies OrchestratorMcpThreadInterruptResult;
      }),
    stopAllThreads: (scope, input) =>
      Effect.gen(function* () {
        const { parent, limits } = yield* loadCaller(scope);
        const projectId = yield* resolveProjectTarget(parent, input.projectId);
        yield* assertLiveCallerForOtherProject(scope, parent, projectId);
        const work = yield* grantForProject(scope, parent, projectId);
        // Each thread must also be one the grant's coordinator may change.
        const ownedByGrant = (shell: OrchestrationV2ThreadShell) =>
          assertThreadWritable(work, shell).pipe(
            Effect.provideService(ProjectService.ProjectService, projects),
          );
        const shells = yield* threadManagement
          .listProjectThreads({ projectId, includeSubagents: false })
          .pipe(Effect.mapError(threadManagementFailure));
        const threads: Array<OrchestratorMcpBulkThreadResult> = [];
        for (const { shell, runId } of bulkStopTargets(shells, parent?.thread.id ?? null)) {
          const row = {
            threadId: shell.id,
            title: shell.title,
            threadLink: formatStudioThreadLink(shell.id, shell.title),
            runId,
          };
          // One stop per run, however often the call is retried.
          const commandId = stableCommandId({
            scope,
            requestKey: `${shell.id}:${runId}`,
            operation: "threads-stop-all",
          });
          const outcome = yield* withinCallerModes(limits, shell).pipe(
            Effect.andThen(ownedByGrant(shell)),
            Effect.andThen(
              threadManagement.dispatch({
                type: "thread.stop",
                commandId,
                threadId: shell.id,
                ...(input.reason === undefined ? {} : { reason: input.reason }),
                // An explicit stop request: like the user's Stop, it never resumes on its own.
                cause: "user",
              }),
            ),
            Effect.andThen(
              threadManagement.stopDelegatedTasks({
                threadId: shell.id,
                commandId,
                reason: input.reason,
              }),
            ),
            Effect.provideService(DispatchModeLimit, limits),
            Effect.as({ ...row, status: "stop_requested" as const }),
            Effect.catch((error) => Effect.succeed(bulkFailure(row, error))),
          );
          threads.push(outcome);
        }
        return {
          projectId,
          count: threads.filter((thread) => thread.status === "stop_requested").length,
          threads,
        } satisfies OrchestratorMcpThreadsBulkResult;
      }),
    continueAllThreads: (scope, input) =>
      Effect.gen(function* () {
        const { parent, limits } = yield* loadCaller(scope);
        const projectId = yield* resolveProjectTarget(parent, input.projectId);
        yield* assertLiveCallerForOtherProject(scope, parent, projectId);
        const work = yield* grantForProject(scope, parent, projectId);
        // Each thread must also be one the grant's coordinator may change.
        // Continuing runs each thread on its own sign-in, which the grant must allow.
        const ownedByGrant = (shell: OrchestrationV2ThreadShell) =>
          assertThreadWritable(work, shell).pipe(
            Effect.andThen(assertThreadSignInInGrant(work, shell)),
            Effect.provideService(ProjectService.ProjectService, projects),
          );
        // An agent must not keep driving workers after the user paused or archived the project.
        const project = yield* projects
          .getById(projectId)
          .pipe(
            Effect.mapError((error) =>
              failure("orchestration_error", `Unable to read project: ${error.message}`),
            ),
          );
        const settings = Option.isSome(project) ? project.value.workspaceSettings : undefined;
        if (settings?.paused || settings?.archived) {
          return yield* failure(
            "invalid_request",
            "Resume or restore the project before continuing its threads.",
          );
        }
        const shells = yield* threadManagement
          .listProjectThreads({ projectId, includeSubagents: false })
          .pipe(Effect.mapError(threadManagementFailure));
        const threads: Array<OrchestratorMcpBulkThreadResult> = [];
        for (const { shell, runId } of bulkContinueTargets(shells, parent?.thread.id ?? null)) {
          const row = {
            threadId: shell.id,
            title: shell.title,
            threadLink: formatStudioThreadLink(shell.id, shell.title),
            runId,
          };
          // One continuation per interrupted run, however often the call is retried.
          const requestKey = `${shell.id}:${runId}`;
          const outcome = yield* withinCallerModes(limits, shell).pipe(
            Effect.andThen(ownedByGrant(shell)),
            Effect.andThen(
              threadManagement.dispatch({
                type: "message.dispatch",
                commandId: stableCommandId({
                  scope,
                  requestKey,
                  operation: "threads-continue-all",
                }),
                messageId: stableOperationMessageId({
                  scope,
                  requestKey,
                  operation: "threads-continue-all",
                }),
                threadId: shell.id,
                ...(parent === undefined ? {} : { senderThreadId: parent.thread.id }),
                manualContinuationOfRunId: runId,
                text: BULK_CONTINUE_TEXT,
                attachments: [],
                dispatchMode: { type: "start_immediately" },
                createdBy: "agent",
                creationSource: "mcp",
              }),
            ),
            Effect.provideService(DispatchModeLimit, limits),
            Effect.as({ ...row, status: "continued" as const }),
            Effect.catch((error) => Effect.succeed(bulkFailure(row, error))),
          );
          threads.push(outcome);
        }
        return {
          projectId,
          count: threads.filter((thread) => thread.status === "continued").length,
          threads,
        } satisfies OrchestratorMcpThreadsBulkResult;
      }),
  });
});

/** A bulk operation acts only on threads within the caller's modes; others are skipped. */
const withinCallerModes = (
  limits: { readonly runtimeMode: RuntimeMode; readonly interactionMode: ProviderInteractionMode },
  target: { readonly runtimeMode: RuntimeMode; readonly interactionMode: ProviderInteractionMode },
) =>
  resolveRuntimeMode(limits.runtimeMode, target.runtimeMode).pipe(
    Effect.andThen(resolveInteractionMode(limits.interactionMode, target.interactionMode)),
    Effect.asVoid,
  );

/** A decider's rejection says why in `cause`; other failures carry their own message. */
function bulkErrorMessage(error: unknown): string {
  const cause =
    error !== null && typeof error === "object" && "cause" in error ? error.cause : undefined;
  return typeof cause === "string" && cause.length > 0 ? cause : errorMessage(error);
}

function bulkFailure(
  row: Omit<OrchestratorMcpBulkThreadResult, "status" | "message">,
  error: unknown,
): OrchestratorMcpBulkThreadResult {
  const escalation =
    error instanceof OrchestratorMcpFailure &&
    (error.code === "runtime_mode_escalation_denied" ||
      error.code === "interaction_mode_escalation_denied");
  return {
    ...row,
    status: escalation ? "skipped" : "failed",
    message: escalation
      ? "This thread runs in broader modes than the caller."
      : bulkErrorMessage(error).slice(0, 1_000),
  };
}

export const layer: Layer.Layer<
  OrchestratorMcpService,
  never,
  | Crypto.Crypto
  | ThreadManagementService.ThreadManagementService
  | ProviderRegistry.ProviderRegistry
  | ProviderAdapterRegistry.ProviderAdapterRegistryV2
  | ScheduledTaskService.ScheduledTaskService
  | ProjectService.ProjectService
  | SecretRequests.SecretRequests
> = Layer.effect(OrchestratorMcpService, make);
