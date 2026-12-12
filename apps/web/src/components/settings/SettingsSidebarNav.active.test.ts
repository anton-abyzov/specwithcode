import { describe, expect, it } from "vite-plus/test";

import { isSettingsAreaActive } from "./SettingsSidebarNav";

describe("isSettingsAreaActive", () => {
  it("selects the clicked area before the route settles", () => {
    expect(isSettingsAreaActive("Persi", "/settings/general", "Persi")).toBe(true);
    expect(isSettingsAreaActive("App", "/settings/general", "Persi")).toBe(false);
  });

  it("follows the location once nothing is pending", () => {
    expect(isSettingsAreaActive("App", "/settings/general", null)).toBe(true);
    expect(isSettingsAreaActive("Providers", "/settings/providers/claude", null)).toBe(true);
    expect(isSettingsAreaActive("Models", "/settings/providers/claude", null)).toBe(false);
    expect(isSettingsAreaActive("Skills", "/settings/skills", null)).toBe(true);
    expect(isSettingsAreaActive("Models", "/settings/model-defaults", null)).toBe(true);
    expect(isSettingsAreaActive("App", "/settings/open-source-licenses", null)).toBe(true);
    expect(isSettingsAreaActive("Persi", "/settings/general", null)).toBe(false);
    expect(isSettingsAreaActive("Projects", "/settings/threads", null)).toBe(true);
  });
});
