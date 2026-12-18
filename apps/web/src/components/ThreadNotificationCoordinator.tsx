import {
  endNotificationEpisodesBatch,
  hasTrackedNotificationEpisodes,
  observeNotificationEpisode,
} from "../notificationEpisodes";
import {
  attentionLeadThreadId,
  attentionOwnerMachine,
  observeProjectThread,
  reportsToParentAgent,
  subagentQuestionWait,
} from "@specweave-studio/client-runtime/state/projectAttention";
import {
  classifyProjectActions,
  projectActionIsCurrent,
  runtimeRequestFamilyId,
  type ProjectAction,
} from "@specweave-studio/shared/projectAttention";
import { presentThreadShell, threadRunHealth } from "@specweave-studio/client-runtime/state/models";
import { useAtomValue } from "@effect/atom-react";
import {
  isProviderNativeSubagentThread,
  type EnvironmentId,
  type OrchestrationV2ThreadShell,
  type ThreadId,
  type ProjectId,
} from "@specweave-studio/contracts";
import * as Option from "effect/Option";
import {
  CircleAlertIcon,
  CircleCheckIcon,
  MessageCircleQuestionIcon,
  ShieldQuestionIcon,
} from "lucide-react";
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { useNavigate } from "@tanstack/react-router";
import { useOpenChat } from "../hooks/useOpenChat";
import { getClientSettings, useClientSettings } from "../hooks/useSettings";
import {
  useEnvironment,
  useEnvironmentIds,
  usePrimaryEnvironmentId,
  useUnreachableEnvironmentIds,
} from "../state/environments";
import { useProjects } from "../state/entities";
import {
  isDelegatedThread,
  projectAlertAllowed,
  projectNotificationLevel,
  type ProjectNotificationLevel,
} from "@specweave-studio/shared/projectNotifications";
import { environmentShell } from "../state/shell";
import {
  hasDesktopNotifications,
  hasNotificationSound,
  isNotificationOwner,
  playNotificationSound,
  setNotificationBadge,
  unlockNotificationAudio,
} from "../threadNotifications";
import {
  useActiveNotificationThread,
  useOnScreenProjects,
} from "../hooks/useActiveNotificationThread";
import {
  alertQuestion,
  alertSourceLabel,
  alertSourceRelation,
  alertThreadLabel,
  alertThreadName,
} from "./threadAlertText";
import { isPeekedSubagent, useSubagentPeekStore } from "../studio/subagentPeekStore";
import { isProjectCoordinatorThread } from "../studio/projectCoordinatorThreads";
import { subagentHostThread } from "../studio/threadSubagents";
import { resolveThreadAlertStatus } from "./Sidebar.logic";
import { notificationsConnected, useNotificationsConnected } from "../notificationConnection";
import { deliverNotificationOnce } from "../notificationHistory";
import { projectAlertsAllowedHere } from "../notificationProjectScope";
import { usePublishLocalProjectMembership } from "../hooks/useNotificationProjectScope";
import {
  decideNotificationDelivery,
  isNotificationTarget,
  ownerMachineReachable,
  readNotificationTarget,
} from "../notificationTarget";
import {
  backgroundActivityClientId,
  interactedRecentlyHere,
} from "../lib/backgroundActivityReporter";
import { toastManager } from "./ui/toast";
import { createAlertToastRegistry, type AlertToastRegistry } from "../alertToasts";
import { HandoffNotices } from "./handoff/HandoffNotices";
import { CoordinatorStepNotifications } from "./CoordinatorStepNotifications";
import { isAccessWait } from "../studio/accessWait";
import { paneWords } from "../studio/assistantTerms";
import { isPersonalAssistantProject } from "@specweave-studio/shared/personalAssistant";
import { projectDisplayTitle } from "@specweave-studio/contracts";
import { currentRemoteWorkerLaunchers } from "../studio/remoteWorkerLaunchers";
import { useMachineIdentities } from "../studio/machineIdentity";
import { ActionMachineName, actionMachineAt, onMachineText } from "../studio/actionMachine";

/** A system notification still on screen, until the user comes back. */
// The desktop bridge accepts notification titles up to 256 characters.
const SYSTEM_TITLE_MAX_LENGTH = 256;

interface ShownNotification {
  readonly environmentId: EnvironmentId;
  readonly close: () => void;
  readonly actionKey?: string | null;
}

/**
 * A copy of a thread this machine no longer runs: handed off, so the machine
 * that runs it now alerts for it.
 */
export function isStaleExecutionCopy(
  thread: Pick<OrchestrationV2ThreadShell, "executionState" | "executionMachineId">,
  environmentId: EnvironmentId,
): boolean {
  return (
    thread.executionState === "fenced" ||
    (thread.executionMachineId !== undefined && thread.executionMachineId !== environmentId)
  );
}

/** Records a shown notification, or forgets it with `posted` false when the system declined it. */
type OnNotification = (tag: string, shown: ShownNotification, posted?: boolean) => void;

/**
 * Whether a thread's open question is its lead's to settle (see
 * subagentQuestionWait), so it alerts nobody, as Needs you counts it.
 */
