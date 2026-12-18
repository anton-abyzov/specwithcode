/**
 * Finding an app, a project or a folder by the name a person says. Pure and synchronous: the
 * helper builds the app index and the folder results, the server holds the project list, and this
 * module only ranks names. Every name is untrusted text: it is compared, never followed, and a
 * name read back to the person is cleaned to one short line first.
 *
 * Tiers, best first: exact, a known alias, initials, every word present, then a small spelling or
 * hearing error. The best tier that matches decides. One distinct winner opens. Two or more at
 * that tier are a tie and the person is asked once, by name. A spelling tier with two names at the
 * same distance is a tie too. Nothing found returns the nearest names. There is no confident guess.
 */

/**
 * Where an app's bundle lives, as a class the helper reads from its path; the path itself never
 * crosses the pipe. `system`: system app directories. `proxy`: a
 * shim that opens an app inside a virtual machine or a Windows layer (Parallels, VMware,
 * CrossOver), never the Mac app of the same name.
 */
export const APP_PLACES = ["system", "applications", "home", "other", "proxy"] as const;
export type AppPlace = (typeof APP_PLACES)[number];

/** One installed or running app, as the helper's index lists it. No paths cross the pipe. */
export interface AppEntry {
  readonly bundleId: string;
  /** File name without `.app`, display name, localized name and short name; first is primary. */
  readonly names: readonly string[];
  readonly running: boolean;
  /** Absent from an older helper: the bundle id alone then decides `appRank`. */
  readonly place?: AppPlace;
}

/**
 * Bundle ids of shims that open an app in a virtual machine or a Windows layer. Lower case
 * prefixes. The helper also marks shims by folder ("~/Applications (Parallels)").
 */
const PROXY_BUNDLE_PREFIXES = [
  "com.parallels.winapp.",
  "com.parallels.vm.",
  "com.vmware.proxyapp.",
  "com.codeweavers.crossoverhelper.",
] as const;

export function isProxyApp(entry: Pick<AppEntry, "bundleId" | "place">): boolean {
  if (entry.place === "proxy") return true;
  const id = entry.bundleId.toLowerCase();
  return PROXY_BUNDLE_PREFIXES.some((prefix) => id.startsWith(prefix));
}

/**
 * How strongly an app is meant when several share a name, lower first: a running Mac app, an
 * Apple system app, /Applications, ~/Applications, anywhere else, and a virtual-machine shim
 * last, whether or not it runs. Only apps of the best rank can tie.
 */
export function appRank(entry: AppEntry): number {
  if (isProxyApp(entry)) return 5;
  if (entry.running) return 0;
  switch (entry.place) {
    case "system":
      return 1;
    case "applications":
      return 2;
    case "home":
      return 3;
    case "other":
      return 4;
    default:
      // An older helper: an Apple bundle id is the system app; the rest are equals.
      return entry.bundleId.toLowerCase().startsWith("com.apple.") ? 1 : 4;
  }
}

/** A project from the server's list or a folder the helper found. `id` is opaque to the matcher. */
export interface FolderEntry {
  readonly id: string;
  readonly name: string;
  readonly source: "project" | "folder";
}

export const NAME_TIERS = ["exact", "alias", "initials", "words", "spelling"] as const;
export type NameTier = (typeof NAME_TIERS)[number];

export type NameMatch<T> =
  | { readonly kind: "one"; readonly entry: T; readonly tier: NameTier }
  /** A tie at the best tier: ask the person, by these names, at most `LIVE_AGENT_MAX_CHOICES`. */
  | { readonly kind: "choose"; readonly entries: readonly T[]; readonly tier: NameTier }
  /** Nothing matched; `nearest` may be empty. Never opened. */
  | { readonly kind: "none"; readonly nearest: readonly T[] };

export const LIVE_AGENT_MAX_CHOICES = 4;
/** The index the helper sends: more than this many apps is refused as malformed. */
export const LIVE_AGENT_MAX_APP_INDEX = 4000;
export const LIVE_AGENT_MAX_APP_NAMES = 6;
/** A query shorter than this, in letters and digits, gets no spelling tier. */
const MIN_SPELLING = 4;

