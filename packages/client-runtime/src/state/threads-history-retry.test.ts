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
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";
import { HttpClient, HttpClientResponse } from "effect/http";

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
  isRetryableThreadHistoryError,
  threadHistoryErrorMessage,
} from "./threadHistoryRetry.ts";
import { makeEnvironmentThreadState, type EnvironmentThreadState } from "./threads.ts";
import * as ThreadSnapshotLoader from "./threadSnapshotHttp.ts";
import { RemoteEnvironmentAuthTimeoutError } from "../rpc/http.ts";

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
  thread: { ...v2Projection.thread, title: "Season dues page redesign" },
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

type Reply = "hang" | "page" | 418;

/**
 * A thread resumed from a warm cache that holds a bounded window, with a
 * history endpoint that answers each request as `replies` says.
 */
const makeSlowHarness = Effect.fn("TestThreadHistoryRetry.makeHarness")(function* (
  replies: ReadonlyArray<Reply>,
) {
  const inputs = yield* Queue.unbounded<OrchestrationV2ThreadStreamItem>();
  const requests = yield* Ref.make(0);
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
  const supervisor = EnvironmentSupervisor.EnvironmentSupervisor.of({
    target: TARGET,
    state: yield* SubscriptionRef.make<SupervisorConnectionState>(AVAILABLE_CONNECTION_STATE),
    session: yield* SubscriptionRef.make<Option.Option<RpcSession.RpcSession>>(
      Option.some(session),
    ),
    prepared: yield* SubscriptionRef.make<Option.Option<PreparedConnection>>(Option.some(PREPARED)),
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
  const historyHttpClient = HttpClient.make((request) =>
    Ref.getAndUpdate(requests, (count) => count + 1).pipe(
      Effect.flatMap((index) => {
        const reply = replies[Math.min(index, replies.length - 1)];
        if (reply === "hang") return Effect.never;
        if (reply === 418) {
          return Effect.succeed(
            HttpClientResponse.fromWeb(request, new Response("teapot", { status: 418 })),
          );
        }
        return Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            Response.json({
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
            }),
          ),
        );
      }),
    ),
  );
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
      payload: { ...PROJECTION.thread, title: "Season dues live", updatedAt: occurredAt },
    },
  } as OrchestrationV2ThreadStreamItem);
  yield* SubscriptionRef.changes(threadState).pipe(
    Stream.filter(
      (state) =>
        state.status === "live" &&
        Option.isSome(state.data) &&
        state.data.value.thread.title === "Season dues live",
    ),
    Stream.runHead,
  );
  return {
    threadState,
    requests,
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
      expect(yield* Ref.get(harness.requests)).toBe(2);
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
      expect(yield* Ref.get(harness.requests)).toBe(THREAD_HISTORY_ATTEMPT_TIMEOUTS_MS.length);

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

  it.effect("does not retry an answer a retry cannot change", () =>
    Effect.gen(function* () {
      const harness = yield* makeSlowHarness([418]);
      const result = yield* harness.loadEarlier();
      expect(result._tag).toBe("error");
      expect(yield* Ref.get(harness.requests)).toBe(1);
      const state = yield* current(harness.threadState);
      expect(state.history.loading).toBe(false);
      expect(state.history.error).not.toMatch(/https?:\/\//);
    }),
  );
});

describe("threadHistoryRetry", () => {
  it("retries timeouts, transport failures and gateway answers only", () => {
    const timeout = new RemoteEnvironmentAuthTimeoutError("https://x.test/history", 6_000);
    expect(isRetryableThreadHistoryError(timeout)).toBe(true);
    expect(
      isRetryableThreadHistoryError({ _tag: "RemoteEnvironmentAuthFetchError", message: "x" }),
    ).toBe(true);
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
    const timeout = new RemoteEnvironmentAuthTimeoutError(
      "https://prod-1eb2a6d08a9bea51.spec-weave.com/api/orchestration/threads/t/history",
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
