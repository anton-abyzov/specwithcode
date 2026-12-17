import { assert, describe, it } from "@effect/vitest";
import {
  DEFAULT_SERVER_SETTINGS,
  ProjectId,
  ProviderInstanceId,
  type ServerProvider,
  type ServerSettings as ServerSettingsValue,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import { provider } from "../studio/fixtures.ts";
import { withProjectTrackRowOptions } from "./ProjectDelegation.ts";
import { namedLaunchOnTrackRow } from "./TrackRowUltracode.ts";

const projectId = ProjectId.make("project:track-row");
const project = { id: projectId, defaultModelSelection: null };
const claude = ProviderInstanceId.make("claudeAgent");
const OPUS = "claude-opus-5-5";
const on = { id: "ultracode", value: true };
const off = { id: "ultracode", value: false };
const medium = { id: "effort", value: "medium" };

const claudeProvider: ServerProvider = {
  ...provider(claude, "claudeAgent"),
  models: [
    {
      slug: OPUS,
      name: "Claude Opus 5.5",
      isCustom: false,
      capabilities: {
        optionDescriptors: [
          {
            id: "effort",
            label: "Effort",
            type: "select",
            options: [{ id: "medium", label: "Medium", isDefault: true }],
          },
          { id: "ultracode", label: "Ultracode", type: "boolean" },
        ],
      },
    },
  ],
};
const providers = [claudeProvider];

const settingsWith = (
  mode: "tracks" | "model",
  row: ReadonlyArray<{ readonly id: string; readonly value: string | boolean }>,
): ServerSettingsValue => ({
  ...DEFAULT_SERVER_SETTINGS,
  projectSettingsFolded: true,
  projectSettingsOverrides: {
    [projectId]: {
      threadModelMode: mode,
      modelLanes: {
        routine: [{ instanceId: claude, model: OPUS, options: [...row] }],
        complex: [],
      },
    },
  },
});

describe("a named launch on a Tracks row (1506)", () => {
  const named = { instanceId: claude, model: OPUS, options: [medium] };

  it("takes the row's Ultracode only on a Tracks project whose row has it on", () => {
    assert.deepEqual(
      withProjectTrackRowOptions(settingsWith("tracks", [medium, on]), project, named, providers)
        .options,
      [medium, on],
    );
    // One model for the project, or the row off: as named.
    assert.strictEqual(
      withProjectTrackRowOptions(settingsWith("model", [medium, on]), project, named, providers),
      named,
    );
    assert.strictEqual(
      withProjectTrackRowOptions(settingsWith("tracks", [medium]), project, named, providers),
      named,
    );
    // The caller's own off wins.
    const own = { ...named, options: [medium, off] };
    assert.strictEqual(
      withProjectTrackRowOptions(settingsWith("tracks", [medium, on]), project, own, providers),
      own,
    );
  });

  const launch = (taskClass?: "review") =>
    namedLaunchOnTrackRow({ project, selection: named, taskClass }).pipe(
      Effect.provide(
        Layer.mergeAll(
          Layer.mock(ServerSettings.ServerSettingsService)({
            getSettings: Effect.succeed(settingsWith("tracks", [medium, on])),
          }),
          Layer.mock(ProviderRegistry.ProviderRegistry)({
            getProviders: Effect.succeed(providers),
          }),
        ),
      ),
    );

  it.effect("reads this machine's settings and providers for studio_thread_launch", () =>
    Effect.gen(function* () {
      assert.deepEqual((yield* launch())?.options, [medium, on]);
      // A review launch takes only its model and effort (1441).
      assert.strictEqual(yield* launch("review"), named);
      // Nothing named: nothing to add.
      assert.isUndefined(yield* namedLaunchOnTrackRow({ project, selection: undefined }));
    }),
  );
});

describe("a named Codex launch with a speed (1570)", () => {
  const codex = ProviderInstanceId.make("codex");
  const tiers = (ultrafast: boolean) => ({
    optionDescriptors: [
      {
        id: "serviceTier",
        label: "Speed",
        type: "select" as const,
        options: [
          { id: "default", label: "Standard", isDefault: true },
          { id: "priority", label: "Fast" },
          ...(ultrafast ? [{ id: "ultrafast", label: "Ultrafast" }] : []),
        ],
      },
    ],
  });
  const codexProvider: ServerProvider = {
    ...provider(codex, "codex"),
    models: [
      { slug: "gpt-6.2-sol", name: "GPT-6.2 Sol", isCustom: false, capabilities: tiers(true) },
      { slug: "gpt-6.2-astra", name: "GPT-6.2 Astra", isCustom: false, capabilities: tiers(false) },
      { slug: "my-custom", name: "my-custom", isCustom: true, capabilities: null },
    ],
  };
  const named = (model: string, tier: string) => ({
    instanceId: codex,
    model,
    options: [{ id: "serviceTier", value: tier }],
  });
  const launch = (
    selection: ReturnType<typeof named>,
    getProviders: Effect.Effect<ReadonlyArray<ServerProvider>, string> = Effect.succeed([
      codexProvider,
    ]),
    fitSpeed?: boolean,
  ) =>
    namedLaunchOnTrackRow({ project: undefined, selection, fitSpeed }).pipe(
      Effect.provide(
        Layer.mock(ProviderRegistry.ProviderRegistry)({
          getProviders: getProviders as never,
        }),
      ),
    );

  it.effect("refuses Ultrafast where the catalog does not offer it", () =>
    Effect.gen(function* () {
      const sol = named("gpt-6.2-sol", "ultrafast");
      assert.strictEqual(yield* launch(sol), sol);
      const failure = yield* launch(named("gpt-6.2-astra", "ultrafast")).pipe(Effect.flip);
      assert.include(String(failure.message), 'Codex speed "ultrafast" is unavailable');
    }),
  );

  it.effect("refuses an explicit Ultrafast the catalog cannot confirm", () =>
    Effect.gen(function* () {
      for (const [selection, providers] of [
        // A custom model with no speed descriptors.
        [named("my-custom", "ultrafast"), Effect.succeed([codexProvider])],
        // A model this machine does not list.
        [named("not-listed", "ultrafast"), Effect.succeed([codexProvider])],
        // A provider read that failed.
        [named("gpt-6.2-sol", "ultrafast"), Effect.fail("registry down")],
      ] as const) {
        const failure = yield* launch(selection, providers).pipe(Effect.flip);
        assert.include(String(failure.message), 'Codex speed "ultrafast"');
      }
    }),
  );

  it.effect("keeps Standard and launches without a speed launchable", () =>
    Effect.gen(function* () {
      const standard = named("my-custom", "default");
      assert.strictEqual(yield* launch(standard), standard);
      const plain = { instanceId: codex, model: "gpt-6.2-astra" };
      assert.strictEqual(
        yield* namedLaunchOnTrackRow({ project: undefined, selection: plain }).pipe(
          Effect.provide(
            Layer.mock(ProviderRegistry.ProviderRegistry)({
              getProviders: Effect.fail("registry down") as never,
            }),
          ),
        ),
        plain,
      );
    }),
  );

  // A speed another machine inherited or picked is fitted here (1907 AC-06).
  it.effect("fits an inherited speed instead of refusing it", () =>
    Effect.gen(function* () {
      const sol = named("gpt-6.2-sol", "ultrafast");
      assert.strictEqual(yield* launch(sol, undefined, true), sol);
      assert.deepEqual(
        yield* launch(named("gpt-6.2-astra", "ultrafast"), undefined, true),
        named("gpt-6.2-astra", "priority"),
      );
      for (const [selection, providers] of [
        [named("my-custom", "ultrafast"), Effect.succeed([codexProvider])],
        [named("gpt-6.2-sol", "ultrafast"), Effect.fail("registry down")],
      ] as const)
        assert.deepEqual(yield* launch(selection, providers, true), {
          instanceId: codex,
          model: selection.model,
        });
    }),
  );
});
