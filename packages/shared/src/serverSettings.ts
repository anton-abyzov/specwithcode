import {
  isComplexTrackEmpty,
  isProviderDriverKind,
  isProviderAvailable,
  resolveProviderInstanceEnabled,
  isProviderTextGenerationCapable,
  PROJECT_SCOPED_SERVER_SETTING_KEYS,
  type ModelSelection,
  type ProjectId,
  type ProjectScopedServerSettingKey,
  type ProjectSettingsOverrideChange,
  type ProjectSettingsOverrides,
  type ProviderDriverKind,
  type ServerProvider,
  ServerSettings,
  type ServerSettingsPatch,
} from "@specweave-studio/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  applySharedModelSetupPatch,
  blockedSetupKeys,
  followedSetupValues,
} from "./sharedModelSetupPatch.ts";
import { deepMerge } from "./Struct.ts";
import { fromLenientJson } from "./schemaJson.ts";
import { createModelSelection } from "./model.ts";
import { mergeMachineNicknames } from "./machineNicknames.ts";
import {
  getBackgroundActivityBaseProfile,
  normalizeBackgroundActivitySettings,
  normalizeServerBackgroundActivitySettings,
  resolveBackgroundActivitySettings,
} from "./backgroundActivitySettings.ts";

const ServerSettingsJson = fromLenientJson(ServerSettings);
const decodeServerSettingsJson = Schema.decodeUnknownOption(ServerSettingsJson);

/** @deprecated Read `resolveProjectSettings(...).settings.enableAgentBrowserAccess`. */
export function resolveProjectAgentBrowserAccess(
  settings: Pick<
    ServerSettings,
    "enableAgentBrowserAccess" | "projectAgentBrowserAccessOverrides" | "projectSettingsOverrides"
  >,
  projectId: ProjectId,
): boolean {
  return (
    settings.projectSettingsOverrides[projectId]?.enableAgentBrowserAccess ??
    settings.projectAgentBrowserAccessOverrides[projectId] ??
    settings.enableAgentBrowserAccess
  );
}

/** @deprecated Read `resolveProjectSettings(...).settings.defaultAutoPull`. */
export function resolveProjectAutoPull(
  settings: Pick<
    ServerSettings,
    "defaultAutoPull" | "projectAutoPullOverrides" | "projectSettingsOverrides"
  >,
  projectId: ProjectId,
  legacyAutoPull: boolean | undefined,
): boolean {
  // Existing opt-ins stay enabled until explicitly overridden or reset.
  return (
    settings.projectSettingsOverrides[projectId]?.defaultAutoPull ??
    settings.projectAutoPullOverrides[projectId] ??
    (legacyAutoPull === true || settings.defaultAutoPull)
  );
}

type LegacyProviderSettings = ServerSettings["providers"][keyof ServerSettings["providers"]];

const getLegacyProviderSettings = (
  settings: ServerSettings,
  provider: ProviderDriverKind,
): LegacyProviderSettings | undefined =>
  (settings.providers as Record<string, LegacyProviderSettings | undefined>)[provider];

export function isModelSelectionProviderEnabled(
  settings: ServerSettings,
  selection: ModelSelection,
): boolean {
  const instanceConfig = settings.providerInstances[selection.instanceId];
  if (instanceConfig !== undefined) {
    return resolveProviderInstanceEnabled(instanceConfig);
  }

  return (
    isProviderDriverKind(selection.instanceId) &&
    getLegacyProviderSettings(settings, selection.instanceId)?.enabled === true
  );
}

export function resolveSourceControlWriterModelSelection(
  settings: ServerSettings,
  providers?: ReadonlyArray<ServerProvider>,
): ModelSelection {
  const selection = settings.sourceControlWriterModelSelection;
  if (!selection || !isModelSelectionProviderEnabled(settings, selection)) {
    return settings.textGenerationModelSelection;
  }
  if (providers === undefined) {
    return selection;
  }

  const provider = providers.find((candidate) => candidate.instanceId === selection.instanceId);
  return provider?.enabled === true &&
    isProviderAvailable(provider) &&
    isProviderTextGenerationCapable(provider)
    ? selection
    : settings.textGenerationModelSelection;
}

