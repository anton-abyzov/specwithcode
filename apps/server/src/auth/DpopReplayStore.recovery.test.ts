// @effect-diagnostics nodeBuiltinImport:off -- tests verify on-disk SQLite recovery state and cross-handle behavior.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import { assert, expect, it } from "@effect/vitest";
import { DateTime, Duration, Effect, Exit, Scope } from "effect";
import { TestClock } from "effect/testing";

import * as DpopReplayStore from "./DpopReplayStore.ts";

const makeTempDir = () =>
  Effect.acquireRelease(
    Effect.sync(() => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "dpop-replay-rec-test-"))),
    (dir) =>
      Effect.sync(() => {
        NodeFS.rmSync(dir, { recursive: true, force: true });
      }),
  );

const corruptDbFilesInPlace = (dbPath: string) => {
  for (const filePath of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) {
    if (!NodeFS.existsSync(filePath)) continue;
    const size = Math.max(4096, NodeFS.statSync(filePath).size);
    const fd = NodeFS.openSync(filePath, "r+");
    try {
      NodeFS.writeSync(fd, Buffer.alloc(size, 0xff), 0, size, 0);
    } finally {
      NodeFS.closeSync(fd);
    }
  }
};

it.effect(
  "already-open peer fails closed immediately when a peer writes a mid-window recovery sentinel",
  () =>
    Effect.gen(function* () {
      const dir = yield* makeTempDir();
      const dbPath = NodePath.join(dir, DpopReplayStore.DPOP_REPLAY_DB_FILENAME);
      const sentinelPath = `${dbPath}.recovery-until`;
      const start = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-06-01T12:00:00Z"));
      const ttlMs = Duration.toMillis(DpopReplayStore.DPOP_REPLAY_TTL);
      yield* TestClock.setTime(start);

      // Seed a healthy multi-page database and checkpoint WAL into the main DB file so page 1
      // stays intact while a later page can be corrupted without invalidating page 1.
      const storeAScope = yield* Scope.make();
      const storeA = yield* DpopReplayStore.makeAtPath(dbPath, { fsyncDir: () => {} }).pipe(
        Scope.provide(storeAScope),
      );
      for (let i = 0; i < 80; i += 1) {
        yield* storeA.record(`seed-key-${String(i).padStart(3, "0")}-${"x".repeat(120)}`);
      }
      const checkpointDb = new NodeSqlite.DatabaseSync(dbPath, { allowExtension: false });
      try {
        checkpointDb.exec("PRAGMA wal_checkpoint(TRUNCATE);");
      } finally {
        checkpointDb.close();
      }
      expect(yield* storeA.has(`seed-key-000-${"x".repeat(120)}`)).toBe(true);

      // Corrupt the tail of the DB file so page 1 stays intact for cached readers while a fresh
      // integrity check on Store B detects corruption and writes `.recovery-until`.
      const stats = NodeFS.statSync(dbPath);
      expect(stats.size).toBeGreaterThanOrEqual(8192);
      const fd = NodeFS.openSync(dbPath, "r+");
      try {
        NodeFS.writeSync(fd, Buffer.alloc(4096, 0xaa), 0, 4096, stats.size - 4096);
      } finally {
        NodeFS.closeSync(fd);
      }

      const storeBScope = yield* Scope.make();
      const storeB = yield* DpopReplayStore.makeAtPath(dbPath, { fsyncDir: () => {} }).pipe(
        Scope.provide(storeBScope),
      );
      const detectExit = yield* storeB.has("probe-key").pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(detectExit));
      expect(NodeFS.existsSync(sentinelPath)).toBe(true);

      // Store A is still open on page 1, yet it must immediately observe the peer sentinel,
      // close its cached handle, and fail closed on both `has` and `record`.
      const peerHas = yield* storeA.has(`seed-key-000-${"x".repeat(120)}`).pipe(Effect.exit);
      const peerRecord = yield* storeA.record("during-window-token").pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(peerHas));
      assert.isTrue(Exit.isFailure(peerRecord));
      if (Exit.isFailure(peerHas)) {
        const reason = peerHas.cause.reasons[0];
        expect(reason?._tag).toBe("Fail");
        if (reason?._tag === "Fail") {
          expect(DpopReplayStore.isDpopReplayStoreError(reason.error)).toBe(true);
        }
      }

      // After the recovery window expires, Store A finalizes recovery cleanly and both peers converge.
      yield* TestClock.setTime(start + ttlMs);
      yield* storeA.record("post-recovery-a");
      expect(yield* storeA.has("post-recovery-a")).toBe(true);
      expect(yield* storeB.has("post-recovery-a")).toBe(true);
      expect(NodeFS.existsSync(sentinelPath)).toBe(false);

      yield* Scope.close(storeAScope, Exit.void);
      yield* Scope.close(storeBScope, Exit.void);
    }).pipe(Effect.scoped),
);

