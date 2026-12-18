import { speedInstruction } from "./instantCommands.ts";
import { describe, expect, it } from "vite-plus/test";

import {
  editDistance,
  isFolderEditor,
  matchApp,
  matchFolder,
  nameReply,
  type AppEntry,
  type FolderEntry,
} from "./appNames.ts";
import { LineParser, formatCommand, historyLine, parseCommandLine } from "./commandLines.ts";
import fixtures from "./fixtures.json" with { type: "json" };
import { parseOpenRequest } from "./openRequests.ts";
import {
  TurnProgress,
  outcomeKey,
  refusalCode,
  refusalDetail,
  stopText,
  deniedText,
  LIVE_AGENT_HARD_TURNS,
  type RefusalDetail,
} from "./progress.ts";
import {
  encodeHelperMessage,
  encodeRequest,
  isFolderPath,
  parseHelperMessage,
  parseHelperRequest,
  parseProjectsResponse,
  parseTurnRequest,
  readAgentCommand,
} from "./protocol.ts";
import { assessCommand, type SafetyContext } from "./safetyRules.ts";

const app = (bundleId: string, names: string[], running = false): AppEntry => ({
  bundleId,
  names,
  running,
});

/** A Mac like the one in the report: names as the helper's index gives them. */
const INDEX: AppEntry[] = [
  app("com.microsoft.VSCode", ["Visual Studio Code", "Code"], true),
  app("com.google.Chrome", ["Google Chrome"]),
  app("us.zoom.xos", ["zoom.us"]),
  app("com.microsoft.Word", ["Microsoft Word"]),
  app("com.microsoft.Excel", ["Microsoft Excel"]),
  app("com.microsoft.teams2", ["Microsoft Teams"]),
  app("com.apple.MobileSMS", ["Messages"]),
  app("com.apple.systempreferences", ["System Settings"]),
  app("com.apple.Safari", ["Safari"]),
  app("com.apple.Notes", ["Notes"]),
  app("com.apple.Music", ["Music"]),
  app("com.apple.QuickTimePlayerX", ["QuickTime Player"]),
  app("com.spotify.client", ["Spotify"]),
  app("com.tinyspeck.slackmacgap", ["Slack"]),
  app("com.todesktop.230313mzl4w4u92", ["Cursor"]),
  app("com.apple.dt.Xcode", ["Xcode"]),
  app("com.apple.finder", ["Finder"]),
  app("com.apple.Terminal", ["Terminal"]),
  app("com.figma.Desktop", ["Figma"]),
  app("com.apple.iWork.Pages", ["Pages"]),
  app("com.apple.iWork.Numbers", ["Numbers"]),
];

const opened = (query: string) => {
  const match = matchApp(query, INDEX);
  return match.kind === "one" ? match.entry.bundleId : match.kind;
};

