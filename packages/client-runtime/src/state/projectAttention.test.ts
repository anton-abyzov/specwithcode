import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";
import type { EnvironmentThreadShell } from "./models.js";
import {
  aggregateProjectAttention,
  threadBackgroundWait,
  threadDependencyWait,
  observeProjectThread,
  subagentQuestionWait,
  type AttentionMember,
} from "./projectAttention.js";
import {
  classifyProjectActions,
  answeredRuntimeRequestCopy,
} from "@specweave-studio/shared/projectAttention";
const member: AttentionMember = {
  environmentId: "host",
  projectId: "project",
  coordinatorThreadId: "coordinator",
  freshness: "live",
};
const thread = (id: string, props: Partial<EnvironmentThreadShell> = {}) =>
  ({
    id,
    environmentId: "host",
    projectId: "project",
    updatedAt: "2026-10-23T00:00:00Z",
    archivedAt: null,
    deletedAt: null,
    runtime: null,
    latestRun: null,
    settledOverride: null,
    lineage: { parentThreadId: null, relationshipToParent: null },
    ...props,
  }) as EnvironmentThreadShell;
const child = (id: string, parent: string, props: Partial<EnvironmentThreadShell> = {}) =>
  thread(id, {
    lineage: {
      parentThreadId: parent,
      relationshipToParent: "subagent",
    } as EnvironmentThreadShell["lineage"],
    ...props,
  });
