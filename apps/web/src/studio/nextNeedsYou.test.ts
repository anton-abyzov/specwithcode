import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";
import * as DateTime from "effect/DateTime";

import { derivePhysicalProjectKey } from "../logicalProject";
import { describe, expect, it } from "vite-plus/test";

import {
  currentNeedsYouKey,
  displayedProjectCoordinator,
  markRaised,
  needsYouThreads,
  needsYouWaitingSince,
  nextNeedsYouKey,
  orderNeedsYou,
} from "./nextNeedsYou";

const waiting = [
  { key: "env:c", since: 3_000 },
  { key: "env:a", since: 1_000 },
  { key: "env:b", since: 2_000 },
];

describe("nextNeedsYouKey", () => {
  it("opens the longest waiting thread from a thread that does not wait", () => {
    expect(nextNeedsYouKey(waiting, null)).toBe("env:a");
    expect(nextNeedsYouKey(waiting, "env:other")).toBe("env:a");
  });

  it("skips the current thread and moves on in waiting order", () => {
    expect(nextNeedsYouKey(waiting, "env:a")).toBe("env:b");
    expect(nextNeedsYouKey(waiting, "env:b")).toBe("env:c");
  });

  it("wraps from the newest wait back to the oldest", () => {
    expect(nextNeedsYouKey(waiting, "env:c")).toBe("env:a");
  });

  it("keeps sidebar order for equal waits", () => {
    const tied = [
      { key: "env:y", since: 5 },
      { key: "env:x", since: 5 },
    ];
    expect(nextNeedsYouKey(tied, null)).toBe("env:y");
    expect(nextNeedsYouKey(tied, "env:y")).toBe("env:x");
  });

  it("puts items without an ask time after timed ones, in sidebar order", () => {
    const mixed = [
      { key: "env:plan", since: null },
      { key: "env:late", since: 9_000 },
      { key: "env:blocker", since: null },
      { key: "env:early", since: 1_000 },
    ];
    expect(orderNeedsYou(mixed).map((entry) => entry.key)).toEqual([
      "env:early",
      "env:late",
      "env:plan",
      "env:blocker",
    ]);
    expect(nextNeedsYouKey(mixed, "env:late")).toBe("env:plan");
    expect(nextNeedsYouKey(mixed, "env:blocker")).toBe("env:early");
  });

  it("skips items another machine's app raises", () => {
    const shared = [
      { key: "env:theirs", since: 1, raised: false },
      { key: "env:mine", since: 2, raised: true },
      { key: "env:unknown", since: 3 },
    ];
    expect(nextNeedsYouKey(shared, null)).toBe("env:mine");
    expect(nextNeedsYouKey(shared, "env:unknown")).toBe("env:mine");
    expect(nextNeedsYouKey([{ key: "env:theirs", since: 1, raised: false }], null)).toBeNull();
  });

  it("returns null when nothing waits or only the current thread does", () => {
    expect(nextNeedsYouKey([], null)).toBeNull();
    expect(nextNeedsYouKey([], "env:a")).toBeNull();
    expect(nextNeedsYouKey([{ key: "env:a", since: 1 }], "env:a")).toBeNull();
  });
});

// Fixtures shaped like the project attention tests: just enough shell for the pipeline.
const shell = (id: string, props: Record<string, unknown> = {}) =>
  ({
    id,
    environmentId: "host-a",
    projectId: "p",
    title: id,
    createdAt: "2026-12-06T00:00:00Z",
    updatedAt: "2026-12-06T00:00:00Z",
    latestUserMessageAt: null,
    archivedAt: null,
    deletedAt: null,
    runtime: null,
    latestRun: null,
    settledOverride: null,
    lineage: { parentThreadId: null, relationshipToParent: null },
    ...props,
  }) as unknown as EnvironmentThreadShell;
const at = (time: string) => `2026-12-06T${time}Z`;
const asking = (id: string, askedAt: string, props: Record<string, unknown> = {}) =>
  shell(id, {
    hasPendingUserInput: true,
    source: {
      creationSource: "mcp",
      pendingRuntimeRequest: {
        id: `ask-user:${id}:q1`,
        kind: "user_input",
        createdAt: DateTime.makeUnsafe(at(askedAt)),
      },
    },
    ...props,
  });
