import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ProjectId,
  type ServerSettings,
} from "@specweave-studio/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { applyServerSettingsPatch } from "@specweave-studio/shared/serverSettings";
import { resolveWorktreeCleanup } from "@specweave-studio/shared/projectSettings";

import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import {
  listProjectOverrides,
  persistScopedSettingsPatch,
  planProjectOverrideEdits,
  planProjectOverridesClear,
  planScopedSettingFieldClear,
  planScopedSettingsClear,
  planScopedSettingsPatch,
  projectOverrideFieldClearChange,
  resolveScopedSettingsTargets,
  restrictPlanToEnvironments,
  scopedSettingFieldMixed,
  scopedSettingFieldSource,
  scopedSettingsAreMixed,
  scopedSettingsSource,
  selectScopedSettingsEnvironments,
  undoProjectOverrideEdits,
} from "./scopedSettings";
import { resolveSettingsScope } from "./settingsScope";

function environment(
  id: string,
  options: {
    connected?: boolean;
    loaded?: boolean;
    settings?: Partial<ServerSettings>;
    projectOverrides?: boolean;
    overrideChanges?: boolean;
  } = {},
) {
  return {
    environmentId: EnvironmentId.make(id),
    label: id,
    connection: {
      phase: options.connected === false ? ("offline" as const) : ("connected" as const),
    },
    serverConfig:
      options.loaded === false
        ? null
        : {
            settings: { ...DEFAULT_SERVER_SETTINGS, ...options.settings },
            environment: {
              capabilities: {
                projectSettingsOverrides: options.projectOverrides !== false,
                ...(options.overrideChanges ? { projectSettingsOverrideChanges: true } : {}),
              },
            },
          },
  };
}

const laptop = environment("Laptop");
const server = environment("Server");
const offline = environment("Offline", { connected: false });
const loading = environment("Loading", { loaded: false });
const environments = [laptop, server, offline, loading];
const all = resolveSettingsScope({}, [], environments);
const named = resolveSettingsScope({ machine: server.environmentId }, [], environments);

const projectId = ProjectId.make("project");
const laptopProjectId = ProjectId.make("laptop-project");
const member = {
  id: projectId,
  environmentId: server.environmentId,
  title: "Project",
  workspaceRoot: "/repo",
  physicalProjectKey: `${server.environmentId}:/repo`,
  environmentLabel: server.label,
  defaultModelSelection: null,
  scripts: [],
  createdAt: "2026-09-07T00:00:00.000Z",
  updatedAt: "2026-09-07T00:00:00.000Z",
};
const laptopMember = {
  ...member,
  id: laptopProjectId,
  environmentId: laptop.environmentId,
  physicalProjectKey: `${laptop.environmentId}:/repo`,
  environmentLabel: laptop.label,
};
const group: SidebarProjectSnapshot = {
  ...member,
  projectKey: "project-group",
  displayName: "Project",
  memberProjects: [member, laptopMember],
  memberProjectRefs: [
    { environmentId: server.environmentId, projectId },
    { environmentId: laptop.environmentId, projectId: laptopProjectId },
  ],
  groupedProjectCount: 2,
  environmentPresence: "remote-only",
  allRemoteMembersAreDesktopLocal: false,
  allRemoteMembersAreWsl: false,
  remoteEnvironmentLabels: [server.label, laptop.label],
};
const project = resolveSettingsScope({ project: group.projectKey }, [group], environments);
const checkout = resolveSettingsScope(
  { project: group.projectKey, machine: server.environmentId, checkout: member.physicalProjectKey },
  [group],
  environments,
);

describe("scoped settings targets", () => {
  it("uses the named environment even when a different primary is available", () => {
    const selected = selectScopedSettingsEnvironments(named, environments, laptop.environmentId);
    expect(selected.environments).toEqual([server]);
    expect(selected.environment).toBe(server);
  });

  it("keeps an offline named environment selected without falling back to primary", () => {
    const scope = resolveSettingsScope({ machine: offline.environmentId }, [], environments);
    const selected = selectScopedSettingsEnvironments(scope, environments, laptop.environmentId);
    expect(selected.environments).toEqual([offline]);
    expect(selected.connectedEnvironments).toEqual([]);
    expect(selected.environment).toBeNull();
    expect(
      planScopedSettingsPatch(scope, environments, { enableProviderUpdateChecks: false }),
    ).toMatchObject({
      serverWrites: [],
      unavailableReason: "Connect Offline to save this setting.",
    });
  });

  it("prefers the selected primary as the aggregate representative without including disconnected targets", () => {
    const selected = selectScopedSettingsEnvironments(all, environments, server.environmentId);
    expect(selected.environment).toBe(server);
    expect(selected.environments).toEqual(environments);
    expect(selected.connectedEnvironments).toEqual([laptop, server]);
  });

  it("resolves each member's effective settings and source at project scope", () => {
    const overridden = environment("Server", {
      settings: {
        defaultAutoPull: false,
        projectSettingsOverrides: { [projectId]: { defaultAutoPull: true } },
      },
    });
    const targets = resolveScopedSettingsTargets(project, [laptop, overridden]);
    expect(targets.map((target) => [target.projectId, target.settings.defaultAutoPull])).toEqual([
      [projectId, true],
      [laptopProjectId, false],
    ]);
    expect(scopedSettingsSource(targets, ["defaultAutoPull"])).toBe("mixed");
    expect(scopedSettingsSource([targets[0]!], ["defaultAutoPull"])).toBe("project");
    expect(scopedSettingsSource(targets, ["enableProviderUpdateChecks"])).toBe("environment");
    expect(scopedSettingsAreMixed(targets, ["defaultAutoPull"])).toBe(true);
  });
});

