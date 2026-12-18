import { stringifyJson } from "../json.ts";
import { runtimeRootOf } from "./ProjectRuntimeRoot.ts";
import * as Schema from "effect/Schema";
import {
  DEFAULT_PROJECT_ENVIRONMENT,
  projectExecutionIsFenced,
  ProjectWorkspaceError,
  type Project,
  ProjectEnvironmentError,
  providerCanUseProjectFolders,
  projectFolderAccessErrorMessage,
  providerSupportsFullAccessProjectFolders,
  type ProjectId,
  projectRepositoryIdentity,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Option from "effect/Option";
import {
  ProviderAdapterTurnStartError,
  type ProviderAdapterV2SessionRuntime,
  type ProviderAdapterV2TurnInput,
  type ProviderAdapterV2Event,
} from "../orchestration-v2/ProviderAdapter.ts";
import {
  exposesProtectedRealPath,
  type ProjectEnvironmentProblem,
  resolveProjectEnvironmentForRun,
} from "./ProjectEnvironmentPaths.ts";
import * as ServerConfig from "../config.ts";
import { readWorktreeSet, worktreeSetManifestPath } from "../worktreeSet.ts";
import { managedCloneOfProject } from "./DeclaredRepositories.ts";
import { linkProjectSkillsOnce } from "./worktreeProjectSkills.ts";

/** Capture filesystem services once; dispatch effects run after layer construction. */
/**
 * `remote.origin.url` from a clone's own `.git/config`, or null. Section and
 * key names in any letter case, a quoted value, and a trailing comment are
 * read as Git reads them; the last `url` wins.
 */
export function originUrlOfGitConfig(config: string): string | null {
  let inOrigin = false;
  let found: string | null = null;
  for (const line of config.split(/\r?\n/u)) {
    const section = /^\s*\[\s*([A-Za-z0-9.-]+)(?:\s+"((?:[^"\\]|\\.)*)")?\s*\]/u.exec(line);
    if (section !== null) {
      inOrigin = section[1]!.toLowerCase() === "remote" && section[2] === "origin";
      continue;
    }
    const url = inOrigin ? /^\s*url\s*=\s*(.*)$/iu.exec(line) : null;
    if (url === null) continue;
    const raw = url[1]!;
    const quoted = /^"((?:[^"\\]|\\.)*)"/u.exec(raw);
    const value =
      quoted === null ? raw.replace(/\s+[#;].*$/u, "").trim() : quoted[1]!.replace(/\\(.)/gu, "$1");
    if (value.length > 0) found = value;
  }
  return found;
}

