import { describe, expect, it } from "vite-plus/test";
import { DEFAULT_PROJECT_WORKSPACE_SETTINGS } from "@specweave-studio/contracts";
import { provider } from "../studio/fixtures.ts";
import {
  isProjectModelSelectionCompatible,
  projectCompatibleProviders,
  projectNeedsAdditionalDirectoryGrants,
} from "./ProjectProviderCompatibility.ts";

const providers = [
  provider("copilot", "acpRegistry"),
  provider("codex", "codex"),
  provider("claude", "claudeAgent"),
  provider("muse", "muse"),
  provider("antigravity", "antigravity"),
];
const project = {
  workspaceRoot: "/project",
  workspaceSettings: {
    ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
    environment: { additionalFolders: ["/approved"], repositories: [] },
  },
};

describe("project provider folder compatibility", () => {
  it("retains installed full-access ACP and filters every restricted policy", () => {
    const full = { runtimeMode: "full-access", interactionMode: "default" };
    expect(projectCompatibleProviders({ project, providers, runtimePolicy: full })).toEqual(
      providers,
    );
    for (const runtimePolicy of [
      { ...full, runtimeMode: "approval-required" },
      { ...full, interactionMode: "plan" },
      { ...full, approvalPolicy: "on-request" },
      { ...full, sandboxPolicy: { type: "readOnly" } },
    ])
      expect(projectCompatibleProviders({ project, providers, runtimePolicy })).toEqual([
        providers[1],
        providers[2],
        providers[3],
      ]);
    // The dispatch boundary refuses Codex under an external sandbox as well.
    expect(
      projectCompatibleProviders({
        project,
        providers,
        runtimePolicy: { ...full, sandboxPolicy: { type: "externalSandbox" } },
      }),
    ).toEqual([providers[2], providers[3]]);
    expect(
      projectCompatibleProviders({
        project,
        runtimePolicy: full,
        providers: [
          { ...providers[0]!, supportedRuntimeModes: ["approval-required"] },
          { ...providers[4]!, supportedRuntimeModes: ["approval-required"] },
          providers[1]!,
        ],
      }),
    ).toEqual([providers[1]]);
  });
  it("filters automatic routes while leaving provider readiness and usage data intact", () => {
    const compatible = projectCompatibleProviders({ project, providers });
    expect(compatible).toEqual([providers[1], providers[2], providers[3]]);
    expect(compatible[0]).toBe(providers[1]);
    expect(
      isProjectModelSelectionCompatible({
        project,
        providers,
        selection: { instanceId: providers[0]!.instanceId, model: "opus" },
      }),
    ).toBe(false);
    expect(
      isProjectModelSelectionCompatible({
        project,
        providers: [],
        selection: { instanceId: providers[1]!.instanceId, model: "model" },
      }),
    ).toBe(false);
  });

  it("preserves empty legacy environments even when a thread uses another checkout", () => {
    const legacy = { ...project, workspaceSettings: DEFAULT_PROJECT_WORKSPACE_SETTINGS };
    expect(projectNeedsAdditionalDirectoryGrants(legacy, "/worktree")).toBe(false);
    expect(projectCompatibleProviders({ project: legacy, cwd: "/worktree", providers })).toBe(
      providers,
    );
    expect(projectCompatibleProviders({ project: undefined, providers })).toBe(providers);
  });

  it("requires the project root beside a worktree only for a configured environment", () => {
    const configured = {
      ...project,
      workspaceSettings: {
        ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
        environment: {
          additionalFolders: [],
          repositories: [
            { id: "code", url: "https://github.com/example/code", localPath: "/project/code" },
          ],
        },
      },
    };
    expect(projectCompatibleProviders({ project: configured, cwd: "/project", providers })).toBe(
      providers,
    );
    expect(
      projectCompatibleProviders({ project: configured, cwd: "/worktree", providers }),
    ).toEqual([providers[1], providers[2], providers[3]]);
  });

  it("allows an explicit full-access Antigravity choice without relaxing narrow personal fallback", () => {
    const personal = {
      ...project,
      workspaceSettings: {
        ...project.workspaceSettings,
        kind: "personal" as const,
        narrowConversations: true,
      },
    };
    const selection = { instanceId: providers[4]!.instanceId, model: "gemini-4-neon" };
    const full = { runtimeMode: "full-access", interactionMode: "default" };
    const input = { project: personal, providers, selection, runtimePolicy: full };
    expect(isProjectModelSelectionCompatible(input)).toBe(true);
    expect(projectCompatibleProviders(input)).toEqual([providers[2]]);
    expect(projectCompatibleProviders({ ...input, worker: true })).toContain(providers[4]);
    for (const runtimePolicy of [
      { ...full, interactionMode: "plan" },
      { ...full, runtimeMode: "auto" },
    ]) {
      expect(isProjectModelSelectionCompatible({ ...input, runtimePolicy })).toBe(false);
      expect(projectCompatibleProviders({ ...input, runtimePolicy, worker: true })).not.toContain(
        providers[4],
      );
    }
  });

  // In a narrow personal project, automatic picks for conversations stay on
  // providers that enforce the no-shell mode (1687 AC-05, round 7).
  it("keeps a narrow project's automatic picks on enforcing providers only", () => {
    const narrow = {
      workspaceRoot: "/percy",
      workspaceSettings: {
        ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
        kind: "personal" as const,
        narrowConversations: true,
      },
    };
    expect(projectCompatibleProviders({ project: narrow, providers })).toEqual([providers[2]]);
    // A delegate worker, advisor or reviewer keeps every provider.
    expect(projectCompatibleProviders({ project: narrow, providers, worker: true })).toBe(
      providers,
    );
    // An explicitly saved selection is the person's choice and stays valid.
    expect(
      isProjectModelSelectionCompatible({
        project: narrow,
        providers,
        selection: { instanceId: providers[1]!.instanceId, model: "model" },
      }),
    ).toBe(true);
    // Narrow mode off, or a non-personal project, filters nothing.
    const wide = {
      ...narrow,
      workspaceSettings: { ...narrow.workspaceSettings, narrowConversations: false },
    };
    expect(projectCompatibleProviders({ project: wide, providers })).toBe(providers);
  });
});
