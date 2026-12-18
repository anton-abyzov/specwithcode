import { LIVE_AGENT_SETTINGS_LABEL } from "@specweave-studio/shared/liveAgent/names";
import { isElectron } from "~/env";
import { DESIGN_FEATURES } from "~/components/design/designFeatures";
import { isMacPlatform, isWindowsPlatform, normalizeSearchText } from "~/lib/utils";
import type { EnvironmentId, SystemSettingsPane } from "@specweave-studio/contracts";
import type { EnvironmentConnectionPhase } from "@specweave-studio/client-runtime/connection";
import { SETTINGS_SEARCH_ITEMS } from "./settingsSearchItems";
import {
  validateSettingsScopeSearch,
  type ResolvedSettingsScope,
  type SettingsScopeSearch,
} from "./settingsScope";
import { searchSettingsGrouped, type GroupedSettingsSearchResult } from "./settingsSearchModel";

export { keybindingSearchAnchorId, SETTINGS_SEARCH_ITEMS } from "./settingsSearchItems";

export type SettingsPath =
  | "/settings/percy"
  | "/settings/threads"
  | "/settings/updates"
  | "/settings/projects"
  | "/settings/skills"
  | "/settings/general"
  | "/settings/privacy"
  | "/settings/agents"
  | "/settings/appearance"
  | "/settings/design-systems"
  | "/settings/keybindings"
  | "/settings/snap-shot"
  | "/settings/quick-ask"
  | "/settings/providers"
  | "/settings/models"
  | "/settings/jarvis"
  | "/settings/model-defaults"
  | "/settings/model-usage"
  | "/settings/integrations"
  | "/settings/scheduled-tasks"
  | "/settings/source-control"
  | "/settings/storage"
  | "/settings/mods"
  | "/settings/messaging"
  | "/settings/google"
  | "/settings/writing-style"
  | "/settings/connections"
  | "/settings/machines"
  | "/settings/chrome"
  | "/settings/connect-admin"
  | "/settings/archived";

/**
 * Where a setting can be edited. Device-local rows have no scope: they render
 * at every selection. `project-defaults` rows accept project overrides, so
 * they are reachable from any server-backed selection.
 */
export type SettingsSearchScope =
  | "environment"
  | "environment-defaults"
  | "project-defaults"
  | "project"
  | "checkout"
  | "connections";

export interface SettingsSearchItem {
  readonly id: string;
  readonly title: string;
  readonly to: SettingsPath;
  readonly targetId?: string;
  /** Opens a macOS System Settings pane directly instead of navigating to a Settings route. */
  readonly systemSettingsPane?: SystemSettingsPane;
  /** Descriptions, option labels, and aliases people may remember instead of the title. */
  readonly searchTerms?: ReadonlyArray<string>;
  /** Exact intent phrases that should rank like a primary title match for this row. */
  readonly primaryTerms?: ReadonlyArray<string>;
  readonly scope?: SettingsSearchScope;
  // Its row only renders in the desktop app, so a browser result would land on
  // an anchor that isn't there.
  readonly desktopOnly?: boolean;
  readonly macOnly?: boolean;
  // Its row only renders on Windows desktop, so other desktop platforms must
  // not expose a result that points to a missing anchor.
  readonly windowsOnly?: boolean;
  /** Offered on macOS and Linux only. */
  readonly notOnWindows?: boolean;
  readonly cloudOnly?: boolean;
  readonly environmentOnly?: boolean;
  readonly providerSettingsOnly?: boolean;
  readonly localBackendManagementOnly?: boolean;
  readonly localEnvironmentOnly?: boolean;
  readonly wslAvailableOnly?: boolean;
  // Its row only renders while this environment's Studio Connect managed tunnel is on.
  readonly managedTunnelOnly?: boolean;
  /**
   * Sorts after every other match. Keybinding commands mirror rows on other
   * surfaces, so "model" must still lead with Default model, not Model Picker.
   */
  readonly secondary?: boolean;
  readonly requiresThreadAutoSettlement?: boolean;
  /** Its section renders only when every selected machine offers the advisor. */
  readonly requiresAdvisor?: boolean;
}

