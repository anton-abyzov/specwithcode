import { assert, it } from "@effect/vitest";
import {
  DEFAULT_SERVER_SETTINGS,
  DEFAULT_TASK_ROUTING_SETTINGS,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";

import { fallbackSelectionKey } from "@specweave-studio/shared/modelTiers";
import { LimitSourceHoldsShared, UnopenableHolds } from "../orchestration-v2/UnopenableHolds.ts";
import { UNOPENABLE_HOLD_MS } from "../orchestration-v2/unopenableFallback.ts";
import { projectFixture } from "./ProjectWorkspace.testkit.ts";
import type * as ServerSettings from "../serverSettings.ts";
import * as ModelLanes from "@specweave-studio/shared/modelLanes";
import { vi } from "vite-plus/test";
import {
  autoRoutingApplies,
  COMPLEX_FREE_BASELINE_PREFIX,
  COMPLEX_UNAVAILABLE_PREFIX,
  routedTarget,
  routeWorkerTask,
  targetPinsModel,
} from "./TaskRouting.ts";

// The real resolver, counted: a Complex miss runs at most one more pass (1934).
vi.mock("@specweave-studio/shared/modelLanes", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@specweave-studio/shared/modelLanes")>();
  return { ...actual, resolveLaneRouting: vi.fn(actual.resolveLaneRouting) };
});

const projectId = ProjectId.make("project:paid-preference");
const claudeMax = ProviderInstanceId.make("claudeAgent");
const claudeApi = ProviderInstanceId.make("claude-api");

const instance = (
  instanceId: ProviderInstanceId,
  auth: ServerProvider["auth"],
  over: Partial<ServerProvider> = {},
): ServerProvider => ({
  instanceId,
  driver: ProviderDriverKind.make("claudeAgent"),
  enabled: true,
  installed: true,
  version: "test",
  status: "ready",
  auth,
  checkedAt: "2026-10-25T00:00:00.000Z",
  models: [
    { slug: "claude-opus-5-5", name: "Claude Opus 5.5", isCustom: false, capabilities: null },
  ],
  slashCommands: [],
  skills: [],
  ...over,
});

const providers = [
  instance(claudeMax, { status: "authenticated", type: "max" }),
  instance(claudeApi, { status: "authenticated", type: "apiKey", apiKeyBilling: true }),
];

/** Settings with empty lanes and one learned rule naming `instanceId`; Auto off unless asked. */
const settingsPreferring = (
  instanceId: ProviderInstanceId,
  over: {
    readonly recordedBy?: "person" | "coordinator";
    readonly auto?: boolean;
  } = {},
) =>
  Option.some({
    getSettings: Effect.succeed({
      ...DEFAULT_SERVER_SETTINGS,
      // Explicit one-model mode, as the 1653 migration leaves pinned projects.
      threadModelMode: "model",
      projectSettingsOverrides: {
        [projectId]: {
          learnedModelPreferences: [
            {
              id: "pref-coordinator",
              keywords: [],
              lane: "routine" as const,
              action: {
                kind: "prefer" as const,
                model: { instanceId, model: "claude-opus-5-5" },
              },
              ...(over.recordedBy === undefined ? {} : { recordedBy: over.recordedBy }),
              createdAt: "2026-10-25T00:00:00.000Z",
            },
          ],
          ...(over.auto
            ? {
                taskRouting: { ...DEFAULT_TASK_ROUTING_SETTINGS, mode: "auto" as const },
                providerLimitSwitchAtPercent: 95,
              }
            : {}),
        },
      },
    }),
  } as unknown as ServerSettings.ServerSettingsService["Service"]);

const route = (
  instanceId: ProviderInstanceId,
  over: Parameters<typeof settingsPreferring>[1] = {},
  routeProviders: ReadonlyArray<ServerProvider> = providers,
) =>
  routeWorkerTask({
    project: projectFixture(projectId),
    baseline: { instanceId: claudeMax, model: "claude-opus-5-5" },
    providers: routeProviders,
    task: { title: "Fix typo", text: "Fix the typo in README" },
    laneHint: "routine",
    settings: settingsPreferring(instanceId, over),
  });

