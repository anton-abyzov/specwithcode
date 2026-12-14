/**
 * The pages installed as apps on this computer (Install as app), read from the
 * desktop shell. A browser, or a desktop build without the bridge, lists none.
 * All mounted hooks share one module-level store and one throttled window focus
 * listener, avoiding N× IPC storms and redundant React re-renders on Cmd-Tab.
 */
import { useMemo, useSyncExternalStore } from "react";

import type { ProjectArtifactApp } from "./projectArtifacts";

const NO_APPS: ReadonlyArray<ProjectArtifactApp> = [];

/** Minimum interval between focus-triggered refreshes across all mounted consumers. */
export const ARTIFACT_APPS_FOCUS_REFRESH_MS = 5_000;

/** Sent after this window installs a page, so its lists read the apps again at once. */
export const ARTIFACT_APPS_CHANGED_EVENT = "studio:artifact-apps-changed";

type ListArtifactAppsFn = () => Promise<ReadonlyArray<ProjectArtifactApp>>;

const getBridgeListFn = (): ListArtifactAppsFn | undefined =>
  typeof window === "undefined" ? undefined : window.desktopBridge?.listArtifactApps;

function artifactAppsEqual(
  left: ReadonlyArray<ProjectArtifactApp>,
  right: ReadonlyArray<ProjectArtifactApp>,
): boolean {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    const a = left[i]!;
    const b = right[i]!;
    if (
      a.installId !== b.installId ||
      a.name !== b.name ||
      a.environmentId !== b.environmentId ||
      a.threadId !== b.threadId ||
      a.attachmentId !== b.attachmentId ||
      a.title !== b.title ||
      a.installedAt !== b.installedAt ||
      a.source?.kind !== b.source?.kind ||
      a.source?.projectId !== b.source?.projectId ||
      a.source?.path !== b.source?.path
    ) {
      return false;
    }
  }
  return true;
}

const listeners = new Set<() => void>();
let currentApps: ReadonlyArray<ProjectArtifactApp> = NO_APPS;
let activeBridgeFn: ListArtifactAppsFn | undefined;
let inFlight: Promise<void> | null = null;
let pendingForcedRefresh = false;
let lastRefreshAt = 0;
let windowListenersAttached = false;

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

function refreshInstalledApps(force: boolean): void {
  const list = getBridgeListFn();
  if (!list) return;
  if (list !== activeBridgeFn) {
    activeBridgeFn = list;
    inFlight = null;
    pendingForcedRefresh = false;
    lastRefreshAt = 0;
  }
  const now = Date.now();
  if (!force && lastRefreshAt > 0 && now - lastRefreshAt < ARTIFACT_APPS_FOCUS_REFRESH_MS) {
    return;
  }
  if (inFlight !== null) {
    if (force) pendingForcedRefresh = true;
    return;
  }
  lastRefreshAt = now;
  const expectedBridge = list;
  inFlight = list()
    .then((found) => {
      if (activeBridgeFn !== expectedBridge) return;
      const normalized = found.length === 0 ? NO_APPS : found;
      if (!artifactAppsEqual(currentApps, normalized)) {
        currentApps = normalized;
        notifyListeners();
      }
    })
    .catch(() => {
      // An unreadable list keeps the previous snapshot; pages stay under Pages.
    })
    .finally(() => {
      if (activeBridgeFn === expectedBridge) {
        inFlight = null;
        if (pendingForcedRefresh) {
          pendingForcedRefresh = false;
          refreshInstalledApps(true);
        }
      }
    });
}

const onWindowFocus = (): void => {
  refreshInstalledApps(false);
};

const onAppsChanged = (): void => {
  refreshInstalledApps(true);
};

function attachWindowListeners(): void {
  if (windowListenersAttached || typeof window === "undefined") return;
  window.addEventListener("focus", onWindowFocus);
  window.addEventListener(ARTIFACT_APPS_CHANGED_EVENT, onAppsChanged);
  windowListenersAttached = true;
}

