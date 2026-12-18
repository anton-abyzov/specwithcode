import { isPersonOnlyPendingUserInput } from "@specweave-studio/contracts";
import { isSoleNoBlockerText, reportWaitReason } from "@specweave-studio/shared/reportDocument";
import * as DateTime from "effect/DateTime";
import {
  attentionIdentity,
  classifyProjectActions,
  type AttentionFreshness,
  type AttentionObservation,
  type ProjectAction,
} from "@specweave-studio/shared/projectAttention";
import {
  threadAwaitingPerson,
  subagentExecutionStatus,
  threadRunHealth,
  threadRuntimeIsActive,
  type EnvironmentThreadShell,
} from "./models.ts";
import { attentionOwnerMachine, remoteWorkerLaunchers } from "./attentionOwner.ts";

export {
  attentionOwnerMachine,
  raisesAttention,
  remoteWorkerLaunchers,
  type AttentionLauncher,
} from "./attentionOwner.ts";

/** Request ids of the cards an update records to ask a closed question again. */
const REOPENED_REQUEST_PREFIX = "update-reopen";
const millis = (value: string | null | undefined): number | null => {
  const n = value ? Date.parse(value) : NaN;
  return Number.isFinite(n) ? n : null;
};
/** How the host names a project's coordinator thread (see projectCoordinatorThreads). */
const COORDINATOR_THREAD_PREFIX = "project-coordinator:";
/**
 * Whether a thread's final report is read by an agent rather than the person:
 * a provider-native subagent (Claude's Agent tool, Codex or Cursor subagents),
 * whose report is its parent's tool result, or a delegate_task child of a
 * worker, whose report is delivered to that worker. A coordinator's workers
 * report to the person (the coordinator never repeats their results), so their
 * blockers still count.
 */
export const reportsToParentAgent = (
  thread: {
    readonly lineage?: EnvironmentThreadShell["lineage"] | undefined;
    readonly source?:
      | {
          readonly creationSource?: EnvironmentThreadShell["source"]["creationSource"] | undefined;
          readonly purpose?: EnvironmentThreadShell["source"]["purpose"] | undefined;
        }
      | undefined;
  },
  coordinatorThreadId: string | null = null,
): boolean => {
  if (thread.source?.purpose === "advisor") return true;
  if (thread.lineage?.relationshipToParent !== "subagent") return false;
  if (thread.source?.creationSource === "provider") return true;
  const parent = thread.lineage.parentThreadId;
  return (
    typeof parent === "string" &&
    !parent.startsWith(COORDINATOR_THREAD_PREFIX) &&
    (coordinatorThreadId === null || parent !== coordinatorThreadId)
  );
};
/** Accepts a presented thread or a wire shell, whose dates are not yet strings. */
type BackgroundWaitInput = {
  readonly archivedAt?: unknown;
  readonly deletedAt?: unknown;
} & {
  readonly [
    K in
      | "settledOverride"
      | "heldQueuedCount"
      | "hasActionableProposedPlan"
      | "reportedBlocker"
      | "lineage"
      | "source"
      | "runtime"
      | "pendingBackgroundTasks"
  ]?: EnvironmentThreadShell[K] | undefined;
};

/**
 * The one rule for live background work on a thread whose turn has ended,
 * read by every surface that lists a thread: the words it goes by, or null
 * when there is none or something outranks it (a resolved mark, a failed run,
 * or anything that asks the person). It covers commands and a delegated child
 * whose own run ended. Completion alerts deliberately do not use it.
 */
export function threadBackgroundWait(thread: BackgroundWaitInput): string | null {
  const tasks = thread.pendingBackgroundTasks ?? [];
  if (
    tasks.length === 0 ||
    thread.archivedAt != null ||
    thread.deletedAt != null ||
    thread.settledOverride === "settled" ||
    threadRuntimeIsActive(thread.runtime) ||
    thread.runtime?.status === "failed" ||
    (thread.heldQueuedCount ?? 0) > 0 ||
    thread.hasActionableProposedPlan === true ||
    (Boolean(thread.reportedBlocker?.trim()) &&
      !isSoleNoBlockerText(thread.reportedBlocker ?? "") &&
      !reportsToParentAgent(thread) &&
      reportWaitReason(thread.reportedBlocker ?? "") === null)
  )
    return null;
  if (tasks.every((task) => task.kind === "command")) return "Background command running";
  return tasks.every((task) => task.kind === "subagent")
    ? "Waiting for subagents"
    : "Waiting for background work";
}

