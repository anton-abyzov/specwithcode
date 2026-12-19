/**
 * Opening an app, a project or a folder by the name a person says, with no model call (contract
 * t80, lane D). `parseOpenRequest` reads the words; this module finds what they name in the
 * helper's app index, Persi's project list and the helper's folder results, and builds the typed
 * commands the loop runs through its usual gate. Every name here is untrusted text: it is ranked,
 * never followed, and a name read back is cleaned first. A folder path comes only from the project
 * list or the helper's folder results, never from words, and is checked again with `isFolderPath`.
 *
 * A tie asks once, by name, and keeps the question so "the second one" or "VS Code" answers it.
 * Nothing found for "open X" answers at once with the nearest names. For "switch to", "bring up"
 * and the like an unknown name goes on to the site grammar and the planner.
 */
import {
  APP_ALIASES,
  compactName,
  isFolderEditor,
  matchApp,
  matchFolder,
  nameReply,
  nameWords,
  spokenName,
  type AppEntry,
  type FolderEntry,
  type NameMatch,
  type NameTier,
} from "@specweave-studio/shared/liveAgent/appNames";
import { quoteText, type PlaceAsk } from "@specweave-studio/shared/liveAgent/commandLines";
import {
  matchSite,
  namesSitePlace,
  namesWebPage,
  speedInstruction,
  withoutFillers,
} from "@specweave-studio/shared/liveAgent/instantCommands";
import { answerFile } from "@specweave-studio/shared/liveAgent/openFiles";
import {
  parseOpenRequest,
  type OpenRequest,
} from "@specweave-studio/shared/liveAgent/openRequests";
import {
  LIVE_AGENT_MAX_FOLDER_QUERY,
  isFolderPath,
  type AgentCommand,
  type LiveAgentFolderEntry,
  type LiveAgentProject,
} from "@specweave-studio/shared/liveAgent/protocol";
import { isDeniedApp, isDeniedAppName } from "@specweave-studio/shared/liveAgent/safetyRules";

/** A question about a tie is answered only within this long, and only by the next request. */
export const CHOICE_TTL_MS = 60_000;
/** Persi's project list is asked again after this long. */
export const PROJECTS_TTL_MS = 30_000;
/** The most folders asked of the helper per lookup. */
export const FOLDER_LOOKUP_LIMIT = 20;

/** How a lookup came out, for the log: codes only, never a name. */
export interface OpenResolved {
  readonly kind: "app" | "folder" | "file" | "choose" | "none";
  readonly tier?: NameTier;
}

/**
 * Where the names come from. Each answer is untrusted. A settled open sends none of them to a
 * model; only a planner `open` that was not found gets the closest app names back as feedback
 * (`#nearestApps` in the loop). Project and folder names never go to a model from here.
 */
export interface OpenLookup {
  /** The helper's app index, or null when it could not be had. */
  apps(): Promise<readonly AppEntry[] | null>;
  /** Persi's projects on this Mac; empty when unknown. */
  projects(): Promise<readonly LiveAgentProject[]>;
  /** Folders whose name contains `query`; empty when the helper does not offer the search. */
  folders(query: string): Promise<readonly LiveAgentFolderEntry[]>;
  /** The bundle id of the app in front. */
  readonly front: string;
  /** The helper opens folders (`folders` capability); without it a folder step is not settled. */
  readonly folderOpen: boolean;
}

/** One step to run: a typed command and the line the history and the decider show. */
export interface OpenStepPlan {
  readonly command: AgentCommand;
  readonly canonical: string;
  /** The app or a folder editor is one the safety rules never open. */
  readonly denied: boolean;
  /** The app's own name, cleaned, for the line said when it is denied. */
  readonly label: string;
}

/** Answers chosen earlier for a step: from a question, by the person. */
interface StepChoice {
  readonly app?: AppEntry;
  readonly folder?: FolderEntry;
  readonly appFor?: AppEntry;
}
type Choices = Readonly<Record<number, StepChoice>>;

