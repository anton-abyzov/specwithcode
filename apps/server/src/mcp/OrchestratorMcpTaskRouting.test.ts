import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  DEFAULT_PROJECT_WORKSPACE_SETTINGS,
  DEFAULT_SERVER_SETTINGS,
  DEFAULT_TASK_ROUTING_SETTINGS,
  EnvironmentId,
  NodeId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadShell,
  type ServerProvider,
  type TaskRoutingDecision,
  type TaskRoutingSettings,
  type ModelLanes,
  type LearnedModelPreference,
} from "@specweave-studio/contracts";
import { ProviderFallbackEnv } from "../orchestration-v2/ProviderFallbackWorker.ts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";

import type { ProviderAdapterV2Shape } from "../orchestration-v2/ProviderAdapter.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import { questionAnswerMessageId } from "../orchestration-v2/questionAnswerText.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import { projectFixture } from "../project/ProjectWorkspace.testkit.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as SecretRequests from "../secrets/SecretRequests.ts";
import * as ServerSettings from "../serverSettings.ts";
import type { McpInvocationScope } from "./McpInvocationContext.ts";
import * as OrchestratorMcpService from "./OrchestratorMcpService.ts";
import { launchedOrThrow } from "./toolkits/orchestrator/requestSpecweaveSetup.ts";

const parentThreadId = ThreadId.make("thread:routing-parent");
const childThreadId = ThreadId.make("thread:routing-child");
const parentRunId = RunId.make("run:routing-parent");
const parentNodeId = NodeId.make("node:routing-root");
const taskId = NodeId.make("node:routing-task");
const projectId = ProjectId.make("project:routing");
const claude = ProviderInstanceId.make("claudeAgent");
const copilot = ProviderInstanceId.make("copilot-0889");
const opus = { instanceId: claude, model: "claude-opus-5-5" };

const scope: McpInvocationScope = {
  environmentId: EnvironmentId.make("environment:routing"),
  requestNamespace: "provider-session:routing",
  thread: {
    threadId: parentThreadId,
    providerSessionId: "provider-session:routing",
    providerInstanceId: claude,
  },
  client: undefined,
  capabilities: new Set(["orchestration"]),
  issuedAt: 1,
};

const effort = {
  id: "effort",
  label: "Effort",
  type: "select" as const,
  options: [
    { id: "low", label: "Low" },
    { id: "high", label: "High", isDefault: true },
  ],
};

const provider = (
  instanceId: ProviderInstanceId,
  driver: string,
  models: ReadonlyArray<readonly [string, string]>,
): ServerProvider => ({
  instanceId,
  driver: ProviderDriverKind.make(driver),
  enabled: true,
  installed: true,
  version: "test",
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-10-20T00:00:00.000Z",
  models: models.map(([slug, name]) => ({
    slug,
    name,
    isCustom: false,
    capabilities: { optionDescriptors: [effort] },
  })),
  slashCommands: [],
  skills: [],
});

const providers = [
  provider(claude, "claudeAgent", [
    ["claude-opus-5-5", "Claude Opus 5.5"],
    ["claude-sonnet-5-5", "Claude Sonnet 5.5"],
    ["claude-haiku-5-5", "Claude Haiku 5.5"],
  ]),
  provider(copilot, "acpRegistry", [
    ["claude-opus-5.5", "Claude Opus 5.5"],
    ["claude-sonnet-5.5", "Claude Sonnet 5.5"],
  ]),
];

const parentProjection = (
  subagents: ReadonlyArray<unknown>,
  modelSelection = opus,
): OrchestrationV2ThreadProjection =>
  ({
    thread: {
      id: parentThreadId,
      projectId,
      title: "Routing parent",
      createdBy: "user",
      creationSource: "web",
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
    },
    runs: [
      {
        id: parentRunId,
        ordinal: 1,
        status: "running",
        rootNodeId: parentNodeId,
        providerInstanceId: modelSelection.instanceId,
        modelSelection,
      },
    ],
    contextTransfers: [],
    subagents,
  }) as unknown as OrchestrationV2ThreadProjection;

const withParentRecords = (
  projection: OrchestrationV2ThreadProjection,
  parent: Harness["parent"],
): OrchestrationV2ThreadProjection =>
  parent === undefined
    ? projection
    : ({
        ...projection,
        runs: projection.runs.map((entry) => ({ ...entry, userMessageId: parent.userMessageId })),
        messages: parent.messages ?? [],
        turnItems: parent.turnItems ?? [],
      } as unknown as OrchestrationV2ThreadProjection);

const childProjection = {
  thread: {
    id: childThreadId,
    title: "Child",
    modelSelection: opus,
    createdBy: "agent",
    creationSource: "mcp",
  },
  runs: [],
  contextTransfers: [],
  messages: [],
  subagents: [],
  providerThreads: [],
  turnItems: [],
} as unknown as OrchestrationV2ThreadProjection;

interface Harness {
  readonly topics?: readonly OrchestrationV2ThreadShell[];
  readonly policy?: Partial<TaskRoutingSettings>;
  /** The calling thread coordinates the project. */
  readonly coordinator?: boolean;
  readonly parentModel?: typeof opus;
  readonly providers?: ReadonlyArray<ServerProvider>;
  readonly modelLanes?: ModelLanes;
  /** The project starts threads from its tracks. */
  readonly tracks?: boolean;
  readonly learnedModelPreferences?: ReadonlyArray<LearnedModelPreference>;
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** The project is a personal assistant whose narrow mode is on. */
  readonly narrow?: boolean;
  /** The project's own model; lanes and Auto apply only without one. */
  readonly projectModel?: typeof opus;
  /** The calling thread's earlier tasks, messages and cards, and the message that started its run. */
  readonly parent?: {
    readonly subagents?: ReadonlyArray<unknown>;
    readonly messages?: ReadonlyArray<unknown>;
    readonly turnItems?: ReadonlyArray<unknown>;
    readonly userMessageId?: string;
    /** Re-reading the thread's tasks for the review round count fails. */
    readonly failTaskRefresh?: boolean;
  };
  /** Settings > Models > Tracks > Adversarial review. */
  readonly reviewers?: ReadonlyArray<{
    readonly instanceId: ProviderInstanceId;
    readonly model: string;
  }>;
}

