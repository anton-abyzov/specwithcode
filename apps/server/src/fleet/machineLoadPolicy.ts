import type {
  OrchestratorMcpMachineLoad,
  OrchestratorMcpMachineLoadSample,
} from "@specweave-studio/contracts";

/**
 * Probe load older than this (2 x the 60 s capability probe TTL, measured on
 * the local clock) is dropped as stale and treated as unknown/neutral.
 */
export const LOAD_FRESHNESS_MS = 120_000;

/** Aligned with DiskSpaceMonitor's 5 GB low-disk warning threshold. */
export const LOW_DISK_FREE_GIB = 5;

/** Minimum available memory floor in GiB before a machine is skipped. */
export const MIN_MEMORY_AVAILABLE_GIB = 2;

/** Minimum fraction of total memory that must remain available. */
export const MIN_MEMORY_AVAILABLE_RATIO = 0.05;

/** Sustained 5-minute load per core threshold (non-Windows hosts). */
export const HIGH_LOAD_5M_PER_CORE = 0.85;

/**
 * Soft cap on concurrent actively-running threads for a machine given its
 * logical CPU core count. Clamped to [4, 12] so small VPS hosts still allow
 * 4 concurrent runs and large workstations cap at 12.
 */
export function maxActiveRunsForCores(cpuCores?: number): number {
  if (cpuCores === undefined || !Number.isFinite(cpuCores) || cpuCores <= 0) {
    return 4;
  }
  return Math.max(4, Math.min(12, Math.floor(cpuCores * 0.75)));
}

export function isLoadFresh(probedAtMs: number, nowMs: number): boolean {
  return nowMs - probedAtMs <= LOAD_FRESHNESS_MS;
}

function formatGiB(value: number): string {
  return value < 10 ? value.toFixed(1) : String(Math.round(value));
}

export interface EvaluateMachineLoadOptions {
  readonly cpuCores?: number;
  readonly memoryGiB?: number;
  readonly extraActiveRuns?: number;
}

/**
 * Evaluates raw host load metrics into a busy verdict with human-readable
 * reasons. Always runs on the consumer/receiver side so mixed app versions
 * agree on placement thresholds.
 */
export function evaluateMachineLoad(
  sample: OrchestratorMcpMachineLoadSample,
  options: EvaluateMachineLoadOptions = {},
): OrchestratorMcpMachineLoad {
  const extraRuns =
    options.extraActiveRuns !== undefined && Number.isFinite(options.extraActiveRuns)
      ? Math.max(0, Math.floor(options.extraActiveRuns))
      : 0;
  const effectiveActiveRuns = sample.activeRuns + extraRuns;
  const runCap = maxActiveRunsForCores(options.cpuCores);
  const memoryFloorGiB = Math.max(
    MIN_MEMORY_AVAILABLE_GIB,
    options.memoryGiB !== undefined && Number.isFinite(options.memoryGiB) && options.memoryGiB > 0
      ? options.memoryGiB * MIN_MEMORY_AVAILABLE_RATIO
      : 0,
  );

  const busyReasons: string[] = [];

  if (sample.diskFreeGiB !== undefined && sample.diskFreeGiB < LOW_DISK_FREE_GIB) {
    busyReasons.push(`low disk (${formatGiB(sample.diskFreeGiB)} GB free)`);
  }

  if (sample.memoryAvailableGiB !== undefined && sample.memoryAvailableGiB < memoryFloorGiB) {
    busyReasons.push(`low memory (${formatGiB(sample.memoryAvailableGiB)} GB free)`);
  }

  if (sample.load5mPerCore !== undefined && sample.load5mPerCore >= HIGH_LOAD_5M_PER_CORE) {
    busyReasons.push(`high CPU load (${sample.load5mPerCore.toFixed(2)}/core)`);
  }

  if (effectiveActiveRuns >= runCap) {
    busyReasons.push(`${effectiveActiveRuns}/${runCap} active runs`);
  }

  return {
    observedAt: sample.observedAt,
    ...(sample.cpuUtilization === undefined ? {} : { cpuUtilization: sample.cpuUtilization }),
    ...(sample.load5mPerCore === undefined ? {} : { load5mPerCore: sample.load5mPerCore }),
    ...(sample.memoryAvailableGiB === undefined
      ? {}
      : { memoryAvailableGiB: sample.memoryAvailableGiB }),
    ...(sample.memoryUsedRatio === undefined ? {} : { memoryUsedRatio: sample.memoryUsedRatio }),
    ...(sample.diskFreeGiB === undefined ? {} : { diskFreeGiB: sample.diskFreeGiB }),
    activeRuns: effectiveActiveRuns,
    busy: busyReasons.length > 0,
    busyReasons,
  };
}

export function formatBusyReasons(reasons: ReadonlyArray<string>): string {
  return reasons.join(", ");
}
