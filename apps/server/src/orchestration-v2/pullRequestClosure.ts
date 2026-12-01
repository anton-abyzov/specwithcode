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
