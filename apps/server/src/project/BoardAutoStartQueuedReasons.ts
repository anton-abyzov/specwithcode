import type { ProjectId } from "@specweave-studio/contracts";

/**
 * Shared live queue map written by `BoardAutoStartService` and read by `projects.board`
 * so capacity-held cards display `Queued`. Kept in a leaf module with no server imports
 * so `ThreadIncrementProgressService` (imported by `Orchestrator`) cannot pull in a
 * module-init cycle back through `ProviderFallbackWorker` and `ScheduledTaskStorage`.
 */
export const boardAutoStartQueuedReasonsByProject = new Map<ProjectId, Map<string, string>>();

export function getBoardAutoStartQueuedReasons(
  projectId: ProjectId,
): ReadonlyMap<string, string> | undefined {
  const map = boardAutoStartQueuedReasonsByProject.get(projectId);
  return map && map.size > 0 ? map : undefined;
}

export function clearBoardAutoStartQueuedReasons(): void {
  boardAutoStartQueuedReasonsByProject.clear();
}
