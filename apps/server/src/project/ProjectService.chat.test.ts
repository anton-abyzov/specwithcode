// @effect-diagnostics nodeBuiltinImport:off -- makes a linked Scratch folder on disk.
import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { CommandId, ProjectId } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as ServerConfig from "../config.ts";
import * as RuntimeLayer from "../orchestration-v2/runtimeLayer.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as WorkspacePaths from "../workspace/WorkspacePaths.ts";
import * as ProjectEnrichmentService from "./ProjectEnrichmentService.ts";
import * as ProjectFaviconResolver from "./ProjectFaviconResolver.ts";
import * as ProjectService from "./ProjectService.ts";
import * as RepositoryIdentityResolver from "./RepositoryIdentityResolver.ts";
import { CHAT_FOLDER_REFUSAL } from "./scratchProject.ts";

const layerTest = RuntimeLayer.layerProjectService.pipe(
  Layer.provideMerge(ProjectEnrichmentService.layer),
  Layer.provideMerge(WorkspacePaths.layer),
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
  Layer.provideMerge(ServerSettings.layerTest()),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "chat-project-service-" })),
  Layer.provideMerge(NodeServices.layer),
);

it.effect("keeps the Scratch project on the path it is known by", () =>
  Effect.gen(function* () {
    const service = yield* ProjectService.ProjectService;
    const { baseDir } = yield* ServerConfig.ServerConfig;
    const disk = NodePath.join(baseDir, "other-disk");
    const approved = NodePath.join(baseDir, "approved");
    const scratch = NodePath.join(baseDir, "scratch");
    for (const folder of [disk, approved]) NodeFS.mkdirSync(folder, { recursive: true });
    NodeFS.symlinkSync(disk, scratch);
    const projectId = ProjectId.make("no-project");
    yield* service.create({
      commandId: CommandId.make("chat:create"),
      projectId,
      title: "No project",
      workspaceRoot: scratch,
    });

    const moved = yield* Effect.flip(
      service.update({
        commandId: CommandId.make("chat:move"),
        projectId,
        workspaceRoot: approved,
      }),
    );
    assert.equal(moved._tag, "ProjectFolderChangeError");
    assert.equal(moved.message, CHAT_FOLDER_REFUSAL);

    // Saving folder approvals resolves links for a project; Scratch keeps its own path.
    const current = yield* service.getById(projectId);
    const revision = current._tag === "Some" ? (current.value.workspaceSettings?.revision ?? 0) : 0;
    const saved = yield* service.update({
      commandId: CommandId.make("chat:approve"),
      projectId,
      workspaceSettings: {
        expectedRevision: revision,
        environment: { additionalFolders: [approved], repositories: [] },
      },
    });
    assert.equal(saved.workspaceRoot, scratch);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("marks Scratch for clients also when it is stored as a link's target", () =>
  Effect.gen(function* () {
    const service = yield* ProjectService.ProjectService;
    const { baseDir } = yield* ServerConfig.ServerConfig;
    const disk = NodePath.join(baseDir, "srv-disk");
    const code = NodePath.join(baseDir, "code");
    for (const folder of [disk, code]) NodeFS.mkdirSync(folder, { recursive: true });
    const scratch = NodePath.join(baseDir, "scratch");
    NodeFS.rmSync(scratch, { recursive: true, force: true });
    NodeFS.symlinkSync(disk, scratch);
    const roots = { target: NodeFS.realpathSync.native(disk), link: scratch, code };
    for (const [id, workspaceRoot] of Object.entries(roots))
      yield* service.create({
        commandId: CommandId.make(`mark:${id}`),
        projectId: ProjectId.make(id),
        title: id,
        workspaceRoot,
      });

    const shells = yield* service.listShells();
    assert.deepEqual(
      Object.keys(roots).map((id) => shells.find((shell) => shell.id === id)?.scratch),
      [true, true, undefined],
    );
    const target = yield* service.getShell(ProjectId.make("target"));
    assert.equal(target._tag === "Some" ? target.value.scratch : undefined, true);
  }).pipe(Effect.provide(layerTest)),
);