export interface PersistedServerObservabilitySettings {
  readonly otlpTracesUrl: string | undefined;
  readonly otlpMetricsUrl: string | undefined;
  readonly otlpLogsUrl: string | undefined;
}

function normalizePersistedServerSettingString(
  value: string | null | undefined,
): string | undefined {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

function extractPersistedServerObservabilitySettings(input: {
  readonly observability?: {
    readonly otlpTracesUrl?: string;
    readonly otlpMetricsUrl?: string;
    readonly otlpLogsUrl?: string;
  };
}): PersistedServerObservabilitySettings {
  return {
    otlpTracesUrl: normalizePersistedServerSettingString(input.observability?.otlpTracesUrl),
    otlpMetricsUrl: normalizePersistedServerSettingString(input.observability?.otlpMetricsUrl),
    otlpLogsUrl: normalizePersistedServerSettingString(input.observability?.otlpLogsUrl),
  };
}

export function parsePersistedServerObservabilitySettings(
  raw: string,
): PersistedServerObservabilitySettings {
  const decoded = decodeServerSettingsJson(raw);
  if (Option.isSome(decoded)) {
    return extractPersistedServerObservabilitySettings(decoded.value);
  }
  return { otlpTracesUrl: undefined, otlpMetricsUrl: undefined, otlpLogsUrl: undefined };
}

function shouldReplaceTextGenerationModelSelection(
  patch: ServerSettingsPatch["textGenerationModelSelection"] | undefined,
): boolean {
  return Boolean(patch && (patch.instanceId !== undefined || patch.model !== undefined));
}

function mergeModelSelectionOptionsById(input: {
  current: ReadonlyArray<{ readonly id: string; readonly value: string | boolean }> | undefined;
  patch: ReadonlyArray<{ readonly id: string; readonly value: string | boolean }> | undefined;
}): Array<{ id: string; value: string | boolean }> | undefined {
  if (input.patch === undefined) {
    return input.current ? [...input.current] : undefined;
  }
  if (input.patch.length === 0) {
    return undefined;
  }

  const merged = new Map((input.current ?? []).map((selection) => [selection.id, selection.value]));
  for (const selection of input.patch) {
    merged.set(selection.id, selection.value);
  }
  return [...merged.entries()].map(([id, value]) => ({ id, value }));
}

/** Upsert each patched entry; `null` removes it. Entries the patch omits are untouched. */
function mergeSettingsEntries<Value>(
  current: Readonly<Record<string, Value>>,
  patch: Readonly<Record<string, Value | null>>,
): Record<string, Value> {
  const next = new Map(Object.entries(current));
  for (const [id, config] of Object.entries(patch)) {
    if (config === null) {
      next.delete(id);
    } else {
      next.set(id, config);
    }
  }
  return Object.fromEntries(next);
}

/**
 * `entry` after `change`: cleared keys inherit again, then set keys take
 * their new value. `null` when nothing is left overridden.
 */
export function applyProjectSettingsOverrideChange(
  entry: ProjectSettingsOverrides | undefined,
  change: ProjectSettingsOverrideChange,
): ProjectSettingsOverrides | null {
  const next: Record<string, unknown> = { ...entry };
  for (const key of change.clear ?? []) delete next[key];
  for (const [key, value] of Object.entries(change.set ?? {})) {
    if (value !== undefined) next[key] = value;
  }
  return Object.keys(next).length === 0 ? null : (next as ProjectSettingsOverrides);
}

/** Entry replacements first, then per-key changes against that result; empty entries are dropped. */
function mergeProjectSettingsOverrides(
  current: ServerSettings["projectSettingsOverrides"],
  entries: ServerSettingsPatch["projectSettingsOverrides"],
  changes: ServerSettingsPatch["projectSettingsOverrideChanges"],
): ServerSettings["projectSettingsOverrides"] {
  const next = new Map<string, ProjectSettingsOverrides>(
    Object.entries(entries === undefined ? current : mergeSettingsEntries(current, entries)),
  );
  for (const [projectId, change] of Object.entries(changes ?? {})) {
    const entry = applyProjectSettingsOverrideChange(next.get(projectId), change);
    if (entry === null) next.delete(projectId);
    else next.set(projectId, entry);
  }
  return Object.fromEntries(
    [...next].filter(([, entry]) => Object.keys(entry).length > 0),
  ) as ServerSettings["projectSettingsOverrides"];
}

/**
 * Derived views of `projectSettingsOverrides` for clients that still read
 * the legacy per-key maps. Recomputed on every patch and load so they
 * cannot drift from the generic record.
 */
export function deriveLegacyProjectOverrides(
  settings: Pick<ServerSettings, "projectSettingsOverrides">,
): Pick<
  ServerSettings,
  "projectAgentBrowserAccessOverrides" | "projectAutoPullOverrides" | "projectScriptOverrides"
> {
  const projectAgentBrowserAccessOverrides: Record<string, boolean> = {};
  const projectAutoPullOverrides: Record<string, boolean> = {};
  const projectScriptOverrides: Record<string, ServerSettings["defaultProjectScripts"] | null> = {};
  for (const [projectId, entry] of Object.entries(settings.projectSettingsOverrides)) {
    if (entry.enableAgentBrowserAccess !== undefined) {
      projectAgentBrowserAccessOverrides[projectId] = entry.enableAgentBrowserAccess;
    }
    if (entry.defaultAutoPull !== undefined) {
      projectAutoPullOverrides[projectId] = entry.defaultAutoPull;
    }
    if (entry.defaultProjectScripts !== undefined) {
      projectScriptOverrides[projectId] = entry.defaultProjectScripts;
    }
  }
  return { projectAgentBrowserAccessOverrides, projectAutoPullOverrides, projectScriptOverrides };
}

function sameSettingValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (typeof left !== "object" || typeof right !== "object" || left === null || right === null) {
    return false;
  }
  if (Array.isArray(left) !== Array.isArray(right)) return false;
  const leftKeys = Object.keys(left).filter(
    (key) => (left as Record<string, unknown>)[key] !== undefined,
  );
  const rightKeys = Object.keys(right).filter(
    (key) => (right as Record<string, unknown>)[key] !== undefined,
  );
  return (
    leftKeys.length === rightKeys.length &&
    leftKeys.every((key) =>
      sameSettingValue(
        (left as Record<string, unknown>)[key],
        (right as Record<string, unknown>)[key],
      ),
    )
  );
}

