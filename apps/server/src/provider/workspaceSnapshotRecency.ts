import type { ProviderInstanceId, ServerProvider } from "@specweave-studio/contracts";
import * as Equal from "effect/Equal";

const MAX_WORKSPACE_SNAPSHOTS_PER_PROVIDER = 16;

export type WorkspaceSnapshotEntry = NonNullable<ServerProvider["workspaceSnapshots"]>[number];

function normalizeWorkflowForComparison(
  workflow: WorkspaceSnapshotEntry["skills"][number]["workflow"],
) {
  if (workflow === undefined) return undefined;
  return {
    ...workflow,
    checkedAt: "",
    configured: { ...workflow.configured, observedAt: null },
    discovered: { ...workflow.discovered, observedAt: null },
    registered: { ...workflow.registered, observedAt: null },
    checked: { ...workflow.checked, observedAt: null },
    checks: workflow.checks.map((check) => ({ ...check, observedAt: null })),
  };
}

function normalizeWorkspaceSnapshotForComparison(snapshot: WorkspaceSnapshotEntry) {
  return {
    cwd: snapshot.cwd,
    slashCommands: snapshot.slashCommands,
    slashCommandsPending: snapshot.slashCommandsPending === true,
    skillsIncomplete: snapshot.skillsIncomplete === true,
    projectSkillsUntrusted: snapshot.projectSkillsUntrusted === true,
    skillsDiscovery: snapshot.skillsDiscovery,
    skills: snapshot.skills.map((skill) =>
      skill.workflow === undefined
        ? skill
        : { ...skill, workflow: normalizeWorkflowForComparison(skill.workflow) },
    ),
  };
}

export function sameWorkspaceSnapshotContent(
  previous: WorkspaceSnapshotEntry,
  next: WorkspaceSnapshotEntry,
): boolean {
  return Equal.equals(
    normalizeWorkspaceSnapshotForComparison(previous),
    normalizeWorkspaceSnapshotForComparison(next),
  );
}

export function workspaceSnapshotScanKey(instanceId: ProviderInstanceId, cwd: string): string {
  return `${instanceId}\0${cwd}`;
}

export function recordWorkspaceScanTime(
  current: ReadonlyMap<string, number>,
  scanKey: string,
  scannedAtMs: number,
): Map<string, number> {
  const previous = current.get(scanKey);
  const next = new Map(current);
  next.set(scanKey, previous === undefined ? scannedAtMs : Math.max(previous, scannedAtMs));
  return next;
}

function workspaceSnapshotRecencyMs(
  instanceId: ProviderInstanceId,
  snapshot: WorkspaceSnapshotEntry,
  scannedAt?: ReadonlyMap<string, number>,
): number {
  const recorded = scannedAt?.get(workspaceSnapshotScanKey(instanceId, snapshot.cwd));
  const parsed = Date.parse(snapshot.checkedAt);
  const checkedAtMs = Number.isFinite(parsed) ? parsed : 0;
  return recorded !== undefined ? Math.max(recorded, checkedAtMs) : checkedAtMs;
}

export function trimWorkspaceSnapshots(
  instanceId: ProviderInstanceId,
  snapshots: ReadonlyArray<WorkspaceSnapshotEntry>,
  scannedAt?: ReadonlyMap<string, number>,
): ReadonlyArray<WorkspaceSnapshotEntry> {
  if (snapshots.length <= MAX_WORKSPACE_SNAPSHOTS_PER_PROVIDER) {
    return snapshots;
  }
  const dropCount = snapshots.length - MAX_WORKSPACE_SNAPSHOTS_PER_PROVIDER;
  const dropIndices = new Set(
    snapshots
      .map((snapshot, index) => ({
        index,
        recency: workspaceSnapshotRecencyMs(instanceId, snapshot, scannedAt),
      }))
      .toSorted((left, right) => left.recency - right.recency || left.index - right.index)
      .slice(0, dropCount)
      .map((entry) => entry.index),
  );
  return snapshots.filter((_, index) => !dropIndices.has(index));
}

export function selectRecentWorkspaceSnapshots(
  providers: ReadonlyArray<ServerProvider>,
  instanceIds: ReadonlyArray<ProviderInstanceId>,
  limitPerInstance: number,
  scannedAt?: ReadonlyMap<string, number>,
): ReadonlyArray<{ readonly instanceId: ProviderInstanceId; readonly cwd: string }> {
  if (limitPerInstance <= 0 || instanceIds.length === 0) return [];
  const wanted = new Set(instanceIds);
  return providers
    .filter((provider) => wanted.has(provider.instanceId))
    .flatMap((provider) =>
      (provider.workspaceSnapshots ?? [])
        .map((snapshot, index) => ({
          cwd: snapshot.cwd,
          index,
          recency: workspaceSnapshotRecencyMs(provider.instanceId, snapshot, scannedAt),
        }))
        .toSorted((left, right) => right.recency - left.recency || right.index - left.index)
        .slice(0, limitPerInstance)
        .map(({ cwd }) => ({ instanceId: provider.instanceId, cwd })),
    );
}
