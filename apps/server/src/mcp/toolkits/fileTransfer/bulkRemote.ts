import {
  OrchestratorMcpFailure,
  type OrchestratorMcpMachineRef,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import type { RemoteWorkersShape } from "../../../fleet/RemoteWorkers.ts";
import {
  BulkOffers,
  type BulkRequest,
  type BulkAnswer,
  type BulkScope,
} from "../../../fleet/fileTransfer/bulkFiles.ts";
import { FileTransferRefusal } from "../../../fleet/fileTransfer/files.ts";

const instances = new Map<string, BulkOffers>();
export function endpoint(scope: BulkScope, request: BulkRequest) {
  let instance = instances.get(scope.stateDir);
  if (!instance) {
    instance = new BulkOffers();
    instances.set(scope.stateDir, instance);
  }
  return instance.call(scope, request);
}
export function control(request: string): BulkRequest {
  const parsed = JSON.parse(request) as BulkRequest;
  if (parsed.action === "write" || parsed.data !== undefined)
    throw new FileTransferRefusal("Use the file chunk channel for bytes.");
  return parsed;
}

export function bulkRemote(remote: RemoteWorkersShape, machine: OrchestratorMcpMachineRef) {
  return (request: BulkRequest): Effect.Effect<BulkAnswer, OrchestratorMcpFailure> => {
    const write = request.action === "write";
    return remote
      .proxy({
        machine,
        tool: write ? "studio_file_chunk" : "studio_file_bulk",
        arguments: write
          ? { offerId: "bulk:" + request.id, index: request.index, data: request.data }
          : { request: JSON.stringify(request) },
        timeoutMs: 60000,
      })
      .pipe(
        Effect.mapError((error) =>
          error.code === "machine_unsupported"
            ? new OrchestratorMcpFailure({
                code: error.code,
                message:
                  machine.label +
                  " needs a newer Persi for folders and large files. Please update it.",
              })
            : error,
        ),
        Effect.flatMap((value) =>
          Effect.try({
            try: () => {
              if (write) {
                if ((value as { last?: boolean })?.last !== false)
                  throw new FileTransferRefusal("No receipt.");
                return {};
              }
              const parsed = JSON.parse((value as { answer: string }).answer);
              if (!parsed || typeof parsed !== "object")
                throw new FileTransferRefusal("No receipt.");
              return parsed as BulkAnswer;
            },
            catch: () =>
              new OrchestratorMcpFailure({
                code: "orchestration_error",
                message: "Unreadable transfer receipt.",
              }),
          }),
        ),
      );
  };
}