/** "1 needs you", "2 need you": the one way a count of attention is said. */
export function needsYouLabel(count: number): string {
  return `${count} ${count === 1 ? "needs" : "need"} you`;
}

/**
 * A dependency is separate from an actual pending request or held queue. A failed
 * run waits on nothing: whatever its last report said, the failure is its state.
 */
export function threadDependencyWait(thread: EnvironmentThreadShell): string | null {
  if (thread.archivedAt != null || thread.deletedAt != null || thread.settledOverride === "settled")
    return null;
  if (thread.runtime?.status === "failed") return null;
  const background = threadBackgroundWait(thread);
  if (background) return background;
  if (
    thread.lineage?.relationshipToParent === "subagent" &&
    ["completed", "cancelled", "failed", "interrupted"].includes(
      subagentExecutionStatus({ thread }),
    )
  )
    return null;
  if (thread.runtime?.status === "waiting") {
    return thread.source?.activeWork?.waitThreadId
      ? "Waiting for subagents"
      : (reportWaitReason(thread.source?.activeWork?.label ?? "") ?? "Waiting for background work");
  }
  if (threadRuntimeIsActive(thread.runtime) || reportsToParentAgent(thread)) return null;
  if (
    thread.reportedBlocker &&
    !isSoleNoBlockerText(thread.reportedBlocker) &&
    !reportWaitReason(thread.reportedBlocker)
  )
    return null;
  return thread.reportedWait ?? reportWaitReason(thread.reportedBlocker ?? "");
}

/**
 * Whether a pending runtime request on a nested subagent belongs to its lead
 * rather than the person: any ordinary `user_input` question (not a
 * person-only approval card) or an unreadable-page `Page unavailable` card
 * (which carries no checkout approval option). Real person-only cards
 * (`Payment review`, cloud-delete, Gmail/Slack send, project-action,
 * project-route) and non-`user_input` approvals (permission, command,
 * file-change, file-read, mcp-elicitation, secret, access, sign-in) always
 * stay with the person.
 */
export function isLeadHandledPendingRequest(
  pending:
    | Pick<
        NonNullable<EnvironmentThreadShell["source"]["pendingRuntimeRequest"]>,
        "id" | "kind" | "unreadablePage" | "secretRequest"
      >
    | null
    | undefined,
): boolean {
  if (!pending || pending.kind !== "user_input") return false;
  return !isPersonOnlyPendingUserInput(pending);
}

/**
 * Who an open question card on a worker's own subagent waits on. Such a
 * child reports to its lead, and its result (which names the question) wakes
 * the lead, so the question is the lead's to settle: the lead answers the card
 * or relays a decision only the person can make in its own report, the way a
 * child's report blocker already goes to the lead. "lead" while the asker or
 * its lead still works; "settled" once the lead has completed a turn that
 * started after the asker's last run ended (the turn the asker's result woke),
 * and the card no longer counts. Null when the person must answer: the thread
 * asks the person directly, the request is a person-only approval (a checkout
 * payment review, cloud delete, send, secret, sign-in, permission or command),
 * the lead is the project's coordinator (under any id: its workers ask the
 * person), or for a normal subagent question the lead is gone/archived, failed
 * or stopped, or has not run since. Unreadable-page cards and advisor consults
 * on a nested subagent never escalate to the person.
 */
export function subagentQuestionWait(
  asker: EnvironmentThreadShell,
  lead: EnvironmentThreadShell | undefined,
  coordinatorThreadId: string | null = null,
): "lead" | "settled" | null {
  const pending = asker.source?.pendingRuntimeRequest;
  if (
    !pending ||
    !isLeadHandledPendingRequest(pending) ||
    !reportsToParentAgent(asker, coordinatorThreadId)
  )
    return null;
  if (threadAwaitingPerson(asker)?.kind !== "answer") return null;
  const leadAlive = lead !== undefined && lead.archivedAt == null && lead.deletedAt == null;
  if (pending.unreadablePage === true || asker.source?.purpose === "advisor") {
    return threadRuntimeIsActive(asker.runtime) ||
      (leadAlive && threadRuntimeIsActive(lead.runtime))
      ? "lead"
      : "settled";
  }
  if (!leadAlive) return null;
  if (coordinatorThreadId !== null && lead.id === coordinatorThreadId) return null;
  if (threadRuntimeIsActive(asker.runtime) || threadRuntimeIsActive(lead.runtime)) return "lead";
  const askerEnded = millis(asker.latestRun?.completedAt);
  const leadRun = lead.latestRun;
  const leadStarted = millis(leadRun?.startedAt ?? leadRun?.requestedAt);
  return askerEnded !== null &&
    leadStarted !== null &&
    leadStarted > askerEnded &&
    leadRun?.status === "completed"
    ? "settled"
    : null;
}

