/**
 * Repositories this project shares with other projects on the same machine (1721).
 * One repository can serve several projects (a shared kernel, a library, a club's data
 * service). Each project keeps its own threads, plans and memory; agents only need to
 * know the repository is shared, so they change it compatibly and keep facts about its
 * code in the repository itself instead of in each project's memory.
 *
 * Matching is by the repository's origin as `owner/name` (the remote without its host,
 * GitLab subgroups and Azure paths kept whole), never by folder: two clones in different
 * folders are the same repository. Copies of this same project (one logical project
 * linked across machines) are not other projects. Only lists already read are used, so
 * building a thread's context never runs Git for another project.
 *
 * @module sharedRepositories
 */
import {
  isAutomatedProject,
  type ProjectOriginInput,
} from "@specweave-studio/shared/projectOrigin";

import { fenceLine } from "./promptFence.ts";

/** One repository a project's folder holds: "." for the folder's own. */
export interface HeldRepository {
  readonly relativePath: string;
  /** `owner/name`, or null when the clone has no usable remote. */
  readonly origin: string | null;
}

/** Another project on this machine and the repositories its folder holds. */
export interface OtherProject {
  readonly projectId: string;
  readonly title: string;
  /** Its logical project id; linked copies of one project share it. */
  readonly logicalId: string | null;
  readonly repositories: ReadonlyArray<HeldRepository>;
}

/** What a repository list needs: the found clones and the folder's own origin. */
export interface RepositoryListLike {
  readonly rootOrigin?: string | null | undefined;
  readonly found: ReadonlyArray<{
    readonly relativePath: string;
    readonly origin: string | null;
    readonly state: string;
  }>;
}

const MAX_LINES = 10;
const MAX_TITLES = 3;
const MAX_TITLE_LENGTH = 60;

const keyOf = (origin: string | null) => origin?.trim().toLowerCase() || null;

/** A title as one short line: no line breaks, quotes or runaway length. */
export function safeTitle(title: string): string {
  const flat = title.replace(/["“”]/gu, "'").replace(/\s+/gu, " ").trim();
  return flat.length > MAX_TITLE_LENGTH ? `${flat.slice(0, MAX_TITLE_LENGTH - 1)}…` : flat;
}

/** The repositories a project's folder holds: its own first, then available clones. */
export function heldRepositories(list: RepositoryListLike | null): ReadonlyArray<HeldRepository> {
  if (list === null) return [];
  const held: Array<HeldRepository> = [];
  if (list.rootOrigin) held.push({ relativePath: ".", origin: list.rootOrigin });
  for (const repository of list.found)
    if (repository.state === "available")
      held.push({ relativePath: repository.relativePath, origin: repository.origin });
  return held;
}

/** For each own repository another project also holds: its path, origin and those projects. */
export function sharedRepositories(input: {
  readonly projectId: string;
  readonly logicalId: string | null;
  readonly own: ReadonlyArray<HeldRepository>;
  readonly others: ReadonlyArray<OtherProject>;
}): ReadonlyArray<{
  readonly relativePath: string;
  readonly origin: string;
  readonly titles: ReadonlyArray<string>;
}> {
  const users = new Map<string, Array<string>>();
  for (const other of input.others) {
    if (other.projectId === input.projectId) continue;
    if (input.logicalId !== null && other.logicalId === input.logicalId) continue;
    const title = safeTitle(other.title);
    for (const repository of other.repositories) {
      const key = keyOf(repository.origin);
      if (key === null) continue;
      const titles = users.get(key) ?? [];
      if (!titles.includes(title)) titles.push(title);
      users.set(key, titles);
    }
  }
  const seen = new Set<string>();
  const shared: Array<{ relativePath: string; origin: string; titles: ReadonlyArray<string> }> = [];
  for (const repository of input.own) {
    const key = keyOf(repository.origin);
    if (key === null || seen.has(key)) continue;
    const titles = users.get(key);
    if (titles === undefined) continue;
    seen.add(key);
    shared.push({
      relativePath: repository.relativePath,
      origin: repository.origin!,
      titles: titles.toSorted((a, b) => a.localeCompare(b)),
    });
  }
  return shared;
}

/** The context paragraph, or "" when nothing is shared. */
export function sharedRepositoryContext(shared: ReturnType<typeof sharedRepositories>): string {
  if (shared.length === 0) return "";
  const lines = shared.slice(0, MAX_LINES).map((entry) => {
    const named = entry.titles.slice(0, MAX_TITLES).map((title) => `"${title}"`);
    const more =
      entry.titles.length > MAX_TITLES ? ` and ${entry.titles.length - MAX_TITLES} more` : "";
    return `- ${entry.origin} (${entry.relativePath}): also used by ${named.join(", ")}${more}`;
  });
  const extra = shared.length > MAX_LINES ? `\nand ${shared.length - MAX_LINES} more` : "";
  return `Repositories other projects on this machine also use. Each project keeps its own threads, plans and memory. A change here reaches them too, so keep shared code backward compatible, and keep facts about a shared repository's code in that repository (its AGENTS.md or docs/), not in project memory:\n${lines.join("\n")}${extra}`;
}

/** As `comparable` in projectRouting.ts: lowercase words, space-separated and space-padded. */
function nameWords(text: string): string {
  return ` ${(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(" ")} `;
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
// the turn path. It lives in this file because ProjectWorkspaceService already
// imports it: a module that service newly imports tips the server layer's
// inferred type past the checker's limits (server.ts reports a missing service).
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

/** The last segment of a path or `owner/name` origin, either slash. */
function lastSegment(path: string): string {
  const parts = path.split(/[\\/]/u).filter((part) => part !== "");
  return parts.at(-1) ?? "";
}

const normalized = (name: string) => nameWords(name).trim();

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
  const padded = nameWords(whole);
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
  const found = hitsOf(words, candidates);
  // An archived or paused project's own name yields to a live project that
  // names the same word exactly, even as a repository it holds.
  const liveExact = new Set(
    found
      .filter((hit) => hit.rank >= RANK.repository && candidates[hit.candidate]!.inactive !== true)
      .map((hit) => hit.match.said),
  );
  const hits = found.filter(
    (hit) => candidates[hit.candidate]!.inactive !== true || !liveExact.has(hit.match.said),
  );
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
