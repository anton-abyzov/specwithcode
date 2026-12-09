// @effect-diagnostics nodeBuiltinImport:off - the file tests write real profiles to a temp folder.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { assert, describe, it } from "@effect/vitest";

import {
  decideHeapProfileStep,
  HEAP_PROFILE_DUMP_BYTES,
  HEAP_PROFILE_MIN_DUMP_INTERVAL_MS,
  HEAP_PROFILE_SAMPLING_INTERVAL_BYTES,
  HEAP_PROFILE_START_BYTES,
  heapProfileFileName,
  heapProfileFilesToPrune,
  isRendererHeapProfileEnabled,
  makeRendererHeapProfiler,
  pruneHeapProfileFiles,
  writeHeapProfileFile,
  type HeapProfileWebContents,
} from "./RendererHeapProfile.ts";

type DetachListener = () => void;

function makeWebContents(options?: {
  readonly devToolsOpen?: boolean;
  readonly attachedByOther?: boolean;
  readonly failCommand?: string;
  /** Commands that wait until `release(method)` is called. */
  readonly holdCommands?: ReadonlyArray<string>;
}) {
  const held = new Map<string, Array<() => void>>();
  const commands: Array<{ readonly method: string; readonly params: unknown }> = [];
  const listeners = new Set<DetachListener>();
  const state = {
    attached: options?.attachedByOther === true,
    attaches: 0,
    detaches: 0,
    destroyed: false,
    devToolsOpen: options?.devToolsOpen === true,
  };
  const webContents = {
    id: 7,
    isDestroyed: () => state.destroyed,
    isDevToolsOpened: () => state.devToolsOpen,
    debugger: {
      attach: () => {
        state.attached = true;
        state.attaches += 1;
      },
      detach: () => {
        state.attached = false;
        state.detaches += 1;
      },
      isAttached: () => state.attached,
      sendCommand: async (method: string, params?: unknown) => {
        commands.push({ method, params });
        if (options?.holdCommands?.includes(method) === true) {
          await new Promise<void>((resolve) => {
            held.set(method, [...(held.get(method) ?? []), resolve]);
          });
          if (!state.attached) throw new Error("Debugger is not attached to the target");
        }
        if (method === options?.failCommand) throw new Error("target closed");
        return method === "HeapProfiler.getSamplingProfile"
          ? { profile: { head: { selfSize: 1 }, samples: [] } }
          : {};
      },
      on: (_event: string, listener: DetachListener) => {
        listeners.add(listener);
      },
      removeListener: (_event: string, listener: DetachListener) => {
        listeners.delete(listener);
      },
    },
  } as unknown as HeapProfileWebContents;
  return {
    webContents,
    commands,
    state,
    /** Lets held commands of this method finish. */
    releaseCommand: (method: string) => {
      for (const resolve of held.get(method) ?? []) resolve();
      held.delete(method);
    },
    /** Another client takes the debugger away, or the target closes. */
    detachFromOutside: () => {
      state.attached = false;
      for (const listener of listeners) listener();
    },
  };
}

function makeProfiler(enabled = true) {
  const clock = { now: 1_800_000_000_000 };
  const files: Array<{ readonly path: string; readonly text: string }> = [];
  const logs: Array<string> = [];
  const profiler = makeRendererHeapProfiler({
    directory: "/logs/renderer-heap",
    enabled,
    now: () => clock.now,
    log: (message, details) => {
      logs.push(`${message} ${JSON.stringify(details)}`);
    },
    writeFile: async (path, text) => {
      files.push({ path, text });
    },
  });
  return { profiler, clock, files, logs };
}

const methods = (commands: ReadonlyArray<{ readonly method: string }>) =>
  commands.map((command) => command.method);