it.effect("keeps a worker off API credits that only a learned preference names", () =>
  Effect.gen(function* () {
    // Refused for billing, the rule counts as absent: Auto is off and the
    // lanes are empty, so the worker keeps its own model.
    assert.isNull(yield* route(claudeApi));
    assert.isNull(yield* route(claudeApi, { recordedBy: "coordinator" }));
  }),
);

it.effect("follows the person's own Prefer rule onto a per-token model", () =>
  Effect.gen(function* () {
    const decision = yield* route(claudeApi, { recordedBy: "person" });
    assert.isTrue(decision?.moved);
    assert.strictEqual(decision?.selection.instanceId, claudeApi);
    assert.strictEqual(decision?.modelBilling, "api");
  }),
);

it.effect("lets Auto decide past a refused rule instead of failing the launch", () =>
  Effect.gen(function* () {
    // The baseline subscription is past the 95% switch threshold. Before,
    // the refused rule alone set the lanes, found no model and threw
    // model_unavailable without asking Auto.
    const busyMax = instance(
      claudeMax,
      { status: "authenticated", type: "max" },
      {
        usageLimits: {
          checkedAt: "2026-10-25T00:00:00.000Z",
          windows: [
            {
              id: "five_hour",
              kind: "session",
              label: "Session",
              usedPercent: 96,
              resetsAt: "2099-10-25T05:00:00.000Z",
            },
          ],
        },
      },
    );
    yield* TestClock.setTime(Date.parse("2026-10-25T01:00:00.000Z"));
    const decision = yield* route(claudeApi, { auto: true }, [busyMax, providers[1]!]);
    assert.isNotNull(decision);
    // Auto's own decision (no lane), never the refused per-token model.
    assert.isUndefined(decision!.lane);
    assert.notStrictEqual(decision!.selection.instanceId, claudeApi);
    assert.strictEqual(decision!.modelBilling, "subscription");
  }),
);

it.effect("still follows a learned preference for a subscription", () =>
  Effect.gen(function* () {
    const decision = yield* route(claudeMax);
    assert.strictEqual(decision?.selection.instanceId, claudeMax);
    assert.strictEqual(decision?.modelBilling, "subscription");
  }),
);

const sonnet = {
  slug: "claude-sonnet-5-5",
  name: "Claude Sonnet 5.5",
  isCustom: false,
  capabilities: null,
};
const laneProviders = [
  instance(
    claudeMax,
    { status: "authenticated", type: "max" },
    {
      models: [
        { slug: "claude-opus-5-5", name: "Claude Opus 5.5", isCustom: false, capabilities: null },
        sonnet,
      ],
    },
  ),
];
const settingsWithLanesAndJev = Option.some({
  getSettings: Effect.succeed({
    ...DEFAULT_SERVER_SETTINGS,
    decisionModel: { provider: "typesafe" as const, model: "", apiKey: "ts-key" },
    projectSettingsOverrides: {
      [projectId]: {
        modelLanes: {
          complex: [{ instanceId: claudeMax, model: "claude-opus-5-5" }],
          routine: [{ instanceId: claudeMax, model: "claude-sonnet-5-5" }],
        },
      },
    },
  }),
} as unknown as ServerSettings.ServerSettingsService["Service"]);

const jevAnswering = (lane: "complex" | "routine", probability: number) => {
  const calls: Array<{ readonly authorization: string | null; readonly body: unknown }> = [];
  const send = (async (_url: string, options?: RequestInit) => {
    calls.push({
      authorization: new Headers(options?.headers).get("authorization"),
      body: JSON.parse(String(options?.body)),
    });
    return Response.json({
      model: "jev-latest",
      answers: {
        lane: {
          type: "choice",
          choice: lane,
          confidence: probability,
          probabilities: {
            [lane]: probability,
            [lane === "complex" ? "routine" : "complex"]: 1 - probability,
          },
        },
        taskClass: {
          type: "choice",
          choice: "general",
          confidence: 0.9,
          probabilities: { general: 0.9 },
        },
      },
    });
  }) as typeof fetch;
  return { send, calls };
};

