import {
  SCREEN_SHARE_CLOSE_ENDED,
  SCREEN_SHARE_ACTION_NAMES,
  SCREEN_SHARE_CLOSE_REFUSED,
  SCREEN_SHARE_NO_PICTURE_MS,
  SCREEN_SHARE_RECORD,
  SCREEN_SHARE_WINDOW_ACTION_NAMES,
  encodeScreenShareFrame,
  type ScreenShareSessionState,
} from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  SCREEN_VIEWER_HEARTBEAT_MS,
  SCREEN_VIEWER_KEY_BUTTONS,
  SCREEN_VIEWER_KEY_MENU,
  isSmallPng,
  screenViewerActionNote,
  screenViewerCanAct,
  screenViewerCanSendAction,
  screenViewerKeyItems,
  screenViewerTextReady,
  formatScreenShareCode,
  initialScreenViewer,
  reduceScreenViewer,
  screenShareCodeDigits,
  screenShareMachineKeyStorageKey,
  screenViewerCanRequestControl,
  screenViewerCanRetry,
  screenViewerControlBlockWords,
  screenViewerControlListName,
  screenViewerShowsControl,
  screenViewerControlWords,
  screenViewerEndOfClose,
  screenViewerEndWords,
  screenViewerPhaseWords,
  screenViewerTimeLeft,
  type ScreenViewerEffect,
  type ScreenViewerEvent,
  type ScreenViewerModel,
  SCREEN_VIEWER_APPS_RETRIES,
  SCREEN_VIEWER_APPS_RETRY_MS,
} from "./screenViewer.logic";

const T0 = 1_000_000;
const CODE = "482913";
const KEY = "machine-key-1";
const encoder = new TextEncoder();
const DISPLAYS = [
  { id: "1", label: "Built-in display", primary: true },
  { id: "2", label: "Studio Display", primary: false },
];
type LiveState = Extract<ScreenShareSessionState, { readonly phase: "live" }>;
const LIVE: LiveState = {
  phase: "live",
  displays: DISPLAYS,
  displayId: "1",
  endsAt: T0 + 7_200_000,
};

/** Runs events through the rules, keeping everything they asked to be done. */
function run(events: ReadonlyArray<ScreenViewerEvent>, from = initialScreenViewer(T0)) {
  let model: ScreenViewerModel = from;
  const effects: Array<ScreenViewerEffect> = [];
  for (const event of events) {
    const step = reduceScreenViewer(model, event);
    model = step.model;
    effects.push(...step.effects);
  }
  return { model, effects };
}

const state = (value: ScreenShareSessionState, now = T0): ScreenViewerEvent => ({
  t: "record",
  type: SCREEN_SHARE_RECORD.state,
  data: encoder.encode(JSON.stringify(value)),
  now,
});
const frame = (seq: number, displayId = "1", now = T0): ScreenViewerEvent => ({
  t: "record",
  type: SCREEN_SHARE_RECORD.frame,
  data: encodeScreenShareFrame(
    { seq, displayId, width: 1920, height: 1080, pointer: { x: 10, y: 20 } },
    new Uint8Array([0xff, 0xd8, seq]),
  ),
  now,
});
const handshake = (pinned: boolean): ScreenViewerEvent => ({
  t: "handshake",
  code: CODE,
  machineKey: KEY,
  pinned,
});
const sent = (effects: ReadonlyArray<ScreenViewerEffect>) =>
  effects.flatMap((effect) => (effect.t === "send" ? [{ type: effect.type, ...effect.body }] : []));
const kinds = (effects: ReadonlyArray<ScreenViewerEffect>) => effects.map((effect) => effect.t);

describe("a device that already holds the machine's key", () => {
  it("goes from asking to live, and saves nothing new", () => {
    const { model, effects } = run([
      handshake(true),
      state({ phase: "waiting_for_approval" }),
      state(LIVE),
    ]);
    expect(model.phase).toMatchObject({ kind: "live", displayId: "1", locked: false });
    expect(kinds(effects)).toEqual(["clear_picture"]);
  });

  it("goes straight to live where it is always allowed", () => {
    expect(run([handshake(true), state(LIVE)]).model.phase.kind).toBe("live");
  });

  it("still types the code when the machine asks for it: the machine decides what a first time is", () => {
    const asked = run([
      handshake(true),
      state({ phase: "waiting_for_approval" }),
      state({ phase: "needs_code", triesLeft: 3 }),
    ]);
    expect(asked.model.phase).toMatchObject({ kind: "needs_code", triesLeft: 3, sent: false });
    const done = run([{ t: "typed_code", text: "482 913" }, state(LIVE)], asked.model);
    expect(sent(done.effects)).toEqual([{ type: SCREEN_SHARE_RECORD.confirmCode, code: CODE }]);
    expect(done.model.phase.kind).toBe("live");
    // The key was already saved here; it is not saved again.
    expect(kinds(done.effects)).not.toContain("save_machine_key");
  });
});

