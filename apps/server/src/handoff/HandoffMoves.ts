// @effect-diagnostics nodeBuiltinImport:off - the bundle file is read once to send it.
/**
 * The source half of a handoff (0967): replicates checkpoints to the
 * machines that may continue a thread, preflights a move, and hands a thread
 * (or every running one) to another machine or model. It is attached to
 * HandoffMode once the fleet exists.
 *
 * A move never half-happens. The checkpoint is replicated and preflighted
 * first; a failing check leaves the source untouched. Only then is the lease
 * marked handing-off (no new turn starts), a running turn interrupted, and
 * the destination asked to take over at the next epoch. A destination that
 * refused definitely changed nothing, so the source takes its lease back; one
 * that never answered may have continued, so the source stays paused until a
 * heartbeat settles it. A copy that cannot reach any replica for longer than
 * a stale lease fences itself only when it also cannot reach Persi
 * Connect (its own network is down): a sleeping replica machine is silent
 * too, and must not stop the work here (1128).
 */
import { teamRulesOutgoingCarried } from "@specweave-studio/shared/teamRules";
import { teamRulesForFolder } from "../teamRules/TeamRules.ts";

/** What a set thread's check said before a worktree set could travel; the Away plan still reads it. */
export const WORKTREE_SET_HANDOFF_MESSAGE =
  "This thread works in a worktree set across several repositories, and a handoff carries one repository. Finish it on this machine, or push each repository's branch and continue on the other machine from there.";

import {
  isProjectCoordinatorThreadId,
  CommandId,
  type EnvironmentId,
  HANDOFF_LEASE_RENEW_MS,
  hasHandoffBatch,
  hasHandoffV2,
  HANDOFF_LEASE_STALE_MS,
  type HandOffInput,
  type HandOffMachineInput,
  type HandOffResult,
  type HandoffCheckpoint,
  type HandoffContinueHereInput,
  HandoffModeError,
  type HandoffModeErrorCode,
  type HandoffPreflightFailure,
  type HandoffPreflightInput,
  type HandoffPreflightResult,
  type HandoffReplicaStatus,
  type ModelSelection,
  type OrchestrationV2ThreadShell,
  type ProjectId,
  type RunId,
  type ThreadId,
  HANDOFF_MAX_BUNDLE_BYTES,
  HANDOFF_MAX_PARTS_BUNDLE_BYTES,
} from "@specweave-studio/contracts";
import * as KeyedLock from "@specweave-studio/shared/KeyedLock";
import {
  isPersonalAssistantProject,
  PERSONAL_ASSISTANT_PRIVATE_MESSAGE,
} from "@specweave-studio/shared/personalAssistant";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import { RemoteStudioMcpClient } from "../fleet/RemoteStudioMcpClient.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { queuedRunsInDeliveryOrder } from "../orchestration-v2/QueuedRunOrder.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as Drain from "./HandoffAutoContinue.ts";
import { bundlePartsHint, replicateBundle } from "./bundleParts.ts";
import {
  adoptNegotiation,
  createBundle,
  negotiationCandidates,
  originOf,
  repositoryPathFor,
} from "./bundleGit.ts";
import { keepFencedChanges } from "./checkpointGit.ts";
import { HandoffConnectivity, layer as HandoffConnectivityLayer } from "./handoffConnectivity.ts";
import { makeFenceSource, makeFollowRepair } from "./handoffFence.ts";
import * as HandoffFollow from "./handoffFollow.ts";
import { type HandoffContinueHereOptions, HandoffMode } from "./HandoffMode.ts";
import { HandoffPeerError, HandoffPeers, layer as HandoffPeersLayer } from "./handoffPeers.ts";
import { NO_FOLDER_HERE, shouldResume } from "./handoffPreflight.ts";
import { outgoingReviewLock } from "./handoffReviewLock.ts";
import * as Resume from "./handoffResume.ts";
import { exceededDispatchModeLimit } from "../orchestration-v2/DispatchModeLimit.ts";
import { HandoffReceiver, type HandoffRefusal, type ReceiverCaller } from "./HandoffReceiver.ts";
import { readSourceSet, SET_COPY_ON_HANDOFF, shipSetTo } from "./HandoffSetMoves.ts";
import {
  HandoffBatchAdmission,
  HandoffFolderWork,
  makeFolderWorkSender,
  makeHandoffBatch,
  PROJECT_NOT_READ,
} from "./HandoffBatch.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import { makeHandoffPlanRead } from "./handoffPlanRead.ts";
import { makeTransferRunner } from "./HandoffTransferRunner.ts";
import * as HandoffTransferStore from "./HandoffTransferStore.ts";
import {
  effectiveHandoffMode,
  findIncoming,
  incomingKey,
  type HandoffDocument,
  type HandoffThreadRecord,
  isLeaseStale,
  markUnreachable,
} from "./handoffState.ts";
import {
  type PeerPreflightResponse,
  type PeerTranscriptMessage,
  type ReplicateMeta,
  type ReplicateResponse,
  type TakeoverRequest,
  type TakeoverResponse,
  type TransferStatusRequest,
  transcriptTail,
  hasBundleParts,
} from "./handoffWire.ts";
import {
  capabilityFailure,
  HANDOFF_APP_VERSION,
  HANDOFF_CAPABILITIES,
  HANDOFF_PROTOCOL_VERSION,
  versionFailure,
} from "./handoffWire.ts";

const SETTLE_TIMEOUT = Duration.seconds(45);
const SETTLE_POLL = Duration.millis(500);
const REFUSED_RETRY_MS = 10 * 60_000;
/** After a start or a wake, Continue here waits this long: the network may not be back yet. */
export const WAKE_GRACE_MS = 2 * HANDOFF_LEASE_RENEW_MS;
/**
 * Idle time this long between one lease tick's end and the next one's start means
 * the machine slept (or its clock jumped). Ticks are spaced from the previous end,
 * so a slow tick never reads as a sleep.
 */
const WAKE_GAP_MS = 2 * HANDOFF_LEASE_RENEW_MS;
/** How long Continue here waits for the source to answer a direct probe. */
const SOURCE_PROBE_TIMEOUT = Duration.seconds(5);
/** A failing replication waits 30s, then twice as long each time, up to 10 minutes. */
export const REPLICATE_RETRY_BASE_MS = 30_000;
export const REPLICATE_RETRY_MAX_MS = 10 * 60_000;

export function replicateRetryDelay(failures: number): number {
  const doublings = Math.max(0, Math.min(failures - 1, 20));
  return Math.min(REPLICATE_RETRY_BASE_MS * 2 ** doublings, REPLICATE_RETRY_MAX_MS);
}

/** A queued message Away mode carries to the continuation. */
export interface QueuedMessage {
  readonly runId: RunId;
  readonly text: string;
  readonly attachments: number;
}

/** A thread's queued messages in delivery order. A delegated child's completion stays here. */
export function queuedMessagesFrom(
  records: Parameters<typeof queuedRunsInDeliveryOrder>[0],
): ReadonlyArray<QueuedMessage> {
  return queuedRunsInDeliveryOrder(records).flatMap((run) => {
    const message = records.messages.find((entry) => entry.id === run.userMessageId);
    if (message === undefined || message.delegatedCompletion !== undefined) return [];
    return [{ runId: run.id, text: message.text, attachments: message.attachments.length }];
  });
}

