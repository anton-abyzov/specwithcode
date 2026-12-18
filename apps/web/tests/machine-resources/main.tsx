// The machine resource pill and its popover (increment 1904) on the mockup's numbers.
// Query: ?state=hot|app|quiet&theme=light|dark. verify.mjs clicks the pill to pin the
// popover open, checks its text and screenshots it. ?view=leaderboard draws the Overview
// leaderboard on the 8:47 AM snapshot with its first row expanded. ?view=leaderboard-live draws
// a long leaderboard in a scrolling page; window.nextSample() delivers a sample that re-sorts it.
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

import type { EnvironmentId } from "@specweave-studio/contracts";

import { MachineResourceLeaderboardView } from "../../src/components/machineResources/MachineResourceLeaderboard";
import { MachineResourcePillView } from "../../src/components/machineResources/MachineResourcePill";
import {
  hotAppSummary,
  hotThreadSummary,
  lowDiskSummary,
  leaderboardSnapshot,
  quietSummary,
} from "../../src/components/machineResources/machineResources.fixtures";
import { OwnerActionsView } from "../../src/components/machineResources/OwnerActions";
import { LiveProcessesByWorkView } from "../../src/components/processes/LiveProcessesByWork";
import type {
  MachineResourceOwner,
  MachineResourceSnapshot,
  ProjectId,
  ThreadId,
} from "@specweave-studio/contracts";
import type { ThreadPlace } from "../../src/components/machineResources/machineResources.logic";
import { pillState } from "../../src/components/machineResources/machineResources.logic";
import "./fixture.css";

const params = new URLSearchParams(location.search);
document.documentElement.classList.toggle("dark", params.get("theme") === "dark");
const summary =
  params.get("state") === "app"
    ? hotAppSummary
    : params.get("state") === "quiet"
      ? quietSummary
      : params.get("state") === "lowdisk"
        ? lowDiskSummary
        : hotThreadSummary;
const state = pillState(summary)!;

const machines = [
  { environmentId: "work-mac" as EnvironmentId, label: "Work Mac" },
  { environmentId: "build-box" as EnvironmentId, label: "Build box" },
  { environmentId: "linux-box" as EnvironmentId, label: "Linux box" },
];

const root = createRoot(document.getElementById("root")!);
const GB = 1024 ** 3;
const extraThread = (
  id: string,
  label: string,
  projectId: string,
  cpuCores: number,
  memoryGb: number,
  extra: Partial<MachineResourceOwner> = {},
): MachineResourceOwner => ({
  id: `thread:${id}`,
  kind: "thread",
  label,
  threadId: id as ThreadId,
  projectId: projectId as ProjectId,
  cpuCores,
  memoryBytes: Math.round(memoryGb * GB),
  processCount: 3,
  flags: [],
  actions: ["open-thread"],
  ...extra,
});
// The 8:47 AM snapshot plus a chat, the personal assistant and a browser two threads share.
const byWorkOwners: ReadonlyArray<MachineResourceOwner> = [
  ...leaderboardSnapshot.owners,
  extraThread("chat-1", "Compare two pricing pages", "project-scratch", 0.42, 0.9),
  extraThread("aide-1", "Morning briefing", "project-personal", 0.08, 0.35),
  {
    id: "preview-shared:4410",
    kind: "thread",
    label: "Preview browser",
    shared: true,
    sharedThreadIds: ["chat-1" as ThreadId, "aide-1" as ThreadId],
    cpuCores: 0.6,
    memoryBytes: Math.round(1.1 * GB),
    processCount: 4,
    flags: [],
    actions: [],
  },
];
const threadTotal = byWorkOwners
  .filter((owner) => owner.kind === "thread")
  .reduce(
    (sum, owner) => ({
      cpuCores: sum.cpuCores + owner.cpuCores,
      memoryBytes: sum.memoryBytes + owner.memoryBytes,
    }),
    { cpuCores: 0, memoryBytes: 0 },
  );