describe("finding an app by the name people use", () => {
  it.each([
    ["Visual Studio Code", "com.microsoft.VSCode"],
    ["visual studio code", "com.microsoft.VSCode"],
    ["Code", "com.microsoft.VSCode"],
    ["VS Code", "com.microsoft.VSCode"],
    ["VSCode", "com.microsoft.VSCode"],
    ["vs code app", "com.microsoft.VSCode"],
    ["the VS Code application", "com.microsoft.VSCode"],
    ["visual studio", "com.microsoft.VSCode"],
    ["Visual Studio Code.app", "com.microsoft.VSCode"],
    ["com.microsoft.VSCode", "com.microsoft.VSCode"],
    ["Chrome", "com.google.Chrome"],
    ["google chrome", "com.google.Chrome"],
    ["Zoom", "us.zoom.xos"],
    ["zoom.us", "us.zoom.xos"],
    ["Word", "com.microsoft.Word"],
    ["Excel", "com.microsoft.Excel"],
    ["Teams", "com.microsoft.teams2"],
    ["iMessage", "com.apple.MobileSMS"],
    ["Messages", "com.apple.MobileSMS"],
    ["System Preferences", "com.apple.systempreferences"],
    ["system settings", "com.apple.systempreferences"],
    ["QuickTime", "com.apple.QuickTimePlayerX"],
    ["x code", "com.apple.dt.Xcode"],
    ["safary", "com.apple.Safari"],
    ["spotifi", "com.spotify.client"],
    ["slak", "com.tinyspeck.slackmacgap"],
    ["Figmma", "com.figma.Desktop"],
    ["Cursor", "com.todesktop.230313mzl4w4u92"],
  ])("%s opens %s", (query, bundleId) => {
    expect(opened(query)).toBe(bundleId);
  });

  it("prefers a Mac app over a matching virtual-machine shortcut without hiding unique shortcuts", () => {
    const apple = { ...app("com.apple.iCal", ["Calendar"]), place: "system" } as const;
    const proxy = app("com.parallels.winapp.calendar", ["Calendar"], true);
    const byFolder = {
      ...app("org.windows.calendar", ["Calendar"], true),
      place: "proxy",
    } as const;
    for (const shortcut of [proxy, byFolder]) {
      for (const entries of [
        [shortcut, apple],
        [apple, shortcut],
      ]) {
        expect(matchApp("Apple Calendar", entries)).toMatchObject({ kind: "one", entry: apple });
        expect(matchApp("Calendar", entries)).toMatchObject({
          kind: "one",
          entry: apple,
          tier: "exact",
        });
      }
      expect(matchApp("Calendar", [shortcut])).toMatchObject({ kind: "one", entry: shortcut });
    }
    const active = app("org.local.calendar", ["Calendar"], true);
    expect(matchApp("Calendar", [apple, active])).toMatchObject({ kind: "one", entry: active });
    const tie = matchApp("Calendar", [
      active,
      proxy,
      app("org.other.calendar", ["Calendar"], true),
    ]);
    expect(tie.kind).toBe("choose");
    if (tie.kind === "choose") {
      expect(tie.entries).toHaveLength(2);
      expect(nameReply("app", "Calendar", tie)).toContain("first or second");
    }
  });

  it("asks once, by name, when two apps fit as well", () => {
    const index = [
      ...INDEX,
      app("com.microsoft.VSCodeInsiders", ["Visual Studio Code - Insiders", "Code - Insiders"]),
    ];
    // The alias names a preferred app: that is a rule, not a tie.
    expect(matchApp("VS Code", index)).toMatchObject({ kind: "one", tier: "alias" });
    const tie = matchApp("visual studio", index);
    expect(tie.kind).toBe("choose");
    if (tie.kind !== "choose") return;
    expect(tie.entries.map((e) => e.bundleId)).toEqual([
      "com.microsoft.VSCode",
      "com.microsoft.VSCodeInsiders",
    ]);
    expect(nameReply("app", "visual studio", tie)).toBe(
      "I found Visual Studio Code and Visual Studio Code - Insiders. Which one?",
    );
  });

  it("never guesses on a spelling tie or a short word", () => {
    const index = [app("a.one", ["Matter"]), app("a.two", ["Mutter"])];
    expect(matchApp("Metter", index).kind).toBe("choose");
    // Four letters and up may carry one error; shorter words must be exact.
    expect(opened("Nots")).toBe("com.apple.Notes");
    expect(matchApp("Nte", INDEX).kind).toBe("none");
    expect(matchApp("zz", INDEX).kind).toBe("none");
  });

  it("never respells a name into an app with another first sound or another known app", () => {
    // A Mac without Xcode, Word, 1Password or Gmail as apps (t80 replay findings).
    const index = [
      app("com.microsoft.VSCode", ["Visual Studio Code", "Code"]),
      app("org.example.work", ["Work"]),
      app("com.apple.Passwords", ["Passwords"]),
      app("com.apple.mail", ["Mail"]),
      app("com.google.Chrome", ["Google Chrome", "Chrome"]),
    ];
    for (const name of ["Xcode", "x code", "Word", "1Password", "Gmail"])
      expect(matchApp(name, index).kind, name).toBe("none");
    // Nor offered as a neighbour: "Word" is Microsoft Word, not "Work".
    expect(matchApp("Word", index)).toEqual({ kind: "none", nearest: [] });
    // The same first sound still forgives a hearing error; "c" and "k" sound alike.
    expect(matchApp("crome", index)).toMatchObject({ kind: "one", tier: "spelling" });
    expect(matchApp("kode", index)).toMatchObject({ kind: "one" });
  });

  it("reads spoken forms: a dot, a trailing browser, and an installer beside its app", () => {
    const index = [
      app("us.zoom.xos", ["zoom.us"]),
      app("com.google.Chrome", ["Google Chrome"]),
      app("com.spotify.client", ["Spotify"]),
      app("com.spotify.installer", ["Install Spotify"]),
    ];
    expect(matchApp("zoom dot us", index)).toMatchObject({ kind: "one", tier: "exact" });
    expect(matchApp("Chrome browser", index)).toMatchObject({ kind: "one" });
    expect(matchApp("spotifi", index)).toMatchObject({
      kind: "one",
      entry: { bundleId: "com.spotify.client" },
    });
    // Only an installer: it is still found.
    expect(matchApp("Install Spotify", [index[3]!])).toMatchObject({ kind: "one" });
  });

  it("says plainly when nothing is installed under that name, with the nearest names", () => {
    const none = matchApp("Photoshop", INDEX);
    expect(none.kind).toBe("none");
    if (none.kind !== "none") return;
    expect(nameReply("app", "Photoshop", none)).toBe(
      "I couldn't find an app called Photoshop on this Mac.",
    );
    const near = matchApp("Spotlightify", INDEX);
    if (near.kind === "none" && near.nearest.length > 0)
      expect(nameReply("app", "Spotlightify", near)).toMatch(
        /^I couldn't find an app called Spotlightify\. The closest/,
      );
  });

  it("matches a denied app so its own refusal can be said, and reads names back safely", () => {
    expect(opened("Terminal")).toBe("com.apple.Terminal");
    const tie = matchApp("x", [app("a.b", ['Evil"\nApp']), app("a.c", ["Evil App 2"])]);
    expect(tie.kind).toBe("none");
    const choose = matchApp("evil", [app("a.b", ["Evil‮App"]), app("a.c", ["Evil Two"])]);
    if (choose.kind === "choose") expect(nameReply("app", "evil", choose)).not.toMatch(/‮/);
  });

  it("offers only real neighbours as the closest names, never the running apps (t80 review)", () => {
    // Running apps sort first among equals; a long unknown name once listed them all.
    const index = [
      app("com.openai.chat", ["ChatGPT"], true),
      app("com.anthropic.claudefordesktop", ["Claude"], true),
      app("com.google.Chrome", ["Google Chrome"], true),
      app("us.zoom.xos", ["zoom.us"]),
      app("com.apple.ScriptEditor2", ["Script Editor"]),
      ...INDEX.filter((entry) => !["com.google.Chrome", "us.zoom.xos"].includes(entry.bundleId)),
    ];
    for (const query of ["Microsoft Word Online", "Keychain Access", "Blorptastic"]) {
      const match = matchApp(query, index);
      expect(match.kind === "none" ? match.nearest : match, query).toEqual([]);
    }
    // "zoom meeting": the first word is an app's name, so that app is the closest.
    const zoom = matchApp("zoom meeting", index);
    expect(zoom.kind === "none" ? zoom.nearest.map((e) => e.bundleId) : zoom).toEqual([
      "us.zoom.xos",
    ]);
    const none = matchApp("Blorptastic", index);
    if (none.kind === "none")
      expect(nameReply("app", "Blorptastic", none)).toBe(
        "I couldn't find an app called Blorptastic on this Mac.",
      );
    // A real slip past the match limit still names its neighbour.
    const near = matchApp("Spotfyxx", index);
    expect(near.kind === "none" ? near.nearest.map((e) => e.bundleId) : near).toEqual([
      "com.spotify.client",
    ]);
  });

  it("reads the words as said before dropping edge words (t80 review)", () => {
    const index = [
      app("com.apple.findmy", ["FindMy", "Find My"]),
      app("com.apple.finder", ["Finder"]),
      app("net.whatsapp.WhatsApp", ["WhatsApp"]),
      app("com.apple.Maps", ["Maps"]),
      app("com.apple.MobileSMS", ["Messages"]),
      app("com.anthropic.claudefordesktop", ["Claude"]),
      app("com.todesktop.230313mzl4w4u92", ["Cursor"]),
      app("com.microsoft.VSCode", ["Visual Studio Code", "Code"]),
      app("com.openai.chat", ["ChatGPT"]),
    ];
    for (const [query, bundleId] of [
      ["Find My", "com.apple.findmy"],
      ["find my", "com.apple.findmy"],
      ["what's app", "net.whatsapp.WhatsApp"],
      ["whats app", "net.whatsapp.WhatsApp"],
      ["Apple Maps", "com.apple.Maps"],
      ["text messages", "com.apple.MobileSMS"],
      ["cloud", "com.anthropic.claudefordesktop"],
      ["clawed", "com.anthropic.claudefordesktop"],
      ["courser", "com.todesktop.230313mzl4w4u92"],
      ["VS", "com.microsoft.VSCode"],
      ["chat GPT", "com.openai.chat"],
      ["chat g p t", "com.openai.chat"],
    ] as const)
      expect(matchApp(query, index), query).toMatchObject({ kind: "one", entry: { bundleId } });
  });

  it("opens a browser or an editor said as a kind, never by a shared word (t80 review)", () => {
    const index = [
      app("com.apple.ScriptEditor2", ["Script Editor"]),
      app("com.apple.Safari", ["Safari"]),
      app("com.google.Chrome", ["Google Chrome"], true),
      app("com.microsoft.VSCode", ["Visual Studio Code", "Code"]),
      app("com.todesktop.230313mzl4w4u92", ["Cursor"]),
    ];
    // One browser runs: that one. The editor in front wins; else two editors are a question.
    expect(matchApp("the browser", index)).toMatchObject({
      kind: "one",
      entry: { bundleId: "com.google.Chrome" },
    });
    expect(matchApp("my web browser", index)).toMatchObject({ kind: "one" });
    expect(matchApp("editor", index, "com.todesktop.230313mzl4w4u92")).toMatchObject({
      kind: "one",
      entry: { bundleId: "com.todesktop.230313mzl4w4u92" },
    });
    const ask = matchApp("my code editor", index);
    expect(ask.kind).toBe("choose");
    if (ask.kind === "choose")
      expect(ask.entries.map((e) => e.bundleId)).not.toContain("com.apple.ScriptEditor2");
    // An app named only by the kind is still opened by that name.
    expect(matchApp("editor", [app("org.example.editor", ["Editor"])])).toMatchObject({
      kind: "one",
      tier: "exact",
    });
    const none = matchApp("browser", [app("com.apple.ScriptEditor2", ["Script Editor"])]);
    expect(none.kind).toBe("none");
    if (none.kind === "none")
      expect(nameReply("app", "browser", none)).toBe("I couldn't find a browser on this Mac.");
  });

  it("counts spelling errors the usual way", () => {
    expect(editDistance("slak", "slack")).toBe(1);
    expect(editDistance("teh", "the")).toBe(1);
    expect(editDistance("abc", "xyz", 1)).toBe(2);
  });
});

