// @effect-diagnostics nodeBuiltinImport:off -- tests verify on-disk SQLite file permissions and restart persistence.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { assert, expect, it } from "@effect/vitest";
import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";
import * as TestClock from "effect/testing/TestClock";

import * as DpopReplayStore from "./DpopReplayStore.ts";

const makeTempDir = () =>
  Effect.acquireRelease(
    Effect.sync(() => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "studio-dpop-replay-"))),
    (dir) =>
      Effect.sync(() => {
        NodeFS.rmSync(dir, { recursive: true, force: true });
      }),
  );

it.effect("records fresh keys, rejects live replays, and allows reuse after TTL expiry", () =>
  Effect.gen(function* () {
    const start = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-06-01T12:00:00Z"));
    yield* TestClock.setTime(start);

    const store = yield* DpopReplayStore.makeAtPath(":memory:");

    expect(yield* store.has("key-1")).toBe(false);
    yield* store.record("key-1");
    expect(yield* store.has("key-1")).toBe(true);

    const duplicate = yield* store.record("key-1").pipe(Effect.exit);
    assert.isTrue(Exit.isFailure(duplicate));
    if (Exit.isFailure(duplicate)) {
      const error = duplicate.cause.reasons[0];
      expect(error?._tag).toBe("Fail");
      if (error?._tag === "Fail") {
        expect(DpopReplayStore.isDpopReplayAlreadyExistsError(error.error)).toBe(true);
      }
    }

    // Just before TTL expiry it is still live.
    yield* TestClock.adjust(Duration.subtract(DpopReplayStore.DPOP_REPLAY_TTL, Duration.millis(1)));
    expect(yield* store.has("key-1")).toBe(true);

    // At TTL expiry it is no longer live and can be overwritten atomically.
    yield* TestClock.adjust(Duration.millis(1));
    expect(yield* store.has("key-1")).toBe(false);
    yield* store.record("key-1");
    expect(yield* store.has("key-1")).toBe(true);
  }).pipe(Effect.scoped),
);

it.effect(
  "persists replay markers across store restarts with 0600 permissions and no .bin files",
  () =>
    Effect.gen(function* () {
      const dir = yield* makeTempDir();
      const dbPath = NodePath.join(dir, DpopReplayStore.DPOP_REPLAY_DB_FILENAME);
      const start = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-06-01T12:00:00Z"));
      yield* TestClock.setTime(start);

      // First lifetime: record a proof key, then close the scope (simulating restart).
      const firstScope = yield* Scope.make();
      const firstStore = yield* DpopReplayStore.makeAtPath(dbPath).pipe(Scope.provide(firstScope));
      yield* firstStore.record("restart-key");
      yield* Scope.close(firstScope, Exit.void);

      // File exists with owner-only permissions and zero per-proof .bin files.
      const entries = NodeFS.readdirSync(dir);
      expect(entries.some((name) => name === DpopReplayStore.DPOP_REPLAY_DB_FILENAME)).toBe(true);
      expect(entries.some((name) => name.endsWith(".bin"))).toBe(false);
      if ((yield* HostProcessPlatform) !== "win32") {
        const mode = NodeFS.statSync(dbPath).mode & 0o777;
        expect(mode).toBe(0o600);
      }

      // Second lifetime: the same key is still rejected as a replay until TTL elapses.
      const secondScope = yield* Scope.make();
      const secondStore = yield* DpopReplayStore.makeAtPath(dbPath).pipe(
        Scope.provide(secondScope),
      );
      expect(yield* secondStore.has("restart-key")).toBe(true);
      const replay = yield* secondStore.record("restart-key").pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(replay));

      yield* TestClock.adjust(DpopReplayStore.DPOP_REPLAY_TTL);
      expect(yield* secondStore.has("restart-key")).toBe(false);
      expect(yield* secondStore.pruneExpired()).toBe(1);
      yield* Scope.close(secondScope, Exit.void);
    }).pipe(Effect.scoped),
);

it.effect("prunes expired rows in bounded indexed batches while keeping live rows", () =>
  Effect.gen(function* () {
    const start = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-06-01T12:00:00Z"));
    yield* TestClock.setTime(start);

    const store = yield* DpopReplayStore.makeAtPath(":memory:");
    for (let i = 0; i < 25; i++) {
      yield* store.record(`expired-${i}`, { ttl: Duration.minutes(5) });
    }
    for (let i = 0; i < 5; i++) {
      yield* store.record(`live-${i}`, { ttl: Duration.minutes(15) });
    }

    yield* TestClock.adjust(Duration.minutes(6));
    const removed = yield* store.pruneExpired({ batchSize: 7 });
    expect(removed).toBe(25);

    expect(yield* store.has("expired-0")).toBe(false);
    expect(yield* store.has("expired-24")).toBe(false);
    expect(yield* store.has("live-0")).toBe(true);
    expect(yield* store.has("live-4")).toBe(true);
  }).pipe(Effect.scoped),
);

it.effect("fails closed with DpopReplayStoreError when closed or unwritable", () =>
  Effect.gen(function* () {
    const dir = yield* makeTempDir();
    // Create a directory at the target file path so SQLite open fails deterministically.
    const badPath = NodePath.join(dir, "not-a-file");
    NodeFS.mkdirSync(badPath);

    const brokenStore = yield* DpopReplayStore.makeAtPath(badPath);
    const openFailure = yield* brokenStore.record("k").pipe(Effect.exit);
    assert.isTrue(Exit.isFailure(openFailure));
    if (Exit.isFailure(openFailure)) {
      const reason = openFailure.cause.reasons[0];
      expect(reason?._tag).toBe("Fail");
      if (reason?._tag === "Fail") {
        expect(DpopReplayStore.isDpopReplayStoreError(reason.error)).toBe(true);
      }
    }

    const closingScope = yield* Scope.make();
    const store = yield* DpopReplayStore.makeAtPath(":memory:").pipe(Scope.provide(closingScope));
    yield* Scope.close(closingScope, Exit.void);

    const closedFailure = yield* store.has("k").pipe(Effect.exit);
    assert.isTrue(Exit.isFailure(closedFailure));
    if (Exit.isFailure(closedFailure)) {
      const reason = closedFailure.cause.reasons[0];
      expect(reason?._tag).toBe("Fail");
      if (reason?._tag === "Fail") {
        expect(DpopReplayStore.isDpopReplayStoreError(reason.error)).toBe(true);
      }
    }
  }).pipe(Effect.scoped),
);
