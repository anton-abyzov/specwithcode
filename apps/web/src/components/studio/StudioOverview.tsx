import { renderRich } from "../../i18n/rich";
import { useTx } from "../../i18n";
import {
  aggregateProjectAttention,
  attentionOwnerMachine,
  remoteWorkerLaunchers,
} from "@specweave-studio/client-runtime/state/projectAttention";
import { projectAttentionRoots, useAttentionMembers } from "../../studio/useProjectAttention";
import { usePublishRemoteWorkerLaunchers } from "../../studio/remoteWorkerLaunchers";
import { useAttentionRaise } from "../../studio/attentionRaise";
import { useSettingsProjectGroups } from "../settings/useSettingsProjectGroups";
import { isPersonalAssistantProject } from "@specweave-studio/shared/personalAssistant";
import { useAideEnabled } from "../../hooks/useSettings";
import { threadsVisibleWithAide, visibleWithAide } from "../../studio/personalAssistant";
import { useNowMinute } from "../../hooks/useNowMinute";
import { PERSONAL_ASSISTANT_LABEL, projectDisplayTitle } from "@specweave-studio/contracts";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { assistantGroupsOf, assistantMembersOf, sortAssistantGroups } from "./assistantEntries";
import { isExtraAssistant } from "../../studio/personalAssistant";
import { useMachineIdentities } from "../../studio/machineIdentity";
import { machineActivity, overviewMachineState } from "../../studio/overviewMachines";
import { hostReachOr, useHostDownNotes, useHostReachStates } from "../../studio/unreachableHosts";
import { machineVersionState } from "../settings/machineNextStep.logic";
import { newestPlainRelease, resolveServerConfigVersionMismatch } from "../../versionSkew";
import { useDesktopUpdateState } from "../../state/desktopUpdate";
import {
  archivedMemberKeys,
  automatedMemberKeys,
  isAssistantGroup,
  partitionProjectGroups,
  projectPickerMembers,
  type ScratchRootLookup,
} from "../../studio/projectListVisibility";
import { scopeProjectRef } from "@specweave-studio/client-runtime/environment";
import type { ModelSelection } from "@specweave-studio/contracts";
import { AuthOrchestrationOperateScope } from "@specweave-studio/contracts";
import { Link } from "@tanstack/react-router";
import { ArrowRightIcon, CheckIcon, PlusIcon, SearchIcon, XIcon } from "lucide-react";
import {
  Fragment,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { openCommandPalette } from "../../commandPaletteBus";
import { QuickGuides } from "./QuickGuides";
import {
  FinderDictationButton,
  FinderDictationStatus,
  useFinderDictation,
} from "../FinderDictation";
import { filterByFinderQuery } from "../finderSearch";
import { FirstFeatureOffer } from "./firstFeature/FirstFeatureOffer";
import { useComposerDraftStore } from "../../composerDraftStore";
import { isElectron } from "../../env";
import { useNewChatDestination } from "../../hooks/useNewChatDestination";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { chatNavigationTarget } from "../../studio/projectPaneThreads";
import {
  useAllEnvironmentShellsBootstrapped,
  useEnvironmentShellLive,
  useEnvironmentShellReports,
  useProjects,
  useServerConfigs,
  useThreadShells,
} from "../../state/entities";
import { useEnvironments, usePrimaryEnvironmentId } from "../../state/environments";
import { RegistryContext } from "@effect/atom-react";
import { environmentCatalog } from "~/connection/catalog";
import { environmentShell } from "~/state/shell";
import { useAtomCommand } from "~/state/use-atom-command";
import { useEnvironmentsWithScope } from "../../state/session";
import { WhatYouCanDo } from "./WhatYouCanDo";
import {
  attentionLabel,
  dayGroup,
  deriveSessions,
  groupAttention,
  resolveNativeModel,
  type DayGroup,
  splitRaisedAttention,
  type SessionView,
} from "../../studio/overviewModel";
import { ProjectFavicon, type ProjectFaviconProject } from "../ProjectFavicon";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SidebarInset } from "../ui/sidebar";
import { CapacityFleet } from "./CapacityFleet";
import {
  Hinted,
  ChatRow,
  MachineRow,
  ProjectRow,
  providerLabel,
  useOverviewKeys,
  type MachineRowView,
  type OverviewMachine,
  type ProjectRowView,
  CopyReviewRow,
} from "./OverviewRows";
import { useProviderEntriesByEnvironment } from "./shell/ModelBadge";
import { MachineResourcePill } from "../machineResources/MachineResourcePill";
import { prefersReducedMotion, scrollPageTo, undoClippedScroll } from "../../lib/scrollWithinPage";
import { MachineResourceLeaderboard } from "../machineResources/MachineResourceLeaderboard";
import "./overview.css";
import {
  copyActivityText,
  openCopyReview,
  useCopyActivities,
  waitingCopies,
} from "../../studio/folderCopyActivity";

type DraftRequest = {
  readonly environmentId?: string;
  readonly model?: ModelSelection;
  readonly validate?: () => boolean;
};

type RecentTab = "open" | "done";

/** Needs you shows this many rows before "Show more". */
const ATTENTION_PAGE = 8;
/** Recent shows this many, and "Show more" adds as many again. */
const RECENT_PAGE = 20;
const PROJECT_PAGE = 8;

const DAY_LABELS: Record<DayGroup, string> = {
  today: "Today",
  yesterday: "Yesterday",
  earlier: "Earlier",
};

