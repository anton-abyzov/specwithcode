import {
  EnvironmentId,
  ProjectId,
  ThreadId,
  DEFAULT_PROJECT_WORKSPACE_SETTINGS,
} from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentProject } from "./models.ts";
import { chooseLoadBalancedEnvironment } from "../load-balancing.ts";
import {
  buildProjectGroups,
  derivePhysicalProjectKey,
  resolvePersonalAssistantSeat,
  type ProjectGroupingSettings,
} from "./projectGrouping.ts";

const environmentId = EnvironmentId.make("environment");

describe("load balancing shared project machines", () => {
  const now = 100_000;
  const resources = {
    sampledAt: now,
    cpuUtilization: 0.2,
    cpuCount: 8,
    availableMemoryBytes: 8_000,
    totalMemoryBytes: 16_000,
  };

  it("compares three machines using free capacity and preference", () => {
    const candidates = [
      { environmentId: "busy", resources: { ...resources, cpuUtilization: 0.9 }, weight: 1 },
      { environmentId: "idle", resources, weight: 1 },
      { environmentId: "preferred", resources: { ...resources, cpuCount: 4 }, weight: 3 },
    ];
    expect(chooseLoadBalancedEnvironment(candidates, now)).toBe("preferred");
    expect(chooseLoadBalancedEnvironment(candidates.slice(0, 2), now)).toBe("idle");
  });

  it("rejects stale, unknown, excluded and saturated machines", () => {
    expect(
      chooseLoadBalancedEnvironment(
        [
          {
            environmentId: "stale",
            resources: { ...resources, sampledAt: now - 15_001 },
            weight: 1,
          },
          { environmentId: "unknown", resources: null, weight: 1 },
          {
            environmentId: "no-cpu-sample",
            resources: { ...resources, cpuUtilization: null },
            weight: 1,
          },
          { environmentId: "excluded", resources, weight: 0 },
          {
            environmentId: "cpu-full",
            resources: { ...resources, cpuUtilization: 0.95 },
            weight: 1,
          },
          {
            environmentId: "memory-full",
            resources: { ...resources, availableMemoryBytes: 100 },
            weight: 1,
          },
        ],
        now,
      ),
    ).toBeNull();
  });

  it("uses client receipt time when host clocks differ", () => {
    const candidate = {
      environmentId: "different-clock",
      resources: { ...resources, sampledAt: now + 60_000 },
      receivedAt: now,
      weight: 1,
    };
    expect(chooseLoadBalancedEnvironment([candidate], now)).toBe("different-clock");
    expect(chooseLoadBalancedEnvironment([candidate], now + 15_001)).toBeNull();
  });
});
const repositoryIdentity = {
  canonicalKey: "github.com/studiotools/studio",
  locator: {
    source: "git-remote" as const,
    remoteName: "upstream",
    remoteUrl: "https://github.com/studiotools/studio.git",
  },
  provider: "github",
  owner: "studiotools",
  name: "studio",
  displayName: "SpecWithCode",
};

function makeProject(
  id: string,
  workspaceRoot: string | null,
  overrides: Partial<EnvironmentProject> = {},
): EnvironmentProject {
  return {
    environmentId,
    id: ProjectId.make(id),
    title: id,
    workspaceRoot,
    repositoryIdentity,
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-07-01T00:00:00.000Z",
    updatedAt: "2026-07-01T00:00:00.000Z",
    ...overrides,
  };
}

function settings(
  mode: ProjectGroupingSettings["sidebarProjectGroupingMode"],
  overrides: ProjectGroupingSettings["sidebarProjectGroupingOverrides"] = {},
): ProjectGroupingSettings {
  return {
    sidebarProjectGroupingMode: mode,
    sidebarProjectGroupingOverrides: overrides,
  };
}

