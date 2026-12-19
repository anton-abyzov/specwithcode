import { remapComposerContextAttachments } from "@specweave-studio/shared/composerContextReferences";
import {
  type ThreadLinkedPullRequest,
  CommandId,
  CheckpointId,
  CheckpointScopeId,
  ORCHESTRATION_V2_WS_METHODS,
  OrchestrationV2CheckpointUnavailableError,
  OrchestrationDispatchCommandError,
  manualCreditDispatchAllowed,
  WS_METHODS,
  type ChatAttachment,
  type MessageId,
  type ModelSelection,
  type ManualCodexCreditIntent,
  type OrchestrationV2Command,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2CreationSource,
  type OrchestrationV2ThreadProjection,
  type PlanId,
  type ProjectId,
  type ProjectIconOverride,
  type ProjectScript,
  type ProjectWorkspacePatch,
  type ProviderApprovalDecision,
  type ProviderInteractionMode,
  type ProviderModelTier,
  type ProviderUserInputAnswers,
  type RunId,
  type RuntimeMode,
  type RuntimeRequestId,
  type ThreadId,
  type ThreadAdvisorMode,
  type ThreadEnvMode,
  type ThreadReviewMode,
  type UploadChatAttachment,
} from "@specweave-studio/contracts";
import { modelSelectionCommandType } from "@specweave-studio/shared/model";
import { derivePendingBackgroundWork } from "@specweave-studio/shared/orchestrationV2PendingBackgroundWork";
import { visibleThreadPullRequests } from "@specweave-studio/shared/threadPullRequests";
import * as Cause from "effect/Cause";
import * as Crypto from "effect/Crypto";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import {
  EnvironmentSendUnconfirmedError,
  getInitialServerConfig,
  isRpcClientError,
  request,
} from "../rpc/client.ts";
import type * as RpcSession from "../rpc/session.ts";

interface CommandMetadata {
  readonly commandId?: CommandId;
  readonly createdAt?: string;
  readonly creationSource?: OrchestrationV2CreationSource;
}

export interface CreateProjectInput extends CommandMetadata {
  readonly projectId: ProjectId;
  readonly title: string;
  /** Null makes a project with no folder; its threads run in an app-managed folder. */
  readonly workspaceRoot: string | null;
  readonly createWorkspaceRootIfMissing?: boolean;
  readonly defaultModelSelection?: ModelSelection | null;
  readonly scripts?: ReadonlyArray<ProjectScript>;
}

/** The folder is not here: `changeProjectFolder` moves it safely, and the server refuses a move by update. */
export interface UpdateProjectInput extends CommandMetadata {
  readonly workspaceSettings?: ProjectWorkspacePatch;
  readonly projectId: ProjectId;
  readonly title?: string;
  readonly defaultModelSelection?: ModelSelection | null;
  readonly autoPull?: boolean;
  readonly projectIcon?: ProjectIconOverride | null;
  readonly faviconPath?: string | null;
  readonly defaultThreadEnvMode?: ThreadEnvMode | null;
  readonly scripts?: ReadonlyArray<ProjectScript>;
}

export interface ChangeProjectFolderInput extends CommandMetadata {
  readonly projectId: ProjectId;
  readonly workspaceRoot: string;
  readonly confirmDifferentRepository?: boolean;
  readonly confirmPlanningImpact?: boolean;
}

/** Detaches a project's folder; nothing on disk is deleted (servers with `folderlessProjects`). */
export interface DetachProjectFolderInput extends CommandMetadata {
  readonly projectId: ProjectId;
}

export interface DeleteProjectInput extends CommandMetadata {
  readonly confirmationTitle?: string;
  readonly projectId: ProjectId;
  readonly force?: boolean;
}

export interface CreateThreadInput extends CommandMetadata {
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly title: string;
  readonly modelSelection: ModelSelection;
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: ProviderInteractionMode;
  readonly branch: string | null;
  readonly worktreePath: string | null;
}

export interface ThreadCommandInput extends CommandMetadata {
  readonly threadId: ThreadId;
}

export type DeleteThreadInput = ThreadCommandInput;
export type ArchiveThreadInput = ThreadCommandInput;
export type UnarchiveThreadInput = ThreadCommandInput;
export type SettleThreadInput = ThreadCommandInput;

export interface UnsettleThreadInput extends ThreadCommandInput {
  readonly reason: "user";
}

export interface PinThreadInput extends ThreadCommandInput {
  /** Initial slot in the user-arranged pinned order; omit to pin keyless. */
  readonly orderKey?: string;
}
export type UnpinThreadInput = ThreadCommandInput;

export interface ReorderPinnedThreadInput extends ThreadCommandInput {
  /** Fractional-index key that sorts between the drop position's neighbors. */
  readonly orderKey: string;
}

export interface ReorderActiveThreadInput extends ThreadCommandInput {
  /** Fractional-index key that sorts between the drop position's neighbors. */
  readonly orderKey: string;
}

export interface SnoozeThreadInput extends ThreadCommandInput {
  readonly snoozedUntil: string;
}

export interface UnsnoozeThreadInput extends ThreadCommandInput {
  readonly reason: "user";
}

export interface VisitThreadInput extends ThreadCommandInput {
  /** Watermark of the thread state the viewer has seen (ISO timestamp). */
  readonly visitedAt: string;
}

export type MarkThreadUnreadInput = ThreadCommandInput;

export interface UpdateThreadMetadataInput extends ThreadCommandInput {
  readonly limitRecovery?:
    | import("@specweave-studio/contracts").OrchestrationV2LimitRecoveryUpdate
    | null;
  readonly title?: string;
  readonly modelSelection?: ModelSelection;
  readonly branch?: string | null;
  readonly worktreePath?: string | null;
  /** Compare the observed workspace atomically before applying a passive default. */
  readonly expectedWorktreePath?: string | null;
  /** Passive defaults must not alter a thread once any message or run exists. */
  readonly expectedEmpty?: boolean;
  /** Kick off an async title regeneration for the thread. */
  readonly regenerateTitle?: boolean;
  /** Link (object) or unlink (null) a pull request (#8160). */
  readonly linkedPullRequest?: ThreadLinkedPullRequest | null;
  /** Close the decision the thread's last Blockers report asked the person for. */
  readonly dismissReportBlocker?: true;
}

export interface SetThreadRuntimeModeInput extends ThreadCommandInput {
  readonly runtimeMode: RuntimeMode;
  /** Keep a running turn's session; the new mode reaches the provider on its next turn. */
  readonly applyOnNextTurn?: boolean;
}

export interface SetThreadInteractionModeInput extends ThreadCommandInput {
  readonly interactionMode: ProviderInteractionMode;
}

