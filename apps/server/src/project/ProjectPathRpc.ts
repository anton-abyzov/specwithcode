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
import { makeProjectPathResolver } from "./ProjectPathResolver.ts";
import * as ProjectService from "./ProjectService.ts";

/** The resolver over this server's projects and thread worktrees. It creates nothing on disk. */
export const makeServerProjectPathResolver = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const projectService = yield* ProjectService.ProjectService;
  const sql = yield* SqlClient.SqlClient;
  const pathGuard = yield* WorkspaceSensitivePaths.sensitivePathGuard;
  return makeProjectPathResolver({
    baseDir: config.baseDir,
    isDenied: (candidate) => pathGuard.isDenied(candidate),
    loadProjects: () =>
      Effect.runPromise(
        projectService.snapshot.pipe(
          Effect.map((snapshot) =>
            snapshot.projects.map((project) => ({
              id: project.id,
              workspaceRoot: project.workspaceRoot,
              updatedAt: project.updatedAt,
              deletedAt: project.deletedAt,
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
        }>`
          SELECT
            thread_id,
            project_id,
            json_extract(payload_json, '$.worktreePath') AS worktree_path,
            updated_at
          FROM orchestration_v2_projection_threads
          WHERE deleted_at IS NULL
        `.pipe(
          Effect.map((rows) =>
            rows.map((row) => ({
              threadId: row.thread_id,
              projectId: row.project_id,
              worktreePath: row.worktree_path,
              updatedAt: row.updated_at,
            })),
          ),
        ),
      ),
  });
});

export const layerRpcHandlers = WsProjectFilesRpcGroup.middleware(RpcInstrumentation).toLayer(
  Effect.gen(function* () {
    const resolver = yield* makeServerProjectPathResolver;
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
