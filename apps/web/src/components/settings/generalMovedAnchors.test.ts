import { describe, expect, it } from "vite-plus/test";

import { generalAnchorDestination } from "./generalMovedAnchors";

describe("old General links", () => {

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
