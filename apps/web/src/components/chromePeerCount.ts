import { useSyncExternalStore } from "react";
import type { EnvironmentId } from "@specweave-studio/contracts";

const counts = new Map<EnvironmentId, number>();
const listeners = new Set<() => void>();

export function setPendingChromePeerCount(environmentId: EnvironmentId, count: number) {
  if ((counts.get(environmentId) ?? 0) === count) return;
  if (count === 0) counts.delete(environmentId);
  else counts.set(environmentId, count);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function snapshot() {
  let total = 0;
  for (const count of counts.values()) total += count;
  return total;
}

export function usePendingChromePeerCount(): number {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
