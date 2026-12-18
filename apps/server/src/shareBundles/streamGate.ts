import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import type { ShareGrant } from "@specweave-studio/contracts";
import { dayMs, type shareEvents } from "./ShareEvents.ts";

type Ticket = { id: string; stopped: boolean; stop: Deferred.Deferred<void> };
type Events = ReturnType<typeof shareEvents>;
const day = (now: number) => Math.floor(now / dayMs);
const stop = (ticket: Ticket) => {
  ticket.stopped = true;
  Deferred.doneUnsafe(ticket.stop, Effect.void);
};

// Register before any asynchronous lookup so invalidation also covers queued requests.
export function makeStreamGate(budget = 5 * 1024 ** 3) {
  const active = new Set<Ticket>();
  const reservations = new Map<string, number>();
  const locked = Semaphore.makeUnsafe(1).withPermits(1);
  type Lease = { id: string; client: (at: number) => string };
  const files = new Set<Lease>();
  const room = (id: string, at: number, client: (at: number) => string) => {
    if (files.size >= 8) return false;
    let grantCount = 0,
      clientCount = 0;
    const key = client(at);
    for (const lease of files) {
      if (lease.id !== id) continue;
      if (++grantCount >= 4) return false;
      if (lease.client(at) === key && ++clientCount >= 2) return false;
    }
    return true;
  };
  const invalidate = (id?: string) => {
    for (const t of active) if (id === undefined || t.id === id) stop(t);
  };
  const register = (id: string) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const ticket = { id, stopped: false, stop: Deferred.makeUnsafe<void>() };
        active.add(ticket);
        return ticket;
      }),
      (ticket) =>
        Effect.sync(() => {
          active.delete(ticket);
        }),
    );
  // Reject a saturated ZIP request before walking its members. Admission still
  // rechecks under the lock once the precise response length is known.
  const available = (id: string, events: Events, client: (at: number) => string) =>
    locked(
      Effect.gen(function* () {
        const at = yield* Clock.currentTimeMillis;
        if (!room(id, at, client)) return false;
        return (
          (yield* events.dailyBytes(id, at)) + (reservations.get(id + ":" + day(at)) ?? 0) < budget
        );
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
    abort?: () => void,
  ) =>
    Effect.gen(function* () {
      const clock = yield* Clock.Clock;
      let now = yield* clock.currentTimeMillis;
      let key = grant.grantId + ":" + day(now);
      const target = { bundleId: grant.bundleId, grantId: grant.grantId };
      let clientKey = client(now);
      let held = 0;
      let sent = 0;
      let finished = false;
      let started = false;
      const lease = { id: grant.grantId, client };
      // Retain only the newest 256 KiB. The oldest contributing chunk
      // determines the next instant at which the window can fall short.
      const minimum = 256 * 1024;
      const recent: { at: number; size: number }[] = [];
      let total = 0;
      let first = 0;
      const accepted = (at: number, size: number) => {
        if (!size) return;
        const end = recent.at(-1);
        if (end && end.at === at) end.size += size;
        else recent.push({ at, size });
        total += size;
        while (total - recent[first]!.size >= minimum) total -= recent[first++]!.size;
        if (first > 256 && first * 2 >= recent.length) {
          recent.splice(0, first);
          first = 0;
        }
      };
      // Both helpers run under the admission lock, including across rollover.
      const reserve = (count: number) =>
        Effect.gen(function* () {
          if (finished || ticket.stopped) return false;
          const used = yield* events.dailyBytes(grant.grantId, now);
          const pending = reservations.get(key) ?? 0;
          if (used + pending + count > budget || used + pending >= budget) return false;
          reservations.set(key, pending + count);
          held += count;
          return true;
        });
      const settle = Effect.gen(function* () {
        if (sent) {
          yield* events.recordAccess(target, clientKey, now, "bytes", sent);
          sent = 0;
        }
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            const remaining = (reservations.get(key) ?? 0) - held + sent;
            if (remaining > 0) reservations.set(key, remaining);
            else reservations.delete(key);
            held = 0;
            sent = 0;
          }),
        ),
      );
      const finish = locked(
        Effect.gen(function* () {
          if (finished) return;
          finished = true;
          files.delete(lease);
          yield* settle;
        }),
      ).pipe(
        Effect.catch(() => Effect.logWarning("shareBundles.accounting.failed")),
        Effect.uninterruptible,
      );
      const admitted = yield* Effect.uninterruptible(
        Effect.gen(function* () {
          if (kind !== "open") {
            if (!room(lease.id, now, client)) return false;
            files.add(lease);
          }
          yield* Effect.addFinalizer(() => finish);
          if (yield* locked(reserve(expected ?? 0))) return true;
          yield* finish;
          return false;
        }),
      );
      if (!admitted) return null;
      // A client may stop pulling forever. The watcher owns neither a pull
      // nor the socket's drain latch, and can release the same lease exactly once.
      const admittedAt = yield* clock.currentTimeMillis;
      const underRate = Effect.gen(function* () {
        let due = admittedAt + 60000;
        while (true) {
          const at = yield* clock.currentTimeMillis;
          if (at < due) {
            yield* Effect.sleep(due - at);
            continue;
          }
          if (total < minimum || recent[first]!.at <= at - 60000) return;
          due = recent[first]!.at + 60000;
        }
      });
      yield* Effect.forkScoped(
        Effect.raceFirst(Deferred.await(ticket.stop), underRate).pipe(
          Effect.andThen(
            Effect.sync(() => {
              stop(ticket);
              if (started) abort?.();
            }),
          ),
          Effect.ensuring(Effect.suspend(() => (ticket.stopped ? finish : Effect.void))),
        ),
      );
      const valid = Effect.gen(function* () {
        if (ticket.stopped || !(yield* live)) {
          stop(ticket);
          return false;
        }
        const at = yield* clock.currentTimeMillis;
        if (ticket.stopped || finished || at >= deadline) return false;
        if (Math.floor(at / 3600000) !== Math.floor(now / 3600000)) {
          const ok = yield* locked(
            Effect.gen(function* () {
              if (finished || ticket.stopped) return false;
              const remaining = held - sent;
              yield* settle;
              now = at;
              key = grant.grantId + ":" + day(now);
              clientKey = client(now);
              return yield* reserve(remaining);
            }),
          ).pipe(Effect.uninterruptible);
          if (!ok) return false;
        }
        return !ticket.stopped && !finished;
      });
      const wrap = <E>(body: Stream.Stream<Uint8Array, E>) =>
        body.pipe(
          Stream.mapEffect((chunk) =>
            Effect.gen(function* () {
              if (!(yield* valid)) return yield* Effect.fail("Share ended");
              if (
                sent + chunk.length > held &&
                !(yield* locked(reserve(sent + chunk.length - held)))
              )
                return yield* Effect.fail("Share limit");
              if (!started) yield* events.recordAccess(target, clientKey, now, kind);
              const at = yield* clock.currentTimeMillis;
              if (ticket.stopped || finished || at >= deadline)
                return yield* Effect.fail("Share ended");
              started = true;
              accepted(at, chunk.length);
              sent += chunk.length;
              return chunk;
            }),
          ),
          Stream.interruptWhen(
            Deferred.await(ticket.stop).pipe(
              Effect.andThen(finish),
              Effect.andThen(Effect.fail("Share ended")),
            ),
          ),
        );
      return { valid, wrap };
    });
  return { register, invalidate, transfer, available };
}
export type StreamGate = ReturnType<typeof makeStreamGate>;
