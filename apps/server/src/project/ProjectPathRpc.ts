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
  ProjectId,
  ProjectResolvePathError,
  ThreadId,
  WS_METHODS,
  WsProjectFilesRpcGroup,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../config.ts";
import { RpcInstrumentation } from "../observability/RpcInstrumentation.ts";
import * as WorkspaceSensitivePaths from "../workspace/WorkspaceSensitivePaths.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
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

/** `resolver` is the server's one list of project folders, shared by every connection. */
export const layerRpcHandlers = (resolver: ProjectPathResolver) =>
  WsProjectFilesRpcGroup.middleware(RpcInstrumentation).toLayer(
    Effect.sync(() => {
      return {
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
