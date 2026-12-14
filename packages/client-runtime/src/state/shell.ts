import {
  ORCHESTRATION_V2_WS_METHODS,
  type EnvironmentId,
  type OrchestrationV2ShellSnapshot,
  type OrchestrationV2ShellStreamItem,
  type ServerConfig,
} from "@specweave-studio/contracts";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { AsyncResult, Atom } from "effect/reactivity";

import * as EnvironmentRegistry from "../connection/registry.ts";
import { connectionProjectionPhase } from "../connection/model.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import * as ConnectionWakeups from "../connection/wakeups.ts";
import { safeErrorLogAttributes } from "../errors/safeLog.ts";
import * as Persistence from "../platform/persistence.ts";
import { runCachePersistence } from "./cachePersistence.ts";
import { subscribeDynamicWithSession } from "../rpc/client.ts";
import type { RpcSession } from "../rpc/session.ts";
import * as ShellSnapshotLoader from "./shellSnapshotHttp.ts";
import { applyShellStreamEvent, mergeShellSnapshotProjects } from "./shellReducer.ts";
import { type EnvironmentCatalogState, enabledEnvironmentIds } from "./connections.ts";
import { followStreamInEnvironment } from "./runtime.ts";

export type EnvironmentShellStatus = "empty" | "cached" | "synchronizing" | "live";

export interface EnvironmentShellState {
  readonly snapshot: Option.Option<OrchestrationV2ShellSnapshot>;
  readonly status: EnvironmentShellStatus;
  readonly error: Option.Option<string>;
}

const EMPTY_SHELL_STATE: EnvironmentShellState = {
  snapshot: Option.none(),
  status: "empty",
  error: Option.none(),
};

function shellStatusForSnapshot(
  snapshot: Option.Option<OrchestrationV2ShellSnapshot>,
): EnvironmentShellStatus {
  return Option.isSome(snapshot) ? "cached" : "empty";
}

/**
 * How long to wait for a shell subscription that has gone quiet. Silence
 * can stand in for a missing marker only after a fresh full snapshot.
 */
export const SHELL_RESUME_COMPLETION_TIMEOUT_MS = 15_000;

const SHELL_SYNCHRONIZATION_ERROR_MESSAGE = "Could not synchronize environment data.";

/**
 * Identifies the server build behind a session, or null when the session does
 * not say. Only sessions against the same build resume a shell by cursor.
 */
export function shellServerBuild(config: {
  readonly environment?: {
    readonly serverVersion?: string;
    readonly serverSourceCommit?: string | undefined;
  };
}): string | null {
  // A dev checkout or npm install reports no source commit, and every rebuild
  // of it shares one version string, so it never counts as the same build.
  const version = config.environment?.serverVersion;
  const commit = config.environment?.serverSourceCommit;
  if (typeof version !== "string" || version === "") return null;
  if (typeof commit !== "string" || commit === "") return null;
  return `${version}@${commit}`;
}