describe("first use", () => {
  const asked = () =>
    run([
      handshake(false),
      state({ phase: "waiting_for_approval" }),
      state({ phase: "needs_code", triesLeft: 3 }),
    ]);

  it("sends the code only once what was typed matches this device's own", () => {
    const wrong = run([{ t: "typed_code", text: "000000" }], asked().model);
    expect(wrong.effects).toEqual([]);
    expect(wrong.model.phase).toMatchObject({ kind: "needs_code", wrong: true, triesHere: 2 });
    expect(wrong.model.codeMatched).toBe(false);

    const right = run([{ t: "typed_code", text: CODE }], wrong.model);
    expect(sent(right.effects)).toEqual([{ type: SCREEN_SHARE_RECORD.confirmCode, code: CODE }]);
    expect(right.model.phase).toMatchObject({ kind: "needs_code", wrong: false, sent: true });
    // Typing again while the machine checks does nothing.
    expect(run([{ t: "typed_code", text: CODE }], right.model).effects).toEqual([]);
  });

  it("saves the machine's key only after the code matched here and the machine went live", () => {
    const typed = run([{ t: "typed_code", text: CODE }], asked().model);
    expect(kinds(typed.effects)).not.toContain("save_machine_key");
    const live = run([state(LIVE)], typed.model);
    expect(live.effects).toContainEqual({ t: "save_machine_key", machineKey: KEY });
    // Once: a later live (another display, an unlock) does not save again.
    const later = run([state({ ...LIVE, displayId: "2" })], live.model);
    expect(kinds(later.effects)).not.toContain("save_machine_key");
  });

  it("gives up after three codes that do not match here, sends none of them and saves no key", () => {
    const { model, effects } = run(
      [
        { t: "typed_code", text: "000000" },
        { t: "typed_code", text: "111111" },
        { t: "typed_code", text: "222222" },
      ],
      asked().model,
    );
    expect(model.phase).toEqual({ kind: "ended", end: { kind: "code_mismatch" } });
    expect(sent(effects)).toEqual([{ type: SCREEN_SHARE_RECORD.end }]);
    expect(kinds(effects)).not.toContain("save_machine_key");
    expect(kinds(effects).at(-1)).toBe("close");
  });

  it("saves no key when the session ends before live, right code or not", () => {
    const typed = run([{ t: "typed_code", text: CODE }], asked().model);
    for (const last of [
      state({ phase: "ended", reason: "wrong_code" }),
      state({ phase: "ended", reason: "prompt_timeout" }),
      { t: "closed", code: 1006, reason: "", opened: true } as const,
      // Asked again after the right code went out: the two ends disagree about the code.
      state({ phase: "needs_code", triesLeft: 2 }),
    ]) {
      const over = run([last, state(LIVE)], typed.model);
      expect(over.model.phase.kind).toBe("ended");
      expect(kinds(over.effects)).not.toContain("save_machine_key");
    }
  });

  it("does not believe live from a machine it has no key for and no code from", () => {
    // No saved key, and the machine skips the code: a stand-in would do exactly this.
    for (const before of [
      [handshake(false)],
      [handshake(false), state({ phase: "waiting_for_approval" })],
      [handshake(false), state({ phase: "needs_code", triesLeft: 3 })],
    ]) {
      const { model, effects } = run([...before, state(LIVE), frame(1)]);
      expect(model.phase).toEqual({ kind: "ended", end: { kind: "handshake" } });
      expect(kinds(effects)).not.toContain("draw");
      expect(kinds(effects)).not.toContain("save_machine_key");
    }
  });
});

describe("frames", () => {
  const live = () => run([handshake(true), state(LIVE)]).model;

  it("accepts no frame before live", () => {
    for (const before of [
      [handshake(true)],
      [handshake(true), state({ phase: "waiting_for_approval" })],
      [handshake(false), state({ phase: "needs_code", triesLeft: 3 })],
    ]) {
      const { model, effects } = run([...before, frame(1)]);
      expect(model.phase).toEqual({ kind: "ended", end: { kind: "handshake" } });
      expect(kinds(effects)).not.toContain("draw");
    }
    // Nor before the handshake finished at all.
    const early = run([frame(1)]);
    expect(early.model.phase.kind).toBe("ended");
    expect(kinds(early.effects)).not.toContain("draw");
  });

  it("draws a frame, then says it was seen", () => {
    const { model, effects } = run([frame(1)], live());
    expect(kinds(effects)).toEqual(["draw", "send"]);
    expect(effects[0]).toMatchObject({ t: "draw", header: { seq: 1, pointer: { x: 10, y: 20 } } });
    expect(sent(effects)).toEqual([{ type: SCREEN_SHARE_RECORD.frameReceived, seq: 1 }]);
    expect(model).toMatchObject({ lastSeq: 1, hasPicture: true });
  });

  it("ends on a frame that is out of order or not a frame", () => {
    const one = run([frame(2)], live()).model;
    expect(run([frame(2)], one).model.phase.kind).toBe("ended");
    expect(run([frame(1)], one).model.phase.kind).toBe("ended");
    const junk: ScreenViewerEvent = {
      t: "record",
      type: SCREEN_SHARE_RECORD.frame,
      data: new Uint8Array([1, 2]),
      now: T0,
    };
    expect(run([junk], live()).model.phase.kind).toBe("ended");
  });

  it("ends on any record that is neither a state nor a frame, and on a state it cannot read", () => {
    for (const type of [SCREEN_SHARE_RECORD.frameReceived, SCREEN_SHARE_RECORD.confirmCode, 99]) {
      const { model, effects } = run(
        [{ t: "record", type, data: encoder.encode("{}"), now: T0 }],
        live(),
      );
      expect(model.phase).toEqual({ kind: "ended", end: { kind: "handshake" } });
      expect(kinds(effects)).toEqual(["clear_picture", "close"]);
    }
    const odd: ScreenViewerEvent = {
      t: "record",
      type: SCREEN_SHARE_RECORD.state,
      data: encoder.encode(JSON.stringify({ phase: "live", code: CODE })),
      now: T0,
    };
    expect(run([odd], live()).model.phase.kind).toBe("ended");
  });

  it("takes the picture down while the machine is locked, and draws nothing until it says live again", () => {
    const locked = run([frame(1), state({ phase: "locked" })], live());
    expect(locked.model.phase).toMatchObject({ kind: "live", locked: true });
    expect(kinds(locked.effects)).toContain("clear_picture");
    expect(locked.model.hasPicture).toBe(false);
    expect(run([frame(2)], locked.model).model.phase.kind).toBe("ended");
    const back = run([state(LIVE), frame(2)], locked.model);
    expect(back.model.phase).toMatchObject({ kind: "live", locked: false });
    expect(kinds(back.effects)).toContain("draw");
  });

  it("asks for another display and clears the picture once the machine switched", () => {
    const asked = run([frame(1), { t: "choose_display", displayId: "2" }], live());
    expect(sent(asked.effects).at(-1)).toEqual({
      type: SCREEN_SHARE_RECORD.showDisplay,
      displayId: "2",
    });
    // A display the machine never listed, or the one already shown, asks for nothing.
    expect(run([{ t: "choose_display", displayId: "9" }], live()).effects).toEqual([]);
    expect(run([{ t: "choose_display", displayId: "1" }], live()).effects).toEqual([]);

    const switched = run([state({ ...LIVE, displayId: "2" })], asked.model);
    expect(switched.model.hasPicture).toBe(false);
    expect(kinds(switched.effects)).toEqual(["clear_picture"]);
    // A late frame of the display just left is confirmed, never drawn.
    const late = run([frame(2, "1")], switched.model);
    expect(kinds(late.effects)).toEqual(["send"]);
    expect(run([frame(2, "2")], switched.model).model.hasPicture).toBe(true);
  });

  it("repeats the last seen frame about every 20 seconds, also before any frame came", () => {
    const quiet = run([{ t: "tick", now: T0 + SCREEN_VIEWER_HEARTBEAT_MS - 1 }], live());
    expect(quiet.effects).toEqual([]);
    const beat = run([{ t: "tick", now: T0 + SCREEN_VIEWER_HEARTBEAT_MS }], live());
    expect(sent(beat.effects)).toEqual([{ type: SCREEN_SHARE_RECORD.frameReceived, seq: 0 }]);

    const seen = run([frame(3, "1", T0 + 1000)], live()).model;
    const again = run(
      [
        { t: "tick", now: T0 + SCREEN_VIEWER_HEARTBEAT_MS },
        { t: "tick", now: T0 + 1000 + SCREEN_VIEWER_HEARTBEAT_MS },
        { t: "tick", now: T0 + 2000 + SCREEN_VIEWER_HEARTBEAT_MS },
      ],
      seen,
    );
    expect(sent(again.effects)).toEqual([{ type: SCREEN_SHARE_RECORD.frameReceived, seq: 3 }]);
  });

  it("says the display may be asleep after 10 seconds live with nothing to show, not for a still screen", () => {
    const waiting = run([{ t: "tick", now: T0 + SCREEN_SHARE_NO_PICTURE_MS }], live());
    expect(waiting.model.phase).toMatchObject({ kind: "live", noPicture: true });
    expect(screenViewerPhaseWords(waiting.model.phase)).toContain("may be asleep");
    expect(run([frame(1)], waiting.model).model.phase).toMatchObject({ noPicture: false });

    // A frame is on screen and nothing changes for a long time: that is a still screen.
    const still = run([frame(1), { t: "tick", now: T0 + 6 * SCREEN_SHARE_NO_PICTURE_MS }], live());
    expect(still.model.phase).toMatchObject({ kind: "live", noPicture: false });
  });
});

