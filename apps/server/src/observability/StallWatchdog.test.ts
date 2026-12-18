// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalTimers:off - blocks a real event loop and real child processes for wall-clock time.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import { it as effectIt } from "@effect/vitest";
import * as SqliteClient from "@specweave-studio/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  readServerLifecycleSync,
  SERVER_LIFECYCLE_MAX_BYTES,
  SERVER_LIFECYCLE_TRIM_BYTES,
  serverLifecyclePath,
} from "./serverLifecycleLog.ts";
import { pruneSamplesSync } from "./ProcessExitGuard.ts";
import { stallThresholdsFromEnv, startStallWatchdog } from "./StallWatchdog.ts";
import {
  readTracedSql,
  stallWatchdogStep,
  stallWatchdogThreadSource,
  type StallWatchdogState,
} from "./stallWatchdogThread.ts";

const posix = process.platform !== "win32";
const dirs: Array<string> = [];
const scratch = () => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "studio-stall-test-"));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) NodeFS.rmSync(dir, { recursive: true, force: true });
});

const limits = { tickMs: 1_000, recordMs: 10_000, exitMs: 60_000 };
const start: StallWatchdogState = {
  lastBeat: 5,
  lastTickAt: 0,
  stalledMs: 0,
  countedMs: 0,
  recorded: false,
};

/** Feeds one look per second with the given beats; returns every action taken. */
const run = (
  beats: ReadonlyArray<number>,
  options: { readonly watching?: (second: number) => boolean; readonly at?: (i: number) => number },
) => {
  let state = start;
  const actions: Array<string> = [];
  beats.forEach((beat, index) => {
    const second = index + 1;
    const step = stallWatchdogStep(state, {
      ...limits,
      now: options.at?.(second) ?? second * 1_000,
      beat,
      watching: options.watching?.(second) ?? true,
    });
    state = step.state;
    if (step.action !== "none") actions.push(`${step.action}@${second}:${step.stalledMs}`);
  });
  return actions;
};

describe("stall watchdog step", () => {
  it("records a stall at the record threshold, once, then ends the process at the exit threshold", () => {
    const actions = run(
      Array.from({ length: 60 }, () => 5),
      {},
    );
    expect(actions).toEqual(["record@10:10000", "exit@60:60000"]);
  });

  it("only records, however long the stall, when no exit threshold is set", () => {
    let state = start;
    const actions: Array<string> = [];
    for (let second = 1; second <= 900; second += 1) {
      const step = stallWatchdogStep(state, {
        ...limits,
        exitMs: Number.POSITIVE_INFINITY,
        now: second * 1_000,
        beat: 5,
        watching: true,
      });
      state = step.state;
      if (step.action !== "none") actions.push(`${step.action}@${second}`);
    }
    expect(actions).toEqual(["record@10"]);
  });

  it("reports a recorded stall that ended, with how long it lasted", () => {
    const beats = [...Array.from({ length: 14 }, () => 5), 6, 7];
    expect(run(beats, {})).toEqual(["record@10:10000", "recovered@15:14000"]);
  });

  it("says nothing about a short stall that ended before the record threshold", () => {
    expect(run([5, 5, 5, 5, 6, 7], {})).toEqual([]);
  });

  it("starts the count over when the watchdog itself did not run: the process was held", () => {
    // Five seconds stalled, then the next look arrives 30 minutes late (the machine slept).
    const at = (second: number) => (second <= 5 ? second * 1_000 : second * 1_000 + 1_800_000);
    const actions = run(
      Array.from({ length: 20 }, () => 5),
      { at },
    );
    // The late look at second 6 clears the five seconds before it; ten more are needed.
    expect(actions).toEqual(["record@16:10000"]);
  });

  it("never ends a server on the strength of what it counted before a sleep", () => {
    // 58 seconds stalled, a sleep, then three seconds awake: over 60 in all, yet no exit.
    const at = (second: number) => (second <= 58 ? second * 1_000 : second * 1_000 + 3_600_000);
    const actions = run(
      Array.from({ length: 62 }, () => 5),
      { at },
    );
    // The stall is still open: no second line, and nothing that says it ended.
    expect(actions).toEqual(["record@10:10000"]);
  });

  it("ends a server whose stall goes on for the full time after a wake", () => {
    const at = (second: number) => (second <= 12 ? second * 1_000 : second * 1_000 + 3_600_000);
    const actions = run(
      Array.from({ length: 73 }, () => 5),
      { at },
    );
    // One stall, one record; the 60 s are counted from the wake at second 13.
    expect(actions).toEqual(["record@10:10000", "exit@73:60000"]);
  });

  it("keeps the newest samples whatever wrote them", () => {
    const dir = scratch();
    const names = [
      "2026-12-05T20-00-00Z-exit-900.sample.txt",
      "2026-12-05T21-00-00-000Z-stall-12.sample.txt",
      "2026-12-05T22-00-00Z-exit-7.sample.txt",
      "notes.txt",
    ];
    for (const name of names) NodeFS.writeFileSync(NodePath.join(dir, name), "x");

    pruneSamplesSync(dir, 2);
    pruneSamplesSync(NodePath.join(dir, "absent"), 2);

    expect(NodeFS.readdirSync(dir).sort()).toEqual([
      "2026-12-05T21-00-00-000Z-stall-12.sample.txt",
      "2026-12-05T22-00-00Z-exit-7.sample.txt",
      "notes.txt",
    ]);
  });

  it("starts the count over when the clock moves back", () => {
    const at = (second: number) => (second <= 5 ? second * 1_000 : second * 1_000 - 600_000);
    const actions = run(
      Array.from({ length: 14 }, () => 5),
      { at },
    );
    expect(actions).toEqual([]);
  });

  it("never counts while it is not watching, and starts over afterwards", () => {
    const watching = (second: number) => second > 30;
    const actions = run(
      Array.from({ length: 45 }, () => 5),
      { watching },
    );
    expect(actions).toEqual(["record@40:10000"]);
  });

  it("does not report a recovery when watching stops during a recorded stall", () => {
    const watching = (second: number) => second <= 12;
    const beats = [...Array.from({ length: 14 }, () => 5), 6];
    expect(run(beats, { watching })).toEqual(["record@10:10000"]);
  });
});

