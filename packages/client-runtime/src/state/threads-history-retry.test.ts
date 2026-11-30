import {
  EnvironmentId,
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadStreamItem,
} from "@specweave-studio/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";
import { HttpClient } from "effect/http";

import {
  AVAILABLE_CONNECTION_STATE,
  PrimaryConnectionTarget,
  type PreparedConnection,
  type SupervisorConnectionState,
} from "../connection/model.ts";
import * as ConnectionWakeups from "../connection/wakeups.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import * as Persistence from "../platform/persistence.ts";
import type { WsRpcProtocolClient } from "../rpc/protocol.ts";
import type * as RpcSession from "../rpc/session.ts";
import { v2Projection, v2ThreadId } from "./orchestrationV2TestFixtures.ts";
import * as ThreadHistoryController from "./threadHistoryController.ts";
import {
  THREAD_HISTORY_ATTEMPT_TIMEOUTS_MS,
  THREAD_HISTORY_FAILED_MESSAGE,
  THREAD_HISTORY_RETRY_DELAYS_MS,
  THREAD_HISTORY_SLOW_AFTER_MS,
  THREAD_HISTORY_TIMEOUT_MESSAGE,
  THREAD_HISTORY_UNREACHABLE_MESSAGE,
  isRetryableThreadHistoryError,
  threadHistoryErrorMessage,
} from "./threadHistoryRetry.ts";
import { makeEnvironmentThreadState, type EnvironmentThreadState } from "./threads.ts";
import * as ThreadSnapshotLoader from "./threadSnapshotHttp.ts";
import * as RpcHttp from "../rpc/http.ts";

const TARGET = new PrimaryConnectionTarget({
  environmentId: EnvironmentId.make("environment-slow"),
  label: "Slow machine",
  httpBaseUrl: "https://slow.example.test",
  wsBaseUrl: "wss://slow.example.test",
});
const PREPARED: PreparedConnection = {
  environmentId: TARGET.environmentId,
  label: TARGET.label,
  httpBaseUrl: TARGET.httpBaseUrl,
  socketUrl: TARGET.wsBaseUrl,
  httpAuthorization: null,
  target: TARGET,
};
const CACHED_SEQUENCE = 7;
const PROJECTION: OrchestrationV2ThreadProjection = {
  ...v2Projection,
  thread: { ...v2Projection.thread, title: "Long remote thread" },
};

const OLDER_ITEM = {
  id: "item:older",
  threadId: v2ThreadId,
  runId: null,
  nodeId: null,
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  ordinal: 1,
  status: "completed",
  title: null,
  startedAt: "2026-11-30T21:00:00.000Z",
  completedAt: "2026-11-30T21:00:00.000Z",
  updatedAt: "2026-11-30T21:00:00.000Z",
  type: "command_execution",
  input: "pwd",
  output: "older history",
  exitCode: 0,
};

type Reply = "hang" | "page" | "missing" | "gateway" | "offline";

const pageBody = {
  snapshotSequence: CACHED_SEQUENCE,
  items: [
    {
      position: 0,
      visibility: "local",
      sourceThreadId: v2ThreadId,
      sourceItemId: OLDER_ITEM.id,
      item: OLDER_ITEM,
    },
  ],
  nextCursor: null,
  hasMoreHistory: false,
};

/** Answers the history endpoint through the app's real fetch-based client. */
function historyFetch(replies: ReadonlyArray<Reply>, requests: { count: number }) {
  return ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (!url.includes("/history")) return Promise.reject(new Error(`Unexpected ${url}`));
    const reply = replies[Math.min(requests.count, replies.length - 1)];
    requests.count += 1;
    switch (reply) {
      case "hang":
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        });
      case "missing":
        return Promise.resolve(
          Response.json(
            {
              _tag: "EnvironmentResourceNotFoundError",
              code: "not_found",
              reason: "thread_not_found",
              traceId: "trace-history-missing",
            },
            { status: 404 },
          ),
        );
      case "gateway":
        return Promise.resolve(new Response("Bad gateway", { status: 502 }));
      case "offline":
        return Promise.reject(new TypeError("fetch failed"));
      default:
        return Promise.resolve(Response.json(pageBody));
    }
  }) as typeof globalThis.fetch;
}

