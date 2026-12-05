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

it.effect(
  "quarantines a corrupt SQLite file, fails closed across restarts for the TTL window, then recovers cleanly",
  () =>
    Effect.gen(function* () {
      const dir = yield* makeTempDir();
      const dbPath = NodePath.join(dir, DpopReplayStore.DPOP_REPLAY_DB_FILENAME);
      const start = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-06-01T12:00:00Z"));
      yield* TestClock.setTime(start);

      NodeFS.writeFileSync(dbPath, "not a sqlite database at all");

      const firstScope = yield* Scope.make();
      const firstStore = yield* DpopReplayStore.makeAtPath(dbPath).pipe(Scope.provide(firstScope));

      // Detecting corruption quarantines the corrupt file and fails closed instead of accepting replays.
      const firstHas = yield* firstStore.has("possibly-replayed-key").pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(firstHas));
      if (Exit.isFailure(firstHas)) {
        const reason = firstHas.cause.reasons[0];
        expect(reason?._tag).toBe("Fail");
        if (reason?._tag === "Fail") {
          expect(DpopReplayStore.isDpopReplayStoreError(reason.error)).toBe(true);
        }
      }
      const firstRecord = yield* firstStore.record("possibly-replayed-key").pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(firstRecord));

      const entries = NodeFS.readdirSync(dir);
      expect(
        entries.some((name) =>
          name.startsWith(`${DpopReplayStore.DPOP_REPLAY_DB_FILENAME}.corrupt.`),
        ),
      ).toBe(true);
      expect(entries.includes(`${DpopReplayStore.DPOP_REPLAY_DB_FILENAME}.recovery-until`)).toBe(
        true,
      );
      if ((yield* HostProcessPlatform) !== "win32") {
        expect(NodeFS.statSync(dbPath).mode & 0o777).toBe(0o600);
        expect(NodeFS.statSync(`${dbPath}.recovery-until`).mode & 0o777).toBe(0o600);
      }

      // Close and reopen before the TTL window expires: restart must remain fail-closed.
      yield* Scope.close(firstScope, Exit.void);
      yield* TestClock.adjust(
        Duration.subtract(DpopReplayStore.DPOP_REPLAY_TTL, Duration.millis(1)),
      );

      const secondScope = yield* Scope.make();
      const secondStore = yield* DpopReplayStore.makeAtPath(dbPath).pipe(
        Scope.provide(secondScope),
      );
      const afterRestartBeforeExpiry = yield* secondStore
        .record("still-in-window")
        .pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(afterRestartBeforeExpiry));
      if (Exit.isFailure(afterRestartBeforeExpiry)) {
        const reason = afterRestartBeforeExpiry.cause.reasons[0];
        expect(reason?._tag).toBe("Fail");
        if (reason?._tag === "Fail") {
          expect(DpopReplayStore.isDpopReplayStoreError(reason.error)).toBe(true);
        }
      }

      // Once the full replay TTL window has elapsed, normal operations resume and the sentinel is removed.
      yield* TestClock.adjust(Duration.millis(1));
      expect(yield* secondStore.has("fresh-key")).toBe(false);
      yield* secondStore.record("fresh-key");
      expect(yield* secondStore.has("fresh-key")).toBe(true);
      expect(NodeFS.existsSync(`${dbPath}.recovery-until`)).toBe(false);

      const replay = yield* secondStore.record("fresh-key").pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(replay));
      yield* Scope.close(secondScope, Exit.void);
    }).pipe(Effect.scoped),
);

