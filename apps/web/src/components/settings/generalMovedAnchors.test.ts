import { describe, expect, it } from "vite-plus/test";

import { GENERAL_MOVED_ANCHORS, generalAnchorDestination } from "./generalMovedAnchors";
import { SETTINGS_SEARCH_ITEMS } from "./settingsSearch";

describe("old General links", () => {
  it("send every moved row to the page its search entry opens", () => {
    const items: ReadonlyArray<{ readonly id: string; readonly to: string }> =
      SETTINGS_SEARCH_ITEMS;
    const rows = Object.entries(GENERAL_MOVED_ANCHORS).filter(([anchor]) =>
      items.some((item) => item.id === anchor),
    );
    // 29 of General's 58 rows moved; the other 29 stay, and 1701 added one.
    expect(rows).toHaveLength(29);
    for (const [anchor, to] of rows) {
      expect(to).not.toBe("/settings/general");
      expect(items.find((item) => item.id === anchor)?.to).toBe(to);
    }
    expect(items.filter((item) => item.to === "/settings/general")).toHaveLength(30);
  });

  it("open the new page for a moved row or section, with or without #", () => {
    expect(generalAnchorDestination("#percy-shared")).toBe("/settings/percy");
    expect(generalAnchorDestination("aide-enabled")).toBe("/settings/percy");
    expect(generalAnchorDestination("#personal-assistant")).toBe("/settings/percy");
    expect(generalAnchorDestination("#keep-awake")).toBe("/settings/updates");
    expect(generalAnchorDestination("#default-permissions")).toBe("/settings/threads");
    expect(generalAnchorDestination("#text-generation-model")).toBe("/settings/model-defaults");
  });

  it("leave rows that stayed, and an empty hash, on General", () => {
    expect(generalAnchorDestination("")).toBeNull();
    expect(generalAnchorDestination("#time-format")).toBeNull();
    expect(generalAnchorDestination("#about-version")).toBeNull();
    expect(generalAnchorDestination("#toString")).toBeNull();
  });
});
