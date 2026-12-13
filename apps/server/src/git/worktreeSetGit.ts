/**
 * Git operations on a worktree set (../worktreeSet.ts): resolving the
 * repositories a launch names, creating every member on one branch, and
 * removing or recreating the members as one unit.
 *
 * @module worktreeSetGit
 */
import type { WorktreeSubmodules } from "@specweave-studio/contracts";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import {
  planWorktreeSet,
  removeWorktreeSetManifest,
  worktreeSetManifestPath,
  worktreeSetMemberPath,
  writeWorktreeSet,
  type WorktreeSetMember,
} from "../worktreeSet.ts";
import * as GitWorkflowService from "./GitWorkflowService.ts";
import type { WorktreeRemovalContext } from "./worktreeRemovalSafety.ts";

/** A project environment repository's checkout (ThreadLaunchService.projectRepositoryCheckouts). */
export interface SetRepositoryCheckout {
  readonly id: string;
  readonly path: string;
}

/**
 * Each named repository as a set member. An entry is an environment
 * repository id, else a path relative to the project root that must stay
 * inside it, and must be a repository's own checkout (a `.git` there), never a
 * folder inside one. Fails with a sentence naming the bad entry.
 */
export const resolveWorktreeSetRepositories = Effect.fn("worktreeSet.resolveRepositories")(
  function* (
    projectRoot: string,
    checkouts: ReadonlyArray<SetRepositoryCheckout>,
    entries: ReadonlyArray<string>,
  ) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const git = yield* GitWorkflowService.GitWorkflowService;
    const root = path.resolve(projectRoot);
    const resolved: Array<{ path: string; id?: string }> = [];
    for (const entry of entries) {
      const byId = checkouts.find((checkout) => checkout.id === entry);
      let repository: string;
      let id: string | undefined;
      if (byId !== undefined) {
        repository = path.resolve(byId.path);
        id = byId.id;
      } else if (path.isAbsolute(entry)) {
        // A saved Environment repository may be named by its checkout path.
        const byPath = checkouts.find(
          (checkout) => path.resolve(checkout.path) === path.resolve(entry),
        );
        if (byPath === undefined)
          return yield* Effect.fail(
            `Repository "${entry}" must be an environment repository id or a path relative to the project root.`,
          );
        repository = path.resolve(byPath.path);
        id = byPath.id;
      } else {
        repository = path.resolve(root, entry);
        const relative = path.relative(root, repository);
        if (relative.startsWith("..") || path.isAbsolute(relative))
          return yield* Effect.fail(
            `Repository "${entry}" leads outside the project folder and is not a repository this project lists. Name it by its path inside the project folder, or by owner/name as the project's repositories note lists it.`,
          );
        id = checkouts.find((checkout) => path.resolve(checkout.path) === repository)?.id;
      }
      const hasOwnGit = yield* fs
        .exists(path.join(repository, ".git"))
        .pipe(Effect.orElseSucceed(() => false));
      const isRepository =
        hasOwnGit && (yield* git.isRepository(repository).pipe(Effect.orElseSucceed(() => false)));
      if (!isRepository)
        return yield* Effect.fail(`Repository "${entry}" has no git checkout at ${repository}.`);
      resolved.push({ path: repository, ...(id === undefined ? {} : { id }) });
    }
    const rootEntries = yield* fs
      .readDirectory(root)
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
    // Only a root member puts the project folder's own files in the thread folder.
    const hasRoot = resolved.some((entry) => path.resolve(entry.path) === root);
    return planWorktreeSet(root, resolved, path, hasRoot ? rootEntries : []);
  },
);

/** The branch to start a member from: the launch's base for the project root, else its own. */
const memberBase = Effect.fn("worktreeSet.memberBase")(function* (
  member: WorktreeSetMember,
  projectRoot: string,
  rootBaseRef: string,
) {
  const path = yield* Path.Path;
  const git = yield* GitWorkflowService.GitWorkflowService;
  if (path.resolve(member.repository) === path.resolve(projectRoot)) return rootBaseRef;
  const current = yield* git.localStatus({ cwd: member.repository }).pipe(
    Effect.map((status) => status.refName),
    Effect.orElseSucceed(() => null),
  );
  return current ?? "HEAD";
});

