import { isNoBlockerText } from "@specweave-studio/shared/reportDocument";
import {
  reportsToParentAgent,
  threadDependencyWait,
  type AttentionRoot,
} from "@specweave-studio/client-runtime/state/projectAttention";
import type { ThreadDelegationState } from "@specweave-studio/client-runtime/state/thread-delegation";
import {
  CANONICAL_THREAD_GROUPS,
  classifyCanonicalThreadStatus,
  type ThreadDependencySummary,
} from "@specweave-studio/client-runtime/state/thread-status-engine";
import {
  isMachineReachDown,
  type EnvironmentConnectionPresentation,
  type MachineReachState,
} from "@specweave-studio/client-runtime/connection";
import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";
import { threadRuntimeIsActive } from "@specweave-studio/client-runtime/state/shell";
import type { ProjectId, ThreadId } from "@specweave-studio/contracts";
import { identityMismatchShown, machineReachWords, reachFromPhase } from "../lib/machineStatus";
import { isAgentOwnedProjectThread } from "./projectPaneThreads";
import { isProjectCoordinatorThread } from "./projectCoordinatorThreads";
import { isNestedSubagentThread } from "./threadSubagents";
import { linkPlainThreadMentions } from "./plainThreadMentions";
import {
  formatStudioThreadHref,
  formatStudioThreadLink,
  parseStudioThreadHref,
  resolveStudioThreadLink,
  studioThreadLinkLabel,
} from "./studioThreadLinks";

export const PROJECT_THREAD_GROUPS = CANONICAL_THREAD_GROUPS;
export type ProjectThreadGroup = (typeof PROJECT_THREAD_GROUPS)[number];

/** Attention and lifecycle remain independent in storage; grouping is only a view. */
/**
 * What a quiet thread's last report says stops the work, while the thread is
 * neither running nor resolved: the question it is blocked on. A provider-native
 * subagent's report goes to its parent agent, so it never blocks on the person.
 */
export function threadBlocker(thread: EnvironmentThreadShell): string | null {
  if (
    !thread.reportedBlocker ||
    isNoBlockerText(thread.reportedBlocker) ||
    thread.archivedAt !== null
  )
    return null;
  if (reportsToParentAgent(thread) || threadDependencyWait(thread)) return null;
  if (thread.settledOverride === "settled" || threadRuntimeIsActive(thread.runtime)) return null;
  return thread.reportedBlocker;
}

/**
 * "3 queued messages held" while a quiet thread's queue is held (after Stop, a
 * restart or a provider failure): those messages start only when someone
 * resumes the queue, so the thread waits on the user. Null otherwise.
 */
export function threadHeldQueue(thread: EnvironmentThreadShell): string | null {
  const count = thread.heldQueuedCount ?? 0;
  if (count <= 0 || thread.archivedAt !== null || threadRuntimeIsActive(thread.runtime))
    return null;
  return `${count} queued message${count === 1 ? "" : "s"} held`;
}

/** What a row or card says the thread needs from the reader: a held queue first, then a blocker. */
export function threadAttentionNote(thread: EnvironmentThreadShell): string | null {
  const held = threadHeldQueue(thread);
  if (held !== null) return `${held}. Open the thread to resume or discard them.`;
  return threadBlocker(thread);
}

/**
 * A thread whose host cannot be reached keeps the state it had when the host
 * dropped, which is stale: it is neither waiting on the person (nothing can be
 * answered there) nor known to be working, so it is listed as offline. A thread
 * waiting on subagents, CI or a merge is still moving and asks nothing of the
 * reader: it is working, and its row names what it waits for.
 */