const routeWithJev = (send: typeof fetch, laneHint?: "complex" | "routine") =>
  routeWorkerTask({
    project: projectFixture(projectId),
    baseline: { instanceId: claudeMax, model: "claude-sonnet-5-5" },
    providers: laneProviders,
    task: { title: "Changelog", text: "Update the changelog for 1.0.80" },
    laneHint,
    settings: settingsWithLanesAndJev,
    decisionFetch: send,
  });

it.effect("asks the decision model for the lane the rules would guess", () =>
  Effect.gen(function* () {
    const jev = jevAnswering("complex", 0.88);
    const decision = yield* routeWithJev(jev.send);
    assert.strictEqual(decision?.lane, "complex");
    assert.strictEqual(decision?.selection.model, "claude-opus-5-5");
    assert.include(decision?.reason ?? "", "the decision model judged it (88%)");
    assert.strictEqual(jev.calls.length, 1);
    assert.strictEqual(jev.calls[0]?.authorization, "Bearer ts-key");
    assert.deepInclude(jev.calls[0]?.body as object, { model: "jev-latest" });
  }),
);

it.effect("keeps the rules' lane when the decision model is unsure or fails", () =>
  Effect.gen(function* () {
    const unsure = yield* routeWithJev(jevAnswering("complex", 0.6).send);
    assert.strictEqual(unsure?.lane, "routine");
    const down = yield* routeWithJev((async () => {
      throw new Error("offline");
    }) as typeof fetch);
    assert.strictEqual(down?.lane, "routine");
  }),
);

it.effect("never asks the decision model when the coordinator named the lane", () =>
  Effect.gen(function* () {
    const jev = jevAnswering("routine", 0.99);
    const decision = yield* routeWithJev(jev.send, "complex");
    assert.strictEqual(decision?.lane, "complex");
    assert.strictEqual(jev.calls.length, 0);
  }),
);

const codexSub = ProviderInstanceId.make("codex");
const trackProviders = [
  instance(claudeMax, { status: "authenticated", type: "max" }),
  instance(
    codexSub,
    { status: "authenticated", type: "chatgpt" },
    {
      driver: ProviderDriverKind.make("codex"),
      models: [{ slug: "gpt-6.1-sol", name: "GPT-6.1 Sol", isCustom: false, capabilities: null }],
    },
  ),
];
const settingsWithMode = (mode: "tracks" | "model") =>
  Option.some({
    getSettings: Effect.succeed({
      ...DEFAULT_SERVER_SETTINGS,
      projectSettingsOverrides: { [projectId]: { threadModelMode: mode } },
    }),
  } as unknown as ServerSettings.ServerSettingsService["Service"]);
const routeFromSol = (mode: "tracks" | "model") =>
  routeWorkerTask({
    project: projectFixture(projectId),
    baseline: { instanceId: codexSub, model: "gpt-6.1-sol" },
    providers: trackProviders,
    task: { title: "Fix typo", text: "Fix the typo in README" },
    laneHint: "routine",
    settings: settingsWithMode(mode),
  });

it.effect("starts a Tracks project's worker on the first available Daily entry", () =>
  Effect.gen(function* () {
    // Nobody saved a track: the built-in Daily order (Opus 5.5 first) decides.
    const decision = yield* routeFromSol("tracks");
    assert.isTrue(decision?.moved);
    assert.strictEqual(decision?.selection.instanceId, claudeMax);
    assert.strictEqual(decision?.selection.model, "claude-opus-5-5");
  }),
);

it.effect("skips only the refused model even when the account has room", () =>
  Effect.gen(function* () {
    const key = fallbackSelectionKey({ instanceId: claudeMax, model: "claude-opus-5-5" });
    const decision = yield* routeWithJev(jevAnswering("routine", 1).send, "complex").pipe(
      Effect.provideService(LimitSourceHoldsShared, {
        get: Effect.succeed(new Map([[key, Number.MAX_SAFE_INTEGER]])),
        set: () => Effect.void,
      }),
    );
    assert.strictEqual(decision?.selection.model, "claude-sonnet-5-5");
    assert.strictEqual(decision?.selection.instanceId, claudeMax);
  }),
);