/** Start from origin's copy of the base branch when asked and it is there; else the local one. */
const memberStart = Effect.fn("worktreeSet.memberStart")(function* (
  cwd: string,
  base: string,
  startFromOrigin: boolean,
) {
  const git = yield* GitWorkflowService.GitWorkflowService;
  if (!startFromOrigin || base === "HEAD") return base;
  const hasOrigin = yield* git
    .remoteExists({ cwd, remoteName: "origin" })
    .pipe(Effect.orElseSucceed(() => false));
  if (!hasOrigin) return base;
  yield* git
    .fetchRemote({ cwd, remoteName: "origin", refName: base })
    .pipe(Effect.orElseSucceed(() => undefined));
  const remote = yield* git
    .remoteBranchExists({ cwd, remoteName: "origin", refName: base })
    .pipe(Effect.orElseSucceed(() => false));
  if (!remote) return base;
  return yield* git
    .resolveRemoteTrackingCommit({ cwd, refName: base, fallbackRemoteName: "origin" })
    .pipe(
      Effect.map((resolved) => resolved.commitSha),
      Effect.orElseSucceed(() => base),
    );
});

/** The root repository's exclude file, or null when it has no `.git` folder of its own. */
const rootExcludeFile = Effect.fn("worktreeSet.rootExclude")(function* (
  members: ReadonlyArray<WorktreeSetMember>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const rootMember = members.find((member) => member.relativePath === "");
  if (rootMember === undefined) return null;
  const gitDir = path.join(rootMember.repository, ".git");
  const isDirectory = yield* fs.stat(gitDir).pipe(
    Effect.map((info) => info.type === "Directory"),
    Effect.orElseSucceed(() => false),
  );
  return isDirectory ? path.join(gitDir, "info", "exclude") : null;
});

const excludeTag = (folder: string) => `# SpecWithCode worktree set ${folder}`;

/**
 * Keeps nested members out of the root member's status: they sit inside its
 * worktree, so its repository ignores them locally (`info/exclude`, shared by
 * its checkouts). Each rule follows a comment naming the set, so removing the
 * set removes exactly its own rules. Best effort.
 */
const excludeNestedMembers = Effect.fn("worktreeSet.excludeNested")(function* (
  folder: string,
  members: ReadonlyArray<WorktreeSetMember>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const exclude = yield* rootExcludeFile(members);
  if (exclude === null) return;
  yield* Effect.gen(function* () {
    const contents = (yield* fs.exists(exclude)) ? yield* fs.readFileString(exclude) : "";
    const lines = members
      .filter((member) => member.relativePath !== "")
      .map((member) => `${excludeTag(folder)}\n/${member.relativePath.split(path.sep).join("/")}/`)
      .filter((pair) => !`\n${contents.replace(/\r\n/g, "\n")}\n`.includes(`\n${pair}\n`));
    if (lines.length === 0) return;
    yield* fs.makeDirectory(path.dirname(exclude), { recursive: true });
    const prefix = contents === "" || contents.endsWith("\n") ? contents : `${contents}\n`;
    yield* fs.writeFileString(exclude, `${prefix}${lines.join("\n")}\n`);
  }).pipe(Effect.ignore);
});

/** Removes the rules `excludeNestedMembers` wrote for `folder`. Best effort. */
const removeNestedExcludes = Effect.fn("worktreeSet.removeExcludes")(function* (
  folder: string,
  members: ReadonlyArray<WorktreeSetMember>,
) {
  const fs = yield* FileSystem.FileSystem;
  const exclude = yield* rootExcludeFile(members);
  if (exclude === null) return;
  yield* Effect.gen(function* () {
    if (!(yield* fs.exists(exclude))) return;
    const lines = (yield* fs.readFileString(exclude)).split(/\r?\n/);
    const tag = excludeTag(folder);
    const kept: Array<string> = [];
    for (let index = 0; index < lines.length; index += 1) {
      if (lines[index]!.trimEnd() === tag) {
        index += 1;
        continue;
      }
      kept.push(lines[index]!);
    }
    if (kept.length !== lines.length) yield* fs.writeFileString(exclude, kept.join("\n"));
  }).pipe(Effect.ignore);
});