type Dispatched = {
  readonly type: string;
  readonly modelSelection?: {
    readonly instanceId: string;
    readonly model: string;
    readonly options?: ReadonlyArray<{ readonly id: string; readonly value: unknown }>;
  };
  readonly routing?: TaskRoutingDecision;
  readonly task?: string;
  readonly text?: string;
};

const run = <A, E>(
  harness: Harness,
  use: (
    service: OrchestratorMcpService.OrchestratorMcpService["Service"],
    dispatched: Ref.Ref<ReadonlyArray<Dispatched>>,
  ) => Effect.Effect<A, E>,
) =>
  Effect.gen(function* () {
    const dispatched = yield* Ref.make<ReadonlyArray<Dispatched>>([]);
    let task: unknown = null;
    const settings = {
      ...DEFAULT_SERVER_SETTINGS,
      taskRouting: { ...DEFAULT_TASK_ROUTING_SETTINGS, ...harness.policy },
      ...(harness.modelLanes !== undefined ? { modelLanes: harness.modelLanes } : {}),
      // Explicit, as the 1653 migration leaves every machine.
      threadModelMode: harness.tracks === true ? ("tracks" as const) : ("model" as const),
      ...(harness.learnedModelPreferences !== undefined
        ? { learnedModelPreferences: harness.learnedModelPreferences }
        : {}),
      ...(harness.reviewers !== undefined
        ? {
            adversarialReview: {
              ...DEFAULT_SERVER_SETTINGS.adversarialReview,
              reviewers: harness.reviewers,
            },
          }
        : {}),
    };
    const layer = Layer.mergeAll(
      NodeServices.layer,
      Layer.mock(ThreadManagementService.ThreadManagementService)({
        listProjectThreads: () => Effect.succeed(harness.topics ?? []),
        getThreadRecords: (threadId, fields) =>
          harness.parent?.failTaskRefresh === true &&
          threadId === parentThreadId &&
          fields.length === 1 &&
          fields[0] === "subagents"
            ? Effect.fail(new Error("projection busy") as never)
            : Effect.succeed(
                threadId === parentThreadId
                  ? withParentRecords(
                      parentProjection(
                        [...(harness.parent?.subagents ?? []), ...(task === null ? [] : [task])],
                        harness.parentModel,
                      ),
                      harness.parent,
                    )
                  : childProjection,
              ),
        dispatch: (command) =>
          Effect.gen(function* () {
            yield* Ref.update(dispatched, (commands) => [...commands, command as Dispatched]);
            if (command.type !== "delegated_task.request")
              return { sequence: 1, storedEvents: [] } as never;
            task = {
              id: taskId,
              threadId: parentThreadId,
              runId: parentRunId,
              parentNodeId,
              origin: "app_owned",
              createdBy: "agent",
              driver: ProviderDriverKind.make("claudeAgent"),
              providerInstanceId: command.modelSelection.instanceId,
              providerThreadId: null,
              childThreadId,
              nativeTaskRef: null,
              prompt: command.task,
              title: null,
              model: command.modelSelection.model,
              ...(command.routing === undefined ? {} : { routing: command.routing }),
              status: "running",
              result: null,
              startedAt: null,
              completedAt: null,
            };
            return {
              sequence: 1,
              storedEvents: [
                {
                  sequence: 1,
                  commandId: null,
                  event: { type: "subagent.updated", payload: task },
                },
              ],
            } as never;
          }),
      }),
      Layer.mock(ProviderRegistry.ProviderRegistry)({
        getProviders: Effect.succeed(harness.providers ?? providers),
        refreshInstance: () => Effect.succeed(harness.providers ?? providers),
      }),
      Layer.succeed(
        ProviderAdapterRegistry.ProviderAdapterRegistryV2,
        ProviderAdapterRegistry.ProviderAdapterRegistryV2.of({
          list: () =>
            Effect.succeed((harness.providers ?? providers).map((entry) => entry.instanceId)),
          get: (instanceId) => Effect.succeed({ instanceId } as unknown as ProviderAdapterV2Shape),
        }),
      ),
      Layer.mock(ProjectService.ProjectService)({
        getById: (id) =>
          Effect.sync(() =>
            Option.some(
              projectFixture(id, {
                defaultModelSelection: harness.projectModel ?? null,
                workspaceSettings: {
                  ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
                  ...(harness.coordinator === false ? {} : { coordinatorThreadId: parentThreadId }),
                  ...(harness.narrow === true
                    ? { kind: "personal" as const, narrowConversations: true }
                    : {}),
                },
              }),
            ),
          ),
      }),
      Layer.mock(ServerSettings.ServerSettingsService)({
        getSettings: Effect.succeed(settings),
      }),
      Layer.mock(SecretRequests.SecretRequests)({}),
      Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
      Layer.succeed(ProviderFallbackEnv, harness.env ?? {}),
    );
    return yield* Effect.gen(function* () {
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      return yield* use(service, dispatched);
    }).pipe(
      Effect.provide(OrchestratorMcpService.layer.pipe(Layer.provide(layer))),
      Effect.provideService(ProviderFallbackEnv, harness.env ?? {}),
    );
  });

const delegated = (dispatched: Ref.Ref<ReadonlyArray<Dispatched>>) =>
  Ref.get(dispatched).pipe(
    Effect.map((commands) =>
      commands.find((command) => command.type === "delegated_task.request")!,
    ),
  );

