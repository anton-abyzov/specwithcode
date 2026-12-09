import { createEnvironmentRpcCommand } from "@specweave-studio/client-runtime/state/runtime";
import { VOICE_RPC_METHODS } from "@specweave-studio/contracts";

import { connectionAtomRuntime } from "../connection/runtime";

export const liveVoiceStatus = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "live-voice:status",
  tag: VOICE_RPC_METHODS.status,
});

export const saveLiveVoiceKey = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "live-voice:save-key",
  tag: VOICE_RPC_METHODS.setLiveKey,
});

export const removeLiveVoiceKey = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "live-voice:remove-key",
  tag: VOICE_RPC_METHODS.clearLiveKey,
});