export interface SettingsSearchAvailability {
  readonly localEnvironmentDisabled?: boolean;
  readonly hasCloudPublicConfig: boolean;
  readonly hasEnvironment: boolean;
  readonly hasProviderSettingsEnvironment: boolean;
  readonly canManageLocalBackend: boolean;
  readonly isWslSettingsRowVisible: boolean;
  readonly hasThreadAutoSettlement: boolean;
  readonly managedTunnelActive?: boolean;
  /** Every selected, connected machine advertises the `advisor` capability. */
  readonly hasAdvisor?: boolean;
}

/**
 * Section labels in sidebar order. The sidebar nav and the search-result
 * subtitles both render from this record, so each label exists once.
 */
export const SETTINGS_SECTION_LABELS: Readonly<Record<SettingsPath, string>> = {
  "/settings/percy": "Persi",
  "/settings/google": "Google account",
  "/settings/writing-style": "Writing style",
  "/settings/messaging": "Messaging",
  "/settings/machines": "Machines",
  "/settings/updates": "Updates",
  "/settings/storage": "Storage",
  "/settings/chrome": "Chrome",
  "/settings/connections": "Advanced connections",
  // Owners of Persi Connect only; the sidebar hides it from everyone else.
  "/settings/connect-admin": "Connect admin",
  "/settings/models": "Tracks",
  "/settings/model-defaults": "Defaults",
  "/settings/model-usage": "Usage",
  "/settings/jarvis": LIVE_AGENT_SETTINGS_LABEL,
  "/settings/providers": "Providers",
  "/settings/agents": "Instructions",
  "/settings/integrations": "Integrations",
  "/settings/skills": "Skills",
  "/settings/mods": "Mods",
  "/settings/projects": "Project",
  "/settings/threads": "Threads",
  "/settings/source-control": "Source Control",
  "/settings/scheduled-tasks": "Routines",
  "/settings/archived": "Archive",
  "/settings/design-systems": "Design systems",
  "/settings/general": "General",
  "/settings/appearance": "Appearance",
  "/settings/keybindings": "Keybindings",
  "/settings/snap-shot": "SnapShots",
  "/settings/quick-ask": "Quick ask",
  "/settings/privacy": "Data & privacy",
};

/**
 * The areas of Settings, each one sidebar entry whose pages are its tabs, in
 * tab order. Each answers one question: Persi (what the assistant can do, hear
 * and reach), Machines (which computers are mine and what each may do), then
 * under the AI heading the things a person tunes for the agents themselves
 * (owner request, December 8, 2026): Models (which models each track runs, in
 * the person's own order, and the defaults), Providers (which tools are signed
 * in), Instructions (what every agent is told), Integrations, Skills and Mods;
 * then Projects (how project work behaves) and App (how the window looks and
 * behaves). Every path appears exactly once. Advanced connections, Diagnostics
 * and Open source licenses open from a page and belong to its area
 * (`settingsAreas.ts`).
 */
export const SETTINGS_NAV_GROUPS: ReadonlyArray<{
  readonly label: string;
  readonly paths: readonly SettingsPath[];
  /** A small heading shown once above the first area that carries it. */
  readonly heading?: "AI";
}> = [
  {
    label: "Persi",
    paths: [
      "/settings/percy",
      "/settings/google",
      "/settings/writing-style",
      "/settings/messaging",
    ],
  },
  {
    label: "Machines",
    paths: [
      "/settings/machines",
      "/settings/updates",
      "/settings/storage",
      "/settings/chrome",
      "/settings/connections",
      "/settings/connect-admin",
    ],
  },
  {
    label: "Models",
    heading: "AI",
    paths: ["/settings/models", "/settings/model-defaults", "/settings/model-usage"],
  },
  { label: LIVE_AGENT_SETTINGS_LABEL, heading: "AI", paths: ["/settings/jarvis"] },
  { label: "Providers", heading: "AI", paths: ["/settings/providers"] },
  { label: "Instructions", heading: "AI", paths: ["/settings/agents"] },
  { label: "Integrations", heading: "AI", paths: ["/settings/integrations"] },
  { label: "Skills", heading: "AI", paths: ["/settings/skills"] },
  { label: "Mods", heading: "AI", paths: ["/settings/mods"] },
  {
    label: "Projects",
    paths: [
      "/settings/projects",
      "/settings/threads",
      "/settings/source-control",
      "/settings/scheduled-tasks",
      "/settings/archived",
      // Shown once the server wires the design-system import (designFeatures.ts).
      ...(DESIGN_FEATURES.designSystems ? (["/settings/design-systems"] as const) : []),
    ],
  },
  {
    label: "App",
    paths: [
      "/settings/general",
      "/settings/appearance",
      "/settings/keybindings",
      "/settings/snap-shot",
      "/settings/quick-ask",
      "/settings/privacy",
    ],
  },
];