it.effect(
  "honors legacy dpop-proof-<digest>.bin markers for bare digest keys during the startup upgrade window",
  () =>
    Effect.gen(function* () {
      const dir = yield* makeTempDir();
      const dbPath = NodePath.join(dir, DpopReplayStore.DPOP_REPLAY_DB_FILENAME);
      const start = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-06-01T12:00:00Z"));
      yield* TestClock.setTime(start);

      const bareDigest = "abcdef0123456789_-ABCDEF";
      NodeFS.writeFileSync(
        NodePath.join(dir, `${DpopReplayStore.LEGACY_DPOP_REPLAY_MARKER_PREFIX}${bareDigest}.bin`),
        Uint8Array.from([1]),
      );

      const store = yield* DpopReplayStore.makeAtPath(dbPath);

      // During the first 10 minutes after startup, a pre-upgrade legacy dpop-proof-<digest>.bin file blocks replay.
      expect(yield* store.has(bareDigest)).toBe(true);
      const blocked = yield* store.record(bareDigest).pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(blocked));
      if (Exit.isFailure(blocked)) {
        const reason = blocked.cause.reasons[0];
        expect(reason?._tag).toBe("Fail");
        if (reason?._tag === "Fail") {
          expect(DpopReplayStore.isDpopReplayAlreadyExistsError(reason.error)).toBe(true);
        }
      }

      // After the 10-minute upgrade window elapses, legacy files are no longer consulted.
      yield* TestClock.adjust(DpopReplayStore.DPOP_REPLAY_TTL);
      expect(yield* store.has(bareDigest)).toBe(false);
      yield* store.record(bareDigest);
      expect(yield* store.has(bareDigest)).toBe(true);
    }).pipe(Effect.scoped),
);

it.effect(
  "preserves the corrupt database and stays fail-closed on restart when persisting the recovery sentinel fails",
  () =>
    Effect.gen(function* () {
      const dir = yield* makeTempDir();
      const dbPath = NodePath.join(dir, DpopReplayStore.DPOP_REPLAY_DB_FILENAME);
      const sentinelPath = `${dbPath}.recovery-until`;
      const start = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-06-01T12:00:00Z"));
      yield* TestClock.setTime(start);

      const firstScope = yield* Scope.make();
      const firstStore = yield* DpopReplayStore.makeAtPath(dbPath).pipe(Scope.provide(firstScope));
      // Initialize failClosedUntilMs=0 while neither DB nor sentinel exists so the subsequent
      // has() reaches openDatabaseAt() -> recoverFromCorruption() -> writeRecoverySentinel().
      expect(yield* firstStore.pruneExpired()).toBe(0);

      const corruptBytes = "not a sqlite database at all";
      NodeFS.writeFileSync(dbPath, corruptBytes);
      // Block sentinel creation by placing a directory at the recovery sentinel path while
      // keeping the parent directory writable so quarantineCorruptDatabase would succeed if
      // called before persisting the recovery sentinel.
      NodeFS.mkdirSync(sentinelPath);

      const firstHas = yield* firstStore.has("possibly-replayed-key").pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(firstHas));
      if (Exit.isFailure(firstHas)) {
        const reason = firstHas.cause.reasons[0];
        expect(reason?._tag).toBe("Fail");
        if (reason?._tag === "Fail") {
          expect(DpopReplayStore.isDpopReplayStoreError(reason.error)).toBe(true);
        }
      }

      // Corrupt database must remain untouched in place, with no quarantine or empty replacement DB.
      expect(NodeFS.readFileSync(dbPath, "utf8")).toBe(corruptBytes);
      const entriesAfterFailure = NodeFS.readdirSync(dir);
      expect(
        entriesAfterFailure.some((name) =>
          name.startsWith(`${DpopReplayStore.DPOP_REPLAY_DB_FILENAME}.corrupt.`),
        ),
      ).toBe(false);
      yield* Scope.close(firstScope, Exit.void);

      // Even if the sentinel write blocker disappears before restart, restarting must still fail closed
      // on the preserved corrupt database rather than opening an empty replay store.
      NodeFS.rmSync(sentinelPath, { recursive: true, force: true });

      const secondScope = yield* Scope.make();
      const secondStore = yield* DpopReplayStore.makeAtPath(dbPath).pipe(
        Scope.provide(secondScope),
      );
      const afterRestart = yield* secondStore.record("possibly-replayed-key").pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(afterRestart));
      if (Exit.isFailure(afterRestart)) {
        const reason = afterRestart.cause.reasons[0];
        expect(reason?._tag).toBe("Fail");
        if (reason?._tag === "Fail") {
          expect(DpopReplayStore.isDpopReplayStoreError(reason.error)).toBe(true);
        }
      }
      expect(NodeFS.statSync(sentinelPath).isFile()).toBe(true);
      yield* Scope.close(secondScope, Exit.void);
    }).pipe(Effect.scoped),
);

