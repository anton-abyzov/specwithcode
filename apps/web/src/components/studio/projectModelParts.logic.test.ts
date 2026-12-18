import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ProjectId,
  type ProjectSettingsOverrides,
  type ServerSettings,
} from "@specweave-studio/contracts";
import { resolveProjectSettings } from "@specweave-studio/shared/projectSettings";
import { applyServerSettingsPatch } from "@specweave-studio/shared/serverSettings";
import { describe, expect, it } from "vite-plus/test";

import {
  planProjectPartSet,
  planScopedSettingFieldClear,
  planScopedSettingsPatch,
  snapshotProjectOverrideEdits,
  planProjectOverrideEdits,
  unreachableScopeMachines,
} from "../settings/scopedSettings";
import {
  complexPartFields,
  describeProjectModelPart,
  describeProjectModelParts,
  ownedProjectModelParts,
  planProjectModelPartsReset,
  projectModelPartLine,
  type ProjectModelPartTarget,
} from "./projectModelParts.logic";

const opus = { instanceId: "claudeAgent", model: "claude-opus-5-5" } as never;
const sonnet = { instanceId: "claudeAgent", model: "claude-sonnet-5-5" } as never;
const neon = { instanceId: "copilot", model: "gemini-4-neon" } as never;

function machine(
  id: string,
  options: {
    global?: Partial<ServerSettings>;
    own?: ProjectSettingsOverrides;
    connected?: boolean;
    trackOverrides?: boolean;
    perKey?: boolean;
  } = {},
) {
  const projectId = ProjectId.make(`project-${id}`);
  return {
    environmentId: EnvironmentId.make(id),
    label: id,
    projectId,
    connection: {
      phase: options.connected === false ? ("offline" as const) : ("connected" as const),
    },
    serverConfig: {
      settings: {
        ...DEFAULT_SERVER_SETTINGS,
        ...options.global,
        projectSettingsOverrides: options.own ? { [projectId]: options.own } : {},
      } as ServerSettings,
      environment: {
        capabilities: {
          projectSettingsOverrides: true,
          projectSettingsOverrideChanges: options.perKey !== false,
          projectTrackOverrides: options.trackOverrides !== false,
          advisor: true,
        },
      },
    },
  };
}
type Machine = ReturnType<typeof machine>;

const scopeOf = (machines: readonly Machine[]) =>
  ({
    kind: "project",
    group: {},
    environmentId: null,
    label: "project",
    members: machines.map((entry) => ({
      id: entry.projectId,
      environmentId: entry.environmentId,
      environmentLabel: entry.label,
    })),
    environmentIds: machines.map((entry) => entry.environmentId),
  }) as never;

const targetsOf = (machines: readonly Machine[]): ProjectModelPartTarget[] =>
  machines
    .filter((entry) => entry.connection.phase === "connected")
    .map((entry) => {
      const resolved = resolveProjectSettings(entry.serverConfig.settings, entry.projectId);
      return {
        environmentId: entry.environmentId,
        label: entry.label,
        settings: resolved.settings,
        overrides: resolved.overrides,
        global: entry.serverConfig.settings,
      };
    });

/** What a machine holds for the project after the plan's write to it. */
function stored(
  entry: Machine,
  plan: { readonly serverWrites: readonly { environmentId: string; patch: unknown }[] },
) {
  return plan.serverWrites
    .filter((write) => write.environmentId === entry.environmentId)
    .reduce(
      (settings, write) => applyServerSettingsPatch(settings, write.patch as never),
      entry.serverConfig.settings,
    ).projectSettingsOverrides[entry.projectId];
}

