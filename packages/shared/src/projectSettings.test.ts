import {
  DEFAULT_SERVER_SETTINGS,
  PROJECT_SCOPED_SERVER_SETTING_KEYS,
  ProjectId,
  ProviderInstanceId,
} from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";
import { createModelSelection } from "./model.ts";
import {
  hasProjectSettingsOverrides,
  projectThreadModel,
  resolveProjectFileBackedSetting,
  resolveProjectSettings,
  resolveWorktreeCleanup,
  withProjectSettingsOverrides,
} from "./projectSettings.ts";
import { applyProjectSettingsOverrideChange, applyServerSettingsPatch } from "./serverSettings.ts";

const projectId = ProjectId.make("project-a");
const otherProjectId = ProjectId.make("project-b");

describe("resolveProjectSettings", () => {
  it("inherits every scopable key when the project has no overrides", () => {
    const resolved = resolveProjectSettings(DEFAULT_SERVER_SETTINGS, projectId);
    expect(resolved.settings).toBe(DEFAULT_SERVER_SETTINGS);
    for (const key of PROJECT_SCOPED_SERVER_SETTING_KEYS) {
      expect(resolved.sources[key]).toBe("environment");
    }
    expect(resolveProjectSettings(DEFAULT_SERVER_SETTINGS, null).settings).toBe(
      DEFAULT_SERVER_SETTINGS,
    );
  });

  it("ignores an override left undefined by a forward-compatible decode", () => {
    const resolved = resolveProjectSettings(
      {
        ...DEFAULT_SERVER_SETTINGS,
        defaultRuntimeMode: "full-access",
        projectSettingsOverrides: { [projectId]: { defaultRuntimeMode: undefined } as never },
      },
      projectId,
    );
    expect(resolved.settings.defaultRuntimeMode).toBe("full-access");
    expect(resolved.sources.defaultRuntimeMode).toBe("environment");
    expect(
      hasProjectSettingsOverrides({
        projectSettingsOverrides: { [projectId]: { defaultRuntimeMode: undefined } as never },
      }),
    ).toBe(false);
  });

  it("lets a project change one track and inherit the machine's other tracks", () => {
    const pick = (instance: string, model: string) =>
      createModelSelection(ProviderInstanceId.make(instance), model);
    const sol = pick("codex", "gpt-6.1-sol");
    const fable = pick("claudeAgent", "claude-fable-5-2");
    const opus = pick("claudeAgent", "claude-opus-5-5");
    const resolved = resolveProjectSettings(
      {
        ...DEFAULT_SERVER_SETTINGS,
        modelLanes: { complex: [fable], routine: [sol] },
        adversarialReview: { ...DEFAULT_SERVER_SETTINGS.adversarialReview, reviewers: [sol] },
        projectSettingsOverrides: {
          [projectId]: {
            modelLanes: { routine: [opus] },
            adversarialReview: { autoOnFeatureComplete: true },
          },
        },
      },
      projectId,
    ).settings;
    expect(resolved.modelLanes).toEqual({ complex: [fable], routine: [opus] });
    expect(resolved.adversarialReview).toEqual({
      autoOnFeatureComplete: true,
      reviewers: [sol],
      tier: "regular",
    });
    // An empty list the project saved is its choice of the built-in order, and a
    // whole object stored by an older version still applies as it was.
    const builtIn = resolveProjectSettings(
      {
        ...DEFAULT_SERVER_SETTINGS,
        modelLanes: { complex: [fable], routine: [sol] },
        adversarialReview: { ...DEFAULT_SERVER_SETTINGS.adversarialReview, reviewers: [sol] },
        projectSettingsOverrides: {
          [projectId]: {
            modelLanes: { complex: [], routine: [opus] },
            adversarialReview: { reviewers: [] },
          },
        },
      },
      projectId,
    ).settings;
    expect(builtIn.modelLanes).toEqual({ complex: [], routine: [opus] });
    expect(builtIn.adversarialReview.reviewers).toEqual([]);
  });

  it("treats a null project like an absent one before the shell snapshot arrives", () => {
    // The mobile new-task flow resolves settings while its selected project is
    // still null; reading the aggregate's legacy fields off null crashed launch.
    expect(resolveProjectSettings(DEFAULT_SERVER_SETTINGS, null, null).settings).toBe(
      DEFAULT_SERVER_SETTINGS,
    );
  });

  it("applies overrides per key and reports their source", () => {
    const settings = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
      defaultAutoPull: true,
      sidebarAutoSettleAfterDays: 3,
      projectSettingsOverrides: {
        [projectId]: { defaultAutoPull: false, sidebarAutoSettleAfterDays: null },
      },
    });
    const resolved = resolveProjectSettings(settings, projectId);
    expect(resolved.settings.defaultAutoPull).toBe(false);
    expect(resolved.settings.sidebarAutoSettleAfterDays).toBeNull();
    expect(resolved.settings.defaultThreadEnvMode).toBe(settings.defaultThreadEnvMode);
    expect(resolved.sources.defaultAutoPull).toBe("project");
    expect(resolved.sources.sidebarAutoSettleAfterDays).toBe("project");
    expect(resolved.sources.defaultThreadEnvMode).toBe("environment");
    expect(resolveProjectSettings(settings, otherProjectId).settings.defaultAutoPull).toBe(true);
  });

  it("lets a project's single fallback model outrank an environment fallback order", () => {
    const codex = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-6" };
    const claude = { instanceId: ProviderInstanceId.make("claudeAgent"), model: "opus" };
    const copilot = { instanceId: ProviderInstanceId.make("copilot"), model: "gpt-5" };
    const settings = {
      ...DEFAULT_SERVER_SETTINGS,
      providerLimitFallbackModels: [codex, claude],
      projectSettingsOverrides: {
        [projectId]: { providerLimitFallbackModelSelection: copilot },
        [otherProjectId]: {
          providerLimitFallbackModelSelection: copilot,
          providerLimitFallbackModels: [claude],
        },
      },
    };
    expect(
      resolveProjectSettings(settings, projectId).settings.providerLimitFallbackModels,
    ).toEqual([copilot]);
    expect(
      resolveProjectSettings(settings, otherProjectId).settings.providerLimitFallbackModels,
    ).toEqual([claude]);
    expect(resolveProjectSettings(settings, null).settings.providerLimitFallbackModels).toEqual([
      codex,
      claude,
    ]);
  });

  it("keeps the environment text generation model when the override's provider is disabled", () => {
    const disabledSelection = createModelSelection(ProviderInstanceId.make("claudeAgent"), "opus");
    const settings = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
      providers: { claudeAgent: { enabled: false } },
      projectSettingsOverrides: {
        [projectId]: { textGenerationModelSelection: disabledSelection },
      },
    });
    const resolved = resolveProjectSettings(settings, projectId);
    expect(resolved.settings.textGenerationModelSelection).toEqual(
      settings.textGenerationModelSelection,
    );
    expect(resolved.sources.textGenerationModelSelection).toBe("environment");
  });

  it("honours the aggregate's own fields only until the server has folded them", () => {
    const aggregateModel = createModelSelection(ProviderInstanceId.make("codex"), "gpt-5.5");
    const project = {
      defaultModelSelection: aggregateModel,
      defaultThreadEnvMode: "local" as const,
    };
    const unfolded = resolveProjectSettings(
      { ...DEFAULT_SERVER_SETTINGS, projectSettingsFolded: false },
      projectId,
      project,
    );
    expect(unfolded.settings.defaultModelSelection).toEqual(aggregateModel);
    expect(unfolded.settings.defaultThreadEnvMode).toBe("local");
    expect(unfolded.sources.defaultModelSelection).toBe("project");
    // A stored override still beats the aggregate before the fold.
    const overridden = resolveProjectSettings(
      {
        ...DEFAULT_SERVER_SETTINGS,
        projectSettingsFolded: false,
        projectSettingsOverrides: { [projectId]: { defaultThreadEnvMode: "worktree" } },
      },
      projectId,
      project,
    );
    expect(overridden.settings.defaultThreadEnvMode).toBe("worktree");
    // After the fold a reset in the record wins over the stale aggregate.
    const folded = resolveProjectSettings(
      { ...DEFAULT_SERVER_SETTINGS, projectSettingsFolded: true },
      projectId,
      project,
    );
    expect(folded.settings.defaultModelSelection).toBeNull();
    expect(folded.sources.defaultModelSelection).toBe("environment");
  });

  it("keeps the environment default model when the override's provider is disabled", () => {
    const disabledSelection = createModelSelection(ProviderInstanceId.make("claudeAgent"), "opus");
    const settings = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
      providers: { claudeAgent: { enabled: false } },
      projectSettingsOverrides: { [projectId]: { defaultModelSelection: disabledSelection } },
    });
    const resolved = resolveProjectSettings(settings, projectId);
    expect(resolved.settings.defaultModelSelection).toBeNull();
    expect(resolved.sources.defaultModelSelection).toBe("environment");
  });
});

