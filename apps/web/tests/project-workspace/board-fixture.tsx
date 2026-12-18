/**
 * Standalone browser fixture for BoardPane scroll, lifecycle, count consistency,
 * Scheduled drawer, Ready to post, wait-state chips, and stale Active badges.
 * Served by board-scroll-lifecycle-check.mjs with the real compiled app CSS.
 */
import {
  EnvironmentId,
  ProjectId,
  type ProjectBoardCard,
  type ProjectBoardIncrementResult,
  type ProjectBoardResult,
} from "@specweave-studio/contracts";
import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

import { BoardPane } from "../../src/components/studio/shell/BoardPane";
import type { ProjectPaneBarProps } from "../../src/components/studio/shell/ProjectPaneBar";

const envId = EnvironmentId.make("host");

function makeCard(
  incrementId: string,
  title: string,
  column: ProjectBoardCard["column"],
  extra: Partial<ProjectBoardCard> = {},
): ProjectBoardCard {
  return {
    incrementId,
    title,
    status: column === "done" ? "completed" : column === "planned" ? "planned" : "active",
    column,
    tasks: { total: 4, done: column === "done" ? 4 : column === "review" ? 4 : 1 },
    blocked: false,
    updatedAt: "2026-12-18T14:20:00.000Z",
    pullRequests: [],
    specPath: `/work/persi/.specweave/increments/${incrementId}/spec.md`,
    ...extra,
  };
}

