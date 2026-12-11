// @effect-diagnostics nodeBuiltinImport:off
import * as NodePath from "node:path";
import {
  projectAssistantAccess,
  projectCoordinatorIsFenced,
  type Project,
} from "@specweave-studio/contracts";

import { withoutComposerContextEnvelope } from "@specweave-studio/shared/composerContextReferences";
import {
  isAutomatedProject,
  type ProjectOriginInput,
} from "@specweave-studio/shared/projectOrigin";

import { fenceLine } from "./promptFence.ts";
import { safeTitle, type HeldRepository } from "./sharedRepositories.ts";
import { workerFollowUpText } from "./workerFollowUp.ts";
/**
 * Which projects a personal assistant may hand work to. The evidence is the
 * approval it already has: its own folder and the additional folders the user
 * approved for it, which every agent in it can already read and write. A
 * project whose folder lies inside one of those may receive its requests;
 * nothing here adds a folder, a grant or a credential.
 */
export type RouteRefusal =
  | "self"
  | "not_found"
  | "deleted"
  | "archived"
  | "paused"
  | "transferred"
  | "assistant_off"
  | "outside_folders";

type RoutingProject = Pick<Project, "id" | "title" | "workspaceRoot" | "deletedAt"> & {
  readonly workspaceSettings?: Project["workspaceSettings"] | undefined;
};

/** True when `path` is `root` or inside it. Both must already be real, absolute paths. */
export function isWithinFolder(root: string, path: string): boolean {
  const relative = NodePath.relative(root, path);
  return (
    relative === "" ||
    (relative !== ".." &&
      !relative.startsWith(`..${NodePath.sep}`) &&
      !NodePath.isAbsolute(relative))
  );
}

/** The assistant's folders that count as access evidence: its own and its approved ones. */
export function assistantFolders(assistant: RoutingProject): ReadonlyArray<string> {
  return [
    ...(assistant.workspaceRoot === null ? [] : [assistant.workspaceRoot]),
    ...(assistant.workspaceSettings?.environment.additionalFolders ?? []),
  ];
}

/** The approved folder that covers `targetRoot`, comparing real paths; null when none does. */
export function grantingFolder(
  folders: ReadonlyArray<{ readonly folder: string; readonly real: string }>,
  targetReal: string,
): string | null {
  // The narrowest folder is the most specific evidence.
  let best: { readonly folder: string; readonly real: string } | null = null;
  for (const entry of folders)
    if (isWithinFolder(entry.real, targetReal) && (!best || entry.real.length > best.real.length))
      best = entry;
  return best?.folder ?? null;
}

/** Why `target` cannot take a routed request, ignoring folders; null when its state allows it. */
export function routeStateRefusal(
  assistant: RoutingProject,
  target: RoutingProject | undefined,
): RouteRefusal | null {
  if (target === undefined) return "not_found";
  if (target.id === assistant.id) return "self";
  if (target.deletedAt !== null) return "deleted";
  const settings = target.workspaceSettings;
  if (projectCoordinatorIsFenced(settings)) return "transferred";
  if (settings?.archived) return "archived";
  if (settings?.paused) return "paused";
  if (!projectAssistantAccess(settings)) return "assistant_off";
  return null;
}

/** The words alone, lowercased and space-separated, so punctuation and quote styles never matter. */
export function comparable(text: string): string {
  return ` ${(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(" ")} `;
}

/**
 * True when `quote` is words the user actually wrote in one of `texts`: the
 * provenance of the quoted request. This does not classify intent: the assistant
 * must still distinguish a request for action from discussion or a report.
 */
export function userAskedIn(quote: string, texts: ReadonlyArray<string>): boolean {
  const wanted = comparable(quote);
  if (wanted.trim() === "") return false;
  return texts.some((text) => comparable(text).includes(wanted));
}

export const ROUTE_NOT_ASKED_MESSAGE =
  "The personal assistant's chat stays separate from project chats. Route only when the user's own words ask for work in that project (to investigate, fix, change, ship, merge, stop or steer something in it), and pass those words, copied exactly, as userAsked. Answer anything else here. When the user asks how a project is doing, read it with studio_thread_list and studio_thread_read and report here, without posting into the project.";

