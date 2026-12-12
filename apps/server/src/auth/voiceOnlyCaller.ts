/**
 * Whether the current RPC comes from a locked phone's voice login (1690
 * AC-02): a session that holds `voice:converse` and cannot even read this
 * machine. Set per call by `RpcAuthorization.layer`. The voice handlers use it
 * to apply the owner's locked-phone switch on every call, not only when the
 * credential was minted, so turning the switch off stops a voice login that is
 * still within its 7 days (D-09).
 */
import * as Context from "effect/Context";

export const VoiceOnlyCaller = Context.Reference<boolean>(
  "studio/auth/voiceOnlyCaller/VoiceOnlyCaller",
  { defaultValue: () => false },
);
