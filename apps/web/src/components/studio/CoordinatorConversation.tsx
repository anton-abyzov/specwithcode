import {
  coordinatorReplySources,
  type CoordinatorReplySource,
} from "@specweave-studio/shared/coordinatorReplySources";
import { CoordinatorReplySources } from "./CoordinatorReplySources";
import { isMetadataOnlyAssistantMessage } from "../../studio/messagePresentation";
import { ArtifactCards } from "../chat/ThreadArtifacts";
import { useMachineNickname, useMachineNicknames } from "../../studio/machineNickname";
import { coordinatorExecutionLabel } from "../../studio/machineLabels";
import { ConversationMachineContext, senderWithMachine } from "../../studio/conversationMachine";
import { relaySender, sameRelaySenders } from "../../studio/relaySenders";
import { useTx } from "../../i18n";
import { limitContinuationNote } from "../../studio/runIdentity";
import { modelLabel } from "../../studio/shellModel";
import { useEnvironment, useEnvironments } from "../../state/environments";
import { useProviderEntries } from "./shell/ModelBadge";
import {
  projectCoordinatorMessageDisplay,
  projectMessageAuthor,
  type RoutedFrom,
  isWorkerCompletionWake,
  projectReportMessageIds,
  projectSystemNotice,
  returnedFollowUpIds,
} from "../../studio/projectCoordinatorMessageDisplay";
import { ProjectWorkspaceAttachments } from "./ProjectWorkspaceAttachments";
import { ProjectMessageBody } from "./ProjectMessageBody";
import { RelayedMessage } from "./RelayedMessage";
import { RoutineRunCard } from "./RoutineRunCard";
import { CoordinatorDecisionRow } from "./CoordinatorQuestionCard";
import {
  answeredQuestionsByMessageId,
  COORDINATOR_ASKER,
} from "../../studio/coordinatorQuestionAnswers";
import { parseRoutineRunMessage, type RoutineRunMessage } from "../../studio/routineRunMessage";
import { useKnownRoutines } from "../../studio/useKnownRoutines";
import { CollapsibleReport } from "../chat/CollapsibleReport";
import { shouldCollapseReport } from "../chat/longReport";
import { ReportArtifact } from "../chat/ReportArtifact";
import { CoordinatorRunActivity } from "./CoordinatorRunActivity";
import { CheckedWakeLine } from "./CheckedWakeLine";
import {
  checkedWakeReplies,
  coordinatorConversationView,
  groupCheckedWakes,
  withFoldedReplies,
  type CheckedWorker,
  type RunActivity,
} from "../../studio/coordinatorActivity";
import {
  createContext,
  Fragment,
  memo,
  startTransition,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ChevronRightIcon } from "lucide-react";
import {
  coordinatorTurnLayout,
  formatConversationSeparator,
  type CoordinatorTurnLayout,
} from "../../studio/projectCoordinatorTurns";
import { formatChatTimestampTooltip, formatShortTimestamp } from "../../timestampFormat";
import { MessageCopyButton } from "../chat/MessageCopyButton";
import { viewerIso } from "../../viewerDate";
import type {
  ChatAttachment,
  EnvironmentId,
  ScopedThreadRef,
  ThreadId,
  TimelineDetail,
} from "@specweave-studio/contracts";
import type { TimestampFormat } from "@specweave-studio/contracts/settings";
import type { ThreadLinkTarget } from "@specweave-studio/client-runtime/state/threads";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@specweave-studio/client-runtime/state/shell";
import { scopedThreadKey, scopeThreadRef } from "@specweave-studio/client-runtime/environment";
import {
  useThreadProjection,
  useThreadHistory,
  useThreadShell,
  useThreadStatus,
} from "../../state/entities";
import { ShellRunTargetContext, type ShellRunTarget } from "../chat/InlineShellRun";
import { AsyncResult } from "effect/reactivity";
import { useAtomCommand } from "../../state/use-atom-command";
import { threadEnvironment } from "../../state/threads";
import { useClientSettings } from "../../hooks/useSettings";
import { useTimelineDetail } from "../../timelineDetail";
import { prepareProjectMarkdown } from "../../studio/projectWorkspaceModel";
import { type CoordinatorAttention } from "../../studio/projectCoordinatorThreads";
import { ProjectThreadCard, ProjectThreadChip } from "./ProjectThreadCards";
import { RemoteWorkerCardList } from "./RemoteWorkerCards";
import { CoordinatorAccessWaiting } from "./CoordinatorAccessWaiting";
import { useAccessWaitingThreads } from "../../studio/accessWaiting";
import { AuthOrchestrationOperateScope } from "@specweave-studio/contracts";
import { useEnvironmentScope } from "../../state/session";
import { dismissStudioRemoteWorker, useProjectRemoteWorkers } from "../../studio/fleet";
import { placeRemoteWorkers } from "../../studio/remoteWorkerCards";
import { CoordinatorMessageCard, CoordinatorOutgoingMessages } from "./CoordinatorMessageCard";
import {
  CoordinatorMessagesFilterSwitch,
  CoordinatorMessagesOnly,
  useConversationCoordinatorMessages,
  usePeerMessagePlacement,
} from "./ConversationCoordinatorMessages";
import {
  CONVERSATION_END_BAND_PX,
  conversationIsAtEnd,
  forgetReadingPlaces,
  useConversationFollow,
} from "./useConversationFollow";
import { JumpToLatestButton } from "../chat/JumpToLatestButton";
import { linkedThreadIds, newThreadsByMessage } from "../../studio/projectThreadMentions";
import { resolveStudioThreadLink } from "../../studio/studioThreadLinks";
import { type CoordinatorTurnFailure } from "../../studio/coordinatorTurnState";
import { CoordinatorFailureCard, type CoordinatorFix } from "./CoordinatorFailureCard";
import ChatMarkdown, {
  type ChatMarkdownContextReference,
  type ChatMarkdownThreadLink,
} from "../ChatMarkdown";
import { useConversationFindQuery } from "../find/conversationFindStore";
import { useStructuralValue } from "../../hooks/useStructuralValue";
import type { CoordinatorProgress } from "../../studio/coordinatorProgress";
import { CoordinatorWorking } from "./CoordinatorWorking";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { Button, InlineButton } from "../ui/button";

type CoordinatorMessage = NonNullable<
  ReturnType<typeof useThreadProjection>
>["projection"]["messages"][number];

const EMPTY_MESSAGES: readonly CoordinatorMessage[] = [];
const EMPTY_REMOTE_WORKER_THREADS: readonly EnvironmentThreadShell[] = [];
const EMPTY_IDS: readonly ThreadId[] = [];
const NO_SOURCES: readonly CoordinatorReplySource[] = [];

/**
 * How many of the latest messages a conversation mounts at first, and how many
 * more each step up reveals. A long coordinator otherwise mounts its whole
 * history, every message a Markdown tree, in one commit whenever it opens.
 */
export const COORDINATOR_MESSAGE_WINDOW = 30;
const COORDINATOR_MESSAGE_WINDOW_STEP = 40;
/** Older pages one "Load earlier messages" may fetch while they hold no message to show. */
const COORDINATOR_HISTORY_PAGES_PER_LOAD = 10;
/** How many messages each coordinator conversation mounted, for the page's lifetime. */
const keptMessageWindows = new Map<string, number>();

