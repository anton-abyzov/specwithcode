// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalTimers:off - starts real processes and measures how long the helper takes to end them.
import * as NodeChildProcess from "node:child_process";
import { EventEmitter } from "node:events";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  exitDeadlineCommand,
  installExitGuard,
  KEEP_SAMPLES,
  PARENT_OF_FUNCTION,
  startExitDeadline,
  tidyServerLifecycleFilesSync,
} from "./ProcessExitGuard.ts";
import {
  readServerLifecycleSync,
  SERVER_LIFECYCLE_MAX_BYTES,
  serverLifecyclePath,
} from "./serverLifecycleLog.ts";
import { STALL_SAMPLES_DIR } from "./stallWatchdogThread.ts";

const posix = process.platform !== "win32";
const dirs: Array<string> = [];
const scratch = () => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "studio-exit-guard-test-"));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) NodeFS.rmSync(dir, { recursive: true, force: true });
});

const fakeProcess = (pid: number) => {
  const killed: Array<string> = [];
  return Object.assign(new EventEmitter(), {
    pid,
    killed,
    kill: (target: number, signal: string) => killed.push(`${String(target)}:${signal}`),
  });
};

interface Started {
  readonly file: string;
  readonly args: ReadonlyArray<string>;
}
const fakeSpawn = (started: Array<Started>) => (file: string, args: ReadonlyArray<string>) => {
  started.push({ file, args });
  return { unref: () => {}, on: () => {} };
};
/** The pid, seconds and reason a helper was started with. */
const helperOf = (start: Started | undefined) => ({
  pid: start?.args[3],
  seconds: start?.args[4],
  reason: start?.args[6],
});

describe.runIf(posix)("the helper's parent check", () => {
  const parentOf = (...args: ReadonlyArray<string>) =>
    NodeChildProcess.execFileSync(
      "/bin/sh",
      ["-c", `${PARENT_OF_FUNCTION}\nparent_of "$@"`, "parent-of", ...args],
      { encoding: "utf8" },
    );

  it("reads the parent from a proc folder, whatever the process is called", () => {
    const proc = scratch();
    NodeFS.mkdirSync(NodePath.join(proc, "4242"));
    NodeFS.writeFileSync(
      NodePath.join(proc, "4242", "stat"),
      "4242 (sh (odd) name) S 777 4242 4242 0 -1 4194304 100 0 0 0\n",
    );

    expect(parentOf("4242", proc)).toBe("777");
  });

  it("asks ps where there is no proc entry", () => {
    // The shell's own parent is this test process.
    const script = `${PARENT_OF_FUNCTION}\nparent_of $$ "$1"`;
    const answer = NodeChildProcess.execFileSync(
      "/bin/sh",
      ["-c", script, "parent-of", NodePath.join(scratch(), "absent")],
      { encoding: "utf8" },
    );

    expect(answer.trim()).toBe(String(process.pid));
  });
});

describe("start-up tidy", () => {
  it("cuts back what the exit helper wrote, with no watchdog running", () => {
    const logsDir = scratch();
    const samplesDir = NodePath.join(logsDir, STALL_SAMPLES_DIR);
    NodeFS.mkdirSync(samplesDir, { recursive: true });
    for (let index = 0; index < KEEP_SAMPLES + 3; index += 1) {
      const minute = String(index).padStart(2, "0");
      NodeFS.writeFileSync(
        NodePath.join(samplesDir, `2026-12-05T20-${minute}-00Z-exit-${String(index)}.sample.txt`),
        "x",
      );
    }
    const line = `${JSON.stringify({ time: "2026-12-05T20:00:00.000Z", pid: 1, kind: "forced-exit" })}\n`;
    NodeFS.writeFileSync(
      serverLifecyclePath(logsDir),
      line.repeat(Math.ceil((SERVER_LIFECYCLE_MAX_BYTES + 1) / line.length)),
    );

    tidyServerLifecycleFilesSync(logsDir);
    tidyServerLifecycleFilesSync(NodePath.join(logsDir, "absent"));

    const kept = NodeFS.readdirSync(samplesDir).sort();
    expect(kept).toHaveLength(KEEP_SAMPLES);
    expect(kept[0]).toBe("2026-12-05T20-03-00Z-exit-3.sample.txt");
    const size = NodeFS.statSync(serverLifecyclePath(logsDir)).size;
    expect(size).toBeGreaterThan(0);
    expect(size).toBeLessThan(SERVER_LIFECYCLE_MAX_BYTES);
    expect(readServerLifecycleSync(logsDir).at(-1)).toMatchObject({ kind: "forced-exit" });
  });
});

