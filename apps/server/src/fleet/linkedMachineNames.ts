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

import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ServerSettings from "../serverSettings.ts";
import { readFleetConfig } from "../studioFleet.ts";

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
 * at once. The fleet list is read from this machine's own file, the one
 * `FleetTargets` reads; a list that is missing or does not read names no
 * machine, and the nicknames still do.
 */
export const makeLinkedMachineResolver = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const environment = yield* ServerEnvironment.ServerEnvironment;
  const settings = yield* ServerSettings.ServerSettingsService;
  const records: Effect.Effect<LinkedMachineRecords> = Effect.gen(function* () {
    const fleet = yield* Effect.tryPromise(() => readFleetConfig(config.baseDir)).pipe(
      Effect.orElseSucceed(() => null),
    );
    const read = yield* settings.getSettings.pipe(Effect.option);
    return {
      ownEnvironmentId: yield* environment.getEnvironmentId,
      machines: fleet?.machines ?? [],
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