describe("finding a project or folder", () => {
  const entries: FolderEntry[] = [
    { id: "p1", name: "billing-service", source: "project" },
    { id: "p2", name: "website", source: "project" },
    { id: "f1", name: "billing", source: "folder" },
    { id: "f2", name: "Invoices 2026", source: "folder" },
    { id: "f3", name: "invoice-tool", source: "folder" },
  ];
  it("tries Persi's projects first, then folders", () => {
    expect(matchFolder("billing", entries)).toMatchObject({ kind: "one", entry: { id: "p1" } });
    expect(matchFolder("my website repo", entries)).toMatchObject({
      kind: "one",
      entry: { id: "p2" },
    });
    expect(matchFolder("invoices 2026", entries)).toMatchObject({
      kind: "one",
      entry: { id: "f2" },
    });
    expect(matchFolder("invoice", entries).kind).toBe("choose");
    expect(matchFolder("payroll", entries).kind).toBe("none");
  });

  it("knows which apps open a folder as a project", () => {
    expect(isFolderEditor("com.microsoft.VSCode")).toBe(true);
    expect(isFolderEditor("com.jetbrains.WebStorm")).toBe(true);
    expect(isFolderEditor("com.apple.Safari")).toBe(false);
  });
});

describe("plain open requests run with no model", () => {
  it.each([
    ["open VS Code", [{ kind: "app", name: "VS Code" }], true],
    ["Open Visual Studio Code.", [{ kind: "app", name: "Visual Studio Code" }], true],
    ["can you open zoom please", [{ kind: "app", name: "zoom" }], true],
    ["Can you open Zoom?", [{ kind: "app", name: "Zoom" }], true],
    ["Hey Persi, launch Chrome", [{ kind: "app", name: "Chrome" }], true],
    ["please switch to Slack", [{ kind: "app", name: "Slack" }], false],
    ["bring up Messages for me", [{ kind: "app", name: "Messages" }], false],
    ["go to Xcode", [{ kind: "app", name: "Xcode" }], false],
    // The matcher drops a trailing "app" unless it is part of the name ("what's app").
    ["open up the Notes app", [{ kind: "app", name: "Notes app" }], true],
    [
      "open the billing project in VS Code",
      [{ kind: "folder", name: "billing", app: "VS Code", noun: true }],
      true,
    ],
    [
      "open my website repo in Cursor",
      [{ kind: "folder", name: "website", app: "Cursor", noun: true }],
      true,
    ],
    [
      "open the project called billing",
      [{ kind: "folder", name: "billing", app: null, noun: true }],
      true,
    ],
    [
      "open billing in Cursor",
      [{ kind: "folder", name: "billing", app: "Cursor", noun: false }],
      true,
    ],
    [
      "open VS Code and open the billing project",
      [
        { kind: "app", name: "VS Code" },
        { kind: "folder", name: "billing", app: "VS Code", noun: true },
      ],
      true,
    ],
    [
      "launch Cursor then my website repo",
      [
        { kind: "app", name: "Cursor" },
        { kind: "folder", name: "website", app: "Cursor", noun: true },
      ],
      true,
    ],
    [
      "open Notes and Safari",
      [
        { kind: "app", name: "Notes" },
        { kind: "app", name: "Safari" },
      ],
      true,
    ],
    // How speech writes it (t80 replay): hesitations and courtesy between commas.
    ["Um, open, uh, VS Code.", [{ kind: "app", name: "VS Code" }], true],
    ["Open Visual Studio Code, please.", [{ kind: "app", name: "Visual Studio Code" }], true],
    ["Could you please open Zoom now? Thanks.", [{ kind: "app", name: "Zoom" }], true],
    ["Okay so open Notes.", [{ kind: "app", name: "Notes" }], true],
    // t80 review: more of how people say it.
    [
      "Open Chrome. Open Zoom.",
      [
        { kind: "app", name: "Chrome" },
        { kind: "app", name: "Zoom" },
      ],
      true,
    ],
    ["Open V.S. Code.", [{ kind: "app", name: "VS Code" }], true],
    ["Hey, open VS Code", [{ kind: "app", name: "VS Code" }], true],
    ["Open the, uh, Chrome", [{ kind: "app", name: "Chrome" }], true],
    ["Open... Chrome", [{ kind: "app", name: "Chrome" }], true],
    ["Open chat GPT", [{ kind: "app", name: "chat GPT" }], true],
    ["Open chat g p t", [{ kind: "app", name: "chat g p t" }], true],
    ["Open my email", [{ kind: "app", name: "email" }], true],
    ["Open Find My", [{ kind: "app", name: "Find My" }], true],
    ["Open what's app", [{ kind: "app", name: "what's app" }], true],
    ["open zoom.us", [{ kind: "app", name: "zoom.us" }], true],
  ])("%s", (text, steps, strict) => {
    expect(parseOpenRequest(text)).toEqual({ steps, strict });
  });

  it("never reads a chess opening or a place as an app name (t98)", () => {
    for (const text of [
      "open with e4",
      "Open with the queen's gambit",
      "open on the left",
      "open in a new tab",
    ])
      expect(parseOpenRequest(text), text).toBeNull();
    expect(parseOpenRequest("open Notes")).toMatchObject({
      steps: [{ kind: "app", name: "Notes" }],
    });
  });

  it("opens an app with run only by its own name (t80 review)", () => {
    expect(parseOpenRequest("Run VS Code")).toEqual({
      steps: [{ kind: "app", name: "VS Code" }],
      strict: false,
      exact: true,
    });
    for (const text of [
      "run the tests in VS Code",
      "run tests and lint",
      "run the billing project",
    ])
      expect(parseOpenRequest(text), text).toBeNull();
  });

  it.each([
    "open the file report.pdf",
    "open Zoom and call Anna",
    "open a new tab",
    "open it",
    "open settings",
    "open the menu",
    "what does open mean?",
    'open "VS Code"',
    "open VS Code, then type hello",
    "scroll down",
    "start over",
    "open the billing project and delete it",
    "open billing project files",
    "Open Zoom, then call Anna.",
    "Open LinkedIn and show my notifications.",
    "Open the billing project in VS Code and run the tests.",
    "Um, open Notes, and delete it.",
    "Open the chat with Anna",
    "open the email from the bank",
    "open the latest email message",
    "open chat",
    "Open Chrome. Search for weather.",
    "Open the latest email.",
    "open my unread email",
  ])("%s goes elsewhere", (text) => {
    expect(parseOpenRequest(text)).toBeNull();
  });
});

