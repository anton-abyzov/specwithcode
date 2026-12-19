/**
 * A small fixed English grammar that runs with no model and no network: scroll, tab switching,
 * zoom, key chords, clicks at the pointer, typing, opening an app or a well-known site, browser
 * shortcuts and a web search with a browser in front, two browser steps joined by "and", and
 * "again". A match becomes ordinary command lines, which still go through the line parser, the
 * safety gate and the mode. The whole request must match: anything extra goes to the planner.
 */
import { APP_ALIASES, BROWSER_BUNDLE_IDS, compactName } from "./appNames.ts";
import { LIVE_AGENT_MAX_SCROLL_PX } from "./limits.ts";
import { LIVE_AGENT_SPOKEN_FIRST, LIVE_AGENT_SPOKEN_SECOND } from "./names.ts";
import {
  LIVE_AGENT_FILE_EXTENSIONS,
  isVisitUrl,
  type AgentCommand,
  type WindowAction,
} from "./protocol.ts";
import { checkPlacement, readSlot, type PlaceDisplay, type WindowSlot } from "./windowSlots.ts";
import {
  allowedInMode,
  formatKeys,
  formatCommand,
  formatPlace,
  normalizeKey,
  parseChord,
  parseCommandLine,
  quoteText,
  straightenDelimiterQuotes,
  type FrameSize,
} from "./commandLines.ts";

export const INSTANT_NOTCH_PX = 120;
export const INSTANT_DEFAULT_NOTCHES = 3;
export const INSTANT_MAX_NOTCHES = 30;
/** t98: the most times a counted key ("press tab 3 times") repeats with no model. */
export const INSTANT_MAX_REPEAT = 10;
/** t98: one page of "scroll down 2 pages", as a share of the screen's height. */
export const INSTANT_PAGE_SHARE = 0.8;
export const INSTANT_LOT_NOTCHES = 8;
export const INSTANT_REPEAT_WINDOW_MS = 15_000;
export const INSTANT_MIN_REPEAT_PX = 40;
export const INSTANT_MAX_OPEN_WORDS = 4;
export const INSTANT_MAX_TYPE_WORDS = 6;
/** How long "put it back" or "undo that" means the last window change. */
export const INSTANT_WINDOW_UNDO_MS = 60_000;

export interface InstantContext {
  /** The pointer in frame pixels, or null when it is not over the captured display. */
  readonly pointer: { readonly x: number; readonly y: number } | null;
  /** A switch, bring-up or open target verified by the local app lookup. */
  readonly installedApp?: string;
  /**
   * An open target the local app lookup did not find. A known site opens in the browser instead;
   * any other name goes to the planner, which can look for it.
   */
  readonly missingApp?: string;
  readonly frame: FrameSize;
  readonly lastScroll?: { readonly dy: number; readonly atMs: number };
  readonly nowMs: number;
  /** The app in front. Browser shortcuts match only when it is a browser; unknown means not. */
  readonly app?: { readonly name: string; readonly bundleId: string };
  /** When a window step last finished, so "undo that" may mean that window. */
  readonly lastWindowAtMs?: number;
}

export interface InstantMatch {
  readonly lines: readonly string[];
  /** Kept typed so that model output can never invoke a layout by writing a command line. */
  readonly layout?: Extract<AgentCommand, { verb: "arrange" }>;
  /**
   * A window step for "this window" ("make it bigger", "put it back"), not one that names the
   * app in front ("maximize Chrome"). With Persi in front, "this window" was Persi's.
   */
  readonly deicticWindow?: true;
}

function arrange(layout: NonNullable<InstantMatch["layout"]>): InstantMatch {
  return { lines: [formatCommand(layout)], layout };
}

const CONNECTORS = new Set([
  "and",
  "then",
  "to",
  "the",
  "after",
  "before",
  "into",
  "on",
  "in",
  "at",
  "with",
  "for",
  "or",
  "but",
  "also",
]);
/** Extra words that join two app names; "plus" is a key name, so it is only a connector here. */
const OPEN_CONNECTORS = new Set([...CONNECTORS, "plus"]);
/** Unquoted text that starts like a description, not like the words to type. */
const DESCRIPTIVE_START = new Set([...CONNECTORS, "a", "an", "my", "some", "this", "that"]);
const OPEN_REFUSED = new Set([
  "tab",
  "window",
  "it",
  "this",
  "that",
  "up",
  "new tab",
  "new window",
]);

const words = (text: string): string[] => text.split(" ").filter(Boolean);
const hasConnector = (text: string): boolean =>
  words(text.toLowerCase()).some((word) => CONNECTORS.has(word));

function pointerIn(ctx: InstantContext): { x: number; y: number } | null {
  const p = ctx.pointer;
  if (!p) return null;
  const x = Math.round(p.x);
  const y = Math.round(p.y);
  return x >= 0 && y >= 0 && x < ctx.frame.width && y < ctx.frame.height ? { x, y } : null;
}

function scrollAt(ctx: InstantContext, dy: number): InstantMatch {
  const p = pointerIn(ctx) ?? {
    x: Math.floor(ctx.frame.width / 2),
    y: Math.floor(ctx.frame.height / 2),
  };
  return { lines: [`scroll ${p.x} ${p.y} 0 ${dy}`] };
}

function typeLine(rest: string): InstantMatch | null {
  // Exactly one quoted string; two quoted parts joined by a word go to the planner.
  // Quoted text is typed exactly as written, spaces included.
  const quoted = /^"([^"]*)"$/.exec(rest.trim());
  if (quoted) {
    const text = quoted[1]!;
    return text ? { lines: [`type ${quoteText(text)}`] } : null;
  }
  const text = rest.replace(/\s+/g, " ").replace(/\.$/, "").trim();
  const list = words(text.toLowerCase());
  if (
    list.length === 0 ||
    list.length > INSTANT_MAX_TYPE_WORDS ||
    /[",;]/.test(text) ||
    hasConnector(text) ||
    DESCRIPTIVE_START.has(list[0]!)
  )
    return null;
  return { lines: [`type ${quoteText(text)}`] };
}

const SPOKEN_PAIRS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bpage (up|down)\b/g, "page$1"],
  [/\b(up|down|left|right) arrow\b/g, "$1"],
  [/\barrow (up|down|left|right)\b/g, "$1"],
];

function chordFromSpeech(slot: string): string | null {
  let text = slot.toLowerCase();
  for (const [pattern, replacement] of SPOKEN_PAIRS) text = text.replace(pattern, replacement);
  const parts = text
    .split(/\s*\+\s*|\s+/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0 || parts.length > 5 || parts.some((part) => CONNECTORS.has(part)))
    return null;
  if (parts.some((part) => normalizeKey(part) === null)) return null;
  const keys = parseChord(parts.join("+"));
  return keys && keys.length > 0 ? formatKeys(keys) : null;
}