/** The thread an attention row's thread reports to, as `aggregateProjectAttention` reads it. */
export function attentionLeadThreadId(thread: EnvironmentThreadShell): string | null {
  return (
    thread.lineage?.parentThreadId ??
    (thread.forkedFrom?.type === "run" ? thread.forkedFrom.threadId : null)
  );
}

/** The words a root goes by while a subagent's question waits on its lead. */
export const SUBAGENT_QUESTION_WAIT = "Waiting for subagents";

/**
 * A turn a usage limit stopped, with nothing run since: the person decides
 * whether to switch model or account, or wait for the reset. An automatic
 * fallback or resume starts a new run, which ends it. A copy handed to another
 * machine is that machine's to raise, and a subagent's stop is its lead's.
 */
function usageLimitStop(
  thread: EnvironmentThreadShell,
  coordinatorThreadId: string | null = null,
): { reason: "limit"; id: string; createdAt: number | null } | null {
  const runtime = thread.runtime;
  if (runtime?.status !== "failed" || runtime.lastErrorClass !== "usage_limit") return null;
  if (
    thread.executionState === "fenced" ||
    (thread.executionMachineId !== undefined && thread.executionMachineId !== thread.environmentId)
  )
    return null;
  if (reportsToParentAgent(thread, coordinatorThreadId)) return null;
  return {
    reason: "limit",
    id: `limit:${thread.latestRun?.runId ?? runtime.activeRunId ?? "legacy"}`,
    createdAt: millis(runtime.lastErrorAt ?? thread.latestRun?.completedAt),
  };
}

export function observeProjectThread(
  thread: EnvironmentThreadShell,
  freshness: AttentionFreshness = "live",
  /** The verdict of subagentQuestionWait: a question its lead settles is not the person's. */
  questionGoesToLead = false,
  coordinatorThreadId: string | null = null,
): AttentionObservation {
  const reportsToAgent = reportsToParentAgent(thread, coordinatorThreadId);
  const pending = thread.source?.pendingRuntimeRequest;
  const suppressedPending =
    pending !== null &&
    pending !== undefined &&
    reportsToAgent &&
    (pending.unreadablePage === true ||
      (thread.source?.purpose === "advisor" && isLeadHandledPendingRequest(pending)));
  const person =
    pending === null || questionGoesToLead || suppressedPending
      ? null
      : threadAwaitingPerson(thread);
  const generation = thread.runtime?.activeRunId ?? thread.latestRun?.runId ?? "legacy";
  const requests: AttentionObservation["requests"][number][] = [];
  if (person)
    requests.push({
      reason:
        person.kind === "answer" ? "input" : person.kind === "sign-in" ? "signin" : "approval",
      id: pending?.id ?? `legacy:${person.kind}`,
      // Reopening is not a fresh ask. New cards retain original chronology;
      // legacy reopened cards with no provenance remain conservatively unknown.
      createdAt: pending?.id.startsWith(REOPENED_REQUEST_PREFIX)
        ? millis(pending.reopenedFromAskedAt)
        : pending && DateTime.isDateTime(pending.createdAt)
          ? DateTime.toEpochMillis(pending.createdAt)
          : null,
    });
  if (thread.hasActionableProposedPlan && !reportsToAgent)
    requests.push({ reason: "plan", id: `plan:${thread.updatedAt}`, createdAt: null });
  // Final reports can ask for a decision after the native request has closed.
  // Use the same quiet-thread blocker that rows display, so those rows, project
  // counts and descendant attention all agree. A resumed turn supersedes it.
  // A child's report that an agent reads is not a message to the person: the
  // parent decides, and relays a real decision in its own report. The child
  // never gets a user message, so its blocker would never clear.
  if (
    thread.reportedBlocker?.trim() &&
    !isSoleNoBlockerText(thread.reportedBlocker) &&
    !reportsToAgent &&
    reportWaitReason(thread.reportedBlocker) === null &&
    !threadRuntimeIsActive(thread.runtime) &&
    !person
  )
    requests.push({
      reason: "message",
      id: `blocker:${thread.reportedBlocker}`,
      createdAt: null,
    });
  const limitStop = usageLimitStop(thread, coordinatorThreadId);
  if (limitStop !== null && !person) requests.push(limitStop);
  // A held queue is not a request to the person (owner, December 1, 2026): an
  // agent or the person resumes it, and the row says "Queue held". Only an open
  // question, a permission or sign-in prompt, a plan, a report's own Blockers or
  // a usage-limit stop counts.
  return {
    environmentId: thread.environmentId,
    projectId: thread.projectId,
    threadId: thread.id,
    generation,
    revision: thread.updatedAt,
    title: thread.title,
    freshness,
    excluded: thread.archivedAt != null || thread.deletedAt != null,
    settled: thread.settledOverride === "settled",
    settledAt: millis(thread.settledAt),
    active: threadRuntimeIsActive(thread.runtime),
    requests,
  };
}
/**
 * Resolving a conversation settles the asks of the subagents folded into it:
 * only a request made after the root was resolved can reopen it.
 */