export const makeEnvironmentShellState = Effect.fn("EnvironmentShellState.make")(function* () {
  const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
  const cache = yield* Persistence.EnvironmentCacheStore;
  const snapshotLoader = yield* ShellSnapshotLoader.ShellSnapshotLoader;
  const wakeups = yield* Effect.serviceOption(ConnectionWakeups.ConnectionWakeups);
  const environmentId = supervisor.target.environmentId;
  const cachedSnapshot = yield* cache.loadShell(environmentId).pipe(
    Effect.catch((error) =>
      Effect.logWarning("Could not load cached environment shell.").pipe(
        Effect.annotateLogs({
          environmentId,
          ...safeErrorLogAttributes(error),
        }),
        Effect.as(Option.none<OrchestrationV2ShellSnapshot>()),
      ),
    ),
  );
  const state = yield* SubscriptionRef.make<EnvironmentShellState>({
    snapshot: cachedSnapshot,
    status: shellStatusForSnapshot(cachedSnapshot),
    error: Option.none(),
  });
  // A cursor can start a replay, but only its marker can finish it. A full
  // snapshot from this subscription also permits the quiet-stream fallback.
  type Pending = "snapshot" | "legacy-snapshot" | "replay" | "marker" | null;
  const awaitingCompletion = yield* Ref.make<Pending>(null);
  const retriedReplay = yield* Ref.make<RpcSession | null>(null);
  const retryReplays = yield* Queue.sliding<RpcSession>(1);
  // When the stream last delivered anything, so the completion watchdog
  // measures silence rather than time since subscribing.
  const lastStreamActivityAt = yield* Ref.make(0);
  // One writer at a time: a stream batch and the watchdog both decide the
  // status from `awaitingCompletion`.
  const applyLock = yield* Semaphore.make(1);
  const lastAuthoritativeSession = yield* Ref.make<RpcSession | null>(null);
  // The server build that produced the snapshot this window holds. A new session
  // against the same build resumes from the cursor; another build may shape a
  // thread's shell differently, so it starts from a full snapshot again.
  const authoritativeServerBuild = yield* Ref.make<string | null>(null);
  const sessionServerBuilds = new WeakMap<RpcSession, string | null>();
  const activeSubscriptionSession = yield* Ref.make<RpcSession | null>(null);
  const latestLiveSnapshot = yield* Ref.make<Option.Option<OrchestrationV2ShellSnapshot>>(
    Option.none(),
  );
  const persistence = yield* Queue.sliding<OrchestrationV2ShellSnapshot>(1);

  const persistenceLock = yield* Semaphore.make(1);
  let lastPersisted: OrchestrationV2ShellSnapshot | undefined;
  const persistLatest = Effect.fn("EnvironmentShellState.persistLatest")(function* (
    flush: boolean,
  ) {
    while (true) {
      const latest = yield* Ref.get(latestLiveSnapshot);
      if (Option.isNone(latest) || latest.value === lastPersisted) return;
      const snapshot = latest.value;
      const saved = yield* cache.saveShell(environmentId, snapshot).pipe(
        Effect.as(true),
        Effect.catch((error) =>
          Effect.logWarning("Could not persist environment shell cache.").pipe(
            Effect.annotateLogs({ environmentId, ...safeErrorLogAttributes(error) }),
            Effect.as(false),
          ),
        ),
      );
      if (!saved) return;
      lastPersisted = snapshot;
      // Only lifecycle flushes chase updates that arrived during an in-flight save.
      // The regular worker leaves those updates for the next write window.
      if (!flush) return;
    }
  }, persistenceLock.withPermit);
  const persist = () => persistLatest(false);
  const flushLiveShellSnapshot = persistLatest(true);

  // Register before scoped worker fibers so reverse finalizer order interrupts
  // those fibers first and this flush sees a stable latestLiveSnapshot.
  yield* Effect.addFinalizer(() => flushLiveShellSnapshot);

  yield* runCachePersistence(persistence, persist).pipe(Effect.forkScoped);

  const setDisconnected = Ref.set(awaitingCompletion, null).pipe(
    Effect.andThen(Ref.set(retriedReplay, null)),
    Effect.andThen(
      SubscriptionRef.update(state, (current) => ({
        ...current,
        status: shellStatusForSnapshot(current.snapshot),
      })),
    ),
    Effect.andThen(flushLiveShellSnapshot.pipe(Effect.forkScoped)),
    Effect.asVoid,
  );
  const setSynchronizing = SubscriptionRef.update(state, (current) => ({
    ...current,
    status: "synchronizing" as const,
    error: Option.none(),
  }));
  const setReady = SubscriptionRef.update(state, (current) =>
    current.status === "live"
      ? current
      : {
          ...current,
          status: "synchronizing" as const,
          error: Option.none(),
        },
  );
  const setStreamError = (error: unknown) =>
    Ref.set(activeSubscriptionSession, null).pipe(
      Effect.andThen(Ref.set(awaitingCompletion, null)),
      Effect.andThen(Ref.set(retriedReplay, null)),
      Effect.andThen(Effect.logWarning("Could not synchronize the environment shell.")),
      Effect.annotateLogs({
        environmentId,
        ...safeErrorLogAttributes(error),
      }),
      Effect.andThen(
        SubscriptionRef.update(state, (current) => ({
          ...current,
          status: shellStatusForSnapshot(current.snapshot),
          error: Option.some(SHELL_SYNCHRONIZATION_ERROR_MESSAGE),
        })),
      ),
    );

  // Apply each received batch with one state write. The RPC client's bounded
  // buffer can split a server chunk, so a bulk action can still need several
  // writes, but each write includes every event in that batch.
  const applyItemsLocked = Effect.fn("EnvironmentShellState.applyItems")(function* (
    items: ReadonlyArray<OrchestrationV2ShellStreamItem>,
    producer: RpcSession,
  ) {
    // switchMap may already have buffered a batch when the session changed.
    const currentSession = yield* SubscriptionRef.get(supervisor.session);
    if (Option.isNone(currentSession) || currentSession.value !== producer) return;
    if ((yield* Ref.get(activeSubscriptionSession)) !== producer) return;
    yield* Ref.set(lastStreamActivityAt, yield* Clock.currentTimeMillis);
    const initial = yield* SubscriptionRef.get(state);
    let waiting = yield* Ref.get(awaitingCompletion);
    let next = initial;
    let receivedSnapshot = false;
    for (const item of items) {
      const full = item.kind === "snapshot" && item.resolvedRepositoryIdentityRoots === undefined;
      // A request without a cursor needs a complete base. Metadata, deltas or
      // a marker cannot fill gaps in the cached list.
      if (!full && (waiting === "snapshot" || waiting === "legacy-snapshot")) continue;
      if (item.kind === "synchronized") {
        waiting = null;
        if (Option.isSome(next.snapshot)) {
          next = { ...next, status: "live", error: Option.none() };
        }
        continue;
      }
      const nextSnapshot =
        item.kind === "snapshot"
          ? mergeShellSnapshotProjects(
              Option.getOrNull(next.snapshot),
              item.snapshot,
              item.resolvedRepositoryIdentityRoots === undefined
                ? undefined
                : {
                    resolvedRepositoryIdentityRoots: item.resolvedRepositoryIdentityRoots,
                  },
            )
          : Option.match(next.snapshot, {
              onNone: () => null,
              onSome: (snapshot) =>
                item.sequence > snapshot.snapshotSequence
                  ? applyShellStreamEvent(snapshot, item)
                  : snapshot,
            });
      if (nextSnapshot === null) continue;
      if (full) {
        receivedSnapshot = true;
        if (waiting !== null) waiting = waiting === "legacy-snapshot" ? null : "marker";
      }
      // A late delta can advance the cursor but cannot clear a replay timeout.
      const unconfirmed = waiting === "replay" && Option.isSome(initial.error);
      next = {
        snapshot: Option.some(nextSnapshot),
        status: unconfirmed ? "cached" : waiting ? "synchronizing" : "live",
        error: unconfirmed ? initial.error : Option.none(),
      };
    }
    if (next === initial) return;
    yield* Ref.set(awaitingCompletion, waiting);
    if (waiting === null && initial.status !== "live") yield* Ref.set(retriedReplay, null);
    if (Option.isSome(next.snapshot)) {
      yield* Ref.set(latestLiveSnapshot, next.snapshot);
    }
    yield* SubscriptionRef.set(state, next);
    if (receivedSnapshot) {
      yield* Ref.set(lastAuthoritativeSession, producer);
      yield* Ref.set(authoritativeServerBuild, sessionServerBuilds.get(producer) ?? null);
      if (waiting === "marker") yield* armCompletionWatchdog(producer);
    }
    if (next.snapshot !== initial.snapshot && Option.isSome(next.snapshot)) {
      yield* Queue.offer(persistence, next.snapshot.value);
    }
  });
  const applyItems = (items: ReadonlyArray<OrchestrationV2ShellStreamItem>, producer: RpcSession) =>
    applyLock.withPermits(1)(applyItemsLocked(items, producer));
  // Consecutive items from one session apply together, in arrival order.
  const applySessionItems = Effect.fn("EnvironmentShellState.applySessionItems")(function* (
    tagged: ReadonlyArray<readonly [RpcSession, OrchestrationV2ShellStreamItem]>,
  ) {
    let start = 0;
    while (start < tagged.length) {
      const producer = tagged[start]![0];
      let end = start + 1;
      while (end < tagged.length && tagged[end]![0] === producer) end += 1;
      yield* applyItems(
        tagged.slice(start, end).map(([, item]) => item),
        producer,
      );
      start = end;
    }
  });

  // Retry a silent cursor once from the latest applied sequence. Never cancel
  // a slow full load. Leave the stream open so a late response can recover it.
  const watchdogScope = yield* Scope.Scope;
  const completionWatchdog = yield* Ref.make<Fiber.Fiber<void> | undefined>(undefined);
  const cancelCompletionWatchdog = Effect.gen(function* () {
    const previous = yield* Ref.getAndSet(completionWatchdog, undefined);
    if (previous !== undefined) yield* Fiber.interrupt(previous);
  });
  const armCompletionWatchdog = Effect.fn("EnvironmentShellState.armCompletionWatchdog")(function* (
    session: RpcSession,
  ) {
    yield* cancelCompletionWatchdog;
    yield* Ref.set(lastStreamActivityAt, yield* Clock.currentTimeMillis);
    const watchdog = yield* Effect.gen(function* () {
      for (;;) {
        const quietMs = (yield* Clock.currentTimeMillis) - (yield* Ref.get(lastStreamActivityAt));
        if (quietMs >= SHELL_RESUME_COMPLETION_TIMEOUT_MS) break;
        yield* Effect.sleep(SHELL_RESUME_COMPLETION_TIMEOUT_MS - quietMs);
      }
      yield* applyLock.withPermits(1)(
        Effect.gen(function* () {
          const pending = yield* Ref.get(awaitingCompletion);
          if (pending === null || (yield* Ref.get(activeSubscriptionSession)) !== session) return;
          const currentSession = yield* SubscriptionRef.get(supervisor.session);
          if (Option.isNone(currentSession) || currentSession.value !== session) return;
          if (pending === "replay" && (yield* Ref.getAndSet(retriedReplay, session)) !== session) {
            yield* Queue.offer(retryReplays, session);
            return;
          }
          if (pending !== "marker") {
            yield* SubscriptionRef.update(state, (current) => ({
              ...current,
              status: shellStatusForSnapshot(current.snapshot),
              error: Option.some(SHELL_SYNCHRONIZATION_ERROR_MESSAGE),
            }));
            return;
          }
          yield* Effect.logWarning(
            "Environment shell resume never confirmed synchronization; treating the list as caught up.",
          ).pipe(Effect.annotateLogs({ environmentId }));
          yield* Ref.set(awaitingCompletion, null);
          yield* Ref.set(retriedReplay, null);
          yield* SubscriptionRef.update(state, (current) =>
            Option.isSome(current.snapshot) && current.status === "synchronizing"
              ? { ...current, status: "live" as const, error: Option.none() }
              : current,
          );
        }),
      );
    }).pipe(Effect.forkIn(watchdogScope));
    yield* Ref.set(completionWatchdog, watchdog);
  });

  const foregroundResubscriptions = Option.match(wakeups, {
    onNone: () => Stream.never,
    onSome: (service) =>
      service.changes.pipe(
        Stream.filterEffect((reason) => {
          if (ConnectionWakeups.shouldResubscribeAfterWakeup(reason)) {
            return Effect.succeed(true);
          }
          if (reason !== "desktop-window-active") {
            return Effect.succeed(false);
          }
          // Healthy live or already-synchronizing shells skip resubscribe on
          // desktop window show; recover streams that ended or errored while live.
          return SubscriptionRef.get(state).pipe(
            Effect.map(
              (current) =>
                Option.isSome(current.error) ||
                (current.status !== "live" && current.status !== "synchronizing"),
            ),
          );
        }),
      ),
  });

  yield* setSynchronizing;
  yield* Effect.forkScoped(
    subscribeDynamicWithSession(
      ORCHESTRATION_V2_WS_METHODS.subscribeShell,
      Effect.fn("EnvironmentShellState.makeSubscribeInput")(function* (session) {
        yield* cancelCompletionWatchdog;
        yield* Ref.set(activeSubscriptionSession, session);
        const sessionConfig = yield* session.initialConfig.pipe(
          Effect.asSome,
          Effect.orElseSucceed(() => Option.none()),
        );
        const supportsCompletionMarker = Option.match(sessionConfig, {
          onNone: () => false,
          onSome: (config) => config.shellResumeCompletionMarker === true,
        });
        const serverBuild = Option.match(sessionConfig, {
          onNone: () => null,
          onSome: shellServerBuild,
        });
        sessionServerBuilds.set(session, serverBuild);
        yield* setSynchronizing;

        // Foreground resubscriptions on the same live session can resume from
        // the in-memory cursor. So can a new session against the same server
        // build once this window holds an authoritative snapshot (1748): the
        // server replays what the window missed, or sends a snapshot when the
        // gap is too wide. Reloading a machine's whole thread list on every
        // reconnect cost a busy window tens of megabytes each time. A first
        // session, or one against another build, loads the authoritative HTTP
        // snapshot so a valid cursor cannot preserve incomplete cached data.
        const authoritativeSession = yield* Ref.get(lastAuthoritativeSession);
        const hasAuthoritativeSnapshot =
          authoritativeSession === session ||
          (authoritativeSession !== null &&
            serverBuild !== null &&
            serverBuild === (yield* Ref.get(authoritativeServerBuild)));
        let current = yield* SubscriptionRef.get(state);
        let canResume = hasAuthoritativeSnapshot && Option.isSome(current.snapshot);
        if (!canResume) {
          yield* Ref.set(
            awaitingCompletion,
            supportsCompletionMarker ? "snapshot" : "legacy-snapshot",
          );
          const prepared = yield* SubscriptionRef.get(supervisor.prepared).pipe(
            Effect.flatMap(
              Option.match({
                onSome: Effect.succeed,
                onNone: () =>
                  SubscriptionRef.changes(supervisor.prepared).pipe(
                    Stream.filter(Option.isSome),
                    Stream.map((value) => value.value),
                    Stream.runHead,
                    Effect.map(Option.getOrThrow),
                  ),
              }),
            ),
          );
          const httpSnapshot = yield* snapshotLoader.load(prepared);
          if (Option.isSome(httpSnapshot)) {
            yield* applyItems([{ kind: "snapshot", snapshot: httpSnapshot.value }], session);
            canResume = true;
            current = yield* SubscriptionRef.get(state);
          }
        } else {
          yield* Ref.set(awaitingCompletion, supportsCompletionMarker ? "replay" : null);
        }

        // A full HTTP snapshot already started its own marker deadline.
        if (supportsCompletionMarker && (yield* Ref.get(awaitingCompletion)) !== "marker") {
          yield* armCompletionWatchdog(session);
        }

        // If the authoritative refresh failed, omit the cached cursor so the
        // socket fallback sends a complete snapshot for this new session.
        if (!canResume || Option.isNone(current.snapshot)) {
          return {
            compact: true as const,
            ...(supportsCompletionMarker ? { requestCompletionMarker: true as const } : {}),
          };
        }
        if (!supportsCompletionMarker) {
          // Without a completion marker there is no synchronized signal for a
          // resumed subscription, so report live immediately, like threads.
          yield* SubscriptionRef.update(state, (value) => ({
            ...value,
            status: "live" as const,
            error: Option.none(),
          }));
        }
        return {
          afterSequence: current.snapshot.value.snapshotSequence,
          compact: true as const,
          ...(supportsCompletionMarker ? { requestCompletionMarker: true as const } : {}),
        };
      }),
      {
        onExpectedFailure: (cause) => applyLock.withPermits(1)(setStreamError(Cause.squash(cause))),
        retryExpectedFailureAfter: "250 millis",
        resubscribe: Stream.merge(
          foregroundResubscriptions,
          Stream.fromQueue(retryReplays).pipe(
            Stream.filterEffect((session) =>
              Effect.gen(function* () {
                const current = yield* SubscriptionRef.get(supervisor.session);
                return (
                  Option.isSome(current) &&
                  current.value === session &&
                  (yield* Ref.get(awaitingCompletion)) === "replay"
                );
              }),
            ),
          ),
        ),
      },
    ).pipe(Stream.runForEachArray(applySessionItems)),
  );
  yield* SubscriptionRef.changes(supervisor.state).pipe(
    Stream.runForEach((connectionState) => {
      switch (connectionProjectionPhase(connectionState)) {
        case "synchronizing":
          return setSynchronizing;
        case "disconnected":
          return setDisconnected;
        case "ready":
          return setReady;
      }
    }),
    Effect.forkScoped,
  );

  return state;
});