const subagentOf = (parent: string) => ({
  lineage: { parentThreadId: parent, relationshipToParent: "subagent" },
});
const ran = (startedAt: string, completedAt: string | null) => ({
  latestRun: {
    runId: `run-${startedAt}`,
    status: completedAt === null ? "running" : "completed",
    requestedAt: at(startedAt),
    startedAt: at(startedAt),
    completedAt: completedAt === null ? null : at(completedAt),
  },
  runtime: completedAt === null ? { status: "running" } : null,
});
const build = (
  threads: EnvironmentThreadShell[],
  options: { hidden?: string[]; unreachable?: string[]; coordinator?: string } = {},
) =>
  needsYouThreads({
    threads,
    hiddenMemberKeys: new Set(options.hidden ?? []),
    unreachable: new Set(options.unreachable ?? []),
    coordinators: new Map([["host-a:p", options.coordinator ?? "project-coordinator:p"]]),
  });
const keys = (...args: Parameters<typeof build>) => build(...args).map((entry) => entry.key);
/** Listed key -> the thread the shortcut opens for it. */
const opens = (...args: Parameters<typeof build>) =>
  build(...args).map((entry) => `${entry.key} -> ${entry.thread.id}`);

describe("needsYouThreads (review findings on #1356)", () => {
  it("leaves out an unreachable machine's stale question", () => {
    const local = asking("local", "10:00:00");
    const stale = asking("stale", "09:00:00", { environmentId: "host-b" });
    expect(keys([local, stale]).toSorted()).toEqual(["host-a:local", "host-b:stale"]);
    expect(keys([local, stale], { unreachable: ["host-b"] })).toEqual(["host-a:local"]);
    expect(needsYouWaitingSince(stale, { hostOffline: true })).toEqual({
      waiting: false,
      since: null,
    });
  });

  it("leaves out archived and automated projects", () => {
    const active = asking("active", "10:00:00");
    const archived = asking("archived", "08:00:00", { projectId: "old" });
    const automated = asking("check", "07:00:00", { projectId: "auto" });
    expect(keys([active, archived, automated], { hidden: ["host-a:old", "host-a:auto"] })).toEqual([
      "host-a:active",
    ]);
  });

  it("leaves a subagent's question with a lead that is still working", () => {
    const lead = shell("lead", {
      ...ran("09:00:00", null),
      ...subagentOf("project-coordinator:p"),
    });
    const asker = asking("asker", "09:05:00", {
      ...subagentOf("lead"),
      ...ran("09:01:00", "09:05:00"),
    });
    const coordinator = shell("project-coordinator:p");
    expect(keys([coordinator, lead, asker])).toEqual([]);
    // Once the lead has finished with no later turn, the question is the person's.
    const idleLead = shell("lead", {
      ...ran("08:00:00", "08:30:00"),
      ...subagentOf("project-coordinator:p"),
    });
    expect(opens([coordinator, idleLead, asker])).toEqual(["host-a:lead -> asker"]);
  });

  it("still opens a question a coordinator's own worker asks the person", () => {
    const coordinator = shell("project-coordinator:p", ran("09:00:00", null));
    const worker = asking("worker", "09:05:00", {
      ...subagentOf("project-coordinator:p"),
      ...ran("09:01:00", "09:05:00"),
    });
    expect(keys([coordinator, worker])).toEqual(["host-a:worker"]);
  });

  it("reads a coordinator's worker as a root, loaded coordinator or not", () => {
    const worker = asking("worker", "09:05:00", {
      ...subagentOf("project-coordinator:p"),
      ...ran("09:01:00", "09:05:00"),
    });
    expect(keys([worker])).toEqual(["host-a:worker"]);
    // Its own subagent asks through it when the worker has not run since.
    const lane = shell("lane", { ...ran("09:00:00", "09:10:00"), ...subagentOf("worker") });
    const review = asking("review", "09:20:00", {
      ...subagentOf("lane"),
      ...ran("09:15:00", "09:20:00"),
    });
    const idleWorker = shell("worker", {
      ...ran("08:00:00", "08:30:00"),
      ...subagentOf("project-coordinator:p"),
    });
    expect(opens([idleWorker, lane, review])).toEqual(["host-a:worker -> review"]);
  });

  it("settles a nested ask by the worker it folds into, not by the coordinator", () => {
    const coordinator = shell("project-coordinator:p", ran("09:00:00", null));
    const worker = shell("worker", {
      ...subagentOf("project-coordinator:p"),
      settledOverride: "settled",
      settledAt: at("12:00:00"),
    });
    const nested = asking("nested", "11:00:00", subagentOf("worker"));
    expect(keys([coordinator, worker, nested])).toEqual([]);
  });

  it("settles a subagent's older ask when its conversation is resolved", () => {
    const root = shell("root", { settledOverride: "settled", settledAt: at("12:00:00") });
    const before = asking("before", "11:00:00", subagentOf("root"));
    const after = asking("after", "13:00:00", subagentOf("root"));
    expect(opens([root, before, after])).toEqual(["host-a:root -> after"]);
  });

  it("drops a subagent whose conversation is archived", () => {
    const root = shell("root", { archivedAt: at("08:00:00") });
    expect(keys([root, asking("orphan", "09:00:00", subagentOf("root"))])).toEqual([]);
  });

  it("orders by the oldest ask, with untimed items last", () => {
    const plan = shell("plan", { hasActionableProposedPlan: true });
    const waiting = build([plan, asking("late", "10:00:00"), asking("early", "09:00:00")]);
    expect(orderNeedsYou(waiting).map((entry) => entry.key)).toEqual([
      "host-a:early",
      "host-a:late",
      "host-a:plan",
    ]);
  });
});