describe("exit guard listeners", () => {
  it("starts the short deadline when the process begins to exit", () => {
    const logsDir = scratch();
    const proc = fakeProcess(777);
    const started: Array<Started> = [];
    installExitGuard({ logsDir, proc, spawn: fakeSpawn(started) });

    proc.emit("exit", 0);

    expect(started).toHaveLength(1);
    expect(helperOf(started[0])).toEqual({ pid: "777", seconds: "5", reason: "exit" });
    expect(started[0]?.args[5]).toBe(serverLifecyclePath(logsDir));
    expect(started[0]?.args[7]).toBe(NodePath.join(logsDir, "stalls"));
    // A clean exit is not worth a line.
    expect(readServerLifecycleSync(logsDir)).toEqual([]);
  });

  it("records an exit with a failure code that nobody asked for", () => {
    const logsDir = scratch();
    const proc = fakeProcess(778);
    installExitGuard({ logsDir, proc, spawn: fakeSpawn([]) });

    proc.emit("exit", 1);

    expect(readServerLifecycleSync(logsDir)).toMatchObject([
      { pid: 778, kind: "exit-unexpected", role: "server", code: 1 },
    ]);
  });

  it("starts one long deadline for a stop request, and the exit after it is expected", () => {
    const logsDir = scratch();
    const proc = fakeProcess(779);
    const started: Array<Started> = [];
    installExitGuard({ logsDir, proc, spawn: fakeSpawn(started) });

    proc.emit("SIGTERM");
    proc.emit("SIGINT");
    proc.emit("SIGTERM");
    expect(started.map(helperOf)).toEqual([{ pid: "779", seconds: "120", reason: "stop" }]);

    proc.emit("exit", 1);
    expect(started.map((start) => helperOf(start).reason)).toEqual(["stop", "exit"]);
    expect(readServerLifecycleSync(logsDir)).toEqual([]);
  });

  it("starts the deadline before a listener that was registered earlier, which may never return", () => {
    const proc = fakeProcess(781);
    const order: Array<string> = [];
    proc.on("exit", () => order.push("earlier listener"));
    installExitGuard({
      logsDir: scratch(),
      proc,
      spawn: (file, args) => {
        order.push("helper");
        return fakeSpawn([])(file, args);
      },
    });

    proc.emit("exit", 0);

    expect(order).toEqual(["helper", "earlier listener"]);
  });

  it("stops listening after the first stop request, so a second signal is never held back", () => {
    const proc = fakeProcess(782);
    installExitGuard({ logsDir: scratch(), proc, spawn: fakeSpawn([]) });
    expect(proc.listenerCount("SIGTERM")).toBe(1);

    proc.emit("SIGINT");

    expect(proc.listenerCount("SIGTERM")).toBe(0);
    expect(proc.listenerCount("SIGINT")).toBe(0);
  });

  it("passes a stop request on when nothing else is left to act on it", () => {
    const alone = fakeProcess(783);
    installExitGuard({ logsDir: scratch(), proc: alone, spawn: fakeSpawn([]) });
    alone.emit("SIGTERM");
    // The guard has left, so the system's default now ends the process.
    expect(alone.listenerCount("SIGTERM")).toBe(0);
    expect(alone.killed).toEqual(["783:SIGTERM"]);

    const supervised = fakeProcess(784);
    supervised.on("SIGINT", () => {});
    installExitGuard({ logsDir: scratch(), proc: supervised, spawn: fakeSpawn([]) });
    supervised.emit("SIGINT");
    // The main program is still listening and ends the process itself.
    expect(supervised.killed).toEqual([]);
  });

  it("removes its listeners", () => {
    const proc = fakeProcess(780);
    const started: Array<Started> = [];
    const uninstall = installExitGuard({ logsDir: scratch(), proc, spawn: fakeSpawn(started) });

    uninstall();
    proc.emit("exit", 1);
    proc.emit("SIGTERM");

    expect(started).toEqual([]);
  });

  it("never throws when the helper cannot start", () => {
    const failing = () => {
      throw new Error("spawn EAGAIN");
    };
    expect(
      startExitDeadline(
        { pid: 1, seconds: 5, lifecyclePath: "/nonexistent/x", reason: "exit" },
        failing,
      ),
    ).toBe(false);
  });
});

/**
 * Runs a real process whose `exit` listener starts the real helper and then
 * never returns, which is what a hung native teardown looks like from outside.
 */
const runChild = (script: string, env: Record<string, string>) =>
  new Promise<{ code: number | null; signal: NodeJS.Signals | null; ms: number }>((resolve) => {
    const startedAt = Date.now();
    const child = NodeChildProcess.spawn(process.execPath, ["-e", script], {
      env: { ...process.env, ...env },
      stdio: "ignore",
    });
    child.once("exit", (code, signal) => resolve({ code, signal, ms: Date.now() - startedAt }));
  });

/**
 * The files in a folder once it has any and each has content, or what is there
 * after `limitMs`. A file exists a moment before its first bytes do.
 */
const filesWithin = async (dir: string, limitMs: number): Promise<ReadonlyArray<string>> => {
  for (const from = Date.now(); ;) {
    const names = NodeFS.existsSync(dir) ? NodeFS.readdirSync(dir) : [];
    const written =
      names.length > 0 && names.every((name) => NodeFS.statSync(NodePath.join(dir, name)).size > 0);
    if (written || Date.now() - from > limitMs) return names;
    await new Promise((done) => setTimeout(done, 100));
  }
};