describe("buildProjectGroups", () => {
  it("aliases saved default names only on personal project rows", () => {
    const personalSettings = { ...DEFAULT_PROJECT_WORKSPACE_SETTINGS, kind: "personal" as const };
    const linked = makeProject("linked", null, {
      title: "Persi",
      workspaceSettings: {
        ...personalSettings,
        logicalProject: {
          id: "linked-assistant",
          title: "Persy",
          coordinatorId: "coordinator",
          members: [],
        },
      },
    });
    const unjoined = makeProject("unjoined", null, {
      title: "Percy",
      workspaceSettings: personalSettings,
    });
    const custom = makeProject("custom", null, {
      title: "Percy Notes",
      workspaceSettings: personalSettings,
    });
    const code = makeProject("code", null, { title: "Percy" });

    const groups = buildProjectGroups({
      projects: [linked, unjoined, custom, code],
      settings: settings("separate"),
    });

    expect(groups.map(({ label }) => label)).toEqual(["Persi", "Persi", "Percy Notes", "Percy"]);
    expect(linked.workspaceSettings?.logicalProject?.title).toBe("Persy");
    expect(unjoined.title).toBe("Percy");
  });

  it("preserves every physical clone as a selectable member in repository modes", () => {
    const projects = [
      makeProject("studio", "/work/studio"),
      makeProject("studio-2", "/work/studio-2"),
      makeProject("studio-3", "/work/studio-3"),
    ];

    for (const mode of ["repository", "repository_path"] as const) {
      const groups = buildProjectGroups({ projects, settings: settings(mode) });
      expect(groups).toHaveLength(1);
      expect(groups[0]?.members.map((member) => member.project.id)).toEqual([
        "studio",
        "studio-2",
        "studio-3",
      ]);
      expect(groups[0]?.memberProjectRefs).toHaveLength(3);
    }
  });

  it("uses a shared custom title as the repository group's label", () => {
    const projects = [
      makeProject("first", "/work/studio", { title: "Custom project" }),
      makeProject("second", "/work/studio-2", { title: "Custom project" }),
    ];

    expect(buildProjectGroups({ projects, settings: settings("repository") })[0]?.label).toBe(
      "Custom project",
    );
  });

  it.each([
    ["/work/studio-review/", "studio-review"],
    ["/work/studio-review///", "studio-review"],
    ["C:\\Projects\\Studio-Review\\", "Studio-Review"],
    ["C:/Projects/Studio-Review/", "studio-review"],
    ["\\\\server\\projects\\Studio-Review\\", "Studio-Review"],
    ["/work/studio\\review/", "studio\\review"],
    ["\\\\server\\studio", "\\\\server\\studio"],
    ["C:\\", "C:\\"],
    ["/", "/"],
    ["/", "project"],
  ])("keeps a custom name beside the default folder title at %s", (workspaceRoot, title) => {
    const named = makeProject("named", "/work/studio", { title: "EasyChamp" });
    const checkout = makeProject("checkout", workspaceRoot, {
      title,
      environmentId: EnvironmentId.make("remote"),
    });

    for (const projects of [
      [named, checkout],
      [checkout, named],
    ]) {
      const groups = buildProjectGroups({
        projects,
        settings: settings("repository"),
        preferredEnvironmentId: checkout.environmentId,
      });
      expect(groups[0]?.label).toBe("EasyChamp");
      expect(groups[0]?.key).toBe(repositoryIdentity.canonicalKey);
      expect(groups[0]?.representative.id).toBe(checkout.id);
      expect(groups[0]?.memberProjectRefs).toHaveLength(2);
    }
  });

  it("ignores repository names and display names beside a single custom name", () => {
    const named = makeProject("named", "/work/studio", { title: "EasyChamp" });
    const defaults = [
      makeProject("repo-name", "/work/checkout-2", { title: repositoryIdentity.name }),
      makeProject("repo-label", "/work/checkout-3", { title: repositoryIdentity.displayName }),
    ];

    for (const projects of [
      [named, ...defaults],
      [...defaults, named],
    ]) {
      expect(buildProjectGroups({ projects, settings: settings("repository") })[0]?.label).toBe(
        "EasyChamp",
      );
    }
  });

  it("keeps the repository fallback when different custom names conflict", () => {
    const projects = [
      makeProject("first", "/work/studio", { title: "EasyChamp" }),
      makeProject("second", "/work/studio-2", { title: "Team dashboard" }),
      makeProject("default", "/work/studio-3", { title: "studio-3" }),
    ];

    for (const order of [projects, projects.toReversed()]) {
      expect(
        buildProjectGroups({ projects: order, settings: settings("repository") })[0]?.label,
      ).toBe(repositoryIdentity.displayName);
    }
  });

  it("keeps the repository fallback when every checkout has its default folder name", () => {
    const projects = [
      makeProject("first", "/work/studio", { title: "studio" }),
      makeProject("second", "/work/studio-review", { title: "studio-review" }),
    ];
    expect(buildProjectGroups({ projects, settings: settings("repository") })[0]?.label).toBe(
      repositoryIdentity.displayName,
    );
  });

  it("keeps the repository label when shared titles match its repository name", () => {
    const projects = [
      makeProject("first", "/work/studio", { title: "studio" }),
      makeProject("second", "/work/studio-2", { title: "studio" }),
    ];

    expect(buildProjectGroups({ projects, settings: settings("repository") })[0]?.label).toBe(
      "SpecWithCode",
    );
  });

  it("keeps a fork apart from its upstream checkout and labels it by its own remote", () => {
    const fork = makeProject("fork", "/work/studio-fork", {
      repositoryIdentity: {
        ...repositoryIdentity,
        origin: {
          canonicalKey: "github.com/acme/studio-fork",
          displayName: "acme/studio-fork",
        },
      },
    });
    const forkWorktree = makeProject("fork-2", "/work/studio-fork-2", {
      repositoryIdentity: fork.repositoryIdentity,
    });
    const projects = [makeProject("studio", "/work/studio"), fork, forkWorktree];

    const groups = buildProjectGroups({ projects, settings: settings("repository") });
    expect(groups.map((group) => group.key)).toEqual([
      "github.com/studiotools/studio",
      "github.com/acme/studio-fork",
    ]);
    expect(groups[1]?.members.map((member) => member.project.id)).toEqual(["fork", "fork-2"]);
    expect(groups[1]?.label).toBe("acme/studio-fork");
  });

  it("labels a fork by its canonical key when its origin has no display name", () => {
    const identity = {
      ...repositoryIdentity,
      origin: { canonicalKey: "internal-host" },
    };
    const projects = [
      makeProject("fork", "/work/fork", { repositoryIdentity: identity }),
      makeProject("fork-2", "/work/fork-2", { repositoryIdentity: identity }),
    ];

    const groups = buildProjectGroups({ projects, settings: settings("repository") });
    expect(groups).toHaveLength(1);
    expect(groups[0]?.label).toBe("internal-host");
  });

  it("preserves a fork's custom name without changing its repository identity", () => {
    const identity = {
      ...repositoryIdentity,
      origin: { canonicalKey: "github.com/acme/studio-fork", displayName: "acme/studio-fork" },
    };
    const fork = makeProject("fork", "/work/studio-fork", {
      title: "My workspace",
      repositoryIdentity: identity,
    });
    const checkout = makeProject("checkout", "/work/studio-fork-review", {
      title: "studio-fork-review",
      repositoryIdentity: identity,
    });
    const upstream = makeProject("upstream", "/work/studio");

    for (const projects of [
      [fork, checkout, upstream],
      [upstream, checkout, fork],
    ]) {
      const groups = buildProjectGroups({ projects, settings: settings("repository") });
      expect(groups).toHaveLength(2);
      const group = groups.find((candidate) => candidate.key === identity.origin.canonicalKey);
      expect(group?.label).toBe("My workspace");
      expect(group?.memberProjectRefs.map((ref) => ref.projectId).sort()).toEqual([
        "checkout",
        "fork",
      ]);
    }
  });

  it("keeps physical clones in separate groups when requested", () => {
    const projects = [
      makeProject("studio", "/work/studio"),
      makeProject("studio-2", "/work/studio-2"),
      makeProject("studio-3", "/work/studio-3"),
    ];

    const groups = buildProjectGroups({ projects, settings: settings("separate") });
    expect(groups).toHaveLength(3);
    expect(groups.flatMap((group) => group.members)).toHaveLength(3);
    expect(groups.map((group) => group.label)).toEqual(["studio", "studio-2", "studio-3"]);
  });

  it("applies a physical-project override without dropping its siblings", () => {
    const first = makeProject("studio", "/work/studio");
    const second = makeProject("studio-2", "/work/studio-2");
    const third = makeProject("studio-3", "/work/studio-3");
    const groups = buildProjectGroups({
      projects: [first, second, third],
      settings: settings("repository", {
        [derivePhysicalProjectKey(second)]: "separate",
      }),
    });

    expect(groups).toHaveLength(2);
    expect(groups.flatMap((group) => group.members.map((member) => member.project.id))).toEqual([
      "studio",
      "studio-3",
      "studio-2",
    ]);
  });

  it("keeps two folderless projects apart in every grouping mode", () => {
    const first = makeProject("notes", null, { repositoryIdentity: null });
    const second = makeProject("ideas", null, { repositoryIdentity: null });
    expect(derivePhysicalProjectKey(first)).not.toBe(derivePhysicalProjectKey(second));

    for (const mode of ["repository", "repository_path", "separate"] as const) {
      const groups = buildProjectGroups({ projects: [first, second], settings: settings(mode) });
      expect(groups.map((group) => group.label).toSorted()).toEqual(["ideas", "notes"]);
    }
  });

  it("never groups a folderless project under a repository identity", () => {
    const groups = buildProjectGroups({
      projects: [makeProject("studio", "/work/studio"), makeProject("loose", null)],
      settings: settings("repository"),
    });
    expect(groups).toHaveLength(2);
  });

  it("dedupes stale registrations at one physical path using the freshest project", () => {
    const stale = makeProject("stale", "/work/studio", {
      repositoryIdentity: null,
      updatedAt: "2026-07-01T00:00:00.000Z",
    });
    const fresh = makeProject("fresh", "/work/studio/", {
      updatedAt: "2026-07-02T00:00:00.000Z",
    });

    const groups = buildProjectGroups({
      projects: [stale, fresh],
      settings: settings("repository"),
    });
    expect(groups).toHaveLength(1);
    expect(groups[0]?.members).toHaveLength(1);
    expect(groups[0]?.representative.id).toBe("fresh");
    expect(groups[0]?.memberProjectRefs).toHaveLength(2);
  });

  it("uses repository identity from a duplicate registration when the winner lacks it", () => {
    const identified = makeProject("identified", "/work/studio", {
      updatedAt: "2026-07-01T00:00:00.000Z",
    });
    const freshUnidentified = makeProject("fresh", "/work/studio/", {
      repositoryIdentity: null,
      updatedAt: "2026-07-02T00:00:00.000Z",
    });
    const sibling = makeProject("sibling", "/work/studio-2");

    const groups = buildProjectGroups({
      projects: [identified, freshUnidentified, sibling],
      settings: settings("repository"),
    });
    expect(groups).toHaveLength(1);
    expect(groups[0]?.members.map((member) => member.project.id)).toEqual(["fresh", "sibling"]);
  });

  it("uses the freshest winner's repository identity when stale duplicates disagree", () => {
    const staleIdentity = {
      ...repositoryIdentity,
      canonicalKey: "github.com/studiotools/old-repository",
      name: "old-repository",
      displayName: "Old Repository",
    };
    const stale = makeProject("stale", "/work/studio", {
      repositoryIdentity: staleIdentity,
      updatedAt: "2026-07-01T00:00:00.000Z",
    });
    const fresh = makeProject("fresh", "/work/studio/", {
      updatedAt: "2026-07-02T00:00:00.000Z",
    });
    const sibling = makeProject("sibling", "/work/studio-2");

    const groups = buildProjectGroups({
      projects: [stale, fresh, sibling],
      settings: settings("repository"),
    });
    expect(groups).toHaveLength(1);
    expect(groups[0]?.members.map((member) => member.project.id)).toEqual(["fresh", "sibling"]);
  });

  it("uses the freshest identity-bearing duplicate when the winner lacks identity", () => {
    const staleIdentity = {
      ...repositoryIdentity,
      canonicalKey: "github.com/studiotools/old-repository",
      name: "old-repository",
      displayName: "Old Repository",
    };
    const staleIdentified = makeProject("stale-identified", "/work/studio", {
      repositoryIdentity: staleIdentity,
      updatedAt: "2026-07-01T00:00:00.000Z",
    });
    const freshIdentified = makeProject("fresh-identified", "/work/studio/", {
      updatedAt: "2026-07-02T00:00:00.000Z",
    });
    const winner = makeProject("winner", "/work/studio", {
      repositoryIdentity: null,
      updatedAt: "2026-07-03T00:00:00.000Z",
    });
    const sibling = makeProject("sibling", "/work/studio-2");

    const groups = buildProjectGroups({
      projects: [staleIdentified, freshIdentified, winner, sibling],
      settings: settings("repository"),
    });
    expect(groups).toHaveLength(1);
    expect(groups[0]?.members.map((member) => member.project.id)).toEqual(["winner", "sibling"]);
  });
});

