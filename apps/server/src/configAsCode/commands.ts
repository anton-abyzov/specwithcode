// `--json` output is JSON for scripts.
// @effect-diagnostics preferSchemaOverJson:off
/**
 * What `plan`, `apply` and `export` do, apart from how they reach the app and
 * the disk. The command line supplies a {@link CommandEnv} for the running
 * app; tests supply one over an app and files held in memory.
 *
 * The target guard runs first in `plan` and `apply`: the manifest's machine is
 * compared with this one before the app is asked for anything else.
 *
 * @module configAsCode/commands
 */
import * as Effect from "effect/Effect";

import { applyPlan } from "./apply.ts";
import { exportWorkspace } from "./exportManifest.ts";
import { type LiveWorkspace, LiveWorkspaceError } from "./live.ts";
import { MANIFEST_PATH, UNCHECKED_TARGET, parseManifest, printManifest } from "./manifest.ts";
import { type DesiredWorkspace, type LiveWorkspaceSnapshot } from "./model.ts";
import {
  type Plan,
  buildPlan,
  formatPlan,
  planBlocked,
  planCounts,
  planJson,
  targetRefusal,
} from "./plan.ts";
import { type WorkspaceState, managedFolders, printState, readState } from "./state.ts";
import { type RulesCheck } from "./wiring.ts";

export const EXIT_OK = 0;
export const EXIT_REFUSED = 1;
/** `plan` only: the file and the machine differ, and nothing stops an apply. */
export const EXIT_CHANGES = 2;

export interface CommandEnv {
  /** This machine's environment id, read without asking the app for anything else. */
  readonly environmentId: string;
  readonly live: LiveWorkspace;
  /** A file's text, or undefined when there is none. */
  readonly readFile: (path: string) => Effect.Effect<string | undefined>;
  readonly writeFile: (path: string, text: string) => Effect.Effect<void, LiveWorkspaceError>;
  readonly folderExists: (path: string) => Effect.Effect<boolean>;
  /** The variables `env:NAME` reads. */
  readonly variables: Readonly<Record<string, string | undefined>>;
  /** `folder` made absolute against `root`. */
  readonly resolve: (root: string, folder: string) => string;
  /** `folder` relative to `root` when inside it, with `.` for `root` itself. */
  readonly relative: (root: string, folder: string) => string;
  readonly isInside: (root: string, folder: string) => boolean;
  /** Where the state of earlier applies is kept for this machine. */
  readonly statePath: string;
  /** What the team rules in force for `root` say, when the manifest names them. */
  readonly rules: (input: {
    readonly root: string;
    readonly file: string;
    readonly live: LiveWorkspaceSnapshot;
  }) => Effect.Effect<RulesCheck>;
  readonly now: number;
}

export interface CommandResult {
  readonly exitCode: number;
  /** Standard output. */
  readonly out: string;
  /** Standard error: why the command was refused. */
  readonly err: string;
}

export interface ManifestInput {
  /** The manifest's path. */
  readonly file: string;
  /** The repository root its relative folders are resolved against. */
  readonly root: string;
  readonly json: boolean;
  /** The path as messages show it, such as one relative to the working directory. */
  readonly display?: string;
}

const refused = (err: string, json: boolean): CommandResult => ({
  exitCode: EXIT_REFUSED,
  out: json ? JSON.stringify({ error: err }, null, 2) : "",
  err,
});

const trimmed = (text: string) => text.replace(/\r?\n$/u, "");

/** A secret's value from where its reference says; null when it cannot be read. */
const readSecret = (env: CommandEnv, root: string, secretRef: string) =>
  Effect.gen(function* () {
    if (secretRef.startsWith("env:")) {
      const value = env.variables[secretRef.slice("env:".length)];
      return value === undefined || value.trim().length === 0 ? null : value.trim();
    }
    const text = yield* env.readFile(env.resolve(root, secretRef.slice("file:".length)));
    return text === undefined || text.trim().length === 0 ? null : trimmed(text).trim();
  });

interface Prepared {
  readonly desired: DesiredWorkspace;
  readonly plan: Plan;
  readonly state: WorkspaceState;
}

/** What the manifest check needs: files and this machine's id, and nothing of the app. */
export type ManifestEnv = Pick<CommandEnv, "environmentId" | "readFile" | "resolve">;

/**
 * Reads the manifest and passes the target guard. It asks the app for nothing,
 * so the command line runs it before it opens any connection: a file for
 * another machine, or one holding a secret value, is refused with the app untouched.
 */
