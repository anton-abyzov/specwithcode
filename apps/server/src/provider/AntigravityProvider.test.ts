import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import {
  ANTIGRAVITY_DEFAULT_MODEL,
  AntigravitySettings,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderSetupError,
  type ServerProviderModel,
} from "@specweave-studio/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as EffectAcpErrors from "@specweave-studio/effect-acp/errors";
import type * as EffectAcpSchema from "@specweave-studio/effect-acp/compat";

import * as BackgroundPolicy from "../background/BackgroundPolicy.ts";
import * as ServerSettings from "../serverSettings.ts";
import type { AcpSessionRuntimeStartResult } from "./acp/AcpSessionRuntime.ts";
import { applyModelManifest, BUNDLED_MODEL_MANIFEST } from "./ModelManifest.ts";
import {
  buildAntigravityModelsFromSession,
  makeAntigravityProvider,
} from "./AntigravityProvider.ts";
import { parseAntigravityUsageJson } from "./antigravityUsageLimits.ts";

const decodeSettings = Schema.decodeSync(AntigravitySettings);
const instanceId = ProviderInstanceId.make("antigravity-test");
const driver = ProviderDriverKind.make("antigravity");

const initializeResult = {
  protocolVersion: 1,
  agentCapabilities: {
    loadSession: true,
    promptCapabilities: { image: true, audio: true, embeddedContext: true },
    sessionCapabilities: { list: {}, resume: {} },
  },
  authMethods: [{ id: "oauth-personal", name: "Log in with Google" }],
  agentInfo: {
    name: "antigravity-acp",
    title: "Google Antigravity",
    version: "agy_acp_server_20260818_01_RC01",
  },
} satisfies EffectAcpSchema.InitializeResponse;

const modelOptions = [
  { value: "gemini-3.8-flash-high", name: "Gemini 3.8 Flash (High)" },
  { value: "gemini-3.8-flash-medium", name: "Gemini 3.8 Flash (Medium)" },
  { value: "gemini-3.8-flash-low", name: "Gemini 3.8 Flash (Low)" },
  { value: "gemini-3.7-flash-high", name: "Gemini 3.7 Flash (High)" },
  { value: "gemini-3.7-flash-medium", name: "Gemini 3.7 Flash (Medium)" },
  { value: "gemini-3.7-flash-low", name: "Gemini 3.7 Flash (Low)" },
  { value: "gemini-3.6-flash-high", name: "Gemini 3.6 Flash (High)" },
  { value: "gemini-3.6-flash-medium", name: "Gemini 3.6 Flash (Medium)" },
  { value: "gemini-3.6-flash-low", name: "Gemini 3.6 Flash (Low)" },
  { value: "gemini-pro-agent", name: "Gemini 3.1 Pro (High)" },
  { value: "gemini-3.1-pro-low", name: "Gemini 3.1 Pro (Low)" },
];

const modelConfig = {
  id: "model",
  name: "Model",
  category: "model",
  type: "select",
  currentValue: "gemini-3.7-flash-high",
  options: modelOptions,
} satisfies EffectAcpSchema.SessionConfigOption;

const sessionSetupResult = {
  sessionId: "session-1",
  models: {
    currentModelId: "gemini-3.7-flash-high",
    availableModels: modelOptions.map((option) => ({ modelId: option.value, name: option.name })),
  },
  configOptions: [
    modelConfig,
    {
      id: "mode",
      name: "Session Mode",
      category: "mode",
      type: "select",
      currentValue: "default",
      options: [
        { value: "default", name: "Default" },
        { value: "yolo", name: "YOLO" },
      ],
    },
  ],
} satisfies EffectAcpSchema.NewSessionResponse;

const started = {
  sessionId: "session-1",
  initializeResult,
  sessionSetupResult,
  modelConfigId: "model",
} satisfies AcpSessionRuntimeStartResult;

const commands = [
  { name: "plan", description: "Create a plan", input: { type: "text", hint: "What to plan" } },
  { name: "logout", description: "Sign out of Google" },
] satisfies ReadonlyArray<EffectAcpSchema.AvailableCommand>;

const expectedCommands = [
  { name: "plan", description: "Create a plan", input: { hint: "What to plan" } },
  { name: "logout", description: "Sign out of Google" },
];

const layerTest = Layer.merge(
  Layer.mock(BackgroundPolicy.BackgroundPolicy)({
    shouldRunScopeWork: () => Effect.succeed(false),
  }),
  ServerSettings.layerTest(),
);

type ProbeError = EffectAcpErrors.AcpError | ProviderSetupError;