/** The question asked about a tie in an open request, kept for the next request to answer. */
export interface OpenChoice {
  readonly request: OpenRequest;
  readonly text: string;
  readonly step: number;
  readonly slot: keyof StepChoice;
  readonly entries: readonly (AppEntry | FolderEntry)[];
  readonly choices: Choices;
  readonly at: number;
}

/**
 * The question asked when more than one open app fits a spoken window place: the places, the ask
 * that tied and the apps it fits. The answer pins that ask to one app and the places run again.
 */
export interface PlaceChoice {
  readonly place: readonly PlaceAsk[];
  readonly step: number;
  readonly slot: "app";
  readonly entries: readonly AppEntry[];
  readonly at: number;
}

/**
 * The question asked when more than one file of the project in front fits a file request: the
 * project, the editor and the files by their path inside the project. The answer is checked on
 * the disk again, in the project then in front, before it opens.
 */
export interface FileChoice {
  readonly file: {
    readonly root: string;
    readonly project: string;
    readonly app: AppEntry;
  };
  readonly step: 0;
  readonly slot: "file";
  /** `id` is the path inside the project; `name` is what the person heard. */
  readonly entries: readonly FolderEntry[];
  readonly at: number;
}

/** The last question about a tie of names; only the next request may answer it. */
export type PendingChoice = OpenChoice | PlaceChoice | FileChoice;

export type OpenPlan =
  | {
      readonly kind: "run";
      readonly steps: readonly OpenStepPlan[];
      readonly resolved: OpenResolved;
    }
  | {
      readonly kind: "ask";
      readonly text: string;
      readonly resolved: OpenResolved;
      readonly end: "ambiguous" | "not_found";
      readonly choice: Omit<OpenChoice, "at"> | null;
    }
  /**
   * Not an open this module can settle: the site grammar and the planner take it. `missing` is
   * set when the person asked to open an app that is not here and the site of that name opens
   * instead: the line to say once it opened.
   */
  | { readonly kind: "pass"; readonly resolved?: OpenResolved; readonly missing?: string };

export const FINDER_BUNDLE_ID = "com.apple.finder";

/** Sites that are also a Mac app people mean when they say "open X". */
const DESKTOP_APP_SITES: ReadonlySet<string> = new Set([
  "slack",
  "figma",
  "spotify",
  "linear",
  "asana",
  "trello",
  "dropbox",
]);

const desktopApp = (name: string) => {
  const compact = compactName(name.replace(/\s+(?:app|application)$/i, ""));
  return DESKTOP_APP_SITES.has(compact) || APP_ALIASES[compact] !== undefined;
};

const deniedEntry = (entry: AppEntry) =>
  isDeniedApp(entry.bundleId) || entry.names.some((name) => isDeniedAppName(name));

function appStep(entry: AppEntry): OpenStepPlan {
  return {
    command: { verb: "open", name: entry.bundleId },
    canonical: `open ${quoteText(spokenName(entry.names[0] ?? entry.bundleId))}`,
    denied: deniedEntry(entry),
    label: spokenName(entry.names[0] ?? entry.bundleId),
  };
}

function folderStep(path: string, app: AppEntry | null): OpenStepPlan {
  const command: AgentCommand = { verb: "openFolder", path, app: app?.bundleId ?? null };
  // The history shows the folder's own name and the app's name, never the path or a bundle id.
  const name = spokenName(path.slice(path.lastIndexOf("/") + 1));
  return {
    command,
    canonical:
      app === null
        ? `open folder ${quoteText(name)}`
        : `open folder ${quoteText(name)} ${quoteText(spokenName(app.names[0] ?? app.bundleId))}`,
    denied: app !== null && deniedEntry(app),
    label: app === null ? "Finder" : spokenName(app.names[0] ?? app.bundleId),
  };
}

/** The word of a folder name the helper's "name contains" search is most likely to hit. */
export function folderQuery(name: string): string | null {
  const words = nameWords(name).filter(
    (word) => !/^(?:the|my|our|project|projects|repo|repository|folder|directory)$/.test(word),
  );
  const longest = words.reduce((best, word) => (word.length > best.length ? word : best), "");
  return longest.length >= 2 ? longest.slice(0, LIVE_AGENT_MAX_FOLDER_QUERY) : null;
}

