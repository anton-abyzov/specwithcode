import * as Deferred from "effect/Deferred";
import * as Fiber from "effect/Fiber";
import { expect, it } from "@effect/vitest";
import { ShareBundleId, type ShareGrant } from "@specweave-studio/contracts";
import * as NodeSqliteClient from "@specweave-studio/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as SqlClient from "effect/sql/SqlClient";
import migrate from "../persistence/Migrations/082_ShareGrantsAndEvents.ts";
import { shareEvents } from "./ShareEvents.ts";
import { makeStreamGate } from "./streamGate.ts";
const grant = {
  grantId: "a".repeat(32),
  bundleId: ShareBundleId.make("b".repeat(32)),
  expiresAt: 120000,
} as ShareGrant;
const fixture = Effect.gen(function* () {
  const db = yield* Layer.build(NodeSqliteClient.layer({ filename: ":memory:" }));
  yield* migrate.pipe(Effect.provide(db));
  const events = shareEvents(Context.get(db, SqlClient.SqlClient));
  const gate = makeStreamGate(10);
  let linked = true;
  const start = (expected: number, abort?: () => void) =>
    Effect.gen(function* () {
      const ticket = yield* gate.register(grant.grantId);
      return yield* gate.transfer(
        ticket,
        grant,
        events,
        () => "a".repeat(16),
        "file",
        expected,
        Effect.sync(() => linked),
        grant.expiresAt,
        abort,
      );
    });
  return {
    gate,
    start,
    unlink: () => {
      linked = false;
    },
    bytes: events.dailyBytes(grant.grantId, 0),
  };
});
const chunk = new Uint8Array(3);
it.effect(
  "reserves concurrent bytes, settles partial streams on failure and releases unused quota",
  () =>
    Effect.gen(function* () {
      const { start, bytes } = yield* fixture;
      yield* Effect.scoped(
        Effect.gen(function* () {
          const first = yield* start(7);
          expect(yield* start(4)).toBeNull();
          expect(yield* start(3)).not.toBeNull();
          expect(yield* start(0)).toBeNull();
          yield* first!
            .wrap(Stream.concat(Stream.succeed(chunk), Stream.fail("read")))
            .pipe(Stream.runDrain, Effect.flip);
        }),
      );
      expect(yield* bytes).toBe(3);
      const last = yield* start(7);
      expect(last).not.toBeNull();
      expect(yield* start(1)).toBeNull();
    }),
);
it.effect("holds eight permits until the response scope ends, including interruption", () =>
  Effect.gen(function* () {
    const { start, bytes } = yield* fixture;
    yield* Effect.scoped(
      Effect.gen(function* () {
        for (let i = 0; i < 8; i++) expect(yield* start(0)).not.toBeNull();
        expect(yield* start(0)).toBeNull();
        return yield* Effect.interrupt;
      }),
    ).pipe(Effect.exit);
    expect(yield* start(10)).not.toBeNull();
    expect(yield* bytes).toBe(0);
  }),
);
it.effect(
  "checks the ticket again between validation and first byte even after rapid re-enable",
  () =>
    Effect.gen(function* () {
      const { start, gate, bytes } = yield* fixture;
      yield* Effect.scoped(
        Effect.gen(function* () {
          const old = yield* start(3);
          expect(yield* old!.valid).toBe(true);
          gate.invalidate();
          expect(yield* (yield* start(3))!.valid).toBe(true);
          expect(yield* old!.wrap(Stream.succeed(chunk)).pipe(Stream.runDrain, Effect.flip)).toBe(
            "Share ended",
          );
        }),
      );
      expect(yield* bytes).toBe(0);
    }),
);
it.effect.each(["expiry", "unlink", "revoke"])("stops on the next chunk after %s", (reason) =>
  Effect.gen(function* () {
    const { start, gate, unlink, bytes } = yield* fixture;
    yield* Effect.scoped(
      Effect.gen(function* () {
        const tx = yield* start(6);
        const stop =
          reason === "expiry"
            ? TestClock.setTime(grant.expiresAt)
            : Effect.sync(() => (reason === "unlink" ? unlink() : gate.invalidate(grant.grantId)));
        const body = Stream.concat(
          Stream.succeed(chunk),
          Stream.fromEffect(stop.pipe(Effect.as(chunk))),
        );
        expect(yield* tx!.wrap(body).pipe(Stream.runDrain, Effect.flip)).toBe("Share ended");
      }),
    );
    expect(yield* bytes).toBe(3);
  }),
);
it.effect("moves the remaining reservation to the new UTC day and rotates the client key", () =>
  Effect.gen(function* () {
    const db = yield* Layer.build(NodeSqliteClient.layer({ filename: ":memory:" }));
    yield* migrate.pipe(Effect.provide(db));
    const sql = Context.get(db, SqlClient.SqlClient);
    const events = shareEvents(sql);
    const gate = makeStreamGate(6);
    const midnight = 86400000;
    yield* TestClock.setTime(midnight - 1);
    yield* Effect.scoped(
      Effect.gen(function* () {
        const ticket = yield* gate.register(grant.grantId);
        const tx = yield* gate.transfer(
          ticket,
          { ...grant, expiresAt: midnight + 1 },
          events,
          (t) => (t < midnight ? "a" : "b").repeat(16),
          "zip",
          6,
          Effect.succeed(true),
        );
        const body = Stream.concat(
          Stream.succeed(chunk),
          Stream.fromEffect(TestClock.setTime(midnight).pipe(Effect.as(chunk))),
        );
        yield* tx!.wrap(body).pipe(Stream.runDrain);
      }),
    );
    expect(yield* sql`SELECT client_key,bytes_sent FROM share_access_rollup ORDER BY hour`).toEqual(
      ["a", "b"].map((c) => ({ client_key: c.repeat(16), bytes_sent: 3 })),
    );
  }),
);

