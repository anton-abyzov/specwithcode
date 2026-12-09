import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  type HandoffBatchInput,
  HandoffModeError,
  type HandoffModeSnapshot,
  type OrchestrationV2ThreadShell,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import * as RemoteWorkers from "../../../fleet/RemoteWorkers.ts";
import * as WorkGrants from "../../../fleet/WorkGrants.ts";
import { unscopedGrant } from "../../../fleet/workGrantPolicy.ts";
import * as HandoffMode from "../../../handoff/HandoffMode.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as OrchestratorMcpService from "../../OrchestratorMcpService.ts";
import * as ThreadMetadataMcpService from "../../ThreadMetadataMcpService.ts";
import * as OrchestratorHandlers from "./handlers.ts";
import { migrateSummary } from "./migrate.ts";
import { OrchestratorToolkit } from "./tools.ts";
import { PERSONAL_ASSISTANT_PRIVATE_MESSAGE } from "@specweave-studio/shared/personalAssistant";

const projectId = ProjectId.make("project");
const coordinatorId = ThreadId.make("project-coordinator:project");
const providerInstanceId = ProviderInstanceId.make("codex");
const MINI = { id: "mini", label: "Mac mini", environmentId: EnvironmentId.make("env-mini") };
const M1 = EnvironmentId.make("env-m1");
const LATER = "Handing a machine off arrives in a later SpecWithCode update.";

const shell = (id: string, overrides: Record<string, unknown> = {}) =>
  ({
    id: ThreadId.make(id),
    projectId,
    title: `Thread ${id}`,
    providerInstanceId,
    modelSelection: { instanceId: providerInstanceId, model: "gpt-5" },
    runtimeMode: "auto",
    interactionMode: "default",
    status: "running",
    activityRunStatus: null,
    activeRunId: `run-${id}`,
    latestRunId: `run-${id}`,
    archivedAt: null,
    deletedAt: null,
    lineage: { parentThreadId: null, relationshipToParent: null },
    ...overrides,
  }) as unknown as OrchestrationV2ThreadShell;

const caller = shell(coordinatorId, { activeRunId: "active-run" });
const threads = [
  caller,
  shell("w1"),
  shell("w2"),
  shell("w3", { status: "completed", activeRunId: null }),
  shell("off"),
  shell("elsewhere", { projectId: ProjectId.make("other-project") }),
];

const snapshot = {
  environmentId: EnvironmentId.make("env-m4"),
  machineLabel: "M4",
  config: { defaultMode: "off" },
  projectModes: { [projectId]: "on" },
  threads: [{ threadId: "off", projectId, effectiveMode: "off", continuedOn: null }],
} as unknown as HandoffModeSnapshot;