/**
 * Names people use for an app, compact form (lower case, letters and digits only) to bundle ids in
 * order of preference. The first installed one wins: that is a rule, not a guess. Only apps whose
 * spoken name differs from every name the app gives itself need a row.
 */
export const APP_ALIASES: Readonly<Record<string, readonly string[]>> = {
  vscode: ["com.microsoft.VSCode", "com.microsoft.VSCodeInsiders", "com.vscodium"],
  vscodium: ["com.vscodium"],
  vsc: ["com.microsoft.VSCode"],
  code: ["com.microsoft.VSCode", "com.vscodium"],
  vscodeinsiders: ["com.microsoft.VSCodeInsiders"],
  chrome: ["com.google.Chrome"],
  googlechrome: ["com.google.Chrome"],
  canary: ["com.google.Chrome.canary"],
  word: ["com.microsoft.Word"],
  msword: ["com.microsoft.Word"],
  excel: ["com.microsoft.Excel"],
  msexcel: ["com.microsoft.Excel"],
  powerpoint: ["com.microsoft.Powerpoint"],
  ppt: ["com.microsoft.Powerpoint"],
  outlook: ["com.microsoft.Outlook"],
  onenote: ["com.microsoft.onenote.mac"],
  teams: ["com.microsoft.teams2", "com.microsoft.teams"],
  msteams: ["com.microsoft.teams2", "com.microsoft.teams"],
  microsoftteams: ["com.microsoft.teams2", "com.microsoft.teams"],
  zoom: ["us.zoom.xos"],
  zoomus: ["us.zoom.xos"],
  imessage: ["com.apple.MobileSMS"],
  messages: ["com.apple.MobileSMS"],
  texts: ["com.apple.MobileSMS"],
  sms: ["com.apple.MobileSMS"],
  systempreferences: ["com.apple.systempreferences"],
  systemsettings: ["com.apple.systempreferences"],
  appstore: ["com.apple.AppStore"],
  ical: ["com.apple.iCal"],
  calendar: ["com.apple.iCal"],
  applecalendar: ["com.apple.iCal"],
  addressbook: ["com.apple.AddressBook"],
  contacts: ["com.apple.AddressBook"],
  mail: ["com.apple.mail"],
  applemail: ["com.apple.mail"],
  email: ["com.apple.mail"],
  itunes: ["com.apple.Music"],
  applemusic: ["com.apple.Music"],
  appletv: ["com.apple.TV"],
  quicktime: ["com.apple.QuickTimePlayerX"],
  quicktimeplayer: ["com.apple.QuickTimePlayerX"],
  activitymonitor: ["com.apple.ActivityMonitor"],
  taskmanager: ["com.apple.ActivityMonitor"],
  textedit: ["com.apple.TextEdit"],
  // Dictation variants are resolved only against the installed index, after exact names.
  photoboost: ["com.apple.PhotoBooth"],
  photoboot: ["com.apple.PhotoBooth"],
  applephotobooth: ["com.apple.PhotoBooth"],
  applechess: ["com.apple.Chess"],
  chessgame: ["com.apple.Chess"],
  applenotes: ["com.apple.Notes"],
  applekeynote: ["com.apple.iWork.Keynote"],
  microsoftpowerpoint: ["com.microsoft.Powerpoint"],
  firefox: ["org.mozilla.firefox"],
  edge: ["com.microsoft.edgemac"],
  microsoftedge: ["com.microsoft.edgemac"],
  brave: ["com.brave.Browser"],
  arc: ["company.thebrowser.Browser"],
  iterm: ["com.googlecode.iterm2"],
  sublime: ["com.sublimetext.4", "com.sublimetext.3"],
  sublimetext: ["com.sublimetext.4", "com.sublimetext.3"],
  intellij: ["com.jetbrains.intellij", "com.jetbrains.intellij.ce"],
  pycharm: ["com.jetbrains.pycharm", "com.jetbrains.pycharm.ce"],
  webstorm: ["com.jetbrains.WebStorm"],
  androidstudio: ["com.google.android.studio"],
  whatsapp: ["net.whatsapp.WhatsApp"],
  telegram: ["ru.keepcoder.Telegram", "org.telegram.desktop"],
  discord: ["com.hnc.Discord"],
  notion: ["notion.id"],
  chatgpt: ["com.openai.chat"],
  claude: ["com.anthropic.claudefordesktop"],
  // Speech recognition writes "Claude" as "cloud" or "clawed", and "Cursor" as "courser".
  cloud: ["com.anthropic.claudefordesktop"],
  clawed: ["com.anthropic.claudefordesktop"],
  courser: ["com.todesktop.230313mzl4w4u92"],
  vs: ["com.microsoft.VSCode", "com.microsoft.VSCodeInsiders", "com.vscodium"],
  maps: ["com.apple.Maps"],
  applemaps: ["com.apple.Maps"],
  applepages: ["com.apple.iWork.Pages"],
  textmessages: ["com.apple.MobileSMS"],
  findmy: ["com.apple.findmy"],
  photoshop: ["com.adobe.Photoshop"],
  "1password": ["com.1password.1password", "com.agilebits.onepassword7"],
  onepassword: ["com.1password.1password", "com.agilebits.onepassword7"],
};

