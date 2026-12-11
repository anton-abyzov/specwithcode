import { WS_METHODS } from "@specweave-studio/contracts";
import type { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { createEnvironmentRpcCommand } from "./runtime.ts";

/**
 * RPC commands of Settings > Machines > Storage: the cleanup plan, "Clean up now" and the
 * Reclaim view. Kept apart from `server.ts` for its line limit; spread into
 * `createServerEnvironmentAtoms`.
 */
export function createStorageCleanupCommands<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    getStorageCleanupPlan: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:get-storage-cleanup-plan",
      tag: WS_METHODS.serverGetStorageCleanupPlan,
      concurrency: { mode: "singleFlight", key: ({ environmentId }) => environmentId },
    }),
    runStorageCleanup: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:run-storage-cleanup",
      tag: WS_METHODS.serverRunStorageCleanup,
      concurrency: { mode: "singleFlight", key: ({ environmentId }) => environmentId },
    }),
    getStorageReclaim: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:get-storage-reclaim",
      tag: WS_METHODS.serverGetStorageReclaim,
      concurrency: { mode: "singleFlight", key: ({ environmentId }) => environmentId },
    }),
    runStorageReclaim: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:run-storage-reclaim",
      tag: WS_METHODS.serverRunStorageReclaim,
      // Serial, not shared: two runs name different categories or offered folders.
      concurrency: { mode: "serial", key: ({ environmentId }) => environmentId },
    }),
  };
}