interface StartThreadBootstrap {
  readonly createThread?: {
    readonly projectId: ProjectId;
    readonly title: string;
    readonly modelSelection: ModelSelection;
    readonly runtimeMode: RuntimeMode;
    readonly interactionMode: ProviderInteractionMode;
    readonly branch: string | null;
    readonly worktreePath: string | null;
    readonly createdAt: string;
  };
  readonly prepareWorktree?: {
    /** V2 worktree launches always fail rather than falling back to the project checkout. */
    readonly requireWorktree?: boolean;
    readonly projectCwd: string;
    readonly baseBranch: string;
    readonly branch?: string;
    readonly startFromOrigin?: boolean;
    /** Repositories picked in the composer, as paths relative to the project folder. */
    readonly repositories?: ReadonlyArray<string>;
    /** With one picked repository: the branch of it to start from. */
    readonly repositoryBaseBranch?: string;
  };
  readonly runSetupScript?: boolean;
}

export interface StartThreadTurnInput extends ThreadCommandInput {
  readonly manualCodexCreditIntent?: ManualCodexCreditIntent;
  readonly manualContinuationOfRunId?: RunId;
  readonly message: {
    readonly messageId: MessageId;
    readonly role: "user";
    readonly text: string;
    readonly attachments: ReadonlyArray<ChatAttachment | UploadChatAttachment>;
    readonly context?: import("@specweave-studio/contracts").OrchestrationMessageContext;
  };
  readonly modelSelection?: ModelSelection;
  /** The model is the composer's default, not a pick: a project on Tracks may choose it. */
  readonly modelUnnamed?: boolean;
  readonly modelSelectionExplicit?: boolean;
  readonly titleSeed?: string;
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: ProviderInteractionMode;
  readonly bootstrap?: StartThreadBootstrap;
  readonly sourceProposedPlan?: { readonly threadId: ThreadId; readonly planId: PlanId };
  readonly dispatchMode?: "auto" | "queue" | "steer" | "restart" | "start";
}

export interface InterruptThreadTurnInput extends ThreadCommandInput {
  readonly runId?: RunId;
  /** Temporary caller compatibility while UI naming moves from turns to runs. */
  readonly turnId?: string;
}

export interface RespondToThreadApprovalInput extends ThreadCommandInput {
  readonly requestId: RuntimeRequestId;
  readonly decision: ProviderApprovalDecision;
  /** What the person filled in, for an MCP server's form (1481). */
  readonly answers?: ProviderUserInputAnswers;
}

export interface RespondToThreadUserInputInput extends ThreadCommandInput {
  readonly requestId: RuntimeRequestId;
  readonly answers: ProviderUserInputAnswers;
  readonly attachmentsByQuestionId?: import("@specweave-studio/contracts").UserInputAttachments;
  /** The answer was sent from the chat composer and stays in the conversation. */
  readonly answeredInChat?: boolean;
}

export interface DismissThreadUserInputInput extends ThreadCommandInput {
  readonly requestId: RuntimeRequestId;
}

export interface RevertThreadCheckpointInput extends ThreadCommandInput {
  readonly restoreFiles?: boolean;
  readonly checkpointId?: string;
  readonly scopeId?: string;
  readonly turnCount?: number;
}

export type StopThreadSessionInput = ThreadCommandInput;

export interface ForkThreadFromRunInput extends CommandMetadata {
  readonly sourceThreadId: ThreadId;
  readonly targetThreadId: ThreadId;
  readonly runId: RunId;
  readonly title?: string;
}

export interface MoveThreadToProjectInput extends CommandMetadata {
  readonly threadId: ThreadId;
  readonly targetProjectId: ProjectId;
  readonly targetThreadId: ThreadId;
  /** The new thread's opening request; omitted leaves it waiting for the user. */
  readonly start?: { readonly messageId: MessageId; readonly text: string };
}

export interface MergeThreadBackInput extends CommandMetadata {
  readonly sourceThreadId: ThreadId;
  readonly targetThreadId: ThreadId;
  readonly runId: RunId;
}

/** A review of a thread's work by a different model family; the server picks the reviewer. */
export interface StartAdversarialReviewInput extends CommandMetadata {
  readonly threadId: ThreadId;
  /** A reviewer the person picked; the server still refuses the author's model family. */
  readonly reviewer?: ModelSelection;
  readonly tier?: ProviderModelTier;
}

export interface ReorderQueuedRunInput extends ThreadCommandInput {
  readonly runId: RunId;
  readonly beforeRunId: RunId | null;
}

export interface PromoteQueuedRunInput extends ThreadCommandInput {
  readonly queuedRunId: RunId;
  readonly targetRunId: RunId;
}

export interface CancelQueuedRunInput extends ThreadCommandInput {
  readonly runId: RunId;
}

export interface RetryWorkspacePreparationInput extends ThreadCommandInput {
  readonly runId: RunId;
}

export interface EditQueuedRunInput extends ThreadCommandInput {
  readonly runId: RunId;
  readonly text: string;
  /**
   * Full replacement attachment list for the queued message. Omitted =
   * text-only edit that leaves attachments untouched. `dataUrl` entries are
   * persisted against `messageId` (the queued run's user message) before
   * dispatch, so `messageId` is required whenever attachments are present.
   */
  readonly edit?: {
    readonly messageId: MessageId;
    readonly attachments: ReadonlyArray<ChatAttachment | UploadChatAttachment>;
    readonly context?: import("@specweave-studio/contracts").OrchestrationMessageContext;
  };
}

const allocateCommandId = Effect.fn("EnvironmentCommands.allocateCommandId")(function* (
  input: CommandMetadata,
) {
  if (input.commandId !== undefined) return input.commandId;
  const crypto = yield* Crypto.Crypto;
  return CommandId.make(yield* crypto.randomUUIDv4.pipe(Effect.orDie));
});

const dispatch = (command: OrchestrationV2Command) =>
  request(ORCHESTRATION_V2_WS_METHODS.dispatchCommand, command);

// The socket can close after the host accepted a send but before it replied. The
// host answers a repeated command id from its receipt, so the same command waits
// for the next session and goes again. The cap stops a frame that kills the
// socket from looping.
const MAX_LOST_TRANSPORT_RESENDS = 2;

// A live socket can still carry a send the host never answers; without a limit
// the composer would wait forever.
const MESSAGE_DISPATCH_TIMEOUT = "60 seconds";

// Bounds the whole send, the projection read, attempts and reconnect waits
// together, so a host that never answers or never comes back ends in an error
// instead of a send held forever. The
// supervisor retries after 1-2, 2-4 and 4-8 seconds and gives each try 15
// seconds to connect, so three failed tries and a fourth that works take about
// a minute. Two minutes leaves that ladder room after a lost first attempt; past
// it the retry waits pass 16 seconds and the host is most likely away.
const MESSAGE_SEND_DEADLINE = "2 minutes";

type MessageDispatchCommand = Extract<OrchestrationV2Command, { type: "message.dispatch" }>;

const withSendDeadline = <A, E, R>(send: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
    return yield* send.pipe(
      Effect.timeoutOrElse({
        duration: MESSAGE_SEND_DEADLINE,
        orElse: () =>
          Effect.fail(
            new EnvironmentSendUnconfirmedError({
              environmentId: supervisor.target.environmentId,
              message: `${supervisor.target.label} did not confirm the message within 2 minutes. It may still arrive, so check the thread before sending it again.`,
            }),
          ),
      }),
    );
  });

