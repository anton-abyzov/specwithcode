import {
  threadDependencyWait,
  type AttentionRoot,
} from "@specweave-studio/client-runtime/state/projectAttention";
import {
  classifyCanonicalThreadStatus,
  formatRunFailureReason,
  type ThreadDependencySummary,
} from "@specweave-studio/client-runtime/state/thread-status-engine";
import { openModelPresetById } from "@specweave-studio/shared/openModelPresets";
import type { ProjectAttention } from "@specweave-studio/client-runtime/state/projectAttention";
/**
 * View logic for the three-pane shell: the projects and chats sidebar, the
 * orchestrator pane and the project's Threads pane. Pure, so every rule that
 * decides what a row says or where it sorts has a test.
 */
import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";
import { threadRuntimeIsActive } from "@specweave-studio/client-runtime/state/shell";
import {
  NO_THREAD_DELEGATION,
  threadDelegationWords,
  type ThreadDelegationKind,
  type ThreadDelegationState,
} from "@specweave-studio/client-runtime/state/thread-delegation";
import {
  GROK_BUILD_CURSOR_ACCOUNT_NAME,
  GROK_BUILD_PROVIDER_NAME,
  PROVIDER_DISPLAY_NAMES,
} from "@specweave-studio/contracts";
import { isSidebarSubagentThread, resolveSidebarThreadStatus } from "../components/Sidebar.logic";
import { isOrchestratorThreadId } from "./projectCoordinatorThreads";
import {
  PROJECT_THREAD_GROUPS,
  projectThreadGroup,
  threadActivityAt,
  threadActivityMs,
  type ProjectThreadGroup,
  threadBlocker,
  threadHeldQueue,
} from "./projectWorkspaceModel";
import type { MachineReachState } from "@specweave-studio/client-runtime/connection";
import { hostDownWord, type HostDownNote } from "../lib/machineStatus";
import { approvalWaitLabel } from "./accessWait";
import { blockerAsk } from "@specweave-studio/shared/attentionAsk";

/** The slice of a provider instance that names it; `ProviderInstanceEntry` satisfies it. */
export type ProviderNameSource = {
  readonly driverKind: string;
  readonly displayName: string;
  readonly acpRegistryAgentId?: string | undefined;
  /** The open-model preset of a Claude Code instance: the thread is named for the vendor. */
  readonly openModelPreset?: string | undefined;
  readonly models?: ReadonlyArray<{ readonly slug: string; readonly name?: string | undefined }>;
};

const BRAND_BY_HINT: ReadonlyArray<readonly [RegExp, string]> = [
  [/copilot/i, "Copilot"],
  [/claude/i, "Claude"],
  [/codex|openai|chatgpt/i, "Codex"],
  // Cursor became Grok Build; either connection is the one harness in a thread label.
  [/grok|xai|cursor/i, GROK_BUILD_PROVIDER_NAME],
  // Antigravity is its own harness; checked first so it is never called "Gemini" (1761).
  [/antigravity/i, "Antigravity"],
  [/gemini/i, "Gemini"],
  [/opencode/i, "OpenCode"],
  [/^pi\b/i, "Pi"],
];

function brandFromHint(value: string): string | null {
  for (const [pattern, label] of BRAND_BY_HINT) if (pattern.test(value)) return label;
  return null;
}

/** The maker's brand behind an instance: Claude, Codex, Copilot. */
function providerBrand(entry: ProviderNameSource | null, instanceId: string): string {
  if (entry) {
    if (entry.driverKind === "acpRegistry")
      return (
        brandFromHint(entry.acpRegistryAgentId ?? "") ??
        brandFromHint(entry.displayName) ??
        entry.displayName
      );
    // One thread shows one connection, so the "(Cursor account)" qualifier is left to lists.
    if (entry.driverKind === "cursor") return GROK_BUILD_PROVIDER_NAME;
    // An open model run through Claude Code is the vendor's (DeepSeek), never "Claude Code".
    const preset =
      entry.driverKind === "claudeAgent" ? openModelPresetById(entry.openModelPreset) : undefined;
    if (preset) return preset.label;
    const known = (PROVIDER_DISPLAY_NAMES as Record<string, string | undefined>)[entry.driverKind];
    if (known) return known;
    return brandFromHint(entry.displayName) ?? entry.displayName;
  }
  return brandFromHint(instanceId) ?? instanceId;
}

// "Claude" or "Gemini" alone reads as the model's maker; the harness is Claude Code or Gemini CLI.
const HARNESS_BY_BRAND: Readonly<Record<string, string>> = {
  Claude: "Claude Code",
  Gemini: "Gemini CLI",
};

/**
 * The harness that runs a thread, named so it cannot be mistaken for the model:
 * Claude Code, Codex, Copilot. A registry agent is named for the agent
 * (Copilot), never for the transport ("ACP Registry").
 */
export function providerShortLabel(entry: ProviderNameSource | null, instanceId: string): string {
  const brand = providerBrand(entry, instanceId);
  return HARNESS_BY_BRAND[brand] ?? brand;
}

/**
 * The harness where several can be named together (a list, a "switched between"
 * summary): Grok Build's Cursor-account connection keeps its qualifier there, so
 * its two connections never merge into one name.
 */
export function providerListLabel(entry: ProviderNameSource | null, instanceId: string): string {
  const cursor = entry ? entry.driverKind === "cursor" : instanceId === "cursor";
  return cursor ? GROK_BUILD_CURSOR_ACCOUNT_NAME : providerShortLabel(entry, instanceId);
}

const UPPERCASE_WORDS = new Set(["gpt", "xl", "ai", "oss"]);
const CLAUDE_FAMILIES = new Set(["opus", "sonnet", "haiku", "fable"]);

function titleWord(word: string): string {
  if (UPPERCASE_WORDS.has(word.toLowerCase())) return word.toUpperCase();
  return word.charAt(0).toUpperCase() + word.slice(1);
}

