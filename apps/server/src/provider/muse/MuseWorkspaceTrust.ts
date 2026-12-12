/**
 * MuseWorkspaceTrust: whether a thread folder is one of the folders the person
 * listed in the Muse setting "Folders Muse may trust", or inside one.
 *
 * Muse trusts a workspace only by exact match on its root, so a parent folder
 * in its own trust file covers nothing below it. The app instead passes
 * `--trust-workspace` for folders under a listed root. It never writes Muse's
 * trust file. Both paths are compared as real paths on a path-segment
 * boundary, so `/a/b-c` is not inside `/a/b`. An empty list, an empty or
 * relative entry, and any failure to resolve a path never grant trust.
 *
 * @module provider/muse/MuseWorkspaceTrust
 */
import type * as Path from "effect/Path";
import { nodePath } from "../../nodePath.ts";

/** Expand a leading `~` with the given home; undefined when it cannot be. */
function expandHome(entry: string, home: string | undefined, path: Path.Path) {
  if (entry === "~") return home;
  if (entry.startsWith("~/") || entry.startsWith("~\\")) {
    return home ? path.join(home, entry.slice(2)) : undefined;
  }
  return entry;
}

/** `child` is `parent` or sits inside it, compared on a path-segment boundary. */
export function isSameOrInside(parent: string, child: string, path: Path.Path = nodePath) {
  const relative = path.relative(parent, child);
  if (relative === "") return true;
  if (path.isAbsolute(relative)) return false;
  return relative !== ".." && !relative.startsWith(`..${path.sep}`);
}

/**
 * True when `cwd` is a listed root or inside one. Each root is resolved on its
 * own: a root that is missing or unreadable is skipped, and a `cwd` that
 * cannot be resolved is never trusted.
 */
export async function museWorkspaceTrusted(
  cwd: string,
  roots: ReadonlyArray<string> | undefined,
  realpath: (path: string) => Promise<string>,
  home?: string,
  path: Path.Path = nodePath,
): Promise<boolean> {
  const listed = (roots ?? []).flatMap((raw) => {
    const entry = typeof raw === "string" ? raw.trim() : "";
    if (!entry) return [];
    const expanded = expandHome(entry, home?.trim() || undefined, path);
    return expanded && path.isAbsolute(expanded) ? [expanded] : [];
  });
  if (listed.length === 0 || !cwd || !path.isAbsolute(cwd)) return false;
  let folder: string;
  try {
    folder = await realpath(cwd);
  } catch {
    return false;
  }
  for (const root of listed) {
    let resolved: string;
    try {
      resolved = await realpath(root);
    } catch {
      continue;
    }
    if (isSameOrInside(resolved, folder, path)) return true;
  }
  return false;
}