/** Forgets every conversation's kept window and place, as a fresh page load would. */
export function forgetCoordinatorPlaces(): void {
  keptMessageWindows.clear();
  forgetReadingPlaces();
}

/**
 * The project's threads by ID, for the chips, cards and links inside messages.
 * They follow a thread's status from here, so a status change renders them and
 * leaves every message's Markdown as it was.
 */
const CoordinatorThreadsContext = createContext<ReadonlyMap<string, EnvironmentThreadShell>>(
  new Map(),
);

/** `machine`: the coordinator's own; chips name another thread's machine (1427). */
function CoordinatorContexts(props: {
  workers: ReadonlyMap<string, EnvironmentThreadShell>;
  shellRunTarget: ShellRunTarget | null;
  machine: string;
  children: React.ReactNode;
}) {
  return (
    <CoordinatorThreadsContext.Provider value={props.workers}>
      <ConversationMachineContext value={props.machine}>
        <ShellRunTargetContext value={props.shellRunTarget}>{props.children}</ShellRunTargetContext>
      </ConversationMachineContext>
    </CoordinatorThreadsContext.Provider>
  );
}

/**
 * The same threads with the same IDs, titles and dates, in any order: all a
 * message's links resolve by. Order is ignored because a status change moves a
 * thread between the list's groups, and links find threads by ID or unique title.
 */
function sameLinkThreads(
  kept: readonly EnvironmentThreadShell[],
  next: readonly EnvironmentThreadShell[],
): boolean {
  if (kept.length !== next.length) return false;
  const byId = new Map(kept.map((thread) => [`${thread.environmentId}:${thread.id}`, thread]));
  return next.every((other) => {
    const thread = byId.get(`${other.environmentId}:${other.id}`);
    return (
      thread !== undefined &&
      thread.projectId === other.projectId &&
      thread.title === other.title &&
      thread.deletedAt === other.deletedAt &&
      thread.createdAt === other.createdAt
    );
  });
}

/**
 * Puts the reader back where they were, measured from the conversation's end,
 * after older messages mounted above them. Chromium keeps that place itself by
 * scroll anchoring, but never from the very top, and a browser without scroll
 * anchoring never does: the conversation would show the oldest of the new
 * messages, and its marker at the top would mount the next ones at once.
 */
function keepDistanceFromEnd(scroller: HTMLElement, fromEnd: number): void {
  const anchored =
    scroller.scrollTop > 0 &&
    typeof CSS !== "undefined" &&
    typeof CSS.supports === "function" &&
    CSS.supports("overflow-anchor", "auto");
  if (!anchored) scroller.scrollTop = scroller.scrollHeight - fromEnd;
}