it.effect("skips a failed Daily provider until its open hold expires", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(UNOPENABLE_HOLD_MS - 1);
    assert.strictEqual((yield* routeFromSol("tracks"))?.selection.instanceId, codexSub);
    yield* TestClock.setTime(UNOPENABLE_HOLD_MS);
    assert.strictEqual((yield* routeFromSol("tracks"))?.selection.instanceId, claudeMax);
  }).pipe(
    Effect.provideService(UnopenableHolds, {
      get: Effect.succeed(new Map([[claudeMax, 0]])),
      set: () => Effect.void,
    }),
  ),
);

it.effect("starts a Tracks worker at Medium when its Daily entry names no effort", () =>
  Effect.gen(function* () {
    const levels = {
      optionDescriptors: [
        {
          id: "effort",
          label: "Reasoning",
          type: "select" as const,
          options: [
            { id: "low", label: "Low" },
            { id: "medium", label: "Medium" },
            { id: "high", label: "High", isDefault: true },
          ],
        },
      ],
    };
    const claude = trackProviders[0]!;
    const decision = yield* routeWorkerTask({
      project: projectFixture(projectId),
      baseline: {
        instanceId: codexSub,
        model: "gpt-6.1-sol",
        options: [{ id: "reasoningEffort", value: "high" }],
      },
      providers: [
        {
          ...claude,
          models: claude.models.map((model) => ({ ...model, capabilities: levels })),
        },
        trackProviders[1]!,
      ],
      task: { title: "Fix typo", text: "Fix the typo in README" },
      laneHint: "routine",
      settings: Option.some({
        getSettings: Effect.succeed({
          ...DEFAULT_SERVER_SETTINGS,
          projectSettingsOverrides: {
            [projectId]: {
              threadModelMode: "tracks",
              modelLanes: { routine: [{ instanceId: claudeMax, model: "claude-opus-5-5" }] },
            },
          },
        }),
      } as unknown as ServerSettings.ServerSettingsService["Service"]),
    });
    assert.isTrue(decision?.moved);
    assert.deepStrictEqual(decision?.selection.options, [{ id: "effort", value: "medium" }]);
    // The Models page shows Medium, the worker starts at Medium, not the baseline's High.
    assert.strictEqual(routedTarget(decision!, undefined)?.effort, "medium");
    // An effort the coordinator named still wins.
    assert.strictEqual(routedTarget(decision!, { effort: "low" } as never)?.effort, "low");
  }),
);

it.effect("leaves a One model project's worker alone while no track is saved", () =>
  Effect.gen(function* () {
    assert.isNull(yield* routeFromSol("model"));
  }),
);

const copilotAgent = ProviderInstanceId.make("copilot");
const opusModel = {
  slug: "claude-opus-5.5",
  name: "Claude Opus 5.5",
  isCustom: false,
  capabilities: null,
};
const copilotWithOpus = instance(copilotAgent, { status: "authenticated" }, {
  driver: ProviderDriverKind.make("acpRegistry"),
  iconUrl: "https://cdn.agentclientprotocol.com/registry/v1/latest/github-copilot-cli.svg",
  models: [opusModel],
} as Partial<ServerProvider>);
const signedOut = (provider: ServerProvider): ServerProvider => ({
  ...provider,
  auth: { status: "unauthenticated" },
});

it.effect("runs a Daily model on its next account when the first one cannot take it", () =>
  Effect.gen(function* () {
    const decision = yield* routeWorkerTask({
      project: projectFixture(projectId),
      baseline: { instanceId: codexSub, model: "gpt-6.1-sol" },
      providers: [signedOut(trackProviders[0]!), trackProviders[1]!, copilotWithOpus],
      task: { title: "Fix typo", text: "Fix the typo in README" },
      laneHint: "routine",
      settings: settingsWithMode("tracks"),
    });
    // Opus stays the Daily pick: Copilot runs it while Claude is signed out.
    assert.strictEqual(decision?.selection.instanceId, copilotAgent);
    assert.strictEqual(decision?.selection.model, "claude-opus-5.5");
  }),
);

