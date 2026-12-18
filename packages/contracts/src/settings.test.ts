import { describe, expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";

import { ProviderDriverKind, ProviderInstanceId } from "./providerInstance.ts";
import {
  DEFAULT_CLAUDE_AUTO_COMPACT_WINDOW,
  resolveClaudeAutoCompactWindow,
  ClientSettingsSchema,
  ClientSettingsPatch,
  ClaudeSettings,
  DEFAULT_SERVER_SETTINGS,
  resolveProviderInstanceEnabled,
  ServerSettings,
  resolveWorktreeLocationMode,
  ServerSettingsPatch,
} from "./settings.ts";

const decodeClientSettings = Schema.decodeUnknownSync(ClientSettingsSchema);
const decodeClientSettingsPatch = Schema.decodeUnknownSync(ClientSettingsPatch);
const encodeClientSettings = Schema.encodeSync(ClientSettingsSchema);
const decodeServerSettings = Schema.decodeUnknownSync(ServerSettings);
const decodeServerSettingsPatch = Schema.decodeUnknownSync(ServerSettingsPatch);
const encodeServerSettings = Schema.encodeSync(ServerSettings);
const decodeClaudeSettings = Schema.decodeUnknownSync(ClaudeSettings);

describe("ServerSettings response streaming", () => {
  it.each(["turn", "paragraph"])(
    "round-trips %s as an environment setting and project override",
    (responseStreamingMode) => {
      const input = {
        responseStreamingMode,
        projectSettingsOverrides: { project: { responseStreamingMode } },
      };
      expect(encodeServerSettings(decodeServerSettings(input))).toMatchObject(input);
      expect(decodeServerSettingsPatch(input)).toEqual(input);
    },
  );

  it.each(["token", "unsupported"])("rejects %s in settings snapshots and writes", (mode) => {
    for (const input of [
      { responseStreamingMode: mode },
      { projectSettingsOverrides: { project: { responseStreamingMode: mode } } },
    ]) {
      expect(() => decodeServerSettings(input)).toThrow();
      expect(() => decodeServerSettingsPatch(input)).toThrow();
    }
  });
});

describe("ServerSettings excluded fallback models", () => {
  it("defaults to none and round-trips globally and per project", () => {
    expect(decodeServerSettings({}).providerLimitExcludedModels).toEqual([]);
    const providerLimitExcludedModels = [
      { model: "grok-4.7" },
      { model: "claude-opus-5.5", instanceId: "copilot" },
    ];
    const input = {
      providerLimitExcludedModels,
      projectSettingsOverrides: { project: { providerLimitExcludedModels } },
    };
    expect(encodeServerSettings(decodeServerSettings(input))).toMatchObject(input);
    expect(decodeServerSettingsPatch(input)).toEqual(input);
  });

  it("rejects an empty model and more than 64 entries", () => {
    expect(() => decodeServerSettings({ providerLimitExcludedModels: [{ model: "" }] })).toThrow();
    const many = Array.from({ length: 65 }, (_, index) => ({ model: `model-${index}` }));
    expect(() => decodeServerSettingsPatch({ providerLimitExcludedModels: many })).toThrow();
  });
});

describe("storage cleanup settings", () => {
  it("removes only merged worktrees and rotated logs unless the user opts in", () => {
    expect(decodeServerSettings({}).worktreeCleanup).toBeNull();
    expect(decodeServerSettings({}).storageCleanup).toEqual({
      worktreeAfterDays: null,
      worktreeOnMerge: true,
      worktreeOnDelete: false,
      worktreeUnchanged: false,
      browserArtifactsAfterDays: null,
      logsAfterDays: 14,
      scratchAfterDays: 14,
      removeMergedClones: true,
      removeResolvedWorktrees: true,
      homeSizeWarningGb: 50,
      deletedThreadHistoryAfterDays: 7,
      archivedThreadHistoryAfterDays: 2,
      threadHistoryDays: 7,
    });
  });

  it("keeps scratch folders at least a week and accepts turning the size warning off", () => {
    expect(() => decodeServerSettings({ storageCleanup: { scratchAfterDays: 3 } })).toThrow();
    const decoded = decodeServerSettings({
      storageCleanup: { scratchAfterDays: null, homeSizeWarningGb: null },
    }).storageCleanup;
    expect(decoded.scratchAfterDays).toBeNull();
    expect(decoded.homeSizeWarningGb).toBeNull();
  });

  it("sweeps rotated logs after two weeks unless the user turned it off", () => {
    expect(decodeServerSettings({ storageCleanup: {} }).storageCleanup.logsAfterDays).toBe(14);
    expect(
      decodeServerSettings({ storageCleanup: { logsAfterDays: null } }).storageCleanup
        .logsAfterDays,
    ).toBeNull();
    expect(
      decodeServerSettings({ storageCleanup: { logsAfterDays: 3 } }).storageCleanup.logsAfterDays,
    ).toBe(3);
  });

  it("accepts eight-day retention and disabling one rule without resetting others", () => {
    expect(decodeServerSettingsPatch({ storageCleanup: { worktreeAfterDays: 8 } })).toEqual({
      storageCleanup: { worktreeAfterDays: 8 },
    });
    expect(decodeServerSettingsPatch({ storageCleanup: { worktreeAfterDays: null } })).toEqual({
      storageCleanup: { worktreeAfterDays: null },
    });
  });

  it("accepts partial custom patches but requires complete stored project rules", () => {
    expect(
      decodeServerSettingsPatch({
        worktreeCleanup: { mode: "custom", rules: { worktreeAfterDays: 8 } },
      }),
    ).toEqual({ worktreeCleanup: { mode: "custom", rules: { worktreeAfterDays: 8 } } });
    expect(() =>
      decodeServerSettings({
        projectSettingsOverrides: {
          project: { worktreeCleanup: { mode: "custom", rules: { worktreeAfterDays: 8 } } },
        },
      }),
    ).toThrow();
  });

  it.each([0, -1, 1.5, 3651])("rejects invalid retention %s", (days) => {
    expect(() =>
      decodeServerSettingsPatch({ storageCleanup: { browserArtifactsAfterDays: days } }),
    ).toThrow();
  });
});

describe("ClientSettings rich text composer", () => {
  it("preserves an explicit opt-out through patches and persistence", () => {
    const preference = { composerRichTextEnabled: false };
    expect(decodeClientSettingsPatch(preference)).toEqual(preference);
    expect(encodeClientSettings(decodeClientSettings(preference))).toMatchObject(preference);
  });
});

describe("ServerSettings idle agent processes", () => {
  it("closes idle agent processes after 15 minutes unless the machine says otherwise", () => {
    expect(DEFAULT_SERVER_SETTINGS.providerSessionIdleMinutes).toBe(15);
    expect(decodeServerSettings({}).providerSessionIdleMinutes).toBe(15);
    for (const minutes of [0, 45]) {
      const choice = { providerSessionIdleMinutes: minutes };
      expect(encodeServerSettings(decodeServerSettings(choice))).toMatchObject(choice);
      expect(decodeServerSettingsPatch(choice)).toEqual(choice);
    }
    expect(() => decodeServerSettingsPatch({ providerSessionIdleMinutes: -1 })).toThrow();
    expect(() => decodeServerSettingsPatch({ providerSessionIdleMinutes: 1.5 })).toThrow();
  });
});

describe("ServerSettings default permissions", () => {
  it("requires approval when a runtime default was not configured", () => {
    expect(decodeServerSettings({}).defaultRuntimeMode).toBe("approval-required");
    expect(DEFAULT_SERVER_SETTINGS.defaultRuntimeMode).toBe("approval-required");
  });

  it.each(["approval-required", "auto-accept-edits", "auto", "full-access"])(
    "round-trips %s as an environment default and project override",
    (defaultRuntimeMode) => {
      const input = {
        defaultRuntimeMode,
        projectSettingsOverrides: { project: { defaultRuntimeMode } },
      };
      expect(encodeServerSettings(decodeServerSettings(input))).toMatchObject(input);
      expect(decodeServerSettingsPatch(input)).toEqual(input);
    },
  );

  it("rejects unsupported permission defaults", () => {
    expect(() => decodeServerSettings({ defaultRuntimeMode: "unsupported" })).toThrow();
    expect(() => decodeServerSettingsPatch({ defaultRuntimeMode: "unsupported" })).toThrow();
    expect(() =>
      decodeServerSettingsPatch({
        projectSettingsOverrides: { project: { defaultRuntimeMode: "unsupported" } },
      }),
    ).toThrow();
  });
});

describe("ServerSettings usage price overrides", () => {
  const prices = { inputCostPerMillionTokens: 2, outputCostPerMillionTokens: 8 };

  it("defaults to automatic pricing and round-trips arbitrary model IDs", () => {
    expect(decodeServerSettings({}).usagePriceOverrides).toEqual({});
    const settings = decodeServerSettings({
      usagePriceOverrides: { "  vendor/example-model  ": prices },
    });
    expect(encodeServerSettings(settings).usagePriceOverrides).toEqual({
      "vendor/example-model": prices,
    });
  });

  it("accepts zero rates, optional cache rates, and per-model deletion", () => {
    const overrides = {
      "example-model": {
        inputCostPerMillionTokens: 0,
        outputCostPerMillionTokens: 0,
        cacheReadCostPerMillionTokens: 0.5,
        cacheWriteCostPerMillionTokens: 3,
      },
      "removed-model": null,
    };
    expect(
      decodeServerSettingsPatch({ usagePriceOverrides: overrides }).usagePriceOverrides,
    ).toEqual(overrides);
  });

  it.each([
    "inputCostPerMillionTokens",
    "outputCostPerMillionTokens",
    "cacheReadCostPerMillionTokens",
    "cacheWriteCostPerMillionTokens",
  ])("rejects invalid %s rates at the settings boundary", (field) => {
    for (const value of [-1, Number.NaN, Number.POSITIVE_INFINITY, "2"]) {
      const usagePriceOverrides = { "example-model": { ...prices, [field]: value } };
      expect(() => decodeServerSettings({ usagePriceOverrides })).toThrow();
      expect(() => decodeServerSettingsPatch({ usagePriceOverrides })).toThrow();
    }
  });

  it("rejects empty model IDs and incomplete input/output pricing", () => {
    for (const usagePriceOverrides of [
      { " ": prices },
      { "example-model": { inputCostPerMillionTokens: 2 } },
      { "example-model": { outputCostPerMillionTokens: 8 } },
    ]) {
      expect(() => decodeServerSettingsPatch({ usagePriceOverrides })).toThrow();
    }
  });
});

describe("custom model settings", () => {
  const capabilities = {
    optionDescriptors: [
      {
        id: "effort",
        label: "Reasoning",
        type: "select",
        options: [{ id: "high", label: "High", isDefault: true }],
      },
    ],
  };

  it("accepts legacy bare slugs alongside full entries", () => {
    const decoded = decodeClaudeSettings({
      customModels: ["bare-slug", { slug: "named", name: "Named", capabilities }],
    });
    expect(decoded.customModels).toEqual([
      "bare-slug",
      { slug: "named", name: "Named", capabilities },
    ]);
  });

  it("accepts entries at the settings patch boundary", () => {
    expect(
      decodeServerSettingsPatch({
        providers: { codex: { customModels: [{ slug: "x", capabilities }] } },
      }).providers?.codex?.customModels,
    ).toEqual([{ slug: "x", capabilities }]);
    expect(() =>
      decodeServerSettingsPatch({ providers: { codex: { customModels: [{ name: "no slug" }] } } }),
    ).toThrow();
  });
});

describe("ClaudeSettings auto-compaction", () => {
  it("leaves the stored value empty so Studio's 400k default applies", () => {
    expect(decodeClaudeSettings({}).autoCompactWindow).toBe("");
    expect(resolveClaudeAutoCompactWindow("")).toBe(DEFAULT_CLAUDE_AUTO_COMPACT_WINDOW);
    expect(DEFAULT_CLAUDE_AUTO_COMPACT_WINDOW).toBe(400_000);
  });

  it("hands the window back to Claude Code for auto", () => {
    expect(decodeClaudeSettings({ autoCompactWindow: "auto" }).autoCompactWindow).toBe("auto");
    expect(resolveClaudeAutoCompactWindow("auto")).toBeUndefined();
    expect(resolveClaudeAutoCompactWindow("300000")).toBe(300_000);
  });

  it.each(["100000", "300000", "1000000"])(
    "accepts a supported auto-compaction threshold: %s",
    (value) => {
      expect(decodeClaudeSettings({ autoCompactWindow: value }).autoCompactWindow).toBe(value);
    },
  );

  it.each(["99999", "1000001", "300k", "invalid"])(
    "rejects an unsupported auto-compaction threshold: %s",
    (value) => {
      expect(() => decodeClaudeSettings({ autoCompactWindow: value })).toThrow();
    },
  );

  it("rejects an unsupported threshold at the settings patch boundary", () => {
    expect(() =>
      decodeServerSettingsPatch({ providers: { claudeAgent: { autoCompactWindow: "300k" } } }),
    ).toThrow();
    expect(
      decodeServerSettingsPatch({ providers: { claudeAgent: { autoCompactWindow: "300000" } } }),
    ).toBeDefined();
  });
});

describe("ClientSettings notifications", () => {
  it("requires opt-in when existing settings omit notification preferences", () => {
    expect(decodeClientSettings({}).notificationMode).toBe("off");
    expect(decodeClientSettings({}).inAppNotificationsEnabled).toBe(false);
    expect(decodeClientSettingsPatch({})).not.toHaveProperty("inAppNotificationsEnabled");
    expect(decodeClientSettingsPatch({})).not.toHaveProperty("notificationMode");
  });

  it("alerts for threads that need input unless turned off", () => {
    expect(decodeClientSettings({}).inputNeededAlertsEnabled).toBe(true);
    expect(decodeClientSettings({ notificationMode: "off" }).inputNeededAlertsEnabled).toBe(true);
    expect(decodeClientSettings({ inputNeededAlertsEnabled: false }).inputNeededAlertsEnabled).toBe(
      false,
    );
    expect(decodeClientSettingsPatch({})).not.toHaveProperty("inputNeededAlertsEnabled");
    expect(
      decodeClientSettingsPatch({ inputNeededAlertsEnabled: false }).inputNeededAlertsEnabled,
    ).toBe(false);
    expect(() => decodeClientSettings({ inputNeededAlertsEnabled: "yes" })).toThrow();
  });
});

describe("ClientSettings timeline detail", () => {
  it("rejects unsupported levels", () => {
    expect(() => decodeClientSettings({ timelineDetail: "huge" })).toThrow();
    expect(decodeClientSettings({}).threadTimelineDetail).toEqual({});
    expect(
      decodeClientSettingsPatch({ threadTimelineDetail: { "env:t": "verbose" } })
        .threadTimelineDetail,
    ).toEqual({ "env:t": "verbose" });
    expect(() => decodeClientSettings({ threadTimelineDetail: { "env:t": "huge" } })).toThrow();
    expect(() => decodeClientSettingsPatch({ timelineDetail: "huge" })).toThrow();
  });
});

describe("ClientSettings load balancing", () => {
  it("requires opt-in when settings are new or omit load balancing", () => {
    expect(decodeClientSettings({}).loadBalancingEnabled).toBe(false);
    expect(decodeClientSettings({ loadBalancingWeights: {} }).loadBalancingEnabled).toBe(false);
  });
});

describe("ClientSettings word wrap", () => {
  it("ignores obsolete wrapping preferences", () => {
    const decoded = decodeClientSettings({
      chatWordWrap: false,
      diffWordWrap: false,
    });

    expect(decoded.wordWrap).toBe(true);
    expect(decoded).not.toHaveProperty("chatWordWrap");
    expect(decoded).not.toHaveProperty("diffWordWrap");
  });
});

describe("ClientSettings window capture", () => {
  it("accepts modifier pair shortcuts", () => {
    expect(
      decodeClientSettingsPatch({
        snapShotShortcut: { kind: "modifier-pair", modifier: "meta" },
      }),
    ).toEqual({
      snapShotShortcut: { kind: "modifier-pair", modifier: "meta" },
    });
    expect(() =>
      decodeClientSettingsPatch({
        snapShotShortcut: { kind: "modifier-pair", modifier: "hyper" },
      }),
    ).toThrow();
  });

  it("rejects a capture shortcut with no modifier", () => {
    expect(() =>
      decodeClientSettingsPatch({
        snapShotShortcut: {
          key: "w",
          metaKey: false,
          ctrlKey: false,
          shiftKey: false,
          altKey: false,
          modKey: false,
        },
      }),
    ).toThrow();
  });
});

describe("ClientSettings quit confirmation", () => {
  it.each([
    [true, "hold"],
    [false, "direct"],
  ] as const)("migrates the legacy %s value to %s", (legacyValue, mode) => {
    const settings = decodeClientSettings({ confirmQuit: legacyValue });

    expect(settings.confirmQuit).toBe(mode);
    expect(encodeClientSettings(settings).confirmQuit).toBe(mode);
  });

  it("rejects legacy booleans at the patch boundary", () => {
    expect(() => decodeClientSettingsPatch({ confirmQuit: true })).toThrow();
  });
});

describe("ClientSettings browser recording frame rate", () => {
  it.each([24, 59, 120])("rejects an unsupported frame rate: %s", (frameRate) => {
    expect(() => decodeClientSettings({ browserRecordingFrameRate: frameRate })).toThrow();
    expect(() => decodeClientSettingsPatch({ browserRecordingFrameRate: frameRate })).toThrow();
  });
});

describe("ClientSettings ambient glow", () => {
  it("defaults to subtle and validates each preference", () => {
    expect(decodeClientSettings({}).ambientGlow).toBe("subtle");
    for (const ambientGlow of ["off", "subtle", "rich"]) {
      expect(decodeClientSettings({ ambientGlow }).ambientGlow).toBe(ambientGlow);
      expect(decodeClientSettingsPatch({ ambientGlow }).ambientGlow).toBe(ambientGlow);
    }
    expect(() => decodeClientSettingsPatch({ ambientGlow: "invalid" })).toThrow();
  });
});

describe("ClientSettings glass opacity", () => {
  it.each([39, 101, 72.5])("rejects an invalid glass opacity: %s", (value) => {
    expect(() => decodeClientSettings({ glassOpacity: value })).toThrow();
    expect(() => decodeClientSettingsPatch({ glassOpacity: value })).toThrow();
  });
});

describe("ClientSettings appearance contrast", () => {
  it.each([49, 201, 92.5])("rejects an invalid appearance contrast: %s", (value) => {
    expect(() => decodeClientSettings({ appearanceContrast: value })).toThrow();
    expect(() => decodeClientSettingsPatch({ appearanceContrast: value })).toThrow();
  });
});

describe("ClientSettings panel animations", () => {
  it.each([-1, 401, 150.5])("rejects an invalid panel animation duration: %s", (value) => {
    expect(() => decodeClientSettingsPatch({ panelAnimationDurationMs: value })).toThrow();
  });
});

describe("ClientSettings sidebar", () => {
  it("drops the retired sidebar v2 beta keys, resetting everyone to the default", () => {
    const decoded = decodeClientSettings({
      sidebarV2Enabled: false,
      sidebarV2ConfiguredByUser: true,
    });
    expect(decoded.legacySidebarEnabled).toBe(false);
    expect(decoded).not.toHaveProperty("sidebarV2Enabled");
    expect(decoded).not.toHaveProperty("sidebarV2ConfiguredByUser");
  });

  it("drops the retired compact sidebar keys for users who opted in", () => {
    const stored = { compactSidebarEnabled: true, sidebarCompactThreadRows: true };
    const decoded = decodeClientSettings(stored);
    expect(decoded).not.toHaveProperty("compactSidebarEnabled");
    expect(decoded).not.toHaveProperty("sidebarCompactThreadRows");
    expect(decodeClientSettingsPatch(stored)).toEqual({});
  });
});

describe("ServerSettings thread settlement", () => {
  it("defaults merge settlement on and inactivity settlement to three days", () => {
    const settings = decodeServerSettings({});
    expect(settings.sidebarAutoSettleAfterDays).toBe(3);
    expect(settings.sidebarAutoSettleOnMerge).toBe(true);
  });

  it.each([-1, 0, 91])("rejects an auto-settle threshold outside 1..90: %s", (value) => {
    expect(() => decodeServerSettings({ sidebarAutoSettleAfterDays: value })).toThrow();
    expect(() => decodeServerSettingsPatch({ sidebarAutoSettleAfterDays: value })).toThrow();
  });
});

describe("ClientSettings pull request merge methods", () => {
  it("rejects unsupported project merge methods", () => {
    expect(() =>
      decodeClientSettingsPatch({
        pullRequestMergeMethodOverrides: { project: "fast-forward" },
      }),
    ).toThrow();
  });
});

describe("ServerSettings.providerInstances (slice-2 invariant)", () => {
  it("decodes a fully empty config (legacy on-disk shape) without complaint", () => {
    const decoded = decodeServerSettings({});
    expect(decoded.providerInstances).toEqual({});
    // Legacy `providers` struct is still hydrated with its per-driver defaults
    // so existing call sites keep working through the migration.
    expect(decoded.providers.codex.enabled).toBe(true);
  });
});

describe("provider enabled defaults", () => {
  it("enables only the stable bindings by default", () => {
    const decoded = decodeServerSettings({});
    expect(decoded.providers.codex.enabled).toBe(true);
    expect(decoded.providers.claudeAgent.enabled).toBe(true);
    expect(decoded.providers.cursor.enabled).toBe(false);
    expect(decoded.providers.grok.enabled).toBe(false);
    expect(decoded.providers.opencode.enabled).toBe(false);
  });

  it("keeps Cursor enabled when an existing user explicitly opted in", () => {
    const cursor = ProviderDriverKind.make("cursor");
    const cursorId = ProviderInstanceId.make("cursor");
    const decoded = decodeServerSettings({
      providers: { cursor: { enabled: true } },
      providerInstances: {
        [cursorId]: { driver: cursor, enabled: true, config: {} },
      },
    });

    expect(decoded.providers.cursor.enabled).toBe(true);
    expect(resolveProviderInstanceEnabled(decoded.providerInstances[cursorId]!)).toBe(true);
  });

  it("resolves instance enabled state with explicit false winning", () => {
    const grok = ProviderDriverKind.make("grok");
    const codex = ProviderDriverKind.make("codex");
    // No flags anywhere: driver default applies.
    expect(resolveProviderInstanceEnabled({ driver: grok, config: {} })).toBe(false);
    expect(resolveProviderInstanceEnabled({ driver: codex, config: {} })).toBe(true);
    // Unknown fork drivers stay enabled.
    expect(
      resolveProviderInstanceEnabled({ driver: ProviderDriverKind.make("ollama"), config: {} }),
    ).toBe(true);
    // Envelope flag wins over the driver default.
    expect(resolveProviderInstanceEnabled({ driver: grok, enabled: true, config: {} })).toBe(true);
    expect(resolveProviderInstanceEnabled({ driver: codex, enabled: false, config: {} })).toBe(
      false,
    );
    // Legacy in-config flag fills in when the envelope is silent.
    expect(resolveProviderInstanceEnabled({ driver: grok, config: { enabled: true } })).toBe(true);
    // Conflicting flags: the explicit false wins, whichever side it is on.
    expect(
      resolveProviderInstanceEnabled({ driver: grok, enabled: true, config: { enabled: false } }),
    ).toBe(false);
    expect(
      resolveProviderInstanceEnabled({ driver: codex, enabled: false, config: { enabled: true } }),
    ).toBe(false);
  });
});

describe("ServerSettings worktree defaults", () => {
  it("defaults the thread env mode to inherit and keeps stored values", () => {
    expect(decodeServerSettings({}).defaultThreadEnvMode).toBeNull();
    expect(decodeServerSettings({ defaultThreadEnvMode: "worktree" }).defaultThreadEnvMode).toBe(
      "worktree",
    );
    expect(
      decodeServerSettings({ defaultThreadEnvMode: "remote" }).defaultThreadEnvMode,
    ).toBeNull();
    expect(
      decodeServerSettingsPatch({ defaultThreadEnvMode: null }).defaultThreadEnvMode,
    ).toBeNull();
  });

  it("keeps an inherited thread env mode off the wire for older clients", () => {
    const encode = Schema.encodeSync(ServerSettings);
    expect("defaultThreadEnvMode" in encode(decodeServerSettings({}))).toBe(false);
    expect(
      encode(decodeServerSettings({ defaultThreadEnvMode: "worktree" })).defaultThreadEnvMode,
    ).toBe("worktree");
  });

  it("defaults start-from-origin on for legacy configs", () => {
    expect(decodeServerSettings({}).newWorktreesStartFromOrigin).toBe(true);
  });

  it("defaults worktree submodules to inherit and tolerates unknown modes", () => {
    expect(decodeServerSettings({}).worktreeSubmodules).toBeNull();
    expect(decodeServerSettings({ worktreeSubmodules: "top-level" }).worktreeSubmodules).toBe(
      "top-level",
    );
    expect(decodeServerSettings({ worktreeSubmodules: "shallow" }).worktreeSubmodules).toBeNull();
    expect(decodeServerSettingsPatch({ worktreeSubmodules: null }).worktreeSubmodules).toBeNull();
  });
});

describe("ServerSettings Cursor legacy settings", () => {
  it("preserves V1 Cursor CLI settings when reading and writing shared settings", () => {
    const decoded = decodeServerSettings({
      providers: {
        cursor: {
          enabled: true,
          binaryPath: "cursor-agent",
          apiEndpoint: "http://127.0.0.1:3774",
        },
      },
    });

    expect(decoded.providers.cursor.enabled).toBe(true);
    expect(encodeServerSettings(decoded).providers?.cursor).toMatchObject({
      binaryPath: "cursor-agent",
      apiEndpoint: "http://127.0.0.1:3774",
    });
  });

  it("ignores obsolete Cursor CLI settings in patches", () => {
    const patch = decodeServerSettingsPatch({
      providers: {
        cursor: {
          enabled: true,
          binaryPath: "cursor-agent",
          apiEndpoint: "http://127.0.0.1:3774",
        },
      },
    });

    expect(patch.providers?.cursor?.enabled).toBe(true);
    expect(patch.providers?.cursor).not.toHaveProperty("binaryPath");
    expect(patch.providers?.cursor).not.toHaveProperty("apiEndpoint");
  });
});

describe("ServerSettings.sourceControlWritingStyle", () => {
  it("trims partial style updates", () => {
    const patch = decodeServerSettingsPatch({
      sourceControlWritingStyle: {
        mode: "custom",
        customInstructions: "  Prefer concise wording.  ",
      },
    });

    expect(patch.sourceControlWritingStyle).toEqual({
      mode: "custom",
      customInstructions: "Prefer concise wording.",
    });
  });
});

describe("ServerSettingsPatch.providerInstances", () => {
  it("treats providerInstances as an optional whole-map replacement", () => {
    const patch = decodeServerSettingsPatch({});
    expect(patch.providerInstances).toBeUndefined();

    const replacement = decodeServerSettingsPatch({
      providerInstances: {
        codex_personal: { driver: "codex", config: { homePath: "~/.codex" } },
      },
    });
    expect(replacement.providerInstances).toBeDefined();
    expect(replacement.providerInstances?.[ProviderInstanceId.make("codex_personal")]?.driver).toBe(
      "codex",
    );
  });
});

describe("ServerSettingsPatch string normalization", () => {
  it("lowercases GitHub hosts and defaults them to enabled", () => {
    const patch = decodeServerSettingsPatch({
      github: { hosts: { " GitHub.com ": { account: "  work  " } } },
    });
    expect(patch.github?.hosts).toEqual({ "github.com": { account: "work", enabled: true } });
  });

  it("trims string settings while decoding patches", () => {
    const patch = decodeServerSettingsPatch({
      addProjectBaseDirectory: "  ~/Development  ",
      textGenerationModelSelection: { model: "  gpt-5.4-mini  " },
      observability: {
        otlpTracesUrl: "  http://localhost:4318/v1/traces  ",
      },
      providers: {
        codex: {
          binaryPath: "  /opt/homebrew/bin/codex  ",
          homePath: "  ~/.codex  ",
          launchArgs: "  --strict-config --enable foo  ",
        },
      },
      providerInstances: {
        codex_personal: {
          driver: "  codex  ",
          displayName: "  Codex Personal  ",
          config: { homePath: "  ~/.codex-personal  " },
        },
      },
    });

    expect(patch.addProjectBaseDirectory).toBe("~/Development");
    expect(patch.textGenerationModelSelection?.model).toBe("gpt-5.4-mini");
    expect(patch.observability?.otlpTracesUrl).toBe("http://localhost:4318/v1/traces");
    expect(patch.providers?.codex?.binaryPath).toBe("/opt/homebrew/bin/codex");
    expect(patch.providers?.codex?.homePath).toBe("~/.codex");
    expect(patch.providers?.codex?.launchArgs).toBe("--strict-config --enable foo");
    expect(patch.providerInstances?.[ProviderInstanceId.make("codex_personal")]?.driver).toBe(
      "codex",
    );
    expect(patch.providerInstances?.[ProviderInstanceId.make("codex_personal")]?.displayName).toBe(
      "Codex Personal",
    );
    expect(patch.providerInstances?.[ProviderInstanceId.make("codex_personal")]?.config).toEqual({
      homePath: "  ~/.codex-personal  ",
    });
  });

  it("trims encoded server settings values before validation", () => {
    const defaultSettings = decodeServerSettings({});
    const encoded = encodeServerSettings({
      ...defaultSettings,
      addProjectBaseDirectory: "  ~/Development  ",
      providers: {
        ...defaultSettings.providers,
        codex: {
          ...defaultSettings.providers.codex,
          binaryPath: "  /opt/homebrew/bin/codex  ",
          launchArgs: "  --strict-config  ",
        },
      },
    });

    expect(encoded.addProjectBaseDirectory).toBe("~/Development");
    expect(encoded.providers?.codex?.binaryPath).toBe("/opt/homebrew/bin/codex");
    expect(encoded.providers?.codex?.launchArgs).toBe("--strict-config");
  });
});

describe("ServerSettings environment icon", () => {
  it("decodes a kind from a newer server as null instead of failing the snapshot", () => {
    expect(decodeServerSettings({ environmentIcon: "toaster" }).environmentIcon).toBeNull();
  });

  it("round-trips through encode", () => {
    const settings = decodeServerSettings({ environmentIcon: "laptop" });
    expect(encodeServerSettings(settings).environmentIcon).toBe("laptop");

    const linuxSettings = decodeServerSettings({ environmentIcon: "linux" });
    expect(encodeServerSettings(linuxSettings).environmentIcon).toBe("linux");
  });
});

const decodeDeviceHostSettings = Schema.decodeSync(ServerSettings);

it("validates remote device hosts and rejects ambiguous host ids", () => {
  const host = { id: "mini", label: "Mac mini", target: "user@mini", port: 2222 };
  expect(decodeDeviceHostSettings({ deviceHosts: [host] }).deviceHosts).toEqual([host]);
  expect(() => decodeDeviceHostSettings({ deviceHosts: [host, host] })).toThrow();
  expect(() => decodeDeviceHostSettings({ deviceHosts: [{ ...host, id: "local" }] })).toThrow();
  expect(() =>
    decodeDeviceHostSettings({ deviceHosts: [{ ...host, target: "-oProxyCommand=bad" }] }),
  ).toThrow();
  expect(() => decodeDeviceHostSettings({ deviceHosts: [{ ...host, port: 0 }] })).toThrow();
});

describe("branch naming settings", () => {
  it("defaults existing settings to the specweave-studio static prefix", () => {
    expect(decodeServerSettings({})).toMatchObject({
      branchNamingMode: "static",
      branchNamePrefix: "specweave-studio",
      branchNameInstructions: "",
    });
  });
  it.each(["static", "semantic", "custom"])(
    "round-trips %s and project overrides",
    (branchNamingMode) => {
      const naming = {
        branchNamingMode,
        branchNamePrefix: "team/",
        branchNameInstructions: "Include the issue ID.",
      };
      const input = { ...naming, projectSettingsOverrides: { project: naming } };
      expect(encodeServerSettings(decodeServerSettings(input))).toMatchObject(input);
      expect(decodeServerSettingsPatch(input)).toEqual(input);
    },
  );
});

describe("ClientSettings external browser target", () => {
  it("keeps unknown browser ids decodable for newer builds", () => {
    expect(
      decodeClientSettings({ browserExternalTarget: { browserId: "future-browser" } })
        .browserExternalTarget,
    ).toEqual({ browserId: "future-browser" });
  });

  it("accepts the target in a patch, including clearing it", () => {
    expect(decodeClientSettingsPatch({ browserExternalTarget: null })).toEqual({
      browserExternalTarget: null,
    });
    expect(() => decodeClientSettingsPatch({ browserExternalTarget: { browserId: "" } })).toThrow();
  });
});

describe("workspace lifecycle settings", () => {
  it("preserves legacy directory interpretation and defaults archiving to 30 days", () => {
    const defaults = decodeServerSettings({});
    expect(defaults.archiveInactiveThreadsAfterDays).toBe(30);
    expect(defaults.worktreeLocationMode).toBeUndefined();
    expect(resolveWorktreeLocationMode(defaults)).toBe("managed");
    const legacy = decodeServerSettings({ worktreesDirectory: "/old/worktrees" });
    expect(legacy.worktreesDirectory).toBe("/old/worktrees");
    expect(resolveWorktreeLocationMode(legacy)).toBe("custom");
  });
  it.each(["managed", "project", "custom"])(
    "round-trips %s placement and project overrides",
    (worktreeLocationMode) => {
      const input = {
        worktreeLocationMode,
        worktreesDirectory: "/custom",
        archiveInactiveThreadsAfterDays: null,
        projectSettingsOverrides: {
          project: { worktreeLocationMode, worktreesDirectory: "/project-custom" },
        },
      };
      expect(encodeServerSettings(decodeServerSettings(input))).toMatchObject(input);
      expect(decodeServerSettingsPatch(input)).toEqual(input);
    },
  );
  it.each([0, -1, 1.5, 3651, "30"])(
    "rejects invalid archive duration %s",
    (archiveInactiveThreadsAfterDays) => {
      expect(() => decodeServerSettings({ archiveInactiveThreadsAfterDays })).toThrow();
      expect(() => decodeServerSettingsPatch({ archiveInactiveThreadsAfterDays })).toThrow();
    },
  );
  it("rejects unknown placement modes", () => {
    expect(() => decodeServerSettingsPatch({ worktreeLocationMode: "sibling" })).toThrow();
  });
  it("keeps 200 active threads per project by default, with No limit and project overrides", () => {
    expect(decodeServerSettings({}).keepActiveThreadsPerProject).toBe(200);
    const input = {
      keepActiveThreadsPerProject: null,
      projectSettingsOverrides: { project: { keepActiveThreadsPerProject: 20 } },
    };
    expect(encodeServerSettings(decodeServerSettings(input))).toMatchObject(input);
    expect(decodeServerSettingsPatch({ keepActiveThreadsPerProject: 5000 })).toEqual({
      keepActiveThreadsPerProject: 5000,
    });
  });
  it.each([0, 19, 20.5, 5001, "200"])(
    "rejects invalid active thread cap %s",
    (keepActiveThreadsPerProject) => {
      expect(() => decodeServerSettings({ keepActiveThreadsPerProject })).toThrow();
      expect(() => decodeServerSettingsPatch({ keepActiveThreadsPerProject })).toThrow();
    },
  );
});

it("keeps Web links off until explicitly enabled", () => {
  expect(decodeServerSettings({}).shareWebLinks).toBe(false);
  expect(decodeServerSettingsPatch({ shareWebLinks: true })).toEqual({ shareWebLinks: true });
});
