import { assert, it } from "@effect/vitest";
import {
  DEFAULT_SERVER_SETTINGS,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";

import type * as ServerSettings from "../serverSettings.ts";
import { routeUnnamedLaunch } from "./TracksLaunch.ts";

const projectId = ProjectId.make("project:tracks-launch");
const claude = ProviderInstanceId.make("claudeAgent");
const codex = ProviderInstanceId.make("codex");

const source = (
  instanceId: ProviderInstanceId,
  driver: string,
  type: string,
  slug: string,
  over: Partial<ServerProvider> = {},
): ServerProvider => ({
  instanceId,
  driver: ProviderDriverKind.make(driver),
  enabled: true,
  installed: true,
  version: "test",
  status: "ready",
  auth: { status: "authenticated", type },
  checkedAt: "2026-11-14T00:00:00.000Z",
  models: [{ slug, name: slug, isCustom: false, capabilities: null }],
  slashCommands: [],
  skills: [],
  ...over,
});
const providers = [
  source(claude, "claudeAgent", "max", "claude-opus-5-5"),
  source(codex, "codex", "chatgpt", "gpt-6.1-sol"),
];
const settings = (mode: "tracks" | "model") =>
  Option.some({
    getSettings: Effect.succeed({
      ...DEFAULT_SERVER_SETTINGS,
      projectSettingsOverrides: { [projectId]: { threadModelMode: mode } },
    }),
  } as unknown as ServerSettings.ServerSettingsService["Service"]);
// What the composer showed: the project's old single model.
const shown = { instanceId: codex, model: "gpt-6.1-sol" };
const launch = (
  mode: "tracks" | "model",
  list: ReadonlyArray<ServerProvider> = providers,
  known = true,
) =>
  routeUnnamedLaunch({
    project: known ? { projectId } : undefined,
    providers: list,
    modelSelection: shown,
    title: "New thread",
    text: "Fix the typo in README",
    settings: settings(mode),
  });

it.effect("starts a thread nobody picked a model for on the project's Daily track", () =>
  Effect.gen(function* () {
    const result = yield* launch("tracks");
    assert.strictEqual(result.modelSelection.instanceId, claude);
    assert.strictEqual(result.modelSelection.model, "claude-opus-5-5");
    assert.strictEqual(result.routing?.lane, "routine");
  }),
);

it.effect("keeps the shown model in a One model project and for an unknown project", () =>
  Effect.gen(function* () {
    assert.deepEqual(yield* launch("model"), {
      modelSelection: shown,
      routing: null,
      refused: null,
    });
    assert.deepEqual(yield* launch("tracks", providers, false), {
      modelSelection: shown,
      routing: null,
      refused: null,
    });
  }),
);

it.effect("keeps the shown model when it is the first Daily entry that can run", () =>
  Effect.gen(function* () {
    const signedOut = { ...providers[0]!, auth: { status: "unauthenticated" as const } };
    const result = yield* launch("tracks", [signedOut, providers[1]!]);
    assert.deepEqual(result.modelSelection, shown);
    assert.isFalse(result.routing?.moved);
  }),
);

it.effect("never loses a launch when nothing on the tracks can run", () =>
  Effect.gen(function* () {
    const out = providers.map((entry) => ({
      ...entry,
      auth: { status: "unauthenticated" as const },
    }));
    assert.deepEqual((yield* launch("tracks", out)).modelSelection, shown);
  }),
);

it.effect("refuses a start on a per-token model when nothing on the tracks can run", () =>
  Effect.gen(function* () {
    const apiKey = source(
      ProviderInstanceId.make("claude-api"),
      "claudeAgent",
      "apiKey",
      "claude-opus-5-5",
      { auth: { status: "authenticated", type: "apiKey", apiKeyBilling: true } },
    );
    const result = yield* routeUnnamedLaunch({
      project: { projectId },
      providers: [apiKey],
      modelSelection: { instanceId: apiKey.instanceId, model: "claude-opus-5-5" },
      title: "New thread",
      text: "Fix the typo in README",
      settings: settings("tracks"),
    });
    assert.include(result.refused ?? "", "billed per use");
    // A One model project named that model itself: it starts as before.
    const named = yield* routeUnnamedLaunch({
      project: { projectId },
      providers: [apiKey],
      modelSelection: { instanceId: apiKey.instanceId, model: "claude-opus-5-5" },
      title: "New thread",
      text: "Fix the typo in README",
      settings: settings("model"),
    });
    assert.isNull(named.refused);
  }),
);

// A Daily track topped by Opus with the row's Ultracode on, on a source that offers it.
const ultracode = { id: "ultracode", value: true };
const withSwitch = (entry: ServerProvider): ServerProvider => ({
  ...entry,
  models: entry.models.map((model) => ({
    ...model,
    capabilities: {
      optionDescriptors: [{ id: "ultracode", label: "Ultracode", type: "boolean" as const }],
    },
  })),
});
const ultracodeSources = [withSwitch(providers[0]!), providers[1]!];
const ultracodeSettings = Option.some({
  getSettings: Effect.succeed({
    ...DEFAULT_SERVER_SETTINGS,
    projectSettingsOverrides: {
      [projectId]: {
        threadModelMode: "tracks" as const,
        modelLanes: {
          routine: [{ instanceId: claude, model: "claude-opus-5-5", options: [ultracode] }],
        },
      },
    },
  }),
} as unknown as ServerSettings.ServerSettingsService["Service"]);
const ultracodeLaunch = (
  modelSelection: Parameters<typeof routeUnnamedLaunch>[0]["modelSelection"],
  over: Partial<Parameters<typeof routeUnnamedLaunch>[0]> = {},
) =>
  routeUnnamedLaunch({
    project: { projectId },
    providers: ultracodeSources,
    modelSelection,
    title: "New thread",
    text: "Fix the typo in README",
    settings: ultracodeSettings,
    ...over,
  });
const isOn = (selection: { readonly options?: ReadonlyArray<{ id: string; value: unknown }> }) =>
  selection.options?.find((option) => option.id === "ultracode")?.value;

it.effect("starts a thread the track moves with the row's Ultracode", () =>
  Effect.gen(function* () {
    const result = yield* ultracodeLaunch(shown);
    assert.strictEqual(result.modelSelection.model, "claude-opus-5-5");
    assert.isTrue(result.routing?.moved);
    assert.strictEqual(isOn(result.modelSelection), true);
    const off = yield* ultracodeLaunch({ ...shown, options: [{ id: "ultracode", value: false }] });
    assert.isTrue(off.routing?.moved);
    assert.strictEqual(isOn(off.modelSelection), false);
    assert.strictEqual(isOn(off.routing!.selection), false);
  }),
);

it.effect("gives the row's Ultracode to a launch already on the track's model", () =>
  Effect.gen(function* () {
    const opus = {
      instanceId: claude,
      model: "claude-opus-5-5",
      options: [{ id: "thinking", value: true }],
    };
    const result = yield* ultracodeLaunch(opus);
    assert.isFalse(result.routing?.moved);
    assert.deepEqual(result.modelSelection.options, [{ id: "thinking", value: true }, ultracode]);
    // The launch turned it off itself: the row does not turn it back on.
    const off = { ...opus, options: [{ id: "ultracode", value: false }] };
    assert.deepEqual((yield* ultracodeLaunch(off)).modelSelection, off);
  }),
);

it.effect("never gives the row's Ultracode to a model that does not offer it", () =>
  Effect.gen(function* () {
    const opus = { instanceId: claude, model: "claude-opus-5-5" };
    const result = yield* ultracodeLaunch(opus, { providers });
    assert.isFalse(result.routing?.moved);
    assert.deepEqual(result.modelSelection, opus);
  }),
);

it.effect("drops a Daily row's Ultracode from an unpicked draft routed to a row without it", () =>
  Effect.gen(function* () {
    // The draft was seeded from Daily (Ultracode on); the task is hard and Complex
    // is topped by the same model with the switch off.
    const seeded = { instanceId: claude, model: "claude-opus-5-5", options: [ultracode] };
    const lanes = Option.some({
      getSettings: Effect.succeed({
        ...DEFAULT_SERVER_SETTINGS,
        projectSettingsOverrides: {
          [projectId]: {
            threadModelMode: "tracks" as const,
            modelLanes: {
              routine: [seeded],
              complex: [{ instanceId: claude, model: "claude-opus-5-5" }],
            },
          },
        },
      }),
    } as unknown as ServerSettings.ServerSettingsService["Service"]);
    const hard = { settings: lanes, laneHint: "complex" as const, seededFromTrack: true };
    assert.isUndefined(isOn((yield* ultracodeLaunch(seeded, hard)).modelSelection));
    // Routed to Daily, the row's switch goes back on.
    const daily = { ...hard, laneHint: "routine" as const };
    assert.strictEqual(isOn((yield* ultracodeLaunch(seeded, daily)).modelSelection), true);
    // A worker that carries it by its own choice keeps it.
    const own = { settings: lanes, laneHint: "complex" as const };
    assert.strictEqual(isOn((yield* ultracodeLaunch(seeded, own)).modelSelection), true);
  }),
);

it.effect("starts a moved thread without the row's Ultracode where its model lists none", () =>
  Effect.gen(function* () {
    const result = yield* ultracodeLaunch(shown, { providers });
    assert.isTrue(result.routing?.moved);
    assert.strictEqual(result.modelSelection.model, "claude-opus-5-5");
    assert.isUndefined(isOn(result.modelSelection));
  }),
);

it.effect("keeps a routine's own thread off the row's Ultracode", () =>
  Effect.gen(function* () {
    const moved = yield* ultracodeLaunch(shown, { rowUltracode: false });
    assert.strictEqual(moved.modelSelection.model, "claude-opus-5-5");
    assert.isUndefined(isOn(moved.modelSelection));
    assert.isUndefined(isOn(moved.routing!.selection));
    const opus = { instanceId: claude, model: "claude-opus-5-5" };
    assert.deepEqual((yield* ultracodeLaunch(opus, { rowUltracode: false })).modelSelection, opus);
  }),
);

// 1934: complex work with no Complex model and the Daily fallback switch off.
const fableless = Option.some({
  getSettings: Effect.succeed({
    ...DEFAULT_SERVER_SETTINGS,
    modelLanes: { complex: [], routine: [], complexEmpty: true, complexFallsBackToDaily: false },
    projectSettingsOverrides: { [projectId]: { threadModelMode: "tracks" } },
  }),
} as unknown as ServerSettings.ServerSettingsService["Service"]);
const launchHard = (seededFromTrack: boolean | undefined) =>
  routeUnnamedLaunch({
    project: { projectId },
    providers,
    modelSelection: shown,
    title: "New thread",
    text: "Design the sync protocol",
    laneHint: "complex",
    settings: fableless,
    ...(seededFromTrack === undefined ? {} : { seededFromTrack }),
  });

it.effect(
  "refuses a draft seeded from the track when Complex has no model and the switch is off",
  () =>
    Effect.gen(function* () {
      const result = yield* launchHard(true);
      assert.deepEqual(result.modelSelection, shown);
      assert.isNull(result.routing);
      assert.isTrue(result.refused?.startsWith("Complex work has no model that can run here"));
      assert.include(result.refused, "Use Daily when Complex has no model");
    }),
);

it.effect("keeps a model the person picked, though the switch is off (D-05)", () =>
  Effect.gen(function* () {
    assert.deepEqual(yield* launchHard(undefined), {
      modelSelection: shown,
      routing: null,
      refused: null,
    });
  }),
);

// 1934: an emptied Complex track with the Daily fallback switch on (the default).
const emptiedOn = (routine: ReadonlyArray<{ instanceId: ProviderInstanceId; model: string }>) =>
  Option.some({
    getSettings: Effect.succeed({
      ...DEFAULT_SERVER_SETTINGS,
      modelLanes: { complex: [], routine, complexEmpty: true },
      projectSettingsOverrides: { [projectId]: { threadModelMode: "tracks" } },
    }),
  } as unknown as ServerSettings.ServerSettingsService["Service"]);
const opusHere = { instanceId: claude, model: "claude-opus-5-5" };
const luna = { instanceId: codex, model: "gpt-6-luna" };
const withLuna = [
  providers[0]!,
  source(codex, "codex", "chatgpt", "gpt-6.1-sol", {
    models: [
      { slug: "gpt-6.1-sol", name: "gpt-6.1-sol", isCustom: false, capabilities: null },
      { slug: "gpt-6-luna", name: "gpt-6-luna", isCustom: false, capabilities: null },
    ],
  }),
];
const launchEmptied = (
  routine: ReadonlyArray<{ instanceId: ProviderInstanceId; model: string }>,
  modelSelection: { instanceId: ProviderInstanceId; model: string },
) =>
  routeUnnamedLaunch({
    project: { projectId },
    providers: withLuna,
    modelSelection,
    title: "New thread",
    text: "Design the sync protocol",
    laneHint: "complex",
    settings: emptiedOn(routine),
    seededFromTrack: true,
  });

it.effect(
  "starts a draft's complex work on Daily in Daily's order when Complex was emptied, switch on",
  () =>
    Effect.gen(function* () {
      const firstPaid = yield* launchEmptied([opusHere, luna, shown], shown);
      assert.deepEqual(
        {
          instanceId: firstPaid.modelSelection.instanceId,
          model: firstPaid.modelSelection.model,
        },
        opusHere,
      );
      assert.strictEqual(firstPaid.routing?.lane, "complex");
      assert.isNull(firstPaid.refused);

      // When a free model comes first on Daily, complex work follows Daily's order and starts on it.
      const firstFree = yield* launchEmptied([luna, opusHere, shown], shown);
      assert.deepEqual(
        {
          instanceId: firstFree.modelSelection.instanceId,
          model: firstFree.modelSelection.model,
        },
        luna,
      );
      assert.strictEqual(firstFree.routing?.lane, "complex");
      assert.isNull(firstFree.refused);
    }),
);

it.effect(
  "starts a draft seeded with a free model when only it is left on Daily for complex work",
  () =>
    Effect.gen(function* () {
      const result = yield* launchEmptied([luna], luna);
      assert.deepEqual(
        {
          instanceId: result.modelSelection.instanceId,
          model: result.modelSelection.model,
        },
        luna,
      );
      assert.strictEqual(result.routing?.lane, "complex");
      assert.isNull(result.refused);
    }),
);

const freeLeft = (
  over: Record<string, unknown>,
  list: ReadonlyArray<ServerProvider>,
  seededFromTrack = true,
) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse("2026-10-25T01:00:00.000Z"));
    return yield* routeUnnamedLaunch({
      project: { projectId },
      providers: list,
      modelSelection: luna,
      title: "New thread",
      text: "Design the sync protocol",
      laneHint: "complex",
      settings: Option.some({
        getSettings: Effect.succeed({
          ...DEFAULT_SERVER_SETTINGS,
          providerLimitSwitchAtPercent: 90,
          modelLanes: { complex: [], routine: [luna], complexEmpty: true },
          ...over,
          projectSettingsOverrides: { [projectId]: { threadModelMode: "tracks" } },
        }),
      } as unknown as ServerSettings.ServerSettingsService["Service"]),
      seededFromTrack,
    });
  });