describe("scoped settings writes", () => {
  it("edits the effective machine policy without changing other machines' rules", () => {
    const custom = environment("Laptop", {
      settings: {
        worktreeCleanup: {
          mode: "custom",
          rules: {
            worktreeAfterDays: 12,
            worktreeOnDelete: true,
            worktreeOnMerge: true,
            worktreeUnchanged: false,
          },
        },
      },
    });
    const disabled = environment("Server", {
      settings: { worktreeCleanup: { mode: "off" } },
    });
    const targets = [custom, disabled];
    const plan = planScopedSettingsPatch(all, targets, {
      storageCleanup: { worktreeOnDelete: false },
    });
    const policies = plan.serverWrites.map((write, index) =>
      resolveWorktreeCleanup(
        applyServerSettingsPatch(targets[index]!.serverConfig!.settings, write.patch),
        null,
      ),
    );
    expect(policies).toEqual([
      {
        worktreeAfterDays: 12,
        worktreeOnDelete: false,
        worktreeOnMerge: true,
        worktreeUnchanged: false,
      },
      {
        worktreeAfterDays: null,
        worktreeOnDelete: false,
        worktreeOnMerge: false,
        worktreeUnchanged: false,
      },
    ]);
  });
  it("isolates a formerly shared server preference to the named environment", async () => {
    const persistServer = vi.fn().mockResolvedValue({ _tag: "Success" });
    const persistClient = vi.fn();
    await persistScopedSettingsPatch(
      planScopedSettingsPatch(named, environments, { sidebarAutoSettleOnMerge: false }),
      persistServer,
      persistClient,
    );
    expect(persistServer.mock.calls).toEqual([
      [
        {
          environmentId: server.environmentId,
          input: { patch: { sidebarAutoSettleOnMerge: false } },
        },
      ],
    ]);
    expect(persistClient).not.toHaveBeenCalled();
  });

  it("writes an aggregate preference only to connected environments with loaded configuration", async () => {
    const persistServer = vi.fn().mockResolvedValue({ _tag: "Success" });
    const persistClient = vi.fn();
    await persistScopedSettingsPatch(
      planScopedSettingsPatch(all, environments, { enableProviderUpdateChecks: false }),
      persistServer,
      persistClient,
    );
    expect(persistServer.mock.calls.map(([input]) => input.environmentId)).toEqual([
      laptop.environmentId,
      server.environmentId,
    ]);
    expect(persistClient).not.toHaveBeenCalled();
  });

  it("persists client keys locally at any scope alongside server keys", async () => {
    const persistServer = vi.fn().mockResolvedValue({ _tag: "Success" });
    const persistClient = vi.fn();
    await persistScopedSettingsPatch(
      planScopedSettingsPatch(named, environments, {
        diffIgnoreWhitespace: false,
        enableProviderUpdateChecks: false,
      }),
      persistServer,
      persistClient,
    );
    expect(persistClient).toHaveBeenCalledExactlyOnceWith({ diffIgnoreWhitespace: false });
    expect(persistServer).toHaveBeenCalledExactlyOnceWith({
      environmentId: server.environmentId,
      input: { patch: { enableProviderUpdateChecks: false } },
    });
  });

  it("writes project overrides into each member's entry on its environment", () => {
    const withExisting = environment("Server", {
      settings: {
        projectSettingsOverrides: { [projectId]: { enableAgentBrowserAccess: false } },
      },
    });
    const plan = planScopedSettingsPatch(project, [laptop, withExisting], {
      defaultAutoPull: true,
    });
    expect(plan.unavailableReason).toBeNull();
    expect(plan.serverWrites).toEqual([
      {
        environmentId: server.environmentId,
        label: server.label,
        patch: {
          projectSettingsOverrides: {
            [projectId]: { enableAgentBrowserAccess: false, defaultAutoPull: true },
          },
        },
      },
      {
        environmentId: laptop.environmentId,
        label: laptop.label,
        patch: { projectSettingsOverrides: { [laptopProjectId]: { defaultAutoPull: true } } },
      },
    ]);
    expect(
      planScopedSettingsPatch(checkout, [laptop, server], { defaultAutoPull: true }),
    ).toMatchObject({
      serverWrites: [{ environmentId: server.environmentId }],
    });
  });

  it("keeps each project's other cleanup rules when changing one rule across machines", () => {
    const machine = environment("Laptop", {
      settings: {
        storageCleanup: { ...DEFAULT_SERVER_SETTINGS.storageCleanup, worktreeAfterDays: 30 },
      },
    });
    const customized = environment("Server", {
      settings: {
        projectSettingsOverrides: {
          [projectId]: {
            defaultAutoPull: true,
            worktreeCleanup: {
              mode: "custom",
              rules: {
                worktreeAfterDays: 8,
                worktreeOnDelete: false,
                worktreeOnMerge: true,
                worktreeUnchanged: false,
              },
            },
          },
        },
      },
    });
    const plan = planScopedSettingsPatch(project, [machine, customized], {
      worktreeCleanup: { mode: "custom", rules: { worktreeOnDelete: true } },
    });
    expect(plan.serverWrites.map((write) => write.patch.projectSettingsOverrides)).toEqual([
      {
        [projectId]: {
          defaultAutoPull: true,
          worktreeCleanup: {
            mode: "custom",
            rules: {
              worktreeAfterDays: 8,
              worktreeOnDelete: true,
              worktreeOnMerge: true,
              worktreeUnchanged: false,
            },
          },
        },
      },
      {
        [laptopProjectId]: {
          worktreeCleanup: {
            mode: "custom",
            rules: {
              worktreeAfterDays: 30,
              worktreeOnDelete: true,
              worktreeOnMerge: true,
              worktreeUnchanged: false,
            },
          },
        },
      },
    ]);
    expect(
      planScopedSettingsClear(checkout, [customized], ["worktreeCleanup"]).serverWrites[0]?.patch,
    ).toEqual({
      projectSettingsOverrides: { [projectId]: { defaultAutoPull: true } },
    });
    expect(
      planScopedSettingsPatch(project, [machine, customized], {
        storageCleanup: { browserArtifactsAfterDays: 8 },
      }).serverWrites,
    ).toEqual([]);
  });

  it("scopes agent device access to projects while keeping hub and hosts environment-wide", () => {
    const plan = planScopedSettingsPatch(project, [laptop, server], {
      enableAgentDeviceAccess: true,
    });
    expect(plan.serverWrites.map((write) => write.patch)).toEqual([
      { projectSettingsOverrides: { [projectId]: { enableAgentDeviceAccess: true } } },
      { projectSettingsOverrides: { [laptopProjectId]: { enableAgentDeviceAccess: true } } },
    ]);
    for (const patch of [{ enableDeviceSupport: true }, { deviceHosts: [] }]) {
      expect(planScopedSettingsPatch(project, environments, patch).serverWrites).toEqual([]);
    }
  });

  it("refuses environment-wide keys and older servers at project scope", () => {
    expect(
      planScopedSettingsPatch(project, environments, { enableProviderUpdateChecks: false }),
    ).toMatchObject({
      serverWrites: [],
      unavailableReason: "This setting is environment-wide and cannot be overridden by a project.",
    });
    const legacy = environment("Server", { projectOverrides: false });
    expect(
      planScopedSettingsPatch(checkout, [laptop, legacy], { defaultAutoPull: true }),
    ).toMatchObject({ serverWrites: [], unavailableReason: expect.stringContaining("update") });
  });

  it("clears overrides per member and removes an emptied entry", () => {
    const withOverrides = environment("Server", {
      settings: {
        projectSettingsOverrides: {
          [projectId]: { defaultAutoPull: true, enableAgentBrowserAccess: false },
        },
      },
    });
    const plan = planScopedSettingsClear(checkout, [laptop, withOverrides], ["defaultAutoPull"]);
    expect(plan.serverWrites).toEqual([
      {
        environmentId: server.environmentId,
        label: server.label,
        patch: { projectSettingsOverrides: { [projectId]: { enableAgentBrowserAccess: false } } },
      },
    ]);
    expect(
      planScopedSettingsClear(
        checkout,
        [laptop, withOverrides],
        ["defaultAutoPull", "enableAgentBrowserAccess"],
      ).serverWrites[0]?.patch,
    ).toEqual({ projectSettingsOverrides: { [projectId]: null } });
  });

  it("never substitutes an environment-default write for an invalid scope", () => {
    const scope = resolveSettingsScope({ machine: "removed" }, [group], environments);
    const plan = planScopedSettingsPatch(scope, environments, { enableAgentBrowserAccess: false });
    expect(plan.serverWrites).toEqual([]);
    expect(plan.hasClientWrite).toBe(false);
    expect(plan.unavailableReason).not.toBeNull();
  });

  it("waits for every target and identifies both RPC failures and rejected writes", async () => {
    const third = environment("Third");
    const fourth = environment("Fourth");
    const selected = [...environments, third, fourth];
    const scope = resolveSettingsScope({}, [], selected);
    const persistServer = vi
      .fn()
      .mockResolvedValueOnce({ _tag: "Success" })
      .mockResolvedValueOnce({ _tag: "Failure" })
      .mockRejectedValueOnce(new Error("Disconnected during save"))
      .mockResolvedValueOnce({ _tag: "Success" });
    const result = await persistScopedSettingsPatch(
      planScopedSettingsPatch(scope, selected, { enableAgentBrowserAccess: false }),
      persistServer,
      vi.fn(),
    );
    expect(result.savedEnvironmentCount).toBe(2);
    expect(result.failedEnvironments.map(({ label }) => label)).toEqual([
      server.label,
      third.label,
    ]);
    expect(persistServer).toHaveBeenCalledTimes(4);
  });
});

