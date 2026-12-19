import { describe, expect, it } from "vite-plus/test";
import { formatCommand, parseCommandLine } from "./commandLines.ts";
import {
  browserShortcut,
  INSTANT_WINDOW_UNDO_MS,
  launchTarget,
  matchInstant,
  namesAppIn,
  matchSite,
  onlyLaunches,
  type InstantContext,
} from "./instantCommands.ts";
import { assessCommand, type SafetyContext } from "./safetyRules.ts";

const frame = { width: 1280, height: 800 };
const chrome = { name: "Google Chrome", bundleId: "com.google.chrome" };
const notes = { name: "Notes", bundleId: "com.apple.Notes" };
const base: InstantContext = { pointer: { x: 100, y: 200 }, frame, nowMs: 100_000 };
const inChrome: InstantContext = { ...base, app: chrome };

const lines = (text: string, ctx: InstantContext = inChrome) => matchInstant(text, ctx)?.lines;

describe("instant grammar: spoken requests that need no model", () => {
  it("runs browser shortcuts with a browser in front, with or without fillers", () => {
    const cases: Record<string, string[]> = {
      "new tab": ["press cmd+t"],
      "Open a new tab.": ["press cmd+t"],
      "hey Persi, open a new tab please": ["press cmd+t"],
      "Can you open a new tab for me?": ["press cmd+t"],
      "close this tab": ["press cmd+w"],
      "Close the tab now": ["press cmd+w"],
      "reopen the last closed tab": ["press cmd+shift+t"],
      "reopen tab": ["press cmd+shift+t"],
      "bring back the tab I just closed": ["press cmd+shift+t"],
      "next tab": ["press ctrl+tab"],
      "go to the previous tab": ["press ctrl+shift+tab"],
      "go back": ["press cmd+["],
      "Back.": ["press cmd+["],
      "go forward": ["press cmd+]"],
      reload: ["press cmd+r"],
      "please refresh the page": ["press cmd+r"],
      "Percy, reload this page": ["press cmd+r"],
    };
    for (const [text, want] of Object.entries(cases)) expect(lines(text), text).toEqual(want);
  });

  it("runs browser shortcuts in Chrome Beta, Dev and Chrome for Testing (t106)", () => {
    for (const bundleId of [
      "com.google.chrome.beta",
      "com.google.chrome.dev",
      "com.google.chrome.for.testing",
    ]) {
      const ctx = { ...base, app: { name: "Chrome", bundleId } };
      expect(lines("open a new tab", ctx), bundleId).toEqual(["press cmd+t"]);
      expect(lines("close this tab", ctx), bundleId).toEqual(["press cmd+w"]);
    }
  });

  it("keeps browser shortcuts out of other apps and unknown fronts", () => {
    for (const text of [
      "new tab",
      "close this tab",
      "reopen tab",
      "go back",
      "go forward",
      "reload",
    ]) {
      expect(lines(text, { ...base, app: notes }), text).toBeUndefined();
      expect(lines(text, base), text).toBeUndefined();
      // The shape is still known, so a caller can wait for the final words.
      expect(browserShortcut(text.toLowerCase()), text).not.toBeNull();
    }
  });

  it("searches the web only when asked to, in a new tab", () => {
    const search = (q: string) => ["press cmd+t", "wait 120", `type "${q}"`, "press return"];
    expect(lines("search the web for cheap flights")).toEqual(search("cheap flights"));
    expect(lines("Hey Persi, search Google for vegan pizza near me")).toEqual(
      search("vegan pizza near me"),
    );
    expect(lines("look up node.js streams online")).toEqual(search("node.js streams"));
    // The agent's own name, as speech writes it, carries no instruction.
    for (const opening of [
      "Jarvis, ",
      "Hey Jarvis ",
      "Persi Jarvis, ",
      "hey Percy Jarvis, ",
      "Persy, ",
      "OK Jervis, ",
      "Javis ",
      "Pursey, jarvas, ",
    ]) {
      expect(lines(`${opening}search Google for vegan pizza near me`), opening).toEqual(
        search("vegan pizza near me"),
      );
    }
    expect(lines("google weather tomorrow")).toEqual(search("weather tomorrow"));
    expect(lines("open a new tab and search for cats")).toEqual(search("cats"));
  });

  it("scrolls by notches and to either end in any app", () => {
    const notesCtx = { ...base, app: notes };
    expect(lines("can you scroll down a bit", notesCtx)).toEqual(["scroll 100 200 0 120"]);
    expect(lines("scroll up please", notesCtx)).toEqual(["scroll 100 200 0 -360"]);
    expect(lines("scroll to the top", notesCtx)).toEqual(["scroll 100 200 0 -6000"]);
    expect(lines("scroll all the way down to the bottom of the page", notesCtx)).toEqual([
      "scroll 100 200 0 6000",
    ]);
    expect(lines("go to the bottom", notesCtx)).toEqual(["scroll 100 200 0 6000"]);
    expect(lines("Scroll to the end.", base)).toEqual(["scroll 100 200 0 6000"]);
  });

  it("opens apps and sites with fillers and spoken domains", () => {
    const linkedin = 'visit "https://www.linkedin.com/"';
    const cases: Record<string, string> = {
      "hey Persi open LinkedIn": linkedin,
      "Persi, open LinkedIn for me.": linkedin,
      "could you please go to LinkedIn": linkedin,
      "go to github dot com": 'visit "https://github.com/"',
      "visit wikipedia dot org": 'visit "https://www.wikipedia.org/"',
      "open youtube.com": 'visit "https://www.youtube.com/"',
      "open my gmail": 'visit "https://mail.google.com/"',
    };
    for (const [text, line] of Object.entries(cases)) {
      expect(lines(text, base), text).toEqual([line]);
      expect(onlyLaunches(text), text).toBe(true);
    }
    expect(lines("hey Persi open Notes", { ...base, installedApp: "Notes" })).toEqual([
      'open "Notes"',
    ]);
    expect(lines("launch Calculator", { ...base, installedApp: "Calculator" })).toEqual([
      'open "Calculator"',
    ]);
    // A question asked as a request finds the installed app, not its website.
    expect(lines("Can you open Slack?", { ...base, installedApp: "Slack" })).toEqual([
      'open "Slack"',
    ]);
  });

  it("joins two browser steps, never a site or search first", () => {
    expect(lines("open a new tab and go to YouTube", base)).toEqual([
      'visit "https://www.youtube.com/"',
    ]);
    expect(lines("close this tab and open LinkedIn")).toEqual([
      "press cmd+w",
      'visit "https://www.linkedin.com/"',
    ]);
    expect(lines("go back and then reload")).toEqual(["press cmd+[", "press cmd+r"]);
    expect(lines("go back then scroll down")).toEqual(["press cmd+[", "scroll 100 200 0 360"]);
  });

  it("produces only lines the parser reads as commands", () => {
    for (const text of [
      "new tab",
      "close this tab",
      "reopen tab",
      "go back",
      "go forward",
      "reload",
      "search the web for cats",
      "scroll to the top",
    ])
      for (const line of lines(text)!)
        expect(parseCommandLine(line, frame).kind, `${text}: ${line}`).toBe("command");
  });
});

