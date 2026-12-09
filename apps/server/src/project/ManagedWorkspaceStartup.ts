/**
 * At server start, moves app-managed project workspaces to `~/Persi/Projects` and lets
 * the moved projects' Claude threads resume there (1729). Runs on every start: each step
 * checks the disk first, so a second run changes nothing.
 *
 * Only the installed app's own database moves folders: a dev server shares the data
 * folder but keeps its database in `dev/`, so it never moves the installed app's files.
 *
 * @module ManagedWorkspaceStartup
 */
// @effect-diagnostics-next-line nodeBuiltinImport:off - lists the old workspace folder.
import * as NodeFSP from "node:fs/promises";
// @effect-diagnostics-next-line nodeBuiltinImport:off - names the state folder.
import * as NodePath from "node:path";

import { ProjectId } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as ServerConfig from "../config.ts";
import {
  moveManagedWorkspace,
  movedManagedWorkspaceProjects,
  projectIdOfSegment,
} from "./ManagedWorkspaceMove.ts";
import { legacyManagedWorkspacesRoot, managedWorkspacesRoot } from "./ManagedWorkspacesRoot.ts";
import { ProjectFolderService } from "./ProjectFolderChange.ts";

/** The installed app's database folder; a dev server's is `dev`. */
const INSTALLED_STATE_FOLDER = "userdata";

export const start = Effect.gen(function* () {
  const config = yield* Effect.serviceOption(ServerConfig.ServerConfig);
  if (Option.isNone(config)) return;
  const { baseDir, stateDir } = config.value;
  if (NodePath.basename(stateDir) !== INSTALLED_STATE_FOLDER) return;
  if (managedWorkspacesRoot(baseDir) === legacyManagedWorkspacesRoot(baseDir)) return;
  const folders = yield* Effect.serviceOption(ProjectFolderService);
  const relocate = (projectId: string) =>
    Option.isNone(folders)
      ? Effect.succeed(0)
      : folders.value.relocateManagedThreads(ProjectId.make(projectId));
  const entries = yield* Effect.promise(() =>
    NodeFSP.readdir(legacyManagedWorkspacesRoot(baseDir)).catch(() => [] as string[]),
  );
  // Each project's transcripts follow right after its folder moves, before a turn can
  // start in the new folder.
  for (const segment of entries.toSorted()) {
    const move = yield* Effect.promise(() =>
      moveManagedWorkspace(baseDir, segment).catch((cause) => ({
        segment,
        outcome: "kept" as const,
        detail: String(cause),
      })),
    );
    if (move.outcome === "done-before") continue;
    yield* Effect.logInfo("project.managed-workspace.move", move);
    const projectId = projectIdOfSegment(segment);
    if ((move.outcome === "moved" || move.outcome === "linked-back") && projectId !== null)
      yield* relocate(projectId);
  }
  // A start that stopped between a move and its transcripts finishes them now.
  for (const projectId of yield* Effect.promise(() => movedManagedWorkspaceProjects(baseDir))) {
    const relocated = yield* relocate(projectId);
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