const projectEntries = (projects: readonly LiveAgentProject[]): FolderEntry[] =>
  projects
    .filter((project) => isFolderPath(project.path))
    .map((project) => ({ id: project.path, name: project.name, source: "project" as const }));

const folderEntries = (folders: readonly LiveAgentFolderEntry[]): FolderEntry[] =>
  folders
    .filter((folder) => isFolderPath(folder.path))
    .map((folder) => ({ id: folder.path, name: folder.name, source: "folder" as const }));

type Ask = Extract<OpenPlan, { kind: "ask" }>;

function tie(
  what: "app" | "folder",
  name: string,
  match: Extract<NameMatch<AppEntry | FolderEntry>, { kind: "choose" }>,
  request: OpenRequest,
  text: string,
  step: number,
  slot: keyof StepChoice,
  choices: Choices,
): Ask {
  return {
    kind: "ask",
    text: nameReply(what, name, match),
    resolved: { kind: "choose", tier: match.tier },
    end: "ambiguous",
    choice: { request, text, step, slot, entries: match.entries, choices },
  };
}

function missing(
  what: "app" | "folder",
  name: string,
  match: Extract<NameMatch<AppEntry | FolderEntry>, { kind: "none" }>,
): Ask {
  return {
    kind: "ask",
    text: nameReply(what, name, match),
    resolved: { kind: "none" },
    end: "not_found",
    choice: null,
  };
}

/**
 * Whether a one-step open names a page on the web that is no known site: "the Lincoln page",
 * "LinkedIn profile", and "linked in profile" as speech splits it. The planner finds such a page:
 * it is never an app this Mac lacks, nor a folder "linked" opened in an app.
 */
export function namesPageOnly(request: OpenRequest, text: string): boolean {
  if (request.steps.length !== 1 || matchSite(text) !== null) return false;
  const step = request.steps[0]!;
  if (step.kind === "app")
    return namesWebPage(step.name) && APP_ALIASES[compactName(step.name)] === undefined;
  // "Open billing in Pages" stays a folder opened in an app: only a place at a site counts here.
  return !step.noun && step.app !== null && namesSitePlace(`${step.name} in ${step.app}`);
}

/**
 * "Open Facebook Pages" with Facebook Pages Manager installed: every spoken word, the web word
 * too, leads the app's name, so the app is meant and not the site.
 */
function leadsAppName(name: string, match: NameMatch<AppEntry>): boolean {
  if (match.kind !== "one" || !namesWebPage(name)) return false;
  const said = `${nameWords(name).join(" ")} `;
  return match.entry.names.some((full) => `${nameWords(full).join(" ")} `.startsWith(said));
}

/**
 * The plan for a plain open request. `choices` holds the answers to earlier questions about this
 * same request. The best tier any step resolved at is reported.
 */
