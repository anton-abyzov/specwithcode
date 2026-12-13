/**
 * This machine as the person knows it: their nickname for it, else its host
 * label. Read without adding a requirement; undefined where neither is known.
 *
 * Its own module so services that `accessGate.ts` depends on (AccessRequests,
 * SecretRequests) can name the machine without an import cycle.
 *
 * @module thisMachineLabel
 */
import { normalizeMachineNickname } from "@specweave-studio/shared/machineNicknames";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as ServerSettings from "../serverSettings.ts";
import * as ServerEnvironment from "./ServerEnvironment.ts";

export const thisMachineLabel = Effect.gen(function* () {
  const environment = yield* Effect.serviceOption(ServerEnvironment.ServerEnvironment);
  if (Option.isNone(environment)) return undefined;
  const descriptor = yield* environment.value.getDescriptor;
  const settings = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
  const read = Option.isSome(settings)
    ? yield* settings.value.getSettings.pipe(Effect.option)
    : Option.none();
  const nickname = Option.isSome(read)
    ? normalizeMachineNickname(read.value.machineNicknames?.[descriptor.environmentId]?.name ?? "")
    : "";
  const label = nickname || descriptor.label.trim();
  return label === "" ? undefined : label;
});
