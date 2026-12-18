// @effect-diagnostics nodeBuiltinImport:off globalDate:off - Plain promises that mirror the SpecWeave CLI hub store.
/**
 * Reads and appends to a SpecWeave project hub (`.specweave/project/hub.json`)
 * for the project Library. The hub belongs to the SpecWeave CLI, so writes
 * follow its rules exactly: an exclusive `hub.json.lock`, a revision check
 * against what the person saw, the same field limits, and an atomic rename.
 */
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { isFormPath } from "@specweave-studio/shared/officeForm";
import { OFFICE_ARTIFACTS_DIR, SHEET_ARTIFACT_SUFFIX } from "@specweave-studio/shared/officeSheet";
import { isWhiteboardPath } from "@specweave-studio/shared/officeWhiteboard";
import { compareIncrementFoldersNewestFirst } from "@specweave-studio/shared/specweaveIncrement";

import {
  PROJECT_HUB_PATH,
  PROJECT_LIBRARY_FOLDERS,
  PROJECT_LIBRARY_OUTPUT_LIMIT,
  type ProjectLibraryArtifact,
  type ProjectLibraryFolder,
  type ProjectLibraryOtherOutput,
  type ProjectLibraryOutput,
  type ProjectLibrarySnapshot,
} from "@specweave-studio/contracts";

const HUB_MAX_BYTES = 512 * 1024;
const MAX_ARTIFACTS = 200;

export class ProjectLibraryProblem extends Error {
  readonly code: "not_specweave" | "invalid" | "conflict";
  constructor(code: "not_specweave" | "invalid" | "conflict", message: string) {
    super(message);
    this.code = code;
  }
}

interface HubArtifact {
  id: string;
  title: string;
  location: string;
  kind: "file" | "link";
  intentId: string | null;
  createdAt: string;
}

interface Hub {
  version: 1;
  revision: number;
  updatedAt: string | null;
  name: string;
  artifacts: HubArtifact[];
  [field: string]: unknown;
}

/** The SpecWeave CLI's hub field limits; a hub past any of them is corrupt to the CLI. */
const LIMITS = { name: 180, goal: 2000, context: 16000, title: 180, location: 2000, routines: 100 };

function within(value: unknown, max: number): boolean {
  return typeof value === "string" && value.length <= max;
}

/** Whether the CLI's schema would accept this hub's sizes, so a write never corrupts it. */
function hubWithinLimits(hub: Hub): boolean {
  return (
    within(hub.name, LIMITS.name) &&
    (hub.goal === undefined || within(hub.goal, LIMITS.goal)) &&
    (hub.context === undefined || within(hub.context, LIMITS.context)) &&
    (hub.routines === undefined ||
      (Array.isArray(hub.routines) && hub.routines.length <= LIMITS.routines)) &&
    hub.artifacts.length <= MAX_ARTIFACTS &&
    hub.artifacts.every(
      (item) =>
        item.title.length > 0 &&
        within(item.title, LIMITS.title) &&
        item.location.length > 0 &&
        within(item.location, LIMITS.location) &&
        (item.intentId === null || within(item.intentId, LIMITS.title)),
    )
  );
}

/** A link the Library will open: HTTPS with a host and no credentials, as the CLI stores them. */
function isSafeLink(location: string): boolean {
  try {
    const url = new URL(location);
    return url.protocol === "https:" && url.hostname !== "" && !url.username && !url.password;
  } catch {
    return false;
  }
}

function inside(root: string, candidate: string): boolean {
  const relative = NodePath.relative(root, candidate);
  return relative === "" || (!relative.startsWith("..") && !NodePath.isAbsolute(relative));
}

function isArtifact(value: unknown): value is HubArtifact {
  if (typeof value !== "object" || value === null) return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item.id === "string" &&
    typeof item.title === "string" &&
    typeof item.location === "string" &&
    (item.kind === "file" || item.kind === "link") &&
    (item.intentId === null || typeof item.intentId === "string") &&
    typeof item.createdAt === "string"
  );
}

function parseHub(text: string): Hub {
  const value = JSON.parse(text) as Record<string, unknown>;
  if (
    value.version !== 1 ||
    typeof value.revision !== "number" ||
    !Number.isInteger(value.revision) ||
    value.revision < 0 ||
    typeof value.name !== "string" ||
    !Array.isArray(value.artifacts) ||
    !value.artifacts.every(isArtifact)
  ) {
    throw new Error("unexpected hub shape");
  }
  return value as unknown as Hub;
}

