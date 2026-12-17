import { renderRich } from "../../i18n/rich";
import { useTx } from "../../i18n";
import { ArtifactCards } from "./ThreadArtifacts";
import { UsageWarningLabel } from "./UsageWarningLabel";
import { LimitHopsTimelineRow } from "./LimitHopsTimelineRow";
import { RoutedMessageNoteLine } from "../studio/ProjectRoutedReplies";
import type { RunHealth } from "@specweave-studio/shared/orchestrationV2PendingBackgroundWork";
import {
  usageWarningResolved,
  type UsageRecoveryRun,
  type UsageRecoveryItem,
} from "./usageWarningResolution";
import { formatDisplayDates } from "../../lib/displayDates";
import { FailureDetail } from "./FailureDetail";
import { ContextLimitRecovery, type ContextLimitRecoveryActions } from "./ContextLimitRecovery";
import { FailureRecovery, type FailureRecoveryActions } from "./FailureRecovery";
import { WorkspaceMissingRecovery } from "./WorkspaceMissingRecovery";
import {
  isContextLimitError,
  isWorkspaceMissingFailureCode,
  providerFailureDisplayMessage,
  timelineFailureIsHistory,
} from "@specweave-studio/shared/orchestrationV2ThreadError";
import { useProjectMessageRouting } from "../../studio/projectMessageRouting";
import { ComputerUseAppIcon } from "~/components/Icons";
import { useChatCanvas } from "./ChatCanvasContext";
import { shouldCollapseReport } from "./longReport";
import { useTimelineDetail } from "~/timelineDetail";
import { ReportArtifact, type ReportArtifactSource } from "./ReportArtifact";
import {
  CollapsibleReport,
  CollapsibleToggle,
  collapsibleFooterClassName,
  revealCollapsedTop,
} from "./CollapsibleReport";
import { WorkLogBlock, WorkLogButton, WorkLogDetails, WorkLogList, WorkLogRow } from "./WorkLog";
import {
  formatActivityDuration,
  isQuiet,
  liveActivityRunId,
  runLiveSignal,
  liveStepStartedAtMs,
  quietForMs,
  toolCallCountLabel,
} from "./liveActivity";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import type { TimelineDetail, WorktreeSetupSnapshot } from "@specweave-studio/contracts";
import { ReadOnlySourcePreview } from "../files/AttachmentFilePreview";
import { openFileInFront } from "~/lib/openInFront";
import {
  getQuestionAnswerPreview,
  getQuestionAnswerText,
  getQuestionTextPreview,
  hasQuestionAnswer,
} from "@specweave-studio/client-runtime/work-log/user-input";
import {
  questionAnswerLabels,
  type RecommendationQuestionLike,
} from "@specweave-studio/shared/questionRecommendation";
import {
  deriveTimelineMinimapItems,
  resolveTimelineMinimapPreview,
  type TimelineMinimapItem,
} from "./timelineMinimapItems";
import {
  COMPOSER_CONTEXT_KINDS,
  ORCHESTRATION_V2_WORKSPACE_PREPARATION_FAILURE_CODE,
  type AssistantCitation,
  type EnvironmentId,
  type MessageId,
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2ProviderSession,
  type OrchestrationV2Run,
  type OrchestrationV2Subagent,
  type OrchestrationV2TurnItem,
  type ProjectId,
  type RunAttemptId,
  type ScopedThreadRef,
  type ServerProvider,
  type ServerProviderSkill,
  type RunId,
  type ThreadId,
  type ToolActivityIcon,
} from "@specweave-studio/contracts";
import { parseScopedThreadKey, scopeThreadRef } from "@specweave-studio/client-runtime/environment";
import { useAtomValueWhileShown } from "../../state/shownPage";
import { environmentThreadDetails } from "../../state/threads";
import { UserMessageExecutionOrigin, UserMessageProvenance } from "./UserMessageProvenance";
import { RelayedMessage, type RelayedMessageSource } from "../studio/RelayedMessage";
import { resolveUserMessagePresentation } from "@specweave-studio/client-runtime/user-message";
import { useProviderEntries } from "../studio/shell/ModelBadge";
import {
  automaticCompactionNote,
  limitContinuationNote,
  restartContinuationNote,
} from "../../studio/runIdentity";
import { modelLabel } from "../../studio/shellModel";
import { canForkProjectedAssistantItem } from "@specweave-studio/client-runtime/state/thread-workflows";
import { notificationChildThreadId } from "@specweave-studio/client-runtime/state/thread-execution";
import { splitWakeLabel } from "@specweave-studio/client-runtime/state/wake-label";
import { replaceComposerContextReferences } from "@specweave-studio/shared/composerContextReferences";
import { routedThreadReplyDisplayText } from "@specweave-studio/shared/routedMessage";
import { useMachineNicknames } from "../../studio/machineNickname";
import {
  filesChangedOutsideEditItems,
  isAdvisorConsultItem,
  resolveWorkEntryToolPresentation,
  resolveViewedImageAsset,
  subagentDiffTarget,
  workEntryComputerUsePermission,
  workEntryReportsChromeDisconnected,
  workEntryReportsWorktreesOff,
  workEntryViewedImagePath,
} from "@specweave-studio/client-runtime/work-log/presentation";
import { resolveProviderInstanceDisplayName } from "@specweave-studio/client-runtime/state/provider-instance-display";
import { resolveWorkGroupScrollAnchor } from "@specweave-studio/client-runtime/work-log/scroll-anchor";
import {
  streamsToolOutputForDriver,
  turnItemHasDetail,
  turnItemNeedsDetailFetch,
} from "@specweave-studio/client-runtime/work-log/item-detail";
import { formatAttachmentSize } from "@specweave-studio/client-runtime/state/attachments";
import {
  subagentGroupSummary,
  summarizeSubagentStatuses,
} from "@specweave-studio/client-runtime/state/subagent-display";

const NOOP_USE_ARTIFACT_TEMPLATE = () => {};
const NOOP_OPEN_ATTACHMENT = (_attachment: ChatFileAttachment) => {};

import { resolveChatListAnchoredEndSpace } from "@specweave-studio/shared/chatList";
import { toolActivityFaviconUrl } from "@specweave-studio/shared/favicon";
import { formatDuration, thoughtLabel } from "@specweave-studio/shared/orchestrationTiming";
import { getProjectFaviconCacheKey } from "@specweave-studio/shared/projectFavicon";
import { claudeSkillInvocation } from "@specweave-studio/shared/toolActivity";
import { SkillUseVersionTag } from "./SkillUseVersionTag";
import { observeVisibleAnimation } from "../../lib/visibleAnimation";
import {
  createContext,
  memo,
  use,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import {
  LegendList,
  type LegendListRef,
  type MaintainScrollAtEndOptions,
} from "@legendapp/list/react";
import { FileDiff } from "@pierre/diffs/react";
import { DiffWorkerPoolProvider } from "../DiffWorkerPoolProvider";
import {
  type TimelineEntry,
  isAnsweredQuestionItem,
  providerErrorPresentation,
  createMessageAttachmentPreviewProjector,
  selectMessageImageResources,
  workEntrySignalsSevereFailure,
  workLogEntryIsToolLike,
} from "../../session-logic";
import type { CodexArtifactTemplate } from "@specweave-studio/client-runtime/codex-artifact-templates";
import {
  type ChatMessage,
  type ChatFileAttachment,
  type ChatImageAttachment,
  isFileAttachment,
  isImageAttachment,
  isVideoAttachment,
  type TurnDiffSummary,
} from "../../types";
import {
  getRenderablePatch,
  resolveDiffThemeName,
  resolveFileDiffPath,
} from "../../lib/diffRendering";
import { PREFERRED_HIGHLIGHTER } from "../../lib/syntaxHighlighting";
import ChatMarkdown, { ChatMarkdownAssetImage } from "../ChatMarkdown";
import { ThreadRoutineRun } from "./ThreadRoutineRun";
import { ReasoningPreviewMarkdown } from "./reasoningPreview";
import { PersiGlyph } from "../PersiGlyph";
import { ThreadContextChip } from "../ThreadContextChip";
import {
  BotIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  CircleAlertIcon,
  Clock3Icon,
  CopyIcon,
  DownloadIcon,
  EyeIcon,
  GitForkIcon,
  GlobeIcon,
  type LucideIcon,
  MessageCircleIcon,
  MousePointerClickIcon,
  PaintbrushIcon,
  MinusIcon,
  Redo2Icon,
  Minimize2Icon,
  SearchIcon,
  SmartphoneIcon,
  SquarePenIcon,
  TerminalIcon,
  Undo2Icon,
  HammerIcon,
  WrenchIcon,
  XIcon,
  RotateCwIcon,
  ZapIcon,
  RotateCcwIcon,
  MoreHorizontalIcon,
  SquareIcon,
} from "lucide-react";
import { ChevronDown, ChevronRight } from "lucide";
import {
  type ComposerContextId,
  type ComposerContextRecord,
  type KnownComposerContextRecord,
  runInterruptResultDetail,
} from "@specweave-studio/contracts";
import { Button, InlineButton } from "../ui/button";
import { MorphIcon } from "~/components/MorphIcon";
import { useAssetUrlRefresh, useAssetUrls, useAssetUrlState } from "../../assets/assetUrls";
import { MediaVideoPlayer } from "../media/MediaVideoPlayer";
import { getVirtualizedScrollFadeClassName } from "../ui/scroll-area";
import { textMatchesQuery } from "../find/conversationFind.logic";
import { useConversationFindQuery } from "../find/conversationFindStore";
import {
  buildAttachmentVideoAsset,
  buildAttachmentVideoPreview,
  buildExpandedImagePreview,
  ExpandedImagePreview,
} from "./ExpandedImagePreview";
import {
  SNAP_SHOT_ATTACHMENT_FRAME_CLASS,
  SnapShotAttachmentDetails,
} from "./SnapShotAttachmentDetails";
import { ProposedPlanCard } from "./ProposedPlanCard";
import { HtmlRenderFrame } from "./HtmlRenderFrame";
import { ChangedFilesCard, type OpenTurnDiffHandler } from "./ChangedFilesTree";
import { DiffStatLabel } from "./DiffStatLabel";
import { MiddleTruncate } from "../ui/middle-truncate";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { useLatestRef } from "../../hooks/useLatestRef";
import { useFileContextMenuHandler } from "../../fileContextMenu";
import type { ThreadLinkTarget } from "@specweave-studio/client-runtime/state/threads";
import { useProject, useThreadLinkTargets, useThreadShell } from "../../state/entities";
import { linkPlainThreadMentions, projectMentionThreads } from "../../studio/plainThreadMentions";
import {
  CHAT_TIMELINE_ANCHOR_OFFSET,
  readTimelinePosition,
  rememberTimelinePosition,
  timelineContentOverflowsViewport,
} from "./timelineScrollAnchoring";
import { MessageCopyButton } from "./MessageCopyButton";
import { PierreEntryIcon } from "./PierreEntryIcon";
import { inferEntryKindFromPath } from "../../pierre-icons";
import { AssistantSelectionToolbar } from "./AssistantSelectionToolbar";
import type { AssistantCitationSourceAnchor } from "~/lib/assistantTextSelection";
import {
  AssistantCitationSource,
  type AssistantCitationRequest,
  type AssistantCitationTarget,
} from "./AssistantCitationSource";
import { useAssistantCitationTarget, type CitationHistoryPage } from "./useAssistantCitationTarget";
import {
  computeStableMessagesTimelineRows,
  deriveMessagesTimelineRowsWithState,
  withHistoryGapRow,
  type MessagesTimelineRowsProjection,
  liveWorkEntryLabel,
  resolveAssistantMessageCopyState,
  resolveTimelineIsAtEnd,
  timelineMovedDown,
  resolveTimelineMinimapHasPersistentGutter,
  resolveTimelineMinimapCurrentIndex,
  resolveTimelineMinimapHeightStyle,
  resolveTimelineMinimapHitStripWidth,
  resolveTimelineMinimapIndexFromPointer,
  resolveTimelineMinimapInteractiveWidth,
  resolveTimelineMinimapNavigationInteractive,
  resolveTimelineMinimapTopPercent,
  resolveWorkGroupScrollIndex,
  shouldFollowWorkGroupAppend,
  shouldPreserveAssistantLineBreaks,
  timelineEntryFailureKind,
  toolFailureCountLabels,
  toolGroupAction,
  turnDiffUnavailableReason,
  workEntryDisplayLabel,
  workEntryOutcomeChip,
  workEntryPathLabel,
  workEntryReadOutput,
  workEntryIsActiveTurnActivity,
  workEntryIsVisibleInGroup,
  worktreeSetupAgentStarted,
  workingStepLabel,
  type WorkingPlanProgress,
  type StableMessagesTimelineRowsState,
  type MessagesTimelineRow,
  TIMELINE_MINIMAP_MIN_ITEMS,
  type TimelineLatestRun,
  type ToolFailureCounts,
  type TurnSubagentReference,
  type WorkGroupScrollAnchor,
} from "./MessagesTimeline.logic";
import { TerminalContextInlineChip } from "./TerminalContextInlineChip";
import {
  toolActivitySummary,
  toolExecutionInput,
  toolPresentationBlocks,
  ToolPresentationBlocks,
} from "./toolOutputPresentation";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Spinner } from "../ui/spinner";
import { Tooltip, TooltipPopup, TooltipTrigger, TooltipScrollDismissArea } from "../ui/tooltip";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { WorktreeSetupCard } from "./WorktreeSetupCard";
import { ThreadRepositoryEventRows, useThreadRepositoryEvents } from "./ThreadRepositories";
import {
  ContextChipPopover as UserMessageContextPopover,
  ContextChipShell,
  FileChip,
  ImageChipButton,
  PULL_REQUEST_CHIP_KINDS,
  PullRequestChip,
  UnresolvedChip,
} from "../contextChipParts";
import {
  asKnownContextRecord,
  isPullRequestSummaryContext,
  pullRequestContextDisplayState,
  pullRequestContextKindLabel,
  resolveUserMessageContext,
  reviewCommentContextLabel,
  selectedMessageContextFragment,
} from "~/lib/composerContextRecords";
import {
  collectComposerContextReferences,
  formatComposerContextReference,
} from "@specweave-studio/shared/composerContextReferences";
import {
  COMPOSER_CONTEXT_CLIPBOARD_MIME,
  encodeComposerContextClipboardHtml,
  encodeComposerContextFragment,
} from "@specweave-studio/shared/composerContextClipboard";
import { chatMarkdownClipboardPayload } from "../../markdown-clipboard";
import { ContextChip, ContextChipLabel, type ContextChipKind } from "../ContextChip";
import { createContextPresentationRegistry } from "../contextPresentationRegistry";
import { useOpenPrLink } from "~/lib/openPullRequestLink";
import { AdvisorConsultRow } from "./AdvisorConsultRow";
import { ChromeConnectCard } from "./ChromeConnectCard";
import { UseWorktreesCard } from "./UseWorktreesCard";
import { SpecweaveSetupCard } from "./SpecweaveSetupCard";
import { lastUserMessageAt, specweaveSnapshotToolKey } from "../studio/specweaveSetup.logic";
import { RunOnDeviceCardProvider, RunOnDeviceCardSlot } from "./RunOnDeviceCard";
import { ComputerUsePermissionCard } from "../computerUse/ComputerUsePermissions";
import { useClientSettings } from "~/hooks/useSettings";
import type { ChatMarkdownContextReference } from "../ChatMarkdown";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { cn } from "~/lib/utils";
import { useUiStateStore } from "~/uiStateStore";
import { resolveThreadLastVisitedAt } from "../Sidebar.logic";
import { NewMessagesDivider, useUnreadSince } from "./NewMessagesDivider";
import { firstUnreadRowId } from "./newMessagesDivider.logic";
import { type TimestampFormat } from "@specweave-studio/contracts/settings";
import {
  formatChatTimestampTooltip,
  formatDayAwareTimestamp,
  formatUpcomingTimestamp,
} from "../../timestampFormat";
import { FetchedToolOutput, V2ItemInspector } from "./V2ItemInspector";
import { useV2ItemSupport } from "../../state/v2ItemSupport";
import { Collapsible, CollapsibleTrigger, CollapsiblePanel } from "../ui/collapsible";
import {
  isV2LifecycleItem,
  SubagentAvatar,
  SubagentElapsed,
  SubagentNotificationLink,
  SameProviderSwitchRow,
  V2LifecycleRow,
  type HandoffTimelineRun,
} from "./V2LifecycleRow";
import {
  sameProviderModelChanges,
  type SameProviderModelChange,
} from "@specweave-studio/client-runtime/handoff";
import { ThinkingMark } from "./ThinkingMark";
import { SecretRequestCard } from "./SecretRequestCard";
import { AccessRequestCard, accessAgentLabel } from "./AccessRequestCard";
import { ThreadDecisionCard } from "./ThreadDecisionCard";
import { CardAnswerLineText } from "./CardAnswerNote";
import { resolvedCardAnswer } from "./cardAnswerLine";
import { linkifyQuestionPaths } from "./questionCard.logic";

import { SkillChipIcon, SkillInlineText } from "./SkillInlineText";
import * as DateTime from "effect/DateTime";
import { formatWorkspaceRelativePath } from "../../filePathDisplay";
import { threadFileFolders } from "../../markdown-links";
import {
  buildReviewCommentRenderablePatch,
  formatReviewCommentFence,
  type ReviewCommentContext,
} from "../../reviewCommentContext";

// ---------------------------------------------------------------------------
// Context — shared state consumed by every row component via Context.
// Propagates through LegendList's memo boundaries for shared callbacks and
// non-row-scoped state. `nowIso` is intentionally excluded — self-ticking
// components (LiveElapsed) handle it.
// ---------------------------------------------------------------------------

/**
 * Folders outside the workspace the thread's finished messages name files in.
 * Finished messages only, so a streaming reply does not rescan the thread. It
 * reads a ref while rendering, which the React Compiler rejects, so it lives
 * outside MessagesTimeline and the list owner still compiles.
 */
function useThreadFileFolders(
  rows: ReadonlyArray<TimelineRow>,
  markdownCwd: string | undefined,
): ReadonlyArray<string> {
  const settledMessageTexts = useMemo(
    () =>
      rows.flatMap((row) =>
        row.kind === "message" && !row.message.streaming ? [row.message.text] : [],
      ),
    [rows],
  );
  const settledMessageKey = settledMessageTexts.map((text) => text.length).join(",");
  const settledMessageTextsRef = useRef(settledMessageTexts);
  settledMessageTextsRef.current = settledMessageTexts;
  return useStableArray(
    useMemo(
      () => threadFileFolders(settledMessageTextsRef.current, markdownCwd),
      // oxlint-disable-next-line react-hooks/exhaustive-deps -- keyed on the settled texts' lengths
      [markdownCwd, settledMessageKey],
    ),
  );
}

/** The same array while its items are the same, so memoized rows keep their props. */
function useStableArray(next: ReadonlyArray<string>): ReadonlyArray<string> {
  const ref = useRef(next);
  if (
    ref.current.length !== next.length ||
    ref.current.some((item, index) => item !== next[index])
  ) {
    ref.current = next;
  }
  return ref.current;
}

interface TimelineRowSharedState {
  citationRequest: AssistantCitationTarget | null;
  /** Folders outside the workspace the thread's finished messages name files in. */
  fileFolders: ReadonlyArray<string>;
  listRef: React.RefObject<LegendListRef | null>;
  timestampFormat: TimestampFormat;
  routeThreadKey: string;
  threadRef: ScopedThreadRef | null;
  markdownCwd: string | undefined;
  resolvedTheme: "light" | "dark";
  workspaceRoot: string | undefined;
  skills: ReadonlyArray<Pick<ServerProviderSkill, "name" | "displayName">>;
  /** Provider snapshots for resolving handoff endpoints to icons + model names. */
  providerStatuses: ReadonlyArray<ServerProvider>;
  /** Projection runs, for recovering handoff models on legacy items. */
  runs: ReadonlyArray<HandoffRowRun>;
  /** Same-provider model changes, each shown before the message that started it. */
  modelChanges: ReadonlyArray<SameProviderModelChange>;
  activeThreadEnvironmentId: EnvironmentId;
  onRevertToTurnCount: (targetTurnCount: number, messageId: MessageId) => void;
  onUseArtifactTemplate: (template: CodexArtifactTemplate) => void;
  onImageExpand: (preview: ExpandedImagePreview) => void;
  displayThreadKey?: string;
  onOpenTurnDiff: OpenTurnDiffHandler;
  /** Runs still live, whose rows disable Open diff until the turn ends (AC-05). */
  liveRuns: ReadonlyArray<{ readonly id: RunId; readonly status: string }>;
  /** Where a provider-native subagent thread's edits open their diff (AC-19); null otherwise. */
  subagentDiffTarget: SubagentDiffTarget | null;
  subagentDiffUnavailableReason: string | null;
  loadedSubagentEditItems: ReadonlyMap<ThreadId, ReadonlyArray<OrchestrationV2TurnItem>>;
  providerSessions: ReadonlyArray<TimelineProviderSession>;
  /** The thread's own provider, for runless items of a provider-native subagent thread. */
  threadProviderInstanceId: OrchestrationV2Run["providerInstanceId"] | null;
  onOpenThread: (threadId: OrchestrationV2TurnItem["threadId"]) => void;
  onForkFromRun: (input: {
    readonly sourceThreadId: ThreadId;
    readonly runId: RunId;
  }) => Promise<void>;
  onRollbackCheckpoint: (input: {
    readonly checkpointId: string;
    readonly scopeId: string;
  }) => void;
  onToggleTurnFold: (runId: RunId) => void;
  /** Loads the next older history page; a no-op when nothing is left. */
  onLoadEarlierHistory: () => void;
  /** Folds an open turn from its end, keeping the row below it in place. */
  onCollapseTurnFoldFromEnd: (runId: RunId, anchorRowId: string | null) => void;
  onToggleAttemptFold: (attemptId: RunAttemptId) => void;
  onFileOpen: (attachment: ChatFileAttachment) => void;
  onFileDownload: (attachment: ChatFileAttachment) => void;
  openPullRequest: (event: MouseEvent<HTMLElement>, url: string) => void;
  onToggleWorkGroup: (groupId: string, anchorKey: string) => void;
  onToggleWorkEntry: (anchorKey: string, collapsed: boolean) => void;
  onCancelWorktreeSetup: (() => void) | null;
  retryableWorkspacePreparationRunIds: ReadonlySet<RunId>;
  onRetryWorkspacePreparation: ((runId: RunId) => void) | null;
  contextLimitRecovery: ContextLimitRecoveryActions | undefined;
  failureRecovery: FailureRecoveryActions | undefined;
  onWorktreeSetupWorkLocally: (() => void) | null;
  onOpenWorktreeSetupTerminal: ((terminalId: string) => void) | null;
  workGroupViewState: WorkGroupViewState;
  collapseLongReports: boolean;
  /** The project a delegated thread's reports are saved in, and the title they fall back to. */
  reportProjectId: ProjectId | null;
  reportFallbackTitle: string;
  timelineDetail: TimelineDetail;
  /** The other threads of this thread's project, which a plain mention of their title links to. */
  mentionThreads: ReadonlyArray<ThreadLinkTarget>;
  /** The row the "New" divider sits above: the first message the person has not read. */
  newMessagesRowId: string | null;
}

interface TimelineRowActivityState {
  isWorking: boolean;
  isCompacting: boolean;
  isRevertingCheckpoint: boolean;
  activeTurnInProgress: boolean;
  isPreparingWorktree: boolean;
  latestRunId: RunId | null;
  /** Whether the latest run failed; its failure then stays current at any age. */
  latestRunFailed: boolean;
  /** A resolved thread shows its failed turns as quiet history. */
  threadSettled: boolean;
  recoveryRuns: ReadonlyArray<UsageRecoveryRun>;
  recoveryItems: ReadonlyArray<UsageRecoveryItem>;
  /**
   * A worktree setup whose script is still running after the agent took
   * over. The working header shows it as a chip with a popover; the stage
   * list itself has already left the timeline.
   */
  backgroundWorktreeSetup: WorktreeSetupSnapshot | null;
  runHealth: RunHealth | null;
  onStopStalledRun: (() => void) | undefined;
  onContinueStalledRun: (() => void) | undefined;
  workingPlan: WorkingPlanProgress | null;
  activeHost: TimelineActiveHost | null;
}

/** The machine running the thread, as the working header names it. */
export interface TimelineActiveHost {
  label: string;
  connected: boolean;
}

const TimelineRowCtx = createContext<TimelineRowSharedState>(null!);
const TimelineRowActivityCtx = createContext<TimelineRowActivityState>(null!);
/**
 * What the running turn's own items say about liveness, to the second, and
 * whether its host is reachable. Only the live rows read it, and its value
 * changes only when one of these does.
 */
interface LiveSignal {
  /** The newest provider event; null while the run's items are not loaded. */
  lastActivityMs: number | null;
  /** When the current step began: the latest item start or finish. */
  phaseStartedMs: number | null;
  hostOffline: boolean;
}
const NO_LIVE_SIGNAL: LiveSignal = {
  lastActivityMs: null,
  phaseStartedMs: null,
  hostOffline: false,
};
const LiveSignalCtx = createContext<LiveSignal>(NO_LIVE_SIGNAL);

function TimelineActivityProviders(props: {
  activity: TimelineRowActivityState;
  liveSignal: LiveSignal;
  children: ReactNode;
}) {
  return (
    <TimelineRowActivityCtx value={props.activity}>
      <LiveSignalCtx value={props.liveSignal}>{props.children}</LiveSignalCtx>
    </TimelineRowActivityCtx>
  );
}

interface WorkGroupViewState {
  scrollPositions: Map<string, WorkGroupScrollAnchor>;
  expandedEntries: Set<string>;
}

const WorkGroupViewCtx = createContext<{
  state: WorkGroupViewState;
  onToggleEntry: (collapsed: boolean) => void;
} | null>(null);
const TIMELINE_LIST_HEADER = <div className="h-3 sm:h-4" />;
const TIMELINE_LIST_FADE_HEADER = (
  <div className="h-[var(--workspace-titlebar-scroll-fade-height)]" />
);
function TimelineListFooter({
  composerInset,
  card,
}: {
  readonly composerInset: number;
  /** The project's "Set up SpecWeave" card, under the conversation (1396). */
  readonly card?: ReactNode;
}) {
  return (
    <>
      {card ? <div className="mx-auto w-full max-w-3xl px-1 pt-2">{card}</div> : null}
      <div aria-hidden>
        <div style={{ height: composerInset }} />
        <div className="h-3 sm:h-4" />
      </div>
    </>
  );
}
const EMPTY_TIMELINE_SKILLS: ReadonlyArray<Pick<ServerProviderSkill, "name" | "displayName">> = [];
const TIMELINE_MAINTAIN_SCROLL_AT_END = {
  animated: false,
  on: {
    dataChange: true,
    // Composer inset changes must not move already-visible messages. New
    // rows and row growth still keep live-follow pinned through the other
    // triggers below.
    footerLayout: false,
    itemLayout: true,
    layout: true,
  },
} as const satisfies MaintainScrollAtEndOptions;
const EMPTY_TIMELINE_RUNS: ReadonlyArray<HandoffTimelineRun> = [];
const EMPTY_RUN_IDS: ReadonlySet<RunId> = new Set();
// Streamed text lands a paragraph at a time. A smooth scroll to the end
// turns each landing into a short glide instead of a jump. Thread switches
// and layout settles keep the instant variant so nothing visibly travels.
const TIMELINE_MAINTAIN_SCROLL_AT_END_SMOOTH = {
  ...TIMELINE_MAINTAIN_SCROLL_AT_END,
  animated: true,
} as const satisfies MaintainScrollAtEndOptions;

// ---------------------------------------------------------------------------
// Props (public API)
// ---------------------------------------------------------------------------

/** A run as the timeline reads it; its status, when given, disables Open diff while it is live. */
export type TimelineRun = HandoffTimelineRun &
  Partial<Pick<OrchestrationV2Run, "status" | "startedAt" | "userMessageId" | "startMessageId">>;

/** A run as the handoff rows read it: the message that started it names a limit move (1579). */
type HandoffRowRun = HandoffTimelineRun &
  Partial<Pick<OrchestrationV2Run, "userMessageId" | "startMessageId">>;

export type TimelineProviderSession = Pick<
  OrchestrationV2ProviderSession,
  "providerInstanceId" | "driver" | "capabilities"
>;

/** A provider-native subagent thread's parent; `subagents` is null until the parent loads. */
export interface TimelineSubagentParent {
  readonly threadId: ThreadId;
  readonly subagents: ReadonlyArray<OrchestrationV2Subagent> | null;
  readonly runs: ReadonlyArray<{ readonly id: RunId; readonly status: string }>;
}

type SubagentDiffTarget = NonNullable<ReturnType<typeof subagentDiffTarget>>;

const EMPTY_SUBAGENT_EDIT_ITEMS: ReadonlyMap<
  ThreadId,
  ReadonlyArray<OrchestrationV2TurnItem>
> = new Map();
const EMPTY_PROVIDER_SESSIONS: ReadonlyArray<TimelineProviderSession> = [];

export interface MessagesTimelineHistoryControls {
  readonly hasMoreHistory: boolean;
  readonly loading: boolean;
  readonly error: string | null;
  readonly onLoadEarlier: () => void | Promise<unknown>;
  readonly historyCursor?: string | null;
  /**
   * Set when the thread opened inside one long turn: the prompt row with this
   * key leads the list and the earlier steps load below it.
   */
  readonly windowTurnStartKey?: string | null;
}

interface MessagesTimelineProps {
  citationRequest?: AssistantCitationRequest | null;
  threadDetailLoading?: boolean;
  onScrollNodeChange?: (node: HTMLElement | null) => void;
  onCiteAssistantText?: (
    citation: AssistantCitation,
    sourceAnchor: AssistantCitationSourceAnchor,
  ) => boolean;
  isWorking: boolean;
  /** The live work belongs to a runless root turn (a provider-native subagent). */
  runlessWorkActive?: boolean;
  activeTurnInProgress: boolean;
  activeTurnStartedAt?: string | null;
  /** What the running turn waits on, or that it has stalled. */
  runHealth?: RunHealth | null;
  /** The plan card's progress; the working row names the step in progress. */
  workingPlan?: WorkingPlanProgress | null;
  activeHost?: TimelineActiveHost | null;
  onStopStalledRun?: () => void;
  onContinueStalledRun?: () => void;
  worktreeSetup?: WorktreeSetupSnapshot | null;
  onCancelWorktreeSetup?: () => void;
  /** Runs whose failed workspace preparation can be retried, keyed by run id. */
  retryableWorkspacePreparationRunIds?: ReadonlySet<RunId>;
  onRetryWorkspacePreparation?: (runId: RunId) => void;
  contextLimitRecovery?: ContextLimitRecoveryActions | undefined;
  /** Continue and Switch model for the latest failed turn. */
  failureRecovery?: FailureRecoveryActions | undefined;
  /** Whether the thread is resolved; its failed turns then read as history. */
  threadSettled?: boolean;
  onWorktreeSetupWorkLocally?: () => void;
  onOpenWorktreeSetupTerminal?: (terminalId: string) => void;
  isPreparingWorktree?: boolean;
  isCompacting?: boolean;

  listRef: React.RefObject<LegendListRef | null>;
  timelineEntries: ReadonlyArray<TimelineEntry>;
  latestRun: TimelineLatestRun | null;
  recoveryRuns?: ReadonlyArray<UsageRecoveryRun>;
  recoveryItems?: ReadonlyArray<UsageRecoveryItem>;
  runningRunId?: RunId | null;
  turnDiffSummaries: ReadonlyArray<TurnDiffSummary>;
  routeThreadKey: string;
  displayThreadKey?: string;
  onOpenTurnDiff: OpenTurnDiffHandler;
  /** For a provider-native subagent's thread: its parent, with the parent's subagents and runs. */
  subagentParent?: TimelineSubagentParent | null;
  /** Edit items of this thread's subagents whose threads are loaded, by child thread. */
  loadedSubagentEditItems?: ReadonlyMap<ThreadId, ReadonlyArray<OrchestrationV2TurnItem>>;
  /** The thread's provider sessions, for whether a provider streams tool output (AC-13). */
  providerSessions?: ReadonlyArray<TimelineProviderSession>;
  onOpenThread: (threadId: OrchestrationV2TurnItem["threadId"]) => void;
  /** Delegated threads show long assistant reports as report cards. */
  collapseLongReports?: boolean;
  /** Project of the thread, so report cards can save beside its SpecWeave increment. */
  reportProjectId?: ProjectId | null;
  /** Card title for a report with no heading of its own, usually the thread title. */
  reportFallbackTitle?: string;
  onForkFromRun: (input: {
    readonly sourceThreadId: ThreadId;
    readonly runId: RunId;
  }) => Promise<void>;
  onRollbackCheckpoint: (input: {
    readonly checkpointId: string;
    readonly scopeId: string;
  }) => void;
  supportsConversationRollback: boolean;
  onRevertToTurnCount: (targetTurnCount: number, messageId: MessageId) => void;
  onUseArtifactTemplate?: (template: CodexArtifactTemplate) => void;
  isRevertingCheckpoint: boolean;
  onImageExpand: (preview: ExpandedImagePreview) => void;
  onFileOpen?: (attachment: ChatFileAttachment) => void;
  onFileDownload?: (attachment: ChatFileAttachment) => void;
  activeThreadEnvironmentId: EnvironmentId;
  markdownCwd: string | undefined;
  resolvedTheme: "light" | "dark";
  timestampFormat: TimestampFormat;
  workspaceRoot: string | undefined;
  skills?: ReadonlyArray<Pick<ServerProviderSkill, "name" | "displayName">>;
  providerStatuses: ReadonlyArray<ServerProvider>;
  runs: ReadonlyArray<TimelineRun>;
  anchorMessageId: MessageId | null;
  onAnchorReady: (messageId: MessageId, anchorIndex: number) => void;
  onAnchorSizeChanged: (messageId: MessageId, size: number) => void;
  contentInsetEndAdjustment: number;
  /**
   * `reachedByScrolling` is true only when the list itself moved down to the
   * end. A window growing or rows shrinking also leaves it at the end, but by
   * moving the offset up (a clamp); that is not the reader arriving there.
   */
  onIsAtEndChange: (isAtEnd: boolean, reachedByScrolling: boolean) => void;
  /**
   * Whether the timeline should keep pinning to the live edge as content
   * grows. Off while the user is reading history; LegendList's own
   * maintainScrollAtEnd would otherwise re-pin regardless of ChatView's
   * scroll-mode refs whenever the user drifts near the bottom.
   */
  liveFollowEnabled: boolean;
  /**
   * Whether the real rows extend past the viewport above the composer.
   * Reported after scrolls, row size changes, and viewport resizes.
   */
  onContentOverflowChange?: (overflows: boolean) => void;
  onToolOutputCollapsedAtEnd?: () => void;
  onManualNavigation: () => void;
  cancelPositionRestoreRef?: React.RefObject<(() => void) | null>;
  hideEmptyPlaceholder?: boolean;
  topFadeEnabled?: boolean;
  /**
   * Height of the banners ChatView overlays on the top of the timeline. The
   * list reserves it above the first row so a banner never covers a message.
   */
  contentInsetStart?: number;
  historyControls?: MessagesTimelineHistoryControls;
  /** Non-null when older turns exist beyond the loaded window. */
  loadEarlier?: CitationHistoryPage | null;
}

