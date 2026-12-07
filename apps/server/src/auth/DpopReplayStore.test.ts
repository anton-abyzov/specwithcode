// @effect-diagnostics nodeBuiltinImport:off -- tests verify on-disk SQLite file permissions and restart persistence.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import { assert, expect, it } from "@effect/vitest";
import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Scope from "effect/Scope";
import * as TestClock from "effect/testing/TestClock";

import * as DpopReplayStore from "./DpopReplayStore.ts";

const expectPendingV2Sentinel = (
  sentinelPath: string,
  expectedUntilMs: number,
  expectedActiveFile = DpopReplayStore.DPOP_REPLAY_DB_FILENAME,
) => {
  const parsed = JSON.parse(NodeFS.readFileSync(sentinelPath, "utf8")) as {
    readonly version: number;
    readonly untilMs: number;
    readonly state: string;
    readonly dbFingerprint: string | null;
    readonly activeFile: string;
  };
  expect(parsed.version).toBe(2);
  expect(parsed.untilMs).toBe(expectedUntilMs);
  expect(parsed.state).toBe("pending");
  expect(parsed.dbFingerprint).toMatch(/^[0-9a-f]{64}$/);
  expect(parsed.activeFile).toBe(expectedActiveFile);
  return parsed;
};

const spawnLockHolder = (lockPath: string) =>
  Effect.acquireRelease(
    Effect.callback<
      {
        readonly child: NodeChildProcess.ChildProcess;
        readonly release: () => Promise<void>;
        readonly killHard: () => Promise<void>;
      },
      Error
    >((resume) => {
      const script = [
        'const sqlite = require("node:sqlite");',
        'const fs = require("node:fs");',
        "const lockPath = process.argv[1];",
        'try { const fd = fs.openSync(lockPath, "wx", 0o600); fs.closeSync(fd); } catch (e) { if (e.code !== "EEXIST") throw e; }',
        "const db = new sqlite.DatabaseSync(lockPath, { allowExtension: false });",
        'db.exec("PRAGMA busy_timeout = 0;");',
        'db.exec("BEGIN EXCLUSIVE;");',
        'process.stdout.write("LOCKED\\n");',
        "process.stdin.resume();",
        'process.stdin.on("data", () => { try { db.exec("ROLLBACK;"); } catch {} db.close(); process.exit(0); });',
      ].join("\n");
      const child = NodeChildProcess.spawn(process.execPath, ["-e", script, lockPath], {
        stdio: ["pipe", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      let settled = false;
      const done = (
        effect:
          | Effect.Effect<never, DpopReplayStore.DpopReplayStoreError>
          | Effect.Effect<{
              readonly child: NodeChildProcess.ChildProcess;
              readonly release: () => Promise<void>;
              readonly killHard: () => Promise<void>;
            }>,
      ) => {
        if (settled) return;
        settled = true;
        resume(effect);
      };
      const waitExit = () =>
        new Promise<void>((resolve) => {
          if (child.exitCode !== null || child.signalCode !== null) {
            resolve();
            return;
          }
          child.once("exit", () => resolve());
        });
      child.stdout.on("data", (chunk) => {
        stdout += String(chunk);
        if (stdout.includes("LOCKED\n")) {
          done(
            Effect.succeed({
              child,
              release: async () => {
                if (child.exitCode === null && child.signalCode === null) {
                  child.stdin.write("release\n");
                  child.stdin.end();
                }
                await waitExit();
              },
              killHard: async () => {
                if (child.exitCode === null && child.signalCode === null) {
                  child.kill("SIGKILL");
                }
                await waitExit();
              },
            }),
          );
        }
      });
      child.stderr.on("data", (chunk) => {
        stderr += String(chunk);
      });
      child.once("error", (error) =>
        done(
          Effect.fail(
            new DpopReplayStore.DpopReplayStoreError({
              operation: "has",
              cause: error,
            }),
          ),
        ),
      );
      child.once("exit", (code, signal) => {
        if (!settled) {
          done(
            Effect.fail(
              new DpopReplayStore.DpopReplayStoreError({
                operation: "has",
                cause: new Error(
                  `Lock holder exited before acquiring lock (code=${code}, signal=${signal}): ${stderr}`,
                ),
              }),
            ),
          );
        }
      });
    }),
    (holder) => Effect.promise(() => holder.killHard()),
  );

const makeTempDir = () =>
  Effect.acquireRelease(
    Effect.sync(() => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "studio-dpop-replay-"))),
    (dir) =>
      Effect.sync(() => {
        NodeFS.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      }),
  );

const makeChildScope = () =>
  Effect.acquireRelease(Scope.make(), (scope) => Scope.close(scope, Exit.void));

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

      const corruptBytes = "not a sqlite database at all";
      NodeFS.writeFileSync(dbPath, corruptBytes);

      const firstScope = yield* Scope.make();
      const firstStore = yield* DpopReplayStore.makeAtPath(dbPath).pipe(Scope.provide(firstScope));

      // Detecting corruption retains the corrupt file in place and fails closed instead of accepting replays.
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

      const entriesDuringWindow = NodeFS.readdirSync(dir);
      expect(NodeFS.readFileSync(dbPath, "utf8")).toBe(corruptBytes);
      expect(
        entriesDuringWindow.some((name) =>
          name.startsWith(`${DpopReplayStore.DPOP_REPLAY_DB_FILENAME}.corrupt.`),
        ),
      ).toBe(false);
      expect(
        entriesDuringWindow.includes(`${DpopReplayStore.DPOP_REPLAY_DB_FILENAME}.recovery-until`),
      ).toBe(true);
      if ((yield* HostProcessPlatform) !== "win32") {
        expect(NodeFS.statSync(`${dbPath}.recovery-until`).mode & 0o777).toBe(0o600);
      }

      // Close and reopen before the TTL window expires: restart must remain fail-closed with DB retained.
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
      expect(NodeFS.readFileSync(dbPath, "utf8")).toBe(corruptBytes);

      // Once the full replay TTL window has elapsed, the corrupt file is quarantined, normal
      // operations resume on a fresh 0o600 DB, and the recovery sentinel is removed.
      yield* TestClock.adjust(Duration.millis(1));
      expect(yield* secondStore.has("fresh-key")).toBe(false);
      yield* secondStore.record("fresh-key");
      expect(yield* secondStore.has("fresh-key")).toBe(true);
      expect(
        NodeFS.readdirSync(dir).some((name) =>
          name.startsWith(`${DpopReplayStore.DPOP_REPLAY_DB_FILENAME}.corrupt.`),
        ),
      ).toBe(true);
      expect(NodeFS.existsSync(`${dbPath}.recovery-until`)).toBe(false);
      if ((yield* HostProcessPlatform) !== "win32") {
        expect(NodeFS.statSync(dbPath).mode & 0o777).toBe(0o600);
      }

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
  "stays fail-closed on restart if the recovery sentinel is lost mid-window on platforms without directory fsync",
  () =>
    Effect.gen(function* () {
      const dir = yield* makeTempDir();
      const dbPath = NodePath.join(dir, DpopReplayStore.DPOP_REPLAY_DB_FILENAME);
      const sentinelPath = `${dbPath}.recovery-until`;
      const start = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-06-01T12:00:00Z"));
      yield* TestClock.setTime(start);

      const corruptBytes = "not a sqlite database at all";
      NodeFS.writeFileSync(dbPath, corruptBytes);

      const firstScope = yield* Scope.make();
      const firstStore = yield* DpopReplayStore.makeAtPath(dbPath, {
        // Simulate Windows or a POSIX filesystem without directory fsync.
        fsyncDir: () => {},
      }).pipe(Scope.provide(firstScope));

      const firstAttempt = yield* firstStore.has("possibly-replayed-key").pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(firstAttempt));
      expect(NodeFS.readFileSync(dbPath, "utf8")).toBe(corruptBytes);
      expect(NodeFS.existsSync(sentinelPath)).toBe(true);
      yield* Scope.close(firstScope, Exit.void);

      // Simulate power loss dropping the unsynced sentinel directory entry mid-window.
      NodeFS.unlinkSync(sentinelPath);
      yield* TestClock.adjust(Duration.minutes(1));

      const secondScope = yield* Scope.make();
      const secondStore = yield* DpopReplayStore.makeAtPath(dbPath, {
        fsyncDir: () => {},
      }).pipe(Scope.provide(secondScope));
      const restartAttempt = yield* secondStore.record("possibly-replayed-key").pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(restartAttempt));
      if (Exit.isFailure(restartAttempt)) {
        const reason = restartAttempt.cause.reasons[0];
        expect(reason?._tag).toBe("Fail");
        if (reason?._tag === "Fail") {
          expect(DpopReplayStore.isDpopReplayStoreError(reason.error)).toBe(true);
        }
      }
      // Corrupt DB is still in place and a new sentinel enforces fail-closed recovery.
      expect(NodeFS.readFileSync(dbPath, "utf8")).toBe(corruptBytes);
      expect(NodeFS.existsSync(sentinelPath)).toBe(true);
      yield* Scope.close(secondScope, Exit.void);
    }).pipe(Effect.scoped),
);