export async function resolveOpen(
  request: OpenRequest,
  text: string,
  lookup: OpenLookup,
  choices: Choices = {},
): Promise<OpenPlan> {
  // Only overlap independent reads for an explicit project/folder. Keep disk search lazy
  // and never race two foreground launches or skip the choice and denial checks below.
  const parallel =
    lookup.folderOpen &&
    speedInstruction(text) !== null &&
    request.steps.some((step, i) => step.kind === "folder" && step.noun && !choices[i]?.folder);
  const [apps, prefetched] = await Promise.all([
    lookup.apps(),
    parallel ? lookup.projects() : null,
  ]);
  if (apps === null) return { kind: "pass" };
  const steps: OpenStepPlan[] = [];
  let kind: OpenResolved["kind"] = "app";
  let tier: NameTier | undefined;
  const worst = (found: NameTier) => {
    // The log keeps the loosest tier any step needed: that is the one worth watching.
    const order = ["exact", "alias", "initials", "words", "spelling"];
    if (tier === undefined || order.indexOf(found) > order.indexOf(tier)) tier = found;
  };
  let projects: readonly FolderEntry[] | null = null;
  for (let index = 0; index < request.steps.length; index++) {
    const step = request.steps[index]!;
    const chosen = choices[index] ?? {};
    if (step.kind === "app") {
      let entry = chosen.app;
      if (!entry) {
        const match = matchApp(step.name, apps, lookup.front);
        // "Run X" opens only by X's own name or an alias; anything looser is a task.
        if (
          request.exact &&
          !(match.kind === "one" && (match.tier === "exact" || match.tier === "alias"))
        )
          return { kind: "pass", resolved: { kind: "none" } };
        // A site the person named beats an app that only resembles the name: "open Google" is
        // google.com, not a choice among Google Docs and Google Drive.
        const loose =
          (match.kind === "one" || match.kind === "choose") &&
          match.tier !== "exact" &&
          match.tier !== "alias";
        if (
          loose &&
          index === 0 &&
          request.steps.length === 1 &&
          matchSite(text) !== null &&
          !leadsAppName(step.name, match)
        )
          return { kind: "pass", resolved: { kind: "none" } };
        if (match.kind === "choose")
          return tie("app", step.name, match, request, text, index, "app", choices);
        if (match.kind === "none") {
          // "Open LinkedIn" with no such app is the site; "switch to the top" is not an app.
          if (request.strict && index === 0 && matchSite(text) !== null) {
            // "Open Slack" with no Slack app opens the site, and says so. "Open LinkedIn" is a
            // site people mean as a site: no word.
            const name = spokenName(step.name.replace(/\s+(?:app|application)$/i, ""));
            return {
              kind: "pass",
              resolved: { kind: "none" },
              ...(desktopApp(step.name)
                ? {
                    missing: `${name.charAt(0).toUpperCase()}${name.slice(1)} isn't on this Mac, so I opened it in the browser.`,
                  }
                : {}),
            };
          }
          if (!request.strict || index > 0) return { kind: "pass", resolved: { kind: "none" } };
          // "Open the Lincoln page", "open LinkedIn profile": a page on the web is not an app
          // this Mac lacks. The planner, which can see the screen, finds it.
          if (namesPageOnly(request, text)) return { kind: "pass", resolved: { kind: "none" } };
          return missing("app", step.name, match);
        }
        entry = match.entry;
        worst(match.tier);
      }
      steps.push(appStep(entry));
      continue;
    }
    if (!lookup.folderOpen) return { kind: "pass" };
    // A site the whole request names (such as "linked in" or "Persi GitHub repo"), or a web page
    // without a local folder noun ("linked in profile"), beats a folder lookup unless a local
    // project literally matches the named folder noun (e.g. a project called "Persi GitHub").
    if (
      !chosen.folder &&
      request.steps.length === 1 &&
      (matchSite(text) !== null || (!step.noun && namesPageOnly(request, text)))
    ) {
      if (!step.noun || step.app !== null) return { kind: "pass", resolved: { kind: "none" } };
      projects ??= projectEntries(prefetched ?? (await lookup.projects()));
      const exactFolder = matchFolder(step.name, projects);
      if (
        !(
          exactFolder.kind === "one" &&
          (exactFolder.tier === "exact" || exactFolder.tier === "alias")
        )
      )
        return { kind: "pass", resolved: { kind: "none" } };
    }
    // A folder step. Without a noun the name may be an app the person wants opened in another
    // way ("open Zoom in Chrome"): that is the planner's.
    if (!step.noun && !chosen.folder) {
      const asApp = matchApp(step.name, apps, lookup.front);
      if (asApp.kind === "one" && (asApp.tier === "exact" || asApp.tier === "alias"))
        return { kind: "pass" };
    }
    let folder = chosen.folder;
    if (!folder) {
      projects ??= projectEntries(prefetched ?? (await lookup.projects()));
      let match = matchFolder(step.name, projects);
      if (match.kind === "none") {
        const query = folderQuery(step.name);
        const found = query ? folderEntries(await lookup.folders(query)) : [];
        if (found.length > 0) match = matchFolder(step.name, [...projects, ...found]);
      }
      if (match.kind === "choose")
        return tie("folder", step.name, match, request, text, index, "folder", choices);
      if (match.kind === "none") {
        if (!request.strict || !step.noun) return { kind: "pass", resolved: { kind: "none" } };
        return missing("folder", step.name, match);
      }
      folder = match.entry;
      worst(match.tier);
    }
    let editor: AppEntry | null = chosen.appFor ?? null;
    if (!editor && step.app !== null) {
      const match = matchApp(step.app, apps, lookup.front);
      if (match.kind === "choose")
        return tie("app", step.app, match, request, text, index, "appFor", choices);
      if (match.kind === "none") {
        if (!request.strict) return { kind: "pass", resolved: { kind: "none" } };
        return missing("app", step.app, match);
      }
      editor = match.entry;
      worst(match.tier);
    }
    if (!editor && step.app === null) {
      // The editor in front opens it as a project; anything else opens it in Finder.
      const front = apps.find((app) => app.bundleId === lookup.front);
      editor = front && isFolderEditor(front.bundleId) ? front : null;
    }
    // "Open VS Code and the billing project": the folder opens in that app, one step.
    const before = steps[steps.length - 1];
    if (
      editor &&
      before?.command.verb === "open" &&
      before.command.name.toLowerCase() === editor.bundleId.toLowerCase()
    )
      steps.pop();
    steps.push(folderStep(folder.id, editor));
    kind = "folder";
  }
  return { kind: "run", steps, resolved: tier === undefined ? { kind } : { kind, tier } };
}