/**
 * A model slug as people say it: `claude-opus-5-5[1m]` is "Opus 5.5",
 * `gpt-6-astra` is "GPT-6 Astra". Dates and context-window suffixes are noise
 * in a list row and are dropped.
 */
export function shortModelName(slug: string): string {
  const cleaned = slug
    .trim()
    .replace(/\[[^\]]*\]$/, "")
    .replace(/^[a-z0-9.-]+\//i, "")
    .replace(/-(?:20\d{6}|latest|preview)$/i, "");
  if (!cleaned) return "Model not set";
  const parts = cleaned.split(/[-_\s]+/).filter(Boolean);
  // Adjacent bare numbers are one version: 5-5 reads 5.5.
  const merged: string[] = [];
  for (const part of parts) {
    const previous = merged[merged.length - 1];
    if (/^\d+$/.test(part) && previous !== undefined && /^\d+$/.test(previous))
      merged[merged.length - 1] = `${previous}.${part}`;
    else merged.push(part);
  }
  if (merged[0]?.toLowerCase() === "claude" && merged.length > 1) {
    const rest = merged.slice(1);
    const family = rest.find((part) => CLAUDE_FAMILIES.has(part.toLowerCase()));
    const version = rest.find((part) => /^\d+(?:\.\d+)?$/.test(part));
    if (family) return version ? `${titleWord(family)} ${version}` : titleWord(family);
    return rest.map(titleWord).join(" ");
  }
  if (merged[0]?.toLowerCase() === "gpt" && merged[1] !== undefined && /^\d/.test(merged[1]))
    return [`GPT-${merged[1]}`, ...merged.slice(2).map(titleWord)].join(" ");
  return merged.map(titleWord).join(" ");
}

/** What a model named exactly like its harness is called beside it. */
const SAME_NAME_MODEL = "Default";

export type ModelLabel = {
  /** The harness that runs it: Claude Code, Codex, Copilot, Grok Build. */
  readonly provider: string;
  /** Which model, without repeating the provider. */
  readonly model: string;
  /** The whole thing for a tooltip or a screen reader. */
  readonly full: string;
};

/** The catalogue name wins when the host publishes one; the slug is the fallback. */
export function modelLabel(
  entry: ProviderNameSource | null,
  instanceId: string,
  slug: string,
): ModelLabel {
  // The draft placeholder (NO_PROVIDER_MODEL_SELECTION in providerInstances.ts, not
  // imported so this module stays free of the provider runtime) names no harness.
  if (entry === null && instanceId === "studio_no_provider")
    return { provider: "", model: "Choose a model", full: "Choose a model" };
  const brand = providerBrand(entry, instanceId);
  const provider = HARNESS_BY_BRAND[brand] ?? brand;
  const catalogued = entry?.models?.find((model) => model.slug === slug)?.name?.trim();
  let model = catalogued || shortModelName(slug);
  // A short name drops "Claude"; through another harness the maker is the point.
  if (
    !catalogued &&
    brand !== "Claude" &&
    /^claude[-_\s]/i.test(slug.trim()) &&
    !/^claude\b/i.test(model)
  )
    model = `Claude ${model}`;
  // "Claude Code · Claude Opus 5.5" says Claude twice; Copilot keeps the maker's name.
  const prefix = new RegExp(`^${brand.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s+`, "i");
  // "Grok 5" keeps its name: a bare "5" is a version, not a model.
  if (prefix.test(model) && /[a-z]/i.test(model.replace(prefix, "")))
    model = model.replace(prefix, "");
  // A model named exactly like its harness ("Grok Build" on Grok Build, as older
  // hosts and the grok CLI still report it) would read as the same words twice.
  if (model.trim().toLowerCase() === brand.toLowerCase()) model = SAME_NAME_MODEL;
  const full = model.toLowerCase().startsWith(brand.toLowerCase())
    ? model
    : `${provider} · ${model}`;
  return { provider, model, full };
}

/**
 * A machine's name for a tight line: "Anton's MacBook M4MAX (149)" reads as
 * "MacBook M4MAX (149)". Every machine is the user's own, so the owner adds
 * nothing; the full name stays for the tooltip.
 */
export function shortMachineName(label: string): string {
  const trimmed = label.trim();
  const rest = trimmed.replace(/^[^\s'’]+['’]s\s+/u, "");
  return rest === "" ? trimmed : rest;
}

// ── Chats: the sidebar's list of sessions ────────────────────────────────────

/**
 * Effort advised for a coordinator: it plans and routes rather than writes the
 * code, so Medium answers faster at the same quality. Keyed by trait id.
 */
export const COORDINATOR_RECOMMENDED_TRAITS: Readonly<Record<string, string>> = {
  effort: "medium",
  reasoningEffort: "medium",
};

export const CHAT_STATUS_FILTERS = ["all", "active", "waiting", "resolved"] as const;
export type ChatStatusFilter = (typeof CHAT_STATUS_FILTERS)[number];
export const CHAT_ACTIVITY_FILTERS = ["any", "1d", "7d", "30d"] as const;
export type ChatActivityFilter = (typeof CHAT_ACTIVITY_FILTERS)[number];
export const CHAT_GROUPINGS = ["date", "project", "machine", "status", "none"] as const;
export type ChatGrouping = (typeof CHAT_GROUPINGS)[number];
export const CHAT_SORTS = ["activity", "created", "title"] as const;
export type ChatSort = (typeof CHAT_SORTS)[number];
/** A project's own threads live in the project; the chat list can borrow them on request. */
export const CHAT_PROJECT_THREAD_CHOICES = ["hide", "show"] as const;
export type ChatProjectThreadChoice = (typeof CHAT_PROJECT_THREAD_CHOICES)[number];

export type ChatListOptions = {
  readonly status: ChatStatusFilter;
  readonly activity: ChatActivityFilter;
  readonly projectThreads: ChatProjectThreadChoice;
  readonly groupBy: ChatGrouping;
  readonly sortBy: ChatSort;
};

