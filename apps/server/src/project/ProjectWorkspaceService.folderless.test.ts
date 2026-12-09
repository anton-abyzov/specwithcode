// @effect-diagnostics nodeBuiltinImport:off -- names paths only.
import { assert, it } from "@effect/vitest";
import {
  DEFAULT_PROJECT_WORKSPACE_SETTINGS,
  EventId,
  ProjectId,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as ServerConfig from "../config.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as Workspace from "./ProjectWorkspaceService.ts";

// A data folder that does not exist: nothing here reads or writes it.
const baseDir = NodePath.join(NodeOS.tmpdir(), "folderless-workspace-test-base");
const storage = ProjectStore.layer.pipe(Layer.provideMerge(SqlitePersistence.layerMemory));
const layer = Workspace.layer.pipe(
  Layer.provideMerge(storage),
  Layer.provideMerge(
    Layer.succeed(ServerConfig.ServerConfig, {
      baseDir,
      stateDir: NodePath.join(baseDir, "userdata"),
    } as unknown as ServerConfig.ServerConfig["Service"]),
  ),
);

const seed = (id: ProjectId, workspaceRoot: string | null) =>
  Effect.gen(function* () {
    const projects = yield* ProjectStore.ProjectStoreV2;
    yield* projects.apply({
      sequence: 1,
      eventId: EventId.make(`event:${id}`),
      aggregateKind: "project",
      aggregateId: id,
      occurredAt: "2026-11-19T00:00:00.000Z",
      commandId: null,
      causationEventId: null,
      correlationId: null,
      metadata: {},
      type: "project.created",
      payload: {
        projectId: id,
        title: "Notes",
        workspaceRoot,
        defaultModelSelection: null,
        scripts: [],
        createdAt: "2026-11-19T00:00:00.000Z",
        updatedAt: "2026-11-19T00:00:00.000Z",
      },
    });
    const sql = yield* SqlClient.SqlClient;
    const settings = {
      ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
      goal: `Goal of ${id}`,
      instructions: `Instructions of ${id}`,
    };
    yield* sql`UPDATE projection_projects SET workspace_settings_json=${JSON.stringify(settings)} WHERE project_id=${id}`;
  });

it.layer(layer)("ProjectWorkspaceService with no folder", (it) => {
  it.effect("keeps goal, instructions and memory for a project with no folder", () =>
    Effect.gen(function* () {
      const notes = ProjectId.make("project-notes");
      yield* seed(notes, null);
      const service = yield* Workspace.ProjectWorkspaceService;
      const saved = yield* service.writeMemory({
        projectId: notes,
        name: "notes.md",
        content: "Weekly plan lives here.",
        expectedRevision: null,
      });
      assert.equal(saved.revision, 1);
      const read = yield* service.readMemory({ projectId: notes, name: "notes.md" });
      assert.equal(read.content, "Weekly plan lives here.");

      const workspace = yield* service.readWorkspace({ projectId: notes });
      assert.equal(workspace.settings.goal, "Goal of project-notes");
      assert.equal(workspace.settings.instructions, "Instructions of project-notes");
      assert.deepStrictEqual(
        workspace.memory.files.map((file) => file.name),
        ["notes.md"],
      );
      // No folder: no SpecWeave and no Git, reported as off rather than failing.
      assert.notEqual(workspace.specweave, true);
      assert.notEqual(workspace.gitRepository, true);
    }),
  );
});
