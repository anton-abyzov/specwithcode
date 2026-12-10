// @effect-diagnostics nodeBuiltinImport:off - lstat/realpath/rename over one clone folder, like ProjectRepositoryPresence.
/**
 * Finding, on this machine, a repository a launch or an add names by what the
 * project declares instead of by where another machine keeps it.
 *
 * A linked project's copies sit in different folders: one machine's project
 * folder is an umbrella holding `repositories/<owner>/<name>`, another's is a
 * single checkout. A name that is a path on one is nothing on the other. The
 * declaration is the same everywhere: the project's `repositories.md` note
 * (path, remote and key of each repository, shared with every linked copy)
 * and the clones in this folder. An entry is matched to a declaration by its
 * path, by `owner/name` or key, or by bare name, never when two repositories
 * fit and never by a path that climbs out of the project folder, and then looked for here by repository, never by folder name:
 *
 * 1. the project folder's own repository;
 * 2. a saved environment repository with that origin;
 * 3. a clone in the project folder;
 * 4. a clone the app keeps for the project under its data folder, made from
 *    the declared remote with this machine's own Git credentials when missing.
 *
 * The declaration only says which repository is meant. It approves no folder:
 * the first three are places the project already has, and the fourth is the
 * app's own. A folder that holds another repository is never used or replaced.
 */
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import {
  formatStorageFreeSpace,
  type ProjectId,
  type ProjectNestedRepository,
  projectRepositoryIdentity,
  repositoryGroupingKeyOf,
} from "@specweave-studio/contracts";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as ServerConfig from "../config.ts";
import type { SetRepositoryCheckout } from "../git/worktreeSetGit.ts";
import * as DiskSpaceMonitor from "../observability/DiskSpaceMonitor.ts";
import * as SourceControlRepositoryService from "../sourceControl/SourceControlRepositoryService.ts";
import { resolveFolderRepository } from "./ProjectRepositoryDiscovery.ts";
import { listNestedRepositories } from "./ProjectRepositoryPresence.ts";
import { parseRepositoryNote, REPOSITORY_NOTE } from "./ProjectRepositoryNote.ts";
import * as ProjectWorkspaceService from "./ProjectWorkspaceService.ts";
import * as RepositoryIdentityResolver from "./RepositoryIdentityResolver.ts";

/** Under the app's data folder: `<baseDir>/project-repositories/<project>/<repository>/<name>`. */
export const PROJECT_REPOSITORIES_FOLDER = "project-repositories";

/** A large repository over a slow link takes minutes. */
const CLONE_TIMEOUT = Duration.minutes(10);

export interface DeclaredRepositoriesInput {
  readonly project: { readonly id: ProjectId; readonly workspaceRoot: string };
  /** The project's saved environment repositories (ThreadLaunchService.projectRepositoryCheckouts). */
  readonly checkouts: ReadonlyArray<SetRepositoryCheckout>;
  /** What the launch or the add named. */
  readonly entries: ReadonlyArray<string>;
  /** Why nothing may be cloned now (a low disk); a checkout already here still resolves. */
  readonly refuseClone?: string | null | undefined;
  /**
   * Name where a missing clone would go without making it: a check before a
   * thread exists must not hold its caller for the length of a clone.
   */
  readonly cloneLater?: boolean | undefined;
}

/** The same entries, each one this machine can resolve, and the checkouts they may name. */
export interface DeclaredRepositoriesResult {
  readonly entries: ReadonlyArray<string>;
  readonly checkouts: ReadonlyArray<SetRepositoryCheckout>;
}

const unchanged = (input: DeclaredRepositoriesInput): DeclaredRepositoriesResult => ({
  entries: input.entries,
  checkouts: input.checkouts,
});

/** The last path segment of a repository's name or path, without `.git`. */
const bareName = (value: string) =>
  (value.split("/").findLast((segment) => segment.length > 0) ?? "")
    .replace(/\.git$/iu, "")
    .toLowerCase();

/**
 * The declaration an entry names. By path, `owner/name` or key it is exact;
 * a single name (`app`) matches by bare name. Two declared repositories that
 * fit are never guessed between, and an entry that climbs out of the project
 * folder (`../app`) or is absolute names no declaration.
 */
