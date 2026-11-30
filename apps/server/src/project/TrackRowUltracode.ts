import {
  type ModelSelection,
  type Project,
  type ServerProvider,
  type TaskClass,
  OrchestratorMcpFailure,
} from "@specweave-studio/contracts";
import {
  requestedCodexSpeed,
  requestedCodexSpeedUnavailable,
} from "@specweave-studio/shared/codexSpeed";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import { withProjectTrackRowOptions } from "./ProjectDelegation.ts";

/**
 * A model a launch named, with the speed and Ultracode of the Tracks row it
 * matches (`withProjectTrackRowOptions`), for `studio_thread_launch` and a
 * launch on another machine. A review launch takes only its model and effort,
 * as an unnamed one does (1441). Fails only when the launch names a Codex
 * speed above Standard that this machine's catalog does not confirm for the
 * model, including when the providers cannot be read (1570 AC-03). Any other
 * launch is kept as named when settings or providers are missing or unreadable.
 */
export const namedLaunchOnTrackRow = Effect.fn("project.namedLaunchOnTrackRow")(function* (input: {
  readonly project: Pick<Project, "id" | "defaultModelSelection"> | undefined;
  readonly selection: ModelSelection | undefined;
  readonly taskClass?: TaskClass | undefined;
}) {
  const { project, selection } = input;
  if (selection === undefined) return selection;
  const settingsService = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
  const registry = yield* Effect.serviceOption(ProviderRegistry.ProviderRegistry);
  const providers = Option.isNone(registry)
    ? []
    : yield* registry.value.getProviders.pipe(
        Effect.orElseSucceed((): ReadonlyArray<ServerProvider> => []),
      );
  if (providers.length === 0) {
    const tier = requestedCodexSpeed(selection.options);
    if (tier === undefined) return selection;
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message: `Codex speed "${tier}" could not be confirmed for ${selection.model}: this machine's model list is unavailable. Launch with Standard or try again.`,
    });
  }
  const provider = providers.find(({ instanceId }) => instanceId === selection.instanceId);
  if (provider?.driver === "codex") {
    const descriptors = provider.models.find(({ slug }) => slug === selection.model)?.capabilities
      ?.optionDescriptors;
    const unsupported = requestedCodexSpeedUnavailable(selection.options, descriptors);
    if (unsupported !== undefined)
      return yield* new OrchestratorMcpFailure({
        code: "invalid_request",
        message: `Codex speed "${unsupported}" is unavailable for ${selection.model} on ${provider.instanceId}.`,
      });
  }
  if (project === undefined || input.taskClass === "review" || Option.isNone(settingsService))
    return selection;
  const settings = yield* settingsService.value.getSettings.pipe(Effect.orElseSucceed(() => null));
  return settings === null
    ? selection
    : withProjectTrackRowOptions(settings, project, selection, providers);
});
