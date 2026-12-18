import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import type { ShareGrant } from "@specweave-studio/contracts";
import { dayMs, type shareEvents } from "./ShareEvents.ts";

type Ticket = { id: string; stopped: boolean };
type Events = ReturnType<typeof shareEvents>;
const day = (now: number) => Math.floor(now / dayMs);

// Register before any asynchronous lookup. Invalidating the outstanding tickets
// is equivalent to advancing a generation without retaining expired grant ids.
export function makeStreamGate(budget = 5 * 1024 ** 3) {
  const active = new Set<Ticket>();
  const reservations = new Map<string, number>();
  const locked = Semaphore.makeUnsafe(1).withPermits(1);
  let files = 0;
  const invalidate = (id?: string) => {
    for (const t of active) if (id === undefined || t.id === id) t.stopped = true;
  };
  const register = (id: string) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const ticket = { id, stopped: false };
        active.add(ticket);
        return ticket;
      }),
      (ticket) =>
        Effect.sync(() => {
          active.delete(ticket);
        }),
    );
  const transfer = (
    ticket: Ticket,
    grant: ShareGrant,
    events: Events,
    client: (time: number) => string,
    kind: "open" | "file" | "zip",
    expected: number | undefined,
    live: Effect.Effect<boolean>,
    deadline = grant.expiresAt,
  ) =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const key = grant.grantId + ":" + day(now);
      const target = { bundleId: grant.bundleId, grantId: grant.grantId };
      const clientKey = client(now);
      let held = 0;
      let sent = 0;
      const reserve = (count: number) =>
        locked(
          Effect.gen(function* () {
            const used = yield* events.dailyBytes(grant.grantId, now);
            const pending = reservations.get(key) ?? 0;
            if (used + pending + count > budget || used >= budget) return false;
            reservations.set(key, pending + count);
            held += count;
            return true;
          }),
        );
      const finish = locked(
        Effect.gen(function* () {
          if (sent) yield* events.recordAccess(target, clientKey, now, "bytes", sent);
        }).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              const remaining = (reservations.get(key) ?? 0) - held;
              if (remaining > 0) reservations.set(key, remaining);
              else reservations.delete(key);
              if (kind !== "open") files--;
            }),
          ),
          Effect.catch(() => Effect.logWarning("shareBundles.accounting.failed")),
        ),
      );
      const admitted = yield* Effect.uninterruptible(
        Effect.gen(function* () {
          if (kind !== "open") {
            if (files >= 8) return false;
            files++;
          }
          yield* Effect.addFinalizer(() => finish);
          return yield* reserve(expected ?? 0);
        }),
      );
      if (!admitted) return null;
      const valid = Effect.gen(function* () {
        if (ticket.stopped || !(yield* live)) {
          ticket.stopped = true;
          return false;
        }
        const at = yield* Clock.currentTimeMillis;
        return !ticket.stopped && at < deadline && day(at) === day(now);
      });
      let started = false;
      const wrap = <E>(body: Stream.Stream<Uint8Array, E>) =>
        body.pipe(
          Stream.mapEffect((chunk) =>
            Effect.gen(function* () {
              if (!(yield* valid)) return yield* Effect.fail("Share ended");
              if (sent + chunk.length > held && !(yield* reserve(sent + chunk.length - held)))
                return yield* Effect.fail("Share limit");
              if (!started) {
                yield* events.recordAccess(target, clientKey, now, kind);
                started = true;
              }
              if (ticket.stopped || (yield* Clock.currentTimeMillis) >= deadline)
                return yield* Effect.fail("Share ended");
              sent += chunk.length;
              return chunk;
            }),
          ),
        );
      return { valid, wrap };
    });
  return { register, invalidate, transfer };
}
export type StreamGate = ReturnType<typeof makeStreamGate>;
