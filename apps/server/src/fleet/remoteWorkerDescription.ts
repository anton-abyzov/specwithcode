import { EnvironmentId, type ProjectId, ThreadId } from "@specweave-studio/contracts";
import type {
  StudioFleetProjectRemoteWorkers,
  StudioFleetRemoteWorker,
} from "@specweave-studio/contracts/studioFleet";
import { formatStudioThreadHref } from "@specweave-studio/shared/studioThreadLinks";

import { Effect } from "effect";

import { owesResult } from "./handoffDelivery.ts";
import { launcherOf, type RemoteWorkerRecord } from "./RemoteWorkerStore.ts";

function describeRemoteWorker(
  row: RemoteWorkerRecord,
  machineLabel: string,
  reachable: boolean,
): StudioFleetRemoteWorker {
  return {
    id: row.id,
    machineId: row.machineId,
    machineLabel,
    environmentId: EnvironmentId.make(row.environmentId),
    callerThreadId: ThreadId.make(row.callerThreadId),
    remoteThreadId: row.remoteThreadId === null ? null : ThreadId.make(row.remoteThreadId),
    threadRef:
      row.remoteThreadId === null
        ? null
        : formatStudioThreadHref(row.remoteThreadId, row.environmentId),
    title: row.title,
    state: row.state,
    lastStatus: row.lastStatus,
    reachable,
    updatedAt: row.updatedAt as StudioFleetRemoteWorker["updatedAt"],
    // An adopted worker started in the replaced coordinator's conversation.
    ...(row.adoptedFrom
      ? {}
      : { launchedAt: row.launchStartedAt as StudioFleetRemoteWorker["updatedAt"] }),
    ...(row.runtimeMode === undefined ? {} : { runtimeMode: row.runtimeMode }),
    ...(row.loweredFrom === undefined ? {} : { loweredFrom: row.loweredFrom }),
    ...(owesResult(row) && row.handoff.awaiting !== undefined
      ? { awaiting: row.handoff.awaiting === "continuation" ? "handoff" : "run" }
      : {}),
  };
}

export function describeWorkersByProject(
  projectIds: ReadonlyArray<ProjectId>,
  rows: ReadonlyArray<RemoteWorkerRecord>,
  configured: ReadonlyArray<{ readonly id: string; readonly label: string }>,
  here: { readonly environmentId: string; readonly label: string },
  reachable: (machineId: string) => Effect.Effect<boolean>,
): Effect.Effect<ReadonlyArray<StudioFleetProjectRemoteWorkers>> {
  const byProject = new Map<string, Array<RemoteWorkerRecord>>();
  for (const projectId of projectIds) byProject.set(projectId, []);
  for (const row of rows) {
    const relevant = byProject.get(row.projectId);
    // A project's list names the thread that started each worker; a client's have none.
    if (relevant && row.state !== "disposed" && launcherOf(row).kind === "thread")
      relevant.push(row);
  }
  const describeWorker = (row: RemoteWorkerRecord) =>
    Effect.map(reachable(row.machineId), (isReachable) => {
      // A handed-off thread that came back runs on this machine.
      const machineLabel =
        configured.find((machine) => machine.id === row.machineId)?.label ??
        (row.machineId === here.environmentId ? here.label : row.machineId);
      return describeRemoteWorker(row, machineLabel, isReachable);
    });
  return Effect.forEach(projectIds, (projectId) =>
    Effect.map(
      Effect.forEach(
        (byProject.get(projectId) ?? [])
          .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
          .slice(0, 50),
        describeWorker,
      ),
      (workers) => ({ projectId, workers }),
    ),
  );
}
