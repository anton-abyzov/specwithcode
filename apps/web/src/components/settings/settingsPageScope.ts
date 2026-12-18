import { INTEGRATIONS_MACHINE_TAB_PATHS } from "./integrations/integrationsTabs";
import type { SettingsScopeSearch } from "./settingsScope";

/**
 * What a settings page writes to.
 * - `project`: the Project pages; a picked project edits its own settings.
 * - `global`: App and Agents pages; one value for every project, written to
 *   every connected machine. They have no picker.
 * - `machine`: pages that differ by machine (providers, source control,
 *   storage, accounts); a machine picker appears once there is more than one.
 */
export type SettingsPageScope = "project" | "global" | "machine";

export const SETTINGS_PROJECT_PATHS: ReadonlySet<string> = new Set([
  "/settings/projects",
  "/settings/skills",
]);

export const SETTINGS_GLOBAL_PATHS: ReadonlySet<string> = new Set([
  "/settings/general",
  // General's rows that moved to their areas keep General's reach.
  "/settings/percy",
  "/settings/threads",
  "/settings/appearance",
  "/settings/design-systems",
  "/settings/keybindings",
  "/settings/snap-shot",
  "/settings/quick-ask",
  "/settings/privacy",
  "/settings/archived",
  "/settings/agents",
  "/settings/scheduled-tasks",
  "/settings/mods",
]);

/**
 * Provider setup, model policy and skills belong to exactly one machine; no
 * "all machines" choice. Skills are files on each machine, so a page that
 * showed several at once would suggest a write to all of them.
 */
export const SETTINGS_SINGLE_MACHINE_PATHS: ReadonlySet<string> = new Set([
  "/settings/providers",
  "/settings/models",
  "/settings/jarvis",
  // The Models area's overview and usage read one machine, like Tracks (1709).
  "/settings/model-usage",
  "/settings/skills",
  "/settings/google",
  // The writing style is learned and kept on one machine (1903).
  "/settings/writing-style",
  // Updates, restarts, Terminal commands, background work and disk cleanup
  // suit each machine differently (a laptop, an always-on desktop), so they
  // are set one machine at a time and never show machines that disagree (1685).
  "/settings/updates",
  "/settings/storage",
  // Agent access, MCP servers and devices are set up machine by machine.
  ...INTEGRATIONS_MACHINE_TAB_PATHS,
]);

/** Pages whose scope line reads "Set up for <project> on <machine>" and says "machine". */
const SETTINGS_SET_UP_PATHS: ReadonlySet<string> = new Set(["/settings/skills"]);

/** Pages with no project to pick: "Set up on <machine>". */
const SETTINGS_SET_UP_MACHINE_PATHS: ReadonlySet<string> = new Set([
  "/settings/jarvis",
  "/settings/google",
  "/settings/writing-style",
  "/settings/updates",
  "/settings/storage",
  ...INTEGRATIONS_MACHINE_TAB_PATHS,
]);

export interface SettingsPageScopeOptions {
  /** One machine at a time: the picker offers no "All environments". */
  readonly singleMachine: boolean;
  /**
   * `set-up` is the per-machine wording, with a caption naming the machine;
   * `set-up-machine` is the same line on a page that has no project to pick.
   */
  readonly wording: "applying" | "set-up" | "set-up-machine";
}

/** How one page presents the shared scope line. */
export function settingsPageScopeOptions(pathname: string): SettingsPageScopeOptions {
  return {
    singleMachine: SETTINGS_SINGLE_MACHINE_PATHS.has(pathname),
    wording: SETTINGS_SET_UP_PATHS.has(pathname)
      ? "set-up"
      : SETTINGS_SET_UP_MACHINE_PATHS.has(pathname)
        ? "set-up-machine"
        : "applying",
  };
}

export function settingsPageScope(pathname: string): SettingsPageScope {
  if (SETTINGS_PROJECT_PATHS.has(pathname)) return "project";
  if (SETTINGS_GLOBAL_PATHS.has(pathname)) return "global";
  return "machine";
}

/**
 * The scope a page resolves. The URL keeps the remembered project so the
 * Project pages still open on it, but only those pages read it; global pages
 * ignore the machine too, so a change applies everywhere.
 */
export function effectiveSettingsSearch(
  pathname: string,
  search: SettingsScopeSearch,
): SettingsScopeSearch {
  switch (settingsPageScope(pathname)) {
    case "project":
      return search;
    case "global":
      return {};
    case "machine":
      return search.machine ? { machine: search.machine } : {};
  }
}

/** A page's scope change written back to the URL without dropping the remembered project. */
export function settingsSearchAfterScopeChange(
  pathname: string,
  current: SettingsScopeSearch,
  next: SettingsScopeSearch,
): SettingsScopeSearch {
  if (settingsPageScope(pathname) === "project") return next;
  return {
    ...(current.project ? { project: current.project } : {}),
    ...(next.machine ? { machine: next.machine } : {}),
  };
}