export const makeEnvironmentRuntime = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* Effect.serviceOption(ServerConfig.ServerConfig);
  return <E>(
    session: ProviderAdapterV2SessionRuntime,
    read: (projectId: ProjectId) => Effect.Effect<Option.Option<Project>, E>,
    /** Told once per turn which saved entries this turn skipped, so the run can show it. */
    skipped: (
      input: ProviderAdapterV2TurnInput,
      problems: ReadonlyArray<ProjectEnvironmentProblem>,
    ) => Effect.Effect<void> = () => Effect.void,
  ): ProviderAdapterV2SessionRuntime => {
    /**
     * The app's own clones for this project that the thread's folder holds worktrees of:
     * the members its manifest lists, or the clone a single worktree belongs to. Each is
     * checked by real path against this project's own clone folder, so a manifest or a
     * link cannot name another project's clone or a folder elsewhere.
     */
    const managedClonesOf = (cwd: unknown, projectId: ProjectId, root: string | null) =>
      Effect.gen(function* () {
        if (Option.isNone(config) || typeof cwd !== "string" || cwd === root) return [];
        const set = yield* readWorktreeSet(cwd).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, path),
          Effect.orElseSucceed(() => null),
        );
        // A linked worktree's `.git` is a file naming `<clone>/.git/worktrees/<name>`.
        const pointer =
          set === null
            ? yield* fs.readFileString(path.join(cwd, ".git")).pipe(
                Effect.map((text) => /^gitdir:\s*(.+?)\s*$/mu.exec(text)?.[1] ?? null),
                Effect.orElseSucceed(() => null),
              )
            : null;
        // Git writes the pointer with forward slashes on every system, and relative when
        // asked to (`worktree.useRelativePaths`).
        const gitDir = pointer === null ? null : path.resolve(cwd, pointer).replaceAll("\\", "/");
        const marker = "/.git/worktrees/";
        const candidates =
          set !== null
            ? set.members.map((member) => member.repository)
            : gitDir !== null && gitDir.includes(marker)
              ? [path.resolve(gitDir.slice(0, gitDir.lastIndexOf(marker)))]
              : [];
        const clones: Array<string> = [];
        for (const candidate of candidates) {
          const clone = yield* Effect.promise(() =>
            managedCloneOfProject(config.value.baseDir, projectId, candidate),
          );
          if (clone !== null && !clones.includes(clone)) clones.push(clone);
        }
        return clones;
      });
    /**
     * Whether where the project folder now leads is still this project: every saved
     * repository kept inside the old folder is a clone really inside the new one, at the
     * same place, with its saved remote. A project with none saved there has no proof.
     */
    const savedRepositoryFollows = (
      from: string,
      to: string,
      repositories: ReadonlyArray<{
        readonly id: string;
        readonly url: string;
        readonly localPath: string | null;
      }>,
    ) =>
      Effect.gen(function* () {
        const isLink = (target: string) =>
          fs.readLink(target).pipe(
            Effect.as(true),
            Effect.orElseSucceed(() => false),
          );
        const tied = repositories.flatMap((repository) => {
          // Unset, a saved repository's checkout is the app's own place inside the folder.
          const kept =
            repository.localPath ?? path.join(from, ".studio-repositories", repository.id);
          const relative = path.relative(from, kept);
          return relative.startsWith("..") || path.isAbsolute(relative)
            ? []
            : [{ url: repository.url, probe: path.join(to, relative) }];
        });
        if (tied.length === 0) return false;
        for (const { url, probe } of tied) {
          const real = yield* fs.realPath(probe).pipe(Effect.option);
          if (Option.isNone(real) || real.value !== probe) return false;
          // The clone's own `.git` and config, not links to another repository's.
          if (
            (yield* isLink(path.join(probe, ".git"))) ||
            (yield* isLink(path.join(probe, ".git", "config")))
          )
            return false;
          const origin = yield* fs.readFileString(path.join(probe, ".git", "config")).pipe(
            Effect.map(originUrlOfGitConfig),
            Effect.orElseSucceed(() => null),
          );
          const identity = origin === null ? null : projectRepositoryIdentity(origin);
          if (identity === null || identity !== projectRepositoryIdentity(url)) return false;
        }
        return true;
      });
    type Binding = Parameters<
      NonNullable<ProviderAdapterV2SessionRuntime["bindProjectFolders"]>
    >[0];
    const resolveFolders = (input: Binding) =>
      Effect.gen(function* () {
        const found = yield* read(input.appThread.projectId);
        if (Option.isNone(found))
          return yield* new ProjectEnvironmentError({
            projectId: input.appThread.projectId,
            code: "not_found",
          });
        const project = found.value;
        if (projectExecutionIsFenced(project.workspaceSettings, project.id, input.threadId))
          return yield* new ProjectWorkspaceError({ projectId: project.id, code: "transferred" });
        const environment = project.workspaceSettings?.environment ?? DEFAULT_PROJECT_ENVIRONMENT;
        const emptyEnvironment =
          environment.additionalFolders.length === 0 && environment.repositories.length === 0;
        // A thread in a folder of its own (worktreeSet.ts) reads the project folder: its
        // repositories and instruction files are there, not in the thread's folder.
        const cwd = input.runtimePolicy.cwd;
        yield* linkProjectSkillsOnce(project.workspaceRoot, cwd);
        const managedClones = yield* managedClonesOf(cwd, project.id, project.workspaceRoot);
        const ownFolder =
          emptyEnvironment &&
          typeof cwd === "string" &&
          cwd !== project.workspaceRoot &&
          // A folder of several worktrees, or one worktree of a clone the app keeps.
          (managedClones.length > 0 ||
            (yield* fs
              .exists(worktreeSetManifestPath(cwd, path))
              .pipe(Effect.orElseSucceed(() => false)))) &&
          // Only where the provider can take a folder; otherwise the turn runs as it did.
          providerCanUseProjectFolders(session.driver, input.runtimePolicy);
        // Empty legacy environments retain existing provider behavior and need no filesystem probe.
        if (emptyEnvironment && !ownFolder) return undefined;
        // One unusable entry never fails the turn: it is skipped and named, and a moved
        // folder is never followed to where it now leads. Only an execution folder that
        // is gone or now leads elsewhere fails.
        const executionRoot = yield* runtimeRootOf(project);
        if (executionRoot === null)
          return yield* new ProjectEnvironmentError({ projectId: project.id, code: "not_found" });
        const resolved = yield* resolveProjectEnvironmentForRun(
          project.id,
          executionRoot,
          environment,
        ).pipe(
          // A stored folder that no longer resolves is the same event: it moved after approval.
          Effect.mapError((error) =>
            error.code === "path_not_approved"
              ? new ProjectEnvironmentError({
                  projectId: project.id,
                  code: "folder_changed",
                  detail: error.detail,
                })
              : error,
          ),
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, path),
        );
        // A project folder reached through a link (a linked home, a folder moved with a
        // link left behind). With nothing else approved the turn follows it, as a thread
        // in the project folder already does. With approvals, only when a saved repository
        // is found really inside where it now leads; the registration is never rewritten here.
        if (
          resolved.workspaceRoot !== project.workspaceRoot &&
          !emptyEnvironment &&
          (project.workspaceRoot === null ||
            !(yield* savedRepositoryFollows(
              project.workspaceRoot,
              resolved.workspaceRoot,
              environment.repositories,
            )))
        )
          return yield* new ProjectEnvironmentError({
            projectId: project.id,
            code: "folder_changed",
            detail: `The project folder ${project.workspaceRoot} now leads to ${resolved.workspaceRoot}. Move the project to its new folder in project settings.`,
          });
        // Where a link leads is never a folder the app protects (the home folder, key stores).
        if (
          resolved.workspaceRoot !== project.workspaceRoot &&
          (yield* exposesProtectedRealPath(resolved.workspaceRoot, path))
        )
          return yield* new ProjectEnvironmentError({
            projectId: project.id,
            code: "folder_changed",
            detail: `The project folder ${project.workspaceRoot} now leads to ${resolved.workspaceRoot}, a folder the app does not open to agents. Move the project to its new folder in project settings.`,
          });
        const directories = [
          ...(input.runtimePolicy.cwd === resolved.workspaceRoot ? [] : [resolved.workspaceRoot]),
          ...resolved.additionalFolders,
          // A worktree of a clone the app keeps for the project commits into that clone.
          ...managedClones,
        ];
        if (
          directories.length > 0 &&
          !providerCanUseProjectFolders(session.driver, input.runtimePolicy)
        )
          return yield* new ProjectEnvironmentError({
            projectId: project.id,
            code: "unsupported_provider",
            detail: projectFolderAccessErrorMessage({
              driver: session.driver,
              runtimePolicy: input.runtimePolicy,
            }),
          });
        return { directories, problems: resolved.problems };
      });

    const startError = (input: Binding) => (cause: unknown) =>
      Schema.is(ProviderAdapterTurnStartError)(cause)
        ? cause
        : new ProviderAdapterTurnStartError({
            driver: session.driver,
            threadId: input.threadId,
            providerThreadId: input.providerThread.id,
            runId: input.runId,
            cause,
          });

    const start = (input: ProviderAdapterV2TurnInput, compact = false, prepare = false) =>
      Effect.gen(function* () {
        // Revalidate at dispatch even if we just bound a fresh session.
        const resolved = yield* resolveFolders(input);
        if (resolved && resolved.problems.length > 0 && !prepare)
          yield* skipped(input, resolved.problems);
        const directories = resolved?.directories ?? [];
        const next =
          resolved === undefined
            ? input
            : {
                ...input,
                projectAdditionalDirectories: directories,
                message:
                  providerSupportsFullAccessProjectFolders(session.driver) && directories.length > 0
                    ? {
                        ...input.message,
                        text: `Approved project folders (paths only; existing permissions apply): ${stringifyJson(directories)}\n\n${input.message.text}`,
                      }
                    : input.message,
              };
        return yield* prepare
          ? session.prepareTurn!(next)
          : compact && session.compactThread
            ? session.compactThread(next)
            : session.startTurn(next);
      }).pipe(Effect.mapError(startError(input)));
    const bind = session.bindProjectFolders;
    return {
      ...session,
      ...(bind === undefined
        ? {}
        : {
            bindProjectFolders: (input: Binding) =>
              resolveFolders(input).pipe(
                Effect.mapError(startError(input)),
                Effect.flatMap((resolved) =>
                  bind({ ...input, projectAdditionalDirectories: resolved?.directories ?? [] }),
                ),
              ),
          }),
      startTurn: (input) => start(input).pipe(Effect.asVoid),
      ...(session.prepareTurn === undefined
        ? {}
        : {
            prepareTurn: (input: ProviderAdapterV2TurnInput) =>
              start(input, false, true).pipe(
                Effect.map((events): ReadonlyArray<ProviderAdapterV2Event> => events ?? []),
              ),
          }),
      ...(session.compactThread
        ? {
            compactThread: (input: ProviderAdapterV2TurnInput) =>
              start(input, true).pipe(Effect.asVoid),
          }
        : {}),
    };
  };
});
