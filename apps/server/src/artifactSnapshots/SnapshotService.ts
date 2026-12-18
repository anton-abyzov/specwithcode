// @effect-diagnostics nodeBuiltinImport:off -- the project copy is written create-only with open flags FileSystem lacks.
/**
 * Artifact snapshots (1747 AC-02, AC-07): freezing a page or sheet into the
 * store, and copying one back into a project as an ordinary file.
 */
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import {
  ARTIFACT_SNAPSHOT_LIMITS,
  ARTIFACT_SNAPSHOT_MAX_TITLE_LENGTH,
  type ArtifactSnapshotCopyToProjectInput,
  type ArtifactSnapshotCopyToProjectResult,
  type ArtifactSnapshotCreateInput,
  ArtifactSnapshotError,
  type ArtifactSnapshotErrorCode,
  type ArtifactSnapshotId,
  type ArtifactSnapshotIdInput,
  type ArtifactSnapshotKind,
  type ArtifactSnapshotList,
  type ArtifactSnapshotManifest,
  type ProjectId,
} from "@specweave-studio/contracts";
import {
  exportSheetToStandaloneHtml,
  OFFICE_ARTIFACTS_DIR,
  parseSheetDocument,
  SHEET_ARTIFACT_SUFFIX,
} from "@specweave-studio/shared/officeSheet";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { resolveAttachmentRelativePath } from "../attachmentPaths.ts";
import {
  parseAttachmentFileExtension,
  parseThreadSegmentFromAttachmentId,
  toSafeThreadAttachmentSegment,
} from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import * as HtmlRender from "../htmlRender/HtmlRender.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import { forgetOfficeScans } from "../project/ProjectLibrary.ts";
import * as WorkspaceFileSystem from "../workspace/WorkspaceFileSystem.ts";
import type { WorkspacePathOutsideRootError } from "../workspace/WorkspacePaths.ts";
import * as SnapshotStore from "./SnapshotStore.ts";

const MAX_PAGE_BYTES = ARTIFACT_SNAPSHOT_LIMITS.maxPageBytes;
/** Name clashes tried before a copy gives up: `page.html`, `page-2.html` ... */
const MAX_COPY_NAME_ATTEMPTS = 100;

const refuse = (code: ArtifactSnapshotErrorCode, message: string) =>
  new ArtifactSnapshotError({ code, message });

const tooLarge = () =>
  refuse("too_large", `A snapshot is at most ${MAX_PAGE_BYTES / (1024 * 1024)} MiB.`);

/**
 * Replaces every occurrence of a home folder path with `~`, where the path
 * ends at a separator, a quote or markup, so `/Users/ann` never rewrites
 * `/Users/anna`. A Windows path is also matched with the backslashes a
 * JavaScript string escapes.
 */
export const replaceHomePaths = (
  html: string,
  homeDirs: ReadonlyArray<string>,
): { readonly html: string; readonly replaced: number } => {
  const spellings = new Set<string>();
  for (const home of homeDirs) {
    const trimmed = home.replace(/[\\/]+$/, "");
    // A root or drive alone would rewrite every absolute path.
    if (trimmed.length < 3) continue;
    spellings.add(trimmed);
    const forward = trimmed.replaceAll("\\", "/");
    spellings.add(forward);
    spellings.add(encodeURI(forward));
    spellings.add(encodeURI(trimmed));
    spellings.add(encodeURIComponent(trimmed));
    spellings.add(encodeURIComponent(forward));
    if (trimmed.includes("\\")) spellings.add(trimmed.replaceAll("\\", "\\\\"));
  }
  let replaced = 0;
  let result = html;
  // Longest first, so an escaped spelling is not cut by its shorter form.
  for (const spelling of [...spellings].toSorted((a, b) => b.length - a.length)) {
    const escaped = spelling.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const flags = /^[a-z](?:%3a|:)/i.test(spelling) || /%2f/i.test(spelling) ? "gi" : "g";
    result = result.replace(new RegExp(`${escaped}(?![A-Za-z0-9._-])`, flags), () => {
      replaced += 1;
      return "~";
    });
  }
  return { html: result, replaced };
};

