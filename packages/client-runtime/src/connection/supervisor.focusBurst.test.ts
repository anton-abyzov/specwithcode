import { EnvironmentId } from "@specweave-studio/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Random from "effect/Random";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";

import type { WsRpcProtocolClient } from "../rpc/protocol.ts";
import type * as RpcSession from "../rpc/session.ts";
import type { ConnectionCatalogEntry } from "./catalog.ts";
import * as Connectivity from "./connectivity.ts";
import * as ConnectionDriver from "./driver.ts";
import {
  ConnectionBlockedError,
  ConnectionTransientError,
  PrimaryConnectionTarget,
  type ConnectionAttemptError,
} from "./model.ts";
import * as EnvironmentSupervisor from "./supervisor.ts";
import * as ConnectionWakeups from "./wakeups.ts";

/*
 * The owner's setup: several machines that do not answer, and a person moving
 * between windows. Counts connection attempts and published supervisor states
 * (each publish fans out to the shell, every open thread and the connection
 * atoms), so a change to the retry policy shows up as numbers.
 */

const FAILING_MACHINES = 5;
const FOCUS_EVENTS = 20;
const FOCUS_SPACING_MS = 30_000;
const DAY_MS = 24 * 60 * 60_000;

const entryFor = (index: number, thisMachine: boolean): ConnectionCatalogEntry => ({
  target: new PrimaryConnectionTarget({
    environmentId: EnvironmentId.make(`machine-${index}`),
    label: `Machine ${index}`,
    httpBaseUrl: thisMachine ? "http://127.0.0.1:8319/" : `https://machine-${index}.example.test`,
    wsBaseUrl: thisMachine ? "ws://127.0.0.1:8319/" : `wss://machine-${index}.example.test`,
  }),
  profile: Option.none(),
  enabled: true,
});

const unreachable = new ConnectionTransientError({
  reason: "remote-unavailable",
  detail: "The machine is not reachable through the relay.",
  machineOffline: true,
});

const settle = Effect.fnUntraced(function* () {
  for (let step = 0; step < 200; step += 1) yield* Effect.yieldNow;
});