describe("per-key project override saves", () => {
  const snapshot = environment("Server", {
    overrideChanges: true,
    settings: {
      projectSettingsOverrides: {
        [projectId]: { enableAgentBrowserAccess: false, defaultModelSelection: null },
      },
    },
  });
  const save = (
    plans: readonly {
      serverWrites: readonly { patch: Parameters<typeof applyServerSettingsPatch>[1] }[];
    }[],
    from = snapshot.serverConfig!.settings,
  ) =>
    plans
      .flatMap((plan) => plan.serverWrites)
      .reduce((settings, write) => applyServerSettingsPatch(settings, write.patch), from)
      .projectSettingsOverrides[projectId];

  it("keeps both edits when two saves are planned from the same snapshot", () => {
    const first = planScopedSettingsPatch(checkout, [laptop, snapshot], { defaultAutoPull: true });
    const second = planScopedSettingsPatch(checkout, [laptop, snapshot], {
      removeAgentCreditsOnMerge: true,
    });
    expect(first.serverWrites).toEqual([
      {
        environmentId: server.environmentId,
        label: server.label,
        patch: {
          projectSettingsOverrideChanges: { [projectId]: { set: { defaultAutoPull: true } } },
        },
      },
    ]);
    expect(save([first, second])).toEqual({
      enableAgentBrowserAccess: false,
      defaultModelSelection: null,
      defaultAutoPull: true,
      removeAgentCreditsOnMerge: true,
    });
    expect(save([second, first])).toEqual(save([first, second]));
  });

  it("lets a reset and an edit from the same snapshot both land in either order", () => {
    const reset = planScopedSettingsClear(
      checkout,
      [laptop, snapshot],
      ["enableAgentBrowserAccess"],
    );
    const edit = planScopedSettingsPatch(checkout, [laptop, snapshot], { defaultAutoPull: true });
    expect(reset.serverWrites[0]?.patch).toEqual({
      projectSettingsOverrideChanges: { [projectId]: { clear: ["enableAgentBrowserAccess"] } },
    });
    const expected = { defaultModelSelection: null, defaultAutoPull: true };
    expect(save([reset, edit])).toEqual(expected);
    expect(save([edit, reset])).toEqual(expected);
  });

  it("stores null for nullable keys and clears the override for the others", () => {
    const withMode = environment("Server", {
      overrideChanges: true,
      settings: {
        projectSettingsOverrides: {
          [projectId]: {
            ...snapshot.serverConfig!.settings.projectSettingsOverrides[projectId],
            defaultThreadEnvMode: "worktree",
          },
        },
      },
    });
    const plan = planScopedSettingsPatch(checkout, [laptop, withMode], {
      sourceControlWriterModelSelection: null,
      defaultThreadEnvMode: null,
    });
    expect(plan.serverWrites[0]?.patch).toEqual({
      projectSettingsOverrideChanges: {
        [projectId]: {
          set: { sourceControlWriterModelSelection: null },
          clear: ["defaultThreadEnvMode"],
        },
      },
    });
    expect(save([plan], withMode.serverConfig!.settings)).toEqual({
      enableAgentBrowserAccess: false,
      defaultModelSelection: null,
      sourceControlWriterModelSelection: null,
    });
    const inherit = planScopedSettingsClear(
      checkout,
      [laptop, snapshot],
      ["defaultModelSelection"],
    );
    expect(save([inherit])).toEqual({ enableAgentBrowserAccess: false });
  });

  it("clears listed project overrides key by key from the environment row", () => {
    const plan = planProjectOverridesClear(
      [snapshot],
      [{ environmentId: snapshot.environmentId, projectId }],
      ["enableAgentBrowserAccess"],
    );
    expect(plan.serverWrites[0]?.patch).toEqual({
      projectSettingsOverrideChanges: { [projectId]: { clear: ["enableAgentBrowserAccess"] } },
    });
  });

  it("still replaces the whole entry on a server without per-key saves", () => {
    const older = environment("Server", {
      settings: snapshot.serverConfig!.settings,
    });
    const first = planScopedSettingsPatch(checkout, [laptop, older], { defaultAutoPull: true });
    expect(first.serverWrites[0]?.patch).toEqual({
      projectSettingsOverrides: {
        [projectId]: {
          enableAgentBrowserAccess: false,
          defaultModelSelection: null,
          defaultAutoPull: true,
        },
      },
    });
  });
});