describe("the step limit is a progress rule", () => {
  it("stops when the next turn meets the same refusal, unless that turn proved a new step", () => {
    const progress = new TurnProgress();
    const refused = outcomeKey(
      "press",
      "denied",
      refusalCode("cannot tell whether a terminal has focus"),
    );
    expect(progress.record({ proven: [], outcomes: [refused], front: "vscode:1" })).toEqual({
      go: true,
    });
    // Before 1884 this turn went on and a third turn met the same rule again.
    expect(progress.record({ proven: [], outcomes: [refused], front: "vscode:1" })).toEqual({
      go: false,
      reason: "stalled",
    });
    expect(progress.turns).toBe(2);
    const stale = outcomeKey("click", "stale_target", "stale_target");
    const moving = new TurnProgress();
    expect(moving.record({ proven: [], outcomes: [stale], front: "vscode:1" }).go).toBe(true);
    expect(moving.record({ proven: ["a"], outcomes: [stale], front: "vscode:1" }).go).toBe(true);
  });

  it("never stops on one repeat after progress, of a transient refusal, or on another target (1884 review)", () => {
    const at = (target: string, detail: RefusalDetail) => ({ target, detail });
    const stale = (target: string, detail: RefusalDetail = "element_changed") =>
      outcomeKey("pressElement", "stale_target", "stale_target", at(target, detail));
    // The same stale press on the same target, twice, with nothing new: one repeat stops it.
    const same = new TurnProgress();
    expect(same.record({ proven: [], outcomes: [stale("t2")], front: "a" }).go).toBe(true);
    expect(same.record({ proven: [], outcomes: [stale("t2")], front: "a" })).toEqual({
      go: false,
      reason: "stalled",
    });
    // A turn that proved a step is never the first half of a repeat: the next one settles.
    const settling = new TurnProgress();
    expect(settling.record({ proven: ["click-1"], outcomes: [stale("t2")], front: "a" }).go).toBe(
      true,
    );
    expect(settling.record({ proven: ["click-1"], outcomes: [stale("t2")], front: "a" }).go).toBe(
      true,
    );
    // The person's input, twice inside the helper's quiet window, is not a repeat.
    const person = outcomeKey("click", "refused", "person_input", at("t1", "person_input"));
    const busy = new TurnProgress();
    expect(busy.record({ proven: [], outcomes: [person], front: "a" }).go).toBe(true);
    expect(busy.record({ proven: [], outcomes: [person], front: "a" }).go).toBe(true);
    // Another target, or another reason in the same bucket, is not the same refusal.
    const moved = new TurnProgress();
    expect(
      moved.record({ proven: [], outcomes: [stale("t1", "unlisted_control")], front: "a" }).go,
    ).toBe(true);
    expect(moved.record({ proven: [], outcomes: [stale("t9", "no_hit")], front: "a" }).go).toBe(
      true,
    );
    const bucket = (detail: RefusalDetail) =>
      outcomeKey("click", "refused", "other", at("t1", detail));
    const bucketed = new TurnProgress();
    expect(bucketed.record({ proven: [], outcomes: [bucket("other")], front: "a" }).go).toBe(true);
    expect(bucketed.record({ proven: [], outcomes: [bucket("other")], front: "a" }).go).toBe(true);
    // Each of them still ends on the stall rule: two turns in a row with nothing new.
    expect(bucketed.record({ proven: [], outcomes: [bucket("other")], front: "a" })).toEqual({
      go: false,
      reason: "stalled",
    });
  });

  it("never runs longer because a refusal names its target (1884 review)", () => {
    // A turn that did something new also met a refusal; then the same refusal on other targets.
    // Without targets the second turn added nothing and the third stalled; it must stay so.
    const stale = (target: string) =>
      outcomeKey("click", "stale_target", "stale_target", { target, detail: "no_hit" });
    const progress = new TurnProgress();
    const first = { proven: ["open@a"], outcomes: [outcomeKey("open", "ok"), stale("t1")] };
    expect(progress.record({ ...first, front: "a" }).go).toBe(true);
    expect(progress.record({ proven: [], outcomes: [stale("t2")], front: "a" }).go).toBe(true);
    expect(progress.record({ proven: [], outcomes: [stale("t3")], front: "a" })).toEqual({
      go: false,
      reason: "stalled",
    });
  });

  it("keeps going while turns make progress, up to the hard limit", () => {
    const progress = new TurnProgress();
    const steps = (n: number) => Array.from({ length: n }, (_, i) => `step-${i}`);
    let verdict = progress.record({ proven: steps(1), outcomes: [], front: "a" });
    for (let turn = 2; turn <= LIVE_AGENT_HARD_TURNS; turn++)
      verdict = progress.record({ proven: steps(turn), outcomes: [], front: "a" });
    expect(verdict).toEqual({ go: false, reason: "turn_limit" });
  });

  it("stalls when the same proven step repeats on the same screen (t80 review)", () => {
    // cmd+L, type the search, return, each turn, each proven, on a page that never changes.
    const progress = new TurnProgress();
    const turn = ["press-cmd-l@a", "type-weather@a", "press-return@a"];
    const ok = [outcomeKey("press", "ok"), outcomeKey("type", "ok")];
    expect(progress.record({ proven: turn, outcomes: ok, front: "chrome:1" }).go).toBe(true);
    expect(
      progress.record({ proven: [...turn, ...turn], outcomes: ok, front: "chrome:1" }).go,
    ).toBe(true);
    expect(
      progress.record({ proven: [...turn, ...turn, ...turn], outcomes: ok, front: "chrome:1" }),
    ).toEqual({ go: false, reason: "stalled" });
  });

  it("does not count a window seen before, or a second new refusal, as progress (t80 review)", () => {
    const toggling = new TurnProgress();
    expect(toggling.record({ proven: [], outcomes: [], front: "a" }).go).toBe(true);
    expect(toggling.record({ proven: [], outcomes: [], front: "b" }).go).toBe(true);
    expect(toggling.record({ proven: [], outcomes: [], front: "a" }).go).toBe(true);
    expect(toggling.record({ proven: [], outcomes: [], front: "b" })).toEqual({
      go: false,
      reason: "stalled",
    });
    const failing = new TurnProgress();
    const refusal = (code: string) => `press:denied:${code}`;
    expect(failing.record({ proven: [], outcomes: [refusal("terminal")], front: "a" }).go).toBe(
      true,
    );
    expect(failing.record({ proven: [], outcomes: [refusal("secure_field")], front: "a" }).go).toBe(
      true,
    );
    expect(failing.record({ proven: [], outcomes: [refusal("focus_moved")], front: "a" })).toEqual({
      go: false,
      reason: "stalled",
    });
  });

  it("says a protected app the same way on every path, and never 'ask in other words'", () => {
    expect(deniedText("System Settings")).toBe(
      "System Settings is protected, so I don't open or use it.",
    );
    const text = stopText({ reason: "stalled", proven: [], blocker: "denied_app" });
    expect(text).toBe(
      "Nothing changed yet. I stopped because that app is protected, so I don't open or use it.",
    );
    expect(text).not.toMatch(/other words|never use/);
  });

  it("ends with what was done, what is missing and what to say", () => {
    const text = stopText({
      reason: "stalled",
      proven: ["open"],
      blocker: refusalCode("cannot tell whether a terminal has focus"),
    });
    expect(text).toBe(
      "I opened the app, but the rest isn't done. I stopped because I can't tell whether a terminal has keyboard focus. Click where the keys should go, then ask again.",
    );
    expect(text).not.toMatch(/ran out of steps/);
    expect(stopText({ reason: "turn_limit", proven: [], blocker: null })).toMatch(
      /^Nothing changed yet\./,
    );
  });

  it("logs refusals as fixed codes, never text", () => {
    expect(refusalCode("app_not_found")).toBe("app_not_found");
    expect(refusalCode("never opens this app")).toBe("denied_app");
    expect(refusalCode("typed text runs a command")).toBe("shell_text");
    expect(refusalCode("Something with a name in it")).toBe("other");
    // The helper's file manager refusal and the local rule share one code.
    expect(refusalCode("draw_moves_files")).toBe("file_manager");
    expect(refusalCode("never draws in a file manager")).toBe("file_manager");
    expect(refusalCode("never clicks or scrolls in a terminal")).toBe("terminal");
    expect(refusalCode("never right or middle clicks in a terminal host")).toBe("terminal");
    // The detail beside a code is a fixed word too: a reason with a name in it never passes.
    expect(refusalDetail("ack_timeout")).toBe("ack_timeout");
    expect(refusalDetail("element_changed")).toBe("element_changed");
    expect(refusalDetail("never opens this app")).toBe("other");
    expect(refusalDetail("vscode")).toBe("other");
    expect(refusalDetail(undefined)).toBe("none");
  });

  it("accepts turn requests up to the hard limit", () => {
    const turn = (fixtures.routes.turn[0]!.body ?? {}) as Record<string, unknown>;
    expect(parseTurnRequest({ ...turn, turn: 9, of: LIVE_AGENT_HARD_TURNS })).not.toBeNull();
    expect(parseTurnRequest({ ...turn, turn: 1, of: LIVE_AGENT_HARD_TURNS + 1 })).toBeNull();
  });
});