/** The hub as stored, `null` when there is none. Symlinks are refused, as the CLI does. */
async function readHub(root: string): Promise<Hub | null> {
  await refuseSymlinks(root);
  const file = NodePath.join(root, PROJECT_HUB_PATH);
  let handle: NodeFSP.FileHandle;
  try {
    handle = await NodeFSP.open(file, NodeFS.constants.O_RDONLY | NodeFS.constants.O_NOFOLLOW);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new ProjectLibraryProblem("invalid", "The project hub cannot be read.");
  }
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > HUB_MAX_BYTES) {
      throw new ProjectLibraryProblem(
        "invalid",
        "The project hub is not a regular file under 512 KiB.",
      );
    }
    return parseHub(await handle.readFile("utf8"));
  } catch (error) {
    if (error instanceof ProjectLibraryProblem) throw error;
    throw new ProjectLibraryProblem(
      "invalid",
      `The project hub is corrupt. Inspect ${PROJECT_HUB_PATH} before editing.`,
    );
  } finally {
    await handle.close().catch(() => undefined);
  }
}

/** The CLI refuses a symlinked `.specweave`, `.specweave/project` or hub file; so does Studio. */
async function refuseSymlinks(root: string): Promise<void> {
  for (const relative of [".specweave", ".specweave/project", PROJECT_HUB_PATH]) {
    const stat = await NodeFSP.lstat(NodePath.join(root, relative)).catch(() => null);
    if (stat?.isSymbolicLink()) {
      throw new ProjectLibraryProblem(
        "invalid",
        `${relative} is a symlink; Persi will not read or write through it.`,
      );
    }
  }
}

async function statWithin(root: string, relative: string) {
  const candidate = NodePath.resolve(root, relative);
  if (!inside(root, candidate)) return null;
  try {
    const real = await NodeFSP.realpath(candidate);
    if (!inside(await NodeFSP.realpath(root), real)) return null;
    return await NodeFSP.stat(real);
  } catch {
    return null;
  }
}

/** How deep the output scan reads below `.specweave/reports` and an increment's `reports`. */
const OUTPUT_DEPTH = 3;
/** Folders the scan may list, so a huge reports tree cannot stall the Library. */
const OUTPUT_FOLDER_BUDGET = 3000;
/** Files the scan may stat, for this project's folders and again for other projects'. */
const OUTPUT_FILE_BUDGET = 4000;
/**
 * Files the scan may stat in one increment's `reports/`, so an increment with
 * thousands of frames leaves the budget to the rest. Files are taken in the
 * order the folder lists them, not by age: past the cap an increment's newest
 * file can be left out.
 */
const OUTPUT_FILES_PER_INCREMENT = 300;
/**
 * Whiteboards, sheets and documents in `.specweave/artifacts/`, read to this
 * depth (that folder and 4 levels below it) so people can sort them into folders. They are made on purpose, so
 * they never compete with generated reports for the report limit: they have
 * their own, high enough for years of boards in one project.
 */
const OFFICE_DEPTH = 5;
export const OFFICE_ARTIFACT_LIMIT = 2000;

interface OutputFolder {
  readonly relative: string;
  readonly increment: string | null;
  readonly mtimeMs: number;
}

async function lstatWithin(root: string, relative: string) {
  return NodeFSP.lstat(NodePath.join(root, relative)).catch(() => null);
}

async function listEntries(root: string, relative: string): Promise<NodeFS.Dirent[]> {
  return NodeFSP.readdir(NodePath.join(root, relative), { withFileTypes: true }).catch(() => []);
}

/**
 * Every folder at or below `relative`, read with lstat so a symlinked folder
 * is never followed out of the project. Hidden entries are skipped.
 */
async function collectFolders(
  root: string,
  relative: string,
  increment: string | null,
  depth: number,
  into: OutputFolder[],
): Promise<void> {
  if (into.length >= OUTPUT_FOLDER_BUDGET) return;
  const stat = await lstatWithin(root, relative);
  if (!stat?.isDirectory()) return;
  into.push({ relative, increment, mtimeMs: stat.mtimeMs });
  if (depth <= 1) return;
  for (const entry of await listEntries(root, relative)) {
    if (entry.isDirectory() && !entry.name.startsWith(".")) {
      await collectFolders(root, `${relative}/${entry.name}`, increment, depth - 1, into);
    }
  }
}