const setup = (
  options: {
    readonly fenced?: boolean;
    readonly error?: HandoffModeError;
    readonly callerId?: ThreadId;
    /** The project is this machine's personal assistant. */
    readonly personal?: boolean;
    /** The calling coordinator runs M1's work, under a grant kept from before scopes or not. */
    readonly grant?: "legacy" | "scoped";
    /** The caller's work is a single-hop worker's. */
    readonly singleHop?: boolean;
  } = {},
) => {
  const calls: Array<{ readonly method: string; readonly input: unknown }> = [];
  const self = options.callerId === undefined ? caller : shell(options.callerId);
  const byId = new Map(threads.map((thread) => [thread.id as string, thread]));
  byId.set(self.id, self);
  const failOr = <A>(value: A) =>
    options.error === undefined ? Effect.succeed(value) : Effect.fail(options.error);
  const dependencies = Layer.mergeAll(
    Layer.succeed(RemoteWorkers.RemoteWorkers, {
      ...RemoteWorkers.RemoteWorkers.defaultValue(),
      enabled: true,
      resolveMachine: (target) =>
        target === undefined || target === "local"
          ? Effect.succeed({ kind: "local" })
          : target === "m1"
            ? Effect.succeed({
                kind: "remote",
                machine: { id: "m1", label: "M1", environmentId: M1 },
              })
            : Effect.succeed({ kind: "remote", machine: MINI }),
      resolveThread: ({ threadId }) =>
        Effect.succeed({ target: { kind: "local" }, threadId: ThreadId.make(threadId) }),
    }),
    Layer.succeed(McpInvocationContext.McpInvocationContext, {
      environmentId: EnvironmentId.make("env-m4"),
      requestNamespace: "session",
      thread: { threadId: self.id, providerSessionId: "session", providerInstanceId },
      client: undefined,
      issuedAt: 0,
      capabilities: new Set(["orchestration" as const]),
    }),
    Layer.mock(ThreadManagement.ThreadManagementService)({
      getThreadShell: (id) => Effect.succeed(byId.get(id) ?? null),
      listProjectThreads: (input) =>
        Effect.sync(() => {
          calls.push({ method: "listProjectThreads", input });
          return threads.filter((thread) => thread.projectId === input.projectId);
        }),
    }),
    Layer.mock(HandoffMode.HandoffMode)({
      environmentId: EnvironmentId.make("env-m4"),
      machineLabel: "M4",
      snapshot: Effect.succeed(snapshot),
      fence: () =>
        Effect.succeed(
          options.fenced
            ? { kind: "fenced", message: "Mac mini continues this thread; this copy is fenced." }
            : { kind: "unleased" },
        ),
      handOffBatch: (input: HandoffBatchInput) =>
        Effect.suspend(() => {
          calls.push({ method: "handOffBatch", input });
          return failOr({
            batchId: "batch-1",
            start: input.start,
            trigger: { kind: "manual" as const },
            destination: { environmentId: MINI.environmentId, label: MINI.label },
            startedAt: "2026-10-20T00:00:00.000Z",
            finishedAt: "2026-10-20T00:00:05.000Z",
            rows: input.threads.map(({ threadId }, index) => ({
              kind: "thread" as const,
              id: threadId,
              title: `Thread ${threadId}`,
              projectId,
              operationId: `op-${threadId}`,
              context: null,
              ...(index === 0
                ? {
                    disposition: "resume" as const,
                    state: "resumed" as const,
                    detail: "Resumed on Mac mini",
                    continuedThreadId: ThreadId.make(`${threadId}-mini`),
                  }
                : {
                    disposition: null,
                    state: "stayed" as const,
                    detail: "Mac mini has no checkout of this repository.",
                    continuedThreadId: null,
                  }),
            })),
          });
        }),
    }),
    Layer.mock(ProjectService.ProjectService)({
      getById: (id) =>
        Effect.succeed(
          id === projectId
            ? Option.some({
                id,
                title: options.personal ? "Example Household" : "Project",
                workspaceSettings: options.personal ? { kind: "personal" } : {},
              } as never)
            : Option.none(),
        ),
    }),
    Layer.mock(OrchestratorMcpService.OrchestratorMcpService)({}),
    Layer.mock(ThreadMetadataMcpService.ThreadMetadataMcpService)({}),
    Layer.succeed(WorkGrants.WorkGrants, {
      ...(WorkGrants.WorkGrants.defaultValue() as WorkGrants.WorkGrantsShape),
      enabled: options.grant !== undefined,
      // The caller and the workers it started run M1's work; "off" is this machine's own.
      originOf: (thread) =>
        Effect.succeed(
          [self.id as string, "w1", "w2"].includes(thread.id)
            ? {
                coordinatorEnvironmentId: M1,
                path: [M1],
                hops: 1,
                ...(options.singleHop === true ? { singleHop: true as const } : {}),
              }
            : undefined,
        ),
      forCoordinator: (id) =>
        Effect.succeed(
          // Even a scoped grant covering every project and sign-in may not migrate.
          options.grant === "legacy" ? { ...unscopedGrant(id), legacy: true } : unscopedGrant(id),
        ),
    }),
  );
  const call = (params: Record<string, unknown>) =>
    OrchestratorToolkit.pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(OrchestratorHandlers.layer).pipe(
          Layer.provide(dependencies),
        ),
      ),
      Effect.flatMap((toolkit) =>
        toolkit
          .handle("studio_thread_migrate", params as never)
          .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(dependencies)),
      ),
      Effect.map((results) => results.at(-1)?.result as unknown as Record<string, unknown>),
    );
  const handoffCalls = () => calls.filter((entry) => entry.method === "handOffBatch");
  return { call, calls, handoffCalls };
};