it.effect.each(["revoke", "idle"])(
  "reclaims stalled permits and bytes on %s without a second pull",
  (reason) =>
    Effect.gen(function* () {
      const { start, gate, bytes } = yield* fixture;
      const entered = yield* Deferred.make<void>();
      const tx = yield* start(10);
      const fiber = yield* Effect.forkChild(
        tx!
          .wrap(
            Stream.concat(
              Stream.succeed(chunk),
              Stream.fromEffect(
                Deferred.succeed(entered, undefined).pipe(Effect.andThen(Effect.never)),
              ),
            ),
          )
          .pipe(Stream.runDrain, Effect.flip),
      );
      yield* Deferred.await(entered);
      if (reason === "idle") {
        yield* TestClock.adjust("59 seconds");
        expect(yield* start(1)).toBeNull();
        yield* TestClock.adjust("1 second");
      } else gate.invalidate(grant.grantId);
      expect(yield* Fiber.join(fiber)).toBe("Share ended");
      expect(yield* bytes).toBe(3);
      for (let i = 0; i < 7; i++) expect(yield* start(0)).not.toBeNull();
      expect(yield* start(7)).not.toBeNull();
    }),
);

it.effect("keeps the admitted reservation ahead of a competing request at hour rollover", () =>
  Effect.gen(function* () {
    const db = yield* Layer.build(NodeSqliteClient.layer({ filename: ":memory:" }));
    yield* migrate.pipe(Effect.provide(db));
    const events = shareEvents(Context.get(db, SqlClient.SqlClient));
    const gate = makeStreamGate(6);
    const settling = yield* Deferred.make<void>();
    const resume = yield* Deferred.make<void>();
    const paused = {
      ...events,
      recordAccess: (...args: Parameters<typeof events.recordAccess>) =>
        args[3] !== "bytes"
          ? events.recordAccess(...args)
          : Deferred.succeed(settling, undefined).pipe(
              Effect.andThen(Deferred.await(resume)),
              Effect.andThen(events.recordAccess(...args)),
            ),
    };
    yield* TestClock.setTime(3599999);
    const start = (size: number) =>
      Effect.gen(function* () {
        const ticket = yield* gate.register(grant.grantId);
        return yield* gate.transfer(
          ticket,
          { ...grant, expiresAt: 7200000 },
          paused,
          () => "a".repeat(16),
          "file",
          size,
          Effect.succeed(true),
        );
      });
    const admitted = yield* start(6);
    const body = Stream.concat(
      Stream.succeed(chunk),
      Stream.fromEffect(TestClock.setTime(3600000).pipe(Effect.as(chunk))),
    );
    const transfer = yield* Effect.forkChild(admitted!.wrap(body).pipe(Stream.runDrain));
    yield* Deferred.await(settling);
    const competing = yield* Effect.forkChild(start(3), { startImmediately: true });
    yield* Deferred.succeed(resume, undefined);
    yield* Fiber.join(transfer);
    expect(yield* Fiber.join(competing)).toBeNull();
  }),
);

it.effect("closes a stalled writer after 60 seconds from its last accepted chunk", () =>
  Effect.gen(function* () {
    const { start, bytes } = yield* fixture;
    const closed = yield* Deferred.make<void>();
    const writing = yield* Deferred.make<void>();
    const tx = yield* start(10, () => Deferred.doneUnsafe(closed, Effect.void));
    yield* TestClock.adjust("30 seconds");
    const stalled = yield* Effect.forkChild(
      tx!.wrap(Stream.succeed(chunk)).pipe(
        Stream.runForEach(() =>
          Deferred.succeed(writing, undefined).pipe(Effect.andThen(Deferred.await(closed))),
        ),
        Effect.exit,
      ),
    );
    yield* Deferred.await(writing);
    yield* TestClock.adjust("59 seconds");
    expect(yield* Deferred.isDone(closed)).toBe(false);
    yield* TestClock.adjust("1 second");
    expect(yield* Deferred.isDone(closed)).toBe(true);
    yield* Fiber.join(stalled);
    expect(yield* start(7)).not.toBeNull();
    expect(yield* bytes).toBe(3);
  }),
);
