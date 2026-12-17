/**
 * The project's artifacts: what its threads produced, gathered once each and
 * ordered pinned first, then most recently updated. Feeds the shelf above the
 * Threads list and the Library's Artifacts view. Pure rules only.
 *
 * An artifact is any of: a design or deck; a file threads wrote into
 * SpecWeave's shared output (`.specweave/reports/`, an increment's
 * `reports/`); a file or link registered in the project hub; a page, image or
 * document a thread named, as this device's thread artifact lists recorded it.
 * Pull requests are not artifacts: they live in the PRs tab.
 */
import type {
  DesignSummary,
  EnvironmentId,
  ProjectLibrarySnapshot,
  ThreadId,
} from "@specweave-studio/contracts";

import { canonicalLinkKey, isPlainTextLog } from "../artifactShelf";
import { SHEET_ARTIFACT_SUFFIX } from "@specweave-studio/shared/officeSheet";
import { isFormPath } from "@specweave-studio/shared/officeForm";
import { isWhiteboardPath } from "@specweave-studio/shared/officeWhiteboard";

import { isThreadPageId } from "../pinnedPages";
import { libraryFileExtension, libraryFileType } from "./projectPaneModel";

export type ProjectArtifactKind =
  | "design"
  | "slides"
  | "page"
  | "document"
  | "sheet"
  | "whiteboard"
  | "form"
  | "image"
  | "video"
  | "data"
  | "code"
  | "link";

/** Where the shelf learned of it; the richest source wins a merge. */
export type ProjectArtifactSource = "design" | "app" | "registered" | "output" | "thread";

/** A page installed as an app on this computer (Install as app); the shell keeps the launcher. */
export interface ProjectArtifactApp {
  readonly installId: string;
  readonly name: string;
  readonly environmentId: string;
  readonly threadId: string;
  readonly attachmentId: string;
  readonly title: string;
  readonly installedAt: string;
  /** A project .html file installed as an app (1776); absent for a thread's page. */
  readonly source?:
    | { readonly kind: "project-file"; readonly projectId: string; readonly path: string }
    | undefined;
}

/** A page a thread published with `html_render`, as the project's machine lists it (1776). */
export interface ProjectArtifactReport {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly attachmentId: string;
  readonly title: string;
}

export interface ProjectArtifactThread {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly title: string;
  /** The worktree the thread runs in; the files it names sit under it. */
  readonly root?: string | null | undefined;
}

export interface ProjectArtifact {
  /** Stable across sources: pins are stored under it. */
  readonly id: string;
  readonly kind: ProjectArtifactKind;
  readonly source: ProjectArtifactSource;
  readonly title: string;
  /** Epoch ms of the last change the app knows of; null when nothing says. */
  readonly updatedAt: number | null;
  /** Relative to `root` when it is set, else to the project; absolute outside both. Null for links. */
  readonly path: string | null;
  /** A thread's worktree for a file that has not landed in the project; null for the project. */
  readonly root: string | null;
  /** A link, or a page published elsewhere. */
  readonly url: string | null;
  readonly byteLength: number | null;
  readonly thread: ProjectArtifactThread | null;
  /** The SpecWeave increment folder an output belongs to. */
  readonly increment: string | null;
  readonly design: DesignSummary | null;
  /** An installed page app; opening it opens the app. */
  readonly app: ProjectArtifactApp | null;
  /** A thread's `html_render` report; it can be installed as an app. */
  readonly report: ProjectArtifactReport | null;
  /** A registered file that is gone, or a link the hub must not open. */
  readonly missing: boolean;
  readonly pinned: boolean;
  /**
   * The project whose threads alone worked on this file's increment. Absent for
   * this project's own artifacts, which every other source and a pin make it.
   */
  readonly otherProject?: { readonly id: string; readonly title: string } | undefined;
}

/** What one thread's artifacts list kept, as `useArtifactShelfState` snapshots it. */
export interface ProjectThreadArtifacts {
  readonly thread: ProjectArtifactThread;
  readonly entries: ReadonlyArray<{
    readonly id: string;
    readonly kind: string;
    readonly name: string;
    readonly path?: string | undefined;
    readonly url?: string | undefined;
    readonly at?: number | undefined;
  }>;
}

