import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import type { ShareGrant } from "@specweave-studio/contracts";
import { dayMs, type shareEvents } from "./ShareEvents.ts";

type Ticket = { busy?: boolean; id: string; stopped: boolean; stop: Deferred.Deferred<void> };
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
  type Client = (at: number) => string;
  type Waiter = { ticket: Ticket; client: Client; until: number; ready: Deferred.Deferred<void> };
  const files = new Map<Ticket, Client>();
  const queue = new Set<Waiter>();
  const room = (id: string, at: number, client: Client) => {
    if (files.size >= 8) return false;
    let count = 0;
    const key = client(at);
    for (const [owner, keyAt] of files)
      if (owner.id === id && keyAt(at) === key && ++count >= 3) return false;
    return true;
  };
  // Grant the oldest eligible waiter before waking it. A saturated client
  // cannot block an unrelated client behind it.
  const release = (ticket: Ticket, at: number) => {
    if (!files.delete(ticket)) return;
    for (const w of queue) {
      if (w.ticket.stopped || at >= w.until || !room(w.ticket.id, at, w.client)) continue;
      queue.delete(w);
      files.set(w.ticket, w.client);
      Deferred.doneUnsafe(w.ready, Effect.void);
      break;
    }
  };
  const acquire = (ticket: Ticket, client: Client, deadline: number) =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      if (now >= deadline) stop(ticket);
      if (ticket.stopped) return false;
      if (files.has(ticket)) return true;
      if (room(ticket.id, now, client)) {
        files.set(ticket, client);
        return true;
      }
      const key = client(now);
      let count = 0;
      for (const w of queue) if (w.ticket.id === ticket.id && w.client(now) === key) count++;
      if (queue.size >= 64 || count >= 16) {
        ticket.busy = true;
        return false;
      }
      const until = Math.min(now + 15000, deadline);
      const w = { ticket, client, until, ready: Deferred.makeUnsafe<void>() };
      queue.add(w);
      yield* Effect.raceFirst(
        Deferred.await(w.ready),
        Effect.raceFirst(Deferred.await(ticket.stop), Effect.sleep(until - now)),
      ).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            queue.delete(w);
          }),
        ),
      );
      const at = yield* Clock.currentTimeMillis;
      if (at >= deadline) stop(ticket);
      if (!files.has(ticket)) ticket.busy = true;
      return !ticket.stopped && files.has(ticket);
    });
  const invalidate = (id?: string) => {
    for (const t of active) if (id === undefined || t.id === id) stop(t);
  };
  const register = (id: string) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const ticket: Ticket = { id, stopped: false, stop: Deferred.makeUnsafe<void>() };
        active.add(ticket);
        return ticket;
      }),
      (ticket) =>
        Effect.gen(function* () {
          release(ticket, yield* Clock.currentTimeMillis);
          active.delete(ticket);
        }),
    );
  // ZIP GETs keep this slot through verification and streaming. HEAD only
  // probes the budget. Neither path reserves bytes while waiting.
  const available = (
    ticket: Ticket,
    events: Events,
    client: Client,
    deadline: number,
    head = false,
  ) =>
    Effect.gen(function* () {
      if (!head && !(yield* acquire(ticket, client, deadline))) return false;
      return yield* locked(
        Effect.gen(function* () {
          const at = yield* Clock.currentTimeMillis;
          return (
            !ticket.stopped &&
            (yield* events.dailyBytes(ticket.id, at)) +
              (reservations.get(ticket.id + ":" + day(at)) ?? 0) <
              budget
          );
        }),
      );
    });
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
      if (
        (kind === "zip" || (kind === "file" && (expected ?? 0) > 1048576)) &&
        !(yield* acquire(ticket, client, deadline))
      )
        return null;
      let now = yield* clock.currentTimeMillis;
      let key = grant.grantId + ":" + day(now);
      const target = { bundleId: grant.bundleId, grantId: grant.grantId };
      let clientKey = client(now);
      let held = 0;
      let sent = 0;
      let finished = false;
      let started = false;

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
          release(ticket, yield* clock.currentTimeMillis);
          yield* settle;
        }),
      ).pipe(
        Effect.catch(() => Effect.logWarning("shareBundles.accounting.failed")),
        Effect.uninterruptible,
      );
      const admitted = yield* Effect.uninterruptible(
        Effect.gen(function* () {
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
  return {
    register,
    invalidate,
    transfer,
    available,
    get waiting() {
      return queue.size;
    },
    get occupied() {
      return files.size;
    },
  };
}
export type StreamGate = ReturnType<typeof makeStreamGate>;
