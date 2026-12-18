// What the app answers is foreign data read as unknown, then checked by hand.
// @effect-diagnostics preferSchemaOverJson:off
/**
 * The running app as a {@link LiveWorkspaceSnapshot}, and each plan operation
 * as calls the app already offers.
 *
 * Nothing new is added to the app for this: projects go through its project
 * route, routines through the schedule tools, model tracks and the skill
 * install scope through its settings, connections and skills through their own
 * calls. So the app's own checks, limits and refusals apply to every change a
 * manifest makes, exactly as they do in Settings.
 *
 * {@link LiveTransports} is the seam: the command line supplies the real
 * calls, tests supply an app held in memory.
 *
 * @module configAsCode/live
 */
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  type DesiredRoutine,
  type LiveConnection,
  type LiveProject,
  type LiveRoutine,
  type LiveWorkspaceSnapshot,
  type RoutineTrigger,
  type TrackRow,
  type Tracks,
  splitModel,
  trackRow,
} from "./model.ts";
import { type Operation } from "./plan.ts";
import { MACHINE_SCOPE } from "./state.ts";

export class LiveWorkspaceError extends Schema.TaggedError<LiveWorkspaceError>()(
  "LiveWorkspaceError",
  { reason: Schema.String },
) {
  override get message(): string {
    return this.reason;
  }
}

type Call<A = unknown> = Effect.Effect<A, LiveWorkspaceError>;
type Json = Readonly<Record<string, unknown>>;

/** The app's calls a plan needs, each named for what it reaches. */
export interface LiveTransports {
  /** One of the app's own tools, such as `list_scheduled_tasks`. */
  readonly tool: (name: string, args: Json) => Call;
  /** `GET /api/projects`: the projects, deleted ones included. */
  readonly projects: Call<ReadonlyArray<Json>>;
  /** `POST /api/projects/mutate`, without the ids the transport adds. */
  readonly mutateProject: (command: Json) => Call<void>;
  readonly newId: Call<string>;
  readonly settings: Call<Json>;
  readonly updateSettings: (patch: Json) => Call<void>;
  /** Provider instances the machine can run, each with the driver behind it. */
  readonly providers: Call<ReadonlyArray<{ readonly instanceId: string; readonly driver: string }>>;
  readonly connections: (projectId: string) => Call<ReadonlyArray<Json>>;
  /** Saves a connection and answers with it as stored. */
  readonly saveConnection: (input: Json) => Call<Json>;
  readonly checkConnection: (input: Json) => Call<Json>;
  readonly revokeConnection: (input: Json) => Call<Json>;
  readonly setConnectionCredential: (input: Json) => Call<Json>;
  /** Names of the skills installed for a project. */
  readonly skills: (projectId: string) => Call<ReadonlyArray<string>>;
  /** Installs one skill and answers with why it failed, or null. */
  readonly installSkill: (input: {
    readonly projectId: string;
    readonly repo: string;
    readonly skill: string;
  }) => Call<string | null>;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown, fallback = ""): string =>
  typeof value === "string" ? value : fallback;
const records = (value: unknown): ReadonlyArray<Record<string, unknown>> =>
  Array.isArray(value) ? value.filter(isRecord) : [];
const strings = (value: unknown): ReadonlyArray<string> =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];

/** The setting key each track is stored under. `review` is the reviewer order. */
const LANE_OF = { daily: "routine", complex: "complex" } as const;

/** A saved model selection as a track row; null when it is not one. */
export const rowOfSelection = (selection: unknown): TrackRow | null => {
  if (!isRecord(selection)) return null;
  const instance = text(selection.instanceId, text(selection.provider));
  const model = text(selection.model);
  if (instance.length === 0 || model.length === 0) return null;
  const options: Record<string, string | boolean> = {};
  for (const option of records(selection.options)) {
    // Off is the option's absence, so a stored false is the same as none.
    if (typeof option.id !== "string" || option.value === false) continue;
    if (typeof option.value === "string" || typeof option.value === "boolean") {
      options[option.id] = option.value;
    }
  }
  return trackRow(`${instance}/${model}`, options);
};

