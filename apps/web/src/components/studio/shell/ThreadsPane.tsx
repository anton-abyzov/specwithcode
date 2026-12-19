import {
  needsYouLabel,
  type ProjectAttention,
} from "@specweave-studio/client-runtime/state/projectAttention";
import type { DesignSummary, EnvironmentId, ThreadId } from "@specweave-studio/contracts";
import type { StudioFleetRemoteWorker } from "@specweave-studio/contracts/studioFleet";
import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";
import {
  buildThreadDependencyGraph,
  classifyCanonicalThreadStatus,
  resolveIdleReason,
  type CanonicalThreadStatus,
  type DependencyNodeStatus,
  type ThreadDependencyNode,
  type ThreadDependencySummary,
} from "@specweave-studio/client-runtime/state/thread-status-engine";
import { scopeThreadRef, scopedThreadKey } from "@specweave-studio/client-runtime/environment";
import type { AttentionReason } from "@specweave-studio/shared/projectAttention";
import { resolveThreadCurrentPullRequestLink } from "@specweave-studio/shared/threadPullRequests";
import { useRouter } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import {
  ChartGanttIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  GaugeIcon,
  LaptopIcon,
  ListChecksIcon,
  ListFilterIcon,
  ListIcon,
  PaletteIcon,
  RotateCcwIcon,
  SearchIcon,
  SlidersVerticalIcon,
  WifiOffIcon,
  XIcon,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";

import { useLocalStorage } from "../../../hooks/useLocalStorage";
import { PULL_REQUEST_STATE_PRESENTATION } from "../../pullRequest/pullRequestIcons";
import { useLifecycleNow } from "../../../hooks/useLifecycleNow";
import { sessionStateSince } from "../../../studio/overviewModel";
import { threadAttentionNote } from "../../../studio/projectWorkspaceModel";
import { paneWords, withPinnedTopics } from "../../../studio/assistantTerms";
import { threadLocation } from "../../../studio/threadLocation";
import { paneAsks } from "../../../studio/threadsPaneAsks";
import { ThreadsPaneAskPills } from "./ThreadsPaneAskPills";
import { ThreadsPaneSummary } from "./ThreadsPaneSummary";
import { ThreadDependencyTimeline } from "./ThreadDependencyTimeline";
import { remoteWorkerCardStatus } from "../../../studio/remoteWorkerCards";
import {
  machineColumnCh,
  machineColumnLabel,
  machineFilterOptions,
  mergeMachineFilterOptions,
} from "../../../studio/threadMachineFilter";
import {
  agentChoices,
  machineChoices,
  threadMatchesPaneFilters,
  type ThreadPaneFacts,
} from "../../../studio/threadPaneFilters";
import { useMachineNicknames } from "../../../studio/machineNickname";
import { useMachineIdentities } from "../../../studio/machineIdentity";
import { type ListedDelegation, withRunningSubagents } from "../../../studio/threadSubagents";
import { useEnvironments, usePrimaryEnvironmentId } from "../../../state/environments";
import {
  buildThreadPaneGroups,
  threadToneShowsDot,
  compactAge,
  modelLabel,
  THREAD_GROUP_PAGE,
  THREAD_GROUP_PAGE_STEP,
  type ThreadPaneGroup,
  THREAD_GROUPS_FOLDED_BY_DEFAULT,
  THREAD_SORT_LABELS,
  THREAD_SORTS,
  THREAD_TONE_LABELS,
  hiddenWaiting,
  threadRowLead,
  threadAttentionOpenTarget,
  threadsSummary,
  threadStatusWord,
  threadTone,
  type ThreadSort,
  threadGroupHeading,
} from "../../../studio/shellModel";
import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuSeparator,
  MenuTrigger,
} from "../../ui/menu";
import { Button } from "../../ui/button";
import { toastManager } from "../../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";
import { ModelBadgeMark, ThreadModelBadge, useProviderEntriesByEnvironment } from "./ModelBadge";
import { PlanProgressChip } from "../PlanProgressChip";
import { compactThreadPlan } from "../../../studio/threadPlanProgress";
import { useProjectThreadIncrementProgress } from "../../../studio/useThreadIncrementProgress";
import { useSidebarThreadPlans } from "../../sidebar/SidebarPlanProgress";
import { ProjectPaneBar, type ProjectPaneBarProps } from "./ProjectPaneBar";
import { Tip } from "./Tip";
import type { ResolveNotice } from "../../../studio/projectThreadResolution";
import { ThreadRowRequests } from "./ThreadRowRequests";
import { ThreadUnpinButton, threadRowMenuHandlers } from "./threadRowMenu";
import { UnplannedThreadChip, UnplannedThreadsFilter } from "./UnplannedThreads";
import { useUnplannedNotice } from "../../../studio/unplannedNotice";
import { HandoffRowAction, HandoffRowBadge } from "../../handoff/HandoffBadge";
import { designRoute } from "../../design/gallery/designLinks";
import { SignedOutBanner } from "./SignedOutBanner";
import {
  FinderDictationButton,
  FinderDictationStatus,
  useFinderDictation,
} from "../../FinderDictation";
import { finderThreadKey } from "../../finderSearch";
import { useFinderThreadKeys } from "../../useFinderThreadKeys";
import { useTx } from "../../../i18n";
import type { ProviderInstanceEntry } from "../../../providerInstances";
import {
  useHostReachStates,
  useHostDownNotes,
  useIdentityMismatchedHosts,
  useUnreachableHosts,
} from "../../../studio/unreachableHosts";

const SORT_STORAGE_KEY = "studio:project-threads-sort:v1";
const SortSchema = Schema.Literals(THREAD_SORTS);
const FOLDED_STORAGE_KEY = "studio:project-threads-folded:v1";
const FoldedSchema = Schema.Array(Schema.String);
const VIEW_STORAGE_KEY = "studio:project-threads-view:v1";
const ViewSchema = Schema.Literals(["list", "timeline"]);
type ThreadsPaneView = typeof ViewSchema.Type;

function depNodeDotTone(status: DependencyNodeStatus): string {
  switch (status) {
    case "working":
      return "working";
    case "waiting":
      return "background";
    case "needs_you":
      return "waiting";
    case "failed":
    case "stalled":
      return "failed";
    case "completed":
      return "resolved";
    case "unknown":
      return "unknown";
    case "stopped":
    case "paused":
    case "planned":
      return "idle";
  }
}

export function displayedDependencyNodes(dep: ThreadDependencySummary | undefined): {
  readonly nodes: readonly ThreadDependencyNode[];
  readonly chain: boolean;
  readonly overflow: number;
} {
  if (!dep || dep.activeNodes.length === 0) return { nodes: [], chain: false, overflow: 0 };
  if (dep.primaryChain.length > 1) {
    const displayedKeys = new Set(dep.primaryChain.map((node) => node.key));
    const overflow = dep.activeNodes.reduce(
      (count, node) => count + (displayedKeys.has(node.key) ? 0 : 1),
      0,
    );
    return {
      nodes: dep.primaryChain,
      chain: true,
      overflow,
    };
  }
  if (dep.primaryChain.length === 1 && dep.primaryChain[0]?.kind === "external_wait") {
    const primary = dep.primaryChain[0];
    const peerChild = dep.nodes.find(
      (node) => node.parentKey === primary.key && node.kind === "thread_wait",
    );
    if (peerChild) {
      const displayedKeys = new Set([primary.key, peerChild.key]);
      const overflow = dep.activeNodes.reduce(
        (count, node) => count + (displayedKeys.has(node.key) ? 0 : 1),
        0,
      );
      return {
        nodes: [primary, peerChild],
        chain: true,
        overflow,
      };
    }
  }
  const limit = 3;
  return {
    nodes: dep.activeNodes.slice(0, limit),
    chain: false,
    overflow: Math.max(0, dep.activeNodes.length - limit),
  };
}
// The machine each project's list is narrowed to, by `environmentId:projectId`.
const MACHINE_FILTER_STORAGE_KEY = "studio:project-threads-machine:v1";
const MachineFilterSchema = Schema.Record(Schema.String, Schema.String);
// The agent and open pull request filters, by the same key.
const PANE_FILTERS_STORAGE_KEY = "studio:project-threads-filters:v1";
const PaneFiltersSchema = Schema.Record(
  Schema.String,
  Schema.Struct({ agent: Schema.NullOr(Schema.String), openPullRequest: Schema.Boolean }),
);
type StoredPaneFilters = typeof PaneFiltersSchema.Type;
const NO_PANE_FILTERS = { agent: null, openPullRequest: false } as const;

/** The one pull request a row has room for: the open one, else the latest. */
function threadPullRequest(thread: EnvironmentThreadShell) {
  const link = resolveThreadCurrentPullRequestLink(thread.pullRequests);
  if (!link) return null;
  const state =
    link.snapshot?.state === "open" && link.snapshot.isDraft
      ? "draft"
      : (link.snapshot?.state ?? "open");
  return { number: link.number, state, ...PULL_REQUEST_STATE_PRESENTATION[state] };
}

