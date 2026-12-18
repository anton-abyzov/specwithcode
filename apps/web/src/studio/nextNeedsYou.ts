import { classifyProjectActions } from "@specweave-studio/shared/projectAttention";
import {
  attentionLeadThreadId,
  attentionOwnerMachine,
  inheritRootSettlement,
  observeProjectThread,
  subagentQuestionWait,
} from "@specweave-studio/client-runtime/state/projectAttention";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@specweave-studio/client-runtime/state/shell";

import { findProjectGroup } from "./findProjectGroup";
import {
  resolveProjectPageCheckout,
  type CoordinatorMachineMember,
} from "./projectCoordinatorMachine";
import { compareByActivity } from "./shellModel";
import { isNestedSubagentThread, subagentHostThread } from "./threadSubagents";

interface ProjectGroupLike {
  readonly projectKey: string;
  readonly memberProjects: ReadonlyArray<EnvironmentProject>;
}

/** A thread under Needs you, given in the sidebar's own order. */
export interface NeedsYouCandidate {
  readonly key: string;
  /** When its oldest open request was asked (epoch ms); null when the request has no time. */
  readonly since: number | null;
  /** False when another machine's app raises this item, so this window does not count it. */
  readonly raised?: boolean;
}

/**
 * What the project attention pipeline knows about a thread beyond the thread
 * itself. Without it the thread is read on its own, as a live root.
 */
export interface NeedsYouContext {
  /** The thread's machine cannot be reached: its state is stale, so it is Offline, never Needs you. */
  readonly hostOffline?: boolean;
  /** The thread a subagent reports to; undefined when there is none or it is not loaded. */
  readonly lead?: EnvironmentThreadShell | undefined;
  /** The conversation a subagent is folded into; undefined for a root. */
  readonly root?: EnvironmentThreadShell | undefined;
  /** The project's current coordinator id: its workers' questions go to the person. */
  readonly coordinatorThreadId?: string | null;
  /** A subagent whose lead chain is archived, deleted or missing has no row to raise. */
  readonly orphaned?: boolean;
}

const NOT_WAITING = { waiting: false, since: null } as const;

/**
 * Whether a thread sits under Needs you, by the rules the sidebar's project
 * count uses (aggregateProjectAttention): an offline machine's thread is
 * Offline, a subagent's question its lead handles is the lead's, and resolving
 * a conversation settles its subagents' older asks. `since` is when the oldest
 * open request was asked; a plan or a report's Blockers has no ask time, so
 * `since` is null for it.
 */
export function needsYouWaitingSince(
  thread: EnvironmentThreadShell,
  context: NeedsYouContext = {},
): { readonly waiting: boolean; readonly since: number | null } {
  if (thread.archivedAt != null || thread.deletedAt != null) return NOT_WAITING;
  if (context.hostOffline || context.orphaned) return NOT_WAITING;
  const coordinatorThreadId = context.coordinatorThreadId ?? null;
  const question = subagentQuestionWait(thread, context.lead, coordinatorThreadId);
  const own = observeProjectThread(thread, "live", question !== null, coordinatorThreadId);
  const observation = context.root ? inheritRootSettlement(own, context.root) : own;
  const actions = classifyProjectActions(observation);
  if (actions.length === 0) return NOT_WAITING;
  const actionIds = new Set(actions.map((action) => action.requestId));
  let since: number | null = null;
  for (const request of observation.requests) {
    if (!actionIds.has(request.id) || request.createdAt === null) continue;
    if (since === null || request.createdAt < since) since = request.createdAt;
  }
  return { waiting: true, since };
}

/**
 * The lead and root of a thread as aggregateProjectAttention walks them. A
 * thread that is not a nested subagent is a root itself: a conversation, or a
 * coordinator's own worker (projectAttentionRoots). A nested subagent folds
 * into its nearest ancestor that is a root, on the same machine. One whose
 * chain breaks first (a parent that is archived, deleted, missing, ambiguous
 * or a cycle) is orphaned: the project list has no row for it.
 */
export function threadLineageContext(
  thread: EnvironmentThreadShell,
  byEnvironmentThread: ReadonlyMap<string, readonly EnvironmentThreadShell[]>,
  coordinatorThreadId: string | null = null,
): Pick<NeedsYouContext, "lead" | "root" | "orphaned"> {
  const coordinators = new Set(coordinatorThreadId ? [coordinatorThreadId] : []);
  const parentOf = (child: EnvironmentThreadShell) => {
    const parentId = attentionLeadThreadId(child);
    if (parentId === null) return undefined;
    const candidates = byEnvironmentThread.get(`${child.environmentId}:${parentId}`) ?? [];
    return candidates.length === 1 ? candidates[0] : undefined;
  };
  const lead = parentOf(thread);
  if (!isNestedSubagentThread(thread, coordinators)) return { lead };
  const seen = new Set<string>([thread.id]);
  let current: EnvironmentThreadShell | undefined = lead;
  while (current !== undefined) {
    if (current.archivedAt != null || current.deletedAt != null || seen.has(current.id)) break;
    if (!isNestedSubagentThread(current, coordinators)) return { lead, root: current };
    seen.add(current.id);
    current = parentOf(current);
  }
  return { lead, orphaned: true };
}