export function StudioOverview() {
  const tx = useTx();
  // While the personal assistant is off (Settings → Persi), Overview shows neither
  // its card, its chats nor offers it as a new chat's project.
  const aideEnabled = useAideEnabled();
  const allProjectGroups = useSettingsProjectGroups();
  // Folder copies this window started that wait for a decision belong in Needs you.
  const copyReviews = waitingCopies(useCopyActivities());
  const projectGroups = useMemo(
    () =>
      aideEnabled
        ? allProjectGroups
        : allProjectGroups.filter(
            (group) => !group.memberProjects.some(isPersonalAssistantProject),
          ),
    [aideEnabled, allProjectGroups],
  );
  // A project's thread opens in that project's right panel, as from the sidebar.
  const chatTarget = useMemo(() => {
    const groupByMember = new Map<string, (typeof projectGroups)[number]>();
    for (const group of projectGroups)
      for (const member of group.memberProjects)
        groupByMember.set(`${member.environmentId}:${member.id}`, group);
    return (thread: SessionView["thread"]) =>
      chatNavigationTarget(
        thread,
        groupByMember.get(`${thread.environmentId}:${thread.projectId}`),
      );
  }, [projectGroups]);
  const catalogProjects = useProjects();
  const projects = useMemo(
    () => visibleWithAide(catalogProjects, aideEnabled),
    [catalogProjects, aideEnabled],
  );
  const allAttentionMembers = useAttentionMembers(projects);
  const { environments, isReady, networkStatus } = useEnvironments();
  // A machine turned off here is listed, but nothing waits for it.
  const watched = useMemo(
    () => environments.filter((environment) => environment.entry?.enabled !== false),
    [environments],
  );
  const attentionMembers = useMemo(() => {
    const off = new Set<string>(
      environments
        .filter((environment) => environment.entry?.enabled === false)
        .map((environment) => environment.environmentId),
    );
    return off.size === 0
      ? allAttentionMembers
      : allAttentionMembers.filter((member) => !off.has(member.environmentId));
  }, [allAttentionMembers, environments]);
  // Alerts read the remote worker launchers from here instead of polling their own.
  usePublishRemoteWorkerLaunchers("overview", allAttentionMembers);
  const currentIds = useMemo(
    () =>
      new Set(
        attentionMembers
          .filter((member) => member.freshness === "live")
          .map((member) => member.environmentId),
      ),
    [attentionMembers],
  );
  const catalogShells = useThreadShells();
  const allShells = useMemo(
    () => threadsVisibleWithAide(catalogShells, catalogProjects, aideEnabled),
    [catalogShells, catalogProjects, aideEnabled],
  );
  const attentionComplete = useMemo(
    () =>
      aggregateProjectAttention({
        members: attentionMembers,
        roots: projectAttentionRoots(allShells, attentionMembers),
        threads: allShells,
      }).complete,
    [attentionMembers, allShells],
  );
  const configs = useServerConfigs();
  const scratchRootFor = useCallback<ScratchRootLookup>(
    (environmentId) => configs.get(environmentId)?.scratchWorkspaceRoot ?? null,
    [configs],
  );
  // Projects in use: no machine's "No project" folder, nothing archived and no check's project.
  const partition = useMemo(
    () => partitionProjectGroups(projectGroups, scratchRootFor),
    [projectGroups, scratchRootFor],
  );
  const listedGroups = partition.listed;
  // The assistants the sidebar's Persi block lists, an archived one included.
  const assistantGroups = useMemo(() => assistantGroupsOf(partition), [partition]);
  // Persi is its own space, not a project: it has its own entry and stays out of every project count.
  const ownProjectGroups = useMemo(
    () => listedGroups.filter((group) => !isAssistantGroup(group)),
    [listedGroups],
  );
  // Threads of archived and automated projects stay out of Overview, as the projects
  // stay out of its cards, so its counts match the projects it shows.
  const shells = useMemo(() => {
    const hidden = new Set([
      ...archivedMemberKeys(projectGroups, scratchRootFor),
      ...automatedMemberKeys(projectGroups, scratchRootFor),
    ]);
    return hidden.size === 0
      ? allShells
      : allShells.filter((thread) => !hidden.has(`${thread.environmentId}:${thread.projectId}`));
  }, [allShells, projectGroups, scratchRootFor]);
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  // Every machine has reported or had its tries. Until then the lists show what
  // has arrived once this machine's own chats are in, and say who is still missing.
  const allReported = useAllEnvironmentShellsBootstrapped();
  const reports = useEnvironmentShellReports();
  const bootstrapped = useEnvironmentShellLive(primaryEnvironmentId) || allReported;
  // Machines as the sidebar names them: nickname, color and icon, never the host label alone.
  const identityOf = useMachineIdentities();
  const machineOf = useCallback(
    (environmentId: string): OverviewMachine => {
      const fullName =
        environments.find((environment) => environment.environmentId === environmentId)?.label ??
        "";
      return { identity: identityOf(environmentId, fullName || null), fullName };
    },
    [environments, identityOf],
  );
  const canOperate = useEnvironmentsWithScope(environments, AuthOrchestrationOperateScope);
  const openDestination = useNewChatDestination();
  const handleNewThread = useNewThreadHandler();
  const [request, setRequest] = useState<DraftRequest | null>(null);
  const [selectedProject, setSelectedProject] = useState("");
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [recentTab, setRecentTab] = useState<RecentTab>("open");
  const [recentLimit, setRecentLimit] = useState(RECENT_PAGE);
  const [attentionOpen, setAttentionOpen] = useState(false);
  const [chatQuery, setChatQuery] = useState("");
  // Picking a machine or a project's count narrows every list to it.
  const [machineScope, setMachineScope] = useState<string | null>(null);
  const [projectScope, setProjectScope] = useState<string | null>(null);
  const pageRef = useRef<HTMLElement>(null);
  const filterRef = useRef<HTMLInputElement>(null);
  const chatDictation = useFinderDictation({
    inputRef: filterRef,
    onChange: (value) => {
      setChatQuery(value);
      setRecentLimit(RECENT_PAGE);
    },
    open: true,
    scope: "overview-chat-filter",
  });
  const revealFrom = useRef<number | null>(null);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    // Display age advances locally; this clock never refreshes a provider or session.
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const connectedIds = useMemo(
    () =>
      new Set(
        environments
          .filter((environment) => environment.connection.phase === "connected")
          .map((environment) => environment.environmentId),
      ),
    [environments],
  );
  // Stalls come from time passing, so the list refreshes each minute.
  const nowMinute = useNowMinute();
  const sessions = useMemo(
    () => deriveSessions(shells, projects, currentIds, Date.parse(`${nowMinute}:00Z`)),
    [shells, projects, currentIds, nowMinute],
  );
  // Counted here only when this app raises them: its own machine owns them, or
  // it is the device the serving machine elected. The rest stay one quiet line.
  const raisesAttention = useAttentionRaise();
  const launchers = useMemo(() => remoteWorkerLaunchers(attentionMembers), [attentionMembers]);
  const raisedHere = (s: SessionView) =>
    raisesAttention(s.thread, attentionOwnerMachine(s.thread, launchers));
  const attention = splitRaisedAttention(sessions, raisedHere, null).here;
  // Counted as the Working list shows them: a running chat that needs you is listed there.
  const working = sessions.filter((s) => s.working && s.attention === null).length;
  // With no projects, no sessions and every watched host connected, nothing is left unobserved.
  const observationsComplete =
    attentionComplete ||
    (attentionMembers.length === 0 &&
      allShells.length === 0 &&
      watched.every((environment) => connectedIds.has(environment.environmentId)));
  const hostNames = new Map(
    environments.map((e) => [e.environmentId, machineOf(e.environmentId).identity.name]),
  );
  // The host label, where it says more than the name.
  const hostHint = (environmentId: string): string | null => {
    const { identity, fullName } = machineOf(environmentId);
    return fullName === identity.name ? null : fullName;
  };
  // The capacity cards name each machine the same way.
  const namedEnvironments = environments.map((environment) => {
    const label = hostNames.get(environment.environmentId) ?? environment.label;
    return label === environment.label ? environment : { ...environment, label };
  });
  const draftProjects = projectPickerMembers(
    projects,
    (environmentId) => configs.get(environmentId)?.scratchWorkspaceRoot ?? null,
  ).filter(
    (p) =>
      canOperate.has(p.environmentId) &&
      connectedIds.has(p.environmentId) &&
      (!request?.environmentId || request.environmentId === p.environmentId),
  );
  // A project can leave the list after it was picked; only one still listed counts as chosen.
  const chosenProject =
    draftProjects.find((p) => `${p.environmentId}:${p.id}` === selectedProject) ?? null;
  const projectCards = useMemo(
    () =>
      summarizeProjects(
        [...listedGroups, ...assistantGroups.filter((group) => !listedGroups.includes(group))],
        // With a machine picked, each project counts only its chats there.
        machineScope === null
          ? sessions
          : sessions.filter((s) => s.thread.environmentId === machineScope),
      ).map((card) => ({
        ...card,
        complete:
          attentionComplete &&
          card.group.memberProjectRefs.every((ref) =>
            attentionMembers.some(
              (member) =>
                member.environmentId === ref.environmentId &&
                member.projectId === ref.projectId &&
                member.freshness === "live" &&
                member.remoteWorkersComplete !== false,
            ),
          ),
      })),
    [listedGroups, assistantGroups, sessions, attentionMembers, attentionComplete, machineScope],
  );
  const providerEntries = useProviderEntriesByEnvironment();
  const providersFor = (environmentId: SessionView["thread"]["environmentId"]) =>
    configs.get(environmentId)?.providers ?? [];

  const openDraftChooser = (next: DraftRequest = {}) => {
    setRequest(next);
    setSelectedProject("");
    setStartError(null);
  };
  const openDraftChooserRef = useRef(openDraftChooser);
  openDraftChooserRef.current = openDraftChooser;
  const startDraft = async () => {
    const project = chosenProject;
    if (!project || starting) return;
    // Creating a draft is deliberate. The composer and server retain native approval/start controls.
    setStarting(true);
    setStartError(null);
    try {
      if (request?.validate && !request.validate()) {
        throw new Error("capacity-policy-no-longer-eligible");
      }
      if (
        request?.model &&
        resolveNativeModel(
          configs.get(project.environmentId)?.providers ?? [],
          request.model.instanceId,
        ) === null
      ) {
        throw new Error("native-instance-unavailable");
      }
      // A workers-only copy's request opens its coordinator on another machine. The handoff
      // redirects it, names this copy and leaves out this machine's model; a draft stays here.
      const result = await openDestination(scopeProjectRef(project.environmentId, project.id), {
        environmentSelection: "manual",
        model: request?.model,
      });
      if (result.kind === "unavailable") throw new Error("destination-unavailable");
      if (result.kind === "draft" && request?.model) {
        useComposerDraftStore
          .getState()
          .setModelSelection(result.draftId, request.model, { explicit: true });
      }
      setRequest(null);
    } catch {
      setStartError(
        request?.validate
          ? tx(
              "This capacity choice is no longer available. Refresh observations or check the host connection and permissions, then choose again.",
            )
          : tx(
              "The draft could not be opened. Reconnect the host or check the project, then try again.",
            ),
      );
    } finally {
      setStarting(false);
    }
  };

  const groupByMemberKey = useMemo(() => {
    const map = new Map<string, string>();
    for (const group of listedGroups)
      for (const ref of group.memberProjectRefs)
        map.set(`${ref.environmentId}:${ref.projectId}`, group.projectKey);
    return map;
  }, [listedGroups]);
  const inScope = (s: SessionView) =>
    (machineScope === null || s.thread.environmentId === machineScope) &&
    (projectScope === null ||
      groupByMemberKey.get(`${s.thread.environmentId}:${s.thread.projectId}`) === projectScope);
  const scoped = sessions.filter(inScope);
  const { here: scopedAttention, elsewhere: attentionElsewhere } = splitRaisedAttention(
    scoped,
    raisedHere,
    machineScope,
  );
  const attentionGroups = groupAttention(scopedAttention);
  const workingSessions = scoped.filter((s) => s.working && s.attention === null);
  const query = chatQuery.trim().toLowerCase();
  const recentOf = (tab: RecentTab) =>
    scoped.filter(
      (s) => s.attention === null && !s.working && (tab === "done" ? s.settled : !s.settled),
    );
  const recentCounts = {
    open: recentOf("open").length,
    done: recentOf("done").length,
  };
  // Typed or spoken: title and project matches first as before, then titles reached by meaning.
  const recent = filterByFinderQuery(recentOf(recentTab), query, {
    kind: "thread",
    texts: (s) => [
      s.thread.title,
      s.project?.title,
      s.project && projectDisplayTitle(s.project, s.project.title),
    ],
    // "yesterday", "last week": the chats active then.
    activity: (s) => [s.thread.createdAt, s.thread.updatedAt, s.thread.latestUserMessageAt],
  });
  const recentShown = recent.slice(0, recentLimit);
  // Machines whose chats this page cannot currently vouch for.
  const staleMachines = watched.filter(
    (environment) =>
      environment.connection.phase !== "connected" ||
      reports.get(environment.environmentId)?.live !== true ||
      attentionMembers.some(
        (member) =>
          member.environmentId === environment.environmentId && member.freshness !== "live",
      ),
  );
  // The notice leaves out one that is only reading its chats again: that takes a moment.
  const missingMachines = staleMachines.filter(
    (environment) =>
      environment.connection.phase !== "connected" ||
      reports.get(environment.environmentId)?.refreshing !== true,
  );
  const registry = useContext(RegistryContext);
  const desktopUpdate = useDesktopUpdateState();
  const reachStates = useHostReachStates();
  const hostNotes = useHostDownNotes();
  const retryEnvironment = useAtomCommand(environmentCatalog.retryNow, {
    reportFailure: false,
  });
  // Checks each machine the notice names again: a disconnected one retries its
  // connection now, a connected one reads its chats again from the start.
  const recheckStaleMachines = () => {
    for (const environment of missingMachines) {
      if (environment.connection.phase === "connected")
        registry.refresh(environmentShell.stateAtom(environment.environmentId));
      else void retryEnvironment(environment.environmentId);
    }
  };
  // A machine is behind when another one, or this app, already runs something newer.
  const runningVersions = environments.map(
    (environment) => environment.serverConfig?.environment.serverVersion,
  );
  // A machine that has not opted into pre-releases is not behind one another
  // machine runs (only those this app's feed lists are known).
  const prereleaseVersions = desktopUpdate?.prereleaseVersions ?? [];
  const newestRelease = newestPlainRelease(runningVersions);
  const newestPromotedRelease = newestPlainRelease(
    runningVersions.filter((version) => !version || !prereleaseVersions.includes(version)),
  );
  const machines: MachineRowView[] = environments.map((environment) => {
    const environmentId = environment.environmentId;
    const config = environment.serverConfig ?? null;
    const mismatch = resolveServerConfigVersionMismatch(
      config,
      config?.settings?.includePrereleases === true ? newestRelease : newestPromotedRelease,
      prereleaseVersions,
    );
    const report = reports.get(environmentId);
    const stale = staleMachines.includes(environment);
    const reach = overviewMachineState({
      reach: hostReachOr(reachStates.get(environmentId), environment.connection),
      reported: report?.arrived === true,
      stale,
      failed: (report?.error ?? null) !== null,
      note: hostNotes.get(environmentId) ?? null,
    });
    return {
      ...machineOf(environmentId),
      environmentId,
      state: reach.state,
      stateWord: reach.word,
      tone: reach.tone,
      error: environment.connection.error ?? report?.error ?? null,
      version: machineVersionState({
        serverVersion: config?.environment.serverVersion ?? null,
        // "Update to" names the newest release known, which may be ahead of this app.
        mismatch:
          mismatch === null
            ? null
            : {
                serverVersion: mismatch.serverVersion,
                clientVersion: mismatch.targetVersion,
              },
      }),
      counted: reach.counted,
      activity: machineActivity({
        counted: reach.counted,
        working: stale
          ? null
          : sessions.filter(
              (s) => s.working && s.attention === null && s.thread.environmentId === environmentId,
            ).length,
        projects: ownProjectGroups.filter((group) =>
          group.memberProjectRefs.some((ref) => ref.environmentId === environmentId),
        ).length,
      }),
      attention: attention.filter((s) => s.thread.environmentId === environmentId).length,
      thisMachine: environmentId === primaryEnvironmentId,
    };
  });
  const inMachineScope = (card: (typeof projectCards)[number]) =>
    machineScope === null ||
    card.group.memberProjectRefs.some((ref) => ref.environmentId === machineScope);
  const railProjects = projectCards.filter(
    (card) => inMachineScope(card) && !isAssistantGroup(card.group),
  );
  // One row per assistant, as the sidebar lists them: this machine's first.
  const assistantMembers = assistantMembersOf(assistantGroups);
  const railAssistants = sortAssistantGroups(
    projectCards
      .filter((card) => inMachineScope(card) && isAssistantGroup(card.group))
      .map((card) => ({ ...card, memberProjects: card.group.memberProjects })),
    assistantMembers,
    primaryEnvironmentId,
  );
  const [allProjects, setAllProjects] = useState(false);
  const scopeLabel =
    machineScope !== null
      ? (hostNames.get(machineScope as never) ?? tx("this machine"))
      : projectScope !== null
        ? (listedGroups.find((group) => group.projectKey === projectScope)?.displayName ?? "")
        : null;
  const clearScope = () => {
    setMachineScope(null);
    setProjectScope(null);
    // The chip leaves with the filter; focus goes to the list it was narrowing.
    document.getElementById("studio-attention-title")?.focus();
  };
  const jump = (id: string) => {
    const target = document.getElementById(id);
    if (target !== null) scrollPageTo(target, { smooth: !prefersReducedMotion(), margin: 12 });
  };
  // Focus and jumps elsewhere can still scroll the clipped shell around this page, which no
  // wheel can undo. Scroll events do not bubble, so listen while they are captured.
  useEffect(() => {
    const page = pageRef.current;
    if (page === null) return;
    undoClippedScroll(page);
    const onScroll = (event: Event) => {
      if (event.target !== page && event.target instanceof Node && event.target.contains(page)) {
        undoClippedScroll(page);
      }
    };
    document.addEventListener("scroll", onScroll, true);
    return () => document.removeEventListener("scroll", onScroll, true);
  }, []);
  const focusFilter = useCallback(() => {
    filterRef.current?.focus();
    filterRef.current?.scrollIntoView?.({ block: "nearest" });
  }, []);
  // With the chooser already open, N leaves its choice and model alone.
  const requestOpen = useRef(false);
  requestOpen.current = request !== null;
  const newChat = useCallback(() => {
    if (requestOpen.current) document.getElementById("studio-project")?.focus();
    else openDraftChooserRef.current();
  }, []);
  useOverviewKeys(pageRef, { onNewChat: newChat, onFilter: focusFilter });

  const headline = !bootstrapped
    ? tx("Reading your chats…")
    : attention.length > 0
      ? renderRich(tx(attention.length === 1 ? "{em} needs you" : "{em} need you"), {
          em: (
            <em>
              {tx(attention.length === 1 ? "{count} chat" : "{count} chats", {
                count: attention.length,
              })}
            </em>
          ),
        })
      : tx("Nothing needs you");
  const linkButton = (label: string, id: string) => (
    <button type="button" className="studio-inline-link" onClick={() => jump(id)}>
      {label}
    </button>
  );
  // This machine's chats are in; these have not answered yet.
  const stillReading = allReported
    ? []
    : machines.filter(
        (machine) =>
          machine.tone !== "moss" &&
          watched.some((environment) => environment.environmentId === machine.environmentId),
      );
  const summary = !bootstrapped ? (
    tx("Each connected machine reports its chats.")
  ) : (
    <>
      {renderRich(tx("{working} · {chats} in {projects} on {machines}"), {
        working:
          working > 0
            ? linkButton(tx("{count} working", { count: working }), "studio-working-title")
            : tx("None working"),
        chats: tx(sessions.length === 1 ? "{count} chat" : "{count} chats", {
          count: sessions.length,
        }),
        projects: linkButton(
          tx(ownProjectGroups.length === 1 ? "{count} project" : "{count} projects", {
            count: ownProjectGroups.length,
          }),
          "studio-projects-title",
        ),
        machines: linkButton(
          tx(environments.length === 1 ? "{count} machine" : "{count} machines", {
            count: environments.length,
          }),
          "studio-machines-title",
        ),
      })}
      {stillReading.length > 0 ? (
        <>
          {" · "}
          {renderRich(tx("still reading {machines}"), {
            machines: stillReading.map((machine, index) => (
              <Fragment key={machine.environmentId}>
                {index > 0 ? ", " : null}
                <Hinted hint={hostHint(machine.environmentId)}>{machine.identity.name}</Hinted>
              </Fragment>
            )),
          })}
        </>
      ) : null}
    </>
  );
  // "m1 is offline", "m5 is not reachable".
  const machineStatusWord = (environmentId: string) =>
    tx(machines.find((m) => m.environmentId === environmentId)?.stateWord ?? "");
  const staleNotice =
    allReported &&
    isReady &&
    (missingMachines.length > 0 || (staleMachines.length === 0 && !observationsComplete))
      ? missingMachines.length === 1
        ? tx("{machine} is {status}, so its chats may be missing from these counts.", {
            machine: hostNames.get(missingMachines[0]!.environmentId) ?? missingMachines[0]!.label,
            status: machineStatusWord(missingMachines[0]!.environmentId),
          })
        : missingMachines.length > 1
          ? tx("{machines} are not current, so their chats may be missing from these counts.", {
              machines: missingMachines
                .map(
                  (environment) =>
                    `${hostNames.get(environment.environmentId) ?? environment.label} (${machineStatusWord(
                      environment.environmentId,
                    )})`,
                )
                .join(", "),
            })
          : tx("Some machines are still reporting, so these counts may be incomplete.")
      : null;
  const chatRow = (s: SessionView, quiet = false) => (
    <ChatRow
      key={`${s.thread.environmentId}:${s.thread.id}`}
      session={s}
      target={chatTarget(s.thread)}
      machine={machineOf(s.thread.environmentId)}
      provider={providerLabel(providersFor(s.thread.environmentId), s.thread.providerInstanceId)}
      entries={providerEntries.get(s.thread.environmentId) ?? new Map()}
      now={now}
      quiet={quiet}
    />
  );
  // Needs you shows its first rows across groups, then the rest on request.
  let attentionBudget = attentionOpen ? Number.POSITIVE_INFINITY : ATTENTION_PAGE;
  const attentionHidden = Math.max(0, scopedAttention.length - ATTENTION_PAGE);
  const recentByDay: Array<{ day: DayGroup; sessions: SessionView[] }> = [];
  for (const s of recentShown) {
    const day = dayGroup(s.thread.updatedAt, now);
    const last = recentByDay.at(-1);
    if (last?.day === day) last.sessions.push(s);
    else recentByDay.push({ day, sessions: [s] });
  }
  const tabs: RecentTab[] = ["open", "done"];
  useEffect(() => {
    if (revealFrom.current === null) return;
    const rows = document.querySelectorAll<HTMLElement>('[role="tabpanel"] [data-overview-row]');
    rows[revealFrom.current]?.focus();
    revealFrom.current = null;
  }, [recentLimit]);
  const onTabKey = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const next = tabs[(tabs.indexOf(recentTab) + 1) % tabs.length]!;
    setRecentTab(next);
    setRecentLimit(RECENT_PAGE);
    document.getElementById(`studio-recent-tab-${next}`)?.focus();
  };

  return (
    <SidebarInset className="studio-desk h-dvh min-h-0 overflow-clip overscroll-y-none">
      <WorkspacePageHeader electron={isElectron} className="studio-topbar">
        <span className="studio-topbar-title">{tx("Overview")}</span>
        <MachineResourcePill placement="overview" />
        <Link to="/settings/connections" className="studio-text-link studio-topbar-link no-drag">
          {tx("Connections")} <ArrowRightIcon aria-hidden="true" />
        </Link>
      </WorkspacePageHeader>
      <main ref={pageRef} className="studio-scroll" aria-labelledby="studio-heading">
        <div className="studio-content">
          <header className="studio-masthead">
            <div className="studio-masthead-copy">
              <h1 id="studio-heading">{headline}</h1>
              <p className="studio-intro" aria-live="polite">
                {summary}
              </p>
            </div>
            <div className="studio-masthead-actions">
              <QuickGuides />
              <button
                type="button"
                className="studio-secondary"
                onClick={() => openCommandPalette()}
              >
                <SearchIcon aria-hidden="true" /> {tx("Search")}
              </button>
              <button
                type="button"
                className="studio-primary"
                data-guided-tour="new-chat"
                onClick={() => openDraftChooser()}
              >
                <PlusIcon aria-hidden="true" /> {tx("New chat")}
                <kbd aria-hidden="true">N</kbd>
              </button>
            </div>
          </header>

          {networkStatus === "offline" && (
            <p className="studio-notice" role="status">
              {tx(
                "This device is offline. Saved chats may be out of date; reconnect before starting work.",
              )}
            </p>
          )}
          {staleNotice && (
            <p className="studio-notice studio-stale-notice" role="status">
              <span className="studio-state-dot amber" aria-hidden="true" />
              <Hinted
                hint={missingMachines
                  .flatMap(({ environmentId }) => {
                    const why = reports.get(environmentId)?.error;
                    return [hostHint(environmentId) ?? [], why ?? []].flat();
                  })
                  .join(", ")}
              >
                {staleNotice}
              </Hinted>
              {missingMachines.length > 0 && (
                <Button
                  variant="outline"
                  size="xs"
                  className="ml-auto shrink-0 max-[760px]:ml-0"
                  onClick={recheckStaleMachines}
                >
                  {tx("Check connection")}
                </Button>
              )}
            </p>
          )}
          <WhatYouCanDo
            known={bootstrapped && isReady}
            hasProject={ownProjectGroups.length > 0}
            hasSession={catalogShells.length > 0}
            hasOtherMachine={environments.length > 1}
            onNewSession={() => openDraftChooser()}
          />
          <FirstFeatureOffer />

          {request !== null && (
            <section className="studio-draft-chooser" aria-labelledby="studio-draft-title">
              <div>
                <p className="studio-eyebrow">{tx("New chat")}</p>
                <h2 id="studio-draft-title">{tx("Choose a project")}</h2>
                <p className="studio-small">
                  {request.model
                    ? tx("Native instance: {instance} · {model}", {
                        instance: request.model.instanceId,
                        model: request.model.model,
                      })
                    : tx("The project’s native provider and permission settings apply.")}
                </p>
              </div>
              {draftProjects.length === 0 ? (
                <p className="studio-notice">
                  {renderRich(
                    tx(
                      "No connected project is available with this connection’s operating permission. {link} or {link2}.",
                    ),
                    {
                      link: <Link to="/settings/projects">{tx("Open Projects")}</Link>,
                      link2: <Link to="/settings/connections">{tx("Connections")}</Link>,
                    },
                  )}
                </p>
              ) : (
                <div className="studio-draft-fields">
                  <label htmlFor="studio-project">{tx("Project and machine")}</label>
                  <Select
                    value={chosenProject ? selectedProject : ""}
                    onValueChange={(value) => setSelectedProject(value ?? "")}
                  >
                    <SelectTrigger id="studio-project" className="studio-project-pick" autoFocus>
                      <SelectValue>
                        {() =>
                          chosenProject ? (
                            <ProjectChoice
                              project={chosenProject}
                              host={hostNames.get(chosenProject.environmentId) ?? "Host"}
                              hint={hostHint(chosenProject.environmentId)}
                            />
                          ) : (
                            <span className="studio-project-none">
                              {tx("Choose a registered project…")}
                            </span>
                          )
                        }
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup
                      align="start"
                      alignItemWithTrigger={false}
                      className="max-w-(--available-width)"
                    >
                      {draftProjects.map((p) => (
                        <SelectItem
                          key={`${p.environmentId}:${p.id}`}
                          value={`${p.environmentId}:${p.id}`}
                          // Typing a name finds the project; the icon's letters are not part of it.
                          label={`${p.title} / ${hostNames.get(p.environmentId) ?? "Host"}`}
                        >
                          <ProjectChoice
                            project={p}
                            host={hostNames.get(p.environmentId) ?? "Host"}
                            hint={hostHint(p.environmentId)}
                          />
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                  <button
                    className="studio-primary"
                    disabled={!chosenProject || starting}
                    onClick={() => void startDraft()}
                  >
                    {starting ? tx("Opening…") : tx("Open native draft")}
                    <ArrowRightIcon aria-hidden="true" />
                  </button>
                </div>
              )}
              {startError && (
                <p role="alert" className="studio-notice">
                  {startError}
                </p>
              )}
              <button
                className="studio-text-link"
                onClick={() => setRequest(null)}
                disabled={starting}
              >
                {tx("Cancel")}
              </button>
            </section>
          )}

          {scopeLabel !== null && (
            <div className="studio-scope" role="status">
              <Hinted hint={machineScope === null ? null : hostHint(machineScope)}>
                {machineScope !== null
                  ? tx("Showing chats on {name}", { name: scopeLabel })
                  : tx("Showing chats in {name}", { name: scopeLabel })}
              </Hinted>
              <button type="button" className="studio-scope-clear" onClick={clearScope}>
                <XIcon aria-hidden="true" /> {tx("Show all")}
              </button>
            </div>
          )}

          <div className="studio-work-grid">
            <div className="studio-work-main">
              <section className="studio-attention" aria-labelledby="studio-attention-title">
                <SectionHeading
                  title={tx("Needs you")}
                  id="studio-attention-title"
                  count={bootstrapped ? scopedAttention.length + copyReviews.length : undefined}
                  tone="amber"
                  action={
                    scopedAttention.length > 0 ? (
                      <span className="studio-key-hint" aria-hidden="true">
                        <kbd>J</kbd> <kbd>K</kbd> {tx("move")} · <kbd>↵</kbd> {tx("open")}
                      </span>
                    ) : undefined
                  }
                />
                {bootstrapped &&
                  attentionElsewhere.map(({ environmentId, count }) => (
                    <button
                      key={environmentId}
                      type="button"
                      className="studio-more"
                      onClick={() => setMachineScope(environmentId)}
                    >
                      <Hinted hint={hostHint(environmentId)}>
                        {tx("{count} more on {machine}, in use there", {
                          count,
                          machine: hostNames.get(environmentId as never) ?? tx("this machine"),
                        })}
                      </Hinted>
                    </button>
                  ))}
                {copyReviews.length > 0 ? (
                  <div className="studio-list" role="group" aria-label={tx("Copies to review")}>
                    <h3 className="studio-group-label">
                      {tx("Copies to review")} · {copyReviews.length}
                    </h3>
                    {copyReviews.map(({ key, activity }) => (
                      <CopyReviewRow
                        key={key}
                        title={copyActivityText(activity)}
                        onReview={() => openCopyReview(key)}
                      />
                    ))}
                  </div>
                ) : null}
                {!bootstrapped ? (
                  <EmptyState
                    title={tx("Reading your chats…")}
                    detail={tx("Each connected machine reports its chats.")}
                  />
                ) : scopedAttention.length === 0 &&
                  copyReviews.length > 0 ? null : scopedAttention.length === 0 ? (
                  <div className="studio-list studio-clear">
                    <CheckIcon aria-hidden="true" />
                    <div>
                      <h3>{tx("A clear desk.")}</h3>
                      <p>
                        {tx(
                          "No approvals, questions or plans reported by connected machines need a decision.",
                        )}
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="studio-list">
                    {attentionGroups.map((group) => {
                      if (attentionBudget <= 0) return null;
                      const rows = group.sessions.slice(0, attentionBudget);
                      attentionBudget -= rows.length;
                      return (
                        <div
                          key={group.kind}
                          role="group"
                          aria-label={tx(attentionLabel(group.kind))}
                        >
                          <h3 className="studio-group-label">
                            {tx(attentionLabel(group.kind))} · {group.sessions.length}
                          </h3>
                          {rows.map((s) => chatRow(s))}
                        </div>
                      );
                    })}
                    {attentionHidden > 0 && (
                      <button
                        type="button"
                        className="studio-more"
                        aria-expanded={attentionOpen}
                        onClick={() => setAttentionOpen(!attentionOpen)}
                      >
                        {attentionOpen
                          ? tx("Show fewer")
                          : tx("Show {count} more", { count: attentionHidden })}
                      </button>
                    )}
                  </div>
                )}
              </section>

              <section aria-labelledby="studio-working-title">
                <SectionHeading
                  title={tx("Working")}
                  id="studio-working-title"
                  count={bootstrapped ? workingSessions.length : undefined}
                  tone="moss"
                />
                {workingSessions.length === 0 ? (
                  <EmptyState
                    title={tx("Nothing is running.")}
                    detail={tx("Chats you start or continue show here while they work.")}
                  />
                ) : (
                  <div className="studio-list">{workingSessions.map((s) => chatRow(s, true))}</div>
                )}
              </section>

              <section aria-labelledby="studio-sessions-title">
                <SectionHeading
                  title={tx("Recent")}
                  id="studio-sessions-title"
                  action={
                    <>
                      <div className="studio-segmented" role="tablist" aria-label={tx("Show")}>
                        {tabs.map((tab) => (
                          <button
                            key={tab}
                            id={`studio-recent-tab-${tab}`}
                            type="button"
                            role="tab"
                            aria-selected={recentTab === tab}
                            tabIndex={recentTab === tab ? 0 : -1}
                            onKeyDown={onTabKey}
                            onClick={() => {
                              setRecentTab(tab);
                              setRecentLimit(RECENT_PAGE);
                            }}
                          >
                            {tab === "open" ? tx("Open") : tx("Done")}
                            <span>{recentCounts[tab]}</span>
                          </button>
                        ))}
                      </div>
                      <label className="studio-search">
                        <SearchIcon aria-hidden="true" />
                        <input
                          ref={filterRef}
                          type="search"
                          placeholder={tx("Filter chats")}
                          aria-label={tx("Filter chats")}
                          aria-keyshortcuts="/"
                          value={chatQuery}
                          onChange={(event) => {
                            setChatQuery(event.target.value);
                            setRecentLimit(RECENT_PAGE);
                          }}
                        />
                        <FinderDictationButton dictation={chatDictation} label="chats" />
                      </label>
                      <FinderDictationStatus dictation={chatDictation} />
                    </>
                  }
                />
                {recent.length === 0 ? (
                  <EmptyState
                    title={
                      !bootstrapped
                        ? tx("Reading your chats…")
                        : sessions.length === 0
                          ? tx("The next chat starts here.")
                          : query
                            ? tx("No chats match.")
                            : recentTab === "done"
                              ? tx("No finished chats yet.")
                              : tx("No other open chats.")
                    }
                    detail={
                      sessions.length === 0
                        ? tx(
                            "Choose New chat above. Plans, approvals and checkpoints stay with the chat.",
                          )
                        : query
                          ? tx("Try a shorter name, or switch between Open and Done.")
                          : tx("Chats that need you or are working are listed above.")
                    }
                  />
                ) : (
                  <div
                    className="studio-list"
                    role="tabpanel"
                    aria-labelledby={`studio-recent-tab-${recentTab}`}
                  >
                    {recentByDay.map((block) => (
                      <div key={block.day} role="group" aria-label={tx(DAY_LABELS[block.day])}>
                        <h3 className="studio-group-label">{tx(DAY_LABELS[block.day])}</h3>
                        {block.sessions.map((s) => chatRow(s))}
                      </div>
                    ))}
                    {recent.length > recentShown.length && (
                      <button
                        type="button"
                        className="studio-more"
                        onClick={() => {
                          // Focus moves to the first chat it reveals, so it is not lost
                          // when the button leaves with the last page.
                          revealFrom.current = recentShown.length;
                          setRecentLimit(recentLimit + RECENT_PAGE);
                        }}
                      >
                        {tx("Show {count} more", {
                          count: Math.min(RECENT_PAGE, recent.length - recentShown.length),
                        })}
                        <span className="studio-more-total">
                          {tx("{shown} of {total}", {
                            shown: recentShown.length,
                            total: recent.length,
                          })}
                        </span>
                      </button>
                    )}
                  </div>
                )}
              </section>
            </div>

            <aside className="studio-rail" aria-label={tx("Projects and machines")}>
              <section aria-labelledby="studio-projects-title">
                <SectionHeading
                  title={tx("Projects")}
                  id="studio-projects-title"
                  count={railProjects.length}
                  action={
                    <Link to="/settings/projects" className="studio-text-link">
                      {tx("Manage")}
                    </Link>
                  }
                />
                {railProjects.length === 0 ? (
                  <EmptyState
                    title={tx("Add your first project.")}
                    detail={tx("Register a folder on a connected machine to start chats in it.")}
                  />
                ) : (
                  <div className="studio-list">
                    {(allProjects ? railProjects : railProjects.slice(0, PROJECT_PAGE)).map(
                      (card) => {
                        const startable = card.group.memberProjectRefs.filter(
                          (ref) =>
                            canOperate.has(ref.environmentId) &&
                            connectedIds.has(ref.environmentId),
                        );
                        // With a machine picked, a new chat starts on that machine.
                        const target =
                          machineScope === null
                            ? startable[0]
                            : startable.find((ref) => ref.environmentId === machineScope);
                        return (
                          <ProjectRow
                            key={card.group.projectKey}
                            card={card}
                            machines={[
                              ...new Set(
                                card.group.memberProjectRefs.map((ref) => ref.environmentId),
                              ),
                            ].map(machineOf)}
                            filtered={projectScope === card.group.projectKey}
                            canStart={target !== undefined}
                            onFilter={() => {
                              setMachineScope(null);
                              setProjectScope(
                                projectScope === card.group.projectKey
                                  ? null
                                  : card.group.projectKey,
                              );
                              jump("studio-attention-title");
                            }}
                            onNewChat={() => {
                              if (!target) return;
                              openDraftChooser({
                                environmentId: target.environmentId,
                              });
                              setSelectedProject(`${target.environmentId}:${target.projectId}`);
                            }}
                          />
                        );
                      },
                    )}
                    {railProjects.length > PROJECT_PAGE && (
                      <button
                        type="button"
                        className="studio-more"
                        aria-expanded={allProjects}
                        onClick={() => setAllProjects(!allProjects)}
                      >
                        {allProjects
                          ? tx("Show fewer")
                          : tx("Show all {count}", {
                              count: railProjects.length,
                            })}
                      </button>
                    )}
                  </div>
                )}
              </section>
              {railAssistants.length > 0 && (
                // Its own section under Projects: the assistant is neither a project nor a machine.
                <section className="studio-assistants" aria-labelledby="studio-assistant-title">
                  <SectionHeading
                    title={tx(PERSONAL_ASSISTANT_LABEL)}
                    id="studio-assistant-title"
                  />
                  <div
                    className="studio-list studio-assistant-list"
                    role="group"
                    aria-label={tx(PERSONAL_ASSISTANT_LABEL)}
                  >
                    {railAssistants.map((card) => {
                      const member = card.memberProjects.find(isPersonalAssistantProject);
                      // A new topic is a draft aimed at Persi, never the chooser of projects.
                      const target =
                        member !== undefined &&
                        member.workspaceSettings?.archived !== true &&
                        canOperate.has(member.environmentId) &&
                        connectedIds.has(member.environmentId)
                          ? member
                          : undefined;
                      return (
                        <ProjectRow
                          key={card.group.projectKey}
                          card={card}
                          personal
                          machines={member === undefined ? [] : [machineOf(member.environmentId)]}
                          note={
                            member !== undefined && isExtraAssistant(member, assistantMembers)
                              ? tx("extra")
                              : member?.environmentId === primaryEnvironmentId &&
                                  environments.length > 1
                                ? tx("this machine")
                                : undefined
                          }
                          filtered={projectScope === card.group.projectKey}
                          canStart={target !== undefined}
                          onFilter={() => {
                            setMachineScope(null);
                            setProjectScope(
                              projectScope === card.group.projectKey ? null : card.group.projectKey,
                            );
                            jump("studio-attention-title");
                          }}
                          onNewChat={() => {
                            if (!target) return;
                            void handleNewThread(scopeProjectRef(target.environmentId, target.id), {
                              environmentSelection: "manual",
                            });
                          }}
                        />
                      );
                    })}
                  </div>
                </section>
              )}
              <section aria-labelledby="studio-machines-title">
                <SectionHeading
                  title={tx("Machines")}
                  id="studio-machines-title"
                  count={machines.length}
                  action={
                    <Link to="/settings/connections" className="studio-text-link">
                      {tx("Connections")}
                    </Link>
                  }
                />
                {machines.length === 0 ? (
                  <EmptyState
                    title={tx("No machines yet.")}
                    detail={tx("Connect this machine or another one in Connections.")}
                  />
                ) : (
                  <div className="studio-list">
                    {machines.map((machine) => (
                      <MachineRow
                        key={machine.environmentId}
                        machine={machine}
                        selected={machineScope === machine.environmentId}
                        onSelect={() => {
                          setProjectScope(null);
                          setMachineScope(
                            machineScope === machine.environmentId ? null : machine.environmentId,
                          );
                        }}
                      />
                    ))}
                  </div>
                )}
              </section>
            </aside>
          </div>

          <MachineResourceLeaderboard />
          <CapacityFleet
            environments={namedEnvironments}
            fullNames={new Map(environments.map((e) => [e.environmentId, e.label]))}
            configs={configs}
            onNewDraft={(environmentId, model, validate) =>
              openDraftChooser({
                environmentId,
                model,
                ...(validate ? { validate } : {}),
              })
            }
          />
        </div>
      </main>
    </SidebarInset>
  );
}

/** Projects that need a decision or are running lead, then the most recently active. */
function summarizeProjects(
  groups: readonly SidebarProjectSnapshot[],
  sessions: readonly SessionView[],
): Array<ProjectRowView & { readonly lastActivity: string | null }> {
  const groupByProject = new Map<string, string>();
  for (const group of groups) {
    for (const ref of group.memberProjectRefs) {
      groupByProject.set(`${ref.environmentId}:${ref.projectId}`, group.projectKey);
    }
  }
  const stats = new Map<
    string,
    {
      sessions: number;
      attention: number;
      working: number;
      last: string | null;
    }
  >();
  for (const session of sessions) {
    const key = groupByProject.get(`${session.thread.environmentId}:${session.thread.projectId}`);
    if (!key) continue;
    const entry = stats.get(key) ?? {
      sessions: 0,
      attention: 0,
      working: 0,
      last: null,
    };
    entry.sessions += 1;
    if (session.attention) entry.attention += 1;
    if (session.working) entry.working += 1;
    if (!entry.last || Date.parse(session.thread.updatedAt) > Date.parse(entry.last)) {
      entry.last = session.thread.updatedAt;
    }
    stats.set(key, entry);
  }
  const time = (value: string | null) => (value ? Date.parse(value) || 0 : 0);
  return groups
    .map((group) => {
      const entry = stats.get(group.projectKey);
      return {
        group,
        sessions: entry?.sessions ?? 0,
        attention: entry?.attention ?? 0,
        working: entry?.working ?? 0,
        lastActivity: entry?.last ?? null,
      };
    })
    .sort(
      (a, b) =>
        b.attention - a.attention ||
        b.working - a.working ||
        time(b.lastActivity) - time(a.lastActivity) ||
        a.group.displayName.localeCompare(b.group.displayName),
    );
}

function SectionHeading({
  title,
  id,
  count,
  tone = "plain",
  action,
}: {
  title: string;
  id: string;
  count?: number | undefined;
  tone?: "plain" | "amber" | "moss";
  action?: ReactNode;
}) {
  return (
    <div className="studio-section-heading">
      <h2 id={id} tabIndex={-1}>
        {title}
      </h2>
      {count !== undefined && (
        <span className={`studio-count${count > 0 && tone !== "plain" ? ` ${tone}` : ""}`}>
          {count}
        </span>
      )}
      {action && <div className="studio-section-action">{action}</div>}
    </div>
  );
}

/** One project in the chooser: its icon and title, with the machine it lives on beside it. */
function ProjectChoice({
  project,
  host,
  hint,
}: {
  project: ProjectFaviconProject;
  host: string;
  /** The machine's host label, where it says more than its name. */
  hint: string | null;
}) {
  return (
    <span className="studio-project-choice">
      <ProjectFavicon project={project} className="studio-project-choice-icon" />
      <span className="studio-project-choice-title">
        {projectDisplayTitle(project, project.title)}
      </span>
      <Hinted className="studio-project-choice-host" hint={hint}>
        {host}
      </Hinted>
    </span>
  );
}

function EmptyState({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="studio-list studio-empty">
      <h3>{title}</h3>
      <p>{detail}</p>
    </div>
  );
}
