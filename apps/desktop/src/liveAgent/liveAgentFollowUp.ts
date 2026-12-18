/**
 * Follow-ups in one Persi Jarvis session: "open Chapter 3" right after "open VS Code" means a
 * folder or file in the VS Code window that opened, not an app called Chapter 3.
 *
 * - The record keeps the last `LIVE_AGENT_FOLLOW_UP_MAX` requests that opened or focused something,
 *   each for `LIVE_AGENT_FOLLOW_UP_TTL_MS`, with what was proven on screen: the app, its window and
 *   the workspace that window shows. A failed request is kept as failed and is never a target.
 * - Memory only. Nothing here is written to disk, logged or sent; the loop sends one short fact
 *   naming the app already in the turn's picture (`LiveAgentFollowUpFact`).
 * - Where a follow-up goes: a target the request names wins (the caller never asks then), then
 *   the window the person has in front, then the confirmed recent target. When the person's front
 *   window and the recent target differ, one short question names both; nothing acts on a guess.
 *   Behind Persi's own panel the helper brings forward the app the person used last: it counts as
 *   the person's window, so a recent target in another app is asked about, never switched to.
 *   Every request that proved no target takes a place too, so the record is the last few requests.
 * - Five requests cover a chain such as open the editor, open a chapter, open a file, a correction
 *   and one question. Ten minutes outlasts the helper's two-minute idle stop and a normal pause,
 *   and is short enough that the windows have rarely moved; every target is checked on screen
 *   again before it is used.
 */
import {
  APP_ALIASES,
  compactName,
  isFolderEditor,
  nameWords,
  spokenName,
} from "@specweave-studio/shared/liveAgent/appNames";
import { parseOpenRequest } from "@specweave-studio/shared/liveAgent/openRequests";
import { isDeniedApp, isTerminalApp } from "@specweave-studio/shared/liveAgent/safetyRules";
import {
  LIVE_AGENT_FOLLOW_UP_MAX,
  LIVE_AGENT_FOLLOW_UP_TTL_MS,
  LIVE_AGENT_MAX_FOLLOW_UP_TEXT,
  type FrontApp,
  type FrontWindow,
  type LiveAgentFollowUpFact,
} from "@specweave-studio/shared/liveAgent/protocol";

/** What a request was proven to open or focus. Names are untrusted and stay on this Mac. */
export interface FollowUpTarget {
  readonly app: string;
  readonly bundleId: string;
  readonly pid: number;
  readonly windowId: number | null;
  /** The workspace or folder the window shows, when it can be read; null when unknown. */
  readonly workspace: string | null;
}

interface Entry {
  readonly at: number;
  readonly target: FollowUpTarget | null;
}

/** The look a follow-up starts from. `chosen`: the person put it in front, not the helper. */
export interface FollowUpFront {
  readonly app: FrontApp;
  readonly window: FrontWindow | null;
  readonly chosen: boolean;
  /** Same-owner windows on this display, when the helper said. */
  readonly windows?: number;
  /** The app's focused window is on another display: the picture shows none of it. */
  readonly focusOnOtherDisplay?: boolean;
}

export type FollowUpResolution =
  | { readonly kind: "none" }
  /** The window in front: the person's, or one the record names. */
  | { readonly kind: "focus" | "recent"; readonly target: FollowUpTarget; readonly at: number }
  /** Two windows fit and the words do not choose: ask, naming both. */
  | {
      readonly kind: "ask";
      readonly text: string;
      /** The front window first, then the recent target; empty when they cannot be told apart. */
      readonly options: readonly FollowUpTarget[];
      /** When the recent target was confirmed. */
      readonly recentAt: number;
    };

/** Editors whose window title reads "file - workspace - app" (VS Code and its forks). */
const TITLED_EDITORS: ReadonlySet<string> = new Set([
  "com.microsoft.vscode",
  "com.microsoft.vscodeinsiders",
  "com.vscodium",
  "com.todesktop.230313mzl4w4u92",
  "com.exafunction.windsurf",
]);
const FINDER = "com.apple.finder";
const APP_SUFFIX =
  /\s+[\u2014\u2013-]\s+(?:visual studio code(?:\s+-\s+insiders)?|vscodium|cursor|windsurf)\s*$/i;