export function inheritRootSettlement(
  observation: AttentionObservation,
  root: EnvironmentThreadShell,
): AttentionObservation {
  if (root.id === observation.threadId || root.settledOverride !== "settled") return observation;
  const rootSettledAt = millis(root.settledAt);
  return {
    ...observation,
    settled: true,
    settledAt:
      observation.settled && observation.settledAt !== null && rootSettledAt !== null
        ? Math.max(observation.settledAt, rootSettledAt)
        : rootSettledAt,
  };
}
/** The attention label while a machine cannot be reached at all. */
export const MACHINES_UNREACHABLE_LABEL = "Some machines can't be reached";
/** The attention label while every machine is reachable and one is still reading its list. */
export const MACHINES_CATCHING_UP_LABEL = "Catching up with your machines";

export interface AttentionMember {
  readonly environmentId: string;
  readonly projectId: string;
  readonly coordinatorThreadId: string | null;
  readonly freshness: AttentionFreshness;
  readonly includeUserRoots?: boolean | undefined;
  readonly remoteWorkers?:
    | readonly {
        environmentId: string;
        remoteThreadId: string | null;
        state: string;
        /** What the follower last saw of the run; "waiting_on_you" while it asks the person. */
        lastStatus?: string | null | undefined;
        title?: string | undefined;
        /** False while the worker's machine does not answer: its status is its last word. */
        reachable?: boolean | undefined;
        machineLabel?: string | undefined;
      }[]
    | undefined;
  readonly remoteWorkersComplete?: boolean | undefined;
}
export interface AttentionRoot {
  readonly key: string;
  readonly thread: EnvironmentThreadShell;
  readonly coordinator: boolean;
  readonly freshness: AttentionFreshness;
  readonly actions: readonly ProjectAction[];
  /** The root's own run is at work. */
  readonly working: boolean;
  /** A subagent under the root is at work; the root itself may be idle. */
  readonly descendantWorking: boolean;
  readonly waits?: readonly string[];
  /** The machine this item belongs to; see attentionOwnerMachine. */
  readonly ownerMachineId?: string;
  /** False when another app raises this item: it is listed here, not counted. */
  readonly raised?: boolean;
}
/**
 * A worker this project started on another machine that waits on the person,
 * known only from its follower: its thread is not loaded here, so it is no
 * root. It is that worker's ask, counted once, under the project that started it.
 */