describe("resolveProjectSettings with a specweave-studio.json", () => {
  it("walks project override, file, then built-in for the per-project workspace key", () => {
    const file = { defaultThreadEnvMode: "worktree" as const };
    const fromOverride = resolveProjectSettings(
      {
        ...DEFAULT_SERVER_SETTINGS,
        projectSettingsOverrides: { [projectId]: { defaultThreadEnvMode: "local" } },
      },
      projectId,
      null,
      file,
    );
    expect(fromOverride.settings.defaultThreadEnvMode).toBe("local");
    expect(fromOverride.sources.defaultThreadEnvMode).toBe("project");

    // The workspace choice is per project only: a value left on the
    // environment tier by an older version no longer decides, so the file
    // tier below it applies instead of being outranked by it.
    const fromEnvironment = resolveProjectSettings(
      { ...DEFAULT_SERVER_SETTINGS, defaultThreadEnvMode: "local" },
      projectId,
      null,
      file,
    );
    expect(fromEnvironment.settings.defaultThreadEnvMode).toBe("worktree");
    expect(fromEnvironment.sources.defaultThreadEnvMode).toBe("specweave-studio.json");

    const fromFile = resolveProjectSettings(DEFAULT_SERVER_SETTINGS, projectId, null, file);
    expect(fromFile.settings.defaultThreadEnvMode).toBe("worktree");
    expect(fromFile.sources.defaultThreadEnvMode).toBe("specweave-studio.json");

    const builtIn = resolveProjectSettings(DEFAULT_SERVER_SETTINGS, projectId, null, null);
    expect(builtIn.settings.defaultThreadEnvMode).toBe("local");
    expect(builtIn.sources.defaultThreadEnvMode).toBe("environment");
    // A stored null override defers like an unset one and is not reported
    // as the project's value.
    const nullOverride = resolveProjectSettings(
      {
        ...DEFAULT_SERVER_SETTINGS,
        projectSettingsOverrides: { [projectId]: { defaultThreadEnvMode: null } as never },
      },
      projectId,
      null,
      file,
    );
    expect(nullOverride.settings.defaultThreadEnvMode).toBe("worktree");
    expect(nullOverride.sources.defaultThreadEnvMode).toBe("specweave-studio.json");
    // A file that does not mention the key leaves the source alone too.
    expect(
      resolveProjectSettings(DEFAULT_SERVER_SETTINGS, projectId, null, {}).sources
        .defaultThreadEnvMode,
    ).toBe("environment");
  });

  it("resolves one key from the settings tier, then the file, then the built-in", () => {
    expect(
      resolveProjectFileBackedSetting("worktreeSubmodules", "none", {
        worktreeSubmodules: "top-level",
      }),
    ).toEqual({ value: "none", source: "environment" });
    expect(
      resolveProjectFileBackedSetting("worktreeSubmodules", null, {
        worktreeSubmodules: "top-level",
      }),
    ).toEqual({ value: "top-level", source: "specweave-studio.json" });
    expect(resolveProjectFileBackedSetting("worktreeSubmodules", null, null)).toEqual({
      value: "recursive",
      source: "environment",
    });
  });

  it("ignores the environment workspace value without a project override", () => {
    const settings = { ...DEFAULT_SERVER_SETTINGS, defaultThreadEnvMode: "worktree" as const };
    // No file tier consulted: the environment value resolves as unset.
    expect(resolveProjectSettings(settings, projectId).settings.defaultThreadEnvMode).toBeNull();
    // With the file tier consulted and no file, the built-in current
    // checkout applies, never the environment's worktree choice.
    const builtIn = resolveProjectSettings(settings, projectId, null, null);
    expect(builtIn.settings.defaultThreadEnvMode).toBe("local");
    expect(builtIn.sources.defaultThreadEnvMode).toBe("environment");
    // A project override still decides on its own.
    const overridden = resolveProjectSettings(
      {
        ...settings,
        projectSettingsOverrides: { [projectId]: { defaultThreadEnvMode: "worktree" } },
      },
      projectId,
      null,
      null,
    );
    expect(overridden.settings.defaultThreadEnvMode).toBe("worktree");
    expect(overridden.sources.defaultThreadEnvMode).toBe("project");
  });

  it("leaves settings untouched when no file is passed", () => {
    expect(resolveProjectSettings(DEFAULT_SERVER_SETTINGS, projectId).settings).toBe(
      DEFAULT_SERVER_SETTINGS,
    );
  });
});

