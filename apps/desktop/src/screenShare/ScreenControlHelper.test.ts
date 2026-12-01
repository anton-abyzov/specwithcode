// @effect-diagnostics nodeBuiltinImport:off -- A fake child process needs plain streams.
import * as NodeEvents from "node:events";
import * as NodeStream from "node:stream";

import { describe, expect, it, vi } from "vite-plus/test";

import { startScreenControlHelper } from "./ScreenControlHelper.ts";

/** A helper process that answers as the real one does, and records what it was told. */
const fakeHelper = (options: {
  answerRelease: boolean;
  answerFirst?: number;
  gate?: number;
  /** 1519: the ready line says the helper posts `text` events. */
  text?: boolean;
}) => {
  let answered = 0;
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
    child.stdout.write(
      `${JSON.stringify({ t: "ready", trusted: true, ...(options.gate === undefined ? {} : { gate: options.gate }), ...(options.text === true ? { text: true } : {}) })}\n`,
    ),
  );
  return { child, lines };
};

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