describe("ending", () => {
  it("says so sealed when the person ends it, and plainly closes when there is no session yet", () => {
    const live = run([handshake(true), state(LIVE), { t: "end_here" }]);
    expect(sent(live.effects)).toEqual([{ type: SCREEN_SHARE_RECORD.end }]);
    expect(kinds(live.effects).at(-1)).toBe("close");
    expect(live.model.phase).toEqual({ kind: "ended", end: { kind: "ended_here" } });
    expect(kinds(run([{ t: "end_here" }]).effects)).toEqual(["clear_picture", "close"]);
  });

  it("stays ended: nothing that arrives late draws or brings the view back", () => {
    const over = run([handshake(true), state(LIVE), state({ phase: "ended", reason: "denied" })]);
    const late = run(
      [state(LIVE), frame(1), { t: "typed_code", text: CODE }, { t: "tick", now: T0 + 99_000 }],
      over.model,
    );
    expect(late.model).toBe(over.model);
    expect(late.effects).toEqual([]);
  });

  it("reads the refusal from the close, and tells a dropped link from never being let in", () => {
    expect(screenViewerEndOfClose(SCREEN_SHARE_CLOSE_REFUSED, "off", true)).toEqual({
      kind: "reason",
      reason: "off",
    });
    expect(screenViewerEndOfClose(SCREEN_SHARE_CLOSE_ENDED, "time_limit", true)).toEqual({
      kind: "reason",
      reason: "time_limit",
    });
    expect(screenViewerEndOfClose(4401, "", true)).toEqual({ kind: "signed_out" });
    // A reason that is no reason, or a reason on some other code, is not repeated.
    expect(screenViewerEndOfClose(SCREEN_SHARE_CLOSE_REFUSED, "<b>hi</b>", true)).toEqual({
      kind: "connection_lost",
    });
    expect(screenViewerEndOfClose(1000, "off", true)).toEqual({ kind: "connection_lost" });
    expect(screenViewerEndOfClose(1006, "", false)).toEqual({ kind: "not_let_in" });
    const closed = run([
      { t: "closed", code: SCREEN_SHARE_CLOSE_REFUSED, reason: "busy", opened: true },
    ]);
    expect(closed.model.phase).toEqual({ kind: "ended", end: { kind: "reason", reason: "busy" } });
    expect(kinds(closed.effects)).toEqual(["clear_picture"]);
  });

  it("names a changed machine key for what it is, shows nothing and offers no plain retry", () => {
    const { model, effects } = run([{ t: "handshake_failed", failure: "machine_key_changed" }]);
    expect(model.phase).toEqual({ kind: "ended", end: { kind: "machine_key_changed" } });
    expect(kinds(effects)).toEqual(["clear_picture", "close"]);
    const words = screenViewerEndWords({ kind: "machine_key_changed" });
    expect(words.title).toBe("This is not the key {machine} used before");
    expect(words.detail).toContain("different screen sharing key");
    expect(words.detail).toContain("Nothing was shown");
    expect(screenViewerCanRetry({ kind: "machine_key_changed" })).toBe(false);
    // Another machine answering has its own end state and offers no plain retry (1490 AC-15).
    const wrong = run([{ t: "handshake_failed", failure: "wrong_machine" }]);
    expect(wrong.model.phase).toEqual({ kind: "ended", end: { kind: "wrong_machine" } });
    expect(kinds(wrong.effects)).toEqual(["clear_picture", "close"]);
    const wrongWords = screenViewerEndWords({ kind: "wrong_machine" });
    expect(wrongWords.title).toBe("Another machine answered");
    expect(wrongWords.detail).toContain("different machine");
    expect(wrongWords.detail).toContain("Nothing was signed or shown");
    expect(screenViewerCanRetry({ kind: "wrong_machine" })).toBe(false);

    // Any other handshake failure is a plain failure.
    expect(run([{ t: "handshake_failed", failure: "machine_signature" }]).model.phase).toEqual({
      kind: "ended",
      end: { kind: "handshake" },
    });
    expect(run([{ t: "no_device_key" }]).model.phase).toEqual({
      kind: "ended",
      end: { kind: "no_device_key" },
    });
  });
});

describe("words", () => {
  it("formats the code, the time left and the storage key", () => {
    expect(formatScreenShareCode("482913")).toBe("482 913");
    expect(screenShareCodeDigits(" 482-913 7")).toBe("482913");
    expect(screenViewerTimeLeft(T0 + 7_199_000, T0)).toBe("1 h 59 min");
    expect(screenViewerTimeLeft(T0 + 12 * 60_000, T0)).toBe("12 min");
    expect(screenViewerTimeLeft(T0 + 30_000, T0)).toBe("under a minute");
    expect(screenViewerTimeLeft(T0 - 1, T0)).toBe("under a minute");
    expect(screenShareMachineKeyStorageKey("env-1")).toBe(
      "specwithcode:screen-share:machine-key:env-1",
    );
  });
});

