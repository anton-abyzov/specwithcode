/**
 * What `makeLinkedMachineResolver` reads, for a test machine: its own id, its
 * settings, and a fleet list written to its private test home the way the app
 * writes one.
 */
// @effect-diagnostics-next-line nodeBuiltinImport:off - the fleet list is a real owner-only file in the test home.
import * as NodeFS from "node:fs";

import type { MachineNicknames } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import { join } from "../nodePath.ts";
import * as ServerSettings from "../serverSettings.ts";
import { FLEET_CONFIG_FILE } from "../studioFleet.ts";

/** This machine's id from its real identity; nothing else of the environment is read. */
const layerEnvironment = Layer.effect(
  ServerEnvironment.ServerEnvironment,
  Effect.gen(function* () {
    const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
    return ServerEnvironment.ServerEnvironment.of({
      getEnvironmentId: identity.getEnvironmentId,
      getDescriptor: Effect.die("Naming a machine does not read the descriptor."),
    });
  }),
);

/** The environment and the settings, with the nicknames the owner gave. */
export const layerNamingRecords = (machineNicknames: MachineNicknames = {}) =>
  Layer.mergeAll(layerEnvironment, ServerSettings.layerTest({ machineNicknames }));

/** Writes this machine's fleet list: the other machines of the owner's it knows. */
export const writeFleetList = (
  baseDir: string,
  machines: ReadonlyArray<{
    readonly id: string;
    readonly label: string;
    readonly environmentId: string;
  }>,
): void =>
  NodeFS.writeFileSync(
    join(baseDir, FLEET_CONFIG_FILE),
    JSON.stringify({
      version: 1,
      machines: machines.map((machine) => ({
        ...machine,
        url: `https://${machine.id}.example.ts.net`,
      })),
    }),
    { mode: 0o600 },
  );