const active = { runtime: { status: "running" } as EnvironmentThreadShell["runtime"] };
describe("threadDependencyWait", () => {
  it("does not let a failed run's last report pass for a wait", () => {
    const failed = { status: "failed" } as EnvironmentThreadShell["runtime"];
    expect(threadDependencyWait(thread("t", { reportedWait: "Waiting for CI" }))).toBe(
      "Waiting for CI",
    );
    expect(
      threadDependencyWait(thread("t", { reportedWait: "Waiting for CI", runtime: failed })),
    ).toBeNull();
  });
});
describe("project conversation aggregation", () => {
  it("counts a report asking for feedback once, with or without a native request", () => {
    const root = thread("root", { reportedBlocker: "Upload the signing key or skip signing?" });
    const actions = classifyProjectActions(observeProjectThread(root));
    expect(actions).toMatchObject([{ threadId: "root", reason: "message" }]);
    expect(
      classifyProjectActions(observeProjectThread({ ...root, hasPendingUserInput: true })),
    ).toHaveLength(1);
    expect(
      aggregateProjectAttention({ members: [member], roots: [root], threads: [root] }),
    ).toMatchObject({ count: 1, working: 0, complete: true });
  });
  // October 27: "Review 0734 and 0850 closure", a delegate_task child that a
  // worker started on October 21, still held its worker under Needs you.
  it("leaves an app-launched child's report with the worker that started it", () => {
    const root = thread("root");
    const review = child("review", "root", {
      reportedBlocker: "Both increments should be blocked. Close them, or fix first?",
      source: { creationSource: "mcp", pendingRuntimeRequest: null },
    } as unknown as Partial<EnvironmentThreadShell>);
    expect(classifyProjectActions(observeProjectThread(review))).toEqual([]);
    expect(
      aggregateProjectAttention({ members: [member], roots: [root], threads: [root, review] }),
    ).toMatchObject({ count: 0, complete: true });
    const asking = {
      ...review,
      hasPendingUserInput: true,
      source: {
        creationSource: "mcp",
        pendingRuntimeRequest: { id: "ask-1", kind: "user_input", createdAt: null },
      },
    } as unknown as EnvironmentThreadShell;
    expect(
      aggregateProjectAttention({ members: [member], roots: [root], threads: [root, asking] })
        .roots[0]?.actions,
    ).toMatchObject([{ threadId: "review", reason: "input" }]);
  });
  it("keeps a coordinator worker's report blocker waiting on the person", () => {
    const worker = child("worker", "project-coordinator:project", {
      reportedBlocker: "Ship 1.0.35 today, or wait for the SQLite fix?",
      source: { creationSource: "mcp", pendingRuntimeRequest: null },
    } as unknown as Partial<EnvironmentThreadShell>);
    expect(classifyProjectActions(observeProjectThread(worker))).toMatchObject([
      { threadId: "worker", reason: "message" },
    ]);
    expect(
      aggregateProjectAttention({ members: [member], roots: [worker], threads: [worker] }),
    ).toMatchObject({ count: 1 });
  });
  it("removes the disk owner's answered ask across new runs without inheriting its old review report", () => {
    const review = child("old-review", "disk", {
      title: "Review 0734 and 0850 closure",
      reportedBlocker: "For 0734 AC-US6-04, do you waive it?",
      source: { creationSource: "mcp", pendingRuntimeRequest: null },
    } as unknown as Partial<EnvironmentThreadShell>);
    const root = child("disk", "project-coordinator:project", {
      title: "Complete project work and disk audit",
      hasPendingUserInput: true,
      source: {
        creationSource: "mcp",
        pendingRuntimeRequest: { id: "0748-recipient", kind: "user_input", createdAt: null },
      },
    } as unknown as Partial<EnvironmentThreadShell>);
    const aggregate = (disk: EnvironmentThreadShell, descendant = review) =>
      aggregateProjectAttention({ members: [member], roots: [disk], threads: [disk, descendant] });
    expect(aggregate(root).roots[0]?.actions).toMatchObject([
      { threadId: "disk", requestId: "0748-recipient" },
    ]);
    for (const status of ["queued", "starting", "running"] as const) {
      const resumed = {
        ...root,
        hasPendingUserInput: false,
        source: { ...root.source, pendingRuntimeRequest: null },
        runtime: { status, activeRunId: "coordinator-started-run" },
      } as EnvironmentThreadShell;
      for (const freshness of ["cached", "live"] as const) {
        const result = aggregateProjectAttention({
          members: [{ ...member, freshness }],
          roots: [resumed],
          threads: [resumed, review],
        });
        expect(result).toMatchObject({
          count: 0,
          working: freshness === "live" && status === "running" ? 1 : 0,
        });
        expect(result.roots[0]?.actions).toEqual([]);
      }
      const approval = {
        ...review,
        hasPendingApprovals: true,
        source: {
          ...review.source,
          pendingRuntimeRequest: { id: "real-approval", kind: "command", createdAt: null },
        },
      } as unknown as EnvironmentThreadShell;
      expect(aggregate(resumed, approval).roots[0]?.actions).toMatchObject([
        { threadId: "old-review", reason: "approval" },
      ]);
    }
  });
  // October 26: finished Claude Code subagents ("Close increment 1054", a
  // close review from October 25) ended their reports with Blockers and kept
  // their parents under Needs you, even while the parent ran.
  describe("a provider-native subagent's report", () => {
    const native = (id: string, props: Partial<EnvironmentThreadShell> = {}) =>
      child(id, "root", {
        source: { creationSource: "provider", pendingRuntimeRequest: null },
        ...props,
      } as unknown as Partial<EnvironmentThreadShell>);
    const closer = native("closer", {
      reportedBlocker: "You can close 1054 one of two ways: re-run verify, or close now.",
    });
    const aggregate = (root: EnvironmentThreadShell, sub: EnvironmentThreadShell) =>
      aggregateProjectAttention({ members: [member], roots: [root], threads: [root, sub] });

    it("is its parent's tool result, so it adds no attention", () => {
      expect(classifyProjectActions(observeProjectThread(closer))).toEqual([]);
      expect(aggregate(thread("root"), closer)).toMatchObject({ count: 0, complete: true });
      const running = aggregate(thread("root", active), closer);
      expect(running.roots[0]).toMatchObject({ actions: [], working: true });
      expect(running.working).toBe(1);
    });
    it("still surfaces the subagent's real approval or question", () => {
      for (const [kind, flag, reason] of [
        ["command", "hasPendingApprovals", "approval"],
        ["user_input", "hasPendingUserInput", "input"],
      ] as const) {
        const asking = native("closer", {
          reportedBlocker: "Close 1054?",
          [flag]: true,
          source: {
            creationSource: "provider",
            pendingRuntimeRequest: { id: `req-${kind}`, kind, createdAt: null },
          },
        } as unknown as Partial<EnvironmentThreadShell>);
        expect(aggregate(thread("root"), asking).roots[0]?.actions).toMatchObject([
          { threadId: "closer", reason },
        ]);
      }
    });
    it("leaves the parent's own report blocker waiting on the person", () => {
      const root = thread("root", { reportedBlocker: "Close 1054 now, or re-run verify?" });
      expect(aggregate(root, closer).roots[0]?.actions).toMatchObject([
        { threadId: "root", reason: "message" },
      ]);
    });
  });
  it("clears report attention when resumed, resolved, archived, deleted or removed", () => {
    const root = thread("root", { reportedBlocker: "Approve the release?" });
    for (const overrides of [
      active,
      { settledOverride: "settled" as const },
      { archivedAt: root.updatedAt },
      { deletedAt: root.updatedAt },
      { reportedBlocker: null },
      { reportedBlocker: "  " },
    ]) {
      expect(classifyProjectActions(observeProjectThread({ ...root, ...overrides }))).toEqual([]);
    }
  });
  it("clears a subagent's ask when its parent is resolved, unless asked after", () => {
    const root = thread("root", {
      settledOverride: "settled",
      settledAt: "2026-10-23T12:00:00Z",
    } as Partial<EnvironmentThreadShell>);
    const aggregate = (sub: EnvironmentThreadShell) =>
      aggregateProjectAttention({ members: [member], roots: [root], threads: [root, sub] });
    const stale = aggregate(child("review", "root", { reportedBlocker: "Close 0989?" }));
    expect(stale.count).toBe(0);
    expect(stale.roots[0]?.actions).toEqual([]);
    const fresh = aggregate(
      child("review", "root", {
        hasPendingUserInput: true,
        source: {
          pendingRuntimeRequest: {
            id: "ask-after",
            kind: "user_input",
            createdAt: DateTime.makeUnsafe("2026-10-23T13:00:00Z"),
          },
        },
      } as unknown as Partial<EnvironmentThreadShell>),
    );
    expect(fresh.roots[0]?.actions).toMatchObject([{ threadId: "review", reason: "input" }]);
  });
  it("keeps a resolved thread resolved when an update asks its subagent's question again", () => {
    const root = thread("root", {
      settledOverride: "settled",
      settledAt: "2026-10-28T02:36:25Z",
    } as Partial<EnvironmentThreadShell>);
    const sub = child("review", "root", {
      hasPendingUserInput: true,
      source: {
        pendingRuntimeRequest: {
          id: "update-reopen-approval:update-reopen-approval:runtime-request:exec-1",
          kind: "user_input",
          createdAt: DateTime.makeUnsafe("2026-10-28T10:17:02Z"),
        },
      },
    } as unknown as Partial<EnvironmentThreadShell>);
    const attention = aggregateProjectAttention({
      members: [member],
      roots: [root],
      threads: [root, sub],
    });
    expect(attention.count).toBe(0);
    expect(attention.roots[0]?.actions).toEqual([]);
  });
  it("preserves a genuine post-settlement ask across updates without reviving older asks", () => {
    const root = thread("root", {
      settledOverride: "settled",
      settledAt: "2026-10-29T12:00:00Z",
    } as Partial<EnvironmentThreadShell>);
    for (const [askedAt, count] of [
      ["2026-10-29T11:00:00Z", 0],
      ["2026-10-29T12:00:00Z", 0],
      ["2026-10-29T13:00:00Z", 1],
      [null, 0],
    ] as const) {
      const sub = child("review", "root", {
        hasPendingUserInput: true,
        source: {
          pendingRuntimeRequest: {
            id: "update-reopen:update-reopen:question",
            kind: "user_input",
            createdAt: DateTime.makeUnsafe("2026-10-29T15:00:00Z"),
            reopenedFromAskedAt: askedAt,
          },
        },
      } as Partial<EnvironmentThreadShell>);
      const result = aggregateProjectAttention({
        members: [member],
        roots: [root],
        threads: [root, sub],
      });
      expect(result.count, String(askedAt)).toBe(count);
      if (count)
        expect(result.roots[0]?.actions).toMatchObject([{ threadId: "review", reason: "input" }]);
    }
  });
  it("keeps cached report feedback stale until the host reconnects", () => {
    const root = thread("root", { reportedBlocker: "Choose a signing account?" });
    const aggregate = (freshness: AttentionMember["freshness"]) =>
      aggregateProjectAttention({
        members: [{ ...member, freshness }],
        roots: [root],
        threads: [root],
      });
    expect(aggregate("offline")).toMatchObject({ count: 0, staleCount: 1, complete: false });
    expect(aggregate("live")).toMatchObject({ count: 1, staleCount: 0, complete: true });
  });
  it("counts 3 direct roots as working and keeps 2 descendant-active roots apart", () => {
    const roots = [
      thread("a", active),
      thread("b", active),
      thread("c", active),
      thread("d"),
      thread("e"),
    ];
    const result = aggregateProjectAttention({
      members: [member],
      roots,
      threads: [
        ...roots,
        child("d1", "d", active),
        child("e1", "e", active),
        child("e2", "e", active),
      ],
    });
    expect(result).toMatchObject({ count: 0, working: 3, complete: true });
    expect(
      result.roots.map((root) => [root.thread.id, root.working, root.descendantWorking]),
    ).toEqual([
      ["a", true, false],
      ["b", true, false],
      ["c", true, false],
      ["d", false, true],
      ["e", false, true],
    ]);
  });
  it("keeps a root's own run and its active child apart", () => {
    const root = thread("root", active);
    const result = aggregateProjectAttention({
      members: [member],
      roots: [root],
      threads: [root, child("helper", "root", active)],
    });
    expect(result.roots[0]).toMatchObject({ working: true, descendantWorking: true });
    expect(result.working).toBe(1);
  });
  it("does not count a descendant whose heartbeat stopped as descendant work", () => {
    const root = thread("d");
    const quiet = child("d1", "d", {
      ...active,
      activeRunActivityAt: "2026-10-23T00:00:00Z",
      activeWork: null,
    });
    const root0 = (nowMs?: number) =>
      aggregateProjectAttention({ members: [member], roots: [root], threads: [root, quiet], nowMs })
        .roots[0];
    // The root's own run is idle throughout; only its descendant's work changes.
    expect(root0()).toMatchObject({ working: false, descendantWorking: true });
    expect(root0(Date.parse("2026-10-23T00:05:00Z"))).toMatchObject({
      working: false,
      descendantWorking: true,
    });
    expect(root0(Date.parse("2026-10-23T00:30:00Z"))).toMatchObject({
      working: false,
      descendantWorking: false,
    });
  });
  it("includes coordinator, folds siblings once and retains exact targets", () => {
    const roots = [thread("coordinator", { hasPendingUserInput: true }), thread("worker")];
    const threads = [
      ...roots,
      child("a", "worker", { hasPendingApprovals: true }),
      child("b", "worker", { hasPendingUserInput: true }),
    ];
    const result = aggregateProjectAttention({
      members: [member],
      roots,
      threads: [...threads, threads[2]!],
    });
    expect(result.count).toBe(2);
    expect(result.roots[1]!.actions.map((a) => a.threadId)).toEqual(["a", "b"]);
    expect(result.roots[0]!.coordinator).toBe(true);
  });
  it.each(["empty", "cached", "synchronizing", "offline", "unauthorized"] as const)(
    "never turns %s into an all-clear",
    (freshness) => {
      const roots = [thread("a", { hasPendingUserInput: true })];
      const result = aggregateProjectAttention({
        members: [{ ...member, freshness }],
        roots,
        threads: roots,
      });
      expect(result).toMatchObject({
        complete: false,
        count: 0,
        staleCount: 1,
        label:
          freshness === "offline" || freshness === "unauthorized"
            ? "Some machines can't be reached"
            : "Catching up with your machines",
      });
      expect(
        aggregateProjectAttention({ members: [member], roots, threads: [thread("a")] }),
      ).toMatchObject({ complete: true, count: 0, staleCount: 0 });
    },
  );
  it("keeps identical IDs on distinct hosts distinct and excludes other projects", () => {
    const roots = [
      thread("a", { hasPendingUserInput: true }),
      thread("a", { environmentId: "other" as never, hasPendingUserInput: true }),
      thread("outside", { projectId: "outside" as never, hasPendingUserInput: true }),
    ];
    expect(
      aggregateProjectAttention({
        members: [member, { ...member, environmentId: "other" }],
        roots,
        threads: roots,
      }).count,
    ).toBe(2);
  });
  it("marks missing ancestry and cycles incomplete without looping or inventing roots", () => {
    for (const threads of [
      [child("a", "missing", { hasPendingUserInput: true })],
      [child("a", "b"), child("b", "a")],
    ])
      expect(aggregateProjectAttention({ members: [member], roots: [], threads })).toMatchObject({
        complete: false,
        count: 0,
      });
  });
  it("excludes archived ancestors and deleted roots", () => {
    const roots = [thread("root", { archivedAt: "2026-10-23" })];
    expect(
      aggregateProjectAttention({
        members: [member],
        roots,
        threads: [...roots, child("c", "root", { hasPendingUserInput: true })],
      }).count,
    ).toBe(0);
  });
  it("sign-in is actionable, operational error and limit alone are not", () => {
    expect(
      classifyProjectActions(
        observeProjectThread(
          thread("a", {
            source: { pendingRuntimeRequest: { id: "auth", kind: "auth_refresh" } } as never,
          }),
        ),
      )[0]?.reason,
    ).toBe("signin");
    for (const status of ["failed", "limited", "waiting"])
      expect(
        classifyProjectActions(observeProjectThread(thread("a", { runtime: { status } as never }))),
      ).toEqual([]);
  });
});