it.effect(
  "switches to a new generation file on Windows EBUSY rename failure, converges peers, and cleans up retired files",
  () =>
    Effect.gen(function* () {
      const dir = yield* makeTempDir();
      const dbPath = NodePath.join(dir, DpopReplayStore.DPOP_REPLAY_DB_FILENAME);
      const sentinelPath = `${dbPath}.recovery-until`;
      const generationPath = `${dbPath}.generation`;
      const start = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-06-01T12:00:00Z"));
      const ttlMs = Duration.toMillis(DpopReplayStore.DPOP_REPLAY_TTL);
      yield* TestClock.setTime(start);

      // Idle Store A opens DB1 and retains its handle (simulating an unclosed Windows file handle).
      const storeAScope = yield* Scope.make();
      const storeA = yield* DpopReplayStore.makeAtPath(dbPath, { fsyncDir: () => {} }).pipe(
        Scope.provide(storeAScope),
      );
      yield* storeA.record("db1-key");
      expect(yield* storeA.has("db1-key")).toBe(true);

      // Corrupt DB1 and its WAL/SHM sidecars in place.
      corruptDbFilesInPlace(dbPath);

      // Simulate Windows EBUSY whenever anything tries to rename or unlink DB1 while Store A holds it.
      let blockDb1Quarantine = true;
      const ebusyFsOps = {
        renameSync: (oldPath: NodeFS.PathLike, newPath: NodeFS.PathLike) => {
          if (blockDb1Quarantine && String(oldPath) === dbPath) {
            const err = new Error("EBUSY: resource busy or locked") as NodeJS.ErrnoException;
            err.code = "EBUSY";
            throw err;
          }
          NodeFS.renameSync(oldPath, newPath);
        },
        unlinkSync: (targetPath: NodeFS.PathLike) => {
          if (blockDb1Quarantine && String(targetPath) === dbPath) {
            const err = new Error("EBUSY: resource busy or locked") as NodeJS.ErrnoException;
            err.code = "EBUSY";
            throw err;
          }
          NodeFS.unlinkSync(targetPath);
        },
      };

      const storeBScope = yield* Scope.make();
      const storeB = yield* DpopReplayStore.makeAtPath(dbPath, {
        fsyncDir: () => {},
        fsOps: ebusyFsOps,
      }).pipe(Scope.provide(storeBScope));

      // Store B detects corruption and writes the v2 pending sentinel.
      assert.isTrue(Exit.isFailure(yield* storeB.has("probe").pipe(Effect.exit)));
      expect(NodeFS.existsSync(sentinelPath)).toBe(true);

      // Advance past recovery TTL: Store B cannot quarantine DB1 due to EBUSY, so it switches to a
      // fresh generation file via `${dbPath}.generation` and serves immediately.
      yield* TestClock.setTime(start + ttlMs);
      yield* storeB.record("gen2-marker");
      expect(yield* storeB.has("gen2-marker")).toBe(true);
      expect(NodeFS.existsSync(sentinelPath)).toBe(false);
      expect(NodeFS.existsSync(generationPath)).toBe(true);

      const genState = JSON.parse(NodeFS.readFileSync(generationPath, "utf8")) as {
        readonly version: number;
        readonly activeFile: string;
        readonly retiredFiles: ReadonlyArray<string>;
      };
      expect(genState.version).toBe(1);
      expect(genState.activeFile).toMatch(/^dpop-replay\.sqlite\.gen\.\d+-[0-9a-f]+$/);
      expect(genState.retiredFiles).toContain(DpopReplayStore.DPOP_REPLAY_DB_FILENAME);

      // Idle Store A proactively detects the generation pointer on its very next call, closes its
      // stale handle to DB1, and converges onto the new generation file without writing a sentinel.
      expect(yield* storeA.has("db1-key")).toBe(false);
      expect(yield* storeA.has("gen2-marker")).toBe(true);
      yield* storeA.record("gen2-from-peer-a");
      expect(yield* storeB.has("gen2-from-peer-a")).toBe(true);
      expect(NodeFS.existsSync(sentinelPath)).toBe(false);

      // Once the EBUSY lock clears, pruneExpired() quarantines the retired DB1 file and clears retiredFiles.
      blockDb1Quarantine = false;
      yield* storeB.pruneExpired();
      const genAfterCleanup = JSON.parse(NodeFS.readFileSync(generationPath, "utf8")) as {
        readonly activeFile: string;
        readonly retiredFiles: ReadonlyArray<string>;
      };
      expect(genAfterCleanup.activeFile).toBe(genState.activeFile);
      expect(genAfterCleanup.retiredFiles).toEqual([]);
      expect(NodeFS.existsSync(dbPath)).toBe(false);
      expect(
        NodeFS.readdirSync(dir).some((name) =>
          name.startsWith(`${DpopReplayStore.DPOP_REPLAY_DB_FILENAME}.corrupt.`),
        ),
      ).toBe(true);

      // Crash-safety check: if a crash left behind the old expired sentinel referencing DB1 after
      // `.generation` already switched to gen2, a restarting store clears the stale sentinel
      // without quarantining healthy gen2.
      NodeFS.writeFileSync(
        sentinelPath,
        JSON.stringify({
          version: 2,
          untilMs: start + ttlMs,
          state: "pending",
          dbFingerprint: "0".repeat(64),
          activeFile: DpopReplayStore.DPOP_REPLAY_DB_FILENAME,
        }),
        { mode: 0o600 },
      );
      const storeCScope = yield* Scope.make();
      const storeC = yield* DpopReplayStore.makeAtPath(dbPath, { fsyncDir: () => {} }).pipe(
        Scope.provide(storeCScope),
      );
      expect(yield* storeC.has("gen2-marker")).toBe(true);
      expect(yield* storeC.has("gen2-from-peer-a")).toBe(true);
      expect(NodeFS.existsSync(sentinelPath)).toBe(false);

      yield* Scope.close(storeAScope, Exit.void);
      yield* Scope.close(storeBScope, Exit.void);
      yield* Scope.close(storeCScope, Exit.void);
    }).pipe(Effect.scoped),
);

