import type { ThreadIncrementProgress, ThreadPullRequestLink } from "@specweave-studio/contracts";
import {
  normalizeThreadPullRequestKey,
  threadPullRequestKeyOf,
  threadPullRequestKeysEqual,
  visibleThreadPullRequests,
} from "@specweave-studio/shared/threadPullRequests";

import { boardStatus } from "../project/IncrementCopies.ts";

/** Wait for sync to see the whole delivery. One terminal watch owns the follow-up. */
export function mergedWatchDisposition(
  current: ThreadPullRequestLink,
  links: ReadonlyArray<ThreadPullRequestLink>,
): "finish" | "wait" | "close-increment" {
  const delivery = visibleThreadPullRequests(links);
  if (
    current.snapshot?.state !== "merged" ||
    delivery.some((link) => link.snapshot?.state === "closed")
  ) {
    return "finish";
  }
  if (delivery.some((link) => link.snapshot?.state !== "merged")) return "wait";
  if (
    !delivery.some((link) => threadPullRequestKeysEqual(link, current)) ||
    delivery.some(
      (link) =>
        !Number.isFinite(Date.parse(link.snapshot?.mergedAt ?? "")) ||
        link.stack?.layers.some(
          (layer) =>
            layer.state !== "merged" &&
            !delivery.some(
              (sibling) =>
                threadPullRequestKeysEqual(sibling, {
                  ...normalizeThreadPullRequestKey(link),
                  number: layer.number,
                }) && sibling.snapshot?.state === "merged",
            ),
        ),
    )
  ) {
    return "finish";
  }
  // Select from the active watches. The selected watch clears all watches in
  // the same transaction as its wake.
  return delivery.some(
    (link) =>
      link.watch !== undefined && threadPullRequestKeyOf(link) < threadPullRequestKeyOf(current),
  )
    ? "wait"
    : "close-increment";
}

export function incrementReadyForClosurePass(increment: ThreadIncrementProgress): boolean {
  const status = boardStatus(increment.status);
  return (
    (status === "active" || status === "review") &&
    increment.binding !== "name" &&
    /^\d{4,}[a-z]?-[a-z0-9]+(?:-[a-z0-9]+)*$/iu.test(increment.incrementId) &&
    increment.readable &&
    increment.criteria.length > 0 &&
    increment.tasks.length > 0 &&
    increment.tasks.every((task) => task.status === "done" || task.status === "skipped")
  );
}

/** Prefix on `messageId` for non-PR closure wakes so dedupe survives restarts. */
export const NON_PR_CLOSURE_MESSAGE_PREFIX = "message:increment-closure:";

export function nonPrClosureMessagePrefixFor(incrementId: string): string {
  return `${NON_PR_CLOSURE_MESSAGE_PREFIX}${incrementId}:`;
}

const ACTIVE_RUN_STATUSES = new Set(["preparing", "queued", "starting", "running", "waiting"]);

/**
 * Whether a thread is eligible for a non-PR increment closure wake after a
 * completed run: active non-coordinator, non-subagent, non-plan thread with
 * no remaining queued/active runs and no visible delivery pull requests (PR
 * deliveries are owned by PullRequestWatchReactor instead).
 */
export function nonPrClosureThreadEligible(
  thread: {
    readonly id: string;
    readonly archivedAt: unknown;
    readonly settledAt: unknown;
    readonly settledOverride: string | null;
    readonly interactionMode: string;
    readonly pullRequests?: ReadonlyArray<ThreadPullRequestLink> | undefined;
  },
  runs: ReadonlyArray<{ readonly status: string; readonly queueHeld?: boolean | undefined }>,
  defersToParent: boolean,
  coordinatorThreadId?: string | null,
  options?: {
    readonly projectPaused?: boolean | undefined;
    readonly projectArchived?: boolean | undefined;
    readonly hasHeldQueuedRuns?: boolean | undefined;
  },
): boolean {
  if (defersToParent) return false;
  if (options?.projectPaused || options?.projectArchived || options?.hasHeldQueuedRuns) {
    return false;
  }
  if (
    String(thread.id).startsWith("project-coordinator:") ||
    (coordinatorThreadId != null && thread.id === coordinatorThreadId)
  ) {
    return false;
  }
  if (thread.interactionMode === "plan") return false;
  if (thread.archivedAt !== null) return false;
  if (
    thread.settledOverride === "settled" ||
    (thread.settledOverride !== "active" && thread.settledAt !== null)
  ) {
    return false;
  }
  if (runs.some((run) => ACTIVE_RUN_STATUSES.has(run.status) || run.queueHeld === true)) {
    return false;
  }
  if (visibleThreadPullRequests(thread.pullRequests ?? []).length > 0) return false;
  return true;
}

/** True when this thread already received a non-PR closure wake for `incrementId`. */
export function nonPrClosureWakeAlreadySent(
  runs: ReadonlyArray<{ readonly userMessageId: string }>,
  incrementId: string,
): boolean {
  const prefix = nonPrClosureMessagePrefixFor(incrementId);
  return runs.some((run) => String(run.userMessageId).startsWith(prefix));
}

export function nonPrClosureWakePrompt(incrementId: string): string {
  return (
    `All tasks in increment ${incrementId} are done or skipped and no pull requests are linked to this thread yet. ` +
    `If your changes still need a pull request, open and link it now; otherwise finish closing the increment: ` +
    `run specweave verify ${incrementId}, complete any remaining review or release gate, ` +
    `and run specweave complete ${incrementId} when every gate passes. If a gate still blocks closure, report what remains.`
  );
}