export function CoordinatorConversation({
  project,
  coordinatorId,
  workers,
  remoteWorkerThreads = EMPTY_REMOTE_WORKER_THREADS,
  peerThreads = EMPTY_REMOTE_WORKER_THREADS,
  environmentThreads,
  onOpenThread,
  canChange,
  onCreatePullRequest,
  onOpenPullRequest,
  attention,
  onOpenCoordinatorPage,
  onAttentionAction,
  onOpenCoordinatorActivity,
  failure,
  onRetry,
  onSwitchModel,
  switchDisabled = false,
  retrying,
  retryDisabled,
  fix,
  progress,
  empty,
}: {
  project: EnvironmentProject;
  coordinatorId: ThreadId;
  workers: readonly EnvironmentThreadShell[];
  /** This project's worker threads on other machines, so their access requests show here too. */
  remoteWorkerThreads?: readonly EnvironmentThreadShell[];
  /** Linked machines' threads, so a message's chips show their live status. */
  peerThreads?: readonly EnvironmentThreadShell[];
  /** Every thread of the project's environment, live or deleted, that a link may name. */
  environmentThreads: readonly ThreadLinkTarget[];
  onOpenThread: (id: ThreadId, environmentId?: EnvironmentId) => void;
  /** Source control can be changed on this host, and it is connected. */
  canChange: boolean;
  onCreatePullRequest: (thread: EnvironmentThreadShell) => void;
  onOpenPullRequest: (url: string) => void;
  /** What the coordinator waits on the person for; native controls open inside this pane. */
  attention: CoordinatorAttention | null;
  /** Opens the coordinator's native review controls inside the main pane. */
  onOpenCoordinatorPage: () => void;
  /** What the notice button does; the coordinator page when not given. */
  onAttentionAction?: () => void;
  onOpenCoordinatorActivity: (runId: string) => void;
  /** The coordinator's latest run failed; the host keeps that on the run, not as a message. */
  failure: CoordinatorTurnFailure | null;
  onRetry: () => void;
  onSwitchModel?: (() => void) | undefined;
  switchDisabled?: boolean;
  retrying: boolean;
  retryDisabled: boolean;
  /** The one-click fix for the coordinator's provider, when it cannot run on its machine. */
  fix?: CoordinatorFix | null;
  /** What the coordinator is doing while its turn runs; null when it is idle. */
  progress: CoordinatorProgress | null;
  /** What to say before the first message. */
  empty: React.ReactNode;
}) {
  const ref = useMemo(
    () => scopeThreadRef(project.environmentId, coordinatorId),
    [project.environmentId, coordinatorId],
  );
  const thread = useThreadProjection(ref);
  const coordinatorShell = useThreadShell(ref);
  const history = useThreadHistory(ref);
  const status = useThreadStatus(ref);
  const load = useAtomCommand(threadEnvironment.loadEarlierHistory);
  const allMessages = thread?.projection.messages ?? EMPTY_MESSAGES;
  // A worker finishing wakes the coordinator, but the person sees it on the
  // worker's status and in a notification that opens it, not as a card here.
  const messages = useMemo(
    () => allMessages.filter((message) => !isWorkerCompletionWake(message)),
    [allMessages],
  );
  const executionEnvironment = useEnvironment(project.environmentId);
  const { environments: sourceEnvironments } = useEnvironments();
  const canOpenSource = useCallback(
    (id: string) =>
      (id === project.environmentId
        ? executionEnvironment
        : sourceEnvironments.find((environment) => environment.environmentId === id)
      )?.connection.phase === "connected",
    [executionEnvironment, sourceEnvironments, project.environmentId],
  );
  // A command in the coordinator's reply runs on the project's host, in its folder.
  const coordinatorRuntimeMode = coordinatorShell?.runtimeMode ?? null;
  // A project with no folder has nowhere to run it, so its commands stay plain text.
  const shellRunTarget = useMemo<ShellRunTarget | null>(
    () =>
      project.workspaceRoot === null
        ? null
        : {
            environmentId: project.environmentId,
            threadId: coordinatorId,
            cwd: project.workspaceRoot,
            worktreePath: null,
            runtimeMode: coordinatorRuntimeMode,
          },
    [coordinatorId, coordinatorRuntimeMode, project.environmentId, project.workspaceRoot],
  );
  const executionProviders = useProviderEntries(project.environmentId);
  const working = progress !== null && failure === null;
  // A thread the coordinator started this turn is announced by a card under its message;
  // a thread that already existed is a link. Both open the thread in the right pane.
  const reportIds = useMemo(() => projectReportMessageIds(allMessages), [allMessages]);
  // Links resolve by IDs and titles only, so a status change or a resend keeps
  // this list, and with it every message's text and Markdown.
  const linkWorkers = useStructuralValue(workers, sameLinkThreads);
  // Relay senders, local and remote, as they live and run now (1427).
  const senders = useStructuralValue(
    useMemo(() => [...workers, ...remoteWorkerThreads], [workers, remoteWorkerThreads]),
    sameRelaySenders,
  );
  const workersById = useMemo(
    () => new Map(workers.map((worker) => [worker.id as string, worker])),
    [workers],
  );
  const runs = thread?.projection.runs;
  const turnItems = thread?.projection.turnItems;
  const failedActivityRunIds = useMemo(
    () =>
      new Set([
        ...(runs ?? []).filter((run) => run.status === "failed").map((run) => run.id as string),
        ...(turnItems ?? [])
          .filter((item) => item.status === "failed" && item.runId !== null)
          .map((item) => item.runId as string),
      ]),
    [runs, turnItems],
  );
  const machineLabel = useMachineNickname(project.environmentId, executionEnvironment?.label);
  // The profile and model the failed run used, so its card can name them.
  const failedRun = failure ? runs?.find((run) => run.id === failure.runId) : undefined;
  const failedRunLabel = failedRun
    ? modelLabel(
        executionProviders.get(failedRun.modelSelection.instanceId) ?? null,
        failedRun.modelSelection.instanceId,
        failedRun.modelSelection.model,
      ).full
    : null;
  const machineNames = useMachineNicknames();
  const tx = useTx();
  // Threads waiting on an access card, said once at the end of the conversation.
  const accessWaiting = useAccessWaitingThreads(
    workers,
    remoteWorkerThreads,
    coordinatorId,
    machineNames,
  );
  const hasRoutineRuns = messages.some((message) => message.scheduledTaskId !== undefined);
  const routines = useKnownRoutines(project.environmentId, hasRoutineRuns);
  const prepared = useMemo(() => {
    const describeRun = (selection: { instanceId: string; model: string }) =>
      modelLabel(
        executionProviders.get(selection.instanceId) ?? null,
        selection.instanceId,
        selection.model,
      );
    return messages.map((message) => {
      // A request the usage-limit rule resent reads as one line, not a second copy of it.
      const notice =
        message.createdBy === "user"
          ? limitContinuationNote(message, runs ?? [], describeRun)
          : projectSystemNotice(message);
      const display = projectCoordinatorMessageDisplay(message, project, linkWorkers, machineNames);
      const text = prepareProjectMarkdown(notice ?? display.text, linkWorkers, environmentThreads);
      // "Coordinator on M4 · model" for a reply, "To M4's coordinator" for what was sent (1427).
      const words =
        message.createdBy === "user" || message.role === "assistant"
          ? coordinatorExecutionLabel(message, runs ?? [], machineLabel, executionProviders)
          : null;
      const executionLabel = words && tx(words.text, words.values);
      // A fired routine reads as a card: its name, its check and its folded instructions.
      const routine: RoutineRunMessage | null =
        notice === null && message.role === "user" && message.scheduledTaskId !== undefined
          ? parseRoutineRunMessage(message, routines.get(message.scheduledTaskId))
          : null;
      const routineCadence =
        message.scheduledTaskId === undefined
          ? null
          : (routines.get(message.scheduledTaskId)?.cadence ?? null);
      return { message, notice, display, text, executionLabel, routine, routineCadence };
    });
  }, [
    messages,
    runs,
    executionProviders,
    project,
    linkWorkers,
    environmentThreads,
    machineLabel,
    machineNames,
    routines,
    tx,
  ]);
  const timelineDetail = useTimelineDetail(scopedThreadKey(ref));
  // Linear in the history, and only rebuilt when it or the level changes.
  const view = useMemo(
    () =>
      coordinatorConversationView({
        messages: messages.map((message) => ({
          ...message,
          notice: message.createdBy !== "user" && projectSystemNotice(message) !== null,
        })),
        turnItems: turnItems ?? [],
        runs: runs ?? [],
        detail: timelineDetail,
      }),
    [messages, turnItems, runs, timelineDetail],
  );
  const replySources = useMemo(
    () =>
      coordinatorReplySources(
        [
          ...allMessages,
          ...(turnItems ?? [])
            .filter((item) => item.type === "notification")
            .map((item) => ({
              id: item.id,
              role: "system",
              runId: item.runId,
              notification: item,
            })),
        ],
        project.environmentId,
        coordinatorId,
      ),
    [allMessages, turnItems, project.environmentId, coordinatorId],
  );
  const openReplySource = useCallback(
    (id: string, environmentId: string) =>
      onOpenThread(id as ThreadId, environmentId as EnvironmentId),
    [onOpenThread],
  );
  const sourceTitleState = useRef({ linkWorkers, environmentId: project.environmentId });
  sourceTitleState.current = { linkWorkers, environmentId: project.environmentId };
  const sourceTitle = useCallback((id: string, environmentId: string) => {
    const current = sourceTitleState.current;
    return environmentId === current.environmentId
      ? current.linkWorkers.find((thread) => thread.id === id)?.title
      : undefined;
  }, []);
  // Results only: a reply to a worker wake that only says it is still going is one line.
  const checkedWakes = useMemo(
    () =>
      timelineDetail === "concise"
        ? checkedWakeReplies(
            allMessages.map((message) => ({
              id: message.id,
              role: message.role,
              runId: message.runId ?? null,
              text: message.text,
              createdBy: message.createdBy,
              wake: isWorkerCompletionWake(message),
              notification: message.notification ?? undefined,
              attachmentCount: message.attachments?.length ?? 0,
            })),
          )
        : null,
    [allMessages, timelineDetail],
  );
  // A follow-up the coordinator only passed back to its own worker is left out with its reply.
  const hidden = useMemo(() => {
    const returned = returnedFollowUpIds(messages, project, linkWorkers, turnItems ?? []);
    return returned.size === 0
      ? view.hiddenMessageIds
      : new Set([...view.hiddenMessageIds, ...returned]);
  }, [messages, project, linkWorkers, turnItems, view]);
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  // Separators, "Worked for" lines and action rows follow the messages that show.
  const turns = useMemo(
    () =>
      coordinatorTurnLayout(
        messages
          .filter((message) => !hidden.has(message.id))
          .map((message) => ({
            id: message.id,
            role: message.role,
            createdAt: message.createdAt,
            updatedAt: message.updatedAt,
            streaming: message.streaming,
            notice: message.createdBy !== "user" && projectSystemNotice(message) !== null,
          })),
      ),
    [messages, hidden],
  );
  const messagesById = useMemo(
    () => new Map(messages.map((message) => [message.id as string, message])),
    [messages],
  );
  const newThreads = useMemo(
    () =>
      newThreadsByMessage(
        prepared.map(({ message, notice, text }) => ({
          id: message.id,
          role: notice === null ? message.role : "system",
          linked: notice === null ? linkedThreadIds(text) : [],
          createdAt: message.createdAt,
          updatedAt: message.updatedAt,
        })),
        linkWorkers,
      ),
    [prepared, linkWorkers],
  );
  const answeredQuestions = useMemo(
    () => answeredQuestionsByMessageId(turnItems ?? []),
    [turnItems],
  );
  // Concise: a reply that shows carries the cards and files of the replies it hides.
  const rows = useMemo(
    () =>
      prepared
        .filter(({ message }) => !hidden.has(message.id))
        .map((row) => ({
          ...row,
          announcedKey: withFoldedReplies(
            view,
            row.message.id,
            newThreads.get(row.message.id) ?? EMPTY_IDS,
            (id) => newThreads.get(id) ?? EMPTY_IDS,
          ).join("\n"),
          attachments: withFoldedReplies(
            view,
            row.message.id,
            row.message.attachments,
            (id) => messagesById.get(id)?.attachments ?? [],
          ),
          // " · M5" after a sender on another machine than the coordinator's (1427).
          senderTitle: senderWithMachine(
            relaySender(row.message.senderThreadId, senders),
            project.environmentId,
          ),
          // The question this message answered: a card answer folds into it.
          decision: answeredQuestions.get(row.message.id) ?? null,
        })),
    [prepared, view, hidden, newThreads, messagesById, senders, answeredQuestions, project],
  );
  const [openChecked, setOpenChecked] = useState<ReadonlySet<string>>(() => new Set());
  const toggleChecked = useCallback((leaderId: string, open: boolean) => {
    setOpenChecked((current) => {
      if (current.has(leaderId) === open) return current;
      const next = new Set(current);
      if (open) next.add(leaderId);
      else next.delete(leaderId);
      return next;
    });
  }, []);
  // Each worker started on another machine sits under the reply of the turn that
  // started it, so later messages follow it rather than stacking under it.
  const remote = useProjectRemoteWorkers(project.environmentId, project.id);
  const canDismissRemoteWorkers = useEnvironmentScope(
    project.environmentId,
    AuthOrchestrationOperateScope,
  );
  const handleDismissRemoteWorker = useMemo(
    () =>
      canDismissRemoteWorkers
        ? (workerId: string) =>
            dismissStudioRemoteWorker(project.environmentId, project.id, workerId).then(
              () => undefined,
            )
        : undefined,
    [canDismissRemoteWorkers, project.environmentId, project.id],
  );
  const peer = useConversationCoordinatorMessages(project, onOpenThread, timestampFormat, [
    ...workers,
    ...remoteWorkerThreads,
    ...peerThreads,
  ]);
  const [peerOnly, setPeerOnly] = useState(false);
  // Only the latest messages mount; scrolling up or "Show earlier" mounts more.
  // A find in this conversation mounts them all, so every match can be found, and
  // they stay mounted once it closes: the match it went to stays where it is.
  const [scope, setScope] = useState<HTMLDivElement | null>(null);
  // Follows the end only while the reader is there; a reader further up stays put.
  const lastMessage = messages.at(-1);
  const ownSend = messages.findLast(
    (message) =>
      message.createdBy === "user" &&
      message.creationSource === "web" &&
      message.role === "user" &&
      !message.senderThreadId &&
      !message.scheduledTaskId,
  );
  const placeKey = `${project.environmentId}:${coordinatorId}`;
  const latest = useConversationFollow(scope, {
    contentKey: `${messages.length}:${lastMessage?.id}:${lastMessage?.updatedAt}:${working}:${failure?.runId}:${attention?.reason}`,
    ownSendKey: ownSend?.id ?? null,
    resetKey: placeKey,
  });
  const findQuery = useConversationFindQuery(scope);
  // A page unmounted after the reader went further back mounts as many again,
  // so the message they were reading is there to return to.
  const [windowSize, setWindowSize] = useState(
    () => keptMessageWindows.get(placeKey) ?? COORDINATOR_MESSAGE_WINDOW,
  );
  // A reader further up keeps every message mounted: what arrives grows the
  // window instead of pushing the oldest out from above the message they read.
  const [mountedRows, setMountedRows] = useState(rows.length);
  if (rows.length !== mountedRows) {
    setMountedRows(rows.length);
    if (latest.away && rows.length > mountedRows)
      setWindowSize(windowSize + rows.length - mountedRows);
  }
  useEffect(() => {
    keptMessageWindows.set(placeKey, windowSize);
  }, [placeKey, windowSize]);
  if (findQuery && windowSize < rows.length) setWindowSize(rows.length);
  const firstShown = findQuery ? 0 : Math.max(0, rows.length - windowSize);
  // Concise mode can retain only the last split reply, so choose among rendered rows.
  const firstSourceReplyIds = useMemo(() => {
    const runs = new Set<string>();
    const ids = new Set<string>();
    for (const row of rows.slice(firstShown)) {
      if (
        row.decision?.folded ||
        row.message.role !== "assistant" ||
        !row.message.runId ||
        isMetadataOnlyAssistantMessage(
          row.message,
          Boolean(row.announcedKey) || row.attachments.length > 0,
        )
      )
        continue;
      if (!runs.has(row.message.runId)) ids.add(row.message.id);
      runs.add(row.message.runId);
    }
    return ids;
  }, [rows, firstShown]);
  // Checked lines next to each other about one worker read as one line.
  const checkedGroups = useMemo(() => {
    // Find reads every reply, so nothing folds while it is open.
    if (checkedWakes === null || findQuery) return null;
    const shown = rows.slice(firstShown).filter((row) => !row.decision?.folded);
    // A reply announcing a new thread or carrying files keeps its card in view.
    const eligible = new Map<string, CheckedWorker>();
    for (const row of shown) {
      const worker = checkedWakes.get(row.message.id);
      const sources = replySources.get(row.message.id) ?? NO_SOURCES;
      // A folded row must not hide additional sources. Group by scoped identity only.
      if (
        worker !== undefined &&
        !row.announcedKey &&
        row.attachments.length === 0 &&
        sources.length <= 1
      ) {
        const source = sources[0];
        eligible.set(
          row.message.id,
          source?.kind === "thread"
            ? {
                threadId: JSON.stringify([source.environmentId, source.threadId]),
                title:
                  sourceTitle(source.threadId, source.environmentId) ||
                  source.title ||
                  worker.title,
              }
            : sources.length === 0
              ? worker
              : { ...worker, threadId: null },
        );
      }
    }
    return groupCheckedWakes(
      shown.map((row) => row.message.id),
      eligible,
    );
  }, [rows, firstShown, checkedWakes, findQuery, replySources, sourceTitle]);
  // A card whose turn is not mounted waits for it; an active one shows at the end meanwhile.
  const remotePlacement = useMemo(
    () =>
      placeRemoteWorkers(
        remote.workers.filter((worker) => worker.state !== "disposed"),
        rows.slice(firstShown).map((row) => row.message),
        coordinatorId,
      ),
    [remote.workers, rows, firstShown, coordinatorId],
  );
  const threadRowsReady =
    thread !== null &&
    thread !== undefined &&
    !(rows.length === 0 && (status === "empty" || status === "synchronizing"));
  const placement = usePeerMessagePlacement(
    peer,
    rows,
    firstShown,
    history.hasMoreHistory,
    threadRowsReady,
  );
  const { cards: peerCards, outgoing, incomingRest, card: peerCard } = placement;
  // Where the reader was, measured from the end, while older messages are on their
  // way, and how many messages the window held when they were asked for.
  const keptPlace = useRef<{ fromEnd: number; windowSize: number } | null>(null);
  const showEarlier = useCallback(() => {
    if (scope !== null)
      keptPlace.current = {
        fromEnd: scope.scrollHeight - scope.scrollTop,
        windowSize: keptPlace.current?.windowSize ?? windowSize,
      };
    startTransition(() => setWindowSize((size) => size + COORDINATOR_MESSAGE_WINDOW_STEP));
  }, [scope, windowSize]);
  useEffect(() => {
    if (scope === null) return;
    const track = () => {
      const kept = keptPlace.current;
      // A hidden page's conversation reads as scrolled to the top.
      if (scope.clientHeight === 0) return;
      if (kept !== null)
        keptPlace.current = { ...kept, fromEnd: scope.scrollHeight - scope.scrollTop };
    };
    scope.addEventListener("scroll", track, { passive: true });
    return () => scope.removeEventListener("scroll", track);
  }, [scope]);
  // Older messages mounted above the reader: keep the reader's place.
  useLayoutEffect(() => {
    const kept = keptPlace.current;
    if (kept === null || scope === null || windowSize <= kept.windowSize) return;
    keptPlace.current = null;
    keepDistanceFromEnd(scope, kept.fromEnd);
  }, [windowSize, scope]);
  const hasEarlier = firstShown > 0;
  const firstRowId: string | undefined = rows[0]?.message.id;
  // A page can hold only tool steps of one long turn, or messages this view
  // hides, so a load keeps fetching until an older message shows, and shows
  // every message it brought instead of asking for "Show earlier" next.
  const [reveal, setReveal] = useState<{
    /** The oldest row when the load began; an older one ahead of it ends the load. */
    readonly first: string | undefined;
    readonly pages: number;
    readonly waiting: boolean;
  } | null>(null);
  const loadPage = useCallback(
    (first: string | undefined, pages: number) => {
      setReveal({ first, pages, waiting: true });
      void load({
        environmentId: project.environmentId,
        input: { threadId: coordinatorId },
      }).then((result) =>
        setReveal((current) =>
          current === null || current.pages !== pages
            ? current
            : AsyncResult.isSuccess(result) && result.value._tag === "loaded"
              ? { ...current, waiting: false }
              : null,
        ),
      );
    },
    [load, project.environmentId, coordinatorId],
  );
  const loadEarlierMessages = useCallback(() => {
    if (scope !== null)
      keptPlace.current = { fromEnd: scope.scrollHeight - scope.scrollTop, windowSize };
    loadPage(firstRowId, 1);
  }, [scope, windowSize, loadPage, firstRowId]);
  useLayoutEffect(() => {
    if (reveal === null || reveal.waiting || history.loading) return;
    // A live reply grows the rows too, so only a new oldest row counts.
    if (firstRowId !== reveal.first) {
      setReveal(null);
      if (windowSize < rows.length) {
        setWindowSize(rows.length);
      } else if (keptPlace.current !== null && scope !== null) {
        // Every message was already mounted, so no window step restores the place.
        keepDistanceFromEnd(scope, keptPlace.current.fromEnd);
        keptPlace.current = null;
      }
    } else if (history.hasMoreHistory && reveal.pages < COORDINATOR_HISTORY_PAGES_PER_LOAD) {
      loadPage(reveal.first, reveal.pages + 1);
    } else {
      setReveal(null);
    }
  }, [
    reveal,
    firstRowId,
    rows.length,
    history.loading,
    history.hasMoreHistory,
    loadPage,
    windowSize,
    scope,
  ]);
  const revealing = reveal !== null;
  // Scrolling near the top mounts the next older messages. The marker is keyed by
  // the window, so each step observes it afresh and keeps going while the top stays
  // in view. The conversation is the scroller: the margin reaches above its own
  // top only when it is the observer's root.
  const earlierSentinelIntersectingRef = useRef(false);
  const earlierRootRef = useRef<HTMLElement | null>(null);
  const observeEarlier = useCallback(
    (sentinel: HTMLDivElement) => {
      if (typeof IntersectionObserver === "undefined") return;
      const root = sentinel.parentElement;
      if (root === null) return;
      earlierRootRef.current = root;
      earlierSentinelIntersectingRef.current = false;
      const observer = new IntersectionObserver(
        (entries) => {
          const isIntersecting = entries.some((entry) => entry.isIntersecting);
          earlierSentinelIntersectingRef.current = isIntersecting;
          if (!isIntersecting) return;
          // A page kept hidden for another project reads as scrolled to its top;
          // mounting older messages then would push the reader back on return.
          if (root.clientHeight === 0) return;
          // Do not auto-cascade earlier messages when content fits in the viewport
          // or the reader is still at the bottom; they can click the button or
          // scroll up toward the top to load more.
          const overflows = root.scrollHeight > root.clientHeight + CONVERSATION_END_BAND_PX;
          if (!overflows || conversationIsAtEnd(root)) return;
          earlierSentinelIntersectingRef.current = false;
          showEarlier();
        },
        { root, rootMargin: "400px 0px 0px 0px" },
      );
      observer.observe(sentinel);
      return () => {
        observer.disconnect();
        earlierSentinelIntersectingRef.current = false;
        if (earlierRootRef.current === root) earlierRootRef.current = null;
      };
    },
    [showEarlier],
  );
  // Short scroll ranges (<400px overflow) can already intersect the sentinel at the bottom.
  // Once the reader scrolls away from the end band, evaluate that pending intersection once.
  useEffect(() => {
    if (!latest.away || !hasEarlier || !earlierSentinelIntersectingRef.current) return;
    const root = earlierRootRef.current;
    if (root === null || root.clientHeight === 0) return;
    const overflows = root.scrollHeight > root.clientHeight + CONVERSATION_END_BAND_PX;
    if (!overflows || conversationIsAtEnd(root)) return;
    earlierSentinelIntersectingRef.current = false;
    showEarlier();
  }, [latest.away, hasEarlier, firstShown, showEarlier]);
  return (
    <CoordinatorContexts
      workers={workersById}
      shellRunTarget={shellRunTarget}
      machine={project.environmentId}
    >
      <div
        ref={setScope}
        className="project-conversation"
        aria-label="Coordinator conversation"
        data-conversation-find-scope=""
        aria-busy={status === "empty" || status === "synchronizing"}
      >
        {/* A block row that centers its button: a button is inline, so the column's
            auto margins would leave it at the left edge, stretched to the column. */}
        {hasEarlier ? (
          <div
            key={firstShown}
            ref={observeEarlier}
            className="mb-3 flex justify-center"
            data-coordinator-earlier=""
          >
            <Button variant="outline" size="sm" onClick={showEarlier}>
              {firstShown === 1 ? "Show 1 earlier message" : `Show ${firstShown} earlier messages`}
            </Button>
          </div>
        ) : history.hasMoreHistory ? (
          <div className="mb-3 flex justify-center" data-coordinator-earlier="">
            <Button
              variant="outline"
              size="sm"
              disabled={history.loading || revealing}
              onClick={loadEarlierMessages}
            >
              {history.loading || revealing ? "Loading…" : "Load earlier messages"}
            </Button>
          </div>
        ) : null}
        {history.error && <p role="alert">{history.error}</p>}
        {!thread && (
          <p className="project-muted" role="status">
            Loading the retained coordinator…
          </p>
        )}
        {peer.linked ? (
          <CoordinatorMessagesFilterSwitch card={peer.card} on={peerOnly} onChange={setPeerOnly} />
        ) : null}
        {peerOnly ? <CoordinatorMessagesOnly card={peer.card} /> : null}
        {thread && messages.length === 0 && !history.hasMoreHistory ? empty : null}
        {(peerOnly ? [] : rows.slice(firstShown)).map((row) => (
          <Fragment key={row.message.id}>
            {row.decision ? (
              <>
                <TurnSeparator
                  at={turns.get(row.message.id)?.separatorAt}
                  timestampFormat={timestampFormat}
                />
                <CoordinatorDecisionRow
                  item={row.decision.item}
                  askedBy={COORDINATOR_ASKER}
                  cwd={project.workspaceRoot ?? undefined}
                  threadRef={ref}
                />
              </>
            ) : null}
            {row.decision?.folded ? null : peerCards.has(row.message.id) ? (
              <CoordinatorMessageCard {...peerCard} messages={peerCards.get(row.message.id)!} />
            ) : (
              <CheckedWakeLine
                group={checkedGroups?.get(row.message.id)}
                rowId={row.message.id}
                openGroups={openChecked}
                onToggle={toggleChecked}
                sources={replySources.get(row.message.id) ?? NO_SOURCES}
                onOpenSource={openReplySource}
                resolveTitle={sourceTitle}
                canOpenSource={canOpenSource}
              >
                <CoordinatorMessageRow
                  message={row.message}
                  replySources={
                    firstSourceReplyIds.has(row.message.id)
                      ? (replySources.get(row.message.id) ?? NO_SOURCES)
                      : NO_SOURCES
                  }
                  onOpenSource={openReplySource}
                  resolveSourceTitle={sourceTitle}
                  canOpenSource={canOpenSource}
                  notice={row.notice}
                  text={row.text}
                  displayText={row.display.text}
                  sourceThreadId={row.display.sourceThread?.id ?? null}
                  sourceThreadTitle={row.display.sourceThread?.title ?? null}
                  routedFrom={row.display.routedFrom}
                  senderTitle={row.senderTitle}
                  executionLabel={row.executionLabel}
                  routine={row.routine}
                  routineCadence={row.routineCadence}
                  announcedKey={row.announcedKey}
                  attachments={row.attachments}
                  turn={turns.get(row.message.id)}
                  separatorAbove={row.decision !== null}
                  activity={view.activityByMessageId.get(row.message.id)}
                  failedActivity={
                    row.message.runId != null && failedActivityRunIds.has(row.message.runId)
                  }
                  isReport={reportIds.has(row.message.id)}
                  timelineDetail={timelineDetail}
                  timestampFormat={timestampFormat}
                  environmentId={project.environmentId}
                  projectId={project.id}
                  workspaceRoot={project.workspaceRoot}
                  threadRef={ref}
                  coordinatorId={coordinatorId}
                  linkWorkers={linkWorkers}
                  linkTargets={environmentThreads}
                  canChange={canChange}
                  onOpenThread={onOpenThread}
                  onCreatePullRequest={onCreatePullRequest}
                  onOpenPullRequest={onOpenPullRequest}
                  onOpenCoordinatorPage={onOpenCoordinatorPage}
                  onOpenCoordinatorActivity={onOpenCoordinatorActivity}
                />
              </CheckedWakeLine>
            )}
            <RemoteWorkerCardList
              workers={remotePlacement.byMessage.get(row.message.id) ?? []}
              onOpenThread={onOpenThread}
              onDismiss={handleDismissRemoteWorker}
            />
            <CoordinatorOutgoingMessages
              {...peerCard}
              messages={outgoing.byRow.get(row.message.id) ?? []}
            />
          </Fragment>
        ))}
        {peerOnly ? null : <CoordinatorOutgoingMessages {...peerCard} messages={outgoing.rest} />}
        {peerOnly ? null : <CoordinatorMessageCard {...peerCard} messages={incomingRest} />}
        <RemoteWorkerCardList
          workers={remotePlacement.live}
          onOpenThread={onOpenThread}
          onDismiss={handleDismissRemoteWorker}
        />
        <CoordinatorAccessWaiting
          entries={accessWaiting}
          onOpenThread={(waiting) => onOpenThread(waiting.id, waiting.environmentId)}
        />
        {view.liveActivity && working ? (
          <CoordinatorRunActivity
            live
            activity={view.liveActivity}
            onOpenCoordinatorPage={onOpenCoordinatorActivity}
          />
        ) : null}
        {working && <CoordinatorWorking progress={progress} />}
        {attention && attention.reason !== "failed" && (
          <div
            className="project-notice"
            role="status"
            data-coordinator-attention={attention.reason}
          >
            <p>
              <strong>{attention.message}</strong>
            </p>
            {attention.action !== null && (
              <Button
                variant="outline"
                size="sm"
                className="mt-2"
                onClick={onAttentionAction ?? onOpenCoordinatorPage}
              >
                {attention.action}
              </Button>
            )}
          </div>
        )}
        {failure && (
          <CoordinatorFailureCard
            failure={failure}
            machineLabel={machineLabel}
            profileLabel={failedRunLabel}
            onRetry={onRetry}
            onSwitchModel={onSwitchModel}
            switchDisabled={switchDisabled}
            retrying={retrying}
            retryDisabled={retryDisabled}
            fix={fix ?? null}
          />
        )}
        {latest.away && !latest.atEnd ? (
          <div className="project-conversation-latest" data-coordinator-latest="">
            <JumpToLatestButton unseen={latest.unseen} onJump={latest.jumpToLatest} />
          </div>
        ) : null}
      </div>
    </CoordinatorContexts>
  );
}

