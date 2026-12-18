import type {
  EnvironmentId,
  ProjectId,
  ProjectScopedServerSettingKey,
  ServerSettings,
} from "@specweave-studio/contracts";
import {
  complexFallsBackToDaily,
  isComplexTrackEmpty,
  PROJECT_SCOPED_SERVER_SETTING_KEYS,
} from "@specweave-studio/contracts";
import * as Equal from "effect/Equal";

import { formatSettingValueFor } from "./settingValueLabels";

/** The setting's name and the Settings page that holds its value for every other project. */
export const PROJECT_OVERRIDE_LABELS: Readonly<
  Record<ProjectScopedServerSettingKey, { readonly label: string; readonly page: string }>
> = {
  agentInstructions: { label: "Agent instructions", page: "Instructions" },
  claudeWorkflowMode: { label: "Claude workflow mode", page: "Instructions" },
  responseStyle: { label: "Response style", page: "Instructions" },
  worktreeCleanup: { label: "Worktree cleanup", page: "Storage" },
  worktreeLocationMode: { label: "Worktree storage", page: "Storage" },
  worktreesDirectory: { label: "Custom worktree folder", page: "Storage" },
  defaultModelSelection: { label: "Model for new threads", page: "Models" },
  threadModelMode: { label: "New threads use", page: "Models" },
  defaultModelProviders: { label: "Providers for the recommended model", page: "Models" },
  defaultRuntimeMode: { label: "Permissions for new threads", page: "General" },
  defaultThreadEnvMode: { label: "Workspace for new threads", page: "General" },
  newWorktreesStartFromOrigin: { label: "New worktrees start from origin", page: "General" },
  worktreeSubmodules: { label: "Worktree submodules", page: "General" },
  defaultAutoPull: { label: "Pull before new threads", page: "General" },
  defaultProjectScripts: { label: "Project actions", page: "General" },
  enableAgentBrowserAccess: { label: "Agent browser access", page: "General" },
  agentBrowserProfileId: { label: "Browser profile for agents", page: "General" },
  enableAgentDeviceAccess: { label: "Agent device access", page: "General" },
  textGenerationModelSelection: { label: "Text generation model", page: "Defaults" },
  sourceControlWriterModelSelection: { label: "Writer model", page: "Source Control" },
  sourceControlWritingStyle: { label: "Writing style", page: "Source Control" },
  removeAgentCreditsOnMerge: { label: "Remove agent credits on merge", page: "Source Control" },
  branchNamingMode: { label: "Branch naming", page: "Source Control" },
  branchNamePrefix: { label: "Branch name prefix", page: "Source Control" },
  branchNameInstructions: { label: "Branch name instructions", page: "Source Control" },
  pullRequestMergeMethod: { label: "Merge method", page: "Source Control" },
  threadFinishAction: { label: "When a thread finishes", page: "Source Control" },
  sidebarAutoSettleOnMerge: { label: "Resolve threads on merge", page: "General" },
  sidebarAutoSettleAfterDays: { label: "Resolve idle threads", page: "General" },
  continueThreadsAfterServerUpdate: { label: "Continue after restart", page: "General" },
  responseStreamingMode: { label: "Response streaming", page: "General" },
  providerLimitAction: { label: "When a limit hits", page: "Models" },
  providerLimitFallbackModelSelection: { label: "Fallback model", page: "Models" },
  providerLimitFallbackModels: { label: "Fallback order", page: "Models" },
  providerLimitFallbackListOnly: { label: "Only the fallback order", page: "Models" },
  providerLimitExcludedModels: { label: "Excluded fallback models", page: "Models" },
  providerLimitSwitchAtPercent: { label: "Switch before the limit", page: "Models" },
  providerLimitWaitUnderMinutes: { label: "Wait when reset is under", page: "Models" },
  providerLimitRedeemResets: { label: "Redeem resets", page: "Models" },
  autoApproveSubscriptionChange: { label: "Approve subscription changes", page: "Models" },
  providerLimitSpendCredits: { label: "Spend credits", page: "Models" },
  providerLimitUseApiCredits: { label: "Use API credits", page: "Models" },
  providerLimitMachineTargets: { label: "Other machines", page: "Models" },
  providerLimitTargetOrder: { label: "Try first", page: "Models" },
  providerLimitUnknownUsageEligible: {
    label: "Use machines with unknown usage",
    page: "Models",
  },
  taskRouting: { label: "Auto model routing", page: "Providers" },
  modelLanes: { label: "Model tiers", page: "Models" },
  modelTiers: { label: "Regular and frontier models", page: "Providers" },
  adversarialReview: { label: "Adversarial review", page: "Models" },
  advisor: { label: "Advisor", page: "Models" },
  learnedModelPreferences: { label: "Learned model preferences", page: "Providers" },
  keepActiveThreadsPerProject: { label: "Keep active chats per project", page: "Storage" },
  skillInstallScope: { label: "Where new skills install", page: "Skills" },
};

/**
 * The parts of a key a project overrides field by field, listed one per row
 * with the names Project settings > Models uses (1733). A field of these keys
 * that is not listed here has no row.
 */
export const PROJECT_OVERRIDE_PARTS: Partial<
  Record<
    ProjectScopedServerSettingKey,
    readonly { readonly field: string; readonly label: string }[]
  >
> = {
  modelLanes: [
    { field: "routine", label: "Daily track" },
    { field: "complex", label: "Complex track" },
    { field: "complexFallsBackToDaily", label: "Use Daily when Complex has no model" },
  ],
  adversarialReview: [
    { field: "reviewers", label: "Reviewer order" },
    { field: "autoOnFeatureComplete", label: "Automatic review" },
    { field: "tier", label: "Review depth" },
  ],
};

