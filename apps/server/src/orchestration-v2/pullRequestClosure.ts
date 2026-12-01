import type { ThreadIncrementProgress, ThreadPullRequestLink } from "@specweave-studio/contracts";
import {
  threadPullRequestKeyOf,
  visibleThreadPullRequests,
} from "@specweave-studio/shared/threadPullRequests";

import { boardStatus } from "../project/IncrementCopies.ts";

/** Wait for sync to see the whole delivery. One terminal watch owns the follow-up. */
export function mergedWatchDisposition(
  current: ThreadPullRequestLink,
  links: ReadonlyArray<ThreadPullRequestLink>,
): "finish" | "wait" | "close-increment" {
  const delivery = visibleThreadPullRequests(links);
  const time = (link: ThreadPullRequestLink) => Date.parse(link.snapshot?.mergedAt ?? "");
  const key = threadPullRequestKeyOf(current);

  if (
    current.snapshot?.state !== "merged" ||
    !Number.isFinite(time(current)) ||
    delivery.some((link) => link.snapshot?.state === "closed") ||
    delivery.some(
      (link) =>
        link.snapshot?.state === "merged" &&
        (time(link) > time(current) ||
          (time(link) === time(current) && threadPullRequestKeyOf(link) > key)),
    )
  ) {
    return "finish";
  }
  if (delivery.some((link) => link.snapshot?.state !== "merged")) return "wait";
  if (
    !delivery.some((link) => threadPullRequestKeyOf(link) === key) ||
    delivery.some(
      (link) =>
        !Number.isFinite(time(link)) ||
        link.stack?.layers.some(
          (layer) =>
            layer.state !== "merged" &&
            !delivery.some(
              (sibling) =>
                sibling.host === link.host &&
                sibling.repository === link.repository &&
                sibling.number === layer.number &&
                sibling.snapshot?.state === "merged",
            ),
        ),
    )
  ) {
    return "finish";
  }
  return "close-increment";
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