/**
 * Sends queued messages to a continuation in order, each under an id a retry
 * reuses, and cancels each here once it is there. Stops at the first that
 * does not go (or carries attachments); the rest stay queued here.
 */
export const carryQueuedMessages = (input: {
  readonly queued: ReadonlyArray<QueuedMessage>;
  readonly send: (message: QueuedMessage) => Effect.Effect<boolean>;
  readonly cancel: (message: QueuedMessage) => Effect.Effect<void>;
}) =>
  Effect.gen(function* () {
    let sent = 0;
    for (const message of input.queued) {
      if (message.attachments > 0 || message.text.trim().length === 0) break;
      if (!(yield* input.send(message))) break;
      yield* input.cancel(message);
      sent += 1;
    }
    return queuedCarryText(sent, input.queued.length);
  });

/** What a move says about the queued messages that went with it. */
export function queuedCarryText(sent: number, total: number): string {
  if (total === 0) return "";
  if (sent === total)
    return total === 1 ? "Its queued message went too." : `Its ${total} queued messages went too.`;
  const left = total - sent;
  return sent === 0
    ? `Its ${total === 1 ? "queued message stays" : `${total} queued messages stay`} here; send ${total === 1 ? "it" : "them"} again on the other machine.`
    : `${sent} of ${total} queued messages went; ${left} stay${left === 1 ? "s" : ""} here.`;
}

const failed = (code: HandoffModeErrorCode, message: string) =>
  new HandoffModeError({ code, message: message.slice(0, 1000) });

const fromPeer = (error: HandoffPeerError | HandoffRefusal) => failed(error.code, error.message);

/** One line the user reads for every failing check. */
export function preflightMessage(failures: ReadonlyArray<HandoffPreflightFailure>): string {
  return failures.map((failure) => failure.message).join("; ");
}

/** The error a failed preflight returns: a missing grant reads as such, everything else is invalid. */
export function preflightError(failures: ReadonlyArray<HandoffPreflightFailure>): HandoffModeError {
  return failed(
    failures.some((failure) => failure.check === "grant") ? "needs_grant" : "invalid",
    preflightMessage(failures),
  );
}

