import { parseOpenRequest } from "@specweave-studio/shared/liveAgent/openRequests";
import { describe, expect, it } from "vite-plus/test";

import {
  answerChoice,
  folderQuery,
  resolveOpen,
  withAnswer,
  type OpenLookup,
} from "./liveAgentOpen.ts";

/** A synthetic Mac: no real person's apps, projects or folders. */
const APPS = [
  { bundleId: "com.apple.Safari", names: ["Safari"], running: true },
  { bundleId: "com.microsoft.VSCode", names: ["Visual Studio Code", "Code"], running: true },
  {
    bundleId: "com.microsoft.VSCodeInsiders",
    names: ["Visual Studio Code - Insiders"],
    running: false,
  },
  { bundleId: "com.todesktop.230313mzl4w4u92", names: ["Cursor"], running: false },
  { bundleId: "com.apple.dt.Xcode", names: ["Xcode"], running: false },
  { bundleId: "com.apple.finder", names: ["Finder"], running: true },
  { bundleId: "com.apple.Terminal", names: ["Terminal"], running: false },
  { bundleId: "us.zoom.xos", names: ["zoom.us"], running: false },
];
const PROJECTS = [
  { name: "Billing", path: "/Users/someone/code/billing" },
  { name: "Billing API", path: "/Users/someone/code/billing-api" },
  { name: "Website", path: "/Users/someone/code/website" },
  { name: "Hidden", path: "/Users/someone/.hidden" },
];

function lookup(over: Partial<OpenLookup> = {}): OpenLookup & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    front: "com.apple.Safari",
    folderOpen: true,
    apps: async () => APPS,
    projects: async () => PROJECTS,
    folders: async (query) => {
      asked.push(query);
      return [{ name: "Invoices", path: "/Users/someone/Documents/Invoices" }];
    },
    ...over,
  };
}

async function plan(text: string, over: Partial<OpenLookup> = {}) {
  const request = parseOpenRequest(text);
  if (!request) return null;
  return resolveOpen(request, text, lookup(over));
}

