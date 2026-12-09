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
  type HeapProfileWebContents,
} from "./RendererHeapProfile.ts";

type DetachListener = () => void;

function makeWebContents(options?: {
  readonly devToolsOpen?: boolean;
  readonly attachedByOther?: boolean;
  readonly failCommand?: string;
}) {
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
    /** What Electron does when Developer Tools takes the debugger over. */
    replaceDebugger: () => {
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

  it("gives way when Developer Tools takes the debugger and does not come back for that process", async () => {
    const { profiler, clock, files } = makeProfiler();
    const target = makeWebContents();
    profiler.observe(target.webContents, 100, HEAP_PROFILE_START_BYTES);
    await profiler.settled();
    target.replaceDebugger();
    clock.now += 30_000;
    profiler.observe(target.webContents, 100, HEAP_PROFILE_DUMP_BYTES);
    await profiler.settled();
    assert.equal(files.length, 0);
    assert.equal(target.state.attaches, 1);
    assert.equal(target.state.detaches, 0);
    assert.deepEqual(methods(target.commands), [
      "HeapProfiler.enable",
      "HeapProfiler.startSampling",
    ]);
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
