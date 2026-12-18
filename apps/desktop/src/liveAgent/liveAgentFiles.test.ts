import type { FolderEntry } from "@specweave-studio/shared/liveAgent/appNames";
import { parseFileRequest } from "@specweave-studio/shared/liveAgent/openFiles";
import { describe, expect, it } from "vite-plus/test";

import { answerChoice } from "./liveAgentOpen.ts";
import {
  namesEditor,
  NO_PROJECT_TEXT,
  resolveFileAnswer,
  resolveFileOpen,
  type FileKind,
  type FileLookup,
} from "./liveAgentFiles.ts";

/** A synthetic Mac: no real person's apps, projects or files. */
const HOME = "/Users/someone";
const VSCODE = { bundleId: "com.microsoft.VSCode", names: ["Visual Studio Code", "Code"] };
const APPS = [
  { ...VSCODE, running: true },
  { bundleId: "com.todesktop.230313mzl4w4u92", names: ["Cursor"], running: false },
  { bundleId: "com.apple.Safari", names: ["Safari"], running: true },
  { bundleId: "com.google.Chrome", names: ["Google Chrome", "Chrome"], running: false },
  { bundleId: "com.apple.Terminal", names: ["Terminal"], running: false },
];
const PROJECTS = [
  { name: "Billing", path: `${HOME}/code/billing` },
  { name: "Website", path: `${HOME}/code/website` },
];

/** A fake disk: paths to kinds, and the text of the manifests. Records every path it was asked. */
function disk(files: Record<string, FileKind | string>) {
  const asked: string[] = [];
  const kindOf = (value: FileKind | string | undefined): FileKind | null =>
    value === undefined
      ? null
      : value === "directory" || value === "other" || value === "file"
        ? value
        : "file";
  return {
    asked,
    fs: {
      kind: async (path: string) => {
        asked.push(path);
        return kindOf(files[path]);
      },
      read: async (path: string) => {
        asked.push(path);
        const value = files[path];
        return typeof value === "string" && kindOf(value) === "file" && value !== "file"
          ? value
          : null;
      },
    },
  };
}

function lookup(
  files: Record<string, FileKind | string>,
  over: Partial<FileLookup> = {},
): FileLookup & { asked: string[] } {
  const { asked, fs } = disk(files);
  return {
    asked,
    front: { bundleId: VSCODE.bundleId, name: "Code" },
    title: "main.py — billing",
    document: null,
    home: HOME,
    fileOpen: true,
    apps: async () => APPS,
    projects: async () => PROJECTS,
    fs,
    ...over,
  };
}

async function plan(text: string, files: Record<string, FileKind | string>, over = {}) {
  const request = parseFileRequest(text);
  if (!request) throw new Error(`not a file request: ${text}`);
  const look = lookup(files, over);
  return { plan: await resolveFileOpen(request, look), asked: look.asked };
}

const B = `${HOME}/code/billing`;