// A cut that ends on the first half of a character pair drops that half.
const oneLine = (text: string) =>
  text
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, LIVE_AGENT_MAX_FOLLOW_UP_TEXT)
    .replace(/[\ud800-\udbff]$/, "")
    .trim();

/** Persi never acts in a terminal or a denied app, so neither is ever a follow-up window. */
const offLimits = (bundleId: string) => isDeniedApp(bundleId) || isTerminalApp(bundleId);

/** An app whose window shows a workspace or folder, where "open X" can mean an item inside. */
export function isWorkspaceApp(bundleId: string): boolean {
  return isFolderEditor(bundleId) || bundleId.toLowerCase() === FINDER;
}

/**
 * The workspace a window shows, read from its title: the folder name for Finder, the root name
 * for VS Code and its forks ("main.py - Python Test - Visual Studio Code" is "Python Test").
 * Null for any other app or a title it cannot read. One name before the app ("Welcome - Visual
 * Studio Code") may be a file with no folder open, so it counts only when marked "(Workspace)".
 */
export function workspaceLabel(bundleId: string, title: string | null | undefined): string | null {
  const id = bundleId.toLowerCase();
  const raw = oneLine(title ?? "");
  if (raw === "") return null;
  if (id === FINDER) return raw;
  if (!TITLED_EDITORS.has(id)) return null;
  const parts = raw
    .replace(/^[\u25cf\u2022]\s*/, "")
    .replace(APP_SUFFIX, "")
    .split(/\s+[\u2014\u2013]\s+|\s+-\s+/)
    .map((part) => part.trim())
    .filter((part) => part !== "");
  const marked = /\s+\(workspace\)$/i.test(parts.at(-1) ?? "");
  if (parts.length < 2 && !marked) return null;
  const last = parts.at(-1)?.replace(/\s+\(workspace\)$/i, "");
  if (!last || /^(?:visual studio code|vscodium|cursor|windsurf)$/i.test(last)) return null;
  return last;
}

/**
 * A target from a proven look. `folderPath` is the folder Persi opened, when it opened one: only
 * its last name is kept, never the path.
 */
export function targetOf(
  app: FrontApp,
  window: FrontWindow | null,
  folderPath: string | null = null,
): FollowUpTarget {
  const trimmed = folderPath?.replace(/\/+$/, "") ?? "";
  const fromFolder = trimmed === "" ? null : oneLine(trimmed.slice(trimmed.lastIndexOf("/") + 1));
  return {
    app: oneLine(app.name) || spokenName(app.bundleId),
    bundleId: app.bundleId,
    pid: app.pid,
    windowId: window?.id ?? null,
    workspace: fromFolder || workspaceLabel(app.bundleId, window?.title),
  };
}

const sameName = (a: string, b: string) =>
  compactName(a) === compactName(b) && compactName(a) !== "";

/**
 * Whether the front window is the target's: true, false, or null when the app is the same and
 * nothing tells the windows apart (no window id from the same process, no workspace on both).
 */
export function sameWindow(
  target: FollowUpTarget,
  app: FrontApp,
  window: FrontWindow | null,
): boolean | null {
  if (target.bundleId.toLowerCase() !== app.bundleId.toLowerCase()) return false;
  if (target.pid === app.pid && target.windowId !== null && window)
    return target.windowId === window.id;
  const shown = window ? workspaceLabel(app.bundleId, window.title) : null;
  if (target.workspace !== null && shown !== null) return sameName(target.workspace, shown);
  return null;
}

/** What one option is called in a question: its workspace, else its app. */
const optionName = (target: FollowUpTarget) => target.workspace ?? target.app;

/** One short question naming both windows; null when they would read the same. */
function question(front: FollowUpTarget, recent: FollowUpTarget): string | null {
  // Two windows of one app are told apart by their workspaces, or not at all.
  if (
    front.bundleId.toLowerCase() === recent.bundleId.toLowerCase() &&
    (front.workspace === null || recent.workspace === null)
  )
    return null;
  const a = optionName(front);
  const b = optionName(recent);
  return sameName(a, b) ? null : `In ${a} or in ${b}?`;
}

/** The kept requests of this session, newest last. One per session object, memory only. */
export class RecentTargets {
  readonly #now: () => number;
  #entries: Entry[] = [];

