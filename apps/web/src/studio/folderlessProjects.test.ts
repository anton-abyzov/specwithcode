import { describe, expect, it } from "vite-plus/test";

import {
  newProjectCreatesWithoutFolder,
  newProjectFolderFields,
  supportsFolderlessProjects,
} from "./folderlessProjects";

const target = { account: "me" };
const today = {
  kind: "code" as const,
  withoutFolder: false,
  folderPath: "/Users/me/Code",
  machineDefaultFolder: "/Users/me/Projects",
  usesExistingFolder: false,
  publishesToGitHub: true,
  githubTarget: target,
  specweaveOffered: true,
  usesSpecweave: true,
};

describe("projects with no folder (1646)", () => {
  it("is offered only by servers that report folderlessProjects", () => {
    expect(supportsFolderlessProjects({ folderlessProjects: true })).toBe(true);
    // An older server: no capability, so a folder stays required.
    expect(supportsFolderlessProjects({})).toBe(false);
    expect(supportsFolderlessProjects(null)).toBe(false);
    expect(
      newProjectCreatesWithoutFolder({ kind: "code", supported: false, folderExpanded: false }),
    ).toBe(false);
  });

  it("creates without a folder while Folder or repository stays collapsed, for code projects", () => {
    expect(
      newProjectCreatesWithoutFolder({ kind: "code", supported: true, folderExpanded: false }),
    ).toBe(true);
    expect(
      newProjectCreatesWithoutFolder({ kind: "code", supported: true, folderExpanded: true }),
    ).toBe(false);
    // The personal assistant keeps its own flow.
    expect(
      newProjectCreatesWithoutFolder({ kind: "personal", supported: true, folderExpanded: false }),
    ).toBe(false);
  });

  it("sends noFolder and no parent, GitHub or SpecWeave when collapsed", () => {
    expect(newProjectFolderFields({ ...today, withoutFolder: true })).toEqual({
      noFolder: true,
      github: null,
    });
  });

  it("sends today's input when expanded", () => {
    expect(newProjectFolderFields(today)).toEqual({
      parentPath: "/Users/me/Code",
      github: target,
      specweave: true,
    });
    // The machine's own default folder goes as no parent; an existing folder is not published.
    expect(
      newProjectFolderFields({
        ...today,
        folderPath: "/Users/me/Projects",
        usesExistingFolder: true,
        specweaveOffered: false,
      }),
    ).toEqual({ github: null });
    expect(newProjectFolderFields({ ...today, kind: "personal" })).toEqual({ github: null });
  });
});