describe("instant grammar: near-misses go to the planner", () => {
  it("sends anything beyond the whole step to the planner", () => {
    for (const text of [
      "open LinkedIn and reply to Anna",
      "hey Persi open LinkedIn and message Anna",
      "close this tab and send it to Anna",
      "go back to the inbox",
      "go back a step",
      "go back and reply to Anna",
      "new tab and then search for cats and dogs",
      "open a new tab and go to LinkedIn and post",
      "reload the page and click buy",
      "close all tabs",
      "close the other tabs",
      "close the window",
      "close it",
      "reopen the window",
      "refresh my memory",
      "go back home",
      "forward this email",
      "forward this to Anna",
      "search for Anna",
      "search the web for this",
      "search the web for it",
      "google it",
      "google maps",
      "google dot com",
      "search the web for cats then open the first one",
      "search the web for cats, then open the first one",
      "search the web for cats and dogs",
      "scroll to the comments",
      "scroll down to the reply button",
      "scroll to the top and click buy",
      "go to the verge dot com",
      "open LinkedIn and",
      "new tab?",
      "go back?",
      "reload, please",
      "can you tell me how to go back",
      "what does reload do",
    ])
      expect(lines(text), text).toBeUndefined();
  });

  it("never matches inside quoted or dictated text", () => {
    expect(lines('type "close this tab"')).toEqual(['type "close this tab"']);
    expect(lines("type go back")).toEqual(['type "go back"']);
    for (const text of [
      'say "open a new tab"',
      'reply to Anna "go back"',
      "reply to Anna saying close this tab",
      "write go back to the doc",
      "tell Anna to reload the page",
      "dictate open LinkedIn",
      '"open LinkedIn"',
    ])
      expect(lines(text, base), text).toBeUndefined();
    expect(onlyLaunches('"open LinkedIn"')).toBe(false);
  });

  it("only drops a comma right after the wake name", () => {
    expect(lines("hey Persi, scroll down", base)).toEqual(["scroll 100 200 0 360"]);
    expect(lines("please, scroll down", base)).toBeUndefined();
    expect(lines("scroll down, please", base)).toBeUndefined();
    expect(lines("Hey, Persi, open LinkedIn.", base)).toEqual([
      'visit "https://www.linkedin.com/"',
    ]);
    expect(lines("hey Persi, open LinkedIn, then message Anna", base)).toBeUndefined();
  });

  it("opens only public https sites from the small list or a literal domain", () => {
    for (const text of [
      "open the verge",
      "go to localhost dot com slash admin",
      "go to http://example.com/?utm_source=x",
      "go to my bank",
      "open linkedin dot com slash feed",
    ]) {
      // As the loop does: a name the app lookup did not find is the planner's.
      const missing = launchTarget(text);
      expect(
        lines(text, { ...base, ...(missing ? { missingApp: missing } : {}) }),
        text,
      ).toBeUndefined();
    }
  });
});

