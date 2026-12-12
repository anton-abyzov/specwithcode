import {
  ORCHESTRATION_V2_WS_METHODS,
  EnvironmentId,
  EnvironmentAuthorizationError,
  type OrchestrationV2ShellSnapshot,
  type OrchestrationV2ShellStreamItem,
} from "@specweave-studio/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";

import {
  AVAILABLE_CONNECTION_STATE,
  PrimaryConnectionTarget,
  type PreparedConnection,
  type SupervisorConnectionState,
} from "../connection/model.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import * as Persistence from "../platform/persistence.ts";
import * as RpcSession from "../rpc/session.ts";
import type { WsRpcProtocolClient } from "../rpc/protocol.ts";
import { SHELL_RESUME_COMPLETION_TIMEOUT_MS, makeEnvironmentShellState } from "./shell.ts";
import * as ShellSnapshotLoader from "./shellSnapshotHttp.ts";
import { v2ShellSnapshot } from "./orchestrationV2TestFixtures.ts";

const TARGET = new PrimaryConnectionTarget({
  environmentId: EnvironmentId.make("environment-1"),
  label: "Test environment",
  httpBaseUrl: "https://environment.example.test",
  wsBaseUrl: "wss://environment.example.test",
});

const PREPARED: PreparedConnection = {
  environmentId: TARGET.environmentId,
  label: TARGET.label,
  httpBaseUrl: TARGET.httpBaseUrl,
  socketUrl: TARGET.wsBaseUrl,
  httpAuthorization: null,
  target: TARGET,
};

const HTTP_SNAPSHOT: OrchestrationV2ShellSnapshot = { ...v2ShellSnapshot, snapshotSequence: 9 };

