import { describe, expect, it } from "vite-plus/test";
import { folderOutcome, projectFolderNameProblem } from "./folderBrowser.logic";

describe("folderOutcome", () => {
  const at = (
    entries: Array<{ name: string; kind?: string }>,
    folder = "/p",
    name = "Fable Test",
  ) => folderOutcome({ folder, name, entries });
  it("makes a subfolder named after the project", () => {
    expect(at([{ name: "other" }])).toEqual({ kind: "create", path: "/p/fable-test", note: null });
    expect(at([], "/p", " ")).toBeNull();
  });
  it("says an empty folder named like the project is set up as a new one", () => {
    expect(at([], "/p/fable-test")).toMatchObject({
      kind: "use",
      path: "/p/fable-test",
      note: expect.stringContaining("If it is empty"),
    });
    expect(at([{ name: "src" }], "/p/fable-test")?.note).toBe("Its name matches the project.");
  });
  it("uses a folder that already is a project", () => {
    expect(at([{ name: ".git" }])).toMatchObject({ kind: "use", path: "/p" });
    expect(at([{ name: ".specweave" }])).toMatchObject({ kind: "use", path: "/p" });
    expect(at([], "/p/fable-test")).toMatchObject({ kind: "use", path: "/p/fable-test" });
    expect(at([{ name: "fable-test", kind: "git" }])).toMatchObject({
      kind: "use",
      path: "/p/fable-test",
    });
  });
  it("numbers the folder when the plain name is taken", () => {
    expect(at([{ name: "fable-test", kind: "folder" }, { name: "fable-test-2" }])).toMatchObject({
      kind: "create",
      path: "/p/fable-test-3",
    });
  });
});

describe("projectFolderNameProblem", () => {
  it("refuses a project folder whose own name has a space at either end, and only that", () => {
    expect(projectFolderNameProblem("/Users/me/trip notes ")).toContain(
      "begins or ends with a space",
    );
    expect(projectFolderNameProblem("/Users/me/ trip")).toContain("' trip'");
    expect(projectFolderNameProblem("/Users/me/trip notes /")).toContain("'trip notes '");
    expect(projectFolderNameProblem("/Users/me/trip notes /quorum")).toBeNull();
    expect(projectFolderNameProblem("/Users/me/inner  spaces")).toBeNull();
  });
});