// A URL in a loading attribute, a CSS url() or @import, or any quoted absolute
// http(s) URL a script could use; XML namespace names are identifiers, not requests.
const NETWORK_REFERENCE = new RegExp(
  String.raw`(?<!xmlns(?::[\w-]+)?\s*=\s*)` +
    String.raw`(?:\b(?:src|href|srcset|poster|data|action|formaction|background|ping)\s*=\s*["']?\s*(?:https?:)?\/\/` +
    String.raw`|url\(\s*["']?\s*(?:https?:)?\/\/` +
    String.raw`|@import\s+["'](?:https?:)?\/\/` +
    String.raw`|["'\x60]https?:\/\/)` +
    String.raw`(?!www\.w3\.org\/)[^\s"'\x60()<>]+`,
  "gi",
);

/** How many URLs the page still names that a browser would load or follow. */
export const countNetworkReferences = (html: string): number =>
  Array.from(html.matchAll(NETWORK_REFERENCE)).length;

/** A lower-case file name from a title, for the copy written into a project. */
const slugOf = (title: string) =>
  title
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "") || "page";

const cleanTitle = (title: string | undefined, fallback: string) =>
  (title?.trim() || fallback).slice(0, ARTIFACT_SNAPSHOT_MAX_TITLE_LENGTH);

/** The project-relative path as given, or null for an absolute path or one that climbs out. */
const projectRelativePath = (raw: string): string | null => {
  const relative = raw.trim();
  if (relative.length === 0 || relative.includes("\0")) return null;
  if (relative.startsWith("/") || relative.startsWith("\\") || /^[A-Za-z]:/.test(relative)) {
    return null;
  }
  if (relative.split(/[\\/]/).some((part) => part === "..")) return null;
  return relative;
};

const kindOfPath = (relative: string): ArtifactSnapshotKind | null => {
  const lower = relative.toLowerCase();
  if (lower.endsWith(SHEET_ARTIFACT_SUFFIX)) return "sheet";
  if (lower.endsWith(".html") || lower.endsWith(".htm")) return "page";
  return null;
};

const errnoOf = (cause: unknown) => (cause as NodeJS.ErrnoException | null)?.code;

const fileReadRefusal = (
  error: WorkspaceFileSystem.WorkspaceFileSystemError | WorkspacePathOutsideRootError,
) => {
  switch (error._tag) {
    case "WorkspacePathOutsideRootError":
    case "WorkspaceFilePathEscapeError":
      return refuse("outside_project", "Only a file inside the project can be kept as a snapshot.");
    case "WorkspacePathNotFileError":
      return refuse("not_found", "That path is not a file in the project.");
    case "WorkspaceBinaryFileError":
      return refuse("invalid", "That file is not text, so it cannot be a snapshot.");
    case "WorkspaceFileSystemOperationError":
      if (error.reason === "protected") {
        return refuse("protected", "Persi keeps that file away from snapshots.");
      }
      return errnoOf(error.cause) === "ENOENT" || errnoOf(error.cause) === "ENOTDIR"
        ? refuse("not_found", "That file is not in the project.")
        : refuse("failed", "That file could not be read.");
  }
};

const prepareRefusal = (error: HtmlRender.HtmlRenderPrepareError) => {
  switch (error._tag) {
    case "HtmlRenderPageTooLargeError":
    case "HtmlRenderImageTooLargeError":
      return tooLarge();
    case "HtmlRenderImagesNotFoundError":
    case "HtmlRenderLibraryError":
      return refuse("invalid", error.message);
  }
};

/**
 * Ends the snapshot's share link before its folder is removed (AC-02). Share
 * links do not exist yet, so there is nothing to end.
 */
const endShareLinkBeforeDelete = (
  _id: ArtifactSnapshotId,
): Effect.Effect<void, ArtifactSnapshotError> => Effect.void;

