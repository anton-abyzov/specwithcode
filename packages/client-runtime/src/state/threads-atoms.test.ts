import {
  EnvironmentId,
  EventId,
  MessageId,
  ORCHESTRATION_V2_WS_METHODS,
  ThreadId,
  TurnItemId,
  type OrchestrationV2ThreadHistoryPage,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadDetailSnapshot,
  type OrchestrationV2ThreadStreamItem,
} from "@specweave-studio/contracts";
import { afterEach, describe, expect, it, vi } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { HttpClient, HttpClientResponse } from "effect/http";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { Atom, AtomRegistry } from "effect/reactivity";

import type { ConnectionCatalogEntry } from "../connection/catalog.ts";
import * as EnvironmentRegistry from "../connection/registry.ts";
import {
  AVAILABLE_CONNECTION_STATE,
  PrimaryConnectionTarget,
  type NetworkStatus,
  type PreparedConnection,
} from "../connection/model.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import * as Persistence from "../platform/persistence.ts";
import type { WsRpcProtocolClient } from "../rpc/protocol.ts";
import type { RpcSession } from "../rpc/session.ts";
import { createEnvironmentThreadDetailAtoms } from "./threadDetail.ts";
import { MAX_RETAINED_THREAD_SNAPSHOTS, THREAD_SNAPSHOT_IDLE_TTL_MS } from "./threadRetention.ts";
import { v2Projection, v2ThreadId } from "./orchestrationV2TestFixtures.ts";
import * as ThreadHistoryController from "./threadHistoryController.ts";
import { createEnvironmentThreadStateAtoms, type EnvironmentThreadState } from "./threads.ts";
import * as ThreadSnapshotLoader from "./threadSnapshotHttp.ts";

const TARGET = new PrimaryConnectionTarget({
  environmentId: EnvironmentId.make("environment-1"),
  label: "Test environment",
  httpBaseUrl: "https://environment.example.test",
  wsBaseUrl: "wss://environment.example.test",
});
const THREAD_ID = v2ThreadId;
const THREAD: OrchestrationV2ThreadProjection = {
  ...v2Projection,
  thread: { ...v2Projection.thread, title: "Cached thread" },
};
const SNAPSHOT: OrchestrationV2ThreadDetailSnapshot = { snapshotSequence: 7, projection: THREAD };

let listedRegistry: AtomRegistry.AtomRegistry | undefined;

