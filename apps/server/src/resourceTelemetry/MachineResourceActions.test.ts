import { afterEach, describe, expect, it, vi } from "@effect/vitest";
import type {
  MachineResourceActionInput,
  MachineResourceOwner,
  ProjectId,
  ThreadId,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ThreadManagementService } from "../orchestration-v2/ThreadManagementService.ts";
import * as PreviewManager from "../preview/Manager.ts";
import * as PreviewProcessOwners from "../preview/PreviewProcessOwners.ts";
import * as TerminalManager from "../terminal/Manager.ts";
import * as MachineResourceActions from "./MachineResourceActions.ts";
import type { MachineResourcesModel } from "./MachineResourceModel.ts";
import * as MachineResources from "./MachineResources.ts";

const owner = (
  id: string,
  fields: Partial<MachineResourceOwner> & Pick<MachineResourceOwner, "kind">,
): MachineResourceOwner => ({
  id,
  label: id,
  actionRevision: "target-1",
  cpuCores: 1,
  memoryBytes: 1,
  processCount: 1,
  flags: [],
  actions: [],
  ...fields,
});

const model: MachineResourcesModel = {
  readAtMs: 0,
  intervalMs: 2_000,
  memoryMetric: "footprint",
  hasInterval: true,
  totals: {
    cpuCount: 8,
    cpuCoresBusy: 5,
    memoryTotalBytes: 10,
    memoryUsedBytes: 5,
    byKind: {
      thread: { cpuCores: 2, memoryBytes: 2 },
      persi: { cpuCores: 1, memoryBytes: 1 },
      app: { cpuCores: 1, memoryBytes: 1 },
      system: { cpuCores: 1, memoryBytes: 1 },
    },
  },
  owners: [
    owner("thread:t-1", {
      kind: "thread",
      threadId: "t-1" as ThreadId,
      projectId: "p-1" as ProjectId,
      threadWorking: true,
      activeRunId: "run-1" as never,
      actions: ["open-thread", "stop-thread", "close-preview", "pause-preview", "close-terminal"],
    }),
    owner("preview-shared:400", {
      kind: "thread",
      shared: true,
      sharedThreadIds: ["t-1" as ThreadId, "t-2" as ThreadId],
      actions: [],
    }),
    // Its only tab runs in the shared browser, so it has no process of its own.
    owner("thread:t-2", {
      kind: "thread",
      threadId: "t-2" as ThreadId,
      projectId: "p-1" as ProjectId,
      threadWorking: false,
      cpuCores: 0,
      memoryBytes: 0,
      processCount: 0,
      actions: ["open-thread", "close-preview", "resume-preview"],
    }),
    owner("persi", { kind: "persi" }),
    owner("app:Google Chrome", { kind: "app" }),
    owner("system", { kind: "system" }),
  ],
  processes: [],
  hotOwnerId: undefined,
  ownerTabs: new Map([
    [
      "thread:t-1",
      [
        { threadId: "t-1", tabId: "tab-1", paused: false, hasViewer: false },
        { threadId: "t-1", tabId: "tab-a", paused: false, hasViewer: true },
      ],
    ],
    ["thread:t-2", [{ threadId: "t-2", tabId: "tab-b", paused: true, hasViewer: false }]],
    [
      "preview-shared:400",
      [
        { threadId: "t-1", tabId: "tab-a", paused: false, hasViewer: true },
        { threadId: "t-2", tabId: "tab-b", paused: true, hasViewer: false },
      ],
    ],
  ]),
  ownerTerminals: new Map([["thread:t-1", ["term-1"]]]),
};

function harness() {
  const calls: Array<readonly [string, unknown]> = [];
  const record = (name: string) => (input: unknown) =>
    Effect.sync(() => {
      calls.push([name, input]);
    });
  const layer = MachineResourceActions.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(
          MachineResources.MachineResources,
          MachineResources.MachineResources.of({
            subscribe: () => {
              throw new Error("not used");
            },
            current: Effect.succeed(model),
          }),
        ),
        Layer.succeed(PreviewManager.PreviewManager, {
          close: record("preview.close"),
        } as unknown as PreviewManager.PreviewManager["Service"]),
        Layer.succeed(
          PreviewProcessOwners.PreviewProcessOwners,
          PreviewProcessOwners.PreviewProcessOwners.of({
            previewRoots: Effect.succeed([]),
            pause: (input) => record("preview.pause")(input).pipe(Effect.as({ tabIds: ["tab-1"] })),
            resume: (input) =>
              record("preview.resume")(input).pipe(Effect.as({ tabIds: ["tab-b"] })),
          }),
        ),
        Layer.succeed(TerminalManager.TerminalManager, {
          close: record("terminal.close"),
        } as unknown as TerminalManager.TerminalManager["Service"]),
        Layer.succeed(ThreadManagementService, {
          interruptThread: (input: unknown) =>
            record("thread.interrupt")(input).pipe(
              Effect.as({ type: "interrupt_requested" as const }),
            ),
        } as unknown as ThreadManagementService["Service"]),
      ),
    ),
  );
  const run = (input: MachineResourceActionInput) =>
    Effect.gen(function* () {
      const actions = yield* MachineResourceActions.MachineResourceActions;
      return yield* actions.runAction({ actionRevision: "target-1", ...input });
    }).pipe(Effect.provide(layer));
  return { calls, run };
}