const busy = (percent: number) => ({
  usageLimits: {
    checkedAt: "2026-10-25T00:00:00.000Z",
    windows: [
      {
        id: "five_hour",
        kind: "session" as const,
        label: "Session",
        usedPercent: percent,
        resetsAt: "2099-10-25T05:00:00.000Z",
      },
    ],
  },
});

it.effect("skips a free Daily entry at its usage threshold or ruled out by an avoid rule", () =>
  Effect.gen(function* () {
    const lunaAt92 = [providers[0]!, { ...withLuna[1]!, ...busy(92) }];
    const byLimit = yield* freeLeft(
      { modelLanes: { complex: [], routine: [luna, opusHere], complexEmpty: true } },
      lunaAt92,
    );
    assert.strictEqual(byLimit.modelSelection.model, opusHere.model);
    assert.strictEqual(byLimit.routing?.lane, "complex");
    assert.isNull(byLimit.refused);

    const byAvoid = yield* freeLeft(
      {
        modelLanes: { complex: [], routine: [luna, opusHere], complexEmpty: true },
        learnedModelPreferences: [
          {
            id: "avoid-luna",
            keywords: [],
            lane: "complex" as const,
            action: { kind: "avoid" as const, model: luna },
            createdAt: "2026-10-25T00:00:00.000Z",
          },
        ],
      },
      withLuna,
    );
    assert.strictEqual(byAvoid.modelSelection.model, opusHere.model);
    assert.strictEqual(byAvoid.routing?.lane, "complex");
    assert.isNull(byAvoid.refused);
  }),
);