const dispatchMessage = Effect.fn("EnvironmentCommands.dispatchMessage")(function* <
  E = never,
  R = never,
>(
  initial: MessageDispatchCommand,
  // Rebuilds the command before a resend, for choices that can go stale while
  // the socket is down. The command id stays the same.
  refresh?: (command: MessageDispatchCommand) => Effect.Effect<MessageDispatchCommand, E, R>,
) {
  const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
  // Final: the composer shows it and does not send again on top of these retries.
  const unconfirmed = (message: string) =>
    new EnvironmentSendUnconfirmedError({
      environmentId: supervisor.target.environmentId,
      message: `${supervisor.target.label} ${message}`,
    });
  const attempt = (command: MessageDispatchCommand) =>
    dispatch(command).pipe(
      Effect.timeoutOrElse({
        duration: MESSAGE_DISPATCH_TIMEOUT,
        orElse: () =>
          Effect.fail(
            unconfirmed(
              "did not confirm the message within 60 seconds. It may still arrive, so check the thread before sending it again.",
            ),
          ),
      }),
    );
  // A send that is lost for good fails with an error the composer shows; an
  // interrupt would make the composer drop the message without a word.
  const lostForGood = () =>
    Effect.fail(
      unconfirmed(
        "lost the connection before it confirmed the message. It may still arrive, so check the thread before sending it again.",
      ),
    );
  const sessionGone = Effect.fnUntraced(function* (
    attemptSession: Option.Option<RpcSession.RpcSession>,
  ) {
    const current = yield* SubscriptionRef.get(supervisor.session);
    if (Option.isNone(attemptSession) || Option.isNone(current)) return true;
    if (current.value !== attemptSession.value) return true;
    // The protocol fails `closed` before it fails the requests on that socket,
    // so a socket that closed already shows it here. A live socket never
    // completes it, and the check does not wait.
    return yield* Effect.raceFirst(
      attemptSession.value.closed.pipe(Effect.exit, Effect.as(true)),
      Effect.succeed(false),
    );
  });
  // Waits for a session other than the one that dropped, unless the supervisor
  // stops trying: the app disconnected, or the connection is blocked. A change
  // only wakes the wait: the stream can still hand over a session that is
  // already gone, and taking it would spin on a missing session, so the wait
  // looks at the session the supervisor holds now.
  const nextSession = (lost: Option.Option<RpcSession.RpcSession>) =>
    Effect.raceFirst(
      SubscriptionRef.changes(supervisor.session).pipe(
        Stream.mapEffect(() => SubscriptionRef.get(supervisor.session)),
        Stream.filter(
          (session) =>
            Option.isSome(session) && !(Option.isSome(lost) && session.value === lost.value),
        ),
        Stream.runHead,
      ),
      SubscriptionRef.changes(supervisor.state).pipe(
        Stream.filter((state) => state.phase === "available" || state.phase === "blocked"),
        Stream.runHead,
        Effect.as(Option.none()),
      ),
    );
  // Only the session closing interrupts a request on its own, and that can beat
  // the protocol error.
  const lostTransport = (cause: Cause.Cause<unknown>) =>
    Cause.hasInterruptsOnly(cause) ||
    cause.reasons.some((reason) => reason._tag === "Fail" && isRpcClientError(reason.error));
  // A request that found no session never reached a socket.
  const noSession = (cause: Cause.Cause<unknown>) =>
    cause.reasons.some(
      (reason) =>
        reason._tag === "Fail" &&
        (reason.error as { readonly _tag?: unknown })._tag === "EnvironmentRpcUnavailableError",
    );
  const send = Effect.gen(function* () {
    let command = initial;
    // Counts only resends of attempts that went out on a socket; the deadline
    // bounds the rest.
    let resends = 0;
    for (let first = true; ; first = false) {
      const attemptSession = yield* SubscriptionRef.get(supervisor.session);
      // A child fiber: interrupting this send stops the wait here and is never
      // mistaken for a dropped socket. It starts at once, so a command sent
      // after this message cannot reach the socket before it.
      const exit = yield* Fiber.await(
        yield* Effect.forkChild(attempt(command), { startImmediately: true }),
      );
      if (Exit.isSuccess(exit)) return exit.value;
      // A resend that found no session never left this window: the socket that
      // served the refresh dropped before it. It waits for the next one too.
      const unsent = noSession(exit.cause);
      if (!lostTransport(exit.cause) && !(unsent && !first)) return yield* exit;
      // A protocol error on a session that is still up (a reply that fails to
      // decode) brings no next session, so it fails now.
      if (!Cause.hasInterruptsOnly(exit.cause) && !(yield* sessionGone(attemptSession)))
        return yield* exit;
      if (!unsent) {
        if (resends >= MAX_LOST_TRANSPORT_RESENDS) return yield* lostForGood();
        resends += 1;
      }
      // Wait for a session other than the one that dropped, then rebuild the
      // command on it. A refresh that loses its own socket waits for the next one.
      let lostSession = attemptSession;
      for (;;) {
        const replacement = yield* nextSession(lostSession);
        if (Option.isNone(replacement)) return yield* lostForGood();
        if (refresh === undefined) break;
        const refreshSession = yield* SubscriptionRef.get(supervisor.session);
        const refreshed = yield* Fiber.await(
          yield* Effect.forkChild(refresh(command), { startImmediately: true }),
        );
        if (Exit.isSuccess(refreshed)) {
          command = refreshed.value;
          break;
        }
        // The socket can also drop before the read acquires it.
        if (!lostTransport(refreshed.cause) && !noSession(refreshed.cause)) return yield* refreshed;
        if (!Cause.hasInterruptsOnly(refreshed.cause) && !(yield* sessionGone(refreshSession)))
          return yield* refreshed;
        lostSession = refreshSession;
      }
    }
  });
  return yield* send;
});

// A host without server-resolved command context takes the mode the client
// picked against the run it names. A resend works it out again from a fresh
// projection, because that run may have finished while the socket was down.
const clientResolvedDispatchMode = (
  projection: OrchestrationV2ThreadProjection,
  requestedMode: "auto" | "queue" | "steer" | "restart",
): NonNullable<MessageDispatchCommand["dispatchMode"]> => {
  const activeRun = projection.runs.findLast(
    (run) =>
      run.status === "preparing" ||
      run.status === "starting" ||
      run.status === "running" ||
      run.status === "waiting",
  );
  if (activeRun === undefined) return { type: "start_immediately" };
  const activeProviderThread = projection.providerThreads.find(
    (thread) => thread.id === activeRun.providerThreadId,
  );
  const activeProviderSession =
    activeProviderThread?.providerSessionId === null ||
    activeProviderThread?.providerSessionId === undefined
      ? undefined
      : projection.providerSessions.find(
          (session) => session.id === activeProviderThread.providerSessionId,
        );
  const turnCapabilities = activeProviderSession?.capabilities.turns;
  return requestedMode === "steer"
    ? { type: "steer_active", targetRunId: activeRun.id }
    : requestedMode === "restart"
      ? { type: "restart_active", targetRunId: activeRun.id }
      : requestedMode === "queue"
        ? { type: "queue_after_active" }
        : turnCapabilities?.supportsActiveSteering === true
          ? { type: "steer_active", targetRunId: activeRun.id }
          : turnCapabilities?.supportsQueuedMessages === true
            ? { type: "queue_after_active" }
            : turnCapabilities?.supportsSteeringByInterruptRestart === true
              ? { type: "restart_active", targetRunId: activeRun.id }
              : { type: "queue_after_active" };
};