// ---------------------------------------------------------------------------
// MessagesTimeline — list owner
// ---------------------------------------------------------------------------

export const MessagesTimeline = memo(function MessagesTimeline({
  citationRequest = null,
  threadDetailLoading = false,
  onScrollNodeChange,
  onCiteAssistantText,
  isWorking,
  runlessWorkActive = false,
  activeTurnInProgress,
  activeTurnStartedAt = null,
  runHealth = null,
  workingPlan = null,
  activeHost = null,
  onStopStalledRun,
  onContinueStalledRun,
  worktreeSetup = null,
  onCancelWorktreeSetup,
  retryableWorkspacePreparationRunIds = EMPTY_RUN_IDS,
  onRetryWorkspacePreparation,
  contextLimitRecovery,
  failureRecovery,
  threadSettled = false,
  onWorktreeSetupWorkLocally,
  onOpenWorktreeSetupTerminal,
  isPreparingWorktree = false,
  isCompacting = false,
  listRef,
  timelineEntries,
  latestRun,
  recoveryRuns = [],
  recoveryItems = [],
  runningRunId = null,
  turnDiffSummaries,
  routeThreadKey,
  displayThreadKey,
  onOpenTurnDiff,
  onOpenThread,
  collapseLongReports = false,
  reportProjectId = null,
  reportFallbackTitle = "Report",
  onForkFromRun,
  onRollbackCheckpoint,
  supportsConversationRollback,
  onRevertToTurnCount,
  onUseArtifactTemplate = NOOP_USE_ARTIFACT_TEMPLATE,
  isRevertingCheckpoint,
  onImageExpand,
  onFileOpen = NOOP_OPEN_ATTACHMENT,
  onFileDownload = NOOP_OPEN_ATTACHMENT,
  activeThreadEnvironmentId,
  markdownCwd,
  resolvedTheme,
  timestampFormat,
  workspaceRoot,
  skills = EMPTY_TIMELINE_SKILLS,
  providerStatuses,
  runs: runsProp,
  subagentParent = null,
  loadedSubagentEditItems = EMPTY_SUBAGENT_EDIT_ITEMS,
  providerSessions = EMPTY_PROVIDER_SESSIONS,
  anchorMessageId,
  onAnchorReady,
  onAnchorSizeChanged,
  contentInsetEndAdjustment,
  onIsAtEndChange,
  onContentOverflowChange,
  liveFollowEnabled,
  onToolOutputCollapsedAtEnd,
  onManualNavigation,
  cancelPositionRestoreRef,
  hideEmptyPlaceholder = false,
  topFadeEnabled = false,
  contentInsetStart = 0,
  historyControls,
  loadEarlier = null,
}: MessagesTimelineProps) {
  const tx = useTx();
  const listIdentityKey = displayThreadKey ?? routeThreadKey;
  const rememberedPosition = useMemo(
    () => readTimelinePosition(listIdentityKey),
    [listIdentityKey],
  );
  const timelineDetail = useTimelineDetail(listIdentityKey);
  // Toggled ids mean the opposite in verbose, so they only carry over within
  // the level they were made under.
  const rememberedDisclosures =
    (rememberedPosition?.disclosures?.detail ?? "normal") === timelineDetail
      ? rememberedPosition?.disclosures
      : undefined;
  const [expandedRunIds, setExpandedRunIds] = useState<ReadonlySet<RunId>>(
    () => rememberedDisclosures?.runs ?? new Set(),
  );
  const [expandedWorkGroupIds, setExpandedWorkGroupIds] = useState<ReadonlySet<string>>(
    () => rememberedDisclosures?.workGroups ?? new Set(),
  );
  const [expandedAttemptIds, setExpandedAttemptIds] = useState<ReadonlySet<RunAttemptId>>(
    () => rememberedDisclosures?.attempts ?? new Set(),
  );
  const [disclosureLevel, setDisclosureLevel] = useState(() => ({
    detail: timelineDetail,
    reset: false,
  }));
  const [positionedThreadKey, setPositionedThreadKey] = useState<string | null>(() =>
    rememberedPosition?.atEnd === false ? null : listIdentityKey,
  );
  const restoringThreadPosition = positionedThreadKey !== listIdentityKey;
  const prefersReducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const previousLatestRunRef = useRef(latestRun);
  const listIdentityChanged = useListIdentityChanged(
    listIdentityKey,
    previousLatestRunRef,
    latestRun,
  );
  // The list stays mounted across thread switches. Its first end pins on the
  // new thread must snap, not glide, even if that thread is mid-turn.
  const [settlingListIdentity, setSettlingListIdentity] = useState<string | null>(null);
  let paintedExpandedRunIds = expandedRunIds;
  let paintedExpandedWorkGroupIds = expandedWorkGroupIds;
  let paintedExpandedAttemptIds = expandedAttemptIds;
  if (listIdentityChanged) {
    setPositionedThreadKey(null);
    setSettlingListIdentity(listIdentityKey);
    paintedExpandedRunIds = rememberedDisclosures?.runs ?? new Set();
    paintedExpandedWorkGroupIds = rememberedDisclosures?.workGroups ?? new Set();
    paintedExpandedAttemptIds = rememberedDisclosures?.attempts ?? new Set();
    setExpandedRunIds(paintedExpandedRunIds);
    setExpandedWorkGroupIds(paintedExpandedWorkGroupIds);
    setExpandedAttemptIds(paintedExpandedAttemptIds);
    setDisclosureLevel({ detail: timelineDetail, reset: false });
  } else if (disclosureLevel.detail !== timelineDetail) {
    // A new level starts from its own defaults instead of inverting old toggles.
    paintedExpandedRunIds = new Set();
    paintedExpandedWorkGroupIds = new Set();
    paintedExpandedAttemptIds = new Set();
    setExpandedRunIds(paintedExpandedRunIds);
    setExpandedWorkGroupIds(paintedExpandedWorkGroupIds);
    setExpandedAttemptIds(paintedExpandedAttemptIds);
    setDisclosureLevel({ detail: timelineDetail, reset: true });
  }
  const citationThreadRef = useMemo(() => parseScopedThreadKey(routeThreadKey), [routeThreadKey]);
  const timelineShell = useThreadShell(citationThreadRef);
  const environmentLinkTargets = useThreadLinkTargets(timelineShell?.environmentId ?? null);
  const timelineProjectId = timelineShell?.projectId ?? null;
  const timelineThreadId = timelineShell?.id ?? null;
  const mentionThreads = useMemo(
    () => projectMentionThreads(environmentLinkTargets, timelineProjectId, timelineThreadId),
    [environmentLinkTargets, timelineProjectId, timelineThreadId],
  );
  const openPullRequest = useOpenPrLink(citationThreadRef ?? undefined);
  const expandCitedRun = useCallback(
    (runId: RunId, toolActivityGroupId: string | null) => {
      if (toolActivityGroupId !== null) {
        // Verbose never folds tool activity, so this always opens.
        setExpandedWorkGroupIds((current) => new Set([...current, toolActivityGroupId]));
      }
      // In verbose a toggled run is a closed one.
      setExpandedRunIds((current) => {
        if (timelineDetail === "verbose") {
          if (!current.has(runId)) return current;
          const next = new Set(current);
          next.delete(runId);
          return next;
        }
        return current.has(runId) ? current : new Set([...current, runId]);
      });
    },
    [timelineDetail],
  );
  // Nested tool state shares the bounded thread-position cache.
  const workGroupViewState = useMemo<WorkGroupViewState>(
    () =>
      (!disclosureLevel.reset &&
      (rememberedPosition?.disclosures?.detail ?? "normal") === disclosureLevel.detail
        ? rememberedPosition?.disclosures?.workGroupState
        : undefined) ?? {
        scrollPositions: new Map(),
        expandedEntries: new Set(),
      },
    [listIdentityKey, rememberedPosition, disclosureLevel],
  );
  const [minimapStripMap] = useState(() => new Map<string, HTMLSpanElement>());
  const [disclosureToggleSettling, setDisclosureToggleSettling] = useState(false);
  const disclosureAnchorKeyRef = useRef<string | null>(null);
  const disclosureSettleFrameRef = useRef<number | null>(null);
  const disclosureSettleSecondFrameRef = useRef<number | null>(null);
  useEffect(() => {
    return () => {
      if (disclosureSettleFrameRef.current !== null) {
        cancelAnimationFrame(disclosureSettleFrameRef.current);
      }
      if (disclosureSettleSecondFrameRef.current !== null) {
        cancelAnimationFrame(disclosureSettleSecondFrameRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (settlingListIdentity === null) return;
    // Two frames covers the fresh-data layout pass and the initial end pin.
    let second: number | null = null;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        setSettlingListIdentity((current) => (current === settlingListIdentity ? null : current));
      });
    });
    return () => {
      cancelAnimationFrame(first);
      if (second !== null) cancelAnimationFrame(second);
    };
  }, [settlingListIdentity]);

  const suspendEndScrollMaintenanceForDisclosure = useCallback(
    (anchorKey: string, collapsed = false) => {
      disclosureAnchorKeyRef.current = anchorKey;
      setDisclosureToggleSettling(true);
      if (disclosureSettleFrameRef.current !== null) {
        cancelAnimationFrame(disclosureSettleFrameRef.current);
      }
      if (disclosureSettleSecondFrameRef.current !== null) {
        cancelAnimationFrame(disclosureSettleSecondFrameRef.current);
      }
      disclosureSettleFrameRef.current = requestAnimationFrame(() => {
        disclosureSettleSecondFrameRef.current = requestAnimationFrame(() => {
          disclosureAnchorKeyRef.current = null;
          setDisclosureToggleSettling(false);
          disclosureSettleFrameRef.current = null;
          disclosureSettleSecondFrameRef.current = null;
          // Wait for row measurement and the disclosure click's blur check.
          // Closing output can reveal the end without a scroll event.
          if (collapsed && resolveTimelineIsAtEnd(listRef.current?.getState()) === true) {
            onToolOutputCollapsedAtEnd?.();
          }
        });
      });
    },
    [listRef, onToolOutputCollapsedAtEnd],
  );

  const shouldRestoreVisibleContentPosition = useCallback((row: MessagesTimelineRow) => {
    const disclosureAnchorKey = disclosureAnchorKeyRef.current;
    return disclosureAnchorKey === null || row.id === disclosureAnchorKey;
  }, []);

  const onToggleTurnFold = useCallback(
    (runId: RunId) => {
      suspendEndScrollMaintenanceForDisclosure(`turn-fold:${runId}`);
      setExpandedRunIds((existing) => {
        const next = new Set(existing);
        if (next.has(runId)) {
          next.delete(runId);
        } else {
          next.add(runId);
        }
        return next;
      });
    },
    [suspendEndScrollMaintenanceForDisclosure],
  );
  const onCollapseTurnFoldFromEnd = useCallback(
    (runId: RunId, anchorRowId: string | null) => {
      suspendEndScrollMaintenanceForDisclosure(anchorRowId ?? `turn-fold:${runId}`);
      setExpandedRunIds((existing) => {
        if (!existing.has(runId)) return existing;
        const next = new Set(existing);
        next.delete(runId);
        return next;
      });
    },
    [suspendEndScrollMaintenanceForDisclosure],
  );
  const onToggleWorkGroup = useCallback(
    (groupId: string, anchorKey: string) => {
      suspendEndScrollMaintenanceForDisclosure(
        anchorKey,
        expandedWorkGroupIds.has(groupId) !== (timelineDetail === "verbose"),
      );
      setExpandedWorkGroupIds((existing) => {
        const next = new Set(existing);
        if (next.has(groupId)) {
          next.delete(groupId);
        } else {
          next.add(groupId);
        }
        return next;
      });
    },
    [expandedWorkGroupIds, suspendEndScrollMaintenanceForDisclosure, timelineDetail],
  );
  const onToggleAttemptFold = useCallback(
    (attemptId: RunAttemptId) => {
      suspendEndScrollMaintenanceForDisclosure(`attempt-fold:${attemptId}`);
      setExpandedAttemptIds((existing) => {
        const next = new Set(existing);
        if (next.has(attemptId)) {
          next.delete(attemptId);
        } else {
          next.add(attemptId);
        }
        return next;
      });
    },
    [suspendEndScrollMaintenanceForDisclosure],
  );

  // An in-session interrupt leaves its turn expanded so the user keeps their
  // place; the next turn (or a reload, since this is local state) folds it.
  // Verbose shows every turn open, so neither applies there.

  useEffect(() => {
    const previous = previousLatestRunRef.current;
    previousLatestRunRef.current = latestRun;
    if (!latestRun || previous?.runId === undefined) {
      return;
    }
    if (latestRun.runId === previous.runId) {
      // Verbose already shows the turn open; adding its id would close it.
      // Results only folds a stopped turn like any other.
      if (
        previous.status === "running" &&
        latestRun.status === "interrupted" &&
        timelineDetail === "normal"
      ) {
        setExpandedRunIds((existing) => {
          const next = new Set(existing);
          next.add(latestRun.runId);
          return next;
        });
      }
      return;
    }
    // In verbose a toggled run is one the user closed; it stays closed.
    if (timelineDetail === "verbose") return;
    setExpandedRunIds((existing) => {
      if (!existing.has(previous.runId)) {
        return existing;
      }
      const next = new Set(existing);
      next.delete(previous.runId);
      return next;
    });
  }, [latestRun, timelineDetail]);

  const threadRepositoryEvents = useThreadRepositoryEvents(timelineShell);
  const rawRows = useTimelineRowsProjection(listIdentityKey, workspaceRoot, {
    timelineEntries,
    latestRun,
    runningRunId,
    expandedRunIds,
    expandedAttemptIds,
    expandedWorkGroupIds,
    isWorking,
    runlessWorkActive,
    activeTurnStartedAt,
    turnDiffSummaries,
    supportsConversationRollback,
    worktreeSetup,
    threadRepositoryEvents,
    timelineDetail,
  });
  const stableRows = useStableRows(rawRows, listIdentityKey);
  const historyGapKey =
    historyControls?.hasMoreHistory === true ? (historyControls.windowTurnStartKey ?? null) : null;
  const historyGapLoading = historyControls?.loading ?? false;
  const historyGapError = historyControls?.error ?? null;
  const rows = useMemo(
    () =>
      withHistoryGapRow(
        stableRows,
        historyGapKey === null
          ? null
          : { turnStartKey: historyGapKey, loading: historyGapLoading, error: historyGapError },
      ),
    [historyGapError, historyGapKey, historyGapLoading, stableRows],
  );
  const hasHistoryGapRow = rows !== stableRows;
  // Row context stays stable while history loads; the row reads the latest controls.
  const historyControlsRef = useLatestRef(historyControls);
  const onLoadEarlierHistory = useCallback(() => {
    historyControlsRef.current?.onLoadEarlier();
  }, [historyControlsRef]);
  // Run status/timestamps churn on every stream event; the shared row context
  // must not change with them or every timeline row re-renders per event.
  const runs = useStableHandoffRuns(runsProp);
  const liveRuns = useStableLiveRuns(runsProp);
  const modelChanges = useStableModelChanges(runsProp);
  const activeThreadId = citationThreadRef?.threadId ?? null;
  const resolvedSubagentDiffTarget = useMemo(() => {
    if (subagentParent === null || activeThreadId === null) return null;
    const target = subagentDiffTarget({
      childThreadId: activeThreadId,
      parentThreadId: subagentParent.threadId,
      parentSubagents: subagentParent.subagents,
    });
    // An app-owned delegate's rows open its own thread's diff (D-25).
    return target?.origin === "provider_native" ? target : null;
  }, [activeThreadId, subagentParent]);
  const subagentDiffUnavailableReason =
    resolvedSubagentDiffTarget === null
      ? null
      : turnDiffUnavailableReason(resolvedSubagentDiffTarget.runId, subagentParent?.runs ?? []);
  const threadProviderInstanceId = timelineShell?.providerInstanceId ?? null;
  const minimapMachineNames = useMachineNicknames();
  const minimapItems = useMemo(
    () => deriveTimelineMinimapItems(rows, minimapMachineNames),
    [rows, minimapMachineNames],
  );
  // The shell can already be running while its first page is in flight. Synthetic
  // working rows must not consume a remembered position before messages arrive.
  const waitingForPage =
    threadDetailLoading && timelineEntries.length === 0 && !historyControls?.error;
  const hasRows = rows.length > 0;
  const restoreRowIndex =
    restoringThreadPosition && rememberedPosition?.atEnd === false
      ? rows.findIndex((row) => row.id === rememberedPosition.rowId)
      : -1;
  const restoringAlwaysRender = useMemo(
    () =>
      restoringThreadPosition && restoreRowIndex >= 0 ? { indices: [restoreRowIndex] } : undefined,
    [restoreRowIndex, restoringThreadPosition],
  );
  const historyCursor = historyControls?.historyCursor ?? null;
  const restorePage = useRef<{ key: string; cursor: string | null; attempts: number } | null>(null);
  const [settledPage, setSettledPage] = useState<{ key: string } | null>(null);
  const canLoadHistory = historyControls?.hasMoreHistory === true;
  useLayoutEffect(() => {
    if (!restoringThreadPosition) {
      restorePage.current = null;
      return;
    }
    if (waitingForPage || !hasRows) return;
    const list = listRef.current;
    if (!list) return;
    if (citationRequest !== null) {
      setPositionedThreadKey(listIdentityKey);
      return;
    }
    let cancelled = false;
    let settleFrame: number | null = null;
    const viewport: HTMLElement | null = list.getScrollableNode();
    const cancelRestoration = () => {
      if (cancelled) return;
      cancelled = true;
      if (settleFrame !== null) cancelAnimationFrame(settleFrame);
      // Supersede any pending estimated-index scroll before the browser applies the gesture.
      if (viewport) void list.scrollToOffset({ offset: viewport.scrollTop, animated: false });
      setPositionedThreadKey(listIdentityKey);
    };
    const cancelForNavigation = () => {
      cancelRestoration();
      onManualNavigation();
    };
    const onScrollKey = (event: globalThis.KeyboardEvent) => {
      if (
        ["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(event.key) &&
        !(
          event.target instanceof Element &&
          event.target.closest("input, textarea, [contenteditable=true]")
        )
      )
        cancelForNavigation();
    };
    viewport?.addEventListener("wheel", cancelForNavigation, { passive: true });
    viewport?.addEventListener("touchmove", cancelForNavigation, { passive: true });
    viewport?.addEventListener("pointerdown", cancelForNavigation, { passive: true });
    viewport?.addEventListener("keydown", onScrollKey);
    const position = rememberedPosition;
    const index = restoreRowIndex;
    if (index >= 0) onManualNavigation();
    if (cancelPositionRestoreRef) cancelPositionRestoreRef.current = cancelRestoration;
    const restore = async () => {
      // A large folded turn can span the first two pages. Only follow a
      // changed cursor once, even if the saved row has disappeared.
      if (position?.atEnd === false && index < 0) {
        if (historyGapLoading) return;
        const history = historyControlsRef.current;
        const previous = restorePage.current?.key === listIdentityKey ? restorePage.current : null;
        if (
          (!previous ||
            (previous === settledPage &&
              previous.attempts < 2 &&
              previous.cursor !== null &&
              historyCursor !== null &&
              previous.cursor !== historyCursor)) &&
          canLoadHistory &&
          history &&
          historyGapError === null
        ) {
          const page = {
            key: listIdentityKey,
            cursor: historyCursor,
            attempts: (previous?.attempts ?? 0) + 1,
          };
          restorePage.current = page;
          // Re-evaluate against committed rows, not a captured index after
          // an arbitrary animation frame. A superseded request cannot settle
          // the next thread, even when navigating away and back.
          const settle = () => {
            if (restorePage.current === page) setSettledPage(page);
          };
          void Promise.resolve(history.onLoadEarlier()).then(settle, settle);
        }
        if (restorePage.current?.key === listIdentityKey && restorePage.current !== settledPage)
          return;
      }
      // An offset from a different history window has no meaning in this one.
      if (position?.atEnd !== false || index < 0) {
        await list.scrollToEnd({ animated: false });
        if (cancelled) return;
        // Narrow panes wrap more text than the initial estimates. Pin the
        // measured bottom before handing follow back to the normal scroll path.
        let frames = 0;
        const settleEnd = () => {
          if (cancelled) return;
          if (viewport && viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop > 1) {
            viewport.scrollTop = viewport.scrollHeight;
          }
          if (++frames < 3) {
            settleFrame = requestAnimationFrame(settleEnd);
            return;
          }
          if (position?.atEnd === false) onIsAtEndChange(true, true);
          setPositionedThreadKey(listIdentityKey);
        };
        settleFrame = requestAnimationFrame(settleEnd);
        return;
      }
      await list.scrollToIndex({
        index,
        animated: false,
        viewPosition: 0,
        viewOffset: -position.offsetWithinRow,
      });
      if (cancelled) return;
      // Index scrolling starts from estimates. Keep the saved row mounted
      // until its measured position and the DOM agree for two layout frames.
      let stableFrames = 0;
      const reconcile = () => {
        if (cancelled) return;
        const state = list.getState();
        const rowIndex = state.indexByKey(position.rowId);
        const row = rowIndex === undefined ? undefined : state.elementAtIndex(rowIndex);
        const element = list.getScrollableNode();
        if (!row || !element) {
          setPositionedThreadKey(listIdentityKey);
          return;
        }
        const offset = Math.max(
          0,
          Math.min(
            element.scrollTop +
              row.getBoundingClientRect().top -
              element.getBoundingClientRect().top +
              position.offsetWithinRow,
            element.scrollHeight - element.clientHeight,
          ),
        );
        if (Math.abs(element.scrollTop - offset) > 1) {
          stableFrames = 0;
          void list.scrollToOffset({ offset, animated: false }).then(() => {
            if (!cancelled) settleFrame = requestAnimationFrame(reconcile);
          });
          return;
        }
        stableFrames += 1;
        if (stableFrames >= 2) {
          setPositionedThreadKey(listIdentityKey);
        } else {
          settleFrame = requestAnimationFrame(reconcile);
        }
      };
      settleFrame = requestAnimationFrame(reconcile);
    };
    // Hidden split panes report zero-sized rows, which otherwise appear to
    // have settled at the origin. Wait for the first measurable layout.
    let observer: ResizeObserver | undefined;
    if (viewport && (!viewport.clientHeight || !viewport.clientWidth)) {
      observer = new ResizeObserver(() => {
        if (cancelled || !viewport.clientHeight || !viewport.clientWidth) return;
        observer?.disconnect();
        void restore();
      });
      observer.observe(viewport);
    } else {
      void restore();
    }
    return () => {
      observer?.disconnect();
      cancelled = true;
      if (cancelPositionRestoreRef?.current === cancelRestoration) {
        cancelPositionRestoreRef.current = null;
      }
      if (settleFrame !== null) cancelAnimationFrame(settleFrame);
      viewport?.removeEventListener("wheel", cancelForNavigation);
      viewport?.removeEventListener("touchmove", cancelForNavigation);
      viewport?.removeEventListener("pointerdown", cancelForNavigation);
      viewport?.removeEventListener("keydown", onScrollKey);
    };
  }, [
    citationRequest,
    cancelPositionRestoreRef,
    listIdentityKey,
    listRef,
    onManualNavigation,
    rememberedPosition,
    historyControlsRef,
    historyCursor,
    historyGapLoading,
    historyGapError,
    canLoadHistory,
    settledPage,
    restoreRowIndex,
    waitingForPage,
    onIsAtEndChange,
    restoringThreadPosition,
    hasRows,
  ]);

  const [timelineViewportElement, setTimelineViewportElement] = useState<HTMLDivElement | null>(
    null,
  );
  // Re-measure the minimap gutter when the chat column changes width without a viewport resize.
  const chatWidth = useClientSettings((settings) => settings.chatWidth);
  const {
    target: readyCitationRequest,
    positioning: citationPositioning,
    onListLoad: onCitationListLoad,
    alwaysRender: citationAlwaysRender,
  } = useAssistantCitationTarget({
    request: citationRequest,
    entries: timelineEntries,
    rows,
    listRef,
    viewport: timelineViewportElement,
    historyLoading: threadDetailLoading,
    loadEarlier,
    onExpandTurn: expandCitedRun,
    onManualNavigation,
  });
  const [minimapHasPersistentGutter, setMinimapHasPersistentGutter] = useState(false);
  const findQuery = useConversationFindQuery(timelineViewportElement);
  const findAlwaysRender = useMemo(() => {
    if (findQuery.length === 0) return undefined;
    const keys = rows
      .filter((row) => textMatchesQuery(timelineRowFindText(row), findQuery))
      .slice(-FIND_MOUNTED_ROW_LIMIT)
      .map(keyExtractor);
    return keys.length > 0 ? { keys } : undefined;
  }, [findQuery, rows]);
  const alwaysRender = citationAlwaysRender ?? restoringAlwaysRender ?? findAlwaysRender;
  const [minimapHitStripWidth, setMinimapHitStripWidth] = useState(0);
  const [minimapCurrentIndex, setMinimapCurrentIndex] = useState<number | null>(null);
  const handleAnchorReady = useCallback(
    (info: { anchorIndex: number | undefined }) => {
      if (anchorMessageId !== null && info.anchorIndex !== undefined) {
        onAnchorReady(anchorMessageId, info.anchorIndex);
      }
    },
    [anchorMessageId, onAnchorReady],
  );
  const handleAnchorSizeChanged = useCallback(
    (size: number) => {
      if (anchorMessageId !== null) {
        onAnchorSizeChanged(anchorMessageId, size);
      }
    },
    [anchorMessageId, onAnchorSizeChanged],
  );
  const anchoredEndSpace = useMemo(() => {
    const config = resolveChatListAnchoredEndSpace(
      rows,
      anchorMessageId,
      (row) => (row.kind === "message" && row.message.role === "user" ? row.message.id : null),
      // The anchored turn sits below the banner lane that overlays the list's top.
      { anchorOffset: CHAT_TIMELINE_ANCHOR_OFFSET + contentInsetStart },
    );
    return config
      ? { ...config, onReady: handleAnchorReady, onSizeChanged: handleAnchorSizeChanged }
      : undefined;
  }, [anchorMessageId, contentInsetStart, handleAnchorReady, handleAnchorSizeChanged, rows]);
  const maintainVisibleContentPosition = useMemo(
    () => ({
      data: true,
      size: true,
      shouldRestorePosition: shouldRestoreVisibleContentPosition,
    }),
    [shouldRestoreVisibleContentPosition],
  );
  // The card answers from the snapshot; a tool that may have raised it reads it again.
  const specweaveToolKey = useMemo(
    () => specweaveSnapshotToolKey(timelineEntries),
    [timelineEntries],
  );
  const specweaveLastUserAt = useMemo(() => lastUserMessageAt(timelineEntries), [timelineEntries]);
  const followSpecweaveCard = useCallback(() => {
    const list = listRef.current;
    if (liveFollowEnabled && resolveTimelineIsAtEnd(list?.getState()) !== false)
      requestAnimationFrame(() => void list?.scrollToEnd({ animated: true }));
  }, [listRef, liveFollowEnabled]);
  const specweaveEnvironmentId = timelineShell?.environmentId ?? null;
  const specweaveProjectId = timelineShell?.projectId ?? null;
  const specweaveCard = useMemo(
    () =>
      specweaveEnvironmentId && specweaveProjectId && timelineThreadId ? (
        <SpecweaveSetupCard
          environmentId={specweaveEnvironmentId}
          projectId={specweaveProjectId}
          threadId={timelineThreadId}
          toolKey={specweaveToolKey}
          lastUserMessageAt={specweaveLastUserAt}
          onShown={followSpecweaveCard}
        />
      ) : null,
    [
      followSpecweaveCard,
      specweaveEnvironmentId,
      specweaveLastUserAt,
      specweaveProjectId,
      specweaveToolKey,
      timelineThreadId,
    ],
  );
  const timelineListFooter = useMemo(
    () => (
      <TimelineListFooter
        composerInset={anchoredEndSpace ? 0 : contentInsetEndAdjustment}
        card={specweaveCard}
      />
    ),
    [anchoredEndSpace, contentInsetEndAdjustment, specweaveCard],
  );

  const measureContentOverflow = useCallback(
    () =>
      timelineContentOverflowsViewport(listRef.current?.getState?.(), {
        composerInset: contentInsetEndAdjustment,
        anchorOffset: CHAT_TIMELINE_ANCHOR_OFFSET,
      }),
    [contentInsetEndAdjustment, listRef],
  );
  // LegendList lays rows out from layout effects, so a read on the next frame
  // sees the settled positions. One frame is shared across bursts of size
  // changes.
  const contentOverflowFrameRef = useRef<number | null>(null);
  const cancelContentOverflowFrame = useCallback(() => {
    if (contentOverflowFrameRef.current !== null) {
      cancelAnimationFrame(contentOverflowFrameRef.current);
      contentOverflowFrameRef.current = null;
    }
  }, []);
  const reportContentOverflow = useCallback(() => {
    if (!onContentOverflowChange || contentOverflowFrameRef.current !== null) return;
    contentOverflowFrameRef.current = requestAnimationFrame(() => {
      contentOverflowFrameRef.current = null;
      onContentOverflowChange(measureContentOverflow());
    });
  }, [measureContentOverflow, onContentOverflowChange]);
  useEffect(() => cancelContentOverflowFrame, [cancelContentOverflowFrame]);
  const layoutEndCheckFrameRef = useRef<number | null>(null);
  const syncIsAtEndAfterLayout = useCallback(() => {
    if (layoutEndCheckFrameRef.current !== null) return;
    layoutEndCheckFrameRef.current = requestAnimationFrame(() => {
      layoutEndCheckFrameRef.current = null;
      const state = listRef.current?.getState?.();
      if (restoringThreadPosition || citationPositioning || state?.data !== rows) return;
      const isAtEnd = resolveTimelineIsAtEnd(state);
      if (isAtEnd !== undefined) {
        onIsAtEndChange(isAtEnd, false);
      }
    });
  }, [citationPositioning, listRef, onIsAtEndChange, restoringThreadPosition, rows]);
  useEffect(
    () => () => {
      if (layoutEndCheckFrameRef.current !== null) {
        cancelAnimationFrame(layoutEndCheckFrameRef.current);
        layoutEndCheckFrameRef.current = null;
      }
    },
    [],
  );
  const handleItemSizeChanged = useCallback(() => {
    reportContentOverflow();
    syncIsAtEndAfterLayout();
  }, [reportContentOverflow, syncIsAtEndAfterLayout]);
  // The list's own layout effects have already run here, so estimated row
  // positions are in place. Reporting before the first paint lets a thread
  // open in its final composer layout instead of correcting it a frame later.
  // A frame scheduled with the previous inset would overwrite this read, so
  // it is dropped first.
  useLayoutEffect(() => {
    cancelContentOverflowFrame();
    onContentOverflowChange?.(measureContentOverflow());
  }, [cancelContentOverflowFrame, measureContentOverflow, onContentOverflowChange, rows.length]);

  // The last offset seen for this list, to tell scrolling down from a clamp.
  const lastScrollRef = useRef<{ readonly key: string; readonly offset: number } | null>(null);
  const handleScroll = useCallback(() => {
    const state = listRef.current?.getState?.();
    if (restoringThreadPosition || state?.data !== rows) return;
    const isAtEnd = resolveTimelineIsAtEnd(state);
    const previousScroll = lastScrollRef.current;
    const reachedByScrolling = timelineMovedDown(
      previousScroll?.key === listIdentityKey ? previousScroll.offset : undefined,
      state?.scroll,
    );
    if (state?.scroll !== undefined) {
      lastScrollRef.current = { key: listIdentityKey, offset: state.scroll };
    }
    const position = state?.data?.length ? resolveWorkGroupScrollAnchor(state) : undefined;
    if (position && state && isAtEnd !== undefined) {
      const index = state.indexByKey(position.rowId);
      const row = index === undefined ? undefined : state.elementAtIndex(index);
      const element = listRef.current?.getScrollableNode();
      if (row && element) {
        rememberTimelinePosition(listIdentityKey, {
          rowId: position.rowId,
          // DOM geometry includes the header and the virtualizer's layout adjustment.
          offsetWithinRow: element.getBoundingClientRect().top - row.getBoundingClientRect().top,
          atEnd: isAtEnd,
          disclosures: {
            detail: disclosureLevel.detail,
            runs: paintedExpandedRunIds,
            workGroups: paintedExpandedWorkGroupIds,
            attempts: paintedExpandedAttemptIds,
            workGroupState: workGroupViewState,
          },
        });
      }
    }
    if (isAtEnd !== undefined && !citationPositioning) {
      onIsAtEndChange(isAtEnd, reachedByScrolling);
    }
    reportContentOverflow();
    if (!state || minimapItems.length === 0) {
      return;
    }

    const scrollTop = state.scroll ?? 0;
    const scrollBottom = scrollTop + (state.scrollLength ?? 0);

    const itemBounds = minimapItems.map((item) => ({
      top: resolveTimelineRowTop(state, item.rowIndex),
      height: resolveTimelineRowHeight(state, item.rowIndex),
    }));

    for (const [index, item] of minimapItems.entries()) {
      const strip = minimapStripMap.get(item.id);
      const bounds = itemBounds[index];
      const rowTop = bounds?.top ?? null;
      const rowHeight = bounds?.height ?? null;
      const inView =
        rowTop !== null &&
        rowTop < scrollBottom &&
        rowTop + Math.max(1, rowHeight ?? 1) > scrollTop;

      // Skip no-op attribute writes: this runs for every strip on every scroll
      // tick, and rewriting an unchanged attribute still dirties style state.
      const next = inView ? "true" : "false";
      if (strip && strip.dataset.inView !== next) {
        strip.dataset.inView = next;
      }
    }
    const nextCurrentIndex = resolveTimelineMinimapCurrentIndex({
      scrollTop,
      scrollBottom,
      itemBounds,
    });
    setMinimapCurrentIndex((current) =>
      current === nextCurrentIndex ? current : nextCurrentIndex,
    );
  }, [
    citationPositioning,
    paintedExpandedRunIds,
    paintedExpandedWorkGroupIds,
    paintedExpandedAttemptIds,
    workGroupViewState,
    disclosureLevel,
    rows,
    listIdentityKey,
    restoringThreadPosition,
    listRef,
    minimapItems,
    minimapStripMap,
    onIsAtEndChange,
    reportContentOverflow,
  ]);

  useEffect(() => {
    const frame = requestAnimationFrame(handleScroll);
    return () => cancelAnimationFrame(frame);
  }, [handleScroll, rows.length]);

  useEffect(() => {
    if (!timelineViewportElement) {
      return;
    }

    const measure = () => {
      const viewportWidth = timelineViewportElement.getBoundingClientRect().width;
      // Without a mounted row, treat the column as full width so the strip stays inert.
      const contentWidth =
        timelineViewportElement
          .querySelector<HTMLElement>("[data-timeline-root]")
          ?.getBoundingClientRect().width ?? viewportWidth;
      const nextHasPersistentGutter = resolveTimelineMinimapHasPersistentGutter(
        viewportWidth,
        contentWidth,
      );
      setMinimapHasPersistentGutter((current) =>
        current === nextHasPersistentGutter ? current : nextHasPersistentGutter,
      );
      setMinimapHitStripWidth(resolveTimelineMinimapHitStripWidth(viewportWidth, contentWidth));
      reportContentOverflow();
      syncIsAtEndAfterLayout();
    };

    const frame = requestAnimationFrame(measure);

    const observer = new ResizeObserver(measure);
    observer.observe(timelineViewportElement);

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [
    timelineViewportElement,
    rows.length,
    reportContentOverflow,
    syncIsAtEndAfterLayout,
    chatWidth,
  ]);

  const fileFolders = useThreadFileFolders(rows, markdownCwd);
  const localLastVisitedAt = useUiStateStore((store) =>
    routeThreadKey ? store.threadLastVisitedAtById[routeThreadKey] : undefined,
  );
  const unreadSince = useUnreadSince(
    routeThreadKey ?? null,
    resolveThreadLastVisitedAt(timelineShell?.lastVisitedAt, localLastVisitedAt),
    timelineShell !== null,
  );
  const newMessagesRowId = useMemo(() => firstUnreadRowId(rows, unreadSince), [rows, unreadSince]);
  const sharedState = useMemo<TimelineRowSharedState>(
    () => ({
      citationRequest: readyCitationRequest,
      fileFolders,
      listRef,
      timestampFormat,
      routeThreadKey,
      // Keep Markdown callbacks memoized during unrelated activity updates.
      threadRef: citationThreadRef,
      markdownCwd,
      resolvedTheme,
      workspaceRoot,
      skills,
      providerStatuses,
      runs,
      activeThreadEnvironmentId,
      onRevertToTurnCount,
      onImageExpand,
      onFileOpen,
      onUseArtifactTemplate,
      onFileDownload,
      openPullRequest,
      onOpenTurnDiff,
      liveRuns,
      modelChanges,
      subagentDiffTarget: resolvedSubagentDiffTarget,
      subagentDiffUnavailableReason,
      loadedSubagentEditItems,
      providerSessions,
      threadProviderInstanceId,
      onOpenThread,
      onForkFromRun,
      onRollbackCheckpoint,
      onToggleTurnFold,
      onLoadEarlierHistory,
      onCollapseTurnFoldFromEnd,
      onToggleAttemptFold,
      onToggleWorkGroup,
      onToggleWorkEntry: suspendEndScrollMaintenanceForDisclosure,
      onCancelWorktreeSetup: onCancelWorktreeSetup ?? null,
      retryableWorkspacePreparationRunIds,
      onRetryWorkspacePreparation: onRetryWorkspacePreparation ?? null,
      contextLimitRecovery,
      failureRecovery,
      onWorktreeSetupWorkLocally: onWorktreeSetupWorkLocally ?? null,
      onOpenWorktreeSetupTerminal: onOpenWorktreeSetupTerminal ?? null,
      workGroupViewState,
      collapseLongReports,
      reportProjectId,
      reportFallbackTitle,
      timelineDetail,
      mentionThreads,
      newMessagesRowId,
    }),
    [
      readyCitationRequest,
      fileFolders,
      listRef,
      timestampFormat,
      routeThreadKey,
      citationThreadRef,
      markdownCwd,
      resolvedTheme,
      workspaceRoot,
      skills,
      providerStatuses,
      runs,
      activeThreadEnvironmentId,
      onRevertToTurnCount,
      onImageExpand,
      onFileOpen,
      onUseArtifactTemplate,
      onFileDownload,
      openPullRequest,
      onOpenTurnDiff,
      liveRuns,
      modelChanges,
      resolvedSubagentDiffTarget,
      subagentDiffUnavailableReason,
      loadedSubagentEditItems,
      providerSessions,
      threadProviderInstanceId,
      onOpenThread,
      onForkFromRun,
      onRollbackCheckpoint,
      onToggleTurnFold,
      onLoadEarlierHistory,
      onCollapseTurnFoldFromEnd,
      onToggleAttemptFold,
      onToggleWorkGroup,
      suspendEndScrollMaintenanceForDisclosure,
      onCancelWorktreeSetup,
      retryableWorkspacePreparationRunIds,
      onRetryWorkspacePreparation,
      contextLimitRecovery,
      failureRecovery,
      onWorktreeSetupWorkLocally,
      onOpenWorktreeSetupTerminal,
      workGroupViewState,
      collapseLongReports,
      reportProjectId,
      reportFallbackTitle,
      timelineDetail,
      mentionThreads,
      newMessagesRowId,
    ],
  );
  const compactionAwaitingRow =
    isCompacting && !rows.some((row) => row.kind === "context-compaction" && row.active);
  const backgroundWorktreeSetup =
    worktreeSetup !== null &&
    worktreeSetup.phase === "running" &&
    worktreeSetupAgentStarted(worktreeSetup) &&
    latestRun?.startedAt != null
      ? worktreeSetup
      : null;
  const activityRunId = liveActivityRunId({ isWorking, runningRunId, latestRun });
  const runSignal = useMemo(
    () => runLiveSignal(recoveryItems, activityRunId),
    [activityRunId, recoveryItems],
  );
  // Whole seconds, so a token streamed within the same second changes nothing.
  const lastActivityMs = runSignal === null ? null : toWholeSecond(runSignal.lastActivityMs);
  const phaseStartedMs = runSignal === null ? null : toWholeSecond(runSignal.phaseStartedMs);
  const hostOffline = activeHost?.connected === false;
  const liveSignal = useMemo<LiveSignal>(
    () => ({ lastActivityMs, phaseStartedMs, hostOffline }),
    [hostOffline, lastActivityMs, phaseStartedMs],
  );
  const activityState = useMemo<TimelineRowActivityState>(
    () => ({
      isWorking,
      isCompacting: compactionAwaitingRow,
      isRevertingCheckpoint,
      backgroundWorktreeSetup,
      activeTurnInProgress,
      isPreparingWorktree,
      latestRunId: latestRun?.runId ?? null,
      latestRunFailed: latestRun?.status === "failed",
      threadSettled,
      recoveryRuns,
      recoveryItems,
      runHealth,
      onStopStalledRun,
      onContinueStalledRun,
      workingPlan,
      activeHost,
    }),
    [
      workingPlan,
      activeHost,
      runHealth,
      onStopStalledRun,
      onContinueStalledRun,
      compactionAwaitingRow,
      backgroundWorktreeSetup,
      activeTurnInProgress,
      isPreparingWorktree,
      isRevertingCheckpoint,
      isWorking,
      latestRun?.runId,
      latestRun?.status,
      threadSettled,
      recoveryRuns,
      recoveryItems,
    ],
  );
  // The parent a subagent reports to and the working folder sit in the chat's
  // meta row above the timeline (ThreadMetaRow), not in the list.
  const listHeader = useMemo(
    () => (
      <>
        {contentInsetStart > 0 ? (
          <div aria-hidden data-timeline-banner-inset style={{ height: contentInsetStart }} />
        ) : null}
        {topFadeEnabled ? TIMELINE_LIST_FADE_HEADER : TIMELINE_LIST_HEADER}
        {historyControls && !hasHistoryGapRow ? (
          <TimelineHistoryControl {...historyControls} />
        ) : null}
      </>
    ),
    [contentInsetStart, hasHistoryGapRow, historyControls, topFadeEnabled],
  );

  const canvas = useChatCanvas();
  const registerTimeline = canvas?.registerTimeline;
  const setTimelineList = useCallback(
    (list: LegendListRef | null) => {
      listRef.current = list;
      const node = list?.getScrollableNode() ?? null;
      registerTimeline?.(node);
      onScrollNodeChange?.(node);
    },
    [listRef, onScrollNodeChange, registerTimeline],
  );

  // Stable renderItem — no closure deps. Row components read shared state
  // from TimelineRowCtx, which propagates through LegendList's memo.
  const renderItem = useCallback(
    ({ item }: { item: MessagesTimelineRow }) => (
      <div className="messages-timeline-row-frame">
        <div className="chat-content-lane overflow-x-clip" data-timeline-root="true">
          <TimelineRowContent row={item} />
        </div>
      </div>
    ),
    [],
  );

  // Streaming rebuilds the preview text, but the arrows only need row indices.
  const selectMinimapRow = useCallback(
    (index: number) => {
      onManualNavigation();
      void listRef.current?.scrollToIndex({
        index,
        animated: true,
        viewOffset: 24 + contentInsetStart,
      });
    },
    [contentInsetStart, listRef, onManualNavigation],
  );

  if (waitingForPage || (rows.length === 0 && historyControls)) {
    return (
      <EmptyTimelinePage
        key={listIdentityKey}
        history={waitingForPage ? undefined : historyControls}
      />
    );
  }
  if (rows.length === 0 && !isWorking) {
    if (hideEmptyPlaceholder) {
      // Occupy the pane with the theme surface so a thread switch cannot
      // punch a hole through to the window chrome (white in light mode).
      return <div className="h-full min-h-0 bg-background" data-timeline-loading="true" />;
    }
    return (
      <div className="flex h-full items-center justify-center">
        <p className="text-sm text-muted-foreground">
          {tx("Send a message to start the conversation.")}
        </p>
      </div>
    );
  }

  return (
    <TimelineRowCtx value={sharedState}>
      <TimelineActivityProviders activity={activityState} liveSignal={liveSignal}>
        <TooltipScrollDismissArea
          ref={setTimelineViewportElement}
          className="relative h-full min-h-0"
          data-assistant-citation-viewport="true"
          data-conversation-find-scope=""
          // Pinned "Show less" footers ride above the composer that overlays the list's end;
          // revealed tops land below the banner lane that overlays its start.
          style={
            {
              "--composer-timeline-inset": `${contentInsetEndAdjustment}px`,
              "--timeline-banner-inset": `${contentInsetStart}px`,
            } as CSSProperties
          }
        >
          {onCiteAssistantText && citationThreadRef ? (
            <AssistantSelectionToolbar
              viewport={timelineViewportElement}
              threadRef={citationThreadRef}
              onCite={onCiteAssistantText}
            />
          ) : null}
          <RunOnDeviceCardProvider threadRef={citationThreadRef} rows={rows}>
            <LegendList<MessagesTimelineRow>
              ref={setTimelineList}
              data={rows}
              extraData={`${listIdentityKey}:${rows.length}`}
              keyExtractor={keyExtractor}
              getItemType={getItemType}
              renderItem={renderItem}
              estimatedItemSize={90}
              initialScrollAtEnd={
                citationRequest === null &&
                (rememberedPosition?.atEnd !== false ||
                  (restoringThreadPosition && restoreRowIndex < 0 && !canLoadHistory))
              }
              // Legend needs a data refresh to mount new pins without a scroll event.
              dataVersion={readyCitationRequest?.key ?? listIdentityKey}
              {...(alwaysRender ? { alwaysRender } : {})}
              onLoad={onCitationListLoad}
              {...(anchoredEndSpace ? { anchoredEndSpace } : {})}
              contentInsetEndAdjustment={anchoredEndSpace ? contentInsetEndAdjustment : 0}
              maintainScrollAtEnd={
                citationPositioning ||
                (restoringThreadPosition && rememberedPosition?.atEnd === false) ||
                anchoredEndSpace ||
                !liveFollowEnabled ||
                disclosureToggleSettling
                  ? false
                  : isWorking && !prefersReducedMotion && settlingListIdentity === null
                    ? TIMELINE_MAINTAIN_SCROLL_AT_END_SMOOTH
                    : TIMELINE_MAINTAIN_SCROLL_AT_END
              }
              maintainVisibleContentPosition={
                citationPositioning ||
                (restoringThreadPosition && rememberedPosition?.atEnd === false)
                  ? false
                  : maintainVisibleContentPosition
              }
              // A taller composer moves a list within this band of its end down by
              // the growth, so a reader further up is outside it.
              maintainScrollAtEndThreshold={liveFollowEnabled ? 1 : 0}
              onScroll={handleScroll}
              onItemSizeChanged={handleItemSizeChanged}
              className={cn(
                "messages-timeline-scroll scrollbar-gutter-both scroll-pt-[calc(var(--timeline-banner-inset,0px)+0.75rem)] h-full min-h-0 overflow-x-hidden overscroll-y-contain [overflow-anchor:none]",
                topFadeEnabled && "topbar-scroll-fade",
              )}
              ListHeaderComponent={listHeader}
              ListFooterComponent={timelineListFooter}
            />
          </RunOnDeviceCardProvider>
          <TimelineMinimap
            items={minimapItems}
            hasPersistentGutter={minimapHasPersistentGutter}
            hitStripWidth={minimapHitStripWidth}
            currentIndex={minimapCurrentIndex}
            stripMap={minimapStripMap}
            onSelect={selectMinimapRow}
          />
        </TooltipScrollDismissArea>
      </TimelineActivityProviders>
    </TimelineRowCtx>
  );
});

function EmptyTimelinePage({ history }: { history: MessagesTimelineHistoryControls | undefined }) {
  const tx = useTx();
  const attempted = useRef(false);
  useEffect(() => {
    // A page can contain only filtered activity. Fetch one older page, never
    // cascade through the entire transcript or retry an error automatically.
    if (!history || attempted.current) return;
    attempted.current = true;
    if (history.hasMoreHistory && !history.loading && history.error === null) {
      history.onLoadEarlier();
    }
  }, [history]);
  return (
    <div className="flex h-full min-h-0 flex-col justify-center" data-timeline-loading="true">
      {!history || history.loading ? (
        <div
          role="status"
          className="chat-content-lane flex flex-col gap-4 px-4 text-muted-foreground text-xs"
        >
          <div
            aria-hidden
            className="ml-auto h-10 w-2/3 rounded-xl bg-muted motion-safe:animate-pulse"
          />
          <div aria-hidden className="h-3 w-4/5 rounded bg-muted motion-safe:animate-pulse" />
          <div aria-hidden className="h-3 w-1/2 rounded bg-muted motion-safe:animate-pulse" />
          <span className="text-center">
            {history ? tx("Loading earlier turns…") : tx("Loading…")}
          </span>
        </div>
      ) : (
        <TimelineHistoryControl {...history} />
      )}
    </div>
  );
}

function TimelineHistoryControl(props: MessagesTimelineHistoryControls) {
  const tx = useTx();
  if (!props.hasMoreHistory && props.error === null) {
    return null;
  }
  return (
    <div className="messages-timeline-row-frame">
      <div className="chat-content-lane flex flex-col gap-1.5 pb-2">
        {props.hasMoreHistory ? (
          <Button
            variant="outline"
            size="xs"
            disabled={props.loading}
            aria-busy={props.loading}
            onClick={props.onLoadEarlier}
            className="self-center"
          >
            <ChevronUpIcon aria-hidden />
            {props.loading ? tx("Loading earlier turns…") : tx("Load earlier turns")}
          </Button>
        ) : null}
        {props.error !== null ? (
          <p role="status" className="text-center text-muted-foreground text-xs">
            {props.error}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function keyExtractor(item: MessagesTimelineRow) {
  return item.id;
}

/** Rows Cmd+F keeps mounted so their hits can be highlighted; the newest win past the cap. */
const FIND_MOUNTED_ROW_LIMIT = 200;

function timelineRowFindText(row: MessagesTimelineRow): string {
  switch (row.kind) {
    case "message":
      return row.message.text;
    case "proposed-plan":
      return row.proposedPlan.planMarkdown;
    default:
      return "";
  }
}

function getItemType(item: MessagesTimelineRow) {
  return item.kind === "message" ? `message:${item.message.role}` : item.kind;
}

interface TimelinePositionState {
  readonly contentLength?: number;
  readonly scroll?: number;
  readonly scrollLength?: number;
  readonly positionAtIndex?: (index: number) => number | undefined;
  readonly sizeAtIndex?: (index: number) => number | undefined;
}

function resolveTimelineRowTop(state: TimelinePositionState, rowIndex: number) {
  const top = state.positionAtIndex?.(rowIndex);
  return typeof top === "number" && Number.isFinite(top) ? top : null;
}

function resolveTimelineRowHeight(state: TimelinePositionState, rowIndex: number) {
  const height = state.sizeAtIndex?.(rowIndex);
  return typeof height === "number" && Number.isFinite(height) ? height : null;
}

function timelineMinimapEventTargetsPreview(target: EventTarget): boolean {
  return target instanceof Element && target.closest("[data-minimap-preview]") !== null;
}

function TimelineMinimap({
  hasPersistentGutter,
  hitStripWidth,
  currentIndex,
  items,
  stripMap,
  onSelect,
}: {
  hasPersistentGutter: boolean;
  hitStripWidth: number;
  currentIndex: number | null;
  items: ReadonlyArray<TimelineMinimapItem>;
  stripMap: Map<string, HTMLSpanElement>;
  onSelect: (index: number) => void;
}) {
  const tx = useTx();
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  const resolvedActiveIndex =
    activeIndex !== null && activeIndex < items.length ? activeIndex : null;
  const activeItem = useMemo(
    () =>
      resolveTimelineMinimapPreview(
        resolvedActiveIndex === null ? null : (items[resolvedActiveIndex] ?? null),
      ),
    [items, resolvedActiveIndex],
  );
  const navigationInteractive = resolveTimelineMinimapNavigationInteractive(hitStripWidth);
  const activeTopPercent =
    resolvedActiveIndex === null
      ? 0
      : resolveTimelineMinimapTopPercent(resolvedActiveIndex, items.length);
  const activeTooltipTranslate =
    resolvedActiveIndex === null
      ? "-50%"
      : resolvedActiveIndex === 0
        ? "0%"
        : resolvedActiveIndex === items.length - 1
          ? "-100%"
          : "-50%";
  const resolvedCurrentIndex =
    currentIndex !== null && currentIndex >= 0 && currentIndex < items.length ? currentIndex : null;
  const previousItem =
    resolvedCurrentIndex === null ? null : (items[resolvedCurrentIndex - 1] ?? null);
  const nextItem = resolvedCurrentIndex === null ? null : (items[resolvedCurrentIndex + 1] ?? null);

  const resolveActiveIndexFromPointer = useCallback(
    (event: MouseEvent<HTMLElement>) => {
      const rect = event.currentTarget.getBoundingClientRect();
      return resolveTimelineMinimapIndexFromPointer({
        itemCount: items.length,
        railTop: rect.top,
        railHeight: rect.height,
        pointerY: event.clientY,
      });
    },
    [items.length],
  );

  const updateActiveIndexFromPointer = useCallback(
    (event: MouseEvent<HTMLElement>) => {
      const nextIndex = resolveActiveIndexFromPointer(event);
      setActiveIndex(nextIndex);
    },
    [resolveActiveIndexFromPointer],
  );

  const moveActiveIndex = useCallback(
    (delta: number) => {
      setActiveIndex((current) => {
        const base = current ?? 0;
        return Math.max(0, Math.min(items.length - 1, base + delta));
      });
    },
    [items.length],
  );

  if (items.length < TIMELINE_MINIMAP_MIN_ITEMS) {
    return null;
  }

  return (
    <div
      className={cn(
        "group/minimap pointer-events-none absolute inset-y-0 left-0 z-40 hidden w-18 [@media(pointer:fine)]:block",
        hasPersistentGutter
          ? "opacity-100"
          : "opacity-0 transition-opacity duration-150 hover:opacity-100 focus-within:opacity-100",
      )}
      data-testid="timeline-minimap"
      data-persistent-gutter={hasPersistentGutter ? "true" : "false"}
    >
      <div className="relative h-full w-full select-none">
        <div
          className={cn(
            "absolute top-1/2 left-3 -translate-y-1/2",
            // The strip is width-capped to the side gutter so it never overlays
            // the centered content column; with no usable gutter it goes inert.
            hitStripWidth > 0 ? "pointer-events-auto" : "pointer-events-none",
          )}
          style={{
            height: resolveTimelineMinimapHeightStyle(items.length),
            width: resolveTimelineMinimapInteractiveWidth(hitStripWidth, activeItem !== null),
          }}
        >
          <TimelineMinimapNavigationButton
            direction="previous"
            rowIndex={previousItem?.rowIndex}
            interactive={navigationInteractive}
            onSelect={onSelect}
          />
          <button
            aria-label={`Jump to message: ${activeItem?.userText ?? "User message"}`}
            className="absolute inset-y-0 left-0 w-full cursor-pointer bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/70"
            onBlur={() => setActiveIndex(null)}
            onClick={(event) => {
              if (timelineMinimapEventTargetsPreview(event.target)) {
                return;
              }
              const nextIndex = resolveActiveIndexFromPointer(event);
              const selectedItem = nextIndex === null ? null : (items[nextIndex] ?? null);
              if (selectedItem) {
                onSelect(selectedItem.rowIndex);
              }
              event.currentTarget.blur();
            }}
            onFocus={() => setActiveIndex((current) => current ?? resolvedCurrentIndex ?? 0)}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                moveActiveIndex(1);
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                moveActiveIndex(-1);
              } else if (event.key === "Home") {
                event.preventDefault();
                setActiveIndex(0);
              } else if (event.key === "End") {
                event.preventDefault();
                setActiveIndex(items.length - 1);
              } else if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                if (activeItem) {
                  onSelect(activeItem.rowIndex);
                }
              }
            }}
            onMouseLeave={() => setActiveIndex(null)}
            onMouseMove={updateActiveIndexFromPointer}
            onMouseDown={(event) => {
              if (timelineMinimapEventTargetsPreview(event.target)) {
                return;
              }
              event.preventDefault();
            }}
            type="button"
          >
            <div className="absolute top-0 left-3 h-full w-px bg-border/15" />
            {items.map((item, index) => {
              const top = `${resolveTimelineMinimapTopPercent(index, items.length)}%`;
              const activeDistance =
                resolvedActiveIndex === null ? null : Math.abs(index - resolvedActiveIndex);
              return (
                // Compositor-friendly on purpose: in-view state and the hover
                // fisheye animate constantly (every scroll tick and streaming
                // update flips a band of strips), so the strip animates only
                // transform and opacity. Width tiers are a scale-x on a fixed
                // w-6 box, and the in-view highlight is an opacity-faded bright
                // overlay — never background-color or width, which would force
                // main-thread style/layout/paint at 60fps for each transition.
                <span
                  aria-hidden="true"
                  className={cn(
                    "group/strip pointer-events-none absolute left-0 h-0.5 w-6 origin-left -translate-y-1/2 rounded-full transition-transform duration-150",
                    activeDistance === 0 ? "bg-muted-foreground/75" : "bg-muted-foreground/35",
                    activeDistance === 0
                      ? "scale-x-100"
                      : activeDistance === 1
                        ? "scale-x-[0.667]"
                        : activeDistance === 2
                          ? "scale-x-[0.417]"
                          : "scale-x-[0.333]",
                  )}
                  data-in-view="false"
                  data-minimap-strip
                  key={item.id}
                  ref={(node) => {
                    if (node) {
                      stripMap.set(item.id, node);
                    } else {
                      stripMap.delete(item.id);
                    }
                  }}
                  style={{ top }}
                >
                  <span className="absolute inset-0 rounded-full bg-foreground/90 opacity-0 transition-opacity duration-150 group-data-[in-view=true]/strip:opacity-100" />
                </span>
              );
            })}
            {activeItem ? (
              <span
                className="pointer-events-auto absolute left-8 w-80 cursor-text select-text"
                data-minimap-preview
                onMouseMove={(event) => event.stopPropagation()}
                style={{
                  top: `${activeTopPercent}%`,
                  transform: `translateY(${activeTooltipTranslate})`,
                }}
              >
                <span className="dropdown-glass block rounded-xl p-3 text-left text-popover-foreground shadow-xl shadow-black/25">
                  <span className="block max-w-full overflow-hidden text-ellipsis whitespace-nowrap text-sm font-medium leading-5">
                    {activeItem.userText ?? tx("User message")}
                  </span>
                  {activeItem.assistantText ? (
                    <span
                      className="mt-1 max-h-[3.75rem] overflow-hidden text-muted-foreground text-sm leading-5"
                      style={{
                        display: "-webkit-box",
                        WebkitBoxOrient: "vertical",
                        WebkitLineClamp: 3,
                      }}
                    >
                      {activeItem.assistantText}
                    </span>
                  ) : null}
                </span>
              </span>
            ) : null}
          </button>
          <TimelineMinimapNavigationButton
            direction="next"
            rowIndex={nextItem?.rowIndex}
            interactive={navigationInteractive}
            onSelect={onSelect}
          />
        </div>
      </div>
    </div>
  );
}

const TimelineMinimapNavigationButton = memo(function TimelineMinimapNavigationButton({
  direction,
  rowIndex,
  interactive,
  onSelect,
}: {
  direction: "previous" | "next";
  rowIndex: number | undefined;
  interactive: boolean;
  onSelect: (index: number) => void;
}) {
  const previous = direction === "previous";
  const label = previous ? "Previous turn" : "Next turn";
  const Icon = previous ? ChevronUpIcon : ChevronDownIcon;

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            className={cn(
              "absolute left-1 z-10 inline-flex -translate-x-1/2 opacity-0 transition-opacity duration-150 hover:opacity-100 focus-within:opacity-100",
              interactive ? "pointer-events-auto" : "pointer-events-none",
              previous ? "bottom-[calc(100%+2px)]" : "top-[calc(100%+2px)]",
            )}
          />
        }
      >
        <Button
          aria-label={label}
          disabled={rowIndex === undefined}
          onClick={() => {
            if (rowIndex !== undefined) onSelect(rowIndex);
          }}
          size="icon-micro"
          type="button"
          variant="ghost-muted"
        >
          <Icon className="size-4 text-foreground/90" />
        </Button>
      </TooltipTrigger>
      <TooltipPopup side={previous ? "top" : "bottom"}>{label}</TooltipPopup>
    </Tooltip>
  );
});

