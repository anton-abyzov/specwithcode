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

export function useCoordinatorMessages(input: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly enabled: boolean;
  readonly background?: boolean;
  readonly otherStepProjectIds?: readonly ProjectId[];
}): {
  readonly list: readonly CoordinatorMessageView[];
  readonly byId: ReadonlyMap<string, CoordinatorMessageView>;
  readonly otherSteps: ReadonlyMap<ProjectId, readonly CoordinatorMessageView[]>;
  readonly needsIndividualReads: boolean;
} {
  const { environmentId, projectId, enabled, background = false } = input;
  const query = useEnvironmentQuery(
    enabled
      ? projectWorkspace.coordinatorMessages({
          environmentId,
          input:
            input.otherStepProjectIds === undefined
              ? { projectId }
              : { projectId, otherStepProjectIds: input.otherStepProjectIds },
        })
      : null,
  );
  const { refresh } = query;
  const isPendingRef = useRef(query.isPending);
  useEffect(() => {
    isPendingRef.current = query.isPending;
  }, [query.isPending]);
  const lastRefreshedAtRef = useRef(0);
  const refreshIfIdle = useCallback(() => {
    if (isPendingRef.current) return;
    lastRefreshedAtRef.current = Date.now();
    refresh();
  }, [refresh]);
  useLiveRefresh(refreshIfIdle, {
    enabled: enabled && !background,
    key: `coordinator-messages:${environmentId}:${projectId}`,
    intervalMs: COORDINATOR_MESSAGES_REFRESH_MS,
  });
  useEffect(() => {
    if (!enabled || !background) return;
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
  }, [background, enabled, refreshIfIdle]);
  const list = query.data?.messages ?? NONE;
  const byId = useMemo(() => new Map(list.map((message) => [message.id, message])), [list]);
  const groups = query.data?.otherSteps;
  const otherSteps = useMemo(
    () => new Map(groups?.map((group) => [group.projectId, group.messages] as const)),
    [groups],
  );
  // A pending read is not evidence that a peer needs one query per project.
  const needsIndividualReads =
    input.otherStepProjectIds !== undefined && query.data !== null && groups === undefined;
  return { list, byId, otherSteps, needsIndividualReads };
}
