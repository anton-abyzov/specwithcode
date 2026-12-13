// @effect-diagnostics nodeBuiltinImport:off
/**
 * CopilotPersonalSkillDirs: personal skills for a Copilot CLI that has its own home.
 *
 * Copilot CLI reads personal skills from `$COPILOT_HOME/skills` and reads
 * `~/.agents/skills` only while `COPILOT_HOME` is unset. A second Copilot
 * account with its own `COPILOT_HOME` therefore loses every personal skill.
 * The CLI also reads the folders listed in `COPILOT_SKILLS_DIRS`, so such an
 * instance gets the two personal folders added there, as absolute paths.
 *
 * @module provider/acp/CopilotPersonalSkillDirs
 */
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { isLocalGitHubCopilotCommand } from "@specweave-studio/contracts";

import { COPILOT_USAGE_AGENT_ID } from "../copilotUsageLimits.ts";

type Join = (...parts: ReadonlyArray<string>) => string;

/** A path with a leading `~` made absolute and trailing separators removed. */
export function resolveCopilotPath(value: string, home: string, join: Join): string {
  const trimmed = value.trim();
  const expanded =
    trimmed === "~"
      ? home
      : trimmed.startsWith("~/") || trimmed.startsWith("~\\")
        ? join(home, trimmed.slice(2))
        : trimmed;
  const stripped = expanded.replace(/[\\/]+$/, "");
  // Keep a root such as "/" or "C:\" whole.
  return stripped === "" || /^[A-Za-z]:$/.test(stripped) ? expanded : stripped;
}

/** The home Copilot CLI reads, absolute: `COPILOT_HOME` when set, else `~/.copilot`. */
export function resolveCopilotHomeDir(
  environment: NodeJS.ProcessEnv,
  home: string,
  join: Join,
): string {
  const configured = environment.COPILOT_HOME?.trim();
  return resolveCopilotPath(configured || join(home, ".copilot"), home, join);
}

/** Whether `COPILOT_HOME` points somewhere other than the default `~/.copilot`. */
export function hasOwnCopilotHome(
  environment: NodeJS.ProcessEnv,
  home: string,
  join: Join,
): boolean {
  if (!environment.COPILOT_HOME?.trim()) return false;
  return (
    resolveCopilotHomeDir(environment, home, join) !==
    resolveCopilotPath(join(home, ".copilot"), home, join)
  );
}

/** The `COPILOT_SKILLS_DIRS` entries, `~` resolved, blanks and repeats dropped. */
export function copilotSkillsDirEntries(
  environment: NodeJS.ProcessEnv,
  home: string,
  join: Join,
): ReadonlyArray<string> {
  const entries = (environment.COPILOT_SKILLS_DIRS ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
    .map((entry) => resolveCopilotPath(entry, home, join));
  return [...new Set(entries)];
}

/**
 * The environment with `~/.agents/skills` and `~/.copilot/skills` added to
 * `COPILOT_SKILLS_DIRS` when `COPILOT_HOME` is not the default home. Entries
 * already there stay first. Any other environment is returned unchanged.
 */
export function withCopilotPersonalSkillDirs(
  environment: NodeJS.ProcessEnv,
  home: string,
  join: Join,
): NodeJS.ProcessEnv {
  if (!hasOwnCopilotHome(environment, home, join)) return environment;
  const dirs = [
    ...new Set([
      ...copilotSkillsDirEntries(environment, home, join),
      resolveCopilotPath(join(home, ".agents", "skills"), home, join),
      resolveCopilotPath(join(home, ".copilot", "skills"), home, join),
    ]),
  ].join(",");
  return environment.COPILOT_SKILLS_DIRS === dirs
    ? environment
    : { ...environment, COPILOT_SKILLS_DIRS: dirs };
}

/**
 * {@link withCopilotPersonalSkillDirs} for an ACP instance's launch
 * environment: applied to the GitHub Copilot registry agent and to a local
 * command that runs Copilot itself, with the home taken from the environment's
 * `HOME`.
 */
export function withCopilotPersonalSkillDirsFor(
  settings: {
    readonly agentId?: string | undefined;
    readonly source?: string | undefined;
    readonly commandPath?: string | null | undefined;
  },
  environment: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  if (settings.agentId !== COPILOT_USAGE_AGENT_ID) return environment;
  if (
    settings.source === "local" &&
    !isLocalGitHubCopilotCommand(settings.agentId, settings.commandPath)
  )
    return environment;
  const home = environment.HOME?.trim() || NodeOS.homedir();
  return withCopilotPersonalSkillDirs(environment, home, NodePath.join);
}