export function projectThreadGroup(
  thread: EnvironmentThreadShell,
  hostOffline = false,
  context: {
    readonly lead?: EnvironmentThreadShell | undefined;
    readonly coordinatorThreadId?: string | null;
    readonly attentionRoot?: AttentionRoot | undefined;
    readonly delegation?: ThreadDelegationState | undefined;
    readonly runningSubagents?: number | undefined;
    readonly dependencies?: ThreadDependencySummary | undefined;
    readonly nowMs?: number | undefined;
  } = {},
): ProjectThreadGroup {
  return classifyCanonicalThreadStatus({
    thread,
    hostOffline,
    lead: context.lead,
    coordinatorThreadId: context.coordinatorThreadId,
    attentionRoot: context.attentionRoot,
    delegation: context.delegation,
    runningSubagents: context.runningSubagents,
    dependencies: context.dependencies,
    nowMs: context.nowMs,
  }).group;
}

/**
 * When a thread last took on work: created, asked something, or started a turn.
 * A running turn bumps updatedAt with every streamed item, so sorting by it
 * reshuffles a list of busy threads several times a second.
 */
export function threadActivityAt(
  thread: Pick<EnvironmentThreadShell, "createdAt" | "latestRun" | "latestUserMessageAt">,
): string {
  let latest = thread.createdAt;
  for (const at of [thread.latestRun?.requestedAt ?? null, thread.latestUserMessageAt])
    if (at !== null && Date.parse(at) > Date.parse(latest)) latest = at;
  return latest;
}

// The shell is an immutable snapshot. A new turn replaces it, and discarding a
// shell releases its sort key. Sharing the key across views keeps timestamp
// parsing out of the sort's inner loop.
const activityTimes = new WeakMap<EnvironmentThreadShell, number>();
export function threadActivityMs(thread: EnvironmentThreadShell): number {
  const cached = activityTimes.get(thread);
  if (cached !== undefined) return cached;
  const time = Date.parse(threadActivityAt(thread));
  activityTimes.set(thread, time);
  return time;
}

export function projectThreads(
  threads: readonly EnvironmentThreadShell[],
  environmentId: string,
  projectId: ProjectId,
  coordinatorId: ThreadId | null,
) {
  const byId = new Map(
    threads.filter((t) => t.environmentId === environmentId).map((t) => [t.id as string, t]),
  );
  const coordinators = new Set<string>(coordinatorId === null ? [] : [coordinatorId]);
  return threads
    .filter(
      (t) =>
        t.environmentId === environmentId &&
        t.projectId === projectId &&
        t.deletedAt === null &&
        isAgentOwnedProjectThread(t, coordinatorId, (id) => byId.get(id)) &&
        // A worker's subagents show inside the worker, not as threads of their own.
        !isNestedSubagentThread(t, coordinators) &&
        // The coordinator is the main conversation, and a previous one is history:
        // neither is one of the project's threads.
        !isProjectCoordinatorThread(t.id, { projectId, coordinatorThreadId: coordinatorId }),
    )
    .sort(
      (a, b) =>
        PROJECT_THREAD_GROUPS.indexOf(
          projectThreadGroup(a, false, { coordinatorThreadId: coordinatorId }),
        ) -
          PROJECT_THREAD_GROUPS.indexOf(
            projectThreadGroup(b, false, { coordinatorThreadId: coordinatorId }),
          ) ||
        threadActivityMs(b) - threadActivityMs(a) ||
        a.id.localeCompare(b.id),
    );
}

/**
 * Only explicit links to this project's actual threads become navigation controls.
 * Native IDs may contain colons or percent-encoded characters (a delegated task's
 * ID carries `command%3A…`), so the link may name the ID encoded once, as the
 * server builds it, or pasted raw; membership in this project's supplied thread
 * set is the navigation authority.
 */
export function projectThreadReference(
  href: string,
  threads: readonly Pick<EnvironmentThreadShell, "id">[],
): ThreadId | null {
  const candidates = parseStudioThreadHref(href);
  if (candidates === null) return null;
  for (const candidate of candidates) {
    const match = threads.find((t) => t.id === candidate);
    if (match) return match.id;
  }
  return null;
}

/**
 * One Markdown link to a thread, or an internal delegated-task ID in prose. Both
 * alternatives sit in one pattern so an ID inside a link's href is never
 * rewritten a second time.
 */