describe("decideHeapProfileStep", () => {
  const sampling = {
    phase: "sampling" as const,
    nowMs: 10_000_000,
    dumps: 0,
    lastDumpAtMs: null,
    debuggerBusy: false,
  };

  it("starts at the start threshold and not below it", () => {
    const idle = { ...sampling, phase: "idle" as const };
    assert.equal(
      decideHeapProfileStep({ ...idle, workingSetBytes: HEAP_PROFILE_START_BYTES - 1 }),
      "none",
    );
    assert.equal(
      decideHeapProfileStep({ ...idle, workingSetBytes: HEAP_PROFILE_START_BYTES }),
      "start",
    );
  });

  it("does not start while another debugger holds the window", () => {
    assert.equal(
      decideHeapProfileStep({
        ...sampling,
        phase: "idle",
        debuggerBusy: true,
        workingSetBytes: HEAP_PROFILE_DUMP_BYTES,
      }),
      "none",
    );
  });

  it("writes at the dump threshold, twice at most, and not close together", () => {
    assert.equal(
      decideHeapProfileStep({ ...sampling, workingSetBytes: HEAP_PROFILE_DUMP_BYTES - 1 }),
      "none",
    );
    assert.equal(
      decideHeapProfileStep({ ...sampling, workingSetBytes: HEAP_PROFILE_DUMP_BYTES }),
      "dump",
    );
    assert.equal(
      decideHeapProfileStep({
        ...sampling,
        workingSetBytes: HEAP_PROFILE_DUMP_BYTES,
        dumps: 1,
        lastDumpAtMs: sampling.nowMs - HEAP_PROFILE_MIN_DUMP_INTERVAL_MS + 1,
      }),
      "none",
    );
    assert.equal(
      decideHeapProfileStep({
        ...sampling,
        workingSetBytes: HEAP_PROFILE_DUMP_BYTES,
        dumps: 1,
        lastDumpAtMs: sampling.nowMs - HEAP_PROFILE_MIN_DUMP_INTERVAL_MS,
      }),
      "dump",
    );
    assert.equal(
      decideHeapProfileStep({
        ...sampling,
        workingSetBytes: HEAP_PROFILE_DUMP_BYTES,
        dumps: 2,
        lastDumpAtMs: 0,
      }),
      "none",
    );
  });

  it("does nothing while a start or a dump is in flight, or after a stop", () => {
    for (const phase of ["starting", "dumping", "stopped"] as const) {
      assert.equal(
        decideHeapProfileStep({ ...sampling, phase, workingSetBytes: HEAP_PROFILE_DUMP_BYTES }),
        "none",
      );
    }
  });
});

describe("heap profile files", () => {
  it("names a file by its UTC time and process", () => {
    assert.equal(
      heapProfileFileName(Date.UTC(2026, 11, 9, 6, 27, 41, 5), 11559),
      "2026-12-09T06-27-41-005Z-pid11559.heapprofile",
    );
  });

  it("prunes the oldest profiles and leaves other files alone", () => {
    const names = [
      "2026-12-09T06-00-00-000Z-pid1.heapprofile",
      "notes.txt",
      "2026-12-09T05-00-00-000Z-pid1.heapprofile",
      "2026-12-09T07-00-00-000Z-pid2.heapprofile",
    ];
    assert.deepEqual(heapProfileFilesToPrune(names, 2), [
      "2026-12-09T05-00-00-000Z-pid1.heapprofile",
    ]);
    assert.deepEqual(heapProfileFilesToPrune(names, 6), []);
  });

  it("is on unless the environment turns it off", () => {
    assert.isTrue(isRendererHeapProfileEnabled({}));
    assert.isFalse(isRendererHeapProfileEnabled({ STUDIO_RENDERER_HEAP_PROFILE: "off" }));
    assert.isFalse(isRendererHeapProfileEnabled({ STUDIO_RENDERER_HEAP_PROFILE: " OFF " }));
    assert.isTrue(isRendererHeapProfileEnabled({ STUDIO_RENDERER_HEAP_PROFILE: "on" }));
  });
});