it.effect(
  "parses v2 JSON and legacy sentinels safely and fails closed on malformed or unsafe sentinels",
  () =>
    Effect.gen(function* () {
      const start = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-06-01T12:00:00Z"));
      const ttlMs = Duration.toMillis(DpopReplayStore.DPOP_REPLAY_TTL);

      // Scenario A: Legacy active whitespace-delimited sentinel still enforces fail-closed window.
      const dirLegacy = yield* makeTempDir();
      const dbPathLegacy = NodePath.join(dirLegacy, DpopReplayStore.DPOP_REPLAY_DB_FILENAME);
      const sentinelLegacy = `${dbPathLegacy}.recovery-until`;
      yield* TestClock.setTime(start);

      const seedScope = yield* Scope.make();
      const seedStore = yield* DpopReplayStore.makeAtPath(dbPathLegacy, {
        fsyncDir: () => {},
      }).pipe(Scope.provide(seedScope));
      yield* seedStore.record("healthy-key");
      yield* Scope.close(seedScope, Exit.void);

      NodeFS.writeFileSync(sentinelLegacy, `${start + ttlMs} pending ${"a".repeat(64)}\n`, {
        mode: 0o600,
      });
      const legacyScope = yield* Scope.make();
      const legacyStore = yield* DpopReplayStore.makeAtPath(dbPathLegacy, {
        fsyncDir: () => {},
      }).pipe(Scope.provide(legacyScope));
      const legacyExit = yield* legacyStore.has("healthy-key").pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(legacyExit));
      if (Exit.isFailure(legacyExit)) {
        const reason = legacyExit.cause.reasons[0];
        expect(reason?._tag).toBe("Fail");
        if (reason?._tag === "Fail") {
          expect(DpopReplayStore.isDpopReplayStoreError(reason.error)).toBe(true);
        }
      }
      yield* Scope.close(legacyScope, Exit.void);

      // Scenario B: Malformed JSON, wrong version, and path-traversal activeFile all fail closed
      // without quarantining a healthy database.
      const badSentinels = [
        "{not valid json",
        JSON.stringify({
          version: 99,
          untilMs: start + ttlMs,
          state: "pending",
          dbFingerprint: "a".repeat(64),
          activeFile: DpopReplayStore.DPOP_REPLAY_DB_FILENAME,
        }),
        JSON.stringify({
          version: 2,
          untilMs: start + ttlMs,
          state: "pending",
          dbFingerprint: "a".repeat(64),
          activeFile: "../escape.sqlite",
        }),
      ];

      for (const payload of badSentinels) {
        const dirBad = yield* makeTempDir();
        const dbPathBad = NodePath.join(dirBad, DpopReplayStore.DPOP_REPLAY_DB_FILENAME);
        const sentinelBad = `${dbPathBad}.recovery-until`;

        const healthyScope = yield* Scope.make();
        const healthyStore = yield* DpopReplayStore.makeAtPath(dbPathBad, {
          fsyncDir: () => {},
        }).pipe(Scope.provide(healthyScope));
        yield* healthyStore.record("must-survive");
        yield* Scope.close(healthyScope, Exit.void);

        NodeFS.writeFileSync(sentinelBad, payload, { mode: 0o600 });
        const checkScope = yield* Scope.make();
        const checkStore = yield* DpopReplayStore.makeAtPath(dbPathBad, {
          fsyncDir: () => {},
        }).pipe(Scope.provide(checkScope));
        const badExit = yield* checkStore.has("must-survive").pipe(Effect.exit);
        assert.isTrue(Exit.isFailure(badExit));
        expect(
          NodeFS.readdirSync(dirBad).some((name) =>
            name.startsWith(`${DpopReplayStore.DPOP_REPLAY_DB_FILENAME}.corrupt.`),
          ),
        ).toBe(false);
        yield* Scope.close(checkScope, Exit.void);
      }
    }).pipe(Effect.scoped),
);