const PROJECT_THREAD_TOKEN =
  /\[([^\]\n]+)\]\((studio:\/\/thread\/[^)\n]+)\)|`?\b(?:node|thread):delegated-task:([A-Za-z0-9%_~-]+(?:\.[A-Za-z0-9%_~-]+)*)`?/g;

/**
 * Coordinator text as the project page renders it. A link to one of this
 * project's threads is rewritten to the canonical `studio://thread/<encoded id>`
 * whichever form the agent wrote (encoded ID, raw ID, or the thread's title);
 * any other thread link is kept as written, so it still renders as a chip that
 * opens the thread elsewhere or says why it cannot. A delegated task's internal
 * node or thread ID becomes a link to the worker it names, and a thread named
 * by its plain title becomes a link too (see linkPlainThreadMentions).
 */
export function prepareProjectMarkdown(
  text: string,
  threads: readonly Pick<EnvironmentThreadShell, "id" | "title">[],
  /** Every thread a link could name, live or deleted (see resolveStudioThreadLink). */
  known: readonly Pick<EnvironmentThreadShell, "id" | "title" | "deletedAt">[] = [],
): string {
  const linked = text.replace(
    PROJECT_THREAD_TOKEN,
    (original, label: string | undefined, href: string | undefined, commandId?: string) => {
      if (label !== undefined && href !== undefined) {
        const candidates = parseStudioThreadHref(href);
        if (candidates === null) return original;
        const resolved = resolveStudioThreadLink(threads, candidates, label, null, known);
        if (resolved.kind === "thread") return `[${label}](${formatStudioThreadHref(resolved.id)})`;
        // A title written as the target is not a valid Markdown link until encoded.
        return /\s/.test(href) ? `[${label}](${formatStudioThreadHref(candidates[0]!)})` : original;
      }
      const worker = threads.find((t) => t.id === `thread:delegated-task:${commandId}`);
      if (!worker) return original;
      return formatStudioThreadLink(worker.id, studioThreadLinkLabel(worker.title, "worker"));
    },
  );
  return linkPlainThreadMentions(linked, threads);
}

type HostPhase = EnvironmentConnectionPresentation["phase"] | undefined;

type HostConnection = {
  readonly phase: string;
  readonly blockedReason?: string;
  /** Refused because this window has no Persi sign-in (1417). */
  readonly connectSignInRequired?: boolean;
};

/** Another machine this window reaches only after a Connect sign-in. */
function needsConnectSignIn(
  connection: HostConnection | null | undefined,
  context: HostAdmissionContext,
): boolean {
  return !context.isThisDevice && connection?.connectSignInRequired === true;
}

/**
 * Where the host runs, and whether it has been slow for longer than a blip.
 * isThisDevice: the host is this machine (see isThisMachineTarget), whose UI
 * is served by that same server. graceElapsed: the connection has been down
 * past ENVIRONMENT_RECONNECT_WARNING_GRACE_MS; before that this device shows
 * only neutral text. Remote hosts ignore it and keep today's text. Omitted, it
 * reads as a remote host.
 */
export type HostAdmissionContext = {
  readonly isThisDevice: boolean;
  readonly graceElapsed: boolean;
  /** The viewed machine's name, for the text that refuses a send to it. */
  readonly machineLabel?: string;
  /** The host has not confirmed this connection's grant yet. */
  readonly accessPending?: boolean;
  /** What the machine reads as now (`machineReach`); judged by phase when omitted. */
  readonly reach?: MachineReachState;
  /** The fleet says the machine's address now answers as a different Persi. */
  readonly identityMismatch?: boolean;
  /** This window already knows a send will be refused once the machine is back. */
  readonly sendKnownRefused?: boolean;
};

const REMOTE_PAST_GRACE: HostAdmissionContext = { isThisDevice: false, graceElapsed: true };

// Sends are refused while it catches up (nothing queues them), so the text
// says when sending works again and that the draft is kept.
export const THIS_DEVICE_BUSY_ADMISSION =
  "Persi on this machine is busy. You can send once it catches up; your draft is kept.";