describe("MachineResourceActions (AC-12, AC-15)", () => {
  const kill = vi.spyOn(process, "kill");
  afterEach(() => {
    expect(kill).not.toHaveBeenCalled();
  });

  it.effect.each([
    { name: "the Persi app", ownerId: "persi" },
    { name: "another app", ownerId: "app:Google Chrome" },
    { name: "macOS and other users", ownerId: "system" },
  ])("refuses $name, whatever the action", ({ ownerId }) => {
    const { calls, run } = harness();
    return Effect.gen(function* () {
      for (const action of ["stop-thread", "close-preview", "close-terminal"] as const) {
        const result = yield* run({ ownerId, action });
        expect(result.ok).toBe(false);
        expect(result.message).toMatch(/Persi stops only work it started for a thread/);
      }
      expect(calls).toEqual([]);
    });
  });

  it.effect("refuses an owner that is gone and an action the owner does not offer now", () => {
    const { calls, run } = harness();
    return Effect.gen(function* () {
      expect(yield* run({ ownerId: "thread:t-9", action: "stop-thread" })).toEqual({
        ok: false,
        message: "That work is no longer running on this machine.",
      });
      expect((yield* run({ ownerId: "thread:t-1", action: "resume-preview" })).ok).toBe(false);
      expect(
        (yield* run({ ownerId: "thread:t-1", action: "close-terminal", terminalId: "term-9" })).ok,
      ).toBe(false);
      expect(
        (yield* run({ ownerId: "thread:t-1", action: "close-preview", previewTabId: "tab-9" })).ok,
      ).toBe(false);
      // The shared browser offers no action; each thread's own owner does.
      for (const previewTabId of [undefined, "tab-b"]) {
        expect(
          (yield* run({
            ownerId: "preview-shared:400",
            action: "close-preview",
            ...(previewTabId === undefined ? {} : { previewTabId }),
          })).ok,
        ).toBe(false);
      }
      // A thread owner acts only on its own tabs.
      expect(
        (yield* run({ ownerId: "thread:t-1", action: "close-preview", previewTabId: "tab-b" })).ok,
      ).toBe(false);
      expect(calls).toEqual([]);
    });
  });

  it.effect("refuses stale confirmations even when the owner and terminal IDs are reused", () => {
    const { calls, run } = harness();
    return Effect.gen(function* () {
      for (const action of [
        "stop-thread",
        "close-preview",
        "pause-preview",
        "close-terminal",
      ] as const) {
        expect(
          (yield* run({
            ownerId: "thread:t-1",
            terminalId: "term-1",
            action,
            actionRevision: "earlier",
          })).ok,
        ).toBe(false);
      }
      expect(calls).toEqual([]);
    });
  });

  it.effect("routes each action to the service that already does it, with the owner's ids", () => {
    const { calls, run } = harness();
    return Effect.gen(function* () {
      const results = [
        yield* run({ ownerId: "thread:t-1", action: "close-preview" }),
        yield* run({ ownerId: "thread:t-1", action: "close-preview", previewTabId: "tab-1" }),
        yield* run({ ownerId: "thread:t-2", action: "close-preview" }),
        yield* run({ ownerId: "thread:t-1", action: "pause-preview" }),
        yield* run({ ownerId: "thread:t-2", action: "resume-preview" }),
        yield* run({ ownerId: "thread:t-1", action: "stop-thread" }),
        yield* run({ ownerId: "thread:t-1", action: "close-terminal", terminalId: "term-1" }),
      ];
      expect(results.every((result) => result.ok)).toBe(true);
      expect(calls.map(([name]) => name)).toEqual([
        "preview.close",
        "preview.close",
        "preview.close",
        "preview.pause",
        "preview.resume",
        "thread.interrupt",
        "terminal.close",
      ]);
      expect(calls[0]![1]).toEqual({ threadId: "t-1" });
      expect(calls[1]![1]).toEqual({ threadId: "t-1", tabId: "tab-1" });
      // A tab-only thread in a shared browser: all of its tabs and none of t-1's.
      expect(calls[2]![1]).toEqual({ threadId: "t-2" });
      expect(calls[3]![1]).toEqual({ threadId: "t-1" });
      expect(calls[4]![1]).toEqual({ threadId: "t-2" });
      expect(calls[5]![1]).toMatchObject({
        projectId: "p-1",
        threadId: "t-1",
        runId: "run-1",
        reason: "Stopped from the machine resource leaderboard.",
      });
      expect(String((calls[5]![1] as { commandId: string }).commandId)).toMatch(
        /^machine-resources:stop:t-1:/,
      );
      expect(calls[6]![1]).toEqual({ threadId: "t-1", terminalId: "term-1" });
    });
  });
});
