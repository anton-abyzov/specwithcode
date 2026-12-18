import { describe, expect, it, vi } from "vite-plus/test";
import { DESIGN_FEATURES } from "~/components/design/designFeatures";
import { EnvironmentId } from "@specweave-studio/contracts";

import {
  filterAvailableSettingsSearchItems,
  getSettingsSearchTargetScope,
  getThreadAutoSettlementSearchAvailability,
  isSettingsOverviewVisible,
  isSettingsSearchScopeAvailable,
  searchSettings,
  searchSettingsBySection,
  SETTINGS_NAV_GROUPS,
  SETTINGS_OWNER_ONLY_PATHS,
  SETTINGS_SEARCH_ITEMS,
  SETTINGS_SECTION_LABELS,
  settingsSearchDestination,
  type SettingsSearchItem,
} from "./settingsSearch";

const ITEMS: ReadonlyArray<SettingsSearchItem> = [
  {
    id: "word-wrap",
    title: "Word wrap",
    to: "/settings/general",
    searchTerms: ["long lines in code previews"],
  },
  {
    id: "network-access",
    title: "Network access",
    to: "/settings/machines",
    searchTerms: ["remote pairing backend"],
  },
  {
    id: "providers",
    title: "Providers",
    to: "/settings/providers",
    searchTerms: ["claude codex agents"],
  },
  {
    id: "provider-updates",
    title: "Update checks",
    to: "/settings/general",
  },
  {
    id: "automatic-updates",
    title: "Automatic updates",
    to: "/settings/general",
  },
];

