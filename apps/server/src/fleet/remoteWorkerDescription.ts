import { EnvironmentId, ThreadId } from "@specweave-studio/contracts";
import type { StudioFleetRemoteWorker } from "@specweave-studio/contracts/studioFleet";
import { formatStudioThreadHref } from "@specweave-studio/shared/studioThreadLinks";

import { owesResult } from "./handoffDelivery.ts";
import type { RemoteWorkerRecord } from "./RemoteWorkerStore.ts";

export function describeRemoteWorker(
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