// November 30, 2026: a usage-limit stop waits on the person until a run continues it.
describe("usage-limit stops", () => {
  const stopped = {
    runtime: {
      status: "failed",
      lastErrorClass: "usage_limit",
      lastErrorAt: "2026-11-30T19:00:00.000Z",
    } as EnvironmentThreadShell["runtime"],
    latestRun: { runId: "run-7" } as EnvironmentThreadShell["latestRun"],
  };
  const reasons = (row: EnvironmentThreadShell) =>
    classifyProjectActions(observeProjectThread(row)).map((action) => action.reason);

  it("is one limit action keyed by the stopped run", () => {
    const actions = classifyProjectActions(observeProjectThread(thread("a", stopped)));
    expect(actions.map((action) => action.reason)).toEqual(["limit"]);
    expect(actions[0]?.requestId).toBe("limit:run-7");
    // A new revision of the same stop is the same item, so nothing alerts again.
    const later = classifyProjectActions(
      observeProjectThread(thread("a", { ...stopped, updatedAt: "2026-11-30T19:05:00Z" })),
    );
    expect(later[0]?.requestId).toBe("limit:run-7");
  });
  it("counts once in the project's attention", () => {
    const row = thread("a", stopped);
    const result = aggregateProjectAttention({ members: [member], roots: [row], threads: [row] });
    expect(result.count).toBe(1);
    expect(result.roots[0]?.actions.map((action) => action.reason)).toEqual(["limit"]);
  });
  it("is gone once a run continues the thread", () => {
    expect(
      reasons(
        thread("a", {
          ...stopped,
          runtime: { ...stopped.runtime!, status: "running" },
        }),
      ),
    ).toEqual([]);
  });
  it("stays with the machine a handed-off thread runs on", () => {
    expect(reasons(thread("a", { ...stopped, executionMachineId: "elsewhere" as never }))).toEqual(
      [],
    );
    expect(reasons(thread("a", { ...stopped, executionState: "fenced" as never }))).toEqual([]);
  });
  it("leaves a provider subagent's stop to its parent", () => {
    expect(
      reasons(child("c", "a", { ...stopped, source: { creationSource: "provider" } as never })),
    ).toEqual([]);
  });
  it("lets a resolve settle an earlier stop, not a later one", () => {
    const resolved = { ...stopped, settledOverride: "settled" as const };
    expect(reasons(thread("a", { ...resolved, settledAt: "2026-11-30T20:00:00Z" }))).toEqual([]);
    expect(reasons(thread("a", { ...resolved, settledAt: "2026-11-30T18:00:00Z" }))).toEqual([
      "limit",
    ]);
  });
  it("gives way to the person's own open request", () => {
    expect(
      reasons(
        thread("a", {
          ...stopped,
          source: { pendingRuntimeRequest: { id: "auth", kind: "auth_refresh" } } as never,
        }),
      ),
    ).toEqual(["signin"]);
  });
});

