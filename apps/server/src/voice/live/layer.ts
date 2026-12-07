/**
 * Voice for Persi from the phone, CarPlay and Siri (1690), as one layer for
 * `server.ts`. Nothing runs until a call arrives; live voice needs a saved
 * voice key and stays within the spend store's monthly and per-session limits.
 */
import * as Layer from "effect/Layer";

import { layerSocket } from "./gptLivePort.ts";
import * as LiveVoices from "./liveVoices.ts";
import { layerRpcHandlers } from "./rpc.ts";
import * as VoiceBridge from "./VoiceBridge.ts";
import * as VoiceKeyStore from "./VoiceKeyStore.ts";
import * as VoiceSpend from "./VoiceSpend.ts";

export const layer = layerRpcHandlers.pipe(
  Layer.provideMerge(VoiceBridge.layer),
  Layer.provide(
    Layer.mergeAll(layerSocket, VoiceSpend.layer, VoiceKeyStore.layer, LiveVoices.layer),
  ),
);
