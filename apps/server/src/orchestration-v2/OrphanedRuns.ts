import { resolveProjectSettings } from "@specweave-studio/shared/projectSettings";
import {
  CommandId,
  latestProviderTurnForAttempt,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2TurnItem,
  type RunId,
  type ThreadId,
} from "@specweave-studio/contracts";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as ServerSettings from "../serverSettings.ts";
import type * as EffectOutbox from "./EffectOutbox.ts";
import * as EventSink from "./EventSink.ts";
import * as IdAllocator from "./IdAllocator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import { makeProviderFailure, makeProviderFailureTurnItem } from "./ProviderFailure.ts";
import * as ProviderSessionManager from "./ProviderSessionManager.ts";
import { openNativeSubagentWork } from "./SubagentSettlement.ts";
import { LIVE_SILENT_RUN_REASON } from "./systemInterruptReasons.ts";

/**
 * A running run whose provider session is gone and that nothing in this
 * process drives any more: settled once it has been still this long.
 */
export const ORPHANED_RUN_SESSION_ENDED_QUIET = Duration.minutes(2);

/**
 * A running run nothing reads provider events for while its session is still
 * open: the provider may be working unobserved, so it gets longer.
 */
export const ORPHANED_RUN_UNOBSERVED_QUIET = Duration.minutes(10);

/**
 * A running run on a closed session that waits on nothing (no open item,
 * request or subagent) is settled after this even when something still holds
 * it, since no event can arrive for it any more.
 */
export const ORPHANED_RUN_ENDED_SESSION_IDLE = Duration.minutes(5);

/**
 * A running run whose live, observed session sent nothing for this long while
 * the turn waits on nothing (no open tool, subagent, request or thread wait).
 * The provider is alive but stuck: the run is interrupted so the queue drains.
 */
export const LIVE_SILENT_RUN_QUIET = Duration.minutes(45);

/**
 * A run stays `waiting` while its finished turn's checkpoint is captured. One
 * still waiting this long after its provider turn ended is settled, so a hung
 * capture cannot hold the thread's queue forever.
 */
export const WAITING_RUN_CHECKPOINT_DEADLINE = Duration.minutes(10);

/**
 * `live_silent` is not settled like the others: the watchdog interrupts it
 * with `LIVE_SILENT_RUN_REASON`, the way Stop would, through its live session.
 */
export type OrphanedRunKind = "session_ended" | "unobserved" | "live_silent";

export const ORPHANED_RUN_MESSAGES: Record<OrphanedRunKind, string> = {
  session_ended:
    "The provider session ended before this turn finished, so it was closed. Send a message to continue.",
  unobserved:
    "Persi stopped receiving updates from the provider for this turn, so it was closed. Send a message to continue.",
  live_silent: LIVE_SILENT_RUN_REASON,
};

export interface OrphanedRunLiveState {
  /** This process is still starting the run or reading its provider events. */
  readonly ingesting: boolean;
  /** The run's provider session is still open in this process. */
  readonly sessionLive: boolean;
  /**
   * The run names a session and this process holds it open. `sessionLive` is
   * also true for a run with no recorded session, which proves nothing.
   */
  readonly sessionConfirmed?: boolean;
  /**
   * The session's process still runs background work for the run's provider
   * thread: subagents an earlier run launched, shells. Undefined when the
   * adapter cannot tell; then any open native subagent there counts as live.
   */
  readonly backgroundWorkLive?: boolean;
}

export type OrphanedRunProjection = Pick<
  OrchestrationV2ThreadProjection,
  "thread" | "runs" | "runtimeRequests" | "turnItems" | "subagents" | "providerTurns"
>;

const isOpen = (status: string) =>
  status === "pending" || status === "running" || status === "waiting";

const toMillis = (value: DateTime.Utc | null | undefined): number =>
  value == null ? Number.NEGATIVE_INFINITY : DateTime.toEpochMillis(value);

/**
 * When the run last showed provider activity: its start, or the newest change
 * to one of its items or subagents. `thread.updatedAt` is not used: every
 * message queued behind the run (another thread's report, a scheduled task)
 * bumps it without the provider doing anything.
 */
export function runActivityAtMs(
  projection: Pick<OrchestrationV2ThreadProjection, "turnItems" | "subagents">,
  run: OrchestrationV2Run,
): number {
  let latest = toMillis(run.startedAt ?? run.requestedAt);
  for (const item of projection.turnItems) {
    if (item.runId === run.id) latest = Math.max(latest, toMillis(item.updatedAt));
  }
  for (const subagent of projection.subagents) {
    if (subagent.runId === run.id) latest = Math.max(latest, toMillis(subagent.updatedAt));
  }
  return latest;
}

