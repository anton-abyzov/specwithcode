import * as Option from "effect/Option";
import { expect, it, vi } from "@effect/vitest";
import { ShareBundleId } from "@specweave-studio/contracts";
import * as NodeSqliteClient from "@specweave-studio/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import { HttpServerRequest } from "effect/http";
import * as SqlClient from "effect/sql/SqlClient";
import migrate from "../persistence/Migrations/082_ShareGrantsAndEvents.ts";
import { linkClient, makeLinkLimits } from "./linkLimits.ts";
import { clientKey, dayMs } from "./ShareEvents.ts";
const target = { grantId: "a".repeat(32), bundleId: ShareBundleId.make("b".repeat(32)) };
const fixture = Effect.gen(function* () {
  const db = yield* Layer.build(NodeSqliteClient.layer({ filename: ":memory:" }));
  yield* migrate.pipe(Effect.provide(db));
  const sql = Context.get(db, SqlClient.SqlClient);
  yield* sql`INSERT INTO share_grants(grant_id,bundle_id,root_hash,channel,permission,created_at,expires_at,passcode_hash)
VALUES(${target.grantId},${target.bundleId},'hash','private-link','view',0,${dayMs * 2},'verifier')`;
  return sql;
});
const key = (address: string) => (at: number) =>
  clientKey(Buffer.alloc(32, 4), target.grantId, address, at);
it("groups IPv6 and trusts forwarding only from the tunnel peer without a loopback exemption", () => {
  const peer = (remoteAddress: string, headers: Record<string, string> = {}) =>
    linkClient(
      HttpServerRequest.fromWeb(new Request("https://example.test", { headers })).modify({
        remoteAddress: Option.some(remoteAddress),
      }),
    );
  const forward = { "cf-connecting-ip": "2001:db8::123" };
  expect(peer("127.0.0.1")).toBe("127.0.0.1");
  expect(peer("::1", forward)).toBe(peer("2001:db8::456"));
  expect(peer("192.0.2.1", forward)).toBe("192.0.2.1");
});
it.effect("locks before hashing, survives restart and UTC rollover and stores no address", () =>
  Effect.gen(function* () {
    const sql = yield* fixture;
    const compare = vi.fn(async () => false);
    const limits = makeLinkLimits(sql, compare);
    const address = "192.0.2.5";
    for (let i = 1; i <= 5; i++)
      expect(yield* limits.attempt(target, key(address), dayMs - 1, "bad")).toBe(
        i === 5 ? "locked" : "miss",
      );
    const restarted = makeLinkLimits(sql, compare);
    expect(yield* restarted.attempt(target, key(address), dayMs, "bad")).toBe("locked");
    expect(compare).toHaveBeenCalledTimes(5);
    expect(yield* restarted.blocked(target, key(address), dayMs + 900000)).toBe(false);
    expect(JSON.stringify(yield* sql`SELECT * FROM share_link_misses`)).not.toContain(address);
  }),
);
it.effect("blocks the whole grant at 100 misses and limits requests independently of guesses", () =>
  Effect.gen(function* () {
    const sql = yield* fixture;
    const limits = makeLinkLimits(sql, async () => false);
    for (let i = 1; i <= 100; i++)
      expect(yield* limits.attempt(target, key("192.0.2." + i), 100, "miss")).toBe(
        i === 100 ? "locked" : "miss",
      );
    expect(yield* limits.blocked(target, key("192.0.2.155"), 101)).toBe(true);
    expect(yield* limits.blocked(target, key("192.0.2.155"), 900100)).toBe(false);
    expect(yield* limits.attempt(target, key("192.0.2.155"), 900100, "bad")).toBe("locked");
    expect(yield* sql`SELECT failures FROM share_link_misses WHERE client_key='all'`).toEqual([
      { failures: 101 },
    ]);
    for (let i = 0; i < 120; i++) expect(limits.requests("id", 0)).toBe(true);
    expect(limits.requests("id", 59999)).toBe(false);
    expect(limits.requests("id", 60000)).toBe(true);
  }),
);
it.effect("declines a third simultaneous hash and releases both slots", () =>
  Effect.gen(function* () {
    const sql = yield* fixture;
    const pause = Promise.withResolvers<boolean>();
    const started = Promise.withResolvers<void>();
    let calls = 0;
    const limits = makeLinkLimits(sql, () => {
      if (++calls === 2) started.resolve();
      return pause.promise;
    });
    const attempt = limits.attempt(target, key("192.0.2.3"), 0, "code");
    const a = yield* Effect.forkChild(attempt);
    const b = yield* Effect.forkChild(attempt);
    yield* Effect.promise(() => started.promise);
    expect(yield* limits.hashAvailable).toBe(false);
    const result = yield* attempt;
    pause.resolve(true);
    expect(result).toBe("busy");
    expect(yield* Fiber.join(a)).toBe("ok");
    expect(yield* Fiber.join(b)).toBe("ok");
    expect(yield* limits.hashAvailable).toBe(true);
    expect(yield* sql`SELECT * FROM share_link_misses`).toEqual([]);
    expect(yield* attempt).toBe("ok");
  }),
);
it.effect("keeps hourly misses across a lock and resets only after the hour", () =>
  Effect.gen(function* () {
    const sql = yield* fixture;
    const limits = makeLinkLimits(sql, async () => false);
    const client = key("192.0.2.42");
    for (let i = 0; i < 5; i++) yield* limits.attempt(target, client, 0, "bad");
    expect(yield* limits.attempt(target, client, 900000, "bad")).toBe("locked");
    expect(yield* sql`SELECT failures,window_start FROM share_link_misses`).toEqual(
      Array.from({ length: 2 }, () => ({ failures: 6, window_start: 0 })),
    );
    expect(yield* limits.attempt(target, client, 3600000, "bad")).toBe("miss");
  }),
);

