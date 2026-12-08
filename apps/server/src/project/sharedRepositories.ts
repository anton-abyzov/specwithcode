/**
 * Repositories this project shares with other projects on the same machine (1721).
 * One repository can serve several projects (a shared kernel, a library, a club's data
 * service). Each project keeps its own threads, plans and memory; agents only need to
 * know the repository is shared, so they change it carefully and record facts about it
 * once, in the project that owns that subject, instead of copying them.
 *
 * Matching is by the repository's `owner/name`, never by path: two clones of one
 * repository in different folders are the same repository. Copies of this same project
 * (one logical project linked across machines) are not "other projects".
 *
 * @module sharedRepositories
 */

/** One of this project's repositories, as the found list names it. */
export interface OwnRepository {
  readonly relativePath: string;
  /** `owner/name`, or null when the clone has no usable remote. */
  readonly origin: string | null;
}

/** Another project on this machine, with the repository its folder holds. */
export interface OtherProject {
  readonly projectId: string;
  readonly title: string;
  /** Its logical project id; copies of this project share it. */
  readonly logicalId: string | null;
  /** `owner/name` of the repository at or around its folder, or null. */
  readonly repository: string | null;
}

/** Lines are capped: a machine with many projects must not swamp the context. */
const MAX_LINES = 10;
const MAX_TITLES = 3;

const keyOf = (origin: string | null) => origin?.trim().toLowerCase() || null;

/**
 * `owner/name` from a canonical key such as `github.com/owner/name`, or null.
 * Exported for tests.
 */
export function ownerNameOfCanonicalKey(canonicalKey: string | null | undefined): string | null {
  if (!canonicalKey) return null;
  const parts = canonicalKey
    .replaceAll("\\", "/")
    .replace(/\.git$/iu, "")
    .split("/")
    .filter((part) => part.length > 0);
  return parts.length >= 3 ? parts.slice(-2).join("/").toLowerCase() : null;
}

/** For each own repository another project also uses: its path, name and those projects. */
export function sharedRepositories(input: {
  readonly projectId: string;
  readonly logicalId: string | null;
  readonly own: ReadonlyArray<OwnRepository>;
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
    const key = keyOf(other.repository);
    if (key === null) continue;
    const titles = users.get(key) ?? [];
    if (!titles.includes(other.title)) titles.push(other.title);
    users.set(key, titles);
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
  return `Repositories other projects on this machine also use. Each project keeps its own threads, plans and memory. A change here reaches them too, so keep shared code backward compatible, and record a fact about a shared repository once, in the project that owns that subject, rather than copying it here:\n${lines.join("\n")}${extra}`;
}
