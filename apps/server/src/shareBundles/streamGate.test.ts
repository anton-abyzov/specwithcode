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
  const start = (expected: number, abort?: () => void, id = grant.grantId, key = "a".repeat(16)) =>
    Effect.gen(function* () {
      const ticket = yield* gate.register(id);
      return yield* gate.transfer(
        ticket,
        { ...grant, grantId: id },
        events,
        () => key,
        "file",
        expected,
        Effect.sync(() => linked),
        grant.expiresAt,
        abort,
      );
    });
  return {
    gate,
    events,
    start,
    unlink: () => {
      linked = false;
    },
    bytes: events.dailyBytes(grant.grantId, 0),
  };
});
const chunk = new Uint8Array(3);
it.effect("charges only delivered chunks and honors already admitted small responses", () =>
  Effect.gen(function* () {
    const { start, bytes } = yield* fixture;
    yield* Effect.scoped(
      Effect.gen(function* () {
        const first = yield* start(7);
        expect(yield* start(4)).not.toBeNull();
        expect(yield* start(3)).not.toBeNull();
        expect(yield* start(0)).not.toBeNull();
        yield* first!
          .wrap(Stream.concat(Stream.succeed(chunk), Stream.fail("read")))
          .pipe(Stream.runDrain, Effect.flip);
      }),
    );
    expect(yield* bytes).toBe(3);
    const last = yield* start(7);
    expect(yield* start(8)).toBeNull();
    const peer = yield* start(7);
    yield* last!.wrap(Stream.succeed(new Uint8Array(7))).pipe(Stream.runDrain);
    expect(yield* peer!.valid).toBe(true);
    yield* peer!.wrap(Stream.fromIterable([chunk, new Uint8Array(4)])).pipe(Stream.runDrain);
    expect(yield* start(1)).toBeNull();
  }),
);
it.effect(
  "charges the full admitted small body past budget and stops a large peer at a chunk boundary",
  () =>
    Effect.gen(function* () {
      const { events } = yield* fixture;
      const size = 1048577,
        gate = makeStreamGate(size);
      const start = (length: number) =>
        Effect.gen(function* () {
          const ticket = yield* gate.register(grant.grantId);
          return yield* gate.transfer(
            ticket,
            grant,
            events,
            () => "a".repeat(16),
            "file",
            length,
            Effect.succeed(true),
          );
        });
      yield* Effect.scoped(
        Effect.gen(function* () {
          const small = yield* start(10),
            large = yield* start(size),
            peer = yield* start(size);
          yield* large!.wrap(Stream.succeed(new Uint8Array(size - 1))).pipe(Stream.runDrain);
          expect(yield* peer!.wrap(Stream.succeed(chunk)).pipe(Stream.runDrain, Effect.flip)).toBe(
            "Share limit",
          );
          yield* small!.wrap(Stream.fromIterable([chunk, new Uint8Array(7)])).pipe(Stream.runDrain);
          expect(yield* peer!.valid).toBe(false);
          expect(yield* start(1)).toBeNull();
        }),
      );
      expect(yield* events.dailyBytes(grant.grantId, 0)).toBe(size + 9);
    }),
);
it.effect("holds eight permits until the response scope ends, including interruption", () =>
  Effect.gen(function* () {
    const { events } = yield* fixture;
    const gate = makeStreamGate();
    const start = (id: string) =>
      Effect.gen(function* () {
        const ticket = yield* gate.register(id);
        return yield* gate.transfer(
          ticket,
          { ...grant, grantId: id },
          events,
          () => "a".repeat(16),
          "file",
          1048577,
          Effect.succeed(true),
        );
      });
    yield* Effect.scoped(
      Effect.gen(function* () {
        for (let i = 0; i < 8; i++) expect(yield* start(String(i))).not.toBeNull();
        expect(gate.occupied).toBe(8);
        const next = yield* Effect.forkChild(start("9"), { startImmediately: true });
        expect(gate.waiting).toBe(1);
        yield* Fiber.interrupt(next);
        expect(gate.waiting).toBe(0);
        return yield* Effect.interrupt;
      }),
    ).pipe(Effect.exit);
    expect(gate.occupied).toBe(0);
    expect(yield* start("9")).not.toBeNull();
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
it.effect("moves the next chunk to the new UTC day and rotates the client key", () =>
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
        expect(yield* start(1)).not.toBeNull();
        yield* TestClock.adjust("1 second");
      } else gate.invalidate(grant.grantId);
      expect(yield* Fiber.join(fiber)).toBe("Share ended");
      expect(yield* bytes).toBe(3);
      for (let i = 0; i < 7; i++) expect(yield* start(0, undefined, String(i))).not.toBeNull();
      expect(yield* start(7)).not.toBeNull();
    }),
);