const getProjection = (threadId: ThreadId) =>
  request(ORCHESTRATION_V2_WS_METHODS.getThreadProjection, { threadId });

const supportsServerResolvedCommandContext = Effect.fn(
  "EnvironmentCommands.supportsServerResolvedCommandContext",
)(function* () {
  const config = yield* getInitialServerConfig();
  return config.environment.capabilities.serverResolvedCommandContext === true;
});

const persistAttachments = Effect.fn("EnvironmentCommands.persistAttachments")(function* (
  threadId: ThreadId,
  messageId: MessageId,
  attachments: ReadonlyArray<ChatAttachment | UploadChatAttachment>,
) {
  const stored = attachments.filter(
    (attachment): attachment is ChatAttachment => !("dataUrl" in attachment),
  );
  const uploads = attachments.filter(
    (attachment): attachment is UploadChatAttachment => "dataUrl" in attachment,
  );
  if (uploads.length === 0) return stored;
  const result = yield* request(WS_METHODS.assetsPersistChatAttachments, {
    threadId,
    messageId,
    attachments: uploads,
  });
  if (stored.length === 0) return result.attachments;
  const byUpload = new Map(
    uploads.map((attachment, index) => [attachment, result.attachments[index]]),
  );
  return attachments.flatMap((attachment) => {
    if (!("dataUrl" in attachment)) return [attachment];
    const persisted = byUpload.get(attachment);
    return persisted === undefined ? [] : [persisted];
  });
});

const mutateProject = Effect.fn("EnvironmentCommands.mutateProject")(function* (
  mutation:
    | {
        readonly type: "project.create";
        readonly commandId: CommandId;
        readonly projectId: ProjectId;
        readonly title: string;
        readonly workspaceRoot: string | null;
        readonly createWorkspaceRootIfMissing?: boolean;
        readonly defaultModelSelection?: ModelSelection | null;
        readonly scripts?: ReadonlyArray<ProjectScript>;
      }
    | {
        readonly type: "project.update";
        readonly commandId: CommandId;
        readonly projectId: ProjectId;
        readonly title?: string;
        readonly defaultModelSelection?: ModelSelection | null;
        readonly scripts?: ReadonlyArray<ProjectScript>;
      }
    | {
        readonly type: "project.delete";
        readonly commandId: CommandId;
        readonly projectId: ProjectId;
        readonly force?: boolean;
      }
    | {
        readonly type: "project.folder.change";
        readonly commandId: CommandId;
        readonly projectId: ProjectId;
        readonly workspaceRoot: string;
        readonly confirmDifferentRepository?: boolean;
        readonly confirmPlanningImpact?: boolean;
      }
    | {
        readonly type: "project.folder.detach";
        readonly commandId: CommandId;
        readonly projectId: ProjectId;
      },
) {
  return yield* request(WS_METHODS.projectsMutate, mutation);
});

export const createProject = Effect.fn("EnvironmentCommands.createProject")(function* (
  input: CreateProjectInput,
) {
  return yield* mutateProject({
    type: "project.create",
    commandId: yield* allocateCommandId(input),
    projectId: input.projectId,
    title: input.title,
    workspaceRoot: input.workspaceRoot,
    ...(input.createWorkspaceRootIfMissing === undefined
      ? {}
      : { createWorkspaceRootIfMissing: input.createWorkspaceRootIfMissing }),
    ...(input.defaultModelSelection === undefined
      ? {}
      : { defaultModelSelection: input.defaultModelSelection }),
    ...(input.scripts === undefined ? {} : { scripts: input.scripts }),
  });
});

export const updateProject = Effect.fn("EnvironmentCommands.updateProject")(function* (
  input: UpdateProjectInput,
) {
  return yield* mutateProject({
    type: "project.update",
    ...(input.workspaceSettings === undefined
      ? {}
      : { workspaceSettings: input.workspaceSettings }),
    commandId: yield* allocateCommandId(input),
    projectId: input.projectId,
    ...(input.title === undefined ? {} : { title: input.title }),
    ...(input.defaultModelSelection === undefined
      ? {}
      : { defaultModelSelection: input.defaultModelSelection }),
    ...(input.autoPull === undefined ? {} : { autoPull: input.autoPull }),
    ...(input.projectIcon === undefined ? {} : { projectIcon: input.projectIcon }),
    ...(input.faviconPath === undefined ? {} : { faviconPath: input.faviconPath }),
    ...(input.defaultThreadEnvMode === undefined
      ? {}
      : { defaultThreadEnvMode: input.defaultThreadEnvMode }),
    ...(input.scripts === undefined ? {} : { scripts: input.scripts }),
  });
});

/** Moves a project to another folder; its threads follow from their next turn. */
export const changeProjectFolder = Effect.fn("EnvironmentCommands.changeProjectFolder")(function* (
  input: ChangeProjectFolderInput,
) {
  return yield* mutateProject({
    type: "project.folder.change",
    commandId: yield* allocateCommandId(input),
    projectId: input.projectId,
    workspaceRoot: input.workspaceRoot,
    ...(input.confirmDifferentRepository === undefined
      ? {}
      : { confirmDifferentRepository: input.confirmDifferentRepository }),
    ...(input.confirmPlanningImpact === undefined
      ? {}
      : { confirmPlanningImpact: input.confirmPlanningImpact }),
  });
});

/**
 * Detaches the project's folder: the project keeps its threads, goal, instructions and
 * memory, and its threads run in its app folder. Nothing on disk is deleted.
 */
export const detachProjectFolder = Effect.fn("EnvironmentCommands.detachProjectFolder")(function* (
  input: DetachProjectFolderInput,
) {
  return yield* mutateProject({
    type: "project.folder.detach",
    commandId: yield* allocateCommandId(input),
    projectId: input.projectId,
  });
});

export const deleteProject = Effect.fn("EnvironmentCommands.deleteProject")(function* (
  input: DeleteProjectInput,
) {
  return yield* mutateProject({
    type: "project.delete",
    ...(input.confirmationTitle === undefined
      ? {}
      : { confirmationTitle: input.confirmationTitle }),
    commandId: yield* allocateCommandId(input),
    projectId: input.projectId,
    ...(input.force === undefined ? {} : { force: input.force }),
  });
});

export const createThread = Effect.fn("EnvironmentCommands.createThread")(function* (
  input: CreateThreadInput,
) {
  return yield* dispatch({
    type: "thread.create",
    commandId: yield* allocateCommandId(input),
    createdBy: "user",
    creationSource: input.creationSource ?? "web",
    threadId: input.threadId,
    projectId: input.projectId,
    title: input.title,
    modelSelection: input.modelSelection,
    runtimeMode: input.runtimeMode,
    interactionMode: input.interactionMode,
    branch: input.branch,
    worktreePath: input.worktreePath,
  });
});

