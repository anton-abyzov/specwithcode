/**
 * Whether ChatView's composer overlay shows a pending person card, and which
 * card. Pure, so the subagent slide-over and its tests use the same rules.
 *
 * @module ChatView.composerOverlay
 */
import type { OrchestrationV2ProjectedTurnItem, RunId } from "@specweave-studio/contracts";
import { isSettledRunStatus } from "@specweave-studio/client-runtime/worktree-setup";

type RunStatuses = ReadonlyArray<{ readonly id: RunId; readonly status: string }>;

/**
 * An access or secret card its run still waits on. A card whose run ended
 * cannot be answered, so it offers no Allow or Deny; an unknown run still counts.
 */
export function isPendingPersonCardOnLiveRun(
  item: OrchestrationV2ProjectedTurnItem["item"],
  runs: RunStatuses,
): boolean {
  const pending =
    (item.type === "access_request" && item.accessStatus === "pending") ||
    (item.type === "secret_request" && item.secretStatus === "pending");
  if (!pending || item.runId == null) return pending;
  return !isSettledRunStatus(runs.find((run) => run.id === item.runId)?.status);
}

/**
 * The newest access request this thread's live run waits on: its card sits
 * above the composer, and the timeline keeps a one-line note of it.
 */
export function newestLivePendingAccessRequest(
  rows: ReadonlyArray<OrchestrationV2ProjectedTurnItem>,
  runs: RunStatuses,
): Extract<OrchestrationV2ProjectedTurnItem["item"], { readonly type: "access_request" }> | null {
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index];
    if (row?.visibility !== "local" || row.item.type !== "access_request") continue;
    if (isPendingPersonCardOnLiveRun(row.item, runs)) return row.item;
  }
  return null;
}

/** The composer overlay: a transcript-only view mounts it only for a pending card. */
export function composerOverlayState(input: {
  readonly transcriptOnly: boolean;
  readonly allowPendingRequestActions: boolean;
  readonly hasPendingRequestControls: boolean;
  readonly isProviderSubagent: boolean;
  readonly isRevertingCheckpoint: boolean;
}) {
  const showPendingOnlyOverlay =
    input.transcriptOnly && input.allowPendingRequestActions && input.hasPendingRequestControls;
  const hidden = input.transcriptOnly && !showPendingOnlyOverlay;
  return {
    showPendingOnlyOverlay,
    // A provider-native subagent shows a status bar instead of the composer.
    composerMounted: !input.isProviderSubagent || showPendingOnlyOverlay,
    hidden,
    inert: input.isRevertingCheckpoint || hidden,
  };
}