/**
 * The key (`environmentId:threadId`) of the thread the window shows now. A
 * thread page names it in its route; a project page names its right panel's
 * thread by `?thread=` (and its machine by `?threadEnvironment=` when the
 * project spans machines), and with no thread it shows the coordinator of the
 * checkout it displays.
 */
export function currentNeedsYouKey(input: {
  readonly routeThread: { readonly environmentId: string; readonly threadId: string } | null;
  readonly paneThreadId: string | null;
  readonly paneThreadEnvironment: string | null;
  /** The checkout the project page displays, with its coordinator; null off a project page. */
  readonly displayedCheckout: {
    readonly environmentId: string;
    readonly coordinatorThreadId: string;
  } | null;
  /** Waiting keys, for a pane thread whose machine the link does not name. */
  readonly waitingKeys: ReadonlyArray<string>;
}): string | null {
  if (input.routeThread) return `${input.routeThread.environmentId}:${input.routeThread.threadId}`;
  if (input.paneThreadId) {
    if (input.paneThreadEnvironment) return `${input.paneThreadEnvironment}:${input.paneThreadId}`;
    const shown = input.displayedCheckout
      ? `${input.displayedCheckout.environmentId}:${input.paneThreadId}`
      : null;
    if (shown !== null && input.waitingKeys.includes(shown)) return shown;
    return input.waitingKeys.find((key) => key.endsWith(`:${input.paneThreadId}`)) ?? shown;
  }
  if (input.displayedCheckout)
    return `${input.displayedCheckout.environmentId}:${input.displayedCheckout.coordinatorThreadId}`;
  return null;
}

export interface WaitingThread extends NeedsYouCandidate {
  /** The thread the shortcut opens. */
  readonly thread: EnvironmentThreadShell;
  /** The thread the item is listed as: the host a nested subagent is shown inside, else `thread`. */
  readonly host: EnvironmentThreadShell;
  /** Every thread key this item stands for: the host and the nested subagents folded into it. */
  readonly aliases: readonly string[];
  /** The key of `thread`, when it differs from the item's own (a folded subagent's ask). */
  readonly opensKey?: string;
}

const threadKey = (thread: { readonly environmentId: string; readonly id: string }) =>
  `${thread.environmentId}:${thread.id}`;

/**
 * Every thread under Needs you, in the sidebar's default order (last activity,
 * which breaks ties and orders untimed items). Threads of hidden projects
 * (archived or automated: no waiting count anywhere) and of machines this
 * window cannot reach are left out; subagents are read as the project count
 * reads them.
 */
export function needsYouThreads(input: {
  readonly threads: readonly EnvironmentThreadShell[];
  /** `environmentId:projectId` of every checkout of an archived or automated project. */
  readonly hiddenMemberKeys: ReadonlySet<string>;
  readonly unreachable: ReadonlySet<string>;
  /** The current coordinator id per `environmentId:projectId`. */
  readonly coordinators: ReadonlyMap<string, string>;
}): WaitingThread[] {
  const byEnvironmentThread = new Map<string, EnvironmentThreadShell[]>();
  for (const thread of input.threads) {
    const same = byEnvironmentThread.get(threadKey(thread));
    if (same) same.push(thread);
    else byEnvironmentThread.set(threadKey(thread), [thread]);
  }
  const groups = new Map<
    string,
    {
      since: number | null;
      host: EnvironmentThreadShell;
      open: EnvironmentThreadShell;
      aliases: string[];
    }
  >();
  const ordered = input.threads
    .filter((thread) => !input.hiddenMemberKeys.has(`${thread.environmentId}:${thread.projectId}`))
    .toSorted(compareByActivity);
  for (const thread of ordered) {
    const coordinatorThreadId =
      input.coordinators.get(`${thread.environmentId}:${thread.projectId}`) ?? null;
    const { waiting, since } = needsYouWaitingSince(thread, {
      ...threadLineageContext(thread, byEnvironmentThread, coordinatorThreadId),
      hostOffline: input.unreachable.has(thread.environmentId),
      coordinatorThreadId,
    });
    if (!waiting) continue;
    // A project pane shows a nested subagent inside the thread that started it and
    // rewrites the link to that thread, so the item is listed under its host: the
    // next press then moves on from the host instead of opening the subagent again.
    const coordinators = new Set(coordinatorThreadId ? [coordinatorThreadId] : []);
    const host = isNestedSubagentThread(thread, coordinators)
      ? (subagentHostThread(
          thread,
          (id) => {
            const same = byEnvironmentThread.get(`${thread.environmentId}:${id}`) ?? [];
            return same.length === 1 ? same[0] : undefined;
          },
          coordinators,
        ) ?? thread)
      : thread;
    const key = threadKey(host);
    const group = groups.get(key);
    if (!group) {
      groups.set(key, { since, host, open: thread, aliases: [key, threadKey(thread)] });
      continue;
    }
    if (!group.aliases.includes(threadKey(thread))) group.aliases.push(threadKey(thread));
    // The host's own ask opens the host; otherwise the oldest folded ask opens, so its card
    // is the one on screen.
    const earlier = since !== null && (group.since === null || since < group.since);
    if (thread === host || (group.open !== host && earlier)) group.open = thread;
    if (since !== null && (group.since === null || since < group.since)) group.since = since;
  }
  return [...groups].map(([key, group]) => ({
    key,
    since: group.since,
    thread: group.open,
    host: group.host,
    aliases: [...new Set(group.aliases)],
    ...(group.open === group.host ? {} : { opensKey: threadKey(group.open) }),
  }));
}