/**
 * The newest files threads wrote into SpecWeave's shared output: the
 * project's reports folder and every increment's `reports/` folder. Adding a
 * file changes the mtime of the folder that holds it, so folders are read
 * newest first and the file budget goes to recent work. Every folder within
 * the budget is read: a file rewritten in place leaves its folder's mtime
 * alone, so a folder's age says nothing about its newest file.
 */
export async function readProjectOutputs(root: string): Promise<ProjectLibraryOutput[]> {
  return (await readProjectOutputsWithLimits(root)).outputs;
}

/** Who else works in this project's folder; without it every file is this project's. */
export interface ProjectOutputOwnership {
  /**
   * The other project of each increment (of those given, in the folder
   * `realRoot`) that only another project worked on (ProjectOutputOwners.ts).
   * It must not reject.
   */
  readonly foreignIncrements?: (
    incrementIds: ReadonlySet<string>,
    realRoot: string,
  ) => Promise<ReadonlyMap<string, ProjectLibraryOtherOutput["project"]>>;
  /** Other projects' folders; the office scan does not enter those nested in this one. */
  readonly skipRoots?: ReadonlyArray<string>;
}

/** {@link readProjectOutputs}, saying whether the scan of the project's own folders stopped early. */
export async function readProjectOutputsWithLimits(
  root: string,
  ownership: ProjectOutputOwnership = {},
): Promise<{
  readonly outputs: ProjectLibraryOutput[];
  readonly others: ProjectLibraryOtherOutput[];
  readonly truncated: boolean;
}> {
  const realRoot = await NodeFSP.realpath(root).catch(() => null);
  if (realRoot === null) return { outputs: [], others: [], truncated: false };
  // Boards, sheets and forms kept anywhere in the project are its artifacts too (1728),
  // with or without SpecWeave.
  const loose = await sharedOfficeScan(
    realRoot,
    await nestedFolders(realRoot, ownership.skipRoots ?? []),
  );
  const newestFirst = (files: ProjectLibraryOutput[]) =>
    files.toSorted((left, right) => right.modifiedAt.localeCompare(left.modifiedAt));
  // A symlinked `.specweave` could point anywhere; the Library never reads through it.
  if (!(await lstatWithin(realRoot, ".specweave"))?.isDirectory())
    return { outputs: newestFirst(loose.files), others: [], truncated: loose.truncated };
  const specweave = await readSpecweaveOutputs(realRoot, ownership.foreignIncrements);
  const listed = new Set(specweave.own.map((file) => file.path));
  return {
    outputs: newestFirst([
      ...specweave.own,
      ...loose.files.filter((file) => !listed.has(file.path)),
    ]),
    others: specweave.others,
    truncated: loose.truncated,
  };
}

/**
 * `roots` that lie strictly inside `realRoot`, as project-relative paths in
 * lower case with `/` separators, the way the office scan compares folders.
 * A root equal to or outside this one, or one that is gone, is left out.
 */
async function nestedFolders(
  realRoot: string,
  roots: ReadonlyArray<string>,
): Promise<ReadonlyArray<string>> {
  const nested = await Promise.all(
    roots.map(async (root) => {
      const real = await NodeFSP.realpath(root).catch(() => null);
      if (real === null) return [];
      const relative = NodePath.relative(realRoot, real);
      if (relative === "" || relative.startsWith("..") || NodePath.isAbsolute(relative)) return [];
      return [relative.split(NodePath.sep).join("/").toLowerCase()];
    }),
  );
  return [...new Set(nested.flat())].toSorted();
}

