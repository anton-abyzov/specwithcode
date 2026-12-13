import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { CommandId, ProjectId } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as ServerConfig from "../config.ts";
import * as RuntimeLayer from "../orchestration-v2/runtimeLayer.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as WorkspacePaths from "../workspace/WorkspacePaths.ts";
import * as ProjectEnrichmentService from "./ProjectEnrichmentService.ts";
import * as ProjectFaviconResolver from "./ProjectFaviconResolver.ts";
import { managedProjectWorkspace } from "./ProjectRuntimeRoot.ts";
import * as ProjectService from "./ProjectService.ts";
import * as RepositoryIdentityResolver from "./RepositoryIdentityResolver.ts";

const normalized: Array<string> = [];

const layerTest = RuntimeLayer.layerProjectService.pipe(
  Layer.provideMerge(ProjectEnrichmentService.layer),
  Layer.provideMerge(
    Layer.succeed(WorkspacePaths.WorkspacePaths, {
      normalizeWorkspaceRoot: (workspaceRoot) =>
        Effect.sync(() => {
          normalized.push(workspaceRoot);
          return workspaceRoot.replace(/\/$/, "");
        }),
      resolveRelativePathWithinRoot: ({ workspaceRoot, relativePath }) =>
        Effect.succeed({ absolutePath: `${workspaceRoot}/${relativePath}`, relativePath }),
    }),
  ),
  Layer.provideMerge(
    Layer.merge(
      Layer.succeed(RepositoryIdentityResolver.RepositoryIdentityResolver, {
        resolve: () => Effect.succeed(null),
      }),
      Layer.succeed(ProjectFaviconResolver.ProjectFaviconResolver, {
        resolvePath: () => Effect.succeed(null),
      }),
    ),
  ),
  Layer.provideMerge(SqlitePersistence.layerMemory),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "folderless-project-test-" })),
  Layer.provideMerge(NodeServices.layer),
);

const createFolderless = (service: ProjectService.ProjectService["Service"], name: string) =>
  service.create({
    commandId: CommandId.make(`folderless:${name}`),
    projectId: ProjectId.make(`project-${name}`),
    title: name,
    workspaceRoot: null,
  });

it.effect("makes projects with no folder, side by side, without touching the disk", () =>
  Effect.gen(function* () {
    const service = yield* ProjectService.ProjectService;
    const settings = yield* ServerSettings.ServerSettingsService;
    const { baseDir } = yield* ServerConfig.ServerConfig;
    // Even with Use worktrees on for new projects: a project with no folder has no repository.
    yield* settings.updateSettings({ newProjectThreadEnvMode: "worktree" });
    normalized.length = 0;

    const research = yield* createFolderless(service, "research");
    const planning = yield* createFolderless(service, "planning");
    assert.isNull(research.workspaceRoot);
    assert.isNull(planning.workspaceRoot);
    // No folder was resolved, so no realpath or stat ran for either.
    assert.deepStrictEqual(normalized, []);
    assert.isUndefined(
      (yield* settings.getSettings).projectSettingsOverrides[research.id]?.defaultThreadEnvMode,
    );

    const shell = Option.getOrThrow(yield* service.getShell(research.id));
    assert.isNull(shell.workspaceRoot);
    assert.equal(shell.managedWorkspaceRoot, managedProjectWorkspace(baseDir, research.id));
    assert.lengthOf(
      (yield* service.listShells()).filter((project) => project.workspaceRoot === null),
      2,
    );
  }).pipe(Effect.provide(Layer.merge(layerTest, ServerSettings.layerTest()))),
);

it.effect("keeps folder projects unique and lets a project with no folder take one later", () =>
  Effect.gen(function* () {
    const service = yield* ProjectService.ProjectService;
    const folder = yield* service.create({
      commandId: CommandId.make("folder:app"),
      projectId: ProjectId.make("project-app"),
      title: "App",
      workspaceRoot: "/fixtures/example-studio/app",
    });
    assert.equal(folder.workspaceRoot, "/fixtures/example-studio/app");
    const duplicate = yield* service
      .create({
        commandId: CommandId.make("folder:app-again"),
        projectId: ProjectId.make("project-app-again"),
        title: "App again",
        workspaceRoot: "/fixtures/example-studio/app",
      })
      .pipe(Effect.flip);
    assert.equal(duplicate._tag, "ProjectConflictError");

    const notes = yield* createFolderless(service, "notes");
    const attached = yield* service.update({
      commandId: CommandId.make("folder:notes-attach"),
      projectId: notes.id,
      workspaceRoot: "/fixtures/example-studio/notes",
    });
    assert.equal(attached.workspaceRoot, "/fixtures/example-studio/notes");
    // The folder is now this project's: another project cannot take it.
    const taken = yield* service
      .create({
        commandId: CommandId.make("folder:notes-taken"),
        projectId: ProjectId.make("project-notes-taken"),
        title: "Taken",
        workspaceRoot: "/fixtures/example-studio/notes",
      })
      .pipe(Effect.flip);
    assert.equal(taken._tag, "ProjectConflictError");

    // Detached, the folder is free again and the project keeps its id and title.
    const detached = yield* service.update({
      commandId: CommandId.make("folder:notes-detach"),
      projectId: notes.id,
      workspaceRoot: null,
    });
    assert.isNull(detached.workspaceRoot);
    assert.equal(detached.title, "notes");
    const reused = yield* service.create({
      commandId: CommandId.make("folder:notes-reuse"),
      projectId: ProjectId.make("project-notes-reuse"),
      title: "Reuse",
      workspaceRoot: "/fixtures/example-studio/notes",
    });
    assert.equal(reused.workspaceRoot, "/fixtures/example-studio/notes");
  }).pipe(Effect.provide(Layer.merge(layerTest, ServerSettings.layerTest()))),
);