/** A centered time line where the conversation picks up after a pause. */
function TurnSeparator({
  at,
  timestampFormat,
}: {
  readonly at: string | null | undefined;
  readonly timestampFormat: TimestampFormat;
}) {
  if (!at) return null;
  return (
    <p className="sws-turn-separator">
      <time dateTime={at}>
        {formatConversationSeparator(at, (iso) => formatShortTimestamp(iso, timestampFormat))}
      </time>
    </p>
  );
}

/**
 * One message of the conversation. Its props are the message and plain values
 * derived from it, so a keystroke, a send or another thread's update leaves it,
 * and the Markdown inside it, as it was.
 */
const CoordinatorMessageRow = memo(function CoordinatorMessageRow({
  message,
  replySources,
  onOpenSource,
  resolveSourceTitle,
  canOpenSource,
  notice,
  text,
  displayText,
  sourceThreadId,
  sourceThreadTitle,
  routedFrom,
  senderTitle,
  executionLabel,
  routine,
  routineCadence,
  announcedKey,
  attachments,
  turn,
  separatorAbove,
  activity,
  failedActivity,
  isReport,
  timelineDetail,
  timestampFormat,
  environmentId,
  projectId,
  workspaceRoot,
  threadRef,
  coordinatorId,
  linkWorkers,
  linkTargets,
  canChange,
  onOpenThread,
  onCreatePullRequest,
  onOpenPullRequest,
  onOpenCoordinatorPage,
  onOpenCoordinatorActivity,
}: {
  readonly message: CoordinatorMessage;
  readonly replySources: readonly CoordinatorReplySource[];
  readonly onOpenSource: (id: string, environmentId: string) => void;
  readonly resolveSourceTitle: (id: string, environmentId: string) => string | undefined;
  readonly canOpenSource: (id: string) => boolean;
  /** The one line a resent or system message reads as, instead of its text. */
  readonly notice: string | null;
  readonly text: string;
  /** The text as written, before thread links were resolved. */
  readonly displayText: string;
  readonly sourceThreadId: ThreadId | null;
  readonly sourceThreadTitle: string | null;
  /** Set when the personal assistant routed this request here from its own conversation. */
  readonly routedFrom: RoutedFrom | null;
  readonly senderTitle: string | null;
  readonly executionLabel: string | null;
  /** A fired routine's message split into its parts; it renders as a card. */
  readonly routine: RoutineRunMessage | null;
  readonly routineCadence: string | null;
  /** The threads this message announces with cards, one ID per line. */
  readonly announcedKey: string;
  readonly attachments: ReadonlyArray<ChatAttachment>;
  readonly turn: CoordinatorTurnLayout | undefined;
  /** The answered question card above this message carries its time line. */
  readonly separatorAbove: boolean;
  readonly activity: RunActivity | undefined;
  readonly failedActivity: boolean;
  readonly isReport: boolean;
  /** How much of a worker's long message shows folded (Concise folds soonest). */
  readonly timelineDetail: TimelineDetail;
  readonly timestampFormat: TimestampFormat;
  readonly environmentId: EnvironmentProject["environmentId"];
  readonly projectId: EnvironmentProject["id"];
  /** Null when the project has no folder attached. */
  readonly workspaceRoot: string | null;
  readonly threadRef: ScopedThreadRef;
  readonly coordinatorId: ThreadId;
  /** The project's threads as links resolve them: IDs and titles, not live state. */
  readonly linkWorkers: readonly EnvironmentThreadShell[];
  readonly linkTargets: readonly ThreadLinkTarget[];
  readonly canChange: boolean;
  readonly onOpenThread: (id: ThreadId) => void;
  readonly onCreatePullRequest: (thread: EnvironmentThreadShell) => void;
  readonly onOpenPullRequest: (url: string) => void;
  readonly onOpenCoordinatorPage: () => void;
  readonly onOpenCoordinatorActivity: (runId: string) => void;
}) {
  const announced = useMemo(
    () => (announcedKey === "" ? EMPTY_IDS : (announcedKey.split("\n") as ThreadId[])),
    [announcedKey],
  );
  // Every thread of this project a message names is a chip with its status dot,
  // including one a card below announces, and opens in the right pane.
  const renderReference = useCallback(
    (reference: ChatMarkdownContextReference) => (
      <CoordinatorReferenceChip
        reference={reference}
        announced={announced}
        onOpenThread={onOpenThread}
      />
    ),
    [announced, onOpenThread],
  );
  // A `studio://thread/` link to another project's thread, or to one that is gone,
  // falls back to the standard chip, which opens it elsewhere or says why it cannot.
  // A link to this coordinator reads as its label: the page already shows it.
  const renderThreadLink = useCallback(
    (link: ChatMarkdownThreadLink) => {
      if (link.candidates.includes(coordinatorId)) return <span>{link.label}</span>;
      const resolved = resolveStudioThreadLink(
        linkWorkers,
        link.candidates,
        link.label,
        null,
        linkTargets,
      );
      return resolved.kind === "thread" ? (
        <CoordinatorWorkerChip
          threadId={resolved.id}
          label={link.label}
          announced={announced.includes(resolved.id)}
          onOpenThread={onOpenThread}
        />
      ) : null;
    },
    [announced, coordinatorId, linkWorkers, linkTargets, onOpenThread],
  );
  const separator = separatorAbove ? null : (
    <TurnSeparator at={turn?.separatorAt} timestampFormat={timestampFormat} />
  );
  if (notice !== null)
    return (
      <>
        {separator}
        <div className="project-inline-notice" role="status" data-follow-anchor={message.id}>
          <ChatMarkdown
            formatDates={message.role === "assistant"}
            text={text}
            cwd={workspaceRoot ?? undefined}
            threadRef={threadRef}
            isStreaming={false}
            renderContextReference={renderReference}
            renderThreadLink={renderThreadLink}
          />
        </div>
      </>
    );
  if (isMetadataOnlyAssistantMessage(message, announced.length > 0 || attachments.length > 0)) {
    return message.runId ? (
      <button
        type="button"
        className="sws-turn-summary"
        data-metadata-only-activity
        onClick={() => onOpenCoordinatorActivity(message.runId!)}
      >
        <span>{failedActivity ? "Turn failed · View activity" : "View activity"}</span>
        <ChevronRightIcon aria-hidden />
      </button>
    ) : null;
  }
  const author = projectMessageAuthor(message);
  const runId = message.runId;
  // A worker's message reads as a quiet relayed note, not a bubble, so the
  // person's own messages stay primary. A routine run and a long report keep their cards.
  const relay =
    author === "Message from a worker" &&
    routine === null &&
    !message.streaming &&
    !message.id.startsWith("async-answer:") &&
    !(isReport && shouldCollapseReport(text));
  return (
    <>
      {separator}
      <article
        className={`project-message project-message-${routine !== null ? "routine" : relay ? "relay" : message.role}`}
        data-follow-anchor={message.id}
      >
        {relay ? null : <h3>{author}</h3>}
        {message.role === "assistant" && (
          <CoordinatorReplySources
            sources={replySources}
            onOpenThread={onOpenSource}
            resolveTitle={resolveSourceTitle}
            canOpenThread={canOpenSource}
          />
        )}
        {turn?.workedFor ? (
          // The turn's tool calls live on the coordinator's page, like a folded turn.
          <button
            type="button"
            className="sws-turn-summary"
            onClick={() => (runId ? onOpenCoordinatorActivity(runId) : onOpenCoordinatorPage())}
          >
            <span>{turn.workedFor}</span>
            <ChevronRightIcon aria-hidden />
          </button>
        ) : null}
        {executionLabel !== null ? (
          <p className="project-muted" data-request-execution>
            {executionLabel}
          </p>
        ) : null}
        {author === "Message from a worker" && !relay && message.senderThreadId && (
          <MessageThreadLink
            threadId={message.senderThreadId}
            prefix="Sent by"
            fallbackLabel="View sending thread"
            onOpen={() => onOpenThread(message.senderThreadId!)}
          />
        )}
        {routedFrom !== null && (
          <p className="project-muted" data-routed-from>
            Routed by {routedFrom.assistantTitle}
            {routedFrom.note ? ` · ${routedFrom.note}` : ""}
          </p>
        )}
        {sourceThreadId !== null && (
          <MessageThreadLink
            threadId={sourceThreadId}
            prefix="From"
            fallbackLabel={`From ${sourceThreadTitle}`}
            fallbackAriaLabel={`Open source thread ${sourceThreadTitle}`}
            onOpen={() => onOpenThread(sourceThreadId)}
          />
        )}
        {routine !== null && message.scheduledTaskId !== undefined ? (
          <RoutineRunCard
            run={routine}
            environmentId={environmentId}
            taskId={message.scheduledTaskId}
            cadence={routineCadence}
            fullText={displayText}
            time={
              <time dateTime={viewerIso(message.createdAt) ?? undefined}>
                {formatShortTimestamp(viewerIso(message.createdAt) ?? "", timestampFormat)}
              </time>
            }
            renderMarkdown={(part) => (
              <ChatMarkdown
                text={part}
                cwd={workspaceRoot ?? undefined}
                threadRef={threadRef}
                isStreaming={false}
                lineBreaks
                parseRawHtml={false}
                renderContextReference={renderReference}
                renderThreadLink={renderThreadLink}
              />
            )}
          />
        ) : author === "Message from a worker" &&
          isReport &&
          !message.streaming &&
          shouldCollapseReport(text) ? (
          <ReportArtifact
            createdAt={viewerIso(message.createdAt) ?? undefined}
            source={
              message.senderThreadId
                ? { environmentId, projectId, threadId: message.senderThreadId }
                : null
            }
            text={text}
            fallbackTitle={senderTitle ?? "Worker report"}
            renderMarkdown={(part) => (
              <ChatMarkdown
                formatDates={message.role === "assistant"}
                text={part}
                cwd={workspaceRoot ?? undefined}
                threadRef={threadRef}
                isStreaming={false}
                renderContextReference={renderReference}
                renderThreadLink={renderThreadLink}
              />
            )}
            renderAttachments={() => (
              <ArtifactCards threadRef={threadRef} cwd={workspaceRoot ?? undefined} text={text} />
            )}
          >
            <ChatMarkdown
              formatDates={message.role === "assistant"}
              mediaFallback={message.role !== "user"}
              text={text}
              cwd={workspaceRoot ?? undefined}
              threadRef={threadRef}
              isStreaming={false}
              renderContextReference={renderReference}
              renderThreadLink={renderThreadLink}
            />
          </ReportArtifact>
        ) : relay ? (
          <RelayedMessage
            label={
              senderTitle?.trim() ? `Message from ${senderTitle.trim()}` : "Message from a thread"
            }
            source="thread"
            view={
              message.senderThreadId
                ? { label: "View thread", onOpen: () => onOpenThread(message.senderThreadId!) }
                : null
            }
            createdAt={viewerIso(message.createdAt) ?? undefined}
            timestampFormat={timestampFormat}
            original={message.text}
            text={text}
            detail={timelineDetail}
            renderMarkdown={(part) => (
              <ChatMarkdown
                text={part}
                className="text-muted-foreground"
                cwd={workspaceRoot ?? undefined}
                threadRef={threadRef}
                isStreaming={false}
                lineBreaks
                parseRawHtml={false}
                renderContextReference={renderReference}
                renderThreadLink={renderThreadLink}
              />
            )}
          />
        ) : (
          <ProjectMessageBody
            text={displayText}
            // The person's own long prompts fold; a worker's follows its own rule above.
            collapsible={message.role === "user" && author !== "Message from a worker"}
          >
            <CollapsibleReport
              text={text}
              streaming={message.streaming}
              enabled={message.role !== "user" && isReport}
              expandLabel="Show full message"
            >
              <ChatMarkdown
                formatDates={message.role === "assistant"}
                mediaFallback={message.role !== "user"}
                text={text}
                cwd={workspaceRoot ?? undefined}
                threadRef={threadRef}
                isStreaming={message.streaming}
                lineBreaks={message.role === "user"}
                parseRawHtml={message.role !== "user"}
                renderContextReference={renderReference}
                renderThreadLink={renderThreadLink}
              />
            </CollapsibleReport>
          </ProjectMessageBody>
        )}
        {announced.length > 0 ? (
          <ul className="sws-thread-cards" aria-label="Threads started">
            {announced.map((id) => (
              <AnnouncedThreadCard
                key={id}
                threadId={id}
                projectRoot={workspaceRoot}
                canChange={canChange}
                onOpenThread={onOpenThread}
                onCreatePullRequest={onCreatePullRequest}
                onOpenPullRequest={onOpenPullRequest}
              />
            ))}
          </ul>
        ) : null}
        <ProjectWorkspaceAttachments environmentId={environmentId} attachments={attachments} />
        {activity ? (
          <CoordinatorRunActivity
            activity={activity}
            onOpenCoordinatorPage={onOpenCoordinatorActivity}
          />
        ) : null}
        {turn?.endsTurn ? (
          <div className="sws-turn-actions">
            <MessageCopyButton
              text={text}
              copyQuotedReply={message.role === "assistant"}
              variant="ghost"
              size="icon-xs"
            />
            {turn.settledAt ? (
              <Tooltip>
                <TooltipTrigger render={<time dateTime={turn.settledAt} tabIndex={0} />}>
                  {formatShortTimestamp(turn.settledAt, timestampFormat)}
                </TooltipTrigger>
                <TooltipPopup>
                  {formatChatTimestampTooltip(turn.settledAt, timestampFormat)}
                </TooltipPopup>
              </Tooltip>
            ) : null}
          </div>
        ) : null}
      </article>
    </>
  );
});

