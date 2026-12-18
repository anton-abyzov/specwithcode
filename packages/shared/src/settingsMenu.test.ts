import { describe, expect, it } from "vite-plus/test";
import { SETTINGS_AREA_LABELS, settingsMenuOutline, settingsMenuPath } from "./settingsMenu.ts";
import { findStaleSettingsPaths, findStaleSettingsPathsInFile } from "./settingsMenuLint.ts";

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
      "Persi Jarvis",
      "Providers",
      "Instructions",
      "Integrations",
      "Skills",
      "Mods",
      "Projects",
      "App",
    ]);
    expect(settingsMenuOutline()).toContain(
      "Models (Tracks, Defaults, Usage); Persi Jarvis; Providers; Instructions;",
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

  it("reads HTML arrows, bold markers and chains wrapped onto the next line", () => {
    expect(findStaleSettingsPaths("or Settings &gt; Chrome.")).toHaveLength(1);
    expect(findStaleSettingsPaths("**Settings** > **SnapShots**")).toHaveLength(1);
    expect(findStaleSettingsPathsInFile("open **Settings >\n   Chrome** to pair")).toEqual([
      expect.objectContaining({ line: 1, reason: expect.stringContaining("Machines > Chrome") }),
    ]);
    expect(
      findStaleSettingsPathsInFile(" * the default of Settings >\n * Defaults for that project"),
    ).toHaveLength(1);
    expect(findStaleSettingsPathsInFile("open **Settings >\n   Machines > Chrome**")).toEqual([]);
  });

  it("reports a retired area or another area's tab in the second step, but not a section", () => {
    expect(findStaleSettingsPaths("Settings > App > Agents")).toHaveLength(1);
    expect(findStaleSettingsPaths("Open Settings > Providers > Usage to see limits")).toHaveLength(
      1,
    );
    expect(findStaleSettingsPaths("Settings → Providers → Usage reporting → Add hub")).toEqual([]);
    expect(findStaleSettingsPaths("Settings > Machines > Persi remote access")).toEqual([]);
    expect(
      findStaleSettingsPaths("**Settings** > **Providers** > **Usage** to see limits"),
    ).toHaveLength(1);
  });

  it("leaves code that only mentions a settings type alone", () => {
    expect(findStaleSettingsPathsInFile("Promise<ServerSettings>\n * Returns the value")).toEqual(
      [],
    );
    expect(findStaleSettingsPathsInFile("const a: Readonly<ServerSettings>\n// Foo")).toEqual([]);
    expect(findStaleSettingsPathsInFile("<span><Settings>Open</Settings></span>")).toEqual([]);
  });
});