describe("scoped settings mixed values", () => {
  it("compares only requested settings across connected targets", () => {
    const changed = environment("Changed", { settings: { enableAgentBrowserAccess: false } });
    const targets = resolveScopedSettingsTargets(all, [laptop, changed]);
    expect(scopedSettingsAreMixed(targets, ["enableAgentBrowserAccess"])).toBe(true);
    expect(scopedSettingsAreMixed(targets, ["enableProviderUpdateChecks"])).toBe(false);
    expect(scopedSettingsAreMixed([], ["enableAgentBrowserAccess"])).toBe(false);
  });

  it("treats independently decoded equal nested settings as the same value", () => {
    const style = {
      ...DEFAULT_SERVER_SETTINGS.sourceControlWritingStyle,
      mode: "custom" as const,
      customInstructions: "Use plain language",
    };
    const first = environment("First", { settings: { sourceControlWritingStyle: { ...style } } });
    const second = environment("Second", { settings: { sourceControlWritingStyle: { ...style } } });
    const targets = resolveScopedSettingsTargets(all, [first, second]);
    expect(scopedSettingsAreMixed(targets, ["sourceControlWritingStyle"])).toBe(false);
  });
});

describe("project overrides at environment scope", () => {
  const laptop = EnvironmentId.make("laptop");
  const desk = EnvironmentId.make("desk");
  const fleet = ProjectId.make("fleet");
  const studio = ProjectId.make("specweave-studio");
  const environment = (
    environmentId: EnvironmentId,
    overrides: ServerSettings["projectSettingsOverrides"],
  ) => ({
    environmentId,
    label: environmentId,
    connection: { phase: "connected" as const },
    serverConfig: {
      settings: { ...DEFAULT_SERVER_SETTINGS, projectSettingsOverrides: overrides },
      environment: { capabilities: { projectSettingsOverrides: true } },
    },
  });

  it("lists only the projects that override the keys", () => {
    const entries = listProjectOverrides(
      [
        environment(laptop, {
          [fleet]: { defaultAutoPull: true, defaultThreadEnvMode: "local" },
          [studio]: { defaultThreadEnvMode: "local" },
        }),
        environment(desk, { [fleet]: { defaultAutoPull: false } }),
      ],
      ["defaultAutoPull"],
    );
    expect(entries).toEqual([
      { environmentId: laptop, projectId: fleet },
      { environmentId: desk, projectId: fleet },
    ]);
  });

  it("clears only those keys and drops entries that become empty", () => {
    const plan = planProjectOverridesClear(
      [
        environment(laptop, {
          [fleet]: { defaultAutoPull: true, defaultThreadEnvMode: "local" },
          [studio]: { defaultAutoPull: true },
        }),
      ],
      [
        { environmentId: laptop, projectId: fleet },
        { environmentId: laptop, projectId: studio },
      ],
      ["defaultAutoPull"],
    );
    expect(plan.serverWrites).toEqual([
      {
        environmentId: laptop,
        label: laptop,
        patch: {
          projectSettingsOverrides: { [fleet]: { defaultThreadEnvMode: "local" }, [studio]: null },
        },
      },
    ]);
  });
});

