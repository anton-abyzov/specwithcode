// @effect-diagnostics nodeBuiltinImport:off - reads the record back from a real temp folder.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, describe, expect, it } from "vite-plus/test";

import { installFatalCrashReportMonitor } from "../telemetry/crashReportFiles.ts";
import {
  appendServerLifecycleSync,
  parseServerLifecycle,
  readServerLifecycleSync,
  SERVER_LIFECYCLE_MAX_BYTES,
  SERVER_LIFECYCLE_TRIM_BYTES,
  serverLifecycleErrorFields,
  serverLifecyclePath,
  serverLifecycleRole,
  trimServerLifecycleSync,
} from "./serverLifecycleLog.ts";

const dirs: Array<string> = [];
const scratch = () => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "studio-lifecycle-test-"));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) NodeFS.rmSync(dir, { recursive: true, force: true });
});

describe("server lifecycle record", () => {
  it("adds one line per record and creates the folder", () => {
    const logsDir = NodePath.join(scratch(), "userdata", "logs");

    expect(appendServerLifecycleSync(logsDir, { kind: "stall", stalledMs: 10_250 })).toBe(true);
    expect(
      appendServerLifecycleSync(logsDir, { kind: "forced-exit", reason: "exit", pid: 42 }),
    ).toBe(true);

    const records = readServerLifecycleSync(logsDir);
    expect(records.map((record) => record.kind)).toEqual(["stall", "forced-exit"]);
    expect(records[0]?.pid).toBe(process.pid);
    expect(records[0]?.stalledMs).toBe(10_250);
    expect(records[1]?.pid).toBe(42);
    expect(Number.isFinite(Date.parse(records[0]?.time ?? ""))).toBe(true);
  });

  it("drops the older half before a line can take the file past its cap", () => {
    const logsDir = scratch();
    const message = "x".repeat(4_000);
    let largest = 0;
    for (let index = 0; index < 400; index += 1) {
      appendServerLifecycleSync(logsDir, { kind: "fatal", message, code: index });
      largest = Math.max(largest, NodeFS.statSync(serverLifecyclePath(logsDir)).size);
    }

    const records = readServerLifecycleSync(logsDir);
    // The check counts the line it is about to add, so no line lands past the mark.
    expect(largest).toBeLessThanOrEqual(SERVER_LIFECYCLE_TRIM_BYTES);
    expect(largest).toBeGreaterThan(SERVER_LIFECYCLE_TRIM_BYTES - 8_000);
    expect(records.at(-1)?.code).toBe(399);
    expect(records.length).toBeLessThan(400);
    expect(records.length).toBeGreaterThan(100);
  });

  it("skips lines that are not a record", () => {
    const records = parseServerLifecycle(
      [
        '{"time":"2026-12-05T20:37:29.820Z","pid":82293,"kind":"fatal","message":"boom"}',
        '{"time":"2026-12-05T20:37:3',
        '{"time":"not a time","pid":1,"kind":"fatal"}',
        '{"time":"2026-12-05T20:37:30Z","pid":1,"kind":"something-else"}',
        "",
        '{"time":"2026-12-05T20:37:35Z","pid":82293,"kind":"forced-exit","reason":"exit"}',
      ].join("\n"),
    );

    expect(records.map((record) => record.kind)).toEqual(["fatal", "forced-exit"]);
  });

  it("reads a missing file as empty and never throws on an unwritable folder", () => {
    const logsDir = scratch();
    expect(readServerLifecycleSync(NodePath.join(logsDir, "absent"))).toEqual([]);
    const file = NodePath.join(logsDir, "a-file");
    NodeFS.writeFileSync(file, "");
    expect(appendServerLifecycleSync(NodePath.join(file, "logs"), { kind: "stall" })).toBe(false);
  });

  it("describes any thrown value", () => {
    const error = new TypeError("Cannot read properties of undefined");
    expect(serverLifecycleErrorFields(error)).toMatchObject({
      errorName: "TypeError",
      message: "Cannot read properties of undefined",
    });
    expect(serverLifecycleErrorFields(error).stack).toContain("TypeError");
    expect(serverLifecycleErrorFields("read ECONNRESET")).toEqual({
      errorName: "string",
      message: "read ECONNRESET",
    });
    expect(serverLifecycleErrorFields(undefined).message).toBe("undefined");
  });

  it("tells the long-running server from a one-shot command", () => {
    expect(serverLifecycleRole(["node", "bin.mjs", "serve", "--port", "1"])).toBe("server");
    expect(serverLifecycleRole(["electron", "bin.mjs", "--bootstrap-fd", "3"])).toBe("server");
    expect(serverLifecycleRole(["node", "bin.mjs", "doctor"])).toBe("cli");
    // No subcommand, `start` and a leading option start the server too.
    expect(serverLifecycleRole(["node", "bin.mjs"])).toBe("server");
    expect(serverLifecycleRole(["node", "bin.mjs", "start"])).toBe("server");
    expect(serverLifecycleRole(["node", "bin.mjs", "--port", "3000"])).toBe("server");
    expect(serverLifecycleRole(["node", "bin.mjs", "--help"])).toBe("cli");
  });

  it("keeps the home folder and secrets out of an error's text", () => {
    const error = new Error("ENOENT: no such file, open /Users/someone/work/notes.txt");
    error.stack = `Error: ENOENT\n    at load (/Users/someone/app/dist/bin.mjs:10:5)`;
    const fields = serverLifecycleErrorFields(error, "/Users/someone");
    expect(fields.message).not.toContain("/Users/someone");
    expect(fields.stack).not.toContain("/Users/someone");
    expect(fields.stack).toContain("dist/bin.mjs:10:5");
  });

  it("trims a file that others grew past the cap", () => {
    const logsDir = scratch();
    const line = `${JSON.stringify({ time: "2026-12-05T20:37:29.820Z", pid: 1, kind: "stall", stalledMs: 10_000 })}\n`;
    NodeFS.writeFileSync(
      serverLifecyclePath(logsDir),
      line.repeat(Math.ceil((SERVER_LIFECYCLE_MAX_BYTES + 50_000) / line.length)),
    );

    trimServerLifecycleSync(logsDir);

    expect(NodeFS.statSync(serverLifecyclePath(logsDir)).size).toBeLessThan(
      SERVER_LIFECYCLE_MAX_BYTES,
    );
    expect(readServerLifecycleSync(logsDir).length).toBeGreaterThan(100);
    // A missing file is not an error.
    trimServerLifecycleSync(NodePath.join(logsDir, "absent"));
  });

  it("leaves room under the cap for the exit helper's unchecked line", () => {
    const logsDir = scratch();
    const line = `${JSON.stringify({ time: "2026-12-05T20:37:29.820Z", pid: 1, kind: "stall", stalledMs: 10_000 })}\n`;
    const path = serverLifecyclePath(logsDir);
    const fill = (bytes: number) =>
      NodeFS.writeFileSync(path, line.repeat(Math.floor(bytes / line.length)));

    // Under the mark: left alone.
    fill(SERVER_LIFECYCLE_TRIM_BYTES);
    const kept = NodeFS.statSync(path).size;
    trimServerLifecycleSync(logsDir);
    expect(NodeFS.statSync(path).size).toBe(kept);

    // Between the mark and the cap: trimmed at start, so a helper line still fits.
    fill(SERVER_LIFECYCLE_MAX_BYTES - 1);
    expect(NodeFS.statSync(path).size).toBeGreaterThan(SERVER_LIFECYCLE_TRIM_BYTES);
    trimServerLifecycleSync(logsDir);
    expect(NodeFS.statSync(path).size).toBeLessThan(SERVER_LIFECYCLE_TRIM_BYTES);
  });
});

describe("fatal hook", () => {
  it("records the error locally even when crash reports are off", () => {
    const home = scratch();
    const listeners: Array<(error: unknown, origin: string) => void> = [];
    const proc = {
      pid: 4242,
      argv: ["node", "bin.mjs", "serve", "--base-dir", home],
      env: { STUDIO_CRASH_REPORTS: "false" },
      on: (_event: string, listener: (error: unknown, origin: string) => void) => {
        listeners.push(listener);
        return proc;
      },
    };

    installFatalCrashReportMonitor(proc as unknown as NodeJS.Process, home);
    listeners[0]?.(new RangeError("drill: uncaught"), "uncaughtException");

    const records = readServerLifecycleSync(NodePath.join(home, "userdata", "logs"));
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      pid: 4242,
      kind: "fatal",
      role: "server",
      errorName: "RangeError",
      message: "drill: uncaught",
    });
    expect(NodeFS.existsSync(NodePath.join(home, "userdata", "crash-reports"))).toBe(false);
  });
});
