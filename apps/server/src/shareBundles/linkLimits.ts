import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import * as Option from "effect/Option";
import type * as SqlClient from "effect/sql/SqlClient";
import type { HttpServerRequest } from "effect/http";
import {
  arrivedOverConnect,
  clientAddressKey,
  makeCredentialFailureLimiter,
} from "../auth/CredentialFailureLimiter.ts";
import { requestRemoteAddress } from "../auth/utils.ts";
import { matchesPasscode } from "./passcode.ts";
import { dayMs, shareEvents } from "./ShareEvents.ts";

export function tunnelPeer(request: HttpServerRequest.HttpServerRequest) {
  const peer = requestRemoteAddress(request);
  return !!peer && /^(?:127(?:\.\d{1,3}){3}|::1)$/i.test(peer) && arrivedOverConnect(request);
}
export function linkClient(request: HttpServerRequest.HttpServerRequest) {
  const peer = requestRemoteAddress(request);
  if (!peer) return "unknown";
  if (tunnelPeer(request)) {
    const forwarded = request.headers["cf-connecting-ip"]?.trim();
    if (forwarded && forwarded.length <= 64) return clientAddressKey(forwarded);
  }
  return clientAddressKey(peer);
}
const minute = 60000;
const lock = 15 * minute;
const hour = 60 * minute;
type Miss = { client_key: string; window_start: number; failures: number; blocked_until: number };
type Target = { grantId: string; bundleId: import("@specweave-studio/contracts").ShareBundleId };
export function makeLinkLimits(sql: SqlClient.SqlClient, compare = matchesPasscode) {
  const events = shareEvents(sql);
  const guesses = makeCredentialFailureLimiter();
  // Each signed grant owns its own bounded set. Once full, unseen clients
  // share a counter until that overflow window drains.
  type Bucket = { overflow: boolean; times: number[]; pending: number };
  const windowFor = (period: number) => {
    const grants = new Map<string, { clients: Map<string, Bucket>; overflowUntil: number }>();
    let sweepAt = 0;
    const prune = (clients: Map<string, Bucket>, now: number) => {
      for (const [key, b] of clients)
        if (!b.pending && (!b.times.length || b.times.at(-1)! <= now - period)) clients.delete(key);
    };
    return (id: string, now: number, key: string, previous?: string) => {
      if (now >= sweepAt) {
        for (const [grant, { clients, overflowUntil }] of grants) {
          prune(clients, now);
          if (!clients.size && now >= overflowUntil) grants.delete(grant);
        }
        sweepAt = now + period;
      }
      let window = grants.get(id);
      if (!window) grants.set(id, (window = { clients: new Map(), overflowUntil: 0 }));
      const { clients } = window;
      let b = clients.get(key);
      if (!b && previous && clients.has(previous)) {
        b = clients.get(previous)!;
        clients.delete(previous);
        clients.set(key, b);
      }
      if (!b) {
        if (clients.size >= 256) prune(clients, now);
        if (clients.size >= 256) window.overflowUntil = now + period;
        if (clients.size >= 256 || now < window.overflowUntil) key = "";
        b = clients.get(key) ?? { overflow: key === "", times: [], pending: 0 };
        clients.set(key, b);
      }
      while (b.times.length && b.times[0]! <= now - period) b.times.shift();
      return b;
    };
  };
  const assets = windowFor(minute),
    starts = windowFor(minute),
    successes = windowFor(lock);
  const requests = (id: string, now: number, client?: string, previous?: string) => {
    const { times } =
      client === undefined ? starts(id, now, "start") : assets(id, now, client, previous);
    if (times.length >= (client === undefined ? 120 : 1200)) return false;
    times.push(now);
    return true;
  };
  const slots = Semaphore.makeUnsafe(2);
  const pending = new Map<string, number>();
  const check = (target: Target, key: string, previous: string, now: number) => {
    const { grantId } = target;
    return sql<Miss>`SELECT client_key,window_start,failures,blocked_until FROM share_link_misses
      WHERE grant_id=${grantId} AND client_key IN (${key},${previous},'all')`.pipe(
      Effect.map((rows) => {
        const active = rows.filter((r) => r.blocked_until > now || r.window_start > now - hour);
        const local = active.filter((r) => r.client_key !== "all");
        const total = active.find((r) => r.client_key === "all");
        return {
          blocked: active.some((r) => r.blocked_until > now),
          failures: local.reduce((n, r) => n + r.failures, 0),
          total: total?.failures ?? 0,
          start: Math.min(now, ...local.map((r) => r.window_start)),
          totalStart: total?.window_start ?? now,
        };
      }),
    );
  };
  const attempt = (target: Target, keyAt: (at: number) => string, now: number, code: string) =>
    slots
      .withPermitsIfAvailable(1)(
        Effect.gen(function* () {
          const { grantId } = target;
          const key = keyAt(now);
          // A UTC day boundary must not clear an existing 15 minute block.
          const previous = keyAt(now - dayMs);
          const state = yield* check(target, key, previous, now);
          const local = grantId + ":" + key;
          const prior = grantId + ":" + previous;
          const unlocked = successes(grantId, now, key, previous);
          const inFlight = (pending.get(local) ?? 0) + (pending.get(prior) ?? 0);
          if (state.blocked) return "locked" as const;
          if (unlocked.times.length >= 50)
            return {
              retryAfterSeconds: Math.max(1, Math.ceil((unlocked.times[0]! + lock - now) / 1000)),
            };
          if (unlocked.times.length + unlocked.pending >= 50) return "busy" as const;
          if (
            (inFlight > 0 && state.failures + inFlight >= 5) ||
            (pending.has(grantId) && state.total + pending.get(grantId)! >= 100)
          )
            return "busy" as const;
          unlocked.pending++;
          const names = [local, grantId];
          for (const name of names) pending.set(name, (pending.get(name) ?? 0) + 1);
          return yield* Effect.gen(function* () {
            const [row] = yield* sql<{
              passcode_hash: string | null;
            }>`SELECT passcode_hash FROM share_grants WHERE grant_id=${grantId} AND revoked_at IS NULL AND expired_at IS NULL AND expires_at>${now}`;
            if (!row?.passcode_hash) return "unknown" as const;
            if (yield* Effect.tryPromise(() => compare(code, row.passcode_hash))) {
              unlocked.times.push(now);
              unlocked.times.sort((a, b) => a - b);
              return "ok" as const;
            }
            return yield* sql.withTransaction(
              Effect.gen(function* () {
                // A revoke can commit during scrypt. Never recreate miss
                // buckets that were cleared by that transaction.
                const active =
                  yield* sql`SELECT 1 FROM share_grants WHERE grant_id=${grantId} AND bundle_id=${target.bundleId} AND revoked_at IS NULL AND expired_at IS NULL AND expires_at>${now}`;
                if (!active.length) return "unknown" as const;
                const current = yield* check(target, key, previous, now);
                if (current.blocked) return "locked" as const;
                const clientLocked = current.failures + 1 >= 5;
                const grantLocked = current.total + 1 >= 100;
                const save = (
                  bucket: string,
                  start: number,
                  failures: number,
                  blocked: boolean,
                ) => sql`
            INSERT INTO share_link_misses(grant_id,client_key,window_start,failures,blocked_until)
            VALUES(${grantId},${bucket},${start},${failures},${blocked ? now + lock : 0})
            ON CONFLICT(grant_id,client_key) DO UPDATE SET window_start=excluded.window_start,
              failures=excluded.failures,blocked_until=excluded.blocked_until`;
                yield* sql`DELETE FROM share_link_misses WHERE grant_id=${grantId} AND client_key=${previous}`;
                yield* save(key, current.start, current.failures + 1, clientLocked);
                yield* save("all", current.totalStart, current.total + 1, grantLocked);
                yield* events.insertInTransaction(
                  { ...target, kind: "passcode_failed", clientKey: key, outcome: "denied" },
                  now,
                );
                if (clientLocked || grantLocked)
                  yield* events.insertInTransaction(
                    { ...target, kind: "passcode_locked", clientKey: key, outcome: "locked" },
                    now,
                  );
                return clientLocked || grantLocked ? ("locked" as const) : ("miss" as const);
              }),
            );
          }).pipe(
            Effect.ensuring(
              Effect.sync(() => {
                unlocked.pending--;
                for (const name of names) {
                  const count = pending.get(name)! - 1;
                  if (count) pending.set(name, count);
                  else pending.delete(name);
                }
              }),
            ),
            Effect.uninterruptible,
          );
        }),
      )
      .pipe(Effect.map((result) => Option.getOrElse(result, () => "busy" as const)));
  return {
    guesses,
    // Do not hold a hash permit while reading an untrusted request body.
    // attempt rechecks availability atomically after the form is read.
    hashAvailable: slots.withPermitsIfAvailable(1)(Effect.void).pipe(Effect.map(Option.isSome)),
    requests,
    // Pool overflow visitors together without changing their audit or passcode keys.
    visitor: (id: string, now: number, keyAt: (at: number) => string) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const bucket = assets(id, now, keyAt(now), keyAt(now - dayMs));
          bucket.pending++;
          return bucket;
        }),
        (bucket) =>
          Effect.sync(() => {
            bucket.pending--;
          }),
      ).pipe(
        Effect.map((bucket) => {
          if (bucket.overflow) return () => "";
          // A handoff can compare hundreds of holders. Reuse only this
          // request's day key and derive a new one at UTC rollover.
          let day = Math.floor(now / dayMs),
            key = keyAt(now);
          return (at: number) => {
            const next = Math.floor(at / dayMs);
            if (next !== day) {
              key = keyAt(at);
              day = next;
            }
            return key;
          };
        }),
      ),
    attempt,
    blocked: (target: Target, keyAt: (at: number) => string, now: number) =>
      check(target, keyAt(now), keyAt(now - dayMs), now).pipe(Effect.map((state) => state.blocked)),
  };
}
