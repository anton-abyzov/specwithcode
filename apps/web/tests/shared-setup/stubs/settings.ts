import { fixture } from "./store";
export function useClientSettings<T>(
  select: (settings: { machineSetupSnapshots: unknown[] }) => T,
): T {
  return select({ machineSetupSnapshots: fixture.snapshots });
}
export async function updateStoredClientSetting() {
  return fixture.snapshots;
}