it.effect("keeps the rollover chunk ahead of a competing request at hour rollover", () =>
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
    const competing = yield* start(3);
    yield* Deferred.succeed(resume, undefined);
    yield* Fiber.join(transfer);
    expect(competing).toBeNull();
  }),
);

it.effect("closes a stalled writer after a full minute below the minimum rate", () =>
  Effect.gen(function* () {
    const { start, bytes } = yield* fixture;
    const closed = yield* Deferred.make<void>();
    const writing = yield* Deferred.make<void>();
    const tx = yield* start(10, () => Deferred.doneUnsafe(closed, Effect.void));
    yield* TestClock.adjust("1 second");
    const stalled = yield* Effect.forkChild(
      tx!.wrap(Stream.succeed(chunk)).pipe(
        Stream.runForEach(() =>
          Deferred.succeed(writing, undefined).pipe(Effect.andThen(Deferred.await(closed))),
        ),
        Effect.exit,
      ),
    );
    yield* Deferred.await(writing);
    yield* TestClock.adjust("58 seconds");
    expect(yield* Deferred.isDone(closed)).toBe(false);
    yield* TestClock.adjust("1 second");
    expect(yield* Deferred.isDone(closed)).toBe(true);
    yield* Fiber.join(stalled);
    expect(yield* start(7)).not.toBeNull();
    expect(yield* bytes).toBe(3);
  }),
);
it.effect("bounds the waiting queue, exempts 1 MiB and interrupts on expiry", () =>
  Effect.gen(function* () {
    const { events } = yield* fixture;
    const gate = makeStreamGate();
    const start = (key: string, deadline = 120000, size = 1048577) =>
      Effect.gen(function* () {
        const ticket = yield* gate.register(grant.grantId);
        return yield* gate.transfer(
          ticket,
          grant,
          events,
          () => key,
          "file",
          size,
          Effect.succeed(true),
          deadline,
        );
      });
    for (let i = 0; i < 8; i++) expect(yield* start(String(i % 3))).not.toBeNull();
    expect(yield* start("0", 120000, 1048576)).not.toBeNull();
    const expires = yield* Effect.forkChild(start("0", 100), { startImmediately: true });
    yield* TestClock.adjust(100);
    expect(yield* Fiber.join(expires)).toBeNull();
    expect(gate.waiting).toBe(0);
    for (let i = 0; i < 64; i++) {
      yield* Effect.forkChild(start(String(Math.floor(i / 32))), { startImmediately: true });
      if (i === 31) expect(yield* start("0")).toBeNull();
    }
    expect(gate.waiting).toBe(64);
    expect(yield* start("another")).toBeNull();
  }),
);
it.effect("ends a trickle when the last full-rate burst leaves the sliding minute", () =>
  Effect.gen(function* () {
    const { events } = yield* fixture;
    const gate = makeStreamGate();
    const ticket = yield* gate.register(grant.grantId);
    const tx = yield* gate.transfer(
      ticket,
      grant,
      events,
      () => "a".repeat(16),
      "zip",
      undefined,
      Effect.succeed(true),
    );
    const send = (kb: number) =>
      tx!.wrap(Stream.succeed(new Uint8Array(kb * 1024))).pipe(Stream.runDrain);
    yield* TestClock.adjust("5 seconds");
    yield* send(256);
    yield* TestClock.adjust("55 seconds");
    expect(ticket.stopped).toBe(false);
    yield* send(64);
    yield* TestClock.adjust("5 seconds");
    expect(ticket.stopped).toBe(true);
    expect(yield* tx!.valid).toBe(false);
  }),
);
it.effect("rejects stopped admission, excess chunks and rollover to a spent day", () =>
  Effect.gen(function* () {
    const { gate, events, start } = yield* fixture;
    const stopped = yield* gate.register(grant.grantId);
    gate.invalidate();
    expect(
      yield* gate.transfer(
        stopped,
        grant,
        events,
        () => "a".repeat(16),
        "file",
        0,
        Effect.succeed(true),
      ),
    ).toBeNull();
    yield* Effect.scoped(
      Effect.gen(function* () {
        const tx = yield* start(0);
        expect(
          yield* tx!.wrap(Stream.succeed(new Uint8Array(11))).pipe(Stream.runDrain, Effect.flip),
        ).toBe("Share limit");
      }),
    );
    const midnight = 86400000;
    yield* events.recordAccess(grant, "a".repeat(16), midnight, "bytes", 10);
    yield* TestClock.setTime(midnight - 1);
    const ticket = yield* gate.register(grant.grantId);
    const tx = yield* gate.transfer(
      ticket,
      { ...grant, expiresAt: midnight + 100 },
      events,
      () => "a".repeat(16),
      "file",
      undefined,
      Effect.succeed(true),
    );
    yield* TestClock.adjust(1);
    expect(yield* tx!.valid).toBe(false);
  }),
);