const makeFleet = Effect.fn("TestFocusFleet.make")(function* (options: {
  /** Whether attempt `attempt` (1-based) of machine `index` connects. */
  readonly connects?: (index: number, attempt: number) => boolean;
  /** When each machine last had a session, relative to the start (ms, negative = before). */
  readonly lastConnectedAgoMs?: number | null;
  /** Machine 0 is the server on this machine, reached at loopback. */
  readonly withThisMachine?: boolean;
  /** Why each failed attempt fails; the relay's "machine offline" unless given. */
  readonly failure?: ConnectionAttemptError;
}) {
  const attempts = yield* Ref.make<ReadonlyArray<number>>(
    Array.from({ length: FAILING_MACHINES }, () => 0),
  );
  const wakeups = yield* SubscriptionRef.make<{
    readonly sequence: number;
    readonly reason: ConnectionWakeups.ConnectionWakeup;
  }>({ sequence: 0, reason: "retry-hint" });

  const connectFor = (index: number) =>
    Effect.fn("TestFocusDriver.connect")(function* (
      entry: ConnectionCatalogEntry,
      reportProgress: (progress: ConnectionDriver.ConnectionDriverProgress) => Effect.Effect<void>,
    ) {
      yield* reportProgress({ stage: "preparing" });
      const attempt = yield* Ref.modify(attempts, (current) => {
        const next = [...current];
        next[index] = (next[index] ?? 0) + 1;
        return [next[index]!, next] as const;
      });
      if (!(options.connects?.(index, attempt) ?? false)) {
        return yield* options.failure ?? unreachable;
      }
      // The stages the real driver reports for a socket that opens and syncs.
      const prepared = {
        environmentId: entry.target.environmentId,
        label: entry.target.label,
        httpBaseUrl: "https://machine.example.test/",
        socketUrl: "wss://machine.example.test/ws",
        httpAuthorization: null,
        target: entry.target,
      };
      yield* reportProgress({ stage: "opening", prepared });
      yield* reportProgress({ stage: "synchronizing", prepared });
      return {
        prepared,
        session: {
          client: {} as WsRpcProtocolClient,
          initialConfig: Effect.die(new Error("Initial config is not used here.")),
          subscribeServerConfig: () => Stream.empty,
          ready: Effect.void,
          probe: Effect.void,
          closed: Effect.never,
        } satisfies RpcSession.RpcSession,
      } satisfies ConnectionDriver.EnvironmentConnectionLease;
    });

  const dependenciesFor = (index: number) =>
    Layer.mergeAll(
      // Jitter at its maximum, so each retry waits exactly its ceiling.
      Layer.succeed(Random.Random, {
        nextDoubleUnsafe: () => 1 - Number.EPSILON,
        nextIntUnsafe: () => 0,
      }),
      Layer.succeed(
        Connectivity.Connectivity,
        Connectivity.Connectivity.of({ status: Effect.succeed("online"), changes: Stream.never }),
      ),
      Layer.succeed(
        ConnectionWakeups.ConnectionWakeups,
        ConnectionWakeups.ConnectionWakeups.of({
          changes: SubscriptionRef.changes(wakeups).pipe(
            Stream.drop(1),
            Stream.map((event) => event.reason),
          ),
        }),
      ),
      Layer.succeed(
        ConnectionDriver.ConnectionDriver,
        ConnectionDriver.ConnectionDriver.of({
          connect: connectFor(index),
          checkRoute: () => Effect.succeed("unchecked"),
          preflight: () => Effect.succeed("unchecked"),
        }),
      ),
    );

  const publishes = yield* Ref.make(0);
  const supervisors: Array<EnvironmentSupervisor.EnvironmentSupervisor["Service"]> = [];
  const startedAt = 0;
  for (let index = 0; index < FAILING_MACHINES; index += 1) {
    const thisMachine = options.withThisMachine === true && index === 0;
    const supervisor = yield* EnvironmentSupervisor.make(entryFor(index, thisMachine), {
      initiallyDesired: true,
      thisMachine,
      ...(options.lastConnectedAgoMs === undefined || options.lastConnectedAgoMs === null
        ? {}
        : {
            lastConnected: {
              read: Effect.succeed(startedAt - options.lastConnectedAgoMs),
              write: () => Effect.void,
            },
          }),
    }).pipe(Effect.provide(dependenciesFor(index)));
    supervisors.push(supervisor);
    // Every publish after the current value, on all three refs consumers follow.
    for (const changes of [
      SubscriptionRef.changes(supervisor.state),
      SubscriptionRef.changes(supervisor.session),
      SubscriptionRef.changes(supervisor.prepared),
    ] as const) {
      yield* (changes as Stream.Stream<unknown>).pipe(
        Stream.drop(1),
        Stream.runForEach(() => Ref.update(publishes, (count) => count + 1)),
        Effect.forkScoped,
      );
    }
  }
  yield* settle();

  return {
    supervisors,
    totalAttempts: Ref.get(attempts).pipe(
      Effect.map((counts) => counts.reduce((sum, count) => sum + count, 0)),
    ),
    attempts: Ref.get(attempts),
    publishes: Ref.get(publishes),
    wake: (reason: ConnectionWakeups.ConnectionWakeup) =>
      SubscriptionRef.update(wakeups, (event) => ({ sequence: event.sequence + 1, reason })),
  };
});

/** 20 focus events 30 s apart (10 minutes), alternating a focus and a window show. */
const focusTwentyTimes = Effect.fnUntraced(function* (
  fleet: Effect.Success<ReturnType<typeof makeFleet>>,
) {
  for (let event = 0; event < FOCUS_EVENTS; event += 1) {
    yield* fleet.wake(event % 2 === 0 ? "retry-hint" : "desktop-window-active");
    yield* settle();
    yield* TestClock.adjust(FOCUS_SPACING_MS);
    yield* settle();
  }
});