describe("OrchestratorMcpService task routing", () => {
  it.effect("returns the idle topic link instead of dispatching a duplicate from either tool", () =>
    run(
      {
        topics: [
          {
            id: childThreadId,
            projectId,
            title: "RLHF rewards",
            lineage: { parentThreadId },
            archivedAt: null,
            deletedAt: null,
            status: "completed",
          } as OrchestrationV2ThreadShell,
        ],
      },
      (service, dispatched) =>
        Effect.gen(function* () {
          const title = "RLHF rewards";
          const task = "Explain reward hacking in detail.";
          const delegation = yield* Effect.flip(
            service.delegateTask(scope, {
              title,
              task,
              mode: "async",
              clientRequestId: "same-topic",
            }),
          );
          const creation = yield* Effect.flip(
            service.createThreads(scope, {
              threads: [{ title, prompt: task }],
              clientRequestId: "same-topic-thread",
            }),
          );
          for (const refusal of [delegation, creation]) {
            assert.include(refusal.message, "studio_thread_send");
            assert.include(refusal.message, "[RLHF rewards](studio://thread/");
          }
          assert.isEmpty(yield* Ref.get(dispatched));
        }),
    ),
  );

  it.effect(
    "moves a coordinator's translation worker from Opus 5.5 to Sonnet 5.5 and records why",
    () =>
      run({ policy: { mode: "auto" } }, (service, dispatched) =>
        Effect.gen(function* () {
          const result = launchedOrThrow(
            yield* service.delegateTask(scope, {
              task: "Translate the onboarding emails into Spanish.",
              mode: "async",
              clientRequestId: "route-translation",
            }),
          );
          const request = yield* delegated(dispatched);
          assert.deepInclude(request.modelSelection, {
            instanceId: claude,
            model: "claude-sonnet-5-5",
          });
          assert.equal(request.routing?.taskClass, "translation");
          assert.isTrue(request.routing?.moved);
          assert.deepEqual(request.routing?.escalation, opus);
          assert.equal(result.routing?.selection.model, "claude-sonnet-5-5");
          assert.equal(result.model, "claude-sonnet-5-5");
        }),
      ),
  );

  it.effect("keeps today's worker model when Auto is off", () =>
    run({}, (service, dispatched) =>
      Effect.gen(function* () {
        launchedOrThrow(
          yield* service.delegateTask(scope, {
            task: "Translate the onboarding emails into Spanish.",
            mode: "async",
            clientRequestId: "route-off",
          }),
        );
        const request = yield* delegated(dispatched);
        assert.equal(request.modelSelection?.model, "claude-opus-5-5");
        assert.isUndefined(request.routing);
      }),
    ),
  );

  it.effect("never overrides a named model", () =>
    run({ policy: { mode: "auto" } }, (service, dispatched) =>
      Effect.gen(function* () {
        launchedOrThrow(
          yield* service.delegateTask(scope, {
            task: "Translate the onboarding emails into Spanish.",
            target: { providerInstanceId: claude, model: "claude-opus-5-5", effort: "high" },
            mode: "async",
            clientRequestId: "route-pinned",
          }),
        );
        const request = yield* delegated(dispatched);
        assert.equal(request.modelSelection?.model, "claude-opus-5-5");
        assert.isUndefined(request.routing);
      }),
    ),
  );

  describe("a named model on a Tracks project (1506)", () => {
    const ultracode = { id: "ultracode", label: "Ultracode", type: "boolean" as const };
    const withSwitch = providers.map((entry) =>
      entry.instanceId !== claude
        ? entry
        : {
            ...entry,
            models: entry.models.map((model) => ({
              ...model,
              capabilities: { optionDescriptors: [effort, ultracode] },
            })),
          },
    );
    const on = { id: "ultracode", value: true };
    const tracks = {
      tracks: true,
      providers: withSwitch,
      modelLanes: {
        routine: [{ ...opus, options: [{ id: "effort", value: "high" }, on] }],
        complex: [],
      },
    } as const;
    const named = (target: Record<string, unknown>, clientRequestId: string, role?: "review") =>
      run(tracks, (service, dispatched) =>
        Effect.gen(function* () {
          launchedOrThrow(
            yield* service.delegateTask(scope, {
              task: "Fix the flaky login test.",
              target: { providerInstanceId: claude, model: "claude-opus-5-5", ...target },
              mode: "async",
              clientRequestId,
              ...(role === undefined ? {} : { role }),
            }),
          );
          return (yield* delegated(dispatched)).modelSelection?.options ?? [];
        }),
      );

    it.effect(
      "keeps the caller's top-level Ultracode effort when routing stays on an off row",
      () =>
        run(
          {
            ...tracks,
            providers: withSwitch.filter((p) => p.instanceId === claude),
            modelLanes: { routine: [opus], complex: [] },
          },
          (service, dispatched) =>
            Effect.gen(function* () {
              launchedOrThrow(
                yield* service.delegateTask(scope, {
                  task: "Fix a typo",
                  taskLane: "routine",
                  target: { effort: "Ultracode" },
                  mode: "async",
                  clientRequestId: "legacy-ultracode-effort",
                }),
              );
              const request = yield* delegated(dispatched);
              assert.isFalse(request.routing?.moved);
              assert.deepInclude(request.modelSelection?.options ?? [], on);
            }),
        ),
    );

    it.effect("takes the Ultracode of the row it matches", () =>
      Effect.gen(function* () {
        const options = yield* named({ effort: "high" }, "named-row-on");
        assert.deepInclude(options, on);
      }),
    );

    it.effect("never gives a named reviewer the row's Ultracode, even by role alone", () =>
      Effect.gen(function* () {
        const options = yield* named({}, "named-review-role", "review");
        assert.isFalse(options.some((option) => option.id === "ultracode"));
      }),
    );

    it.effect("leaves another model alone", () =>
      Effect.gen(function* () {
        const options = yield* named({ model: "claude-sonnet-5-5" }, "named-other-model");
        assert.isFalse(options.some((option) => option.id === "ultracode"));
      }),
    );
  });

  describe("Codex speed on a Tracks project", () => {
    const codex = ProviderInstanceId.make("codex");
    const sol = { instanceId: codex, model: "gpt-6.2-sol" };
    const astra = { instanceId: codex, model: "gpt-6.2-astra" };
    const ultrafast = { id: "serviceTier", value: "ultrafast" };
    const standard = { id: "serviceTier", value: "default" };
    // Terra stands for a model whose catalog gives no speed choice here, as on a
    // managed sign-in, where tiers are listed only as unavailable.
    const terra = { instanceId: codex, model: "gpt-6.2-terra" };
    const source = provider(codex, "codex", [
      [sol.model, "Sol"],
      [astra.model, "Astra"],
      [terra.model, "Terra"],
    ]);
    const options = {
      tracks: true,
      providers: [
        ...providers,
        {
          ...source,
          models: source.models.map((model) => ({
            ...model,
            capabilities:
              model.slug === terra.model
                ? { optionDescriptors: [] }
                : {
                    optionDescriptors: [
                      {
                        id: "serviceTier",
                        type: "select" as const,
                        label: "Speed",
                        options: [
                          { id: "default", label: "Standard" },
                          { id: "priority", label: "Fast" },
                          ...(model.slug === sol.model
                            ? [{ id: "ultrafast", label: "Ultrafast" }]
                            : []),
                        ],
                      },
                    ],
                  },
          })),
        },
      ],
      modelLanes: { routine: [{ ...sol, options: [ultrafast] }], complex: [astra] },
    } as const;

    it.effect("dispatches saved speed with an unnamed or matching named launch", () =>
      run(options, (service, dispatched) =>
        Effect.gen(function* () {
          for (const target of [undefined, { providerInstanceId: codex, model: sol.model }]) {
            launchedOrThrow(
              yield* service.delegateTask(scope, {
                task: "Fix a typo.",
                ...(target === undefined ? {} : { target }),
                taskLane: "routine",
                mode: "async",
                clientRequestId: target === undefined ? "speed-track" : "speed-named",
              }),
            );
          }
          const calls = (yield* Ref.get(dispatched)).filter(
            (command) => command.type === "delegated_task.request",
          );
          assert.lengthOf(calls, 2);
          for (const request of calls)
            assert.deepInclude(request.modelSelection?.options ?? [], ultrafast);
        }),
      ),
    );

    it.effect("honors explicit Standard and rejects Ultrafast for Astra", () =>
      run(options, (service, dispatched) =>
        Effect.gen(function* () {
          launchedOrThrow(
            yield* service.delegateTask(scope, {
              task: "Fix a typo.",
              target: { providerInstanceId: codex, model: sol.model, options: [standard] },
              mode: "async",
              clientRequestId: "speed-standard",
            }),
          );
          assert.deepInclude(
            (yield* delegated(dispatched)).modelSelection?.options ?? [],
            standard,
          );

          const failure = yield* service
            .delegateTask(scope, {
              task: "Fix a typo.",
              target: { providerInstanceId: codex, model: astra.model, options: [ultrafast] },
              mode: "async",
            })
            .pipe(Effect.flip);
          assert.equal(failure.code, "invalid_request");
          assert.include(
            failure.message,
            'Codex speed "ultrafast" is unavailable for gpt-6.2-astra',
          );

          // No speed descriptor at all: an explicit Ultrafast is refused, not dropped.
          const unconfirmed = yield* service
            .delegateTask(scope, {
              task: "Fix a typo.",
              target: { providerInstanceId: codex, model: terra.model, options: [ultrafast] },
              mode: "async",
            })
            .pipe(Effect.flip);
          assert.equal(unconfirmed.code, "invalid_request");
          assert.include(
            unconfirmed.message,
            'Codex speed "ultrafast" is unavailable for gpt-6.2-terra',
          );
          // Explicit Standard on that model still launches.
          launchedOrThrow(
            yield* service.delegateTask(scope, {
              task: "Fix a typo.",
              target: { providerInstanceId: codex, model: terra.model, options: [standard] },
              mode: "async",
              clientRequestId: "speed-terra-standard",
            }),
          );
        }),
      ),
    );
  });

  it.effect("keeps code and review work on the baseline and says so", () =>
    run({ policy: { mode: "auto" } }, (service, dispatched) =>
      Effect.gen(function* () {
        launchedOrThrow(
          yield* service.delegateTask(scope, {
            task: "Implement the billing endpoint and its unit tests.",
            mode: "async",
            clientRequestId: "route-code",
          }),
        );
        const request = yield* delegated(dispatched);
        assert.equal(request.modelSelection?.model, "claude-opus-5-5");
        assert.equal(request.routing?.taskClass, "code");
        assert.isFalse(request.routing?.moved);
        assert.isNull(request.routing?.escalation);
      }),
    ),
  );

  it.effect("leaves a non-coordinator's inherited model alone unless it passes a task class", () =>
    run({ policy: { mode: "auto" }, coordinator: false }, (service, dispatched) =>
      Effect.gen(function* () {
        launchedOrThrow(
          yield* service.delegateTask(scope, {
            task: "Translate the onboarding emails into Spanish.",
            mode: "async",
            clientRequestId: "route-lane",
          }),
        );
        const inherited = yield* delegated(dispatched);
        assert.equal(inherited.modelSelection?.model, "claude-opus-5-5");
        assert.isUndefined(inherited.routing);
        yield* Ref.set(dispatched, []);
        launchedOrThrow(
          yield* service.delegateTask(scope, {
            task: "Handle the strings in docs/es.",
            taskClass: "translation",
            mode: "async",
            clientRequestId: "route-lane-hint",
          }),
        );
        const hinted = yield* delegated(dispatched);
        assert.equal(hinted.modelSelection?.model, "claude-sonnet-5-5");
        assert.equal(hinted.routing?.confidence, "hint");
      }),
    ),
  );

  it.effect("keeps Auto off for work under a grant that names its sign-ins", () =>
    run({ policy: { mode: "auto" } }, (service, dispatched) =>
      Effect.gen(function* () {
        launchedOrThrow(
          yield* service.delegateTask(
            scope,
            {
              task: "Translate the emails.",
              taskClass: "translation",
              mode: "async",
              clientRequestId: "route-grant",
            },
            { autoRouting: false },
          ),
        );
        const request = yield* delegated(dispatched);
        assert.equal(request.modelSelection?.model, "claude-opus-5-5");
        assert.isUndefined(request.routing);
      }),
    ),
  );

  it.effect(
    "routes around an excluded provider to the other Copilot only when it is not excluded",
    () =>
      run({ policy: { mode: "auto", excludedProviders: [claude] } }, (service, dispatched) =>
        Effect.gen(function* () {
          launchedOrThrow(
            yield* service.delegateTask(scope, {
              task: "Summarize the meeting notes.",
              mode: "async",
              clientRequestId: "route-excluded",
            }),
          );
          const request = yield* delegated(dispatched);
          assert.deepInclude(request.modelSelection, {
            instanceId: copilot,
            model: "claude-sonnet-5.5",
          });
        }),
      ),
  );

  it.effect("tells a long-audio worker to transcribe with ASR before the text model", () =>
    run({ policy: { mode: "auto" } }, (service, dispatched) =>
      Effect.gen(function* () {
        launchedOrThrow(
          yield* service.delegateTask(scope, {
            task: "Process an hour of speech from the keynote recording into chapter notes.",
            mode: "async",
            clientRequestId: "route-audio",
          }),
        );
        const request = yield* delegated(dispatched);
        assert.equal(request.routing?.taskClass, "transcript");
        assert.include(request.task, "speech-to-text (ASR)");
        assert.include(request.task, "the text model never reads audio");
      }),
    ),
  );

  it.effect("routes routine work to the first model in the routine lane", () =>
    run(
      {
        modelLanes: {
          complex: [{ instanceId: claude, model: "claude-opus-5-5" }],
          routine: [{ instanceId: claude, model: "claude-haiku-5-5" }],
        },
      },
      (service, dispatched) =>
        Effect.gen(function* () {
          launchedOrThrow(
            yield* service.delegateTask(scope, {
              task: "Fix a typo in README.md and update changelog.",
              mode: "async",
              clientRequestId: "route-routine-lane",
            }),
          );
          const request = yield* delegated(dispatched);
          assert.equal(request.modelSelection?.model, "claude-haiku-5-5");
          assert.equal(request.routing?.lane, "routine");
        }),
    ),
  );

  it.effect("respects caller explicit taskLane hint", () =>
    run(
      {
        modelLanes: {
          complex: [{ instanceId: claude, model: "claude-opus-5-5" }],
          routine: [{ instanceId: claude, model: "claude-haiku-5-5" }],
        },
      },
      (service, dispatched) =>
        Effect.gen(function* () {
          launchedOrThrow(
            yield* service.delegateTask(scope, {
              task: "Brief one-line update.",
              taskLane: "complex",
              mode: "async",
              clientRequestId: "route-hinted-lane",
            }),
          );
          const request = yield* delegated(dispatched);
          assert.equal(request.modelSelection?.model, "claude-opus-5-5");
          assert.equal(request.routing?.lane, "complex");
          assert.equal(request.routing?.confidence, "hint");
        }),
    ),
  );

  it.effect(
    "skips an exhausted provider in the lane and advances to the next available model",
    () =>
      run(
        {
          modelLanes: {
            complex: [],
            routine: [
              { instanceId: copilot, model: "claude-opus-5.5" },
              { instanceId: claude, model: "claude-haiku-5-5" },
            ],
          },
          env: { STUDIO_SIMULATE_USAGE_LIMIT: "copilot-0889" },
        },
        (service, dispatched) =>
          Effect.gen(function* () {
            launchedOrThrow(
              yield* service.delegateTask(scope, {
                task: "Fix a typo in README.md and update changelog.",
                mode: "async",
                clientRequestId: "route-skip-exhausted",
              }),
            );
            const request = yield* delegated(dispatched);
            assert.equal(request.modelSelection?.model, "claude-haiku-5-5");
            assert.equal(request.routing?.lane, "routine");
            assert.isTrue(request.routing?.skipped && request.routing.skipped.length > 0);
          }),
      ),
  );

  it.effect("applies learned model preferences over default lane selection", () =>
    run(
      {
        modelLanes: {
          complex: [{ instanceId: claude, model: "claude-opus-5-5" }],
          routine: [{ instanceId: claude, model: "claude-haiku-5-5" }],
        },
        learnedModelPreferences: [
          {
            id: "pref-custom-1",
            keywords: ["docs", "readme"],
            action: {
              kind: "prefer",
              model: { instanceId: claude, model: "claude-sonnet-5-5" },
            },
            createdAt: "2026-10-22T00:00:00.000Z",
          },
        ],
      },
      (service, dispatched) =>
        Effect.gen(function* () {
          launchedOrThrow(
            yield* service.delegateTask(scope, {
              task: "Update the project readme docs with setup instructions.",
              mode: "async",
              clientRequestId: "route-learned-pref",
            }),
          );
          const request = yield* delegated(dispatched);
          assert.equal(request.modelSelection?.model, "claude-sonnet-5-5");
          assert.equal(request.routing?.preferenceId, "pref-custom-1");
        }),
    ),
  );

  it.effect("does not restore an avoided baseline when routed target options fail", () =>
    run(
      {
        modelLanes: { complex: [], routine: [{ instanceId: claude, model: "claude-sonnet-5-5" }] },
        learnedModelPreferences: [
          {
            id: "avoid-opus",
            keywords: ["changelog"],
            action: { kind: "avoid", model: opus },
            createdAt: "2026-10-22T00:00:00.000Z",
          },
        ],
        providers: providers.map((entry) => ({
          ...entry,
          models: entry.models.map((model) =>
            model.slug === "claude-sonnet-5-5"
              ? {
                  ...model,
                  capabilities: {
                    optionDescriptors: [{ ...effort, options: [{ id: "low", label: "Low" }] }],
                  },
                }
              : model,
          ),
        })),
      },
      (service, dispatched) =>
        Effect.gen(function* () {
          const error = yield* service
            .delegateTask(scope, {
              task: "Update the changelog",
              target: { options: [{ id: "effort", value: "high" }] },
              mode: "async",
              clientRequestId: "options-lane",
            })
            .pipe(Effect.flip);
          assert.equal(error.code, "model_unavailable");
          assert.include(error.message, "baseline was not substituted");
          assert.equal(
            (yield* Ref.get(dispatched)).filter(
              (command) => command.type === "delegated_task.request",
            ).length,
            0,
          );
        }),
    ),
  );

  it.effect("keeps frontier minimumTier authoritative over a routine lane", () =>
    run(
      {
        policy: { minimumTier: "frontier" },
        modelLanes: {
          complex: [],
          routine: [{ instanceId: claude, model: "claude-sonnet-5-5" }, opus],
        },
      },
      (service, dispatched) =>
        Effect.gen(function* () {
          launchedOrThrow(
            yield* service.delegateTask(scope, {
              task: "Update the changelog",
              mode: "async",
              clientRequestId: "floor-lane",
            }),
          );
          assert.equal((yield* delegated(dispatched)).modelSelection?.model, "claude-opus-5-5");
        }),
    ),
  );

  for (const mode of ["off", "auto"] as const) {
    it.effect(`refuses an avoided baseline before dispatch with Auto ${mode}`, () =>
      run(
        {
          policy: { mode },
          modelLanes: { complex: [], routine: [opus] },
          learnedModelPreferences: [
            {
              id: "avoid-opus",
              keywords: ["changelog"],
              action: { kind: "avoid", model: opus },
              createdAt: "2026-10-22T00:00:00.000Z",
            },
          ],
        },
        (service, dispatched) =>
          Effect.gen(function* () {
            const error = yield* service
              .delegateTask(scope, {
                task: "Update the changelog",
                mode: "async",
                clientRequestId: `avoid-${mode}`,
              })
              .pipe(Effect.flip);
            assert.equal(error.code, "model_unavailable");
            assert.include(error.message, "avoided for tasks like this");
            assert.equal(
              (yield* Ref.get(dispatched)).filter(
                (command) => command.type === "delegated_task.request",
              ).length,
              0,
            );
          }),
      ),
    );
  }

  it.effect(
    "keeps every unnamed worker on the project's own model, over Auto, lanes and the parent",
    () =>
      run(
        {
          policy: { mode: "auto" },
          coordinator: false,
          projectModel: opus,
          // The calling worker runs on another model; its own workers still start on the project's.
          parentModel: { instanceId: claude, model: "claude-haiku-5-5" },
          modelLanes: {
            complex: [{ instanceId: claude, model: "claude-opus-5-5" }],
            routine: [{ instanceId: claude, model: "claude-haiku-5-5" }],
          },
        },
        (service, dispatched) =>
          Effect.gen(function* () {
            launchedOrThrow(
              yield* service.delegateTask(scope, {
                task: "Fix a typo in README.md and update changelog.",
                taskClass: "translation",
                mode: "async",
                clientRequestId: "project-model-delegate",
              }),
            );
            const request = yield* delegated(dispatched);
            assert.deepInclude(request.modelSelection, opus);
            assert.isUndefined(request.routing);
            yield* Ref.set(dispatched, []);
            launchedOrThrow(
              yield* service.createThreads(scope, {
                threads: [
                  { prompt: "Make a first draft of the promo storyboard.", title: "Draft" },
                ],
                clientRequestId: "project-model-create",
              }),
            );
            const create = (yield* Ref.get(dispatched)).find(
              (command) => command.type === "thread.create",
            );
            assert.deepInclude(create?.modelSelection, opus);
            assert.isUndefined(create?.routing);
            // A named model still wins.
            yield* Ref.set(dispatched, []);
            launchedOrThrow(
              yield* service.delegateTask(scope, {
                task: "Translate the emails.",
                target: { providerInstanceId: claude, model: "claude-sonnet-5-5" },
                mode: "async",
                clientRequestId: "project-model-named",
              }),
            );
            assert.equal((yield* delegated(dispatched)).modelSelection?.model, "claude-sonnet-5-5");
          }),
      ),
  );

  it.effect("routes create_threads per thread and keeps the decision on the thread", () =>
    run({ policy: { mode: "auto" } }, (service, dispatched) =>
      Effect.gen(function* () {
        const result = launchedOrThrow(
          yield* service.createThreads(scope, {
            threads: [
              {
                prompt: "Make a first draft of the promo animation storyboard.",
                title: "Promo draft",
              },
              { prompt: "Render the final promo animation for publishing.", title: "Promo final" },
            ],
            clientRequestId: "route-create",
          }),
        );
        const creates = (yield* Ref.get(dispatched)).filter(
          (command) => command.type === "thread.create",
        );
        assert.equal(creates[0]?.modelSelection?.model, "claude-sonnet-5-5");
        assert.equal(creates[0]?.routing?.taskClass, "animation-draft");
        assert.equal(creates[1]?.modelSelection?.model, "claude-opus-5-5");
        assert.equal(creates[1]?.routing?.taskClass, "animation-final");
        assert.equal(result.threads[0]?.routing?.selection.model, "claude-sonnet-5-5");
      }),
    ),
  );
});

