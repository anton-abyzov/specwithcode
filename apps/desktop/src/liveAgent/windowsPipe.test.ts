// @effect-diagnostics nodeBuiltinImport:off -- The test spawns a real helper and reads its slot 3 stream.
/**
 * Persi Jarvis on Windows, the pipe (increment 1954, T-01): Node spawns the Rust helper
 * `persi-live-control.exe` the way Electron main spawns the macOS helper, stdin as the liveness
 * pipe and slot 3 as the JSON line pipe, and both directions work at once.
 *
 * `PERSI_JARVIS_PIPE_HELPER` names the built helper. On Windows the helper is required and the
 * run fails without it. Elsewhere it runs only when the variable is set (the helper reads fd 3
 * there), so the desktop suite on macOS and Linux skips it.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeReadline from "node:readline";
import type * as NodeStream from "node:stream";

import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import { afterEach, describe, expect, it } from "vite-plus/test";

const helper = process.env.PERSI_JARVIS_PIPE_HELPER;
const windows = HostProcessPlatform.defaultValue() === "win32";
const children: NodeChildProcess.ChildProcess[] = [];

afterEach(() => {
  for (const child of children.splice(0)) if (child.exitCode === null) child.kill();
});

/** Resolves with the promise, or fails once `ms` pass without it. */
async function within<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  const signal = AbortSignal.timeout(ms);
  const late = new Promise<never>((_, reject) =>
    signal.addEventListener("abort", () => reject(new Error(`no ${what} within ${ms} ms`)), {
      once: true,
    }),
  );
  return Promise.race([promise, late]);
}

function spawnHelper(
  slot3: "pipe" | "overlapped" | "ignore",
  args: readonly string[],
  env: Record<string, string> = { PERSI_AGENT_PIPE: "3" },
) {
  const child = NodeChildProcess.spawn(helper!, ["--agent", ...args], {
    stdio: ["pipe", "ignore", "pipe", slot3],
    env: { ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}), ...env },
    windowsHide: true,
  });
  children.push(child);
  const exited = new Promise<[number | null, string | null]>((resolve) =>
    child.once("exit", (code, signal) => resolve([code, signal])),
  );
  return { child, exited };
}

function pipeOf(child: NodeChildProcess.ChildProcess) {
  const stream = child.stdio[3] as NodeStream.Duplex;
  const lines = NodeReadline.createInterface({ input: stream, crlfDelay: Infinity })[
    Symbol.asyncIterator
  ]();
  return {
    send: (value: unknown) => stream.write(`${JSON.stringify(value)}\n`),
    next: async (ms: number): Promise<Record<string, unknown>> => {
      const line = await within(lines.next(), ms, "line from the helper");
      if (line.done) throw new Error("the helper closed the pipe");
      return JSON.parse(line.value) as Record<string, unknown>;
    },
  };
}

const HELLO = { id: 1, op: "hello", version: 7, mode: "act" };

/** What `--pipe-probe` says the helper found in slot 3. */
async function transportOf(child: NodeChildProcess.ChildProcess): Promise<string> {
  const lines = NodeReadline.createInterface({ input: child.stderr!, crlfDelay: Infinity })[
    Symbol.asyncIterator
  ]();
  const line = await within(lines.next(), 5000, "transport line on stderr");
  return line.done ? "" : line.value;
}

/** On Windows plain `"pipe"` arrives synchronous and `"overlapped"` overlapped; elsewhere fd 3. */
const EXPECTED_TRANSPORT = {
  pipe: windows ? "slot3: synchronous" : "slot3: fd3",
  overlapped: windows ? "slot3: overlapped" : "slot3: fd3",
} as const;

describe.skipIf(!windows && helper === undefined)("Persi Jarvis helper pipe", () => {
  it("has the built helper", () => {
    expect(helper, "PERSI_JARVIS_PIPE_HELPER names persi-live-control.exe").toBeTruthy();
  });

  describe.each(["pipe", "overlapped"] as const)("slot 3 as %s", (slot3) => {
    it("answers hello, writes while it waits to read, and stops when stdin ends", async () => {
      const { child, exited } = spawnHelper(slot3, ["--pipe-probe"]);
      const pipe = pipeOf(child);
      expect(await transportOf(child)).toBe(EXPECTED_TRANSPORT[slot3]);

      pipe.send(HELLO);
      const hello = await pipe.next(5000);
      expect(hello).toMatchObject({ id: 1, op: "hello", version: 7, platform: "windows" });
      expect(hello.capabilities).toEqual([]);

      // Nothing is asked now, so the helper's reader is waiting in a read while it writes.
      expect(await pipe.next(3000)).toMatchObject({ event: "permissions" });

      pipe.send({ id: 2, op: "observe", elements: false });
      expect(await pipe.next(3000)).toEqual({ id: 2, op: "observe", error: "unsupported" });

      child.stdin!.end();
      expect(await pipe.next(2000)).toEqual({
        event: "stop",
        reason: "pipe_closed",
        released: true,
      });
      expect(await within(exited, 2000, "exit after stdin ended")).toEqual([0, null]);
    });
  });

  it.skipIf(!windows)("stops when the process named by --parent-pid exits", async () => {
    const parent = NodeChildProcess.spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
      stdio: "ignore",
      windowsHide: true,
    });
    children.push(parent);
    const { child, exited } = spawnHelper("overlapped", ["--parent-pid", String(parent.pid)]);
    const pipe = pipeOf(child);
    pipe.send(HELLO);
    expect(await pipe.next(5000)).toMatchObject({ id: 1, op: "hello" });

    parent.kill();
    expect(await pipe.next(2000)).toEqual({ event: "stop", reason: "quit", released: true });
    expect(await within(exited, 2000, "exit after the parent ended")).toEqual([0, null]);
  });

  it("refuses to run without its pipe", async () => {
    const noEnv = spawnHelper("overlapped", [], {});
    expect(await within(noEnv.exited, 5000, "exit without PERSI_AGENT_PIPE")).toEqual([2, null]);
    const noSlot = spawnHelper("ignore", []);
    expect(await within(noSlot.exited, 5000, "exit without slot 3")).toEqual([2, null]);
  });
});