export function matchDeclaredRepository(
  entry: string,
  declared: ReadonlyArray<ProjectNestedRepository>,
):
  | { readonly kind: "none" }
  | { readonly kind: "one"; readonly declaration: ProjectNestedRepository }
  | { readonly kind: "several"; readonly names: ReadonlyArray<string> } {
  const named = entry
    .trim()
    .replaceAll("\\", "/")
    .replace(/^(?:\.\/)+/u, "")
    .replace(/\/+$/u, "")
    .replace(/\.git$/iu, "");
  const segments = named.split("/");
  if (named.length === 0 || named.startsWith("/") || segments.includes(".."))
    return { kind: "none" };
  const lower = named.toLowerCase();
  const distinct = (fits: (declaration: ProjectNestedRepository) => boolean) => {
    const byKey = new Map<string, ProjectNestedRepository>();
    for (const declaration of declared)
      if (fits(declaration) && !byKey.has(declaration.key)) byKey.set(declaration.key, declaration);
    return [...byKey.values()];
  };
  const exact = distinct(
    (declaration) =>
      declaration.path === named ||
      declaration.name.toLowerCase() === lower ||
      declaration.key.toLowerCase() === lower,
  );
  const found =
    exact.length > 0 || segments.length !== 1
      ? exact
      : distinct(
          (declaration) =>
            bareName(declaration.name) === lower || bareName(declaration.path) === lower,
        );
  const [only, ...others] = found;
  if (only === undefined) return { kind: "none" };
  if (others.length === 0) return { kind: "one", declaration: only };
  // Two hosts' repositories of one name are told apart by their remote.
  const sameName = new Set(found.map((declaration) => declaration.name.toLowerCase())).size === 1;
  return {
    kind: "several",
    names: found.map((declaration) => (sameName ? declaration.key : declaration.name)),
  };
}

const slotOf = (value: string) =>
  NodeCrypto.createHash("sha256").update(value).digest("hex").slice(0, 16);

/** The folder that holds every clone the app keeps for one project. */
export const managedProjectFolder = (baseDir: string, projectId: string): string =>
  NodePath.join(baseDir, PROJECT_REPOSITORIES_FOLDER, slotOf(projectId));

/**
 * Where the app keeps its own clone of a declared repository for a project:
 * the project's folder, then one per repository, so two owners' `app` stay
 * apart; the last segment is the repository's name, which a thread folder
 * shows.
 */
export function managedRepositoryFolder(
  baseDir: string,
  projectId: string,
  declaration: Pick<ProjectNestedRepository, "key" | "name" | "path">,
): string {
  const name = (bareName(declaration.name) || bareName(declaration.path)).replace(
    /[^a-z0-9._-]/gu,
    "-",
  );
  return NodePath.join(
    managedProjectFolder(baseDir, projectId),
    slotOf(declaration.key),
    /^[a-z0-9]/u.test(name) ? name : `repository-${name}`,
  );
}

/**
 * `folder` as one of this project's managed clones: its real path, when that
 * is `<project's folder>/<slot>/<name>` exactly. A link that leads out of the
 * project's folder, another project's clone and anything deeper are not.
 */
export const managedCloneOfProject = async (
  baseDir: string,
  projectId: string,
  folder: string,
): Promise<string | null> => {
  const [root, real] = await Promise.all(
    [managedProjectFolder(baseDir, projectId), folder].map((target) =>
      NodeFSP.realpath(target).catch(() => null),
    ),
  );
  if (root == null || real == null) return null;
  const relative = NodePath.relative(root, real);
  return !NodePath.isAbsolute(relative) &&
    !relative.startsWith("..") &&
    relative.split(NodePath.sep).length === 2
    ? real
    : null;
};

const within = (root: string, candidate: string) => {
  const relative = NodePath.relative(root, candidate);
  return relative === "" || (!relative.startsWith("..") && !NodePath.isAbsolute(relative));
};

