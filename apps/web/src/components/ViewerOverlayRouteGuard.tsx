import { useLocation } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

import { useViewerOverlayStore } from "~/viewerOverlayStore";

// The search keys that name what a page shows: the project pane's thread, the
// machine it runs on and the checkout. Other keys are view preferences.
const DESTINATION_SEARCH_KEYS = ["thread", "threadEnvironment", "checkout"] as const;

/**
 * Where the page behind the overlay is: its path and the thread and checkout
 * its project pane shows. A notification for another worker in the same
 * project changes only `?thread=`, and that is a new destination too.
 */
export function viewerRouteIdentity(location: {
  readonly pathname: string;
  readonly search?: unknown;
}): string {
  const search =
    typeof location.search === "object" && location.search !== null
      ? (location.search as Record<string, unknown>)
      : {};
  const value = (key: string) => {
    const raw = search[key];
    return typeof raw === "string" || typeof raw === "number" || typeof raw === "boolean"
      ? String(raw)
      : null;
  };
  return JSON.stringify([location.pathname, ...DESTINATION_SEARCH_KEYS.map(value)]);
}

/**
 * A link inside the overlay that goes to another page (a thread, a project,
 * the pull requests list), or a notification that opens another thread,
 * changes the destination behind it. The overlay steps aside then, so the
 * page the reader asked for is the one in front.
 */
export function ViewerOverlayRouteGuard() {
  const destination = useLocation({ select: viewerRouteIdentity });
  const previous = useRef(destination);
  useEffect(() => {
    if (previous.current === destination) return;
    previous.current = destination;
    const { active, close } = useViewerOverlayStore.getState();
    if (active) close(active.key);
  }, [destination]);
  return null;
}
