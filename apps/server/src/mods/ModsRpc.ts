import { WS_METHODS, WsModsLiveRpcGroup } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";

import { RpcInstrumentation } from "../observability/RpcInstrumentation.ts";
import * as ModsWatcher from "./ModsWatcher.ts";
import * as StudioMods from "./StudioMods.ts";

/**
 * The `mods.read` and `mods.subscribeChanges` handlers, registered apart from
 * the rest of the WebSocket API (see `WsModsLiveRpcGroup`).
 */
export const layerRpcHandlers = WsModsLiveRpcGroup.middleware(RpcInstrumentation).toLayer(
  Effect.gen(function* () {
    const mods = yield* StudioMods.StudioMods;
    const watcher = yield* ModsWatcher.ModsWatcher;
    return {
      [WS_METHODS.modsRead]: (input) => mods.read(input),
      [WS_METHODS.modsSubscribeChanges]: () => watcher.changes,
    };
  }),
);