export const selectionOfRow = (row: TrackRow): Json => {
  const split = splitModel(row.model);
  const options = Object.entries(row.options).map(([id, value]) => ({ id, value }));
  return {
    instanceId: split?.provider ?? row.model,
    model: split?.model ?? row.model,
    ...(options.length === 0 ? {} : { options }),
  };
};

const rowsOf = (value: unknown): ReadonlyArray<TrackRow> | undefined =>
  Array.isArray(value)
    ? value.map(rowOfSelection).filter((row): row is TrackRow => row !== null)
    : undefined;

/** The tracks in one settings scope: the machine's settings, or a project's own. */
export const tracksOfSettings = (scope: unknown): Tracks => {
  if (!isRecord(scope)) return {};
  const lanes = isRecord(scope.modelLanes) ? scope.modelLanes : {};
  const review = isRecord(scope.adversarialReview) ? scope.adversarialReview : {};
  const daily = rowsOf(lanes.routine);
  const complex = rowsOf(lanes.complex);
  const reviewers = rowsOf(review.reviewers);
  return {
    ...(daily === undefined ? {} : { daily }),
    ...(complex === undefined ? {} : { complex }),
    ...(reviewers === undefined ? {} : { review: reviewers }),
  };
};

/** The settings patch that makes one scope's tracks what an operation asks. */
export const tracksPatch = (
  operation: Extract<Operation, { type: "tracks" }>,
  project: { readonly id: string; readonly current: unknown } | null,
  /** The machine's settings as they are, for a machine-scope operation. */
  machine?: unknown,
): Json => {
  const lanes: Record<string, unknown> = {};
  for (const name of ["daily", "complex"] as const) {
    const rows = operation.set[name];
    if (rows !== undefined) lanes[LANE_OF[name]] = rows.map(selectionOfRow);
  }
  const reviewers = operation.set.review?.map(selectionOfRow);
  if (project === null) {
    // The app replaces both lists and reads a lane left out as empty, so the
    // lane this operation does not set is sent back as it is, with the Complex
    // flags. A config `complex` list, `[]` included, is never empty by choice:
    // `[]` stays the built-in order.
    const kept = isRecord(machine) && isRecord(machine.modelLanes) ? machine.modelLanes : {};
    const complexSet = lanes.complex === undefined ? {} : { complexEmpty: false };
    return {
      ...(Object.keys(lanes).length === 0
        ? {}
        : { modelLanes: { ...kept, ...lanes, ...complexSet } }),
      ...(reviewers === undefined ? {} : { adversarialReview: { reviewers } }),
    };
  }
  // A project's own tracks are one stored value per setting, so each is sent whole:
  // what it has now, with the tracks this operation sets or drops.
  const current = isRecord(project.current) ? project.current : {};
  const set: Record<string, unknown> = {};
  const clear: Array<string> = [];
  const laneNames = (["daily", "complex"] as const).filter(
    (name) => operation.set[name] !== undefined || operation.clear.includes(name),
  );
  if (laneNames.length > 0) {
    const next: Record<string, unknown> = {
      ...(isRecord(current.modelLanes) ? current.modelLanes : {}),
      ...lanes,
    };
    for (const name of operation.clear) {
      if (name !== "review") delete next[LANE_OF[name]];
    }
    // The empty-by-choice mark goes with the project's own Complex list, which
    // this operation set or dropped; the Daily fallback switch is kept.
    if (laneNames.includes("complex")) delete next.complexEmpty;
    if (Object.keys(next).length === 0) clear.push("modelLanes");
    else set.modelLanes = next;
  }
  if (reviewers !== undefined || operation.clear.includes("review")) {
    const { reviewers: _dropped, ...rest } = isRecord(current.adversarialReview)
      ? current.adversarialReview
      : {};
    const next = { ...rest, ...(reviewers === undefined ? {} : { reviewers }) };
    if (Object.keys(next).length === 0) clear.push("adversarialReview");
    else set.adversarialReview = next;
  }
  return {
    projectSettingsOverrideChanges: {
      [project.id]: {
        ...(Object.keys(set).length === 0 ? {} : { set }),
        ...(clear.length === 0 ? {} : { clear }),
      },
    },
  };
};

