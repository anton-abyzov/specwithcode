import {
  ProviderDriverKind,
  type ProviderInstanceId,
  type ServerProvider,
} from "@specweave-studio/contracts";
import { assert, describe, it } from "@effect/vitest";

import {
  recordWorkspaceScanTime,
  selectRecentWorkspaceSnapshots,
  trimWorkspaceSnapshots,
  workspaceSnapshotScanKey,
  type WorkspaceSnapshotEntry,
} from "./workspaceSnapshotRecency.ts";

function makeSnapshot(cwd: string, checkedAt: string): WorkspaceSnapshotEntry {
  return {
    cwd,
    checkedAt,
    slashCommands: [],
    skills: [],
  };
}

function makeProvider(
  instanceId: ProviderInstanceId,
  workspaceSnapshots: ReadonlyArray<WorkspaceSnapshotEntry>,
): ServerProvider {
  return {
    driver: ProviderDriverKind.make("antigravity"),
    instanceId,
    enabled: true,
    installed: true,
    version: "1.0.0",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-12-11T12:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
    workspaceSnapshots,
  };
}

describe("workspaceSnapshotRecency", () => {
  it("ranks a snapshot with a newer checkedAt above an older recorded scan time", () => {
    const instanceId = "antigravity" as ProviderInstanceId;
    const activeBySession = makeSnapshot("/ws/active-session", "2026-12-11T12:00:00.000Z");
    const scannedRecently = makeSnapshot("/ws/scanned", "2026-12-11T10:00:00.000Z");
    const scannedAt = new Map<string, number>([
      [
        workspaceSnapshotScanKey(instanceId, activeBySession.cwd),
        Date.parse("2026-12-11T09:00:00.000Z"),
      ],
      [
        workspaceSnapshotScanKey(instanceId, scannedRecently.cwd),
        Date.parse("2026-12-11T11:00:00.000Z"),
      ],
    ]);

    const selected = selectRecentWorkspaceSnapshots(
      [makeProvider(instanceId, [activeBySession, scannedRecently])],
      [instanceId],
      1,
      scannedAt,
    );

    assert.deepStrictEqual(selected, [{ instanceId, cwd: activeBySession.cwd }]);
  });

  it("evicts using max(recorded scan time, checkedAt) so session-refreshed snapshots survive", () => {
    const instanceId = "antigravity" as ProviderInstanceId;
    const snapshots: Array<WorkspaceSnapshotEntry> = [];
    const scannedAt = new Map<string, number>();

    for (let i = 0; i < 17; i++) {
      const cwd = `/ws/${String(i).padStart(2, "0")}`;
      const baseTime = `2026-12-11T09:00:${String(i).padStart(2, "0")}.000Z`;
      snapshots.push(makeSnapshot(cwd, i === 0 ? "2026-12-11T12:00:00.000Z" : baseTime));
      scannedAt.set(workspaceSnapshotScanKey(instanceId, cwd), Date.parse(baseTime));
    }

    const trimmed = trimWorkspaceSnapshots(instanceId, snapshots, scannedAt);
    assert.strictEqual(trimmed.length, 16);
    assert.strictEqual(
      trimmed.some((entry) => entry.cwd === "/ws/00"),
      true,
    );
    assert.strictEqual(
      trimmed.some((entry) => entry.cwd === "/ws/01"),
      false,
    );
  });

  it("does not move recorded scan time backwards on overlapping slower scans", () => {
    const key = workspaceSnapshotScanKey("codex" as ProviderInstanceId, "/ws/repo");
    const initial = recordWorkspaceScanTime(new Map(), key, 2_000);
    const afterOlder = recordWorkspaceScanTime(initial, key, 1_500);
    const afterNewer = recordWorkspaceScanTime(afterOlder, key, 2_500);

    assert.strictEqual(afterOlder.get(key), 2_000);
    assert.strictEqual(afterNewer.get(key), 2_500);
  });

  it("handles invalid checkedAt, ties, and non-positive limits", () => {
    const instanceId = "codex" as ProviderInstanceId;
    const provider = makeProvider(instanceId, [
      makeSnapshot("/ws/invalid", "not-a-date"),
      makeSnapshot("/ws/tie-a", "2026-12-11T10:00:00.000Z"),
      makeSnapshot("/ws/tie-b", "2026-12-11T10:00:00.000Z"),
    ]);

    assert.deepStrictEqual(selectRecentWorkspaceSnapshots([provider], [instanceId], 0), []);
    assert.deepStrictEqual(
      selectRecentWorkspaceSnapshots([provider], [instanceId], 3).map((entry) => entry.cwd),
      ["/ws/tie-b", "/ws/tie-a", "/ws/invalid"],
    );
  });
});