it.effect(
  "keeps the corrupt database untouched when directory fsync fails with EIO and recovers cleanly after expiry once sync succeeds",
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

      // First failure keeps the corrupt DB in place when syncing the sentinel directory fails.
      const firstAttempt = yield* store.has("replayed-key").pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(firstAttempt));
      expect(NodeFS.readFileSync(dbPath, "utf8")).toBe(corruptBytes);
      expect(
        NodeFS.readdirSync(dir).some((name) =>
          name.startsWith(`${DpopReplayStore.DPOP_REPLAY_DB_FILENAME}.corrupt.`),
        ),
      ).toBe(false);

      // A retry during the window stays fail-closed and keeps the corrupt DB untouched.
      const secondAttempt = yield* store.record("replayed-key").pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(secondAttempt));
      expect(NodeFS.readFileSync(dbPath, "utf8")).toBe(corruptBytes);
      expect(
        NodeFS.readdirSync(dir).some((name) =>
          name.startsWith(`${DpopReplayStore.DPOP_REPLAY_DB_FILENAME}.corrupt.`),
        ),
      ).toBe(false);

      // At expiry while directory sync still fails, recovery fails closed without dropping the sentinel.
      yield* TestClock.adjust(DpopReplayStore.DPOP_REPLAY_TTL);
      const expiredWhileFailing = yield* store.has("fresh-key").pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(expiredWhileFailing));
      expect(NodeFS.existsSync(sentinelPath)).toBe(true);

      // Once directory sync recovers, expired recovery finishes quarantine, clears the sentinel, and resumes.
      shouldFailSync = false;
      expect(yield* store.has("fresh-key")).toBe(false);
      yield* store.record("fresh-key");
      expect(yield* store.has("fresh-key")).toBe(true);
      expect(
        NodeFS.readdirSync(dir).some((name) =>
          name.startsWith(`${DpopReplayStore.DPOP_REPLAY_DB_FILENAME}.corrupt.`),
        ),
      ).toBe(true);
      expect(NodeFS.existsSync(sentinelPath)).toBe(false);
    }).pipe(Effect.scoped),
);