export interface ProjectArtifactsInput {
  readonly workspaceRoot: string;
  readonly library: ProjectLibrarySnapshot | null;
  readonly designs: ReadonlyArray<DesignSummary>;
  readonly threadArtifacts: ReadonlyArray<ProjectThreadArtifacts>;
  /** Looks up a thread for a design bound to one. */
  readonly threadOf?: ((threadId: string) => ProjectArtifactThread | null) | undefined;
  readonly pinned: ReadonlySet<string>;
  /** Pages from this project's threads installed as apps on this computer. */
  readonly apps?: ReadonlyArray<ProjectArtifactApp> | undefined;
  /**
   * Looks up a live thread on the machine whose Library listed the reports; a
   * report of any other thread is dropped. Without it no report is listed.
   */
  readonly reportThreadOf?: ((threadId: string) => ProjectArtifactThread | null) | undefined;
}

const SOURCE_RANK: Record<ProjectArtifactSource, number> = {
  design: 0,
  app: 0,
  registered: 1,
  output: 2,
  thread: 3,
};

function trimSlashes(path: string): string {
  return path.length > 1 ? path.replace(/[\\/]+$/, "") : path;
}

/** Whether `path` sits under `root`; Windows paths compare without case. */
function underRoot(path: string, root: string): boolean {
  const windows = /^[A-Za-z]:\//.test(root) || root.startsWith("//");
  return windows
    ? path.toLowerCase().startsWith(`${root.toLowerCase()}/`)
    : path.startsWith(`${root}/`);
}

/**
 * A path inside the project reads from its root, with `/` separators. A path
 * under one of `alsoRoots` (a thread's worktree, a checkout of the same
 * repository) reads from that root, so both name the same project file.
 */
export function projectRelativePath(
  path: string,
  workspaceRoot: string,
  alsoRoots: ReadonlyArray<string | null | undefined> = [],
): string {
  return relativeToRoot(path, [workspaceRoot, ...alsoRoots]).relative;
}

/**
 * `path` from the deepest of `roots` holding it, so a worktree kept inside the
 * project reads from the worktree. `root` is null when none holds it.
 */