/**
 * A thread resumed from a warm cache that holds a bounded window, with a
 * history endpoint that answers each request as `replies` says.
 */
const makeSlowHarness = Effect.fn("TestThreadHistoryRetry.makeHarness")(function* (
  replies: ReadonlyArray<Reply>,
) {
  const inputs = yield* Queue.unbounded<OrchestrationV2ThreadStreamItem>();
  const requests = { count: 0 };
  const historyHttpClient = yield* HttpClient.HttpClient.pipe(
    Effect.provide(RpcHttp.layerRemoteHttpClient(historyFetch(replies, requests))),
  );
  const client = {
    [ORCHESTRATION_V2_WS_METHODS.subscribeThread]: () => Stream.fromQueue(inputs),
  } as unknown as WsRpcProtocolClient;
  const session: RpcSession.RpcSession = {
    client,
    initialConfig: Effect.succeed({} as never),
    subscribeServerConfig: (input) => client.subscribeServerConfig(input),
    ready: Effect.void,
    probe: Effect.void,
    closed: Effect.never,
  };
  const prepared = yield* SubscriptionRef.make<Option.Option<PreparedConnection>>(
    Option.some(PREPARED),
  );
  const supervisor = EnvironmentSupervisor.EnvironmentSupervisor.of({
    target: TARGET,
    state: yield* SubscriptionRef.make<SupervisorConnectionState>(AVAILABLE_CONNECTION_STATE),
    session: yield* SubscriptionRef.make<Option.Option<RpcSession.RpcSession>>(
      Option.some(session),
    ),
    prepared,
    connect: Effect.void,
    disconnect: Effect.void,
    retryNow: Effect.void,
  } satisfies EnvironmentSupervisor.EnvironmentSupervisor["Service"]);
  const cache = Persistence.EnvironmentCacheStore.of({
    loadShell: () => Effect.succeedNone,
    saveShell: () => Effect.void,
    loadThread: () =>
      Effect.succeedSome({
        snapshotSequence: CACHED_SEQUENCE,
        projection: PROJECTION,
        historyCursor: "window-cursor",
        hasMoreHistory: true,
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
  });
  const historyController = yield* ThreadHistoryController.ThreadHistoryController.pipe(
    Effect.provide(ThreadHistoryController.layer),
  );
  const threadState = yield* makeEnvironmentThreadState(v2ThreadId).pipe(
    Effect.provideService(EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
    Effect.provideService(Persistence.EnvironmentCacheStore, cache),
    Effect.provideService(
      ThreadSnapshotLoader.ThreadSnapshotLoader,
      ThreadSnapshotLoader.ThreadSnapshotLoader.of({
        load: () => Effect.succeed({ _tag: "unavailable" }),
      }),
    ),
    Effect.provideService(
      ConnectionWakeups.ConnectionWakeups,
      ConnectionWakeups.ConnectionWakeups.of({ changes: Stream.never }),
    ),
    Effect.provideService(HttpClient.HttpClient, historyHttpClient),
    Effect.provideService(ThreadHistoryController.ThreadHistoryController, historyController),
  );
  // A live event proves the warm window is installed and the stream resumed.
  const occurredAt = DateTime.makeUnsafe("2026-11-30T21:05:00.000Z");
  yield* Queue.offer(inputs, {
    kind: "event",
    sequence: CACHED_SEQUENCE + 1,
    event: {
      id: "event-title" as never,
      type: "thread.metadata-updated",
      threadId: v2ThreadId,
      occurredAt,
      payload: { ...PROJECTION.thread, title: "Long remote thread live", updatedAt: occurredAt },
    },
  } as OrchestrationV2ThreadStreamItem);
  yield* SubscriptionRef.changes(threadState).pipe(
    Stream.filter(
      (state) =>
        state.status === "live" &&
        Option.isSome(state.data) &&
        state.data.value.thread.title === "Long remote thread live",
    ),
    Stream.runHead,
  );
  return {
    threadState,
    inputs,
    prepared,
    requests: Effect.sync(() => requests.count),
    loadEarlier: () => historyController.loadEarlier(TARGET.environmentId, v2ThreadId),
  };
});

const current = (threadState: SubscriptionRef.SubscriptionRef<EnvironmentThreadState>) =>
  SubscriptionRef.get(threadState);

const settle = Effect.gen(function* () {
  for (let index = 0; index < 5; index += 1) yield* Effect.yieldNow;
});

describe("remote thread history on a slow machine", () => {
  it.effect("says the machine is slow, keeps the rows, and loads the page on a retry", () =>
    Effect.gen(function* () {
      const harness = yield* makeSlowHarness(["hang", "page"]);
      const before = Option.getOrThrow((yield* current(harness.threadState)).data);
      const load = yield* harness.loadEarlier().pipe(Effect.forkChild);
      yield* settle;
      expect((yield* current(harness.threadState)).history).toMatchObject({
        loading: true,
        error: null,
      });
      expect((yield* current(harness.threadState)).history.slow).toBeUndefined();

      yield* TestClock.adjust(THREAD_HISTORY_SLOW_AFTER_MS);
      yield* settle;
      const slow = yield* current(harness.threadState);
      expect(slow.history).toMatchObject({ loading: true, slow: true, error: null });
      // The rows already shown stay while the page is late.
      expect(Option.getOrThrow(slow.data).turnItems).toEqual(before.turnItems);

      // The first attempt times out, the pause passes, and the retry answers.
      yield* TestClock.adjust(
        THREAD_HISTORY_ATTEMPT_TIMEOUTS_MS[0] -
          THREAD_HISTORY_SLOW_AFTER_MS +
          THREAD_HISTORY_RETRY_DELAYS_MS[0],
      );
      expect(yield* Fiber.join(load)).toEqual({ _tag: "loaded" });
      const loaded = yield* current(harness.threadState);
      expect(loaded.history).toMatchObject({ loading: false, error: null, hasMoreHistory: false });
      expect(loaded.history.slow).toBeUndefined();
      expect(
        Option.getOrThrow(loaded.data).turnItems.some((item) => item.id === OLDER_ITEM.id),
      ).toBe(true);
      expect(yield* harness.requests).toBe(2);
    }),
  );

  it.effect("gives up calmly after every attempt times out, without the endpoint URL", () =>
    Effect.gen(function* () {
      const harness = yield* makeSlowHarness(["hang"]);
      const before = Option.getOrThrow((yield* current(harness.threadState)).data);
      const load = yield* harness.loadEarlier().pipe(Effect.forkChild);
      yield* settle;
      const total =
        THREAD_HISTORY_ATTEMPT_TIMEOUTS_MS.reduce((sum, ms) => sum + ms, 0) +
        THREAD_HISTORY_RETRY_DELAYS_MS.reduce((sum, ms) => sum + ms, 0);
      yield* TestClock.adjust(total - 1);
      yield* settle;
      expect((yield* current(harness.threadState)).history).toMatchObject({
        loading: true,
        slow: true,
      });
      yield* TestClock.adjust(1);
      expect(yield* Fiber.join(load)).toEqual({
        _tag: "error",
        message: THREAD_HISTORY_TIMEOUT_MESSAGE,
      });
      const failed = yield* current(harness.threadState);
      expect(failed.history).toMatchObject({
        loading: false,
        error: THREAD_HISTORY_TIMEOUT_MESSAGE,
        hasMoreHistory: true,
        historyCursor: "window-cursor",
      });
      expect(failed.history.slow).toBeUndefined();
      expect(failed.history.error).not.toContain("http");
      expect(Option.getOrThrow(failed.data).turnItems).toEqual(before.turnItems);
      expect(yield* harness.requests).toBe(THREAD_HISTORY_ATTEMPT_TIMEOUTS_MS.length);

      // The button asks again from the same cursor.
      const retry = yield* harness.loadEarlier().pipe(Effect.forkChild);
      yield* settle;
      expect((yield* current(harness.threadState)).history).toMatchObject({
        loading: true,
        error: null,
      });
      yield* TestClock.adjust(total);
      yield* Fiber.join(retry);
    }),
  );

  it.effect("never retries on a route the supervisor has dropped", () =>
    Effect.gen(function* () {
      const harness = yield* makeSlowHarness(["gateway", "page"]);
      const load = yield* harness.loadEarlier().pipe(Effect.forkChild);
      yield* settle;
      expect(yield* harness.requests).toBe(1);
      // A network change clears the route during the pause before the retry.
      yield* SubscriptionRef.set(harness.prepared, Option.none());
      yield* TestClock.adjust(THREAD_HISTORY_RETRY_DELAYS_MS[0]);
      expect(yield* Fiber.join(load)).toEqual({
        _tag: "error",
        message: "Environment is not connected.",
      });
      expect(yield* harness.requests).toBe(1);
    }),
  );

  it.effect("does not retry a declared answer such as a missing thread", () =>
    Effect.gen(function* () {
      const harness = yield* makeSlowHarness(["missing"]);
      const result = yield* harness.loadEarlier();
      expect(result._tag).toBe("error");
      expect(yield* harness.requests).toBe(1);
      const state = yield* current(harness.threadState);
      expect(state.history.loading).toBe(false);
      expect(state.history.slow).toBeUndefined();
      expect(state.history.error).not.toMatch(/https?:\/\//);
    }),
  );

  it.effect("a second click while a page is on its way joins it", () =>
    Effect.gen(function* () {
      const harness = yield* makeSlowHarness(["hang", "page"]);
      const first = yield* harness.loadEarlier().pipe(Effect.forkChild);
      yield* settle;
      const second = yield* harness.loadEarlier().pipe(Effect.forkChild);
      yield* settle;
      expect(yield* harness.requests).toBe(1);
      yield* TestClock.adjust(
        THREAD_HISTORY_ATTEMPT_TIMEOUTS_MS[0] + THREAD_HISTORY_RETRY_DELAYS_MS[0],
      );
      expect(yield* Fiber.join(first)).toEqual({ _tag: "loaded" });
      expect(yield* Fiber.join(second)).toEqual({ _tag: "loaded" });
      expect(yield* harness.requests).toBe(2);
    }),
  );

  it.effect("two callers at the same moment send one request", () =>
    Effect.gen(function* () {
      const harness = yield* makeSlowHarness(["hang", "page"]);
      const both = yield* Effect.all([harness.loadEarlier(), harness.loadEarlier()], {
        concurrency: "unbounded",
      }).pipe(Effect.forkChild);
      yield* settle;
      expect(yield* harness.requests).toBe(1);
      yield* TestClock.adjust(
        THREAD_HISTORY_ATTEMPT_TIMEOUTS_MS[0] + THREAD_HISTORY_RETRY_DELAYS_MS[0],
      );
      expect(yield* Fiber.join(both)).toEqual([{ _tag: "loaded" }, { _tag: "loaded" }]);
      expect(yield* harness.requests).toBe(2);
    }),
  );

  it.effect("a click after a new window arrives asks for the new cursor", () =>
    Effect.gen(function* () {
      const harness = yield* makeSlowHarness(["hang", "page"]);
      const first = yield* harness.loadEarlier().pipe(Effect.forkChild);
      yield* settle;
      yield* Queue.offer(harness.inputs, {
        kind: "snapshot",
        snapshotSequence: CACHED_SEQUENCE + 2,
        projection: PROJECTION,
        historyCursor: "newer-window-cursor",
        hasMoreHistory: true,
      } as OrchestrationV2ThreadStreamItem);
      yield* SubscriptionRef.changes(harness.threadState).pipe(
        Stream.filter((state) => state.history.historyCursor === "newer-window-cursor"),
        Stream.runHead,
      );
      expect(yield* harness.loadEarlier()).toEqual({ _tag: "loaded" });
      expect(yield* harness.requests).toBe(2);
      expect((yield* current(harness.threadState)).history).toMatchObject({
        loading: false,
        error: null,
        hasMoreHistory: false,
      });
      // The old request times out, sees it no longer owns the history, and stops.
      yield* TestClock.adjust(
        THREAD_HISTORY_ATTEMPT_TIMEOUTS_MS[0] + THREAD_HISTORY_RETRY_DELAYS_MS[0],
      );
      expect(yield* Fiber.join(first)).toEqual({ _tag: "noop" });
      expect(yield* harness.requests).toBe(2);
    }),
  );

  it.effect("stops retrying once a new window reinstalls the same cursor", () =>
    Effect.gen(function* () {
      const harness = yield* makeSlowHarness(["gateway"]);
      const load = yield* harness.loadEarlier().pipe(Effect.forkChild);
      yield* settle;
      expect(yield* harness.requests).toBe(1);
      // During the pause a bounded snapshot installs the same cursor and clears loading.
      yield* Queue.offer(harness.inputs, {
        kind: "snapshot",
        snapshotSequence: CACHED_SEQUENCE + 2,
        projection: PROJECTION,
        historyCursor: "window-cursor",
        hasMoreHistory: true,
      } as OrchestrationV2ThreadStreamItem);
      yield* SubscriptionRef.changes(harness.threadState).pipe(
        Stream.filter((state) => !state.history.loading),
        Stream.runHead,
      );
      yield* TestClock.adjust(THREAD_HISTORY_RETRY_DELAYS_MS.reduce((sum, ms) => sum + ms, 0));
      expect(yield* Fiber.join(load)).toEqual({ _tag: "noop" });
      expect(yield* harness.requests).toBe(1);
      const state = yield* current(harness.threadState);
      expect(state.history).toMatchObject({ loading: false, error: null });
      expect(state.history.slow).toBeUndefined();
    }),
  );

  it.effect.each([
    ["gateway", THREAD_HISTORY_FAILED_MESSAGE],
    ["offline", THREAD_HISTORY_UNREACHABLE_MESSAGE],
  ] as const)("retries a %s failure and loads the page", ([failure]) =>
    Effect.gen(function* () {
      const harness = yield* makeSlowHarness([failure, "page"]);
      const load = yield* harness.loadEarlier().pipe(Effect.forkChild);
      yield* settle;
      expect((yield* current(harness.threadState)).history).toMatchObject({
        loading: true,
        slow: true,
        error: null,
      });
      yield* TestClock.adjust(THREAD_HISTORY_RETRY_DELAYS_MS[0]);
      expect(yield* Fiber.join(load)).toEqual({ _tag: "loaded" });
      expect(yield* harness.requests).toBe(2);
    }),
  );

  it.effect.each([
    ["gateway", THREAD_HISTORY_FAILED_MESSAGE],
    ["offline", THREAD_HISTORY_UNREACHABLE_MESSAGE],
  ] as const)("ends a %s failure on a line without the URL", ([failure, message]) =>
    Effect.gen(function* () {
      const harness = yield* makeSlowHarness([failure]);
      const load = yield* harness.loadEarlier().pipe(Effect.forkChild);
      yield* settle;
      yield* TestClock.adjust(THREAD_HISTORY_RETRY_DELAYS_MS.reduce((sum, ms) => sum + ms, 0));
      expect(yield* Fiber.join(load)).toEqual({ _tag: "error", message });
      expect(yield* harness.requests).toBe(THREAD_HISTORY_ATTEMPT_TIMEOUTS_MS.length);
    }),
  );
});

describe("threadHistoryRetry", () => {
  it("retries timeouts and gateway answers, not authorization failures", () => {
    const timeout = new RpcHttp.RemoteEnvironmentAuthTimeoutError("https://x.test/history", 6_000);
    expect(isRetryableThreadHistoryError(timeout)).toBe(true);
    // An authorization failure shares the class but never reached the machine.
    const authorization = new RpcHttp.RemoteEnvironmentAuthFetchError({
      message: "Could not authorize the environment request.",
      cause: new Error("relay refused"),
    });
    expect(isRetryableThreadHistoryError(authorization)).toBe(false);
    // A relay that dropped before a credential was minted is worth another try.
    const relayDropped = new RpcHttp.RemoteEnvironmentAuthFetchError({
      message: "Could not authorize the environment request.",
      cause: { _tag: "ConnectionTransientError", reason: "timeout", detail: "Timed out" },
    });
    expect(isRetryableThreadHistoryError(relayDropped)).toBe(true);
    // A credential exchange that timed out reads as a timeout, not as unreachable.
    expect(threadHistoryErrorMessage(relayDropped)).toBe(THREAD_HISTORY_TIMEOUT_MESSAGE);
    const rateLimited = new RpcHttp.RemoteEnvironmentAuthFetchError({
      message: "Could not authorize the environment request.",
      cause: { _tag: "ConnectionTransientError", reason: "rate-limited", detail: "Slow down" },
    });
    expect(isRetryableThreadHistoryError(rateLimited)).toBe(false);
    // A status the relay sent, such as a proxy's 429, means it answered.
    const relayAnswered = new RpcHttp.RemoteEnvironmentAuthFetchError({
      message: "Could not authorize the environment request.",
      cause: { _tag: "ConnectionTransientError", reason: "relay-unavailable", detail: "429" },
    });
    expect(isRetryableThreadHistoryError(relayAnswered)).toBe(false);
    const relaySilent = new RpcHttp.RemoteEnvironmentAuthFetchError({
      message: "Could not authorize the environment request.",
      cause: {
        _tag: "ConnectionTransientError",
        reason: "relay-unavailable",
        detail: "fetch failed",
        relayUnreachable: true,
      },
    });
    expect(isRetryableThreadHistoryError(relaySilent)).toBe(true);
    expect(threadHistoryErrorMessage(relaySilent)).toBe(THREAD_HISTORY_UNREACHABLE_MESSAGE);
    // A machine waiting to approve this device answered; asking again changes nothing.
    const awaitingApproval = new RpcHttp.RemoteEnvironmentAuthFetchError({
      message: "Could not authorize the environment request.",
      cause: {
        _tag: "ConnectionTransientError",
        reason: "remote-unavailable",
        detail: "Approve this device on the machine.",
        deviceApprovalCode: "4821",
      },
    });
    expect(isRetryableThreadHistoryError(awaitingApproval)).toBe(false);
    expect(threadHistoryErrorMessage(awaitingApproval)).not.toBe(
      THREAD_HISTORY_UNREACHABLE_MESSAGE,
    );
    expect(threadHistoryErrorMessage(authorization)).toBe(
      "Could not authorize the environment request.",
    );
    expect(
      isRetryableThreadHistoryError({
        _tag: "RemoteEnvironmentAuthUndeclaredStatusError",
        status: 504,
      }),
    ).toBe(true);
    expect(
      isRetryableThreadHistoryError({
        _tag: "RemoteEnvironmentAuthUndeclaredStatusError",
        status: 418,
      }),
    ).toBe(false);
    expect(isRetryableThreadHistoryError({ _tag: "EnvironmentRateLimitedError" })).toBe(false);
    expect(isRetryableThreadHistoryError({ _tag: "EnvironmentInternalError" })).toBe(false);
  });

  it("never shows a request URL", () => {
    const timeout = new RpcHttp.RemoteEnvironmentAuthTimeoutError(
      "https://relay.example.test/api/orchestration/threads/t/history",
      6_000,
    );
    expect(threadHistoryErrorMessage(timeout)).toBe(THREAD_HISTORY_TIMEOUT_MESSAGE);
    expect(threadHistoryErrorMessage(new Error("Environment endpoint https://a.test failed"))).toBe(
      THREAD_HISTORY_FAILED_MESSAGE,
    );
    expect(threadHistoryErrorMessage(new Error("Environment is not connected."))).toBe(
      "Environment is not connected.",
    );
    expect(threadHistoryErrorMessage("nope")).toBe(THREAD_HISTORY_FAILED_MESSAGE);
  });
});