/** How far below the project folder the office scan reads: that folder and 7 levels under it. */
export const OFFICE_SCAN_DEPTH = 8;
/** Folders the office scan may list. */
export const OFFICE_SCAN_FOLDER_BUDGET = 5000;
/** Boards, sheets and forms the office scan may return. */
export const OFFICE_SCAN_FILE_LIMIT = 500;
/** Folders that hold dependencies or build output, never a person's files. */
/** How long one scan may take; a slow or huge disk gives a partial list, never a stuck page. */
export const OFFICE_SCAN_TIME_BUDGET_MS = 400;
/** How long a scan's answer is reused: the page asks every few seconds. */
export const OFFICE_SCAN_REUSE_MS = 2000;
// Compared in lower case: `Build` and `build` are one folder on the disks the app runs on.
const OFFICE_SCAN_SKIPPED = new Set([
  "node_modules",
  "dist",
  "build",
  "out",
  "target",
  "vendor",
  "venv",
  "pods",
  "deriveddata",
]);

const isOfficeFile = (name: string) =>
  isWhiteboardPath(name) || isFormPath(name) || name.toLowerCase().endsWith(SHEET_ARTIFACT_SUFFIX);

/**
 * Boards, sheets and forms in the project's own folders, breadth first so the ones near
 * the top are found before a budget runs out. Never read: hidden folders (so `.git` and
 * `.specweave`, which has its own scan), symlinks, dependency and build folders, a
 * folder that is its own repository or worktree (it has a `.git`), and the folders in
 * `skip` (project-relative, lower case, `/` separators): other projects nested in this one.
 */
export async function scanOfficeFiles(
  realRoot: string,
  limits: {
    readonly depth: number;
    readonly folders: number;
    readonly files: number;
    readonly timeMs?: number;
    readonly now?: () => number;
  } = {
    depth: OFFICE_SCAN_DEPTH,
    folders: OFFICE_SCAN_FOLDER_BUDGET,
    files: OFFICE_SCAN_FILE_LIMIT,
    timeMs: OFFICE_SCAN_TIME_BUDGET_MS,
  },
  skip: ReadonlyArray<string> = [],
): Promise<{
  readonly files: ProjectLibraryOutput[];
  readonly truncated: boolean;
  readonly foldersRead: number;
}> {
  const files: ProjectLibraryOutput[] = [];
  const skipped = new Set(skip);
  let foldersRead = 0;
  let truncated = false;
  let level: string[] = [""];
  const now = limits.now ?? (() => performance.now());
  const deadline = limits.timeMs === undefined ? Number.POSITIVE_INFINITY : now() + limits.timeMs;
  for (let depth = 1; depth <= limits.depth && level.length > 0; depth += 1) {
    const next: string[] = [];
    for (const folder of level) {
      // The list is partial only when something was left unread: a folder past a budget,
      // or (below) a file past the limit. Exactly `files` files and nothing more is whole.
      if (foldersRead >= limits.folders || now() > deadline) {
        truncated = true;
        break;
      }
      foldersRead += 1;
      const entries = await listEntries(realRoot, folder);
      // Another repository or a worktree nested in the project is not this project's files.
      if (folder !== "" && entries.some((entry) => entry.name.toLowerCase() === ".git")) continue;
      for (const entry of entries) {
        if (entry.name.startsWith(".")) continue;
        const relative = folder === "" ? entry.name : `${folder}/${entry.name}`;
        if (entry.isDirectory()) {
          if (
            !OFFICE_SCAN_SKIPPED.has(entry.name.toLowerCase()) &&
            !skipped.has(relative.toLowerCase())
          )
            next.push(relative);
        } else if (entry.isFile() && isOfficeFile(entry.name)) {
          if (files.length >= limits.files) {
            truncated = true;
            break;
          }
          const stat = await lstatWithin(realRoot, relative);
          if (!stat?.isFile()) continue;
          files.push({
            path: relative,
            byteLength: stat.size,
            modifiedAt: stat.mtime.toISOString(),
            increment: null,
          });
        }
      }
      if (truncated) break;
    }
    if (truncated) break;
    // Folders below the last level stay unread; that is the depth rule, not a cut list.
    level = next;
  }
  return { files, truncated, foldersRead };
}

type OfficeScan = Awaited<ReturnType<typeof scanOfficeFiles>>;
const officeScans = new Map<string, { readonly at: number; readonly scan: Promise<OfficeScan> }>();

/**
 * One scan per project folder (and folders skipped) at a time, reused for
 * {@link OFFICE_SCAN_REUSE_MS}: the project page and every open window ask for the
 * library again and again. `skip` comes sorted, so one set of folders is one key.
 */