function shellStateChanges(environmentId: EnvironmentId) {
  return followStreamInEnvironment(
    environmentId,
    Stream.unwrap(makeEnvironmentShellState().pipe(Effect.map(SubscriptionRef.changes))),
  );
}

export interface EnvironmentShellSummary {
  readonly hasSnapshot: boolean;
  readonly hasSynchronizingShell: boolean;
  readonly hasCachedShell: boolean;
  readonly hasLiveShell: boolean;
  readonly firstError: string | null;
}

const EMPTY_ENVIRONMENT_SHELL_SUMMARY: EnvironmentShellSummary = Object.freeze({
  hasSnapshot: false,
  hasSynchronizingShell: false,
  hasCachedShell: false,
  hasLiveShell: false,
  firstError: null,
});

const EMPTY_SERVER_CONFIGS: ReadonlyMap<EnvironmentId, ServerConfig> = new Map();

function shellSummariesEqual(
  left: EnvironmentShellSummary,
  right: EnvironmentShellSummary,
): boolean {
  return (
    left.hasSnapshot === right.hasSnapshot &&
    left.hasSynchronizingShell === right.hasSynchronizingShell &&
    left.hasCachedShell === right.hasCachedShell &&
    left.hasLiveShell === right.hasLiveShell &&
    left.firstError === right.firstError
  );
}

