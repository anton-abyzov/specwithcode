// @effect-diagnostics nodeBuiltinImport:off -- the walk and every read use lstat and no-follow descriptors.
/**
 * A share bundle's selection (1930 AC-01, AC-02, AC-03): from the files and
 * folders a person picked in one project to the exact list that would leave.
 *
 * Three steps, shared by the preview and the freeze so both see the same thing:
 * 1. `planSelection` walks the picked paths with `lstat`, never following a
 *    link, and sorts every path into "would travel" or "left out, and why".
 * 2. `readSelection` opens each planned file once, without following a link,
 *    checks that it is still the file the walk saw, runs the content scan over
 *    the bytes it reads and hands the same bytes to a sink when there is one.
 * 3. `assemblePreview` turns both into the preview and its digest. A freeze
 *    repeats all three and refuses when its digest differs from the one the
 *    owner confirmed.
 *
 * The walk does not use the folder copy's `scanFolder`: that scan follows the
 * picked folder when it is a link, drops `.GIT`, unreadable `.git` entries and
 * linked worktrees without listing them, and reports no link count, device or
 * inode, all of which a preview has to show or check.
 */
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import {
  SHARE_BUNDLE_LIMITS,
  type ShareBundleErrorCode,
  type ShareExclusionReason,
  type SharePreview,
  type SharePreviewExcluded,
  type SharePreviewFinding,
  type SharePreviewPage,
  type ShareSelectionChoices,
  type ShareSelectionItem,
  shareEntryTypeOf,
} from "@specweave-studio/contracts";
import {
  SHARE_BUNDLE_MANIFEST_NAME,
  occupiesShareManifestPath,
  shareBundlePath,
  shareBundlePathConflict,
} from "@specweave-studio/shared/shareBundlePath";

import {
  realpathNative,
  type IdentityStatCache,
  type SensitivePathGuard,
} from "../workspace/WorkspaceSensitivePaths.ts";
import {
  DEFAULT_SCAN_LIMITS,
  FileScan,
  type FileScanResult,
  newScanBudget,
  type ScanBudget,
  type ScanIdentity,
  type ScanLimits,
} from "./contentScan.ts";
import { foldPath, isSecretName, nameExclusion, overrideOf } from "./exclusions.ts";

/** Entries a walk looks at before it gives up, included or not. */
const MAX_VISITED = 400_000;
const READ_BUFFER_BYTES = 1024 * 1024;

export const NO_CHOICES: ShareSelectionChoices = { addBack: [], remove: [], includeFlagged: [] };

/** A refusal of the whole selection, as opposed to one path being left out. */
export class SelectionRefusal extends Error {
  readonly code: ShareBundleErrorCode;
  readonly path: string | undefined;
  constructor(code: ShareBundleErrorCode, message: string, path?: string) {
    super(message);
    this.code = code;
    this.path = path;
  }
}

export interface BundleLimits {
  readonly maxEntries: number;
  readonly maxBytes: number;
}

/**
 * The one place a bundle's size limits are checked. `entries` and `bytes`
 * count everything the bundle will hold: the picked files and whatever the
 * freeze generates for them.
 */
export function limitRefusal(
  counts: { readonly entries: number; readonly bytes: number },
  limits: BundleLimits = SHARE_BUNDLE_LIMITS,
): SelectionRefusal | null {
  if (counts.entries > limits.maxEntries)
    return new SelectionRefusal(
      "too_many_entries",
      `A bundle holds at most ${limits.maxEntries.toLocaleString("en-US")} files. Remove some, or share a smaller folder.`,
    );
  if (counts.bytes > limits.maxBytes)
    return new SelectionRefusal(
      "too_large",
      `A bundle holds at most ${Math.floor(limits.maxBytes / 1024 ** 3)} GiB. Remove some files, or share a smaller folder.`,
    );
  return null;
}

/** What makes a file on disk the same file, unchanged. Numbers as strings: they exceed 2^53. */
export interface FileIdentity {
  readonly dev: string;
  readonly ino: string;
  readonly size: number;
  readonly mtimeNs: string;
  readonly ctimeNs: string;
  readonly nlink: number;
}