/** A short status for a host that is not connected, naming why where it is known. */
export function hostDisconnectedLabel(
  connection: HostConnection | null | undefined,
  context: HostAdmissionContext = REMOTE_PAST_GRACE,
): string {
  if (needsConnectSignIn(connection, context)) return "Needs sign-in";
  if (connection?.blockedReason === "authentication") return "Signed out";
  if (context.isThisDevice) {
    // This machine is never offline: its server is busy and catches up.
    if (connection?.phase === "error") return "Connection failed";
    if (connection?.phase === "unsupported") return "Disconnected";
    return "Catching up";
  }
  return machineReachWords(
    context.reach ?? reachFromPhase(connection?.phase as HostPhase),
    connection?.phase as HostPhase,
    context.identityMismatch,
  ).short.replace(/…$/, "");
}

/**
 * A message typed while viewing an unreachable machine's orchestrator is
 * refused here, never queued or handed to another machine's coordinator.
 */
export function remoteUnreachableAdmission(machineLabel: string | undefined): string {
  return `${machineLabel ?? "This machine"} is unreachable, so its coordinator cannot take messages. Nothing is sent to another machine.`;
}

/**
 * The one status line above the coordinator's message box while its machine is
 * not connected. Every text is an English phrase for `useTx`; `{machine}` marks
 * the machine's name, which the line ellipsizes alone. `action` stays on the
 * line because the person has to do it; `detail` waits behind Details.
 */
export type ComposerHostStatus = {
  readonly tone: "offline" | "connecting" | "busy" | "signed-out";
  readonly headline: string;
  readonly machine: string | null;
  /** What happens next on its own ("Reconnecting…"), after a middle dot. */
  readonly progress: string | null;
  /** What the person must do, said on the line. */
  readonly action: string | null;
  /** Why sending is off and what is shown, behind Details. */
  readonly detail: ReadonlyArray<string>;
  /** The detail opens with when this device last synced the machine. */
  readonly showsSync: boolean;
  /** The message box says the draft is kept until the machine reconnects. */
  readonly keepsDraft: boolean;
};

/** A host with no name to show, once it is down. */
const UNNAMED_HOST_HEADLINE: Record<MachineReachState, string> = {
  connected: "This host is connected",
  "catching-up": "Catching up with this host…",
  connecting: "Connecting to this host…",
  reconnecting: "Reconnecting to this host…",
  "not-answering": "This host isn't answering",
  offline: "This host is offline",
  "cant-reach": "Can't reach this host",
  "no-network": "This device has no network",
  stopped: "Connection to this host failed",
  "not-connected": "This host is not connected",
};

const UNNAMED_IDENTITY_MISMATCH_HEADLINE = "This host's address now answers as a different Persi";

// The message box's placeholder says the draft is kept; the detail does not repeat it.
const UNREACHABLE_DETAIL = [
  "This page shows the copy synced here, read-only.",
  "Nothing is sent to another machine.",
] as const;

