import { lazyRouteComponent } from "@tanstack/react-router";

// Load only on thread routes. Resolving the view with the route avoids mounting
// a blank Suspense fallback while React waits to reveal the first conversation.
// The layout still owns the view so promotion preserves the mounted composer.
export const ThreadRouteView = lazyRouteComponent(
  () => import("../components/ThreadRouteView"),
  "ThreadRouteView",
);

let threadViewSettled = false;

/**
 * Route loader for both thread routes. Only the first navigation waits for the
 * view. `preload()` starts a new import every call, and a promise from a loader
 * makes the router mark the match as fetching and await it, so every later
 * switch (a thread visited before reloads in the background) paid extra router
 * updates and a task. Once the view settled, the loader returns nothing.
 */
export function loadThreadView(): Promise<void> | undefined {
  if (threadViewSettled) return undefined;
  return ThreadRouteView.preload?.().then(() => {
    threadViewSettled = true;
  });
}
