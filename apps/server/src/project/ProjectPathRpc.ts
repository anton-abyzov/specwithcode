/**
 * Which project a file on this machine belongs to, as the server knows it
 * (1728): the resolver over the live projects and their threads' worktrees,
 * and the `projects.resolvePath` call that opens a file from Finder in its
 * project. The file write handler uses the same resolver to keep sheets,
 * whiteboards and forms inside project folders.
 *
 * @module project/ProjectPathRpc
 */
import {
  ProjectFileChange,
  ProjectId,
  ProjectResolvePathError,
  ProjectWatchFileError,
  type ProjectWatchFileFailure,
  ThreadId,
  WS_METHODS,
  WsProjectFilesRpcGroup,
} from "@specweave-studio/contracts";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- node:fs watch events drive the open-file watcher.
import * as NodeFs from "node:fs";

import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../config.ts";
import { RpcInstrumentation } from "../observability/RpcInstrumentation.ts";
import {
  type ConnectionFileWatches,
  type OpenFileWatchDeps,
  openFilePath,
} from "../workspace/OpenFileWatch.ts";
import * as WorkspaceSensitivePaths from "../workspace/WorkspaceSensitivePaths.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import type * as LooseFileGrants from "./LooseFileGrants.ts";
import { makeProjectPathResolver, type ProjectPathResolver } from "./ProjectPathResolver.ts";

/** The resolver over this server's projects and thread worktrees. It creates nothing on disk. */
export const makeServerProjectPathResolver = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const sql = yield* SqlClient.SqlClient;
  const pathGuard = yield* WorkspaceSensitivePaths.sensitivePathGuard;
  return makeProjectPathResolver({
    baseDir: config.baseDir,
    isDenied: (candidate) => pathGuard.isDenied(candidate),
    // A hard link or another mount of a protected file has an ordinary name.
    isProtected: (realPath) => pathGuard.matchesProtectedIdentity(realPath),
    loadProjects: () =>
      Effect.runPromise(
        // Live projects as stored, without the enrichment a project page needs.
        projects.listShells().pipe(
          Effect.map((shells) =>
            shells.map((project) => ({
              id: project.id,
              workspaceRoot: project.workspaceRoot,
              updatedAt: project.updatedAt,
              deletedAt: null,
              archived: project.workspaceSettings?.archived === true,
              additionalFolders: project.workspaceSettings?.environment?.additionalFolders ?? [],
            })),
          ),
        ),
      ),
    loadThreads: () =>
      Effect.runPromise(
        sql<{
          readonly thread_id: string;
          readonly project_id: string;
          readonly worktree_path: string | null;
          readonly updated_at: string;
          readonly archived_at: string | null;
        }>`
          SELECT
            thread_id,
            project_id,
            json_extract(payload_json, '$.worktreePath') AS worktree_path,
            updated_at,
            archived_at
          FROM orchestration_v2_projection_threads
          WHERE deleted_at IS NULL
        `.pipe(
          Effect.map((rows) =>
            rows.map((row) => ({
              threadId: row.thread_id,
              projectId: row.project_id,
              worktreePath: typeof row.worktree_path === "string" ? row.worktree_path : null,
              updatedAt: row.updated_at,
              archived: row.archived_at !== null,
            })),
          ),
        ),
      ),
  });
});

/** What the open-file watcher needs from this server: the sensitive-path rule and the disk. */
export const makeServerFileWatchDeps = Effect.gen(function* () {
  const pathGuard = yield* WorkspaceSensitivePaths.sensitivePathGuard;
  const deps: OpenFileWatchDeps = {
    isDenied: (candidate) => pathGuard.isDenied(candidate),
    isProtected: (realPath) => pathGuard.matchesProtectedIdentity(realPath),
    realpath: (target) => NodeFs.promises.realpath(target),
    stat: async (target) => {
      const stat = await NodeFs.promises.stat(target).catch(() => null);
      return stat === null || !stat.isFile()
        ? null
        : { mtimeMs: stat.mtimeMs, size: stat.size, ino: stat.ino };
    },
    watchFolder: (folder, onEvent) => {
      const watcher = NodeFs.watch(folder, { persistent: false }, (_event, name) =>
        onEvent(typeof name === "string" ? name : null),
      );
      // A folder that is removed or unmounted ends its watch quietly; the viewer keeps its own refresh.
      watcher.on("error", () => watcher.close());
      return { close: () => watcher.close() };
    },
  };
  return deps;
});