describe("instant grammar keeps the safety rules", () => {
  const safety = (task: string, over: Partial<SafetyContext> = {}): SafetyContext => ({
    task,
    app: chrome,
    target: null,
    focused: {
      role: "AXTextField",
      name: "Address and search bar",
      isTextField: true,
      isSecure: false,
    },
    typedSinceFocus: false,
    speculative: false,
    ...over,
  });
  const press = (keys: string[]) => ({ verb: "press", keys }) as const;

  it("closes a tab without a pill only when the request asks to close it", () => {
    expect(assessCommand(press(["cmd", "w"]), safety("close this tab")).verdict).toBe("allow");
    expect(assessCommand(press(["cmd", "w"]), safety("go back")).verdict).toBe("confirm");
  });

  it("refuses browser keys on a secure field", () => {
    const secure = { role: "AXSecureTextField", name: "", isTextField: true, isSecure: true };
    for (const keys of [
      ["cmd", "r"],
      ["cmd", "["],
      ["cmd", "t"],
    ])
      expect(assessCommand(press(keys), safety("reload", { focused: secure })).verdict).toBe(
        "deny",
      );
  });
});

describe("instant grammar: the front window's size", () => {
  const code = { name: "Code", bundleId: "com.microsoft.VSCode" };
  const inCode: InstantContext = { ...base, app: code };
  const justResized: InstantContext = { ...inCode, lastWindowAtMs: base.nowMs - 5_000 };

  it("takes the ways people ask, with fillers and speech errors", () => {
    const cases: Record<string, string> = {
      maximize: "full",
      "Maximize.": "full",
      maximise: "full",
      "maximize it": "full",
      "Maximize this window": "full",
      "maximize the app": "full",
      "max it": "full",
      "full screen": "full",
      fullscreen: "full",
      "full-screen": "full",
      "go full screen": "full",
      "make it full screen": "full",
      "make this window full screen": "full",
      "put it in full screen": "full",
      "enter full screen mode": "full",
      "make it the whole screen": "full",
      "make it the entire screen": "full",
      "hey Persi, maximize please": "full",
      "Can you make it full screen?": "full",
      "please maximize it for me": "full",
      "maximum eyes": "full",
      "maxim eyes": "full",
      "full scream": "full",
      "fool screen": "full",
      "make it the hole screen": "full",
      "Maximize VS Code": "full",
      "maximize Code": "full",
      "make VS Code full screen": "full",
      "fill the screen": "fill",
      "fill the whole screen": "fill",
      "make it fill the screen": "fill",
      "fill the space": "fill",
      "fill the screen but keep the menu bar": "fill",
      "keep the menu bar": "fill",
      bigger: "bigger",
      "make it bigger": "bigger",
      "make it a bit bigger": "bigger",
      "make this window larger": "bigger",
      "make it big": "bigger",
      "expand it": "bigger",
      "enlarge the window": "bigger",
      smaller: "smaller",
      "make it a little smaller": "smaller",
      "shrink it": "smaller",
      "shrink the window": "smaller",
      "exit full screen": "exit",
      "leave full screen": "exit",
      "get out of full screen": "exit",
      "take it out of full screen": "exit",
      "exit fullscreen mode": "exit",
      "restore the window": "restore",
      "put the window back": "restore",
    };
    for (const [text, action] of Object.entries(cases))
      expect(lines(text, inCode), text).toEqual([`window ${action}`]);
    for (const text of ["put it back", "undo that", "restore it", "back to the old size"])
      expect(lines(text, justResized), text).toEqual(["window restore"]);
  });

  it("sends other sizes, other apps and other meanings to the planner", () => {
    const stale: InstantContext = {
      ...inCode,
      lastWindowAtMs: base.nowMs - INSTANT_WINDOW_UNDO_MS - 1,
    };
    for (const text of [
      "maximize the volume",
      "maximize Safari",
      "maximize Visual Studio Code",
      "full screen the video",
      "make the text bigger",
      "make the font smaller",
      "shrink the image",
      "bigger font",
      "restore my tabs",
      "is it full screen?",
      "what does maximize mean?",
      "make it bigger and send it",
      "maximize the window, then open Mail",
      "fill in the form",
      "fill the screen with red",
      "exit the app",
      "leave the meeting",
      "undo that",
    ])
      expect(matchInstant(text, inCode), text).toBeNull();
    expect(matchInstant("undo that", stale)).toBeNull();
    // t93: "put it back" always asks the helper to restore its last window change, recent or
    // not; with none it says so. It is never planned (t91 pressed an unrelated tab).
    for (const text of ["put it back", "change it back", "back to the old size", "restore it"])
      for (const ctx of [inCode, stale]) expect(lines(text, ctx), text).toEqual(["window restore"]);
    // Words that only look like a window step keep their own meaning.
    expect(lines("zoom in", inCode)).toEqual(["press cmd+="]);
    expect(lines("type maximize", inCode)).toEqual(['type "maximize"']);
    expect(matchInstant("maximize Code", { ...base, app: notes })).toBeNull();
  });

  it("marks “this window” steps apart from ones that name the app in front (1884)", () => {
    // With Persi in front, "this window" was Persi's; a named app is the person's own choice.
    for (const text of ["Make this window bigger.", "make it smaller", "maximize", "put it back"])
      expect(matchInstant(text, inCode)?.deicticWindow, text).toBe(true);
    for (const text of ["maximize Code", "make VS Code full screen"])
      expect(matchInstant(text, inCode), text).toEqual({ lines: ["window full"] });
  });

  it("finds the app in front named anywhere in a request, by name or alias (1884)", () => {
    const chrome = { name: "Google Chrome", bundleId: "com.google.Chrome" };
    expect(namesAppIn("make the Chrome window wider", chrome)).toBe(true);
    expect(namesAppIn("Make the Google Chrome window a lot wider.", chrome)).toBe(true);
    expect(namesAppIn("make VS Code taller", code)).toBe(true);
    for (const text of ["make this window wider", "make it taller", "make the window wider"])
      expect(namesAppIn(text, chrome), text).toBe(false);
    expect(namesAppIn("make Safari wider", chrome)).toBe(false);
    expect(namesAppIn("make it wider", undefined)).toBe(false);
  });

  it("reads back as a command the planner may also write, and the gate allows it in VS Code", () => {
    for (const action of ["full", "fill", "bigger", "smaller", "restore", "exit"] as const) {
      const parsed = parseCommandLine(`window ${action}`, frame);
      expect(parsed).toMatchObject({ kind: "command", command: { verb: "window", action } });
      if (parsed.kind === "command") expect(formatCommand(parsed.command)).toBe(`window ${action}`);
    }
    for (const line of ["window maximize", "window", 'window "full"', "window full Safari"])
      expect(parseCommandLine(line, frame).kind, line).toBe("reject");
    const ctx: SafetyContext = {
      task: "maximize",
      app: code,
      target: null,
      focused: null,
      typedSinceFocus: false,
      speculative: false,
    };
    const full = { verb: "window", action: "full" } as const;
    // No key goes in, so a terminal host with unknown focus is fine; a key press there is not.
    expect(assessCommand(full, ctx).verdict).toBe("allow");
    expect(assessCommand({ verb: "press", keys: ["ctrl", "cmd", "f"] }, ctx).verdict).toBe("deny");
    expect(
      assessCommand(full, { ...ctx, app: { name: "Terminal", bundleId: "com.apple.Terminal" } })
        .verdict,
    ).toBe("deny");
    expect(
      assessCommand(full, {
        ...ctx,
        focused: { role: "AXTextField", name: "Password", isTextField: true, isSecure: true },
      }).verdict,
    ).toBe("deny");
  });
});

