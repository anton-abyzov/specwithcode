import type { OrchestratorMcpMachineLoadSample } from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";

const MAX_TRACKED_MARKERS = 256;

export interface CachedLoadSample {
  readonly at: number;
  readonly generation: number;
  readonly sample: OrchestratorMcpMachineLoadSample;
}

export interface LoadCacheSnapshot {
  readonly cacheGeneration: number;
  readonly shellSnapshotBypassGeneration: number;
  readonly lastInvalidatedAtMs: number;
  readonly lastObservedAtMs: number;
  readonly cachedSample: CachedLoadSample | undefined;
}

let cachedSample: CachedLoadSample | undefined;
let cacheGeneration = 0;
let shellSnapshotBypassGeneration = -1;
let lastObservedAtMs = 0;
let lastInvalidatedAtMs = 0;
const invalidationMarkers = new Map<number, number>();
const runVisibilityMarkers = new Map<string, string>();

const trimMap = <K, V>(map: Map<K, V>) => {
  while (map.size > MAX_TRACKED_MARKERS) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
};

export function readLoadCacheState(): LoadCacheSnapshot {
  return {
    cacheGeneration,
    shellSnapshotBypassGeneration,
    lastInvalidatedAtMs,
    lastObservedAtMs,
    cachedSample,
  };
}

export function clearShellSnapshotBypass(generation: number): void {
  if (cacheGeneration === generation && shellSnapshotBypassGeneration === generation) {
    shellSnapshotBypassGeneration = -1;
  }
}

export function clearCachedLoadSampleIfGeneration(generation: number): void {
  if (cacheGeneration === generation) {
    cachedSample = undefined;
  }
}

export function commitCachedLoadSample(input: {
  readonly at: number;
  readonly generation: number;
  readonly sampleObservedMs: number;
  readonly sample: OrchestratorMcpMachineLoadSample;
}): void {
  lastObservedAtMs = Math.max(lastObservedAtMs, input.sampleObservedMs);
  if (
    cachedSample === undefined ||
    cachedSample.generation < input.generation ||
    (cachedSample.generation === input.generation && cachedSample.at <= input.at)
  ) {
    cachedSample = {
      at: input.at,
      generation: input.generation,
      sample: input.sample,
    };
  }
}

/**
 * Returns the earliest invalidation marker timestamp recorded after
 * `generation`, or `lastInvalidatedAtMs` if older entries were evicted.
 */
export function firstInvalidationMarkerAfter(generation: number): number {
  const next = invalidationMarkers.get(generation + 1);
  if (next !== undefined) return next;
  for (const [gen, markerMs] of invalidationMarkers) {
    if (gen > generation) return markerMs;
  }
  return lastInvalidatedAtMs;
}

/**
 * Invalidates the 5 s local load cache so the next capability probe or local
 * load read observes a newly started run instead of serving a pre-launch sample.
 * Leaves at least a 2 ms step between consecutive markers so a sample taken
 * between two launches can sit strictly above the first and at-or-below the second.
 */
export function invalidateThisMachineLoadCache(nowMs?: number): string {
  cacheGeneration += 1;
  shellSnapshotBypassGeneration = cacheGeneration;
  cachedSample = undefined;
  const fallbackMs =
    lastObservedAtMs > 0 || lastInvalidatedAtMs > 0
      ? Math.max(lastObservedAtMs, lastInvalidatedAtMs + 2)
      : DateTime.toEpochMillis(DateTime.nowUnsafe());
  const base = nowMs ?? fallbackMs;
  lastInvalidatedAtMs = Math.max(base, lastObservedAtMs, lastInvalidatedAtMs + 2);
  invalidationMarkers.set(cacheGeneration, lastInvalidatedAtMs);
  trimMap(invalidationMarkers);
  return DateTime.formatIso(DateTime.makeUnsafe(lastInvalidatedAtMs));
}

/**
 * Records the invalidation marker at the exact point a newly created active or
 * runnable run becomes visible in the projection store, so later callers
 * (e.g. `studio_thread_launch`) return the commit-time marker rather than
 * minting a newer timestamp after a post-commit capability probe already ran.
 */
export function recordThisMachineRunVisible(runId: string, nowMs?: number): string {
  const existing = runVisibilityMarkers.get(runId);
  if (existing !== undefined) return existing;
  const iso = invalidateThisMachineLoadCache(nowMs);
  runVisibilityMarkers.set(runId, iso);
  trimMap(runVisibilityMarkers);
  return iso;
}

export function readThisMachineRunLoadMarker(runId: string): string | undefined {
  return runVisibilityMarkers.get(runId);
}

export function resetThisMachineLoadCacheForTest(): void {
  cachedSample = undefined;
  cacheGeneration = 0;
  shellSnapshotBypassGeneration = -1;
  lastObservedAtMs = 0;
  lastInvalidatedAtMs = 0;
  invalidationMarkers.clear();
  runVisibilityMarkers.clear();
}
