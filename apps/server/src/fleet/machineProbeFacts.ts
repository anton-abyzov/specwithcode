/**
 * What a probe of another machine reads from its `orchestrator_capabilities`
 * besides providers, and what this machine adds about itself to a machine
 * list. Kept apart from RemoteWorkers so placement facts grow here.
 */
import {
  OrchestratorMcpMachineHardware,
  type OrchestratorMcpMachineLoad,
  OrchestratorMcpMachineLoadSample,
  type OrchestratorMcpMachinePlatform,
} from "@specweave-studio/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";

import {
  deleteFleetMachineProfile,
  readFleetMachineProfiles,
  sameHardwareSpecs,
  writeFleetMachineProfile,
} from "./fleetMachineProfiles.ts";
import { readMachinePlatform } from "./launchNeeds.ts";
import { evaluateMachineLoad, isLoadFresh, LOAD_FRESHNESS_MS } from "./machineLoadPolicy.ts";
import { thisMachineHardware } from "./thisMachineHardware.ts";
import { thisMachineLoadSample } from "./thisMachineLoad.ts";
import { thisMachinePlatform } from "./thisMachinePlatform.ts";

export type GrantProjectScope = "all" | "linked" | "listed";

export interface MachineProbeFacts {
  /** Which projects the grant there covers; absent from machines older than this field. */
  readonly projectScope?: GrantProjectScope | undefined;
  /** Its operating system and iOS Simulator support; absent from machines older than this field. */
  readonly platform?: OrchestratorMcpMachinePlatform | undefined;
  /** Static hardware profile; absent from machines older than this field. */
  readonly hardware?: OrchestratorMcpMachineHardware | undefined;
  /** Raw live load sample; evaluated locally by the receiver while fresh. */
  readonly loadSample?: OrchestratorMcpMachineLoadSample | undefined;
}

