/**
 * The plan: a manifest, the running app and the state of earlier applies give
 * an ordered list of changes, plus everything that stops them.
 *
 * Nothing here reads or writes anything. `apply` runs the operations; `plan`
 * prints them.
 *
 * Three rules shape it:
 * - A resource the manifest never managed is left alone. Only an entry an
 *   earlier apply recorded can be deleted.
 * - Deleting a protected project or routine is refused, and a refusal stops
 *   the whole run. Protection ends in one apply, deletion is a later one.
 * - A secret is compared by its reference, never its value: it is written on
 *   create, when the reference or its version changes, or when the app holds
 *   none.
 *
 * @module configAsCode/plan
 */
import { durationText, UNCHECKED_TARGET } from "./manifest.ts";
import {
  type ConnectionSpec,
  type DesiredConnection,
  type DesiredProject,
  type DesiredRoutine,
  type DesiredWorkspace,
  type LiveConnection,
  type LiveProject,
  type LiveRoutine,
  type LiveWorkspaceSnapshot,
  type RoutineSpec,
  type RoutineTrigger,
  type SecretReference,
  type SkillInstallScope,
  type TrackName,
  type TrackRow,
  type Tracks,
  TRACK_NAMES,
  sameValue,
} from "./model.ts";
import {
  type StateEntry,
  type WorkspaceState,
  MACHINE_SCOPE,
  childKeys,
  connectionKey,
  projectKey,
  isRoutineKey,
  routineKey,
  tracksKey,
} from "./state.ts";
import { type PlanIssue, type RulesCheck, checkWiring } from "./wiring.ts";

export type Operation =
  | {
      readonly type: "tracks";
      /** `machine`, or the project's folder. */
      readonly scope: string;
      readonly set: Tracks;
      /** A project's own tracks to drop, so they follow the machine again. */
      readonly clear: ReadonlyArray<TrackName>;
    }
  | { readonly type: "skillInstallScope"; readonly value: SkillInstallScope }
  | { readonly type: "project.create"; readonly project: DesiredProject }
  | {
      readonly type: "project.update";
      readonly id: string;
      readonly folder: string;
      readonly name?: string;
      readonly worktrees?: boolean;
    }
  | { readonly type: "project.delete"; readonly id: string; readonly name: string }
  | { readonly type: "routine.create"; readonly folder: string; readonly routine: DesiredRoutine }
  | {
      readonly type: "routine.update";
      readonly id: string;
      readonly folder: string;
      readonly routine: DesiredRoutine;
      readonly writeSecret: boolean;
      readonly definitionHash?: string;
    }
  | { readonly type: "routine.delete"; readonly id: string; readonly definitionHash?: string }
  | {
      readonly type: "connection.save";
      readonly folder: string;
      readonly connection: DesiredConnection;
      /** Null creates it; a number replaces that revision. */
      readonly expectedRevision: number | null;
      /** The variables whose values `apply` reads and stores. */
      readonly writeEnv: ReadonlyArray<string>;
    }
  | {
      readonly type: "connection.delete";
      readonly folder: string;
      readonly id: string;
      readonly expectedRevision: number;
    }
  | {
      readonly type: "skill.install";
      readonly folder: string;
      readonly name: string;
      readonly repo: string;
    };

export type ChangeAction = "create" | "update" | "delete";

export interface Change {
  readonly action: ChangeAction;
  /** What changes, in words: `routine "Disk watch" in Shop`. */
  readonly label: string;
  /** One line per field that differs. A secret shows where it is read from, never its value. */
  readonly details: ReadonlyArray<string>;
  readonly operation: Operation;
  /** State to record once the operation succeeds; a create's id is filled in then. */
  readonly record?: { readonly key: string; readonly entry: StateEntry };
  /** State keys to drop once the operation succeeds. */
  readonly forget?: ReadonlyArray<string>;
}

