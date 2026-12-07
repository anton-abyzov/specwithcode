import { afterEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("~/env", async (importOriginal) => {
  const actual = await importOriginal<typeof import("~/env")>();
  return { ...actual, isElectron: true };
});

import { SETTINGS_SEARCH_ITEMS, searchSettings, searchSettingsBySection } from "./settingsSearch";
import { searchSettingsGrouped } from "./settingsSearchModel";

afterEach(() => {
  vi.unstubAllGlobals();
});

const sections = [
  { section: "general", label: "General" },
  { section: "connections", label: "Connections" },
] as const;
const rows = [
  { id: "a", title: "Environments", section: "connections" as const },
  { id: "b", title: "Network access", section: "connections" as const },
  { id: "c", title: "Environment icon", section: "general" as const },
];

describe("searchSettingsGrouped", () => {
  it("returns a named section first, as the root of its rows", () => {
    const results = searchSettingsGrouped("connections", sections, rows, (row) => row.section);
    expect(results.map((r) => (r.kind === "section" ? `#${r.label}` : r.id))).toEqual([
      "#Connections",
      "a",
      "b",
    ]);
    expect(results[0]).toMatchObject({ kind: "section", matched: true });
  });

  it("groups rows found by title under their section, best match first", () => {
    const results = searchSettingsGrouped("environment", sections, rows, (row) => row.section);
    expect(results.map((r) => (r.kind === "section" ? `#${r.label}:${r.matched}` : r.id))).toEqual([
      "#Connections:false",
      "a",
      "#General:false",
      "c",
    ]);
  });

  it("returns nothing for an empty query", () => {
    expect(searchSettingsGrouped("  ", sections, rows, (row) => row.section)).toEqual([]);
  });
});

describe("searchSettingsBySection", () => {
  it("lists the Machines section itself before its subsections", () => {
    const results = searchSettingsBySection("machines");
    expect(results[0]).toMatchObject({
      kind: "section",
      section: "/settings/machines",
      label: "Machines",
      matched: true,
    });
    const nextSection = results.findIndex((r, index) => index > 0 && r.kind === "section");
    const group = results.slice(1, nextSection === -1 ? undefined : nextSection);
    expect(group.every((r) => r.kind === "row" && r.section === "/settings/machines")).toBe(true);
    expect(group.length).toBeGreaterThan(3);
    // A shortcut named after machines is found too, under its own section.
    expect(results.slice(1 + group.length).every((r) => r.section !== "/settings/machines")).toBe(
      true,
    );
  });

  it("only offers sections this surface can open", () => {
    expect(
      searchSettingsBySection("connections", undefined, ["/settings/general"]).some(
        (r) => r.section === "/settings/connections",
      ),
    ).toBe(false);
  });

  it("recovers multi-word queries like 'sharing word' with Machines first and macOS Sharing shortcut present", () => {
    vi.stubGlobal("navigator", { platform: "MacIntel" });
    const sharingWord = searchSettingsBySection("sharing word", SETTINGS_SEARCH_ITEMS);
    const rowIds = sharingWord.filter((r) => r.kind === "row").map((r) => r.id);
    expect(rowIds[0]).toBe("machines");
    expect(rowIds).toContain("macos-sharing-remote-login");
    expect(rowIds.indexOf("machines")).toBeLessThan(rowIds.indexOf("macos-sharing-remote-login"));

    const partialFallback = searchSettingsBySection("sharing unindexedterm", SETTINGS_SEARCH_ITEMS);
    const partialIds = partialFallback.filter((r) => r.kind === "row").map((r) => r.id);
    expect(partialIds[0]).toBe("machines");
    expect(partialIds).toContain("macos-sharing-remote-login");
  });

  it("matches 'sharing', 'sharing word', 'remote login', 'ssh', and 'file transfer' with Machines first", () => {
    vi.stubGlobal("navigator", { platform: "MacIntel" });
    for (const query of ["sharing", "sharing word", "remote login", "ssh", "file transfer"]) {
      const rowIds = searchSettingsBySection(query, SETTINGS_SEARCH_ITEMS)
        .filter((r) => r.kind === "row")
        .map((r) => r.id);
      expect(rowIds[0]).toBe("machines");
      if (query !== "file transfer") {
        expect(rowIds).toContain("macos-sharing-remote-login");
        expect(rowIds.indexOf("machines")).toBeLessThan(
          rowIds.indexOf("macos-sharing-remote-login"),
        );
      }
    }
    expect(searchSettings("github sharing", SETTINGS_SEARCH_ITEMS)[0]?.id).toBe("github-routing");
  });

  it("ranks full typo matches ahead of partial matches", () => {
    const sections = [{ section: "display", label: "Display" }] as const;
    const rows = [
      { id: "display-color", title: "Display color", section: "display" as const },
      {
        id: "display-colour-brightness",
        title: "Display colour brightness",
        section: "display" as const,
      },
    ];
    const results = searchSettingsGrouped(
      "display color brightnss",
      sections,
      rows,
      (row) => row.section,
    );
    const rowIds = results.filter((r) => r.kind === "row").map((r) => r.id);
    expect(rowIds[0]).toBe("display-colour-brightness");
  });

  it("preserves exact keybinding ranking for 'copy link'", () => {
    vi.stubGlobal("navigator", { platform: "MacIntel" });
    expect(searchSettings("copy link", SETTINGS_SEARCH_ITEMS)[0]).toMatchObject({
      id: "keybinding-thread.copyReference",
      to: "/settings/keybindings",
    });
  });

  it("tolerates single-character typos like 'shairng'", () => {
    vi.stubGlobal("navigator", { platform: "MacIntel" });
    const results = searchSettingsBySection("shairng", SETTINGS_SEARCH_ITEMS);
    const rowIds = results.filter((r) => r.kind === "row").map((r) => r.id);
    expect(rowIds).toContain("machines");
    expect(rowIds).toContain("macos-sharing-remote-login");
  });

  it("returns no matches for nonsense queries and Object.prototype keys like 'constructor'", () => {
    expect(searchSettingsBySection("zzzzz")).toEqual([]);
    expect(searchSettingsBySection("zzzzz qqqqq")).toEqual([]);
    expect(searchSettingsBySection("constructor")).toEqual([]);
    expect(searchSettings("constructor")).toEqual([]);
  });
});