const withoutNulls = (value: Json): Json =>
  Object.fromEntries(
    Object.entries(value).filter(([, inner]) => inner !== null && inner !== undefined),
  );

/** A stored trigger in the manifest's terms; null for one this build does not know. */
export const triggerOfSchedule = (schedule: unknown): RoutineTrigger | null => {
  if (!isRecord(schedule)) return null;
  switch (schedule.type) {
    case "interval":
      return typeof schedule.everyMs === "number"
        ? { type: "interval", everyMs: schedule.everyMs }
        : null;
    case "fixed_time": {
      const weekdays = Array.isArray(schedule.weekdays)
        ? schedule.weekdays.filter((day): day is number => typeof day === "number")
        : [];
      return {
        type: "fixed_time",
        timeOfDay: text(schedule.timeOfDay),
        ...(weekdays.length === 0 ? {} : { weekdays }),
      };
    }
    case "monthly":
      return typeof schedule.dayOfMonth === "number"
        ? { type: "monthly", dayOfMonth: schedule.dayOfMonth, timeOfDay: text(schedule.timeOfDay) }
        : null;
    case "once":
      return { type: "once", at: text(schedule.at) };
    case "manual":
      return { type: "manual" };
    case "webhook": {
      const signature = isRecord(schedule.signature) ? schedule.signature : null;
      return {
        type: "webhook",
        signature:
          signature === null
            ? null
            : {
                header: text(signature.header),
                encoding: signature.encoding === "base64" ? "base64" : "hex",
                prefix: text(signature.prefix),
              },
        maxDeliveryAgeMinutes:
          typeof schedule.maxDeliveryAgeMinutes === "number"
            ? schedule.maxDeliveryAgeMinutes
            : null,
        github: isRecord(schedule.github) ? withoutNulls(schedule.github) : null,
      };
    }
    default:
      return null;
  }
};

/** A routine as the schedule tools list it; null for one a manifest cannot describe. */
export const routineOfTask = (task: Json): LiveRoutine | null => {
  const trigger = triggerOfSchedule(task.schedule);
  const id = text(task.scheduledTaskId);
  if (trigger === null || id.length === 0) return null;
  const check = isRecord(task.check) ? task.check : null;
  const brief = isRecord(task.brief) ? task.brief : null;
  return {
    id,
    name: text(task.title),
    prompt: text(task.prompt),
    enabled: task.enabled === true,
    trigger,
    check:
      check === null
        ? null
        : {
            command: text(check.command),
            ...(typeof check.timeoutMs === "number" ? { timeoutMs: check.timeoutMs } : {}),
            ...(check.stopAfterPass === true ? { stopAfterPass: true } : {}),
          },
    brief:
      brief === null
        ? null
        : {
            inputs: records(brief.inputs).map((input) => ({
              label: text(input.label),
              location: text(input.location),
            })),
            output: typeof brief.output === "string" ? brief.output : null,
            prepareOnly: brief.prepareOnly === true,
          },
    model: rowOfSelection(task.pinnedModel),
    signatureSecretSet: task.webhookSignature === "set",
    ...(typeof task.definitionHash === "string" ? { definitionHash: task.definitionHash } : {}),
    // A routine with no thread of its own belongs to the thread it is bound to.
    ownThread: task.ownThread === true || task.boundThreadId === null,
  };
};

/** The trigger a schedule tool takes. `secret` is sent only when it must be written. */
export const scheduleOfRoutine = (routine: DesiredRoutine, secret: string | null): Json => {
  const { trigger } = routine;
  if (trigger.type !== "webhook") return trigger;
  return {
    type: "webhook",
    signature:
      trigger.signature === null
        ? null
        : { ...trigger.signature, ...(secret === null ? {} : { secret }) },
    maxDeliveryAgeMinutes: trigger.maxDeliveryAgeMinutes,
    github: trigger.github,
  };
};

