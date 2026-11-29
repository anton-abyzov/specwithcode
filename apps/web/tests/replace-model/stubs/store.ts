// Fixture state for the Replace a model dialog: machines, grants, projects and
// this device's waiting queue. The dialog's own modules render as shipped.
import type { PendingModelReplacement } from "@specweave-studio/contracts";

export const fixture = {
  environments: [] as unknown[],
  writable: new Set<string>(),
  projects: [] as unknown[],
  pending: [] as PendingModelReplacement[],
  writes: [] as unknown[],
  listeners: new Set<() => void>(),
};
export function emit() {
  for (const listener of fixture.listeners) listener();
}