describe("one thread list aggregated for several projects", () => {
  const other: AttentionMember = { ...member, projectId: "other", coordinatorThreadId: null };
  const ask = { reportedBlocker: "Ship it now, or wait for the review?" };
  it("gives each project its own answer from the same list", () => {
    const root = thread("root", ask);
    const elsewhere = thread("elsewhere", {
      projectId: "other",
    } as Partial<EnvironmentThreadShell>);
    const threads = [root, elsewhere, child("helper", "elsewhere", active)];
    expect(aggregateProjectAttention({ members: [member], roots: [root], threads })).toMatchObject({
      count: 1,
      working: 0,
    });
    const otherProject = aggregateProjectAttention({
      members: [other],
      roots: [elsewhere],
      threads,
    });
    // Only its helper works, so the root is not itself working.
    expect(otherProject).toMatchObject({ count: 0, working: 0 });
    expect(otherProject.roots[0]?.descendantWorking).toBe(true);
    expect(aggregateProjectAttention({ members: [member], roots: [root], threads })).toMatchObject({
      count: 1,
      working: 0,
    });
  });
  it("reads a thread's change from the list that replaces the old one", () => {
    const root = thread("root", ask);
    const before = [root, child("helper", "root")];
    expect(
      aggregateProjectAttention({ members: [member], roots: [root], threads: before }),
    ).toMatchObject({ count: 1, working: 0 });
    const answered = { ...root, reportedBlocker: null };
    const after = [answered, child("helper", "root", active)];
    const changed = aggregateProjectAttention({
      members: [member],
      roots: [answered],
      threads: after,
    });
    expect(changed).toMatchObject({ count: 0, working: 0 });
    expect(changed.roots[0]?.descendantWorking).toBe(true);
    expect(
      aggregateProjectAttention({ members: [member], roots: [root], threads: before }),
    ).toMatchObject({ count: 1, working: 0 });
  });
});
describe("native child and fallback generations", () => {
  it("folds a native child with a different project ID into its explicit parent", () => {
    const root = thread("root");
    const native = child("native", "root", {
      projectId: "provider-project" as never,
      hasPendingUserInput: true,
    });
    const result = aggregateProjectAttention({
      members: [member],
      roots: [root],
      threads: [root, native],
    });
    expect(result.count).toBe(1);
    expect(result.roots[0]?.actions[0]?.projectId).toBe("provider-project");
  });
  // December 1, 2026: a held queue alone, the thread's own or a subagent's, asks nothing.
  it("counts no held queue, on the thread or on a subagent folded into it", () => {
    expect(
      classifyProjectActions(observeProjectThread(thread("a", { heldQueuedCount: 1 }))),
    ).toEqual([]);
    const worker = thread("worker");
    const staleChild = child("old-attempt", "worker", {
      heldQueuedCount: 1,
      runtime: { status: "failed" } as EnvironmentThreadShell["runtime"],
    });
    const result = aggregateProjectAttention({
      members: [{ ...member, includeUserRoots: true }],
      roots: [worker],
      threads: [worker, staleChild],
    });
    expect(result.count).toBe(0);
    expect(result.roots[0]?.actions).toEqual([]);
  });
  it("trusts an authoritative empty request over stale legacy flags", () => {
    expect(
      classifyProjectActions(
        observeProjectThread(
          thread("a", {
            hasPendingUserInput: true,
            source: { pendingRuntimeRequest: null } as never,
          }),
        ),
      ),
    ).toEqual([]);
  });
});

describe("live background work", () => {
  const worker = (kind: "command" | "monitor" | "subagent") =>
    thread("worker", {
      lineage: { relationshipToParent: "subagent", parentThreadId: "project-coordinator:p" },
      pendingBackgroundTasks: [{ taskId: "t", kind }],
    } as unknown as Partial<EnvironmentThreadShell>);
  it.each([
    ["command", "Background command running"],
    ["monitor", "Waiting for background work"],
    ["subagent", "Waiting for subagents"],
  ] as const)("names a %s wait, also on a delegated child", (kind, word) => {
    expect(threadDependencyWait(worker(kind))).toBe(word);
  });
  it("rolls a child's background work up to its root", () => {
    const root = thread("root");
    const child = thread("child", {
      lineage: { relationshipToParent: "subagent", parentThreadId: "root" },
      pendingBackgroundTasks: [{ taskId: "t", kind: "command" }],
    } as unknown as Partial<EnvironmentThreadShell>);
    const result = aggregateProjectAttention({
      members: [member],
      roots: [root],
      threads: [root, child],
    });
    expect(result.roots[0]?.waits).toEqual(["Background command running"]);
    expect(result.count).toBe(0);
  });
});

