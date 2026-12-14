/**
 * Links the project's skill folders into a thread's own folder (1792 AC-03).
 *
 * A thread that runs in a worktree only sees the skills its checkout has. Skills
 * the project keeps out of git (ignored or never committed) and every skill of
 * the project folder when the thread works in a nested repository's worktree are
 * missing there. Each skill folder the project has and the thread folder lacks
 * is linked in under the same skill root: never overwriting anything, replacing
 * only a dangling link git does not track, a junction on Windows.
 *
 * Only a folder the app made for a thread is written to: a linked git worktree
 * (never a repository's main checkout) or a worktree set's folder, which has the
 * set's manifest beside it. Links stay out of `git status` without touching the
 * repository's shared `info/exclude`: a path git already ignores is left alone,
 * any other is named in a `.gitignore` this module keeps inside the thread
 * folder's own skill root, which ignores itself. A link is made only once git
 * confirms it is ignored.
 *
 * Best effort and idempotent: every failure is skipped and named in the result,
 * and nothing here throws.
 *
 * @module worktreeProjectSkills
 */
// @effect-diagnostics-next-line nodeBuiltinImport:off - plain folder work beside Effect callers.
import * as NodeChildProcess from "node:child_process";
// @effect-diagnostics-next-line nodeBuiltinImport:off - plain folder work beside Effect callers.
import * as NodeFS from "node:fs";
// @effect-diagnostics-next-line nodeBuiltinImport:off - plain folder work beside Effect callers.
import * as NodeFSP from "node:fs/promises";
import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { nodePath as NodePath } from "../nodePath.ts";
import { worktreeSetManifestPath } from "../worktreeSet.ts";

/** Skill roots, relative to a project or thread folder. */
export const PROJECT_SKILL_ROOTS = [
  ".claude/skills",
  ".agents/skills",
  ".github/skills",
  ".gemini/skills",
  ".cursor/skills",
  ".codex/skills",
] as const;

/** One skill name per line: never linked into any thread folder. */
export const NO_WORKTREE_LINKS_FILE = ".agents/skills/.no-worktree-links";

/** The first line of each `.gitignore` this module keeps in a thread folder's skill root. */
export const SKILL_LINK_IGNORE_TAG = "# Persi project skill links";

/** The shared root goes first, so a relative link into it resolves before the others are read. */
const ROOT_ORDER: ReadonlyArray<string> = [
  ".agents/skills",
  ...PROJECT_SKILL_ROOTS.filter((root) => root !== ".agents/skills"),
];
/**
 * A skill folder name that is safe as a path and as a gitignore pattern: no
 * control characters, separators, wildcards, `!`, `#` or spaces.
 */
const SAFE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/u;
/** At most this many entries are read across the project's roots. */
const MAX_ENTRIES = 200;
const GIT_TIMEOUT_MS = 5_000;

export interface WorktreeProjectSkillsInput {
  readonly projectRoot: string;
  readonly worktree: string;
  readonly platform?: NodeJS.Platform;
  /** Environment for git; defaults to the server's. */
  readonly environment?: NodeJS.ProcessEnv;
  /** Makes one link; for tests. */
  readonly link?: (target: string, at: string, type: "junction" | "dir") => Promise<void>;
}

export interface SkippedSkillLink {
  /** Path relative to the thread folder, `/` separated. */
  readonly path: string;
  readonly reason: string;
}

export interface WorktreeProjectSkillsResult {
  /** Links made, relative to the thread folder. */
  readonly linked: ReadonlyArray<string>;
  /** Paths, relative to the thread folder, newly named in a skill root's `.gitignore`. */
  readonly excluded: ReadonlyArray<string>;
  readonly skipped: ReadonlyArray<SkippedSkillLink>;
}