/**
 * Editors that open a folder as a project. "Open X" with one of these in front opens it there;
 * otherwise Finder. Bundle ids in lower case; JetBrains IDEs by prefix.
 */
export const FOLDER_EDITOR_BUNDLE_IDS: ReadonlySet<string> = new Set([
  "com.microsoft.vscode",
  "com.microsoft.vscodeinsiders",
  "com.vscodium",
  "com.todesktop.230313mzl4w4u92",
  "com.exafunction.windsurf",
  "dev.zed.zed",
  "dev.zed.zed-preview",
  "com.sublimetext.4",
  "com.sublimetext.3",
  "com.apple.dt.xcode",
  "com.panic.nova",
  "com.barebones.bbedit",
  "com.macromates.textmate",
  "com.google.android.studio",
]);

export function isFolderEditor(bundleId: string): boolean {
  const id = bundleId.toLowerCase();
  return FOLDER_EDITOR_BUNDLE_IDS.has(id) || id.startsWith("com.jetbrains.");
}

// ---------------------------------------------------------------------------------------------
// Normal forms

/** Lower case, accents off, `&` as "and", `.app` off, anything else that is not a letter or digit a space. */
export function nameWords(raw: string): string[] {
  const s = raw
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/\.app$/, "")
    .replace(/&/g, " and ")
    .replace(/(\p{Ll})(\p{N})/gu, "$1 $2")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
  return s ? s.split(" ") : [];
}

export const compactName = (raw: string): string => nameWords(raw).join("");

/** Words a person puts around a name that are not part of it. */
const QUERY_EDGES = /^(?:the|my|a|an|app|application|program|browser)$/;
const FOLDER_NOUNS =
  /^(?:project|projects|repo|repos|repository|folder|directory|workspace|codebase|code base)$/;

/** The words as said, with "dot" joining a name ("zoom dot us" is how "zoom.us" is said). */
function spokenWords(raw: string): string[] {
  return nameWords(raw).filter((word, i, all) => word !== "dot" || i === 0 || i === all.length - 1);
}

function queryWords(raw: string, kind: "app" | "folder"): string[] {
  const list = spokenWords(raw);
  while (list.length > 1 && QUERY_EDGES.test(list[0]!)) list.shift();
  while (list.length > 1 && QUERY_EDGES.test(list[list.length - 1]!)) list.pop();
  if (kind === "folder")
    while (list.length > 1 && FOLDER_NOUNS.test(list[list.length - 1]!)) list.pop();
  return list;
}

