import { describe, expect, it } from "vite-plus/test";

import type { ProjectArtifact } from "../../studio/projectArtifacts";
import { installableProjectFilePath, projectFileFrameUrl } from "./projectFileApp";

const file = (patch: Partial<ProjectArtifact>): ProjectArtifact => ({
  id: "file:reports/a.html",
  kind: "page",
  source: "output",
  title: "a.html",
  updatedAt: null,
  path: "reports/a.html",
  url: null,
  byteLength: 10,
  thread: null,
  increment: null,
  design: null,
  app: null,
  report: null,
  missing: false,
  root: null,
  pinned: false,
  ...patch,
});

describe("installableProjectFilePath", () => {
  it("offers a present .html file of the project's own folder", () => {
    expect(installableProjectFilePath(file({}))).toBe("reports/a.html");
    expect(installableProjectFilePath(file({ path: "Docs/B.HTM" }))).toBe("Docs/B.HTM");
  });

  it("offers nothing else", () => {
    const refused: ReadonlyArray<Partial<ProjectArtifact>> = [
      { path: "notes.md" },
      { path: "board.excalidraw" },
      { path: "/Users/me/elsewhere/a.html" },
      { path: "C:/elsewhere/a.html" },
      { path: "../outside/a.html" },
      { path: "./C:/Users/victim/a.html" },
      { path: ".\\c:a.html" },
      { path: "reports/a.html:stream.html" },
      { path: "reports/a\u0000.html" },
      { path: null },
      { missing: true },
      { root: "/Users/me/worktrees/t1" },
      {
        report: {
          environmentId: "env-1" as never,
          threadId: "t1" as never,
          attachmentId: "t1-x-html",
          title: "a.html",
        },
      },
      {
        app: {
          installId: "i",
          name: "a",
          environmentId: "env-1",
          threadId: "project-file",
          attachmentId: "project-file",
          title: "a.html",
          installedAt: "2026-12-10T00:00:00.000Z",
        },
      },
    ];
    for (const patch of refused) expect(installableProjectFilePath(file(patch))).toBeNull();
  });
});

describe("projectFileFrameUrl", () => {
  it("asks the server for the locked page frame", () => {
    const url = new URL(projectFileFrameUrl("http://127.0.0.1:4000/assets/x?token=t"));
    expect(url.searchParams.get("studio-frame")).toBe("page");
    expect(url.searchParams.get("token")).toBe("t");
  });
});
