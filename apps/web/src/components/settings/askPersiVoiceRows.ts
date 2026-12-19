import type {
  LiveAgentPermissionName,
  LiveAgentPermissionReport,
  LiveAgentPermissionState,
} from "@specweave-studio/shared/liveAgent/protocol";
import type { HearingPhase } from "./AskPersiHearingCheck";

export const VOICE_PERMISSIONS = ["microphone", "speech"] as const;
export type VoicePermission = (typeof VOICE_PERMISSIONS)[number];

/**
 * What one voice row says. Three different facts, never one word for all of them:
 * macOS allows it (`allowed`), the microphone is open right now (`listening`), and macOS allows
 * it but no sound can come in (`noInput`). The rest are why it is not allowed.
 */
export type VoiceRowStatus =
  | "unknown"
  | "ask"
  | "allowed"
  | "listening"
  | "noInput"
  | "off"
  | "blocked";

export interface VoiceRow {
  readonly name: VoicePermission;
  readonly status: VoiceRowStatus;
  /** It was allowed earlier in this window and is not now: macOS took it back. */
  readonly revoked: boolean;
}

/**
 * The voice permissions this window has shown, in the order they were first shown. A row joins
 * when its permission is listed and never leaves: allowing Microphone must turn its row into
 * "Allowed", not remove it.
 */
export function shownVoiceRows(
  shown: readonly VoicePermission[],
  report: LiveAgentPermissionReport | null,
): readonly VoicePermission[] {
  if (!report) return shown;
  const next = VOICE_PERMISSIONS.filter(
    (name) => shown.includes(name) || report.permissions[name] !== "notRequired",
  );
  return next.length === shown.length ? shown : next;
}

function status(
  name: VoicePermission,
  state: LiveAgentPermissionState | undefined,
  phase: HearingPhase,
): VoiceRowStatus {
  if (state === undefined) return "unknown";
  if (state === "granted" || state === "notRequired") {
    if (name !== "microphone") return "allowed";
    // The helper opens the microphone only between these two signals.
    if (phase === "listening" || phase === "recognizing") return "listening";
    return phase === "noMicrophone" ? "noInput" : "allowed";
  }
  if (state === "restricted") return "blocked";
  return state === "missing" ? "ask" : "off";
}

/**
 * The rows to draw. With the local speech model the helper reports Speech Recognition
 * `notRequired`: it is not asked for, so it has no row.
 */
export function voiceRows(input: {
  readonly shown: readonly VoicePermission[];
  readonly report: LiveAgentPermissionReport | null;
  /** Permissions read as allowed at any time in this window. */
  readonly allowedBefore: readonly LiveAgentPermissionName[];
  readonly phase: HearingPhase;
}): readonly VoiceRow[] {
  const { shown, report, allowedBefore, phase } = input;
  return shown
    .filter((name) => report?.permissions[name] !== "notRequired")
    .map((name) => {
      const state = report?.permissions[name];
      const row = status(name, state, phase);
      return {
        name,
        status: row,
        revoked: (row === "ask" || row === "off") && allowedBefore.includes(name),
      };
    });
}