function sharedOfficeScan(realRoot: string, skip: ReadonlyArray<string>): Promise<OfficeScan> {
  const key = [realRoot, ...skip].join("\0");
  const at = performance.now();
  const known = officeScans.get(key);
  if (known !== undefined && at - known.at < OFFICE_SCAN_REUSE_MS) return known.scan;
  for (const [entryKey, entry] of officeScans) {
    if (at - entry.at >= OFFICE_SCAN_REUSE_MS) officeScans.delete(entryKey);
  }
  const scan = scanOfficeFiles(realRoot, undefined, skip);
  officeScans.set(key, { at, scan });
  // A scan that failed is not an answer to hand out again.
  scan.catch(() => {
    if (officeScans.get(key)?.scan === scan) officeScans.delete(key);
  });
  return scan;
}

/** Forget reused scans, so a file written a moment ago is listed at once. */
export function forgetOfficeScans(): void {
  officeScans.clear();
}

/**
 * This project's output files and, apart, those of increments only another
 * project worked on. Folders are split by owner before any file is read, and
 * each side has its own file budget, so neither can starve the other.
 */
async function readSpecweaveOutputs(
  realRoot: string,
  foreignIncrements: ProjectOutputOwnership["foreignIncrements"],
): Promise<{ readonly own: ProjectLibraryOutput[]; readonly others: ProjectLibraryOtherOutput[] }> {
  const folders: OutputFolder[] = [];
  await collectFolders(realRoot, ".specweave/reports", null, OUTPUT_DEPTH, folders);
  if ((await lstatWithin(realRoot, ".specweave/increments"))?.isDirectory()) {
    const increments = (await listEntries(realRoot, ".specweave/increments"))
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
      .map((entry) => entry.name)
      // Newest first, so the folder budget never leaves out the latest work.
      .toSorted(compareIncrementFoldersNewestFirst);
    for (const name of increments) {
      await collectFolders(
        realRoot,
        `.specweave/increments/${name}/reports`,
        name,
        OUTPUT_DEPTH,
        folders,
      );
    }
  }
  const withReports = new Set(folders.flatMap((folder) => folder.increment ?? []));
  const owners =
    foreignIncrements === undefined || withReports.size === 0
      ? new Map<string, ProjectLibraryOtherOutput["project"]>()
      : await foreignIncrements(withReports, realRoot);
  const isForeign = (folder: OutputFolder) =>
    folder.increment !== null && owners.has(folder.increment);
  // Sheets, whiteboards and documents: data files the app opens in its own editors.
  const office: OutputFolder[] = [];
  await collectFolders(realRoot, OFFICE_ARTIFACTS_DIR, null, OFFICE_DEPTH, office);
  const newest = <File extends ProjectLibraryOutput>(files: File[], limit: number) =>
    files
      .toSorted((left, right) => right.modifiedAt.localeCompare(left.modifiedAt))
      .slice(0, limit);
  const foreign = await readOutputFiles(realRoot, folders.filter(isForeign));
  return {
    own: newest(
      [
        ...newest(
          await readOutputFiles(
            realRoot,
            folders.filter((folder) => !isForeign(folder)),
          ),
          PROJECT_LIBRARY_OUTPUT_LIMIT,
        ),
        ...newest(await readOutputFiles(realRoot, office), OFFICE_ARTIFACT_LIMIT),
      ],
      PROJECT_LIBRARY_OUTPUT_LIMIT + OFFICE_ARTIFACT_LIMIT,
    ),
    others: newest(
      foreign.flatMap((file) => {
        const project = file.increment === null ? undefined : owners.get(file.increment);
        return project === undefined ? [] : [{ ...file, project }];
      }),
      PROJECT_LIBRARY_OUTPUT_LIMIT,
    ),
  };
}

/**
 * The files in `folders`, newest folders first, within the file budget and
 * {@link OUTPUT_FILES_PER_INCREMENT} per increment.
 */