it.effect("moves one thread with a batch to the machine the launch resolver names", () => {
  const { call, handoffCalls } = setup();
  return Effect.gen(function* () {
    const moved = yield* call({
      machine: "Mac mini",
      threadIds: ["w1"],
      modelSelection: { instanceId: "codex", model: "gpt-5.5" },
    });
    expect(handoffCalls()).toEqual([
      {
        method: "handOffBatch",
        input: {
          destinationEnvironmentId: MINI.environmentId,
          start: "manual",
          threads: [{ threadId: "w1", modelSelection: { instanceId: "codex", model: "gpt-5.5" } }],
        },
      },
    ]);
    expect(moved).toMatchObject({
      destination: { environmentId: MINI.environmentId, label: "Mac mini" },
      reason: "manual",
      results: [
        {
          threadId: "w1",
          outcome: "moved",
          detail: "Resumed on Mac mini",
          continuedThreadId: "w1-mini",
        },
      ],
      summary: "Mac mini: 1 moved.",
    });
  });
});

it.effect("moves several threads with one batch and returns each thread's result", () => {
  const { call, handoffCalls } = setup();
  return Effect.gen(function* () {
    const run = yield* call({ machine: "mini", threadIds: ["w1", "w2", "w1"] });
    expect(handoffCalls()).toEqual([
      {
        method: "handOffBatch",
        input: {
          destinationEnvironmentId: MINI.environmentId,
          start: "manual",
          threads: [{ threadId: "w1" }, { threadId: "w2" }],
        },
      },
    ]);
    expect(run).toMatchObject({
      destination: { environmentId: MINI.environmentId, label: "Mac mini" },
      results: [
        { threadId: "w1", outcome: "moved", continuedThreadId: "w1-mini", resumed: true },
        {
          threadId: "w2",
          outcome: "stayed",
          detail: "Mac mini has no checkout of this repository.",
          resumed: false,
        },
      ],
      summary: "Mac mini: 1 moved, 1 stayed.",
    });
  });
});

it.effect(
  "names only this project's running handoff-mode threads when threadIds is omitted",
  () => {
    const { call, calls } = setup();
    return Effect.gen(function* () {
      yield* call({ machine: "mini" });
      expect(calls).toEqual([
        { method: "listProjectThreads", input: { projectId, includeSubagents: false } },
        {
          method: "handOffBatch",
          input: {
            destinationEnvironmentId: MINI.environmentId,
            start: "manual",
            threads: [{ threadId: "w1" }, { threadId: "w2" }],
          },
        },
      ]);
    });
  },
);

it.effect("refuses another project's thread and a non-coordinator before any handoff", () => {
  const coordinator = setup();
  const worker = setup({ callerId: ThreadId.make("w9") });
  return Effect.gen(function* () {
    expect(
      yield* coordinator.call({ machine: "mini", threadIds: ["w1", "elsewhere"] }),
    ).toMatchObject({
      code: "capability_denied",
      message: expect.stringContaining("belongs to another project"),
    });
    expect(yield* worker.call({ machine: "mini", threadIds: ["w1"] })).toMatchObject({
      code: "capability_denied",
    });
    expect(yield* coordinator.call({ machine: "local", threadIds: ["w1"] })).toMatchObject({
      code: "invalid_request",
    });
    expect([...coordinator.handoffCalls(), ...worker.handoffCalls()]).toEqual([]);
  });
});

