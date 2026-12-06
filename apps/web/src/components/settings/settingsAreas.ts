import { isIntegrationsPath } from "./integrations/integrationsTabs";
import {
  SETTINGS_NAV_GROUPS,
  SETTINGS_OWNER_ONLY_PATHS,
  type SettingsPath,
} from "./settingsSearch";

/**
 * Settings has five areas, one sidebar entry each; an area's pages are its
 * tabs. Pages keep their own addresses, so links and search results written
 * for a page still open it, now as a tab of its area.
 */
export type SettingsArea = (typeof SETTINGS_NAV_GROUPS)[number];

/** Pages that open from another page and have no tab of their own. */
const UNLISTED_PAGE_AREAS: Readonly<Record<string, string>> = {
  "/settings/diagnostics": "Machines",
  "/settings/open-source-licenses": "App",
};

/** The page whose tab is selected while a page without a tab is open. */
const UNLISTED_PAGE_TABS: Readonly<Record<string, SettingsPath>> = {
  "/settings/connections": "/settings/machines",
  "/settings/diagnostics": "/settings/updates",
  "/settings/open-source-licenses": "/settings/general",
};

const normalize = (pathname: string) => pathname.replace(/\/+$/, "") || "/";

/** The page a pathname is, with the tabs of Integrations folded into Integrations. */
export function settingsPageForPath(pathname: string): SettingsPath | null {
  const path = normalize(pathname);
  if (isIntegrationsPath(path)) return "/settings/integrations";
  // A page's own sub-pages, such as one provider under Providers, stay on its tab.
  const page = SETTINGS_NAV_GROUPS.flatMap((area) => area.paths).find(
    (entry) => entry === path || path.startsWith(`${entry}/`),
  );
  return page ?? null;
}

/** The area a settings page belongs to, or null outside Settings' pages. */
export function settingsAreaForPath(pathname: string): SettingsArea | null {
  const path = normalize(pathname);
  const unlisted = UNLISTED_PAGE_AREAS[path];
  if (unlisted) return SETTINGS_NAV_GROUPS.find((area) => area.label === unlisted) ?? null;
  const page = settingsPageForPath(path);
  if (page === null) return null;
  return SETTINGS_NAV_GROUPS.find((area) => area.paths.includes(page)) ?? null;
}

/** The tab shown as selected for a pathname. */
export function settingsTabForPath(pathname: string): SettingsPath | null {
  const path = normalize(pathname);
  return UNLISTED_PAGE_TABS[path] ?? settingsPageForPath(path);
}

export interface SettingsNavVisibility {
  readonly isConnectAdmin: boolean;
  readonly overviewVisible: boolean;
}

/**
 * Whether a page has a tab. Advanced connections opens from Machines. Skills
 * also has a machine-wide view, so it shows without a project; the Project
 * page does not. An owner-only page shows only once SpecWithCode Connect
 * confirmed that this account is an owner.
 */
export function isSettingsNavItemShown(to: SettingsPath, state: SettingsNavVisibility) {
  if (to === "/settings/connections") return false;
  if (SETTINGS_OWNER_ONLY_PATHS.has(to)) return state.isConnectAdmin;
  return to !== "/settings/projects" || state.overviewVisible;
}

/** An area's tabs, in order, under the same rules as the old sidebar entries. */
export function settingsAreaTabs(area: SettingsArea, state: SettingsNavVisibility) {
  return area.paths.filter((path) => isSettingsNavItemShown(path, state));
}

/** Where an area's sidebar entry opens: its first tab. */
export function settingsAreaEntry(area: SettingsArea, state: SettingsNavVisibility): SettingsPath {
  return settingsAreaTabs(area, state)[0] ?? area.paths[0]!;
}

/** Every page a search may open, in tab order, including pages that open from another page. */
export function settingsSearchablePages(state: SettingsNavVisibility): SettingsPath[] {
  return [
    ...SETTINGS_NAV_GROUPS.flatMap((area) => settingsAreaTabs(area, state)),
    "/settings/connections",
  ];
}