export interface Plan {
  readonly changes: ReadonlyArray<Change>;
  /** Deletions the manifest's protection forbids. Any refusal stops the run. */
  readonly refusals: ReadonlyArray<PlanIssue>;
  readonly errors: ReadonlyArray<PlanIssue>;
  readonly warnings: ReadonlyArray<PlanIssue>;
  /** Things worth saying that stop nothing: an unchecked target, what is not managed. */
  readonly notes: ReadonlyArray<string>;
  /** State for resources already as the manifest asks, recorded by `apply` even when nothing changes. */
  readonly adopt: Readonly<Record<string, StateEntry>>;
  /** State keys whose resource is gone or no longer managed. */
  readonly forget: ReadonlyArray<string>;
}

export interface PlanChecks {
  /** Whether `apply` could read this `env:NAME` or `file:PATH` right now. */
  readonly secretAvailable: (secretRef: string) => boolean;
  readonly folderExists: (folder: string) => boolean;
  readonly rules?: RulesCheck;
  readonly now: number;
}

/** Why a manifest may not be planned against this machine, or null when it may. */
export const targetRefusal = (target: string, environmentId: string): string | null =>
  target === UNCHECKED_TARGET || target === environmentId
    ? null
    : `This file is for the machine ${target}, and this machine is ${environmentId}. Nothing was read or changed. Run it on that machine, or export a file for this one.`;

const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

export const describeTrigger = (trigger: RoutineTrigger): string => {
  switch (trigger.type) {
    case "interval":
      return `every ${durationText(trigger.everyMs)}`;
    case "fixed_time":
      return trigger.weekdays === undefined
        ? `at ${trigger.timeOfDay} daily`
        : `at ${trigger.timeOfDay} on ${trigger.weekdays.map((day) => WEEKDAYS[day]).join(",")}`;
    case "monthly":
      return `day ${trigger.dayOfMonth} at ${trigger.timeOfDay}`;
    case "once":
      return `once ${trigger.at}`;
    case "manual":
      return "manual";
    case "webhook":
      return trigger.signature === null ? "webhook" : "signed webhook";
  }
};

/** A trigger in the one form two equal triggers share: instants as ISO, days sorted. */
const normalTrigger = (trigger: RoutineTrigger): RoutineTrigger => {
  if (trigger.type === "once") {
    const at = Date.parse(trigger.at);
    // @effect-diagnostics-next-line globalDate:off - a pure rewrite of a stored instant, for comparison only.
    return { type: "once", at: Number.isFinite(at) ? new Date(at).toISOString() : trigger.at };
  }
  if (trigger.type === "fixed_time" && trigger.weekdays !== undefined) {
    const weekdays = [...new Set(trigger.weekdays)].toSorted((left, right) => left - right);
    // Every day of the week is the same as naming none.
    return weekdays.length === 7 || weekdays.length === 0
      ? { type: "fixed_time", timeOfDay: trigger.timeOfDay }
      : { ...trigger, weekdays };
  }
  return trigger;
};

const describeRow = (row: TrackRow | null): string => {
  if (row === null) return "the thread's model";
  const options = Object.entries(row.options).map(([id, value]) =>
    value === true ? id : `${id} ${String(value)}`,
  );
  return options.length === 0 ? row.model : `${row.model} (${options.join(", ")})`;
};

const describeRows = (rows: ReadonlyArray<TrackRow> | undefined): string =>
  rows === undefined
    ? "follows the machine"
    : rows.length === 0
      ? "the built-in order"
      : rows.map(describeRow).join(", ");

const short = (value: string) => {
  const flat = value.replace(/\s+/gu, " ").trim();
  return flat.length <= 60 ? flat : `${flat.slice(0, 59)}…`;
};

