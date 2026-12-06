import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  currentNeedsYouKey,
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

  it("walks every waiting thread once before repeating", () => {
    const seen: Array<string> = [];
    let current: string | null = null;
    for (let press = 0; press < 3; press += 1) {
      current = nextNeedsYouKey(waiting, current);
      seen.push(current!);
    }
    expect(seen).toEqual(["env:a", "env:b", "env:c"]);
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
    environmentId: "m4",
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
    coordinators: new Map([["m4:p", options.coordinator ?? "project-coordinator:p"]]),
  });
const keys = (...args: Parameters<typeof build>) => build(...args).map((entry) => entry.key);

describe("needsYouThreads (review findings on #1356)", () => {
  it("leaves out an unreachable machine's stale question", () => {
    const local = asking("local", "10:00:00");
    const stale = asking("stale", "09:00:00", { environmentId: "m5" });
    expect(keys([local, stale]).toSorted()).toEqual(["m4:local", "m5:stale"]);
    expect(keys([local, stale], { unreachable: ["m5"] })).toEqual(["m4:local"]);
    expect(needsYouWaitingSince(stale, { hostOffline: true })).toEqual({
      waiting: false,
      since: null,
    });
  });

  it("leaves out archived and automated projects", () => {
    const active = asking("active", "10:00:00");
    const archived = asking("archived", "08:00:00", { projectId: "old" });
    const automated = asking("check", "07:00:00", { projectId: "auto" });
    expect(keys([active, archived, automated], { hidden: ["m4:old", "m4:auto"] })).toEqual([
      "m4:active",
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
    expect(keys([coordinator, idleLead, asker])).toEqual(["m4:asker"]);
  });

  it("still opens a question a coordinator's own worker asks the person", () => {
    const coordinator = shell("project-coordinator:p", ran("09:00:00", null));
    const worker = asking("worker", "09:05:00", {
      ...subagentOf("project-coordinator:p"),
      ...ran("09:01:00", "09:05:00"),
    });
    expect(keys([coordinator, worker])).toEqual(["m4:worker"]);
  });

  it("settles a subagent's older ask when its conversation is resolved", () => {
    const root = shell("root", { settledOverride: "settled", settledAt: at("12:00:00") });
    const before = asking("before", "11:00:00", subagentOf("root"));
    const after = asking("after", "13:00:00", subagentOf("root"));
    expect(keys([root, before, after])).toEqual(["m4:after"]);
  });

  it("drops a subagent whose conversation is archived", () => {
    const root = shell("root", { archivedAt: at("08:00:00") });
    expect(keys([root, asking("orphan", "09:00:00", subagentOf("root"))])).toEqual([]);
  });

  it("orders by the oldest ask, with untimed items last", () => {
    const plan = shell("plan", { hasActionableProposedPlan: true });
    const waiting = build([plan, asking("late", "10:00:00"), asking("early", "09:00:00")]);
    expect(orderNeedsYou(waiting).map((entry) => entry.key)).toEqual([
      "m4:early",
      "m4:late",
      "m4:plan",
    ]);
  });
});

describe("markRaised", () => {
  const waiting = build([
    asking("worker", "09:00:00", { environmentId: "m5" }),
    asking("own", "10:00:00"),
  ]);
  // This window is m4; another machine's app raises what that machine owns.
  const raises = (_thread: EnvironmentThreadShell, owner: string) => owner === "m4";

  it("gives a remote worker to the coordinator machine that launched it", () => {
    const launchers = new Map([[JSON.stringify(["m5", "worker"]), "m4"]]);
    expect(nextNeedsYouKey(markRaised(waiting, raises, launchers), null)).toBe("m5:worker");
  });

  it("skips a worker another machine owns when no coordinator here launched it", () => {
    const marked = markRaised(waiting, raises, new Map());
    expect(nextNeedsYouKey(marked, null)).toBe("m4:own");
    expect(nextNeedsYouKey(marked, "m4:own")).toBeNull();
  });

  it("skips this machine's thread that another machine's coordinator launched", () => {
    const local = build([asking("w", "09:00:00")]);
    const launchers = new Map([[JSON.stringify(["m4", "w"]), "m5"]]);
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
    const displayedCheckout = { environmentId: "m5", coordinatorThreadId: "project-coordinator:p" };
    const current = currentNeedsYouKey({ ...base, displayedCheckout });
    expect(current).toBe("m5:project-coordinator:p");
    // So the next press moves on instead of opening the same coordinator again.
    const waiting = [
      { key: "m5:project-coordinator:p", since: 1 },
      { key: "m4:other", since: 2 },
    ];
    expect(nextNeedsYouKey(waiting, current)).toBe("m4:other");
    expect(nextNeedsYouKey([{ key: "m5:project-coordinator:p", since: 1 }], current)).toBeNull();
  });

  it("names the pane thread's machine from threadEnvironment", () => {
    const displayedCheckout = { environmentId: "m4", coordinatorThreadId: "c" };
    expect(
      currentNeedsYouKey({
        ...base,
        paneThreadId: "t",
        paneThreadEnvironment: "m5",
        displayedCheckout,
        waitingKeys: ["m4:t", "m5:t"],
      }),
    ).toBe("m5:t");
    expect(
      currentNeedsYouKey({
        ...base,
        paneThreadId: "t",
        displayedCheckout,
        waitingKeys: ["m5:t", "m4:t"],
      }),
    ).toBe("m4:t");
  });

  it("prefers the thread route", () => {
    expect(
      currentNeedsYouKey({
        ...base,
        routeThread: { environmentId: "m4", threadId: "r" },
        paneThreadId: "t",
      }),
    ).toBe("m4:r");
  });
});
