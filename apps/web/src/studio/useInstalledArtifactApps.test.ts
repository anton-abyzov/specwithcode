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