const routineDiff = (desired: RoutineSpec, live: RoutineSpec): ReadonlyArray<string> => {
  const lines: Array<string> = [];
  if (desired.name !== live.name) lines.push(`name: ${short(live.name)} -> ${short(desired.name)}`);
  if (desired.prompt !== live.prompt) lines.push("prompt: changed");
  if (desired.enabled !== live.enabled) lines.push(`turned ${desired.enabled ? "on" : "off"}`);
  if (!sameValue(normalTrigger(desired.trigger), normalTrigger(live.trigger))) {
    lines.push(`trigger: ${describeTrigger(live.trigger)} -> ${describeTrigger(desired.trigger)}`);
  }
  if (!sameValue(desired.check, live.check)) {
    lines.push(
      desired.check === null
        ? "check: removed"
        : `check: ${live.check === null ? "added" : "changed"} (${short(desired.check.command)})`,
    );
  }
  if (!sameValue(desired.brief, live.brief)) {
    lines.push(
      `brief: ${desired.brief === null ? "removed" : live.brief === null ? "added" : "changed"}`,
    );
  }
  if (!sameValue(desired.model, live.model)) {
    lines.push(`model: ${describeRow(live.model)} -> ${describeRow(desired.model)}`);
  }
  return lines;
};

const connectionDiff = (desired: ConnectionSpec, live: ConnectionSpec): ReadonlyArray<string> => {
  const lines: Array<string> = [];
  if (desired.name !== live.name) lines.push(`name: ${short(live.name)} -> ${short(desired.name)}`);
  if (desired.command !== live.command || !sameValue(desired.args, live.args)) {
    lines.push(`command: ${short([desired.command, ...desired.args].join(" "))}`);
  }
  if (!sameValue(desired.envKeys, [...live.envKeys].toSorted())) {
    lines.push(`variables: ${desired.envKeys.length === 0 ? "none" : desired.envKeys.join(", ")}`);
  }
  if (!sameValue(desired.allowedTools, [...live.allowedTools].toSorted())) {
    lines.push(
      `allowed tools: ${desired.allowedTools.length === 0 ? "none" : desired.allowedTools.length}`,
    );
  }
  return lines;
};

const sameReference = (left: SecretReference | undefined, right: SecretReference) =>
  left !== undefined &&
  left.secretRef === right.secretRef &&
  left.secretVersion === right.secretVersion;

const secretLine = (what: string, reference: SecretReference) =>
  `${what}: written from ${reference.secretRef} (the value is never shown)`;

