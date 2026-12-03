import { DEFAULT_RESOLVED_KEYBINDINGS } from "@specweave-studio/shared/keybindings";
import type { SidebarProjectGroupMember } from "../../../sidebarProjectGrouping";
import { describe, expect, it } from "vite-plus/test";

import { resolveShortcutCommand, shortcutLabelForCommand } from "../../../keybindings";
import { reduceCommandPaletteUiState } from "../../CommandPalette.logic";
import { artifactMatchesType, artifactSubfolder } from "../../../studio/projectArtifacts";
import { parseProjectWorkspaceSearch } from "../../../studio/projectPaneThreads";
import { whiteboardEditorKey } from "./bridge";
import {
  asksForWhiteboard,
  newWhiteboardDestination,
  openWhiteboardDestination,
  whiteboardSearchTerms,
  whiteboardsInLibrary,
} from "./quickWhiteboard";
import { whiteboardCheckout } from "./whiteboardCheckout";
import { limitGroupItems, whiteboardBoardItems } from "./whiteboardPalette";

const press = (overrides: Record<string, unknown>) => ({
  key: "w",
  code: "KeyW",
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  ...overrides,
});
const command = (event: ReturnType<typeof press>, platform: string) =>
  resolveShortcutCommand(event as never, DEFAULT_RESOLVED_KEYBINDINGS, {
    platform,
    context: { terminalFocus: false },
  });

describe("whiteboard.new shortcut", () => {
  it("is Cmd+Option+W on a Mac and Ctrl+Alt+W on Windows and Linux", () => {
    expect(command(press({ metaKey: true, altKey: true, key: "∑" }), "MacIntel")).toBe(
      "whiteboard.new",
    );
    for (const platform of ["Win32", "Linux x86_64"]) {
      expect(command(press({ ctrlKey: true, altKey: true }), platform)).toBe("whiteboard.new");
      // Cmd+Shift+W and Ctrl+Shift+W stay the browser's (close the window).
      expect(command(press({ ctrlKey: true, shiftKey: true }), platform)).not.toBe(
        "whiteboard.new",
      );
    }
    expect(command(press({ ctrlKey: true, altKey: true }), "MacIntel")).toBeNull();
  });

  it("leaves AltGr typing alone where Ctrl+Alt+W types a character", () => {
    const altGr = press({
      ctrlKey: true,
      altKey: true,
      key: "|",
      getModifierState: (modifier: string) => modifier === "AltGraph",
    });
    expect(command(altGr, "Win32")).toBeNull();
  });

  it("is off while a terminal has focus", () => {
    expect(
      resolveShortcutCommand(
        press({ ctrlKey: true, altKey: true }) as never,
        DEFAULT_RESOLVED_KEYBINDINGS,
        { platform: "Linux x86_64", context: { terminalFocus: true } },
      ),
    ).not.toBe("whiteboard.new");
  });

  it("has a label for the palette and Settings", () => {
    expect(shortcutLabelForCommand(DEFAULT_RESOLVED_KEYBINDINGS, "whiteboard.new", "Win32")).toBe(
      "Ctrl+Alt+W",
    );
  });
});

describe("New whiteboard in the palette", () => {
  it("lists every project's entry only when the query asks for a whiteboard", () => {
    for (const query of ["whiteboard", "new white", "excalidraw", "> draw", "New diagram"])
      expect(asksForWhiteboard(query)).toBe(true);
    for (const query of ["", "d", "board", "settings", "atlas web", "add project"])
      expect(asksForWhiteboard(query)).toBe(false);
  });
});

describe("?new=whiteboard", () => {
  it("is kept on a project page, and nothing else is", () => {
    expect(parseProjectWorkspaceSearch({ new: "whiteboard" })).toEqual({ new: "whiteboard" });
    expect(parseProjectWorkspaceSearch({ new: "sheet" })).toEqual({});
    expect(parseProjectWorkspaceSearch({ new: ["whiteboard"] })).toEqual({});
  });
});

describe("?open=<path>", () => {
  it("keeps a project-relative whiteboard path and refuses any way out of the project", () => {
    const open = (value: unknown) => parseProjectWorkspaceSearch({ open: value }).open;
    expect(open(".specweave/artifacts/team/q4/checkout flow #2.excalidraw")).toBe(
      ".specweave/artifacts/team/q4/checkout flow #2.excalidraw",
    );
    for (const bad of [
      "/etc/x.excalidraw",
      "C:/Users/x.excalidraw",
      "..\\x.excalidraw",
      ".specweave/../x.excalidraw",
      "a//b.excalidraw",
      "notes.md",
      "",
      ["a.excalidraw"],
      "a\u0000.excalidraw",
    ]) {
      expect(open(bad)).toBeUndefined();
    }
  });

  it("drops a pending new-board request when it asks to open one", () => {
    const destination = openWhiteboardDestination(
      { projectKey: "p1", samePage: true, checkout: null },
      ".specweave/artifacts/a.excalidraw",
    );
    expect(destination.search({ new: "whiteboard", pane: "library" })).toEqual({
      pane: "library",
      open: ".specweave/artifacts/a.excalidraw",
    });
  });
});

