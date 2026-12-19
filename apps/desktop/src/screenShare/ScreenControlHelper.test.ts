// @effect-diagnostics nodeBuiltinImport:off globalTimers:off -- A fake child process needs plain streams; tests wait a few real milliseconds for them.
import * as NodeEvents from "node:events";
import * as NodeStream from "node:stream";

import { describe, expect, it, vi } from "vite-plus/test";

import {
  probeScreenControlHelper,
  RESCUE_BATCH,
  relockWithFreshHelper,
  releaseWithFreshHelper,
  rescueBatches,
  startScreenControlHelper,
} from "./ScreenControlHelper.ts";

/** A helper process that answers as the real one does, and records what it was told. */
const fakeHelper = (options: {
  answerRelease: boolean;
  answerFirst?: number;
  gate?: number;
  /** 1519: the ready line says the helper posts `text` events. */
  text?: boolean;
  /**
   * 1519 security review: the ready line says the helper acknowledges numbered lines, and it
   * answers `handled` for each until this says no (the helper died before handling that line).
   */
  handles?: (command: Record<string, unknown>) => boolean;
  /** Says nothing at all, not even ready. */
  silent?: boolean;
}) => {
  let answered = 0;
  let dead = false;
  const child = new NodeEvents.EventEmitter() as NodeEvents.EventEmitter & {
    stdin: NodeStream.PassThrough;
    stdout: NodeStream.PassThrough;
    stderr: NodeStream.PassThrough;
    kill: (signal: string) => boolean;
  };
  const lines: Array<Record<string, unknown>> = [];
  child.stdin = new NodeStream.PassThrough();
  child.stdout = new NodeStream.PassThrough();
  child.stderr = new NodeStream.PassThrough();
  child.stdin.setEncoding("utf8");
  child.stdin.on("data", (chunk: string) => {
    for (const line of chunk.split("\n").filter((text) => text !== "")) {
      const command = JSON.parse(line) as Record<string, unknown>;
      lines.push(command);
      if (
        command.t === "release" &&
        (options.answerRelease || answered < (options.answerFirst ?? 0))
      ) {
        answered += 1;
        child.stdout.write(`${JSON.stringify({ t: "released" })}\n`);
      }
      if (typeof command.a === "number" && options.handles !== undefined) {
        if (!options.handles(command)) dead = true;
        if (!dead) child.stdout.write(`${JSON.stringify({ t: "handled", a: command.a })}\n`);
      }
    }
  });
  child.stdin.on("finish", () => {
    if (options.answerRelease) child.emit("exit", 0, null);
  });
  child.kill = (signal: string) => {
    if (signal === "SIGKILL") child.emit("exit", null, "SIGKILL");
    return true;
  };
  queueMicrotask(() =>
    options.silent === true
      ? undefined
      : child.stdout.write(
          `${JSON.stringify({ t: "ready", trusted: true, ...(options.gate === undefined ? {} : { gate: options.gate }), ...(options.text === true ? { text: true } : {}), ...(options.handles === undefined ? {} : { ack: true }) })}\n`,
        ),
  );
  return { child, lines };
};

