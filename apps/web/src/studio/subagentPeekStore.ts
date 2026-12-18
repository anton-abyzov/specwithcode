import { useEffect } from "react";
import { create } from "zustand";

/** The subagent whose transcript peeks over its host thread in a project pane. */
export interface OpenSubagentPeek {
  readonly environmentId: string;
  readonly hostThreadId: string;
  readonly subagentThreadId: string;
}

/**
 * The open subagent peek, or null. The peek is the pane's own state, so alerts
 * read it here to treat that subagent as on screen.
 */
export const useSubagentPeekStore = create<{ peek: OpenSubagentPeek | null }>(() => ({
  peek: null,
}));

export function setOpenSubagentPeek(peek: OpenSubagentPeek | null): void {
  useSubagentPeekStore.setState({ peek });
}

/** Whether the thread is the subagent open in the peek. */
export function isPeekedSubagent(
  peek: OpenSubagentPeek | null | undefined,
  environmentId: string,
  threadId: string,
): boolean {
  return peek?.environmentId === environmentId && peek.subagentThreadId === threadId;
}

/**
 * Publishes the peek a pane shows: only while its host is the selected thread,
 * and cleared when it closes or the pane goes.
 */
export function usePublishSubagentPeek(
  host: { readonly environmentId: string; readonly id: string } | null,
  peek: { readonly hostId: string; readonly subagentId: string } | null,
): void {
  const shown = host !== null && peek !== null && peek.hostId === host.id;
  const environmentId = shown ? host.environmentId : null;
  const hostThreadId = shown ? host.id : null;
  const subagentThreadId = shown ? peek.subagentId : null;
  useEffect(() => {
    if (environmentId === null || hostThreadId === null || subagentThreadId === null) return;
    const open: OpenSubagentPeek = { environmentId, hostThreadId, subagentThreadId };
    setOpenSubagentPeek(open);
    return () => {
      if (useSubagentPeekStore.getState().peek === open) setOpenSubagentPeek(null);
    };
  }, [environmentId, hostThreadId, subagentThreadId]);
}