export interface RemoteAsk {
  readonly environmentId: string;
  readonly threadId: string;
  readonly title: string;
  readonly machineLabel: string | null;
  /** False when another app raises this item: it is listed here, not counted. */
  readonly raised?: boolean;
}
export interface ProjectAttention {
  readonly roots: readonly AttentionRoot[];
  /** Workers on other machines that wait on the person and are not among the roots. */
  readonly remoteAsks?: readonly RemoteAsk[];
  /** Machines whose followed workers could not be read, when that is all that is missing. */
  readonly unreadMachines?: readonly string[];
  /** Items this app raises. */
  readonly count: number;
  /** Items that need the person but are raised by the app on another machine. */
  readonly elsewhere?: number;
  readonly working: number;
  readonly complete: boolean;
  readonly staleCount: number;
  readonly label: string;
}
/** The strings one thread is looked up by. A shell object never changes, so they are made once. */
interface AttentionThreadKeys {
  readonly identity: string;
  readonly member: string;
  readonly environmentThread: string;
  readonly parent: string | null;
}
const memberKey = (environmentId: string, projectId: string) =>
  `${environmentId}\u0000${projectId}`;
const threadKeys = new WeakMap<EnvironmentThreadShell, AttentionThreadKeys>();
function keysOf(thread: EnvironmentThreadShell): AttentionThreadKeys {
  let keys = threadKeys.get(thread);
  if (keys === undefined) {
    const parentId = attentionLeadThreadId(thread);
    keys = {
      identity: attentionIdentity({
        environmentId: thread.environmentId,
        projectId: thread.projectId,
        threadId: thread.id,
      }),
      member: memberKey(thread.environmentId, thread.projectId),
      environmentThread: `${thread.environmentId}\u0000${thread.id}`,
      parent: parentId ? `${thread.environmentId}\u0000${parentId}` : null,
    };
    threadKeys.set(thread, keys);
  }
  return keys;
}
/**
 * A thread list by identity and by machine. Every project on screen aggregates
 * the same list, and an update replaces the list instead of changing it, so
 * the index is built once per list, not once per project.
 * Keep a tiny bounded MRU cache (not an unbounded WeakMap) so old thread arrays
 * retained briefly by hidden React Activity trees do not pin multiple full Maps.
 */
