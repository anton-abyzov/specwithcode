// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as RcMap from "effect/RcMap";
import * as Schema from "effect/Schema";

import { FilesystemCreateDirectoryError, folderNameProblem } from "@specweave-studio/contracts";
import type {
  FilesystemBrowseInput,
  FilesystemBrowseResult,
  FilesystemCreateDirectoryInput,
  FilesystemCreateDirectoryResult,
  ProjectEntry,
  ProjectListEntriesInput,
  ProjectListEntriesResult,
  ProjectSearchContentsInput,
  ProjectSearchContentsResult,
  ProjectSearchEntriesInput,
  ProjectSearchEntriesResult,
} from "@specweave-studio/contracts";
import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import { isExplicitRelativePath, isWindowsAbsolutePath } from "@specweave-studio/shared/path";
import { normalizeSearchQuery } from "@specweave-studio/shared/searchRanking";

import { expandHomePathWith } from "../pathExpansion.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as WorkspacePaths from "./WorkspacePaths.ts";
import * as WorkspaceSearchIndex from "./WorkspaceSearchIndex.ts";
import * as WorkspaceSensitivePaths from "./WorkspaceSensitivePaths.ts";

export class WorkspaceEntriesWindowsPathUnsupportedError extends Schema.TaggedError<WorkspaceEntriesWindowsPathUnsupportedError>()(
  "WorkspaceEntriesWindowsPathUnsupportedError",
  {
    cwd: Schema.optional(Schema.String),
    partialPath: Schema.String,
    platform: Schema.String,
  },
) {
  override get message(): string {
    const cwd = this.cwd ? ` from '${this.cwd}'` : "";
    return `Windows-style workspace path '${this.partialPath}' is not supported on '${this.platform}'${cwd}.`;
  }
}

export class WorkspaceEntriesCurrentProjectRequiredError extends Schema.TaggedError<WorkspaceEntriesCurrentProjectRequiredError>()(
  "WorkspaceEntriesCurrentProjectRequiredError",
  {
    partialPath: Schema.String,
  },
) {
  override get message(): string {
    return `A current project is required to browse relative workspace path '${this.partialPath}'.`;
  }
}

/** Says why a folder could not be listed, from the readdir error code. */
export function readDirectoryFailureMessage(folder: string, cause: unknown): string | undefined {
  const code = (cause as NodeJS.ErrnoException | undefined)?.code;
  switch (code) {
    case "ENOENT":
      return `The folder '${folder}' does not exist on this machine.`;
    case "ENOTDIR":
      return `'${folder}' is a file, not a folder.`;
    case "ELOOP":
      return `'${folder}' is a symbolic link that loops.`;
    default:
      return code === undefined ? undefined : `Could not read the folder '${folder}' (${code}).`;
  }
}

/** The folder (or a folder above it) does not exist: typed, so clients need not read the message. */
export function readDirectoryMissing(cause: unknown): boolean {
  return (cause as NodeJS.ErrnoException | undefined)?.code === "ENOENT";
}

export class WorkspaceEntriesReadDirectoryError extends Schema.TaggedError<WorkspaceEntriesReadDirectoryError>()(
  "WorkspaceEntriesReadDirectoryError",
  {
    cwd: Schema.optional(Schema.String),
    partialPath: Schema.String,
    parentPath: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    const cwd = this.cwd ? ` from '${this.cwd}'` : "";
    return `Failed to read workspace directory '${this.parentPath}' while browsing '${this.partialPath}'${cwd}.`;
  }
}

export const WorkspaceEntriesBrowseError = Schema.Union([
  WorkspaceEntriesWindowsPathUnsupportedError,
  WorkspaceEntriesCurrentProjectRequiredError,
  WorkspaceEntriesReadDirectoryError,
]);
export type WorkspaceEntriesBrowseError = typeof WorkspaceEntriesBrowseError.Type;

