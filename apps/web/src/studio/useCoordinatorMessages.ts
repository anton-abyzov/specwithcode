/**
 * The coordinator messages this machine keeps for a linked project (1427 AC-18):
 * read every ten seconds while the conversation is open, so a merge, a receipt
 * or an answer updates its row in place. The step notifier reads in the
 * background too: a step must reach a person who is not looking at the window.
 */
import type { CoordinatorMessageView, EnvironmentId, ProjectId } from "@specweave-studio/contracts";
import { useCallback, useEffect, useMemo, useRef } from "react";

import { useLiveRefresh } from "../hooks/useLiveRefresh";
import { useEnvironmentQuery } from "../state/query";
import { projectWorkspace } from "./projectWorkspace";

export const COORDINATOR_MESSAGES_REFRESH_MS = 10_000;
export const COORDINATOR_MESSAGES_HIDDEN_REFRESH_MS = 60_000;

const NONE: readonly CoordinatorMessageView[] = [];

// The atom family keys by environment and exact request. A visible conversation
// and its notifier can have offset timers for the same atom. Record starts,
// not response times, so a slow answer does not skip the next scheduled read.
const lastPoll = new WeakMap<object, { at: number; owner: object }>();

// Each group shares one immutable list of follower IDs. Reusing its atom
// avoids serializing the full RPC key again for every follower on each update.
type MessageAtom = ReturnType<typeof projectWorkspace.coordinatorMessages>;
const batchAtoms = new WeakMap<
  readonly ProjectId[],
  { environmentId: EnvironmentId; projectId: ProjectId; atom: MessageAtom }
>();

function messagesAtom(
  environmentId: EnvironmentId,
  projectId: ProjectId,
  otherStepProjectIds: readonly ProjectId[] | undefined,
): MessageAtom {
  if (!otherStepProjectIds) {
    return projectWorkspace.coordinatorMessages({ environmentId, input: { projectId } });
  }
  const batch = batchAtoms.get(otherStepProjectIds);
  if (batch?.environmentId === environmentId && batch.projectId === projectId) return batch.atom;
  const atom = projectWorkspace.coordinatorMessages({
    environmentId,
    input: { projectId, otherStepProjectIds },
  });
  batchAtoms.set(otherStepProjectIds, { environmentId, projectId, atom });
  return atom;
}

export function useCoordinatorMessages(input: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly enabled: boolean;
  readonly background?: boolean;
  readonly otherStepProjectIds?: readonly ProjectId[];
  /** Followers observe the batch atom without arming another timer. */
  readonly observeStepsFor?: ProjectId;
}): {
  readonly list: readonly CoordinatorMessageView[];
  readonly needsIndividualReads: boolean;
} {
  const { environmentId, projectId, enabled, background = false } = input;
  const { otherStepProjectIds, observeStepsFor } = input;
  const polling = enabled && observeStepsFor === undefined;
  const atom = useMemo(
    () => (enabled ? messagesAtom(environmentId, projectId, otherStepProjectIds) : null),
    [enabled, environmentId, projectId, otherStepProjectIds],
  );
  const query = useEnvironmentQuery(atom);
  const { refresh } = query;
  const isPendingRef = useRef(query.isPending);
  useEffect(() => {
    isPendingRef.current = query.isPending;
  }, [query.isPending]);
  const lastRefreshedAtRef = useRef(0);
  const refreshIfIdle = useCallback(() => {
    if (isPendingRef.current || !atom) return;
    const now = Date.now();
    const previous = lastPoll.get(atom);
    if (
      previous !== undefined &&
      previous.owner !== lastRefreshedAtRef &&
      now >= previous.at &&
      now - previous.at < COORDINATOR_MESSAGES_REFRESH_MS
    ) {
      return;
    }
    lastPoll.set(atom, { at: now, owner: lastRefreshedAtRef });
    lastRefreshedAtRef.current = now;
    refresh();
  }, [atom, refresh]);
  useLiveRefresh(refreshIfIdle, {
    enabled: polling && !background,
    key: `coordinator-messages:${environmentId}:${projectId}`,
    intervalMs: COORDINATOR_MESSAGES_REFRESH_MS,
  });
  useEffect(() => {
    if (!polling || !background) return;
    lastRefreshedAtRef.current = Date.now();
    let timer: number | undefined;
    const isHidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";
    const schedule = () => {
      if (timer !== undefined) window.clearInterval(timer);
      const intervalMs = isHidden()
        ? COORDINATOR_MESSAGES_HIDDEN_REFRESH_MS
        : COORDINATOR_MESSAGES_REFRESH_MS;
      timer = window.setInterval(refreshIfIdle, intervalMs);
    };
    schedule();
    const onVisibilityChange = () => {
      schedule();
      if (
        !isHidden() &&
        Date.now() - lastRefreshedAtRef.current >= COORDINATOR_MESSAGES_REFRESH_MS
      ) {
        refreshIfIdle();
      }
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibilityChange);
    }
    return () => {
      if (timer !== undefined) window.clearInterval(timer);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibilityChange);
      }
    };
  }, [background, polling, refreshIfIdle]);
  const groups = query.data?.otherSteps;
  const list =
    observeStepsFor === undefined
      ? (query.data?.messages ?? NONE)
      : (groups?.find((group) => group.projectId === observeStepsFor)?.messages ?? NONE);
  // A pending read is not evidence that a peer needs one query per project.
  const needsIndividualReads =
    otherStepProjectIds !== undefined && query.data !== null && groups === undefined;
  return { list, needsIndividualReads };
}