/**
 * Pages only the owners of Persi Connect may find. A search lists one
 * only when its caller names it, as the sidebar does once the relay confirmed
 * the account; the command palette never does.
 */
export const SETTINGS_OWNER_ONLY_PATHS: ReadonlySet<SettingsPath> = new Set([
  "/settings/connect-admin",
]);

export type SettingsSearchItemId = (typeof SETTINGS_SEARCH_ITEMS)[number]["id"];

const SEARCH_ITEMS_BY_ID = new Map(SETTINGS_SEARCH_ITEMS.map((item) => [item.id, item] as const));

const SETTINGS_CATEGORY_SCOPES: Readonly<Record<SettingsPath, SettingsSearchScope | null>> = {
  "/settings/percy": null,
  "/settings/threads": null,
  "/settings/updates": null,
  "/settings/projects": "project",
  // With no project picked it shows the machine's user-level skills.
  "/settings/skills": null,
  "/settings/general": null,
  "/settings/agents": "project-defaults",
  "/settings/appearance": null,
  "/settings/design-systems": null,
  "/settings/snap-shot": null,
  "/settings/quick-ask": null,
  // Keybindings fan out to the selection; Providers shows the representative
  // environment at any selection. Neither needs a particular scope to render.
  "/settings/keybindings": null,
  "/settings/providers": null,
  "/settings/models": null,
  "/settings/jarvis": null,
  "/settings/model-defaults": "project-defaults",
  "/settings/model-usage": null,
  "/settings/integrations": null,
  "/settings/source-control": "environment-defaults",
  "/settings/storage": "project-defaults",
  "/settings/mods": null,
  "/settings/messaging": null,
  "/settings/google": null,
  "/settings/writing-style": null,
  "/settings/privacy": null,
  "/settings/connections": "connections",
  "/settings/machines": null,
  "/settings/chrome": null,
  "/settings/connect-admin": null,
  "/settings/scheduled-tasks": null,
  "/settings/archived": "project-defaults",
};

/** Search keeps the selected target. A missing row can explain its owning scope instead. */
export function getSettingsSearchTargetScope(targetId: string) {
  const items: readonly SettingsSearchItem[] = SETTINGS_SEARCH_ITEMS;
  const item =
    items.find((candidate) => candidate.id === targetId) ??
    items.find((candidate) => candidate.targetId === targetId);
  return item
    ? {
        title: item.title,
        scope: item.scope ?? SETTINGS_CATEGORY_SCOPES[item.to],
        ...(item.requiresThreadAutoSettlement ? { requiresThreadAutoSettlement: true } : {}),
      }
    : null;
}

interface AutoSettlementSearchEnvironment {
  readonly environmentId: EnvironmentId;
  readonly connection: { readonly phase: EnvironmentConnectionPhase };
  readonly serverConfig: {
    readonly environment: {
      readonly capabilities: { readonly threadAutoSettlement?: boolean };
    };
  } | null;
}