/**
 * Antigravity can leave foreground file items open until the prompt returns.
 * If the prompt hangs mid-reply, those items and the stream itself would
 * shield the turn forever. Only consider this for an already silent live
 * session with work queued behind it. Never interrupt through a Stop hold.
 */
function stalledOutput(projection: OrphanedRunProjection, run: OrchestrationV2Run) {
  const queue = projection.runs.filter((candidate) => candidate.status === "queued");
  if (queue.length === 0 || queue.some((candidate) => candidate.queueHeld)) return undefined;
  const turn = latestProviderTurnForAttempt(projection.providerTurns, run.activeAttemptId);
  if (turn?.status !== "running" || turn.providerThreadId !== run.providerThreadId)
    return undefined;
  return projection.turnItems.find(
    (item) =>
      item.runId === run.id &&
      item.type === "assistant_message" &&
      item.status === "running" &&
      item.streaming &&
      item.nativeItemRef?.driver === "antigravity" &&
      item.providerTurnId === turn.id &&
      item.providerThreadId === turn.providerThreadId &&
      item.startedAt != null &&
      item.text.trim().length > 0,
  );
}

/** Whether the run waits on something that legitimately keeps it quiet. */
function runWaitsOnSomething(
  projection: OrphanedRunProjection,
  run: OrchestrationV2Run,
  output?: OrchestrationV2TurnItem,
): boolean {
  return (
    projection.runtimeRequests.some((request) => request.status === "pending") ||
    projection.subagents.some((subagent) => subagent.runId === run.id && isOpen(subagent.status)) ||
    projection.turnItems.some((item) => {
      if (item.runId !== run.id || !isOpen(item.status)) return false;
      if (output === undefined) return true;
      if (item === output) return false;
      // A later reply on this very attempt must have begun after the last
      // file update. A concurrent tool or a different attempt still blocks.
      return !(
        item.status === "running" &&
        item.providerTurnId === output.providerTurnId &&
        item.providerThreadId === output.providerThreadId &&
        item.nativeItemRef?.driver === "antigravity" &&
        (item.type === "file_change" ||
          (item.type === "dynamic_tool" && item.toolName === "Read")) &&
        toMillis(item.updatedAt) < toMillis(output.startedAt)
      );
    })
  );
}

/**
 * Whether work an earlier run left in the same provider process may still be
 * running. Native subagents outlive their run, and the interrupt that ends a
 * silent run closes the process they run in.
 */
function processRunsEarlierWork(
  projection: OrphanedRunProjection,
  run: OrchestrationV2Run,
  live: OrphanedRunLiveState,
): boolean {
  if (live.backgroundWorkLive !== undefined) return live.backgroundWorkLive;
  if (run.providerThreadId === null) return false;
  const open = openNativeSubagentWork(projection, {
    providerThreadIds: new Set([run.providerThreadId]),
  });
  return open.items.length > 0 || open.rows.length > 0;
}

/** The thread's running run, if any. */
export function latestRunningRun(
  runs: ReadonlyArray<OrchestrationV2Run>,
): OrchestrationV2Run | undefined {
  return runs.findLast((run) => run.status === "running");
}

/**
 * Why `run` is orphaned, or null when it may still finish on its own. A run
 * this process still drives is left alone while its session is open, and a
 * run with recent activity (a streaming answer, a new item) is never settled.
 */
export function orphanedRunKind(
  projection: OrphanedRunProjection,
  run: OrchestrationV2Run,
  live: OrphanedRunLiveState,
  now: DateTime.Utc,
): OrphanedRunKind | null {
  if (run.status !== "running") return null;
  const quietMs = DateTime.toEpochMillis(now) - runActivityAtMs(projection, run);
  if (!live.sessionLive) {
    if (!live.ingesting && quietMs >= Duration.toMillis(ORPHANED_RUN_SESSION_ENDED_QUIET)) {
      return "session_ended";
    }
    return !runWaitsOnSomething(projection, run) &&
      quietMs >= Duration.toMillis(ORPHANED_RUN_ENDED_SESSION_IDLE)
      ? "session_ended"
      : null;
  }
  if (live.ingesting) {
    // Only discount stalled output on a confirmed live, observed session.
    return live.sessionConfirmed === true &&
      quietMs >= Duration.toMillis(LIVE_SILENT_RUN_QUIET) &&
      !runWaitsOnSomething(projection, run, stalledOutput(projection, run)) &&
      !processRunsEarlierWork(projection, run, live)
      ? "live_silent"
      : null;
  }
  return quietMs >= Duration.toMillis(ORPHANED_RUN_UNOBSERVED_QUIET) ? "unobserved" : null;
}