export const WorkspaceEntriesError = Schema.Union([
  WorkspaceEntriesReadDirectoryError,
  WorkspacePaths.WorkspaceRootNotExistsError,
  WorkspacePaths.WorkspaceRootCreateFailedError,
  WorkspacePaths.WorkspaceRootStatFailedError,
  WorkspacePaths.WorkspaceRootNotDirectoryError,
  WorkspaceSearchIndex.WorkspaceSearchIndexCreateFailed,
  WorkspaceSearchIndex.WorkspaceSearchIndexScanTimedOut,
  WorkspaceSearchIndex.WorkspaceSearchIndexSearchFailed,
]);
export type WorkspaceEntriesError = typeof WorkspaceEntriesError.Type;

export class WorkspaceEntries extends Context.Service<
  WorkspaceEntries,
  {
    readonly browse: (
      input: FilesystemBrowseInput,
    ) => Effect.Effect<FilesystemBrowseResult, WorkspaceEntriesBrowseError>;
    /** Makes one new folder inside an existing one. Never overwrites or makes parents. */
    readonly createDirectory: (
      input: FilesystemCreateDirectoryInput,
    ) => Effect.Effect<FilesystemCreateDirectoryResult, FilesystemCreateDirectoryError>;
    readonly list: (
      input: ProjectListEntriesInput,
    ) => Effect.Effect<ProjectListEntriesResult, WorkspaceEntriesError>;
    readonly search: (
      input: ProjectSearchEntriesInput,
    ) => Effect.Effect<ProjectSearchEntriesResult, WorkspaceEntriesError>;
    readonly searchContents: (
      input: ProjectSearchContentsInput,
    ) => Effect.Effect<ProjectSearchContentsResult, WorkspaceEntriesError>;
    readonly refresh: (cwd: string) => Effect.Effect<void>;
  }
>()("specweave-studio/workspace/WorkspaceEntries") {}

/** Folders past this count in one listing are not checked for a repository. */
const GIT_MARK_LIMIT = 200;
const GIT_MARK_BUDGET = "300 millis";

/**
 * Which of these folders hold a Git repository (a `.git` folder or worktree
 * file). Bounded in count and time so a slow mount never holds up the listing;
 * whatever was not answered in time stays unmarked.
 */
function markGitFolders(folders: ReadonlyArray<string>, found: Set<string>): Promise<unknown> {
  return Promise.all(
    folders.map((folder) =>
      NodeFSP.stat(`${folder}/.git`).then(
        () => void found.add(folder),
        () => undefined,
      ),
    ),
  );
}

/** Which of these links in `parent` lead to a folder. Broken links and links to files drop out. */
async function linkedFolders(parent: string, names: ReadonlyArray<string>): Promise<string[]> {
  const found = await Promise.all(
    names.map((name) =>
      NodeFSP.stat(`${parent}/${name}`).then(
        (info) => (info.isDirectory() ? name : null),
        () => null,
      ),
    ),
  );
  return found.filter((name): name is string => name !== null);
}

function createDirectoryFailure(folder: string, cause: unknown): FilesystemCreateDirectoryError {
  const code = (cause as NodeJS.ErrnoException | undefined)?.code;
  switch (code) {
    case "EEXIST":
      return new FilesystemCreateDirectoryError({
        failure: "exists",
        message: `'${folder}' already exists on this machine.`,
      });
    case "ENOENT":
      return new FilesystemCreateDirectoryError({
        failure: "parent_missing",
        message: `The folder that would hold '${folder}' does not exist on this machine.`,
      });
    case "ENOTDIR":
      return new FilesystemCreateDirectoryError({
        failure: "parent_missing",
        message: `'${folder}' would sit inside a file, not a folder, on this machine.`,
      });
    case "EACCES":
    case "EPERM":
    case "EROFS":
      return new FilesystemCreateDirectoryError({
        failure: "permission_denied",
        message: `This machine does not allow making '${folder}'.`,
      });
    default:
      return new FilesystemCreateDirectoryError({
        failure: "failed",
        message: `Could not make '${folder}' on this machine${code ? ` (${code})` : ""}.`,
      });
  }
}