const makeHarness = Effect.fn("TestThreadAtoms.makeHarness")(function* (options?: {
  readonly snapshot?: OrchestrationV2ThreadDetailSnapshot;
  readonly snapshotUnavailable?: boolean;
  /** The server answers 404 until this atom reads true, as for a chat not created yet. */
  readonly listedAtom?: Atom.Writable<boolean>;
}) {
  const subscriptions = yield* Queue.unbounded<{
    readonly afterSequence: number | undefined;
    readonly events: Queue.Queue<OrchestrationV2ThreadStreamItem>;
    readonly closed: Deferred.Deferred<void>;
  }>();
  const olderLoads = yield* Queue.unbounded<{
    readonly cursor: string | null;
    readonly response: Deferred.Deferred<OrchestrationV2ThreadHistoryPage>;
    readonly closed: Deferred.Deferred<void>;
  }>();
  const snapshot = options?.snapshot ?? SNAPSHOT;
  let httpLoads = 0;
  let diskLoads = 0;
  let opened = 0;
  let active = 0;
  const client = {
    [ORCHESTRATION_V2_WS_METHODS.subscribeThread]: (input: { readonly afterSequence?: number }) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const events = yield* Queue.unbounded<OrchestrationV2ThreadStreamItem>();
          const closed = yield* Deferred.make<void>();
          yield* Effect.acquireRelease(
            Effect.sync(() => {
              opened += 1;
              active += 1;
            }),
            () =>
              Effect.sync(() => {
                active -= 1;
              }).pipe(Effect.andThen(Deferred.succeed(closed, undefined))),
          );
          yield* Queue.offer(subscriptions, { afterSequence: input.afterSequence, events, closed });
          return Stream.fromQueue(events);
        }),
      ),
  } as unknown as WsRpcProtocolClient;
  const session: RpcSession = {
    client,
    initialConfig: Effect.succeed({
      threadResumeCompletionMarker: true,
      threadSnapshotPagination: true,
    } as never),
    subscribeServerConfig: (input) => client.subscribeServerConfig(input),
    ready: Effect.void,
    probe: Effect.void,
    closed: Effect.never,
  };
  const supervisor = EnvironmentSupervisor.EnvironmentSupervisor.of({
    target: TARGET,
    state: yield* SubscriptionRef.make(AVAILABLE_CONNECTION_STATE),
    session: yield* SubscriptionRef.make(Option.some(session)),
    prepared: yield* SubscriptionRef.make<Option.Option<PreparedConnection>>(
      Option.some({
        environmentId: TARGET.environmentId,
        label: TARGET.label,
        httpBaseUrl: TARGET.httpBaseUrl,
        socketUrl: TARGET.wsBaseUrl,
        httpAuthorization: null,
        target: TARGET,
      }),
    ),
    connect: Effect.void,
    disconnect: Effect.void,
    retryNow: Effect.void,
  });
  const environmentRegistry = EnvironmentRegistry.EnvironmentRegistry.of({
    entries: yield* SubscriptionRef.make<ReadonlyMap<EnvironmentId, ConnectionCatalogEntry>>(
      new Map(),
    ),
    networkStatus: yield* SubscriptionRef.make<NetworkStatus>("online"),
    start: Effect.void,
    register: () => Effect.die("Unexpected environment registration"),
    accountScope: yield* SubscriptionRef.make<string | null | undefined>(undefined),
    setAccount: () => Effect.void,
    assertKnownAddress: () => Effect.die("Unexpected address check"),
    registerPlatform: () => Effect.die("Unexpected environment registration"),
    reconcilePlatform: () => Effect.die("Unexpected environment reconciliation"),
    remove: () => Effect.die("Unexpected environment removal"),
    removeRoute: () => Effect.die("Unexpected route removal"),
    reorderRoutes: () => Effect.die("Unexpected route reorder"),
    removeRelayEnvironments: () => Effect.die("Unexpected environment removal"),
    retryNow: () => Effect.void,
    setEnabled: () => Effect.die("Unexpected environment toggle"),
    setCompatibility: () => Effect.die("Unexpected compatibility update"),
    state: () => SubscriptionRef.get(supervisor.state),
    stateChanges: () => SubscriptionRef.changes(supervisor.state),
    run: (_environmentId, effect) =>
      Effect.provideService(effect, EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
    runStream: (_environmentId, stream) =>
      Stream.provideService(stream, EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
    followStream: (_environmentId, stream) =>
      Stream.provideService(stream, EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
  });
  const historyController = yield* Effect.service(
    ThreadHistoryController.ThreadHistoryController,
  ).pipe(Effect.provide(ThreadHistoryController.layer));
  const historyHttpClient = HttpClient.make((request, url) =>
    Effect.gen(function* () {
      const response = yield* Deferred.make<OrchestrationV2ThreadHistoryPage>();
      const closed = yield* Deferred.make<void>();
      yield* Effect.addFinalizer(() => Deferred.succeed(closed, undefined));
      yield* Queue.offer(olderLoads, { cursor: url.searchParams.get("cursor"), response, closed });
      const page = yield* Deferred.await(response);
      return HttpClientResponse.fromWeb(request, Response.json(page));
    }).pipe(Effect.scoped),
  );
  const runtime = Atom.runtime(
    Layer.mergeAll(
      Layer.succeed(ThreadHistoryController.ThreadHistoryController, historyController),
      Layer.succeed(HttpClient.HttpClient, historyHttpClient),
      Layer.succeed(EnvironmentRegistry.EnvironmentRegistry, environmentRegistry),
      Layer.succeed(
        Persistence.EnvironmentCacheStore,
        Persistence.EnvironmentCacheStore.of({
          loadShell: () => Effect.succeedNone,
          saveShell: () => Effect.void,
          loadThread: () =>
            Effect.sync(() => {
              diskLoads += 1;
              return Option.none();
            }),
          saveThread: () => Effect.void,
          removeThread: () => Effect.void,
          loadServerConfig: () => Effect.succeedNone,
          saveServerConfig: () => Effect.void,
          loadVcsRefs: () => Effect.succeedNone,
          saveVcsRefs: () => Effect.void,
          removeVcsRefs: () => Effect.void,
          clearVcsRefs: () => Effect.void,
          clear: () => Effect.void,
        }),
      ),
      Layer.succeed(
        ThreadSnapshotLoader.ThreadSnapshotLoader,
        ThreadSnapshotLoader.ThreadSnapshotLoader.of({
          load: () =>
            Effect.sync(() => {
              httpLoads += 1;
              if (options?.snapshotUnavailable === true) {
                return { _tag: "unavailable" as const };
              }
              if (options?.listedAtom !== undefined && !listedRegistry?.get(options.listedAtom)) {
                return { _tag: "missing" as const };
              }
              return {
                _tag: "present" as const,
                snapshot,
                ...(snapshot.historyCursor === undefined
                  ? {}
                  : {
                      history: {
                        historyCursor: snapshot.historyCursor,
                        hasMoreHistory: snapshot.hasMoreHistory ?? false,
                        latestLocalTurnOrdinal: snapshot.latestLocalTurnOrdinal ?? null,
                      },
                    }),
              };
            }),
        }),
      ),
    ),
  );
  const listedAtom = options?.listedAtom;
  const raw = createEnvironmentThreadStateAtoms(
    runtime,
    listedAtom === undefined ? undefined : { threadListedAtom: () => listedAtom },
  );
  const details = createEnvironmentThreadDetailAtoms(raw.stateAtom);
  const ref = { environmentId: TARGET.environmentId, threadId: THREAD_ID };
  const stateAtom = details.stateAtom(ref);
  const makeRegistry = Effect.acquireRelease(
    Effect.sync(() => AtomRegistry.make({ defaultIdleTTL: 60_000, timeoutResolution: 1 })),
    (registry) => Effect.sync(() => registry.dispose()),
  );
  const registry = yield* makeRegistry;
  listedRegistry = registry;

  return {
    registry,
    makeRegistry,
    rawAtoms: raw,
    stateAtom,
    details,
    ref,
    subscriptions,
    olderLoads,
    loadEarlier: () => historyController.loadEarlier(TARGET.environmentId, THREAD_ID),
    counts: () => ({ httpLoads, diskLoads, opened, active }),
  };
});

function observeState(
  registry: AtomRegistry.AtomRegistry,
  atom: Atom.Atom<EnvironmentThreadState>,
  predicate: (state: EnvironmentThreadState) => boolean,
) {
  return AtomRegistry.toStream(registry, atom).pipe(
    Stream.filter(predicate),
    Stream.runHead,
    Effect.map(Option.getOrThrow),
  );
}

function currentThread(
  registry: AtomRegistry.AtomRegistry,
  atom: Atom.Atom<EnvironmentThreadState>,
) {
  return Option.getOrThrow(registry.get(atom).data);
}

describe("createEnvironmentThreadStateAtoms", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it.effect("shares one live stream and closes it after the last detail consumer leaves", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness();
      const unmountMessages = h.registry.mount(h.details.visibleTurnItemsAtom(h.ref));
      const first = yield* Queue.take(h.subscriptions);
      const unmountStatus = h.registry.mount(h.details.statusAtom(h.ref));
      expect(h.counts()).toEqual({ httpLoads: 1, diskLoads: 1, opened: 1, active: 1 });
      unmountMessages();
      yield* Queue.offer(first.events, { kind: "synchronized" });
      yield* observeState(h.registry, h.stateAtom, (state) => state.status === "live");
      expect(h.counts().active).toBe(1);
      unmountStatus();
      yield* Deferred.await(first.closed);
      expect(h.counts().active).toBe(0);
    }),
  );

  it.effect("loads a new chat once the shell lists it after a first 404", () =>
    Effect.gen(function* () {
      const listed = Atom.make(false);
      const h = yield* makeHarness({ listedAtom: listed });
      const unmount = h.registry.mount(h.stateAtom);
      yield* observeState(h.registry, h.stateAtom, (state) => state.status === "deleted");
      expect(h.counts().opened).toBe(0);

      h.registry.set(listed, true);
      const first = yield* Queue.take(h.subscriptions);
      yield* Queue.offer(first.events, { kind: "synchronized" });
      const state = yield* observeState(
        h.registry,
        h.stateAtom,
        (value) => value.status === "live",
      );
      expect(Option.isSome(state.data)).toBe(true);
      expect(h.counts()).toMatchObject({ httpLoads: 2, opened: 1, active: 1 });
      unmount();
      yield* Deferred.await(first.closed);
    }),
  );

  it.effect("keeps warm data and resumes a completed cursor without loading another snapshot", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness();
      const unmount = h.registry.mount(h.stateAtom);
      const first = yield* Queue.take(h.subscriptions);
      yield* Queue.offer(first.events, {
        kind: "event",
        sequence: 8,
        event: {
          id: EventId.make("metadata-1"),
          type: "thread.metadata-updated",
          threadId: THREAD_ID,
          occurredAt: THREAD.thread.updatedAt,
          payload: { ...THREAD.thread, title: "Retained title" },
        },
      });
      yield* Queue.offer(first.events, { kind: "synchronized" });
      yield* observeState(h.registry, h.stateAtom, (state) => state.status === "live");
      const before = currentThread(h.registry, h.stateAtom);
      unmount();
      yield* Deferred.await(first.closed);
      const remount = h.registry.mount(h.stateAtom);
      expect(currentThread(h.registry, h.stateAtom)).toBe(before);
      const next = yield* Queue.take(h.subscriptions);
      expect(next.afterSequence).toBe(8);
      expect(h.counts()).toEqual({ httpLoads: 1, diskLoads: 1, opened: 2, active: 1 });
      remount();
      yield* Deferred.await(next.closed);
    }),
  );

  it.effect("keeps warm data when the raw atom family's weak entry is collected", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness();
      const oldRaw = h.rawAtoms.stateAtom(TARGET.environmentId, THREAD_ID);
      const unmount = h.registry.mount(h.stateAtom);
      const first = yield* Queue.take(h.subscriptions);
      const latest = { ...THREAD, thread: { ...THREAD.thread, title: "Newer cached thread" } };
      yield* Queue.offer(first.events, {
        kind: "snapshot",
        snapshotSequence: 8,
        projection: latest,
      });
      yield* Queue.offer(first.events, { kind: "synchronized" });
      yield* observeState(h.registry, h.stateAtom, (value) => value.status === "live");
      unmount();
      yield* Deferred.await(first.closed);

      // Force the weak-family miss without depending on host GC timing.
      const deref = WeakRef.prototype.deref;
      vi.spyOn(WeakRef.prototype, "deref").mockImplementation(function (this: WeakRef<object>) {
        const value = deref.call(this);
        return value === oldRaw ? undefined : value;
      });
      const remount = h.registry.mount(h.stateAtom);
      expect(currentThread(h.registry, h.stateAtom)).toBe(latest);
      const next = yield* Queue.take(h.subscriptions);
      expect(next.afterSequence).toBe(8);
      expect(h.counts()).toEqual({ httpLoads: 1, diskLoads: 1, opened: 2, active: 1 });
      remount();
      yield* Deferred.await(next.closed);
    }),
  );

  it.effect("keeps cached snapshots local to each registry", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness();
      const unmount = h.registry.mount(h.stateAtom);
      const first = yield* Queue.take(h.subscriptions);
      unmount();
      yield* Deferred.await(first.closed);
      const otherRegistry = yield* h.makeRegistry;
      const unmountOther = otherRegistry.mount(h.stateAtom);
      const other = yield* Queue.take(h.subscriptions);
      expect(h.counts()).toEqual({ httpLoads: 2, diskLoads: 2, opened: 2, active: 1 });
      unmountOther();
      yield* Deferred.await(other.closed);
    }),
  );

  it.effect("releases the idle snapshot from the retention map when its atom expires", () =>
    Effect.gen(function* () {
      vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
      const h = yield* makeHarness();
      const unmount = h.registry.mount(h.stateAtom);
      const first = yield* Queue.take(h.subscriptions);
      expect(h.rawAtoms.retentionCounts(h.registry)).toEqual({ mounted: 1, idle: 0 });
      unmount();
      yield* Deferred.await(first.closed);
      yield* Effect.yieldNow;
      expect(h.rawAtoms.retentionCounts(h.registry)).toEqual({ mounted: 0, idle: 1 });
      yield* Effect.promise(() => vi.advanceTimersByTimeAsync(THREAD_SNAPSHOT_IDLE_TTL_MS + 1));
      expect(h.rawAtoms.retentionCounts(h.registry)).toEqual({ mounted: 0, idle: 0 });
      const remount = h.registry.mount(h.stateAtom);
      const next = yield* Queue.take(h.subscriptions);
      expect(h.counts()).toEqual({ httpLoads: 2, diskLoads: 2, opened: 2, active: 1 });
      remount();
      yield* Deferred.await(next.closed);
    }),
  );

  it.effect(
    "evicts the oldest idle thread snapshot once the per-registry retention cap is exceeded",
    () =>
      Effect.gen(function* () {
        const h = yield* makeHarness();
        const total = MAX_RETAINED_THREAD_SNAPSHOTS + 1;
        const threadIds = Array.from({ length: total }, (_, index) =>
          ThreadId.make(`thread-cap-${index}`),
        );

        for (const threadId of threadIds) {
          const atom = h.rawAtoms.stateAtom(TARGET.environmentId, threadId);
          const unmount = h.registry.mount(atom);
          const sub = yield* Queue.take(h.subscriptions);
          unmount();
          yield* Deferred.await(sub.closed);
          // Let the outer thread-state scope finalizer release ownership after the stream closes.
          yield* Effect.yieldNow;
        }

        // Opening thread #0 again must reload because it was evicted once cap+1 threads ran.
        const evictedAtom = h.rawAtoms.stateAtom(TARGET.environmentId, threadIds[0]!);
        const remountEvicted = h.registry.mount(evictedAtom);
        const evictedSub = yield* Queue.take(h.subscriptions);
        expect(h.counts().httpLoads).toBe(total + 1);
        remountEvicted();
        yield* Deferred.await(evictedSub.closed);

        // The most recently visited thread stays warm and skips an HTTP reload.
        const recentAtom = h.rawAtoms.stateAtom(TARGET.environmentId, threadIds[total - 1]!);
        const remountRecent = h.registry.mount(recentAtom);
        const recentSub = yield* Queue.take(h.subscriptions);
        expect(h.counts().httpLoads).toBe(total + 1);
        remountRecent();
        yield* Deferred.await(recentSub.closed);
      }),
  );

  it.effect(
    "does not self-evict a returning idle thread when MAX_RETAINED_THREAD_SNAPSHOTS other threads are mounted",
    () =>
      Effect.gen(function* () {
        const h = yield* makeHarness();
        const idleId = ThreadId.make("thread-returning-idle");
        const idleAtom = h.rawAtoms.stateAtom(TARGET.environmentId, idleId);
        const unmountIdle = h.registry.mount(idleAtom);
        const idleSub = yield* Queue.take(h.subscriptions);
        unmountIdle();
        yield* Deferred.await(idleSub.closed);

        // Mount MAX_RETAINED_THREAD_SNAPSHOTS other threads simultaneously so every
        // other retained entry is owned when the user returns to idleId.
        const ownedIds = Array.from({ length: MAX_RETAINED_THREAD_SNAPSHOTS }, (_, index) =>
          ThreadId.make(`thread-owned-${index}`),
        );
        const ownedUnmounts: Array<() => void> = [];
        const ownedSubs: Array<typeof idleSub> = [];
        for (const ownedId of ownedIds) {
          const atom = h.rawAtoms.stateAtom(TARGET.environmentId, ownedId);
          ownedUnmounts.push(h.registry.mount(atom));
          ownedSubs.push(yield* Queue.take(h.subscriptions));
        }

        // Returning to idleId must keep its warm snapshot (no extra HTTP load).
        const loadsBeforeReturn = h.counts().httpLoads;
        const remountIdle = h.registry.mount(idleAtom);
        const returnSub = yield* Queue.take(h.subscriptions);
        expect(h.counts().httpLoads).toBe(loadsBeforeReturn);
        remountIdle();
        yield* Deferred.await(returnSub.closed);

        for (let i = 0; i < ownedUnmounts.length; i += 1) {
          ownedUnmounts[i]!();
          yield* Deferred.await(ownedSubs[i]!.closed);
        }
      }),
  );

  it.effect("cancels older-page work on unmount and permits it again on a warm return", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness({
        snapshot: {
          ...SNAPSHOT,
          historyCursor: "older-1",
          hasMoreHistory: true,
        },
      });
      const unmount = h.registry.mount(h.stateAtom);
      const first = yield* Queue.take(h.subscriptions);
      const loading = yield* h.loadEarlier().pipe(Effect.forkScoped);
      const older = yield* Queue.take(h.olderLoads);
      expect(h.registry.get(h.stateAtom).history.loading).toBe(true);
      unmount();
      yield* Deferred.await(first.closed);
      yield* Deferred.await(older.closed);
      yield* Fiber.await(loading);
      const remount = h.registry.mount(h.stateAtom);
      const next = yield* Queue.take(h.subscriptions);
      expect(h.registry.get(h.stateAtom).history.loading).toBe(false);
      const retrying = yield* h.loadEarlier().pipe(Effect.forkScoped);
      const retried = yield* Queue.take(h.olderLoads);
      expect(retried.cursor).toBe("older-1");
      expect(h.counts().httpLoads).toBe(1);
      remount();
      yield* Deferred.await(next.closed);
      yield* Deferred.await(retried.closed);
      yield* Fiber.await(retrying);
    }),
  );

  it.effect(
    "merges older history after an HTTP failure falls back to a bounded socket snapshot",
    () =>
      Effect.gen(function* () {
        const h = yield* makeHarness({ snapshotUnavailable: true });
        const unmount = h.registry.mount(h.stateAtom);
        const subscription = yield* Queue.take(h.subscriptions);
        expect(subscription.afterSequence).toBeUndefined();

        yield* Queue.offer(subscription.events, {
          kind: "snapshot",
          snapshotSequence: 12,
          projection: THREAD,
          historyCursor: "socket-older-1",
          hasMoreHistory: true,
          latestLocalTurnOrdinal: 4,
        });
        yield* Queue.offer(subscription.events, { kind: "synchronized" });
        yield* observeState(
          h.registry,
          h.stateAtom,
          (state) => state.status === "live" && state.history.historyCursor === "socket-older-1",
        );

        const loading = yield* h.loadEarlier().pipe(Effect.forkScoped);
        const request = yield* Queue.take(h.olderLoads);
        expect(request.cursor).toBe("socket-older-1");
        const olderItem = {
          id: TurnItemId.make("socket-fallback-older-item"),
          type: "command_execution" as const,
          threadId: THREAD_ID,
          runId: null,
          nodeId: null,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 1,
          status: "completed" as const,
          title: "Earlier command",
          input: "pwd",
          output: "/workspace",
          exitCode: 0,
          startedAt: THREAD.thread.createdAt,
          completedAt: THREAD.thread.createdAt,
          updatedAt: THREAD.thread.createdAt,
        };
        const olderMessage = {
          id: MessageId.make("socket-fallback-older-message"),
          threadId: THREAD_ID,
          runId: null,
          nodeId: null,
          role: "user" as const,
          text: "Earlier request",
          attachments: [],
          streaming: false,
          createdBy: "user" as const,
          creationSource: "web" as const,
          createdAt: THREAD.thread.createdAt,
          updatedAt: THREAD.thread.createdAt,
        };
        yield* Deferred.succeed(request.response, {
          snapshotSequence: 12,
          items: [
            {
              position: 0,
              visibility: "local",
              sourceThreadId: THREAD_ID,
              sourceItemId: olderItem.id,
              item: olderItem,
            },
          ],
          nextCursor: null,
          hasMoreHistory: false,
          messages: [olderMessage],
        });
        expect(yield* Fiber.join(loading)).toEqual({ _tag: "loaded" });

        const state = h.registry.get(h.stateAtom);
        expect(
          Option.getOrThrow(state.data).visibleTurnItems.map((row) => row.sourceItemId),
        ).toEqual([olderItem.id]);
        // A view built from messages, such as the project coordinator, shows it too.
        expect(Option.getOrThrow(state.data).messages.map((message) => message.id)).toEqual([
          olderMessage.id,
          ...THREAD.messages.map((message) => message.id),
        ]);
        expect(state.history).toMatchObject({
          historyCursor: null,
          hasMoreHistory: false,
          loading: false,
          error: null,
          expanded: true,
          latestLocalTurnOrdinal: 4,
        });
        expect(h.counts().httpLoads).toBe(1);

        unmount();
        yield* Deferred.await(subscription.closed);
      }),
  );
});