const ATLAS_CARDS: ProjectBoardCard[] = [
  // Planned column: 18 cards spanning every wait-state classification so Planned
  // genuinely overflows vertically on desktop and verifies independent scroll + wait chips.
  makeCard("1941-proposal-oauth", "OAuth device-flow proposal", "planned", {
    waitState: "proposal",
    waitReason: "Proposal waiting for owner approval",
    tasks: { total: 4, done: 0 },
  }),
  makeCard("1942-plan-only-arch", "Multi-region failover architecture RFC", "planned", {
    waitState: "plan-only",
    waitReason: "Plan-only increment (explicitly not auto-started)",
    tasks: { total: 3, done: 0 },
  }),
  makeCard("1943-stopped-import", "Legacy CSV importer migration", "planned", {
    waitState: "stopped",
    waitReason: "Stopped by owner — will not auto-start",
    tasks: { total: 5, done: 0 },
  }),
  makeCard("1944-approval-billing", "Usage tier enforcement gate", "planned", {
    waitState: "approval",
    waitReason: "Waiting for explicit approval before starting",
    tasks: { total: 4, done: 0 },
  }),
  makeCard("1945-blocked-schema", "Workspace settings v3 schema", "planned", {
    waitState: "blocked",
    waitReason: "Blocked by unresolved dependency 1940-auth",
    tasks: { total: 3, done: 0 },
  }),
  makeCard("1946-incomplete-spec", "Inline audio waveform scrubbing", "planned", {
    waitState: "incomplete-spec",
    waitReason: "Spec or tasks are not ready to start",
    tasks: { total: 0, done: 0 },
  }),
  makeCard("1947-queued-capacity", "Worktree diff syntax highlighter", "planned", {
    waitState: "queued",
    waitReason: "Queued: worker capacity full (3/3 active)",
    tasks: { total: 4, done: 0 },
  }),
  makeCard("1948-ready-autostart", "Keyboard shortcut cheat sheet", "planned", {
    waitState: "ready",
    waitReason: "Ready — eligible for automatic pickup",
    tasks: { total: 3, done: 0 },
  }),
  makeCard("1949-unconfirmed-legacy", "Older CLI progress bar polish", "planned", {
    waitState: "unconfirmed",
    waitReason: "Legacy planned item — confirm before auto-start",
    tasks: { total: 2, done: 0 },
  }),
  makeCard("1950-campaign-deck", "Q1 launch comparison landing page", "planned", {
    kind: "marketing",
    waitState: "proposal",
    waitReason: "Proposal waiting for marketing review",
    tasks: { total: 3, done: 0 },
  }),
  makeCard("1951-telemetry-export", "OpenTelemetry trace batching", "planned", {
    waitState: "ready",
    waitReason: "Ready — eligible for automatic pickup",
    tasks: { total: 5, done: 0 },
  }),
  makeCard("1952-search-ranking", "Fuzzy command palette tie-breaking", "planned", {
    waitState: "queued",
    waitReason: "Queued behind higher-priority work",
    tasks: { total: 3, done: 0 },
  }),
  makeCard("1953-docs-changelog", "Release notes generator polish", "planned", {
    kind: "marketing",
    waitState: "ready",
    waitReason: "Ready — eligible for automatic pickup",
    tasks: { total: 2, done: 0 },
  }),
  makeCard("1954-sidebar-density", "Compact sidebar badge alignment", "planned", {
    waitState: "unconfirmed",
    waitReason: "Legacy planned item — confirm before auto-start",
    tasks: { total: 2, done: 0 },
  }),
  makeCard("1955-git-hook-speed", "Fast pre-commit hook validation", "planned", {
    waitState: "ready",
    waitReason: "Ready — eligible for automatic pickup",
    tasks: { total: 4, done: 0 },
  }),
  makeCard("1956-dark-contrast", "High-contrast dark border tokens", "planned", {
    waitState: "ready",
    waitReason: "Ready — eligible for automatic pickup",
    tasks: { total: 3, done: 0 },
  }),
  makeCard("1957-mobile-drawer", "Touch gesture sheet physics", "planned", {
    waitState: "plan-only",
    waitReason: "Plan-only increment (explicitly not auto-started)",
    tasks: { total: 4, done: 0 },
  }),
  makeCard("1958-release-video", "Product walkthrough teaser script", "planned", {
    kind: "marketing",
    waitState: "approval",
    waitReason: "Waiting for owner approval before filming",
    tasks: { total: 3, done: 0 },
  }),

  // Scheduled shelf/drawer (NEVER inside Planned)
  makeCard("1960-scheduled-release", "Holiday v2.4 rollout window", "planned", {
    shelf: "scheduled",
    waitState: "scheduled",
    scheduledFor: "2026-12-25T10:00:00.000Z",
    waitReason: "Scheduled for Dec 25, 10:00 AM",
    tasks: { total: 4, done: 0 },
  }),

  // Active column: 2 live cards + 1 stale Active card ("No active runner")
  makeCard("1961-board-scroll", "Independent Board column scrolling", "active", {
    tasks: { total: 6, done: 4, active: 1 },
    hasTaskEvents: true,
    staleActive: false,
  }),
  makeCard("1962-docs-refresh", "Getting started guide refresh", "active", {
    kind: "marketing",
    tasks: { total: 4, done: 2, active: 1 },
    hasTaskEvents: true,
    staleActive: false,
  }),
  makeCard("1963-stale-runner", "Orphaned sync adapter cleanup", "active", {
    tasks: { total: 5, done: 0, active: 0 },
    hasTaskEvents: false,
    staleActive: true,
  }),

  // Ready to post column: completed social draft awaiting owner approval (never auto-posted)
  makeCard("1964-launch-thread", "Persi Board launch post for X", "review", {
    kind: "marketing",
    workKind: "social-post",
    readyToPost: true,
    publishState: "ready-to-post",
    tasks: { total: 3, done: 3 },
  }),

  // Ready to close column: engineering increments ready for specweave complete
  makeCard("1965-ci-cache", "CI artifact cache key deduplication", "review", {
    tasks: { total: 4, done: 4 },
  }),
  makeCard("1966-worktree-guard", "Worktree checkout safety guard", "review", {
    tasks: { total: 3, done: 3 },
  }),

  // Needs fix drawer
  makeCard("1967-flaky-webhook", "Staging webhook signature verifier", "active", {
    blocked: true,
    waitState: "blocked",
    waitReason: "Webhook HMAC test failing on staging replay",
    tasks: { total: 4, done: 2, active: 0 },
  }),

  // Parked drawer
  makeCard("1968-paused-schema", "Deprecated v1 index removal", "planned", {
    status: "paused",
    shelf: "parked",
    waitState: "stopped",
    waitReason: "Paused until Q1 retention window closes",
    tasks: { total: 3, done: 1 },
  }),

  // Done column
  makeCard("1935-keyboard-nav", "Board keyboard navigation", "done", {
    status: "completed",
    tasks: { total: 4, done: 4 },
  }),
  makeCard("1936-pr-badges", "Pull request check pills", "done", {
    status: "completed",
    tasks: { total: 3, done: 3 },
  }),
  makeCard("1937-dark-tokens", "Dark theme surface elevation", "done", {
    status: "completed",
    tasks: { total: 2, done: 2 },
  }),
];

