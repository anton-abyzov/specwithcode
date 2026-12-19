import { ProjectAgent } from "./ProjectAgent";
import { showProjectAgentFallback } from "./ProjectAgent.logic";
import { useHandsOnThisMac } from "../sidebar/useHandsOnThisMac";
import { handsSettingsLocation } from "../settings/settingsScopeNavigation";
import { ComposerVoiceMenu } from "./ComposerVoiceMenu";
import { needsYouLabel } from "@specweave-studio/client-runtime/state/projectAttention";
import {
  answeredRuntimeRequestCopy,
  supersededMessageUserInputRequest,
} from "@specweave-studio/shared/projectAttention";
import * as DateTime from "effect/DateTime";
import { environmentShell } from "../../state/shell";
import { PageHiddenContext } from "../../state/shownPage";
import { useProjectAttention } from "../../studio/useProjectAttention";
import { paneWords } from "../../studio/assistantTerms";
import {
  headerArtifactsButtonShown,
  workerThreadsNeedingYou,
  workersNeedYouText,
} from "./ProjectWorkspaceSurface.logic";
import { hasProjectFolder } from "../../studio/sendToMachine";
import { FolderlessPane } from "./AttachFolderEmptyState";
import { ThreadArtifactsMenu } from "../chat/ThreadArtifacts";
import { CoordinatorComposerControls } from "./CoordinatorAccessPicker";
import { useProjectThreadInventory } from "../../studio/useProjectThreadInventory";
import { ProjectExecutionHistory, ProjectThreadAvailability } from "./ProjectExecutionHistory";
import { ProjectHandoffRecovery } from "./ProjectHandoffRecovery";
import { ProjectFolderHealthNotice } from "./ProjectFolderHealthNotice";
import {
  toggleProjectThreadResolution,
  resolutionKey,
  useResolutionFeedback,
} from "../../studio/projectThreadResolution";
import { threadRenameBlockedReason } from "../../studio/threadTitles";
import { useThreadResolveBlockedReason } from "../../studio/useThreadResolveAccess";
import { ProjectWorkspaceColumns } from "./ProjectWorkspaceColumns";
import { createCoordinatorSelectionTracker } from "../../studio/coordinatorContinuation";
import { useCoordinatorModelSave } from "../../studio/coordinatorModelSave";
import { useProjectCoordinatorDraft } from "../../studio/projectCoordinatorDraft";
import { getProjectCoordinatorComposer } from "../../studio/projectCoordinatorComposer";
import { noteReaderScrollAround } from "../../lib/readerScroll";
import { settleAfter, settleCaught } from "../../lib/settle";
import { outgoingText } from "../../lib/sendIdentity";
import { CoordinatorComposer } from "./CoordinatorComposer";
import { CoordinatorQuestionCard, focusCoordinatorPrompt } from "./CoordinatorQuestionCard";
import { useCoordinatorQuestion } from "./useCoordinatorQuestion";
import {
  durableCoordinatorDraftSentElsewhere,
  useDurableCoordinatorDraft,
  whenHostReady,
} from "../../lib/durableComposerDraftBindings";
import { hostSendFailureText, retryTransientSend } from "../../lib/transientSendRetry";
import { ProjectMachineHandoff } from "./ProjectMachineHandoff";
import { useMachineHandoffRequest } from "./useMachineHandoffRequest";
import { FolderCopyBanner } from "./FolderCopyBanner";
import { LinkedAssistantOfflineSeats } from "./LinkedAssistantOfflineSeats";
import { OtherMachineAssistantNotice } from "./OtherMachineAssistantNotice";
import { ProjectPlan } from "./ProjectPlan";
import { TimelineDetailMenu } from "../chat/TimelineDetailMenu";
import { CoordinatorSpecweaveCard } from "../chat/CoordinatorSpecweaveCard";
import { ThreadBlockerNote } from "../chat/ThreadBlockerNote";
import { threadOpenDecision } from "../chat/openDecision";
import {
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useNavigate } from "@tanstack/react-router";
import { RegistryContext, useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { PanelRightIcon, SettingsIcon } from "lucide-react";
import * as Schema from "effect/Schema";
import {
  AuthOrchestrationOperateScope,
  AuthSourceControlWriteScope,
  CommandId,
  PROJECT_KNOWLEDGE_SEARCH_MAX_RESULTS,
  projectDisplayTitle,
  type ChatAttachment,
  type EnvironmentId,
  type ModelSelection,
  type ProjectStarterSuggestion,
  type ThreadId,
  PERSONAL_ASSISTANT_DESCRIPTION,
  PERSONAL_ASSISTANT_LABEL,
} from "@specweave-studio/contracts";
import { threadRuntimeIsActive } from "@specweave-studio/client-runtime/state/models";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@specweave-studio/client-runtime/state/shell";
import { scopedThreadKey, scopeThreadRef } from "@specweave-studio/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@specweave-studio/client-runtime/state/runtime";
import {
  coordinatorSelectionProblem,
  resolveCoordinatorModelSelection,
} from "@specweave-studio/shared/coordinatorDefault";
import { modelSelectionsEqual } from "@specweave-studio/shared/model";
import { resolveCoordinatorTurnSelection } from "@specweave-studio/shared/providerFallback";
import { firstDailyTrackEntry } from "@specweave-studio/shared/modelTracks";
import { resolveProjectSettings } from "@specweave-studio/shared/projectSettings";
import { formatDuration } from "@specweave-studio/shared/usageLimits";
import {
  useAllEnvironmentShellsBootstrapped,
  useThreadProjection,
  useThreadStatus,
  useThreadShellsForProjectRefs,
} from "../../state/entities";
import { useEnvironment, usePrimaryEnvironmentId } from "../../state/environments";
import {
  useEnvironmentScope,
  useEnvironmentScopeAccess,
  useEnvironmentSessionReadFailed,
} from "../../state/session";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { threadEnvironment, useReloadEnvironmentThread } from "../../state/threads";
import { useThreadActionMenu } from "../../hooks/useThreadActionMenu";
import { useThreadActions } from "../../hooks/useThreadActions";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { isCommandPaletteOpen } from "../../commandPaletteBus";
import { resolveShortcutCommand, shortcutLabelForCommand } from "../../keybindings";
import { isContextMenuOpen } from "../../contextMenuFallback";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { usePhoneKeyboard } from "../../hooks/usePhoneKeyboard";
import { useFilesystemReadAccess } from "../../state/filesystem";
import { useAtomQueryRunner } from "../../state/use-atom-query-runner";
import { useSettingsProjectGroups } from "../settings/useSettingsProjectGroups";
import { useAideEnabled, useClientSettings } from "../../hooks/useSettings";
import { isEditableFocused } from "../../lib/editableFocus";
import { isUnansweredEnvironmentRequest, readableConnectionReason } from "../../lib/machineStatus";
import { isModelPickerOpen } from "../../modelPickerVisibility";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { projectEnvironment } from "../../state/projects";
import { projectWorkspace } from "../../studio/projectWorkspace";
import { visibleProjectArtifactCount } from "../../studio/projectArtifacts";
import {
  type SelectProjectThread,
  useProjectPaneSelection,
} from "../../studio/useProjectPaneSelection";
import {
  composerHostStatus,
  coordinatorHoldsWhileOut,
  coordinatorSendKnownRefused,
  createScopedProjectSendReceipt,
  hostDisconnectedLabel,
  projectAdmissionLoading,
  projectAdmissionReason,
} from "../../studio/projectWorkspaceModel";
import {
  modelLabel,
  THREAD_TONE_LABELS,
  threadTone,
  type ThreadTone,
} from "../../studio/shellModel";
import { isAutomatedMember } from "../../studio/projectListVisibility";
import {
  projectNotificationLevel,
  projectShowsWaitingCount,
} from "@specweave-studio/shared/projectNotifications";
import {
  PULL_REQUEST_REQUEST_EXPIRED_REASON,
  PULL_REQUEST_REQUEST_TTL_MS,
  expireThreadPullRequest,
  requestThreadPullRequest,
  showThreadDetailsPanel,
} from "../../studio/threadPullRequestRequests";
import { coordinatorAttention } from "../../studio/projectCoordinatorThreads";
import { toastManager } from "../ui/toast";
import { RemoteWorkerCards } from "./RemoteWorkerCards";
import { useProjectRemoteWorkers } from "../../studio/fleet";
import { visibleRemoteWorkers } from "../../studio/remoteWorkerCards";
import { remoteWorkerThreads } from "../../studio/accessWaiting";
import {
  coordinatorTurnFailure,
  latestOrdinal,
  sentStarterIds,
} from "../../studio/coordinatorTurnState";
import { nameMachineInText, retryRoutingNotice } from "../../studio/coordinatorFailure";
import { CoordinatorFixButton } from "./CoordinatorFailureCard";
import { useCoordinatorProviderFix } from "./useCoordinatorProviderFix";
import { coordinatorModelDisplay } from "../../studio/coordinatorRunningModel";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { SidebarInset } from "../ui/sidebar";
import { Button } from "../ui/button";
import { isElectron } from "../../env";
import { useProjectSettingsDialog } from "./useProjectSettingsDialog";
import { fileAttachmentStagingLimit } from "../chat/composerAttachmentFiles";
import { coordinatorRetryMessage, coordinatorRetryFingerprint } from "./coordinatorRecovery";
import { QuestionLiveStatus, useLiveAnnouncement } from "../chat/questionLiveStatus";
import {
  useProjectCoordinatorRecovery,
  useProjectCoordinatorModelControls,
} from "./useProjectCoordinatorRecovery";
import { useCoordinatorModelsLoading } from "./shell/useCoordinatorModelsLoading";
import { useProviderEntries } from "./shell/ModelBadge";
import {
  StarterSuggestions,
  useCoordinatorPlaceholder,
  useStarterSuggestions,
} from "./shell/StarterSuggestions";
import {
  CoordinatorQuickStarts,
  greetingLine,
  quickStartDraft,
} from "./shell/CoordinatorQuickStarts";
import { ThreadsPane } from "./shell/ThreadsPane";
import { bulkThreadTargets } from "../../studio/bulkThreadControl";
import { useBulkThreadControl } from "../../studio/useBulkThreadControl";
import { useComposerAppCommands } from "../../studio/useComposerAppCommands";
import { BoardPane } from "./shell/BoardPane";
import { BoardSpecweaveSetup } from "./ProjectSpecweaveSetting";
import { LibraryPane } from "./shell/LibraryPane";
import { ProjectArtifactShelf } from "./shell/ProjectArtifactShelf";
import { useProjectArtifacts } from "../../studio/useProjectArtifacts";
import { ArtifactsPane, ProjectArtifactsButton } from "./shell/ArtifactsPane";
import { MachineResourcePill } from "../machineResources/MachineResourcePill";
import { missingFolderProjects } from "../design/gallery/boardOwner";
import { useProjectDesigns } from "../design/useProjectDesigns";
import { useBoardIncrementRoute } from "../../studio/useBoardIncrementRoute";
import { useProjectPaneDeepLink } from "../../studio/useProjectPaneDeepLink";
import { WhiteboardDeepLink, type WhiteboardRequest } from "../office/whiteboard/quickWhiteboard";
import { PullRequestsPane } from "./shell/PullRequestsPane";
import { ScheduledPane } from "./shell/ScheduledPane";
import type { ProjectPaneBarProps } from "./shell/ProjectPaneBar";
import {
  collectProjectPullRequests,
  openPullRequestCount,
  PROJECT_PANE_TABS,
  type ProjectPaneTab,
} from "../../studio/projectPaneModel";
import { listedRunningSubagents, listedThreadDelegation } from "../../studio/threadSubagents";
import { usePublishSubagentPeek } from "../../studio/subagentPeekStore";
import { useThreadSubagents } from "./shell/SubagentsChip";
import { useOpenLink } from "../../browser/useOpenLink";
import { ProjectWorkerPane } from "./ProjectWorkerPane";
import { coordinatorProgress } from "../../studio/coordinatorProgress";
import { Tip } from "./shell/Tip";
import { CoordinatorMachineTag } from "./CoordinatorMachineTag";
import { useCoordinatorVoiceAsk, useVoiceCall, VoiceCallBar } from "./VoiceCall";
import { useDictationShortcut } from "./dictationShortcut";
import { useVoiceDictation, VoiceDictationBar } from "./VoiceDictation";
import { ProjectIconButton } from "./ProjectIconEditor";
import { ProjectMoreMenu } from "./shell/ProjectMoreMenu";
import { FirstFeatureGuide, useFirstFeatureReopen } from "./firstFeature/FirstFeatureGuide";
import { specweaveStateOf } from "./specweaveSetup.logic";
import { randomUUID } from "../../lib/utils";

import { CoordinatorConversation } from "./CoordinatorConversation";
import { requestPersonalContinuation } from "../chat/PersonalContinuationDialog";
import { ProjectOrchestratorSwitcher } from "./OrchestratorSwitcher";
import { ProjectComposerHostStatus } from "./ComposerHostStatus";
import { useTx } from "../../i18n";
import {
  keptCoordinatorCopies,
  type OrchestratorCopy,
} from "../../studio/projectCoordinatorMachine";
import { useMachineNickname } from "../../studio/machineNickname";
import { machineColorProps, useMachineIdentity } from "../../studio/machineIdentity";
import {
  useHostIdentityMismatch,
  useHostReach,
  useHostReachStates,
  useUnreachableHosts,
} from "../../studio/unreachableHosts";
import { archivedHistoryNotice } from "../../studio/archivedHistoryNotice";
import { isThisMachineTarget } from "../../connection/desktopLocal";
import {
  environmentWaitsForReconnectGrace,
  scheduleEnvironmentReconnectWarning,
} from "../ChatView.logic";
import { ProjectCoordinatorDetails } from "./ProjectCoordinatorDetails";
const ProjectWorkspaceSettings = lazy(() =>
  import("./ProjectWorkspaceSettings").then((module) => ({
    default: module.ProjectWorkspaceSettings,
  })),
);
const OVERVIEW_OPEN_STORAGE_KEY = "studio:project-overview-open:v1";
const PANE_TAB_STORAGE_KEY = "studio:project-pane-tab:v1";
// A tab saved by an older build may be the retired `designs`, which now reads as Artifacts.
const PaneTabSchema = Schema.Literals([...PROJECT_PANE_TABS, "designs"]);
// F6 walks these in order; each names the first thing worth landing on in its pane.
const PANE_FOCUS_TARGETS = [
  "[data-app-sidebar] .sws-side-row",
  "#project-prompt",
  "[data-project-pane='threads'] :is(input[type='search'], textarea, [contenteditable='true'], .sws-group-bar, .sws-starter:enabled)",
] as const;

const QUEUED_NOTICE = "Queued for the coordinator.";
const SENT_WITH_CONTEXT_NOTICE = "Sent to the coordinator with this thread as context.";
/** Receipts for a send; the live working line replaces them while the coordinator runs. */
const SEND_NOTICES: ReadonlySet<string> = new Set([QUEUED_NOTICE, SENT_WITH_CONTEXT_NOTICE]);
/** Run states the coordinator's status says in words: the ones that need the person. */
const STATE_WORDS: ReadonlySet<ThreadTone> = new Set<ThreadTone>(["waiting", "failed"]);

/**
 * The group a project route names. Before a checkout's repository is known its
 * group is keyed by machine and path, and the key moves to the repository once
 * git answers; a link opened early still names the old key.
 */
/**
 * Brings the coordinator's latest message into view on the page being shown (pages
 * left for another project stay mounted, hidden) and marks it, since the reader may
 * already be there. Its end is where a report's question sits.
 */
function revealLatestCoordinatorMessage(): void {
  const message = [...document.querySelectorAll<HTMLElement>("article.project-message-assistant")]
    .filter((row) => row.getClientRects().length > 0)
    .at(-1);
  if (!message) return;
  noteReaderScrollAround(message);
  message.scrollIntoView({ block: "end" });
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  message.animate?.(
    [
      { backgroundColor: "color-mix(in srgb, currentColor 12%, transparent)" },
      { backgroundColor: "transparent" },
    ],
    { duration: 1200, easing: "ease-out" },
  );
}

const noRowRename = () => {};

function missingModelMessage(modelsLoading: boolean, personal = false): string {
  return modelsLoading
    ? "Models are still loading from this host. Try again in a moment."
    : personal
      ? "Choose and save a model in Persi's settings first."
      : "Choose and save a coordinator or worker model in project settings first.";
}

export function ProjectWorkspaceSurface({
  project,
  projectKey,
  iconCheckouts,
  loadedProjects,
  checkouts: linkedCopies,
  unknownMachines = [],
  savedMachineMissing,
  onCheckout,
  selected,
  selectedEnvironmentId = null,
  restoringThread = false,
  ownershipProblem = null,
  whiteboardRequest = null,
  whiteboardCheckoutGone = false,
  setSelected,
}: {
  project: EnvironmentProject;
  projectKey: string;
  /** Every checkout of this project; an icon change applies to all of them. */
  iconCheckouts: readonly EnvironmentProject[];
  /** Every project the window has loaded: a linked Persi lists a seat only while that seat holds the link. */
  loadedProjects?: readonly EnvironmentProject[];
  /** The same project checked out on more than one machine or folder. */
  checkouts: readonly OrchestratorCopy[];
  /** Linked machines this device never synced; viewing one shows Unknown. */
  unknownMachines?: ReadonlyArray<{ key: string; machine: string }>;
  /** The last viewed checkout is not listed, so the page shows a default one. */
  savedMachineMissing: boolean;
  /** Shows that checkout's orchestrator; moves nothing. Null until saved choices load. */
  onCheckout: ((key: string) => void) | null;
  selected: ThreadId | null;
  selectedEnvironmentId?: string | null;
  restoringThread?: boolean;
  ownershipProblem?: string | null;
  whiteboardRequest?: WhiteboardRequest;
  /** The link names another checkout than this page's, which is gone. */
  whiteboardCheckoutGone?: boolean;
  setSelected: SelectProjectThread;
}) {
  const { canReadFiles: canReadNotes } = useFilesystemReadAccess(project.environmentId);
  const listNotes = useAtomQueryRunner(projectEnvironment.listEntries, {
    refresh: true,
    reportFailure: false,
    reportDefect: false,
  });
  const readNote = useAtomQueryRunner(projectEnvironment.readFile, {
    refresh: true,
    reportFailure: false,
    reportDefect: false,
  });
  const groupsForJarvis = useSettingsProjectGroups();
  const personalEnabled = useAideEnabled();
  const searchJarvis = useAtomCommand(projectWorkspace.knowledgeSearch, { reportFailure: false });
  const projectTitle = projectDisplayTitle(project);
  const environment = useEnvironment(project.environmentId);
  const machineName = useMachineNickname(project.environmentId, environment?.label);
  const machineIdentity = useMachineIdentity(project.environmentId, environment?.label);
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const handsOnThisMac = useHandsOnThisMac();
  const showProjectAgent = showProjectAgentFallback({
    handsOnThisMac,
    projectEnvironmentId: project.environmentId,
    primaryEnvironmentId,
  });
  const canOperate = useEnvironmentScope(project.environmentId, AuthOrchestrationOperateScope);
  // "Read-only" only once the host has answered; before that the grant is still loading.
  const operateAccess = useEnvironmentScopeAccess(
    project.environmentId,
    AuthOrchestrationOperateScope,
  );
  const sessionReadFailed = useEnvironmentSessionReadFailed(project.environmentId);
  const headerProject = useMemo(
    () => ({ environmentId: project.environmentId, projectId: project.id }),
    [project.environmentId, project.id],
  );
  // "Create PR" runs the thread's source control action, a grant of its own.
  const canWriteSourceControl = useEnvironmentScope(
    project.environmentId,
    AuthSourceControlWriteScope,
  );
  const query = useEnvironmentQuery(
    projectWorkspace.read({
      environmentId: project.environmentId,
      input: { projectId: project.id },
    }),
  );
  const snapshot = query.data;
  const refreshWorkspace = query.refresh;
  const machinePrivate =
    (project.workspaceSettings?.kind ?? snapshot?.settings.kind) === "personal";
  // A linked Persi is one assistant over its machines: one chat list, no other-machine notice.
  const linkedAssistant =
    machinePrivate && (project.workspaceSettings?.logicalProject?.members.length ?? 0) > 1;
  // Persi calls its threads topics, and itself Persi where a project says the coordinator.
  const say = paneWords(machinePrivate);
  const tx = useTx();
  const coordinatorId = snapshot?.settings.coordinatorThreadId ?? null;
  // The project shell names the coordinator before the workspace read answers; the
  // panel needs it at once, so a link to the coordinator never lands there.
  const mainCoordinatorId = coordinatorId ?? project.workspaceSettings?.coordinatorThreadId ?? null;
  // Until the read answers, the conversation opens from the project shell's
  // coordinator, so switching to a project paints its history without a wait.
  const conversationCoordinatorId = snapshot ? coordinatorId : mainCoordinatorId;
  // Every host's threads are read only while one is open in the panel, which may
  // be a subagent or fork of another project's thread; otherwise an update to
  // another project's thread renders nothing here.
  const pageHidden = useContext(PageHiddenContext);
  const { executionScopes, archived, shells, projectShells, workers, linkTargets } =
    useProjectThreadInventory(
      project,
      iconCheckouts,
      mainCoordinatorId,
      !pageHidden,
      loadedProjects,
    );
  // "Open coordinator on X" only where X kept a conversation of its own.
  const checkouts = useMemo(
    () =>
      keptCoordinatorCopies(linkedCopies, iconCheckouts, (environmentId, threadId) =>
        shells.some((t) => t.id === threadId && t.environmentId === environmentId),
      ),
    [linkedCopies, iconCheckouts, shells],
  );
  const { workers: remoteWorkers, loaded: remoteWorkersLoaded } = useProjectRemoteWorkers(
    project.environmentId,
    project.id,
  );
  // Workers on other machines: their access requests show in the coordinator too.
  const coordinatorRemoteWorkerThreads = useMemo(
    () => remoteWorkerThreads(shells, remoteWorkers),
    [shells, remoteWorkers],
  );
  const remoteThreadKey = remoteWorkers
    .flatMap((worker) =>
      worker.remoteThreadId === null ? [] : [`${worker.environmentId} ${worker.remoteThreadId}`],
    )
    .join("\n");
  const remoteThreads = useMemo(
    () =>
      remoteThreadKey === ""
        ? []
        : remoteThreadKey.split("\n").map((key) => {
            const [environmentId, threadId] = key.split(" ") as [string, string];
            return { environmentId, threadId };
          }),
    [remoteThreadKey],
  );
  const paneScope = useMemo(
    () => ({
      environmentId: project.environmentId,
      projectId: project.id,
      coordinatorThreadId: mainCoordinatorId,
      ...(project.workspaceSettings?.logicalProject ? { members: executionScopes } : {}),
      ...(remoteThreads.length > 0 ? { remoteThreads } : {}),
      ...(remoteWorkersLoaded ? {} : { remoteThreadsPending: true }),
    }),
    [
      project.environmentId,
      project.id,
      project.workspaceSettings?.logicalProject,
      mainCoordinatorId,
      executionScopes,
      remoteThreads,
      remoteWorkersLoaded,
    ],
  );
  const { tab, setTab, focusName, settingsRow, openSettingsAt, closeSettings } =
    useProjectSettingsDialog(projectKey);
  const [planOpen, setPlanOpen] = useState(false);
  const [coordinatorDetailsOpen, setCoordinatorDetailsOpen] = useState(false);
  const [machineHandoffOpen, setMachineHandoffOpen] = useState(false);
  const [handoffTarget, setHandoffTarget] = useState<string | null>(null);
  // The machine menu's Sync and Add items: the folder dialog opens on the copy, once.
  const handoff = useMachineHandoffRequest();
  const requestHandoff = handoff.ask;
  const handoffOpenChange = useCallback((open: boolean) => {
    setMachineHandoffOpen(open);
    if (!open) setHandoffTarget(null);
  }, []);
  const [retryingCoordinator, setRetryingCoordinator] = useState(false);
  const [coordinatorActivityRunId, setCoordinatorActivityRunId] = useState<string | null>(null);
  const [coordinatorReviewView, setCoordinatorReviewView] = useState<"requests" | "activity">(
    "requests",
  );
  // The draft lives in a store the composer subscribes to. This page reads it only
  // when it acts on it, so typing renders the composer and nothing else.
  const composer = getProjectCoordinatorComposer(project.environmentId, project.id);
  const setPrompt = composer.setPrompt;
  // Unsent text and attachments survive a crash and follow the user between windows.
  useDurableCoordinatorDraft(project.environmentId, project.id, composer);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const retryNotice = useRef<string | null>(null);
  // Where the coordinator stood when the retry was sent: a newer run or failure ends that notice.
  const retryNoticeSince = useRef<{ ordinal: number; failedRunId: string | null }>({
    ordinal: -1,
    failedRunId: null,
  });
  const [storedOverviewOpen, setStoredOverviewOpen] = useLocalStorage<boolean, boolean>(
    OVERVIEW_OPEN_STORAGE_KEY,
    true,
    Schema.Boolean,
  );
  // A phone shows one pane at a time, so it starts on the coordinator and neither
  // inherits nor overwrites the wide layout's remembered choice. Keep 760px in step
  // with shell.css.
  const phone = useMediaQuery("(max-width: 760px)");
  const [phoneOverviewOpen, setPhoneOverviewOpen] = useState(false);
  const overviewOpen = phone ? phoneOverviewOpen : storedOverviewOpen;
  const setOverviewOpen = phone ? setPhoneOverviewOpen : setStoredOverviewOpen;
  const isPhoneKeyboard = usePhoneKeyboard();
  const sendShortcut = useClientSettings((settings) => settings.sendShortcut);
  const findRef = useRef<HTMLInputElement>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [savedPaneTab, setPaneTab] = useLocalStorage<
    ProjectPaneTab | "designs",
    ProjectPaneTab | "designs"
  >(PANE_TAB_STORAGE_KEY, "threads", PaneTabSchema);
  // The remembered tab is shared by every project, and not every project has a Board tab.
  // A code project always has the tab: without SpecWeave it offers to turn the board on.
  // An older server (no flag) and the personal project have none.
  const hasBoard = snapshot?.specweave !== undefined && snapshot.settings.kind !== "personal";
  const storedPaneTab: ProjectPaneTab = savedPaneTab === "designs" ? "artifacts" : savedPaneTab;
  const paneTab = storedPaneTab === "board" && !hasBoard ? "threads" : storedPaneTab;
  // The panel takes the whole width, as the desktop app's expand does; never remembered.
  const [paneExpanded, setPaneExpanded] = useState(false);
  // The open thread's header slot that the embedded chat portals its panel toggles into.
  const [threadToolsSlot, setThreadToolsSlot] = useState<HTMLSpanElement | null>(null);
  const [findQuery, setFindQuery] = useState("");
  // Where to put the keyboard back when an opened thread is left.
  const lastOpened = useRef<ThreadId | null>(null);
  const threadsLoaded = useAllEnvironmentShellsBootstrapped() && !archived.isLoading;
  // The coordinator is this page's main conversation: a link to it brings that into view.
  const showCoordinator = useCallback(() => {
    if (phone) setOverviewOpen(false);
    requestAnimationFrame(() => {
      revealLatestCoordinatorMessage();
      if (!phone)
        document
          .querySelector<HTMLTextAreaElement>("#project-prompt")
          ?.focus({ preventScroll: true });
    });
  }, [phone, setOverviewOpen]);
  useProjectCoordinatorDraft(
    project.environmentId,
    project.id,
    useCallback(
      (text: string) => {
        setPrompt((current) => (current.trim() ? `${current}\n\n${text}` : text));
        closeSettings();
        setPlanOpen(false);
        setCoordinatorDetailsOpen(false);
        setPaneExpanded(false);
        showCoordinator();
      },
      [closeSettings, showCoordinator, setPrompt],
    ),
  );
  // The subagent whose transcript peeks over the open thread; it is not a thread itself.
  const [subagentPeek, setSubagentPeek] = useState<{
    readonly hostId: ThreadId;
    readonly subagentId: ThreadId;
  } | null>(null);
  const peekSubagent = useCallback(
    (hostId: ThreadId, subagentId: ThreadId) => setSubagentPeek({ hostId, subagentId }),
    [],
  );
  const { selectedThread, selectionSettled, openThreadInPane, openThread } =
    useProjectPaneSelection({
      shells,
      scope: paneScope,
      selected,
      selectedEnvironmentId,
      restoringThread,
      whiteboardRequested: whiteboardRequest !== null,
      setSelected,
      setOverviewOpen,
      lastOpened,
      // Another machine's thread in the URL waits for this project's remote workers.
      threadsLoaded: threadsLoaded && remoteWorkersLoaded,
      onShowCoordinator: showCoordinator,
      onPeekSubagent: peekSubagent,
    });
  // A thread renames on its own machine, which need not be the viewed project's.
  const selectedThreadEnvironment = useEnvironment(selectedThread?.environmentId ?? null);
  // Each pane wears the machine that runs it on its leading edge: the coordinator's here,
  // the open thread's beside it, so two machines on screen never share one color.
  const selectedThreadMachine = useMachineIdentity(
    selectedThread?.environmentId ?? null,
    selectedThreadEnvironment?.label,
  );
  const canOperateSelectedThread = useEnvironmentScope(
    selectedThread?.environmentId ?? null,
    AuthOrchestrationOperateScope,
  );
  const openCoordinator = useCallback(() => {
    setCoordinatorDetailsOpen(false);
    setSelected(null);
    showCoordinator();
  }, [setSelected, showCoordinator]);
  // "Create PR" on a card runs the thread's own source control button, beside the thread.
  const createPullRequest = useCallback(
    (thread: EnvironmentThreadShell) => {
      const ref = scopeThreadRef(thread.environmentId, thread.id);
      const requestedAt = requestThreadPullRequest(ref);
      showThreadDetailsPanel(ref);
      openThread(thread.id);
      // The card owns the deadline: when no source control button ever acts on
      // the request, it says so instead of leaving the click without an answer.
      window.setTimeout(() => {
        if (expireThreadPullRequest(ref, requestedAt))
          toastManager.add({
            type: "info",
            title: "No pull request opened",
            description: PULL_REQUEST_REQUEST_EXPIRED_REASON,
          });
      }, PULL_REQUEST_REQUEST_TTL_MS + 500);
    },
    [openThread],
  );
  const inFlight = useRef(false);
  const [receipt] = useState(() =>
    createScopedProjectSendReceipt(project.environmentId, project.id),
  );
  const sendCommand = useAtomCommand(projectWorkspace.send, { reportFailure: false });
  const navigate = useNavigate();
  const connected = environment?.connection.phase === "connected";
  const designs = useProjectDesigns(project.environmentId, project.id, connected);
  // Design works on this machine's projects only, and not while the project's folder is missing,
  // which the first design list says.
  const designProject =
    project.environmentId === primaryEnvironmentId &&
    designs.loaded &&
    missingFolderProjects(designs.problems, [project]).size === 0
      ? project
      : undefined;
  // A read that got no answer while the host was away is the host's state, which
  // the line above the message box already says; it is read again once the host is back.
  const workspaceError =
    query.error === null
      ? null
      : !connected && isUnansweredEnvironmentRequest(query.error)
        ? null
        : readableConnectionReason(query.error);
  // Only on the way back: a read that fails while connected keeps its banner and Retry.
  const workspaceReadFailed = query.failure !== null;
  const workspaceReadFailedRef = useRef(workspaceReadFailed);
  useEffect(() => {
    workspaceReadFailedRef.current = workspaceReadFailed;
  }, [workspaceReadFailed]);
  const wasConnectedRef = useRef(connected);
  useEffect(() => {
    const cameBack = connected && !wasConnectedRef.current;
    wasConnectedRef.current = connected;
    if (cameBack && workspaceReadFailedRef.current) refreshWorkspace();
  }, [connected, refreshWorkspace]);
  // This machine reads as busy, never offline: a short blip shows neutral
  // text and only a stall past the grace says more. The grace runs in the same
  // phases as the chat banner's, so the two surfaces agree. Remote hosts keep
  // today's text and never wait on it.
  const hostPhase = environment?.connection.phase;
  const hostIsThisDevice = isThisMachineTarget(environment?.entry);
  const waitingEnvironmentId =
    hostIsThisDevice &&
    hostPhase !== undefined &&
    environmentWaitsForReconnectGrace(hostPhase, hostIsThisDevice)
      ? project.environmentId
      : null;
  const hostReach = useHostReach(project.environmentId);
  const hostIdentityMismatch = useHostIdentityMismatch(project.environmentId);
  const [graceElapsedEnvironmentId, setGraceElapsedEnvironmentId] = useState<string | null>(null);
  useEffect(() => {
    setGraceElapsedEnvironmentId(null);
    if (waitingEnvironmentId === null) return;
    return scheduleEnvironmentReconnectWarning(() =>
      setGraceElapsedEnvironmentId(waitingEnvironmentId),
    );
  }, [waitingEnvironmentId]);
  const hostAdmission = {
    isThisDevice: hostIsThisDevice,
    graceElapsed:
      waitingEnvironmentId === null || graceElapsedEnvironmentId === waitingEnvironmentId,
  };
  // Known before the machine went quiet, and still true once it is back.
  const sendKnownRefused = coordinatorSendKnownRefused({
    liveSettings: project.workspaceSettings,
    snapshotSettings: snapshot?.settings,
    operateAccess,
  });
  const admissionContext = {
    ...hostAdmission,
    ...(sendKnownRefused ? { sendKnownRefused: true } : {}),
    ...(hostReach === undefined ? {} : { reach: hostReach }),
    ...(hostIdentityMismatch ? { identityMismatch: true } : {}),
    accessPending: operateAccess === "unknown",
    ...(environment?.label || machineName !== project.environmentId
      ? { machineLabel: machineName }
      : {}),
  };
  const admission = projectAdmissionReason(
    snapshot?.settings ?? null,
    connected,
    canOperate,
    environment?.connection,
    admissionContext,
  );
  // Not connected, one short line says so above the message box, in place of the
  // sentence `admission` holds (which a refused send still reports).
  const hostStatus = connected
    ? null
    : composerHostStatus(environment?.connection, admissionContext);
  // Every machine runs its own coordinator: what is typed here goes to this machine's.
  // An unreachable machine refuses first.
  const blocked = (connected ? null : admission) ?? ownershipProblem ?? admission;
  // Memoized, not just computed: these feed memoized callbacks below, and the
  // React Compiler keeps those only for values it knows are not changed later.
  const coordinator = useMemo(
    () => shells.find((t) => t.id === coordinatorId && t.environmentId === project.environmentId),
    [shells, coordinatorId, project.environmentId],
  );
  // An accepted message is not an answer: its run can still fail on the host.
  const coordinatorFailure = useMemo(() => coordinatorTurnFailure(coordinator), [coordinator]);
  const coordinatorRef = useMemo(
    () => (coordinatorId ? scopeThreadRef(project.environmentId, coordinatorId) : null),
    [project.environmentId, coordinatorId],
  );
  const coordinatorThread = useThreadProjection(coordinatorRef);
  // A decision the coordinator's own report asked for: the same note and Dismiss a
  // thread page shows, above this composer, so it is answerable where it is held.
  const coordinatorOpenDecision = threadOpenDecision(coordinator);
  const dismissReportBlocker = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const dismissCoordinatorDecision = useCallback(() => {
    if (!coordinatorRef) return;
    void dismissReportBlocker({
      environmentId: coordinatorRef.environmentId,
      input: { threadId: coordinatorRef.threadId, dismissReportBlocker: true },
    });
  }, [coordinatorRef, dismissReportBlocker]);
  const coordinatorDetailStatus = useThreadStatus(coordinatorRef);
  const refreshAttentionShell = useAtomRefresh(environmentShell.stateAtom(project.environmentId));
  // Subscribing again reloads a pending question whose card this window lacks.
  const reloadCoordinatorDetail = useReloadEnvironmentThread(
    coordinatorRef?.environmentId ?? null,
    coordinatorRef?.threadId ?? null,
  );
  // What the coordinator is doing this second; it answers a send before any reply is written.
  const coordinatorWork = coordinatorThread
    ? coordinatorProgress(coordinatorThread.projection)
    : null;
  const coordinatorWorking = coordinatorWork !== null;
  // Read when a send's response lands, which can be after its whole turn ran.
  const latestCoordinatorRuns = useRef(coordinatorThread?.projection.runs);
  latestCoordinatorRuns.current = coordinatorThread?.projection.runs;
  const latestCoordinatorWorking = useRef(coordinatorWorking);
  latestCoordinatorWorking.current = coordinatorWorking;
  const latestRunOrdinal = latestOrdinal(coordinatorThread?.projection.runs);
  const failedRunId = coordinatorFailure?.runId ?? null;
  const latestFailedRunId = useRef(failedRunId);
  latestFailedRunId.current = failedRunId;
  useEffect(() => {
    // The live line below the conversation now says more than "Queued" could,
    // and once the turn ends a send receipt is stale, whichever order the send
    // response and the projection update arrived in.
    // A retry's "Retrying on <model>" stays while that turn runs, then goes.
    const routed = retryNotice.current;
    if (coordinatorWorking) setNotice((current) => (current === routed ? current : null));
    else {
      retryNotice.current = null;
      setNotice((current) =>
        current !== null && (SEND_NOTICES.has(current) || current === routed) ? null : current,
      );
    }
  }, [coordinatorWorking]);
  useEffect(() => {
    // A retried run can fail, or finish, before this window ever sees it active: a newer run
    // that is no longer working, or a new failure, ends "Retrying on <model>" too.
    const routed = retryNotice.current;
    if (routed === null) return;
    const since = retryNoticeSince.current;
    const newerRunEnded = !coordinatorWorking && latestRunOrdinal > since.ordinal;
    const newFailure = failedRunId !== null && failedRunId !== since.failedRunId;
    if (!newerRunEnded && !newFailure) return;
    retryNotice.current = null;
    setNotice((current) => (current === routed ? null : current));
  }, [coordinatorWorking, latestRunOrdinal, failedRunId]);
  // The project shell follows saves made in any window; the snapshot is read once.
  const liveSettings = project.workspaceSettings;
  const hostProviders = environment?.serverConfig?.providers;
  const hostSettings = environment?.serverConfig?.settings;
  // Until the host's providers are in and checked there is nothing to choose from, so nothing
  // is missing yet.
  const modelsLoading = useCoordinatorModelsLoading(environment?.serverConfig);
  // What the coordinator runs on, in the order the host starts one: shown so the picker is never empty.
  const savedModel =
    liveSettings?.coordinatorModelSelection ?? snapshot?.settings.coordinatorModelSelection;
  const coordinatorThreadModel = coordinator?.modelSelection;
  const model = useMemo(
    () =>
      resolveCoordinatorModelSelection({
        saved: savedModel,
        coordinatorThreadModel,
        projectDefault: project.defaultModelSelection,
        scopedDefault: hostSettings
          ? resolveProjectSettings(hostSettings, project.id, project).settings.defaultModelSelection
          : null,
        providers: hostProviders,
      }),
    [savedModel, coordinatorThreadModel, project, hostSettings, hostProviders],
  );
  const actions = useThreadActions();
  // One menu for every row of the Threads pane; a row has no title editor, so no Rename.
  const { openMenuFor: openThreadRowMenu, canUnpin } = useThreadActionMenu({
    threadRef: null,
    projectCwd: project.workspaceRoot,
    onStartRename: noRowRename,
  });
  const providerEntries = useProviderEntries(project.environmentId);
  // The limit rule moved the coordinator off its saved model; it returns once that has room.
  const savedCoordinatorModel = liveSettings?.coordinatorModelSelection ?? null;
  // Only a saved provider that really has no room is a limit: a coordinator a
  // scheduled run moved, or one whose limit has reset, goes back to the saved
  // model with the next message, so the line must not claim a limit then.
  // The fallback never rewrites the saved model. An ongoing run names its actual
  // provider; after it ends, thread metadata reflects a later Switch back.
  // A pick made here names the next turn until one runs; see coordinatorModelDisplay.
  const [handPick, setHandPick] = useState<{
    selection: ModelSelection;
    afterOrdinal: number;
  } | null>(null);
  const coordinatorRule = hostSettings
    ? resolveProjectSettings(hostSettings, project.id, project).settings
    : null;
  // Only a run that stopped on a real usage limit marks its provider limited: the
  // provider of that run, which a fallback since then has already left.
  const limitedCoordinatorInstanceIds = new Set<string>(
    coordinator?.limitRecovery
      ? [
          coordinatorThread?.projection.runs.find(
            (run) => run.id === coordinator.limitRecovery?.runId,
          )?.providerInstanceId ?? coordinator.providerInstanceId,
        ]
      : [],
  );
  const coordinatorDisplay = coordinatorModelDisplay({
    handPick,
    picked: model ?? null,
    saved: coordinator ? savedCoordinatorModel : null,
    thread: coordinator?.modelSelection ?? null,
    runs: coordinatorThread?.projection.runs,
    latestFailureClass: coordinator?.runtime?.lastErrorClass,
    providers: hostProviders,
    rule: coordinatorRule,
    nowMs: Date.now(),
    limitedInstanceIds: limitedCoordinatorInstanceIds,
  });
  // Where the host sends the next turn, by the same rule it uses: the chip says
  // "next on <model>" when the model it shows is out of room and that differs.
  const nextCoordinatorTurn =
    coordinatorRule && hostProviders && (savedCoordinatorModel ?? model)
      ? resolveCoordinatorTurnSelection({
          saved: (savedCoordinatorModel ?? model)!,
          thread: coordinator?.modelSelection ?? null,
          providers: hostProviders,
          rule: coordinatorRule,
          nowMs: Date.now(),
          limitedInstanceIds: limitedCoordinatorInstanceIds,
        }).selection
      : null;
  const shownCoordinatorModel = coordinatorDisplay.shown ?? model ?? null;
  // The models a limit moves the coordinator to, best first, for the limits view.
  const coordinatorFallbackOrder =
    coordinatorRule?.providerLimitAction === "switch"
      ? (coordinatorRule.providerLimitFallbackModels?.length
          ? coordinatorRule.providerLimitFallbackModels
          : coordinatorRule.providerLimitFallbackModelSelection
            ? [coordinatorRule.providerLimitFallbackModelSelection]
            : []
        ).map((selection) => ({
          instanceId: selection.instanceId,
          label: modelLabel(
            providerEntries.get(selection.instanceId) ?? null,
            selection.instanceId,
            selection.model,
          ).full,
        }))
      : [];
  const coordinatorNextOnLimit =
    nextCoordinatorTurn &&
    shownCoordinatorModel &&
    (nextCoordinatorTurn.instanceId !== shownCoordinatorModel.instanceId ||
      nextCoordinatorTurn.model !== shownCoordinatorModel.model)
      ? modelLabel(
          providerEntries.get(nextCoordinatorTurn.instanceId) ?? null,
          nextCoordinatorTurn.instanceId,
          nextCoordinatorTurn.model,
        ).model
      : null;
  const runningFallback = coordinatorDisplay.fallback;
  const coordinatorFallback = runningFallback
    ? {
        reason:
          runningFallback.reason === null
            ? null
            : runningFallback.reason.resetsAt === null ||
                runningFallback.reason.resetsAt <= Date.now()
              ? runningFallback.reason.text
              : `${runningFallback.reason.text}, resets in ${formatDuration(runningFallback.reason.resetsAt - Date.now())}`,
        now: modelLabel(
          providerEntries.get(runningFallback.now.instanceId) ?? null,
          runningFallback.now.instanceId,
          runningFallback.now.model,
        ),
        saved: modelLabel(
          providerEntries.get(runningFallback.saved.instanceId) ?? null,
          runningFallback.saved.instanceId,
          runningFallback.saved.model,
        ),
        spent: runningFallback.spent,
        live: runningFallback.live,
        setup: runningFallback.reason?.setup === true,
      }
    : null;
  // "Switch back" puts the coordinator on its saved model; the host still moves it
  // again on the next turn if that model's limit has not reset.
  const setCoordinatorModel = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const [switchingBack, setSwitchingBack] = useState(false);
  const modelSavedNotice = machinePrivate
    ? "Persi's model saved."
    : "Coordinator model saved for this project.";
  const switchCoordinatorBack = async () => {
    if (!coordinator || !savedCoordinatorModel || switchingBack) return;
    setSwitchingBack(true);
    setError(null);
    await settleAfter(
      async () => {
        const result = await setCoordinatorModel({
          environmentId: project.environmentId,
          input: { threadId: coordinator.id, modelSelection: savedCoordinatorModel },
        });
        if (result._tag === "Failure")
          setError(
            `Could not switch back to ${coordinatorFallback?.saved.full ?? "the saved model"}.`,
          );
      },
      () => setSwitchingBack(false),
    );
  };
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const updateProject = useAtomCommand(projectEnvironment.update, { reportFailure: false });
  const revision = liveSettings?.revision ?? snapshot?.settings.revision ?? null;
  const refreshSnapshot = query.refresh;
  const [continuationSelection] = useState(createCoordinatorSelectionTracker);
  continuationSelection.observe(model ?? null, revision);
  const {
    save: saveCoordinatorModel,
    saving: savingModel,
    runAfterSave,
  } = useCoordinatorModelSave({
    persist: async (selection) => {
      const expectedRevision = continuationSelection.revision();
      if (expectedRevision === null)
        throw new Error("Project settings are still loading. Try again.");
      const result = await updateProject({
        environmentId: project.environmentId,
        input: {
          projectId: project.id,
          workspaceSettings: { expectedRevision, coordinatorModelSelection: selection },
        },
      });
      if (result._tag === "Failure") throw squashAtomCommandFailure(result);
      continuationSelection.observe(selection, expectedRevision + 1);
      setHandPick({
        selection,
        afterOrdinal: Math.max(
          0,
          ...(coordinatorThread?.projection.runs ?? []).map((run) => run.ordinal),
        ),
      });
    },
    onError: setError,
    onSaved: () => setNotice(modelSavedNotice),
    onSettled: refreshSnapshot,
  });
  // The model new threads start on, saved on the project like Project settings > General.
  const [savingThreadModel, setSavingThreadModel] = useState(false);
  const saveThreadModel = (selection: ModelSelection | null) => {
    if (savingThreadModel) return;
    setSavingThreadModel(true);
    setError(null);
    void updateProject({
      environmentId: project.environmentId,
      input: { projectId: project.id, defaultModelSelection: selection },
    })
      .then((result) => {
        if (result._tag === "Failure") {
          const failure = squashAtomCommandFailure(result);
          setError(
            failure instanceof Error
              ? failure.message
              : say("The model for new threads was not saved. Try again."),
          );
        }
        if (result._tag !== "Failure")
          setNotice(
            machinePrivate
              ? "Model for new topics saved."
              : "Model for new threads saved for this project.",
          );
      })
      .finally(() => {
        setSavingThreadModel(false);
        refreshSnapshot();
      });
  };
  const projectMachines = [
    project.environmentId,
    ...(liveSettings?.workerMachines ?? snapshot?.settings.workerMachines ?? []).map(
      (machine) => machine.environmentId,
    ),
  ]
    .filter((id, index, all) => all.indexOf(id) === index)
    .map((environmentId) => ({ environmentId }));
  // On Tracks the project's own model is not what threads start on: the Models
  // popover names the first Daily entry instead of editing a model nobody uses.
  const trackSettings = hostSettings
    ? resolveProjectSettings(hostSettings, project.id, project).settings
    : null;
  const threadTrack =
    trackSettings?.threadModelMode === "tracks"
      ? firstDailyTrackEntry(trackSettings, hostProviders ?? [])
      : undefined;
  const {
    compatibility: modelCompatibility,
    controls,
    switchModel,
  } = useProjectCoordinatorModelControls({
    threads: {
      value: project.defaultModelSelection,
      inherited: hostSettings
        ? resolveProjectSettings(hostSettings, project.id, project).settings.defaultModelSelection
        : null,
      ...(threadTrack === undefined ? {} : { track: threadTrack }),
      saving: savingThreadModel,
      onChange: saveThreadModel,
    },
    machines: projectMachines,
    projectTitle,
    project,
    environmentSettings: hostSettings,
    folderSettings: liveSettings?.environment ?? snapshot?.settings.environment,
    coordinator,
    providers: hostProviders,
    model,
    // The picker shows what runs now; picking by hand still saves and overrides it.
    running:
      coordinatorDisplay.shown && (!model || !modelSelectionsEqual(coordinatorDisplay.shown, model))
        ? {
            value: coordinatorDisplay.shown,
            // Back after a reset only when a limit is known to keep the pick out.
            returnsTo: coordinatorFallback?.reason ? coordinatorFallback.saved.provider : null,
            offPick: coordinatorFallback !== null,
            reason: coordinatorFallback?.reason ?? null,
            setup: coordinatorFallback?.setup === true,
            // The picker header always offers the way back; the composer line only
            // once the pick has room again.
            onSwitchBack:
              coordinatorFallback && canOperate && connected
                ? () => void switchCoordinatorBack()
                : null,
            switching: switchingBack,
          }
        : null,
    nextOnLimit: coordinatorNextOnLimit,
    fallbackOrder: coordinatorFallbackOrder,
    canOperate,
    connected,
    revision,
    loading: query.isPending && !snapshot,
    saving: savingModel,
    retrying: retryingCoordinator,
    onChange: (selection) => void saveCoordinatorModel(selection),
    onOpenSettings: () => setTab("general"),
    onOpenProjectUsage: () => setTab("usage"),
  });
  const threadOpen = selectedThread !== null;
  const threadBusy = selectedThread
    ? threadTone(selectedThread) === "working" || threadRuntimeIsActive(selectedThread.runtime)
    : false;
  const leaveThread = useCallback(() => {
    const id = lastOpened.current;
    setSelected(null);
    requestAnimationFrame(() => {
      const row =
        id === null
          ? null
          : document.querySelector<HTMLElement>(
              `[data-thread-id="${CSS.escape(id)}"] .sws-thread-open`,
            );
      (row ?? document.querySelector<HTMLElement>(".sws-group-bar"))?.focus();
    });
  }, [setSelected]);
  const hideOverview = useCallback(() => {
    // The pane takes the focused control with it; hand the keyboard to what reopens it.
    const inPane = document.activeElement?.closest("[data-project-pane='threads']") != null;
    setSelected(null);
    setOverviewOpen(false);
    setPaneExpanded(false);
    if (inPane)
      requestAnimationFrame(() =>
        document.querySelector<HTMLElement>(".sws-overview-toggle")?.focus(),
      );
  }, [setOverviewOpen, setSelected]);
  // Threads in a project are the coordinator's to start, so the new-thread shortcut
  // lands on the place to ask for one instead of opening an empty thread.
  const askCoordinator = useCallback(() => {
    // A phone shows one pane at a time; the coordinator is behind the thread pane.
    if (phone) {
      setSelected(null);
      setOverviewOpen(false);
    }
    setError(null);
    setNotice(
      project.workspaceSettings?.kind === "personal"
        ? "Ask Persi for a new topic. It starts the topic and links it here."
        : "Ask the coordinator for a new thread. It starts the thread and links it here.",
    );
    requestAnimationFrame(() => {
      focusCoordinatorPrompt();
    });
  }, [phone, setOverviewOpen, setSelected]);
  // The header's Artifacts button and `?pane=artifacts` (or the old `?pane=designs`) land on the Artifacts tab.
  const showPaneTab = useCallback(
    (tab: ProjectPaneTab) => {
      if (selectedThread !== null) setSelected(null);
      setPaneTab(tab);
      setOverviewOpen(true);
    },
    [selectedThread, setOverviewOpen, setPaneTab, setSelected],
  );
  useProjectPaneDeepLink(showPaneTab);
  // The header button and a thread chip's "All project artifacts" hide once the tab bar
  // shows, so focus moves to the Artifacts tab they opened.
  const showArtifactsTab = useCallback(() => {
    showPaneTab("artifacts");
    requestAnimationFrame(() => document.getElementById("sws-pane-tab-artifacts")?.focus());
  }, [showPaneTab]);
  const showBoardTab = useCallback(() => showPaneTab("board"), [showPaneTab]);
  // A link naming an increment (`?increment=`) lands on the Board tab with its view open.
  const boardIncrement = useBoardIncrementRoute({
    available: hasBoard,
    shown: overviewOpen && selectedThread === null && paneTab === "board",
    show: showBoardTab,
  });
  const toggleOverview = useCallback(() => {
    if (threadOpen || overviewOpen) hideOverview();
    else setOverviewOpen(true);
  }, [hideOverview, overviewOpen, threadOpen, setOverviewOpen]);
  useEffect(() => {
    if (coordinatorDetailsOpen) return;
    // A dialog or menu owns the keyboard while it is open. It closes itself on the
    // same key press, so look before it has the chance to.
    let overlayOwnsKey = false;
    const onKeyDownCapture = (event: KeyboardEvent) => {
      overlayOwnsKey = [
        ...document.querySelectorAll<HTMLElement>(
          '[role="dialog"], [role="menu"], [role="listbox"]',
        ),
      ].some((overlay) => overlay.checkVisibility?.() ?? true);
      // The opened thread focuses its own composer, which keeps Escape for itself. Take it
      // first, but only from an empty editor and an idle thread: a draft and a running turn
      // both have their own use for the key.
      if (
        event.key !== "Escape" ||
        !threadOpen ||
        threadBusy ||
        event.repeat ||
        event.shiftKey ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        overlayOwnsKey ||
        isCommandPaletteOpen() ||
        isModelPickerOpen()
      )
        return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      // Only the thread's own composer is taken here. The terminal, comment editors,
      // banners and the context menu keep the key and are heard in the bubble phase.
      const composer = target?.closest<HTMLElement>(
        "[data-project-pane='threads'] [data-testid='composer-editor']",
      );
      if (!composer || isContextMenuOpen()) return;
      if ((composer.textContent ?? "").trim() !== "") return;
      event.preventDefault();
      event.stopPropagation();
      leaveThread();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat) return;
      if (event.target instanceof HTMLElement && event.target.closest("[data-keybinding-capture]"))
        return;
      if (overlayOwnsKey || isCommandPaletteOpen() || isModelPickerOpen()) return;
      const editable = isEditableFocused(event.target);
      const command = resolveShortcutCommand(event, keybindings, {
        context: { editableFocus: editable, modelPickerOpen: false },
      });
      if (command === "rightPanel.toggle") {
        event.preventDefault();
        toggleOverview();
        return;
      }
      if (command === "chat.new" || command === "chat.newLocal") {
        event.preventDefault();
        askCoordinator();
        return;
      }
      if (event.key === "F6") {
        event.preventDefault();
        const targets = PANE_FOCUS_TARGETS.map((selector) =>
          document.querySelector<HTMLElement>(selector),
        );
        const current = targets.findIndex(
          (target, index) =>
            target !== null &&
            document.activeElement instanceof HTMLElement &&
            document.activeElement.closest(
              index === 0
                ? "[data-app-sidebar]"
                : index === 1
                  ? "[data-project-pane='coordinator']"
                  : "[data-project-pane='threads']",
            ) !== null,
        );
        for (let step = 1; step <= targets.length; step += 1) {
          const next =
            targets[
              (current + (event.shiftKey ? -step : step) + targets.length * 2) % targets.length
            ];
          // A collapsed sidebar is only slid off screen; do not send focus there.
          if (next && next.offsetParent !== null && next.getBoundingClientRect().right > 0) {
            next.focus();
            break;
          }
        }
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (editable) return;
      if (event.key === "Escape" && threadOpen && !threadBusy && !event.shiftKey) {
        event.preventDefault();
        leaveThread();
        return;
      }
      if (event.key === "/" && !threadOpen) {
        event.preventDefault();
        setOverviewOpen(true);
        setPaneTab("threads");
        setFindOpen(true);
        // By the next frame the field is on screen, whether it was already or not.
        requestAnimationFrame(() => findRef.current?.focus());
      }
    };
    window.addEventListener("keydown", onKeyDownCapture, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDownCapture, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [
    coordinatorDetailsOpen,
    askCoordinator,
    keybindings,
    leaveThread,
    setOverviewOpen,
    setPaneTab,
    threadBusy,
    threadOpen,
    toggleOverview,
  ]);
  const routingSend = useCallback(
    async (
      text: string,
      sourceThreadId?: ThreadId,
      attachments?: ReadonlyArray<ChatAttachment>,
      onConfirmed?: () => void,
      retryIdentity?: readonly [string | null, string],
    ) => {
      const ownsRetryFlight = retryIdentity !== undefined;
      if (inFlight.current && !ownsRetryFlight)
        throw new Error("Another project message is being confirmed. Your draft is preserved.");
      if (blocked) throw new Error(blocked);
      if (modelCompatibility) throw new Error(modelCompatibility);
      if (!model && !coordinatorId)
        throw new Error(missingModelMessage(modelsLoading, machinePrivate));
      inFlight.current = true;
      setSending(true);
      setError(null);
      setNotice(null);
      // Whitespace after the message is not part of its identity: an unconfirmed send
      // pressed again with one more space is the same command, never a second message.
      // The key and the words sent are the same text: a host given an old command id
      // with other words refuses it as a conflict.
      const body = outgoingText(text);
      const keyParts = [project.id, body, sourceThreadId ?? null, attachments ?? []];
      const lastOrdinalAtSend = latestOrdinal(latestCoordinatorRuns.current);
      const failedRunIdAtSend = latestFailedRunId.current;
      await settleAfter(
        async () => {
          const commandId = receipt.forPrompt(
            coordinatorRetryFingerprint(JSON.stringify(keyParts), retryIdentity),
            () => randomUUID(),
            ownsRetryFlight,
          );
          // A host restarting for an update gets the same command again once it is back.
          const result = await runAfterSave(() =>
            retryTransientSend(
              () =>
                sendCommand({
                  environmentId: project.environmentId,
                  input: {
                    projectId: project.id,
                    commandId: CommandId.make(commandId),
                    prompt: body,
                    ...(attachments?.length ? { attachments } : {}),
                    ...(sourceThreadId ? { sourceThreadId } : {}),
                    // A retry reads sign-in and usage afresh before the host picks a model.
                    ...(ownsRetryFlight ? { recheck: true as const } : {}),
                  },
                }),
              { waitForHost: () => whenHostReady(project.environmentId, { cancelled: false }) },
            ),
          );
          if (result._tag === "Failure") {
            const e = squashAtomCommandFailure(result);
            // Plain words for a lost connection; the failure itself stays as the cause.
            throw new Error(
              hostSendFailureText(e, {
                isThisMachine: hostIsThisDevice,
                fallback: "Delivery was not confirmed. Retry preserves the same request identity.",
              }),
              { cause: e },
            );
          }
          onConfirmed?.();
          receipt.acknowledge(commandId);
          refreshWorkspace();
          const routing = ownsRetryFlight ? result.value.routing : undefined;
          if (routing) {
            const picked = retryRoutingNotice(
              modelLabel(
                providerEntries.get(routing.selection.instanceId) ?? null,
                routing.selection.instanceId,
                routing.selection.model,
              ).full,
            );
            // The retry's turn already started and ended: the projection got
            // here first, so "Retrying on" would stay with nothing to clear it.
            const failedSince = latestFailedRunId.current;
            const turnEnded =
              (!latestCoordinatorWorking.current &&
                latestOrdinal(latestCoordinatorRuns.current) > lastOrdinalAtSend) ||
              (failedSince !== null && failedSince !== failedRunIdAtSend);
            if (!turnEnded) {
              retryNoticeSince.current = {
                ordinal: lastOrdinalAtSend,
                failedRunId: failedRunIdAtSend,
              };
              retryNotice.current = picked;
              setNotice(picked);
            }
          } else setNotice(sourceThreadId ? SENT_WITH_CONTEXT_NOTICE : QUEUED_NOTICE);
        },
        () => {
          if (!ownsRetryFlight) inFlight.current = false;
          setSending(false);
        },
      );
    },
    [
      blocked,
      modelCompatibility,
      model,
      modelsLoading,
      coordinatorId,
      receipt,
      project.environmentId,
      project.id,
      sendCommand,
      runAfterSave,
      refreshWorkspace,
      providerEntries,
      hostIsThisDevice,
    ],
  );
  const coordinatorMessages = coordinatorThread?.projection.messages;
  const coordinatorRuns = coordinatorThread?.projection.runs;
  const failedMessage = coordinatorFailure?.message ?? "";
  const coordinatorLoaded = coordinatorRef === null || coordinatorThread !== null;
  const voiceSnapshot = useMemo(
    () => ({
      loaded: coordinatorLoaded,
      messages: coordinatorMessages ?? [],
      runs: coordinatorRuns ?? [],
      failure: failedRunId === null ? null : { runId: failedRunId, message: failedMessage },
    }),
    [coordinatorLoaded, coordinatorMessages, coordinatorRuns, failedRunId, failedMessage],
  );
  const askByVoice = useCoordinatorVoiceAsk(voiceSnapshot, (text) => routingSend(text));
  const voiceModelProblem = model
    ? coordinatorSelectionProblem(model, hostProviders ?? [])
    : "provider_unavailable";
  const voiceCall = useVoiceCall(
    askByVoice,
    blocked ??
      modelCompatibility ??
      (voiceModelProblem === "coordinator_tools_required"
        ? machinePrivate
          ? "Choose a model with tool support for Persi."
          : "Choose a coordinator model with tool support."
        : voiceModelProblem
          ? machinePrivate
            ? "Connect a provider in Settings > Providers and choose a model for Persi first."
            : "Connect a provider in Settings > Providers and choose a coordinator model first."
          : null),
  );
  const dictation = useVoiceDictation(setPrompt, project.id);
  const coordinatorPaneRef = useRef<HTMLElement | null>(null);
  useDictationShortcut({
    dictation,
    root: coordinatorPaneRef,
    keybindings,
    disabled: voiceCall.active,
  });
  const hostCapabilities = environment?.serverConfig?.environment.capabilities;
  const uploadsSupported = hostCapabilities?.attachmentUploads === true;
  // Coordinator turns carry files the way thread turns do: the agent gets each one's path.
  const maxFileBytes = fileAttachmentStagingLimit({
    attachmentUploadsCapabilityKnown: hostCapabilities !== undefined,
    supportsAttachmentUploads: uploadsSupported,
    maxFileAttachmentBytes: hostCapabilities?.fileAttachments?.maxUploadBytes ?? null,
  });
  // Uploads can take a while; one send owns the composer from the first keypress to the answer.
  const preparing = useSyncExternalStore(
    composer.subscribe,
    () => composer.getSnapshot().submitting,
    () => composer.getSnapshot().submitting,
  );
  // The coordinator's open question is answered here, chat first: options on its card,
  // or the composer's text and files. Answering needs no model, only the host.
  const composerProblem =
    blocked ??
    modelCompatibility ??
    (!model && !coordinatorId ? missingModelMessage(modelsLoading, machinePrivate) : null);
  // Read to a screen reader when an answer is sent or a question settles.
  const [questionAnnouncement, announceQuestion] = useLiveAnnouncement();
  const retireError = useCallback(
    (message: string) => setError((current) => (current === message ? null : current)),
    [],
  );
  const coordinatorQuestion = useCoordinatorQuestion({
    environmentId: project.environmentId,
    coordinatorId,
    projection: coordinatorThread?.projection ?? null,
    composer,
    supportsQuestionAttachments: hostCapabilities?.questionAttachments === true,
    disabled: !canOperate || !connected,
    composerCanAnswer: composerProblem === null,
    reportError: setError,
    retireError,
    announce: announceQuestion,
    isThisDevice: hostIsThisDevice,
  });
  const sendFromComposer = useCallback(
    (text: string, attachments: ReadonlyArray<ChatAttachment> | undefined) =>
      coordinatorQuestion
        ? coordinatorQuestion.answerFromDraft(text, attachments)
        : routingSend(text, undefined, attachments),
    [coordinatorQuestion, routingSend],
  );
  // While the composer can answer, the card above it is the request: no second notice.
  const answersInChat = coordinatorQuestion?.composerCanAnswer === true;
  const retryMessage = coordinatorRetryMessage(coordinatorThread?.projection.messages ?? []);
  const retryCoordinator = useProjectCoordinatorRecovery({
    message: retryMessage,
    projectId: project.id,
    failureRunId: coordinatorFailure?.runId ?? null,
    coordinatorId,
    environmentId: project.environmentId,
    uploadsSupported,
    canRetry: !sending && !preparing && !savingModel && !blocked && !modelCompatibility,
    nativeBusy: coordinatorWorking,
    flight: inFlight,
    composer,
    revision: () => continuationSelection.revision(),
    send: routingSend,
    reportError: setError,
    setRetrying: setRetryingCoordinator,
  });
  // The machine by name when it has one, so errors say "on M1", not "on this machine".
  const knownMachine =
    environment?.label || machineName !== project.environmentId ? machineName : null;
  // The fix for the provider the failed run used, or the one a refused send names.
  const failedRunInstance = coordinatorFailure
    ? (coordinatorThread?.projection.runs.find((run) => run.id === coordinatorFailure.runId)
        ?.modelSelection ?? coordinator?.modelSelection)
    : model;
  const providerFix = useCoordinatorProviderFix({
    environmentId: project.environmentId,
    instanceId: failedRunInstance?.instanceId,
    model: failedRunInstance?.model,
    providers: hostProviders,
    settings: hostSettings,
    machineLabel: knownMachine,
    failureKey: coordinatorFailure?.runId ?? error ?? null,
  });
  const registry = useContext(RegistryContext);
  const resolution = useResolutionFeedback();
  const currentThreadKey = useRef<string | null>(null);
  currentThreadKey.current = selectedThread ? resolutionKey(selectedThread) : null;
  async function resolve(thread: EnvironmentThreadShell) {
    const accepted = await resolution.run(
      thread,
      () => toggleProjectThreadResolution(thread, actions, archived.refresh),
      say("Updating…"),
      say("Thread status could not be changed."),
    );
    if (accepted) registry.refresh(environmentShell.stateAtom(thread.environmentId));
    return accepted;
  }
  async function unpin(thread: EnvironmentThreadShell) {
    const result = await actions.confirmAndUnpinThread(
      scopeThreadRef(thread.environmentId, thread.id),
    );
    if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
    const e = squashAtomCommandFailure(result);
    setError(e instanceof Error ? e.message : say("Thread could not be unpinned."));
  }
  // Resolving the open thread closes it and shows every thread; Reopen keeps it open.
  async function resolveOpenThread(thread: EnvironmentThreadShell) {
    const resolving = thread.archivedAt === null && thread.settledOverride !== "settled";
    const result = await resolve(thread);
    if (!resolving || !result || currentThreadKey.current !== resolutionKey(thread)) return;
    setFindQuery("");
    setPaneTab("threads");
    leaveThread();
  }
  // A project with no threads yet is offered a few first tasks; choosing one is a
  // message to the coordinator like any other, so the coordinator still starts the thread.
  const starters = useStarterSuggestions({
    environmentId: project.environmentId,
    projectId: project.id,
    enabled: snapshot != null && workers.length === 0,
    kind: snapshot?.settings.kind ?? "code",
    goal: liveSettings?.goal ?? snapshot?.settings.goal ?? "",
    hasMemory: (snapshot?.memory.files.length ?? 0) > 0,
  });
  const promptPlaceholder = useCoordinatorPlaceholder(
    workers.length > 0,
    starters.suggestions,
    snapshot?.settings.kind === "personal",
  );
  // Stop and continue every worker at once, from the Threads pane or the composer's `/` commands.
  const bulk = useBulkThreadControl();
  const bulkTargets = useMemo(() => bulkThreadTargets(workers), [workers]);
  const projectThreads = useMemo(
    () => (coordinator ? [...workers, coordinator] : workers),
    [workers, coordinator],
  );
  const readProjectThreads = useCallback(() => projectThreads, [projectThreads]);
  const runAppCommand = useComposerAppCommands({
    thread: coordinator ?? null,
    projectThreads: readProjectThreads,
  });
  const appCommandsOffered = canOperate && connected;
  const [startingSuggestion, setStartingSuggestion] = useState<string | null>(null);
  // Sent cards come from the coordinator thread, so they survive a reload. Until
  // the host echoes the message, a local mark holds the card, keyed by the
  // failure showing when it was sent: a newer failure releases it for a retry.
  const [startedSuggestions, setStartedSuggestions] = useState<ReadonlyMap<string, string | null>>(
    () => new Map(),
  );
  const sentSuggestions = new Set(
    sentStarterIds(starters.suggestions, coordinatorThread?.projection ?? null, coordinatorFailure),
  );
  for (const [id, failureAtSend] of startedSuggestions)
    if ((coordinatorFailure?.runId ?? null) === failureAtSend) sentSuggestions.add(id);
  async function startSuggestion(suggestion: ProjectStarterSuggestion) {
    if (startingSuggestion !== null || composer.getSnapshot().submitting) return;
    setStartingSuggestion(suggestion.id);
    setError(null);
    const failureAtSend = coordinatorFailure?.runId ?? null;
    await settleCaught(
      async () => {
        await routingSend(suggestion.prompt);
        setStartedSuggestions((current) => new Map(current).set(suggestion.id, failureAtSend));
        // A phone shows one pane at a time; the coordinator's answer is in the other one.
        if (phone) setOverviewOpen(false);
      },
      (e) => setError(e instanceof Error ? e.message : "The suggestion was not sent."),
      () => setStartingSuggestion(null),
    );
  }
  // The status line above the message box already names the problem; the list says
  // only when its starters work again, or the step that makes them work.
  const startersBlocked =
    (hostStatus
      ? hostStatus.action
        ? tx(hostStatus.action)
        : hostStatus.tone === "busy"
          ? tx("You can start these once it catches up.")
          : tx("You can start these once it reconnects.")
      : blocked) ??
    (!model && !coordinatorId
      ? modelsLoading
        ? "Models are still loading from this host."
        : machinePrivate
          ? "Choose a model for Persi to start one of these."
          : "Choose a coordinator model to start one of these."
      : null);
  const starterList = (
    <StarterSuggestions
      suggestions={starters.suggestions}
      loading={starters.loading}
      layout="list"
      heading={say("Suggested first threads")}
      personal={machinePrivate}
      blocked={startersBlocked}
      startingId={startingSuggestion}
      startedIds={sentSuggestions}
      onStart={(suggestion) => void startSuggestion(suggestion)}
    />
  );
  const coordinatorTone = coordinator ? threadTone(coordinator) : null;
  // Native review controls stay with the coordinator, in this project's main pane.
  const detailIsCurrent =
    coordinatorDetailStatus === "live" &&
    coordinatorThread !== null &&
    DateTime.isDateTime(coordinatorThread.projection.updatedAt) &&
    DateTime.toEpochMillis(coordinatorThread.projection.updatedAt) >=
      Date.parse(coordinator?.updatedAt ?? "");
  const obsoleteQuestionAttention =
    detailIsCurrent &&
    coordinator?.hasPendingUserInput === true &&
    coordinatorQuestion === null &&
    !coordinatorThread!.projection.runtimeRequests.some(
      (request) =>
        request.kind === "user_input" &&
        request.status === "pending" &&
        !answeredRuntimeRequestCopy(request, coordinatorThread!.projection.runtimeRequests) &&
        !supersededMessageUserInputRequest(request, {
          runs: coordinatorThread!.projection.runs ?? [],
          nodes: coordinatorThread!.projection.nodes ?? [],
          runtimeRequests: coordinatorThread!.projection.runtimeRequests ?? [],
        }),
    );
  // The shell owns every project badge. Refresh that shared read model when
  // current detail disproves an old flag; do not ask the person to clear it.
  const refreshedAttention = useRef<string | null>(null);
  useEffect(() => {
    if (!obsoleteQuestionAttention) return;
    const key = `${coordinatorId}:${coordinator?.updatedAt}`;
    if (refreshedAttention.current === key) return;
    refreshedAttention.current = key;
    refreshAttentionShell();
  }, [obsoleteQuestionAttention, coordinatorId, coordinator?.updatedAt, refreshAttentionShell]);
  const coordinatorAsk = coordinatorAttention(
    coordinator
      ? {
          ...coordinator,
          hasPendingUserInput: obsoleteQuestionAttention ? false : coordinator.hasPendingUserInput,
          // The summary runs ahead of the detail: say so instead of offering a
          // button that opens a list with nothing in it (1676).
          ...(coordinatorQuestion === null
            ? {
                questionCard: !connected
                  ? ("unreachable" as const)
                  : detailIsCurrent
                    ? ("missing" as const)
                    : ("loading" as const),
              }
            : {}),
        }
      : null,
  );
  const questionText =
    coordinatorQuestion?.active.questions[coordinatorQuestion.questionIndex]?.question;
  const attention =
    coordinatorAsk?.reason === "input" && questionText
      ? { ...coordinatorAsk, message: questionText, action: "View question" }
      : coordinatorAsk;
  const chipOpens =
    attention?.reason === "input" && answersInChat
      ? "answer"
      : attention &&
          attention.reason !== "failed" &&
          attention.action !== null &&
          attention.opens !== "reload"
        ? "coordinator-review"
        : "conversation";
  const openCoordinatorPage = useCallback(() => {
    if (!coordinatorId) return;
    setCoordinatorReviewView("requests");
    setCoordinatorDetailsOpen(true);
    if (phone) setOverviewOpen(false);
  }, [coordinatorId, phone, setOverviewOpen]);
  const openCoordinatorActivity = useCallback(
    (runId: string) => {
      if (!coordinatorId) return;
      setCoordinatorActivityRunId(runId);
      setCoordinatorReviewView("activity");
      setCoordinatorDetailsOpen(true);
    },
    [coordinatorId],
  );

  const attentionProjects = useMemo(
    () =>
      executionScopes.map((scope) => ({
        environmentId: scope.environmentId,
        id: scope.projectId,
        workspaceSettings: {
          logicalProject: project.workspaceSettings?.logicalProject,
          coordinatorThreadId:
            scope.environmentId === project.environmentId && scope.projectId === project.id
              ? mainCoordinatorId
              : scope.coordinatorThreadId,
        },
      })),
    [
      executionScopes,
      project.environmentId,
      project.id,
      project.workspaceSettings?.logicalProject,
      mainCoordinatorId,
    ],
  );
  const projectAttention = useProjectAttention(shells, attentionProjects);
  const representedRemoteThreads = useMemo(
    () => projectAttention.roots.map((root) => root.thread),
    [projectAttention.roots],
  );
  const unrepresentedRemoteWorkers = useMemo(
    () => visibleRemoteWorkers(remoteWorkers, representedRemoteThreads),
    [remoteWorkers, representedRemoteThreads],
  );
  const remoteWorkerCount = unrepresentedRemoteWorkers.length;
  // A check's project still lists what it asks; it just counts nothing as waiting.
  const unattended =
    isAutomatedMember(project) &&
    iconCheckouts.every(isAutomatedMember) &&
    !projectShowsWaitingCount(projectNotificationLevel(project));
  const waiting = unattended ? 0 : projectAttention.count;
  // A worker's ask stays on the worker: the chip keeps the coordinator's own state
  // and only adds a way into the first thread that needs the person. A project that
  // alerts for nothing adds none, as its count and pills do.
  const workerAsks = useMemo(
    () =>
      attention || unattended
        ? []
        : workerThreadsNeedingYou(projectAttention.roots, projectAttention.remoteAsks),
    [attention, unattended, projectAttention.roots, projectAttention.remoteAsks],
  );
  const firstWorkerAsk = workerAsks[0] ?? null;
  const firstWorkerAskTitle = firstWorkerAsk?.title || say("Untitled thread");
  const workerAsksText = firstWorkerAsk ? say(workersNeedYouText(workerAsks.length)) : null;
  const openLink = useOpenLink(null);
  const machineLabels = useMemo(
    () =>
      new Map<string, string>([
        // Every seat of the linked Persi counts, so each chat carries its machine's tag.
        ...(linkedAssistant
          ? executionScopes.map((scope) => [scope.environmentId, scope.environmentId] as const)
          : []),
        ...iconCheckouts.map(
          (member) =>
            [
              member.environmentId,
              checkouts.find((checkout) => checkout.key === `${member.environmentId}:${member.id}`)
                ?.machine ?? member.environmentId,
            ] as const,
        ),
      ]),
    [iconCheckouts, checkouts, linkedAssistant, executionScopes],
  );
  // Resolve runs on each thread's own machine, so every thread asks about its own.
  const resolveBlockedReason = useThreadResolveBlockedReason(machineLabels);
  // Every copy of the repository, linked or not, merges through pull requests
  // on the shared remote, so the PRs tab lists them all with their machine.
  const prMachineCount = machineLabels.size;
  const checkoutRefs = useMemo(
    () =>
      iconCheckouts.map((member) => ({
        environmentId: member.environmentId,
        projectId: member.id,
      })),
    [iconCheckouts],
  );
  const checkoutThreads = useThreadShellsForProjectRefs(checkoutRefs);
  const pullRequests = collectProjectPullRequests(
    [...(coordinator ? [coordinator] : []), ...workers, ...checkoutThreads],
    prMachineCount > 1
      ? (environmentId) => machineLabels.get(environmentId) ?? environmentId
      : undefined,
  );
  const openPullRequests = openPullRequestCount(pullRequests);
  const projectArtifacts = useProjectArtifacts({
    environmentId: project.environmentId,
    projectId: project.id,
    workspaceRoot: project.workspaceRoot,
    enabled: connected,
    // Only this project's threads: `shells` holds every host's, for placing an open thread.
    threads: projectShells,
    designs: designs.designs,
  });
  // Files, boards and the library live in a folder: the machine's library folder, else the project's.
  const artifactRoot = projectArtifacts.library?.workspaceRoot ?? project.workspaceRoot;
  // The tab badge and the header button count the Artifacts tab's list: nothing until there is a folder.
  const artifactCount = visibleProjectArtifactCount(
    artifactRoot,
    projectArtifacts.artifacts.length,
  );
  // `?new=whiteboard` and `?open=<path>` from the whiteboard picker make or open a board here.
  // A project with no folder has nowhere to keep a board, so its link waits for one.
  const newWhiteboard =
    artifactRoot === null ? null : (
      <WhiteboardDeepLink
        request={whiteboardRequest}
        ready={selectionSettled}
        checkoutGone={whiteboardCheckoutGone}
        environmentId={project.environmentId}
        projectId={project.id}
        workspaceRoot={artifactRoot}
        artifacts={projectArtifacts.artifacts}
        loaded={projectArtifacts.loaded}
        onCreated={projectArtifacts.refresh}
      />
    );
  const coordinatorIds = useMemo(() => {
    const ids = new Set<string>();
    if (paneScope.coordinatorThreadId) ids.add(paneScope.coordinatorThreadId);
    for (const member of paneScope.members ?? [])
      if (member.coordinatorThreadId) ids.add(member.coordinatorThreadId);
    return ids;
  }, [paneScope]);
  const unreachableHosts = useUnreachableHosts();
  const hostReachStates = useHostReachStates();
  // A machine already shown as not connected says so itself; the rest are named.
  const archivedNotice = archivedHistoryNotice({
    failedEnvironmentIds: archived.failedEnvironmentIds,
    reach: hostReachStates,
    label: (environmentId) => {
      const name = machineLabels.get(environmentId);
      return name === undefined || name === environmentId ? null : name;
    },
  });
  const subagents = useThreadSubagents({
    thread: selectedThread,
    shells,
    coordinatorIds,
    unreachable: unreachableHosts,
  });
  const peekedSubagent =
    selectedThread !== null && subagentPeek?.hostId === selectedThread.id
      ? (shells.find(
          (shell) =>
            shell.environmentId === selectedThread.environmentId &&
            shell.id === subagentPeek.subagentId,
        ) ?? null)
      : null;
  const closeSubagentPeek = useCallback(() => setSubagentPeek(null), []);
  // Alerts treat the peeked subagent as on screen.
  usePublishSubagentPeek(selectedThread, subagentPeek);
  // Working subagents keep their thread's row busy: "Working · 2 subagents".
  const runningSubagents = useMemo(
    () =>
      listedRunningSubagents({
        threads: workers,
        shells,
        coordinatorIds,
        unreachable: unreachableHosts,
        selected: selectedThread,
        selectedEntries: subagents,
      }),
    [coordinatorIds, selectedThread, shells, subagents, unreachableHosts, workers],
  );
  // An idle thread's children, read from shells only; the list asks on its own minute tick.
  const delegation = useCallback(
    (nowMs: number) =>
      listedThreadDelegation({
        threads: workers,
        shells,
        coordinatorIds,
        unreachable: unreachableHosts,
        nowMs,
      }),
    [coordinatorIds, shells, unreachableHosts, workers],
  );
  const paneBar: ProjectPaneBarProps = {
    personal: snapshot?.settings.kind === "personal",
    tab: paneTab,
    onTabChange: setPaneTab,
    counts: {
      threads: {
        value: waiting,
        label: projectAttention.complete
          ? needsYouLabel(waiting).replace(/^\d+ /, "")
          : `${needsYouLabel(waiting).replace(/^\d+ /, "")} · partial`,
        tone: "waiting",
      },
      artifacts: {
        value: artifactCount,
        label: artifactCount === 1 ? "artifact" : "artifacts",
      },
      prs: { value: openPullRequests, label: "open" },
    },
    onNewThread: askCoordinator,
    expanded: paneExpanded,
    onToggleExpanded: () => setPaneExpanded((value) => !value),
    onClose: hideOverview,
    ...(hasBoard ? {} : { hiddenTabs: ["board"] as const }),
  };
  const overviewShortcut = shortcutLabelForCommand(keybindings, "rightPanel.toggle");
  const paneOpen = overviewOpen || selectedThread !== null;
  // The desktop app's primary host is this Mac, so its owner is the person looking;
  // a browser may be paired with someone else's server.
  const greetsByName = isElectron && project.environmentId === primaryEnvironmentId;
  // Puts a request in the coordinator's composer for the person to send or edit.
  const draftForCoordinator = (text: string) => {
    setPrompt((current) => quickStartDraft(current, text));
    // Typing continues at the end of the filled-in request.
    requestAnimationFrame(() => {
      const field = document.getElementById("project-prompt");
      if (!(field instanceof HTMLTextAreaElement)) return;
      field.focus();
      field.setSelectionRange(field.value.length, field.value.length);
    });
  };
  const reopenFirstFeature = useFirstFeatureReopen(project);
  // A request for the person to send, from the Board or the first feature guide.
  const draftRequest =
    canOperate && connected
      ? (text: string) => {
          // The composer sits behind an expanded panel, and on a phone
          // behind the panel itself.
          setPaneExpanded(false);
          if (phone) {
            setSelected(null);
            setOverviewOpen(false);
          }
          draftForCoordinator(text);
        }
      : undefined;
  const quickStarts = (
    <CoordinatorQuickStarts
      // Hidden sends can't be appended to: a chip waits while a message is on its way.
      disabled={!canOperate || !connected || sending || preparing}
      onPrompt={draftForCoordinator}
      onConnections={() => setTab("environment")}
    />
  );
  // Claude's project home: a short greeting and three ways in, at the top of an empty
  // conversation. The host's project-specific ideas stay in the Threads pane.
  const welcome = (
    <div className="project-conversation-empty sws-coordinator-empty sws-coordinator-greeting">
      <p className="sws-greeting">
        {greetingLine(greetsByName ? (environment?.label ?? null) : null)}
        <br />
        {snapshot?.settings.kind === "personal"
          ? `Excited to get started as your ${PERSONAL_ASSISTANT_LABEL.toLowerCase()}. Here are a few ways to begin.`
          : `Excited to get started on ${projectTitle}. Here are a few ways to begin.`}
      </p>
      {quickStarts}
    </div>
  );
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden">
      <div className="project-surface project-workspace sws-project flex min-h-0 flex-1 flex-col">
        {newWhiteboard}
        {planOpen && (
          <ProjectPlan
            project={project}
            canOperate={canOperate && connected}
            onClose={() => setPlanOpen(false)}
            onOpenThread={openThread}
            onExecuteTask={(taskId) =>
              routingSend(
                `Work on saved project plan task ${taskId}. Read studio_project_plan_read for the current spec, criteria and owner. Delegate as appropriate; the executing thread should claim its own task using studio_project_plan_claim, preserve existing owners, and report concrete evidence. Reported completion remains separate from human verification.`,
              )
            }
          />
        )}
        <ProjectWorkspaceColumns
          open={paneOpen}
          expanded={paneExpanded}
          phone={phone}
          workerOpen={!!selectedThread}
        >
          <section
            ref={coordinatorPaneRef}
            className="project-coordinator sws-coordinator machine-pane"
            {...machineColorProps(machineIdentity)}
            aria-label={machinePrivate ? "Persi" : "Project coordinator"}
            data-project-pane="coordinator"
          >
            {/* The top bar spans this column only: the panel beside it runs the full
                height and keeps its own header in the same title row. */}
            <WorkspacePageHeader
              electron={isElectron}
              reserveNativeControls={isElectron && !paneOpen}
              className="project-topbar project-workspace-header sws-topbar"
            >
              <div className="project-workspace-identity sws-project-id">
                <ProjectIconButton
                  project={project}
                  checkouts={iconCheckouts}
                  disabled={!canOperate || !connected}
                  className="size-5 shrink-0"
                />
                <Tip
                  label={
                    snapshot?.settings.kind === "personal"
                      ? `${projectTitle} · ${PERSONAL_ASSISTANT_LABEL}`
                      : project.workspaceRoot
                  }
                >
                  <h1>{projectTitle}</h1>
                </Tip>
                {/* Another machine's coordinator: its name and the window's, both visible. */}
                <CoordinatorMachineTag
                  shownEnvironmentId={project.environmentId}
                  shownLabel={environment?.label}
                  windowEnvironmentId={primaryEnvironmentId}
                />
                {snapshot?.settings.kind === "personal" ? (
                  <Tip label={PERSONAL_ASSISTANT_DESCRIPTION}>
                    <span className="sws-tag">
                      {PERSONAL_ASSISTANT_LABEL}
                      <span className="sr-only">: {PERSONAL_ASSISTANT_DESCRIPTION}</span>
                    </span>
                  </Tip>
                ) : null}
              </div>
              <div className="project-header-actions sws-top-actions">
                <MachineResourcePill />
                {headerArtifactsButtonShown({
                  paneOpen,
                  threadSelected: selectedThread !== null,
                }) ? (
                  <ProjectArtifactsButton count={artifactCount} onClick={showArtifactsTab} />
                ) : null}
                <Tip
                  label={`${paneOpen ? "Hide" : "Show"} overview${overviewShortcut ? ` (${overviewShortcut})` : ""}`}
                >
                  <button
                    type="button"
                    className="project-control sws-top-button sws-overview-toggle"
                    aria-label={`Overview${!paneOpen && waiting > 0 ? `, ${needsYouLabel(waiting)}` : ""}`}
                    aria-pressed={paneOpen}
                    aria-controls={paneOpen ? "project-threads-pane" : undefined}
                    onClick={toggleOverview}
                  >
                    <PanelRightIcon aria-hidden />
                    <span>Overview</span>
                    {!paneOpen && waiting > 0 ? (
                      <span className="sws-count sws-count-waiting" aria-hidden>
                        {waiting}
                      </span>
                    ) : null}
                  </button>
                </Tip>
                <ThreadArtifactsMenu
                  threadRef={coordinatorRef}
                  cwd={project.workspaceRoot ?? undefined}
                  onShowProjectArtifacts={showArtifactsTab}
                />
                <TimelineDetailMenu
                  appearance="project"
                  active={!(paneOpen && (paneExpanded || phone))}
                  coordinator
                  threadKey={coordinatorRef ? scopedThreadKey(coordinatorRef) : null}
                  project={headerProject}
                />
                <Tip label="Project settings">
                  <button
                    type="button"
                    className="sws-icon-button"
                    aria-label="Project settings"
                    onClick={() => setTab("general")}
                  >
                    <SettingsIcon aria-hidden />
                  </button>
                </Tip>
                <ProjectMoreMenu
                  project={project}
                  projectKey={projectKey}
                  projectTitle={projectTitle}
                  onOpenPlan={() => setPlanOpen(true)}
                  onOpenBoard={
                    hasBoard
                      ? () => {
                          showPaneTab("board");
                          setPaneExpanded(true);
                        }
                      : undefined
                  }
                  onOpenSettingsTab={setTab}
                  onOpenFirstFeatureGuide={reopenFirstFeature}
                  designHere={project.environmentId === primaryEnvironmentId}
                />
              </div>
            </WorkspacePageHeader>
            {machinePrivate ? null : (
              <FolderCopyBanner environmentId={project.environmentId} projectId={project.id} />
            )}
            {/* The sample project's first feature guide (1398); nothing for any other project. */}
            <FirstFeatureGuide
              project={project}
              specweave={specweaveStateOf(snapshot)}
              specweaveWaiting={snapshot?.specweaveSetupFailure !== undefined}
              askWaiting={coordinatorFailure !== null || Boolean(coordinator?.limitRecovery)}
              author={model ?? null}
              canOperate={canOperate && connected}
              onShowBoard={showBoardTab}
              onOpenIncrement={(incrementId) => {
                showBoardTab();
                boardIncrement.open(incrementId);
              }}
              onAsk={draftRequest}
              onOpenThread={showCoordinator}
            />
            {machinePrivate &&
            !linkedAssistant &&
            primaryEnvironmentId !== null &&
            project.environmentId !== primaryEnvironmentId ? (
              <OtherMachineAssistantNotice machineName={machineName} />
            ) : null}
            {coordinatorDetailsOpen && coordinatorId ? (
              <Suspense fallback={null}>
                <ProjectCoordinatorDetails
                  environmentId={project.environmentId}
                  threadId={coordinatorId}
                  error={error}
                  view={coordinatorReviewView}
                  runId={coordinatorReviewView === "activity" ? coordinatorActivityRunId : null}
                  routing={{
                    saveCoordinatorModel,
                    continueCoordinator: (operation) =>
                      runAfterSave(() => operation(continuationSelection.selection())),
                    coordinatorThreadId: coordinatorId,
                    send: (text, attachments) => routingSend(text, undefined, attachments),
                    openCoordinator,
                    openThread: openThreadInPane,
                    coordinatorQuestion: coordinatorQuestion && {
                      question: coordinatorQuestion,
                      composer,
                      environmentId: project.environmentId,
                      cwd: project.workspaceRoot ?? undefined,
                      uploadsSupported,
                      canAttach: canOperate && connected,
                      hostReachable: connected,
                      maxFileBytes,
                      composerProblem,
                    },
                  }}
                  onClose={() => setCoordinatorDetailsOpen(false)}
                />
              </Suspense>
            ) : null}
            <div className="contents">
              <h2 className="sr-only">{machinePrivate ? "Persi" : "Coordinator"}</h2>
              {workspaceError && (
                <p className="project-notice sws-pane-notice" role="alert">
                  {workspaceError}{" "}
                  <Button variant="outline" size="xs" onClick={query.refresh}>
                    Retry
                  </Button>
                </p>
              )}
              <ProjectHandoffRecovery scopes={executionScopes} members={iconCheckouts} />
              {/* A personal project has no folder of its own to relink; wait for its kind. */}
              {snapshot && !machinePrivate ? (
                <ProjectFolderHealthNotice
                  project={project}
                  machine={machineName}
                  onRelink={() => openSettingsAt("environment", "project-folder")}
                />
              ) : null}
              <ProjectExecutionHistory
                project={project}
                members={iconCheckouts}
                scopes={executionScopes}
              />
              {conversationCoordinatorId ? (
                <CoordinatorConversation
                  key={project.id}
                  project={project}
                  coordinatorId={conversationCoordinatorId}
                  workers={workers.filter(
                    (thread) => thread.environmentId === project.environmentId,
                  )}
                  remoteWorkerThreads={coordinatorRemoteWorkerThreads}
                  peerThreads={workers.filter(
                    (thread) => thread.environmentId !== project.environmentId,
                  )}
                  environmentThreads={linkTargets}
                  onOpenThread={openThread}
                  canChange={canWriteSourceControl && connected}
                  onCreatePullRequest={createPullRequest}
                  onOpenPullRequest={(url) => void openLink(url).catch(() => undefined)}
                  attention={attention?.reason === "input" && answersInChat ? null : attention}
                  onOpenCoordinatorPage={openCoordinatorPage}
                  onAttentionAction={
                    attention?.opens === "reload" ? reloadCoordinatorDetail : openCoordinatorPage
                  }
                  onOpenCoordinatorActivity={openCoordinatorActivity}
                  failure={coordinatorFailure}
                  onRetry={retryCoordinator}
                  onSwitchModel={blocked ? undefined : switchModel}
                  switchDisabled={
                    coordinatorWorking || sending || preparing || savingModel || switchingBack
                  }
                  retrying={retryingCoordinator}
                  fix={providerFix}
                  retryDisabled={
                    Boolean(blocked) ||
                    Boolean(modelCompatibility) ||
                    sending ||
                    preparing ||
                    savingModel ||
                    retryMessage === null
                  }
                  progress={coordinatorWork}
                  // The greeting waits for the read: it may yet name another coordinator.
                  empty={snapshot ? welcome : null}
                />
              ) : snapshot != null && !mainCoordinatorId ? (
                // Only a project known to have no coordinator yet is greeted: while the
                // workspace read is pending, a coordinator with history may be behind it.
                welcome
              ) : null}
              {conversationCoordinatorId ? (
                <CoordinatorSpecweaveCard
                  environmentId={project.environmentId}
                  projectId={project.id}
                  threadId={conversationCoordinatorId}
                />
              ) : null}
              {coordinatorOpenDecision !== null ? (
                <ThreadBlockerNote
                  blocker={coordinatorOpenDecision}
                  decision
                  // The same gate as attaching: this person may operate the host, and it is connected.
                  onDismiss={canOperate && connected ? dismissCoordinatorDecision : undefined}
                />
              ) : null}
              <QuestionLiveStatus announcement={questionAnnouncement} />
              <CoordinatorComposer
                composer={composer}
                // A viewer showing the coordinator borrows this composer.
                threadRef={coordinatorRef}
                // The box wears the machine the chip names: the one shown.
                environmentId={project.environmentId}
                cwd={project.workspaceRoot}
                sendBlocked={
                  Boolean(blocked) ||
                  Boolean(modelCompatibility) ||
                  (!model && !coordinatorId) ||
                  savingModel ||
                  sending
                }
                // Busy, not signed out or stopped, and nothing else in the way.
                holdWhileOut={coordinatorHoldsWhileOut({
                  hostIsThisDevice,
                  hostTone: hostStatus?.tone,
                  ownershipProblem: Boolean(ownershipProblem),
                  modelIncompatible: Boolean(modelCompatibility),
                  canStart: Boolean(model || coordinatorId),
                  projectBlocked: sendKnownRefused,
                  savingModel,
                  sending,
                })}
                hostLoading={projectAdmissionLoading({
                  connected,
                  canOperate,
                  accessUnknown: operateAccess === "unknown",
                  accessReadFailed: sessionReadFailed,
                  settingsLoaded: Boolean(snapshot?.settings),
                  settingsReadFailed: query.error !== null,
                  settingsReading: query.isPending,
                })}
                missingModel={
                  !blocked && !model && !coordinatorId
                    ? missingModelMessage(modelsLoading, machinePrivate)
                    : null
                }
                canAttach={canOperate && connected}
                uploadsSupported={uploadsSupported}
                maxFileBytes={maxFileBytes}
                sending={sending}
                placeholder={
                  coordinatorQuestion
                    ? say("Answer the coordinator: type, paste or attach, then send")
                    : hostStatus?.keepsDraft
                      ? tx("Your draft stays here until it reconnects.")
                      : promptPlaceholder
                }
                hostReachable={connected}
                draftSentElsewhere={() =>
                  durableCoordinatorDraftSentElsewhere(project.environmentId, project.id)
                }
                promptLabel={
                  coordinatorQuestion
                    ? machinePrivate
                      ? "Your answer to Persi's question"
                      : "Your answer to the coordinator's question"
                    : machinePrivate
                      ? "Message Persi"
                      : "Message the project coordinator"
                }
                question={
                  coordinatorQuestion ? (
                    <CoordinatorQuestionCard
                      question={coordinatorQuestion}
                      environmentId={project.environmentId}
                      cwd={project.workspaceRoot ?? undefined}
                      onAnswerElsewhere={openCoordinatorPage}
                    />
                  ) : null
                }
                keybindings={keybindings}
                isPhoneKeyboard={isPhoneKeyboard}
                sendShortcut={sendShortcut}
                // A routed message goes to the coordinator as typed: commands and skills here act on this machine.
                onAppCommand={appCommandsOffered ? runAppCommand : null}
                provider={model ? (providerEntries.get(model.instanceId) ?? null) : null}
                onSend={sendFromComposer}
                onError={setError}
                status={
                  <>
                    {hostStatus ? (
                      <ProjectComposerHostStatus
                        status={hostStatus}
                        environmentId={project.environmentId}
                      />
                    ) : null}
                    {blocked && !hostStatus && (
                      <p className="project-muted" role="status">
                        {blocked}
                      </p>
                    )}
                    {/* A send refused for the host the line names would only repeat it. */}
                    {error && !(hostStatus && error === blocked) && (
                      <p role="alert">
                        {nameMachineInText(say(error), knownMachine)}
                        {providerFix && !coordinatorFailure ? (
                          <span className="mt-2 flex">
                            <CoordinatorFixButton
                              fix={providerFix}
                              variant="outline"
                              doneText="Installed. Send your message again."
                            />
                          </span>
                        ) : null}
                      </p>
                    )}
                  </>
                }
                notices={
                  <>
                    {/* A "Queued" notice must not stand beside a turn that failed. */}
                    {notice &&
                      (!coordinatorFailure || notice === modelSavedNotice) &&
                      !(coordinatorWorking && SEND_NOTICES.has(notice)) && (
                        <p className="project-muted" role="status">
                          {say(notice)}
                        </p>
                      )}
                    <VoiceCallBar call={voiceCall} say={say} />
                    <VoiceDictationBar dictation={dictation} />
                  </>
                }
                meta={
                  <>
                    <ProjectOrchestratorSwitcher
                      project={project}
                      label={environment?.label ?? "Host"}
                      connected={connected}
                      isThisDevice={hostIsThisDevice}
                      disconnectedLabel={hostDisconnectedLabel(
                        environment?.connection,
                        admissionContext,
                      )}
                      projectTitle={projectTitle}
                      current={`${project.environmentId}:${project.id}`}
                      copies={checkouts}
                      unknown={unknownMachines}
                      savedMachineMissing={savedMachineMissing}
                      // Viewing only changes what this page shows.
                      onView={
                        onCheckout
                          ? (key) => {
                              if (key !== `${project.environmentId}:${project.id}`) onCheckout(key);
                            }
                          : null
                      }
                      // Continuing the coordinator here is its own confirmed action.
                      onCopy={canOperate && !machinePrivate ? requestHandoff : null}
                      onContinuePersonal={
                        machinePrivate
                          ? canOperate && mainCoordinatorId
                            ? () =>
                                requestPersonalContinuation(
                                  scopeThreadRef(project.environmentId, mainCoordinatorId),
                                  project.id,
                                )
                            : null
                          : undefined
                      }
                      syncReadOnly={!canOperate && !machinePrivate}
                    />
                    {/* After the model, at the row's end: voice and the run state are icons,
                        so the machine and the model keep the room. */}
                    <span className="sws-composer-aside" data-composer-aside="">
                      {!machinePrivate && !pageHidden && !voiceCall.active && !dictation.active && (
                        <ProjectAgent
                          key={JSON.stringify([project.environmentId, project.id])}
                          project={project}
                          jarvisScope={{
                            project,
                            projects: loadedProjects ?? [],
                            threads: projectShells,
                            selected: selectedThread?.id ?? null,
                            coordinator: mainCoordinatorId,
                            openThread,
                            personal: personalEnabled && !showProjectAgent,
                            noteFiles:
                              canReadNotes && !showProjectAgent
                                ? {
                                    list: async (cwd) => {
                                      const found = await listNotes({
                                        environmentId: project.environmentId,
                                        input: { cwd, directoryPath: "", details: true },
                                      });
                                      return found._tag === "Success" && !found.value.truncated
                                        ? found.value.entries
                                        : [];
                                    },
                                    read: async (cwd, relativePath) => {
                                      const found = await readNote({
                                        environmentId: project.environmentId,
                                        input: { cwd, relativePath, maxBytes: 8192 },
                                      });
                                      return found._tag === "Success" &&
                                        !found.value.truncated &&
                                        found.value.byteLength <= 8192
                                        ? found.value.contents
                                        : null;
                                    },
                                  }
                                : undefined,
                            search: async (source, query) => {
                              const result = await searchJarvis({
                                environmentId: source.environmentId,
                                input: {
                                  projectId: source.id,
                                  query,
                                  limit: PROJECT_KNOWLEDGE_SEARCH_MAX_RESULTS,
                                },
                              });
                              return result._tag === "Failure" ? null : result.value;
                            },
                            prepareProject: (source) => {
                              const group = groupsForJarvis.find(
                                (g) =>
                                  g.memberProjects.length === 1 &&
                                  g.memberProjects.some(
                                    (m) =>
                                      m.environmentId === source.environmentId &&
                                      m.id === source.id,
                                  ),
                              );
                              if (!group) return null;
                              return () =>
                                void navigate({
                                  to: "/projects/$projectKey",
                                  params: { projectKey: group.projectKey },
                                });
                            },
                          }}
                          desktopLocal={!showProjectAgent}
                          title={projectTitle}
                          machine={machineName}
                          viewLabel={
                            selectedThread
                              ? `Thread ${selectedThread.title}`
                              : overviewOpen
                                ? `Coordinator (${paneTab} pane)`
                                : "Coordinator"
                          }
                          onOpenSettings={(target) => {
                            if (target === "appearance") {
                              void navigate({ to: "/settings/appearance" });
                            } else {
                              const where = handsSettingsLocation(primaryEnvironmentId);
                              void navigate({ ...where, search: where.search as never });
                            }
                          }}
                          coordinator={mainCoordinatorId}
                          model={
                            threadTrack === undefined
                              ? (project.defaultModelSelection ??
                                trackSettings?.defaultModelSelection ??
                                model)
                              : threadTrack
                          }
                          tracks={threadTrack !== undefined}
                          workspace={trackSettings?.defaultThreadEnvMode ?? null}
                          fromOrigin={trackSettings?.newWorktreesStartFromOrigin ?? false}
                          blocked={
                            blocked ??
                            (!canOperate ||
                            !snapshot ||
                            !connected ||
                            !trackSettings ||
                            modelsLoading
                              ? "Waiting for project access and model settings."
                              : liveSettings?.paused || liveSettings?.archived
                                ? "Resume this project to use Persi Jarvis."
                                : null)
                          }
                          openThread={openThread}
                        />
                      )}
                      <ComposerVoiceMenu
                        dictation={dictation}
                        call={voiceCall}
                        callDisabled={Boolean(blocked) || (!model && !coordinatorId)}
                        shortcut={shortcutLabelForCommand(keybindings, "composer.dictation.toggle")}
                        say={say}
                      />
                      {coordinator && coordinatorTone ? (
                        <Tip
                          label={
                            chipOpens === "answer"
                              ? machinePrivate
                                ? "Persi asked you a question. Answer it in the message box"
                                : "The coordinator asked you a question. Answer it in the message box"
                              : attention && chipOpens === "coordinator-review"
                                ? `${say(attention.message)} Review here`
                                : firstWorkerAsk && workerAsksText
                                  ? `${THREAD_TONE_LABELS[coordinatorTone]} · ${workerAsksText}. Open ${firstWorkerAskTitle}`
                                  : machinePrivate
                                    ? `${THREAD_TONE_LABELS[coordinatorTone]}. Persi's status: show its latest message`
                                    : `${THREAD_TONE_LABELS[coordinatorTone]}. Coordinator status: show its latest message`
                          }
                        >
                          <button
                            type="button"
                            className="sws-state"
                            data-tone={coordinatorTone}
                            data-opens={
                              chipOpens === "conversation" && firstWorkerAsk ? "thread" : chipOpens
                            }
                            onClick={
                              chipOpens === "answer"
                                ? () => void focusCoordinatorPrompt()
                                : chipOpens === "coordinator-review"
                                  ? openCoordinatorPage
                                  : firstWorkerAsk
                                    ? () =>
                                        firstWorkerAsk.unloaded
                                          ? void navigate({
                                              to: "/$environmentId/$threadId",
                                              params: {
                                                environmentId: firstWorkerAsk.environmentId,
                                                threadId: firstWorkerAsk.id,
                                              },
                                            })
                                          : openThread(
                                              firstWorkerAsk.id,
                                              firstWorkerAsk.environmentId,
                                            )
                                    : openCoordinator
                            }
                          >
                            <span className="sws-dot" data-tone={coordinatorTone} aria-hidden />
                            {/* Words only when it needs the person; otherwise the dot and its
                              tooltip say it, and the composer's line keeps its room. */}
                            <span
                              className={STATE_WORDS.has(coordinatorTone) ? undefined : "sr-only"}
                              data-state-label=""
                            >
                              {THREAD_TONE_LABELS[coordinatorTone]}
                            </span>
                            {/* The composer's line has no room for it: the tooltip and
                              screen readers say how many threads need the person. */}
                            {workerAsksText ? (
                              <span className="sr-only" data-worker-asks="">
                                {" · "}
                                {workerAsksText}
                              </span>
                            ) : null}
                            <span className="sr-only">
                              {chipOpens === "answer"
                                ? machinePrivate
                                  ? ", answer Persi's question in the message box"
                                  : ", answer the coordinator's question in the message box"
                                : attention && chipOpens === "coordinator-review"
                                  ? `, ${(attention.action ?? "").toLowerCase()} here`
                                  : firstWorkerAsk
                                    ? `, open ${firstWorkerAskTitle}`
                                    : machinePrivate
                                      ? ", show Persi's latest message"
                                      : ", show the coordinator's latest message"}
                            </span>
                          </button>
                        </Tip>
                      ) : null}
                    </span>
                    {/* Move and copy send the folder; a project with no folder has none. */}
                    {machinePrivate || !hasProjectFolder(project) ? null : (
                      <ProjectMachineHandoff
                        key={`${project.environmentId}:${project.id}`}
                        project={project}
                        coordinatorId={mainCoordinatorId}
                        requestedTarget={handoffTarget}
                        openRequest={handoff.request}
                        onRequestHandled={handoff.handled}
                        // The machine menu above opens it: one control for Add, Move and Leave.
                        showTrigger={false}
                        onOpenChange={handoffOpenChange}
                      />
                    )}
                  </>
                }
                controls={
                  <CoordinatorComposerControls
                    project={project}
                    coordinatorRuntimeMode={coordinator?.runtimeMode ?? null}
                    fallback={
                      coordinatorFallback
                        ? {
                            ...coordinatorFallback,
                            switching: switchingBack,
                            // The line offers the way back only once the pick has room again
                            // (or nothing else has any); while its limit holds, the picker's
                            // header names it.
                            onSwitchBack:
                              canOperate &&
                              connected &&
                              (!coordinatorFallback.reason || coordinatorFallback.spent)
                                ? () => void switchCoordinatorBack()
                                : null,
                          }
                        : null
                    }
                  >
                    {controls}
                  </CoordinatorComposerControls>
                }
                modelFallback={coordinatorFallback !== null}
              />
            </div>
          </section>
          {paneOpen ? (
            <aside
              id="project-threads-pane"
              className="project-thread-pane sws-threads machine-pane"
              {...(selectedThread ? machineColorProps(selectedThreadMachine) : {})}
              aria-label={
                selectedThread
                  ? `${say("Thread")} ${selectedThread.title}`
                  : machinePrivate
                    ? "Topics"
                    : "Project threads"
              }
              data-project-pane="threads"
            >
              {selectedThread ? (
                <ProjectWorkerPane
                  project={project}
                  thread={selectedThread}
                  coordinatorId={coordinatorId}
                  openCoordinator={openCoordinator}
                  openThread={openThreadInPane}
                  send={routingSend}
                  suspendShortcuts={coordinatorDetailsOpen || machineHandoffOpen}
                  toolsSlot={threadToolsSlot}
                  peek={
                    subagentPeek !== null && subagentPeek.hostId === selectedThread.id
                      ? {
                          thread: peekedSubagent,
                          environmentId: selectedThread.environmentId,
                          threadId: subagentPeek.subagentId,
                          projectId: selectedThread.projectId,
                          entry:
                            subagents.find(
                              (entry) => entry.childThreadId === subagentPeek.subagentId,
                            ) ?? null,
                          shells,
                          coordinatorIds,
                          unreachable: unreachableHosts,
                          onPeekSubagent: (subagentId) =>
                            peekSubagent(selectedThread.id, subagentId),
                          onClose: closeSubagentPeek,
                        }
                      : null
                  }
                  header={{
                    personal: snapshot?.settings.kind === "personal",
                    thread: selectedThread,
                    subagents,
                    onPeekSubagent: (subagentId) => peekSubagent(selectedThread.id, subagentId),
                    providerEntry:
                      selectedThread.environmentId === project.environmentId
                        ? (providerEntries.get(selectedThread.modelSelection.instanceId) ?? null)
                        : null,
                    projectCwd: project.workspaceRoot,
                    canChange:
                      canOperate &&
                      connected &&
                      selectedThread.environmentId === project.environmentId,
                    resolveBlockedReason: resolveBlockedReason(selectedThread),
                    resolveNotice: resolution.notice(selectedThread),
                    renameBlockedReason: threadRenameBlockedReason({
                      canOperate: canOperateSelectedThread,
                      connection: selectedThreadEnvironment?.connection,
                      environmentId: selectedThread.environmentId,
                      // The member map falls back to the ID; the machine's own label is better.
                      machineLabel:
                        machineLabels.get(selectedThread.environmentId) ===
                        selectedThread.environmentId
                          ? selectedThreadEnvironment?.label
                          : (machineLabels.get(selectedThread.environmentId) ??
                            selectedThreadEnvironment?.label),
                    }),
                    expanded: paneExpanded,
                    onBack: leaveThread,
                    onToggleResolved: () => void resolveOpenThread(selectedThread),
                    onToggleExpanded: () => setPaneExpanded((value) => !value),
                    onClose: hideOverview,
                    onOpenPullRequest: (url) => void openLink(url).catch(() => undefined),
                    onShowProjectArtifacts: showArtifactsTab,
                    toolsSlotRef: setThreadToolsSlot,
                  }}
                />
              ) : paneTab === "board" ? (
                // The board reads the plan from the project's folder; with no folder it offers one.
                project.workspaceRoot === null ? (
                  <FolderlessPane
                    tab="board"
                    bar={paneBar}
                    title="No folder on this machine"
                    body="The board shows the plan kept in the project's folder or repository. Attach one to plan work and track it here."
                    onAttach={() => openSettingsAt("environment", "project-folder")}
                    disabled={!canOperate}
                  />
                ) : (
                  <BoardPane
                    environmentId={project.environmentId}
                    projectId={project.id}
                    workspaceRoot={project.workspaceRoot}
                    bar={paneBar}
                    specweave={snapshot?.specweave === true}
                    setup={
                      snapshot ? (
                        <BoardSpecweaveSetup
                          project={project}
                          snapshot={snapshot}
                          disabled={!canOperate || !connected}
                          onChanged={query.refresh}
                        />
                      ) : null
                    }
                    threads={workers}
                    reviewCandidates={projectShells}
                    coordinatorIds={coordinatorIds}
                    delegation={delegation}
                    attention={projectAttention}
                    machineLabels={machineLabels}
                    onOpenThread={(thread) => openThread(thread.id, thread.environmentId)}
                    filterRoute={boardIncrement}
                    openIncrement={boardIncrement.incrementId}
                    onOpenIncrement={boardIncrement.open}
                    onAsk={draftRequest}
                  />
                )
              ) : paneTab === "artifacts" ? (
                // A project with no folder lists what its app folder holds, as the shelf does.
                artifactRoot === null ? (
                  <FolderlessPane
                    tab="artifacts"
                    bar={paneBar}
                    title="No folder on this machine"
                    body="Artifacts live in a folder. Attach a folder or repository on this machine to keep and browse them here."
                    onAttach={() => openSettingsAt("environment", "project-folder")}
                    disabled={!canOperate}
                  />
                ) : (
                  <ArtifactsPane
                    environmentId={project.environmentId}
                    projectId={project.id}
                    workspaceRoot={artifactRoot}
                    artifacts={projectArtifacts}
                    bar={paneBar}
                    designProject={designProject}
                    onOpenThread={openThread}
                    designs={designs}
                  />
                )
              ) : paneTab === "library" ? (
                project.workspaceRoot === null ? (
                  <FolderlessPane
                    tab="library"
                    bar={paneBar}
                    title="No folder on this machine"
                    body="The library lists the files in the project's folder. Attach a folder or repository to browse them here."
                    onAttach={() => openSettingsAt("environment", "project-folder")}
                    disabled={!canOperate}
                  />
                ) : (
                  <LibraryPane
                    environmentId={project.environmentId}
                    projectId={project.id}
                    workspaceRoot={project.workspaceRoot}
                    canChange={canOperate && connected}
                    bar={paneBar}
                    artifactCount={artifactCount}
                    onShowArtifacts={() => {
                      setPaneTab("artifacts");
                      // The row that was focused goes with the Library; focus the tab's search.
                      requestAnimationFrame(() =>
                        document
                          .querySelector<HTMLInputElement>(
                            "#sws-pane-artifacts input[type='search']",
                          )
                          ?.focus(),
                      );
                    }}
                  />
                )
              ) : paneTab === "prs" ? (
                <PullRequestsPane
                  pullRequests={pullRequests}
                  onOpenThread={openThread}
                  bar={paneBar}
                  acrossMachines={prMachineCount > 1}
                />
              ) : paneTab === "scheduled" ? (
                <ScheduledPane
                  environmentId={project.environmentId}
                  projectId={project.id}
                  projectKey={projectKey}
                  canOperate={canOperate && connected}
                  admissionBlocked={Boolean(
                    snapshot?.settings.paused || snapshot?.settings.archived,
                  )}
                  personal={snapshot?.settings.kind === "personal"}
                  modelSelection={model ?? null}
                  machineLabel={machineName}
                  onOpenThread={openThread}
                  bar={paneBar}
                />
              ) : (
                <ThreadsPane
                  personal={snapshot?.settings.kind === "personal"}
                  environmentId={project.environmentId}
                  projectId={project.id}
                  // Remote workers' threads arrive with their list; a filter on them waits for it.
                  threadsLoaded={threadsLoaded && remoteWorkersLoaded}
                  threads={workers}
                  allShells={projectShells}
                  coordinatorIds={coordinatorIds}
                  attention={projectAttention}
                  unattended={unattended}
                  onOpenAction={(threadId, environmentId, reason) => {
                    if (threadId === mainCoordinatorId && environmentId === project.environmentId) {
                      // Asked only in its message, or stopped on a limit: there is no request to open.
                      if (reason === "message" || reason === "limit") openCoordinator();
                      else openCoordinatorPage();
                    } else
                      void navigate({
                        to: "/$environmentId/$threadId",
                        params: { environmentId, threadId },
                      });
                  }}
                  runningSubagents={runningSubagents}
                  delegation={delegation}
                  canChange={canOperate && connected}
                  findRef={findRef}
                  findOpen={findOpen}
                  onFindOpenChange={setFindOpen}
                  query={findQuery}
                  onQueryChange={setFindQuery}
                  onOpen={openThread}
                  onToggleResolved={(thread) => void resolve(thread)}
                  onThreadMenu={(thread, position) =>
                    openThreadRowMenu(scopeThreadRef(thread.environmentId, thread.id), position)
                  }
                  onUnpin={(thread) => void unpin(thread)}
                  canUnpinThread={(thread) =>
                    canUnpin(scopeThreadRef(thread.environmentId, thread.id))
                  }
                  canChangeThread={(thread) =>
                    thread.environmentId === project.environmentId && canOperate && connected
                  }
                  resolveBlockedReason={resolveBlockedReason}
                  resolveNotice={resolution.notice}
                  machineLabels={machineLabels}
                  starters={workers.length === 0 ? starterList : null}
                  bulk={
                    canOperate && connected
                      ? {
                          running: bulkTargets.running.length,
                          interrupted: bulkTargets.interrupted.length,
                          busy: bulk.busy,
                          onStopAll: () => void bulk.stopAll(bulkTargets.running),
                          onContinueAll: () => void bulk.continueAll(bulkTargets.interrupted),
                        }
                      : undefined
                  }
                  remoteWorkerCount={remoteWorkerCount}
                  remoteWorkers={unrepresentedRemoteWorkers}
                  waitingRemoteWorkers={remoteWorkers}
                  designsByThread={designs.byThreadId}
                  shelf={
                    artifactRoot === null ? null : (
                      <ProjectArtifactShelf
                        environmentId={project.environmentId}
                        workspaceRoot={artifactRoot}
                        artifacts={projectArtifacts.artifacts}
                        now={Date.now()}
                        onPin={projectArtifacts.setPinned}
                        onCreated={projectArtifacts.refresh}
                        onOpenThread={openThread}
                        designProject={designProject}
                        onViewAll={() => setPaneTab("artifacts")}
                        projectId={project.id}
                      />
                    )
                  }
                  renderNotice={({ machineFilter, hasMenuFilter }) => (
                    <>
                      {linkedAssistant ? (
                        <LinkedAssistantOfflineSeats scopes={executionScopes} />
                      ) : (
                        <ProjectThreadAvailability
                          scopes={executionScopes}
                          personal={snapshot?.settings.kind === "personal"}
                        />
                      )}
                      {remoteWorkerCount > 0 && !hasMenuFilter ? (
                        <RemoteWorkerCards
                          representedThreads={representedRemoteThreads}
                          environmentId={project.environmentId}
                          projectId={project.id}
                          machineFilter={machineFilter}
                        />
                      ) : null}
                      {archivedNotice ? (
                        <p className="project-notice" role="alert">
                          {say(tx(archivedNotice.phrase, archivedNotice.params))}{" "}
                          <Button variant="outline" size="xs" onClick={archived.refresh}>
                            Retry resolved history
                          </Button>
                        </p>
                      ) : null}
                    </>
                  )}
                  bar={paneBar}
                />
              )}
            </aside>
          ) : null}
        </ProjectWorkspaceColumns>
        {tab && snapshot && (
          <Suspense fallback={null}>
            <ProjectWorkspaceSettings
              project={project}
              coordinatorThreadModel={coordinator?.modelSelection ?? null}
              iconCheckouts={iconCheckouts}
              projectKey={projectKey}
              snapshot={snapshot}
              initialTab={tab}
              initialRow={settingsRow}
              focusName={focusName}
              onClose={closeSettings}
              onSaved={query.refresh}
              onOpenThread={openThread}
              canOperate={canOperate && connected}
              accessNotice={
                !connected
                  ? tx("{machine} is not connected. Changes can be made once it reconnects.", {
                      machine: machineName,
                    })
                  : operateAccess === "unknown"
                    ? "Checking this connection's access…"
                    : undefined
              }
              onDeleted={() => {
                closeSettings();
                void navigate({ to: "/" });
              }}
            />
          </Suspense>
        )}
      </div>
    </SidebarInset>
  );
}
