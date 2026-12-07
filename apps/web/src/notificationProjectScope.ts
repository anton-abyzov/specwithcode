/**
 * Which projects may interrupt this device (1701). A device-local choice, kept beside
 * the notification connection: "all" connected projects (the default), or only the
 * "local" ones, the projects with a checkout on this machine. It quiets toasts, system
 * notifications and sounds; Needs you, sidebar counts, the phone and the badge keep
 * their own rules.
 */
import type { EnvironmentId, ProjectId } from "@specweave-studio/contracts";
import { isPersonalAssistantProject } from "@specweave-studio/shared/personalAssistant";
import { useSyncExternalStore } from "react";

import { hasNoCopyHere, type SidebarProjectSnapshot } from "./sidebarProjectGrouping";

export type NotificationProjectScope = "all" | "local";

const KEY = "specwithcode.notifications.projectScope.v1";
const CHANGE = "specwithcode:notification-project-scope";
let volatileScope: NotificationProjectScope = "all";
let persistenceFailed = false;

/** This browser profile or desktop only. Unknown or missing values mean all projects. */
export function notificationProjectScope(): NotificationProjectScope {
  if (persistenceFailed) return volatileScope;
  try {
    return window.localStorage.getItem(KEY) === "local" ? "local" : "all";
  } catch {
    return volatileScope;
  }
}

export function setNotificationProjectScope(scope: NotificationProjectScope): void {
  volatileScope = scope;
  try {
    window.localStorage.setItem(KEY, scope);
    persistenceFailed = false;
  } catch {
    persistenceFailed = true;
  }
  window.dispatchEvent(new Event(CHANGE));
}

function subscribe(listener: () => void) {
  window.addEventListener(CHANGE, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(CHANGE, listener);
    window.removeEventListener("storage", listener);
  };
}

export function useNotificationProjectScope(): NotificationProjectScope {
  return useSyncExternalStore(subscribe, notificationProjectScope, () => "all");
}

type ScopeGroup = Pick<
  SidebarProjectSnapshot,
  | "environmentPresence"
  | "allRemoteMembersAreDesktopLocal"
  | "someRemoteMembersAreDesktopLocal"
  | "memberProjectRefs"
> & {
  readonly memberProjects: ReadonlyArray<
    Pick<SidebarProjectSnapshot["memberProjects"][number], "environmentId" | "id"> & {
      readonly kind?: string | undefined;
      readonly workspaceSettings?: { readonly kind?: string | undefined } | null | undefined;
    }
  >;
};

export type LocalProjectMembership = (
  environmentId: EnvironmentId,
  projectId: ProjectId | null | undefined,
) => boolean;

const refKey = (environmentId: string, projectId: string) => `${environmentId}\u0000${projectId}`;

/**
 * Whether a pair of environment and project lives on this machine, by the sidebar's
 * own rule: its serving environment is this machine or a sandbox on it (desktop-local,
 * WSL), or the sidebar lists its project above "On other machines" (a linked checkout
 * or a checkout of the same Git repository here). A shared name never joins two
 * projects. Persi and a projectless chat follow their serving machine. Without a
 * primary environment nothing is known, so every project counts.
 */
export function buildLocalProjectMembership(input: {
  readonly groups: ReadonlyArray<ScopeGroup>;
  readonly primaryEnvironmentId: EnvironmentId | null;
  readonly isDesktopLocalEnvironment: (environmentId: EnvironmentId) => boolean;
}): LocalProjectMembership {
  const { primaryEnvironmentId, isDesktopLocalEnvironment } = input;
  if (primaryEnvironmentId === null) return () => true;
  const here = (environmentId: EnvironmentId) =>
    environmentId === primaryEnvironmentId || isDesktopLocalEnvironment(environmentId);
  const local = new Map<string, boolean>();
  for (const group of input.groups) {
    // Persi's copies are one assistant per machine: each follows its own machine.
    const qualifies =
      !group.memberProjects.some((project) => isPersonalAssistantProject(project)) &&
      !hasNoCopyHere(group);
    for (const ref of group.memberProjectRefs)
      local.set(refKey(ref.environmentId, ref.projectId), qualifies);
    for (const project of group.memberProjects)
      local.set(refKey(project.environmentId, project.id), qualifies);
  }
  return (environmentId, projectId) => {
    if (here(environmentId)) return true;
    if (projectId == null) return false;
    return local.get(refKey(environmentId, projectId)) ?? false;
  };
}

// Published by the notification coordinator, read at delivery time.
let currentMembership: LocalProjectMembership | null = null;

export function publishLocalProjectMembership(membership: LocalProjectMembership | null): void {
  currentMembership = membership;
}

/**
 * Whether an unsolicited alert for this project may interrupt this device now. Read at
 * the moment of delivery, after any wait, so a change made meanwhile counts. Before the
 * project list is known it lets everything through, as before.
 */
export function projectAlertsAllowedHere(
  environmentId: EnvironmentId,
  projectId: ProjectId | null | undefined,
): boolean {
  if (notificationProjectScope() !== "local") return true;
  return currentMembership === null ? true : currentMembership(environmentId, projectId);
}
