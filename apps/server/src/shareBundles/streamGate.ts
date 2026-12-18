import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import type { ShareGrant } from "@specweave-studio/contracts";
import { dayMs, type shareEvents } from "./ShareEvents.ts";

type Ticket = {
  progress?: number;
  busy?: boolean;
  id: string;
  stopped: boolean;
  stop: Deferred.Deferred<void>;
};
type Events = ReturnType<typeof shareEvents>;
const day = (now: number) => Math.floor(now / dayMs);
const stop = (ticket: Ticket) => {
  ticket.stopped = true;
  Deferred.doneUnsafe(ticket.stop, Effect.void);
};

// Register before any asynchronous lookup so invalidation also covers queued requests.
export function makeStreamGate(budget = 5 * 1024 ** 3) {
  const active = new Set<Ticket>();
  // Outstanding accepted chunks are included until their SQLite settlement.
  // Share one daily total across overlapping streams, even when a peer ends.
  type Account = { day: number; used: number; users: number; failed: boolean };
  const accounts = new Map<string, Account>();
  let latestDay = -1;
  const locked = Semaphore.makeUnsafe(1).withPermits(1);
  type Client = (at: number) => string;
  type Waiter = {
    ticket: Ticket;
    client: Client;
    small: boolean;
    cap: number;
    until: number;
    ready: Deferred.Deferred<void>;
  };
  const files = new Map<Ticket, Client>();
  const smallFiles = new Map<Ticket, Client>();
  const queue = new Set<Waiter>();
  const visitorCount = (pool: Map<Ticket, Client>, id: string, at: number, client: Client) => {
    let count = 0;
    const key = client(at);
    let grantCount = 0;
    for (const [owner, keyAt] of pool) {
      if (owner.id !== id) continue;
      if (++grantCount >= (pool === smallFiles ? 128 : 4)) return null;
      if (keyAt(at) === key) count++;
    }
    return count;
  };
  // Look at the visitor's own active transfers only. Recompute on wakeup,
  // not on every chunk. A release also carries forward its last progress.
  const extend = (w: Waiter, at: number, holder: Ticket, client: Client) => {
    if (
      holder.progress !== undefined &&
      holder.id === w.ticket.id &&
      holder.progress + 15000 > w.until &&
      client(at) === w.client(at)
    )
      w.until = Math.min(w.cap, holder.progress + 15000);
  };
  const release = (ticket: Ticket, at: number) => {
    const pool = files.has(ticket) ? files : smallFiles;
    const client = pool.get(ticket);
    if (!client) return;
    pool.delete(ticket);
    let next: Waiter | undefined;
    let newcomer = false;
    for (const w of queue) {
      if (w.small !== (pool === smallFiles)) continue;
      extend(w, at, ticket, client);
      if (at >= w.until && at < w.cap) {
        for (const [holder, keyAt] of pool) extend(w, at, holder, keyAt);
      }
      if (newcomer || w.ticket.stopped || at >= w.until) continue;
      const count = visitorCount(pool, w.ticket.id, at, w.client);
      if (count === null || count >= (w.small ? 64 : 3)) continue;
      // First give an idle visitor a turn. Preserve FIFO within each group.
      if (!next || count === 0) next = w;
      newcomer = count === 0;
    }
    if (next) {
      queue.delete(next);
      pool.set(next.ticket, next.client);
      Deferred.doneUnsafe(next.ready, Effect.void);
    }
  };
  const acquire = (ticket: Ticket, client: Client, deadline: number, small = false) =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      if (now >= deadline) stop(ticket);
      if (ticket.stopped) return false;
      const pool = small ? smallFiles : files;
      if (pool.has(ticket)) return true;
      const holders = visitorCount(pool, ticket.id, now, client);
      if (pool.size < (small ? 256 : 8) && holders !== null && holders < (small ? 64 : 3)) {
        pool.set(ticket, client);
        return true;
      }
      const key = client(now);
      let count = 0,
        grantWaiting = 0,
        waiting = 0;
      for (const w of queue)
        if (w.small === small) {
          waiting++;
          if (w.ticket.id === ticket.id) {
            grantWaiting++;
            if (w.client(now) === key) count++;
          }
        }
      if (waiting >= 64 || grantWaiting >= 48 || count >= 32) {
        ticket.busy = true;
        return false;
      }
      const cap = Math.min(now + 120000, deadline);
      const w = {
        ticket,
        client,
        small,
        cap,
        until: Math.min(cap, now + 15000),
        ready: Deferred.makeUnsafe<void>(),
      };
      queue.add(w);
      const timeout = Effect.gen(function* () {
        for (;;) {
          const at = yield* Clock.currentTimeMillis;
          if (at >= cap) return;
          if (at >= w.until) {
            for (const [holder, keyAt] of pool) extend(w, at, holder, keyAt);
            if (at >= w.until) return;
          }
          yield* Effect.sleep(w.until - at);
        }
      });
      yield* Effect.raceFirst(
        Deferred.await(w.ready),
        Effect.raceFirst(Deferred.await(ticket.stop), timeout),
      ).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            queue.delete(w);
          }),
        ),
      );
      const at = yield* Clock.currentTimeMillis;
      if (at >= deadline) stop(ticket);
      if (!pool.has(ticket)) ticket.busy = true;
      return !ticket.stopped && pool.has(ticket);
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
            (accounts.get(ticket.id + ":" + day(at))?.used ??
              (yield* events.dailyBytes(ticket.id, at))) < budget
          );
        }),
      );
    });
  const transfer = (
    ticket: Ticket,
    grant: ShareGrant,
    events: Events,
    client: (time: number) => string,
    kind: "open" | "file" | "zip" | "resume",
    expected: number | undefined,
    live: Effect.Effect<boolean>,
    deadline = grant.expiresAt,
    abort?: () => void,
    visitor: Client = client,
  ) =>
    Effect.gen(function* () {
      const clock = yield* Clock.Clock;
      // Unknown lengths cannot safely use the small pool.
      const small = kind === "file" && expected !== undefined && expected <= 1048576;
      if (kind !== "open" && !(yield* acquire(ticket, visitor, deadline, small))) return null;
      let remaining = small ? expected : 0;
      let now = yield* clock.currentTimeMillis;
      let key = grant.grantId + ":" + day(now);
      const target = { bundleId: grant.bundleId, grantId: grant.grantId };
      let clientKey = client(now);
      let account: Account | undefined;
      let pendingChunk = 0;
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
        ticket.progress = at;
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
      // Admission checks known lengths without reserving bytes. Only admitted
      // small files can exceed the budget, by at most their remaining bytes
      // (64 MiB per visitor, 128 MiB per grant). Large streams and slot-free
      // wrappers stop before a chunk would take them past the limit.
      const reserve = (count: number, admission?: number) =>
        Effect.gen(function* () {
          if (finished || ticket.stopped) return false;
          if (!account) {
            const today = day(now);
            if (today > latestDay) {
              latestDay = today;
              for (const [id, old] of accounts)
                if (!old.users && old.day < today) accounts.delete(id);
            }
            account = accounts.get(key) ?? {
              day: today,
              used: yield* events.dailyBytes(grant.grantId, now),
              users: 0,
              failed: false,
            };
            accounts.set(key, account);
            account.users++;
          }
          if (small && admission === undefined) {
            if (count > remaining) return false;
            remaining -= count;
          } else if (account.used + (admission ?? count) > budget || account.used >= budget)
            return false;
          account.used += count;
          pendingChunk += count;
          return true;
        });
      // Detach under the lock, keeping a reference until the write settles.
      // A concurrent admission must see the charge even if SQLite is blocked.
      const detach = () => {
        const current = account;
        if (!current) return Effect.void;
        const previous = key,
          amount = sent;
        current.used -= pendingChunk;
        account = undefined;
        pendingChunk = sent = 0;
        const persist: ReturnType<Events["recordAccess"]> = amount
          ? events.recordAccess(target, clientKey, now, "bytes", amount)
          : Effect.succeed(undefined);
        return persist.pipe(
          Effect.onExit((exit) =>
            locked(
              Effect.sync(() => {
                if (exit._tag === "Failure") current.failed = true;
                if (--current.users === 0 && (!current.failed || current.day < latestDay))
                  accounts.delete(previous);
              }),
            ),
          ),
          Effect.catch(() => Effect.logWarning("shareBundles.accounting.failed")),
          Effect.asVoid,
        );
      };
      const finish = locked(
        Effect.gen(function* () {
          if (finished) return Effect.void;
          finished = true;
          release(ticket, yield* clock.currentTimeMillis);
          return detach();
        }),
      ).pipe(Effect.flatten, Effect.uninterruptible);
      const admitted = yield* Effect.uninterruptible(
        Effect.gen(function* () {
          yield* Effect.addFinalizer(() => finish);
          if (yield* locked(reserve(0, expected ?? 0))) return true;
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
      // Admission probes the budget without holding unsent bytes. A pull
      // settles the previous hour and charges only this chunk under one lock.
      const check = (size: number) =>
        Effect.gen(function* () {
          if (ticket.stopped || !(yield* live)) {
            stop(ticket);
            return false;
          }
          let flush: Effect.Effect<void> = Effect.void;
          return yield* locked(
            Effect.gen(function* () {
              const at = yield* clock.currentTimeMillis;
              if (at >= deadline) stop(ticket);
              if (ticket.stopped || finished) return false;
              if (Math.floor(at / 3600000) !== Math.floor(now / 3600000)) {
                flush = detach();
                now = at;
                key = grant.grantId + ":" + day(now);
                clientKey = client(now);
              }
              if (!(yield* reserve(size))) return false;
              return !ticket.stopped && !finished;
            }),
          ).pipe(Effect.ensuring(Effect.suspend(() => flush)), Effect.uninterruptible);
        });
      const valid = check(0);
      const wrap = <E>(body: Stream.Stream<Uint8Array, E>) =>
        body.pipe(
          // interruptWhen uses a merge that can read ahead. Account only
          // after that buffer, immediately before handing a chunk to HTTP.
          Stream.interruptWhen(
            Deferred.await(ticket.stop).pipe(
              Effect.andThen(finish),
              Effect.andThen(Effect.fail("Share ended")),
            ),
          ),
          Stream.mapEffect((chunk) =>
            Effect.gen(function* () {
              if (!(yield* check(chunk.length))) {
                const ended =
                  ticket.stopped || finished || (yield* clock.currentTimeMillis) >= deadline;
                return yield* Effect.fail(ended ? "Share ended" : "Share limit");
              }
              if (!started && kind !== "resume")
                yield* events.recordAccess(target, clientKey, now, kind);
              const at = yield* clock.currentTimeMillis;
              if (ticket.stopped || finished || at >= deadline)
                return yield* Effect.fail("Share ended");
              started = true;
              accepted(at, chunk.length);
              pendingChunk -= chunk.length;
              sent += chunk.length;
              return chunk;
            }),
          ),
        );
      return { valid, wrap };
    });
  return {
    register,
    invalidate,
    transfer,
    available,
    get smallOccupied() {
      return smallFiles.size;
    },
    get waiting() {
      return queue.size;
    },
    get occupied() {
      return files.size;
    },
  };
}
export type StreamGate = ReturnType<typeof makeStreamGate>;