/**
 * One-time cleanup when app and agent settings became global. Per key:
 * an override equal to the app value is dropped; a value every live project
 * overrides identically becomes the app value; anything else stays a
 * per-project override, so no project changes behavior.
 */
export function simplifyProjectSettingsOverrides(
  settings: ServerSettings,
  liveProjectIds: ReadonlyArray<string>,
): ServerSettings {
  if (settings.projectSettingsSimplified) return settings;
  const entries: Record<string, Record<string, unknown>> = Object.fromEntries(
    Object.entries(settings.projectSettingsOverrides).map(([id, entry]) => [id, { ...entry }]),
  );
  const next: Record<string, unknown> = { ...settings };
  const live = new Set(liveProjectIds);
  for (const key of PROJECT_SCOPED_SERVER_SETTING_KEYS) {
    // Deliberately explicit per project since 1653: never dropped as redundant
    // nor promoted to the machine tier, or a later default flip would move
    // projects between tracks and one model.
    if (key === "threadModelMode") continue;
    const owners = Object.keys(entries).filter((id) => Object.hasOwn(entries[id]!, key));
    if (owners.length === 0) continue;
    const first = entries[owners[0]!]![key];
    const unanimous =
      live.size > 0 &&
      [...live].every(
        (id) =>
          entries[id] !== undefined &&
          Object.hasOwn(entries[id], key) &&
          sameSettingValue(entries[id][key], first),
      );
    if (unanimous) next[key] = first;
    for (const id of owners) {
      if (sameSettingValue(entries[id]![key], next[key])) delete entries[id]![key];
    }
  }
  const projectSettingsOverrides = Object.fromEntries(
    Object.entries(entries).filter(([, entry]) => Object.keys(entry).length > 0),
  ) as ServerSettings["projectSettingsOverrides"];
  return {
    ...(next as unknown as ServerSettings),
    projectSettingsOverrides,
    projectSettingsSimplified: true,
    ...deriveLegacyProjectOverrides({ projectSettingsOverrides }),
  };
}