const makeHarness = Effect.fn("makeAntigravityProviderHarness")(function* (
  options: {
    readonly enabled?: boolean;
    readonly safe?: boolean;
    /** Apply the bundled model manifest while stamping, as the driver does. */
    readonly manifest?: boolean;
  } = {},
) {
  const initialProbe = yield* Deferred.make<EffectAcpSchema.InitializeResponse, ProbeError>();
  const probeCalls = yield* Ref.make(0);
  const safetyCalls = yield* Ref.make(0);
  const probe = yield* Ref.make<Effect.Effect<EffectAcpSchema.InitializeResponse, ProbeError>>(
    Deferred.await(initialProbe),
  );
  const safety = yield* Ref.make<Effect.Effect<boolean>>(Effect.succeed(options.safe ?? true));
  const provider = yield* makeAntigravityProvider(
    decodeSettings({ enabled: options.enabled ?? true, customModels: ["do-not-seed-me"] }),
    {
      stampIdentity: (snapshot) =>
        Effect.succeed({
          ...(options.manifest
            ? applyModelManifest(snapshot, BUNDLED_MODEL_MANIFEST, driver)
            : snapshot),
          instanceId,
          driver,
        }),
      probe: Ref.update(probeCalls, (count) => count + 1).pipe(
        Effect.andThen(Ref.get(probe)),
        Effect.flatten,
      ),
      supportsTextGeneration: Ref.update(safetyCalls, (count) => count + 1).pipe(
        Effect.andThen(Ref.get(safety)),
        Effect.flatten,
      ),
    },
  );
  const initialUpdate = yield* Stream.toPull(
    provider.snapshot.streamChanges.pipe(
      Stream.filter((snapshot) => snapshot.installed || snapshot.status === "error"),
    ),
  );
  const initialize = Deferred.succeed(initialProbe, initializeResult).pipe(
    Effect.andThen(initialUpdate),
    Effect.asVoid,
  );
  return {
    provider,
    probe,
    probeCalls,
    safety,
    safetyCalls,
    initialProbe,
    initialUpdate,
    initialize,
  };
});

describe("Antigravity model catalog", () => {
  it("keeps the captured personal catalog's IDs, labels, order, and selected default", () => {
    const models = buildAntigravityModelsFromSession(sessionSetupResult);
    expect(models.map((model) => [model.slug, model.name])).toEqual(
      modelOptions.map((option) => [option.value, option.name]),
    );
    expect(models.filter((model) => model.isDefault).map((model) => model.slug)).toEqual([
      "gemini-3.7-flash-high",
    ]);
    expect(
      models
        .filter((model) => model.aliases?.includes(ANTIGRAVITY_DEFAULT_MODEL))
        .map((model) => model.slug),
    ).toEqual(["gemini-3.7-flash-high"]);
    expect(models.every((model) => model.capabilities?.optionDescriptors?.length === 0)).toBe(true);
    expect(models.every((model) => !model.isCustom)).toBe(true);
  });

  it("uses legacy session models only when model config is absent", () => {
    const fromLegacy = buildAntigravityModelsFromSession({
      models: sessionSetupResult.models,
    });
    expect(fromLegacy).toEqual(buildAntigravityModelsFromSession(sessionSetupResult));
    expect(
      buildAntigravityModelsFromSession({
        ...sessionSetupResult,
        configOptions: [{ ...modelConfig, options: [] }],
      }),
    ).toEqual([]);
  });

  it("flattens native option groups without combining distinct model IDs", () => {
    const models = buildAntigravityModelsFromSession({
      configOptions: [
        {
          ...modelConfig,
          currentValue: "gemini-pro-agent",
          options: [
            { groupId: "Flash", name: "Flash", options: [modelOptions[3]!, modelOptions[4]!] },
            { groupId: "Pro", name: "Pro", options: [modelOptions[9]!, modelOptions[3]!] },
          ],
        },
      ],
    });
    expect(models.map((model) => model.slug)).toEqual([
      "gemini-3.7-flash-high",
      "gemini-3.7-flash-medium",
      "gemini-pro-agent",
    ]);
    expect(models.find((model) => model.isDefault)?.slug).toBe("gemini-pro-agent");
    expect(models.find((model) => model.aliases?.includes(ANTIGRAVITY_DEFAULT_MODEL))?.slug).toBe(
      "gemini-pro-agent",
    );
  });
});

