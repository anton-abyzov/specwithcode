import type {
  LiveAgentPermissionState,
  LiveAgentSpeechBackend,
} from "@specweave-studio/shared/liveAgent/protocol";

/**
 * A voice grant counts when macOS allowed it or when nothing needs it: with the local speech
 * model the helper does not use Apple's recognizer and reports Speech Recognition `notRequired`.
 */
export function voiceGrantMet(state: LiveAgentPermissionState | undefined): boolean {
  return state === "granted" || state === "notRequired";
}

/**
 * What Apple's recognizer is to a speech route: the one that hears, the backup under another, or
 * unused. The helper decides the same in `AppleSpeechRole.of` (native/live-control/LiveAgentSpeech.swift).
 */
export function appleSpeechRole(route: LiveAgentSpeechBackend): "required" | "backup" | "none" {
  switch (route) {
    case "openai-realtime":
      return "backup";
    case "parakeet-v3":
      return "none";
    default:
      return "required";
  }
}

/**
 * Whether Speech Recognition lets a session on this route listen. As OpenAI's backup it is offered
 * but never required: without it OpenAI hears alone.
 */
export function speechGrantMet(
  route: LiveAgentSpeechBackend,
  state: LiveAgentPermissionState | undefined,
): boolean {
  return appleSpeechRole(route) === "backup" || voiceGrantMet(state);
}
