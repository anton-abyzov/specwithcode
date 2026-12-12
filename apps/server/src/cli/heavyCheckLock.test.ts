// @effect-diagnostics nodeBuiltinImport:off globalDate:off - real processes contend for a real lock file; each held command ends only when the test lets it.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { afterEach, assert, beforeEach, describe, it } from "@effect/vitest";

import {
  acquireHeavyCheckLock,
  describeHolder,
  HEAVY_CHECK_EXIT_NOT_STARTED,
  HEAVY_CHECK_EXIT_REF_MISMATCH,
  HEAVY_CHECK_EXIT_WAIT_TIMEOUT,
  HEAVY_CHECK_LOCK_ID_ENV,
  type HeavyCheckPaths,
  heavyCheckPaths,
  type HeavyCheckRecord,
  holderAlive,
  parseWaitTimeout,
  processStartTime,
  readHolder,
  readQueue,
  releaseHeavyCheckLock,
  runUnderHeavyCheckGate,
  systemProcessProbe,
  tryAcquireHeavyCheckLock,
} from "./heavyCheckLock.ts";

const MODULE = NodeURL.fileURLToPath(new URL("./heavyCheckLock.ts", import.meta.url));

/** A separate process that runs a command under the gate, as the CLI does. */
const RUNNER = `
import { pathToFileURL } from "node:url";
const [modulePath, dir, label, timeout, ...command] = process.argv.slice(2);
const gate = await import(pathToFileURL(modulePath).href);
const result = await gate.runUnderHeavyCheckGate({
  paths: gate.heavyCheckPaths(dir),
  label,
  command,
  pollMs: 20,
  progressMs: 150,
  waitTimeoutMs: timeout === "none" ? undefined : Number(timeout),
  log: (line) => process.stderr.write(line + "\\n"),
});
process.exit(result.exitCode);
`;

/** Appends "start NAME", runs to its end at once, appends "end NAME". */
const WORK = `
const fs = require("node:fs");
const [log, name] = process.argv.slice(1);
fs.appendFileSync(log, "start " + name + "\\n");
fs.appendFileSync(log, "end " + name + "\\n");
`;

/**
 * Appends "start NAME", tells the test it runs, and appends "end NAME" only
 * when the test releases it: how long it holds the gate is up to the test.
 */
const HELD_WORK = `
const fs = require("node:fs");
const net = require("node:net");
const [log, name, port] = process.argv.slice(1);
const socket = net.connect(Number(port), "127.0.0.1", () => {
  fs.appendFileSync(log, "start " + name + "\\n");
  socket.write(name + "\\n");
});
socket.once("data", () => {
  fs.appendFileSync(log, "end " + name + "\\n");
  socket.end();
});
`;

let root: string;
let paths: HeavyCheckPaths;
let log: string;
let runner: string;
let control: Control;
const started: Array<NodeChildProcess.ChildProcess> = [];

/** Resolves on the first `event` of `emitter`. */
const once = (
  emitter: { once: (event: string, listener: () => void) => unknown },
  event: string,
): Promise<void> => new Promise((resolve) => void emitter.once(event, () => resolve()));

/** The held commands: each reports when it runs and ends when it is released. */
interface Control {
  readonly port: number;
  readonly running: (name: string) => Promise<void>;
  readonly release: (name: string) => void;
  readonly close: () => Promise<void>;
}

async function makeControl(): Promise<Control> {
  const sockets = new Map<string, NodeNet.Socket>();
  const waiting = new Map<string, () => void>();
  const server = NodeNet.createServer((socket) => {
    let text = "";
    socket.setEncoding("utf8");
    socket.on("data", (chunk) => {
      text += chunk;
      const end = text.indexOf("\n");
      if (end < 0) return;
      const name = text.slice(0, end);
      text = text.slice(end + 1);
      sockets.set(name, socket);
      waiting.get(name)?.();
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    port: (server.address() as NodeNet.AddressInfo).port,
    running: (name) =>
      sockets.has(name)
        ? Promise.resolve()
        : new Promise((resolve) => waiting.set(name, () => resolve())),
    release: (name) => {
      sockets.get(name)!.write("go\n");
    },
    close: async () => {
      for (const socket of sockets.values()) socket.destroy();
      server.close();
      await once(server, "close");
    },
  };
}

beforeEach(async () => {
  control = await makeControl();
  root = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "heavy-checks-")));
  paths = heavyCheckPaths(NodePath.join(root, "locks"));
  log = NodePath.join(root, "work.log");
  runner = NodePath.join(root, "runner.mjs");
  NodeFS.writeFileSync(runner, RUNNER);
  NodeFS.writeFileSync(log, "");
});