/** A thread of this project a message names: a chip with its live status dot. */
function CoordinatorWorkerChip({
  threadId,
  label,
  announced,
  onOpenThread,
}: {
  threadId: ThreadId;
  label: string;
  /** A card below this message announces the thread too. */
  announced: boolean;
  onOpenThread: (id: ThreadId) => void;
}) {
  const thread = useContext(CoordinatorThreadsContext).get(threadId);
  if (!thread) return <span>{label}</span>;
  return (
    <ProjectThreadChip
      thread={thread}
      label={label}
      className={announced ? "sws-thread-mention" : undefined}
      onOpen={() => onOpenThread(thread.id)}
    />
  );
}

/** A `studio-context://` reference: a chip for one of this project's threads, else its label. */
function CoordinatorReferenceChip({
  reference,
  announced,
  onOpenThread,
}: {
  reference: ChatMarkdownContextReference;
  announced: readonly ThreadId[];
  onOpenThread: (id: ThreadId) => void;
}) {
  // `workers` holds no coordinator, so a link to it reads as its label.
  const thread = useContext(CoordinatorThreadsContext).get(reference.contextId);
  if (reference.kind !== "thread" || !thread) return <span>{reference.label}</span>;
  return (
    <ProjectThreadChip
      thread={thread}
      label={reference.label}
      className={announced.includes(thread.id) ? "sws-thread-mention" : undefined}
      onOpen={() => onOpenThread(thread.id)}
    />
  );
}

