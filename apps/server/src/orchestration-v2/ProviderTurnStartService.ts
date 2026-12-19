import * as HandoffMode from "../handoff/HandoffMode.ts";
import { isProviderContinuationMessage, noteTurnPolicy } from "../project/narrowTurns.ts";
import {
  canCarryOpenDecisionNote,
  linkedTopicsOf,
  openDecisionOf,
  sentFromPersonsPhone,
  topicShowsNothingOpen,
  withOpenDecisionNote,
} from "./openDecisionNote.ts";
import {
  childContinuationContext,
  childContinuationPointer,
  childResultRevision,
  deliveredChildResults,
  fitChildContinuations,
  pendingChildResults,
  needsPortableChildContext,
} from "./ChildContinuationContext.ts";
import * as Path from "effect/Path";
import { makeEnvironmentSkipNotice } from "../project/ProjectEnvironmentNotice.ts";
import * as ServerConfig from "../config.ts";
import { makeRepositorySyncRuntime } from "../project/ProjectRepositorySync.ts";
import { makeEnvironmentRuntime } from "../project/ProjectEnvironmentRuntime.ts";
import { linkProjectSkillsBeforeSession } from "../project/worktreeProjectSkills.ts";
import * as ProjectContextDelivery from "../project/ProjectContextDelivery.ts";
import * as AgentSessionScanner from "../project/AgentSessionScanner.ts";
import { withProjectContext } from "../project/ProjectContextRuntime.ts";
import { modelSelectionsEqual } from "@specweave-studio/shared/model";
import { projectComposerContextForProvider } from "@specweave-studio/shared/composerContextReferences";
import {
  CommandId,
  latestProviderTurnForAttempt,
  ORCHESTRATION_V2_NATIVE_HISTORY_INVALID_FAILURE_CODE,
  ORCHESTRATION_V2_PROVIDER_OPEN_FAILED_FAILURE_CODE,
  ORCHESTRATION_V2_WORKSPACE_BRANCH_MISSING_FAILURE_CODE,
  ORCHESTRATION_V2_WORKSPACE_MISSING_FAILURE_CODE,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ExecutionNode,
  type OrchestrationV2ProviderThread,
  type OrchestrationV2Run,
  type OrchestrationV2RunAttempt,
  type OrchestrationV2ThreadShell,
  type ProviderTurnId,
  ProjectEnvironmentError,
  ProjectWorkspaceError,
  RunId,
  ThreadId,
} from "@specweave-studio/contracts";
import * as Clock from "effect/Clock";
import { manualCreditRunAllowed } from "./manualCreditRuntime.ts";
import * as Context from "effect/Context";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as GitWorkflowService from "../git/GitWorkflowService.ts";
import { projectBoardLeaseKey, withWorkspaceLease } from "../workspace/workspaceLease.ts";
import * as ProjectService from "../project/ProjectService.ts";
import { ProviderWorkspaceMissingError } from "../provider/Errors.ts";
import * as ProviderAuthService from "../provider/ProviderAuthService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as EventSink from "./EventSink.ts";
import * as ContextHandoffService from "./ContextHandoffService.ts";
import {
  DEFAULT_HANDOFF_TOKEN_CAP,
  handoffTokenCapConfig,
  continuationHeadroom,
  handoffBudget,
  attachmentTokenAllowance,
  contextUsageForHandoff,
  historicalMessage,
  latestNativeContextUsage,
  nativeSessionTooFullForHandoff,
} from "./ContextHandoffBudget.ts";
import { executedHistory, historyRange } from "./handoffRunHistory.ts";
import { goalBrief, receiptBrief } from "./handoffBrief.ts";
import { coordinatorIdleRestart } from "./coordinatorIdleRestart.ts";
import { deliverContextHandoffs, isPromptlessContinuation } from "./ContextHandoffDelivery.ts";
import {
  locateNativeSessionPointers,
  renderNativeSessionPointers,
} from "./NativeSessionPointers.ts";
import {
  ProviderAdapterTurnStartError,
  providerSetupFailure,
  providerSetupFailureDetail,
  type ProviderAdapterV2Error,
  type ProviderAdapterV2HistoricalContext,
  type ProviderAdapterV2SessionRuntime,
} from "./ProviderAdapter.ts";
import { providerAccountRefusal } from "../provider/providerAccountRefusal.ts";
import * as IdAllocator from "./IdAllocator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderSessionManager from "./ProviderSessionManager.ts";
import {
  innermostCauseMessage,
  isPreviousTurnActiveFailure,
  makeProviderFailure,
  simulatedUsageLimitFailure,
} from "./ProviderFailure.ts";
import { makeSettleRunBeforeStart as makeSettleRunBeforeStartWith } from "./settleRunBeforeStart.ts";
import { readSpecweaveCheckpointPreface } from "./SpecweaveCheckpoint.ts";
import {
  answeredCardByPerson,
  type KnownProviderCommands,
  messageSentByPerson,
  withMessageSenderNote,
} from "./messageSenderNote.ts";
import { withSpokenTurnNote } from "./spokenTurnNote.ts";
import { parseRoutedMessage } from "@specweave-studio/shared/routedMessage";
import {
  coordinatorTurnNote,
  matchingDelegation,
  verifiedTopicHint,
} from "../project/coordinatorRouting.ts";
import { ownerCheckWords, workerFollowUpText } from "../project/workerFollowUp.ts";
import { coordinatorGuideNote, guideNote, prepareGuide } from "./jarvisHandoff.ts";
import { questionAnswerRequestId, withAskedQuestions } from "./questionAnswerText.ts";
import * as RunExecutionService from "./RunExecutionService.ts";
import { missedBeforeRun } from "./startOnlyDispatch.ts";
import * as RuntimePolicy from "./RuntimePolicy.ts";
import * as ThreadWorkspaceRestore from "./ThreadWorkspaceRestore.ts";
import { withWorktreeFolderLease } from "../git/worktreeOwnership.ts";
import {
  isRestartNoteContinuation,
  pendingRestartCancelledBackgroundWork,
  restartCancelledBackgroundWorkNote,
} from "./RestartBackgroundNote.ts";

export class ProviderTurnStartError extends Schema.TaggedError<ProviderTurnStartError>()(
  "ProviderTurnStartError",
  {
    runId: RunId,
    cause: Schema.optional(Schema.Defect()),
  },
) {}

const isProviderTurnStartError = Schema.is(ProviderTurnStartError);

/**
 * A failed start's message: the setup detail, else the innermost reason in the
 * cause chain that names no internal ids (a deliberate plain string counts).
 * Undefined lets makeProviderFailure pick its curated translation of the cause.
 */
function startFailureMessage(error: Error): string | undefined {
  return providerSetupFailureDetail(error) ?? innermostCauseMessage(error);
}

const isFolderBindingRefusal = Schema.is(
  Schema.Union([ProjectEnvironmentError, ProjectWorkspaceError]),
);
const isWorkspaceMissingError = Schema.is(ProviderWorkspaceMissingError);
/** The session manager's missing-folder refusal, directly or as a wrapped cause. */
function workspaceMissingCause(error: unknown): ProviderWorkspaceMissingError | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current != null; depth += 1) {
    if (isWorkspaceMissingError(current)) return current;
    current =
      typeof current === "object" ? (current as { readonly cause?: unknown }).cause : undefined;
  }
  return undefined;
}

/**
 * Says what was lost and what recovers it. The folder is never recreated from
 * another branch: that would hand the thread different files than it worked
 * on, so the user restores the branch or moves the work to a new thread.
 */
export function missingWorktreeBranchMessage(input: {
  readonly worktreePath: string;
  readonly branch: string;
}): string {
  return (
    `This thread's folder ${input.worktreePath} was deleted outside Persi, ` +
    `and its branch ${input.branch} no longer exists, so Persi can't restore it. ` +
    "Sending again or switching models will fail the same way. " +
    `To continue here, recreate the branch at the commit it was on (git branch ${input.branch} <commit>) ` +
    "and send again. Otherwise continue the work in a new thread."
  );
}

export interface ProviderTurnStartServiceV2Shape {
  /**
   * Starts the run's provider turn. When `willRetry` is true, a session open
   * failure is returned so the caller can retry. Otherwise the run is settled
   * as failed.
   */
  readonly start: (input: {
    readonly threadId: ThreadId;
    readonly runId: RunId;
    readonly willRetry?: boolean;
  }) => Effect.Effect<void, ProviderTurnStartError>;
  /**
   * Fails a run whose start timed out before its provider session opened,
   * with `provider_open_failed`; the fallback decides from that whether to
   * retry or move. True when the run was settled; false for a run no longer
   * starting or whose state is gone, which the caller ends.
   */
  readonly settleTimedOutStart?: (input: {
    readonly threadId: ThreadId;
    readonly runId: RunId;
    readonly message: string;
  }) => Effect.Effect<boolean>;
}

export class ProviderTurnStartServiceV2 extends Context.Service<
  ProviderTurnStartServiceV2,
  ProviderTurnStartServiceV2Shape
>()("specweave-studio/orchestration-v2/ProviderTurnStartService/ProviderTurnStartServiceV2") {}

/**
 * Whether a live run other than this attempt owns `providerTurnId`, the turn
 * a provider reported still active. A turn this thread does not know may be
 * another thread's on a shared session, so it counts as owned: nothing is
 * stopped on a guess.
 */
export function providerTurnOwnedByLiveRun(input: {
  readonly providerTurnId: ProviderTurnId;
  readonly runId: RunId;
  readonly attemptId: OrchestrationV2RunAttempt["id"];
  readonly runs: ReadonlyArray<Pick<OrchestrationV2Run, "id" | "status" | "activeAttemptId">>;
  readonly attempts: ReadonlyArray<
    Pick<OrchestrationV2RunAttempt, "id" | "runId" | "providerTurnId">
  >;
  readonly providerTurns: ReadonlyArray<{
    readonly id: ProviderTurnId;
    readonly runAttemptId: OrchestrationV2RunAttempt["id"] | null;
  }>;
}): boolean | "unknown" {
  const attemptId =
    input.providerTurns.find((turn) => turn.id === input.providerTurnId)?.runAttemptId ??
    input.attempts.find((attempt) => attempt.providerTurnId === input.providerTurnId)?.id;
  const attempt = input.attempts.find((candidate) => candidate.id === attemptId);
  if (attempt === undefined) return "unknown";
  if (attempt.id === input.attemptId) return false;
  const owner = input.runs.find((run) => run.id === attempt.runId);
  if (owner === undefined) return "unknown";
  return (
    owner.id !== input.runId &&
    owner.activeAttemptId === attempt.id &&
    (owner.status === "starting" || owner.status === "running" || owner.status === "waiting")
  );
}

/**
 * Whether the provider thread's current native session already took a turn,
 * so a resume needs that session to still exist. Attempts without a native
 * id predate the record and count as unknown (false).
 */