describe("markRaised", () => {
  const waiting = build([
    asking("worker", "09:00:00", { environmentId: "host-b" }),
    asking("own", "10:00:00"),
  ]);
  // This window is host-a; another machine's app raises what that machine owns.
  const raises = (_thread: EnvironmentThreadShell, owner: string) => owner === "host-a";

  it("gives a remote worker to the coordinator machine that launched it", () => {
    const launchers = new Map([[JSON.stringify(["host-b", "worker"]), "host-a"]]);
    expect(nextNeedsYouKey(markRaised(waiting, raises, launchers), null)).toBe("host-b:worker");
  });

  it("skips a worker another machine owns when no coordinator here launched it", () => {
    const marked = markRaised(waiting, raises, new Map());
    expect(nextNeedsYouKey(marked, null)).toBe("host-a:own");
    expect(nextNeedsYouKey(marked, "host-a:own")).toBeNull();
  });

  it("skips this machine's thread that another machine's coordinator launched", () => {
    const local = build([asking("w", "09:00:00")]);
    const launchers = new Map([[JSON.stringify(["host-a", "w"]), "host-b"]]);
    expect(nextNeedsYouKey(markRaised(local, raises, launchers), null)).toBeNull();
  });
});

describe("currentNeedsYouKey", () => {
  const base = {
    routeThread: null,
    paneThreadId: null,
    paneThreadEnvironment: null,
    displayedCheckout: null,
    waitingKeys: [],
  };

  it("reads a waiting coordinator shown on its project page, with no thread in the link", () => {
    const displayedCheckout = {
      environmentId: "host-b",
      coordinatorThreadId: "project-coordinator:p",
    };
    const current = currentNeedsYouKey({ ...base, displayedCheckout });
    expect(current).toBe("host-b:project-coordinator:p");
    // So the next press moves on instead of opening the same coordinator again.
    const waiting = [
      { key: "host-b:project-coordinator:p", since: 1 },
      { key: "host-a:other", since: 2 },
    ];
    expect(nextNeedsYouKey(waiting, current)).toBe("host-a:other");
    expect(
      nextNeedsYouKey([{ key: "host-b:project-coordinator:p", since: 1 }], current),
    ).toBeNull();
  });

  it("names the pane thread's machine from threadEnvironment", () => {
    const displayedCheckout = { environmentId: "host-a", coordinatorThreadId: "c" };
    expect(
      currentNeedsYouKey({
        ...base,
        paneThreadId: "t",
        paneThreadEnvironment: "host-b",
        displayedCheckout,
        waitingKeys: ["host-a:t", "host-b:t"],
      }),
    ).toBe("host-b:t");
    expect(
      currentNeedsYouKey({
        ...base,
        paneThreadId: "t",
        displayedCheckout,
        waitingKeys: ["host-b:t", "host-a:t"],
      }),
    ).toBe("host-a:t");
    // A pane thread that is not waiting on the displayed machine falls back to the waiting one.
    expect(
      currentNeedsYouKey({
        ...base,
        paneThreadId: "t",
        displayedCheckout: { environmentId: "host-c", coordinatorThreadId: "c" },
        waitingKeys: ["host-b:t"],
      }),
    ).toBe("host-b:t");
  });

  it("prefers the thread route", () => {
    expect(
      currentNeedsYouKey({
        ...base,
        routeThread: { environmentId: "host-a", threadId: "r" },
        paneThreadId: "t",
      }),
    ).toBe("host-a:r");
  });
});

