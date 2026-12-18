/**
 * Opening a file of the project in front by what a person says, with no model call: "open
 * main.py", "open the main file", "open the entry file of this project". `parseFileRequest` reads
 * the words; this module finds the project of the code editor in front and builds one `openFile`
 * command the loop runs through its usual gate.
 *
 * The project comes only from the front window of a code editor: the document it shows (walked up
 * to the nearest repository or manifest, never above the home folder) or a part of its title that
 * names exactly one of Persi's projects. Two projects, or none, open nothing. Inside the project
 * only fixed paths are checked (`ENTRY_FILES`, the manifests' hints, the named file and `src/`):
 * no folder is listed, nothing is searched and no file is run. Every path is checked again with
 * `isFilePath` and opened only as a plain file, never through a link.
 */

import {
  BROWSER_BUNDLE_IDS,
  genericKind,
  isFolderEditor,
  matchApp,
  nameReply,
  spokenName,
  type AppEntry,
  type FolderEntry,
} from "@specweave-studio/shared/liveAgent/appNames";
import { quoteText } from "@specweave-studio/shared/liveAgent/commandLines";
import {
  MANIFEST_FILES,
  MANIFEST_MAX_BYTES,
  PROJECT_MARKERS,
  baseName,
  choiceNames,
  entryPaths,
  manifestHints,
  namedPaths,
  pickEntry,
  spokenList,
  titleParts,
  type FilePick,
  type FileRequest,
  type ManifestName,
} from "@specweave-studio/shared/liveAgent/openFiles";
import {
  isFilePath,
  isFolderPath,
  type AgentCommand,
  type LiveAgentProject,
} from "@specweave-studio/shared/liveAgent/protocol";

import type { FileChoice, OpenResolved } from "./liveAgentOpen.ts";

/** How far up from the editor's document a project folder is looked for. */
const DOCUMENT_MAX_LEVELS = 8;

/** One path as `lstat` sees it: a link is `other`, never followed. */
export type FileKind = "file" | "directory" | "other";

/** The disk, as little of it as this module needs. Injected, so tests never touch a real disk. */
export interface FileReader {
  /** What is at `path` without following a link, or null when nothing is or it cannot be read. */
  kind(path: string): Promise<FileKind | null>;
  /** A plain file's text when it is at most `maxBytes`, else null. Never follows a link. */
  read(path: string, maxBytes: number): Promise<string | null>;
}

export interface FileLookup {
  /** The app in front, from the look this request took. */
  readonly front: { readonly bundleId: string; readonly name: string };
  /** The front window's title, or null. Untrusted text, matched only against Persi's projects. */
  readonly title: string | null;
  /** The document the front window shows, as the helper read it, or null. */
  readonly document: string | null;
  /** The person's home folder: the document's project is never looked for above it. */
  readonly home: string;
  /** The helper runs `openFile` (`files` capability). */
  readonly fileOpen: boolean;
  apps(): Promise<readonly AppEntry[] | null>;
  projects(): Promise<readonly LiveAgentProject[]>;
  readonly fs: FileReader;
}

interface FileStepPlan {
  readonly command: Extract<AgentCommand, { verb: "openFile" }>;
  readonly canonical: string;
  readonly denied: false;
  readonly label: string;
}

export type FilePlan =
  | { readonly kind: "run"; readonly step: FileStepPlan; readonly resolved: OpenResolved }
  | {
      readonly kind: "ask";
      readonly text: string;
      readonly resolved: OpenResolved;
      readonly end: "ambiguous" | "not_found";
      readonly choice: Omit<FileChoice, "at"> | null;
    }
  /** Not a file after all ("open docs.rs" with a browser in front): the usual open and site grammar take it. */
  | { readonly kind: "pass" };

const FILES_UNAVAILABLE_TEXT = "This Mac can't open files by name yet.";
export const NO_PROJECT_TEXT = "I can't tell which project is in front.";
const EDITOR_ONLY_TEXT = "I open files only in a code editor.";

type ProjectInFront =
  | { readonly kind: "one"; readonly root: string; readonly name: string }
  | { readonly kind: "two"; readonly names: readonly string[] }
  | { readonly kind: "none" };

const parentOf = (path: string) => path.slice(0, path.lastIndexOf("/"));
const join = (root: string, relative: string) => `${root}/${relative}`;
const inside = (path: string, root: string) => path === root || path.startsWith(`${root}/`);

