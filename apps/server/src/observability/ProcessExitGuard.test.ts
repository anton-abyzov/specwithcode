// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalTimers:off - starts real processes and measures how long the helper takes to end them.
import * as NodeChildProcess from "node:child_process";
import { EventEmitter } from "node:events";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, describe, expect, it } from "vite-plus/test";

import { exitDeadlineCommand, installExitGuard, startExitDeadline } from "./ProcessExitGuard.ts";
import { readServerLifecycleSync, serverLifecyclePath } from "./serverLifecycleLog.ts";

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

const fakeProcess = (pid: number) => Object.assign(new EventEmitter(), { pid });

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
    // macOS: the stacks of the process that would not exit were written first.
    if (NodeFS.existsSync("/usr/bin/sample")) {
      const samples = NodeFS.readdirSync(samplesDir);
      expect(samples).toHaveLength(1);
      expect(samples[0]).toMatch(/^\d{4}-\d{2}-\d{2}T[\d-]+Z-exit-\d+\.sample\.txt$/);
      expect(NodeFS.statSync(NodePath.join(samplesDir, samples[0] ?? "")).size).toBeGreaterThan(0);
    }
  }, 20_000);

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