const resolveBrowseTarget = Effect.fn("WorkspaceEntries.resolveBrowseTarget")(function* (
  input: FilesystemBrowseInput,
  path: Path.Path,
): Effect.fn.Return<string, WorkspaceEntriesBrowseError> {
  const platform = yield* HostProcessPlatform;
  if (platform !== "win32" && isWindowsAbsolutePath(input.partialPath)) {
    return yield* new WorkspaceEntriesWindowsPathUnsupportedError({
      cwd: input.cwd,
      partialPath: input.partialPath,
      platform,
    });
  }

  if (!isExplicitRelativePath(input.partialPath)) {
    return path.resolve(expandHomePathWith(input.partialPath, path));
  }

  if (!input.cwd) {
    return yield* new WorkspaceEntriesCurrentProjectRequiredError({
      partialPath: input.partialPath,
    });
  }
  return path.resolve(expandHomePathWith(input.cwd, path), input.partialPath);
});

const isSearchIndexSearchFailed = Schema.is(WorkspaceSearchIndex.WorkspaceSearchIndexSearchFailed);

/** @public Service construction is part of the canonical Effect module API. */
export const make = Effect.gen(function* () {
  const path = yield* Path.Path;
  const workspacePaths = yield* WorkspacePaths.WorkspacePaths;
  const workspaceSearchIndexes = yield* WorkspaceSearchIndex.WorkspaceSearchIndexMap;
  const vcsProcess = yield* VcsProcess.VcsProcess;
  const sensitivePaths = yield* WorkspaceSensitivePaths.sensitivePathGuard;

  const normalizeWorkspaceRoot = Effect.fn("WorkspaceEntries.normalizeWorkspaceRoot")(function* (
    cwd: string,
  ): Effect.fn.Return<string, WorkspaceEntriesError> {
    return yield* workspacePaths.normalizeWorkspaceRoot(cwd);
  });

  // A query that failed because the index's worker is gone (deadline missed or
  // crashed) drops the index, so the next one builds a fresh index on a fresh
  // worker instead of failing until it idles out. An error fff itself returns,
  // such as a bad pattern, leaves the healthy index cached.
  const withSearchIndex = <A, E, R>(indexKey: string, effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provide(workspaceSearchIndexes.get(indexKey)),
      Effect.tapError((error) =>
        isSearchIndexSearchFailed(error) && error.finderLost === true
          ? workspaceSearchIndexes.invalidate(indexKey)
          : Effect.void,
      ),
    );

  const refresh: WorkspaceEntries["Service"]["refresh"] = Effect.fn("WorkspaceEntries.refresh")(
    function* (cwd) {
      const normalizedCwd = yield* normalizeWorkspaceRoot(cwd).pipe(
        Effect.orElseSucceed(() => cwd),
      );
      for (const variant of WorkspaceSearchIndex.WORKSPACE_SEARCH_INDEX_VARIANTS) {
        const indexKey = WorkspaceSearchIndex.workspaceSearchIndexKey(normalizedCwd, variant);
        if (!(yield* RcMap.has(workspaceSearchIndexes.rcMap, indexKey))) {
          continue;
        }
        const recoverRefreshFailure = (
          cause:
            | WorkspaceSearchIndex.WorkspaceSearchIndexCreateFailed
            | WorkspaceSearchIndex.WorkspaceSearchIndexScanTimedOut
            | WorkspaceSearchIndex.WorkspaceSearchIndexRefreshFailed,
        ) =>
          Effect.gen(function* () {
            yield* Effect.logWarning("Failed to refresh workspace search index", {
              cwd,
              variant,
              cause,
            });
            yield* workspaceSearchIndexes.invalidate(indexKey);
          });
        yield* Effect.gen(function* () {
          const searchIndex = yield* WorkspaceSearchIndex.WorkspaceSearchIndex;
          yield* searchIndex.refresh();
        }).pipe(
          Effect.provide(workspaceSearchIndexes.get(indexKey)),
          Effect.catchTags({
            WorkspaceSearchIndexCreateFailed: recoverRefreshFailure,
            WorkspaceSearchIndexScanTimedOut: recoverRefreshFailure,
            WorkspaceSearchIndexRefreshFailed: recoverRefreshFailure,
          }),
        );
      }
    },
  );

  const browse: WorkspaceEntries["Service"]["browse"] = Effect.fn("WorkspaceEntries.browse")(
    function* (input) {
      const resolvedInputPath = yield* resolveBrowseTarget(input, path);
      const endsWithSeparator = /[\\/]$/.test(input.partialPath) || input.partialPath === "~";
      const parentPath = endsWithSeparator ? resolvedInputPath : path.dirname(resolvedInputPath);
      const prefix = endsWithSeparator ? "" : path.basename(resolvedInputPath);

      const dirents = yield* Effect.tryPromise({
        try: () => NodeFSP.readdir(parentPath, { withFileTypes: true }),
        catch: (cause) =>
          new WorkspaceEntriesReadDirectoryError({
            cwd: input.cwd,
            partialPath: input.partialPath,
            parentPath,
            cause,
          }),
      }).pipe(
        Effect.catchIf(
          (error) => {
            const code = (error.cause as NodeJS.ErrnoException | undefined)?.code;
            return code === "EACCES" || code === "EPERM";
          },
          () => Effect.succeed(null),
        ),
      );
      // Its folders cannot be listed, so say so instead of showing it empty.
      if (dirents === null) {
        return { parentPath, entries: [], homePath: NodeOS.homedir(), unreadable: true };
      }

      const showHidden = endsWithSeparator || prefix.startsWith(".");
      const lowerPrefix = prefix.toLowerCase();
      const entries: Array<{
        name: string;
        fullPath: string;
        kind?: "folder" | "git";
        link?: true;
      }> = [];
      const links: Array<string> = [];
      for (const dirent of dirents) {
        if (
          (dirent.isDirectory() || dirent.isSymbolicLink()) &&
          dirent.name.toLowerCase().startsWith(lowerPrefix) &&
          (showHidden || !dirent.name.startsWith("."))
        ) {
          if (dirent.isSymbolicLink()) links.push(dirent.name);
          else entries.push({ name: dirent.name, fullPath: path.join(parentPath, dirent.name) });
        }
      }
      // A link is listed when it leads to a folder, marked as a link; a broken
      // link, or one to a file, is left out.
      if (links.length > 0) {
        const linked = yield* Effect.promise(() => linkedFolders(parentPath, links)).pipe(
          Effect.timeoutOption(GIT_MARK_BUDGET),
        );
        for (const name of linked._tag === "Some" ? linked.value : []) {
          entries.push({ name, fullPath: path.join(parentPath, name), link: true });
        }
      }

      const sorted = entries.toSorted((left, right) => left.name.localeCompare(right.name));
      const marked = sorted.slice(0, GIT_MARK_LIMIT);
      const repositories = new Set<string>();
      yield* Effect.promise(() =>
        markGitFolders(
          marked.map((entry) => entry.fullPath),
          repositories,
        ),
      ).pipe(Effect.timeoutOption(GIT_MARK_BUDGET));
      for (const entry of marked) entry.kind = repositories.has(entry.fullPath) ? "git" : "folder";

      return { parentPath, entries: sorted, homePath: NodeOS.homedir() };
    },
  );

  const createDirectory: WorkspaceEntries["Service"]["createDirectory"] = Effect.fn(
    "WorkspaceEntries.createDirectory",
  )(function* (input) {
    const platform = yield* HostProcessPlatform;
    const problem = folderNameProblem(input.name, platform === "win32");
    if (problem !== null) {
      return yield* new FilesystemCreateDirectoryError({
        failure: "invalid_name",
        message: problem,
      });
    }
    const parent = path.resolve(expandHomePathWith(input.parentPath, path));
    const folder = path.join(parent, input.name.trim());
    // The same refusals as writing a file there, plus folders that are denied whole.
    const refused = (candidate: string) =>
      sensitivePaths.isInsideDeniedFolder(candidate) || sensitivePaths.isDenied(candidate, "write");
    if (!path.isAbsolute(expandHomePathWith(input.parentPath, path)) || refused(folder)) {
      return yield* new FilesystemCreateDirectoryError({
        failure: "refused",
        message: `SpecWithCode does not make folders in '${parent}'.`,
      });
    }
    // A link into a refused folder must not be a way around the refusal.
    const realParent = yield* Effect.promise(() => NodeFSP.realpath(parent).catch(() => parent));
    if (refused(path.join(realParent, input.name.trim()))) {
      return yield* new FilesystemCreateDirectoryError({
        failure: "refused",
        message: `SpecWithCode does not make folders in '${parent}'.`,
      });
    }
    yield* Effect.tryPromise({
      try: () => NodeFSP.mkdir(folder),
      catch: (cause) => createDirectoryFailure(folder, cause),
    });
    return { path: folder };
  });

  const search: WorkspaceEntries["Service"]["search"] = Effect.fn("WorkspaceEntries.search")(
    function* (input) {
      const normalizedCwd = yield* normalizeWorkspaceRoot(input.cwd);
      const normalizedQuery = normalizeSearchQuery(input.query, {
        trimLeadingPattern: /^[@./]+/,
      });
      return yield* withSearchIndex(
        WorkspaceSearchIndex.workspaceSearchIndexKey(normalizedCwd, "paths"),
        Effect.gen(function* () {
          const searchIndex = yield* WorkspaceSearchIndex.WorkspaceSearchIndex;
          return yield* searchIndex.search(
            normalizedQuery,
            input.limit,
            input.kind,
            input.imageOnly,
          );
        }),
      );
    },
  );

  const searchContents: WorkspaceEntries["Service"]["searchContents"] = Effect.fn(
    "WorkspaceEntries.searchContents",
  )(function* (input) {
    const normalizedCwd = yield* normalizeWorkspaceRoot(input.cwd);
    const realpath = yield* WorkspaceSensitivePaths.SensitivePathsRealpath;
    // A root that is, or sits inside, a folder refused as a whole is not searched
    // at all, so a query cannot probe its contents; nor is one that cannot be resolved.
    const realRoot = yield* Effect.promise(() => realpath(normalizedCwd).catch(() => null));
    if (
      realRoot === null ||
      sensitivePaths.isInsideDeniedFolder(normalizedCwd) ||
      sensitivePaths.isInsideDeniedFolder(realRoot) ||
      (yield* Effect.promise(() => sensitivePaths.matchesProtectedIdentity(realRoot)))
    ) {
      return { matches: [], truncated: false };
    }
    // Content search returns matching lines, so it must not surface a protected
    // file any more than a read may: a client can name any folder as the root.
    // Each matched file is resolved once per search however many lines match, and
    // one that cannot be resolved is dropped. Matches in protected files are
    // dropped inside the search, before the limit, so they change neither the
    // other results nor `truncated`.
    const protectedPaths = WorkspaceSensitivePaths.makeProtectedPathCheck(
      sensitivePaths,
      normalizedCwd,
      { realpath },
    );
    return yield* withSearchIndex(
      WorkspaceSearchIndex.workspaceSearchIndexKey(normalizedCwd, "content"),
      Effect.gen(function* () {
        const searchIndex = yield* WorkspaceSearchIndex.WorkspaceSearchIndex;
        return yield* searchIndex.searchContents(input, (relativePaths) =>
          Effect.promise(() => protectedPaths.protectedAmong(relativePaths)),
        );
      }),
    );
  });

  const list: WorkspaceEntries["Service"]["list"] = Effect.fn("WorkspaceEntries.list")(
    function* (input) {
      const normalizedCwd = yield* normalizeWorkspaceRoot(input.cwd);
      if (input.directoryPath !== undefined) {
        const directoryPath = input.directoryPath;
        const toError = (cause: unknown) =>
          new WorkspaceEntriesReadDirectoryError({
            cwd: normalizedCwd,
            partialPath: directoryPath,
            parentPath: path.resolve(normalizedCwd, directoryPath),
            cause,
          });
        const target =
          directoryPath === ""
            ? { absolutePath: normalizedCwd, relativePath: "" }
            : yield* workspacePaths
                .resolveRelativePathWithinRoot({
                  workspaceRoot: normalizedCwd,
                  relativePath: directoryPath,
                })
                .pipe(Effect.mapError(toError));
        const entries = yield* Effect.tryPromise({
          try: async () => {
            const root = await NodeFSP.realpath(normalizedCwd);
            const directory = await NodeFSP.realpath(target.absolutePath);
            const relative = path.relative(root, directory);
            if (
              relative === ".." ||
              relative.startsWith(`..${path.sep}`) ||
              path.isAbsolute(relative) ||
              relative.split(path.sep).includes(".git") ||
              target.relativePath.split("/").includes(".git")
            ) {
              throw new Error("Directory must be inside the workspace and outside .git.");
            }
            const children = await NodeFSP.readdir(directory, { withFileTypes: true });
            const listed = (
              await Promise.all(
                children.map(async (child) => {
                  if (child.name === ".git") return null;
                  if (child.isDirectory()) return { name: child.name, directory: true };
                  if (child.isFile()) return { name: child.name, directory: false };
                  if (!child.isSymbolicLink()) return null;
                  // A link to a file reads as that file (`AGENTS.md` to `CLAUDE.md`).
                  // A link to a folder stays out: it may leave the workspace.
                  const target = await NodeFSP.stat(path.join(directory, child.name)).catch(
                    () => null,
                  );
                  return target?.isFile() ? { name: child.name, directory: false } : null;
                }),
              )
            ).filter((child) => child !== null);
            // Asked-for details let a browser show a Finder-style listing; a child that
            // vanishes between readdir and stat is still listed, just without them.
            return Promise.all(
              listed.map(async (child): Promise<ProjectEntry> => {
                const stat = input.details
                  ? await NodeFSP.stat(path.join(directory, child.name)).catch(() => null)
                  : null;
                return {
                  path: target.relativePath ? `${target.relativePath}/${child.name}` : child.name,
                  kind: child.directory ? "directory" : "file",
                  ...(stat
                    ? {
                        modifiedAt: stat.mtime.toISOString(),
                        ...(child.directory ? {} : { byteLength: stat.size }),
                      }
                    : {}),
                };
              }),
            );
          },
          catch: toError,
        });
        // Use stdin so large directories cannot exceed the command-line argument limit.
        // Ignore classification is optional in non-git workspaces or when git is unavailable.
        const ignored = new Set<string>();
        for (let offset = 0; offset < entries.length; offset += 1000) {
          const chunk = entries.slice(offset, offset + 1000);
          const result = yield* vcsProcess
            .run({
              operation: "WorkspaceEntries.list",
              command: "git",
              args: ["-c", "core.fsmonitor=false", "check-ignore", "-z", "--stdin"],
              cwd: normalizedCwd,
              stdin: `${chunk.map((entry) => entry.path).join("\0")}\0`,
              allowNonZeroExit: true,
              timeoutMs: 10_000,
              maxOutputBytes: 16 * 1024 * 1024,
            })
            .pipe(Effect.orElseSucceed(() => undefined));
          if (!result || (result.exitCode !== 0 && result.exitCode !== 1)) break;
          for (const ignoredPath of result.stdout.split("\0")) ignored.add(ignoredPath);
        }
        return {
          entries: entries.map((entry) =>
            ignored.has(entry.path) ? { ...entry, ignored: true } : entry,
          ),
          truncated: false,
        };
      }
      return yield* withSearchIndex(
        WorkspaceSearchIndex.workspaceSearchIndexKey(normalizedCwd, "paths"),
        Effect.gen(function* () {
          const searchIndex = yield* WorkspaceSearchIndex.WorkspaceSearchIndex;
          return yield* searchIndex.list();
        }),
      );
    },
  );

  return WorkspaceEntries.of({ browse, createDirectory, list, refresh, search, searchContents });
});

export const layer = Layer.effect(WorkspaceEntries, make).pipe(
  Layer.provide(WorkspaceSearchIndex.WorkspaceSearchIndexMap.layer),
  Layer.provide(VcsProcess.layer),
);