/** The records a 1.0.443 machine reads from a viewer (1490 AC-10); any other ends its session. */
const SLICE1_VIEWER_RECORDS = new Set([16, 17, 18, 19]);

describe("version skew with slice 1 (1519)", () => {
  const viewport = {
    t: "viewport",
    viewport: { width: 2560, height: 1680, picture: "auto" },
  } as const;

  it("sends a slice-1 machine nothing it does not read, whatever happens here", () => {
    const { effects } = run([
      viewport,
      handshake(true),
      state({ phase: "waiting_for_approval" }),
      state(LIVE),
      frame(1),
      { t: "viewport", viewport: { width: 1200, height: 800, picture: "low" } },
      { t: "choose_display", displayId: "2" },
      { t: "tick", now: T0 + SCREEN_VIEWER_HEARTBEAT_MS },
      { t: "end_here" },
    ]);
    const types = sent(effects).map((record) => record.type);
    expect(types.length).toBeGreaterThan(0);
    expect(types.every((type) => SLICE1_VIEWER_RECORDS.has(type))).toBe(true);
  });

  it("sends its viewport once the machine announced it, and again only when it changes", () => {
    const announced = { ...LIVE, features: ["viewport"] } as ScreenShareSessionState;
    const { effects, model } = run([
      viewport,
      handshake(true),
      state(announced),
      viewport,
      state(announced),
      { t: "viewport", viewport: { width: 1200, height: 800, picture: "low" } },
    ]);
    expect(sent(effects).filter((record) => record.type === SCREEN_SHARE_RECORD.viewport)).toEqual([
      { type: SCREEN_SHARE_RECORD.viewport, width: 2560, height: 1680, picture: "auto" },
      { type: SCREEN_SHARE_RECORD.viewport, width: 1200, height: 800, picture: "low" },
    ]);
    expect(model.phase).toMatchObject({ kind: "live", features: ["viewport"] });
  });

  it("draws a frame that carries the new stats", () => {
    const withStats: ScreenViewerEvent = {
      t: "record",
      type: SCREEN_SHARE_RECORD.frame,
      data: encodeScreenShareFrame(
        {
          seq: 1,
          displayId: "1",
          width: 2560,
          height: 1655,
          stats: { confirmMs: 140, grabMs: 30, encodeMs: 12, quality: 55 },
        },
        new Uint8Array([0xff, 0xd8, 1]),
      ),
      now: T0,
    };
    const { effects } = run([handshake(true), state(LIVE), withStats]);
    expect(kinds(effects)).toContain("draw");
  });
});

const control = (value: unknown, now = T0): ScreenViewerEvent => ({
  t: "record",
  type: SCREEN_SHARE_RECORD.control,
  data: encoder.encode(JSON.stringify(value)),
  now,
});
const keyA = {
  t: "input",
  displayId: "1",
  events: [{ t: "key", code: "KeyA", down: true }],
} as const;