describe("a reply stops at its first rejected line (fix 7)", () => {
  const frame = { width: 1000, height: 800 };
  it("emits the rejected line and nothing after it", () => {
    const parser = new LineParser(frame, { stopAtReject: true });
    const out = parser.push('click 10 20\nopen VS Code\npress return\ntype "x"\n');
    expect(out.map((line) => line.kind)).toEqual(["command", "reject"]);
    expect(parser.stoppedAtReject).toBe(true);
    expect(parser.push("click 1 1\n")).toEqual([]);
    expect(parser.end({ clean: true })).toEqual([]);
  });
  it("keeps the old behaviour without the option", () => {
    const parser = new LineParser(frame);
    expect(parser.push("open VS Code\nclick 1 1\n").map((line) => line.kind)).toEqual([
      "reject",
      "command",
    ]);
    expect(parser.stoppedAtReject).toBe(false);
  });
});

describe("opening a folder", () => {
  const frame = { width: 1000, height: 800 };
  it("reads a folder by name from the planner, never a path", () => {
    expect(parseCommandLine('open folder "billing" "VS Code"', frame)).toEqual({
      kind: "openFolder",
      name: "billing",
      app: "VS Code",
    });
    expect(parseCommandLine('open project "website"', frame)).toEqual({
      kind: "openFolder",
      name: "website",
      app: null,
    });
    expect(parseCommandLine('open folder "~/work/billing"', frame).kind).toBe("reject");
    expect(parseCommandLine("open folder billing", frame).kind).toBe("reject");
    const history = historyLine({ kind: "openFolder", name: "billing", app: null }, "ok");
    expect(history.line).toBe('open folder "billing"');
  });

  it("carries only a plain folder path, shown and scored by its name", () => {
    const command = {
      verb: "openFolder",
      path: "/Users/someone/work/billing",
      app: "com.microsoft.VSCode",
    };
    expect(readAgentCommand(command)).not.toBeNull();
    expect(formatCommand(command as never)).toBe('open folder "billing" "com.microsoft.VSCode"');
    for (const path of [
      "relative/billing",
      "/Users/someone/.ssh",
      "/Applications/Visual Studio Code.app/Contents",
      "/Users/someone/work/node_modules/x",
      "/Users/someone/Library/Mail",
      "/System/Library",
      "/Users/someone/work/../secrets",
      "/Users/someone/work/",
    ])
      expect(isFolderPath(path), path).toBe(false);
    expect(readAgentCommand({ ...command, app: "Visual Studio Code" })).toBeNull();
    expect(
      parseProjectsResponse({ projects: [{ name: "billing", path: "/Users/someone/billing" }] }),
    ).not.toBeNull();
    expect(
      parseProjectsResponse({ projects: [{ name: "x", path: "/Users/someone/.hidden" }] }),
    ).toBeNull();
  });

  it("is refused in a terminal or a denied app, like open", () => {
    const ctx: SafetyContext = {
      task: "open the billing project",
      app: { name: "Finder", bundleId: "com.apple.finder" },
      target: null,
      focused: null,
      typedSinceFocus: false,
      speculative: false,
    };
    const folder = (app: string | null) =>
      ({ verb: "openFolder", path: "/Users/someone/billing", app }) as const;
    expect(assessCommand(folder("com.apple.Terminal"), ctx).verdict).toBe("deny");
    expect(assessCommand(folder("com.microsoft.VSCode"), ctx).verdict).not.toBe("deny");
    expect(assessCommand(folder(null), ctx).verdict).not.toBe("deny");
  });
});

