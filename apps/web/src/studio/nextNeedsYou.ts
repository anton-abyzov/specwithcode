import { classifyProjectActions } from "@specweave-studio/shared/projectAttention";
import { observeProjectThread } from "@specweave-studio/client-runtime/state/projectAttention";
import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";

import { projectThreadGroup } from "./projectWorkspaceModel";

/** A thread under Needs you, given in the sidebar's own order. */
export interface NeedsYouCandidate {
  readonly key: string;
  /** When its oldest open request was asked (epoch ms); null when the request has no time. */
  readonly since: number | null;
  /** False when another machine's app raises this item, so this window does not count it. */
  readonly raised?: boolean;
}

/**
 * Whether a thread sits under Needs you (the sidebar's own rule), and since
 * when. `waiting` is false for every other thread. A plan or a report's
 * Blockers has no ask time, so `since` is null for it.
 */
export function needsYouWaitingSince(
  thread: EnvironmentThreadShell,
): { readonly waiting: boolean; readonly since: number | null } {
  if (projectThreadGroup(thread) !== "Needs you") return { waiting: false, since: null };
  const observation = observeProjectThread(thread);
  const actionIds = new Set(classifyProjectActions(observation).map((action) => action.requestId));
  let since: number | null = null;
  for (const request of observation.requests) {
    if (!actionIds.has(request.id) || request.createdAt === null) continue;
    if (since === null || request.createdAt < since) since = request.createdAt;
  }
  return { waiting: true, since };
}

/**
 * The order `thread.nextNeedsYou` walks: items with an ask time first, longest
 * waiting first; then items without one, in sidebar order. Ties keep sidebar
 * order. Items another machine's app raises are left out, as in the Needs you
 * count.
 */
export function orderNeedsYou(
  candidates: ReadonlyArray<NeedsYouCandidate>,
): ReadonlyArray<NeedsYouCandidate> {
  return candidates
    .map((candidate, index) => ({ candidate, index }))
    .filter(({ candidate }) => candidate.raised !== false)
    .toSorted((a, b) => {
      const at = a.candidate.since;
      const bt = b.candidate.since;
      if (at !== null && bt !== null && at !== bt) return at - bt;
      if (at === null && bt !== null) return 1;
      if (at !== null && bt === null) return -1;
      return a.index - b.index;
    })
    .map(({ candidate }) => candidate);
}

/**
 * The thread `thread.nextNeedsYou` opens. From a thread outside the order it
 * opens the first; from one inside it, the next, wrapping to the first, so
 * pressing again walks every waiting thread once. Null when nothing else needs
 * the person.
 */
export function nextNeedsYouKey(
  candidates: ReadonlyArray<NeedsYouCandidate>,
  currentKey: string | null,
): string | null {
  const ordered = orderNeedsYou(candidates);
  const index = currentKey === null ? -1 : ordered.findIndex((entry) => entry.key === currentKey);
  if (index === -1) return ordered[0]?.key ?? null;
  if (ordered.length === 1) return null;
  return ordered[(index + 1) % ordered.length]!.key;
}