export const DEFAULT_CHAT_LIST_OPTIONS: ChatListOptions = {
  status: "active",
  activity: "any",
  projectThreads: "hide",
  groupBy: "date",
  sortBy: "activity",
};

export const CHAT_OPTION_LABELS = {
  status: { all: "All", active: "Active", waiting: "Needs you", resolved: "Resolved" },
  activity: { any: "Any time", "1d": "Last day", "7d": "Last 7 days", "30d": "Last 30 days" },
  projectThreads: { hide: "Hide", show: "Show" },
  groupBy: { date: "Date", project: "Project", machine: "Machine", status: "Status", none: "None" },
  sortBy: { activity: "Last activity", created: "Date created", title: "Name" },
} as const satisfies { [K in keyof ChatListOptions]: Record<ChatListOptions[K], string> };

function oneOf<T extends string>(allowed: readonly T[], value: unknown, fallback: T): T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

/** Saved options come back from storage; anything unknown falls to its default. */
export function parseChatListOptions(value: unknown): ChatListOptions {
  const raw = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  return {
    status: oneOf(CHAT_STATUS_FILTERS, raw.status, DEFAULT_CHAT_LIST_OPTIONS.status),
    activity: oneOf(CHAT_ACTIVITY_FILTERS, raw.activity, DEFAULT_CHAT_LIST_OPTIONS.activity),
    projectThreads: oneOf(
      CHAT_PROJECT_THREAD_CHOICES,
      raw.projectThreads,
      DEFAULT_CHAT_LIST_OPTIONS.projectThreads,
    ),
    groupBy: oneOf(CHAT_GROUPINGS, raw.groupBy, DEFAULT_CHAT_LIST_OPTIONS.groupBy),
    sortBy: oneOf(CHAT_SORTS, raw.sortBy, DEFAULT_CHAT_LIST_OPTIONS.sortBy),
  };
}

export function chatListOptionsAreDefault(options: ChatListOptions): boolean {
  return (
    options.status === DEFAULT_CHAT_LIST_OPTIONS.status &&
    options.activity === DEFAULT_CHAT_LIST_OPTIONS.activity &&
    options.projectThreads === DEFAULT_CHAT_LIST_OPTIONS.projectThreads &&
    options.groupBy === DEFAULT_CHAT_LIST_OPTIONS.groupBy &&
    options.sortBy === DEFAULT_CHAT_LIST_OPTIONS.sortBy
  );
}

/**
 * The line an empty chat list shows. When the list is empty only because the
 * threads agents started are left to their projects, it says where they went.
 */
export function chatListEmptyMessage(
  options: ChatListOptions,
  hiddenProjectThreads: number,
): string {
  if (options.projectThreads === "hide" && hiddenProjectThreads > 0)
    return "No chats yet. Threads agents started are on their project page.";
  return chatListOptionsAreDefault(options) ? "No chats yet." : "No chats match this filter.";
}

const DAY = 86_400_000;
const ACTIVITY_WINDOW: Record<Exclude<ChatActivityFilter, "any">, number> = {
  "1d": DAY,
  "7d": 7 * DAY,
  "30d": 30 * DAY,
};

export { isOrchestratorThreadId } from "./projectCoordinatorThreads";

function startOfLocalDay(time: number): number {
  const date = new Date(time);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

export const DATE_BUCKETS = [
  "Today",
  "Yesterday",
  "Previous 7 days",
  "Previous 30 days",
  "Older",
] as const;
export type DateBucket = (typeof DATE_BUCKETS)[number];

/** Calendar days in the viewer's own time zone, the way a person counts them. */
export function dateBucket(iso: string, now: number): DateBucket {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return "Older";
  const days = Math.round((startOfLocalDay(now) - startOfLocalDay(time)) / DAY);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days <= 7) return "Previous 7 days";
  if (days <= 30) return "Previous 30 days";
  return "Older";
}

function matchesStatus(thread: EnvironmentThreadShell, status: ChatStatusFilter): boolean {
  if (status === "all") return true;
  const group = projectThreadGroup(thread);
  if (status === "waiting") return group === "Needs you";
  if (status === "resolved") return group === "Resolved";
  return group !== "Resolved";
}

/** Newest work first; a turn streaming its items does not move its row. */
export function compareByActivity(a: EnvironmentThreadShell, b: EnvironmentThreadShell): number {
  return threadActivityMs(b) - threadActivityMs(a) || a.id.localeCompare(b.id);
}

/**
 * "Last activity" means the last time someone asked the chat for work: it was
 * created, sent a message or given a turn. `updatedAt` moves on every streamed
 * item, tool call and status change, so sorting on it made busy rows jump.
 */
function compareChats(sortBy: ChatSort) {
  if (sortBy === "activity") return compareByActivity;
  return (a: EnvironmentThreadShell, b: EnvironmentThreadShell): number =>
    sortBy === "title"
      ? a.title.localeCompare(b.title, undefined, { sensitivity: "base", numeric: true }) ||
        a.id.localeCompare(b.id)
      : b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id);
}

export type ChatGroup = {
  readonly key: string;
  readonly label: string;
  readonly threads: readonly EnvironmentThreadShell[];
};

/**
 * A status group's heading (1417). The "Offline" group holds threads of every
 * machine this window cannot reach, a running one included (signed out of
 * Connect, or only this window cut off), so its heading says that; each row
 * says why. The key stays "Offline", so folded groups keep their state.
 */
export function threadGroupHeading(group: string): string {
  switch (group) {
    case "Finished":
      return "Finished, not resolved";
    case "Planned":
      return "Planned & paused";
    case "Unknown":
      return "Unknown & offline";
    case "Offline":
      return "Not reachable from here";
    default:
      return group;
  }
}

const STATUS_GROUP_ORDER: readonly ProjectThreadGroup[] = PROJECT_THREAD_GROUPS;

