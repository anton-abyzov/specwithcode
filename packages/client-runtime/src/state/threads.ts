import { pendingQuestionsNeedHydration } from "./threadRequests.ts";
import {
  ORCHESTRATION_V2_WS_METHODS,
  type EnvironmentId as EnvironmentIdType,
  type OrchestrationV2ThreadDetailSnapshot,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadStreamItem,
  type ThreadId as ThreadIdType,
} from "@specweave-studio/contracts";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Scope from "effect/Scope";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { HttpClient } from "effect/http";
import { Atom, type AtomRegistry } from "effect/reactivity";

import * as RemoteEnvironmentAuthorization from "../authorization/service.ts";
import { RemoteEnvironmentAuthFetchError } from "../rpc/http.ts";
import * as EnvironmentRegistry from "../connection/registry.ts";
import { connectionProjectionPhase } from "../connection/model.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import * as ConnectionWakeups from "../connection/wakeups.ts";
import * as Persistence from "../platform/persistence.ts";
import { runCachePersistence } from "./cachePersistence.ts";
import * as ManagedRelay from "../relay/managedRelay.ts";
import { subscribeDynamic } from "../rpc/client.ts";
import type { RpcSession } from "../rpc/session.ts";
import { parseThreadKey, threadKey } from "./entities.ts";
import { applyOrchestrationV2ProjectionEvent } from "./orchestrationV2Projection.ts";
import { THREAD_SNAPSHOT_IDLE_TTL_MS } from "./threadRetention.ts";
import { followStreamInEnvironment } from "./runtime.ts";
import * as ThreadHistoryController from "./threadHistoryController.ts";
import { fetchEnvironmentThreadHistoryPage } from "./threadHistoryHttp.ts";
import {
  isRetryableThreadHistoryError,
  THREAD_HISTORY_ATTEMPT_TIMEOUTS_MS,
  THREAD_HISTORY_FAILED_MESSAGE,
  THREAD_HISTORY_RETRY_DELAYS_MS,
  THREAD_HISTORY_SLOW_AFTER_MS,
  threadHistoryErrorMessage,
} from "./threadHistoryRetry.ts";
import {
  applyHistoryPageMeta,
  clearActiveHistoryLoading,
  EMPTY_THREAD_HISTORY_META,
  isActiveHistoryRequestCursor,
  mergeOlderHistoryIntoProjection,
  mergeOlderMessagesIntoProjection,
  withoutSlowHistory,
  withWindowTurnStart,
  type ThreadHistoryMeta,
} from "./threadHistoryMerge.ts";
import * as ThreadSnapshotLoader from "./threadSnapshotHttp.ts";
import {
  EMPTY_ENVIRONMENT_THREAD_STATE,
  type EnvironmentThreadState,
  type EnvironmentThreadStatus,
} from "./threadState.ts";

const MISSING_THREAD_RELOAD_DELAY = "250 millis";
/**
 * How long a resumed subscription may go without any traffic while it waits
 * for the server's "synchronized" marker on a connected session. A busy server
 * that is still replaying events is left alone; one that has gone quiet may
 * have dropped the marker, and without a limit the thread would show
 * "Syncing messages..." forever.
 */
const THREAD_RESUME_COMPLETION_TIMEOUT_MS = 15_000;
export const THREAD_RESUME_COMPLETION_TIMEOUT =
  `${THREAD_RESUME_COMPLETION_TIMEOUT_MS} millis` as const;
/** Shown when a resume never confirmed it caught up; the stream keeps running. */
export const THREAD_RESUME_UNCONFIRMED_ERROR = "Could not confirm the latest messages.";

function statusWithoutLiveData(
  data: Option.Option<OrchestrationV2ThreadProjection>,
): EnvironmentThreadStatus {
  return Option.isSome(data) ? "cached" : "empty";
}

function formatThreadError(cause: Cause.Cause<unknown>): string {
  const error = Cause.squash(cause);
  return error instanceof Error && error.message.trim().length > 0
    ? error.message
    : "Could not synchronize the thread.";
}

function historyMetaFromCachedSnapshot(
  snapshot: OrchestrationV2ThreadDetailSnapshot,
): ThreadHistoryMeta {
  const historyCursor = snapshot.historyCursor ?? null;
  const hasMoreHistory = snapshot.hasMoreHistory ?? false;
  return {
    historyCursor,
    hasMoreHistory,
    loading: false,
    error: null,
    // Cache never stores expanded progressive history (load-earlier growth).
    expanded: false,
    latestLocalTurnOrdinal: snapshot.latestLocalTurnOrdinal ?? null,
    windowTurnStartKey: snapshot.windowTurnStartKey ?? null,
  };
}

function snapshotToPersist(
  snapshotSequence: number,
  projection: OrchestrationV2ThreadProjection,
  history: ThreadHistoryMeta,
  acceptsBoundedSnapshots: boolean,
): OrchestrationV2ThreadDetailSnapshot {
  // A complete bounded snapshot still proves paging support. Retain that evidence
  // so a thread that grows while closed can resume with a bounded fallback.
  if (acceptsBoundedSnapshots || history.hasMoreHistory || history.historyCursor !== null) {
    return {
      snapshotSequence,
      projection,
      historyCursor: history.historyCursor,
      hasMoreHistory: history.hasMoreHistory,
      latestLocalTurnOrdinal: history.latestLocalTurnOrdinal,
      ...(history.windowTurnStartKey === null
        ? {}
        : { windowTurnStartKey: history.windowTurnStartKey }),
    };
  }
  return { snapshotSequence, projection };
}

function shouldPersistThread(
  thread: OrchestrationV2ThreadProjection,
  history: ThreadHistoryMeta,
): boolean {
  // After the user loads older pages the in-memory timeline can grow large.
  // Keep those expanded projections out of the monolithic cache.
  if (history.expanded) {
    return false;
  }
  return !thread.runs.some(
    (run) => run.status === "preparing" || run.status === "starting" || run.status === "running",
  );
}

interface ThreadResumeSnapshot {
  readonly state: EnvironmentThreadState;
  readonly sequence: number;
  readonly persisted: boolean;
  readonly acceptsBoundedSnapshots?: boolean;
}

