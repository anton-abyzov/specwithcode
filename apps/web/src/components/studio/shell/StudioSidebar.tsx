import { useT, useTx } from "../../../i18n";
import { aggregateProjectAttention } from "@specweave-studio/client-runtime/state/projectAttention";
import {
  useAttentionMembers,
  projectAttentionRoots,
  expandAttentionProjects,
} from "../../../studio/useProjectAttention";
import { usePublishRemoteWorkerLaunchers } from "../../../studio/remoteWorkerLaunchers";
import { useAttentionRaise } from "../../../studio/attentionRaise";
import { firstNeedsYouTarget } from "../../../studio/firstNeedsYouTarget";
/**
 * The default sidebar: the personal assistant under Overview, then projects, then a
 * separate Chats section. A project
 * row opens its orchestrator, and the threads a project owns are reached from
 * there; a chat row opens that session. Chats group by date unless the filter
 * menu says otherwise, and the menu's choices are remembered per browser.
 */
import {
  assistantGroupHint,
  assistantGroupsOf,
  assistantMembersOf,
  assistantRowLabel,
  ownSeatOfLinkedAssistant,
  sortAssistantGroups,
  unlinkedAssistantMembers,
} from "../assistantEntries";
import { threadsVisibleWithAide } from "../../../studio/personalAssistant";
import { useAtomValue } from "@effect/atom-react";
import { threadRuntimeCanArchive } from "@specweave-studio/client-runtime/state/models";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@specweave-studio/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";
import { scopedThreadKey, scopeThreadRef } from "@specweave-studio/client-runtime/environment";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type ThreadId,
  type ProjectOrigin,
  type SidebarProjectOrder,
  PERSONAL_ASSISTANT_LABEL,
} from "@specweave-studio/contracts";
import { Link, useLocation, useParams, useSearch } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import {
  ChevronRightIcon,
  LaptopIcon,
  CpuIcon,
  LayoutGridIcon,
  PlusIcon,
  SearchIcon,
  SquarePenIcon,
  WifiOffIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { isCommandPaletteOpen, openCommandPalette } from "../../../commandPaletteBus";
import { AssistantOfferRow } from "./AssistantOfferRow";
import { isElectron } from "../../../env";
import { useComposerDraftStore } from "../../../composerDraftStore";
import { useScratchProject } from "../../../hooks/useScratchProject";
import { requestChatSettings } from "../../../studio/chatSettingsRequest";
import { useLocalStorage } from "../../../hooks/useLocalStorage";
import { useNowMinute } from "../../../hooks/useNowMinute";
import { useOpenChat } from "../../../hooks/useOpenChat";
import { useAideEnabled, useClientSettings } from "../../../hooks/useSettings";
import { useThreadActions } from "../../../hooks/useThreadActions";
import {
  resolveShortcutCommand,
  shortcutLabelForCommand,
  threadJumpIndexFromCommand,
  threadTraversalDirectionFromCommand,
} from "../../../keybindings";
import { isTerminalFocused } from "../../../lib/terminalFocus";
import { isModelPickerOpen } from "../../../modelPickerVisibility";
import { resolveAdjacentThreadId } from "../../Sidebar.logic";
import {
  hasNoCopyHere,
  localCopiesFirst,
  type SidebarProjectGroupMember,
  type SidebarProjectSnapshot,
} from "../../../sidebarProjectGrouping";
import {
  useAllEnvironmentProjectSnapshotsReady,
  useEnvironmentShellLive,
  useProjects,
  useServerConfigs,
  useThreadShells,
} from "../../../state/entities";
import { useEnvironments, usePrimaryEnvironmentId } from "../../../state/environments";
import { useDistinctAssistantIcons } from "../../../hooks/useDistinctAssistantIcons";
import { projectEnvironment } from "../../../state/projects";
import { ChatFilterMenu } from "./ChatFilterMenu";
import { threadLocation } from "../../../studio/threadLocation";
import {
  chatMachineNote,
  chatsShowMachineColumn,
  machineColumnLabel,
  machineFilterOptions,
} from "../../../studio/threadMachineFilter";
import { primaryServerKeybindingsAtom } from "../../../state/server";
import { readEnvironmentScope } from "../../../state/session";
import { threadEnvironment } from "../../../state/threads";
import { useAtomCommand } from "../../../state/use-atom-command";
import { useOrchestrationCommand } from "../../../state/use-orchestration-command";
import { sessionStateSince } from "../../../studio/overviewModel";
import {
  archiveWorkspacePatch,
  isArchivedGroup,
  membersToToggle,
  partitionProjectGroups,
  membersToMark,
  membersToNotify,
  notificationsWorkspacePatch,
  originWorkspacePatch,
  sameNameHints,
  groupNotificationLevel,
} from "../../../studio/projectListVisibility";
import { useProjectLinkSuggestions } from "./useProjectLinkSuggestions";
import {
  projectShowsWaitingCount,
  type ProjectNotificationLevel,
} from "@specweave-studio/shared/projectNotifications";
import {
  checkoutAnsweredMissing,
  checkoutKeyEnvironmentId,
  chooseCoordinatorView,
  coordinatorMachineKey,
} from "../../../studio/projectCoordinatorMachine";
import { useMachineNicknames } from "../../../studio/machineNickname";
import { useMachineIdentities } from "../../../studio/machineIdentity";
import {
  arrangeProjects,
  moveProject,
  rememberPinnedMembers,
  resolveProjectOrder,
  stepProjectInSection,
  toggleProjectPinInSection,
  type ProjectDropTarget,
} from "../../../studio/projectOrder";
import { useSidebarProjectOrder } from "../../../studio/useSidebarProjectOrder";
import {
  currentSidebarChatKey,
  isProjectOwnedChat,
  parseProjectWorkspaceSearch,
} from "../../../studio/projectPaneThreads";
import { checkProjectName, renameTargets, type NamedProject } from "../../../studio/projectRename";
import { useUnreachableHosts } from "../../../studio/unreachableHosts";
import {
  asStandaloneChat,
  chatRequester,
  standaloneChatKeys,
} from "../../../studio/standaloneChats";
import { requestThreadMove } from "../../ThreadMoveDialog";
import { threadMoveBlockedReason } from "../../threadMove.logic";
import { useProjectPaneThreadParam } from "../../../studio/useProjectPaneThreadParam";
import {
  buildChatGroups,
  CHAT_ACTIVITY_FILTERS,
  CHAT_GROUPINGS,
  CHAT_PROJECT_THREAD_CHOICES,
  CHAT_SORTS,
  CHAT_STATUS_FILTERS,
  chatListEmptyMessage,
  compactAge,
  DEFAULT_CHAT_LIST_OPTIONS,
  modelLabel,
  nowFromMinute,
  parseChatListOptions,
  runFailureReason,
  THREAD_TONE_LABELS,
  threadTone,
  threadToneShowsDot,
} from "../../../studio/shellModel";
import { resolveThreadRouteTarget } from "../../../threadRoutes";
import { stackedThreadToast, toastManager } from "../../ui/toast";
import { useSettingsProjectGroups } from "../../settings/useSettingsProjectGroups";
import { SidebarChromeFooter, SidebarChromeHeader } from "../../sidebar/SidebarChrome";
import { InlineButton } from "../../ui/button";
import { MenuItem, MenuSeparator } from "../../ui/menu";
import { SidebarContent, useSidebar } from "../../ui/sidebar";
import { Tip } from "./Tip";
import { PlanProgressChip } from "../PlanProgressChip";
import { useSidebarThreadPlans } from "../../sidebar/SidebarPlanProgress";
import { chatRowPlan, describeThreadPlan } from "../../../studio/threadPlanProgress";
import { canRenameChat, checkChatTitle } from "../../../studio/threadTitles";
import { ModelBadgeMark, useProviderEntriesByEnvironment } from "./ModelBadge";
import { fallbackReason } from "../../chat/ModelStateTag";
import { QuotaAlerts } from "../../usage/alerts/QuotaAlertBanner";
import { TracksMigrationPrompt } from "../../settings/TracksMigrationPrompt";
import { SidebarChatRow } from "./SidebarChatRow";
import {
  designsProjectId,
  displayNameOf,
  ProjectRow,
  SidebarProjectList,
  type ProjectRename,
} from "./SidebarProjectList";

const CHAT_OPTIONS_STORAGE_KEY = "studio:sidebar-chats:v1";
const ChatOptionsSchema = Schema.Struct({
  status: Schema.Literals(CHAT_STATUS_FILTERS),
  activity: Schema.Literals(CHAT_ACTIVITY_FILTERS),
  // Saved before this choice existed, options lack it; they keep their other picks.
  projectThreads: Schema.optionalKey(Schema.Literals(CHAT_PROJECT_THREAD_CHOICES)),
  groupBy: Schema.Literals(CHAT_GROUPINGS),
  sortBy: Schema.Literals(CHAT_SORTS),
});
type StoredChatOptions = typeof ChatOptionsSchema.Type;
// Apart from the options above: its value is a machine id, not one of a fixed set of choices.
const CHAT_MACHINE_STORAGE_KEY = "studio:chats-machine:v1";
const ChatMachineSchema = Schema.NullOr(Schema.String);
const PROJECT_PAGE = 7;
const CHAT_PAGE = 30;

export default function StudioSidebar() {
  const t = useT();
  const tx = useTx();
  const allProjectGroups = useSettingsProjectGroups();
  const allThreads = useThreadShells();
  // While the personal assistant is off (Settings → Persi), it and its chats are
  // left out of every list here. Nothing is deleted; turning it back on shows them.
  const aideEnabled = useAideEnabled();
  const projectGroups = useMemo(
    () => (aideEnabled ? allProjectGroups : allProjectGroups.filter((g) => !isPersonalGroup(g))),
    [aideEnabled, allProjectGroups],
  );
  const threads = useMemo(
    () =>
      threadsVisibleWithAide(
        allThreads,
        allProjectGroups.flatMap((group) => group.memberProjects),
        aideEnabled,
      ),
    [aideEnabled, allProjectGroups, allThreads],
  );
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const { environments } = useEnvironments();
  const nickname = useMachineNicknames();
  const machineIdentity = useMachineIdentities();
  const machineLabels = useMemo(
    () =>
      new Map(
        environments.map((environment) => [
          environment.environmentId,
          nickname(environment.environmentId, environment.label),
        ]),
      ),
    [environments, nickname],
  );
  const savedMachines = useClientSettings((settings) => settings.projectCoordinatorMachines);
  const providerEntries = useProviderEntriesByEnvironment();
  const { isMobile, setOpenMobile } = useSidebar();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const { startNewChat } = useScratchProject();
  const actions = useThreadActions();
  const now = nowFromMinute(useNowMinute());
  const onOverview = useLocation({ select: (location) => location.pathname === "/" });
  const onLiveProcesses = useLocation({
    select: (location) => location.pathname === "/processes",
  });
  const activeProjectKey = useParams({
    strict: false,
    select: (params) => (params as { projectKey?: string }).projectKey ?? null,
  });
  const routeTarget = useParams({
    strict: false,
    select: (params) => resolveThreadRouteTarget(params),
  });
  const routeThreadKey =
    routeTarget?.kind === "server" ? scopedThreadKey(routeTarget.threadRef) : null;
  // A project page names the thread open in its right panel in `?thread=`.
  const paneThreadId = useProjectPaneThreadParam();
  const checkoutKey = useSearch({
    strict: false,
    select: (search) => parseProjectWorkspaceSearch(search as Record<string, unknown>).checkout,
  });
  const [storedOptions, setOptions] = useLocalStorage<StoredChatOptions, StoredChatOptions>(
    CHAT_OPTIONS_STORAGE_KEY,
    DEFAULT_CHAT_LIST_OPTIONS,
    ChatOptionsSchema,
  );
  const options = useMemo(() => parseChatListOptions(storedOptions), [storedOptions]);
  // Saved keys follow linked projects (in the hook) and projects whose folder moved
  // (below); saves remember pinned members.
  const [savedProjectOrder, saveOrder] = useSidebarProjectOrder(projectGroups);
  const projectOrder = useMemo(
    () => resolveProjectOrder(savedProjectOrder, projectGroups),
    [projectGroups, savedProjectOrder],
  );
  const saveProjectOrder = (next: SidebarProjectOrder) =>
    saveOrder(rememberPinnedMembers(next, projectGroups));
  const [showAllProjects, setShowAllProjects] = useState(false);
  const serverConfigs = useServerConfigs();
  const updateProject = useAtomCommand(projectEnvironment.update, { reportFailure: false });
  const updateThreadMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const scratchRootFor = useCallback(
    (environmentId: EnvironmentId) =>
      serverConfigs.get(environmentId)?.scratchWorkspaceRoot ?? null,
    [serverConfigs],
  );
  const [chatLimit, setChatLimit] = useState(CHAT_PAGE);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const projectByMember = useMemo(() => {
    const map = new Map<string, SidebarProjectSnapshot>();
    for (const group of projectGroups)
      for (const member of group.memberProjects)
        map.set(`${member.environmentId}:${member.id}`, group);
    return map;
  }, [projectGroups]);
  // Chats in a machine's "No project" folder are not project threads: they never resolve.
  const chatProjectKeys = useMemo(
    () =>
      standaloneChatKeys(
        projectGroups.flatMap((group) => group.memberProjects),
        scratchRootFor,
      ),
    [projectGroups, scratchRootFor],
  );
  const isStandaloneChat = useCallback(
    (thread: EnvironmentThreadShell) =>
      chatProjectKeys.has(`${thread.environmentId}:${thread.projectId}`),
    [chatProjectKeys],
  );
  const listedThreads = useMemo(
    () => threads.map((thread) => (isStandaloneChat(thread) ? asStandaloneChat(thread) : thread)),
    [isStandaloneChat, threads],
  );
  const unreachable = useUnreachableHosts();
  // Only live snapshots from every host can show a machine has no chats; cached or
  // missing ones cannot.
  const hostsAnswered = useAllEnvironmentProjectSnapshotsReady();
  const locateChat = useCallback(
    (thread: EnvironmentThreadShell) =>
      threadLocation({
        summary: thread.source,
        servingEnvironmentId: thread.environmentId,
        name: (environmentId, fallbackLabel) => {
          const known = machineLabels.get(environmentId as EnvironmentId);
          if (known !== undefined) return known;
          const name = nickname(environmentId, fallbackLabel);
          return fallbackLabel || name !== environmentId ? name : "another machine";
        },
        unreachable,
      }),
    [machineLabels, nickname, unreachable],
  );
  // The checkout each project page shows, as the page itself picks it: a route checkout
  // its machine answers it does not have is dropped there too.
  const allProjects = useProjects();
  const checkoutProjectsLive = useEnvironmentShellLive(
    checkoutKey ? checkoutKeyEnvironmentId(checkoutKey) : null,
  );
  const routeCheckout = checkoutAnsweredMissing({
    key: checkoutKey,
    projects: allProjects,
    environments,
    unreachable,
    projectsLive: checkoutProjectsLive,
  })
    ? null
    : checkoutKey;
  const displayedCheckouts = useMemo(() => {
    const map = new Map<string, SidebarProjectGroupMember>();
    for (const group of projectGroups) {
      // As the page picks it: a linked Persi opens on this window's own seat (1448 AC-20).
      const ownSeat = ownSeatOfLinkedAssistant(group.memberProjects, primaryEnvironmentId);
      const { member } = chooseCoordinatorView({
        members: group.memberProjects,
        checkoutKey: group.projectKey === activeProjectKey ? routeCheckout : null,
        lastViewed: ownSeat ? coordinatorMachineKey(ownSeat) : savedMachines[group.projectKey],
        primaryEnvironmentId,
        unreachable,
      });
      if (member) map.set(group.projectKey, member);
    }
    return map;
  }, [
    activeProjectKey,
    routeCheckout,
    primaryEnvironmentId,
    projectGroups,
    savedMachines,
    unreachable,
  ]);
  const threadByKey = useMemo(
    () => new Map(threads.map((thread) => [`${thread.environmentId}:${thread.id}`, thread])),
    [threads],
  );
  // A project workspace's chat opens in that project's right panel.
  const openChatTarget = useOpenChat();
  const navigateToChat = useCallback(
    (thread: EnvironmentThreadShell) =>
      void openChatTarget({
        environmentId: thread.environmentId,
        threadId: thread.id,
        projectId: thread.projectId,
      }),
    [openChatTarget],
  );
  const attentionScopes = useMemo(
    () =>
      new Map(
        projectGroups.map((group) => {
          const displayed = displayedCheckouts.get(group.projectKey) ?? group.memberProjects[0];
          const logicalId = displayed?.workspaceSettings?.logicalProject?.id;
          return [
            group.projectKey,
            logicalId
              ? group.memberProjects.filter(
                  (member) => member.workspaceSettings?.logicalProject?.id === logicalId,
                )
              : displayed
                ? [displayed]
                : [],
          ];
        }),
      ),
    [projectGroups, displayedCheckouts],
  );
  const attentionProjects = useMemo(() => [...attentionScopes.values()].flat(), [attentionScopes]);
  const attentionMembers = useAttentionMembers(attentionProjects);
  // Alerts read the remote worker launchers from here instead of polling their own.
  usePublishRemoteWorkerLaunchers("sidebar", attentionMembers);
  const raisesAttention = useAttentionRaise();
  const attentionByProject = useMemo(
    () =>
      new Map(
        projectGroups.map((group) => {
          const members = attentionMembers.filter((member) =>
            expandAttentionProjects(attentionScopes.get(group.projectKey) ?? []).some(
              (p) => p.environmentId === member.environmentId && p.id === member.projectId,
            ),
          );
          return [
            group.projectKey,
            aggregateProjectAttention({
              members,
              roots: projectAttentionRoots(threads, members),
              threads,
              raises: raisesAttention,
            }),
          ];
        }),
      ),
    [projectGroups, attentionScopes, attentionMembers, threads, raisesAttention],
  );
  const waitingByProject = useMemo(
    () => new Map([...attentionByProject].map(([key, attention]) => [key, attention.count])),
    [attentionByProject],
  );
  // A row's needs-you count opens the worker that asks, not the project page: an ask
  // counts only on the thread that holds it. Absent when only the coordinator asks,
  // or the asking thread is not loaded here, so the count opens the project as before.
  const openNeedsYouByProject = useMemo(
    () =>
      new Map(
        [...attentionByProject].flatMap(([key, attention]) => {
          const target = firstNeedsYouTarget(attention.roots, attention.remoteAsks);
          if (!target) return [];
          const thread = threadByKey.get(`${target.environmentId}:${target.threadId}`);
          // A worker on another machine may not be loaded here: it opens by its ids.
          const open = thread
            ? () => navigateToChat(thread)
            : () =>
                void openChatTarget({
                  environmentId: target.environmentId as EnvironmentId,
                  threadId: target.threadId as ThreadId,
                });
          return [[key, open] as const];
        }),
      ),
    [attentionByProject, threadByKey, navigateToChat, openChatTarget],
  );
  // The machines' "No project" folders are not projects. Archived projects are listed
  // only under Archived, even while open, and never carry a waiting count: the
  // person archived them, so nothing in them asks for attention here.
  // Projects checks and agents made for themselves leave the main list for Automated,
  // so the main list holds only the person's own projects.
  // A personal assistant is listed only in its own block, even automated or archived.
  const partition = useMemo(
    () => partitionProjectGroups(projectGroups, scratchRootFor),
    [projectGroups, scratchRootFor],
  );
  const listedProjects = partition.listed;
  const automatedProjects = partition.automated.filter((group) => !isPersonalGroup(group));
  const archivedProjects = partition.archived.filter((group) => !isPersonalGroup(group));
  // The open project when it is archived or automated: listed alone under the projects.
  const openSetAside = (() => {
    const archived = archivedProjects.find((group) => group.projectKey === activeProjectKey);
    if (archived) return { group: archived, archived: true };
    const automated = automatedProjects.find((group) => group.projectKey === activeProjectKey);
    return automated ? { group: automated, archived: false } : null;
  })();
  // A chat another machine's project thread asked for groups with that project, or
  // under "From <project> on <machine>" while that thread is not loaded here.
  const requestedBy = useCallback(
    (thread: EnvironmentThreadShell) =>
      chatRequester(thread, {
        isChat: isStandaloneChat,
        thread: (key) => threadByKey.get(key),
        project: (t) => projectByMember.get(`${t.environmentId}:${t.projectId}`),
        words: {
          projectOnMachine: (project, machine) =>
            tx("From {project} on {machine}", { project, machine }),
          project: (project) => tx("From {project}", { project }),
          machine: (machine) => tx("From {machine}", { machine }),
        },
      }),
    [isStandaloneChat, projectByMember, threadByKey, tx],
  );
  const chatGroupInput = useMemo(
    () => ({
      now,
      projectLabel: (thread: EnvironmentThreadShell) =>
        requestedBy(thread)?.label ??
        projectByMember.get(`${thread.environmentId}:${thread.projectId}`)?.displayName ??
        "No project",
      machine: (thread: EnvironmentThreadShell) => {
        const location = locateChat(thread);
        return { id: location.executionMachineId, label: location.label.split(" → ").at(-1)! };
      },
      // Threads a project started open from its project row, not from the chat list.
      isProjectThread: (thread: EnvironmentThreadShell) => {
        if (requestedBy(thread)?.group !== undefined) return true;
        const group = projectByMember.get(`${thread.environmentId}:${thread.projectId}`);
        return isProjectOwnedChat(thread, group, {
          displayedCheckout: group ? displayedCheckouts.get(group.projectKey) : undefined,
          lookup: (threadId) => threadByKey.get(`${thread.environmentId}:${threadId}`),
        });
      },
    }),
    [displayedCheckouts, locateChat, now, projectByMember, requestedBy, threadByKey],
  );
  // Every chat the list could show whatever its status and activity filters say, so the
  // column and the machine choices hold still while those filters change.
  const chatsAnyState = useMemo(
    () =>
      buildChatGroups(
        listedThreads,
        { ...options, status: "all", activity: "any", groupBy: "none" },
        chatGroupInput,
      ).flatMap((group) => group.threads),
    [chatGroupInput, listedThreads, options],
  );
  const machineOptions = useMemo(
    () =>
      machineFilterOptions(chatsAnyState, (thread) => {
        const location = locateChat(thread);
        return {
          machineId: location.executionMachineId,
          label: location.label.split(" → ").at(-1)!,
        };
      }),
    [chatsAnyState, locateChat],
  );
  const [storedMachine, setStoredMachine] = useLocalStorage<string | null, string | null>(
    CHAT_MACHINE_STORAGE_KEY,
    null,
    ChatMachineSchema,
  );
  const machineFilter = machineOptions.some((option) => option.machineId === storedMachine)
    ? storedMachine
    : null;
  const machineFilterLabel =
    machineOptions.find((option) => option.machineId === machineFilter)?.label ?? null;
  // Once every host has answered, a machine with no chat left lets the filter go for
  // good, so a chat that comes back there later is not hidden unasked. A machine whose
  // chats are only hidden by the "Agent threads" choice keeps its filter for later.
  const staleMachine = useMemo(
    () =>
      storedMachine !== null &&
      machineFilter === null &&
      hostsAnswered &&
      !buildChatGroups(
        listedThreads,
        { ...options, status: "all", activity: "any", projectThreads: "show", groupBy: "none" },
        chatGroupInput,
      ).some((group) =>
        group.threads.some((thread) => locateChat(thread).executionMachineId === storedMachine),
      ),
    [
      chatGroupInput,
      hostsAnswered,
      listedThreads,
      locateChat,
      machineFilter,
      options,
      storedMachine,
    ],
  );
  useEffect(() => {
    if (staleMachine) setStoredMachine(null);
  }, [setStoredMachine, staleMachine]);
  const machineThreads = useMemo(
    () =>
      machineFilter === null
        ? listedThreads
        : listedThreads.filter((thread) => locateChat(thread).executionMachineId === machineFilter),
    [listedThreads, locateChat, machineFilter],
  );
  const chatGroups = useMemo(
    () => buildChatGroups(machineThreads, options, chatGroupInput),
    [chatGroupInput, machineThreads, options],
  );
  // Headings already name the machine when the list is grouped by it.
  const showMachineColumn =
    options.groupBy !== "machine" &&
    chatsShowMachineColumn({
      machineIds: machineOptions.map((option) => option.machineId),
      primaryEnvironmentId,
      anyMoved: chatsAnyState.some((thread) => locateChat(thread).moved),
    });
  const chatTotal = chatGroups.reduce((sum, group) => sum + group.threads.length, 0);
  // Only worked out for an empty list: whether project threads are all that is left out.
  const hiddenProjectThreads = useMemo(
    () =>
      chatTotal > 0 || options.projectThreads === "show"
        ? 0
        : buildChatGroups(
            machineThreads,
            { ...options, projectThreads: "show" },
            chatGroupInput,
          ).reduce((sum, group) => sum + group.threads.length, 0),
    [chatGroupInput, chatTotal, machineThreads, options],
  );
  const chatTools = (
    <ChatFilterMenu
      options={options}
      onChange={setOptions}
      machines={machineOptions}
      machine={machineFilter}
      onMachineChange={setStoredMachine}
    />
  );
  // A menu closes on click, so a refused action has to say so somewhere else.
  const reportFailure = async (
    failureTitle: string,
    pending: Promise<AtomCommandResult<unknown, unknown>>,
  ): Promise<void> => {
    const result = await pending;
    if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
    const cause = squashAtomCommandFailure(result);
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: failureTitle,
        description: cause instanceof Error ? cause.message : tx("Try again in a moment."),
      }),
    );
  };
  // What is on screen, in order: collapsed headings and the page limit both count.
  const visibleChatGroups = useMemo(() => {
    const visible: Array<{
      group: (typeof chatGroups)[number];
      isCollapsed: boolean;
      rows: (typeof chatGroups)[number]["threads"];
    }> = [];
    let left = chatLimit;
    for (const group of chatGroups) {
      if (left <= 0) break;
      const isCollapsed = collapsed[group.key] === true;
      const rows = isCollapsed ? [] : group.threads.slice(0, left);
      left -= rows.length;
      visible.push({ group, isCollapsed, rows });
    }
    return visible;
  }, [chatGroups, chatLimit, collapsed]);
  const visibleChats = useMemo(
    () => visibleChatGroups.flatMap((entry) => entry.rows),
    [visibleChatGroups],
  );
  const { plans: chatPlans, loaders: chatPlanLoaders } = useSidebarThreadPlans(visibleChats);
  // The full-page chat, or on a project page the chat open in its right panel.
  const currentChatKey = currentSidebarChatKey({
    routeThreadKey,
    paneThreadId,
    activeProjectKey,
    chats: visibleChats,
    keyOf: (thread) => scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
    idOf: (thread) => thread.id,
    projectKeyOf: (thread) =>
      projectByMember.get(`${thread.environmentId}:${thread.projectId}`)?.projectKey ?? null,
  });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || isCommandPaletteOpen() || isModelPickerOpen())
        return;
      // An open dialog or menu owns the keyboard; jumping chats behind it would lose its work.
      if (document.querySelector('[role="dialog"], [role="menu"], [role="listbox"]')) return;
      const command = resolveShortcutCommand(event, keybindings, {
        platform: navigator.platform,
        context: {
          terminalFocus: isTerminalFocused(),
          modelPickerOpen: false,
          isWeb: !isElectron,
          isDesktop: isElectron,
        },
      });
      const keys = visibleChats.map((thread) =>
        scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
      );
      const direction = threadTraversalDirectionFromCommand(command);
      const jumpIndex = direction === null ? threadJumpIndexFromCommand(command ?? "") : null;
      const targetKey =
        direction !== null
          ? resolveAdjacentThreadId({
              threadIds: keys,
              // A chat the filter hides is not in the list; start from the list's edge instead.
              currentThreadId:
                currentChatKey !== null && keys.includes(currentChatKey) ? currentChatKey : null,
              direction,
            })
          : jumpIndex !== null
            ? (keys[jumpIndex] ?? null)
            : null;
      const target = targetKey === null ? undefined : visibleChats[keys.indexOf(targetKey)];
      if (!target) return;
      event.preventDefault();
      event.stopPropagation();
      navigateToChat(target);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [currentChatKey, keybindings, navigateToChat, visibleChats]);

  const closeMobile = () => {
    if (isMobile) setOpenMobile(false);
  };
  const newChat = () => {
    closeMobile();
    const selectedProject = activeProjectKey ? displayedCheckouts.get(activeProjectKey) : undefined;
    if (activeProjectKey && !selectedProject) {
      toastManager.add({
        type: "error",
        title: tx("Project machine unavailable"),
        description: tx("Choose an available machine before starting a new chat."),
      });
      return;
    }
    const currentEnvironment =
      routeTarget?.kind === "server"
        ? routeTarget.threadRef.environmentId
        : routeTarget?.kind === "draft"
          ? useComposerDraftStore.getState().getDraftSession(routeTarget.draftId)?.environmentId
          : selectedProject?.environmentId;
    void startNewChat((currentEnvironment ?? primaryEnvironmentId) as EnvironmentId | null);
  };
  const openChat = (thread: EnvironmentThreadShell) => {
    closeMobile();
    navigateToChat(thread);
  };

  // Archives or restores the project on every machine that has it.
  const setGroupArchived = async (group: SidebarProjectSnapshot, archived: boolean) => {
    for (const member of membersToToggle(group, archived, scratchRootFor)) {
      const result = await updateProject({
        environmentId: member.environmentId,
        input: {
          projectId: member.id,
          workspaceSettings: archiveWorkspacePatch(member, archived),
        },
      });
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const cause = squashAtomCommandFailure(result);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: tx(archived ? "Could not archive {name}" : "Could not restore {name}", {
              name: displayNameOf(group, displayedCheckouts.get(group.projectKey)),
            }),
            description: cause instanceof Error ? cause.message : tx("Try again in a moment."),
          }),
        );
        return;
      }
    }
  };
  // Moves the project to or from Automated on every machine that has it.
  const setGroupOrigin = async (group: SidebarProjectSnapshot, origin: ProjectOrigin) => {
    for (const member of membersToMark(group, origin, scratchRootFor)) {
      const result = await updateProject({
        environmentId: member.environmentId,
        input: { projectId: member.id, workspaceSettings: originWorkspacePatch(member, origin) },
      });
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const cause = squashAtomCommandFailure(result);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: tx("Could not move {name}", {
              name: displayNameOf(group, displayedCheckouts.get(group.projectKey)),
            }),
            description: cause instanceof Error ? cause.message : tx("Try again in a moment."),
          }),
        );
        return;
      }
    }
  };
  // Sets how loudly the project alerts on every machine that has it.
  const setGroupNotifications = async (
    group: SidebarProjectSnapshot,
    level: ProjectNotificationLevel,
  ) => {
    for (const member of membersToNotify(group, level, scratchRootFor)) {
      const result = await updateProject({
        environmentId: member.environmentId,
        input: {
          projectId: member.id,
          workspaceSettings: notificationsWorkspacePatch(member, level),
        },
      });
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const cause = squashAtomCommandFailure(result);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: tx("Could not change notifications for {name}", {
              name: displayNameOf(group, displayedCheckouts.get(group.projectKey)),
            }),
            description: cause instanceof Error ? cause.message : tx("Try again in a moment."),
          }),
        );
        return;
      }
    }
  };
  // The level the row shows: the one saved on the checkout the project page opens.
  const notificationsFor = (group: SidebarProjectSnapshot) =>
    groupNotificationLevel(
      group,
      displayedCheckouts.get(group.projectKey) ?? group.memberProjects[0] ?? null,
      scratchRootFor,
    );
  // Renames a project wherever it lives; the first machine that refuses says why.
  const renameGroup = async (group: SidebarProjectSnapshot, name: string) => {
    const plan = renameTargets(group.memberProjects, name);
    if ("error" in plan) return plan.error;
    for (const [index, member] of plan.targets.entries()) {
      const result = await updateProject({
        environmentId: member.environmentId,
        input: {
          projectId: member.id,
          title: name,
          // A shared name is written only by the coordinator that owned it when the edit began.
          ...(member.workspaceSettings?.logicalProject
            ? { workspaceSettings: { expectedRevision: member.workspaceSettings.revision } }
            : {}),
        },
      });
      if (result._tag === "Success" || isAtomCommandInterrupted(result)) continue;
      const cause = squashAtomCommandFailure(result);
      const reason =
        cause instanceof Error ? cause.message : tx("Could not rename the project. Try again.");
      return index > 0 && member.environmentLabel
        ? `${member.environmentLabel}: ${reason}`
        : reason;
    }
    return null;
  };
  // Every project the sidebar can show, archived ones too, so no two share a name.
  const namedProjects: NamedProject[] = [
    ...listedProjects.map((group) => ({ group, archived: false })),
    ...partition.automated.map((group) => ({ group, archived: false })),
    ...partition.archived.map((group) => ({ group, archived: true })),
  ].map(({ group, archived }) => ({
    projectKey: group.projectKey,
    name: displayNameOf(group, displayedCheckouts.get(group.projectKey)),
    archived,
  }));
  const designsFor = (group: SidebarProjectSnapshot) =>
    designsProjectId(
      group,
      displayedCheckouts.get(group.projectKey),
      primaryEnvironmentId,
      scratchRootFor,
    );
  const renameFor = (group: SidebarProjectSnapshot): ProjectRename => {
    const current = namedProjects.find((entry) => entry.projectKey === group.projectKey) ?? {
      projectKey: group.projectKey,
      name: displayNameOf(group, displayedCheckouts.get(group.projectKey)),
      archived: false,
    };
    return {
      check: (draft) => checkProjectName({ draft, current, others: namedProjects }),
      commit: (name) => renameGroup(group, name),
    };
  };
  // Chats a person started rename in place; a coordinator keeps the titles it gives.
  const chatRenameFor = (thread: EnvironmentThreadShell): ProjectRename | undefined =>
    !canRenameChat(
      thread,
      readEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope),
    )
      ? undefined
      : {
          check: (draft) => checkChatTitle(draft, thread.title),
          commit: async (title) => {
            const result = await updateThreadMetadata({
              environmentId: thread.environmentId,
              input: { threadId: thread.id, title },
            });
            if (result._tag === "Success" || isAtomCommandInterrupted(result)) return null;
            const cause = squashAtomCommandFailure(result);
            return cause instanceof Error
              ? cause.message
              : tx("Could not rename this chat. Try again.");
          },
        };
  // A personal assistant is not a code project: it sits under Overview, ahead of every
  // project and outside the project paging, so it is always one click away.
  // Linked seats are one row with no machine name; one that is not joined keeps its
  // own row and says so. A duplicate from before one seat per machine is marked extra.
  // Archived and automated ones are listed here too, never under Automated or Archived.
  const assistantGroups = assistantGroupsOf(partition);
  const assistantMembers = assistantMembersOf(assistantGroups);
  const assistants = sortAssistantGroups(assistantGroups, assistantMembers, primaryEnvironmentId);
  // Only while every machine answers, so each window works from the same list.
  // Linked seats share one icon; unlinked assistants keep distinct icons.
  useDistinctAssistantIcons(
    unlinkedAssistantMembers(assistantMembers),
    environments.length > 0 && unreachable.size === 0,
  );
  const assistantMachine = (id: string) => machineLabels.get(id as EnvironmentId);
  const assistantHint = (group: SidebarProjectSnapshot) => {
    const hint = assistantGroupHint(group, assistantMembers, assistantMachine, environments.length);
    return hint === undefined ? undefined : tx(hint);
  };
  const assistantLabel = (group: SidebarProjectSnapshot) => {
    const label = assistantRowLabel(group, assistantMembers, assistantMachine);
    return label === undefined ? undefined : tx(label.text, label.values);
  };
  // Pinned projects lead, then the rest, both in the person's order. Among the rest, the
  // ones this device can run come first; projects only on other machines follow, labelled.
  const ordered = arrangeProjects(
    listedProjects.filter((group) => !isPersonalGroup(group)),
    projectOrder,
  );
  const arranged = { pinned: ordered.pinned, unpinned: localCopiesFirst(ordered.unpinned) };
  const codeProjects = [...arranged.pinned, ...arranged.unpinned];
  // What "use it until it resets" can cover: each listed project, on every machine.
  const boostProjects = codeProjects.map((group) => ({
    name: displayNameOf(group, displayedCheckouts.get(group.projectKey)),
    ids: [...new Set([group.id, ...(group.memberProjectRefs ?? []).map((ref) => ref.projectId)])],
    modelSelection: group.defaultModelSelection ?? null,
  }));
  // A row with no copy here names its machine in a colored chip; its hint does not repeat it.
  const nameHints = sameNameHints(
    codeProjects,
    (group) => displayNameOf(group, displayedCheckouts.get(group.projectKey)),
    hasNoCopyHere,
  );
  const linkSuggestions = useProjectLinkSuggestions(codeProjects, scratchRootFor);
  const listedKeys = {
    pinned: arranged.pinned.map((group) => group.projectKey),
    unpinned: arranged.unpinned.map((group) => group.projectKey),
  };
  const pinnedKeys = new Set(listedKeys.pinned);
  const elsewhereKeys = new Set(
    codeProjects.filter(hasNoCopyHere).map((group) => group.projectKey),
  );
  const folded = !showAllProjects && codeProjects.length > PROJECT_PAGE + 1;
  const shownWhenFolded = (group: SidebarProjectSnapshot, index: number) =>
    index < PROJECT_PAGE ||
    pinnedKeys.has(group.projectKey) ||
    group.projectKey === activeProjectKey ||
    (waitingByProject.get(group.projectKey) ?? 0) > 0;
  const visibleProjects = folded ? codeProjects.filter(shownWhenFolded) : codeProjects;
  const hiddenProjects = codeProjects.length - visibleProjects.length;
  // A project moved or unpinned into the folded part of the list unfolds it, so it
  // stays in view. Its new place counts the section it shows in.
  const saveRevealing = (projectKey: string, next: ReturnType<typeof moveProject>) => {
    if (folded) {
      const after = arrangeProjects(codeProjects, next);
      const shown = [...after.pinned, ...localCopiesFirst(after.unpinned)];
      const index = shown.findIndex((group) => group.projectKey === projectKey);
      const pinnedAfter = after.pinned.some((group) => group.projectKey === projectKey);
      const hidden =
        index >= PROJECT_PAGE &&
        !pinnedAfter &&
        projectKey !== activeProjectKey &&
        (waitingByProject.get(projectKey) ?? 0) === 0;
      if (hidden) setShowAllProjects(true);
    }
    saveProjectOrder(next);
  };
  const moveProjectTo = (projectKey: string, target: ProjectDropTarget) =>
    saveRevealing(projectKey, moveProject(projectOrder, listedKeys, projectKey, target));
  // With the switch off here: "Use my Persi on <machine>" opens it (1448 AC-11).
  const personalSeats = projectGroups.filter(isPersonalGroup).flatMap((g) => g.memberProjects);
  // Set-aside projects the sidebar still lists: the open one, and any project checks
  // made that waits on the person (a folder-name guess may be real work), so its count
  // is never hidden. Archived ones never ask for anything here.
  const setAsideRows = [
    ...(openSetAside ? [openSetAside] : []),
    ...automatedProjects
      .filter(
        (group) =>
          group.projectKey !== activeProjectKey &&
          projectShowsWaitingCount(notificationsFor(group)) &&
          (waitingByProject.get(group.projectKey) ?? 0) > 0,
      )
      .map((group) => ({ group, archived: false })),
  ];
  const newChatShortcut = shortcutLabelForCommand(keybindings, "chat.new");
  const searchShortcut = shortcutLabelForCommand(keybindings, "commandPalette.toggle");

  return (
    <>
      {linkSuggestions.dialog}
      <SidebarChromeHeader isElectron={isElectron} />
      <SidebarContent>
        <div className="sws-sidebar">
          <div className="sws-side-actions">
            <button type="button" className="sws-side-row" onClick={newChat}>
              <SquarePenIcon aria-hidden />
              <span className="sws-side-row-label">{tx("New chat")}</span>
              {newChatShortcut ? <kbd className="sws-kbd">{newChatShortcut}</kbd> : null}
            </button>
            <button
              type="button"
              className="sws-side-row"
              onClick={() => {
                closeMobile();
                openCommandPalette();
              }}
            >
              <SearchIcon aria-hidden />
              <span className="sws-side-row-label">{tx("Search")}</span>
              {searchShortcut ? <kbd className="sws-kbd">{searchShortcut}</kbd> : null}
            </button>
            <Link
              to="/"
              className="sws-side-row"
              aria-current={onOverview ? "page" : undefined}
              onClick={closeMobile}
            >
              <LayoutGridIcon aria-hidden />
              <span className="sws-side-row-label">{tx("Overview")}</span>
            </Link>
            <Link
              to="/processes"
              className="sws-side-row"
              aria-current={onLiveProcesses ? "page" : undefined}
              onClick={closeMobile}
            >
              <CpuIcon aria-hidden />
              <span className="sws-side-row-label">{tx("Live Processes")}</span>
            </Link>
            {aideEnabled ? (
              <AssistantOfferRow
                assistants={personalSeats}
                ownEnvironmentId={primaryEnvironmentId}
                ownMachineLabel={assistantMachine(primaryEnvironmentId ?? "") ?? null}
                machineCount={environments.length}
                onOpen={closeMobile}
              />
            ) : null}
            {assistants.length > 0 ? (
              <ul className="sws-side-list" aria-label={tx(PERSONAL_ASSISTANT_LABEL)}>
                {assistants.map((group) => (
                  <ProjectRow
                    key={group.projectKey}
                    group={group}
                    displayedProject={displayedCheckouts.get(group.projectKey)}
                    archived={isArchivedGroup(group, scratchRootFor)}
                    // An archived one asks for nothing here, as under Archived.
                    waiting={
                      isArchivedGroup(group, scratchRootFor)
                        ? 0
                        : (waitingByProject.get(group.projectKey) ?? 0)
                    }
                    attentionLabel={attentionByProject.get(group.projectKey)?.label}
                    attentionComplete={attentionByProject.get(group.projectKey)?.complete}
                    onOpenNeedsYou={openNeedsYouByProject.get(group.projectKey)}
                    current={group.projectKey === activeProjectKey}
                    hint={assistantHint(group)}
                    label={assistantLabel(group)}
                    onOpen={closeMobile}
                    onArchive={(archived) => void setGroupArchived(group, archived)}
                    notifications={notificationsFor(group)}
                    onNotificationsChange={(level) => void setGroupNotifications(group, level)}
                    rename={renameFor(group)}
                    designsProjectId={designsFor(group)}
                  />
                ))}
              </ul>
            ) : null}
          </div>

          <QuotaAlerts onOpen={closeMobile} projects={boostProjects} />
          <TracksMigrationPrompt projects={boostProjects} />

          <div className="sws-side-section" role="group" aria-labelledby="sws-side-projects">
            <div className="sws-side-heading">
              <h2 id="sws-side-projects">{tx("Projects")}</h2>
              <Tip label={tx("New project")}>
                <button
                  type="button"
                  className="sws-icon-button"
                  aria-label={tx("Add project")}
                  onClick={() => {
                    closeMobile();
                    openCommandPalette({ open: "add-project" });
                  }}
                >
                  <PlusIcon aria-hidden />
                </button>
              </Tip>
            </div>
            {codeProjects.length === 0 && setAsideRows.length === 0 ? (
              <p className="sws-side-empty">
                {automatedProjects.length + archivedProjects.length > 0 ? (
                  <InlineButton
                    tone="muted"
                    className="[--inline-button-text-align:start] [--inline-button-white-space:normal]"
                    data-set-aside-link=""
                    render={<Link to="/settings/archived" onClick={closeMobile} />}
                  >
                    {tx("Your projects are archived. Open them in Settings > Projects > Archive.")}
                  </InlineButton>
                ) : (
                  tx("No projects yet. Create one or open a folder.")
                )}
              </p>
            ) : (
              <SidebarProjectList
                visible={{
                  pinned: visibleProjects.filter((group) => pinnedKeys.has(group.projectKey)),
                  unpinned: visibleProjects.filter((group) => !pinnedKeys.has(group.projectKey)),
                }}
                listedKeys={listedKeys}
                rowState={(group) => ({
                  displayedProject: displayedCheckouts.get(group.projectKey),
                  archived: isArchivedGroup(group, scratchRootFor),
                  waiting: waitingByProject.get(group.projectKey) ?? 0,
                  attentionLabel: attentionByProject.get(group.projectKey)?.label,
                  attentionComplete: attentionByProject.get(group.projectKey)?.complete,
                  onOpenNeedsYou: openNeedsYouByProject.get(group.projectKey),
                  current: group.projectKey === activeProjectKey,
                  hint: nameHints.get(group.projectKey),
                  linkSuggestion: linkSuggestions.suggestionFor(group),
                  rename: renameFor(group),
                  designsProjectId: designsFor(group),
                  notifications: notificationsFor(group),
                })}
                onOpen={closeMobile}
                onMove={moveProjectTo}
                onStep={(projectKey, direction) => {
                  const target = stepProjectInSection(
                    listedKeys,
                    elsewhereKeys,
                    projectKey,
                    direction,
                  );
                  if (target) moveProjectTo(projectKey, target);
                }}
                canStep={(projectKey, direction) =>
                  stepProjectInSection(listedKeys, elsewhereKeys, projectKey, direction) !== null
                }
                onPin={(projectKey) =>
                  saveRevealing(
                    projectKey,
                    toggleProjectPinInSection(projectOrder, listedKeys, elsewhereKeys, projectKey),
                  )
                }
                onArchive={(group, archived) => void setGroupArchived(group, archived)}
                onOriginChange={(group, origin) => void setGroupOrigin(group, origin)}
                onNotificationsChange={(group, level) => void setGroupNotifications(group, level)}
              />
            )}
            {hiddenProjects > 0 || (showAllProjects && codeProjects.length > PROJECT_PAGE + 1) ? (
              <button
                type="button"
                className="sws-side-more"
                aria-expanded={showAllProjects}
                onClick={() => setShowAllProjects((value) => !value)}
              >
                {showAllProjects
                  ? tx("Show fewer")
                  : tx("Show {count} more", { count: hiddenProjects })}
              </button>
            ) : null}
            {/* Archived and automated projects live in Settings > Projects > Archive. The one open
                now stays here, so the page's project is never missing from the list. */}
            {setAsideRows.length > 0 ? (
              <ul className="sws-side-list" aria-label={tx("Open or waiting projects")}>
                {setAsideRows.map(({ group, archived }) => (
                  <ProjectRow
                    key={group.projectKey}
                    group={group}
                    displayedProject={displayedCheckouts.get(group.projectKey)}
                    archived={archived}
                    automated={!archived}
                    waiting={archived ? 0 : (waitingByProject.get(group.projectKey) ?? 0)}
                    attentionLabel={
                      archived ? undefined : attentionByProject.get(group.projectKey)?.label
                    }
                    attentionComplete={
                      archived ? undefined : attentionByProject.get(group.projectKey)?.complete
                    }
                    onOpenNeedsYou={
                      archived ? undefined : openNeedsYouByProject.get(group.projectKey)
                    }
                    current={group.projectKey === activeProjectKey}
                    onOpen={closeMobile}
                    onArchive={(next) => void setGroupArchived(group, next)}
                    onOriginChange={
                      archived ? undefined : (origin) => void setGroupOrigin(group, origin)
                    }
                    notifications={notificationsFor(group)}
                    onNotificationsChange={(level) => void setGroupNotifications(group, level)}
                    rename={renameFor(group)}
                    designsProjectId={designsFor(group)}
                  />
                ))}
              </ul>
            ) : null}
          </div>

          <div
            className="sws-side-section sws-side-chats"
            role="group"
            aria-labelledby="sws-side-chats"
          >
            {/* Mounted once, apart from the groups: a choice that regroups the list must
                not take the open menu and the keyboard with it. */}
            {chatPlanLoaders}
            <div className="sws-side-heading">
              <h2 id="sws-side-chats">{tx("Chats")}</h2>
              <div className="sws-side-heading-tools">
                {chatTools}
                <Tip label={tx("New chat")}>
                  <button
                    type="button"
                    className="sws-icon-button"
                    aria-label={tx("New chat")}
                    onClick={newChat}
                  >
                    <PlusIcon aria-hidden />
                  </button>
                </Tip>
              </div>
            </div>
            {machineFilterLabel ? (
              <span className="sws-unplanned-notice sws-chat-machine-pill" data-chat-machine-pill>
                <button
                  type="button"
                  className="sws-unplanned-filter"
                  aria-pressed
                  aria-label={tx("Showing chats on {machine}. Show all machines", {
                    machine: machineFilterLabel,
                  })}
                  onClick={() => setStoredMachine(null)}
                >
                  <LaptopIcon aria-hidden />
                  {tx("On {machine}", { machine: machineFilterLabel })}
                  <span className="sws-unplanned-clear">{tx("Show all")}</span>
                </button>
              </span>
            ) : null}
            {chatTotal === 0 ? (
              <p className="sws-side-empty" role="status">
                {machineFilterLabel !== null
                  ? tx("No chats on {machine} match this filter.", { machine: machineFilterLabel })
                  : tx(chatListEmptyMessage(options, hiddenProjectThreads))}
              </p>
            ) : (
              visibleChatGroups.map(({ group, isCollapsed, rows }, groupIndex) => {
                // By position: a translated or non-Latin group key would reduce to the same id.
                const headingId = `sws-chats-${groupIndex}`;
                const titled = options.groupBy !== "none";
                return (
                  <div
                    key={group.key}
                    className="sws-side-group"
                    {...(titled ? { role: "group", "aria-labelledby": headingId } : {})}
                  >
                    {titled ? (
                      <div className="sws-side-heading sws-side-subheading-row">
                        <h3 id={headingId} className="sws-side-subheading">
                          <button
                            type="button"
                            aria-expanded={!isCollapsed}
                            onClick={() =>
                              setCollapsed((previous) => ({
                                ...previous,
                                [group.key]: !isCollapsed,
                              }))
                            }
                          >
                            {options.groupBy === "machine" ||
                            (options.groupBy === "project" && group.label !== "No project")
                              ? group.label
                              : tx(group.label)}
                            <span className="sr-only">
                              , {t("sidebar.chatCount", { count: group.threads.length })}
                            </span>
                            <ChevronRightIcon aria-hidden data-open={!isCollapsed} />
                          </button>
                        </h3>
                      </div>
                    ) : null}
                    <ul className="sws-side-list">
                      {rows.map((thread) => {
                        const key = scopedThreadKey(
                          scopeThreadRef(thread.environmentId, thread.id),
                        );
                        const currentModel = thread.modelIdentity?.current ?? thread.modelSelection;
                        const entry =
                          providerEntries.get(thread.environmentId)?.get(currentModel.instanceId) ??
                          null;
                        const label = modelLabel(
                          entry,
                          currentModel.instanceId,
                          currentModel.model,
                        );
                        const preferred = thread.modelIdentity?.preferred;
                        const preferredLabel = preferred
                          ? modelLabel(
                              providerEntries
                                .get(thread.environmentId)
                                ?.get(preferred.instanceId) ?? null,
                              preferred.instanceId,
                              preferred.model,
                            ).full
                          : null;
                        const stateDescription = preferredLabel
                          ? thread.modelIdentity?.kind === "fallback"
                            ? `, ${tx("fallback for {model} ({reason})", {
                                model: preferredLabel,
                                reason: fallbackReason(thread.modelIdentity),
                              })}`
                            : `, ${tx("saved model {model}", { model: preferredLabel })}`
                          : "";
                        // This machine is never offline (see isEnvironmentUnreachable);
                        // the check here keeps its chats from ever showing it.
                        const hostOffline =
                          thread.environmentId !== primaryEnvironmentId &&
                          unreachable.has(thread.environmentId);
                        const tone = threadTone(thread, hostOffline);
                        // A chat names its machine when it is not this one, and
                        // says when that machine can't be reached.
                        const machine =
                          thread.environmentId === primaryEnvironmentId
                            ? null
                            : (machineLabels.get(thread.environmentId) ?? null);
                        // Once a chat runs away from the machine it lives on, the note
                        // says both ("Lives on M4 · runs on Minis").
                        const location = locateChat(thread);
                        const executionName = location.label.split(" → ").at(-1)!;
                        const namedMachine = showMachineColumn
                          ? location.label
                          : options.groupBy === "machine"
                            ? executionName
                            : machine;
                        // The mark follows the machine the column names, which a moved
                        // chat's serving machine is not.
                        const executionOffline =
                          location.executionMachineId !== primaryEnvironmentId &&
                          unreachable.has(location.executionMachineId);
                        const machineNote = chatMachineNote(
                          {
                            location,
                            offlineHost: hostOffline ? (machine ?? tx("Its machine")) : null,
                            runsElsewhere: location.executionMachineId !== thread.environmentId,
                            executionName,
                            executionOffline,
                            namedMachine,
                          },
                          tx,
                        );
                        const title = thread.title || tx("Untitled chat");
                        const project = projectByMember.get(
                          `${thread.environmentId}:${thread.projectId}`,
                        );
                        const plan = chatPlans.get(key) ?? null;
                        const rowPlan = chatRowPlan(plan, tone);
                        const failure =
                          tone === "failed" ? runFailureReason(thread.runtime?.lastError) : null;
                        const ref = scopeThreadRef(thread.environmentId, thread.id);
                        return (
                          <SidebarChatRow
                            key={key}
                            title={thread.title}
                            tone={tone}
                            tip={`${title}${failure ? ` · ${tx("Run failed")}: ${failure}` : ""} · ${label.full}${stateDescription}${project ? ` · ${project.displayName}` : ""}${machineNote ? ` · ${machineNote}` : ""} · ${compactAge(sessionStateSince(thread), now)}${plan ? ` · ${describeThreadPlan(plan)}` : ""}`}
                            current={currentChatKey === key}
                            icon={
                              <ModelBadgeMark
                                entry={entry}
                                instanceId={currentModel.instanceId}
                                provider={label.provider}
                              />
                            }
                            plan={
                              rowPlan ? (
                                <PlanProgressChip plan={rowPlan} tip={false} compact />
                              ) : null
                            }
                            onOpen={() => openChat(thread)}
                            rename={chatRenameFor(thread)}
                            menuItems={
                              <>
                                {isStandaloneChat(thread) ? (
                                  // A chat is never resolved; it joins a project or is archived.
                                  serverConfigs.get(thread.environmentId)?.environment?.capabilities
                                    .threadProjectMove === true ? (
                                    <MenuItem
                                      disabled={threadMoveBlockedReason(thread, undefined) !== null}
                                      onClick={() => void requestThreadMove(ref)}
                                    >
                                      {tx("Move to project…")}
                                    </MenuItem>
                                  ) : null
                                ) : thread.settledOverride === "settled" ? (
                                  <MenuItem
                                    onClick={() =>
                                      void reportFailure(
                                        tx("Could not reopen this chat"),
                                        actions.unsettleThread(ref),
                                      )
                                    }
                                  >
                                    {tx("Reopen")}
                                  </MenuItem>
                                ) : (
                                  <MenuItem
                                    onClick={() =>
                                      void reportFailure(
                                        tx("Could not resolve this chat"),
                                        actions.settleThread(ref),
                                      )
                                    }
                                  >
                                    {tx("Resolve")}
                                  </MenuItem>
                                )}
                                {isStandaloneChat(thread) ? (
                                  <MenuItem
                                    onClick={() =>
                                      requestChatSettings({
                                        environmentId: thread.environmentId,
                                        threadRef: ref,
                                      })
                                    }
                                  >
                                    {tx("Chat settings")}
                                  </MenuItem>
                                ) : null}
                                <MenuSeparator />
                                <MenuItem
                                  disabled={!threadRuntimeCanArchive(thread.runtime)}
                                  onClick={() =>
                                    void reportFailure(
                                      tx("Could not archive this chat"),
                                      actions.archiveThread(ref),
                                    )
                                  }
                                >
                                  {tx("Archive")}
                                </MenuItem>
                              </>
                            }
                          >
                            <span className="sr-only">
                              , {label.full}
                              {stateDescription}, {tx(THREAD_TONE_LABELS[tone])}
                              {machineNote ? `, ${machineNote}` : ""}
                            </span>
                            {threadToneShowsDot(tone) ? (
                              <span className="sws-dot" data-tone={tone} aria-hidden />
                            ) : null}
                            {showMachineColumn ? (
                              // Last, so every row's machine ends at the same edge.
                              <span
                                className="sws-row-machine machine-mark"
                                data-machine-color={
                                  machineIdentity(location.executionMachineId).color
                                }
                                aria-hidden
                              >
                                {executionOffline ? (
                                  <WifiOffIcon data-offline="" aria-hidden />
                                ) : null}
                                {location.moved ? (
                                  <span className="sws-row-machine-arrow">→</span>
                                ) : null}
                                <span className="sws-row-machine-name">
                                  {machineColumnLabel(location).replace(/^→ /, "")}
                                </span>
                              </span>
                            ) : executionOffline ? (
                              <WifiOffIcon data-offline="" aria-hidden />
                            ) : null}
                          </SidebarChatRow>
                        );
                      })}
                    </ul>
                  </div>
                );
              })
            )}
            {chatTotal > chatLimit ? (
              <button
                type="button"
                className="sws-side-more"
                onClick={() => setChatLimit((value) => value + CHAT_PAGE)}
              >
                {tx("Show more")}
              </button>
            ) : null}
          </div>
        </div>
      </SidebarContent>
      <SidebarChromeFooter />
    </>
  );
}

function isPersonalGroup(group: SidebarProjectSnapshot): boolean {
  return group.memberProjects.some((member) => member.workspaceSettings?.kind === "personal");
}
