/**
 * How this machine names another of the owner's machines once an approved
 * device was linked to it: from this machine's own records only. The name is
 * the nickname the owner gave it (the map paired machines share), else the
 * label this machine's fleet list holds for it; the fleet label is the detail
 * line when it differs. Nothing the device says about itself is read here.
 *
 * The same two records name the machines that hold a grant here
 * (`coordinatorLabels`). A machine in neither has no name: the device is then
 * shown as it was approved.
 */
import type { MachineNicknames } from "@specweave-studio/contracts";
import {
  assignMachineColors,
  normalizeMachineNickname,
} from "@specweave-studio/shared/machineNicknames";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as FleetTargets from "./FleetTargets.ts";

export interface LinkedMachine {
  readonly environmentId: string;
  readonly name: string;
  readonly detail?: string;
  readonly color?: string;
}

const MAX_NAME_LENGTH = 80;

export interface LinkedMachineRecords {
  readonly ownEnvironmentId: string;
  /** This machine's fleet list. */
  readonly machines: ReadonlyArray<{ readonly environmentId: string; readonly label: string }>;
  readonly nicknames: MachineNicknames;
}

/** The machine as this machine's records name it, or null when they do not list it. */
export const linkedMachineOf = (
  records: LinkedMachineRecords,
  environmentId: string,
): LinkedMachine | null => {
  const listed = records.machines.find((machine) => machine.environmentId === environmentId);
  const label = (listed?.label ?? "").trim().slice(0, MAX_NAME_LENGTH);
  const nickname = normalizeMachineNickname(records.nicknames[environmentId]?.name ?? "").slice(
    0,
    MAX_NAME_LENGTH,
  );
  const name = nickname || label;
  if (name === "") return null;
  // The colour every window gives it: the one chosen with the nickname, else the
  // one that follows from the machines this one knows.
  const color = assignMachineColors(
    [
      records.ownEnvironmentId,
      environmentId,
      ...records.machines.map((machine) => machine.environmentId),
    ],
    records.nicknames,
  ).get(environmentId);
  return {
    environmentId,
    name,
    ...(label !== "" && label !== name ? { detail: label } : {}),
    ...(color === undefined ? {} : { color }),
  };
};

/**
 * Reads this machine's records each time: a rename or a removed machine shows
 * at once. Where the fleet list or the environment is not wired (the command
 * line, tests) no machine has a name, and devices read as they were approved.
 */
export const makeLinkedMachineResolver = Effect.gen(function* () {
  const targets = yield* Effect.serviceOption(FleetTargets.FleetTargets);
  const environment = yield* Effect.serviceOption(ServerEnvironment.ServerEnvironment);
  const settings = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
  const records: Effect.Effect<LinkedMachineRecords> = Effect.gen(function* () {
    const config = Option.isSome(targets)
      ? yield* targets.value.load.pipe(Effect.orElseSucceed(() => null))
      : null;
    const read = Option.isSome(settings)
      ? yield* settings.value.getSettings.pipe(Effect.option)
      : Option.none();
    return {
      ownEnvironmentId: Option.isSome(environment) ? yield* environment.value.getEnvironmentId : "",
      machines: config?.machines ?? [],
      nicknames: Option.isSome(read) ? (read.value.machineNicknames ?? {}) : {},
    };
  });
  return {
    records,
    /** Null when the machine is not, or no longer, one this machine names. */
    resolve: (environmentId: string): Effect.Effect<LinkedMachine | null> =>
      records.pipe(
        Effect.map((current) => linkedMachineOf(current, environmentId)),
        Effect.catchCause(() => Effect.succeed(null)),
      ),
  };
});

export type LinkedMachineResolver = Effect.Success<typeof makeLinkedMachineResolver>;
