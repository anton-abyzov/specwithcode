// @effect-diagnostics nodeBuiltinImport:off -- keyed client pseudonyms.
import * as NodeFSP from "node:fs/promises";
import * as NodeCrypto from "node:crypto";
import type { ShareBundleId, ShareEvent, ShareEventsInput } from "@specweave-studio/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import { clientAddressKey } from "../auth/CredentialFailureLimiter.ts";
import { ServerSecretStore } from "../auth/ServerSecretStore.ts";

const hourMs = 3600000;
export const dayMs = 24 * hourMs;
const utcDay = (at: number) => Math.floor(at / dayMs) * dayMs;
export function clientKey(secret: Uint8Array, grantId: string, address: string, at: number) {
  const key = NodeCrypto.createHmac("sha256", secret)
    .update(`share-access-v1\n${grantId}\n${utcDay(at)}`)
    .digest();
  return NodeCrypto.createHmac("sha256", key)
    .update(clientAddressKey(address))
    .digest("hex")
    .slice(0, 16);
}
export const storedClientKey = Effect.gen(function* () {
  const store = yield* ServerSecretStore;
  const secret = yield* store.getOrCreateRandom("share-access-v1", 32);
  return (grantId: string, address: string, at: number) => clientKey(secret, grantId, address, at);
});

type AccessKind = "first_opened" | "refused" | "passcode_failed" | "passcode_locked";
type Target = { bundleId: ShareBundleId; grantId: string };
type Entry =
  | { kind: "web_links_toggled"; outcome: "on" | "off"; source: "person" | "file" }
  | {
      kind: "made" | "deleted" | "exported" | "imported" | "added_to_project";
      bundleId: ShareBundleId;
    }
  | (Target & { kind: "granted" | "grant_moved" | "revoked" | "expired" })
  | (Target & { kind: AccessKind; clientKey: string; outcome: "allowed" | "denied" | "locked" });

// Bind the decision to an app-written file generation. A nonce inside the file
// alone would survive a true/false/true edit made while the server was stopped.
export const settingsGeneration = (path: string, eventId: number) =>
  Effect.tryPromise(async () => {
    const info = await NodeFSP.stat(path, { bigint: true });
    return [eventId, info.dev, info.ino, info.ctimeNs, info.mtimeNs, info.size].join(":");
  });

