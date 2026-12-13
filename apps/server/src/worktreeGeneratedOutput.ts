/**
 * Git-ignored output a build regenerates, beyond the verified build-output
 * folders of worktreeCleanupWalks.ts (`dist/`, `.build/` and the like), that
 * need not keep a finished chat worktree: Xcode's `DerivedData/`, Gradle's
 * `.gradle/`, a project XcodeGen writes (`*.xcodeproj/`, `Generated/`, an
 * `Info.plist` beside them), web tool caches (`.next/`, `.turbo/`, `.vite/`,
 * `.cache/`) and `build/`. Pure names only: classifyIgnored walks each folder
 * with the same bounded secret walk as the existing allowlist, so a
 * credential, a nested repository, a link out or a walk past its limit still
 * keeps the folder.
 *
 * `build/` is left out of that allowlist; increment 1616 wrote down no reason,
 * but it is a generic name people also use for screenshots, recordings and
 * test results they save by hand. Here a generated folder that holds media
 * or an `.xcresult` bundle keeps the worktree (reason "media") rather than
 * being copied out and removed, so evidence a person put there is never lost
 * to a guess. Subtrees a build fills by itself are opaque, even under
 * `build/`: `DerivedData/`, built `.app` bundles, `Build/Products/`, Android's
 * `intermediates/` and `generated/`, and `.next/static/media/`, where images
 * are compiled resources.
 *
 * Only the chat worktree sweep uses this list. The orphan sweep's own check
 * (`onlyRebuildableIgnoresWithSnapshot`) stays as narrow as it was.
 *
 * @module worktreeGeneratedOutput
 */
import { isMediaFile } from "./finishedWorktrees.ts";

/**
 * Tool caches and build output that hold no hand-written work. Taken from
 * scratchPrune.ts's opaque folders where they fit; that list is not exported
 * and holds dependency installs and virtual environments this one leaves out.
 */
const GENERATED_CACHE_FOLDERS: ReadonlySet<string> = new Set([
  ".next",
  ".nuxt",
  ".svelte-kit",
  ".turbo",
  ".vite",
  ".parcel-cache",
  ".cache",
  ".gradle",
  ".angular",
  ".dart_tool",
  "Generated",
  "build",
]);

/** Xcode's build folder: everything in it is regenerated, media included. */
const DERIVED_DATA = "DerivedData";
const XCODE_PROJECT = /\.xcodeproj$/;
const TEST_RESULT_BUNDLE = /\.xcresult$/i;
const PROTECTED_SEGMENTS: ReadonlySet<string> = new Set([
  ".artifacts",
  "reports",
  ".specweave",
  ".git",
]);

/** "opaque": nothing inside is looked at for media. "checked": media inside keeps it. */
export type GeneratedOutputKind = "opaque" | "checked";

function segmentsOf(entry: string): ReadonlyArray<string> | null {
  // Git lists POSIX paths everywhere; a backslash is part of a name, never a separator.
  if (entry.includes("\\")) return null;
  const segments = entry.replace(/\/$/, "").split("/");
  for (const segment of segments) {
    if (segment === "" || segment === "." || segment === "..") return null;
    const lower = segment.toLowerCase();
    if (PROTECTED_SEGMENTS.has(lower) || lower.startsWith(".env")) return null;
  }
  return segments;
}

/**
 * Whether a Git-ignored directory entry (Git's `--directory` listing, with
 * its trailing slash) is generated output, and how media inside it counts.
 */
export function generatedOutputDir(entry: string): GeneratedOutputKind | null {
  if (!entry.endsWith("/")) return null;
  const segments = segmentsOf(entry);
  if (segments === null) return null;
  const name = segments[segments.length - 1]!;
  if (name === DERIVED_DATA) return "opaque";
  if (GENERATED_CACHE_FOLDERS.has(name) || XCODE_PROJECT.test(name)) return "checked";
  return null;
}

/** Bundles Xcode builds: what is inside is copied from sources or compiled. */
const BUILT_BUNDLE = /\.(app|appex|framework|xctest|bundle)$/;

/**
 * Whether the parent folders of a walked entry are a subtree a build fills
 * by itself, where images are compiled resources, not evidence: Xcode's
 * `DerivedData/`, a built bundle, the products and intermediates of
 * `xcodebuild -derivedDataPath build`, Android's `intermediates/` and
 * `generated/` under a `build/` folder, and Next.js's `static/media/`.
 * Media a person drops next to them (`build/evidence.png`) still counts.
 */
function insideRegeneratedSubtree(folderName: string, parents: ReadonlyArray<string>): boolean {
  for (const [index, segment] of parents.entries()) {
    if (segment === DERIVED_DATA || BUILT_BUNDLE.test(segment)) return true;
    const next = parents[index + 1];
    if (segment === "Build" && (next === "Products" || next === "Intermediates.noindex"))
      return true;
    if (folderName === "build" && (segment === "intermediates" || segment === "generated"))
      return true;
  }
  return folderName === ".next" && parents[0] === "static" && parents[1] === "media";
}

/**
 * Whether an entry met while walking a "checked" generated folder is media or
 * a test result bundle that must keep the worktree. `relative` is its path
 * inside the walked folder, with forward slashes; `folder` is the walked
 * folder's own entry (`apps/web/.next/`).
 */
export function generatedOutputHoldsMedia(
  folder: string,
  relative: string,
  isDirectory: boolean,
): boolean {
  const segments = relative.split("/");
  const folderName = folder.replace(/\/$/, "").split("/").pop() ?? "";
  if (insideRegeneratedSubtree(folderName, segments.slice(0, -1))) return false;
  const name = segments[segments.length - 1]!;
  if (isDirectory) return TEST_RESULT_BUNDLE.test(name);
  return isMediaFile(name) || TEST_RESULT_BUNDLE.test(name);
}

/**
 * An ignored `Info.plist` that XcodeGen wrote beside the project it generated:
 * the same member's ignored listing has a `*.xcodeproj/` or `Generated/`
 * folder whose parent folder, or a folder directly in it, holds the plist.
 */
export function isGeneratedInfoPlist(relative: string, ignored: ReadonlyArray<string>): boolean {
  const segments = segmentsOf(relative);
  if (segments === null || segments[segments.length - 1] !== "Info.plist") return false;
  const plistDir = segments.slice(0, -1).join("/");
  return ignored.some((entry) => {
    if (!entry.endsWith("/")) return false;
    const generated = segmentsOf(entry);
    if (generated === null) return false;
    const name = generated[generated.length - 1]!;
    if (!XCODE_PROJECT.test(name) && name !== "Generated") return false;
    // Beside it, or one folder down (`<parent>/<Target>/Info.plist`); a plist
    // deeper down may be one a person wrote and ignored, so it still counts.
    const parent = generated.slice(0, -1).join("/");
    if (plistDir === parent) return true;
    const below = parent === "" ? plistDir : plistDir.slice(parent.length + 1);
    return (parent === "" || plistDir.startsWith(`${parent}/`)) && !below.includes("/");
  });
}