/**
 * The sidebar's chats: live sessions that are not an orchestrator, narrowed by
 * the saved filter, sorted, then cut into the chosen groups. A group with no
 * chats is left out so the list never shows an empty heading. A thread its
 * project owns (`isProjectThread`) is opened from that project, so it stays out
 * unless the filter asks to show project threads too.
 */
export function buildChatGroups(
  threads: readonly EnvironmentThreadShell[],
  options: ChatListOptions,
  input: {
    readonly now: number;
    readonly query?: string;
    readonly projectLabel: (thread: EnvironmentThreadShell) => string;
    /** The machine a chat runs on; headings separate machines that share a name. */
    readonly machine?: (thread: EnvironmentThreadShell) => {
      readonly id: string;
      readonly label: string;
    };
    readonly isProjectThread?: (thread: EnvironmentThreadShell) => boolean;
  },
): ChatGroup[] {
  const query = input.query?.trim().toLowerCase() ?? "";
  const ownedByProject = options.projectThreads === "hide" ? (input.isProjectThread ?? null) : null;
  const since = options.activity === "any" ? null : input.now - ACTIVITY_WINDOW[options.activity];
  const rows = threads
    .filter(
      (thread) =>
        thread.deletedAt === null &&
        thread.archivedAt === null &&
        !isOrchestratorThreadId(thread.id) &&
        // A subagent belongs to its parent's conversation, not to the list of chats.
        !isSidebarSubagentThread(thread) &&
        (ownedByProject === null || !ownedByProject(thread)) &&
        matchesStatus(thread, options.status) &&
        (since === null || threadActivityMs(thread) >= since) &&
        (query === "" || thread.title.toLowerCase().includes(query)),
    )
    .sort(compareChats(options.sortBy));
  if (options.groupBy === "none")
    return rows.length ? [{ key: "all", label: "All chats", threads: rows }] : [];
  const buckets = new Map<string, EnvironmentThreadShell[]>();
  const order: string[] = [];
  const labels = new Map<string, string>();
  const keyOf = (thread: EnvironmentThreadShell): string =>
    options.groupBy === "date"
      ? dateBucket(
          options.sortBy === "created" ? thread.createdAt : threadActivityAt(thread),
          input.now,
        )
      : options.groupBy === "status"
        ? projectThreadGroup(thread)
        : options.groupBy === "machine"
          ? `machine:${input.machine?.(thread).id ?? thread.environmentId}`
          : input.projectLabel(thread);
  for (const thread of rows) {
    const key = keyOf(thread);
    const bucket = buckets.get(key);
    if (bucket) bucket.push(thread);
    else {
      buckets.set(key, [thread]);
      order.push(key);
      if (options.groupBy === "machine")
        labels.set(key, input.machine?.(thread).label ?? thread.environmentId);
    }
  }
  const labelOf = (key: string) =>
    labels.get(key) ?? (options.groupBy === "status" ? threadGroupHeading(key) : key);
  const fixed: readonly string[] | null =
    options.groupBy === "date"
      ? DATE_BUCKETS
      : options.groupBy === "status"
        ? STATUS_GROUP_ORDER
        : null;
  const keys = fixed
    ? fixed.filter((key) => buckets.has(key))
    : [...order].sort(
        (a, b) =>
          // Two machines can share a name; the key keeps their order from swapping.
          labelOf(a).localeCompare(labelOf(b), undefined, { sensitivity: "base" }) ||
          a.localeCompare(b),
      );
  return keys.map((key) => ({ key, label: labelOf(key), threads: buckets.get(key)! }));
}

// ── Threads pane: a project's workers ────────────────────────────────────────

export const THREAD_SORTS = ["activity", "title", "created", "model"] as const;
export type ThreadSort = (typeof THREAD_SORTS)[number];
export const THREAD_SORT_LABELS: Record<ThreadSort, string> = {
  activity: "Last activity",
  title: "Name",
  created: "Date created",
  model: "Model",
};
export const parseThreadSort = (value: unknown): ThreadSort =>
  oneOf(THREAD_SORTS, value, "activity");

/** Rows shown under a heading before "Show more"; each press adds a page. */
export const THREAD_GROUP_PAGE = 5;
export const THREAD_GROUP_PAGE_STEP = 10;

export type ThreadPaneGroup = {
  /** "Pinned" only in the personal assistant's list. */
  readonly group: ProjectThreadGroup | "Pinned";
  readonly threads: readonly EnvironmentThreadShell[];
};

const attentionRootIndexes = new WeakMap<ProjectAttention, Map<string, AttentionRoot>>();

/** A thread's attention root, from an index built once per attention result. */
function attentionRootOf(
  attention: ProjectAttention | undefined,
  thread: Pick<EnvironmentThreadShell, "environmentId" | "id">,
): AttentionRoot | undefined {
  if (!attention) return undefined;
  let index = attentionRootIndexes.get(attention);
  if (!index) {
    index = new Map();
    // First wins, as `find` did.
    for (const root of attention.roots) {
      const key = `${root.thread.environmentId}:${root.thread.id}`;
      if (!index.has(key)) index.set(key, root);
    }
    attentionRootIndexes.set(attention, index);
  }
  return index.get(`${thread.environmentId}:${thread.id}`);
}