export const buildPlan = (input: {
  readonly desired: DesiredWorkspace;
  readonly live: LiveWorkspaceSnapshot;
  readonly state: WorkspaceState;
  readonly checks: PlanChecks;
}): Plan => {
  const { desired, live, state, checks } = input;
  const wiring = checkWiring({
    desired,
    live,
    now: checks.now,
    ...(checks.rules === undefined ? {} : { rules: checks.rules }),
  });
  const errors: Array<PlanIssue> = [...wiring.errors];
  const warnings: Array<PlanIssue> = [...wiring.warnings];
  const refusals: Array<PlanIssue> = [];
  const notes: Array<string> = [];
  const creates: Array<Change> = [];
  const deletes: Array<Change> = [];
  const adopt: Record<string, StateEntry> = {};
  const forget: Array<string> = [];

  const guard = targetRefusal(desired.target, live.environmentId);
  if (guard !== null) {
    return {
      changes: [],
      refusals: [],
      errors: [{ path: "target", message: guard }],
      warnings: [],
      notes: [],
      adopt: {},
      forget: [],
    };
  }
  if (desired.target === UNCHECKED_TARGET) {
    notes.push(
      `The target is ${UNCHECKED_TARGET}: this file is applied to whichever machine runs it. This one is ${live.environmentId}.`,
    );
  }

  const needSecret = (reference: SecretReference, path: string) => {
    if (checks.secretAvailable(reference.secretRef)) return;
    errors.push({
      path,
      message: `${reference.secretRef} cannot be read on this machine, and this change needs it. ${
        reference.secretRef.startsWith("env:")
          ? "Set that variable for the command."
          : "Check the file exists and can be read."
      }`,
    });
  };

  const planTracks = (
    scope: string,
    wanted: Tracks,
    current: Tracks,
    label: string,
    clearable: boolean,
  ) => {
    const set: { -readonly [Name in TrackName]?: ReadonlyArray<TrackRow> } = {};
    const clear: Array<TrackName> = [];
    const details: Array<string> = [];
    const record: Record<string, StateEntry> = {};
    const dropped: Array<string> = [];
    for (const name of TRACK_NAMES) {
      const key = tracksKey(scope, name);
      const rows = wanted[name];
      if (rows === undefined) {
        if (state.resources[key] === undefined) continue;
        // No longer in the manifest: a project's own track goes back to the machine's.
        dropped.push(key);
        if (clearable && current[name] !== undefined) {
          clear.push(name);
          details.push(`${name}: ${describeRows(current[name])} -> follows the machine`);
        }
        continue;
      }
      record[key] = {};
      if (sameValue(rows, current[name])) continue;
      set[name] = rows;
      details.push(`${name}: ${describeRows(current[name])} -> ${describeRows(rows)}`);
    }
    if (details.length === 0) {
      Object.assign(adopt, record);
      forget.push(...dropped);
      return;
    }
    Object.assign(adopt, Object.fromEntries(Object.keys(record).map((key) => [key, {}])));
    creates.push({
      action: "update",
      label,
      details,
      operation: { type: "tracks", scope, set, clear },
      forget: dropped,
    });
  };

  planTracks(MACHINE_SCOPE, desired.tracks, live.tracks, "this machine's model tracks", false);

  if (
    desired.skillInstallScope !== undefined &&
    desired.skillInstallScope !== live.skillInstallScope
  ) {
    creates.push({
      action: "update",
      label: "where skills install",
      details: [`${live.skillInstallScope} -> ${desired.skillInstallScope}`],
      operation: { type: "skillInstallScope", value: desired.skillInstallScope },
    });
  }

  const planRoutines = (
    project: DesiredProject,
    liveProject: LiveProject | undefined,
    path: string,
  ) => {
    const claimed = new Set<string>();
    const candidates = liveProject?.routines ?? [];
    const recordedHere = Object.entries(state.resources).filter(([key]) =>
      isRoutineKey(key, project.folder),
    );
    // State keys an entry of the file answers for, so they are not read as dropped.
    const answered = new Set<string>(
      project.routines.map((routine) => routineKey(project.folder, routine.name, routine.id)),
    );
    // A routine an entry names by id is that entry's, wherever it stands in the list:
    // no entry without an id may take it by name or by an old record.
    const pinned = new Set(
      project.routines.flatMap((routine) => (routine.id === undefined ? [] : [routine.id])),
    );
    for (const [index, routine] of project.routines.entries()) {
      const at = `${path}.routines[${index}]`;
      const key = routineKey(project.folder, routine.name, routine.id);
      const direct = state.resources[key];
      const label = `routine "${routine.name}" in ${project.name}`;
      let match: LiveRoutine | undefined;
      const boundId = routine.id ?? direct?.id;
      if (boundId !== undefined) {
        match = candidates.find(
          (candidate) =>
            candidate.id === boundId &&
            !claimed.has(candidate.id) &&
            (routine.id !== undefined || !pinned.has(candidate.id)),
        );
      }
      if (match === undefined && routine.id !== undefined && liveProject !== undefined) {
        errors.push({
          path: `${at}.id`,
          message: `names routine ${routine.id}, which this project does not have. Remove the id to create the routine.`,
        });
        continue;
      }
      if (match === undefined) {
        const named = candidates.filter(
          (candidate) =>
            candidate.name === routine.name &&
            candidate.ownThread &&
            !claimed.has(candidate.id) &&
            !pinned.has(candidate.id),
        );
        if (named.length > 1) {
          errors.push({
            path: at,
            message: `${named.length} routines here are named "${routine.name}". Add id: with one of ${named.map((candidate) => candidate.id).join(", ")}.`,
          });
          continue;
        }
        [match] = named;
      }
      const secret = routine.signatureSecret;
      const base: StateEntry = { deletionProtection: routine.deletionProtection };
      if (match === undefined) {
        if (secret !== null) needSecret(secret, `${at}.webhook.signature.secretRef`);
        creates.push({
          action: "create",
          label,
          details: [
            describeTrigger(routine.trigger),
            ...(routine.enabled ? [] : ["turned off"]),
            ...(secret === null ? [] : [secretLine("signing secret", secret)]),
          ],
          operation: { type: "routine.create", folder: project.folder, routine },
          record: {
            key,
            entry: { ...base, ...(secret === null ? {} : { secrets: { signature: secret } }) },
          },
        });
        continue;
      }
      claimed.add(match.id);
      // The same routine may be on record under another key: before the entry was
      // given an id, or under the name it had. That record moves to this key.
      const matchedId = match.id;
      // What is on record under this key may be another routine's, when the file
      // moved an id from one entry to another; then it says nothing about this one.
      const own =
        direct !== undefined && (direct.id === undefined || direct.id === matchedId)
          ? direct
          : undefined;
      const earlier =
        own === undefined
          ? recordedHere.find(([otherKey, entry]) => otherKey !== key && entry.id === matchedId)
          : undefined;
      const recorded = own ?? earlier?.[1];
      // The old key is dropped with this entry's own change, unless another entry of
      // the file is recorded under it.
      const moved = earlier !== undefined && !answered.has(earlier[0]) ? [earlier[0]] : [];
      for (const old of moved) answered.add(old);
      const details = [...routineDiff(routine, match)];
      const known = recorded?.secrets?.signature;
      // With nothing recorded and a secret already in the app, the entry is adopted as it is.
      const writeSecret =
        secret !== null &&
        (!match.signatureSecretSet || (known !== undefined && !sameReference(known, secret)));
      if (writeSecret && secret !== null) {
        needSecret(secret, `${at}.webhook.signature.secretRef`);
        details.push(secretLine("signing secret", secret));
      }
      const kept: StateEntry = {
        ...base,
        id: match.id,
        ...(known === undefined && secret !== null && !writeSecret
          ? { secrets: { signature: secret } }
          : known === undefined
            ? {}
            : { secrets: { signature: known } }),
      };
      adopt[key] = kept;
      if (details.length === 0) {
        forget.push(...moved);
        continue;
      }
      creates.push({
        action: "update",
        label,
        details,
        forget: moved,
        operation: {
          type: "routine.update",
          id: match.id,
          folder: project.folder,
          routine,
          writeSecret,
          ...(match.definitionHash === undefined ? {} : { definitionHash: match.definitionHash }),
        },
        record: {
          key,
          entry: {
            ...kept,
            ...(secret === null ? {} : writeSecret ? { secrets: { signature: secret } } : {}),
          },
        },
      });
    }
    // Recorded routines the manifest dropped.
    for (const [key, recorded] of recordedHere) {
      if (answered.has(key)) continue;
      const existing = candidates.find((candidate) => candidate.id === recorded.id);
      const name = existing?.name ?? key.slice(key.indexOf("::") + 2);
      if (existing === undefined || claimed.has(existing.id)) {
        forget.push(key);
        continue;
      }
      claimed.add(existing.id);
      if (recorded.deletionProtection !== false) {
        refusals.push({
          path: `${path}.routines`,
          message: `routine "${name}" is protected, so removing it from the file does not delete it. Put it back with deletionProtection: false, apply, then remove it.`,
        });
        continue;
      }
      deletes.push({
        action: "delete",
        label: `routine "${name}" in ${project.name}`,
        details: [],
        operation: {
          type: "routine.delete",
          id: existing.id,
          ...(existing.definitionHash === undefined
            ? {}
            : { definitionHash: existing.definitionHash }),
        },
        forget: [key],
      });
    }
    const unmanaged = candidates.filter((candidate) => !claimed.has(candidate.id));
    if (unmanaged.length > 0) {
      notes.push(
        `${project.name}: ${unmanaged.length} ${unmanaged.length === 1 ? "routine is" : "routines are"} not in the file and left alone (${unmanaged.map((routine) => short(routine.name)).join("; ")}).`,
      );
    }
  };

  const planConnections = (
    project: DesiredProject,
    liveProject: LiveProject | undefined,
    path: string,
  ) => {
    const candidates = liveProject?.connections ?? [];
    for (const [index, connection] of project.connections.entries()) {
      const at = `${path}.connections[${index}]`;
      const key = connectionKey(project.folder, connection.id);
      const recorded = state.resources[key];
      const match: LiveConnection | undefined = candidates.find(
        (candidate) => candidate.id === connection.id,
      );
      const details = match === undefined ? [] : [...connectionDiff(connection, match)];
      const revoked = match?.status === "revoked";
      if (revoked) details.unshift("turned back on");
      // The app drops a connection's stored values when its command or variables change,
      // so that a token given to one command never reaches another.
      const valuesDropped =
        match !== undefined &&
        (revoked ||
          connection.name !== match.name ||
          connection.command !== match.command ||
          !sameValue(connection.args, match.args) ||
          !sameValue(connection.envKeys, [...match.envKeys].toSorted()));
      const writeEnv: Array<string> = [];
      const secrets: Record<string, SecretReference> = { ...recorded?.secrets };
      for (const envKey of connection.envKeys) {
        const reference = connection.env[envKey];
        if (reference === null || reference === undefined) continue;
        const known = recorded?.secrets?.[envKey];
        const adopted =
          match !== undefined &&
          !valuesDropped &&
          known === undefined &&
          match.envKeys.includes(envKey);
        if (adopted) {
          secrets[envKey] = reference;
          continue;
        }
        if (match !== undefined && !valuesDropped && sameReference(known, reference)) continue;
        writeEnv.push(envKey);
        needSecret(reference, `${at}.env.${envKey}`);
        details.push(secretLine(envKey, reference));
      }
      for (const field of Object.keys(secrets)) {
        if (!connection.envKeys.includes(field)) delete secrets[field];
      }
      const entry = (written: boolean): StateEntry => {
        const all = { ...secrets };
        if (written) {
          for (const envKey of writeEnv) {
            const reference = connection.env[envKey];
            if (reference !== null && reference !== undefined) all[envKey] = reference;
          }
        }
        return Object.keys(all).length === 0 ? {} : { secrets: all };
      };
      const label = `connection "${connection.id}" in ${project.name}`;
      if (match === undefined) {
        creates.push({
          action: "create",
          label,
          details: [short([connection.command, ...connection.args].join(" ")), ...details],
          operation: {
            type: "connection.save",
            folder: project.folder,
            connection,
            expectedRevision: null,
            writeEnv,
          },
          record: { key, entry: entry(true) },
        });
        continue;
      }
      adopt[key] = entry(false);
      if (details.length === 0) continue;
      creates.push({
        action: "update",
        label,
        details,
        operation: {
          type: "connection.save",
          folder: project.folder,
          connection,
          expectedRevision: match.revision,
          writeEnv,
        },
        record: { key, entry: entry(true) },
      });
    }
    const prefix = `connection:${project.folder}::`;
    for (const key of Object.keys(state.resources)) {
      if (!key.startsWith(prefix)) continue;
      const id = key.slice(prefix.length);
      if (project.connections.some((connection) => connection.id === id)) continue;
      const existing = candidates.find((candidate) => candidate.id === id);
      if (existing === undefined || existing.status === "revoked") {
        forget.push(key);
        continue;
      }
      deletes.push({
        action: "delete",
        label: `connection "${id}" in ${project.name}`,
        details: ["turned off and its stored values removed; the app keeps the entry as revoked"],
        operation: {
          type: "connection.delete",
          folder: project.folder,
          id,
          expectedRevision: existing.revision,
        },
        forget: [key],
      });
    }
    const unmanaged = candidates.filter(
      (candidate) =>
        candidate.status !== "revoked" &&
        !project.connections.some((connection) => connection.id === candidate.id) &&
        state.resources[connectionKey(project.folder, candidate.id)] === undefined,
    );
    if (unmanaged.length > 0) {
      notes.push(
        `${project.name}: ${unmanaged.length} ${unmanaged.length === 1 ? "connection is" : "connections are"} not in the file and left alone (${unmanaged.map((connection) => connection.id).join(", ")}).`,
      );
    }
  };

  for (const [index, project] of desired.projects.entries()) {
    const path = `projects[${index}]`;
    const key = projectKey(project.folder);
    const liveProject = live.projects.find((candidate) => candidate.folder === project.folder);
    const entry: StateEntry = { deletionProtection: project.deletionProtection };
    if (liveProject === undefined) {
      if (!checks.folderExists(project.folder)) {
        errors.push({
          path: `${path}.folder`,
          message: `${project.folder} does not exist on this machine. Create the folder or clone the repository first.`,
        });
      }
      creates.push({
        action: "create",
        label: `project "${project.name}"`,
        details: [
          project.folderText === project.folder
            ? project.folder
            : `${project.folderText} (${project.folder})`,
          ...(project.worktrees === undefined
            ? []
            : [`worktrees ${project.worktrees ? "on" : "off"}`]),
        ],
        operation: { type: "project.create", project },
        record: { key, entry },
      });
    } else {
      adopt[key] = { ...entry, id: liveProject.id };
      const details: Array<string> = [];
      if (project.name !== liveProject.name) {
        details.push(`name: ${short(liveProject.name)} -> ${short(project.name)}`);
      }
      const worktreesChange =
        project.worktrees !== undefined && project.worktrees !== (liveProject.worktrees ?? false);
      if (worktreesChange) details.push(`worktrees ${project.worktrees === true ? "on" : "off"}`);
      if (details.length > 0) {
        creates.push({
          action: "update",
          label: `project "${liveProject.name}"`,
          details,
          operation: {
            type: "project.update",
            id: liveProject.id,
            folder: project.folder,
            ...(project.name === liveProject.name ? {} : { name: project.name }),
            ...(worktreesChange && project.worktrees !== undefined
              ? { worktrees: project.worktrees }
              : {}),
          },
        });
      }
    }
    planTracks(
      project.folder,
      project.tracks,
      liveProject?.tracks ?? {},
      `model tracks of ${project.name}`,
      true,
    );
    planConnections(project, liveProject, path);
    for (const [skillIndex, skill] of project.skills.entries()) {
      if (liveProject?.skills.includes(skill.name) === true) continue;
      if (skill.repo === undefined) {
        errors.push({
          path: `${path}.skills[${skillIndex}]`,
          message: `the skill "${skill.name}" is not installed for this project, and the entry names no repo to install it from.`,
        });
        continue;
      }
      creates.push({
        action: "create",
        label: `skill "${skill.name}" in ${project.name}`,
        details: [`from ${skill.repo}`],
        operation: {
          type: "skill.install",
          folder: project.folder,
          name: skill.name,
          repo: skill.repo,
        },
      });
    }
    planRoutines(project, liveProject, path);
  }

  // Recorded projects the manifest dropped.
  for (const [key, recorded] of Object.entries(state.resources)) {
    if (!key.startsWith("project:")) continue;
    const folder = key.slice("project:".length);
    if (desired.projects.some((project) => project.folder === folder)) continue;
    const existing = live.projects.find((candidate) => candidate.folder === folder);
    const children = childKeys(state, folder);
    if (existing === undefined) {
      forget.push(key, ...children);
      continue;
    }
    if (recorded.deletionProtection !== false) {
      refusals.push({
        path: "projects",
        message: `project "${existing.name}" (${folder}) is protected, so removing it from the file does not delete it. Put it back with deletionProtection: false, apply, then remove it.`,
      });
      continue;
    }
    deletes.push({
      action: "delete",
      label: `project "${existing.name}"`,
      details: [
        folder,
        "its threads, routines and connections go with it; the folder and its files stay",
      ],
      operation: { type: "project.delete", id: existing.id, name: existing.name },
      forget: [key, ...children],
    });
  }

  const unlisted = live.projects.filter(
    (project) =>
      !desired.projects.some((wanted) => wanted.folder === project.folder) &&
      state.resources[projectKey(project.folder)] === undefined,
  );
  if (unlisted.length > 0) {
    notes.push(
      `${unlisted.length} other ${unlisted.length === 1 ? "project on this machine is" : "projects on this machine are"} not in the file and left alone.`,
    );
  }

  return {
    // Routines and connections go before the project that holds them.
    changes: [...creates, ...deletes.toSorted((left, right) => rank(left) - rank(right))],
    refusals,
    errors,
    warnings,
    notes,
    adopt,
    forget,
  };
};