describe("explicit domain project identity", () => {
  const refs = ["m4", "m1", "m3"].map((host) => ({
    environmentId: EnvironmentId.make(host),
    projectId: ProjectId.make(host),
    coordinatorThreadId: ThreadId.make(`project-coordinator:${host}`),
  }));
  const domain = {
    id: "project:one",
    title: "One SpecWeave",
    coordinatorId: "coordinator:one",
    members: refs,
  };
  const projects = refs.map((ref, index) =>
    makeProject(ref.projectId, `/${ref.environmentId}/checkout`, {
      environmentId: ref.environmentId,
      workspaceSettings: {
        ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
        logicalProject: domain,
        coordinatorBinding: { epoch: index, state: index === 2 ? "active" : "transferred" },
      },
    }),
  );
  it("keeps one stable project and every binding even with separate grouping", () => {
    const groups = buildProjectGroups({ projects, settings: settings("separate") });
    expect(groups).toHaveLength(1);
    expect(groups[0]?.key).toBe("logical-project:project:one");
    expect(groups[0]?.label).toBe("One SpecWeave");
    expect(groups[0]?.memberProjectRefs).toHaveLength(3);
  });
  it("retains unavailable member references and keeps an unrelated same-repository project separate", () => {
    const unrelated = makeProject("unrelated", "/unrelated", {
      workspaceSettings: {
        ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
        logicalProject: { ...domain, id: "another", members: [] },
      },
    });
    const groups = buildProjectGroups({
      projects: [projects[0]!, unrelated],
      settings: settings("repository"),
    });
    expect(groups).toHaveLength(2);
    expect(
      groups.find((group) => group.key === "logical-project:project:one")?.memberProjectRefs,
    ).toHaveLength(3);
  });
  it("retains distinct bindings sharing a checkout and unions stale membership manifests", () => {
    const old = {
      ...projects[0]!,
      workspaceSettings: {
        ...projects[0]!.workspaceSettings!,
        logicalProject: { ...domain, members: [refs[0]!] },
      },
    };
    const sameCheckout = {
      ...projects[1]!,
      environmentId: old.environmentId,
      workspaceRoot: old.workspaceRoot,
    };
    const groups = buildProjectGroups({
      projects: [sameCheckout, old],
      settings: settings("separate"),
    });
    expect(groups).toHaveLength(1);
    expect(groups[0]?.members).toHaveLength(2);
    expect(groups[0]?.memberProjectRefs.some((ref) => ref.environmentId === "m3")).toBe(true);
  });
  it("absorbs only an explicitly listed legacy registration", () => {
    const legacy = makeProject("m1", "/legacy", {
      environmentId: EnvironmentId.make("m1"),
      repositoryIdentity: null,
    });
    const groups = buildProjectGroups({
      projects: [projects[0]!, legacy, makeProject("unrelated", "/other")],
      settings: settings("separate"),
    });
    expect(groups).toHaveLength(2);
    expect(
      groups.find((group) => group.key === "logical-project:project:one")?.members,
    ).toHaveLength(2);
  });
});

