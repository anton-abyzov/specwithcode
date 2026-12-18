import { LIVE_AGENT_SETTINGS_LABEL } from "@specweave-studio/shared/liveAgent/names";
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type KeyboardEvent,
} from "react";
import {
  ArchiveIcon,
  BlocksIcon,
  ChartColumnIcon,
  PlugIcon,
  ScrollTextIcon,
  SlidersHorizontalIcon,
  createLucideIcon,
  CalendarClockIcon,
  GitBranchIcon,
  GraduationCapIcon,
  HardDriveIcon,
  PanelsTopLeftIcon,
  KeyboardIcon,
  LaptopIcon,
  LayersIcon,
  Link2Icon,
  ChromeIcon,
  MailIcon,
  MessageCircleIcon,
  MessagesSquareIcon,
  PaletteIcon,
  PenLineIcon,
  PuzzleIcon,
  RefreshCwIcon,
  SearchIcon,
  Settings2Icon,
  ShieldCheckIcon,
  SwatchBookIcon,
  UsersIcon,
  XIcon,
  ZapIcon,
} from "lucide-react";
import { useLocation, useNavigate } from "@tanstack/react-router";

import { useIsConnectAdmin } from "~/cloud/connectAdminState";
import { cn } from "~/lib/utils";
import { readLocalApi } from "~/localApi";
import { Button } from "../ui/button";
import { Kbd } from "../ui/kbd";
import { AskPersiMark } from "./AskPersiMark";
import { PersiGlyph } from "../PersiGlyph";
import {
  SidebarContent,
  SidebarGroup,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarInput,
} from "../ui/sidebar";
import { scrollToSettingsTarget } from "./settingsLayout";
import {
  searchSettingsBySection,
  isSettingsOverviewVisible,
  settingsSearchDestination,
  SETTINGS_NAV_GROUPS,
  SETTINGS_SECTION_LABELS,
  type SettingsPath,
  type SettingsSearchResult,
} from "./settingsSearch";
import { useAvailableSettingsSearchItems } from "./useAvailableSettingsSearchItems";
import { validateSettingsScopeSearch } from "./settingsScope";
import { useTx } from "../../i18n";
import { Badge } from "../ui/badge";
import { usePendingChromePeerCount } from "../chromePeerCount";
import {
  settingsAreaEntry,
  settingsAreaForPath,
  settingsAreaTabs,
  settingsSearchablePages,
  settingsTabForPath,
  type SettingsArea,
  type SettingsNavVisibility,
} from "./settingsAreas";

const SnapShotIcon = createLucideIcon("snap-shot", [
  [
    "path",
    {
      d: "M8 3H6a3 3 0 0 0-3 3v2M16 3h2a3 3 0 0 1 3 3v2M21 16v2a3 3 0 0 1-3 3h-2M8 21H6a3 3 0 0 1-3-3v-2",
      key: "capture-frame",
    },
  ],
  ["rect", { width: "10", height: "8", x: "7", y: "8", rx: "2", key: "window" }],
  ["circle", { cx: "12", cy: "12", r: "1.5", key: "lens" }],
]);

// Persi is a single-colour icon here so it takes the nav's icon colour like its neighbours.
const PersiGlyphMono = (props: { className?: string }) => <PersiGlyph tone="mono" {...props} />;

const JarvisIcon = (props: { className?: string }) => <AskPersiMark small {...props} />;

const SETTINGS_SECTION_ICONS: Readonly<
  Record<SettingsPath, ComponentType<{ className?: string }>>
> = {
  "/settings/percy": PersiGlyphMono,
  "/settings/threads": MessagesSquareIcon,
  "/settings/updates": RefreshCwIcon,
  "/settings/general": Settings2Icon,
  "/settings/privacy": ShieldCheckIcon,
  "/settings/agents": ScrollTextIcon,
  "/settings/appearance": PaletteIcon,
  "/settings/design-systems": SwatchBookIcon,
  "/settings/projects": PanelsTopLeftIcon,
  "/settings/skills": GraduationCapIcon,
  "/settings/keybindings": KeyboardIcon,
  "/settings/snap-shot": SnapShotIcon,
  "/settings/quick-ask": ZapIcon,
  "/settings/providers": PlugIcon,
  "/settings/models": LayersIcon,
  "/settings/jarvis": JarvisIcon,
  "/settings/model-defaults": SlidersHorizontalIcon,
  "/settings/model-usage": ChartColumnIcon,
  "/settings/integrations": BlocksIcon,
  "/settings/scheduled-tasks": CalendarClockIcon,
  "/settings/source-control": GitBranchIcon,
  "/settings/storage": HardDriveIcon,
  "/settings/mods": PuzzleIcon,
  "/settings/messaging": MessageCircleIcon,
  "/settings/google": MailIcon,
  "/settings/writing-style": PenLineIcon,
  "/settings/connections": Link2Icon,
  "/settings/machines": LaptopIcon,
  "/settings/chrome": ChromeIcon,
  "/settings/connect-admin": UsersIcon,
  "/settings/archived": ArchiveIcon,
};

