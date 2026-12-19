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
  isClientCancellation,
  routineCoordinatorMessage,
  coordinatorFrameAction,
  legacyPeerAction,
  coordinatorActionText,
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
import {
  checkedWakeReplies,
  coordinatorConversationView,
  type RunActivity,
} from "../../studio/coordinatorActivity";
import {
  Fragment,
  memo,
  startTransition,
  useCallback,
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
import { useCoordinatorHistory } from "./conciseCoordinatorHistory";
import { AsyncResult } from "effect/reactivity";
import { useAtomCommand } from "../../state/use-atom-command";
import { threadEnvironment } from "../../state/threads";
import { useClientSettings } from "../../hooks/useSettings";
import { useTimelineDetail } from "../../timelineDetail";
import { prepareProjectMarkdown } from "../../studio/projectWorkspaceModel";
import { type CoordinatorAttention } from "../../studio/projectCoordinatorThreads";
import {
  CoordinatorThreadsContext,
  CoordinatorWorkerChip,
  CoordinatorReferenceChip,
  AnnouncedThreadCard,
  MessageThreadLink,
} from "./CoordinatorThreadLinks";
import { RemoteWorkerCardList } from "./RemoteWorkerCards";
import { CoordinatorAccessWaiting } from "./CoordinatorAccessWaiting";
import { useAccessWaitingThreads } from "../../studio/accessWaiting";
import { AuthOrchestrationOperateScope } from "@specweave-studio/contracts";
import { useEnvironmentScope } from "../../state/session";
import { dismissStudioRemoteWorker, useProjectRemoteWorkers } from "../../studio/fleet";
import { placeRemoteWorkers, remoteWorkerCardStatus } from "../../studio/remoteWorkerCards";
import { coordinatorMessageRow } from "../../studio/coordinatorMessages";
import { CoordinatorMessageCard, CoordinatorOutgoingMessages } from "./CoordinatorMessageCard";
import {
  CoordinatorMessagesFilterSwitch,
  CoordinatorMessagesOnly,
  CoordinatorActions,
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
import { Button } from "../ui/button";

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
/** How many messages each coordinator conversation mounted, for the page's lifetime. */
const keptMessageWindows = new Map<string, number>();

/** Forgets every conversation's kept window and place, as a fresh page load would. */
export function forgetCoordinatorPlaces(): void {
  keptMessageWindows.clear();
  forgetReadingPlaces();
}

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
  const [scope, setScope] = useState<HTMLDivElement | null>(null);
  const findQuery = useConversationFindQuery(scope);
  const timelineDetail = useTimelineDetail(scopedThreadKey(ref));
  const concise = timelineDetail === "concise";
  const allMessages = thread?.projection.messages ?? EMPTY_MESSAGES;
  // A worker finishing wakes the coordinator, but the person sees it on the
  // worker's status and in a notification that opens it, not as a card here.
  const messages = useMemo(
    () =>
      allMessages.filter((message) => {
        if (
          message.notification?.outcome === "failed" ||
          message.notification?.outcome === "cancelled"
        )
          return true;
        return !isWorkerCompletionWake(message);
      }),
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
  // No-news replies to automatic wake-ups stay available in the full timeline.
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
  const hidden = useMemo(
    () => (concise ? null : returnedFollowUpIds(messages, project, linkWorkers, turnItems ?? [])),
    [concise, messages, project, linkWorkers, turnItems],
  );
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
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
  const candidates = useMemo(
    () =>
      prepared
        .filter(({ message }) => !hidden?.has(message.id))
        .map((row) => ({
          ...row,
          announcedKey: (newThreads.get(row.message.id) ?? EMPTY_IDS).join("\n"),
          attachments: row.message.attachments,
          // " · M5" after a sender on another machine than the coordinator's (1427).
          senderTitle: senderWithMachine(
            relaySender(row.message.senderThreadId, senders),
            project.environmentId,
          ),
          // The question this message answered: a card answer folds into it.
          decision: answeredQuestions.get(row.message.id) ?? null,
        })),
    [prepared, hidden, newThreads, senders, answeredQuestions, project],
  );
  // Resolve visibility before windowing. A page of empty assistant turns,
  // internal notices or hidden tool retries must not consume any visible slots.
  const errors = useMemo(() => {
    const result = new Map<string, string>();
    if (!concise) return result;
    const failed = new Set(
      (runs ?? []).filter((run) => run.status === "failed").map((run) => run.id),
    );
    for (const item of turnItems ?? []) {
      if (
        item.type !== "error" ||
        !item.runId ||
        !failed.has(item.runId) ||
        item.runId === failure?.runId
      )
        continue;
      const text = item.failure.message.trim();
      if (text && !isClientCancellation(text)) result.set(item.runId, text);
    }
    return result;
  }, [concise, runs, turnItems, failure?.runId]);
  const peer = useConversationCoordinatorMessages(project, onOpenThread, timestampFormat, [
    ...workers,
    ...remoteWorkerThreads,
    ...peerThreads,
  ]);
  const [showPeerMessages, setShowPeerMessages] = useState(false);
  const peerOnly = !concise && showPeerMessages;
  const { card, byId } = peer;
  const visiblePeer = useMemo(() => {
    if (!concise) return { card, byId };
    const all = card.all.filter(
      (entry) =>
        entry.direction === "incoming" &&
        (entry.userStep || entry.kind === "problem") &&
        coordinatorActionText(entry.userStep?.text ?? entry.subject),
    );
    const actions = new Map(all.map((entry) => [entry.id, entry]));
    // A digest is anchored by its first record, which can be a hidden finding.
    const byRun = new Map(all.map((entry) => [entry.wokenRunId, entry]));
    for (const { message } of candidates) {
      const posted = coordinatorMessageRow(message.id);
      if (!posted?.digest) continue;
      const run = byId.get(posted.recordId)?.wokenRunId;
      const action = run && byRun.get(run);
      if (action) actions.set(posted.recordId, action);
    }
    return { byId: actions, card: { ...card, all } };
  }, [concise, card, byId, candidates]);
  const rows = useMemo(() => {
    if (!concise) return candidates;
    const remaining = new Map(errors);
    return candidates.flatMap((row) => {
      const { message } = row;
      if (row.decision) return [row];
      const posted = coordinatorMessageRow(message.id);
      if (posted && visiblePeer.byId.has(posted.recordId)) return [row];
      const notice = (text: string) => [{ ...row, notice: text, text }];
      if (/^coordinator-message(?:-digest)?:/.test(message.id)) {
        const action = coordinatorFrameAction(message.text);
        return action ? notice(action) : [];
      }
      const human =
        message.role === "user" &&
        (message.createdBy === "user" || message.id.startsWith("async-answer:"));
      if (human) return row.attachments.length || row.text.trim() ? [row] : [];
      if (
        message.role === "user" &&
        message.createdBy === "agent" &&
        !message.notification &&
        !row.routine
      )
        return [];
      if (message.notification || message.role === "system") {
        const action = legacyPeerAction(message.notification ?? { summary: message.text });
        if (action !== undefined) return action ? notice(action) : [];
      }
      if (row.attachments.length || row.announcedKey) return [row];
      if (checkedWakes?.has(message.id) && (replySources.get(message.id)?.length ?? 0) <= 1)
        return [];
      if (!row.text.trim()) {
        const reason = message.runId && remaining.get(message.runId);
        if (!reason || !message.runId) return [];
        remaining.delete(message.runId);
        return notice(reason);
      }
      return routineCoordinatorMessage(message) ? [] : [row];
    });
  }, [concise, candidates, errors, checkedWakes, replySources, visiblePeer.byId]);
  // Separators, "Worked for" lines and action rows follow the messages that show.
  const turns = useMemo(
    () =>
      coordinatorTurnLayout(
        rows.map(({ message, notice }) => ({
          id: message.id,
          role: message.role,
          createdAt: message.createdAt,
          updatedAt: message.updatedAt,
          streaming: message.streaming,
          notice: notice !== null,
        })),
      ),
    [rows],
  );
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
  // Only the latest messages mount; scrolling up or "Show earlier" mounts more.
  // A find in this conversation mounts them all, so every match can be found, and
  // they stay mounted once it closes: the match it went to stays where it is.
  // Follows the end only while the reader is there; a reader further up stays put.
  const lastMessage = rows.at(-1)?.message;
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
    contentKey: `${lastMessage?.id}:${lastMessage?.updatedAt}:${working}:${failure && !(concise && isClientCancellation(failure.message)) ? failure.runId : ""}:${attention?.reason}`,
    // Pulling the first old user message into a partial window is not a new send.
    ownSendKey: ownSend === lastMessage ? (ownSend?.id ?? null) : null,
    resetKey: placeKey,
  });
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
  // A card whose turn is not mounted waits for it; an active one shows at the end meanwhile.
  const remotePlacement = useMemo(
    () =>
      placeRemoteWorkers(
        remote.workers.filter((worker) => {
          if (worker.state === "disposed") return false;
          if (!concise) return true;
          const { tone } = remoteWorkerCardStatus(worker);
          return tone === "waiting" || tone === "failed" || tone === "unknown";
        }),
        rows.slice(firstShown).map((row) => row.message),
        coordinatorId,
      ),
    [remote.workers, rows, firstShown, coordinatorId, concise],
  );
  const threadRowsReady =
    thread !== null &&
    thread !== undefined &&
    !(rows.length === 0 && (status === "empty" || status === "synchronizing"));
  const placement = usePeerMessagePlacement(
    visiblePeer,
    rows,
    firstShown,
    history.hasMoreHistory,
    threadRowsReady,
  );
  const { cards: peerCards, outgoing, incomingRest, card: peerCard } = placement;
  const hasEarlier = firstShown > 0;
  const loadPage = useCallback(async () => {
    const result = await load({
      environmentId: project.environmentId,
      input: { threadId: coordinatorId },
    });
    return AsyncResult.isSuccess(result) && result.value._tag === "loaded";
  }, [load, project.environmentId, coordinatorId]);
  const reveal = useCallback(
    (size: number) => setWindowSize((current) => Math.max(size, current)),
    [],
  );
  const historyScope = JSON.stringify([
    placeKey,
    timelineDetail,
    Boolean(findQuery),
    peerOnly,
    history.generation ?? 0,
  ]);
  const { begin, revealing } = useCoordinatorHistory({
    scope: historyScope,
    ready: threadRowsReady && !peerOnly && (status === "live" || status === "cached"),
    concise,
    rows,
    windowSize,
    history,
    load: loadPage,
    reveal,
    legacyFirst: allMessages[0]?.id,
    initialSize: COORDINATOR_MESSAGE_WINDOW,
    step: COORDINATOR_MESSAGE_WINDOW_STEP,
  });
  // One request can mount local rows and then several server pages, even
  // without increasing windowSize. Preserve a real row so replies arriving
  // below it do not count as prepended height. Cards can lack a DOM anchor.
  const firstId = rows[firstShown]?.message.id;
  const keptPlace = useRef<{
    scope: string;
    firstId: string | undefined;
    anchor: HTMLElement | null;
    top: number;
    fromEnd: number;
  } | null>(null);
  const rememberPlace = useCallback(() => {
    if (!scope) return;
    const anchor = scope.querySelector<HTMLElement>("[data-follow-anchor]");
    keptPlace.current = {
      scope: historyScope,
      firstId,
      anchor,
      top: anchor?.getBoundingClientRect().top ?? 0,
      fromEnd: scope.scrollHeight - scope.scrollTop,
    };
  }, [scope, firstId, historyScope]);
  const showEarlier = useCallback(() => {
    rememberPlace();
    startTransition(() => setWindowSize((size) => size + COORDINATOR_MESSAGE_WINDOW_STEP));
  }, [rememberPlace]);
  useEffect(() => {
    if (!scope) return;
    const track = () => {
      const kept = keptPlace.current;
      if (!kept || !scope.clientHeight) return;
      kept.fromEnd = scope.scrollHeight - scope.scrollTop;
      kept.top = kept.anchor?.getBoundingClientRect().top ?? 0;
    };
    scope.addEventListener("scroll", track, { passive: true });
    return () => scope.removeEventListener("scroll", track);
  }, [scope]);
  useLayoutEffect(() => {
    const kept = keptPlace.current;
    if (!kept) return;
    if (!scope || kept.scope !== historyScope) {
      keptPlace.current = null;
      return;
    }
    if (firstId !== kept.firstId) {
      if (kept.anchor?.isConnected && kept.anchor.getClientRects().length) {
        scope.scrollTop += kept.anchor.getBoundingClientRect().top - kept.top;
      } else {
        scope.scrollTop = scope.scrollHeight - kept.fromEnd;
      }
      kept.firstId = firstId;
    }
    if (!revealing) keptPlace.current = null;
  }, [scope, historyScope, firstId, revealing]);
  const loadEarlierMessages = () => {
    if (hasEarlier) showEarlier();
    else rememberPlace();
    if (concise || !hasEarlier) begin();
  };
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
            <Button variant="outline" size="sm" onClick={loadEarlierMessages} disabled={revealing}>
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
        {peer.linked && !concise ? (
          <CoordinatorMessagesFilterSwitch
            card={peer.card}
            on={peerOnly}
            onChange={setShowPeerMessages}
          />
        ) : null}
        {peerOnly ? <CoordinatorMessagesOnly card={peer.card} /> : null}
        {thread && rows.length === 0 && !history.hasMoreHistory ? empty : null}
        {(peerOnly ? [] : rows.slice(firstShown)).map((row) => {
          return (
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
              {peerCards.has(row.message.id) ? (
                concise ? (
                  <CoordinatorActions messages={peerCards.get(row.message.id)!} />
                ) : (
                  <CoordinatorMessageCard {...peerCard} messages={peerCards.get(row.message.id)!} />
                )
              ) : row.decision?.folded ? null : (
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
          );
        })}
        {peerOnly ? null : <CoordinatorOutgoingMessages {...peerCard} messages={outgoing.rest} />}
        {peerOnly ? null : concise ? (
          <CoordinatorActions messages={incomingRest} />
        ) : (
          <CoordinatorMessageCard {...peerCard} messages={incomingRest} />
        )}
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
        {failure && !(concise && isClientCancellation(failure.message)) && (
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
    return timelineDetail !== "concise" && message.runId ? (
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
        {relay ? null : timelineDetail === "concise" && executionLabel ? (
          <Tooltip>
            <TooltipTrigger render={<h3 tabIndex={0} />}>{author}</TooltipTrigger>
            <TooltipPopup>{executionLabel}</TooltipPopup>
          </Tooltip>
        ) : (
          <h3>{author}</h3>
        )}
        {message.role === "assistant" && (
          <CoordinatorReplySources
            sources={replySources}
            onOpenThread={onOpenSource}
            resolveTitle={resolveSourceTitle}
            canOpenThread={canOpenSource}
          />
        )}
        {timelineDetail !== "concise" && turn?.workedFor ? (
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
        {timelineDetail !== "concise" && executionLabel !== null ? (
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
