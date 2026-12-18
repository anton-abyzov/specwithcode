import type {
  OrchestrationV2ThreadShell,
  OrchestrationV2ThreadShellSnapshot,
} from "@specweave-studio/contracts";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";

/**
 * How old a shell snapshot a background sweep accepts. The full shell scan is
 * the longest single statement the server runs, and five sweeps used to run
 * it each on their own clock. Every sweep that acts re-reads the thread it
 * acts on first, so half a minute of age changes no decision. A sweep that
 * must see writes made after a known moment, such as a catch-up after an
 * event stream gap, reads exactly instead.
 */
export const SWEEP_SHELL_SNAPSHOT_MAX_AGE_MS = 30_000;

/**
 * With no projection write since it was read, a snapshot still matches the
 * database, so sweeps on an idle server reuse it. Capped anyway, in case a
 * write ever reaches the tables without going through `apply`.
 */
export const UNCHANGED_SHELL_SNAPSHOT_MAX_AGE_MS = 5 * 60_000;

/**
 * A sweep snapshot whose last full read is older than this is replaced by a
 * full read instead of being brought up to date again, however recently it
 * was last refreshed: a refresh trusts the event log, and this bounds how
 * long a write the log does not show can hide.
 */
export const REFRESH_BASE_MAX_AGE_MS = 10 * 60_000;

export interface ShellSnapshotReadOptions {
  readonly location?: "active" | "archive";
  readonly unsettledOnly?: boolean;
}

export interface ShellSnapshotCacheOptions extends ShellSnapshotReadOptions {
  /**
   * Accept a snapshot read up to this long ago. Left out, the call reads the
   * database, as user-facing reads and deletion guards must.
   */
  readonly maxAgeMs?: number;
}

/**
 * Brings `previous` up to date: re-reads only the threads written since it
 * was read and returns what a full read would return now. Null when it
 * cannot vouch for that (for example `writesSince` projection writes in this
 * process are not all in its change record), and the caller reads in full.
 */
export type ShellSnapshotRefresh<E> = (input: {
  readonly options: ShellSnapshotReadOptions;
  readonly previous: OrchestrationV2ThreadShellSnapshot;
  /** Projection writes counted in this process since `previous` started its read. */
  readonly writesSince: number;
}) => Effect.Effect<OrchestrationV2ThreadShellSnapshot | null, E>;

export interface ShellSnapshotReadCounts {
  /** Reads of every thread in a location. */
  readonly full: number;
  /** Sweep reads served by a refresh of the previous snapshot. */
  readonly refreshed: number;
}

interface Entry {
  readonly generation: number;
  /** Write transactions finished when the read started (see `committed`). */
  readonly commits: number;
  readonly readAtMs: number;
  /** When the full read this snapshot was refreshed from (or itself) started. */
  readonly fullReadAtMs: number;
  readonly snapshot: OrchestrationV2ThreadShellSnapshot;
}

type Decision<E> =
  | { readonly _tag: "Cached"; readonly snapshot: OrchestrationV2ThreadShellSnapshot }
  | {
      readonly _tag: "Join";
      readonly flight: Deferred.Deferred<OrchestrationV2ThreadShellSnapshot, E>;
    }
  | {
      readonly _tag: "Lead";
      readonly flight: Deferred.Deferred<OrchestrationV2ThreadShellSnapshot, E>;
      readonly generation: number;
      readonly commits: number;
      readonly base: Entry | undefined;
    };

const keyOf = (options: ShellSnapshotReadOptions | undefined) =>
  `${options?.location ?? "all"}:${options?.unsettledOnly === true ? "unsettled" : "every"}`;

/**
 * The same rule as the `unsettledOnly` filter in `selectShellThreadRows`
 * (ProjectionStore.ts): `settledAt` unset and `settledOverride` not
 * "settled". A shell's own fields decide it, so filtering a full snapshot
 * gives what the filtered read gives.
 */
const isUnsettled = (thread: OrchestrationV2ThreadShell) =>
  thread.settledAt === null && thread.settledOverride !== "settled";

// One filtered copy per snapshot, so repeat sweeps get the same object.
const unsettledViews = new WeakMap<
  OrchestrationV2ThreadShellSnapshot,
  OrchestrationV2ThreadShellSnapshot