function simpleThreadCommand(
  type:
    | "thread.delete"
    | "thread.archive"
    | "thread.unarchive"
    | "thread.settle"
    | "thread.pin"
    | "thread.unpin",
  input: ThreadCommandInput,
) {
  return allocateCommandId(input).pipe(
    Effect.flatMap((commandId) => dispatch({ type, commandId, threadId: input.threadId })),
  );
}

export const deleteThread = Effect.fn("EnvironmentCommands.deleteThread")(function* (
  input: DeleteThreadInput,
) {
  return yield* simpleThreadCommand("thread.delete", input);
});

export const archiveThread = Effect.fn("EnvironmentCommands.archiveThread")(function* (
  input: ArchiveThreadInput,
) {
  return yield* simpleThreadCommand("thread.archive", input);
});

export const unarchiveThread = Effect.fn("EnvironmentCommands.unarchiveThread")(function* (
  input: UnarchiveThreadInput,
) {
  return yield* simpleThreadCommand("thread.unarchive", input);
});

export const settleThread = Effect.fn("EnvironmentCommands.settleThread")(function* (
  input: SettleThreadInput,
) {
  return yield* simpleThreadCommand("thread.settle", input);
});

export const pinThread = Effect.fn("EnvironmentCommands.pinThread")(function* (
  input: PinThreadInput,
) {
  const commandId = yield* allocateCommandId(input);
  return yield* dispatch({
    type: "thread.pin",
    commandId,
    threadId: input.threadId,
    ...(input.orderKey === undefined ? {} : { orderKey: input.orderKey }),
  });
});

export interface SetThreadAutoSettleInput extends ThreadCommandInput {
  readonly enabled: boolean;
}
export const setThreadAutoSettle = Effect.fn("EnvironmentCommands.setThreadAutoSettle")(function* (
  input: SetThreadAutoSettleInput,
) {
  return yield* dispatch({
    type: "thread.auto-settle.set",
    commandId: yield* allocateCommandId(input),
    threadId: input.threadId,
    enabled: input.enabled,
  });
});

export interface SetThreadAdvisorModeInput extends ThreadCommandInput {
  /** The thread's own choice; null follows the project again. */
  readonly advisorMode: ThreadAdvisorMode | null;
}
export const setThreadAdvisorMode = Effect.fn("EnvironmentCommands.setThreadAdvisorMode")(
  function* (input: SetThreadAdvisorModeInput) {
    return yield* dispatch({
      type: "thread.advisor-mode.set",
      commandId: yield* allocateCommandId(input),
      threadId: input.threadId,
      advisorMode: input.advisorMode,
    });
  },
);

export interface SetThreadReviewModeInput extends ThreadCommandInput {
  /** The thread's own adversarial review choice; null follows the project again. */
  readonly reviewMode: ThreadReviewMode | null;
}
export const setThreadReviewMode = Effect.fn("EnvironmentCommands.setThreadReviewMode")(function* (
  input: SetThreadReviewModeInput,
) {
  return yield* dispatch({
    type: "thread.review-mode.set",
    commandId: yield* allocateCommandId(input),
    threadId: input.threadId,
    reviewMode: input.reviewMode,
  });
});

export const reorderPinnedThread = Effect.fn("EnvironmentCommands.reorderPinnedThread")(function* (
  input: ReorderPinnedThreadInput,
) {
  const commandId = yield* allocateCommandId(input);
  return yield* dispatch({
    type: "thread.pin.reorder",
    commandId,
    threadId: input.threadId,
    orderKey: input.orderKey,
  });
});

export const reorderActiveThread = Effect.fn("EnvironmentCommands.reorderActiveThread")(function* (
  input: ReorderActiveThreadInput,
) {
  return yield* dispatch({
    type: "thread.active.reorder",
    commandId: yield* allocateCommandId(input),
    threadId: input.threadId,
    orderKey: input.orderKey,
  });
});

export const unpinThread = Effect.fn("EnvironmentCommands.unpinThread")(function* (
  input: UnpinThreadInput,
) {
  return yield* simpleThreadCommand("thread.unpin", input);
});

export const unsettleThread = Effect.fn("EnvironmentCommands.unsettleThread")(function* (
  input: UnsettleThreadInput,
) {
  return yield* dispatch({
    type: "thread.unsettle",
    commandId: yield* allocateCommandId(input),
    threadId: input.threadId,
    reason: input.reason,
  });
});

export const snoozeThread = Effect.fn("EnvironmentCommands.snoozeThread")(function* (
  input: SnoozeThreadInput,
) {
  return yield* dispatch({
    type: "thread.snooze",
    commandId: yield* allocateCommandId(input),
    threadId: input.threadId,
    snoozedUntil: input.snoozedUntil,
  });
});

export const unsnoozeThread = Effect.fn("EnvironmentCommands.unsnoozeThread")(function* (
  input: UnsnoozeThreadInput,
) {
  return yield* dispatch({
    type: "thread.unsnooze",
    commandId: yield* allocateCommandId(input),
    threadId: input.threadId,
    reason: input.reason,
  });
});

export const visitThread = Effect.fn("EnvironmentCommands.visitThread")(function* (
  input: VisitThreadInput,
) {
  return yield* dispatch({
    type: "thread.visit",
    commandId: yield* allocateCommandId(input),
    threadId: input.threadId,
    visitedAt: input.visitedAt,
  });
});

export const markThreadUnread = Effect.fn("EnvironmentCommands.markThreadUnread")(function* (
  input: MarkThreadUnreadInput,
) {
  return yield* dispatch({
    type: "thread.mark-unread",
    commandId: yield* allocateCommandId(input),
    threadId: input.threadId,
  });
});

export const updateThreadMetadata = Effect.fn("EnvironmentCommands.updateThreadMetadata")(
  function* (input: UpdateThreadMetadataInput) {
    const commandId = yield* allocateCommandId(input);
    let result = null;
    if (
      input.title !== undefined ||
      input.branch !== undefined ||
      input.worktreePath !== undefined ||
      input.regenerateTitle !== undefined ||
      input.linkedPullRequest !== undefined ||
      input.limitRecovery !== undefined ||
      input.dismissReportBlocker === true
    ) {
      result = yield* dispatch({
        type: "thread.metadata.update",
        ...(input.limitRecovery === undefined ? {} : { limitRecovery: input.limitRecovery }),
        commandId,
        threadId: input.threadId,
        ...(input.title === undefined ? {} : { title: input.title }),
        ...(input.branch === undefined ? {} : { branch: input.branch }),
        ...(input.worktreePath === undefined ? {} : { worktreePath: input.worktreePath }),
        ...(input.expectedWorktreePath === undefined
          ? {}
          : { expectedWorktreePath: input.expectedWorktreePath }),
        ...(input.expectedEmpty === undefined ? {} : { expectedEmpty: input.expectedEmpty }),
        ...(input.dismissReportBlocker === true ? { dismissReportBlocker: true as const } : {}),
        ...(input.regenerateTitle === undefined ? {} : { regenerateTitle: input.regenerateTitle }),
        ...(input.linkedPullRequest === undefined
          ? {}
          : { linkedPullRequest: input.linkedPullRequest }),
      });
    }
    if (input.modelSelection !== undefined) {
      const type = (yield* supportsServerResolvedCommandContext())
        ? ("thread.model-selection.set" as const)
        : modelSelectionCommandType(
            (yield* getProjection(input.threadId)).thread.providerInstanceId,
            input.modelSelection,
          );
      result = yield* dispatch({
        type,
        commandId: result === null ? commandId : CommandId.make(`${commandId}:model-selection`),
        threadId: input.threadId,
        modelSelection: input.modelSelection,
      });
    }
    return result ?? { sequence: 0 };
  },
);