describe("stall thresholds", () => {
  it("records at 10 s and never ends the process unless asked to", () => {
    expect(stallThresholdsFromEnv({})).toEqual({ recordMs: 10_000, exitMs: null });
    expect(stallThresholdsFromEnv({ STUDIO_STALL_RECORD_MS: "3000" })).toEqual({
      recordMs: 3_000,
      exitMs: null,
    });
    expect(stallThresholdsFromEnv({ STUDIO_STALL_EXIT_MS: "60000" })).toEqual({
      recordMs: 10_000,
      exitMs: 60_000,
    });
  });

  it("takes drill values, keeps the record threshold under the exit one, and can be turned off", () => {
    expect(
      stallThresholdsFromEnv({ STUDIO_STALL_RECORD_MS: "2000", STUDIO_STALL_EXIT_MS: "8000" }),
    ).toEqual({ recordMs: 2_000, exitMs: 8_000 });
    expect(stallThresholdsFromEnv({ STUDIO_STALL_EXIT_MS: "5000" })).toEqual({
      recordMs: 5_000,
      exitMs: 5_000,
    });
    expect(stallThresholdsFromEnv({ STUDIO_STALL_EXIT_MS: "0" })).toBeNull();
    expect(stallThresholdsFromEnv({ STUDIO_STALL_EXIT_MS: "soon" })).toEqual({
      recordMs: 10_000,
      exitMs: null,
    });
  });

  it("never goes below two looks, where one late beat would read as a stall", () => {
    for (const value of ["0", "1", "500", "1999"]) {
      expect(stallThresholdsFromEnv({ STUDIO_STALL_RECORD_MS: value })).toEqual({
        recordMs: 2_000,
        exitMs: null,
      });
    }
    expect(stallThresholdsFromEnv({ STUDIO_STALL_EXIT_MS: "500" })).toEqual({
      recordMs: 2_000,
      exitMs: 2_000,
    });
    expect(
      stallThresholdsFromEnv({ STUDIO_STALL_RECORD_MS: "0", STUDIO_STALL_EXIT_MS: "60000" }),
    ).toEqual({ recordMs: 2_000, exitMs: 60_000 });
  });
});

const blockFor = (ms: number) => {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    // Holds this thread's event loop, as a long synchronous call would.
  }
};
const settle = (ms: number) => new Promise((done) => setTimeout(done, ms));

