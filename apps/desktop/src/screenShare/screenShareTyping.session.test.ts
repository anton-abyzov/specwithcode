// @effect-diagnostics nodeBuiltinImport:off -- A fake helper process needs plain streams.
// @effect-diagnostics globalTimers:off -- The helper adapter reads its process on real streams.
import * as NodeEvents from "node:events";
import * as NodeStream from "node:stream";

import {
  SCREEN_SHARE_FEATURES,
  SCREEN_SHARE_INPUT_PER_SECOND,
  SCREEN_SHARE_RECORD,
} from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import { startScreenControlHelper } from "./ScreenControlHelper.ts";
import { live, makeDevice, rig, SID, type Rig } from "./screenShareSession.testkit.ts";

/** A live view whose person at the machine then allowed control for good. */
async function controlling(r: Rig) {
  const viewer = await live(r, await makeDevice());
  await viewer.tell(SCREEN_SHARE_RECORD.controlRequest, {});
  await r.sessions.answerPrompt(SID, "always");
  await viewer.drain();
  return viewer;
}

const hello = [{ t: "text", text: "hello" }];
const record = (run: number, seq: number, events: ReadonlyArray<unknown> = hello) => ({
  displayId: "1",
  events,
  typing: { run, seq },
});

describe("Type text on the machine (1519 text)", () => {
  it("gives each record to the helper with a number, and tells the viewer what the helper said", async () => {
    const r = rig({ control: true });
    const viewer = await controlling(r);
    await viewer.tell(SCREEN_SHARE_RECORD.input, record(1, 0));
    await viewer.tell(SCREEN_SHARE_RECORD.input, record(1, 1));
    expect(r.control.posted.slice(-2)).toEqual([hello, hello]);
    expect(r.control.typedIds).toHaveLength(2);
    r.control.onInputDone?.(r.control.typedIds[0]!, true);
    r.control.onInputDone?.(r.control.typedIds[1]!, false);
    // A number the helper was never given here is not passed on.
    r.control.onInputDone?.(999, true);
    await viewer.drain();
    expect(viewer.typed).toEqual([
      { run: 1, seq: 0, ok: true },
      { run: 1, seq: 1, ok: false },
    ]);
    // The helper refused one: the run types nothing more.
    await viewer.tell(SCREEN_SHARE_RECORD.input, record(1, 2));
    expect(viewer.typed.at(-1)).toEqual({ run: 1, seq: 2, ok: false, posted: 0 });
    expect(r.control.typedIds).toHaveLength(2);
  });

  it("refuses a record past the input rate out loud, and nothing more of its run goes", async () => {
    const r = rig({ control: true });
    const viewer = await controlling(r);
    for (let index = 0; index < SCREEN_SHARE_INPUT_PER_SECOND; index += 1)
      await viewer.tell(SCREEN_SHARE_RECORD.input, { displayId: "1", events: [] });
    await viewer.tell(SCREEN_SHARE_RECORD.input, record(1, 0));
    expect(viewer.typed).toEqual([{ run: 1, seq: 0, ok: false, posted: 0 }]);
    expect(r.control.typedIds).toEqual([]);
    await r.advance(1_000);
    // In the rate again, but the run stopped: its next record is refused too.
    await viewer.tell(SCREEN_SHARE_RECORD.input, record(1, 1));
    expect(viewer.typed.at(-1)).toEqual({ run: 1, seq: 1, ok: false, posted: 0 });
    // A new run types.
    await viewer.tell(SCREEN_SHARE_RECORD.input, record(2, 0));
    expect(r.control.typedIds).toHaveLength(1);
    expect(r.closes).toEqual([]);
  });

  it("types nothing more of a run once the helper saw the Mac locked, even after the unlock", async () => {
    const r = rig({ control: true });
    const viewer = await controlling(r);
    await viewer.tell(SCREEN_SHARE_RECORD.input, record(1, 0));
    r.control.onBlocked?.("locked");
    await viewer.tell(SCREEN_SHARE_RECORD.input, record(1, 1));
    r.control.onBlocked?.(null);
    await viewer.tell(SCREEN_SHARE_RECORD.input, record(1, 2));
    expect(r.control.typedIds).toHaveLength(1);
    expect(viewer.typed).toEqual([
      { run: 1, seq: 1, ok: false, posted: 0 },
      { run: 1, seq: 2, ok: false, posted: 0 },
    ]);
    await viewer.tell(SCREEN_SHARE_RECORD.input, record(2, 0));
    expect(r.control.typedIds).toHaveLength(2);
  });

  it("never tells a record that waited through a lock as typed, and has the helper drop it", async () => {
    for (const lock of ["helper", "picture"] as const) {
      const r = rig({ control: true });
      const viewer = await controlling(r);
      await viewer.tell(SCREEN_SHARE_RECORD.input, record(1, 0));
      if (lock === "helper") {
        r.control.onBlocked?.("locked");
        r.control.onBlocked?.(null);
      } else {
        r.state.grabs.push({ kind: "locked" });
        await r.advance(400);
      }
      expect(r.control.typingStops, lock).toBe(1);
      // The helper answers it typed anyway (it posted before it saw the lock): the viewer hears
      // it was not typed whole, with how much was posted, and the run is over.
      r.control.onInputDone?.(r.control.typedIds[0]!, true, 1);
      await viewer.drain();
      expect(viewer.typed, lock).toEqual([{ run: 1, seq: 0, ok: false, posted: 1 }]);
      // Taken back in the helper: refused, nothing posted.
      const s = rig({ control: true });
      const other = await controlling(s);
      await other.tell(SCREEN_SHARE_RECORD.input, record(1, 0));
      s.control.onBlocked?.("locked");
      s.control.onInputDone?.(s.control.typedIds[0]!, false, 0);
      await other.drain();
      expect(other.typed).toEqual([{ run: 1, seq: 0, ok: false, posted: 0 }]);
    }
    // Nothing with the helper when it locks: nothing to drop there.
    const t = rig({ control: true });
    await controlling(t);
    t.control.onBlocked?.("locked");
    expect(t.control.typingStops).toBe(0);
  });

  it("refuses a record out of order, or a run joined in the middle", async () => {
    const r = rig({ control: true });
    const viewer = await controlling(r);
    await viewer.tell(SCREEN_SHARE_RECORD.input, record(3, 1));
    await viewer.tell(SCREEN_SHARE_RECORD.input, record(4, 0));
    await viewer.tell(SCREEN_SHARE_RECORD.input, record(4, 2));
    // An older run, after a newer one began.
    await viewer.tell(SCREEN_SHARE_RECORD.input, record(3, 0));
    expect(viewer.typed.map((each) => each.ok)).toEqual([false, false, false]);
    expect(r.control.typedIds).toHaveLength(1);
  });

  it("ends the session on a Type text record with a key left down, or other input in it", async () => {
    for (const events of [
      [{ t: "key", code: "ShiftLeft", down: true }],
      [
        { t: "key", code: "Enter", down: true },
        { t: "text", text: "a" },
        { t: "key", code: "Enter", down: false },
      ],
      [{ t: "key", code: "Enter", down: false }],
      [{ t: "move", x: 0.5, y: 0.5 }],
      // Only Return and Tab: another key pressed and let go could let go of one held elsewhere.
      [
        { t: "key", code: "KeyA", down: true },
        { t: "key", code: "KeyA", down: false },
      ],
    ]) {
      const r = rig({ control: true });
      const viewer = await controlling(r);
      await viewer.tell(SCREEN_SHARE_RECORD.input, record(1, 0, events));
      expect(r.closes.at(-1)?.reason, JSON.stringify(events)).toBe("protocol_error");
      expect(r.control.typedIds).toEqual([]);
    }
    // Text with Return and Tab, each pressed and let go at once, is what the dialog sends.
    const r = rig({ control: true });
    const viewer = await controlling(r);
    await viewer.tell(
      SCREEN_SHARE_RECORD.input,
      record(1, 0, [
        { t: "text", text: "a" },
        { t: "key", code: "Enter", down: true },
        { t: "key", code: "Enter", down: false },
        { t: "key", code: "Tab", down: true },
        { t: "key", code: "Tab", down: false },
      ]),
    );
    expect(r.control.typedIds).toHaveLength(1);
    expect(r.closes).toEqual([]);
  });

  it("refuses a record whose Return would let go of a Return held by other input", async () => {
    const r = rig({ control: true });
    const viewer = await controlling(r);
    await viewer.tell(SCREEN_SHARE_RECORD.input, {
      displayId: "1",
      events: [{ t: "key", code: "Enter", down: true }],
    });
    const posted = r.control.posted.length;
    await viewer.tell(
      SCREEN_SHARE_RECORD.input,
      record(1, 0, [
        { t: "key", code: "Enter", down: true },
        { t: "key", code: "Enter", down: false },
      ]),
    );
    expect(viewer.typed.at(-1)).toEqual({ run: 1, seq: 0, ok: false, posted: 0 });
    expect(r.control.posted).toHaveLength(posted);
    expect(r.control.typedIds).toEqual([]);
    expect(r.closes).toEqual([]);
  });

  it("ends the session on a typing field a viewer never sends", async () => {
    for (const typing of [{ run: 0, seq: 0 }, { run: 1, seq: -1 }, { run: "1", seq: 0 }, 7]) {
      const r = rig({ control: true });
      const viewer = await controlling(r);
      await viewer.tell(SCREEN_SHARE_RECORD.input, { displayId: "1", events: hello, typing });
      expect(r.closes.at(-1)?.reason, JSON.stringify(typing)).toBe("protocol_error");
    }
  });
});