function mapsEqual<K, V>(left: ReadonlyMap<K, V>, right: ReadonlyMap<K, V>): boolean {
  if (left.size !== right.size) {
    return false;
  }
  for (const [key, value] of left) {
    if (right.get(key) !== value) {
      return false;
    }
  }
  return true;
}

export function createEnvironmentShellSummaryAtom(input: {
  readonly catalogValueAtom: Atom.Atom<EnvironmentCatalogState>;
  readonly shellStateValueAtom: (environmentId: EnvironmentId) => Atom.Atom<EnvironmentShellState>;
}) {
  let previousSummary = EMPTY_ENVIRONMENT_SHELL_SUMMARY;
  return Atom.make((get) => {
    let hasSnapshot = false;
    let hasSynchronizingShell = false;
    let hasCachedShell = false;
    let hasLiveShell = false;
    let firstError: string | null = null;

    for (const environmentId of enabledEnvironmentIds(get(input.catalogValueAtom))) {
      const state = get(input.shellStateValueAtom(environmentId));
      hasSynchronizingShell ||= state.status === "synchronizing";
      hasCachedShell ||= state.status === "cached";
      hasLiveShell ||= state.status === "live";
      if (firstError === null) {
        firstError = Option.getOrNull(state.error);
      }
      if (Option.isNone(state.snapshot)) {
        continue;
      }
      hasSnapshot = true;
    }

    const next: EnvironmentShellSummary = {
      hasSnapshot,
      hasSynchronizingShell,
      hasCachedShell,
      hasLiveShell,
      firstError,
    };
    if (shellSummariesEqual(previousSummary, next)) {
      return previousSummary;
    }
    previousSummary = next;
    return previousSummary;
  }).pipe(Atom.withLabel("environment-shell-summary"));
}