// ---------------------------------------------------------------------------
// TimelineRowContent — the actual row component
// ---------------------------------------------------------------------------

type TimelineWorkEntry = Extract<MessagesTimelineRow, { kind: "work" }>["groupedEntries"][number];
type TimelineRow = MessagesTimelineRow;

/** The "New" divider, above the one row where the person's unread messages begin. */
function NewMessagesDividerAbove({ rowId }: { rowId: string }) {
  const { newMessagesRowId } = use(TimelineRowCtx);
  return newMessagesRowId === rowId ? <NewMessagesDivider /> : null;
}

const TimelineRowContent = memo(function TimelineRowContent({ row }: { row: TimelineRow }) {
  const isExpandedToolGroup = row.kind === "work" && row.isExpandedToolGroup;
  const isSubagentGroup = row.kind === "event" && row.projectedItem.item.type === "subagent";
  const isWorkLogRow =
    row.kind === "work" ||
    row.kind === "work-live" ||
    row.kind === "work-toggle" ||
    row.kind === "tool-activity" ||
    row.kind === "limit-hops" ||
    row.kind === "thinking";
  const isExpandedToolGroupHeader =
    (row.kind === "work-toggle" ||
      row.kind === "work-live" ||
      row.kind === "tool-activity" ||
      row.kind === "limit-hops" ||
      row.kind === "thinking") &&
    row.expanded === true;

  return (
    <div
      className={cn(
        // Commentary (non-terminal assistant) rows carry no metadata row, so
        // they sit closer to the work that follows them.
        isWorkLogRow || isSubagentGroup
          ? undefined
          : row.kind === "turn-fold" ||
              row.kind === "turn-fold-end" ||
              row.kind === "working" ||
              row.kind === "history-gap"
            ? "pb-1.5"
            : (row.kind === "message" &&
                  row.message.role === "assistant" &&
                  !row.showAssistantMeta) ||
                row.kind === "worktree-setup" ||
                row.kind === "thread-repositories" ||
                row.kind === "event" ||
                row.kind === "attempt-fold" ||
                row.kind === "html-render"
              ? "pb-2"
              : "pb-4",
        (row.kind === "message" && row.message.role === "assistant") ||
          row.kind === "assistant-meta"
          ? "group/assistant"
          : null,
        row.withinToolActivity ? "ms-3 border-s border-border/60 ps-3" : null,
      )}
      data-timeline-row-id={row.id}
      data-timeline-row-kind={row.kind}
      data-message-id={
        row.kind === "message" || row.kind === "assistant-meta" ? row.message.id : undefined
      }
      data-message-role={row.kind === "message" ? row.message.role : undefined}
    >
      <NewMessagesDividerAbove rowId={row.id} />
      {isWorkLogRow ? (
        <WorkLogBlock
          continues={row.continuesWorkLog}
          layout={
            isExpandedToolGroup
              ? "group-content"
              : isExpandedToolGroupHeader
                ? "group-header"
                : "standalone"
          }
        >
          {row.kind === "work" ? (
            <WorkGroupSection
              anchorKey={row.id}
              groupedEntries={row.groupedEntries}
              isExpandedToolGroup={row.isExpandedToolGroup}
              displayLabel={row.displayLabel}
            />
          ) : null}
          {row.kind === "work-live" ? <LiveWorkEntryTimelineRow row={row} /> : null}
          {row.kind === "work-toggle" ? <WorkGroupToggleTimelineRow row={row} /> : null}
          {row.kind === "tool-activity" ? <ToolActivityTimelineRow row={row} /> : null}
          {row.kind === "limit-hops" ? <LimitHopsRowSlot row={row} /> : null}
          {row.kind === "thinking" ? <ThinkingTimelineRow row={row} /> : null}
        </WorkLogBlock>
      ) : null}
      {row.kind === "history-gap" ? <HistoryGapTimelineRow row={row} /> : null}
      {row.kind === "turn-fold" ? <TurnFoldTimelineRow row={row} /> : null}
      {row.kind === "turn-fold-end" ? <TurnFoldEndTimelineRow row={row} /> : null}
      {row.kind === "attempt-fold" ? <AttemptFoldTimelineRow row={row} /> : null}
      {row.kind === "context-compaction" ? <ContextCompactionTimelineRow row={row} /> : null}
      {row.kind === "message" && row.message.role === "user" ? (
        <ModelChangeDivider messageId={row.message.id} />
      ) : null}
      {row.kind === "message" && row.message.role === "user" ? <UserTimelineRow row={row} /> : null}
      {row.kind === "message" && row.message.role === "assistant" ? (
        <AssistantTimelineRow row={row} />
      ) : null}
      {row.kind === "assistant-meta" ? <AssistantMetaTimelineRow row={row} /> : null}
      {row.kind === "proposed-plan" ? <ProposedPlanTimelineRow row={row} /> : null}
      {row.kind === "html-render" ? <HtmlRenderTimelineRow row={row} /> : null}
      {row.kind === "working" ? <WorkingTimelineRow row={row} /> : null}
      {row.kind === "worktree-setup" ? <WorktreeSetupTimelineRow row={row} /> : null}
      {row.kind === "thread-repositories" ? (
        <ThreadRepositoryEventRows events={row.events} />
      ) : null}
      {row.kind === "event" ? <V2EventTimelineRow row={row} /> : null}
      <RunOnDeviceCardSlot rowId={row.id} />
    </div>
  );
});

function WorktreeSetupTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "worktree-setup" }>;
}) {
  const ctx = use(TimelineRowCtx);
  const terminalId = row.snapshot.setupScript?.terminalId ?? null;
  const openTerminal = ctx.onOpenWorktreeSetupTerminal;
  const onOpenTerminal = useMemo(
    () => (openTerminal && terminalId ? () => openTerminal(terminalId) : null),
    [openTerminal, terminalId],
  );
  return (
    <WorktreeSetupCard
      snapshot={row.snapshot}
      embedded={row.embedded}
      onCancel={row.embedded ? null : ctx.onCancelWorktreeSetup}
      onWorkLocally={
        !row.embedded && row.snapshot.phase === "running" ? ctx.onWorktreeSetupWorkLocally : null
      }
      onOpenTerminal={onOpenTerminal}
    />
  );
}

function ContextCompactionTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "context-compaction" }>;
}) {
  return (
    <div
      role="separator"
      aria-label={row.label}
      className="mx-auto flex w-full max-w-(--chat-content-max-width) items-center gap-3 py-1 text-muted-foreground text-xs"
    >
      <span className="h-px flex-1 bg-border/70" />
      <span
        ref={row.active ? observeVisibleAnimation : undefined}
        className="relative shrink-0 overflow-hidden"
      >
        <span className="flex items-center gap-1.5">
          <Minimize2Icon aria-hidden="true" className="size-3" />
          {row.label}
        </span>
        {row.active ? (
          <ActivityShimmerOverlay>
            <span className="flex items-center gap-1.5">
              <Minimize2Icon aria-hidden="true" className="size-3" />
              {row.label}
            </span>
          </ActivityShimmerOverlay>
        ) : null}
      </span>
      <span className="h-px flex-1 bg-border/70" />
    </div>
  );
}