// Threads create_threads makes are top-level conversations: in a narrow
// personal project no agent request or saved project model may land one on a
// provider that cannot enforce the no-shell mode (1687 AC-05, round 8).
describe("create_threads in a narrow personal project", () => {
  it.effect("refuses an explicit target on a provider that does not enforce narrow mode", () =>
    run({ narrow: true }, (service, dispatched) =>
      Effect.gen(function* () {
        const error = yield* service
          .createThreads(scope, {
            threads: [
              {
                prompt: "Summarize my inbox.",
                title: "Inbox",
                target: { providerInstanceId: copilot, model: "claude-sonnet-5.5" },
              },
            ],
            clientRequestId: "narrow-create-explicit",
          })
          .pipe(Effect.flip);
        assert.equal(error.code, "invalid_request");
        assert.include(error.message, "providers that enforce it");
        assert.equal(
          (yield* Ref.get(dispatched)).filter((command) => command.type === "thread.create").length,
          0,
        );
      }),
    ),
  );

  it.effect("reroutes the project's own saved model onto the enforcing provider", () =>
    run(
      { narrow: true, projectModel: { instanceId: copilot, model: "claude-opus-5.5" } },
      (service, dispatched) =>
        Effect.gen(function* () {
          launchedOrThrow(
            yield* service.createThreads(scope, {
              threads: [{ prompt: "Draft a reply.", title: "Reply" }],
              clientRequestId: "narrow-create-project-model",
            }),
          );
          const create = (yield* Ref.get(dispatched)).find(
            (command) => command.type === "thread.create",
          );
          assert.equal(create?.modelSelection?.instanceId, claude);
        }),
    ),
  );

  it.effect("creates an unnamed thread on the enforcing provider", () =>
    run({ narrow: true }, (service, dispatched) =>
      Effect.gen(function* () {
        launchedOrThrow(
          yield* service.createThreads(scope, {
            threads: [{ prompt: "Draft a reply to the latest email.", title: "Reply" }],
            clientRequestId: "narrow-create-auto",
          }),
        );
        const create = (yield* Ref.get(dispatched)).find(
          (command) => command.type === "thread.create",
        );
        assert.equal(create?.modelSelection?.instanceId, claude);
      }),
    ),
  );
});

