// @effect-diagnostics nodeBuiltinImport:off -- real Git folders in a temp directory.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assert, it } from "@effect/vitest";
import {
  DEFAULT_PROJECT_WORKSPACE_SETTINGS,
  EventId,
  ProjectId,
  ThreadId,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as Projects from "../orchestration-v2/ProjectStore.ts";
import * as Persistence from "../persistence/Sqlite.ts";
import {
  discoverProjectRepositories,
  forgetProjectRepositories,
} from "./ProjectRepositoryDiscovery.ts";
import * as Workspace from "./ProjectWorkspaceService.ts";

const layer = Workspace.layer.pipe(
  Layer.provideMerge(Projects.layer),
  Layer.provideMerge(Persistence.layerMemory),
);

const gitRepo = (root: string, origin: string) => {
  execFileSync("git", ["init", "-q", root]);
  execFileSync("git", ["-C", root, "remote", "add", "origin", origin]);
};

it.effect("names another project on this machine that uses the same repository (1721)", () =>
  Effect.gen(function* () {
    const base = mkdtempSync(join(tmpdir(), "shared-repos-"));
    forgetProjectRepositories();
    try {
      const roots = { alpha: join(base, "alpha"), beta: join(base, "beta") };
      gitRepo(roots.alpha, "https://github.com/example/kernel.git");
      gitRepo(roots.beta, "git@github.com:example/kernel.git");
      const projects = yield* Projects.ProjectStoreV2;
      for (const [id, root] of Object.entries(roots)) {
        const projectId = ProjectId.make(id);
        yield* projects.apply({
          sequence: 1,
          eventId: EventId.make(id),
          aggregateKind: "project",
          aggregateId: projectId,
          occurredAt: "2026-12-08T00:00:00Z",
          commandId: null,
          causationEventId: null,
          correlationId: null,
          metadata: {},
          type: "project.created",
          payload: {
            projectId,
            title: id === "beta" ? "Beta Kernel" : "Alpha",
            workspaceRoot: root,
            defaultModelSelection: null,
            scripts: [],
            createdAt: "2026-12-08T00:00:00Z",
            updatedAt: "2026-12-08T00:00:00Z",
          },
        });
      }
      // Temporary folders read as automated checks; these two are the person's own.
      const sql = yield* SqlClient.SqlClient;
      const settings = JSON.stringify({ ...DEFAULT_PROJECT_WORKSPACE_SETTINGS, origin: "user" });
      yield* sql`UPDATE projection_projects SET workspace_settings_json=${settings}`;
      // The other project's list was read earlier (a turn never runs Git for it).
      yield* Effect.promise(() =>
        discoverProjectRepositories({ projectId: "beta", workspaceRoot: roots.beta, saved: [] }),
      );
      const service = yield* Workspace.ProjectWorkspaceService;
      const sections = yield* service.contextSnapshot(
        ProjectId.make("alpha"),
        ThreadId.make("alpha-worker"),
      );
      const environment = sections.find((s) => s.name === "environment")!.value;
      assert.include(environment, "Repositories other projects on this machine also use");
      assert.include(environment, '"Beta Kernel"');
    } finally {
      forgetProjectRepositories();
      rmSync(base, { recursive: true, force: true });
    }
  }).pipe(Effect.provide(layer)),
);
