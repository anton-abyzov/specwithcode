/**
 * Project file apps (1776): an .html file of the project installed as an app.
 * Pure rules shared by the Artifacts menu and the app's window.
 */
import type { ProjectArtifact } from "../../studio/projectArtifacts";

/** What the shell keeps in place of a thread and page for a file; it sets its own. */
export const PROJECT_FILE_PLACEHOLDER_ID = "project-file";

/**
 * The project-relative path of an artifact that can be installed as a file
 * app, or null: an .html file in the project's own folder (not a thread's
 * worktree, which may go away), present, and not already an app, a report or
 * a design.
 */
export function installableProjectFilePath(artifact: ProjectArtifact): string | null {
  const { path } = artifact;
  if (path === null || artifact.root !== null || artifact.missing) return null;
  if (artifact.app !== null || artifact.report !== null || artifact.design !== null) return null;
  if (!/\.html?$/i.test(path) || path.length > 1024) return null;
  // The same rules the desktop applies: no control characters, nothing absolute, no `..`,
  // and no colon in any segment, so `./C:/x` is no drive path once `.` is dropped.
  if (/[\u0000-\u001f\u007f]/.test(path)) return null;
  if (path.startsWith("/") || path.startsWith("\\")) return null;
  const segments = path.split(/[\\/]/).filter((segment) => segment !== "" && segment !== ".");
  if (segments.some((segment) => segment === ".." || segment.includes(":"))) return null;
  return path;
}

/**
 * The file's address in the locked page mode: one frame, the page's own
 * scripts off, no requests out (`HtmlFilePreview.ts`). The shell allows the
 * frame at exactly this address.
 */
export function projectFileFrameUrl(url: string): string {
  const base = typeof location === "undefined" ? "http://localhost/" : location.href;
  const parsed = new URL(url, base);
  parsed.searchParams.set("studio-frame", "page");
  return parsed.toString();
}
