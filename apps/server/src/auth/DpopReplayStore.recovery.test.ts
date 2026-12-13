// @effect-diagnostics nodeBuiltinImport:off -- tests verify on-disk SQLite recovery state and cross-handle behavior.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import { assert, expect, it } from "@effect/vitest";
import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import { DateTime, Deferred, Duration, Effect, Exit, Fiber, Scope } from "effect";
import { TestClock } from "effect/testing";

import * as DpopReplayStore from "./DpopReplayStore.ts";
import {
  captureCorruptDatabaseBinding,
  generationsDirPath,
  resolveGenerationFilePath,
  withOsRecoverySharedLock,
  writeRecoverySentinel,
} from "./DpopReplayStoreRecovery.ts";

const makeTempDir = () =>
  Effect.acquireRelease(
    Effect.sync(() => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "dpop-replay-rec-test-"))),
    (dir) =>
      Effect.sync(() => {
        NodeFS.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      }),
  );

const makeChildScope = () =>
  Effect.acquireRelease(Scope.make(), (scope) => Scope.close(scope, Exit.void));

const corruptDbFilesInPlace = (dbPath: string) => {
  // Corrupt the main DB and WAL sidecar without writing to `-shm`, which SQLite holds under a
  // mandatory byte-range lock on Windows while any handle is open.
  for (const filePath of [dbPath, `${dbPath}-wal`]) {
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
      const storeAScope = yield* makeChildScope();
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

      const storeBScope = yield* makeChildScope();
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
      const storeCScope = yield* makeChildScope();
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

it.effect(
  "serializes cached-handle operations against a cross-process exclusive recovery lock",
  () =>
    Effect.gen(function* () {
      const dir = yield* makeTempDir();
      const dbPath = NodePath.join(dir, DpopReplayStore.DPOP_REPLAY_DB_FILENAME);
      const lockPath = `${dbPath}.recovery-lock.sqlite`;
      const sentinelPath = `${dbPath}.recovery-until`;
      const start = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-06-01T12:00:00Z"));
      const ttlMs = Duration.toMillis(DpopReplayStore.DPOP_REPLAY_TTL);
      yield* TestClock.setTime(start);

      const storeScope = yield* Scope.make();
      const store = yield* DpopReplayStore.makeAtPath(dbPath, {
        fsyncDir: () => {},
        lockTimeoutMs: 5_000,
        lockPollMs: 10,
      }).pipe(Scope.provide(storeScope));

      // Warm the cached handle so steady-state operations take the SHARED OS lock path.
      yield* store.record("before-lock");
      expect(yield* store.has("before-lock")).toBe(true);

      const sentinelPayload = `${JSON.stringify({
        version: 2,
        untilMs: start + ttlMs,
        state: "quarantined",
        dbFingerprint: null,
        dbFileId: null,
        activeFile: DpopReplayStore.DPOP_REPLAY_DB_FILENAME,
      })}\n`;

      const helperScript = [
        'const fs = require("node:fs");',
        'const { DatabaseSync } = require("node:sqlite");',
        "const [lockPath, sentinelPath, payload] = process.argv.slice(1);",
        "const db = new DatabaseSync(lockPath, { allowExtension: false });",
        'db.exec("PRAGMA busy_timeout = 5000;");',
        'db.exec("BEGIN EXCLUSIVE;");',
        'process.stdout.write("LOCKED\\n");',
        "setTimeout(() => {",
        "  fs.writeFileSync(sentinelPath, payload, { mode: 0o600 });",
        '  db.exec("ROLLBACK;");',
        "  db.close();",
        "}, 150);",
      ].join("\n");

      const child = NodeChildProcess.spawn(
        process.execPath,
        ["-e", helperScript, lockPath, sentinelPath, sentinelPayload],
        { stdio: ["ignore", "pipe", "pipe"] },
      );

      yield* Effect.callback<void>((resume) => {
        let out = "";
        let err = "";
        const onData = (chunk: Buffer) => {
          out += chunk.toString("utf8");
          if (out.includes("LOCKED")) {
            cleanup();
            resume(Effect.void);
          }
        };
        const onErr = (chunk: Buffer) => {
          err += chunk.toString("utf8");
        };
        const onExit = (code: number | null) => {
          cleanup();
          resume(Effect.die(new Error(`Lock holder exited early (${code}): ${err}`)));
        };
        const cleanup = () => {
          child.stdout.off("data", onData);
          child.stderr.off("data", onErr);
          child.off("exit", onExit);
        };
        child.stdout.on("data", onData);
        child.stderr.on("data", onErr);
        child.on("exit", onExit);
        return Effect.sync(() => {
          cleanup();
          child.kill();
        });
      });

      const recordFiber = yield* Effect.forkChild(
        store.record("during-exclusive-lock").pipe(Effect.exit),
      );

      yield* Effect.callback<void, Error>((resume) => {
        if (child.exitCode !== null) {
          resume(Effect.void);
          return;
        }
        const onExit = () => resume(Effect.void);
        child.once("exit", onExit);
        return Effect.sync(() => {
          child.off("exit", onExit);
        });
      });

      const recordExit = yield* Fiber.join(recordFiber);
      assert.isTrue(Exit.isFailure(recordExit));

      // Verify the blocked write never reached SQLite before the sentinel took effect.
      const verifyDb = new NodeSqlite.DatabaseSync(dbPath, { allowExtension: false });
      try {
        const beforeRow = verifyDb
          .prepare("SELECT replay_key FROM dpop_replay_markers WHERE replay_key = ?")
          .get("before-lock");
        const duringRow = verifyDb
          .prepare("SELECT replay_key FROM dpop_replay_markers WHERE replay_key = ?")
          .get("during-exclusive-lock");
        expect(beforeRow).toBeDefined();
        expect(duringRow).toBeUndefined();
      } finally {
        verifyDb.close();
      }

      yield* Scope.close(storeScope, Exit.void);
    }).pipe(Effect.scoped),
);

it.effect(
  "quarantines corrupt WAL database on the original deadline even when the last peer checkpoints WAL on close",
  () =>
    Effect.gen(function* () {
      const dir = yield* makeTempDir();
      const dbPath = NodePath.join(dir, DpopReplayStore.DPOP_REPLAY_DB_FILENAME);
      const sentinelPath = `${dbPath}.recovery-until`;
      const start = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-06-01T12:00:00Z"));
      const ttlMs = Duration.toMillis(DpopReplayStore.DPOP_REPLAY_TTL);
      yield* TestClock.setTime(start);

      const sha256File = (filePath: string) =>
        NodeCrypto.createHash("sha256").update(NodeFS.readFileSync(filePath)).digest("hex");

      const peerAScope = yield* Scope.make();
      const peerA = yield* DpopReplayStore.makeAtPath(dbPath, {
        fsyncDir: () => {},
      }).pipe(Scope.provide(peerAScope));

      // Seed enough rows across two key ranges to allocate multiple B-tree leaf pages, then
      // checkpoint so the leaf pages live in the main DB file.
      for (let i = 0; i < 80; i += 1) {
        yield* peerA.record(`aaa-seed-${String(i).padStart(3, "0")}-${"x".repeat(120)}`);
        yield* peerA.record(`zzz-seed-${String(i).padStart(3, "0")}-${"z".repeat(120)}`);
      }
      const checkpointDb = new NodeSqlite.DatabaseSync(dbPath, { allowExtension: false });
      try {
        checkpointDb.exec("PRAGMA wal_checkpoint(TRUNCATE);");
      } finally {
        checkpointDb.close();
      }

      // Write fresh WAL frames strictly in the `zzz` range via Peer A while keeping Peer A open
      // so `-wal` is non-empty and the `aaa` leaf pages remain untouched in the main DB.
      for (let i = 0; i < 8; i += 1) {
        yield* peerA.record(`zzz-wal-pending-${i}-${"y".repeat(120)}`);
      }
      expect(NodeFS.existsSync(`${dbPath}-wal`)).toBe(true);
      expect(NodeFS.statSync(`${dbPath}-wal`).size).toBeGreaterThan(0);

      // Corrupt the main-DB leaf page holding `aaa-seed-010` (preserving page 1's SQLite header
      // and leaving WAL-resident `zzz` pages untouched) so integrity_check fails while SQLite
      // still checkpoints the `zzz` WAL frames into the main DB when Peer A closes.
      const corruptKey = `aaa-seed-010-${"x".repeat(120)}`;
      const dbBytes = NodeFS.readFileSync(dbPath);
      const aaaOffset = dbBytes.lastIndexOf(corruptKey);
      expect(aaaOffset).toBeGreaterThanOrEqual(8192);
      const corruptPageStart = Math.floor(aaaOffset / 4096) * 4096;
      const fd = NodeFS.openSync(dbPath, "r+");
      try {
        NodeFS.writeSync(fd, Buffer.alloc(4096, 0xaa), 0, 4096, corruptPageStart);
      } finally {
        NodeFS.closeSync(fd);
      }

      // Peer B detects corruption on the corrupted leaf page and writes a v2 pending sentinel with dbFileId.
      const peerBScope = yield* Scope.make();
      const peerB = yield* DpopReplayStore.makeAtPath(dbPath, {
        fsyncDir: () => {},
      }).pipe(Scope.provide(peerBScope));
      assert.isTrue(Exit.isFailure(yield* peerB.has(corruptKey).pipe(Effect.exit)));

      const parsedSentinel = JSON.parse(NodeFS.readFileSync(sentinelPath, "utf8")) as {
        state: string;
        untilMs: number;
        dbFileId: { dev: string; ino: string; birthtimeMs: number } | null;
      };
      expect(parsedSentinel.state).toBe("pending");
      expect(parsedSentinel.untilMs).toBe(start + ttlMs);
      expect(parsedSentinel.dbFileId).not.toBeNull();

      const mainShaBeforeClose = sha256File(dbPath);

      // Peer A observes the sentinel and closes its handle, triggering SQLite WAL auto-checkpoint
      // that mutates the main DB file's SHA-256 in place.
      assert.isTrue(Exit.isFailure(yield* peerA.has("wal-pending-key-0").pipe(Effect.exit)));
      expect(sha256File(dbPath)).not.toBe(mainShaBeforeClose);

      // At the original deadline, expiry finalization must quarantine immediately with NO second TTL.
      yield* TestClock.setTime(start + ttlMs);
      expect(yield* peerB.has("after-original-deadline")).toBe(false);
      yield* peerB.record("after-original-deadline");
      expect(yield* peerB.has("after-original-deadline")).toBe(true);
      expect(NodeFS.existsSync(sentinelPath)).toBe(false);
      expect(
        NodeFS.readdirSync(dir).some((name) =>
          name.startsWith(`${DpopReplayStore.DPOP_REPLAY_DB_FILENAME}.corrupt.`),
        ),
      ).toBe(true);

      yield* Scope.close(peerAScope, Exit.void);
      yield* Scope.close(peerBScope, Exit.void);
    }).pipe(Effect.scoped),
);

it.effect(
  "self-heals a corrupt .generation pointer from .generation.bak and bounds recovery when both are corrupt",
  () =>
    Effect.gen(function* () {
      const start = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-06-01T12:00:00Z"));
      const ttlMs = Duration.toMillis(DpopReplayStore.DPOP_REPLAY_TTL);
      const dir = yield* makeTempDir();
      const dbPath = NodePath.join(dir, DpopReplayStore.DPOP_REPLAY_DB_FILENAME);
      const ptrPath = `${dbPath}.generation`;
      const bakPath = `${dbPath}.generation.bak`;
      const sentinelPath = `${dbPath}.recovery-until`;
      yield* TestClock.setTime(start);

      // Force a generation switch (simulated Windows EBUSY) so `.generation` + `.generation.bak`
      // point to a healthy `.gen.*` replacement DB.
      NodeFS.writeFileSync(dbPath, "corrupt base generation");
      const busyError = Object.assign(new Error("EBUSY"), { code: "EBUSY" });
      const switchScope = yield* Scope.make();
      const switchStore = yield* DpopReplayStore.makeAtPath(dbPath, {
        fsyncDir: () => {},
        fsOps: {
          renameSync: () => {
            throw busyError;
          },
          unlinkSync: () => {
            throw busyError;
          },
        },
      }).pipe(Scope.provide(switchScope));

      assert.isTrue(Exit.isFailure(yield* switchStore.has("trigger-switch").pipe(Effect.exit)));
      yield* TestClock.setTime(start + ttlMs);
      yield* switchStore.record("live-gen2-marker");
      expect(NodeFS.existsSync(ptrPath)).toBe(true);
      expect(NodeFS.existsSync(bakPath)).toBe(true);
      const validPtrContent = NodeFS.readFileSync(ptrPath, "utf8");

      // Scenario A: `.generation` is corrupted while `.generation.bak` is intact -> self-heals
      // without downtime and preserves the live `.gen.*` replay marker.
      NodeFS.writeFileSync(ptrPath, "{truncated-pointer", { mode: 0o600 });
      const healScope = yield* Scope.make();
      const healStore = yield* DpopReplayStore.makeAtPath(dbPath, {
        fsyncDir: () => {},
      }).pipe(Scope.provide(healScope));
      expect(yield* healStore.has("live-gen2-marker")).toBe(true);
      expect(NodeFS.readFileSync(ptrPath, "utf8")).toBe(validPtrContent);
      expect(NodeFS.existsSync(sentinelPath)).toBe(false);
      yield* Scope.close(healScope, Exit.void);
      yield* Scope.close(switchScope, Exit.void);

      // Scenario B: Both `.generation` and `.generation.bak` are corrupted -> fails closed for
      // one bounded TTL window (`pointer_corrupt`), then quarantines and recovers cleanly.
      const t2 = start + ttlMs + 10_000;
      yield* TestClock.setTime(t2);
      NodeFS.writeFileSync(ptrPath, "{corrupt-primary", { mode: 0o600 });
      NodeFS.writeFileSync(bakPath, "{corrupt-backup", { mode: 0o600 });

      const recoverScope = yield* Scope.make();
      const recoverStore = yield* DpopReplayStore.makeAtPath(dbPath, {
        fsyncDir: () => {},
      }).pipe(Scope.provide(recoverScope));

      assert.isTrue(
        Exit.isFailure(yield* recoverStore.has("during-corrupt-ptr").pipe(Effect.exit)),
      );
      const sentinelRaw = JSON.parse(NodeFS.readFileSync(sentinelPath, "utf8")) as {
        state: string;
        untilMs: number;
      };
      expect(sentinelRaw.state).toBe("pointer_corrupt");
      expect(sentinelRaw.untilMs).toBe(t2 + ttlMs);

      yield* TestClock.setTime(t2 + ttlMs - 1);
      assert.isTrue(Exit.isFailure(yield* recoverStore.has("still-in-window").pipe(Effect.exit)));

      yield* TestClock.setTime(t2 + ttlMs);
      expect(yield* recoverStore.has("after-pointer-recovery")).toBe(false);
      yield* recoverStore.record("after-pointer-recovery");
      expect(yield* recoverStore.has("after-pointer-recovery")).toBe(true);
      expect(NodeFS.existsSync(sentinelPath)).toBe(false);
      expect(NodeFS.readdirSync(dir).some((name) => name.includes(".generation.corrupt."))).toBe(
        true,
      );

      yield* Scope.close(recoverScope, Exit.void);
    }).pipe(Effect.scoped),
);

it.effect(
  "heals a missing .generation pointer from .generation.bak and fails closed when only .gen.* files remain",
  () =>
    Effect.gen(function* () {
      const start = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-06-01T12:00:00Z"));
      const ttlMs = Duration.toMillis(DpopReplayStore.DPOP_REPLAY_TTL);
      const dir = yield* makeTempDir();
      const dbPath = NodePath.join(dir, DpopReplayStore.DPOP_REPLAY_DB_FILENAME);
      const ptrPath = `${dbPath}.generation`;
      const bakPath = `${dbPath}.generation.bak`;
      const sentinelPath = `${dbPath}.recovery-until`;
      yield* TestClock.setTime(start);

      // Force a generation switch (simulated Windows EBUSY) so `.generation` + `.generation.bak`
      // point to a healthy `.gen.*` replacement DB, then remove the retired base file.
      NodeFS.writeFileSync(dbPath, "corrupt base generation");
      const busyError = Object.assign(new Error("EBUSY"), { code: "EBUSY" });
      const switchScope = yield* Scope.make();
      const switchStore = yield* DpopReplayStore.makeAtPath(dbPath, {
        fsyncDir: () => {},
        fsOps: {
          renameSync: () => {
            throw busyError;
          },
          unlinkSync: () => {
            throw busyError;
          },
        },
      }).pipe(Scope.provide(switchScope));

      assert.isTrue(Exit.isFailure(yield* switchStore.has("trigger-switch").pipe(Effect.exit)));
      yield* TestClock.setTime(start + ttlMs);
      yield* switchStore.record("live-gen2-marker");
      expect(NodeFS.existsSync(ptrPath)).toBe(true);
      expect(NodeFS.existsSync(bakPath)).toBe(true);
      const validPtrContent = NodeFS.readFileSync(ptrPath, "utf8");

      // Simulate retired-base cleanup having already removed the original base filename.
      NodeFS.rmSync(dbPath, { force: true });
      expect(NodeFS.existsSync(dbPath)).toBe(false);

      // Scenario A: Primary `.generation` is deleted while `.generation.bak` is intact.
      // Must NOT silently open an empty base DB; must restore `.generation` and keep markers.
      NodeFS.unlinkSync(ptrPath);
      const healScope = yield* Scope.make();
      const healStore = yield* DpopReplayStore.makeAtPath(dbPath, {
        fsyncDir: () => {},
      }).pipe(Scope.provide(healScope));
      expect(yield* healStore.has("live-gen2-marker")).toBe(true);
      expect(NodeFS.readFileSync(ptrPath, "utf8")).toBe(validPtrContent);
      expect(NodeFS.existsSync(dbPath)).toBe(false);
      expect(NodeFS.existsSync(sentinelPath)).toBe(false);

      // Already-open handle also converges and restores `.generation` if deleted again.
      NodeFS.unlinkSync(ptrPath);
      expect(yield* switchStore.has("live-gen2-marker")).toBe(true);
      expect(NodeFS.readFileSync(ptrPath, "utf8")).toBe(validPtrContent);

      yield* Scope.close(healScope, Exit.void);
      yield* Scope.close(switchScope, Exit.void);

      // Scenario B: Both `.generation` and `.generation.bak` are deleted while the active
      // `.gen.*` DB file still exists on disk -> must fail closed for a full TTL window
      // instead of creating an empty base DB and dropping unexpired replay markers.
      const t2 = start + ttlMs + 10_000;
      yield* TestClock.setTime(t2);
      NodeFS.unlinkSync(ptrPath);
      NodeFS.unlinkSync(bakPath);

      const recoverScope = yield* Scope.make();
      const recoverStore = yield* DpopReplayStore.makeAtPath(dbPath, {
        fsyncDir: () => {},
      }).pipe(Scope.provide(recoverScope));

      // Idle prune must also detect the missing pointer with lingering `.gen.*` files.
      expect(yield* recoverStore.pruneExpired()).toBe(0);
      expect(NodeFS.existsSync(sentinelPath)).toBe(true);
      const sentinelRaw = JSON.parse(NodeFS.readFileSync(sentinelPath, "utf8")) as {
        state: string;
        untilMs: number;
      };
      expect(sentinelRaw.state).toBe("pointer_corrupt");
      expect(sentinelRaw.untilMs).toBe(t2 + ttlMs);
      expect(NodeFS.existsSync(dbPath)).toBe(false);

      assert.isTrue(Exit.isFailure(yield* recoverStore.has("live-gen2-marker").pipe(Effect.exit)));

      yield* TestClock.setTime(t2 + ttlMs - 1);
      assert.isTrue(Exit.isFailure(yield* recoverStore.has("still-in-window").pipe(Effect.exit)));

      yield* TestClock.setTime(t2 + ttlMs);
      expect(yield* recoverStore.has("after-missing-ptr-recovery")).toBe(false);
      yield* recoverStore.record("after-missing-ptr-recovery");
      expect(yield* recoverStore.has("after-missing-ptr-recovery")).toBe(true);
      expect(NodeFS.existsSync(sentinelPath)).toBe(false);

      yield* Scope.close(recoverScope, Exit.void);
    }).pipe(Effect.scoped),
);

it.effect(
  "routes a cached healthy base handle to fail-closed recovery when both generation pointers disappear after a busy-base switch",
  () =>
    Effect.gen(function* () {
      const start = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-06-01T12:00:00Z"));
      const ttlMs = Duration.toMillis(DpopReplayStore.DPOP_REPLAY_TTL);
      const dir = yield* makeTempDir();
      const dbPath = NodePath.join(dir, DpopReplayStore.DPOP_REPLAY_DB_FILENAME);
      const ptrPath = `${dbPath}.generation`;
      const bakPath = `${dbPath}.generation.bak`;
      const sentinelPath = `${dbPath}.recovery-until`;
      yield* TestClock.setTime(start);

      // Idle peer opens and caches a healthy handle on the base DB (generationFileId === null).
      const idleScope = yield* Scope.make();
      const idleBaseStore = yield* DpopReplayStore.makeAtPath(dbPath, {
        fsyncDir: () => {},
      }).pipe(Scope.provide(idleScope));
      yield* idleBaseStore.record("base-era-marker");
      expect(yield* idleBaseStore.has("base-era-marker")).toBe(true);

      // Simulate Windows pointer-corrupt recovery where the base DB cannot be moved or unlinked
      // because the idle peer still holds it open: peer B switches to a fresh `.gen.*` DB and
      // removes the sentinel while `dbPath` remains intact with its original file identity.
      NodeFS.writeFileSync(ptrPath, "{corrupt-pointer\n", "utf8");
      const peerScope = yield* Scope.make();
      const peerStore = yield* DpopReplayStore.makeAtPath(dbPath, {
        fsyncDir: () => {},
        fsOps: {
          renameSync: (oldPath, newPath) => {
            if (oldPath === dbPath) {
              const error = new Error("EBUSY: resource busy or locked") as NodeJS.ErrnoException;
              error.code = "EBUSY";
              throw error;
            }
            NodeFS.renameSync(oldPath, newPath);
          },
          unlinkSync: (targetPath) => {
            if (targetPath === dbPath) {
              const error = new Error("EBUSY: resource busy or locked") as NodeJS.ErrnoException;
              error.code = "EBUSY";
              throw error;
            }
            NodeFS.unlinkSync(targetPath);
          },
        },
      }).pipe(Scope.provide(peerScope));

      assert.isTrue(
        Exit.isFailure(yield* peerStore.has("trigger-pointer-corrupt").pipe(Effect.exit)),
      );
      expect(NodeFS.existsSync(sentinelPath)).toBe(true);

      yield* TestClock.setTime(start + ttlMs);
      yield* peerStore.record("active-gen-marker");
      expect(yield* peerStore.has("active-gen-marker")).toBe(true);
      expect(NodeFS.existsSync(sentinelPath)).toBe(false);
      expect(NodeFS.existsSync(ptrPath)).toBe(true);
      expect(NodeFS.existsSync(bakPath)).toBe(true);
      expect(NodeFS.existsSync(dbPath)).toBe(true);
      yield* Scope.close(peerScope, Exit.void);

      // Both generation pointer files now disappear while `dbPath` stays healthy with its
      // original file identity and the switched `.gen.*` file survives on disk.
      const t2 = start + ttlMs + 5_000;
      yield* TestClock.setTime(t2);
      NodeFS.unlinkSync(ptrPath);
      NodeFS.unlinkSync(bakPath);

      // The still-open cached base handle MUST NOT query the retired base DB and return false;
      // it must detect the surviving `.gen.*` file, close its stale handle, and fail closed.
      assert.isTrue(
        Exit.isFailure(yield* idleBaseStore.has("active-gen-marker").pipe(Effect.exit)),
      );
      expect(NodeFS.existsSync(sentinelPath)).toBe(true);
      const sentinelRaw = JSON.parse(NodeFS.readFileSync(sentinelPath, "utf8")) as {
        state: string;
        untilMs: number;
      };
      expect(sentinelRaw.state).toBe("pointer_corrupt");
      expect(sentinelRaw.untilMs).toBe(t2 + ttlMs);

      assert.isTrue(
        Exit.isFailure(yield* idleBaseStore.record("replay-during-window").pipe(Effect.exit)),
      );

      // Once the fail-closed window expires, the peer recovers cleanly onto a fresh generation.
      yield* TestClock.setTime(t2 + ttlMs);
      expect(yield* idleBaseStore.has("post-recovery-marker")).toBe(false);
      yield* idleBaseStore.record("post-recovery-marker");
      expect(yield* idleBaseStore.has("post-recovery-marker")).toBe(true);
      expect(NodeFS.existsSync(sentinelPath)).toBe(false);

      yield* Scope.close(idleScope, Exit.void);
    }).pipe(Effect.scoped),
);

it.effect(
  "keeps WAL file identity when a closing peer checkpoints WAL mid-capture so quarantine runs on the original deadline",
  () =>
    Effect.gen(function* () {
      const start = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-06-01T12:00:00Z"));
      const ttlMs = Duration.toMillis(DpopReplayStore.DPOP_REPLAY_TTL);
      const dir = yield* makeTempDir();
      const dbPath = NodePath.join(dir, DpopReplayStore.DPOP_REPLAY_DB_FILENAME);
      const sentinelPath = `${dbPath}.recovery-until`;
      yield* TestClock.setTime(start);

      const sha256File = (filePath: string) =>
        NodeCrypto.createHash("sha256").update(NodeFS.readFileSync(filePath)).digest("hex");

      const seedScope = yield* Scope.make();
      const seedStore = yield* DpopReplayStore.makeAtPath(dbPath, {
        fsyncDir: () => {},
      }).pipe(Scope.provide(seedScope));
      for (let i = 0; i < 80; i += 1) {
        yield* seedStore.record(`aaa-seed-${String(i).padStart(3, "0")}-${"x".repeat(120)}`);
        yield* seedStore.record(`zzz-seed-${String(i).padStart(3, "0")}-${"z".repeat(120)}`);
      }
      yield* Scope.close(seedScope, Exit.void);

      // Open a peer SQLite handle in WAL mode and write fresh `zzz` frames without closing.
      const peerDb = new NodeSqlite.DatabaseSync(dbPath, { allowExtension: false });
      try {
        peerDb.exec("PRAGMA journal_mode = WAL;");
        const insert = peerDb.prepare(
          "INSERT OR REPLACE INTO dpop_replay_markers (replay_key, expires_at_ms) VALUES (?, ?)",
        );
        for (let i = 0; i < 8; i += 1) {
          insert.run(`zzz-mid-capture-${i}-${"y".repeat(120)}`, start + ttlMs);
        }
        expect(NodeFS.existsSync(`${dbPath}-wal`)).toBe(true);
        expect(NodeFS.statSync(`${dbPath}-wal`).size).toBeGreaterThan(0);

        // Corrupt an `aaa` leaf page in the main DB while preserving page 1 header and `zzz` WAL.
        const corruptKey = `aaa-seed-010-${"x".repeat(120)}`;
        const dbBytes = NodeFS.readFileSync(dbPath);
        const aaaOffset = dbBytes.lastIndexOf(corruptKey);
        expect(aaaOffset).toBeGreaterThanOrEqual(8192);
        const corruptPageStart = Math.floor(aaaOffset / 4096) * 4096;
        const fd = NodeFS.openSync(dbPath, "r+");
        try {
          NodeFS.writeSync(fd, Buffer.alloc(4096, 0xaa), 0, 4096, corruptPageStart);
        } finally {
          NodeFS.closeSync(fd);
        }

        const shaBeforeClose = sha256File(dbPath);
        // Simulate the peer closing and auto-checkpointing WAL right between hashing the main DB
        // file and reading `-wal`.
        const binding = captureCorruptDatabaseBinding(dbPath, {
          onAfterMainDbHash: () => {
            peerDb.close();
          },
        });
        expect(sha256File(dbPath)).not.toBe(shaBeforeClose);
        expect(NodeFS.existsSync(`${dbPath}-wal`)).toBe(false);
        expect(binding.fingerprint).not.toBeNull();
        expect(binding.fileId).not.toBeNull();

        writeRecoverySentinel(
          dbPath,
          start + ttlMs,
          "pending",
          () => {},
          binding.fingerprint,
          DpopReplayStore.DPOP_REPLAY_DB_FILENAME,
          binding.fileId,
        );
      } finally {
        try {
          peerDb.close();
        } catch {
          // Already closed inside onAfterMainDbHash.
        }
      }

      // At the original deadline, expiry finalization must match via dbFileId and quarantine
      // immediately with NO second TTL window.
      yield* TestClock.setTime(start + ttlMs);
      const recoverScope = yield* Scope.make();
      const recoverStore = yield* DpopReplayStore.makeAtPath(dbPath, {
        fsyncDir: () => {},
      }).pipe(Scope.provide(recoverScope));
      expect(yield* recoverStore.has("after-mid-capture-checkpoint")).toBe(false);
      yield* recoverStore.record("after-mid-capture-checkpoint");
      expect(yield* recoverStore.has("after-mid-capture-checkpoint")).toBe(true);
      expect(NodeFS.existsSync(sentinelPath)).toBe(false);
      expect(
        NodeFS.readdirSync(dir).some((name) =>
          name.startsWith(`${DpopReplayStore.DPOP_REPLAY_DB_FILENAME}.corrupt.`),
        ),
      ).toBe(true);

      yield* Scope.close(recoverScope, Exit.void);
    }).pipe(Effect.scoped),
);

it.effect(
  "measures fail-closed recovery TTL from inside the exclusive lock after lock contention",
  () =>
    Effect.gen(function* () {
      const start = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-06-01T12:00:00Z"));
      const ttlMs = Duration.toMillis(DpopReplayStore.DPOP_REPLAY_TTL);
      const contentionDelayMs = 45_000;
      const dir = yield* makeTempDir();
      const dbPath = NodePath.join(dir, DpopReplayStore.DPOP_REPLAY_DB_FILENAME);
      const sentinelPath = `${dbPath}.recovery-until`;
      yield* TestClock.setTime(start);

      const storeScope = yield* makeChildScope();
      const store = yield* DpopReplayStore.makeAtPath(dbPath, {
        fsyncDir: () => {},
      }).pipe(Scope.provide(storeScope));

      // Open a healthy DB first so `store` takes the fast shared-lock path and escalates to
      // the exclusive recovery lock upon hitting SQLite corruption. Advance the WAL from a peer
      // store before corrupting `dbPath`/`-wal` so SQLite invalidates `store`'s page cache on
      // the next read even without overwriting the Windows-locked `-shm` sidecar.
      yield* store.record("initial-key");
      const walBumpScope = yield* makeChildScope();
      const walBumpStore = yield* DpopReplayStore.makeAtPath(dbPath, {
        fsyncDir: () => {},
      }).pipe(Scope.provide(walBumpScope));
      yield* walBumpStore.record("wal-bump-key");
      yield* Scope.close(walBumpScope, Exit.void);
      corruptDbFilesInPlace(dbPath);

      const sharedEntered = yield* Deferred.make<void>();
      const releaseShared = yield* Deferred.make<void>();

      // Hold the shared OS recovery lock in a peer fiber so `store`'s corruption recovery must
      // wait before acquiring the recovery lock.
      const peerLockFiber = yield* Effect.forkChild(
        withOsRecoverySharedLock(
          dbPath,
          5_000,
          5,
          (cause) => new DpopReplayStore.DpopReplayStoreError({ operation: "has", cause }),
          () =>
            Effect.gen(function* () {
              yield* Deferred.succeed(sharedEntered, undefined);
              yield* Deferred.await(releaseShared);
            }),
        ),
      );
      yield* Deferred.await(sharedEntered);

      // Start `store.has` at `start`; it hits corruption on the shared path and then blocks
      // waiting for the exclusive recovery lock while `peerLockFiber` still holds shared.
      const recoveryFiber = yield* Effect.forkChild(
        store.has("trigger-recovery").pipe(Effect.exit),
      );
      for (let i = 0; i < 10; i += 1) {
        yield* Effect.yieldNow;
      }

      // Advance the clock while the peer still holds the shared lock (and could still write),
      // then release the shared lock so exclusive recovery begins at `start + contentionDelayMs`.
      yield* TestClock.setTime(start + contentionDelayMs);
      yield* Deferred.succeed(releaseShared, undefined);
      yield* Fiber.join(peerLockFiber);

      const recoveryExit = yield* Fiber.join(recoveryFiber);
      assert.isTrue(Exit.isFailure(recoveryExit));

      const parsedSentinel = JSON.parse(NodeFS.readFileSync(sentinelPath, "utf8")) as {
        state: string;
        untilMs: number;
      };
      expect(parsedSentinel.state).toBe("pending");
      expect(parsedSentinel.untilMs).toBe(start + contentionDelayMs + ttlMs);

      // Must remain fail-closed until the full post-lock TTL expires.
      yield* TestClock.setTime(start + ttlMs + contentionDelayMs - 1);
      assert.isTrue(Exit.isFailure(yield* store.has("still-fail-closed").pipe(Effect.exit)));

      yield* TestClock.setTime(start + contentionDelayMs + ttlMs);
      expect(yield* store.has("post-contention-recovered")).toBe(false);

      yield* Scope.close(storeScope, Exit.void);
    }).pipe(Effect.scoped),
);

it.effect(
  "does not scan secretsDir during steady-state base operations or generation-switch detection",
  () =>
    Effect.gen(function* () {
      const start = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-06-01T12:00:00Z"));
      const ttlMs = Duration.toMillis(DpopReplayStore.DPOP_REPLAY_TTL);
      const dir = yield* makeTempDir();
      const dbPath = NodePath.join(dir, DpopReplayStore.DPOP_REPLAY_DB_FILENAME);
      const ptrPath = `${dbPath}.generation`;
      const bakPath = `${dbPath}.generation.bak`;
      const genDir = generationsDirPath(dbPath);
      yield* TestClock.setTime(start);

      // Seed legacy per-proof marker files in secretsDir to emulate a large legacy backlog.
      for (let i = 0; i < 64; i += 1) {
        NodeFS.writeFileSync(
          NodePath.join(dir, `${DpopReplayStore.LEGACY_DPOP_REPLAY_MARKER_PREFIX}legacy-${i}.bin`),
          "1",
          { mode: 0o600 },
        );
      }

      // On POSIX (non-root), mode 0o300 (write + traverse, NO read bit) allows direct path lookup
      // while causing any `readdirSync(secretsDir)` call to fail immediately with EACCES.
      const isNonRootPosix = typeof process.getuid === "function" && process.getuid() !== 0;
      if (isNonRootPosix) {
        NodeFS.chmodSync(dir, 0o300);
        expect(() => NodeFS.readdirSync(dir)).toThrow(/EACCES|EPERM/);
      }

      try {
        const storeScope = yield* Scope.make();
        const store = yield* DpopReplayStore.makeAtPath(dbPath, {
          fsyncDir: () => {},
        }).pipe(Scope.provide(storeScope));

        // Cold open, cached writes, cached reads, legacy lookup, and prune must succeed without
        // ever calling `readdirSync(secretsDir)`.
        yield* store.record("steady-key-1");
        expect(yield* store.has("steady-key-1")).toBe(true);
        expect(yield* store.has("steady-miss")).toBe(false);
        expect(yield* store.has("legacy-0")).toBe(true);
        yield* store.pruneExpired();
        expect(NodeFS.existsSync(genDir)).toBe(false);
        yield* Scope.close(storeScope, Exit.void);

        // Even after a generation switch and dual pointer deletion, switch evidence lives inside
        // `${dbPath}.generations` and is detected without scanning `secretsDir`.
        corruptDbFilesInPlace(dbPath);
        const busyError = Object.assign(new Error("EBUSY"), { code: "EBUSY" });
        const switchScope = yield* Scope.make();
        const switchStore = yield* DpopReplayStore.makeAtPath(dbPath, {
          fsyncDir: () => {},
          fsOps: {
            renameSync: () => {
              throw busyError;
            },
            unlinkSync: () => {
              throw busyError;
            },
          },
        }).pipe(Scope.provide(switchScope));

        assert.isTrue(Exit.isFailure(yield* switchStore.has("trigger").pipe(Effect.exit)));
        yield* TestClock.setTime(start + ttlMs);
        yield* switchStore.record("switched-gen-marker");
        expect(NodeFS.existsSync(genDir)).toBe(true);
        const ptr = JSON.parse(NodeFS.readFileSync(ptrPath, "utf8")) as {
          readonly activeFile: string;
        };
        expect(NodeFS.existsSync(resolveGenerationFilePath(dbPath, ptr.activeFile))).toBe(true);
        expect(NodeFS.existsSync(NodePath.join(dir, ptr.activeFile))).toBe(false);
        yield* Scope.close(switchScope, Exit.void);

        NodeFS.unlinkSync(ptrPath);
        NodeFS.unlinkSync(bakPath);

        const detectScope = yield* Scope.make();
        const detectStore = yield* DpopReplayStore.makeAtPath(dbPath, {
          fsyncDir: () => {},
        }).pipe(Scope.provide(detectScope));
        assert.isTrue(
          Exit.isFailure(yield* detectStore.has("switched-gen-marker").pipe(Effect.exit)),
        );
        yield* Scope.close(detectScope, Exit.void);
      } finally {
        if (isNonRootPosix) {
          NodeFS.chmodSync(dir, 0o700);
        }
      }
    }).pipe(Effect.scoped),
);

it.effect(
  "fails closed for a full TTL when a valid .generation pointer targets a missing database file",
  () =>
    Effect.gen(function* () {
      const start = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-06-01T12:00:00Z"));
      const ttlMs = Duration.toMillis(DpopReplayStore.DPOP_REPLAY_TTL);
      const dir = yield* makeTempDir();
      const dbPath = NodePath.join(dir, DpopReplayStore.DPOP_REPLAY_DB_FILENAME);
      const ptrPath = `${dbPath}.generation`;
      const bakPath = `${dbPath}.generation.bak`;
      const sentinelPath = `${dbPath}.recovery-until`;
      yield* TestClock.setTime(start);

      // Switch to a published generation DB inside `${dbPath}.generations`.
      NodeFS.writeFileSync(dbPath, "corrupt base generation");
      let blockBaseQuarantine = true;
      const busyError = Object.assign(new Error("EBUSY"), { code: "EBUSY" });
      const cachedScope = yield* makeChildScope();
      const cachedStore = yield* DpopReplayStore.makeAtPath(dbPath, {
        fsyncDir: () => {},
        fsOps: {
          renameSync: (oldPath, newPath) => {
            if (blockBaseQuarantine && String(oldPath) === dbPath) {
              throw busyError;
            }
            NodeFS.renameSync(oldPath, newPath);
          },
          unlinkSync: (targetPath) => {
            if (blockBaseQuarantine && String(targetPath) === dbPath) {
              throw busyError;
            }
            NodeFS.unlinkSync(targetPath);
          },
        },
      }).pipe(Scope.provide(cachedScope));

      assert.isTrue(Exit.isFailure(yield* cachedStore.has("trigger").pipe(Effect.exit)));
      yield* TestClock.setTime(start + ttlMs);
      yield* cachedStore.record("live-gen2-marker");
      expect(yield* cachedStore.has("live-gen2-marker")).toBe(true);

      const ptr = JSON.parse(NodeFS.readFileSync(ptrPath, "utf8")) as {
        readonly activeFile: string;
        readonly retiredFiles: ReadonlyArray<string>;
      };
      const activeGenPath = resolveGenerationFilePath(dbPath, ptr.activeFile);
      expect(NodeFS.existsSync(activeGenPath)).toBe(true);

      // Even if `.generation.bak` still points to an older existing file on disk, deleting the
      // valid active `.gen.*` file must fail closed rather than recreating an empty DB or rolling
      // back to `.generation.bak`.
      NodeFS.writeFileSync(
        bakPath,
        `${JSON.stringify({
          version: 1,
          activeFile: DpopReplayStore.DPOP_REPLAY_DB_FILENAME,
          retiredFiles: [],
        })}\n`,
        { mode: 0o600 },
      );
      const isWindows = (yield* HostProcessPlatform) === "win32";
      if (isWindows) {
        // Windows NTFS forbids unlinking a file while an open SQLite handle holds it.
        yield* Scope.close(cachedScope, Exit.void);
      }
      const tDelete = start + ttlMs + 5_000;
      yield* TestClock.setTime(tDelete);
      for (const candidate of [activeGenPath, `${activeGenPath}-wal`, `${activeGenPath}-shm`]) {
        if (NodeFS.existsSync(candidate)) {
          NodeFS.unlinkSync(candidate);
        }
      }
      expect(NodeFS.existsSync(activeGenPath)).toBe(false);

      // Cold store must fail closed and NOT silently recreate the deleted `.gen.*` database.
      const coldScope = yield* makeChildScope();
      const coldStore = yield* DpopReplayStore.makeAtPath(dbPath, {
        fsyncDir: () => {},
      }).pipe(Scope.provide(coldScope));
      assert.isTrue(Exit.isFailure(yield* coldStore.has("live-gen2-marker").pipe(Effect.exit)));
      expect(NodeFS.existsSync(activeGenPath)).toBe(false);
      expect(NodeFS.existsSync(sentinelPath)).toBe(true);
      const sentinel = JSON.parse(NodeFS.readFileSync(sentinelPath, "utf8")) as {
        readonly state: string;
        readonly untilMs: number;
      };
      expect(sentinel.state).toBe("pointer_corrupt");
      expect(sentinel.untilMs).toBe(tDelete + ttlMs);

      // Cached peer holding the old handle (possible on POSIX where open files can be unlinked)
      // must also fail closed immediately.
      if (!isWindows) {
        assert.isTrue(Exit.isFailure(yield* cachedStore.has("live-gen2-marker").pipe(Effect.exit)));
        assert.isTrue(
          Exit.isFailure(yield* cachedStore.record("during-missing-target").pipe(Effect.exit)),
        );
        expect(NodeFS.existsSync(activeGenPath)).toBe(false);
      }

      // Still fail-closed 1 ms before TTL expiry.
      yield* TestClock.setTime(tDelete + ttlMs - 1);
      assert.isTrue(Exit.isFailure(yield* coldStore.has("before-expiry").pipe(Effect.exit)));
      expect(NodeFS.existsSync(activeGenPath)).toBe(false);

      // Once TTL expires (with the old base lock cleared), bounded recovery quarantines the
      // orphaned pointers and cleanly restores service.
      blockBaseQuarantine = false;
      yield* TestClock.setTime(tDelete + ttlMs);
      expect(yield* coldStore.has("after-missing-target-recovery")).toBe(false);
      yield* coldStore.record("after-missing-target-recovery");
      if (!isWindows) {
        expect(yield* cachedStore.has("after-missing-target-recovery")).toBe(true);
      } else {
        const peerScope = yield* makeChildScope();
        const peerStore = yield* DpopReplayStore.makeAtPath(dbPath, {
          fsyncDir: () => {},
        }).pipe(Scope.provide(peerScope));
        expect(yield* peerStore.has("after-missing-target-recovery")).toBe(true);
        yield* Scope.close(peerScope, Exit.void);
      }
      expect(NodeFS.existsSync(sentinelPath)).toBe(false);
      expect(NodeFS.existsSync(ptrPath)).toBe(false);
      expect(NodeFS.existsSync(bakPath)).toBe(false);

      yield* Scope.close(coldScope, Exit.void);
      yield* Scope.close(cachedScope, Exit.void);
    }).pipe(Effect.scoped),
);

it.effect(
  "publishes a fresh generation immediately when quarantining an active switched generation DB",
  () =>
    Effect.gen(function* () {
      const start = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-06-01T14:00:00Z"));
      const ttlMs = Duration.toMillis(DpopReplayStore.DPOP_REPLAY_TTL);
      const dir = yield* makeTempDir();
      const dbPath = NodePath.join(dir, DpopReplayStore.DPOP_REPLAY_DB_FILENAME);
      const ptrPath = `${dbPath}.generation`;
      const bakPath = `${dbPath}.generation.bak`;
      const sentinelPath = `${dbPath}.recovery-until`;
      yield* TestClock.setTime(start);

      // First force a switch from the base DB to a switched `.gen.*` database via busy quarantine.
      NodeFS.writeFileSync(dbPath, "corrupt base generation");
      let blockBaseQuarantine = true;
      const busyError = Object.assign(new Error("EBUSY"), { code: "EBUSY" });
      const primaryScope = yield* Scope.make();
      const primaryStore = yield* DpopReplayStore.makeAtPath(dbPath, {
        fsyncDir: () => {},
        fsOps: {
          renameSync: (oldPath, newPath) => {
            if (blockBaseQuarantine && String(oldPath) === dbPath) {
              throw busyError;
            }
            NodeFS.renameSync(oldPath, newPath);
          },
          unlinkSync: (targetPath) => {
            if (blockBaseQuarantine && String(targetPath) === dbPath) {
              throw busyError;
            }
            NodeFS.unlinkSync(targetPath);
          },
        },
      }).pipe(Scope.provide(primaryScope));

      assert.isTrue(Exit.isFailure(yield* primaryStore.has("trigger-gen1").pipe(Effect.exit)));
      yield* TestClock.setTime(start + ttlMs);
      yield* primaryStore.record("gen1-marker");
      expect(yield* primaryStore.has("gen1-marker")).toBe(true);

      const peerScope = yield* Scope.make();
      const peerStore = yield* DpopReplayStore.makeAtPath(dbPath, {
        fsyncDir: () => {},
      }).pipe(Scope.provide(peerScope));
      expect(yield* peerStore.has("gen1-marker")).toBe(true);

      const gen1Ptr = JSON.parse(NodeFS.readFileSync(ptrPath, "utf8")) as {
        readonly activeFile: string;
        readonly retiredFiles: ReadonlyArray<string>;
      };
      const gen1Path = resolveGenerationFilePath(dbPath, gen1Ptr.activeFile);
      expect(gen1Ptr.activeFile).not.toBe(DpopReplayStore.DPOP_REPLAY_DB_FILENAME);
      expect(NodeFS.existsSync(gen1Path)).toBe(true);

      // Now corrupt the active switched generation DB and release the old base lock so
      // quarantine of gen1 succeeds at expiry.
      blockBaseQuarantine = false;
      const tCorrupt = start + ttlMs + 5_000;
      yield* TestClock.setTime(tCorrupt);
      NodeFS.writeFileSync(gen1Path, "corrupt switched generation");

      const probeScope = yield* Scope.make();
      const probeStore = yield* DpopReplayStore.makeAtPath(dbPath, {
        fsyncDir: () => {},
      }).pipe(Scope.provide(probeScope));
      assert.isTrue(Exit.isFailure(yield* probeStore.has("gen1-corrupt").pipe(Effect.exit)));
      expect(NodeFS.existsSync(sentinelPath)).toBe(true);
      const sentinel = JSON.parse(NodeFS.readFileSync(sentinelPath, "utf8")) as {
        readonly state: string;
        readonly untilMs: number;
        readonly activeFile: string;
      };
      expect(sentinel.state).toBe("pending");
      expect(sentinel.untilMs).toBe(tCorrupt + ttlMs);
      expect(sentinel.activeFile).toBe(gen1Ptr.activeFile);

      // Still fail-closed 1 ms before the original deadline; all stores observe the
      // sentinel and release their gen1 handles before expiry (important on Windows).
      yield* TestClock.setTime(tCorrupt + ttlMs - 1);
      assert.isTrue(Exit.isFailure(yield* probeStore.has("before-expiry").pipe(Effect.exit)));
      assert.isTrue(Exit.isFailure(yield* peerStore.has("before-expiry").pipe(Effect.exit)));
      assert.isTrue(Exit.isFailure(yield* primaryStore.has("before-expiry").pipe(Effect.exit)));

      // At the exact original deadline, quarantine succeeds and transitions cleanly to a fresh
      // generation DB with NO second 10-minute fail-closed window.
      yield* TestClock.setTime(tCorrupt + ttlMs);
      expect(yield* probeStore.has("gen2-marker")).toBe(false);
      yield* probeStore.record("gen2-marker");
      expect(yield* probeStore.has("gen2-marker")).toBe(true);
      expect(yield* peerStore.has("gen2-marker")).toBe(true);
      expect(yield* primaryStore.has("gen2-marker")).toBe(true);

      expect(NodeFS.existsSync(sentinelPath)).toBe(false);
      expect(NodeFS.existsSync(gen1Path)).toBe(false);
      const gen2Ptr = JSON.parse(NodeFS.readFileSync(ptrPath, "utf8")) as {
        readonly activeFile: string;
        readonly retiredFiles: ReadonlyArray<string>;
      };
      const gen2Bak = JSON.parse(NodeFS.readFileSync(bakPath, "utf8")) as {
        readonly activeFile: string;
        readonly retiredFiles: ReadonlyArray<string>;
      };
      expect(gen2Ptr.activeFile).not.toBe(gen1Ptr.activeFile);
      expect(gen2Bak.activeFile).toBe(gen2Ptr.activeFile);
      expect(gen2Ptr.retiredFiles).toEqual([]);
      expect(NodeFS.existsSync(resolveGenerationFilePath(dbPath, gen2Ptr.activeFile))).toBe(true);
      const genDirEntries = NodeFS.readdirSync(generationsDirPath(dbPath));
      expect(
        genDirEntries.some((entry) => entry.startsWith(`${gen1Ptr.activeFile}.corrupt.`)),
      ).toBe(true);

      yield* Scope.close(probeScope, Exit.void);
      yield* Scope.close(peerScope, Exit.void);
      yield* Scope.close(primaryScope, Exit.void);
    }).pipe(Effect.scoped),
);

it.effect(
  "heals a stale backup pointer on retry after interrupted generation publication before clearing the sentinel",
  () =>
    Effect.gen(function* () {
      const start = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-06-01T15:00:00Z"));
      const ttlMs = Duration.toMillis(DpopReplayStore.DPOP_REPLAY_TTL);
      const dir = yield* makeTempDir();
      const dbPath = NodePath.join(dir, DpopReplayStore.DPOP_REPLAY_DB_FILENAME);
      const ptrPath = `${dbPath}.generation`;
      const bakPath = `${dbPath}.generation.bak`;
      const sentinelPath = `${dbPath}.recovery-until`;
      yield* TestClock.setTime(start);

      // Force initial switch to gen1.
      NodeFS.writeFileSync(dbPath, "corrupt base");
      let blockBaseQuarantine = true;
      const busyError = Object.assign(new Error("EBUSY"), { code: "EBUSY" });
      const setupScope = yield* Scope.make();
      const setupStore = yield* DpopReplayStore.makeAtPath(dbPath, {
        fsyncDir: () => {},
        fsOps: {
          renameSync: (oldPath, newPath) => {
            if (blockBaseQuarantine && String(oldPath) === dbPath) {
              throw busyError;
            }
            NodeFS.renameSync(oldPath, newPath);
          },
          unlinkSync: (targetPath) => {
            if (blockBaseQuarantine && String(targetPath) === dbPath) {
              throw busyError;
            }
            NodeFS.unlinkSync(targetPath);
          },
        },
      }).pipe(Scope.provide(setupScope));
      assert.isTrue(Exit.isFailure(yield* setupStore.has("seed-gen1").pipe(Effect.exit)));
      yield* TestClock.setTime(start + ttlMs);
      yield* setupStore.record("gen1-ready");
      yield* Scope.close(setupScope, Exit.void);
      blockBaseQuarantine = false;

      const gen1Ptr = JSON.parse(NodeFS.readFileSync(ptrPath, "utf8")) as {
        readonly activeFile: string;
      };
      const gen1Path = resolveGenerationFilePath(dbPath, gen1Ptr.activeFile);

      // Corrupt gen1 and record a pending sentinel.
      const tCorrupt = start + ttlMs + 5_000;
      yield* TestClock.setTime(tCorrupt);
      NodeFS.writeFileSync(gen1Path, "corrupt gen1");
      const failScope = yield* Scope.make();
      const failStore = yield* DpopReplayStore.makeAtPath(dbPath, {
        fsyncDir: () => {},
      }).pipe(Scope.provide(failScope));
      assert.isTrue(Exit.isFailure(yield* failStore.has("detect-gen1").pipe(Effect.exit)));
      yield* Scope.close(failScope, Exit.void);

      // Inject an EIO after `.generation` is updated to gen2 but before `.generation.bak`
      // finishes publishing, leaving `.generation.bak` aimed at quarantined gen1 and the
      // expired sentinel still on disk.
      let injectedFailure = false;
      const eioScope = yield* Scope.make();
      const eioStore = yield* DpopReplayStore.makeAtPath(dbPath, {
        fsyncDir: (syncTargetDir) => {
          if (
            !injectedFailure &&
            syncTargetDir === dir &&
            NodeFS.existsSync(ptrPath) &&
            !NodeFS.readFileSync(ptrPath, "utf8").includes(gen1Ptr.activeFile)
          ) {
            injectedFailure = true;
            throw Object.assign(new Error("EIO"), { code: "EIO" });
          }
        },
      }).pipe(Scope.provide(eioScope));

      yield* TestClock.setTime(tCorrupt + ttlMs);
      assert.isTrue(Exit.isFailure(yield* eioStore.has("interrupted-publish").pipe(Effect.exit)));
      expect(injectedFailure).toBe(true);
      expect(NodeFS.existsSync(sentinelPath)).toBe(true);
      const gen2Ptr = JSON.parse(NodeFS.readFileSync(ptrPath, "utf8")) as {
        readonly activeFile: string;
      };
      expect(gen2Ptr.activeFile).not.toBe(gen1Ptr.activeFile);
      expect(NodeFS.readFileSync(bakPath, "utf8")).toContain(gen1Ptr.activeFile);
      yield* Scope.close(eioScope, Exit.void);

      // Retry recovery cleanly: `.generation.bak` must be synced to gen2 before clearing
      // the sentinel, so subsequent corruption of `.generation` heals from `.generation.bak`
      // without entering a fresh fail-closed window.
      const retryScope = yield* Scope.make();
      const retryStore = yield* DpopReplayStore.makeAtPath(dbPath, {
        fsyncDir: () => {},
      }).pipe(Scope.provide(retryScope));
      yield* retryStore.record("after-retry");
      expect(NodeFS.existsSync(sentinelPath)).toBe(false);
      expect(NodeFS.readFileSync(bakPath, "utf8")).toBe(NodeFS.readFileSync(ptrPath, "utf8"));
      yield* Scope.close(retryScope, Exit.void);

      NodeFS.writeFileSync(ptrPath, "{malformed primary pointer");
      const healScope = yield* Scope.make();
      const healStore = yield* DpopReplayStore.makeAtPath(dbPath, {
        fsyncDir: () => {},
      }).pipe(Scope.provide(healScope));
      expect(yield* healStore.has("after-retry")).toBe(true);
      expect(NodeFS.existsSync(sentinelPath)).toBe(false);
      yield* Scope.close(healScope, Exit.void);
    }).pipe(Effect.scoped),
);