it.effect("bounds client buckets without evicting live counters", () =>
  Effect.gen(function* () {
    const limits = makeLinkLimits(yield* fixture);
    for (let i = 0; i < 256; i++) expect(limits.requests("link", 0, String(i))).toBe(true);
    for (let i = 0; i < 1200; i++) expect(limits.requests("link", 0, "overflow")).toBe(true);
    expect(limits.requests("link", 0, "another")).toBe(false);
    expect(limits.requests("other", 0, "another")).toBe(true);
    expect(limits.requests("link", 0, "1")).toBe(true);
    for (let i = 0; i < 1200; i++) expect(limits.requests("link", dayMs - 1, "before")).toBe(true);
    expect(limits.requests("link", dayMs, "after", "before")).toBe(false);
    expect(limits.requests("link", 0)).toBe(true);
    expect(limits.requests("link", dayMs + 60000, "overflow")).toBe(true);
  }),
);
it.effect("keeps the successful unlock ceiling across UTC midnight", () =>
  Effect.gen(function* () {
    const limits = makeLinkLimits(yield* fixture, async () => true);
    const client = key("192.0.2.6");
    for (let i = 0; i < 50; i++)
      expect(yield* limits.attempt(target, client, dayMs - 1, "code")).toBe("ok");
    expect(yield* limits.attempt(target, client, dayMs + 1250, "code")).toEqual({
      retryAfterSeconds: 899,
    });
    expect(yield* limits.attempt(target, client, dayMs + 900000, "code")).toBe("ok");
  }),
);
it.effect("preserves a pending success across a sweep and isolates overflow by grant", () =>
  Effect.gen(function* () {
    const sql = yield* fixture;
    const other = { ...target, grantId: "c".repeat(32) };
    yield* sql`INSERT INTO share_grants(grant_id,bundle_id,root_hash,channel,permission,created_at,expires_at,passcode_hash)
VALUES(${other.grantId},${target.bundleId},'hash','private-link','view',0,${dayMs * 2},'verifier')`;
    const pause = Promise.withResolvers<boolean>(),
      entered = Promise.withResolvers<void>();
    const limits = makeLinkLimits(sql, async (code) => {
      if (code === "pause") {
        entered.resolve();
        return pause.promise;
      }
      return true;
    });
    const attempt = (n: number, at = 900000) => limits.attempt(target, () => String(n), at, "ok");
    yield* attempt(0, 0);
    const slow = yield* Effect.forkChild(limits.attempt(target, () => "1", 899999, "pause"));
    yield* Effect.promise(() => entered.promise);
    yield* attempt(2);
    pause.resolve(true);
    yield* Fiber.join(slow);
    for (let i = 1; i < 50; i++) expect(yield* attempt(1)).toBe("ok");
    expect(yield* attempt(1)).toEqual({ retryAfterSeconds: 900 });
    for (let i = 3; i <= 256; i++) expect(yield* attempt(i)).toBe("ok");
    for (let i = 0; i < 50; i++) expect(yield* attempt(257 + i)).toBe("ok");
    expect(yield* attempt(308)).toEqual({ retryAfterSeconds: 900 });
    expect(yield* limits.attempt(other, () => "308", 900000, "ok")).toBe("ok");
  }),
);
it.effect.each([4, 99])("returns busy without another miss at %i failures with one pending", (n) =>
  Effect.gen(function* () {
    const sql = yield* fixture;
    const pause = Promise.withResolvers<boolean>(),
      entered = Promise.withResolvers<void>();
    const client = key("192.0.2.4");
    const limits = makeLinkLimits(sql, async (code) => {
      if (code !== "pending") return false;
      entered.resolve();
      return pause.promise;
    });
    for (let i = 0; i < n; i++)
      yield* limits.attempt(target, n === 4 ? client : key("client" + i), 1, "miss");
    const first = yield* Effect.forkChild(limits.attempt(target, client, 2, "pending"));
    yield* Effect.promise(() => entered.promise);
    const result = yield* limits.attempt(target, n === 4 ? client : key("different"), 3, "miss");
    pause.resolve(true);
    yield* Fiber.join(first);
    expect(result).toBe("busy");
    expect(yield* sql`SELECT failures FROM share_link_misses WHERE client_key='all'`).toEqual([
      { failures: n },
    ]);
  }),
);
it.effect("pins live visitor buckets and shares overflow through sweeps", () =>
  Effect.gen(function* () {
    const limits = makeLinkLimits(yield* fixture);
    for (let i = 0; i < 256; i++) yield* limits.visitor("id", 0, () => String(i));
    const overflow = yield* limits.visitor("id", 0, () => "extra");
    expect(overflow(0)).toBe("");
    expect((yield* limits.visitor("id", 61000, () => "another"))(61000)).toBe("");
    expect((yield* limits.visitor("id", 61000, () => "1"))(61000)).toBe("1");
  }),
);

