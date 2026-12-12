/**
 * The pages installed as apps on this computer (Install as app), read from the
 * desktop shell. A browser, or a desktop build without the bridge, lists none.
 * The list is read again when the window regains focus, so an app installed or
 * removed from another window shows up without a reload.
 */
import { useEffect, useMemo, useState } from "react";

import type { ProjectArtifactApp } from "./projectArtifacts";

const NO_APPS: ReadonlyArray<ProjectArtifactApp> = [];

/** Sent after this window installs a page, so its lists read the apps again at once. */
export const ARTIFACT_APPS_CHANGED_EVENT = "studio:artifact-apps-changed";

export function useInstalledArtifactApps(): ReadonlyArray<ProjectArtifactApp> {
  const [apps, setApps] = useState<ReadonlyArray<ProjectArtifactApp>>(NO_APPS);
  useEffect(() => {
    const list = typeof window === "undefined" ? undefined : window.desktopBridge?.listArtifactApps;
    if (!list) return;
    let live = true;
    const read = () => {
      list()
        .then((found) => {
          if (live) setApps(found.length === 0 ? NO_APPS : found);
        })
        .catch(() => {
          // An unreadable list shows no apps; the pages stay under Pages.
        });
    };
    read();
    window.addEventListener("focus", read);
    window.addEventListener(ARTIFACT_APPS_CHANGED_EVENT, read);
    return () => {
      live = false;
      window.removeEventListener("focus", read);
      window.removeEventListener(ARTIFACT_APPS_CHANGED_EVENT, read);
    };
  }, []);
  return apps;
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
  const keys = new Set(threads.map((thread) => `${thread.environmentId}\u0000${thread.id}`));
  return apps.filter((app) =>
    app.source === undefined
      ? keys.has(`${app.environmentId}\u0000${app.threadId}`)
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
              appKeys.add(`${app.environmentId}\u0000${app.threadId}`);
            }
          }
          if (appKeys.size === 0) return "";
          const matched: string[] = [];
          for (const thread of threads) {
            const key = `${thread.environmentId}\u0000${thread.id}`;
            if (appKeys.has(key)) matched.push(key);
          }
          return matched.join("\u0001");
        })();
  const environmentId = project?.environmentId ?? null;
  const projectId = project?.projectId ?? null;
  return useMemo(
    () =>
      projectArtifactApps(
        apps,
        matchedKey === ""
          ? []
          : matchedKey.split("\u0001").map((key) => {
              const [threadEnvironmentId, id] = key.split("\u0000") as [string, string];
              return { environmentId: threadEnvironmentId, id };
            }),
        environmentId === null || projectId === null ? null : { environmentId, projectId },
      ),
    [apps, matchedKey, environmentId, projectId],
  );
}
