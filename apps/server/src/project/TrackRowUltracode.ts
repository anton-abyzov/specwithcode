import {
  type ModelSelection,
  type Project,
  type TaskClass,
  OrchestratorMcpFailure,
} from "@specweave-studio/contracts";
import { requestedCodexSpeedUnavailable } from "@specweave-studio/shared/codexSpeed";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import { withProjectTrackRowOptions } from "./ProjectDelegation.ts";

/** Apply matching project row options and validate explicit speed on the launching machine. */
export const namedLaunchOnTrackRow = Effect.fn("project.namedLaunchOnTrackRow")(function* (input: {
  readonly project: Pick<Project, "id" | "defaultModelSelection"> | undefined;
  readonly selection: ModelSelection | undefined;
  readonly taskClass?: TaskClass | undefined;
}) {
  const { project, selection } = input;
  if (selection === undefined) return selection;
  const settingsService = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
  const registry = yield* Effect.serviceOption(ProviderRegistry.ProviderRegistry);
  if (Option.isNone(registry)) return selection;
  const providers = yield* registry.value.getProviders;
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