/** A helper process: its ready line, what it was told, and answers to numbered input. */
const fakeHelper = (text: boolean) => {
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
    for (const line of chunk.split("\n").filter((each) => each !== "")) {
      const command = JSON.parse(line) as Record<string, unknown>;
      lines.push(command);
      if (command.t === "input" && typeof command.k === "number")
        child.stdout.write(`${JSON.stringify({ t: "input_done", k: command.k, ok: true })}\n`);
    }
  });
  child.kill = () => true;
  queueMicrotask(() =>
    child.stdout.write(
      `${JSON.stringify({ t: "ready", trusted: true, gate: 2, actions: true, ...(text ? { text: true } : {}) })}\n`,
    ),
  );
  return { child, lines };
};

/** The machine's session with the real helper adapter and a helper process built with or without text. */
async function withHelper(text: boolean) {
  const helper = fakeHelper(text);
  const r = rig({
    control: true,
    helper: (events) =>
      startScreenControlHelper({ path: "/helper", ...events, spawn: () => helper.child as never }),
  });
  const viewer = await controlling(r);
  // The helper's lines arrive on streams: let them through.
  await new Promise((resolve) => setTimeout(resolve, 10));
  await viewer.drain();
  return { r, viewer, helper };
}

describe("text and the helper that runs (1519 text, mixed builds)", () => {
  it("says text in the controlling state only while a helper that posts text runs", async () => {
    const older = await withHelper(false);
    const state = older.viewer.states.findLast((each) => each.phase === "live");
    // The machine reads text records; whether text goes is the running helper's to say.
    expect(state?.phase === "live" ? state.features : []).toContain(SCREEN_SHARE_FEATURES.text);
    expect(older.viewer.controls.at(-1)).toEqual({ mode: "controlling" });
    // A Type text record to it is refused out loud, and nothing of it reaches the helper.
    await older.viewer.tell(
      SCREEN_SHARE_RECORD.input,
      record(1, 0, [
        ...hello,
        { t: "key", code: "Enter", down: true },
        { t: "key", code: "Enter", down: false },
      ]),
    );
    expect(older.viewer.typed).toEqual([{ run: 1, seq: 0, ok: false, posted: 0 }]);
    expect(older.helper.lines.filter((line) => line.t === "input")).toEqual([]);

    const newer = await withHelper(true);
    expect(newer.viewer.controls.at(-1)).toEqual({ mode: "controlling", text: true });
    await newer.viewer.tell(SCREEN_SHARE_RECORD.input, record(1, 0));
    await new Promise((resolve) => setTimeout(resolve, 10));
    await newer.viewer.drain();
    expect(newer.helper.lines.filter((line) => line.t === "input")).toEqual([
      { t: "input", events: hello, k: 1 },
    ]);
    expect(newer.viewer.typed).toEqual([{ run: 1, seq: 0, ok: true }]);
  });
});