function UserVideoAttachment({ file }: { readonly file: ChatFileAttachment }) {
  const ctx = use(TimelineRowCtx);
  const asset = useMemo(
    () =>
      file.downloadable === false
        ? null
        : buildAttachmentVideoAsset(ctx.activeThreadEnvironmentId, file),
    [ctx.activeThreadEnvironmentId, file.downloadable, file.id, file.mimeType, file.name],
  );
  const resource = asset?.resource ?? null;
  const assetUrl = useAssetUrlState(ctx.activeThreadEnvironmentId, resource);
  const refreshAssetUrl = useAssetUrlRefresh(ctx.activeThreadEnvironmentId, resource);
  const src = assetUrl._tag === "Success" ? assetUrl.url : (file.previewUrl ?? null);

  if (asset === null && src === null) {
    return (
      <div className="flex aspect-[4/3] w-full items-center justify-center rounded-lg border border-border/80 bg-black px-2 py-3 text-center text-2xs text-white/70">
        {file.name}
      </div>
    );
  }

  return (
    <MediaVideoPlayer
      src={src}
      sourceFailed={
        file.previewUrl === undefined && resource !== null && assetUrl._tag === "Failure"
      }
      label={file.name}
      preload="visible"
      onOpen={() => {
        const preview = buildAttachmentVideoPreview(ctx.activeThreadEnvironmentId, file);
        if (preview) ctx.onImageExpand(preview);
      }}
      className="block aspect-[4/3] w-full"
      videoClassName="aspect-auto size-full rounded-lg border border-border/80"
      stateClassName="aspect-auto min-h-full rounded-lg border border-border/80 bg-black text-white"
      onRetry={asset ? refreshAssetUrl : undefined}
      actionsSource={asset ? { kind: "video", name: file.name, src, asset } : undefined}
    />
  );
}

// Screen readers skim a transcript by heading, so every message announces its
// author as one. The thread title in ChatHeader is an <h2>; headings written
// inside a message are exposed below this level. Visually hidden and excluded
// from selection so sighted users and copied text are unaffected.
const MESSAGE_HEADING_LEVEL = 3;

function MessageAuthorHeading({ children }: { children: string }) {
  return <h3 className="sr-only select-none">{children}</h3>;
}

function ModelChangeDivider({ messageId }: { readonly messageId: MessageId }) {
  const ctx = use(TimelineRowCtx);
  const change = ctx.modelChanges.find((candidate) => candidate.messageId === messageId);
  if (change === undefined) return null;
  return <SameProviderSwitchRow change={change} providerStatuses={ctx.providerStatuses} />;
}

function UserTimelineRow({ row }: { row: Extract<TimelineRow, { kind: "message" }> }) {
  const tx = useTx();
  const projectRouting = useProjectMessageRouting();
  const ctx = use(TimelineRowCtx);
  const { onImageExpand, onFileOpen } = ctx;
  const senderThreadId = row.message.senderThreadId;
  const senderShell = useThreadShell(
    senderThreadId !== undefined && senderThreadId !== projectRouting?.coordinatorThreadId
      ? scopeThreadRef(ctx.activeThreadEnvironmentId, senderThreadId)
      : null,
  );
  const receivingShell = useThreadShell(senderThreadId === undefined ? null : ctx.threadRef);
  const resources = useMemo(
    () => selectMessageImageResources(row.message.attachments),
    [row.message.attachments],
  );
  const previewUrls = useAssetUrls(ctx.activeThreadEnvironmentId, resources);
  const [projectPreviews] = useState(createMessageAttachmentPreviewProjector);
  const messageWithPreviews = useMemo(() => {
    const urlsById = new Map(
      resources.flatMap((resource, index) => {
        const url = previewUrls[index];
        return url ? [[resource.attachmentId, url] as const] : [];
      }),
    );
    return projectPreviews(row.message, (attachment) => urlsById.get(attachment.id));
  }, [previewUrls, projectPreviews, resources, row.message]);
  // The attachment union has an open member, so guards (not literal type
  // comparisons) split it. Unknown types render as inert rows below the files.
  const userImages = useMemo(
    () => (messageWithPreviews.attachments ?? []).filter(isImageAttachment),
    [messageWithPreviews.attachments],
  );
  const userFiles = useMemo(
    () => (row.message.attachments ?? []).filter(isFileAttachment),
    [row.message.attachments],
  );
  const userVideos = userFiles.filter(isVideoAttachment);
  const otherUserFiles = userFiles.filter((file) => !isVideoAttachment(file));
  const unknownAttachments = (row.message.attachments ?? []).filter(
    (attachment) => !isImageAttachment(attachment) && !isFileAttachment(attachment),
  );
  const resolvedContext = useMemo(() => resolveUserMessageContext(row.message), [row.message]);
  const machineNames = useMachineNicknames();
  // A routed reply keeps its IDs in the stored text for the coordinator; people read names.
  const displayedText =
    row.message.createdBy === "user"
      ? routedThreadReplyDisplayText(resolvedContext.text, machineNames)
      : resolvedContext.text;
  const previewImages = useMemo(
    () => userImages.filter((image) => image.name.startsWith("preview-annotation-")),
    [userImages],
  );
  const revertTurnCount = row.revertTurnCount;
  // A file with a chip in the prose needs no standalone row. Media is the exception: the
  // thumbnail is the only way to actually see it, so it shows whether or not it has a chip.
  const chippedAttachmentIds = new Set(
    collectComposerContextReferences(resolvedContext.text).flatMap((occurrence) => {
      const record = asKnownContextRecord(resolvedContext.recordsById.get(occurrence.contextId));
      return record?.kind === "file" || record?.kind === "image" ? [record.attachmentId] : [];
    }),
  );
  const regularImages = userImages.filter((image) => !image.name.startsWith("preview-annotation-"));
  const unchippedFiles = otherUserFiles.filter((file) => !chippedAttachmentIds.has(file.id));
  const annotationRecordIds = useMemo(
    () =>
      resolvedContext.records
        .filter((record) => record.kind === "preview-annotation")
        .map((record) => record.contextId),
    [resolvedContext.records],
  );
  const contextClipboardFragment =
    resolvedContext.records.length === 0
      ? null
      : encodeComposerContextFragment({
          version: 1,
          source: {
            environmentId: ctx.activeThreadEnvironmentId,
            ...(ctx.threadRef ? { threadId: ctx.threadRef.threadId } : {}),
            messageId: row.message.id,
          },
          records: resolvedContext.records,
        });
  // Chips inside the selection copy as their links (data-markdown-copy); the structured
  // fragment rides beside so a paste into a draft brings the payloads along. Only records
  // for chips that are actually inside the selection travel, so copying prose next to an
  // image never starts importing that image somewhere else.
  const onBodyCopyCapture = (event: React.ClipboardEvent<HTMLDivElement>) => {
    if (resolvedContext.records.length === 0 || !event.clipboardData) return;
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed) return;
    const copiedMarkdown: string[] = [];
    for (let index = 0; index < selection.rangeCount; index += 1) {
      const container = document.createElement("div");
      container.appendChild(selection.getRangeAt(index).cloneContents());
      for (const element of container.querySelectorAll("[data-markdown-copy]")) {
        copiedMarkdown.push(element.getAttribute("data-markdown-copy") ?? "");
      }
    }
    const fragment = selectedMessageContextFragment({
      markdown: copiedMarkdown.join("\n"),
      records: resolvedContext.records,
      environmentId: ctx.activeThreadEnvironmentId,
      ...(ctx.threadRef ? { threadId: ctx.threadRef.threadId } : {}),
      messageId: row.message.id,
    });
    if (!fragment) return;
    // Claim the copy: without preventDefault the browser default overwrites the
    // custom MIME type. The default content must then be written back explicitly.
    const payload = chatMarkdownClipboardPayload(selection);
    event.preventDefault();
    event.clipboardData.setData("text/plain", payload?.text ?? selection.toString());
    if (payload) {
      event.clipboardData.setData(
        "text/html",
        encodeComposerContextClipboardHtml(payload.text, fragment, payload.html),
      );
    }
    event.clipboardData.setData(COMPOSER_CONTEXT_CLIPBOARD_MIME, fragment);
  };
  const renderContextReference = useCallback(
    (reference: ChatMarkdownContextReference) => {
      const record = asKnownContextRecord(resolvedContext.recordsById.get(reference.contextId));
      // Structured annotations point at the image record, which in turn points at the persisted
      // attachment. Filename and order are compatibility fallbacks for legacy messages only.
      const annotationImage =
        record?.kind === "preview-annotation"
          ? resolvePreviewAnnotationImage({
              record,
              recordsById: resolvedContext.recordsById,
              userImages,
              previewImages,
              annotationRecordIds,
            })
          : null;
      const attachment =
        record?.kind === "image"
          ? (userImages.find((image) => image.id === record.attachmentId) ?? null)
          : record?.kind === "file"
            ? (userFiles.find((file) => file.id === record.attachmentId) ?? null)
            : null;
      return (
        <UserMessageContextReferenceChip
          reference={reference}
          record={record}
          annotationImage={annotationImage}
          attachment={attachment}
          onExpandImage={(image) => {
            const preview = buildExpandedImagePreview(userImages, image.id);
            if (preview) onImageExpand(preview);
          }}
          onOpenFile={onFileOpen}
          onExpandVideo={(file) => {
            const preview = buildAttachmentVideoPreview(ctx.activeThreadEnvironmentId, file);
            if (preview) onImageExpand(preview);
          }}
        />
      );
    },
    [
      resolvedContext.recordsById,
      userImages,
      userFiles,
      previewImages,
      annotationRecordIds,
      onImageExpand,
      onFileOpen,
      ctx.activeThreadEnvironmentId,
    ],
  );
  const providers = useProviderEntries(ctx.activeThreadEnvironmentId);
  // A request the usage-limit rule resent reads as one line, not a second copy of it.
  const limitNote = limitContinuationNote(row.message, ctx.runs, (selection) =>
    modelLabel(providers.get(selection.instanceId) ?? null, selection.instanceId, selection.model),
  );
  const restartNote = restartContinuationNote(row.message);
  if (restartNote)
    return (
      <p
        className="flex items-center justify-center gap-1.5 text-xs text-muted-foreground"
        role="status"
        title={row.message.text}
        data-restart-continuation
      >
        <RotateCwIcon aria-hidden className="size-3.5" />
        {restartNote}
      </p>
    );
  // The server's own /compact reads as a quiet line, never as the person's bubble.
  const compactionNote = automaticCompactionNote(row.message);
  if (compactionNote)
    return (
      <p
        className="flex items-center justify-center gap-1.5 text-xs text-muted-foreground"
        role="status"
        data-automatic-compaction
      >
        <MinusIcon aria-hidden className="size-3.5" />
        {compactionNote}
      </p>
    );
  if (limitNote)
    return (
      <p
        className="flex items-center justify-center gap-1.5 text-xs text-muted-foreground"
        role="status"
        data-limit-continuation
      >
        <ZapIcon aria-hidden className="size-3.5" />
        {limitNote}
      </p>
    );

  // A fired routine reads as a card in place of the bubble, unless it carries files.
  const routineTaskId =
    row.message.scheduledTaskId !== undefined &&
    (row.message.attachments?.length ?? 0) === 0 &&
    resolvedContext.records.length === 0
      ? row.message.scheduledTaskId
      : null;

  const projectedItemStatus =
    row.projectedItem &&
    row.projectedItem.item.status !== "completed" &&
    row.projectedItem.item.status !== "pending" &&
    row.projectedItem.item.status !== "waiting" ? (
      <div className="me-1 flex items-center gap-1.5">
        <span className="rounded-full border border-destructive/25 bg-destructive/8 px-1.5 py-0.5 text-3xs font-medium text-destructive-foreground">
          {row.projectedItem.item.status}
        </span>
      </div>
    ) : null;
  const relayFrom: RelayedMessageSource | null =
    row.message.createdBy === "agent" &&
    routineTaskId === null &&
    !row.message.routedNote &&
    !resolveUserMessagePresentation(row.message).isAutomation
      ? senderThreadId === undefined
        ? "agent"
        : senderThreadId === projectRouting?.coordinatorThreadId
          ? "coordinator"
          : "thread"
      : null;
  const attachmentBlocks = (
    <>
      {(regularImages.length > 0 || userVideos.length > 0) && (
        <div className="mb-2 grid max-w-[210px] grid-cols-2 gap-2">
          {regularImages.map((image) => (
            <div
              key={image.id}
              className={cn(
                "bg-background/70",
                image.source?.kind === "snap-shot" && image.previewUrl
                  ? cn(SNAP_SHOT_ATTACHMENT_FRAME_CLASS, "col-span-2")
                  : "aspect-[4/3] overflow-hidden rounded-lg border border-border/80",
              )}
            >
              {image.previewUrl ? (
                <button
                  type="button"
                  className="block h-full w-full cursor-zoom-in"
                  aria-label={`Preview ${image.name}`}
                  onClick={() => {
                    const preview = buildExpandedImagePreview(regularImages, image.id);
                    if (!preview) return;
                    ctx.onImageExpand(preview);
                  }}
                >
                  <img
                    src={image.previewUrl}
                    alt={image.name}
                    className="block size-full object-cover"
                  />
                </button>
              ) : (
                <div className="flex min-h-[72px] items-center justify-center px-2 py-3 text-center text-2xs text-muted-foreground">
                  {image.name}
                </div>
              )}
              {image.previewUrl && image.source?.kind === "snap-shot" ? (
                <SnapShotAttachmentDetails source={image.source} />
              ) : null}
            </div>
          ))}
          {userVideos.map((file) => (
            <UserVideoAttachment key={file.id} file={file} />
          ))}
        </div>
      )}
      {unchippedFiles.length > 0 || unknownAttachments.length > 0 ? (
        <div className="mb-2 flex flex-col gap-1">
          {unchippedFiles.map((file) => {
            const fileIdentity = (
              <>
                <PierreEntryIcon pathValue={file.name} kind="file" theme={ctx.resolvedTheme} />
                <span className="min-w-0 flex-1 truncate">{file.name}</span>
              </>
            );
            if (file.downloadable !== false) {
              return (
                <div key={file.id} className="flex min-w-0 items-center gap-1">
                  <button
                    type="button"
                    aria-label={`Preview ${file.name}`}
                    onClick={() => ctx.onFileOpen(file)}
                    className="focus-visible:ring-ring/70 flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md py-1 text-left text-sm hover:underline focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset"
                  >
                    {fileIdentity}
                    <EyeIcon className="size-4 shrink-0" />
                  </button>
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button
                          size="icon-xs"
                          variant="ghost-muted"
                          aria-label={`Download ${file.name}`}
                          onClick={() => ctx.onFileDownload(file)}
                        />
                      }
                    >
                      <DownloadIcon />
                    </TooltipTrigger>
                    <TooltipPopup side="top">
                      {renderRich(tx("Download {name}"), { name: file.name })}
                    </TooltipPopup>
                  </Tooltip>
                </div>
              );
            }

            return (
              <div key={file.id} className="flex min-w-0 items-center gap-2 py-1 text-sm">
                {fileIdentity}
              </div>
            );
          })}
          {unknownAttachments.map((attachment) => (
            <div key={attachment.id} className="flex min-w-0 items-center gap-2 py-1 text-sm">
              <PierreEntryIcon pathValue={attachment.name} kind="file" theme={ctx.resolvedTheme} />
              <span className="min-w-0 flex-1 truncate">{attachment.name}</span>
            </div>
          ))}
        </div>
      ) : null}
    </>
  );

  // Another agent's message (the coordinator's, or another thread's) reads as a
  // quiet relayed note on the left, so the person's own messages stay primary.
  if (relayFrom !== null) {
    const fromCoordinator = relayFrom === "coordinator";
    const addressedToAgent =
      fromCoordinator ||
      (senderThreadId !== undefined &&
        (senderThreadId === ctx.threadRef?.threadId ||
          senderThreadId === receivingShell?.lineage.parentThreadId));
    return (
      <div data-relayed-row="">
        <RelayedMessage
          label={
            fromCoordinator
              ? tx("Message from coordinator")
              : senderShell?.title.trim()
                ? `Message from ${senderShell.title.trim()}`
                : relayFrom === "thread"
                  ? tx("Message from another thread")
                  : tx("Message from another agent")
          }
          source={relayFrom}
          view={
            fromCoordinator && projectRouting
              ? { label: "View coordinator", onOpen: projectRouting.openCoordinator }
              : relayFrom === "thread" && senderThreadId
                ? { label: "View thread", onOpen: () => ctx.onOpenThread(senderThreadId) }
                : null
          }
          createdAt={row.message.createdAt}
          timestampFormat={ctx.timestampFormat}
          original={row.message.text}
          text={resolvedContext.text}
          addressedToAgent={addressedToAgent}
          detail={ctx.timelineDetail}
          renderMarkdown={(part) => (
            <div onCopyCapture={onBodyCopyCapture}>
              <UserMessageBody
                text={part}
                renderContextReference={renderContextReference}
                skills={ctx.skills}
                markdownCwd={ctx.markdownCwd}
                tone="muted"
              />
            </div>
          )}
          attachments={
            regularImages.length > 0 ||
            userVideos.length > 0 ||
            unchippedFiles.length > 0 ||
            unknownAttachments.length > 0
              ? attachmentBlocks
              : undefined
          }
          actions={
            <>
              <UserMessageExecutionOrigin
                message={row.message}
                runs={ctx.runs}
                environmentId={ctx.activeThreadEnvironmentId}
                threadRef={ctx.threadRef}
                onOpenThread={ctx.onOpenThread}
              />
              {typeof revertTurnCount === "number" ? (
                <RevertUserMessageButton turnCount={revertTurnCount} messageId={row.message.id} />
              ) : null}
            </>
          }
        />
        {projectedItemStatus}
      </div>
    );
  }

  return (
    <div className="group flex flex-col items-end gap-1">
      <UserMessageProvenance
        message={row.message}
        runs={ctx.runs}
        environmentId={ctx.activeThreadEnvironmentId}
        threadRef={ctx.threadRef}
        onOpenThread={ctx.onOpenThread}
      />
      {row.message.inputIntent && row.message.inputIntent !== "turn_start" ? (
        <UserMessageIntentMarker intent={row.message.inputIntent} />
      ) : null}
      {routineTaskId !== null ? (
        <div className="w-full">
          <ThreadRoutineRun
            message={row.message}
            taskId={routineTaskId}
            environmentId={ctx.activeThreadEnvironmentId}
            timestampFormat={ctx.timestampFormat}
            cwd={ctx.markdownCwd}
            threadRef={ctx.threadRef}
          />
        </div>
      ) : (
        <div
          data-message-bubble=""
          className="relative max-w-[80%] rounded-2xl bg-message p-3 text-message-foreground"
        >
          <MessageAuthorHeading>
            {row.message.createdBy === "agent"
              ? senderThreadId === projectRouting?.coordinatorThreadId
                ? tx("Coordinator")
                : tx("Agent")
              : tx("You")}
          </MessageAuthorHeading>
          {attachmentBlocks}
          <div onCopyCapture={onBodyCopyCapture}>
            <CollapsibleUserMessageBody
              text={displayedText}
              renderContextReference={renderContextReference}
              skills={ctx.skills}
              markdownCwd={ctx.markdownCwd}
            />
          </div>
        </div>
      )}
      {row.message.routedNote ? (
        <RoutedMessageNoteLine
          note={row.message.routedNote}
          environmentId={ctx.activeThreadEnvironmentId}
          onOpenThread={ctx.onOpenThread}
          onOpenCoordinator={projectRouting?.openCoordinator}
        />
      ) : null}
      {projectedItemStatus}
      <div className="flex w-full max-w-[80%] items-center justify-end gap-2 pe-1 text-xs tabular-nums opacity-0 transition-opacity duration-200 pointer-coarse:opacity-100 focus-within:opacity-100 group-hover:opacity-100">
        <UserMessageExecutionOrigin
          message={row.message}
          runs={ctx.runs}
          environmentId={ctx.activeThreadEnvironmentId}
          threadRef={ctx.threadRef}
          onOpenThread={ctx.onOpenThread}
        />
        <div className="flex shrink-0 items-center gap-2">
          <Tooltip>
            <TooltipTrigger render={<p className="text-muted-foreground text-xs tabular-nums" />}>
              {formatDayAwareTimestamp(row.message.createdAt, ctx.timestampFormat)}
            </TooltipTrigger>
            <TooltipPopup>
              {formatChatTimestampTooltip(row.message.createdAt, ctx.timestampFormat)}
            </TooltipPopup>
          </Tooltip>
          <div className="flex items-center gap-0.5">
            {typeof revertTurnCount === "number" && (
              <RevertUserMessageButton turnCount={revertTurnCount} messageId={row.message.id} />
            )}
            {resolvedContext.text && (
              <MessageCopyButton
                // Structured paste needs the canonical links to retain their positions.
                text={
                  contextClipboardFragment
                    ? displayedText
                    : replaceComposerContextReferences(
                        displayedText,
                        (reference) => reference.label,
                      )
                }
                {...(contextClipboardFragment
                  ? {
                      extraFlavors: { [COMPOSER_CONTEXT_CLIPBOARD_MIME]: contextClipboardFragment },
                    }
                  : {})}
                variant="ghost"
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function UserMessageIntentMarker({
  intent,
}: {
  readonly intent: NonNullable<ChatMessage["inputIntent"]>;
}) {
  const tx = useTx();
  const presentation =
    intent === "queued_turn"
      ? {
          label: "Queued",
          icon: null,
        }
      : intent === "promoted_queued_to_steer"
        ? {
            label: "Steer",
            icon: Redo2Icon,
          }
        : {
            label: "Steer",
            icon: Redo2Icon,
          };
  const IntentIcon = presentation.icon;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <div
            className="me-1 flex items-center justify-end gap-1 text-xs leading-none text-muted-foreground"
            data-user-message-intent={intent}
          />
        }
      >
        {IntentIcon ? <IntentIcon aria-hidden="true" className="size-3" /> : null}
        {presentation.label}
      </TooltipTrigger>
      <TooltipPopup side="top">
        {intent === "queued_turn"
          ? tx("Queued behind the active turn")
          : intent === "promoted_queued_to_steer"
            ? tx("Originally queued, then promoted to steer the active turn")
            : tx("Steered the active turn")}
      </TooltipPopup>
    </Tooltip>
  );
}

export function resolvePreviewAnnotationImage(input: {
  record: Extract<KnownComposerContextRecord, { kind: "preview-annotation" }>;
  recordsById: ReadonlyMap<string, ComposerContextRecord>;
  userImages: ReadonlyArray<ChatImageAttachment>;
  previewImages: ReadonlyArray<ChatImageAttachment>;
  annotationRecordIds: ReadonlyArray<string>;
}): ChatImageAttachment | null {
  const screenshotRecord = input.record.screenshotContextId
    ? asKnownContextRecord(input.recordsById.get(input.record.screenshotContextId))
    : undefined;
  return (
    (screenshotRecord?.kind === "image"
      ? input.userImages.find((image) => image.id === screenshotRecord.attachmentId)
      : undefined) ??
    input.previewImages.find(
      (image) => image.name === `preview-annotation-${input.record.annotationId}.png`,
    ) ??
    input.previewImages[input.annotationRecordIds.indexOf(input.record.contextId)] ??
    null
  );
}

function RevertUserMessageButton({
  turnCount,
  messageId,
}: {
  turnCount: number;
  messageId: MessageId;
}) {
  const tx = useTx();
  const ctx = use(TimelineRowCtx);
  const activity = use(TimelineRowActivityCtx);

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={activity.isRevertingCheckpoint || activity.isWorking}
            onClick={() => ctx.onRevertToTurnCount(turnCount, messageId)}
            aria-label={tx("Edit from here")}
          />
        }
      >
        <Undo2Icon className="size-3" />
      </TooltipTrigger>
      <TooltipPopup side="top">{tx("Edit from here")}</TooltipPopup>
    </Tooltip>
  );
}

/**
 * Hover-revealed wall-clock time with a full-date tooltip — the same metadata
 * presentation as message rows, for work entries and turn folds. The parent
 * carries `group/timeline-row`; hover or focus on an existing control reveals
 * the time without adding a tab stop. Hidden timestamps stay outside the row
 * layout. Visibility changes immediately so leaving flow cannot overlap text
 * during a fade-out. Place it before any trailing disclosure control so
 * revealing the time does not move the chevron.
 */
function TimelineRowTimestamp({
  createdAt,
  timestampFormat,
  className,
  alwaysVisible = false,
}: {
  createdAt: string;
  timestampFormat: TimestampFormat;
  className?: string;
  alwaysVisible?: boolean;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            className={cn(
              "pointer-events-none absolute me-1 shrink-0 whitespace-nowrap rounded-md text-muted-foreground text-xs tabular-nums opacity-0 group-hover/timeline-row:pointer-events-auto group-hover/timeline-row:static group-hover/timeline-row:opacity-100 group-focus-within/timeline-row:pointer-events-auto group-focus-within/timeline-row:static group-focus-within/timeline-row:opacity-100",
              alwaysVisible && "pointer-events-auto static opacity-100",
              className,
            )}
          />
        }
      >
        {formatDayAwareTimestamp(createdAt, timestampFormat)}
      </TooltipTrigger>
      <TooltipPopup>{formatChatTimestampTooltip(createdAt, timestampFormat)}</TooltipPopup>
    </Tooltip>
  );
}

/** Earlier steps of a turn the thread opened inside, still on the server. */
function HistoryGapTimelineRow({ row }: { row: Extract<TimelineRow, { kind: "history-gap" }> }) {
  const tx = useTx();
  const ctx = use(TimelineRowCtx);

  return (
    <div className="flex flex-col gap-1.5">
      <Button
        variant="outline"
        size="xs"
        disabled={row.loading}
        aria-label={tx("Load earlier steps")}
        data-scroll-anchor-ignore
        onClick={() => {
          // Steps load into the turn's fold; open it so they show.
          if (row.expandsFoldRunId !== null) ctx.onToggleTurnFold(row.expandsFoldRunId);
          ctx.onLoadEarlierHistory();
        }}
        className="w-full"
      >
        {row.loading ? tx("Loading earlier steps…") : tx("Load earlier steps")}
      </Button>
      {row.error !== null ? (
        <p role="status" className="text-center text-muted-foreground text-xs">
          {row.error}
        </p>
      ) : null}
    </div>
  );
}

function TurnFoldTimelineRow({ row }: { row: Extract<TimelineRow, { kind: "turn-fold" }> }) {
  const ctx = use(TimelineRowCtx);
  const tx = useTx();
  const wakeParts = row.wake ? splitWakeLabel(row.wake.label) : null;

  return (
    <div className="group/timeline-row relative flex items-center gap-1 border-b border-border/60 pb-2 pe-0.5 pt-1">
      <button
        type="button"
        aria-expanded={row.expanded}
        data-scroll-anchor-ignore
        onClick={() => ctx.onToggleTurnFold(row.runId)}
        className="flex min-w-0 cursor-pointer select-none items-center gap-1 rounded-md px-1 text-sm leading-relaxed text-muted-foreground tabular-nums transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
      >
        {wakeParts ? (
          <span className="flex min-w-0 text-start text-foreground/80" title={row.wake?.label}>
            <span className="min-w-0 truncate">{wakeParts.head}</span>
            {wakeParts.tail ? (
              <span className="shrink-0 whitespace-pre">{wakeParts.tail}</span>
            ) : null}
          </span>
        ) : null}
        {row.wake ? <span aria-hidden>·</span> : null}
        <span className="shrink-0" title={row.activityDetail}>
          {row.label}
          {row.activitySummary ? (
            <span className="text-muted-foreground"> · {row.activitySummary}</span>
          ) : null}
          {row.activityDetail ? <span className="sr-only">. {row.activityDetail}</span> : null}
        </span>
        <FailureCountChips counts={row} />
        <MorphIcon className="size-3.5 shrink-0" icon={row.expanded ? ChevronDown : ChevronRight} />
      </button>
      {row.wake?.childThreadId ? (
        <InlineButton
          className="ms-auto shrink-0"
          aria-label={tx("Open subagent thread")}
          onClick={() => ctx.onOpenThread(row.wake!.childThreadId!)}
        >
          {tx("Open subagent")}
        </InlineButton>
      ) : null}
      <TimelineRowTimestamp
        createdAt={row.createdAt}
        timestampFormat={ctx.timestampFormat}
        className="ms-auto"
      />
    </div>
  );
}

/** The closing edge of an open turn: where its work ends, and a way to fold it from there. */
function TurnFoldEndTimelineRow({ row }: { row: Extract<TimelineRow, { kind: "turn-fold-end" }> }) {
  const tx = useTx();
  const ctx = use(TimelineRowCtx);

  return (
    <div
      className="flex items-center gap-1 border-t border-border/60 pt-1.5 pe-0.5"
      data-turn-fold-end={row.runId}
    >
      <button
        type="button"
        aria-expanded
        data-scroll-anchor-ignore
        onClick={() => ctx.onCollapseTurnFoldFromEnd(row.runId, row.anchorRowId)}
        className="flex cursor-pointer select-none items-center gap-1 rounded-md px-1 text-muted-foreground text-xs leading-relaxed tabular-nums transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
      >
        <ChevronUpIcon aria-hidden className="size-3.5" />
        <span>{renderRich(tx("Collapse · {label}"), { label: row.label })}</span>
      </button>
    </div>
  );
}

function AttemptFoldTimelineRow({ row }: { row: Extract<TimelineRow, { kind: "attempt-fold" }> }) {
  const tx = useTx();
  const ctx = use(TimelineRowCtx);

  return (
    <button
      type="button"
      aria-expanded={row.expanded}
      data-scroll-anchor-ignore
      data-superseded-attempt-id={row.attemptId}
      onClick={() => ctx.onToggleAttemptFold(row.attemptId)}
      className="flex w-full cursor-pointer select-none items-center gap-2 rounded-md border border-border/60 bg-muted/20 px-2.5 py-2 text-left transition-colors hover:bg-muted/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
    >
      <MorphIcon
        className="size-3.5 shrink-0 text-muted-foreground"
        icon={row.expanded ? ChevronDown : ChevronRight}
      />
      <span className="text-xs font-medium text-foreground/80">{row.label}</span>
      <span className="text-2xs text-muted-foreground">{tx("Partial output retained")}</span>
    </button>
  );
}

function AssistantTimelineRow({ row }: { row: Extract<TimelineRow, { kind: "message" }> }) {
  const ctx = use(TimelineRowCtx);
  const messageText = row.message.text;
  const reportMode = ctx.collapseLongReports && ctx.timelineDetail !== "verbose";
  const cited = ctx.citationRequest?.citation.messageId === row.message.id;
  // Once a report is opened in chat (asked for, or shown for a citation) it stays there
  // until "Show less", so a cleared citation never swaps it back to a card mid-read.
  const [inline, setInline] = useState(false);
  if (cited && !inline) setInline(true);
  // A delegated thread's long, finished report reads as an artifact: a card that opens a reader.
  const asReportCard =
    reportMode &&
    !inline &&
    !row.message.streaming &&
    shouldCollapseReport(messageText, { requested: row.reportRequested === true });
  const threadRef = ctx.threadRef;
  const reportProjectId = ctx.reportProjectId;
  const reportSource = useMemo<ReportArtifactSource | null>(
    () =>
      threadRef && reportProjectId
        ? {
            environmentId: threadRef.environmentId,
            projectId: reportProjectId,
            threadId: threadRef.threadId,
          }
        : null,
    [threadRef, reportProjectId],
  );
  const mentionThreads = ctx.mentionThreads;
  const linkedText = useMemo(
    () => linkPlainThreadMentions(messageText, mentionThreads),
    [messageText, mentionThreads],
  );
  const markdown = (
    <ChatMarkdown
      formatDates
      mediaFallback
      text={linkedText}
      cwd={ctx.markdownCwd}
      threadRef={ctx.threadRef ?? undefined}
      isStreaming={Boolean(row.message.streaming)}
      lineBreaks={shouldPreserveAssistantLineBreaks(messageText)}
      skills={ctx.skills}
      headingLevelOffset={MESSAGE_HEADING_LEVEL}
      onUseArtifactTemplate={ctx.onUseArtifactTemplate}
      onImageExpand={ctx.onImageExpand}
      contextFolders={ctx.fileFolders}
    />
  );

  return (
    <>
      <div className="relative min-w-0 px-1 py-0.5">
        <MessageAuthorHeading>Persi</MessageAuthorHeading>
        <AssistantCitationSource
          messageId={row.message.id}
          {...(ctx.threadRef ? { threadRef: ctx.threadRef } : {})}
          itemKey={row.id}
          request={ctx.citationRequest}
          listRef={ctx.listRef}
        >
          {asReportCard ? (
            <ReportArtifact
              createdAt={row.message.createdAt}
              source={reportSource}
              text={messageText}
              fallbackTitle={ctx.reportFallbackTitle}
              onShowInline={() => {
                ctx.onToggleWorkEntry(row.id, false);
                setInline(true);
              }}
              renderMarkdown={(part) => (
                <ChatMarkdown
                  formatDates
                  text={linkPlainThreadMentions(part, mentionThreads)}
                  cwd={ctx.markdownCwd}
                  threadRef={ctx.threadRef ?? undefined}
                  isStreaming={false}
                  skills={ctx.skills}
                  headingLevelOffset={MESSAGE_HEADING_LEVEL}
                  onImageExpand={ctx.onImageExpand}
                />
              )}
              renderAttachments={() => (
                <ArtifactCards
                  threadRef={ctx.threadRef ?? null}
                  cwd={ctx.markdownCwd}
                  text={messageText}
                />
              )}
            >
              {markdown}
            </ReportArtifact>
          ) : (
            <CollapsibleReport
              text={messageText}
              streaming={Boolean(row.message.streaming)}
              enabled={reportMode}
              defaultExpanded={inline}
              forceExpanded={cited}
              onToggle={(expanded) => {
                ctx.onToggleWorkEntry(row.id, !expanded);
                // Folding a report opened from its card returns it to the card.
                if (!expanded && inline) setInline(false);
              }}
            >
              {markdown}
            </CollapsibleReport>
          )}
        </AssistantCitationSource>
        <AssistantChangedFilesSection
          turnSummary={row.assistantTurnDiffSummary}
          turnEditItems={row.turnEditItems}
          turnSubagents={row.turnSubagents}
          turnFailedCount={row.turnFailedCount}
          routeThreadKey={ctx.routeThreadKey}
          resolvedTheme={ctx.resolvedTheme}
          onOpenTurnDiff={ctx.onOpenTurnDiff}
        />
        {row.showAssistantMeta ? (
          <AssistantMessageMeta
            className="mt-1.5"
            projectedItem={row.projectedItem}
            message={row.message}
            showCopyButton={row.showAssistantCopyButton}
            copyStreaming={row.assistantCopyStreaming}
          />
        ) : null}
      </div>
    </>
  );
}