it.effect("surfaces the handoff service's error code and message verbatim", () => {
  const { call, handoffCalls } = setup({
    error: new HandoffModeError({ code: "failed", message: LATER }),
  });
  return Effect.gen(function* () {
    expect(yield* call({ machine: "mini", threadIds: ["w1", "w2"] })).toMatchObject({
      code: "orchestration_error",
      message: `Handoff failed (failed): ${LATER}`,
    });
    expect(handoffCalls()).toHaveLength(1);
  });
});

it.effect("refuses a fenced copy through the side-effect fence before any handoff", () => {
  const { call, handoffCalls } = setup({ fenced: true });
  return Effect.gen(function* () {
    expect(yield* call({ machine: "mini", threadIds: ["w1"] })).toMatchObject({
      code: "thread_fenced",
      message: "Mac mini continues this thread; this copy is fenced.",
    });
    expect(handoffCalls()).toEqual([]);
  });
});

it.effect("never moves a personal assistant's threads, named or not", () => {
  const household = setup({ personal: true });
  return Effect.gen(function* () {
    for (const params of [
      { machine: "mini", threadIds: ["w1"] },
      { machine: "mini", threadIds: ["w1", "w2"] },
      { machine: "mini" },
    ]) {
      expect(yield* household.call(params), JSON.stringify(params)).toMatchObject({
        code: "capability_denied",
        message: `${PERSONAL_ASSISTANT_PRIVATE_MESSAGE} Do not retry this call.`,
      });
    }
    expect(household.handoffCalls()).toEqual([]);
  });
});

it("summarizes each outcome and an empty run", () => {
  expect(
    migrateSummary("Mac mini", [
      { outcome: "moved" },
      { outcome: "moved" },
      { outcome: "skipped" },
    ]),
  ).toBe("Mac mini: 2 moved, 1 skipped.");
  expect(migrateSummary("Mac mini", [])).toBe("Mac mini: no running handoff-mode threads to move.");
});

// Review round 4: a moved thread runs on the other machine as this one's own
// work, past the grant's path, hop limit and revocation.
it.effect(
  "refuses a scoped grant's work outright and lets a legacy grant migrate as before",
  () => {
    const scoped = setup({ grant: "scoped" });
    const legacy = setup({ grant: "legacy" });
    return Effect.gen(function* () {
      for (const params of [
        { machine: "mini", threadIds: ["w1"] },
        { machine: "mini", threadIds: ["w1", "w2"] },
        { machine: "mini" },
      ]) {
        expect(yield* scoped.call(params), JSON.stringify(params)).toMatchObject({
          code: "outside_grant_scope",
          message: expect.stringContaining("move threads to other machines"),
        });
      }
      expect(scoped.calls).toEqual([]);
      // The owner's M1 sent that work, so it may move back there, through this machine's grant on M1.
      expect(yield* scoped.call({ machine: "m1", threadIds: ["w1"] })).toMatchObject({
        results: [{ threadId: "w1", outcome: "moved" }],
      });
      expect(scoped.handoffCalls()).toHaveLength(1);
      // The owner's own machine still moves this machine's threads in a project that is not linked.
      expect(yield* legacy.call({ machine: "mini", threadIds: ["off"] })).toMatchObject({
        results: [{ threadId: "off", outcome: "moved" }],
      });
      expect(legacy.handoffCalls()).toHaveLength(1);
      // A single-hop worker moves nothing to a further machine, even under such a grant.
      const singleHop = setup({ grant: "legacy", singleHop: true });
      // Refused at the tool layer, before the move's own grant checks run.
      expect(yield* singleHop.call({ machine: "mini", threadIds: ["w1"] })).toMatchObject({
        code: "capability_denied",
      });
      expect(singleHop.calls).toEqual([]);
    });
  },
);