describe("remote follower aliases", () => {
  it("marks an unmatched follower unknown and never duplicates a loaded root", () => {
    const root = thread("remote", { hasPendingUserInput: true });
    const remoteWorkers = [{ environmentId: "host", remoteThreadId: "remote", state: "following" }];
    expect(
      aggregateProjectAttention({
        members: [{ ...member, remoteWorkers }],
        roots: [root],
        threads: [root],
      }),
    ).toMatchObject({ count: 1, complete: true });
    expect(
      aggregateProjectAttention({
        members: [{ ...member, remoteWorkers }],
        roots: [],
        threads: [],
      }),
    ).toMatchObject({ count: 0, complete: false });
  });
  it("counts an unloaded remote worker that waits on the person, once, with its machine (1863)", () => {
    const waiting = {
      environmentId: "host",
      remoteThreadId: "remote",
      state: "following",
      lastStatus: "waiting_on_you",
      title: "Fix the build",
      machineLabel: "m4",
    };
    const unloaded = aggregateProjectAttention({
      members: [{ ...member, remoteWorkers: [waiting] }],
      roots: [],
      threads: [],
    });
    expect(unloaded).toMatchObject({ count: 1, complete: true, label: "1 needs you" });
    expect(unloaded.remoteAsks).toEqual([
      {
        environmentId: "host",
        threadId: "remote",
        title: "Fix the build",
        machineLabel: "m4",
      },
    ]);
    // Loaded here, the thread itself is the row: the follower adds nothing.
    const root = thread("remote", { hasPendingUserInput: true });
    const loaded = aggregateProjectAttention({
      members: [{ ...member, remoteWorkers: [waiting] }],
      roots: [root],
      threads: [root],
    });
    expect(loaded).toMatchObject({ count: 1, complete: true });
    expect(loaded.remoteAsks).toBeUndefined();
    // Another app raises it: listed, not counted.
    expect(
      aggregateProjectAttention({
        members: [{ ...member, remoteWorkers: [waiting] }],
        roots: [],
        threads: [],
        raises: () => false,
      }),
    ).toMatchObject({ count: 0, elsewhere: 1 });
  });
  it("names the machine whose worker could not be read instead of partial (1863)", () => {
    const running = {
      environmentId: "host",
      remoteThreadId: "remote",
      state: "following",
      lastStatus: "running",
      machineLabel: "m4",
    };
    const asking = thread("local", { hasPendingUserInput: true });
    const result = aggregateProjectAttention({
      members: [{ ...member, remoteWorkers: [running] }],
      roots: [asking],
      threads: [asking],
    });
    expect(result).toMatchObject({
      count: 1,
      complete: false,
      unreadMachines: ["m4"],
      label: "1 needs you · m4 not fully read",
    });
    // Anything else missing keeps the plain word.
    expect(
      aggregateProjectAttention({
        members: [{ ...member, remoteWorkers: [running], remoteWorkersComplete: false }],
        roots: [asking],
        threads: [asking],
      }).label,
    ).toBe("1 needs you · partial");
  });
  it("leaves a remote worker loaded here under another project to that project's row (1863)", () => {
    const foreign = thread("remote", {
      projectId: "elsewhere" as never,
      hasPendingUserInput: true,
    });
    const result = aggregateProjectAttention({
      members: [
        {
          ...member,
          remoteWorkers: [
            {
              environmentId: foreign.environmentId,
              remoteThreadId: "remote",
              state: "following",
              lastStatus: "waiting_on_you",
              machineLabel: "m4",
            },
          ],
        },
      ],
      roots: [],
      threads: [foreign],
    });
    // Not counted here, and not claimed as read either.
    expect(result).toMatchObject({ count: 0, complete: false, unreadMachines: ["m4"] });
    expect(result.remoteAsks).toBeUndefined();
  });
  it("never counts a stopped row's last status, a stale member's, or one ask twice (1863)", () => {
    const waiting = {
      environmentId: "host",
      remoteThreadId: "remote",
      state: "following",
      lastStatus: "waiting_on_you",
      machineLabel: "m4",
    };
    const of = (members: AttentionMember[]) =>
      aggregateProjectAttention({ members, roots: [], threads: [] });
    const stopped = of([{ ...member, remoteWorkers: [{ ...waiting, state: "stopped" }] }]);
    expect(stopped).toMatchObject({ count: 0, complete: false });
    expect(stopped.remoteAsks).toBeUndefined();
    const stale = of([{ ...member, freshness: "cached", remoteWorkers: [waiting] }]);
    expect(stale).toMatchObject({ count: 0, complete: false });
    expect(stale.unreadMachines).toBeUndefined();
    const unreachable = of([{ ...member, remoteWorkers: [{ ...waiting, reachable: false }] }]);
    expect(unreachable).toMatchObject({ count: 0, complete: false, unreadMachines: ["m4"] });
    const twice = of([
      { ...member, remoteWorkers: [waiting] },
      {
        ...member,
        projectId: "other" as never,
        coordinatorThreadId: null,
        remoteWorkers: [waiting],
      },
    ]);
    expect(twice.count).toBe(1);
  });
  it.each([
    ["wake_pending", true],
    ["stopped", false],
  ] as const)("a %s worker leaves coverage complete: %s", (state, complete) => {
    expect(
      aggregateProjectAttention({
        members: [
          { ...member, remoteWorkers: [{ environmentId: "host", remoteThreadId: "r", state }] },
        ],
        roots: [],
        threads: [],
      }),
    ).toMatchObject({ complete });
  });
  it("names a coverage gap rather than calling all attention unavailable", () => {
    expect(
      aggregateProjectAttention({
        members: [{ ...member, remoteWorkersComplete: false }],
        roots: [],
        threads: [],
      }),
    ).toMatchObject({ complete: false, label: "Some threads could not be read" });
  });
  it("qualifies known actions while follower coverage is unavailable", () => {
    const root = thread("a", { hasPendingUserInput: true });
    expect(
      aggregateProjectAttention({
        members: [{ ...member, remoteWorkersComplete: false }],
        roots: [root],
        threads: [root],
      }),
    ).toMatchObject({ count: 1, complete: false, label: "1 needs you · partial" });
  });
});

describe("ownership and remote permissions", () => {
  it("does not hide caller-side remote permission loss behind an idle loaded alias", () => {
    const root = thread("remote");
    expect(
      aggregateProjectAttention({
        members: [
          {
            ...member,
            remoteWorkers: [
              { environmentId: "host", remoteThreadId: "remote", state: "paused_auth" },
            ],
          },
        ],
        roots: [root],
        threads: [root],
      }),
    ).toMatchObject({ complete: false, count: 0 });
  });
});

