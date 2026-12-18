/**
 * Plain requests that open an app, or a project or folder in an app, with no model call: "open VS
 * Code", "can you bring up Zoom", "switch to Chrome please", "open the billing project in VS Code",
 * "open my website repo in Cursor", "open VS Code and open the billing project". The result names
 * what to find; `appNames.ts` ranks it against the app index and the project and folder lists, and
 * the desktop decides the path. A name here is the person's words, untrusted, and never a path.
 *
 * The whole request must match. A file, a question, quotes, commas, or anything after the target
 * ("open Zoom and call Anna") is not a plain open and goes to the planner.
 */
import { APP_ALIASES, compactName } from "./appNames.ts";
import { speedInstruction, withoutFillers } from "./instantCommands.ts";
import { parseRunTests } from "./runTests.ts";

export type OpenStep =
  | { readonly kind: "app"; readonly name: string }
  /**
   * `app` is the editor the request names, or null: the editor in front, else Finder. `noun` is
   * true when the person said project, repo, folder or the like; without it the name may also be
   * an app ("open Billing in Finder"), so an app match is tried first.
   */
  | {
      readonly kind: "folder";
      readonly name: string;
      readonly app: string | null;
      readonly noun: boolean;
    };

export interface OpenRequest {
  /** One or two steps; a folder step after an app step opens in that app. */
  readonly steps: readonly OpenStep[];
  /**
   * True for "open" and "launch": the person clearly wants something opened, so a name nothing
   * matches is answered at once with the nearest names. False for "switch to", "bring up", "go
   * to" and the like: a name nothing matches goes on to the site grammar and the planner.
   */
  readonly strict: boolean;
  /**
   * True for "run": only an app's own name or a known alias opens it ("run VS Code"); a shared
   * word or a slip is a task ("run the script" is not Script Editor) and goes to the planner.
   */
  readonly exact?: true;
}

export const OPEN_MAX_NAME_WORDS = 5;

const STRICT_VERB = "(?:open up|open|launch)";
const VERB = `(?:${STRICT_VERB.slice(3, -1)}|start|switch to|switch over to|bring up|pull up|fire up|go to|load|run)`;
const NOUN = "(?:project|repo|repository|folder|directory|workspace|codebase|code base)";
const IN = "(?:in|with|using|on)";
/** Words that make the slot more than a name. */
const NOT_A_NAME =
  /\b(?:and|then|or|but|after|before|file|files|document|tab|window|call|new|it|this|that|these|those|here|there|me|for|to|from|about)\b/i;
/**
 * Words that make a slot a task ("the latest email", "the chat with Anna") unless the whole slot
 * is a name people use for an app ("chat GPT", "email").
 */
const LONG_NOT_A_NAME = /\b(?:email|emails|message|chat|chats)\b/i;
/**
 * A slot that starts with something to do is a task, not a name: "open LinkedIn and show my
 * notifications", "open the billing project and run the tests" go to the planner.
 */
const ACTION_START =
  /^(?:show|search|find|look|run|type|write|enter|click|press|tap|select|choose|send|reply|call|message|text|email|play|pause|stop|close|quit|delete|remove|read|check|scroll|copy|paste|make|create|add|change|turn|set|sign|log|share|save|print|join|go|navigate|watch|listen|tell|ask|book|buy|order|pay|post|upload|download|install|update|move|put|drag|record|take|start|do|get)\b/i;

/** Slots that are an object of the app, not an app. */
const OPEN_REFUSED = /^(?:up|over|the|my|our|a|an|settings for .*|a .*|an .*|new .*)$/i;
/**
 * Things inside the app in front that "open X" usually means. Without a noun such as "folder"
 * they go to the planner, which can see the screen; they are never matched as app names.
 */
export const IN_APP_OBJECTS =
  /^(?:menu|menus|settings|preferences|options|sidebar|side bar|inspector|console|downloads|history|bookmarks|inbox|drafts|notifications|profile|account|search|help|the menu|chat|chats|message|email message)$/i;