describe("OrchestratorMcpService review delegation", () => {
  const codex = ProviderInstanceId.make("codex");
  const withCodex = (used: number): ReadonlyArray<ServerProvider> => [
    ...providers,
    {
      ...provider(codex, "codex", [
        ["gpt-6.1-sol", "GPT-6.1 Sol"],
        ["gpt-6-luna", "GPT-6 Luna"],
      ]),
      usageLimits: {
        checkedAt: DateTime.formatIso(DateTime.nowUnsafe()),
        windows: [
          {
            id: "seven_day",
            kind: "weekly",
            label: "Weekly",
            usedPercent: used,
            resetsAt: "2099-12-05T01:55:06.000Z",
          },
        ],
      },
    } as ServerProvider,
  ];
  const reviewers = [
    { instanceId: claude, model: "claude-sonnet-5-5" },
    { instanceId: codex, model: "gpt-6.1-sol" },
  ];

  it.effect(
    "sends a Claude thread's review to GPT-6.1 Sol from the reviewer order and says so",
    () =>
      run({ providers: withCodex(3), reviewers }, (service, dispatched) =>
        Effect.gen(function* () {
          const result = launchedOrThrow(
            yield* service.delegateTask(scope, {
              task: "Review PR 345.",
              taskClass: "review",
              mode: "async",
              clientRequestId: "review-pick",
            }),
          );
          const request = yield* delegated(dispatched);
          // A listed reviewer with no effort runs at Medium, the nearest level here being High.
          assert.equal(request.modelSelection?.instanceId, codex);
          assert.equal(request.modelSelection?.model, "gpt-6.1-sol");
          assert.deepEqual((request.modelSelection as { options?: unknown } | undefined)?.options, [
            { id: "effort", value: "high" },
          ]);
          assert.include(
            request.task ?? "",
            "reviewing work written by Claude Opus 5.5 on claudeAgent (Claude)",
          );
          assert.include(request.task ?? "", "specweave review --record");
          // The child keeps its family: limit fallback cannot move it to Claude.
          assert.equal(request.routing?.reviewFamily, "openai");
          assert.equal(request.routing?.taskClass, "review");
          assert.isFalse(request.routing?.moved);
          assert.equal(result.review?.reviewerFamily, "openai");
          assert.equal(result.review?.chosenBy, "review-order");
          // Sonnet, then the same Sonnet through Copilot: both the author's family.
          assert.deepEqual(
            result.review?.skipped.map((skip) => skip.reason),
            ["same model family as the work", "same model family as the work"],
          );
          assert.equal(result.review?.skipped[0]?.reviewer, "Claude Sonnet 5.5 on claudeAgent");
        }),
      ),
  );

  it.effect("refuses instead of falling back to Claude when the OpenAI reviewer is full", () =>
    run({ providers: withCodex(100), reviewers }, (service, dispatched) =>
      Effect.gen(function* () {
        const failure = yield* service
          .delegateTask(scope, {
            task: "Review PR 345.",
            role: "review",
            mode: "async",
            clientRequestId: "review-none",
          })
          .pipe(Effect.flip);
        assert.equal(failure.code, "model_unavailable");
        assert.include(failure.message, "GPT-6.1 Sol on codex is usage full");
        assert.include(failure.message, "Nothing was started");
        assert.isUndefined(yield* delegated(dispatched));
      }),
    ),
  );

  it.effect("refuses an explicit Ultrafast the policy's reviewer does not list (1570)", () =>
    run({ providers: withCodex(3), reviewers }, (service, dispatched) =>
      Effect.gen(function* () {
        const failure = yield* service
          .delegateTask(scope, {
            task: "Review PR 345.",
            taskClass: "review",
            mode: "async",
            clientRequestId: "review-ultrafast",
            target: { options: [{ id: "serviceTier", value: "ultrafast" }] },
          })
          .pipe(Effect.flip);
        assert.equal(failure.code, "invalid_request");
        assert.include(failure.message, 'Codex speed "ultrafast" is unavailable for gpt-6.1-sol');
        assert.isUndefined(yield* delegated(dispatched));
      }),
    ),
  );

  it.effect("launches the policy's reviewer on an explicit Standard (1570)", () =>
    run({ providers: withCodex(3), reviewers }, (service, dispatched) =>
      Effect.gen(function* () {
        launchedOrThrow(
          yield* service.delegateTask(scope, {
            task: "Review PR 345.",
            taskClass: "review",
            mode: "async",
            clientRequestId: "review-standard",
            target: { options: [{ id: "serviceTier", value: "default" }] },
          }),
        );
        const request = yield* delegated(dispatched);
        assert.equal(request.modelSelection?.model, "gpt-6.1-sol");
        const options = (request.modelSelection as { options?: ReadonlyArray<{ id: string }> })
          .options;
        assert.isFalse(options?.some(({ id }) => id === "serviceTier") ?? false);
      }),
    ),
  );

  it.effect("runs a named same-family reviewer as asked and warns", () =>
    run({ providers: withCodex(3), reviewers }, (service, dispatched) =>
      Effect.gen(function* () {
        const result = launchedOrThrow(
          yield* service.delegateTask(scope, {
            task: "Review PR 345.",
            taskClass: "review",
            target: { providerInstanceId: claude, model: "claude-sonnet-5-5" },
            mode: "async",
            clientRequestId: "review-named",
          }),
        );
        const request = yield* delegated(dispatched);
        assert.equal(request.modelSelection?.model, "claude-sonnet-5-5");
        assert.equal(request.routing?.reviewFamily, "claude");
        assert.equal(result.review?.chosenBy, "caller");
        assert.isFalse(result.review?.crossFamily);
        assert.include(result.review?.warning ?? "", "not a cross-family review");
      }),
    ),
  );
});