afterEach(async () => {
  const children = started.splice(0);
  const exits = children.map((child) =>
    child.exitCode !== null || child.signalCode !== null ? Promise.resolve() : once(child, "exit"),
  );
  for (const child of children) if (child.exitCode === null) child.kill("SIGKILL");
  await Promise.all(exits);
  await control.close();
  NodeFS.rmSync(root, { recursive: true, force: true });
});

interface Finished {
  readonly code: number | null;
  readonly stderr: string;
}

interface Gate {
  readonly child: NodeChildProcess.ChildProcess;
  readonly done: Promise<Finished>;
  /** Resolves once the caller has written `text` to its stderr. */
  readonly said: (text: string) => Promise<void>;
}

function gateProcess(
  label: string,
  command: ReadonlyArray<string>,
  options: { readonly timeout?: number; readonly env?: NodeJS.ProcessEnv } = {},
): Gate {
  const child = NodeChildProcess.spawn(
    process.execPath,
    [runner, MODULE, paths.dir, label, String(options.timeout ?? "none"), ...command],
    { stdio: ["ignore", "ignore", "pipe"], env: options.env ?? process.env },
  );
  started.push(child);
  let stderr = "";
  const listeners: Array<() => void> = [];
  child.stderr!.on("data", (chunk) => {
    stderr += String(chunk);
    for (const listener of listeners.splice(0)) listener();
  });
  const said = (text: string): Promise<void> =>
    stderr.includes(text)
      ? Promise.resolve()
      : new Promise((resolve) => listeners.push(() => void said(text).then(resolve)));
  return {
    child,
    done: new Promise((resolve) => child.once("exit", (code) => resolve({ code, stderr }))),
    said,
  };
}

const work = (name: string) => [process.execPath, "-e", WORK, log, name];
const held = (name: string) => [process.execPath, "-e", HELD_WORK, log, name, String(control.port)];

/** Resolves once `check` holds, read again on every change in the lock folder. */
function whenLocks(check: () => boolean): Promise<void> {
  NodeFS.mkdirSync(paths.queueDir, { recursive: true });
  return new Promise((resolve) => {
    const watcher = NodeFS.watch(paths.dir, { recursive: true }, () => {
      if (!check()) return;
      watcher.close();
      resolve();
    });
    if (check()) {
      watcher.close();
      resolve();
    }
  });
}

/** The work log in the order it was written. */
const events = () =>
  NodeFS.readFileSync(log, "utf8")
    .split("\n")
    .filter((line) => line.length > 0);

/** A lock record for a process that is not this test. */
function writeLock(record: Partial<HeavyCheckRecord>): HeavyCheckRecord {
  const full: HeavyCheckRecord = {
    id: "held-by-someone",
    pid: process.pid,
    startedAt: processStartTime(process.pid),
    host: NodeOS.hostname(),
    label: "someone else",
    command: ["pnpm", "test"],
    cwd: "/work/elsewhere",
    threadId: "thread-9",
    acquiredAt: new Date().toISOString(),
    ...record,
  };
  NodeFS.mkdirSync(paths.dir, { recursive: true });
  NodeFS.writeFileSync(paths.lockFile, JSON.stringify(full));
  return full;
}

/** The PID of a process that has already exited. */
function exitedPid(): number {
  const child = NodeChildProcess.spawnSync(process.execPath, ["-e", ""]);
  return child.pid;
}

