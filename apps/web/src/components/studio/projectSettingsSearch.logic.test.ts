// @vitest-environment jsdom
import { describe, expect, it } from "vite-plus/test";

import { PROJECT_SETTINGS_TABS, searchProjectSettings } from "./projectSettingsSearch.logic";

describe("searchProjectSettings", () => {
  it("returns a named tab as the root of its rows", () => {
    const results = searchProjectSettings("memory", PROJECT_SETTINGS_TABS);
    expect(results[0]).toMatchObject({ kind: "section", section: "memory", matched: true });
    expect(results.map((r) => r.id)).toContain("project-memory");
  });

  it.each(["knowledge"])(
    "finds Project knowledge on the Memory tab by %s",
    (query) => {
      const results = searchProjectSettings(query, PROJECT_SETTINGS_TABS);
      expect(results.map((r) => r.id)).toContain("project-knowledge");
    },
  );

  it.each(["advisor"])(
    "finds the Advisor in the project dialog by %s",
    (query) => {
      const results = searchProjectSettings(query, PROJECT_SETTINGS_TABS);
      expect(results.map((r) => r.id)).toContain("project-advisor");
    },
  );

  it("leaves the Advisor out for machines that do not offer it", () => {
    const ids = (hasAdvisor?: boolean) =>
      searchProjectSettings(
        "advisor",
        PROJECT_SETTINGS_TABS,
        hasAdvisor === undefined ? {} : { hasAdvisor },
      ).map((r) => r.id);
    expect(ids(false)).not.toContain("project-advisor");
    expect(ids(true)).toContain("project-advisor");
    // A caller with no project to ask keeps the row, as before.
    expect(ids()).toContain("project-advisor");
  });
});