it("fsyncDirForDurability propagates real POSIX errors and skips only unsupported errnos or Windows", () => {
  let closedCount = 0;
  const eioError = Object.assign(new Error("input/output error"), { code: "EIO" });
  expect(() =>
    DpopReplayStore.fsyncDirForDurability("/tmp/dpop-test", "linux", {
      openSync: () => 42,
      fsyncSync: () => {
        throw eioError;
      },
      closeSync: () => {
        closedCount += 1;
      },
    }),
  ).toThrow(eioError);
  expect(closedCount).toBe(1);

  const eaccesError = Object.assign(new Error("permission denied"), { code: "EACCES" });
  expect(() =>
    DpopReplayStore.fsyncDirForDurability("/tmp/dpop-test", "darwin", {
      openSync: () => {
        throw eaccesError;
      },
    }),
  ).toThrow(eaccesError);

  for (const code of ["EINVAL", "ENOSYS", "ENOTSUP", "EOPNOTSUPP"]) {
    let closed = false;
    expect(() =>
      DpopReplayStore.fsyncDirForDurability("/tmp/dpop-test", "linux", {
        openSync: () => 7,
        fsyncSync: () => {
          throw Object.assign(new Error("unsupported"), { code });
        },
        closeSync: () => {
          closed = true;
        },
      }),
    ).not.toThrow();
    expect(closed).toBe(true);
  }

  let openedOnWindows = false;
  expect(() =>
    DpopReplayStore.fsyncDirForDurability("C:\\dpop-test", "win32", {
      openSync: () => {
        openedOnWindows = true;
        return 1;
      },
    }),
  ).not.toThrow();
  expect(openedOnWindows).toBe(false);
});

it.effect(
  "aborts quarantine when directory fsync fails with EIO and keeps the corrupt database untouched until sync succeeds",
  () =>
    Effect.gen(function* () {
      const dir = yield* makeTempDir();
      const dbPath = NodePath.join(dir, DpopReplayStore.DPOP_REPLAY_DB_FILENAME);
      const sentinelPath = `${dbPath}.recovery-until`;
      const start = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-06-01T12:00:00Z"));
      yield* TestClock.setTime(start);

      const corruptBytes = "not a sqlite database at all";
      NodeFS.writeFileSync(dbPath, corruptBytes);

      let shouldFailSync = true;
      const fsyncDir = () => {
        if (shouldFailSync) {
          throw Object.assign(new Error("disk sync failure"), { code: "EIO" });
        }
      };

      const store = yield* DpopReplayStore.makeAtPath(dbPath, { fsyncDir });

      // First failure aborts before quarantining because syncing the sentinel directory failed.
      const firstAttempt = yield* store.has("replayed-key").pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(firstAttempt));
      expect(NodeFS.readFileSync(dbPath, "utf8")).toBe(corruptBytes);
      expect(
        NodeFS.readdirSync(dir).some((name) =>
          name.startsWith(`${DpopReplayStore.DPOP_REPLAY_DB_FILENAME}.corrupt.`),
        ),
      ).toBe(false);

      // A retry while directory sync still fails must also refuse to quarantine the corrupt DB.
      const secondAttempt = yield* store.record("replayed-key").pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(secondAttempt));
      expect(NodeFS.readFileSync(dbPath, "utf8")).toBe(corruptBytes);
      expect(
        NodeFS.readdirSync(dir).some((name) =>
          name.startsWith(`${DpopReplayStore.DPOP_REPLAY_DB_FILENAME}.corrupt.`),
        ),
      ).toBe(false);

      // Once directory sync recovers, quarantine completes under the original pending deadline
      // and the store stays fail-closed until that deadline elapses.
      shouldFailSync = false;
      const thirdAttempt = yield* store.has("replayed-key").pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(thirdAttempt));
      expect(
        NodeFS.readdirSync(dir).some((name) =>
          name.startsWith(`${DpopReplayStore.DPOP_REPLAY_DB_FILENAME}.corrupt.`),
        ),
      ).toBe(true);
      expect(NodeFS.readFileSync(sentinelPath, "utf8").trim()).toBe(
        `${start + Duration.toMillis(DpopReplayStore.DPOP_REPLAY_TTL)} quarantined`,
      );

      yield* TestClock.adjust(DpopReplayStore.DPOP_REPLAY_TTL);
      expect(yield* store.has("fresh-key")).toBe(false);
      yield* store.record("fresh-key");
      expect(yield* store.has("fresh-key")).toBe(true);
    }).pipe(Effect.scoped),
);