function relativeToRoot(
  path: string,
  roots: ReadonlyArray<string | null | undefined>,
): { readonly root: string | null; readonly relative: string } {
  const normalized = path.replaceAll("\\", "/");
  let best: { root: string; trimmed: string } | null = null;
  for (const candidate of roots) {
    if (!candidate) continue;
    const trimmed = trimSlashes(candidate.replaceAll("\\", "/"));
    if (underRoot(normalized, trimmed) && (best === null || trimmed.length > best.trimmed.length)) {
      best = { root: candidate, trimmed };
    }
  }
  return best === null
    ? { root: null, relative: normalized.replace(/^\.\//, "") }
    : { root: best.root, relative: normalized.slice(best.trimmed.length + 1) };
}

function fileId(path: string): string {
  return `file:${path}`;
}

const VIDEO = new Set(["mp4", "mov", "webm", "m4v"]);
/** What a file a thread names must be to count as something it made. */
const THREAD_MADE_KINDS = new Set<ProjectArtifactKind>([
  "page",
  "document",
  "sheet",
  "whiteboard",
  "form",
  "image",
  "video",
  "slides",
]);

/** What a file is, read from its name. */
export function artifactKindOfFile(path: string): ProjectArtifactKind {
  if (path.toLowerCase().endsWith(SHEET_ARTIFACT_SUFFIX)) return "sheet";
  if (isWhiteboardPath(path)) return "whiteboard";
  if (isFormPath(path)) return "form";
  const extension = libraryFileExtension(path);
  if (extension === "html" || extension === "htm") return "page";
  if (extension === "pptx" || extension === "key") return "slides";
  if (VIDEO.has(extension)) return "video";
  const type = libraryFileType(path);
  return type === "images"
    ? "image"
    : type === "data"
      ? "data"
      : type === "code"
        ? "code"
        : type === "links"
          ? "link"
          : "document";
}

function baseName(path: string): string {
  const trimmed = trimSlashes(path);
  return trimmed.slice(Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\")) + 1);
}

function time(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const at = Date.parse(iso);
  return Number.isNaN(at) ? null : at;
}

type Draft = Omit<ProjectArtifact, "pinned">;

const BLANK = {
  path: null,
  url: null,
  byteLength: null,
  thread: null,
  increment: null,
  design: null,
  app: null,
  report: null,
  missing: false,
  root: null,
} as const;

/**
 * Two sources naming one thing become one artifact: the richer source names
 * and types it, the newest date wins, and whatever either knows is kept.
 */
function merge(current: Draft, next: Draft): Draft {
  const [lead, other] =
    SOURCE_RANK[next.source] < SOURCE_RANK[current.source] ? [next, current] : [current, next];
  const newest =
    lead.updatedAt === null
      ? other.updatedAt
      : other.updatedAt === null
        ? lead.updatedAt
        : Math.max(lead.updatedAt, other.updatedAt);
  const located = lead.path !== null ? lead : other;
  return {
    ...lead,
    updatedAt: newest,
    path: located.path,
    root: located.root,
    url: lead.url ?? other.url,
    byteLength: lead.byteLength ?? other.byteLength,
    thread: lead.thread ?? other.thread,
    increment: lead.increment ?? other.increment,
    // The newer version of a page, whichever source named it first.
    report:
      lead.report && other.report
        ? (other.updatedAt ?? -Infinity) > (lead.updatedAt ?? -Infinity)
          ? other.report
          : lead.report
        : (lead.report ?? other.report),
    // The hub's flag is a live check of the disk; only another live listing
    // (an output the server just found) overrides it. A thread's mention is
    // not evidence the file is still there.
    missing: [lead, other].some((draft) => draft.source === "registered")
      ? [lead, other].some((draft) => draft.source === "registered" && draft.missing) &&
        ![lead, other].some((draft) => draft.source === "output")
      : lead.missing && other.missing,
    // Any source of this project's own (a thread, the hub) makes the file this project's.
    otherProject: lead.otherProject && other.otherProject ? lead.otherProject : undefined,
  };
}

/** `canonicalLinkKey` names a pull request's URL this way, whoever linked it. */
function isPullRequestKey(id: string): boolean {
  return id.startsWith("pr:");
}

/** The hub's registered artifacts, without the pull requests the PRs tab carries. */
export function registeredArtifacts<T extends { readonly kind: string; readonly location: string }>(
  artifacts: ReadonlyArray<T>,
): ReadonlyArray<T> {
  return artifacts.filter(
    (artifact) =>
      artifact.kind !== "link" || !isPullRequestKey(canonicalLinkKey(artifact.location)),
  );
}

/** Every artifact once, pinned first, then newest; undated ones last. */
export function collectProjectArtifacts(input: ProjectArtifactsInput): ProjectArtifact[] {
  const byId = new Map<string, Draft>();
  const add = (draft: Draft) => {
    const existing = byId.get(draft.id);
    byId.set(draft.id, existing ? merge(existing, draft) : draft);
  };

  for (const design of input.designs) {
    add({
      ...BLANK,
      id: `design:${design.ref.designId}`,
      kind: design.kind === "slides" ? "slides" : "design",
      source: "design",
      title: design.title || "Untitled",
      updatedAt: time(design.updatedAt),
      design,
      thread: design.thread ? (input.threadOf?.(design.thread.threadId) ?? null) : null,
    });
  }

  for (const app of input.apps ?? []) {
    // A file app is the project's file: it joins that file's row, which then opens the app.
    const file = app.source?.path ?? null;
    add({
      ...BLANK,
      id: file === null ? `app:${app.installId}` : fileId(file),
      kind: "page",
      source: "app",
      title: app.name || app.title,
      updatedAt: time(app.installedAt),
      path: file,
      app,
      thread: file === null ? (input.threadOf?.(app.threadId) ?? null) : null,
    });
  }

  // A report already installed shows once, as its app.
  const installed = new Set(
    (input.apps ?? [])
      .filter((app) => app.source === undefined)
      .map((app) => `${app.environmentId}\u0000${app.threadId}\u0000${app.title}`),
  );
  for (const report of input.library?.reports ?? []) {
    const thread = input.reportThreadOf?.(report.threadId) ?? null;
    // Only this project's threads, and only a page id that thread could have minted.
    if (thread === null || !isThreadPageId(report.threadId, report.attachmentId)) continue;
    if (installed.has(`${thread.environmentId}\u0000${thread.threadId}\u0000${report.title}`)) {
      continue;
    }
    add({
      ...BLANK,
      id: `report:${thread.threadId}:${report.title}`,
      kind: "page",
      source: "thread",
      title: report.title,
      updatedAt: time(report.publishedAt),
      thread,
      report: {
        environmentId: thread.environmentId,
        threadId: thread.threadId,
        attachmentId: report.attachmentId,
        title: report.title,
      },
    });
  }

  for (const artifact of input.library?.artifacts ?? []) {
    if (artifact.kind === "link") {
      const id = canonicalLinkKey(artifact.location);
      if (isPullRequestKey(id)) continue;
      add({
        ...BLANK,
        id,
        kind: "link",
        source: "registered",
        title: artifact.title,
        updatedAt: time(artifact.createdAt),
        url: artifact.location,
        missing: artifact.missing,
      });
      continue;
    }
    const path = projectRelativePath(artifact.location, input.workspaceRoot);
    add({
      ...BLANK,
      id: fileId(path),
      kind: artifactKindOfFile(path),
      source: "registered",
      title: artifact.title,
      updatedAt: time(artifact.modifiedAt ?? artifact.createdAt),
      path,
      byteLength: artifact.byteLength ?? null,
      missing: artifact.missing,
    });
  }

  for (const output of input.library?.outputs ?? []) {
    add({
      ...BLANK,
      id: fileId(output.path),
      kind: artifactKindOfFile(output.path),
      source: "output",
      title: baseName(output.path),
      updatedAt: time(output.modifiedAt),
      path: output.path,
      byteLength: output.byteLength,
      increment: output.increment,
    });
  }

  for (const output of input.library?.otherOutputs ?? []) {
    add({
      ...BLANK,
      id: fileId(output.path),
      kind: artifactKindOfFile(output.path),
      source: "output",
      title: baseName(output.path),
      updatedAt: time(output.modifiedAt),
      path: output.path,
      byteLength: output.byteLength,
      increment: output.increment,
      otherProject: { id: output.project.projectId, title: output.project.title },
    });
  }

  for (const { thread, entries } of input.threadArtifacts) {
    for (const entry of entries) {
      if (isPullRequestKey(entry.id)) continue;
      if (entry.path !== undefined) {
        const exact = entry.path.replace(/(?::\d+){1,2}$/, "");
        const located = relativeToRoot(exact, [input.workspaceRoot, thread.root]);
        const path = located.relative;
        const inWorktree =
          located.root !== null &&
          located.root === thread.root &&
          trimSlashes(located.root) !== trimSlashes(input.workspaceRoot);
        // A file only the thread's worktree has opens from there, and stays its
        // own artifact, since another thread may write the same path. It joins
        // the project's file once the project lists it.
        const id =
          inWorktree && !byId.has(fileId(path)) ? `file:${thread.threadId}:${path}` : fileId(path);
        const kind = entry.kind === "native" ? "page" : artifactKindOfFile(path);
        // A source file a thread read or edited is work in progress, not something it made.
        // A spreadsheet a thread wrote counts, though other data files do not.
        if (!THREAD_MADE_KINDS.has(kind) && !isSpreadsheetPath(path)) continue;
        add({
          ...BLANK,
          id,
          kind,
          source: "thread",
          title: entry.name || baseName(path),
          updatedAt: entry.at ?? null,
          path,
          root: inWorktree ? thread.root! : null,
          url: entry.url ?? null,
          thread,
        });
      } else if (entry.url !== undefined && entry.kind === "native") {
        // Only a page a thread published; a link it merely mentioned is not its work.
        const id = canonicalLinkKey(entry.url);
        if (isPullRequestKey(id)) continue;
        add({
          ...BLANK,
          id,
          kind: "page",
          source: "thread",
          title: entry.name,
          updatedAt: entry.at ?? null,
          url: entry.url,
          thread,
        });
      }
    }
  }

  return [...byId.values()]
    .map((draft) =>
      // A pin keeps a file with this project, whoever worked on it.
      input.pinned.has(draft.id)
        ? { ...draft, pinned: true, otherProject: undefined }
        : { ...draft, pinned: false },
    )
    .toSorted(compareArtifacts);
}

/** This project's artifacts, and the files only other projects' threads worked on. */
export function splitProjectArtifacts(all: ReadonlyArray<ProjectArtifact>): {
  readonly artifacts: ReadonlyArray<ProjectArtifact>;
  readonly others: ReadonlyArray<ProjectArtifact>;
} {
  const artifacts: ProjectArtifact[] = [];
  const others: ProjectArtifact[] = [];
  for (const artifact of all) (artifact.otherProject ? others : artifacts).push(artifact);
  return { artifacts, others };
}

export function compareArtifacts(left: ProjectArtifact, right: ProjectArtifact): number {
  if (left.pinned !== right.pinned) return left.pinned ? -1 : 1;
  const leftAt = left.updatedAt ?? -Infinity;
  const rightAt = right.updatedAt ?? -Infinity;
  if (leftAt !== rightAt) return rightAt - leftAt;
  return left.title.localeCompare(right.title);
}

/**
 * What the shelf above the Threads list shows: what a person would open
 * (designs, decks, pages, documents, images, video, published links). Run
 * logs, code and data stay in the Library, unless the hub registered them as
 * deliverables or the user pinned them.
 */
export function isShelfDeliverable(artifact: ProjectArtifact): boolean {
  if (artifact.pinned || artifact.source === "registered") return true;
  if (artifact.kind === "data" || artifact.kind === "code") return false;
  if (artifact.kind === "document" && artifact.path !== null) return !isPlainTextLog(artifact.path);
  return true;
}

export function shelfArtifacts(
  artifacts: ReadonlyArray<ProjectArtifact>,
): ReadonlyArray<ProjectArtifact> {
  return artifacts.filter(isShelfDeliverable);
}

/* Sorting ----------------------------------------------------------------- */

export type ArtifactSortColumn = "name" | "thread" | "modified" | "size";
export interface ArtifactSort {
  readonly column: ArtifactSortColumn;
  readonly descending: boolean;
}
export const DEFAULT_ARTIFACT_SORT: ArtifactSort = { column: "modified", descending: true };

/** A header's click: the same column turns over; a new one starts where it reads best. */
export function nextArtifactSort(sort: ArtifactSort, column: ArtifactSortColumn): ArtifactSort {
  return sort.column === column
    ? { column, descending: !sort.descending }
    : { column, descending: column === "modified" || column === "size" };
}

function sortValue(artifact: ProjectArtifact, column: ArtifactSortColumn): string | number | null {
  if (column === "modified") return artifact.updatedAt;
  if (column === "size") return artifact.byteLength;
  if (column === "name") return artifact.title;
  return artifact.thread?.title ?? artifact.otherProject?.title ?? artifact.increment;
}

/** Pinned stay first and an artifact with no value stays last, whichever way a column runs. */
export function sortArtifacts(
  artifacts: ReadonlyArray<ProjectArtifact>,
  sort: ArtifactSort,
): ReadonlyArray<ProjectArtifact> {
  return artifacts.toSorted((left, right) => {
    if (left.pinned !== right.pinned) return left.pinned ? -1 : 1;
    const leftValue = sortValue(left, sort.column);
    const rightValue = sortValue(right, sort.column);
    if (leftValue === null || rightValue === null) {
      if (leftValue !== rightValue) return leftValue === null ? 1 : -1;
      return compareArtifacts(left, right);
    }
    const order =
      typeof leftValue === "number" && typeof rightValue === "number"
        ? leftValue - rightValue
        : String(leftValue).localeCompare(String(rightValue), undefined, { numeric: true });
    return order === 0 ? compareArtifacts(left, right) : sort.descending ? -order : order;
  });
}

/* Type filter ------------------------------------------------------------- */

export const ARTIFACT_TYPE_FILTERS = [
  "all",
  "whiteboards",
  "slides",
  "sheets",
  "documents",
  "forms",
  "apps",
  "designs",
  "pages",
  "images",
  "links",
  "files",
] as const;
export type ArtifactTypeFilter = (typeof ARTIFACT_TYPE_FILTERS)[number];
export const ARTIFACT_TYPE_FILTER_LABELS: Record<ArtifactTypeFilter, string> = {
  all: "All",
  whiteboards: "Whiteboards",
  slides: "Slides",
  sheets: "Sheets",
  documents: "Docs",
  forms: "Forms",
  apps: "Apps",
  designs: "Designs",
  pages: "Pages",
  images: "Images and video",
  links: "Links",
  files: "Data and code",
};

const FILTER_OF: Record<ProjectArtifactKind, Exclude<ArtifactTypeFilter, "all">> = {
  design: "designs",
  slides: "slides",
  page: "pages",
  document: "documents",
  sheet: "sheets",
  whiteboard: "whiteboards",
  form: "forms",
  image: "images",
  video: "images",
  data: "files",
  code: "files",
  link: "links",
};

/** Spreadsheets made elsewhere (Excel, Numbers, CSV) sit with the app's own sheets. */
const SPREADSHEET_EXTENSIONS = new Set(["xlsx", "xlsm", "xls", "ods", "numbers", "csv", "tsv"]);

/** Whether a file is a spreadsheet made elsewhere, whichever Library type its extension has. */
export function isSpreadsheetPath(path: string): boolean {
  return SPREADSHEET_EXTENSIONS.has(libraryFileExtension(path));
}

/** The one type filter an artifact belongs to. */
export function artifactFilterOf(artifact: ProjectArtifact): Exclude<ArtifactTypeFilter, "all"> {
  if (artifact.app) return "apps";
  if (
    (artifact.kind === "data" || artifact.kind === "document") &&
    artifact.path &&
    isSpreadsheetPath(artifact.path)
  ) {
    return "sheets";
  }
  return FILTER_OF[artifact.kind];
}

export function artifactMatchesType(filter: ArtifactTypeFilter, artifact: ProjectArtifact) {
  return filter === "all" || artifactFilterOf(artifact) === filter;
}

/** The filters that would show something, so the menu never offers an empty one. */
export function artifactTypesPresent(
  artifacts: ReadonlyArray<ProjectArtifact>,
): ReadonlySet<ArtifactTypeFilter> {
  return new Set<ArtifactTypeFilter>(["all", ...artifacts.map(artifactFilterOf)]);
}

/** How many artifacts each filter holds, in the filters' order; empty filters are left out. */
export function artifactTypeCounts(
  artifacts: ReadonlyArray<ProjectArtifact>,
): ReadonlyArray<{ readonly filter: ArtifactTypeFilter; readonly count: number }> {
  const counts = new Map<ArtifactTypeFilter, number>();
  for (const artifact of artifacts) {
    const filter = artifactFilterOf(artifact);
    counts.set(filter, (counts.get(filter) ?? 0) + 1);
  }
  return [
    { filter: "all" as const, count: artifacts.length },
    ...ARTIFACT_TYPE_FILTERS.flatMap((filter) =>
      filter !== "all" && (counts.get(filter) ?? 0) > 0
        ? [{ filter, count: counts.get(filter)! }]
        : [],
    ),
  ];
}

/** "Recent": changed in the last week, or pinned. */
export const RECENT_ARTIFACT_MS = 7 * 24 * 60 * 60 * 1000;
export function isRecentArtifact(artifact: ProjectArtifact, now: number): boolean {
  return (
    artifact.pinned ||
    (artifact.updatedAt !== null && now - artifact.updatedAt <= RECENT_ARTIFACT_MS)
  );
}

const ARTIFACTS_FOLDER = ".specweave/artifacts/";

/**
 * The folder an artifact sits in below the project's artifacts folder
 * (`team/q4` for `.specweave/artifacts/team/q4/flow.excalidraw`), or null at
 * its top level and elsewhere.
 */
export function artifactSubfolder(artifact: Pick<ProjectArtifact, "path">): string | null {
  const path = artifact.path;
  if (path === null || !path.startsWith(ARTIFACTS_FOLDER)) return null;
  const rest = path.slice(ARTIFACTS_FOLDER.length);
  const slash = rest.lastIndexOf("/");
  return slash > 0 ? rest.slice(0, slash) : null;
}

export function searchArtifacts(
  artifacts: ReadonlyArray<ProjectArtifact>,
  query: string,
): ReadonlyArray<ProjectArtifact> {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return artifacts;
  return artifacts.filter((artifact) => {
    const text = [
      artifact.title,
      artifact.path ?? "",
      artifact.url ?? "",
      artifact.thread?.title ?? "",
      artifact.otherProject?.title ?? "",
      artifact.increment ?? "",
      ARTIFACT_KIND_LABELS[artifact.kind],
      ARTIFACT_TYPE_FILTER_LABELS[artifactFilterOf(artifact)],
      artifact.app === null ? "" : "app installed",
    ]
      .join("\n")
      .toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

export const ARTIFACT_KIND_LABELS: Record<ProjectArtifactKind, string> = {
  design: "Design",
  slides: "Deck",
  page: "Page",
  document: "Document",
  sheet: "Sheet",
  whiteboard: "Whiteboard",
  form: "Form",
  image: "Image",
  video: "Video",
  data: "Data",
  code: "Code",
  link: "Link",
};

/** One artifact's type in a word, as its row and its card say it. */
export function artifactTypeLabel(artifact: ProjectArtifact): string {
  const filter = artifactFilterOf(artifact);
  if (filter === "apps") return "App";
  if (filter === "sheets") return "Sheet";
  return ARTIFACT_KIND_LABELS[artifact.kind];
}

/** The colour family a file wears, from its name alone, for a viewer that has no artifact. */
export function artifactToneOfPath(path: string): Exclude<ArtifactTypeFilter, "all"> {
  const kind = artifactKindOfFile(path);
  return isSpreadsheetPath(path) && (kind === "data" || kind === "document")
    ? "sheets"
    : FILTER_OF[kind];
}

/** The number of cards the shelf shows before View all. */
export const ARTIFACT_SHELF_LIMIT = 12;

/** "now", "5m", "3h", "2d", "4w", "Oct 3": a card's age, as the Threads list words it. */
export function artifactAge(at: number | null, now: number): string {
  if (at === null) return "";
  const minutes = Math.max(0, Math.floor((now - at) / 60_000));
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  if (days < 35) return `${Math.floor(days / 7)}w`;
  const date = new Date(at);
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(date.getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }),
  });
}

/** "Oct 30, 2026, 3:09 PM": the Library list's Date modified. */
export function formatArtifactDate(at: number | null): string {
  if (at === null) return "";
  return new Date(at).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** What the search, Recent and the type chips leave, and each type's count under the first two. */
export function filterProjectArtifacts(input: {
  readonly artifacts: ReadonlyArray<ProjectArtifact>;
  readonly query: string;
  readonly type: ArtifactTypeFilter;
  readonly recent: boolean;
  readonly now: number;
}) {
  const narrowed = searchArtifacts(
    input.recent
      ? input.artifacts.filter((artifact) => isRecentArtifact(artifact, input.now))
      : input.artifacts,
    input.query,
  );
  const counts = artifactTypeCounts(narrowed);
  // A chosen type keeps its chip at 0, so it can be turned off.
  const chips =
    input.type === "all" || counts.some((chip) => chip.filter === input.type)
      ? counts
      : [...counts, { filter: input.type, count: 0 }];
  return {
    visible: narrowed.filter((artifact) => artifactMatchesType(input.type, artifact)),
    chips,
  };
}

/**
 * How many artifacts the project's Artifacts tab can show: none while the project has
 * no folder, since the tab then offers to attach one instead of listing anything.
 */
export function visibleProjectArtifactCount(workspaceRoot: string | null, listed: number): number {
  return workspaceRoot === null ? 0 : listed;
}