const identityOf = (stat: NodeFS.BigIntStats): FileIdentity => ({
  dev: String(stat.dev),
  ino: String(stat.ino),
  size: Number(stat.size),
  mtimeNs: String(stat.mtimeNs),
  ctimeNs: String(stat.ctimeNs),
  nlink: Number(stat.nlink),
});

const sameIdentity = (left: FileIdentity, right: FileIdentity) =>
  left.dev === right.dev &&
  left.ino === right.ino &&
  left.size === right.size &&
  left.mtimeNs === right.mtimeNs &&
  left.ctimeNs === right.ctimeNs &&
  left.nlink === right.nlink;

export interface PlannedFile {
  /** The path in the bundle, relative to the top of the selection. */
  readonly path: string;
  /** Project-relative. */
  readonly sourcePath: string;
  readonly absolute: string;
  readonly identity: FileIdentity;
}

export interface SelectionPlan {
  /** The project folder's real path. */
  readonly root: string;
  /** The project folder bundle paths are relative to; empty for the project's own top. */
  readonly base: string;
  /** Sorted by bundle path, by code unit. */
  readonly files: ReadonlyArray<PlannedFile>;
  readonly excluded: ReadonlyMap<string, ShareExclusionReason>;
}

export interface SelectionOptions {
  readonly guard: SensitivePathGuard;
  readonly identity: ScanIdentity;
  readonly scanLimits?: ScanLimits;
  readonly limits?: BundleLimits;
  /** Entries and bytes the freeze will add to the picked files (rendered pages, generated views). */
  readonly generated?: { readonly entries: number; readonly bytes: number };
  /** Test seam: runs once a file is open and checked, before its first byte is read. */
  readonly onOpened?: (sourcePath: string) => Promise<void>;
}

const errnoOf = (cause: unknown) => (cause as NodeJS.ErrnoException | null)?.code;
const byCodeUnit = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0);

const outsideProject = (raw: string) =>
  new SelectionRefusal("outside_project", "Only files inside the project can be shared.", raw);

/** The segments of a picked path, or a refusal for one that is absolute or climbs out. `.` is the project's top. */
const segmentsOf = (raw: string): ReadonlyArray<string> => {
  if (raw.includes("\0") || raw.includes("\\")) throw outsideProject(raw);
  if (raw.startsWith("/") || /^[A-Za-z]:/.test(raw)) throw outsideProject(raw);
  const trimmed = raw.endsWith("/") ? raw.slice(0, -1) : raw;
  if (trimmed === "" || trimmed === ".") return [];
  const parts = trimmed.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) throw outsideProject(raw);
  return parts;
};

type Located =
  | { readonly kind: "entry"; readonly stat: NodeFS.BigIntStats }
  /** The path is a link, or is reached through one. */
  | { readonly kind: "link" }
  | { readonly kind: "missing" };

/** Looks at every component of a picked path with `lstat`, so no link is followed on the way. */
const locate = async (root: string, parts: ReadonlyArray<string>): Promise<Located> => {
  let current = root;
  let stat = await NodeFSP.lstat(current, { bigint: true });
  for (const part of parts) {
    if (!stat.isDirectory()) return { kind: "missing" };
    current = NodePath.join(current, part);
    try {
      stat = await NodeFSP.lstat(current, { bigint: true });
    } catch {
      return { kind: "missing" };
    }
    if (stat.isSymbolicLink()) return { kind: "link" };
  }
  return { kind: "entry", stat };
};

/** The folder the bundle's paths are relative to: a single picked folder, or what all picks share. */
const baseOf = (
  picks: ReadonlyArray<{ readonly parts: ReadonlyArray<string>; readonly folder: boolean }>,
): string => {
  if (picks.length === 0) return "";
  if (picks.length === 1 && picks[0]!.folder) return picks[0]!.parts.join("/");
  const parents = picks.map((pick) => pick.parts.slice(0, -1));
  let shared = parents[0]!;
  for (const parent of parents) {
    let length = 0;
    while (length < shared.length && length < parent.length && shared[length] === parent[length])
      length += 1;
    shared = shared.slice(0, length);
  }
  return shared.join("/");
};