function cleanSlot(raw: string): string | null {
  // A trailing "app" stays: the matcher drops it, unless it is part of the name ("what's app").
  const s = raw.replace(/^(?:the|my|our)\s+/i, "").trim();
  const words = s.split(" ").filter(Boolean);
  if (
    !s ||
    words.length > OPEN_MAX_NAME_WORDS ||
    s.length > 60 ||
    !/^[\p{L}\p{N}][\p{L}\p{N} .'&+_-]*$/u.test(s) ||
    // A full stop belongs inside a name ("zoom.us"), never at a word's end: "Chrome. Open Zoom"
    // is two sentences.
    /\.(?:\s|$)/.test(s) ||
    NOT_A_NAME.test(s) ||
    // t98: no app name starts with a preposition: "open with e4" is a chess move.
    /^(?:with|by|on|in|at|into|onto)\b/i.test(s) ||
    // "latest email" is a task; "chat GPT", "my email" and "text messages" are names people use.
    (LONG_NOT_A_NAME.test(s) && APP_ALIASES[compactName(s)] === undefined) ||
    OPEN_REFUSED.test(s) ||
    /^(?:app|application)$/i.test(s)
  )
    return null;
  return s;
}

/**
 * The request with fillers, courtesy and spoken endings off, or null when it cannot be plain.
 * `openFiles.ts` reads file requests from the same plain words.
 */
export function plainOpen(text: string): string | null {
  if (typeof text !== "string" || text.length > 300 || /[\r\n"“”;]/.test(text)) return null;
  // Speech writes hesitations and courtesy with commas: "Um, open, uh, VS Code." and "Open
  // Zoom, please. Thanks." are plain; a comma anywhere else is not.
  const spoken = text
    // "Open... Chrome": a trailing-off is a pause, not a sentence end.
    .replace(/\s*(?:\.{2,}|…)\s*/g, " ")
    .replace(/(^|[\s,])(?:um+|uh+|erm|er|hmm+)(?=[\s,.!?]|$)[,.]?/gi, "$1")
    .replace(/[,.!?]?\s*\b(?:thanks|thank you)[.!]*\s*$/i, "")
    .replace(/,\s*(please|now|for me)\b/gi, " $1")
    // "Open the, uh, Chrome": the hesitation's comma after an article goes with it.
    .replace(/\b(the|my|our)\s*,\s*/gi, "$1 ")
    // "V.S. Code" is how speech writes initials.
    .replace(/(?<=^|[\s.])(\p{L})\.(?=\p{L}\.|\s|$)/gu, "$1")
    // "Open Chrome. Open Zoom." is two steps, as "and".
    .replace(new RegExp(`[.!?]\\s+(?=${VERB}\\s)`, "gi"), " and ")
    .replace(/\s+/g, " ")
    .replace(/^[\s,]+/, "")
    .replace(/^(?:(?:ok|okay|so|alright|all right|right|well|hey)[,]?\s+)+(?=\S)/i, "");
  const opened = withoutFillers(spoken);
  let s = (speedInstruction(spoken) ?? opened.text)
    .replace(/\s+/g, " ")
    .trim()
    .replace(new RegExp(`^(${VERB}),\\s*`, "i"), "$1 ");
  // Only the comma after a wake name goes with the fillers; any other comma is not plain.
  if (s.includes(",")) return null;
  // "Can you open Zoom?" is a request; any other question is not.
  if (opened.text.includes("?") && !(opened.asked && /^[^?]*\?+[.!]*$/.test(opened.text)))
    return null;
  for (;;) {
    const next = s
      .replace(/[.!?]+$/, "")
      .replace(/^please\s+/i, "")
      .replace(/\s+(?:please|for me|now|thanks|thank you|right now|real quick)$/i, "")
      .trim();
    if (next === s) break;
    s = next;
  }
  return s || null;
}

function folderStep(slot: string, app: string | null): OpenStep | null {
  // "the billing project", "my website repo", "project billing", "the folder called billing"
  const named = new RegExp(`^(?:the |my |our )?${NOUN} (?:called |named )?(.+)$`, "i").exec(slot);
  const trailing = new RegExp(`^(.+?) ${NOUN}$`, "i").exec(slot);
  const raw = named?.[1] ?? trailing?.[1];
  const name = raw === undefined ? null : cleanSlot(raw);
  if (raw !== undefined) return name ? { kind: "folder", name, app, noun: true } : null;
  const bare = cleanSlot(slot);
  return bare && app && !IN_APP_OBJECTS.test(bare)
    ? { kind: "folder", name: bare, app, noun: false }
    : null;
}

/** The app or folder a plain open names, or null to leave it to the site grammar and the planner. */
export function parseOpenRequest(text: string): OpenRequest | null {
  // "Run the test" and "run all tests" run tests in the editor in front; no app is called that.
  if (parseRunTests(text)) return null;
  const s = plainOpen(text);
  if (!s) return null;
  const go = new RegExp(`^(${VERB}) (.+)$`, "i").exec(s);
  if (!go) return null;
  const strict = new RegExp(`^${STRICT_VERB}$`, "i").test(go[1]!);
  const rest = go[2]!;
  // "Run VS Code" opens an app; "run the tests in VS Code" is a task for the planner.
  if (/^run$/i.test(go[1]!)) {
    if (new RegExp(` (?:and then|and|then|${IN.slice(3, -1)}) `, "i").test(` ${rest} `))
      return null;
    if (new RegExp(`\\b${NOUN}\\b`, "i").test(rest)) return null;
    const app = cleanSlot(rest);
    return app && !IN_APP_OBJECTS.test(app)
      ? { steps: [{ kind: "app", name: app }], strict, exact: true }
      : null;
  }
  // Two steps: "open VS Code and open the billing project", "launch Cursor then my website repo".
  const two = new RegExp(`^(.+?) (?:and then|and|then) (?:(${VERB}) )?(.+)$`, "i").exec(rest);
  if (two) {
    const [, head, verb, tail] = two as unknown as [string, string, string | undefined, string];
    // "... and run the tests", "... and go to my inbox" are tasks, whatever follows the verb.
    if (/^(?:run|go to)$/i.test(verb ?? "") || ACTION_START.test(tail.trim())) return null;
    const app = cleanSlot(head);
    const second = app ? folderStep(tail, null) : null;
    if (app && second && second.kind === "folder" && second.app === null)
      return {
        steps: [
          { kind: "app", name: app },
          { ...second, app },
        ],
        strict,
      };
    if (app && !second) {
      const other = cleanSlot(tail);
      if (other && other.toLowerCase() !== app.toLowerCase())
        return {
          steps: [
            { kind: "app", name: app },
            { kind: "app", name: other },
          ],
          strict,
        };
    }
    return null;
  }
  // "open the billing project in VS Code", "open billing in Cursor"
  const inApp = new RegExp(`^(.+?) ${IN} (?:the |my )?(.+)$`, "i").exec(rest);
  if (inApp) {
    const app = cleanSlot(inApp[2]!);
    const step = app ? folderStep(inApp[1]!, app) : null;
    return step ? { steps: [step], strict } : null;
  }
  const folder = folderStep(rest, null);
  if (folder) return { steps: [folder], strict };
  if (new RegExp(`\\b${NOUN}\\b`, "i").test(rest)) return null;
  const app = cleanSlot(rest);
  return app && !IN_APP_OBJECTS.test(app) ? { steps: [{ kind: "app", name: app }], strict } : null;
}
