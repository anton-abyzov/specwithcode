import { useLocation, useNavigate } from "@tanstack/react-router";
import { useMemo, useRef, type KeyboardEvent } from "react";

import { useIsConnectAdmin } from "~/cloud/connectAdminState";
import { cn } from "~/lib/utils";
import { usePendingChromePeerCount } from "../chromePeerCount";
import { useTx } from "../../i18n";
import { settingsAreaForPath, settingsAreaTabs, settingsTabForPath } from "./settingsAreas";
import {
  isSettingsOverviewVisible,
  SETTINGS_SECTION_LABELS,
  type SettingsPath,
} from "./settingsSearch";
import { validateSettingsScopeSearch } from "./settingsScope";

const tabElementId = (path: SettingsPath) => `settings-area-tab-${path.replace(/\W+/g, "-")}`;

/** The tab an arrow, Home or End key moves to, or null for any other key. */
export function settingsAreaTabAfterKey(
  tabs: readonly SettingsPath[],
  current: SettingsPath | null,
  key: string,
): SettingsPath | null {
  if (tabs.length === 0) return null;
  const index = current === null ? -1 : tabs.indexOf(current);
  const count = tabs.length;
  const next =
    key === "ArrowRight"
      ? (index + 1) % count
      : key === "ArrowLeft"
        ? (Math.max(index, 0) + count - 1) % count
        : key === "Home"
          ? 0
          : key === "End"
            ? count - 1
            : -1;
  return next < 0 ? null : tabs[next]!;
}

/**
 * The pages of the open area, one row of tabs above the page, on narrow
 * windows only; wide ones list them under the area in the sidebar (1709). Each tab is a
 * page of its own, so a tab change is a navigation; the page keeps its scope
 * line and picker.
 */
export function SettingsAreaTabs({ pathname }: { readonly pathname: string }) {
  const tx = useTx();
  const pending = usePendingChromePeerCount();
  const navigate = useNavigate();
  const listRef = useRef<HTMLDivElement>(null);
  const isConnectAdmin = useIsConnectAdmin();
  const currentSearch = useLocation({ select: (location) => location.search });
  const overviewVisible = useMemo(
    () => isSettingsOverviewVisible(validateSettingsScopeSearch(currentSearch)),
    [currentSearch],
  );
  const area = settingsAreaForPath(pathname);
  if (area === null) return null;
  const tabs = settingsAreaTabs(area, { isConnectAdmin, overviewVisible });
  // One page needs no tab row.
  if (tabs.length < 2) return null;
  const current = settingsTabForPath(pathname);
  const open = (to: SettingsPath) =>
    navigate({ to, hash: "", replace: true, hashScrollIntoView: false });
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = settingsAreaTabAfterKey(tabs, current, event.key);
    if (next === null) return;
    event.preventDefault();
    void open(next).then(() =>
      listRef.current?.querySelector<HTMLElement>(`#${tabElementId(next)}`)?.focus(),
    );
  };
  return (
    <div className="px-3 pt-1 sm:px-4 md:hidden" data-settings-area-tabs={area.label}>
      <div
        ref={listRef}
        role="tablist"
        aria-label={tx("{area} pages", { area: tx(area.label) })}
        className="flex gap-1 overflow-x-auto border-b border-border [scrollbar-width:none]"
        onKeyDown={onKeyDown}
      >
        {tabs.map((to) => {
          const selected = to === current;
          return (
            <button
              key={to}
              type="button"
              role="tab"
              id={tabElementId(to)}
              aria-selected={selected}
              tabIndex={selected || (current === null && to === tabs[0]) ? 0 : -1}
              data-settings-nav-item={to}
              className={cn(
                "-mb-px flex min-h-9 shrink-0 items-center border-b-2 border-transparent px-3 text-sm whitespace-nowrap text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
                selected && "border-primary font-medium text-foreground",
              )}
              onClick={() => void open(to)}
            >
              {tx(SETTINGS_SECTION_LABELS[to])}
              {to === "/settings/chrome" && pending > 0 && (
                <span
                  className="ml-1.5 rounded-full bg-warning/15 px-1.5 text-xs"
                  aria-label={`${pending} pending Chrome access requests`}
                >
                  {pending}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