describe("projectSettingsOverrides patches", () => {
  it("replaces a project's entry, removes it with null, and drops empty entries", () => {
    const first = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
      projectSettingsOverrides: {
        [projectId]: { defaultAutoPull: true, enableAgentBrowserAccess: false },
        [otherProjectId]: { defaultAutoPull: false },
      },
    });
    expect(hasProjectSettingsOverrides(first)).toBe(true);
    const replaced = applyServerSettingsPatch(first, {
      projectSettingsOverrides: { [projectId]: { enableAgentBrowserAccess: false } },
    });
    expect(replaced.projectSettingsOverrides[projectId]).toEqual({
      enableAgentBrowserAccess: false,
    });
    expect(replaced.projectSettingsOverrides[otherProjectId]).toEqual({ defaultAutoPull: false });
    const emptied = applyServerSettingsPatch(replaced, {
      projectSettingsOverrides: { [projectId]: {} },
    });
    expect(emptied.projectSettingsOverrides[projectId]).toBeUndefined();
    const removed = applyServerSettingsPatch(replaced, {
      projectSettingsOverrides: { [projectId]: null },
    });
    expect(removed.projectSettingsOverrides).toEqual({
      [otherProjectId]: { defaultAutoPull: false },
    });
    expect(hasProjectSettingsOverrides(DEFAULT_SERVER_SETTINGS)).toBe(false);
  });

  it("derives the legacy per-key maps from the generic record", () => {
    const settings = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
      projectSettingsOverrides: {
        [projectId]: { defaultAutoPull: true, enableAgentBrowserAccess: false },
        [otherProjectId]: { defaultProjectScripts: [] },
      },
    });
    expect(settings.projectAutoPullOverrides).toEqual({ [projectId]: true });
    expect(settings.projectAgentBrowserAccessOverrides).toEqual({ [projectId]: false });
    expect(settings.projectScriptOverrides).toEqual({ [otherProjectId]: [] });
  });

  it("translates legacy per-key patches into the generic record", () => {
    const written = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
      projectAutoPullOverrides: { [projectId]: true },
      projectAgentBrowserAccessOverrides: { [projectId]: false, [otherProjectId]: true },
    });
    expect(written.projectSettingsOverrides).toEqual({
      [projectId]: { defaultAutoPull: true, enableAgentBrowserAccess: false },
      [otherProjectId]: { enableAgentBrowserAccess: true },
    });
    const cleared = applyServerSettingsPatch(written, {
      projectAgentBrowserAccessOverrides: { [projectId]: null, [otherProjectId]: null },
    });
    expect(cleared.projectSettingsOverrides).toEqual({ [projectId]: { defaultAutoPull: true } });
  });

  it("lets a canonical entry win over a legacy map for the same project", () => {
    const current = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
      projectSettingsOverrides: { [projectId]: { defaultAutoPull: true } },
    });
    // The canonical entry omits defaultAutoPull to clear it; the stale legacy
    // map in the same patch must not put it back.
    const next = applyServerSettingsPatch(current, {
      projectSettingsOverrides: { [projectId]: { defaultThreadEnvMode: "local" } },
      projectAutoPullOverrides: { [projectId]: true, [otherProjectId]: false },
    });
    expect(next.projectSettingsOverrides).toEqual({
      [projectId]: { defaultThreadEnvMode: "local" },
      [otherProjectId]: { defaultAutoPull: false },
    });
  });

  it("builds replacement entries and clears individual keys", () => {
    const settings = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
      projectSettingsOverrides: {
        [projectId]: { defaultAutoPull: true, enableAgentBrowserAccess: false },
      },
    });
    const entry = settings.projectSettingsOverrides[projectId];
    expect(applyProjectSettingsOverrideChange(entry, { clear: ["defaultAutoPull"] })).toEqual({
      enableAgentBrowserAccess: false,
    });
    expect(
      applyProjectSettingsOverrideChange(entry, {
        clear: ["defaultAutoPull", "enableAgentBrowserAccess"],
      }),
    ).toBeNull();
    expect(
      applyProjectSettingsOverrideChange(settings.projectSettingsOverrides[otherProjectId], {
        clear: ["defaultAutoPull"],
      }),
    ).toBeNull();
    expect(withProjectSettingsOverrides(settings, projectId, null)).toEqual({});
    expect(
      withProjectSettingsOverrides(settings, otherProjectId, { defaultThreadEnvMode: "worktree" }),
    ).toEqual({
      ...settings.projectSettingsOverrides,
      [otherProjectId]: { defaultThreadEnvMode: "worktree" },
    });
  });
});