function AssistantForkButton({
  projectedItem,
}: {
  readonly projectedItem: NonNullable<Extract<TimelineRow, { kind: "message" }>["projectedItem"]>;
}) {
  const tx = useTx();
  const ctx = use(TimelineRowCtx);
  const [busy, setBusy] = useState(false);
  const support = useV2ItemSupport({
    environmentId: ctx.activeThreadEnvironmentId,
    sourceThreadId: projectedItem.sourceThreadId,
    sourceItemId: projectedItem.sourceItemId,
  });
  const canFork = canForkProjectedAssistantItem({
    projectedItem,
    capabilities: support.providerSession?.capabilities,
  });

  if (!canFork || projectedItem.item.runId === null) return null;
  const runId = projectedItem.item.runId;

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void ctx
                .onForkFromRun({ sourceThreadId: projectedItem.sourceThreadId, runId })
                .finally(() => setBusy(false));
            }}
            aria-label={tx("Fork from this response")}
          />
        }
      >
        <GitForkIcon className={cn("size-3", busy && "animate-pulse")} />
      </TooltipTrigger>
      <TooltipPopup side="top">{tx("Fork from this response")}</TooltipPopup>
    </Tooltip>
  );
}

function AssistantMetaTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "assistant-meta" }>;
}) {
  return (
    <div className="px-1">
      <AssistantMessageMeta
        className="mt-0.5"
        projectedItem={row.projectedItem}
        message={row.message}
        showCopyButton={row.showAssistantCopyButton}
        copyStreaming={row.assistantCopyStreaming}
        alwaysVisible
      />
    </div>
  );
}

function AssistantMessageMeta({
  className,
  projectedItem,
  message,
  showCopyButton,
  copyStreaming,
  alwaysVisible = false,
}: {
  className?: string;
  projectedItem?: Extract<TimelineRow, { kind: "message" }>["projectedItem"];
  message: ChatMessage;
  showCopyButton: boolean;
  copyStreaming: boolean;
  alwaysVisible?: boolean;
}) {
  const ctx = use(TimelineRowCtx);

  return (
    <div
      className={cn(
        "flex items-center gap-2 text-xs tabular-nums transition-opacity duration-200",
        alwaysVisible
          ? "opacity-100"
          : "opacity-0 pointer-coarse:opacity-100 focus-within:opacity-100 group-hover/assistant:opacity-100",
        className,
      )}
    >
      {projectedItem?.item.type === "assistant_message" ? (
        <AssistantForkButton projectedItem={projectedItem} />
      ) : null}
      {projectedItem && projectedItem.item.status !== "completed" ? (
        <span className="rounded-full border border-border/70 px-1.5 py-0.5 text-3xs text-muted-foreground">
          {projectedItem.item.status}
        </span>
      ) : null}
      <AssistantCopyButton
        message={message}
        showCopyButton={showCopyButton}
        streaming={copyStreaming}
      />
      {!message.streaming && (
        <Tooltip>
          <TooltipTrigger render={<p className="text-muted-foreground text-xs tabular-nums" />}>
            {formatDayAwareTimestamp(message.updatedAt, ctx.timestampFormat)}
          </TooltipTrigger>
          <TooltipPopup>
            {formatChatTimestampTooltip(message.updatedAt, ctx.timestampFormat)}
          </TooltipPopup>
        </Tooltip>
      )}
    </div>
  );
}

function AssistantCopyButton({
  message,
  showCopyButton,
  streaming,
}: {
  message: ChatMessage;
  showCopyButton: boolean;
  streaming: boolean;
}) {
  const assistantCopyState = resolveAssistantMessageCopyState({
    text: message.text ?? null,
    showCopyButton,
    streaming,
  });

  if (!assistantCopyState.visible) {
    return null;
  }

  return <MessageCopyButton text={assistantCopyState.text ?? ""} copyQuotedReply variant="ghost" />;
}

function ProposedPlanTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "proposed-plan" }>;
}) {
  const ctx = use(TimelineRowCtx);

  return (
    <div className="min-w-0 px-1 py-0.5">
      <ProposedPlanCard
        planMarkdown={row.proposedPlan.planMarkdown}
        environmentId={ctx.activeThreadEnvironmentId}
        threadRef={ctx.threadRef ?? undefined}
        cwd={ctx.markdownCwd}
        workspaceRoot={ctx.workspaceRoot}
      />
    </div>
  );
}

function HtmlRenderTimelineRow({ row }: { row: Extract<TimelineRow, { kind: "html-render" }> }) {
  const ctx = use(TimelineRowCtx);

  return (
    <div className="min-w-0 px-1">
      <HtmlRenderFrame
        // A recycled row must not keep another page's frozen frame.
        key={row.htmlRender.attachmentId}
        environmentId={ctx.activeThreadEnvironmentId}
        htmlRender={row.htmlRender}
        threadRef={ctx.threadRef}
        cwd={ctx.markdownCwd}
        replaced={row.replaced === true}
      />
    </div>
  );
}

type V2EventTone = "muted" | "warning" | "danger" | "success";

function v2EventPresentation(item: OrchestrationV2TurnItem): {
  readonly label: string;
  readonly detail: string | null;
  readonly tone: V2EventTone;
  readonly icon: LucideIcon;
} {
  switch (item.type) {
    case "error": {
      const presentation = providerErrorPresentation(item);
      return {
        ...presentation,
        tone:
          item.status === "completed"
            ? "success"
            : item.status === "running" || item.failure.class === "usage_limit"
              ? "warning"
              : "danger",
        icon: CircleAlertIcon,
      };
    }
    case "run_interrupt_request":
      return {
        label: "Interrupt requested",
        detail: item.message,
        tone: "warning",
        icon: CircleAlertIcon,
      };
    case "run_interrupt_result":
      return {
        label: "Run interrupted",
        detail: runInterruptResultDetail(item),
        tone: "danger",
        icon: XIcon,
      };
    case "handoff":
      return {
        label: "Switched model",
        detail:
          item.summary ??
          `${item.fromProviderInstanceIds.join(", ")} → ${item.toProviderInstanceId}`,
        tone: item.status === "failed" ? "danger" : "muted",
        icon: ZapIcon,
      };
    case "fork":
      return {
        label: "Conversation fork",
        detail: `Continues in ${item.targetThreadId}`,
        tone: "muted",
        icon: GitForkIcon,
      };
    case "compaction": {
      const tokenSummary =
        item.beforeTokenCount === undefined && item.afterTokenCount === undefined
          ? null
          : `${item.beforeTokenCount ?? "?"} → ${item.afterTokenCount ?? "?"} tokens`;
      return {
        label: "Context compacted",
        detail: item.summary ?? tokenSummary,
        tone: item.status === "failed" ? "danger" : "muted",
        icon: MinusIcon,
      };
    }
    case "todo_list": {
      const steps = item.steps.map((step) => `${step.status}: ${step.text}`).join("\n");
      return {
        label: "Plan updated",
        detail: [item.explanation, steps].filter(Boolean).join("\n\n") || null,
        tone: item.status === "failed" ? "danger" : "success",
        icon: CheckIcon,
      };
    }
    default:
      return {
        label: item.title?.trim() || item.type.replaceAll("_", " "),
        detail: null,
        tone: item.status === "failed" ? "danger" : "muted",
        icon: WrenchIcon,
      };
  }
}

function V2EventTimelineRow({ row }: { row: Extract<TimelineRow, { kind: "event" }> }) {
  const tx = useTx();
  const ctx = use(TimelineRowCtx);
  const { item, visibility, sourceThreadId } = row.projectedItem;
  const diffLink = useItemDiffLink(row.projectedItem);
  if (item.type === "subagent" && (row.subagents?.length ?? 1) > 1) {
    return <V2SubagentGroup key={row.id} row={row} />;
  }
  if (isAnsweredQuestionItem(item)) {
    return (
      <ThreadDecisionCard
        item={item}
        environmentId={ctx.activeThreadEnvironmentId}
        renderText={(text) => (
          <ChatMarkdown
            text={linkifyQuestionPaths(text)}
            cwd={ctx.markdownCwd}
            threadRef={ctx.threadRef ?? undefined}
            className="text-sm leading-snug text-foreground"
          />
        )}
      />
    );
  }
  if (item.type === "secret_request") {
    return (
      <SecretRequestCard
        environmentId={ctx.activeThreadEnvironmentId}
        item={item}
        visibility={visibility}
      />
    );
  }
  if (item.type === "access_request") {
    return (
      <AccessRequestCard
        item={item}
        visibility={visibility}
        environmentId={ctx.activeThreadEnvironmentId}
        agentLabel={accessAgentLabel(
          ctx.providerStatuses.find(
            (provider) =>
              provider.instanceId ===
              (item.runId === null
                ? ctx.threadProviderInstanceId
                : ctx.runs.find((run) => run.id === item.runId)?.providerInstanceId),
          ),
        )}
      />
    );
  }
  if (isV2LifecycleItem(item)) {
    return (
      <V2LifecycleRow
        environmentId={ctx.activeThreadEnvironmentId}
        item={item}
        resourceSummary={row.resourceSummary}
        createdAt={row.createdAt}
        timestampFormat={ctx.timestampFormat}
        providerStatuses={ctx.providerStatuses}
        runs={ctx.runs}
        onOpenThread={ctx.onOpenThread}
      />
    );
  }
  const presentation = v2EventPresentation(item);
  const Icon = presentation.icon;
  if (item.type === "error") {
    return (
      <details
        className={cn(
          "group rounded-md border",
          presentation.tone === "warning" && "border-warning/25 bg-warning/5",
          presentation.tone === "danger" && "border-destructive/25 bg-destructive/5",
          presentation.tone === "success" && "border-success/20 bg-success/5",
        )}
        data-v2-item-type={item.type}
        data-v2-item-visibility={visibility}
        data-v2-event-disclosure="true"
      >
        <summary className="flex min-w-0 cursor-pointer list-none items-center gap-2 px-2.5 py-1.5 text-xs [&::-webkit-details-marker]:hidden">
          <Icon
            className={cn(
              "size-3.5 shrink-0",
              presentation.tone === "warning" && "text-warning-foreground",
              presentation.tone === "danger" && "text-destructive-foreground",
              presentation.tone === "success" && "text-success-foreground",
            )}
          />
          <span className="shrink-0 font-medium text-foreground/90">{presentation.label}</span>
          {item.status !== "completed" ? (
            <span
              className={cn(
                "shrink-0 rounded-full border px-1.5 py-0.5 text-3xs",
                item.status === "failed"
                  ? "border-destructive/40 text-destructive-foreground"
                  : "border-border/70 text-muted-foreground",
              )}
            >
              {item.status}
            </span>
          ) : null}
          {presentation.detail ? (
            <span className="min-w-0 flex-1 truncate text-muted-foreground">
              {formatDisplayDates(presentation.detail, ctx.timestampFormat)}
            </span>
          ) : null}
          {visibility !== "local" ? (
            <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-3xs text-muted-foreground">
              {visibility === "inherited" ? tx("Inherited") : tx("Synthetic")}
            </span>
          ) : null}
          <ChevronDownIcon className="size-3 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
        </summary>
        <div className="border-t border-border/45 px-3 py-2 ps-8">
          {presentation.detail ? (
            <div className="text-xs leading-relaxed text-muted-foreground">
              <ChatMarkdown
                formatDates
                text={presentation.detail}
                cwd={ctx.markdownCwd}
                threadRef={ctx.threadRef ?? undefined}
                skills={ctx.skills}
                lineBreaks
              />
            </div>
          ) : null}
          {visibility === "inherited" ? (
            <p className="mt-1 font-mono text-3xs text-muted-foreground">
              {renderRich(tx("From {sourceThreadId}"), { sourceThreadId: sourceThreadId })}
            </p>
          ) : null}
          <div className={presentation.detail ? "mt-2" : undefined}>
            <V2ItemInspector
              projectedItem={row.projectedItem}
              environmentId={ctx.activeThreadEnvironmentId}
              cwd={ctx.markdownCwd}
              workspaceRoot={ctx.workspaceRoot}
              onOpenThread={ctx.onOpenThread}
              onRollbackCheckpoint={ctx.onRollbackCheckpoint}
              onImageExpand={ctx.onImageExpand}
              onOpenTurnDiff={diffLink.onOpenTurnDiff}
              subagentDiffTarget={diffLink.subagentDiffTarget}
              diffUnavailableReason={diffLink.diffUnavailableReason}
              providerLabel={diffLink.providerLabel}
              streamsToolOutput={diffLink.streamsToolOutput}
              defaultOpenFileSections={verboseOpenFileSections(ctx.timelineDetail)}
            />
          </div>
        </div>
      </details>
    );
  }
  return (
    <section
      className={cn(
        "rounded-lg border px-3 py-2",
        presentation.tone === "warning" && "border-warning/25 bg-warning/5",
        presentation.tone === "danger" && "border-destructive/25 bg-destructive/5",
        presentation.tone === "success" && "border-success/20 bg-success/5",
        presentation.tone === "muted" && "border-border/60 bg-card/30",
      )}
      data-v2-item-type={item.type}
      data-v2-item-visibility={visibility}
    >
      <div className="flex items-start gap-2.5">
        <Icon
          className={cn(
            "mt-0.5 size-3.5 shrink-0",
            presentation.tone === "warning" && "text-warning-foreground",
            presentation.tone === "danger" && "text-destructive-foreground",
            presentation.tone === "success" && "text-success-foreground",
            presentation.tone === "muted" && "text-muted-foreground",
          )}
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-xs font-medium text-foreground/90">{presentation.label}</span>
            {item.status !== "completed" ? (
              <span
                className={cn(
                  "rounded-full border px-1.5 py-0.5 text-3xs",
                  item.status === "failed"
                    ? "border-destructive/40 text-destructive-foreground"
                    : "border-border/70 text-muted-foreground",
                )}
              >
                {item.status}
              </span>
            ) : null}
            {visibility !== "local" ? (
              <span className="rounded-full bg-muted px-1.5 py-0.5 text-3xs text-muted-foreground">
                {visibility === "inherited" ? tx("Inherited") : tx("Synthetic")}
              </span>
            ) : null}
          </div>
          {presentation.detail ? (
            <div className="mt-1 text-xs leading-relaxed text-muted-foreground">
              <ChatMarkdown
                formatDates
                text={presentation.detail}
                cwd={ctx.markdownCwd}
                threadRef={ctx.threadRef ?? undefined}
                skills={ctx.skills}
                lineBreaks
              />
            </div>
          ) : null}
          {visibility === "inherited" ? (
            <p className="mt-1 font-mono text-3xs text-muted-foreground">
              {renderRich(tx("From {sourceThreadId}"), { sourceThreadId: sourceThreadId })}
            </p>
          ) : null}
          <div className="mt-2">
            <V2ItemInspector
              projectedItem={row.projectedItem}
              environmentId={ctx.activeThreadEnvironmentId}
              cwd={ctx.markdownCwd}
              workspaceRoot={ctx.workspaceRoot}
              onOpenThread={ctx.onOpenThread}
              onRollbackCheckpoint={ctx.onRollbackCheckpoint}
              onImageExpand={ctx.onImageExpand}
              onOpenTurnDiff={diffLink.onOpenTurnDiff}
              subagentDiffTarget={diffLink.subagentDiffTarget}
              diffUnavailableReason={diffLink.diffUnavailableReason}
              providerLabel={diffLink.providerLabel}
              streamsToolOutput={diffLink.streamsToolOutput}
              defaultOpenFileSections={verboseOpenFileSections(ctx.timelineDetail)}
            />
          </div>
        </div>
      </div>
    </section>
  );
}

/**
 * One elapsed span for the whole group: first launch to last settle, ticking
 * while any member works. A settled member without a completion time leaves
 * the end unknown, so the span is withheld rather than cut short.
 */
function subagentGroupTiming(
  agents: ReadonlyArray<{
    status: OrchestrationV2TurnItem["status"];
    startedAt: DateTime.Utc | null;
    completedAt: DateTime.Utc | null;
  }>,
) {
  let startMs: number | null = null;
  let endMs: number | null = null;
  let endUnknown = false;
  for (const agent of agents) {
    if (agent.startedAt) {
      const ms = DateTime.toEpochMillis(agent.startedAt);
      startMs = startMs === null ? ms : Math.min(startMs, ms);
    }
    if (agent.completedAt) {
      const ms = DateTime.toEpochMillis(agent.completedAt);
      endMs = endMs === null ? ms : Math.max(endMs, ms);
    } else {
      endUnknown = true;
    }
  }
  const live = agents.some(
    ({ status }) => status === "pending" || status === "running" || status === "waiting",
  );
  return {
    status: live ? ("running" as const) : ("completed" as const),
    startedAt: startMs === null ? null : new Date(startMs).toISOString(),
    completedAt: live || endUnknown || endMs === null ? null : new Date(endMs).toISOString(),
  };
}

const V2SubagentGroup = memo(function V2SubagentGroup({
  row,
}: {
  row: Extract<TimelineRow, { kind: "event" }>;
}) {
  const ctx = use(TimelineRowCtx);
  const groupId = `subagent-group:${row.id}`;
  // The view state records toggles; verbose starts the group open.
  const opensByDefault = ctx.timelineDetail === "verbose";
  const [toggleState, setToggleState] = useState(() => ({
    opensByDefault,
    toggled: ctx.workGroupViewState.expandedEntries.has(groupId),
  }));
  if (toggleState.opensByDefault !== opensByDefault) {
    setToggleState({ opensByDefault, toggled: false });
  }
  const expanded = toggleState.toggled !== opensByDefault;
  const members = (row.subagents ?? [row.projectedItem]).flatMap(({ item }) =>
    item.type === "subagent" ? [item] : [],
  );
  const liveAgents = useAtomValueWhileShown(
    environmentThreadDetails.threadAtom(
      scopeThreadRef(ctx.activeThreadEnvironmentId, row.projectedItem.item.threadId),
    ),
    undefined,
    (thread) => thread?.projection.subagents,
  );
  const agents = members.map((item) => {
    const live = liveAgents?.find((agent) => agent.id === item.subagentId);
    return {
      item,
      status: live?.status ?? item.status,
      startedAt: live?.startedAt ?? item.startedAt,
      completedAt: live?.completedAt ?? item.completedAt,
    };
  });
  const summary = subagentGroupSummary(agents);
  const label = `${members.length} ${members.length === 1 ? "subagent" : "subagents"}`;
  const statusSummary = summarizeSubagentStatuses(agents.map(({ status }) => status));
  const toggleExpanded = (open: boolean) => {
    ctx.onToggleWorkEntry(row.id, expanded);
    const toggled = open !== opensByDefault;
    if (toggled) ctx.workGroupViewState.expandedEntries.add(groupId);
    else ctx.workGroupViewState.expandedEntries.delete(groupId);
    setToggleState({ opensByDefault, toggled });
  };
  return (
    <WorkLogBlock continues={row.continuesWorkLog}>
      <Collapsible open={expanded} onOpenChange={toggleExpanded} data-subagent-group>
        <CollapsibleTrigger
          aria-label={label}
          aria-description={statusSummary}
          className={cn(
            "flex w-full min-w-0 items-center gap-3 py-2 text-left transition-opacity hover:opacity-100",
            expanded || summary.active
              ? "text-foreground opacity-100"
              : "text-muted-foreground opacity-55",
          )}
        >
          <span className="flex shrink-0 items-center -space-x-1.5" aria-hidden>
            {agents.slice(0, 3).map(({ item, status }) => (
              <SubagentAvatar
                key={item.id}
                driver={item.driver}
                provider={ctx.providerStatuses.find(
                  (provider) => provider.instanceId === item.providerInstanceId,
                )}
                status={agents.length === 1 ? status : undefined}
              />
            ))}
            {agents.length > 3 ? (
              <span className="inline-flex size-6 items-center justify-center rounded-full bg-muted text-3xs font-medium text-muted-foreground ring-2 ring-background">
                +{agents.length - 3}
              </span>
            ) : null}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-xs font-semibold">{label}</span>
            <span
              className={cn(
                "block truncate text-3xs text-muted-foreground",
                summary.active
                  ? "text-info-foreground"
                  : summary.failed && "text-destructive-foreground",
              )}
            >
              {statusSummary}
            </span>
          </span>
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
            <SubagentElapsed agent={subagentGroupTiming(agents)} />
          </span>
          <ChevronDownIcon
            aria-hidden
            className={cn(
              "size-3.5 shrink-0 text-muted-foreground transition-transform",
              expanded && "rotate-180",
            )}
          />
        </CollapsibleTrigger>
        {/* Virtualized rows must settle before disclosure scroll anchoring resumes. */}
        <CollapsiblePanel animate={false}>
          {expanded ? (
            <div className="mt-1 mb-1 rounded-lg border border-border/60 bg-card/30 p-1">
              {members.map((item) => (
                <V2LifecycleRow
                  environmentId={ctx.activeThreadEnvironmentId}
                  key={item.id}
                  item={item}
                  createdAt={row.createdAt}
                  timestampFormat={ctx.timestampFormat}
                  providerStatuses={ctx.providerStatuses}
                  runs={ctx.runs}
                  onOpenThread={ctx.onOpenThread}
                />
              ))}
            </div>
          ) : null}
        </CollapsiblePanel>
      </Collapsible>
    </WorkLogBlock>
  );
});

// ---------------------------------------------------------------------------
// Extracted row sections — own their state / store subscriptions so changes
// re-render only the affected row, not the entire list.
// ---------------------------------------------------------------------------

/** Renders standalone activity or one bounded, virtualized expanded tool group. */
const WorkGroupSection = memo(function WorkGroupSection({
  anchorKey,
  disclosureAnchorKey = anchorKey,
  groupedEntries,
  isExpandedToolGroup,
  displayLabel,
}: {
  anchorKey: string;
  disclosureAnchorKey?: string;
  groupedEntries: Extract<MessagesTimelineRow, { kind: "work" }>["groupedEntries"];
  isExpandedToolGroup: boolean;
  displayLabel?: string | undefined;
}) {
  const tx = useTx();
  const { workspaceRoot, routeThreadKey, onToggleWorkEntry } = use(TimelineRowCtx);
  const onToggleStandaloneEntry = useCallback(
    (collapsed: boolean) => onToggleWorkEntry(disclosureAnchorKey, collapsed),
    [disclosureAnchorKey, onToggleWorkEntry],
  );
  const nonEmptyEntries = useMemo(
    () => groupedEntries.filter((entry) => workEntryIsVisibleInGroup(entry, isExpandedToolGroup)),
    [groupedEntries, isExpandedToolGroup],
  );

  if (nonEmptyEntries.length === 0) return null;
  if (isExpandedToolGroup && nonEmptyEntries.every((entry) => entry.itemType === "reasoning")) {
    return <ReasoningTraceContent entries={nonEmptyEntries} />;
  }
  if (isExpandedToolGroup) {
    return (
      <ExpandedWorkGroupEntries
        key={`${routeThreadKey}:${anchorKey}`}
        anchorKey={anchorKey}
        disclosureAnchorKey={disclosureAnchorKey}
        entries={nonEmptyEntries}
        workspaceRoot={workspaceRoot}
      />
    );
  }

  return (
    <section aria-label={tx("Activity")}>
      {nonEmptyEntries.map((workEntry) => (
        <SimpleWorkEntryRow
          key={workEntry.id}
          workEntry={workEntry}
          workspaceRoot={workspaceRoot}
          displayLabel={displayLabel}
          onToggleEntry={onToggleStandaloneEntry}
        />
      ))}
    </section>
  );
});

function formatWorkingTimer(startIso: string, endIso: string): string | null {
  const startedAtMs = Date.parse(startIso);
  const endedAtMs = Date.parse(endIso);
  if (!Number.isFinite(startedAtMs) || !Number.isFinite(endedAtMs)) {
    return null;
  }

  const elapsedSeconds = Math.max(0, Math.floor((endedAtMs - startedAtMs) / 1000));
  if (elapsedSeconds < 60) {
    return `${elapsedSeconds}s`;
  }

  return formatDuration(elapsedSeconds * 1_000);
}

function formatWorkingTimerNow(startIso: string): string {
  return formatWorkingTimer(startIso, new Date().toISOString()) ?? "0s";
}

/** Frozen while the host is unreachable: a ticking count would imply progress. */
function WorkingTimer({ createdAt, frozen = false }: { createdAt: string; frozen?: boolean }) {
  const textRef = useRef<HTMLSpanElement>(null);
  const initialText = useMemo(
    () => formatWorkingTimerNow(createdAt),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-read only when the timer stops or restarts
    [createdAt, frozen],
  );

  useEffect(() => {
    if (frozen) return;
    const updateText = () => {
      if (textRef.current) {
        textRef.current.textContent = formatWorkingTimerNow(createdAt);
      }
    };
    updateText();
    const id = setInterval(updateText, 1000);
    return () => clearInterval(id);
  }, [createdAt, frozen]);

  return (
    <span ref={textRef} className="tabular-nums" data-working-timer={frozen ? "frozen" : "live"}>
      {initialText}
    </span>
  );
}

// Matches the grouped WorkLog row's min-h-6.
const compactWorkEntryHeight = 24;

function ExpandedWorkGroupEntries({
  anchorKey,
  disclosureAnchorKey,
  entries,
  workspaceRoot,
}: {
  anchorKey: string;
  disclosureAnchorKey: string;
  entries: TimelineWorkEntry[];
  workspaceRoot: string | undefined;
}) {
  const tx = useTx();
  const { workGroupViewState: viewState, onToggleWorkEntry, timelineDetail } = use(TimelineRowCtx);
  const [initialScrollIndex] = useState(() =>
    resolveWorkGroupScrollIndex(entries, viewState.scrollPositions.get(anchorKey)),
  );
  const [restoringPosition, setRestoringPosition] = useState(initialScrollIndex !== undefined);
  const listRef = useRef<LegendListRef>(null);
  const [expandedContentHeight, setExpandedContentHeight] = useState(0);
  const [fades, setFades] = useState({ top: false, bottom: false, viewportHeight: 0 });
  const [appendState, setAppendState] = useState({ entries, follow: false });
  // Capture the pre-change edge once per incoming array, before new layout
  // metrics arrive. Edge/viewport changes never turn a status update into a follow.
  if (appendState.entries !== entries) {
    setAppendState({
      entries,
      follow:
        fades.viewportHeight > 0 &&
        shouldFollowWorkGroupAppend(appendState.entries, entries, fades.bottom ? Infinity : 0),
    });
  }

  const groupView = useMemo(
    () => ({
      state: viewState,
      onToggleEntry: (collapsed: boolean) => onToggleWorkEntry(disclosureAnchorKey, collapsed),
    }),
    [disclosureAnchorKey, onToggleWorkEntry, viewState],
  );
  const updateScrollFades = useCallback(() => {
    const element = listRef.current?.getScrollableNode();
    if (!element) return;
    const distanceFromEnd = element.scrollHeight - element.clientHeight - element.scrollTop;
    const viewportHeight = element.clientHeight;
    const top = element.scrollTop > 1;
    const bottom = distanceFromEnd > 1;
    setFades((previous) =>
      previous.top === top &&
      previous.bottom === bottom &&
      previous.viewportHeight === viewportHeight
        ? previous
        : { top, bottom, viewportHeight },
    );
  }, []);

  const handleScroll = useCallback(() => {
    const state = listRef.current?.getState();
    const position = state && resolveWorkGroupScrollAnchor(state);
    if (position) {
      viewState.scrollPositions.set(anchorKey, {
        entryId: position.rowId,
        offset: position.offsetWithinRow,
      });
    }
    updateScrollFades();
  }, [anchorKey, updateScrollFades, viewState]);

  const handleLoad = useCallback(() => {
    const list = listRef.current;
    const element = list?.getScrollableNode();
    if (initialScrollIndex && list && element) {
      // Bootstrap can report the restored target before the DOM has applied it.
      // Reconcile once at load, before releasing the measured anchor row.
      const offset = Math.max(
        0,
        Math.min(list.getState().scroll, element.scrollHeight - element.clientHeight),
      );
      if (Math.abs(element.scrollTop - offset) > 1) {
        void list.scrollToOffset({ offset, animated: false });
      }
    }
    setRestoringPosition(false);
  }, [initialScrollIndex]);

  useLayoutEffect(() => {
    const element = listRef.current?.getScrollableNode();
    if (!element) return;
    updateScrollFades();
    const observer = new ResizeObserver(updateScrollFades);
    observer.observe(element);
    if (element.firstElementChild) observer.observe(element.firstElementChild);
    return () => observer.disconnect();
  }, [updateScrollFades]);

  const renderEntry = useCallback(
    ({ item }: { item: TimelineWorkEntry }) => (
      <SimpleWorkEntryRow key={item.id} workEntry={item} workspaceRoot={workspaceRoot} />
    ),
    [workspaceRoot],
  );

  const updateExpandedContentHeight = useCallback(() => {
    const state = listRef.current?.getState();
    let height = 0;
    // Verbose opens entries without recording them, so measure every row there.
    const openEntryIds =
      timelineDetail === "verbose" ? entries.map((entry) => entry.id) : viewState.expandedEntries;
    for (const entryId of openEntryIds) {
      if (state?.indexByKey(entryId) === undefined) continue;
      // Each open row adds room for its details, including while scrolled out of view.
      height += Math.max(
        0,
        (state.sizes.get(entryId) ?? compactWorkEntryHeight) - compactWorkEntryHeight,
      );
    }
    setExpandedContentHeight(height);
  }, [entries, timelineDetail, viewState]);

  useLayoutEffect(updateExpandedContentHeight, [entries, updateExpandedContentHeight]);

  return (
    <WorkGroupViewCtx value={groupView}>
      <WorkLogList>
        <LegendList
          ref={listRef}
          data={entries}
          extraData={workspaceRoot}
          keyExtractor={workEntryKey}
          renderItem={renderEntry}
          estimatedItemSize={compactWorkEntryHeight}
          drawDistance={240}
          recycleItems
          {...(initialScrollIndex ? { initialScrollIndex } : {})}
          maintainScrollAtEnd={
            appendState.follow ? { animated: false, on: { dataChange: true } } : false
          }
          maintainScrollAtEndThreshold={1 / Math.max(1, fades.viewportHeight)}
          // Measure the restored row even when an intra-row offset puts its
          // estimated bounds outside the list's small bootstrap render window.
          {...(restoringPosition && initialScrollIndex
            ? { alwaysRender: { indices: [initialScrollIndex.index] } }
            : {})}
          maintainVisibleContentPosition
          onLoad={handleLoad}
          onScroll={handleScroll}
          onLayout={updateScrollFades}
          onItemSizeChanged={updateExpandedContentHeight}
          tabIndex={0}
          role="region"
          aria-label={tx("Tool calls")}
          data-tool-group-scroll
          style={{ maxHeight: `calc(min(18rem, 50dvh) + ${expandedContentHeight}px)` }}
          className={cn(
            "scrollbar-gutter-stable scroll-py-6 overflow-x-hidden rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70",
            getVirtualizedScrollFadeClassName(fades),
          )}
        />
      </WorkLogList>
    </WorkGroupViewCtx>
  );
}

const workEntryKey = (entry: TimelineWorkEntry) => entry.id;

function ActivityShimmerOverlay({ children }: { children: ReactNode }) {
  return (
    <span
      aria-hidden
      className="live-activity-focus pointer-events-none absolute inset-y-0 select-none"
    >
      <span className="live-activity-focus-counter block">
        <span className="live-activity-focus-aligned block text-foreground">{children}</span>
      </span>
    </span>
  );
}

const failedToolIconClassName = "text-tool-error-icon/40";

/** Image icons and the gradient computer-use mark cannot take a currentColor
 *  tint, so failed rows using them get a trailing x instead. */
function toolIconAcceptsTint(
  iconName: WorkEntryIconName,
  toolIcon: ToolActivityIcon | undefined,
): boolean {
  return toolIcon === undefined && iconName !== "computer";
}

function toWholeSecond(ms: number): number {
  return Math.floor(ms / 1000) * 1000;
}

/** Re-renders the caller each second while `enabled`, starting from a fresh reading. */
function useNowMs(enabled: boolean): number {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) return;
    const tick = () => setNowMs(Date.now());
    const first = setTimeout(tick, 0);
    const id = setInterval(tick, 1000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [enabled]);
  return nowMs;
}

/** Counts up from `sinceMs` in place, without re-rendering its row. */
function elapsedSince(sinceMs: number): string {
  return formatActivityDuration(Date.now() - sinceMs);
}

function LiveDuration({ sinceMs }: { sinceMs: number }) {
  const textRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const update = () => {
      if (textRef.current) {
        textRef.current.textContent = elapsedSince(sinceMs);
      }
    };
    update();
    const id = setInterval(update, 1000);
    return () => clearInterval(id);
  }, [sinceMs]);
  return (
    <span ref={textRef} className="tabular-nums">
      {elapsedSince(sinceMs)}
    </span>
  );
}

/**
 * fresh: an event arrived in the last minute. quiet: none since. offline: host
 * unreachable. pending: no turn item of the run is loaded yet, so nothing to vouch for.
 */
type LiveState = "fresh" | "quiet" | "offline" | "pending";

function LiveStateDot({ state }: { state: LiveState }) {
  return (
    <span
      aria-hidden
      ref={state === "fresh" ? observeVisibleAnimation : undefined}
      data-live-dot={state}
      className={cn(
        "relative top-px inline-flex size-1.5 shrink-0 self-center rounded-full",
        state === "fresh"
          ? "live-dot-pulse bg-success"
          : state === "quiet"
            ? "bg-warning"
            : "bg-muted-foreground/50",
      )}
    />
  );
}

/**
 * Opens the run of tool calls a group header stands for. Its words join the
 * header's own text, so the button's name keeps the live step and its time.
 */
export function toolGroupActionLabel(count: number, expanded: boolean): string {
  return `${expanded ? "hide" : "show"} ${count > 1 ? `these ${count} tool calls` : "tool call details"}`;
}

