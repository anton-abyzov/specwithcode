import * as Context from "effect/Context";
import type {
  OrchestrationV2DomainEvent,
  OrchestrationV2ThreadProjection,
  RunId,
} from "@specweave-studio/contracts";
import { backgroundWorkHoldsCompletion } from "@specweave-studio/shared/orchestrationV2PendingBackgroundWork";
import {
  threadPullRequestsOf,
  visibleThreadPullRequests,
} from "@specweave-studio/shared/threadPullRequests";
import { latestExecutedRun } from "@specweave-studio/shared/orchestrationV2ThreadError";

/**
 * Server composition flag. No environment, settings or RPC switch enables it.
 * 1069 alone may provide true when current delivery evidence gates are wired.
 */
export class DeferredResolutionActivation extends Context.Reference<boolean>(
  "studio/orchestration-v2/DeferredResolutionActivation",
  { defaultValue: () => false },
) {}

// The same set as ThreadManagementService.isTerminalRunStatus, which cannot be
// imported here without a cycle through Orchestrator.ts; a test keeps them equal.
const ENDED_RUN_STATUSES: ReadonlySet<string> = new Set([
  "completed",
  "interrupted",
  "failed",
  "cancelled",
  "rolled_back",
]);

/**
 * A secret or access card whose run has ended. The agent that asked has
 * stopped, so the card takes no answer and holds nothing open; the leaked
 * node sweep closes it. A card with no known run still counts as live.
 */
export function requestCardRunEnded(
  item: OrchestrationV2ThreadProjection["turnItems"][number],
  runs: ReadonlyArray<Pick<OrchestrationV2ThreadProjection["runs"][number], "id" | "status">>,
): boolean {
  if (item.type !== "secret_request" && item.type !== "access_request") return false;
  const run =
    item.runId === null ? undefined : runs.find((candidate) => candidate.id === item.runId);
  return run !== undefined && ENDED_RUN_STATUSES.has(run.status);
}

type ResolutionProjection = Pick<
  OrchestrationV2ThreadProjection,
  "thread" | "runs" | "runtimeRequests" | "subagents" | "providerThreads" | "turnItems"
>;

/**
 * Run/pending-work readiness only, not affirmative delivery acceptance.
 * Apply current request-bound delivery evidence under the same lock before the
 * existing settle mutation; completed runs and notes are not that evidence.
 */
export function deferredResolutionBlocked(projection: ResolutionProjection, runId: RunId): boolean {
  const { thread, runs, runtimeRequests, subagents, providerThreads, turnItems } = projection;
  const run = runs.find((candidate) => candidate.id === runId);
  return (
    run === undefined ||
    // The turn that ran last, as receipts bind it: queued runs are delivered
    // out of ordinal order, and one cancelled before it started never ran.
    latestExecutedRun(runs)?.id !== runId ||
    runs.some(
      (candidate) =>
        candidate.id !== runId &&
        ["preparing", "queued", "starting", "running", "waiting"].includes(candidate.status),
    ) ||
    thread.deletedAt !== null ||
    thread.archivedAt !== null ||
    thread.settledOverride !== null ||
    (thread.deferredResolution?.runId === runId && thread.deferredResolution.revoked === true) ||
    thread.pinnedAt != null ||
    thread.autoSettleDisabledAt != null ||
    thread.movedTo != null ||
    visibleThreadPullRequests(threadPullRequestsOf(thread)).some(
      (link) => link.watch !== undefined,
    ) ||
    runtimeRequests.some((request) => request.status === "pending") ||
    turnItems.some(
      (item) =>
        ((item.type === "secret_request" && item.secretStatus === "pending") ||
          (item.type === "access_request" && item.accessStatus === "pending")) &&
        !requestCardRunEnded(item, runs),
    ) ||
    subagents.some(
      (child) =>
        ["idle", "pending", "running", "waiting"].includes(child.status) ||
        (child.completionDelivery !== undefined &&
          ["pending", "claimed"].includes(child.completionDelivery.state)),
    ) ||
    providerThreads.some((providerThread) =>
      backgroundWorkHoldsCompletion(providerThread.pendingBackgroundTasks ?? []),
    )
  );
}

/** Once intervening work appears, this intent can never resolve a later turn. */
export function invalidatesDeferredResolution(
  event: OrchestrationV2DomainEvent,
  runId?: RunId,
): boolean {
  switch (event.type) {
    case "message.updated":
      return event.payload.role === "user";
    case "run.created":
      return event.payload.id !== runId;
    case "run.updated":
      return (
        (runId === undefined || event.payload.id === runId) &&
        ["failed", "interrupted", "cancelled", "rolled_back"].includes(event.payload.status)
      );
    case "turn-item.updated":
      return (
        event.payload.type === "run_interrupt_request" ||
        (event.payload.type === "secret_request" && event.payload.secretStatus === "pending") ||
        (event.payload.type === "access_request" && event.payload.accessStatus === "pending")
      );
    case "provider-thread.updated":
      return backgroundWorkHoldsCompletion(event.payload.pendingBackgroundTasks ?? []);
    case "runtime-request.updated":
      return event.payload.status === "pending";
    case "subagent.updated":
      return ["idle", "pending", "running", "waiting"].includes(event.payload.status);
    case "thread.unsettled":
    case "thread.pinned":
    case "thread.archived":
    case "thread.deleted":
    case "thread.auto-settle-set":
    case "thread.provider-switched":
      return true;
    default:
      return false;
  }
}