/**
 * Walks the picked paths and decides, for each path found, whether it would
 * travel. Nothing is opened and nothing is written.
 */
export async function planSelection(
  projectRoot: string,
  items: ReadonlyArray<ShareSelectionItem>,
  choices: ShareSelectionChoices,
  options: SelectionOptions,
): Promise<SelectionPlan> {
  let root: string;
  try {
    root = await realpathNative(projectRoot);
    if (!(await NodeFSP.lstat(root)).isDirectory()) throw new Error("not a folder");
  } catch {
    throw new SelectionRefusal("not_found", "That project's folder is not on this machine.");
  }
  const limits = options.limits ?? SHARE_BUNDLE_LIMITS;
  const addBack = new Set(choices.addBack);
  const removed = new Set(choices.remove);

  const picks: Array<{
    readonly parts: ReadonlyArray<string>;
    readonly rel: string;
    readonly located: Located;
    readonly folder: boolean;
  }> = [];
  const seen = new Set<string>();
  for (const item of items) {
    if (item.kind !== "path") continue;
    const parts = segmentsOf(item.relativePath);
    const rel = parts.join("/");
    if (seen.has(rel)) continue;
    seen.add(rel);
    const located = await locate(root, parts);
    if (located.kind === "missing")
      throw new SelectionRefusal(
        "not_found",
        `${item.relativePath} is not in the project.`,
        item.relativePath,
      );
    picks.push({
      parts,
      rel,
      located,
      folder: located.kind === "entry" && located.stat.isDirectory(),
    });
  }
  const base = baseOf(picks);
  const bundlePathOf = (rel: string) => (base === "" ? rel : rel.slice(base.length + 1));

  const excluded = new Map<string, ShareExclusionReason>();
  const files = new Map<string, PlannedFile>();
  const visited = new Set<string>();
  const exclude = (rel: string, reason: ShareExclusionReason) => {
    const path = rel === "" ? "." : rel;
    if (!excluded.has(path)) excluded.set(path, reason);
  };
  const denied = (absolute: string, folded: string) =>
    options.guard.isDenied(absolute, "read") ||
    options.guard.isDenied(NodePath.join(root, folded), "read");

  /** The rule a picked path meets: every folder above it counts, and its own name as a pick. */
  const pickedExclusion = (folded: string, kind: "file" | "folder") => {
    const parts = folded.split("/");
    for (const part of parts.slice(0, -1)) {
      const reason = nameExclusion(part, "folder");
      if (reason !== null) return reason;
    }
    return nameExclusion(parts.at(-1)!, kind, true);
  };

  // Explicit file picks can skip the walk of their parents. The guard checks
  // every ancestor of the resolved directory, including aliases of protected roots.
  const statCache: IdentityStatCache = new Map();
  const consider = async (
    rel: string,
    absolute: string,
    stat: NodeFS.BigIntStats,
    picked: boolean,
  ): Promise<void> => {
    if (visited.has(rel)) return;
    visited.add(rel);
    if (visited.size > MAX_VISITED) throw limitRefusal({ entries: Infinity, bytes: 0 }, limits)!;
    if (stat.isSymbolicLink()) return exclude(rel, "link");
    if (!stat.isDirectory() && !stat.isFile()) return exclude(rel, "special-file");
    const kind = stat.isDirectory() ? "folder" : "file";
    if (rel !== "") {
      const name = rel.slice(rel.lastIndexOf("/") + 1);
      const folded = foldPath(rel);
      if (!shareBundlePath(name).ok) return exclude(rel, "unsafe-name");
      if (isSecretName(rel, kind)) return exclude(rel, "secret-name");
      if (denied(absolute, folded)) return exclude(rel, "protected");
      if (removed.has(rel)) return exclude(rel, "removed");
      if (!addBack.has(rel)) {
        const reason = picked ? pickedExclusion(folded, kind) : nameExclusion(foldPath(name), kind);
        if (reason !== null) return exclude(rel, reason);
      }
    }
    if (
      (rel === "" && options.guard.isDenied(root, "read")) ||
      ((kind === "folder" || picked) &&
        (await options.guard.matchesProtectedIdentity(
          kind === "folder" ? absolute : NodePath.dirname(absolute),
          statCache,
          "read",
        )))
    )
      return exclude(rel, "protected");
    if (kind === "file") {
      if (stat.nlink > 1n) return exclude(rel, "hard-link");
      const path = bundlePathOf(rel);
      if (!shareBundlePath(path).ok) return exclude(rel, "unsafe-name");
      files.set(rel, { path, sourcePath: rel, absolute, identity: identityOf(stat) });
      const over = limitRefusal({ entries: files.size, bytes: 0 }, limits);
      if (over !== null) throw over;
      return;
    }
    const located = await locate(root, rel === "" ? [] : rel.split("/"));
    if (located.kind !== "entry" || located.stat.dev !== stat.dev || located.stat.ino !== stat.ino)
      throw new SelectionRefusal("changed", "A selected folder changed. Preview again.", rel);
    let names: Array<string>;
    try {
      names = await NodeFSP.readdir(absolute);
    } catch {
      return exclude(rel, "unreadable");
    }
    for (const name of names.toSorted(byCodeUnit)) {
      const childRel = rel === "" ? name : `${rel}/${name}`;
      const child = NodePath.join(absolute, name);
      let childStat: NodeFS.BigIntStats;
      try {
        childStat = await NodeFSP.lstat(child, { bigint: true });
      } catch {
        exclude(childRel, "unreadable");
        continue;
      }
      await consider(childRel, child, childStat, seen.has(childRel));
    }
  };

  for (const pick of picks) {
    if (pick.located.kind === "link") exclude(pick.rel, "link");
    else if (pick.located.kind === "entry")
      await consider(pick.rel, NodePath.join(root, ...pick.parts), pick.located.stat, true);
  }

  const sorted = [...files.values()].toSorted((left, right) => byCodeUnit(left.path, right.path));
  const reserved = sorted.find((file) => occupiesShareManifestPath(file.path));
  if (reserved !== undefined)
    throw new SelectionRefusal(
      "reserved_name",
      `${SHARE_BUNDLE_MANIFEST_NAME} is the name of a bundle's own manifest. Rename or remove ${reserved.sourcePath} to share this selection.`,
      reserved.sourcePath,
    );
  const generated = options.generated ?? { entries: 0, bytes: 0 };
  const over = limitRefusal(
    {
      entries: sorted.length + generated.entries,
      bytes: sorted.reduce((total, file) => total + file.identity.size, generated.bytes),
    },
    limits,
  );
  if (over !== null) throw over;
  return { root, base, files: sorted, excluded };
}