export function routeRefusalMessage(
  refusal: RouteRefusal,
  names: { readonly assistant: string; readonly target: string },
): string {
  switch (refusal) {
    case "self":
      return `${names.target} is this assistant's own project; start the work here with delegate_task.`;
    case "not_found":
    case "deleted":
      return "That project does not exist here. studio_route_targets lists the projects you can route to.";
    case "archived":
      return `${names.target} is archived. Only the user can restore it; tell them and do not start its work elsewhere.`;
    case "paused":
      return `${names.target} is paused. Only the user can resume it; tell them and do not start its work elsewhere.`;
    case "transferred":
      return `${names.target}'s coordinator moved to another machine; route the work there.`;
    case "assistant_off":
      return `${names.target} is switched off for ${names.assistant}: the user turned off "Persi can read and send work here" in that project's settings, or marked it a shared or work project. Only they can turn it on; tell them, and do not start its work elsewhere.`;
    case "outside_folders":
      return `${names.target}'s folder is outside ${names.assistant}'s approved folders, so ${names.assistant} cannot hand it work. The user can add that folder under ${names.assistant}'s project settings > Environment, or you can offer to reach all their projects with studio_route_reach_propose, which shows them a card to decide on. Do not ask for or add a folder yourself, and do not start its work here or in another project.`;
  }
}

// ---------------------------------------------------------------------------
// Owner check (1771): which of the user's projects a message typed to the
// personal assistant names, so the assistant settles the owner before it does
// any work. The server matches the typed words against each other project's
// title, folder name and the repositories its folder holds, and puts a short
// note in front of the message. The note is a hint for the model: it never
// skips the route confirm card (routeGuards.ts decides that from the user's
// words). Goal, instructions, memory, thread titles and increments are never
// names. Pure: held repositories come from the cached peek, never from Git on
// the turn path. It lives in this file, not its own: a new module here changes
// how tsc splits files between CI's two checkers, and server.ts then reports a
// false missing-service error.
// ---------------------------------------------------------------------------

export type OwnerSource = "title" | "folder" | "repository";

export interface OwnerName {
  /** The name as the project shows it, for the note. */
  readonly name: string;
  readonly source: OwnerSource;
}

export interface OwnerCandidate {
  readonly projectId: string;
  readonly title: string;
  readonly names: ReadonlyArray<OwnerName>;
  /** Archived or paused: it yields a word to a live project that claims it too. */
  readonly inactive?: boolean | undefined;
}

export interface OwnerMatch {
  readonly projectId: string;
  readonly title: string;
  /** The user's words that matched, in comparable form. */
  readonly said: string;
  readonly name: string;
  readonly source: OwnerSource;
  readonly kind: "exact" | "compound";
}

export interface OwnerCheck {
  readonly owners: ReadonlyArray<OwnerMatch>;
  readonly ambiguous: ReadonlyArray<{
    readonly said: string;
    readonly titles: ReadonlyArray<string>;
  }>;
}

/** The same floor as the 1687 route guard: shorter names are ordinary words. */
const NAME_MIN_CHARS = 4;
/** A name run together with more letters ("SpecWeaveCode") counts only from this length. */
const COMPOUND_MIN_CHARS = 8;
const COMPOUND_MIN_EXTRA = 3;
const MAX_OWNERS = 3;
const MAX_AMBIGUOUS = 2;
const MAX_REPOSITORY_NAMES = 12;
const MAX_NOTE_NAME = 60;
/** Only the start of a long message is matched: a pasted log names no owner. */
const MAX_MATCHED_CHARS = 8_000;

/** Repository names so common that a message using them says nothing about a project. */
const GENERIC_REPOSITORY_NAMES: ReadonlySet<string> = new Set([
  "app",
  "apps",
  "web",
  "api",
  "docs",
  "site",
  "website",
  "server",
  "client",
  "backend",
  "frontend",
  "mobile",
  "infra",
  "core",
  "shared",
  "common",
  "utils",
  "tools",
  "scripts",
  "config",
  "data",
  "test",
  "tests",
  "main",
  "master",
  "platform",
  "status",
  "notes",
  "assets",
  "home",
]);

/** Word endings that make a name an ordinary word ("footballing"), not a longer name. */
const INFLECTIONS: ReadonlySet<string> = new Set([
  "ing",
  "ings",
  "ers",
  "ered",
  "ering",
  "ation",
  "ations",
  "ment",
  "ments",
  "ness",
  "less",
  "able",
]);

const RANK = { title: 3, folder: 3, repository: 2 } as const;
const COMPOUND_RANK = 1;

const COMMAND_LINE = /^\s*[/$]/u;

