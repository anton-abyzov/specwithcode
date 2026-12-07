/**
 * The one message each voice refusal says (1690). The assistant is called
 * Persi wherever a person reads or hears it (1692); ids stay `percy`. Fixed per reason, so no
 * provider text, key or path ever reaches the phone. Live refusals carry
 * `fallback: "builtin"`: the phone carries on with the built-in engine.
 */
import { VoiceConverseError, type VoiceConverseReason } from "@specweave-studio/contracts";

const MESSAGES: Record<VoiceConverseReason, string> = {
  "percy-off": "Persi is turned off on this machine. Turn it on in Settings.",
  "percy-missing": "This machine has no Persi yet. Open SpecWithCode on the Mac to set one up.",
  "percy-not-started": "Persi has not started on this machine yet. Open it once in SpecWithCode.",
  "no-live-key": "Live voice needs an OpenAI key saved on this machine.",
  "monthly-cap":
    "Persi's live voice reached this month's spend limit. The built-in voice still works.",
  "team-rules": "Your team's rules do not approve live voice.",
  "update-hold": "This machine is updating. Try again in a minute.",
  busy: "This machine is busy. Try again in a moment.",
  "not-found": "That voice request or session was not found.",
  upstream: "OpenAI could not start live voice. Try again later.",
  invalid: "This machine did not take that request.",
  "live-unavailable": "Live voice is not available on this machine yet.",
};

/** Reasons that only a live session gives; the built-in engine still works. */
const LIVE_ONLY: ReadonlySet<VoiceConverseReason> = new Set([
  "no-live-key",
  "monthly-cap",
  "team-rules",
  "upstream",
  "live-unavailable",
]);

export const voiceRefusal = (
  reason: VoiceConverseReason,
  options?: { readonly live?: boolean },
): VoiceConverseError =>
  new VoiceConverseError({
    reason,
    message: MESSAGES[reason],
    ...(LIVE_ONLY.has(reason) || options?.live === true ? { fallback: "builtin" as const } : {}),
  });