it.effect("starts hard work in a Tracks project on the Complex track", () =>
  Effect.gen(function* () {
    const fable = {
      slug: "claude-fable-5-2",
      name: "Claude Fable 5.2",
      isCustom: false,
      capabilities: null,
    };
    const decision = yield* routeWorkerTask({
      project: projectFixture(projectId),
      baseline: { instanceId: codexSub, model: "gpt-6.1-sol" },
      providers: [
        instance(
          claudeMax,
          { status: "authenticated", type: "max" },
          {
            models: [...trackProviders[0]!.models, fable],
          },
        ),
        trackProviders[1]!,
      ],
      task: { title: "Design the sync protocol", text: "Design the sync protocol" },
      laneHint: "complex",
      settings: settingsWithMode("tracks"),
    });
    assert.strictEqual(decision?.lane, "complex");
    assert.strictEqual(decision?.selection.model, "claude-fable-5-2");
  }),
);

it.effect("refuses a Tracks worker a per-token model nobody named for it", () =>
  Effect.gen(function* () {
    // Every plan account is signed out; the parent thread runs on an API key.
    const failure = yield* routeWorkerTask({
      project: projectFixture(projectId),
      baseline: { instanceId: claudeApi, model: "claude-opus-5-5" },
      providers: [
        signedOut(trackProviders[0]!),
        signedOut(trackProviders[1]!),
        instance(claudeApi, { status: "authenticated", type: "apiKey", apiKeyBilling: true }),
      ],
      task: { title: "Fix typo", text: "Fix the typo in README" },
      laneHint: "routine",
      settings: settingsWithMode("tracks"),
    }).pipe(Effect.flip);
    assert.strictEqual(failure.code, "model_unavailable");
    assert.include(failure.message, "billed per use");
  }),
);

it.effect("keeps a per-token model for a One model project's worker", () =>
  Effect.gen(function* () {
    const decision = yield* routeWorkerTask({
      project: projectFixture(projectId),
      baseline: { instanceId: claudeApi, model: "claude-opus-5-5" },
      providers,
      task: { title: "Fix typo", text: "Fix the typo in README" },
      laneHint: "routine",
      settings: settingsWithMode("model"),
    });
    assert.isNull(decision);
  }),
);

it.effect("refuses a per-token baseline on Tracks with Auto routing on too", () =>
  Effect.gen(function* () {
    // Only an API key lists a track model, so no track entry fits this machine.
    const failure = yield* routeWorkerTask({
      project: projectFixture(projectId),
      baseline: { instanceId: claudeApi, model: "claude-opus-5-5" },
      providers: [
        instance(claudeApi, { status: "authenticated", type: "apiKey", apiKeyBilling: true }),
      ],
      task: { title: "Fix typo", text: "Fix the typo in README" },
      laneHint: "routine",
      settings: Option.some({
        getSettings: Effect.succeed({
          ...DEFAULT_SERVER_SETTINGS,
          projectSettingsOverrides: {
            [projectId]: {
              threadModelMode: "tracks",
              taskRouting: { ...DEFAULT_TASK_ROUTING_SETTINGS, mode: "auto" },
            },
          },
        }),
      } as unknown as ServerSettings.ServerSettingsService["Service"]),
    }).pipe(Effect.flip);
    assert.strictEqual(failure.code, "model_unavailable");
  }),
);

// ── An empty Complex track and the Daily fallback switch (1934) ──────

const fableModel = {
  slug: "claude-fable-5-2",
  name: "Claude Fable 5.2",
  isCustom: false,
  capabilities: null,
};
const sonnetModel = {
  slug: "claude-sonnet-5-5",
  name: "Claude Sonnet 5.5",
  isCustom: false,
  capabilities: null,
};
const planClaude = instance(
  claudeMax,
  { status: "authenticated", type: "max" },
  { models: [...trackProviders[0]!.models, fableModel, sonnetModel] },
);
const planCodex = instance(
  codexSub,
  { status: "authenticated", type: "chatgpt" },
  {
    driver: ProviderDriverKind.make("codex"),
    models: [
      { slug: "gpt-6.1-sol", name: "GPT-6.1 Sol", isCustom: false, capabilities: null },
      { slug: "gpt-6-luna", name: "GPT-6 Luna", isCustom: false, capabilities: null },
    ],
  },
);
const perTokenClaude = instance(claudeApi, {
  status: "authenticated",
  type: "apiKey",
  apiKeyBilling: true,
});
const fullProviders = [planClaude, planCodex, perTokenClaude];
const opusHere = { instanceId: claudeMax, model: "claude-opus-5-5" };
const fableHere = { instanceId: claudeMax, model: "claude-fable-5-2" };
const solHere = { instanceId: codexSub, model: "gpt-6.1-sol" };
// Daily as a person might save it: a per-token row and the free model come first.
const dailyList = [
  { instanceId: claudeApi, model: "claude-opus-5-5" },
  { instanceId: codexSub, model: "gpt-6-luna" },
  opusHere,
  solHere,
];

