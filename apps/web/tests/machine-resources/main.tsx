// The machine resource pill and its popover (increment 1904) on the mockup's numbers.
// Query: ?state=hot|app|quiet&theme=light|dark. verify.mjs clicks the pill to pin the
// popover open, checks its text and screenshots it. ?view=leaderboard draws the Overview
// leaderboard on the 8:47 AM snapshot with its first row expanded.
import { createRoot } from "react-dom/client";

import type { EnvironmentId } from "@specweave-studio/contracts";

import { MachineResourceLeaderboardView } from "../../src/components/machineResources/MachineResourceLeaderboard";
import { MachineResourcePillView } from "../../src/components/machineResources/MachineResourcePill";
import {
  hotAppSummary,
  hotThreadSummary,
  leaderboardSnapshot,
  quietSummary,
} from "../../src/components/machineResources/machineResources.fixtures";
import { OwnerActionsView } from "../../src/components/machineResources/OwnerActions";
import { pillState } from "../../src/components/machineResources/machineResources.logic";
import "./fixture.css";

const params = new URLSearchParams(location.search);
document.documentElement.classList.toggle("dark", params.get("theme") === "dark");
const summary =
  params.get("state") === "app"
    ? hotAppSummary
    : params.get("state") === "quiet"
      ? quietSummary
      : hotThreadSummary;
const state = pillState(summary)!;

const machines = [
  { environmentId: "work-mac" as EnvironmentId, label: "Work Mac" },
  { environmentId: "build-box" as EnvironmentId, label: "Build box" },
  { environmentId: "linux-box" as EnvironmentId, label: "Linux box" },
];

const root = createRoot(document.getElementById("root")!);
if (params.get("view") === "leaderboard") {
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