/** The last segment of a path or `owner/name` origin, either slash. */
function lastSegment(path: string): string {
  const parts = path.split(/[\\/]/u).filter((part) => part !== "");
  return parts.at(-1) ?? "";
}

const normalized = (name: string) => comparable(name).trim();

/**
 * A project whose name and repositories other projects' agents never see (1721,
 * 1771): a chat's Scratch folder, a personal assistant or an automated check.
 * Shared by the owner check, the shared-repository paragraph and studio_route_targets.
 */
export function keptFromOtherProjects(
  project: ProjectOriginInput,
  isScratchRoot: (workspaceRoot: string) => boolean,
): boolean {
  return (
    (project.workspaceRoot !== null && isScratchRoot(project.workspaceRoot)) ||
    project.workspaceSettings?.kind === "personal" ||
    isAutomatedProject(project)
  );
}

/** The names other code may match a project by, from its title, folder and held repositories. */
export function ownerCandidate(
  project: {
    readonly projectId: string;
    readonly title: string;
    readonly workspaceRoot: string | null;
    readonly inactive?: boolean | undefined;
  },
  held: ReadonlyArray<HeldRepository>,
  ownNames: ReadonlyArray<string>,
): OwnerCandidate {
  const own = new Set(ownNames.map(normalized).filter((name) => name !== ""));
  const seen = new Set<string>();
  const names: Array<OwnerName> = [];
  const add = (name: string, source: OwnerSource) => {
    const n = normalized(name);
    const compact = n.replaceAll(" ", "");
    if (compact.length < NAME_MIN_CHARS) return;
    // A title is the person's own choice; a folder or repository called "docs" is not a name.
    if (source !== "title" && GENERIC_REPOSITORY_NAMES.has(compact)) return;
    if (own.has(n) || seen.has(n)) return;
    seen.add(n);
    names.push({ name, source });
  };
  add(project.title, "title");
  if (project.workspaceRoot !== null) add(lastSegment(project.workspaceRoot), "folder");
  for (const repository of held) {
    if (repository.relativePath !== ".") add(lastSegment(repository.relativePath), "repository");
    if (repository.origin !== null) add(lastSegment(repository.origin), "repository");
  }
  return {
    projectId: project.projectId,
    title: project.title,
    names,
    ...(project.inactive === true ? { inactive: true } : {}),
  };
}

/** The repository names a project's folder holds, for display: deduped, at most 12. */
export function repositoryNames(held: ReadonlyArray<HeldRepository>): ReadonlyArray<string> {
  const seen = new Set<string>();
  const names: Array<string> = [];
  const add = (name: string) => {
    const key = name.toLowerCase();
    if (name === "" || seen.has(key) || names.length >= MAX_REPOSITORY_NAMES) return;
    seen.add(key);
    names.push(name);
  };
  for (const repository of held) {
    if (repository.relativePath !== ".") add(lastSegment(repository.relativePath));
    if (repository.origin !== null) add(lastSegment(repository.origin));
  }
  return names;
}

interface Hit {
  readonly candidate: number;
  readonly match: OwnerMatch;
  readonly rank: number;
  readonly position: number;
}

/** The typed words, read once: each word's first position, and the long words longest first. */
interface Words {
  readonly padded: string;
  readonly first: ReadonlyMap<string, number>;
  readonly long: ReadonlyArray<readonly [string, number]>;
}

function wordsOf(text: string): Words {
  // A name deep in a pasted log is not the person asking; cut at a word, so no
  // longer word is cut into a name.
  const cut = text.length <= MAX_MATCHED_CHARS ? text : text.slice(0, MAX_MATCHED_CHARS);
  const whole =
    cut.length < text.length && /[\p{L}\p{N}]/u.test(text[cut.length]!)
      ? cut.replace(/[\p{L}\p{N}]+$/u, "")
      : cut;
  const padded = comparable(whole);
  const first = new Map<string, number>();
  padded
    .trim()
    .split(" ")
    .forEach((token, position) => {
      if (token !== "" && !first.has(token)) first.set(token, position);
    });
  const long = [...first.entries()]
    .filter(([token]) => token.length >= COMPOUND_MIN_CHARS + COMPOUND_MIN_EXTRA)
    .sort((a, b) => b[0].length - a[0].length);
  return { padded, first, long };
}

/** The position of the word starting at `index` in the padded text. */
const positionAt = (padded: string, index: number) =>
  padded.slice(0, index + 1).split(" ").length - 2;