describe("stall watchdog thread, in this process", () => {
  // The exit threshold is far away, so the watchdog can only record here.
  const thresholds = { recordMs: 300, exitMs: 600_000 };

  it("records a stall while it happens and its end afterwards", async () => {
    const logsDir = scratch();
    const watchdog = startStallWatchdog({ logsDir, platform: "test", thresholds, tickMs: 50 });
    try {
      await watchdog.online;
      watchdog.arm();
      await settle(200);
      blockFor(900);
      // The stall line was written by the other thread while this one was blocked.
      expect(readServerLifecycleSync(logsDir).map((record) => record.kind)).toEqual(["stall"]);
      await settle(300);
      const records = readServerLifecycleSync(logsDir);
      expect(records.map((record) => record.kind)).toEqual(["stall", "stall-recovered"]);
      expect(records[0]).toMatchObject({ pid: process.pid, role: "server" });
      expect(records[1]?.stalledMs ?? 0).toBeGreaterThanOrEqual(600);
    } finally {
      watchdog.stop();
    }
  });

  it.runIf(process.platform === "darwin")(
    "stores the sample without the folders above the logs folder",
    async () => {
      const logsDir = scratch();
      const watchdog = startStallWatchdog({
        logsDir,
        platform: "darwin",
        thresholds,
        tickMs: 50,
      });
      try {
        await watchdog.online;
        watchdog.arm();
        await settle(200);
        blockFor(900);
        const sample = readServerLifecycleSync(logsDir)[0]?.sample;
        expect(sample).toMatch(/^stalls\/[^/]+-stall-\d+\.sample\.txt$/);
        expect(sample).not.toContain(logsDir);
      } finally {
        watchdog.stop();
      }
    },
  );

  it.each([
    {
      state: "grown past the cap after the start-time trim",
      bytes: SERVER_LIFECYCLE_MAX_BYTES + 50_000,
    },
    { state: "with no room left for one more line", bytes: SERVER_LIFECYCLE_TRIM_BYTES },
  ])("keeps the file under its cap while it adds lines: $state", async ({ bytes }) => {
    const logsDir = scratch();
    const watchdog = startStallWatchdog({ logsDir, platform: "test", thresholds, tickMs: 50 });
    try {
      await watchdog.online;
      const line = `${JSON.stringify({ time: "2026-12-05T20:37:29.820Z", pid: 1, kind: "stall", stalledMs: 1 })}\n`;
      NodeFS.writeFileSync(
        serverLifecyclePath(logsDir),
        line.repeat(Math.floor(bytes / line.length)),
      );
      watchdog.arm();
      await settle(200);
      blockFor(900);

      // The older half went before the new line, so the file is far under the mark.
      expect(NodeFS.statSync(serverLifecyclePath(logsDir)).size).toBeLessThan(
        SERVER_LIFECYCLE_TRIM_BYTES * 0.6,
      );
      expect(readServerLifecycleSync(logsDir).at(-1)).toMatchObject({
        kind: "stall",
        pid: process.pid,
      });
    } finally {
      watchdog.stop();
    }
  });

  effectIt.live("names the SQLite statement the stalled loop runs, or the last one it ran", () => {
    const logsDir = scratch();
    const databasePath = NodePath.join(scratch(), "stall.sqlite");
    return Effect.gen(function* () {
      const watchdog = yield* Effect.acquireRelease(
        Effect.sync(() =>
          startStallWatchdog({
            logsDir,
            platform: "test",
            thresholds,
            tickMs: 50,
            sqlTrace: SqliteClient.installSqlStatementTrace(),
          }),
        ),
        (started) => Effect.sync(() => started.stop()),
      );
      const insert = "INSERT INTO stall_probe (id) VALUES (1)";
      const sql = yield* SqlClient.SqlClient;
      yield* sql.unsafe("CREATE TABLE stall_probe (id INTEGER)");
      // SQLite's busy handler holds the loop inside the statement for exactly
      // busy_timeout while another connection keeps the write lock.
      yield* sql.unsafe("PRAGMA busy_timeout = 900");
      const holder = yield* Effect.acquireRelease(
        Effect.sync(() => {
          const db = new NodeSqlite.DatabaseSync(databasePath);
          db.exec("BEGIN IMMEDIATE");
          return db;
        }),
        (db) => Effect.sync(() => db.close()),
      );
      yield* Effect.promise(() => watchdog.online);
      watchdog.arm();
      yield* Effect.promise(() => settle(200));
      const blocked = yield* Effect.exit(sql.unsafe(insert));
      expect(blocked._tag).toBe("Failure");
      holder.exec("ROLLBACK");
      yield* Effect.promise(() => settle(300));
      blockFor(900);
      yield* Effect.promise(() => settle(300));
      const stalls = readServerLifecycleSync(logsDir).filter((record) => record.kind === "stall");
      expect(stalls).toHaveLength(2);
      expect(stalls[0]).toMatchObject({ sql: insert });
      expect(stalls[0]).not.toHaveProperty("lastSql");
      // Stalled in plain JavaScript after the statement ended.
      expect(stalls[1]).toMatchObject({ lastSql: insert });
      expect(stalls[1]).not.toHaveProperty("sql");
    }).pipe(Effect.provide(SqliteClient.layer({ filename: databasePath })));
  });

  it("stays silent before it is armed and while it is paused", async () => {
    const logsDir = scratch();
    const watchdog = startStallWatchdog({ logsDir, platform: "test", thresholds, tickMs: 50 });
    try {
      await watchdog.online;
      await settle(150);
      blockFor(700);
      await settle(150);
      watchdog.arm();
      await settle(150);
      const resume = watchdog.pause();
      blockFor(700);
      resume();
      await settle(250);
      expect(readServerLifecycleSync(logsDir)).toEqual([]);
    } finally {
      watchdog.stop();
    }
  });
});