export function composerHostStatus(
  connection: HostConnection | null | undefined,
  context: HostAdmissionContext = REMOTE_PAST_GRACE,
): ComposerHostStatus {
  const base = {
    machine: context.machineLabel ?? null,
    progress: null,
    action: null,
    detail: [],
    showsSync: false,
    keepsDraft: false,
  } as const;
  if (context.isThisDevice) {
    if (connection?.blockedReason === "authentication")
      return {
        ...base,
        tone: "signed-out",
        headline: "This window is signed out",
        action: "Quit and reopen the app to sign in again.",
      };
    if (connection?.phase === "error" || connection?.phase === "unsupported")
      return {
        ...base,
        tone: "offline",
        headline: "Persi on this machine stopped answering",
        action: "Quit and reopen the app to continue.",
      };
    return context.graceElapsed
      ? {
          ...base,
          tone: "busy",
          headline: "Persi on this machine is busy",
          // Not on a project that refuses the send anyway: the promise would be untrue.
          detail: context.sendKnownRefused
            ? []
            : ["You can send once it catches up. Your draft stays here."],
        }
      : { ...base, tone: "busy", headline: "Catching up…" };
  }
  const named = context.machineLabel !== undefined;
  if (needsConnectSignIn(connection, context))
    return {
      ...base,
      tone: "signed-out",
      headline: named ? "Sign in to reach {machine}" : "Sign in to reach this machine",
      action: "Sign in to Persi to reach it from this window.",
    };
  if (connection?.blockedReason === "authentication")
    return {
      ...base,
      tone: "signed-out",
      headline: named ? "Signed out of {machine}" : "Signed out of this host",
      action: "Reload the page to sign in again.",
    };
  const phase = connection?.phase as HostPhase;
  const reach = context.reach ?? reachFromPhase(phase);
  const words = machineReachWords(reach, phase, context.identityMismatch);
  if (identityMismatchShown(reach, context.identityMismatch))
    return {
      ...base,
      tone: "offline",
      headline: named ? words.headline : UNNAMED_IDENTITY_MISMATCH_HEADLINE,
      action: words.action ?? null,
      detail: UNREACHABLE_DETAIL,
      showsSync: named,
      keepsDraft: named,
    };
  if (reach === "connecting")
    return {
      ...base,
      tone: "connecting",
      headline: named ? words.headline : "Connecting to this host…",
    };
  if (reach === "no-network")
    return {
      ...base,
      tone: "offline",
      headline: words.headline,
      detail: ["Nothing is sent until it is back online. Your draft stays here."],
    };
  // Inside its grace the machine is only reconnecting: calm, and the draft is kept.
  const settling = !isMachineReachDown(reach);
  return {
    ...base,
    tone: settling ? "connecting" : "offline",
    headline: named
      ? words.headline
      : settling
        ? "Reconnecting to this host…"
        : UNNAMED_HOST_HEADLINE[reach],
    progress: words.next,
    detail: [
      ...(words.hint ? [words.hint] : []),
      ...(named
        ? UNREACHABLE_DETAIL
        : ["If this does not clear, reload the page.", "Nothing is sent to another machine."]),
    ],
    showsSync: named,
    keepsDraft: named,
  };
}

/**
 * What this window already knew before its machine went quiet and will still
 * be told once it is back: the project is paused or archived, or this window
 * is signed out or may only read. All of it is kept while disconnected.
 *
 * Two copies of the project's settings count. The shell's follows a save made
 * in any window; the snapshot is read once and is what the admission check
 * reads. Either one saying "paused" means the send will not go out: the server
 * refuses it, or this composer does.
 */
export function coordinatorSendKnownRefused(input: {
  readonly liveSettings:
    | { readonly paused: boolean; readonly archived: boolean }
    | null
    | undefined;
  readonly snapshotSettings:
    | { readonly paused: boolean; readonly archived: boolean }
    | null
    | undefined;
  /** The cached grant: the host's last answer, not `unknown` just for being disconnected. */
  readonly operateAccess: "granted" | "denied" | "signed-out" | "unknown";
}): boolean {
  const refuses = (settings: typeof input.liveSettings) =>
    settings?.paused === true || settings?.archived === true;
  return (
    refuses(input.liveSettings) ||
    refuses(input.snapshotSettings) ||
    input.operateAccess === "denied" ||
    input.operateAccess === "signed-out"
  );
}

/**
 * Whether the coordinator's composer holds a send pressed now: the only thing
 * in the way is this machine's own server being busy. Signed out or stopped is
 * not busy, and a send that something else would refuse once the server is
 * back is not held, so Send is never live for a message that cannot go out.
 */
export function coordinatorHoldsWhileOut(input: {
  readonly hostIsThisDevice: boolean;
  /** The tone of the status line above the box, or none when nothing is in the way. */
  readonly hostTone: ComposerHostStatus["tone"] | null | undefined;
  readonly ownershipProblem: boolean;
  readonly modelIncompatible: boolean;
  /** A model is chosen, or the project already has a coordinator. */
  readonly canStart: boolean;
  /** `coordinatorSendKnownRefused`: a hold would wait for a send that cannot go out. */
  readonly projectBlocked: boolean;
  readonly savingModel: boolean;
  readonly sending: boolean;
}): boolean {
  return (
    input.hostIsThisDevice &&
    input.hostTone === "busy" &&
    !input.projectBlocked &&
    !input.ownershipProblem &&
    !input.modelIncompatible &&
    input.canStart &&
    !input.savingModel &&
    !input.sending
  );
}