const ORDINAL: Readonly<Record<string, number>> = {
  first: 0,
  "1st": 0,
  one: 0,
  "1": 0,
  second: 1,
  "2nd": 1,
  two: 1,
  "2": 1,
  third: 2,
  "3rd": 2,
  three: 2,
  "3": 2,
  fourth: 3,
  "4th": 3,
  four: 3,
  "4": 3,
};

/**
 * The entry a follow-up names: "the second one", "number 2", "the last one", or a name among the
 * choices ("VS Code"). Null when the words answer nothing; the request is then a new one.
 */
export function answerChoice(
  text: string,
  choice: Pick<PendingChoice, "entries" | "slot"> & { readonly place?: unknown },
): AppEntry | FolderEntry | null {
  if (typeof text !== "string" || text.length > 200) return null;
  // After a question about a window place, "open X" is a new request to open X, not an answer.
  if (choice.place !== undefined && parseOpenRequest(text) !== null) return null;
  const words = nameWords(withoutFillers(text).text).filter(
    (word) => !/^(?:please|thanks|thank|you|ok|okay|yes|yeah|now)$/.test(word),
  );
  const s = words.join(" ");
  if (!s) return null;
  const ordinal =
    /^(?:open |pick |choose |take |use )?(?:the )?(?:number |option )?(first|1st|one|1|second|2nd|two|2|third|3rd|three|3|fourth|4th|four|4|last)(?: one)?$/.exec(
      s,
    );
  if (ordinal) {
    const at = ordinal[1] === "last" ? choice.entries.length - 1 : ORDINAL[ordinal[1]!]!;
    return choice.entries[at] ?? null;
  }
  if (choice.slot === "file") {
    // "app.py", "app dot py", "the app one"
    const entries = choice.entries as readonly FolderEntry[];
    const path = answerFile(
      text,
      entries.map((entry) => entry.id),
    );
    return entries.find((entry) => entry.id === path) ?? null;
  }
  // "VS Code", "open the insiders one", "the billing one"
  const plain = parseOpenRequest(text);
  const spoken = plain?.steps.length === 1 ? plain.steps[0]!.name : withoutFillers(text).text;
  const name = spoken.replace(/\s+one$/i, "").trim();
  if (!compactName(name)) return null;
  if (choice.slot === "folder") {
    const match = matchFolder(name, choice.entries as readonly FolderEntry[]);
    return match.kind === "one" ? match.entry : null;
  }
  const match = matchApp(name, choice.entries as readonly AppEntry[]);
  return match.kind === "one" ? match.entry : null;
}

/** The choices of a question with the answer filled in, for `resolveOpen` again. */
export function withAnswer(choice: OpenChoice, entry: AppEntry | FolderEntry): Choices {
  return {
    ...choice.choices,
    [choice.step]: { ...choice.choices[choice.step], [choice.slot]: entry },
  };
}
