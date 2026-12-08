import { describe, expect, it } from "vite-plus/test";

import {
  isSettingsNavItemShown,
  settingsAreaEntry,
  settingsAreaForPath,
  settingsAreaTabs,
  settingsSearchablePages,
  settingsTabForPath,
} from "./settingsAreas";
import {
  SETTINGS_NAV_GROUPS,
  SETTINGS_SECTION_LABELS,
  searchSettingsBySection,
  type SettingsPath,
} from "./settingsSearch";

const anyone = { isConnectAdmin: false, overviewVisible: false };
const owner = { isConnectAdmin: true, overviewVisible: true };

describe("settings areas", () => {
  it("are Persi, Machines, Models, Agents, Projects and App, in that order", () => {
    expect(SETTINGS_NAV_GROUPS.map((area) => area.label)).toEqual([
      "Persi",
      "Machines",
      "Models",
      "Agents",
      "Projects",
      "App",
    ]);
  });

  it("give Models the overview, tracks, providers and usage, and leave Agents its tools (1709)", () => {
    const paths = (label: string) =>
      SETTINGS_NAV_GROUPS.find((area) => area.label === label)?.paths;
    expect(paths("Models")).toEqual([
      "/settings/model-overview",
      "/settings/models",
      "/settings/providers",
      "/settings/model-usage",
    ]);
    expect(paths("Agents")).toEqual([
      "/settings/agents",
      "/settings/integrations",
      "/settings/skills",
      "/settings/mods",
    ]);
  });

  it("place every page in exactly one area", () => {
    const placed = SETTINGS_NAV_GROUPS.flatMap((area) => area.paths);
    expect(new Set(placed).size).toBe(placed.length);
    const pages = (Object.keys(SETTINGS_SECTION_LABELS) as SettingsPath[]).filter(
      // Shown only once the server wires the design-system import.
      (path) => path !== "/settings/design-systems" || placed.includes(path),
    );
    expect(placed.toSorted()).toEqual(pages.toSorted());
  });

  it("hold General's old subjects in their areas", () => {
    expect(settingsAreaForPath("/settings/percy")?.label).toBe("Persi");
    expect(settingsAreaForPath("/settings/google")?.label).toBe("Persi");
    expect(settingsAreaForPath("/settings/updates")?.label).toBe("Machines");
    expect(settingsAreaForPath("/settings/threads")?.label).toBe("Projects");
    expect(settingsAreaForPath("/settings/skills")?.label).toBe("Agents");
    expect(settingsAreaForPath("/settings/general")?.label).toBe("App");
  });

  it("keep sub-pages and pages without a tab in their area", () => {
    expect(settingsAreaForPath("/settings/integrations/mcp")?.label).toBe("Agents");
    expect(settingsTabForPath("/settings/integrations/mcp")).toBe("/settings/integrations");
    expect(settingsTabForPath("/settings/providers/claude")).toBe("/settings/providers");
    expect(settingsTabForPath("/settings/connections")).toBe("/settings/machines");
    expect(settingsAreaForPath("/settings/diagnostics")?.label).toBe("Machines");
    expect(settingsAreaForPath("/settings/open-source-licenses")?.label).toBe("App");
    expect(settingsAreaForPath("/settings")).toBeNull();
  });

  it("list Connect admin only for an owner, and Project only with a project", () => {
    const machines = SETTINGS_NAV_GROUPS.find((area) => area.label === "Machines")!;
    const projects = SETTINGS_NAV_GROUPS.find((area) => area.label === "Projects")!;
    expect(settingsAreaTabs(machines, anyone)).not.toContain("/settings/connect-admin");
    expect(settingsAreaTabs(machines, owner)).toContain("/settings/connect-admin");
    expect(settingsAreaTabs(machines, owner)).not.toContain("/settings/connections");
    expect(settingsAreaTabs(projects, anyone)).not.toContain("/settings/projects");
    expect(settingsAreaEntry(projects, anyone)).toBe("/settings/threads");
    expect(settingsAreaEntry(projects, owner)).toBe("/settings/projects");
  });

  it("let search open every shown page and Advanced connections", () => {
    const pages = settingsSearchablePages(anyone);
    expect(pages).toContain("/settings/connections");
    expect(pages).toContain("/settings/percy");
    expect(pages).not.toContain("/settings/connect-admin");
    expect(isSettingsNavItemShown("/settings/skills", anyone)).toBe(true);
  });
});

describe("settings search by area name (1709)", () => {
  it("finds the Models pages when someone types models", () => {
    const found = searchSettingsBySection("models")
      .filter((result) => result.kind === "section" && result.matched)
      .map((result) => result.section);
    expect(found).toContain("/settings/models");
    expect(found).toContain("/settings/model-overview");
  });
});