describe("whiteboard destinations", () => {
  const previous = { checkout: "m1:a", thread: "t1", pane: "library", open: "x.excalidraw" };

  it("carry nothing from another project's page", () => {
    const other = { projectKey: "b", samePage: false, checkout: null };
    expect(newWhiteboardDestination(other).search(previous)).toEqual({ new: "whiteboard" });
    expect(openWhiteboardDestination(other, "a.excalidraw").search(previous)).toEqual({
      open: "a.excalidraw",
    });
  });

  it("keep the project's own page and name the copy the row came from", () => {
    const own = { projectKey: "a", samePage: true, checkout: "m4:a" };
    expect(openWhiteboardDestination(own, "a.excalidraw").search(previous)).toEqual({
      checkout: "m4:a",
      thread: "t1",
      pane: "library",
      open: "a.excalidraw",
    });
  });
});

describe("whiteboardCheckout", () => {
  const member = (environmentId: string, id: string) =>
    ({ environmentId, id, workspaceSettings: null }) as never as SidebarProjectGroupMember;
  const members = [member("m1", "a1"), member("m4", "a4")];
  const base = {
    members,
    page: null,
    thread: null,
    lastViewed: undefined,
    primaryEnvironmentId: "m1",
    unreachable: new Set<string>(),
  };

  it("is the copy the project's page shows", () => {
    expect(whiteboardCheckout({ ...base, page: { checkout: "m4:a4" } })?.id).toBe("a4");
    expect(whiteboardCheckout({ ...base, page: { checkout: null } })?.id).toBe("a1");
    expect(whiteboardCheckout({ ...base, page: { checkout: null }, lastViewed: "m4:a4" })?.id).toBe(
      "a4",
    );
    // A checkout this device cannot read leaves the page empty, never another copy's boards.
    expect(whiteboardCheckout({ ...base, page: { checkout: "m5:a5" } })).toBeUndefined();
    const linked = [
      {
        ...members[0]!,
        workspaceSettings: {
          logicalProject: { members: [{ environmentId: "m5", projectId: "a5" }] },
        },
      } as never as SidebarProjectGroupMember,
    ];
    expect(
      whiteboardCheckout({
        ...base,
        members: linked,
        page: { checkout: null },
        lastViewed: "m5:a5",
      }),
    ).toBeUndefined();
  });

  it("is the open thread's copy away from the page", () => {
    const thread = { environmentId: "m4", projectId: "a4" };
    expect(whiteboardCheckout({ ...base, thread })?.id).toBe("a4");
    expect(whiteboardCheckout({ ...base, thread, page: { checkout: "m1:a1" } })?.id).toBe("a1");
  });
});