/** A folder of the project that is a real directory, not a link, made when missing. */
const plainFolder = async (realRoot: string, relative: string): Promise<string | null> => {
  let current = realRoot;
  for (const part of relative.split("/")) {
    current = NodePath.join(current, part);
    await NodeFSP.mkdir(current, { mode: 0o755 }).catch((cause: unknown) => {
      if (errnoOf(cause) !== "EEXIST") throw cause;
    });
    const stat = await NodeFSP.lstat(current);
    if (stat.isSymbolicLink() || !stat.isDirectory()) return null;
  }
  // No link in between, and nothing swapped since: the folder is where the root says.
  return (await NodeFSP.realpath(current)) === current ? current : null;
};

/**
 * Writes `bytes` under a new name in `folder`: the slug, then `-2`, `-3` and
 * so on. Opened create-only and without following a link, so an existing
 * file, or a link put in its place, is never written through.
 */
const writeNewFile = async (folder: string, slug: string, bytes: Uint8Array): Promise<string> => {
  const flags =
    NodeFS.constants.O_WRONLY |
    NodeFS.constants.O_CREAT |
    NodeFS.constants.O_EXCL |
    (NodeFS.constants.O_NOFOLLOW ?? 0);
  for (let attempt = 1; attempt <= MAX_COPY_NAME_ATTEMPTS; attempt++) {
    const name = attempt === 1 ? `${slug}.html` : `${slug}-${attempt}.html`;
    const target = NodePath.join(folder, name);
    const handle = await NodeFSP.open(target, flags, 0o644).catch((cause: unknown) => {
      if (errnoOf(cause) === "EEXIST") return null;
      throw cause;
    });
    if (handle === null) continue;
    try {
      await handle.writeFile(bytes);
    } catch (cause) {
      await handle.close().catch(() => undefined);
      await NodeFSP.unlink(target).catch(() => undefined);
      throw cause;
    }
    await handle.close();
    return name;
  }
  throw Object.assign(new Error("Every candidate name is taken."), { code: "EEXIST" });
};

const isSnapshotError = Schema.is(ArtifactSnapshotError);
export const readHtmlRender = (attachmentsDir: string, threadId: string, attachmentId: string) =>
  Effect.gen(function* () {
    const segment = toSafeThreadAttachmentSegment(threadId);
    const filePath =
      segment !== null &&
      parseThreadSegmentFromAttachmentId(attachmentId) === segment &&
      parseAttachmentFileExtension(attachmentId) === "html"
        ? resolveAttachmentRelativePath({
            attachmentsDir,
            relativePath: `${attachmentId}.html`,
          })
        : null;
    if (filePath === null) {
      return yield* refuse("not_found", "That page is not in this thread.");
    }
    return yield* Effect.tryPromise({
      try: async () => {
        const file = await NodeFSP.open(
          filePath,
          NodeFS.constants.O_RDONLY |
            (NodeFS.constants.O_NOFOLLOW ?? 0) |
            (NodeFS.constants.O_NONBLOCK ?? 0),
        );
        try {
          const before = await file.stat({ bigint: true });
          if (!before.isFile() || before.nlink !== 1n)
            throw refuse("not_found", "That page is no longer kept.");
          if (before.size > MAX_PAGE_BYTES) throw tooLarge();
          const buffer = Buffer.alloc(Number(before.size));
          let offset = 0;
          while (offset < buffer.length) {
            const { bytesRead } = await file.read(buffer, offset, buffer.length - offset);
            if (!bytesRead) break;
            offset += bytesRead;
          }
          const after = await file.stat({ bigint: true });
          if (
            offset !== buffer.length ||
            before.ctimeNs !== after.ctimeNs ||
            before.mtimeNs !== after.mtimeNs ||
            before.size !== after.size
          )
            throw refuse("failed", "That page changed while being read.");
          return buffer.toString("utf8");
        } finally {
          await file.close();
        }
      },
      catch: (cause) =>
        isSnapshotError(cause) ? cause : refuse("not_found", "That page is no longer kept."),
    });
  });

