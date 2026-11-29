import type { ClientSettingsPatch } from "@specweave-studio/contracts";
import { useSyncExternalStore } from "react";

import { emit, fixture } from "./store";

const snapshot = () => fixture.pending;
export function getClientSettingsSnapshot() {
  return { pendingModelReplacements: fixture.pending };
}
export function useClientSettings<T>(
  select: (settings: { pendingModelReplacements: typeof fixture.pending }) => T,
): T {
  const pending = useSyncExternalStore((listener) => {
    fixture.listeners.add(listener);
    return () => fixture.listeners.delete(listener);
  }, snapshot);
  return select({ pendingModelReplacements: pending });
}
export async function persistClientSettingsPatch(patch: ClientSettingsPatch) {
  if (patch.pendingModelReplacements) fixture.pending = [...patch.pendingModelReplacements];
  emit();
}
export async function updateStoredClientSetting(
  _key: "pendingModelReplacements",
  change: (queue: typeof fixture.pending) => typeof fixture.pending,
) {
  fixture.pending = [...change(fixture.pending)];
  emit();
  return fixture.pending;
}
export async function withDeviceLock<A>(_name: string, work: (held: boolean) => Promise<A>) {
  return work(true);
}
