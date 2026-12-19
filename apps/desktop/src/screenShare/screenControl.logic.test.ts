// @effect-diagnostics nodeBuiltinImport:off -- The test reads the helper's source to compare key tables.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import {
  SCREEN_SHARE_ACTION_NAMES,
  SCREEN_SHARE_INPUT_MAX_EVENTS,
  SCREEN_SHARE_INPUT_PER_SECOND,
} from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  ACTION_CHORD_KEYS,
  CONTROL_KEY_CODES,
  HelperRescue,
  HeldInput,
  RELOCK_RESCUE_KEYS,
  UNLOCK_RESCUE_KEYS,
  parseHelperLine,
  keysLetGoWithCommand,
  parseInputRecord,
  takeInputTurn,
  toDisplayPoint,
  toHelperEvents,
} from "./screenControl.logic.ts";

const helperSource = NodeFS.readFileSync(
  NodePath.join(import.meta.dirname, "../../../../native/screen-control/main.swift"),
  "utf8",
);

const actionsSource = NodeFS.readFileSync(
  NodePath.join(import.meta.dirname, "../../../../native/screen-control/Actions.swift"),
  "utf8",
);

describe("the gate-3 helper protocol", () => {
  it("reads only known lock replies and never echoes unrecognized data", () => {
    for (const reply of [
      { t: "ready", trusted: true, gate: 3 },
      { t: "gate", blocked: "lock_screen" },
      { t: "unlock", ok: true },
      { t: "unlock", ok: false, reason: "changed" },
      { t: "relocked", ok: false },
      { t: "left_unlocked" },
      { t: "lock_state", screenLocked: true, lockScreen: true },
      { t: "lock_state", screenLocked: null, lockScreen: false },
    ])
      expect(parseHelperLine(JSON.stringify({ ...reply, extra: "ignored" }))).toEqual(reply);
    for (const reason of ["future", "constructor", "__proto__", 7, null])
      expect(parseHelperLine(JSON.stringify({ t: "unlock", ok: false, reason }))).toEqual({
        t: "unlock",
        ok: false,
      });
    for (const malformed of [
      { t: "unlock", ok: true, reason: "changed" },
      { t: "unlock", ok: 1 },
      { t: "relocked", ok: "true" },
      { t: "lock_state", screenLocked: "true", lockScreen: true },
      { t: "lock_state", screenLocked: false },
      { t: "lock_state", lockScreen: false },
    ])
      expect(parseHelperLine(JSON.stringify(malformed))).toBeNull();
  });

  it("tracks unnumbered runs separately until each one is answered", () => {
    const rescue = new HelperRescue();
    const first = rescue.pressing(UNLOCK_RESCUE_KEYS);
    const second = rescue.pressing(RELOCK_RESCUE_KEYS);
    rescue.handled(rescue.release({ keys: ["Enter", "KeyQ"], buttons: [] }));
    expect(rescue.targets().keys).toEqual(
      expect.arrayContaining([
        "Enter",
        "Backspace",
        "AltLeft",
        "ShiftLeft",
        "ControlLeft",
        "MetaLeft",
        "KeyQ",
      ]),
    );
    first.answered();
    expect(rescue.targets().keys).toEqual(ACTION_CHORD_KEYS.lock);
    second.answered();
    expect(rescue.targets().keys).toEqual([]);
  });
});

describe("1519 security review: rescue targets until the helper acknowledges", () => {
  it("knows exactly the shortcut each action presses, as the helper's table lists it", () => {
    const table = actionsSource.slice(
      actionsSource.indexOf("func actionChord"),
      actionsSource.indexOf("func actionApps"),
    );
    const swift = Object.fromEntries(
      [...table.matchAll(/case "([a-z_]+)": return \[([^\]]*)\]/g)].map((match) => [
        match[1],
        [...match[2]!.matchAll(/"([A-Za-z0-9]+)"/g)].map((key) => key[1]),
      ]),
    );
    expect(swift).toEqual(ACTION_CHORD_KEYS);
  });

  it("an up written but not handled is still a target; handled, it is not", () => {
    const rescue = new HelperRescue();
    const down = rescue.input([{ t: "key", code: "KeyA", down: true }]);
    rescue.handled(down);
    const up = rescue.input([{ t: "key", code: "KeyA", down: false }]);
    expect(rescue.targets()).toEqual({ keys: ["KeyA"], buttons: [] });
    rescue.handled(up);
    expect(rescue.targets()).toEqual({ keys: [], buttons: [] });
  });

  it("a key-up line the helper's queue dropped (a later line answered first) stays a target", () => {
    const rescue = new HelperRescue();
    rescue.handled(rescue.input([{ t: "key", code: "KeyA", down: true }]));
    rescue.input([{ t: "key", code: "KeyA", down: false }]);
    rescue.handled(rescue.input([{ t: "key", code: "KeyB", down: true }]));
    expect(rescue.targets()).toEqual({ keys: ["KeyA", "KeyB"], buttons: [] });
  });

  it("an answered release clears what it names", () => {
    const rescue = new HelperRescue();
    rescue.handled(rescue.input([{ t: "button", button: "left", down: true, x: 1, y: 1 }]));
    rescue.handled(rescue.input([{ t: "key", code: "ShiftLeft", down: true }]));
    rescue.handled(rescue.release({ keys: ["ShiftLeft"], buttons: [] }));
    expect(rescue.targets()).toEqual({ keys: [], buttons: ["left"] });
  });
});

