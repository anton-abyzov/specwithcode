import { SETTINGS_MENU } from "@specweave-studio/shared/settingsMenu";
import { describe, expect, it } from "vite-plus/test";
import { INTEGRATIONS_TABS } from "./integrations/integrationsTabs";
import { SETTINGS_NAV_GROUPS, SETTINGS_SECTION_LABELS } from "./settingsSearch";

/**
 * Prompts, tool texts and messages name Settings places from the shared map
 * (`packages/shared/src/settingsMenu.ts`). It must match the sidebar people see.
 */
describe("shared Settings menu map", () => {
  it("has the sidebar's areas in order", () => {
    expect(SETTINGS_MENU.map((area) => area.label)).toEqual(
      SETTINGS_NAV_GROUPS.map((group) => group.label),
    );
  });

  it("has each area's tabs with the sidebar's labels", () => {
    for (const area of SETTINGS_MENU) {
      const group = SETTINGS_NAV_GROUPS.find((entry) => entry.label === area.label)!;
      const expected =
        area.label === "Integrations"
          ? INTEGRATIONS_TABS.map((tab) => ({ path: tab.path, label: tab.label }))
          : group.paths
              // Advanced connections opens from Machines and has no tab.
              .filter((path) => path !== "/settings/connections")
              .map((path) => ({ path, label: SETTINGS_SECTION_LABELS[path] }));
      const actual = area.tabs
        // Design systems shows only once the server wires it (designFeatures.ts).
        .filter(
          (tab) =>
            group.paths.includes(tab.path as never) || tab.path !== "/settings/design-systems",
        )
        .map((tab) => ({ path: tab.path, label: tab.label }));
      expect(actual, area.label).toEqual(expected);
    }
  });
});