function ToolGroupDisclosure({ count, expanded }: { count: number; expanded: boolean }) {
  return (
    <span className="flex shrink-0 items-center gap-0.5 text-xs text-muted-foreground group-hover/live-work:text-foreground">
      {count > 1 ? (
        <span className="tabular-nums" aria-hidden>
          {toolCallCountLabel(count)}
        </span>
      ) : null}
      <span className="sr-only">{toolGroupActionLabel(count, expanded)}</span>
      <MorphIcon className="size-3.5" icon={expanded ? ChevronDown : ChevronRight} />
    </span>
  );
}

function WorkingTimelineRow({ row }: { row: Extract<TimelineRow, { kind: "working" }> }) {
  const tx = useTx();
  const {
    isCompacting,
    isPreparingWorktree,
    backgroundWorktreeSetup,
    runHealth,
    onStopStalledRun,
    onContinueStalledRun,
    workingPlan,
    activeHost,
  } = use(TimelineRowActivityCtx);
  const { lastActivityMs } = use(LiveSignalCtx);
  const nowMs = useNowMs(lastActivityMs !== null);
  const liveState: LiveState =
    activeHost !== null && !activeHost.connected
      ? "offline"
      : lastActivityMs === null
        ? "pending"
        : isQuiet(lastActivityMs, nowMs)
          ? "quiet"
          : "fresh";
  const step = isPreparingWorktree || isCompacting ? null : workingStepLabel(workingPlan);
  // One span for every label so the setup-to-working handoff swaps text in
  // place instead of remounting the row.
  const shimmer = isPreparingWorktree || isCompacting;
  const label = isPreparingWorktree ? (
    "Setting up worktree…"
  ) : isCompacting ? (
    <CompactingLabel />
  ) : row.createdAt ? (
    <>
      {renderRich(tx("Working for {workingTimer}"), {
        workingTimer: <WorkingTimer createdAt={row.createdAt} frozen={liveState === "offline"} />,
      })}
    </>
  ) : (
    "Working..."
  );
  return (
    <div className="border-b border-border/60 pb-2 pt-1" data-live-state={liveState}>
      <div className="flex h-6 min-w-0 items-baseline gap-2 px-1 text-sm leading-relaxed text-muted-foreground tabular-nums">
        {shimmer ? null : <LiveStateDot state={liveState} />}
        <span
          ref={shimmer ? observeVisibleAnimation : undefined}
          className="relative shrink-0 overflow-hidden whitespace-nowrap"
        >
          {label}
          {shimmer ? <ActivityShimmerOverlay>{label}</ActivityShimmerOverlay> : null}
        </span>
        {step ? (
          <span className="min-w-0 truncate text-foreground/75" data-working-step title={step}>
            · {step}
          </span>
        ) : null}
        {activeHost !== null && !shimmer ? (
          <span className="min-w-0 shrink truncate" data-working-host>
            · {activeHost.label}
            {activeHost.connected ? null : tx(" offline, status may be stale")}
          </span>
        ) : null}
        {backgroundWorktreeSetup ? (
          <BackgroundWorktreeSetupChip snapshot={backgroundWorktreeSetup} />
        ) : null}
        {isPreparingWorktree || isCompacting ? null : (
          <RunHealthNote
            health={runHealth}
            onStop={onStopStalledRun}
            onContinue={onContinueStalledRun}
          />
        )}
      </div>
    </div>
  );
}

function formatQuietDuration(ms: number): string {
  const minutes = Math.max(1, Math.floor(ms / 60_000));
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

/**
 * A quiet chip saying what a long turn waits on ("Waiting on <thread> · 22m",
 * the thread linked) or that it went quiet for longer than its work explains
 * ("No activity 22m"), with Continue and Stop behind one overflow button.
 */
function RunHealthNote(props: {
  health: RunHealth | null;
  onStop: (() => void) | undefined;
  onContinue: (() => void) | undefined;
}) {
  const tx = useTx();
  const { health } = props;
  const ctx = use(TimelineRowCtx);
  if (health === null || health.state === "working") return null;
  if (health.state === "waiting") {
    if (health.waitingMs < 60_000) return null;
    const waitThreadId = health.waitThreadId;
    return (
      <span
        className="inline-flex min-w-0 items-center gap-1 self-center rounded-full border border-border/70 px-2 text-xs leading-5 text-muted-foreground"
        data-run-health="waiting"
      >
        <span className="shrink-0">{tx("Waiting on")}</span>
        {waitThreadId ? (
          <button
            type="button"
            className="min-w-0 truncate text-foreground/80 underline-offset-2 hover:underline"
            onClick={() => ctx.onOpenThread(waitThreadId as OrchestrationV2TurnItem["threadId"])}
          >
            {health.label}
          </button>
        ) : (
          <span className="min-w-0 truncate">{health.label}</span>
        )}
        <span className="shrink-0">· {formatQuietDuration(health.waitingMs)}</span>
      </span>
    );
  }
  const hasActions = props.onStop !== undefined || props.onContinue !== undefined;
  return (
    <span
      className="inline-flex min-w-0 items-center gap-1 self-center rounded-full border border-border/70 px-2 text-xs leading-5 text-muted-foreground"
      data-run-health="stalled"
    >
      <span
        className="min-w-0 truncate"
        title={health.label === null ? undefined : `Last in flight: ${health.label}`}
      >
        {renderRich(tx("No activity {value}"), { value: formatQuietDuration(health.idleMs) })}
      </span>
      {hasActions ? (
        <Menu>
          <MenuTrigger
            className="-me-1 inline-flex size-4 shrink-0 items-center justify-center rounded-full hover:bg-accent hover:text-foreground"
            aria-label={tx("Quiet run actions")}
            render={<button type="button" />}
          >
            <MoreHorizontalIcon aria-hidden className="size-3.5" />
          </MenuTrigger>
          <MenuPopup align="end" className="min-w-44">
            {props.onContinue ? (
              <MenuItem onClick={props.onContinue}>
                <RotateCcwIcon aria-hidden className="size-3.5" />
                {tx("Continue")}
              </MenuItem>
            ) : null}
            {props.onStop ? (
              <MenuItem onClick={props.onStop}>
                <SquareIcon aria-hidden className="size-3.5" />
                {tx("Stop")}
              </MenuItem>
            ) : null}
          </MenuPopup>
        </Menu>
      ) : null}
    </span>
  );
}

/**
 * Trailing chip in the working header while a setup script still runs after
 * the agent started. Opens the stage list and live output in a popover; the
 * chip leaves with the script, so nothing lingers in the timeline.
 */
function BackgroundWorktreeSetupChip({ snapshot }: { snapshot: WorktreeSetupSnapshot }) {
  const ctx = use(TimelineRowCtx);
  const terminalId = snapshot.setupScript?.terminalId ?? null;
  const openTerminal = ctx.onOpenWorktreeSetupTerminal;
  const onOpenTerminal = useMemo(
    () => (openTerminal && terminalId ? () => openTerminal(terminalId) : null),
    [openTerminal, terminalId],
  );
  const scriptName = snapshot.setupScript?.name ?? "Setup script";
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            variant="outline"
            size="micro"
            className="ml-auto min-w-0 shrink-0"
            aria-label={`${scriptName} is still running. Show setup progress.`}
          />
        }
      >
        <Spinner className="size-3 shrink-0" />
        <span className="truncate">{scriptName}</span>
      </PopoverTrigger>
      <PopoverPopup side="bottom" align="end" width="lg" padding="compact">
        <WorktreeSetupCard
          snapshot={snapshot}
          embedded
          onCancel={null}
          onWorkLocally={null}
          onOpenTerminal={onOpenTerminal}
        />
      </PopoverPopup>
    </Popover>
  );
}

function CompactingLabel() {
  const tx = useTx();
  return (
    <span className="inline-flex items-center gap-1.5">
      <Minimize2Icon aria-hidden="true" className="size-3" />
      {tx("Compacting…")}
    </span>
  );
}

function ThinkingTimelineRow({ row }: { row: Extract<TimelineRow, { kind: "thinking" }> }) {
  const tx = useTx();
  const ctx = use(TimelineRowCtx);
  const { isCompacting, isPreparingWorktree, runHealth } = use(TimelineRowActivityCtx);
  const { lastActivityMs, phaseStartedMs, hostOffline } = use(LiveSignalCtx);
  const nowMs = useNowMs(lastActivityMs !== null && !hostOffline);
  // Reserve the activity row during setup so the handoff keeps the same height.
  if (isPreparingWorktree || isCompacting) return <WorkLogRow label="" />;
  const awaitingPerson = runHealth?.state === "waiting" && runHealth.awaitingPerson !== undefined;
  // "Thinking" is only claimed while events keep arriving; after a quiet
  // minute the row says what the app knows: nothing new has come in.
  const quiet = !awaitingPerson && (hostOffline || isQuiet(lastActivityMs, nowMs));
  const quietMs = quietForMs(lastActivityMs, nowMs);
  const activity = (
    <LiveActivityRow
      thinking={LIVE_THINKING_SCOPE}
      label={
        awaitingPerson
          ? `Waiting for ${runHealth.label}`
          : quiet
            ? tx("No new events")
            : tx("Thinking")
      }
      iconName={awaitingPerson ? "message-circle" : quiet ? "clock" : "thinking"}
      active={!quiet && !awaitingPerson}
      shimmer
      liveState={quiet ? "quiet" : "fresh"}
      trailing={
        phaseStartedMs !== null && !awaitingPerson && !hostOffline ? (
          <span className="shrink-0 text-xs text-muted-foreground" data-live-elapsed>
            {quiet && quietMs !== null ? (
              `for ${formatActivityDuration(quietMs)}`
            ) : (
              <LiveDuration sinceMs={phaseStartedMs} />
            )}
          </span>
        ) : null
      }
    />
  );
  const { groupId } = row;
  if (groupId === undefined) return activity;
  return (
    <button
      type="button"
      className="group/live-work flex min-h-6 w-full max-w-full cursor-pointer items-center gap-1.5 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
      aria-expanded={row.expanded === true}
      onClick={() => ctx.onToggleWorkGroup(groupId, row.id)}
    >
      {activity}
      <ToolGroupDisclosure count={row.groupCount ?? 0} expanded={row.expanded === true} />
    </button>
  );
}

function LiveActivityRow({
  thinking,
  ...props
}: ComponentProps<typeof LiveActivityRowBody> & { thinking?: ThinkingMarkScope }) {
  const row = <LiveActivityRowBody {...props} />;
  return thinking ? <ThinkingMarkScopeCtx value={thinking}>{row}</ThinkingMarkScopeCtx> : row;
}

function LiveActivityRowBody({
  label,
  iconName,
  toolIcon,
  failed = false,
  active = false,
  shimmer = false,
  liveState,
  trailing,
}: {
  label: ReactNode;
  iconName?: WorkEntryIconName;
  toolIcon?: ToolActivityIcon | undefined;
  failed?: boolean;
  active?: boolean;
  shimmer?: boolean;
  liveState?: LiveState;
  /** Elapsed time; stays outside the shimmer so it reads steadily. */
  trailing?: ReactNode;
}) {
  const animated = active && !failed;
  const showShimmer = animated && shimmer;
  return (
    <div
      className="flex min-h-6 max-w-full min-w-0 items-center gap-2"
      data-live-activity={liveState}
    >
      <div
        ref={animated ? observeVisibleAnimation : undefined}
        className="relative min-h-6 w-fit max-w-full min-w-0 overflow-hidden rounded-md text-sm leading-relaxed"
      >
        <LiveActivityContent
          label={label}
          iconName={iconName}
          toolIcon={toolIcon}
          failed={failed}
          announceFailure={failed}
          active={animated && !shimmer}
        />
        {showShimmer ? (
          <ActivityShimmerOverlay>
            <LiveActivityContent
              label={label}
              iconName={iconName}
              toolIcon={toolIcon}
              highlighted
            />
          </ActivityShimmerOverlay>
        ) : null}
      </div>
      {trailing}
    </div>
  );
}

function LiveActivityContent({
  label,
  iconName,
  toolIcon,
  failed = false,
  announceFailure = false,
  active = false,
  highlighted = false,
}: {
  label: ReactNode;
  iconName: WorkEntryIconName | undefined;
  toolIcon?: ToolActivityIcon | undefined;
  failed?: boolean;
  announceFailure?: boolean;
  active?: boolean;
  highlighted?: boolean;
}) {
  const tx = useTx();
  const showTrailingFailureMark =
    failed && iconName !== undefined && !toolIconAcceptsTint(iconName, toolIcon);

  return (
    <WorkLogRow
      icon={
        iconName ? (
          <span
            className={cn(
              "flex size-4 items-center justify-center",
              failed
                ? failedToolIconClassName
                : highlighted
                  ? "text-foreground"
                  : "text-icon-muted",
            )}
            role={announceFailure ? "img" : undefined}
            aria-label={announceFailure ? tx("Tool call failed") : undefined}
          >
            <ToolActivityIconView
              icon={toolIcon}
              fallbackName={iconName}
              className="block size-4 shrink-0 stroke-2"
              muted={!highlighted}
            />
          </span>
        ) : null
      }
      label={
        <span
          className={cn(
            "block truncate",
            highlighted && "text-foreground",
            active && "live-tool-shine",
          )}
        >
          {label}
        </span>
      }
      trailing={
        showTrailingFailureMark ? (
          <XIcon aria-hidden className={cn("size-3 shrink-0", failedToolIconClassName)} />
        ) : null
      }
    />
  );
}

function LiveWorkEntryTimelineRow({ row }: { row: Extract<TimelineRow, { kind: "work-live" }> }) {
  const tx = useTx();
  const ctx = use(TimelineRowCtx);
  const questionHeading = row.entry.questionAnswer
    ? getQuestionTextPreview(row.entry.questionAnswer)
    : "";
  const label =
    questionHeading ||
    toolActivitySummary(
      row.entry,
      liveWorkEntryLabel(row.entry, ctx.workspaceRoot, row.active),
      row.active,
    );
  const failureKind = timelineEntryFailureKind(row.entry);
  const failed = failureKind === "failed" || failureKind === "possible";
  const callCount = row.groupedEntries.filter(workLogEntryIsToolLike).length;
  // An unreachable host sends no events: nothing here may look like progress.
  const { lastActivityMs, phaseStartedMs, hostOffline } = use(LiveSignalCtx);
  const live = row.active && !failed && !hostOffline;
  const stepRunning = live && workEntryIsActiveTurnActivity(row.entry);
  const stepStartedAtMs = stepRunning ? liveStepStartedAtMs(row.entry) : null;
  // Between calls the row keeps the last call; what follows it is the model's
  // turn, said only as far as events show it.
  const betweenCalls = live && !stepRunning && lastActivityMs !== null && phaseStartedMs !== null;
  const nowMs = useNowMs(betweenCalls);
  const quiet = betweenCalls && isQuiet(lastActivityMs, nowMs);
  const quietMs = quietForMs(lastActivityMs, nowMs);

  return (
    <button
      type="button"
      className="group/live-work flex min-h-6 w-full max-w-full cursor-pointer items-center gap-1.5 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
      aria-expanded={row.expanded}
      data-tool-group-header="live"
      onClick={() => ctx.onToggleWorkGroup(row.groupId, row.id)}
    >
      <LiveActivityRow
        thinking={{ runId: row.entry.runId ?? null, streaming: live && !quiet }}
        liveState={quiet ? "quiet" : "fresh"}
        trailing={
          stepStartedAtMs !== null ? (
            <span className="shrink-0 text-xs text-muted-foreground" data-live-elapsed>
              <LiveDuration sinceMs={stepStartedAtMs} />
            </span>
          ) : betweenCalls ? (
            <span
              className={cn(
                "shrink-0 text-xs",
                quiet ? "text-warning-foreground" : "text-muted-foreground",
              )}
              data-live-elapsed
            >
              {quiet && quietMs !== null ? (
                `No new events for ${formatActivityDuration(quietMs)}`
              ) : (
                <>
                  {renderRich(tx("Thinking {liveDuration}"), {
                    liveDuration: <LiveDuration sinceMs={phaseStartedMs ?? lastActivityMs ?? 0} />,
                  })}
                </>
              )}
            </span>
          ) : null
        }
        label={
          row.entry.questionAnswer && hasQuestionAnswer(row.entry.questionAnswer) ? (
            <span className="flex min-w-0 gap-1.5">
              <span className="min-w-0 truncate">{label}</span>
              <span className="min-w-0 truncate text-foreground">
                {getQuestionAnswerPreview(
                  row.entry.questionAnswer,
                  row.entry.structuredPayload?.type === "user_input_request"
                    ? row.entry.structuredPayload.questions
                    : undefined,
                )}
              </span>
            </span>
          ) : row.entry.itemType === "reasoning" ? (
            <ReasoningPreviewMarkdown
              text={row.entry.detail ?? label}
              fallback={row.active ? "Thinking" : thoughtLabel(row.entry.structuredPayload)}
            />
          ) : (
            label
          )
        }
        iconName={workEntryIconName(row.entry)}
        toolIcon={row.entry.toolIcon ?? row.entry.toolSource?.icon}
        failed={failed}
        active={live && !quiet}
      />
      <ToolGroupDisclosure count={callCount} expanded={row.expanded} />
    </button>
  );
}

function toolGroupSummaryIconName(
  kind: Extract<TimelineRow, { kind: "work-toggle" }>["summaryKind"],
): WorkEntryIconName {
  switch (kind) {
    case "pull-request":
    case "link-pr":
    case "unlink-pr":
    case "list-prs":
    case "watch-pr":
    case "unwatch-pr":
      return "pull-request";
    case "read":
      return "eye";
    case "edit":
      return "square-pen";
    case "command":
      return "terminal";
    case "thread-create":
      return "studio-code";
    case "browser":
      return "browser";
    case "device":
      return "device";
    case "search":
      return "globe";
    case "code-search":
      return "search";
    case "other":
      return "wrench";
    case "dynamic-tool":
      return "hammer";
    case "reasoning":
      return "thinking";
    case "agent-tool":
      return "bot";
    case "tone-tool":
      return "zap";
    case "update":
    case "mixed":
      return "hammer";
  }
}

function WorkGroupToggleTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "work-toggle" }>;
}) {
  const ctx = use(TimelineRowCtx);
  return (
    <ThinkingMarkScopeCtx value={{ runId: row.runId ?? null, streaming: false }}>
      <WorkGroupHeader
        label={row.summary}
        iconName={
          row.summaryToolIcon ?? row.toolSurface ?? toolGroupSummaryIconName(row.summaryKind)
        }
        toolIcon={row.toolIcon}
        failed={row.hasFailure}
        failures={row}
        expanded={row.expanded}
        toolCount={row.toolCount}
        createdAt={row.createdAt}
        timestampFormat={ctx.timestampFormat}
        onToggle={() => ctx.onToggleWorkGroup(row.groupId, row.id)}
      />
    </ThinkingMarkScopeCtx>
  );
}

function LimitHopsRowSlot({ row }: { row: Extract<TimelineRow, { kind: "limit-hops" }> }) {
  const ctx = use(TimelineRowCtx);
  return (
    <LimitHopsTimelineRow
      row={row}
      runs={ctx.runs}
      environmentId={ctx.activeThreadEnvironmentId}
      onToggle={() => ctx.onToggleWorkGroup(row.groupId, row.id)}
      timestamp={
        <TimelineRowTimestamp createdAt={row.createdAt} timestampFormat={ctx.timestampFormat} />
      }
    />
  );
}

function ToolActivityTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "tool-activity" }>;
}) {
  const tx = useTx();
  const ctx = use(TimelineRowCtx);
  const title = `Used ${row.toolCount} ${row.toolCount === 1 ? "tool" : "tools"}`;
  const details = [
    ...row.categories.map((category) => category.label),
    ...(row.noteCount > 0 ? [`${row.noteCount} ${row.noteCount === 1 ? "note" : "notes"}`] : []),
    ...failureCountTexts(row),
  ].join(", ");
  return (
    <WorkLogButton
      aria-label={`${title}: ${details}, ${toolGroupActionLabel(row.toolCount, row.expanded)}`}
      aria-expanded={row.expanded}
      data-tool-activity={row.groupId}
      onClick={() => ctx.onToggleWorkGroup(row.groupId, row.id)}
      icon={
        <ToolActivityIconView
          icon={undefined}
          fallbackName="wrench"
          className="size-4 shrink-0 stroke-2 text-icon-muted"
          muted
        />
      }
      label={
        <span className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 text-foreground/85">{title}</span>
          <span className="flex min-w-0 items-center gap-2.5 truncate text-muted-foreground">
            {row.categories.map((category) => (
              <span key={category.label} className="inline-flex shrink-0 items-center gap-1">
                <ToolActivityIconView
                  icon={undefined}
                  fallbackName={toolGroupSummaryIconName(category.kind)}
                  className="size-3.5 shrink-0 text-icon-muted"
                  muted
                />
                {category.label}
              </span>
            ))}
            {row.noteCount > 0 ? (
              <span className="shrink-0 text-muted-foreground">
                {row.noteCount} {row.noteCount === 1 ? tx("note") : tx("notes")}
              </span>
            ) : null}
          </span>
          <FailureCountChips counts={row} />
        </span>
      }
      trailing={
        <span className="flex shrink-0 items-center gap-1">
          <TimelineRowTimestamp createdAt={row.createdAt} timestampFormat={ctx.timestampFormat} />
          <MorphIcon
            className="size-3.5 text-muted-foreground"
            icon={row.expanded ? ChevronDown : ChevronRight}
          />
        </span>
      }
    />
  );
}

/** "N failed" at full strength, then faint "N possible failures" and "N declined" (AC-10). */
function FailureCountChips({ counts }: { counts: ToolFailureCounts }) {
  const labels = toolFailureCountLabels(counts);
  if (labels.failed === null && labels.faint.length === 0) return null;
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5" data-failure-counts>
      {labels.failed ? (
        <span className="text-tool-error-icon" data-failed-count>
          {labels.failed}
        </span>
      ) : null}
      {labels.faint.map((label) => (
        <span key={label} className="text-muted-foreground" data-faint-count>
          {label}
        </span>
      ))}
    </span>
  );
}

function failureCountTexts(counts: ToolFailureCounts): string[] {
  const labels = toolFailureCountLabels(counts);
  return [...(labels.failed ? [labels.failed] : []), ...labels.faint];
}

function WorkGroupHeader(props: {
  label: string;
  iconName: WorkEntryIconName;
  toolIcon?: ToolActivityIcon | undefined;
  failed?: boolean | undefined;
  /** Over every call in the group, not only the final one. */
  failures?: ToolFailureCounts | undefined;
  active?: boolean | undefined;
  expanded: boolean;
  toolCount: number;
  createdAt: string;
  timestampFormat: TimestampFormat;
  onToggle: () => void;
}) {
  const action = toolGroupActionLabel(props.toolCount, props.expanded);
  const failureTexts = props.failures ? failureCountTexts(props.failures) : [];
  return (
    <WorkLogButton
      ref={props.active && !props.failed ? observeVisibleAnimation : undefined}
      aria-label={`${props.label}${props.failed ? ", tool call failed" : ""}${failureTexts.length > 0 ? `, ${failureTexts.join(", ")}` : ""}, ${action}`}
      data-tool-group-header="settled"
      aria-expanded={props.expanded}
      onClick={props.onToggle}
      icon={
        <ToolActivityIconView
          icon={props.toolIcon}
          fallbackName={props.iconName}
          className="size-4 shrink-0 stroke-2 text-icon-muted"
          muted
        />
      }
      label={
        <span
          className={cn("block truncate", props.active && !props.failed && "live-tool-shine")}
          title={props.label}
        >
          {props.label}
        </span>
      }
      trailing={
        <span className="flex shrink-0 items-center gap-1">
          {props.failures ? <FailureCountChips counts={props.failures} /> : null}
          <TimelineRowTimestamp
            createdAt={props.createdAt}
            timestampFormat={props.timestampFormat}
          />
          {props.toolCount > 1 ? (
            <span className="text-xs tabular-nums text-muted-foreground" aria-hidden>
              {toolCallCountLabel(props.toolCount)}
            </span>
          ) : null}
          <MorphIcon
            className="size-3.5 text-muted-foreground"
            icon={props.expanded ? ChevronDown : ChevronRight}
          />
        </span>
      }
    />
  );
}

/** Subscribes directly to the UI state store for expand/collapse state,
 *  so toggling re-renders only this component — not the entire list. */
const AssistantChangedFilesSection = memo(function AssistantChangedFilesSection({
  turnSummary,
  turnEditItems,
  turnSubagents,
  turnFailedCount,
  routeThreadKey,
  resolvedTheme,
  onOpenTurnDiff,
}: {
  turnSummary: TurnDiffSummary | undefined;
  turnEditItems: ReadonlyArray<OrchestrationV2TurnItem> | undefined;
  turnSubagents: ReadonlyArray<TurnSubagentReference> | undefined;
  turnFailedCount: number | undefined;
  routeThreadKey: string;
  resolvedTheme: "light" | "dark";
  displayThreadKey?: string;
  onOpenTurnDiff: OpenTurnDiffHandler;
}) {
  if (!turnSummary) return null;
  const checkpointFiles = turnSummary.files;
  if (checkpointFiles.length === 0) return null;

  return (
    <AssistantChangedFilesSectionInner
      turnSummary={turnSummary}
      checkpointFiles={checkpointFiles}
      turnEditItems={turnEditItems ?? EMPTY_TURN_EDIT_ITEMS}
      turnSubagents={turnSubagents ?? EMPTY_TURN_SUBAGENTS}
      turnFailedCount={turnFailedCount}
      routeThreadKey={routeThreadKey}
      resolvedTheme={resolvedTheme}
      onOpenTurnDiff={onOpenTurnDiff}
    />
  );
});

const EMPTY_TURN_EDIT_ITEMS: ReadonlyArray<OrchestrationV2TurnItem> = [];
const EMPTY_TURN_SUBAGENTS: ReadonlyArray<TurnSubagentReference> = [];

/** Inner component that only mounts when there are actual changed files,
 *  so the store subscription is unconditional (no hooks after early return). */
function AssistantChangedFilesSectionInner({
  turnSummary,
  checkpointFiles,
  turnEditItems,
  turnSubagents,
  turnFailedCount,
  routeThreadKey,
  resolvedTheme,
  onOpenTurnDiff,
}: {
  turnSummary: TurnDiffSummary;
  checkpointFiles: TurnDiffSummary["files"];
  turnEditItems: ReadonlyArray<OrchestrationV2TurnItem>;
  turnSubagents: ReadonlyArray<TurnSubagentReference>;
  turnFailedCount: number | undefined;
  routeThreadKey: string;
  resolvedTheme: "light" | "dark";
  displayThreadKey?: string;
  onOpenTurnDiff: OpenTurnDiffHandler;
}) {
  const ctx = use(TimelineRowCtx);
  const { loadedSubagentEditItems, workspaceRoot } = ctx;
  // Who reported each file: this turn's edit tools, a loaded subagent, or neither (AC-07, AC-19).
  const attribution = useMemo(
    () =>
      filesChangedOutsideEditItems({
        files: checkpointFiles.map((file) => file.path),
        editItems: turnEditItems,
        subagents: turnSubagents.map((subagent) => {
          const editItems =
            subagent.childThreadId === null
              ? undefined
              : loadedSubagentEditItems.get(subagent.childThreadId);
          return {
            title: subagent.title,
            loaded: editItems !== undefined,
            editItems: editItems ?? EMPTY_TURN_EDIT_ITEMS,
          };
        }),
        // Edit paths are relative to the folder the turn ran in, which may not be today's.
        roots: { repoRoot: turnSummary.repoRoot, workspaceRoot: turnSummary.cwd ?? workspaceRoot },
      }),
    [
      checkpointFiles,
      loadedSubagentEditItems,
      turnEditItems,
      turnSubagents,
      turnSummary.repoRoot,
      turnSummary.cwd,
      workspaceRoot,
    ],
  );
  // Card paths are repository-relative; made absolute, the DiffPanel never reads them as
  // relative to the checkpoint folder, which a nested folder of the same name would match.
  const repoRoot = turnSummary.repoRoot;
  const openCardDiff = useCallback<OpenTurnDiffHandler>(
    (runId, filePath, options) => {
      const linked =
        filePath === undefined || repoRoot === undefined
          ? filePath
          : `${repoRoot.replace(/[\\/]+$/, "")}/${filePath}`;
      if (options) onOpenTurnDiff(runId, linked, options);
      else onOpenTurnDiff(runId, linked);
    },
    [onOpenTurnDiff, repoRoot],
  );
  const persistedExpanded = useUiStateStore(
    (store) => store.threadChangedFilesExpandedById[routeThreadKey]?.[turnSummary.runId],
  );
  const setExpanded = useUiStateStore((store) => store.setThreadChangedFilesExpanded);
  const allDirectoriesExpanded = persistedExpanded ?? false;

  const thread = useThreadShell(ctx.threadRef);
  const activeProject = useProject(
    thread && thread.projectId
      ? { environmentId: thread.environmentId, projectId: thread.projectId }
      : null,
  );
  const onFileContextMenu = useFileContextMenuHandler(ctx.activeThreadEnvironmentId);

  return (
    <ChangedFilesCard
      runId={turnSummary.runId}
      files={checkpointFiles}
      summaryOnly={ctx.timelineDetail === "concise"}
      allDirectoriesExpanded={allDirectoriesExpanded}
      resolvedTheme={resolvedTheme}
      onToggleAllDirectories={() =>
        setExpanded(routeThreadKey, turnSummary.runId, !allDirectoriesExpanded)
      }
      onOpenTurnDiff={openCardDiff}
      attribution={attribution}
      sourceThreadId={ctx.threadRef?.threadId}
      failedCount={turnFailedCount}
      onFileContextMenu={(filePath, event) =>
        onFileContextMenu(
          {
            environmentId: ctx.activeThreadEnvironmentId,
            filePath,
            workspaceRoot: ctx.workspaceRoot,
            repositoryRoot:
              thread?.worktreePath == null
                ? activeProject?.repositoryIdentity?.rootPath
                : undefined,
          },
          event,
        )
      }
    />
  );
}

// ---------------------------------------------------------------------------
// Leaf components
// ---------------------------------------------------------------------------

function UserMessageMentionChip(props: {
  record: Extract<KnownComposerContextRecord, { kind: "mention" }>;
  copyMarkdown: string;
}) {
  const ctx = use(TimelineRowCtx);
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <ContextChip
            kind="mention"
            render={<button type="button" />}
            aria-label={`Preview ${props.record.path}`}
            data-markdown-copy={props.copyMarkdown}
            onClick={() => {
              if (ctx.threadRef)
                openFileInFront({
                  environmentId: ctx.threadRef.environmentId,
                  threadRef: ctx.threadRef,
                  cwd: ctx.markdownCwd ?? ctx.workspaceRoot ?? "",
                  path: props.record.path,
                  line: undefined,
                });
            }}
          >
            <PierreEntryIcon
              pathValue={props.record.path}
              kind={inferEntryKindFromPath(props.record.path)}
              theme={ctx.resolvedTheme}
            />
            <ContextChipLabel>{props.record.label}</ContextChipLabel>
          </ContextChip>
        }
      />
      <TooltipPopup>{props.record.path}</TooltipPopup>
    </Tooltip>
  );
}

function UserMessageContextChip(props: {
  icon: ReactNode;
  label: string;
  kindLabel?: string;
  copyMarkdown: string;
  tooltip?: string;
  kind: ContextChipKind;
}) {
  return (
    <ContextChipShell
      kind={props.kind}
      icon={props.icon}
      label={props.label}
      aria-label={props.kindLabel ? `${props.kindLabel}, ${props.label}` : undefined}
      data-markdown-copy={props.copyMarkdown}
      tooltip={props.tooltip}
    />
  );
}

function UserMessagePullRequestContextChip(props: {
  record: Extract<KnownComposerContextRecord, { kind: "review-comment" }>;
  copyMarkdown: string;
  kind: ContextChipKind;
}) {
  const { activeThreadEnvironmentId, openPullRequest } = use(TimelineRowCtx);
  const metadata = props.record.pullRequest;
  if (metadata === undefined) return null;
  return (
    <PullRequestChip
      metadata={metadata}
      environmentId={activeThreadEnvironmentId}
      label={reviewCommentContextLabel(props.record)}
      kindLabel={pullRequestContextKindLabel(props.record)}
      kind={props.kind}
      copyMarkdown={props.copyMarkdown}
      onOpen={openPullRequest}
    />
  );
}