export function shareEvents(sql: SqlClient.SqlClient) {
  const insert = (entry: Entry, at: number) =>
    Effect.gen(function* () {
      const key = "clientKey" in entry ? entry.clientKey : null;
      if (key !== null && !/^[a-f0-9]{16}$/.test(key))
        return yield* Effect.die("Invalid client key");
      yield* sql`INSERT INTO share_events(bundle_id,grant_id,kind,at,client_key,outcome,toggle_source)
 VALUES(${"bundleId" in entry ? entry.bundleId : null},${"grantId" in entry ? entry.grantId : null},${entry.kind},${at},${key},${"outcome" in entry ? entry.outcome : null},${"source" in entry ? entry.source : null})`;
      yield* sql`DELETE FROM share_events WHERE id IN (
 SELECT id FROM share_events
 WHERE id != coalesce((SELECT max(id) FROM share_events INDEXED BY share_events_toggle WHERE bundle_id IS NULL AND kind='web_links_toggled'),-1)
 ORDER BY (kind NOT IN ('first_opened','refused','passcode_failed','passcode_locked')), at, id
 LIMIT (SELECT max(0,count(*)-100000) FROM share_events))`;
    });
  // A deferred constraint can leave SQLite in a transaction after COMMIT
  // fails. Keep the writer reserved until rollback, including on that path.
  const toggleTransaction = <A, E, R>(work: Effect.Effect<A, E, R>) =>
    Effect.scoped(
      Effect.gen(function* () {
        const connection = yield* sql.reserve;
        return yield* Effect.gen(function* () {
          yield* sql`BEGIN IMMEDIATE`;
          return yield* work.pipe(
            Effect.tap(() => sql`COMMIT`),
            Effect.onError(() => sql`ROLLBACK`.pipe(Effect.ignore)),
          );
        }).pipe(
          Effect.provideService(sql.transactionService, [connection, 0]),
          Effect.uninterruptible,
        );
      }),
    );
  const append = (entry: Entry) => {
    const work = Clock.currentTimeMillis.pipe(Effect.flatMap((at) => insert(entry, at)));
    return entry.kind === "web_links_toggled" ? toggleTransaction(work) : sql.withTransaction(work);
  };
  // A completed filesystem action is never retried just because audit storage failed.
  const afterCommit = (entry: Entry) =>
    append(entry).pipe(
      Effect.catchCause(() => Effect.logWarning("shareBundles.audit.failed", { kind: entry.kind })),
    );
  const lastToggle = sql<{
    id: number;
    outcome: string;
  }>`SELECT id,outcome FROM share_events INDEXED BY share_events_toggle
    WHERE bundle_id IS NULL AND kind='web_links_toggled' ORDER BY id DESC LIMIT 1`.pipe(
    Effect.map((rows) => (rows[0]?.outcome === "on" ? rows[0].id : null)),
  );
  const list = ({ bundleId, grantId, beforeId }: ShareEventsInput) => sql<ShareEvent>`
 SELECT id,bundle_id AS bundleId,grant_id AS grantId,kind,at,client_key AS clientKey,outcome
 FROM share_events WHERE ${bundleId === undefined ? sql`1` : sql`bundle_id=${bundleId}`}
 AND ${grantId === undefined ? sql`1` : sql`grant_id=${grantId}`}
 AND ${beforeId === undefined ? sql`1` : sql`id<${beforeId}`} ORDER BY id DESC LIMIT 200`;

  // Use the same timestamp for deriving the client key and bucketing the request.
  const recordAccess = (
    target: Target,
    key: string,
    at: number,
    kind: "open" | "file" | "zip" | "bytes",
    bytes = 0,
  ) =>
    sql.withTransaction(
      Effect.gen(function* () {
        if (!/^[a-f0-9]{16}$/.test(key) || !Number.isSafeInteger(bytes) || bytes < 0)
          return yield* Effect.die("Invalid access counter");
        const hour = Math.floor(at / hourMs) * hourMs;
        if (kind === "open") {
          const opened =
            yield* sql`SELECT 1 FROM share_access_rollup WHERE grant_id=${target.grantId}
 AND client_key=${key} AND hour>=${utcDay(at)} AND hour<${utcDay(at) + dayMs} AND opens>0 LIMIT 1`;
          if (!opened.length)
            yield* insert(
              { ...target, kind: "first_opened", clientKey: key, outcome: "allowed" },
              at,
            );
        }
        yield* sql`INSERT INTO share_access_rollup(grant_id,client_key,hour,bundle_id,opens,files,zip_starts,bytes_sent,last_opened_at)
 VALUES(${target.grantId},${key},${hour},${target.bundleId},${Number(kind === "open")},${Number(kind === "file")},${Number(kind === "zip")},${bytes},${kind === "open" ? at : null})
 ON CONFLICT(grant_id,client_key,hour,bundle_id) DO UPDATE SET opens=opens+excluded.opens,
 files=files+excluded.files,zip_starts=zip_starts+excluded.zip_starts,bytes_sent=bytes_sent+excluded.bytes_sent,
 last_opened_at=coalesce(max(coalesce(last_opened_at,0),excluded.last_opened_at),last_opened_at)`;
      }),
    );
  const dailyBytes = (grantId: string, at: number) =>
    sql<{ total: number }>`SELECT coalesce(sum(bytes_sent),0) AS total FROM share_access_rollup
 WHERE grant_id=${grantId} AND hour>=${utcDay(at)} AND hour<${utcDay(at) + dayMs}`.pipe(
      Effect.map((rows) => rows[0]!.total),
    );

  // Delete by recorded deletion, never by creation age. A later re-import of the
  // same signed bundle has a higher event id and keeps its own history.
  const prune = (at: number) =>
    sql.withTransaction(
      Effect.gen(function* () {
        const cutoff = at - 90 * dayMs;
        yield* sql`DELETE FROM share_access_rollup WHERE deleted_at<=${cutoff}`;
        yield* sql`DELETE FROM share_grants WHERE deleted_at<=${cutoff}`;
        yield* sql`DELETE FROM share_link_misses WHERE
          NOT EXISTS (SELECT 1 FROM share_grants g WHERE g.grant_id=share_link_misses.grant_id AND g.revoked_at IS NULL AND g.expired_at IS NULL)
          OR (blocked_until<=${at} AND window_start<=${at - hourMs})`;
        const deleted = yield* sql<{ id: number; bundle_id: string }>`
          SELECT id,bundle_id FROM share_events WHERE kind='deleted' AND at<=${cutoff}`;
        for (const row of deleted) {
          // Include late refusals until the next incarnation of this bundle.
          yield* sql`DELETE FROM share_events WHERE bundle_id=${row.bundle_id}
            AND id < coalesce((SELECT min(id) FROM share_events WHERE bundle_id=${row.bundle_id}
              AND id>${row.id} AND kind IN ('made','imported')),9223372036854775807)`;
        }
      }),
    );
  return {
    append,
    afterCommit,
    lastToggle,
    toggleTransaction,
    insertInTransaction: insert,
    list,
    recordAccess,
    dailyBytes,
    prune,
  };
}