export const checkManifest = (
  env: ManifestEnv,
  input: ManifestInput,
): Effect.Effect<DesiredWorkspace | CommandResult> =>
  Effect.gen(function* () {
    const text = yield* env.readFile(input.file);
    if (text === undefined) {
      return refused(
        `No manifest at ${input.display ?? input.file}. \`export\` writes one from this machine, or pass --file.`,
        input.json,
      );
    }
    const parsed = parseManifest(text, { root: input.root, resolve: env.resolve });
    if (!parsed.ok) {
      const lines = parsed.issues.map(
        (issue) => `  ${issue.path.length === 0 ? "the file" : issue.path}: ${issue.message}`,
      );
      return refused(
        [
          `${input.display ?? input.file} has ${lines.length === 1 ? "a problem" : "problems"}:`,
          ...lines,
        ].join("\n"),
        input.json,
      );
    }
    // The guard: nothing is read from the app, and nothing written, for another machine's file.
    const guard = targetRefusal(parsed.workspace.target, env.environmentId);
    if (guard !== null) return refused(guard, input.json);
    return parsed.workspace;
  });

/** Checks the manifest, then reads the app and plans. */
const prepare = (env: CommandEnv, input: ManifestInput) =>
  Effect.gen(function* () {
    const desired = yield* checkManifest(env, input);
    if (isResult(desired)) return desired;

    const state = readState(yield* env.readFile(env.statePath), env.environmentId);
    const live = yield* env.live.snapshot({
      environmentId: env.environmentId,
      // The file's projects and the ones an earlier apply managed: a project the file
      // dropped must still be seen, or its removal would pass for "already gone".
      folders: [
        ...new Set([
          ...desired.projects.map((project) => project.folder),
          ...managedFolders(state),
        ]),
      ],
    });
    const existing = new Set<string>();
    for (const project of desired.projects) {
      if (yield* env.folderExists(project.folder)) existing.add(project.folder);
    }
    const rules =
      desired.teamRules === undefined
        ? undefined
        : yield* env.rules({ root: input.root, file: desired.teamRules, live });
    const planWith = (secretAvailable: (secretRef: string) => boolean) =>
      buildPlan({
        desired,
        live,
        state,
        checks: {
          secretAvailable,
          folderExists: (folder) => existing.has(folder),
          now: env.now,
          ...(rules === undefined ? {} : { rules }),
        },
      });
    // Only the references a change would write are looked at: a first pass finds which
    // those are, and a file that changes no secret reads none.
    const needed = new Set<string>();
    planWith((secretRef) => {
      needed.add(secretRef);
      return true;
    });
    const available = new Set<string>();
    for (const secretRef of needed) {
      if ((yield* readSecret(env, input.root, secretRef)) !== null) available.add(secretRef);
    }
    const plan = planWith((secretRef) => available.has(secretRef));
    return { desired, plan, state } satisfies Prepared;
  });

const isResult = (value: object): value is CommandResult => "exitCode" in value;

export const runPlan = (
  env: CommandEnv,
  input: ManifestInput,
): Effect.Effect<CommandResult, LiveWorkspaceError> =>
  Effect.gen(function* () {
    const prepared = yield* prepare(env, input);
    if (isResult(prepared)) return prepared;
    const { plan } = prepared;
    const exitCode = planBlocked(plan)
      ? EXIT_REFUSED
      : plan.changes.length === 0
        ? EXIT_OK
        : EXIT_CHANGES;
    return {
      exitCode,
      out: input.json
        ? JSON.stringify(planJson(plan), null, 2)
        : formatPlan(plan, { file: input.display ?? input.file }),
      err: "",
    };
  });