describe("makeRendererHeapProfiler", () => {
  it("attaches nothing below the start threshold", async () => {
    const { profiler } = makeProfiler();
    const target = makeWebContents();
    profiler.observe(target.webContents, 100, HEAP_PROFILE_START_BYTES - 1);
    await profiler.settled();
    assert.equal(target.state.attaches, 0);
    assert.deepEqual(target.commands, []);
  });

  it("starts sampling at the start threshold and writes a profile at the dump threshold", async () => {
    const { profiler, clock, files } = makeProfiler();
    const target = makeWebContents();
    profiler.observe(target.webContents, 100, HEAP_PROFILE_START_BYTES);
    await profiler.settled();
    assert.equal(target.state.attaches, 1);
    assert.deepEqual(target.commands, [
      { method: "HeapProfiler.enable", params: undefined },
      {
        method: "HeapProfiler.startSampling",
        params: { samplingInterval: HEAP_PROFILE_SAMPLING_INTERVAL_BYTES },
      },
    ]);

    profiler.observe(target.webContents, 100, HEAP_PROFILE_START_BYTES + 1);
    await profiler.settled();
    assert.equal(files.length, 0);

    clock.now += 60_000;
    profiler.observe(target.webContents, 100, HEAP_PROFILE_DUMP_BYTES);
    await profiler.settled();
    assert.equal(files.length, 1);
    assert.equal(files[0]?.path, `/logs/renderer-heap/${heapProfileFileName(clock.now, 100)}`);
    assert.deepEqual(JSON.parse(files[0]?.text ?? ""), { head: { selfSize: 1 }, samples: [] });
  });

  it("writes at most two profiles per process, four minutes apart", async () => {
    const { profiler, clock, files } = makeProfiler();
    const target = makeWebContents();
    profiler.observe(target.webContents, 100, HEAP_PROFILE_START_BYTES);
    await profiler.settled();
    for (let reading = 0; reading < 20; reading++) {
      clock.now += 30_000;
      profiler.observe(target.webContents, 100, HEAP_PROFILE_DUMP_BYTES);
      await profiler.settled();
    }
    assert.equal(files.length, 2);
    assert.equal(target.state.attaches, 1);
    const firstAt = 1_800_000_000_000 + 30_000;
    assert.deepEqual(
      files.map((file) => file.path),
      [
        `/logs/renderer-heap/${heapProfileFileName(firstAt, 100)}`,
        `/logs/renderer-heap/${heapProfileFileName(firstAt + HEAP_PROFILE_MIN_DUMP_INTERVAL_MS, 100)}`,
      ],
    );
  });

  it("samples a new renderer process in the same window from scratch", async () => {
    const { profiler, clock, files } = makeProfiler();
    const target = makeWebContents();
    profiler.observe(target.webContents, 100, HEAP_PROFILE_START_BYTES);
    await profiler.settled();
    profiler.observe(target.webContents, 100, HEAP_PROFILE_DUMP_BYTES);
    await profiler.settled();

    profiler.reset(target.webContents);
    assert.equal(target.state.detaches, 1);

    clock.now += 30_000;
    profiler.observe(target.webContents, 200, HEAP_PROFILE_START_BYTES);
    await profiler.settled();
    profiler.observe(target.webContents, 200, HEAP_PROFILE_DUMP_BYTES);
    await profiler.settled();
    assert.equal(target.state.attaches, 2);
    assert.equal(files.length, 2);
    assert.match(files[1]?.path ?? "", /-pid200\.heapprofile$/);
  });

  it("notices a new process even without a reset", async () => {
    const { profiler } = makeProfiler();
    const target = makeWebContents();
    profiler.observe(target.webContents, 100, HEAP_PROFILE_START_BYTES);
    await profiler.settled();
    profiler.observe(target.webContents, 200, HEAP_PROFILE_START_BYTES);
    await profiler.settled();
    assert.equal(target.state.detaches, 1);
    assert.equal(target.state.attaches, 2);
  });

  it("never starts while Developer Tools is open or another debugger is attached", async () => {
    for (const options of [{ devToolsOpen: true }, { attachedByOther: true }]) {
      const { profiler } = makeProfiler();
      const target = makeWebContents(options);
      profiler.observe(target.webContents, 100, HEAP_PROFILE_DUMP_BYTES);
      await profiler.settled();
      assert.equal(target.state.attaches, 0);
      assert.equal(target.state.detaches, 0);
      assert.deepEqual(target.commands, []);
    }
  });

  it("gives way when Developer Tools opens, which does not detach the debugger by itself", async () => {
    const { profiler, clock, files, logs } = makeProfiler();
    const target = makeWebContents();
    profiler.observe(target.webContents, 100, HEAP_PROFILE_START_BYTES);
    await profiler.settled();
    assert.isTrue(target.state.attached);

    target.state.devToolsOpen = true;
    profiler.devToolsOpened(target.webContents);
    assert.isFalse(target.state.attached);
    assert.equal(target.state.detaches, 1);

    target.state.devToolsOpen = false;
    clock.now += 30_000;
    profiler.observe(target.webContents, 100, HEAP_PROFILE_DUMP_BYTES);
    await profiler.settled();
    assert.equal(files.length, 0);
    assert.equal(target.state.attaches, 1);
    assert.equal(logs.filter((line) => line.includes("devtools-opened")).length, 1);
  });

  it("notices open Developer Tools on the next reading even without the event", async () => {
    const { profiler, clock, files } = makeProfiler();
    const target = makeWebContents();
    profiler.observe(target.webContents, 100, HEAP_PROFILE_START_BYTES);
    await profiler.settled();
    target.state.devToolsOpen = true;
    clock.now += 30_000;
    profiler.observe(target.webContents, 100, HEAP_PROFILE_DUMP_BYTES);
    await profiler.settled();
    assert.equal(files.length, 0);
    assert.equal(target.state.detaches, 1);
    assert.isFalse(target.state.attached);
  });

  it("does not start sampling when Developer Tools opens while the start is in flight", async () => {
    const { profiler } = makeProfiler();
    const target = makeWebContents({ holdCommands: ["HeapProfiler.enable"] });
    profiler.observe(target.webContents, 100, HEAP_PROFILE_START_BYTES);
    target.state.devToolsOpen = true;
    target.releaseCommand("HeapProfiler.enable");
    await profiler.settled();
    assert.deepEqual(methods(target.commands), ["HeapProfiler.enable"]);
    assert.isFalse(target.state.attached);
  });

  it("stops when something else detaches the debugger", async () => {
    const { profiler, clock, files } = makeProfiler();
    const target = makeWebContents();
    profiler.observe(target.webContents, 100, HEAP_PROFILE_START_BYTES);
    await profiler.settled();
    target.detachFromOutside();
    clock.now += 30_000;
    profiler.observe(target.webContents, 100, HEAP_PROFILE_DUMP_BYTES);
    await profiler.settled();
    assert.equal(files.length, 0);
    assert.equal(target.state.attaches, 1);
    assert.equal(target.state.detaches, 0);
  });

  it("a start overtaken by a new process sends nothing more and reports no failure", async () => {
    const { profiler, logs } = makeProfiler();
    const target = makeWebContents({ holdCommands: ["HeapProfiler.enable"] });
    profiler.observe(target.webContents, 100, HEAP_PROFILE_START_BYTES);
    // The window's renderer was replaced while the first start waited.
    profiler.observe(target.webContents, 200, HEAP_PROFILE_START_BYTES);
    assert.equal(target.state.attaches, 2);
    target.releaseCommand("HeapProfiler.enable");
    await profiler.settled();
    assert.deepEqual(methods(target.commands), [
      "HeapProfiler.enable",
      "HeapProfiler.enable",
      "HeapProfiler.startSampling",
    ]);
    assert.equal(logs.filter((line) => line.includes("start-failed")).length, 0);
    assert.equal(logs.filter((line) => line.includes("profile started")).length, 1);
    assert.isTrue(logs.some((line) => line.includes('"rendererPid":200')));
    assert.isFalse(
      logs.some((line) => line.includes("started") && line.includes('"rendererPid":100')),
    );
  });

  it("a start overtaken by a reset sends nothing more and reports no failure", async () => {
    const { profiler, logs } = makeProfiler();
    const target = makeWebContents({ holdCommands: ["HeapProfiler.enable"] });
    profiler.observe(target.webContents, 100, HEAP_PROFILE_START_BYTES);
    profiler.reset(target.webContents);
    target.releaseCommand("HeapProfiler.enable");
    await profiler.settled();
    assert.deepEqual(methods(target.commands), ["HeapProfiler.enable"]);
    assert.equal(target.state.detaches, 1);
    assert.deepEqual(logs, []);
  });

  it("a dump overtaken by a reset writes nothing and reports no failure", async () => {
    const { profiler, files, logs } = makeProfiler();
    const target = makeWebContents({ holdCommands: ["HeapProfiler.getSamplingProfile"] });
    profiler.observe(target.webContents, 100, HEAP_PROFILE_START_BYTES);
    await profiler.settled();
    profiler.observe(target.webContents, 100, HEAP_PROFILE_DUMP_BYTES);
    profiler.reset(target.webContents);
    target.releaseCommand("HeapProfiler.getSamplingProfile");
    await profiler.settled();
    assert.equal(files.length, 0);
    assert.equal(logs.filter((line) => line.includes("dump-failed")).length, 0);
  });

  it("detaches after the last profile it will write for a process", async () => {
    const { profiler, clock, files, logs } = makeProfiler();
    const target = makeWebContents();
    profiler.observe(target.webContents, 100, HEAP_PROFILE_START_BYTES);
    await profiler.settled();
    profiler.observe(target.webContents, 100, HEAP_PROFILE_DUMP_BYTES);
    await profiler.settled();
    assert.isTrue(target.state.attached);
    clock.now += 240_000;
    profiler.observe(target.webContents, 100, HEAP_PROFILE_DUMP_BYTES);
    await profiler.settled();
    assert.equal(files.length, 2);
    assert.isFalse(target.state.attached);
    assert.equal(target.state.detaches, 1);
    assert.equal(logs.filter((line) => line.includes("max-profiles-written")).length, 1);
  });

  it("logs a window whose state cannot be read once, then leaves it alone", async () => {
    const { profiler, clock, logs } = makeProfiler();
    const target = makeWebContents();
    let reads = 0;
    (target.webContents as { isDevToolsOpened: () => boolean }).isDevToolsOpened = () => {
      reads += 1;
      throw new Error("Object has been destroyed");
    };
    for (let reading = 0; reading < 5; reading++) {
      clock.now += 30_000;
      profiler.observe(target.webContents, 100, HEAP_PROFILE_DUMP_BYTES);
      await profiler.settled();
    }
    assert.equal(reads, 1);
    assert.equal(logs.length, 1);
    assert.match(logs[0] ?? "", /check-failed/);
    assert.equal(target.state.attaches, 0);
  });

  it("stops and detaches when a command fails, and logs it once", async () => {
    const { profiler, clock, files, logs } = makeProfiler();
    const target = makeWebContents({ failCommand: "HeapProfiler.getSamplingProfile" });
    profiler.observe(target.webContents, 100, HEAP_PROFILE_START_BYTES);
    await profiler.settled();
    for (let reading = 0; reading < 3; reading++) {
      clock.now += 300_000;
      profiler.observe(target.webContents, 100, HEAP_PROFILE_DUMP_BYTES);
      await profiler.settled();
    }
    assert.equal(files.length, 0);
    assert.equal(target.state.detaches, 1);
    assert.equal(logs.filter((line) => line.includes("dump-failed")).length, 1);
    assert.equal(
      methods(target.commands).filter((method) => method === "HeapProfiler.getSamplingProfile")
        .length,
      1,
    );
  });

  it("does nothing when turned off or when the window is gone", async () => {
    const off = makeProfiler(false);
    const target = makeWebContents();
    off.profiler.observe(target.webContents, 100, HEAP_PROFILE_DUMP_BYTES);
    await off.profiler.settled();
    assert.equal(target.state.attaches, 0);

    const on = makeProfiler();
    const gone = makeWebContents();
    gone.state.destroyed = true;
    on.profiler.observe(gone.webContents, 100, HEAP_PROFILE_DUMP_BYTES);
    await on.profiler.settled();
    assert.equal(gone.state.attaches, 0);
  });
});

