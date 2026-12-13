import { useEffect, useRef, useState, type RefObject } from "react";
import type { EnvironmentId, FolderCopyStatus } from "@specweave-studio/contracts";
import { isAbortError, type PendingCopy } from "./handoffFolderCopyPending";
import { REPOSITORY_SETTLE_MS } from "./handoffFolderCopyRules";
import type { RepositoryChoices } from "./handoffCopySecrets";
import { messageOf } from "./useCoordinatorTransfer";

// A dialog can close while its last choice is on the way to the destination.
// Until that request settles, polling could still return the previous preview.
const decisions = new Map<string, number>();
export const repositoryDecisionPending = (operationId: string) => decisions.has(operationId);

export async function sendRepositoryDecision(operationId: string, send: () => Promise<void>) {
  decisions.set(operationId, (decisions.get(operationId) ?? 0) + 1);
  try {
    await send();
  } finally {
    const remaining = decisions.get(operationId)! - 1;
    if (remaining) decisions.set(operationId, remaining);
    else decisions.delete(operationId);
  }
}

/** What a re-compare needs from the dialog, read when it runs: the dialog defines these later. */
export interface RepositoryReplanSteps {
  readonly latestPending: RefObject<PendingCopy | null>;
  readonly sendChoices: (
    environmentId: EnvironmentId,
    operationId: string,
    choices: RepositoryChoices,
  ) => Promise<void>;
  readonly pollCopy: (
    environmentId: EnvironmentId,
    operationId: string,
    signal: AbortSignal,
  ) => Promise<FolderCopyStatus>;
  readonly withoutReplaceAll: (saved: PendingCopy) => PendingCopy;
  readonly show: (next: FolderCopyStatus) => void;
  readonly setError: (message: string) => void;
}

/**
 * Clone and skip clicks on Review: they show at once and wait briefly, so several clicks
 * re-compare once. The preview stays on screen while the destination compares, with the
 * progress panel and Run in background; Copy waits for it. A click still waiting when the
 * dialog closes is sent then, so Run in background never drops it.
 */
export function useRepositoryReplan(steps: () => RepositoryReplanSteps) {
  const latest = useRef(steps);
  latest.current = steps;
  // Clone and skip choices not yet in the destination's plan, and whether it is re-comparing.
  const [choices, setChoices] = useState<RepositoryChoices | null>(null);
  const [replanning, setReplanning] = useState(false);
  const draft = useRef<RepositoryChoices | null>(null);
  const timer = useRef<number | null>(null);
  const sending = useRef(false);
  const closed = useRef(false);
  const active = useRef<{ sent: RepositoryChoices; controller: AbortController } | null>(null);

  const send = async () => {
    if (sending.current) return;
    sending.current = true;
    const { latestPending, sendChoices, pollCopy, withoutReplaceAll, show, setError } =
      latest.current();
    try {
      const saved = latestPending.current;
      if (!saved || !draft.current) return;
      const environmentId = saved.environmentId as EnvironmentId;
      if (saved.replaceAll) withoutReplaceAll(saved);
      // Keep the watcher away from intermediate previews until every click is sent.
      await sendRepositoryDecision(saved.operationId, async () => {
        while (draft.current && latestPending.current?.operationId === saved.operationId) {
          const sent = draft.current;
          const controller = new AbortController();
          active.current = { sent, controller };
          await sendChoices(environmentId, saved.operationId, sent);
          if (closed.current && draft.current === sent) return;
          const next = await pollCopy(environmentId, saved.operationId, controller.signal);
          if (next.state === "previewed" && draft.current !== sent) continue;
          draft.current = null;
          setChoices(null);
          if (next.state !== "previewed") show(next);
          break;
        }
      });
    } catch (cause) {
      draft.current = null;
      setChoices(null);
      if (!isAbortError(cause)) setError(messageOf(cause));
    } finally {
      active.current = null;
      sending.current = false;
      if (timer.current === null) setReplanning(false);
    }
  };
  const latestSend = useRef(send);
  latestSend.current = send;

  const change = (next: RepositoryChoices) => {
    draft.current = next;
    setChoices(next);
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      timer.current = null;
      void latestSend.current();
    }, REPOSITORY_SETTLE_MS);
    setReplanning(true);
  };

  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = null;
      // The destination accepts edits only on a preview. If another click is queued,
      // finish the current comparison before submitting it, even after unmount.
      if (active.current) {
        if (active.current.sent === draft.current) active.current.controller.abort();
      } else if (draft.current) void latestSend.current();
    };
  }, []);

  return { choices, replanning, draft, change };
}
