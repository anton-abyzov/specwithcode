import type {
  AttentionRoot,
  RemoteAsk,
} from "@specweave-studio/client-runtime/state/projectAttention";
import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";

/**
 * The worker threads that hold an ask of their own while the coordinator holds none.
 * An ask counts only on the thread that holds it, so the coordinator's chip points
 * at these instead of turning into "Needs you" itself. Empty while the coordinator
 * asks something: its own ask leads, as before.
 */
export function workerThreadsNeedingYou(
  roots: readonly AttentionRoot[],
  remoteAsks: readonly RemoteAsk[] = [],
): WorkerAsk[] {
  const asking = roots.filter((root) => root.actions.length > 0 && root.raised !== false);
  if (asking.some((root) => root.coordinator)) return [];
  // The ask may be held by a subagent folded into its worker: open the holder, where
  // the card is, and name the worker the person knows.
  const loaded = asking.map((root): WorkerAsk => ({
    id: (root.actions[0]?.threadId ?? root.thread.id) as EnvironmentThreadShell["id"],
    environmentId: (root.actions[0]?.environmentId ??
      root.thread.environmentId) as EnvironmentThreadShell["environmentId"],
    title: root.thread.title?.trim() ?? "",
  }));
  // A worker on another machine whose thread is not loaded here: counted, with no root.
  const remote = remoteAsks
    .filter((ask) => ask.raised !== false)
    .map((ask): WorkerAsk => ({
      id: ask.threadId as EnvironmentThreadShell["id"],
      environmentId: ask.environmentId as EnvironmentThreadShell["environmentId"],
      title: ask.title,
      unloaded: true,
    }));
  return [...loaded, ...remote];
}

/** The thread to open for a worker's ask, and the worker's title. */
export interface WorkerAsk {
  readonly id: EnvironmentThreadShell["id"];
  readonly environmentId: EnvironmentThreadShell["environmentId"];
  readonly title: string;
  /** Not loaded on this machine: it opens as its own page, not beside the coordinator. */
  readonly unloaded?: boolean;
}

/** The chip's added words, before the assistant's rewording: "2 threads need you". */
export function workersNeedYouText(count: number): string {
  return count === 1 ? "1 thread needs you" : `${count} threads need you`;
}

/**
 * Whether the coordinator header shows its Artifacts button. The Overview tab bar carries
 * the Artifacts tab and its count, so the button shows only while that bar is not on screen:
 * the panel is closed, or a thread fills it with its own header.
 */
export function headerArtifactsButtonShown(state: {
  readonly paneOpen: boolean;
  readonly threadSelected: boolean;
}): boolean {
  return !state.paneOpen || state.threadSelected;
}