/** Discovery needs one capable environment; the selected page needs every connected target to support it. */
export function getThreadAutoSettlementSearchAvailability(
  environments: readonly AutoSettlementSearchEnvironment[],
  scope?: Pick<ResolvedSettingsScope, "kind" | "environmentIds">,
) {
  const connected = environments.filter(
    (environment) =>
      environment.connection.phase === "connected" && environment.serverConfig !== null,
  );
  const eligibleEnvironmentIds = connected
    .filter(
      (environment) =>
        environment.serverConfig?.environment.capabilities.threadAutoSettlement === true,
    )
    .map((environment) => environment.environmentId);
  const selected = connected.filter((environment) =>
    scope?.environmentIds.includes(environment.environmentId),
  );
  return {
    eligibleEnvironmentIds,
    isTargetAvailable:
      scope !== undefined &&
      scope.kind !== "unavailable" &&
      selected.length > 0 &&
      selected.every((environment) => eligibleEnvironmentIds.includes(environment.environmentId)),
  };
}

export function isSettingsSearchScopeAvailable(
  requiredScope: SettingsSearchScope | null,
  scopeKind: ResolvedSettingsScope["kind"],
): boolean {
  switch (requiredScope) {
    case null:
    case "connections":
      return true;
    case "environment":
    case "checkout":
      return requiredScope === scopeKind;
    case "project":
      return scopeKind === "project" || scopeKind === "checkout";
    case "environment-defaults":
      return scopeKind === "environment" || scopeKind === "all";
    case "project-defaults":
      return (
        scopeKind === "environment" ||
        scopeKind === "all" ||
        scopeKind === "project" ||
        scopeKind === "checkout"
      );
  }
}

function settingsScopeKindFromSearch(search: SettingsScopeSearch): ResolvedSettingsScope["kind"] {
  const target = validateSettingsScopeSearch({ ...search });
  if (target.checkout && !target.project) return "unavailable";
  if (target.project) return target.checkout ? "checkout" : "project";
  return target.machine ? "environment" : "all";
}

export function isSettingsOverviewVisible(search: SettingsScopeSearch): boolean {
  const kind = settingsScopeKindFromSearch(search);
  return kind === "project" || kind === "checkout";
}

/**
 * Rows a picked project edits on its Project page. Their category pages keep
 * the defaults every project inherits and point here instead.
 */
const PROJECT_PAGE_SEARCH_IDS: ReadonlySet<string> = new Set([
  "project-defaults",
  "new-threads",
  "default-model",
  "default-permissions",
  "worktree-submodules",
  "start-from-origin",
  "automatic-pull",
  "remove-agent-credits-on-merge",
  "pull-request-merge-method",
  "thread-finish-action",
  "agent-browser-access",
  "agent-browser-profile",
]);

/** Where a search result opens: the Project page while a project is picked, else its category. */
export function settingsSearchDestination(
  item: Pick<SettingsSearchItem, "id" | "to">,
  search: SettingsScopeSearch,
): SettingsPath {
  return isSettingsOverviewVisible(search) && PROJECT_PAGE_SEARCH_IDS.has(item.id)
    ? "/settings/projects"
    : item.to;
}

/**
 * `id` and `title` props for the element a search item anchors to. Panels
 * spread (or pick from) this instead of restating the strings, so the catalog
 * and the rendered settings cannot drift apart.
 */
export function searchableSetting(id: SettingsSearchItemId): {
  readonly id: string;
  readonly title: string;
} {
  const { id: anchorId, title } = SEARCH_ITEMS_BY_ID.get(id)!;
  return { id: anchorId, title };
}

export function filterAvailableSettingsSearchItems(
  availability: SettingsSearchAvailability,
): ReadonlyArray<SettingsSearchItem> {
  const items: ReadonlyArray<SettingsSearchItem> = SETTINGS_SEARCH_ITEMS;
  return items.filter(
    (item) =>
      (!item.cloudOnly || availability.hasCloudPublicConfig) &&
      (!item.environmentOnly || availability.hasEnvironment) &&
      (!item.providerSettingsOnly || availability.hasProviderSettingsEnvironment) &&
      (!item.localBackendManagementOnly || availability.canManageLocalBackend) &&
      (!item.localEnvironmentOnly || !availability.localEnvironmentDisabled) &&
      (!item.wslAvailableOnly || availability.isWslSettingsRowVisible) &&
      (!item.requiresThreadAutoSettlement || availability.hasThreadAutoSettlement) &&
      (!item.requiresAdvisor || availability.hasAdvisor === true) &&
      (!item.managedTunnelOnly || availability.managedTunnelActive === true),
  );
}

