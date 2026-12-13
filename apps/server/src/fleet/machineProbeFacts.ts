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
const PEER_LOAD_REORDER_WINDOW_MS = 10_000;
const PEER_CLOCK_ROLLBACK_THRESHOLD_MS = 30_000;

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
  readonly seq?: number | undefined;
  /** Highest accepted probe sequence (including probes whose load sample regressed). */
  readonly probeSeq?: number | undefined;
  readonly completedSeq?: number | undefined;
  readonly peerObservedMs?: number | undefined;
  readonly environmentId: string;
  readonly hardware?: OrchestratorMcpMachineHardware | undefined;
  readonly loadSample?: OrchestratorMcpMachineLoadSample | undefined;
}

export interface ProbeBeginToken {
  readonly startedAt: number;
  readonly seq: number;
  readonly forgetEpoch: number;
}

export interface LaunchBeginToken {
  readonly startedSeq: number;
  readonly preLaunchPeerObservedMs?: number | undefined;
  readonly preLaunchActiveRuns?: number | undefined;
}

export interface RecordLaunchOptions {
  readonly atMs?: number | undefined;
  readonly token?: LaunchBeginToken | undefined;
  readonly peerObservedAt?: string | undefined;
}

interface RecordedLaunchEntry {
  readonly at: number;
  readonly startedSeq: number;
  readonly finishedSeq: number;
  readonly peerObservedMs?: number | undefined;
  readonly preLaunchPeerObservedMs?: number | undefined;
  readonly preLaunchActiveRuns?: number | undefined;
}

const parseIsoMs = (value: string | undefined): number | undefined => {
  if (value === undefined) return undefined;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : undefined;
};

const recordLaunchEntry = (
  current: ReadonlyMap<string, ReadonlyArray<RecordedLaunchEntry>>,
  machineId: string,
  entry: RecordedLaunchEntry,
): ReadonlyMap<string, ReadonlyArray<RecordedLaunchEntry>> => {
  const prev = current.get(machineId) ?? [];
  const next = [...prev.filter((item) => entry.at - item.at <= LOAD_FRESHNESS_MS), entry].slice(
    -MAX_RECENT_LAUNCHES_PER_MACHINE,
  );
  return new Map(current).set(machineId, next);
};

const countUnobservedLaunchEntries = (
  current: ReadonlyMap<string, ReadonlyArray<RecordedLaunchEntry>>,
  machineId: string,
  now: number,
  probed: ProbeLoadSnapshot | undefined,
): number => {
  const entries = current.get(machineId);
  if (!entries || entries.length === 0) return 0;
  let count = 0;
  for (const entry of entries) {
    if (now - entry.at > LOAD_FRESHNESS_MS) continue;
    if (probed !== undefined) {
      if (entry.peerObservedMs !== undefined && probed.peerObservedMs !== undefined) {
        if (probed.peerObservedMs > entry.peerObservedMs) continue;
        if (
          entry.peerObservedMs - probed.peerObservedMs > PEER_CLOCK_ROLLBACK_THRESHOLD_MS &&
          probed.seq !== undefined &&
          entry.finishedSeq < probed.seq
        ) {
          continue;
        }
        count++;
        continue;
      }
      if (probed.peerObservedMs !== undefined && entry.preLaunchPeerObservedMs !== undefined) {
        if (probed.peerObservedMs < entry.preLaunchPeerObservedMs) {
          count++;
          continue;
        }
        if (
          probed.peerObservedMs === entry.preLaunchPeerObservedMs &&
          (probed.loadSample?.activeRuns ?? 0) <= (entry.preLaunchActiveRuns ?? 0)
        ) {
          count++;
          continue;
        }
      }
      if (probed.completedSeq !== undefined && probed.completedSeq < entry.startedSeq) {
        count++;
        continue;
      }
      if (probed.seq !== undefined && entry.finishedSeq < probed.seq) {
        continue;
      }
      if (probed.seq === undefined && probed.completedSeq === undefined && entry.at <= probed.at) {
        continue;
      }
      if (
        entry.preLaunchActiveRuns !== undefined &&
        probed.loadSample !== undefined &&
        probed.loadSample.activeRuns > entry.preLaunchActiveRuns
      ) {
        continue;
      }
    }
    count++;
  }
  return count;
};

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

export interface MachineFactsStoreOptions {
  /** Optional live check against `studio-fleet.json` so an in-flight probe cannot restore a peer removed outside the server (e.g. CLI LAN fallback). */
  readonly isMachineConfigured?: (environmentId: string) => Effect.Effect<boolean>;
}