/** Restricted Damerau-Levenshtein distance, stopping early past `max`. */
export function editDistance(a: string, b: string, max = Number.POSITIVE_INFINITY): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const rows: number[][] = [];
  for (let i = 0; i <= a.length; i++) rows.push([i]);
  for (let j = 1; j <= b.length; j++) rows[0]![j] = j;
  for (let i = 1; i <= a.length; i++) {
    let best = Number.POSITIVE_INFINITY;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let value = Math.min(rows[i - 1]![j]! + 1, rows[i]![j - 1]! + 1, rows[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        value = Math.min(value, rows[i - 2]![j - 2]! + 1);
      rows[i]![j] = value;
      best = Math.min(best, value);
    }
    if (best > max) return max + 1;
  }
  return rows[a.length]![b.length]!;
}

/** Hearing errors speech recognition makes on names, folded before the spelling tier. */
function heard(compact: string): string {
  return compact
    .replace(/ph/g, "f")
    .replace(/ck/g, "k")
    .replace(/(?<=.)y\b|(?<=.)ie\b|(?<=.)ey\b/g, "i")
    .replace(/([a-z])\1/g, "$1");
}

/** The first sound of a compact, hearing-folded form: "c", "k" and "q" sound alike. */
const firstSound = (folded: string): string => folded.charAt(0).replace(/[cq]/, "k");

/** An installer or uninstaller app is never the app a person means when the app itself is there. */
const INSTALLER = /^(?:install|installer|uninstall|uninstaller)$/;

/** The most spelling errors a compact query of this length may carry. */
const allowedErrors = (length: number) => (length < MIN_SPELLING ? 0 : length < 8 ? 1 : 2);

/** `editDistance` past this is not measured: it returns `DISTANCE_CAP + 1`, never a neighbour. */
const DISTANCE_CAP = 4;
/** A name offered as "the closest" is at most this far: one more slip than a match may have. */
const nearestLimit = (length: number) => Math.min(DISTANCE_CAP, allowedErrors(length) + 1);

/**
 * Generic nouns for a kind of app. Said alone they never pick an app by a shared word ("the
 * editor" is not Script Editor): `matchApp` picks the one of that kind in front, running or
 * installed, and asks when several fit.
 */
const GENERIC_KINDS: Readonly<Record<string, "browser" | "editor">> = {
  browser: "browser",
  webbrowser: "browser",
  internetbrowser: "browser",
  editor: "editor",
  codeeditor: "editor",
  ide: "editor",
};

/**
 * Web browsers by bundle id, lower case. The one list: the safety rules, the browser shortcuts
 * and "the browser" all read it, so a browser added here gets every browser-only rule at once.
 */
export const BROWSER_BUNDLE_IDS: ReadonlySet<string> = new Set([
  "com.apple.safari",
  "com.apple.safaritechnologypreview",
  "com.google.chrome",
  "com.google.chrome.beta",
  "com.google.chrome.dev",
  "com.google.chrome.canary",
  "com.google.chrome.for.testing",
  "org.chromium.chromium",
  "org.mozilla.firefox",
  "org.mozilla.firefoxdeveloperedition",
  "company.thebrowser.browser",
  "company.thebrowser.dia",
  "com.brave.browser",
  "com.microsoft.edgemac",
  "com.operasoftware.opera",
  "com.vivaldi.vivaldi",
  "com.kagi.kagimacos",
  "app.zen-browser.zen",
]);

/** The generic kind a query names ("the browser", "my code editor"), or null. */
export function genericKind(raw: string): "browser" | "editor" | null {
  return (
    GENERIC_KINDS[
      spokenWords(raw)
        .filter((w) => !/^(?:the|my|a|an)$/.test(w))
        .join("")
    ] ?? null
  );
}

// ---------------------------------------------------------------------------------------------
// Matching

interface Candidate<T> {
  readonly entry: T;
  readonly key: string;
  readonly names: readonly string[];
  readonly bundleId?: string;
  readonly order: number;
  /** `appRank`; absent for folders. */
  readonly rank?: number;
}

/** The rank a virtual-machine shim gets: it never ties with a real Mac app at any tier. */
const PROXY_RANK = 5;

/**
 * A tie among `distinct` narrowed by rank. An exact name or an alias keeps only the best rank
 * (a running app, then the system's, then /Applications, then ~/Applications). Every tier drops
 * a virtual-machine shim while a real Mac app is left.
 */