/** Where a freeze puts the bytes of one file as they are read. */
export interface FileSink<Stored> {
  /** `chunk` is only valid until the returned promise settles. */
  readonly write: (chunk: Uint8Array) => Promise<void>;
  readonly commit: () => Promise<Stored>;
  readonly discard: () => Promise<void>;
}

export interface FileReading<Stored> {
  readonly file: PlannedFile;
  /** `included`, or why the read left the file out after all. */
  readonly outcome: "included" | "token" | "protected" | "unreadable";
  readonly scan: FileScanResult | null;
  readonly sha256: string | null;
  /** What the sink kept, for an included file read into one. */
  readonly stored: Stored | null;
}

const changed = (file: PlannedFile) =>
  new SelectionRefusal(
    "changed",
    `${file.sourcePath} changed while it was read. Wait until nothing is writing to it, then preview again.`,
    file.sourcePath,
  );

const readOne = async <Stored extends { readonly sha256: string }>(
  file: PlannedFile,
  context: {
    readonly root: string;
    readonly options: SelectionOptions;
    readonly budget: ScanBudget;
    readonly includeFlagged: ReadonlySet<string>;
    readonly buffer: Buffer;
    readonly openSink: ((file: PlannedFile) => Promise<FileSink<Stored>>) | undefined;
  },
): Promise<FileReading<Stored>> => {
  const left = (outcome: "token" | "protected" | "unreadable", scan: FileScanResult | null) => ({
    file,
    outcome,
    scan,
    sha256: null,
    stored: null,
  });
  // O_NOFOLLOW covers the leaf only. A moved directory can be replaced with
  // a link to its new location while the file itself retains its identity.
  const verifyPath = async () => {
    const current = await locate(context.root, file.sourcePath.split("/"));
    if (current.kind !== "entry" || !sameIdentity(identityOf(current.stat), file.identity))
      throw changed(file);
  };
  await verifyPath();
  let handle: NodeFSP.FileHandle;
  try {
    handle = await NodeFSP.open(
      file.absolute,
      NodeFS.constants.O_RDONLY |
        (NodeFS.constants.O_NOFOLLOW ?? 0) |
        // Should a pipe take the file's place after the walk, the open still returns.
        (NodeFS.constants.O_NONBLOCK ?? 0),
    );
  } catch (cause) {
    const code = errnoOf(cause);
    if (code === "EACCES" || code === "EPERM") return left("unreadable", null);
    // Gone, a link now, or no longer a file: not what the walk saw.
    throw changed(file);
  }
  let sink: FileSink<Stored> | null = null;
  try {
    const before = await handle.stat({ bigint: true });
    // Also true when a folder above was swapped for a link: the descriptor is another file.
    if (!before.isFile() || !sameIdentity(identityOf(before), file.identity)) throw changed(file);
    if (await context.options.guard.isProtectedFileIdentity(before)) return left("protected", null);
    await context.options.onOpened?.(file.sourcePath);
    const size = file.identity.size;
    const scan = new FileScan(
      size,
      context.budget,
      context.options.identity,
      context.options.scanLimits ?? DEFAULT_SCAN_LIMITS,
    );
    sink = context.openSink === undefined ? null : await context.openSink(file);
    let position = 0;
    // Bind even binary and unscanned tails to the confirmation. A same-size
    // rewrite can fall inside one filesystem timestamp tick.
    const hash = sink === null ? NodeCrypto.createHash("sha256") : null;
    while (position < size) {
      const { bytesRead } = await handle.read(context.buffer, 0, context.buffer.length, position);
      if (bytesRead === 0) break;
      if (position + bytesRead > size) throw changed(file);
      const chunk = context.buffer.subarray(0, bytesRead);
      hash?.update(chunk);
      scan.push(chunk);
      await sink?.write(chunk);
      position += bytesRead;
    }
    const after = await handle.stat({ bigint: true });
    const short = position !== size;
    if (short || !sameIdentity(identityOf(after), file.identity)) throw changed(file);
    await verifyPath();
    const result = await scan.finishFile();
    const token = result.findings.some((finding) => finding.finding === "token");
    if (token && !context.includeFlagged.has(file.sourcePath)) {
      await sink?.discard();
      sink = null;
      return left("token", result);
    }
    const stored = sink === null ? null : await sink.commit();
    sink = null;
    return {
      file,
      outcome: "included",
      sha256: stored?.sha256 ?? hash!.digest("hex"),
      scan: result,
      stored,
    };
  } finally {
    await sink?.discard().catch(() => undefined);
    await handle.close().catch(() => undefined);
  }
};