it.effect(
  "completes pending and legacy bare-numeric recovery sentinels under the original deadline without a second window and preserves healthy DBs",
  () =>
    Effect.gen(function* () {
      const start = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-06-01T12:00:00Z"));
      const ttlMs = Duration.toMillis(DpopReplayStore.DPOP_REPLAY_TTL);
      const originalDeadline = start + ttlMs;

      // Case 1: Process restarts mid-window with a pending sentinel and corrupt DB still in place.
      const dirMidWindow = yield* makeTempDir();
      const dbPathMid = NodePath.join(dirMidWindow, DpopReplayStore.DPOP_REPLAY_DB_FILENAME);
      const sentinelMid = `${dbPathMid}.recovery-until`;
      yield* TestClock.setTime(start + Math.floor(ttlMs / 2));

      NodeFS.writeFileSync(dbPathMid, "corrupt sqlite bytes");
      NodeFS.writeFileSync(sentinelMid, `${originalDeadline} pending\n`, { mode: 0o600 });

      const midScope = yield* Scope.make();
      const midStore = yield* DpopReplayStore.makeAtPath(dbPathMid).pipe(Scope.provide(midScope));

      // Still fails closed during the original window with the corrupt DB retained in place.
      const midAttempt = yield* midStore.has("key-during-window").pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(midAttempt));
      expect(
        NodeFS.readdirSync(dirMidWindow).some((name) =>
          name.startsWith(`${DpopReplayStore.DPOP_REPLAY_DB_FILENAME}.corrupt.`),
        ),
      ).toBe(false);

      // Exactly at the original deadline, quarantine runs and recovery finishes with no second window.
      yield* TestClock.setTime(originalDeadline);
      expect(yield* midStore.has("fresh-after-original-deadline")).toBe(false);
      yield* midStore.record("fresh-after-original-deadline");
      expect(yield* midStore.has("fresh-after-original-deadline")).toBe(true);
      expect(
        NodeFS.readdirSync(dirMidWindow).some((name) =>
          name.startsWith(`${DpopReplayStore.DPOP_REPLAY_DB_FILENAME}.corrupt.`),
        ),
      ).toBe(true);
      expect(NodeFS.existsSync(sentinelMid)).toBe(false);
      yield* Scope.close(midScope, Exit.void);

      // Case 2: Legacy bare-numeric sentinel (`<untilMs>`) with corrupt DB still on disk
      // (previous build stopped between writing the sentinel and moving the corrupt DB).
      const dirLegacyCorrupt = yield* makeTempDir();
      const dbPathLegacyCorrupt = NodePath.join(
        dirLegacyCorrupt,
        DpopReplayStore.DPOP_REPLAY_DB_FILENAME,
      );
      const sentinelLegacyCorrupt = `${dbPathLegacyCorrupt}.recovery-until`;
      yield* TestClock.setTime(start + Math.floor(ttlMs / 2));

      NodeFS.writeFileSync(dbPathLegacyCorrupt, "corrupt sqlite bytes");
      NodeFS.writeFileSync(sentinelLegacyCorrupt, `${originalDeadline}\n`, { mode: 0o600 });

      const legacyCorruptScope = yield* Scope.make();
      const legacyCorruptStore = yield* DpopReplayStore.makeAtPath(dbPathLegacyCorrupt).pipe(
        Scope.provide(legacyCorruptScope),
      );
      const legacyBeforeExpiry = yield* legacyCorruptStore.has("before-expiry").pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(legacyBeforeExpiry));

      // At originalDeadline, quarantines the corrupt DB immediately with no second recovery window.
      yield* TestClock.setTime(originalDeadline);
      expect(yield* legacyCorruptStore.has("fresh-after-legacy-corrupt")).toBe(false);
      yield* legacyCorruptStore.record("fresh-after-legacy-corrupt");
      expect(yield* legacyCorruptStore.has("fresh-after-legacy-corrupt")).toBe(true);
      expect(
        NodeFS.readdirSync(dirLegacyCorrupt).some((name) =>
          name.startsWith(`${DpopReplayStore.DPOP_REPLAY_DB_FILENAME}.corrupt.`),
        ),
      ).toBe(true);
      expect(NodeFS.existsSync(sentinelLegacyCorrupt)).toBe(false);
      yield* Scope.close(legacyCorruptScope, Exit.void);

      // Case 3: Legacy bare-numeric sentinel (`<untilMs>`) after legacy quarantine already
      // produced a healthy DB containing recorded markers — healthy DB must be preserved.
      const dirLegacyHealthy = yield* makeTempDir();
      const dbPathLegacyHealthy = NodePath.join(
        dirLegacyHealthy,
        DpopReplayStore.DPOP_REPLAY_DB_FILENAME,
      );
      const sentinelLegacyHealthy = `${dbPathLegacyHealthy}.recovery-until`;
      yield* TestClock.setTime(start);

      const seedScope = yield* Scope.make();
      const seedStore = yield* DpopReplayStore.makeAtPath(dbPathLegacyHealthy).pipe(
        Scope.provide(seedScope),
      );
      yield* seedStore.record("preserved-marker", { ttl: Duration.minutes(30) });
      yield* Scope.close(seedScope, Exit.void);

      NodeFS.writeFileSync(sentinelLegacyHealthy, `${originalDeadline}\n`, { mode: 0o600 });
      yield* TestClock.setTime(originalDeadline);

      const legacyHealthyScope = yield* Scope.make();
      const legacyHealthyStore = yield* DpopReplayStore.makeAtPath(dbPathLegacyHealthy).pipe(
        Scope.provide(legacyHealthyScope),
      );
      expect(yield* legacyHealthyStore.has("preserved-marker")).toBe(true);
      expect(
        NodeFS.readdirSync(dirLegacyHealthy).some((name) =>
          name.startsWith(`${DpopReplayStore.DPOP_REPLAY_DB_FILENAME}.corrupt.`),
        ),
      ).toBe(false);
      expect(NodeFS.existsSync(sentinelLegacyHealthy)).toBe(false);
      yield* Scope.close(legacyHealthyScope, Exit.void);

      // Case 4: Expired pending sentinel reappearing (e.g. sentinel-unlink rollback after crash)
      // next to an already-recovered healthy DB preserves the healthy DB and its markers.
      NodeFS.writeFileSync(sentinelLegacyHealthy, `${originalDeadline} pending\n`, {
        mode: 0o600,
      });
      const rollbackScope = yield* Scope.make();
      const rollbackStore = yield* DpopReplayStore.makeAtPath(dbPathLegacyHealthy).pipe(
        Scope.provide(rollbackScope),
      );
      expect(yield* rollbackStore.has("preserved-marker")).toBe(true);
      expect(
        NodeFS.readdirSync(dirLegacyHealthy).some((name) =>
          name.startsWith(`${DpopReplayStore.DPOP_REPLAY_DB_FILENAME}.corrupt.`),
        ),
      ).toBe(false);
      expect(NodeFS.existsSync(sentinelLegacyHealthy)).toBe(false);
      yield* Scope.close(rollbackScope, Exit.void);
    }).pipe(Effect.scoped),
);