describe("resolveWorktreeCleanup", () => {
  it("inherits machine rules, disables one project and keeps custom rules isolated", () => {
    const machine = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
      storageCleanup: { worktreeAfterDays: 8, worktreeOnDelete: true, logsAfterDays: 3 },
    });
    const inherited = resolveWorktreeCleanup(machine, projectId);
    const off = applyServerSettingsPatch(machine, {
      projectSettingsOverrides: {
        [projectId]: { worktreeCleanup: { mode: "off" } },
      },
    });
    expect(resolveWorktreeCleanup(off, projectId)).toEqual({
      worktreeAfterDays: null,
      worktreeOnDelete: false,
      worktreeOnMerge: false,
      worktreeUnchanged: false,
    });
    expect(resolveWorktreeCleanup(off, otherProjectId)).toEqual(inherited);
    const custom = applyServerSettingsPatch(off, {
      projectSettingsOverrides: {
        [projectId]: {
          worktreeCleanup: { mode: "custom", rules: { ...inherited, worktreeAfterDays: 15 } },
        },
      },
    });
    expect(resolveWorktreeCleanup(custom, projectId).worktreeAfterDays).toBe(15);
    expect(custom.storageCleanup.logsAfterDays).toBe(3);
    const reset = applyServerSettingsPatch(custom, {
      projectSettingsOverrideChanges: { [projectId]: { clear: ["worktreeCleanup"] } },
    });
    expect(resolveWorktreeCleanup(reset, projectId)).toEqual(inherited);
  });
  it("completes partial machine custom rules and preserves them across edits", () => {
    const initial = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
      storageCleanup: { worktreeAfterDays: 8, worktreeOnDelete: true },
    });
    const custom = applyServerSettingsPatch(initial, {
      worktreeCleanup: {
        mode: "custom",
        rules: { worktreeOnMerge: false, worktreeUnchanged: true },
      },
    });
    const edited = applyServerSettingsPatch(custom, {
      worktreeCleanup: { mode: "custom", rules: { worktreeAfterDays: 15 } },
    });
    // Values that differ from the defaults, so keeping them is visible.
    expect(resolveWorktreeCleanup(edited, null)).toEqual({
      worktreeAfterDays: 15,
      worktreeOnDelete: true,
      worktreeOnMerge: false,
      worktreeUnchanged: true,
    });
    expect(
      resolveWorktreeCleanup(applyServerSettingsPatch(edited, { worktreeCleanup: null }), null)
        .worktreeAfterDays,
    ).toBe(8);
  });
});