describe("resolveFileOpen", () => {
  it("opens the one clear entry file of the project in front, in the editor in front", async () => {
    const { plan: found } = await plan("open the main file", { [`${B}/main.py`]: "file" });
    expect(found).toEqual({
      kind: "run",
      step: {
        command: { verb: "openFile", path: `${B}/main.py`, app: "com.microsoft.VSCode" },
        canonical: 'open file "main.py" "Visual Studio Code"',
        denied: false,
        label: "Visual Studio Code",
      },
      resolved: { kind: "file" },
    });
    // A manifest's hint names the entry: package.json "main" beats the conventional names.
    const { plan: hinted } = await plan("open the entry file of this project", {
      [`${B}/package.json`]: JSON.stringify({ main: "lib/start.js" }),
      [`${B}/lib`]: "directory",
      [`${B}/lib/start.js`]: "file",
      [`${B}/index.js`]: "file",
    });
    expect(hinted).toMatchObject({ kind: "run", step: { command: { path: `${B}/lib/start.js` } } });
  });

  it("opens a named file that is there, and says plainly when it is not", async () => {
    const { plan: found } = await plan("open main.py", {
      [`${B}/src`]: "directory",
      [`${B}/src/main.py`]: "file",
    });
    expect(found).toMatchObject({ kind: "run", step: { command: { path: `${B}/src/main.py` } } });
    const { plan: missing } = await plan("open main.py", { [`${B}/app.py`]: "file" });
    expect(missing).toMatchObject({
      kind: "ask",
      text: "I didn't find main.py in Billing.",
      end: "not_found",
      choice: null,
    });
    const { plan: none } = await plan("open the main file", {});
    expect(none).toMatchObject({ kind: "ask", text: "I didn't find an entry file in Billing." });
  });

  it("asks once about a tie, and the answer opens the file after checking it again", async () => {
    const files = { [`${B}/main.py`]: "file", [`${B}/app.py`]: "file" } as const;
    const { plan: tie } = await plan("open the main file", files);
    expect(tie).toMatchObject({
      kind: "ask",
      text: "I found main.py and app.py. Which one?",
      end: "ambiguous",
    });
    if (tie.kind !== "ask" || !tie.choice) throw new Error("expected a question");
    const choice = { ...tie.choice, at: 0 };
    const second = answerChoice("the second one", choice) as FolderEntry | null;
    expect(answerChoice("app dot py", choice)).toEqual(second);
    expect(second).toMatchObject({ id: "app.py" });
    const opened = await resolveFileAnswer(choice, second!, lookup(files));
    expect(opened).toMatchObject({ kind: "run", step: { command: { path: `${B}/app.py` } } });
    // Another project in front by the time the answer comes: nothing opens.
    const moved = await resolveFileAnswer(
      choice,
      second!,
      lookup(files, { title: "index.ts — website" }),
    );
    expect(moved).toMatchObject({ kind: "ask", text: NO_PROJECT_TEXT });
  });

  it("never guesses between two projects, and needs a project it can name", async () => {
    // The title names two of Persi's projects.
    const two = await plan(
      "open main.py",
      { [`${B}/main.py`]: "file" },
      { title: "Billing — Website" },
    );
    expect(two.plan).toMatchObject({
      kind: "ask",
      text: "I can't tell if this window is Billing or Website, so I didn't open anything.",
    });
    // The document is in one project, the title names another.
    const split = await plan(
      "open main.py",
      { [`${B}/main.py`]: "file", [`${HOME}/code/website/.git`]: "directory" },
      { title: "main.py — billing", document: `${HOME}/code/website/src/app.ts` },
    );
    expect(split.plan).toMatchObject({ kind: "ask", end: "not_found" });
    expect(split.plan).not.toMatchObject({ kind: "run" });
    // No title or document names a project; a hidden folder never counts as one.
    for (const over of [
      { title: "Welcome" },
      { title: "", document: `${HOME}/.config/app/main.py` },
    ]) {
      const none = await plan("open main.py", { [`${B}/main.py`]: "file" }, over);
      expect(none.plan).toMatchObject({ kind: "ask", text: NO_PROJECT_TEXT });
    }
    // A browser in front has no project: a sure file request says so, a site-like one passes.
    const safari = { front: { bundleId: "com.apple.Safari", name: "Safari" } };
    expect((await plan("open the main file", {}, safari)).plan).toMatchObject({
      text: NO_PROJECT_TEXT,
    });
    expect((await plan("open docs.rs", {}, safari)).plan).toEqual({ kind: "pass" });
  });

  it("finds the project from the editor's document, up to its repository", async () => {
    const root = `${HOME}/work/tools`;
    const { plan: found } = await plan(
      "open the main file",
      { [`${root}/.git`]: "directory", [`${root}/main.go`]: "file" },
      { title: "", document: `${root}/internal/server/handler.go` },
    );
    expect(found).toMatchObject({ kind: "run", step: { command: { path: `${root}/main.go` } } });
  });

  it("checks only fixed paths, never follows a link, never leaves the project", async () => {
    const { plan: linked, asked } = await plan("open the main file", {
      [`${B}/main.py`]: "other",
      [`${B}/package.json`]: JSON.stringify({ main: "../website/index.js", bin: "/etc/x.js" }),
    });
    expect(linked).toMatchObject({ kind: "ask", text: "I didn't find an entry file in Billing." });
    expect(asked.every((path) => path.startsWith(`${B}/`))).toBe(true);
    // A linked src folder may lead anywhere: a file under it is never offered.
    const { plan: viaLink } = await plan("open main.py", {
      [`${B}/src`]: "other",
      [`${B}/src/main.py`]: "file",
    });
    expect(viaLink).toMatchObject({ kind: "ask", text: "I didn't find main.py in Billing." });
    const { plan: viaFolder } = await plan("open main.py", {
      [`${B}/src`]: "directory",
      [`${B}/src/main.py`]: "file",
    });
    expect(viaFolder).toMatchObject({
      kind: "run",
      step: { command: { path: `${B}/src/main.py` } },
    });
    expect(asked.length).toBeLessThanOrEqual(30);
  });

  it("opens only in a code editor and only with a helper that can", async () => {
    const terminal = await plan("open main.py in Terminal", { [`${B}/main.py`]: "file" });
    expect(terminal.plan).toMatchObject({
      kind: "ask",
      text: "I open files only in a code editor.",
    });
    const cursor = await plan("open main.py in Cursor", { [`${B}/main.py`]: "file" });
    expect(cursor.plan).toMatchObject({
      kind: "run",
      step: { command: { app: "com.todesktop.230313mzl4w4u92" } },
    });
    const old = await plan("open main.py", { [`${B}/main.py`]: "file" }, { fileOpen: false });
    expect(old.plan).toMatchObject({ kind: "ask", text: "This Mac can't open files by name yet." });
    expect(old.asked).toEqual([]);
  });

  it("with an editor in front, never turns a file name into a web address", async () => {
    const there = await plan("open docs.rs", { [`${B}/docs.rs`]: "file" });
    expect(there.plan).toMatchObject({ kind: "run", step: { command: { path: `${B}/docs.rs` } } });
    // "open server.py" with the file elsewhere in the project: a plain answer, never a site.
    for (const [text, said] of [
      ["open server.py", "I didn't find server.py in Billing."],
      ["open README.md", "I didn't find README.md in Billing."],
    ] as const)
      expect((await plan(text, {})).plan, text).toMatchObject({ kind: "ask", text: said });
    expect((await plan("open server.py", {}, { title: "Welcome" })).plan).toMatchObject({
      kind: "ask",
      text: NO_PROJECT_TEXT,
    });
    // A browser named by the person is the site grammar's.
    expect((await plan("open docs.rs in Chrome", {})).plan).toEqual({ kind: "pass" });
  });

  it("passes a site-like name with a browser the instant grammar does not list", async () => {
    const apps = async () => [
      ...APPS,
      { bundleId: "com.vivaldi.Vivaldi", names: ["Vivaldi"], running: false },
      { bundleId: "com.brave.Browser", names: ["Brave Browser"], running: false },
    ];
    const safari = { front: { bundleId: "com.apple.Safari", name: "Safari" } };
    for (const text of [
      "open docs.rs in Vivaldi",
      "open docs.rs in Brave Browser",
      "open docs.rs in the browser",
      "open up docs.rs in Chrome",
      "show me docs.rs in Chrome",
    ])
      for (const over of [{ apps }, { apps, ...safari }])
        expect((await plan(text, { [`${B}/docs.rs`]: "file" }, over)).plan, text).toEqual({
          kind: "pass",
        });
    // A code editor named makes it a file; a real source file name stays a file in an editor.
    expect(
      (await plan("open utils.py in Cursor", { [`${B}/utils.py`]: "file" }, { apps })).plan,
    ).toMatchObject({ kind: "run", step: { command: { path: `${B}/utils.py` } } });
    expect((await plan("open utils.py in Cursor", {}, { apps, ...safari })).plan).toMatchObject({
      kind: "ask",
      text: NO_PROJECT_TEXT,
    });
    expect((await plan("open main.py in Chrome", { [`${B}/main.py`]: "file" })).plan).toMatchObject(
      { kind: "ask", text: "I open files only in a code editor." },
    );
    expect((await plan("open utils.py in Terminal", {})).plan).toMatchObject({
      kind: "ask",
      text: "I open files only in a code editor.",
    });
  });

  it("takes the editor, a code editor or one of two editors as an editor, and two browsers as a browser", async () => {
    // VS Code and Cursor are both installed: "the editor" with no editor in front is a choice of two.
    const two = [
      { ...VSCODE, running: false },
      { bundleId: "com.todesktop.230313mzl4w4u92", names: ["Cursor"], running: false },
      {
        bundleId: "com.microsoft.VSCodeInsiders",
        names: ["Code Insiders", "Code"],
        running: false,
      },
      { bundleId: "com.apple.Safari", names: ["Safari"], running: true },
      { bundleId: "com.vivaldi.Vivaldi", names: ["Vivaldi Web"], running: false },
      { bundleId: "com.brave.Browser", names: ["Brave Web"], running: false },
    ];
    for (const app of ["editor", "the editor", "code editor", "my code editor", "IDE", "Code"])
      expect(namesEditor(app, two), app).toBe(true);
    for (const app of ["browser", "Web", "Safari", "Vivaldi Web", "Nothing Here"])
      expect(namesEditor(app, two), app).toBe(false);
    const apps = async () => two;
    const safari = { apps, front: { bundleId: "com.apple.Safari", name: "Safari" } };
    for (const text of [
      "open utils.py in the editor",
      "open utils.py in my code editor",
      "open utils.py in Code",
    ])
      expect((await plan(text, { [`${B}/utils.py`]: "file" }, safari)).plan, text).toMatchObject({
        kind: "ask",
        text: NO_PROJECT_TEXT,
      });
    // With VS Code in front, "the editor" is the one in front.
    expect(
      (await plan("open utils.py in the editor", { [`${B}/utils.py`]: "file" }, { apps })).plan,
    ).toMatchObject({
      kind: "run",
      step: { command: { path: `${B}/utils.py`, app: VSCODE.bundleId } },
    });
    // Two browsers of one name are a browser: the site grammar's, never a file.
    expect(
      (await plan("open docs.rs in Web", { [`${B}/docs.rs`]: "file" }, { apps })).plan,
    ).toEqual({
      kind: "pass",
    });
  });

  it("never offers a file under a skipped or system folder in another case", async () => {
    const { plan: found } = await plan("open the main file", {
      [`${B}/package.json`]: JSON.stringify({ main: "NODE_MODULES/pkg/index.js" }),
      [`${B}/NODE_MODULES`]: "directory",
      [`${B}/NODE_MODULES/pkg`]: "directory",
      [`${B}/NODE_MODULES/pkg/index.js`]: "file",
      [`${B}/library`]: "directory",
      [`${B}/library/main.py`]: "file",
    });
    expect(found).toMatchObject({ kind: "ask", text: "I didn't find an entry file in Billing." });
    const { plan: library } = await plan(
      "open main.py",
      { [`${HOME}/library/tool/main.py`]: "file", [`${HOME}/library/tool/.git`]: "directory" },
      { title: "", document: `${HOME}/library/tool/main.py` },
    );
    expect(library).toMatchObject({ kind: "ask", text: NO_PROJECT_TEXT });
  });

  it("names two projects of one name once", async () => {
    const projects = async () => [
      { name: "Billing", path: `${HOME}/code/billing` },
      { name: "billing", path: `${HOME}/work/billing` },
    ];
    const same = await plan("open main.py", { [`${B}/main.py`]: "file" }, { projects });
    expect(same.plan).toMatchObject({ kind: "ask", text: NO_PROJECT_TEXT });
    const three = await plan(
      "open main.py",
      { [`${B}/main.py`]: "file" },
      {
        title: "Billing — Website",
        projects: async () => [...PROJECTS, { name: "billing", path: `${HOME}/work/billing` }],
      },
    );
    expect(three.plan).toMatchObject({
      text: "I can't tell if this window is Billing or Website, so I didn't open anything.",
    });
  });

  it("names two projects only when it found two", async () => {
    // The title names Billing; the document is outside it and in no project.
    const one = await plan(
      "open main.py",
      { [`${B}/main.py`]: "file" },
      { title: "notes.md — billing", document: `${HOME}/Downloads/notes.md` },
    );
    expect(one.plan).toMatchObject({ kind: "ask", text: NO_PROJECT_TEXT });
  });
});