const rank = (change: Change) => (change.operation.type === "project.delete" ? 1 : 0);

export const planCounts = (plan: Plan) => ({
  create: plan.changes.filter((change) => change.action === "create").length,
  update: plan.changes.filter((change) => change.action === "update").length,
  delete: plan.changes.filter((change) => change.action === "delete").length,
});

/** Whether `apply` may run the plan's changes. */
export const planBlocked = (plan: Plan) => plan.errors.length > 0 || plan.refusals.length > 0;

const SIGN = { create: "+", update: "~", delete: "-" } as const;

/** The plan as the lines `plan` and `apply` print. */
export const formatPlan = (plan: Plan, options: { readonly file: string }): string => {
  const lines: Array<string> = [];
  for (const note of plan.notes) lines.push(`Note: ${note}`);
  for (const issue of plan.errors) lines.push(`Error: ${issue.path}: ${issue.message}`);
  for (const issue of plan.refusals) lines.push(`Refused: ${issue.path}: ${issue.message}`);
  for (const issue of plan.warnings) lines.push(`Warning: ${issue.path}: ${issue.message}`);
  if (lines.length > 0) lines.push("");
  for (const change of plan.changes) {
    lines.push(`${SIGN[change.action]} ${change.label}`);
    for (const detail of change.details) lines.push(`    ${detail}`);
  }
  const counts = planCounts(plan);
  if (plan.changes.length === 0) {
    if (!planBlocked(plan)) lines.push(`No changes. This machine matches ${options.file}.`);
  } else {
    lines.push(
      "",
      `Plan: ${counts.create} to create, ${counts.update} to change, ${counts.delete} to delete.`,
    );
  }
  if (planBlocked(plan)) {
    lines.push(
      `Nothing can be applied until the ${plan.errors.length + plan.refusals.length === 1 ? "problem above is" : "problems above are"} fixed.`,
    );
  }
  return lines.join("\n");
};

/** The plan as data for `--json`. Operations carry references, never secret values. */
export const planJson = (plan: Plan) => ({
  changes: plan.changes.map((change) => ({
    action: change.action,
    resource: change.label,
    details: change.details,
    operation: change.operation.type,
  })),
  counts: planCounts(plan),
  errors: plan.errors,
  refusals: plan.refusals,
  warnings: plan.warnings,
  notes: plan.notes,
  blocked: planBlocked(plan),
});