const connectionOf = (row: Json): LiveConnection => ({
  id: text(row.id),
  name: text(row.name),
  command: text(row.command),
  args: strings(row.args),
  envKeys: strings(row.envKeys),
  allowedTools: strings(row.allowedTools),
  revision: typeof row.revision === "number" ? row.revision : 0,
  status: text(row.status, "configured"),
  tools: records(row.tools).map((tool) => text(tool.name)),
});

/** What a run of operations is given besides the operation itself. */
export interface ApplyContext {
  /** The value a reference names, read on this machine. Called only for a write. */
  readonly secret: (secretRef: string) => Call<string>;
  /** Whether deleting a project may delete the threads it still has. */
  readonly deleteThreads?: boolean;
}

export interface LiveWorkspace {
  /** Everything a plan compares against, for the projects in `folders` (all when left out). */
  readonly snapshot: (input: {
    readonly environmentId: string;
    readonly folders?: ReadonlyArray<string>;
  }) => Call<LiveWorkspaceSnapshot>;
  /** Runs one operation; answers with the id of what it created, when it created something. */
  readonly run: (operation: Operation, context: ApplyContext) => Call<{ readonly id?: string }>;
}

export const makeLiveWorkspace = (transports: LiveTransports): LiveWorkspace => {
  const activeProjects = transports.projects.pipe(
    Effect.map((projects) =>
      projects.filter((project) => project.deletedAt === null || project.deletedAt === undefined),
    ),
  );

  const projectIdOf = (folder: string) =>
    activeProjects.pipe(
      Effect.flatMap((projects) => {
        const found = projects.find((project) => project.workspaceRoot === folder);
        return found === undefined
          ? Effect.fail(
              new LiveWorkspaceError({ reason: `No project on this machine is at ${folder}.` }),
            )
          : Effect.succeed(text(found.id));
      }),
    );

  const overridesOf = (settings: Json, projectId: string): unknown =>
    isRecord(settings.projectSettingsOverrides)
      ? settings.projectSettingsOverrides[projectId]
      : undefined;

  const snapshot: LiveWorkspace["snapshot"] = (input) =>
    Effect.gen(function* () {
      const settings = yield* transports.settings;
      const providers = yield* transports.providers;
      const all = yield* activeProjects;
      // Config is keyed by folder, so a project with no folder has no entry yet.
      const chosen = all.filter(
        (project) =>
          typeof project.workspaceRoot === "string" &&
          project.workspaceRoot !== "" &&
          (input.folders === undefined || input.folders.includes(project.workspaceRoot)),
      );
      const listed = yield* transports.tool("list_scheduled_tasks", {});
      const tasks = isRecord(listed) ? records(listed.tasks) : [];
      const webhooks = tasks.filter(
        (task) => isRecord(task.schedule) && task.schedule.type === "webhook",
      );
      const projects = yield* Effect.forEach(chosen, (project) =>
        Effect.gen(function* () {
          const id = text(project.id);
          const connections = yield* transports.connections(id);
          const skills = yield* transports.skills(id);
          return {
            id,
            name: text(project.title),
            folder: text(project.workspaceRoot),
            worktrees:
              project.defaultThreadEnvMode === "worktree"
                ? true
                : project.defaultThreadEnvMode === "local"
                  ? false
                  : undefined,
            tracks: tracksOfSettings(overridesOf(settings, id)),
            routines: tasks
              .filter((task) => task.projectId === id)
              .map(routineOfTask)
              .filter((routine): routine is LiveRoutine => routine !== null),
            connections: connections.map(connectionOf),
            skills,
          } satisfies LiveProject;
        }),
      );
      const machine = tracksOfSettings(settings);
      return {
        environmentId: input.environmentId,
        tracks: {
          daily: machine.daily ?? [],
          complex: machine.complex ?? [],
          review: machine.review ?? [],
        },
        skillInstallScope: settings.skillInstallScope === "user" ? "user" : "project",
        projects,
        providers: providers.map((provider) => provider.instanceId),
        providerDrivers: Object.fromEntries(
          providers.map((provider) => [provider.instanceId, provider.driver]),
        ),
        // A webhook routine the app gave no public URL means the machine has none to give.
        // With no webhook routine yet there is nothing to tell by.
        webhooksReachable:
          webhooks.length === 0
            ? null
            : webhooks.some((task) => typeof task.webhookUrl === "string"),
      } satisfies LiveWorkspaceSnapshot;
    });

  const routineArguments = (routine: DesiredRoutine, secret: string | null): Json => ({
    title: routine.name,
    prompt: routine.prompt,
    schedule: scheduleOfRoutine(routine, secret),
    enabled: routine.enabled,
    ownThread: true,
  });

  const saveConnection = (
    operation: Extract<Operation, { type: "connection.save" }>,
    context: ApplyContext,
  ) =>
    Effect.gen(function* () {
      const projectId = yield* projectIdOf(operation.folder);
      const { connection } = operation;
      const existing = (yield* transports.connections(projectId))
        .map(connectionOf)
        .find((candidate) => candidate.id === connection.id);
      const sameKeys =
        existing !== undefined &&
        JSON.stringify([...existing.envKeys].toSorted()) ===
          JSON.stringify([...connection.envKeys].toSorted());
      const config = {
        name: connection.name,
        command: connection.command,
        args: connection.args,
        // The app tells a changed command by the order of these too, and drops the stored
        // values of a changed one, so the same names go back in the order it has them.
        envKeys: sameKeys && existing !== undefined ? existing.envKeys : connection.envKeys,
      };
      const sameConfig =
        existing !== undefined &&
        existing.status !== "revoked" &&
        existing.command === config.command &&
        existing.name === config.name &&
        JSON.stringify(existing.args) === JSON.stringify(config.args) &&
        sameKeys;
      let revision = operation.expectedRevision;
      let stored = existing;
      if (!sameConfig) {
        // A new command starts with no tools allowed; they are allowed once it has been checked.
        stored = connectionOf(
          yield* transports.saveConnection({
            projectId,
            id: connection.id,
            expectedRevision: revision,
            config,
            allowedTools: [],
          }),
        );
        revision = stored.revision;
      }
      for (const envKey of operation.writeEnv) {
        const reference = connection.env[envKey];
        if (reference === null || reference === undefined) continue;
        const value = yield* context.secret(reference.secretRef);
        stored = connectionOf(
          yield* transports.setConnectionCredential({
            projectId,
            id: connection.id,
            expectedRevision: revision,
            envKey,
            value,
          }),
        );
        revision = stored.revision;
      }
      const allowed = [...(stored?.allowedTools ?? [])].toSorted();
      if (JSON.stringify(allowed) === JSON.stringify(connection.allowedTools)) return {};
      if (connection.allowedTools.length > 0 && stored?.status !== "ready") {
        stored = connectionOf(
          yield* transports.checkConnection({
            projectId,
            id: connection.id,
            expectedRevision: revision,
          }),
        );
        revision = stored.revision;
        const missing = connection.allowedTools.filter((tool) => !stored?.tools.includes(tool));
        if (stored.status !== "ready" || missing.length > 0) {
          return yield* new LiveWorkspaceError({
            reason:
              stored.status !== "ready"
                ? `Connection "${connection.id}" was saved but did not start, so no tool could be allowed. Check its command and variables, then apply again.`
                : `Connection "${connection.id}" was saved but does not offer ${missing.join(", ")}, so those tools could not be allowed.`,
          });
        }
      }
      yield* transports.saveConnection({
        projectId,
        id: connection.id,
        expectedRevision: revision,
        config,
        allowedTools: connection.allowedTools,
      });
      return {};
    });

  const run: LiveWorkspace["run"] = (operation, context) =>
    Effect.gen(function* () {
      switch (operation.type) {
        case "tracks": {
          const settings = yield* transports.settings;
          if (operation.scope === MACHINE_SCOPE) {
            yield* transports.updateSettings(tracksPatch(operation, null, settings));
            return {};
          }
          const projectId = yield* projectIdOf(operation.scope);
          yield* transports.updateSettings(
            tracksPatch(operation, { id: projectId, current: overridesOf(settings, projectId) }),
          );
          return {};
        }
        case "skillInstallScope":
          yield* transports.updateSettings({ skillInstallScope: operation.value });
          return {};
        case "project.create": {
          const projectId = yield* transports.newId;
          const { project } = operation;
          yield* transports.mutateProject({
            type: "project.create",
            projectId,
            title: project.name,
            workspaceRoot: project.folder,
          });
          if (project.worktrees !== undefined) {
            yield* transports.mutateProject({
              type: "project.update",
              projectId,
              defaultThreadEnvMode: project.worktrees ? "worktree" : "local",
            });
          }
          return { id: projectId };
        }
        case "project.update":
          yield* transports.mutateProject({
            type: "project.update",
            projectId: operation.id,
            ...(operation.name === undefined ? {} : { title: operation.name }),
            ...(operation.worktrees === undefined
              ? {}
              : { defaultThreadEnvMode: operation.worktrees ? "worktree" : "local" }),
          });
          return {};
        case "project.delete":
          yield* transports
            .mutateProject({
              type: "project.delete",
              projectId: operation.id,
              // The app deletes a project that has threads only when told to, with its
              // title typed back. `apply --delete-threads` is that instruction.
              ...(context.deleteThreads ? { force: true, confirmationTitle: operation.name } : {}),
            })
            .pipe(
              Effect.mapError((error) =>
                context.deleteThreads === true
                  ? error
                  : // The app answers a project that still has threads with a bare refusal.
                    new LiveWorkspaceError({
                      reason: `${error.message} A project that still has threads is deleted only together with them: run apply again with --delete-threads to do that, or delete the project in the app.`,
                    }),
              ),
            );
          return {};
        case "routine.create": {
          const projectId = yield* projectIdOf(operation.folder);
          const { routine } = operation;
          const secret =
            routine.signatureSecret === null
              ? null
              : yield* context.secret(routine.signatureSecret.secretRef);
          const created = yield* transports.tool("schedule_task", {
            projectId,
            ...routineArguments(routine, secret),
            ...(routine.check === null ? {} : { check: routine.check }),
            ...(routine.brief === null ? {} : { brief: routine.brief }),
            ...(routine.model === null ? {} : { modelSelection: selectionOfRow(routine.model) }),
          });
          const id = isRecord(created) ? text(created.scheduledTaskId) : "";
          return id.length === 0 ? {} : { id };
        }
        case "routine.update": {
          const { routine } = operation;
          const secret =
            operation.writeSecret && routine.signatureSecret !== null
              ? yield* context.secret(routine.signatureSecret.secretRef)
              : null;
          yield* transports.tool("update_scheduled_task", {
            scheduledTaskId: operation.id,
            ...routineArguments(routine, secret),
            check: routine.check,
            brief: routine.brief,
            modelSelection: routine.model === null ? null : selectionOfRow(routine.model),
            ...(operation.definitionHash === undefined
              ? {}
              : { definitionHash: operation.definitionHash }),
          });
          return {};
        }
        case "routine.delete":
          yield* transports.tool("delete_scheduled_task", {
            scheduledTaskId: operation.id,
            ...(operation.definitionHash === undefined
              ? {}
              : { definitionHash: operation.definitionHash }),
          });
          return {};
        case "connection.save":
          return yield* saveConnection(operation, context);
        case "connection.delete": {
          const projectId = yield* projectIdOf(operation.folder);
          yield* transports.revokeConnection({
            projectId,
            id: operation.id,
            expectedRevision: operation.expectedRevision,
          });
          return {};
        }
        case "skill.install": {
          const projectId = yield* projectIdOf(operation.folder);
          const failure = yield* transports.installSkill({
            projectId,
            repo: operation.repo,
            skill: operation.name,
          });
          return failure === null
            ? {}
            : yield* new LiveWorkspaceError({
                reason: `The skill "${operation.name}" was not installed from ${operation.repo}: ${failure}`,
              });
        }
      }
    });

  return { snapshot, run };
};