const settingsWith = (
  machine: Record<string, unknown>,
  project: Record<string, unknown> = {},
  mode: "tracks" | "model" = "tracks",
) =>
  Option.some({
    getSettings: Effect.succeed({
      ...DEFAULT_SERVER_SETTINGS,
      modelLanes: { complex: [], routine: dailyList, ...machine },
      projectSettingsOverrides: { [projectId]: { threadModelMode: mode, ...project } },
    }),
  } as unknown as ServerSettings.ServerSettingsService["Service"]);

const routeHard = (
  settings: ReturnType<typeof settingsWith>,
  over: {
    readonly providers?: ReadonlyArray<ServerProvider>;
    readonly lane?: "complex" | "routine";
    readonly baseline?: { readonly instanceId: ProviderInstanceId; readonly model: string };
  } = {},
) =>
  routeWorkerTask({
    project: projectFixture(projectId),
    baseline: over.baseline ?? solHere,
    providers: over.providers ?? fullProviders,
    task: { title: "Design the sync protocol", text: "Design the sync protocol" },
    laneHint: over.lane ?? "complex",
    settings,
  });

const resolverCalls = () => vi.mocked(ModelLanes.resolveLaneRouting).mock.calls.length;

it.effect(
  "starts complex work on Daily when the Complex track was emptied, switch on by default",
  () =>
    Effect.gen(function* () {
      const decision = yield* routeHard(settingsWith({ complexEmpty: true }));
      // The per-token row and the free model come first on Daily: both are passed over.
      assert.deepStrictEqual(
        { instanceId: decision?.selection.instanceId, model: decision?.selection.model },
        opusHere,
      );
      assert.isTrue(decision?.moved);
      // Still Complex work: a later limit never drops it to a free model.
      assert.strictEqual(decision?.lane, "complex");
      assert.include(decision!.reason, "Complex had no model that can run");
      assert.include(decision!.reason, "the Complex track has no models");
      assert.include(decision!.reason, "started on the Daily track");
    }),
);

it.effect("starts complex work on Daily when every Complex entry is limited or not installed", () =>
  Effect.gen(function* () {
    const decision = yield* routeHard(
      settingsWith({
        complex: [
          fableHere,
          // Codex does not list it: not installed here.
          { instanceId: codexSub, model: "gpt-6.3-astra" },
        ],
      }),
    ).pipe(
      // Fable's own limit holds its source.
      Effect.provideService(LimitSourceHoldsShared, {
        get: Effect.succeed(new Map([[fallbackSelectionKey(fableHere), Number.MAX_SAFE_INTEGER]])),
        set: () => Effect.void,
      }),
    );
    assert.strictEqual(decision?.selection.model, "claude-opus-5-5");
    assert.strictEqual(decision?.selection.instanceId, claudeMax);
    assert.strictEqual(decision?.lane, "complex");
    assert.include(decision!.reason, "model at its usage limit");
    assert.isTrue(
      decision!.skipped!.some((entry) => entry.includes("not offered by this account")),
    );
  }),
);

it.effect("refuses complex work with the reason and the ways out when the switch is off", () =>
  Effect.gen(function* () {
    const failure = yield* routeHard(
      settingsWith({ complexEmpty: true, complexFallsBackToDaily: false }),
    ).pipe(Effect.flip);
    assert.strictEqual(failure.code, "model_unavailable");
    assert.isTrue(failure.message.startsWith(COMPLEX_UNAVAILABLE_PREFIX));
    assert.include(failure.message, "the Complex track has no models");
    assert.include(failure.message, '"Use Daily when Complex has no model" is off');
    assert.include(failure.message, "Add a model to the Complex track");
    assert.include(failure.message, "Settings > Models > Tracks");
    assert.include(failure.message, "or name a model");
    assert.notInclude(failure.message, "—");
  }),
);

