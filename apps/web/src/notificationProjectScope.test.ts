import type { EnvironmentId, ProjectId } from "@specweave-studio/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  buildLocalProjectMembership,
  notificationProjectScope,
  projectAlertsAllowedHere,
  publishLocalProjectMembership,
  setNotificationProjectScope,
  useNotificationProjectScope,
} from "./notificationProjectScope";
import { buildSidebarProjectSnapshots } from "./sidebarProjectGrouping";
import type { Project } from "./types";

const env = (id: string) => id as EnvironmentId;
const pid = (id: string) => id as ProjectId;
const HERE = env("env-here");
const AWAY = env("env-away");
const SANDBOX = env("env-sandbox");

function project(
  environmentId: EnvironmentId,
  id: string,
  extra: {
    title?: string;
    root?: string;
    repository?: string;
    logical?: { id: string; members: Array<[EnvironmentId, string]> };
    kind?: string;
  } = {},
): Project {
  return {
    environmentId,
    id: pid(id),
    title: extra.title ?? id,
    workspaceRoot: extra.root ?? `/work/${environmentId}/${id}`,
    repositoryIdentity: extra.repository
      ? {
          canonicalKey: extra.repository,
          locator: { source: "git-remote", remoteName: "origin", remoteUrl: extra.repository },
        }
      : null,
    workspaceSettings: {
      ...(extra.kind ? { kind: extra.kind } : {}),
      ...(extra.logical
        ? {
            logicalProject: {
              id: extra.logical.id,
              title: "Linked",
              members: extra.logical.members.map(([environmentId, projectId]) => ({
                environmentId,
                projectId,
              })),
            },
          }
        : {}),
    },
  } as unknown as Project;
}

const isSandbox = (id: EnvironmentId) => id === SANDBOX;

function membership(projects: Project[], primaryEnvironmentId: EnvironmentId | null = HERE) {
  // The sidebar's own groups, as the coordinator publishes them.
  const groups = buildSidebarProjectSnapshots({
    projects,
    settings: { sidebarProjectGroupingMode: "repository", sidebarProjectGroupingOverrides: {} },
    primaryEnvironmentId,
    resolveEnvironmentLabel: () => null,
    isDesktopLocalEnvironment: isSandbox,
  });
  return buildLocalProjectMembership({
    groups,
    primaryEnvironmentId,
    isDesktopLocalEnvironment: isSandbox,
  });
}

describe("buildLocalProjectMembership", () => {
  it("counts this machine and its sandboxes, not a remote-only project of the same name", () => {
    const local = membership([
      project(HERE, "app", { title: "App" }),
      project(AWAY, "app-away", { title: "App" }),
      project(SANDBOX, "wsl-app"),
    ]);
    expect(local(HERE, pid("app"))).toBe(true);
    expect(local(SANDBOX, pid("wsl-app"))).toBe(true);
    // Same display name on another machine, never linked and another repository: quiet.
    expect(local(AWAY, pid("app-away"))).toBe(false);
  });

  it("counts a remote checkout linked to one here, from either side of the link", () => {
    const link = {
      id: "logical-1",
      members: [
        [HERE, "app"],
        [AWAY, "app-away"],
      ] as Array<[EnvironmentId, string]>,
    };
    expect(
      membership([project(HERE, "app", { logical: link }), project(AWAY, "app-away")])(
        AWAY,
        pid("app-away"),
      ),
    ).toBe(true);
    // The remote side has its link; the local copy has not streamed its own yet.
    expect(
      membership([project(HERE, "app"), project(AWAY, "app-away", { logical: link })])(
        AWAY,
        pid("app-away"),
      ),
    ).toBe(true);
  });

  it("follows the sidebar for an unlinked checkout of the same Git repository here", () => {
    const repository = "github.com/example/app";
    const local = membership([
      project(HERE, "app", { repository }),
      project(AWAY, "app-away", { repository }),
      project(AWAY, "other", { repository: "github.com/example/other" }),
    ]);
    expect(local(AWAY, pid("app-away"))).toBe(true);
    expect(local(AWAY, pid("other"))).toBe(false);
  });

  it("does not count a link whose other member is not on this machine", () => {
    const local = membership([
      project(AWAY, "a", {
        logical: {
          id: "logical-2",
          members: [
            [AWAY, "a"],
            [env("env-third"), "b"],
          ],
        },
      }),
      project(env("env-third"), "b"),
    ]);
    expect(local(AWAY, pid("a"))).toBe(false);
  });

  it("puts Persi and projectless chats on their serving machine, even when linked", () => {
    const persiLink = {
      id: "persi",
      members: [
        [HERE, "persi-here"],
        [AWAY, "persi-away"],
      ] as Array<[EnvironmentId, string]>,
    };
    const local = membership([
      project(HERE, "persi-here", { kind: "personal", logical: persiLink }),
      project(AWAY, "persi-away", { kind: "personal", logical: persiLink }),
    ]);
    expect(local(HERE, pid("persi-here"))).toBe(true);
    expect(local(AWAY, pid("persi-away"))).toBe(false);
    expect(local(HERE, null)).toBe(true);
    expect(local(AWAY, null)).toBe(false);
    expect(local(AWAY, pid("unknown"))).toBe(false);
  });

  it("counts everything while this machine is not known yet", () => {
    expect(membership([project(AWAY, "a")], null)(AWAY, pid("a"))).toBe(true);
  });
});

describe("device choice", () => {
  const storage = new Map<string, string>();
  beforeEach(() => {
    storage.clear();
    const target = new EventTarget();
    vi.stubGlobal(
      "window",
      Object.assign(target, {
        localStorage: {
          getItem: (key: string) => storage.get(key) ?? null,
          setItem: (key: string, value: string) => void storage.set(key, value),
        },
      }),
    );
  });
  afterEach(() => {
    publishLocalProjectMembership(null);
    vi.unstubAllGlobals();
  });

  it("starts with all connected projects and keeps the choice in this device's storage", () => {
    expect(notificationProjectScope()).toBe("all");
    setNotificationProjectScope("local");
    expect(notificationProjectScope()).toBe("local");
    expect([...storage.values()]).toEqual(["local"]);
    // Another window or a restart reads the same storage.
    storage.set([...storage.keys()][0]!, "all");
    expect(notificationProjectScope()).toBe("all");
    storage.set([...storage.keys()][0]!, "something-else");
    expect(notificationProjectScope()).toBe("all");
  });

  it("filters only in local mode, with the membership published at delivery time", () => {
    publishLocalProjectMembership((environmentId) => environmentId === HERE);
    expect(projectAlertsAllowedHere(AWAY, pid("a"))).toBe(true);
    setNotificationProjectScope("local");
    expect(projectAlertsAllowedHere(AWAY, pid("a"))).toBe(false);
    expect(projectAlertsAllowedHere(HERE, pid("a"))).toBe(true);
    publishLocalProjectMembership(null);
    expect(projectAlertsAllowedHere(AWAY, pid("a"))).toBe(true);
  });

  it("tells subscribers about a change", () => {
    expect(typeof useNotificationProjectScope).toBe("function");
    const heard = vi.fn();
    window.addEventListener("specwithcode:notification-project-scope", heard);
    setNotificationProjectScope("local");
    expect(heard).toHaveBeenCalledTimes(1);
  });
});