function questionGoesToLeadIn(
  environmentId: EnvironmentId,
  thread: ReturnType<typeof presentThreadShell>,
  threadById: (id: string) => OrchestrationV2ThreadShell | undefined,
  coordinatorThreadId: string | null,
): boolean {
  const leadId = attentionLeadThreadId(thread);
  const leadRaw = leadId === null ? undefined : threadById(leadId);
  return (
    subagentQuestionWait(
      thread,
      leadRaw === undefined ? undefined : presentThreadShell(environmentId, leadRaw),
      coordinatorThreadId,
    ) !== null
  );
}

/**
 * The top-level host thread that owns a nested subagent's alert slot, or the
 * thread itself when it is already a host thread or its ancestor chain is not
 * loaded. Grouping alerts by host thread prevents duplicate toasts/OS alerts
 * across a host and its nested subagents.
 */
function resolveAlertHostThreadId(
  environmentId: EnvironmentId,
  thread: ReturnType<typeof presentThreadShell>,
  threadById: (id: string) => OrchestrationV2ThreadShell | undefined,
  coordinatorThreadId: string | null,
): ThreadId {
  const coordinators = new Set(coordinatorThreadId ? [coordinatorThreadId] : []);
  const host = subagentHostThread(
    thread,
    (id) => {
      const candidate = threadById(id);
      if (!candidate || candidate.archivedAt !== null || candidate.deletedAt != null) {
        return undefined;
      }
      return presentThreadShell(environmentId, candidate);
    },
    coordinators,
  );
  return host?.id ?? thread.id;
}

export function ThreadNotificationCoordinator() {
  const environmentIds = useEnvironmentIds();
  // "Projects on this machine" (1701): which projects may interrupt this device.
  usePublishLocalProjectMembership();
  const connected = useNotificationsConnected();
  const mode = useClientSettings((settings) => settings.notificationMode);
  const inAppNotificationsEnabled = useClientSettings(
    (settings) => settings.inAppNotificationsEnabled,
  );
  const inputNeededAlertsEnabled = useClientSettings(
    (settings) => settings.inputNeededAlertsEnabled === true,
  );
  // A project workspace's thread opens in that project's right panel.
  const openChat = useOpenChat();
  const navigate = useNavigate();
  const pending = useRef(new Map<string, ShownNotification>());
  const onNotification = useCallback<OnNotification>((tag, shown, posted = true) => {
    const previous = pending.current.get(tag);
    if (!posted) {
      if (previous !== shown) return;
      pending.current.delete(tag);
    } else {
      if (previous && previous !== shown) previous.close();
      pending.current.set(tag, shown);
    }
    setNotificationBadge(pending.current.size);
  }, []);

  // A question's toast stays until it is answered, opened or dismissed (1552).
  const [alertToasts] = useState(() =>
    createAlertToastRegistry((toastId) => toastManager.close(toastId)),
  );

  const onWithdraw = useCallback(
    (tag: string, actionKey?: string | null) => {
      alertToasts.withdraw(tag, actionKey);
      if (actionKey !== undefined && (pending.current.get(tag)?.actionKey ?? null) !== actionKey)
        return;
      pending.current.get(tag)?.close();
      pending.current.delete(tag);
      setNotificationBadge(pending.current.size);
    },
    [alertToasts],
  );

  useEffect(() => {
    const activeIds = new Set(environmentIds);
    const count = pending.current.size;
    for (const [tag, { environmentId, close }] of pending.current) {
      if (activeIds.has(environmentId)) continue;
      close();
      pending.current.delete(tag);
    }
    if (count !== pending.current.size) setNotificationBadge(pending.current.size);
  }, [environmentIds]);

  // A native notification clicked while the app was in the background: the
  // shell has already brought this window forward.
  useEffect(
    () =>
      window.desktopBridge?.onThreadNotificationOpen?.(({ environmentId, threadId, projectId }) => {
        if (environmentId === "notification-test" && threadId === "notification-test") return;
        if (environmentId === "chrome-peer-settings" && threadId === "chrome-peer-settings") {
          void navigate({ to: "/settings/chrome" });
          return;
        }
        void openChat({
          environmentId: environmentId as EnvironmentId,
          threadId: threadId as ThreadId,
          ...(projectId ? { projectId: projectId as ProjectId } : {}),
        });
      }),
    [navigate, openChat],
  );

  const systemAlerts = connected && (hasDesktopNotifications(mode) || inputNeededAlertsEnabled);
  useEffect(() => {
    const clear = () => {
      for (const { close } of pending.current.values()) close();
      pending.current.clear();
      setNotificationBadge(0);
    };
    clear();
    if (!systemAlerts) return;
    const unsubscribe = window.desktopBridge?.onNotificationBadgeClear?.(clear);
    window.addEventListener("focus", clear);
    return () => {
      unsubscribe?.();
      window.removeEventListener("focus", clear);
      clear();
    };
  }, [systemAlerts]);

  useEffect(() => {
    if (!hasNotificationSound(mode)) return;
    // The desktop shell allows sound without a click, and a project window may
    // take over alerts before anyone has clicked in it.
    if (window.desktopBridge && typeof AudioContext !== "undefined") unlockNotificationAudio();
    document.addEventListener("pointerdown", unlockNotificationAudio);
    document.addEventListener("keydown", unlockNotificationAudio);
    return () => {
      document.removeEventListener("pointerdown", unlockNotificationAudio);
      document.removeEventListener("keydown", unlockNotificationAudio);
    };
  }, [mode]);

  if (mode === "off" && !inAppNotificationsEnabled && !inputNeededAlertsEnabled) return null;

  return environmentIds.map((environmentId) => (
    <Fragment key={environmentId}>
      <EnvironmentNotifications
        environmentId={environmentId}
        onNotification={onNotification}
        onWithdraw={onWithdraw}
        alertToasts={alertToasts}
      />
      {/* An automatic hand off, on the source and the destination (1390 AC-28). */}
      <HandoffNotices environmentId={environmentId} />
      {/* A step another machine's coordinator asks the person to take (1427 AC-19). */}
      <CoordinatorStepNotifications environmentId={environmentId} />
    </Fragment>
  ));
}