export function nativeSessionHasAcceptedTurn(
  projection: {
    readonly attempts: ReadonlyArray<
      Pick<OrchestrationV2RunAttempt, "id" | "providerThreadId" | "nativeThreadId">
    >;
    readonly providerTurns: ReadonlyArray<{
      readonly runAttemptId: OrchestrationV2RunAttempt["id"] | null;
    }>;
  },
  providerThread: Pick<OrchestrationV2ProviderThread, "id" | "nativeThreadRef">,
): boolean {
  const nativeId = providerThread.nativeThreadRef?.nativeId;
  if (nativeId === undefined || nativeId === null) return false;
  const acceptedAttemptIds = new Set(projection.providerTurns.map((turn) => turn.runAttemptId));
  return projection.attempts.some(
    (attempt) =>
      attempt.providerThreadId === providerThread.id &&
      attempt.nativeThreadId === nativeId &&
      acceptedAttemptIds.has(attempt.id),
  );
}

/**
 * Wraps a session so a turn the provider accepted is recorded as narrow or
 * not (1687 AC-06). Built outside the layer's run scope and given only ids,
 * so the run worker that keeps this session never holds the startup thread
 * history alive.
 */
const markNarrowTurns = (
  session: ProviderAdapterV2SessionRuntime,
  threadId: string,
  runId: string,
  noShell: boolean,
): ProviderAdapterV2SessionRuntime => {
  const noteStarted = <A, E, R>(
    turnInput: Parameters<ProviderAdapterV2SessionRuntime["startTurn"]>[0],
    started: Effect.Effect<A, E, R>,
  ) =>
    started.pipe(
      Effect.tap(() =>
        Effect.sync(() =>
          noteTurnPolicy(
            threadId,
            runId,
            noShell && !isProviderContinuationMessage(turnInput.message),
          ),
        ),
      ),
    );
  const compactThread = session.compactThread;
  return {
    ...session,
    startTurn: (turnInput) => noteStarted(turnInput, session.startTurn(turnInput)),
    ...(compactThread === undefined
      ? {}
      : { compactThread: (turnInput) => noteStarted(turnInput, compactThread(turnInput)) }),
  };
};

export const layer: Layer.Layer<
  ProviderTurnStartServiceV2,
  never,
  | EventSink.EventSinkV2
  | ContextHandoffService.ContextHandoffServiceV2
  | IdAllocator.IdAllocatorV2
  | ServerConfig.ServerConfig
  | FileSystem.FileSystem
  | Path.Path
  | GitWorkflowService.GitWorkflowService
  | ProjectService.ProjectService
  | ProviderAuthService.ProviderAuthService
  | ProjectionStore.ProjectionStoreV2
  | ProviderSessionManager.ProviderSessionManagerV2
  | RunExecutionService.RunExecutionServiceV2
  | RuntimePolicy.RuntimePolicyV2
