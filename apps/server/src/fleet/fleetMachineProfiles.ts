// @effect-diagnostics-next-line nodeBuiltinImport:off - random temp name keeps two writers from sharing one file.
import * as NodeCrypto from "node:crypto";
// @effect-diagnostics-next-line nodeBuiltinImport:off - atomic owner-only write through exclusive create and rename.
import * as NodeFSP from "node:fs/promises";

import { OrchestratorMcpMachineHardware } from "@specweave-studio/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { join } from "../nodePath.ts";

/**
 * Last-known static hardware profiles for peer machines, keyed by
 * `environmentId`. Stored beside `studio-fleet.json` (never inside it) so older
 * builds and fleet config validation are unaffected.
 */
export const FLEET_MACHINE_PROFILES_FILE = "fleet-machine-profiles.json";

const decodeHardware = Schema.decodeUnknownOption(OrchestratorMcpMachineHardware);
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function sameHardwareSpecs(
  a: OrchestratorMcpMachineHardware,
  b: OrchestratorMcpMachineHardware,
): boolean {
  return (
    a.cpuCores === b.cpuCores &&
    a.memoryGiB === b.memoryGiB &&
    a.arch === b.arch &&
    a.cpuModel === b.cpuModel &&
    a.machineKind === b.machineKind
  );
}

function parse(value: unknown): Map<string, OrchestratorMcpMachineHardware> {
  const result = new Map<string, OrchestratorMcpMachineHardware>();
  if (!isRecord(value) || !isRecord(value.profiles)) return result;
  for (const [envId, entry] of Object.entries(value.profiles)) {
    if (envId.length === 0) continue;
    const decoded = decodeHardware(entry);
    if (Option.isSome(decoded)) {
      result.set(envId, decoded.value);
    }
  }
  return result;
}

/** Reads persisted peer hardware profiles; missing or corrupt files return an empty map. */
export async function readFleetMachineProfiles(
  baseDir: string,
): Promise<ReadonlyMap<string, OrchestratorMcpMachineHardware>> {
  try {
    const source = await NodeFSP.readFile(join(baseDir, FLEET_MACHINE_PROFILES_FILE), "utf8");
    return parse(JSON.parse(source));
  } catch {
    return new Map();
  }
}

async function writeProfilesMap(
  baseDir: string,
  profiles: ReadonlyMap<string, OrchestratorMcpMachineHardware>,
): Promise<void> {
  const target = join(baseDir, FLEET_MACHINE_PROFILES_FILE);
  const temp = join(
    baseDir,
    `.${FLEET_MACHINE_PROFILES_FILE}.${NodeCrypto.randomBytes(6).toString("hex")}.tmp`,
  );
  const payload = Object.fromEntries(profiles.entries());
  try {
    await NodeFSP.writeFile(temp, `${JSON.stringify({ profiles: payload }, null, 2)}\n`, {
      encoding: "utf8",
      flag: "wx",
      mode: 0o600,
    });
    await NodeFSP.rename(temp, target);
  } catch (error) {
    await NodeFSP.rm(temp, { force: true }).catch(() => undefined);
    throw error;
  }
}

let writing: Promise<void> = Promise.resolve();

/**
 * Persists a peer's hardware profile keyed by `environmentId`. No-op (does not
 * write to disk) when the stored specs are already identical.
 */
export function writeFleetMachineProfile(
  baseDir: string,
  environmentId: string,
  hardware: OrchestratorMcpMachineHardware,
): Promise<boolean> {
  let wrote = false;
  const next = writing.then(async () => {
    const current = new Map(await readFleetMachineProfiles(baseDir));
    const existing = current.get(environmentId);
    if (existing !== undefined && sameHardwareSpecs(existing, hardware)) {
      return;
    }
    current.set(environmentId, hardware);
    await writeProfilesMap(baseDir, current);
    wrote = true;
  });
  writing = next.catch(() => undefined);
  return next.then(() => wrote);
}

/**
 * Deletes a removed peer's cached hardware profile. No-op when absent.
 */
export function deleteFleetMachineProfile(
  baseDir: string,
  environmentId: string,
): Promise<boolean> {
  let removed = false;
  const next = writing.then(async () => {
    const current = new Map(await readFleetMachineProfiles(baseDir));
    if (!current.has(environmentId)) return;
    current.delete(environmentId);
    await writeProfilesMap(baseDir, current);
    removed = true;
  });
  writing = next.catch(() => undefined);
  return next.then(() => removed);
}
