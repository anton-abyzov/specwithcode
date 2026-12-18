import type { EnvironmentConnectionPhase } from "@specweave-studio/client-runtime/connection";
import type { EnvironmentId, ServerSettings, ThreadModelMode } from "@specweave-studio/contracts";
import type { ProjectSettingSource } from "@specweave-studio/shared/projectSettings";

import type { ScopedSettingsTarget } from "./scopedSettings";
import type { ResolvedSettingsScope } from "./settingsScope";

export type ThreadModelModeMachineStatus = "connected" | "needs-update" | "disconnected";

export interface ThreadModelModeMachineEntry {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly status: ThreadModelModeMachineStatus;
  readonly mode: ThreadModelMode | null;
  readonly source: ProjectSettingSource | null;
}

export interface ThreadModelModeBreakdown {
  /** Every machine in scope, listed strictly once in scope order. */
  readonly machines: readonly ThreadModelModeMachineEntry[];
  /** Connected machines (writable or outdated) currently on Tracks. */
  readonly tracks: readonly string[];
  /** Connected machines (writable or outdated) currently on One model. */
  readonly model: readonly string[];
  /** Connected machines whose server lacks project-override write capability. */
  readonly needsUpdate: readonly string[];
  /** Machines in scope that are offline or still loading server config. */
  readonly disconnected: readonly string[];
  /** Every machine a save cannot reach now (disconnected or needs-update). */
  readonly skipped: readonly string[];
  /** True when connected machines disagree on Tracks vs. One model. */
  readonly mixed: boolean;
  /** True when at least one machine is disconnected or needs an app update. */
  readonly hasUnavailable: boolean;
  /** True when every machine in scope is disconnected (no connected target). */
  readonly allDisconnected: boolean;
}

export interface ThreadModelModeEnvironmentLike {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly connection: { readonly phase: EnvironmentConnectionPhase };
  readonly serverConfig: {
    readonly settings: ServerSettings;
    readonly environment?: {
      readonly capabilities: {
        readonly projectSettingsOverrides?: boolean | undefined;
      };
    };
  } | null;
}

/**
 * Classifies every machine in `scope` into a single bucket so an outdated
 * connected server is never double-counted or mislabeled "not connected".
 */
export function summarizeThreadModelModeMachines(
  scope: ResolvedSettingsScope,
  environments: readonly ThreadModelModeEnvironmentLike[],
  targets: readonly ScopedSettingsTarget[],
): ThreadModelModeBreakdown {
  const projectScope = scope.kind === "project" || scope.kind === "checkout";
  const envById = new Map(
    environments.map((environment) => [environment.environmentId, environment]),
  );
  const targetById = new Map(targets.map((target) => [target.environmentId, target]));

  const seen = new Set<EnvironmentId>();
  const machines: ThreadModelModeMachineEntry[] = [];
  const tracks: string[] = [];
  const model: string[] = [];
  const needsUpdate: string[] = [];
  const disconnected: string[] = [];
  const skipped: string[] = [];

  const pushMachine = (environmentId: EnvironmentId, fallbackLabel: string) => {
    if (seen.has(environmentId)) return;
    seen.add(environmentId);

    const env = envById.get(environmentId);
    const label = env?.label ?? fallbackLabel;
    const target = targetById.get(environmentId);
    const isConnected =
      env !== undefined &&
      env.connection.phase === "connected" &&
      env.serverConfig !== null &&
      target !== undefined;

    if (!isConnected) {
      machines.push({
        environmentId,
        label,
        status: "disconnected",
        mode: null,
        source: null,
      });
      disconnected.push(label);
      skipped.push(label);
      return;
    }

    const mode = target.settings.threadModelMode;
    const source = projectScope ? target.sources.threadModelMode : "environment";
    const canWrite =
      !projectScope || env.serverConfig.environment?.capabilities.projectSettingsOverrides === true;

    if (mode === "tracks") tracks.push(label);
    else model.push(label);

    if (!canWrite) {
      machines.push({
        environmentId,
        label,
        status: "needs-update",
        mode,
        source,
      });
      needsUpdate.push(label);
      skipped.push(label);
      return;
    }

    machines.push({
      environmentId,
      label,
      status: "connected",
      mode,
      source,
    });
  };

  if (projectScope) {
    for (const member of scope.members) {
      pushMachine(member.environmentId, member.environmentLabel ?? member.environmentId);
    }
  } else {
    for (const environmentId of scope.environmentIds) {
      pushMachine(environmentId, environmentId);
    }
  }

  return {
    machines,
    tracks,
    model,
    needsUpdate,
    disconnected,
    skipped,
    mixed: tracks.length > 0 && model.length > 0,
    hasUnavailable: needsUpdate.length > 0 || disconnected.length > 0,
    allDisconnected: tracks.length === 0 && model.length === 0 && disconnected.length > 0,
  };
}