function byRank<T>(tier: NameTier, distinct: readonly Candidate<T>[]): readonly Candidate<T>[] {
  if (distinct.length < 2 || distinct.every((c) => c.rank === undefined)) return distinct;
  const real = distinct.filter((c) => c.rank !== PROXY_RANK);
  const pool = real.length > 0 ? real : distinct;
  if (tier !== "exact" && tier !== "alias") return pool;
  const best = Math.min(...pool.map((c) => c.rank ?? PROXY_RANK));
  return pool.filter((c) => (c.rank ?? PROXY_RANK) === best);
}

function initials(words: readonly string[]): string {
  return words.map((word) => word[0]).join("");
}

/** Every query word is a whole word, or the start of a different word, of the name, in any order. */
function allWords(query: readonly string[], name: readonly string[]): boolean {
  if (query.length === 0 || name.length === 0) return false;
  const used = new Set<number>();
  for (const word of query) {
    let hit = name.findIndex((w, i) => !used.has(i) && w === word);
    if (hit < 0)
      hit = name.findIndex((w, i) => !used.has(i) && word.length >= 3 && w.startsWith(word));
    if (hit < 0) return false;
    used.add(hit);
  }
  return true;
}

function rank<T>(
  raw: string,
  candidates: readonly Candidate<T>[],
  kind: "app" | "folder",
  aliases: Readonly<Record<string, readonly string[]>>,
): NameMatch<T> {
  const words = queryWords(raw, kind);
  const compact = words.join("");
  if (!compact) return { kind: "none", nearest: [] };
  // The words as said, edge words kept: "Find My" is FindMy, "what's app" is WhatsApp. Tried for
  // exact names and aliases before the edge words come off.
  const full = spokenWords(raw);
  const fullCompact = full.join("");
  const pick = (tier: NameTier, hits: readonly Candidate<T>[]): NameMatch<T> | null => {
    const all = [...new Map(hits.map((c) => [c.key, c])).values()].sort(
      (a, b) => a.order - b.order,
    );
    if (all.length === 0) return null;
    const plain = all.filter((c) => !INSTALLER.test(nameWords(c.names[0] ?? "")[0] ?? ""));
    const distinct = byRank(tier, plain.length > 0 ? plain : all);
    if (distinct.length === 1) return { kind: "one", entry: distinct[0]!.entry, tier };
    return {
      kind: "choose",
      entries: distinct.slice(0, LIVE_AGENT_MAX_CHOICES).map((c) => c.entry),
      tier,
    };
  };
  const forms = (c: Candidate<T>) => c.names.map((name) => nameWords(name));
  if (fullCompact !== compact) {
    const asSaid = pick(
      "exact",
      candidates.filter((c) =>
        forms(c).some((name) => name.join(" ") === full.join(" ") || name.join("") === fullCompact),
      ),
    );
    if (asSaid) return asSaid;
    for (const id of aliases[fullCompact] ?? []) {
      const found = pick(
        "alias",
        candidates.filter((c) => c.bundleId?.toLowerCase() === id.toLowerCase()),
      );
      if (found) return found;
    }
  }
  const exact = pick(
    "exact",
    candidates.filter(
      (c) =>
        forms(c).some((name) => name.join(" ") === words.join(" ") || name.join("") === compact) ||
        (c.bundleId !== undefined && c.bundleId.toLowerCase() === raw.trim().toLowerCase()),
    ),
  );
  if (exact) return exact;
  const aliased = aliases[compact];
  if (aliased) {
    for (const id of aliased) {
      const hit = candidates.filter((c) => c.bundleId?.toLowerCase() === id.toLowerCase());
      const found = pick("alias", hit);
      if (found) return found;
    }
  }
  const byInitials = pick(
    "initials",
    compact.length >= 2 && compact.length <= 4 && words.length === 1
      ? candidates.filter((c) =>
          forms(c).some((name) => name.length >= 2 && initials(name) === compact),
        )
      : [],
  );
  if (byInitials) return byInitials;
  // One generic noun ("the editor", "my browser") never opens an app by a shared word or a slip.
  if (kind === "app" && genericKind(raw) !== null) return { kind: "none", nearest: [] };
  const byWords = pick(
    "words",
    candidates.filter((c) => forms(c).some((name) => allWords(words, name))),
  );
  if (byWords) return byWords;
  // Spelling: the nearest names by distance on the compact, hearing-folded forms.
  const query = heard(compact);
  // A name people use for one app that is not installed is never respelled into another app:
  // "Word" is not "Work", "1Password" is not "Passwords".
  const max = aliased ? 0 : allowedErrors(compact.length);
  // A spelling match starts with the same sound, so "Xcode" never opens "Code".
  const sameStart = (c: Candidate<T>) =>
    forms(c).some((name) => firstSound(heard(name.join(""))) === firstSound(query));
  const scored = candidates
    .map((c) => {
      const distance = Math.min(
        ...forms(c).map((name) => {
          const whole = heard(name.join(""));
          // A name whose first words are the query, misspelled: "zoon" for "zoom us".
          const head = heard(name.slice(0, Math.max(1, words.length)).join(""));
          return Math.min(
            editDistance(query, whole, DISTANCE_CAP),
            editDistance(query, head, DISTANCE_CAP),
          );
        }),
      );
      return { c, distance };
    })
    .sort((a, b) => a.distance - b.distance || a.c.order - b.c.order);
  if (max > 0) {
    const best = scored.find((s) => sameStart(s.c));
    if (best && best.distance <= max) {
      const tied = scored
        .filter((s) => s.distance === best.distance && sameStart(s.c))
        .map((s) => s.c);
      const found = pick("spelling", tied);
      if (found) return found;
    }
  }
  // Only real neighbours: within one slip more than a match, never at the cap, and with the same
  // first sound. Running apps are not neighbours by being running.
  // A name people use for one app that is not installed ("Word") has no neighbours to offer.
  const nearLimit = aliased ? -1 : nearestLimit(compact.length);
  const nearest = [
    ...new Map(
      scored
        .filter((s) => s.distance <= nearLimit && s.distance <= DISTANCE_CAP && sameStart(s.c))
        .map((s) => [s.c.key, s.c.entry]),
    ).values(),
  ].slice(0, 3);
  if (nearest.length === 0 && words.length > 1) {
    // "zoom meeting": nothing has that name, but its first word is one app's own name or alias.
    const head = rank(words[0]!, candidates, kind, aliases);
    if (head.kind === "one" && (head.tier === "exact" || head.tier === "alias"))
      return { kind: "none", nearest: [head.entry] };
  }
  return { kind: "none", nearest };
}