/**
 * Opens every planned file once, in bundle-path order, and scans what it
 * reads. With `openSink` the whole file is read and the same bytes go to the
 * sink. Preview hashes the same stream without writing it. A file that is no
 * longer the one the walk saw, or that changes during the read, refuses the
 * whole selection.
 */
export async function readSelection<Stored extends { readonly sha256: string } = never>(
  plan: SelectionPlan,
  choices: ShareSelectionChoices,
  options: SelectionOptions,
  openSink?: (file: PlannedFile) => Promise<FileSink<Stored>>,
): Promise<ReadonlyArray<FileReading<Stored>>> {
  const context = {
    root: plan.root,
    options,
    budget: newScanBudget(options.scanLimits ?? DEFAULT_SCAN_LIMITS),
    includeFlagged: new Set(choices.includeFlagged),
    buffer: Buffer.allocUnsafe(READ_BUFFER_BYTES),
    openSink,
  };
  const readings: Array<FileReading<Stored>> = [];
  // One at a time: the scan budget is spent in path order, the same in a preview and a freeze.
  for (const file of plan.files) readings.push(await readOne(file, context));
  return readings;
}

/**
 * The preview of a plan as read, and its digest. The digest covers the
 * request, every included file's identity on disk, and every exclusion and
 * finding, so a freeze that sees anything else does not match it.
 */