const WATCH_REFUSALS: Record<ProjectWatchFileFailure, string> = {
  invalid: "Only a file named by its path can be followed.",
  protected: "This is a protected credential or app state file, so the app does not follow it.",
  not_read: "A file is followed only after this window has opened it.",
  too_many: "This window is already following as many files as it may.",
  missing: "The file is no longer there.",
};

/**
 * `resolver` is the server's one list of project folders, shared by every connection;
 * `fileWatches` belongs to one connection: its reads decide what it may follow.
 * `looseFiles` is the server's grant store and who this connection is to it.
 */
export const layerRpcHandlers = (
  resolver: ProjectPathResolver,
  fileWatches: ConnectionFileWatches,
  looseFiles: {
    readonly grants: LooseFileGrants.LooseFileGrants["Service"];
    readonly caller: LooseFileGrants.LooseFileCaller;
  },
) =>
  WsProjectFilesRpcGroup.middleware(RpcInstrumentation).toLayer(
    Effect.sync(() => {
      return {
        // A loose board read by its grant may be followed like any file this connection read,
        // by the path Finder gave or by its real path.
        [WS_METHODS.projectsReadLooseFile]: (input: { readonly grantId: string }) =>
          looseFiles.grants.read(input.grantId, looseFiles.caller).pipe(
            Effect.tap((read) =>
              Effect.sync(() => {
                fileWatches.noteRead(read.path);
                fileWatches.noteRead(read.openedPath);
              }),
            ),
            Effect.map((read) => ({
              contents: read.contents,
              byteLength: read.byteLength,
              path: read.path,
            })),
          ),
        [WS_METHODS.projectsWriteLooseFile]: (input: {
          readonly grantId: string;
          readonly contents: string;
          readonly expectedRevision: string;
        }) => looseFiles.grants.write(input, looseFiles.caller).pipe(Effect.as({})),
        [WS_METHODS.projectsWatchFile]: (input: {
          readonly cwd: string;
          readonly relativePath: string;
        }) =>
          Stream.callback<ProjectFileChange, ProjectWatchFileError>((queue) => {
            let sequence = 0;
            return Effect.acquireRelease(
              Effect.promise(() =>
                fileWatches.watch(openFilePath(input.cwd, input.relativePath), () => {
                  sequence += 1;
                  Queue.offerUnsafe(queue, { sequence });
                }),
              ),
              (granted) => Effect.sync(() => (granted.ok ? granted.close() : undefined)),
            ).pipe(
              Effect.flatMap((granted) =>
                granted.ok
                  ? Effect.void
                  : Queue.fail(
                      queue,
                      new ProjectWatchFileError({
                        failure: granted.reason,
                        message: WATCH_REFUSALS[granted.reason],
                      }),
                    ),
              ),
            );
          }),
        [WS_METHODS.projectsResolvePath]: (input: { readonly path: string }) =>
          Effect.tryPromise({
            try: () => resolver.resolve(input.path),
            catch: () =>
              new ProjectResolvePathError({
                failure: "failed",
                message: "The app could not work out which project holds this file.",
              }),
          }).pipe(
            Effect.flatMap((resolution) =>
              resolution.kind === "resolved"
                ? Effect.succeed({
                    matches: resolution.matches.map((match) => ({
                      projectId: ProjectId.make(match.projectId),
                      rootKind: match.rootKind,
                      rootPath: match.rootPath,
                      relativePath: match.relativePath,
                      ...(match.threadId === undefined
                        ? {}
                        : { threadId: ThreadId.make(match.threadId) }),
                    })),
                  })
                : Effect.fail(
                    resolution.kind === "protected"
                      ? new ProjectResolvePathError({
                          failure: "protected",
                          message:
                            "This is a protected credential or app state file, so the app does not open it.",
                        })
                      : new ProjectResolvePathError({
                          failure: "not_absolute",
                          message: "Only a full path on this machine can be looked up.",
                        }),
                  ),
            ),
          ),
      };
    }),
  );