it.effect.each([1, 16, 500])("publishes V2 message replay once per batch of %i", (batchSize) =>
  Effect.gen(function* () {
    const h = yield* makeHarness();
    const unmount = h.registry.mount(h.stateAtom);
    const first = yield* Queue.take(h.subscriptions);
    let updates = 0;
    const stop = h.registry.subscribe(
      Atom.map(h.stateAtom, (state) => Option.getOrNull(state.data)?.messages),
      () => updates++,
      {
        immediate: true,
      },
    );
    updates = 0;
    const events: OrchestrationV2ThreadStreamItem[] = Array.from({ length: 500 }, (_, index) => ({
      kind: "event",
      sequence: 8 + index,
      event: {
        id: EventId.make(`replay-${index}`),
        type: "message.updated",
        threadId: THREAD_ID,
        occurredAt: THREAD.thread.createdAt,
        payload: {
          id: MessageId.make("replayed-message"),
          threadId: THREAD_ID,
          runId: null,
          nodeId: null,
          role: "assistant",
          text: `${index},`,
          streaming: true,
          attachments: [],
          createdBy: "agent",
          creationSource: "provider",
          createdAt: THREAD.thread.createdAt,
          updatedAt: THREAD.thread.createdAt,
        },
      },
    }));
    for (let offset = 0; offset < events.length; offset += batchSize) {
      yield* Queue.offerAll(first.events, events.slice(offset, offset + batchSize));
      const last = Math.min(offset + batchSize, events.length) - 1;
      yield* observeState(
        h.registry,
        h.stateAtom,
        (state) => Option.getOrNull(state.data)?.messages[0]?.text === `${last},`,
      );
    }
    yield* Queue.offerAll(first.events, [events[499]!, events[0]!, { kind: "synchronized" }]);
    yield* observeState(h.registry, h.stateAtom, (state) => state.status === "live");
    expect(currentThread(h.registry, h.stateAtom).messages[0]?.text).toBe("499,");
    expect(updates).toBe(Math.ceil(500 / batchSize));
    stop();
    unmount();
    yield* Deferred.await(first.closed);
    const remount = h.registry.mount(h.stateAtom);
    const next = yield* Queue.take(h.subscriptions);
    expect(next.afterSequence).toBe(507);
    remount();
    yield* Deferred.await(next.closed);
  }),
);