/**
 * A name matches exactly when one typed word is the name run together, or when
 * the name's own words, as the name splits them, appear as whole words. Typed
 * words are never joined on their own: "any model" is not "anymodel".
 */
function hitsOf(words: Words, candidates: ReadonlyArray<OwnerCandidate>) {
  const hits: Array<Hit> = [];
  candidates.forEach((candidate, index) => {
    for (const { name, source } of candidate.names) {
      const n = normalized(name);
      const compact = n.replaceAll(" ", "");
      const hit = (said: string, kind: OwnerMatch["kind"], rank: number, position: number) =>
        hits.push({
          candidate: index,
          match: {
            projectId: candidate.projectId,
            title: candidate.title,
            said,
            name,
            source,
            kind,
          },
          rank,
          position,
        });
      let exact = false;
      const single = words.first.get(compact);
      if (single !== undefined) {
        hit(compact, "exact", RANK[source], single);
        exact = true;
      }
      if (n.includes(" ")) {
        const at = words.padded.indexOf(` ${n} `);
        if (at !== -1) {
          hit(n, "exact", RANK[source], positionAt(words.padded, at));
          exact = true;
        }
      }
      if (exact || compact.length < COMPOUND_MIN_CHARS) continue;
      for (const [token, position] of words.long) {
        if (token.length - compact.length < COMPOUND_MIN_EXTRA) break;
        if (token.startsWith(compact) && !INFLECTIONS.has(token.slice(compact.length)))
          hit(token, "compound", COMPOUND_RANK, position);
      }
    }
  });
  return hits;
}

const better = (a: Hit, b: Hit) =>
  a.rank > b.rank || (a.rank === b.rank && a.position < b.position);

/**
 * The projects a message names. A word one project claims makes it an owner;
 * a word two projects claim at the same rank is ambiguous, unless all but one
 * of them are owners through other words. A project's title or folder beats
 * another project's repository for the same word.
 */
export function ownersNamedIn(text: string, candidates: ReadonlyArray<OwnerCandidate>): OwnerCheck {
  const words = wordsOf(text);
  if (words.first.size === 0) return { owners: [], ambiguous: [] };
  const hits = hitsOf(words, candidates);
  // Per said, only the hits at its highest rank stay.
  const topRank = new Map<string, number>();
  for (const hit of hits)
    topRank.set(hit.match.said, Math.max(topRank.get(hit.match.said) ?? 0, hit.rank));
  const atTop = hits.filter((hit) => hit.rank === topRank.get(hit.match.said));
  // A live project keeps a word an archived or paused one claims at the same rank.
  const live = new Set(
    atTop
      .filter((hit) => candidates[hit.candidate]!.inactive !== true)
      .map((hit) => hit.match.said),
  );
  const surviving = atTop.filter(
    (hit) => candidates[hit.candidate]!.inactive !== true || !live.has(hit.match.said),
  );
  const claims = new Map<string, Set<number>>();
  for (const hit of surviving) {
    const set = claims.get(hit.match.said) ?? new Set<number>();
    set.add(hit.candidate);
    claims.set(hit.match.said, set);
  }
  // Each owner keeps its best hit among the words only it claims.
  const owned = new Map<number, Hit>();
  for (const hit of surviving) {
    if (claims.get(hit.match.said)!.size !== 1) continue;
    const kept = owned.get(hit.candidate);
    if (kept === undefined || better(hit, kept)) owned.set(hit.candidate, hit);
  }
  const owners = [...owned.values()]
    .sort((a, b) => a.position - b.position || a.candidate - b.candidate)
    .slice(0, MAX_OWNERS)
    .map((hit) => hit.match);
  const firstPosition = new Map<string, number>();
  for (const hit of surviving)
    firstPosition.set(
      hit.match.said,
      Math.min(firstPosition.get(hit.match.said) ?? hit.position, hit.position),
    );
  const ambiguous = [...claims.entries()]
    .map(([said, projects]) => ({
      said,
      left: [...projects].filter((candidate) => !owned.has(candidate)).sort((a, b) => a - b),
    }))
    // A word one of its claimants already owns through another word is settled.
    .filter((entry) => entry.left.length >= 2 && entry.left.length === claims.get(entry.said)!.size)
    .sort((a, b) => firstPosition.get(a.said)! - firstPosition.get(b.said)!)
    .slice(0, MAX_AMBIGUOUS)
    .map((entry) => ({
      said: entry.said,
      titles: entry.left.map((index) => candidates[index]!.title),
    }));
  return { owners, ambiguous };
}

