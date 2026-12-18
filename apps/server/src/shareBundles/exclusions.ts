/**
 * What a share bundle leaves out by default (1930 AC-02). Every rule is asked
 * with a name or path already folded to NFC and lower case, so `.GIT`, `.Env`
 * and a decomposed spelling match the same rule as the plain name: a bundle may
 * be unpacked on a disk that reads them as one.
 */
import type { ShareExclusionOverride, ShareExclusionReason } from "@specweave-studio/contracts";

import { isRebuildableDirectoryName } from "../fleet/folderTransfer/classify.ts";
import {
  isSecretLikeProjectPath,
  isUntrackedSecretConfigPath,
} from "../workspace/WorkspaceSensitivePaths.ts";

/** The spelling every comparison is made on. */
export const foldPath = (path: string): string => path.normalize("NFC").toLowerCase();

const VERSION_CONTROL = new Set([
  ".git",
  ".hg",
  ".svn",
  ".bzr",
  ".jj",
  ".sl",
  ".pijul",
  "_darcs",
  ".fossil-settings",
]);

/** Agent, editor and app settings folders. */
const TOOL_FOLDERS = new Set([
  ".specweave",
  ".claude",
  ".codex",
  ".cursor",
  ".gemini",
  ".agents",
  ".vscode",
  ".idea",
]);

/**
 * Rebuildable folder names the shared list spells with capitals: asked with a
 * folded name, `isRebuildableDirectoryName` would miss them.
 */
const REBUILDABLE_FOLDED = new Set(["deriveddata", "pods"]);

const SYSTEM_FILES = new Set([".ds_store", "thumbs.db", "ehthumbs.db", "desktop.ini"]);
const SYSTEM_FOLDERS = new Set([".spotlight-v100", ".trashes", ".fseventsd", "__macosx"]);
/** Vim swap files, Emacs backups, locks and autosaves, LibreOffice locks. */
const EDITOR_SWAP = /^(?:\..*\.sw[a-p]|.*\.sw[op]|.*~|\.#.*|#.*#|\.~lock\..*#)$/;

const WORKING_NOTES = ["evidence", "scratch", "source-notes"] as const;

/** Credential names the shared name checks do not hold. */
const EXTRA_SECRET_NAMES = new Set([".mcp.json", "settings.local.json"]);

export type ShareEntryKind = "file" | "folder";

/**
 * The reason one name is left out, or null. `foldedName` is a single path
 * segment. `picked` is true for a folder the owner selected itself: a
 * rebuildable folder picked by name travels.
 */
export function nameExclusion(
  foldedName: string,
  kind: ShareEntryKind,
  picked = false,
): ShareExclusionReason | null {
  if (VERSION_CONTROL.has(foldedName)) return "version-control";
  if (TOOL_FOLDERS.has(foldedName)) return "tool-settings";
  if (kind === "file") {
    if (foldedName === "specweave-studio.json" || foldedName.startsWith("opencode.json"))
      return "tool-settings";
    if (SYSTEM_FILES.has(foldedName) || EDITOR_SWAP.test(foldedName)) return "system-file";
    if (foldedName.endsWith("-responses.sheet.json")) return "form-responses";
    return null;
  }
  if (SYSTEM_FOLDERS.has(foldedName)) return "system-file";
  if (WORKING_NOTES.some((word) => foldedName.includes(word))) return "working-notes";
  if (!picked && (isRebuildableDirectoryName(foldedName) || REBUILDABLE_FOLDED.has(foldedName)))
    return "rebuildable";
  return null;
}

// The shared lists use platform spellings. Restore just those segments for
// case-insensitive matches without copying the credential lists here.
const platformNames = new Map(
  [
    "Library",
    "Application Support",
    "Preferences",
    "AppData",
    "Roaming",
    "Local",
    "Cyborus",
    "Cyborus.forgejo-cli",
  ].map((name) => [foldPath(name), name] as const),
);

export function isSecretName(path: string, kind: ShareEntryKind): boolean {
  const folded = foldPath(path);
  const parts = folded.split("/");
  if (parts.some((part) => part.startsWith(".env"))) return true;
  if (kind === "file" && EXTRA_SECRET_NAMES.has(parts.at(-1)!)) return true;
  const denied = (candidate: string) => {
    const file = kind === "folder" ? candidate + "/x" : candidate;
    return isSecretLikeProjectPath(file) || isUntrackedSecretConfigPath(file);
  };
  if (denied(path) || (path !== folded && denied(folded))) return true;
  const platform = parts.map((part) => platformNames.get(part) ?? part).join("/");
  return platform !== path && platform !== folded && denied(platform);
}

/** How the owner can bring an excluded path back. A secret, a link and a path Persi protects never come back. */
export function overrideOf(reason: ShareExclusionReason): ShareExclusionOverride {
  switch (reason) {
    case "hard-link":
    case "link":
    case "secret-name":
    case "protected":
    case "special-file":
    case "unsafe-name":
    case "unreadable":
      return "never";
    case "token":
      return "type-name";
    case "version-control":
    case "tool-settings":
    case "rebuildable":
    case "system-file":
    case "working-notes":
    case "form-responses":
    case "removed":
      return "add-back";
  }
}