it.effect(
  "refuses to let a stale expired sentinel quarantine a newer corrupted DB generation and enforces a fresh fail-closed window",
  () =>
    Effect.gen(function* () {
      const start = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-06-01T12:00:00Z"));
      const ttlMs = Duration.toMillis(DpopReplayStore.DPOP_REPLAY_TTL);

      // Scenario A: An expired `quarantined` sentinel (e.g. from v1.1.29) sits beside a
      // replacement DB that accepted live proofs and later became corrupt. Expiry must clear
      // the stale sentinel and open a fresh 10-minute fail-closed window instead of
      // immediately quarantining the newly corrupted DB and discarding live replay markers.
      const dirQuarantined = yield* makeTempDir();
      const dbPathQuarantined = NodePath.join(
        dirQuarantined,
        DpopReplayStore.DPOP_REPLAY_DB_FILENAME,
      );
      const sentinelQuarantined = `${dbPathQuarantined}.recovery-until`;
      yield* TestClock.setTime(start + ttlMs + 5_000);

      const newCorruptBytes = "newer replacement db corrupted at T1";
      NodeFS.writeFileSync(dbPathQuarantined, newCorruptBytes);
      NodeFS.writeFileSync(sentinelQuarantined, `${start + ttlMs} quarantined\n`, {
        mode: 0o600,
      });

      const scopeA = yield* Scope.make();
      const storeA = yield* DpopReplayStore.makeAtPath(dbPathQuarantined).pipe(
        Scope.provide(scopeA),
      );
      const attemptA = yield* storeA.has("live-proof-in-replacement-db").pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(attemptA));
      if (Exit.isFailure(attemptA)) {
        const reason = attemptA.cause.reasons[0];
        expect(reason?._tag).toBe("Fail");
        if (reason?._tag === "Fail") {
          expect(DpopReplayStore.isDpopReplayStoreError(reason.error)).toBe(true);
        }
      }
      // Must NOT have quarantined the newer DB yet; must have written a fresh fingerprinted pending window.
      expect(NodeFS.readFileSync(dbPathQuarantined, "utf8")).toBe(newCorruptBytes);
      expect(
        NodeFS.readdirSync(dirQuarantined).some((name) =>
          name.startsWith(`${DpopReplayStore.DPOP_REPLAY_DB_FILENAME}.corrupt.`),
        ),
      ).toBe(false);
      const freshDeadlineA = start + ttlMs + 5_000 + ttlMs;
      expectPendingV2Sentinel(sentinelQuarantined, freshDeadlineA);
      yield* Scope.close(scopeA, Exit.void);

      // Scenario B: An expired fingerprinted `pending <old-hash>` sentinel reappears after a
      // crash/rollback beside a different, newly corrupted replacement DB (`<new-hash>`).
      // Because the fingerprints differ, the old deadline cannot authorize quarantining the
      // new DB; a fresh fail-closed window must start for the new generation.
      const dirRollback = yield* makeTempDir();
      const dbPathRollback = NodePath.join(dirRollback, DpopReplayStore.DPOP_REPLAY_DB_FILENAME);
      const sentinelRollback = `${dbPathRollback}.recovery-until`;
      yield* TestClock.setTime(start);

      // Step 1: First corruption generation records a fingerprinted `pending` sentinel.
      NodeFS.writeFileSync(dbPathRollback, "first corrupt generation");
      const gen1Scope = yield* Scope.make();
      const gen1Store = yield* DpopReplayStore.makeAtPath(dbPathRollback).pipe(
        Scope.provide(gen1Scope),
      );
      assert.isTrue(Exit.isFailure(yield* gen1Store.has("gen1-key").pipe(Effect.exit)));
      const savedOldSentinel = NodeFS.readFileSync(sentinelRollback, "utf8");
      expectPendingV2Sentinel(sentinelRollback, start + ttlMs);
      yield* Scope.close(gen1Scope, Exit.void);

      // Step 2: Recovery expires, replacement DB runs, then later corrupts into a distinct file,
      // and a crash rolls back the old expired `pending` sentinel.
      const t2 = start + ttlMs + 60_000;
      yield* TestClock.setTime(t2);
      const gen2CorruptBytes = "second generation replacement db corrupted at T2";
      NodeFS.writeFileSync(dbPathRollback, gen2CorruptBytes);
      NodeFS.writeFileSync(sentinelRollback, savedOldSentinel, { mode: 0o600 });

      const gen2Scope = yield* Scope.make();
      const gen2Store = yield* DpopReplayStore.makeAtPath(dbPathRollback).pipe(
        Scope.provide(gen2Scope),
      );
      const gen2Attempt = yield* gen2Store.record("gen2-live-replay").pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(gen2Attempt));
      expect(NodeFS.readFileSync(dbPathRollback, "utf8")).toBe(gen2CorruptBytes);
      expect(
        NodeFS.readdirSync(dirRollback).some((name) =>
          name.startsWith(`${DpopReplayStore.DPOP_REPLAY_DB_FILENAME}.corrupt.`),
        ),
      ).toBe(false);
      const gen2Deadline = t2 + ttlMs;
      expectPendingV2Sentinel(sentinelRollback, gen2Deadline);

      // Stays fail-closed until the new generation's full TTL elapses, then quarantines and recovers.
      yield* TestClock.setTime(gen2Deadline - 1);
      assert.isTrue(Exit.isFailure(yield* gen2Store.has("gen2-live-replay").pipe(Effect.exit)));

      yield* TestClock.setTime(gen2Deadline);
      expect(yield* gen2Store.has("after-gen2-recovery")).toBe(false);
      yield* gen2Store.record("after-gen2-recovery");
      expect(yield* gen2Store.has("after-gen2-recovery")).toBe(true);
      expect(
        NodeFS.readdirSync(dirRollback).some((name) =>
          name.startsWith(`${DpopReplayStore.DPOP_REPLAY_DB_FILENAME}.corrupt.`),
        ),
      ).toBe(true);
      expect(NodeFS.existsSync(sentinelRollback)).toBe(false);
      yield* Scope.close(gen2Scope, Exit.void);

      // Scenario C: An already-expired unfingerprinted legacy bare-numeric sentinel beside a
      // corrupt DB cannot prove which generation expired, so it opens a fresh fail-closed window.
      const dirExpiredLegacy = yield* makeTempDir();
      const dbPathExpiredLegacy = NodePath.join(
        dirExpiredLegacy,
        DpopReplayStore.DPOP_REPLAY_DB_FILENAME,
      );
      const sentinelExpiredLegacy = `${dbPathExpiredLegacy}.recovery-until`;
      const t3 = start + ttlMs + 120_000;
      yield* TestClock.setTime(t3);

      const legacyBytes = "ambiguous corrupt db beside expired legacy sentinel";
      NodeFS.writeFileSync(dbPathExpiredLegacy, legacyBytes);
      NodeFS.writeFileSync(sentinelExpiredLegacy, `${start + ttlMs}\n`, { mode: 0o600 });

      const legacyScope = yield* Scope.make();
      const legacyStore = yield* DpopReplayStore.makeAtPath(dbPathExpiredLegacy).pipe(
        Scope.provide(legacyScope),
      );
      assert.isTrue(Exit.isFailure(yield* legacyStore.has("ambiguous-key").pipe(Effect.exit)));
      expect(NodeFS.readFileSync(dbPathExpiredLegacy, "utf8")).toBe(legacyBytes);
      expect(
        NodeFS.readdirSync(dirExpiredLegacy).some((name) =>
          name.startsWith(`${DpopReplayStore.DPOP_REPLAY_DB_FILENAME}.corrupt.`),
        ),
      ).toBe(false);
      expectPendingV2Sentinel(sentinelExpiredLegacy, t3 + ttlMs);
      yield* Scope.close(legacyScope, Exit.void);
    }).pipe(Effect.scoped),
);

