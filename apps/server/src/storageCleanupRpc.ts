/**
 * The `server.getStorageCleanupPlan` and `server.runStorageCleanup` handlers:
 * Settings > Machines > Storage's list of what the cleanup would remove and keep, and its
 * "Clean up now" button; `server.getStorageReclaim` and `server.runStorageReclaim`
 * for its Reclaim section. Both call the storage cleanup service the server
 * started, never a second one: two services would run two sweeps over the same
 * folders. Registered apart from ws.ts (see `WsStorageCleanupRpcGroup`).
 *
 * @module storageCleanupRpc
 */
import { WS_METHODS, WsStorageCleanupRpcGroup } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";

import { RpcInstrumentation } from "./observability/RpcInstrumentation.ts";
import { StorageCleanupService } from "./storageCleanup.ts";

export const layerRpcHandlers = WsStorageCleanupRpcGroup.middleware(RpcInstrumentation).toLayer(
  Effect.gen(function* () {
    const cleanup = yield* StorageCleanupService;
    return {
      [WS_METHODS.serverGetStorageCleanupPlan]: () => cleanup.plan,
      [WS_METHODS.serverRunStorageCleanup]: () => cleanup.cleanNow,
      // The server decides what is safe; the payload only names a category or an offer.
      [WS_METHODS.serverGetStorageReclaim]: () => cleanup.reclaim,
      [WS_METHODS.serverRunStorageReclaim]: (input) => cleanup.runReclaim(input),
    };
  }),
);
