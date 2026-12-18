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
  expiresAt: 100,
} as ShareGrant;
const fixture = Effect.gen(function* () {
  const db = yield* Layer.build(NodeSqliteClient.layer({ filename: ":memory:" }));
  yield* migrate.pipe(Effect.provide(db));
  const events = shareEvents(Context.get(db, SqlClient.SqlClient));
  const gate = makeStreamGate(10);
  let linked = true;
  const start = (expected: number) =>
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
        yield* Effect.interrupt;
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
for (const reason of ["expiry", "unlink", "revoke"])
  it.effect("stops on the next chunk after " + reason, () =>
    Effect.gen(function* () {
      const { start, gate, unlink, bytes } = yield* fixture;
      yield* Effect.scoped(
        Effect.gen(function* () {
          const tx = yield* start(6);
          const stop =
            reason === "expiry"
              ? TestClock.setTime(100)
              : Effect.sync(() =>
                  reason === "unlink" ? unlink() : gate.invalidate(grant.grantId),
                );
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