it.effect(
  "fails closed on restart after sentinel loss even when only a mid-file B-tree page is corrupt",
  () =>
    Effect.gen(function* () {
      const dir = yield* makeTempDir();
      const dbPath = NodePath.join(dir, DpopReplayStore.DPOP_REPLAY_DB_FILENAME);
      const sentinelPath = `${dbPath}.recovery-until`;
      const start = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-06-01T12:00:00Z"));
      yield* TestClock.setTime(start);

      // Seed enough replay markers to span multiple SQLite B-tree pages beyond page 1.
      const seedScope = yield* Scope.make();
      const seedStore = yield* DpopReplayStore.makeAtPath(dbPath).pipe(Scope.provide(seedScope));
      for (let i = 0; i < 250; i++) {
        yield* seedStore.record(`proof-key-${String(i).padStart(4, "0")}-${"x".repeat(48)}`);
      }
      yield* Scope.close(seedScope, Exit.void);

      // Corrupt only the last 4096-byte page so the SQLite header and schema on page 1
      // remain intact (a plain open + DDL succeeds without integrity_check).
      const bytes = NodeFS.readFileSync(dbPath);
      expect(bytes.length).toBeGreaterThanOrEqual(8192);
      const corrupted = Buffer.from(bytes);
      corrupted.fill(0xff, corrupted.length - 4096);
      NodeFS.writeFileSync(dbPath, corrupted);

      // Confirm raw SQLite open + schema check succeeds without PRAGMA integrity_check.
      const rawDb = new NodeSqlite.DatabaseSync(dbPath, { allowExtension: false });
      try {
        rawDb.exec(
          "CREATE TABLE IF NOT EXISTS dpop_replay_markers (replay_key TEXT PRIMARY KEY, expires_at_ms INTEGER NOT NULL) WITHOUT ROWID;",
        );
      } finally {
        rawDb.close();
      }

      // Simulate restart right after power loss dropped the recovery sentinel:
      // even an unrelated key lookup must fail closed via openDatabaseAt integrity_check.
      const restartScope = yield* Scope.make();
      const restartStore = yield* DpopReplayStore.makeAtPath(dbPath, {
        fsyncDir: () => {},
      }).pipe(Scope.provide(restartScope));

      const unrelatedHas = yield* restartStore.has("unrelated-fresh-key").pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(unrelatedHas));
      if (Exit.isFailure(unrelatedHas)) {
        const reason = unrelatedHas.cause.reasons[0];
        expect(reason?._tag).toBe("Fail");
        if (reason?._tag === "Fail") {
          expect(DpopReplayStore.isDpopReplayStoreError(reason.error)).toBe(true);
        }
      }
      const unrelatedRecord = yield* restartStore.record("unrelated-fresh-key").pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(unrelatedRecord));
      expect(NodeFS.existsSync(sentinelPath)).toBe(true);
      expect(
        NodeFS.readdirSync(dir).some((name) =>
          name.startsWith(`${DpopReplayStore.DPOP_REPLAY_DB_FILENAME}.corrupt.`),
        ),
      ).toBe(false);
      yield* Scope.close(restartScope, Exit.void);
    }).pipe(Effect.scoped),
);