/**
 * The run stuck in `waiting` past its checkpoint deadline, with the status it
 * settles to, or null. Only a run whose provider turn has ended is stuck on
 * its checkpoint; the deadline counts from that end (or its last activity).
 */
export function stuckWaitingRun(
  projection: Pick<
    OrchestrationV2ThreadProjection,
    "runs" | "providerTurns" | "turnItems" | "subagents"
  >,
  now: DateTime.Utc,
  deadline: Duration.Duration = WAITING_RUN_CHECKPOINT_DEADLINE,
): {
  readonly run: OrchestrationV2Run;
  readonly status: "completed" | "failed" | "interrupted";
} | null {
  const run = projection.runs.findLast((candidate) => candidate.status === "waiting");
  if (run === undefined || run.activeAttemptId === null) return null;
  const providerTurn = latestProviderTurnForAttempt(projection.providerTurns, run.activeAttemptId);
  if (providerTurn === undefined || isOpen(providerTurn.status)) return null;
  const endedAt = Math.max(toMillis(providerTurn.completedAt), runActivityAtMs(projection, run));
  if (DateTime.toEpochMillis(now) - endedAt < Duration.toMillis(deadline)) return null;
  return {
    run,
    status:
      providerTurn.status === "completed"
        ? "completed"
        : providerTurn.status === "failed"
          ? "failed"
          : "interrupted",
  };
}

/** An app-owned delegated child settles itself and reports to its parent. */
const isAppOwnedDelegation = (task: {
  readonly origin: string;
  readonly childThreadId: ThreadId | null;
}) => task.origin === "app_owned" && task.childThreadId !== null;

/**
 * Settles orphaned runs the way a restart would, one run at a time: failed
 * with a provider error the person can act on, or, when the project continues
 * threads after a restart, cancelled with a continuation queued. Every write
 * is gated on the run still running the same attempt, so a turn that ends on
 * its own in the meantime wins.
 */