describe("next wire additions, shared with the helper lane", () => {
  it("reads every next fixture the same way", () => {
    for (const row of fixtures.helperRequestsNext) {
      const parsed = parseHelperRequest(row.line);
      expect(parsed !== null, row.name).toBe(row.valid);
      if (parsed)
        expect(JSON.parse(encodeRequest(parsed)!), row.name).toEqual(JSON.parse(row.line));
    }
    for (const row of fixtures.helperMessagesNext) {
      const parsed = parseHelperMessage(row.line);
      expect(parsed?.type ?? null, row.name).toBe(row.type);
      if (parsed)
        expect(
          encodeHelperMessage(parsed.type === "reply" ? parsed.reply : parsed.event),
          row.name,
        ).not.toBeNull();
    }
  });
});

describe("spoken requests end to end: words to the app that opens", () => {
  const phrasings: ReadonlyArray<readonly [string, string]> = [
    ["open VS Code", "com.microsoft.VSCode"],
    ["Open VSCode.", "com.microsoft.VSCode"],
    ["open vs code please", "com.microsoft.VSCode"],
    ["can you open visual studio code", "com.microsoft.VSCode"],
    ["Could you please launch Visual Studio?", "com.microsoft.VSCode"],
    ["switch to code", "com.microsoft.VSCode"],
    ["bring up VS Code for me", "com.microsoft.VSCode"],
    ["Hey Persi, open Chrome", "com.google.Chrome"],
    ["go to google chrome", "com.google.Chrome"],
    ["pull up Zoom", "us.zoom.xos"],
    ["open zoom.us", "us.zoom.xos"],
    ["launch the zoom app", "us.zoom.xos"],
    ["open Word", "com.microsoft.Word"],
    ["open microsoft word now", "com.microsoft.Word"],
    ["start Excel", "com.microsoft.Excel"],
    ["open teams", "com.microsoft.teams2"],
    ["open iMessage", "com.apple.MobileSMS"],
    ["open messages", "com.apple.MobileSMS"],
    ["open system preferences", "com.apple.systempreferences"],
    ["Open System Settings!", "com.apple.systempreferences"],
    ["I want to open Safari", "com.apple.Safari"],
    ["just open safary", "com.apple.Safari"],
    ["open spotify thanks", "com.spotify.client"],
    ["fire up Slack", "com.tinyspeck.slackmacgap"],
    ["open x code", "com.apple.dt.Xcode"],
    ["switch over to Finder", "com.apple.finder"],
    ["open quicktime", "com.apple.QuickTimePlayerX"],
    ["open Cursor", "com.todesktop.230313mzl4w4u92"],
  ];
  it.each(phrasings)("%s", (text, bundleId) => {
    const request = parseOpenRequest(text);
    expect(request?.steps.length, text).toBe(1);
    const step = request!.steps[0]!;
    expect(step.kind).toBe("app");
    expect(opened(step.name)).toBe(bundleId);
  });
});

