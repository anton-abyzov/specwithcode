/**
 * What an install is of (1776): a thread's `html_render` page, or a project
 * file. A file app keeps the page record's shape so every reader of a record
 * works unchanged: its thread id and attachment id are placeholders no thread
 * or page can have, and its project and path live in `source`. The launcher
 * still names only the install id (1475 AC-03).
 */
import type {
  DesktopArtifactApp,
  DesktopArtifactAppInstallInput,
  DesktopArtifactAppSource,
} from "@specweave-studio/contracts";

/** Not a page id (`artifactAppPageFileName` refuses it), so a file app never reads a page. */
export const PROJECT_FILE_ATTACHMENT_ID = "project-file";

/** A thread id no thread has: thread ids never contain a space. */
export function projectFileThreadId(projectId: string): string {
  return `project file ${projectId}`.slice(0, 256);
}

/**
 * A path inside the project, with `/` separators, or null. Absolute paths,
 * drive and UNC paths, `..` and control characters are refused, so a record
 * can never point the window outside the project's folder.
 */
export function projectFilePath(path: string): string | null {
  if (path.length === 0 || path.length > 1024) return null;
  for (const char of path) {
    const code = char.charCodeAt(0);
    if (code < 0x20 || code === 0x7f) return null;
  }
  const slashed = path.replaceAll("\\", "/");
  if (slashed.startsWith("/")) return null;
  const segments = slashed.split("/").filter((segment) => segment !== "" && segment !== ".");
  // Checked on the segments themselves: `./C:/x` is a drive path once `.` is dropped. No
  // colon at all, so no drive letter anywhere and no Windows alternate data stream.
  if (segments.length === 0 || segments.some((segment) => segment === ".." || segment.includes(":"))) {
    return null;
  }
  const relative = segments.join("/");
  return /\.html?$/i.test(relative) ? relative : null;
}

export type ArtifactAppInstallRequest =
  | { readonly ok: true; readonly input: DesktopArtifactAppInstallInput }
  | { readonly ok: false; readonly message: string };

/**
 * The install the shell will do. A page passes through as it came, without a
 * source; a file gets its checked path and its placeholder ids, whatever the
 * window sent for them.
 */
export function artifactAppInstallRequest(
  input: DesktopArtifactAppInstallInput,
): ArtifactAppInstallRequest {
  if (input.source === undefined) {
    const { source: _source, ...page } = input;
    return { ok: true, input: page };
  }
  const path = projectFilePath(input.source.path);
  if (path === null) {
    return { ok: false, message: "Only an .html file inside the project can be installed." };
  }
  const source: DesktopArtifactAppSource = {
    kind: "project-file",
    projectId: input.source.projectId,
    path,
  };
  return {
    ok: true,
    input: {
      environmentId: input.environmentId,
      threadId: projectFileThreadId(source.projectId),
      attachmentId: PROJECT_FILE_ATTACHMENT_ID,
      title: input.title,
      source,
    },
  };
}

/**
 * Whether a record is this install: a page by machine, thread and title (the
 * newest page with the title is shown), a file by machine, project and path.
 * Paths compare exactly: the file may live on another machine whose folders
 * do keep case, and a second app for one file beats reopening the wrong one.
 */
export function isSameArtifactAppInstall(
  app: DesktopArtifactApp,
  input: DesktopArtifactAppInstallInput,
): boolean {
  if (app.environmentId !== input.environmentId) return false;
  if (app.source === undefined || input.source === undefined) {
    return (
      app.source === undefined &&
      input.source === undefined &&
      app.threadId === input.threadId &&
      app.title === input.title
    );
  }
  return (
    app.source.projectId === input.source.projectId &&
    app.source.path === input.source.path
  );
}
