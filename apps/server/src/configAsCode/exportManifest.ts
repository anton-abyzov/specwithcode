/**
 * `export`: the running app as a manifest, so a machine set up by hand can be
 * put under a checked-in file without recreating anything.
 *
 * Applying an export to the machine it came from changes nothing: every entry
 * matches a live resource and is adopted as it is.
 *
 * @module configAsCode/exportManifest
 */
import {
  type DesiredProject,
  type DesiredRoutine,
  type DesiredWorkspace,
  type LiveProject,
  type LiveWorkspaceSnapshot,
} from "./model.ts";

export interface ExportOptions {
  /** The repository root the manifest will sit in. */
  readonly root: string;
  /** Every project on the machine, not only the ones inside `root`. */
  readonly all: boolean;
  /** A folder as the manifest should spell it: relative to `root` when inside it. */
  readonly folderText: (root: string, folder: string) => string;
  readonly isInside: (root: string, folder: string) => boolean;
  /** Repository-relative path of the team rules file, when the repository has one. */
  readonly teamRules?: string;
}

export interface ExportResult {
  readonly workspace: DesiredWorkspace;
  /** What the export left out and why. */
  readonly notes: ReadonlyArray<string>;
}

/** An environment variable name for a routine's signing secret, from its name. */
const secretVariable = (name: string) =>
  `WEBHOOK_SECRET_${name
    .toUpperCase()
    .replace(/[^A-Z0-9]+/gu, "_")
    .replace(/^_+|_+$/gu, "")
    .slice(0, 40)}`;

const exportProject = (
  project: LiveProject,
  options: ExportOptions,
  notes: Array<string>,
): DesiredProject => {
  const owned = project.routines.filter((routine) => routine.ownThread);
  const bound = project.routines.length - owned.length;
  if (bound > 0) {
    notes.push(
      `${project.name}: ${bound} ${bound === 1 ? "routine is" : "routines are"} tied to one thread and left out; a file can only describe routines that run in a thread of their own.`,
    );
  }
  const names = new Map<string, number>();
  for (const routine of owned) names.set(routine.name, (names.get(routine.name) ?? 0) + 1);
  // By name, then id, so the same machine always prints the same file.
  const ordered = owned.toSorted((left, right) =>
    left.name === right.name ? (left.id < right.id ? -1 : 1) : left.name < right.name ? -1 : 1,
  );
  const routines = ordered.map((routine): DesiredRoutine => {
    const { id, signatureSecretSet, definitionHash: _hash, ownThread: _own, ...spec } = routine;
    const signed = spec.trigger.type === "webhook" && spec.trigger.signature !== null;
    return {
      ...spec,
      // Two routines with one name are told apart by id.
      ...((names.get(routine.name) ?? 0) > 1 ? { id } : {}),
      deletionProtection: true,
      signatureSecret:
        signed && signatureSecretSet
          ? { secretRef: `env:${secretVariable(routine.name)}`, secretVersion: 1 }
          : null,
    };
  });
  return {
    name: project.name,
    folder: project.folder,
    folderText: options.folderText(options.root, project.folder),
    ...(project.worktrees === undefined ? {} : { worktrees: project.worktrees }),
    deletionProtection: true,
    tracks: project.tracks,
    routines,
    connections: project.connections
      .toSorted((left, right) => (left.id < right.id ? -1 : 1))
      .filter((connection) => connection.status !== "revoked")
      .map((connection) => ({
        id: connection.id,
        name: connection.name,
        command: connection.command,
        args: connection.args,
        envKeys: [...connection.envKeys].toSorted(),
        // The value stays in the app's store; the reference names where a rewrite would read it.
        env: Object.fromEntries(
          connection.envKeys.map((key) => [key, { secretRef: `env:${key}`, secretVersion: 1 }]),
        ),
        allowedTools: [...connection.allowedTools].toSorted(),
      })),
    // Skills are requirements a person adds; an export would list every skill on the machine.
    skills: [],
  };
};

export const exportWorkspace = (
  live: LiveWorkspaceSnapshot,
  options: ExportOptions,
): ExportResult => {
  const notes: Array<string> = [];
  const chosen = live.projects.filter(
    (project) => options.all || options.isInside(options.root, project.folder),
  );
  const skipped = live.projects.length - chosen.length;
  if (skipped > 0) {
    notes.push(
      `${skipped} ${skipped === 1 ? "project" : "projects"} outside ${options.root} left out. --all includes every project on this machine.`,
    );
  }
  return {
    workspace: {
      target: live.environmentId,
      tracks: live.tracks,
      skillInstallScope: live.skillInstallScope,
      ...(options.teamRules === undefined ? {} : { teamRules: options.teamRules }),
      projects: chosen
        .toSorted((left, right) => (left.folder < right.folder ? -1 : 1))
        .map((project) => exportProject(project, options, notes)),
    },
    notes,
  };
};