it.effect("leaves routine work on Daily whatever Complex holds and the switch says", () =>
  Effect.gen(function* () {
    const decision = yield* routeHard(
      settingsWith({ complexEmpty: true, complexFallsBackToDaily: false }),
      { lane: "routine" },
    );
    assert.strictEqual(decision?.lane, "routine");
    // Daily's own order: the person's per-token row is theirs to start routine work on.
    assert.strictEqual(decision?.selection.instanceId, claudeApi);
    assert.notInclude(decision!.reason, "Complex had no model");
  }),
);

it.effect("ends after one Daily pass when Daily cannot run either, with today's outcome", () =>
  Effect.gen(function* () {
    const allOut = [signedOut(planClaude), signedOut(planCodex), perTokenClaude];
    // An emptied Complex stands where its list stood: the baseline cannot run
    // either, so the launch is refused as it is for a Complex list, not left
    // to fail on a signed-out model.
    const before = resolverCalls();
    const emptied = yield* routeHard(settingsWith({ complexEmpty: true }), {
      providers: allOut,
    }).pipe(Effect.flip);
    assert.strictEqual(resolverCalls() - before, 2);
    assert.strictEqual(emptied.code, "model_unavailable");
    assert.include(emptied.message, "No permitted complex model can run now");
    // A Complex track with entries: the baseline cannot run either, so the launch is refused.
    const again = resolverCalls();
    const failure = yield* routeHard(settingsWith({ complex: [fableHere] }), {
      providers: allOut,
    }).pipe(Effect.flip);
    assert.strictEqual(resolverCalls() - again, 2);
    assert.strictEqual(failure.code, "model_unavailable");
    assert.include(failure.message, "No permitted complex model can run now");
    // With no Daily entry that may take complex work, the Daily pass is not even run:
    // here only an API key runs Opus, and Luna is free.
    const onlyHeld = resolverCalls();
    assert.isNull(
      yield* routeHard(
        settingsWith({ complexEmpty: true, routine: [dailyList[0], dailyList[1]] }),
        {
          providers: [perTokenClaude, planCodex],
        },
      ),
    );
    assert.strictEqual(resolverCalls() - onlyHeld, 1);
  }),
);

const lunaHere = { instanceId: codexSub, model: "gpt-6-luna" };

it.effect("refuses complex work rather than keep a free baseline when Daily has nothing", () =>
  Effect.gen(function* () {
    // Complex emptied, the switch on, and Daily holds only the free model.
    const emptied = yield* routeHard(settingsWith({ complexEmpty: true, routine: [lunaHere] }), {
      baseline: lunaHere,
    }).pipe(Effect.flip);
    assert.strictEqual(emptied.code, "model_unavailable");
    assert.isTrue(emptied.message.startsWith(COMPLEX_FREE_BASELINE_PREFIX));
    assert.include(emptied.message, "gpt-6-luna is a free model, which never takes complex work");
    // Complex has a list, but its only entry is at its limit.
    const listed = yield* routeHard(settingsWith({ complex: [fableHere], routine: [lunaHere] }), {
      baseline: lunaHere,
    }).pipe(
      Effect.provideService(LimitSourceHoldsShared, {
        get: Effect.succeed(new Map([[fallbackSelectionKey(fableHere), Number.MAX_SAFE_INTEGER]])),
        set: () => Effect.void,
      }),
      Effect.flip,
    );
    assert.isTrue(listed.message.startsWith(COMPLEX_FREE_BASELINE_PREFIX));
    // A non-free baseline the plan runs keeps today's outcome: the caller's model.
    assert.isNull(
      yield* routeHard(settingsWith({ complexEmpty: true, routine: [lunaHere] }), {
        baseline: solHere,
      }),
    );
    // Routine work on the free model is Daily's own choice, untouched.
    const routine = yield* routeHard(settingsWith({ complexEmpty: true, routine: [lunaHere] }), {
      baseline: lunaHere,
      lane: "routine",
    });
    assert.strictEqual(routine?.selection.model, "gpt-6-luna");
  }),
);