const BEACON_CARDS: ProjectBoardCard[] = [
  makeCard("0101-beacon-api", "Beacon webhook router", "planned", {
    waitState: "ready",
    waitReason: "Ready — eligible for automatic pickup",
  }),
  makeCard("0102-beacon-ui", "Beacon status timeline", "active", {
    tasks: { total: 3, done: 1, active: 1 },
  }),
];

const ATLAS_ROUTINES = [
  {
    id: "routine-daily-digest",
    title: "Daily release readiness digest",
    projectId: "atlas",
    environmentId: "host",
    enabled: true,
    paused: false,
    prepareOnly: false,
    scheduleLabel: "Every day at 9:00 AM",
    nextRunAt: "2026-12-19T09:00:00.000Z",
    lastRunStatus: "succeeded",
    lastRunAt: "2026-12-18T09:00:00.000Z",
    draftReady: false,
    threadId: null,
  },
  {
    id: "routine-weekly-changelog",
    title: "Weekly changelog post draft",
    projectId: "atlas",
    environmentId: "host",
    enabled: true,
    paused: false,
    brief: { prepareOnly: true },
    scheduleLabel: "Fridays at 4:00 PM",
    nextRunAt: "2026-12-25T16:00:00.000Z",
    lastRunStatus: "succeeded",
    lastRunAt: "2026-12-18T14:00:00.000Z",
    updatedAt: "2026-12-18T14:05:00.000Z",
    threadId: "thread-routine-draft",
  },
];

function buildBoardResult(cards: ProjectBoardCard[], query: string): ProjectBoardResult {
  const q = query.trim().toLowerCase();
  const filtered = q
    ? cards.filter(
        (c) =>
          c.incrementId.toLowerCase().includes(q) ||
          c.title.toLowerCase().includes(q) ||
          (c.waitReason ?? "").toLowerCase().includes(q),
      )
    : cards;
  const counts = {
    planned: filtered.filter((c) => c.column === "planned").length,
    active: filtered.filter((c) => c.column === "active").length,
    review: filtered.filter((c) => c.column === "review").length,
    done: filtered.filter((c) => c.column === "done").length,
    scheduled: filtered.filter((c) => c.shelf === "scheduled").length,
    readyToPost: filtered.filter((c) => c.readyToPost === true).length,
  };
  return {
    available: true,
    cards: filtered,
    counts,
    doneShown: counts.done,
    doneTotal: counts.done,
    readAt: new Date().toISOString(),
  };
}

function buildDetail(cards: ProjectBoardCard[], incrementId: string): ProjectBoardIncrementResult {
  const found = cards.find((c) => c.incrementId === incrementId) ?? cards[0]!;
  return {
    incrementId: found.incrementId,
    title: found.title,
    status: found.status,
    column: found.column,
    tasks: found.tasks,
    blocked: found.blocked,
    updatedAt: found.updatedAt,
    pullRequests: found.pullRequests,
    specPath: found.specPath,
    problem: `Detail view for ${found.title}. Verifies split view and scroll position restoration.`,
    taskItems: [
      { id: "T-01", title: "Define contracts and model", state: "done" },
      { id: "T-02", title: "Wire UI and verification", state: "open" },
    ],
    acceptanceCriteria: [{ id: "AC-01", text: "Behaves cleanly across layouts", checked: true }],
    files: [{ name: "spec.md", path: found.specPath }],
    blockers: [],
    readAt: new Date().toISOString(),
  };
}

