/**
 * A small fixed English grammar that runs with no model and no network: scroll, tab switching,
 * zoom, key chords, clicks at the pointer, typing, opening an app or a well-known site, and
 * "again". A match becomes ordinary command lines, which still go through the line parser, the
 * safety gate and the mode. Anything with a connector word, a comma or more words than the
 * grammar has goes to the planner.
 */
import { isVisitUrl, type AgentCommand } from "./protocol.ts";
import {
  allowedInMode,
  formatKeys,
  formatCommand,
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
export const INSTANT_LOT_NOTCHES = 8;
export const INSTANT_REPEAT_WINDOW_MS = 15_000;
export const INSTANT_MIN_REPEAT_PX = 40;
export const INSTANT_MAX_OPEN_WORDS = 4;
export const INSTANT_MAX_TYPE_WORDS = 6;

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
}

export interface InstantMatch {
  readonly lines: readonly string[];
  /** Kept typed so that model output can never invoke a layout by writing a command line. */
  readonly layout?: Extract<AgentCommand, { verb: "arrange" }>;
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
  if (text.length > 300 || /[\r\n?]/.test(text)) return null;
  const match = /^(?:switch to|bring up) (.+)$/i.exec(
    withoutCourtesy(text)
      .replace(/\s+/g, " ")
      .replace(/[.!]+$/, "")
      .trim(),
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

function withoutCourtesy(text: string): string {
  let s = text.trim();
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

/** A spoken or written site: a known name or a literal domain ("x.com", "x dot com"). */
export function siteUrl(slot: string): string | null {
  const spoken = slot
    .toLowerCase()
    .replace(/^(?:the |my )/, "")
    .replace(/\s+(?:website|site|page|web ?site|home ?page)$/, "")
    .replace(/\s+dot\s+/g, ".")
    .trim();
  const known = KNOWN_SITES[spoken.replace(/[\s-]+/g, "")];
  if (known) return known;
  const domain =
    /^(?:https?:\/\/)?(?:www\.)?((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24})\/?$/.exec(
      spoken,
    );
  if (!domain) return null;
  const host = domain[1]!;
  const url = SITE_HOSTS.get(host) ?? `https://${spoken.includes("www.") ? "www." : ""}${host}/`;
  return isVisitUrl(url) ? url : null;
}

export interface SiteRequest {
  readonly url: string;
  /** The browser the request names, or null for the default browser. */
  readonly app: string | null;
}

/** Courtesy words speech recognition and people put around a request. */
function plainRequest(text: string): string | null {
  if (text.length > 300 || /[\r\n,;"]/.test(text)) return null;
  let s = text.trim().toLowerCase().replace(/\s+/g, " ");
  let asked = false;
  for (;;) {
    const next = s
      .replace(/^(?:hey |ok |okay )?(?:can|could|would|will) you (?:please )?/, () => {
        asked = true;
        return "";
      })
      .replace(/^please /, "")
      .replace(/^(?:i want to|i'd like to|let's) /, "")
      .replace(/[.!]+$/, "")
      .replace(/ (?:please|for me|now)$/, "")
      .trim();
    if (next === s) break;
    s = next;
  }
  // "Can you open LinkedIn?" is a request; any other question goes to the planner.
  if (s.endsWith("?")) {
    if (!asked) return null;
    s = s.replace(/\?+$/, "").trim();
  }
  return s.includes("?") ? null : s;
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
  if (text.length > 300 || /[\r\n?,;"]/.test(text)) return null;
  const open = /^open (.+)$/i.exec(
    withoutCourtesy(text)
      .replace(/\s+/g, " ")
      .replace(/[.!]+$/, "")
      .trim(),
  );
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

  s = s.replace(/[.!?]+$/, "").trim();
  if (!s || /[,;"]/.test(s)) return null;
  const lower = s.toLowerCase();

  // Only the explicitly named pair may contain a conjunction. Never infer
  // a second app from the desktop, a tab, or a planner's suggestion.
  const pair =
    /^(?:put|tile|split|arrange) (.+?) and (.+?) (?:side by side|50[\/ -]50|fifty fifty)$/i.exec(s);
  if (pair && !text.includes("?")) {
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
  if (sides && !text.includes("?") && sides[2]!.toLowerCase() !== sides[4]!.toLowerCase()) {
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
  if (half && !text.includes("?") && /\b(?:window|half|snap|tile)\b/.test(lower))
    return arrange({ verb: "arrange", layout: half[1] === "left" ? "left" : "right", apps: [] });
  if (
    !text.includes("?") &&
    /^(?:maximize (?:this window|the window)|fill the screen)$/.test(lower)
  )
    return arrange({ verb: "arrange", layout: "fill", apps: [] });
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
    return scrollAt(ctx, (scroll[1] === "up" ? -1 : 1) * notches * INSTANT_NOTCH_PX);
  }

  const tab = /^(?:(?:go|switch) to )?(?:the )?(next|previous|prev) tab$/.exec(lower);
  if (tab) return { lines: [tab[1] === "next" ? "press ctrl+tab" : "press ctrl+shift+tab"] };

  const zoom = /^zoom (in|out)$/.exec(lower);
  if (zoom) return { lines: [zoom[1] === "in" ? "press cmd+=" : "press cmd+-"] };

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
  const open = /^open (.+)$/i.exec(s);
  const name = open && !text.includes("?") ? appName(open[1]!) : null;
  // An installed app wins over a site of the same name: "open Slack" opens the Slack app.
  if (name && name === ctx.installedApp) return { lines: [`open ${quoteText(name)}`] };
  const page = matchSite(text);
  if (page) return { lines: [visitLine(page)] };
  // A name the lookup did not find may still be an app it cannot see; the planner looks for it.
  if (name && name !== ctx.missingApp) return { lines: [`open ${quoteText(name)}`] };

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