export interface CachedMachineFacts {
  readonly hardware?: OrchestratorMcpMachineHardware | undefined;
  readonly load?: OrchestratorMcpMachineLoad | undefined;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const decodeHardware = Schema.decodeUnknownOption(OrchestratorMcpMachineHardware);
const decodeLoadSample = Schema.decodeUnknownOption(OrchestratorMcpMachineLoadSample);

const readProjectScope = (capabilities: unknown): GrantProjectScope | undefined => {
  const scope = isRecord(capabilities) ? capabilities.grantProjects : undefined;
  return scope === "all" || scope === "linked" || scope === "listed" ? scope : undefined;
};

export const readMachineHardware = (
  capabilities: unknown,
): OrchestratorMcpMachineHardware | undefined =>
  isRecord(capabilities) && capabilities.hardware !== undefined
    ? Option.getOrUndefined(decodeHardware(capabilities.hardware))
    : undefined;

export const readMachineLoadSample = (
  capabilities: unknown,
): OrchestratorMcpMachineLoadSample | undefined =>
  isRecord(capabilities) && capabilities.load !== undefined
    ? Option.getOrUndefined(decodeLoadSample(capabilities.load))
    : undefined;

export const readMachineProbeFacts = (capabilities: unknown): MachineProbeFacts => ({
  projectScope: readProjectScope(capabilities),
  platform: readMachinePlatform(capabilities),
  hardware: readMachineHardware(capabilities),
  loadSample: readMachineLoadSample(capabilities),
});

const MAX_RECENT_LAUNCHES_PER_MACHINE = 50;

export const recordRecentLaunchAt = (
  current: ReadonlyMap<string, ReadonlyArray<number>>,
  machineId: string,
  now: number,
): ReadonlyMap<string, ReadonlyArray<number>> => {
  const prev = current.get(machineId) ?? [];
  const next = [...prev.filter((ts) => now - ts <= LOAD_FRESHNESS_MS), now].slice(
    -MAX_RECENT_LAUNCHES_PER_MACHINE,
  );
  return new Map(current).set(machineId, next);
};

export const countRecentLaunchesSince = (
  current: ReadonlyMap<string, ReadonlyArray<number>>,
  machineId: string,
  now: number,
  observedAt: number | undefined,
): number => {
  const entries = current.get(machineId);
  if (!entries || entries.length === 0) return 0;
  let count = 0;
  for (const ts of entries) {
    if (now - ts > LOAD_FRESHNESS_MS) continue;
    if (observedAt !== undefined && ts <= observedAt) continue;
    count++;
  }
  return count;
};

export const evaluateCachedProbeLoad = (input: {
  readonly loadSample: OrchestratorMcpMachineLoadSample | undefined;
  readonly hardware: OrchestratorMcpMachineHardware | undefined;
  readonly probedAt: number | undefined;
  readonly now: number;
  readonly extraActiveRuns?: number | undefined;
}): OrchestratorMcpMachineLoad | undefined => {
  if (input.loadSample === undefined) return undefined;
  if (input.probedAt !== undefined && !isLoadFresh(input.probedAt, input.now)) return undefined;
  const extra = input.extraActiveRuns ?? 0;
  const effective: OrchestratorMcpMachineLoadSample =
    extra > 0
      ? { ...input.loadSample, activeRuns: input.loadSample.activeRuns + extra }
      : input.loadSample;
  return evaluateMachineLoad(effective, input.hardware);
};

/** This machine's hardware profile and evaluated live load (with any recent local launches). */
export const thisMachineFacts = (
  recentLaunches: ReadonlyMap<string, ReadonlyArray<number>>,
  now: number,
): Effect.Effect<CachedMachineFacts> =>
  Effect.all([thisMachineHardware, thisMachineLoadSample]).pipe(
    Effect.map(([hardware, sample]) => {
      const sampleMs = sample === undefined ? undefined : Date.parse(sample.observedAt);
      const validSampleMs =
        sampleMs !== undefined && Number.isFinite(sampleMs) ? sampleMs : undefined;
      const extra = countRecentLaunchesSince(recentLaunches, "local", now, validSampleMs);
      const load = evaluateCachedProbeLoad({
        loadSample: sample,
        hardware,
        probedAt: validSampleMs,
        now,
        extraActiveRuns: extra,
      });
      return {
        hardware,
        ...(load === undefined ? {} : { load }),
      };
    }),
  );

export {
  deleteFleetMachineProfile,
  readFleetMachineProfiles,
  sameHardwareSpecs,
  writeFleetMachineProfile,
};

export interface ProbeLoadSnapshot {
  readonly at: number;
  readonly environmentId: string;
  readonly hardware?: OrchestratorMcpMachineHardware | undefined;
  readonly loadSample?: OrchestratorMcpMachineLoadSample | undefined;
}

export const buildCachedMachineFacts = (input: {
  readonly machines: ReadonlyArray<{ readonly id: string; readonly environmentId: string }>;
  readonly probes: ReadonlyMap<string, ProbeLoadSnapshot>;
  readonly persistedProfiles: ReadonlyMap<string, OrchestratorMcpMachineHardware>;
  readonly recentLaunches: ReadonlyMap<string, ReadonlyArray<number>>;
  readonly now: number;
}): ReadonlyMap<string, CachedMachineFacts> => {
  const out = new Map<string, CachedMachineFacts>();
  for (const machine of input.machines) {
    const candidate = input.probes.get(machine.environmentId);
    const probed =
      candidate !== undefined && candidate.environmentId === machine.environmentId
        ? candidate
        : undefined;
    const hardware = probed?.hardware ?? input.persistedProfiles.get(machine.environmentId);
    const extra = countRecentLaunchesSince(
      input.recentLaunches,
      machine.environmentId,
      input.now,
      probed?.at,
    );
    const load =
      probed === undefined
        ? undefined
        : evaluateCachedProbeLoad({
            loadSample: probed.loadSample,
            hardware,
            probedAt: probed.at,
            now: input.now,
            extraActiveRuns: extra,
          });
    if (hardware !== undefined || load !== undefined) {
      out.set(machine.environmentId, {
        ...(hardware === undefined ? {} : { hardware }),
        ...(load === undefined ? {} : { load }),
      });
    }
  }
  return out;
};

/** This machine's row in a machine list, with its own platform, hardware, and live load. */
export const withThisMachinePlatform = <A extends object>(
  local: A,
  recentLaunches: ReadonlyMap<string, ReadonlyArray<number>> = new Map(),
  now?: number,
) =>
  (now === undefined ? Clock.currentTimeMillis : Effect.succeed(now)).pipe(
    Effect.flatMap((at) => Effect.all([thisMachinePlatform, thisMachineFacts(recentLaunches, at)])),
    Effect.map(([platform, facts]) => ({
      ...local,
      ...(platform === undefined ? {} : { platform }),
      ...(facts.hardware === undefined ? {} : { hardware: facts.hardware }),
      ...(facts.load === undefined ? {} : { load: facts.load }),
    })),
  );

export const deleteMapKey = <K, V>(map: ReadonlyMap<K, V>, key: K): ReadonlyMap<K, V> => {
  if (!map.has(key)) return map;
  const next = new Map(map);
  next.delete(key);
  return next;
};

/** Encapsulates cached peer hardware/load facts, persisted profiles, and recent launches. */
export const makeMachineFactsStore = (stateDir: Option.Option<string>) =>
  Effect.gen(function* () {
    const initialProfiles = Option.isSome(stateDir)
      ? yield* Effect.promise(() => readFleetMachineProfiles(stateDir.value))
      : new Map<string, OrchestratorMcpMachineHardware>();
    const persistedProfiles =
      yield* Ref.make<ReadonlyMap<string, OrchestratorMcpMachineHardware>>(initialProfiles);
    const liveSnapshots = yield* Ref.make<ReadonlyMap<string, ProbeLoadSnapshot>>(new Map());
    const recentLaunches = yield* Ref.make<ReadonlyMap<string, ReadonlyArray<number>>>(new Map());
    const forgetEpochs = yield* Ref.make<ReadonlyMap<string, number>>(new Map());

    const currentForgetEpoch = (environmentId: string) =>
      Effect.map(Ref.get(forgetEpochs), (epochs) => epochs.get(environmentId) ?? 0);

    const noteCapabilities = (
      machine: { readonly id: string; readonly environmentId: string },
      capabilities: unknown,
      now: number,
      startedForgetEpoch?: number,
    ) =>
      Effect.gen(function* () {
        const facts = readMachineProbeFacts(capabilities);
        if (startedForgetEpoch !== undefined) {
          const latestEpoch = yield* currentForgetEpoch(machine.environmentId);
          if (latestEpoch !== startedForgetEpoch) return facts;
        }
        const snapshot: ProbeLoadSnapshot = {
          at: now,
          environmentId: machine.environmentId,
          ...(facts.hardware === undefined ? {} : { hardware: facts.hardware }),
          ...(facts.loadSample === undefined ? {} : { loadSample: facts.loadSample }),
        };
        yield* Ref.update(liveSnapshots, (current) =>
          new Map(current).set(machine.environmentId, snapshot),
        );
        if (facts.hardware !== undefined) {
          const prev = (yield* Ref.get(persistedProfiles)).get(machine.environmentId);
          if (prev === undefined || !sameHardwareSpecs(prev, facts.hardware)) {
            yield* Ref.update(persistedProfiles, (current) =>
              new Map(current).set(machine.environmentId, facts.hardware!),
            );
            if (Option.isSome(stateDir)) {
              yield* Effect.tryPromise(() =>
                writeFleetMachineProfile(stateDir.value, machine.environmentId, facts.hardware!),
              ).pipe(Effect.ignore);
            }
          }
        }
        return facts;
      });

    const recordLaunch = (environmentId: string, atMs?: number) =>
      (atMs === undefined ? Clock.currentTimeMillis : Effect.succeed(atMs)).pipe(
        Effect.flatMap((ts) =>
          Ref.update(recentLaunches, (current) => recordRecentLaunchAt(current, environmentId, ts)),
        ),
      );

    const forgetMachineProfile = (environmentId: string) =>
      Effect.gen(function* () {
        yield* Ref.update(forgetEpochs, (current) =>
          new Map(current).set(environmentId, (current.get(environmentId) ?? 0) + 1),
        );
        yield* Ref.update(liveSnapshots, (current) => {
          if (!current.has(environmentId)) return current;
          const next = new Map(current);
          next.delete(environmentId);
          return next;
        });
        yield* Ref.update(recentLaunches, (current) => {
          if (!current.has(environmentId)) return current;
          const next = new Map(current);
          next.delete(environmentId);
          return next;
        });
        yield* Ref.update(persistedProfiles, (current) => {
          if (!current.has(environmentId)) return current;
          const next = new Map(current);
          next.delete(environmentId);
          return next;
        });
        if (Option.isSome(stateDir)) {
          yield* Effect.tryPromise(() =>
            deleteFleetMachineProfile(stateDir.value, environmentId),
          ).pipe(Effect.ignore);
        }
      });

    const persistedHardware = (environmentId: string) =>
      Effect.map(Ref.get(persistedProfiles), (profiles) => profiles.get(environmentId));

    const evaluateRow = (machine: { readonly id: string; readonly environmentId: string }) =>
      Effect.gen(function* () {
        const [snapshots, profiles, recent, now] = yield* Effect.all([
          Ref.get(liveSnapshots),
          Ref.get(persistedProfiles),
          Ref.get(recentLaunches),
          Clock.currentTimeMillis,
        ]);
        const candidate = snapshots.get(machine.environmentId);
        const probed =
          candidate !== undefined && candidate.environmentId === machine.environmentId
            ? candidate
            : undefined;
        const hardware = probed?.hardware ?? profiles.get(machine.environmentId);
        const load =
          probed === undefined
            ? undefined
            : evaluateCachedProbeLoad({
                loadSample: probed.loadSample,
                hardware,
                probedAt: probed.at,
                now,
                extraActiveRuns: countRecentLaunchesSince(
                  recent,
                  machine.environmentId,
                  now,
                  probed.at,
                ),
              });
        return {
          ...(hardware === undefined ? {} : { hardware }),
          ...(load === undefined ? {} : { load }),
        };
      });

    const cachedFacts = (
      machines: ReadonlyArray<{ readonly id: string; readonly environmentId: string }>,
    ) =>
      Effect.all([
        Ref.get(liveSnapshots),
        Ref.get(persistedProfiles),
        Ref.get(recentLaunches),
        Clock.currentTimeMillis,
      ]).pipe(
        Effect.map(([snapshots, profiles, recent, now]) =>
          buildCachedMachineFacts({
            machines,
            probes: snapshots,
            persistedProfiles: profiles,
            recentLaunches: recent,
            now,
          }),
        ),
      );

    const localFacts = Effect.all([Ref.get(recentLaunches), Clock.currentTimeMillis]).pipe(
      Effect.flatMap(([recent, now]) => thisMachineFacts(recent, now)),
    );

    const withLocal = <A extends object>(local: A) =>
      Effect.all([Ref.get(recentLaunches), Clock.currentTimeMillis]).pipe(
        Effect.flatMap(([recent, now]) => withThisMachinePlatform(local, recent, now)),
      );

    return {
      currentForgetEpoch,
      noteCapabilities,
      recordLaunch,
      forgetMachineProfile,
      persistedHardware,
      evaluateRow,
      cachedFacts,
      localFacts,
      withLocal,
    };
  });

export const defaultLocalMachineFacts: Effect.Effect<CachedMachineFacts> =
  Clock.currentTimeMillis.pipe(Effect.flatMap((now) => thisMachineFacts(new Map(), now)));