// The Antigravity CLI's session/new result (agy 1.5.29): one model select,
// a session-wide thinking level, and one listing per model and level.
const cliModelOptions = [
  { value: "gemini-4-neon", name: "Gemini 4 Neon" },
  { value: "gemini-4-carbon", name: "Gemini 4 Carbon" },
  { value: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" },
  { value: "gemini-pro-orchestrator-neon", name: "Orchestrator (Neon)" },
  { value: "gemini-pro-orchestrator", name: "Orchestrator (Carbon)" },
  { value: "gemini-pro-orchestrator-argon", name: "Orchestrator (Argon)" },
  { value: "claude-opus-5-5", name: "Claude Opus 5.5" },
  { value: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
];
const cliListedLevels: Record<string, ReadonlyArray<string>> = {
  "gemini-4-neon": ["high", "xhigh", "medium", "low"],
  "gemini-4-carbon": ["medium", "high", "low"],
  "gemini-4-hydrogen": ["high", "xhigh", "medium", "low"],
  "claude-opus-5-5": ["low", "medium", "high"],
  "claude-sonnet-5-5": ["low", "medium", "high"],
};
const cliAvailableModels = cliModelOptions.flatMap((option) => {
  const levels = cliListedLevels[option.value];
  return levels
    ? levels.map((level) => ({ modelId: `${option.value}-${level}`, name: option.name }))
    : [{ modelId: option.value, name: option.name }];
});
const cliThoughtLevel = {
  id: "thought_level",
  name: "Thinking Level",
  category: "thought_level",
  type: "select",
  currentValue: "xhigh",
  options: [
    { value: "low", name: "Low" },
    { value: "medium", name: "Medium" },
    { value: "high", name: "High" },
    { value: "xhigh", name: "Extra" },
  ],
} satisfies EffectAcpSchema.SessionConfigOption;
const cliConfigOptions = (currentModel: string) =>
  [
    {
      id: "model",
      name: "Model",
      category: "model",
      type: "select",
      currentValue: currentModel,
      options: cliModelOptions,
    },
    cliThoughtLevel,
  ] satisfies ReadonlyArray<EffectAcpSchema.SessionConfigOption>;
const cliSessionSetup = (currentModel: string) =>
  ({
    sessionId: "cli-session",
    models: { currentModelId: `${currentModel}-high`, availableModels: cliAvailableModels },
    configOptions: cliConfigOptions(currentModel),
  }) satisfies EffectAcpSchema.NewSessionResponse;

const thinkingLevels = (models: ReadonlyArray<ServerProviderModel>) =>
  Object.fromEntries(
    models.map((model) => {
      const descriptor = model.capabilities?.optionDescriptors?.[0];
      return [
        model.slug,
        descriptor?.type === "select"
          ? {
              id: descriptor.id,
              levels: descriptor.options.map((option) => option.id),
              current: descriptor.currentValue,
            }
          : null,
      ];
    }),
  );

describe("Antigravity CLI model catalog", () => {
  it("offers each model only the thinking levels the session lists for it", () => {
    const models = buildAntigravityModelsFromSession(cliSessionSetup("gemini-4-neon"));
    expect(models.map((model) => [model.slug, model.name])).toEqual(
      cliModelOptions.map((option) => [option.value, option.name]),
    );
    const all = ["low", "medium", "high", "xhigh"];
    const three = ["low", "medium", "high"];
    expect(thinkingLevels(models)).toEqual({
      "gemini-4-neon": { id: "thought_level", levels: all, current: "xhigh" },
      "gemini-4-carbon": { id: "thought_level", levels: three, current: "high" },
      "gemini-4-hydrogen": { id: "thought_level", levels: all, current: "xhigh" },
      "gemini-pro-orchestrator-neon": null,
      "gemini-pro-orchestrator": null,
      "gemini-pro-orchestrator-argon": null,
      "claude-opus-5-5": { id: "thought_level", levels: three, current: "high" },
      "claude-sonnet-5-5": { id: "thought_level", levels: three, current: "high" },
    });
    const opus = models.find((model) => model.slug === "claude-opus-5-5");
    expect(opus?.capabilities?.optionDescriptors?.[0]).toMatchObject({
      label: "Thinking Level",
      type: "select",
      options: [
        { id: "low", label: "Low" },
        { id: "medium", label: "Medium" },
        { id: "high", label: "High", isDefault: true },
      ],
    });
  });

  it("publishes no thinking level without a model listing or a thinking-level option", () => {
    const setup = cliSessionSetup("gemini-4-neon");
    const noListing = buildAntigravityModelsFromSession({ configOptions: setup.configOptions });
    const noLevelOption = buildAntigravityModelsFromSession({
      ...setup,
      configOptions: setup.configOptions.filter((option) => option.id !== "thought_level"),
    });
    for (const models of [noListing, noLevelOption]) {
      expect(models).toHaveLength(cliModelOptions.length);
      expect(models.every((model) => model.capabilities?.optionDescriptors?.length === 0)).toBe(
        true,
      );
    }
  });

  it("keeps the provider default on the manifest's Gemini model when the agent is on Claude", () => {
    for (const current of ["claude-opus-5-5", "gemini-pro-orchestrator"]) {
      const built = buildAntigravityModelsFromSession(cliSessionSetup(current));
      const { models } = applyModelManifest(
        { models: built } as unknown as Parameters<typeof applyModelManifest>[0],
        BUNDLED_MODEL_MANIFEST,
        driver,
      );
      expect(models.filter((model) => model.isDefault).map((model) => model.slug)).toEqual([
        "gemini-4-neon",
      ]);
      expect(
        models
          .filter((model) => model.aliases?.includes(ANTIGRAVITY_DEFAULT_MODEL))
          .map((model) => model.slug),
      ).toEqual(["gemini-4-neon"]);
      expect(models.filter((model) => model.isLegacy).map((model) => model.slug)).toEqual([]);
    }
  });

  it("never gives the provider default to Claude or an orchestrator without the manifest model", () => {
    const withoutNeon = (current: string, keep: (slug: string) => boolean) => {
      const setup = cliSessionSetup(current);
      return buildAntigravityModelsFromSession({
        ...setup,
        configOptions: setup.configOptions.map((option) =>
          option.id === "model" && option.type === "select"
            ? { ...option, options: cliModelOptions.filter((entry) => keep(entry.value)) }
            : option,
        ),
      });
    };
    const defaults = (models: ReadonlyArray<ServerProviderModel>) =>
      models
        .filter((model) => model.isDefault || model.aliases?.includes(ANTIGRAVITY_DEFAULT_MODEL))
        .map((model) => model.slug);
    for (const current of ["claude-opus-5-5", "gemini-pro-orchestrator-neon"]) {
      expect(defaults(withoutNeon(current, (slug) => slug !== "gemini-4-neon"))).toEqual([
        "gemini-4-carbon",
      ]);
      // Only Claude and orchestrators offered: no default alias at all.
      expect(
        defaults(withoutNeon(current, (slug) => /^(claude|gemini-pro-orchestrator)/u.test(slug))),
      ).toEqual([]);
    }
    // A Gemini current model keeps the default.
    expect(defaults(withoutNeon("gemini-4-hydrogen", () => true))).toEqual(["gemini-4-hydrogen"]);
  });
});

it.layer(layerTest)("Antigravity provider snapshots", (it) => {
  it.effect("does not probe or run helper safety checks while disabled", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeHarness({ enabled: false });
        const snapshot = yield* harness.provider.snapshot.refresh;
        expect(snapshot).toMatchObject({
          enabled: false,
          installed: false,
          status: "disabled",
          auth: { status: "unknown" },
          models: [],
          setup: { canAuthenticate: true, canInstall: true },
          showInteractionModeToggle: false,
          supportsConversationRollback: false,
          supportsTextGeneration: false,
        });
        expect(yield* Ref.get(harness.probeCalls)).toBe(0);
        expect(yield* Ref.get(harness.safetyCalls)).toBe(0);
      }),
    ),
  );

  it.effect("records explicit sign-in while disabled without starting a health probe", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeHarness({ enabled: false });
        const signedIn = yield* Stream.toPull(
          harness.provider.snapshot.streamChanges.pipe(
            Stream.filter(
              (snapshot) =>
                snapshot.auth.status === "authenticated" && snapshot.slashCommands.length > 0,
            ),
          ),
        );
        yield* harness.provider.onSessionStarted(started);
        yield* harness.provider.onAvailableCommands(commands);
        const [snapshot] = yield* signedIn;
        expect(snapshot).toMatchObject({
          enabled: false,
          installed: true,
          status: "disabled",
          auth: { status: "authenticated", type: "oauth-personal" },
          workspaceSnapshots: [],
        });
        expect(snapshot.models).toEqual(buildAntigravityModelsFromSession(sessionSetupResult));
        expect(snapshot.slashCommands).toEqual(expectedCommands);
        expect((yield* harness.provider.snapshot.refresh).models).toEqual(snapshot.models);
        expect(yield* Ref.get(harness.probeCalls)).toBe(0);
      }),
    ),
  );

  it.effect("treats initialize as installation proof, not account or model discovery", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeHarness();
        expect(yield* harness.provider.snapshot.getSnapshot).toMatchObject({
          installed: false,
          status: "warning",
          auth: { status: "unknown" },
          models: [],
        });
        yield* harness.initialize;
        const snapshot = yield* harness.provider.snapshot.getSnapshot;
        expect(snapshot).toMatchObject({
          installed: true,
          status: "warning",
          version: "agy_acp_server_20260818_01_RC01",
          auth: { status: "unknown" },
          models: [],
        });
        expect(yield* Ref.get(harness.probeCalls)).toBe(1);
      }),
    ),
  );

  it.effect("publishes session metadata and native commands without another health probe", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeHarness();
        yield* harness.initialize;
        const nextReady = yield* Stream.toPull(
          harness.provider.snapshot.streamChanges.pipe(
            Stream.filter(
              (snapshot) =>
                snapshot.auth.status === "authenticated" && snapshot.slashCommands.length > 0,
            ),
          ),
        );
        yield* harness.provider.onSessionStarted(started, "/workspace");
        yield* harness.provider.onAvailableCommands(commands, "/workspace");
        const [snapshot] = yield* nextReady;
        expect(snapshot).toMatchObject({
          status: "ready",
          auth: { status: "authenticated", type: "oauth-personal" },
          supportsTextGeneration: true,
        });
        expect(snapshot.models).toEqual(buildAntigravityModelsFromSession(sessionSetupResult));
        expect(snapshot.slashCommands).toEqual(expectedCommands);
        expect((yield* harness.provider.snapshotForCwd("/workspace")).slashCommands).toEqual(
          expectedCommands,
        );
        expect(yield* Ref.get(harness.probeCalls)).toBe(1);
      }),
    ),
  );

  it.effect("does not retain a disposable sign-in workspace", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeHarness();
        yield* harness.initialize;
        yield* harness.provider.onSessionStarted(started);
        yield* harness.provider.onAvailableCommands(commands);
        const snapshot = yield* harness.provider.snapshot.getSnapshot;
        expect(snapshot.models).toHaveLength(11);
        expect(snapshot.slashCommands).toEqual(expectedCommands);
        expect(snapshot.workspaceSnapshots).toEqual([]);
      }),
    ),
  );

  it.effect(
    "keeps a native read through ordinary sessions and drops it on a change of account",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const h = yield* makeHarness();
          yield* h.initialize;
          const account = {
            ...started,
            sessionSetupResult: {
              ...sessionSetupResult,
              _meta: { antigravity: { tier: { name: "Example Plan" } } },
            },
          };
          yield* h.provider.onSessionStarted(
            account,
            undefined,
            Effect.succeed({
              configOptions: [{ ...modelConfig, options: [modelOptions[0]!] }],
              commands,
              report:
                "### Quota Limits\n- **Sample Group**\n  - **Weekly Limit Remaining:** 73% remaining",
            }),
          );
          const first = yield* h.provider.snapshot.getSnapshot;
          expect(first.models).toHaveLength(1);
          expect(first.usageLimits).toMatchObject({
            planLabel: "Example Plan",
            windows: [{ usedPercent: 27 }],
          });
          yield* h.provider.onSessionStarted(account);
          expect((yield* h.provider.snapshot.getSnapshot).usageLimits).toEqual(first.usageLimits);
          for (const catalog of [{}, { report: "" }]) {
            yield* h.provider.onSessionStarted(account, undefined, Effect.succeed(catalog));
            expect((yield* h.provider.snapshot.getSnapshot).usageLimits).toEqual(first.usageLimits);
          }
          const entered = yield* Deferred.make<void>();
          const done = yield* Deferred.make<void>();
          const pending = yield* h.provider
            .onSessionStarted(
              account,
              undefined,
              Deferred.succeed(entered, undefined).pipe(
                Effect.andThen(Deferred.await(done)),
                Effect.as({
                  report:
                    "### Quota Limits\n- **Sample Group**\n  - **Weekly Limit Remaining:** 67% remaining",
                }),
              ),
            )
            .pipe(Effect.forkChild);
          yield* Deferred.await(entered);
          yield* h.provider.onSessionStarted(account);
          yield* Deferred.succeed(done, undefined);
          yield* Fiber.join(pending);
          expect(
            (yield* h.provider.snapshot.getSnapshot).usageLimits?.windows[0]?.usedPercent,
          ).toBe(33);
          yield* h.provider.onSignedOut;
          expect((yield* h.provider.snapshot.getSnapshot).usageLimits).toBeUndefined();
          yield* h.provider.onSessionStarted(started);
          const unread = (yield* h.provider.snapshot.getSnapshot).usageLimits;
          expect(unread?.windows).toEqual([]);
          expect(unread?.unavailable).toBeUndefined();
        }),
      ),
  );

  it.effect("never carries a previous sign-in's quota into a refresh or a new sign-in", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const h = yield* makeHarness();
        yield* h.initialize;
        const report =
          "### Quota Limits\n- **Sample Group**\n  - **Weekly Limit Remaining:** 73% remaining";
        yield* h.provider.onSessionStarted(started, undefined, Effect.succeed({ report }));
        expect((yield* h.provider.snapshot.refresh).usageLimits?.windows).toHaveLength(1);
        yield* h.provider.onSignedOut;
        expect((yield* h.provider.snapshot.refresh).usageLimits).toBeUndefined();

        yield* h.provider.onSessionStarted(started, undefined, Effect.succeed({ report }));
        yield* h.provider.forgetAccountUsage;
        yield* h.provider.onSessionStarted(started, undefined, Effect.succeed({ report: "" }));
        const changed = yield* h.provider.snapshot.refresh;
        expect(changed.usageLimits?.windows).toEqual([]);
        expect(changed.usageLimits?.unavailable?.reason).toBe("probeFailed");
      }),
    ),
  );

  it.effect("clears all account metadata on sign-out and authentication failure", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeHarness();
        yield* harness.initialize;
        for (const clear of [harness.provider.onSignedOut, harness.provider.onAuthRequired]) {
          yield* harness.provider.onSessionStarted(started, "/workspace");
          yield* harness.provider.onAvailableCommands(commands, "/workspace");
          yield* clear;
          expect(yield* harness.provider.snapshot.getSnapshot).toMatchObject({
            installed: true,
            status: "warning",
            auth: { status: "unauthenticated" },
            models: [],
            slashCommands: [],
            skills: [],
            workspaceSnapshots: [],
            supportsTextGeneration: false,
          });
          yield* harness.provider.onAvailableCommands(commands, "/workspace");
          yield* harness.provider.onConfigOptionsUpdated([modelConfig]);
          expect((yield* harness.provider.snapshotForCwd("/workspace")).slashCommands).toEqual([]);
          expect((yield* harness.provider.snapshot.getSnapshot).models).toEqual([]);
        }
        const refreshed = yield* harness.provider.snapshot.refresh;
        expect(refreshed.auth.status).toBe("unauthenticated");
        expect(refreshed.supportsTextGeneration).toBe(false);
      }),
    ),
  );

  it.effect("replaces live model choices and accepts an empty catalog", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeHarness();
        yield* harness.initialize;
        yield* harness.provider.onSessionStarted(started, "/workspace");
        yield* harness.provider.onAvailableCommands(commands, "/workspace");
        const before = yield* harness.provider.snapshot.getSnapshot;
        const configOptions = [
          {
            ...modelConfig,
            currentValue: "gemini-3.8-flash-high",
            options: modelOptions.slice(0, 3),
          },
        ];
        const nextSnapshot = yield* Stream.toPull(
          harness.provider.snapshot.streamChanges.pipe(
            Stream.filter((snapshot) => snapshot.models.length === 3),
          ),
        );
        yield* harness.provider.onConfigOptionsUpdated(configOptions);
        expect((yield* nextSnapshot)[0]).toMatchObject({
          models: buildAntigravityModelsFromSession({ configOptions }),
          auth: before.auth,
          workspaceSnapshots: before.workspaceSnapshots,
          slashCommands: expectedCommands,
        });
        yield* harness.provider.onConfigOptionsUpdated([]);
        expect((yield* harness.provider.snapshot.getSnapshot).models).toEqual([]);
      }),
    ),
  );

  it.effect("keeps CLI thinking levels through a catalog read and a config update", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeHarness();
        yield* harness.initialize;
        const cliStarted = {
          ...started,
          sessionSetupResult: cliSessionSetup("gemini-4-neon"),
        } satisfies AcpSessionRuntimeStartResult;
        const expected = thinkingLevels(
          buildAntigravityModelsFromSession(cliSessionSetup("gemini-4-neon")),
        );
        yield* harness.provider.onSessionStarted(
          cliStarted,
          undefined,
          Effect.succeed({ configOptions: cliConfigOptions("gemini-4-neon") }),
        );
        expect(thinkingLevels((yield* harness.provider.snapshot.getSnapshot).models)).toEqual(
          expected,
        );
        yield* harness.provider.onConfigOptionsUpdated(cliConfigOptions("claude-opus-5-5"));
        const updated = (yield* harness.provider.snapshot.getSnapshot).models;
        expect(thinkingLevels(updated)).toEqual(expected);
        // The agent moved to Claude; the provider default stays on Gemini (AC-05).
        expect(updated.find((model) => model.isDefault)?.slug).toBe("gemini-4-neon");
      }),
    ),
  );

  it.effect("forgets the session's model listing with the account", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeHarness();
        yield* harness.initialize;
        const noLevels = thinkingLevels(
          buildAntigravityModelsFromSession({ configOptions: cliConfigOptions("gemini-4-neon") }),
        );
        const cliStarted = {
          ...started,
          sessionSetupResult: cliSessionSetup("gemini-4-neon"),
        } satisfies AcpSessionRuntimeStartResult;
        // A catalog read carries config options only.
        const catalogOnly = {
          ...started,
          sessionSetupResult: {
            sessionId: "catalog",
            configOptions: cliConfigOptions("gemini-4-neon"),
          },
        } satisfies AcpSessionRuntimeStartResult;
        const readOptions = Effect.succeed({ configOptions: cliConfigOptions("gemini-4-neon") });

        yield* harness.provider.onSessionStarted(cliStarted, undefined, readOptions);
        yield* harness.provider.forgetAccountUsage;
        yield* harness.provider.onConfigOptionsUpdated(cliConfigOptions("gemini-4-carbon"));
        expect(thinkingLevels((yield* harness.provider.snapshot.getSnapshot).models)).toEqual(
          noLevels,
        );

        yield* harness.provider.onSessionStarted(cliStarted, undefined, readOptions);
        yield* harness.provider.onSignedOut;
        yield* harness.provider.onSessionStarted(catalogOnly, undefined, readOptions);
        expect(thinkingLevels((yield* harness.provider.snapshot.getSnapshot).models)).toEqual(
          noLevels,
        );
      }),
    ),
  );

  it.effect(
    "binds the provider default to the manifest model's windows, not a spent Claude group",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const harness = yield* makeHarness({ manifest: true });
          yield* harness.initialize;
          const group = (name: string, members: string, remaining: number) => ({
            name,
            description: `Models within this group: ${members}`,
            buckets: [
              {
                id: `${name}-weekly`,
                name: "Weekly",
                window: "weekly",
                remaining_fraction: remaining,
              },
              { id: `${name}-5h`, name: "Five Hour", window: "5h", remaining_fraction: remaining },
            ],
          });
          const limits = parseAntigravityUsageJson(
            JSON.stringify({
              command: {
                data: {
                  groups: [
                    group("Gemini", "Gemini 4 Neon, Gemini 4 Carbon", 0.9),
                    group("Claude", "Claude Opus 5.5, Claude Sonnet 5.5", 0),
                  ],
                },
              },
            }),
            "2026-12-11T12:00:00.000Z",
          );
          yield* harness.provider.onSessionStarted(
            { ...started, sessionSetupResult: cliSessionSetup("claude-opus-5-5") },
            undefined,
            Effect.succeed({ configOptions: cliConfigOptions("claude-opus-5-5"), limits }),
          );
          const snapshot = yield* harness.provider.snapshot.getSnapshot;
          expect(snapshot.models.find((model) => model.isDefault)?.slug).toBe("gemini-4-neon");
          const windows = snapshot.usageLimits?.windows ?? [];
          const claude = windows.filter((window) => window.modelIds?.includes("claude-opus-5-5"));
          const gemini = windows.filter((window) => window.modelIds?.includes("gemini-4-neon"));
          expect(claude).toHaveLength(2);
          expect(gemini).toHaveLength(2);
          for (const window of claude) {
            expect(window.modelIds).not.toContain(ANTIGRAVITY_DEFAULT_MODEL);
          }
          for (const window of gemini) {
            expect(window.modelIds).toContain(ANTIGRAVITY_DEFAULT_MODEL);
          }
        }),
      ),
  );

  it.effect("replaces one account's catalog instead of combining accounts", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeHarness();
        yield* harness.initialize;
        yield* harness.provider.onSessionStarted(started);
        yield* harness.provider.onSignedOut;
        yield* harness.provider.onSessionStarted({
          ...started,
          sessionSetupResult: {
            sessionId: "new-account-session",
            configOptions: [
              { ...modelConfig, currentValue: "gemini-pro-agent", options: [modelOptions[9]!] },
            ],
          },
        });
        expect(
          (yield* harness.provider.snapshot.getSnapshot).models.map((model) => model.slug),
        ).toEqual(["gemini-pro-agent"]);
      }),
    ),
  );

  it.effect("retains known account metadata when a local health check fails", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeHarness();
        yield* harness.initialize;
        yield* harness.provider.onSessionStarted(started, "/workspace");
        yield* harness.provider.onAvailableCommands(commands, "/workspace");
        yield* Ref.set(
          harness.probe,
          Effect.fail(EffectAcpErrors.AcpRequestError.internalError("probe failed")),
        );
        const snapshot = yield* harness.provider.snapshot.refresh;
        expect(snapshot).toMatchObject({
          installed: true,
          status: "error",
          auth: { status: "authenticated" },
        });
        expect(snapshot.models).toEqual(buildAntigravityModelsFromSession(sessionSetupResult));
        expect(snapshot.slashCommands).toEqual(expectedCommands);
        expect(snapshot.workspaceSnapshots?.[0]?.cwd).toBe("/workspace");
      }),
    ),
  );

  it.effect("allows a slow packaged runtime health check to finish", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeHarness();
        yield* harness.initialize;
        const entered = yield* Deferred.make<void>();
        const initialized = yield* Deferred.make<EffectAcpSchema.InitializeResponse>();
        yield* Ref.set(
          harness.probe,
          Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(initialized))),
        );

        const refresh = yield* harness.provider.snapshot.refresh.pipe(Effect.forkChild);
        yield* Deferred.await(entered);
        yield* TestClock.adjust("47 seconds");
        yield* Deferred.succeed(initialized, initializeResult);
        const snapshot = yield* Fiber.join(refresh);

        expect(snapshot).toMatchObject({
          installed: true,
          status: "warning",
          auth: { status: "unknown" },
        });
      }),
    ),
  );

  it.effect("closes a stalled health probe at its deadline", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeHarness();
        yield* harness.initialize;
        const entered = yield* Deferred.make<void>();
        const closed = yield* Deferred.make<void>();
        yield* Ref.set(
          harness.probe,
          Deferred.succeed(entered, undefined).pipe(
            Effect.andThen(Effect.never),
            Effect.ensuring(Deferred.succeed(closed, undefined)),
          ),
        );
        const refresh = yield* harness.provider.snapshot.refresh.pipe(Effect.forkChild);
        yield* Deferred.await(entered);
        yield* TestClock.adjust("90 seconds");
        const snapshot = yield* Fiber.join(refresh);
        yield* Deferred.await(closed);
        expect(snapshot.status).toBe("error");
        expect(snapshot.message).toContain("90 seconds");
      }),
    ),
  );

  it.effect("distinguishes missing executables from a failed installed executable", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeHarness();
        yield* harness.initialize;
        const failures = [
          {
            error: new EffectAcpErrors.AcpSpawnError({ cause: { code: "ENOENT" } }),
            installed: false,
          },
          {
            error: new EffectAcpErrors.AcpSpawnError({ cause: { code: "EACCES" } }),
            installed: true,
          },
          {
            error: new ProviderSetupError({
              instanceId,
              operation: "resolve",
              detail: "Antigravity is not installed.",
            }),
            installed: false,
          },
        ];
        for (const { error, installed } of failures) {
          yield* harness.provider.onSessionStarted(started, "/workspace");
          yield* harness.provider.onAvailableCommands(commands, "/workspace");
          yield* Ref.set(harness.probe, Effect.fail(error));
          const snapshot = yield* harness.provider.snapshot.refresh;
          expect(snapshot).toMatchObject({
            installed,
            status: "error",
            auth: { status: "authenticated" },
          });
          expect(snapshot.models).toHaveLength(installed ? 11 : 0);
          expect(snapshot.slashCommands).toHaveLength(installed ? 2 : 0);
          expect(snapshot.workspaceSnapshots).toHaveLength(installed ? 1 : 0);
          expect(snapshot.supportsTextGeneration).toBe(installed);
        }
      }),
    ),
  );

  it.effect("names the executable it looks for when none is installed", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const command = "/nonexistent/swc-test-agy-1369";
        const provider = yield* makeAntigravityProvider(decodeSettings({ enabled: true }), {
          stampIdentity: (snapshot) => Effect.succeed({ ...snapshot, instanceId, driver }),
          probe: Effect.fail(
            new ProviderSetupError({
              instanceId,
              operation: "resolve",
              detail: "Antigravity is not installed.",
            }),
          ),
          supportsTextGeneration: Effect.succeed(false),
          installProbe: { command, environment: { PATH: "/nonexistent" } },
        });
        const snapshot = yield* provider.snapshot.refresh;
        expect(snapshot).toMatchObject({
          installed: false,
          status: "error",
          cli: { state: "missing", command },
        });
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("does not let an old health result restore a signed-out account", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeHarness();
        yield* harness.initialize;
        yield* harness.provider.onSessionStarted(started);
        const releaseProbe = yield* Deferred.make<EffectAcpSchema.InitializeResponse>();
        const probeEntered = yield* Deferred.make<void>();
        yield* Ref.set(
          harness.probe,
          Deferred.succeed(probeEntered, undefined).pipe(
            Effect.andThen(Deferred.await(releaseProbe)),
          ),
        );
        const refresh = yield* harness.provider.snapshot.refresh.pipe(Effect.forkChild);
        yield* Deferred.await(probeEntered);
        yield* harness.provider.onSignedOut;
        yield* Deferred.succeed(releaseProbe, initializeResult);
        const snapshot = yield* Fiber.join(refresh);
        expect(snapshot).toMatchObject({
          auth: { status: "unauthenticated" },
          models: [],
          supportsTextGeneration: false,
        });
      }),
    ),
  );

  it.effect("exposes helper support only when the supplied safety check allows it", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeHarness({ safe: false });
        yield* harness.initialize;
        yield* harness.provider.onSessionStarted(started);
        expect((yield* harness.provider.snapshot.getSnapshot).supportsTextGeneration).toBe(false);
        yield* Ref.set(harness.safety, Effect.succeed(true));
        yield* harness.provider.snapshot.refresh;
        expect((yield* harness.provider.snapshot.getSnapshot).supportsTextGeneration).toBe(true);
      }),
    ),
  );

  it.effect("keeps discovered workspace skills through session and command updates", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeHarness();
        yield* harness.initialize;
        const skills = [
          {
            name: "deploy",
            description: "Ship it",
            path: "/workspace/.agent/skills/deploy",
            enabled: true,
          },
        ];
        const discovered = yield* harness.provider.snapshotForCwd("/workspace", skills);
        expect(discovered.skills).toEqual(skills);
        yield* harness.provider.onSessionStarted(started, "/workspace");
        yield* harness.provider.onAvailableCommands(commands, "/workspace");
        const after = yield* harness.provider.snapshot.getSnapshot;
        expect(
          after.workspaceSnapshots?.find((entry) => entry.cwd === "/workspace")?.skills,
        ).toEqual(skills);
        expect((yield* harness.provider.snapshotForCwd("/workspace")).skills).toEqual(skills);

        const rescanned = [
          ...skills,
          { name: "review", path: "/workspace/.agent/skills/review", enabled: true },
        ];
        yield* harness.provider.snapshotForCwd("/workspace", rescanned);
        yield* harness.provider.onSessionStarted(started, "/workspace");
        expect(
          (yield* harness.provider.snapshot.getSnapshot).workspaceSnapshots?.find(
            (entry) => entry.cwd === "/workspace",
          )?.skills,
        ).toEqual(rescanned);
      }),
    ),
  );

  it.effect("bounds workspace metadata without starting sessions for workspace lookup", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeHarness();
        yield* harness.initialize;
        yield* harness.provider.onSessionStarted(started);
        for (let index = 0; index < 35; index++) {
          yield* harness.provider.onAvailableCommands(commands, `/workspace-${index}`);
        }
        const snapshot = yield* harness.provider.snapshotForCwd("/workspace-34");
        expect(snapshot.workspaceSnapshots).toHaveLength(32);
        expect(snapshot.workspaceSnapshots?.[0]?.cwd).toBe("/workspace-3");
        expect(snapshot.slashCommands).toEqual(expectedCommands);
        expect(yield* Ref.get(harness.probeCalls)).toBe(1);
      }),
    ),
  );
});