it.effect("keeps snapshot boundaries and completion markers ordered inside a replay batch", () =>
  Effect.gen(function* () {
    const h = yield* makeHarness();
    const unmount = h.registry.mount(h.stateAtom);
    const first = yield* Queue.take(h.subscriptions);
    const title = (sequence: number, value: string): OrchestrationV2ThreadStreamItem => ({
      kind: "event",
      sequence,
      event: {
        id: EventId.make(`batch-title-${sequence}`),
        type: "thread.metadata-updated",
        threadId: THREAD_ID,
        occurredAt: THREAD.thread.updatedAt,
        payload: { ...THREAD.thread, title: value },
      },
    });
    yield* Queue.offerAll(first.events, [
      title(8, "Before snapshot"),
      {
        kind: "snapshot",
        snapshotSequence: 20,
        projection: THREAD,
        historyCursor: "older-batch",
        hasMoreHistory: true,
        latestLocalTurnOrdinal: 10,
      },
      title(21, "After snapshot"),
      title(19, "Stale replay"),
      { kind: "synchronized" },
    ]);
    const state = yield* observeState(h.registry, h.stateAtom, (value) => value.status === "live");
    expect(Option.getOrThrow(state.data).thread.title).toBe("After snapshot");
    expect(state.history.historyCursor).toBe("older-batch");
    expect(state.history.latestLocalTurnOrdinal).toBe(10);
    unmount();
    yield* Deferred.await(first.closed);
    const remount = h.registry.mount(h.stateAtom);
    const next = yield* Queue.take(h.subscriptions);
    expect(next.afterSequence).toBe(21);
    remount();
    yield* Deferred.await(next.closed);
  }),
);
