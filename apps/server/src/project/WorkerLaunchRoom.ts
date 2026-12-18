import {
  DEFAULT_SERVER_SETTINGS,
  type ModelSelection,
  type Project,
  type ServerProvider,
} from "@specweave-studio/contracts";
import { resolveProjectSettings } from "@specweave-studio/shared/projectSettings";
import {
  resolveWorkerLaunchSelection,
  type WorkerLaunchSelectionReason,
} from "@specweave-studio/shared/providerFallback";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { simulatedUsageLimitInstances } from "../orchestration-v2/ProviderFailure.ts";
import { heldLimitSources, heldInstances } from "../orchestration-v2/UnopenableHolds.ts";
import { ProviderFallbackEnv } from "../orchestration-v2/ProviderFallbackWorker.ts";
import * as ServerSettings from "../serverSettings.ts";
import { projectCompatibleProviders } from "./ProjectProviderCompatibility.ts";

/** Where a new worker starts, and the model it stands in for when the room check moved it. */
export interface WorkerLaunch {
  readonly selection: ModelSelection;
  readonly fallbackFrom: ModelSelection | null;
}

/** `WorkerLaunch` together with the room-selection reason from `resolveWorkerLaunchSelection`. */
export interface WorkerLaunchDecision extends WorkerLaunch {
  readonly reason: WorkerLaunchSelectionReason;
}

interface WorkerLaunchInput {
  readonly project: Project;
  readonly preferred: ModelSelection;
  readonly coordinator: ModelSelection | null;
  readonly providers: ReadonlyArray<ServerProvider>;
  /** The modes the worker runs with: agents behind an ACP bridge need full access for project folders. */
  readonly runtimePolicy: { readonly runtimeMode: string; readonly interactionMode: string };
  /** Review work: a moved reviewer never takes a track row's Ultracode (1506). */
  readonly review?: boolean;
}

/**
 * Full room-aware worker launch decision including `reason`, so callers such as
 * `BoardAutoStartService` can hold queued work when every provider is out of room
 * (`"no-room"`, `"waits-for-reset"`, `"preferred-resets-soon"`).
 */
export const workerLaunchDecisionWithRoom = Effect.fn("project.workerLaunchDecisionWithRoom")(
  function* (input: WorkerLaunchInput) {
    const settings = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
    const preferences = Option.isSome(settings)
      ? yield* settings.value.getSettings.pipe(Effect.orElseSucceed(() => DEFAULT_SERVER_SETTINGS))
      : DEFAULT_SERVER_SETTINGS;
    const rule = resolveProjectSettings(preferences, input.project.id, input.project).settings;
    const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
    const limited = new Set<string>(simulatedUsageLimitInstances(yield* ProviderFallbackEnv));
    for (const instanceId of yield* heldInstances(nowMs)) limited.add(instanceId);
    const providers = projectCompatibleProviders({
      project: input.project,
      providers: input.providers,
      cwd: input.project.workspaceRoot,
      runtimePolicy: input.runtimePolicy,
    });
    const decision = resolveWorkerLaunchSelection({
      preferred: input.preferred,
      coordinator: input.coordinator,
      providers,
      rule,
      nowMs,
      limitedInstanceIds: limited,
      // A model a provider just refused stays off new workers too (1460).
      heldSelections: yield* heldLimitSources(nowMs),
      review: input.review === true,
    });
    const moved = decision.selection !== input.preferred;
    if (moved)
      yield* Effect.logInfo("project.worker-launch.moved", {
        projectId: input.project.id,
        reason: decision.reason,
        preferred: input.preferred.instanceId,
        selected: decision.selection.instanceId,
        model: decision.selection.model,
      });
    const launch: WorkerLaunchDecision = {
      selection: decision.selection,
      fallbackFrom: moved ? input.preferred : null,
      reason: decision.reason,
    };
    return launch;
  },
);

/**
 * Where a coordinator's new worker starts when the coordinator names no
 * model: the preferred worker model while its provider has room, else the
 * coordinator's own model, else another provider with room (see
 * resolveWorkerLaunchSelection). Without server settings the project rule
 * falls back to the built-in defaults. Each move is logged, since the worker
 * then runs somewhere other than the project's worker model, and returns the
 * preferred model as `fallbackFrom`: the model the worker stands in for.
 */
export const workerLaunchWithRoom = Effect.fn("project.workerLaunchWithRoom")(function* (
  input: WorkerLaunchInput,
) {
  const decision = yield* workerLaunchDecisionWithRoom(input);
  const launch: WorkerLaunch = {
    selection: decision.selection,
    fallbackFrom: decision.fallbackFrom,
  };
  return launch;
});