const CACHE = Persistence.EnvironmentCacheStore.of({
  loadShell: () => Effect.succeedNone,
  saveShell: () => Effect.void,
  loadThread: () => Effect.succeedNone,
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

/** A connected machine whose list stream advertises the completion marker. */
const makeResumingShell = Effect.fn("makeResumingShell")(function* (
  options: { readonly cachedOnly?: boolean } = {},
) {
  const events = yield* Queue.unbounded<OrchestrationV2ShellStreamItem>();
  const subscribed = yield* Queue.unbounded<number | undefined>();
  const client = {
    [ORCHESTRATION_V2_WS_METHODS.subscribeShell]: (input: { afterSequence?: number }) =>
      Stream.unwrap(
        Queue.offer(subscribed, input.afterSequence).pipe(Effect.as(Stream.fromQueue(events))),
      ),
  } as unknown as WsRpcProtocolClient;
  const session: RpcSession.RpcSession = {
    client,
    initialConfig: Effect.succeed({
      shellResumeCompletionMarker: true,
      environment: { serverVersion: "1.0.0", serverSourceCommit: "abc123" },
    } as never),
    subscribeServerConfig: (input) => client.subscribeServerConfig(input),
    ready: Effect.void,
    probe: Effect.void,
    closed: Effect.never,
  };
  const supervisor = EnvironmentSupervisor.EnvironmentSupervisor.of({
    target: TARGET,
    state: yield* SubscriptionRef.make<SupervisorConnectionState>({
      ...AVAILABLE_CONNECTION_STATE,
      desired: true,
      phase: "connected",
    }),
    session: yield* SubscriptionRef.make(Option.some(session)),
    prepared: yield* SubscriptionRef.make(Option.some(PREPARED)),
    connect: Effect.void,
    disconnect: Effect.void,
    retryNow: Effect.void,
  } satisfies EnvironmentSupervisor.EnvironmentSupervisor["Service"]);
  const shellState = yield* makeEnvironmentShellState().pipe(
    Effect.provideService(EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
    Effect.provideService(Persistence.EnvironmentCacheStore, {
      ...CACHE,
      loadShell: () =>
        options.cachedOnly ? Effect.succeedSome(v2ShellSnapshot) : Effect.succeedNone,
    }),
    Effect.provideService(
      ShellSnapshotLoader.ShellSnapshotLoader,
      ShellSnapshotLoader.ShellSnapshotLoader.of({
        load: () => (options.cachedOnly ? Effect.succeedNone : Effect.succeedSome(HTTP_SNAPSHOT)),
      }),
    ),
  );
  expect(yield* Queue.take(subscribed)).toBe(
    options.cachedOnly ? undefined : HTTP_SNAPSHOT.snapshotSequence,
  );
  const waitFor = (status: "live" | "cached") =>
    SubscriptionRef.changes(shellState).pipe(
      Stream.filter((value) => value.status === status),
      Stream.runHead,
      Effect.map(Option.getOrThrow),
    );
  return { events, shellState, session, supervisor, subscribed, waitFor };
});

describe("environment shell resync limit", () => {
  it.effect("keeps a warm cache incomplete until the delayed socket snapshot arrives", () =>
    Effect.gen(function* () {
      const { events, shellState, waitFor, subscribed } = yield* makeResumingShell({
        cachedOnly: true,
      });
      yield* TestClock.adjust(SHELL_RESUME_COMPLETION_TIMEOUT_MS);
      const stale = yield* SubscriptionRef.get(shellState);
      expect(stale.status).toBe("cached");
      expect(yield* Queue.size(subscribed)).toBe(0);
      expect(Option.getOrThrow(stale.snapshot)).toEqual(v2ShellSnapshot);

      yield* Queue.offerAll(events, [
        { kind: "snapshot", snapshot: HTTP_SNAPSHOT, resolvedRepositoryIdentityRoots: [] },
        { kind: "synchronized" },
      ]);
      yield* TestClock.adjust(SHELL_RESUME_COMPLETION_TIMEOUT_MS);
      expect((yield* SubscriptionRef.get(shellState)).status).not.toBe("live");

      yield* Queue.offerAll(events, [
        { kind: "snapshot", snapshot: HTTP_SNAPSHOT },
        { kind: "synchronized" },
      ]);
      expect(Option.getOrThrow((yield* waitFor("live")).snapshot)).toEqual(HTTP_SNAPSHOT);
    }).pipe(Effect.scoped),
  );

  it.effect("keeps a disconnected list cached and waits for replay on a same-build reconnect", () =>
    Effect.gen(function* () {
      const { events, shellState, session, supervisor, subscribed, waitFor } =
        yield* makeResumingShell();
      yield* Queue.offer(events, { kind: "synchronized" });
      yield* waitFor("live");
      const connected = yield* SubscriptionRef.get(supervisor.state);
      yield* SubscriptionRef.set(supervisor.session, Option.none());
      yield* SubscriptionRef.set(supervisor.state, { ...connected, phase: "backoff" as const });
      yield* waitFor("cached");
      yield* TestClock.adjust(SHELL_RESUME_COMPLETION_TIMEOUT_MS * 2);
      expect((yield* SubscriptionRef.get(shellState)).status).toBe("cached");

      yield* SubscriptionRef.set(supervisor.session, Option.some({ ...session }));
      yield* SubscriptionRef.set(supervisor.state, connected);
      expect(yield* Queue.take(subscribed)).toBe(HTTP_SNAPSHOT.snapshotSequence);
      yield* TestClock.adjust(SHELL_RESUME_COMPLETION_TIMEOUT_MS - 1);
      expect((yield* SubscriptionRef.get(shellState)).status).toBe("synchronizing");
      yield* Queue.offer(events, {
        kind: "thread.updated",
        sequence: 10,
        location: "active",
        thread: { ...v2ShellSnapshot.threads[0]!, title: "Recovered" },
      });
      yield* TestClock.adjust(1);
      expect(yield* Queue.size(subscribed)).toBe(0);
      yield* TestClock.adjust(SHELL_RESUME_COMPLETION_TIMEOUT_MS);
      expect(yield* Queue.poll(subscribed)).toEqual(Option.some(10));
      yield* TestClock.adjust(SHELL_RESUME_COMPLETION_TIMEOUT_MS * 2);
      expect(yield* Queue.size(subscribed)).toBe(0);
      yield* Queue.offer(events, {
        kind: "snapshot",
        snapshot: HTTP_SNAPSHOT,
        resolvedRepositoryIdentityRoots: [],
      });
      yield* TestClock.adjust(1);
      const incomplete = yield* SubscriptionRef.get(shellState);
      expect(incomplete.status).toBe("cached");
      expect(Option.isSome(incomplete.error)).toBe(true);
      yield* Queue.offer(events, { kind: "synchronized" });
      const recovered = yield* waitFor("live");
      expect(Option.getOrThrow(recovered.snapshot).threads[0]?.title).toBe("Recovered");
      expect(Option.isNone(recovered.error)).toBe(true);
    }).pipe(Effect.scoped),
  );

  it.effect("does not retry a refused replay or certify its cached list", () =>
    Effect.gen(function* () {
      const { session, supervisor, events, shellState, waitFor } = yield* makeResumingShell();
      yield* Queue.offer(events, { kind: "synchronized" });
      yield* waitFor("live");
      let attempts = 0;
      const denied = {
        [ORCHESTRATION_V2_WS_METHODS.subscribeShell]: () => {
          attempts += 1;
          return Stream.fail(
            new EnvironmentAuthorizationError({
              message: "Missing scope",
              requiredScope: "orchestration:read",
            }),
          );
        },
      } as unknown as WsRpcProtocolClient;
      yield* SubscriptionRef.set(supervisor.session, Option.some({ ...session, client: denied }));
      const refused = yield* waitFor("cached");
      expect(Option.isSome(refused.error)).toBe(true);
      yield* TestClock.adjust(SHELL_RESUME_COMPLETION_TIMEOUT_MS * 3);
      expect(attempts).toBe(1);
      expect(yield* SubscriptionRef.get(shellState)).toBe(refused);
    }).pipe(Effect.scoped),
  );

  it.effect("reads live once the stream stays quiet without the completion marker", () =>
    Effect.gen(function* () {
      const { shellState } = yield* makeResumingShell();
      expect((yield* SubscriptionRef.get(shellState)).status).toBe("synchronizing");

      yield* TestClock.adjust(SHELL_RESUME_COMPLETION_TIMEOUT_MS - 1);
      expect((yield* SubscriptionRef.get(shellState)).status).toBe("synchronizing");

      yield* TestClock.adjust(1);
      const settled = yield* SubscriptionRef.get(shellState);
      expect(settled.status).toBe("live");
      expect(Option.getOrThrow(settled.snapshot)).toEqual(HTTP_SNAPSHOT);
    }).pipe(Effect.scoped),
  );

  it.effect("keeps waiting while the machine is still replaying events", () =>
    Effect.gen(function* () {
      const { events, shellState } = yield* makeResumingShell();
      yield* TestClock.adjust(SHELL_RESUME_COMPLETION_TIMEOUT_MS - 1_000);
      yield* Queue.offer(events, {
        kind: "thread.updated",
        sequence: 10,
        location: "active",
        thread: { ...v2ShellSnapshot.threads[0]!, id: "thread-replayed" } as never,
      });
      yield* SubscriptionRef.changes(shellState).pipe(
        Stream.filter(
          (state) => Option.isSome(state.snapshot) && state.snapshot.value.snapshotSequence === 10,
        ),
        Stream.runHead,
      );

      // The replayed event restarted the wait, so the first deadline passes.
      yield* TestClock.adjust(2_000);
      expect((yield* SubscriptionRef.get(shellState)).status).toBe("synchronizing");

      yield* TestClock.adjust(SHELL_RESUME_COMPLETION_TIMEOUT_MS);
      expect((yield* SubscriptionRef.get(shellState)).status).toBe("live");
    }).pipe(Effect.scoped),
  );

  it.effect("leaves a list the marker already confirmed alone", () =>
    Effect.gen(function* () {
      const { events, shellState } = yield* makeResumingShell();
      yield* Queue.offer(events, { kind: "synchronized" });
      yield* SubscriptionRef.changes(shellState).pipe(
        Stream.filter((state) => state.status === "live"),
        Stream.runHead,
      );
      const live = yield* SubscriptionRef.get(shellState);
      yield* TestClock.adjust(SHELL_RESUME_COMPLETION_TIMEOUT_MS * 2);
      expect(yield* SubscriptionRef.get(shellState)).toBe(live);
    }).pipe(Effect.scoped),
  );
});