/**
 * Rewrite a patch that still uses the legacy per-key project maps into
 * entries of `projectSettingsOverrides`, so older clients keep editing the
 * values the server actually reads. `null` in a legacy map clears that one
 * override.
 */
function translateLegacyProjectOverridePatch(
  current: Pick<ServerSettings, "projectSettingsOverrides">,
  patch: ServerSettingsPatch,
): ServerSettingsPatch {
  const {
    projectAgentBrowserAccessOverrides,
    projectAutoPullOverrides,
    projectScriptOverrides,
    ...rest
  } = patch;
  if (
    projectAgentBrowserAccessOverrides === undefined &&
    projectAutoPullOverrides === undefined &&
    projectScriptOverrides === undefined
  ) {
    return patch;
  }
  const currentEntries: Readonly<Record<string, ProjectSettingsOverrides>> =
    current.projectSettingsOverrides;
  const entries = new Map<string, ProjectSettingsOverrides | null>(
    Object.entries(rest.projectSettingsOverrides ?? {}),
  );
  // A canonical entry in the same patch is the newer representation; a legacy
  // map must not resurrect a key that entry deliberately omits.
  const canonicalProjectIds = new Set(Object.keys(rest.projectSettingsOverrides ?? {}));
  const applyKey = <K extends ProjectScopedServerSettingKey>(
    map: Readonly<Record<string, ProjectSettingsOverrides[K] | null>> | undefined,
    key: K,
  ) => {
    if (map === undefined) return;
    for (const [projectId, value] of Object.entries(map)) {
      if (canonicalProjectIds.has(projectId)) continue;
      const entry: ProjectSettingsOverrides = {
        ...(entries.get(projectId) ?? currentEntries[projectId] ?? {}),
      };
      if (value === null || value === undefined) {
        delete entry[key];
      } else {
        entry[key] = value;
      }
      entries.set(projectId, Object.keys(entry).length === 0 ? null : entry);
    }
  };
  applyKey(projectAgentBrowserAccessOverrides, "enableAgentBrowserAccess");
  applyKey(projectAutoPullOverrides, "defaultAutoPull");
  applyKey(projectScriptOverrides, "defaultProjectScripts");
  return {
    ...rest,
    projectSettingsOverrides: Object.fromEntries(entries),
  } as ServerSettingsPatch;
}

/**
 * `patch` without the owner's Persi switch (1448 AC-15). The key is not part
 * of `ServerSettingsPatch`, so a decoded request never carries it; a patch
 * built another way (an agent's tool, a peer's settings, an untyped caller)
 * loses it here, before any merge. Only the server's own
 * `setPersonalAssistantShared` writes that setting.
 */
export function withoutOwnerOnlySettings(patch: ServerSettingsPatch): ServerSettingsPatch {
  if (!Object.hasOwn(patch, "personalAssistantShared")) return patch;
  const { personalAssistantShared: _ownerOnly, ...rest } = patch as ServerSettingsPatch & {
    readonly personalAssistantShared?: unknown;
  };
  return rest;
}