describe("dependency waiting is not user attention", () => {
  it.each(["Waiting for CI", "Waiting for review", "Waiting for subagents"])(
    "does not count or notify for %s",
    (reason) => {
      const root = thread("root", { reportedBlocker: reason });
      expect(classifyProjectActions(observeProjectThread(root))).toEqual([]);
      const result = aggregateProjectAttention({
        members: [member],
        roots: [root],
        threads: [root],
      });
      expect(result.count).toBe(0);
      expect(result.roots[0]?.waits).toEqual([reason]);
    },
  );
  it("keeps an explicit child approval visible while the parent waits for CI", () => {
    const root = thread("root", { reportedWait: "Waiting for CI" });
    const approval = child("child", "root", { hasPendingApprovals: true });
    const result = aggregateProjectAttention({
      members: [member],
      roots: [root],
      threads: [root, approval],
    });
    expect(result.count).toBe(1);
    expect(result.roots[0]?.actions).toMatchObject([{ reason: "approval", threadId: "child" }]);
  });
  it("does not let a subagent's wait hide that its root's run failed", () => {
    const root = thread("root", {
      runtime: { status: "failed" } as EnvironmentThreadShell["runtime"],
    });
    const waiting = child("child", "root", {
      runtime: { status: "waiting" } as EnvironmentThreadShell["runtime"],
    });
    const result = aggregateProjectAttention({
      members: [member],
      roots: [root],
      threads: [root, waiting],
    });
    expect(result.roots[0]?.waits).toEqual([]);
  });
  it("does not carry a dependency through root settlement", () => {
    const root = thread("root", { settledOverride: "settled", settledAt: "2026-10-27T00:00:00Z" });
    const waiting = child("child", "root", {
      runtime: { status: "waiting" } as EnvironmentThreadShell["runtime"],
    });
    const result = aggregateProjectAttention({
      members: [member],
      roots: [root],
      threads: [root, waiting],
    });
    expect(result.roots[0]?.waits).toEqual([]);
  });
});

it("only an actual answer settles all restored copies of that question", () => {
  const request = { id: "update-reopen:update-reopen-approval:question" };
  expect(answeredRuntimeRequestCopy(request, [{ id: "question", status: "cancelled" }])).toBe(
    false,
  );
  expect(
    answeredRuntimeRequestCopy(request, [
      { id: "question", status: "resolved", decision: "cancel" },
    ]),
  ).toBe(false);
  expect(
    answeredRuntimeRequestCopy(request, [
      { id: "other", status: "resolved", answers: { q1: "yes" } },
    ]),
  ).toBe(false);
  expect(
    answeredRuntimeRequestCopy(request, [
      { id: "update-reopen:question", status: "resolved", answers: { q1: "Accept both" } },
    ]),
  ).toBe(true);
});

it("a terminal child receipt cannot create a dependency from stale waiting runtime", () => {
  const root = thread("root");
  const finished = child("finished", "root", {
    runtime: { status: "waiting" } as never,
    source: {
      creationSource: "provider",
      nativeSubagentStatus: "completed",
      pendingRuntimeRequest: null,
    } as never,
  });
  const result = aggregateProjectAttention({
    members: [member],
    roots: [root],
    threads: [root, finished],
  });
  expect(result.roots[0]?.waits).toEqual([]);
  expect(result.working).toBe(0);
});

it("keeps a resolved parent out of working totals without changing a live descendant", () => {
  const root = thread("root", { settledOverride: "settled", ...active });
  const live = child("independent-child", "root", active);
  const result = aggregateProjectAttention({
    members: [member],
    roots: [root],
    threads: [root, live],
  });
  expect(result).toMatchObject({ count: 0, working: 0 });
  expect(result.roots[0]).toMatchObject({ working: false, actions: [] });
  expect(live.runtime?.status).toBe("running");
});

it.each(["queued", "starting", "running"] as const)(
  "drops only the acknowledged question when its thread becomes %s",
  (status) => {
    const coordinator = thread("coordinator", { hasPendingUserInput: true });
    const worker = thread("worker", { hasPendingUserInput: true });
    const count = (current: EnvironmentThreadShell) =>
      aggregateProjectAttention({
        members: [member],
        roots: [coordinator, current],
        threads: [coordinator, current],
      });
    expect(count(worker).count).toBe(2);
    // Starting work before the question resolves must retain the pending ask.
    expect(count({ ...worker, runtime: { status } as never }).count).toBe(2);
    const acknowledged = {
      ...worker,
      runtime: { status },
      source: { pendingRuntimeRequest: null },
    } as unknown as EnvironmentThreadShell;
    expect(count(acknowledged)).toMatchObject({ count: 1, working: 1 });
    expect(
      count(acknowledged)
        .roots.filter((root) => root.actions.length)
        .map((root) => root.thread.id),
    ).toEqual(["coordinator"]);
  },
);
describe("the raise rule", () => {
  it("counts only raised items, and keeps every row and its actions", () => {
    const mine = thread("mine", { reportedBlocker: "Ship it or wait?" });
    const theirs = thread("theirs", {
      reportedBlocker: "Rotate the key?",
      ownerMachineId: "desk",
    } as Partial<EnvironmentThreadShell>);
    const owners: string[] = [];
    const result = aggregateProjectAttention({
      members: [member],
      roots: [mine, theirs],
      threads: [mine, theirs],
      raises: (_thread, owner) => {
        owners.push(owner);
        return owner === "host";
      },
    });
    expect(owners.toSorted()).toEqual(["desk", "host"]);
    expect(result).toMatchObject({ count: 1, elsewhere: 1, label: "1 needs you" });
    expect(result.roots.map((root) => [root.thread.id, root.raised, root.actions.length])).toEqual([
      ["mine", true, 1],
      ["theirs", false, 1],
    ]);
  });

  it("names a remote worker's coordinator machine as its owner", () => {
    const coordinatorMember: AttentionMember = {
      ...member,
      remoteWorkers: [{ environmentId: "worker", remoteThreadId: "w1", state: "running" }],
    };
    const workerMember: AttentionMember = { ...member, environmentId: "worker" };
    const worker = thread("w1", {
      environmentId: "worker" as EnvironmentThreadShell["environmentId"],
      reportedBlocker: "Which branch?",
    });
    const result = aggregateProjectAttention({
      members: [coordinatorMember, workerMember],
      roots: [worker],
      threads: [worker],
      raises: (_thread, owner) => owner === "host",
    });
    expect(result.roots[0]).toMatchObject({ ownerMachineId: "host", raised: true });
    expect(result.count).toBe(1);
  });
});