export function createEnvironmentServerConfigsAtom(input: {
  readonly catalogValueAtom: Atom.Atom<EnvironmentCatalogState>;
  readonly serverConfigValueAtom: (environmentId: EnvironmentId) => Atom.Atom<ServerConfig | null>;
}) {
  let previousServerConfigs = EMPTY_SERVER_CONFIGS;
  return Atom.make((get) => {
    const next = new Map<EnvironmentId, ServerConfig>();
    for (const environmentId of enabledEnvironmentIds(get(input.catalogValueAtom))) {
      const config = get(input.serverConfigValueAtom(environmentId));
      if (config !== null) {
        next.set(environmentId, config);
      }
    }
    if (mapsEqual(previousServerConfigs, next)) {
      return previousServerConfigs;
    }
    previousServerConfigs = next;
    return previousServerConfigs;
  }).pipe(Atom.withLabel("environment-server-configs"));
}

export function createEnvironmentShellAtoms<R, E>(
  runtime: Atom.AtomRuntime<
    | EnvironmentRegistry.EnvironmentRegistry
    | Persistence.EnvironmentCacheStore
    | ShellSnapshotLoader.ShellSnapshotLoader
    | R,
    E
  >,
) {
  const stateAtom = Atom.family((environmentId: EnvironmentId) =>
    runtime.atom(shellStateChanges(environmentId), {
      initialValue: EMPTY_SHELL_STATE,
    }),
  );

  const stateValueAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) =>
      Option.getOrElse(AsyncResult.value(get(stateAtom(environmentId))), () => EMPTY_SHELL_STATE),
    ).pipe(Atom.withLabel(`environment-shell-state-value:${environmentId}`)),
  );

  return {
    stateAtom,
    stateValueAtom,
  };
}

export * from "./models.ts";
export * from "./shellCommands.ts";
export * from "./shellReducer.ts";
export * as ShellSnapshotLoader from "./shellSnapshotHttp.ts";
export * from "./snapshots.ts";