it.effect("does not send the first chunk if the deadline passes during accounting", () =>
  Effect.gen(function* () {
    const { gate, events, bytes } = yield* fixture;
    const ticket = yield* gate.register(grant.grantId);
    const tx = yield* gate.transfer(
      ticket,
      grant,
      {
        ...events,
        recordAccess: (...args) =>
          events.recordAccess(...args).pipe(Effect.tap(() => TestClock.adjust(1))),
      },
      () => "a".repeat(16),
      "file",
      3,
      Effect.succeed(true),
      1,
    );
    expect(yield* tx!.wrap(Stream.succeed(chunk)).pipe(Stream.runDrain, Effect.flip)).toBe(
      "Share ended",
    );
    expect(yield* bytes).toBe(0);
  }),
);

const poolFixture = Effect.gen(function* () {
  const { events } = yield* fixture;
  const gate = makeStreamGate();
  const start = (key = "a", size: number | undefined = 3145728, id = grant.grantId) =>
    Effect.gen(function* () {
      const ticket = yield* gate.register(id);
      return yield* gate.transfer(
        ticket,
        { ...grant, grantId: id, expiresAt: 180000 },
        events,
        () => key.repeat(16),
        "file",
        size === -1 ? undefined : size,
        Effect.succeed(true),
      );
    });
  return { start, gate, events };
});
it.effect.each([12, 24])(
  "serves %i paced 3 MiB responses while the visitor keeps progressing",
  (count) =>
    Effect.gen(function* () {
      const { gate, start, events } = yield* poolFixture;
      const part = new Uint8Array(524288);
      const load = Effect.scoped(
        Effect.gen(function* () {
          const tx = yield* start();
          expect(tx).not.toBeNull();
          for (let i = 0; i < 6; i++) {
            yield* Effect.sleep(1250);
            yield* tx!.wrap(Stream.succeed(part)).pipe(Stream.runDrain);
          }
        }),
      );
      const jobs = [];
      for (let i = 0; i < count; i++)
        jobs.push(yield* Effect.forkChild(load, { startImmediately: true }));
      expect(gate.waiting).toBe(count - 3);
      for (let tick = 0; tick < 56; tick++) yield* TestClock.adjust(1250);
      for (const job of jobs) yield* Fiber.join(job);
      expect(gate.occupied).toBe(0);
      expect(yield* events.dailyBytes(grant.grantId, 0)).toBe(count * 3145728);
    }),
);
it.effect("caps a progressing visitor at two minutes even with no Content-Length", () =>
  Effect.gen(function* () {
    const { gate, start } = yield* poolFixture;
    const holders = [yield* start("a", -1), yield* start(), yield* start()];
    expect(gate.occupied).toBe(3);
    const waiting = yield* Effect.forkChild(start(), { startImmediately: true });
    for (let i = 0; i < 12; i++) {
      for (const holder of holders)
        yield* holder!.wrap(Stream.succeed(new Uint8Array(262144))).pipe(Stream.runDrain);
      expect(gate.waiting).toBe(1);
      yield* TestClock.adjust(10000);
    }
    expect(yield* Fiber.join(waiting)).toBeNull();
    expect(gate.waiting).toBe(0);
  }),
);
it.effect("bounds small streams at 256 and extends only the progressing visitor's wait", () =>
  Effect.gen(function* () {
    const { gate, start } = yield* poolFixture;
    const active = yield* start("a", 1048576);
    for (const key of ["a", "b", "c", "d"])
      for (let i = key === "a" ? 1 : 0; i < 64; i++)
        expect(
          yield* start(key, 1048576, key < "c" ? grant.grantId : "b".repeat(32)),
        ).not.toBeNull();
    expect(gate.smallOccupied).toBe(256);
    const own = yield* Effect.forkChild(start("a", 10), { startImmediately: true });
    const other = yield* Effect.forkChild(start("b", 10), { startImmediately: true });
    yield* TestClock.adjust(10000);
    yield* active!.wrap(Stream.succeed(chunk)).pipe(Stream.runDrain);
    yield* TestClock.adjust(5000);
    expect(yield* Fiber.join(other)).toBeNull();
    expect(gate.waiting).toBe(1);
    gate.invalidate(grant.grantId);
    expect(yield* Fiber.join(own)).toBeNull();
  }),
);
it.effect("completed and active small responses cannot extend a large wait", () =>
  Effect.gen(function* () {
    const { gate, start } = yield* poolFixture;
    for (let i = 0; i < 3; i++) yield* start();
    const waiting = yield* Effect.forkChild(start(), { startImmediately: true });
    yield* TestClock.adjust(10000);
    const small = Effect.gen(function* () {
      const response = yield* start("a", 3);
      yield* response!.wrap(Stream.succeed(chunk)).pipe(Stream.runDrain);
    });
    yield* Effect.scoped(small);
    yield* small;
    yield* TestClock.adjust(5000);
    expect(gate.waiting).toBe(0);
    expect(yield* Fiber.join(waiting)).toBeNull();
  }),
);
it.effect.each([
  { otherSlots: null, winner: "B" },
  { otherSlots: 0, winner: "E" },
  { otherSlots: 3, winner: "E" },
  { otherSlots: 4, winner: "B" },
])(
  "gives $winner the next large slot with $otherSlots slots on the other grant",
  ({ otherSlots, winner }) =>
    Effect.gen(function* () {
      const { start, gate } = yield* poolFixture;
      const order: string[] = [];
      const hold = (client: string, label?: string, id = grant.grantId) =>
        Effect.gen(function* () {
          const release = yield* Deferred.make<void>();
          const ready = yield* Deferred.make<void>();
          const fiber = yield* Effect.forkChild(
            Effect.scoped(
              Effect.gen(function* () {
                expect(yield* start(client, 3145728, id)).not.toBeNull();
                if (label) order.push(label);
                yield* Deferred.succeed(ready, undefined);
                yield* Deferred.await(release);
              }),
            ),
            { startImmediately: true },
          );
          return {
            ready: Deferred.await(ready),
            end: Deferred.succeed(release, undefined).pipe(Effect.andThen(Fiber.join(fiber))),
          };
        });
      const first = yield* hold("a");
      const second = yield* hold("a");
      yield* start("a");
      const extra = yield* hold("c");
      const other = otherSlots === null ? grant.grantId : "b".repeat(32);
      for (const [i, client] of ["c", "c", "d", "d"].entries())
        yield* start(client, 3145728, i < (otherSlots ?? 0) ? other : grant.grantId);
      expect(gate.occupied).toBe(8);

      const a = yield* hold("a", "A1"),
        b = yield* hold("b", "B"),
        last = yield* hold("a", "A2");
      // B and E are both idle. B arrived first. Releasing C leaves the
      // other grant at exactly its original count, including the 3/4 boundary.
      const idle = yield* hold("e", "E", other);
      expect(gate.waiting).toBe(4);
      yield* extra.end;
      yield* TestClock.adjust(1);
      expect(order).toEqual([winner]);
      yield* (winner === "E" ? idle : b).end;
      yield* (winner === "E" ? b : idle).ready;
      yield* first.end;
      yield* a.ready;
      yield* second.end;
      yield* last.ready;
      expect(order).toEqual(winner === "E" ? ["E", "B", "A1", "A2"] : ["B", "E", "A1", "A2"]);
    }),
);

