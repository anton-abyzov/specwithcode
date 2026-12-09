/**
 * At server start, moves app-managed project workspaces to `~/Persi/Projects` and lets
 * the moved projects' Claude threads resume there (1729). Runs on every start: each step
 * checks the disk first, so a second run changes nothing.
 *
 * @module ManagedWorkspaceStartup
 */
import { ProjectId } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as ServerConfig from "../config.ts";
import { moveManagedWorkspaces, movedManagedWorkspaceProjects } from "./ManagedWorkspaceMove.ts";
import { ProjectFolderService } from "./ProjectFolderChange.ts";

export const start = Effect.gen(function* () {
  const config = yield* Effect.serviceOption(ServerConfig.ServerConfig);
  if (Option.isNone(config)) return;
  const baseDir = config.value.baseDir;
  const moves = yield* Effect.promise(() => moveManagedWorkspaces(baseDir));
  for (const move of moves)
    if (move.outcome !== "done-before")
      yield* Effect.logInfo("project.managed-workspace.move", move);
  const folders = yield* Effect.serviceOption(ProjectFolderService);
  if (Option.isNone(folders)) return;
  const projects = yield* Effect.promise(() => movedManagedWorkspaceProjects(baseDir));
  for (const projectId of projects) {
    const relocated = yield* folders.value.relocateManagedThreads(ProjectId.make(projectId));
    if (relocated > 0)
      yield* Effect.logInfo("project.managed-workspace.transcripts-copied", {
        projectId,
        relocated,
      });
  }
}).pipe(
  Effect.catchCause((cause) =>
    Effect.logWarning("project.managed-workspace.move-failed", { cause }),
  ),
);
