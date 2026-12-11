import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentThreadShell } from "./models.ts";
import {
  threadDelegationState,
  threadDelegationWords,
  type ThreadDelegationState,
} from "./threadDelegation.ts";

const NOW = Date.parse("2026-12-10T17:00:00.000Z");
const minutesAgo = (minutes: number) =>
  DateTime.formatIso(DateTime.makeUnsafe(NOW - minutes * 60_000));

type Extra = Partial<Record<keyof EnvironmentThreadShell, unknown>>;

function shell(id: string, parent: string | null, extra: Extra = {}): EnvironmentThreadShell {
  return {
    environmentId: "env",
    id,
    projectId: "p1",
    title: id,
    deletedAt: null,
    archivedAt: null,
    settledOverride: null,
    updatedAt: minutesAgo(1),
    lineage: {
      parentThreadId: parent,
      relationshipToParent: parent === null ? null : "subagent",
      rootThreadId: null,
    },
    runtime: null,
    latestRun: null,
    pendingBackgroundTasks: [],
    ...extra,
  } as unknown as EnvironmentThreadShell;
}

const running = (activityMinutesAgo = 1) => ({
  runtime: { status: "running", activeRunId: "r" },
  activeRunActivityAt: minutesAgo(activityMinutesAgo),
  // Nothing in flight: ten quiet minutes make the run stalled.
  activeWork: null,
});
const ran = (startedMinutesAgo: number, endedMinutesAgo: number | null, status = "completed") => ({
  latestRun: {
    runId: `run-${startedMinutesAgo}`,
    status,
    requestedAt: minutesAgo(startedMinutesAgo),
    startedAt: minutesAgo(startedMinutesAgo),
    completedAt: endedMinutesAgo === null ? null : minutesAgo(endedMinutesAgo),
    assistantMessageId: null,
  },
});

function delegation(
  parent: EnvironmentThreadShell,
  others: readonly EnvironmentThreadShell[],
  unreachable?: ReadonlySet<string>,
): ThreadDelegationState {
  const childrenOf = (id: string) => others.filter((t) => t.lineage.parentThreadId === id);
  return threadDelegationState({ parent, childrenOf, unreachable, nowMs: NOW });
}
const wordsOf = (parent: EnvironmentThreadShell, others: readonly EnvironmentThreadShell[]) =>
  threadDelegationWords(parent, delegation(parent, others))?.label ?? null;

describe("what a thread whose own run is over waits on", () => {
  const idleParent = shell("parent", null, ran(120, 90));

  it("counts a direct child once for a grandchild at work (the reported case)", () => {
    const c1 = shell("C1", "parent", ran(100, 95));
    const c3 = shell("C3", "parent", ran(100, 95));
    const review = shell("review", "C3", running());
    const state = delegation(idleParent, [c1, c3, review]);
    expect(state.working).toEqual([{ threadId: "C3", title: "C3" }]);
    expect(threadDelegationWords(idleParent, state)).toMatchObject({
      kind: "waiting",
      label: "Waiting on 1 thread",
      names: "C3",
    });
  });

  it("says how many direct children are at work", () => {
    const a = shell("A", "parent", running());
    const b = shell("B", "parent", running());
    expect(wordsOf(idleParent, [a, b])).toBe("Waiting on 2 threads");
  });

  it("says nothing while the thread's own run is active", () => {
    const busy = shell("parent", null, { ...running(), ...ran(5, null, "running") });
    const child = shell("A", "parent", running());
    expect(delegation(busy, [child]).working).toHaveLength(1);
    expect(wordsOf(busy, [child])).toBeNull();
  });

  it("counts a child whose heartbeat stopped as stalled, not at work", () => {
    const quiet = shell("Data folder retention", "parent", running(45));
    const state = delegation(idleParent, [quiet]);
    expect(state.working).toEqual([]);
    expect(threadDelegationWords(idleParent, state)?.label).toBe("Stalled: Data folder retention");
  });

  it("does not count a child waiting on the person as at work or stalled", () => {
    const asking = shell("asking", "parent", {
      ...running(45),
      hasPendingUserInput: true,
    });
    expect(delegation(idleParent, [asking])).toEqual({ working: [], stalled: [], unread: [] });
  });

  it("names a child that lost its background work to an update", () => {
    const lost = shell("Data folder retention", "parent", {
      ...ran(100, 95, "interrupted"),
      lostBackgroundWork: ["workflow retention-sweep"],
    });
    expect(wordsOf(idleParent, [lost])).toBe("Stalled: Data folder retention");
    expect(
      wordsOf(idleParent, [lost, shell("other", "parent", { lostBackgroundWork: ["x"] })]),
    ).toBe("2 threads stalled");
  });

  it("says what the thread itself lost, trimmed", () => {
    const own = shell("own", null, {
      ...ran(30, 20),
      lostBackgroundWork: [`workflow ${"a".repeat(80)}`],
    });
    const label = wordsOf(own, []);
    expect(label?.startsWith("Stalled: lost workflow aaa")).toBe(true);
    expect(label?.endsWith("…")).toBe(true);
    expect(label!.length).toBeLessThanOrEqual("Stalled: lost ".length + 60);
  });

  it("reads a child that finished after the parent's last run ended as a result not read", () => {
    const done = shell("Persi per/si wordmark", "parent", ran(100, 60));
    expect(wordsOf(idleParent, [done])).toBe("Result not read: Persi per/si wordmark");
    // Finished before the parent's last run began: the parent read it.
    expect(wordsOf(idleParent, [shell("old", "parent", ran(200, 150))])).toBeNull();
    // Resolved: the person dealt with it.
    expect(
      wordsOf(idleParent, [shell("x", "parent", { ...ran(100, 60), settledOverride: "settled" })]),
    ).toBeNull();
    // The parent is running again: it is reading it now.
    const busy = shell("parent", null, { ...running(), ...ran(10, null, "running") });
    expect(wordsOf(busy, [done])).toBeNull();
    // A parent that never ran has nothing to compare against.
    expect(wordsOf(shell("parent", null), [done])).toBeNull();
  });

  it("does not flag a result the parent read inside its own run", () => {
    // delegate_task with mode=wait: the review ends at 10:05 inside a parent run 10:00-10:06.
    const parent = shell("parent", null, ran(66, 60));
    const review = shell("Review X", "parent", ran(65, 61));
    expect(wordsOf(parent, [review])).toBeNull();
    // A completion steered into the live turn: ended one minute before the parent's turn.
    const steered = shell("steered", "parent", ran(80, 61, "failed"));
    expect(wordsOf(parent, [steered])).toBeNull();
    // A later result is still unread.
    expect(wordsOf(parent, [shell("later", "parent", ran(65, 30))])).toBe("Result not read: later");
  });

  it("does not flag a child that was cancelled: there is no result to read", () => {
    const cancelled = shell("cancelled", "parent", ran(100, 60, "cancelled"));
    expect(wordsOf(idleParent, [cancelled])).toBeNull();
    // Stop on a running child ends its run interrupted, not cancelled.
    const stopped = shell("stopped", "parent", ran(100, 60, "interrupted"));
    expect(wordsOf(idleParent, [stopped])).toBeNull();
  });

  it("reads a child on an unreachable host as unknown, never at work, stalled or unread", () => {
    const away = new Set(["env"]);
    const child = shell("A", "parent", { ...running(45), executionMachineId: "m3" });
    expect(delegation(idleParent, [child], new Set(["m3"]))).toEqual({
      working: [],
      stalled: [],
      unread: [],
    });
    expect(delegation(idleParent, [shell("B", "parent", running())], away).working).toEqual([]);
  });
});
