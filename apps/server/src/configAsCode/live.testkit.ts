// @effect-diagnostics preferSchemaOverJson:off - a fake app compares stored values by their JSON text.
import * as Effect from "effect/Effect";

import { type LiveTransports, LiveWorkspaceError } from "./live.ts";

type Json = Readonly<Record<string, unknown>>;
type Row = Record<string, unknown>;

/** An app held in memory: enough of each call for a plan to read and change it. */
export interface FakeApp {
  readonly transports: LiveTransports;
  readonly projects: Array<Row>;
  readonly tasks: Array<Row>;
  readonly connections: Map<string, Array<Row>>;
  readonly skills: Map<string, Array<string>>;
  settings: Row;
  /** Every changing call, in order, as `name` and what it was given. */
  readonly writes: Array<{ readonly call: string; readonly input: unknown }>;
  /** Makes the next call with this name fail with this reason. */
  readonly failNext: Map<string, string>;
  /** Tools a connection offers once checked, by connection id. */
  readonly offeredTools: Map<string, ReadonlyArray<string>>;
  /** Ids of the projects that have threads, which the app deletes only when forced. */
  readonly projectsWithThreads: Set<string>;
}

const refuse = (reason: string) => Effect.fail(new LiveWorkspaceError({ reason }));

export const makeFakeApp = (
  seed: {
    readonly projects?: ReadonlyArray<Row>;
    readonly tasks?: ReadonlyArray<Row>;
    readonly settings?: Row;
    readonly providers?: ReadonlyArray<string>;
  } = {},
): FakeApp => {
  let nextId = 1;
  const app: FakeApp = {
    projects: [...(seed.projects ?? [])],
    tasks: [...(seed.tasks ?? [])],
    connections: new Map(),
    skills: new Map(),
    settings: {
      modelLanes: { routine: [], complex: [] },
      adversarialReview: { reviewers: [], autoOnFeatureComplete: false },
      skillInstallScope: "project",
      projectSettingsOverrides: {},
      ...seed.settings,
    },
    writes: [],
    failNext: new Map(),
    offeredTools: new Map(),
    projectsWithThreads: new Set(),
    transports: undefined as unknown as LiveTransports,
  };
  const guarded = <A>(call: string, input: unknown, run: () => A) =>
    Effect.suspend(() => {
      const failure = app.failNext.get(call);
      if (failure !== undefined) {
        app.failNext.delete(call);
        return refuse(failure);
      }
      app.writes.push({ call, input });
      return Effect.sync(run);
    });
  const connectionsOf = (projectId: string) => {
    const rows = app.connections.get(projectId) ?? [];
    app.connections.set(projectId, rows);
    return rows;
  };
  const connection = (input: Json) => {
    const row = connectionsOf(String(input.projectId)).find((entry) => entry.id === input.id);
    return row !== undefined && row.revision === input.expectedRevision ? row : undefined;
  };
  const taskResult = (task: Row) => {
    const schedule = task.schedule as Row;
    const signature = schedule.type === "webhook" ? (schedule.signature as Row | null) : null;
    const { secret: _secret, ...shown } = signature ?? {};
    return {
      ...task,
      schedule: signature === null ? schedule : { ...schedule, signature: shown },
      ...(schedule.type === "webhook"
        ? { webhookSignature: task.secret === undefined ? "none" : "set" }
        : {}),
      secret: undefined,
    };
  };
  const applyTask = (task: Row, args: Json) => {
    for (const key of ["title", "prompt", "enabled", "ownThread"] as const) {
      if (args[key] !== undefined) task[key] = args[key];
    }
    for (const key of ["check", "brief"] as const) {
      if (args[key] === null) delete task[key];
      else if (args[key] !== undefined) task[key] = args[key];
    }
    if (args.modelSelection === null) delete task.pinnedModel;
    else if (args.modelSelection !== undefined) task.pinnedModel = args.modelSelection;
    if (args.schedule !== undefined) {
      const schedule = args.schedule as Row;
      const signature = schedule.signature as Row | null | undefined;
      if (schedule.type === "webhook" && signature != null) {
        if (signature.secret !== undefined) task.secret = signature.secret;
      } else {
        delete task.secret;
      }
      task.schedule = schedule;
    }
  };
  const transports: LiveTransports = {
    projects: Effect.sync(() => app.projects),
    newId: Effect.sync(() => `project-new-${nextId++}`),
    settings: Effect.sync(() => app.settings),
    providers: Effect.succeed(
      (seed.providers ?? ["codex", "claudeAgent", "gemini"]).map((instanceId) => ({
        instanceId,
        driver: instanceId,
      })),
    ),
    mutateProject: (command) =>
      command.type === "project.delete" &&
      app.projectsWithThreads.has(String(command.projectId)) &&
      (command.force !== true ||
        command.confirmationTitle !==
          app.projects.find((entry) => entry.id === command.projectId)?.title)
        ? refuse("The app did not change the project: invalid_command")
        : guarded("mutateProject", command, () => {
            if (command.type === "project.create") {
              app.projects.push({
                id: command.projectId,
                title: command.title,
                workspaceRoot: command.workspaceRoot,
                deletedAt: null,
              });
              return;
            }
            const project = app.projects.find((entry) => entry.id === command.projectId);
            if (project === undefined) return;
            if (command.type === "project.delete") {
              project.deletedAt = "2026-12-04T00:00:00.000Z";
              for (const task of app.tasks.filter((entry) => entry.projectId === project.id)) {
                app.tasks.splice(app.tasks.indexOf(task), 1);
              }
              return;
            }
            if (command.title !== undefined) project.title = command.title;
            if (command.defaultThreadEnvMode !== undefined) {
              project.defaultThreadEnvMode = command.defaultThreadEnvMode;
            }
          }),
    updateSettings: (patch) =>
      guarded("updateSettings", patch, () => {
        const { projectSettingsOverrideChanges: changes, ...rest } = patch;
        const next: Row = { ...app.settings };
        for (const [key, value] of Object.entries(rest)) {
          const current = next[key];
          if (key === "modelLanes") {
            // As the app does: the lanes are replaced whole, and one left out reads as empty.
            const lanes = value as Row;
            next[key] = { routine: lanes.routine ?? [], complex: lanes.complex ?? [] };
            continue;
          }
          next[key] =
            typeof value === "object" && value !== null && !Array.isArray(value)
              ? { ...(current as Row | undefined), ...(value as Row) }
              : value;
        }
        const overrides: Record<string, Row> = {
          ...(next.projectSettingsOverrides as Record<string, Row>),
        };
        for (const [projectId, change] of Object.entries((changes ?? {}) as Record<string, Row>)) {
          const entry: Row = { ...overrides[projectId], ...(change.set as Row | undefined) };
          for (const key of (change.clear as ReadonlyArray<string> | undefined) ?? []) {
            delete entry[key];
          }
          if (Object.keys(entry).length === 0) delete overrides[projectId];
          else overrides[projectId] = entry;
        }
        next.projectSettingsOverrides = overrides;
        app.settings = next;
      }),
    tool: (name, args) => {
      if (name === "list_scheduled_tasks") {
        return Effect.sync(() => ({ tasks: app.tasks.map(taskResult) }));
      }
      return guarded(name, args, () => {
        if (name === "schedule_task") {
          const task: Row = {
            scheduledTaskId: `routine-new-${nextId++}`,
            projectId: args.projectId,
            boundThreadId: null,
            lastRunStatus: "never",
            nextRunAt: null,
            enabled: true,
          };
          applyTask(task, args);
          app.tasks.push(task);
          return taskResult(task);
        }
        const task = app.tasks.find((entry) => entry.scheduledTaskId === args.scheduledTaskId);
        if (task === undefined) return {};
        if (name === "delete_scheduled_task") {
          app.tasks.splice(app.tasks.indexOf(task), 1);
          return { deleted: true };
        }
        applyTask(task, args);
        return taskResult(task);
      });
    },
    connections: (projectId) => Effect.sync(() => connectionsOf(projectId)),
    saveConnection: (input) =>
      Effect.suspend(() => {
        const rows = connectionsOf(String(input.projectId));
        const previous = rows.find((entry) => entry.id === input.id);
        if ((previous?.revision ?? null) !== input.expectedRevision) {
          return refuse("That connection changed since it was read.");
        }
        const config = input.config as Row;
        const unchanged =
          previous !== undefined &&
          previous.status !== "revoked" &&
          JSON.stringify([previous.name, previous.command, previous.args, previous.envKeys]) ===
            JSON.stringify([config.name, config.command, config.args, config.envKeys]);
        const tools = unchanged ? (previous.tools as ReadonlyArray<Row>) : [];
        const allowed = input.allowedTools as ReadonlyArray<string>;
        if (
          allowed.some((tool) => !tools.some((entry) => entry.name === tool)) ||
          (allowed.length > 0 && previous?.status !== "ready")
        ) {
          return refuse("The connection does not offer those tools.");
        }
        return guarded("saveConnection", input, () => {
          const row: Row = {
            id: input.id,
            ...config,
            revision: Number(previous?.revision ?? 0) + 1,
            status: unchanged ? previous.status : "configured",
            checkedAt: null,
            tools,
            allowedTools: allowed,
            credentials: unchanged ? previous.credentials : {},
          };
          if (previous === undefined) rows.push(row);
          else rows[rows.indexOf(previous)] = row;
          return row;
        });
      }),
    checkConnection: (input) =>
      Effect.suspend(() => {
        const row = connection(input);
        if (row === undefined) return refuse("That connection changed since it was read.");
        return guarded("checkConnection", input, () => {
          const offered = app.offeredTools.get(String(input.id));
          row.revision = Number(row.revision) + 1;
          row.status = offered === undefined ? "unavailable" : "ready";
          row.tools = (offered ?? []).map((name) => ({ name, description: "", inputSchema: {} }));
          return row;
        });
      }),
    revokeConnection: (input) =>
      Effect.suspend(() => {
        const row = connection(input);
        if (row === undefined) return refuse("That connection changed since it was read.");
        return guarded("revokeConnection", input, () => {
          row.revision = Number(row.revision) + 1;
          row.status = "revoked";
          row.tools = [];
          row.allowedTools = [];
          row.credentials = {};
          return row;
        });
      }),
    setConnectionCredential: (input) =>
      Effect.suspend(() => {
        const row = connection(input);
        if (row === undefined) return refuse("That connection changed since it was read.");
        // The value is kept out of the write log, as the app keeps it out of every answer.
        return guarded("setConnectionCredential", { ...input, value: "<hidden>" }, () => {
          row.credentials = { ...(row.credentials as Row), [String(input.envKey)]: input.value };
          return row;
        });
      }),
    skills: (projectId) => Effect.sync(() => app.skills.get(projectId) ?? []),
    installSkill: (input) =>
      guarded("installSkill", input, () => {
        app.skills.set(input.projectId, [...(app.skills.get(input.projectId) ?? []), input.skill]);
        return null;
      }),
  };
  return Object.assign(app, { transports });
};