describe("heavy-check gate", () => {
  it("takes over a dead holder after this machine was renamed and preserves foreign locks", async () => {
    const stale = writeLock({
      pid: exitedPid(),
      startedAt: null,
      host: NodeOS.hostname() + "-old",
      machineIdentity: "this-machine",
    });
    const probe = {
      isRunning: (pid: number) => pid === process.pid,
      startTimeOf: () => null,
      machineIdentity: () => "this-machine",
    };
    assert.isFalse(holderAlive(stale, probe));
    assert.isTrue(holderAlive({ ...stale, machineIdentity: "foreign-machine" }, probe));
    const result = await runUnderHeavyCheckGate({
      paths,
      probe,
      command: work("after-rename"),
      pollMs: 10,
      waitTimeoutMs: 1_000,
    });
    assert.strictEqual(result.exitCode, 0);
    assert.include(NodeFS.readFileSync(log, "utf8"), "start after-rename");
  });

  it("checks the expected commit before starting the command and releases the gate on refusal", async () => {
    const cwd = NodePath.join(root, "copy");
    NodeFS.mkdirSync(cwd);
    const git = (...args: ReadonlyArray<string>) =>
      NodeChildProcess.execFileSync(
        "git",
        ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.com", ...args],
        { cwd, encoding: "utf8" },
      ).trim();
    git("init", "--quiet");
    git("commit", "--quiet", "--allow-empty", "-m", "first");
    const expectedRef = git("rev-parse", "HEAD");
    const command = work("guarded");
    const receiptEvents: string[] = [];
    const messages: Array<string> = [];
    const options = {
      paths,
      cwd,
      command,
      expectedRef,
      log: (line: string) => messages.push(line),
      beforeSpawn: () => {
        assert.isNotNull(readHolder(paths));
        receiptEvents.push("beforeSpawn");
      },
      afterExit: () => {
        assert.isNotNull(readHolder(paths));
        receiptEvents.push("afterExit");
      },
    };
    git("commit", "--quiet", "--allow-empty", "-m", "second");

    const refused = await runUnderHeavyCheckGate(options);
    assert.strictEqual(refused.exitCode, HEAVY_CHECK_EXIT_REF_MISMATCH);
    assert.deepStrictEqual(receiptEvents, []);
    assert.strictEqual(NodeFS.readFileSync(log, "utf8"), "");
    assert.include(messages[0], git("rev-parse", "HEAD"));
    assert.isNull(readHolder(paths));

    git("checkout", "--quiet", "--detach", expectedRef);
    const ran = await runUnderHeavyCheckGate(options);
    assert.strictEqual(ran.exitCode, 0);
    assert.include(NodeFS.readFileSync(log, "utf8"), "start guarded");
    assert.deepStrictEqual(receiptEvents, ["beforeSpawn", "afterExit"]);
  });

  it("starts the second command only after the first has exited, and says who it waits for", async () => {
    const first = gateProcess("first suite", held("a"));
    await control.running("a");
    await whenLocks(() => readHolder(paths)?.childPid !== undefined);
    const holder = readHolder(paths)!;
    assert.strictEqual(holder.label, "first suite");
    assert.strictEqual(holder.pid, first.child.pid);
    assert.strictEqual(holder.startedAt, processStartTime(first.child.pid!));
    assert.strictEqual(holder.host, NodeOS.hostname());
    assert.deepStrictEqual(holder.command.slice(-3), [log, "a", String(control.port)]);
    assert.isFalse(Number.isNaN(Date.parse(holder.acquiredAt)));

    const second = gateProcess("second suite", held("b"));
    // The first still holds the gate, so the second waits and says so more than once.
    await second.said("still waiting after");
    assert.deepStrictEqual(events(), ["start a"]);
    control.release("a");
    await control.running("b");
    control.release("b");
    const [a, b] = await Promise.all([first.done, second.done]);
    assert.strictEqual(a.code, 0);
    assert.strictEqual(b.code, 0);
    assert.deepStrictEqual(events(), ["start a", "end a", "start b", "end b"]);
    assert.include(b.stderr, "waiting for the heavy-check gate, held by first suite");
    assert.include(b.stderr, `PID ${first.child.pid}`);
    assert.include(b.stderr, `since ${holder.acquiredAt}`);
    assert.include(b.stderr, "still waiting after");
    assert.isNull(readHolder(paths));
    assert.lengthOf(readQueue(paths), 0);
  });

  it("serves three callers in arrival order, one at a time", async () => {
    const first = gateProcess("a", held("a"));
    await control.running("a");
    const second = gateProcess("b", held("b"));
    await second.said("Position 1 of 1 waiting");
    const third = gateProcess("c", held("c"));
    await third.said("Position 2 of 2 waiting");
    assert.deepStrictEqual(
      readQueue(paths).map((ticket) => ticket.label),
      ["b", "c"],
    );
    // Each runs only once the one before it has ended.
    control.release("a");
    await control.running("b");
    assert.deepStrictEqual(events(), ["start a", "end a", "start b"]);
    control.release("b");
    await control.running("c");
    control.release("c");
    const results = await Promise.all([first.done, second.done, third.done]);
    assert.deepStrictEqual(
      results.map((result) => result.code),
      [0, 0, 0],
    );
    assert.deepStrictEqual(events(), ["start a", "end a", "start b", "end b", "start c", "end c"]);
  });

  it("returns the command's exit code and frees the gate", async () => {
    const result = await runUnderHeavyCheckGate({
      paths,
      command: [process.execPath, "-e", "process.exit(7)"],
      stdio: "ignore",
    });
    assert.deepStrictEqual(result, { exitCode: 7, signal: null, nested: false, timedOut: false });
    assert.isNull(readHolder(paths));
  });

  it("takes over the lock of a holder whose process is gone", async () => {
    writeLock({ pid: exitedPid(), startedAt: null });
    const acquired = await acquireHeavyCheckLock({ paths, command: ["x"], waitTimeoutMs: 5_000 });
    assert.strictEqual(acquired.status, "acquired");
    assert.strictEqual(readHolder(paths)?.pid, process.pid);
  });

  it("takes over when the holder's PID now belongs to another process", async () => {
    // This test's own PID is running, but it did not start when the record says.
    const stale = writeLock({ startedAt: "Thu Jan 1 00:00:00 1970" });
    const probe = { ...systemProcessProbe, startTimeOf: () => "Wed Nov 11 21:00:00 2026" };
    assert.isFalse(holderAlive(stale, probe));
    const acquired = await acquireHeavyCheckLock({
      paths,
      command: ["x"],
      waitTimeoutMs: 5_000,
      probe,
    });
    assert.strictEqual(acquired.status, "acquired");
    assert.notStrictEqual(readHolder(paths)?.id, stale.id);
  });

  it("keeps a lock whose holder exited while the command it started still runs", async () => {
    const command = NodeChildProcess.spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"]);
    started.push(command);
    await once(command, "spawn");
    const record = writeLock({
      pid: exitedPid(),
      startedAt: null,
      childPid: command.pid!,
      childStartedAt: processStartTime(command.pid!),
    });
    assert.isTrue(holderAlive(record));
    const waiting = await acquireHeavyCheckLock({
      paths,
      command: ["x"],
      waitTimeoutMs: 150,
      pollMs: 20,
    });
    assert.strictEqual(waiting.status, "timeout");
    const exited = once(command, "exit");
    command.kill("SIGKILL");
    await exited;
    const acquired = await acquireHeavyCheckLock({
      paths,
      command: ["x"],
      waitTimeoutMs: 5_000,
      pollMs: 20,
    });
    assert.strictEqual(acquired.status, "acquired");
  });

  it("gives up after --wait-timeout with its own exit code and does not run the command", async () => {
    const holder = writeLock({});
    const lines: Array<string> = [];
    const marker = NodePath.join(root, "ran");
    const result = await runUnderHeavyCheckGate({
      paths,
      command: [
        process.execPath,
        "-e",
        `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "")`,
      ],
      waitTimeoutMs: 200,
      pollMs: 20,
      log: (line) => lines.push(line),
    });
    assert.strictEqual(result.exitCode, HEAVY_CHECK_EXIT_WAIT_TIMEOUT);
    assert.isTrue(result.timedOut);
    assert.isFalse(NodeFS.existsSync(marker));
    assert.include(lines[0], "held by someone else");
    assert.include(lines[0], "thread thread-9");
    assert.include(lines.at(-1), "The command did not run.");
    // The live holder's lock is untouched, and the caller left the queue.
    assert.strictEqual(readHolder(paths)?.id, holder.id);
    assert.lengthOf(readQueue(paths), 0);
  });

  it("runs a nested call directly instead of waiting for its own gate", async () => {
    const inner = [process.execPath, runner, MODULE, paths.dir, "inner", "2000", ...work("inner")];
    const result = await runUnderHeavyCheckGate({ paths, command: inner, stdio: "ignore" });
    assert.strictEqual(result.exitCode, 0);
    assert.deepStrictEqual(events(), ["start inner", "end inner"]);
    // A lock id left in the environment by an earlier gate does not open this one.
    writeLock({});
    const stale = await runUnderHeavyCheckGate({
      paths,
      command: [process.execPath, "-e", ""],
      env: { ...process.env, [HEAVY_CHECK_LOCK_ID_ENV]: "an-older-gate" },
      waitTimeoutMs: 100,
      pollMs: 20,
    });
    assert.isTrue(stale.timedOut);
  });

  // oxlint-disable-next-line studio/no-global-process-runtime -- picks which tests run; no Effect runtime yet.
  it.skipIf(process.platform === "win32")(
    "passes a signal to the command and frees the gate",
    async () => {
      const holder = gateProcess("long suite", [
        process.execPath,
        "-e",
        "setTimeout(() => {}, 60000)",
      ]);
      await whenLocks(() => readHolder(paths)?.childPid !== undefined);
      const commandPid = readHolder(paths)!.childPid!;
      holder.child.kill("SIGTERM");
      const finished = await holder.done;
      assert.strictEqual(finished.code, 128 + NodeOS.constants.signals.SIGTERM);
      assert.isNull(readHolder(paths));
      assert.isFalse(systemProcessProbe.isRunning(commandPid));
    },
  );

  it("takes the lock without waiting only when it is free and nobody is in line", () => {
    const record = tryAcquireHeavyCheckLock({ paths, command: ["checks", "copy"] });
    assert.isNotNull(record);
    assert.isNull(tryAcquireHeavyCheckLock({ paths, command: ["checks", "copy"] }));
    // Only the holder's own id releases.
    assert.isFalse(releaseHeavyCheckLock(paths, "someone-else"));
    assert.isTrue(releaseHeavyCheckLock(paths, record!.id));
    assert.isNull(readHolder(paths));
  });

  it("keeps secrets out of the lock record and the holder line", () => {
    const token = `gho_${"a1B2c3D4e5".repeat(4)}`;
    const record = tryAcquireHeavyCheckLock({
      paths,
      command: ["env", `GITHUB_TOKEN=${token}`, "gh", "--token", "plain-secret", "pr", "list"],
    });
    assert.isNotNull(record);
    const onDisk = NodeFS.readFileSync(paths.lockFile, "utf8");
    assert.notInclude(onDisk, token);
    assert.notInclude(onDisk, "plain-secret");
    assert.deepStrictEqual(readHolder(paths)?.command, [
      "env",
      "GITHUB_TOKEN=[redacted]",
      "gh",
      "--token",
      "[redacted]",
      "pr",
      "list",
    ]);
    // A record written before redaction existed is redacted when shown.
    const line = describeHolder({ ...record!, command: ["gh", `--api-key=${token}`] });
    assert.include(line, '"gh --api-key=[redacted]"');
    assert.notInclude(line, token);
    assert.isTrue(releaseHeavyCheckLock(paths, record!.id));
  });

  it("redacts a raw command in a lock record when it is read back", () => {
    const token = `ghp_${"z9Y8x7W6v5".repeat(4)}`;
    // An older build wrote the command as it was typed.
    writeLock({ command: ["env", `GITHUB_TOKEN=${token}`, "gh", "--password", "hunter2"] });
    const holder = readHolder(paths);
    assert.deepStrictEqual(holder?.command, [
      "env",
      "GITHUB_TOKEN=[redacted]",
      "gh",
      "--password",
      "[redacted]",
    ]);
    assert.notInclude(JSON.stringify(holder), token);
    assert.notInclude(JSON.stringify(holder), "hunter2");
  });

  it("keeps secrets out of the line for a command that cannot start", async () => {
    const token = `gho_${"q1W2e3R4t5".repeat(4)}`;
    const lines: Array<string> = [];
    const result = await runUnderHeavyCheckGate({
      paths,
      command: [`API_TOKEN=${token}`, "pnpm", "test"],
      stdio: "ignore",
      log: (line) => lines.push(line),
    });
    assert.strictEqual(result.exitCode, HEAVY_CHECK_EXIT_NOT_STARTED);
    const failed = lines.find((line) => line.startsWith("checks: cannot start"));
    assert.isDefined(failed);
    assert.include(failed, "API_TOKEN=[redacted]");
    assert.notInclude(lines.join("\n"), token);
    assert.isNull(readHolder(paths));
  });

  it("reads --wait-timeout values", () => {
    assert.strictEqual(parseWaitTimeout("90"), 90_000);
    assert.strictEqual(parseWaitTimeout("90s"), 90_000);
    assert.strictEqual(parseWaitTimeout("500ms"), 500);
    assert.strictEqual(parseWaitTimeout("10m"), 600_000);
    assert.strictEqual(parseWaitTimeout("2h"), 7_200_000);
    assert.isNull(parseWaitTimeout("soon"));
  });
});
