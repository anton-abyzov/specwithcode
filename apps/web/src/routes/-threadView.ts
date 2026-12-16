import { lazyRouteComponent } from "@tanstack/react-router";

// Load only on thread routes. Resolving the view with the route avoids mounting
// a blank Suspense fallback while React waits to reveal the first conversation.
// The layout still owns the view so promotion preserves the mounted composer.
export const ThreadRouteView = lazyRouteComponent(
  () => import("../components/ThreadRouteView"),
  "ThreadRouteView",
);

export function loadThreadView() {
  return ThreadRouteView.preload?.();
}