const REVIEW_DEPTH: Readonly<Record<string, string>> = {
  regular: "Regular model",
  frontier: "Frontier model",
};

/**
 * One part's value as people read it: model names in order, On or Off, the
 * depth's name. `emptyByChoice`: the list is a Complex track saved with no models.
 */
export function formatOverridePartValue(value: unknown, emptyByChoice = false): string {
  if (Array.isArray(value) && value.length === 0 && emptyByChoice) return "No models";
  if (Array.isArray(value))
    return value.length === 0
      ? "Built-in order"
      : value
          .map((item) =>
            typeof item === "object" && item !== null && "model" in item
              ? String(item.model)
              : String(item),
          )
          .join(" → ");
  if (typeof value === "boolean") return value ? "On" : "Off";
  return typeof value === "string" ? (REVIEW_DEPTH[value] ?? value) : "Not set";
}

export interface ProjectOverrideMachine {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly projectId: ProjectId;
  /** The stored override, kept raw for undo and edit. */
  readonly rawValue: unknown;
  /** For a part row: the whole stored value of its key, which Undo puts back. */
  readonly rawKeyValue?: unknown;
}

/** Machines that share the same project value and the same app value. */
export interface ProjectOverrideLine {
  readonly machines: readonly ProjectOverrideMachine[];
  readonly rawValue: unknown;
  readonly rawAppValue: unknown;
  readonly value: string;
  readonly appValue: string;
  readonly sameAsApp: boolean;
}

/** One setting this project overrides, with its machines grouped by value. */
export interface ProjectOverrideGroup {
  /** Unique per row: the key, or `key.field` for one part of a key. */
  readonly id: string;
  readonly key: ProjectScopedServerSettingKey;
  /** Set when the row is one part of a key that is overridden field by field. */
  readonly field?: string;
  readonly label: string;
  readonly page: string;
  readonly lines: readonly ProjectOverrideLine[];
}

interface OverrideEnvironment {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly serverConfig: { readonly settings: ServerSettings } | null;
}

/** Names list items such as provider instance IDs, per machine. */
export type OverrideValueNamer = (environmentId: EnvironmentId, item: string) => string | undefined;

/**
 * Every value one project sets for itself, one group per setting in the app's
 * key order. Machines with the same project and app values share a line.
 * Only real overrides are listed; a project that follows the app settings has none.
 */
export function groupProjectSettingOverrides(
  checkouts: readonly { readonly environmentId: EnvironmentId; readonly id: ProjectId }[],
  environments: readonly OverrideEnvironment[],
  name?: OverrideValueNamer,
): ProjectOverrideGroup[] {
  const groups: ProjectOverrideGroup[] = [];
  for (const key of PROJECT_SCOPED_SERVER_SETTING_KEYS) {
    const parts = PROJECT_OVERRIDE_PARTS[key];
    for (const part of parts ?? [undefined]) {
      const lines: Array<
        ProjectOverrideLine & {
          machines: ProjectOverrideMachine[];
          emptied: boolean;
          appEmptied: boolean;
        }
      > = [];
      const read = (value: unknown) =>
        part === undefined
          ? value
          : (value as Record<string, unknown> | null | undefined)?.[part.field];
      // A Complex list saved empty by choice reads "No models", not the built-in order (1934).
      const emptied = (value: unknown) =>
        part?.field === "complex" && isComplexTrackEmpty(value as never);
      for (const checkout of checkouts) {
        const environment = environments.find(
          (candidate) => candidate.environmentId === checkout.environmentId,
        );
        const settings = environment?.serverConfig?.settings;
        const entry = settings?.projectSettingsOverrides[checkout.id];
        if (!environment || !settings || !entry || !Object.hasOwn(entry, key)) continue;
        const rawValue = read(entry[key]);
        if (part !== undefined && rawValue === undefined) continue;
        // The machine's Daily switch is on unless it saved it off.
        const rawAppValue =
          part?.field === "complexFallsBackToDaily"
            ? complexFallsBackToDaily(settings[key] as never)
            : read(settings[key]);
        const machine = {
          environmentId: checkout.environmentId,
          environmentLabel: environment.label,
          projectId: checkout.id,
          rawValue,
          ...(part === undefined ? {} : { rawKeyValue: entry[key] as unknown }),
        };
        const own = emptied(entry[key]);
        const app = emptied(settings[key]);
        const line = lines.find(
          (candidate) =>
            Equal.equals(candidate.rawValue, rawValue) &&
            Equal.equals(candidate.rawAppValue, rawAppValue) &&
            candidate.emptied === own &&
            candidate.appEmptied === app,
        );
        if (line) {
          line.machines.push(machine);
          continue;
        }
        const namer = name ? (item: string) => name(checkout.environmentId, item) : undefined;
        lines.push({
          machines: [machine],
          rawValue,
          rawAppValue,
          value:
            part === undefined
              ? formatSettingValueFor(key, rawValue, namer)
              : formatOverridePartValue(rawValue, own),
          appValue:
            part === undefined
              ? formatSettingValueFor(key, rawAppValue, namer)
              : formatOverridePartValue(rawAppValue, app),
          sameAsApp: Equal.equals(rawValue, rawAppValue) && own === app,
          emptied: own,
          appEmptied: app,
        });
      }
      if (lines.length === 0) continue;
      const shown = lines.map(({ emptied: _own, appEmptied: _app, ...line }) => line);
      groups.push(
        part === undefined
          ? { id: key, key, ...PROJECT_OVERRIDE_LABELS[key], lines: shown }
          : {
              id: `${key}.${part.field}`,
              key,
              field: part.field,
              label: part.label,
              page: PROJECT_OVERRIDE_LABELS[key].page,
              lines: shown,
            },
      );
    }
  }
  return groups;
}