describe("instant grammar: counted keys and pages (t98)", () => {
  const press = (chord: string, n: number) => Array.from({ length: n }, () => `press ${chord}`);

  it("repeats a key that only moves focus, a selection or a tab, with no model", () => {
    const cases: Record<string, string[]> = {
      "press tab 3 times": press("tab", 3),
      "press tab twice": press("tab", 2),
      "press shift tab 2 times": press("shift+tab", 2),
      "press the down arrow 4 times": press("down", 4),
      "Press right arrow five times.": press("right", 5),
      "hit page down 2 times": press("pagedown", 2),
      "go 2 tabs right": press("ctrl+tab", 2),
      "go one tab to the left": press("ctrl+shift+tab", 1),
      "switch to the next tab 3 times": press("ctrl+tab", 3),
      "previous tab twice": press("ctrl+shift+tab", 2),
    };
    for (const [text, expected] of Object.entries(cases)) {
      expect(lines(text, base), text).toEqual(expected);
      for (const line of expected) expect(parseCommandLine(line, frame).kind, line).toBe("command");
    }
  });

  it("never repeats a key that sends, deletes or types, and caps the count", () => {
    for (const text of [
      "press return 3 times",
      "press enter twice",
      "press delete 5 times",
      "press backspace 4 times",
      "press cmd w 3 times",
      "press space 2 times",
      "press tab 11 times",
      "press tab 0 times",
      "go 20 tabs right",
      "how do I press tab 3 times",
    ])
      expect(lines(text, base), text).toBeUndefined();
  });

  it("scrolls by pages of the screen's height", () => {
    expect(lines("scroll down 2 pages", base)).toEqual(["scroll 100 200 0 1280"]);
    expect(lines("scroll up one page", base)).toEqual(["scroll 100 200 0 -640"]);
    expect(lines("scroll down 9 pages", base)).toBeUndefined();
  });
});

