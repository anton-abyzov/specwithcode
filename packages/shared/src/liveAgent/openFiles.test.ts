import { describe, expect, it } from "vite-plus/test";

import { ENTRY_FILE_HOSTS, matchInstant, matchSite } from "./instantCommands.ts";
import {
  answerFile,
  ENTRY_FILES,
  manifestHints,
  mayBeFileRequest,
  parseFileRequest,
  pickEntry,
  titleParts,
} from "./openFiles.ts";

const vscode = { name: "Code", bundleId: "com.microsoft.VSCode" };
const chrome = { name: "Google Chrome", bundleId: "com.google.Chrome" };
const instant = (text: string, app = vscode) =>
  matchInstant(text, { pointer: null, frame: { width: 1280, height: 800 }, app, nowMs: 0 })
    ?.lines ?? null;

describe("parseFileRequest", () => {
  it.each([
    ["open main.py", { kind: "named", name: "main.py", app: null, sure: true }],
    ["Open main dot py.", { kind: "named", name: "main.py", app: null, sure: true }],
    ["open the main.py file", { kind: "named", name: "main.py", app: null, sure: true }],
    ["open index.ts", { kind: "named", name: "index.ts", app: null, sure: true }],
    ["open main.py in VS Code", { kind: "named", name: "main.py", app: "VS Code", sure: true }],
    ["open the main file", { kind: "entry", app: null, sure: true }],
    ["open the entry file of this project", { kind: "entry", app: null, sure: true }],
    ["open this project's entry point", { kind: "entry", app: null, sure: true }],
    ["open the main file in Cursor", { kind: "entry", app: "Cursor", sure: true }],
    // A country site ending: a file only with a code editor in front.
    ["open docs.rs", { kind: "named", name: "docs.rs", app: null, sure: false }],
  ])("%s", (text, expected) => {
    expect(parseFileRequest(text)).toEqual(expected);
  });

  it.each([
    "open linkedin.com",
    "open x.com",
    "open www.main.py",
    "open main.py and run it",
    "run main.py",
    "open main",
    "open the billing project",
  ])("%s is not a file request", (text) => {
    expect(parseFileRequest(text)).toBeNull();
  });

  it("stops reading source file names as web addresses, and keeps real sites", () => {
    // Before: "open index.ts" visited https://index.ts/ with no model call.
    for (const text of [
      "open index.ts",
      "open main.go",
      "open Program.cs",
      "open package.json",
      "open index.html",
      "open styles.css",
      "open App.vue",
    ]) {
      expect(parseFileRequest(text), text).toMatchObject({ kind: "named", sure: true });
      expect(matchSite(text), text).toBeNull();
      expect(instant(text)?.some((line) => line.startsWith("visit")) ?? false, text).toBe(false);
    }
    // Every entry name that ends like a country site is never read as one.
    const siteLike = ENTRY_FILES.map((path) =>
      path.slice(path.lastIndexOf("/") + 1).toLowerCase(),
    ).filter((name) => /\.(?:py|rs|md)$/.test(name) && !name.startsWith("_"));
    expect(new Set(siteLike)).toEqual(ENTRY_FILE_HOSTS);
    expect(matchSite("open main.py")).toBeNull();
    expect(instant("open linkedin.com", chrome)).toEqual(['visit "https://www.linkedin.com/"']);
    expect(instant("open x.com", chrome)).toEqual(['visit "https://x.com/"']);
    expect(instant("open docs.rs", chrome)).toEqual(['visit "https://docs.rs/"']);
  });

  it("keeps a site-like name unsure whatever app it names, so a browser pass-through is reachable", () => {
    // The instant grammar knows none of these browsers or verbs: the app decides on the desktop.
    for (const text of [
      "open docs.rs in Vivaldi",
      "open docs.rs in Brave Browser",
      "open docs.rs in the browser",
      "open up docs.rs in Chrome",
      "show me docs.rs in Chrome",
      "open utils.py in Cursor",
    ])
      expect(parseFileRequest(text), text).toMatchObject({ kind: "named", sure: false });
    // A real source file name stays a file, with or without an app.
    expect(parseFileRequest("open main.py in Chrome")).toMatchObject({ sure: true });
    expect(parseFileRequest("open the utils.py file in Vivaldi")).toMatchObject({ sure: true });
  });

  it("knows the start of a file request on partial speech", () => {
    for (const text of [
      "open the main",
      "open the entry",
      "show me main dot",
      "show me main.p",
      "jump to main.py",
      "open this project's main",
      "please open the file",
      "open main.py in",
      "open the main file in Visual",
      "open the entry file of this",
    ])
      expect(mayBeFileRequest(text), text).toBe(true);
    for (const text of [
      "open Notes.",
      "click the Search button",
      "scroll down a bit",
      "open Safari",
      "open the main menu and click Settings",
      "go to amazon.com and search for shoes",
      "go to amazon.com",
    ])
      expect(mayBeFileRequest(text), text).toBe(false);
  });
});

describe("answerFile", () => {
  it("takes a unique exact path before a base name or stem", () => {
    expect(answerFile("main.py", ["main.py", "src/main.py"])).toBe("main.py");
    expect(answerFile("src/main.py", ["main.py", "src/main.py"])).toBe("src/main.py");
    // A stem still names the one file it fits, and two fits are no answer.
    expect(answerFile("app", ["main.py", "app.py"])).toBe("app.py");
    expect(answerFile("main", ["main.py", "src/main.py"])).toBeNull();
  });
});

describe("entry files", () => {
  it("reads entry hints from manifests and refuses paths that leave the project", () => {
    expect(
      manifestHints({
        "package.json": JSON.stringify({
          main: "dist/index.js",
          module: "src/index.ts",
          bin: { a: "../x.js", b: "/etc/y.js", c: ".hidden/z.js" },
          scripts: { start: "node server.js" },
        }),
        "pyproject.toml": '[project.scripts]\nbilling = "billing.cli:main"\n',
        "Cargo.toml": '[[bin]]\nname = "tool"\npath = "src/bin/tool.rs"\n',
      }),
    ).toEqual([
      "src/index.ts",
      "server.js",
      "billing/cli.py",
      "src/billing/cli.py",
      "billing/cli/__main__.py",
      "src/billing/cli/__main__.py",
      "src/bin/tool.rs",
    ]);
    expect(manifestHints({ "package.json": "{not json" })).toEqual([]);
  });

  it("picks one entry, a tie, or none", () => {
    const has = (paths: string[]) => (path: string) => paths.includes(path);
    expect(pickEntry([], has(["src/main.rs"]))).toEqual({ kind: "one", path: "src/main.rs" });
    expect(pickEntry(["server.js"], has(["server.js", "index.js"]))).toEqual({
      kind: "one",
      path: "server.js",
    });
    expect(pickEntry([], has(["app.py", "main.py"]))).toEqual({
      kind: "tie",
      paths: ["main.py", "app.py"],
    });
    expect(pickEntry([], has(["README.md"]))).toEqual({ kind: "none" });
  });

  it("splits editor titles into the parts that may name a project", () => {
    expect(titleParts("● main.py — billing")).toEqual(["main.py", "billing"]);
    expect(titleParts("billing – main.py [~/code/billing]")).toEqual(["billing", "main.py"]);
  });
});