describe("spoken launch vocabulary", () => {
  const booth = { bundleId: "com.apple.PhotoBooth", names: ["Photo Booth"], running: false };
  it("uses the local dictionary after exact names and keeps ties unresolved", () => {
    const exact = { ...booth, bundleId: "example.boost", names: ["Photo Boost"] };
    expect(matchApp("Photo Boost", [booth])).toMatchObject({
      kind: "one",
      tier: "alias",
      entry: booth,
    });
    expect(matchApp("Photo Boost", [booth, exact])).toMatchObject({
      kind: "one",
      tier: "exact",
      entry: exact,
    });
    expect(
      matchApp("Photo Boost", [booth, exact, { ...exact, bundleId: "example.two" }]).kind,
    ).toBe("choose");
    expect(matchApp("Photo Boost", []).kind).toBe("none");
  });
  it.each([
    "Jarvis, quickly open Photo Boost",
    "open Photo Boost quickly!",
    "swarm it, open Photo Boost",
    "speed it up and open Photo Boost",
    "ultra fast open Photo Boost",
  ])("keeps %s on the local path", (text) => {
    expect(parseOpenRequest(text)?.steps).toEqual([{ kind: "app", name: "Photo Boost" }]);
  });
  it.each([
    "speed it up",
    "swarm it",
    "type do it faster",
    "find the phrase speed it up",
    "do not open Notes quickly",
    "open Notes but not faster",
    "write a story about going faster",
    'open "Notes quickly"',
    "show me how to do it faster",
  ])("leaves literal or indirect requests alone: %s", (text) => {
    expect(speedInstruction(text)).toBeNull();
  });
});

describe("speed grammar boundaries", () => {
  it.each([
    "Open Notes quickly?",
    "Launch Safari ultra fast?",
    "Quickly open Notes?",
    "Open Calendar, speed it up?",
  ])("preserves questions %s", (text) => {
    expect(speedInstruction(text)).toBeNull();
    expect(parseOpenRequest(text)).toBeNull();
  });
  it.each([
    "quickly do not open Notes",
    "faster, do not delete that",
    "swarm it, do not run tests",
    'quickly open "Notes"',
    "open Notes dont go faster",
    "open Notes without going faster",
    "quickly show me how not to go faster",
  ])("rejects %s", (text) => expect(speedInstruction(text)).toBeNull());
  it.each([
    "open Notes, do it faster",
    "open Notes do this faster",
    "open Notes speed this up",
    "open Notes swarm this",
    "quick, open Notes",
    "open Notes real quick",
    "Okay, quickly open Notes",
  ])("strips the whole cue in %s", (text) => {
    expect(speedInstruction(text)).toBe("open Notes");
    expect(parseOpenRequest(text)?.steps).toEqual([{ kind: "app", name: "Notes" }]);
  });
});