type Settled = Exclude<FilePlan, { kind: "pass" }>;

function ask(text: string, end: "ambiguous" | "not_found" = "not_found"): Settled {
  return {
    kind: "ask",
    text,
    resolved: { kind: end === "ambiguous" ? "choose" : "none" },
    end,
    choice: null,
  };
}

/**
 * The project folder of the document in front: the nearest folder above it that holds `.git`,
 * else the nearest that holds a manifest. Never above the home folder, never a hidden or
 * system folder, at most `DOCUMENT_MAX_LEVELS` up.
 */
async function documentRoot(
  document: string,
  home: string,
  fs: FileReader,
): Promise<string | null> {
  if (!isFolderPath(document) || !document.startsWith(`${home}/`)) return null;
  let git: string | null = null;
  let marked: string | null = null;
  let dir = parentOf(document);
  for (let level = 0; level < DOCUMENT_MAX_LEVELS && dir.length > home.length; level++) {
    if (!isFolderPath(dir) || !inside(dir, home)) break;
    for (const marker of PROJECT_MARKERS) {
      const kind = await fs.kind(join(dir, marker));
      // A worktree's `.git` is a file; a manifest must be a plain file.
      if (marker === ".git" && (kind === "directory" || kind === "file")) git = dir;
      else if (marker !== ".git" && kind === "file") marked ??= dir;
      if (git) break;
    }
    if (git) break;
    dir = parentOf(dir);
  }
  return git ?? marked;
}

/**
 * The one project the front editor window shows, from its document and its title. A title part
 * counts only when it names exactly one of Persi's projects; a document and a title that point at
 * different projects are two projects, and nothing opens.
 */
async function projectInFront(lookup: FileLookup): Promise<ProjectInFront> {
  const parts = new Set(titleParts(lookup.title ?? "").map((part) => part.toLowerCase()));
  const projects = parts.size === 0 ? [] : await lookup.projects();
  const named = new Map<string, string>();
  for (const project of projects) {
    if (!isFolderPath(project.path)) continue;
    if (parts.has(project.name.toLowerCase()) || parts.has(baseName(project.path).toLowerCase()))
      named.set(project.path, project.name);
  }
  const document =
    lookup.document !== null && isFolderPath(lookup.document) ? lookup.document : null;
  const root = document ? await documentRoot(document, lookup.home, lookup.fs) : null;
  if (document) {
    // The title's project must hold the document; another project is a second one.
    const holding = [...named].filter(([path]) => inside(document, path));
    if (holding.length === 1) return { kind: "one", root: holding[0]![0], name: holding[0]![1] };
    if (holding.length > 1 || named.size > 0)
      return {
        kind: "two",
        names: [...new Set([...named.values(), ...(root ? [baseName(root)] : [])])],
      };
    return root ? { kind: "one", root, name: baseName(root) } : { kind: "none" };
  }
  if (named.size === 1) {
    const [path, name] = [...named][0]!;
    return { kind: "one", root: path, name };
  }
  if (named.size > 1) return { kind: "two", names: [...named.values()] };
  return { kind: "none" };
}

/**
 * The relative paths among `paths` that are plain files inside `root` (`isFilePath`). Every
 * folder on the way must be a real folder, so a linked `src` never leads out of the project.
 */
async function existing(
  root: string,
  paths: readonly string[],
  fs: FileReader,
): Promise<ReadonlySet<string>> {
  const found = new Set<string>();
  const folders = new Map<string, Promise<boolean>>();
  const isFolder = (relative: string) => {
    let known = folders.get(relative);
    if (!known) {
      known = fs.kind(join(root, relative)).then((kind) => kind === "directory");
      folders.set(relative, known);
    }
    return known;
  };
  for (const path of paths) {
    const full = join(root, path);
    if (!isFilePath(full)) continue;
    const parts = path.split("/");
    let inside = true;
    for (let i = 1; i < parts.length && inside; i++)
      inside = await isFolder(parts.slice(0, i).join("/"));
    if (inside && (await fs.kind(full)) === "file") found.add(path);
  }
  return found;
}

async function manifests(
  root: string,
  fs: FileReader,
): Promise<Partial<Record<ManifestName, string>>> {
  const read: Partial<Record<ManifestName, string>> = {};
  for (const name of MANIFEST_FILES) {
    const full = join(root, name);
    if ((await fs.kind(full)) !== "file") continue;
    const text = await fs.read(full, MANIFEST_MAX_BYTES);
    if (text !== null) read[name] = text;
  }
  return read;
}