/**
 * The app a spoken name means, from the helper's index. Among apps of one exact name or alias the
 * best `appRank` wins, so the system Calendar opens over a Parallels shim named Calendar; a tie
 * is asked only between real Mac apps of the same rank. Then the index order. A denied or
 * protected app is still matched here; the safety rules and the helper refuse it after.
 */
export function matchApp(
  raw: string,
  index: readonly AppEntry[],
  front?: string,
): NameMatch<AppEntry> {
  const candidates = index
    .map((entry, i): Candidate<AppEntry> => ({
      entry,
      key: entry.bundleId.toLowerCase(),
      names: entry.names,
      bundleId: entry.bundleId,
      order: appRank(entry) * 1_000_000 + i,
      rank: appRank(entry),
    }))
    .filter((c) => c.names.length > 0);
  const ranked = rank(raw, candidates, "app", APP_ALIASES);
  const generic = genericKind(raw);
  if (ranked.kind !== "none" || generic === null) return ranked;
  return byKind(generic, candidates, front);
}

/** "The browser", "my editor": the one in front, else the one running, else the one installed. */
function byKind(
  kind: "browser" | "editor",
  candidates: readonly Candidate<AppEntry>[],
  front: string | undefined,
): NameMatch<AppEntry> {
  const fits = candidates
    .filter((c) =>
      kind === "browser"
        ? BROWSER_BUNDLE_IDS.has(c.entry.bundleId.toLowerCase())
        : isFolderEditor(c.entry.bundleId),
    )
    .sort((a, b) => a.order - b.order);
  const inFront = fits.find((c) => front !== undefined && c.entry.bundleId === front);
  if (inFront) return { kind: "one", entry: inFront.entry, tier: "alias" };
  const running = fits.filter((c) => c.entry.running);
  const pool = running.length > 0 ? running : fits;
  if (pool.length === 0) return { kind: "none", nearest: [] };
  if (pool.length === 1) return { kind: "one", entry: pool[0]!.entry, tier: "alias" };
  return {
    kind: "choose",
    entries: pool.slice(0, LIVE_AGENT_MAX_CHOICES).map((c) => c.entry),
    tier: "alias",
  };
}

