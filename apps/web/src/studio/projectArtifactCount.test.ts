import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";
import { describe, expect, it } from "vite-plus/test";

import { visibleProjectArtifactCount } from "./projectArtifacts";
import { ownProjectShells } from "./useProjectThreadInventory";

const shell = (environmentId: string, projectId: string, id: string) =>
  ({ environmentId, projectId, id }) as unknown as EnvironmentThreadShell;

describe("the project's Artifacts count", () => {
  it("reads only the project's own threads, not every thread on the host", () => {
    // The right panel's list holds every project's threads; a new project has none of them.
    const everyThread = [
      shell("m5", "specweave", "t1"),
      shell("m5", "bean-and-brew", "t2"),
      shell("m5", "cyber-security", "t3"),
      shell("m4", "cyber-security", "t4"),
    ];
    const own = ownProjectShells(everyThread, [
      { environmentId: "m5", projectId: "cyber-security" },
    ]);
    expect(own.map((row) => row.id)).toEqual(["t3"]);
    expect(ownProjectShells(everyThread, [])).toEqual([]);
  });

  it("is 0 while the project has no folder, so the badge hides", () => {
    expect(visibleProjectArtifactCount(null, 50)).toBe(0);
    expect(visibleProjectArtifactCount("/work/app", 3)).toBe(3);
  });
});