describe("instant grammar: Persi GitHub destinations (M3-09)", () => {
  const releases = 'visit "https://github.com/anton-abyzov/persi/releases"';
  const repo = 'visit "https://github.com/anton-abyzov/persi"';

  it("resolves natural typed and spoken Persi releases phrasings directly", () => {
    for (const text of [
      "Open GitHub releases page as for Persi",
      "Open GitHub releases page as for Persi.",
      "Open GitHub releases page for Persi",
      "Open the GitHub releases page for Persi",
      "Open GitHub releases pages for Persi",
      "Open GitHub release page for Persi",
      "Open GitHub releases for Persi",
      "Open GitHub releases of Persi",
      "Open git hub releases page for Persi",
      "Open Persi's GitHub releases page",
      "Open Persi\u2019s GitHub releases page",
      "Open Persi GitHub releases",
      "Open Persi GitHub releases page",
      "Open Persi releases",
      "Open Persi releases page",
      "Open Persi releases on GitHub",
      "Open Persi releases page on GitHub",
      "Open releases page for Persi",
      "Open releases on GitHub for Persi",
      "Open Persi release notes",
      "Open GitHub release notes for Persi",
      "Open GitHub releases page for Persi Jarvis",
      "Open GitHub releases page for the Persi app",
      "Hey Persi, open GitHub releases page as for Persi",
      "Can you open GitHub releases page for Persi?",
      "Open GitHub releases page as for Persi in a new tab",
      "Open github.com/anton-abyzov/persi/releases",
      "Open https://github.com/anton-abyzov/persi/releases/",
      "Open Persy releases page on GitHub",
    ]) {
      expect(lines(text, base), text).toEqual([releases]);
      expect(onlyLaunches(text), text).toBe(true);
    }

    expect(lines("Open GitHub releases page as for Persi in Chrome", base)).toEqual([
      'visit "https://github.com/anton-abyzov/persi/releases" "Google Chrome"',
    ]);
    expect(lines("Open Safari and go to GitHub releases page for Persi", base)).toEqual([
      'visit "https://github.com/anton-abyzov/persi/releases" "Safari"',
    ]);
  });

  it("resolves explicit Persi GitHub repository phrasings without hijacking local repo opens", () => {
    for (const text of [
      "Open Persi on GitHub",
      "Open Persi GitHub",
      "Open Persi's GitHub page",
      "Open GitHub repo for Persi",
      "Open GitHub repository for Persi",
      "Open GitHub page for Persi",
      "Open github.com/anton-abyzov/persi",
    ]) {
      expect(lines(text, base), text).toEqual([repo]);
    }
    expect(lines("Open github.com", base)).toEqual(['visit "https://github.com/"']);
    expect(lines("Open GitHub", base)).toEqual(['visit "https://github.com/"']);
  });

  it("leaves genuinely ambiguous, unrelated repository, local folder and sensitive requests unmatched", () => {
    for (const text of [
      "Open GitHub releases page",
      "Open GitHub releases",
      "Open GitHub releases page for me",
      "Open releases page",
      "Open releases",
      "Open the releases folder",
      "Open Persi releases folder",
      "Open Persi repo",
      "Open the Persi repository",
      "Open GitHub repo",
      "Open GitHub releases page for React",
      "Open GitHub releases for SpecWeave",
      "Open GitHub releases for Percy",
      "Open React releases on GitHub",
      "Open github.com/anton-abyzov/persi/releases/tag/v1.3.8",
      "Open github.com/anton-abyzov/persi/issues",
      "Open GitHub releases page for Persi and delete the latest release",
      "Open Persi releases on GitHub and publish a release",
      "Delete the latest release on Persi GitHub releases",
    ]) {
      expect(matchSite(text), text).toBeNull();
    }
  });
});