interface NotificationState {
  readonly observedMinute: number;
  readonly raw: OrchestrationV2ThreadShell;
  readonly alertTag: string;
  readonly attention: string | null;
  readonly actions: readonly { action: ProjectAction; deliveryKey: string | null }[];
  readonly completion: number | null;
  /** The run that went quiet for longer than its work explains, once per run. */
  readonly stalled: string | null;
}

function EnvironmentNotifications({
  environmentId,
  onNotification,
  onWithdraw,
  alertToasts,
}: {
  environmentId: EnvironmentId;
  onNotification: OnNotification;
  onWithdraw: (tag: string, actionKey?: string | null) => void;
  alertToasts: AlertToastRegistry;
}) {
  const connected = useNotificationsConnected();
  const shell = useAtomValue(environmentShell.stateValueAtom(environmentId));
  // Who this app is, for the serving machine's choice of notification device.
  const ownEnvironmentId = usePrimaryEnvironmentId();
  const knownEnvironmentIds = useEnvironmentIds();
  const unreachableEnvironmentIds = useUnreachableEnvironmentIds();
  const presence = useRef({ ownEnvironmentId, knownEnvironmentIds, unreachableEnvironmentIds });
  useLayoutEffect(() => {
    presence.current = { ownEnvironmentId, knownEnvironmentIds, unreachableEnvironmentIds };
  }, [ownEnvironmentId, knownEnvironmentIds, unreachableEnvironmentIds]);
  // An alert names the machine to act on when it is not this window's (1427 AC-07).
  // It names where Open thread goes, this environment, by its own label.
  const identityOf = useMachineIdentities();
  const environmentLabel = useEnvironment(environmentId)?.label;
  const identityOfRef = useRef({ identityOf, environmentLabel });
  useLayoutEffect(() => {
    identityOfRef.current = { identityOf, environmentLabel };
  }, [identityOf, environmentLabel]);
  // The shell reducer keeps the thread list and unchanged thread objects
  // stable, so this only rescans when a thread actually changed.
  const threads =
    shell.status === "live" && Option.isSome(shell.snapshot) ? shell.snapshot.value.threads : null;
  const mode = useClientSettings((settings) => settings.notificationMode);
  const inAppNotificationsEnabled = useClientSettings(
    (settings) => settings.inAppNotificationsEnabled,
  );
  const inputNeededAlertsEnabled = useClientSettings(
    (settings) => settings.inputNeededAlertsEnabled === true,
  );
  // Each project's notification level, read when an event is seen and again
  // when it is delivered, so a change in the project menu applies at once.
  const projects = useProjects();
  const levels = useRef(new Map<ProjectId, ProjectNotificationLevel>());
  // Persi's threads are topics, so its alerts say topic.
  const assistantIds = useRef(new Set<ProjectId>());
  // A coordinator under a custom id still has workers that ask the person.
  const coordinatorIds = useRef(new Map<ProjectId, string>());
  // Alerts name a project, and a coordinator, by its current display name.
  const projectTitles = useRef(new Map<ProjectId, string>());
  useLayoutEffect(() => {
    const here = projects.filter((project) => project.environmentId === environmentId);
    coordinatorIds.current = new Map(
      here.flatMap((project) =>
        project.workspaceSettings?.coordinatorThreadId
          ? [[project.id, project.workspaceSettings.coordinatorThreadId] as const]
          : [],
      ),
    );
    levels.current = new Map(
      here.map((project) => [project.id, projectNotificationLevel(project)]),
    );
    assistantIds.current = new Set(
      here.filter((project) => isPersonalAssistantProject(project)).map((project) => project.id),
    );
    projectTitles.current = new Map(
      here.map((project) => [project.id, projectDisplayTitle(project)]),
    );
  }, [projects, environmentId]);
  const latest = useRef({ threads, mode, inAppNotificationsEnabled, inputNeededAlertsEnabled });
  useLayoutEffect(() => {
    latest.current = { threads, mode, inAppNotificationsEnabled, inputNeededAlertsEnabled };
  }, [threads, mode, inAppNotificationsEnabled, inputNeededAlertsEnabled]);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const openChat = useOpenChat();
  const activeThread = useActiveNotificationThread();
  const activeEnvironmentId = activeThread?.environmentId;
  const activeThreadId = activeThread?.threadId;
  const latestActiveThread = useRef(activeThread);
  useLayoutEffect(() => {
    latestActiveThread.current = activeThread;
  }, [activeThread]);
  const onScreenProjects = useOnScreenProjects();
  const latestOnScreenProjects = useRef(onScreenProjects);
  useLayoutEffect(() => {
    latestOnScreenProjects.current = onScreenProjects;
  }, [onScreenProjects]);
  // A subagent open in its host's peek is on screen too. Its toast shares the
  // host's tag, so only its own requests' toasts are withdrawn.
  const openPeek = useSubagentPeekStore((store) => store.peek);
  const latestPeek = useRef(openPeek);
  useLayoutEffect(() => {
    latestPeek.current = openPeek;
  }, [openPeek]);
  const peekedSubagentId =
    openPeek?.environmentId === environmentId ? openPeek.subagentThreadId : null;
  const previous = useRef(new Map<ThreadId, NotificationState>());
  // The person is looking at the thread (or its host) now, so its question needs no card.
  // A host's pane lists its waiting subagents, so their toasts close with it.
  useEffect(() => {
    if (activeEnvironmentId !== environmentId || !activeThreadId) return;
    const directTag = `${environmentId}:${activeThreadId}`;
    alertToasts.withdraw(directTag);
    const cachedTag = previous.current.get(activeThreadId as ThreadId)?.alertTag;
    if (cachedTag && cachedTag !== directTag) {
      alertToasts.withdraw(cachedTag);
    }
  }, [activeEnvironmentId, activeThreadId, alertToasts, environmentId]);
  // Opening a subagent's peek withdraws its own requests' toasts.
  useEffect(() => {
    const peeked = peekedSubagentId ? previous.current.get(peekedSubagentId as ThreadId) : null;
    if (!peeked) return;
    for (const { deliveryKey } of peeked.actions) {
      if (deliveryKey !== null) alertToasts.withdraw(peeked.alertTag, deliveryKey);
    }
  }, [alertToasts, peekedSubagentId]);
  const previousConnection = useRef(connected);
  const nativeRefusals = useRef(new Map<string, number>());
  // Stalls come from time passing, not from a thread changing.
  const [nowMinute, setNowMinute] = useState(() => Math.floor(Date.now() / 60_000));
  useEffect(() => {
    const timer = globalThis.setInterval(
      () => setNowMinute(Math.floor(Date.now() / 60_000)),
      60_000,
    );
    return () => globalThis.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (previousConnection.current !== connected) {
      previous.current.clear();
      nativeRefusals.current.clear();
      previousConnection.current = connected;
    }
    const nowMs = nowMinute * 60_000;
    if (threads === null) {
      // Keep the baseline during a disconnect so missed transitions are observed on reconnect.
      return;
    }
    const next = new Map<ThreadId, NotificationState>();
    const threadById = new Map<string, (typeof threads)[number]>(
      threads.map((rawThread) => [rawThread.id, rawThread]),
    );
    const trackBaselineAbsence = hasTrackedNotificationEpisodes();
    const endedEpisodes: Array<{ readonly scope: string; readonly revision: string }> = [];
    for (const rawThread of threads) {
      // A provider's own subagents are part of their parent's turn. A worker a
      // coordinator delegated is its own thread: its status and this alert
      // tell the user it finished, not the coordinator.
      if (isProviderNativeSubagentThread(rawThread)) continue;
      // A handed-off copy raises nothing: the running copy alerts once. Left out
      // of the next state, its earlier entries are withdrawn below.
      if (isStaleExecutionCopy(rawThread, environmentId)) continue;
      const prior = previous.current.get(rawThread.id);
      // Navigation may retry a request suppressed while its thread was on screen.
      // Quiet, unchanged shells have no actions to retry. Recheck on the minute
      // for stalls, and always reconsider a question when its lead may have changed.
      if (
        prior?.raw === rawThread &&
        prior.observedMinute === nowMinute &&
        prior.actions.length === 0 &&
        rawThread.pendingRuntimeRequest === null
      ) {
        next.set(rawThread.id, prior);
        continue;
      }
      const thread = presentThreadShell(environmentId, rawThread);
      const coordinatorThreadId = coordinatorIds.current.get(thread.projectId) ?? null;
      const isNestedSubagent = reportsToParentAgent(thread, coordinatorThreadId);
      const hostThreadId = isNestedSubagent
        ? resolveAlertHostThreadId(
            environmentId,
            thread,
            (id) => threadById.get(id),
            coordinatorThreadId,
          )
        : thread.id;
      const alertTag = `${environmentId}:${hostThreadId}`;
      let status = resolveThreadAlertStatus(thread);
      if (status === "ready" && thread.latestRun?.status === "failed") status = "failed";
      const observation = observeProjectThread(
        thread,
        "live",
        questionGoesToLeadIn(
          environmentId,
          thread,
          (id) => threadById.get(id),
          coordinatorThreadId,
        ),
        coordinatorThreadId,
      );
      // A limit stop already alerts through the run's own "Usage limit reached"
      // notice below, so its attention item raises no second one.
      const observedActions = classifyProjectActions(observation).filter(
        (action) => action.reason !== "limit",
      );
      // Baseline absence must end persisted episodes too, including after every client restarted.
      if (trackBaselineAbsence) {
        for (const reason of ["plan", "held"] as const) {
          if (
            (!prior || prior.raw !== rawThread) &&
            !observedActions.some((action) => action.reason === reason)
          ) {
            const scope = JSON.stringify([
              environmentId,
              thread.projectId,
              thread.id,
              observation.generation,
              reason,
            ]);
            endedEpisodes.push({ scope, revision: observation.revision });
          }
        }
      }
      const episodeIds = new Map<string, Promise<string | null>>();
      const actions = observedActions.map((action) => {
        if (action.reason !== "plan" && action.reason !== "held")
          return { action, deliveryKey: action.key };
        const existing = prior?.actions.find(
          (candidate) =>
            candidate.action.reason === action.reason &&
            candidate.action.generation === action.generation,
        );
        // Shell revisions are not durable request IDs. Only a witnessed state transition
        // starts an episode; later revisions keep its key, including while delivery is queued.
        const scope = JSON.stringify([
          environmentId,
          thread.projectId,
          thread.id,
          action.generation,
          action.reason,
        ]);
        episodeIds.set(
          scope,
          observeNotificationEpisode(scope, true, action.revision, !!prior && !existing),
        );
        return { action, deliveryKey: existing ? existing.deliveryKey : prior ? scope : null };
      });
      // Nested subagents report operational status, completions, and stalls to their parent agent.
      const attention =
        !isNestedSubagent && (status === "failed" || status === "limited")
          ? `${thread.latestRun?.runId ?? ""}:${status}`
          : null;
      const completedAt = Date.parse(thread.latestRun?.completedAt ?? "");
      // Commands left running (a dev server) read as ready; subagents and monitors wait.
      const completion =
        !isNestedSubagent &&
        status === "ready" &&
        thread.latestRun?.status === "completed" &&
        Number.isFinite(completedAt)
          ? completedAt
          : (prior?.completion ?? null);
      const health = threadRunHealth(thread, nowMs);
      const stalled = !isNestedSubagent
        ? health?.state === "stalled"
          ? (thread.latestRun?.runId ?? thread.id)
          : prior?.stalled === (thread.latestRun?.runId ?? thread.id)
            ? prior.stalled
            : null
        : null;
      next.set(thread.id, {
        raw: rawThread,
        observedMinute: nowMinute,
        alertTag,
        attention,
        actions,
        completion,
        stalled,
      });
      if (prior?.attention && prior.attention !== attention) onWithdraw(prior.alertTag, null);
      const priorAlertTag = prior?.alertTag ?? alertTag;
      for (const previousAction of prior?.actions ?? []) {
        if (
          previousAction.deliveryKey !== null &&
          !actions.some((candidate) => candidate.deliveryKey === previousAction.deliveryKey)
        )
          onWithdraw(priorAlertTag, previousAction.deliveryKey);
        if (
          (previousAction.action.reason === "plan" || previousAction.action.reason === "held") &&
          !actions.some(
            (candidate) =>
              candidate.action.reason === previousAction.action.reason &&
              candidate.action.generation === previousAction.action.generation,
          )
        ) {
          const scope = JSON.stringify([
            environmentId,
            thread.projectId,
            thread.id,
            previousAction.action.generation,
            previousAction.action.reason,
          ]);
          endedEpisodes.push({ scope, revision: thread.updatedAt });
        }
      }
      if (thread.archivedAt !== null || thread.deletedAt != null) continue;
      const candidates: Array<{
        kind: "action" | "operational" | "completion" | "stalled";
        action?: ProjectAction;
        identity: string | number;
        soundChanged: boolean;
      }> = actions
        .filter((candidate) => candidate.deliveryKey !== null)
        .map(({ action, deliveryKey }) => ({
          kind: "action",
          action,
          identity: deliveryKey!,
          soundChanged: !prior?.actions.some((candidate) => candidate.deliveryKey === deliveryKey),
        }));
      // New clients never announce historical operational failures or completions.
      if (prior) {
        if (attention && attention !== prior.attention)
          candidates.push({ kind: "operational", identity: attention, soundChanged: true });
        else if (
          completion !== null &&
          (prior.completion === null || completion > prior.completion)
        )
          candidates.push({ kind: "completion", identity: completion, soundChanged: true });
        else if (stalled !== null && stalled !== prior.stalled && health?.state === "stalled")
          candidates.push({ kind: "stalled", identity: stalled, soundChanged: true });
      }
      if (!isNotificationOwner()) continue;
      // The project's notification level: a request (kind "action") reaches the
      // person at every level but "none"; news from a delegated worker only at "all".
      const allowedByLevel = (kind: (typeof candidates)[number]["kind"]) =>
        isNestedSubagent && kind !== "action"
          ? false
          : projectAlertAllowed(
              levels.current.get(thread.projectId) ?? projectNotificationLevel(null),
              {
                delegated: isDelegatedThread(rawThread),
                needsYou: kind === "action",
              },
            );
      for (const { kind, action, identity, soundChanged } of candidates) {
        if (!allowedByLevel(kind)) continue;
        const dispatch = async () => {
          const deliveryIdentity = episodeIds.has(String(identity))
            ? await episodeIds.get(String(identity))
            : identity;
          if (deliveryIdentity == null) return;
          const dedupeIdentity =
            kind === "action" &&
            action !== undefined &&
            action.requestId !== undefined &&
            (action.reason === "input" ||
              action.reason === "approval" ||
              action.reason === "signin")
              ? `${action.reason}:${runtimeRequestFamilyId(action.requestId)}`
              : deliveryIdentity;
          const eventKey = JSON.stringify([
            environmentId,
            thread.projectId,
            hostThreadId,
            kind,
            dedupeIdentity,
          ]);
          await deliverNotificationOnce(eventKey, async () => {
            // Web Locks may wait behind a native delivery. Never send using stale preferences or requests.
            if (!mounted.current || !isNotificationOwner()) return false;
            const { mode, inAppNotificationsEnabled, inputNeededAlertsEnabled } = latest.current;
            // The thread as it is now, or null once the alert no longer applies.
            // Checked again after the target read: the person may answer meanwhile.
            const stillCurrent = () => {
              const currentRaw = latest.current.threads?.find(
                (candidate) => candidate.id === rawThread.id,
              );
              if (
                !currentRaw ||
                currentRaw.archivedAt !== null ||
                currentRaw.deletedAt != null ||
                isStaleExecutionCopy(currentRaw, environmentId)
              )
                return null;
              if (!allowedByLevel(kind)) return null;
              const currentThread = presentThreadShell(environmentId, currentRaw);
              let currentStatus = resolveThreadAlertStatus(currentThread);
              if (currentStatus === "ready" && currentThread.latestRun?.status === "failed")
                currentStatus = "failed";
              if (
                kind === "operational" &&
                (currentStatus !== status ||
                  currentRaw.latestRunId !== rawThread.latestRunId ||
                  currentRaw.pendingRuntimeRequest?.id !== rawThread.pendingRuntimeRequest?.id)
              )
                return null;
              // The lead may have taken the question over since it was seen.
              const currentCoordinatorThreadId =
                coordinatorIds.current.get(currentThread.projectId) ?? null;
              if (
                action &&
                !projectActionIsCurrent(
                  action,
                  observeProjectThread(
                    currentThread,
                    "live",
                    questionGoesToLeadIn(
                      environmentId,
                      currentThread,
                      (id) => latest.current.threads?.find((candidate) => candidate.id === id),
                      currentCoordinatorThreadId,
                    ),
                    currentCoordinatorThreadId,
                  ),
                )
              )
                return null;
              if (
                kind === "completion" &&
                (currentStatus !== "ready" ||
                  currentThread.latestRun?.completedAt !== thread.latestRun?.completedAt)
              )
                return null;
              if (
                kind === "stalled" &&
                (currentRaw.latestRunId !== rawThread.latestRunId ||
                  threadRunHealth(currentThread, Date.now())?.state !== "stalled")
              )
                return null;
              return { currentRaw, currentThread };
            };
            const checked = stillCurrent();
            if (checked === null) return false;
            const { currentRaw, currentThread } = checked;
            const say = paneWords(
              thread.projectId != null && assistantIds.current.has(thread.projectId),
            );
            // "Sign-in needed on M5": the machine Open thread goes to, when it is not
            // this window's. A finished thread asks nothing, so its alert names no machine.
            const actionMachine =
              kind === "completion"
                ? null
                : actionMachineAt({
                    dispatchEnvironmentId: environmentId,
                    windowEnvironmentId: presence.current.ownEnvironmentId,
                    identityOf: identityOfRef.current.identityOf,
                    labelOf: (id) =>
                      id === environmentId ? identityOfRef.current.environmentLabel : undefined,
                  });
            const onActionMachine = (text: string) => onMachineText(text, actionMachine?.name);
            // Which thread asks, by its current name, with its project when the
            // person is looking at another one, and what it asks (1772).
            const projectTitle =
              thread.projectId == null
                ? null
                : (projectTitles.current.get(thread.projectId) ?? null);
            const threadName = alertThreadName({
              isCoordinator:
                thread.projectId != null &&
                isProjectCoordinatorThread(thread.id, {
                  projectId: thread.projectId,
                  coordinatorThreadId: coordinatorIds.current.get(thread.projectId) ?? null,
                }),
              title: thread.title,
              projectTitle,
            });
            const onScreen = latestOnScreenProjects.current;
            const activeNow = latestActiveThread.current;
            const projectOnScreen =
              onScreen !== null
                ? onScreen.has(`${environmentId}:${thread.projectId}`)
                : activeNow?.environmentId === environmentId &&
                  latest.current.threads?.find((candidate) => candidate.id === activeNow.threadId)
                    ?.projectId === thread.projectId;
            // In the app it also says whose it is, against the thread on screen (1936).
            const threadLabel = alertSourceLabel({
              threadLabel: alertThreadLabel({ threadName, projectTitle, projectOnScreen }),
              relation: alertSourceRelation({
                environmentId,
                threadId: thread.id,
                hostThreadId,
                active: activeNow,
                peek: latestPeek.current,
              }),
              hostTitle:
                latest.current.threads?.find((candidate) => candidate.id === hostThreadId)?.title ??
                null,
            });
            // Only a question or a report's decision is quoted: a plan, a sign-in or
            // an approval says what it needs in the title.
            const question =
              action?.reason === "input" || action?.reason === "message"
                ? alertQuestion(currentRaw)
                : null;
            // The system notification posts while the window is not in front,
            // so whatever it shows is not on screen: it always names the project.
            const systemLabel = alertThreadLabel({
              threadName,
              projectTitle,
              projectOnScreen: false,
            });
            const baseTitle = say(
              kind === "stalled"
                ? "No activity in thread"
                : kind === "completion"
                  ? "Thread completed"
                  : action?.reason === "approval"
                    ? isAccessWait(currentThread)
                      ? "Access needed"
                      : "Approval needed"
                    : action?.reason === "signin"
                      ? "Sign-in needed"
                      : action?.reason === "plan"
                        ? "Plan review needed"
                        : action?.reason === "held"
                          ? "Queued messages need a decision"
                          : status === "limited"
                            ? "Usage limit reached"
                            : status === "failed"
                              ? "Thread failed"
                              : "Input needed",
            );
            const title = onActionMachine(baseTitle);
            // In the app the machine's name wears its colour, as on the cards it acts through.
            const toastTitle = actionMachine ? (
              <>
                {baseTitle} on <ActionMachineName machine={actionMachine} />
              </>
            ) : (
              title
            );
            // A thread stopped until the user answers or approves.
            const needsUser = action !== undefined && inputNeededAlertsEnabled;
            const focusedNow = () => document.visibilityState === "visible" && document.hasFocus();
            let inApp = focusedNow();
            // A focused window toasts as before: the toast makes no noise and is
            // seen only by someone in front of it. Its sound is another matter. An
            // app left in front on a computer nobody is at is focused too, so a
            // focused window nobody touched a moment ago asks the serving machine
            // as well and stays silent when that names another app. A window in
            // use never asks, and with no answer the sound plays, as before.
            let soundElsewhere = false;
            if (inApp && hasNotificationSound(mode) && soundChanged && !interactedRecentlyHere()) {
              const read = await readNotificationTarget(environmentId);
              if (!mounted.current || !isNotificationOwner() || stillCurrent() === null)
                return false;
              soundElsewhere = isNotificationTarget(read, backgroundActivityClientId()) === false;
              // The window may have lost focus while the server answered.
              inApp = focusedNow();
            }
            // Out of focus, the serving machine says which one app pops up and plays
            // the sound; the owner machine's app badges, the rest stay quiet.
            if (!inApp) {
              const { ownEnvironmentId, knownEnvironmentIds, unreachableEnvironmentIds } =
                presence.current;
              // A remote worker's owner is the coordinator machine that launched
              // it, as the sidebar and Overview last published it. Before their
              // first reading, or when no such view is mounted, the map is empty
              // and the owner is the thread's own machine, as before.
              // Read after the target, so a map published meanwhile counts.
              const read = await readNotificationTarget(environmentId);
              const ownerMachineId = attentionOwnerMachine(
                {
                  environmentId,
                  id: currentRaw.id,
                  ownerMachineId: currentRaw.ownerMachineId,
                },
                currentRemoteWorkerLaunchers(),
              );
              const delivery = decideNotificationDelivery({
                read,
                ownClientId: backgroundActivityClientId(),
                ownEnvironmentId,
                servingEnvironmentId: environmentId,
                ownerMachineId,
                ownerReachable: ownerMachineReachable(
                  ownerMachineId,
                  knownEnvironmentIds,
                  unreachableEnvironmentIds,
                ),
              });
              if (!mounted.current || !isNotificationOwner() || stillCurrent() === null)
                return false;
              if (delivery !== "post") {
                if (
                  delivery === "badge" &&
                  notificationsConnected() &&
                  (hasDesktopNotifications(latest.current.mode) || needsUser)
                )
                  onNotification(alertTag, {
                    environmentId,
                    actionKey: action ? String(identity) : null,
                    close: () => undefined,
                  });
                // Handled here: another app shows it, so it is never retried.
                return true;
              }
            }
            // This device takes alerts only from projects on this machine (1701): read after
            // every wait, so a change made meanwhile counts. The badge above keeps its rules.
            // Handled, never retried: a quiet question asks the serving machine only once.
            if (!projectAlertsAllowedHere(environmentId, thread.projectId)) return true;
            if (hasNotificationSound(mode) && soundChanged && !soundElsewhere) {
              void playNotificationSound(kind === "completion" ? "completion" : "input", () =>
                hasNotificationSound(getClientSettings().notificationMode),
              );
            }
            // A thread stopped on the person still gets a toast with in-app news off:
            // focused on another thread, nothing else would show it.
            if (
              (inAppNotificationsEnabled || needsUser) &&
              inApp &&
              (latestActiveThread.current?.environmentId !== environmentId ||
                latestActiveThread.current?.threadId !== thread.id) &&
              !isPeekedSubagent(latestPeek.current, environmentId, thread.id)
            ) {
              const toastId = toastManager.add({
                type:
                  kind === "completion"
                    ? "success"
                    : status === "failed" && kind !== "stalled"
                      ? "error"
                      : "warning",
                title: toastTitle,
                description:
                  question === null ? (
                    threadLabel
                  ) : (
                    <>
                      <span className="block">{threadLabel}</span>
                      <span className="block text-muted-foreground">{question}</span>
                    </>
                  ),
                // A question stays on screen until it is answered, opened or
                // dismissed: the thread is blocked until then (1552).
                ...(kind === "action" ? { timeout: 0 } : {}),
                data: {
                  hideCopyButton: true,
                  leadingIcon:
                    kind === "stalled" ? (
                      <CircleAlertIcon aria-hidden className="size-4 text-warning-foreground" />
                    ) : kind === "completion" ? (
                      <CircleCheckIcon aria-hidden className="size-4 text-success-foreground" />
                    ) : action?.reason === "approval" ? (
                      <ShieldQuestionIcon aria-hidden className="size-4 text-warning-foreground" />
                    ) : status === "failed" ? (
                      <CircleAlertIcon aria-hidden className="size-4 text-destructive-foreground" />
                    ) : (
                      <MessageCircleQuestionIcon
                        aria-hidden
                        className="size-4 text-info-foreground"
                      />
                    ),
                },
                actionProps: {
                  children: say("Open thread"),
                  onClick: () => {
                    toastManager.close(toastId);
                    void openChat({
                      environmentId,
                      threadId: thread.id,
                      projectId: thread.projectId,
                    });
                  },
                },
              });
              if (kind === "action")
                alertToasts.remember(alertTag, String(identity), toastId, String(dedupeIdentity));
              return true;
            }
            if (
              !notificationsConnected() ||
              (!hasDesktopNotifications(mode) && !needsUser) ||
              inApp
            )
              return false;
            const tag = alertTag;
            // Like other macOS apps: the thread's name on top, what happened below.
            const systemTitle =
              systemLabel.length === 0
                ? title
                : systemLabel.length > SYSTEM_TITLE_MAX_LENGTH
                  ? `${systemLabel.slice(0, SYSTEM_TITLE_MAX_LENGTH - 1).replace(/[\uD800-\uDBFF]$/, "")}…`
                  : systemLabel;
            const systemBody = onActionMachine(
              kind === "stalled" && health !== null
                ? `No activity for ${Math.floor(health.idleMs / 60_000)} min. Stop or continue it.`
                : kind === "completion"
                  ? "Finished"
                  : action?.reason === "approval"
                    ? "Waiting for your approval"
                    : action?.reason === "signin"
                      ? "Sign in to continue"
                      : action?.reason === "plan"
                        ? "Review the proposed plan"
                        : action?.reason === "held"
                          ? "Resume or discard the held queue"
                          : status === "limited"
                            ? "Usage limit reached"
                            : status === "failed"
                              ? "Stopped with an error"
                              : (question ?? "Waiting for your answer"),
            );
            const bridge = window.desktopBridge;
            if (bridge?.showThreadNotification) {
              // An OS denial must not turn every token/shell update into another native request.
              const now = Date.now();
              for (const [key, until] of nativeRefusals.current) {
                if (until <= now) nativeRefusals.current.delete(key);
              }
              if (nativeRefusals.current.has(eventKey)) return false;
              // The desktop shell posts a native notification and, on click, brings
              // the app forward and opens the thread through onThreadNotificationOpen.
              const shown: ShownNotification = {
                environmentId,
                actionKey: action ? String(identity) : null,
                close: () => void bridge.closeThreadNotification?.(tag).catch(() => undefined),
              };
              onNotification(tag, shown);
              return bridge
                .showThreadNotification({
                  tag,
                  title: systemTitle,
                  body: systemBody,
                  target: { environmentId, threadId: thread.id, projectId: thread.projectId },
                })
                .then(
                  (posted) => {
                    if (!posted) {
                      nativeRefusals.current.set(eventKey, Date.now() + 30_000);
                      onNotification(tag, shown, false);
                    }
                    if (!notificationsConnected()) shown.close();
                    return posted;
                  },
                  () => {
                    nativeRefusals.current.set(eventKey, Date.now() + 30_000);
                    onNotification(tag, shown, false);
                    return false;
                  },
                );
            }
            if (typeof Notification === "undefined" || Notification.permission !== "granted")
              return false;
            try {
              const notification = new Notification(systemTitle, {
                body: systemBody,
                tag,
                silent: true,
              });
              onNotification(tag, {
                environmentId,
                actionKey: action ? String(identity) : null,
                close: () => notification.close(),
              });
              notification.addEventListener("click", () => {
                notification.close();
                window.focus();
                void openChat({ environmentId, threadId: thread.id, projectId: thread.projectId });
              });
              return true;
            } catch {
              return false;
            }
          });
        };
        void dispatch();
      }
    }
    if (endedEpisodes.length > 0) {
      void endNotificationEpisodesBatch(endedEpisodes);
    }
    for (const [id, priorState] of previous.current) {
      if (next.has(id)) continue;
      if (priorState.alertTag === `${environmentId}:${id}`) {
        onWithdraw(priorState.alertTag);
      } else {
        for (const previousAction of priorState.actions) {
          if (previousAction.deliveryKey !== null) {
            onWithdraw(priorState.alertTag, previousAction.deliveryKey);
          }
        }
      }
    }
    previous.current = next;
    // From here on this window knows what is new, so the desktop shell may
    // pick it to raise alerts. Until then a window that is ready keeps them.
    isNotificationOwner();
  }, [
    alertToasts,
    connected,
    activeEnvironmentId,
    activeThreadId,
    environmentId,
    inAppNotificationsEnabled,
    inputNeededAlertsEnabled,
    mode,
    nowMinute,
    onNotification,
    onWithdraw,
    openChat,
    peekedSubagentId,
    threads,
  ]);

  return null;
}