it.effect(
  "serializes concurrent recovery finalizers so a waiting finalizer preserves the healthy replacement DB",
  () =>
    Effect.gen(function* () {
      const start = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-06-01T12:00:00Z"));
      const ttlMs = Duration.toMillis(DpopReplayStore.DPOP_REPLAY_TTL);

      // Scenario A: Deterministic cross-process handoff — a waiting store blocks on the
      // OS-kernel recovery lock while another OS process finalizes the expired pending recovery,
      // creates a healthy replacement DB, records a marker, and releases the lock.
      const dirHandoff = yield* makeTempDir();
      const dbPathHandoff = NodePath.join(dirHandoff, DpopReplayStore.DPOP_REPLAY_DB_FILENAME);
      const sentinelHandoff = `${dbPathHandoff}.recovery-until`;
      const lockHandoff = `${dbPathHandoff}.recovery-lock.sqlite`;
      yield* TestClock.setTime(start);

      NodeFS.writeFileSync(dbPathHandoff, "corrupt-handoff-gen1");
      const detectScope = yield* Scope.make();
      const detectStore = yield* DpopReplayStore.makeAtPath(dbPathHandoff, {
        fsyncDir: () => {},
      }).pipe(Scope.provide(detectScope));
      assert.isTrue(Exit.isFailure(yield* detectStore.has("probe").pipe(Effect.exit)));
      yield* Scope.close(detectScope, Exit.void);

      const expiredAt = start + ttlMs;
      yield* TestClock.setTime(expiredAt);

      // Spawn a real child OS process holding SQLite BEGIN EXCLUSIVE on the recovery lock.
      const holder = yield* spawnLockHolder(lockHandoff);
      expect(NodeFS.statSync(lockHandoff).size).toBe(0);
      if ((yield* HostProcessPlatform) !== "win32") {
        expect(NodeFS.statSync(lockHandoff).mode & 0o777).toBe(0o600);
      }

      const waitingScope = yield* Scope.make();
      const waitingStore = yield* DpopReplayStore.makeAtPath(dbPathHandoff, {
        fsyncDir: () => {},
        lockTimeoutMs: 5_000,
        lockPollMs: 5,
      }).pipe(Scope.provide(waitingScope));
      const waitingFiber = yield* Effect.forkChild(waitingStore.has("peer-live-marker"));

      // Give the waiting fiber a brief wall-clock turn to observe real OS lock contention.
      yield* Effect.callback<void>((resume) => {
        // @effect-diagnostics-next-line globalTimersInEffect:off -- brief wall pause to let the waiting fiber hit lock contention.
        const timer = setTimeout(() => resume(Effect.void), 40);
        return Effect.sync(() => clearTimeout(timer));
      });

      // Process A finishes quarantining gen1, deletes sentinel, creates healthy gen2 DB with
      // a live replay marker, and releases the OS lock.
      NodeFS.renameSync(dbPathHandoff, `${dbPathHandoff}.corrupt.${expiredAt}`);
      NodeFS.rmSync(sentinelHandoff, { force: true });
      const replacementDb = new NodeSqlite.DatabaseSync(dbPathHandoff, { allowExtension: false });
      try {
        replacementDb.exec("PRAGMA journal_mode = WAL;");
        replacementDb.exec(`
          CREATE TABLE IF NOT EXISTS dpop_replay_markers (
            replay_key TEXT PRIMARY KEY,
            expires_at_ms INTEGER NOT NULL
          ) STRICT, WITHOUT ROWID;
          CREATE INDEX IF NOT EXISTS dpop_replay_markers_expires_at_ms
            ON dpop_replay_markers (expires_at_ms);
        `);
        replacementDb
          .prepare("INSERT INTO dpop_replay_markers (replay_key, expires_at_ms) VALUES (?, ?)")
          .run("peer-live-marker", expiredAt + ttlMs);
      } finally {
        replacementDb.close();
      }
      yield* Effect.promise(() => holder.release());

      // Process B acquires the OS lock, sees no sentinel, opens the healthy replacement DB,
      // and observes Process A's marker instead of quarantining the replacement DB.
      expect(yield* Fiber.join(waitingFiber)).toBe(true);
      const corruptFilesHandoff = NodeFS.readdirSync(dirHandoff).filter((name) =>
        name.startsWith(`${DpopReplayStore.DPOP_REPLAY_DB_FILENAME}.corrupt.`),
      );
      expect(corruptFilesHandoff).toHaveLength(1);
      expect(NodeFS.statSync(lockHandoff).size).toBe(0);
      expect(NodeFS.existsSync(sentinelHandoff)).toBe(false);
      yield* Scope.close(waitingScope, Exit.void);

      // Scenario B: Two stores race directly at recovery expiry; both succeed, both markers
      // survive in the single healthy replacement DB, and only one quarantine file is created.
      const dirRace = yield* makeTempDir();
      const dbPathRace = NodePath.join(dirRace, DpopReplayStore.DPOP_REPLAY_DB_FILENAME);
      yield* TestClock.setTime(start);

      NodeFS.writeFileSync(dbPathRace, "corrupt-concurrent-race");
      const s1Scope = yield* Scope.make();
      const s2Scope = yield* Scope.make();
      const store1 = yield* DpopReplayStore.makeAtPath(dbPathRace, { fsyncDir: () => {} }).pipe(
        Scope.provide(s1Scope),
      );
      const store2 = yield* DpopReplayStore.makeAtPath(dbPathRace, { fsyncDir: () => {} }).pipe(
        Scope.provide(s2Scope),
      );
      assert.isTrue(Exit.isFailure(yield* store1.has("init").pipe(Effect.exit)));
      assert.isTrue(Exit.isFailure(yield* store2.has("init").pipe(Effect.exit)));

      yield* TestClock.setTime(start + ttlMs);
      yield* Effect.all([store1.record("race-marker-1"), store2.record("race-marker-2")], {
        concurrency: "unbounded",
      });
      expect(yield* store1.has("race-marker-1")).toBe(true);
      expect(yield* store1.has("race-marker-2")).toBe(true);
      expect(yield* store2.has("race-marker-1")).toBe(true);
      expect(yield* store2.has("race-marker-2")).toBe(true);
      expect(
        NodeFS.readdirSync(dirRace).filter((name) =>
          name.startsWith(`${DpopReplayStore.DPOP_REPLAY_DB_FILENAME}.corrupt.`),
        ),
      ).toHaveLength(1);
      expect(NodeFS.statSync(`${dbPathRace}.recovery-lock.sqlite`).size).toBe(0);
      yield* Scope.close(s1Scope, Exit.void);
      yield* Scope.close(s2Scope, Exit.void);
    }).pipe(Effect.scoped),
);

