import { describe, expect, it } from "vite-plus/test";

import { isSettingsAreaActive } from "./SettingsSidebarNav";

describe("isSettingsAreaActive", () => {
  it("selects the clicked area before the route settles", () => {
    expect(isSettingsAreaActive("Percy", "/settings/general", "Percy")).toBe(true);
    expect(isSettingsAreaActive("App", "/settings/general", "Percy")).toBe(false);
  });

  it("keeps advanced machine setup under Machines", () => {
    expect(isSettingsAreaActive("Machines", "/settings/connections", null)).toBe(true);
  });

  it("keeps Agents selected on each Integrations tab", () => {
    for (const tab of ["access", "mcp", "devices", "preview"]) {
      expect(isSettingsAreaActive("Agents", `/settings/integrations/${tab}`, null)).toBe(true);
    }
  });

  it("follows the location once nothing is pending", () => {
    expect(isSettingsAreaActive("App", "/settings/general", null)).toBe(true);
    expect(isSettingsAreaActive("Agents", "/settings/providers/claude", null)).toBe(true);
    expect(isSettingsAreaActive("App", "/settings/open-source-licenses", null)).toBe(true);
    expect(isSettingsAreaActive("Percy", "/settings/general", null)).toBe(false);
    expect(isSettingsAreaActive("Projects", "/settings/threads", null)).toBe(true);
  });
});