  constructor(now: () => number) {
    this.#now = now;
  }

  #live(): Entry[] {
    const now = this.#now();
    this.#entries = this.#entries.filter((entry) => now - entry.at <= LIVE_AGENT_FOLLOW_UP_TTL_MS);
    return this.#entries;
  }

  #push(entry: Entry): void {
    const entries = this.#live();
    entries.push(entry);
    if (entries.length > LIVE_AGENT_FOLLOW_UP_MAX)
      entries.splice(0, entries.length - LIVE_AGENT_FOLLOW_UP_MAX);
  }

  /** A request ended with this window proven in front. A terminal or denied app is no target. */
  confirm(target: FollowUpTarget): void {
    this.#push({ at: this.#now(), target: offLimits(target.bundleId) ? null : target });
  }

  /**
   * A request that proved no window: it failed, asked, answered or did something else. It takes a
   * place in the record and is never a target.
   */
  fail(): void {
    this.#push({ at: this.#now(), target: null });
  }

  clear(): void {
    this.#entries = [];
  }

  /** Requests kept now, confirmed or failed. */
  get size(): number {
    return this.#live().length;
  }

  /** The most recently proven app window, including apps that don't have workspaces. */
  latestWindow(): FollowUpTarget | null {
    return this.#live().findLast((entry) => entry.target?.windowId != null)?.target ?? null;
  }

  /** The newest confirmed target in an app that shows a workspace, with when it was confirmed. */
  latest(): { readonly target: FollowUpTarget; readonly at: number } | null {
    const entries = this.#live();
    for (let i = entries.length - 1; i >= 0; i--) {
      const entry = entries[i]!;
      if (entry.target && isWorkspaceApp(entry.target.bundleId))
        return { target: entry.target, at: entry.at };
    }
    return null;
  }

  /**
   * Where a follow-up with no named target goes. The person's own front window comes first and the
   * recent target last; when both exist and differ the answer is a question, never a pick.
   */
  resolve(front: FollowUpFront): FollowUpResolution {
    // A terminal or a denied app in front is never a target, never an option, and nothing is
    // switched away from it on a guess.
    if (offLimits(front.app.bundleId)) return { kind: "none" };
    const recent = this.latest();
    const shown = targetOf(front.app, front.window);
    // The picture shows a window of the front app: not when it has none here, or its focus is on
    // another display.
    const here = front.window !== null && front.focusOnOtherDisplay !== true;
    if (!recent) {
      // Nothing kept: only a window the person chose, in an app that shows a workspace.
      return here && front.chosen && isWorkspaceApp(front.app.bundleId)
        ? { kind: "focus", target: shown, at: this.#now() }
        : { kind: "none" };
    }
    const sameApp = recent.target.bundleId.toLowerCase() === front.app.bundleId.toLowerCase();
    if (!here)
      return sameApp
        ? { kind: "ask", text: windowText(recent.target), options: [], recentAt: recent.at }
        : ask(shown, recent.target, recent.at);
    const same = sameWindow(recent.target, front.app, front.window);
    const merged: FollowUpTarget = {
      ...shown,
      workspace: shown.workspace ?? (same === true ? recent.target.workspace : null),
    };
    if (front.chosen) {
      // The person's window, in the same app as the record and not shown to differ, is the target.
      if (same !== false) return { kind: "focus", target: merged, at: this.#now() };
      // Two windows of one app no name tells apart: a question could not be answered, and the
      // person put this one in front.
      if (sameApp && question(shown, recent.target) === null)
        return { kind: "focus", target: shown, at: this.#now() };
      return ask(shown, recent.target, recent.at);
    }
    // The helper brought forward the app the person used last, from behind Persi. Only the
    // record can name its window; any other app or window is the person's to pick. A window that
    // cannot be told apart counts only when the helper said it is the app's one window here.
    if (same === true || (same === null && front.windows === 1))
      return { kind: "recent", target: merged, at: recent.at };
    return ask(shown, recent.target, recent.at);
  }
}

function ask(front: FollowUpTarget, recent: FollowUpTarget, recentAt: number): FollowUpResolution {
  const text = question(front, recent);
  return text === null
    ? { kind: "ask", text: windowText(recent), options: [], recentAt }
    : { kind: "ask", text, options: [front, recent], recentAt };
}

/** Said when the right window is open but not in front: Persi cannot raise one window by itself. */
export function windowText(target: FollowUpTarget): string {
  return target.workspace === null
    ? `Which ${target.app} window? Bring it to the front, then say it again.`
    : `Bring the ${target.workspace} window to the front, then say it again.`;
}

/** Words an answer may carry around a name: "in the Python Test window, please". */
const ANSWER_FILLER = /^(?:in|the|use|window|one|please|on|to|it|there|that|yes|ok|okay)$/;

/**
 * The option an answer picks: "the first", "the second", or a name with only filler words around
 * it ("Python Test", "in VS Code"). Null when it names neither or both, and for any other words:
 * "quit Safari" or "not Safari" is a new request, never an answer.
 */
export function answerTarget(
  text: string,
  options: readonly FollowUpTarget[],
): FollowUpTarget | null {
  if (options.length !== 2) return null;
  const words = nameWords(text.replace(/[?!.,]+/g, " "));
  if (words.length === 0 || words.length > 8) return null;
  const said = ` ${words.join(" ")} `;
  const ordinal = /^ (?:the )?(?:first|1st|former)(?: one)? $/.test(said)
    ? 0
    : /^ (?:the )?(?:second|2nd|latter)(?: one)? $/.test(said)
      ? 1
      : null;
  if (ordinal !== null) return options[ordinal]!;
  const kept = words.filter((word) => !ANSWER_FILLER.test(word));
  const spoken = kept.join(" ");
  const bare = kept.join("");
  if (bare === "") return null;
  const names = (target: FollowUpTarget) =>
    [target.workspace, target.app].filter((name): name is string => name !== null);
  const hits = options.filter(
    (target) =>
      names(target).some((name) => {
        const own = nameWords(name).filter((word) => !ANSWER_FILLER.test(word));
        return own.length > 0 && (own.join(" ") === spoken || own.join("") === bare);
      }) ||
      (APP_ALIASES[bare]?.some((id) => id.toLowerCase() === target.bundleId.toLowerCase()) ??
        false),
  );
  // Two windows of one app answer to the app name both: only a workspace tells them apart.
  return hits.length === 1 ? hits[0]! : null;
}

/** "Open Chapter 3": one bare name, no app, folder or site words, that may be an item in a window. */
export function followUpOpen(text: string): string | null {
  const open = parseOpenRequest(text);
  const step = open?.steps.length === 1 ? open.steps[0] : null;
  if (!open?.strict || step?.kind !== "app") return null;
  if (/\b(?:app|application)$/i.test(step.name.trim())) return null;
  // A known app name ("Photoshop", "Teams") names an app even when it is not installed here.
  if (APP_ALIASES[compactName(step.name)] !== undefined) return null;
  return step.name;
}

/** Words that clear the record and the earlier requests: a fresh start, said plainly. */
export const FORGET_WORDS =
  /^(?:please\s+)?(?:start over|forget (?:everything|(?:the |my )?(?:earlier|last|recent|previous) requests?))[.!]?$/i;

/**
 * The fact a turn carries: the app in this turn's picture, and its workspace only when the
 * window in the picture is the target's. Null when the picture shows another app.
 */
export function followUpFact(
  target: FollowUpTarget,
  source: "focus" | "recent",
  at: number,
  now: number,
  app: FrontApp,
  window: FrontWindow | null,
): LiveAgentFollowUpFact | null {
  if (target.bundleId.toLowerCase() !== app.bundleId.toLowerCase()) return null;
  const name = oneLine(app.name) || oneLine(target.app);
  if (name === "") return null;
  // Only the title of the window in the picture: never a folder path, never another window.
  const shown = window ? workspaceLabel(app.bundleId, window.title) : null;
  const workspace =
    shown !== null && (source === "focus" || sameWindow(target, app, window) === true)
      ? shown
      : null;
  return {
    app: name,
    ...(workspace ? { workspace: oneLine(workspace) } : {}),
    source,
    ...(source === "recent"
      ? {
          agoS: Math.max(
            0,
            Math.min(LIVE_AGENT_FOLLOW_UP_TTL_MS / 1000, Math.round((now - at) / 1000)),
          ),
        }
      : {}),
  };
}