it.effect(
  "auto-releases OS recovery lock on SIGKILL and fails closed on live-lock timeout or corrupt lock file",
  () =>
    Effect.gen(function* () {
      const start = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-06-01T12:00:00Z"));
      const ttlMs = Duration.toMillis(DpopReplayStore.DPOP_REPLAY_TTL);

      // Scenario A: A holder process killed with SIGKILL has its OS-kernel lock released
      // automatically so expired recovery finalizes immediately without PID heuristics.
      const dirSigkill = yield* makeTempDir();
      const dbPathSigkill = NodePath.join(dirSigkill, DpopReplayStore.DPOP_REPLAY_DB_FILENAME);
      const lockSigkill = `${dbPathSigkill}.recovery-lock.sqlite`;
      yield* TestClock.setTime(start);

      NodeFS.writeFileSync(dbPathSigkill, "corrupt-with-sigkilled-holder");
      const seedScope = yield* Scope.make();
      const seedStore = yield* DpopReplayStore.makeAtPath(dbPathSigkill, {
        fsyncDir: () => {},
      }).pipe(Scope.provide(seedScope));
      assert.isTrue(Exit.isFailure(yield* seedStore.has("probe").pipe(Effect.exit)));
      yield* Scope.close(seedScope, Exit.void);

      yield* TestClock.setTime(start + ttlMs);
      const doomedHolder = yield* spawnLockHolder(lockSigkill);
      yield* Effect.promise(() => doomedHolder.killHard());

      const recoverScope = yield* Scope.make();
      const recoverStore = yield* DpopReplayStore.makeAtPath(dbPathSigkill, {
        fsyncDir: () => {},
        lockTimeoutMs: 2_000,
        lockPollMs: 5,
      }).pipe(Scope.provide(recoverScope));
      yield* recoverStore.record("after-sigkill-release");
      expect(yield* recoverStore.has("after-sigkill-release")).toBe(true);
      expect(NodeFS.statSync(lockSigkill).size).toBe(0);
      yield* Scope.close(recoverScope, Exit.void);

      // Scenario B: A live OS-process lock holder is never stolen; waiting store fails closed
      // on timeout without creating or modifying the database.
      const dirLive = yield* makeTempDir();
      const dbPathLive = NodePath.join(dirLive, DpopReplayStore.DPOP_REPLAY_DB_FILENAME);
      const lockLive = `${dbPathLive}.recovery-lock.sqlite`;
      const liveHolder = yield* spawnLockHolder(lockLive);

      const timeoutScope = yield* Scope.make();
      const timeoutStore = yield* DpopReplayStore.makeAtPath(dbPathLive, {
        fsyncDir: () => {},
        lockTimeoutMs: 60,
        lockPollMs: 10,
      }).pipe(Scope.provide(timeoutScope));
      const exit = yield* timeoutStore.record("blocked-by-live-lock").pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(exit));
      if (Exit.isFailure(exit)) {
        const reason = exit.cause.reasons[0];
        expect(reason?._tag).toBe("Fail");
        if (reason?._tag === "Fail") {
          expect(DpopReplayStore.isDpopReplayStoreError(reason.error)).toBe(true);
        }
      }
      expect(NodeFS.existsSync(dbPathLive)).toBe(false);
      yield* Effect.promise(() => liveHolder.release());
      yield* Scope.close(timeoutScope, Exit.void);

      // Scenario C: Externally corrupted non-SQLite lock file fails closed immediately.
      const dirCorruptLock = yield* makeTempDir();
      const dbPathCorruptLock = NodePath.join(
        dirCorruptLock,
        DpopReplayStore.DPOP_REPLAY_DB_FILENAME,
      );
      NodeFS.writeFileSync(`${dbPathCorruptLock}.recovery-lock.sqlite`, "not a sqlite file!", {
        mode: 0o600,
      });
      const corruptLockScope = yield* Scope.make();
      const corruptLockStore = yield* DpopReplayStore.makeAtPath(dbPathCorruptLock, {
        fsyncDir: () => {},
        lockTimeoutMs: 2_000,
        lockPollMs: 10,
      }).pipe(Scope.provide(corruptLockScope));
      const corruptLockExit = yield* corruptLockStore.has("any-key").pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(corruptLockExit));
      if (Exit.isFailure(corruptLockExit)) {
        const reason = corruptLockExit.cause.reasons[0];
        expect(reason?._tag).toBe("Fail");
        if (reason?._tag === "Fail") {
          expect(DpopReplayStore.isDpopReplayStoreError(reason.error)).toBe(true);
        }
      }
      yield* Scope.close(corruptLockScope, Exit.void);
    }).pipe(Effect.scoped),
);

