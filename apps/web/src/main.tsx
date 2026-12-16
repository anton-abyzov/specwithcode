import React from "react";
import ReactDOM from "react-dom/client";
import { createHashHistory, createBrowserHistory } from "@tanstack/react-router";

import "./index.css";

import { prepareProviderAuthDelivery } from "./providerAuthDelivery";
import { isElectron } from "./env";
import { hasCloudPublicConfig } from "./cloud/publicConfig";
import { getRouter } from "./router";
import {
  syncDocumentElectronPlatformClasses,
  syncDocumentWindowControlsOverlayClass,
} from "./lib/windowControlsOverlay";
import { AppRoot } from "./AppRoot";
import { whenLocaleReady } from "./i18n";
import { applyPlatform, platformOf } from "./lib/platformConventions";
import { reloadOnceForChunkLoadError } from "./lib/chunkReloadGuard";
import { restoreLastLocation, trackLastLocation } from "./lib/lastSessionLocation";
import {
  raiseErrorStackTraceLimit,
  recordRenderErrorComponentStack,
} from "./lib/renderErrorDiagnostics";
import { preloadThreadRouteViewFor } from "./threadRouteViewChunk";

raiseErrorStackTraceLimit();
prepareProviderAuthDelivery();

// The desktop main window reopens the page it last showed (1591). Project
// windows open on their project, installed pages and screen viewers on their own.
const isDesktopMainWindow = isElectron && window.desktopBridge?.getWindowRole?.() === "main";
if (isDesktopMainWindow) {
  restoreLastLocation({
    location: window.location,
    replaceHash: (hash) => window.history.replaceState(window.history.state, "", hash),
    isMainWindow: true,
  });
}

// Electron loads the app from a file-backed shell, so hash history avoids path resolution issues.
const history = isElectron ? createHashHistory() : createBrowserHistory();

const router = getRouter(history);
if (isDesktopMainWindow) trackLastLocation(router);
// A window opening on a thread fetches the thread view now, not after first paint.
preloadThreadRouteViewFor(
  router.matchRoutes(router.state.location).map((match) => match.routeId as string),
);

// Styles and key labels follow the system in the desktop app and in a browser.
applyPlatform(document.documentElement, platformOf(navigator.platform, navigator.userAgent));

if (isElectron) {
  syncDocumentElectronPlatformClasses(navigator.platform);
  syncDocumentWindowControlsOverlayClass();
}

const clerkPublishableKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY as string | undefined;

// A failed split-chunk fetch usually means the hashed assets went stale under
// a deploy; one guarded reload per build picks up the fresh index.html.
let reloadScheduled = false;
const STARTUP_LOCALE_WAIT_MS = 3_000;
window.addEventListener("vite:preloadError", (event) => {
  if (reloadOnceForChunkLoadError()) {
    reloadScheduled = true;
    event.preventDefault();
  }
});

const app = <AppRoot router={router} />;

// Managed auth is cloud-only, and the Electron Clerk provider bundles the full
// clerk-js runtime. Loading only the selected runtime as a split chunk keeps
// every Clerk byte out of the startup graph for local-mode users, and keeps
// the bundled clerk-js out of the browser build entirely.
const managedAuthShellModule =
  clerkPublishableKey && hasCloudPublicConfig()
    ? isElectron
      ? import("./components/clerk/ElectronManagedAuthShell")
      : import("./components/clerk/BrowserManagedAuthShell")
    : null;

// The account button renders on every route. Fetching its Connect chunk here
// lets a failure reach the reload guard during boot, before the first paint.
const connectAccountMenuModule = managedAuthShellModule
  ? import("./components/clerk/ConnectSidebarAccountMenu").catch(() => null)
  : null;

// The index.html boot splash lives inside #root, and React's first commit
// clears it. Resolve everything that first commit needs, the selected
// managed-auth runtime and the initial route's split chunks, before
// rendering, so the splash holds until real UI paints instead of dropping to
// a blank window while chunks download. A language other than English loads
// its text as a split chunk too, so the first paint is already translated. A
// download that stalls gives up the wait after a few seconds: the app paints in
// English and switches when the text arrives.
export const startup = Promise.all([
  managedAuthShellModule?.then((module) => module.default) ?? null,
  router.load(),
  connectAccountMenuModule,
  whenLocaleReady(STARTUP_LOCALE_WAIT_MS),
])
  .then(([ManagedAuthShell]) => {
    // A route chunk failure still resolves router.load(): the error is parked in
    // the lazy component and surfaces through the route error boundary. Skip the
    // paint when a reload is on its way. The guard is never cleared here: a
    // chunk fetched after boot can fail on every visit, and clearing it on each
    // good boot would reload that page forever.
    if (reloadScheduled) return;
    ReactDOM.createRoot(document.getElementById("root") as HTMLElement, {
      // Keep React's console report, and keep the component stack for the
      // route error page's "Copy error" report.
      onCaughtError: (error, errorInfo) => {
        recordRenderErrorComponentStack(error, errorInfo);
        console.error(error, errorInfo.componentStack ?? "");
      },
      // No boundary caught it, so there is no error page: the console line is
      // the only place the component stack can show up.
      onUncaughtError: (error, errorInfo) => {
        console.error(error, errorInfo.componentStack ?? "");
        window.reportError(error);
      },
    }).render(
      <React.StrictMode>
        {ManagedAuthShell && clerkPublishableKey ? (
          <ManagedAuthShell publishableKey={clerkPublishableKey}>{app}</ManagedAuthShell>
        ) : (
          app
        )}
      </React.StrictMode>,
    );
  })
  .catch((error: unknown) => {
    // Let the bootstrap entry show the error unless a reload is already scheduled.
    if (reloadScheduled) return;
    throw error;
  });