interface ThreadResumeCache {
  snapshot: ThreadResumeSnapshot | undefined;
  owner: object | undefined;
}

function matchesThreadSnapshot(
  current: ThreadResumeSnapshot,
  projection: OrchestrationV2ThreadProjection | null,
  sequence: number,
  history: Pick<
    ThreadHistoryMeta,
    "historyCursor" | "hasMoreHistory" | "latestLocalTurnOrdinal" | "windowTurnStartKey"
  >,
): boolean {
  if (current.sequence !== sequence || Option.getOrNull(current.state.data) !== projection)
    return false;
  const currentHistory = current.state.history;
  return (
    currentHistory.historyCursor === history.historyCursor &&
    currentHistory.hasMoreHistory === history.hasMoreHistory &&
    currentHistory.windowTurnStartKey === history.windowTurnStartKey &&
    (!(history.hasMoreHistory || history.historyCursor !== null) ||
      currentHistory.latestLocalTurnOrdinal === history.latestLocalTurnOrdinal)
  );
}

// A retained "live" state stays live: the cursor resume that follows only
// replays what the thread missed, and on servers that send the completion
// marker the first replayed event moves the status to "synchronizing" on its
// own. Downgrading here would flash a sync label on every return to a
// recently viewed thread.
function cachedThreadState(value: EnvironmentThreadState): EnvironmentThreadState {
  return {
    ...value,
    status:
      value.status === "deleted" || (value.status === "live" && Option.isSome(value.data))
        ? value.status
        : statusWithoutLiveData(value.data),
    error: Option.none(),
    history: { ...withoutSlowHistory(value.history), loading: false, error: null },
  };
}

export interface EnvironmentThreadStateOptions {
  /**
   * Completes once the environment lists this thread. A new chat's view can
   * load before its first message creates the thread; with this, that miss
   * waits for the thread instead of staying deleted until the view remounts.
   */
  readonly untilListed?: Effect.Effect<void>;
}

