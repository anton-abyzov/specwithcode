import { parseManifest } from "./manifest.ts";
import {
  type LiveConnection,
  type LiveProject,
  type LiveRoutine,
  type LiveWorkspaceSnapshot,
} from "./model.ts";
import { type PlanChecks } from "./plan.ts";

export const ROOT = "/work/shop";

export const location = {
  root: ROOT,
  resolve: (root: string, folder: string) =>
    folder.startsWith("/") ? folder : folder === "." ? root : `${root}/${folder}`,
};

export const desiredOf = (text: string) => {
  const result = parseManifest(text, location);
  if (!result.ok) {
    throw new Error(result.issues.map((issue) => `${issue.path}: ${issue.message}`).join("\n"));
  }
  return result.workspace;
};

export const liveRoutine = (overrides: Partial<LiveRoutine> = {}): LiveRoutine => ({
  id: "routine-1",
  name: "Disk watch",
  prompt: "Check the disk",
  enabled: true,
  trigger: { type: "interval", everyMs: 1_800_000 },
  check: null,
  brief: null,
  model: null,
  signatureSecretSet: false,
  ownThread: true,
  ...overrides,
});

export const liveConnection = (overrides: Partial<LiveConnection> = {}): LiveConnection => ({
  id: "github",
  name: "github",
  command: "npx",
  args: ["-y", "server-github"],
  envKeys: ["GITHUB_TOKEN"],
  allowedTools: [],
  revision: 3,
  status: "ready",
  tools: ["search_issues", "create_issue"],
  ...overrides,
});

export const liveProject = (overrides: Partial<LiveProject> = {}): LiveProject => ({
  id: "project-1",
  name: "Shop",
  folder: ROOT,
  worktrees: true,
  tracks: {},
  routines: [],
  connections: [],
  skills: [],
  ...overrides,
});

export const liveOf = (overrides: Partial<LiveWorkspaceSnapshot> = {}): LiveWorkspaceSnapshot => ({
  environmentId: "env-1",
  tracks: { daily: [], complex: [], review: [] },
  skillInstallScope: "project",
  projects: [],
  providers: ["codex", "claudeAgent", "gemini"],
  providerDrivers: { codex: "codex", claudeAgent: "claudeAgent", gemini: "gemini" },
  webhooksReachable: true,
  ...overrides,
});

export const checksOf = (overrides: Partial<PlanChecks> = {}): PlanChecks => ({
  secretAvailable: () => true,
  folderExists: () => true,
  now: Date.parse("2026-12-04T12:00:00Z"),
  ...overrides,
});
