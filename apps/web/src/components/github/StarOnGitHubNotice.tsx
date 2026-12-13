import {
  orchestrationV2RunStartMessageId,
  type OrchestrationV2ThreadProjection,
} from "@specweave-studio/contracts";
import { isPersonalAssistantProject } from "@specweave-studio/shared/personalAssistant";
import { isUnattendedProject } from "@specweave-studio/shared/projectOrigin";
import { StarIcon } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import {
  readStoredClientSetting,
  useClientSettings,
  useUpdateClientSettings,
} from "../../hooks/useSettings";
import { useTx } from "../../i18n";
import { isOrchestratorThreadId } from "../../studio/projectCoordinatorThreads";
import { isCoordinatorNamedThread } from "../../studio/threadTitles";
import type { Project, ThreadShell } from "../../types";
import type { ComposerBannerStackItem } from "../chat/ComposerBannerStack";
import { Button } from "../ui/button";
import { openRepository } from "./StarOnGitHub";
import { isQuickAskWindow } from "../../lib/projectWindow";

interface StarNoticeProjection {
  readonly runs: ReadonlyArray<
    Pick<OrchestrationV2ThreadProjection["runs"][number], "id" | "startMessageId" | "userMessageId">
  >;
  readonly messages: ReadonlyArray<
    Pick<
      OrchestrationV2ThreadProjection["messages"][number],
      "id" | "createdBy" | "scheduledTaskId"
    >
  >;
}

export interface StarNoticeInput {
  /** The thread on screen, with its machine. */
  readonly threadKey: string;
  /** A message from this window is on its way. */
  readonly sending: boolean;
  /** Something else is in front of the thread, so nobody sees its notices. */
  readonly covered: boolean;
  readonly settingsReady: boolean;
  /** False in a view that only shows the thread, or while its history still loads. */
  readonly threadOpen: boolean;
  readonly working: boolean;
  /** An approval, a question, a plan to accept or held messages wait for the person. */
  readonly waitingForPerson: boolean;
  readonly latestRun: { readonly runId: string; readonly status: string } | null;
  readonly latestRunSettled: boolean;
  readonly runtime: {
    readonly status: string;
    readonly lastErrorClass?: string | null | undefined;
  } | null;
  readonly projection: StarNoticeProjection | null;
  readonly thread:
    | (Pick<ThreadShell, "id"> &
        Partial<
          Pick<ThreadShell, "createdBy" | "lineage" | "reportedBlocker" | "pendingBackgroundTasks">
        >)
    | null;
  readonly project: Pick<Project, "workspaceRoot" | "workspaceSettings"> | null;
}

/** The person asked for the run themselves: no agent, wake or routine sent its first message. */
function personStartedRun(projection: StarNoticeProjection, runId: string): boolean {
  const run = projection.runs.find((candidate) => candidate.id === runId);
  if (!run) return false;
  const startId = orchestrationV2RunStartMessageId(run);
  const message = projection.messages.find((candidate) => candidate.id === startId);
  return message?.createdBy === "user" && message.scheduledTaskId === undefined;
}

/** Whether the open thread just finished a task its person asked for, with nothing else going on. */
export function starNoticeApplies(input: StarNoticeInput): boolean {
  const { latestRun, projection, project, runtime, thread } = input;
  if (!input.settingsReady || !input.threadOpen) return false;
  if (latestRun === null || projection === null || project === null || thread === null)
    return false;
  if (isPersonalAssistantProject(project) || isUnattendedProject(project)) return false;
  if (project.workspaceSettings?.coordinatorThreadId === thread.id) return false;
  if (isOrchestratorThreadId(thread.id) || isCoordinatorNamedThread(thread)) return false;
  if (input.working || !input.latestRunSettled || latestRun.status !== "completed") return false;
  if (runtime?.status === "failed" || runtime?.lastErrorClass === "usage_limit") return false;
  if (input.waitingForPerson || thread.reportedBlocker) return false;
  if ((thread.pendingBackgroundTasks?.length ?? 0) > 0) return false;
  return personStartedRun(projection, latestRun.runId);
}

/** Thread views that open in this window, so a notice held in one of them can end. */
const openedThreadListeners = new Set<(threadKey: string) => void>();

/** Where this window shows the notice after it was seen, until the person moves on. */
interface HeldNotice {
  readonly threadKey: string;
  readonly runId: string;
}

/**
 * The composer's notices, with the star notice when nothing else is shown there.
 *
 * It is shown once. As soon as the person could see it, the setting it shares
 * with the first-run link is saved, so a reload, another window or a crash never
 * brings it back. This window keeps it up until they answer, send the next
 * message, open another thread or leave this one.
 */