/**
 * Creates every member of a set in `folder` on `branch`, the root member
 * first. The manifest is written before the first member so a half-made set
 * can still be found and cleaned up. On failure the members made so far are
 * removed (never with local changes) and the error is returned.
 */
export const createWorktreeSet = Effect.fn("worktreeSet.create")(function* (input: {
  readonly folder: string;
  readonly members: ReadonlyArray<WorktreeSetMember>;
  readonly branch: string;
  readonly projectRoot: string;
  readonly baseRef: string;
  /** The branch a single picked repository starts from, when the launch named one. */
  readonly memberBaseRef?: string | undefined;
  readonly startFromOrigin: boolean;
  readonly submodules: WorktreeSubmodules | null;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const git = yield* GitWorkflowService.GitWorkflowService;
  if (yield* fs.exists(input.folder).pipe(Effect.orElseSucceed(() => false)))
    return yield* Effect.fail(`The thread folder ${input.folder} already exists.`);
  // Another thread's set whose folder is waiting to be restored.
  if (
    yield* fs
      .exists(worktreeSetManifestPath(input.folder, path))
      .pipe(Effect.orElseSucceed(() => true))
  )
    return yield* Effect.fail(`The thread folder ${input.folder} belongs to another worktree set.`);
  yield* writeWorktreeSet(input.folder, input.members).pipe(
    Effect.mapError((cause) => `Could not record the worktree set: ${String(cause)}`),
  );
  const created: Array<WorktreeSetMember> = [];
  const exit = yield* Effect.gen(function* () {
    // A thread that names no repository starts with the folder alone; members are added later.
    if (input.members.length === 0)
      yield* fs
        .makeDirectory(input.folder, { recursive: true })
        .pipe(Effect.mapError((cause) => `Could not create ${input.folder}: ${String(cause)}`));
    for (const member of input.members) {
      const picked =
        input.memberBaseRef !== undefined &&
        (yield* git
          .hasCommit({ cwd: member.repository, refName: input.memberBaseRef })
          .pipe(Effect.orElseSucceed(() => false)));
      const base = picked
        ? input.memberBaseRef!
        : yield* memberBase(member, input.projectRoot, input.baseRef);
      const start = yield* memberStart(member.repository, base, input.startFromOrigin);
      const exists = yield* git
        .hasCommit({ cwd: member.repository, refName: start })
        .pipe(Effect.orElseSucceed(() => false));
      if (!exists)
        return yield* Effect.fail(
          `Base ref "${base}" was not found in repository ${member.repository}.`,
        );
      yield* git
        .createWorktree(
          {
            cwd: member.repository,
            refName: start,
            newRefName: input.branch,
            ...(base === "HEAD" ? {} : { baseRefName: base }),
            path: worktreeSetMemberPath(input.folder, member, path),
          },
          { submodules: input.submodules },
        )
        .pipe(
          Effect.mapError(
            (error) =>
              `Could not create the worktree of ${member.repository}: ${"detail" in error ? error.detail : String(error)}`,
          ),
        );
      created.push(member);
    }
    yield* excludeNestedMembers(input.folder, input.members);
  }).pipe(Effect.exit);
  if (Exit.isSuccess(exit)) return;
  const kept = yield* removeWorktreeSetMembers({ folder: input.folder, members: created }).pipe(
    Effect.orElseSucceed(() => created.map((member) => ({ member, reason: "removal failed" }))),
  );
  if (kept.length > 0)
    yield* Effect.logWarning("worktree set left members after a failed creation", {
      folder: input.folder,
      kept: kept.map((entry) => `${entry.member.repository}: ${entry.reason}`),
    });
  return yield* exit;
});

/** The default branch on origin, from `refs/remotes/origin/HEAD`, else `main` or `master` there. */
const originDefaultBranch = Effect.fn("worktreeSet.originDefault")(function* (cwd: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const git = yield* GitWorkflowService.GitWorkflowService;
  const head = yield* fs
    .readFileString(path.join(cwd, ".git", "refs", "remotes", "origin", "HEAD"))
    .pipe(Effect.orElseSucceed(() => ""));
  const named = /^ref: refs\/remotes\/origin\/(.+)$/mu.exec(head)?.[1]?.trim();
  for (const candidate of named === undefined ? ["main", "master"] : [named]) {
    yield* git
      .fetchRemote({ cwd, remoteName: "origin", refName: candidate })
      .pipe(Effect.orElseSucceed(() => undefined));
    if (
      yield* git
        .hasCommit({ cwd, refName: `refs/remotes/origin/${candidate}` })
        .pipe(Effect.orElseSucceed(() => false))
    )
      return candidate;
  }
  return null;
});

export interface AddedThreadRepository {
  /** The members now in the set. */
  readonly members: ReadonlyArray<WorktreeSetMember>;
  readonly member: WorktreeSetMember;
  /** The thread already had it: nothing was added. */
  readonly alreadyMember: boolean;
  /** What its worktree was cut from, such as `main` or `origin/main`; null when not recorded. */
  readonly baseRef: string | null;
  /** A member the thread already listed had lost its folder and was created again. */
  readonly restored?: boolean | undefined;
}

interface MemberCut {
  readonly start: string;
  readonly base: string | null;
  readonly label: string;
}

/**
 * Where a new member's branch is cut from: the repository's checked-out
 * branch (origin's copy when asked), else its default branch on origin.
 */
const newMemberCut = Effect.fn("worktreeSet.newMemberCut")(function* (
  repository: string,
  entry: string,
  startFromOrigin: boolean,
) {
  const git = yield* GitWorkflowService.GitWorkflowService;
  const current = yield* git.localStatus({ cwd: repository }).pipe(
    Effect.map((status) => status.refName),
    Effect.orElseSucceed(() => null),
  );
  if (current !== null) {
    const start = yield* memberStart(repository, current, startFromOrigin);
    return {
      start,
      base: current,
      label: start === current ? current : `origin/${current}`,
    } satisfies MemberCut;
  }
  const fallback = yield* originDefaultBranch(repository);
  if (fallback === null)
    return yield* Effect.fail(
      `Repository "${entry}" has no branch checked out and its default branch on origin could not be found, so there is nothing to cut a worktree from. Check out a branch in ${repository}, or fetch its origin, then add it again.`,
    );
  return {
    start: `refs/remotes/origin/${fallback}`,
    base: fallback,
    label: `origin/${fallback}`,
  } satisfies MemberCut;
});

/** Files a leftover member folder may hold and still count as empty. */
const IGNORED_LEFTOVERS = new Set([".DS_Store"]);

/**
 * Creates again a member the thread lists whose folder is gone or holds no
 * `.git`: on the thread's branch when the repository still has it, else cut
 * as a new member would be. A leftover folder holding anything but
 * `.DS_Store` is refused and left as it is. The manifest entry stays; its
 * `baseRef` changes only when the branch was cut again.
 */
const restoreThreadRepository = Effect.fn("worktreeSet.restoreRepository")(function* (input: {
  readonly folder: string;
  readonly existing: ReadonlyArray<WorktreeSetMember>;
  readonly plain: boolean;
  readonly held: WorktreeSetMember;
  readonly entry: string;
  readonly branch: string;
  readonly startFromOrigin: boolean;
  readonly submodules: WorktreeSubmodules | null;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const git = yield* GitWorkflowService.GitWorkflowService;
  const { held } = input;
  const repository = held.repository;
  const memberPath = worktreeSetMemberPath(input.folder, held, path);
  const leftovers = (yield* fs.exists(memberPath).pipe(Effect.orElseSucceed(() => true)))
    ? yield* fs
        .readDirectory(memberPath)
        .pipe(
          Effect.mapError(
            (cause) => `Could not read ${memberPath} to restore ${repository}: ${String(cause)}`,
          ),
        )
    : [];
  if (leftovers.some((name) => !IGNORED_LEFTOVERS.has(name)))
    return yield* Effect.fail(
      `${memberPath} holds files but no git checkout, so ${repository} cannot be restored there. Move those files out of that folder, then add the repository again.`,
    );
  const hasBranch = yield* git
    .hasCommit({ cwd: repository, refName: `refs/heads/${input.branch}` })
    .pipe(Effect.orElseSucceed(() => false));
  // Decide what to cut from before anything is changed, so a refusal changes nothing.
  const cut: MemberCut | null = hasBranch
    ? null
    : yield* newMemberCut(repository, input.entry, input.startFromOrigin);
  // Git creates into an existing folder only when it is empty.
  for (const name of leftovers)
    yield* fs
      .remove(path.join(memberPath, name))
      .pipe(Effect.mapError((cause) => `Could not clear ${memberPath}: ${String(cause)}`));
  // The repository forgets the lost worktree, so its branch and path can be used again.
  yield* Effect.suspend(() => git.pruneWorktrees({ cwd: repository })).pipe(
    Effect.catchCause(() => Effect.void),
  );
  yield* git
    .createWorktree(
      {
        cwd: repository,
        refName: cut === null ? input.branch : cut.start,
        ...(cut === null ? {} : { newRefName: input.branch }),
        ...(cut?.base == null ? {} : { baseRefName: cut.base }),
        path: memberPath,
      },
      { submodules: input.submodules },
    )
    .pipe(
      Effect.mapError(
        (error) =>
          `Could not create the worktree of ${repository} again: ${"detail" in error ? error.detail : String(error)}`,
      ),
    );
  const member: WorktreeSetMember = cut === null ? held : { ...held, baseRef: cut.label };
  const members = input.existing.map((candidate) => (candidate === held ? member : candidate));
  // A plain worktree has no manifest to update.
  if (cut !== null && !input.plain)
    yield* writeWorktreeSet(input.folder, members).pipe(
      Effect.mapError((cause) => `Could not record the worktree set: ${String(cause)}`),
    );
  yield* excludeNestedMembers(input.folder, members);
  return {
    members,
    member,
    alreadyMember: false,
    baseRef: member.baseRef ?? null,
    restored: true,
  } satisfies AddedThreadRepository;
});

/**
 * Adds one repository to a thread's folder on the thread's branch. `existing`
 * is the set's members; `plain` says the folder is a plain worktree of the
 * project root (no manifest), which becomes a set whose root member is the
 * folder itself. A repository the thread already has is returned, not added
 * again; when its folder is gone or holds no `.git` it is created again
 * (`restored`), whatever the limit or a low disk says. The branch is checked
 * out when the repository already has it, else cut from the repository's
 * checked-out branch, or from its default branch on origin when none is
 * checked out. Fails, leaving the set as it was, with a sentence saying why.
 */
export const addThreadRepository = Effect.fn("worktreeSet.addRepository")(function* (input: {
  readonly folder: string;
  readonly existing: ReadonlyArray<WorktreeSetMember>;
  readonly plain: boolean;
  readonly entry: string;
  readonly checkouts: ReadonlyArray<SetRepositoryCheckout>;
  readonly projectRoot: string;
  readonly branch: string;
  readonly startFromOrigin: boolean;
  readonly submodules: WorktreeSubmodules | null;
  /** A thread holds at most this many repositories. */
  readonly limit?: number | undefined;
  readonly addedBy?: "agent" | "user" | undefined;
  readonly addedAt?: string | undefined;
  /** Why no new repository may be added now (a low disk); one already held is still returned. */
  readonly refuseNew?: string | null | undefined;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const git = yield* GitWorkflowService.GitWorkflowService;
  const root = path.resolve(input.projectRoot);
  const existing: ReadonlyArray<WorktreeSetMember> = input.plain
    ? [{ repository: root, relativePath: "" }]
    : input.existing;
  const [requested] = yield* resolveWorktreeSetRepositories(root, input.checkouts, [input.entry]);
  if (requested === undefined)
    return yield* Effect.fail(`Repository "${input.entry}" could not be resolved.`);
  const held = existing.find(
    (member) => path.resolve(member.repository) === path.resolve(requested.repository),
  );
  if (held !== undefined && !(yield* hasGit(worktreeSetMemberPath(input.folder, held, path))))
    return yield* restoreThreadRepository({
      folder: input.folder,
      existing,
      plain: input.plain,
      held,
      entry: input.entry,
      branch: input.branch,
      startFromOrigin: input.startFromOrigin,
      submodules: input.submodules,
    });
  if (held !== undefined)
    return {
      members: existing,
      member: held,
      alreadyMember: true,
      baseRef: held.baseRef ?? null,
      restored: false,
    } satisfies AddedThreadRepository;
  if (requested.relativePath === "")
    return yield* Effect.fail(
      "The project folder's own repository can only be added when the thread's worktree is made.",
    );
  if (input.refuseNew != null) return yield* Effect.fail(input.refuseNew);
  if (input.limit !== undefined && existing.length >= input.limit)
    return yield* Effect.fail(
      `This thread already holds ${existing.length} repositories, the most a thread can hold (${input.limit}). Finish or split the work instead of adding "${input.entry}".`,
    );
  // Laid out with the members already there, so an outside repository's
  // folder name never takes one of theirs.
  const rootEntries = yield* fs
    .readDirectory(root)
    .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
  const planned = planWorktreeSet(
    root,
    [...existing, requested].map((member) => ({
      path: member.repository,
      ...(member.id === undefined ? {} : { id: member.id }),
    })),
    path,
    [
      ...(existing.some((member) => member.relativePath === "") ? rootEntries : []),
      ...existing.map((member) => member.relativePath.split(path.sep)[0] ?? ""),
    ],
  );
  const laidOut =
    planned.find(
      (candidate) => path.resolve(candidate.repository) === path.resolve(requested.repository),
    ) ?? requested;
  const memberPath = worktreeSetMemberPath(input.folder, laidOut, path);
  if (yield* fs.exists(memberPath).pipe(Effect.orElseSucceed(() => true)))
    return yield* Effect.fail(`${memberPath} already exists in this thread's worktree.`);
  const repository = laidOut.repository;
  const hasBranch = yield* git
    .hasCommit({ cwd: repository, refName: `refs/heads/${input.branch}` })
    .pipe(Effect.orElseSucceed(() => false));
  // Decide what to cut from before anything is written, so a refusal changes nothing.
  const cut: MemberCut = hasBranch
    ? { start: input.branch, base: null, label: input.branch }
    : yield* newMemberCut(repository, input.entry, input.startFromOrigin);
  const member: WorktreeSetMember = {
    ...laidOut,
    baseRef: cut.label,
    ...(input.addedBy === undefined ? {} : { addedBy: input.addedBy }),
    ...(input.addedAt === undefined ? {} : { addedAt: input.addedAt }),
  };
  const members = [...existing, member];
  yield* writeWorktreeSet(input.folder, members).pipe(
    Effect.mapError((cause) => `Could not record the worktree set: ${String(cause)}`),
  );
  const created = yield* git
    .createWorktree(
      {
        cwd: repository,
        refName: cut.start,
        ...(hasBranch ? {} : { newRefName: input.branch }),
        ...(cut.base === null ? {} : { baseRefName: cut.base }),
        path: memberPath,
      },
      { submodules: input.submodules },
    )
    .pipe(
      Effect.mapError(
        (error) =>
          `Could not create the worktree of ${repository}: ${"detail" in error ? error.detail : String(error)}`,
      ),
      Effect.exit,
    );
  if (Exit.isFailure(created)) {
    // Put the set back as it was; a plain worktree has no manifest.
    yield* (
      input.plain
        ? removeWorktreeSetManifest(input.folder)
        : writeWorktreeSet(input.folder, input.existing)
    ).pipe(Effect.ignore);
    return yield* Effect.failCause(created.cause);
  }
  yield* excludeNestedMembers(input.folder, members);
  return {
    members,
    member,
    alreadyMember: false,
    baseRef: cut.label,
    restored: false,
  } satisfies AddedThreadRepository;
});

/**
 * `addThreadRepository` for a caller that holds only the member list: no
 * members means a plain worktree, and a repository already there is an error.
 * Returns the members now in the set.
 */
export const addWorktreeSetMember = Effect.fn("worktreeSet.addMember")(function* (input: {
  readonly folder: string;
  readonly existing: ReadonlyArray<WorktreeSetMember>;
  readonly entry: string;
  readonly checkouts: ReadonlyArray<SetRepositoryCheckout>;
  readonly projectRoot: string;
  readonly branch: string;
  readonly startFromOrigin: boolean;
  readonly submodules: WorktreeSubmodules | null;
}) {
  const added = yield* addThreadRepository({ ...input, plain: input.existing.length === 0 });
  if (added.alreadyMember)
    return yield* Effect.fail(`Repository "${input.entry}" is already in this thread's worktree.`);
  return added.members;
});

/**
 * Removes the members of a set, deepest first so a nested worktree never
 * blocks the one holding it, then the manifest once every member is gone.
 * Each removal goes through the removal guard. Returns the members kept, with
 * why.
 */
export const removeWorktreeSetMembers = Effect.fn("worktreeSet.remove")(function* (input: {
  readonly folder: string;
  readonly members: ReadonlyArray<WorktreeSetMember>;
  readonly context?: WorktreeRemovalContext | undefined;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const git = yield* GitWorkflowService.GitWorkflowService;
  const kept: Array<{ readonly member: WorktreeSetMember; readonly reason: string }> = [];
  const deepestFirst = input.members.toReversed();
  for (const member of deepestFirst) {
    const memberPath = worktreeSetMemberPath(input.folder, member, path);
    // Removing a folder removes everything in it, including a member kept above.
    const holdsKept = kept.find((entry) =>
      worktreeSetMemberPath(input.folder, entry.member, path).startsWith(
        `${memberPath}${path.sep}`,
      ),
    );
    if (holdsKept !== undefined) {
      kept.push({ member, reason: `It holds ${holdsKept.member.repository}, which stays.` });
      continue;
    }
    const outcome = yield* git
      .removeWorktree({ cwd: member.repository, path: memberPath, force: false }, input.context)
      .pipe(
        Effect.as(null),
        Effect.catch((error) =>
          Effect.succeed(
            "detail" in error && typeof error.detail === "string"
              ? error.detail
              : "It could not be removed.",
          ),
        ),
      );
    if (outcome !== null) kept.push({ member, reason: outcome });
  }
  if (kept.length === 0) {
    // Each repository forgets the worktree, so its branch can be checked out again.
    yield* Effect.forEach(
      input.members,
      (member) =>
        Effect.suspend(() => git.pruneWorktrees({ cwd: member.repository })).pipe(
          Effect.catchCause(() => Effect.void),
        ),
      { discard: true },
    );
    yield* removeNestedExcludes(input.folder, input.members);
    yield* removeWorktreeSetManifest(input.folder).pipe(Effect.ignore);
    // The folder of an umbrella set is plain; remove it once it is empty.
    const remaining = yield* fs
      .readDirectory(input.folder)
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => ["?"]));
    // Checked empty above; a folder is only removed with `recursive`.
    if (remaining.length === 0)
      yield* fs.remove(input.folder, { recursive: true }).pipe(Effect.ignore);
  }
  return kept;
});

export type WorktreeSetRestore =
  | { readonly _tag: "Restored"; readonly recreated: ReadonlyArray<WorktreeSetMember> }
  | { readonly _tag: "BranchMissing"; readonly member: WorktreeSetMember }
  | { readonly _tag: "Failed"; readonly member: WorktreeSetMember; readonly error: unknown };

/** Recreates the members whose folders are missing, from `branch`, shallowest first. */
export const restoreWorktreeSet = Effect.fn("worktreeSet.restore")(function* (input: {
  readonly folder: string;
  readonly members: ReadonlyArray<WorktreeSetMember>;
  readonly branch: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const git = yield* GitWorkflowService.GitWorkflowService;
  const recreated: Array<WorktreeSetMember> = [];
  for (const member of input.members) {
    const memberPath = worktreeSetMemberPath(input.folder, member, path);
    // A folder without `.git` (left by a submodule path, say) is not the member.
    if (yield* hasGit(memberPath)) continue;
    const hasBranch = yield* git
      .hasCommit({ cwd: member.repository, refName: `refs/heads/${input.branch}` })
      .pipe(Effect.orElseSucceed(() => false));
    if (!hasBranch) return { _tag: "BranchMissing", member } as WorktreeSetRestore;
    const exit = yield* git
      .pruneWorktrees({ cwd: member.repository })
      .pipe(
        Effect.andThen(
          git.createWorktree({ cwd: member.repository, refName: input.branch, path: memberPath }),
        ),
        Effect.exit,
      );
    if (Exit.isFailure(exit))
      return { _tag: "Failed", member, error: Cause.squash(exit.cause) } as WorktreeSetRestore;
    recreated.push(member);
  }
  yield* excludeNestedMembers(input.folder, input.members);
  return { _tag: "Restored", recreated } as WorktreeSetRestore;
});

const hasGit = (folder: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    return yield* fs.exists(path.join(folder, ".git")).pipe(Effect.orElseSucceed(() => false));
  });
