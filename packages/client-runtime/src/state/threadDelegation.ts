/**
 * What a thread whose own turn is over still waits on: the direct children at
 * work, the ones that stalled, and results it has not read. One rule for the
 * web list, the open thread and mobile, so every surface says the same thing.
 *
 * Which children sit inside a thread (rather than being listed threads) is the
 * caller's rule, passed as `childrenOf`: the shared code does not know the
 * project's coordinators.
 */
import { isOrchestrationV2WorkActive } from "@specweave-studio/contracts";

import {
  subagentExecutionStatus,
  threadAwaitingPerson,
  threadRunHealth,
  threadRuntimeIsActive,
  type EnvironmentThreadShell,
} from "./models.ts";

export interface DelegatedThread {
  readonly threadId: string;
  readonly title: string;
}

export interface ThreadDelegationState {
  /** Direct children at work, or with work at work below them. */
  readonly working: readonly DelegatedThread[];
  /** Direct children whose run went quiet or lost its background work, with nothing below at work. */
  readonly stalled: readonly DelegatedThread[];
  /** Direct children that finished after the parent's latest run ended. */
  readonly unread: readonly DelegatedThread[];
}

export const NO_THREAD_DELEGATION: ThreadDelegationState = Object.freeze({
  working: [],
  stalled: [],
  unread: [],
});

type Shell = EnvironmentThreadShell;

/** Subagents rarely nest deeply; the cap only stops a malformed cycle. */
const MAX_DEPTH = 16;
const LABEL_MAX = 60;

type OwnWork = "working" | "stalled" | "person" | "unknown" | "idle";

/** One thread's own state, ignoring anything below it. */
function ownWork(
  thread: Shell,
  parent: Shell | undefined,
  unreachable: ReadonlySet<string> | undefined,
  nowMs: number,
): OwnWork {
  const status = subagentExecutionStatus({ thread, parent, unreachable });
  if (status === "unknown") return "unknown";
  if (threadRuntimeIsActive(thread.runtime) && isOrchestrationV2WorkActive(status)) {
    // A run blocked on the person waits on them, not on its work.
    if (threadAwaitingPerson(thread) !== null) return "person";
    return threadRunHealth(thread, nowMs)?.state === "stalled" ? "stalled" : "working";
  }
  return threadLostWork(thread) !== null ? "stalled" : "idle";
}

/** Resolved, archived or deleted: the person dealt with it, so it raises nothing. */
const putAway = (thread: Shell) =>
  thread.archivedAt != null || thread.deletedAt != null || thread.settledOverride === "settled";

const millis = (value: string | null | undefined) => {
  const ms = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(ms) ? ms : null;
};

// A cancelled or stopped run left no result to read; one cut short with its
// background work lost reads stalled instead.
const RESULT_RUNS: ReadonlySet<string> = new Set(["completed", "failed"]);

/**
 * The direct children of `parent` that are at work, stalled, or finished
 * unread. A child counts once however deep the work below it is.
 */
export function threadDelegationState(input: {
  readonly parent: Shell;
  /** The threads shown inside a thread, on the parent's machine. */
  readonly childrenOf: (threadId: string) => readonly Shell[];
  /** Hosts that do not answer now; their threads are unknown, never at work or stalled. */
  readonly unreachable?: ReadonlySet<string> | undefined;
  readonly nowMs: number;
}): ThreadDelegationState {
  const { parent, childrenOf, unreachable, nowMs } = input;
  if (unreachable?.has(parent.environmentId)) return NO_THREAD_DELEGATION;
  const seen = new Set<string>([parent.id]);
  // What the subtree below a thread holds: work at work, or a stall.
  const below = (thread: Shell, depth: number): { working: boolean; stalled: boolean } => {
    const result = { working: false, stalled: false };
    if (depth > MAX_DEPTH) return result;
    for (const child of childrenOf(thread.id)) {
      if (seen.has(child.id)) continue;
      seen.add(child.id);
      const own = ownWork(child, thread, unreachable, nowMs);
      const deeper = below(child, depth + 1);
      result.working ||= own === "working" || deeper.working;
      result.stalled ||= (own === "stalled" && !putAway(child)) || deeper.stalled;
    }
    return result;
  };
  const parentActive = threadRuntimeIsActive(parent.runtime);
  const parentRun = parent.latestRun;
  // A child that finished inside the parent's run was read in that turn (a
  // waited-on review, a completion steered in); only a later end is unread.
  const parentEnded = millis(
    parentRun?.completedAt ?? parentRun?.startedAt ?? parentRun?.requestedAt,
  );
  const working: DelegatedThread[] = [];
  const stalled: DelegatedThread[] = [];
  const unread: DelegatedThread[] = [];
  for (const child of childrenOf(parent.id)) {
    if (seen.has(child.id)) continue;
    seen.add(child.id);
    const own = ownWork(child, parent, unreachable, nowMs);
    const deeper = below(child, 1);
    const entry = { threadId: child.id, title: child.title || "Untitled thread" };
    if (own === "working" || deeper.working) working.push(entry);
    else if (putAway(child) || own === "unknown") continue;
    else if (own === "stalled" || deeper.stalled) stalled.push(entry);
    else if (own === "idle" && !parentActive && parentEnded !== null) {
      const run = child.latestRun;
      const ended = millis(run?.completedAt);
      if (run && RESULT_RUNS.has(run.status) && ended !== null && ended > parentEnded)
        unread.push(entry);
    }
  }
  return working.length || stalled.length || unread.length
    ? { working, stalled, unread }
    : NO_THREAD_DELEGATION;
}

