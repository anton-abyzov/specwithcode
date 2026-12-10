import { describe, expect, it } from "vite-plus/test";

import { projectArtifactApps } from "./useInstalledArtifactApps";

const app = (installId: string, environmentId: string, threadId: string) => ({
  installId,
  name: installId,
  environmentId,
  threadId,
  attachmentId: "a",
  title: "page.html",
  installedAt: "2026-11-27T00:00:00.000Z",
});

describe("projectArtifactApps", () => {
  it("keeps the apps whose page came from one of the project's threads", () => {
    const apps = [
      app("mine", "env-1", "t-1"),
      app("other-machine", "env-2", "t-1"),
      app("other", "env-1", "t-9"),
    ];
    const threads = [{ environmentId: "env-1", id: "t-1" }];
    expect(projectArtifactApps(apps, threads).map((found) => found.installId)).toEqual(["mine"]);
    expect(projectArtifactApps([], threads)).toEqual([]);
  });
});

describe("projectArtifactApps with file apps (1776)", () => {
  const fileApp = (installId: string, environmentId: string, projectId: string) => ({
    ...app(installId, environmentId, "project-file"),
    source: { kind: "project-file" as const, projectId, path: "a.html" },
  });

  it("keeps only this project's file apps on the Library's machine", () => {
    const apps = [
      fileApp("mine", "env-1", "p-1"),
      fileApp("other-project", "env-1", "p-2"),
      fileApp("other-machine", "env-2", "p-1"),
    ];
    expect(
      projectArtifactApps(apps, [], { environmentId: "env-1", projectId: "p-1" }).map(
        (found) => found.installId,
      ),
    ).toEqual(["mine"]);
    // A file app never rides in on a thread id.
    expect(projectArtifactApps(apps, [{ environmentId: "env-1", id: "project-file" }])).toEqual(
      [],
    );
  });
});