interface AttentionThreadIndex {
  readonly activeThreads: readonly EnvironmentThreadShell[];
  /** Unique thread for `(environmentId, threadId)`, or `null` when ambiguous (>1). */
  readonly uniqueByEnvironmentThread: ReadonlyMap<string, EnvironmentThreadShell | null>;
}
const MAX_CACHED_THREAD_INDEXES = 1;
const cachedThreadIndexes: Array<{
  readonly threads: readonly EnvironmentThreadShell[];
  readonly index: AttentionThreadIndex;
}> = [];
function indexThreads(threads: readonly EnvironmentThreadShell[]): AttentionThreadIndex {
  for (let i = 0; i < cachedThreadIndexes.length; i += 1) {
    const entry = cachedThreadIndexes[i]!;
    if (entry.threads === threads) {
      if (i > 0) {
        cachedThreadIndexes.splice(i, 1);
        cachedThreadIndexes.unshift(entry);
      }
      return entry.index;
    }
  }
  const byKey = new Map<string, EnvironmentThreadShell>();
  for (const t of threads) {
    byKey.set(keysOf(t).identity, t);
  }
  const activeThreads: EnvironmentThreadShell[] = [];
  const uniqueByEnvironmentThread = new Map<string, EnvironmentThreadShell | null>();
  for (const thread of byKey.values()) {
    if (thread.archivedAt == null && thread.deletedAt == null) {
      activeThreads.push(thread);
    }
    const key = keysOf(thread).environmentThread;
    if (uniqueByEnvironmentThread.has(key)) {
      uniqueByEnvironmentThread.set(key, null);
    } else {
      uniqueByEnvironmentThread.set(key, thread);
    }
  }
  const index: AttentionThreadIndex = { activeThreads, uniqueByEnvironmentThread };
  cachedThreadIndexes.unshift({ threads, index });
  if (cachedThreadIndexes.length > MAX_CACHED_THREAD_INDEXES) {
    cachedThreadIndexes.length = MAX_CACHED_THREAD_INDEXES;
  }
  return index;
}
/** The follower's word for a run blocked on the person on its own machine. */
const REMOTE_WAITING_ON_YOU = "waiting_on_you";
/** Roots are the explicit visible conversations, never inferred from a title or Git remote. */
export function aggregateProjectAttention(input: {
  readonly members: readonly AttentionMember[];
  readonly roots: readonly EnvironmentThreadShell[];
  readonly threads: readonly EnvironmentThreadShell[];
  /**
   * Whether this app raises an item owned by `ownerMachineId`. Without it
   * every item counts, as before.
   */
  readonly raises?:
    | ((
        // A worker known only from its follower has no thread here, only its machine.
        thread: EnvironmentThreadShell | { readonly environmentId: string },
        ownerMachineId: string,
      ) => boolean)
    | undefined;
  /**
   * The time to judge a descendant's heartbeat by: a subagent whose run went
   * quiet (`threadRunHealth` says stalled) then does not count as descendant work.
   * Without it every running descendant counts, as before.
   */
  readonly nowMs?: number | undefined;
}): ProjectAttention {
  const members = new Map(input.members.map((m) => [memberKey(m.environmentId, m.projectId), m]));
  const keyOf = (t: EnvironmentThreadShell) => keysOf(t).identity;
  const { activeThreads, uniqueByEnvironmentThread } = indexThreads(input.threads);
  const roots = new Map<
    string,
    {
      key: string;
      thread: EnvironmentThreadShell;
      coordinator: boolean;
      freshness: AttentionFreshness;
      actions: ProjectAction[];
      working: boolean;
      descendantWorking: boolean;
      waits: string[];
    }
  >();
  for (const thread of input.roots) {
    const member = members.get(keysOf(thread).member);
    if (!member || thread.archivedAt != null || thread.deletedAt != null) continue;
    const key = keyOf(thread);
    roots.set(key, {
      key,
      thread,
      coordinator: member.coordinatorThreadId === thread.id,
      freshness: member.freshness,
      actions: [],
      working: false,
      descendantWorking: false,
      waits: [],
    });
  }
  let complete = input.members.length > 0 && input.members.every((m) => m.freshness === "live");
  // Whether anything but a named machine's unread workers is missing.
  let otherGap = !complete;
  const staleRoots = new Set<string>();
  const representedThreads = new Set<string>();
  for (const thread of activeThreads) {
    const initialMember = members.get(keysOf(thread).member);
    let current = thread;
    let visited: Set<string> | undefined;
    let root = roots.get(keyOf(current));
    while (
      !root &&
      (current.lineage?.relationshipToParent === "subagent" ||
        current.lineage?.parentThreadId ||
        current.forkedFrom?.type === "run")
    ) {
      const key = keyOf(current);
      visited ??= new Set<string>();
      if (visited.has(key)) {
        if (initialMember) {
          complete = false;
          otherGap = true;
        }
        break;
      }
      visited.add(key);
      const parentKey = keysOf(current).parent;
      const parent = parentKey
        ? (uniqueByEnvironmentThread.get(parentKey) ?? undefined)
        : undefined;
      if (!parent) {
        if (initialMember) {
          complete = false;
          otherGap = true;
        }
        break;
      }
      if (parent.archivedAt != null || parent.deletedAt != null) break;
      current = parent;
      root = roots.get(keyOf(current));
    }
    if (!root || (!roots.has(keyOf(thread)) && thread.lineage?.relationshipToParent !== "subagent"))
      continue;
    representedThreads.add(keysOf(thread).environmentThread);
    const member = members.get(keysOf(root.thread).member)!;
    const leadKey = keysOf(thread).parent;
    const lead = leadKey ? (uniqueByEnvironmentThread.get(leadKey) ?? undefined) : undefined;
    const question = subagentQuestionWait(thread, lead, member.coordinatorThreadId);
    const observation = inheritRootSettlement(
      observeProjectThread(thread, member.freshness, question !== null, member.coordinatorThreadId),
      root.thread,
    );
    const actions = classifyProjectActions(observation);
    if (member.freshness === "live") {
      root.actions.push(...actions);
      // A root whose own run failed reads as failed, even with a subagent still waiting.
      const wait =
        observation.settled || root.thread.runtime?.status === "failed"
          ? null
          : question === "lead"
            ? SUBAGENT_QUESTION_WAIT
            : threadDependencyWait(thread);
      if (wait && !root.waits.includes(wait)) root.waits.push(wait);
      const executionActive =
        thread.lineage?.relationshipToParent !== "subagent" ||
        (subagentExecutionStatus({ thread }) === "running" &&
          (input.nowMs === undefined || threadRunHealth(thread, input.nowMs)?.state !== "stalled"));
      const live =
        root.thread.settledOverride !== "settled" &&
        observation.active &&
        thread.runtime?.status !== "waiting" &&
        executionActive;
      // The root's own run and its descendants' are kept apart: a parent that
      // only waits on children is not itself working.
      if (keyOf(thread) === root.key) root.working ||= live;
      else root.descendantWorking ||= live;
    } else if (actions.length) staleRoots.add(root.key);
  }
  const remoteAsks: RemoteAsk[] = [];
  const askedRemotely = new Set<string>();
  const unreadMachines = new Set<string>();
  for (const member of input.members) {
    if (member.remoteWorkersComplete === false) {
      complete = false;
      otherGap = true;
    }
    for (const follower of member.remoteWorkers ?? []) {
      // A finished run whose wake is pending has nothing more to ask; its card says Done.
      if (["disposed", "idle", "wake_pending"].includes(follower.state)) continue;
      if (follower.state === "paused_auth") {
        complete = false;
        otherGap = true;
        continue;
      }
      const followed = follower.remoteThreadId
        ? `${follower.environmentId}\u0000${follower.remoteThreadId}`
        : null;
      if (followed !== null && representedThreads.has(followed)) continue;
      // Counted only when it is certain and nothing else can count it: a run still
      // followed, on a live member, whose machine answers, and whose thread is not
      // loaded here at all. A stopped row keeps its last status, a stale member's rows
      // are old news, an unreachable machine's status is its last word, and a thread
      // loaded here under another project is that project's row to count.
      const waits =
        followed !== null &&
        follower.state === "following" &&
        member.freshness === "live" &&
        follower.reachable !== false &&
        follower.lastStatus === REMOTE_WAITING_ON_YOU &&
        !uniqueByEnvironmentThread.has(followed);
      if (waits && !askedRemotely.has(followed)) {
        askedRemotely.add(followed);
        const raised = input.raises?.(
          { environmentId: follower.environmentId },
          member.environmentId,
        );
        remoteAsks.push({
          environmentId: follower.environmentId,
          threadId: follower.remoteThreadId!,
          title: follower.title?.trim() ?? "",
          machineLabel: follower.machineLabel ?? null,
          ...(raised === undefined ? {} : { raised }),
        });
      }
      if (waits) continue;
      complete = false;
      if (follower.machineLabel && member.freshness === "live")
        unreadMachines.add(follower.machineLabel);
      else otherGap = true;
    }
  }
  const launchers = input.raises ? remoteWorkerLaunchers(input.members) : null;
  const result = [...roots.values()].map((root): AttentionRoot => {
    if (!input.raises || launchers === null) return root;
    const ownerMachineId = attentionOwnerMachine(root.thread, launchers);
    return { ...root, ownerMachineId, raised: input.raises(root.thread, ownerMachineId) };
  });
  const everyMemberLive = input.members.every((m) => m.freshness === "live");
  // A machine that is connected and still reading its list is catching up; only
  // one the app cannot reach, or may not read, is named as such.
  const someMemberDown = input.members.some(
    (m) => m.freshness === "offline" || m.freshness === "unauthorized",
  );
  const needing = result.filter((root) => root.actions.length > 0);
  const raisedRemoteAsks = remoteAsks.filter((ask) => ask.raised !== false).length;
  const count = needing.filter((root) => root.raised !== false).length + raisedRemoteAsks;
  // Named only when those machines' workers are all that is missing: "partial" otherwise.
  const unread = otherGap ? [] : [...unreadMachines];
  return {
    roots: result,
    ...(remoteAsks.length > 0 ? { remoteAsks } : {}),
    ...(unread.length > 0 ? { unreadMachines: unread } : {}),
    count,
    elsewhere: needing.length + remoteAsks.length - count,
    complete,
    staleCount: staleRoots.size,
    working: result.filter((root) => !root.coordinator && root.working && root.actions.length === 0)
      .length,
    label: complete
      ? needsYouLabel(count)
      : count > 0
        ? `${needsYouLabel(count)} · ${unread.length > 0 ? `${unread.join(", ")} not fully read` : "partial"}`
        : everyMemberLive && input.members.length > 0
          ? "Some threads could not be read"
          : someMemberDown || input.members.length === 0
            ? MACHINES_UNREACHABLE_LABEL
            : MACHINES_CATCHING_UP_LABEL,
  };
}