describe("control (1519)", () => {
  const offered = { ...LIVE, features: ["viewport", "control"] } as ScreenShareSessionState;

  it("never asks a machine that did not offer control, and sends it no input", () => {
    const { effects, model } = run([
      handshake(true),
      state({ ...LIVE, features: ["viewport"] }),
      { t: "request_control" },
      keyA,
      { t: "stop_control" },
    ]);
    expect(screenViewerCanRequestControl(model)).toBe(false);
    expect(sent(effects).map((record) => record.type)).toEqual([]);
    expect(model.control).toEqual({ mode: "viewing", requested: false });
  });

  it("asks once, waits for the machine, and sends input only while controlling", () => {
    const asked = run([handshake(true), state(offered), keyA, { t: "request_control" }]);
    expect(sent(asked.effects)).toEqual([{ type: SCREEN_SHARE_RECORD.controlRequest }]);
    expect(asked.model.control.mode).toBe("requesting");
    const waiting = run([{ t: "request_control" }, control({ mode: "asking" }), keyA], asked.model);
    expect(sent(waiting.effects)).toEqual([]);
    expect(screenViewerControlWords(waiting.model.control)).toContain("to allow control");
    const on = run([control({ mode: "controlling" }), keyA], waiting.model);
    expect(sent(on.effects)).toEqual([
      { type: SCREEN_SHARE_RECORD.input, displayId: "1", events: keyA.events },
    ]);
    const otherDisplay = run([{ ...keyA, displayId: "2" }], on.model);
    expect(sent(otherDisplay.effects)).toEqual([]);
    const stopped = run([{ t: "stop_control" }, keyA], on.model);
    expect(sent(stopped.effects)).toEqual([{ type: SCREEN_SHARE_RECORD.controlEnd }]);
    expect(stopped.model.control.mode).toBe("viewing");
    // A grant that crossed Stop on the way does not bring control back, and the machine hears so.
    const late = run([control({ mode: "controlling" }), keyA], stopped.model);
    expect(late.model.control.mode).toBe("viewing");
    expect(sent(late.effects)).toEqual([{ type: SCREEN_SHARE_RECORD.controlEnd }]);
    expect(run([control({ mode: "asking" })], stopped.model).model.control.mode).toBe("viewing");
  });

  it("sends no input while the machine is locked", () => {
    const on = run([
      handshake(true),
      state(offered),
      { t: "request_control" },
      control({ mode: "controlling" }),
      state({ phase: "locked" }),
      keyA,
    ]);
    expect(sent(on.effects).map((record) => record.type)).toEqual([
      SCREEN_SHARE_RECORD.controlRequest,
    ]);
  });

  it("ends the view on a control record it did not ask for, or one it cannot read", () => {
    expect(
      run([handshake(true), state(offered), control({ mode: "controlling" })]).model.phase,
    ).toMatchObject({ kind: "ended" });
    expect(
      run([handshake(true), state(offered), { t: "request_control" }, control({ mode: "boss" })])
        .model.phase,
    ).toMatchObject({ kind: "ended" });
  });

  it("says why typing is off, and why control ended", () => {
    const on = run([handshake(true), state(offered), { t: "request_control" }]).model;
    const blocked = run([control({ mode: "controlling", blocked: "browser" })], on).model;
    expect(blocked.control).toEqual({ mode: "controlling", requested: true, blocked: "browser" });
    const denied = run([control({ mode: "viewing", reason: "denied" })], on).model;
    expect(screenViewerCanRequestControl(denied)).toBe(true);
    const ended = run([control({ mode: "viewing", reason: "ended" })], on).model;
    expect(ended.control).toEqual({ mode: "viewing", reason: "ended", requested: true });
  });

  it("keeps an older host's secure input holder only with that block (1519)", () => {
    const on = run([handshake(true), state(offered), { t: "request_control" }]).model;
    const held = run(
      [control({ mode: "controlling", blocked: "secure_input", holder: "Terminal" })],
      on,
    ).model;
    expect(held.control).toEqual({
      mode: "controlling",
      requested: true,
      blocked: "secure_input",
      holder: "Terminal",
    });
    expect(screenViewerControlWords(held.control)).toContain("its older Persi");
    // Secure Keyboard Entry in Terminal also turns secure input on: no password field is claimed.
    expect(screenViewerControlWords(held.control)).toContain("macOS secure input is on");
    expect(screenViewerControlWords(held.control)).not.toContain("password field");
    const locked = run([control({ mode: "controlling", blocked: "locked" })], on).model;
    expect(screenViewerControlWords(locked.control)).toBe(
      "{machine} is locked. Unlock it at the machine.",
    );
    const browser = run(
      [control({ mode: "controlling", blocked: "browser", holder: "Terminal" })],
      on,
    ).model;
    expect(browser.control).not.toHaveProperty("holder");
  });

  it("numbers input records for a machine that times them (1519)", () => {
    const on = run([
      handshake(true),
      state(offered),
      { t: "request_control" },
      control({ mode: "controlling" }),
      { ...keyA, n: 3 },
    ]);
    expect(sent(on.effects).at(-1)).toEqual({
      type: SCREEN_SHARE_RECORD.input,
      displayId: "1",
      events: keyA.events,
      n: 3,
    });
  });

  it("sends an empty record while controlling: a ping that keeps a held key held (AC-41)", () => {
    const on = run([
      handshake(true),
      state(offered),
      { t: "request_control" },
      control({ mode: "controlling" }),
      { t: "input", displayId: "1", events: [] },
    ]);
    expect(sent(on.effects).at(-1)).toEqual({
      type: SCREEN_SHARE_RECORD.input,
      displayId: "1",
      events: [],
    });
  });

  it("shows Request control disabled, with why, on a machine that says what blocks it", () => {
    const blocked = {
      ...LIVE,
      features: ["viewport", "control_status", "gestures"],
      controlBlocked: "accessibility",
    } satisfies LiveState;
    const model = run([handshake(true), state(blocked)]).model;
    expect(screenViewerShowsControl(model)).toBe(true);
    expect(screenViewerCanRequestControl(model)).toBe(false);
    expect(screenViewerControlBlockWords(model)).toContain(
      "On {machine}: turn on Persi in System Settings > Privacy & Security > {permission}.",
    );
    // A switch that reads as on while macOS refuses is named, with the step that fixes it.
    expect(screenViewerControlBlockWords(model)).toContain(
      "remove it with the minus button, then add it again with the plus button",
    );
    // Turning it off and on comes first: it is the lighter fix (1519 AC-22).
    const words = screenViewerControlBlockWords(model) ?? "";
    expect(words.indexOf("off and on again")).toBeLessThan(words.indexOf("minus button"));
    // A machine that does not say which macOS it runs gets both names.
    expect(screenViewerControlListName(model)).toBe(
      "Device Control and Data Access (Accessibility on older macOS)",
    );
    // Nothing is sent for a click on a disabled button.
    const asked = run([{ t: "request_control" }], model);
    expect(sent(asked.effects)).toEqual([]);
    const missing = run([state({ ...blocked, controlBlocked: "helper_missing" })], model).model;
    expect(screenViewerControlBlockWords(missing)).toContain("update Persi");
    const unknown = run([state({ ...blocked, controlBlocked: "solar_flare" })], model).model;
    expect(screenViewerControlBlockWords(unknown)).toBe(
      "{machine} cannot be controlled right now.",
    );
  });

  it("names the list as the machine's macOS shows it", () => {
    const blocked = {
      ...LIVE,
      features: ["viewport", "control_status", "gestures"],
      controlBlocked: "accessibility",
    } satisfies LiveState;
    const current = run([handshake(true), state({ ...blocked, controlList: "device_control" })]);
    expect(screenViewerControlListName(current.model)).toBe("Device Control and Data Access");
    const older = run([state({ ...blocked, controlList: "accessibility" })], current.model).model;
    expect(screenViewerControlListName(older)).toBe("Accessibility");
    // Without control_status the field is not read.
    const plain = run(
      [state({ ...LIVE, features: ["viewport"], controlList: "accessibility" })],
      current.model,
    ).model;
    expect(screenViewerControlListName(plain)).toBe(
      "Device Control and Data Access (Accessibility on older macOS)",
    );
  });

  it("turns Request control on as soon as the machine can be controlled, and drops the old reason", () => {
    const blockedButOffered = {
      ...LIVE,
      features: ["viewport", "control", "control_status", "gestures"],
      controlBlocked: "accessibility",
    } satisfies LiveState;
    const asked = run([handshake(true), state(blockedButOffered), { t: "request_control" }]);
    expect(sent(asked.effects)).toEqual([]);
    const refused = run(
      [state({ ...blockedButOffered, controlBlocked: "accessibility" })],
      asked.model,
    ).model;
    const ready = run(
      [state({ ...LIVE, features: ["viewport", "control", "control_status", "gestures"] })],
      { ...refused, control: { mode: "viewing", requested: true, reason: "no_permission" } },
    ).model;
    expect(screenViewerCanRequestControl(ready)).toBe(true);
    expect(screenViewerControlBlockWords(ready)).toBeNull();
    expect(ready.control).toEqual({ mode: "viewing", requested: true });
  });

  it("shows no Request control on a machine that offers no control and says nothing", () => {
    const model = run([handshake(true), state({ ...LIVE, features: ["viewport"] })]).model;
    expect(screenViewerShowsControl(model)).toBe(false);
    // A blocked reason without the feature is not read.
    const stray = run([
      handshake(true),
      state({
        ...LIVE,
        features: ["viewport"],
        controlBlocked: "accessibility",
      } as ScreenShareSessionState),
    ]).model;
    expect(stray.phase).toMatchObject({ controlBlocked: null });
  });
});

const reply = (type: number, value: unknown, now = T0): ScreenViewerEvent => ({
  t: "record",
  type,
  data: encoder.encode(JSON.stringify(value)),
  now,
});

/** A real 32 px PNG, and a PNG header saying 4000 px a side, as base64. */
const ICON_32 =
  "iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAGklEQVR4nO3BAQEAAACCIP+vbkhAAQAAAO8GECAAARlDNO4AAAAASUVORK5CYII=";