describe("OrchestratorMcpService review rounds", () => {
  const title = "PR #1099 review: Keys bar";
  const earlierRound = (index: number, routing: unknown = { taskClass: "review" }) => ({
    id: NodeId.make(`node:earlier-review-${index}`),
    threadId: parentThreadId,
    runId: RunId.make(`run:earlier-${index}`),
    origin: "app_owned",
    childThreadId: ThreadId.make(`thread:earlier-review-${index}`),
    title,
    routing,
    status: "completed",
  });
  const requestId = RuntimeRequestId.make("ask-user:round-4");
  const answerMessageId = questionAnswerMessageId(requestId);
  const cardAnswer = (presence: "person" | "code", earlier = 3) => ({
    subagents: Array.from({ length: earlier }, (_, index) => earlierRound(index + 1)),
    userMessageId: answerMessageId,
    messages: [
      {
        id: answerMessageId,
        threadId: parentThreadId,
        role: "user",
        createdBy: "user",
        creationSource: "server",
        text: "Run one more review",
      },
    ],
    turnItems: [
      {
        type: "user_input_request",
        requestId,
        questions: [],
        questionAnswer: { answers: {}, answeredBy: { presence } },
      },
    ],
  });
  const delegateRound4 = (service: OrchestratorMcpService.OrchestratorMcpService["Service"]) =>
    service
      .delegateTask(scope, {
        task: "Review PR 1099 again.",
        title,
        taskClass: "review",
        // A named reviewer: this harness has no other family to pick from.
        target: { providerInstanceId: claude, model: "claude-sonnet-5-5" },
        mode: "async",
        clientRequestId: "round-4",
      })
      .pipe(Effect.result);

  it.effect("runs round 4 with no person involved (1672)", () =>
    run({ parent: cardAnswer("code") }, (service, dispatched) =>
      Effect.gen(function* () {
        const result = yield* delegateRound4(service);
        assert.isTrue(Result.isSuccess(result));
        assert.equal((yield* delegated(dispatched)).type, "delegated_task.request");
      }),
    ),
  );

  it.effect("stops a worker by itself at the loop ceiling, without naming the owner", () =>
    run({ parent: cardAnswer("code", 6), coordinator: false }, (service, dispatched) =>
      Effect.gen(function* () {
        const result = yield* delegateRound4(service);
        assert.isTrue(Result.isFailure(result));
        const text = JSON.stringify(result);
        assert.include(text, "already ran 6 rounds on a standard change");
        assert.notMatch(text, /owner|ask_user|approv/iu);
        assert.isUndefined(
          (yield* Ref.get(dispatched)).find((command) => command.type === "delegated_task.request"),
        );
      }),
    ),
  );

  // m1, December 5, 2026: a worker's message woke the EasyChamp coordinator,
  // which delegated the re-review of Console PR #605 itself, was refused and
  // put "Approve the final re-review" to the owner.
  const wokenByWorker = (earlier: number, thisRun = 0) => {
    const wakeId = "message:worker-asks-for-re-review";
    return {
      subagents: [
        ...Array.from({ length: earlier }, (_, index) => earlierRound(index + 1)),
        ...Array.from({ length: thisRun }, (_, index) => ({
          ...earlierRound(earlier + index + 1),
          runId: parentRunId,
        })),
      ],
      userMessageId: wakeId,
      messages: [
        {
          id: wakeId,
          threadId: parentThreadId,
          role: "user",
          createdBy: "agent",
          creationSource: "mcp",
          senderThreadId: ThreadId.make("thread:worker-console-pr-605"),
          text: "Please route required re-review on final head when admitted.",
        },
      ],
    };
  };

  it.effect("starts a coordinator's own round past the ceiling, whoever woke it (1677)", () =>
    run({ parent: wokenByWorker(6) }, (service, dispatched) =>
      Effect.gen(function* () {
        const result = yield* delegateRound4(service);
        assert.isTrue(Result.isSuccess(result));
        assert.equal((yield* delegated(dispatched)).type, "delegated_task.request");
      }),
    ),
  );

  it.effect("gives a coordinator one such round in a run and words the stop for a lead", () =>
    run({ parent: wokenByWorker(6, 1) }, (service, dispatched) =>
      Effect.gen(function* () {
        const result = yield* delegateRound4(service);
        assert.isTrue(Result.isFailure(result));
        const text = JSON.stringify(result);
        assert.include(text, "You lead this work");
        assert.notInclude(text, "the project coordinator reads it");
        assert.notMatch(text, /owner|ask_user|approv|the user|a card/iu);
        assert.isUndefined(
          (yield* Ref.get(dispatched)).find((command) => command.type === "delegated_task.request"),
        );
      }),
    ),
  );

  it.effect("still stops a worker that a worker's message woke", () =>
    run({ parent: wokenByWorker(6), coordinator: false }, (service) =>
      Effect.gen(function* () {
        const result = yield* delegateRound4(service);
        assert.isTrue(Result.isFailure(result));
        assert.include(JSON.stringify(result), "the project coordinator reads it");
      }),
    ),
  );

  it.effect("runs one round past the ceiling when a person's own message started the run", () =>
    run({ parent: cardAnswer("person", 6), coordinator: false }, (service, dispatched) =>
      Effect.gen(function* () {
        const result = yield* delegateRound4(service);
        assert.isTrue(Result.isSuccess(result));
        assert.equal((yield* delegated(dispatched)).type, "delegated_task.request");
      }),
    ),
  );

  it.effect("does not count implementation work under the same title as review rounds", () =>
    run(
      {
        parent: {
          subagents: [
            earlierRound(1, { taskClass: "code" }),
            earlierRound(2, { taskClass: "code" }),
            earlierRound(3, undefined),
          ],
        },
      },
      (service, dispatched) =>
        Effect.gen(function* () {
          const result = yield* delegateRound4(service);
          assert.isTrue(Result.isSuccess(result));
          assert.equal((yield* delegated(dispatched)).type, "delegated_task.request");
        }),
    ),
  );
});

