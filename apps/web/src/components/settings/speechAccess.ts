import type { LiveAgentPermissionState } from "@specweave-studio/shared/liveAgent/protocol";

/**
 * A voice grant counts when macOS allowed it or when nothing needs it: with the local speech
 * model the helper does not use Apple's recognizer and reports Speech Recognition `notRequired`.
 */
export function voiceGrantMet(state: LiveAgentPermissionState | undefined): boolean {
  return state === "granted" || state === "notRequired";
}