// On November 18, 2026, one worker sat under Needs you for a reviewer's card
// two levels down, after the reviewer had ended and its lead had merged;
// another for a scope question its own subagent asked while still working.
describe("a worker's subagent question goes to its lead", () => {
  const at = (iso: string) => `2026-11-18T${iso}Z`;
  const ran = (startedAt: string, completedAt: string | null) =>
    ({
      latestRun: {
        runId: `run-${startedAt}`,
        status: completedAt === null ? "running" : "completed",
        requestedAt: at(startedAt),
        startedAt: at(startedAt),
        completedAt: completedAt === null ? null : at(completedAt),
      },
      runtime:
        completedAt === null ? ({ status: "running" } as EnvironmentThreadShell["runtime"]) : null,
    }) as Partial<EnvironmentThreadShell>;
  const asking = (
    id: string,
    parent: string,
    run: Partial<EnvironmentThreadShell>,
    kind = "user_input",
  ) =>
    child(id, parent, {
      ...run,
      hasPendingUserInput: kind === "user_input",
      source: {
        creationSource: "mcp",
        pendingRuntimeRequest: {
          id: kind === "user_input" ? `ask-user:${id}:q1` : `approval:${id}`,
          kind,
          createdAt: null,
        },
      },
    } as unknown as Partial<EnvironmentThreadShell>);
  const worker = (id: string, run: Partial<EnvironmentThreadShell> = {}) =>
    child(id, "project-coordinator:project", {
      ...run,
      source: { creationSource: "mcp", pendingRuntimeRequest: null },
    } as unknown as Partial<EnvironmentThreadShell>);
  const aggregate = (root: EnvironmentThreadShell, ...rest: EnvironmentThreadShell[]) =>
    aggregateProjectAttention({ members: [member], roots: [root], threads: [root, ...rest] });

  it("drops a card once the asker ended and its lead finished a later turn", () => {
    const skills = worker("skills", ran("13:47:29", "13:47:34"));
    const laneB = child("lane-b", "skills", ran("09:28:58", "09:37:50"));
    const review = asking("review", "lane-b", ran("09:19:22", "09:28:53"));
    const result = aggregate(skills, laneB, review);
    expect(result.count).toBe(0);
    expect(result.roots[0]).toMatchObject({ actions: [], waits: [] });
  });

  it("waits on a lead that is working after the asker ended", () => {
    const skills = worker("skills", ran("09:00:00", "09:10:00"));
    const laneB = child("lane-b", "skills", ran("09:00:05", null));
    const review = asking("review", "lane-b", ran("09:19:22", "09:28:53"));
    const result = aggregate(skills, laneB, review);
    expect(result.count).toBe(0);
    expect(result.roots[0]?.actions).toEqual([]);
  });

  it("asks the person when no lead works or has run since the asker ended", () => {
    const skills = worker("skills", ran("09:00:00", "09:10:00"));
    const laneB = child("lane-b", "skills", ran("09:00:05", "09:15:00"));
    const review = asking("review", "lane-b", ran("09:19:22", "09:28:53"));
    expect(aggregate(skills, laneB, review).count).toBe(1);
    // A lead that is gone or archived cannot answer either.
    expect(subagentQuestionWait(review, undefined)).toBeNull();
    const archived = child("lane-b", "skills", {
      ...ran("09:30:00", "09:40:00"),
      archivedAt: at("09:41:00"),
    } as Partial<EnvironmentThreadShell>);
    expect(subagentQuestionWait(review, archived)).toBeNull();
  });

  it("asks the person when the lead's turn since the asker ended failed", () => {
    const review = asking("review", "lane-b", ran("09:19:22", "09:28:53"));
    const finished = ran("09:30:00", "09:40:00");
    const failed = child("lane-b", "skills", {
      ...finished,
      latestRun: { ...finished.latestRun!, status: "failed" },
    } as Partial<EnvironmentThreadShell>);
    expect(subagentQuestionWait(review, failed)).toBeNull();
    expect(subagentQuestionWait(review, child("lane-b", "skills", finished))).toBe("settled");
  });

  it("keeps a working asker's question with its lead", () => {
    const onboarding = worker("onboarding", ran("14:25:05", "14:30:01"));
    const cli = asking("cli", "onboarding", ran("14:25:22", null));
    const result = aggregate(onboarding, cli);
    expect(result.count).toBe(0);
    expect(result.roots[0]?.actions).toEqual([]);
    expect(result.roots[0]).toMatchObject({ working: false, descendantWorking: true });
  });

  it("still asks the person when a coordinator's own worker asks", () => {
    const integrations = asking(
      "integrations",
      "project-coordinator:project",
      ran("14:37:25", "14:45:20"),
    );
    const result = aggregate(integrations);
    expect(result.count).toBe(1);
    expect(result.roots[0]?.actions).toMatchObject([{ threadId: "integrations", reason: "input" }]);
  });

  it("still asks the person when the coordinator goes by its own id", () => {
    // member.coordinatorThreadId is "coordinator", without the default prefix.
    const coordinator = thread("coordinator", ran("14:40:00", null));
    const integrations = asking("integrations", "coordinator", ran("14:37:25", "14:45:20"));
    expect(subagentQuestionWait(integrations, coordinator)).toBe("lead");
    expect(subagentQuestionWait(integrations, coordinator, "coordinator")).toBeNull();
    const result = aggregate(integrations, coordinator);
    expect(result.count).toBe(1);
    expect(result.roots[0]?.actions).toMatchObject([{ threadId: "integrations", reason: "input" }]);
  });

  it("still asks the person to approve a grandchild's command", () => {
    const skills = worker("skills", ran("13:47:29", "13:47:34"));
    const laneB = child("lane-b", "skills", ran("09:28:58", "09:37:50"));
    const review = asking("review", "lane-b", ran("09:19:22", null), "command");
    const result = aggregate(skills, laneB, review);
    expect(result.count).toBe(1);
    expect(result.roots[0]?.actions).toMatchObject([{ threadId: "review", reason: "approval" }]);
  });

  it("sends non-ask-user provider questions and unreadable-page cards on nested subagents to their lead", () => {
    const skills = worker("skills", ran("13:47:29", "13:47:34"));
    const laneB = child("lane-b", "skills", ran("09:28:58", "09:37:50"));
    const providerQuestion = child("provider-q", "lane-b", {
      ...ran("09:19:22", "09:28:53"),
      hasPendingUserInput: true,
      source: {
        creationSource: "mcp",
        pendingRuntimeRequest: {
          id: "provider-native-q:1",
          kind: "user_input",
          createdAt: null,
        },
      },
    } as unknown as Partial<EnvironmentThreadShell>);
    const unreadable = child("unreadable", "lane-b", {
      ...ran("09:38:00", "09:39:00"),
      hasPendingUserInput: true,
      source: {
        creationSource: "mcp",
        pendingRuntimeRequest: {
          id: "payment:v1:" + "a".repeat(64) + ":1",
          kind: "user_input",
          unreadablePage: true,
          createdAt: null,
        },
      },
    } as unknown as Partial<EnvironmentThreadShell>);
    const result = aggregate(skills, laneB, providerQuestion, unreadable);
    expect(result.count).toBe(0);
    expect(result.roots[0]?.actions).toEqual([]);
  });

  it("keeps real checkout payment, cloud-delete, and secret cards on nested subagents with the person", () => {
    const skills = worker("skills", ran("13:47:29", "13:47:34"));
    const laneB = child("lane-b", "skills", ran("09:28:58", "09:37:50"));
    for (const id of [
      "payment:v1:" + "b".repeat(64) + ":1",
      "cloud-delete:v1:1",
      "turn-item:secret-request:worker:key",
    ]) {
      const sub = child(`sub-${id.slice(0, 8)}`, "lane-b", {
        ...ran("09:19:22", "09:28:53"),
        hasPendingUserInput: true,
        source: {
          creationSource: "mcp",
          pendingRuntimeRequest: { id, kind: "user_input", createdAt: null },
        },
      } as unknown as Partial<EnvironmentThreadShell>);
      const result = aggregate(skills, laneB, sub);
      expect(result.count).toBe(1);
      expect(result.roots[0]?.actions).toMatchObject([{ threadId: sub.id, reason: "input" }]);
    }
  });

  it("suppresses proposed plans and advisor asks on nested subagents", () => {
    const skills = worker("skills", ran("13:47:29", "13:47:34"));
    const planner = child("planner", "skills", {
      ...ran("09:19:22", "09:28:53"),
      hasActionableProposedPlan: true,
    } as unknown as Partial<EnvironmentThreadShell>);
    const advisor = child("advisor-1", "project-coordinator:project", {
      ...ran("09:19:22", "09:28:53"),
      hasPendingUserInput: true,
      hasActionableProposedPlan: true,
      reportedBlocker: "Need your approval on this option",
      source: {
        creationSource: "mcp",
        purpose: "advisor",
        pendingRuntimeRequest: {
          id: "ask-user:advisor:1",
          kind: "user_input",
          createdAt: null,
        },
      },
    } as unknown as Partial<EnvironmentThreadShell>);
    const result = aggregate(skills, planner, advisor);
    expect(result.count).toBe(0);
    expect(result.roots[0]?.actions).toEqual([]);
  });

  it("keeps Background wait and excludes Needs me when a peer sends a sole no-blocker string", () => {
    const viralVideo = thread("mcp:a76f316a-0ef0-439d-928d-0171636051d6", {
      ...ran("21:25:00", "21:34:00"),
      reportedBlocker: "none requiring Anton’s action.",
      pendingBackgroundTasks: [{ taskId: "review-1924", kind: "subagent" }],
    } as unknown as Partial<EnvironmentThreadShell>);
    expect(threadBackgroundWait(viralVideo)).toBe("Waiting for subagents");
    expect(threadDependencyWait(viralVideo)).toBe("Waiting for subagents");
    expect(observeProjectThread(viralVideo, "live").requests).toEqual([]);
    expect(aggregate(viralVideo).count).toBe(0);

    const genuine = thread("mcp:a76f316a-genuine", {
      ...ran("21:25:00", "21:34:00"),
      reportedBlocker: "none requiring Anton’s action, except the signing key.",
      pendingBackgroundTasks: [{ taskId: "review-1924", kind: "subagent" }],
    } as unknown as Partial<EnvironmentThreadShell>);
    expect(threadBackgroundWait(genuine)).toBeNull();
    expect(observeProjectThread(genuine, "live").requests).toMatchObject([{ reason: "message" }]);
    expect(aggregate(genuine).count).toBe(1);
  });

  it("keeps background CI wait and excludes Needs you for Increment 1925 PR #1782 no-user-action report", () => {
    const inc1925 = thread("mcp:1925-pr-1782", {
      ...ran("21:40:00", "21:45:00"),
      reportedBlocker:
        "No user action needed. Merge and live verification remain pending. Continuous camera streaming and independent foreground control remain unsupported.",
      pendingBackgroundTasks: [
        {
          taskId: "pull-request-watch:github.com/anton-abyzov/persi#1782",
          description: "Watching pull request #1782",
          kind: "monitor",
        },
      ],
    } as unknown as Partial<EnvironmentThreadShell>);
    expect(threadBackgroundWait(inc1925)).toBe("Waiting for background work");
    expect(threadDependencyWait(inc1925)).toBe("Waiting for background work");
    expect(observeProjectThread(inc1925, "live").requests).toEqual([]);
    const attention = aggregate(inc1925);
    expect(attention.count).toBe(0);
    expect(attention.roots[0]?.actions).toEqual([]);
    expect(attention.roots[0]?.waits).toEqual(["Waiting for background work"]);

    const flattenedListBlocker = thread("mcp:1925-real-list-blocker", {
      ...ran("21:40:00", "21:45:00"),
      reportedBlocker: "None for now. On M5: approve the redirect URI.",
      pendingBackgroundTasks: [
        {
          taskId: "pull-request-watch:github.com/anton-abyzov/persi#1782",
          description: "Watching pull request #1782",
          kind: "monitor",
        },
      ],
    } as unknown as Partial<EnvironmentThreadShell>);
    expect(threadBackgroundWait(flattenedListBlocker)).toBeNull();
    expect(observeProjectThread(flattenedListBlocker, "live").requests).toMatchObject([
      { reason: "message" },
    ]);
    expect(aggregate(flattenedListBlocker).count).toBe(1);
  });
});
