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

export type AppleSpeechRole = "required" | "backup" | "none";

/**
 * What Apple's recognizer is to a speech route: the one that hears, the backup under another, or
 * unused. The helper decides the same in `AppleSpeechRole.of` (native/live-control/LiveAgentSpeech.swift).
 * `helperBackup` is the report's `speechBackup`: an older helper still needs Speech Recognition.
 */
export function appleSpeechRole(
  route: LiveAgentSpeechBackend,
  helperBackup: boolean | undefined,
): AppleSpeechRole {
  switch (route) {
    case "openai-realtime":
      return helperBackup ? "backup" : "required";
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
  role: AppleSpeechRole,
  state: LiveAgentPermissionState | undefined,
): boolean {
  return role === "backup" || voiceGrantMet(state);
}