export const freezePage = (html: string, homeDirs: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const scrubbed = replaceHomePaths(html, homeDirs);
    const page = new TextEncoder().encode(scrubbed.html);
    if (page.byteLength > MAX_PAGE_BYTES) return yield* tooLarge();
    return { page, scrubbed };
  });

export class SnapshotService extends Context.Service<
  SnapshotService,
  {
    readonly create: (
      input: ArtifactSnapshotCreateInput,
    ) => Effect.Effect<ArtifactSnapshotManifest, ArtifactSnapshotError>;
    readonly list: Effect.Effect<ArtifactSnapshotList, ArtifactSnapshotError>;
    /** The manifest of a snapshot whose stored page still matches its hash. */
    readonly read: (
      input: ArtifactSnapshotIdInput,
    ) => Effect.Effect<
      { readonly manifest: ArtifactSnapshotManifest; readonly excerpt: string },
      ArtifactSnapshotError
    >;
    readonly delete: (
      input: ArtifactSnapshotIdInput,
    ) => Effect.Effect<{ readonly id: ArtifactSnapshotId }, ArtifactSnapshotError>;
    /** Writes the page into the project's artifacts folder as a new file; the snapshot is unchanged. */
    readonly copyToProject: (
      input: ArtifactSnapshotCopyToProjectInput,
    ) => Effect.Effect<ArtifactSnapshotCopyToProjectResult, ArtifactSnapshotError>;
  }
>()("specweave-studio/artifactSnapshots/SnapshotService") {}