/** Keep the lifecycle discoverable, including empty resolved history. */
export function buildThreadPaneGroups(
  threads: readonly EnvironmentThreadShell[],
  sortBy: ThreadSort,
  query = "",
  /** Working subagents per `environmentId:threadId`: an idle thread with one waits on them. */
  runningSubagents?: ReadonlyMap<string, number>,
  /** Hosts that cannot be reached now; their threads are listed as offline. */
  unreachable?: ReadonlySet<string>,
  attention?: ProjectAttention,
  /** Each thread's direct children (listedThreadDelegation), by `environmentId:threadId`. */
  delegation?: ReadonlyMap<string, ThreadDelegationState>,
  /** Multi-hop dependency graph per `environmentId:threadId`. */
  dependencies?: ReadonlyMap<string, ThreadDependencySummary>,
  /** Clock timestamp for evaluating snooze and receipt freshness. */
  nowMs?: number,
): ThreadPaneGroup[] {
  const groupOf = (thread: EnvironmentThreadShell): ProjectThreadGroup => {
    const key = `${thread.environmentId}:${thread.id}`;
    const root = attentionRootOf(attention, thread);
    return classifyCanonicalThreadStatus({
      thread,
      hostOffline: unreachable?.has(thread.environmentId) ?? false,
      attentionRoot: root,
      delegation: delegation?.get(key),
      runningSubagents: runningSubagents?.get(key),
      dependencies: dependencies?.get(key),
      nowMs,
    }).group;
  };
  const needle = query.trim().toLowerCase();
  const compare =
    sortBy === "model"
      ? (a: EnvironmentThreadShell, b: EnvironmentThreadShell) =>
          a.modelSelection.instanceId.localeCompare(b.modelSelection.instanceId) ||
          a.modelSelection.model.localeCompare(b.modelSelection.model) ||
          compareByActivity(a, b)
      : sortBy === "activity"
        ? compareByActivity
        : compareChats(sortBy);
  const rows: Record<ProjectThreadGroup, EnvironmentThreadShell[]> = {
    "Needs you": [],
    Working: [],
    Waiting: [],
    Failed: [],
    Stopped: [],
    Planned: [],
    Unknown: [],
    Finished: [],
    Resolved: [],
  };
  for (const thread of threads) {
    if (needle !== "" && !thread.title.toLowerCase().includes(needle)) continue;
    rows[groupOf(thread)].push(thread);
  }
  return PROJECT_THREAD_GROUPS.map((group) => ({ group, threads: rows[group].sort(compare) }));
}

function isThreadOnlyWait(
  thread: EnvironmentThreadShell,
  delegation: ReadonlyMap<string, ThreadDelegationState> | undefined,
  runningSubagents: ReadonlyMap<string, number> | undefined,
  dependencies: ReadonlyMap<string, ThreadDependencySummary> | undefined,
  root?: AttentionRoot,
): boolean {
  const key = `${thread.environmentId}:${thread.id}`;
  const dep = dependencies?.get(key);
  if (dep && dep.activeNodes.length > 0) {
    return dep.activeNodes.every((node) => node.kind === "subagent" || node.kind === "thread_wait");
  }
  const childWork = delegation?.get(key)?.working.length ?? runningSubagents?.get(key) ?? 0;
  const ownWait = threadDependencyWait(thread);
  if (childWork > 0 && (ownWait === null || ownWait === "Waiting for subagents")) return true;
  if (thread.activeWork?.waitThreadId || thread.source?.activeWork?.waitThreadId) return true;
  if (ownWait === "Waiting for subagents") return true;
  if (ownWait === null && root?.descendantWorking) return true;
  return false;
}

/** "2 working", "1 waiting on threads" or "2 waiting": what moves in Working and Waiting. */
const movingFigures = (
  working: number,
  waitingOnWork: number,
  allWaitingOnThreads: boolean,
): string[] => [
  ...(working > 0 ? [`${working} working`] : []),
  ...(waitingOnWork > 0
    ? [`${waitingOnWork} ${allWaitingOnThreads ? "waiting on threads" : "waiting"}`]
    : []),
];

export function waitingCount(
  threads: readonly EnvironmentThreadShell[],
  unreachable?: ReadonlySet<string>,
  nowMs?: number,
): number {
  return threads.filter(
    (thread) =>
      projectThreadGroup(thread, unreachable?.has(thread.environmentId) ?? false, { nowMs }) ===
      "Needs you",
  ).length;
}