describe("OrchestratorMcpService review round count inputs", () => {
  it.effect("starts nothing when the thread's earlier reviews cannot be re-read", () =>
    run({ parent: { failTaskRefresh: true } }, (service, dispatched) =>
      Effect.gen(function* () {
        const result = yield* service
          .delegateTask(scope, {
            task: "Review PR 1099.",
            title: "PR #1099 review",
            taskClass: "review",
            target: { providerInstanceId: claude, model: "claude-sonnet-5-5" },
            mode: "async",
            clientRequestId: "refresh-fails",
          })
          .pipe(Effect.result);
        assert.isTrue(Result.isFailure(result));
        assert.include(JSON.stringify(result), "count rounds");
        assert.isUndefined(
          (yield* Ref.get(dispatched)).find((command) => command.type === "delegated_task.request"),
        );
      }),
    ),
  );

  it.effect("marks a review on a model of no known family as a review", () => {
    const local = ProviderInstanceId.make("opencode");
    return run(
      {
        providers: [...providers, provider(local, "opencode", [["mystery-reviewer-1", "Mystery"]])],
      },
      (service, dispatched) =>
        Effect.gen(function* () {
          yield* service.delegateTask(scope, {
            task: "Review PR 1099.",
            title: "PR #1099 review",
            taskClass: "review",
            target: { providerInstanceId: local, model: "mystery-reviewer-1" },
            mode: "async",
            clientRequestId: "other-family",
          });
          const request = yield* delegated(dispatched);
          assert.equal(request.modelSelection?.model, "mystery-reviewer-1");
          assert.equal(request.routing?.taskClass, "review");
        }),
    );
  });
});