async function readOutputFiles(
  realRoot: string,
  folders: readonly OutputFolder[],
): Promise<ProjectLibraryOutput[]> {
  const found: ProjectLibraryOutput[] = [];
  let budget = OUTPUT_FILE_BUDGET;
  const perIncrement = new Map<string, number>();
  for (const folder of folders.toSorted((left, right) => right.mtimeMs - left.mtimeMs)) {
    if (budget <= 0) break;
    for (const entry of await listEntries(realRoot, folder.relative)) {
      if (budget <= 0) break;
      if (!entry.isFile() || entry.name.startsWith(".")) continue;
      if (folder.increment !== null) {
        const read = perIncrement.get(folder.increment) ?? 0;
        if (read >= OUTPUT_FILES_PER_INCREMENT) break;
        perIncrement.set(folder.increment, read + 1);
      }
      budget -= 1;
      const relative = `${folder.relative}/${entry.name}`;
      const stat = await lstatWithin(realRoot, relative);
      if (!stat?.isFile()) continue;
      found.push({
        path: relative,
        byteLength: stat.size,
        modifiedAt: stat.mtime.toISOString(),
        increment: folder.increment,
      });
    }
  }
  return found;
}

/** Knowledge needs the hub but already walks its own text folders. Avoid a second
 * report inventory and an unrelated search for boards, forms and sheets. */
export async function readProjectHub(root: string) {
  let hub: Hub | null = null;
  let hubProblem: string | null = null;
  try {
    hub = await readHub(root);
  } catch (error) {
    hubProblem = error instanceof Error ? error.message : "The project hub cannot be read.";
  }
  // A hand-edited hub can repeat an id; the Library lists the first.
  const seen = new Set<string>();
  const unique = (hub?.artifacts ?? []).filter((item) => !seen.has(item.id) && seen.add(item.id));
  const artifacts = await Promise.all(
    unique.map(async (item): Promise<ProjectLibraryArtifact> => {
      const base = {
        id: item.id,
        title: item.title,
        location: item.location,
        kind: item.kind,
        intentId: item.intentId,
        createdAt: item.createdAt,
      };
      // The hub comes with the repository, so a link that is not plain HTTPS is never opened.
      if (item.kind === "link") return { ...base, missing: !isSafeLink(item.location) };
      const stat = await statWithin(root, item.location);
      return stat?.isFile()
        ? {
            ...base,
            byteLength: stat.size,
            modifiedAt: stat.mtime.toISOString(),
            missing: false,
          }
        : { ...base, missing: true };
    }),
  );
  return { hub, hubProblem, artifacts };
}

export async function readProjectLibrary(
  workspaceRoot: string,
  ownership?: ProjectOutputOwnership,
): Promise<ProjectLibrarySnapshot> {
  const root = NodePath.resolve(workspaceRoot);
  const specweave = (await statWithin(root, ".specweave/config.json"))?.isFile() ?? false;
  const { hub, hubProblem, artifacts } = await readProjectHub(root);
  const folders: ProjectLibraryFolder[] = [];
  for (const folder of PROJECT_LIBRARY_FOLDERS) {
    const stat = await statWithin(root, folder.path);
    if (stat?.isDirectory()) {
      folders.push({
        path: folder.path,
        label: folder.label,
        modifiedAt: stat.mtime.toISOString(),
      });
    }
  }
  const scanned = await readProjectOutputsWithLimits(root, ownership);
  return {
    workspaceRoot: root,
    specweave,
    hub: hub ? { name: hub.name, revision: hub.revision, updatedAt: hub.updatedAt } : null,
    hubProblem,
    artifacts,
    folders,
    outputs: scanned.outputs,
    ...(scanned.others.length > 0 ? { otherOutputs: scanned.others } : {}),
    ...(scanned.truncated ? { outputsTruncated: true } : {}),
  };
}