const byWorkSnapshot: MachineResourceSnapshot = {
  ...leaderboardSnapshot,
  owners: byWorkOwners,
  totals: {
    ...leaderboardSnapshot.totals,
    byKind: { ...leaderboardSnapshot.totals.byKind, thread: threadTotal },
  },
};
const byWorkPlaces: Record<string, ThreadPlace> = {
  "project-app": { kind: "project", key: "app", label: "my-app" },
  "project-docs": { kind: "project", key: "docs", label: "docs-site" },
  "project-light": { kind: "project", key: "app", label: "my-app" },
  "project-scratch": { kind: "chats" },
  "project-personal": { kind: "assistant" },
};
// Sixty threads whose CPU order shifts with every sample, as a busy machine's does.
const liveSnapshot = (sample: number): MachineResourceSnapshot => ({
  ...leaderboardSnapshot,
  owners: Array.from({ length: 60 }, (_unused, index) =>
    extraThread(
      `live-${index}`,
      `Live thread ${index + 1}`,
      "project-light",
      // A block of fifteen moves to the top each sample; the other rows keep their DOM place
      // and shift, which is what scroll anchoring follows.
      (60 - ((((index - sample * 15) % 60) + 60) % 60)) / 10,
      1,
    ),
  ),
});
function LiveLeaderboard() {
  const [sample, setSample] = useState(0);
  useEffect(() => {
    Object.assign(window, { nextSample: () => setSample((n) => n + 1) });
  }, []);
  return (
    <main className="fixture-page fixture-scroll">
      <section id="machine-resources" className="mr-lb" aria-labelledby="mr-lb-title">
        <MachineResourceLeaderboardView
          machines={machines}
          selectedId={machines[0]!.environmentId}
          onSelectMachine={() => {}}
          notice={null}
          snapshot={liveSnapshot(sample)}
          canAct={false}
          renderActions={() => null}
        />
      </section>
    </main>
  );
}
if (params.get("view") === "by-work") {
  root.render(
    <main className="fixture-page">
      <LiveProcessesByWorkView
        snapshot={byWorkSnapshot}
        notice={null}
        placeOf={(projectId) => byWorkPlaces[projectId]}
        canAct
        renderActions={(owner, processes) => (
          <OwnerActionsView
            owner={owner}
            processes={processes}
            canAct
            onOpenThread={() => {}}
            confirm={async () => false}
            run={async () => ({ ok: false, message: "Fixture" })}
          />
        )}
      />
    </main>,
  );
} else if (params.get("view") === "leaderboard-live") {
  root.render(<LiveLeaderboard />);
} else if (params.get("view") === "leaderboard") {
  root.render(
    <main className="fixture-page">
      <section id="machine-resources" className="mr-lb" aria-labelledby="mr-lb-title">
        <MachineResourceLeaderboardView
          machines={machines}
          selectedId={machines[0]!.environmentId}
          onSelectMachine={() => {}}
          notice={null}
          snapshot={leaderboardSnapshot}
          canAct
          initialExpanded={[leaderboardSnapshot.owners[0]!.id]}
          renderActions={(owner, processes) => (
            <OwnerActionsView
              owner={owner}
              processes={processes}
              canAct
              onOpenThread={() => {}}
              confirm={async () => false}
              run={async () => ({ ok: false, message: "Fixture" })}
            />
          )}
        />
      </section>
    </main>,
  );
} else {
  root.render(
    <header className="sws-topbar fixture-bar">
      <span className="fixture-title">my-app</span>
      <div className="project-header-actions sws-top-actions">
        <MachineResourcePillView
          state={state}
          summary={summary}
          machineName="Work Mac"
          onOpenThread={() => {}}
          onOpenLeaderboard={() => {}}
          processSource={(_active, render) => render(leaderboardSnapshot)}
          initialOpen={(params.get("open") ?? "").split(",").filter(Boolean)}
        />
        <button type="button" className="project-control sws-top-button sws-artifacts-button">
          <span>Artifacts</span>
          <span className="sws-count">256</span>
        </button>
        <button type="button" className="project-control sws-top-button sws-overview-toggle">
          <span>Overview</span>
        </button>
      </div>
    </header>,
  );
}