export const makeSettler = Effect.gen(function* () {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const eventSink = yield* EventSink.EventSinkV2;
  const ids = yield* IdAllocator.IdAllocatorV2;
  const settings = yield* ServerSettings.ServerSettingsService;
  const sessions = yield* ProviderSessionManager.ProviderSessionManagerV2;

  const settle = Effect.fn("OrphanedRuns.settle")(function* (input: {
    readonly threadId: ThreadId;
    readonly runId: RunId;
    readonly kind: OrphanedRunKind;
  }) {
    const projection = yield* projections.getRuntimeRecoveryProjection(input.threadId);
    const run = projection.runs.find((candidate) => candidate.id === input.runId);
    if (run === undefined || run.status !== "running" || run.activeAttemptId === null) {
      return false;
    }
    const attemptId = run.activeAttemptId;
    const attempt = projection.attempts.find((candidate) => candidate.id === attemptId);
    const providerThread = projection.providerThreads.find(
      (candidate) => candidate.id === run.providerThreadId,
    );
    const providerTurn = latestProviderTurnForAttempt(projection.providerTurns, attemptId);
    const serverSettings = yield* settings.getSettings.pipe(Effect.orElseSucceed(() => null));
    const continueRun =
      serverSettings !== null &&
      resolveProjectSettings(serverSettings, projection.thread.projectId).settings
        .continueThreadsAfterServerUpdate &&
      projection.thread.archivedAt === null &&
      projection.thread.deletedAt === null &&
      projection.thread.providerInstanceId === run.providerInstanceId;
    // A continuation only resumes a cancelled run, as after a restart.
    const status = continueRun ? "cancelled" : "failed";
    const now = yield* DateTime.now;
    const commandId = CommandId.make(`command:orphaned-run:${run.id}:${input.kind}`);
    const allocateEventId = () => ids.allocate.event({ threadId: input.threadId, commandId });
    const runNodeIds = new Set(
      projection.nodes.filter((node) => node.runId === run.id).map((node) => node.id),
    );
    const delegatedNodeIds = new Set<string>([
      ...projection.subagents.filter(isAppOwnedDelegation).map((subagent) => subagent.id),
      ...projection.turnItems.flatMap((item) =>
        item.type === "subagent" && isAppOwnedDelegation(item) ? [item.subagentId] : [],
      ),
    ]);
    const base = {
      threadId: input.threadId,
      runId: run.id,
      providerInstanceId: run.providerInstanceId,
      occurredAt: now,
    };
    const events: Array<OrchestrationV2DomainEvent> = [];
    for (const request of projection.runtimeRequests) {
      if (
        request.status !== "pending" ||
        request.responseCapability.type === "message" ||
        !runNodeIds.has(request.nodeId)
      ) {
        continue;
      }
      events.push({
        id: yield* allocateEventId(),
        type: "runtime-request.updated",
        threadId: input.threadId,
        nodeId: request.nodeId,
        occurredAt: now,
        payload: {
          ...request,
          status: "expired",
          responseCapability: { type: "not_resumable", reason: ORPHANED_RUN_MESSAGES[input.kind] },
          resolvedAt: now,
        },
      });
    }
    for (const subagent of projection.subagents) {
      if (subagent.runId !== run.id || !isOpen(subagent.status) || isAppOwnedDelegation(subagent)) {
        continue;
      }
      events.push({
        ...base,
        id: yield* allocateEventId(),
        type: "subagent.updated",
        nodeId: subagent.id,
        driver: subagent.driver,
        providerInstanceId: subagent.providerInstanceId,
        payload: { ...subagent, status: "cancelled", completedAt: now, updatedAt: now },
      });
    }
    for (const message of projection.messages) {
      if (message.runId !== run.id || !message.streaming) continue;
      events.push({
        ...base,
        id: yield* allocateEventId(),
        type: "message.updated",
        ...(message.nodeId === null ? {} : { nodeId: message.nodeId }),
        payload: { ...message, streaming: false, updatedAt: now },
      });
    }
    let lastItemOrdinal = 0;
    for (const item of projection.turnItems) {
      if (item.runId !== run.id) continue;
      lastItemOrdinal = Math.max(lastItemOrdinal, item.ordinal);
      if (!isOpen(item.status) || (item.type === "subagent" && isAppOwnedDelegation(item))) {
        continue;
      }
      events.push({
        ...base,
        id: yield* allocateEventId(),
        type: "turn-item.updated",
        ...(item.nodeId === null ? {} : { nodeId: item.nodeId }),
        payload:
          item.type === "secret_request" && item.secretStatus === "pending"
            ? {
                ...item,
                status: "cancelled",
                secretStatus: "cancelled",
                completedAt: now,
                updatedAt: now,
              }
            : item.type === "access_request" && item.accessStatus === "pending"
              ? {
                  ...item,
                  status: "cancelled",
                  accessStatus: "cancelled",
                  completedAt: now,
                  updatedAt: now,
                }
              : {
                  ...item,
                  status: "cancelled",
                  completedAt: now,
                  updatedAt: now,
                  ...(item.type === "reasoning" || item.type === "assistant_message"
                    ? { streaming: false }
                    : {}),
                },
      });
    }
    if (providerTurn !== undefined && isOpen(providerTurn.status)) {
      events.push({
        ...base,
        id: yield* allocateEventId(),
        type: "provider-turn.updated",
        nodeId: providerTurn.nodeId,
        payload: { ...providerTurn, status, completedAt: now },
      });
    }
    if (attempt !== undefined && isOpen(attempt.status)) {
      events.push({
        ...base,
        id: yield* allocateEventId(),
        type: "run-attempt.updated",
        nodeId: attempt.rootNodeId,
        payload: { ...attempt, status, completedAt: now },
      });
    }
    if (status === "failed" && providerThread !== undefined) {
      const rootNodeId = attempt?.rootNodeId ?? run.rootNodeId;
      events.push({
        ...base,
        id: yield* allocateEventId(),
        type: "turn-item.updated",
        ...(rootNodeId === null ? {} : { nodeId: rootNodeId }),
        payload: makeProviderFailureTurnItem({
          idAllocator: ids,
          driver: providerThread.driver,
          threadId: input.threadId,
          runId: run.id,
          nodeId: rootNodeId,
          providerThreadId: providerThread.id,
          providerTurnId:
            providerTurn?.id ??
            attempt?.providerTurnId ??
            ids.derive.providerTurn({
              driver: providerThread.driver,
              nativeTurnId: `failed:${attemptId}`,
            }),
          itemOrdinal: lastItemOrdinal + 1,
          failure: makeProviderFailure({
            class: "provider_error",
            message: ORPHANED_RUN_MESSAGES[input.kind],
            code: `orphaned_run_${input.kind}`,
            retryable: true,
          }),
          occurredAt: now,
        }),
      });
    }
    events.push({
      ...base,
      id: yield* allocateEventId(),
      type: "run.updated",
      payload: { ...run, status, queuePosition: null, completedAt: now },
    });
    for (const node of projection.nodes) {
      if (node.runId !== run.id || !isOpen(node.status) || delegatedNodeIds.has(node.id)) continue;
      events.push({
        ...base,
        id: yield* allocateEventId(),
        type: "node.updated",
        nodeId: node.id,
        payload: { ...node, status, completedAt: now },
      });
    }
    if (providerThread !== undefined && providerThread.status === "active") {
      events.push({
        id: yield* allocateEventId(),
        type: "provider-thread.updated",
        threadId: input.threadId,
        driver: providerThread.driver,
        providerInstanceId: providerThread.providerInstanceId,
        occurredAt: now,
        payload: { ...providerThread, status: "idle", updatedAt: now },
      });
    }
    const effects: Array<EffectOutbox.PendingOrchestrationEffectV2> = continueRun
      ? [
          {
            id: `effect:orphaned-run-continuation:${run.id}`,
            commandId,
            threadId: input.threadId,
            request: { type: "provider-runtime.continue", sourceRunId: run.id },
          },
        ]
      : [];
    const result = yield* eventSink.writeIfRunCurrent({
      commandId,
      threadId: input.threadId,
      runId: run.id,
      activeAttemptId: attemptId,
      expectedStatus: "running",
      events,
      effects,
    });
    if (!result.committed) return false;
    yield* Effect.logWarning("Settled a running run nothing was driving", {
      threadId: input.threadId,
      runId: run.id,
      kind: input.kind,
      continued: continueRun,
    });
    // A provider still working on the turn would go on changing files with
    // nobody watching, and a continuation would start on a busy thread.
    if (
      input.kind === "unobserved" &&
      providerThread?.providerSessionId != null &&
      providerTurn !== undefined
    ) {
      const runtime = yield* sessions
        .get(providerThread.providerSessionId)
        .pipe(Effect.orElseSucceed(() => Option.none()));
      if (Option.isSome(runtime)) {
        yield* runtime.value
          .interruptTurn({ providerThread, providerTurnId: providerTurn.id })
          .pipe(
            Effect.timeout("10 seconds"),
            Effect.catchCause((cause) =>
              Cause.hasInterruptsOnly(cause)
                ? Effect.failCause(cause)
                : Effect.logInfo("Could not stop the provider turn of a settled run", {
                    runId: run.id,
                    cause: Cause.pretty(cause),
                  }),
            ),
          );
      }
    }
    return true;
  });

  /**
   * Ends a run stuck in `waiting` (see `stuckWaitingRun`): its provider turn
   * already ended, only the checkpoint never landed. The run keeps no
   * checkpoint, like one whose capture failed, and the queue behind it drains.
   */
  const settleWaiting = Effect.fn("OrphanedRuns.settleWaiting")(function* (input: {
    readonly threadId: ThreadId;
    readonly runId: RunId;
    readonly status: "completed" | "failed" | "interrupted";
  }) {
    const projection = yield* projections.getRuntimeRecoveryProjection(input.threadId);
    const run = projection.runs.find((candidate) => candidate.id === input.runId);
    if (run === undefined || run.status !== "waiting" || run.activeAttemptId === null) {
      return false;
    }
    const now = yield* DateTime.now;
    const commandId = CommandId.make(`command:waiting-run-deadline:${run.id}`);
    const allocateEventId = () => ids.allocate.event({ threadId: input.threadId, commandId });
    const base = {
      threadId: input.threadId,
      runId: run.id,
      providerInstanceId: run.providerInstanceId,
      occurredAt: now,
    };
    const events: Array<OrchestrationV2DomainEvent> = [];
    const { delegatedCompletion: _delegatedCompletion, ...runWithoutDelegatedCompletion } = run;
    events.push({
      ...base,
      id: yield* allocateEventId(),
      type: "run.updated",
      ...(run.rootNodeId === null ? {} : { nodeId: run.rootNodeId }),
      payload: {
        ...runWithoutDelegatedCompletion,
        status: input.status,
        queuePosition: null,
        completedAt: now,
      },
    });
    for (const node of projection.nodes) {
      if (node.runId !== run.id || !isOpen(node.status)) continue;
      events.push({
        ...base,
        id: yield* allocateEventId(),
        type: "node.updated",
        nodeId: node.id,
        payload: { ...node, status: input.status, completedAt: now },
      });
    }
    const result = yield* eventSink.writeIfRunCurrent({
      commandId,
      threadId: input.threadId,
      runId: run.id,
      activeAttemptId: run.activeAttemptId,
      expectedStatus: "waiting",
      events,
    });
    if (!result.committed) return false;
    yield* Effect.logWarning("Settled a run stuck saving its checkpoint", {
      threadId: input.threadId,
      runId: run.id,
      status: input.status,
    });
    return true;
  });

  return { settle, settleWaiting };
});