/**
 * The first background work the thread's latest run lost to a restart or an
 * update, with no run since; null otherwise.
 */
export function threadLostWork(
  thread: Pick<Shell, "runtime"> & Partial<Pick<Shell, "lostBackgroundWork">>,
): string | null {
  if (threadRuntimeIsActive(thread.runtime)) return null;
  const first = thread.lostBackgroundWork?.find((label) => label.trim().length > 0)?.trim();
  if (first === undefined) return null;
  return first.length > LABEL_MAX ? `${first.slice(0, LABEL_MAX - 1).trimEnd()}…` : first;
}

export type ThreadDelegationKind = "waiting" | "stalled" | "unread";

export interface ThreadDelegationWords {
  readonly kind: ThreadDelegationKind;
  readonly label: string;
  /** The threads the label is about, for a tooltip; null when it names the thread's own work. */
  readonly names: string | null;
  /** The children the label is about, in order, so a surface can link them. */
  readonly threads: readonly DelegatedThread[];
}

const NAMED_MAX = 5;

/** "A, B and C" up to five titles, then "and N more". */
export function delegatedThreadNames(threads: readonly DelegatedThread[]): string | null {
  if (threads.length === 0) return null;
  const titles = threads.slice(0, NAMED_MAX).map((thread) => thread.title);
  const more = threads.length - titles.length;
  if (more > 0) return `${titles.join(", ")} and ${more} more`;
  if (titles.length === 1) return titles[0]!;
  return `${titles.slice(0, -1).join(", ")} and ${titles.at(-1)}`;
}

/**
 * The words a thread goes by while its own run is over: waiting on threads,
 * stalled, or results not read. Null while its own run is active (it reads
 * "Working") or when nothing below it asks to be said.
 */
export function threadDelegationWords(
  thread: Pick<Shell, "runtime"> & Partial<Pick<Shell, "lostBackgroundWork">>,
  state: ThreadDelegationState,
): ThreadDelegationWords | null {
  if (threadRuntimeIsActive(thread.runtime)) return null;
  const said = (
    kind: ThreadDelegationKind,
    threads: readonly DelegatedThread[],
    one: string,
    several: string,
  ): ThreadDelegationWords => ({
    kind,
    label: threads.length === 1 ? one : several,
    names: delegatedThreadNames(threads),
    threads,
  });
  const { working, stalled, unread } = state;
  if (working.length > 0)
    return said("waiting", working, "Waiting on 1 thread", `Waiting on ${working.length} threads`);
  if (stalled.length > 0)
    return said(
      "stalled",
      stalled,
      `Stalled: ${stalled[0]!.title}`,
      `${stalled.length} threads stalled`,
    );
  const lost = threadLostWork(thread);
  if (lost !== null)
    return { kind: "stalled", label: `Stalled: lost ${lost}`, names: null, threads: [] };
  if (unread.length > 0)
    return said(
      "unread",
      unread,
      `Result not read: ${unread[0]!.title}`,
      `${unread.length} results not read`,
    );
  return null;
}