function fileStep(root: string, relative: string, app: AppEntry): FileStepPlan {
  const path = join(root, relative);
  const appName = spokenName(app.names[0] ?? app.bundleId);
  return {
    command: { verb: "openFile", path, app: app.bundleId },
    // The history shows the file's name and the editor's, never the path or a bundle id.
    canonical: `open file ${quoteText(spokenName(baseName(relative)))} ${quoteText(appName)}`,
    denied: false,
    label: appName,
  };
}

function picked(
  pick: FilePick,
  root: string,
  project: string,
  app: AppEntry,
  missing: string,
): Settled {
  if (pick.kind === "one")
    return { kind: "run", step: fileStep(root, pick.path, app), resolved: { kind: "file" } };
  if (pick.kind === "none") return ask(missing);
  const paths = pick.paths.slice(0, 4);
  const names = choiceNames(paths);
  const entries: FolderEntry[] = paths.map((path, i) => ({
    id: path,
    name: names[i]!,
    source: "folder",
  }));
  return {
    kind: "ask",
    text:
      pick.paths.length > paths.length
        ? `I found ${pick.paths.length} files, including ${spokenList(names)}. Which one?`
        : `I found ${spokenList(names)}. Which one?`,
    resolved: { kind: "choose" },
    end: "ambiguous",
    choice: { file: { root, project, app }, step: 0, slot: "file", entries },
  };
}

/** The editor the file opens in: the one the person named, else the editor in front. */
async function editorFor(request: FileRequest, lookup: FileLookup): Promise<AppEntry | Settled> {
  const apps = (await lookup.apps()) ?? [];
  if (request.app === null) {
    return (
      apps.find((app) => app.bundleId === lookup.front.bundleId) ?? {
        bundleId: lookup.front.bundleId,
        names: [lookup.front.name],
        running: true,
      }
    );
  }
  const match = matchApp(request.app, apps, lookup.front.bundleId);
  if (match.kind !== "one") return ask(nameReply("app", request.app, match), "not_found");
  return isFolderEditor(match.entry.bundleId) ? match.entry : ask(EDITOR_ONLY_TEXT);
}

/**
 * The kind of app the words name: "editor" for a code editor, "the editor", "my code editor" or a
 * name that only code editors match ("Code" with VS Code and VS Code Insiders), "browser" likewise
 * for browsers, else null. A choice between two editors is still an editor: the words never mean
 * a site.
 */
function namedKind(
  app: string,
  apps: readonly AppEntry[],
  front: string,
): "editor" | "browser" | null {
  const generic = genericKind(app);
  if (generic !== null) return generic;
  const match = matchApp(app, apps, front);
  const entries =
    match.kind === "one" ? [match.entry] : match.kind === "choose" ? match.entries : [];
  if (entries.length === 0) return null;
  if (entries.every((entry) => isFolderEditor(entry.bundleId))) return "editor";
  if (entries.every((entry) => BROWSER_BUNDLE_IDS.has(entry.bundleId.toLowerCase())))
    return "browser";
  return null;
}

/**
 * Whether the app the words name is a code editor ("open utils.py in Cursor", "in the editor"):
 * such words are a file request, never a site, whatever the file's name.
 */
export function namesEditor(app: string | null, apps: readonly AppEntry[] | null): boolean {
  return app !== null && namedKind(app, apps ?? [], "") === "editor";
}

/**
 * The plan for a file request. Words that may be a site ("open docs.rs") pass to the usual grammar
 * when they name a browser ("open docs.rs in Vivaldi", "in the browser"), or with no code editor in
 * front unless they name one ("open utils.py in Cursor", "in the editor"). Anything else is
 * answered here and never goes to a planner: with an editor in front, "open server.py" never
 * becomes a web address, even when the file is not found.
 */
export async function resolveFileOpen(request: FileRequest, lookup: FileLookup): Promise<FilePlan> {
  if (!request.sure) {
    // "Open docs.rs in Vivaldi", "in the browser": a browser the words name is the usual
    // grammar's, whatever is in front. A code editor they name makes them a file.
    if (request.app !== null) {
      const kind = namedKind(request.app, (await lookup.apps()) ?? [], lookup.front.bundleId);
      if (kind === "browser") return { kind: "pass" };
      if (kind === "editor") return settleFileOpen(request, lookup);
    }
    if (!isFolderEditor(lookup.front.bundleId)) return { kind: "pass" };
  }
  return settleFileOpen(request, lookup);
}