describe("nested subagents fold into the thread a pane shows them in", () => {
  const coordinator = shell("project-coordinator:p");
  const worker = shell("worker", {
    ...ran("08:00:00", "08:30:00"),
    ...subagentOf("project-coordinator:p"),
  });
  const nested = asking("nested", "09:00:00", {
    ...subagentOf("worker"),
    ...ran("08:40:00", "09:00:00"),
  });
  const other = asking("other", "10:00:00");

  it("lists the ask under its host and opens the subagent, so its card is on screen", () => {
    const waiting = build([coordinator, worker, nested, other]);
    const folded = waiting.find((entry) => entry.key === "host-a:worker");
    expect(folded?.thread.id).toBe("nested");
    expect(folded?.aliases).toEqual(["host-a:worker", "host-a:nested"]);
    expect(waiting.map((entry) => entry.key)).not.toContain("host-a:nested");
  });

  it("moves on after the pane rewrites the link to the host", () => {
    const waiting = build([coordinator, worker, nested, other]);
    expect(nextNeedsYouKey(waiting, null)).toBe("host-a:worker");
    // The press opened it and the pane now names the worker: the next press moves on.
    expect(nextNeedsYouKey(waiting, "host-a:worker", "host-a:worker")).toBe("host-a:other");
    // A thread page that kept the subagent's own id moves on too.
    expect(nextNeedsYouKey(waiting, "host-a:nested")).toBe("host-a:other");
    // Alone, it says nothing else needs you instead of opening itself again.
    const alone = build([coordinator, worker, nested]);
    expect(nextNeedsYouKey(alone, "host-a:worker", "host-a:worker")).toBeNull();
  });

  it("opens the folded ask when the person is already on its host", () => {
    const waiting = build([coordinator, worker, nested, other]);
    // On the worker by hand, its subagent's question is not on screen yet.
    expect(nextNeedsYouKey(waiting, "host-a:worker")).toBe("host-a:worker");
    expect(nextNeedsYouKey(waiting, "host-a:worker", "host-a:other")).toBe("host-a:worker");
    // A host that asks itself is already on screen: the press moves on.
    const askingWorker = asking("worker", "09:30:00", subagentOf("project-coordinator:p"));
    const hostAsks = build([coordinator, askingWorker, nested, other]);
    expect(nextNeedsYouKey(hostAsks, "host-a:worker")).toBe("host-a:other");
  });

  it("suppresses proposed plans on nested subagents while keeping plans on direct custom-coordinator workers", () => {
    const customWorker = shell("custom-worker", {
      hasActionableProposedPlan: true,
      ...subagentOf("custom-coord"),
    });
    expect(needsYouWaitingSince(customWorker, { coordinatorThreadId: "custom-coord" })).toEqual({
      waiting: true,
      since: null,
    });
    const nestedPlan = shell("nested-plan", {
      hasActionableProposedPlan: true,
      ...subagentOf("custom-worker"),
    });
    expect(
      needsYouWaitingSince(nestedPlan, {
        lead: customWorker,
        coordinatorThreadId: "custom-coord",
      }),
    ).toEqual({ waiting: false, since: null });
  });

  it("opens the host when the host asks too, waiting since the oldest ask", () => {
    const askingWorker = asking("worker", "09:30:00", subagentOf("project-coordinator:p"));
    const waiting = build([coordinator, askingWorker, nested]);
    expect(waiting).toHaveLength(1);
    expect(waiting[0]?.thread.id).toBe("worker");
    expect(waiting[0]?.since).toBe(Date.parse(at("09:00:00")));
  });

  it("gives a folded ask to the machine that owns its host", () => {
    const remote = (thread: EnvironmentThreadShell) =>
      ({ ...thread, environmentId: "host-b" }) as EnvironmentThreadShell;
    const waiting = needsYouThreads({
      threads: [remote(worker), remote(nested)],
      hiddenMemberKeys: new Set(),
      unreachable: new Set(),
      coordinators: new Map([["host-b:p", "project-coordinator:p"]]),
    });
    const raises = (_thread: EnvironmentThreadShell, owner: string) => owner === "host-a";
    const launchers = new Map([[JSON.stringify(["host-b", "worker"]), "host-a"]]);
    expect(nextNeedsYouKey(markRaised(waiting, raises, launchers), null)).toBe("host-b:worker");
    expect(nextNeedsYouKey(markRaised(waiting, raises, new Map()), null)).toBeNull();
  });
});