describe("gate-3 screen control", () => {
  const enabled = { lockScreen: true, lockClicks: false, relockOnExit: false };
  const record = () => {
    const bytes = new Uint8Array(256);
    bytes.set([3, 0x61, 0xc3, 0xa9]);
    return bytes;
  };
  const wiped = (bytes: Uint8Array) => bytes.every((byte) => byte === 0);
  const start = async (gate = 3) => {
    const helper = fakeHelper({ answerRelease: true, gate });
    const onGate = vi.fn();
    const onBlocked = vi.fn();
    const onExit = vi.fn();
    const onFinished = vi.fn();
    const result = await startScreenControlHelper({
      path: "/helper",
      onGate,
      onBlocked,
      onExit,
      onFinished,
      spawn: () => helper.child as never,
    });
    if (result.kind !== "ok") throw new Error("no test helper");
    return { ...helper, link: result.link, onGate, onBlocked, onExit, onFinished };
  };
  // Keep the actual Buffer the pipe was given. The test controls when it flushes.
  const holdWrite = (helper: Awaited<ReturnType<typeof start>>, throws = false) => {
    helper.link.configure(enabled);
    const writing = {
      line: Buffer.alloc(0) as Buffer,
      finish: (_error?: Error) => {},
    };
    helper.child.stdin.write = ((line: Buffer, finish: (error?: Error) => void) => {
      writing.line = line;
      writing.finish = finish;
      if (throws) throw new Error("closed");
      return false;
    }) as typeof helper.child.stdin.write;
    return writing;
  };

  it.each(["throw", "destroyed"])(
    "a failed initial configuration (%s) never reports the exit of a live link",
    async (failure) => {
      const { child } = fakeHelper({ answerRelease: true, gate: 3 });
      if (failure === "throw")
        child.stdin.write = () => {
          throw new Error("closed");
        };
      else {
        child.stdin.destroy();
        child.kill = () => {
          queueMicrotask(() => child.emit("exit", 0, null));
          return true;
        };
      }
      const onExit = vi.fn();
      const onFinished = vi.fn();
      const result = await startScreenControlHelper({
        path: "/helper",
        onBlocked: vi.fn(),
        onExit,
        onFinished,
        spawn: () => child as never,
      });
      expect(result.kind).toBe("unavailable");
      if (result.kind !== "unavailable" || !result.exited) throw new Error("missing exit wait");
      await result.exited;
      expect(onFinished).toHaveBeenCalledOnce();
      expect(onExit).not.toHaveBeenCalled();
    },
  );

  it("reads the installed helper version without writing a single command", async () => {
    for (const gate of [2, 3]) {
      const helper = fakeHelper({ answerRelease: true, gate });
      expect(await probeScreenControlHelper("/helper", () => helper.child as never)).toBe(
        gate === 3,
      );
      expect(helper.lines).toEqual([]);
      expect(helper.child.stdin.writableEnded).toBe(true);
    }
    const refused = fakeHelper({ answerRelease: true, silent: true });
    const result = probeScreenControlHelper("/helper", () => refused.child as never);
    refused.child.stdout.write('{"t":"ready","trusted":false,"gate":3}\n');
    await expect(result).resolves.toBeNull();
    expect(refused.lines).toEqual([]);
  });

  it("never sends gate-3 commands to a gate-2 helper and wipes the refused bytes", async () => {
    const { link, lines } = await start(2);
    expect(link.lockScreen).toBe(false);
    link.configure(enabled);
    const bytes = record();
    await expect(link.unlock(bytes)).resolves.toEqual({ ok: false, reason: "not_lock_screen" });
    expect(wiped(bytes)).toBe(true);
    expect(await link.relock()).toBe(false);
    expect(await link.leaveUnlocked()).toBe(false);
    expect(await link.lockState()).toBeNull();
    expect(lines).toEqual([{ t: "config", gate: 2 }]);
    await link.stop();
  });

  it("starts closed, maps lock_screen to the old blocked value, and refuses unknown gate reasons", async () => {
    const { link, lines, child, onGate, onBlocked } = await start();
    const closed = { lockScreen: false, lockClicks: false, relockOnExit: false };
    expect(link.lockScreen).toBe(true);
    const denied = record();
    await expect(link.unlock(denied)).resolves.toEqual({ ok: false, reason: "not_lock_screen" });
    expect(wiped(denied)).toBe(true);
    link.configure({ ...closed, lockClicks: true });
    link.configure(enabled);
    const malformed = record();
    malformed[200] = 1;
    await expect(link.unlock(malformed)).resolves.toEqual({ ok: false, reason: "malformed" });
    expect(wiped(malformed)).toBe(true);
    link.keepAlive();
    expect(lines).toEqual([
      { t: "config", gate: 3, ...closed },
      { t: "config", gate: 3, ...closed },
      { t: "config", gate: 3, ...enabled },
      { t: "keep" },
    ]);
    for (const blocked of ["lock_screen", "locked", "future", null])
      child.stdout.write(`${JSON.stringify({ t: "gate", blocked })}\n`);
    expect(onGate.mock.calls).toEqual([["lock_screen"], ["locked"], ["locked"], [null]]);
    expect(onBlocked.mock.calls).toEqual([["locked"], ["locked"], ["locked"], [null]]);
    await link.stop();
  });

  it("writes a fixed binary line, clears both buffers and accepts just one outstanding request", async () => {
    const helper = await start();
    const writing = holdWrite(helper);
    const bytes = record();
    const pending = helper.link.unlock(bytes);
    expect(wiped(bytes)).toBe(true);
    expect(Buffer.isBuffer(writing.line)).toBe(true);
    expect(writing.line.length).toBe(534);
    expect(
      writing.line.equals(Buffer.from('{"t":"unlock","h":"0361c3a9' + "00".repeat(252) + '"}\n')),
    ).toBe(true);
    const second = record();
    await expect(helper.link.unlock(second)).resolves.toEqual({ ok: false, reason: "busy" });
    expect(wiped(second)).toBe(true);
    writing.finish();
    expect(wiped(writing.line)).toBe(true);
    helper.child.stdout.write('{"t":"unlock","ok":false,"reason":"changed"}\n');
    await expect(pending).resolves.toEqual({ ok: false, reason: "changed" });
    const retry = helper.link.unlock(record());
    helper.child.stdout.write('{"t":"unlock","ok":true}\n');
    writing.finish();
    await expect(retry).resolves.toEqual({ ok: true });
    helper.child.emit("exit", 1, null);
    await helper.link.stop();
    expect(helper.onExit).toHaveBeenCalledWith({ exitedArmed: true });
    expect(helper.onFinished).toHaveBeenCalledOnce();
  });

  it.each(["throw", "callback", "error", "stop", "exit", "timeout"])(
    "wipes a pending line on %s and never assigns a late reply to another run",
    async (failure) => {
      vi.useFakeTimers();
      try {
        const helper = await start();
        const writing = holdWrite(helper, failure === "throw");
        const bytes = record();
        const pending = helper.link.unlock(bytes);
        expect(wiped(bytes)).toBe(true);
        if (failure === "callback") {
          helper.child.stdout.write('{"t":"unlock","ok":true}\n');
          writing.finish(new Error("closed"));
        }
        if (failure === "error") helper.child.stdin.emit("error", new Error("closed"));
        if (failure === "stop") void helper.link.stop();
        if (failure === "exit") helper.child.emit("exit", 1, null);
        if (failure === "timeout") await vi.advanceTimersByTimeAsync(11_000);
        await expect(pending).resolves.toEqual({
          ok: false,
          reason: failure === "timeout" ? "timeout" : "stopping",
        });
        expect(wiped(writing.line)).toBe(true);
        const next = record();
        const retry = helper.link.unlock(next);
        helper.child.stdout.write('{"t":"unlock","ok":true}\n');
        writing.finish();
        await expect(retry).resolves.toEqual({ ok: false, reason: "stopping" });
        expect(wiped(next)).toBe(true);
        await helper.link.stop();
        if (failure === "stop") expect(helper.onExit).not.toHaveBeenCalled();
        else expect(helper.onExit).toHaveBeenCalledWith({ exitedArmed: true });
        expect(helper.onFinished).toHaveBeenCalledOnce();
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it("disarms only on the acknowledgement of a requested leave", async () => {
    for (const requested of [false, true]) {
      const { link, child, onExit } = await start();
      link.configure({ ...enabled, relockOnExit: true });
      const answer = requested ? link.leaveUnlocked() : null;
      child.stdout.write('{"t":"left_unlocked"}\n');
      if (answer) expect(await answer).toBe(true);
      child.emit("exit", 0, null);
      expect(onExit).toHaveBeenCalledWith({ exitedArmed: !requested });
    }
  });

  it("rechecks with a fresh helper two seconds after re-lock and never assumes the shortcut worked", async () => {
    vi.useFakeTimers();
    try {
      for (const screenLocked of [false, true]) {
        const helper = fakeHelper({ answerRelease: true, gate: 3 });
        const answer = relockWithFreshHelper("/helper", () => helper.child as never);
        await vi.advanceTimersByTimeAsync(0);
        expect(helper.lines.at(-1)).toEqual({ t: "relock" });
        helper.child.stdout.write('{"t":"relocked","ok":true}\n');
        await vi.advanceTimersByTimeAsync(1_999);
        expect(helper.lines.at(-1)).toEqual({ t: "relock" });
        await vi.advanceTimersByTimeAsync(1);
        expect(helper.lines.at(-1)).toEqual({ t: "lock_state" });
        helper.child.stdout.write(
          `${JSON.stringify({ t: "lock_state", screenLocked, lockScreen: screenLocked })}\n`,
        );
        expect(await answer).toBe(screenLocked);
        expect(helper.child.stdin.writableEnded).toBe(true);
      }
      const old = fakeHelper({ answerRelease: true, gate: 2 });
      expect(await relockWithFreshHelper("/helper", () => old.child as never)).toBeNull();
      expect(old.lines).toEqual([{ t: "config", gate: 2 }]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("screen control helper", () => {
  it("1519 text: posts text only to a helper that said it can, and passes on its input source", async () => {
    const events = [
      { t: "key" as const, code: "ShiftLeft", down: true },
      { t: "text" as const, text: "Й" },
      { t: "key" as const, code: "ShiftLeft", down: false },
    ];
    const sources: Array<unknown> = [];
    const newer = fakeHelper({ answerRelease: true, gate: 2, text: true });
    const started = await startScreenControlHelper({
      path: "/helper",
      onBlocked: () => {},
      onExit: () => {},
      onInputSource: (source) => sources.push(source),
      spawn: () => newer.child as never,
    });
    if (started.kind !== "ok") throw new Error("not started");
    expect(started.link.text).toBe(true);
    started.link.post(events);
    newer.child.stdout.write(
      `${JSON.stringify({ t: "input_source", name: "Russian", keys: ["й"] })}\n`,
    );
    await vi.waitFor(() => expect(sources).toEqual([{ name: "Russian" }]));
    await vi.waitFor(() => expect(newer.lines).toContainEqual({ t: "input", events }));
    started.link.stop();
    // A helper from before `text`: the keys go, the text event never reaches it.
    const older = fakeHelper({ answerRelease: true, gate: 2 });
    const before = await startScreenControlHelper({
      path: "/helper",
      onBlocked: () => {},
      onExit: () => {},
      spawn: () => older.child as never,
    });
    if (before.kind !== "ok") throw new Error("not started");
    expect(before.link.text).toBe(false);
    before.link.post(events);
    await vi.waitFor(() =>
      expect(older.lines).toContainEqual({ t: "input", events: [events[0], events[2]] }),
    );
    before.link.stop();
  });

  it("1519 text: numbers Type text input, passes on how it went, and asks a text helper to drop it on a lock", async () => {
    const done: Array<unknown> = [];
    const newer = fakeHelper({ answerRelease: true, gate: 2, text: true });
    const started = await startScreenControlHelper({
      path: "/helper",
      onBlocked: () => {},
      onExit: () => {},
      onInputDone: (id, ok, posted) => done.push({ id, ok, posted }),
      spawn: () => newer.child as never,
    });
    if (started.kind !== "ok") throw new Error("not started");
    const text = [{ t: "text" as const, text: "hi" }];
    started.link.post(text, 7);
    started.link.stopTyping?.();
    for (const line of [
      { t: "input_done", k: 7, ok: false, posted: 1 },
      { t: "input_done", k: 8, ok: true },
      { t: "input_done", k: 9, ok: false, posted: -1 },
    ])
      newer.child.stdout.write(`${JSON.stringify(line)}\n`);
    await vi.waitFor(() =>
      expect(done).toEqual([
        { id: 7, ok: false, posted: 1 },
        { id: 8, ok: true, posted: undefined },
        { id: 9, ok: false, posted: undefined },
      ]),
    );
    await vi.waitFor(() =>
      expect(newer.lines.slice(-2)).toEqual([
        { t: "input", events: text, k: 7 },
        { t: "typing_stop" },
      ]),
    );
    started.link.stop();
    // A helper from before `text` is never told to drop what it was never sent.
    const older = fakeHelper({ answerRelease: true, gate: 2 });
    const before = await startScreenControlHelper({
      path: "/helper",
      onBlocked: () => {},
      onExit: () => {},
      spawn: () => older.child as never,
    });
    if (before.kind !== "ok") throw new Error("not started");
    before.link.stopTyping?.();
    before.link.keep?.();
    await vi.waitFor(() => expect(older.lines.at(-1)).toEqual({ t: "keep" }));
    expect(older.lines).not.toContainEqual({ t: "typing_stop" });
    before.link.stop();
  });

  it("sends no browser list, and passes on only a lock from the helper (D-04 removed)", async () => {
    const helper = fakeHelper({ answerRelease: true, gate: 2 });
    const blocked: Array<string | null> = [];
    const started = await startScreenControlHelper({
      path: "/helper",
      onBlocked: (value) => blocked.push(value),
      onExit: () => {},
      spawn: () => helper.child as never,
    });
    expect(started.kind).toBe("ok");
    expect(helper.lines).toContainEqual({ t: "config", gate: 2 });
    // A gate-2 helper never drops typing itself: anything but a lock is read as nothing blocking.
    for (const value of ["browser", "secure_input", "system_prompt", "locked", null])
      helper.child.stdout.write(`${JSON.stringify({ t: "gate", blocked: value })}\n`);
    await vi.waitFor(() => expect(blocked).toEqual([null, null, null, "locked", null]));
    if (started.kind === "ok") started.link.stop();
  });

  it("passes on an older helper's own typing blocks, so a dropped key is explained", async () => {
    // A mixed install: this host with a helper from before D-17, which still drops keys itself.
    const helper = fakeHelper({ answerRelease: true });
    const blocked: Array<string | null> = [];
    const started = await startScreenControlHelper({
      path: "/helper",
      onBlocked: (value) => blocked.push(value),
      onExit: () => {},
      spawn: () => helper.child as never,
    });
    expect(started.kind).toBe("ok");
    for (const value of ["browser", "secure_input", "system_prompt", "locked", "other", null])
      helper.child.stdout.write(`${JSON.stringify({ t: "gate", blocked: value })}\n`);
    await vi.waitFor(() =>
      expect(blocked).toEqual(["browser", "secure_input", "system_prompt", "locked", null, null]),
    );
    if (started.kind === "ok") started.link.stop();
  });

  it("writes an empty input command: the helper drops an edge push's remaining moves on it", async () => {
    const helper = fakeHelper({ answerRelease: true, gate: 2 });
    const started = await startScreenControlHelper({
      path: "/helper",
      onBlocked: () => {},
      onExit: () => {},
      spawn: () => helper.child as never,
    });
    expect(started.kind).toBe("ok");
    if (started.kind !== "ok") return;
    started.link.post([{ t: "move", x: 10, y: 20, push: true }]);
    started.link.post([]);
    await new Promise((done) => setImmediate(done));
    expect(helper.lines.filter((line) => line.t === "input")).toEqual([
      { t: "input", events: [{ t: "move", x: 10, y: 20, push: true }] },
      { t: "input", events: [] },
    ]);
    started.link.stop();
  });

  it("writes keepPressed on a Command key-up to the helper's stdin (held_keys)", async () => {
    const helper = fakeHelper({ answerRelease: true, gate: 2 });
    const started = await startScreenControlHelper({
      path: "/helper",
      onBlocked: () => {},
      onExit: () => {},
      spawn: () => helper.child as never,
    });
    expect(started.kind).toBe("ok");
    if (started.kind !== "ok") return;
    started.link.post([{ t: "key", code: "MetaLeft", down: false, keepPressed: true }]);
    await new Promise((done) => setImmediate(done));
    expect(helper.lines.filter((line) => line.t === "input")).toEqual([
      { t: "input", events: [{ t: "key", code: "MetaLeft", down: false, keepPressed: true }] },
    ]);
    started.link.stop();
  });

  it("writes a keep line for a ping, which leaves an edge push alone", async () => {
    const helper = fakeHelper({ answerRelease: true, gate: 2 });
    const started = await startScreenControlHelper({
      path: "/helper",
      onBlocked: () => {},
      onExit: () => {},
      spawn: () => helper.child as never,
    });
    expect(started.kind).toBe("ok");
    if (started.kind !== "ok") return;
    started.link.keep?.();
    await new Promise((done) => setImmediate(done));
    expect(helper.lines.filter((line) => line.t !== "config")).toEqual([{ t: "keep" }]);
    started.link.stop();
  });

  it("a helper that never let go and had to be killed: a fresh one lets go of what it held", async () => {
    vi.useFakeTimers();
    try {
      const helpers: Array<ReturnType<typeof fakeHelper>> = [];
      const spawn = () => {
        const helper = fakeHelper({ answerRelease: helpers.length > 0 });
        helpers.push(helper);
        return helper.child as never;
      };
      const started = await startScreenControlHelper({
        path: "/helper",
        onBlocked: () => {},
        onExit: () => {},
        spawn,
      });
      expect(started.kind).toBe("ok");
      if (started.kind !== "ok") return;
      const release = started.link.release({ keys: ["MetaLeft"], buttons: ["left"] });
      await vi.advanceTimersByTimeAsync(600);
      await release;
      started.link.stop();
      await vi.advanceTimersByTimeAsync(2_100);
      expect(helpers).toHaveLength(2);
      // The session's own helper lets go of only what it pressed: its line is no rescue.
      expect(helpers[0]!.lines).toContainEqual({
        t: "release",
        keys: ["MetaLeft"],
        buttons: ["left"],
      });
      expect(helpers[1]!.lines).toContainEqual({
        t: "release",
        keys: ["MetaLeft"],
        buttons: ["left"],
        rescue: true,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("a killed helper's rescue lets go of every release it never answered, not just the last", async () => {
    vi.useFakeTimers();
    try {
      const helpers: Array<ReturnType<typeof fakeHelper>> = [];
      const spawn = () => {
        const helper = fakeHelper({ answerRelease: helpers.length > 0 });
        helpers.push(helper);
        return helper.child as never;
      };
      const started = await startScreenControlHelper({
        path: "/helper",
        onBlocked: () => {},
        onExit: () => {},
        spawn,
      });
      if (started.kind !== "ok") throw new Error("not started");
      const first = started.link.release({ keys: ["MetaLeft"], buttons: [] });
      await vi.advanceTimersByTimeAsync(600);
      await first;
      const second = started.link.release({ keys: ["KeyA"], buttons: ["left"] });
      await vi.advanceTimersByTimeAsync(600);
      await second;
      started.link.stop();
      await vi.advanceTimersByTimeAsync(2_100);
      expect(helpers).toHaveLength(2);
      expect(helpers[1]!.lines).toContainEqual({
        t: "release",
        keys: ["MetaLeft", "KeyA"],
        buttons: ["left"],
        rescue: true,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("one reply settles only the oldest release; a later unanswered one is still let go of", async () => {
    vi.useFakeTimers();
    try {
      const helpers: Array<ReturnType<typeof fakeHelper>> = [];
      const spawn = () => {
        const helper =
          helpers.length === 0
            ? fakeHelper({ answerRelease: false, answerFirst: 1 })
            : fakeHelper({ answerRelease: true });
        helpers.push(helper);
        return helper.child as never;
      };
      const started = await startScreenControlHelper({
        path: "/helper",
        onBlocked: () => {},
        onExit: () => {},
        spawn,
      });
      if (started.kind !== "ok") throw new Error("not started");
      void started.link.release({ keys: ["MetaLeft"], buttons: [] });
      void started.link.release({ keys: ["KeyA"], buttons: [] });
      await vi.advanceTimersByTimeAsync(600);
      started.link.stop();
      await vi.advanceTimersByTimeAsync(2_100);
      expect(helpers).toHaveLength(2);
      expect(helpers[1]!.lines).toContainEqual({
        t: "release",
        keys: ["KeyA"],
        buttons: [],
        rescue: true,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("a helper that crashes before answering a release: a fresh one lets go, and the session hears", async () => {
    const helpers: Array<ReturnType<typeof fakeHelper>> = [];
    let exits = 0;
    const started = await startScreenControlHelper({
      path: "/helper",
      onBlocked: () => {},
      onExit: () => {
        exits += 1;
      },
      spawn: () => {
        const helper = fakeHelper({ answerRelease: helpers.length > 0 });
        helpers.push(helper);
        return helper.child as never;
      },
    });
    if (started.kind !== "ok") throw new Error("not started");
    void started.link.release({ keys: ["ShiftLeft"], buttons: ["left"] });
    await new Promise<void>((done) => queueMicrotask(done));
    helpers[0]!.child.emit("exit", 1, null);
    await vi.waitFor(() =>
      expect(helpers[1]?.lines).toContainEqual({
        t: "release",
        keys: ["ShiftLeft"],
        buttons: ["left"],
        rescue: true,
      }),
    );
    expect(exits).toBe(1);
  });

  it("a helper that let go and closed normally starts no other", async () => {
    let spawned = 0;
    const started = await startScreenControlHelper({
      path: "/helper",
      onBlocked: () => {},
      onExit: () => {},
      spawn: () => {
        spawned += 1;
        return fakeHelper({ answerRelease: true }).child as never;
      },
    });
    if (started.kind !== "ok") throw new Error("not started");
    await started.link.release({ keys: ["KeyA"], buttons: [] });
    started.link.stop();
    await new Promise<void>((done) => queueMicrotask(done));
    expect(spawned).toBe(1);
  });
});

describe("1519 security review: a release the app counted is never lost with the helper", () => {
  /** Starts a helper that acknowledges lines until `handles` says no, then crashes it. */
  async function crashAfter(
    handles: (command: Record<string, unknown>) => boolean,
    drive: (link: import("./screenControl.logic.ts").ScreenControlLink) => void,
    exit: { code: number | null; signal: string | null } = { code: null, signal: "SIGSEGV" },
  ) {
    const helpers: Array<ReturnType<typeof fakeHelper>> = [];
    const started = await startScreenControlHelper({
      path: "/helper",
      onBlocked: () => {},
      onExit: () => {},
      spawn: () => {
        const helper =
          helpers.length === 0
            ? fakeHelper({ answerRelease: false, gate: 2, text: true, handles })
            : fakeHelper({ answerRelease: true, gate: 2 });
        helpers.push(helper);
        return helper.child as never;
      },
    });
    if (started.kind !== "ok") throw new Error("not started");
    expect(started.link.rescues).toBe(true);
    drive(started.link);
    // The lines and their answers cross real streams.
    await new Promise((resolve) => setTimeout(resolve, 10));
    helpers[0]!.child.emit("exit", exit.code, exit.signal);
    await new Promise((resolve) => setTimeout(resolve, 10));
    return helpers;
  }
  const rescueOf = (helpers: Array<ReturnType<typeof fakeHelper>>) =>
    helpers[1]?.lines.find((line) => line.t === "release" && line.rescue === true);

  it("a key: down handled, up written, helper gone before the up: a fresh helper lets go of it", async () => {
    const helpers = await crashAfter(
      (command) => !(command.events as Array<{ down?: boolean }>).some((e) => e.down === false),
      (link) => {
        link.post([{ t: "key", code: "KeyA", down: true }]);
        link.post([{ t: "key", code: "KeyA", down: false }]);
      },
    );
    expect(helpers[0]!.lines.filter((line) => line.t === "input").map((line) => line.a)).toEqual([
      1, 2,
    ]);
    expect(rescueOf(helpers)).toEqual({ t: "release", keys: ["KeyA"], buttons: [], rescue: true });
  });

  it("a mouse button: down handled, up written, helper gone before the up: let go", async () => {
    const helpers = await crashAfter(
      (command) => !(command.events as Array<{ down?: boolean }>).some((e) => e.down === false),
      (link) => {
        link.post([{ t: "button", button: "left", down: true, x: 5, y: 5 }]);
        link.post([{ t: "button", button: "left", down: false, x: 9, y: 9 }]);
      },
    );
    expect(rescueOf(helpers)).toEqual({ t: "release", keys: [], buttons: ["left"], rescue: true });
  });

  it("a shortcut action: helper gone before it was handled: every key of its chord is let go", async () => {
    const helpers = await crashAfter(
      (command) => command.t !== "action",
      (link) => link.action({ name: "spotlight" }),
    );
    expect(rescueOf(helpers)).toEqual({
      t: "release",
      keys: ["MetaLeft", "Space"],
      buttons: [],
      rescue: true,
    });
  });

  it("a typed character not yet handled: its key is let go; a whole press handled is not", async () => {
    const helpers = await crashAfter(
      (command) => !(command.events as Array<{ t: string }>).some((e) => e.t === "text"),
      (link) => {
        link.post([
          { t: "key", code: "KeyB", down: true },
          { t: "key", code: "KeyB", down: false },
        ]);
        link.post([{ t: "text", text: "é" }]);
      },
    );
    expect(rescueOf(helpers)).toEqual({ t: "release", keys: ["KeyA"], buttons: [], rescue: true });
  });

  it("everything handled and up: no fresh helper", async () => {
    const helpers = await crashAfter(
      () => true,
      (link) => {
        link.post([{ t: "key", code: "KeyA", down: true }]);
        link.post([{ t: "key", code: "KeyA", down: false }]);
      },
    );
    expect(helpers).toHaveLength(1);
  });

  it("a clean exit (the helper's own finish, which let go first) starts no rescue", async () => {
    const helpers = await crashAfter(
      () => false,
      (link) => link.post([{ t: "key", code: "KeyA", down: true }]),
      { code: 0, signal: null },
    );
    expect(helpers).toHaveLength(1);
  });

  it("an older helper (no ack on its ready line) gets no numbered lines and no rescue of input", async () => {
    const helper = fakeHelper({ answerRelease: true, gate: 2 });
    const started = await startScreenControlHelper({
      path: "/helper",
      onBlocked: () => {},
      onExit: () => {},
      spawn: () => helper.child as never,
    });
    if (started.kind !== "ok") throw new Error("not started");
    expect(started.link.rescues).toBe(false);
    started.link.post([{ t: "key", code: "KeyA", down: true }]);
    await vi.waitFor(() =>
      expect(helper.lines).toContainEqual({
        t: "input",
        events: [{ t: "key", code: "KeyA", down: true }],
      }),
    );
  });
});

describe("1519 security review: Stop cuts the helper's input off out of band", () => {
  it("SIGTERM goes at once, before any queued line is answered, and stop resolves on exit", async () => {
    const signals: Array<string> = [];
    const helper = fakeHelper({ answerRelease: false, gate: 2 });
    helper.child.kill = (signal: string) => {
      signals.push(signal);
      if (signal === "SIGTERM") queueMicrotask(() => helper.child.emit("exit", 0, null));
      return true;
    };
    const started = await startScreenControlHelper({
      path: "/helper",
      onBlocked: () => {},
      onExit: () => {},
      spawn: () => helper.child as never,
    });
    if (started.kind !== "ok") throw new Error("not started");
    started.link.post([{ t: "key", code: "KeyA", down: true }]);
    let exited = false;
    const stopping = started.link.stop().then(() => {
      exited = true;
    });
    // Not after a wait: in the same turn as Stop.
    expect(signals).toEqual(["SIGTERM"]);
    expect(exited).toBe(false);
    await stopping;
    expect(exited).toBe(true);
  });

  it("stop resolves only on a real exit, never on a timer (round 3)", async () => {
    vi.useFakeTimers();
    try {
      const helper = fakeHelper({ answerRelease: false, gate: 2 });
      const signals: Array<string> = [];
      helper.child.kill = (signal: string) => {
        signals.push(signal);
        return true;
      };
      const started = startScreenControlHelper({
        path: "/helper",
        onBlocked: () => {},
        onExit: () => {},
        spawn: () => helper.child as never,
      });
      await vi.advanceTimersByTimeAsync(0);
      const link = await started;
      if (link.kind !== "ok") throw new Error("not started");
      let done = false;
      void link.link.stop().then(() => {
        done = true;
      });
      await vi.advanceTimersByTimeAsync(10_000);
      expect(signals).toEqual(["SIGTERM", "SIGKILL"]);
      expect(done).toBe(false);
      helper.child.emit("exit", null, "SIGKILL");
      await vi.advanceTimersByTimeAsync(0);
      expect(done).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("1519 security review round 2: a rescue the helper reads whole", () => {
  it("more keys than one line carries go in more lines, buttons in the first", () => {
    const keys = Array.from({ length: RESCUE_BATCH + 1 }, (_, index) => `Key${index}`);
    expect(rescueBatches({ keys, buttons: ["left"] })).toEqual([
      { keys: keys.slice(0, RESCUE_BATCH), buttons: ["left"] },
      { keys: keys.slice(RESCUE_BATCH), buttons: [] },
    ]);
    expect(rescueBatches({ keys: [], buttons: ["left"] })).toEqual([
      { keys: [], buttons: ["left"] },
    ]);
  });

  it("a fresh helper is sent every batch, each answered, before it is stopped", async () => {
    const helper = fakeHelper({ answerRelease: true, gate: 2 });
    const keys = Array.from({ length: 65 }, (_, index) => `Key${index}`);
    await releaseWithFreshHelper("/helper", { keys, buttons: [] }, () => helper.child as never);
    const releases = helper.lines.filter((line) => line.t === "release");
    expect(releases.map((line) => (line.keys as Array<string>).length)).toEqual([64, 1]);
    expect(releases.every((line) => line.rescue === true)).toBe(true);
  });
});

describe("1519 security review round 3: a stop covers the rescue, and a rescue says whether it was answered", () => {
  it("after an abnormal exit, stop resolves only once the fresh helper let go and exited", async () => {
    const helpers: Array<ReturnType<typeof fakeHelper>> = [];
    let releaseRescue: () => void = () => {};
    const rescueAnswer = new Promise<void>((resolve) => {
      releaseRescue = resolve;
    });
    const started = await startScreenControlHelper({
      path: "/helper",
      onBlocked: () => {},
      onExit: () => {},
      spawn: () => {
        const helper =
          helpers.length === 0
            ? fakeHelper({ answerRelease: false, gate: 2, handles: () => true })
            : fakeHelper({ answerRelease: false, gate: 2 });
        if (helpers.length > 0)
          helper.child.stdin.on("data", () => {
            void rescueAnswer.then(() => {
              helper.child.stdout.write(`${JSON.stringify({ t: "released" })}\n`);
            });
          });
        if (helpers.length > 0)
          helper.child.kill = (signal: string) => {
            if (signal === "SIGTERM") queueMicrotask(() => helper.child.emit("exit", 0, null));
            return true;
          };
        helpers.push(helper);
        return helper.child as never;
      },
    });
    if (started.kind !== "ok") throw new Error("not started");
    started.link.post([{ t: "key", code: "KeyA", down: true }]);
    await new Promise((resolve) => setTimeout(resolve, 10));
    helpers[0]!.child.emit("exit", null, "SIGSEGV");
    let done = false;
    void started.link.stop().then(() => {
      done = true;
    });
    await vi.waitFor(() => expect(helpers).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(done).toBe(false);
    releaseRescue();
    await vi.waitFor(() => expect(done).toBe(true));
  });

  it("a rescue whose release goes unanswered says so, after the longer wait", async () => {
    vi.useFakeTimers();
    try {
      const helper = fakeHelper({ answerRelease: false, gate: 2 });
      const result = releaseWithFreshHelper(
        "/helper",
        { keys: ["KeyA"], buttons: [] },
        () => helper.child as never,
      );
      await vi.advanceTimersByTimeAsync(2_900);
      expect(helper.lines.filter((line) => line.t === "release")).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1_200);
      await expect(result).resolves.toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("1519 security review round 3: a helper that never came up is waited on", () => {
  /** A spawned helper that says nothing until told to, and exits only when the test says so. */
  const silentHelper = () => {
    const helper = fakeHelper({ answerRelease: false, gate: 2, silent: true });
    const signals: Array<string> = [];
    helper.child.kill = (signal: string) => {
      signals.push(signal);
      return true;
    };
    return { helper, signals };
  };

  it("no ready line in time: unavailable, with an exit wait that settles only on a real exit", async () => {
    vi.useFakeTimers();
    try {
      const { helper, signals } = silentHelper();
      const started = startScreenControlHelper({
        path: "/helper",
        onBlocked: () => {},
        onExit: () => {},
        spawn: () => helper.child as never,
      });
      await vi.advanceTimersByTimeAsync(3_000);
      const result = await started;
      expect(result.kind).toBe("unavailable");
      if (result.kind === "ok" || result.exited === undefined) throw new Error("no exit wait");
      let gone = false;
      void result.exited.then(() => {
        gone = true;
      });
      await vi.advanceTimersByTimeAsync(10_000);
      expect(signals).toEqual(["SIGTERM", "SIGKILL"]);
      expect(gone).toBe(false);
      helper.child.emit("exit", null, "SIGKILL");
      await vi.advanceTimersByTimeAsync(0);
      expect(gone).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("an untrusted ready line: no_permission, with the same exit wait", async () => {
    const { helper } = silentHelper();
    const started = startScreenControlHelper({
      path: "/helper",
      onBlocked: () => {},
      onExit: () => {},
      spawn: () => helper.child as never,
    });
    helper.child.stdout.write(`${JSON.stringify({ t: "ready", trusted: false })}\n`);
    const result = await started;
    expect(result.kind).toBe("no_permission");
    if (result.kind === "ok" || result.exited === undefined) throw new Error("no exit wait");
    let gone = false;
    void result.exited.then(() => {
      gone = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(gone).toBe(false);
    helper.child.emit("exit", 0, null);
    await result.exited;
  });
});