it.effect(
  "keeps a free model the person picked when the switch is off, and refuses a seeded draft",
  () =>
    Effect.gen(function* () {
      const off = {
        modelLanes: {
          complex: [],
          routine: [luna],
          complexEmpty: true,
          complexFallsBackToDaily: false,
        },
      };
      const picked = yield* freeLeft(off, withLuna, false);
      assert.isNull(picked.routing);
      assert.isNull(picked.refused);
      assert.deepEqual(picked.modelSelection, luna);

      const seeded = yield* freeLeft(off, withLuna, true);
      assert.isNull(seeded.routing);
      assert.isTrue(seeded.refused?.startsWith("Complex work has no model that can run here"));
    }),
);

it.effect("records the preferred Complex row only when capacity diverted an unpicked launch", () =>
  Effect.gen(function* () {
    const at = "2026-12-18T12:00:00.000Z";
    yield* TestClock.setTime(Date.parse(at));
    const home = { instanceId: claude, model: "claude-opus-5-5" };
    const result = yield* routeUnnamedLaunch({
      project: { projectId },
      providers: [
        {
          ...providers[0]!,
          usageLimits: {
            checkedAt: at,
            windows: [{ id: "weekly", label: "Weekly", kind: "weekly", usedPercent: 100 }],
          },
        },
        providers[1]!,
      ],
      modelSelection: shown,
      title: "New thread",
      text: "Design the sync protocol",
      laneHint: "complex",
      seededFromTrack: true,
      settings: Option.some({
        getSettings: Effect.succeed({
          ...DEFAULT_SERVER_SETTINGS,
          threadModelMode: "tracks",
          modelLanes: { complex: [home, shown], routine: [shown] },
        }),
      } as unknown as ServerSettings.ServerSettingsService["Service"]),
    });
    assert.strictEqual(result.modelSelection.instanceId, codex);
    assert.deepEqual(result.launchFallbackFrom, home);
  }),
);
