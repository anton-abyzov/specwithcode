import { describe, expect, it } from "@effect/vitest";
import type { ModelSelection, ScheduledTaskUpsertInput } from "@specweave-studio/contracts";
import { MEMORY_DREAM_PROMPT } from "@specweave-studio/shared/routineTemplates";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as Persistence from "../persistence/Sqlite.ts";
import { ScheduledTaskService } from "../scheduledTasks/ScheduledTaskService.ts";
import {
  MEMORY_DREAM_MIN_FILES,
  type MemoryDreamSetupInput,
  memoryDreamSetupSteps,
  runOnce,
} from "./MemoryDreamSetup.ts";

const MODEL = { instanceId: "claudeAgent", model: "claude-opus-5-5" } as ModelSelection;
const project = (projectId: string, overrides: Record<string, unknown> = {}) => ({
  projectId,
  deletedAt: null,
  workspaceRoot: "/work/project" as string | null,
  defaultModelSelection: MODEL as ModelSelection | null,
  workspaceSettings: { kind: "code" } as { kind?: string; archived?: boolean; paused?: boolean },
  ...overrides,
});
const base: MemoryDreamSetupInput = {
  projects: [
    project("big"),
    project("small"),
    project("aide", { workspaceSettings: { kind: "personal" } }),
  ],
  memoryFiles: new Map([
    ["big", 183],
    ["small", MEMORY_DREAM_MIN_FILES],
    ["aide", 31],
  ]),
  setUp: new Set(),
  tasks: [],
};

describe("memoryDreamSetupSteps", () => {
  it("sets the routine up for every project past the threshold, the assistant included", () => {
    expect(memoryDreamSetupSteps(base)).toEqual([
      { kind: "create", projectId: "big", model: MODEL },
      { kind: "create", projectId: "aide", model: MODEL },
    ]);
  });

  it("sets it up once: a routine the person removed is not made again", () => {
    expect(memoryDreamSetupSteps({ ...base, setUp: new Set(["big", "aide"]) })).toEqual([]);
  });

  it("only remembers a routine the project already has", () => {
    for (const task of [
      { projectId: "big", title: "Memory Dream", prompt: "anything" },
      { projectId: "big", title: "Tidy memory", prompt: " /memory-dream keep video notes" },
      { projectId: "big", title: "Tidy memory", prompt: MEMORY_DREAM_PROMPT },
    ])
      expect(memoryDreamSetupSteps({ ...base, tasks: [task] })[0]).toEqual({
        kind: "mark",
        projectId: "big",
      });
    // Another project's routine does not count.
    expect(
      memoryDreamSetupSteps({
        ...base,
        tasks: [{ projectId: "small", title: "Memory Dream", prompt: "/memory-dream" }],
      })[0],
    ).toMatchObject({ kind: "create", projectId: "big" });
  });

  it("waits for a model and leaves deleted, archived and paused projects alone", () => {
    const steps = memoryDreamSetupSteps({
      ...base,
      projects: [
        project("big", { defaultModelSelection: null }),
        project("gone", { deletedAt: "2026-12-01T00:00:00.000Z" }),
        project("archived", { workspaceSettings: { archived: true } }),
        project("paused", { workspaceSettings: { paused: true } }),
      ],
      memoryFiles: new Map([
        ["big", 183],
        ["gone", 183],
        ["archived", 183],
        ["paused", 183],
      ]),
    });
    expect(steps).toEqual([]);
  });

  it("leaves chats and a linked assistant's resting seat alone", () => {
    const linked = (routineOwner: boolean) => ({
      kind: "personal",
      logicalProject: { members: [{}, {}] },
      coordinatorBinding: { routineOwner },
    });
    const steps = memoryDreamSetupSteps({
      ...base,
      projects: [
        project("chat", { workspaceRoot: null }),
        project("resting", { workspaceSettings: linked(false) }),
        project("running", { workspaceSettings: linked(true) }),
      ],
      memoryFiles: new Map([
        ["chat", 183],
        ["resting", 183],
        ["running", 183],
      ]),
    });
    expect(steps).toEqual([{ kind: "create", projectId: "running", model: MODEL }]);
  });
});

const harness = (projects: ReadonlyArray<ReturnType<typeof project>>) => {
  const upserts: ScheduledTaskUpsertInput[] = [];
  const layer = Layer.mergeAll(
    Layer.mock(ProjectStore.ProjectStoreV2)({
      list: () => Effect.succeed(projects as never),
    }),
    Layer.mock(ScheduledTaskService)({
      list: () => Effect.succeed({ tasks: [] } as never),
      upsert: (input) =>
        Effect.sync(() => {
          upserts.push(input);
          return { task: {} } as never;
        }),
    }),
  ).pipe(Layer.provideMerge(Persistence.layerMemory));
  return { upserts, layer };
};

const fill = (projectId: string, files: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    for (let n = 0; n < files; n++)
      yield* sql`INSERT INTO project_memory (project_id,name,content,revision,updated_at,byte_length) VALUES (${projectId},${`decision_${n}.md`},'x',1,'2026-12-06T00:00:00.000Z',1)`;
  });

it.effect(
  "creates one weekly routine in its own thread for a large memory, then never again",
  () => {
    const h = harness([project("big"), project("small")]);
    return Effect.gen(function* () {
      yield* fill("big", MEMORY_DREAM_MIN_FILES + 1);
      yield* fill("small", MEMORY_DREAM_MIN_FILES);
      yield* runOnce;
      yield* runOnce;
      expect(h.upserts).toEqual([
        expect.objectContaining({
          commandId: "memory-dream:big",
          title: "Memory Dream",
          prompt: "/memory-dream",
          enabled: true,
          schedule: { type: "fixed_time", timeOfDay: "03:00", weekdays: [0] },
          projectId: "big",
          ownThread: true,
          modelSelection: MODEL,
          runtimeMode: "auto-accept-edits",
        }),
      ]);
      const sql = yield* SqlClient.SqlClient;
      expect(yield* sql`SELECT project_id AS "projectId" FROM project_memory_dream`).toEqual([
        { projectId: "big" },
      ]);
    }).pipe(Effect.provide(h.layer));
  },
);

it.effect("does nothing while no project's memory is large", () => {
  const h = harness([project("small")]);
  return Effect.gen(function* () {
    yield* fill("small", 3);
    yield* runOnce;
    expect(h.upserts).toEqual([]);
  }).pipe(Effect.provide(h.layer));
});