/** The card under the message that started a thread, with that thread's live state. */
function AnnouncedThreadCard({
  threadId,
  projectRoot,
  canChange,
  onOpenThread,
  onCreatePullRequest,
  onOpenPullRequest,
}: {
  threadId: ThreadId;
  projectRoot: string | null;
  canChange: boolean;
  onOpenThread: (id: ThreadId) => void;
  onCreatePullRequest: (thread: EnvironmentThreadShell) => void;
  onOpenPullRequest: (url: string) => void;
}) {
  const thread = useContext(CoordinatorThreadsContext).get(threadId);
  if (!thread) return null;
  return (
    <li>
      <ProjectThreadCard
        thread={thread}
        projectRoot={projectRoot}
        canChange={canChange}
        onOpen={() => onOpenThread(threadId)}
        onCreatePullRequest={() => onCreatePullRequest(thread)}
        onOpenPullRequest={onOpenPullRequest}
      />
    </li>
  );
}

/**
 * The thread a message came from, above the message: a chip with its status dot
 * when it is one of the project's threads, else the plain link it always was
 * (the coordinator is not one of `workers`, and opens as the main conversation).
 */
function MessageThreadLink({
  threadId,
  prefix,
  fallbackLabel,
  fallbackAriaLabel,
  onOpen,
}: {
  threadId: ThreadId;
  prefix: string;
  fallbackLabel: string;
  fallbackAriaLabel?: string;
  onOpen: () => void;
}) {
  const thread = useContext(CoordinatorThreadsContext).get(threadId);
  if (thread)
    return (
      <span className="project-message-source">
        <span className="project-message-source-prefix">{prefix}</span>{" "}
        <ProjectThreadChip
          thread={thread}
          label={thread.title.trim() || "Untitled thread"}
          onOpen={onOpen}
        />
      </span>
    );
  return (
    <InlineButton aria-label={fallbackAriaLabel} onClick={onOpen}>
      {fallbackLabel}
    </InlineButton>
  );
}
