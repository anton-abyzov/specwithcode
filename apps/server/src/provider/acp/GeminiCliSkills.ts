/**
 * GeminiCliSkills: the skills Gemini CLI loads, found by a folder scan.
 *
 * Gemini CLI advertises no skills over ACP (0.70 sends memory, extensions and
 * other commands only), so the composer's skill list for a Gemini instance was
 * empty although the agent activates skills. This scan lists what Gemini CLI
 * reads for a folder: `.gemini/skills` and `.agents/skills` in the folder and
 * each parent up to the repository root, then `.gemini/skills` and
 * `.agents/skills` under `GEMINI_CLI_HOME` (else the home folder). Each skill
 * is `<root>/<name>/SKILL.md`; folders starting with `_` or `.` are skipped,
 * and the first root that holds a name wins. Rows carry `discovery:
 * "folder-scan"`: the app found the file, the agent did not report it.
 *
 * @module provider/acp/GeminiCliSkills
 */
import type { ServerProviderSkill } from "@specweave-studio/contracts";
import type * as Crypto from "effect/Crypto";
import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { parse as parseYamlDocument } from "yaml";

import { resolveAntigravityUserHome } from "../Drivers/AntigravitySkills.ts";
import type { ProviderInstance } from "../ProviderDriver.ts";
import type { ServerProviderShape } from "../ServerProvider.ts";

/** The ACP registry id of Gemini CLI. */
export const GEMINI_CLI_AGENT_ID = "gemini";

/** Only the frontmatter is needed, so a skill file is read up to this many bytes. */
const MAX_SKILL_HEAD_BYTES = 64 * 1024;
const MAX_SCAN_ENTRIES = 10_000;
/** Parents walked while looking for the repository root. */
const MAX_PARENT_FOLDERS = 64;

const FRONTMATTER_PATTERN = /^﻿?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
const SkillFrontmatter = Schema.Struct({
  name: Schema.optional(Schema.NullOr(Schema.Unknown)),
  description: Schema.optional(Schema.NullOr(Schema.Unknown)),
});
const decodeSkillFrontmatter = Schema.decodeUnknownOption(SkillFrontmatter);

export interface GeminiCliSkillsScan {
  readonly skills: ReadonlyArray<ServerProviderSkill>;
  /** A folder or file was there but could not be read, or the scan hit its limit. */
  readonly incomplete: boolean;
}