export const make = Effect.gen(function* () {
  const handoff = yield* HandoffMode;
  const peers = yield* HandoffPeers;
  const receiver = yield* HandoffReceiver;
  const connectivity = yield* HandoffConnectivity;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const projects = yield* ProjectService.ProjectService;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const locks = yield* KeyedLock.make<string>();
  const transferStore = yield* HandoffTransferStore.fromContext;
  const self = handoff.environmentId;
  const selfLabel = handoff.machineLabel;
  // Keeps a worker's launcher waiting for it once it runs on another machine.
  const follow = yield* HandoffFollow.fromContext({ self, projections, peers });
  const nowIso = Effect.map(DateTime.now, DateTime.formatIso);
  // A move to this machine runs on the owner's own sign-ins: no access ceiling applies.
  const selfCaller: ReceiverCaller = {
    sourceEnvironmentId: self,
    grant: null,
    runtimeCeiling: null,
  };
  /** When each replica machine last answered this machine, for self-fencing. */
  const lastAnswer = new Map<string, number>();
  /**
   * When this server started or last woke (idle time between lease ticks), when
   * the last tick ended, and how many ticks run now.
   */
  let wokeAt = yield* Clock.currentTimeMillis;
  let lastTickEndAt: number | null = null;
  let ticksRunning = 0;
  /** Per thread and destination: failed replications in a row and when to try again. */
  const replicateBackoff = new Map<string, { failures: number; retryAt: number }>();
  /** Machines that named the worktree set capability (HandoffSetMoves.shipSet). */
  const backoffKey = (threadId: ThreadId, destination: EnvironmentId) =>
    `${threadId}\u0000${destination}`;

  const shellOf = (threadId: ThreadId) =>
    projections.getThreadShell(threadId).pipe(
      Effect.mapError(() => failed("failed", "Could not read the thread.")),
      Effect.flatMap((shell) =>
        shell === null || shell.deletedAt !== null
          ? Effect.fail(failed("not_found", "No such thread."))
          : Effect.succeed(shell),
      ),
    );

  const updateRecord = (
    threadId: ThreadId,
    change: (record: HandoffThreadRecord) => HandoffThreadRecord,
  ) =>
    handoff.updateDocument((document) => {
      const record = document.threads[threadId];
      if (record === undefined) return [undefined, document] as const;
      const next = change(record);
      return [next, { ...document, threads: { ...document.threads, [threadId]: next } }] as const;
    });

  const recordOf = (threadId: ThreadId) =>
    handoff.document.pipe(Effect.map((document) => document.threads[threadId]));

  const transcriptOf = (threadId: ThreadId) =>
    projections
      .getThreadRecords(threadId, ["messages"], { messageRoles: ["user", "assistant"] })
      .pipe(
        Effect.map((records) =>
          transcriptTail(
            records.messages
              .filter((message) => !message.streaming && message.text.trim().length > 0)
              .map((message): PeerTranscriptMessage => ({
                role: message.role === "user" ? "user" : "assistant",
                text: message.text,
              })),
          ),
        ),
        Effect.orElseSucceed((): Array<PeerTranscriptMessage> => []),
      );

  const peerLabel = (environmentId: EnvironmentId) =>
    environmentId === self
      ? Effect.succeed(selfLabel)
      : peers.target(environmentId).pipe(
          Effect.map((target) => target.label),
          Effect.orElseSucceed(() => "the other machine"),
        );

  const noteReplica = (threadId: ThreadId, status: HandoffReplicaStatus) =>
    updateRecord(threadId, (record) => ({
      ...record,
      replicas: [
        ...record.replicas.filter((replica) => replica.environmentId !== status.environmentId),
        status,
      ],
    })).pipe(Effect.ignore);

  /** Ships the thread's newest checkpoint to `destination` (this machine pins it locally). */
  const replicateTo = (
    shell: OrchestrationV2ThreadShell,
    checkpoint: HandoffCheckpoint,
    destination: EnvironmentId,
    /** A move or its check. The standby copies of the lease tick are not: they carry no set. */
    moving = false,
  ) =>
    Effect.gen(function* () {
      const project = yield* projects.getById(shell.projectId).pipe(
        Effect.mapError(() => failed("failed", "Could not read the project.")),
        Effect.flatMap(
          Option.match({
            onNone: () => Effect.fail(failed("not_found", "No such project.")),
            onSome: Effect.succeed,
          }),
        ),
      );
      if (isPersonalAssistantProject(project.workspaceSettings)) {
        return yield* failed("invalid", PERSONAL_ASSISTANT_PRIVATE_MESSAGE);
      }
      const projectRoot = project.workspaceRoot;
      if (projectRoot === null) return yield* failed("invalid", NO_FOLDER_HERE);
      // A worktree set travels whole (HandoffSetMoves); its first member holds the checkpoint.
      const set =
        shell.worktreePath === null
          ? null
          : yield* Effect.tryPromise({
              try: () => readSourceSet(shell.worktreePath!),
              catch: (cause) => failed("failed", cause instanceof Error ? cause.message : ""),
            });
      if (set !== null && !moving) return yield* failed("invalid", SET_COPY_ON_HANDOFF);
      const cwd = set?.[0]?.path ?? shell.worktreePath ?? projectRoot;
      const repositoryPath = yield* Effect.tryPromise({
        try: () => repositoryPathFor(projectRoot, cwd),
        catch: (cause) =>
          failed("not_a_repository", cause instanceof Error ? cause.message : String(cause)),
      });
      const thread = yield* projections
        .getThread(shell.id)
        .pipe(Effect.mapError(() => failed("failed", "Could not read the thread.")));
      const record = yield* recordOf(shell.id).pipe(Effect.mapError((error) => error));
      const carried = teamRulesOutgoingCarried(
        yield* teamRulesForFolder(cwd),
        shell.origin?.carried,
        self,
      );
      const meta: ReplicateMeta = {
        sourceEnvironmentId: self,
        sourceLabel: selfLabel.slice(0, 120),
        sourceProjectId: shell.projectId,
        sourceThreadId: shell.id,
        repositoryPath,
        title: shell.title.slice(0, 500),
        modelSelection: shell.modelSelection,
        runtimeMode: shell.runtimeMode,
        interactionMode: shell.interactionMode,
        checkpoint,
        lease: record?.lease ?? null,
        transcript: yield* transcriptOf(shell.id),
        execution: thread.execution ?? null,
        protocolVersion: HANDOFF_PROTOCOL_VERSION,
        appVersion: HANDOFF_APP_VERSION,
        ...(carried === undefined ? {} : { carried }),
        ...(record?.launcher == null ? {} : { launcher: record.launcher }),
        reviewLock: yield* outgoingReviewLock(shell),
      };
      const now = yield* nowIso;
      const label = yield* peerLabel(destination);
      const sourceMeta = meta;
      const shipped: Effect.Effect<ReplicateResponse, HandoffPeerError | HandoffRefusal> =
        destination === self
          ? receiver.replicate(selfCaller, meta, null)
          : Effect.gen(function* () {
              const root = checkpoint.sourceRoot.workspaceRoot;
              const candidates = yield* Effect.promise(() =>
                negotiationCandidates(root, checkpoint.baseCommit),
              );
              const origin = yield* Effect.promise(() => originOf(root));
              const answer = yield* peers.negotiate(destination, {
                sourceEnvironmentId: self,
                sourceProjectId: shell.projectId,
                sourceThreadId: shell.id,
                repositoryPath,
                candidates,
                origin,
              });
              // The destination may hold this repository at another path of its project.
              const target = yield* Effect.try({
                try: () =>
                  adoptNegotiation({ destinationLabel: label, repositoryPath, origin, answer }),
                catch: (cause) =>
                  new HandoffPeerError({
                    code: "invalid",
                    message: cause instanceof Error ? cause.message : String(cause),
                    uncertain: false,
                  }),
              });
              const known = target.known;
              const meta = { ...sourceMeta, repositoryPath: target.repositoryPath };
              if (known.includes(checkpoint.commit)) {
                return yield* peers.replicate(destination, meta, null);
              }
              // Over one frame it travels in parts, to a machine that takes them.
              const parts = hasBundleParts(answer.capabilities);
              return yield* Effect.acquireUseRelease(
                Effect.tryPromise({
                  try: () =>
                    createBundle({
                      root,
                      ref: checkpoint.ref,
                      commit: checkpoint.commit,
                      exclude: known,
                      maxBytes: parts ? HANDOFF_MAX_PARTS_BUNDLE_BYTES : HANDOFF_MAX_BUNDLE_BYTES,
                      ...(parts ? {} : { overLimitHint: bundlePartsHint(label) }),
                    }),
                  catch: (cause) =>
                    new HandoffPeerError({
                      code:
                        cause instanceof Error && "code" in cause && cause.code === "too_large"
                          ? "too_large"
                          : "failed",
                      message: cause instanceof Error ? cause.message : String(cause),
                      uncertain: false,
                    }),
                }),
                (file) =>
                  replicateBundle<ReplicateResponse, HandoffPeerError | HandoffRefusal>({
                    file,
                    meta,
                    replicate: (frame, bytes) => peers.replicate(destination, frame, bytes),
                    part: (part, bytes) => peers.bundlePart(destination, part, bytes),
                    failed: (message) =>
                      new HandoffPeerError({ code: "failed", message, uncertain: false }),
                  }),
                (file) => Effect.promise(() => file.dispose()),
              );
            });
      const whole =
        set === null
          ? shipped
          : shipSetTo({ peers, receiver, selfCaller }, destination, {
              destinationLabel: label,
              projectRoot,
              members: set,
              meta,
            });
      const key = backoffKey(shell.id, destination);
      return yield* whole.pipe(
        Effect.tap(() => Effect.sync(() => replicateBackoff.delete(key))),
        Effect.tapError(() =>
          Clock.currentTimeMillis.pipe(
            Effect.map((at) => {
              const failures = (replicateBackoff.get(key)?.failures ?? 0) + 1;
              replicateBackoff.set(key, { failures, retryAt: at + replicateRetryDelay(failures) });
            }),
          ),
        ),
        Effect.tap((answer) =>
          noteReplica(shell.id, {
            environmentId: destination,
            machineLabel: label.slice(0, 120),
            state: answer.sequence >= checkpoint.sequence ? "current" : "behind",
            sequence: answer.sequence,
            detail: null,
            updatedAt: now,
          }),
        ),
        Effect.tapError((error) =>
          noteReplica(shell.id, {
            environmentId: destination,
            machineLabel: label.slice(0, 120),
            state:
              error.code === "needs_grant"
                ? "needs-grant"
                : error.code === "too_large"
                  ? "too-large"
                  : "failed",
            sequence: null,
            detail: error.message.slice(0, 500),
            updatedAt: now,
          }),
        ),
        Effect.mapError(fromPeer),
      );
    });

  /** What that machine names about itself now, asked with no thread. */
  const namedBy = (destination: EnvironmentId) =>
    peers
      .preflight(destination, {
        sourceEnvironmentId: self,
        protocolVersion: HANDOFF_PROTOCOL_VERSION,
        appVersion: HANDOFF_APP_VERSION,
        capabilities: HANDOFF_CAPABILITIES,
        threads: [],
      })
      .pipe(Effect.mapError(fromPeer));

  const peerPreflight = (
    destination: EnvironmentId,
    threads: ReadonlyArray<{
      readonly shell: OrchestrationV2ThreadShell;
      readonly sequence: number;
      readonly modelSelection: ModelSelection | null;
    }>,
  ) => {
    const request = {
      sourceEnvironmentId: self,
      protocolVersion: HANDOFF_PROTOCOL_VERSION,
      appVersion: HANDOFF_APP_VERSION,
      capabilities: HANDOFF_CAPABILITIES,
      threads: threads.map(({ shell, sequence, modelSelection }) => ({
        sourceThreadId: shell.id,
        sourceProjectId: shell.projectId,
        sequence,
        modelSelection,
      })),
    };
    const answer: Effect.Effect<PeerPreflightResponse, HandoffPeerError | HandoffRefusal> =
      destination === self
        ? receiver.preflight(selfCaller, request)
        : peers.preflight(destination, request);
    return answer.pipe(
      // A destination at another protocol version takes no thread, whatever it answered.
      Effect.map((response) => {
        // A destination that keeps no transfer records is refused here, before any hold.
        const mismatch =
          versionFailure({
            peerLabel: response.machineLabel,
            peerProtocolVersion: response.protocolVersion,
            peerAppVersion: response.appVersion,
            selfLabel,
          }) ??
          capabilityFailure({
            peerLabel: response.machineLabel,
            capabilities: response.capabilities,
          });
        if (mismatch === null) return response;
        return {
          ...response,
          results: response.results.map((result) => ({
            ...result,
            // This side words it: the destination's own copy cannot name it by its label.
            failures: [
              mismatch,
              ...result.failures.filter((failure) => failure.check !== "version"),
            ],
          })),
        };
      }),
      Effect.mapError(fromPeer),
    );
  };

  /** A fresh checkpoint of the thread, replicated to `destination`. */
  const prepare = (threadId: ThreadId, destination: EnvironmentId) =>
    Effect.gen(function* () {
      const written = yield* handoff.checkpoint(threadId, "handoff");
      const checkpoint = written ?? (yield* recordOf(threadId))?.checkpoint ?? null;
      if (checkpoint === null) {
        return yield* failed("failed", "This thread has no checkpoint to hand off.");
      }
      const shell = yield* shellOf(threadId);
      yield* replicateTo(shell, checkpoint, destination, true);
      return { shell, checkpoint } as const;
    });

  /**
   * Waits (bounded) for the interrupted run to end, so the next checkpoint holds
   * its last work. True when it ended; false (logged) when it still runs.
   */
  const waitForRunToEnd = (threadId: ThreadId) =>
    Effect.gen(function* () {
      const attempts = Math.ceil(
        Duration.toMillis(SETTLE_TIMEOUT) / Duration.toMillis(SETTLE_POLL),
      );
      for (let attempt = 0; attempt < attempts; attempt += 1) {
        const shell = yield* projections
          .getThreadShell(threadId)
          .pipe(Effect.orElseSucceed(() => null));
        if (shell === null || shell.activeRunId === null) return true;
        yield* Effect.sleep(SETTLE_POLL);
      }
      yield* Effect.logWarning("Handoff interrupted a turn that did not end in time", {
        threadId,
        timeoutMs: Duration.toMillis(SETTLE_TIMEOUT),
      });
      return false;
    });

  const interruptRun = (shell: OrchestrationV2ThreadShell, reason: string) =>
    shell.activeRunId === null
      ? Effect.succeed(true)
      : orchestrator
          .dispatch({
            type: "run.interrupt",
            commandId: CommandId.make(`handoff-interrupt:${shell.activeRunId}`),
            threadId: shell.id,
            runId: shell.activeRunId,
            reason,
            cause: "agent",
          })
          .pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Handoff could not interrupt the running turn", { cause }),
            ),
            Effect.andThen(waitForRunToEnd(shell.id)),
          );

  const fence = { self, selfLabel, nowIso, projections, orchestrator, follow, updateRecord };
  const fenceSource = makeFenceSource(fence);
  const repairFollows = makeFollowRepair({ ...fence, document: handoff.document });

  const sendTakeover = (
    destination: EnvironmentId,
    request: TakeoverRequest,
  ): Effect.Effect<TakeoverResponse, HandoffPeerError | HandoffRefusal> =>
    destination === self
      ? receiver.takeover(selfCaller, request)
      : peers.takeover(destination, request);

  /**
   * When this machine learns another one continued a thread it still held,
   * what it changed after the checkpoint the other machine got goes to
   * `swc/from-<machine>/<branch>`, never merged.
   */
  const keepChangesAfterFence = (shell: OrchestrationV2ThreadShell, peer: EnvironmentId) =>
    Effect.gen(function* () {
      const record = yield* recordOf(shell.id);
      if (record === undefined) return;
      const project = yield* projects.getById(shell.projectId).pipe(
        Effect.map(Option.getOrNull),
        Effect.orElseSucceed(() => null),
      );
      const projectRoot = project?.workspaceRoot ?? null;
      if (projectRoot === null) return;
      const replica = record.replicas.find((entry) => entry.environmentId === peer);
      const handedOverCommit =
        record.checkpoint !== null &&
        replica?.sequence != null &&
        replica.sequence >= record.checkpoint.sequence
          ? record.checkpoint.commit
          : null;
      const branch = yield* Effect.tryPromise(() =>
        keepFencedChanges({
          cwd: shell.worktreePath ?? projectRoot,
          threadId: shell.id,
          machineLabel: selfLabel,
          handedOverCommit,
        }),
      );
      if (branch === null) return;
      yield* updateRecord(shell.id, (current) => ({ ...current, fencedBranch: branch })).pipe(
        Effect.ignore,
      );
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Handoff could not keep this machine's changes after the fence", {
          threadId: shell.id,
          cause,
        }),
      ),
    );

  const transfers = makeTransferRunner({
    self,
    selfLabel,
    store: transferStore,
    locks,
    nowIso,
    document: handoff.document,
    updateRecord,
    shellOf,
    localCheckpoint: (threadId) =>
      handoff.checkpoint(threadId, "handoff").pipe(Effect.orElseSucceed(() => null)),
    prepare,
    keepsRecords: (destination) =>
      destination === self
        ? Effect.succeed(true)
        : namedBy(destination).pipe(Effect.map((response) => hasHandoffV2(response.capabilities))),
    takesBatches: (destination) =>
      destination === self
        ? Effect.succeed({ takes: true, label: selfLabel })
        : namedBy(destination).pipe(
            Effect.map((response) => ({
              takes: hasHandoffBatch(response.capabilities),
              label: response.machineLabel,
            })),
          ),
    follow,
    launcherOf: (moving, told) =>
      HandoffFollow.named(follow, moving, { told, self, selfLabel, peers }),
    peerPreflight,
    preflightError,
    interruptRun,
    resumeTurn: (shell) => Resume.resumeInterruptedTurn(orchestrator, shell),
    sendTakeover,
    fenceSource,
    transferStatus: (destination: EnvironmentId, request: TransferStatusRequest) =>
      destination === self
        ? receiver.transferStatus(selfCaller, request)
        : peers.transferStatus(destination, request),
    heartbeat: peers.heartbeat,
    transferPull: peers.transferPull,
  });
  yield* receiver.attachPull(transfers.servePull);
  const handOffAs = transfers.handOff;

  const runningHandoffThreads = (document: HandoffDocument) =>
    Effect.gen(function* () {
      const out: Array<ThreadId> = [];
      for (const [id, record] of Object.entries(document.threads)) {
        if (record.continuedOn !== null) continue;
        if (effectiveHandoffMode(document, record.projectId, record.mode) !== "on") continue;
        const shell = yield* projections
          .getThreadShell(id as ThreadId)
          .pipe(Effect.orElseSucceed(() => null));
        if (shell === null || shell.deletedAt !== null || shell.activeRunId === null) continue;
        // A personal assistant's threads stay on their machine.
        const project = yield* projects.getById(shell.projectId).pipe(
          Effect.map(Option.getOrNull),
          Effect.orElseSucceed(() => null),
        );
        if (!isPersonalAssistantProject(project?.workspaceSettings)) out.push(shell.id);
      }
      return out;
    });

  /** The thread's queued messages, for Away mode to carry; none when they cannot be read. */
  const queuedMessagesOf = (threadId: ThreadId) =>
    projections.getThreadRecords(threadId, ["runs", "messages"]).pipe(
      Effect.map(queuedMessagesFrom),
      Effect.catchCause(() => Effect.succeed<ReadonlyArray<QueuedMessage>>([])),
    );

  /** Sends the queued messages to the continuation on `destination` (see carryQueuedMessages). */
  const carryQueue = (
    sourceThreadId: ThreadId,
    destination: EnvironmentId,
    continuedThreadId: ThreadId,
    queued: ReadonlyArray<QueuedMessage>,
  ) =>
    Effect.gen(function* () {
      const remote = yield* Effect.serviceOption(RemoteStudioMcpClient);
      const target = yield* peers.target(destination).pipe(Effect.option);
      if (Option.isNone(remote) || Option.isNone(target)) return queuedCarryText(0, queued.length);
      return yield* carryQueuedMessages({
        queued,
        send: (message) =>
          remote.value
            .call({
              machineId: target.value.machineId,
              tool: "studio_thread_send",
              arguments: {
                threadId: continuedThreadId,
                message: message.text,
                mode: "queue",
                clientRequestId: `away-queue:${message.runId}`,
              },
            })
            .pipe(
              Effect.as(true),
              Effect.catchCause(() => Effect.succeed(false)),
            ),
        cancel: (message) =>
          orchestrator
            .dispatch({
              type: "queued-run.cancel",
              commandId: CommandId.make(`away-queue-cancel:${message.runId}`),
              threadId: sourceThreadId,
              runId: message.runId,
            })
            .pipe(Effect.ignore),
      });
    });

  const folder = yield* Effect.serviceOption(HandoffFolderWork);
  const admission = yield* Effect.serviceOption(HandoffBatchAdmission);
  const batch = makeHandoffBatch({
    self,
    selfLabel,
    store: transferStore,
    nowIso,
    peerLabel,
    capabilities: (destination) =>
      namedBy(destination).pipe(
        Effect.flatMap((response) => {
          const mismatch = versionFailure({
            peerLabel: response.machineLabel,
            peerProtocolVersion: response.protocolVersion,
            peerAppVersion: response.appVersion,
            selfLabel,
          });
          return mismatch === null
            ? Effect.succeed(response.capabilities)
            : Effect.fail(failed("invalid", mismatch.message));
        }),
      ),
    thread: (threadId) =>
      Effect.gen(function* () {
        const shell = yield* shellOf(threadId);
        // A project that cannot be read does not say whose conversation this is: the row stays.
        const project = Option.getOrNull(
          yield* projects
            .getById(shell.projectId)
            .pipe(Effect.mapError(() => failed("failed", PROJECT_NOT_READ))),
        );
        if (project === null) return yield* failed("failed", PROJECT_NOT_READ);
        return {
          shell,
          coordinator: isProjectCoordinatorThreadId(shell.id, project),
          personal: isPersonalAssistantProject(project.workspaceSettings),
        };
      }),
    admission: Option.getOrNull(admission),
    planBatch: transfers.planBatch,
    endBatch: transfers.endBatch,
    move: transfers.move,
    folderWork: Option.isNone(folder)
      ? null
      : makeFolderWorkSender({
          selfEnvironmentId: self,
          selfLabel,
          inventory: folder.value.inventory,
          sendExtras: folder.value.sendExtras,
          apply: peers.folderWork,
        }),
    projectTitle: (projectId) =>
      projects.getById(projectId).pipe(
        Effect.map((found) => Option.getOrNull(found)?.title ?? String(projectId)),
        Effect.orElseSucceed(() => String(projectId)),
      ),
  });

  const providerRegistry = yield* Effect.serviceOption(ProviderRegistry.ProviderRegistry);
  const serverSettings = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
  const readPlan = makeHandoffPlanRead({
    self,
    selfLabel,
    shells: Effect.suspend(() => projections.getShellSnapshot({ unsettledOnly: false })).pipe(
      Effect.map((snapshot) => snapshot.threads),
      Effect.mapError(() => failed("failed", "Could not read threads.")),
    ),
    document: handoff.document,
    project: (projectId) =>
      projects.getById(projectId).pipe(
        Effect.map(Option.getOrNull),
        Effect.mapError(() => failed("failed", PROJECT_NOT_READ)),
      ),
    projectIds: Effect.suspend(() => projects.snapshot).pipe(
      Effect.map((snapshot) =>
        snapshot.projects
          .filter((project) => project.deletedAt == null)
          .map((project) => project.id),
      ),
      Effect.orElseSucceed(() => []),
    ),
    peerLabel,
    check: (destination, request) =>
      peers
        .check(destination, request)
        .pipe(
          Effect.mapError((error) => ({ message: error.message, needsUpdate: error.needsUpdate })),
        ),
    known: (destination, input) =>
      peers
        .negotiate(destination, {
          sourceEnvironmentId: self,
          sourceProjectId: input.shell.projectId,
          sourceThreadId: input.shell.id,
          repositoryPath: input.repositoryPath,
          candidates: [...input.candidates],
          ...(input.origin === undefined ? {} : { origin: input.origin }),
        })
        .pipe(
          // A refusal the handoff itself would meet is a refusal of the check.
          Effect.mapError((error) => ({
            message: error.message,
            refused: error.code === "invalid" && !error.uncertain && error.local !== true,
          })),
          Effect.flatMap((answer) =>
            peerLabel(destination).pipe(
              Effect.flatMap((label) =>
                Effect.try({
                  try: () => ({
                    known: adoptNegotiation({
                      destinationLabel: label,
                      repositoryPath: input.repositoryPath,
                      origin: input.origin ?? null,
                      answer,
                    }).known,
                    parts: hasBundleParts(answer.capabilities),
                  }),
                  catch: (cause) => ({
                    message: cause instanceof Error ? cause.message : String(cause),
                    refused: true,
                  }),
                }),
              ),
            ),
          ),
        ),
    providers: Option.isNone(providerRegistry)
      ? Effect.succeed([])
      : providerRegistry.value.getProviders.pipe(Effect.orElseSucceed(() => [])),
    settings: Option.isNone(serverSettings)
      ? Effect.succeed(null)
      : serverSettings.value.getSettings.pipe(Effect.orElseSucceed(() => null)),
    inventory: Option.isNone(folder) ? null : (projectId) => folder.value.inventory({ projectId }),
    wire: {
      protocolVersion: HANDOFF_PROTOCOL_VERSION,
      appVersion: HANDOFF_APP_VERSION,
      capabilities: HANDOFF_CAPABILITIES,
    },
  });

  /** The machine handoff older callers ask for: the same batch, saved as the last machine run. */
  const handOffMachine = (input: HandOffMachineInput) =>
    Effect.gen(function* () {
      if (input.reason === "sleep") return yield* failed("invalid", Drain.SLEEP_MOVES_NOTHING);
      const threadIds = input.threadIds ?? (yield* runningHandoffThreads(yield* handoff.document));
      // Away mode names its threads, whatever their handoff mode, and their queues go too.
      const carriesQueue = input.reason === "away" || input.reason === "back";
      const run = yield* batch.handOffMachine(
        { ...input, threadIds },
        carriesQueue
          ? {
              aroundMove: (threadId) =>
                queuedMessagesOf(threadId).pipe(
                  Effect.map(
                    (queued) => (continued: ThreadId) =>
                      queued.length === 0
                        ? Effect.succeed(null)
                        : carryQueue(threadId, input.destinationEnvironmentId, continued, queued),
                  ),
                ),
            }
          : {},
      );
      yield* handoff.updateDocument(
        (current) => [undefined, { ...current, machineRun: run }] as const,
      );
      return run;
      // In a fiber of this server: a window that closes stops waiting, not the moves.
    }).pipe(Effect.forkDetach, Effect.flatMap(Fiber.join));

  const preflight = (input: HandoffPreflightInput) =>
    Effect.gen(function* () {
      const destination = input.destinationEnvironmentId;
      const prepared: Array<{
        shell: OrchestrationV2ThreadShell;
        checkpoint: HandoffCheckpoint | null;
        error: string | null;
      }> = [];
      for (const threadId of input.threadIds) {
        const shell = yield* shellOf(threadId);
        const done = yield* prepare(threadId, destination).pipe(Effect.result);
        prepared.push(
          done._tag === "Success"
            ? { shell, checkpoint: done.success.checkpoint, error: null }
            : { shell, checkpoint: null, error: done.failure.message },
        );
      }
      const ready = prepared.filter((entry) => entry.checkpoint !== null);
      const answer =
        ready.length === 0
          ? { machineLabel: "", results: [] }
          : yield* peerPreflight(
              destination,
              ready.map((entry) => ({
                shell: entry.shell,
                sequence: entry.checkpoint!.sequence,
                modelSelection: input.modelSelection ?? null,
              })),
            );
      return prepared.map((entry): HandoffPreflightResult => {
        const failures: Array<HandoffPreflightFailure> =
          entry.error !== null
            ? [{ check: "checkpoint", message: entry.error.slice(0, 500) }]
            : [
                ...(answer.results.find((result) => result.sourceThreadId === entry.shell.id)
                  ?.failures ?? []),
              ];
        const runEnding = entry.checkpoint?.runEnding ?? "none";
        return {
          threadId: entry.shell.id,
          title: entry.shell.title.slice(0, 500),
          ok: failures.length === 0,
          failures,
          resume: shouldResume(runEnding),
          runEnding,
        };
      });
    });

  /**
   * Is the source awake? A direct probe: any answer it sent, a refusal included,
   * says it runs. "unknown" when this machine cannot ask it (no route, no
   * credential, identity check): that says nothing about the source.
   */
  const probeSource = (
    replica: { readonly sourceEnvironmentId: EnvironmentId; readonly projectId: ProjectId | null },
    sourceThreadId: ThreadId,
    detail: { readonly sourceProjectId: ProjectId; readonly repositoryPath: string } | undefined,
  ) =>
    Effect.gen(function* () {
      const projectId = replica.projectId ?? detail?.sourceProjectId ?? null;
      if (projectId === null) return "unknown" as const;
      // Read-only on the source: it only lists which of no commits it knows.
      const answer = yield* peers
        .negotiate(replica.sourceEnvironmentId, {
          sourceEnvironmentId: self,
          sourceProjectId: projectId,
          sourceThreadId,
          repositoryPath: detail?.repositoryPath ?? ".",
          candidates: [],
        })
        .pipe(Effect.result, Effect.timeoutOption(SOURCE_PROBE_TIMEOUT));
      if (Option.isNone(answer)) return "silent" as const;
      if (answer.value._tag === "Success") return "awake" as const;
      const error = answer.value.failure;
      if (error.local === true) {
        yield* Effect.logWarning(
          "Continue here could not probe the source; only its stale lease decides",
          { sourceEnvironmentId: replica.sourceEnvironmentId, message: error.message },
        );
        return "unknown" as const;
      }
      return error.code === "unreachable" ? ("silent" as const) : ("awake" as const);
    });

  /**
   * Continues a replica here after its source went silent. Allowed only once
   * the source's lease is stale, this machine has been awake long enough for
   * its network to be back, its own network is not shown down, and the source
   * does not answer a direct probe. An agent also needs both shown: this
   * machine online and the source silent rather than unaskable.
   */
  const continueHereAs = (
    input: HandoffContinueHereInput,
    reason: "continue-here",
    options?: HandoffContinueHereOptions,
  ) =>
    Effect.gen(function* () {
      const byAgent = options?.byAgent === true;
      const document = yield* handoff.document;
      const replica = findIncoming(document, input.sourceEnvironmentId, input.sourceThreadId);
      if (replica === undefined) {
        return yield* failed("not_found", "This machine holds no checkpoint of that thread.");
      }
      if (replica.continuedThreadId !== null) {
        return {
          environmentId: self,
          machineLabel: selfLabel,
          threadId: replica.continuedThreadId,
          modelSelection: null,
          notice: "Already continued here.",
        } satisfies HandOffResult;
      }
      const detail = (document.incomingDetails ?? {})[
        incomingKey(input.sourceEnvironmentId, input.sourceThreadId)
      ];
      const callerLimits = options?.callerLimits;
      if (callerLimits !== undefined) {
        if (detail === undefined) {
          return yield* failed(
            "invalid",
            "This machine is missing the checkpoint's permission details; ask the user to continue it in the app.",
          );
        }
        if (
          exceededDispatchModeLimit(callerLimits, {
            runtimeMode: detail.runtimeMode,
            interactionMode: detail.interactionMode,
          }) !== undefined
        ) {
          return yield* failed(
            "invalid",
            `Thread ${input.sourceThreadId} runs at ${detail.runtimeMode}/${detail.interactionMode}, which exceeds this caller's ${callerLimits.runtimeMode}/${callerLimits.interactionMode} limits.`,
          );
        }
      }
      // Asked by hand, the machine that runs the thread hands it over: this
      // machine takes nothing on a stale lease or an unanswered probe.
      if (reason === "continue-here" && input.sourceEnvironmentId !== self) {
        const pulled = transfers.pull(input, replica.sourceLabel);
        return yield* callerLimits !== undefined && receiver.withPullLimits !== undefined
          ? receiver.withPullLimits(input, callerLimits, pulled)
          : pulled;
      }
      const now = yield* Clock.currentTimeMillis;
      if (!isLeaseStale(replica.lease, now)) {
        return yield* failed(
          "busy",
          `${replica.sourceLabel} renewed this thread's lease less than ${Math.round(
            HANDOFF_LEASE_STALE_MS / 1000,
          )} seconds ago; it may still be running it.`,
        );
      }
      // Right after a wake every lease looks stale and the network may still be down,
      // so a silent source proves nothing yet. Idle time the lease tick has not seen
      // yet counts as a wake too; a tick still running is no idle time.
      const justWoke =
        now - wokeAt < WAKE_GRACE_MS ||
        (ticksRunning === 0 && lastTickEndAt !== null && now - lastTickEndAt > WAKE_GAP_MS);
      if (justWoke) {
        return yield* failed(
          "busy",
          `This machine just started or woke; try again in ${Math.round(
            WAKE_GRACE_MS / 1000,
          )} seconds, once it has checked whether ${replica.sourceLabel} still runs this thread.`,
        );
      }
      const mismatch = versionFailure({
        peerLabel: replica.sourceLabel,
        peerProtocolVersion: detail?.sourceProtocolVersion,
        peerAppVersion: detail?.sourceAppVersion,
        selfLabel,
      });
      if (mismatch !== null) return yield* failed("invalid", mismatch.message);
      // A machine that lost its own network sees every source as silent, while the
      // source, still online, keeps running the thread and never fences it.
      const network = yield* connectivity.probe;
      if (network === "offline") {
        return yield* failed(
          "busy",
          `This machine cannot reach the network, so ${replica.sourceLabel} may still be running this thread; try again once it is back online.`,
        );
      }
      if (byAgent && network !== "online") {
        return yield* failed(
          "busy",
          `This machine cannot show that its network works (no Persi Connect link), so ${replica.sourceLabel}'s silence proves nothing; ask the user whether to continue it here (Continue here in the app).`,
        );
      }
      const source = yield* probeSource(replica, input.sourceThreadId, detail);
      if (source === "awake") {
        return yield* failed(
          "busy",
          `${replica.sourceLabel} answered just now and still holds this thread; hand it off from there.`,
        );
      }
      if (source === "unknown" && byAgent) {
        return yield* failed(
          "busy",
          `This machine could not ask ${replica.sourceLabel} whether it still runs this thread; ask the user whether to continue it here (Continue here in the app).`,
        );
      }
      const waits = detail?.launcher;
      const out = HandoffFollow.onwardDeclined(waits, self, input.sourceEnvironmentId);
      if (out !== null) return yield* failed("unreachable", out);
      const response = yield* receiver
        .takeover(
          // Continuing here runs on this machine's own sign-ins; an agent call still caps at its own mode.
          {
            sourceEnvironmentId: input.sourceEnvironmentId,
            grant: null,
            runtimeCeiling: callerLimits?.runtimeMode ?? null,
          },
          {
            sourceEnvironmentId: input.sourceEnvironmentId,
            sourceThreadId: input.sourceThreadId,
            epoch: replica.lease.epoch + 1,
            sequence: replica.checkpoint.sequence,
            reason,
            modelSelection: input.modelSelection ?? null,
            ...(waits === undefined ? {} : { launcher: waits }),
          },
        )
        .pipe(Effect.mapError(fromPeer));
      return {
        environmentId: self,
        machineLabel: response.machineLabel,
        threadId: response.threadId,
        modelSelection: response.modelSelection,
        notice: response.notice,
      } satisfies HandOffResult;
    });

  const continueHere = (input: HandoffContinueHereInput, options?: HandoffContinueHereOptions) =>
    continueHereAs(input, "continue-here", options);

  const resumeFenced = Effect.gen(function* () {
    yield* transfers.resumeUnsent;
    yield* handoff.updateDocument(
      (document) => [undefined, { ...document, pausedSince: null }] as const,
    );
    return yield* handoff.snapshot;
  });

  const resumeThread = (threadId: ThreadId, operationId?: string) =>
    transfers.resumeHere(threadId, operationId).pipe(Effect.andThen(handoff.snapshot));

  const transferView = Effect.map(transferStore.read, (document) =>
    HandoffTransferStore.sourceTransferView(document, self),
  );

  const autoContinue = Drain.makeAutoContinueLoops({
    self,
    document: handoff.document,
    updateRecord: (threadId, change) => updateRecord(threadId, change).pipe(Effect.ignore),
    saveRecord: updateRecord,
    readShell: (threadId) => projections.getThreadShell(threadId).pipe(Effect.option),
    peerLabel,
    interruptRun: (shell, reason) => interruptRun(shell, reason).pipe(Effect.asVoid),
    followContinuation: (shell, peer, response, epoch) =>
      interruptRun(shell, `This thread continues on ${response.machineLabel}.`).pipe(
        Effect.andThen(keepChangesAfterFence(shell, peer)),
        Effect.andThen(fenceSource(shell, peer, response, epoch, "handoff")),
      ),
  });

  /**
   * Every lease tick: heartbeat the machines holding replicas (they answer
   * which threads they continued, which fences the copy here). A running copy
   * whose replica machines all went silent past a stale lease fences itself
   * only when this machine also cannot reach Persi Connect: silence
   * alone may be a sleeping laptop, and that must never stop the work here.
   * It never ships a checkpoint, so a slow replication cannot delay it.
   */
  const heartbeatOnce = Effect.gen(function* () {
    // Open transfers first: each is carried on with its own destination.
    yield* transfers.reconcile;
    yield* batch.reconcile;
    const document = yield* handoff.document;
    const now = yield* Clock.currentTimeMillis;
    const byPeer = autoContinue.pages(document, now);
    // One silent peer must not hold up the others' heartbeats.
    const answers = yield* Effect.forEach(
      [...byPeer],
      ([peer, page]) =>
        peers
          .heartbeat(peer, {
            sourceEnvironmentId: self,
            sourceLabel: selfLabel.slice(0, 120),
            leases: page.leases,
            ...(page.settle.length === 0 ? {} : { settle: page.settle }),
          })
          .pipe(
            Effect.option,
            Effect.map((answer) => ({ peer, page, answer })),
          ),
      { concurrency: "unbounded" },
    );
    for (const { peer, page, answer: heard } of answers) {
      if (Option.isNone(heard)) continue;
      lastAnswer.set(peer, now);
      const plan = yield* autoContinue.answered({ document, peer, page, answer: heard.value, now });
      if (plan.disarm) yield* handoff.updateDocument(Drain.disarmPeer(peer));
      // A takeover sleep started is never sent again (1390 AC-36), and no transfer
      // record adopts it: only its own "not started" gives it back. One someone asked
      // for is carried on by its record (`transfers.reconcile`), not from here.
      for (const sourceThreadId of plan.release) {
        const release = updateRecord(sourceThreadId, Drain.dropSleepTakeover);
        yield* locks.withLock(sourceThreadId, release).pipe(
          Effect.catchCause((cause) =>
            Effect.logInfo("Handoff could not give back a takeover sleep started", {
              threadId: sourceThreadId,
              cause,
            }),
          ),
        );
      }
    }
    yield* autoContinue.followUp;
    yield* autoContinue.fenceQuiet(now);
    const usableRemote = (record: (typeof document.threads)[string]) =>
      record.replicas.filter(
        (replica) => replica.environmentId !== self && replica.sequence !== null,
      );
    const answeredNow = (environmentId: EnvironmentId) =>
      now - (lastAnswer.get(environmentId) ?? Number.NEGATIVE_INFINITY) <= HANDOFF_LEASE_STALE_MS;
    // Running copies whose replica machines all went silent: only a machine that holds
    // a usable checkpoint could continue a thread. Turning handoff off later leaves
    // those copies continuable, so the mode does not matter here.
    const silentRunning: Array<OrchestrationV2ThreadShell> = [];
    for (const [id, record] of Object.entries(document.threads)) {
      if (record.continuedOn !== null || record.lease?.holderEnvironmentId !== self) continue;
      const remote = usableRemote(record);
      if (remote.length === 0) continue;
      // Every such machine answered here before and then went silent for longer than a
      // stale lease. A machine never heard from since this server started does not count.
      const silent = remote.every((replica) => {
        const seen = lastAnswer.get(replica.environmentId);
        return seen !== undefined && now - seen > HANDOFF_LEASE_STALE_MS;
      });
      if (!silent) continue;
      const shell = yield* projections
        .getThreadShell(id as ThreadId)
        .pipe(Effect.orElseSucceed(() => null));
      if (shell !== null && shell.activeRunId !== null) silentRunning.push(shell);
    }
    // Threads this machine paused when its network went down. Its network coming
    // back proves nothing about them: a replica machine may have continued one and
    // gone to sleep since. Only an answer from one of their replica machines (which
    // carries any continuation) or Resume this machine lifts the pause.
    const waiting = Object.values(document.threads).filter(
      (record) =>
        record.fencedBy === "sleep" &&
        record.continuedOn === null &&
        record.lease?.holderEnvironmentId === self &&
        usableRemote(record).length > 0,
    );
    // Asked only when it decides something: a fence, or a pause from an older build.
    const network =
      silentRunning.length > 0 || (document.pausedSince !== null && waiting.length === 0)
        ? yield* connectivity.probe
        : "unknown";
    if (document.pausedSince !== null) {
      const settled =
        waiting.length === 0
          ? network !== "offline"
          : waiting.every((record) =>
              usableRemote(record).some((replica) => answeredNow(replica.environmentId)),
            );
      if (settled) {
        yield* handoff.updateDocument(
          (current) => [undefined, { ...current, pausedSince: null }] as const,
        );
      }
    }
    if (network === "offline") {
      for (const shell of silentRunning) {
        yield* Effect.logWarning(
          "Handoff mode fenced a thread: its replicas and Persi Connect stopped answering",
          { threadId: shell.id },
        );
        yield* updateRecord(shell.id, (current) => ({ ...current, fencedBy: "sleep" })).pipe(
          Effect.ignore,
        );
        yield* handoff.updateDocument(
          (current) =>
            [
              undefined,
              current.pausedSince === null
                ? { ...current, pausedSince: DateTime.formatIso(DateTime.makeUnsafe(now)) }
                : current,
            ] as const,
        );
        yield* interruptRun(
          shell,
          "This machine lost its network and no other machine answered for this thread's lease; it paused here.",
        );
      }
    }
    // Replicas whose source went silent read "unknown" here.
    yield* handoff.updateDocument((current) => {
      const next = markUnreachable(current, now);
      return [undefined, next] as const;
    });
  }).pipe(
    Effect.catchCause((cause) => Effect.logWarning("Handoff moves heartbeat failed", { cause })),
  );

  const heartbeat = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    // Ticks start 30 seconds after the previous one ended; longer idle time means
    // this machine slept. A slow tick (a re-sent takeover, a fence) is no sleep.
    if (ticksRunning === 0 && lastTickEndAt !== null && now - lastTickEndAt > WAKE_GAP_MS) {
      wokeAt = now;
    }
    ticksRunning += 1;
    yield* heartbeatOnce.pipe(
      Effect.ensuring(
        Effect.gen(function* () {
          ticksRunning -= 1;
          lastTickEndAt = yield* Clock.currentTimeMillis;
        }),
      ),
    );
  });

  /**
   * Ships each thread's newest checkpoint to every paired machine in its
   * logical project that lacks it. A destination that keeps failing is retried
   * with a growing wait (30s up to 10 minutes), not on every tick.
   */
  const replicate = Effect.gen(function* () {
    const document = yield* handoff.document;
    const now = yield* Clock.currentTimeMillis;
    const paired = new Set((yield* peers.targets).map((target) => target.environmentId));
    for (const [id, record] of Object.entries(document.threads)) {
      const checkpoint = record.checkpoint;
      if (record.continuedOn !== null || checkpoint === null) continue;
      if (effectiveHandoffMode(document, record.projectId, record.mode) !== "on") continue;
      const project = yield* projects.getById(record.projectId).pipe(
        Effect.map(Option.getOrNull),
        Effect.orElseSucceed(() => null),
      );
      const members = new Set(
        (project?.workspaceSettings?.logicalProject?.members ?? []).map(
          (member) => member.environmentId as EnvironmentId,
        ),
      );
      for (const replica of record.replicas) members.add(replica.environmentId);
      const destinations = [...members].filter((environmentId) => {
        if (environmentId === self || !paired.has(environmentId)) return false;
        // A copy is what lets a machine continue the work: none leaves the launcher's reach.
        if (HandoffFollow.onwardDeclined(record.launcher, environmentId, self)) return false;
        const replica = record.replicas.find((entry) => entry.environmentId === environmentId);
        if (replica !== undefined && (replica.sequence ?? -1) >= checkpoint.sequence) return false;
        const backoff = replicateBackoff.get(backoffKey(id as ThreadId, environmentId));
        if (backoff !== undefined && now < backoff.retryAt) return false;
        if (replica === undefined) return true;
        // A refusal that needs the user (a grant, the size cap) is retried every 10 minutes.
        const waiting = replica.state === "needs-grant" || replica.state === "too-large";
        return !waiting || now - Date.parse(replica.updatedAt) > REFUSED_RETRY_MS;
      });
      if (destinations.length === 0) continue;
      const shell = yield* projections
        .getThreadShell(id as ThreadId)
        .pipe(Effect.orElseSucceed(() => null));
      if (shell === null || shell.deletedAt !== null) continue;
      for (const destination of destinations) {
        yield* replicateTo(shell, checkpoint, destination).pipe(Effect.ignore);
      }
    }
  }).pipe(
    Effect.catchCause((cause) => Effect.logWarning("Handoff moves replication failed", { cause })),
  );

  const tick = heartbeat.pipe(Effect.andThen(repairFollows), Effect.andThen(replicate));

  return {
    handOff: (input: HandOffInput) => handOffAs(input, "handoff", { trigger: input.trigger }),
    handOffMachine,
    handOffBatch: batch.run,
    readBatches: batch.read,
    readPlan,
    continueHere,
    resumeFenced,
    resumeThread,
    transfers: transferView,
    preflight,
    heartbeat,
    replicate,
    tick,
  };
});

/** Attaches the moves to HandoffMode once the fleet exists. */
export const layerFleet = Layer.effectDiscard(
  Effect.gen(function* () {
    const handoff = yield* HandoffMode;
    yield* HandoffFollow.required;
    const moves = yield* make;
    yield* handoff.attachMoves(moves);
  }),
).pipe(Layer.provide(Layer.merge(HandoffPeersLayer, HandoffConnectivityLayer)));
