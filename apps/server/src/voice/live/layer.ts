/**
 * Voice for Persi from the phone, CarPlay and Siri (1690), as one layer for
 * `server.ts`. Nothing runs until a call arrives; live voice needs a saved
 * voice key and stays within the spend store's monthly and per-session limits.
 */
import * as Layer from "effect/Layer";

import * as FleetTargets from "../../fleet/FleetTargets.ts";

import { layerSocket } from "./gptLivePort.ts";
import * as LiveVoices from "./liveVoices.ts";
import { layerRpcHandlers } from "./rpc.ts";
import * as VoiceBridge from "./VoiceBridge.ts";
import * as VoiceKeyStore from "./VoiceKeyStore.ts";
import * as VoiceLiveSync from "./VoiceLiveSync.ts";
import * as VoiceSpend from "./VoiceSpend.ts";

export const layer = layerRpcHandlers.pipe(
  // Shares the key and the preferences with paired machines (1719).
  Layer.provideMerge(VoiceLiveSync.layer.pipe(Layer.provide(FleetTargets.layer))),
  Layer.provideMerge(VoiceBridge.layer),
  Layer.provide(
    Layer.mergeAll(layerSocket, VoiceSpend.layer, VoiceKeyStore.layer, LiveVoices.layer),
  ),
);

/** The answering half of the sync, for the server's HTTP routes. */
export const syncRouteLayer = VoiceLiveSync.routeLayer.pipe(
  // Merged, not provided: route handlers resolve services per request.
  Layer.provideMerge(VoiceKeyStore.layer),
);