/** Gemini disables a skill by its frontmatter name with path characters made dashes. */
export const geminiCliSkillName = (name: string) => name.replace(/[:\\/<>*?"|]/g, "-");

function readFrontmatter(contents: string): { name?: string; description?: string } {
  const match = FRONTMATTER_PATTERN.exec(contents);
  if (!match) return {};
  let document: unknown;
  try {
    document = parseYamlDocument(match[1] ?? "");
  } catch {
    return {};
  }
  const decoded = decodeSkillFrontmatter(document ?? {});
  if (decoded._tag === "None") return {};
  const name = typeof decoded.value.name === "string" ? decoded.value.name.trim() : "";
  const description =
    typeof decoded.value.description === "string" ? decoded.value.description.trim() : "";
  return { ...(name ? { name } : {}), ...(description ? { description } : {}) };
}

/** The Gemini home: `GEMINI_CLI_HOME` (relative to the agent's folder), else the user's home. */
export function geminiCliHome(
  environment: NodeJS.ProcessEnv,
  cwd: string,
  path: Path.Path,
  platform: NodeJS.Platform,
): string {
  const cliHome = environment.GEMINI_CLI_HOME?.trim();
  if (cliHome) return path.resolve(cwd, cliHome);
  return resolveAntigravityUserHome(platform, environment);
}

/**
 * The skills Gemini CLI reads for `cwd`. Never fails: an unreadable folder or
 * file marks the scan incomplete and the rest is still listed.
 */
export const discoverGeminiCliSkills = Effect.fn("discoverGeminiCliSkills")(function* (input: {
  readonly cwd: string;
  readonly environment: NodeJS.ProcessEnv;
  readonly platform?: NodeJS.Platform;
}): Effect.fn.Return<GeminiCliSkillsScan, never, FileSystem.FileSystem | Path.Path> {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  let incomplete = false;
  let remainingEntries = MAX_SCAN_ENTRIES;

  /** Undefined when absent; a failed read other than "not found" marks the scan incomplete. */
  const attempt = <A>(effect: Effect.Effect<A, PlatformError.PlatformError>) =>
    effect.pipe(
      Effect.catchTags({
        PlatformError: (cause) =>
          Effect.sync(() => {
            if (cause.reason._tag !== "NotFound") incomplete = true;
            return undefined;
          }),
      }),
    );

  const cwd = path.resolve(input.cwd);
  // The folder and its parents up to the repository root; the folder alone
  // when it is not inside a repository. `.git` is a file in a worktree.
  const projectFolders: Array<string> = [cwd];
  let repositoryFound = false;
  for (let folder = cwd, steps = 0; steps < MAX_PARENT_FOLDERS; steps += 1) {
    const marker = yield* attempt(fileSystem.exists(path.join(folder, ".git")));
    if (marker === true) {
      repositoryFound = true;
      break;
    }
    const parent = path.dirname(folder);
    if (parent === folder) break;
    folder = parent;
    projectFolders.push(folder);
  }
  const platform = input.platform ?? (yield* HostProcessPlatform);
  const home = geminiCliHome(input.environment, cwd, path, platform);
  const userRoots = [path.join(home, ".gemini", "skills"), path.join(home, ".agents", "skills")];
  const roots: Array<{ readonly directory: string; readonly scope: "project" | "user" }> = [];
  for (const folder of repositoryFound ? projectFolders : [cwd]) {
    for (const directory of [
      path.join(folder, ".gemini", "skills"),
      path.join(folder, ".agents", "skills"),
    ]) {
      // A repository at the home folder: its skill folders are the user's.
      if (!userRoots.includes(directory)) roots.push({ directory, scope: "project" });
    }
  }
  for (const directory of userRoots) roots.push({ directory, scope: "user" });

  const skillsByName = new Map<string, ServerProviderSkill>();
  const otherCopies = new Map<string, Array<{ path: string; scope: string | null }>>();
  for (const root of roots) {
    const entries = yield* attempt(fileSystem.readDirectory(root.directory));
    if (entries === undefined) continue;
    for (const entry of entries.toSorted()) {
      if (remainingEntries <= 0) {
        incomplete = true;
        break;
      }
      remainingEntries -= 1;
      if (entry.startsWith("_") || entry.startsWith(".")) continue;
      // `stat` follows links, so a linked skill folder is read like a real one.
      // A plain file beside the skill folders (a README) is not a skill.
      const entryInfo = yield* attempt(fileSystem.stat(path.join(root.directory, entry)));
      if (entryInfo?.type !== "Directory") continue;
      const skillPath = path.join(root.directory, entry, "SKILL.md");
      const info = yield* attempt(fileSystem.stat(skillPath));
      if (info?.type !== "File") continue;
      const head = yield* attempt(
        fileSystem
          .stream(skillPath, { bytesToRead: MAX_SKILL_HEAD_BYTES })
          .pipe(Stream.decodeText(), Stream.mkString),
      );
      if (head === undefined) continue;
      const frontmatter = readFrontmatter(head);
      const name = geminiCliSkillName(frontmatter.name ?? entry);
      if (!name.trim()) continue;
      if (skillsByName.has(name)) {
        const copies = otherCopies.get(name) ?? [];
        copies.push({ path: skillPath, scope: root.scope });
        otherCopies.set(name, copies);
        continue;
      }
      skillsByName.set(name, {
        name,
        path: skillPath,
        scope: root.scope,
        enabled: true,
        discovery: "folder-scan",
        ...(frontmatter.description ? { description: frontmatter.description } : {}),
      });
    }
  }
  const skills = [...skillsByName.values()]
    .map((skill) => {
      const copies = otherCopies.get(skill.name);
      return copies ? { ...skill, otherCopies: copies } : skill;
    })
    .sort((left, right) => left.name.localeCompare(right.name));
  return { skills, incomplete };
});

/** True when the agent itself reported skills, as opposed to an app folder scan. */
const agentReportedSkills = (skills: ReadonlyArray<ServerProviderSkill>) =>
  skills.some((skill) => skill.discovery !== "folder-scan");

/**
 * The ACP registry driver's per-folder snapshot for Gemini CLI: the machine
 * snapshot with the folder's scanned skills, unless the agent advertised its
 * own over ACP. Other agents get nothing, so their machine list stays theirs.
 */
export function geminiCliSkillsForCwd(
  input: {
    readonly settings: { readonly agentId: string };
    readonly environment: NodeJS.ProcessEnv;
  },
  snapshot: Pick<ServerProviderShape, "getSnapshot">,
  provide: <A, E>(
    effect: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path | Crypto.Crypto>,
  ) => Effect.Effect<A, E>,
): Pick<ProviderInstance, "snapshotForCwd"> {
  if (input.settings.agentId !== GEMINI_CLI_AGENT_ID) return {};
  return {
    snapshotForCwd: (cwd: string) =>
      snapshot.getSnapshot.pipe(
        Effect.flatMap((machine) => {
          const { skillsIncomplete: _machineIncomplete, ...rest } = machine;
          return !machine.enabled || agentReportedSkills(machine.skills)
            ? Effect.succeed(machine)
            : provide(discoverGeminiCliSkills({ cwd, environment: input.environment })).pipe(
                Effect.map((scan) => ({
                  ...rest,
                  skills: scan.skills,
                  ...(scan.incomplete ? { skillsIncomplete: true } : {}),
                })),
              );
        }),
      ),
  };
}