> = Layer.effect(
  ProviderTurnStartServiceV2,
  Effect.gen(function* () {
    const eventSink = yield* EventSink.EventSinkV2;
    const contextHandoffService = yield* ContextHandoffService.ContextHandoffServiceV2;
    const idAllocator = yield* IdAllocator.IdAllocatorV2;
    const environmentRuntime = yield* makeEnvironmentRuntime;
    const environmentSkipNotice = yield* makeEnvironmentSkipNotice;
    const repositorySyncRuntime = yield* makeRepositorySyncRuntime;
    const fileSystem = yield* FileSystem.FileSystem;
    const projects = yield* ProjectService.ProjectService;
    const worktreeRestoreContext = yield* Effect.context<
      FileSystem.FileSystem | Path.Path | GitWorkflowService.GitWorkflowService
    >();
    const providerAuth = yield* ProviderAuthService.ProviderAuthService;
    const projectionStore = yield* ProjectionStore.ProjectionStoreV2;
    const providerSessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
    const runExecution = yield* RunExecutionService.RunExecutionServiceV2;
    const runtimePolicy = yield* RuntimePolicy.RuntimePolicyV2;
    // Capture the optional dependency while its provided layer is in scope.
    // Returned start effects run in the caller's context after construction.
    const projectContextService = yield* Effect.serviceOption(
      ProjectContextDelivery.ProjectContextDelivery,
    );
    // Finds this machine's native transcripts for handoff pointers; optional.
    const agentSessions = yield* Effect.serviceOption(AgentSessionScanner.AgentSessionScanner);
    const handoffMode = yield* Effect.serviceOption(HandoffMode.HandoffMode);
    // The commands and skills each instance lists, so an agent's command keeps working.
    const providerRegistry = yield* Effect.serviceOption(ProviderRegistry.ProviderRegistry);
    const knownProviderCommands = (instanceId: OrchestrationV2Run["providerInstanceId"]) =>
      Option.isNone(providerRegistry)
        ? Effect.succeed<KnownProviderCommands | undefined>(undefined)
        : providerRegistry.value.getProviders.pipe(
            Effect.map((providers): KnownProviderCommands | undefined => {
              const provider = providers.find((entry) => entry.instanceId === instanceId);
              return provider === undefined
                ? undefined
                : {
                    driver: provider.driver,
                    slash: new Set(provider.slashCommands.map((command) => command.name)),
                    skills: new Set(
                      provider.skills.filter((skill) => skill.enabled).map((skill) => skill.name),
                    ),
                  };
            }),
            Effect.orElseSucceed(() => undefined),
          );

    // These callbacks outlive startup while a run drains background work. Build
    // them outside start's scope so they cannot retain its full thread history.
    const makeRunControls = (input: {
      readonly threadId: ThreadId;
      readonly runId: RunId;
      readonly attemptId: OrchestrationV2RunAttempt["id"];
      readonly providerThreadId: OrchestrationV2ProviderThread["id"];
      readonly runOrdinal: number;
      readonly inheritedBackgroundTurnItems: ReturnType<
        typeof RunExecutionService.selectInheritedBackgroundTurnItems
      >;
    }) => {
      // Guards and background routing need live execution state, not a fresh
      // allocation of every completed message and tool output in the thread.
      // `false` means the run moved on or is gone. A failed read is an error,
      // so the caller fails the start or the run instead of skipping it.
      // The attempt checks need one run row. The recovery projection reads every
      // live table of the thread, so only background routing and turn
      // ownership pay for it.
      const readRun = projectionStore
        .getThreadRecords(input.threadId, ["runs"], { runIds: [input.runId] })
        .pipe(
          Effect.map((records) => records.runs.find((candidate) => candidate.id === input.runId)),
        );
      const isCurrentAttemptInStatus = (expectedStatus: OrchestrationV2Run["status"]) =>
        readRun.pipe(
          Effect.map(
            (run) => run?.activeAttemptId === input.attemptId && run.status === expectedStatus,
          ),
        );
      return {
        isCurrentAttemptInStatus,
        loadInheritedBackgroundTurnItems: () =>
          projectionStore.getRuntimeRecoveryProjection(input.threadId).pipe(
            Effect.map((current) =>
              RunExecutionService.selectInheritedBackgroundTurnItems({
                threadId: input.threadId,
                currentProviderThreadId: input.providerThreadId,
                currentRunOrdinal: input.runOrdinal,
                runs: current.runs,
                turnItems: current.turnItems,
                subagents: current.subagents,
                nodes: current.nodes,
              }),
            ),
            Effect.catchCause(() => Effect.succeed(input.inheritedBackgroundTurnItems)),
          ),
        shouldStartProviderTurn: () => isCurrentAttemptInStatus("running"),
        previousTurnOwnedByLiveRun: (providerTurnId: ProviderTurnId | null) =>
          providerTurnId === null
            ? Effect.succeed("unknown" as const)
            : projectionStore.getRuntimeRecoveryProjection(input.threadId).pipe(
                Effect.map((current) =>
                  providerTurnOwnedByLiveRun({
                    providerTurnId,
                    runId: input.runId,
                    attemptId: input.attemptId,
                    runs: current.runs,
                    attempts: current.attempts,
                    providerTurns: current.providerTurns,
                  }),
                ),
                // Unreadable ownership is never a reason to stop a turn.
                Effect.catchCause(() => Effect.succeed("unknown" as const)),
              ),
        shouldFinalizeRun: () =>
          readRun.pipe(
            Effect.map(
              (run) =>
                run?.activeAttemptId === input.attemptId &&
                (run.status === "starting" || run.status === "running"),
            ),
          ),
        hasUnpairedRunInterruptRequest: () =>
          projectionStore
            .hasUnpairedRunInterruptRequest(
              input.threadId,
              idAllocator.derive.runSignalTurnItem({
                runId: input.runId,
                signal: "interrupt-request",
              }),
              idAllocator.derive.runSignalTurnItem({
                runId: input.runId,
                signal: "interrupt-result",
              }),
            )
            .pipe(Effect.catchCause(() => Effect.succeed(false))),
        runInterruptRequest: () =>
          projectionStore
            .getThreadRecords(input.threadId, ["turnItems"], {
              turnItemRunIds: [input.runId],
              turnItemTypes: ["run_interrupt_request"],
            })
            .pipe(
              Effect.map((records) =>
                RunExecutionService.latestRunInterruptRequest(records.turnItems, input.runId),
              ),
              // An unreadable cause only loses the label, never the interrupt.
              Effect.catchCause(() => Effect.succeed(null)),
            ),
      };
    };

    const makeDeliverySession = (
      session: ProviderAdapterV2SessionRuntime,
      startWithHandoffs: (
        input: Parameters<ProviderAdapterV2SessionRuntime["startTurn"]>[0],
        compact?: boolean,
      ) => ReturnType<ProviderAdapterV2SessionRuntime["startTurn"]>,
    ) => {
      let deliver: typeof startWithHandoffs | undefined = startWithHandoffs;
      const start = (
        input: Parameters<ProviderAdapterV2SessionRuntime["startTurn"]>[0],
        compact = false,
      ) =>
        Effect.suspend(() => {
          if (deliver !== undefined) return deliver(input, compact);
          return compact && session.compactThread !== undefined
            ? session.compactThread(input)
            : session.startTurn(input);
        }).pipe(
          // Only startup needs the handoff history. The event worker keeps this
          // session alive afterward, including when background work remains.
          // A start the provider refused before its prompt rolled the handoff
          // back, so the retry after the busy turn delivers it again.
          Effect.onExit((exit) =>
            Effect.sync(() => {
              if (Exit.isFailure(exit) && isPreviousTurnActiveFailure(Cause.squash(exit.cause)))
                return;
              deliver = undefined;
            }),
          ),
        );
      return {
        ...session,
        startTurn: (input: Parameters<typeof session.startTurn>[0]) => start(input),
        ...(session.compactThread === undefined
          ? {}
          : {
              compactThread: (input: Parameters<typeof session.startTurn>[0]) => start(input, true),
            }),
      };
    };

    const makeSettleRunBeforeStart = makeSettleRunBeforeStartWith({ eventSink, idAllocator });

    const start = Effect.fn("orchestrationV2.providerTurnStart.start")(function* (input: {
      readonly threadId: ThreadId;
      readonly runId: RunId;
      readonly willRetry?: boolean;
    }) {
      const { runId } = input;
      const projection = yield* projectionStore.getTurnStartContext(input.threadId, runId);
      const run = projection.runs.find((candidate) => candidate.id === runId);
      if (run === undefined) {
        return yield* new ProviderTurnStartError({ runId, cause: `Run ${runId} was not found.` });
      }
      if (run.status !== "starting") {
        // The effect is idempotent once the run has advanced or terminalized.
        return;
      }
      const rootNode = projection.nodes.find((candidate) => candidate.id === run.rootNodeId);
      const attempt = projection.attempts.find((candidate) => candidate.id === run.activeAttemptId);
      const providerThread = projection.providerThreads.find(
        (candidate) => candidate.id === run.providerThreadId,
      );
      const message = projection.messages.find((candidate) => candidate.id === run.userMessageId);
      const checkpointScope = projection.checkpointScopes.find(
        (candidate) => candidate.id === rootNode?.checkpointScopeId,
      );
      const history = executedHistory(projection.runs, run.id);
      const handoffs = projection.contextHandoffs.filter(
        (handoff) =>
          handoff.status === "ready" &&
          (handoff.targetRunId === run.id ||
            (handoff.toProviderThreadId === run.providerThreadId &&
              projection.runs.some(
                (source) =>
                  source.id === handoff.targetRunId &&
                  (source.status === "failed" ||
                    source.status === "interrupted" ||
                    (source.status === "completed" &&
                      handoff.delivery === undefined &&
                      projection.messages.some(
                        (message) =>
                          message.id === source.userMessageId &&
                          message.attachments.length === 0 &&
                          message.text.trim().toLowerCase() === "/compact",
                      ))),
              ))),
      );
      const nativeForkTransfer = projection.contextTransfers.find(
        (transfer) =>
          transfer.type === "fork" &&
          transfer.targetThreadId === input.threadId &&
          transfer.targetRunId === run.id &&
          transfer.status === "pending" &&
          transfer.resolution === null,
      );
      if (
        rootNode === undefined ||
        attempt === undefined ||
        providerThread === undefined ||
        providerThread.providerSessionId === null ||
        message === undefined ||
        checkpointScope === undefined
      ) {
        return yield* new ProviderTurnStartError({
          runId,
          cause: `Run ${runId} is missing its execution projection state.`,
        });
      }
      const settleRunBeforeStart = makeSettleRunBeforeStart({
        projection,
        run,
        rootNode,
        attempt,
      });
      const simulatedLimit = simulatedUsageLimitFailure(run.providerInstanceId);
      if (simulatedLimit !== null) {
        const now = yield* DateTime.now;
        yield* settleRunBeforeStart({
          signal: "simulated-usage-limit",
          status: "failed",
          now,
          startedAt: now,
          providerInstanceId: run.providerInstanceId,
          itemProviderThreadId: providerThread.id,
          item: { type: "error", title: "Usage limit reached", failure: simulatedLimit },
          providerThreadUpdate: {
            ...providerThread,
            status: providerThread.nativeThreadRef === null ? "not_loaded" : "idle",
            updatedAt: now,
          },
        });
        return;
      }
      if (message.attachments.length === 0 && message.text.trimStart().startsWith("/")) {
        // Copied messages are visible before this machine has a session to compact.
        const unstartedCopy =
          projection.thread.continuationOrigin === "personal_continuation" &&
          providerThread.nativeThreadRef === null;
        const isEmptyCompaction =
          message.text.trim().toLowerCase() === "/compact" &&
          (unstartedCopy || !projection.hasConversation);
        // Preparing a run may already point the thread at a newly selected
        // provider. Account commands still belong to its last native session.
        const nativeThreads = new Map(
          projection.providerThreads
            .filter(
              (candidate) => candidate.ownerNodeId === null && candidate.nativeThreadRef !== null,
            )
            .map((candidate) => [candidate.id, candidate]),
        );
        const previousNativeRun = history.findLast(
          (candidate) =>
            candidate.providerThreadId !== null && nativeThreads.has(candidate.providerThreadId),
        );
        const nativeThread = nativeThreads.get(
          previousNativeRun?.providerThreadId ??
            projection.thread.activeProviderThreadId ??
            providerThread.id,
        );
        const authInstanceId = nativeThread?.providerInstanceId ?? run.providerInstanceId;
        // An ask_user answer reads as the person's message even when an agent answered.
        const sentByPerson =
          messageSentByPerson(message) && (yield* answeredCardByPerson(projectionStore, message));
        const authResult = isEmptyCompaction
          ? null
          : yield* Effect.result(
              providerAuth.tryHandlePromptCommand({
                instanceId: authInstanceId,
                text: projectComposerContextForProvider({
                  text: message.text,
                  records: message.context?.records ?? [],
                }),
                hasAttachments: false,
                sentByPerson,
              }),
            );
        if (isEmptyCompaction || authResult?._tag === "Failure" || authResult?.success) {
          const now = yield* DateTime.now;
          const failure = isEmptyCompaction
            ? makeProviderFailure({
                class: "validation_error",
                message: unstartedCopy
                  ? "Send a message on this machine before compacting the copied conversation."
                  : "Start a conversation before compacting this thread.",
              })
            : authResult?._tag === "Failure"
              ? makeProviderFailure({
                  class: "permission_error",
                  message: authResult.failure.detail,
                })
              : undefined;
          const status = failure === undefined ? "completed" : "failed";
          yield* settleRunBeforeStart({
            signal: isEmptyCompaction ? "empty-compaction" : "provider-sign-out",
            status,
            now,
            startedAt: now,
            providerInstanceId: authInstanceId,
            itemProviderThreadId: nativeThread?.id ?? providerThread.id,
            item:
              failure !== undefined
                ? {
                    type: "error",
                    title: isEmptyCompaction
                      ? unstartedCopy
                        ? "No session to compact here"
                        : "Cannot compact an empty thread"
                      : "Provider sign-out failed",
                    failure,
                  }
                : {
                    type: "command_execution",
                    title: "Provider signed out",
                    input: message.text.trim(),
                    output: "Provider signed out",
                    exitCode: 0,
                  },
            providerThreadUpdate: {
              ...providerThread,
              status: providerThread.nativeThreadRef === null ? "not_loaded" : "idle",
              updatedAt: now,
            },
          });
          return;
        }
      }
      const { worktreePath, branch } = projection.thread;
      // A failed recreate may be transient (a git lock, a concurrent
      // worktree add), so a folder still missing after one keeps its retries.
      let recreateAttempted = false;
      if (worktreePath !== null && branch !== null) {
        const checkAndRestore = Effect.gen(function* () {
          const exists = yield* fileSystem
            .exists(worktreePath)
            .pipe(Effect.orElseSucceed(() => true));
          if (exists) return undefined;
          const project = yield* projects.getById(projection.thread.projectId).pipe(
            Effect.map(Option.getOrUndefined),
            Effect.orElseSucceed(() => undefined),
          );
          // A worktree of a project with no folder has no repository to come back from.
          if (project === undefined || project.workspaceRoot === null) return undefined;
          const workspaceRoot = project.workspaceRoot;
          recreateAttempted = true;
          yield* Effect.logWarning("provider turn start recreating missing worktree", {
            threadId: projection.thread.id,
            worktreePath,
            branch,
          });
          return yield* ThreadWorkspaceRestore.restoreMissingWorktree({
            threadId: projection.thread.id,
            worktreePath,
            branch,
            workspaceRoot,
          }).pipe(Effect.provide(worktreeRestoreContext));
        });
        // The cleanup sweep removes a folder under the lease on its resolved and
        // real path, so the check and restore wait for a removal in progress
        // instead of starting in a folder about to vanish. The run itself holds no lease.
        const restored = yield* withWorktreeFolderLease(worktreePath, checkAndRestore).pipe(
          Effect.provide(worktreeRestoreContext),
        );
        if (restored !== undefined) {
          // Git has neither the local branch nor a single remote branch of
          // that name in any repository that could own the folder, so every
          // retry and every other provider fails the same way before it
          // opens. Settle now with what happened and how to recover instead
          // of retrying a start that cannot succeed. Only for a folder laid
          // out as one of those repositories' own (<worktrees>/<repo>/<branch>):
          // a folder elsewhere may belong to a repository not found here.
          if (restored._tag === "BranchMissing" && restored.ownedFolder) {
            const now = yield* DateTime.now;
            yield* settleRunBeforeStart({
              signal: "workspace-branch-missing",
              status: "failed",
              now,
              providerInstanceId: run.providerInstanceId,
              itemProviderThreadId: providerThread.id,
              item: {
                type: "error",
                title: "Thread folder was deleted",
                failure: makeProviderFailure({
                  class: "validation_error",
                  code: ORCHESTRATION_V2_WORKSPACE_BRANCH_MISSING_FAILURE_CODE,
                  retryable: false,
                  message: missingWorktreeBranchMessage({ worktreePath, branch }),
                }),
              },
              providerThreadUpdate: {
                ...providerThread,
                status: providerThread.nativeThreadRef === null ? "not_loaded" : "idle",
                updatedAt: now,
              },
            });
            return;
          }
        }
      }
      const selectInheritedBackgroundItems = (
        current: ProjectionStore.ProjectionRuntimeRecoveryState,
      ): ReturnType<typeof RunExecutionService.selectInheritedBackgroundTurnItems> =>
        RunExecutionService.selectInheritedBackgroundTurnItems({
          threadId: current.thread.id,
          currentProviderThreadId: providerThread.id,
          currentRunOrdinal: run.ordinal,
          runs: current.runs,
          turnItems: current.turnItems,
          subagents: current.subagents,
          nodes: current.nodes,
        });
      const inheritedBackgroundTurnItems = yield* projectionStore
        .getRuntimeRecoveryProjection(projection.thread.id)
        .pipe(Effect.map(selectInheritedBackgroundItems));
      const providerSessionId = providerThread.providerSessionId;
      const runControls = makeRunControls({
        threadId: projection.thread.id,
        runId: run.id,
        attemptId: attempt.id,
        providerThreadId: providerThread.id,
        runOrdinal: run.ordinal,
        inheritedBackgroundTurnItems,
      });
      const { isCurrentAttemptInStatus } = runControls;

      const resolvedRuntimePolicy = yield* runtimePolicy.resolve({
        thread: projection.thread,
        modelSelection: run.modelSelection,
      });
      // All-projects reach trusts only a turn the provider started without a
      // shell (1687 AC-06). Until the start succeeds the run counts as not
      // narrow: a process from the previous turn can still be alive and call.
      noteTurnPolicy(projection.thread.id, run.id, false);
      // Synchronize with any in-flight board move on this project or checkout
      // before opening the provider session or reading SpecWeave state. Because
      // this run is already persisted as `starting` in SQLite, any board move
      // acquiring the lease afterwards will observe the active run and reject.
      const turnCwd = resolvedRuntimePolicy.cwd?.trim();
      yield* withWorkspaceLease(
        projectBoardLeaseKey(projection.thread.projectId),
        turnCwd
          ? withWorktreeFolderLease(turnCwd, Effect.void).pipe(
              Effect.provide(worktreeRestoreContext),
            )
          : Effect.void,
      );
      // Before the session opens: a provider reads its skills when it starts.
      yield* linkProjectSkillsBeforeSession(projects.getById, projection.thread.projectId, turnCwd);
      const existingSessionProjection = projection.providerSessions.find(
        (candidate) => candidate.id === providerSessionId,
      );
      // A native thread another instance last ran (a switch that resumes
      // instead of handing off): that instance's home holds the transcript.
      const nativeThreadSourceInstanceId =
        providerThread.nativeThreadRef === null
          ? undefined
          : projection.providerThreads
              .filter(
                (candidate) =>
                  candidate.id !== providerThread.id &&
                  candidate.appThreadId === projection.thread.id &&
                  candidate.ownerNodeId === null &&
                  candidate.providerInstanceId !== run.providerInstanceId &&
                  candidate.nativeThreadRef?.nativeId === providerThread.nativeThreadRef?.nativeId,
              )
              .toSorted(
                (left, right) =>
                  DateTime.toEpochMillis(right.updatedAt) - DateTime.toEpochMillis(left.updatedAt),
              )[0]?.providerInstanceId;
      const manualCodexCreditIntent = run.manualCodexCreditIntent;
      // The latest run on this native session failed because the model
      // rejected the session's restored history (a missing Gemini thought
      // signature). Loading that session again fails identically, so this
      // turn opens fresh and resumes through the handoff fallback below.
      const nativeHistoryInvalid =
        providerThread.nativeThreadRef === null
          ? false
          : yield* projectionStore.getTurnStartHistory(projection.thread.id).pipe(
              Effect.map((items) => {
                const latestPriorRun = history.findLast(
                  (candidate) => candidate.providerThreadId === providerThread.id,
                );
                if (latestPriorRun === undefined || latestPriorRun.status !== "failed") {
                  return false;
                }
                return items.some(
                  (item) =>
                    item.type === "error" &&
                    item.runId === latestPriorRun.id &&
                    item.failure.code === ORCHESTRATION_V2_NATIVE_HISTORY_INVALID_FAILURE_CODE,
                );
              }),
              Effect.orElseSucceed(() => false),
            );
      const sessionResult = yield* Effect.result(
        Effect.gen(function* () {
          if (
            manualCodexCreditIntent !== undefined &&
            !manualCreditRunAllowed({
              run,
              attempt,
              message,
              providerThread,
              phase: "open",
              now: yield* Clock.currentTimeMillis,
            })
          ) {
            return yield* new ProviderTurnStartError({
              runId,
              cause:
                "Existing credits require a current explicit human submission on its first attempt.",
            });
          }
          return yield* providerSessions.open({
            threadId: projection.thread.id,
            providerSessionId,
            modelSelection: run.modelSelection,
            runtimePolicy: resolvedRuntimePolicy,
            ...(manualCodexCreditIntent === undefined ? {} : { manualCodexCreditIntent }),
            ...(existingSessionProjection === undefined
              ? {}
              : { resumeFromSession: existingSessionProjection }),
            ...(providerThread.nativeThreadRef?.nativeId == null || nativeHistoryInvalid
              ? {}
              : { initialNativeThreadId: providerThread.nativeThreadRef.nativeId }),
            ...(nativeThreadSourceInstanceId === undefined
              ? {}
              : { nativeThreadFromInstanceId: nativeThreadSourceInstanceId }),
            ...(providerThread.nativeMetadata?.itemIdentityVersion === undefined
              ? {}
              : {
                  initialProviderItemIdentityVersion:
                    providerThread.nativeMetadata.itemIdentityVersion,
                }),
          });
        }),
      );
      // The last start attempt fails the run with the provider's own reason
      // instead of leaving it `starting` after the effect gives up. A run that
      // already left `starting` is not overwritten, and a failed write returns
      // its error to the effect worker.
      const settleStartFailure = (failed: {
        readonly refusal?: ReturnType<typeof providerAccountRefusal>;
        readonly signal: string;
        readonly title: string;
        readonly error: Error;
        /** Set when a cause with its own setup code does not decide one. */
        readonly code?: string;
      }) =>
        Effect.gen(function* () {
          yield* settleRunBeforeStart({
            signal: failed.signal,
            status: "failed",
            now: yield* DateTime.now,
            providerInstanceId: run.providerInstanceId,
            itemProviderThreadId: providerThread.id,
            item: {
              type: "error",
              title: failed.title,
              failure: makeProviderFailure({
                cause: failed.error,
                refusal: failed.refusal,
                message: startFailureMessage(failed.error),
                class: "provider_error",
                ...(failed.code === undefined ? {} : { code: failed.code }),
              }),
            },
          });
        });
      const workspaceMissing =
        sessionResult._tag === "Failure" ? workspaceMissingCause(sessionResult.failure) : undefined;
      if (
        sessionResult._tag === "Failure" &&
        workspaceMissing !== undefined &&
        recreateAttempted &&
        input.willRetry === true
      )
        return yield* sessionResult.failure;
      if (workspaceMissing !== undefined) {
        // The folder the provider runs in is gone and nothing here recreates
        // it (a scratch thread has no branch to rebuild from), or every
        // recreate attempt failed. Every other provider fails the same way
        // before it opens, so settle with a code that skips the provider retry
        // and holds the queue, instead of resending "Continue".
        const now = yield* DateTime.now;
        yield* settleRunBeforeStart({
          signal: "workspace-missing",
          status: "failed",
          now,
          providerInstanceId: run.providerInstanceId,
          itemProviderThreadId: providerThread.id,
          item: {
            type: "error",
            title: "Thread folder is missing",
            failure: makeProviderFailure({
              class: "validation_error",
              code: ORCHESTRATION_V2_WORKSPACE_MISSING_FAILURE_CODE,
              retryable: false,
              message: workspaceMissing.message,
            }),
          },
          providerThreadUpdate: {
            ...providerThread,
            status: providerThread.nativeThreadRef === null ? "not_loaded" : "idle",
            updatedAt: now,
          },
        });
        return;
      }
      if (sessionResult._tag === "Failure") {
        // Admission already refreshed once. A real quota denial, or a provider
        // that cannot run here until its setup is fixed, cannot be repaired by
        // immediately reopening the same native session five times; settling
        // now also lets the limit fallback move the thread elsewhere.
        const setupFailure = providerSetupFailure(sessionResult.failure);
        const refusal = setupFailure?.refusal ?? providerAccountRefusal(sessionResult.failure);
        const transient =
          setupFailure?.usageLimit === undefined &&
          setupFailure?.unavailable === undefined &&
          refusal === undefined;
        if (input.willRetry === true && transient) return yield* sessionResult.failure;
        // Every retry failed to open the session for some other reason: a
        // stable code lets the fallback see it. A setup failure keeps its own.
        yield* settleStartFailure({
          signal: "provider-session-open-failure",
          title: "Provider session failed to open",
          error: sessionResult.failure,
          refusal,
          ...(transient ? { code: ORCHESTRATION_V2_PROVIDER_OPEN_FAILED_FAILURE_CODE } : {}),
        });
        return;
      }
      // This wrapper is local to one canonical execution; it never enters session residency.
      const baseSession = sessionResult.success;
      let creditRequestConsumed = false;
      const creditStart: typeof baseSession.startTurn = (turnInput) =>
        Effect.gen(function* () {
          if (creditRequestConsumed)
            return yield* Effect.fail("This one-request credit permission was already consumed.");
          creditRequestConsumed = true;
          const current = yield* projectionStore.getTurnStartContext(input.threadId, runId);
          const currentRun = current.runs.find((candidate) => candidate.id === runId);
          const currentAttempt = current.attempts.find((candidate) => candidate.id === attempt.id);
          const currentMessage = current.messages.find((candidate) => candidate.id === message.id);
          const currentThread = current.providerThreads.find(
            (candidate) => candidate.id === providerThread.id,
          );
          if (
            !currentRun ||
            !currentAttempt ||
            !currentMessage ||
            !currentThread ||
            currentRun.manualCodexCreditIntent?.expectedQuotaPoolId !==
              manualCodexCreditIntent?.expectedQuotaPoolId ||
            currentRun.manualCodexCreditIntent?.observedAt !==
              manualCodexCreditIntent?.observedAt ||
            !manualCreditRunAllowed({
              run: currentRun,
              attempt: currentAttempt,
              message: currentMessage,
              providerThread: currentThread,
              phase: "turn",
              now: yield* Clock.currentTimeMillis,
            }) ||
            turnInput.runId !== runId ||
            turnInput.attemptId !== attempt.id ||
            turnInput.modelSelection.instanceId !== manualCodexCreditIntent?.instanceId ||
            turnInput.modelSelection.model !== manualCodexCreditIntent?.model ||
            turnInput.runtimePolicy.cwd !== resolvedRuntimePolicy.cwd
          ) {
            return yield* Effect.fail(
              "This credit submission changed or is no longer eligible. Submit again explicitly.",
            );
          }
          return yield* baseSession.startTurn({
            ...turnInput,
            manualCodexCreditIntent: manualCodexCreditIntent!,
          });
        }).pipe(
          Effect.mapError(
            (cause) =>
              new ProviderAdapterTurnStartError({
                driver: baseSession.driver,
                threadId: input.threadId,
                providerThreadId: providerThread.id,
                runId,
                cause,
              }),
          ),
        );
      const session =
        manualCodexCreditIntent === undefined
          ? baseSession
          : {
              ...baseSession,
              startTurn: creditStart,
              compactThread: () =>
                Effect.fail(
                  new ProviderAdapterTurnStartError({
                    driver: baseSession.driver,
                    threadId: input.threadId,
                    providerThreadId: providerThread.id,
                    runId,
                    cause: "Credit submissions cannot compact or continue goals.",
                  }),
                ),
            };
      // Only the provider's own thread load fails the run on the last attempt;
      // store, id and handoff failures around it keep their typed errors.
      const loadFromProvider = (
        load: Effect.Effect<OrchestrationV2ProviderThread, ProviderAdapterV2Error>,
      ) =>
        Effect.gen(function* () {
          const loaded = yield* Effect.result(load);
          if (loaded._tag === "Success") return loaded.success;
          // A rejected project folder binding needs a policy or workspace change.
          const refusedBinding =
            loaded.failure._tag === "ProviderAdapterTurnStartError" &&
            isFolderBindingRefusal(loaded.failure.cause);
          if (input.willRetry === true && !refusedBinding) return yield* loaded.failure;
          yield* settleStartFailure({
            signal: "provider-thread-load-failure",
            title: "Provider turn failed to start",
            error: loaded.failure,
          });
          return undefined;
        });
      let effectiveHandoffs = handoffs;
      const openedProviderThread = yield* Effect.gen(function* () {
        if (nativeForkTransfer !== undefined) {
          const sourceProjection = yield* projectionStore.getThreadRecords(
            nativeForkTransfer.sourceThreadId,
            ["runs", "providerThreads", "attempts", "providerTurns"],
          );
          const sourceRun = sourceProjection.runs.find(
            (candidate) => candidate.id === nativeForkTransfer.sourcePoint.runId,
          );
          const sourceProviderThread = sourceProjection.providerThreads.find(
            (candidate) => candidate.id === sourceRun?.providerThreadId,
          );
          const sourceAttempt = sourceProjection.attempts.find(
            (candidate) => candidate.id === sourceRun?.activeAttemptId,
          );
          const sourceProviderTurn =
            latestProviderTurnForAttempt(sourceProjection.providerTurns, sourceAttempt?.id) ??
            sourceProjection.providerTurns.find(
              (candidate) => candidate.id === sourceAttempt?.providerTurnId,
            );
          if (sourceRun === undefined || sourceProviderThread === undefined) {
            return yield* new ProviderTurnStartError({
              runId,
              cause: `Native fork transfer ${nativeForkTransfer.id} has no source provider execution.`,
            });
          }
          return yield* loadFromProvider(
            session.forkThread({
              sourceProviderThread,
              sourceProviderTurns: sourceProjection.providerTurns,
              targetThreadId: projection.thread.id,
              modelSelection: run.modelSelection,
              runtimePolicy: resolvedRuntimePolicy,
              ...(sourceProviderTurn === undefined
                ? {}
                : { providerTurnId: sourceProviderTurn.id }),
            }),
          );
        }
        if (providerThread.nativeThreadRef === null) {
          // Hand the run's provider thread to the adapter so it adopts this
          // row's identity when attaching native state. An adapter that mints
          // its own row instead leaves two live rows per app thread, and
          // `activeProviderThreadId` then flaps between them on every update.
          return yield* loadFromProvider(
            session.ensureThread({
              threadId: projection.thread.id,
              modelSelection: run.modelSelection,
              runtimePolicy: resolvedRuntimePolicy,
              providerSessionId,
              existingProviderThread: providerThread,
            }),
          );
        }
        const uncertainDelivery = projection.contextHandoffs.some(
          (handoff) =>
            handoff.toProviderThreadId === providerThread.id &&
            handoff.delivery?.nativeThreadId === providerThread.nativeThreadRef?.nativeId &&
            handoff.delivery?.status === "pending",
        );
        // A native session too full for the handoff waiting for it would
        // refuse it before choosing any history. A fresh one takes the whole
        // thread as a compacted handoff instead.
        const sessionFull =
          effectiveHandoffs.length > 0 &&
          nativeSessionTooFullForHandoff({
            tokenCap: yield* handoffTokenCapConfig.pipe(
              Effect.orElseSucceed(() => DEFAULT_HANDOFF_TOKEN_CAP),
            ),
            userText: message.text,
            attachments: message.attachments,
            // Adapters that report usage per turn leave the row's usage empty;
            // the latest measured turn on this native session counts too.
            providerThread: {
              ...providerThread,
              contextUsage: {
                ...providerThread.contextUsage,
                ...latestNativeContextUsage(projection, providerThread)?.usage,
              } as OrchestrationV2ProviderThread["contextUsage"],
            },
            modelContextWindow: session.getModelContextWindow?.(
              run.modelSelection,
              resolvedRuntimePolicy.cwd,
            ),
          });
        // A coordinator back after its prompt cache lapsed starts fresh with
        // the capped summary instead of writing its whole context again.
        const measuredNative = latestNativeContextUsage(projection, providerThread);
        const boundary = projection.thread.limitSelectionBoundary;
        // Only the first new human turn after an automatic return. A queued
        // provider wake may not be among the messages in this projection.
        const fallbackReturn =
          !resolvedRuntimePolicy.isCoordinator &&
          boundary?.returned === true &&
          DateTime.toEpochMillis(run.requestedAt) >= boundary.atMs &&
          messageSentByPerson(message) &&
          (message.creationSource === "web" || message.creationSource === "mobile") &&
          !message.text.trimStart().startsWith("/") &&
          !run.manualCodexCreditIntent &&
          !run.startOnly &&
          !run.workStartedAt &&
          !run.restartContinuationOfRunId &&
          (!providerThread.goal || providerThread.goal.status === "complete") &&
          handoffs.some(
            (h) => h.targetRunId === run.id && h.strategy === "delta_since_target_last_seen",
          ) &&
          !projection.runs.some(
            (other) =>
              other.id !== run.id &&
              (other.status === "queued" ||
                other.status === "preparing" ||
                other.status === "running" ||
                other.status === "starting" ||
                (other.startedAt && DateTime.toEpochMillis(other.startedAt) >= boundary.atMs)),
          );
        const idle = coordinatorIdleRestart({
          fallbackReturn,
          isCoordinator: resolvedRuntimePolicy.isCoordinator,
          driver: session.driver,
          usage:
            measuredNative === undefined
              ? undefined
              : {
                  usedTokens: measuredNative.usage.usedTokens,
                  reportedAt: measuredNative.reportedAt,
                },
          pendingNativeWork:
            (providerThread.pendingBackgroundTasks?.length ?? 0) +
            projection.subagents.filter(
              (task) =>
                task.origin === "provider_native" &&
                task.providerThreadId === providerThread.id &&
                task.status === "running",
            ).length,
          undeliveredNativeOutput:
            message.creationSource === "provider" ||
            projection.runs.some(
              (other) =>
                other.id !== run.id &&
                (other.status === "preparing" || other.status === "queued") &&
                projection.messages.some(
                  (queued) =>
                    queued.id === other.userMessageId && queued.creationSource === "provider",
                ),
            ) ||
            (yield* session.hasPendingBackgroundWork ?? Effect.succeed(false)) ||
            (yield* (
              session.hasUndeliveredWakeOutputForThread?.(providerThread) ?? Effect.succeed(false)
            )),
          nowMs: yield* Clock.currentTimeMillis,
        });
        const readHistory = Effect.gen(function* () {
          const ids = new Set(history.map((source) => source.id));
          return (yield* projectionStore.getTurnStartHistory(input.threadId)).filter(
            (item) => item.runId === null || ids.has(item.runId),
          );
        });
        // A cost optimization must not discard the native session if durable
        // history cannot be read or the fresh prompt would fit only pointers.
        const coldHistory =
          idle &&
          fallbackReturn &&
          handoffBudget({
            tokenCap: yield* handoffTokenCapConfig.pipe(
              Effect.orElseSucceed(() => DEFAULT_HANDOFF_TOKEN_CAP),
            ),
            modelContextWindow: session.getModelContextWindow?.(
              run.modelSelection,
              resolvedRuntimePolicy.cwd,
            ),
            userText: message.text,
            attachments: message.attachments,
            providerThread: { ...providerThread, contextUsage: null },
            nativeContextEstimate: 0,
          }) >= 8192
            ? yield* readHistory.pipe(Effect.orElseSucceed(() => []))
            : [];
        const coldReturn = coldHistory.some(
          (item) =>
            item.type === "user_message" &&
            item.createdBy === "user" &&
            (item.creationSource === "web" || item.creationSource === "mobile") &&
            item.text.trim().length > 0,
        );
        const coordinatorIdle = idle && resolvedRuntimePolicy.isCoordinator;
        const resumed = yield* Effect.result(
          uncertainDelivery || sessionFull || nativeHistoryInvalid || coordinatorIdle || coldReturn
            ? Effect.fail(
                new ProviderAdapterTurnStartError({
                  driver: session.driver,
                  threadId: projection.thread.id,
                  providerThreadId: providerThread.id,
                  runId,
                  cause: nativeHistoryInvalid
                    ? "Native session history is invalid for the model"
                    : uncertainDelivery
                      ? "Uncertain native history injection"
                      : sessionFull
                        ? "Native session too full for the context handoff"
                        : coldReturn
                          ? "Cold Claude return after a model fallback"
                          : "Coordinator idle past the prompt cache",
                }),
              )
            : session.resumeThread({
                providerThread,
                nativeThreadHasTurns: nativeSessionHasAcceptedTurn(projection, providerThread),
                threadId: projection.thread.id,
                modelSelection: run.modelSelection,
                runtimePolicy: resolvedRuntimePolicy,
              }),
        );
        if (resumed._tag === "Success") {
          return resumed.success;
        }

        yield* Effect.logWarning("Provider resume failed; attempting a fresh native session", {
          driver: session.driver,
          providerThreadId: providerThread.id,
          runId,
          reason: nativeHistoryInvalid
            ? "native_history_invalid"
            : uncertainDelivery
              ? "uncertain_history_delivery"
              : sessionFull
                ? "native_session_full"
                : coordinatorIdle
                  ? "coordinator_idle_restart"
                  : coldReturn
                    ? "cold_fallback_return"
                    : "resume_failed",
          errorTag: resumed.failure._tag,
        });
        const replacement = yield* loadFromProvider(
          session.ensureThread({
            threadId: projection.thread.id,
            modelSelection: run.modelSelection,
            runtimePolicy: resolvedRuntimePolicy,
            providerSessionId,
            // The native ref is dropped so the adapter binds a fresh native
            // session instead of retrying the resume that just failed, while
            // still adopting this row's identity.
            existingProviderThread: { ...providerThread, nativeThreadRef: null },
          }),
        );
        if (replacement === undefined) return undefined;
        const transferId = yield* idAllocator.allocate.contextTransfer({
          sourceThreadId: projection.thread.id,
          targetThreadId: projection.thread.id,
          type: "provider_resume_fallback",
        });
        const createdAt = yield* DateTime.now;
        const handoff = yield* contextHandoffService.prepareProviderHandoff({
          threadId: projection.thread.id,
          targetRunId: run.id,
          transferId,
          fromProviderThreadIds: [providerThread.id],
          toProviderThreadId: providerThread.id,
          fromProviderInstanceId: providerThread.providerInstanceId,
          toProviderInstanceId: run.providerInstanceId,
          coveredRunOrdinals: historyRange(history),
          strategy: "full_thread_summary",
          runs: projection.runs,
          items: coldReturn ? coldHistory : yield* readHistory,
          createdAt,
        });
        effectiveHandoffs = [handoff, ...effectiveHandoffs];
        yield* eventSink.write({
          events: [
            {
              id: yield* idAllocator.allocate.event({ threadId: projection.thread.id }),
              type: "context-handoff.updated",
              threadId: projection.thread.id,
              runId: run.id,
              providerInstanceId: run.providerInstanceId,
              occurredAt: createdAt,
              payload: handoff,
            },
            {
              id: yield* idAllocator.allocate.event({ threadId: projection.thread.id }),
              type: "context-transfer.updated",
              threadId: projection.thread.id,
              runId: run.id,
              providerInstanceId: run.providerInstanceId,
              occurredAt: createdAt,
              payload: {
                id: transferId,
                type: "provider_handoff",
                sourceThreadId: projection.thread.id,
                targetThreadId: projection.thread.id,
                sourcePoint: { threadId: projection.thread.id },
                basePoint: null,
                sourceProviderInstanceId: providerThread.providerInstanceId,
                targetProviderInstanceId: run.providerInstanceId,
                targetRunId: run.id,
                status: "resolved_portable",
                resolution: { strategy: "portable_context", contextHandoffId: handoff.id },
                createdBy: "system",
                error: null,
                createdAt,
                updatedAt: createdAt,
                consumedAt: null,
              },
            },
          ],
        });
        return replacement;
      });
      // The last attempt already failed the run.
      if (openedProviderThread === undefined) return;
      // Inside the environment runtime: a fenced project or a moved folder is refused before
      // anything here touches a repository.
      const environmentSession = environmentRuntime(
        repositorySyncRuntime(session, projects.getById, run.providerInstanceId),
        projects.getById,
        environmentSkipNotice(run.providerInstanceId),
      );
      // A handoff and its attempt must name the same native session as the prompt.
      const loadedProviderThread =
        environmentSession.bindProjectFolders === undefined
          ? openedProviderThread
          : yield* loadFromProvider(
              environmentSession.bindProjectFolders({
                threadId: projection.thread.id,
                appThread: projection.thread,
                runId,
                providerThread: openedProviderThread,
                runtimePolicy: resolvedRuntimePolicy,
                nativeThreadHasTurns: nativeSessionHasAcceptedTurn(
                  projection,
                  openedProviderThread,
                ),
              }),
            );
      if (loadedProviderThread === undefined) return;
      if (!(yield* isCurrentAttemptInStatus("starting"))) {
        return;
      }
      const now = yield* DateTime.now;
      // Only started runs reached the provider-thread update below. Queued runs and
      // failures during session setup cannot establish a new telemetry selection.
      const measuredContext = latestNativeContextUsage(projection, providerThread);
      const previousSelection =
        measuredContext?.modelSelection ??
        history.findLast(
          (source) =>
            source.startedAt !== null &&
            source.status !== "rolled_back" &&
            source.providerThreadId === providerThread.id,
        )?.modelSelection;
      const sameSelection =
        previousSelection === undefined ||
        modelSelectionsEqual(previousSelection, run.modelSelection);
      const sameNativeThread =
        loadedProviderThread.nativeThreadRef?.nativeId === providerThread.nativeThreadRef?.nativeId;
      const threadUsage = loadedProviderThread.contextUsage ?? providerThread.contextUsage;
      const previousUsage = measuredContext
        ? { ...threadUsage, ...measuredContext.usage }
        : threadUsage;
      const reuseTelemetry =
        sameSelection ||
        (previousSelection !== undefined &&
          session.canReuseContextUsage?.(previousSelection, run.modelSelection) === true);
      const knownModelWindow = session.getModelContextWindow?.(
        run.modelSelection,
        resolvedRuntimePolicy.cwd,
      );
      // Persist before delivery. Keep this native transcript's measured
      // occupancy. A different model drops compaction telemetry and uses the
      // new window when that window is known.
      const handoffUsage = contextUsageForHandoff({
        sameNativeThread,
        sameSelection,
        reuseTelemetry,
        previousUsage,
        knownModelWindow,
      });
      const runningProviderThread: OrchestrationV2ProviderThread = {
        ...loadedProviderThread,
        contextUsage: handoffUsage,
        id: providerThread.id,
        driver: session.driver,
        providerInstanceId: run.providerInstanceId,
        providerSessionId,
        appThreadId: projection.thread.id,
        ownerNodeId: providerThread.ownerNodeId,
        firstRunOrdinal: providerThread.firstRunOrdinal ?? run.ordinal,
        lastRunOrdinal: run.ordinal,
        handoffIds: providerThread.handoffIds,
        forkedFrom: providerThread.forkedFrom,
        status: "active",
        createdAt: providerThread.createdAt,
        updatedAt: now,
      };
      const runningRun: OrchestrationV2Run = {
        ...run,
        status: "running",
        startedAt: now,
      };
      const runningAttempt: OrchestrationV2RunAttempt = {
        ...attempt,
        ...(runningProviderThread.nativeThreadRef?.nativeId == null
          ? {}
          : { nativeThreadId: runningProviderThread.nativeThreadRef.nativeId }),
        status: "running",
        startedAt: now,
        // A message that later joins this turn is checked against the modes
        // the provider was given.
        startedModes: {
          runtimeMode: resolvedRuntimePolicy.runtimeMode,
          interactionMode: resolvedRuntimePolicy.interactionMode,
        },
      };
      const runningRootNode: OrchestrationV2ExecutionNode = {
        ...rootNode,
        status: "running",
        startedAt: now,
      };
      const events: Array<OrchestrationV2DomainEvent> = [
        {
          id: yield* idAllocator.allocate.event({
            threadId: projection.thread.id,
            providerSessionId,
          }),
          type: "provider-session.updated",
          threadId: projection.thread.id,
          driver: session.driver,
          providerInstanceId: run.providerInstanceId,
          occurredAt: now,
          payload: session.providerSession,
        },
        {
          id: yield* idAllocator.allocate.event({ threadId: projection.thread.id }),
          type: "provider-thread.updated",
          threadId: projection.thread.id,
          driver: session.driver,
          providerInstanceId: run.providerInstanceId,
          occurredAt: now,
          payload: runningProviderThread,
        },
        ...(nativeForkTransfer === undefined || runningProviderThread.nativeThreadRef === null
          ? []
          : [
              {
                id: yield* idAllocator.allocate.event({ threadId: projection.thread.id }),
                type: "context-transfer.updated" as const,
                threadId: projection.thread.id,
                runId: run.id,
                driver: session.driver,
                providerInstanceId: run.providerInstanceId,
                occurredAt: now,
                payload: {
                  ...nativeForkTransfer,
                  targetProviderInstanceId: run.providerInstanceId,
                  targetRunId: run.id,
                  status: "consumed" as const,
                  resolution: {
                    strategy: "native_fork" as const,
                    providerThreadRef: runningProviderThread.nativeThreadRef,
                  },
                  error: null,
                  updatedAt: now,
                  consumedAt: now,
                },
              },
            ]),
        {
          id: yield* idAllocator.allocate.event({ threadId: projection.thread.id }),
          type: "run.updated",
          threadId: projection.thread.id,
          runId: run.id,
          nodeId: rootNode.id,
          providerInstanceId: run.providerInstanceId,
          occurredAt: now,
          payload: runningRun,
        },
        {
          id: yield* idAllocator.allocate.event({ threadId: projection.thread.id }),
          type: "run-attempt.updated",
          threadId: projection.thread.id,
          runId: run.id,
          nodeId: rootNode.id,
          providerInstanceId: run.providerInstanceId,
          occurredAt: now,
          payload: runningAttempt,
        },
        {
          id: yield* idAllocator.allocate.event({ threadId: projection.thread.id }),
          type: "node.updated",
          threadId: projection.thread.id,
          runId: run.id,
          nodeId: rootNode.id,
          providerInstanceId: run.providerInstanceId,
          occurredAt: now,
          payload: runningRootNode,
        },
      ];
      const runningWrite = yield* eventSink.writeIfRunCurrent({
        threadId: projection.thread.id,
        runId: run.id,
        activeAttemptId: attempt.id,
        expectedStatus: "starting",
        events,
      });
      if (!runningWrite.committed) {
        return;
      }
      const routableSubagents = projection.subagents.filter((subagent) =>
        RunExecutionService.canRouteRelatedSubagent(subagent.status),
      );
      // Only inspect the current stored request, before handoffs, memory or
      // forwarded results are composed. A suggestion never authorizes a send.
      const words =
        resolvedRuntimePolicy.isCoordinator && questionAnswerRequestId(message.id) === null
          ? (ownerCheckWords({ ...message, messageId: message.id }) ??
            (message.senderThreadId && message.createdBy === "user"
              ? (parseRoutedMessage(message.text)?.words ?? null)
              : null))
          : null;
      const routingNote = coordinatorTurnNote({
        coordinator: resolvedRuntimePolicy.isCoordinator,
        completion:
          message.delegatedCompletion !== undefined ||
          message.notification?.source.kind === "delegated_task" ||
          message.notification?.source.kind === "subagent" ||
          (message.notification?.source.kind === "background_task" &&
            message.peerMessage === undefined &&
            message.notification.outcome !== "updated" &&
            message.notification.replySources?.some((source) => source.kind === "thread") === true),
        words,
        followUp: words !== null && workerFollowUpText(message) !== null,
      });
      const candidate =
        routingNote && words && !message.senderThreadId
          ? matchingDelegation(words, projection.subagents)
          : null;
      const hint = candidate
        ? verifiedTopicHint(
            projection.thread,
            words!,
            yield* projectionStore.getThreadShell(candidate).pipe(Effect.orElseSucceed(() => null)),
          )
        : "";
      // Only workers can use Chrome. Preserve the selected worker's ownership
      // and the user's original words across the coordinator hop.
      const guide = resolvedRuntimePolicy.isCoordinator
        ? null
        : yield* prepareGuide(
            message,
            run,
            projection.runs,
            projectionStore.getThreadRecords,
            projectionStore.getShellSnapshot,
          );
      const guideRoute = resolvedRuntimePolicy.isCoordinator
        ? coordinatorGuideNote(message, routingNote)
        : routingNote;
      const providerText = projectComposerContextForProvider({
        // Words said aloud carry one short instruction for the reply (1886).
        text: [
          guide ? guideNote(guide) : guideRoute,
          hint,
          withSpokenTurnNote(message, message.text),
        ]
          .filter(Boolean)
          .join("\n\n"),
        records: message.context?.records ?? [],
      });
      // The decision shell is read only when a note could be added: not for a thread
      // whose report an agent reads, and not in front of a command.
      const openDecision = canCarryOpenDecisionNote(projection.thread, providerText)
        ? openDecisionOf(
            yield* projectionStore
              .getThreadShell(projection.thread.id)
              .pipe(Effect.orElseSucceed(() => null)),
          )
        : null;
      // A decision that passes on another topic's question is only as open as
      // that topic: the agent is told which linked topics show nothing now,
      // so it stops asking a question that was answered there (1772).
      const settledTopics: string[] = [];
      if (openDecision !== null)
        for (const topic of linkedTopicsOf(openDecision).slice(0, 8)) {
          let shell: OrchestrationV2ThreadShell | null = null;
          for (const candidate of topic.candidates) {
            shell = yield* projectionStore
              .getThreadShell(ThreadId.make(candidate))
              .pipe(Effect.orElseSucceed(() => null));
            if (shell !== null) break;
          }
          if (topicShowsNothingOpen(shell)) settledTopics.push(topic.label);
        }
      // Whose words start the turn. A card answer is stored as a server
      // message: the card records who answered it. A reply from the person's
      // phone is a server message too. Any other server message is an
      // automatic continuation, stored as the person's but not their word.
      const typedByPerson =
        openDecision !== null &&
        messageSentByPerson(message) &&
        (questionAnswerRequestId(message.id) !== null
          ? yield* answeredCardByPerson(projectionStore, message)
          : message.creationSource !== "server" || sentFromPersonsPhone(message.id));
      // An agent's, a routine's or a tool's message names its sender to the model.
      const composedUserText = withMessageSenderNote(
        message,
        providerText,
        messageSentByPerson(message)
          ? undefined
          : yield* knownProviderCommands(run.providerInstanceId),
      );
      // An answer to a question reads, for the agent, with the questions it
      // answers. The open decision goes in front of all of it, never between
      // "Their answer:" and the answer.
      const userText = withOpenDecisionNote({
        text: yield* withAskedQuestions(projectionStore, message, composedUserText),
        openDecision,
        sentByPerson: typedByPerson,
        settledTopics,
      });
      const contextSession = Option.isSome(projectContextService)
        ? withProjectContext(environmentSession, projectContextService.value)
        : environmentSession;
      // Delivered once: this run's provider turn marks the work as told. A
      // restart continuation is prompted by its own text or resumes natively.
      const noteContinuation = isRestartNoteContinuation(
        run,
        projection.runs,
        projection.providerTurns,
        projection.attempts,
      );
      const restartCancelledWork = pendingRestartCancelledBackgroundWork({
        runs: projection.runs,
        providerTurns: projection.providerTurns,
        compactionMessageIds: new Set(
          projection.messages
            .filter(
              (candidate) =>
                candidate.attachments.length === 0 &&
                candidate.text.trim().toLowerCase() === "/compact",
            )
            .map((candidate) => candidate.id),
        ),
        run,
        attempts: projection.attempts,
      });
      const restartNote =
        restartCancelledWork.length === 0
          ? ""
          : restartCancelledBackgroundWorkNote(restartCancelledWork);
      const tokenCap = yield* handoffTokenCapConfig.pipe(
        Effect.orElseSucceed(() => DEFAULT_HANDOFF_TOKEN_CAP),
      );
      const settledHandoffs = projection.contextHandoffs.filter(
        (handoff) =>
          handoff.toProviderThreadId === providerThread.id &&
          handoff.delivery?.nativeThreadId === runningProviderThread.nativeThreadRef?.nativeId &&
          handoff.delivery?.status !== "pending",
      );
      const deliveredItemIds = new Set(
        settledHandoffs.flatMap((handoff) => handoff.delivery?.itemIds ?? []),
      );
      const coveredItemIds = new Set([
        ...deliveredItemIds,
        ...settledHandoffs.flatMap((handoff) => handoff.delivery?.omittedItemIds ?? []),
      ]);
      const deliveredAttemptIds = new Set(
        projection.providerTurns.map((turn) => turn.runAttemptId),
      );
      const acceptedAttempts = projection.attempts.filter(
        (source) =>
          source.providerThreadId === providerThread.id && deliveredAttemptIds.has(source.id),
      );
      const nativeInputRunIds = new Set(
        acceptedAttempts
          .filter(
            (source) =>
              source.nativeThreadId !== undefined &&
              source.nativeThreadId === runningProviderThread.nativeThreadRef?.nativeId,
          )
          .map((source) => source.runId),
      );
      const legacyInputRunIds = new Set(
        acceptedAttempts
          .filter((source) => source.nativeThreadId === undefined)
          .map((source) => source.runId),
      );
      const legacyRecoveredRunIds = new Set(
        projection.runs
          .filter(
            (source) =>
              source.providerThreadId === providerThread.id &&
              settledHandoffs.some(
                (handoff) =>
                  handoff.strategy === "full_thread_summary" &&
                  handoff.fromProviderThreadIds.includes(providerThread.id) &&
                  source.ordinal >= handoff.coveredRunOrdinals.from &&
                  source.ordinal <= handoff.coveredRunOrdinals.to,
              ),
          )
          .map((source) => source.id),
      );
      // Use saved text and actual native attachments when telemetry is absent.
      // Legacy attempts lack native identity; exclude their explicitly recovered
      // history, whose attachments were not replayed into the replacement thread.
      const nativeContextEstimate = Effect.gen(function* () {
        return sameNativeThread
          ? (yield* projectionStore.getTurnStartHistory(input.threadId)).reduce((sum, item) => {
              if (
                item.runId === run.id ||
                (item.runId !== null &&
                  missedRunIds.has(item.runId) &&
                  !deliveredItemIds.has(item.id)) ||
                (item.providerThreadId !== providerThread.id && !deliveredItemIds.has(item.id))
              )
                return sum;
              const historical = historicalMessage(item);
              const nativeAttachments =
                item.type === "user_message" &&
                item.providerThreadId === providerThread.id &&
                item.runId !== null &&
                (nativeInputRunIds.has(item.runId) ||
                  (legacyInputRunIds.has(item.runId) &&
                    !coveredItemIds.has(item.id) &&
                    !legacyRecoveredRunIds.has(item.runId)))
                  ? attachmentTokenAllowance(item.attachments)
                  : 0;
              return (
                sum +
                (historical === null ? 0 : Buffer.byteLength(historical.text)) +
                nativeAttachments
              );
            }, 0)
          : 0;
      });
      const modelContextWindow =
        knownModelWindow ??
        (handoffUsage !== null || reuseTelemetry ? previousUsage?.maxTokens : undefined);
      // Replacing a native thread clears its usage, not the selected model's capacity.
      const budgetProviderThread = {
        ...runningProviderThread,
        contextUsage: handoffUsage,
      };
      const missedRuns = projection.runs.filter((source) =>
        missedBeforeRun(source, run, providerThread.id, deliveredAttemptIds),
      );
      const missedRunIds = new Set(missedRuns.map((source) => source.id));
      const missedItems =
        missedRunIds.size === 0
          ? []
          : (yield* projectionStore.getTurnStartHistory(input.threadId, [...missedRunIds])).filter(
              (item) =>
                item.runId !== null &&
                missedRunIds.has(item.runId) &&
                !coveredItemIds.has(item.id) &&
                historicalMessage(item) !== null,
            );
      // SpecWeave's hooks leave a checkpoint note for this thread's worktree;
      // a handoff to another provider (or a retried run) starts with it.
      const checkpointPreface =
        effectiveHandoffs.length === 0 && missedItems.length === 0
          ? null
          : yield* readSpecweaveCheckpointPreface({
              threadId: projection.thread.id,
              cwd: resolvedRuntimePolicy.cwd ?? null,
            }).pipe(Effect.provideService(FileSystem.FileSystem, fileSystem));
      const startWithHandoffs = (
        turnInput: Parameters<typeof session.startTurn>[0],
        compact = false,
      ) =>
        Effect.gen(function* () {
          // prepareTurn has persisted earlier-process loss before this callback.
          // Read again now, before composing any text offered to the provider.
          const current = yield* projectionStore.getTurnStartContext(input.threadId, run.id);
          const currentRun = current.runs.find((candidate) => candidate.id === run.id) ?? run;
          const lost = pendingRestartCancelledBackgroundWork({
            runs: current.runs,
            providerTurns: current.providerTurns,
            compactionMessageIds: new Set(
              current.messages
                .filter(
                  (candidate) =>
                    candidate.attachments.length === 0 &&
                    candidate.text.trim().toLowerCase() === "/compact",
                )
                .map((candidate) => candidate.id),
            ),
            run: { ...currentRun, restartContinuationOfRunId: undefined },
            attempts: current.attempts,
          });
          const receipts =
            compact || isPromptlessContinuation(turnInput.message)
              ? []
              : pendingChildResults({
                  subagents: current.subagents,
                  runs: current.runs,
                  providerTurns: current.providerTurns,
                  currentRunId: run.id,
                  transfers: current.contextTransfers,
                  target: runningAttempt,
                  attempts: current.attempts,
                }).filter((child) =>
                  needsPortableChildContext({
                    child,
                    runs: current.runs,
                    targetProviderThreadId: runningProviderThread.id,
                    sameNativeThread,
                    sameSelection,
                    attempts: current.attempts,
                    targetNativeThreadId: runningAttempt.nativeThreadId,
                  }),
                );
          const unfinished = lost.flatMap((work) =>
            current.subagents.filter(
              (child) =>
                child.id === work.id &&
                child.status === "interrupted" &&
                needsPortableChildContext({
                  child,
                  runs: current.runs,
                  targetProviderThreadId: runningProviderThread.id,
                  sameNativeThread,
                  sameSelection,
                  attempts: current.attempts,
                  targetNativeThreadId: runningAttempt.nativeThreadId,
                }),
            ),
          );
          const journal = Option.isNone(handoffMode)
            ? []
            : ((yield* handoffMode.value.document).threads[input.threadId]?.sideEffects ?? []);
          const effects = journal.map((effect) => ({
            id: `${effect.turnKey}:${effect.kind}:${effect.epoch}`,
            target: effect.target,
            outcome: `committed; ${effect.result ?? "read the operation receipt"}`,
          }));
          const providerUserText =
            noteContinuation && lost.length > 0
              ? restartCancelledBackgroundWorkNote(lost)
              : userText;
          const restartNote =
            noteContinuation || lost.length === 0 ? "" : restartCancelledBackgroundWorkNote(lost);
          const children = [...receipts, ...unfinished];
          // Child briefs take at most half the room this session measures, so
          // history still fits; a brief that does not fit goes as its pointer.
          const childFit =
            children.length === 0
              ? null
              : fitChildContinuations({
                  children: children.map((child) => ({
                    id: child.id,
                    revision: childResultRevision(child),
                    full: childContinuationContext({
                      child,
                      parentInstructions: userText,
                      progress: child.progress,
                      effects,
                      evidence:
                        child.childThreadId === null
                          ? []
                          : [
                              `Thread ${child.childThreadId}; receipt revision ${DateTime.formatIso(child.updatedAt)}`,
                            ],
                    }),
                    pointer: childContinuationPointer({
                      child,
                      effectIds: effects.map((effect) => effect.id),
                    }),
                  })),
                  budget: Math.floor(
                    continuationHeadroom({
                      modelContextWindow,
                      userText: [restartNote, providerUserText].filter(Boolean).join("\n\n"),
                      attachments: message.attachments,
                      providerThread: budgetProviderThread,
                      nativeContextEstimate:
                        budgetProviderThread.contextUsage?.usedTokens === undefined
                          ? yield* nativeContextEstimate
                          : 0,
                    }) / 2,
                  ),
                });
          const childContext = childFit?.text ?? "";
          // A failed turn/start can leave the requested turn absent from
          // native history even when its preceding handoff was injected.
          const retryHandoff =
            missedItems.length === 0
              ? []
              : [
                  yield* contextHandoffService.prepareProviderHandoff({
                    threadId: projection.thread.id,
                    targetRunId: run.id,
                    transferId: null,
                    fromProviderThreadIds: [providerThread.id],
                    toProviderThreadId: providerThread.id,
                    fromProviderInstanceId: run.providerInstanceId,
                    toProviderInstanceId: run.providerInstanceId,
                    coveredRunOrdinals: historyRange(missedRuns),
                    strategy: "delta_since_target_last_seen",
                    items: missedItems,
                    runs: projection.runs,
                    createdAt: yield* DateTime.now,
                  }),
                ];
          // Looked up only when a handoff is delivered, and never allowed to
          // hold up the turn: a stalled provider home yields no pointers.
          const nativeSessions = Option.isNone(agentSessions)
            ? undefined
            : locateNativeSessionPointers({
                providerThreads: projection.providerThreads,
                locate: agentSessions.value.locateSession,
              }).pipe(
                Effect.map(renderNativeSessionPointers),
                Effect.timeoutOrElse({
                  duration: "3 seconds",
                  orElse: () => Effect.succeed(""),
                }),
              );
          const delivery = yield* deliverContextHandoffs({
            handoffs: [...effectiveHandoffs, ...retryHandoff],
            recordedActions: [
              goalBrief(
                projection.providerThreads.find((t) => t.id === history.at(-1)?.providerThreadId)
                  ?.goal ?? providerThread.goal,
              ),
              receiptBrief(journal),
            ]
              .filter(Boolean)
              .join("\n"),
            deferInline: compact,
            promptless: !noteContinuation && isPromptlessContinuation(turnInput.message),
            ...(checkpointPreface === null ? {} : { preface: checkpointPreface }),
            ...(nativeSessions === undefined ? {} : { nativeSessions }),
            providerThread: runningProviderThread,
            budget: Effect.gen(function* () {
              return handoffBudget({
                tokenCap,
                modelContextWindow,
                // The note is sent with the user text, so it spends the same allowance.
                userText: [restartNote, childContext, providerUserText]
                  .filter(Boolean)
                  .join("\n\n"),
                attachments: message.attachments,
                providerThread: budgetProviderThread,
                nativeContextEstimate:
                  budgetProviderThread.contextUsage?.usedTokens === undefined
                    ? yield* nativeContextEstimate
                    : 0,
              });
            }),
            alreadyDeliveredItemIds: deliveredItemIds,
            ...(session.injectHistory === undefined
              ? {}
              : {
                  inject: (history: ProviderAdapterV2HistoricalContext) =>
                    session.injectHistory!({
                      providerThread: runningProviderThread,
                      turn: turnInput,
                      ...history,
                    }),
                }),
            persist: (handoff) =>
              Effect.gen(function* () {
                const updatedAt = yield* DateTime.now;
                yield* eventSink.write({
                  events: [
                    {
                      id: yield* idAllocator.allocate.event({
                        threadId: projection.thread.id,
                      }),
                      type: "context-handoff.updated",
                      threadId: projection.thread.id,
                      runId: run.id,
                      providerInstanceId: run.providerInstanceId,
                      occurredAt: updatedAt,
                      payload: { ...handoff, updatedAt },
                    },
                  ],
                });
              }),
          });
          if (!(yield* isCurrentAttemptInStatus("running"))) return;
          const receiptEvents: Array<OrchestrationV2DomainEvent> = [];
          // Only a result this envelope carries, in full or as its retrieval
          // pointer, is delivered; a counted omission stays pending.
          for (const child of deliveredChildResults(receipts, childFit?.included ?? [])) {
            if (child.childThreadId === null) continue;
            const now = yield* DateTime.now;
            receiptEvents.push({
              id: yield* idAllocator.allocate.event({ threadId: input.threadId }),
              type: "context-transfer.updated",
              threadId: input.threadId,
              providerInstanceId: run.providerInstanceId,
              occurredAt: now,
              payload: {
                id: yield* idAllocator.allocate.contextTransfer({
                  sourceThreadId: child.childThreadId,
                  targetThreadId: input.threadId,
                  type: "subagent_result",
                }),
                type: "subagent_result",
                sourceThreadId: child.childThreadId,
                targetThreadId: input.threadId,
                sourcePoint: { threadId: child.childThreadId },
                basePoint: null,
                sourceRevision: childResultRevision(child),
                targetRunAttemptId: attempt.id,
                sourceProviderInstanceId: child.providerInstanceId,
                targetProviderInstanceId: run.providerInstanceId,
                targetRunId: run.id,
                status: "resolved_portable",
                resolution: null,
                createdBy: "system",
                error: null,
                createdAt: now,
                updatedAt: now,
                consumedAt: null,
              },
            });
          }
          if (receiptEvents.length > 0) yield* eventSink.write({ events: receiptEvents });
          const start = compact ? contextSession.compactThread! : contextSession.startTurn;
          const context = [delivery.context, restartNote, childContext]
            .filter((part) => part !== "")
            .join("\n\n");
          // A note continuation has no turn to resume; its text is the prompt.
          const { restartContinuationOfRunId: _resumedRunId, ...promptedInput } = turnInput;
          yield* start({
            ...(noteContinuation || restartNote !== "" ? promptedInput : turnInput),
            message: {
              ...turnInput.message,
              text:
                context === ""
                  ? providerUserText
                  : `${context}\n\nUser message:\n${providerUserText}`,
            },
          }).pipe(
            // Refused before the prompt was offered: leaving the markers
            // pending would make the next start abandon this native session.
            Effect.tapError((error) =>
              isPreviousTurnActiveFailure(error)
                ? delivery.rollback.pipe(
                    Effect.catchCause(() =>
                      Effect.logWarning("Failed to roll back an undelivered context handoff", {
                        runId: run.id,
                        deliveryStatus: "pending",
                      }),
                    ),
                  )
                : Effect.void,
            ),
          );
          // The provider already accepted the turn. A stale pending marker
          // can force a fresh thread later, but must not stop live ingestion.
          yield* delivery.delivered.pipe(
            Effect.catchCause(() =>
              Effect.logWarning("Failed to record accepted context handoff delivery", {
                runId: run.id,
                deliveryStatus: "pending",
              }),
            ),
          );
        }).pipe(
          Effect.mapError((cause) =>
            cause._tag === "ProviderAdapterTurnStartError"
              ? cause
              : new ProviderAdapterTurnStartError({
                  driver: session.driver,
                  threadId: projection.thread.id,
                  providerThreadId: providerThread.id,
                  runId: run.id,
                  cause,
                }),
          ),
        );
      const deliverySession =
        effectiveHandoffs.length === 0 &&
        missedItems.length === 0 &&
        restartNote === "" &&
        !projection.subagents.some((child) => child.origin === "provider_native") &&
        session.prepareTurn === undefined &&
        !noteContinuation
          ? contextSession
          : makeDeliverySession(contextSession, startWithHandoffs);
      // Marked narrow only once the provider accepted the turn under the
      // no-shell policy: a Claude process from before is then replaced, or the
      // start was refused while its background work runs (1687 AC-06).
      // A provider continuation (a background result waking the live query)
      // keeps the process it drains, whatever policy it started with, so it
      // never counts as narrow.
      const markedSession = markNarrowTurns(
        deliverySession,
        projection.thread.id,
        run.id,
        resolvedRuntimePolicy.noShell !== undefined,
      );
      yield* runExecution.startRootRun({
        commandId: CommandId.make(`command:effect:provider-turn.start:${run.id}`),
        appThread: projection.thread,
        providerSessionId,
        session: markedSession,
        run: runningRun,
        rootNode: runningRootNode,
        checkpointScope,
        providerThread: runningProviderThread,
        attempt: runningAttempt,
        attemptId: attempt.id,
        loadInheritedBackgroundTurnItems: runControls.loadInheritedBackgroundTurnItems,
        relatedThreadIds: routableSubagents.flatMap((subagent) =>
          subagent.childThreadId === null ? [] : [subagent.childThreadId],
        ),
        relatedProviderThreadIds: routableSubagents.flatMap((subagent) =>
          subagent.providerThreadId === null ? [] : [subagent.providerThreadId],
        ),
        providerTurnOrdinal:
          Math.max(
            0,
            ...projection.providerTurns
              .filter((turn) => turn.providerThreadId === providerThread.id)
              .map((turn) => turn.ordinal),
          ) + 1,
        // Legacy accepted attempts have no native id. They count only before
        // a replacement, while no accepted attempt records a native identity.
        nativeThreadHasTurns:
          nativeInputRunIds.size > 0 ||
          (legacyInputRunIds.size > 0 &&
            sameNativeThread &&
            !acceptedAttempts.some((source) => source.nativeThreadId !== undefined)),
        shouldStartProviderTurn: runControls.shouldStartProviderTurn,
        previousTurnOwnedByLiveRun: runControls.previousTurnOwnedByLiveRun,
        shouldFinalizeRun: runControls.shouldFinalizeRun,
        hasUnpairedRunInterruptRequest: runControls.hasUnpairedRunInterruptRequest,
        runInterruptRequest: runControls.runInterruptRequest,
        message: {
          messageId: message.id,
          text: userText,
          attachments: message.attachments,
          createdBy: message.createdBy,
          creationSource: message.creationSource,
          ...(message.scheduledTaskId === undefined
            ? {}
            : { scheduledTaskId: message.scheduledTaskId }),
          ...(message.senderThreadId === undefined
            ? {}
            : { senderThreadId: message.senderThreadId }),
        },
        modelSelection: run.modelSelection,
        runtimePolicy: resolvedRuntimePolicy,
      });
    });

    const settleTimedOutStart = Effect.fn("orchestrationV2.providerTurnStart.settleTimedOutStart")(
      function* (input: {
        readonly threadId: ThreadId;
        readonly runId: RunId;
        readonly message: string;
      }) {
        const projection = yield* projectionStore.getTurnStartContext(input.threadId, input.runId);
        const run = projection.runs.find((candidate) => candidate.id === input.runId);
        // A run already running opened its session: that hang is no open failure.
        if (run === undefined || run.status !== "starting") return false;
        const rootNode = projection.nodes.find((candidate) => candidate.id === run.rootNodeId);
        const attempt = projection.attempts.find(
          (candidate) => candidate.id === run.activeAttemptId,
        );
        const providerThread = projection.providerThreads.find(
          (candidate) => candidate.id === run.providerThreadId,
        );
        if (rootNode === undefined || attempt === undefined || providerThread === undefined)
          return false;
        // Always a failed open, never an interrupt: one hang is retried once the
        // provider reads ready, and a repeat on the same instance moves the
        // thread (see unopenableStop), where an interrupted run would sit idle.
        const now = yield* DateTime.now;
        return yield* makeSettleRunBeforeStart({ projection, run, rootNode, attempt })({
          signal: "provider-session-open-timeout",
          status: "failed",
          now,
          providerInstanceId: run.providerInstanceId,
          itemProviderThreadId: providerThread.id,
          item: {
            type: "error",
            title: "Provider session failed to open",
            failure: makeProviderFailure({
              message: input.message,
              class: "provider_error",
              code: ORCHESTRATION_V2_PROVIDER_OPEN_FAILED_FAILURE_CODE,
            }),
          },
        });
      },
    );

    return ProviderTurnStartServiceV2.of({
      settleTimedOutStart: (input) =>
        settleTimedOutStart(input).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("could not settle a timed-out provider turn start", {
              runId: input.runId,
              cause,
            }).pipe(Effect.as(false)),
          ),
        ),
      start: (input) =>
        start(input).pipe(
          Effect.mapError((cause) =>
            isProviderTurnStartError(cause)
              ? cause
              : new ProviderTurnStartError({ runId: input.runId, cause }),
          ),
        ),
    });
  }),
);