/**
 * The project or folder a spoken name means. Persi's own projects are tried alone first; folders
 * found on disk only when no project matches at any tier.
 */
export function matchFolder(raw: string, entries: readonly FolderEntry[]): NameMatch<FolderEntry> {
  const of = (source: FolderEntry["source"]) =>
    entries
      .map((entry, i): Candidate<FolderEntry> => ({
        entry,
        key: `${entry.source}:${entry.id}`,
        names: [entry.name],
        order: i,
      }))
      .filter((c) => c.entry.source === source);
  const projects = rank(raw, of("project"), "folder", {});
  if (projects.kind !== "none") return projects;
  const folders = rank(raw, of("folder"), "folder", {});
  if (folders.kind !== "none") return folders;
  return { kind: "none", nearest: [...projects.nearest, ...folders.nearest].slice(0, 3) };
}

// ---------------------------------------------------------------------------------------------
// Words for the person

/** An untrusted name made safe to read back: one line, no controls, at most 60 characters. */
export function spokenName(raw: string): string {
  const flat = raw
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}"]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return flat.length <= 60 ? flat : `${flat.slice(0, 59)}…`;
}

function list(names: readonly string[]): string {
  const clean = names.map(spokenName).filter(Boolean);
  if (clean.length <= 1) return clean.join("");
  return `${clean.slice(0, -1).join(", ")} and ${clean[clean.length - 1]}`;
}

/** The question for a tie, or the plain answer when nothing was found. */
export function nameReply(
  what: "app" | "folder",
  query: string,
  match: Exclude<
    NameMatch<{ readonly name?: string; readonly names?: readonly string[] }>,
    { kind: "one" }
  >,
): string {
  const nameOf = (e: { readonly name?: string; readonly names?: readonly string[] }) =>
    e.name ?? e.names?.[0] ?? "";
  const noun = what === "app" ? "an app" : "a project or folder";
  const asked = spokenName(query.replace(/\s+(?:app|application)$/i, ""));
  if (match.kind === "choose") {
    const names = match.entries.map(nameOf);
    const shown = new Set(names.map((name) => compactName(spokenName(name))));
    if (shown.size === names.length) return `I found ${list(names)}. Which one?`;
    // Two apps of one name can only be told apart by place in the list: say how to answer.
    const count = ["two", "three", "four"][names.length - 2] ?? String(names.length);
    const places = ["first", "second", "third", "fourth"].slice(0, names.length);
    const noun = what === "app" ? "apps" : "projects or folders";
    const which = places.slice(0, -1).join(", ") + " or " + places.at(-1);
    return shown.size === 1
      ? `I found ${count} ${noun} called ${spokenName(names[0] ?? asked)}. Say ${which}.`
      : `I found ${list(names)}. Say ${which}.`;
  }
  const generic = what === "app" ? genericKind(query) : null;
  if (generic !== null)
    return `I couldn't find ${generic === "browser" ? "a browser" : "a code editor"} on this Mac.`;
  if (match.nearest.length > 0)
    return `I couldn't find ${noun} called ${asked}. The closest ${
      match.nearest.length === 1 ? "is" : "are"
    } ${list(match.nearest.map(nameOf))}.`;
  return `I couldn't find ${noun} called ${asked} on this Mac.`;
}