it.effect(
  "preserves a healthy replacement DB and immediately converges an already-open peer handle",
  () =>
    Effect.gen(function* () {
      const dir = yield* makeTempDir();
      const dbPath = NodePath.join(dir, DpopReplayStore.DPOP_REPLAY_DB_FILENAME);
      const sentinelPath = `${dbPath}.recovery-until`;
      const start = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-06-01T12:00:00Z"));
      const ttlMs = Duration.toMillis(DpopReplayStore.DPOP_REPLAY_TTL);
      yield* TestClock.setTime(start);

      // Seed DB1 and have Store A open it so Store A retains the open file descriptors
      // (including the mmap'd -shm WAL index) for DB1's inode.
      const storeAScope = yield* makeChildScope();
      const storeA = yield* DpopReplayStore.makeAtPath(dbPath, { fsyncDir: () => {} }).pipe(
        Scope.provide(storeAScope),
      );
      yield* storeA.record("db1-initial-marker");
      expect(yield* storeA.has("db1-initial-marker")).toBe(true);

      // Corrupt DB1 and its WAL file in place (preserving their open inodes; skip `-shm`, which
      // SQLite holds under a mandatory byte-range lock on Windows while Store A is open).
      const corruptInPlace = (filePath: string) => {
        if (!NodeFS.existsSync(filePath)) return;
        const size = Math.max(4096, NodeFS.statSync(filePath).size);
        const fd = NodeFS.openSync(filePath, "r+");
        try {
          NodeFS.writeSync(fd, Buffer.alloc(size, 0xff), 0, size, 0);
        } finally {
          NodeFS.closeSync(fd);
        }
      };
      corruptInPlace(dbPath);
      corruptInPlace(`${dbPath}-wal`);

      const storeBScope = yield* makeChildScope();
      const storeB = yield* DpopReplayStore.makeAtPath(dbPath, { fsyncDir: () => {} }).pipe(
        Scope.provide(storeBScope),
      );
      assert.isTrue(Exit.isFailure(yield* storeB.has("detect-corruption").pipe(Effect.exit)));

      // Advance past recovery TTL: Store B quarantines DB1 (or switches generation on Windows where
      // Store A's open handle prevents renaming DB1), creates healthy DB2, and records a marker.
      yield* TestClock.setTime(start + ttlMs);
      yield* storeB.record("healthy-db2-marker");
      expect(yield* storeB.has("healthy-db2-marker")).toBe(true);

      // Store A's cached handle detects DB1 was replaced (by inode on POSIX or `.generation` on
      // Windows) on its very next call, closes DB1, reopens healthy DB2 without writing a sentinel,
      // and observes Store B's marker.
      expect(yield* storeA.has("db1-initial-marker")).toBe(false);
      expect(yield* storeA.has("healthy-db2-marker")).toBe(true);
      expect(NodeFS.existsSync(sentinelPath)).toBe(false);
      if ((yield* HostProcessPlatform) === "win32") {
        expect(NodeFS.existsSync(`${dbPath}.generation`)).toBe(true);
      } else {
        expect(
          NodeFS.readdirSync(dir).filter((name) =>
            name.startsWith(`${DpopReplayStore.DPOP_REPLAY_DB_FILENAME}.corrupt.`),
          ),
        ).toHaveLength(1);
      }
      yield* Scope.close(storeAScope, Exit.void);
      yield* Scope.close(storeBScope, Exit.void);
    }).pipe(Effect.scoped),
);
