import { expect, it } from "@effect/vitest";
import { ShareBundleId } from "@specweave-studio/contracts";
import * as NodeSqliteClient from "@specweave-studio/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import * as SqlClient from "effect/sql/SqlClient";
import migrate from "../persistence/Migrations/082_ShareGrantsAndEvents.ts";
import { clientKey, dayMs, shareEvents } from "./ShareEvents.ts";

const secret = Buffer.alloc(32, 23);
const address = "2001:db8::1";
const bundleId = ShareBundleId.make("c".repeat(32));
const grantId = "a".repeat(32);
const target = { bundleId, grantId };
const key = clientKey(secret, grantId, address, 0);
it("groups IPv6 by /64 and separates grants, UTC days and secrets", () => {
  expect(key).toMatch(/^[0-9a-f]{16}$/);
  expect(clientKey(secret, grantId, "2001:0DB8:0:0:5:6:7:8", dayMs - 1)).toBe(key);
  expect(clientKey(secret, grantId, "2001:db8:0:1::1", 0)).not.toBe(key);
  expect(clientKey(secret, grantId, address, dayMs)).not.toBe(key);
  expect(clientKey(secret, "b".repeat(32), address, 0)).not.toBe(key);
  expect(clientKey(Buffer.alloc(32), grantId, address, 0)).not.toBe(key);
});
const memory = NodeSqliteClient.layer({ filename: ":memory:" });
it.effect("appends first access once per client per day and updates hourly counters", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* migrate;
    const log = shareEvents(sql);
    for (const kind of ["open", "file", "open", "zip", "bytes"] as const)
      yield* log.recordAccess(target, key, 2, kind, 5);
    expect(yield* sql`SELECT opens,files,zip_starts,bytes_sent FROM share_access_rollup`).toEqual([
      { opens: 2, files: 1, zip_starts: 1, bytes_sent: 25 },
    ]);
    const first = yield* log.list({ grantId });
    expect(first).toHaveLength(1);
    yield* log.recordAccess(target, key, 3600000, "open");
    yield* log.recordAccess(target, clientKey(secret, grantId, "192.0.2.1", 0), 0, "open");
    yield* log.recordAccess(target, clientKey(secret, grantId, address, dayMs), dayMs, "open", 3);
    expect(yield* log.dailyBytes(grantId, 0)).toBe(25);
    expect(yield* log.dailyBytes(grantId, dayMs)).toBe(3);
    const events = yield* log.list({ grantId });
    expect(events).toHaveLength(3);
    expect(events[2]).toEqual(first[0]);
    for (const kind of ["refused", "passcode_failed", "passcode_locked"] as const)
      yield* log.append({ ...target, kind, clientKey: key, outcome: "denied" });
    expect(JSON.stringify(yield* log.list({}))).not.toContain(address);
    expect(JSON.stringify(yield* sql`SELECT * FROM share_access_rollup`)).not.toContain(address);
  }).pipe(Effect.provide(memory)),
);
it.effect("keeps history for 90 days from deletion and preserves re-imports", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* migrate;
    const log = shareEvents(sql);
    for (const kind of ["made", "exported", "imported", "added_to_project"] as const)
      yield* log.append({ kind, bundleId });
    yield* log.recordAccess(target, key, 0, "open", 10);
    yield* TestClock.setTime(120 * dayMs);
    yield* log.append({ kind: "deleted", bundleId });
    yield* log.append({ kind: "imported", bundleId });
    yield* log.prune(210 * dayMs - 1);
    expect(yield* log.list({ bundleId })).toHaveLength(7);
    expect(yield* log.dailyBytes(grantId, 0)).toBe(10);
    yield* log.prune(210 * dayMs);
    expect((yield* log.list({ bundleId })).map((r) => r.kind)).toEqual(["imported"]);
    expect(yield* log.dailyBytes(grantId, 0)).toBe(0);
  }).pipe(Effect.provide(memory)),
);
it.effect("evicts the oldest access event before owner actions at 100000 rows", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* migrate;
    yield* sql`WITH RECURSIVE ids(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM ids WHERE n<100000)
 INSERT INTO share_events(kind,at) SELECT CASE WHEN n IN (9,10) THEN 'refused' ELSE 'made' END,n FROM ids`;
    yield* shareEvents(sql).append({ kind: "deleted", bundleId });
    expect(yield* sql`SELECT count(*) AS n FROM share_events`).toEqual([{ n: 100000 }]);
    expect(yield* sql`SELECT id FROM share_events WHERE kind='refused'`).toEqual([{ id: 10 }]);
  }).pipe(Effect.provide(memory)),
);