/**
 * Connected, and what {@link projectAdmissionReason} waits for is still on its
 * way: the access check or the project's settings. Both are reads from a
 * server that may only just be back, and both clear by themselves, unlike
 * every other reason it gives. A read that failed is not on its way, unless it
 * is being read again.
 */
export function projectAdmissionLoading(input: {
  readonly connected: boolean;
  readonly canOperate: boolean;
  /** The access check has no answer: not granted, not denied, not signed out. */
  readonly accessUnknown: boolean;
  /** The session read ended in a failure and is not being read again. */
  readonly accessReadFailed: boolean;
  readonly settingsLoaded: boolean;
  /** The settings read ended in a failure. */
  readonly settingsReadFailed: boolean;
  /** A settings read is in flight. */
  readonly settingsReading: boolean;
}): boolean {
  if (!input.connected) return false;
  if (!input.canOperate) return input.accessUnknown && !input.accessReadFailed;
  return !input.settingsLoaded && (!input.settingsReadFailed || input.settingsReading);
}

export function projectAdmissionReason(
  settings: { paused: boolean; archived: boolean } | null,
  connected: boolean,
  canOperate: boolean,
  connection?: HostConnection | null,
  context: HostAdmissionContext = REMOTE_PAST_GRACE,
): string | null {
  if (!connected) {
    if (context.isThisDevice) {
      // The desktop window loads its UI from this same server, so reloading
      // while it is stalled gives a blank page: never suggest it here.
      if (connection?.blockedReason === "authentication") {
        return "This window is signed out of Persi on this machine. Quit and reopen the app to sign in again.";
      }
      if (connection?.phase === "error" || connection?.phase === "unsupported") {
        return "Persi on this machine stopped answering. Quit and reopen the app to continue.";
      }
      return context.graceElapsed ? THIS_DEVICE_BUSY_ADMISSION : "Catching up…";
    }
    if (needsConnectSignIn(connection, context)) {
      return "This window is signed out of Persi. Sign in to reach this machine.";
    }
    if (connection?.blockedReason === "authentication") {
      return "This browser is signed out of this host. Reload the page to sign in again.";
    }
    // The reach judgement speaks for the line above the message box; say the same.
    if (context.reach === "no-network") return "This device has no network.";
    if (context.reach === "reconnecting") {
      // Inside its grace the machine is not gone yet: do not call it unreachable.
      return context.machineLabel
        ? `Reconnecting to ${context.machineLabel}. Send once it is back; nothing is sent to another machine.`
        : "Reconnecting to this host. If this does not clear, reload the page.";
    }
    if (context.reach === "connecting") return "Connecting to this host.";
    // A retry against a machine already down is still a machine that is down.
    if (context.reach !== undefined && isMachineReachDown(context.reach)) {
      return remoteUnreachableAdmission(context.machineLabel);
    }
    if (connection?.phase === "connecting") return "Connecting to this host.";
    if (connection?.phase === "reconnecting") {
      // A named machine that dropped is unreachable now; say the message stays here.
      return context.machineLabel
        ? `${remoteUnreachableAdmission(context.machineLabel)} Reconnecting…`
        : "Reconnecting to this host. If this does not clear, reload the page.";
    }
    if (connection?.phase === "offline") return "This device is offline.";
    return remoteUnreachableAdmission(context.machineLabel);
  }
  if (!canOperate) {
    return context.accessPending
      ? "Checking this connection's access…"
      : "This connection has read-only access.";
  }
  if (!settings) return "Project settings are still loading.";
  if (settings.archived) return "Unarchive the project to start new work.";
  if (settings.paused) return "Resume the project to start new work.";
  return null;
}

type ReceiptStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type ReceiptPersistence = { storage: ReceiptStorage; key: string };

/** A tab retains uncertain sends across reloads, scoped to one host and project. */
export function createScopedProjectSendReceipt(
  environmentId: string,
  projectId: string,
  purpose: "message" | "routine" = "message",
) {
  let storage: Storage | undefined;
  try {
    storage = typeof window === "undefined" ? undefined : window.sessionStorage;
  } catch {
    /* Browser privacy settings may disable storage. */
  }
  return createProjectSendReceipt(
    storage
      ? {
          storage,
          key:
            purpose === "message"
              ? `studio.project-send.v1:${encodeURIComponent(environmentId)}:${encodeURIComponent(projectId)}`
              : `studio.project-routine.v1:${encodeURIComponent(environmentId)}:${encodeURIComponent(projectId)}`,
        }
      : undefined,
  );
}

/** Retry an uncertain response with the same ID; remove only a confirmed receipt. */
const MAX_PROJECT_SEND_RECEIPT_CHARS = 2_000_000;
export function createProjectSendReceipt(persistence?: ReceiptPersistence) {
  const pending = new Map<string, string>();
  let restorationFailed = false;
  try {
    const raw = persistence?.storage.getItem(persistence.key);
    if (raw !== undefined && raw !== null && raw.length > MAX_PROJECT_SEND_RECEIPT_CHARS)
      restorationFailed = true;
    else if (raw !== undefined && raw !== null) {
      const data: unknown = JSON.parse(raw);
      if (
        typeof data === "object" &&
        data !== null &&
        "version" in data &&
        data.version === 1 &&
        "pending" in data &&
        Array.isArray(data.pending)
      ) {
        for (const entry of data.pending) {
          if (
            Array.isArray(entry) &&
            entry.length === 2 &&
            typeof entry[0] === "string" &&
            typeof entry[1] === "string" &&
            /^[A-Za-z0-9_-]{1,128}$/.test(entry[1])
          )
            pending.set(entry[0], entry[1]);
          else restorationFailed = true;
        }
      } else restorationFailed = true;
    }
  } catch {
    restorationFailed = true;
    /* Corrupt or unavailable storage must not break the workspace. */
  }
  function persist(requireDurable = false) {
    // Best-effort sends stay in memory; never destroy an unreadable accepted-command record.
    if (restorationFailed) return;
    const unavailable = () =>
      new Error(
        "Retry needs browser session storage to preserve its command identity. Your original message and files are preserved.",
      );
    if (!persistence) {
      if (requireDurable) throw unavailable();
      return;
    }
    const saved = pending.size ? JSON.stringify({ version: 1, pending: [...pending] }) : null;
    if (saved !== null && saved.length > MAX_PROJECT_SEND_RECEIPT_CHARS) {
      if (requireDurable)
        throw new Error(
          "Retry command history is full. Review coordinator history before retrying. Your original message and files are preserved.",
        );
      return;
    }
    try {
      if (saved !== null) {
        persistence.storage.setItem(persistence.key, saved);
        if (requireDurable && persistence.storage.getItem(persistence.key) !== saved)
          throw unavailable();
      } else persistence.storage.removeItem(persistence.key);
    } catch {
      if (requireDurable) throw unavailable();
      /* Keep the in-memory receipt if the browser rejects storage. */
    }
  }
  return {
    forPrompt(key: string, allocate: () => string, requireDurable = false) {
      if (requireDurable && restorationFailed)
        throw new Error(
          "The saved retry command receipt cannot be restored safely. Review coordinator history before retrying. Your original message and files are preserved.",
        );
      const existing = pending.get(key);
      if (existing) {
        if (requireDurable) persist(true);
        return existing;
      }
      const commandId = allocate();
      pending.set(key, commandId);
      persist(requireDurable);
      return commandId;
    },
    acknowledge(commandId: string) {
      for (const [key, id] of pending) if (id === commandId) pending.delete(key);
      persist();
    },
  };
}