function isSettingsSearchItemOnPlatform(item: SettingsSearchItem, platform: string) {
  if (!isElectron && item.desktopOnly === true) return false;
  if (item.macOnly && !isMacPlatform(platform)) return false;
  if (item.windowsOnly && !isWindowsPlatform(platform)) return false;
  if (item.notOnWindows && isWindowsPlatform(platform)) return false;
  return true;
}

export type SettingsSearchResult = GroupedSettingsSearchResult<SettingsPath, SettingsSearchItem>;

/**
 * Sections first as roots, each followed by its matching rows. `sections` are
 * the sections this surface can open, in sidebar order. `translate` gives the
 * titles in the interface language, so a query matches what the person reads
 * as well as the English.
 */
export function searchSettingsBySection(
  query: string,
  items: ReadonlyArray<SettingsSearchItem> = SETTINGS_SEARCH_ITEMS,
  sections: ReadonlyArray<SettingsPath> = SETTINGS_NAV_GROUPS.flatMap((group) =>
    group.paths.filter((path) => !SETTINGS_OWNER_ONLY_PATHS.has(path)),
  ),
  translate?: (english: string) => string,
): SettingsSearchResult[] {
  const platform = typeof navigator === "undefined" ? "" : navigator.platform;
  const open = new Set(sections);
  const translated = (english: string) => {
    const text = translate?.(english);
    return text !== undefined && text !== english ? [text] : [];
  };
  return searchSettingsGrouped(
    query,
    sections.map((section) => {
      const label = SETTINGS_SECTION_LABELS[section];
      // A page also answers to its area's name ("models" finds Tracks and Overview).
      const area = SETTINGS_NAV_GROUPS.find((group) => group.paths.includes(section))?.label;
      const areaTerms = area === undefined || area === label ? [] : [area, ...translated(area)];
      return { section, label, searchTerms: [...translated(label), ...areaTerms] };
    }),
    items
      .filter((item) => open.has(item.to) && isSettingsSearchItemOnPlatform(item, platform))
      .map((item) => {
        const extra = [...translated(item.title), ...translated(SETTINGS_SECTION_LABELS[item.to])];
        return extra.length === 0
          ? item
          : { ...item, searchTerms: [...(item.searchTerms ?? []), ...extra] };
      }),
    (item) => item.to,
  );
}

export function searchSettings(
  query: string,
  items: ReadonlyArray<SettingsSearchItem> = SETTINGS_SEARCH_ITEMS,
): ReadonlyArray<SettingsSearchItem> {
  const normalizedQuery = normalizeSearchText(query);
  if (normalizedQuery.length === 0) return [];
  const queryTokens = normalizedQuery.split(" ");
  const platform = typeof navigator === "undefined" ? "" : navigator.platform;

  return items
    .flatMap((item, index) => {
      if (!isSettingsSearchItemOnPlatform(item, platform)) return [];

      const title = normalizeSearchText(item.title);
      const fields = [
        title,
        normalizeSearchText(SETTINGS_SECTION_LABELS[item.to]),
        ...(item.searchTerms ?? []).map(normalizeSearchText),
      ];
      if (!queryTokens.every((token) => fields.some((field) => field.includes(token)))) return [];

      const exactPhraseField = fields.findIndex((field) => field.includes(normalizedQuery));
      const rank =
        title === normalizedQuery
          ? 5
          : title.startsWith(normalizedQuery)
            ? 4
            : title.includes(normalizedQuery)
              ? 3
              : queryTokens.every((token) => title.includes(token))
                ? 2
                : exactPhraseField >= 0
                  ? 1
                  : 0;
      return [{ item, index, rank }];
    })
    .toSorted(
      (left, right) =>
        Number(left.item.secondary ?? false) - Number(right.item.secondary ?? false) ||
        right.rank - left.rank ||
        left.index - right.index,
    )
    .map(({ item }) => item);
}