/** One quoted line that cannot close the bracketed note early. */
const shown = (value: string) => fenceLine(safeTitle(value), MAX_NOTE_NAME).replace(/[[\]]/gu, " ");

const SOURCE_WORDS: Record<OwnerSource, string> = {
  title: "title",
  folder: "folder name",
  repository: "repository",
};

function matchLine(match: OwnerMatch): string {
  const project = `project "${shown(match.title)}"`;
  if (match.kind === "compound")
    return `"${match.said}" looks like "${shown(match.name)}", the ${SOURCE_WORDS[match.source]} of ${project}.`;
  if (match.source === "repository")
    return `"${match.said}" is the repository "${shown(match.name)}" in the folder of ${project}.`;
  return `"${match.said}" is the ${SOURCE_WORDS[match.source]} of ${project}.`;
}

const NOTE_HEAD = "[Persi owner check, from project names, not the user's words:";
const NOTE_TAIL =
  "If the message asks for work on what a project named here holds (to investigate, fix, change, ship, merge, stop or steer it), that project owns it: call studio_route_targets, then studio_project_route, once per owning project. If studio_route_targets lists an owner as unavailable, say in one line which project owns the work and why, and start none of it here; when its folder is outside your approved folders, also offer studio_route_reach_propose once and end your turn. Never do a project's work in one of your topics or with a worker here, and never tell a topic to do it.]";

/** The one-line note put in front of the user's message, or "" when the message names no project. */
export function ownerCheckNote(check: OwnerCheck): string {
  if (check.owners.length === 0 && check.ambiguous.length === 0) return "";
  const lines = [
    ...check.owners.map(matchLine),
    ...check.ambiguous.map(
      (entry) =>
        `"${entry.said}" fits more than one project: ${entry.titles.map((title) => `"${shown(title)}"`).join(", ")}. If the message asks for their work and its words do not settle which, ask the user once with ask_user, most likely first.`,
    ),
  ];
  return [NOTE_HEAD, ...lines, NOTE_TAIL].join(" ");
}

/**
 * The stored message's fields the check reads. Spelled out here: importing the
 * provider adapter's message type into this module makes an import cycle that
 * the server layer's inferred type does not survive.
 */
export interface TypedMessage {
  readonly messageId: string;
  readonly text: string;
  readonly createdBy?: string | undefined;
  readonly creationSource?: string | undefined;
  readonly senderThreadId?: string | undefined;
  readonly scheduledTaskId?: string | undefined;
  readonly peerMessage?: unknown;
  readonly notification?: unknown;
  readonly delegatedCompletion?: unknown;
}

/** Sent from the person's phone through the project's Telegram bot: relayed by the server, written by them. */
const sentFromPersonsPhone = (messageId: string): boolean =>
  messageId.startsWith("telegram-message:");

/**
 * The words the person typed in this stored message, or null when the message
 * is not theirs to check: an agent's or a schedule's message, a card answer the
 * server wrote, or a command line. Called on the message as stored, never on
 * the provider text, which carries notes, handoff history and child results in
 * front of it. A composer context envelope, if one is there, is taken off.
 */
export function ownerCheckWords(message: TypedMessage): string | null {
  if (message.createdBy !== "user") return null;
  if (message.scheduledTaskId !== undefined) return null;
  if (
    message.peerMessage !== undefined ||
    message.notification !== undefined ||
    message.delegatedCompletion !== undefined
  )
    return null;
  // A reply the person typed in one of the assistant's topics arrives wrapped,
  // with that topic as sender; any other relayed message is not theirs.
  const followUp = workerFollowUpText({
    id: message.messageId,
    text: message.text,
    senderThreadId: message.senderThreadId,
  });
  if (message.senderThreadId !== undefined && followUp === null) return null;
  const typed =
    message.creationSource === "web" ||
    message.creationSource === "mobile" ||
    sentFromPersonsPhone(message.messageId);
  if (!typed) return null;
  // A mention or attachment is stored as a link; its label is the person's word, its address is not.
  const words = withoutComposerContextEnvelope(followUp ?? message.text).replace(
    /\]\(studio-context:\/\/[^)\s]*\)/gu,
    "]",
  );
  return COMMAND_LINE.test(words) ? null : words;
}
