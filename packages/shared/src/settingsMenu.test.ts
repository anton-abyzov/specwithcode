import { describe, expect, it } from "vite-plus/test";
import { SETTINGS_AREA_LABELS, settingsMenuOutline, settingsMenuPath } from "./settingsMenu.ts";
import { findStaleSettingsPaths } from "./settingsMenuLint.ts";

describe("settingsMenuPath", () => {
  it("names a provider under Providers, with no Agents step", () => {
    expect(settingsMenuPath("/settings/providers", "Antigravity")).toBe(
      "Settings > Providers > Antigravity",
    );
  });

  it("names a tab under its area and leaves out a tab that repeats the area", () => {
    expect(settingsMenuPath("/settings/chrome")).toBe("Settings > Machines > Chrome");
    expect(settingsMenuPath("/settings/general")).toBe("Settings > App > General");
    expect(settingsMenuPath("/settings/model-defaults")).toBe("Settings > Models > Defaults");
    expect(settingsMenuPath("/settings/machines")).toBe("Settings > Machines");
    expect(settingsMenuPath("/settings/agents", "Response style")).toBe(
      "Settings > Instructions > Response style",
    );
    expect(settingsMenuPath("/settings/connections")).toBe(
      "Settings > Machines > Advanced connections",
    );
  });

  it("lists the sidebar in order and outlines it for agents", () => {
    expect(SETTINGS_AREA_LABELS).toEqual([
      "Persi",
      "Machines",
      "Models",
      "Providers",
      "Instructions",
      "Integrations",
      "Skills",
      "Mods",
      "Projects",
      "App",
    ]);
    expect(settingsMenuOutline()).toContain(
      "Models (Tracks, Defaults, Usage); Providers; Instructions;",
    );
  });
});

describe("findStaleSettingsPaths", () => {
  it("reports the retired Agents area and a tab used as an area", () => {
    expect(
      findStaleSettingsPaths("open Persi Settings > Agents > Providers > Antigravity"),
    ).toHaveLength(1);
    expect(findStaleSettingsPaths("Settings → General")[0]?.reason).toContain(
      "Settings > App > General",
    );
    expect(findStaleSettingsPaths("**Settings › Chrome**")[0]?.reason).toContain(
      "Machines > Chrome",
    );
  });

  it("reports a tab named under the wrong area", () => {
    expect(findStaleSettingsPaths("Settings > Providers > Usage")[0]?.reason).toContain(
      "under Models",
    );
  });

  it("accepts current paths and other apps' settings", () => {
    for (const text of [
      "Settings > Providers > Antigravity",
      "Settings > Machines > Add a machine",
      "Settings > Machines.",
      "Settings > App > General",
      "System Settings > Privacy & Security",
      "Copy it from Settings → Workspaces in the Claude Console",
      "the iPhone Settings > General",
    ]) {
      expect(findStaleSettingsPaths(text), text).toEqual([]);
    }
  });
});