export const setThreadRuntimeMode = Effect.fn("EnvironmentCommands.setThreadRuntimeMode")(
  function* (input: SetThreadRuntimeModeInput) {
    return yield* dispatch({
      type: "thread.runtime-mode.set",
      commandId: yield* allocateCommandId(input),
      threadId: input.threadId,
      runtimeMode: input.runtimeMode,
      ...(input.applyOnNextTurn === undefined ? {} : { applyOnNextTurn: input.applyOnNextTurn }),
    });
  },
);

export const setThreadInteractionMode = Effect.fn("EnvironmentCommands.setThreadInteractionMode")(
  function* (input: SetThreadInteractionModeInput) {
    return yield* dispatch({
      type: "thread.interaction-mode.set",
      commandId: yield* allocateCommandId(input),
      threadId: input.threadId,
      interactionMode: input.interactionMode,
    });
  },
);

export const startThreadTurn = Effect.fn("EnvironmentCommands.startThreadTurn")(function* (
  input: StartThreadTurnInput,
) {
  const commandId = yield* allocateCommandId(input);
  if (
    input.manualCodexCreditIntent !== undefined &&
    !manualCreditDispatchAllowed({
      createdBy: "user",
      creationSource: input.creationSource ?? "web",
      dispatchMode:
        input.dispatchMode === undefined ||
        input.dispatchMode === "auto" ||
        input.dispatchMode === "start"
          ? "start_immediately"
          : input.dispatchMode,
      manualContinuationOfRunId: input.manualContinuationOfRunId,
      sourcePlanRef: input.sourceProposedPlan,
      text: input.message.text,
    })
  ) {
    return yield* new OrchestrationDispatchCommandError({
      message:
        "Existing credits require a fresh explicit human Send, without queue, steering or continuation.",
    });
  }
  const attachments = yield* persistAttachments(
    input.threadId,
    input.message.messageId,
    input.message.attachments,
  );
  const context = remapComposerContextAttachments(
    input.message.context,
    input.message.attachments,
    attachments,
  );
  const bootstrap = input.bootstrap?.createThread;
  const prepareWorktree = input.bootstrap?.prepareWorktree;
  if (bootstrap !== undefined || prepareWorktree !== undefined) {
    const existingProjection =
      bootstrap === undefined ? yield* getProjection(input.threadId) : null;
    const thread = bootstrap ?? existingProjection!.thread;
    const workspaceStrategy =
      prepareWorktree !== undefined
        ? {
            type: "worktree" as const,
            baseRef: prepareWorktree.baseBranch,
            ...(prepareWorktree.branch === undefined ? {} : { branch: prepareWorktree.branch }),
            ...(prepareWorktree.startFromOrigin === undefined
              ? {}
              : { startFromOrigin: prepareWorktree.startFromOrigin }),
            ...(prepareWorktree.repositories === undefined ||
            prepareWorktree.repositories.length === 0
              ? {}
              : {
                  repositories: [...prepareWorktree.repositories],
                  ...(prepareWorktree.repositories.length === 1 &&
                  prepareWorktree.repositoryBaseBranch !== undefined
                    ? { repositoryBaseRef: prepareWorktree.repositoryBaseBranch }
                    : {}),
                }),
          }
        : bootstrap?.worktreePath
          ? {
              type: "existing_worktree" as const,
              worktreePath: bootstrap.worktreePath,
              ...(bootstrap.branch === null ? {} : { branch: bootstrap.branch }),
            }
          : {
              type: "root" as const,
              ...(bootstrap?.branch === null || bootstrap?.branch === undefined
                ? {}
                : { branch: bootstrap.branch }),
            };
    return yield* request(ORCHESTRATION_V2_WS_METHODS.launchThread, {
      commandId,
      creationSource: input.creationSource ?? "web",
      threadId: input.threadId,
      ...(bootstrap === undefined ? { reuseExistingThread: true } : {}),
      projectId: thread.projectId,
      title: input.titleSeed ?? thread.title,
      generateTitle: input.titleSeed !== undefined,
      modelSelection: input.modelSelection ?? thread.modelSelection,
      ...(bootstrap !== undefined && input.modelUnnamed === true ? { modelUnnamed: true } : {}),
      runtimeMode: input.runtimeMode,
      interactionMode: input.interactionMode,
      workspaceStrategy,
      initialMessage: {
        ...(input.manualCodexCreditIntent
          ? { manualCodexCreditIntent: input.manualCodexCreditIntent }
          : {}),
        messageId: input.message.messageId,
        text: input.message.text,
        ...(context ? { context } : {}),
        attachments,
      },
    });
  }

  // The deadline covers the projection read too: a host that keeps the socket
  // but never answers it would otherwise hold the send, and the Stop behind it.
  return yield* withSendDeadline(
    Effect.gen(function* () {
      const requestedMode = input.dispatchMode ?? "auto";
      if (requestedMode === "start") {
        return yield* dispatchMessage({
          type: "message.dispatch",
          ...(input.manualCodexCreditIntent
            ? { manualCodexCreditIntent: input.manualCodexCreditIntent }
            : {}),
          commandId,
          createdBy: "user",
          creationSource: input.creationSource ?? "web",
          threadId: input.threadId,
          messageId: input.message.messageId,
          ...(input.manualContinuationOfRunId === undefined
            ? {}
            : { manualContinuationOfRunId: input.manualContinuationOfRunId }),
          text: input.message.text,
          ...(context ? { context } : {}),
          attachments,
          ...(input.modelSelection === undefined ? {} : { modelSelection: input.modelSelection }),
          ...(input.modelSelection && input.modelSelectionExplicit
            ? { modelSelectionExplicit: true }
            : {}),
          ...(input.sourceProposedPlan === undefined
            ? {}
            : { sourcePlanRef: input.sourceProposedPlan }),
          dispatchMode: { type: "start_immediately" },
        });
      }

      const serverResolvesCommandContext = yield* supportsServerResolvedCommandContext();
      const projection = serverResolvesCommandContext ? null : yield* getProjection(input.threadId);
      const dispatchMode =
        projection === null
          ? requestedMode === "queue"
            ? ({ type: "queue_after_active" } as const)
            : ({ type: "start_immediately" } as const)
          : clientResolvedDispatchMode(projection, requestedMode);
      const shouldSendTitleSeed =
        input.titleSeed !== undefined &&
        (serverResolvesCommandContext || projection?.messages.length === 0);
      return yield* dispatchMessage(
        {
          type: "message.dispatch",
          ...(input.manualCodexCreditIntent
            ? { manualCodexCreditIntent: input.manualCodexCreditIntent }
            : {}),
          commandId,
          createdBy: "user",
          creationSource: input.creationSource ?? "web",
          threadId: input.threadId,
          messageId: input.message.messageId,
          text: input.message.text,
          ...(context ? { context } : {}),
          attachments,
          ...(shouldSendTitleSeed ? { titleSeed: input.titleSeed } : {}),
          ...(input.modelSelection === undefined ? {} : { modelSelection: input.modelSelection }),
          ...(input.modelSelection && input.modelSelectionExplicit
            ? { modelSelectionExplicit: true }
            : {}),
          ...(input.sourceProposedPlan === undefined
            ? {}
            : { sourcePlanRef: input.sourceProposedPlan }),
          ...(serverResolvesCommandContext && requestedMode !== "queue"
            ? { deliveryIntent: requestedMode }
            : {}),
          dispatchMode,
        },
        serverResolvesCommandContext
          ? undefined
          : (command) =>
              getProjection(input.threadId).pipe(
                Effect.map((current) => ({
                  ...command,
                  dispatchMode: clientResolvedDispatchMode(current, requestedMode),
                })),
              ),
      );
    }),
  );
});