const SETTINGS_AREA_ICONS: Readonly<Record<string, ComponentType<{ className?: string }>>> = {
  Persi: PersiGlyphMono,
  Machines: LaptopIcon,
  Models: LayersIcon,
  [LIVE_AGENT_SETTINGS_LABEL]: JarvisIcon,
  Providers: PlugIcon,
  Instructions: ScrollTextIcon,
  Integrations: BlocksIcon,
  Skills: GraduationCapIcon,
  Mods: PuzzleIcon,
  Projects: PanelsTopLeftIcon,
  App: Settings2Icon,
};

/**
 * The open area's pages, listed under its sidebar entry on wide windows: the
 * same pages as the tab row above the page, which shows only on narrow ones
 * (1709).
 */
function SettingsAreaSideTabs(props: {
  readonly area: SettingsArea;
  readonly pathname: string;
  readonly visibility: SettingsNavVisibility;
  readonly onOpen: (to: SettingsPath) => void;
  readonly pendingChromePeers: number;
}) {
  const tx = useTx();
  const tabs = settingsAreaTabs(props.area, props.visibility);
  if (tabs.length < 2) return null;
  const current = settingsTabForPath(props.pathname);
  return (
    <SidebarMenuSub className="max-md:hidden" data-settings-area-side-tabs={props.area.label}>
      {tabs.map((to) => (
        <SidebarMenuSubItem key={to}>
          <SidebarMenuSubButton
            render={<button type="button" />}
            isActive={to === current}
            aria-current={to === current ? "page" : undefined}
            data-settings-nav-item={to}
            onClick={() => props.onOpen(to)}
          >
            <span>{tx(SETTINGS_SECTION_LABELS[to])}</span>
            {to === "/settings/chrome" && props.pendingChromePeers > 0 ? (
              <Badge
                variant="warning"
                className="ms-auto shrink-0"
                aria-label={`${props.pendingChromePeers} Chrome access requests need an answer`}
              >
                {props.pendingChromePeers}
              </Badge>
            ) : null}
          </SidebarMenuSubButton>
        </SidebarMenuSubItem>
      ))}
    </SidebarMenuSub>
  );
}

/** The clicked area wins until navigation settles, then the location decides. */
export function isSettingsAreaActive(label: string, pathname: string, pendingArea: string | null) {
  if (pendingArea !== null) return pendingArea === label;
  return settingsAreaForPath(pathname)?.label === label;
}

function SettingsSectionIcon({ to }: { to: SettingsPath }) {
  const Icon = SETTINGS_SECTION_ICONS[to];
  return <Icon className="mt-0.5 size-3.5 shrink-0 text-sidebar-muted-foreground" />;
}