describe("resolveOpen", () => {
  it("leaves an explicit Google Calendar request to the site path", async () => {
    const apps = async () => [{ bundleId: "com.apple.iCal", names: ["Calendar"], running: false }];
    expect(await plan("Open Google Calendar", { apps })).toMatchObject({ kind: "pass" });
  });

  it.each([
    "open the website project in VS Code",
    "open website in vs code",
    "open my website repo in Visual Studio Code",
    "open the website folder in code",
    "can you open the website project in VSCode please",
    "launch VS Code and open the website project",
    "open VS Code then the website repo",
  ])("opens a project in the editor named: %s", async (text) => {
    expect(await plan(text)).toMatchObject({
      kind: "run",
      steps: [
        {
          command: {
            verb: "openFolder",
            path: "/Users/someone/code/website",
            app: "com.microsoft.VSCode",
          },
          canonical: 'open folder "website" "Visual Studio Code"',
          denied: false,
        },
      ],
      resolved: { kind: "folder" },
    });
  });

  it("opens a project in the editor in front, else in Finder", async () => {
    const inEditor = await plan("open the website project", { front: "com.microsoft.VSCode" });
    expect(inEditor).toMatchObject({
      kind: "run",
      steps: [{ command: { verb: "openFolder", app: "com.microsoft.VSCode" } }],
    });
    const inFinder = await plan("open the website project");
    expect(inFinder).toMatchObject({
      kind: "run",
      steps: [{ command: { verb: "openFolder", app: null }, canonical: 'open folder "website"' }],
    });
  });

  it("asks about two projects that fit, and opens the one the answer names", async () => {
    const asked = await plan("open the billing project in Cursor");
    // "Billing" is exact: one winner, no question.
    expect(asked).toMatchObject({
      kind: "run",
      steps: [{ command: { path: "/Users/someone/code/billing" } }],
    });
    const request = parseOpenRequest("open the bill project in Cursor")!;
    const tie = await resolveOpen(request, "open the bill project in Cursor", lookup());
    expect(tie).toMatchObject({
      kind: "ask",
      end: "ambiguous",
      text: "I found Billing and Billing API. Which one?",
    });
    if (tie.kind !== "ask" || !tie.choice) throw new Error("no question");
    const choice = { ...tie.choice, at: 0 };
    for (const [answer, path] of [
      ["the second one", "/Users/someone/code/billing-api"],
      ["billing api", "/Users/someone/code/billing-api"],
      ["the first", "/Users/someone/code/billing"],
    ] as const) {
      const entry = answerChoice(answer, choice);
      expect(entry, answer).not.toBeNull();
      const again = await resolveOpen(
        choice.request,
        choice.text,
        lookup(),
        withAnswer(choice, entry!),
      );
      expect(again, answer).toMatchObject({
        kind: "run",
        steps: [{ command: { verb: "openFolder", path, app: "com.todesktop.230313mzl4w4u92" } }],
      });
    }
    expect(answerChoice("scroll down", choice)).toBeNull();
    expect(answerChoice("the fifth one", choice)).toBeNull();
  });

  it("searches folders on disk only when no project matches, by one word", async () => {
    const look = lookup();
    const request = parseOpenRequest("open the invoices folder")!;
    expect(await resolveOpen(request, "open the invoices folder", look)).toMatchObject({
      kind: "run",
      steps: [{ command: { path: "/Users/someone/Documents/Invoices", app: null } }],
    });
    expect(look.asked).toEqual(["invoices"]);
    expect(folderQuery("the billing api project")).toBe("billing");
    expect(folderQuery("x")).toBeNull();
  });

  it("never offers a hidden folder, a package or a path from the words", async () => {
    expect(await plan("open the hidden project")).toMatchObject({ kind: "ask", end: "not_found" });
    const bad = await plan("open the stuff folder", {
      folders: async () => [{ name: "Stuff.app", path: "/Applications/Stuff.app" }],
    });
    expect(bad).toMatchObject({ kind: "ask", end: "not_found" });
  });

  it("marks a terminal or a denied app, which the loop refuses", async () => {
    expect(await plan("open the website project in Terminal")).toMatchObject({
      kind: "run",
      steps: [{ denied: true }],
    });
  });

  it("leaves to the planner what it cannot settle", async () => {
    // A site, an app opened another way, an unknown name after switch to, no index, no folders.
    expect(await plan("open LinkedIn")).toEqual({ kind: "pass", resolved: { kind: "none" } });
    expect(await plan("open Zoom in Safari")).toEqual({ kind: "pass" });
    expect(await plan("switch to the plan")).toEqual({ kind: "pass", resolved: { kind: "none" } });
    expect(await plan("open VS Code", { apps: async () => null })).toEqual({ kind: "pass" });
    expect(await plan("open the website project", { folderOpen: false })).toEqual({ kind: "pass" });
  });

  it("prefers a named site to an app that only resembles the name (t80 replay)", async () => {
    const google = [
      ...APPS,
      { bundleId: "com.google.Chrome", names: ["Google Chrome"], running: false },
      { bundleId: "com.google.drivefs", names: ["Google Drive"], running: false },
    ];
    // "Open Google" tied Chrome and Drive by words: it is google.com.
    expect(await plan("Open Google.", { apps: async () => google })).toEqual({
      kind: "pass",
      resolved: { kind: "none" },
    });
    // An app's own name still wins over its site.
    expect(await plan("Open Google Chrome.", { apps: async () => google })).toMatchObject({
      kind: "run",
      steps: [{ command: { verb: "open", name: "com.google.Chrome" } }],
    });
  });

  it("never answers a page on the web with no such app", async () => {
    const pass = { kind: "pass", resolved: { kind: "none" } };
    const mac = [
      ...APPS,
      { bundleId: "com.apple.iWork.Pages", names: ["Pages"], running: false },
      { bundleId: "com.apple.MobileSMS", names: ["Messages"], running: false },
    ];
    const apps = async () => mac;
    // A known site with a page word the site grammar reads: the site.
    expect(await plan("open LinkedIn web page", { apps })).toEqual(pass);
    // Speech splits the name: never the folder "linked" opened in Pages, nor a question.
    const projects = async () => [{ name: "Linked", path: "/Users/someone/code/linked" }];
    expect(await plan("open linked in page", { apps, projects })).toEqual(pass);
    // A place at the site, split the same way, is never that folder opened in Messages.
    expect(await plan("open linked in messages", { apps, projects })).toEqual(pass);
    // A folder of another name opens in Pages as before.
    expect(await plan("open billing in Pages", { apps })).toMatchObject({
      kind: "run",
      steps: [{ command: { verb: "openFolder", app: "com.apple.iWork.Pages" } }],
    });
    // A page that is no known site, and a place at one, go to the planner, which can see.
    expect(await plan("open Lincoln page", { apps })).toEqual(pass);
    expect(await plan("open LinkedIn profile", { apps })).toEqual(pass);
    // A name with no web word is still an app this Mac lacks, answered at once.
    expect(await plan("open Lincoln", { apps })).toMatchObject({ kind: "ask", end: "not_found" });
    expect(await plan("open Google Earth", { apps })).toMatchObject({ kind: "ask" });
  });

  it("passes Persi GitHub repo requests to the site path while keeping local Persi repo opens", async () => {
    const pass = { kind: "pass", resolved: { kind: "none" } };
    const projects = async () => [
      ...PROJECTS,
      { name: "Persi", path: "/Users/someone/code/persi" },
      { name: "Releases", path: "/Users/someone/code/releases" },
    ];
    expect(await plan("Open Persi GitHub repo", { projects })).toEqual(pass);
    expect(await plan("Open the Persi repo on GitHub", { projects })).toEqual(pass);
    expect(await plan("Open Persi GitHub repo in Chrome", { projects })).toEqual(pass);
    expect(await plan("Open the Persi repo", { projects })).toMatchObject({
      kind: "run",
      steps: [{ command: { verb: "openFolder", path: "/Users/someone/code/persi", app: null } }],
    });
    expect(await plan("Open the releases folder", { projects })).toMatchObject({
      kind: "run",
      steps: [{ command: { verb: "openFolder", path: "/Users/someone/code/releases", app: null } }],
    });
    const literalProject = async () => [
      ...PROJECTS,
      { name: "Persi GitHub", path: "/Users/someone/code/persi-github" },
    ];
    expect(await plan("Open Persi GitHub repo", { projects: literalProject })).toMatchObject({
      kind: "run",
      steps: [
        { command: { verb: "openFolder", path: "/Users/someone/code/persi-github", app: null } },
      ],
    });
  });
});

it("overlaps index reads on a fast launch and keeps disk search lazy", async () => {
  let release!: (apps: typeof APPS) => void;
  const pending = new Promise<typeof APPS>((done) => {
    release = done;
  });
  const started: string[] = [];
  const result = plan("quickly open the website project in VS Code", {
    apps: () => {
      started.push("apps");
      return pending;
    },
    projects: async () => {
      started.push("projects");
      return PROJECTS;
    },
    folders: async () => {
      throw new Error("unexpected folder scan");
    },
  });
  expect(started).toEqual(["apps", "projects"]);
  release(APPS);
  expect(await result).toMatchObject({
    kind: "run",
    steps: [{ command: { verb: "openFolder", path: "/Users/someone/code/website" } }],
  });
});
