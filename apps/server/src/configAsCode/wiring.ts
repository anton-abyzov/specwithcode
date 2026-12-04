/**
 * Plan-time wiring checks: what in a manifest would fail or misbehave once
 * applied, found before anything is written. Each finding names its place in
 * the file. An error stops `apply`; a warning does not.
 *
 * @module configAsCode/wiring
 */
import {
  type DesiredProject,
  type DesiredWorkspace,
  type LiveWorkspaceSnapshot,
  type TrackRow,
  type Tracks,
  TRACK_NAMES,
  splitModel,
} from "./model.ts";

export interface PlanIssue {
  /** Where in the manifest, such as `projects[0].routines[1].model`. */
  readonly path: string;
  readonly message: string;
}

/** What the repository's team rules say about a manifest, when it names them. */
export interface RulesCheck {
  /** Why the rules file itself cannot be used; empty when it reads cleanly. */
  readonly issues: ReadonlyArray<string>;
  /** Why the rules forbid running this `<provider>/<model>`, or null. */
  readonly modelRefusal: (model: string) => string | null;
  /** Why the rules forbid this connection, or null. */
  readonly connectionRefusal: (connection: {
    readonly id: string;
    readonly name: string;
  }) => string | null;
}

export interface WiringResult {
  readonly errors: ReadonlyArray<PlanIssue>;
  readonly warnings: ReadonlyArray<PlanIssue>;
}

const duplicates = <A>(items: ReadonlyArray<A>, key: (item: A) => string) => {
  const seen = new Map<string, number>();
  const repeated: Array<{ readonly index: number; readonly first: number; readonly key: string }> =
    [];
  for (const [index, item] of items.entries()) {
    const value = key(item);
    const first = seen.get(value);
    if (first === undefined) seen.set(value, index);
    else repeated.push({ index, first, key: value });
  }
  return repeated;
};

export const checkWiring = (input: {
  readonly desired: DesiredWorkspace;
  readonly live: LiveWorkspaceSnapshot;
  readonly rules?: RulesCheck;
  /** The current time in milliseconds, for a `once` trigger already past. */
  readonly now: number;
}): WiringResult => {
  const { desired, live, rules } = input;
  const errors: Array<PlanIssue> = [];
  const warnings: Array<PlanIssue> = [];

  if (rules !== undefined) {
    for (const issue of rules.issues) errors.push({ path: "teamRules", message: issue });
  }

  const checkModel = (row: TrackRow, path: string) => {
    const split = splitModel(row.model);
    if (split === null) return;
    // An empty list means the machine did not say what it has; nothing to judge by.
    if (live.providers.length > 0 && !live.providers.includes(split.provider)) {
      errors.push({
        path,
        message: `names provider "${split.provider}", which this machine does not have. It has: ${live.providers.join(", ")}.`,
      });
    }
    const refusal = rules?.modelRefusal(row.model) ?? null;
    if (refusal !== null)
      errors.push({ path, message: `is forbidden by the team rules: ${refusal}` });
  };

  const checkTracks = (tracks: Tracks, path: string) => {
    for (const name of TRACK_NAMES) {
      for (const [index, row] of (tracks[name] ?? []).entries()) {
        checkModel(row, `${path}.${name}[${index}]`);
      }
      for (const repeat of duplicates(tracks[name] ?? [], (row) => row.model)) {
        errors.push({
          path: `${path}.${name}[${repeat.index}]`,
          message: `repeats ${repeat.key}, already at ${path}.${name}[${repeat.first}].`,
        });
      }
    }
  };

  checkTracks(desired.tracks, "tracks");

  for (const repeat of duplicates(desired.projects, (project) => project.folder)) {
    errors.push({
      path: `projects[${repeat.index}].folder`,
      message: `is the same folder as projects[${repeat.first}]. A folder is one project.`,
    });
  }
  for (const repeat of duplicates(desired.projects, (project) => project.name.toLowerCase())) {
    errors.push({
      path: `projects[${repeat.index}].name`,
      message: `repeats the name of projects[${repeat.first}]. Give each project its own name.`,
    });
  }

  const checkProject = (project: DesiredProject, path: string) => {
    checkTracks(project.tracks, `${path}.tracks`);
    for (const repeat of duplicates(
      project.routines.filter((routine) => routine.id === undefined),
      (routine) => routine.name,
    )) {
      errors.push({
        path: `${path}.routines`,
        message: `has two routines named "${repeat.key}". Give each its own name.`,
      });
    }
    for (const repeat of duplicates(
      project.routines.flatMap((routine) => (routine.id === undefined ? [] : [routine.id])),
      (id) => id,
    )) {
      errors.push({
        path: `${path}.routines`,
        message: `has two routines with id ${repeat.key}. One entry is one routine.`,
      });
    }
    for (const repeat of duplicates(project.connections, (connection) => connection.id)) {
      errors.push({
        path: `${path}.connections[${repeat.index}].id`,
        message: `repeats "${repeat.key}", already at ${path}.connections[${repeat.first}].`,
      });
    }
    for (const repeat of duplicates(project.skills, (skill) => skill.name)) {
      errors.push({
        path: `${path}.skills[${repeat.index}]`,
        message: `repeats the skill "${repeat.key}".`,
      });
    }
    for (const [index, routine] of project.routines.entries()) {
      const at = `${path}.routines[${index}]`;
      if (routine.model !== null) checkModel(routine.model, `${at}.model`);
      const { trigger } = routine;
      if (trigger.type === "webhook") {
        if (trigger.github !== null && trigger.signature === null) {
          errors.push({
            path: `${at}.webhook.github`,
            message: "needs webhook.signature: the GitHub guard only runs on signed requests.",
          });
        }
        if (live.webhooksReachable === false) {
          warnings.push({
            path: `${at}.webhook`,
            message:
              "this machine has no public address, so the routine gets no URL to give a sender until SpecWithCode Connect remote access is on.",
          });
        } else if (live.webhooksReachable === null) {
          warnings.push({
            path: `${at}.webhook`,
            message:
              "the routine gets a URL to give a sender only when this machine has a public address (SpecWithCode Connect remote access). Nothing here shows yet whether it has one; plan says once the routine exists.",
          });
        }
      }
      if (trigger.type === "once" && routine.enabled && Date.parse(trigger.at) <= input.now) {
        warnings.push({
          path: `${at}.once`,
          message: "is in the past. A routine turned on with a past time runs as soon as it can.",
        });
      }
    }
    const liveProject = live.projects.find((candidate) => candidate.folder === project.folder);
    for (const [index, connection] of project.connections.entries()) {
      const at = `${path}.connections[${index}]`;
      const refusal = rules?.connectionRefusal(connection) ?? null;
      if (refusal !== null)
        errors.push({ path: at, message: `is forbidden by the team rules: ${refusal}` });
      const existing = liveProject?.connections.find((candidate) => candidate.id === connection.id);
      if (existing === undefined || existing.tools.length === 0) continue;
      for (const [toolIndex, tool] of connection.allowedTools.entries()) {
        if (existing.tools.includes(tool)) continue;
        warnings.push({
          path: `${at}.allowedTools[${toolIndex}]`,
          message: `"${tool}" is not a tool this connection offered when the app last checked it.`,
        });
      }
    }
  };

  for (const [index, project] of desired.projects.entries()) {
    checkProject(project, `projects[${index}]`);
  }
  return { errors, warnings };
};