export function SettingsSidebarNav({ pathname }: { pathname: string }) {
  const tx = useTx();
  const pendingChromePeers = usePendingChromePeerCount();
  const navigate = useNavigate();
  const currentHash = useLocation({ select: (location) => location.hash });
  const currentSearch = useLocation({ select: (location) => location.search });
  const scopeSearch = useMemo(() => validateSettingsScopeSearch(currentSearch), [currentSearch]);
  const isConnectAdmin = useIsConnectAdmin();
  const visibility = useMemo(
    () => ({ isConnectAdmin, overviewVisible: isSettingsOverviewVisible(scopeSearch) }),
    [isConnectAdmin, scopeSearch],
  );
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [activeResultIndex, setActiveResultIndex] = useState(0);
  const searchableItems = useAvailableSettingsSearchItems(scopeSearch);
  const navSections = useMemo(() => settingsSearchablePages(visibility), [visibility]);
  const results = useMemo(
    () => searchSettingsBySection(query, searchableItems, navSections, tx),
    [navSections, query, searchableItems, tx],
  );
  const isSearching = query.trim().length > 0;
  const hasResults = results.length > 0;

  useEffect(() => {
    setActiveResultIndex((index) => Math.min(index, Math.max(results.length - 1, 0)));
  }, [results.length]);

  useEffect(() => {
    const result = results[activeResultIndex];
    if (!result) return;
    document
      .getElementById(`settings-search-result-${result.id}`)
      ?.scrollIntoView({ block: "nearest" });
  }, [activeResultIndex, results]);

  useEffect(() => {
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;

      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable ||
          // Keep focus inside dialogs and popups opened over Settings
          // instead of escaping their focus trap into the search.
          target.closest(
            '[role="dialog"]:not([data-settings-dialog]), [aria-modal="true"]:not([data-settings-dialog]), [data-slot$="popup"]:not([data-settings-dialog])',
          ) !== null)
      ) {
        return;
      }

      event.preventDefault();
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  // A lazily loaded section updates the location only once its chunk arrives;
  // mark the clicked item selected right away so the highlight never lags.
  const [pendingArea, setPendingArea] = useState<string | null>(null);
  useEffect(() => setPendingArea(null), [pathname]);
  const handleSectionClick = useCallback(
    (to: SettingsPath) => {
      setPendingArea(settingsAreaForPath(to)?.label ?? null);
      // A blocked or failed navigation must not leave the wrong item selected.
      void navigate({
        to,
        hash: "",
        replace: true,
        hashScrollIntoView: false,
      }).finally(() => setPendingArea(null));
    },
    [navigate],
  );
  const clearSearch = useCallback(() => {
    setQuery("");
    setActiveResultIndex(0);
  }, []);
  const handleSearchResultClick = useCallback(
    (result: SettingsSearchResult) => {
      clearSearch();
      if (result.kind === "section") {
        handleSectionClick(result.section);
        return;
      }
      const item = result.row;
      if (item.systemSettingsPane !== undefined) {
        void readLocalApi()?.shell.openSystemSettings(item.systemSettingsPane);
        return;
      }
      const targetId = item.targetId ?? item.id;
      const to = settingsSearchDestination(item, scopeSearch);
      if (pathname === to && currentHash.replace(/^#/, "") === targetId) {
        scrollToSettingsTarget(targetId);
        return;
      }
      void navigate({
        to,
        hash: targetId,
        replace: true,
        hashScrollIntoView: false,
        state: { settingsTargetHighlight: true },
      });
    },
    [clearSearch, currentHash, handleSectionClick, navigate, pathname, scopeSearch],
  );
  const handleSearchKeyDown = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key === "Escape" && isSearching) {
        event.preventDefault();
        event.stopPropagation();
        clearSearch();
        return;
      }
      if (results.length === 0) return;
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setActiveResultIndex((index) => (index + 1) % results.length);
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setActiveResultIndex((index) => (index - 1 + results.length) % results.length);
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        const result = results[activeResultIndex];
        if (result) handleSearchResultClick(result);
      }
    },
    [activeResultIndex, clearSearch, handleSearchResultClick, isSearching, results],
  );
  return (
    <>
      <SidebarContent className="overflow-x-hidden">
        <SidebarGroup>
          <div className="flex flex-col gap-2">
            <div className="flex h-8 items-center gap-2 rounded-md px-2 py-1.5 text-sm font-medium text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground">
              <SearchIcon className="size-4 shrink-0 text-sidebar-muted-foreground" />
              <SidebarInput
                ref={searchInputRef}
                nativeInput
                type="search"
                value={query}
                onChange={(event) => {
                  setQuery(event.currentTarget.value);
                  setActiveResultIndex(0);
                }}
                onKeyDown={handleSearchKeyDown}
                placeholder={tx("Search")}
                aria-label={tx("Search settings")}
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={isSearching && hasResults}
                aria-controls={isSearching && hasResults ? "settings-search-results" : undefined}
                aria-activedescendant={
                  isSearching && results[activeResultIndex]
                    ? `settings-search-result-${results[activeResultIndex].id}`
                    : undefined
                }
                className="min-w-0 flex-1"
              />
              {isSearching ? (
                <Button
                  type="button"
                  size="icon-micro"
                  variant="ghost-muted"
                  className="shrink-0"
                  aria-label={tx("Clear settings search")}
                  onClick={() => {
                    clearSearch();
                    searchInputRef.current?.focus();
                  }}
                >
                  <XIcon className="size-3" />
                </Button>
              ) : (
                <Kbd>/</Kbd>
              )}
            </div>
            {isSearching && results.length === 0 ? (
              <p
                role="status"
                className="px-2 py-6 text-center text-xs text-sidebar-muted-foreground"
              >
                {tx("No settings found")}
              </p>
            ) : null}
            {isSearching ? (
              <SidebarMenu
                id={hasResults ? "settings-search-results" : undefined}
                role={hasResults ? "listbox" : undefined}
                aria-label={hasResults ? tx("Settings search results") : undefined}
              >
                {results.map((result, index) => (
                  <SidebarMenuItem key={result.id} role="presentation">
                    <SidebarMenuButton
                      id={`settings-search-result-${result.id}`}
                      role="option"
                      aria-selected={index === activeResultIndex}
                      data-search-result-kind={result.kind}
                      tabIndex={-1}
                      size="sm"
                      isActive={index === activeResultIndex}
                      className={
                        result.kind === "section"
                          ? cn("h-auto min-h-8 items-center", index > 0 && "mt-2")
                          : "h-auto min-h-7 items-center ps-7"
                      }
                      onMouseMove={() => setActiveResultIndex(index)}
                      onClick={() => handleSearchResultClick(result)}
                    >
                      {result.kind === "section" ? (
                        <>
                          <SettingsSectionIcon to={result.section} />
                          <span className="min-w-0 flex-1 truncate text-sm font-semibold text-sidebar-foreground">
                            {tx(result.label)}
                          </span>
                        </>
                      ) : (
                        <span className="min-w-0 flex-1 truncate text-sm text-sidebar-foreground">
                          {tx(result.row.title)}
                        </span>
                      )}
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            ) : (
              <nav aria-label={tx("Settings sections")} className="flex flex-col gap-1">
                <SidebarMenu>
                  {SETTINGS_NAV_GROUPS.map((area, index) => {
                    const Icon = SETTINGS_AREA_ICONS[area.label] ?? Settings2Icon;
                    const isActive = isSettingsAreaActive(area.label, pathname, pendingArea);
                    const previous = SETTINGS_NAV_GROUPS[index - 1]?.heading;
                    // A single-page area is the page itself; one with pages lists them under it.
                    const onePage = settingsAreaTabs(area, visibility).length < 2;
                    return (
                      <Fragment key={area.label}>
                        {area.heading !== undefined && previous !== area.heading ? (
                          <li
                            data-settings-nav-heading={area.heading}
                            className="px-2 pt-3 pb-1 text-xs font-medium text-muted-foreground"
                          >
                            {tx(area.heading)}
                          </li>
                        ) : null}
                        {area.heading === undefined && previous !== undefined ? (
                          <li role="presentation" aria-hidden="true" className="h-2" />
                        ) : null}
                        <SidebarMenuItem data-settings-nav-group={area.label}>
                          <SidebarMenuButton
                            isActive={isActive}
                            data-settings-nav-area={area.label}
                            // A one-page area is that page's entry, so tour and tests find it the same way.
                            {...(onePage
                              ? { "data-settings-nav-item": settingsAreaEntry(area, visibility) }
                              : {})}
                            // With pages under it, the open page is the "page" and the area the current one.
                            aria-current={isActive ? (onePage ? "page" : "true") : undefined}
                            onClick={() => handleSectionClick(settingsAreaEntry(area, visibility))}
                          >
                            <Icon />
                            <span className="truncate">{tx(area.label)}</span>
                            {area.paths.includes("/settings/chrome") && pendingChromePeers > 0 ? (
                              <Badge
                                variant="warning"
                                className="ms-auto shrink-0"
                                aria-label={`${pendingChromePeers} Chrome access requests need an answer`}
                              >
                                {pendingChromePeers}
                              </Badge>
                            ) : null}
                          </SidebarMenuButton>
                          {isActive ? (
                            <SettingsAreaSideTabs
                              area={area}
                              pathname={pathname}
                              visibility={visibility}
                              onOpen={handleSectionClick}
                              pendingChromePeers={pendingChromePeers}
                            />
                          ) : null}
                        </SidebarMenuItem>
                      </Fragment>
                    );
                  })}
                </SidebarMenu>
              </nav>
            )}
          </div>
        </SidebarGroup>
      </SidebarContent>
    </>
  );
}