describe("heap profile files on disk", () => {
  const makeDirectory = () =>
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "renderer-heap-test-"));

  it("writes a profile into a folder that does not exist yet and leaves no temporary file", async () => {
    const directory = NodePath.join(makeDirectory(), "logs", "renderer-heap");
    const path = NodePath.join(directory, heapProfileFileName(1_800_000_000_000, 5));
    await writeHeapProfileFile(path, "{}");
    assert.deepEqual(NodeFS.readdirSync(directory), [NodePath.basename(path)]);
    assert.equal(NodeFS.readFileSync(path, "utf8"), "{}");
  });

  it("leaves no temporary file behind when the write cannot finish", async () => {
    const directory = makeDirectory();
    const path = NodePath.join(directory, "taken.heapprofile");
    // A folder already has the profile's name, so the rename fails.
    NodeFS.mkdirSync(path);
    NodeFS.writeFileSync(NodePath.join(path, "keep"), "x");
    let failed = false;
    await writeHeapProfileFile(path, "{}").catch(() => {
      failed = true;
    });
    assert.isTrue(failed);
    assert.deepEqual(NodeFS.readdirSync(directory), ["taken.heapprofile"]);
  });

  it("keeps the newest six profiles and every other file", async () => {
    const directory = makeDirectory();
    const names = Array.from({ length: 9 }, (_, index) =>
      heapProfileFileName(1_800_000_000_000 + index * 60_000, 100 + index),
    );
    for (const name of names) NodeFS.writeFileSync(NodePath.join(directory, name), "{}");
    NodeFS.writeFileSync(NodePath.join(directory, "notes.txt"), "x");
    await pruneHeapProfileFiles(directory);
    assert.deepEqual(NodeFS.readdirSync(directory).toSorted(), [...names.slice(3), "notes.txt"]);
  });

  it("pruning a folder that is missing does nothing", async () => {
    await pruneHeapProfileFiles(NodePath.join(makeDirectory(), "missing"));
  });

  it("an unwritable folder is logged once and stops the recorder for that process", async () => {
    const blocker = NodePath.join(makeDirectory(), "not-a-folder");
    NodeFS.writeFileSync(blocker, "x");
    const logs: Array<string> = [];
    let now = 1_800_000_000_000;
    const profiler = makeRendererHeapProfiler({
      directory: NodePath.join(blocker, "renderer-heap"),
      enabled: true,
      now: () => now,
      log: (message, details) => {
        logs.push(`${message} ${JSON.stringify(details)}`);
      },
    });
    const target = makeWebContents();
    profiler.observe(target.webContents, 100, HEAP_PROFILE_START_BYTES);
    await profiler.settled();
    for (let reading = 0; reading < 3; reading++) {
      now += 300_000;
      profiler.observe(target.webContents, 100, HEAP_PROFILE_DUMP_BYTES);
      await profiler.settled();
    }
    assert.equal(logs.filter((line) => line.includes("dump-failed")).length, 1);
    assert.isFalse(target.state.attached);
  });

  it("the default writer saves the profile and prunes older ones", async () => {
    const directory = makeDirectory();
    for (let index = 0; index < 7; index++) {
      NodeFS.writeFileSync(
        NodePath.join(directory, heapProfileFileName(1_700_000_000_000 + index, 1)),
        "{}",
      );
    }
    const profiler = makeRendererHeapProfiler({
      directory,
      enabled: true,
      now: () => 1_800_000_000_000,
      log: () => undefined,
    });
    const target = makeWebContents();
    profiler.observe(target.webContents, 100, HEAP_PROFILE_START_BYTES);
    await profiler.settled();
    profiler.observe(target.webContents, 100, HEAP_PROFILE_DUMP_BYTES);
    await profiler.settled();
    const names = NodeFS.readdirSync(directory).toSorted();
    assert.equal(names.length, 6);
    assert.equal(names.at(-1), heapProfileFileName(1_800_000_000_000, 100));
  });
});
