import { describe, expect, it } from "vite-plus/test";

import { renamedAwayBundlePaths, repairLaunchAgentsAfterRename } from "./macRenameLaunchAgents.ts";

const PERSI_EXEC = "/Applications/Persi.app/Contents/MacOS/Persi";

describe("launch agents after the first-launch rename", () => {
  it("lists only the earlier names this bundle replaced that are gone", () => {
    const gone = renamedAwayBundlePaths({
      current: "/Applications/Persi.app",
      exists: (path) => path === "/Applications/SpecWeave Studio (Alpha).app",
    });
    expect(gone).toEqual(["/Applications/SpecWithCode.app"]);
  });

  it("does not treat the other channel's names as earlier copies", () => {
    const gone = renamedAwayBundlePaths({
      current: "/Applications/Persi (Nightly).app",
      exists: () => false,
    });
    expect(gone.sort()).toEqual([
      "/Applications/SpecWeave Studio (Nightly).app",
      "/Applications/SpecWithCode (Nightly).app",
    ]);
  });

  it("points agents that named SpecWithCode.app at Persi.app", () => {
    const calls: Array<{ from: ReadonlyArray<string>; to: string }> = [];
    repairLaunchAgentsAfterRename({
      platform: "darwin",
      isPackaged: true,
      execPath: PERSI_EXEC,
      homeDir: "/Users/test",
      uid: 501,
      exists: () => false,
      reregister: (input) => {
        calls.push({ from: input.from, to: input.to });
        return { rewritten: [], reloaded: [] };
      },
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.to).toBe("/Applications/Persi.app");
    expect(calls[0]!.from).toContain("/Applications/SpecWithCode.app");
  });

  it("leaves agents alone while the old bundle still exists, off macOS and in development", () => {
    let called = 0;
    const reregister = () => {
      called += 1;
      return { rewritten: [], reloaded: [] };
    };
    repairLaunchAgentsAfterRename({
      platform: "darwin",
      isPackaged: true,
      execPath: PERSI_EXEC,
      exists: () => true,
      reregister,
    });
    repairLaunchAgentsAfterRename({
      platform: "linux",
      isPackaged: true,
      execPath: PERSI_EXEC,
      reregister,
    });
    repairLaunchAgentsAfterRename({
      platform: "darwin",
      isPackaged: false,
      execPath: PERSI_EXEC,
      reregister,
    });
    expect(called).toBe(0);
  });
});