/** The Threads pane's header line: what needs the person, then what is moving. */
export function threadsSummary(
  threads: readonly EnvironmentThreadShell[],
  /** Workers this project runs on other machines, which are not threads here. */
  remoteWorkers = 0,
  unreachable?: ReadonlySet<string>,
  runningSubagents?: ReadonlyMap<string, number>,
  attention?: ProjectAttention,
  /** A check's project: what it asks stays listed, but is not counted as waiting on the person. */
  unattended = false,
  /** The machine the list is narrowed to, and how many of the waiting it still shows. */
  shown?: { readonly count: number; readonly label: string },
  /** Each listed thread's direct children, so the count agrees with the Working and Waiting groups. */
  delegation?: ReadonlyMap<string, ThreadDelegationState>,
  /** Multi-hop dependency graph per `environmentId:threadId`. */
  dependencies?: ReadonlyMap<string, ThreadDependencySummary>,
  /** Current timestamp (ms) for evaluating lifecycle receipt currency. */
  nowMs?: number,
): string {
  const summarizeThreads = (
    list: readonly EnvironmentThreadShell[],
    rootLookup: (t: EnvironmentThreadShell) => AttentionRoot | undefined,
  ) => {
    let working = 0;
    let waiting = 0;
    let threadOnlyWaits = 0;
    for (const thread of list) {
      const key = `${thread.environmentId}:${thread.id}`;
      const root = rootLookup(thread);
      const group = classifyCanonicalThreadStatus({
        thread,
        hostOffline: unreachable?.has(thread.environmentId) ?? false,
        attentionRoot: root,
        delegation: delegation?.get(key),
        runningSubagents: runningSubagents?.get(key),
        dependencies: dependencies?.get(key),
        nowMs,
      }).group;
      if (group === "Working") working += 1;
      else if (group === "Waiting") {
        waiting += 1;
        if (isThreadOnlyWait(thread, delegation, runningSubagents, dependencies, root)) {
          threadOnlyWaits += 1;
        }
      }
    }
    return { working, waiting, allWaitingOnThreads: waiting > 0 && threadOnlyWaits === waiting };
  };

  // The coordinator is not a row, so counting it would say more than the list shows.
  const attentionCounts = (() => {
    if (!attention) return null;
    let working = 0;
    let waiting = 0;
    let threadOnlyWaits = 0;
    let sawWorkingRoot = false;
    for (const root of attention.roots) {
      if (root.coordinator || root.actions.length > 0) continue;
      if (root.working) sawWorkingRoot = true;
      const thread = root.thread as EnvironmentThreadShell | undefined;
      if (thread) {
        const key = `${thread.environmentId}:${thread.id}`;
        const group = classifyCanonicalThreadStatus({
          thread,
          hostOffline: unreachable?.has(thread.environmentId) ?? false,
          attentionRoot: root,
          delegation: delegation?.get(key),
          runningSubagents: runningSubagents?.get(key),
          dependencies: dependencies?.get(key),
          nowMs,
        }).group;
        if (group === "Working") working += 1;
        else if (group === "Waiting") {
          waiting += 1;
          if (isThreadOnlyWait(thread, delegation, runningSubagents, dependencies, root)) {
            threadOnlyWaits += 1;
          }
        }
      } else if (root.working) {
        working += 1;
      } else if (root.waits?.length) {
        waiting += 1;
      } else if (root.descendantWorking) {
        waiting += 1;
        threadOnlyWaits += 1;
      }
    }
    if (!sawWorkingRoot && attention.working > 0 && threads.length === 0) {
      working += attention.working;
    }
    return { working, waiting, allWaitingOnThreads: waiting > 0 && threadOnlyWaits === waiting };
  })();
  const workingCount = attentionCounts?.working ?? 0;
  const waitingCountWork = attentionCounts?.waiting ?? 0;
  const allWaitingOnThreads = attentionCounts?.allWaitingOnThreads ?? false;

  if (unattended) {
    const figures = movingFigures(workingCount, waitingCountWork, allWaitingOnThreads);
    return `Automated project. Nothing here alerts you.${figures.length ? ` ${figures.join(", ")}.` : ""}`;
  }
  const coordinatorCount =
    attention?.roots.filter((root) => root.coordinator && root.actions.length > 0).length ?? 0;
  const countedScope =
    coordinatorCount > 0 && attention
      ? ` (${coordinatorCount} coordinator${coordinatorCount === 1 ? "" : "s"}${attention.count > coordinatorCount ? `, ${attention.count - coordinatorCount} worker${attention.count - coordinatorCount === 1 ? "" : "s"}` : ""})`
      : "";
  // The count stays the whole project's, so it matches the badge; a narrowed list says its share.
  const shownScope =
    shown && attention && attention.count > 0 && shown.count < attention.count
      ? `, ${shown.count} on ${shown.label}`
      : "";
  // Items another machine's app alerts for are listed here but not counted, so the
  // list never shows more than the header accounts for.
  const elsewhere = attention?.elsewhere ?? 0;
  const elsewhereScope = elsewhere > 0 ? `, ${elsewhere} more alerting on another machine` : "";
  if (attention)
    return `${attention.complete && attention.count === 0 ? "Nothing needs you" : attention.label}${countedScope}${shownScope}${elsewhereScope}${movingFigures(
      workingCount,
      waitingCountWork,
      allWaitingOnThreads,
    )
      .map((figure) => ` · ${figure}`)
      .join("")}${attention.staleCount > 0 ? ` · ${attention.staleCount} last observed` : ""}.`;
  const waiting = waitingCount(threads, unreachable, nowMs);
  const listedCounts = summarizeThreads(threads, () => undefined);
  if (threads.length === 0)
    return remoteWorkers > 0
      ? `${remoteWorkers === 1 ? "One worker runs" : `${remoteWorkers} workers run`} on another machine.`
      : "No threads yet. Ask the coordinator to start one.";
  const parts = [
    waiting === 0
      ? unreachable?.size
        ? "Some machines can't be reached"
        : "Nothing needs you"
      : waiting === 1
        ? "1 thread needs you"
        : `${waiting} threads need you`,
    ...movingFigures(listedCounts.working, listedCounts.waiting, listedCounts.allWaitingOnThreads),
  ].filter((part): part is string => part !== null);
  return `${parts.join(" · ")}.`;
}

/**
 * What a filtered Threads list leaves out of the project's waiting count, so the
 * header can say where the rest wait and offer to list them. The count stays the
 * project's (it matches the badge); this names the difference. Null when the list
 * shows everything that waits.
 */
export function hiddenWaiting(input: {
  /** The project's waiting count, as the badge and header say it. */
  readonly total: number;
  /** How many of them the filtered list and header still show. */
  readonly shown: number;
  /** Waiting threads the filters hide, by the machine they run on. */
  readonly byMachine: ReadonlyMap<string, number>;
  readonly machineLabel: (machineId: string) => string;
  /** Only the machine filter is on, so whatever it hides runs on another machine. */
  readonly machineOnly: boolean;
}): { readonly count: number; readonly text: string } | null {
  const count = input.total - input.shown;
  if (count <= 0) return null;
  const machines = [...input.byMachine].filter(([, waiting]) => waiting > 0);
  const named = machines.reduce((sum, [, waiting]) => sum + waiting, 0);
  // Every hidden item is accounted for by machine, so the header can say where.
  if (named >= count && machines.length === 1)
    return { count, text: `${count} more on ${input.machineLabel(machines[0]![0])}` };
  if (named >= count && machines.length > 1)
    return {
      count,
      text: input.machineOnly
        ? `${count} more on other machines`
        : `${count} more hidden by filters`,
    };
  // Something counted is not a row of this list; say so rather than guess a machine.
  return { count, text: `${count} more not in this list` };
}

const ATTENTION_WORDS = {
  input: "Answer needed",
  message: "Reply needed",
  signin: "Sign-in needed",
  held: "Queue held",
  plan: "Plan ready",
  approval: "Approval requested",
  limit: "Usage limit reached",
} as const;

