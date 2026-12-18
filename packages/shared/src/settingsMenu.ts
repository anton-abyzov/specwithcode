/**
 * The app's Settings menu as a person sees it: sidebar areas, each with its
 * tabs, in order. Agent prompts, MCP tool texts, server "next step" messages
 * and docs name a place in Settings with `settingsMenuPath`, so a menu change
 * is made here once. The web sidebar (`apps/web/.../settingsSearch.ts`) is
 * checked against this list by `apps/web/.../settingsMenu.sync.test.ts`, and
 * `settingsMenuLint.guard.test.ts` fails when shipped text names a place that
 * is no longer in the menu, such as the retired "Settings > Agents".
 */

import { LIVE_AGENT_SETTINGS_LABEL } from "./liveAgent/names.ts";

export interface SettingsMenuTab {
  /** The route of the tab's page. */
  readonly path: `/settings/${string}`;
  /** The tab's label in the area's tab row. */
  readonly label: string;
}

export interface SettingsMenuArea {
  /** The sidebar entry's label. */
  readonly label: string;
  /** The small sidebar heading the area sits under, if any. */
  readonly heading?: "AI";
  readonly tabs: readonly SettingsMenuTab[];
}

export const SETTINGS_MENU = [
  {
    label: "Persi",
    tabs: [
      { path: "/settings/percy", label: "Persi" },
      { path: "/settings/google", label: "Google account" },
      { path: "/settings/writing-style", label: "Writing style" },
      { path: "/settings/messaging", label: "Messaging" },
    ],
  },
  {
    label: "Machines",
    tabs: [
      { path: "/settings/machines", label: "Machines" },
      { path: "/settings/updates", label: "Updates" },
      { path: "/settings/storage", label: "Storage" },
      { path: "/settings/chrome", label: "Chrome" },
      // Owners of Persi Connect only.
      { path: "/settings/connect-admin", label: "Connect admin" },
    ],
  },
  {
    label: "Models",
    heading: "AI",
    tabs: [
      { path: "/settings/models", label: "Tracks" },
      { path: "/settings/model-defaults", label: "Defaults" },
      { path: "/settings/model-usage", label: "Usage" },
    ],
  },
  {
    label: LIVE_AGENT_SETTINGS_LABEL,
    heading: "AI",
    tabs: [{ path: "/settings/jarvis", label: LIVE_AGENT_SETTINGS_LABEL }],
  },
  {
    label: "Providers",
    heading: "AI",
    tabs: [{ path: "/settings/providers", label: "Providers" }],
  },
  {
    label: "Instructions",
    heading: "AI",
    tabs: [{ path: "/settings/agents", label: "Instructions" }],
  },
  {
    label: "Integrations",
    heading: "AI",
    tabs: [
      { path: "/settings/integrations/access", label: "Agent access" },
      { path: "/settings/integrations/mcp", label: "MCP servers" },
      { path: "/settings/integrations/devices", label: "Devices" },
      { path: "/settings/integrations/preview", label: "Preview and recording" },
      { path: "/settings/integrations/slack", label: "Slack" },
      { path: "/settings/integrations/sharing", label: "Sharing" },
    ],
  },
  { label: "Skills", heading: "AI", tabs: [{ path: "/settings/skills", label: "Skills" }] },
  { label: "Mods", heading: "AI", tabs: [{ path: "/settings/mods", label: "Mods" }] },
  {
    label: "Projects",
    tabs: [
      { path: "/settings/projects", label: "Project" },
      { path: "/settings/threads", label: "Threads" },
      { path: "/settings/source-control", label: "Source Control" },
      { path: "/settings/scheduled-tasks", label: "Routines" },
      { path: "/settings/archived", label: "Archive" },
      // Shown once the server wires the design-system import.
      { path: "/settings/design-systems", label: "Design systems" },
    ],
  },
  {
    label: "App",
    tabs: [
      { path: "/settings/general", label: "General" },
      { path: "/settings/appearance", label: "Appearance" },
      { path: "/settings/keybindings", label: "Keybindings" },
      { path: "/settings/snap-shot", label: "SnapShots" },
      { path: "/settings/quick-ask", label: "Quick ask" },
      { path: "/settings/privacy", label: "Data & privacy" },
    ],
  },
] as const satisfies readonly SettingsMenuArea[];

/** Pages that open from another page and have no tab of their own. */
export type SettingsMenuUnlistedPage =
  | "/settings/connections"
  | "/settings/diagnostics"
  | "/settings/open-source-licenses";

export type SettingsMenuPage =
  | (typeof SETTINGS_MENU)[number]["tabs"][number]["path"]
  | SettingsMenuUnlistedPage;

/** Every sidebar label, in order. */
export const SETTINGS_AREA_LABELS: readonly string[] = SETTINGS_MENU.map((area) => area.label);

const AREA_BY_PAGE = new Map<string, { area: SettingsMenuArea; tab: SettingsMenuTab }>(
  (SETTINGS_MENU as readonly SettingsMenuArea[]).flatMap((area) =>
    area.tabs.map((tab) => [tab.path, { area, tab }] as const),
  ),
);

/**
 * Pages that open from another page and have no tab of their own, with the
 * area and the words that lead to them.
 */
const UNLISTED_PAGES: Readonly<Record<SettingsMenuUnlistedPage, readonly string[]>> = {
  "/settings/connections": ["Machines", "Advanced connections"],
  "/settings/diagnostics": ["Machines", "Updates", "Diagnostics"],
  "/settings/open-source-licenses": ["App", "General", "Open source licenses"],
};

/**
 * The menu steps to a Settings page, as a person clicks them: the area, then
 * the tab when the area has more than one, then any further steps given
 * (a provider, a section). Area pages whose tab repeats the area's name
 * ("Persi", "Machines") are not repeated.
 *
 *   settingsMenuSteps("/settings/providers", "Antigravity")
 *   // ["Providers", "Antigravity"]
 */
export function settingsMenuSteps(page: SettingsMenuPage, ...more: string[]): string[] {
  const unlisted = (UNLISTED_PAGES as Readonly<Record<string, readonly string[]>>)[page];
  if (unlisted) return [...unlisted, ...more];
  const found = AREA_BY_PAGE.get(page);
  if (!found) throw new Error(`Unknown Settings page: ${page}`);
  const { area, tab } = found;
  const steps =
    area.tabs.length > 1 && tab.label !== area.label ? [area.label, tab.label] : [area.label];
  return [...steps, ...more];
}

/**
 * "Settings > Area > Tab > ..." for a page, the form prompts, tool texts and
 * messages use to send a person somewhere in Settings.
 */
export function settingsMenuPath(page: SettingsMenuPage, ...more: string[]): string {
  return ["Settings", ...settingsMenuSteps(page, ...more)].join(" > ");
}

/**
 * One line describing the whole menu, for agent guidance:
 * "Persi (Persi, Google account, Messaging); Machines (...); ...".
 */
export function settingsMenuOutline(): string {
  return (SETTINGS_MENU as readonly SettingsMenuArea[])
    .map((area) =>
      area.tabs.length > 1
        ? `${area.label} (${area.tabs.map((tab) => tab.label).join(", ")})`
        : area.label,
    )
    .join("; ");
}