describe("displayedProjectCoordinator", () => {
  const online = (environmentId: string) => ({ environmentId, connection: { phase: "connected" } });
  const member = (environmentId: string, id: string, workspaceRoot: string | null = null) =>
    ({ environmentId, id, workspaceRoot, workspaceSettings: null }) as never;
  const a = member("host-a", "pa", "/src/app");
  const b = member("host-b", "pb", "/src/app");
  const groups = [{ projectKey: "logical:app", memberProjects: [a, b] }];
  const base = {
    groups,
    projectKey: "logical:app" as string | null,
    checkoutKey: null as string | null,
    savedMachines: { "logical:app": "host-b:pb" } as Record<string, string>,
    projects: [a, b],
    environments: [online("host-a"), online("host-b")],
    unreachable: new Set<string>(),
    checkoutProjectsLive: true,
    savedProjectsLive: true,
    primaryEnvironmentId: "host-a",
    ownSeat: () => null,
  };

  it("reads the coordinator of the checkout the page shows", () => {
    expect(displayedProjectCoordinator(base)).toEqual({
      environmentId: "host-b",
      coordinatorThreadId: "project-coordinator:pb",
    });
    expect(displayedProjectCoordinator({ ...base, checkoutKey: "host-a:pa" })?.environmentId).toBe(
      "host-a",
    );
    expect(displayedProjectCoordinator({ ...base, projectKey: null })).toBeNull();
  });

  it("falls back as the page does when the link names a checkout its machine dropped", () => {
    expect(
      displayedProjectCoordinator({ ...base, checkoutKey: "host-a:gone" })?.environmentId,
    ).toBe("host-b");
  });

  it("finds the group by a checkout's own key, as the project route does", () => {
    const physicalKey = derivePhysicalProjectKey(a);
    expect(physicalKey).not.toBe("logical:app");
    expect(
      displayedProjectCoordinator({ ...base, projectKey: physicalKey, savedMachines: {} }),
    ).toEqual({ environmentId: "host-a", coordinatorThreadId: "project-coordinator:pa" });
    expect(displayedProjectCoordinator({ ...base, projectKey: "no-such-key" })).toBeNull();
  });

  it("reads no coordinator on a page that shows an unloaded machine's error", () => {
    const linked = {
      environmentId: "host-a",
      id: "pa",
      workspaceRoot: null,
      workspaceSettings: {
        logicalProject: {
          id: "logical:one",
          title: "One",
          coordinatorId: "c",
          members: [{ environmentId: "host-far", projectId: "pf", coordinatorThreadId: "t" }],
        },
      },
    } as never;
    expect(
      displayedProjectCoordinator({
        ...base,
        groups: [{ projectKey: "logical:one", memberProjects: [linked] }],
        projectKey: "logical:one",
        projects: [linked],
        savedMachines: { "logical:one": "host-far:pf" },
        savedProjectsLive: false,
      }),
    ).toBeNull();
  });
});
