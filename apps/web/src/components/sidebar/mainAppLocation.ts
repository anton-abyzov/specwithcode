import { useLocation, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect } from "react";

// Settings, Usage, Status, Live Processes, Releases and Pull Requests replace the sidebar utility row with a
// Back button. Everything else is the main app, a project's workspace included,
// so Back from settings returns to the project it was opened from.
export function isSidebarUtilityPage(pathname: string) {
  return (
    pathname === "/settings" ||
    pathname.startsWith("/settings/") ||
    pathname === "/usage" ||
    pathname === "/status" ||
    pathname === "/processes" ||
    pathname === "/releases" ||
    pathname === "/pull-requests"
  );
}

let mainAppHref: string | null = null;

/** Where Back from a utility page goes; the guided tour saves and restores it (1486). */
export function getMainAppHref(): string | null {
  return mainAppHref;
}

export function setMainAppHref(href: string | null): void {
  mainAppHref = href;
}

// Mount once in the app shell. Records the latest main app URL so Back can
// return there no matter how many utility pages were visited since.
export function MainAppLocationTracker() {
  const href = useLocation({
    select: (location) => (isSidebarUtilityPage(location.pathname) ? null : location.href),
  });
  useEffect(() => {
    if (href !== null) mainAppHref = href;
  }, [href]);
  return null;
}

// Leaves a utility page for the last main app URL, or the thread list when
// the app was opened directly on a utility page.
export function useNavigateToMainApp() {
  const navigate = useNavigate();
  return useCallback(() => navigate({ href: mainAppHref ?? "/" }), [navigate]);
}