const CHILD = `
const fs = require("node:fs");
const { Worker } = require("node:worker_threads");
const cells = new SharedArrayBuffer(12);
const view = new Int32Array(cells);
const worker = new Worker(fs.readFileSync(process.env.THREAD_SOURCE, "utf8"), {
  eval: true,
  workerData: {
    cells,
    pid: process.pid,
    logsDir: process.env.LOGS_DIR,
    platform: "test",
    tickMs: 100,
    recordMs: 400,
    exitMs: 1200,
    keepSamples: 2,
    maxBytes: 1048576,
  },
});
worker.unref();
setInterval(() => Atomics.add(view, 0, 1), 100);
Atomics.store(view, 1, 1);
worker.once("online", () => process.stdout.write("armed\\n"));
if (process.env.BLOCK === "1") setTimeout(() => { for (;;) {} }, 300);
`;

const spawnChild = (logsDir: string, block: boolean) => {
  const source = NodePath.join(logsDir, "thread.cjs");
  NodeFS.writeFileSync(
    source,
    stallWatchdogThreadSource(stallWatchdogStep.toString(), readTracedSql.toString()),
  );
  const child = NodeChildProcess.spawn(process.execPath, ["-e", CHILD], {
    env: { ...process.env, THREAD_SOURCE: source, LOGS_DIR: logsDir, BLOCK: block ? "1" : "0" },
    stdio: ["ignore", "pipe", "ignore"],
  });
  const armed = new Promise<void>((resolve) => child.stdout.once("data", () => resolve()));
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) =>
    child.once("exit", (code, signal) => resolve({ code, signal })),
  );
  return { child, armed, exited };
};

describe.skipIf(!posix)("stall watchdog thread, in a real process", () => {
  it("ends a process whose event loop never comes back", async () => {
    const logsDir = scratch();
    const { armed, exited } = spawnChild(logsDir, true);
    await armed;
    const startedAt = Date.now();

    const result = await exited;

    expect(result.signal).toBe("SIGKILL");
    expect(Date.now() - startedAt).toBeLessThan(8_000);
    const kinds = readServerLifecycleSync(logsDir).map((record) => record.kind);
    expect(kinds).toEqual(["stall", "stall-exit"]);
  }, 20_000);

  it("leaves a process alone that was paused for longer than the exit threshold", async () => {
    const logsDir = scratch();
    const { child, armed, exited } = spawnChild(logsDir, false);
    await armed;
    await settle(300);

    child.kill("SIGSTOP");
    await settle(2_500);
    child.kill("SIGCONT");
    await settle(1_000);
    child.kill("SIGTERM");

    expect(await exited).toMatchObject({ signal: "SIGTERM" });
    expect(readServerLifecycleSync(logsDir)).toEqual([]);
  }, 20_000);
});