const CHILD = `
const { spawn } = require("node:child_process");
const command = JSON.parse(process.env.DEADLINE_COMMAND);
const args = command.args.map((arg) => (arg === "__PID__" ? String(process.pid) : arg));
process.on("exit", () => {
  spawn(command.file, args, { detached: true, stdio: "ignore" }).unref();
  if (process.env.HANG === "1") for (;;) {}
});
process.exit(3);
`;

describe.skipIf(!posix)("exit deadline helper", () => {
  it("ends a process that never finishes exiting, and says so", async () => {
    const logsDir = scratch();
    const samplesDir = NodePath.join(logsDir, "stalls");
    const command = exitDeadlineCommand({
      pid: 0,
      seconds: 1,
      lifecyclePath: serverLifecyclePath(logsDir),
      reason: "exit",
      samplesDir,
    });
    const args = command.args.map((arg, index) => (index === 3 ? "__PID__" : arg));

    const result = await runChild(CHILD, {
      DEADLINE_COMMAND: JSON.stringify({ file: command.file, args }),
      HANG: "1",
    });

    expect(result.signal).toBe("SIGKILL");
    expect(result.ms).toBeLessThan(10_000);
    const records = readServerLifecycleSync(logsDir);
    expect(records).toMatchObject([{ kind: "forced-exit", role: "server", reason: "exit" }]);
    // macOS: the stacks of the process that would not exit are written, before
    // it is ended or (on a loaded machine) a moment after.
    if (NodeFS.existsSync("/usr/bin/sample")) {
      const samples = await filesWithin(samplesDir, 15_000);
      expect(samples).toHaveLength(1);
      expect(samples[0]).toMatch(/^\d{4}-\d{2}-\d{2}T[\d-]+Z-exit-\d+\.sample\.txt$/);
      expect(NodeFS.statSync(NodePath.join(samplesDir, samples[0] ?? "")).size).toBeGreaterThan(0);
    }
  }, 30_000);

  it("ends the process on time when the sampler is slow, and still keeps its sample", async () => {
    const logsDir = scratch();
    const samplesDir = NodePath.join(logsDir, "stalls");
    // A sampler that needs longer than the three seconds the process waits for it,
    // as the real one does on a loaded machine. Its report goes to the path after `-file`,
    // moved there whole: the test below reads the file as soon as the folder has one.
    const sampler = NodePath.join(logsDir, "slow-sampler.sh");
    NodeFS.writeFileSync(
      sampler,
      [
        "#!/bin/sh",
        'while [ "$#" -gt 1 ]; do [ "$1" = "-file" ] && out=$2; shift; done',
        "sleep 9",
        'printf "sampled late\\n" > "$0.report"',
        'mv "$0.report" "$out"',
      ].join("\n"),
      { mode: 0o755 },
    );
    const command = exitDeadlineCommand({
      pid: 0,
      seconds: 1,
      lifecyclePath: serverLifecyclePath(logsDir),
      reason: "exit",
      samplesDir,
      sampler,
    });
    const args = command.args.map((arg, index) => (index === 3 ? "__PID__" : arg));

    const result = await runChild(CHILD, {
      DEADLINE_COMMAND: JSON.stringify({ file: command.file, args }),
      HANG: "1",
    });

    // Ended after the deadline and the three seconds (about 4.5 s), not after the
    // sampler's nine (10 s or more). The limit leaves a loaded runner three seconds.
    expect(result.signal).toBe("SIGKILL");
    expect(result.ms).toBeLessThan(7_500);
    expect(readServerLifecycleSync(logsDir)).toMatchObject([{ kind: "forced-exit" }]);
    expect(NodeFS.readdirSync(samplesDir)).toEqual([]);
    const samples = await filesWithin(samplesDir, 15_000);
    expect(samples).toHaveLength(1);
    expect(NodeFS.readFileSync(NodePath.join(samplesDir, samples[0] ?? ""), "utf8")).toBe(
      "sampled late\n",
    );
  }, 30_000);

  it("leaves a process that exits by itself alone", async () => {
    const logsDir = scratch();
    const command = exitDeadlineCommand({
      pid: 0,
      seconds: 1,
      lifecyclePath: serverLifecyclePath(logsDir),
      reason: "exit",
    });
    const args = command.args.map((arg, index) => (index === 3 ? "__PID__" : arg));

    const result = await runChild(CHILD, {
      DEADLINE_COMMAND: JSON.stringify({ file: command.file, args }),
      HANG: "0",
    });
    // Longer than the helper's deadline: it must have found its parent gone and left.
    await new Promise((done) => setTimeout(done, 2_500));

    expect(result).toMatchObject({ code: 3, signal: null });
    expect(readServerLifecycleSync(logsDir)).toEqual([]);
  }, 20_000);
});
