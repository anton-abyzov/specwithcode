// @effect-diagnostics nodeBuiltinImport:off -- plain path math on folder names; file checks go through FileSystem.
import * as NodePath from "node:path";

import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";

/**
 * The line a review task starts with when the worker can load the sw-review
 * skill itself (AC-10, increment 1781).
 */
export const REVIEW_SKILL_LOAD_LINE = "Load the sw-review skill first, when it is installed.";

/** Where an agent finds a project or user skill, relative to a folder it reads. */
export const REVIEW_SKILL_FOLDERS = [
  ".claude/skills/sw-review/SKILL.md",
  ".agents/skills/sw-review/SKILL.md",
  ".gemini/skills/sw-review/SKILL.md",
] as const;

/** At most this many folders are read on one walk up from a folder. */
const MAX_WALK = 32;

/** The whole check gives up after this long and keeps the line as it was. */
const CHECK_BUDGET = Duration.seconds(2);

export interface ReviewSkillHintInput<E = never> {
  /** The folder the review worker runs in; null when no folder is known. */
  readonly workerCwd: string | null;
  /** The project's folder; null for a project with no folder. */
  readonly projectRoot: string | null;
  /** The user's home: the walk never reads above it, and it is read last. */
  readonly home: string | null;
  readonly exists: (path: string) => Effect.Effect<boolean, E>;
}

const isInside = (parent: string, child: string): boolean => {
  const relative = NodePath.relative(parent, child);
  return relative === "" || (!relative.startsWith("..") && !NodePath.isAbsolute(relative));
};

/**
 * `start` and its parents, nearest first, up to the filesystem root, or up to
 * `stop` when `start` is inside it. `stop` itself is left out.
 */
const foldersUp = (start: string, stop: string | null): ReadonlyArray<string> => {
  const bound = stop !== null && isInside(stop, start) ? NodePath.resolve(stop) : null;
  const folders: Array<string> = [];
  let current = NodePath.resolve(start);
  while (folders.length < MAX_WALK) {
    if (bound !== null && current === bound) break;
    folders.push(current);
    const parent = NodePath.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return folders;
};

/** The first sw-review SKILL.md found in `folders`, in order. */
const firstSkill = <E>(
  folders: ReadonlyArray<string>,
  exists: ReviewSkillHintInput<E>["exists"],
): Effect.Effect<string | null, E> =>
  Effect.gen(function* () {
    for (const folder of folders) {
      for (const relative of REVIEW_SKILL_FOLDERS) {
        const candidate = NodePath.join(folder, relative);
        if (yield* exists(candidate)) return candidate;
      }
    }
    return null;
  });

/**
 * How many of `folders` (nearest first) lie at or below the repository root:
 * the first folder holding `.git`, a file in a worktree. Gemini CLI and Codex
 * find project skills only there. Outside a repository only the folder itself
 * counts, as in GeminiCliSkills.ts.
 */
const repositoryDepth = <E>(
  folders: ReadonlyArray<string>,
  exists: ReviewSkillHintInput<E>["exists"],
): Effect.Effect<number, E> =>
  Effect.gen(function* () {
    for (let index = 0; index < folders.length; index += 1) {
      if (yield* exists(NodePath.join(folders[index]!, ".git"))) return index + 1;
    }
    return Math.min(1, folders.length);
  });

const readSkillLine = (path: string) => `Read the sw-review skill at ${path} first and follow it.`;

/**
 * The skill line of a review task:
 * - the worker's folder or a parent up to its repository root, or the home
 *   folder, has sw-review: the usual line, since the worker loads it;
 * - else a parent above the repository root (below home) or the project's
 *   folder has it: a line that names the absolute SKILL.md path to read, since
 *   the worker's own skill discovery stops at the repository root;
 * - else null, so the brief does not point at a skill nobody can load.
 * With no worker folder known, or when a check fails, the usual line stays.
 */
export const reviewSkillHint = <E>(
  input: ReviewSkillHintInput<E>,
): Effect.Effect<string | null> => {
  if (input.workerCwd === null) return Effect.succeed(REVIEW_SKILL_LOAD_LINE);
  const workerCwd = input.workerCwd;
  const homeFolders = input.home === null ? [] : [NodePath.resolve(input.home)];
  const projectFolders = input.projectRoot === null ? [] : foldersUp(input.projectRoot, input.home);
  return Effect.gen(function* () {
    const walk = foldersUp(workerCwd, input.home);
    const depth = yield* repositoryDepth(walk, input.exists);
    const loadable = [...walk.slice(0, depth), ...homeFolders];
    if ((yield* firstSkill(loadable, input.exists)) !== null) return REVIEW_SKILL_LOAD_LINE;
    const above = yield* firstSkill(walk.slice(depth), input.exists);
    if (above !== null) return readSkillLine(above);
    const projectSkill = yield* firstSkill(projectFolders, input.exists);
    return projectSkill === null ? null : readSkillLine(projectSkill);
  }).pipe(
    Effect.timeoutOption(CHECK_BUDGET),
    Effect.map(Option.getOrElse((): string | null => REVIEW_SKILL_LOAD_LINE)),
    Effect.orElseSucceed((): string | null => REVIEW_SKILL_LOAD_LINE),
  );
};

/**
 * reviewSkillHint over the server's file system. Without one the usual line
 * stays, as before this check existed.
 */
export const reviewSkillHintWith = (
  fileSystem: Option.Option<FileSystem.FileSystem>,
  input: Omit<ReviewSkillHintInput, "exists">,
): Effect.Effect<string | null> =>
  Option.isNone(fileSystem)
    ? Effect.succeed(REVIEW_SKILL_LOAD_LINE)
    : reviewSkillHint({ ...input, exists: (path) => fileSystem.value.exists(path) });
