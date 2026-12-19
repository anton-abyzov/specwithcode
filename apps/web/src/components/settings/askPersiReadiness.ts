import type {
  LiveAgentPermissionReport,
  LiveAgentStatus,
} from "@specweave-studio/shared/liveAgent/protocol";
import { accessSummary, type AccessGroup } from "./AskPersiAccess";
import type { AppleSpeechRole } from "./speechAccess";

export type AccessCheck = "idle" | "checking" | "failed";

function missingItem(group: AccessGroup) {
  if (group.granted || group.optional || !group.pending) return [];
  const { name, state } = group.pending;
  return [
    {
      id: group.spec.id,
      title: group.spec.title,
      macName: group.macName,
      name,
      action: state === "relaunch" ? "relaunch" : state === "restricted" ? "none" : "settings",
    } as const,
  ];
}
export type MissingAccess = ReturnType<typeof missingItem>[number];

export type SetupReadiness =
  | { readonly kind: "checking" | "unknown" | "setup" | "consent" | "ready" }
  | { readonly kind: "access"; readonly items: readonly MissingAccess[] };

/** One confirmed desktop reading drives the rows, Continue and Start. The helper decides which
 * grants the selected mode needs. A cached reading is never evidence while a retry is outstanding. */
export function setupReadiness(input: {
  report: LiveAgentPermissionReport | null;
  check: AccessCheck;
  status: Pick<LiveAgentStatus, "ready" | "reason" | "recipients"> | undefined;
  consent: boolean;
  /** What Apple speech is to the chosen speech route; as a backup it never holds Hear back. */
  speechRole?: AppleSpeechRole;
}): SetupReadiness & { access: ReturnType<typeof accessSummary> } {
  const { report, check, status, consent } = input;
  const access = accessSummary(check === "idle" ? report : null, input.speechRole);
  if (check === "failed") return { access, kind: "unknown" };
  if (!access.read || !status) return { access, kind: "checking" };
  if (!access.ready) {
    const items = [...access.groups, ...(access.stop ? [access.stop] : [])].flatMap(missingItem);
    // An incomplete report gives us no basis to ask for a particular grant.
    return items.length ? { access, kind: "access", items } : { access, kind: "unknown" };
  }
  if ((!status.ready && status.reason !== "consent_required") || !status.recipients.length)
    return { access, kind: "setup" };
  return { access, kind: consent && status.ready ? "ready" : "consent" };
}

export const canStart = (readiness: SetupReadiness): boolean =>
  readiness.kind === "ready" || readiness.kind === "consent";

/** Practice probes use Guide mode. Never adopt their screen, control or stop-key readiness. */
export function mergeVoiceGrants(
  current: LiveAgentPermissionReport | null,
  practice: LiveAgentPermissionReport,
): LiveAgentPermissionReport | null {
  if (!current) return null;
  return {
    ...current,
    permissions: {
      ...current.permissions,
      microphone: practice.permissions.microphone,
      speech: practice.permissions.speech,
    },
  };
}