it.effect(
  "completes an interrupted quarantine under the original deadline without issuing a second recovery window",
  () =>
    Effect.gen(function* () {
      const start = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-06-01T12:00:00Z"));
      const ttlMs = Duration.toMillis(DpopReplayStore.DPOP_REPLAY_TTL);
      const originalDeadline = start + ttlMs;

      // Case 1: Process restarts mid-window after persisting a pending sentinel before quarantine.
      const dirMidWindow = yield* makeTempDir();
      const dbPathMid = NodePath.join(dirMidWindow, DpopReplayStore.DPOP_REPLAY_DB_FILENAME);
      const sentinelMid = `${dbPathMid}.recovery-until`;
      yield* TestClock.setTime(start + Math.floor(ttlMs / 2));

      NodeFS.writeFileSync(dbPathMid, "corrupt sqlite bytes");
      NodeFS.writeFileSync(sentinelMid, `${originalDeadline} pending\n`, { mode: 0o600 });

      const midScope = yield* Scope.make();
      const midStore = yield* DpopReplayStore.makeAtPath(dbPathMid).pipe(Scope.provide(midScope));

      // Still fails closed during the original window, while completing quarantine in place.
      const midAttempt = yield* midStore.has("key-during-window").pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(midAttempt));
      expect(
        NodeFS.readdirSync(dirMidWindow).some((name) =>
          name.startsWith(`${DpopReplayStore.DPOP_REPLAY_DB_FILENAME}.corrupt.`),
        ),
      ).toBe(true);
      expect(NodeFS.readFileSync(sentinelMid, "utf8").trim()).toBe(
        `${originalDeadline} quarantined`,
      );

      // Exactly at the original deadline, recovery finishes immediately with no second window.
      yield* TestClock.setTime(originalDeadline);
      expect(yield* midStore.has("fresh-after-original-deadline")).toBe(false);
      yield* midStore.record("fresh-after-original-deadline");
      expect(yield* midStore.has("fresh-after-original-deadline")).toBe(true);
      expect(NodeFS.existsSync(sentinelMid)).toBe(false);
      yield* Scope.close(midScope, Exit.void);

      // Case 2: Process restarts only after the original deadline already expired with quarantine still pending.
      const dirPostWindow = yield* makeTempDir();
      const dbPathPost = NodePath.join(dirPostWindow, DpopReplayStore.DPOP_REPLAY_DB_FILENAME);
      const sentinelPost = `${dbPathPost}.recovery-until`;
      yield* TestClock.setTime(originalDeadline);

      NodeFS.writeFileSync(dbPathPost, "corrupt sqlite bytes");
      NodeFS.writeFileSync(sentinelPost, `${originalDeadline} pending\n`, { mode: 0o600 });

      const postScope = yield* Scope.make();
      const postStore = yield* DpopReplayStore.makeAtPath(dbPathPost).pipe(
        Scope.provide(postScope),
      );
      expect(yield* postStore.has("fresh-after-expiry")).toBe(false);
      yield* postStore.record("fresh-after-expiry");
      expect(yield* postStore.has("fresh-after-expiry")).toBe(true);
      expect(
        NodeFS.readdirSync(dirPostWindow).some((name) =>
          name.startsWith(`${DpopReplayStore.DPOP_REPLAY_DB_FILENAME}.corrupt.`),
        ),
      ).toBe(true);
      expect(NodeFS.existsSync(sentinelPost)).toBe(false);
      yield* Scope.close(postScope, Exit.void);
    }).pipe(Effect.scoped),
);