export const runApply = (
  env: CommandEnv,
  input: ManifestInput & {
    /** Let a project's deletion delete the threads it still has. */
    readonly deleteThreads?: boolean;
  },
): Effect.Effect<CommandResult, LiveWorkspaceError> =>
  Effect.gen(function* () {
    const prepared = yield* prepare(env, input);
    if (isResult(prepared)) return prepared;
    const { plan, state } = prepared;
    const planText = formatPlan(plan, { file: input.display ?? input.file });
    if (planBlocked(plan)) {
      return {
        exitCode: EXIT_REFUSED,
        out: input.json
          ? JSON.stringify({ ...planJson(plan), applied: [], failed: null }, null, 2)
          : planText,
        err: "Nothing was changed.",
      };
    }
    // A state file that cannot be written loses only the memory of this run: deletions
    // stay refused. The run says so instead of failing changes it already made.
    let stateWarning = "";
    const saveState = (next: WorkspaceState) =>
      printState(next) === printState(state)
        ? Effect.void
        : env.writeFile(env.statePath, printState(next)).pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                stateWarning = "";
              }),
            ),
            Effect.catch((error) =>
              Effect.sync(() => {
                stateWarning = `The record of this apply was not saved (${error.message}). Until it is, apply deletes nothing it made here.`;
              }),
            ),
          );
    const result = yield* applyPlan({
      plan,
      state,
      live: env.live,
      context: {
        deleteThreads: input.deleteThreads === true,
        secret: (secretRef) =>
          Effect.gen(function* () {
            const value = yield* readSecret(env, input.root, secretRef);
            if (value === null) {
              return yield* new LiveWorkspaceError({ reason: `${secretRef} cannot be read.` });
            }
            return value;
          }),
      },
      onProgress: (_change, next) => saveState(next),
    });
    yield* saveState(result.state);
    const counts = planCounts({ ...plan, changes: result.applied });
    const summary =
      result.failed === null
        ? plan.changes.length === 0
          ? ""
          : `Applied: ${counts.create} created, ${counts.update} changed, ${counts.delete} deleted.`
        : [
            `Stopped at ${result.failed.change.label}: ${result.failed.reason}`,
            `${result.applied.length} ${result.applied.length === 1 ? "change was" : "changes were"} made before it and ${result.remaining.length} after it did not run. Fix the cause and apply again; it continues from here.`,
          ].join("\n");
    if (input.json) {
      return {
        exitCode: result.failed === null ? EXIT_OK : EXIT_REFUSED,
        out: JSON.stringify(
          {
            ...planJson(plan),
            applied: result.applied.map((change) => change.label),
            failed:
              result.failed === null
                ? null
                : { resource: result.failed.change.label, reason: result.failed.reason },
          },
          null,
          2,
        ),
        err: [result.failed === null ? "" : summary, stateWarning].filter(Boolean).join("\n"),
      };
    }
    return result.failed === null
      ? {
          exitCode: EXIT_OK,
          out: [planText, summary].filter(Boolean).join("\n"),
          err: stateWarning,
        }
      : {
          exitCode: EXIT_REFUSED,
          out: planText,
          err: [summary, stateWarning].filter(Boolean).join("\n"),
        };
  });

export interface ExportInput {
  /** Where to write; `-` prints the manifest instead. */
  readonly out: string;
  readonly root: string;
  readonly all: boolean;
  /** Replace a file that is already there. */
  readonly force: boolean;
  /** Write `target: unchecked` instead of this machine's id. */
  readonly unchecked: boolean;
  /** Repository-relative team rules path, when the repository has that file. */
  readonly teamRules?: string;
  /** `out` as messages show it. */
  readonly display?: string;
}

export const runExport = (
  env: CommandEnv,
  input: ExportInput,
): Effect.Effect<CommandResult, LiveWorkspaceError> =>
  Effect.gen(function* () {
    if (input.out !== "-" && !input.force && (yield* env.readFile(input.out)) !== undefined) {
      return refused(
        `${input.display ?? input.out} is already there. Pass --force to replace it, or --out <file> to write elsewhere. \`plan\` shows how it differs from this machine.`,
        false,
      );
    }
    const live = yield* env.live.snapshot({ environmentId: env.environmentId });
    const exported = exportWorkspace(live, {
      root: input.root,
      all: input.all,
      folderText: env.relative,
      isInside: env.isInside,
      ...(input.teamRules === undefined ? {} : { teamRules: input.teamRules }),
    });
    const text = printManifest(
      input.unchecked ? { ...exported.workspace, target: UNCHECKED_TARGET } : exported.workspace,
    );
    if (input.out === "-") return { exitCode: EXIT_OK, out: trimmed(text), err: "" };
    yield* env.writeFile(input.out, text);
    const projects = exported.workspace.projects;
    const routines = projects.reduce((sum, project) => sum + project.routines.length, 0);
    const connections = projects.reduce((sum, project) => sum + project.connections.length, 0);
    return {
      exitCode: EXIT_OK,
      out: [
        `Wrote ${input.display ?? input.out}: ${projects.length} ${projects.length === 1 ? "project" : "projects"}, ${routines} ${routines === 1 ? "routine" : "routines"}, ${connections} ${connections === 1 ? "connection" : "connections"} and this machine's model tracks.`,
        ...exported.notes.map((note) => `Note: ${note}`),
        "It holds no secret values. Secrets are named as env:NAME; nothing reads them until a change needs one.",
      ].join("\n"),
      err: "",
    };
  });

export { MANIFEST_PATH };