const ICON_HUGE =
  "iVBORw0KGgoAAAANSUhEUgAAD6AAAA+gCAYAAADuf+MCAAAACElEQVR4nAMAAAAAAUgGidIAAAAASUVORK5CYII=";

describe("Keys bar and Apps strip (1519 actions)", () => {
  const withActions = {
    ...LIVE,
    features: ["viewport", "control", "keys2", "actions"],
  } as ScreenShareSessionState;
  const controllingWith = (live: ScreenShareSessionState) =>
    run([handshake(true), state(live), { t: "request_control" }, control({ mode: "controlling" })]);

  it("asks the machine for its open apps when control begins, once", () => {
    const on = controllingWith(withActions);
    expect(sent(on.effects).at(-1)).toEqual({ type: SCREEN_SHARE_RECORD.action, name: "apps" });
    expect(screenViewerCanAct(on.model)).toBe(true);
    const again = run([control({ mode: "controlling" })], on.model);
    expect(sent(again.effects)).toEqual([]);
  });

  it("sends a named action only while controlling a machine that reads them", () => {
    const on = controllingWith(withActions);
    const dock = run([{ t: "action", action: { name: "show_dock" } }], on.model);
    expect(sent(dock.effects)).toEqual([{ type: SCREEN_SHARE_RECORD.action, name: "show_dock" }]);
    const old = controllingWith({
      ...LIVE,
      features: ["viewport", "control", "keys2"],
    } as ScreenShareSessionState);
    expect(old.model.actions).toBeUndefined();
    expect(sent(run([{ t: "action", action: { name: "show_dock" } }], old.model).effects)).toEqual(
      [],
    );
    const viewing = run([control({ mode: "viewing" })], on.model);
    expect(viewing.model.actions).toBeUndefined();
    expect(sent(run([{ t: "action", action: { name: "lock" } }], viewing.model).effects)).toEqual(
      [],
    );
    const locked = run([state({ phase: "locked" })], on.model);
    expect(
      sent(run([{ t: "action", action: { name: "spotlight" } }], locked.model).effects),
    ).toEqual([]);
  });

  it("keeps the open apps and their icons, and says when an app did not come forward", () => {
    const on = controllingWith(withActions);
    const apps = run(
      [
        reply(SCREEN_SHARE_RECORD.apps, {
          apps: [
            {
              bundleId: "com.apple.Notes",
              name: "Notes",
              active: true,
              hidden: false,
              icon: ICON_32,
            },
            { bundleId: "com.apple.Safari", name: "Safari", active: false, hidden: false },
          ],
        }),
        // The next list sends no icon again: the one kept is used.
        reply(SCREEN_SHARE_RECORD.apps, {
          apps: [
            { bundleId: "com.apple.Notes", name: "Notes", active: false, hidden: false },
            { bundleId: "com.apple.Safari", name: "Safari", active: true, hidden: false },
          ],
        }),
      ],
      on.model,
    ).model;
    expect(apps.phase.kind).toBe("live");
    expect(apps.actions?.apps.map((app) => [app.name, app.active])).toEqual([
      ["Notes", false],
      ["Safari", true],
    ]);
    expect(apps.actions?.icons).toEqual({ "com.apple.Notes": ICON_32 });
    expect(screenViewerActionNote(apps)).toBeNull();
    const failed = run(
      [
        reply(SCREEN_SHARE_RECORD.actionResult, {
          name: "activate",
          ok: false,
          bundleId: "com.apple.Safari",
        }),
      ],
      apps,
    ).model;
    expect(screenViewerActionNote(failed)).toBe("Safari did not come forward on {machine}.");
    const refused = run(
      [reply(SCREEN_SHARE_RECORD.actionResult, { name: "show_dock", ok: false })],
      apps,
    ).model;
    expect(screenViewerActionNote(refused)).toContain("It may be locked");
  });

  it("keeps icons only of apps open now and only small PNGs, and ends on an oversized list", () => {
    const on = controllingWith(withActions);
    const app = (bundleId: string, icon?: string) => ({
      bundleId,
      name: bundleId,
      active: false,
      hidden: false,
      ...(icon === undefined ? {} : { icon }),
    });
    const first = run(
      [
        reply(SCREEN_SHARE_RECORD.apps, {
          apps: [app("a.one", ICON_32), app("a.huge", ICON_HUGE), app("a.text", "aGVsbG8=")],
        }),
      ],
      on.model,
    ).model;
    expect(first.actions?.icons).toEqual({ "a.one": ICON_32 });
    // An app that quit takes its icon with it.
    const later = run([reply(SCREEN_SHARE_RECORD.apps, { apps: [app("a.two")] })], first).model;
    expect(later.actions?.icons).toEqual({});
    const many = run(
      [
        reply(SCREEN_SHARE_RECORD.apps, {
          apps: Array.from({ length: 41 }, (_, i) => app(`a.n${i}`)),
        }),
      ],
      on.model,
    ).model;
    expect(many.phase.kind === "ended" && many.phase.end.kind).toBe("handshake");
    const longName = run(
      [reply(SCREEN_SHARE_RECORD.apps, { apps: [{ ...app("a.one"), name: "x".repeat(81) }] })],
      on.model,
    ).model;
    expect(longName.phase.kind === "ended" && longName.phase.end.kind).toBe("handshake");
    expect(isSmallPng(ICON_32)).toBe(true);
    expect(isSmallPng(ICON_HUGE)).toBe(false);
    expect(isSmallPng("not base64!")).toBe(false);
  });

  it("shows one row per bundle id, and drops the app list at Stop and any list that crossed it", () => {
    const on = controllingWith(withActions);
    const app = (bundleId: string, icon?: string) => ({
      bundleId,
      name: bundleId,
      active: false,
      hidden: false,
      ...(icon === undefined ? {} : { icon }),
    });
    const twice = run(
      [
        reply(SCREEN_SHARE_RECORD.apps, {
          apps: [app("a.music", ICON_32), app("a.music"), app("a.notes")],
        }),
      ],
      on.model,
    ).model;
    expect(twice.actions?.apps.map((each) => each.bundleId)).toEqual(["a.music", "a.notes"]);
    const stopped = run(
      [{ t: "stop_control" }, reply(SCREEN_SHARE_RECORD.apps, { apps: [app("a.late", ICON_32)] })],
      twice,
    ).model;
    expect(stopped.actions).toBeUndefined();
    expect(stopped.phase.kind).toBe("live");
  });

  it("asks for the open apps again when a lock refused the first ask", () => {
    const on = controllingWith(withActions);
    const refused = run(
      [
        state({ phase: "locked" }),
        reply(SCREEN_SHARE_RECORD.actionResult, { name: "apps", ok: false }),
      ],
      on.model,
    );
    expect(refused.model.actions?.asked).toBe(false);
    const unlocked = run([state(withActions)], refused.model);
    expect(
      sent(unlocked.effects).filter((record) => record.type === SCREEN_SHARE_RECORD.action),
    ).toEqual([{ type: SCREEN_SHARE_RECORD.action, name: "apps" }]);
    // Control that began while locked asks once the machine is unlocked.
    const lockedFirst = run([
      handshake(true),
      state(withActions),
      { t: "request_control" },
      state({ phase: "locked" }),
      control({ mode: "controlling" }),
    ]);
    expect(
      sent(lockedFirst.effects).some((record) => record.type === SCREEN_SHARE_RECORD.action),
    ).toBe(false);
    const thenLive = run([state(withActions)], lockedFirst.model);
    expect(sent(thenLive.effects).at(-1)).toEqual({
      type: SCREEN_SHARE_RECORD.action,
      name: "apps",
    });
  });

  it("tries an expired open-apps ask again a few times while it can act (#1099 round 6)", () => {
    const on = controllingWith(withActions);
    const asks = (effects: ReadonlyArray<ScreenViewerEffect>) =>
      sent(effects).filter((record) => record.type === SCREEN_SHARE_RECORD.action).length;
    const refuse = (now: number) =>
      reply(SCREEN_SHARE_RECORD.actionResult, { name: "apps", ok: false }, now);
    // The first ask expired in the helper's queue: nothing else changes on the machine.
    let model = run([refuse(T0)], on.model).model;
    expect(model.actions?.asked).toBe(false);
    expect(asks(run([{ t: "tick", now: T0 + 1_000 }], model).effects)).toBe(0);
    const retried = run([{ t: "tick", now: T0 + SCREEN_VIEWER_APPS_RETRY_MS }], model);
    expect(asks(retried.effects)).toBe(1);
    expect(retried.model.actions?.asked).toBe(true);
    // Each refusal waits twice as long; after the last retry the ticks stop asking.
    model = retried.model;
    let now = T0 + SCREEN_VIEWER_APPS_RETRY_MS;
    let total = 1;
    for (let round = 2; round <= SCREEN_VIEWER_APPS_RETRIES + 1; round += 1) {
      model = run([refuse(now)], model).model;
      for (let tick = 1; tick <= 40; tick += 1) {
        const step = run([{ t: "tick", now: now + tick * 1_000 }], model);
        total += asks(step.effects);
        model = step.model;
      }
      now += 40_000;
    }
    expect(total).toBe(SCREEN_VIEWER_APPS_RETRIES);
    expect(model.actions?.retryAt).toBeUndefined();
    // A state record still asks once the budget is spent.
    expect(asks(run([state(withActions, now)], model).effects)).toBe(1);
    // While locked a due retry waits; a list ends the refusals.
    const locked = run([refuse(T0), state({ phase: "locked" })], on.model).model;
    expect(asks(run([{ t: "tick", now: T0 + 60_000 }], locked).effects)).toBe(0);
    const listed = run(
      [
        { t: "tick", now: T0 + SCREEN_VIEWER_APPS_RETRY_MS },
        reply(SCREEN_SHARE_RECORD.apps, { apps: [] }),
      ],
      run([refuse(T0)], on.model).model,
    ).model;
    expect(listed.actions?.refusals).toBeUndefined();
    expect(listed.actions?.retryAt).toBeUndefined();
    // The helper reads the Mac locked while the picture is still live: no retry is spent.
    const helperLocked = run(
      [refuse(T0), control({ mode: "controlling", blocked: "locked" })],
      on.model,
    ).model;
    expect(asks(run([{ t: "tick", now: T0 + 60_000 }], helperLocked).effects)).toBe(0);
    expect(helperLocked.actions?.retryAt).toBeDefined();
    // Unlocked again: the control record asks.
    expect(asks(run([control({ mode: "controlling" })], helperLocked).effects)).toBe(1);
  });

  it("ends on an apps record it did not ask for, or one it cannot read", () => {
    const viewing = run([handshake(true), state(withActions)]).model;
    const unasked = run([reply(SCREEN_SHARE_RECORD.apps, { apps: [] })], viewing).model;
    expect(unasked.phase.kind === "ended" && unasked.phase.end.kind).toBe("handshake");
    const on = controllingWith(withActions).model;
    const bad = run([reply(SCREEN_SHARE_RECORD.apps, { apps: [{ bundleId: 7 }] })], on).model;
    expect(bad.phase.kind === "ended" && bad.phase.end.kind).toBe("handshake");
  });

  it("lists every Keys bar and menu action the machine knows", () => {
    for (const item of [...SCREEN_VIEWER_KEY_BUTTONS, ...SCREEN_VIEWER_KEY_MENU])
      expect(SCREEN_SHARE_ACTION_NAMES).toContain(item.name);
  });

  describe("the front app's windows (1975 window_keys)", () => {
    const withWindows = {
      ...LIVE,
      features: ["viewport", "control", "keys2", "actions", "window_keys"],
    } as ScreenShareSessionState;
    const WINDOW_ACTIONS = ["next_window", "previous_window", "app_windows"] as const;

    it("sends each window action to a machine that names window_keys", () => {
      const on = controllingWith(withWindows);
      for (const name of WINDOW_ACTIONS) {
        expect(screenViewerCanSendAction(on.model, name)).toBe(true);
        expect(sent(run([{ t: "action", action: { name } }], on.model).effects)).toEqual([
          { type: SCREEN_SHARE_RECORD.action, name },
        ]);
      }
    });

    it("sends none of them to a machine that does not, and still sends the older actions", () => {
      const old = controllingWith(withActions);
      for (const name of WINDOW_ACTIONS) {
        expect(screenViewerCanSendAction(old.model, name)).toBe(false);
        expect(sent(run([{ t: "action", action: { name } }], old.model).effects)).toEqual([]);
      }
      expect(
        sent(run([{ t: "action", action: { name: "show_dock" } }], old.model).effects),
      ).toEqual([{ type: SCREEN_SHARE_RECORD.action, name: "show_dock" }]);
    });

    it("sends none of them while locked or only viewing", () => {
      const on = controllingWith(withWindows);
      const locked = run([state({ phase: "locked" })], on.model);
      const viewing = run([control({ mode: "viewing" })], on.model);
      for (const model of [locked.model, viewing.model])
        expect(
          sent(run([{ t: "action", action: { name: "next_window" } }], model).effects),
        ).toEqual([]);
    });

    it("offers Next window on the bar and all three in the Keys menu, only with window_keys", () => {
      const on = screenViewerKeyItems(controllingWith(withWindows).model);
      expect(on.buttons.map((button) => button.name)).toEqual([
        "show_dock",
        "mission_control",
        "app_grid",
        "spotlight",
        "show_desktop",
        "next_window",
      ]);
      expect(on.menu.slice(0, 4).map((item) => [item.name, item.label])).toEqual([
        ["previous_app", "Switch app (Command+Tab)"],
        ["next_window", "Next window (Command+`)"],
        ["previous_window", "Previous window (Command+Shift+`)"],
        ["app_windows", "App windows (Control+Down Arrow)"],
      ]);
      const old = screenViewerKeyItems(controllingWith(withActions).model);
      const names = [...old.buttons, ...old.menu].map((item) => item.name as string);
      for (const name of WINDOW_ACTIONS) expect(names).not.toContain(name);
      expect(names).toContain("show_desktop");
      expect(names).toContain("release_keys");
    });

    it("names exactly the window actions the contract lists", () => {
      expect([...SCREEN_SHARE_WINDOW_ACTION_NAMES].sort()).toEqual([...WINDOW_ACTIONS].sort());
      for (const name of SCREEN_SHARE_WINDOW_ACTION_NAMES)
        expect(SCREEN_SHARE_ACTION_NAMES as ReadonlyArray<string>).toContain(name);
    });
  });
});