/**
 * Stop for the thread's latest work: interrupts the active run, or the settled run whose
 * background work still runs. With no run to stop, it ends the thread's pull request
 * watches, the only background work that has no run.
 */
export const interruptThreadTurn = Effect.fn("EnvironmentCommands.interruptThreadTurn")(function* (
  input: InterruptThreadTurnInput,
) {
  let runId = input.runId ?? (input.turnId as RunId | undefined);
  if (runId === undefined) {
    const projection = yield* getProjection(input.threadId);
    runId = projection.runs.findLast(
      (run) =>
        run.status === "preparing" ||
        run.status === "starting" ||
        run.status === "running" ||
        run.status === "waiting",
    )?.id;
    if (runId === undefined) {
      const latestRun = projection.runs.at(-1);
      if (
        derivePendingBackgroundWork({
          latestRun,
          providerThreads: projection.providerThreads,
          turnItems: projection.turnItems,
          activeProviderThreadId: projection.thread.activeProviderThreadId,
          runs: projection.runs,
        }).length > 0
      ) {
        runId = latestRun?.id;
      }
    }
    if (runId === undefined) {
      let result = { sequence: 0 };
      for (const link of visibleThreadPullRequests(projection.thread.pullRequests ?? [])) {
        if (link.watch === undefined) continue;
        result = yield* dispatch({
          type: "thread.pull-request.watch",
          commandId: yield* allocateCommandId(result.sequence === 0 ? input : {}),
          threadId: input.threadId,
          host: link.host,
          repository: link.repository,
          number: link.number,
          watching: false,
        });
      }
      return result;
    }
  }
  if (runId === undefined) return { sequence: 0 };
  return yield* dispatch({
    type: "run.interrupt",
    commandId: yield* allocateCommandId(input),
    threadId: input.threadId,
    runId,
    holdQueue: true,
  });
});

export const respondToThreadApproval = Effect.fn("EnvironmentCommands.respondToThreadApproval")(
  function* (input: RespondToThreadApprovalInput) {
    return yield* dispatch({
      type: "runtime-request.respond",
      commandId: yield* allocateCommandId(input),
      threadId: input.threadId,
      requestId: input.requestId,
      decision: input.decision,
      ...(input.answers === undefined ? {} : { answers: input.answers }),
    });
  },
);

export const respondToThreadUserInput = Effect.fn("EnvironmentCommands.respondToThreadUserInput")(
  function* (input: RespondToThreadUserInputInput) {
    return yield* dispatch({
      type: "runtime-request.respond",
      commandId: yield* allocateCommandId(input),
      threadId: input.threadId,
      requestId: input.requestId,
      answers: input.answers,
      ...(input.attachmentsByQuestionId === undefined
        ? {}
        : { attachmentsByQuestionId: input.attachmentsByQuestionId }),
      ...(input.answeredInChat === true ? { answeredInChat: true } : {}),
    });
  },
);

export const dismissThreadUserInput = Effect.fn("EnvironmentCommands.dismissThreadUserInput")(
  function* (input: DismissThreadUserInputInput) {
    return yield* dispatch({
      type: "thread.user-input.dismiss",
      commandId: yield* allocateCommandId(input),
      threadId: input.threadId,
      requestId: input.requestId,
    });
  },
);

export const revertThreadCheckpoint = Effect.fn("EnvironmentCommands.revertThreadCheckpoint")(
  function* (input: RevertThreadCheckpointInput) {
    if (
      input.checkpointId !== undefined &&
      input.scopeId !== undefined &&
      (yield* supportsServerResolvedCommandContext())
    ) {
      return yield* dispatch({
        type: "checkpoint.rollback",
        ...(input.restoreFiles === undefined ? {} : { restoreFiles: input.restoreFiles }),
        commandId: yield* allocateCommandId(input),
        threadId: input.threadId,
        scopeId: CheckpointScopeId.make(input.scopeId),
        checkpointId: CheckpointId.make(input.checkpointId),
      });
    }
    const projection = yield* getProjection(input.threadId);
    const checkpoint =
      projection.checkpoints.find(
        (candidate) => candidate.id === input.checkpointId && candidate.scopeId === input.scopeId,
      ) ??
      projection.checkpoints.findLast((candidate) =>
        input.turnCount === 0
          ? candidate.ordinalWithinScope === 0 && candidate.appRunOrdinal === null
          : candidate.appRunOrdinal === input.turnCount,
      );
    if (checkpoint === undefined || checkpoint.status !== "ready") {
      const target =
        input.checkpointId === undefined
          ? `run ordinal ${input.turnCount ?? "unknown"}`
          : `checkpoint ${input.checkpointId}`;
      return yield* new OrchestrationV2CheckpointUnavailableError({
        threadId: input.threadId,
        target,
      });
    }
    return yield* dispatch({
      type: "checkpoint.rollback",
      ...(input.restoreFiles === undefined ? {} : { restoreFiles: input.restoreFiles }),
      commandId: yield* allocateCommandId(input),
      threadId: input.threadId,
      scopeId: checkpoint.scopeId,
      checkpointId: checkpoint.id,
    });
  },
);

export const stopThreadSession = Effect.fn("EnvironmentCommands.stopThreadSession")(function* (
  input: StopThreadSessionInput,
) {
  const projection = yield* getProjection(input.threadId);
  const commandId = yield* allocateCommandId(input);
  let result = { sequence: 0 };
  for (const session of projection.providerSessions) {
    result = yield* dispatch({
      type: "provider-session.detach",
      commandId: CommandId.make(`${commandId}:detach:${session.id}`),
      threadId: input.threadId,
      providerSessionId: session.id,
      reason: "client-requested",
    });
  }
  return result;
});