describe("null patches at project scope", () => {
  it("removes the override for keys that cannot store null and keeps it for keys that can", () => {
    const environmentId = EnvironmentId.make("laptop");
    const projectId = ProjectId.make("fleet");
    const scope = {
      kind: "project" as const,
      group: {} as never,
      environmentId: null,
      label: "fleet",
      members: [{ id: projectId, environmentId } as never],
      environmentIds: [environmentId],
    };
    const environments = [
      {
        environmentId,
        label: "Laptop",
        connection: { phase: "connected" as const },
        serverConfig: {
          settings: {
            ...DEFAULT_SERVER_SETTINGS,
            projectSettingsOverrides: {
              [projectId]: { defaultThreadEnvMode: "worktree" as const, defaultAutoPull: true },
            },
          },
          environment: { capabilities: { projectSettingsOverrides: true } },
        },
      },
    ];
    expect(
      planScopedSettingsPatch(scope, environments, { defaultThreadEnvMode: null }).serverWrites[0]
        ?.patch,
    ).toEqual({ projectSettingsOverrides: { [projectId]: { defaultAutoPull: true } } });
    expect(
      planScopedSettingsPatch(scope, environments, { defaultModelSelection: null }).serverWrites[0]
        ?.patch,
    ).toEqual({
      projectSettingsOverrides: {
        [projectId]: {
          defaultThreadEnvMode: "worktree",
          defaultAutoPull: true,
          defaultModelSelection: null,
        },
      },
    });
  });
});

