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
