// The page the desktop main window last showed, so a restart (an update
// restart included) reopens it: the same project with the same open thread,
// the same thread, or the same page. Kept in this machine's renderer storage;
// the app origin (studio://app) is the same across versions.

const STORAGE_KEY = "studio:last-location:v1";

// Pages that are steps or other windows' surfaces, never a place to return to.
const NOT_REOPENED: readonly RegExp[] = [
  /^\/pair(\/|$)/,
  /^\/connect(\/|$)/,
  /^\/connect-agent(\/|$)/,
  /^\/welcome(\/|$)/,
  /^\/screen\//,
  /^\/artifact-app\//,
];

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStorage(): StorageLike | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Whether a page is one a restart may reopen. */
export function isReopenablePath(pathname: string): boolean {
  return pathname.startsWith("/") && !NOT_REOPENED.some((pattern) => pattern.test(pathname));
}

// A project page's one-shot whiteboard request (`?new=whiteboard`, `?open=<path>`) is an act, not
// a place: a restart that ran it again would make a second board.
function withoutWhiteboardRequest(href: string): string {
  if (!href.startsWith("/projects/")) return href;
  const hashAt = href.indexOf("#");
  const route = hashAt === -1 ? href : href.slice(0, hashAt);
  const hash = hashAt === -1 ? "" : href.slice(hashAt);
  const queryAt = route.indexOf("?");
  if (queryAt === -1) return href;
  const kept = route
    .slice(queryAt + 1)
    .split("&")
    .filter((part) => !/^(?:new|open)(?:=|$)/.test(part));
  const query = kept.length === 0 ? "" : `?${kept.join("&")}`;
  return `${route.slice(0, queryAt)}${query}${hash}`;
}

/** Records the page the main window shows now (path, search and hash of the route). */
export function rememberLastLocation(
  location: { readonly pathname: string; readonly href: string },
  storage: StorageLike | null = defaultStorage(),
): void {
  if (storage === null || !isReopenablePath(location.pathname)) return;
  try {
    const stripRestoreMarker = (href: string): string => {
      const hashAt = href.indexOf("#");
      const base = hashAt === -1 ? href : href.slice(0, hashAt);
      const hash = hashAt === -1 ? "" : href.slice(hashAt);
      const queryAt = base.indexOf("?");
      if (queryAt === -1) return href;
      const pathname = base.slice(0, queryAt);
      const params = new URLSearchParams(base.slice(queryAt + 1));
      if (!params.has("restoreThread")) return href;
      params.delete("restoreThread");
      const query = params.toString();
      return `${pathname}${query ? `?${query}` : ""}${hash}`;
    };
    const href = stripRestoreMarker(withoutWhiteboardRequest(location.href));
    if (storage.getItem(STORAGE_KEY) === href) return;
    storage.setItem(STORAGE_KEY, href);
  } catch {
    // Storage can be full or unavailable; the next launch opens Overview.
  }
}

function pathnameOf(href: string): string {
  const end = href.search(/[?#]/);
  const pathname = end === -1 ? href : href.slice(0, href.search(/[?#]/));
  try {
    return decodeURI(pathname);
  } catch {
    return pathname;
  }
}

// A project page reopens its thread through the same correction a sidebar
// return uses (`restoreThread`), so a thread that is gone falls back to the
// project instead of a problem page.
function withThreadRestore(href: string): string {
  const end = href.search(/[?#]/);
  const pathname = end === -1 ? href : href.slice(0, end);
  if (!pathname.startsWith("/projects/")) return href;
  const rest = href.slice(pathname.length);
  const hashAt = rest.indexOf("#");
  const query = hashAt === -1 ? rest : rest.slice(0, hashAt);
  const hash = hashAt === -1 ? "" : rest.slice(hashAt);
  const params = new URLSearchParams(query.startsWith("?") ? query.slice(1) : query);
  if (!params.has("thread") || params.has("restoreThread")) return href;
  params.set("restoreThread", "true");
  return `${pathname}?${params.toString()}${hash}`;
}

/** The route to open at launch, or null to open the app's start page. */
export function readLastLocation(storage: StorageLike | null = defaultStorage()): string | null {
  if (storage === null) return null;
  let href: string | null;
  try {
    href = storage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
  if (href === null || href === "/" || !isReopenablePath(pathnameOf(href))) return null;
  return withThreadRestore(withoutWhiteboardRequest(href));
}

// The page this launch reopened, until the person goes elsewhere. Pages use
// it to fall back to Overview instead of a problem page when what was saved
// is gone.
let restoredPathname: string | null = null;

/**
 * Whether the page on screen is the one this launch reopened: leaving it for
 * another path ends that (trackLastLocation). A path narrows the question.
 */
export function isRestoredStart(pathname?: string): boolean {
  return restoredPathname !== null && (pathname === undefined || restoredPathname === pathname);
}

/**
 * At launch, before the router reads the URL: an empty route in the desktop
 * main window becomes the saved one. A reload or a window opened on a route
 * keeps its own. Returns the route it opened, or null.
 */
export function restoreLastLocation(input: {
  readonly location: Pick<Location, "hash" | "pathname" | "search">;
  readonly replaceHash: (hash: string) => void;
  readonly isMainWindow: boolean;
  readonly storage?: StorageLike | null;
}): string | null {
  if (!input.isMainWindow) return null;
  const hash = input.location.hash;
  if (hash !== "" && hash !== "#" && hash !== "#/") return null;
  const href = readLastLocation(input.storage === undefined ? defaultStorage() : input.storage);
  if (href === null) return null;
  input.replaceHash(`#${href}`);
  restoredPathname = pathnameOf(href);
  return href;
}

/** Saves each page the main window resolves; leaving the reopened page ends its fallback. */
export function trackLastLocation(router: {
  subscribe: (
    event: "onResolved",
    listener: (event: { toLocation: { pathname: string; href: string } }) => void,
  ) => () => void;
}): () => void {
  return router.subscribe("onResolved", ({ toLocation }) => {
    const hrefPathname = pathnameOf(toLocation.href);
    if (restoredPathname !== null && hrefPathname !== restoredPathname) {
      restoredPathname = null;
    }
    rememberLastLocation(toLocation);
  });
}

/** Test seam: forget which page this launch reopened. */
export function resetRestoredStartForTest(): void {
  restoredPathname = null;
}