export const makeEnvironmentThreadState = Effect.fn("EnvironmentThreadState.make")(function* (
  threadId: ThreadIdType,
  resumeCache?: ThreadResumeCache,
  options?: EnvironmentThreadStateOptions,
) {
  const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
  const cache = yield* Persistence.EnvironmentCacheStore;
  const snapshotLoader = yield* ThreadSnapshotLoader.ThreadSnapshotLoader;
  const historyController = yield* Effect.serviceOption(
    ThreadHistoryController.ThreadHistoryController,
  );
  const httpClient = yield* Effect.serviceOption(HttpClient.HttpClient);
  const dpopSigner = yield* Effect.serviceOption(ManagedRelay.ManagedRelayDpopSigner);
  const remoteAuthorization = yield* Effect.serviceOption(
    RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization,
  );
  const wakeups = yield* Effect.serviceOption(ConnectionWakeups.ConnectionWakeups);
  const environmentId = supervisor.target.environmentId;
  const retained = resumeCache?.snapshot;
  const owner = {};
  if (resumeCache) resumeCache.owner = owner;
  const cached =
    retained === undefined
      ? yield* cache.loadThread(environmentId, threadId).pipe(
          Effect.catch((error) =>
            Effect.logWarning("Could not load cached thread.").pipe(
              Effect.annotateLogs({
                environmentId,
                threadId,
                error: error.message,
              }),
              Effect.as(Option.none<OrchestrationV2ThreadDetailSnapshot>()),
            ),
          ),
        )
      : Option.none<OrchestrationV2ThreadDetailSnapshot>();
  const cachedThread = Option.map(cached, (snapshot) => snapshot.projection);
  const initialState: EnvironmentThreadState = retained
    ? cachedThreadState(retained.state)
    : {
        data: cachedThread,
        status: statusWithoutLiveData(cachedThread),
        error: Option.none(),
        history: Option.match(cached, {
          onNone: () => EMPTY_THREAD_HISTORY_META,
          onSome: historyMetaFromCachedSnapshot,
        }),
      };
  const state = yield* SubscriptionRef.make(initialState);
  // Paging support belongs to the client, even when the initial HTTP request
  // fails. A bounded socket reset retains a cursor so history can be retried.
  const canLoadHistory = Option.isSome(httpClient) && Option.isSome(historyController);
  const acceptsBoundedSocketSnapshots = yield* Ref.make(canLoadHistory);
  // Only a UI that shows a long turn's earlier steps asks for it in pages.
  const boundLongTurns =
    canLoadHistory && Option.isSome(historyController) && historyController.value.boundLongTurns;
  // Seed the resume cursor from the cached snapshot so a warm cache can catch up
  // via `afterSequence` instead of re-downloading the full thread body.
  const initialSequence =
    retained?.sequence ??
    Option.match(cached, { onNone: () => 0, onSome: (snapshot) => snapshot.snapshotSequence });
  const lastSequence = yield* SubscriptionRef.make(initialSequence);
  let committed: ThreadResumeSnapshot = {
    state: initialState,
    sequence: initialSequence,
    persisted: retained?.persisted ?? Option.isSome(cached),
    acceptsBoundedSnapshots: canLoadHistory,
  };
  if (resumeCache?.owner === owner) resumeCache.snapshot = committed;
  const awaitingCompletion = yield* Ref.make(false);
  // The session on which the completion watchdog already resubscribed once
  // without the marker arriving. Cleared by the marker, a disconnect or a
  // stream error, so a new session or a fresh retry gets its own resubscribe.
  const completionTimedOutSession = yield* Ref.make<RpcSession | undefined>(undefined);
  // When this thread's stream last delivered anything, so the completion
  // watchdog measures silence rather than time since subscribing.
  const lastStreamActivityAt = yield* Ref.make(0);
  // Set when the watchdog marked the thread stale; the marker clears it.
  const completionUnconfirmed = yield* Ref.make(false);
  const applyLock = yield* Semaphore.make(1);
  // Save only completed data/cursor updates. A canceled scope must not cache
  // a cursor whose event has not reached the data yet.
  const remember = Effect.gen(function* () {
    const current = yield* SubscriptionRef.get(state);
    const sequence = yield* SubscriptionRef.get(lastSequence);
    committed = {
      state: current,
      sequence,
      acceptsBoundedSnapshots: yield* Ref.get(acceptsBoundedSocketSnapshots),
      persisted:
        committed.persisted &&
        matchesThreadSnapshot(committed, Option.getOrNull(current.data), sequence, current.history),
    };
    if (resumeCache?.owner === owner) resumeCache.snapshot = committed;
  });
  const persistence = yield* Queue.sliding<OrchestrationV2ThreadDetailSnapshot>(1);

  const persist = Effect.fn("EnvironmentThreadState.persist")(function* (
    snapshot: OrchestrationV2ThreadDetailSnapshot,
  ) {
    if (resumeCache !== undefined && resumeCache.owner !== owner) return;
    // A deletion can arrive while an older snapshot waits in the persistence queue.
    if (committed.state.status === "deleted") return;
    if (
      committed.persisted &&
      matchesThreadSnapshot(
        committed,
        snapshot.projection,
        snapshot.snapshotSequence,
        historyMetaFromCachedSnapshot(snapshot),
      )
    )
      return;
    yield* cache.saveThread(environmentId, snapshot).pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          if (
            !matchesThreadSnapshot(
              committed,
              snapshot.projection,
              snapshot.snapshotSequence,
              historyMetaFromCachedSnapshot(snapshot),
            )
          )
            return;
          committed = { ...committed, persisted: true };
          if (resumeCache?.owner === owner) resumeCache.snapshot = committed;
        }),
      ),
      Effect.catch((error) =>
        Effect.logWarning("Could not persist the thread cache.").pipe(
          Effect.annotateLogs({
            environmentId,
            threadId,
            error: error.message,
          }),
        ),
      ),
    );
  });

  yield* Effect.addFinalizer(() =>
    Effect.suspend(() => {
      const { state: current, sequence: snapshotSequence } = committed;
      return Option.match(current.data, {
        onNone: () => Effect.void,
        onSome: (projection) =>
          shouldPersistThread(projection, current.history)
            ? persist(
                snapshotToPersist(
                  snapshotSequence,
                  projection,
                  current.history,
                  committed.acceptsBoundedSnapshots === true,
                ),
              )
            : Effect.void,
      });
    }),
  );

  yield* runCachePersistence(persistence, persist).pipe(Effect.forkScoped);

  const setConnecting = SubscriptionRef.update(state, (current) =>
    current.status === "deleted" || Option.isSome(current.error)
      ? current
      : {
          ...current,
          status: "synchronizing" as const,
          error: Option.none(),
        },
  );
  const setReady = SubscriptionRef.update(state, (current) =>
    current.status === "live" || current.status === "deleted" || Option.isSome(current.error)
      ? current
      : {
          ...current,
          status: "synchronizing" as const,
          error: Option.none(),
        },
  );
  const setDisconnected = Effect.gen(function* () {
    yield* Ref.set(awaitingCompletion, false);
    yield* Ref.set(completionTimedOutSession, undefined);
    yield* SubscriptionRef.update(state, (current) => ({
      ...current,
      status: current.status === "deleted" ? current.status : statusWithoutLiveData(current.data),
    }));
  });
  const setStreamError = (message: string) =>
    Ref.set(awaitingCompletion, false).pipe(
      Effect.andThen(Ref.set(completionTimedOutSession, undefined)),
      Effect.andThen(Ref.set(completionUnconfirmed, false)),
      Effect.andThen(
        SubscriptionRef.update(state, (current) => ({
          ...current,
          status:
            current.status === "deleted" ? current.status : statusWithoutLiveData(current.data),
          error: Option.some(message),
        })),
      ),
    );

  const setThread = Effect.fn("EnvironmentThreadState.setThread")(function* (
    thread: OrchestrationV2ThreadProjection,
    options?: {
      /** Socket/full snapshots: drop progressive meta with the new timeline. */
      readonly resetHistory?: boolean;
      /**
       * Explicit progressive meta installed atomically with the projection
       * (bounded HTTP). Wins over resetHistory when both are supplied.
       */
      readonly history?: ThreadHistoryMeta;
    },
  ) {
    const waiting = yield* Ref.get(awaitingCompletion);
    // Atomic with concurrent history meta updates: never get-then-set the whole
    // state when only the projection changes. Bounded installs pass history so
    // projection + cursor persist together in one enqueue.
    const next = yield* SubscriptionRef.updateAndGet(state, (previous) => {
      const history =
        options?.history !== undefined
          ? options.history
          : options?.resetHistory === true
            ? EMPTY_THREAD_HISTORY_META
            : previous.history;
      return {
        ...previous,
        data: Option.some(thread),
        // Buffered values from a failed attempt can arrive after its error.
        status: Option.isSome(previous.error)
          ? ("cached" as const)
          : waiting
            ? ("synchronizing" as const)
            : ("live" as const),
        error: previous.error,
        history,
      };
    });
    // Active projections can update many times per second and retain large tool
    // payloads. Persist once the run settles so cache encoding stays off the
    // streaming path. Progressive meta rides along when the window is incomplete.
    if (shouldPersistThread(thread, next.history)) {
      const snapshotSequence = yield* SubscriptionRef.get(lastSequence);
      yield* Queue.offer(
        persistence,
        snapshotToPersist(
          snapshotSequence,
          thread,
          next.history,
          yield* Ref.get(acceptsBoundedSocketSnapshots),
        ),
      );
    }
  });

  const patchHistoryMeta = (patch: (history: ThreadHistoryMeta) => ThreadHistoryMeta) =>
    SubscriptionRef.update(state, (current) => ({
      ...current,
      history: patch(current.history),
    }));

  const setDeleted = Effect.fn("EnvironmentThreadState.setDeleted")(function* () {
    yield* Ref.set(awaitingCompletion, false);
    yield* SubscriptionRef.set(state, {
      data: Option.none(),
      status: "deleted",
      error: Option.none(),
      history: EMPTY_THREAD_HISTORY_META,
    });
    yield* remember;
    if (resumeCache !== undefined && resumeCache.owner !== owner) return;
    yield* cache.removeThread(environmentId, threadId).pipe(
      Effect.catch((error) =>
        Effect.logWarning("Could not remove the cached thread.").pipe(
          Effect.annotateLogs({
            environmentId,
            threadId,
            error: error.message,
          }),
        ),
      ),
    );
  });

  type EventItem = Extract<OrchestrationV2ThreadStreamItem, { kind: "event" }>;
  type SequencedItem = Extract<
    OrchestrationV2ThreadStreamItem,
    { kind: "event" | "unknown-event" }
  >;
  const applyEventsLocked = Effect.fn("EnvironmentThreadState.applyEventsLocked")(function* (
    items: ReadonlyArray<SequencedItem>,
  ) {
    const appliedSequence = yield* SubscriptionRef.get(lastSequence);
    let sequence = appliedSequence;
    const fresh: EventItem[] = [];
    for (const item of items) {
      if (item.sequence <= sequence) continue;
      // An event type from a newer server still moves the resume cursor past it.
      sequence = item.sequence;
      if (item.kind === "event") {
        fresh.push(item);
        continue;
      }
      yield* Effect.logDebug("Skipped a thread event type this client does not know.").pipe(
        Effect.annotateLogs({
          environmentId,
          threadId,
          // Bounded: the type comes from a newer server and is not validated here.
          eventType: item.eventType.slice(0, 64),
          sequence: item.sequence,
        }),
      );
    }
    if (sequence === appliedSequence) return;
    yield* SubscriptionRef.set(lastSequence, sequence);
    if (fresh.length === 0) return;

    const waiting = yield* Ref.get(awaitingCompletion);
    // Apply against the latest projection/history in one update so a concurrent
    // loadEarlier merge (or history-meta patch) cannot be clobbered by a stale
    // get-then-set rebuild.
    type EventApplyResult =
      | { readonly _tag: "noop" }
      | { readonly _tag: "delete" }
      | {
          readonly _tag: "applied";
          readonly projection: OrchestrationV2ThreadProjection;
          readonly history: ThreadHistoryMeta;
        };

    const applyEvent = (
      current: EnvironmentThreadState,
      item: EventItem,
    ): readonly [EventApplyResult, EnvironmentThreadState] => {
      if (current.status === "deleted") {
        return [{ _tag: "noop" }, current];
      }
      if (Option.isNone(current.data)) {
        return [
          item.event.type === "thread.deleted" ? { _tag: "delete" } : { _tag: "noop" },
          current,
        ];
      }
      if (item.event.type === "thread.deleted") {
        return [{ _tag: "delete" }, current];
      }

      // Incomplete progressive windows only (hasMore or open cursor). Do not
      // use expanded: it remains true after the last page as a cache marker.
      // Full/web and fully-loaded timelines keep default append-on-miss.
      const partial =
        current.history.hasMoreHistory || current.history.historyCursor !== null
          ? {
              partialTimeline: true as const,
              latestLocalTurnOrdinal: current.history.latestLocalTurnOrdinal,
            }
          : undefined;
      const next = applyOrchestrationV2ProjectionEvent(current.data.value, item.event, partial);
      // True no-op when the reducer deliberately returns the current projection
      // reference (e.g. dropped old partial-timeline turn-item). Do not clear
      // stream error/status or enqueue persistence.
      if (next === null || next === current.data.value) {
        return [{ _tag: "noop" }, current];
      }

      let history = current.history;
      if (partial !== undefined && item.event.type === "turn-item.updated") {
        const ordinal = item.event.payload.ordinal;
        const watermark = history.latestLocalTurnOrdinal;
        if (watermark === null || ordinal > watermark) {
          history = { ...history, latestLocalTurnOrdinal: ordinal };
        }
      }

      const updated: EnvironmentThreadState = {
        ...current,
        data: Option.some(next),
        status: waiting ? "synchronizing" : "live",
        error: Option.none(),
        history,
      };
      return [{ _tag: "applied", projection: next, history: updated.history }, updated];
    };

    const result = yield* SubscriptionRef.modify(
      state,
      (current): readonly [EventApplyResult, EnvironmentThreadState] => {
        let result: EventApplyResult = { _tag: "noop" };
        for (const item of fresh) {
          const [applied, next] = applyEvent(current, item);
          current = next;
          if (applied._tag !== "noop") result = applied;
          if (applied._tag === "delete") break;
        }
        return [result, current];
      },
    );

    if (result._tag === "delete") {
      yield* setDeleted();
      return;
    }
    if (result._tag === "applied" && shouldPersistThread(result.projection, result.history)) {
      const snapshotSequence = yield* SubscriptionRef.get(lastSequence);
      yield* Queue.offer(
        persistence,
        snapshotToPersist(
          snapshotSequence,
          result.projection,
          result.history,
          yield* Ref.get(acceptsBoundedSocketSnapshots),
        ),
      );
    }
  });

  const applyItemLocked = Effect.fn("EnvironmentThreadState.applyItemLocked")(function* (
    item: OrchestrationV2ThreadStreamItem,
  ) {
    if (item.kind === "synchronized") {
      yield* Ref.set(awaitingCompletion, false);
      yield* Ref.set(completionTimedOutSession, undefined);
      // The marker settles an unconfirmed resume, so its stale error goes too.
      const unconfirmed = yield* Ref.getAndSet(completionUnconfirmed, false);
      yield* SubscriptionRef.update(state, (current) =>
        Option.isSome(current.data) &&
        current.status !== "deleted" &&
        (Option.isNone(current.error) || unconfirmed)
          ? { ...current, status: "live" as const, error: Option.none() }
          : current,
      );
      return;
    }

    if (item.kind === "snapshot") {
      yield* SubscriptionRef.set(lastSequence, item.snapshotSequence);
      const hasProgressiveHistory =
        item.historyCursor !== undefined ||
        item.hasMoreHistory !== undefined ||
        item.latestLocalTurnOrdinal !== undefined;
      // Bounded socket fallbacks carry their cursor. Legacy-compatible full
      // snapshots omit these fields and still replace progressive state.
      const windowed = hasProgressiveHistory
        ? withWindowTurnStart(item.projection, item.windowTurnStart)
        : { projection: item.projection, key: null };
      yield* setThread(
        windowed.projection,
        hasProgressiveHistory
          ? {
              history: {
                historyCursor: item.historyCursor ?? null,
                hasMoreHistory: item.hasMoreHistory ?? false,
                loading: false,
                error: null,
                expanded: false,
                latestLocalTurnOrdinal: item.latestLocalTurnOrdinal ?? null,
                windowTurnStartKey: windowed.key,
              },
            }
          : { resetHistory: true },
      );
      return;
    }

    yield* applyEventsLocked([item]);
  });

  const applyItems = Effect.fn("EnvironmentThreadState.applyItems")(function* (
    items: ReadonlyArray<OrchestrationV2ThreadStreamItem>,
  ) {
    yield* Ref.set(lastStreamActivityAt, yield* Clock.currentTimeMillis);
    yield* applyLock.withPermits(1)(
      Effect.gen(function* () {
        let events: SequencedItem[] = [];
        for (const item of items) {
          if (
            item.kind === "unknown-event" ||
            (item.kind === "event" && item.event.type !== "thread.deleted")
          ) {
            events.push(item);
            continue;
          }
          yield* applyEventsLocked(events);
          events = [];
          yield* applyItemLocked(item);
        }
        yield* applyEventsLocked(events);
        yield* remember;
      }),
    );
  });

  // The newest load-earlier request. A bounded snapshot that reinstalls the
  // same cursor clears `loading`; a click after that starts a new request on
  // that cursor, and the older one must stop retrying and stay silent.
  let latestHistoryRequest = 0;
  // The newest request's outcome, so a second click while it runs shares it.
  let historyRequestInFlight:
    | {
        readonly id: number;
        readonly done: Deferred.Deferred<ThreadHistoryController.ThreadHistoryLoadEarlierResult>;
      }
    | undefined;

  type HistoryClaim =
    | { readonly _tag: "noop" }
    | { readonly _tag: "busy" }
    | {
        readonly _tag: "join";
        readonly done: Deferred.Deferred<ThreadHistoryController.ThreadHistoryLoadEarlierResult>;
      }
    | { readonly _tag: "start"; readonly id: number; readonly cursor: string };

  const loadEarlier = Effect.fn("EnvironmentThreadState.loadEarlier")(function* () {
    const done = yield* Deferred.make<ThreadHistoryController.ThreadHistoryLoadEarlierResult>();
    // Check and claim in one state update, so two callers can never both see
    // `loading: false` and ask for the same cursor.
    const claim = yield* SubscriptionRef.modify(
      state,
      (current): readonly [HistoryClaim, EnvironmentThreadState] => {
        if (
          current.status === "deleted" ||
          Option.isNone(current.data) ||
          !current.history.hasMoreHistory ||
          current.history.historyCursor === null
        ) {
          return [{ _tag: "noop" }, current];
        }
        if (current.history.loading) {
          const running = historyRequestInFlight;
          return running !== undefined && running.id === latestHistoryRequest
            ? [{ _tag: "join", done: running.done }, current]
            : [{ _tag: "busy" }, current];
        }
        latestHistoryRequest += 1;
        historyRequestInFlight = { id: latestHistoryRequest, done };
        return [
          { _tag: "start", id: latestHistoryRequest, cursor: current.history.historyCursor },
          { ...current, history: { ...current.history, loading: true, error: null } },
        ];
      },
    );
    if (claim._tag === "noop") {
      return { _tag: "noop" } satisfies ThreadHistoryController.ThreadHistoryLoadEarlierResult;
    }
    if (claim._tag === "busy") {
      return { _tag: "busy" } satisfies ThreadHistoryController.ThreadHistoryLoadEarlierResult;
    }
    if (claim._tag === "join") return yield* Deferred.await(claim.done);

    // Completions/failures must no-op if a socket or new bounded snapshot
    // replaced progressive meta mid-flight, or a newer request took over.
    const requestCursor = claim.cursor;
    const requestId = claim.id;
    /** Whether this request still owns the history's loading state. */
    const ownsHistory = (history: ThreadHistoryMeta) =>
      requestId === latestHistoryRequest &&
      isActiveHistoryRequestCursor(requestCursor, history) &&
      history.loading;

    const runLoad = Effect.gen(function* () {
      const preparedOption = yield* SubscriptionRef.get(supervisor.prepared);
      if (Option.isNone(preparedOption) || Option.isNone(httpClient)) {
        const message = "Environment is not connected.";
        const stillCurrent = yield* SubscriptionRef.modify(
          state,
          (latest): readonly [boolean, EnvironmentThreadState] => {
            if (!ownsHistory(latest.history)) {
              return [false, latest];
            }
            return [
              true,
              {
                ...latest,
                history: { ...withoutSlowHistory(latest.history), loading: false, error: message },
              },
            ];
          },
        );
        if (!stillCurrent) {
          return { _tag: "noop" } satisfies ThreadHistoryController.ThreadHistoryLoadEarlierResult;
        }
        return {
          _tag: "error",
          message,
        } satisfies ThreadHistoryController.ThreadHistoryLoadEarlierResult;
      }

      const client = httpClient.value;
      const fetchPage = (timeoutMs: number) =>
        Effect.gen(function* () {
          // Each attempt uses the route the supervisor holds now. A reconnect may
          // have moved the machine, and a cleared route is never used again: its
          // address may now reach another host, which must not get the credential.
          const latestPrepared = yield* SubscriptionRef.get(supervisor.prepared);
          if (Option.isNone(latestPrepared)) {
            return yield* new RemoteEnvironmentAuthFetchError({
              message: "Environment is not connected.",
              cause: "route-cleared",
            });
          }
          return yield* fetchEnvironmentThreadHistoryPage({
            prepared: latestPrepared.value,
            threadId,
            cursor: requestCursor,
            signer: dpopSigner,
            remoteAuthorization,
            timeoutMs,
          });
        }).pipe(Effect.provideService(HttpClient.HttpClient, client), Effect.result);
      // Past the slow threshold, or on a retry, the timeline keeps its rows
      // and says the machine is slow instead of failing.
      const markSlow = SubscriptionRef.update(state, (latest) =>
        ownsHistory(latest.history) && latest.history.slow !== true
          ? { ...latest, history: { ...latest.history, slow: true } }
          : latest,
      );
      const slowTimer = yield* Effect.sleep(THREAD_HISTORY_SLOW_AFTER_MS).pipe(
        Effect.andThen(markSlow),
        Effect.forkChild,
      );

      let pageResult = yield* fetchPage(THREAD_HISTORY_ATTEMPT_TIMEOUTS_MS[0]);
      for (
        let attempt = 1;
        attempt < THREAD_HISTORY_ATTEMPT_TIMEOUTS_MS.length &&
        Result.isFailure(pageResult) &&
        isRetryableThreadHistoryError(pageResult.failure);
        attempt += 1
      ) {
        yield* markSlow;
        yield* Effect.sleep(THREAD_HISTORY_RETRY_DELAYS_MS[attempt - 1] ?? 0);
        const latest = yield* SubscriptionRef.get(state);
        if (!ownsHistory(latest.history)) {
          yield* Fiber.interrupt(slowTimer);
          return { _tag: "noop" } satisfies ThreadHistoryController.ThreadHistoryLoadEarlierResult;
        }
        pageResult = yield* fetchPage(THREAD_HISTORY_ATTEMPT_TIMEOUTS_MS[attempt] ?? 0);
      }
      yield* Fiber.interrupt(slowTimer);

      if (Result.isFailure(pageResult)) {
        const message = threadHistoryErrorMessage(pageResult.failure);
        // Only mark error while this request still owns the history. Leave
        // stream/status/error alone so concurrent live updates stay intact.
        const stillCurrent = yield* SubscriptionRef.modify(
          state,
          (latest): readonly [boolean, EnvironmentThreadState] => {
            if (!ownsHistory(latest.history)) {
              return [false, latest];
            }
            return [
              true,
              {
                ...latest,
                history: { ...withoutSlowHistory(latest.history), loading: false, error: message },
              },
            ];
          },
        );
        if (!stillCurrent) {
          return { _tag: "noop" } satisfies ThreadHistoryController.ThreadHistoryLoadEarlierResult;
        }
        return {
          _tag: "error",
          message,
        } satisfies ThreadHistoryController.ThreadHistoryLoadEarlierResult;
      }

      const page = pageResult.success;
      const waiting = yield* Ref.get(awaitingCompletion);
      // Single atomic merge against whatever is current after the await so a
      // concurrent applyItem cannot be clobbered by a stale get/set pair.
      return yield* applyLock.withPermits(1)(
        SubscriptionRef.modify(
          state,
          (
            latest,
          ): readonly [
            ThreadHistoryController.ThreadHistoryLoadEarlierResult,
            EnvironmentThreadState,
          ] => {
            // Stale page: socket/full snapshot or newer bounded install changed the
            // progressive cursor while this request was in flight. Never mutate the
            // replacement meta (including deleted/empty installs).
            if (!ownsHistory(latest.history)) {
              return [{ _tag: "noop" }, latest];
            }
            if (Option.isNone(latest.data) || latest.status === "deleted") {
              return [
                { _tag: "noop" },
                {
                  ...latest,
                  history: EMPTY_THREAD_HISTORY_META,
                },
              ];
            }

            const merged = mergeOlderMessagesIntoProjection(
              mergeOlderHistoryIntoProjection(
                latest.data.value,
                page.items,
                latest.history.windowTurnStartKey,
              ),
              page.messages,
            );
            const history = applyHistoryPageMeta(latest.history, page);
            return [
              { _tag: "loaded" },
              {
                ...latest,
                data: Option.some(merged),
                status: waiting
                  ? ("synchronizing" as const)
                  : latest.status === "live"
                    ? ("live" as const)
                    : latest.status,
                history,
              },
            ];
          },
        ).pipe(Effect.tap(() => remember)),
      );
    });

    // On Effect interruption only: clear loading when this request cursor is
    // still active. Never mutate stream status/error from the interrupt path.
    return yield* runLoad.pipe(
      // Whatever ends the request (an answer, an interrupt or a defect), a
      // request that still owns the history never leaves it loading.
      Effect.onExit((exit) =>
        SubscriptionRef.update(state, (latest) => {
          if (requestId !== latestHistoryRequest) return latest;
          const cleared = clearActiveHistoryLoading(requestCursor, latest.history);
          if (cleared === latest.history) return latest;
          return {
            ...latest,
            history:
              exit._tag === "Failure" && !Cause.hasInterruptsOnly(exit.cause)
                ? { ...cleared, error: THREAD_HISTORY_FAILED_MESSAGE }
                : cleared,
          };
        }).pipe(
          Effect.andThen(Deferred.done(done, exit)),
          Effect.andThen(
            Effect.sync(() => {
              if (historyRequestInFlight?.id === requestId) historyRequestInFlight = undefined;
            }),
          ),
        ),
      ),
    );
  });

  if (Option.isSome(historyController)) {
    const scope = yield* Scope.Scope;
    const registration = yield* historyController.value.register(environmentId, threadId, {
      loadEarlier: () => loadEarlier().pipe(Effect.forkIn(scope), Effect.flatMap(Fiber.join)),
    });
    yield* Effect.addFinalizer(() => historyController.value.unregister(registration));
  }

  yield* SubscriptionRef.changes(supervisor.state).pipe(
    Stream.runForEach((connectionState) => {
      switch (connectionProjectionPhase(connectionState)) {
        case "synchronizing":
          return setConnecting;
        case "disconnected":
          return setDisconnected;
        case "ready":
          return setReady;
      }
    }),
    Effect.forkScoped,
  );

  const foregroundResubscriptions = Option.match(wakeups, {
    onNone: () => Stream.never,
    onSome: (service) =>
      service.changes.pipe(Stream.filter(ConnectionWakeups.shouldResubscribeAfterWakeup)),
  });

  // Only the first subscription after a warm live resume keeps the retained
  // status. A replacement session or foreground resubscribe on the same scope
  // may have missed events, so those show sync progress until confirmed.
  const resumingLive = yield* Ref.make(initialState.status === "live");
  const markSynchronizing = Effect.gen(function* () {
    if (yield* Ref.get(resumingLive)) return;
    // Connection notifications do not establish that a terminated load restarted.
    // Clear its diagnostic only when this subscription actually tries again.
    yield* SubscriptionRef.update(state, (current) =>
      current.status === "deleted"
        ? current
        : { ...current, status: "synchronizing" as const, error: Option.none() },
    );
  });

  // A missing thread parks here. A new chat's view can load before its first
  // message creates the thread, so when the environment lists it, load again;
  // the pause keeps a list that runs ahead of the snapshot from spinning.
  const reloadOnceListed = Effect.gen(function* () {
    if (options?.untilListed === undefined) return yield* Effect.never;
    yield* options.untilListed;
    yield* Effect.sleep(MISSING_THREAD_RELOAD_DELAY);
    yield* SubscriptionRef.update(state, (value) =>
      value.status === "deleted"
        ? { ...EMPTY_ENVIRONMENT_THREAD_STATE, status: "synchronizing" as const }
        : value,
    );
  });

  // Completion watchdog. A resumed subscription that asked for the
  // "synchronized" marker and then goes quiet for the timeout without it, on
  // the same connected session, subscribes again from the latest applied
  // sequence. A server still replaying events is never interrupted: every
  // applied item restarts the wait. If the retry also goes quiet without the
  // marker, the thread is shown as possibly out of date rather than live,
  // because only the server's marker proves it caught up; the stream keeps
  // running and a late marker still turns it live.
  const watchdogScope = yield* Scope.Scope;
  const watchdogResubscriptions = yield* Queue.unbounded<void>();
  const completionWatchdog = yield* Ref.make<Fiber.Fiber<void> | undefined>(undefined);
  const armCompletionWatchdog = Effect.fn("EnvironmentThreadState.armCompletionWatchdog")(
    function* (session: RpcSession) {
      const previous = yield* Ref.getAndSet(completionWatchdog, undefined);
      if (previous !== undefined) yield* Fiber.interrupt(previous);
      yield* Ref.set(lastStreamActivityAt, yield* Clock.currentTimeMillis);
      const watchdog = yield* Effect.gen(function* () {
        for (;;) {
          const quietMs = (yield* Clock.currentTimeMillis) - (yield* Ref.get(lastStreamActivityAt));
          if (quietMs >= THREAD_RESUME_COMPLETION_TIMEOUT_MS) break;
          yield* Effect.sleep(THREAD_RESUME_COMPLETION_TIMEOUT_MS - quietMs);
        }
        if (!(yield* Ref.get(awaitingCompletion))) return;
        const currentSession = yield* SubscriptionRef.get(supervisor.session);
        if (Option.isNone(currentSession) || currentSession.value !== session) return;
        if ((yield* Ref.getAndSet(completionTimedOutSession, session)) === session) {
          yield* Effect.logWarning(
            "Thread resume never confirmed synchronization; showing it as possibly out of date.",
            { threadId },
          );
          yield* applyLock.withPermits(1)(
            Effect.gen(function* () {
              if (!(yield* Ref.get(awaitingCompletion))) return;
              // Only an error set here is unconfirmed: the marker must not
              // clear an error that something else already reported.
              const marked = yield* SubscriptionRef.modify(state, (current) =>
                current.status === "deleted" || Option.isSome(current.error)
                  ? [false, current]
                  : [true, { ...current, error: Option.some(THREAD_RESUME_UNCONFIRMED_ERROR) }],
              );
              if (marked) yield* Ref.set(completionUnconfirmed, true);
            }),
          );
          return;
        }
        yield* Effect.logWarning(
          "Thread resume did not confirm synchronization in time; subscribing again.",
          { threadId },
        );
        yield* Queue.offer(watchdogResubscriptions, undefined);
      }).pipe(Effect.forkIn(watchdogScope));
      yield* Ref.set(completionWatchdog, watchdog);
    },
  );

  yield* markSynchronizing;
  yield* Effect.forkScoped(
    subscribeDynamic(
      ORCHESTRATION_V2_WS_METHODS.subscribeThread,
      Effect.fn("EnvironmentThreadState.makeSubscribeInput")(function* (session) {
        let current = yield* SubscriptionRef.get(state);
        // A prior definitive miss (or delete event) already cleared this thread.
        // Do not open the socket against a known-missing id.
        if (current.status === "deleted") {
          yield* reloadOnceListed;
          current = yield* SubscriptionRef.get(state);
        }

        const supportsCompletionMarker = yield* session.initialConfig.pipe(
          Effect.map((config) => config.threadResumeCompletionMarker === true),
          Effect.orElseSucceed(() => false),
        );
        yield* Ref.set(awaitingCompletion, supportsCompletionMarker);
        yield* markSynchronizing;
        // A stale error that survived (a live resume keeps it) still waits for
        // the marker to clear it.
        if (Option.isNone((yield* SubscriptionRef.get(state)).error)) {
          yield* Ref.set(completionUnconfirmed, false);
        }
        yield* Ref.set(resumingLive, false);

        // An old bounded cache can resume at a current sequence while its
        // pending question's display card is absent. Refresh that read model
        // once per subscription too, without dropping its existing data.
        while (Option.isNone(current.data) || pendingQuestionsNeedHydration(current.data.value)) {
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
          const httpResult: ThreadSnapshotLoader.ThreadSnapshotLoadResult =
            yield* snapshotLoader.load(
              prepared,
              threadId,
              boundLongTurns ? { boundLongTurns: true } : undefined,
            );
          switch (httpResult._tag) {
            case "present": {
              if (canLoadHistory && httpResult.history !== undefined) {
                yield* Ref.set(acceptsBoundedSocketSnapshots, true);
              }
              // Atomic projection + progressive meta so a settled bounded window
              // never persists as a complete full-timeline cache entry. Socket
              // snapshots still go through applyItem (resetHistory).
              yield* applyLock.withPermits(1)(
                Effect.gen(function* () {
                  yield* SubscriptionRef.set(lastSequence, httpResult.snapshot.snapshotSequence);
                  const history: ThreadHistoryMeta =
                    httpResult.history !== undefined
                      ? {
                          historyCursor: httpResult.history.historyCursor,
                          hasMoreHistory: httpResult.history.hasMoreHistory,
                          loading: false,
                          error: null,
                          expanded: false,
                          latestLocalTurnOrdinal: httpResult.history.latestLocalTurnOrdinal ?? null,
                          windowTurnStartKey: httpResult.history.windowTurnStartKey ?? null,
                        }
                      : EMPTY_THREAD_HISTORY_META;
                  yield* setThread(httpResult.snapshot.projection, { history });
                  yield* remember;
                }),
              );
              current = yield* SubscriptionRef.get(state);
              break;
            }
            case "missing": {
              // Definitive HTTP 404: clear any stale cache and do not open or
              // retry a socket subscription against a known-missing id.
              yield* setDeleted();
              yield* reloadOnceListed;
              current = yield* SubscriptionRef.get(state);
              continue;
            }
            case "unavailable": {
              // Transient HTTP failure: fall through to the socket path.
              break;
            }
          }
          break;
        }

        const sequence = yield* SubscriptionRef.get(lastSequence);
        const canResume = Option.isSome(current.data);
        const acceptBoundedSnapshot = yield* Ref.get(acceptsBoundedSocketSnapshots);
        if (!supportsCompletionMarker && canResume) {
          yield* SubscriptionRef.update(state, (value) => ({
            ...value,
            status: value.status === "deleted" ? value.status : ("live" as const),
            error: Option.none(),
          }));
        }

        if (supportsCompletionMarker && canResume) {
          yield* armCompletionWatchdog(session);
        }

        return {
          threadId,
          ...(canResume ? { afterSequence: sequence } : {}),
          ...(supportsCompletionMarker ? { requestCompletionMarker: true as const } : {}),
          ...(acceptBoundedSnapshot ? { acceptBoundedSnapshot: true as const } : {}),
          ...(acceptBoundedSnapshot && boundLongTurns ? { boundLongTurns: true as const } : {}),
        };
      }),
      {
        onDefect: () => setStreamError("Could not synchronize the thread."),
        onExpectedFailure: (cause) => setStreamError(formatThreadError(cause)),
        retryExpectedFailureAfter: "250 millis",
        resubscribe: Stream.merge(
          foregroundResubscriptions,
          Stream.fromQueue(watchdogResubscriptions),
        ),
      },
    ).pipe(Stream.runForEachArray(applyItems)),
  );

  return state;
});

