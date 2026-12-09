import { describe, expect, it } from "vite-plus/test";

import { checkOfficeWrite, isOfficeArtifactPath } from "./OfficeWriteBoundary.ts";

describe("office write boundary", () => {
  it("knows sheets, whiteboards and forms by name", () => {
    for (const name of ["a.excalidraw", "docs/B.EXCALIDRAW", "x.sheet.json", "y.form.json"])
      expect(isOfficeArtifactPath(name)).toBe(true);
    for (const name of ["a.json", "notes.md", "sheet.json.txt"])
      expect(isOfficeArtifactPath(name)).toBe(false);
  });

  it("lets an office file through only inside a project folder", async () => {
    const inProject = async (folder: string) => folder.startsWith("/work/project");
    expect(
      await checkOfficeWrite({ cwd: "/work/project", relativePath: "a.excalidraw" }, inProject),
    ).toBeNull();
    expect(
      await checkOfficeWrite({ cwd: "/work/project/sub", relativePath: "a.form.json" }, inProject),
    ).toBeNull();
    const refused = await checkOfficeWrite(
      { cwd: "/Users/me/Documents", relativePath: "a.excalidraw" },
      inProject,
    );
    expect(refused).toContain("/Users/me/Documents is not part of a project");
  });

  it("leaves other files to the existing rules without asking", async () => {
    let asked = 0;
    const result = await checkOfficeWrite(
      { cwd: "/anywhere", relativePath: "notes.md" },
      async () => {
        asked += 1;
        return false;
      },
    );
    expect(result).toBeNull();
    expect(asked).toBe(0);
  });
});
