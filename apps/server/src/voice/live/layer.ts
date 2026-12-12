/**
 * Voice for Persi from the phone, CarPlay and Siri (1690), as one layer for
 * `server.ts`. Nothing runs until a call arrives; live voice needs a saved
 * voice key and stays within the spend store's monthly and per-session limits.
 */
import * as Layer from "effect/Layer";
import type * as SqlClient from "effect/sql/SqlClient";

import type { ServerSecretStore } from "../../auth/ServerSecretStore.ts";
import type { ServerConfig } from "../../config.ts";
import * as FleetTargets from "../../fleet/FleetTargets.ts";
import * as IdAllocator from "../../orchestration-v2/IdAllocator.ts";
import * as RuntimeLayer from "../../orchestration-v2/runtimeLayer.ts";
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
import * as VoiceTranscripts from "./VoiceTranscripts.ts";

/**
 * Spelled out, so the server's layer graph sees a flat type and adding to this
 * layer does not deepen what it checks (1719).
 */
export const layer: Layer.Layer<
  Layer.Success<typeof layerRpcHandlers> | VoiceBridge.VoiceBridge,
  never,
  | ProjectStoreV2
  | ServerConfig
  | ServerSecretStore
  | ServerSettingsService
  // The event store behind the transcript notice in Persi's chat (1795).
  | SqlClient.SqlClient
  | ThreadManagementService
> = Layer.mergeAll(
  layerRpcHandlers,
  // Shares the key and the preferences with paired machines (1719).
  VoiceLiveSync.layer.pipe(Layer.provide(FleetTargets.layer)),
).pipe(
  Layer.provideMerge(VoiceBridge.layer),
  Layer.provide(
    Layer.mergeAll(
      layerSocket,
      VoiceSpend.layer,
      VoiceKeyStore.layer,
      LiveVoices.layer,
      // Saved transcripts and their calm notice in Persi's chat (1795 AC-06).
      VoiceTranscripts.layer.pipe(
        Layer.provide(Layer.mergeAll(RuntimeLayer.layerEventSink, IdAllocator.layer)),
      ),
    ),
  ),
);

/** The answering half of the sync, for the server's HTTP routes. */
export const syncRouteLayer = VoiceLiveSync.routeLayer.pipe(Layer.provide(VoiceKeyStore.layer));