function UserMessagePreviewAnnotationDetails(props: {
  record: Extract<KnownComposerContextRecord, { kind: "preview-annotation" }>;
  image: ChatImageAttachment | null;
}) {
  const tx = useTx();
  const ctx = use(TimelineRowCtx);
  const visibleElements = props.record.elements ?? [];
  return (
    <div className="max-w-full overflow-hidden rounded-lg border border-border/70 bg-background/70">
      {props.image?.previewUrl ? (
        <button
          type="button"
          className="block max-h-64 w-full cursor-zoom-in overflow-hidden border-b border-border/70 bg-muted"
          aria-label={`Preview ${props.image.name}`}
          onClick={() => {
            if (!props.image) return;
            const preview = buildExpandedImagePreview([props.image], props.image.id);
            if (preview) ctx.onImageExpand(preview);
          }}
        >
          <img
            src={props.image.previewUrl}
            alt={tx("Annotated preview crop")}
            className="max-h-64 w-full object-contain"
          />
        </button>
      ) : (
        <div className="border-b border-border/70 bg-muted/40 px-3 py-2 text-secondary-label text-xs">
          {tx("Screenshot unavailable")}
        </div>
      )}
      <div className="min-w-0 px-3 py-2.5">
        <div className="text-message-foreground text-xs font-medium">
          {props.record.pageTitle?.trim() || props.record.pageUrl || tx("Preview annotation")}
        </div>
        {props.record.comment ? (
          <div className="mt-1 whitespace-pre-wrap wrap-break-word text-sm">
            {props.record.comment}
          </div>
        ) : null}
        <div className="mt-1 flex items-center gap-2 text-secondary-label text-3xs">
          {props.record.targetSummary ? (
            <span className="truncate">{props.record.targetSummary}</span>
          ) : null}
          {(props.record.styleChanges?.length ?? 0) > 0 ? (
            <span className="inline-flex shrink-0 items-center gap-1">
              <PaintbrushIcon className="size-3" />
              {props.record.styleChanges?.length ?? 0}
            </span>
          ) : null}
        </div>
        {visibleElements.length > 0 ? (
          <div className="mt-2 space-y-2 border-t border-border/60 pt-2">
            {visibleElements.map((element) => {
              const source = element.source;
              const sourceLabel = source?.fileName
                ? `${source.fileName}${source.lineNumber === null ? "" : `:${source.lineNumber}`}`
                : null;
              return (
                <div
                  key={`${element.selector}\u0000${element.tagName}\u0000${sourceLabel ?? ""}\u0000${element.htmlPreview}`}
                  className="min-w-0"
                >
                  <div className="flex min-w-0 items-center gap-2 text-xs">
                    <code className="truncate text-message-foreground">
                      {element.selector || `<${element.tagName}>`}
                    </code>
                    {sourceLabel ? (
                      <span className="ml-auto shrink-0 text-secondary-label">{sourceLabel}</span>
                    ) : null}
                  </div>
                  {element.htmlPreview?.trim() ? (
                    <pre className="mt-1 max-h-24 overflow-auto whitespace-pre-wrap rounded bg-muted/60 px-2 py-1.5 text-3xs leading-relaxed">
                      {element.htmlPreview.trim()}
                    </pre>
                  ) : null}
                </div>
              );
            })}
            {(props.record.elements?.length ?? 0) > visibleElements.length ? (
              <div className="text-secondary-label text-3xs">
                {renderRich(tx("{value} more selected elements"), {
                  value: (props.record.elements?.length ?? 0) - visibleElements.length,
                })}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function UserMessageElementDetails({
  record,
}: {
  record: Extract<KnownComposerContextRecord, { kind: "element" }>;
}) {
  const sourceLabel = record.source?.fileName
    ? `${record.source.fileName}${record.source.lineNumber === null ? "" : `:${record.source.lineNumber}`}`
    : null;
  return (
    <div className="max-w-full overflow-hidden rounded-lg border border-border/70 bg-background/70">
      <div className="border-b border-border/70 px-3 py-2.5">
        <div className="truncate text-message-foreground text-xs font-medium">
          {record.pageTitle?.trim() || record.pageUrl}
        </div>
        <div className="mt-0.5 truncate text-secondary-label text-3xs">{record.pageUrl}</div>
      </div>
      <div className="space-y-2 px-3 py-2.5">
        <div className="flex min-w-0 items-center gap-2 text-xs">
          <code className="truncate text-message-foreground">
            {record.selector || `<${record.tagName}>`}
          </code>
          {sourceLabel ? (
            <span className="ml-auto shrink-0 text-secondary-label">{sourceLabel}</span>
          ) : null}
        </div>
        {record.htmlPreview?.trim() ? (
          <div className="flex h-40 flex-col overflow-hidden rounded border border-border">
            <ReadOnlySourcePreview name="element.html" text={record.htmlPreview} />
          </div>
        ) : null}
        {record.styles?.trim() ? (
          <div className="flex h-32 flex-col overflow-hidden rounded border border-border">
            <ReadOnlySourcePreview name="styles.css" text={record.styles} />
          </div>
        ) : null}
      </div>
    </div>
  );
}

interface UserMessageContextRenderContext {
  reference: ChatMarkdownContextReference;
  annotationImage: ChatImageAttachment | null;
  attachment: ChatImageAttachment | ChatFileAttachment | null;
  resolvedTheme: "light" | "dark";
  copyMarkdown: string;
  onExpandImage: (image: ChatImageAttachment) => void;
  onExpandVideo: (file: ChatFileAttachment) => void;
  onOpenFile: (file: ChatFileAttachment) => void;
}

function UnavailableUserMessageContextChip(props: UserMessageContextRenderContext) {
  const tx = useTx();
  return (
    <UnresolvedChip
      label={props.reference.label}
      copyMarkdown={props.copyMarkdown}
      tooltip={tx("This context is no longer available.")}
    />
  );
}

const userMessageContextPresentationRegistry = createContextPresentationRegistry<
  KnownComposerContextRecord,
  UserMessageContextRenderContext,
  ReactNode
>({
  requiredKinds: COMPOSER_CONTEXT_KINDS,
  handlers: [
    {
      kind: "mention",
      canRender: (record) => record.kind === "mention",
      render: (record, context) =>
        record.kind === "mention" ? (
          <UserMessageMentionChip record={record} copyMarkdown={context.copyMarkdown} />
        ) : (
          <UnavailableUserMessageContextChip {...context} />
        ),
    },
    {
      kind: "skill",
      canRender: (record) => record.kind === "skill",
      render: (record, context) =>
        record.kind === "skill" ? (
          <UserMessageContextChip
            icon={<SkillChipIcon />}
            label={record.label || record.name}
            kindLabel="Skill"
            tooltip={`$${record.name}`}
            copyMarkdown={context.copyMarkdown}
            kind="skill"
          />
        ) : (
          <UnavailableUserMessageContextChip {...context} />
        ),
    },
    {
      kind: "thread",
      canRender: (record) => record.kind === "thread",
      render: (record, context) =>
        record.kind === "thread" ? (
          <ThreadContextChip record={record} copyMarkdown={context.copyMarkdown} />
        ) : (
          <UnavailableUserMessageContextChip {...context} />
        ),
    },
    {
      kind: "image",
      canRender: (record, context) =>
        record.kind === "image" &&
        context.attachment !== null &&
        isImageAttachment(context.attachment),
      render: (record, context) => {
        if (
          record.kind !== "image" ||
          context.attachment === null ||
          !isImageAttachment(context.attachment)
        ) {
          return <UnavailableUserMessageContextChip {...context} />;
        }
        const attachment = context.attachment;
        return (
          <ImageChipButton
            name={record.name}
            previewUrl={attachment.previewUrl}
            size={formatAttachmentSize(record.sizeBytes)}
            data-markdown-copy={context.copyMarkdown}
            onClick={() => context.onExpandImage(attachment)}
          />
        );
      },
    },
    {
      kind: "file",
      // A file chip names its attachment by id, so it renders whatever came back under that id.
      // `isFileAttachment` excludes pictures, which a legacy `file` attachment may still be.
      canRender: (record, context) =>
        record.kind === "file" && context.attachment !== null && context.attachment.type === "file",
      render: (record, context) => {
        if (
          record.kind !== "file" ||
          context.attachment === null ||
          context.attachment.type !== "file"
        ) {
          return <UnavailableUserMessageContextChip {...context} />;
        }
        const attachment = context.attachment;
        const isVideo = isVideoAttachment(attachment);
        const disabled =
          attachment.downloadable === false && (!isVideo || attachment.previewUrl === undefined);
        const size = formatAttachmentSize(record.sizeBytes);
        return (
          <FileChip
            name={record.name}
            size={size}
            isVideo={isVideo}
            theme={context.resolvedTheme}
            disabled={disabled}
            accessibleLabel={`${isVideo ? "Video" : "File"} attachment, ${record.name}, ${size}`}
            copyMarkdown={context.copyMarkdown}
            onOpen={() =>
              isVideo ? context.onExpandVideo(attachment) : context.onOpenFile(attachment)
            }
            tooltip={`${record.name}\n${size}`}
          />
        );
      },
    },
    {
      kind: "terminal",
      canRender: (record) => record.kind === "terminal",
      render: (record, context, definition) =>
        record.kind === "terminal" ? (
          <span data-markdown-copy={context.copyMarkdown}>
            <TerminalContextInlineChip
              label={record.label}
              terminalLabel={record.terminalLabel}
              lineStart={record.lineStart}
              lineEnd={record.lineEnd}
              text={record.text}
              detailsMode={definition.capabilities.details}
            />
          </span>
        ) : (
          <UnavailableUserMessageContextChip {...context} />
        ),
    },
    {
      kind: "element",
      canRender: (record) => record.kind === "element",
      render: (record, context) =>
        record.kind === "element" ? (
          <UserMessageContextPopover
            copyMarkdown={context.copyMarkdown}
            accessibleLabel={`Browser element, ${record.label}`}
            kind="element"
            icon={<MousePointerClickIcon />}
            label={record.label}
          >
            <UserMessageElementDetails record={record} />
          </UserMessageContextPopover>
        ) : (
          <UnavailableUserMessageContextChip {...context} />
        ),
    },
    {
      kind: "review-comment",
      canRender: (record) => record.kind === "review-comment",
      render: (record, context) => {
        if (record.kind !== "review-comment") {
          return <UnavailableUserMessageContextChip {...context} />;
        }
        const isPullRequest = isPullRequestSummaryContext(record);
        const label = reviewCommentContextLabel(record);
        const kindLabel = isPullRequest ? pullRequestContextKindLabel(record) : "Review comment";
        const pullRequestState = pullRequestContextDisplayState(record) ?? "unknown";
        if (isPullRequest && record.pullRequest !== undefined) {
          return (
            <UserMessagePullRequestContextChip
              record={record}
              copyMarkdown={context.copyMarkdown}
              kind={PULL_REQUEST_CHIP_KINDS[pullRequestState]}
            />
          );
        }
        return (
          <UserMessageContextPopover
            copyMarkdown={context.copyMarkdown}
            accessibleLabel={`${kindLabel}, ${label}${record.pullRequest ? `, ${record.pullRequest.title}` : ""}`}
            kind={isPullRequest ? PULL_REQUEST_CHIP_KINDS[pullRequestState] : "review-comment"}
            icon={isPullRequest ? <PullRequestGlyph.pullRequest /> : <MessageCircleIcon />}
            label={label}
          >
            <UserMessageReviewCommentCard
              comment={{
                id: record.contextId,
                sectionId: record.sectionId,
                sectionTitle: record.sectionTitle,
                filePath: record.filePath,
                startIndex: record.startIndex,
                endIndex: record.endIndex,
                rangeLabel: record.rangeLabel,
                text: record.text,
                diff: record.diff,
                ...(record.fenceLanguage !== undefined
                  ? { fenceLanguage: record.fenceLanguage }
                  : {}),
                ...(record.pullRequest !== undefined ? { pullRequest: record.pullRequest } : {}),
              }}
            />
          </UserMessageContextPopover>
        );
      },
    },
    {
      kind: "preview-annotation",
      canRender: (record) => record.kind === "preview-annotation",
      render: (record, context) =>
        record.kind === "preview-annotation" ? (
          <UserMessageContextPopover
            copyMarkdown={context.copyMarkdown}
            accessibleLabel={`Preview annotation, ${record.label}`}
            kind="preview-annotation"
            icon={<MousePointerClickIcon />}
            label={record.label}
          >
            <UserMessagePreviewAnnotationDetails record={record} image={context.annotationImage} />
          </UserMessageContextPopover>
        ) : (
          <UnavailableUserMessageContextChip {...context} />
        ),
    },
  ],
  fallback: (_kind, _record, context) => <UnavailableUserMessageContextChip {...context} />,
});

/** One inline context chip in a sent message, dispatched by the shared presentation registry. */
function UserMessageContextReferenceChip(props: {
  reference: ChatMarkdownContextReference;
  record: KnownComposerContextRecord | undefined;
  annotationImage: ChatImageAttachment | null;
  attachment: ChatImageAttachment | ChatFileAttachment | null;
  onExpandImage: (image: ChatImageAttachment) => void;
  onExpandVideo: (file: ChatFileAttachment) => void;
  onOpenFile: (file: ChatFileAttachment) => void;
}) {
  const { resolvedTheme } = use(TimelineRowCtx);
  const copyMarkdown = formatComposerContextReference({
    kind: props.reference.kind,
    contextId: props.reference.contextId as ComposerContextId,
    label: props.reference.label,
  });
  return userMessageContextPresentationRegistry.render(props.reference.kind, props.record, {
    reference: props.reference,
    annotationImage: props.annotationImage,
    attachment: props.attachment,
    resolvedTheme,
    copyMarkdown,
    onExpandImage: props.onExpandImage,
    onExpandVideo: props.onExpandVideo,
    onOpenFile: props.onOpenFile,
  });
}

const MAX_COLLAPSED_USER_MESSAGE_LINES = 8;
const MAX_COLLAPSED_USER_MESSAGE_LENGTH = 600;
const COLLAPSED_USER_MESSAGE_FADE_HEIGHT_REM = 1.75;
const COLLAPSED_USER_MESSAGE_FADE_MASK = `linear-gradient(to bottom, black calc(100% - ${COLLAPSED_USER_MESSAGE_FADE_HEIGHT_REM}rem), transparent)`;

function shouldCollapseUserMessage(text: string): boolean {
  if (text.trim().length === 0) {
    return false;
  }

  return (
    text.length > MAX_COLLAPSED_USER_MESSAGE_LENGTH ||
    text.split("\n").length > MAX_COLLAPSED_USER_MESSAGE_LINES
  );
}

const CollapsibleUserMessageBody = memo(function CollapsibleUserMessageBody(props: {
  text: string;
  renderContextReference: (reference: ChatMarkdownContextReference) => ReactNode;
  skills: ReadonlyArray<Pick<ServerProviderSkill, "name" | "displayName">>;
  markdownCwd: string | undefined;
  footer?: ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const hasVisibleBody = props.text.trim().length > 0;
  const canCollapse = hasVisibleBody && shouldCollapseUserMessage(props.text);
  const isCollapsed = canCollapse && !expanded;
  const open = canCollapse && expanded;

  return (
    <div ref={rootRef} data-user-message-expanded={open ? "true" : undefined}>
      {hasVisibleBody ? (
        <div
          className={cn("relative", isCollapsed && "max-h-44 overflow-hidden")}
          data-user-message-body="true"
          data-user-message-collapsed={isCollapsed ? "true" : "false"}
          data-user-message-collapsible={canCollapse ? "true" : "false"}
          data-user-message-fade={isCollapsed ? "true" : "false"}
          style={
            isCollapsed
              ? {
                  WebkitMaskImage: COLLAPSED_USER_MESSAGE_FADE_MASK,
                  maskImage: COLLAPSED_USER_MESSAGE_FADE_MASK,
                }
              : undefined
          }
        >
          <UserMessageBody
            text={props.text}
            renderContextReference={props.renderContextReference}
            skills={props.skills}
            markdownCwd={props.markdownCwd}
          />
        </div>
      ) : null}
      {canCollapse || props.footer ? (
        <div
          className={cn(
            "mt-1.5 flex items-center gap-2",
            canCollapse && props.footer ? "justify-between" : "justify-end",
            collapsibleFooterClassName(open),
          )}
          data-user-message-footer="true"
        >
          {canCollapse ? (
            <CollapsibleToggle
              open={open}
              expanded={expanded}
              expandLabel="Show full message"
              onClick={() => {
                setExpanded((value) => !value);
                if (expanded) revealCollapsedTop(rootRef.current);
              }}
            />
          ) : null}
          {props.footer ? (
            <div className="ml-auto flex items-center gap-2">{props.footer}</div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
});

const UserMessageBody = memo(function UserMessageBody(props: {
  text: string;
  renderContextReference?: (reference: ChatMarkdownContextReference) => ReactNode;
  skills: ReadonlyArray<Pick<ServerProviderSkill, "name" | "displayName">>;
  markdownCwd: string | undefined;
  /** Another agent's relayed message reads in muted prose. */
  tone?: "muted";
}) {
  const ctx = use(TimelineRowCtx);
  if (props.text.length === 0) {
    return null;
  }
  return (
    <ChatMarkdown
      text={props.text}
      cwd={props.markdownCwd}
      threadRef={ctx.threadRef ?? undefined}
      skills={props.skills}
      className={props.tone === "muted" ? "text-muted-foreground" : "text-foreground"}
      lineBreaks
      parseRawHtml={false}
      renderContextReference={props.renderContextReference}
      headingLevelOffset={MESSAGE_HEADING_LEVEL}
    />
  );
});

function UserMessageReviewCommentCard({ comment }: { comment: ReviewCommentContext }) {
  const ctx = use(TimelineRowCtx);
  const fenceLanguage = comment.fenceLanguage ?? "diff";
  const renderablePatch = getRenderablePatch(
    buildReviewCommentRenderablePatch(comment),
    `review-comment:${comment.id}`,
  );

  return (
    <div className="space-y-2 rounded-lg border border-border/70 bg-background/70 p-3">
      <div className="space-y-1">
        <div className="text-xs font-medium text-foreground">
          {formatWorkspaceRelativePath(comment.filePath, ctx.workspaceRoot)}
        </div>
        <div className="text-2xs text-muted-foreground">
          {comment.sectionTitle} · {comment.rangeLabel}
        </div>
      </div>
      {comment.text.length > 0 && (
        <div className="whitespace-pre-wrap wrap-break-word text-sm">
          <SkillInlineText text={comment.text} skills={ctx.skills} />
        </div>
      )}
      {fenceLanguage !== "diff" && comment.diff.trim().length > 0 && (
        <ChatMarkdown
          text={formatReviewCommentFence(fenceLanguage, comment.diff)}
          cwd={ctx.markdownCwd}
          threadRef={ctx.threadRef ?? undefined}
          skills={ctx.skills}
          className="text-foreground"
        />
      )}
      {renderablePatch?.kind === "files" && (
        <DiffWorkerPoolProvider>
          {renderablePatch.files.map((fileDiff) => (
            <FileDiff
              key={resolveFileDiffPath(fileDiff)}
              fileDiff={fileDiff}
              options={{
                collapsed: false,
                diffStyle: "unified",
                theme: resolveDiffThemeName(ctx.resolvedTheme),
                preferredHighlighter: PREFERRED_HIGHLIGHTER,
              }}
            />
          ))}
        </DiffWorkerPoolProvider>
      )}
      {renderablePatch?.kind === "raw" && (
        <pre className="overflow-x-auto rounded-md bg-muted/40 p-2 text-xs">
          {renderablePatch.text}
        </pre>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Render-time ref hooks. Each reads or writes a ref while rendering, which the
// React Compiler rejects, so they live outside MessagesTimeline: only these
// small hooks go unoptimized and the list owner compiles.
// ---------------------------------------------------------------------------

/** True for the render that first sees a new list identity. That render also
 *  starts the new thread's latest-run tracking from its current run. */
function useListIdentityChanged(
  listIdentityKey: string,
  previousLatestRunRef: React.RefObject<TimelineLatestRun | null>,
  latestRun: TimelineLatestRun | null,
): boolean {
  const listIdentityRef = useRef(listIdentityKey);
  if (listIdentityRef.current === listIdentityKey) return false;
  listIdentityRef.current = listIdentityKey;
  previousLatestRunRef.current = latestRun;
  return true;
}

type TimelineRowsInput = Required<
  Pick<
    Parameters<typeof deriveMessagesTimelineRowsWithState>[0],
    | "timelineEntries"
    | "latestRun"
    | "runningRunId"
    | "expandedRunIds"
    | "expandedAttemptIds"
    | "expandedWorkGroupIds"
    | "isWorking"
    | "runlessWorkActive"
    | "activeTurnStartedAt"
    | "turnDiffSummaries"
    | "supportsConversationRollback"
    | "worktreeSetup"
    | "threadRepositoryEvents"
    | "timelineDetail"
  >
>;

/** The timeline's rows, reusing the previous projection of the same thread and
 *  workspace so unchanged turns keep their row objects. */
function useTimelineRowsProjection(
  threadKey: string,
  workspaceRoot: string | undefined,
  input: TimelineRowsInput,
): MessagesTimelineRow[] {
  const rowsProjectionRef = useRef<{
    readonly threadKey: string;
    readonly workspaceRoot: string | undefined;
    readonly projection: MessagesTimelineRowsProjection;
  } | null>(null);
  const {
    timelineEntries,
    latestRun,
    runningRunId,
    expandedRunIds,
    expandedAttemptIds,
    expandedWorkGroupIds,
    isWorking,
    runlessWorkActive,
    activeTurnStartedAt,
    turnDiffSummaries,
    supportsConversationRollback,
    worktreeSetup,
    threadRepositoryEvents,
    timelineDetail,
  } = input;
  return useMemo(() => {
    const previous = rowsProjectionRef.current;
    const projection = deriveMessagesTimelineRowsWithState(
      {
        timelineEntries,
        latestRun,
        runningRunId,
        expandedRunIds,
        expandedAttemptIds,
        expandedWorkGroupIds,
        isWorking,
        runlessWorkActive,
        activeTurnStartedAt,
        turnDiffSummaries,
        supportsConversationRollback,
        worktreeSetup,
        threadRepositoryEvents,
        timelineDetail,
      },
      previous?.threadKey === threadKey && previous.workspaceRoot === workspaceRoot
        ? previous.projection
        : null,
    );
    rowsProjectionRef.current = { threadKey, workspaceRoot, projection };
    return projection.rows;
  }, [
    rowsProjectionRef,
    threadKey,
    workspaceRoot,
    timelineEntries,
    latestRun,
    runningRunId,
    expandedRunIds,
    expandedAttemptIds,
    expandedWorkGroupIds,
    isWorking,
    runlessWorkActive,
    activeTurnStartedAt,
    turnDiffSummaries,
    supportsConversationRollback,
    worktreeSetup,
    threadRepositoryEvents,
    timelineDetail,
  ]);
}

// ---------------------------------------------------------------------------
// Structural sharing — reuse old row references when data hasn't changed
// so LegendList (and React) can skip re-rendering unchanged items.
// ---------------------------------------------------------------------------

/** Content-stable projection of the runs the handoff rows read. The incoming
 *  array is rebuilt on every projection event (status/timestamp churn), but
 *  the returned reference only changes when a run's identity-relevant fields
 *  (id, ordinal, instance, model) do — keeping TimelineRowCtx stable. */
function useStableHandoffRuns(runs: ReadonlyArray<TimelineRun>): ReadonlyArray<HandoffRowRun> {
  const prev = useRef<{
    signature: string;
    value: ReadonlyArray<HandoffRowRun>;
  }>({ signature: "", value: EMPTY_TIMELINE_RUNS });
  return useMemo(() => {
    const signature = runs
      .map(
        (run) =>
          `${run.id}\0${run.providerInstanceId}\0${run.ordinal}\0${run.modelSelection.instanceId}\0${run.modelSelection.model}\0${run.startMessageId ?? ""}\0${run.userMessageId ?? ""}`,
      )
      .join("\n");
    if (signature === prev.current.signature) {
      return prev.current.value;
    }
    const value = runs.map((run) => ({
      id: run.id,
      ordinal: run.ordinal,
      providerInstanceId: run.providerInstanceId,
      modelSelection: run.modelSelection,
      // The switch row's limit note reads the message that started the run.
      ...(run.userMessageId === undefined ? {} : { userMessageId: run.userMessageId }),
      ...(run.startMessageId === undefined ? {} : { startMessageId: run.startMessageId }),
    }));
    prev.current = { signature, value };
    return value;
  }, [runs]);
}

/** The same-provider model changes; the reference changes only when one is added. */
function useStableModelChanges(
  runs: ReadonlyArray<TimelineRun>,
): ReadonlyArray<SameProviderModelChange> {
  const prev = useRef<{
    signature: string;
    value: ReadonlyArray<SameProviderModelChange>;
  }>({ signature: "", value: [] });
  return useMemo(() => {
    const value = sameProviderModelChanges(runs);
    const signature = JSON.stringify(value);
    if (signature === prev.current.signature) return prev.current.value;
    prev.current = { signature, value };
    return value;
  }, [runs]);
}

/** The live runs, by id and status; the reference changes only when one starts or ends. */
function useStableLiveRuns(
  runs: ReadonlyArray<TimelineRun>,
): ReadonlyArray<{ readonly id: RunId; readonly status: string }> {
  const prev = useRef<{
    signature: string;
    value: ReadonlyArray<{ readonly id: RunId; readonly status: string }>;
  }>({ signature: "", value: [] });
  return useMemo(() => {
    const live = runs.flatMap((run) =>
      run.status !== undefined &&
      turnDiffUnavailableReason(run.id, [{ id: run.id, status: run.status }]) !== null
        ? [{ id: run.id, status: run.status }]
        : [],
    );
    const signature = live.map((run) => `${run.id}\0${run.status}`).join("\n");
    if (signature === prev.current.signature) return prev.current.value;
    prev.current = { signature, value: live };
    return live;
  }, [runs]);
}

/** Returns a structurally-shared copy of `rows`: for each row whose content
 *  hasn't changed since last call, the previous object reference is reused. */
function useStableRows(rows: MessagesTimelineRow[], identity: string): MessagesTimelineRow[] {
  const prevState = useRef<StableMessagesTimelineRowsState>({
    byId: new Map<string, MessagesTimelineRow>(),
    result: [],
  });
  const prevIdentity = useRef(identity);

  return useMemo(() => {
    const previous =
      prevIdentity.current === identity
        ? prevState.current
        : { byId: new Map<string, MessagesTimelineRow>(), result: [] };
    prevIdentity.current = identity;
    const nextState = computeStableMessagesTimelineRows(rows, previous);
    prevState.current = nextState;
    return nextState.result;
  }, [identity, rows]);
}

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

type WorkEntryIconName =
  | "bot"
  | "browser"
  | "check"
  | "circle-alert"
  | "clock"
  | "computer"
  | "device"
  | "eye"
  | "globe"
  | "hammer"
  | "message-circle"
  | "search"
  | "square-pen"
  | "terminal"
  | "thinking"
  | "pull-request"
  | "studio-code"
  | "wrench"
  | "x"
  | "zap";

function BrowserAppIcon({ className }: { className: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      <path d="M8.5 19H7.2C4.4 19 3 17.5 3 14.6V7.4C3 4.5 4.5 3 7.4 3h8.2C18.5 3 20 4.5 20 7.4v2.4" />
      <circle cx="7.4" cy="7.2" r="0.75" fill="currentColor" stroke="none" />
      <path d="M11.2 7.2h4.3" />
      <path d="m12.4 11.4 7.5 2.6-3.4 1.6-1.5 3.6z" fill="currentColor" stroke="none" />
    </svg>
  );
}

function ToolActivityIconView(props: {
  icon: ToolActivityIcon | undefined;
  fallbackName: WorkEntryIconName;
  className: string;
  muted: boolean;
}) {
  const { resolvedTheme } = use(TimelineRowCtx);
  const fallbackClassName = cn(props.className, props.muted && "opacity-70 light:brightness-60");
  if (!props.icon) {
    return <WorkEntryIcon name={props.fallbackName} className={fallbackClassName} />;
  }
  if (props.icon._tag === "website") {
    const src = toolActivityFaviconUrl(props.icon, resolvedTheme, 32);
    return src ? (
      <ToolActivityImageIcon
        key={src}
        cacheKey={src}
        src={src}
        fallbackName={props.fallbackName}
        className={props.className}
        muted={props.muted}
      />
    ) : (
      <WorkEntryIcon name={props.fallbackName} className={fallbackClassName} />
    );
  }
  if (props.icon._tag === "themed-logo") {
    const src =
      resolvedTheme === "dark"
        ? (props.icon.logoUrlDark ?? props.icon.logoUrl)
        : props.icon.logoUrl;
    return (
      <ToolActivityImageIcon
        key={src}
        cacheKey={src}
        src={src}
        fallbackName={props.fallbackName}
        className={props.className}
        muted={props.muted}
      />
    );
  }
  return (
    <NativeAppToolActivityIcon
      app={props.icon.app}
      fallbackName={props.fallbackName}
      className={cn(props.className, "size-5")}
      muted={props.muted}
    />
  );
}

function NativeAppToolActivityIcon(props: {
  app: Extract<ToolActivityIcon, { readonly _tag: "native-app" }>["app"];
  fallbackName: WorkEntryIconName;
  className: string;
  muted: boolean;
}) {
  const { activeThreadEnvironmentId } = use(TimelineRowCtx);
  const asset = useAssetUrlState(activeThreadEnvironmentId, {
    _tag: "native-app-icon",
    app: props.app,
  });
  if (asset._tag !== "Success") {
    return (
      <WorkEntryIcon
        name={props.fallbackName}
        className={cn(props.className, props.muted && "opacity-70 light:brightness-60")}
      />
    );
  }
  const cacheKey = getProjectFaviconCacheKey(
    activeThreadEnvironmentId,
    JSON.stringify(props.app),
    asset.url,
  );
  return (
    <ToolActivityImageIcon
      key={cacheKey}
      cacheKey={cacheKey}
      src={asset.url}
      fallbackName={props.fallbackName}
      className={props.className}
      muted={props.muted}
    />
  );
}

const loadedToolActivityIconSrcs = new Map<string, string>();

function ToolActivityImageIcon(props: {
  cacheKey: string;
  src: string;
  fallbackName: WorkEntryIconName;
  className: string;
  muted: boolean;
}) {
  const [displayedSrc, setDisplayedSrc] = useState<string | null>(
    () => loadedToolActivityIconSrcs.get(props.cacheKey) ?? null,
  );
  const isLoading = displayedSrc !== props.src;
  const handleLoadError = (failedSrc: string) => {
    if (loadedToolActivityIconSrcs.get(props.cacheKey) === failedSrc) {
      loadedToolActivityIconSrcs.delete(props.cacheKey);
    }
    setDisplayedSrc((currentSrc) => (currentSrc === failedSrc ? null : currentSrc));
  };
  return (
    <>
      {displayedSrc === null ? (
        <WorkEntryIcon
          name={props.fallbackName}
          className={cn(props.className, props.muted && "opacity-70 light:brightness-60")}
        />
      ) : null}
      {displayedSrc ? (
        <span
          className={cn(
            props.className,
            "inline-block overflow-hidden rounded-xs bg-background",
            props.muted && "opacity-70",
          )}
        >
          <img
            src={displayedSrc}
            alt=""
            aria-hidden
            decoding="async"
            referrerPolicy="no-referrer"
            className={cn("block size-full object-contain", props.muted && "light:brightness-60")}
            onError={() => handleLoadError(displayedSrc)}
          />
        </span>
      ) : null}
      {isLoading ? (
        <img
          src={props.src}
          alt=""
          aria-hidden
          decoding="async"
          referrerPolicy="no-referrer"
          className="hidden"
          onLoad={() => {
            loadedToolActivityIconSrcs.set(props.cacheKey, props.src);
            setDisplayedSrc(props.src);
          }}
          onError={() => handleLoadError(props.src)}
        />
      ) : null}
    </>
  );
}

function WorkEntryIcon({ name, className }: { name: WorkEntryIconName; className: string }) {
  switch (name) {
    case "pull-request":
      return <PullRequestGlyph.pullRequest className={className} aria-hidden />;
    case "bot":
      return <BotIcon className={className} aria-hidden />;
    case "thinking":
      return <TimelineThinkingMark className={className} />;
    case "browser":
      return <BrowserAppIcon className={className} />;
    case "computer":
      return <ComputerUseAppIcon className={className} />;
    case "device":
      return <SmartphoneIcon className={className} aria-hidden />;
    case "studio-code":
      return <PersiGlyph tone="mono" className={className} />;
    case "check":
      return <CheckIcon className={className} aria-hidden />;
    case "circle-alert":
      return <CircleAlertIcon className={className} aria-hidden />;
    case "eye":
      return <EyeIcon className={className} aria-hidden />;
    case "globe":
      return <GlobeIcon className={className} aria-hidden />;
    case "hammer":
      return <HammerIcon className={className} aria-hidden />;
    case "search":
      return <SearchIcon className={className} aria-hidden />;
    case "message-circle":
      return <MessageCircleIcon className={className} aria-hidden />;
    case "clock":
      return <Clock3Icon className={className} aria-hidden />;
    case "square-pen":
      return <SquarePenIcon className={className} aria-hidden />;
    case "terminal":
      return <TerminalIcon className={className} aria-hidden />;
    case "wrench":
      return <WrenchIcon className={className} aria-hidden />;
    case "x":
      return <XIcon className={className} aria-hidden />;
    case "zap":
      return <ZapIcon className={className} aria-hidden />;
  }
}

/**
 * The run a thinking row belongs to, so its mark names that run's provider,
 * and whether the thought is still streaming. Rows outside a scope use the
 * latest run and stay still.
 */
interface ThinkingMarkScope {
  readonly runId: RunId | null;
  readonly streaming: boolean;
}
const ThinkingMarkScopeCtx = createContext<ThinkingMarkScope>({ runId: null, streaming: false });
const LIVE_THINKING_SCOPE: ThinkingMarkScope = { runId: null, streaming: true };

function TimelineThinkingMark({ className }: { className: string }) {
  const { providerStatuses, runs } = use(TimelineRowCtx);
  const { latestRunId } = use(TimelineRowActivityCtx);
  const scope = use(ThinkingMarkScopeCtx);
  const runId = scope.runId ?? latestRunId;
  const run =
    (runId === null ? undefined : runs.find((candidate) => candidate.id === runId)) ??
    runs.reduce<HandoffTimelineRun | undefined>(
      (latest, candidate) =>
        latest === undefined || candidate.ordinal > latest.ordinal ? candidate : latest,
      undefined,
    );
  const provider =
    run === undefined
      ? undefined
      : providerStatuses.find((candidate) => candidate.instanceId === run.providerInstanceId);
  return <ThinkingMark provider={provider} pulse={scope.streaming} className={className} />;
}

function workToneIcon(tone: TimelineWorkEntry["tone"]): {
  iconName: WorkEntryIconName;
  className: string;
} {
  if (tone === "error") {
    return {
      iconName: "circle-alert",
      className: "text-foreground/92",
    };
  }
  if (tone === "thinking") {
    return {
      iconName: "thinking",
      className: "text-icon-muted",
    };
  }
  if (tone === "info") {
    return {
      iconName: "check",
      className: "text-muted-foreground",
    };
  }
  return {
    iconName: "zap",
    className: "text-foreground/92",
  };
}

function workEntryRawCommand(
  workEntry: Pick<TimelineWorkEntry, "command" | "rawCommand">,
): string | null {
  const rawCommand = workEntry.rawCommand?.trim();
  if (!rawCommand || !workEntry.command) {
    return null;
  }
  return rawCommand === workEntry.command.trim() ? null : rawCommand;
}

function workEntryIconName(workEntry: TimelineWorkEntry): WorkEntryIconName {
  if (workEntry.structuredPayload?.type === "notification") {
    if (workEntry.structuredPayload.outcome === "failed") return "circle-alert";
    const source = workEntry.structuredPayload.source;
    switch (source.kind) {
      case "subagent":
      case "delegated_task":
        return "bot";
      case "command":
        return "terminal";
      case "monitor":
        return "eye";
      case "background_task":
        return "zap";
      default:
        source satisfies never;
        return "zap";
    }
  }
  if (workEntry.itemType === "user_input_request" || workEntry.itemType === "approval_request") {
    return "message-circle";
  }
  if (workEntry.toolSurface) return workEntry.toolSurface;
  const toolPresentation = resolveWorkEntryToolPresentation(workEntry);
  if (toolPresentation) return toolPresentation.icon;
  const action = toolGroupAction(workEntry);
  if (action !== "other") return toolGroupSummaryIconName(action);

  switch (workEntry.itemType) {
    case "dynamic_tool":
      return "wrench";
    case "subagent":
      return "bot";
  }

  return workToneIcon(workEntry.tone).iconName;
}

const stopRowToggle = (e: { stopPropagation: () => void }) => e.stopPropagation();

function ReasoningTraceContent({ entries }: { entries: ReadonlyArray<TimelineWorkEntry> }) {
  const ctx = use(TimelineRowCtx);
  const { isWorking, latestRunId } = use(TimelineRowActivityCtx);
  return (
    <WorkLogDetails>
      {entries.map((entry) => (
        <ChatMarkdown
          formatDates
          key={entry.id}
          className="text-foreground"
          text={entry.detail ?? ""}
          cwd={ctx.markdownCwd}
          threadRef={ctx.threadRef ?? undefined}
          skills={ctx.skills}
          isStreaming={
            isWorking && entry.runId === latestRunId && entry.toolLifecycleStatus === "inProgress"
          }
          headingLevelOffset={MESSAGE_HEADING_LEVEL}
          onUseArtifactTemplate={ctx.onUseArtifactTemplate}
          onImageExpand={ctx.onImageExpand}
          lineBreaks
        />
      ))}
    </WorkLogDetails>
  );
}

/** Verbose opens the first 3 file sections of a multi-file edit (D-26). */
function verboseOpenFileSections(detail: TimelineDetail): number | undefined {
  return detail === "verbose" ? 3 : undefined;
}

/** "exit 2" and "failed" at full strength; "declined" and "stopped" quiet. Kept at every level. */
function WorkEntryOutcomeChip({
  chip,
}: {
  chip: NonNullable<ReturnType<typeof workEntryOutcomeChip>>;
}) {
  return (
    <span
      className={cn(
        "shrink-0 rounded-sm px-1 text-3xs leading-4 tabular-nums",
        chip.kind === "failed"
          ? "bg-tool-error-icon/10 text-tool-error-icon"
          : "bg-muted text-muted-foreground",
      )}
      data-outcome-chip={chip.kind}
    >
      {chip.label}
    </span>
  );
}

interface ItemDiffLink {
  /** The run Open diff names: the item's own, or the parent run for a subagent's edit. */
  readonly runId: RunId | null;
  /** Carries the item's source thread, and the subagent attribution, unless a caller overrides it. */
  readonly onOpenTurnDiff: OpenTurnDiffHandler;
  readonly subagentDiffTarget: SubagentDiffTarget | undefined;
  readonly diffUnavailableReason: string | null;
  readonly providerLabel: string | undefined;
  readonly streamsToolOutput: boolean;
}

/**
 * How a row's Open diff routes (AC-04, AC-19, D-08): an inherited row names its source thread,
 * a provider-native subagent's runless row the parent run that launched it.
 */
function useItemDiffLink(
  projectedItem: OrchestrationV2ProjectedTurnItem | undefined,
): ItemDiffLink {
  const ctx = use(TimelineRowCtx);
  const item = projectedItem?.item;
  const itemRunId = item?.runId ?? null;
  const target =
    item !== undefined && itemRunId === null ? (ctx.subagentDiffTarget ?? undefined) : undefined;
  const ownThread =
    projectedItem === undefined || projectedItem.sourceThreadId === ctx.threadRef?.threadId;
  const linkThreadId = target?.parentThreadId ?? projectedItem?.sourceThreadId;
  const attributedTitle = target?.title;
  const attributedRunning = target?.running ?? false;
  const openTurnDiff = ctx.onOpenTurnDiff;
  const onOpenTurnDiff = useCallback<OpenTurnDiffHandler>(
    (runId, filePath, options) =>
      openTurnDiff(runId, filePath, {
        ...(linkThreadId === undefined ? {} : { sourceThreadId: linkThreadId }),
        ...(attributedTitle === undefined
          ? {}
          : { attributedTo: { title: attributedTitle, running: attributedRunning } }),
        ...options,
      }),
    [attributedRunning, attributedTitle, linkThreadId, openTurnDiff],
  );
  const instanceId =
    itemRunId === null
      ? ctx.threadProviderInstanceId
      : ctx.runs.find((run) => run.id === itemRunId)?.providerInstanceId;
  const provider =
    instanceId == null
      ? undefined
      : ctx.providerStatuses.find((candidate) => candidate.instanceId === instanceId);
  const session =
    instanceId == null
      ? undefined
      : ctx.providerSessions.findLast((candidate) => candidate.providerInstanceId === instanceId);
  return {
    runId: itemRunId ?? target?.runId ?? null,
    onOpenTurnDiff,
    subagentDiffTarget: target,
    diffUnavailableReason: target
      ? ctx.subagentDiffUnavailableReason
      : ownThread
        ? turnDiffUnavailableReason(itemRunId, ctx.liveRuns)
        : null,
    providerLabel: provider ? resolveProviderInstanceDisplayName(provider) : undefined,
    streamsToolOutput: streamsToolOutputForDriver(
      session?.driver ?? provider?.driver,
      session?.capabilities.streaming.streamsToolOutput,
    ),
  };
}

type WorkEntryRowProps = {
  workEntry: TimelineWorkEntry;
  workspaceRoot: string | undefined;
  displayLabel?: string | undefined;
  onToggleEntry?: ((collapsed: boolean) => void) | undefined;
};

/** The one-click Use worktrees card for this thread's own project. */
function WorktreesOffCard() {
  const ctx = use(TimelineRowCtx);
  const shell = useThreadShell(ctx.threadRef);
  if (!shell) return null;
  return <UseWorktreesCard environmentId={shell.environmentId} projectId={shell.projectId} />;
}

const SimpleWorkEntryRow = memo(function SimpleWorkEntryRow(props: WorkEntryRowProps) {
  const ctx = use(TimelineRowCtx);
  const item = props.workEntry.projectedItem?.item;
  if (props.workEntry.projectedItem && isAdvisorConsultItem(item)) {
    return <AdvisorWorkEntryRow {...props} />;
  }
  const childThreadId =
    item?.type === "notification" ? notificationChildThreadId(item.source) : undefined;
  if (item?.type !== "notification" || childThreadId === undefined) {
    if (workEntryReportsChromeDisconnected(props.workEntry)) {
      return (
        <>
          <WorkEntryLogRow {...props} />
          <ChromeConnectCard environmentId={ctx.activeThreadEnvironmentId} />
        </>
      );
    }
    if (workEntryReportsWorktreesOff(props.workEntry)) {
      return (
        <>
          <WorkEntryLogRow {...props} />
          <WorktreesOffCard />
        </>
      );
    }
    const missingPermission = workEntryComputerUsePermission(props.workEntry);
    if (missingPermission !== undefined) {
      return (
        <>
          <WorkEntryLogRow {...props} />
          <ComputerUsePermissionCard
            permission={missingPermission}
            environmentId={ctx.activeThreadEnvironmentId}
          />
        </>
      );
    }
    return <WorkEntryLogRow {...props} />;
  }
  return (
    <SubagentNotificationLink
      parentRef={scopeThreadRef(ctx.activeThreadEnvironmentId, item.threadId)}
      childThreadId={childThreadId}
      outcome={item.outcome}
      createdAt={props.workEntry.createdAt}
      timestampFormat={ctx.timestampFormat}
      providerStatuses={ctx.providerStatuses}
      onOpenThread={ctx.onOpenThread}
      fallback={<WorkEntryLogRow {...props} />}
    />
  );
});

/**
 * An advisor consult in the work log. Its open state lives in the work-group
 * view state like its sibling rows, so it stays open across a remount.
 */
function AdvisorWorkEntryRow(props: WorkEntryRowProps) {
  const ctx = use(TimelineRowCtx);
  const groupView = use(WorkGroupViewCtx);
  const { workEntry } = props;
  const remembered = groupView?.state ?? ctx.workGroupViewState;
  const opensByDefault = ctx.timelineDetail === "verbose";
  const [toggleState, setToggleState] = useState(() => ({
    opensByDefault,
    toggled: remembered.expandedEntries.has(workEntry.id),
  }));
  if (toggleState.opensByDefault !== opensByDefault) {
    setToggleState({ opensByDefault, toggled: false });
  }
  const expanded = toggleState.toggled !== opensByDefault;
  if (!workEntry.projectedItem) return null;
  return (
    <AdvisorConsultRow
      projectedItem={workEntry.projectedItem}
      environmentId={ctx.activeThreadEnvironmentId}
      cwd={ctx.markdownCwd}
      threadRef={ctx.threadRef}
      providers={ctx.providerStatuses}
      expanded={expanded}
      onExpandedChange={(next) => {
        const toggled = next !== opensByDefault;
        if (groupView) groupView.onToggleEntry(!next);
        else props.onToggleEntry?.(!next);
        if (toggled) remembered.expandedEntries.add(workEntry.id);
        else remembered.expandedEntries.delete(workEntry.id);
        setToggleState({ opensByDefault, toggled });
      }}
      trailing={
        <TimelineRowTimestamp
          createdAt={workEntry.createdAt}
          timestampFormat={ctx.timestampFormat}
        />
      }
    />
  );
}

function WorkEntryLogRow(props: WorkEntryRowProps) {
  const tx = useTx();
  const { workEntry, workspaceRoot, displayLabel } = props;
  const ctx = use(TimelineRowCtx);
  const { threadRef, onImageExpand, timestampFormat } = ctx;
  const {
    retryableWorkspacePreparationRunIds,
    onRetryWorkspacePreparation,
    contextLimitRecovery,
    failureRecovery,
  } = ctx;
  const createdThread =
    workEntry.projectedItem?.item.type === "thread_created"
      ? workEntry.projectedItem.item
      : undefined;
  const notifiedSubagentThreadId =
    workEntry.projectedItem?.item.type === "notification"
      ? notificationChildThreadId(workEntry.projectedItem.item.source)
      : undefined;
  const groupView = use(WorkGroupViewCtx);
  // The view state records toggles; verbose starts every entry open.
  const opensByDefault = ctx.timelineDetail === "verbose";
  const [toggleState, setToggleState] = useState(() => ({
    opensByDefault,
    toggled: groupView?.state.expandedEntries.has(workEntry.id) ?? false,
  }));
  if (toggleState.opensByDefault !== opensByDefault) {
    setToggleState({ opensByDefault, toggled: false });
  }
  const expanded = toggleState.toggled !== opensByDefault;
  const toggleExpanded = () => {
    const next = !expanded;
    const toggled = next !== opensByDefault;
    if (groupView) {
      groupView.onToggleEntry(!next);
      if (toggled) groupView.state.expandedEntries.add(workEntry.id);
      else groupView.state.expandedEntries.delete(workEntry.id);
    } else {
      props.onToggleEntry?.(!next);
    }
    setToggleState({ opensByDefault, toggled });
  };
  const {
    recoveryRuns: warningRecoveryRuns,
    recoveryItems: warningRecoveryItems,
    latestRunId: failureLatestRunId,
    latestRunFailed: failureLatestRunFailed,
    threadSettled,
  } = use(TimelineRowActivityCtx);
  const diffLink = useItemDiffLink(workEntry.projectedItem);
  // A command or path is copied as stored: a quoted no-break space or a trailing newline is part of it.
  const { copyToClipboard, isCopied } = useCopyToClipboard({ preserveBytes: true });
  const failureItem = workEntry.projectedItem?.item;
  if (failureItem?.type === "error" && failureItem.status === "failed") {
    const warning = failureItem.failure.class === "usage_limit";
    const failureMessage = providerFailureDisplayMessage(failureItem.failure);
    // A turn a later run superseded, one on a resolved thread, or an old item
    // of a run that did not fail is history: a quiet line that opens to its
    // cause, with no retry.
    if (
      !warning &&
      timelineFailureIsHistory({
        runId: failureItem.runId,
        latestRunId: failureLatestRunId,
        latestRunFailed: failureLatestRunFailed,
        occurredAt: workEntry.createdAt,
        settled: threadSettled,
        nowMs: Date.now(),
      })
    ) {
      return (
        <WorkLogRow
          data-v2-item-type="error"
          data-v2-error-history="true"
          data-v2-item-visibility={workEntry.projectedItem?.visibility}
          role="button"
          tabIndex={0}
          aria-expanded={expanded}
          onClick={toggleExpanded}
          onKeyDown={(event) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            toggleExpanded();
          }}
          wrapLabel
          icon={<CircleAlertIcon className="size-4 text-muted-foreground" />}
          label={
            <span className="text-sm text-muted-foreground">
              {workEntry.label}
              <span className="text-muted-foreground"> {tx("· earlier turn")}</span>
            </span>
          }
          trailing={
            <TimelineRowTimestamp
              createdAt={workEntry.createdAt}
              timestampFormat={timestampFormat}
              alwaysVisible
            />
          }
        >
          {expanded ? (
            <WorkLogDetails>
              <FailureDetail message={failureMessage} timestampFormat={timestampFormat} />
            </WorkLogDetails>
          ) : null}
        </WorkLogRow>
      );
    }
    const resolved =
      warning && usageWarningResolved(failureItem.runId, warningRecoveryRuns, warningRecoveryItems);
    const resetAt = failureItem.failure.resetAt;
    const resetTime = resetAt ? formatUpcomingTimestamp(resetAt, timestampFormat) : null;
    const retryRunId =
      failureItem.runId !== null &&
      retryableWorkspacePreparationRunIds.has(failureItem.runId) &&
      failureItem.failure.code === ORCHESTRATION_V2_WORKSPACE_PREPARATION_FAILURE_CODE
        ? failureItem.runId
        : null;
    return (
      <WorkLogRow
        data-v2-item-type="error"
        data-v2-item-visibility={workEntry.projectedItem?.visibility}
        wrapLabel
        icon={
          <CircleAlertIcon
            className={cn(
              "size-4",
              resolved
                ? "text-muted-foreground"
                : warning
                  ? "text-warning-foreground"
                  : "text-destructive-foreground",
            )}
          />
        }
        label={
          warning ? (
            <UsageWarningLabel resolved={resolved} resetTime={resetTime} />
          ) : (
            <span className="text-sm font-medium text-destructive-foreground">
              {workEntry.label}
            </span>
          )
        }

        trailing={
          <TimelineRowTimestamp
            createdAt={workEntry.createdAt}
            timestampFormat={timestampFormat}
            alwaysVisible
          />
        }
      >
        {!warning ? (
          <FailureDetail message={failureMessage} timestampFormat={timestampFormat} />
        ) : null}
        {!warning &&
        isContextLimitError(failureItem.failure.message) &&
        contextLimitRecovery?.failureItemId === failureItem.id ? (
          <div className="ms-7 py-1">
            <ContextLimitRecovery recovery={contextLimitRecovery} />
          </div>
        ) : null}
        {/* A missing thread folder has its own repairs; another model fails the same way. */}
        {!warning &&
        isWorkspaceMissingFailureCode(failureItem.failure.code) &&
        failureRecovery?.failureItemId === failureItem.id ? (
          <div className="ms-7 pb-1 empty:hidden">
            <WorkspaceMissingRecovery recovery={failureRecovery.workspaceMissing} />
          </div>
        ) : null}
        {/* A worktree failure has its own Retry; another model cannot fix it. */}
        {!warning &&
        failureItem.failure.code !== ORCHESTRATION_V2_WORKSPACE_PREPARATION_FAILURE_CODE &&
        !isWorkspaceMissingFailureCode(failureItem.failure.code) ? (
          <div className="ms-7 pb-1 empty:hidden">
            <FailureRecovery
              recovery={failureRecovery}
              itemId={failureItem.id}
              runId={failureItem.runId}
              allowContinue={!isContextLimitError(failureItem.failure.message)}
            />
          </div>
        ) : null}
        {retryRunId !== null && onRetryWorkspacePreparation ? (
          <div className="ms-7 pb-1">
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => onRetryWorkspacePreparation(retryRunId)}
            >
              <RotateCcwIcon aria-hidden />
              {tx("Retry")}
            </Button>
          </div>
        ) : null}
      </WorkLogRow>
    );
  }
  const iconConfig = workToneIcon(workEntry.tone);
  const showWarningIndicator = workEntry.sourceActivityKind === "runtime.warning";
  const failureKind = timelineEntryFailureKind(workEntry);
  const showFailedIndicator =
    !showWarningIndicator && (failureKind === "failed" || failureKind === "possible");
  const showDestructiveRowStyle =
    !showWarningIndicator &&
    showFailedIndicator &&
    (workEntrySignalsSevereFailure(workEntry) || !workLogEntryIsToolLike(workEntry));
  const entryIconName =
    showWarningIndicator || showDestructiveRowStyle ? "circle-alert" : workEntryIconName(workEntry);
  const entryToolIcon =
    showWarningIndicator || showDestructiveRowStyle
      ? undefined
      : (workEntry.toolIcon ?? workEntry.toolSource?.icon);
  const isReasoning = workEntry.itemType === "reasoning";
  // The question is the row's identity: a generic "User input submitted"
  // label buries what was asked, so lead with the question text (even over a
  // lone tool row's display label) and keep the answer as the trailing preview.
  const questionHeading = workEntry.questionAnswer
    ? getQuestionTextPreview(workEntry.questionAnswer)
    : "";
  // A lone Read or edit row leads with its path, never a generic "Changed 1 file" (AC-01, AC-03).
  const pathLabel = questionHeading ? null : workEntryPathLabel(workEntry, workspaceRoot);
  const previewText =
    isReasoning && expanded
      ? workEntry.toolLifecycleStatus === "inProgress"
        ? "Thinking"
        : thoughtLabel(workEntry.structuredPayload)
      : questionHeading ||
        (pathLabel
          ? `${pathLabel.verb} ${pathLabel.path}${pathLabel.moreCount > 0 ? ` +${pathLabel.moreCount} more` : ""}`
          : toolActivitySummary(
              workEntry,
              displayLabel ?? workEntryDisplayLabel(workEntry, workspaceRoot),
            ));
  const execution = pathLabel ? null : toolExecutionInput(workEntry);
  // Copy gives the exact full path or command, whatever the row truncates (AC-01, AC-02).
  const copyText = pathLabel ? pathLabel.fullPaths.join("\n") : (execution?.text ?? null);
  const outcomeChip =
    workLogEntryIsToolLike(workEntry) && !showDestructiveRowStyle
      ? workEntryOutcomeChip(workEntry)
      : null;
  const fileChangeItem =
    workEntry.projectedItem?.item.type === "file_change" ? workEntry.projectedItem.item : undefined;
  const openDiffPath = workEntry.changedFiles?.[0] ?? fileChangeItem?.fileName;
  const answerPreview =
    workEntry.questionAnswer && hasQuestionAnswer(workEntry.questionAnswer)
      ? getQuestionAnswerPreview(
          workEntry.questionAnswer,
          workEntry.structuredPayload?.type === "user_input_request"
            ? workEntry.structuredPayload.questions
            : undefined,
        )
      : null;
  // Who answered a resolved approval, form, link or dismissed question card (1550 AC-09).
  const resolvedAnswer = resolvedCardAnswer(
    workEntry.projectedItem?.item ?? workEntry.structuredPayload,
  );
  const viewedImagePath = workEntryViewedImagePath(workEntry);
  const payload = workEntry.structuredPayload;
  const skill =
    payload?.type === "dynamic_tool"
      ? claudeSkillInvocation(payload.toolName, payload.input)
      : undefined;
  // Reads and skills expand to plain text instead of the item inspector. A
  // skill's heading already names it, so only its arguments are left to show.
  const plainOutput =
    toolGroupAction(workEntry) === "read"
      ? workEntryReadOutput(workEntry, workspaceRoot)
      : skill
        ? (skill.args ?? null)
        : undefined;
  const viewedImage =
    viewedImagePath && threadRef
      ? resolveViewedImageAsset(viewedImagePath, {
          threadId: threadRef.threadId,
          workspaceRoot,
        })
      : null;
  const canExpand =
    previewText.trim().length > 0 ||
    (workEntry.itemType === "dynamic_tool" && workEntry.toolData !== undefined) ||
    Boolean(
      workEntryRawCommand(workEntry) ||
      workEntry.command?.trim() ||
      workEntry.detail?.trim() ||
      workEntry.changedFiles?.length ||
      viewedImage,
    );
  const expandedBlocks =
    expanded && !isReasoning
      ? plainOutput !== undefined
        ? plainOutput
          ? [{ label: skill ? "Arguments" : "Files", text: plainOutput }]
          : []
        : toolPresentationBlocks(
            workEntry,
            workspaceRoot,
            previewText,
            viewedImage ? viewedImagePath : null,
          )
      : [];
  // Projected rows expand to the item inspector, so only offer a disclosure
  // when it has something to show, even if that output still has to load.
  // Reads and skills still fetch the output the timeline withheld.
  const plainOutputFetches =
    plainOutput !== undefined &&
    workEntry.projectedItem !== undefined &&
    turnItemNeedsDetailFetch(workEntry.projectedItem.item);
  const canExpandProjectedItem =
    plainOutput !== undefined
      ? Boolean(plainOutput || viewedImage || workEntry.questionAnswer || plainOutputFetches)
      : workEntry.projectedItem === undefined
        ? canExpand
        : isReasoning
          ? Boolean(workEntry.detail?.trim())
          : Boolean(
              viewedImage ||
              workEntry.questionAnswer ||
              turnItemHasDetail(workEntry.projectedItem.item),
            );
  // Reserve destructive row styling for severe failures, not routine tool errors.
  const iconWrapperClass = cn(
    "flex size-4 items-center justify-center",
    showWarningIndicator
      ? "text-warning-foreground"
      : showDestructiveRowStyle
        ? "text-destructive-foreground"
        : showFailedIndicator
          ? failedToolIconClassName
          : workEntry.tone === "tool"
            ? "text-icon-muted"
            : iconConfig.className,
  );
  const headingClass = showWarningIndicator
    ? "font-medium text-warning-foreground"
    : showDestructiveRowStyle
      ? "font-medium text-destructive-foreground"
      : workLogEntryIsToolLike(workEntry)
        ? "text-secondary-label"
        : "text-foreground/80";
  const accessiblePreview = [previewText, answerPreview].filter(Boolean).join(": ");
  const accessibleDisplayText = showFailedIndicator
    ? `${accessiblePreview}, tool call failed`
    : accessiblePreview;
  const rowToggleProps = canExpandProjectedItem
    ? {
        role: "button" as const,
        tabIndex: 0 as const,
        "aria-label": accessibleDisplayText,
        "aria-expanded": expanded,
        onClick: toggleExpanded,
        onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            toggleExpanded();
          }
        },
      }
    : {};

  return (
    <WorkLogRow
      data-v2-item-type={workEntry.projectedItem?.item.type}
      data-v2-item-visibility={workEntry.projectedItem?.visibility}
      {...rowToggleProps}
      wrapLabel={workEntry.itemType === "system_notice"}
      icon={
        <span
          className={iconWrapperClass}
          role={showFailedIndicator ? "img" : undefined}
          aria-label={showFailedIndicator ? tx("Tool call failed") : undefined}
        >
          <ThinkingMarkScopeCtx
            value={{
              runId: workEntry.runId ?? null,
              streaming: isReasoning && workEntry.toolLifecycleStatus === "inProgress",
            }}
          >
            <ToolActivityIconView
              icon={entryToolIcon}
              fallbackName={entryIconName}
              className="block size-4 shrink-0 stroke-2"
              muted
            />
          </ThinkingMarkScopeCtx>
        </span>
      }
      label={
        <div className="min-w-0 flex-1 overflow-hidden">
          <p className="flex min-w-0 w-full items-baseline gap-1.5 text-sm leading-relaxed">
            <span
              className={cn(
                answerPreview ? "min-w-0" : "min-w-0 flex-1",
                pathLabel
                  ? "flex items-baseline gap-1 overflow-hidden"
                  : workEntry.itemType === "system_notice"
                    ? "whitespace-pre-line break-words"
                    : "truncate",
                headingClass,
              )}
              title={
                pathLabel ? pathLabel.fullPaths.join("\n") : execution ? previewText : undefined
              }
            >
              {pathLabel ? (
                <>
                  <span className="shrink-0">{pathLabel.verb}</span>
                  {/* The folders go first; when even the file name does not fit beside
                      "+N more" and the counts, it truncates too, and the row's title has it.
                      Shrink is weighted by width, so a large factor on the folders makes
                      them give way before the file name loses any visible width. */}
                  <MiddleTruncate
                    value={pathLabel.path}
                    showTitle={false}
                    className="[&>span:first-child]:shrink-[1000000] [&>span:last-child]:min-w-0 [&>span:last-child]:shrink [&>span:last-child]:truncate"
                    data-row-path
                  />
                  {pathLabel.moreCount > 0 ? (
                    <span className="shrink-0">
                      {renderRich(tx("+{moreCount} more"), { moreCount: pathLabel.moreCount })}
                    </span>
                  ) : null}
                  {pathLabel.additions !== undefined && pathLabel.deletions !== undefined ? (
                    <DiffStatLabel
                      layout="inline"
                      additions={pathLabel.additions}
                      deletions={pathLabel.deletions}
                      className="shrink-0 text-xs"
                    />
                  ) : null}
                </>
              ) : isReasoning && !expanded ? (
                <ReasoningPreviewMarkdown
                  text={workEntry.detail ?? previewText}
                  fallback={
                    workEntry.toolLifecycleStatus === "inProgress"
                      ? "Thinking"
                      : thoughtLabel(workEntry.structuredPayload)
                  }
                />
              ) : (
                previewText
              )}
            </span>
            {answerPreview ? (
              <span
                className={cn(
                  "min-w-0 truncate",
                  !expanded &&
                    workEntry.questionAnswer &&
                    hasQuestionAnswer(workEntry.questionAnswer)
                    ? "text-foreground"
                    : "text-muted-foreground",
                )}
              >
                {answerPreview}
              </span>
            ) : null}
            {resolvedAnswer ? (
              <CardAnswerLineText
                answeredBy={resolvedAnswer.answeredBy}
                accepted={resolvedAnswer.accepted}
                environmentId={ctx.activeThreadEnvironmentId}
                className="ms-auto min-w-0 truncate"
              />
            ) : null}
          </p>
        </div>
      }
      trailing={
        <>
          {createdThread ? (
            <button
              type="button"
              className="shrink-0 rounded-sm text-sm text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label={`Open ${createdThread.title ?? "created thread"}`}
              onClick={(event) => {
                event.stopPropagation();
                ctx.onOpenThread(createdThread.targetThreadId);
              }}
              onKeyDown={stopRowToggle}
            >
              {tx("Open chat")}
            </button>
          ) : null}
          {notifiedSubagentThreadId ? (
            <InlineButton
              aria-label={tx("Open subagent thread")}
              onClick={(event) => {
                event.stopPropagation();
                ctx.onOpenThread(notifiedSubagentThreadId);
              }}
              onKeyDown={stopRowToggle}
            >
              {tx("Open subagent")}
            </InlineButton>
          ) : null}
          {failureKind === "possible" &&
          !showDestructiveRowStyle &&
          !toolIconAcceptsTint(entryIconName, entryToolIcon) ? (
            <XIcon aria-hidden className={cn("size-3 shrink-0", failedToolIconClassName)} />
          ) : null}
          {outcomeChip ? <WorkEntryOutcomeChip chip={outcomeChip} /> : null}
          <SkillUseVersionTag item={payload} />
          {copyText ? (
            <Button
              size="icon-micro"
              variant="ghost"
              className="shrink-0 text-icon-muted"
              aria-label={
                pathLabel
                  ? pathLabel.fullPaths.length > 1
                    ? tx("Copy paths")
                    : tx("Copy path")
                  : execution?.label === "Script"
                    ? tx("Copy script")
                    : tx("Copy command")
              }
              onClick={(event) => {
                event.stopPropagation();
                copyToClipboard(copyText, undefined);
              }}
              onKeyDown={stopRowToggle}
            >
              {isCopied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
            </Button>
          ) : null}
          {fileChangeItem && diffLink.runId !== null ? (
            <span
              className="shrink-0"
              title={diffLink.diffUnavailableReason ?? undefined}
              data-open-diff-unavailable={diffLink.diffUnavailableReason ?? undefined}
            >
              <InlineButton
                tone="muted"
                className="text-xs"
                disabled={diffLink.diffUnavailableReason !== null}
                aria-label={
                  diffLink.diffUnavailableReason === null
                    ? tx("Open diff")
                    : `Open diff. ${diffLink.diffUnavailableReason}`
                }
                onClick={(event) => {
                  event.stopPropagation();
                  if (diffLink.runId !== null)
                    diffLink.onOpenTurnDiff(diffLink.runId, openDiffPath);
                }}
                onKeyDown={stopRowToggle}
              >
                {tx("Open diff")}
              </InlineButton>
            </span>
          ) : null}
          <TimelineRowTimestamp createdAt={workEntry.createdAt} timestampFormat={timestampFormat} />
          <span
            className={cn(
              "flex size-4 shrink-0 items-center justify-center",
              !canExpandProjectedItem && "invisible",
            )}
            aria-hidden
          >
            <ChevronRightIcon
              className={cn(
                "size-3 shrink-0 text-icon-muted opacity-70 transition-transform duration-200",
                expanded && "rotate-90",
              )}
            />
          </span>
        </>
      }
    >
      {expanded && viewedImage && threadRef ? (
        <WorkLogDetails kind="media">
          <ChatMarkdownAssetImage
            environmentId={threadRef.environmentId}
            resource={viewedImage.resource}
            alt={viewedImage.alt}
            srcFragment={viewedImage.srcFragment}
            workspaceRoot={workspaceRoot}
            maxHeightRem={16}
            onImageExpand={onImageExpand}
          />
        </WorkLogDetails>
      ) : null}
      {expanded && workEntry.questionAnswer ? (
        <QuestionAnswerHistory
          answer={workEntry.questionAnswer}
          questions={
            workEntry.structuredPayload?.type === "user_input_request"
              ? workEntry.structuredPayload.questions
              : undefined
          }
        />
      ) : null}
      {expanded && isReasoning ? <ReasoningTraceContent entries={[workEntry]} /> : null}
      {expanded &&
      !isReasoning &&
      !workEntry.questionAnswer &&
      canExpandProjectedItem &&
      (expandedBlocks.length > 0 ||
        plainOutputFetches ||
        (workEntry.projectedItem && plainOutput === undefined)) ? (
        <WorkLogDetails kind="panel">
          {workEntry.projectedItem && plainOutput === undefined ? (
            <V2ItemInspector
              projectedItem={workEntry.projectedItem}
              environmentId={ctx.activeThreadEnvironmentId}
              cwd={ctx.markdownCwd}
              workspaceRoot={workspaceRoot}
              onOpenThread={ctx.onOpenThread}
              onRollbackCheckpoint={ctx.onRollbackCheckpoint}
              onImageExpand={ctx.onImageExpand}
              onOpenTurnDiff={diffLink.onOpenTurnDiff}
              subagentDiffTarget={diffLink.subagentDiffTarget}
              diffUnavailableReason={diffLink.diffUnavailableReason}
              providerLabel={diffLink.providerLabel}
              streamsToolOutput={diffLink.streamsToolOutput}
              defaultOpenFileSections={verboseOpenFileSections(ctx.timelineDetail)}
            />
          ) : (
            <>
              {expandedBlocks.length > 0 ? (
                <ToolPresentationBlocks blocks={expandedBlocks} />
              ) : null}
              {plainOutputFetches && workEntry.projectedItem ? (
                <FetchedToolOutput
                  projectedItem={workEntry.projectedItem}
                  environmentId={ctx.activeThreadEnvironmentId}
                  onImageExpand={onImageExpand}
                  streamsToolOutput={diffLink.streamsToolOutput}
                />
              ) : null}
            </>
          )}
        </WorkLogDetails>
      ) : null}
    </WorkLogRow>
  );
}

function QuestionAnswerHistory({
  answer,
  questions,
}: {
  answer: import("@specweave-studio/contracts").UserInputAttachmentAnswerPayload;
  /** The card's questions, so an answer reads by the labels that were pressed. */
  questions?: ReadonlyArray<RecommendationQuestionLike & { readonly id: string }> | undefined;
}) {
  const questionById = new Map((questions ?? []).map((question) => [question.id, question]));
  const { activeThreadEnvironmentId } = use(TimelineRowCtx);
  const attachments = useMemo(() => Object.values(answer.attachmentsByQuestionId).flat(), [answer]);
  const resources = useMemo(
    () =>
      attachments.map((attachment) => ({
        _tag: "attachment" as const,
        attachmentId: attachment.id,
      })),
    [attachments],
  );
  const urls = useAssetUrls(activeThreadEnvironmentId, resources);
  return (
    <div className="ms-7 mt-2 space-y-2" onClick={stopRowToggle}>
      {[
        ...new Set([
          ...Object.keys(answer.questionTextById ?? {}),
          ...Object.keys(answer.answers),
          ...Object.keys(answer.attachmentsByQuestionId),
        ]),
      ].map((questionId) => (
        <div key={questionId} className="space-y-1">
          {answer.questionTextById?.[questionId] ? (
            <p className="whitespace-pre-wrap text-sm text-muted-foreground">
              {answer.questionTextById[questionId]}
            </p>
          ) : null}
          {getQuestionAnswerText(answer.answers[questionId]) ? (
            <p className="ms-3 whitespace-pre-wrap text-sm text-muted-foreground">
              {questionAnswerLabels(questionById.get(questionId), answer.answers[questionId]).join(
                ", ",
              )}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {(answer.attachmentsByQuestionId[questionId] ?? []).map((attachment) => {
              const url = urls[attachments.indexOf(attachment)];
              return (
                <a
                  key={attachment.id}
                  href={url ?? undefined}
                  target="_blank"
                  rel="noreferrer"
                  className="text-sm underline"
                >
                  {attachment.type === "image" && url ? (
                    <img
                      src={url}
                      alt={attachment.name}
                      className="h-20 max-w-32 rounded object-contain"
                    />
                  ) : (
                    attachment.name
                  )}
                </a>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
