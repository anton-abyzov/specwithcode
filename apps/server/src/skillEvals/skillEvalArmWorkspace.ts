/**
 * The folder and environment of one skill eval arm (increment 1928, AC-03).
 *
 * - The with arm gets a copy of the skill at `<folder>/.claude/skills/<name>`:
 *   `SKILL.md` and other regular files only. `evals/`, `benchmark.json`,
 *   `history/`, `*-workspace` folders and dotfiles are never copied, so
 *   expected answers never reach an arm. A symlink inside the skill refuses
 *   the copy.
 * - The without and control arms get an empty folder.
 * - The environment drops API keys, cloud-provider switches and the
 *   `CLAUDE_CODE_*` variables an agent shell leaks, so the CLI can only use
 *   the subscription login.
 *
 * @module skillEvals/skillEvalArmWorkspace
 */
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

/** Why the skill could not be copied into an arm folder. */
export class SkillEvalArmCopyRefused extends Data.TaggedError("SkillEvalArmCopyRefused")<{
  readonly reason: "symlink_in_skill" | "skill_not_listed";
  readonly detail: string;
}> {}

/** Names that never enter an arm folder, at any depth. */
const EXCLUDED_NAMES: ReadonlySet<string> = new Set(["evals", "benchmark.json", "history"]);

/** Most files one skill copy may hold. */
export const MAX_SKILL_FILES = 500;

const SKILL_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/**
 * True for an entry the copy skips: eval data, run history, workspaces and
 * dotfiles. Case-insensitive, since `Evals/` is the same folder as `evals/`
 * on the default macOS and Windows file systems.
 */
export function isExcludedSkillEntry(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.startsWith(".") || EXCLUDED_NAMES.has(lower) || lower.endsWith("-workspace");
}

/** True for a skill name that is safe as one folder name. */
export function isSafeSkillFolderName(name: string): boolean {
  return SKILL_NAME.test(name) && name !== "." && name !== "..";
}

/**
 * Copies the skill at `source` into `<armFolder>/.claude/skills/<name>`.
 * Returns the relative paths it copied.
 */
export const copySkillIntoArm = Effect.fn("skillEvalArmWorkspace.copySkillIntoArm")(function* (
  source: string,
  name: string,
  armFolder: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if (!isSafeSkillFolderName(name)) {
    return yield* new SkillEvalArmCopyRefused({
      reason: "skill_not_listed",
      detail: "The skill name is not a safe folder name.",
    });
  }
  const refuse = (reason: SkillEvalArmCopyRefused["reason"], detail: string) =>
    new SkillEvalArmCopyRefused({ reason, detail });
  const isLink = (target: string) =>
    fs.readLink(target).pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    );
  // A skill folder installed as a link to its real folder is fine; links inside it are not.
  const root = yield* fs
    .realPath(source)
    .pipe(Effect.mapError(() => refuse("skill_not_listed", "The skill folder cannot be read.")));
  const hasSkillFile = yield* fs
    .exists(path.join(root, "SKILL.md"))
    .pipe(Effect.orElseSucceed(() => false));
  if (!hasSkillFile || (yield* isLink(path.join(root, "SKILL.md")))) {
    return yield* refuse("skill_not_listed", "The skill folder has no SKILL.md file.");
  }

  const files: Array<string> = [];
  const walk = (relative: string): Effect.Effect<void, SkillEvalArmCopyRefused> =>
    Effect.gen(function* () {
      const folder = relative === "" ? root : path.join(root, relative);
      const entries = yield* fs
        .readDirectory(folder)
        .pipe(Effect.mapError(() => refuse("skill_not_listed", "A skill folder cannot be read.")));
      for (const entry of [...entries].sort()) {
        if (isExcludedSkillEntry(entry)) continue;
        const childRelative = relative === "" ? entry : path.join(relative, entry);
        const child = path.join(root, childRelative);
        if (yield* isLink(child)) {
          return yield* refuse(
            "symlink_in_skill",
            `The skill holds a symbolic link: ${childRelative}`,
          );
        }
        const info = yield* fs
          .stat(child)
          .pipe(Effect.mapError(() => refuse("skill_not_listed", "A skill file cannot be read.")));
        if (info.type === "Directory") {
          yield* walk(childRelative);
        } else if (info.type === "File") {
          files.push(childRelative);
          if (files.length > MAX_SKILL_FILES) {
            return yield* refuse(
              "skill_not_listed",
              `The skill holds more than ${MAX_SKILL_FILES} files.`,
            );
          }
        }
        // Sockets, pipes and devices are skipped.
      }
    });
  yield* walk("");

  const target = path.join(armFolder, ".claude", "skills", name);
  const copyFailed = () =>
    refuse("skill_not_listed", "The skill could not be copied into the arm folder.");
  yield* fs.makeDirectory(target, { recursive: true }).pipe(Effect.mapError(copyFailed));
  for (const file of files) {
    const destination = path.join(target, file);
    yield* fs
      .makeDirectory(path.dirname(destination), { recursive: true })
      .pipe(Effect.mapError(copyFailed));
    yield* fs.copyFile(path.join(root, file), destination).pipe(Effect.mapError(copyFailed));
  }
  return files;
});

/** Variables removed by exact name. */
const REMOVED_VARIABLES: ReadonlySet<string> = new Set([
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_BASE_URL",
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
  "CLAUDE_CODE_USE_FOUNDRY",
  "AWS_BEARER_TOKEN_BEDROCK",
  "OPENAI_API_KEY",
  "OPENAI_BASE_URL",
  // Set by a parent Claude Code session.
  "CLAUDECODE",
]);

/** Prefixes removed: every Anthropic and Claude Code switch a parent shell may leak. */
const REMOVED_PREFIXES: ReadonlyArray<string> = ["ANTHROPIC_", "CLAUDE_CODE_", "CLAUDE_AGENT_SDK_"];

/** Variables always kept when the base environment has them. */
export const KEPT_ARM_VARIABLES: ReadonlyArray<string> = [
  "HOME",
  "PATH",
  "USER",
  "TERM",
  "LANG",
  "TMPDIR",
];

/**
 * The environment an arm runs with: the provider instance's environment
 * without API keys, cloud-provider switches or leaked Claude Code variables.
 */
export function skillEvalArmEnvironment(base: NodeJS.ProcessEnv): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(base)) {
    if (value === undefined) continue;
    const upper = key.toUpperCase();
    if (REMOVED_VARIABLES.has(upper)) continue;
    if (REMOVED_PREFIXES.some((prefix) => upper.startsWith(prefix))) continue;
    env[key] = value;
  }
  for (const key of KEPT_ARM_VARIABLES) {
    const value = base[key];
    if (value !== undefined) env[key] = value;
  }
  return env;
}