/** The same 10 minutes with nobody touching the app. */
const waitTenMinutes = Effect.fnUntraced(function* () {
  for (let event = 0; event < FOCUS_EVENTS; event += 1) {
    yield* TestClock.adjust(FOCUS_SPACING_MS);
    yield* settle();
  }
});

const measure = Effect.fnUntraced(function* (
  fleet: Effect.Success<ReturnType<typeof makeFleet>>,
  run: Effect.Effect<void>,
) {
  const attempts = yield* fleet.totalAttempts;
  const publishes = yield* fleet.publishes;
  yield* run;
  return {
    attempts: (yield* fleet.totalAttempts) - attempts,
    publishes: (yield* fleet.publishes) - publishes,
  };
});

const report = (label: string, counts: object) =>
  Effect.logInfo("focus burst counts").pipe(Effect.annotateLogs({ case: label, ...counts }));

describe("EnvironmentSupervisor focus bursts", () => {
  // Before 1902 each focus restarted every failing machine's ladder: 500
  // attempts and 2500 publishes in these 10 minutes, against 45 idle.
  it.effect("adds no attempts to 5 machines that keep failing, whatever the focus", () =>
    Effect.gen(function* () {
      const idle = yield* measure(yield* makeFleet({}), waitTenMinutes());
      const fleet = yield* makeFleet({});
      const focused = yield* measure(fleet, focusTwentyTimes(fleet));
      yield* report("never-connected", { idle, focused });
      expect(focused.attempts).toBe(idle.attempts);
      expect(focused.publishes).toBe(idle.publishes);
      // 2, 4, 8 ... 256 s, then the five-minute cap: 8 retries each in 10 minutes.
      expect(idle.attempts).toBe(FAILING_MACHINES * 8);
      // A failed attempt publishes twice (connecting, then backoff); unchanged
      // prepared and session values are not published again (was 5 per attempt).
      expect(idle.publishes).toBe(idle.attempts * 2);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("adds no attempts to machines last seen two days ago", () =>
    Effect.gen(function* () {
      const idle = yield* measure(
        yield* makeFleet({ lastConnectedAgoMs: 2 * DAY_MS }),
        waitTenMinutes(),
      );
      const fleet = yield* makeFleet({ lastConnectedAgoMs: 2 * DAY_MS });
      const focused = yield* measure(fleet, focusTwentyTimes(fleet));
      yield* report("known-2d", { idle, focused });
      expect(focused.attempts).toBe(idle.attempts);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("brings attempts forward, boundedly, for machines connected a minute ago", () =>
    Effect.gen(function* () {
      const idle = yield* measure(
        yield* makeFleet({ lastConnectedAgoMs: 60_000 }),
        waitTenMinutes(),
      );
      const fleet = yield* makeFleet({ lastConnectedAgoMs: 60_000 });
      const focused = yield* measure(fleet, focusTwentyTimes(fleet));
      yield* report("recent-1m", { idle, focused });
      expect(focused.attempts).toBeGreaterThan(idle.attempts);
      // At most one extra attempt per machine per focus, and never two within
      // FOCUS_RETRY_FLOOR_MS of a failure.
      expect(focused.attempts).toBeLessThanOrEqual(idle.attempts + FAILING_MACHINES * FOCUS_EVENTS);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("spreads the attempts focus brings forward over the next second", () =>
    Effect.gen(function* () {
      const fleet = yield* makeFleet({ lastConnectedAgoMs: 60_000 });
      // At 150 s every machine failed at 122 s and waits until 182 s: past
      // the floor, well before its next attempt.
      for (let step = 0; step < 5; step += 1) {
        yield* TestClock.adjust(FOCUS_SPACING_MS);
        yield* settle();
      }
      const before = yield* fleet.totalAttempts;
      yield* fleet.wake("retry-hint");
      yield* settle();
      // Random is pinned at its maximum here, so each waits the full spread.
      expect(yield* fleet.totalAttempts).toBe(before);
      yield* TestClock.adjust(EnvironmentSupervisor.FOCUS_RETRY_STAGGER_MS);
      yield* settle();
      expect(yield* fleet.totalAttempts).toBe(before + FAILING_MACHINES);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("shows the attempt focus brought forward as the next retry time", () =>
    Effect.gen(function* () {
      const fleet = yield* makeFleet({ lastConnectedAgoMs: 60_000 });
      for (let step = 0; step < 5; step += 1) {
        yield* TestClock.adjust(FOCUS_SPACING_MS);
        yield* settle();
      }
      yield* fleet.wake("retry-hint");
      yield* settle();
      const now = yield* Clock.currentTimeMillis;
      for (const supervisor of fleet.supervisors) {
        expect((yield* SubscriptionRef.get(supervisor.state)).retryAt).toBe(
          now + EnvironmentSupervisor.FOCUS_RETRY_STAGGER_MS,
        );
      }
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("keeps the retry wait when the wall clock steps back during it", () =>
    Effect.gen(function* () {
      const fleet = yield* makeFleet({});
      for (let step = 0; step < 4; step += 1) {
        yield* TestClock.adjust(FOCUS_SPACING_MS);
        yield* settle();
      }
      const now = yield* Clock.currentTimeMillis;
      const remaining = (yield* SubscriptionRef.get(fleet.supervisors[0]!.state)).retryAt! - now;
      expect(remaining).toBeGreaterThan(0);
      const before = yield* fleet.totalAttempts;
      // A clock correction, then a focus these machines ignore, which ends
      // the sleep so the wait is measured again.
      yield* TestClock.setTime(now - 60_000);
      yield* fleet.wake("retry-hint");
      yield* settle();
      yield* TestClock.adjust(remaining);
      yield* settle();
      expect(yield* fleet.totalAttempts).toBe(before + FAILING_MACHINES);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("spreads them too when focus comes before the floor", () =>
    Effect.gen(function* () {
      const fleet = yield* makeFleet({ lastConnectedAgoMs: 60_000 });
      // At 125 s every machine failed at 122 s and waits until 182 s.
      for (let step = 0; step < 4; step += 1) {
        yield* TestClock.adjust(FOCUS_SPACING_MS);
        yield* settle();
      }
      yield* TestClock.adjust(5_000);
      yield* settle();
      const before = yield* fleet.totalAttempts;
      yield* fleet.wake("retry-hint");
      yield* settle();
      // Floor at 132 s, then the full spread (Random pinned at its maximum).
      yield* TestClock.adjust(7_000 + EnvironmentSupervisor.FOCUS_RETRY_STAGGER_MS - 1);
      yield* settle();
      expect(yield* fleet.totalAttempts).toBe(before);
      yield* TestClock.adjust(1);
      yield* settle();
      expect(yield* fleet.totalAttempts).toBe(before + FAILING_MACHINES);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("finds a machine that comes back within five minutes with nobody looking", () =>
    Effect.gen(function* () {
      let back = false;
      const fleet = yield* makeFleet({ connects: () => back });
      // Long enough to reach the five-minute cap.
      for (let step = 0; step < 40; step += 1) {
        yield* TestClock.adjust(FOCUS_SPACING_MS);
        yield* settle();
      }
      back = true;
      for (let step = 0; step < 10; step += 1) {
        yield* TestClock.adjust(FOCUS_SPACING_MS);
        yield* settle();
      }
      for (const supervisor of fleet.supervisors) {
        expect((yield* SubscriptionRef.get(supervisor.state)).phase).toBe("connected");
      }
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("still retries the server on this machine at once on focus", () =>
    Effect.gen(function* () {
      const fleet = yield* makeFleet({ withThisMachine: true });
      for (let step = 0; step < 4; step += 1) {
        yield* TestClock.adjust(FOCUS_SPACING_MS);
        yield* settle();
      }
      // Mid-wait for every machine: this machine's ladder caps at 3 s.
      yield* TestClock.adjust(1_000);
      yield* settle();
      const before = yield* fleet.attempts;
      yield* fleet.wake("retry-hint");
      yield* settle();
      const after = yield* fleet.attempts;
      expect(after[0]).toBe(before[0]! + 1);
      expect(after.slice(1)).toEqual(before.slice(1));
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("publishes 6 times for a reconnect that succeeds (9 before 1902)", () =>
    Effect.gen(function* () {
      let back = false;
      const fleet = yield* makeFleet({ connects: () => back });
      yield* TestClock.adjust(FOCUS_SPACING_MS);
      yield* settle();
      back = true;
      // The failure at 30 s waits 32 s.
      const counts = yield* measure(
        fleet,
        Effect.gen(function* () {
          yield* TestClock.adjust(32_000);
          yield* settle();
        }),
      );
      for (const supervisor of fleet.supervisors) {
        expect((yield* SubscriptionRef.get(supervisor.state)).phase).toBe("connected");
      }
      // Per machine: connecting x3 (preparing, opening, synchronizing),
      // prepared once, session once, connected.
      expect(counts.attempts).toBe(FAILING_MACHINES);
      expect(counts.publishes).toBe(FAILING_MACHINES * 6);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  // Not changed by 1902, measured so it stays visible: a blocked machine has
  // no retry timer, so a window coming back is one of the few things that
  // tries it again.
  it.effect("still tries a blocked machine once per window return", () =>
    Effect.gen(function* () {
      const fleet = yield* makeFleet({
        failure: new ConnectionBlockedError({ reason: "authentication", detail: "Sign in." }),
      });
      const focused = yield* measure(fleet, focusTwentyTimes(fleet));
      // Only the 10 window shows count; the 10 focus hints do not.
      expect(focused.attempts).toBe(FAILING_MACHINES * 10);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  // The offline notice's own 30 s timer is not focus: it still asks every
  // failing machine to try again on each tick while the notice shows.
  it.effect("runs one attempt per machine per request from an offline notice", () =>
    Effect.gen(function* () {
      const idle = yield* measure(yield* makeFleet({}), waitTenMinutes());
      const fleet = yield* makeFleet({});
      const requested = yield* measure(
        fleet,
        Effect.gen(function* () {
          for (let tick = 0; tick < FOCUS_EVENTS; tick += 1) {
            yield* fleet.wake("retry-requested");
            yield* settle();
            yield* TestClock.adjust(FOCUS_SPACING_MS);
            yield* settle();
          }
        }),
      );
      expect(requested.attempts).toBeGreaterThan(idle.attempts);
      expect(requested.attempts).toBeLessThanOrEqual(
        idle.attempts + FAILING_MACHINES * FOCUS_EVENTS,
      );
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("runs a retry asked for by a page at once, on the same rung", () =>
    Effect.gen(function* () {
      const fleet = yield* makeFleet({});
      for (let step = 0; step < 4; step += 1) {
        yield* TestClock.adjust(FOCUS_SPACING_MS);
        yield* settle();
      }
      const before = yield* fleet.totalAttempts;
      const rung = (yield* SubscriptionRef.get(fleet.supervisors[0]!.state)).attempt;
      yield* fleet.wake("retry-requested");
      yield* settle();
      expect(yield* fleet.totalAttempts).toBe(before + FAILING_MACHINES);
      expect((yield* SubscriptionRef.get(fleet.supervisors[0]!.state)).attempt).toBe(rung + 1);
    }).pipe(Effect.provide(TestClock.layer())),
  );
});