it.effect("refuses complex work with the switch off when the built-in orders fit to nothing", () =>
  Effect.gen(function* () {
    const custom = { instanceId: claudeMax, model: "my-local-model" };
    const customOnly = [
      instance(
        claudeMax,
        { status: "authenticated", type: "max" },
        {
          models: [
            { slug: custom.model, name: "My local model", isCustom: true, capabilities: null },
          ],
        },
      ),
    ];
    const off = settingsWith({ complexFallsBackToDaily: false, routine: [] });
    const failure = yield* routeHard(off, { providers: customOnly, baseline: custom }).pipe(
      Effect.flip,
    );
    assert.isTrue(failure.message.startsWith(COMPLEX_UNAVAILABLE_PREFIX));
    assert.include(failure.message, "no Complex model is installed here");
    // Routine work keeps the caller's model, as before.
    assert.isNull(
      yield* routeHard(off, { providers: customOnly, baseline: custom, lane: "routine" }),
    );
    // A project that is not on Tracks is untouched by the switch.
    assert.isNull(
      yield* routeHard(settingsWith({ complexFallsBackToDaily: false, routine: [] }, {}, "model"), {
        providers: customOnly,
        baseline: custom,
      }),
    );
    // With the switch on, nothing fits and the caller keeps its model, as before.
    assert.isNull(
      yield* routeHard(settingsWith({ routine: [] }), { providers: customOnly, baseline: custom }),
    );
  }),
);

it.effect("follows a project's switch and Complex list separately from the machine's", () =>
  Effect.gen(function* () {
    // The machine emptied Complex; the project turns only the switch off: refused.
    const switchOnly = yield* routeHard(
      settingsWith({ complexEmpty: true }, { modelLanes: { complexFallsBackToDaily: false } }),
    ).pipe(Effect.flip);
    assert.isTrue(switchOnly.message.startsWith(COMPLEX_UNAVAILABLE_PREFIX));
    // The machine's switch is off; the project's own Complex list runs.
    const ownList = yield* routeHard(
      settingsWith({ complexFallsBackToDaily: false }, { modelLanes: { complex: [fableHere] } }),
    );
    assert.strictEqual(ownList?.selection.model, "claude-fable-5-2");
    // The machine's switch still holds for the project's list when it cannot run.
    const ownListOut = yield* routeHard(
      settingsWith({ complexFallsBackToDaily: false }, { modelLanes: { complex: [fableHere] } }),
      { providers: [signedOut(planClaude), planCodex] },
    ).pipe(Effect.flip);
    assert.isTrue(ownListOut.message.startsWith(COMPLEX_UNAVAILABLE_PREFIX));
    // The project turns the switch back on over the machine's off.
    const projectOn = yield* routeHard(
      settingsWith(
        { complexEmpty: true, complexFallsBackToDaily: false },
        { modelLanes: { complexFallsBackToDaily: true } },
      ),
    );
    assert.strictEqual(projectOn?.selection.model, "claude-opus-5-5");
    // A project's own `complex: []` is the built-in order, over the machine's empty track.
    const builtIn = yield* routeHard(
      settingsWith({ complexEmpty: true }, { modelLanes: { complex: [] } }),
    );
    assert.strictEqual(builtIn?.selection.model, "claude-fable-5-2");
  }),
);

it.effect("changes nothing for a One model project", () =>
  Effect.gen(function* () {
    assert.isNull(
      yield* routeHard(
        settingsWith(
          { complexEmpty: true, complexFallsBackToDaily: false, routine: [] },
          {},
          "model",
        ),
      ),
    );
  }),
);

it("skips routing for a named model, provider or driver, whatever the switch says", () => {
  for (const target of [
    { model: "claude-fable-5-2" },
    { providerInstanceId: claudeMax },
    { driverKind: "codex" },
  ]) {
    const pinned = targetPinsModel(target as never);
    assert.isTrue(pinned);
    assert.isFalse(
      autoRoutingApplies({ pinned, isCoordinator: true, taskClass: undefined, tracks: true }),
    );
  }
});
