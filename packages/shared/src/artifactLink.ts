/**
 * `studio://app/artifact?project=<id>&path=<relative path>` names a file of a project (1728).
 *
 * The link never carries a full path: `path` is relative to the project's own folder (or
 * its app-managed workspace), or to a thread's worktree when `thread` is given. `machine`
 * names the environment that has the file, for a reader on another machine. A file in one
 * of a project's extra folders has no link, because extra folders differ per machine.
 * Reading a link never creates or writes anything.
 */

export const ARTIFACT_LINK_PREFIX = "studio://app/artifact";

const MAX_ID_LENGTH = 1024;
const MAX_PATH_LENGTH = 4096;

export interface ArtifactLink {
  readonly projectId: string;
  /** Forward slashes, no leading slash, no `.` or `..` segment. */
  readonly relativePath: string;
  readonly threadId?: string;
  readonly environmentId?: string;
}

export type ArtifactLinkProblem =
  | "not_an_artifact_link"
  | "missing_project"
  | "missing_path"
  | "absolute_path"
  | "path_leaves_project"
  | "invalid";

export type ParsedArtifactLink =
  | { readonly ok: true; readonly link: ArtifactLink }
  | { readonly ok: false; readonly problem: ArtifactLinkProblem; readonly reason: string };

const REASONS: Record<ArtifactLinkProblem, string> = {
  not_an_artifact_link: "This is not a link to a project file.",
  missing_project: "This link does not say which project the file belongs to.",
  missing_path: "This link does not say which file to open.",
  absolute_path: "This link names a full path on a machine, which links to project files never do.",
  path_leaves_project: "This link points outside its project, so it was not opened.",
  invalid: "This link is not written correctly, so it was not opened.",
};

const refuse = (problem: ArtifactLinkProblem): ParsedArtifactLink => ({
  ok: false,
  problem,
  reason: REASONS[problem],
});

const hasControl = (value: string) =>
  [...value].some((char) => {
    const code = char.charCodeAt(0);
    return code < 32 || code === 127;
  });

/** A project-relative path as a link may carry it, or the reason it may not. */
export function artifactLinkPath(
  written: string,
): { readonly path: string } | { readonly problem: ArtifactLinkProblem } {
  if (written.length === 0) return { problem: "missing_path" };
  if (written.length > MAX_PATH_LENGTH || hasControl(written)) return { problem: "invalid" };
  // Spaces around a path are trimmed by what reads it later, so `" /etc"` would become a full
  // path there. A path that needs them is not one a link carries.
  if (written !== written.trim()) return { problem: "invalid" };
  // A drive letter, a UNC share, a root or the home shorthand: all full paths.
  const full = (value: string) => /^([A-Za-z]:|[\\/]|~)/.test(value);
  if (full(written)) return { problem: "absolute_path" };
  const segments = written.split(/[\\/]/);
  if (segments.some((segment) => segment.trim() === ".."))
    return { problem: "path_leaves_project" };
  // A segment with spaces around it, or ending in a dot, is another name once a disk trims it.
  if (segments.some((segment) => segment !== segment.trim() || /[^.]\.+$/.test(segment)))
    return { problem: "invalid" };
  const kept = segments.filter((segment) => segment !== "" && segment !== ".");
  if (kept.length === 0) return { problem: "missing_path" };
  const path = kept.join("/");
  // Checked again on what is left: `./C:/x` and `./~/x` are full paths once the dot is gone.
  return full(path) ? { problem: "absolute_path" } : { path };
}

const idOf = (value: string | null): string | null | "invalid" => {
  if (value === null || value === "") return null;
  return value.length > MAX_ID_LENGTH ||
    hasControl(value) ||
    value !== value.trim() ||
    /\s/.test(value)
    ? "invalid"
    : value;
};

export function parseArtifactLink(href: string): ParsedArtifactLink {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return refuse("not_an_artifact_link");
  }
  if (
    !["studio:", "studio-dev:"].includes(url.protocol) ||
    url.host !== "app" ||
    url.pathname.replace(/\/+$/, "") !== "/artifact"
  )
    return refuse("not_an_artifact_link");
  if (url.username !== "" || url.password !== "") return refuse("invalid");
  const projectId = idOf(url.searchParams.get("project"));
  if (projectId === null) return refuse("missing_project");
  const threadId = idOf(url.searchParams.get("thread"));
  const environmentId = idOf(url.searchParams.get("machine"));
  if (projectId === "invalid" || threadId === "invalid" || environmentId === "invalid")
    return refuse("invalid");
  // One of each: a second `path` or `project` could show one file and open another.
  for (const key of ["project", "path", "thread", "machine"])
    if (url.searchParams.getAll(key).length > 1) return refuse("invalid");
  const path = artifactLinkPath(url.searchParams.get("path") ?? "");
  if ("problem" in path) return refuse(path.problem);
  return {
    ok: true,
    link: {
      projectId,
      relativePath: path.path,
      ...(threadId === null ? {} : { threadId }),
      ...(environmentId === null ? {} : { environmentId }),
    },
  };
}

/** The link to a file, or null when its path cannot be put in one. */
export function formatArtifactLink(link: ArtifactLink): string | null {
  const path = artifactLinkPath(link.relativePath);
  if ("problem" in path) return null;
  for (const id of [link.projectId, link.threadId, link.environmentId])
    if (id !== undefined && (id === "" || idOf(id) !== id)) return null;
  const query = new URLSearchParams({ project: link.projectId, path: path.path });
  if (link.threadId !== undefined) query.set("thread", link.threadId);
  if (link.environmentId !== undefined) query.set("machine", link.environmentId);
  return `${ARTIFACT_LINK_PREFIX}?${query.toString()}`;
}
