// @effect-diagnostics nodeBuiltinImport:off -- real Git folders in a temp directory.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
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
  NodeChildProcess.execFileSync("git", ["init", "-q", root]);
  NodeChildProcess.execFileSync("git", ["-C", root, "remote", "add", "origin", origin]);
};

it.effect("names another project on this machine that uses the same repository (1721)", () =>
  Effect.gen(function* () {
    const base = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "shared-repos-"));
    forgetProjectRepositories();
    try {
      const roots = { alpha: NodePath.join(base, "alpha"), beta: NodePath.join(base, "beta") };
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
      NodeFS.rmSync(base, { recursive: true, force: true });
    }
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "gives only the personal assistant's coordinator an owner note, from names the person may route to (1771)",
  () =>
    Effect.gen(function* () {
      const base = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "owner-note-"));
      forgetProjectRepositories();
      try {
        const roots = {
          assistant: NodePath.join(base, "aide"),
          umbrella: NodePath.join(base, "specweave-umb"),
        };
        NodeFS.mkdirSync(roots.assistant);
        const clone = NodePath.join(roots.umbrella, "repositories", "example", "specwithcode");
        NodeFS.mkdirSync(clone, { recursive: true });
        gitRepo(clone, "https://github.com/example/specwithcode.git");
        const projects = yield* Projects.ProjectStoreV2;
        const titles = { assistant: "Persi", umbrella: "specweave" } as const;
        for (const [id, root] of Object.entries(roots)) {
          const projectId = ProjectId.make(id);
          yield* projects.apply({
            sequence: 1,
            eventId: EventId.make(id),
            aggregateKind: "project",
            aggregateId: projectId,
            occurredAt: "2026-12-11T00:00:00Z",
            commandId: null,
            causationEventId: null,
            correlationId: null,
            metadata: {},
            type: "project.created",
            payload: {
              projectId,
              title: titles[id as keyof typeof titles],
              workspaceRoot: root,
              defaultModelSelection: null,
              scripts: [],
              createdAt: "2026-12-11T00:00:00Z",
              updatedAt: "2026-12-11T00:00:00Z",
            },
          });
        }
        // Temporary folders read as automated checks; these are the person's own.
        const sql = yield* SqlClient.SqlClient;
        const settle = (id: string, settings: Record<string, unknown>) =>
          sql`UPDATE projection_projects SET workspace_settings_json=${JSON.stringify({
            ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
            origin: "user",
            ...settings,
          })} WHERE project_id=${id}`;
        yield* settle("assistant", {
          kind: "personal",
          coordinatorThreadId: "assistant-coordinator",
          iconSeedTitle: "Percy",
        });
        yield* settle("umbrella", { coordinatorThreadId: "umbrella-coordinator" });
        // The umbrella's list was read earlier: a turn never runs Git for it.
        const read = (refresh = false) =>
          Effect.promise(() =>
            discoverProjectRepositories({
              projectId: "umbrella",
              workspaceRoot: roots.umbrella,
              saved: [],
              refresh,
            }),
          );
        yield* read();
        const service = yield* Workspace.ProjectWorkspaceService;
        const words = "route a feature request to the SpecWithCode project"; // persi-rename-keep: repository name
        let reads = 0;
        const typed = Effect.sync(() => {
          reads += 1;
          return words;
        });
        const note = (projectId: string, threadId: string) =>
          service.assistantOwnerNote(ProjectId.make(projectId), ThreadId.make(threadId), typed);
        const coordinator = yield* note("assistant", "assistant-coordinator");
        assert.include(coordinator, 'project "specweave"');
        assert.include(coordinator, "studio_route_reach_propose");
        assert.equal(yield* note("assistant", "assistant-worker"), "");
        assert.equal(yield* note("umbrella", "umbrella-coordinator"), "");
        // The stored message is read only for the assistant's coordinator.
        assert.equal(reads, 1);
        assert.equal(
          yield* service.assistantOwnerNote(
            ProjectId.make("assistant"),
            ThreadId.make("assistant-coordinator"),
            Effect.succeed(null),
          ),
          "",
        );
        // A project switched off for the assistant is never named.
        yield* settle("umbrella", { assistantAccess: false });
        assert.equal(yield* note("assistant", "assistant-coordinator"), "");
        // A goal is never a name: without the clone nothing matches.
        NodeFS.rmSync(NodePath.join(roots.umbrella, "repositories"), {
          recursive: true,
          force: true,
        });
        yield* read(true);
        yield* settle("umbrella", { goal: "SpecWithCode desktop app" }); // persi-rename-keep: repository name
        assert.equal(yield* note("assistant", "assistant-coordinator"), "");
      } finally {
        forgetProjectRepositories();
        NodeFS.rmSync(base, { recursive: true, force: true });
      }
    }).pipe(Effect.provide(layer)),
);