export function useStarOnGitHubNotice(
  items: ComposerBannerStackItem[],
  input: StarNoticeInput,
): ComposerBannerStackItem[] {
  const tx = useTx();
  const { covered, sending, threadKey } = input;
  const runId = input.latestRun?.runId ?? null;
  const dismissed = useClientSettings((settings) => settings.starOnGitHubDismissed);
  const updateClientSettings = useUpdateClientSettings();
  const [held, setHeld] = useState<HeldNotice | null>(null);
  const [checkedKey, setCheckedKey] = useState<string | null>(null);

  const isHeld = held !== null && held.threadKey === threadKey && held.runId === runId && !sending;
  const fits = items.length === 0 && starNoticeApplies(input);
  const unseen = fits && !dismissed && !sending;
  const show = fits && (isHeld || (unseen && checkedKey === threadKey));

  // Each visible lifetime gets its own identity, even if we return to the same run.
  const visibleNotice = useRef<HeldNotice | null>(null);
  const canCount = show && !covered && !dismissed;
  useLayoutEffect(() => {
    if (!canCount || runId === null) return;
    visibleNotice.current = { threadKey, runId };
    return () => {
      visibleNotice.current = null;
    };
  }, [canCount, runId, threadKey]);

  // A browser tab keeps the settings it loaded with: ask the store before showing.
  useEffect(() => {
    if (!unseen || checkedKey === threadKey) return;
    let current = true;
    void readStoredClientSetting("starOnGitHubDismissed").then((answered) => {
      if (!current) return;
      if (answered) void updateClientSettings({ starOnGitHubDismissed: true });
      else setCheckedKey(threadKey);
    });
    return () => {
      current = false;
    };
  }, [checkedKey, threadKey, unseen, updateClientSettings]);

  // Saved only once the hold is in place, so the notice never flashes away.
  useEffect(() => {
    if (held !== null) void updateClientSettings({ starOnGitHubDismissed: true });
  }, [held, updateClientSettings]);

  // The next message, also one that failed to send, or a thread left while it was being counted.
  useEffect(() => {
    if (held === null) return;
    const movedOn = sending || held.threadKey !== threadKey;
    if (movedOn || (runId !== null && runId !== held.runId)) setHeld(null);
  }, [held, runId, sending, threadKey]);

  // Another thread opened here, beside this one or in front of it, or this one was left.
  useEffect(() => {
    for (const listener of openedThreadListeners) listener(threadKey);
    const onOpened = (openedKey: string) => {
      if (openedKey === threadKey) return;
      // Invalidate a pending read, but let this pane check again on focus.
      if (visibleNotice.current) visibleNotice.current = { ...visibleNotice.current };
      setHeld(null);
    };
    openedThreadListeners.add(onOpened);
    return () => {
      openedThreadListeners.delete(onOpened);
      setHeld(null);
    };
  }, [threadKey]);

  const onSeen = useCallback(() => {
    const visible = visibleNotice.current;
    if (!visible || visible.threadKey !== threadKey || visible.runId !== runId) return;
    // A newer focus check supersedes an earlier read, even for the same run.
    const notice = { ...visible };
    visibleNotice.current = notice;
    // It may have waited in a background tab while another one was answered.
    void readStoredClientSetting("starOnGitHubDismissed").then((answered) => {
      if (visibleNotice.current !== notice) return;
      visibleNotice.current = null;
      if (answered) void updateClientSettings({ starOnGitHubDismissed: true });
      else setHeld(notice);
    });
  }, [runId, threadKey, updateClientSettings]);

  return useMemo(() => {
    // Never in the quick pop-up: it has room for the answer and little else.
    if (!show || isQuickAskWindow()) return items;
    const hide = () => {
      visibleNotice.current = null;
      setHeld(null);
      void updateClientSettings({ starOnGitHubDismissed: true });
    };
    return [
      {
        id: "star-on-github",
        variant: "default",
        priority: "notice",
        icon: <StarIcon />,
        title: tx("Did this help?"),
        description: tx("A GitHub star helps other developers find Persi."),
        actionsLayout: "wrap-below",
        actions: <StarNoticeActions covered={covered} onHide={hide} onSeen={onSeen} />,
        dismissLabel: tx("Dismiss notice"),
        onDismiss: hide,
      },
    ];
  }, [covered, items, onSeen, show, tx, updateClientSettings]);
}

/** The notice's buttons. They report once they are on screen in the window the person uses. */
function StarNoticeActions({
  covered,
  onHide,
  onSeen,
}: {
  readonly covered: boolean;
  readonly onHide: () => void;
  readonly onSeen: () => void;
}) {
  const tx = useTx();
  const starRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const star = starRef.current;
    if (covered || star === null) return;
    let active = true;
    let onScreen = false;
    const check = () => {
      if (!active) return;
      // Focus too: a desktop window can call itself visible while it is minimized.
      if (onScreen && document.visibilityState === "visible" && document.hasFocus()) onSeen();
    };
    const observer = new IntersectionObserver((entries) => {
      onScreen = entries.at(-1)?.isIntersecting === true;
      check();
    });
    observer.observe(star);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => {
      active = false;
      observer.disconnect();
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
    };
  }, [covered, onSeen]);
  return (
    <>
      <Button
        ref={starRef}
        size="xs"
        variant="outline"
        onClick={() => {
          openRepository();
          onHide();
        }}
      >
        {tx("Star on GitHub")}
      </Button>
      <Button size="xs" variant="outline" onClick={onHide}>
        {tx("Not now")}
      </Button>
    </>
  );
}