export function ThreadsPane({
  findRef,
  threads: allThreads,
  query,
  onQueryChange: setQuery,
  findOpen,
  onFindOpenChange,
  bar,
  ...props
}: {
  environmentId: EnvironmentId;
  /** The project whose list this is; its machine filter is remembered under it. */
  projectId: string;
  /** Every host has answered, so a machine missing from the list is really gone. */
  threadsLoaded?: boolean;
  threads: readonly EnvironmentThreadShell[];
  /** All shells in the project (including subagents) for multi-hop dependency resolution. */
  allShells?: readonly EnvironmentThreadShell[];
  /** Coordinator thread ids so dependency graphs never treat a coordinator as a worker wait. */
  coordinatorIds?: ReadonlySet<string>;
  /** Precomputed multi-hop dependency summaries per `environmentId:threadId`. */
  dependencies?: ReadonlyMap<string, ThreadDependencySummary>;
  /** Working subagents per `environmentId:threadId`; they roll up into their thread's row. */
  runningSubagents?: ReadonlyMap<string, number>;
  /** What each thread's direct children do at a given time: waiting on, stalled, unread. */
  delegation?: ListedDelegation;
  attention?: ProjectAttention;
  /** A check's project: its summary counts nothing as waiting on the person. */
  unattended?: boolean | undefined;
  /** Opens where an attention action is answered, such as the coordinator's own page. */
  onOpenAction?: (id: ThreadId, environmentId: EnvironmentId, reason: AttentionReason) => void;
  canChange: boolean;
  findRef: RefObject<HTMLInputElement | null>;
  onOpen: (id: ThreadId, environmentId?: EnvironmentId) => void;
  canChangeThread?: (thread: EnvironmentThreadShell) => boolean;
  /**
   * Why a row's Resolve or Reopen cannot run from here, or null when it can. A thread resolves
   * on the machine that runs it, so this is not `canChangeThread`, which is about this machine.
   * Without it the row follows `canChangeThread`, then `canChange`.
   */
  resolveNotice?: (thread: EnvironmentThreadShell) => ResolveNotice | undefined;
  resolveBlockedReason?: (thread: EnvironmentThreadShell) => string | null;
  machineLabels?: ReadonlyMap<string, string>;
  onToggleResolved: (thread: EnvironmentThreadShell) => void;
  /** Opens a row's own thread menu; false when none opened, so the right-click keeps its default. */
  onThreadMenu?: (thread: EnvironmentThreadShell, position: { x: number; y: number }) => boolean;
  /** Unpins a pinned topic from its row. */
  onUnpin?: (thread: EnvironmentThreadShell) => void;
  /** Whether the thread's own machine lets this window unpin it; without it, `canChange`. */
  canUnpinThread?: (thread: EnvironmentThreadShell) => boolean;
  /** Above the groups, including remote worker cards that follow the filters. */
  renderNotice?: (scope: {
    readonly machineFilter: string | null;
    readonly hasMenuFilter: boolean;
  }) => ReactNode;
  /** Project artifacts stay visible across thread filters. */
  shelf?: ReactNode;
  /** Workers this project runs on other machines; they are not threads here. */
  remoteWorkerCount?: number;
  /** Active remote workers shown as cards above the groups; not represented in `threads`. */
  remoteWorkers?: readonly StudioFleetRemoteWorker[];
  /**
   * Every remote worker of the project, including ones whose thread already has a row here
   * (that row may be a stale cached copy that does not say it waits). Only the machine
   * chips' waiting dots read it; defaults to `remoteWorkers`.
   */
  waitingRemoteWorkers?: readonly StudioFleetRemoteWorker[];
  /** The project's design each agent thread is bound to, by thread id. */
  designsByThread?: ReadonlyMap<string, DesignSummary>;
  bar: ProjectPaneBarProps;
  /** The personal assistant says topics, and leads with its pinned ones. */
  personal?: boolean;
  /** First tasks to offer in place of the groups while the project has no threads. */
  starters?: ReactNode;
  /** The find field stays out of the way until asked for, as the sort menu does. */
  findOpen: boolean;
  onFindOpenChange: (open: boolean) => void;
  query: string;
  onQueryChange: (query: string) => void;
  /** Stop or continue every thread at once; absent where the person cannot change threads. */
  bulk?:
    | {
        readonly running: number;
        readonly interrupted: number;
        readonly busy: boolean;
        readonly onStopAll: () => void;
        readonly onContinueAll: () => void;
      }
    | undefined;
}) {
  const entriesByEnvironment = useProviderEntriesByEnvironment();
  const router = useRouter();
  const say = paneWords(props.personal);
  const tx = useTx();
  const now = useLifecycleNow(props.allShells ?? allThreads);
  const delegation = useMemo(() => props.delegation?.(now), [props.delegation, now]);
  const [sortBy, setSortBy] = useLocalStorage<ThreadSort, ThreadSort>(
    SORT_STORAGE_KEY,
    "activity",
    SortSchema,
  );
  const [folded, setFolded] = useLocalStorage<readonly string[], readonly string[]>(
    FOLDED_STORAGE_KEY,
    THREAD_GROUPS_FOLDED_BY_DEFAULT,
    FoldedSchema,
  );
  const [viewMode, setViewMode] = useLocalStorage<ThreadsPaneView, ThreadsPaneView>(
    VIEW_STORAGE_KEY,
    "list",
    ViewSchema,
  );
  const [idleTriage, setIdleTriage] = useState<"all" | "ready" | "unverified">("all");
  const setGroupFolded = (group: ThreadPaneGroup["group"], fold: boolean) =>
    setFolded((current) =>
      fold
        ? [...current.filter((name) => name !== group), group]
        : current.filter((name) => name !== group),
    );
  const findShown = findOpen || query !== "";
  // Voice and meaning: hiding the field turns the microphone off; the pane
  // keeps its groups and sort, and keeps threads the query reaches by meaning.
  const findDictation = useFinderDictation({
    inputRef: findRef,
    onChange: setQuery,
    open: findShown,
    scope: `threads-pane-find:${props.environmentId}`,
  });
  const findKeys = useFinderThreadKeys(allThreads, query);
  const findButtonRef = useRef<HTMLButtonElement>(null);
  const [limits, setLimits] = useState<Partial<Record<ThreadPaneGroup["group"], number>>>({});
  // With the project on one machine the composer already names it, so rows stay quiet.
  // Once it lives on several, every row names its own, so rows compare at a glance.
  const multiMachine =
    (props.machineLabels?.size ?? 0) > 1 ||
    Boolean(props.remoteWorkerCount) ||
    allThreads.some((thread) => thread.environmentId !== props.environmentId);
  const unreachable = useUnreachableHosts();
  const hostReach = useHostReachStates();
  const identityMismatched = useIdentityMismatchedHosts();
  const hostNotes = useHostDownNotes();
  const { environments } = useEnvironments();
  const nickname = useMachineNicknames();
  const machineIdentity = useMachineIdentities();
  // A row names where a thread lives and runs ("M4", "M4 → Minis") by nickname; the
  // tooltip keeps the host label. Machines this device reaches name themselves, and
  // project members fill in the ones it does not.
  const machineNames = useMemo(() => {
    const labels = new Map<string, string>();
    for (const environment of environments)
      labels.set(environment.environmentId, environment.label);
    for (const [environmentId, label] of props.machineLabels ?? [])
      if (label !== environmentId && !labels.has(environmentId)) labels.set(environmentId, label);
    const name = (environmentId: string, fallbackLabel?: string | null) => {
      const label = labels.get(environmentId) ?? fallbackLabel;
      const resolved = nickname(environmentId, label);
      return label || resolved !== environmentId ? resolved : "another machine";
    };
    return {
      name,
      fullName: (environmentId: string, fallbackLabel?: string | null) =>
        labels.get(environmentId) ?? fallbackLabel ?? name(environmentId),
    };
  }, [environments, props.machineLabels, nickname]);
  const locate = (thread: EnvironmentThreadShell) =>
    threadLocation({
      summary: thread.source,
      servingEnvironmentId: thread.environmentId,
      name: machineNames.name,
      fullName: machineNames.fullName,
      unreachable,
    });
  // Remote workers whose thread is not already in `allThreads` still run on another
  // machine, so they belong in the machine filter bar and counts without double-counting.
  const extraRemoteWorkers = useMemo(
    () =>
      (props.remoteWorkers ?? []).filter(
        (worker) =>
          worker.remoteThreadId === null ||
          !allThreads.some(
            (thread) =>
              thread.environmentId === worker.environmentId && thread.id === worker.remoteThreadId,
          ),
      ),
    [props.remoteWorkers, allThreads],
  );
  // Once threads or remote workers run on several machines, the list can be narrowed to one of them.
  const machineOptions = useMemo(
    () =>
      mergeMachineFilterOptions(
        machineFilterOptions(allThreads, (thread) => {
          const location = threadLocation({
            summary: thread.source,
            servingEnvironmentId: thread.environmentId,
            name: machineNames.name,
            fullName: machineNames.fullName,
            unreachable,
          });
          return {
            machineId: location.executionMachineId,
            label: location.label.split(" → ").at(-1)!,
          };
        }),
        (props.remoteWorkers ?? []).map((worker) => ({
          machineId: worker.environmentId,
          label: machineNames.name(worker.environmentId, worker.machineLabel),
        })),
      ),
    [allThreads, props.remoteWorkers, machineNames, unreachable],
  );
  const filterKey = `${props.environmentId}:${props.projectId}`;
  const [machineFilters, setMachineFilters] = useLocalStorage<
    Readonly<Record<string, string>>,
    Readonly<Record<string, string>>
  >(MACHINE_FILTER_STORAGE_KEY, {}, MachineFilterSchema);
  const storedFilter = machineFilters[filterKey] ?? null;
  // With one machine left there is no row to undo it from, and nothing to narrow.
  const machineFilter =
    machineOptions.length > 1 && machineOptions.some((option) => option.machineId === storedFilter)
      ? storedFilter
      : null;
  const setMachineFilter = (machineId: string | null) =>
    setMachineFilters((current) => {
      const { [filterKey]: _dropped, ...rest } = current;
      return machineId === null ? rest : { ...rest, [filterKey]: machineId };
    });
  // Once every host has answered, a machine with no thread left lets the filter go for
  // good, so a thread that comes back there later is not hidden unasked.
  const staleFilter = storedFilter !== null && machineFilter === null && props.threadsLoaded;
  useEffect(() => {
    if (!staleFilter) return;
    setMachineFilters((current) => {
      const { [filterKey]: _dropped, ...rest } = current;
      return rest;
    });
  }, [staleFilter, filterKey]);
  const [paneFilters, setPaneFilters] = useLocalStorage<StoredPaneFilters, StoredPaneFilters>(
    PANE_FILTERS_STORAGE_KEY,
    {},
    PaneFiltersSchema,
  );
  const storedPaneFilters = paneFilters[filterKey] ?? NO_PANE_FILTERS;
  const updatePaneFilters = (change: Partial<(typeof paneFilters)[string]>) =>
    setPaneFilters((current) => {
      const { [filterKey]: previous = NO_PANE_FILTERS, ...rest } = current;
      const next = { ...previous, ...change };
      return next.agent === null && !next.openPullRequest ? rest : { ...rest, [filterKey]: next };
    });
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  // What the filters read about a thread, by the key its row uses.
  const threadFacts = useMemo(() => {
    const facts = new Map<string, ThreadPaneFacts>();
    for (const thread of allThreads) {
      const current = thread.modelIdentity?.current ?? thread.modelSelection;
      const pullRequest = threadPullRequest(thread);
      facts.set(`${thread.environmentId}:${thread.id}`, {
        machine: threadLocation({
          summary: thread.source,
          servingEnvironmentId: thread.environmentId,
          name: machineNames.name,
          unreachable,
        }).executionMachineId,
        agent: modelLabel(
          entriesByEnvironment.get(thread.environmentId)?.get(current.instanceId) ?? null,
          current.instanceId,
          current.model,
        ).provider,
        openPullRequest: pullRequest?.state === "open" || pullRequest?.state === "draft",
        open: thread.archivedAt === null && thread.settledOverride !== "settled",
      });
    }
    return facts;
  }, [allThreads, machineNames, unreachable, entriesByEnvironment]);
  // Each agent's mark for the Agent filter: the instance of the first thread that names it.
  const agentMarks = useMemo(() => {
    const marks = new Map<
      string,
      { readonly entry: ProviderInstanceEntry | null; readonly instanceId: string }
    >();
    for (const thread of allThreads) {
      const current = thread.modelIdentity?.current ?? thread.modelSelection;
      const entry = entriesByEnvironment.get(thread.environmentId)?.get(current.instanceId) ?? null;
      const agent = modelLabel(entry, current.instanceId, current.model).provider;
      if (!marks.has(agent)) marks.set(agent, { entry, instanceId: current.instanceId });
    }
    return marks;
  }, [allThreads, entriesByEnvironment]);
  const agentMark = (agent: string) => {
    const mark = agentMarks.get(agent);
    return mark === undefined ? null : (
      <ModelBadgeMark entry={mark.entry} instanceId={mark.instanceId} provider={agent} />
    );
  };
  const allFacts = useMemo(
    () => [
      ...threadFacts.values(),
      ...extraRemoteWorkers.map((worker): ThreadPaneFacts => ({
        machine: worker.environmentId,
        agent: "",
        openPullRequest: false,
        open: true,
      })),
    ],
    [threadFacts, extraRemoteWorkers],
  );
  const anyOpenPullRequest = allFacts.some((facts) => facts.openPullRequest);
  // An agent no thread uses any more lets go, as a machine does, so nothing stays hidden by it.
  const agentKnown = allFacts.some((facts) => facts.agent === storedPaneFilters.agent);
  const agentFilter = agentKnown ? storedPaneFilters.agent : null;
  // Names need each host's provider list too; before it arrives a thread can read differently.
  const agentNamesLoaded = allThreads.every((thread) =>
    entriesByEnvironment.has(thread.environmentId),
  );
  const staleAgent =
    storedPaneFilters.agent !== null &&
    agentFilter === null &&
    props.threadsLoaded &&
    agentNamesLoaded;
  useEffect(() => {
    if (!staleAgent) return;
    updatePaneFilters({ agent: null });
  }, [staleAgent, filterKey]);
  const openPullRequestOnly = storedPaneFilters.openPullRequest;
  const filters = {
    machine: machineFilter,
    agent: agentFilter,
    openPullRequest: openPullRequestOnly,
  };
  const machineRow = machineChoices(machineOptions, allFacts, filters, primaryEnvironmentId);
  const agentRow = agentChoices(allFacts, filters);
  const offerAgents = agentRow.length > 1 || agentFilter !== null;
  const offerPullRequests = anyOpenPullRequest || openPullRequestOnly;
  const activeMenuFilters = (agentFilter === null ? 0 : 1) + (openPullRequestOnly ? 1 : 0);
  const anyFilter = machineFilter !== null || activeMenuFilters > 0;
  const clearFilters = () => {
    setMachineFilter(null);
    updatePaneFilters(NO_PANE_FILTERS);
  };
  // Sized by what the rows show, so "→ Minis" fits as well as "M4".
  const machineCh = machineColumnCh(
    allThreads.flatMap((thread) => {
      const location = locate(thread);
      return multiMachine || location.moved ? [machineColumnLabel(location)] : [];
    }),
  );
  const {
    progress: incrementProgress,
    unplanned,
    answered: unplannedAnswered,
  } = useProjectThreadIncrementProgress(props.environmentId, allThreads);
  const isUnplanned = (thread: EnvironmentThreadShell) =>
    thread.environmentId === props.environmentId && unplanned.has(thread.id);
  // A thread on another machine works on an increment there: its progress is
  // read from that machine with one query per machine and project, the way
  // the sidebar reads its own rows.
  const threadsElsewhere = useMemo(
    () => allThreads.filter((thread) => thread.environmentId !== props.environmentId),
    [allThreads, props.environmentId],
  );
  const { plans: plansElsewhere, loaders: planLoadersElsewhere } =
    useSidebarThreadPlans(threadsElsewhere);
  // Increments are recommended, not required. Dismissing the notice acknowledges
  // the threads it counts, and it comes back only for a thread it has not
  // counted; the sort menu switch turns the notice and the row chips off for good.
  const {
    shown: unplannedNoticeShown,
    setShown: setUnplannedNoticeShown,
    fresh: freshUnplanned,
    dismiss: dismissUnplanned,
  } = useUnplannedNotice(
    props.environmentId,
    allThreads.find((thread) => thread.environmentId === props.environmentId)?.projectId,
    unplanned,
  );
  const unplannedCount = allThreads.filter(
    (thread) => isUnplanned(thread) && freshUnplanned.has(thread.id),
  ).length;
  const [blockedClick, setBlockedClick] = useState<string | null>(null);
  const [unplannedOnly, setUnplannedOnly] = useState(false);
  // The filter lets go by itself once nothing is left to count (linked, cleared,
  // dismissed in another window or switched off), so a later unplanned thread
  // never narrows the list unasked. A read still in flight for a changed thread
  // list, one that failed before any answer, or a session that is refreshing
  // counts nothing yet, so only an answered read lets it go.
  if (unplannedOnly && unplannedAnswered && unplannedCount === 0) setUnplannedOnly(false);
  const showUnplannedOnly = unplannedOnly && unplannedCount > 0;
  // Multi-hop dependency graph (peer waits, subagents, workflows, PR watches, background tasks).
  const dependencies = useMemo(
    () =>
      props.dependencies ??
      buildThreadDependencyGraph({
        roots: allThreads,
        shells: props.allShells ?? allThreads,
        coordinatorIds: props.coordinatorIds,
        unreachable,
        nowMs: now,
      }),
    [props.dependencies, allThreads, props.allShells, props.coordinatorIds, unreachable, now],
  );
  // The list and the hidden waiting counts use the same unfiltered ordering.
  const grouped = useMemo(
    () =>
      buildThreadPaneGroups(
        allThreads,
        sortBy,
        "",
        props.runningSubagents,
        unreachable,
        props.attention,
        delegation,
        dependencies,
        now,
      ),
    [
      allThreads,
      sortBy,
      props.runningSubagents,
      unreachable,
      props.attention,
      delegation,
      dependencies,
      now,
    ],
  );
  const groups = useMemo(() => {
    const built = findKeys
      ? grouped.map((entry) => ({
          ...entry,
          threads: entry.threads.filter((thread) =>
            findKeys.has(finderThreadKey(thread.environmentId, thread.id)),
          ),
        }))
      : grouped;
    const unplannedShown = showUnplannedOnly
      ? built.map((entry) => ({
          ...entry,
          threads: entry.threads.filter(
            (thread) =>
              thread.environmentId === props.environmentId && freshUnplanned.has(thread.id),
          ),
        }))
      : built;
    return props.personal ? withPinnedTopics(unplannedShown) : unplannedShown;
  }, [props.personal, grouped, findKeys, props.environmentId, showUnplannedOnly, freshUnplanned]);
  // A thread waiting on the person marks its machine while the filters keep it off the
  // list. Searching does not count: the find field is in view and says what it hides.
  const machinesWaiting = useMemo(() => {
    const waiting = new Map<string, number>();
    if (props.unattended) return waiting;
    const needsYouThreads = grouped.find((entry) => entry.group === "Needs you")?.threads ?? [];
    const countedWaitingByMachineAndThread = new Set<string>();
    for (const thread of needsYouThreads) {
      const key = `${thread.environmentId}:${thread.id}`;
      const facts = threadFacts.get(key);
      if (!facts || threadMatchesPaneFilters(facts, filters)) continue;
      countedWaitingByMachineAndThread.add(`${facts.machine}:${key}`);
      waiting.set(facts.machine, (waiting.get(facts.machine) ?? 0) + 1);
    }
    for (const worker of props.waitingRemoteWorkers ?? props.remoteWorkers ?? []) {
      if (remoteWorkerCardStatus(worker).tone !== "waiting") continue;
      if (
        worker.remoteThreadId !== null &&
        countedWaitingByMachineAndThread.has(
          `${worker.environmentId}:${worker.environmentId}:${worker.remoteThreadId}`,
        )
      ) {
        continue;
      }
      const facts: ThreadPaneFacts = {
        machine: worker.environmentId,
        agent: "",
        openPullRequest: false,
        open: true,
      };
      if (threadMatchesPaneFilters(facts, filters)) continue;
      waiting.set(worker.environmentId, (waiting.get(worker.environmentId) ?? 0) + 1);
    }
    return waiting;
  }, [
    grouped,
    props.remoteWorkers,
    props.waitingRemoteWorkers,
    props.unattended,
    threadFacts,
    machineFilter,
    agentFilter,
    openPullRequestOnly,
  ]);
  const shownGroups = anyFilter
    ? groups.map((entry) => ({
        ...entry,
        threads: entry.threads.filter((thread) => {
          const facts = threadFacts.get(`${thread.environmentId}:${thread.id}`);
          return facts !== undefined && threadMatchesPaneFilters(facts, filters);
        }),
      }))
    : groups;
  const matches = shownGroups.reduce((sum, group) => sum + group.threads.length, 0);
  const finishedGroupThreads =
    shownGroups.find((entry) => entry.group === "Finished")?.threads ?? [];
  const idleTriageAvailability = useMemo(() => {
    if (finishedGroupThreads.length <= 1) return { ready: 0, unverified: 0 };
    let ready = 0;
    let unverified = 0;
    for (const thread of finishedGroupThreads) {
      const reason = resolveIdleReason(
        thread,
        delegation?.get(`${thread.environmentId}:${thread.id}`),
        now,
      );
      if (reason.kind === "ready_to_resolve") {
        ready += 1;
      } else {
        unverified += 1;
      }
    }
    return { ready, unverified };
  }, [finishedGroupThreads, delegation, now]);
  useEffect(() => {
    if (idleTriage === "ready" && idleTriageAvailability.ready === 0) {
      setIdleTriage("all");
    } else if (idleTriage === "unverified" && idleTriageAvailability.unverified === 0) {
      setIdleTriage("all");
    }
  }, [idleTriage, idleTriageAvailability]);
  const jumpToGroup = useCallback(
    (group: "Needs you" | "Working" | "Waiting") => {
      const elementId =
        group === "Needs you"
          ? "sws-threads-needs-you"
          : group === "Working"
            ? "sws-threads-working"
            : "sws-threads-waiting";
      setGroupFolded(group, false);
      if (viewMode !== "list") {
        setViewMode("list");
        requestAnimationFrame(() => {
          document.getElementById(elementId)?.scrollIntoView({ block: "nearest" });
        });
        return;
      }
      document.getElementById(elementId)?.scrollIntoView({ block: "nearest" });
    },
    [setGroupFolded, setViewMode, viewMode],
  );
  const jumpToNeedsYou = useCallback(() => jumpToGroup("Needs you"), [jumpToGroup]);
  const timelineThreads = useMemo(
    () => shownGroups.flatMap((entry) => entry.threads),
    [shownGroups],
  );
  const canonicalStatuses = useMemo(() => {
    const map = new Map<string, CanonicalThreadStatus>();
    for (const thread of timelineThreads) {
      const key = `${thread.environmentId}:${thread.id}`;
      const root = props.attention?.roots.find(
        (entry) =>
          entry.thread.id === thread.id && entry.thread.environmentId === thread.environmentId,
      );
      map.set(
        key,
        classifyCanonicalThreadStatus({
          thread,
          hostOffline: unreachable.has(thread.environmentId),
          attentionRoot: root,
          delegation: delegation?.get(key),
          runningSubagents: props.runningSubagents?.get(key),
          dependencies: dependencies.get(key),
          nowMs: now,
        }),
      );
    }
    return map;
  }, [
    timelineThreads,
    props.attention,
    unreachable,
    delegation,
    props.runningSubagents,
    dependencies,
    now,
  ]);
  const matchingRemoteWorkers =
    activeMenuFilters === 0
      ? (props.remoteWorkers ?? []).filter(
          (worker) => machineFilter === null || worker.environmentId === machineFilter,
        ).length
      : 0;
  const searching = query.trim() !== "";
  // A filter is a lasting focus, so Resolved stays folded and paging stays on. A search or
  // the unplanned list looks inside everything, because a hidden match would read as none.
  const openEverything = searching || showUnplannedOnly;
  const offerStarters =
    allThreads.length === 0 &&
    props.starters != null &&
    !(props.remoteWorkerCount ?? props.remoteWorkers?.length);
  // The coordinator is not a row here, so its own ask is offered in the header, one per
  // asking coordinator. Since increment 1863 a worker's ask is never lifted onto its
  // coordinator, so this pill means the coordinator itself waits. A coordinator on another
  // machine is named, because answering it opens that machine's coordinator.
  // The machine to name beside a thread, or null when it runs on this pane's machine.
  const machineNamed = (thread: EnvironmentThreadShell) => {
    const location = locate(thread);
    return thread.environmentId === props.environmentId && !location.moved
      ? null
      : location.label.split(" → ").at(-1)!;
  };
  const coordinatorAsks = (props.attention?.roots ?? []).flatMap((root) => {
    const action = root.coordinator ? root.actions[0] : undefined;
    if (!action) return [];
    const machineId = locate(root.thread).executionMachineId;
    return [{ action, machineId, machine: machineNamed(root.thread) }];
  });
  // Under a machine filter the summary keeps the project's count, as the badge does,
  // and says how many of them the narrowed list and header still show.
  const filteredMachine =
    machineFilter === null
      ? null
      : (machineRow.find((choice) => choice.machineId === machineFilter)?.label ?? null);
  // Workers that need the person also get pills (increment 1863). One with a row adds
  // nothing to the count below; one known only from another machine's follower does.
  const asks = paneAsks(
    props.unattended || offerStarters ? undefined : props.attention,
    coordinatorAsks,
    (root) => locate(root.thread).executionMachineId,
    machineFilter,
  );
  const shownWaitingCount =
    asks.remote.length +
    (shownGroups.find((entry) => entry.group === "Needs you")?.threads.length ?? 0) +
    asks.coordinators.length;
  const shownWaiting =
    filteredMachine === null ? undefined : { label: filteredMachine, count: shownWaitingCount };
  // What the filters leave out of the count, where it waits, and one press to list it.
  const waitingElsewhere =
    anyFilter && props.attention && !props.unattended
      ? hiddenWaiting({
          // Rows include items another machine's app alerts for; the summary names those.
          total: props.attention.count + (props.attention.elsewhere ?? 0),
          shown: shownWaitingCount,
          byMachine: machinesWaiting,
          machineLabel: (machineId) =>
            machineRow.find((choice) => choice.machineId === machineId)?.label ??
            machineNames.name(machineId),
          machineOnly: activeMenuFilters === 0,
        })
      : null;

  return (
    <>
      {planLoadersElsewhere}
      <ProjectPaneBar
        {...bar}
        tools={
          <>
            {!offerStarters ? (
              <Tip
                label={say(
                  viewMode === "timeline" ? "Switch to thread list" : "Dependency timeline",
                )}
              >
                <button
                  type="button"
                  className="sws-icon-button"
                  aria-label={say(
                    viewMode === "timeline" ? "Switch to thread list" : "Dependency timeline",
                  )}
                  aria-pressed={viewMode === "timeline"}
                  data-threads-view-toggle={viewMode}
                  onClick={() => setViewMode((mode) => (mode === "timeline" ? "list" : "timeline"))}
                >
                  {viewMode === "timeline" ? (
                    <ListIcon aria-hidden />
                  ) : (
                    <ChartGanttIcon aria-hidden />
                  )}
                </button>
              </Tip>
            ) : null}
            <Tip label={say("Find a thread (/)")}>
              <button
                ref={findButtonRef}
                type="button"
                className="sws-icon-button"
                aria-label={say("Find a thread")}
                aria-keyshortcuts="/"
                aria-expanded={findShown}
                aria-controls={findShown ? "sws-threads-find" : undefined}
                onClick={() => {
                  if (findShown) {
                    setQuery("");
                    onFindOpenChange(false);
                  } else {
                    onFindOpenChange(true);
                    // The click has rendered by the next frame, so the field is there to take focus.
                    requestAnimationFrame(() => findRef.current?.focus());
                  }
                }}
              >
                <SearchIcon aria-hidden />
              </button>
            </Tip>
            {props.bulk ? (
              <Menu>
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <MenuTrigger
                        render={
                          <button
                            type="button"
                            className="sws-icon-button"
                            aria-label={say("Thread actions")}
                            data-bulk-thread-actions
                          />
                        }
                      />
                    }
                  >
                    <ListChecksIcon aria-hidden />
                  </TooltipTrigger>
                  <TooltipPopup side="bottom">{say("Stop or continue all threads")}</TooltipPopup>
                </Tooltip>
                <MenuPopup align="end" side="bottom" className="min-w-56">
                  {anyFilter ? (
                    <MenuGroup>
                      <MenuGroupLabel data-bulk-ignores-filters>
                        Every machine, ignoring filters
                      </MenuGroupLabel>
                    </MenuGroup>
                  ) : null}
                  <MenuItem
                    disabled={props.bulk.busy || props.bulk.running === 0}
                    onClick={props.bulk.onStopAll}
                  >
                    Stop all running ({props.bulk.running})
                  </MenuItem>
                  <MenuItem
                    disabled={props.bulk.busy || props.bulk.interrupted === 0}
                    onClick={props.bulk.onContinueAll}
                  >
                    Continue all interrupted ({props.bulk.interrupted})
                  </MenuItem>
                </MenuPopup>
              </Menu>
            ) : null}
            <Menu>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <MenuTrigger
                      render={
                        <button
                          type="button"
                          className="sws-icon-button"
                          aria-label={say(
                            `Sort threads, by ${THREAD_SORT_LABELS[sortBy].toLowerCase()}`,
                          )}
                        />
                      }
                    />
                  }
                >
                  <SlidersVerticalIcon aria-hidden />
                </TooltipTrigger>
                <TooltipPopup side="bottom">{say("Sort threads")}</TooltipPopup>
              </Tooltip>
              <MenuPopup align="end" side="bottom" className="min-w-52">
                <MenuGroup>
                  <MenuGroupLabel>Sort by</MenuGroupLabel>
                  <MenuRadioGroup
                    value={sortBy}
                    onValueChange={(value) => setSortBy(value as ThreadSort)}
                  >
                    {THREAD_SORTS.map((value) => (
                      <MenuRadioItem key={value} value={value}>
                        <span className="flex items-center justify-between gap-6">
                          {THREAD_SORT_LABELS[value]}
                          <MenuRadioItemIndicator />
                        </span>
                      </MenuRadioItem>
                    ))}
                  </MenuRadioGroup>
                </MenuGroup>
                <MenuSeparator />
                <MenuGroup>
                  <MenuCheckboxItem
                    variant="switch"
                    checked={unplannedNoticeShown}
                    onCheckedChange={(checked) => setUnplannedNoticeShown(checked)}
                    data-unplanned-notice-toggle
                  >
                    {say("Note threads without an increment")}
                  </MenuCheckboxItem>
                </MenuGroup>
              </MenuPopup>
            </Menu>
          </>
        }
      />
      <div
        className="sws-threads-body"
        style={{ "--sws-machine-col": `${machineCh}ch` } as React.CSSProperties}
        id="sws-pane-threads"
        role="tabpanel"
        aria-labelledby="sws-pane-tab-threads"
      >
        <header className="sws-threads-head">
          {/* A first visit gets a greeting; after that the summary leads on its own. */}
          {offerStarters ? <h2>Welcome.</h2> : null}
          <p role="status">
            {offerStarters && !props.attention ? (
              props.personal ? (
                "No topics yet. Ask Persi for a new topic, or pick one below."
              ) : (
                "No threads yet. Pick a first task, or ask the coordinator for one."
              )
            ) : (
              <ThreadsPaneSummary
                text={say(
                  threadsSummary(
                    allThreads,
                    props.remoteWorkerCount,
                    unreachable,
                    props.runningSubagents,
                    props.attention,
                    props.unattended,
                    shownWaiting,
                    delegation,
                    dependencies,
                    now,
                  ),
                )}
                asks={asks}
                scope={filterKey}
                plain={props.unattended}
                workingListed={shownGroups.some(
                  (entry) => entry.group === "Working" && entry.threads.length > 0,
                )}
                waitingListed={shownGroups.some(
                  (entry) => entry.group === "Waiting" && entry.threads.length > 0,
                )}
                onJumpToGroup={jumpToGroup}
                onOpen={props.onOpen}
                onOpenAction={props.onOpenAction ?? props.onOpen}
              />
            )}
          </p>
          {waitingElsewhere ? (
            <button
              type="button"
              className="sws-threads-ask"
              data-waiting-elsewhere={waitingElsewhere.count}
              onClick={clearFilters}
            >
              <span className="sws-dot" data-tone="waiting" aria-hidden />
              {say(waitingElsewhere.text)} · {say("Show all")}
            </button>
          ) : null}
          <ThreadsPaneAskPills
            asks={asks}
            coordinators={coordinatorAsks}
            personal={props.personal}
            say={say}
            machineOf={machineNamed}
            onOpen={props.onOpen}
            onOpenAction={props.onOpenAction ?? props.onOpen}
            onShowMoreNeedsYou={jumpToNeedsYou}
          />
        </header>
        {props.shelf}
        <SignedOutBanner />
        <div className="px-2 pb-3.5 empty:hidden">
          {unplannedCount > 0 && !offerStarters ? (
            <UnplannedThreadsFilter
              count={unplannedCount}
              pressed={showUnplannedOnly}
              onToggle={() => setUnplannedOnly((on) => !on)}
              onHide={() => {
                setUnplannedOnly(false);
                dismissUnplanned();
              }}
            />
          ) : null}
          {!offerStarters && (machineRow.length > 1 || offerAgents || offerPullRequests) ? (
            <div className="sws-threads-filters" data-thread-filters>
              {machineRow.length > 1 ? (
                <div
                  className="sws-filter-machines"
                  role="group"
                  aria-label={say("Show threads on")}
                >
                  <button
                    type="button"
                    className="sws-filter-choice"
                    aria-pressed={machineFilter === null}
                    data-machine-choice="all"
                    onClick={() => setMachineFilter(null)}
                  >
                    All
                  </button>
                  {machineRow.map((choice) => {
                    const waiting = machinesWaiting.get(choice.machineId) ?? 0;
                    return (
                      <Tip
                        key={choice.machineId}
                        label={
                          (choice.current
                            ? tx("{machine} · this window", { machine: choice.label })
                            : choice.label) + (waiting > 0 ? ` · ${needsYouLabel(waiting)}` : "")
                        }
                      >
                        <button
                          type="button"
                          className="sws-filter-choice"
                          aria-pressed={machineFilter === choice.machineId}
                          aria-label={`${choice.label}${choice.current ? ", this window" : ""}, ${choice.count} open ${say(choice.count === 1 ? "thread" : "threads")}${waiting > 0 ? `, ${waiting} ${waiting === 1 ? "needs" : "need"} you` : ""}`}
                          data-machine-choice={choice.machineId}
                          data-current={choice.current || undefined}
                          onClick={() =>
                            setMachineFilter(
                              machineFilter === choice.machineId ? null : choice.machineId,
                            )
                          }
                        >
                          {waiting > 0 ? (
                            <span className="sws-filter-waiting" aria-hidden>
                              <span className="sws-dot" data-tone="waiting" />
                              {waiting}
                            </span>
                          ) : null}
                          <span className="sws-filter-choice-name">{choice.label}</span>
                          <span className="sws-filter-count">{choice.count}</span>
                        </button>
                      </Tip>
                    );
                  })}
                </div>
              ) : null}
              {agentFilter !== null ? (
                <button
                  type="button"
                  className="sws-filter-chip"
                  data-filter-chip="agent"
                  aria-label={say(`Showing ${agentFilter} threads. Remove this filter`)}
                  onClick={() => updatePaneFilters({ agent: null })}
                >
                  {agentMark(agentFilter)}
                  {agentFilter}
                  <XIcon aria-hidden />
                </button>
              ) : null}
              {openPullRequestOnly ? (
                <button
                  type="button"
                  className="sws-filter-chip"
                  data-filter-chip="pull-request"
                  aria-label={say("Showing threads with an open pull request. Remove this filter")}
                  onClick={() => updatePaneFilters({ openPullRequest: false })}
                >
                  Open pull request
                  <XIcon aria-hidden />
                </button>
              ) : null}
              {offerAgents || offerPullRequests ? (
                <Menu>
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <MenuTrigger
                          render={
                            <button
                              type="button"
                              className="sws-filter-more"
                              aria-label={say(
                                activeMenuFilters > 0
                                  ? `Filter threads, ${activeMenuFilters} on`
                                  : "Filter threads",
                              )}
                              data-thread-filter-menu
                            />
                          }
                        />
                      }
                    >
                      <ListFilterIcon aria-hidden />
                    </TooltipTrigger>
                    <TooltipPopup side="bottom">{say("Filter threads")}</TooltipPopup>
                  </Tooltip>
                  <MenuPopup align="end" side="bottom" className="min-w-52">
                    {offerAgents ? (
                      <MenuGroup>
                        <MenuGroupLabel>Agent</MenuGroupLabel>
                        <MenuRadioGroup
                          value={agentFilter ?? ""}
                          onValueChange={(value) =>
                            updatePaneFilters({ agent: value === "" ? null : (value as string) })
                          }
                        >
                          {[{ agent: "", count: null as number | null }, ...agentRow].map(
                            (option) => (
                              <MenuRadioItem
                                key={option.agent}
                                value={option.agent}
                                closeOnClick
                                data-agent-filter={option.agent || "all"}
                              >
                                <span className="flex items-center justify-between gap-6">
                                  <span className="flex items-center gap-1.5">
                                    {option.agent ? agentMark(option.agent) : null}
                                    {option.agent || "All agents"}
                                    {option.count === null ? null : (
                                      <span className="text-muted-foreground"> {option.count}</span>
                                    )}
                                  </span>
                                  <MenuRadioItemIndicator />
                                </span>
                              </MenuRadioItem>
                            ),
                          )}
                        </MenuRadioGroup>
                      </MenuGroup>
                    ) : null}
                    {offerAgents && offerPullRequests ? <MenuSeparator /> : null}
                    {offerPullRequests ? (
                      <MenuGroup>
                        <MenuCheckboxItem
                          variant="switch"
                          checked={openPullRequestOnly}
                          onCheckedChange={(checked) =>
                            updatePaneFilters({ openPullRequest: checked })
                          }
                          data-pull-request-filter
                        >
                          Open pull request
                        </MenuCheckboxItem>
                      </MenuGroup>
                    ) : null}
                  </MenuPopup>
                </Menu>
              ) : null}
            </div>
          ) : null}
        </div>
        {props.renderNotice?.({ machineFilter, hasMenuFilter: activeMenuFilters > 0 })}
        <div id="sws-threads-find">
          {findShown ? (
            <label className="sws-find">
              <SearchIcon aria-hidden />
              <span className="sr-only">{say("Find a project thread")}</span>
              <input
                ref={findRef}
                type="search"
                aria-label={say("Find a project thread")}
                placeholder={say("Find a thread")}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== "Escape") return;
                  event.stopPropagation();
                  if (query !== "") setQuery("");
                  else {
                    // The field goes away; its button is where the keyboard belongs next.
                    findButtonRef.current?.focus();
                    onFindOpenChange(false);
                  }
                }}
              />
              <FinderDictationButton dictation={findDictation} label="project threads" />
            </label>
          ) : null}
          <FinderDictationStatus dictation={findDictation} />
        </div>
        {matches === 0 &&
        (searching || (anyFilter && matchingRemoteWorkers === 0)) &&
        !offerStarters ? (
          <p className="sws-empty" role="status" data-thread-filter-empty>
            {searching ? (
              <>
                {say("No thread matches")} “{query.trim()}”.
              </>
            ) : (
              say("No thread matches these filters.")
            )}
            {anyFilter ? (
              <>
                {" "}
                <button type="button" className="sws-filter-clear" onClick={clearFilters}>
                  Clear filters
                </button>
              </>
            ) : null}
          </p>
        ) : null}
        {offerStarters ? props.starters : null}
        {!offerStarters && viewMode === "timeline" ? (
          <ThreadDependencyTimeline
            threads={timelineThreads}
            statuses={canonicalStatuses}
            dependencies={dependencies}
            nowMs={now}
            onOpen={props.onOpen}
            say={say}
          />
        ) : null}
        {(offerStarters || viewMode === "timeline" ? [] : shownGroups).map(({ group, threads }) => {
          // A group with nothing in it takes no room; the summary line says what is quiet.
          if (threads.length === 0) return null;
          const finishedMeta =
            group === "Finished"
              ? threads.map((thread) => ({
                  thread,
                  reason: resolveIdleReason(
                    thread,
                    delegation?.get(`${thread.environmentId}:${thread.id}`),
                    now,
                  ),
                }))
              : null;
          const finishedReadyCount =
            finishedMeta?.filter(({ reason }) => reason.kind === "ready_to_resolve").length ?? 0;
          const finishedUnverifiedCount =
            finishedMeta?.filter(({ reason }) => reason.kind !== "ready_to_resolve").length ?? 0;
          const showIdleTriage =
            group === "Finished" &&
            threads.length > 1 &&
            finishedReadyCount > 0 &&
            finishedUnverifiedCount > 0;
          const activeIdleTriage = !showIdleTriage
            ? "all"
            : idleTriage === "ready" && finishedReadyCount === 0
              ? "all"
              : idleTriage === "unverified" && finishedUnverifiedCount === 0
                ? "all"
                : idleTriage;
          const visibleThreads =
            group === "Finished" && finishedMeta && activeIdleTriage !== "all"
              ? finishedMeta
                  .filter(({ reason }) =>
                    activeIdleTriage === "ready"
                      ? reason.kind === "ready_to_resolve"
                      : reason.kind !== "ready_to_resolve",
                  )
                  .map(({ thread }) => thread)
              : threads;
          const limit = openEverything
            ? visibleThreads.length
            : (limits[group] ?? THREAD_GROUP_PAGE);
          const rows = visibleThreads.slice(0, limit);
          const hidden = visibleThreads.length - rows.length;
          const slug = group.replace(/\s+/g, "-").toLowerCase();
          const headingId = `sws-threads-${slug}`;
          const listId = `sws-threads-${slug}-list`;
          // A search looks inside folded groups too; hiding a match would read as "not found".
          const isFolded = !openEverything && folded.includes(group);
          return (
            <section
              className="sws-thread-group"
              key={group}
              aria-labelledby={headingId}
              data-group={group}
            >
              <h3 id={headingId}>
                <button
                  type="button"
                  className="sws-group-bar"
                  aria-expanded={!isFolded}
                  aria-controls={isFolded ? undefined : listId}
                  // A search opens every group on purpose; folding one then would change
                  // nothing on screen and still be remembered.
                  aria-disabled={openEverything || undefined}
                  onClick={openEverything ? undefined : () => setGroupFolded(group, !isFolded)}
                >
                  {isFolded ? <ChevronRightIcon aria-hidden /> : <ChevronDownIcon aria-hidden />}
                  {threadGroupHeading(group)}
                  <span className="sws-group-count">
                    {threads.length}
                    {openEverything ? " shown" : ""}
                    <span className="sr-only">{say(" threads")}</span>
                  </span>
                </button>
              </h3>
              {isFolded ? null : (
                <>
                  {showIdleTriage ? (
                    <div
                      className="sws-idle-triage"
                      role="group"
                      aria-label={say("Filter finished threads")}
                      data-idle-triage
                    >
                      <button
                        type="button"
                        className="sws-idle-triage-choice"
                        aria-pressed={activeIdleTriage === "all"}
                        data-idle-triage-choice="all"
                        onClick={() => setIdleTriage("all")}
                      >
                        All <span className="sws-filter-count">{threads.length}</span>
                      </button>
                      {finishedReadyCount > 0 ? (
                        <button
                          type="button"
                          className="sws-idle-triage-choice"
                          aria-pressed={activeIdleTriage === "ready"}
                          data-idle-triage-choice="ready"
                          onClick={() => setIdleTriage("ready")}
                        >
                          Ready to resolve{" "}
                          <span className="sws-filter-count">{finishedReadyCount}</span>
                        </button>
                      ) : null}
                      {finishedUnverifiedCount > 0 ? (
                        <button
                          type="button"
                          className="sws-idle-triage-choice"
                          aria-pressed={activeIdleTriage === "unverified"}
                          data-idle-triage-choice="unverified"
                          onClick={() => setIdleTriage("unverified")}
                        >
                          Unverified{" "}
                          <span className="sws-filter-count">{finishedUnverifiedCount}</span>
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                  <div className="sws-thread-list" id={listId}>
                    {rows.map((thread) => {
                      const rowKey = `${thread.environmentId}:${thread.id}`;
                      const subagentsWorking = props.runningSubagents?.get(rowKey) ?? 0;
                      const hostOffline = unreachable.has(thread.environmentId);
                      const attentionRoot = props.attention?.roots.find(
                        (entry) =>
                          entry.thread.id === thread.id &&
                          entry.thread.environmentId === thread.environmentId,
                      );
                      const rowDelegation = delegation?.get(rowKey);
                      const rowDependencies = dependencies.get(rowKey);
                      const statusContext = {
                        attentionRoot,
                        delegation: rowDelegation,
                        runningSubagents: subagentsWorking,
                        dependencies: rowDependencies,
                        nowMs: now,
                      };
                      const canonical = canonicalStatuses.get(rowKey);
                      const ownTone = threadTone(thread, hostOffline, statusContext);
                      // A quiet thread says what its children leave (waiting on, stalled, unread);
                      // else a subagent's question puts its parent here and the row says which one.
                      const lead = threadRowLead(
                        thread,
                        ownTone,
                        group,
                        delegation,
                        props.attention,
                        say,
                        dependencies,
                      );
                      const idleReason =
                        canonical?.idleReason ??
                        (group === "Finished" || group === "Failed" || group === "Stopped"
                          ? resolveIdleReason(thread, rowDelegation, now)
                          : null);
                      const tone = lead.tone;
                      const entry =
                        entriesByEnvironment
                          .get(thread.environmentId)
                          ?.get(
                            (thread.modelIdentity?.current ?? thread.modelSelection).instanceId,
                          ) ?? null;
                      const currentModel = thread.modelIdentity?.current ?? thread.modelSelection;
                      const label = modelLabel(entry, currentModel.instanceId, currentModel.model);
                      const settled = thread.settledOverride === "settled";
                      const archived = thread.archivedAt !== null;
                      const action = archived || settled ? "Reopen" : "Resolve";
                      const resolveKey = scopedThreadKey(
                        scopeThreadRef(thread.environmentId, thread.id),
                      );
                      const resolveBlockedText = props.resolveBlockedReason?.(thread) ?? null;
                      const resolveBlocked =
                        resolveBlockedText === null ? null : say(resolveBlockedText);
                      const notice =
                        resolveBlocked !== null
                          ? blockedClick === resolveKey
                            ? { pending: false, message: resolveBlocked }
                            : undefined
                          : props.resolveNotice?.(thread);
                      // The group heading already says "Working" or "Needs you"; a row
                      // names only a more specific state, such as "Answer needed".
                      const statusWord =
                        lead.word ??
                        (settled && subagentsWorking > 0
                          ? `${subagentsWorking} ${subagentsWorking === 1 ? "subagent" : "subagents"} working`
                          : withRunningSubagents(
                              threadStatusWord(
                                thread,
                                hostOffline,
                                hostReach.get(thread.environmentId),
                                identityMismatched.has(thread.environmentId),
                                hostNotes.get(thread.environmentId) ?? null,
                                statusContext,
                              ),
                              subagentsWorking,
                            ));
                      const rowStatus =
                        statusWord === group ||
                        (idleReason?.kind === "ready_to_resolve" &&
                          statusWord?.startsWith("Ready to resolve"))
                          ? null
                          : statusWord;
                      const location = locate(thread);
                      // A thread that runs away from home says so even in a one-machine project.
                      const machine = multiMachine || location.moved ? location : null;
                      const showDot = threadToneShowsDot(tone);
                      const pullRequest = threadPullRequest(thread);
                      const plan =
                        thread.environmentId === props.environmentId
                          ? compactThreadPlan(
                              incrementProgress.get(thread.id) ?? null,
                              thread.planProgress,
                            )
                          : (plansElsewhere.get(
                              scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
                            ) ?? null);
                      return (
                        <div key={`${thread.environmentId}:${thread.id}`}>
                          <article
                            className="sws-thread-row project-thread-card"
                            data-tone={tone}
                            data-attention={group === "Needs you" ? "" : undefined}
                            data-thread-id={thread.id}
                            data-thread-environment={thread.environmentId}
                            {...threadRowMenuHandlers(
                              props.onThreadMenu &&
                                ((position) => props.onThreadMenu!(thread, position)),
                            )}
                          >
                            <button
                              type="button"
                              className="sws-thread-open"
                              onClick={() =>
                                props.onOpen(
                                  // Only a subagent asks: open it, where its card is.
                                  threadAttentionOpenTarget(thread, props.attention) ?? thread.id,
                                  thread.environmentId,
                                )
                              }
                            >
                              <span
                                className="sws-dot"
                                data-tone={showDot ? tone : "none"}
                                aria-hidden
                              />
                              <span className="sws-thread-text">
                                <strong>{thread.title || say("Untitled thread")}</strong>
                                <span className="sws-thread-meta">
                                  <span className="sws-thread-meta-lead">
                                    {rowStatus
                                      ? (() => {
                                          const blocker =
                                            lead.tip ??
                                            threadAttentionNote(thread) ??
                                            canonical?.detail ??
                                            (idleReason?.kind === "failed" ||
                                            idleReason?.kind === "stopped"
                                              ? idleReason.detail
                                              : null);
                                          const word = (
                                            <span
                                              className="sws-thread-status"
                                              data-tone={tone}
                                              style={
                                                tone === "background"
                                                  ? { color: "var(--muted-foreground)" }
                                                  : undefined
                                              }
                                            >
                                              {tone === "limited" ? (
                                                <GaugeIcon aria-hidden className="sws-limit-icon" />
                                              ) : null}
                                              {rowStatus}
                                            </span>
                                          );
                                          // A report blocker's whole ask shows on hover; the row shows its first sentence.
                                          return blocker ? (
                                            <Tip label={blocker} side="top">
                                              {word}
                                            </Tip>
                                          ) : (
                                            word
                                          );
                                        })()
                                      : null}
                                    <ThreadModelBadge
                                      thread={thread}
                                      entries={
                                        entriesByEnvironment.get(thread.environmentId) ?? new Map()
                                      }
                                    />
                                  </span>
                                  <span className="sws-thread-meta-rest">
                                    {plan ? <PlanProgressChip plan={plan} /> : null}
                                    {unplannedNoticeShown && isUnplanned(thread) ? (
                                      <UnplannedThreadChip
                                        canAct={
                                          props.canChangeThread
                                            ? props.canChangeThread(thread)
                                            : props.canChange
                                        }
                                      />
                                    ) : null}
                                    {idleReason?.kind === "ready_to_resolve" ? (
                                      <Tip label={idleReason.detail ?? idleReason.label} side="top">
                                        <span
                                          className="sws-idle-cue"
                                          data-idle-reason="ready_to_resolve"
                                        >
                                          {idleReason.label.startsWith("Ready to resolve")
                                            ? idleReason.label
                                            : `Ready to resolve · ${idleReason.label}`}
                                        </span>
                                      </Tip>
                                    ) : null}
                                    {pullRequest ? (
                                      <span
                                        className="sws-thread-pr"
                                        data-state={pullRequest.state}
                                      >
                                        <pullRequest.Icon
                                          aria-hidden
                                          className={pullRequest.toneClassName}
                                        />
                                        <span className="sr-only">Pull request </span>#
                                        {pullRequest.number}
                                        <span className="sr-only">, {pullRequest.label}</span>
                                      </span>
                                    ) : null}
                                    <HandoffRowBadge
                                      environmentId={thread.environmentId}
                                      threadId={thread.id}
                                      localEnvironmentId={props.environmentId}
                                      hostOffline={hostOffline}
                                    />
                                    {thread.runtime?.lastError ? (
                                      <span className="sws-thread-error">
                                        {thread.runtime.lastError}
                                      </span>
                                    ) : null}
                                  </span>
                                </span>
                              </span>
                              {machine ? (
                                <Tooltip>
                                  <TooltipTrigger
                                    render={
                                      <span
                                        className="sws-thread-machine machine-mark"
                                        data-machine-id={machine.executionMachineId}
                                        data-machine-color={
                                          machineIdentity(machine.executionMachineId).color
                                        }
                                        data-execution={machine.state}
                                        data-moved={machine.moved || undefined}
                                      />
                                    }
                                  >
                                    {machine.state === "unknown" ? (
                                      <WifiOffIcon aria-hidden />
                                    ) : (
                                      <LaptopIcon aria-hidden />
                                    )}
                                    <span className="sr-only">{machine.description}</span>
                                    <span className="sws-thread-machine-name" aria-hidden>
                                      {machine.moved ? (
                                        <span className="sws-thread-machine-arrow">→ </span>
                                      ) : null}
                                      {machine.label.split(" → ").at(-1)}
                                    </span>
                                  </TooltipTrigger>
                                  <TooltipPopup side="bottom">{machine.description}</TooltipPopup>
                                </Tooltip>
                              ) : null}
                              <span className="sr-only">
                                ,{" "}
                                {lead.spoken ??
                                  rowStatus ??
                                  canonical?.label ??
                                  THREAD_TONE_LABELS[tone]}
                                , {label.full}, updated
                              </span>
                              <time className="sws-thread-age" dateTime={sessionStateSince(thread)}>
                                {compactAge(sessionStateSince(thread), now)}
                              </time>
                            </button>
                            {(() => {
                              const bound = props.designsByThread?.get(thread.id);
                              if (!bound || bound.ref.owner.kind !== "project") return null;
                              const owner = {
                                kind: "project",
                                projectId: bound.ref.owner.projectId,
                              } as const;
                              return (
                                <Tip label={`Open the design ${bound.title || "Untitled"}`}>
                                  <button
                                    type="button"
                                    className="sws-thread-design-action"
                                    data-testid="thread-design-pill"
                                    onClick={() =>
                                      void router.navigate(designRoute(owner, bound.ref.designId))
                                    }
                                  >
                                    <PaletteIcon aria-hidden />
                                    Design
                                  </button>
                                </Tip>
                              );
                            })()}
                            <HandoffRowAction
                              environmentId={thread.environmentId}
                              threadId={thread.id}
                              localEnvironmentId={props.environmentId}
                              hostOffline={hostOffline}
                              canOperate={
                                props.canChangeThread
                                  ? props.canChangeThread(thread)
                                  : props.canChange
                              }
                              onOpenThread={(threadId, environmentId) =>
                                props.onOpen(threadId, environmentId)
                              }
                            />
                            {props.personal && props.onUnpin && thread.pinnedAt != null ? (
                              <ThreadUnpinButton
                                label={say("Unpin thread")}
                                disabled={
                                  hostOffline ||
                                  !(props.canUnpinThread?.(thread) ?? props.canChange)
                                }
                                onUnpin={() => props.onUnpin?.(thread)}
                              />
                            ) : null}
                            <Tip label={resolveBlocked ?? `${action} ${thread.title}`}>
                              <button
                                type="button"
                                className="sws-thread-action"
                                disabled={
                                  props.resolveBlockedReason
                                    ? false
                                    : props.canChangeThread
                                      ? !props.canChangeThread(thread)
                                      : !props.canChange
                                }
                                // Blocked says why on hover and on click: a disabled button does neither.
                                aria-busy={notice?.pending || undefined}
                                aria-disabled={
                                  resolveBlocked !== null || notice?.pending || undefined
                                }
                                aria-label={action}
                                onClick={() => {
                                  if (notice?.pending) return;
                                  setBlockedClick(resolveBlocked === null ? null : resolveKey);
                                  if (resolveBlocked !== null) {
                                    toastManager.add({
                                      // One notice per thread, however often it is clicked.
                                      id: `thread-resolve-blocked:${thread.environmentId}:${thread.id}`,
                                      type: "warning",
                                      title: say(`Can't ${action.toLowerCase()} this thread`),
                                      description: resolveBlocked,
                                    });
                                    return;
                                  }
                                  // Show where it went, so the same row can undo it.
                                  if (action === "Resolve") setGroupFolded("Resolved", false);
                                  props.onToggleResolved(thread);
                                }}
                              >
                                {settled || archived ? (
                                  <RotateCcwIcon aria-hidden />
                                ) : (
                                  <CheckIcon aria-hidden />
                                )}
                                <span>{action}</span>
                              </button>
                            </Tip>
                          </article>
                          {notice && (
                            <p
                              className="sws-resolve-note"
                              role={notice.pending ? "status" : "alert"}
                            >
                              {notice.message}
                            </p>
                          )}
                          {(() => {
                            if (group !== "Waiting" && group !== "Working") return null;
                            const displayed = displayedDependencyNodes(rowDependencies);
                            if (displayed.nodes.length === 0) return null;
                            return (
                              <div
                                className="sws-thread-deps"
                                role="group"
                                data-thread-deps={thread.id}
                                aria-label={say("Active dependencies")}
                              >
                                <span className="sws-thread-deps-label">
                                  {group === "Waiting" ? "Waiting on" : "Running"}
                                </span>
                                <span className="sws-thread-deps-chain">
                                  {displayed.nodes.map((node, idx) => {
                                    const clickable =
                                      node.threadId !== null && node.environmentId !== null;
                                    const inactivePeerDetail =
                                      (node.kind === "thread_wait" || node.kind === "subagent") &&
                                      node.detail &&
                                      node.status !== "working" &&
                                      node.status !== "waiting" &&
                                      node.status !== "needs_you"
                                        ? node.detail
                                        : null;
                                    const chipText = inactivePeerDetail
                                      ? `${node.label} · ${inactivePeerDetail}`
                                      : node.label;
                                    const chip = clickable ? (
                                      <button
                                        type="button"
                                        className="sws-dep-chip"
                                        data-dep-kind={node.kind}
                                        data-dep-status={node.status}
                                        onClick={() =>
                                          props.onOpen(node.threadId!, node.environmentId!)
                                        }
                                      >
                                        <span
                                          className="sws-dot"
                                          data-tone={depNodeDotTone(node.status)}
                                          aria-hidden
                                        />
                                        <span>{chipText}</span>
                                      </button>
                                    ) : (
                                      <span
                                        className="sws-dep-chip"
                                        data-dep-kind={node.kind}
                                        data-dep-status={node.status}
                                      >
                                        <span
                                          className="sws-dot"
                                          data-tone={depNodeDotTone(node.status)}
                                          aria-hidden
                                        />
                                        <span>{chipText}</span>
                                      </span>
                                    );
                                    return (
                                      <span key={node.key} className="sws-thread-deps-item">
                                        {idx > 0 && displayed.chain ? (
                                          <span className="sws-thread-deps-arrow" aria-hidden>
                                            →
                                          </span>
                                        ) : null}
                                        <Tip label={node.detail ?? node.label}>{chip}</Tip>
                                      </span>
                                    );
                                  })}
                                  {displayed.overflow > 0 ? (
                                    <span className="sws-thread-deps-more">
                                      +{displayed.overflow} more
                                    </span>
                                  ) : null}
                                </span>
                              </div>
                            );
                          })()}
                          <ThreadRowRequests
                            attention={props.attention}
                            thread={thread}
                            onOpen={props.onOpenAction ?? props.onOpen}
                          />
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
              {isFolded ? null : hidden > 0 ? (
                <Button
                  variant="outline"
                  size="xs"
                  className="mx-auto mt-0.5 mb-1 flex w-fit"
                  data-thread-group-pager
                  onClick={() =>
                    setLimits((previous) => ({
                      ...previous,
                      [group]: limit + THREAD_GROUP_PAGE_STEP,
                    }))
                  }
                >
                  Show more
                  <span className="sr-only">
                    , {Math.min(hidden, THREAD_GROUP_PAGE_STEP)} of {hidden} hidden{" "}
                    {threadGroupHeading(group)} threads
                  </span>
                </Button>
              ) : !openEverything && visibleThreads.length > THREAD_GROUP_PAGE ? (
                <Button
                  variant="outline"
                  size="xs"
                  className="mx-auto mt-0.5 mb-1 flex w-fit"
                  data-thread-group-pager
                  onClick={() =>
                    setLimits((previous) => ({ ...previous, [group]: THREAD_GROUP_PAGE }))
                  }
                >
                  Show fewer
                </Button>
              ) : null}
            </section>
          );
        })}
      </div>
    </>
  );
}
