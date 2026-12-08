/**
 * Voice for Persi from the phone, CarPlay and Siri (1690), as one layer for
 * `server.ts`. Nothing runs until a call arrives; live voice needs a saved
 * voice key and stays within the spend store's monthly and per-session limits.
 */
import * as Layer from "effect/Layer";

import type { ServerSecretStore } from "../../auth/ServerSecretStore.ts";
import type { ServerConfig } from "../../config.ts";
import * as FleetTargets from "../../fleet/FleetTargets.ts";
import type { ProjectStoreV2 } from "../../orchestration-v2/ProjectStore.ts";
import type { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import type { ServerSettingsService } from "../../serverSettings.ts";
import { layerSocket } from "./gptLivePort.ts";
import * as LiveVoices from "./liveVoices.ts";
import { layerRpcHandlers } from "./rpc.ts";
import * as VoiceBridge from "./VoiceBridge.ts";
import * as VoiceKeyStore from "./VoiceKeyStore.ts";
import * as VoiceLiveSync from "./VoiceLiveSync.ts";
import * as VoiceSpend from "./VoiceSpend.ts";

/**
 * Spelled out: inferred through the sync layer, this type grows deep enough
 * that the server's whole layer graph no longer checks (1719).
 */
export const layer: Layer.Layer<
  Layer.Success<typeof layerRpcHandlers> | VoiceBridge.VoiceBridge,
  never,
  ProjectStoreV2 | ServerConfig | ServerSecretStore | ServerSettingsService | ThreadManagementService
> = Layer.mergeAll(
  layerRpcHandlers,
  // Shares the key and the preferences with paired machines (1719).
  VoiceLiveSync.layer.pipe(Layer.provide(FleetTargets.layer)),
).pipe(
  Layer.provideMerge(VoiceBridge.layer),
  Layer.provide(
    Layer.mergeAll(layerSocket, VoiceSpend.layer, VoiceKeyStore.layer, LiveVoices.layer),
  ),
);

/** The answering half of the sync, for the server's HTTP routes. */
export const syncRouteLayer = VoiceLiveSync.routeLayer.pipe(Layer.provide(VoiceKeyStore.layer));
