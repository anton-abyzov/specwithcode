/*
 * Synthetic data only: the production Threads pane in the November 30 report's shape.
 * The project runs on two machines; this window is "M5" and its list is narrowed to M5.
 * M5 has one thread with held messages and one a usage limit stopped; "m4" has ten
 * threads that each ask a question. Project attention is built by the real aggregate.
 * `?theme=dark` the theme; `?filter=none` starts with no machine filter.
 */
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import {
  EnvironmentId,
  ProviderInstanceId,
  type ModelSelection,
} from "@specweave-studio/contracts";
import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";
import { aggregateProjectAttention } from "@specweave-studio/client-runtime/state/projectAttention";
import { ThreadsPane } from "../../src/components/studio/shell/ThreadsPane";
import { TooltipProvider } from "../../src/components/ui/tooltip";
import "./fixture.css";

const params = new URLSearchParams(location.search);
document.documentElement.classList.toggle("dark", params.get("theme") === "dark");

const here = EnvironmentId.make("env-m5");
const other = EnvironmentId.make("env-m4");
const opus = {
  instanceId: ProviderInstanceId.make("claudeAgent"),
  model: "claude-opus-5-5",
} as ModelSelection;
const fable = { ...opus, model: "claude-fable-5-2" } as ModelSelection;
const now = Date.now();
const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();

function thread(
  id: string,
  title: string,
  options: {
    environmentId?: string;
    minutes: number;
    model?: ModelSelection;
    runtime?: Record<string, unknown> | null;
    input?: boolean;
    held?: number;
  },
): EnvironmentThreadShell {
  const model = options.model ?? opus;
  return {
    id,
    environmentId: options.environmentId ?? here,
    projectId: "project",
    title,
    createdBy: "agent",
    runtime: options.runtime ?? null,
    latestRun: null,
    hasPendingApprovals: false,
    hasPendingUserInput: options.input ?? false,
    hasActionableProposedPlan: false,
    heldQueuedCount: options.held ?? 0,
    pendingBackgroundTasks: [],
    settledOverride: null,
    lineage: { relationshipToParent: null },
    pullRequests: [],
    archivedAt: null,
    deletedAt: null,
    updatedAt: ago(options.minutes),
    createdAt: ago(options.minutes + 60),
    modelSelection: model,
    modelIdentity: { current: model, preferred: null, kind: null },
  } as unknown as EnvironmentThreadShell;
}

const running = { status: "running", activeRunId: "run-live" };
const threads = [
  thread("held", "Remote desktop to another machine", { minutes: 53, held: 2 }),
  thread("limited", "Redesign the project README", {
    minutes: 5,
    model: fable,
    runtime: {
      status: "failed",
      lastErrorClass: "usage_limit",
      lastErrorAt: ago(5),
      usageLimitResetAt: new Date(now + 4 * 86_400_000).toISOString(),
    },
  }),
  thread("w1", "Finish the fast mode setting", { minutes: 1, runtime: running }),
  thread("w2", "Expiring usage reminders", { minutes: 2, runtime: running }),
  thread("w3", "Provider names in dropdowns", { minutes: 7, runtime: running }),
  thread("i1", "Vendor lock-in video series", { minutes: 3 }),
  thread("i2", "Top token spending review", { minutes: 33 }),
  thread("m4-idle-1", "Disk cleanup on the other machine", { environmentId: other, minutes: 90 }),
  thread("m4-idle-2", "Release notes draft", { environmentId: other, minutes: 120 }),
  ...Array.from({ length: 10 }, (_, index) =>
    thread(`q${index + 1}`, `Question on the other machine ${index + 1}`, {
      environmentId: other,
      minutes: 10 + index * 7,
      input: true,
    }),
  ),
];
const attention = aggregateProjectAttention({
  members: [here, other].map((environmentId) => ({
    environmentId,
    projectId: "project",
    coordinatorThreadId: "coordinator",
    freshness: "live" as const,
    includeUserRoots: true,
  })),
  roots: threads,
  threads,
});

// The window's remembered filter, as the person left it.
if (params.get("filter") !== "none")
  localStorage.setItem(
    "studio:project-threads-machine:v1",
    JSON.stringify({ [`${here}:project`]: here }),
  );
else localStorage.removeItem("studio:project-threads-machine:v1");

function Harness() {
  const findRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState("");
  const [findOpen, setFindOpen] = useState(false);
  useEffect(() => {
    document.body.dataset.fixtureReady = "true";
  }, []);
  return (
    <main className="project-thread-pane sws-threads" data-fixture-pane>
      <ThreadsPane
        environmentId={here}
        projectId="project"
        threadsLoaded
        threads={threads}
        attention={attention}
        canChange
        findRef={findRef}
        query={query}
        onQueryChange={setQuery}
        findOpen={findOpen}
        onFindOpenChange={setFindOpen}
        onOpen={() => {}}
        onToggleResolved={() => {}}
        machineLabels={
          new Map([
            [here, "M5"],
            [other, "m4"],
          ])
        }
        bar={{
          tab: "threads",
          onTabChange: () => {},
          counts: {
            threads: { value: attention.count, label: "need you", tone: "waiting" },
          },
          onNewThread: () => {},
          expanded: false,
          onToggleExpanded: () => {},
          onClose: () => {},
        }}
      />
    </main>
  );
}

const router = createRouter({
  history: createMemoryHistory(),
  routeTree: createRootRoute({
    component: () => (
      <TooltipProvider>
        <Harness />
      </TooltipProvider>
    ),
  }),
});
createRoot(document.getElementById("root")!).render(<RouterProvider router={router} />);
