import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
} from "./auth.ts";

/**
 * The voice calls for Persi (1690), by name. A `voice:converse` session (a
 * locked phone) may make only the calls in `VOICE_CONVERSE_RPC_METHODS`; every
 * other call is refused. The payloads and the RPC group are in `voice.ts`.
 */
export const VOICE_RPC_METHODS = {
  ask: "voice.ask",
  reply: "voice.reply",
  liveStart: "voice.liveStart",
  liveStream: "voice.liveStream",
  liveSend: "voice.liveSend",
  liveEnd: "voice.liveEnd",
  status: "voice.status",
  setLiveKey: "voice.setLiveKey",
  clearLiveKey: "voice.clearLiveKey",
  updatePreferences: "voice.updatePreferences",
} as const;

/**
 * What a full session needs for each voice call. The server spreads it into
 * its per-method scope map when the voice group joins the socket (T-05).
 */
export const VOICE_RPC_SCOPES = {
  [VOICE_RPC_METHODS.ask]: AuthOrchestrationOperateScope,
  [VOICE_RPC_METHODS.reply]: AuthOrchestrationReadScope,
  [VOICE_RPC_METHODS.liveStart]: AuthOrchestrationOperateScope,
  [VOICE_RPC_METHODS.liveStream]: AuthOrchestrationOperateScope,
  [VOICE_RPC_METHODS.liveSend]: AuthOrchestrationOperateScope,
  [VOICE_RPC_METHODS.liveEnd]: AuthOrchestrationOperateScope,
  [VOICE_RPC_METHODS.status]: AuthOrchestrationReadScope,
  [VOICE_RPC_METHODS.setLiveKey]: AuthSettingsWriteScope,
  [VOICE_RPC_METHODS.clearLiveKey]: AuthSettingsWriteScope,
  [VOICE_RPC_METHODS.updatePreferences]: AuthSettingsWriteScope,
} as const;

/**
 * The only calls a `voice:converse` session may make: say something to Persi,
 * hear the answer, open and end a live session, and read whether voice is
 * available. The key and the limits are never among them.
 */
export const VOICE_CONVERSE_RPC_METHODS: ReadonlySet<string> = new Set([
  VOICE_RPC_METHODS.ask,
  VOICE_RPC_METHODS.reply,
  VOICE_RPC_METHODS.liveStart,
  VOICE_RPC_METHODS.liveStream,
  VOICE_RPC_METHODS.liveSend,
  VOICE_RPC_METHODS.liveEnd,
  VOICE_RPC_METHODS.status,
]);