it.effect("retires overflow after one window even while its visitor is pinned", () =>
  Effect.gen(function* () {
    const limits = makeLinkLimits(yield* fixture);
    for (let i = 0; i < 256; i++) limits.requests("link", 0, String(i));
    const shared = yield* limits.visitor("link", 1000, () => "extra");
    expect(shared(1000)).toBe("");
    expect((yield* limits.visitor("link", 60000, () => "early"))(60000)).toBe("");
    expect((yield* limits.visitor("link", 61000, () => "new"))(61000)).toBe("new");
    expect(shared(61000)).toBe("");
  }),
);
it.effect(
  "keeps an empty grant through the sweep until a full window after the last overflow arrival",
  () =>
    Effect.gen(function* () {
      const limits = makeLinkLimits(yield* fixture);
      for (let i = 0; i < 256; i++) limits.requests("link", 0, String(i));
      const visit = (at: number, key: string) =>
        Effect.scoped(
          limits.visitor("link", at, () => key).pipe(Effect.map((identity) => identity(at))),
        );
      expect(yield* visit(1000, "first")).toBe("");
      expect(yield* visit(30000, "last")).toBe("");
      // Neither overflow visitor remains pinned. Sweeping at 60 seconds
      // removes all 256 original counters and the empty overflow bucket.
      limits.requests("another", 60000, "trigger");
      expect(yield* visit(61000, "after-first-window")).toBe("");
      expect(yield* visit(89999, "before-end")).toBe("");
      expect(yield* visit(90000, "new")).toBe("new");
    }),
);
it.effect("reserves the last success while a comparison is pending", () =>
  Effect.gen(function* () {
    const pause = Promise.withResolvers<boolean>(),
      entered = Promise.withResolvers<void>();
    const limits = makeLinkLimits(yield* fixture, async (code) => {
      if (code !== "pending") return true;
      entered.resolve();
      return pause.promise;
    });
    const client = key("192.0.2.5");
    const attempt = (code: string) => limits.attempt(target, client, 1, code);
    for (let i = 0; i < 49; i++) expect(yield* attempt("correct")).toBe("ok");
    const last = yield* Effect.forkChild(attempt("pending"));
    yield* Effect.promise(() => entered.promise);
    const extra = yield* attempt("correct");
    pause.resolve(true);
    expect(yield* Fiber.join(last)).toBe("ok");
    expect(extra).toBe("busy");
  }),
);
