import * as NodeOS from "node:os";

import type {
  ExecutionEnvironmentPlatformArch,
  OrchestratorMcpMachineHardware,
} from "@specweave-studio/contracts";
import { HostProcessArchitecture, HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import * as ServerEnvironment from "../environment/ServerEnvironment.ts";

const GIB = 1024 ** 3;

interface CachedBaseHardware {
  readonly cpuCores: number;
  readonly memoryGiB: number;
  readonly arch: ExecutionEnvironmentPlatformArch;
  readonly cpuModel?: string;
  readonly observedAt: string;
}

let cachedBaseHardware: CachedBaseHardware | undefined;

function mapArch(arch: string): ExecutionEnvironmentPlatformArch {
  if (arch === "arm64") return "arm64";
  if (arch === "x64") return "x64";
  return "other";
}

function cleanCpuModel(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.replace(/\s+/g, " ").trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function roundGiB(bytes: number): number {
  if (!Number.isFinite(bytes) || bytes <= 0) return 0;
  return Math.round((bytes / GIB) * 10) / 10;
}

const readDarwinCpuBrand: Effect.Effect<string | undefined> = Effect.gen(function* () {
  if ((yield* HostProcessPlatform) !== "darwin") return undefined;
  const spawner = yield* Effect.serviceOption(ChildProcessSpawner.ChildProcessSpawner);
  if (Option.isNone(spawner)) return undefined;
  const raw = yield* spawner.value
    .string(
      ChildProcess.make("/usr/sbin/sysctl", ["-n", "machdep.cpu.brand_string"], {
        stdin: "ignore",
        stderr: "ignore",
      }),
    )
    .pipe(
      Effect.timeout("1 second"),
      Effect.orElseSucceed(() => ""),
    );
  return cleanCpuModel(raw);
});

const getBaseHardware: Effect.Effect<CachedBaseHardware> = Effect.gen(function* () {
  if (cachedBaseHardware !== undefined) return cachedBaseHardware;
  const cpus = NodeOS.cpus();
  const cpuCores = Math.max(1, cpus.length);
  const memoryGiB = roundGiB(NodeOS.totalmem());
  const arch = mapArch(yield* HostProcessArchitecture);
  const osModel = cleanCpuModel(cpus[0]?.model);
  const cpuModel = osModel ?? (yield* readDarwinCpuBrand);
  const observedAt = DateTime.formatIso(yield* DateTime.now);
  cachedBaseHardware = {
    cpuCores,
    memoryGiB,
    arch,
    ...(cpuModel === undefined ? {} : { cpuModel }),
    observedAt,
  };
  return cachedBaseHardware;
});

/**
 * Static hardware profile of this machine, cached for the lifetime of the
 * server process. Never fails and omits undefined optional keys.
 */
export const thisMachineHardware: Effect.Effect<OrchestratorMcpMachineHardware> = Effect.gen(
  function* () {
    const base = yield* getBaseHardware;
    const environment = yield* Effect.serviceOption(ServerEnvironment.ServerEnvironment);
    const descriptor = Option.isSome(environment)
      ? yield* environment.value.getDescriptor.pipe(Effect.orElseSucceed(() => undefined))
      : undefined;
    const arch = descriptor?.platform?.arch ?? base.arch;
    const machineKind = descriptor?.platform?.machine;
    return {
      cpuCores: base.cpuCores,
      memoryGiB: base.memoryGiB,
      arch,
      ...(base.cpuModel === undefined ? {} : { cpuModel: base.cpuModel }),
      ...(machineKind === undefined ? {} : { machineKind }),
      observedAt: base.observedAt,
    };
  },
);