export const make = (options: { readonly homeDirs: ReadonlyArray<string> }) =>
  Effect.gen(function* () {
    const store = yield* SnapshotStore.SnapshotStore;
    const config = yield* ServerConfig.ServerConfig;
    const workspaceFiles = yield* WorkspaceFileSystem.WorkspaceFileSystem;
    const htmlRender = yield* HtmlRender.HtmlRender;
    const projects = yield* ProjectStore.ProjectStoreV2;

    const projectRoot = (projectId: ProjectId) =>
      projects.get(projectId).pipe(
        Effect.mapError(() => refuse("failed", "The project list could not be read.")),
        Effect.flatMap((row) =>
          Option.isSome(row) && row.value.deletedAt === null && row.value.workspaceRoot !== null
            ? Effect.succeed(row.value.workspaceRoot)
            : Effect.fail(refuse("not_found", "That project is not on this machine.")),
        ),
      );

    const readProjectFile = (projectId: ProjectId, rawPath: string) =>
      Effect.gen(function* () {
        const relativePath = projectRelativePath(rawPath);
        if (relativePath === null) {
          return yield* refuse(
            "outside_project",
            "Only a file inside the project can be kept as a snapshot.",
          );
        }
        const kind = kindOfPath(relativePath);
        if (kind === null) {
          return yield* refuse(
            "invalid",
            "Only .html, .htm and .sheet.json files can be kept as snapshots.",
          );
        }
        const cwd = yield* projectRoot(projectId);
        const file = yield* workspaceFiles
          .readFile({ cwd, relativePath }, kind === "page" ? "snapshot-html" : undefined)
          .pipe(Effect.mapError(fileReadRefusal));
        // The reader stops at its own limit for a project file; a part of a page is never kept.
        if (file.truncated) {
          return yield* refuse(
            "too_large",
            `${relativePath} is larger than Persi reads from a project file.`,
          );
        }
        if (kind === "sheet") {
          const parsed = parseSheetDocument(file.contents.replace(/^﻿+/, ""));
          if (!parsed.ok) {
            return yield* refuse(
              "invalid",
              `${relativePath} is not a valid sheet: ${parsed.error}`,
            );
          }
          return { kind, relativePath, html: exportSheetToStandaloneHtml(parsed.document) };
        }
        const readImage: HtmlRender.ProjectImageReader = (absolute, probe) => {
          if (!NodePath.isAbsolute(absolute)) return Effect.succeed(undefined);
          const image = projectRelativePath(NodePath.relative(cwd, absolute));
          if (!image) return Effect.succeed(undefined);
          return workspaceFiles
            .readFile(
              { cwd, relativePath: image, ...(probe ? { maxBytes: 1 } : {}) },
              "snapshot-image",
            )
            .pipe(
              Effect.map((result) =>
                !probe && result.truncated
                  ? undefined
                  : {
                      size: result.byteLength,
                      bytes: Buffer.from(result.contents, "base64"),
                    },
              ),
              Effect.orElseSucceed(() => undefined),
            );
        };
        const html = yield* htmlRender
          .prepare(file.contents, readImage)
          .pipe(Effect.mapError(prepareRefusal));
        return { kind, relativePath, html };
      });

    const create = Effect.fn("SnapshotService.create")(function* (
      input: ArtifactSnapshotCreateInput,
    ) {
      const source = input.source;
      const frozen =
        source.kind === "html-render"
          ? {
              kind: "page" as const,
              html: yield* readHtmlRender(
                config.attachmentsDir,
                source.threadId,
                source.attachmentId,
              ),
              title: cleanTitle(input.title, "Page"),
              source: { threadId: source.threadId },
            }
          : yield* readProjectFile(source.projectId, source.path).pipe(
              Effect.map((read) => ({
                kind: read.kind,
                html: read.html,
                title: cleanTitle(
                  input.title,
                  NodePath.posix.basename(read.relativePath.replaceAll("\\", "/")),
                ),
                source: { projectId: source.projectId, path: read.relativePath },
              })),
            );
      const { page, scrubbed } = yield* freezePage(frozen.html, options.homeDirs);
      return yield* store.put(
        {
          kind: frozen.kind,
          title: frozen.title,
          source: frozen.source,
          origin: "own",
          networkReferences: countNetworkReferences(scrubbed.html),
          homePathsReplaced: scrubbed.replaced,
        },
        page,
      );
    });

    const remove = Effect.fn("SnapshotService.delete")(function* (input: ArtifactSnapshotIdInput) {
      yield* Effect.annotateCurrentSpan({ "artifact_snapshot.id": input.id });
      yield* endShareLinkBeforeDelete(input.id);
      yield* store.remove(input.id);
      return { id: input.id };
    });

    const copyToProject = Effect.fn("SnapshotService.copyToProject")(function* (
      input: ArtifactSnapshotCopyToProjectInput,
    ) {
      yield* Effect.annotateCurrentSpan({ "artifact_snapshot.id": input.id });
      const { manifest, page } = yield* store.read(input.id);
      const workspaceRoot = yield* projectRoot(input.projectId);
      const name = yield* Effect.tryPromise({
        try: async () => {
          const realRoot = await NodeFSP.realpath(NodePath.resolve(workspaceRoot));
          const folder = await plainFolder(realRoot, OFFICE_ARTIFACTS_DIR);
          if (folder === null) return null;
          return writeNewFile(folder, slugOf(manifest.title), page);
        },
        catch: (cause) =>
          errnoOf(cause) === "EEXIST"
            ? refuse("failed", "Too many files in the artifacts folder already have this name.")
            : refuse("failed", "The page could not be written into the project."),
      });
      if (name === null) {
        return yield* refuse(
          "outside_project",
          `${OFFICE_ARTIFACTS_DIR} in that project is a link or not a folder, so nothing was written.`,
        );
      }
      forgetOfficeScans();
      return {
        projectId: input.projectId,
        relativePath: `${OFFICE_ARTIFACTS_DIR}/${name}`,
        title: manifest.title,
        origin: manifest.origin,
      };
    });

    return SnapshotService.of({
      create,
      list: store.list.pipe(Effect.map((snapshots) => ({ snapshots }))),
      read: (input) =>
        store.read(input.id).pipe(
          Effect.map(({ manifest, page }) => ({
            manifest,
            excerpt: new TextDecoder().decode(page.subarray(0, 256 * 1024), { stream: true }),
          })),
        ),
      delete: remove,
      copyToProject,
    });
  });

export const layer = Layer.effect(SnapshotService, make({ homeDirs: [NodeOS.homedir()] })).pipe(
  Layer.provide(SnapshotStore.layer),
);