async function settleFileOpen(request: FileRequest, lookup: FileLookup): Promise<Settled> {
  const editorInFront = isFolderEditor(lookup.front.bundleId);
  if (!editorInFront) return ask(NO_PROJECT_TEXT);
  if (!lookup.fileOpen) return ask(FILES_UNAVAILABLE_TEXT);
  const app = await editorFor(request, lookup);
  if ("kind" in app) return app;
  const project = await projectInFront(lookup);
  // A title that names a project the document is not in is no project it can name.
  if (project.kind === "none" || (project.kind === "two" && project.names.length < 2))
    return ask(NO_PROJECT_TEXT);
  if (project.kind === "two") {
    // Two projects of one name ("Billing" and "billing") are one name to the person.
    const names = project.names
      .map((name) => spokenName(name))
      .filter(
        (name, i, all) =>
          all.findIndex((other) => other.toLowerCase() === name.toLowerCase()) === i,
      );
    if (names.length < 2) return ask(NO_PROJECT_TEXT);
    return ask(
      `I can't tell if this window is ${spokenList(names.slice(0, 4), "or")}, so I didn't open anything.`,
    );
  }
  const name = spokenName(project.name);
  if (request.kind === "named") {
    const paths = namedPaths(request.name);
    const found = await existing(project.root, paths, lookup.fs);
    const pick: FilePick =
      found.size === 0
        ? { kind: "none" }
        : found.size === 1
          ? { kind: "one", path: [...found][0]! }
          : { kind: "tie", paths: paths.filter((path) => found.has(path)) };
    return picked(
      pick,
      project.root,
      name,
      app,
      `I didn't find ${spokenName(request.name)} in ${name}.`,
    );
  }
  const hints = manifestHints(await manifests(project.root, lookup.fs));
  const found = await existing(project.root, entryPaths(hints), lookup.fs);
  return picked(
    pickEntry(hints, (path) => found.has(path)),
    project.root,
    name,
    app,
    `I didn't find an entry file in ${name}.`,
  );
}

/**
 * The answer to a question about a tie: the file the person picked, checked again on the disk
 * and only while the same project is in front.
 */
export async function resolveFileAnswer(
  choice: Pick<FileChoice, "file">,
  answer: FolderEntry,
  lookup: FileLookup,
): Promise<Settled> {
  if (!lookup.fileOpen) return ask(FILES_UNAVAILABLE_TEXT);
  if (!isFolderEditor(lookup.front.bundleId)) return ask(NO_PROJECT_TEXT);
  const project = await projectInFront(lookup);
  if (project.kind !== "one" || project.root !== choice.file.root) return ask(NO_PROJECT_TEXT);
  const found = await existing(project.root, [answer.id], lookup.fs);
  if (!found.has(answer.id))
    return ask(`I didn't find ${spokenName(baseName(answer.id))} in ${choice.file.project}.`);
  return {
    kind: "run",
    step: fileStep(project.root, answer.id, choice.file.app),
    resolved: { kind: "file" },
  };
}

/** The disk through Node, for Electron main: `lstat` only, and a bounded read of plain files. */
export function nodeFileReader(
  fs: typeof import("node:fs/promises"),
  noFollow: number = fs.constants.O_NOFOLLOW,
): FileReader {
  return {
    async kind(path) {
      const stat = await fs.lstat(path).catch(() => null);
      if (!stat) return null;
      return stat.isFile() ? "file" : stat.isDirectory() ? "directory" : "other";
    },
    async read(path, maxBytes) {
      const stat = await fs.lstat(path).catch(() => null);
      if (!stat?.isFile() || stat.size > maxBytes) return null;
      // Opened without following a link, so a link swapped in after the check is refused.
      const handle = await fs.open(path, fs.constants.O_RDONLY | noFollow).catch(() => null);
      if (!handle) return null;
      try {
        const buffer = Buffer.alloc(maxBytes + 1);
        const { bytesRead } = await handle.read(buffer, 0, maxBytes + 1, 0);
        return bytesRead > maxBytes ? null : buffer.subarray(0, bytesRead).toString("utf8");
      } catch {
        return null;
      } finally {
        await handle.close().catch(() => undefined);
      }
    },
  };
}