export const forkThreadFromRun = Effect.fn("EnvironmentCommands.forkThreadFromRun")(function* (
  input: ForkThreadFromRunInput,
) {
  return yield* dispatch({
    type: "thread.fork",
    commandId: yield* allocateCommandId(input),
    createdBy: "user",
    creationSource: input.creationSource ?? "web",
    sourceThreadId: input.sourceThreadId,
    targetThreadId: input.targetThreadId,
    sourcePoint: { type: "run", runId: input.runId },
    ...(input.title === undefined ? {} : { title: input.title }),
  });
});

export const startAdversarialReview = Effect.fn("EnvironmentCommands.startAdversarialReview")(
  function* (input: StartAdversarialReviewInput) {
    return yield* request(ORCHESTRATION_V2_WS_METHODS.startAdversarialReview, {
      commandId: yield* allocateCommandId(input),
      threadId: input.threadId,
      ...(input.reviewer === undefined ? {} : { reviewer: input.reviewer }),
      ...(input.tier === undefined ? {} : { tier: input.tier }),
    });
  },
);

export const moveThreadToProject = Effect.fn("EnvironmentCommands.moveThreadToProject")(function* (
  input: MoveThreadToProjectInput,
) {
  const text = input.start?.text.trim() ?? "";
  return yield* dispatch({
    type: "thread.move-to-project",
    commandId: yield* allocateCommandId(input),
    createdBy: "user",
    creationSource: input.creationSource ?? "web",
    threadId: input.threadId,
    targetProjectId: input.targetProjectId,
    targetThreadId: input.targetThreadId,
    ...(input.start === undefined || text.length === 0
      ? {}
      : { start: { messageId: input.start.messageId, text } }),
  });
});

export interface ThreadOpeningRequest {
  readonly text: string;
  readonly attachmentCount: number;
}

/**
 * The request a thread was started with: its first user-role message that is
 * not a wake. A move offers it as the new thread's opening request.
 */
export function threadOpeningRequest(
  messages: ReadonlyArray<
    Pick<OrchestrationV2ConversationMessage, "role" | "text" | "attachments"> & {
      readonly notification?: unknown;
      readonly delegatedCompletion?: unknown;
    }
  >,
): ThreadOpeningRequest | null {
  const message = messages.find(
    (candidate) =>
      candidate.role === "user" &&
      candidate.notification === undefined &&
      candidate.delegatedCompletion === undefined &&
      candidate.text.trim().length > 0,
  );
  return message === undefined
    ? null
    : { text: message.text.trim(), attachmentCount: message.attachments.length };
}

export const readThreadOpeningRequest = Effect.fn("EnvironmentCommands.readThreadOpeningRequest")(
  function* (input: ThreadCommandInput) {
    return threadOpeningRequest((yield* getProjection(input.threadId)).messages);
  },
);

export const mergeThreadBack = Effect.fn("EnvironmentCommands.mergeThreadBack")(function* (
  input: MergeThreadBackInput,
) {
  return yield* dispatch({
    type: "thread.merge_back",
    commandId: yield* allocateCommandId(input),
    createdBy: "user",
    creationSource: input.creationSource ?? "web",
    sourceThreadId: input.sourceThreadId,
    targetThreadId: input.targetThreadId,
    sourcePoint: { type: "run", runId: input.runId },
  });
});

export const resumeThreadQueue = Effect.fn("EnvironmentCommands.resumeThreadQueue")(function* (
  input: ThreadCommandInput,
) {
  return yield* dispatch({
    type: "queue.resume",
    commandId: yield* allocateCommandId(input),
    threadId: input.threadId,
  });
});

export const reorderQueuedRun = Effect.fn("EnvironmentCommands.reorderQueuedRun")(function* (
  input: ReorderQueuedRunInput,
) {
  return yield* dispatch({
    type: "queued-run.reorder",
    commandId: yield* allocateCommandId(input),
    threadId: input.threadId,
    runId: input.runId,
    beforeRunId: input.beforeRunId,
  });
});

export const promoteQueuedRun = Effect.fn("EnvironmentCommands.promoteQueuedRun")(function* (
  input: PromoteQueuedRunInput,
) {
  return yield* dispatch({
    type: "queued-message.promote-to-steer",
    commandId: yield* allocateCommandId(input),
    threadId: input.threadId,
    queuedRunId: input.queuedRunId,
    targetRunId: input.targetRunId,
  });
});

export const cancelQueuedRun = Effect.fn("EnvironmentCommands.cancelQueuedRun")(function* (
  input: CancelQueuedRunInput,
) {
  return yield* dispatch({
    type: "queued-run.cancel",
    commandId: yield* allocateCommandId(input),
    threadId: input.threadId,
    runId: input.runId,
  });
});

export const retryWorkspacePreparation = Effect.fn("EnvironmentCommands.retryWorkspacePreparation")(
  function* (input: RetryWorkspacePreparationInput) {
    return yield* dispatch({
      type: "prepared-run.retry",
      commandId: yield* allocateCommandId(input),
      threadId: input.threadId,
      runId: input.runId,
    });
  },
);

export const editQueuedRun = Effect.fn("EnvironmentCommands.editQueuedRun")(function* (
  input: EditQueuedRunInput,
) {
  const attachments =
    input.edit === undefined
      ? undefined
      : yield* persistAttachments(input.threadId, input.edit.messageId, input.edit.attachments);
  return yield* dispatch({
    type: "queued-run.edit",
    commandId: yield* allocateCommandId(input),
    threadId: input.threadId,
    runId: input.runId,
    text: input.text,
    ...(attachments === undefined ? {} : { attachments }),
    ...(input.edit?.context && attachments
      ? {
          context: remapComposerContextAttachments(
            input.edit.context,
            input.edit.attachments,
            attachments,
          ),
        }
      : {}),
  });
});

export type LinkThreadPullRequestInput = Omit<
  Extract<OrchestrationV2Command, { type: "thread.pull-request.link" }>,
  "type" | "commandId"
> &
  CommandMetadata;
export type UnlinkThreadPullRequestInput = Omit<
  Extract<OrchestrationV2Command, { type: "thread.pull-request.unlink" }>,
  "type" | "commandId"
> &
  CommandMetadata;
export const linkThreadPullRequest = Effect.fn("EnvironmentCommands.linkThreadPullRequest")(
  function* (input: LinkThreadPullRequestInput) {
    return yield* dispatch({
      ...input,
      type: "thread.pull-request.link",
      commandId: yield* allocateCommandId(input),
    });
  },
);
export type WatchThreadPullRequestInput = Omit<
  Extract<OrchestrationV2Command, { type: "thread.pull-request.watch" }>,
  "type" | "commandId"
> &
  CommandMetadata;
export const watchThreadPullRequest = Effect.fn("EnvironmentCommands.watchThreadPullRequest")(
  function* (input: WatchThreadPullRequestInput) {
    return yield* dispatch({
      ...input,
      type: "thread.pull-request.watch",
      commandId: yield* allocateCommandId(input),
    });
  },
);
export const unlinkThreadPullRequest = Effect.fn("EnvironmentCommands.unlinkThreadPullRequest")(
  function* (input: UnlinkThreadPullRequestInput) {
    return yield* dispatch({
      ...input,
      type: "thread.pull-request.unlink",
      commandId: yield* allocateCommandId(input),
    });
  },
);