describe("linked personal assistant seat selection", () => {
  const m4Ref = {
    environmentId: EnvironmentId.make("env-m4"),
    projectId: ProjectId.make("percy-m4"),
    coordinatorThreadId: ThreadId.make("project-coordinator:percy-m4"),
  };
  const m5Ref = {
    environmentId: EnvironmentId.make("env-m5"),
    projectId: ProjectId.make("percy-m5"),
    coordinatorThreadId: ThreadId.make("project-coordinator:percy-m5"),
  };
  const logical = {
    id: "personal:percy",
    title: "Persi",
    coordinatorId: "coordinator:percy",
    members: [m4Ref, m5Ref],
  };
  const m4Seat = makeProject("percy-m4", "/m4/percy", {
    environmentId: EnvironmentId.make("env-m4"),
    title: "Persi",
    createdAt: "2026-11-01T00:00:00.000Z",
    workspaceSettings: {
      ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
      kind: "personal",
      logicalProject: logical,
      coordinatorBinding: { epoch: 1, state: "active", routineOwner: false },
    },
  });
  const m5Seat = makeProject("percy-m5", "/m5/percy", {
    environmentId: EnvironmentId.make("env-m5"),
    title: "Persi",
    createdAt: "2026-11-02T00:00:00.000Z",
    workspaceSettings: {
      ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
      kind: "personal",
      logicalProject: logical,
      coordinatorBinding: { epoch: 1, state: "active", routineOwner: true },
    },
  });

  it("picks the routineOwner seat as representative when no preferredEnvironmentId is given", () => {
    const groups = buildProjectGroups({
      projects: [m4Seat, m5Seat],
      settings: settings("separate"),
    });
    expect(groups).toHaveLength(1);
    expect(groups[0]?.key).toBe("logical-project:personal:percy");
    expect(groups[0]?.representative.id).toBe("percy-m5");
  });

  it("resolves consistently by logicalProject.id with routineOwner fallback for phone clients", () => {
    expect(resolvePersonalAssistantSeat({ projects: [m4Seat, m5Seat] })?.id).toBe("percy-m5");
    expect(
      resolvePersonalAssistantSeat({
        projects: [m4Seat, m5Seat],
        logicalProjectId: "personal:percy",
      })?.id,
    ).toBe("percy-m5");
    expect(
      resolvePersonalAssistantSeat({
        projects: [m4Seat, m5Seat],
        preferredEnvironmentId: EnvironmentId.make("env-m4"),
      })?.id,
    ).toBe("percy-m4");
  });

  it("falls back deterministically to the earliest seat when no seat owns routines", () => {
    const m4NoOwner = {
      ...m4Seat,
      workspaceSettings: {
        ...m4Seat.workspaceSettings!,
        coordinatorBinding: { epoch: 1, state: "active" as const, routineOwner: false },
      },
    };
    const m5NoOwner = {
      ...m5Seat,
      workspaceSettings: {
        ...m5Seat.workspaceSettings!,
        coordinatorBinding: { epoch: 1, state: "active" as const, routineOwner: false },
      },
    };
    expect(resolvePersonalAssistantSeat({ projects: [m5NoOwner, m4NoOwner] })?.id).toBe("percy-m4");
  });

  it("ignores archived personal assistants and code projects", () => {
    const archived = {
      ...m5Seat,
      workspaceSettings: { ...m5Seat.workspaceSettings!, archived: true },
    };
    const codeProject = makeProject("code", "/work/code");
    expect(resolvePersonalAssistantSeat({ projects: [archived, codeProject] })).toBeNull();
  });
});