// Reactive fixture state shared with the Vite module stubs and window.__boardFixture.
type Listener = () => void;
const listeners = new Set<Listener>();
const state = {
  project: "atlas" as "atlas" | "beacon",
  revision: 1,
  mounted: true,
  openIncrement: null as string | null,
};

function notify() {
  for (const fn of listeners) fn();
}

const boardCache = new Map<string, ProjectBoardResult>();
const detailCache = new Map<string, ProjectBoardIncrementResult>();

export const boardFixtureStore = {
  getBoard(query = "") {
    const key = `${state.project}:${state.revision}:${query}`;
    let cached = boardCache.get(key);
    if (!cached) {
      const cards = state.project === "atlas" ? ATLAS_CARDS : BEACON_CARDS;
      cached = buildBoardResult(cards, query);
      boardCache.set(key, cached);
    }
    return cached;
  },
  getDetail(incrementId: string) {
    const key = `${state.project}:${state.revision}:${incrementId}`;
    let cached = detailCache.get(key);
    if (!cached) {
      const cards = state.project === "atlas" ? ATLAS_CARDS : BEACON_CARDS;
      cached = buildDetail(cards, incrementId);
      detailCache.set(key, cached);
    }
    return cached;
  },
  getRoutines() {
    return state.project === "atlas" ? ATLAS_ROUTINES : [];
  },
  getRevision() {
    return state.revision;
  },
  subscribe(listener: Listener) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

declare global {
  interface Window {
    __boardFixture?: {
      refresh: () => void;
      toggleMount: (mounted: boolean) => void;
      setProject: (project: "atlas" | "beacon") => void;
      setOpenIncrement: (id: string | null) => void;
      getRevision: () => number;
    };
  }
}

window.__boardFixture = {
  refresh() {
    state.revision += 1;
    notify();
  },
  toggleMount(mounted: boolean) {
    state.mounted = mounted;
    notify();
  },
  setProject(project: "atlas" | "beacon") {
    state.project = project;
    state.openIncrement = null;
    state.revision += 1;
    notify();
  },
  setOpenIncrement(id: string | null) {
    state.openIncrement = id;
    notify();
  },
  getRevision() {
    return state.revision;
  },
};

const barProps = {
  tabs: [
    { id: "threads", label: "Threads" },
    { id: "board", label: "Board" },
    { id: "scheduled", label: "Routines" },
  ],
  active: "board",
  onSelect: () => {},
} as unknown as ProjectPaneBarProps;

function BoardFixtureApp() {
  const [, setTick] = useState(0);
  useEffect(() => boardFixtureStore.subscribe(() => setTick((t) => t + 1)), []);

  return (
    <div
      className="sws-threads bg-background text-foreground"
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100vh",
        width: "100vw",
        minHeight: 0,
        overflow: "hidden",
      }}
    >
      {state.mounted ? (
        <BoardPane
          environmentId={envId}
          projectId={ProjectId.make(state.project)}
          workspaceRoot={`/work/${state.project}`}
          bar={barProps}
          specweave
          setup={null}
          threads={
            state.project === "atlas"
              ? ([
                  {
                    id: "thread-routine-draft",
                    environmentId: envId,
                    projectId: ProjectId.make("atlas"),
                    title: "Weekly changelog post draft",
                    deletedAt: null,
                    archivedAt: null,
                    updatedAt: "2026-12-18T14:05:00.000Z",
                    createdAt: "2026-12-18T14:00:00.000Z",
                    runtime: { status: "idle" },
                    session: { status: "ready", updatedAt: "2026-12-18T14:05:00.000Z" },
                    latestTurn: null,
                    hasPendingApprovals: false,
                    hasPendingUserInput: false,
                    pendingApprovals: [],
                    pendingUserInputs: [],
                    settledOverride: null,
                  },
                ] as never)
              : []
          }
          onOpenThread={() => {}}
          onAsk={() => {}}
          openIncrement={state.openIncrement}
          onOpenIncrement={(id) => {
            state.openIncrement = id;
            notify();
          }}
        />
      ) : (
        <div data-testid="other-tab" className="p-6 text-sm text-muted-foreground">
          Other tab active
        </div>
      )}
    </div>
  );
}

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(<BoardFixtureApp />);
}