describe("screen control rules", () => {
  it("knows exactly the keys the helper can press", () => {
    const table = helperSource.slice(
      helperSource.indexOf("let keyCodes"),
      helperSource.indexOf("let modifierFlags"),
    );
    const swiftKeys = new Set(
      [...table.matchAll(/"([A-Za-z0-9]+)":\s*0x/g)].map((match) => match[1]),
    );
    expect([...swiftKeys].sort()).toEqual([...CONTROL_KEY_CODES].sort());
  });

  it("posts the grave key as virtual key 50 and the ISO key as 10, whatever the layout (1975)", () => {
    expect(helperSource).toMatch(/"Backquote":\s*0x32\b/);
    expect(helperSource).toMatch(/"IntlBackslash":\s*0x0A\b/);
    expect(ACTION_CHORD_KEYS.next_window).toEqual(["MetaLeft", "Backquote"]);
    expect(ACTION_CHORD_KEYS.previous_window).toEqual(["MetaLeft", "ShiftLeft", "Backquote"]);
    expect(ACTION_CHORD_KEYS.app_windows).toEqual(["ControlLeft", "ArrowDown"]);
  });

  it("knows exactly the actions the helper runs (AC-50)", () => {
    const actions = NodeFS.readFileSync(
      NodePath.join(import.meta.dirname, "../../../../native/screen-control/Actions.swift"),
      "utf8",
    );
    const start = actions.indexOf("let actionNames: Set<String> = [");
    const table = actions.slice(start, actions.indexOf("]", start));
    const swiftNames = [...table.matchAll(/"([a-z_]+)"/g)].map((match) => match[1]);
    expect(start).toBeGreaterThan(-1);
    expect([...swiftNames].sort()).toEqual([...SCREEN_SHARE_ACTION_NAMES].sort());
  });

  it("reads trackpad phases, wheel steps and pinch, and keeps their fractions", () => {
    const record = {
      displayId: "1",
      events: [
        { t: "scroll", dx: 0, dy: 1.25, x: 0.5, y: 0.5, phase: "begin" },
        { t: "scroll", dx: -0.5, dy: 7.75, x: 0.5, y: 0.5, phase: "change" },
        { t: "scroll", dx: 0, dy: 0, x: 0.5, y: 0.5, phase: "end" },
        { t: "scroll", dx: 0, dy: -3, x: 0.5, y: 0.5, unit: "line" },
        { t: "zoom", phase: "change", scale: 0.04, x: 0.5, y: 0.5 },
      ],
    };
    expect(parseInputRecord(record)).toEqual(record);
    const bounds = { x: 0, y: 0, width: 1000, height: 500 };
    expect(toHelperEvents(bounds, parseInputRecord(record)!.events)).toEqual([
      { t: "scroll", dx: 0, dy: 1.25, x: 500, y: 250, phase: "begin" },
      { t: "scroll", dx: -0.5, dy: 7.75, x: 500, y: 250, phase: "change" },
      { t: "scroll", dx: 0, dy: 0, x: 500, y: 250, phase: "end" },
      { t: "scroll", dx: 0, dy: -3, x: 500, y: 250, unit: "line" },
      { t: "zoom", phase: "change", scale: 0.04, x: 500, y: 250 },
    ]);
    const bad = [
      { t: "scroll", dx: 0, dy: 1, x: 0, y: 0, phase: "momentum" },
      { t: "scroll", dx: 0, dy: 1, x: 0, y: 0, unit: "page" },
      { t: "scroll", dx: 0, dy: 1.5, x: 0, y: 0, unit: "line" },
      { t: "scroll", dx: 0, dy: 500, x: 0, y: 0, unit: "line" },
      { t: "scroll", dx: 0, dy: 1, x: 0, y: 0, unit: "line", phase: "change" },
      { t: "zoom", phase: "change", scale: 5, x: 0, y: 0 },
      { t: "zoom", phase: "change", scale: Number.NaN, x: 0, y: 0 },
      { t: "zoom", scale: 0.1, x: 0, y: 0 },
    ];
    for (const event of bad)
      expect(parseInputRecord({ displayId: "1", events: [event] })).toBeNull();
  });

  it("reads well-formed input and nothing else", () => {
    const record = {
      displayId: "1",
      events: [
        { t: "move", x: 0.5, y: 0.25 },
        { t: "button", button: "right", down: false, x: 1.02, y: 0 },
        { t: "scroll", dx: 3, dy: -40, x: 0, y: 1 },
        { t: "key", code: "MetaLeft", down: true },
      ],
    };
    expect(parseInputRecord(record)).toEqual(record);
    const bad = [
      { displayId: 1, events: [] },
      { displayId: "1", events: "move" },
      { displayId: "1", events: [{ t: "move", x: 2, y: 0 }] },
      { displayId: "1", events: [{ t: "move", x: Number.NaN, y: 0 }] },
      { displayId: "1", events: [{ t: "button", button: "back", down: true, x: 0, y: 0 }] },
      { displayId: "1", events: [{ t: "scroll", dx: 1e9, dy: 0, x: 0, y: 0 }] },
      { displayId: "1", events: [{ t: "key", code: "Power", down: true }] },
      // 1519 `text`: text is read now, but never with a key code or over its limit.
      { displayId: "1", events: [{ t: "text", text: "hello", code: "KeyH" }] },
      { displayId: "1", events: [{ t: "text", text: "x".repeat(21) }] },
      {
        displayId: "1",
        events: Array.from({ length: SCREEN_SHARE_INPUT_MAX_EVENTS + 1 }, () => ({
          t: "move",
          x: 0,
          y: 0,
        })),
      },
      { displayId: "x".repeat(129), events: [] },
    ];
    for (const each of bad) expect(parseInputRecord(each)).toBeNull();
  });

  it("keeps a record's number only when it is a positive whole number (1519)", () => {
    const events = [{ t: "key", code: "KeyA", down: true }];
    expect(parseInputRecord({ displayId: "1", events, n: 12 })).toEqual({
      displayId: "1",
      events,
      n: 12,
    });
    for (const n of [0, -1, 1.5, "3", Number.MAX_SAFE_INTEGER + 2])
      expect(parseInputRecord({ displayId: "1", events, n })).toEqual({ displayId: "1", events });
  });

  it("reads a bounded number of input records a second", () => {
    const times: Array<number> = [];
    let taken = 0;
    for (let index = 0; index < SCREEN_SHARE_INPUT_PER_SECOND + 10; index += 1)
      if (takeInputTurn(times, 1_000 + index)) taken += 1;
    expect(taken).toBe(SCREEN_SHARE_INPUT_PER_SECOND);
    expect(takeInputTurn(times, 2_000)).toBe(true);
  });

  it("puts a frame fraction on the display, never past its last point", () => {
    const display = { x: 1512, y: -200, width: 2560, height: 1440 };
    expect(toDisplayPoint(display, 0, 0)).toEqual({ x: 1512, y: -200 });
    expect(toDisplayPoint(display, 0.5, 0.5)).toEqual({ x: 2792, y: 520 });
    expect(toDisplayPoint(display, 1.05, -0.05)).toEqual({ x: 4071, y: -200 });
    expect(
      toHelperEvents(display, [
        { t: "key", code: "KeyQ", down: false },
        { t: "scroll", dx: 1, dy: 2, x: 0, y: 0 },
      ]),
    ).toEqual([
      { t: "key", code: "KeyQ", down: false },
      { t: "scroll", dx: 1, dy: 2, x: 1512, y: -200 },
    ]);
  });

  it("maps a Dock push to the chosen display's last global point, even above the main screen", () => {
    const bounds = { x: -400, y: -982, width: 1512, height: 982 };
    const input = parseInputRecord({
      displayId: "2",
      events: [
        { t: "move", x: 0.5, y: 1 },
        { t: "move", x: 0.75, y: 1.05 },
        { t: "button", button: "left", down: true, x: 0.75, y: 1.05 },
      ],
    });
    expect(toHelperEvents(bounds, input!.events)).toEqual([
      { t: "move", x: 356, y: -1 },
      { t: "move", x: 734, y: -1, push: true },
      { t: "button", button: "left", down: true, x: 734, y: -1 },
    ]);
  });

  it("remembers what is held until it is let go or taken", () => {
    const held = new HeldInput();
    held.note([
      { t: "key", code: "ShiftLeft", down: true },
      { t: "key", code: "KeyA", down: true },
      { t: "key", code: "KeyA", down: false },
      { t: "button", button: "left", down: true, x: 0, y: 0 },
    ]);
    expect(held.any).toBe(true);
    expect(held.take()).toEqual({ keys: ["ShiftLeft"], buttons: ["left"] });
    expect(held.any).toBe(false);
    expect(held.take()).toEqual({ keys: [], buttons: [] });
  });

  it("reads keys2: new keys, a repeat and Caps Lock, and nothing else in their place", () => {
    const keys = (events: ReadonlyArray<unknown>) => parseInputRecord({ displayId: "1", events });
    expect(
      keys([
        { t: "key", code: "ContextMenu", down: true },
        { t: "key", code: "KeyA", down: true, repeat: true, caps: true },
        { t: "key", code: "KeyA", down: false, caps: false },
      ])?.events,
    ).toEqual([
      { t: "key", code: "ContextMenu", down: true },
      { t: "key", code: "KeyA", down: true, repeat: true, caps: true },
      { t: "key", code: "KeyA", down: false, caps: false },
    ]);
    expect(keys([{ t: "key", code: "KeyA", down: true, repeat: false }])).toBeNull();
    expect(keys([{ t: "key", code: "KeyA", down: true, caps: "on" }])).toBeNull();
    expect(keys([{ t: "key", code: "MediaPlayPause", down: true }])).toBeNull();
    // A ping: no events, only word that the viewer is still there.
    expect(keys([])).toEqual({ displayId: "1", events: [] });
  });

  it("reads keepPressed only on a Command key-up (held_keys)", () => {
    const keys = (events: ReadonlyArray<unknown>) => parseInputRecord({ displayId: "1", events });
    expect(
      keys([
        { t: "key", code: "MetaLeft", down: false, keepPressed: true },
        { t: "key", code: "MetaRight", down: false, keepPressed: true },
        // Anywhere else it means nothing, and nothing is passed on.
        { t: "key", code: "KeyC", down: false, keepPressed: true },
        { t: "key", code: "MetaLeft", down: true, keepPressed: true },
      ])?.events,
    ).toEqual([
      { t: "key", code: "MetaLeft", down: false, keepPressed: true },
      { t: "key", code: "MetaRight", down: false, keepPressed: true },
      { t: "key", code: "KeyC", down: false },
      { t: "key", code: "MetaLeft", down: true },
    ]);
    expect(keys([{ t: "key", code: "MetaLeft", down: false, keepPressed: false }])).toBeNull();
    expect(keys([{ t: "key", code: "MetaLeft", down: false, keepPressed: "yes" }])).toBeNull();
  });

  it("reads Fn (fn) and holds it like a modifier: letting go of Command keeps it", () => {
    const keys = (events: ReadonlyArray<unknown>) => parseInputRecord({ displayId: "1", events });
    expect(keys([{ t: "key", code: "Fn", down: true }])?.events).toEqual([
      { t: "key", code: "Fn", down: true },
    ]);
    expect(keysLetGoWithCommand("MetaLeft", ["Fn", "KeyE"])).toEqual(["KeyE"]);
  });

  it("lets go of keys pressed with Command when Command is let go (keys2)", () => {
    expect(keysLetGoWithCommand("MetaLeft", ["KeyC", "ShiftLeft", "KeyV"])).toEqual([
      "KeyC",
      "KeyV",
    ]);
    expect(keysLetGoWithCommand("ShiftLeft", ["KeyC"])).toEqual([]);
    const held = new HeldInput();
    held.note([
      { t: "key", code: "MetaLeft", down: true },
      { t: "key", code: "ShiftLeft", down: true },
      { t: "key", code: "KeyC", down: true },
      { t: "key", code: "MetaLeft", down: false },
    ]);
    // C stays a rescue target: the helper lets go of it, but may die before it posts that.
    expect(held.take()).toEqual({ keys: ["ShiftLeft", "KeyC"], buttons: [] });
  });

  it("reads only the helper's own replies", () => {
    expect(parseHelperLine('{"t":"ready","trusted":true}')).toEqual({ t: "ready", trusted: true });
    expect(parseHelperLine('{"t":"ready"}')).toEqual({ t: "ready", trusted: false });
    expect(parseHelperLine('{"t":"ready","trusted":true,"gate":2}')).toEqual({
      t: "ready",
      trusted: true,
      gate: 2,
    });
    expect(parseHelperLine('{"t":"ready","trusted":true,"gate":"2"}')).toEqual({
      t: "ready",
      trusted: true,
    });
    expect(parseHelperLine('{"t":"gate","blocked":null}')).toEqual({ t: "gate", blocked: null });
    expect(parseHelperLine('{"t":"gate","blocked":7}')).toBeNull();
    // 1519: a host before November 30, 2026 named the app holding secure input; that is not read now.
    expect(parseHelperLine('{"t":"gate","blocked":"locked","holder":"Terminal"}')).toEqual({
      t: "gate",
      blocked: "locked",
    });
    expect(parseHelperLine('{"t":"released"}')).toEqual({ t: "released" });
    expect(parseHelperLine("not json")).toBeNull();
  });
});