const hasGit = (folder: string) =>
  NodeFSP.lstat(NodePath.join(folder, ".git")).then(
    () => true,
    () => false,
  );

export class DeclaredRepositories extends Context.Service<
  DeclaredRepositories,
  {
    /**
     * Each entry as this machine can resolve it. An entry that is already a
     * saved repository id, an absolute path or a checkout in the project
     * folder is returned as it is, and so is one the project does not declare
     * (the caller's own resolver names what is wrong with it). A declared one
     * becomes the place it is found here; a clone the app made is added to
     * the checkouts under the entry's own name. Fails with a sentence naming
     * the entry and the reason.
     */
    readonly resolve: (
      input: DeclaredRepositoriesInput,
    ) => Effect.Effect<DeclaredRepositoriesResult, string>;
  }
>()("specweave-studio/project/DeclaredRepositories") {}

export const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const identities = yield* RepositoryIdentityResolver.RepositoryIdentityResolver;
  const repositories = yield* SourceControlRepositoryService.SourceControlRepositoryService;
  const workspace = yield* ProjectWorkspaceService.ProjectWorkspaceService;
  const diskSpace = yield* Effect.serviceOption(DiskSpaceMonitor.DiskSpaceMonitor);

  /** Why nothing is cloned now: the caller's own reason, else a disk under the low-space limit. */
  const cloneRefusal = (input: DeclaredRepositoriesInput, declaration: ProjectNestedRepository) =>
    Effect.gen(function* () {
      if (input.refuseClone) return input.refuseClone;
      if (input.cloneLater === true || Option.isNone(diskSpace)) return null;
      const status = Option.getOrNull(yield* diskSpace.value.current);
      return status === null || status.level === "ok"
        ? null
        : `Only ${formatStorageFreeSpace(status.freeBytes)} is free on this machine's disk, under the app's low-space limit, so ${declaration.name} was not cloned. Free space (Settings > Machines > Storage, or remove finished thread worktrees), then try again.`;
    });

  /** Clones running now, by destination: a second request waits for the first. */
  const cloning = new Map<string, Deferred.Deferred<string, string>>();

  const keyAt = (folder: string) =>
    identities
      .resolve(folder, { refresh: true })
      .pipe(
        Effect.map((identity) => (identity === null ? null : repositoryGroupingKeyOf(identity))),
      );

  /** The note's repositories first (the shared list), then this folder's own clones. */
  const declarationsOf = (project: DeclaredRepositoriesInput["project"]) =>
    Effect.gen(function* () {
      const note = yield* workspace
        .readMemory({ projectId: project.id, name: REPOSITORY_NOTE })
        .pipe(Effect.option);
      const noted = Option.isSome(note) ? parseRepositoryNote(note.value.content) : [];
      const here = yield* listNestedRepositories(project).pipe(
        Effect.map((listed) => listed.repositories),
        Effect.orElseSucceed((): ReadonlyArray<ProjectNestedRepository> => []),
        Effect.provideService(RepositoryIdentityResolver.RepositoryIdentityResolver, identities),
      );
      return { declared: [...noted, ...here], here };
    });

  /** The folder as a finished clone of `declaration`, or why it cannot be one; null when free. */
  const inspect = (folder: string, declaration: ProjectNestedRepository) =>
    Effect.gen(function* () {
      const stat = yield* Effect.promise(() => NodeFSP.lstat(folder).catch(() => null));
      if (stat === null) return null;
      const refusal = (what: string) =>
        Effect.fail(
          `${folder} ${what}, so ${declaration.name} was not cloned there and nothing in it was changed. Move that folder away, then try again.`,
        );
      if (!stat.isDirectory()) return yield* refusal("is not a folder");
      const entries = yield* Effect.promise(() => NodeFSP.readdir(folder).catch(() => []));
      if (entries.length === 0) return null;
      if (!(yield* Effect.promise(() => hasGit(folder))))
        return yield* refusal("holds files that are not a Git checkout");
      const key = yield* keyAt(folder);
      if (key !== declaration.key)
        return yield* refusal(
          key === null ? "holds a checkout with no remote" : "holds another repository",
        );
      return folder;
    });

  const clone = (folder: string, declaration: ProjectNestedRepository) =>
    Effect.gen(function* () {
      const found = yield* inspect(folder, declaration);
      if (found !== null) return found;
      const parent = NodePath.dirname(folder);
      let staging: string | undefined;
      return yield* Effect.gen(function* () {
        const stagingPath = yield* Effect.tryPromise(async () => {
          await NodeFSP.mkdir(parent, { recursive: true });
          staging = await NodeFSP.mkdtemp(NodePath.join(parent, ".swc-clone-"));
          return staging;
        });
        const checkout = NodePath.join(stagingPath, "checkout");
        yield* repositories.cloneRepository(
          { remoteUrl: declaration.remoteUrl, destinationPath: checkout },
          { timeoutMs: Duration.toMillis(CLONE_TIMEOUT) },
        );
        // What was cloned must be what was declared, whatever the remote answered with.
        if ((yield* keyAt(checkout)) !== declaration.key)
          return yield* Effect.fail({ detail: "The remote is not the declared repository." });
        yield* Effect.tryPromise(async () => {
          // rmdir removes only an empty folder; a folder that gained files stops the rename.
          await NodeFSP.rmdir(folder).catch((error: NodeJS.ErrnoException) => {
            if (error.code !== "ENOENT") throw error;
          });
          await NodeFSP.rename(checkout, folder);
        });
        return folder;
      }).pipe(
        Effect.catch((error) => {
          const detail =
            "detail" in error && typeof error.detail === "string"
              ? error.detail
              : "cause" in error && error.cause instanceof Error
                ? error.cause.message
                : error instanceof Error
                  ? error.message
                  : "";
          return Effect.fail(
            `${declaration.name} could not be cloned from ${declaration.remoteUrl} with this machine's Git credentials${detail ? `: ${detail}` : "."} Nothing was left behind, so the same call can be tried again.`,
          );
        }),
        Effect.ensuring(
          Effect.promise(async () => {
            if (staging !== undefined)
              await NodeFSP.rm(staging, { recursive: true, force: true }).catch(() => undefined);
          }),
        ),
      );
    });

  /** One clone per destination at a time; everyone asking meanwhile gets its outcome. */
  const cloneOnce = (folder: string, declaration: ProjectNestedRepository) =>
    Effect.suspend(() => {
      const running = cloning.get(folder);
      if (running !== undefined) return Deferred.await(running);
      const mine = Deferred.makeUnsafe<string, string>();
      cloning.set(folder, mine);
      return clone(folder, declaration).pipe(
        Effect.exit,
        Effect.tap((exit) =>
          Effect.sync(() => {
            cloning.delete(folder);
            Deferred.doneUnsafe(
              mine,
              Exit.isSuccess(exit) || Exit.hasFails(exit)
                ? exit
                : Exit.fail(`Cloning ${declaration.name} was stopped. Try again.`),
            );
          }),
        ),
        // A stop waits: the destination never holds half a clone and no waiter hangs.
        Effect.uninterruptible,
        Effect.flatMap((exit) => exit),
      );
    });

  const resolve = (input: DeclaredRepositoriesInput) =>
    Effect.gen(function* () {
      const root = yield* Effect.promise(() =>
        NodeFSP.realpath(input.project.workspaceRoot).catch(() =>
          NodePath.resolve(input.project.workspaceRoot),
        ),
      );
      let known: Effect.Success<ReturnType<typeof declarationsOf>> | undefined;
      const entries: Array<string> = [];
      const checkouts: Array<SetRepositoryCheckout> = [...input.checkouts];
      for (const entry of input.entries) {
        const saved =
          checkouts.some((checkout) => checkout.id === entry) || NodePath.isAbsolute(entry);
        const inFolder = NodePath.resolve(root, entry);
        if (saved || (within(root, inFolder) && (yield* Effect.promise(() => hasGit(inFolder))))) {
          entries.push(entry);
          continue;
        }
        known ??= yield* declarationsOf(input.project);
        const matched = matchDeclaredRepository(entry, known.declared);
        if (matched.kind === "none") {
          entries.push(entry);
          continue;
        }
        if (matched.kind === "several")
          return yield* Effect.fail(
            `Repository "${entry}" could be any of ${matched.names.join(", ")}. Name the one you mean exactly as it is written here.`,
          );
        const { declaration } = matched;
        // 1. The project folder's own repository.
        if (
          (yield* Effect.promise(() => hasGit(root))) &&
          (yield* keyAt(root)) === declaration.key
        ) {
          entries.push(".");
          continue;
        }
        // 2. A saved environment repository with that origin.
        const bound: Array<string> = [];
        for (const checkout of input.checkouts)
          if (
            (yield* Effect.promise(() => hasGit(checkout.path))) &&
            (yield* keyAt(checkout.path)) === declaration.key
          )
            bound.push(checkout.id);
        if (bound.length > 1)
          return yield* Effect.fail(
            `Repository "${entry}" (${declaration.name}) has several saved checkouts here: ${bound.join(", ")}. Name one by its id.`,
          );
        if (bound[0] !== undefined) {
          entries.push(bound[0]);
          continue;
        }
        // 3. A clone in the project folder, wherever this copy keeps it.
        const held = known.here
          .filter((repository) => repository.key === declaration.key)
          .map((repository) => repository.path);
        const place = held.includes(declaration.path) ? declaration.path : held[0];
        if (held.length > 1 && place !== declaration.path)
          return yield* Effect.fail(
            `Repository "${entry}" (${declaration.name}) has several clones in the project folder: ${held.join(", ")}. Name one by its path.`,
          );
        if (place !== undefined) {
          entries.push(place);
          continue;
        }
        // 4. The app's own clone for this project, made when missing.
        if (projectRepositoryIdentity(declaration.remoteUrl) === null)
          return yield* Effect.fail(
            `Repository "${entry}" (${declaration.name}) is not on this machine, and only an HTTPS or SSH remote is cloned.`,
          );
        const folder = managedRepositoryFolder(config.baseDir, input.project.id, declaration);
        const ready = yield* inspect(folder, declaration);
        const refusal = ready === null ? yield* cloneRefusal(input, declaration) : null;
        if (refusal !== null) return yield* Effect.fail(refusal);
        const path =
          ready ?? (input.cloneLater === true ? folder : yield* cloneOnce(folder, declaration));
        checkouts.push({ id: entry, path });
        entries.push(entry);
      }
      return known === undefined ? unchanged(input) : { entries, checkouts };
    });

  return DeclaredRepositories.of({ resolve });
});

