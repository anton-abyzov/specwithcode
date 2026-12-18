// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";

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
import { VoiceIntent } from "./voiceIntent.ts";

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

  it("leaves a browser tab or window to the site grammar, never an app called a new tab", () => {
    for (const text of [
      "open docs.rs in a new tab",
      "open docs.rs in a tab",
      "open docs.rs in a new Chrome tab",
      "open docs.rs in a new window",
    ]) {
      expect(parseFileRequest(text), text).toBeNull();
      expect(matchSite(text), text).not.toBeNull();
    }
  });

  it("takes an editor name as long as the open grammar's", () => {
    expect(parseFileRequest("open main.py in Visual Studio Code - Insiders")).toEqual({
      kind: "named",
      name: "main.py",
      app: "Visual Studio Code - Insiders",
      sure: true,
    });
    expect(parseFileRequest("open main.py in one two three four five six")).toBeNull();
  });

  it("leaves a second step after the app to the planner, as the open grammar does", () => {
    for (const text of [
      "open main.py in Cursor and run it",
      "open the main file in Cursor and save",
      "open docs.rs in Chrome and search",
      "open main.py in VS Code then run the tests",
      "open main.py in Cursor or Zed",
      "open the entry file in Cursor but not the tests",
      "open main.py in Cursor after the build",
      "open main.py in Cursor before lunch",
      "open main.py with Cursor to edit it",
      "open main.py in Cursor for review",
      "open main.py in Cursor from GitHub",
      "open main.py in Cursor about the bug",
    ])
      expect(parseFileRequest(text), text).toBeNull();
  });

  it("takes my, our and the before the editor's name", () => {
    expect(parseFileRequest("open main.py in my code editor")).toEqual({
      kind: "named",
      name: "main.py",
      app: "code editor",
      sure: true,
    });
    expect(parseFileRequest("open the main file in my code editor")).toEqual({
      kind: "entry",
      app: "code editor",
      sure: true,
    });
    expect(parseFileRequest("open utils.py in my code editor")).toEqual({
      kind: "named",
      name: "utils.py",
      app: "code editor",
      sure: false,
    });
    expect(parseFileRequest("open main.py in our editor")).toMatchObject({ app: "editor" });
    expect(parseFileRequest("open main.py in the editor")).toMatchObject({ app: "editor" });
    // A scope stays a scope.
    expect(parseFileRequest("open the main file in my project")).toEqual({
      kind: "entry",
      app: null,
      sure: true,
    });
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

  it("holds the partial file names and project words people say", () => {
    for (const text of [
      "Show me the file called main",
      "Show me the file named main dot",
      "Show me vite dot config",
      "Show me vite dot config dot",
      "Show me vite dot config dot t",
      "show me vite.config",
      "show me the file called vite.config",
      "open tailwind.config",
      "open vite.config.t",
      "Show me this project's",
      "Show me this project's main",
      "open the main.py file in",
      "open main dot py in my code",
      // A name before its extension: "show me tsconfig" may become "show me tsconfig dot json".
      "show me tsconfig",
      "show me the README",
      "please pull up package",
      "please show me",
      "can you show me",
    ])
      expect(mayBeFileRequest(text), text).toBe(true);
  });

  it("never holds a request that only starts like a file word", () => {
    for (const text of [
      "go to the start of this video",
      "show me the start of the meeting",
      "jump to the start of the track",
      "open the file in Finder and delete it",
      "open the file from John",
      "open the entry for today",
      "open the main in Safari and click login",
      "show me the file with Preview",
      "open the startup from yesterday",
      "open main.py in Cursor and run it",
      "go to amazon dot com",
      "go to bbc.co.uk",
      "show me my projects",
      "show me the main points of this article",
    ])
      expect(mayBeFileRequest(text), text).toBe(false);
  });

  it("never holds a place in the app in front after one bare word", () => {
    for (const text of [
      "show me settings",
      "show me notifications",
      "show me downloads",
      "show me bookmarks",
      "show me history",
      "show me the sidebar",
      "show me the console",
      "show me the menu",
      "show me the terminal",
      "show me the diff",
      "go to settings",
      "go to inbox",
      "go to the inbox",
      "go to the settings",
      "pull up settings",
      "jump to definition",
      "jump to references",
    ]) {
      expect(mayBeFileRequest(text), text).toBe(false);
      const voice = new VoiceIntent();
      voice.onPartial(1, 1, text, 10_000);
      expect(
        voice.onTick(15_000).map((action) => action.type),
        text,
      ).toContain("plan");
    }
    // A name before its extension is still held.
    for (const text of ["show me tsconfig", "show me README", "show me the README"])
      expect(mayBeFileRequest(text), text).toBe(true);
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

describe("speculative plans around file requests", () => {
  /** The user's phrases in the docs' file section, each also with "dot" for every dot in a name. */
  function documentedPhrases(): string[] {
    const doc = NodeFS.readFileSync(
      new URL("../../../../docs/user/computer-use.md", import.meta.url),
      "utf8",
    );
    const start = doc.indexOf("### Open a file of the project in front");
    const section = doc.slice(start, doc.indexOf("\n### ", start + 1));
    const quoted = [...section.matchAll(/“([^”]+)”/g)].map((m) => m[1]!.replace(/[.!?]+$/, ""));
    const phrases: string[] = [];
    let last = "";
    for (const phrase of quoted) {
      // "I found main.py and app.py. Which one?" is what Persi says, not a request, and "and run
      // it" is the second step that makes a request your model's.
      if (/^(?:I|and) /.test(phrase)) continue;
      // "in Vivaldi", "in the browser": the app slot of the request before it.
      const full = /^in /.test(phrase) ? `${last.replace(/ in .*$/, "")} ${phrase}` : phrase;
      if (/^(?:open|show)/i.test(full)) last = full;
      phrases.push(full, full.replace(/(\w)\.(\w)/g, "$1 dot $2"));
    }
    return [...new Set(phrases)];
  }

  it("never plans on any growing partial of a documented file request", () => {
    const phrases = documentedPhrases();
    // The docs still list the requests this table is about.
    expect(phrases).toEqual(
      expect.arrayContaining([
        "Open main.py",
        "Open main dot py",
        "Open the main file",
        "Open the entry file of this project",
        "Open main.py in Cursor",
        "Open main dot py in Cursor",
        "Open docs.rs in Vivaldi",
        "Open docs dot rs in the browser",
        "Open utils.py in Cursor",
        "Open utils.py in the editor",
        "the second one",
      ]),
    );
    for (const phrase of [
      ...phrases,
      "Show me the file called main dot py",
      "Open the file named vite dot config dot ts",
    ]) {
      const voice = new VoiceIntent();
      const words = phrase.split(" ");
      for (let n = 1; n <= words.length; n++) {
        const partial = words.slice(0, n).join(" ");
        voice.onPartial(1, n, partial, n * 10_000);
        expect(
          voice.onTick(n * 10_000 + 5_000).map((action) => action.type),
          partial,
        ).not.toContain("plan");
      }
    }
  });

  it("still plans on a pause in ordinary requests", () => {
    const ordinary = [
      "go to the start of this video",
      "show me the start of the meeting",
      "jump to the start of the track",
      "open the file in Finder and delete it",
      // "open the file from John" and "open the startup from yesterday" are held by the instant
      // grammar's app launch, not by files.
      "show me the file from John",
      "open the entry for today",
      "open the main in Safari and click login",
      "show me the file with Preview",
      "show me the startup from yesterday",
      "open the main menu and click Settings",
      "go to amazon.com and search for shoes",
      "scroll down to the comments section",
      "show me my unread emails",
      "reply to the last message",
      "find the download button on this page",
      "go to the settings page and turn on dark mode",
      "show me how to export this as a PDF",
      "close all the other tabs",
      "what does this error mean",
      "read me the first paragraph",
      "summarize this page for me",
      "add a new row to the table",
      "jump to the next chapter of the video",
      "show me the main points of this article",
      "show me my projects",
      "write a reply to this email",
      "explain this chart to me",
      "sort this table by date",
      "translate this paragraph into Spanish",
    ];
    expect(ordinary.length).toBeGreaterThanOrEqual(25);
    for (const text of ordinary) {
      const voice = new VoiceIntent();
      voice.onPartial(1, 1, text, 0);
      expect(
        voice.onTick(400).map((action) => action.type),
        text,
      ).toEqual(["plan"]);
    }
  });
});
