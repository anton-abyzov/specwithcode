import type {
  AttentionRoot,
  RemoteAsk,
} from "@specweave-studio/client-runtime/state/projectAttention";

/** The thread a project's needs-you badge opens. */
export interface NeedsYouTarget {
  readonly environmentId: string;
  readonly threadId: string;
}

/**
 * The worker a project row's needs-you badge opens: the first root, in the
 * project's attention order, that this window raises and that holds an ask.
 * An ask folded into a root from one of its subagents opens that subagent, as
 * the next-needs-you shortcut does, so its card is the one on screen.
 *
 * The coordinator is skipped: its own asks are on the project page the row
 * already opens. Null when only the coordinator needs the person, or nothing
 * does, so the badge keeps opening the project.
 *
 * A worker on another machine whose thread is not loaded here has no root; when no
 * root asks, the first such worker this window counts is the target.
 */
export function firstNeedsYouTarget(
  roots: ReadonlyArray<Pick<AttentionRoot, "coordinator" | "actions" | "raised">>,
  remoteAsks: ReadonlyArray<
    Pick<RemoteAsk, "environmentId" | "threadId" | "raised" | "filedElsewhere">
  > = [],
): NeedsYouTarget | null {
  for (const root of roots) {
    if (root.coordinator || root.raised === false) continue;
    const action = root.actions[0];
    if (!action) continue;
    return { environmentId: action.environmentId, threadId: action.threadId };
  }
  // Only when the coordinator asks nothing itself: its ask is on the page the row opens.
  if (roots.some((root) => root.coordinator && root.actions.length > 0)) return null;
  const remote = remoteAsks.find((ask) => ask.raised !== false && !ask.filedElsewhere);
  return remote ? { environmentId: remote.environmentId, threadId: remote.threadId } : null;
}