/**
 * The checkout a launch naming one repository runs git in, when the name is
 * not a saved id or a path here but a repository the project declares. Null
 * when the project declares no such repository.
 */
export const declaredGitRoot = Effect.fn("DeclaredRepositories.gitRoot")(function* (
  declared: DeclaredRepositories["Service"],
  projectId: ProjectId,
  project: { readonly workspaceRoot: string },
  requested: string,
  options: Pick<DeclaredRepositoriesInput, "checkouts" | "refuseClone" | "cloneLater">,
) {
  const named = yield* declared.resolve({
    ...options,
    project: { id: projectId, workspaceRoot: project.workspaceRoot },
    entries: [requested],
  });
  const entry = named.entries[0];
  if (entry === undefined) return null;
  if (entry === ".") return { cwd: project.workspaceRoot, repository: null };
  const checkout = named.checkouts.find((candidate) => candidate.id === entry);
  if (checkout !== undefined) return { cwd: checkout.path, repository: checkout };
  if (entry === requested) return null;
  const inFolder = yield* Effect.promise(() =>
    resolveFolderRepository(project.workspaceRoot, entry),
  );
  return inFolder === null
    ? null
    : { cwd: inFolder.path, repository: { id: inFolder.relativePath, path: inFolder.path } };
});

export const layer = Layer.effect(DeclaredRepositories, make);

/** Resolves nothing: every entry goes to the caller's own resolver as it was named. */
export const layerNone = Layer.succeed(
  DeclaredRepositories,
  DeclaredRepositories.of({ resolve: (input) => Effect.succeed(unchanged(input)) }),
);
