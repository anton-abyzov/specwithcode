// The thread view is a large split chunk. A window that opens straight on a
// thread (a restored desktop window, a deep link, a reload) starts fetching it
// during boot, alongside the route and auth chunks, instead of after first paint.

type ThreadRouteViewModule = typeof import("./components/ThreadRouteView");

let pending: Promise<ThreadRouteViewModule> | null = null;

export function loadThreadRouteView(): Promise<ThreadRouteViewModule> {
  pending ??= import("./components/ThreadRouteView").catch((error: unknown) => {
    // Let the next caller retry; the lazy view surfaces the failure itself.
    pending = null;
    throw error;
  });
  return pending;
}

const THREAD_ROUTE_IDS = new Set(["/_chat/$environmentId/$threadId", "/_chat/draft/$draftId"]);

/** Starts the chunk download when the first route is a thread or a draft. */
export function preloadThreadRouteViewFor(routeIds: ReadonlyArray<string>): boolean {
  if (!routeIds.some((routeId) => THREAD_ROUTE_IDS.has(routeId))) return false;
  loadThreadRouteView().catch(() => {});
  return true;
}
