import { describe, expect, it } from "@effect/vitest";

import { folderlessCreateRefusal } from "./ManagedProjectFolders.ts";

describe("folderlessCreateRefusal (1646)", () => {
  it("allows a name alone, and refuses every option that needs a folder", () => {
    expect(folderlessCreateRefusal({})).toBeUndefined();
    expect(folderlessCreateRefusal({ kind: "code", specweave: false })).toBeUndefined();
    expect(folderlessCreateRefusal({ parentPath: "/work" })).toContain("a parent folder");
    expect(folderlessCreateRefusal({ kind: "personal" })).toContain("a personal assistant");
    expect(folderlessCreateRefusal({ specweave: true })).toContain("SpecWeave");
    expect(folderlessCreateRefusal({ sample: "first-feature" })).toContain("the sample project");
  });
});