/** What an attention action asks of the person, in the rows' own words. */
export const attentionActionWord = (reason: keyof typeof ATTENTION_WORDS): string =>
  ATTENTION_WORDS[reason];

/**
 * What a row says when the project's attention, not the thread itself, puts it
 * under Needs you: a subagent asks something, so the row names that one, or
 * counts them. Null when the thread's own status word already says it.
 */
export function threadAttentionWord(
  thread: EnvironmentThreadShell,
  attention?: ProjectAttention,
): string | null {
  const root = attentionRootOf(attention, thread);
  if (root && !root.working && !root.actions.length && root.waits?.length)
    return root.waits.join(" · ");
  if (!root || root.actions.some((action) => action.threadId === thread.id)) return null;
  const [first, ...rest] = root.actions;
  if (!first) return null;
  if (rest.length > 0) return `${root.actions.length} subagents need your input`;
  return `${attentionActionWord(first.reason)} · ${first.title || "subagent"}`;
}

/**
 * The subagent a row opens when only subagents put it under Needs you: the
 * first to ask, so its card is on screen. Null when the thread asks itself.
 */
export function threadAttentionOpenTarget(
  thread: EnvironmentThreadShell,
  attention?: ProjectAttention,
): EnvironmentThreadShell["id"] | null {
  const root = attentionRootOf(attention, thread);
  if (!root || root.actions.some((action) => action.threadId === thread.id)) return null;
  const first = root.actions[0];
  // The pane opens a subagent beside its parent only on the parent's machine.
  return first && first.environmentId === thread.environmentId
    ? (first.threadId as EnvironmentThreadShell["id"])
    : null;
}

/** Groups a person has dealt with stay folded until they ask for them. */
export const THREAD_GROUPS_FOLDED_BY_DEFAULT: readonly ProjectThreadGroup[] = ["Resolved"];

export type ThreadTone =
  | "waiting"
  /** A usage limit stopped the turn: it needs the person, but asks no question. */
  | "limited"
  /** Messages wait in a held queue: nothing runs, but nobody is asked anything. */
  | "held"
  | "working"
  | "background"
  | "failed"
  | "resolved"
  | "idle"
  | "unknown";

/** Tones a list row marks with a dot; a quiet thread stays unmarked. */
export const threadToneShowsDot = (tone: ThreadTone): boolean =>
  tone !== "idle" && tone !== "resolved";

/** What a row's status dot says; failed is called out so it is not read as a question. */
export function threadTone(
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
): ThreadTone {
  const canonical = classifyCanonicalThreadStatus({
    thread,
    hostOffline,
    lead: context.lead,
    coordinatorThreadId: context.coordinatorThreadId,
    attentionRoot: context.attentionRoot,
    delegation: context.delegation,
    runningSubagents: context.runningSubagents,
    dependencies: context.dependencies,
    nowMs: context.nowMs,
  });
  if (canonical.group === "Resolved") return "resolved";
  if (canonical.group === "Unknown" || hostOffline) return "unknown";
  if (canonical.group === "Needs you") {
    return resolveSidebarThreadStatus(thread) === "limited" ? "limited" : "waiting";
  }
  if (canonical.group === "Working") return "working";
  if (canonical.group === "Waiting") return "background";
  if (canonical.group === "Failed") {
    return canonical.idleReason?.kind === "limited" ? "idle" : "failed";
  }
  if (canonical.group === "Stopped") {
    return canonical.idleReason?.kind === "held" ? "held" : "idle";
  }
  return "idle";
}

const DELEGATION_TONES: Record<ThreadDelegationKind, ThreadTone> = {
  waiting: "background",
  stalled: "failed",
  unread: "idle",
};
const DELEGATION_TIPS: Record<ThreadDelegationKind, string> = {
  waiting: "Waiting on",
  stalled: "Stalled",
  unread: "Results not read",
};

/**
 * What a row says while its own run is over and its children are what is
 * left: waiting on threads, stalled, or results not read, with the threads
 * named for its hover. Null when something outranks it: a question for the
 * person (its own or a subagent's), a failed run, a limit or a held queue.
 * A result not read never covers the thread's own wait.
 */
export function threadDelegationRow(
  thread: EnvironmentThreadShell,
  state: ThreadDelegationState | undefined,
  ownTone: ThreadTone,
  attention?: ProjectAttention,
  /** The pane's wording (paneWords): "thread" reads "topic" in the personal assistant. */
  say: (text: string) => string = (text) => text,
): { readonly word: string; readonly tone: ThreadTone; readonly tip: string | null } | null {
  if (
    ownTone !== "idle" &&
    ownTone !== "background" &&
    ownTone !== "working" &&
    !(ownTone === "failed" && thread.runtime?.status !== "failed")
  )
    return null;
  const root = attentionRootOf(attention, thread);
  if (root?.actions.length) return null;
  const words = threadDelegationWords(thread, state ?? NO_THREAD_DELEGATION);
  if (words === null || (words.kind === "unread" && ownTone !== "idle")) return null;
  // A count is the app's own words; a label that names a thread keeps its title as it is.
  const counted = words.kind === "waiting" || words.threads.length > 1;
  return {
    word: counted ? say(words.label) : words.label,
    tone: DELEGATION_TONES[words.kind],
    tip: words.names === null ? null : `${DELEGATION_TIPS[words.kind]}: ${words.names}`,
  };
}

/**
 * What a list row leads with beyond its own status: its children's state
 * (threadDelegationRow), else a subagent's question or wait from the
 * project's attention (threadAttentionWord), and the tone that goes with it.
 */