function threadStateChanges(
  environmentId: EnvironmentIdType,
  threadId: ThreadIdType,
  resumeCache?: ThreadResumeCache,
  options?: EnvironmentThreadStateOptions,
) {
  return followStreamInEnvironment(
    environmentId,
    Stream.unwrap(
      makeEnvironmentThreadState(threadId, resumeCache, options).pipe(
        Effect.map(SubscriptionRef.changes),
      ),
    ),
  );
}

/** Completes once `listedAtom` reads true, now or later. */
function untilAtomIsTrue(registry: AtomRegistry.AtomRegistry, listedAtom: Atom.Atom<boolean>) {
  return Effect.callback<void>((resume) => {
    let done = false;
    let unsubscribe: (() => void) | undefined;
    unsubscribe = registry.subscribe(
      listedAtom,
      (listed) => {
        if (!listed || done) return;
        done = true;
        unsubscribe?.();
        resume(Effect.void);
      },
      { immediate: true },
    );
    if (done) unsubscribe();
    return Effect.sync(() => unsubscribe?.());
  });
}

export function createEnvironmentThreadStateAtoms<R, E>(
  runtime: Atom.AtomRuntime<
    | EnvironmentRegistry.EnvironmentRegistry
    | Persistence.EnvironmentCacheStore
    | ThreadSnapshotLoader.ThreadSnapshotLoader
    | R,
    E
  >,
  options?: {
    /** Whether the environment lists the thread; lets a not-yet-created thread load later. */
    readonly threadListedAtom?: (
      environmentId: EnvironmentIdType,
      threadId: ThreadIdType,
    ) => Atom.Atom<boolean>;
  },
) {
  // Cache definitions must outlive collectible live-atom definitions. The
  // registry retains these nodes without retaining environment or RPC scopes.
  const resumeFamily = Atom.family((key: string) =>
    Atom.make((): ThreadResumeCache => ({
      snapshot: undefined,
      owner: undefined,
    })).pipe(
      Atom.setIdleTTL(THREAD_SNAPSHOT_IDLE_TTL_MS),
      Atom.withLabel(`environment-thread-resume:${key}`),
    ),
  );
  const family = Atom.family((key: string) => {
    const { environmentId, threadId } = parseThreadKey(key);
    const resumeAtom = resumeFamily(key);
    return runtime
      .atom(
        (get) => {
          get.mount(resumeAtom);
          const resume = get.once(resumeAtom);
          const listedAtom = options?.threadListedAtom?.(environmentId, threadId);
          const live = threadStateChanges(
            environmentId,
            threadId,
            resume,
            listedAtom === undefined
              ? undefined
              : { untilListed: untilAtomIsTrue(get.registry, listedAtom) },
          );
          return resume.snapshot === undefined
            ? live
            : Stream.concat(Stream.succeed(cachedThreadState(resume.snapshot.state)), live);
        },
        {
          initialValue: EMPTY_ENVIRONMENT_THREAD_STATE,
        },
      )
      .pipe(Atom.setIdleTTL(0), Atom.withLabel(`environment-thread-state:${key}`));
  });

  return {
    stateAtom: (environmentId: EnvironmentIdType, threadId: ThreadIdType) =>
      family(threadKey({ environmentId, threadId })),
  };
}

export * from "./archivedThreads.ts";
export * from "./checkpointDiff.ts";
export * as BoundedThreadSnapshotLoader from "./boundedThreadSnapshotHttp.ts";
export * as ThreadHistoryController from "./threadHistoryController.ts";
// Flat so consumers' inferred types can name it.
export type { ThreadHistoryLoadEarlierResult } from "./threadHistoryController.ts";
export * from "./threadHistoryMerge.ts";
export * from "./threadSnapshotHttp.ts";
export * from "./composerPathSearch.ts";
export * from "./threadCommands.ts";
export * from "./threadFeedback.ts";
export * from "./threadDetail.ts";
export * from "./threadShell.ts";
export * from "./threadState.ts";