/**
 * `patch` without the model settings whose shared section it fails to update,
 * and with the stored shared values for a section that follows again (1711).
 */
function withoutBlockedSetupKeys(
  current: ServerSettings,
  patch: ServerSettingsPatch,
): ServerSettingsPatch {
  const blocked = blockedSetupKeys(current.sharedModelSetup, patch.sharedModelSetup);
  const followed = followedSetupValues(current.sharedModelSetup, patch.sharedModelSetup);
  if (blocked.length === 0 && Object.keys(followed).length === 0) return patch;
  const next: Record<string, unknown> = { ...patch };
  for (const key of blocked) delete next[key];
  return { ...next, ...followed } as ServerSettingsPatch;
}

/**
 * The machine's tracks after a `modelLanes` write: both lists from the patch,
 * each flag from the patch when it names one, else the saved value, so an
 * older client that sends only the lists keeps them. Only non-default flags
 * stay: `complexEmpty` while Complex is `[]`, and the switch when off.
 */
export function mergeModelLanesPatch(
  current: ServerSettings["modelLanes"],
  patch: NonNullable<ServerSettingsPatch["modelLanes"]>,
): ServerSettings["modelLanes"] {
  // The saved state, not a raw flag: a stray `complexEmpty` beside a list is false.
  const complexEmpty = patch.complexEmpty ?? isComplexTrackEmpty(current);
  const fallsBack = patch.complexFallsBackToDaily ?? current.complexFallsBackToDaily;
  // A caller that skipped decoding may leave a list out: it is empty, as decoding reads it.
  const complex = patch.complex ?? [];
  return {
    complex,
    routine: patch.routine ?? [],
    ...(complexEmpty === true && complex.length === 0 ? { complexEmpty: true } : {}),
    ...(fallsBack === false ? { complexFallsBackToDaily: false } : {}),
  };
}