function appName(slot: string): string | null {
  const name = slot
    .replace(/^up\s+/i, "")
    .replace(/^(?:the|my)\s+/i, "")
    .replace(/\s+(?:app|application)$/i, "")
    .trim();
  const list = words(name.toLowerCase());
  if (
    list.length === 0 ||
    list.length > INSTANT_MAX_OPEN_WORDS ||
    name.length > 60 ||
    !/^[\p{L}\p{N} .'&+-]+$/u.test(name) ||
    list.some((word) => OPEN_CONNECTORS.has(word)) ||
    ["a", "an", "new"].includes(list[0]!) ||
    OPEN_REFUSED.has(list.join(" "))
  )
    return null;
  return name.toLowerCase() === "chrome" ? "Google Chrome" : name;
}

/** "Switch to dark mode" is only an app command if that app is installed. */
export function switchTarget(text: string): string | null {
  if (text.length > 300 || /[\r\n]/.test(text) || question(text)) return null;
  const match = /^(?:switch to|bring up) (.+)$/i.exec(
    withoutEnding(
      withoutCourtesy(text)
        .replace(/\s+/g, " ")
        .replace(/[.!?]+$/, ""),
    ),
  );
  return match ? appName(match[1]!) : null;
}

/** No model sees a possible direct command before the final transcript. Never use a
 * screen label as a command line. Only the integer from this observation crosses over. */
export function namedControl(text: string): string | null {
  if (text.length > 120 || /[\r\n,;"?]/.test(text)) return null;
  // Speech recognition often adds a final exclamation mark. Internal punctuation
  // and questions are not direct commands.
  const spoken = text
    .trim()
    .replace(/[.!]+$/u, "")
    .trim();
  if (spoken.includes("!")) return null;
  const match =
    /^(?:please )?(?:click|press|tap|find) (?:on )?(?:the )?(.+?)(?: please)?\.?$/i.exec(
      spoken.replace(/\s+/g, " "),
    );
  if (!match) return null;
  const name = match[1]!.trim().toLowerCase();
  // Descriptive searches like "find the email from Anna" are planner requests.
  if (
    /^(?:please\s+)?find\s/i.test(spoken) &&
    !/ (button|tab|link|menu item|item|menu)$/.test(name)
  )
    return null;
  if (
    !name ||
    /^(?:here|there|it|that|this)$/.test(name) ||
    /\b(?:and|then|or|before|after|instead|except|not|don't)\b/.test(name)
  )
    return null;
  return name;
}

export function matchNamedControl(
  text: string,
  elements: readonly { readonly role: string; readonly name: string; readonly n: number }[],
): InstantMatch | "ambiguous" | null {
  const label = namedControl(text);
  if (!label) return null;
  // Keep literal names (a control might itself be called "Save button"). A noun
  // can only abbreviate a matching role. Never choose between the two interpretations.
  const suffix = /^(.+?) (button|tab|link|menu item|item|menu)$/.exec(label);
  const targets = elements.filter(({ role, name }) => {
    if (
      !/^(?:AXButton|AXLink|AXCheckBox|AXRadioButton|AXSwitch|AXTab|AXMenuItem|AXPopUpButton|AXMenuButton)$/.test(
        role,
      )
    )
      return false;
    const shown = name.trim().replace(/\s+/g, " ").toLowerCase();
    if (shown === label) return true;
    // "Print menu item" can also mean the item literally named "Print menu".
    if (role === "AXMenuItem" && label === shown + " item") return true;
    if (!suffix || shown !== suffix[1]) return false;
    switch (suffix[2]) {
      case "button":
        return role.endsWith("Button");
      case "link":
        return role === "AXLink";
      case "tab":
        return role === "AXTab";
      case "item":
      case "menu item":
        return role === "AXMenuItem";
      case "menu":
        return role === "AXMenuButton" || role === "AXPopUpButton";
      default:
        return false;
    }
  });
  if (targets.length > 1) return "ambiguous";
  const action = /^(?:please )?find /i.test(text.trim().replace(/\s+/g, " ")) ? "point" : "press";
  return targets.length === 1 ? { lines: [action + " #" + targets[0]!.n] } : null;
}

/**
 * Spoken openings that carry no instruction: the wake name ("Hey Persi," "Jarvis," and how speech often
 * writes it), "can you", "please", "I want to". Only a comma right after the wake name goes; any
 * other comma stays and sends the phrase to the planner.
 */
const FIRST_NAME = LIVE_AGENT_SPOKEN_FIRST.join("|");
const SECOND_NAME = LIVE_AGENT_SPOKEN_SECOND.join("|");
/** "Persi", "Jarvis", "Persi Jarvis", "Percy, Jarvis" and the like, with an optional greeting. */
const WAKE_NAME = new RegExp(
  `^(?:(?:hey|hi|ok|okay)[,]? )?(?:(?:${FIRST_NAME})(?:[,]? (?:${SECOND_NAME}))?|(?:${SECOND_NAME}))(?:[,!.]+ ?| )`,
  "i",
);
const LEADING_FILLERS: readonly RegExp[] = [
  WAKE_NAME,
  /^(?:hey|ok|okay)[,]? (?=(?:can|could|would|will) you )/i,
  /^please /i,
  /^(?:i want to|i'd like to|i want you to|let's|just) /i,
];
const ASKED = /^(?:can|could|would|will) you (?:please )?/i;

/** The request without its spoken opening, and whether it was asked as "can you ...". */
export function withoutFillers(text: string): { readonly text: string; readonly asked: boolean } {
  let s = text.trim();
  let asked = false;
  for (;;) {
    let next = s;
    for (const pattern of LEADING_FILLERS) next = next.replace(pattern, "").trimStart();
    if (ASKED.test(next)) {
      asked = true;
      next = next.replace(ASKED, "").trimStart();
    }
    if (next === s) break;
    s = next;
  }
  return { text: s, asked };
}

// Share the cue grammar so a trailing "do it faster" never leaves "do it" in an app name.
const SPEED =
  /(?:speed (?:it|this) up|swarm (?:it|this)|do (?:it|this) faster|faster|quickly|real quick|quick|ultra[ -]?fast|as fast as possible|at (?:full|top|maximum) speed)/
    .source;
const SPEED_ONLY = new RegExp(String.raw`^${SPEED}(?: please)?[.!]*$`, "i");
const SPEED_PREFIX = new RegExp(String.raw`^${SPEED}(?: and)?\s*[:,]?\s+(.+)$`, "i");
const SPEED_SUFFIX = new RegExp(String.raw`(?:,\s*|\s+)${SPEED}(?: please)?[.!]*$`, "i");
const SPEED_ACTION =
  /^(?:open|launch|start|bring up|switch to|pull up|scroll|zoom|move|resize|click|press|select|show|find|play|create|make|draw|build|prepare|review|analyze|write|do|run|check|arrange|go to|put|tile|snap|split|maximize|minimize|close|quit|visit|navigate|describe|explain|summarize|fix|reply|send|watch|monitor)\s+/i;

function speedWords(text: string) {
  return withoutFillers(text.trim().replace(/^(?:(?:ok|okay|hey),?\s+)+/i, "")).text;
}

/** A follow-up changes the running task only. It never supplies an action of its own. */
export function isSpeedCue(text: string): boolean {
  return !/[\r\n?]/.test(text) && SPEED_ONLY.test(speedWords(text));
}

/** Return the instruction for local matching, or null when no explicit boost was requested. */
export function speedInstruction(text: string): string | null {
  if (
    /[\r\n?"“”‘’]|(?:^|\s)'|\b(?:how|phrase|words?|meaning|not|never|no|don['’]?t|without|type|say|called|named)\b/i.test(
      text,
    )
  )
    return null;
  const words = speedWords(text);
  const prefix = SPEED_PREFIX.exec(words);
  if (prefix && SPEED_ACTION.test(prefix[1]!)) return prefix[1]!;
  if (!SPEED_ACTION.test(words) || /\b(?:search|for|write)\b/i.test(words)) return null;
  const rest = words.replace(SPEED_SUFFIX, "").trimEnd();
  return rest !== words && SPEED_ACTION.test(rest) && !/\b(?:and|or|but|then)$/i.test(rest)
    ? rest
    : null;
}

function withoutCourtesy(text: string): string {
  let s = speedInstruction(text) ?? withoutFillers(text).text;
  for (;;) {
    // Only a bare "please" is dropped: "please, scroll down" keeps its comma, and a comma sends
    // the phrase to the planner.
    const next = s
      .replace(/^please\s+/i, "")
      .replace(/\s+please[.!]?$/i, "")
      .trim();
    if (next === s) break;
    s = next;
  }
  return s;
}

/** Spoken endings that add nothing; never stripped from text to type. */
function withoutEnding(text: string): string {
  let s = text;
  for (;;) {
    const next = s
      .replace(/[.!]+$/, "")
      .replace(/ (?:please|for me|now|thanks|thank you)$/i, "")
      .trim();
    if (next === s) return s;
    s = next;
  }
}

/** "Can you switch to Notes?" is a request; any other question goes to the planner. */
function question(text: string): boolean {
  return text.includes("?") && !(withoutFillers(text).asked && /^[^?]*\?+[.!]*$/.test(text.trim()));
}

/** A repeat is a local reference even if it has expired or the window changed. */
export function scrollRepeat(text: string): "same" | "smaller" | null {
  if (text.length > 300 || /[\r\n]/.test(text)) return null;
  let s = withoutCourtesy(text)
    .replace(/\s+/g, " ")
    .replace(/[.!?]+$/, "")
    .trim();
  // Spoken follow-up after a scroll. Strip fillers only for a complete scroll repeat.
  s = s.replace(
    /^(?:ok(?:ay)?,? ){1,2}(?=(?:a (?:little )?bit more|a little more|scroll more)$)/i,
    "",
  );
  const repeat =
    /^(?:(again|repeat|repeat that|once more|one more time|keep going|keep scrolling|scroll more|more)|((?:a )?(?:little |tiny )?bit more|a little more))$/.exec(
      s.toLowerCase(),
    );
  return repeat ? (repeat[1] ? "same" : "smaller") : null;
}

// ---------------------------------------------------------------------------------------------
// Sites

/**
 * Well-known sites by their spoken name, spaces and hyphens removed ("Linked In" and "linked-in"
 * are both `linkedin`). Every value is a public https origin `visit` accepts.
 */
export const KNOWN_SITES: Readonly<Record<string, string>> = {
  linkedin: "https://www.linkedin.com/",
  youtube: "https://www.youtube.com/",
  google: "https://www.google.com/",
  gmail: "https://mail.google.com/",
  googlemaps: "https://maps.google.com/",
  googledrive: "https://drive.google.com/",
  googledocs: "https://docs.google.com/",
  googlecalendar: "https://calendar.google.com/",
  github: "https://github.com/",
  twitter: "https://x.com/",
  facebook: "https://www.facebook.com/",
  instagram: "https://www.instagram.com/",
  reddit: "https://www.reddit.com/",
  wikipedia: "https://www.wikipedia.org/",
  amazon: "https://www.amazon.com/",
  netflix: "https://www.netflix.com/",
  slack: "https://app.slack.com/",
  notion: "https://www.notion.so/",
  figma: "https://www.figma.com/",
  outlook: "https://outlook.live.com/",
};

/** The browsers a request may name, spoken name to app name. */
const BROWSERS: Readonly<Record<string, string>> = {
  chrome: "Google Chrome",
  "google chrome": "Google Chrome",
  safari: "Safari",
  firefox: "Firefox",
  "mozilla firefox": "Firefox",
  arc: "Arc",
  brave: "Brave Browser",
  edge: "Microsoft Edge",
  "microsoft edge": "Microsoft Edge",
};
const BROWSER =
  "(google chrome|chrome|safari|mozilla firefox|firefox|arc|brave|microsoft edge|edge)";
const GO = "(?:open|go to|visit|navigate to|load|pull up|bring up)";

/** Known site origins by host, so "linkedin.com" opens the same page as "LinkedIn". */
const SITE_HOSTS: ReadonlyMap<string, string> = new Map(
  Object.values(KNOWN_SITES).map((origin) => [
    new URL(origin).hostname.replace(/^www\./, ""),
    origin,
  ]),
);

/** Words after a name that make it a page on the web: "LinkedIn page", "the Verge web site". */
const WEB_WORDS = "(?:web ?site|web ?page|home ?page|main page|site|pages?)";
/** Places inside a site people name after it: "LinkedIn profile", "GitHub notifications". */
const SITE_PLACES =
  /^(?:profile|feed|home|inbox|notifications|messages|jobs|settings|account|login|sign in)$/;

/**
 * Whether a name someone asked to open is a page on the web and not an app: it ends in a web
 * word ("the Lincoln page", "LinkedIn profile page") or is a place at a known site ("LinkedIn
 * profile"). Such a name that is no known site is the planner's to find, never "no such app".
 */
export function namesWebPage(name: string): boolean {
  if (typeof name !== "string" || name.length > 100) return false;
  const s = name.toLowerCase().replace(/\s+/g, " ").trim();
  return new RegExp(`\\S\\s${WEB_WORDS}$`).test(s) || namesSitePlace(s);
}

/** Whether a name is a place at a known site: "LinkedIn profile", "linked in messages". */
export function namesSitePlace(name: string): boolean {
  if (typeof name !== "string" || name.length > 100) return false;
  const s = name.toLowerCase().replace(/\s+/g, " ").trim();
  const words = s.replace(/^(?:the |my )/, "").split(/[\s-]+/);
  for (let lead = 1; lead <= 2 && lead < words.length; lead++) {
    const site = words.slice(0, lead).join("");
    if (KNOWN_SITES[site] !== undefined && SITE_PLACES.test(words.slice(lead).join(" ")))
      return true;
  }
  return false;
}

/**
 * Source and manifest file extensions that no site's name ends in. The ones that are also
 * country sites (py, rs, md) are left out: "docs.rs" is a site.
 */
const SOURCE_FILE_ENDINGS: ReadonlySet<string> = new Set(
  LIVE_AGENT_FILE_EXTENSIONS.filter((ext) => !["py", "rs", "md"].includes(ext)),
);

/** Entry file names that end like a country site (`ENTRY_FILES` in openFiles.ts). */
export const ENTRY_FILE_HOSTS: ReadonlySet<string> = new Set([
  "main.py",
  "app.py",
  "manage.py",
  "main.rs",
]);

const PERSI_GITHUB_URL = "https://github.com/anton-abyzov/persi";
const PERSI_RELEASES_URL = "https://github.com/anton-abyzov/persi/releases";
const PERSI_TARGET = "(?:the )?persi(?: (?:jarvis|app))?(?:'s)?";
const GITHUB_NAME = "git[\\s-]?hub";
const GITHUB_HOST = `${GITHUB_NAME}(?:\\.com)?`;
const RELEASES_PHRASE = "releases?(?: notes)?";
const FOR_PERSI = `(?:(?:(?:as|just) )?for|of) ${PERSI_TARGET}`;
const PERSI_RELEASES_DIRECT = new RegExp(
  `^(?:(?:https?:\\/\\/)?(?:www\\.)?github\\.com\\/anton-abyzov\\/persi\\/releases\\/?$` +
    `|${PERSI_TARGET} (?:${GITHUB_NAME} )?${RELEASES_PHRASE}(?: ${WEB_WORDS})?(?: (?:on|in) ${GITHUB_HOST})?(?: ${WEB_WORDS})?$` +
    `|(?:the )?(?:${GITHUB_NAME} )?${RELEASES_PHRASE}(?: ${WEB_WORDS})?(?: (?:on|in) ${GITHUB_HOST})? ${FOR_PERSI}(?: (?:on|in) ${GITHUB_HOST})?$)`,
);
const PERSI_GITHUB_DIRECT = new RegExp(
  `^(?:(?:https?:\\/\\/)?(?:www\\.)?github\\.com\\/anton-abyzov\\/persi\\/?$` +
    `|${PERSI_TARGET}(?: (?:repo|repository|project))? on ${GITHUB_HOST}$` +
    `|${PERSI_TARGET} ${GITHUB_NAME}(?: (?:repo|repository|${WEB_WORDS}))?$` +
    `|(?:the )?${GITHUB_NAME} (?:repo|repository|${WEB_WORDS}) ${FOR_PERSI}$)`,
);

function persiGitHubUrl(slot: string): string | null {
  const normalized = slot
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\s+/g, " ")
    .replace(/\s+dot\s+/g, ".")
    .trim();
  if (PERSI_RELEASES_DIRECT.test(normalized)) return PERSI_RELEASES_URL;
  if (PERSI_GITHUB_DIRECT.test(normalized)) return PERSI_GITHUB_URL;
  return null;
}

/** A spoken or written site: a known name or a literal domain ("x.com", "x dot com"). */
export function siteUrl(slot: string): string | null {
  // Official Persi destinations on GitHub only; unrelated repositories and bare "releases" pass through.
  const persiDestination = persiGitHubUrl(slot);
  if (persiDestination) return persiDestination;
  const written = slot
    .toLowerCase()
    .replace(new RegExp(`\\s+${WEB_WORDS}$`), "")
    .replace(/\s+dot\s+/g, ".")
    .trim();
  // "The" and "my" go before a name only: "the verge dot com" is not verge.com.
  const known = KNOWN_SITES[written.replace(/^(?:the |my )/, "").replace(/[\s-]+/g, "")];
  if (known) return known;
  const spoken = written;
  const domain =
    /^(?:https?:\/\/)?(?:www\.)?((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24})\/?$/.exec(
      spoken,
    );
  if (!domain) return null;
  const host = domain[1]!;
  // "index.ts", "main.go", "package.json" are files: no site ends in a source file's extension.
  // "main.py" and "app.py" are a project's entry files, never the sites of Paraguay.
  if (SOURCE_FILE_ENDINGS.has(host.slice(host.lastIndexOf(".") + 1)) || ENTRY_FILE_HOSTS.has(host))
    return null;
  const url = SITE_HOSTS.get(host) ?? `https://${spoken.includes("www.") ? "www." : ""}${host}/`;
  return isVisitUrl(url) ? url : null;
}

export interface SiteRequest {
  readonly url: string;
  /** The browser the request names, or null for the default browser. */
  readonly app: string | null;
}

/** Courtesy words speech recognition and people put around a request, in lower case. */
function plainRequest(text: string): string | null {
  if (text.length > 300 || /[\r\n"]/.test(text) || question(text)) return null;
  const s = withoutEnding(
    withoutCourtesy(text.replace(/\s+/g, " "))
      .toLowerCase()
      .replace(/[.!?]+$/, ""),
  );
  return /[,;?]/.test(s) ? null : s;
}

/**
 * A request that only opens a site, with no model: "open LinkedIn", "open linkedin.com", "go to
 * x.com", "open LinkedIn in Safari", "open Chrome and go to LinkedIn", "open a new tab with
 * YouTube", "open a Google Chrome tab and open LinkedIn". Anything after the site ("open LinkedIn
 * and message Anna") is not one: the slot must be a site and nothing else.
 */
export function matchSite(text: string): SiteRequest | null {
  const s = plainRequest(text);
  if (!s) return null;
  const browser = (name: string | undefined) => (name ? BROWSERS[name]! : null);
  const tab = `(?:a |the )?(?:new )?(?:${BROWSER} )?(?:tab|window)`;
  const forms: ReadonlyArray<readonly [RegExp, (m: RegExpExecArray) => SiteRequest | null]> = [
    // "open a new Chrome tab and go to LinkedIn", "open a tab with YouTube in Safari"
    [
      new RegExp(
        `^open ${tab}(?: in ${BROWSER})? (?:with|for|to|on|and (?:then )?${GO}) (.+?)(?: in ${BROWSER})?$`,
      ),
      (m) => site(m[3]!, browser(m[1] ?? m[2] ?? m[4])),
    ],
    // "open Chrome and go to LinkedIn", "in Safari open x.com"
    [
      new RegExp(`^(?:open|launch|start) ${BROWSER} (?:and |then |and then )${GO} (.+)$`),
      (m) => site(m[2]!, browser(m[1])),
    ],
    [new RegExp(`^(?:in|on|using) ${BROWSER} ${GO} (.+)$`), (m) => site(m[2]!, browser(m[1]))],
    // "open LinkedIn", "go to x.com in Chrome", "open YouTube in a new tab"
    [
      new RegExp(`^${GO} (.+?)(?: (?:in|on) ${tab})?(?: (?:in|on|with|using) ${BROWSER})?$`),
      (m) => site(m[1]!, browser(m[2] ?? m[3])),
    ],
  ];
  for (const [pattern, read] of forms) {
    const match = pattern.exec(s);
    if (!match) continue;
    const found = read(match);
    if (found) return found;
  }
  return null;
}

function site(slot: string, app: string | null): SiteRequest | null {
  const url = siteUrl(slot.trim());
  return url ? { url, app } : null;
}

/** The app name a plain "open X" or "switch to X" names, for the local app lookup. */
export function launchTarget(text: string): string | null {
  const target = switchTarget(text);
  if (target) return target;
  if (text.length > 300 || /[\r\n"]/.test(text) || question(text)) return null;
  const spoken = withoutEnding(
    withoutCourtesy(text)
      .replace(/\s+/g, " ")
      .replace(/[.!?]+$/, ""),
  );
  if (/[,;]/.test(spoken)) return null;
  const open = /^(?:open|launch) (.+)$/i.exec(spoken);
  return open ? appName(open[1]!) : null;
}

/**
 * Whether the request only opens an app or a site, so its first look may bring forward the app
 * behind Persi or a protected app (`observe.yield` "any"): nothing is typed or clicked there.
 */
export function onlyLaunches(text: string): boolean {
  return matchSite(text) !== null || launchTarget(text) !== null;
}

/**
 * The lines for a phrase the grammar covers, or null to send it to the planner. Click needs the
 * pointer over the captured display; "again" needs a scroll in the last 15 seconds.
 */
export function matchInstant(text: string, ctx: InstantContext): InstantMatch | null {
  if (typeof text !== "string" || text.length > 300 || /[\r\n]/.test(text)) return null;
  const repeat = scrollRepeat(text);
  if (repeat) {
    const last = ctx.lastScroll;
    if (!last || last.dy === 0) return null;
    const age = ctx.nowMs - last.atMs;
    if (age < 0 || age > INSTANT_REPEAT_WINDOW_MS) return null;
    const size =
      repeat === "same"
        ? Math.abs(last.dy)
        : Math.max(INSTANT_MIN_REPEAT_PX, Math.round(Math.abs(last.dy) / 2));
    return scrollAt(ctx, Math.sign(last.dy) * size);
  }

  let s = withoutCourtesy(text);
  // Typed text keeps its own spacing, curly quotes and apostrophes; only delimiters are
  // straightened, and only the rest of the grammar collapses spaces.
  const typed = /^type\s+(.+)$/is.exec(straightenDelimiterQuotes(s));
  if (typed) return typeLine(typed[1]!);
  s = s
    .replace(/\s+/g, " ")
    .replace(/[\u201c\u201d\u201e\u201f]/g, '"')
    .replace(/[\u2018\u2019]/g, "'");

  s = withoutEnding(s.replace(/[.!?]+$/, "").trim());
  // Window places may list several windows with commas: "chess top left, Sublime on the right".
  const placed = question(text) ? null : placeMatch(s, ctx);
  if (placed) return placed;
  if (!s || /[,;"]/.test(s)) return null;
  const lower = s.toLowerCase();
  const isQuestion = question(text);

  // Only the explicitly named pair may contain a conjunction. Never infer
  // a second app from the desktop, a tab, or a planner's suggestion.
  const pair =
    /^(?:put|tile|split|arrange) (.+?) and (.+?) (?:side by side|50[\/ -]50|fifty fifty)$/i.exec(s);
  if (pair && !isQuestion) {
    const left = appName(pair[1]!),
      right = appName(pair[2]!);
    if (!left || !right || left.toLowerCase() === right.toLowerCase()) return null;
    return arrange({ verb: "arrange", layout: "pair", apps: [left, right] });
  }
  // "put Chrome on the left and Notes on the right": the same pair, each app on its named side.
  const sides =
    /^(?:put|move|place|snap|tile) (.+?) (?:on|to) (?:the )?(left|right)(?: side| half)? and (.+?) (?:on|to) (?:the )?(left|right)(?: side| half)?$/i.exec(
      s,
    );
  if (sides && !isQuestion && sides[2]!.toLowerCase() !== sides[4]!.toLowerCase()) {
    const first = appName(sides[1]!),
      second = appName(sides[3]!);
    if (!first || !second || first.toLowerCase() === second.toLowerCase()) return null;
    const apps: [string, string] =
      sides[2]!.toLowerCase() === "left" ? [first, second] : [second, first];
    return arrange({ verb: "arrange", layout: "pair", apps });
  }
  const half =
    /^(?:(?:put|move|snap|tile) (?:this(?: window)?|the window|it) (?:on|to) (?:the )?|(?:tile|snap) )(left|right)(?: half)?$/.exec(
      lower,
    );
  if (half && !isQuestion && /\b(?:window|half|snap|tile)\b/.test(lower))
    return arrange({ verb: "arrange", layout: half[1] === "left" ? "left" : "right", apps: [] });
  const resize = isQuestion ? null : windowAction(lower, ctx);
  if (resize)
    return {
      lines: [`window ${resize.action}`],
      ...(resize.named ? {} : { deicticWindow: true as const }),
    };

  const scrolled = scrollLines(lower, ctx);
  if (scrolled) return { lines: scrolled };
  const counted = isQuestion ? null : countedKeys(lower);
  if (counted) return { lines: counted };

  const zoom = /^zoom (in|out)$/.exec(lower);
  if (zoom) return { lines: [zoom[1] === "in" ? "press cmd+=" : "press cmd+-"] };

  const browser = !isQuestion && isBrowser(ctx.app);
  if (browser) {
    const keys = browserShortcut(lower) ?? webSearch(lower, false);
    if (keys) return { lines: keys };
  }

  const press = /^press (?:the )?(.+?)(?: (?:key|keys))?$/.exec(lower);
  if (press) {
    const chord = chordFromSpeech(press[1]!);
    return chord ? { lines: [`press ${chord}`] } : null;
  }

  const click =
    /^(click|left click|double click|double-click|doubleclick|right click|right-click|rightclick)(?: (?:here|there|it|that|this))?$/.exec(
      lower,
    );
  if (click) {
    const p = pointerIn(ctx);
    if (!p) return null;
    const kind = click[1]!;
    if (kind.startsWith("double")) return { lines: [`double ${p.x} ${p.y}`] };
    if (kind.startsWith("right")) return { lines: [`click ${p.x} ${p.y} right`] };
    return { lines: [`click ${p.x} ${p.y}`] };
  }

  const target = switchTarget(text);
  if (target && target === ctx.installedApp) return { lines: [`open ${quoteText(target)}`] };
  const open = /^(?:open|launch) (.+)$/i.exec(s);
  const name = open && !isQuestion ? appName(open[1]!) : null;
  // An installed app wins over a site of the same name: "open Slack" opens the Slack app.
  if (name && name === ctx.installedApp) return { lines: [`open ${quoteText(name)}`] };
  const page = matchSite(text);
  if (page) return { lines: [visitLine(page)] };
  // A name the lookup did not find may still be an app it cannot see; the planner looks for it.
  if (name && name !== ctx.missingApp) return { lines: [`open ${quoteText(name)}`] };

  if (browser) {
    const both = joined(lower, ctx);
    if (both) return { lines: both };
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Window places (t83 contract, section 3.6)

const SLOT_WORDS =
  "(?:(?:top|bottom|upper|lower) (?:left|right)(?: quarter| corner)?|(?:left|right) two thirds|(?:left|middle|center|centre|right|top|bottom) third|(?:left|right|top|bottom)(?: half| side)?|center|centre|middle)";
const DISPLAY_WORDS =
  "(?:the |my )?(?:main|primary|other|second|external|next) (?:display|screen|monitor)|(?:display|screen|monitor) [1-9]";
const PLACE_VERB = "(?:put|move|place|snap|tile|throw)";
const EXPLICIT_PLACE_VERB = /^(?:snap|tile)$/i;
const EXPLICIT_WINDOW_SLOT = /\b(?:half|thirds?|quarter|corner|side)\b/i;
const ARTICLE_PREFIX = /^(?:the|a|an|my)\s+/i;
const EXPLICIT_FRONT_WINDOW = /^(?:this window|that window|the window|this app)$/i;
const FRONT_WINDOW = /^(?:this|it|that|this window|that window|the window|this app)$/i;

/** A spoken slot to a slot, or null. */
function spokenSlot(text: string): WindowSlot | null {
  const t = text
    .toLowerCase()
    .replace(/ (?:side|corner)$/, "")
    .replace(/^centre/, "center")
    .replace(/^center third$/, "middle third");
  const slot = readSlot(t);
  return slot === "same" ? null : slot;
}

/** "my main monitor", "the other screen", "display 2". */
function spokenDisplay(text: string): PlaceDisplay | null {
  const t = text.toLowerCase().replace(/^(?:the|my) /, "");
  const n = /^(?:display|screen|monitor) ([1-9])$/.exec(t);
  if (n) return Number(n[1]);
  if (/^(?:main|primary) /.test(t)) return "main";
  if (/^(?:other|second|external|next) /.test(t)) return "other";
  return null;
}

/** The app a place phrase names: the front app for "this", else a short app name. */
function placeApp(
  text: string,
  ctx: InstantContext,
  opts: { readonly allowArticle?: boolean } = {},
): { readonly app: string; readonly explicitWindow: boolean } | null {
  const trimmed = text.trim();
  if (FRONT_WINDOW.test(trimmed)) {
    const app = ctx.app?.name.trim() || "";
    return app ? { app, explicitWindow: EXPLICIT_FRONT_WINDOW.test(trimmed) } : null;
  }
  const windowNoun = /^(?:(?:the|my)\s+)?(.+?)\s+(?:window|app)$/i.exec(trimmed);
  if (windowNoun) {
    const app = appName(windowNoun[1]!);
    return app ? { app, explicitWindow: true } : null;
  }
  if (!opts.allowArticle && ARTICLE_PREFIX.test(trimmed)) return null;
  const app = appName(trimmed);
  return app ? { app, explicitWindow: false } : null;
}

/**
 * `place` lines for a window-place phrase, or null. Halves of the front window, a side-by-side
 * pair on the same display and filling the front window stay with `arrange` and `window`.
 */
function placeMatch(s: string, ctx: InstantContext): InstantMatch | null {
  const lines = (asks: readonly { app: string; slot: WindowSlot; display: PlaceDisplay }[]) => {
    const targets = asks.map((ask) => ({ ...ask, bundleId: ask.app.toLowerCase(), title: null }));
    if (checkPlacement(targets) !== null) return null;
    return {
      lines: asks.map((ask) =>
        formatPlace({ app: ask.app, title: null, slot: ask.slot, display: ask.display }),
      ),
    };
  };
  const pair = new RegExp(
    `^(?:(?:put|tile|split|arrange) )?(.+?) and (.+?) (?:side by side|50[/ -]50|fifty fifty) (?:on|to) (${DISPLAY_WORDS})$`,
    "i",
  ).exec(s);
  if (pair) {
    const left = placeApp(pair[1]!, ctx);
    const right = placeApp(pair[2]!, ctx);
    const display = spokenDisplay(pair[3]!);
    if (!left || !right || display === null) return null;
    return lines([
      { app: left.app, slot: "left", display },
      { app: right.app, slot: "right", display },
    ]);
  }
  const parts = s.split(
    /\s*,\s*(?:and\s+)?|\s+and\s+(?=\S+(?:\s+\S+)?\s+(?:on |to |in )?(?:the )?(?:top|bottom|upper|lower|left|right|middle|center|centre))/i,
  );
  if (parts.length >= 2 && parts.length <= 4 && s.includes(",")) {
    const asks = [];
    for (const [i, raw] of parts.entries()) {
      const part = i === 0 ? raw.replace(new RegExp(`^${PLACE_VERB} `, "i"), "") : raw;
      const m = new RegExp(`^(.+?) (?:(?:on|to|in) )?(?:the )?(${SLOT_WORDS})$`, "i").exec(part);
      const app = m ? placeApp(m[1]!, ctx, { allowArticle: true }) : null;
      const slot = m ? spokenSlot(m[2]!) : null;
      if (!app || !slot) return null;
      asks.push({ app: app.app, slot, display: "same" as const });
    }
    return lines(asks);
  }
  if (/[,;"]/.test(s)) return null;
  const single = new RegExp(
    `^(${PLACE_VERB}) (.+?) (?:on|to|in|into) (?:the )?(${SLOT_WORDS})(?: (?:of|on) (${DISPLAY_WORDS}))?$`,
    "i",
  ).exec(s);
  if (single) {
    const verb = single[1]!;
    const rawTarget = single[2]!;
    const slotText = single[3]!;
    const target = placeApp(rawTarget, ctx);
    const slot = spokenSlot(slotText);
    const display = single[4] === undefined ? "same" : spokenDisplay(single[4]);
    if (!target || !slot || display === null) return null;
    // A single bare direction like "move the card to the top" or "move knight to the left"
    // belongs to the planner unless the phrase clearly names a window layout, display or window.
    if (
      display === "same" &&
      !target.explicitWindow &&
      !EXPLICIT_PLACE_VERB.test(verb) &&
      !EXPLICIT_WINDOW_SLOT.test(slotText)
    )
      return null;
    // The front window's halves stay with `arrange`, which checks the window it moves.
    if (
      FRONT_WINDOW.test(rawTarget.trim()) &&
      display === "same" &&
      (slot === "left" || slot === "right")
    )
      return null;
    return lines([{ app: target.app, slot, display }]);
  }
  const moved = new RegExp(`^${PLACE_VERB} (.+?) (?:on|to|onto) (${DISPLAY_WORDS})$`, "i").exec(s);
  if (moved) {
    const target = placeApp(moved[1]!, ctx);
    const display = spokenDisplay(moved[2]!);
    if (!target || display === null) return null;
    return lines([{ app: target.app, slot: "same", display }]);
  }
  return null;
}

/** The front window, said in any of the ways people point at it. */
const WINDOW_OBJECT = "(?:it|this|that|(?:this|that|the|my) (?:window|app))";
const O = WINDOW_OBJECT;
const SIZE_STEP = "(?:a (?:little |tiny )?bit |a little |slightly |much )?";

/** Window phrases with no app name. Anything else, like "make the text bigger", is not one. */
const WINDOW_PHRASES: ReadonlyArray<readonly [RegExp, WindowAction]> = [
  [/^(?:exit|leave|quit|get out of|turn off) (?:the )?full screen(?: mode)?$/, "exit"],
  [new RegExp(`^(?:take|get) ${O} out of full screen(?: mode)?$`), "exit"],
  [new RegExp(`^maximize(?: ${O})?$`), "full"],
  [new RegExp(`^max ${O}$`), "full"],
  [new RegExp(`^(?:go |enter |turn on )?full screen(?: mode)?(?: ${O})?$`), "full"],
  [new RegExp(`^(?:make|put|switch|turn) ${O} (?:in |into |to )?full screen(?: mode)?$`), "full"],
  [new RegExp(`^make ${O} (?:the |take up the |cover the )?(?:entire|whole|full) screen$`), "full"],
  [
    new RegExp(
      `^(?:make ${O} )?fill (?:the |my )?(?:whole |entire )?(?:screen|space|display)(?: (?:but |and )?keep(?:ing)? the menu bar)?$`,
    ),
    "fill",
  ],
  [/^keep the menu bar$/, "fill"],
  [new RegExp(`^(?:make ${O} )?${SIZE_STEP}(?:bigger|larger)$`), "bigger"],
  [new RegExp(`^make ${O} big$`), "bigger"],
  [new RegExp(`^(?:expand|enlarge|grow)(?: ${O})?(?: a (?:little )?bit)?$`), "bigger"],
  [new RegExp(`^(?:make ${O} )?${SIZE_STEP}smaller$`), "smaller"],
  [new RegExp(`^make ${O} small$`), "smaller"],
  [new RegExp(`^shrink(?: ${O})?(?: a (?:little )?bit)?$`), "smaller"],
  [/^restore (?:the |this |my )?window(?: size)?$/, "restore"],
  [/^put (?:the |this |my )window back$/, "restore"],
];

/** Only right after a window step: on its own "undo that" may mean an edit. */
const WINDOW_UNDO = /^undo (?:that|it)$/;

/**
 * "Put it back" and its kin always mean Persi's last window change: the helper restores it or
 * says there is nothing to put back. A planner would only guess (t91 pressed an unrelated tab).
 */
const PUT_BACK = new RegExp(
  `^(?:put ${O} back|restore (?:it|that)|change ${O} back|back to the (?:old|previous|original|last) size)$`,
);

/** How speech often writes window words. Only the window grammar reads these. */
function heardWindowWords(lower: string): string {
  return lower
    .replace(/\bmaxim(?:um|al)? (?:eyes|ice|ize|ise)\b/g, "maximize")
    .replace(/\bmaximi[sz]e\b/g, "maximize")
    .replace(/\b(?:full|fool|foul) (?:scream|screen)\b/g, "full screen")
    .replace(/\bfull-?screen\b/g, "full screen")
    .replace(/\bhole screen\b/g, "whole screen");
}

/** Only whole window requests. Never turn a model line or a compound instruction into a pick. */
export function windowRequest(
  text: string,
): { action: WindowAction; name?: string; front: boolean } | null {
  if (text.length > 300 || /[,;"\r\n]/.test(text) || question(text)) return null;
  const said = heardWindowWords(
    withoutEnding(
      withoutCourtesy(text)
        .replace(/\s+/g, " ")
        .replace(/[.!?]+$/, "")
        .trim(),
    ).toLowerCase(),
  );
  for (const [pattern, action] of WINDOW_PHRASES) {
    if (pattern.test(said)) return { action, front: /\b(?:window|app)\b/.test(said) };
  }
  const named =
    /^(?:maximize|max) (.+)$/.exec(said) ??
    /^(?:make|put|turn) (.+?) (?:in |into |to )?full screen$/.exec(said);
  const size = /^make (.+?) (bigger|larger|smaller|wider)$/.exec(said);
  const target = (named ?? size)?.[1];
  if (!target || /\b(?:and|then|or|but)\b/.test(target)) return null;
  const action = named ? "full" : size?.[2] === "smaller" ? "smaller" : "bigger";
  if (FRONT_WINDOW.test(target)) return { action, front: EXPLICIT_FRONT_WINDOW.test(target) };
  const name = target.replace(/^(?:the |my )?(.+) (?:window|app)$/, "$1");
  // A bare size request usually concerns the current document ("make column A wider").
  // Only route known app names here. Other named windows must say "window" or "app".
  if (
    size &&
    name === target &&
    !Object.hasOwn(APP_ALIASES, compactName(name)) &&
    !/^(?:notes|safari|finder|preview|pages|numbers|keynote|photos|music|xcode|cursor)$/.test(name)
  )
    return null;
  if (!name || /^(?:it|this|that|the|my|your)(?: |$)/.test(name)) return null;
  return { action, name, front: false };
}

/** Whether a spoken app name is the app in front, by its own name or a known alias. */
export function namesFrontApp(slot: string, app: InstantContext["app"]): boolean {
  const name = appName(slot);
  if (!name || !app) return false;
  const key = compactName(name);
  if (!key) return false;
  if (key === compactName(app.name)) return true;
  const bundle = app.bundleId.toLowerCase();
  return (APP_ALIASES[key] ?? []).some((id) => id.toLowerCase() === bundle);
}

/**
 * Whether a request names the app in front anywhere in its words, by its own name or a known
 * alias ("make the Chrome window wider"). A planned window step past Persi acts only then.
 */
export function namesAppIn(text: string, app: InstantContext["app"]): boolean {
  if (!app || text.length > 300) return false;
  const list = words(
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{N} .'&+-]+/gu, " ")
      .replace(/[.]+(?=\s|$)/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
  );
  for (let start = 0; start < list.length; start++)
    for (let end = start + 1; end <= Math.min(list.length, start + 4); end++)
      if (namesFrontApp(list.slice(start, end).join(" "), app)) return true;
  return false;
}

/**
 * A size change for the front window, or null. A named app counts only when it is in front: the
 * planner opens any other app first, and a window is never picked by its title.
 */
function windowAction(
  lower: string,
  ctx: InstantContext,
): { readonly action: WindowAction; readonly named: boolean } | null {
  const said = heardWindowWords(lower);
  for (const [pattern, action] of WINDOW_PHRASES)
    if (pattern.test(said)) return { action, named: false };
  if (PUT_BACK.test(said)) return { action: "restore", named: false };
  if (WINDOW_UNDO.test(said)) {
    const at = ctx.lastWindowAtMs;
    const age = at === undefined ? -1 : ctx.nowMs - at;
    return age >= 0 && age <= INSTANT_WINDOW_UNDO_MS ? { action: "restore", named: false } : null;
  }
  const named =
    /^(?:maximize|max) (.+)$/.exec(said) ??
    /^(?:make|put|turn) (.+?) (?:in |into |to )?full screen$/.exec(said);
  return named && namesFrontApp(named[1]!, ctx.app) ? { action: "full", named: true } : null;
}

/** Scroll up or down by notches, or as far as one scroll goes ("scroll to the top"). */
function scrollLines(lower: string, ctx: InstantContext): string[] | null {
  const scroll =
    /^scroll (up|down)(?: (?:by )?(\d+)(?: (?:times|notches|steps|lines|clicks))?| (a little bit|a little|a bit|a lot|more))?$/.exec(
      lower,
    );
  if (scroll) {
    const amount = scroll[3];
    const notches = scroll[2]
      ? Number(scroll[2])
      : amount === "a lot"
        ? INSTANT_LOT_NOTCHES
        : amount && amount !== "more"
          ? 1
          : INSTANT_DEFAULT_NOTCHES;
    if (notches < 1 || notches > INSTANT_MAX_NOTCHES) return null;
    return scrollAt(ctx, (scroll[1] === "up" ? -1 : 1) * notches * INSTANT_NOTCH_PX).lines.slice();
  }
  // A wheel scroll, not Cmd+Up: keys would move the caret instead when a field has focus.
  const end =
    /^(?:scroll (?:all the way |right )?(?:up |down |back )?(?:to )?(?:the )?(?:very )?(top|bottom|end|beginning|start)|(?:go|jump) (?:back )?to the (?:very )?(top|bottom))(?: of (?:the |this )?page)?$/.exec(
      lower,
    );
  if (end) {
    const up = ["top", "beginning", "start"].includes((end[1] ?? end[2])!);
    return scrollAt(ctx, up ? -LIVE_AGENT_MAX_SCROLL_PX : LIVE_AGENT_MAX_SCROLL_PX).lines.slice();
  }
  const pages = /^scroll (up|down) (?:by )?(\d+|one|two|three|four|five|a) pages?$/.exec(lower);
  if (pages) {
    const count = countOf(pages[2]!);
    if (count === null || count < 1 || count > 5) return null;
    const px = Math.min(
      LIVE_AGENT_MAX_SCROLL_PX,
      count * Math.round(ctx.frame.height * INSTANT_PAGE_SHARE),
    );
    return scrollAt(ctx, (pages[1] === "up" ? -1 : 1) * px).lines.slice();
  }
  const tab = /^(?:(?:go|switch) to )?(?:the )?(next|previous|prev) tab$/.exec(lower);
  if (tab) return [tab[1] === "next" ? "press ctrl+tab" : "press ctrl+shift+tab"];
  return null;
}

const COUNT_WORDS: Readonly<Record<string, number>> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

function countOf(word: string): number | null {
  return /^\d{1,2}$/.test(word) ? Number(word) : (COUNT_WORDS[word] ?? null);
}

/** Keys that only move focus, a selection or a tab, so repeating them is safe with no model. */
const REPEAT_KEYS: ReadonlySet<string> = new Set([
  "tab",
  "shift+tab",
  "up",
  "down",
  "left",
  "right",
  "pageup",
  "pagedown",
  "ctrl+tab",
  "ctrl+shift+tab",
]);
const COUNT = "(\\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)";

/**
 * t98: a counted key or tab move as one planned step with no model: "press tab 3 times", "press
 * the down arrow twice", "go 2 tabs right", "switch to the next tab 3 times". Only keys that move
 * focus, a selection or a tab repeat, at most `INSTANT_MAX_REPEAT` times.
 */
function countedKeys(lower: string): string[] | null {
  const moves = new RegExp(
    `^(?:go|move|switch) (?:${COUNT}|a|one) tabs? (?:to the )?(right|left|forward|back)$`,
  ).exec(lower);
  let chord: string | null = null;
  let count: number | null = null;
  if (moves) {
    count = moves[1] === undefined ? 1 : countOf(moves[1]);
    chord = moves[2] === "right" || moves[2] === "forward" ? "ctrl+tab" : "ctrl+shift+tab";
  } else {
    const times = new RegExp(`^(.+?) (?:${COUNT} times|(twice)|(once))$`).exec(lower);
    if (!times) return null;
    count = times[3] ? 2 : times[4] ? 1 : countOf(times[2]!);
    const base = times[1]!;
    const tab = /^(?:(?:go|switch|move) to )?(?:the )?(next|previous|prev) tab$/.exec(base);
    const press = /^(?:press|hit|tap) (?:the )?(.+?)(?: (?:key|button))?$/.exec(base);
    chord = tab
      ? tab[1] === "next"
        ? "ctrl+tab"
        : "ctrl+shift+tab"
      : press
        ? chordFromSpeech(press[1]!)
        : null;
  }
  if (chord === null || count === null || count < 1 || count > INSTANT_MAX_REPEAT) return null;
  if (!REPEAT_KEYS.has(chord)) return null;
  return Array.from({ length: count }, () => `press ${chord}`);
}

/** Browser shortcuts mean something else, or nothing, in other apps. */
const isBrowser = (app: InstantContext["app"]): boolean =>
  !!app && BROWSER_BUNDLE_IDS.has(app.bundleId.toLowerCase());

const BROWSER_SHORTCUTS: ReadonlyArray<readonly [RegExp, string]> = [
  [/^(?:(?:open|make|create|add) )?(?:a |another )?new tab$|^open (?:a|another) tab$/, "cmd+t"],
  // Cmd+W keeps the pill the safety rules give it; asking to close a tab is what waives it.
  [/^close (?:this|the|that|my)?(?: ?current)? ?tab$/, "cmd+w"],
  [
    /^(?:reopen|re-open|restore|bring back|undo close)(?: the| that| my)?(?: last| recently)?(?: closed)? tab(?: (?:that )?i (?:just )?closed)?$|^(?:open|bring back) (?:the )?(?:last )?closed tab(?: again)?$/,
    "cmd+shift+t",
  ],
  [/^(?:go )?back(?: (?:a|one) page)?$|^go back to the previous page$/, "cmd+["],
  [/^(?:go )?forward(?: (?:a|one) page)?$/, "cmd+]"],
  [/^(?:reload|refresh)(?: (?:the |this )?(?:page|tab|site|website|web page))?$/, "cmd+r"],
];

/**
 * The key line for a spoken browser shortcut, whatever app is in front. `matchInstant` uses it
 * only with a browser in front; a caller may use it to wait for the final words.
 */
export function browserShortcut(lower: string): string[] | null {
  const spoken = lower.trim().toLowerCase();
  for (const [pattern, chord] of BROWSER_SHORTCUTS)
    if (pattern.test(spoken)) return [`press ${chord}`];
  return null;
}

/** Words that make a search a longer request, or one about what is on the screen. */
const SEARCH_JOINS = new Set(["and", "then", "also", "after", "before"]);
const SEARCH_POINTS = new Set(["it", "this", "that", "these", "those", "here", "there"]);
export const INSTANT_MAX_SEARCH_WORDS = 10;
const SEARCH_FOCUS_WAIT_MS = 120;

/**
 * "Search the web for X": a new tab, the words in its address bar, Return. Only an explicit web
 * search: a bare "search for Anna" may mean the page's own search, unless it follows "new tab".
 */
function webSearch(lower: string, bare: boolean): string[] | null {
  const forms = [
    /^(?:search|look up)(?: on)? (?:the web|google|the internet|online) for (.+)$/,
    /^(?:search|look up) (.+?) (?:on google|on the web|online|on the internet)$/,
    /^google (.+)$/,
    ...(bare ? [/^search(?: for)? (.+)$/] : []),
  ];
  for (const form of forms) {
    const query = form.exec(lower)?.[1]?.trim();
    if (!query) continue;
    const list = words(query);
    if (
      list.length > INSTANT_MAX_SEARCH_WORDS ||
      !/^[\p{L}\p{N} .'&+#-]+$/u.test(query) ||
      list.some((word) => SEARCH_JOINS.has(word)) ||
      SEARCH_POINTS.has(list[0]!) ||
      // "google maps" and "google dot com" name a site, not a search.
      (form.source.startsWith("^google") && siteUrl(`google ${query}`) !== null)
    )
      return null;
    // The short wait lets the new tab take focus; the loop reads focus again before typing.
    return [
      "press cmd+t",
      `wait ${SEARCH_FOCUS_WAIT_MS}`,
      `type ${quoteText(query)}`,
      "press return",
    ];
  }
  return null;
}

/**
 * Two browser steps in one request: "open a new tab and search for cats", "close this tab and
 * go to YouTube", "go back and scroll down". Each half must be a whole step on its own; a site
 * or a search only comes last.
 */
function joined(lower: string, ctx: InstantContext): string[] | null {
  for (const join of lower.matchAll(/ (?:and then|and|then) /g)) {
    const first = lower.slice(0, join.index);
    const second = lower.slice(join.index + join[0].length);
    const head = scrollLines(first, ctx) ?? browserShortcut(first);
    if (!head) continue;
    const newTab = head.length === 1 && head[0] === "press cmd+t";
    const search = webSearch(second, newTab);
    // A search opens its own tab: one new tab, not two.
    if (search) return newTab ? search : [...head, ...search];
    const site = matchSite(second);
    if (site) return newTab ? [visitLine(site)] : [...head, visitLine(site)];
    const tail = scrollLines(second, ctx) ?? browserShortcut(second);
    if (tail) return [...head, ...tail];
  }
  return null;
}

function visitLine(page: SiteRequest): string {
  return page.app === null
    ? `visit ${quoteText(page.url)}`
    : `visit ${quoteText(page.url)} ${quoteText(page.app)}`;
}

/**
 * Whether every line of a match is non-acting, so it may run in Guide mode. No phrase of this
 * grammar is: in Guide, instant commands post nothing.
 */
export function isNonActingMatch(match: InstantMatch, frame: FrameSize): boolean {
  if (match.layout) return false;
  return match.lines.every((line) => {
    const result = parseCommandLine(line, frame);
    const admission = allowedInMode(result, "guide");
    return admission.admit && !(result.kind === "command" && result.command.verb !== "wait");
  });
}