it("inherits branch naming defaults and applies project overrides independently", () => {
  const settings = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
    branchNamingMode: "static",
    branchNamePrefix: "team/",
    branchNameInstructions: "Use issue IDs.",
    projectSettingsOverrides: { [projectId]: { branchNamingMode: "custom" } },
  });
  expect(resolveProjectSettings(settings, projectId).settings).toMatchObject({
    branchNamingMode: "custom",
    branchNamePrefix: "team/",
    branchNameInstructions: "Use issue IDs.",
  });
  expect(resolveProjectSettings(settings, otherProjectId).settings).toMatchObject({
    branchNamingMode: "static",
    branchNamePrefix: "team/",
  });
  const cleared = applyServerSettingsPatch(settings, {
    projectSettingsOverrideChanges: { [projectId]: { clear: ["branchNamingMode"] } },
  });
  expect(resolveProjectSettings(cleared, projectId).settings.branchNamingMode).toBe("static");
});

describe("projectThreadModel", () => {
  const saved = createModelSelection(ProviderInstanceId.make("codex"), "gpt-5.5");
  const enabled = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
    providers: { codex: { enabled: true } },
  });

  it("keeps the project's saved model after the install folded its fields", () => {
    // Regression: the project dialog showed "Choose model" for every project with a
    // saved thread model, because the folded resolver no longer reads that field.
    const folded = { ...enabled, projectSettingsFolded: true, threadModelMode: "model" as const };
    expect(
      resolveProjectSettings(folded, projectId, { defaultModelSelection: saved }).settings
        .defaultModelSelection,
    ).toBeNull();
    expect(projectThreadModel(folded, projectId, { defaultModelSelection: saved })).toEqual(saved);
  });

  it("prefers a Project settings override over the saved field", () => {
    const override = createModelSelection(ProviderInstanceId.make("codex"), "gpt-5.4");
    const settings = {
      ...enabled,
      projectSettingsFolded: true,
      threadModelMode: "model" as const,
      projectSettingsOverrides: { [projectId]: { defaultModelSelection: override } },
    };
    expect(projectThreadModel(settings, projectId, { defaultModelSelection: saved })).toEqual(
      override,
    );
  });

  it("names no single model for a project on Tracks", () => {
    const onTracks = {
      ...enabled,
      projectSettingsOverrides: { [projectId]: { threadModelMode: "tracks" as const } },
    };
    expect(projectThreadModel(onTracks, projectId, { defaultModelSelection: saved })).toBeNull();
  });

  it("is null when only the machine default applies or the provider is off", () => {
    const machine = { ...enabled, defaultModelSelection: saved, projectSettingsFolded: true };
    expect(projectThreadModel(machine, projectId, { defaultModelSelection: null })).toBeNull();
    const off = applyServerSettingsPatch(
      { ...DEFAULT_SERVER_SETTINGS, projectSettingsFolded: true },
      { providers: { codex: { enabled: false } } },
    );
    expect(projectThreadModel(off, projectId, { defaultModelSelection: saved })).toBeNull();
  });
});