export function applyServerSettingsPatch(
  current: ServerSettings,
  rawPatch: ServerSettingsPatch,
): ServerSettings {
  const patch = translateLegacyProjectOverridePatch(
    current,
    withoutBlockedSetupKeys(current, withoutOwnerOnlySettings(rawPatch)),
  );
  const selectionPatch = patch.textGenerationModelSelection;
  const {
    automaticGitFetchInterval,
    providerHealthRefreshInterval,
    backgroundActivityProfile,
    backgroundActivity,
    worktreeCleanup: worktreeCleanupPatch,
    // Merged per entry below; its `null` removals must not reach deepMerge.
    usageLimitSources: usageLimitSourcesPatch,
    usagePriceOverrides: usagePriceOverridesPatch,
    usageModelAliases: usageModelAliasesPatch,
    // Entry replacement: deepMerge would keep keys the client meant to clear.
    projectSettingsOverrides: projectSettingsOverridesPatch,
    // Applied per key below, after the entry replacements.
    projectSettingsOverrideChanges: projectSettingsOverrideChangesPatch,
    // Already translated into `projectSettingsOverrides` above; the legacy
    // maps are derived views and must never be merged directly.
    projectAgentBrowserAccessOverrides: _legacyBrowserAccess,
    projectAutoPullOverrides: _legacyAutoPull,
    projectScriptOverrides: _legacyScripts,
    // Newest stamp wins per machine; a stale peer must not undo a rename.
    machineNicknames: machineNicknamesPatch,
    ...patchForMerge
  } = patch;
  const currentBackgroundActivity = normalizeServerBackgroundActivitySettings(current);
  const backgroundActivityPatch =
    backgroundActivityProfile !== undefined
      ? {
          schemaVersion: 1 as const,
          profile:
            automaticGitFetchInterval !== undefined || providerHealthRefreshInterval !== undefined
              ? ("custom" as const)
              : backgroundActivityProfile,
          ...(automaticGitFetchInterval !== undefined || providerHealthRefreshInterval !== undefined
            ? { baseProfile: backgroundActivityProfile }
            : {}),
          overrides: {
            ...(automaticGitFetchInterval !== undefined ? { automaticGitFetchInterval } : {}),
            ...(providerHealthRefreshInterval !== undefined
              ? { providerHealthRefreshInterval }
              : {}),
          },
        }
      : automaticGitFetchInterval !== undefined || providerHealthRefreshInterval !== undefined
        ? {
            schemaVersion: 1 as const,
            profile: "custom" as const,
            baseProfile: getBackgroundActivityBaseProfile(currentBackgroundActivity),
            overrides: {
              ...(currentBackgroundActivity.profile === "custom"
                ? currentBackgroundActivity.overrides
                : {}),
              ...(automaticGitFetchInterval !== undefined ? { automaticGitFetchInterval } : {}),
              ...(providerHealthRefreshInterval !== undefined
                ? { providerHealthRefreshInterval }
                : {}),
            },
          }
        : undefined;
  const next = deepMerge(current, patchForMerge);
  const nextWithReplacementsBase = {
    ...next,
    ...(worktreeCleanupPatch === undefined
      ? {}
      : {
          worktreeCleanup:
            worktreeCleanupPatch?.mode === "custom"
              ? {
                  mode: "custom" as const,
                  rules: {
                    worktreeAfterDays: next.storageCleanup.worktreeAfterDays,
                    worktreeOnMerge: next.storageCleanup.worktreeOnMerge,
                    worktreeOnDelete: next.storageCleanup.worktreeOnDelete,
                    worktreeUnchanged: next.storageCleanup.worktreeUnchanged,
                    ...(current.worktreeCleanup?.mode === "custom"
                      ? current.worktreeCleanup.rules
                      : {}),
                    ...worktreeCleanupPatch.rules,
                  },
                }
              : worktreeCleanupPatch,
        }),
    ...(backgroundActivity !== undefined
      ? {
          backgroundActivity: {
            ...deepMerge(currentBackgroundActivity, backgroundActivity),
            ...(backgroundActivity.overrides !== undefined
              ? { overrides: backgroundActivity.overrides }
              : {}),
          },
        }
      : { backgroundActivity: currentBackgroundActivity }),
    ...(backgroundActivity === undefined && backgroundActivityPatch !== undefined
      ? { backgroundActivity: backgroundActivityPatch }
      : {}),
    ...(patch.providerInstances !== undefined
      ? { providerInstances: patch.providerInstances }
      : {}),
    // Keep only roots explicitly recorded by settings, including removed project overrides.
    previousWorktreesDirectories: [
      ...new Set([
        ...current.previousWorktreesDirectories.filter(
          (directory) => directory !== patch.worktreesDirectory,
        ),
        ...(patch.worktreesDirectory !== undefined &&
        patch.worktreesDirectory !== current.worktreesDirectory &&
        current.worktreesDirectory
          ? [current.worktreesDirectory]
          : []),
        ...Object.values(current.projectSettingsOverrides).flatMap((entry) =>
          entry.worktreesDirectory ? [entry.worktreesDirectory] : [],
        ),
      ]),
    ],
    // Host replacement: deepMerge would keep a cleared account pin.
    ...(patch.github?.hosts !== undefined || patch.github?.copiedTokens !== undefined
      ? {
          github: {
            ...next.github,
            ...(patch.github.hosts !== undefined ? { hosts: patch.github.hosts } : {}),
            ...(patch.github.copiedTokens !== undefined
              ? { copiedTokens: patch.github.copiedTokens }
              : {}),
          },
        }
      : {}),
    ...(projectSettingsOverridesPatch !== undefined ||
    projectSettingsOverrideChangesPatch !== undefined
      ? {
          projectSettingsOverrides: mergeProjectSettingsOverrides(
            current.projectSettingsOverrides,
            projectSettingsOverridesPatch,
            projectSettingsOverrideChangesPatch,
          ),
        }
      : {}),
    ...(machineNicknamesPatch !== undefined
      ? {
          machineNicknames: mergeMachineNicknames(
            current.machineNicknames ?? {},
            machineNicknamesPatch,
          ),
        }
      : {}),
    ...(patch.defaultModelSelection !== undefined
      ? { defaultModelSelection: patch.defaultModelSelection }
      : {}),
    // Policy replacement: deepMerge would keep a cleared class tier or exclusion.
    ...(patch.taskRouting !== undefined ? { taskRouting: patch.taskRouting } : {}),
    ...(patch.modelLanes !== undefined
      ? { modelLanes: mergeModelLanesPatch(current.modelLanes, patch.modelLanes) }
      : {}),
    ...(patch.sharedModelSetup !== undefined
      ? {
          sharedModelSetup: applySharedModelSetupPatch(
            current.sharedModelSetup,
            patch.sharedModelSetup,
          ),
        }
      : {}),
    // Model replacement: deepMerge would keep the old model's options on the new one.
    ...(patch.advisor?.model !== undefined
      ? { advisor: { ...next.advisor, model: patch.advisor.model } }
      : {}),
    ...(patch.modelTiers !== undefined ? { modelTiers: patch.modelTiers } : {}),
    ...(patch.learnedModelPreferences !== undefined
      ? { learnedModelPreferences: patch.learnedModelPreferences }
      : {}),
    ...(patch.defaultProjectScripts !== undefined
      ? { defaultProjectScripts: patch.defaultProjectScripts }
      : {}),
    ...(usageLimitSourcesPatch !== undefined
      ? {
          usageLimitSources: mergeSettingsEntries(
            current.usageLimitSources,
            usageLimitSourcesPatch,
          ),
        }
      : {}),
    ...(usagePriceOverridesPatch !== undefined
      ? {
          usagePriceOverrides: mergeSettingsEntries(
            current.usagePriceOverrides,
            usagePriceOverridesPatch,
          ),
        }
      : {}),
    ...(usageModelAliasesPatch !== undefined
      ? {
          usageModelAliases: mergeSettingsEntries(
            current.usageModelAliases,
            usageModelAliasesPatch,
          ),
        }
      : {}),
    ...(patch.sourceControlWriterModelSelection !== undefined
      ? { sourceControlWriterModelSelection: patch.sourceControlWriterModelSelection }
      : {}),
    ...(automaticGitFetchInterval !== undefined ? { automaticGitFetchInterval } : {}),
    ...(providerHealthRefreshInterval !== undefined ? { providerHealthRefreshInterval } : {}),
  };
  const normalizedBackgroundActivity = normalizeBackgroundActivitySettings(
    nextWithReplacementsBase.backgroundActivity,
  );
  const resolvedBackgroundActivity = resolveBackgroundActivitySettings(
    normalizedBackgroundActivity,
  );
  const nextWithReplacements = {
    ...nextWithReplacementsBase,
    ...deriveLegacyProjectOverrides(nextWithReplacementsBase),
    backgroundActivity: normalizedBackgroundActivity,
    automaticGitFetchInterval: resolvedBackgroundActivity.automaticGitFetchInterval,
    providerHealthRefreshInterval: resolvedBackgroundActivity.providerHealthRefreshInterval,
    backgroundActivityProfile: resolvedBackgroundActivity.profile,
  };
  if (!selectionPatch) {
    return nextWithReplacements;
  }

  const instanceId = selectionPatch.instanceId ?? current.textGenerationModelSelection.instanceId;
  const model = selectionPatch.model ?? current.textGenerationModelSelection.model;
  const options = shouldReplaceTextGenerationModelSelection(selectionPatch)
    ? selectionPatch.options
    : mergeModelSelectionOptionsById({
        current: current.textGenerationModelSelection.options,
        patch: selectionPatch.options,
      });

  return {
    ...nextWithReplacements,
    textGenerationModelSelection: createModelSelection(instanceId, model, options),
  };
}
