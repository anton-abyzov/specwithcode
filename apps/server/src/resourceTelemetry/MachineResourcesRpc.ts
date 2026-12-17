/**
 * The `server.subscribeMachineResources` and `server.runMachineResourceAction` handlers
 * (increment 1904). Registered one by one beside the core group in ws.ts: adding them to
 * `ServerWsCoreRpcGroup.of` pushed its typing past TypeScript's instantiation limit.
 *
 * The group middleware authorizes both: the stream needs `diagnostics:read`; the action is
 * owner-only (`OWNER_ONLY_RPC_METHODS`), so another machine's key never reaches it.
 *
 * @module MachineResourcesRpc
 */
import { WS_METHODS } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ServerWsRpcGroup } from "../wsServerRpcGroup.ts";
import * as MachineResourceActions from "./MachineResourceActions.ts";
import * as MachineResources from "./MachineResources.ts";

export const layerRpcHandlers = Layer.mergeAll(
  ServerWsRpcGroup.toLayerHandler(
    WS_METHODS.serverSubscribeMachineResources,
    Effect.gen(function* () {
      const machineResources = yield* MachineResources.MachineResources;
      return (input) => machineResources.subscribe(input);
    }),
  ),
  ServerWsRpcGroup.toLayerHandler(
    WS_METHODS.serverRunMachineResourceAction,
    Effect.gen(function* () {
      const actions = yield* MachineResourceActions.MachineResourceActions;
      return (input) => actions.runAction(input);
    }),
  ),
);