describe("partial object patches at project scope", () => {
  it("completes a writing style field patch from the target's effective value", () => {
    const environmentId = EnvironmentId.make("laptop");
    const projectId = ProjectId.make("fleet");
    const member = {
      id: projectId,
      environmentId,
      physicalProjectKey: "laptop:/repo",
      environmentLabel: "Laptop",
      title: "fleet",
      workspaceRoot: "/repo",
      defaultModelSelection: null,
      scripts: [],
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    const settings = {
      ...DEFAULT_SERVER_SETTINGS,
      projectSettingsOverrides: {
        [projectId]: {
          sourceControlWritingStyle: {
            mode: "custom" as const,
            customInstructions: "Keep it short.",
            followChangeRequestTemplates: false,
          },
        },
      },
    };
    const plan = planScopedSettingsPatch(
      {
        kind: "project",
        group: {} as never,
        environmentId: null,
        label: "fleet",
        members: [member as never],
        environmentIds: [environmentId],
      },
      [
        {
          environmentId,
          label: "Laptop",
          connection: { phase: "connected" },
          serverConfig: {
            settings,
            environment: { capabilities: { projectSettingsOverrides: true } },
          },
        },
      ],
      { sourceControlWritingStyle: { customInstructions: "Be terse." } },
    );
    expect(plan.serverWrites[0]?.patch).toEqual({
      projectSettingsOverrides: {
        [projectId]: {
          sourceControlWritingStyle: {
            mode: "custom",
            customInstructions: "Be terse.",
            followChangeRequestTemplates: false,
          },
        },
      },
    });
  });

  it("stores only the track a project changed, so the others keep following the machine", () => {
    const projectId = ProjectId.make("fleet");
    const laptop = EnvironmentId.make("laptop");
    const server = EnvironmentId.make("server");
    const pick = (instanceId: string, model: string) => ({ instanceId, model });
    const sol = pick("codex", "gpt-6.1-sol");
    const fable = pick("claudeAgent", "claude-fable-5-2");
    const astra = pick("codex", "gpt-6-astra");
    const opus = pick("claudeAgent", "claude-opus-5-5");
    const machine = (
      environmentId: EnvironmentId,
      complex: unknown,
      over: { partial?: boolean; own?: Record<string, unknown> } = {},
    ) =>
      ({
        environmentId,
        label: environmentId,
        connection: { phase: "connected" },
        serverConfig: {
          settings: {
            ...DEFAULT_SERVER_SETTINGS,
            modelLanes: { complex: [complex], routine: [sol] },
            ...(over.own ? { projectSettingsOverrides: { [projectId]: over.own } } : {}),
          },
          environment: {
            capabilities: {
              projectSettingsOverrides: true,
              projectTrackOverrides: over.partial !== false,
            },
          },
        },
      }) as never;
    const scope = (ids: EnvironmentId[]) =>
      ({
        kind: "project",
        group: {} as never,
        environmentId: null,
        label: "fleet",
        members: ids.map((environmentId) => ({ id: projectId, environmentId }) as never),
        environmentIds: ids,
      }) as never;
    const written = (plan: ReturnType<typeof planScopedSettingsPatch>, at = 0) =>
      (plan.serverWrites[at]?.patch as { projectSettingsOverrides: Record<string, unknown> })
        .projectSettingsOverrides[projectId];
    const daily = { modelLanes: { routine: [opus, sol] } as never };

    // The page sends the one lane it edited.
    expect(
      written(planScopedSettingsPatch(scope([laptop]), [machine(laptop, fable)], daily)),
    ).toEqual({ modelLanes: { routine: [opus, sol] } });
    // Two machines with different Complex orders: neither gets the other's.
    const both = planScopedSettingsPatch(
      scope([laptop, server]),
      [machine(laptop, fable), machine(server, astra)],
      daily,
    );
    expect(written(both, 0)).toEqual({ modelLanes: { routine: [opus, sol] } });
    expect(written(both, 1)).toEqual({ modelLanes: { routine: [opus, sol] } });
    // A member's own override keeps its other lane.
    expect(
      written(
        planScopedSettingsPatch(
          scope([laptop]),
          [machine(laptop, fable, { own: { modelLanes: { complex: [astra] } } })],
          daily,
        ),
      ),
    ).toEqual({ modelLanes: { complex: [astra], routine: [opus, sol] } });
    // "Use the built-in order" is a choice of its own: the empty list is stored.
    expect(
      written(
        planScopedSettingsPatch(scope([laptop]), [machine(laptop, fable)], {
          modelLanes: { complex: [] } as never,
        }),
      ),
    ).toEqual({ modelLanes: { complex: [] } });
    // One review field never freezes the others.
    expect(
      written(
        planScopedSettingsPatch(scope([laptop]), [machine(laptop, fable)], {
          adversarialReview: { tier: "frontier" },
        }),
      ),
    ).toEqual({ adversarialReview: { tier: "frontier" } });
    // An older server would fill a partial value with defaults: it gets the whole object.
    expect(
      written(
        planScopedSettingsPatch(
          scope([laptop]),
          [machine(laptop, fable, { partial: false })],
          daily,
        ),
      ),
    ).toEqual({ modelLanes: { complex: [fable], routine: [opus, sol] } });
    // A Complex list saved where a server cannot send complexEmpty (no
    // emptyComplexTrack) drops the project's own empty-by-choice flag, so a
    // later reset to [] is the built-in order again, not an empty Complex.
    const emptyOwn = machine(laptop, fable, {
      own: { modelLanes: { complex: [], complexEmpty: true } },
    });
    const listed = written(
      planScopedSettingsPatch(scope([laptop]), [emptyOwn], {
        modelLanes: { complex: [astra] } as never,
      }),
    );
    expect(listed).toEqual({ modelLanes: { complex: [astra] } });
    expect(
      written(
        planScopedSettingsPatch(
          scope([laptop]),
          [machine(laptop, fable, { own: listed as Record<string, unknown> })],
          { modelLanes: { complex: [] } as never },
        ),
      ),
    ).toEqual({ modelLanes: { complex: [] } });
  });

  it("stores only the advisor fields a project changed, and resets only the advisor", () => {
    const projectId = ProjectId.make("fleet");
    const laptop = EnvironmentId.make("laptop");
    const machine = (
      over: { advisor?: boolean; own?: Record<string, unknown>; settings?: object } = {},
    ) =>
      ({
        environmentId: laptop,
        label: "laptop",
        connection: { phase: "connected" },
        serverConfig: {
          settings: {
            ...DEFAULT_SERVER_SETTINGS,
            ...over.settings,
            projectSettingsOverrides: {
              [projectId]: { defaultAutoPull: false, ...over.own },
            },
          },
          environment: {
            capabilities: {
              projectSettingsOverrides: true,
              projectSettingsOverrideChanges: true,
              advisor: over.advisor !== false,
            },
          },
        },
      }) as never;
    const scope = {
      kind: "project",
      group: {} as never,
      environmentId: null,
      label: "fleet",
      members: [{ id: projectId, environmentId: laptop } as never],
      environmentIds: [laptop],
    } as never;
    // Each write names the project's change: what it sets and what it clears.
    const changeOf = (plan: { readonly serverWrites: readonly { readonly patch: unknown }[] }) =>
      (
        plan.serverWrites[0]?.patch as {
          projectSettingsOverrideChanges: Record<string, { set?: unknown; clear?: unknown }>;
        }
      ).projectSettingsOverrideChanges[projectId];
    const set = (plan: ReturnType<typeof planScopedSettingsPatch>) => changeOf(plan)?.set;

    // Turning it on stores the switch alone; every limit keeps following the machine.
    const enable = planScopedSettingsPatch(scope, [machine()], { advisor: { enabled: true } });
    expect(set(enable)).toEqual({ advisor: { enabled: true } });
    // A second field joins the project's own fields.
    expect(
      set(
        planScopedSettingsPatch(scope, [machine({ own: { advisor: { enabled: true } } })], {
          advisor: { maxConsultsPerRun: 5 },
        }),
      ),
    ).toEqual({ advisor: { enabled: true, maxConsultsPerRun: 5 } });
    // A server without the advisor gets the whole value, as other objects do.
    expect(
      set(
        planScopedSettingsPatch(scope, [machine({ advisor: false })], {
          advisor: { enabled: true },
        }),
      ),
    ).toEqual({ advisor: { ...DEFAULT_SERVER_SETTINGS.advisor, enabled: true } });

    // Inherited first, overridden once saved.
    const before = resolveScopedSettingsTargets(scope, [machine()]);
    expect(scopedSettingsSource(before, ["advisor"])).toBe("environment");
    const after = resolveScopedSettingsTargets(scope, [
      machine({
        own: { advisor: { enabled: true } },
        settings: { advisor: { ...DEFAULT_SERVER_SETTINGS.advisor, maxConsultsPerRun: 7 } },
      }),
    ]);
    expect(scopedSettingsSource(after, ["advisor"])).toBe("project");
    // Field-wise: the project's switch wins, the machine's limit still shows through.
    expect(after[0]?.settings.advisor).toMatchObject({ enabled: true, maxConsultsPerRun: 7 });

    // The reset clears the advisor override and leaves the project's other overrides.
    const reset = planScopedSettingsClear(
      scope,
      [machine({ own: { advisor: { enabled: true } } })],
      ["advisor"],
    );
    expect(changeOf(reset)).toEqual({ clear: ["advisor"] });
  });

  it("shows and resets one advisor field of a project override at a time", () => {
    const projectId = ProjectId.make("fleet");
    const laptop = EnvironmentId.make("laptop");
    const machine = (
      own: Record<string, unknown> | undefined,
      perKey = true,
      settings: object = {},
    ) =>
      ({
        environmentId: laptop,
        label: "laptop",
        connection: { phase: "connected" },
        serverConfig: {
          settings: {
            ...DEFAULT_SERVER_SETTINGS,
            ...settings,
            projectSettingsOverrides: {
              [projectId]: { defaultAutoPull: false, ...(own ? { advisor: own } : {}) },
            },
          },
          environment: {
            capabilities: {
              projectSettingsOverrides: true,
              projectSettingsOverrideChanges: perKey,
              advisor: true,
            },
          },
        },
      }) as never;
    const scope = {
      kind: "project",
      group: {} as never,
      environmentId: null,
      label: "fleet",
      members: [{ id: projectId, environmentId: laptop } as never],
      environmentIds: [laptop],
    } as never;
    // What the server holds after the plan: the field gone, nothing inherited written.
    const stored = (
      env: ReturnType<typeof machine>,
      plan: { readonly serverWrites: readonly { readonly patch: unknown }[] },
    ) => {
      const settings = (env as { serverConfig: { settings: ServerSettings } }).serverConfig
        .settings;
      return plan.serverWrites.reduce(
        (current, write) =>
          applyServerSettingsPatch(
            current,
            write.patch as Parameters<typeof applyServerSettingsPatch>[1],
          ),
        settings,
      ).projectSettingsOverrides[projectId];
    };

    // One field overridden: only that row reads "Overridden for this project".
    const one = resolveScopedSettingsTargets(scope, [machine({ maxConsultsPerRun: 5 })]);
    expect(scopedSettingFieldSource(one, "advisor", "maxConsultsPerRun")).toBe("project");
    for (const field of ["enabled", "model", "claudeBuiltIn", "briefTokenBudget"])
      expect(scopedSettingFieldSource(one, "advisor", field), field).toBe("environment");
    // A saved null (the default order) is the project's own value too.
    const nullModel = resolveScopedSettingsTargets(scope, [machine({ model: null })]);
    expect(scopedSettingFieldSource(nullModel, "advisor", "model")).toBe("project");
    // No override at all: every field is inherited.
    const none = resolveScopedSettingsTargets(scope, [machine(undefined)]);
    expect(scopedSettingFieldSource(none, "advisor", "enabled")).toBe("environment");

    // Resetting one of two overridden fields keeps the other, and writes no
    // inherited value for the field it removed.
    const two = machine({ enabled: true, maxConsultsPerRun: 5 }, true, {
      advisor: { ...DEFAULT_SERVER_SETTINGS.advisor, briefTokenBudget: 32_000 },
    });
    const resetOne = planScopedSettingFieldClear(scope, [two], "advisor", "maxConsultsPerRun");
    expect(resetOne.unavailableReason).toBeNull();
    expect(stored(two, resetOne)).toEqual({ defaultAutoPull: false, advisor: { enabled: true } });
    // The same on a server that only replaces whole entries.
    const twoOld = machine({ enabled: true, maxConsultsPerRun: 5 }, false);
    expect(
      stored(twoOld, planScopedSettingFieldClear(scope, [twoOld], "advisor", "maxConsultsPerRun")),
    ).toEqual({ defaultAutoPull: false, advisor: { enabled: true } });

    // Resetting the last field clears the key and keeps the project's other overrides.
    const last = machine({ enabled: true });
    const resetLast = planScopedSettingFieldClear(scope, [last], "advisor", "enabled");
    expect(stored(last, resetLast)).toEqual({ defaultAutoPull: false });

    // A field the override does not hold writes nothing and is not an error.
    const untouched = planScopedSettingFieldClear(scope, [last], "advisor", "briefTokenBudget");
    expect(untouched.serverWrites).toEqual([]);
    expect(untouched.unavailableReason).toBeNull();
    expect(projectOverrideFieldClearChange(undefined, "advisor", "enabled")).toBeNull();
    // Dropping Complex drops its empty-by-choice flag with it (1934).
    expect(
      projectOverrideFieldClearChange(
        { modelLanes: { complex: [], complexEmpty: true, routine: [] } } as never,
        "modelLanes",
        "complex",
      ),
    ).toEqual({ set: { modelLanes: { routine: [] } } });

    // Two machines, one overriding the field: the row reads mixed.
    const split = [
      { sources: { advisor: "project" }, overrides: { advisor: { enabled: true } } },
      { sources: { advisor: "environment" }, overrides: {} },
    ] as never;
    expect(scopedSettingFieldSource(split, "advisor", "enabled")).toBe("mixed");
    // Per-field mixed values: a differing limit does not mark the switch mixed.
    const targets = [
      { settings: { advisor: { ...DEFAULT_SERVER_SETTINGS.advisor, maxConsultsPerRun: 5 } } },
      { settings: { advisor: DEFAULT_SERVER_SETTINGS.advisor } },
    ] as never;
    expect(scopedSettingFieldMixed(targets, "advisor", "maxConsultsPerRun")).toBe(true);
    expect(scopedSettingFieldMixed(targets, "advisor", "enabled")).toBe(false);
  });

  it("keeps the other advisor fields when a machine saves one", () => {
    const model = { instanceId: "codex", model: "gpt-6.1-sol" };
    const saved = {
      ...DEFAULT_SERVER_SETTINGS,
      advisor: { ...DEFAULT_SERVER_SETTINGS.advisor, enabled: true, model },
    } as ServerSettings;
    const m4 = environment("M4", { settings: saved });
    const plan = planScopedSettingsPatch(resolveSettingsScope({}, [], [m4]), [m4], {
      advisor: { maxConsultsPerRun: 5 },
    });
    expect(plan.serverWrites[0]?.patch).toEqual({ advisor: { maxConsultsPerRun: 5 } });
    const after = applyServerSettingsPatch(saved, plan.serverWrites[0]!.patch);
    expect(after.advisor).toMatchObject({ enabled: true, model, maxConsultsPerRun: 5 });
    // The way back to the default order clears the saved model.
    expect(applyServerSettingsPatch(after, { advisor: { model: null } }).advisor.model).toBeNull();
  });

  it("completes a one-lane save from each machine's own lanes at machine scope", () => {
    const sol = { instanceId: "codex", model: "gpt-6.1-sol" };
    const settingsWith = (complex: string) => ({
      ...DEFAULT_SERVER_SETTINGS,
      modelLanes: { complex: [{ instanceId: "codex", model: complex }], routine: [] },
    });
    const m4 = environment("M4", { settings: settingsWith("m4-complex") as never });
    const m1 = environment("M1", { settings: settingsWith("m1-complex") as never });
    const plan = planScopedSettingsPatch(resolveSettingsScope({}, [], [m4, m1]), [m4, m1], {
      modelLanes: { routine: [sol] } as never,
    });
    expect(
      plan.serverWrites.map((write) => (write.patch as { modelLanes?: unknown }).modelLanes),
    ).toEqual([
      { complex: [{ instanceId: "codex", model: "m4-complex" }], routine: [sol] },
      { complex: [{ instanceId: "codex", model: "m1-complex" }], routine: [sol] },
    ]);
  });
});

describe("project override edits and undo", () => {
  const project = ProjectId.make("p1");
  const m4 = environment("M4", {
    projectOverrides: true,
    overrideChanges: true,
    settings: { projectSettingsOverrides: { [project]: { defaultRuntimeMode: "full-access" } } },
  });
  const storm = environment("Ministorm", {
    projectOverrides: true,
    overrideChanges: true,
    settings: {
      projectSettingsOverrides: { [project]: { defaultRuntimeMode: "auto-accept-edits" } },
    },
  });
  const offline = environment("M1", { connected: false, projectOverrides: true });

  it("restores each machine's own previous value", () => {
    const edits = undoProjectOverrideEdits("defaultRuntimeMode", [
      { environmentId: m4.environmentId, projectId: project, rawValue: "full-access" },
      { environmentId: storm.environmentId, projectId: project, rawValue: "auto-accept-edits" },
    ]);
    const plan = planProjectOverrideEdits([m4, storm], edits);
    expect(plan.unavailableReason).toBeNull();
    expect(plan.serverWrites.map((write) => write.patch)).toEqual([
      {
        projectSettingsOverrideChanges: {
          [project]: { set: { defaultRuntimeMode: "full-access" } },
        },
      },
      {
        projectSettingsOverrideChanges: {
          [project]: { set: { defaultRuntimeMode: "auto-accept-edits" } },
        },
      },
    ]);
  });

  it("clears a key that had no override before", () => {
    const [edit] = undoProjectOverrideEdits("threadFinishAction", [
      { environmentId: m4.environmentId, projectId: project, rawValue: undefined },
    ]);
    expect(edit).toEqual({
      environmentId: m4.environmentId,
      projectId: project,
      clear: ["threadFinishAction"],
    });
  });

  it("sets a new value on every machine of a line and skips offline ones", () => {
    const plan = planProjectOverrideEdits(
      [m4, storm, offline],
      [m4, storm, offline].map((environment) => ({
        environmentId: environment.environmentId,
        projectId: project,
        set: { defaultRuntimeMode: "approval-required" as const },
      })),
    );
    expect(plan.serverWrites.map((write) => write.environmentId)).toEqual([
      m4.environmentId,
      storm.environmentId,
    ]);
  });

  it("undo covers only the machines that saved", () => {
    const plan = planProjectOverrideEdits(
      [m4, storm],
      [m4, storm].map((environment) => ({
        environmentId: environment.environmentId,
        projectId: project,
        clear: ["defaultRuntimeMode" as const],
      })),
    );
    const restricted = restrictPlanToEnvironments(plan, new Set([storm.environmentId]));
    expect(restricted.serverWrites.map((write) => write.environmentId)).toEqual([
      storm.environmentId,
    ]);
  });
});