it.effect("does not charge read-ahead after a writer accepts just one chunk", () =>
  Effect.gen(function* () {
    const { start, bytes } = yield* fixture;
    yield* Effect.scoped(
      Effect.gen(function* () {
        const tx = yield* start(9);
        const body = Stream.fromIterable([chunk, chunk, chunk], { chunkSize: 1 });
        yield* tx!.wrap(body).pipe(Stream.take(1), Stream.runDrain);
      }),
    );
    expect(yield* bytes).toBe(3);
  }),
);
it.effect("extends only the same grant until exactly 15 seconds after its last chunk", () =>
  Effect.gen(function* () {
    const { start, gate } = yield* poolFixture;
    const y = "b".repeat(32);
    const tx = yield* start();
    for (let i = 0; i < 2; i++) yield* start();
    for (let i = 0; i < 3; i++) yield* start("a", 3145728, y);
    const own = yield* Effect.forkChild(start(), { startImmediately: true });
    for (let i = 1; i < 32; i++) yield* Effect.forkChild(start(), { startImmediately: true });
    const other = yield* Effect.forkChild(start("a", 3145728, y), { startImmediately: true });
    expect(gate.waiting).toBe(33);
    yield* TestClock.adjust(10000);
    yield* tx!.wrap(Stream.succeed(chunk)).pipe(Stream.runDrain);
    yield* TestClock.adjust(5000);
    expect(yield* Fiber.join(other)).toBeNull();
    yield* TestClock.adjust(9999);
    expect(gate.waiting).toBe(32);
    yield* TestClock.adjust(1);
    expect(gate.waiting).toBe(0);
    expect(yield* Fiber.join(own)).toBeNull();
  }),
);
it.effect("admits a different visitor before a 65th small response and hands off on release", () =>
  Effect.gen(function* () {
    const { start, gate } = yield* poolFixture;
    for (let i = 0; i < 63; i++) yield* start("a", 1);
    const end = yield* Deferred.make<void>();
    const holder = yield* Effect.forkChild(
      Effect.scoped(start("a", 1).pipe(Effect.andThen(Deferred.await(end)))),
      { startImmediately: true },
    );
    const waiting = yield* Effect.forkChild(start("a", 1), { startImmediately: true });
    expect(gate.waiting).toBe(1);
    expect(yield* start("b", 1)).not.toBeNull();
    expect(gate.smallOccupied).toBe(65);
    yield* Deferred.succeed(end, undefined);
    yield* Fiber.join(holder);
    expect(yield* Fiber.join(waiting)).not.toBeNull();
    expect(gate.waiting).toBe(0);
  }),
);
it.effect(
  "serves the wrapper without queuing or taking a slot when all eight large slots are held",
  () =>
    Effect.gen(function* () {
      const { gate, start, events } = yield* poolFixture;
      for (const key of "aaabbbcc") expect(yield* start(key)).not.toBeNull();
      expect(gate.occupied).toBe(8);
      const ticket = yield* gate.register(grant.grantId);
      const open = yield* Effect.forkChild(
        gate.transfer(ticket, grant, events, () => "d".repeat(16), "open", 3, Effect.succeed(true)),
        { startImmediately: true },
      );
      expect(gate.waiting).toBe(0);
      const tx = yield* Fiber.join(open);
      expect(tx).not.toBeNull();
      expect(gate.occupied).toBe(8);
      expect(gate.smallOccupied).toBe(0);
      yield* tx!.wrap(Stream.succeed(chunk)).pipe(Stream.runDrain);
    }),
);
it.effect("caps small slots per grant but allows one grant to fill the waiting queue", () =>
  Effect.gen(function* () {
    const { gate, start, events } = yield* poolFixture;
    const size = 1,
      cap = 128;
    const other = "b".repeat(32);
    const wrapper = () =>
      Effect.scoped(
        Effect.gen(function* () {
          const tx = yield* gate.transfer(
            yield* gate.register(other),
            { ...grant, grantId: other },
            events,
            () => "a".repeat(16),
            "open",
            3,
            Effect.succeed(true),
          );
          expect(tx).not.toBeNull();
          yield* tx!.wrap(Stream.succeed(chunk)).pipe(Stream.runDrain);
        }),
      );
    const fill = (id: string) =>
      Effect.gen(function* () {
        for (let i = 0; i < cap; i++) expect(yield* start("abcd"[i % 4]!, size, id)).not.toBeNull();
      });
    yield* fill(grant.grantId);
    for (let i = 0; i < 64; i++)
      yield* Effect.forkChild(start("abcd"[i % 4]!, size), { startImmediately: true });
    expect(gate.smallOccupied).toBe(cap);
    expect(gate.waiting).toBe(64);
    expect(yield* start("e", size)).toBeNull();
    yield* wrapper();
    yield* fill(other);
    expect(gate.smallOccupied).toBe(cap * 2);
    expect(gate.waiting).toBe(64);
    expect(yield* start("e", size, other)).toBeNull();
    yield* wrapper();
    gate.invalidate();
  }),
);
it.effect("keeps the large and small waiting limits independent", () =>
  Effect.gen(function* () {
    const { start, gate } = yield* poolFixture;
    for (const size of [3145728, 1]) {
      for (let i = 0; i < (size === 1 ? 64 : 3); i++) yield* start("a", size);
      for (let i = 0; i < 32; i++)
        yield* Effect.forkChild(start("a", size), { startImmediately: true });
      expect(yield* start("a", size)).toBeNull();
    }
    expect(gate.waiting).toBe(64);
    gate.invalidate();
  }),
);
it.effect(
  "stops an unknown length body at a chunk boundary and keeps overflow out of audit keys",
  () =>
    Effect.gen(function* () {
      const { gate, events, bytes } = yield* fixture;
      yield* Effect.scoped(
        Effect.gen(function* () {
          const tx = yield* gate.transfer(
            yield* gate.register(grant.grantId),
            grant,
            events,
            () => "a".repeat(16),
            "file",
            undefined,
            Effect.succeed(true),
            grant.expiresAt,
            undefined,
            () => "",
          );
          const sent: number[] = [];
          expect(
            yield* tx!.wrap(Stream.fromIterable([chunk, chunk, chunk, chunk])).pipe(
              Stream.runForEach((c) =>
                Effect.sync(() => {
                  sent.push(c.length);
                }),
              ),
              Effect.flip,
            ),
          ).toBe("Share limit");
          expect(sent).toEqual([3, 3, 3]);
        }),
      );
      expect(yield* bytes).toBe(9);
    }),
);
it.effect("retains the in-memory charge after a failed byte settlement", () =>
  Effect.gen(function* () {
    const { gate, events, bytes, start } = yield* fixture;
    const broken = yield* Layer.build(NodeSqliteClient.layer({ filename: ":memory:" }));
    const failed = shareEvents(Context.get(broken, SqlClient.SqlClient));
    yield* Effect.scoped(
      Effect.gen(function* () {
        const tx = yield* gate.transfer(
          yield* gate.register(grant.grantId),
          grant,
          {
            ...events,
            recordAccess: (...args) =>
              args[3] === "bytes" ? failed.recordAccess(...args) : events.recordAccess(...args),
          },
          () => "a".repeat(16),
          "file",
          3,
          Effect.succeed(true),
        );
        yield* tx!.wrap(Stream.succeed(chunk)).pipe(Stream.runDrain);
      }),
    );
    expect(yield* bytes).toBe(0);
    expect(yield* start(8)).toBeNull();
    expect(yield* start(7)).not.toBeNull();
  }),
);
it.effect("gives a fourth visitor the next free slot while three 24-photo pages finish", () =>
  Effect.gen(function* () {
    const { gate, start, events } = yield* poolFixture;
    const order: string[] = [];
    const releases: Deferred.Deferred<void>[] = [];
    const image = new Uint8Array(3145728);
    const load = (key: string) =>
      Effect.forkChild(
        Effect.scoped(
          Effect.gen(function* () {
            const tx = yield* start(key);
            if (!tx) return false;
            const release = yield* Deferred.make<void>();
            order.push(key);
            releases.push(release);
            yield* tx.wrap(Stream.succeed(image)).pipe(Stream.runDrain);
            yield* Deferred.await(release);
            return true;
          }),
        ),
        { startImmediately: true },
      );
    const jobs = [];
    for (let n = 0; n < 24; n++) for (const key of ["a", "b", "c"]) jobs.push(yield* load(key));
    expect(gate.waiting).toBe(64);
    for (let i = 0; i < 73; i++) {
      yield* TestClock.adjust(1000);
      if (i === 1) {
        expect(gate.waiting).toBe(63);
        jobs.push(yield* load("d"));
        expect(gate.waiting).toBe(64);
      }
      if (i === 2) expect(order[9]).toBe("d");
      yield* Deferred.succeed(releases[i]!, undefined);
    }
    for (const job of jobs) expect(yield* Fiber.join(job)).toBe(true);
    expect(yield* events.dailyBytes(grant.grantId, 0)).toBe(73 * image.length);
    expect(gate.occupied).toBe(0);
  }),
);
it.effect("settles outside the gate while keeping the outstanding charge visible", () =>
  Effect.gen(function* () {
    const { gate, events, start, bytes } = yield* fixture;
    const writing = yield* Deferred.make<void>(),
      release = yield* Deferred.make<void>();
    const peer = yield* start(3, undefined, "c".repeat(32));
    const finished = yield* Effect.forkChild(
      Effect.scoped(
        Effect.gen(function* () {
          const tx = yield* gate.transfer(
            yield* gate.register(grant.grantId),
            grant,
            {
              ...events,
              recordAccess: (...args) =>
                args[3] === "bytes"
                  ? Deferred.succeed(writing, undefined).pipe(
                      Effect.andThen(Deferred.await(release)),
                      Effect.andThen(events.recordAccess(...args)),
                    )
                  : events.recordAccess(...args),
            },
            () => "a".repeat(16),
            "file",
            3,
            Effect.succeed(true),
          );
          yield* tx!.wrap(Stream.succeed(chunk)).pipe(Stream.runDrain);
        }),
      ),
    );
    yield* Deferred.await(writing);
    const check = yield* Effect.forkChild(peer!.valid, { startImmediately: true });
    const budget = yield* Effect.forkChild(start(8), { startImmediately: true });
    const denied = budget.pollUnsafe();
    const ran = check.pollUnsafe();
    yield* Deferred.succeed(release, undefined);
    yield* Fiber.join(finished);
    expect(ran?._tag).toBe("Success");
    expect(denied?._tag).toBe("Success");
    expect(yield* Fiber.join(budget)).toBeNull();
    expect(yield* Fiber.join(check)).toBe(true);
    expect(yield* bytes).toBe(3);
  }),
);