function detachWindowListeners(): void {
  if (!windowListenersAttached || typeof window === "undefined") return;
  window.removeEventListener("focus", onWindowFocus);
  window.removeEventListener(ARTIFACT_APPS_CHANGED_EVENT, onAppsChanged);
  windowListenersAttached = false;
}

function subscribe(listener: () => void): () => void {
  const list = getBridgeListFn();
  if (list !== activeBridgeFn) {
    activeBridgeFn = list;
    currentApps = NO_APPS;
    inFlight = null;
    pendingForcedRefresh = false;
    lastRefreshAt = 0;
  }
  listeners.add(listener);
  if (list) {
    attachWindowListeners();
    refreshInstalledApps(lastRefreshAt === 0);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      detachWindowListeners();
    }
  };
}

function getSnapshot(): ReadonlyArray<ProjectArtifactApp> {
  return currentApps;
}

/** Test-only store reset so suites can run cleanly in isolation. */
export function resetInstalledArtifactAppsStoreForTests(): void {
  detachWindowListeners();
  listeners.clear();
  currentApps = NO_APPS;
  activeBridgeFn = undefined;
  inFlight = null;
  pendingForcedRefresh = false;
  lastRefreshAt = 0;
}

export function useInstalledArtifactApps(): ReadonlyArray<ProjectArtifactApp> {
  return useSyncExternalStore(subscribe, getSnapshot, () => NO_APPS);
}

/** Which project's file apps a list shows: its id and the machine its Library reads. */
export interface ProjectFileAppScope {
  readonly environmentId: string;
  readonly projectId: string;
}

/**
 * The installed apps whose page came from one of these threads, and the file
 * apps of this project on this machine.
 */
export function projectArtifactApps(
  apps: ReadonlyArray<ProjectArtifactApp>,
  threads: ReadonlyArray<{ readonly environmentId: string; readonly id: string }>,
  project: ProjectFileAppScope | null = null,
): ReadonlyArray<ProjectArtifactApp> {
  if (apps.length === 0) return NO_APPS;
  const keys = new Set(threads.map((thread) => `${thread.environmentId}\0${thread.id}`));
  return apps.filter((app) =>
    app.source === undefined
      ? keys.has(`${app.environmentId}\0${app.threadId}`)
      : project !== null &&
        app.environmentId === project.environmentId &&
        app.source.projectId === project.projectId,
  );
}

/** The project's installed apps, kept stable while nothing changes. */
export function useProjectArtifactApps(
  threads: ReadonlyArray<{ readonly environmentId: string; readonly id: string }>,
  project: ProjectFileAppScope | null = null,
): ReadonlyArray<ProjectArtifactApp> {
  const apps = useInstalledArtifactApps();
  const matchedKey =
    apps.length === 0
      ? ""
      : (() => {
          const appKeys = new Set<string>();
          for (const app of apps) {
            if (app.source === undefined) {
              appKeys.add(`${app.environmentId}\0${app.threadId}`);
            }
          }
          if (appKeys.size === 0) return "";
          const matched: string[] = [];
          for (const thread of threads) {
            const key = `${thread.environmentId}\0${thread.id}`;
            if (appKeys.has(key)) matched.push(key);
          }
          return matched.join("\x01");
        })();
  const environmentId = project?.environmentId ?? null;
  const projectId = project?.projectId ?? null;
  return useMemo(
    () =>
      projectArtifactApps(
        apps,
        matchedKey === ""
          ? []
          : matchedKey.split("\x01").map((key) => {
              const [threadEnvironmentId, id] = key.split("\0") as [string, string];
              return { environmentId: threadEnvironmentId, id };
            }),
        environmentId === null || projectId === null ? null : { environmentId, projectId },
      ),
    [apps, matchedKey, environmentId, projectId],
  );
}