describe("text and the input source (1519 text)", () => {
  const withText = {
    ...LIVE,
    features: ["viewport", "control", "keys2", "actions", "text"],
  } as ScreenShareSessionState;
  const withoutText = {
    ...LIVE,
    features: ["viewport", "control", "keys2", "actions"],
  } as ScreenShareSessionState;
  // The helper running there posts text exactly when the machine announced it, unless told.
  const controllingWith = (live: ScreenShareSessionState, helperText = true) =>
    run([
      handshake(true),
      state(live),
      { t: "request_control" },
      control({ mode: "controlling", ...(helperText ? { text: true } : {}) }),
    ]);
  const typed = {
    t: "input",
    displayId: "1",
    events: [
      { t: "key", code: "ShiftLeft", down: true },
      { t: "text", text: "Й" },
      { t: "key", code: "ShiftLeft", down: false },
    ],
  } as const;

  it("sends text to a machine that announced it, in order with keys", () => {
    const on = controllingWith(withText);
    expect(sent(run([typed], on.model).effects)).toEqual([
      { type: SCREEN_SHARE_RECORD.input, displayId: "1", events: typed.events },
    ]);
  });

  it("never sends text to an older machine: the keys still go, a record of only text is dropped", () => {
    const on = controllingWith(withoutText);
    expect(sent(run([typed], on.model).effects)).toEqual([
      {
        type: SCREEN_SHARE_RECORD.input,
        displayId: "1",
        events: [typed.events[0], typed.events[2]],
      },
    ]);
    const onlyText = {
      t: "input",
      displayId: "1",
      events: [{ t: "text", text: "hello" }],
    } as const;
    expect(sent(run([onlyText], on.model).effects)).toEqual([]);
    // A ping (no events at all) still goes.
    expect(sent(run([{ t: "input", displayId: "1", events: [] }], on.model).effects)).toHaveLength(
      1,
    );
  });

  it("never sends text while the machine's helper predates it, though the machine reads it", () => {
    const on = controllingWith(withText, false);
    expect(screenViewerTextReady(on.model)).toBe(false);
    expect(sent(run([typed], on.model).effects)).toEqual([
      {
        type: SCREEN_SHARE_RECORD.input,
        displayId: "1",
        events: [typed.events[0], typed.events[2]],
      },
    ]);
    const typing = { ...typed, typing: { run: 1, seq: 0 } } as const;
    expect(sent(run([typing], on.model).effects)).toEqual([]);
    expect(screenViewerTextReady(controllingWith(withText).model)).toBe(true);
  });

  it("sends a Type text record with its place, never while the helper says the Mac is locked", () => {
    const on = controllingWith(withText);
    const typing = { ...typed, typing: { run: 2, seq: 0 } } as const;
    const went = run([typing], on.model);
    expect(sent(went.effects)).toEqual([
      {
        type: SCREEN_SHARE_RECORD.input,
        displayId: "1",
        events: typed.events,
        typing: { run: 2, seq: 0 },
      },
    ]);
    expect(went.model.typingSent).toBe(true);
    const locked = run([control({ mode: "controlling", blocked: "locked", text: true })], on.model);
    expect(sent(run([typing], locked.model).effects)).toEqual([]);
  });

  it("reads the machine's answer only after a Type text record, and ends on one it cannot read", () => {
    const on = controllingWith(withText);
    const unasked = run([reply(SCREEN_SHARE_RECORD.typed, { run: 1, seq: 0, ok: true })], on.model);
    expect(unasked.model.phase.kind === "ended" && unasked.model.phase.end.kind).toBe("handshake");
    const typing = { ...typed, typing: { run: 1, seq: 0 } } as const;
    const after = run([typing], on.model).model;
    const answer = run([reply(SCREEN_SHARE_RECORD.typed, { run: 1, seq: 0, ok: false })], after);
    expect(answer.effects).toEqual([{ t: "typed", typed: { run: 1, seq: 0, ok: false } }]);
    const bad = run([reply(SCREEN_SHARE_RECORD.typed, { run: "1" })], after).model;
    expect(bad.phase.kind === "ended" && bad.phase.end.kind).toBe("handshake");
  });

  it("keeps the input source the machine names, through a block", () => {
    const on = controllingWith(withText);
    const told = run(
      [control({ mode: "controlling", inputSource: { name: "ABC", keys: ["q"] } })],
      on.model,
    );
    expect(told.model.control.inputSource).toEqual({ name: "ABC", keys: ["q"] });
    const locked = run(
      [control({ mode: "controlling", blocked: "locked", inputSource: { name: "ABC" } })],
      told.model,
    );
    expect(locked.model.control).toMatchObject({ blocked: "locked", inputSource: { name: "ABC" } });
  });

  it("ends the view on an input source a machine should never send", () => {
    const on = controllingWith(withText);
    const long = run(
      [control({ mode: "controlling", inputSource: { name: "x".repeat(65) } })],
      on.model,
    );
    expect(long.model.phase.kind).toBe("ended");
  });
});