export function threadRowLead(
  thread: EnvironmentThreadShell,
  ownTone: ThreadTone,
  group: ThreadPaneGroup["group"],
  delegation: ReadonlyMap<string, ThreadDelegationState> | undefined,
  attention?: ProjectAttention,
  say?: (text: string) => string,
  dependencies?: ReadonlyMap<string, ThreadDependencySummary>,
): {
  readonly word: string | null;
  readonly tone: ThreadTone;
  readonly tip: string | null;
  /** What a screen reader says for the row's state when the tone's own label would mislead. */
  readonly spoken: string | null;
} {
  const key = `${thread.environmentId}:${thread.id}`;
  const state = delegation?.get(key);
  const delegated = threadDelegationRow(thread, state, ownTone, attention, say);
  // "Stalled" takes the failed tone, whose label says "Run failed"; say the word.
  if (delegated) return { ...delegated, spoken: delegated.word };
  const depSummary = dependencies?.get(key);
  if (
    group === "Waiting" &&
    depSummary?.summaryLabel &&
    ownTone !== "failed" &&
    ownTone !== "held"
  ) {
    return {
      word: depSummary.summaryLabel,
      tone: "background",
      tip: depSummary.activeNodes.map((node) => node.label).join(" → "),
      spoken: depSummary.summaryLabel,
    };
  }
  const word = threadAttentionWord(thread, attention);
  const tone = word
    ? group === "Working" || group === "Waiting"
      ? "background"
      : "waiting"
    : ownTone;
  return { word, tone, tip: null, spoken: null };
}

/** "Reply needed · Do you accept this plan?": what the person must do, then what about. */
const withAsk = (word: string, ask: string | null | undefined): string =>
  ask ? `${word} · ${ask}` : word;

/**
 * The word a row leads its second line with when the thread wants something
 * or is busy; a quiet thread says nothing and lets its model speak.
 */
export function threadStatusWord(
  thread: EnvironmentThreadShell,
  hostOffline = false,
  /** Why the host is down, so a busy machine's row does not say "offline". */
  hostReach?: MachineReachState,
  /** The fleet says the host's address now answers as a different Persi. */
  hostIdentityMismatch = false,
  /** Why the host is out of reach beyond its reach state ("Needs sign-in"). */
  hostNote: HostDownNote | null = null,
  context: {
    readonly lead?: EnvironmentThreadShell | undefined;
    readonly coordinatorThreadId?: string | null;
    readonly attentionRoot?: AttentionRoot | undefined;
    readonly delegation?: ThreadDelegationState | undefined;
    readonly runningSubagents?: number | undefined;
    readonly dependencies?: ThreadDependencySummary | undefined;
    readonly nowMs?: number | undefined;
  } = {},
): string | null {
  const canonical = classifyCanonicalThreadStatus({
    thread,
    hostOffline,
    lead: context.lead,
    coordinatorThreadId: context.coordinatorThreadId,
    attentionRoot: context.attentionRoot,
    delegation: context.delegation,
    runningSubagents: context.runningSubagents,
    dependencies: context.dependencies,
    nowMs: context.nowMs,
  });
  if (canonical.group === "Resolved") return null;
  if (
    hostOffline ||
    context.attentionRoot?.freshness === "offline" ||
    context.attentionRoot?.freshness === "unauthorized"
  ) {
    return hostDownWord(hostReach, hostIdentityMismatch, hostNote);
  }
  if (canonical.group === "Unknown") {
    return canonical.label;
  }
  const status = resolveSidebarThreadStatus(thread, { nowMs: context.nowMs });
  if (thread.hasPendingApprovals && thread.source?.pendingRuntimeRequest !== null)
    return approvalWaitLabel(thread);
  if (thread.hasPendingUserInput && thread.source?.pendingRuntimeRequest !== null)
    return withAsk("Answer needed", thread.source?.pendingRuntimeRequest?.prompt);
  if (canonical.group === "Needs you") {
    if (status === "limited") return "Usage limit reached";
    const blocker = threadBlocker(thread);
    if (blocker !== null) return withAsk("Reply needed", blockerAsk(blocker));
    if (canonical.rootCause) return withAsk("Needs you", canonical.rootCause);
    return thread.hasActionableProposedPlan ? "Plan ready" : "Needs you";
  }
  if (canonical.group === "Waiting") {
    return canonical.waitLabel ?? threadDependencyWait(thread) ?? "Waiting for background work";
  }
  if (canonical.group === "Working") return "Working";
  if (canonical.group === "Failed" || canonical.group === "Stopped") {
    return canonical.label;
  }
  if (canonical.group === "Planned") {
    return canonical.state === "paused" ? canonical.label : null;
  }
  if (canonical.group === "Finished") {
    if (canonical.readyToResolve || canonical.idleReason?.kind === "unread_results") {
      return canonical.label;
    }
    return null;
  }
  return null;
}

/**
 * Why a failed run failed, short enough for a row's hover: expired sign-in and
 * out-of-memory crashes say what happened and what to do, anything else is the
 * host's first sentence. Null when it gave none.
 */
export function runFailureReason(lastError: string | null | undefined): string | null {
  return formatRunFailureReason(lastError);
}

export const THREAD_TONE_LABELS: Record<ThreadTone, string> = {
  waiting: "Needs you",
  limited: "Usage limit reached",
  held: "Queue held",
  working: "Working",
  background: "Waiting for background work",
  failed: "Run failed",
  resolved: "Resolved",
  idle: "Idle",
  unknown: "Status unknown",
};

/**
 * useNowMinute hands out UTC wall time with no zone ("2026-10-10T15:47"), which
 * Date.parse would read as local time and shift every age by the UTC offset.
 */
export function nowFromMinute(minute: string): number {
  return Date.parse(`${minute}:00.000Z`);
}

/** "now", "5m", "3h", "2d", "4w": short enough for a list row's last column. */
export function compactAge(iso: string, now: number): string {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return "";
  const seconds = Math.max(0, Math.round((now - time) / 1000));
  if (seconds < 60) return "now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  if (days < 60) return `${Math.floor(days / 7)}w`;
  return `${Math.floor(days / 30)}mo`;
}