interface GitResult {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** Variables that could point git at another repository than the folder's. */
const REPOSITORY_VARIABLES = new Set([
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_COMMON_DIR",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_NAMESPACE",
  "GIT_PREFIX",
  "GIT_CEILING_DIRECTORIES",
]);

const runGit = (
  cwd: string,
  args: ReadonlyArray<string>,
  environment: NodeJS.ProcessEnv,
): Promise<GitResult> =>
  new Promise((resolve) => {
    try {
      NodeChildProcess.execFile(
        "git",
        ["-C", cwd, ...args],
        {
          env: {
            ...Object.fromEntries(
              Object.entries(environment).filter(([name]) => !REPOSITORY_VARIABLES.has(name)),
            ),
            LC_ALL: "C",
            GIT_OPTIONAL_LOCKS: "0",
            GIT_TERMINAL_PROMPT: "0",
          },
          timeout: GIT_TIMEOUT_MS,
          windowsHide: true,
          encoding: "utf8",
          maxBuffer: 1024 * 1024,
        },
        (error, stdout, stderr) => {
          const text = (value: unknown) => (typeof value === "string" ? value : "");
          if (error === null) return resolve({ code: 0, stdout, stderr: text(stderr) });
          const code = typeof error.code === "number" ? error.code : null;
          resolve({ code, stdout: text(stdout), stderr: text(stderr) });
        },
      );
    } catch {
      resolve({ code: null, stdout: "", stderr: "" });
    }
  });

const lstat = (path: string) => NodeFSP.lstat(path).catch(() => null);
const stat = (path: string) => NodeFSP.stat(path).catch(() => null);
const realPath = (path: string) => NodeFSP.realpath(path).catch(() => null);

/** True when `child` is `parent` or inside it. */
const within = (parent: string, child: string) => {
  const relative = NodePath.relative(parent, child);
  return relative === "" || (!relative.startsWith("..") && !NodePath.isAbsolute(relative));
};

const toPosix = (path: string) => path.split(NodePath.sep).join("/");
const lines = (text: string) => text.split(/\r?\n/u).filter((line) => line !== "");

/** The real path of `path` when it stays inside the project's real folder, else null. */
const realInside = async (projectRoot: string, path: string) => {
  const real = await realPath(path);
  return real !== null && within(projectRoot, real) ? real : null;
};

/** `projectRoot` is the project's real path; an opt-out file outside it is never read. */
const readOptOut = async (projectRoot: string): Promise<ReadonlySet<string>> => {
  const file = await realInside(projectRoot, NodePath.join(projectRoot, NO_WORKTREE_LINKS_FILE));
  const text =
    file === null
      ? ""
      : await NodeFSP.readFile(file, "utf8")
          .then((contents) => contents.slice(0, 64 * 1024))
          .catch(() => "");
  return new Set(
    text
      .split(/\r?\n/u)
      .map((line) => line.trim())
      .filter((line) => line !== "" && !line.startsWith("#")),
  );
};

/** Whether a pass met a failure that may pass, so it is tried again. */
interface PassState {
  failed: boolean;
}

interface ProjectSkill {
  readonly root: string;
  readonly name: string;
  readonly source: string;
}

/**
 * The project's skill folders with a readable `SKILL.md`, at most MAX_ENTRIES
 * read. `projectRoot` is the project's real path: a skill root or skill whose
 * real path leaves it is skipped, and only real paths inside it are read.
 */
const projectSkills = async (
  projectRoot: string,
  optOut: ReadonlySet<string>,
  skipped: SkippedSkillLink[],
): Promise<ReadonlyArray<ProjectSkill>> => {
  const found: ProjectSkill[] = [];
  let budget = MAX_ENTRIES;
  for (const root of ROOT_ORDER) {
    if (budget <= 0) break;
    const folder = NodePath.join(projectRoot, root);
    const realFolder = await realPath(folder);
    if (realFolder === null) continue;
    if (!within(projectRoot, realFolder)) {
      skipped.push({ path: root, reason: "skill root leads outside the project" });
      continue;
    }
    const names = await NodeFSP.readdir(realFolder).catch(() => [] as string[]);
    for (const name of names.toSorted()) {
      if (budget <= 0) break;
      budget -= 1;
      if (!SAFE_NAME.test(name) || name === "_archive" || optOut.has(name)) continue;
      const source = NodePath.join(folder, name);
      const realSource = await realPath(source);
      if (realSource === null) continue;
      if (!within(projectRoot, realSource)) {
        skipped.push({ path: `${root}/${name}`, reason: "skill leads outside the project" });
        continue;
      }
      if (!(await stat(realSource))?.isDirectory()) continue;
      const skillFile = await realInside(projectRoot, NodePath.join(realSource, "SKILL.md"));
      const readable =
        skillFile !== null &&
        (await NodeFSP.access(skillFile, NodeFS.constants.R_OK).then(
          () => true,
          () => false,
        ));
      if (readable) found.push({ root, name, source });
    }
  }
  return found;
};

/**
 * What kind of thread folder `worktree` is: the top of a linked git worktree,
 * a worktree set's own folder outside git, or neither (null), which is never
 * written to. A repository's main checkout, a folder inside a checkout and any
 * folder git cannot answer for are all "neither".
 */
const threadFolderKind = async (
  worktree: string,
  environment: NodeJS.ProcessEnv,
  pass: PassState,
): Promise<"git" | "plain" | null> => {
  const where = await runGit(
    worktree,
    ["rev-parse", "--show-toplevel", "--absolute-git-dir", "--git-common-dir"],
    environment,
  );
  if (where.code === 0) {
    const [top, gitDir, commonDir] = lines(where.stdout);
    if (top === undefined || gitDir === undefined || commonDir === undefined) return null;
    if ((await realPath(top)) !== worktree) return null;
    const ownDir = await realPath(gitDir);
    const sharedDir = await realPath(NodePath.resolve(worktree, commonDir));
    // A main checkout's git folder is the shared one; a linked worktree has its own.
    return ownDir !== null && sharedDir !== null && ownDir !== sharedDir ? "git" : null;
  }
  if (where.code !== null && /not a git repository/iu.test(where.stderr)) {
    const manifest = await stat(worktreeSetManifestPath(worktree, NodePath));
    return manifest?.isFile() ? "plain" : null;
  }
  // Git did not answer (missing, timed out, failed): worth another try later.
  pass.failed = true;
  return null;
};

interface PlannedLink {
  readonly skill: ProjectSkill;
  /** The skill root's real folder in the thread folder (made when missing). */
  readonly folder: string;
  readonly at: string;
  /** Relative to the thread folder, `/` separated. */
  readonly rel: string;
  /** A dangling link is there and goes first. */
  readonly replace: boolean;
}

/** The lines of a `.gitignore` this module keeps, or null when the file is someone else's. */
const ownIgnoreFile = async (file: string): Promise<ReadonlyArray<string> | null> => {
  const info = await lstat(file);
  if (info === null) return [];
  if (!info.isFile()) return null;
  const text = await NodeFSP.readFile(file, "utf8").catch(() => null);
  if (text === null) return null;
  const all = text.replace(/\r\n/gu, "\n").split("\n");
  return all[0] === SKILL_LINK_IGNORE_TAG ? all : null;
};

/**
 * In a linked worktree: drops links at tracked paths, names the others in the
 * skill root's own `.gitignore` when git does not ignore them yet, and returns
 * those git confirms it ignores.
 */
const keepOutOfGit = async (
  worktree: string,
  planned: ReadonlyArray<PlannedLink>,
  ensureFolder: (folder: string) => Promise<boolean>,
  environment: NodeJS.ProcessEnv,
  skipped: SkippedSkillLink[],
  excluded: string[],
  pass: PassState,
): Promise<ReadonlyArray<PlannedLink>> => {
  const ignoreFiles = [...new Set(planned.map((entry) => entry.folder))].map((folder) =>
    toPosix(NodePath.relative(worktree, NodePath.join(folder, ".gitignore"))),
  );
  const tracked = await runGit(
    worktree,
    ["ls-files", "-z", "--", ...planned.map((entry) => entry.rel), ...ignoreFiles],
    environment,
  );
  const unknown = (reason: string) => {
    pass.failed = true;
    for (const entry of planned) skipped.push({ path: entry.rel, reason });
    return [];
  };
  if (tracked.code !== 0) return unknown("git could not list tracked files");
  const trackedList = tracked.stdout.split("\0").filter((path) => path !== "");
  const trackedPaths = new Set(trackedList);
  // Git lists files, never folders: a path is tracked when it or anything under it is listed.
  const isTracked = (rel: string) =>
    trackedPaths.has(rel) || trackedList.some((path) => path.startsWith(`${rel}/`));
  const untracked = planned.filter((entry) => {
    if (!isTracked(entry.rel)) return true;
    skipped.push({ path: entry.rel, reason: "tracked in git" });
    return false;
  });
  if (untracked.length === 0) return [];

  const ignoredOf = async (entries: ReadonlyArray<PlannedLink>) => {
    if (entries.length === 0) return new Set<string>();
    const check = await runGit(
      worktree,
      ["check-ignore", "--no-index", "--", ...entries.map((entry) => entry.rel)],
      environment,
    );
    // 0: some ignored, 1: none ignored; anything else is unknown.
    if (check.code !== 0 && check.code !== 1) return null;
    return new Set(lines(check.stdout).map((line) => line.replace(/\/$/u, "")));
  };
  const ignored = await ignoredOf(untracked);
  if (ignored === null) return unknown("git could not check ignore rules");

  const toName = untracked.filter((entry) => !ignored.has(entry.rel));
  const byFolder = new Map<string, PlannedLink[]>();
  for (const entry of toName)
    byFolder.set(entry.folder, [...(byFolder.get(entry.folder) ?? []), entry]);
  const named: PlannedLink[] = [];
  for (const [folder, entries] of byFolder) {
    const file = NodePath.join(folder, ".gitignore");
    const cannot = (reason: string) => {
      for (const entry of entries) skipped.push({ path: entry.rel, reason });
    };
    if (trackedPaths.has(toPosix(NodePath.relative(worktree, file)))) {
      cannot("cannot keep the link out of git status");
      continue;
    }
    const existing = await ownIgnoreFile(file);
    if (existing === null) {
      cannot("cannot keep the link out of git status");
      continue;
    }
    const rules = entries.map((entry) => `/${entry.skill.name}`);
    const added = rules.filter((rule) => !existing.includes(rule));
    const written =
      (await ensureFolder(folder)) &&
      (await (
        existing.length === 0
          ? NodeFSP.writeFile(
              file,
              `${SKILL_LINK_IGNORE_TAG}\n/.gitignore\n${added.join("\n")}\n`,
              {
                flag: "wx",
              },
            )
          : added.length === 0
            ? Promise.resolve()
            : NodeFSP.appendFile(file, `${existing.at(-1) === "" ? "" : "\n"}${added.join("\n")}\n`)
      ).then(
        () => true,
        () => false,
      ));
    if (!written) {
      cannot("cannot write the skill root's .gitignore");
      continue;
    }
    named.push(...entries);
  }
  const confirmed = await ignoredOf(named);
  if (confirmed === null) pass.failed = true;
  for (const entry of named) {
    if (confirmed === null) {
      skipped.push({ path: entry.rel, reason: "git could not check ignore rules" });
      continue;
    }
    if (confirmed.has(entry.rel)) excluded.push(entry.rel);
    else skipped.push({ path: entry.rel, reason: "git does not ignore the link" });
  }
  return untracked.filter((entry) => ignored.has(entry.rel) || confirmed?.has(entry.rel) === true);
};

const noChange: WorktreeProjectSkillsResult = { linked: [], excluded: [], skipped: [] };

/** True when `real` is the thread folder's own `<worktree>/<skill root>`, for some skill root. */
const isSkillRootOf = (worktree: string, real: string) =>
  PROJECT_SKILL_ROOTS.some((root) => real === NodePath.join(worktree, root));

const ensure = async (
  input: WorktreeProjectSkillsInput,
  pass: PassState,
): Promise<WorktreeProjectSkillsResult> => {
  const platform = input.platform ?? HostProcessPlatform.defaultValue();
  const environment = input.environment ?? process.env;
  const link = input.link ?? NodeFSP.symlink;
  if (!NodePath.isAbsolute(input.projectRoot) || !NodePath.isAbsolute(input.worktree))
    return noChange;
  const projectRoot = await realPath(input.projectRoot);
  const worktree = await realPath(input.worktree);
  if (projectRoot === null || worktree === null) return noChange;
  // The project folder itself, or a folder inside it (such as a nested repository's
  // own checkout), is never written to; nor is a folder that holds the project.
  if (within(projectRoot, worktree) || within(worktree, projectRoot)) return noChange;
  if (!(await stat(worktree))?.isDirectory()) return noChange;

  const skipped: SkippedSkillLink[] = [];
  const skills = await projectSkills(projectRoot, await readOptOut(projectRoot), skipped);
  if (skills.length === 0) return { ...noChange, skipped };
  const kind = await threadFolderKind(worktree, environment, pass);
  if (kind === null) return noChange;

  // Each root the thread folder needs, resolved; a root that leads outside is never used.
  const folders = new Map<string, string | null>();
  const missingFolders = new Set<string>();
  for (const root of new Set(skills.map((skill) => skill.root))) {
    const at = NodePath.join(worktree, root);
    if ((await lstat(at)) === null) {
      // Made when a link goes there, unless a part of its path is a link.
      if ((await lstat(NodePath.dirname(at)))?.isSymbolicLink()) {
        skipped.push({ path: root, reason: "a part of the skill root's path is a link" });
        folders.set(root, null);
      } else {
        folders.set(root, at);
        missingFolders.add(at);
      }
      continue;
    }
    // It may be an alias of another skill root of the thread folder; never the
    // folder itself, a folder above it or any other folder.
    const real = await realPath(at);
    if (real === null || !isSkillRootOf(worktree, real) || !(await stat(real))?.isDirectory()) {
      skipped.push({ path: root, reason: "skill root leads outside the thread folder" });
      folders.set(root, null);
      continue;
    }
    folders.set(root, real);
  }
  const ensureFolder = async (folder: string) =>
    !missingFolders.has(folder) ||
    (await NodeFSP.mkdir(folder, { recursive: true }).then(
      () => (missingFolders.delete(folder), true),
      () => false,
    ));

  const planned: PlannedLink[] = [];
  const seen = new Set<string>();
  for (const skill of skills) {
    const folder = folders.get(skill.root) ?? null;
    if (folder === null) continue;
    const at = NodePath.join(folder, skill.name);
    if (seen.has(at)) continue;
    seen.add(at);
    const rel = toPosix(NodePath.relative(worktree, at));
    const existing = await lstat(at);
    if (existing === null) {
      planned.push({ skill, folder, at, rel, replace: false });
      continue;
    }
    // Never overwrite; already there is the common case. A dangling link goes only
    // when it is absolute, as this module makes them: a relative one may resolve
    // once another root is linked.
    if (!existing.isSymbolicLink() || (await stat(at)) !== null) continue;
    const target = await NodeFSP.readlink(at).catch(() => null);
    if (target === null || !NodePath.isAbsolute(target)) {
      // Quiet when it points at a link planned above, from the shared root.
      if (target === null || !seen.has(NodePath.resolve(NodePath.dirname(at), target)))
        skipped.push({ path: rel, reason: "a relative link is there" });
      continue;
    }
    planned.push({ skill, folder, at, rel, replace: true });
  }
  if (planned.length === 0) return { ...noChange, skipped };

  const excluded: string[] = [];
  const linkable =
    kind === "git"
      ? await keepOutOfGit(worktree, planned, ensureFolder, environment, skipped, excluded, pass)
      : planned;

  const linked: string[] = [];
  const type = platform === "win32" ? "junction" : "dir";
  for (const entry of linkable) {
    if (!(await ensureFolder(entry.folder))) {
      skipped.push({ path: entry.rel, reason: "cannot create the skill root" });
      continue;
    }
    // A link made a moment ago by another root may have fixed it.
    if (entry.replace && (await stat(entry.at)) !== null) continue;
    if (entry.replace) {
      const removed = await NodeFSP.unlink(entry.at).then(
        () => true,
        () => false,
      );
      if (!removed) {
        skipped.push({ path: entry.rel, reason: "cannot replace a dangling link" });
        continue;
      }
    }
    const made = await Promise.resolve()
      .then(() => link(entry.skill.source, entry.at, type))
      .then(
        () => null,
        (error: unknown) => (error instanceof Error ? error.message : "link failed"),
      );
    if (made !== null) {
      skipped.push({ path: entry.rel, reason: made });
      continue;
    }
    linked.push(entry.rel);
  }
  return { linked, excluded, skipped };
};

/** Results of passes that met a failure that may pass; `linkProjectSkillsOnce` retries them. */
const failedPasses = new WeakSet<object>();

/** Links the project's skills into `worktree`. Never throws. */
export const ensureWorktreeProjectSkills = async (
  input: WorktreeProjectSkillsInput,
): Promise<WorktreeProjectSkillsResult> => {
  const pass: PassState = { failed: false };
  const result = await ensure(input, pass).catch((error: unknown): WorktreeProjectSkillsResult => {
    pass.failed = true;
    return {
      ...noChange,
      skipped: [{ path: "", reason: error instanceof Error ? error.message : "failed" }],
    };
  });
  if (!pass.failed) return result;
  // A fresh object, so the shared empty result is never marked.
  const failed = { ...result };
  failedPasses.add(failed);
  return failed;
};

/** True when `value` is the result of a pass that failed inside. */
const passFailed = (value: unknown) =>
  typeof value === "object" && value !== null && failedPasses.has(value);

/**
 * A cheap summary of the project's skill roots: the entry names of each and the
 * opt-out file's write time. A new or removed skill changes it.
 */
export const projectSkillsFingerprint = async (projectRoot: string): Promise<string> => {
  const parts: string[] = [];
  for (const root of PROJECT_SKILL_ROOTS) {
    const names = await NodeFSP.readdir(NodePath.join(projectRoot, root)).catch(() => null);
    parts.push(`${root}:${names === null ? "-" : names.toSorted().join("/")}`);
  }
  const optOut = await stat(NodePath.join(projectRoot, NO_WORKTREE_LINKS_FILE));
  parts.push(`opt-out:${optOut?.mtimeMs ?? "-"}`);
  return parts.join("\n");
};

/** False when no skill root of the project has an entry, by its fingerprint. */
const hasProjectSkillEntries = (fingerprint: string) =>
  fingerprint
    .split("\n")
    .slice(0, PROJECT_SKILL_ROOTS.length)
    .some((line) => {
      const names = line.slice(line.indexOf(":") + 1);
      return names !== "-" && names !== "";
    });

/** Thread folders handled by this server process, with the fingerprint they were handled at. */
const handledFolders = new Map<string, string>();
/** Thread folders with a pass still running, even one past its time limit. */
const runningFolders = new Set<string>();

/** Forgets the folders handled so far; for tests. */
export const resetWorktreeProjectSkillsMemo = () => {
  handledFolders.clear();
  runningFolders.clear();
};

/**
 * Runs `ensureWorktreeProjectSkills` for a thread folder at most a few seconds
 * and never fails: the turn goes on either way. A folder is passed
 * over while the project's skill roots stay as they were at its last finished
 * pass; a pass that failed or ran out of time is tried again on the next turn.
 */
export const linkProjectSkillsOnce = (
  projectRoot: string | null | undefined,
  worktree: string | null | undefined,
  run: (input: WorktreeProjectSkillsInput) => Promise<unknown> = ensureWorktreeProjectSkills,
) =>
  Effect.gen(function* () {
    if (typeof projectRoot !== "string" || typeof worktree !== "string") return;
    if (worktree === projectRoot || runningFolders.has(worktree)) return;
    const skills = yield* Effect.promise(() =>
      projectSkillsFingerprint(projectRoot).catch(() => null),
    );
    // No skill folder in the project: nothing to link, so no git process is started.
    if (skills !== null && !hasProjectSkillEntries(skills)) return;
    // A folder that is not there yet is not handled: it is tried again once it exists.
    const folder = yield* Effect.promise(() => stat(worktree));
    if (folder === null || !folder.isDirectory()) return;
    // The folder's own identity is part of what was handled, so a thread folder
    // removed and made again at the same path gets its links again.
    const fingerprint =
      skills === null
        ? null
        : `${skills}\nfolder:${folder.dev}:${folder.ino}:${folder.birthtimeMs}`;
    if (fingerprint !== null && handledFolders.get(worktree) === fingerprint) return;
    const platform = yield* HostProcessPlatform;
    runningFolders.add(worktree);
    const pass = Promise.resolve()
      .then(() => run({ projectRoot, worktree, platform }))
      .finally(() => runningFolders.delete(worktree));
    // Finished only when the pass resolved in time without a failure inside it.
    const finished = yield* Effect.tryPromise(() => pass).pipe(
      Effect.timeout("3 seconds"),
      Effect.map((value) => !passFailed(value)),
      Effect.orElseSucceed(() => false),
    );
    if (finished && fingerprint !== null) handledFolders.set(worktree, fingerprint);
  });

/**
 * `linkProjectSkillsOnce` for a turn that is about to open its provider
 * session, with the project read by id. A project that cannot be read is
 * passed over: the turn goes on.
 */
export const linkProjectSkillsBeforeSession = <Id, E, R>(
  readProject: (
    id: Id,
  ) => Effect.Effect<Option.Option<{ readonly workspaceRoot: string | null }>, E, R>,
  projectId: Id,
  cwd: string | null | undefined,
) =>
  typeof cwd !== "string" || cwd === ""
    ? Effect.void
    : readProject(projectId).pipe(
        Effect.map(Option.getOrUndefined),
        Effect.orElseSucceed(() => undefined),
        Effect.flatMap((project) => linkProjectSkillsOnce(project?.workspaceRoot, cwd)),
      );