/** Encapsulates cached peer hardware/load facts, persisted profiles, and recent launches. */
export const makeMachineFactsStore = (
  stateDir: Option.Option<string>,
  options?: MachineFactsStoreOptions,
) =>
  Effect.gen(function* () {
    const initialProfiles = Option.isSome(stateDir)
      ? yield* Effect.promise(() => readFleetMachineProfiles(stateDir.value))
      : new Map<string, OrchestratorMcpMachineHardware>();
    const persistedProfiles =
      yield* Ref.make<ReadonlyMap<string, OrchestratorMcpMachineHardware>>(initialProfiles);
    const liveSnapshots = yield* Ref.make<ReadonlyMap<string, ProbeLoadSnapshot>>(new Map());
    const recentLaunches = yield* Ref.make<ReadonlyMap<string, ReadonlyArray<RecordedLaunchEntry>>>(
      new Map(),
    );
    const forgetEpochs = yield* Ref.make<ReadonlyMap<string, number>>(new Map());
    const seqRef = yield* Ref.make(0);

    const nextSeq = Ref.updateAndGet(seqRef, (n) => n + 1);

    const currentForgetEpoch = (environmentId: string) =>
      Effect.map(Ref.get(forgetEpochs), (epochs) => epochs.get(environmentId) ?? 0);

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

    const isConfigured = (environmentId: string) =>
      options?.isMachineConfigured === undefined
        ? Effect.succeed(true)
        : options.isMachineConfigured(environmentId);

    const beginProbe = (environmentId: string): Effect.Effect<ProbeBeginToken> =>
      Effect.all({
        startedAt: Clock.currentTimeMillis,
        seq: nextSeq,
        forgetEpoch: currentForgetEpoch(environmentId),
      });

    const beginLaunch = (environmentId: string): Effect.Effect<LaunchBeginToken> =>
      Effect.all([nextSeq, Ref.get(liveSnapshots)]).pipe(
        Effect.map(([startedSeq, snapshots]) => {
          const prev = snapshots.get(environmentId);
          return {
            startedSeq,
            ...(prev?.peerObservedMs === undefined
              ? {}
              : { preLaunchPeerObservedMs: prev.peerObservedMs }),
            ...(prev?.loadSample === undefined
              ? {}
              : { preLaunchActiveRuns: prev.loadSample.activeRuns }),
          };
        }),
      );

    const noteCapabilities = (
      machine: { readonly id: string; readonly environmentId: string },
      capabilities: unknown,
      started: ProbeBeginToken | number,
      startedForgetEpoch?: number,
    ) =>
      Effect.gen(function* () {
        const facts = readMachineProbeFacts(capabilities);
        const token: ProbeBeginToken =
          typeof started === "number"
            ? {
                startedAt: started,
                seq: yield* nextSeq,
                forgetEpoch:
                  startedForgetEpoch ?? (yield* currentForgetEpoch(machine.environmentId)),
              }
            : started;
        if (!(yield* isConfigured(machine.environmentId))) {
          yield* forgetMachineProfile(machine.environmentId);
          return facts;
        }
        const latestEpoch = yield* currentForgetEpoch(machine.environmentId);
        if (latestEpoch !== token.forgetEpoch) return facts;
        const completedSeq = yield* nextSeq;
        const peerObservedMs = parseIsoMs(facts.loadSample?.observedAt);
        const snapshot: ProbeLoadSnapshot = {
          at: token.startedAt,
          seq: token.seq,
          probeSeq: token.seq,
          completedSeq,
          ...(peerObservedMs === undefined ? {} : { peerObservedMs }),
          environmentId: machine.environmentId,
          ...(facts.hardware === undefined ? {} : { hardware: facts.hardware }),
          ...(facts.loadSample === undefined ? {} : { loadSample: facts.loadSample }),
        };
        const accepted = yield* Ref.modify(liveSnapshots, (current) => {
          const prev = current.get(machine.environmentId);
          const latestAcceptedSeq = prev?.probeSeq ?? prev?.seq;
          if (latestAcceptedSeq !== undefined && latestAcceptedSeq > token.seq) {
            return [false, current] as const;
          }
          // Only treat a backward peer timestamp as transient reordering when
          // it is small, the previous load sample is still fresh, and the
          // probes overlapped or fell within a brief reorder window. Larger or
          // sustained rollbacks (e.g. peer clock step) are accepted so load
          // evaluation is never disabled until expiry.
          const loadSampleRegressed =
            prev?.loadSample !== undefined &&
            prev.peerObservedMs !== undefined &&
            peerObservedMs !== undefined &&
            peerObservedMs < prev.peerObservedMs &&
            prev.peerObservedMs - peerObservedMs <= PEER_CLOCK_ROLLBACK_THRESHOLD_MS &&
            isLoadFresh(prev.at, token.startedAt) &&
            ((prev.completedSeq !== undefined && token.seq < prev.completedSeq) ||
              token.startedAt - prev.at <= PEER_LOAD_REORDER_WINDOW_MS);
          const mergedSnapshot: ProbeLoadSnapshot = loadSampleRegressed
            ? {
                ...prev,
                probeSeq: token.seq,
                ...(facts.hardware === undefined ? {} : { hardware: facts.hardware }),
              }
            : snapshot;
          return [true, new Map(current).set(machine.environmentId, mergedSnapshot)] as const;
        });
        if (!accepted) return facts;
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
              if (!(yield* isConfigured(machine.environmentId))) {
                yield* forgetMachineProfile(machine.environmentId);
              }
            }
          }
        }
        return facts;
      });

    const recordLaunch = (environmentId: string, options?: number | string | RecordLaunchOptions) =>
      Effect.gen(function* () {
        const normalized: RecordLaunchOptions =
          typeof options === "number"
            ? { atMs: options }
            : typeof options === "string"
              ? { peerObservedAt: options }
              : (options ?? {});
        const at = normalized.atMs === undefined ? yield* Clock.currentTimeMillis : normalized.atMs;
        const finishedSeq = yield* nextSeq;
        const peerObservedMs = parseIsoMs(normalized.peerObservedAt);
        const entry: RecordedLaunchEntry = {
          at,
          startedSeq: normalized.token?.startedSeq ?? finishedSeq,
          finishedSeq,
          ...(peerObservedMs === undefined ? {} : { peerObservedMs }),
          ...(normalized.token?.preLaunchPeerObservedMs === undefined
            ? {}
            : { preLaunchPeerObservedMs: normalized.token.preLaunchPeerObservedMs }),
          ...(normalized.token?.preLaunchActiveRuns === undefined
            ? {}
            : { preLaunchActiveRuns: normalized.token.preLaunchActiveRuns }),
        };
        yield* Ref.update(recentLaunches, (current) =>
          recordLaunchEntry(current, environmentId, entry),
        );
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
                extraActiveRuns: countUnobservedLaunchEntries(
                  recent,
                  machine.environmentId,
                  now,
                  probed,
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
        Effect.map(([snapshots, profiles, recent, now]) => {
          const out = new Map<string, CachedMachineFacts>();
          for (const machine of machines) {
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
                    extraActiveRuns: countUnobservedLaunchEntries(
                      recent,
                      machine.environmentId,
                      now,
                      probed,
                    ),
                  });
            if (hardware !== undefined || load !== undefined) {
              out.set(machine.environmentId, {
                ...(hardware === undefined ? {} : { hardware }),
                ...(load === undefined ? {} : { load }),
              });
            }
          }
          return out;
        }),
      );

    const localFacts = Effect.all([
      Ref.get(recentLaunches),
      Clock.currentTimeMillis,
      thisMachineHardware,
      thisMachineLoadSample,
    ]).pipe(
      Effect.map(([recent, now, hardware, sample]): CachedMachineFacts => {
        const peerObservedMs = parseIsoMs(sample?.observedAt);
        const localProbe: ProbeLoadSnapshot | undefined =
          sample === undefined
            ? undefined
            : {
                at: peerObservedMs ?? now,
                ...(peerObservedMs === undefined ? {} : { peerObservedMs }),
                environmentId: "local",
                hardware,
                loadSample: sample,
              };
        const load = evaluateCachedProbeLoad({
          loadSample: sample,
          hardware,
          probedAt: peerObservedMs,
          now,
          extraActiveRuns: countUnobservedLaunchEntries(recent, "local", now, localProbe),
        });
        return {
          hardware,
          ...(load === undefined ? {} : { load }),
        };
      }),
    );

    const withLocal = <A extends object>(local: A) =>
      Effect.all([thisMachinePlatform, localFacts]).pipe(
        Effect.map(([platform, facts]) => ({
          ...local,
          ...(platform === undefined ? {} : { platform }),
          ...(facts.hardware === undefined ? {} : { hardware: facts.hardware }),
          ...(facts.load === undefined ? {} : { load: facts.load }),
        })),
      );

    return {
      beginProbe,
      beginLaunch,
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