describe("project model parts", () => {
  it("reads a project with nothing of its own as following global", () => {
    const one = machine("M5", {
      global: {
        adversarialReview: {
          ...DEFAULT_SERVER_SETTINGS.adversarialReview,
          autoOnFeatureComplete: true,
        },
      },
    });
    const states = describeProjectModelParts(targetsOf([one]), one.environmentId);
    expect(ownedProjectModelParts(states)).toEqual([]);
    const auto = states.find((state) => state.id === "autoReview")!;
    expect(auto).toMatchObject({ owned: false, split: false, resolved: true, global: true });
    expect(auto.globalDiffers).toBe(false);
  });

  it("names owners and followers, and sees a global difference the project did not make", () => {
    // The owner's case: the project sets nothing for automatic review; two machines have global on.
    const on = { ...DEFAULT_SERVER_SETTINGS.adversarialReview, autoOnFeatureComplete: true };
    const m5 = machine("M5", {
      global: { adversarialReview: on },
      own: { modelLanes: { routine: [opus, sonnet] }, adversarialReview: { reviewers: [neon] } },
    });
    const win = machine("win");
    const targets = targetsOf([m5, win]);
    const auto = describeProjectModelPart("autoReview", targets, m5.environmentId);
    expect(auto.owned).toBe(false);
    expect(auto.globalDiffers).toBe(true);
    expect(auto.followers.map((entry) => [entry.label, entry.value])).toEqual([
      ["M5", true],
      ["win", false],
    ]);
    const daily = describeProjectModelPart("daily", targets, win.environmentId);
    expect(daily.owners.map((entry) => entry.label)).toEqual(["M5"]);
    expect(daily.followers.map((entry) => entry.label)).toEqual(["win"]);
    expect(daily.split).toBe(true);
    // The machine in view follows: an edit starts from the first owner's value.
    expect(daily.seed).toEqual([opus, sonnet]);
    expect(ownedProjectModelParts(describeProjectModelParts(targets, null))).toEqual([
      "daily",
      "reviewOrder",
    ]);
  });

  it("marks an owned value that equals global, and owners that disagree", () => {
    const lanes = { ...DEFAULT_SERVER_SETTINGS.modelLanes, complex: [opus] };
    const a = machine("a", {
      global: { modelLanes: lanes },
      own: { modelLanes: { complex: [opus] } },
    });
    expect(describeProjectModelPart("complex", targetsOf([a]), null)).toMatchObject({
      owned: true,
      sameAsGlobal: true,
      split: false,
    });
    const b = machine("b", { own: { modelLanes: { complex: [sonnet] } } });
    const both = describeProjectModelPart("complex", targetsOf([a, b]), null);
    expect(both.split).toBe(true);
    expect(both.sameAsGlobal).toBe(false);
  });

  it("treats limits and advisor as whole parts", () => {
    const a = machine("a", {
      own: { providerLimitAction: "wait" as never, advisor: { enabled: true } },
    });
    const states = describeProjectModelParts(targetsOf([a]), null);
    expect(ownedProjectModelParts(states)).toEqual(["limits", "advisor"]);
    const plan = planProjectModelPartsReset(scopeOf([a]), [a], ["limits", "advisor"]);
    expect(stored(a, plan)).toBeUndefined();
  });

  it("saves a part on every machine, also where the value equals global", () => {
    const on = { ...DEFAULT_SERVER_SETTINGS.adversarialReview, autoOnFeatureComplete: true };
    const m5 = machine("M5", {
      global: { adversarialReview: on },
      own: { adversarialReview: { reviewers: [neon] } },
    });
    const win = machine("win");
    const plan = planProjectPartSet(scopeOf([m5, win]), [m5, win], "adversarialReview", {
      autoOnFeatureComplete: true,
    });
    expect(plan.unavailableReason).toBeNull();
    expect(stored(m5, plan)).toEqual({
      adversarialReview: { reviewers: [neon], autoOnFeatureComplete: true },
    });
    expect(stored(win, plan)).toEqual({ adversarialReview: { autoOnFeatureComplete: true } });
  });

  it("writes a whole value to a server that stores tracks whole", () => {
    const old = machine("old", {
      trackOverrides: false,
      global: { modelLanes: { complex: [opus], routine: [opus] } as never },
    });
    const plan = planProjectPartSet(scopeOf([old]), [old], "modelLanes", { routine: [sonnet] });
    expect(stored(old, plan)).toEqual({ modelLanes: { complex: [opus], routine: [sonnet] } });
  });

  it("resets one part and keeps the others", () => {
    const a = machine("a", {
      own: {
        defaultAutoPull: true,
        modelLanes: { routine: [opus], complex: [sonnet] },
        adversarialReview: { reviewers: [neon], autoOnFeatureComplete: false },
      },
    });
    const plan = planProjectModelPartsReset(scopeOf([a]), [a], ["daily", "autoReview"]);
    expect(plan.wholeKeyResets).toEqual([]);
    expect(stored(a, plan)).toEqual({
      defaultAutoPull: true,
      modelLanes: { complex: [sonnet] },
      adversarialReview: { reviewers: [neon] },
    });
    // The last field of a key clears the key: never an empty list or Off.
    const rest = planProjectModelPartsReset(
      scopeOf([a]),
      [a],
      ["daily", "complex", "reviewOrder", "autoReview"],
    );
    expect(stored(a, rest)).toEqual({ defaultAutoPull: true });
    // The same on a server that only replaces whole entries.
    const whole = machine("w", {
      perKey: false,
      own: {
        modelLanes: { routine: [opus], complex: [sonnet] },
        providerLimitAction: "wait" as never,
      },
    });
    expect(
      stored(whole, planProjectModelPartsReset(scopeOf([whole]), [whole], ["daily", "limits"])),
    ).toEqual({
      modelLanes: { complex: [sonnet] },
    });
    // Nothing left of the project's own there: the entry is removed, not left empty.
    const last = machine("x", {
      perKey: false,
      own: { modelLanes: { routine: [opus] }, providerLimitAction: "wait" as never },
    });
    const emptied = planProjectModelPartsReset(scopeOf([last]), [last], ["daily", "limits"]);
    expect(emptied.serverWrites[0]!.patch).toEqual({
      projectSettingsOverrides: { [last.projectId]: null },
    });
  });

  it("clears the whole key on a whole-value server and says what else reset", () => {
    const old = machine("old", {
      trackOverrides: false,
      own: {
        adversarialReview: { reviewers: [neon], autoOnFeatureComplete: true, tier: "regular" },
      },
    });
    const plan = planProjectModelPartsReset(scopeOf([old]), [old], ["autoReview"]);
    expect(stored(old, plan)).toBeUndefined();
    expect(plan.wholeKeyResets).toEqual([
      {
        environmentId: old.environmentId,
        label: "old",
        key: "adversarialReview",
        alsoReset: ["reviewers", "tier"],
      },
    ]);
  });

  it("names offline machines and restores what each machine held on Undo", () => {
    const a = machine("a", { own: { modelLanes: { routine: [opus] } } });
    const b = machine("b");
    const off = machine("off", { connected: false });
    const all = [a, b, off];
    expect(unreachableScopeMachines(scopeOf(all), all)).toEqual(["off"]);
    const before = snapshotProjectOverrideEdits(scopeOf(all), all, ["modelLanes"]);
    const plan = planProjectPartSet(scopeOf(all), all, "modelLanes", { routine: [sonnet] });
    expect(plan.serverWrites.map((write) => write.environmentId)).toEqual(["a", "b"]);
    const after = (entry: Machine) => ({
      ...entry,
      serverConfig: {
        ...entry.serverConfig,
        settings: plan.serverWrites
          .filter((write) => write.environmentId === entry.environmentId)
          .reduce(
            (settings, write) => applyServerSettingsPatch(settings, write.patch as never),
            entry.serverConfig.settings,
          ),
      },
    });
    const undone = planProjectOverrideEdits([after(a), after(b)], before);
    expect(stored(after(a), undone)).toEqual({ modelLanes: { routine: [opus] } });
    expect(stored(after(b), undone)).toBeUndefined();
  });

  describe("an empty Complex track and its Daily switch (1934)", () => {
    const line = (value: unknown) =>
      projectModelPartLine(
        "complex",
        value,
        (selection) => selection.model,
        () => "",
      );

    it("reads an owned empty Complex as No models, apart from the built-in order", () => {
      const a = machine("a", { own: { modelLanes: { complex: [], complexEmpty: true } } });
      const state = describeProjectModelPart("complex", targetsOf([a]), null);
      expect(state.owned).toBe(true);
      expect(state.resolved).toEqual({ complex: [], complexEmpty: true });
      expect(line(state.resolved)).toBe("No models");
      expect(line(state.global)).toBe("Built-in order");
      expect(state.sameAsGlobal).toBe(false);
      expect(line({ complex: [opus], complexFallsBackToDaily: false })).toBe(
        "claude-opus-5-5. Use Daily: Off",
      );
    });

    it("owns the Complex part when the project sets only the switch", () => {
      const a = machine("a", { own: { modelLanes: { complexFallsBackToDaily: false } } });
      const state = describeProjectModelPart("complex", targetsOf([a]), null);
      expect(state.owned).toBe(true);
      expect(state.resolved).toEqual({ complex: [], complexFallsBackToDaily: false });
    });

    it("resets the Complex part: its list, the empty mark and the switch follow the machine", () => {
      const a = machine("a", {
        own: {
          modelLanes: {
            routine: [opus],
            complex: [],
            complexEmpty: true,
            complexFallsBackToDaily: false,
          },
        },
      });
      const plan = planProjectModelPartsReset(scopeOf([a]), [a], ["complex"]);
      expect(stored(a, plan)).toEqual({ modelLanes: { routine: [opus] } });
      const only = machine("b", {
        own: { modelLanes: { complex: [], complexEmpty: true, complexFallsBackToDaily: false } },
      });
      expect(
        stored(only, planProjectModelPartsReset(scopeOf([only]), [only], ["complex"])),
      ).toBeUndefined();
    });

    it("clears the empty mark with the Complex row, and keeps the switch row", () => {
      const a = machine("a", {
        own: { modelLanes: { complex: [], complexEmpty: true, complexFallsBackToDaily: false } },
      });
      const plan = planScopedSettingFieldClear(scopeOf([a]), [a], "modelLanes", "complex");
      expect(stored(a, plan)).toEqual({ modelLanes: { complexFallsBackToDaily: false } });
    });

    it("stores the empty list with its mark, also over a machine on the built-in order", () => {
      const a = machine("a");
      const plan = planScopedSettingsPatch(scopeOf([a]), [a], {
        modelLanes: { complex: [], complexEmpty: true } as never,
      });
      expect(stored(a, plan)).toEqual({ modelLanes: { complex: [], complexEmpty: true } });
    });

    it("uses the view's Complex everywhere with its mark and switch", () => {
      const a = machine("a", { own: { modelLanes: { complex: [], complexEmpty: true } } });
      const b = machine("b", { global: { modelLanes: { complex: [opus], routine: [] } } });
      const state = describeProjectModelPart("complex", targetsOf([a, b]), a.environmentId);
      const plan = planProjectPartSet(
        scopeOf([a, b]),
        [a, b],
        "modelLanes",
        complexPartFields(state.resolved),
      );
      const own = { complex: [], complexEmpty: true, complexFallsBackToDaily: true };
      expect(stored(a, plan)).toEqual({ modelLanes: own });
      expect(stored(b, plan)).toEqual({ modelLanes: own });
    });
  });
});