/** The CLI's location rule: an HTTPS URL without credentials, or a file inside the project. */
async function validateLocation(
  root: string,
  raw: string,
): Promise<{ location: string; kind: "file" | "link" }> {
  const location = raw.trim();
  if (!location) throw new ProjectLibraryProblem("invalid", "Give the artifact a location.");
  if (/^https:/i.test(location)) {
    let url: URL;
    try {
      url = new URL(location);
    } catch {
      throw new ProjectLibraryProblem("invalid", "That HTTPS link is not a valid URL.");
    }
    if (url.protocol !== "https:" || !url.hostname || url.username || url.password) {
      throw new ProjectLibraryProblem(
        "invalid",
        "Links must be HTTPS without a user name or password.",
      );
    }
    return { location: url.href, kind: "link" };
  }
  if (/^[a-z][a-z\d+.-]*:/i.test(location) || NodePath.isAbsolute(location)) {
    throw new ProjectLibraryProblem("invalid", "Use a path inside the project or an HTTPS link.");
  }
  const realRoot = await NodeFSP.realpath(root);
  const candidate = NodePath.resolve(realRoot, location);
  if (!inside(realRoot, candidate)) {
    throw new ProjectLibraryProblem("invalid", "The file must be inside the project.");
  }
  let real: string;
  try {
    real = await NodeFSP.realpath(candidate);
  } catch {
    throw new ProjectLibraryProblem("invalid", `No file at ${location}.`);
  }
  if (!inside(realRoot, real) || !(await NodeFSP.stat(real)).isFile()) {
    throw new ProjectLibraryProblem("invalid", "The artifact must be a file inside the project.");
  }
  return {
    location: NodePath.relative(realRoot, candidate).split(NodePath.sep).join("/"),
    kind: "file",
  };
}

export async function addProjectLibraryArtifact(
  workspaceRoot: string,
  input: { title: string; location: string; expectedRevision: number },
  ownership?: ProjectOutputOwnership,
): Promise<ProjectLibrarySnapshot> {
  const root = NodePath.resolve(workspaceRoot);
  if (!(await statWithin(root, ".specweave/config.json"))?.isFile()) {
    throw new ProjectLibraryProblem(
      "not_specweave",
      "This project is not a SpecWeave project. Run specweave init in it first.",
    );
  }
  const title = input.title.trim();
  if (!title || title.length > 180) {
    throw new ProjectLibraryProblem(
      "invalid",
      "Give the artifact a title of up to 180 characters.",
    );
  }
  const location = await validateLocation(root, input.location);
  const file = NodePath.join(root, PROJECT_HUB_PATH);
  await refuseSymlinks(root);
  await NodeFSP.mkdir(NodePath.dirname(file), { recursive: true });
  const lock = `${file}.lock`;
  let handle: NodeFSP.FileHandle;
  try {
    handle = await NodeFSP.open(lock, "wx", 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      throw new ProjectLibraryProblem(
        "conflict",
        "The project hub is being edited elsewhere. Try again in a moment.",
      );
    }
    throw error;
  }
  const temp = `${file}.${NodeCrypto.randomUUID()}.tmp`;
  try {
    await handle.writeFile(JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
    const hub: Hub = (await readHub(root)) ?? {
      version: 1,
      revision: 0,
      updatedAt: null,
      name: NodePath.basename(root).slice(0, LIMITS.name),
      goal: "",
      context: "",
      artifacts: [],
      routines: [],
    };
    if (hub.revision !== input.expectedRevision) {
      throw new ProjectLibraryProblem(
        "conflict",
        "The Library changed elsewhere. Reload and add it again.",
      );
    }
    if (hub.artifacts.length >= MAX_ARTIFACTS) {
      throw new ProjectLibraryProblem(
        "invalid",
        `The project hub holds at most ${MAX_ARTIFACTS} artifacts.`,
      );
    }
    hub.artifacts.push({
      id: NodeCrypto.randomUUID(),
      title,
      ...location,
      intentId: null,
      createdAt: new Date().toISOString(),
    });
    hub.revision += 1;
    hub.updatedAt = new Date().toISOString();
    if (!hubWithinLimits(hub)) {
      throw new ProjectLibraryProblem(
        "invalid",
        "That artifact would put the project hub past SpecWeave's limits (a title of 180 characters, a location of 2,000).",
      );
    }
    const data = `${JSON.stringify(hub, null, 2)}\n`;
    if (Buffer.byteLength(data) > HUB_MAX_BYTES) {
      throw new ProjectLibraryProblem("invalid", "The project hub would exceed 512 KiB.");
    }
    await NodeFSP.writeFile(temp, data, { flag: "wx", mode: 0o600 });
    await NodeFSP.rename(temp, file);
  } finally {
    // The lock is released even when closing or cleaning up fails.
    await handle.close().catch(() => undefined);
    await NodeFSP.rm(temp, { force: true }).catch(() => undefined);
    await NodeFSP.unlink(lock).catch(() => undefined);
  }
  return readProjectLibrary(root, ownership);
}