/**
 * Marks which waiting threads this window raises, as the Needs you count does:
 * the owner is the coordinator machine that launched a remote worker (from
 * `launchers`), else the thread's handoff owner, else its own machine.
 */
export function markRaised(
  waiting: ReadonlyArray<WaitingThread>,
  raises: (thread: EnvironmentThreadShell, ownerMachineId: string) => boolean,
  launchers: ReadonlyMap<string, string>,
): WaitingThread[] {
  return waiting.map((entry) => ({
    ...entry,
    // A folded subagent belongs to whoever owns its host (a remote worker's launcher).
    raised: raises(entry.host, attentionOwnerMachine(entry.host, launchers)),
  }));
}

/**
 * The order `thread.nextNeedsYou` walks: items with an ask time first, longest
 * waiting first; then items without one, in sidebar order. Ties keep sidebar
 * order. Items another machine's app raises are left out, as in the Needs you
 * count.
 */
export function orderNeedsYou<C extends NeedsYouCandidate>(
  candidates: ReadonlyArray<C>,
): ReadonlyArray<C> {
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
 * The item `thread.nextNeedsYou` opens. From a thread outside the order it
 * opens the first; from one inside it, the next, wrapping to the first, so
 * pressing again walks every waiting thread once. Null when nothing else needs
 * the person.
 *
 * An item folded under its host is the current one on its host and on its
 * subagent. On the host, its ask is not on screen until the subagent is opened:
 * unless the last press opened this very item (the pane then moved the link to
 * the host), the press opens it instead of moving on.
 */
export function nextNeedsYouKey(
  candidates: ReadonlyArray<
    NeedsYouCandidate & { readonly aliases?: readonly string[]; readonly opensKey?: string }
  >,
  currentKey: string | null,
  lastOpenedKey: string | null = null,
): string | null {
  const ordered = orderNeedsYou(candidates);
  const index =
    currentKey === null
      ? -1
      : ordered.findIndex(
          (entry) => entry.key === currentKey || (entry.aliases?.includes(currentKey) ?? false),
        );
  if (index === -1) return ordered[0]?.key ?? null;
  const current = ordered[index]!;
  if (
    current.opensKey !== undefined &&
    currentKey !== current.opensKey &&
    lastOpenedKey !== current.key
  )
    return current.key;
  if (ordered.length === 1) return null;
  return ordered[(index + 1) % ordered.length]!.key;
}

/**
 * The coordinator a project page shows, as `ProjectWorkspace` renders it
 * (findProjectGroup, then resolveProjectPageCheckout); null off a project
 * page, for a key no group answers, and for a page that shows an error (a
 * linked machine this device never loaded, a saved machine that is gone).
 */
export function displayedProjectCoordinator<G extends ProjectGroupLike>(input: {
  readonly groups: ReadonlyArray<G>;
  readonly projectKey: string | null;
  readonly checkoutKey: string | null;
  readonly savedMachines: Readonly<Record<string, string>> | undefined;
  readonly projects: ReadonlyArray<{ readonly environmentId: string; readonly id: string }>;
  readonly environments: Parameters<typeof resolveProjectPageCheckout>[0]["environments"];
  readonly unreachable: ReadonlySet<string>;
  readonly checkoutProjectsLive: boolean;
  readonly savedProjectsLive: boolean;
  readonly primaryEnvironmentId: string | null;
  readonly ownSeat: (members: G["memberProjects"]) => CoordinatorMachineMember | null | undefined;
}): { readonly environmentId: string; readonly coordinatorThreadId: string } | null {
  if (input.projectKey === null) return null;
  const group = findProjectGroup(input.groups, input.projectKey);
  if (!group) return null;
  const members = group.memberProjects;
  const { view, unknownRef } = resolveProjectPageCheckout({
    projectKey: group.projectKey,
    members,
    checkoutKey: input.checkoutKey,
    savedChoice: input.savedMachines?.[group.projectKey],
    projects: input.projects,
    environments: input.environments,
    unreachable: input.unreachable,
    checkoutProjectsLive: input.checkoutProjectsLive,
    savedProjectsLive: input.savedProjectsLive,
    primaryEnvironmentId: input.primaryEnvironmentId,
    ownSeat: input.ownSeat(members),
  });
  if (unknownRef || !view.member) return null;
  return {
    environmentId: view.member.environmentId,
    coordinatorThreadId:
      view.member.workspaceSettings?.coordinatorThreadId ?? `project-coordinator:${view.member.id}`,
  };
}