describe("the project's whiteboards", () => {
  const library = {
    outputs: [
      { path: ".specweave/reports/r.md", byteLength: 1, modifiedAt: "2026-11-27T10:00:00Z" },
      {
        path: ".specweave/artifacts/old.excalidraw",
        byteLength: 1,
        modifiedAt: "2026-11-01T10:00:00Z",
      },
      {
        path: ".specweave/artifacts/team/q4/checkout-architecture.excalidraw",
        byteLength: 1,
        modifiedAt: "2026-11-26T16:00:00Z",
      },
      { path: "docs/flow.excalidraw", byteLength: 1, modifiedAt: "2026-11-20T10:00:00Z" },
    ].map((output) => ({ ...output, increment: null })),
  } as never;

  it("are the snapshot's .excalidraw files, newest first, with their folder", () => {
    expect(whiteboardsInLibrary(library).map((board) => [board.name, board.folder])).toEqual([
      ["checkout-architecture.excalidraw", "team/q4"],
      ["flow.excalidraw", "docs"],
      ["old.excalidraw", null],
    ]);
    // Older servers send no outputs.
    expect(whiteboardsInLibrary({} as never)).toEqual([]);
    expect(whiteboardsInLibrary(null)).toEqual([]);
  });

  it("are found by words of their name and folder", () => {
    const [board] = whiteboardsInLibrary(library);
    const terms = whiteboardSearchTerms(board!).join(" ");
    for (const word of ["checkout architecture", "team q4", "whiteboard", "excalidraw"]) {
      expect(terms).toContain(word);
    }
  });

  it("become palette rows that open the board, named without the extension", async () => {
    const opened: string[] = [];
    const items = whiteboardBoardItems({
      projectKey: "p1",
      projectName: "Atlas web",
      boards: whiteboardsInLibrary(library),
      icon: null,
      openBoard: async (path) => {
        opened.push(path);
      },
    });
    expect(items.map((item) => [item.title, item.description])).toEqual([
      ["checkout-architecture", "team/q4 · Atlas web"],
      ["flow", "docs · Atlas web"],
      ["old", "Atlas web"],
    ]);
    await items[0]!.run();
    expect(opened).toEqual([".specweave/artifacts/team/q4/checkout-architecture.excalidraw"]);
    expect(
      limitGroupItems([{ value: "w", label: "W", items }], "w", 2)[0]!.items.map(
        (item) => item.title,
      ),
    ).toEqual(["checkout-architecture", "flow"]);
  });

  it("have their own Type filter in the Library", () => {
    const board = { kind: "whiteboard" } as never;
    expect(artifactMatchesType("whiteboards", board)).toBe(true);
    expect(artifactMatchesType("documents", board)).toBe(false);
  });

  it("open the palette on the Whiteboards picker", () => {
    expect(
      reduceCommandPaletteUiState(
        { open: false, mode: "command", openIntent: null },
        { _tag: "OpenWhiteboards" },
      ),
    ).toEqual({ open: true, mode: "command", openIntent: { kind: "whiteboards" } });
  });
});

describe("keys handed to the editor from outside its frame", () => {
  const editorKey = (event: ReturnType<typeof press>) => whiteboardEditorKey(event, "Win32");
  it("are undo, redo and select all, with Cmd on a Mac or Ctrl elsewhere", () => {
    for (const mod of [{ metaKey: true }, { ctrlKey: true }]) {
      expect(editorKey(press({ ...mod, key: "z" }))).not.toBeNull();
      expect(editorKey(press({ ...mod, key: "Z", shiftKey: true }))).not.toBeNull();
      expect(editorKey(press({ ...mod, key: "y" }))).not.toBeNull();
      expect(editorKey(press({ ...mod, key: "a" }))).not.toBeNull();
      expect(editorKey(press({ ...mod, key: "w" }))).toBeNull();
      expect(editorKey(press({ ...mod, altKey: true, key: "z" }))).toBeNull();
    }
    expect(editorKey(press({ key: "z" }))).toBeNull();
  });

  it("carry the modifier the editor reads on the platform", () => {
    for (const mod of [{ metaKey: true }, { ctrlKey: true }]) {
      const redo = press({ ...mod, key: "y", code: "KeyY" });
      expect(whiteboardEditorKey(redo, "MacIntel")).toMatchObject({
        key: "y",
        metaKey: true,
        ctrlKey: false,
      });
      expect(whiteboardEditorKey(redo, "Win32")).toMatchObject({
        key: "y",
        metaKey: false,
        ctrlKey: true,
      });
    }
  });

  it("come from the physical key on a layout without Latin letters, as Latin keys", () => {
    const russian = (key: string, code: string, shiftKey = false) =>
      editorKey(press({ ctrlKey: true, key, code, shiftKey }));
    expect(russian("я", "KeyZ")).toMatchObject({ key: "z", code: "KeyZ", ctrlKey: true });
    expect(russian("Я", "KeyZ", true)).toMatchObject({ key: "Z", shiftKey: true });
    expect(russian("ф", "KeyA")).toMatchObject({ key: "a" });
    expect(russian("н", "KeyY")).toMatchObject({ key: "y" });
    expect(russian("ц", "KeyW")).toBeNull();
    // A Latin layout decides by its own letter, not by the position.
    expect(editorKey(press({ ctrlKey: true, key: "q", code: "KeyA" }))).toBeNull();
    expect(editorKey(press({ ctrlKey: true, key: "a", code: "KeyQ" }))).not.toBeNull();
  });
});

describe("artifactSubfolder", () => {
  it("names the folder below the artifacts folder", () => {
    expect(artifactSubfolder({ path: ".specweave/artifacts/team/q4/flow.excalidraw" })).toBe(
      "team/q4",
    );
    expect(artifactSubfolder({ path: ".specweave/artifacts/flow.excalidraw" })).toBeNull();
    expect(artifactSubfolder({ path: ".specweave/reports/run/flow.excalidraw" })).toBeNull();
    expect(artifactSubfolder({ path: null })).toBeNull();
  });
});
