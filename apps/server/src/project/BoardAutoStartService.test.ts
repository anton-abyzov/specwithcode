// @effect-diagnostics nodeBuiltinImport:off - Uses temp fs fixture for launch binding test.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { it } from "@effect/vitest";
import {
  DEFAULT_PROJECT_WORKSPACE_SETTINGS,
  IsoDateTime,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type CommandId,
  type ModelSelection,
  type ProjectBoardCard,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import { afterEach, describe, expect, vi } from "vite-plus/test";

import {
  BoardAutoStartLaunchError,
  clearBoardAutoStartQueuedReasons,
  getBoardAutoStartQueuedReasons,
  hasWorkerLaunchRoom,
  isAutoStartEligibleCard,
  makeBoardAutoStartRunner,
  readBoundIncrementId,
  type BoardAutoStartDeps,
  type BoardAutoStartProject,
} from "./BoardAutoStartService.ts";
import { specweaveStudioThreadBindingPath } from "./ThreadIncrementProgress.ts";

const PROJECT_A = ProjectId.make("proj-a");
const PROJECT_B = ProjectId.make("proj-b");
const NOW = Date.parse("2026-12-18T12:00:00.000Z");

const MODEL: ModelSelection = {
  instanceId: ProviderInstanceId.make("claude-default"),
  model: "claude-sonnet-4-6",
};

function makeProject(overrides: Partial<BoardAutoStartProject> = {}): BoardAutoStartProject {
  return {
    id: PROJECT_A,
    title: "Project A",
    workspaceRoot: "/tmp/proj-a",
    defaultModelSelection: MODEL,
    defaultThreadEnvMode: "local",
    workspaceSettings: null,
    autoPull: false,
    faviconPath: null,
    projectIcon: null,
    scripts: [],
    createdAt: IsoDateTime.make("2026-12-01T00:00:00.000Z"),
    updatedAt: IsoDateTime.make("2026-12-18T00:00:00.000Z"),
    ...overrides,
  };
}

function makeCard(overrides: Partial<ProjectBoardCard> = {}): ProjectBoardCard {
  return {
    incrementId: "1943-ready-feature",
    title: "Ready feature",
    kind: "engineering",
    workKind: "feature",
    status: "planned",
    column: "planned",
    tasks: { total: 3, done: 0, active: 0, finished: 0 },
    blocked: false,
    paused: false,
    pausedReason: null,
    blockedTasks: 0,
    blockers: [],
    waitState: "ready",
    waitReason: "Authorized and ready to start",
    authorized: true,
    updatedAt: "2026-12-18T11:00:00.000Z",
    ledgerAt: null,
    hasTaskEvents: false,
    pullRequests: [],
    specPath: "/tmp/proj-a/.specweave/increments/1943-ready-feature/spec.md",
    ...overrides,
  };
}

function makeDeps(overrides: Partial<BoardAutoStartDeps> = {}): BoardAutoStartDeps {
  return {
    listProjects: () => Effect.succeed([makeProject()]),
    isCoordinatorActive: () => Effect.succeed(true),
    checkWakeGate: () => Effect.succeed(null),
    withProjectLock: (_projectId, effect) => effect,
    readBoard: () => Effect.succeed([]),
    queryLiveExecution: () =>
      Effect.succeed({
        globalActiveWorkers: 0,
        projectActiveWorkers: new Map(),
        linkedActiveIncrements: new Set(),
      }),
    resolveWorkerModel: () => Effect.succeed({ selection: MODEL, fallbackFrom: null }),
    launchWorker: ({ card }) =>
      Effect.succeed({ threadId: ThreadId.make(`thread:${card.incrementId}`) }),
    markActive: () => Effect.succeed({ ok: true, status: "active", column: "active" }),
    nowMs: () => Effect.succeed(NOW),
    ...overrides,
  };
}

afterEach(() => {
  clearBoardAutoStartQueuedReasons();
});

describe("BoardAutoStartService", () => {
  it.effect(
    "launches ready authorized planned increments and marks Active ONLY after launch succeeds",
    () =>
      Effect.gen(function* () {
        const order: string[] = [];
        const deps = makeDeps({
          readBoard: () => Effect.succeed([makeCard({ incrementId: "1943-ready" })]),
          launchWorker: ({ card }) =>
            Effect.sync(() => {
              order.push(`launch:${card.incrementId}`);
              return { threadId: ThreadId.make("thread:1943-ready") };
            }),
          markActive: (_root, incrementId) =>
            Effect.sync(() => {
              order.push(`markActive:${incrementId}`);
              return { ok: true as const, status: "active", column: "active" as const };
            }),
        });

        const runner = makeBoardAutoStartRunner(deps);
        const result = yield* runner.sweepOnce;

        expect(order).toEqual(["launch:1943-ready", "markActive:1943-ready"]);
        expect(result.launched).toEqual([
          {
            projectId: PROJECT_A,
            incrementId: "1943-ready",
            threadId: ThreadId.make("thread:1943-ready"),
            markedActive: true,
          },
        ]);
      }),
  );

  it.effect(
    "never marks Active when worker launch fails and applies exponential retry backoff",
    () =>
      Effect.gen(function* () {
        let now = NOW;
        const markActive = vi.fn(() =>
          Effect.succeed({ ok: true as const, status: "active", column: "active" as const }),
        );
        const launchWorker = vi.fn(() =>
          Effect.fail(new BoardAutoStartLaunchError({ message: "provider unavailable" })),
        );

        const runner = makeBoardAutoStartRunner(
          makeDeps({
            readBoard: () => Effect.succeed([makeCard({ incrementId: "1944-fail" })]),
            launchWorker,
            markActive,
            nowMs: () => Effect.succeed(now),
          }),
          { initialBackoffMs: 30_000, maxBackoffMs: 120_000 },
        );

        const first = yield* runner.sweepOnce;
        expect(first.launched).toHaveLength(0);
        expect(markActive).not.toHaveBeenCalled();
        expect(launchWorker).toHaveBeenCalledTimes(1);

        // 10s later: still in backoff -> queued, no second launch attempt.
        now += 10_000;
        const second = yield* runner.sweepOnce;
        expect(launchWorker).toHaveBeenCalledTimes(1);
        expect(second.queued[0]?.incrementId).toBe("1944-fail");
        expect(getBoardAutoStartQueuedReasons(PROJECT_A)?.get("1944-fail")).toContain(
          "Retry backoff",
        );

        // After 30s: retry allowed.
        now += 25_000;
        yield* runner.sweepOnce;
        expect(launchWorker).toHaveBeenCalledTimes(2);
        expect(markActive).not.toHaveBeenCalled();
      }),
  );

  it.effect(
    "applies backoff when markActive fails after launch so a duplicate worker storm cannot occur",
    () =>
      Effect.gen(function* () {
        let now = NOW;
        const launchWorker = vi.fn(() =>
          Effect.succeed({ threadId: ThreadId.make("thread:1949-mark-fail") }),
        );
        const runner = makeBoardAutoStartRunner(
          makeDeps({
            readBoard: () => Effect.succeed([makeCard({ incrementId: "1949-mark-fail" })]),
            launchWorker,
            markActive: () =>
              Effect.succeed({
                ok: false as const,
                code: "invalid" as const,
                detail: "checkout busy",
              }),
            nowMs: () => Effect.succeed(now),
          }),
          { initialBackoffMs: 30_000 },
        );

        const first = yield* runner.sweepOnce;
        expect(first.launched).toHaveLength(1);
        expect(first.launched[0]?.markedActive).toBe(false);
        expect(launchWorker).toHaveBeenCalledTimes(1);

        // Next 15s tick: held in backoff instead of spawning a second worker.
        now += 15_000;
        const second = yield* runner.sweepOnce;
        expect(second.launched).toHaveLength(0);
        expect(launchWorker).toHaveBeenCalledTimes(1);
        expect(second.queued[0]?.incrementId).toBe("1949-mark-fail");
      }),
  );

  it.effect("generates unique restart-safe commandIds across separate runner instances", () =>
    Effect.gen(function* () {
      const commandIds: CommandId[] = [];
      const makeTestDeps = () =>
        makeDeps({
          readBoard: () => Effect.succeed([makeCard({ incrementId: "1951-restart" })]),
          launchWorker: ({ commandId }) =>
            Effect.sync(() => {
              commandIds.push(commandId);
              return { threadId: ThreadId.make(`thread:${commandIds.length}`) };
            }),
        });

      const runnerBeforeRestart = makeBoardAutoStartRunner(makeTestDeps());
      const runnerAfterRestart = makeBoardAutoStartRunner(makeTestDeps());

      yield* runnerBeforeRestart.sweepOnce;
      yield* runnerAfterRestart.sweepOnce;

      expect(commandIds).toHaveLength(2);
      expect(commandIds[0]).not.toBe(commandIds[1]);
    }),
  );

  it.effect(
    "never auto-starts unconfirmed legacy, proposal, plan-only, stopped, scheduled, approval, blocked, incomplete, parked, readyToPost, or remote cards",
    () =>
      Effect.gen(function* () {
        const blockedCards: ProjectBoardCard[] = [
          makeCard({
            incrementId: "0001-unconfirmed",
            authorized: undefined,
            waitState: "unconfirmed",
          }),
          makeCard({ incrementId: "0002-proposal", authorized: false, waitState: "proposal" }),
          makeCard({ incrementId: "0003-plan-only", waitState: "plan-only" }),
          makeCard({ incrementId: "0004-stopped", waitState: "stopped" }),
          makeCard({
            incrementId: "0005-scheduled",
            shelf: "scheduled",
            waitState: "scheduled",
            scheduledFor: "2026-12-20T09:00:00.000Z",
          }),
          makeCard({ incrementId: "0006-approval", waitState: "approval" }),
          makeCard({ incrementId: "0007-blocked", waitState: "blocked", blocked: true }),
          makeCard({
            incrementId: "0008-incomplete",
            waitState: "incomplete-spec",
            tasks: { total: 0, done: 0, active: 0, finished: 0 },
          }),
          makeCard({ incrementId: "0009-parked", status: "paused", shelf: "parked" }),
          makeCard({ incrementId: "0010-needs-fix", status: "paused", shelf: "needsFix" }),
          makeCard({ incrementId: "0011-ready-to-post", readyToPost: true }),
          makeCard({
            incrementId: "0012-remote-only",
            source: { kind: "remote", name: "origin/main" },
          }),
        ];

        for (const card of blockedCards) {
          expect(isAutoStartEligibleCard(card)).toBe(false);
        }

        const launchWorker = vi.fn(() =>
          Effect.succeed({ threadId: ThreadId.make("thread:unexpected") }),
        );
        const runner = makeBoardAutoStartRunner(
          makeDeps({
            readBoard: () => Effect.succeed(blockedCards),
            launchWorker,
          }),
        );
        const result = yield* runner.sweepOnce;
        expect(result.launched).toHaveLength(0);
        expect(launchWorker).not.toHaveBeenCalled();
      }),
  );

  it.effect("deduplicates against live linked threads and active task claims", () =>
    Effect.gen(function* () {
      const launchWorker = vi.fn(() =>
        Effect.succeed({ threadId: ThreadId.make("thread:unexpected") }),
      );
      const runner = makeBoardAutoStartRunner(
        makeDeps({
          readBoard: () =>
            Effect.succeed([
              makeCard({ incrementId: "1945-linked" }),
              makeCard({
                incrementId: "1946-active-task",
                tasks: { total: 2, done: 0, active: 1, finished: 0 },
              }),
            ]),
          queryLiveExecution: () =>
            Effect.succeed({
              globalActiveWorkers: 1,
              projectActiveWorkers: new Map([[PROJECT_A, 1]]),
              linkedActiveIncrements: new Set([`${PROJECT_A}:1945-linked`]),
            }),
          launchWorker,
        }),
      );

      const result = yield* runner.sweepOnce;
      expect(result.launched).toHaveLength(0);
      expect(launchWorker).not.toHaveBeenCalled();
      expect(result.skipped).toContainEqual({
        projectId: PROJECT_A,
        incrementId: "1945-linked",
        reason: "already-running-or-linked",
      });
    }),
  );

  it.effect(
    "enforces oldest-first pacing, per-project caps, global caps, and provider room, surfacing queued reasons",
    () =>
      Effect.gen(function* () {
        const launchedIds: string[] = [];
        const runner = makeBoardAutoStartRunner(
          makeDeps({
            listProjects: () =>
              Effect.succeed([
                makeProject({ id: PROJECT_A, workspaceRoot: "/tmp/a" }),
                makeProject({ id: PROJECT_B, workspaceRoot: "/tmp/b" }),
              ]),
            readBoard: (root) =>
              Effect.succeed(
                root === "/tmp/a"
                  ? [
                      makeCard({ incrementId: "1950-newer" }),
                      makeCard({ incrementId: "1940-older" }),
                    ]
                  : [makeCard({ incrementId: "1960-proj-b" })],
              ),
            queryLiveExecution: () =>
              Effect.succeed({
                globalActiveWorkers: 1,
                projectActiveWorkers: new Map([
                  [PROJECT_A, 0],
                  [PROJECT_B, 1],
                ]),
                linkedActiveIncrements: new Set(),
              }),
            launchWorker: ({ card }) =>
              Effect.sync(() => {
                launchedIds.push(card.incrementId);
                return { threadId: ThreadId.make(`thread:${card.incrementId}`) };
              }),
          }),
          {
            maxGlobalConcurrentWorkers: 2,
            maxProjectConcurrentWorkers: 1,
            maxLaunchesPerProjectPerTick: 1,
          },
        );

        const result = yield* runner.sweepOnce;
        // Project A launches oldest first (1940-older), queues 1950-newer due to project/tick limit.
        // Global active reaches 2/2, so Project B's 1960-proj-b is queued due to global limit.
        expect(launchedIds).toEqual(["1940-older"]);
        expect(result.queued.map((q) => q.incrementId)).toEqual(["1950-newer", "1960-proj-b"]);
        expect(getBoardAutoStartQueuedReasons(PROJECT_A)?.get("1950-newer")).toBeTruthy();
        expect(getBoardAutoStartQueuedReasons(PROJECT_B)?.get("1960-proj-b")).toContain(
          "Global worker limit",
        );

        // When no worker provider has room, holds in queued state without launching.
        const noRoomLaunch = vi.fn(() => Effect.succeed({ threadId: ThreadId.make("thread:x") }));
        const noRoomRunner = makeBoardAutoStartRunner(
          makeDeps({
            readBoard: () => Effect.succeed([makeCard({ incrementId: "1970-no-room" })]),
            resolveWorkerModel: () => Effect.succeed(null),
            launchWorker: noRoomLaunch,
          }),
        );
        const noRoomResult = yield* noRoomRunner.sweepOnce;
        expect(noRoomLaunch).not.toHaveBeenCalled();
        expect(noRoomResult.queued[0]).toEqual({
          projectId: PROJECT_A,
          incrementId: "1970-no-room",
          reason: "No worker provider has room right now",
        });
      }),
  );

  it.effect(
    "respects paused/archived projects, inactive coordinator role, and wake gate fences",
    () =>
      Effect.gen(function* () {
        const launchWorker = vi.fn(() => Effect.succeed({ threadId: ThreadId.make("thread:x") }));

        const pausedRunner = makeBoardAutoStartRunner(
          makeDeps({
            listProjects: () =>
              Effect.succeed([
                makeProject({
                  workspaceSettings: { ...DEFAULT_PROJECT_WORKSPACE_SETTINGS, paused: true },
                }),
              ]),
            readBoard: () => Effect.succeed([makeCard()]),
            launchWorker,
          }),
        );
        expect((yield* pausedRunner.sweepOnce).launched).toHaveLength(0);

        const standbyRunner = makeBoardAutoStartRunner(
          makeDeps({
            isCoordinatorActive: () => Effect.succeed(false),
            readBoard: () => Effect.succeed([makeCard()]),
            launchWorker,
          }),
        );
        expect((yield* standbyRunner.sweepOnce).launched).toHaveLength(0);

        const fencedRunner = makeBoardAutoStartRunner(
          makeDeps({
            checkWakeGate: () => Effect.succeed("Waiting for standby lease confirmation"),
            readBoard: () => Effect.succeed([makeCard()]),
            launchWorker,
          }),
        );
        expect((yield* fencedRunner.sweepOnce).launched).toHaveLength(0);
        expect(launchWorker).not.toHaveBeenCalled();
      }),
  );

  it("treats no-room, waits-for-reset, and preferred-resets-soon as having no launch room", () => {
    expect(hasWorkerLaunchRoom("no-room")).toBe(false);
    expect(hasWorkerLaunchRoom("waits-for-reset")).toBe(false);
    expect(hasWorkerLaunchRoom("preferred-resets-soon")).toBe(false);
    expect(hasWorkerLaunchRoom("preferred")).toBe(true);
    expect(hasWorkerLaunchRoom("fallback")).toBe(true);
    expect(hasWorkerLaunchRoom("coordinator")).toBe(true);
    expect(hasWorkerLaunchRoom("same-model")).toBe(true);
  });

  it("reads increment ids seeded in ThreadLaunchService disk binding files", async () => {
    const home = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "board-autostart-binding-"));
    try {
      const threadId = "thread:launched-worker";
      const file = specweaveStudioThreadBindingPath(threadId, home);
      await NodeFSP.mkdir(NodePath.dirname(file), { recursive: true });
      await NodeFSP.writeFile(
        file,
        JSON.stringify({ incrementId: "1943-board-scroll-lifecycle-autostart" }),
      );
      expect(await readBoundIncrementId(threadId, home)).toBe(
        "1943-board-scroll-lifecycle-autostart",
      );
      expect(await readBoundIncrementId("thread:missing", home)).toBeNull();
    } finally {
      await NodeFSP.rm(home, { recursive: true, force: true });
    }
  });
});