>();

const unsettledView = (snapshot: OrchestrationV2ThreadShellSnapshot) => {
  const cached = unsettledViews.get(snapshot);
  if (cached !== undefined) return cached;
  const view = {
    ...snapshot,
    threads: snapshot.threads.filter(isUnsettled),
    archivedThreads: snapshot.archivedThreads.filter(isUnsettled),
  };
  unsettledViews.set(snapshot, view);
  return view;
};

/**
 * Shares shell snapshot reads between background sweeps. Calls that accept an
 * age reuse a recent snapshot, or wait on the read already running for the
 * same location instead of starting another. They always share the read of
 * every thread in that location and drop settled threads in memory, so
 * sweeps that want only unsettled threads reuse the same scan as the rest.
 * `invalidate` counts a projection write: a snapshot read before it is
 * reused only within the caller's age. A write counts while its transaction
 * is still open, so `committed` must follow every write transaction: a read
 * that started before the commit saw the database without the write, and is
 * then reused only within the caller's age too. Past that age, `refresh` (when given)
 * brings the previous snapshot up to date instead of reading every thread
 * again; exact reads always read in full.
 */
export const make = <E>(
  read: (options: ShellSnapshotReadOptions) => Effect.Effect<OrchestrationV2ThreadShellSnapshot, E>,
  refresh?: ShellSnapshotRefresh<E>,
) =>
  Effect.sync(() => {
    let generation = 0;
    let commits = 0;
    let lastReset = 0;
    let fullReads = 0;
    let refreshedReads = 0;
    const entries = new Map<string, Entry>();
    const flights = new Map<string, Deferred.Deferred<OrchestrationV2ThreadShellSnapshot, E>>();

    const readOptionsOf = (options: ShellSnapshotCacheOptions | undefined) => ({
      ...(options?.location === undefined ? {} : { location: options.location }),
      ...(options?.unsettledOnly === undefined ? {} : { unsettledOnly: options.unsettledOnly }),
    });

    // The generation is taken before the read starts, so a write that lands
    // while it runs marks the result as possibly older than the database.
    const fullRead = (options: ShellSnapshotReadOptions) =>
      Effect.suspend(() => {
        fullReads += 1;
        return read(options);
      });

    // A refresh that fails or cannot vouch for its result falls back to a
    // full read, so it never returns less than the full read would.
    // Says whether it read in full, so the entry knows its full read's age.
    const refreshOrRead = (
      options: ShellSnapshotReadOptions,
      base: Entry | undefined,
      startedGeneration: number,
      startedAtMs: number,
    ): Effect.Effect<
      { readonly snapshot: OrchestrationV2ThreadShellSnapshot; readonly full: boolean },
      E
    > => {
      const readFully = Effect.map(fullRead(options), (snapshot) => ({ snapshot, full: true }));
      return refresh === undefined ||
        base === undefined ||
        startedAtMs - base.readAtMs < 0 ||
        startedAtMs - base.fullReadAtMs < 0 ||
        startedAtMs - base.fullReadAtMs >= REFRESH_BASE_MAX_AGE_MS
        ? readFully
        : refresh({
            options,
            previous: base.snapshot,
            writesSince: startedGeneration - base.generation,
          }).pipe(
            Effect.orElseSucceed(() => null),
            Effect.flatMap((snapshot) => {
              if (snapshot === null) return readFully;
              refreshedReads += 1;
              return Effect.succeed({ snapshot, full: false });
            }),
          );
    };

    const readAndStore = (
      key: string,
      options: ShellSnapshotReadOptions,
      startedGeneration: number,
      startedCommits: number,
      base?: Entry,
    ) =>
      Effect.gen(function* () {
        const startedAtMs = yield* Clock.currentTimeMillis;
        const { snapshot, full } = yield* refreshOrRead(
          options,
          base,
          startedGeneration,
          startedAtMs,
        );
        // A pre-purge read may finish after a new, post-purge read.
        if (startedGeneration < lastReset) return snapshot;
        const previous = entries.get(key);
        if (previous === undefined || previous.readAtMs <= startedAtMs) {
          entries.set(key, {
            generation: startedGeneration,
            commits: startedCommits,
            readAtMs: startedAtMs,
            fullReadAtMs: full || base === undefined ? startedAtMs : base.fullReadAtMs,
            snapshot,
          });
        }
        return snapshot;
      });

    const sharedRead = (
      key: string,
      readOptions: ShellSnapshotReadOptions,
      maxAgeMs: number,
    ): Effect.Effect<OrchestrationV2ThreadShellSnapshot, E> =>
      Effect.gen(function* () {
        const nowMs = yield* Clock.currentTimeMillis;
        // Uninterruptible from the decision until the leader's exit handler is
        // in place: a leader interrupted between the two would leave its
        // flight registered and never completed, and every later sweep would
        // wait on it forever. Only the read and the wait stay interruptible.
        return yield* Effect.uninterruptibleMask((restore) =>
          Effect.gen(function* () {
            // One synchronous step, so two callers cannot both start a read.
            const decision = yield* Effect.sync((): Decision<E> => {
              const entry = entries.get(key);
              if (entry !== undefined) {
                const ageMs = nowMs - entry.readAtMs;
                if (
                  ageMs >= 0 &&
                  (ageMs < maxAgeMs ||
                    (entry.generation === generation &&
                      entry.commits === commits &&
                      ageMs < UNCHANGED_SHELL_SNAPSHOT_MAX_AGE_MS))
                ) {
                  return { _tag: "Cached", snapshot: entry.snapshot };
                }
              }
              const running = flights.get(key);
              if (running !== undefined) return { _tag: "Join", flight: running };
              const flight = Deferred.makeUnsafe<OrchestrationV2ThreadShellSnapshot, E>();
              flights.set(key, flight);
              return { _tag: "Lead", flight, generation, commits, base: entry };
            });
            switch (decision._tag) {
              case "Cached":
                return decision.snapshot;
              case "Join":
                // A read cut short by its own caller's interruption says nothing
                // about the database; read again rather than pass the interrupt on.
                return yield* restore(
                  Deferred.await(decision.flight).pipe(
                    Effect.catchCause((cause) =>
                      Cause.hasInterruptsOnly(cause)
                        ? fullRead(readOptions)
                        : Effect.failCause(cause),
                    ),
                  ),
                );
              case "Lead":
                return yield* restore(
                  readAndStore(
                    key,
                    readOptions,
                    decision.generation,
                    decision.commits,
                    decision.base,
                  ),
                ).pipe(
                  Effect.onExit((exit) =>
                    Effect.suspend(() => {
                      if (flights.get(key) === decision.flight) flights.delete(key);
                      return Deferred.done(decision.flight, exit);
                    }),
                  ),
                );
            }
          }),
        );
      });

    const get = (
      options?: ShellSnapshotCacheOptions,
    ): Effect.Effect<OrchestrationV2ThreadShellSnapshot, E> =>
      Effect.gen(function* () {
        const maxAgeMs = options?.maxAgeMs;
        if (maxAgeMs === undefined) {
          // An exact read still refreshes the shared copy for the sweeps.
          return yield* readAndStore(keyOf(options), readOptionsOf(options), generation, commits);
        }
        const readOptions = options?.location === undefined ? {} : { location: options.location };
        const key = keyOf(readOptions);
        const view =
          options?.unsettledOnly === true
            ? unsettledView
            : (snapshot: OrchestrationV2ThreadShellSnapshot) => snapshot;
        return yield* sharedRead(key, readOptions, maxAgeMs).pipe(Effect.map(view));
      });

    const invalidate = Effect.sync(() => {
      generation += 1;
    });

    /** A write transaction committed or rolled back: call after it ends. */
    const committed = Effect.sync(() => {
      commits += 1;
    });

    /**
     * Changes with every projection write and every write transaction's
     * end, so a value taken while a write was uncommitted differs from one
     * taken after.
     */
    const writeCount = Effect.sync(() => generation + commits);

    const readCounts = Effect.sync((): ShellSnapshotReadCounts => ({
      full: fullReads,
      refreshed: refreshedReads,
    }));

    // Purges have no event to replay. Detach outstanding reads as well as
    // cached bases. Existing waiters still receive their original result.
    const reset = Effect.sync(() => {
      generation += 1;
      lastReset = generation;
      entries.clear();
      flights.clear();
    });

    return { get, invalidate, reset, committed, writeCount, readCounts };
  });