describe("searchSettings", () => {
  it("matches titles, sections, and remembered setting details", () => {
    expect(searchSettings("word", ITEMS).map((item) => item.id)).toEqual(["word-wrap"]);
    expect(searchSettings("network", ITEMS).map((item) => item.id)).toEqual(["network-access"]);
    expect(searchSettings("machines", ITEMS).map((item) => item.id)).toEqual(["network-access"]);
    expect(searchSettings("claude", ITEMS).map((item) => item.id)).toEqual(["providers"]);
    expect(searchSettings("long lines", ITEMS).map((item) => item.id)).toEqual(["word-wrap"]);
  });

  it("matches query words across fields and ranks the strongest result first", () => {
    expect(searchSettings("pairing remote", ITEMS).map((item) => item.id)).toEqual([
      "network-access",
    ]);
    expect(
      searchSettings("remote pairing")
        .slice(0, 2)
        .map((item) => item.id),
    ).toEqual(["network-access", "connections-environment"]);
  });

  it("returns no results for an empty query", () => {
    expect(searchSettings("   ", ITEMS)).toEqual([]);
  });

  it("hides desktop-only settings from browser search", () => {
    expect(SETTINGS_SEARCH_ITEMS.some((item) => item.id === "quit-confirmation")).toBe(true);
    expect(searchSettings("hold to quit")).toEqual([]);
    expect(searchSettings("wsl")).toEqual([]);
  });

  it("finds the locked-phone voice switch by lock screen words only in the desktop app", async () => {
    const ids = (found: ReadonlyArray<SettingsSearchItem>) => found.map((item) => item.id);
    expect(ids(searchSettings("lock screen"))).not.toContain("locked-phone-voice");
    vi.resetModules();
    vi.doMock("~/env", () => ({ isElectron: true }));
    try {
      const desktop = await import("./settingsSearch");
      expect(ids(desktop.searchSettings("lock screen"))).toContain("locked-phone-voice");
      expect(ids(desktop.searchSettings("locked iPhone"))).toContain("locked-phone-voice");
      expect(ids(desktop.searchSettings("Talk while your iPhone is locked"))[0]).toBe(
        "locked-phone-voice",
      );
    } finally {
      vi.doUnmock("~/env");
      vi.resetModules();
    }
  });

  it("finds the pre-release switch by its words in the desktop app", async () => {
    const ids = (found: ReadonlyArray<SettingsSearchItem>) => found.map((item) => item.id);
    vi.resetModules();
    vi.doMock("~/env", () => ({ isElectron: true }));
    try {
      const desktop = await import("./settingsSearch");
      for (const query of ["pre-release", "prerelease", "beta", "release candidate", "rc"]) {
        expect(ids(desktop.searchSettings(query)), query).toContain("include-prereleases");
      }
      expect(ids(desktop.searchSettings("Include pre-releases"))[0]).toBe("include-prereleases");
      // The anchor sits on this machine's card, under Settings > Machines > Updates.
      expect(SETTINGS_SEARCH_ITEMS.find((item) => item.id === "include-prereleases")?.to).toBe(
        "/settings/updates",
      );
    } finally {
      vi.doUnmock("~/env");
      vi.resetModules();
    }
  });

  it("hides macOS-only settings on other platforms", () => {
    vi.stubGlobal("navigator", { platform: "Win32" });
    try {
      expect(searchSettings("font smoothing")).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("hides settings whose controls are unavailable", () => {
    const available = filterAvailableSettingsSearchItems({
      hasCloudPublicConfig: false,
      hasEnvironment: false,
      hasProviderSettingsEnvironment: false,
      canManageLocalBackend: false,
      isWslSettingsRowVisible: false,
      hasThreadAutoSettlement: false,
    });

    const gatedIds = new Set<string>([
      "follow-change-request-templates",
      "git-fetch-interval",
      "network-access",
      "publish-agent-activity",
      "provider-health-check-interval",
      "cursor-keychain-usage",
      "source-control-writer-model",
      "source-control-writing-style",
      "studio-connect",
      "hold-webhooks-while-offline",
      "tailscale-https",
      "wsl-backend",
      "auto-settle-merged-threads",
    ]);
    expect(available.map((item) => item.id).filter((id) => gatedIds.has(id))).toEqual([]);
  });

  it("offers Cursor account usage on any provider environment, not only macOS", () => {
    const availability = {
      hasCloudPublicConfig: false,
      hasEnvironment: true,
      hasProviderSettingsEnvironment: true,
      canManageLocalBackend: false,
      isWslSettingsRowVisible: false,
      hasThreadAutoSettlement: false,
    };
    const itemIds = (providerAvailable: boolean) =>
      filterAvailableSettingsSearchItems({
        ...availability,
        hasProviderSettingsEnvironment: providerAvailable,
      }).map((item) => item.id);
    expect(itemIds(false)).not.toContain("cursor-keychain-usage");
    expect(itemIds(true)).toContain("cursor-keychain-usage");
  });

  it("keeps the local toggle searchable without offering hidden host publishing controls", () => {
    const availability = {
      hasCloudPublicConfig: true,
      hasEnvironment: true,
      hasProviderSettingsEnvironment: true,
      canManageLocalBackend: false,
      isWslSettingsRowVisible: false,
      hasThreadAutoSettlement: false,
    };
    const remoteOnly = filterAvailableSettingsSearchItems({
      ...availability,
      localEnvironmentDisabled: true,
    }).map((item) => item.id);
    expect(remoteOnly).toContain("local-environment");
    expect(remoteOnly).not.toContain("studio-connect");
    expect(remoteOnly).not.toContain("publish-agent-activity");
    expect(remoteOnly).not.toContain("wsl-backend");
    // Browsers without access:write still render CloudLinkRow for their host.
    const browser = filterAvailableSettingsSearchItems(availability).map((item) => item.id);
    expect(browser).toContain("publish-agent-activity");
  });

  it("offers webhook holding only while the managed tunnel is on, like its row", () => {
    const availability = {
      hasCloudPublicConfig: true,
      hasEnvironment: true,
      hasProviderSettingsEnvironment: true,
      canManageLocalBackend: true,
      isWslSettingsRowVisible: false,
      hasThreadAutoSettlement: false,
    };
    const itemIds = (managedTunnelActive: boolean) =>
      filterAvailableSettingsSearchItems({ ...availability, managedTunnelActive }).map(
        (item) => item.id,
      );
    expect(itemIds(false)).not.toContain("hold-webhooks-while-offline");
    expect(itemIds(true)).toContain("hold-webhooks-while-offline");
  });

  it("offers the Advisor only when the machines offer it", () => {
    const ids = (hasAdvisor: boolean | undefined) =>
      searchSettings(
        "advisor",
        filterAvailableSettingsSearchItems({
          hasCloudPublicConfig: false,
          hasEnvironment: true,
          hasProviderSettingsEnvironment: true,
          canManageLocalBackend: false,
          isWslSettingsRowVisible: false,
          hasThreadAutoSettlement: false,
          ...(hasAdvisor === undefined ? {} : { hasAdvisor }),
        }),
      ).map((item) => item.id);
    expect(ids(true)).toContain("advisor");
    expect(ids(false)).not.toContain("advisor");
    expect(ids(undefined)).not.toContain("advisor");
  });

  it("finds keybinding commands by label, command id, and default key", () => {
    expect(searchSettings("toggle sidebar")[0]?.id).toBe("keybinding-sidebar.toggle");
    expect(searchSettings("sidebar.toggle")[0]?.id).toBe("keybinding-sidebar.toggle");
    expect(searchSettings("mod+b")[0]?.id).toBe("keybinding-sidebar.toggle");
    expect(searchSettings("copy link")[0]).toMatchObject({
      id: "keybinding-thread.copyReference",
      to: "/settings/keybindings",
    });
  });

  it("ranks keybinding commands after other settings", () => {
    const ids = searchSettings("model").map((item) => item.id);
    expect(ids[0]).toBe("default-model");
    expect(ids.indexOf("keybinding-modelPicker.toggle")).toBeGreaterThan(
      ids.indexOf("text-generation-model"),
    );
  });

  it("finds Slack and opens it on its Integrations tab", () => {
    const found = searchSettings("slack channels", SETTINGS_SEARCH_ITEMS);
    expect(found[0]?.id).toBe("slack");
    expect(found[0]?.to).toBe("/settings/integrations");
    expect(
      searchSettings("slack project access", SETTINGS_SEARCH_ITEMS).map((i) => i.id),
    ).toContain("slack-project-access");
  });

  it("finds Jarvis and speech settings by old and new names on the Mac desktop", async () => {
    vi.stubGlobal("navigator", { platform: "MacIntel" });
    vi.resetModules();
    vi.doMock("~/env", () => ({ isElectron: true }));
    try {
      expect(searchSettings("GPT Live Transcribe").map((item) => item.id)).not.toContain(
        "live-agent-speech",
      );
      const desktop = await import("./settingsSearch");
      for (const query of [
        "persi jarvis",
        "jarvis",
        "ask persi",
        "voice screen agent",
        "spend cap",
        "record",
        "screen recording",
        "demo",
        "text window",
        "font size",
      ]) {
        expect(
          desktop.searchSettings(query, SETTINGS_SEARCH_ITEMS).map((i) => i.id),
          query,
        ).toContain("live-agent");
      }
      expect(desktop.searchSettings("GPT Live Transcribe")[0]).toMatchObject({
        id: "live-agent-speech",
        to: "/settings/jarvis",
      });
      vi.stubGlobal("navigator", { platform: "Win32" });
      expect(desktop.searchSettings("GPT Live Transcribe").map((item) => item.id)).not.toContain(
        "live-agent-speech",
      );
    } finally {
      vi.doUnmock("~/env");
      vi.unstubAllGlobals();
      vi.resetModules();
    }
  });

  it("keeps catalog result ids unique", () => {
    const ids = SETTINGS_SEARCH_ITEMS.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("settings search targets", () => {
  it("treats device-local rows as reachable from every selection", () => {
    const setting = getSettingsSearchTargetScope("time-format")!;
    expect(setting).toEqual({ title: "Time format", scope: null });
    expect(isSettingsSearchScopeAvailable(setting.scope, "project")).toBe(true);
    expect(isSettingsSearchScopeAvailable(setting.scope, "all")).toBe(true);
    expect(getSettingsSearchTargetScope("appearance")).toMatchObject({ scope: null });
    expect(getSettingsSearchTargetScope("missing-setting")).toBeNull();
  });

  it.each(["all", "environment", "project", "checkout"] as const)(
    "makes browser access editable at the %s scope",
    (kind) => {
      const setting = getSettingsSearchTargetScope("agent-browser-access")!;
      expect(isSettingsSearchScopeAvailable(setting.scope, kind)).toBe(true);
      expect(isSettingsSearchScopeAvailable(setting.scope, "unavailable")).toBe(false);
    },
  );

  it("lets project-scopable rows resolve at every server-backed scope", () => {
    const model = getSettingsSearchTargetScope("text-generation-model")!;
    expect(isSettingsSearchScopeAvailable(model.scope, "all")).toBe(true);
    expect(isSettingsSearchScopeAvailable(model.scope, "environment")).toBe(true);
    expect(isSettingsSearchScopeAvailable(model.scope, "project")).toBe(true);
  });

  it("reaches source control discovery and git fetch interval from the default scope", () => {
    for (const id of ["source-control", "git-fetch-interval"]) {
      const item = getSettingsSearchTargetScope(id)!;
      expect(isSettingsSearchScopeAvailable(item.scope, "all")).toBe(true);
      expect(isSettingsSearchScopeAvailable(item.scope, "environment")).toBe(true);
      expect(isSettingsSearchScopeAvailable(item.scope, "project")).toBe(false);
    }
  });

  it("keeps environment-wide settings out of project scopes", () => {
    const updates = getSettingsSearchTargetScope("provider-update-checks")!;
    expect(updates.scope).toBe("environment-defaults");
    expect(isSettingsSearchScopeAvailable(updates.scope, "environment")).toBe(true);
    expect(isSettingsSearchScopeAvailable(updates.scope, "all")).toBe(true);
    expect(isSettingsSearchScopeAvailable(updates.scope, "project")).toBe(false);
    const streaming = getSettingsSearchTargetScope("response-streaming")!;
    expect(streaming.scope).toBe("project-defaults");
    expect(isSettingsSearchScopeAvailable(streaming.scope, "project")).toBe(true);
    for (const id of ["legacy-plan-mode", "context-window-indicator", "legacy-sidebar"]) {
      expect(getSettingsSearchTargetScope(id)!.scope).toBeNull();
    }
  });
});

describe("auto-settlement search availability", () => {
  function environment(id: string, { connected = true, loaded = true, supported = true } = {}) {
    return {
      environmentId: EnvironmentId.make(id),
      connection: { phase: connected ? ("connected" as const) : ("offline" as const) },
      serverConfig: loaded
        ? { environment: { capabilities: { threadAutoSettlement: supported } } }
        : null,
    };
  }

  const capable = environment("capable");
  const unsupported = environment("unsupported", { supported: false });
  const offline = environment("offline", { connected: false });
  const loading = environment("loading", { loaded: false });
  const environments = [capable, unsupported, offline, loading];

  it("keeps results discoverable when one connected environment supports them", () => {
    const availability = getThreadAutoSettlementSearchAvailability(environments);
    expect(availability.eligibleEnvironmentIds).toEqual([capable.environmentId]);
    const items = filterAvailableSettingsSearchItems({
      hasCloudPublicConfig: false,
      hasEnvironment: true,
      hasProviderSettingsEnvironment: true,
      canManageLocalBackend: false,
      isWslSettingsRowVisible: false,
      hasThreadAutoSettlement: availability.eligibleEnvironmentIds.length > 0,
    });
    expect(searchSettings("auto-settle", items).map((item) => item.id)).toEqual([
      "auto-settle-merged-threads",
    ]);
  });

  it("offers only capable environments when an aggregate has mixed capabilities", () => {
    expect(
      getThreadAutoSettlementSearchAvailability(environments, {
        kind: "all",
        environmentIds: environments.map((entry) => entry.environmentId),
      }),
    ).toEqual({ eligibleEnvironmentIds: [capable.environmentId], isTargetAvailable: false });
  });

  it("allows a capable named environment regardless of other environments' capabilities", () => {
    expect(
      getThreadAutoSettlementSearchAvailability(environments, {
        kind: "environment",
        environmentIds: [capable.environmentId],
      }).isTargetAvailable,
    ).toBe(true);
  });

  it.each([unsupported, offline, loading])(
    "does not render the target on $environmentId or silently fall back",
    (selected) => {
      expect(
        getThreadAutoSettlementSearchAvailability(environments, {
          kind: "environment",
          environmentIds: [selected.environmentId],
        }),
      ).toEqual({ eligibleEnvironmentIds: [capable.environmentId], isTargetAvailable: false });
    },
  );

  it("offers a capable environment instead of a dead target at an unavailable scope", () => {
    expect(
      getThreadAutoSettlementSearchAvailability(environments, {
        kind: "unavailable",
        environmentIds: [capable.environmentId],
      }),
    ).toEqual({ eligibleEnvironmentIds: [capable.environmentId], isTargetAvailable: false });
  });

  it("ignores offline and unloaded targets when all connected targets support the setting", () => {
    const selected = [capable, offline, loading];
    expect(
      getThreadAutoSettlementSearchAvailability(selected, {
        kind: "all",
        environmentIds: selected.map((entry) => entry.environmentId),
      }).isTargetAvailable,
    ).toBe(true);
  });

  it("offers no unavailable environments when none can render the setting", () => {
    const selected = [unsupported, offline, loading];
    expect(
      getThreadAutoSettlementSearchAvailability(selected, {
        kind: "all",
        environmentIds: selected.map((entry) => entry.environmentId),
      }),
    ).toEqual({ eligibleEnvironmentIds: [], isTargetAvailable: false });
    expect(getThreadAutoSettlementSearchAvailability([]).eligibleEnvironmentIds).toEqual([]);
  });
});

describe("settings sidebar scope", () => {
  it("shows Overview only for project and checkout targets", () => {
    expect(isSettingsOverviewVisible({})).toBe(false);
    expect(isSettingsOverviewVisible({ machine: "remote" })).toBe(false);
    expect(isSettingsOverviewVisible({ project: "project" })).toBe(true);
    expect(isSettingsOverviewVisible({ project: "project", checkout: "checkout" })).toBe(true);
  });

  it("groups every section exactly once, in label order", () => {
    const paths = SETTINGS_NAV_GROUPS.flatMap((group) => group.paths);
    // Design systems joins the nav when its feature flag is on.
    expect(paths).toEqual(
      Object.keys(SETTINGS_SECTION_LABELS).filter(
        (path) => DESIGN_FEATURES.designSystems || path !== "/settings/design-systems",
      ),
    );
  });

  it("opens project-overridable rows on the Project page while a project is picked", () => {
    const model = { id: "default-model", to: "/settings/agents" } as const;
    expect(settingsSearchDestination(model, {})).toBe("/settings/agents");
    expect(settingsSearchDestination(model, { machine: "m1" })).toBe("/settings/agents");
    expect(settingsSearchDestination(model, { project: "p" })).toBe("/settings/projects");
    expect(
      settingsSearchDestination({ id: "word-wrap", to: "/settings/appearance" }, { project: "p" }),
    ).toBe("/settings/appearance");
  });
});

describe("owner-only settings pages", () => {
  const everySection = SETTINGS_NAV_GROUPS.flatMap((group) => group.paths);
  const sectionsFound = (query: string, sections?: typeof everySection) =>
    searchSettingsBySection(query, undefined, sections).flatMap((result) =>
      result.kind === "section" ? [result.section] : [],
    );

  it("are not found by a search that does not name them, as in the command palette", () => {
    expect([...SETTINGS_OWNER_ONLY_PATHS]).toEqual(["/settings/connect-admin"]);
    for (const query of ["connect admin", "Connect", "admin"]) {
      expect(sectionsFound(query), query).not.toContain("/settings/connect-admin");
    }
    // Other sections are still found the same way.
    expect(sectionsFound("machines")).toContain("/settings/machines");
  });

  it("are found once the caller lists them, as the sidebar does for an owner", () => {
    expect(sectionsFound("connect admin", everySection)).toContain("/settings/connect-admin");
  });

  it("have no search rows that would open them", () => {
    const owned: ReadonlySet<string> = SETTINGS_OWNER_ONLY_PATHS;
    expect(SETTINGS_SEARCH_ITEMS.filter((item) => owned.has(item.to))).toEqual([]);
  });
});