export function assemblePreview<Stored>(input: {
  readonly projectId: string;
  readonly items: ReadonlyArray<ShareSelectionItem>;
  readonly choices: ShareSelectionChoices;
  readonly plan: SelectionPlan;
  readonly readings: ReadonlyArray<FileReading<Stored>>;
  readonly pages: ReadonlyArray<SharePreviewPage>;
}): SharePreview {
  const { plan, readings, pages } = input;
  const excludedByPath = new Map(plan.excluded);
  const findings: Array<SharePreviewFinding> = [];
  const scan = { checked: 0, partlyChecked: 0, notCheckedBinary: 0, notCheckedBudget: 0 };
  const included = readings.filter((reading) => reading.outcome === "included");
  for (const reading of readings) {
    if (reading.outcome !== "included")
      excludedByPath.set(reading.file.sourcePath, reading.outcome);
    if (reading.scan === null) continue;
    for (const finding of reading.scan.findings)
      findings.push({
        path: reading.file.sourcePath,
        finding: finding.finding,
        detail: finding.detail,
        scan: reading.scan.state,
        included: reading.outcome === "included",
      });
    if (reading.outcome !== "included") continue;
    if (reading.scan.state === "checked") scan.checked += 1;
    else if (reading.scan.state === "partly-checked") scan.partlyChecked += 1;
    else if (reading.scan.state === "not-checked-binary") scan.notCheckedBinary += 1;
    else scan.notCheckedBudget += 1;
  }
  const excluded: Array<SharePreviewExcluded> = [...excludedByPath]
    .map(([path, reason]) => ({ path, reason, override: overrideOf(reason) }))
    .toSorted((left, right) => byCodeUnit(left.path, right.path));
  const files = included.map((reading) => ({
    path: reading.file.path,
    sourcePath: reading.file.sourcePath,
    size: reading.file.identity.size,
    type: shareEntryTypeOf(reading.file.path),
    // An included file was opened and scanned.
    scan: reading.scan!.state,
  }));
  const sortedChoices = {
    addBack: input.choices.addBack.toSorted(byCodeUnit),
    remove: input.choices.remove.toSorted(byCodeUnit),
    includeFlagged: input.choices.includeFlagged.toSorted(byCodeUnit),
  };
  const digest = NodeCrypto.createHash("sha256")
    .update(
      JSON.stringify([
        "persi-share-preview-v1",
        input.projectId,
        plan.base,
        input.items,
        sortedChoices,
        included.map((reading) => [
          reading.file.path,
          reading.file.sourcePath,
          reading.file.identity,
          reading.sha256,
          reading.scan!.state,
        ]),
        pages.map((page) => [page.threadId, page.attachmentId, page.size]),
        excluded.map((entry) => [entry.path, entry.reason]),
        findings.map((entry) => [entry.path, entry.finding, entry.detail, entry.scan]),
      ]),
    )
    .digest("hex");
  return {
    digest,
    base: plan.base,
    files,
    pages: [...pages],
    excluded,
    findings,
    scan,
    count: files.length + pages.length,
    totalBytes:
      files.reduce((total, file) => total + file.size, 0) +
      pages.reduce((total, page) => total + page.size, 0),
    conflict: shareBundlePathConflict(files.map((file) => file.path)),
  };
}
