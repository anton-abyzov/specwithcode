import { describe, expect, it } from "vite-plus/test";

import {
  dockTilePath,
  dockTileUrl,
  repairDockTilesAfterRename,
  staleDockTiles,
  type RunTool,
} from "./macRenameDockTiles.ts";

const PERSI_EXEC = "/Applications/Persi.app/Contents/MacOS/Persi";

describe("Dock tile URLs", () => {
  it("writes and reads the Dock's file URLs, spaces encoded", () => {
    expect(dockTileUrl("/Applications/Persi (Nightly).app")).toBe(
      "file:///Applications/Persi%20(Nightly).app/",
    );
    expect(dockTilePath("file:///Applications/SpecWithCode%20(Nightly).app/")).toBe(
      "/Applications/SpecWithCode (Nightly).app",
    );
    expect(dockTilePath("https://example.com/")).toBeNull();
    expect(dockTilePath("file:///bad%E0%A4%A")).toBeNull();
  });

  it("selects only tiles on a bundle this app replaced", () => {
    expect(
      staleDockTiles({
        tiles: [
          { index: 0, url: "file:///System/Applications/Mail.app/" },
          { index: 3, url: "file:///Applications/SpecWithCode.app/" },
          { index: 5, url: "file:///Users/me/Apps/SpecWithCode.app/" },
        ],
        renamedAway: ["/Applications/SpecWithCode.app"],
      }),
    ).toEqual([3]);
  });
});

/** A Dock plist as PlistBuddy would see it, for the repair to read and change. */
function fakeDock(urls: ReadonlyArray<string | null>) {
  const tiles = urls.map((url) => ({
    url,
    label: "SpecWithCode",
    book: true as boolean,
  }));
  const calls: string[] = [];
  let imported = false;
  let dockRestarted = false;
  const run: RunTool = async (command, args) => {
    calls.push([command, ...args].join(" "));
    if (command === "/usr/bin/defaults") {
      if (args[0] === "import") imported = true;
      if (args[0] === "read") {
        const urls = tiles.map((tile) => `"_CFURLString" = "${tile.url ?? ""}";`);
        return { ok: true, stdout: urls.join("\n") };
      }
      return { ok: true, stdout: "" };
    }
    if (command === "/usr/bin/pgrep") {
      return { ok: args.join(" ") === "-x -U 501 Dock", stdout: "4242\n" };
    }
    if (command === "/bin/kill") {
      dockRestarted = args.join(" ") === "4242";
      return { ok: true, stdout: "" };
    }
    const commands = args.filter((_, i) => args[i - 1] === "-c");
    for (const line of commands) {
      const match = /^(Print|Set|Delete) :persistent-apps:(\d+)(\S*)\s?(.*)$/.exec(line);
      if (match === null) return { ok: false, stdout: "" };
      const [, verb, index, key, value] = match;
      const tile = tiles[Number(index)];
      if (tile === undefined) return { ok: false, stdout: "" };
      if (verb === "Print") {
        if (key === "") return { ok: true, stdout: "Dict {}" };
        if (tile.url === null) return { ok: false, stdout: "" };
        return { ok: true, stdout: `${tile.url}\n` };
      }
      if (verb === "Set" && key?.endsWith("_CFURLString")) tile.url = value ?? "";
      if (verb === "Set" && key?.endsWith("file-label")) tile.label = value ?? "";
      if (verb === "Delete") tile.book = false;
    }
    return { ok: true, stdout: "" };
  };
  return {
    run,
    tiles,
    calls,
    imported: () => imported,
    dockRestarted: () => dockRestarted,
  };
}

describe("repairDockTilesAfterRename", () => {
  it("points the SpecWithCode tile at Persi.app and restarts the Dock", async () => {
    const dock = fakeDock([
      "file:///System/Applications/Mail.app/",
      null,
      "file:///Applications/SpecWithCode.app/",
    ]);
    const repaired = await repairDockTilesAfterRename({
      platform: "darwin",
      isPackaged: true,
      execPath: PERSI_EXEC,
      exists: () => false,
      run: dock.run,
      uid: 501,
    });
    expect(repaired).toEqual([2]);
    expect(dock.tiles[2]).toEqual({
      url: "file:///Applications/Persi.app/",
      label: "Persi",
      book: false,
    });
    expect(dock.tiles[0]?.url).toBe("file:///System/Applications/Mail.app/");
    expect(dock.tiles[0]?.book).toBe(true);
    expect(dock.imported()).toBe(true);
    expect(dock.dockRestarted()).toBe(true);
  });

  it("leaves the Dock alone when no tile names the old bundle", async () => {
    const dock = fakeDock(["file:///Applications/Persi.app/"]);
    const repaired = await repairDockTilesAfterRename({
      platform: "darwin",
      isPackaged: true,
      execPath: PERSI_EXEC,
      exists: () => false,
      run: dock.run,
    });
    expect(repaired).toEqual([]);
    expect(dock.imported()).toBe(false);
    expect(dock.dockRestarted()).toBe(false);
    // A clean Dock costs one read, not a pass over every tile.
    expect(dock.calls).toEqual(["/usr/bin/defaults read com.apple.dock persistent-apps"]);
  });

  it("leaves a tile on an old bundle that still exists: it is another copy", async () => {
    const dock = fakeDock(["file:///Applications/SpecWithCode.app/"]);
    const repaired = await repairDockTilesAfterRename({
      platform: "darwin",
      isPackaged: true,
      execPath: PERSI_EXEC,
      exists: () => true,
      run: dock.run,
    });
    expect(repaired).toEqual([]);
    expect(dock.calls).toEqual([]);
  });

  it("does nothing off macOS or in development", async () => {
    const dock = fakeDock(["file:///Applications/SpecWithCode.app/"]);
    for (const input of [
      { platform: "linux" as const, isPackaged: true },
      { platform: "darwin" as const, isPackaged: false },
    ]) {
      expect(
        await repairDockTilesAfterRename({
          ...input,
          execPath: PERSI_EXEC,
          exists: () => false,
          run: dock.run,
        }),
      ).toEqual([]);
    }
    expect(dock.calls).toEqual([]);
  });
});
