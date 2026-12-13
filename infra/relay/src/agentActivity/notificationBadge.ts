import type { RelayAgentActivityState } from "@specweave-studio/contracts/relay";

import { isExpiredAgentActivityState } from "./agentActivityPayloads.ts";

/**
 * The phone's app badge is the number of threads waiting on the person: an
 * approval or an answer, not kept quiet by the project's notification level,
 * and not expired. Finished, failed and working threads never count.
 */
export function isWaitingOnPerson(state: RelayAgentActivityState | null, nowMs: number): boolean {
  if (state === null) return false;
  if (state.phase !== "waiting_for_approval" && state.phase !== "waiting_for_input") return false;
  if (state.quiet === true) return false;
  return !isExpiredAgentActivityState(state, nowMs);
}

/** Distinct (environment, thread) rows waiting on the person. */
export function waitingCount(
  states: ReadonlyArray<RelayAgentActivityState>,
  nowMs: number,
): number {
  const keys = new Set<string>();
  for (const state of states) {
    if (isWaitingOnPerson(state, nowMs)) keys.add(`${state.environmentId}\u0000${state.threadId}`);
  }
  return keys.size;
}

// APNs refuses an apns-collapse-id longer than 64 bytes, and thread ids can be
// far longer, so the id is a fixed-length hash: "t-" plus 16 hex digits.
const FNV_OFFSET = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;
const MASK_64 = 0xffffffffffffffffn;

/**
 * The collapse id of a thread's alerts, so a newer alert for the same thread
 * replaces the older one in Notification Center instead of piling up.
 */
export function notificationCollapseId(environmentId: string, threadId: string): string {
  let hash = FNV_OFFSET;
  // Preserve existing IDs for ordinary identifiers and escape path separators.
  const component = (value: string) => value.replaceAll("%", "%25").replaceAll("/", "%2F");
  const key = `${component(environmentId)}/${component(threadId)}`;
  for (const byte of new TextEncoder().encode(key)) {
    hash ^= BigInt(byte);
    hash = (hash * FNV_PRIME) & MASK_64;
  }
  return `t-${hash.toString(16).padStart(16, "0")}`;
}
