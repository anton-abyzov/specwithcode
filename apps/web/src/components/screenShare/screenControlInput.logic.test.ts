import { SCREEN_SHARE_INPUT_MAX_EVENTS } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  characterOf,
  CONTROL_RECORDS_PER_SECOND,
  ControlInput,
  ControlSendPacer,
  drainControlInput,
  GESTURE_QUIET_MS,
  holdsPress,
  isControlKey,
  pinchScale,
  pictureRect,
  pointerButton,
  pointerFraction,
  wheelKind,
  wheelPixels,
  wheelSteps,
} from "./screenControlInput.logic";

describe("control input on the viewer (1519)", () => {
  it("places the pointer as fractions of the picture", () => {
    const rect = { left: 100, top: 50, width: 800, height: 500 };
    expect(pointerFraction(500, 300, rect)).toEqual({ x: 0.5, y: 0.5 });
    expect(pointerFraction(0, 9_000, rect)).toEqual({ x: -0.05, y: 1.05 });
    expect(pointerFraction(1, 1, { left: 0, top: 0, width: 0, height: 10 })).toBeNull();
  });

  it("maps the painted frame independently of backing scale and the letterbox axis", () => {
    const box = { left: 10.5, top: 15.25, width: 800, height: 600 };
    const wide = pictureRect(box, 3200, 1800);
    expect(wide).toEqual({ ...box, top: 90.25, height: 450 });
    expect(pointerFraction(410.5, 540.25, wide)).toEqual({ x: 0.5, y: 1 });
    expect(pictureRect(box, 900, 1200)).toEqual({ ...box, left: 185.5, width: 450 });
    expect(pointerFraction(1, 1, pictureRect(box, 0, 0))).toBeNull();
  });

  it("names buttons and turns wheel lines and pages into pixels", () => {
    expect([0, 1, 2, 3].map(pointerButton)).toEqual(["left", "middle", "right", null]);
    expect(wheelPixels(3, 1)).toBe(48);
    expect(wheelPixels(-1, 2)).toBe(-800);
    expect(wheelPixels(1e9, 0)).toBe(10_000);
    expect(wheelPixels(Number.NaN, 0)).toBe(0);
  });

  it("sends only keys the machine knows", () => {
    expect(isControlKey("KeyA")).toBe(true);
    expect(isControlKey("MediaPlayPause")).toBe(false);
  });

  it("sends Fn only to a machine that names fn (skew: an older one ends on a key it does not know)", () => {
    expect(isControlKey("Fn")).toBe(false);
    expect(isControlKey("Fn", true)).toBe(false);
    expect(isControlKey("Fn", true, true)).toBe(true);
    const older = new ControlInput({ keys2: true });
    older.key({ code: "Fn", down: true, caps: false });
    older.key({ code: "Fn", down: false, caps: false });
    expect(older.take()).toEqual([]);
    const now = new ControlInput({ keys2: true, fn: true });
    now.key({ code: "Fn", down: true, caps: false });
    now.key({ code: "KeyE", down: true, caps: false });
    now.key({ code: "KeyE", down: false, caps: false });
    now.key({ code: "Fn", down: false, caps: false });
    expect(now.take()).toEqual([
      { t: "key", code: "Fn", down: true, caps: false },
      { t: "key", code: "KeyE", down: true, caps: false },
      { t: "key", code: "KeyE", down: false, caps: false },
      { t: "key", code: "Fn", down: false, caps: false },
    ]);
  });

  it("sends the newer keys, a repeat and Caps Lock only to a keys2 machine", () => {
    expect(isControlKey("ContextMenu")).toBe(false);
    expect(isControlKey("ContextMenu", true)).toBe(true);
    const old = new ControlInput();
    old.key({ code: "ContextMenu", down: true });
    old.key({ code: "KeyA", down: true, caps: true });
    old.key({ code: "KeyA", down: true, repeat: true, caps: true });
    expect(old.take()).toEqual([
      { t: "key", code: "KeyA", down: true },
      { t: "key", code: "KeyA", down: true },
    ]);
    const now = new ControlInput({ keys2: true });
    now.key({ code: "ContextMenu", down: true, caps: false });
    now.key({ code: "KeyA", down: true, caps: true });
    now.key({ code: "KeyA", down: true, repeat: true, caps: true });
    now.key({ code: "KeyA", down: false, repeat: true, caps: true });
    expect(now.take()).toEqual([
      { t: "key", code: "ContextMenu", down: true, caps: false },
      { t: "key", code: "KeyA", down: true, caps: true },
      { t: "key", code: "KeyA", down: true, repeat: true, caps: true },
      { t: "key", code: "KeyA", down: false, caps: true },
    ]);
  });

  it("sends Caps Lock to a keys2 machine as a press and release, never held", () => {
    const input = new ControlInput({ keys2: true });
    // The browser says the lock went on with a keydown, and off with a keyup.
    input.key({ code: "CapsLock", down: true, caps: true });
    input.key({ code: "CapsLock", down: false, caps: false });
    expect(input.take()).toEqual([
      { t: "key", code: "CapsLock", down: true, caps: true },
      { t: "key", code: "CapsLock", down: false, caps: true },
      { t: "key", code: "CapsLock", down: true, caps: false },
      { t: "key", code: "CapsLock", down: false, caps: false },
    ]);
    expect(input.held).toBe(false);
  });

  it("lets go of a key pressed with Command when Command is let go (AC-40)", () => {
    for (const keys2 of [false, true]) {
      const input = new ControlInput({ keys2 });
      input.key({ code: "MetaLeft", down: true });
      input.key({ code: "ShiftLeft", down: true });
      input.key({ code: "KeyC", down: true });
      // macOS gives the page no keyup for C while Command is held.
      input.key({ code: "MetaLeft", down: false });
      expect(input.take()).toEqual([
        { t: "key", code: "MetaLeft", down: true },
        { t: "key", code: "ShiftLeft", down: true },
        { t: "key", code: "KeyC", down: true },
        { t: "key", code: "KeyC", down: false },
        { t: "key", code: "MetaLeft", down: false },
      ]);
      input.releaseAll();
      expect(input.take()).toEqual([{ t: "key", code: "ShiftLeft", down: false }]);
    }
  });

  it("folds moves together, keeps order, and lets go of everything held", () => {
    const input = new ControlInput();
    input.push({ t: "move", x: 0.1, y: 0.1 });
    input.push({ t: "move", x: 0.2, y: 0.2 });
    input.push({ t: "button", button: "left", down: true, x: 0.2, y: 0.2 });
    input.push({ t: "key", code: "ShiftLeft", down: true });
    input.push({ t: "key", code: "KeyZ", down: false });
    input.push({ t: "key", code: "Fn", down: true });
    expect(input.take()).toEqual([
      { t: "move", x: 0.2, y: 0.2 },
      { t: "button", button: "left", down: true, x: 0.2, y: 0.2 },
      { t: "key", code: "ShiftLeft", down: true },
    ]);
    expect(input.held).toBe(true);
    input.releaseAll();
    expect(input.take()).toEqual([
      { t: "key", code: "ShiftLeft", down: false },
      { t: "button", button: "left", down: false, x: 0.2, y: 0.2 },
    ]);
    expect(input.held).toBe(false);
  });

  it("splits a long burst across records", () => {
    const input = new ControlInput();
    for (let index = 0; index < SCREEN_SHARE_INPUT_MAX_EVENTS + 5; index += 1)
      input.push({ t: "scroll", dx: 0, dy: 1, x: 0, y: 0 });
    expect(input.take()).toHaveLength(SCREEN_SHARE_INPUT_MAX_EVENTS);
    expect(input.take()).toHaveLength(5);
  });

  it("tells the record that holds a press when a flush makes several (1519)", () => {
    const input = new ControlInput();
    for (let index = 0; index < SCREEN_SHARE_INPUT_MAX_EVENTS; index += 1)
      input.push({ t: "scroll", dx: 0, dy: 1, x: 0, y: 0 });
    input.push({ t: "key", code: "KeyA", down: true });
    input.push({ t: "key", code: "KeyA", down: false });
    expect(holdsPress(input.take())).toBe(false);
    expect(holdsPress(input.take())).toBe(true);
    expect(holdsPress([{ t: "key", code: "KeyA", down: false }])).toBe(false);
    expect(holdsPress([{ t: "button", button: "left", down: true, x: 0, y: 0 }])).toBe(true);
  });

  it("gives each record the time of its own first press, across a split (1519)", () => {
    const input = new ControlInput();
    input.push({ t: "key", code: "KeyA", down: true }, 1);
    // Not a key the machine takes: dropped, and its time with it.
    input.push({ t: "key", code: "BrowserBack", down: true }, 2);
    for (let index = 0; index < SCREEN_SHARE_INPUT_MAX_EVENTS - 1; index += 1)
      input.push({ t: "scroll", dx: 0, dy: 1, x: 0, y: 0 });
    input.push({ t: "key", code: "KeyB", down: true }, 10);
    input.push({ t: "button", button: "left", down: true, x: 0, y: 0 }, 12);
    input.push({ t: "key", code: "KeyA", down: false }, 13);
    const first = input.takeRecord();
    expect(first.events).toHaveLength(SCREEN_SHARE_INPUT_MAX_EVENTS);
    expect(first.pressedAt).toBe(1);
    expect(input.takeRecord().pressedAt).toBe(10);
    // Only moves and releases: no press time.
    input.push({ t: "move", x: 0.1, y: 0.1 });
    input.push({ t: "key", code: "KeyB", down: false }, 20);
    expect(input.takeRecord().pressedAt).toBeUndefined();
    // A press whose time was not told is sent untimed and moves nothing along.
    input.push({ t: "key", code: "KeyC", down: true });
    input.push({ t: "key", code: "KeyD", down: true }, 30);
    expect(input.takeRecord().pressedAt).toBeUndefined();
  });

  it("sends Option+Tab as Command+Tab, cycling while Option is held (AC-39)", () => {
    const input = new ControlInput({ keys2: true });
    const k = (code: string, down: boolean) => ({ t: "key", code, down });
    input.key({ code: "AltLeft", down: true });
    input.key({ code: "Tab", down: true });
    input.key({ code: "Tab", down: false });
    input.key({ code: "ShiftLeft", down: true });
    input.key({ code: "Tab", down: true });
    input.key({ code: "Tab", down: false });
    input.key({ code: "ShiftLeft", down: false });
    input.key({ code: "AltLeft", down: false });
    expect(input.take()).toEqual([
      k("AltLeft", true),
      k("AltLeft", false),
      k("MetaLeft", true),
      k("Tab", true),
      k("Tab", false),
      k("ShiftLeft", true),
      k("Tab", true),
      k("Tab", false),
      k("ShiftLeft", false),
      k("MetaLeft", false),
    ]);
    expect(input.held).toBe(false);
  });

  it("ignores the physical Command keys while an Option+Tab chord holds Command", () => {
    const k = (code: string, down: boolean) => ({ t: "key", code, down });
    const input = new ControlInput({ keys2: true });
    input.key({ code: "AltLeft", down: true });
    input.key({ code: "Tab", down: true });
    input.key({ code: "Tab", down: false });
    input.take();
    input.key({ code: "MetaLeft", down: true });
    input.key({ code: "MetaLeft", down: false });
    input.key({ code: "MetaRight", down: true });
    // The switcher stays open: the next Tab still goes under the chord's Command.
    input.key({ code: "Tab", down: true });
    input.key({ code: "Tab", down: false });
    expect(input.take()).toEqual([k("Tab", true), k("Tab", false)]);
    // Browser says no Command is down: the chord's own Command is not touched while Option is.
    input.reconcile({ shiftKey: false, ctrlKey: false, altKey: true, metaKey: false });
    expect(input.take()).toEqual([]);
    input.key({ code: "AltLeft", down: false });
    expect(input.take()).toEqual([k("MetaLeft", false)]);
    expect(input.held).toBe(false);
  });

  describe("physical key state from the Mac shortcut capture (1519 follow-up)", () => {
    const k = (code: string, down: boolean, more: { keepPressed?: true } = {}) => ({
      t: "key",
      code,
      down,
      ...more,
    });
    const captured = (heldKeys: boolean, sampling = true) => {
      const input = new ControlInput({ keys2: true, heldKeys });
      input.setCaptured(true, sampling);
      input.key({ code: "MetaLeft", down: true });
      input.key({ code: "KeyC", down: true });
      input.take();
      return input;
    };

    it("keeps C held when Command is let go first and C is still down here", () => {
      const input = captured(true);
      input.key({ code: "MetaLeft", down: false, held: ["KeyC"] });
      expect(input.take()).toEqual([k("MetaLeft", false, { keepPressed: true })]);
      expect(input.held).toBe(true);
      // C's own key-up, later, lets go of it there.
      input.key({ code: "KeyC", down: false });
      expect(input.take()).toEqual([k("KeyC", false)]);
      expect(input.held).toBe(false);
    });

    it("lets go of C with Command when the keyboard says C is up (its key-up was missed)", () => {
      const input = captured(true);
      input.key({ code: "MetaLeft", down: false, held: [] });
      expect(input.take()).toEqual([k("KeyC", false), k("MetaLeft", false, { keepPressed: true })]);
      // The key-up that does come later sends nothing more.
      input.key({ code: "KeyC", down: false });
      expect(input.take()).toEqual([]);
    });

    it("lets go of a key whose key-up the capture missed when the keyboard says it is up", () => {
      const input = new ControlInput({ keys2: true, heldKeys: true });
      input.setCaptured(true);
      input.key({ code: "KeyA", down: true });
      input.key({ code: "KeyB", down: true });
      input.take();
      // The capture's slow look at the keyboard found A up: it sends A's key-up, and only A's.
      input.key({ code: "KeyA", down: false });
      expect(input.take()).toEqual([k("KeyA", false)]);
      expect(input.held).toBe(true);
    });

    it("an older machine (no held_keys) gets no keepPressed, and C goes up with Command as before", () => {
      const input = captured(false);
      input.key({ code: "MetaLeft", down: false, held: ["KeyC"] });
      expect(input.take()).toEqual([k("KeyC", false), k("MetaLeft", false)]);
    });

    it("keys from the browser, or from a helper that read nothing, keep today's rule", () => {
      const browser = new ControlInput({ keys2: true, heldKeys: true });
      browser.key({ code: "MetaLeft", down: true });
      browser.key({ code: "KeyC", down: true });
      browser.take();
      browser.key({ code: "MetaLeft", down: false });
      expect(browser.take()).toEqual([k("KeyC", false), k("MetaLeft", false)]);
      const old = captured(true);
      old.key({ code: "MetaLeft", down: false });
      expect(old.take()).toEqual([k("KeyC", false), k("MetaLeft", false)]);
    });

    const up = { shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, buttons: 0 };

    it("a pointer's flags let go of Command first, and C waits for the capture's Command key-up", () => {
      const input = captured(true);
      // The pointer moved after Command went up here, before the capture's Command key-up came.
      input.reconcile(up);
      expect(input.take()).toEqual([k("MetaLeft", false, { keepPressed: true })]);
      // C is still down here: it stays held there until its own key-up.
      input.key({ code: "MetaLeft", down: false, held: ["KeyC"] });
      expect(input.take()).toEqual([]);
      input.key({ code: "KeyC", down: false });
      expect(input.take()).toEqual([k("KeyC", false)]);
    });

    it("the capture's late Command key-up lets go of C when the keyboard says C is up", () => {
      const input = captured(true);
      input.reconcile(up);
      input.take();
      input.key({ code: "MetaLeft", down: false, held: [] });
      expect(input.take()).toEqual([k("KeyC", false)]);
    });

    it("with two Commands let go here first, the last capture key-up decides C", () => {
      const input = new ControlInput({ keys2: true, heldKeys: true });
      input.setCaptured(true, true);
      for (const code of ["MetaLeft", "MetaRight", "KeyC"]) input.key({ code, down: true });
      input.take();
      input.reconcile(up);
      expect(input.take()).toEqual([
        k("MetaLeft", false),
        k("MetaRight", false, { keepPressed: true }),
      ]);
      // Left went up with C still down; C then went up, and right followed.
      input.key({ code: "MetaLeft", down: false, held: ["KeyC"] });
      expect(input.take()).toEqual([]);
      input.key({ code: "MetaRight", down: false, held: [] });
      expect(input.take()).toEqual([k("KeyC", false)]);
    });

    it("a plain click after Shift went up here is never a Shift-click there", () => {
      const input = captured(true);
      input.key({ code: "MetaLeft", down: false, held: [] });
      input.key({ code: "ShiftLeft", down: true });
      input.take();
      // The click's flags say Shift is up before the capture's Shift key-up came.
      input.reconcile(up, "left");
      input.push({ t: "button", button: "left", down: true, x: 0.5, y: 0.5 });
      expect(input.take()).toEqual([
        k("ShiftLeft", false),
        { t: "button", button: "left", down: true, x: 0.5, y: 0.5 },
      ]);
      // The capture's own Shift key-up, later, sends nothing more.
      input.key({ code: "ShiftLeft", down: false });
      expect(input.take()).toEqual([]);
    });

    it("an older capture helper (no sampling) keeps today's rule: pointer flags let go of all", () => {
      const input = captured(true, false);
      input.reconcile(up);
      expect(input.take()).toEqual([k("KeyC", false), k("MetaLeft", false)]);
      // And a Command key-up with held from it would not keep anything either.
      const again = captured(true, false);
      again.key({ code: "MetaLeft", down: false, held: ["KeyC"] });
      expect(again.take()).toEqual([k("KeyC", false), k("MetaLeft", false)]);
    });

    it("buttons still follow the pointer's flags while keys come from the capture", () => {
      const input = new ControlInput({ keys2: true, heldKeys: true });
      input.setCaptured(true);
      input.push({ t: "button", button: "left", down: true, x: 0.5, y: 0.5 });
      input.take();
      input.reconcile({
        shiftKey: false,
        ctrlKey: false,
        altKey: false,
        metaKey: false,
        buttons: 0,
      });
      expect(input.take()).toEqual([{ t: "button", button: "left", down: false, x: 0.5, y: 0.5 }]);
    });

    it("the first of two Commands let go keeps everything, with no keep", () => {
      const input = captured(true);
      input.key({ code: "MetaRight", down: true });
      input.take();
      input.key({ code: "MetaLeft", down: false, held: [] });
      expect(input.take()).toEqual([k("MetaLeft", false)]);
    });
  });

  it("keeps a physical Command still held when Option ends the chord", () => {
    const k = (code: string, down: boolean) => ({ t: "key", code, down });
    for (const side of ["MetaLeft", "MetaRight"] as const) {
      const input = new ControlInput({ keys2: true });
      input.key({ code: "AltLeft", down: true });
      input.key({ code: "Tab", down: true });
      input.key({ code: "Tab", down: false });
      input.key({ code: side, down: true });
      input.take();
      // Option up with Command still down (the hook reconciles first, then the key).
      const flags = { shiftKey: false, ctrlKey: false, altKey: false, metaKey: true };
      input.reconcile(flags, "AltLeft");
      input.key({ code: "AltLeft", down: false });
      // The chord's Command goes up (that picks the app there), then the held one goes down.
      expect(input.take()).toEqual([k("MetaLeft", false), k(side, true)]);
      // The next shortcut still goes under Command, and that Command's key-up lets go of it.
      input.reconcile(flags, "KeyC");
      input.key({ code: "KeyC", down: true });
      expect(input.take()).toEqual([k("KeyC", true)]);
      input.reconcile(flags, side);
      input.key({ code: side, down: false });
      expect(input.take()).toEqual([k("KeyC", false), k(side, false)]);
      expect(input.held).toBe(false);
    }
  });

  it("lets go of both Options when Option+Tab starts with both held", () => {
    const input = new ControlInput({ keys2: true });
    input.key({ code: "AltLeft", down: true });
    input.key({ code: "AltRight", down: true });
    input.take();
    input.key({ code: "Tab", down: true });
    expect(input.take()).toEqual([
      { t: "key", code: "AltLeft", down: false },
      { t: "key", code: "AltRight", down: false },
      { t: "key", code: "MetaLeft", down: true },
      { t: "key", code: "Tab", down: true },
    ]);
    // Left Option let go first: Command goes up (picks the app), the held Right Option goes down.
    input.key({ code: "Tab", down: false });
    input.take();
    const flags = { shiftKey: false, ctrlKey: false, altKey: true, metaKey: false };
    input.reconcile(flags, "AltLeft");
    input.key({ code: "AltLeft", down: false });
    expect(input.take()).toEqual([
      { t: "key", code: "MetaLeft", down: false },
      { t: "key", code: "AltRight", down: true },
    ]);
    // The next key goes under that Option, and its own key-up lets go of it.
    input.reconcile(flags, "KeyA");
    input.key({ code: "KeyA", down: true });
    input.key({ code: "KeyA", down: false });
    input.key({ code: "AltRight", down: false });
    expect(input.take()).toEqual([
      { t: "key", code: "KeyA", down: true },
      { t: "key", code: "KeyA", down: false },
      { t: "key", code: "AltRight", down: false },
    ]);
    expect(input.held).toBe(false);
  });

  it("starts a second Option+Tab on the Option still held when the other one ended the first", () => {
    const input = new ControlInput({ keys2: true });
    const flags = { shiftKey: false, ctrlKey: false, altKey: true, metaKey: false };
    input.key({ code: "AltLeft", down: true });
    input.key({ code: "AltRight", down: true });
    input.key({ code: "Tab", down: true });
    input.key({ code: "Tab", down: false });
    input.reconcile(flags, "AltLeft");
    input.key({ code: "AltLeft", down: false });
    input.take();
    input.reconcile(flags, "Tab");
    input.key({ code: "Tab", down: true });
    input.key({ code: "Tab", down: false });
    expect(input.take()).toEqual([
      { t: "key", code: "AltRight", down: false },
      { t: "key", code: "MetaLeft", down: true },
      { t: "key", code: "Tab", down: true },
      { t: "key", code: "Tab", down: false },
    ]);
    input.key({ code: "AltRight", down: false });
    expect(input.take()).toEqual([{ t: "key", code: "MetaLeft", down: false }]);
    expect(input.held).toBe(false);
  });

  it("sends one Caps Lock tap for a browser that gives both edges of one press", () => {
    const tap = (input: ControlInput, caps: boolean) => {
      input.key({ code: "CapsLock", down: true, caps });
      input.key({ code: "CapsLock", down: false, caps });
      return input.take().filter((event) => event.t === "key" && event.down).length;
    };
    // Windows or Linux: down and up for each press, only the down is a change.
    const elsewhere = new ControlInput({ keys2: true, capsEachEdge: false });
    expect(tap(elsewhere, true)).toBe(1);
    expect(tap(elsewhere, false)).toBe(1);
    // A Mac gives the down turning it on and the up turning it off: each is one tap there.
    const mac = new ControlInput({ keys2: true });
    mac.key({ code: "CapsLock", down: true, caps: true });
    expect(mac.take().filter((event) => event.t === "key" && event.down)).toHaveLength(1);
    mac.key({ code: "CapsLock", down: false, caps: false });
    expect(mac.take().filter((event) => event.t === "key" && event.down)).toHaveLength(1);
  });

  it("does not keep a Command whose key-up was lost during the chord", () => {
    const input = new ControlInput({ keys2: true });
    input.key({ code: "AltLeft", down: true });
    input.key({ code: "Tab", down: true });
    input.key({ code: "MetaRight", down: true });
    input.take();
    input.reconcile({ shiftKey: false, ctrlKey: false, altKey: true, metaKey: false });
    input.key({ code: "AltLeft", down: false });
    expect(input.take()).toEqual([
      { t: "key", code: "Tab", down: false },
      { t: "key", code: "MetaLeft", down: false },
    ]);
    expect(input.held).toBe(false);
  });

  it("sends Option+Tab as typed while keys come from the Mac shortcut capture", () => {
    const input = new ControlInput({ keys2: true });
    input.setCaptured(true);
    input.key({ code: "AltLeft", down: true });
    input.key({ code: "Tab", down: true });
    expect(input.take().map((event) => event.t === "key" && event.code)).toEqual([
      "AltLeft",
      "Tab",
    ]);
    // Capture off again: the fallback chord is back.
    input.releaseAll();
    input.take();
    input.setCaptured(false);
    input.key({ code: "AltLeft", down: true });
    input.key({ code: "Tab", down: true });
    expect(input.take().map((event) => event.t === "key" && event.code)).toEqual([
      "AltLeft",
      "AltLeft",
      "MetaLeft",
      "Tab",
    ]);
  });

  it("sends Command+` and Command+Shift+` as typed while keys come from the capture (1975)", () => {
    const codes = (input: ControlInput) =>
      input.take().map((event) => event.t === "key" && [event.code, event.down]);
    for (const grave of ["Backquote", "IntlBackslash"]) {
      const input = new ControlInput({ keys2: true, heldKeys: true });
      input.setCaptured(true, true);
      input.key({ code: "MetaLeft", down: true });
      input.key({ code: grave, down: true });
      input.key({ code: grave, down: false });
      // A second press under the same Command moves on to the next window.
      input.key({ code: grave, down: true });
      input.key({ code: grave, down: false });
      input.key({ code: "ShiftLeft", down: true });
      input.key({ code: grave, down: true });
      input.key({ code: grave, down: false });
      input.key({ code: "ShiftLeft", down: false });
      input.key({ code: "MetaLeft", down: false });
      expect(codes(input)).toEqual([
        ["MetaLeft", true],
        [grave, true],
        [grave, false],
        [grave, true],
        [grave, false],
        ["ShiftLeft", true],
        [grave, true],
        [grave, false],
        ["ShiftLeft", false],
        ["MetaLeft", false],
      ]);
    }
  });

  it("keeps Option+` as typed without the capture: it is a dead key there, never a chord (1975)", () => {
    const input = new ControlInput({ keys2: true });
    input.key({ code: "AltLeft", down: true });
    input.key({ code: "Backquote", down: true });
    expect(input.take().map((event) => event.t === "key" && event.code)).toEqual([
      "AltLeft",
      "Backquote",
    ]);
  });

  it("keeps Option+Tab as typed when chords are off, or with Command already held", () => {
    const off = new ControlInput({ chords: false });
    off.key({ code: "AltRight", down: true });
    off.key({ code: "Tab", down: true });
    expect(off.take().map((event) => event.t === "key" && event.code)).toEqual(["AltRight", "Tab"]);
    const withCommand = new ControlInput();
    withCommand.key({ code: "MetaLeft", down: true });
    withCommand.key({ code: "AltLeft", down: true });
    withCommand.key({ code: "Tab", down: true });
    expect(withCommand.take().map((event) => event.t === "key" && event.code)).toEqual([
      "MetaLeft",
      "AltLeft",
      "Tab",
    ]);
  });

  it("lets go of the chord's Command when everything is let go", () => {
    const input = new ControlInput();
    input.key({ code: "AltLeft", down: true });
    input.key({ code: "Tab", down: true });
    input.take();
    input.releaseAll();
    expect(input.take()).toEqual([
      { t: "key", code: "MetaLeft", down: false },
      { t: "key", code: "Tab", down: false },
    ]);
    // A new Option+Tab starts a new chord.
    input.key({ code: "AltLeft", down: true });
    input.key({ code: "Tab", down: true });
    expect(input.take().at(-2)).toEqual({ t: "key", code: "MetaLeft", down: true });
  });

  it("keeps an Option+Tab chord's Command while Option is held, and ends it when Option is up", () => {
    const input = new ControlInput({ keys2: true });
    input.key({ code: "AltLeft", down: true });
    input.key({ code: "Tab", down: true });
    input.key({ code: "Tab", down: false });
    input.take();
    input.reconcile({ shiftKey: false, ctrlKey: false, altKey: true, metaKey: false, buttons: 0 });
    expect(input.take()).toEqual([]);
    input.reconcile({ shiftKey: false, ctrlKey: false, altKey: false, metaKey: false });
    expect(input.take()).toEqual([{ t: "key", code: "MetaLeft", down: false }]);
    expect(input.held).toBe(false);
  });

  it("sends no key-ups on a Command-up it never saw go down", () => {
    const input = new ControlInput({ keys2: true });
    input.key({ code: "KeyA", down: true });
    input.key({ code: "MetaLeft", down: false });
    expect(input.take()).toEqual([{ t: "key", code: "KeyA", down: true }]);
    expect(input.held).toBe(true);
  });

  it("Command's key-up lets go only of keys pressed under it, and only when no Command is left", () => {
    const k = (code: string, down: boolean) => ({ t: "key", code, down });
    const input = new ControlInput({ keys2: true });
    input.key({ code: "KeyA", down: true });
    input.key({ code: "MetaLeft", down: true });
    input.key({ code: "MetaRight", down: true });
    input.key({ code: "KeyA", down: true, repeat: true });
    input.key({ code: "KeyC", down: true });
    input.take();
    // One Command is still down: nothing else is let go.
    input.key({ code: "MetaLeft", down: false });
    expect(input.take()).toEqual([k("MetaLeft", false)]);
    // The last one: C (pressed under Command) goes, A (held before Command) stays.
    input.key({ code: "MetaRight", down: false });
    expect(input.take()).toEqual([k("KeyC", false), k("MetaRight", false)]);
    expect(input.held).toBe(true);
  });

  it("keeps the event's own key or button out of reconciling", () => {
    const none = { shiftKey: false, ctrlKey: false, altKey: false, metaKey: false };
    const input = new ControlInput({ keys2: true });
    input.key({ code: "ShiftLeft", down: true });
    input.push({ t: "button", button: "left", down: true, x: 0.1, y: 0.1 });
    input.take();
    // Shift's own key-up and the left button's own mouse-up stay theirs.
    input.reconcile({ ...none, buttons: 1 }, "ShiftLeft");
    input.reconcile({ ...none, buttons: 0 }, "left");
    input.key({ code: "ShiftLeft", down: false });
    input.push({ t: "button", button: "left", down: false, x: 0.7, y: 0.8 });
    expect(input.take()).toEqual([
      { t: "key", code: "ShiftLeft", down: false },
      { t: "button", button: "left", down: false, x: 0.7, y: 0.8 },
    ]);
  });

  it("lets go of a modifier or button the browser says is up (1519 PR 1098 review)", () => {
    const none = { shiftKey: false, ctrlKey: false, altKey: false, metaKey: false };
    const input = new ControlInput({ keys2: true });
    input.key({ code: "ShiftLeft", down: true });
    input.key({ code: "MetaLeft", down: true });
    input.key({ code: "KeyC", down: true });
    input.push({ t: "button", button: "left", down: true, x: 0.2, y: 0.3 });
    input.take();
    // Still held as the browser sees it: nothing changes.
    input.reconcile({ ...none, shiftKey: true, metaKey: true, buttons: 1 });
    expect(input.take()).toEqual([]);
    // Command's key-up went elsewhere: Command and the key pressed with it go up; the mouse-up was
    // lost too. A key event carries no buttons, so buttons stay as they are until a pointer event.
    input.reconcile({ ...none, shiftKey: true });
    expect(input.take()).toEqual([
      { t: "key", code: "KeyC", down: false },
      { t: "key", code: "MetaLeft", down: false },
    ]);
    input.reconcile({ ...none, shiftKey: true, buttons: 0 });
    expect(input.take()).toEqual([{ t: "button", button: "left", down: false, x: 0.2, y: 0.3 }]);
    input.reconcile(none);
    expect(input.take()).toEqual([{ t: "key", code: "ShiftLeft", down: false }]);
    expect(input.held).toBe(false);
  });

  it("lets go of every button when the picture loses the pointer, keys stay", () => {
    const input = new ControlInput({ keys2: true });
    input.key({ code: "KeyA", down: true });
    input.push({ t: "button", button: "left", down: true, x: 0.3, y: 0.4 });
    input.take();
    input.releaseButtons();
    expect(input.take()).toEqual([{ t: "button", button: "left", down: false, x: 0.3, y: 0.4 }]);
    expect(input.held).toBe(true);
  });

  describe("scrolling and gestures (machine reads gestures)", () => {
    const at = { x: 0.5, y: 0.5 };
    // Chromium on a Mac: a trackpad's wheelDelta is -3 times its delta; a notch is 120.
    const trackpad = (deltaY: number, deltaX = 0) => ({
      deltaX,
      deltaY,
      deltaMode: 0,
      wheelDeltaX: -3 * deltaX,
      wheelDeltaY: -3 * deltaY,
      ctrlKey: false,
    });
    const notch = (steps: number) => ({
      deltaX: 0,
      deltaY: steps * 100,
      deltaMode: 0,
      wheelDeltaX: 0,
      wheelDeltaY: -120 * steps,
      ctrlKey: false,
    });
    const pinch = (deltaY: number) => ({ ...trackpad(deltaY), ctrlKey: true });

    it("tells a trackpad, a notched wheel and a pinch apart", () => {
      expect(wheelKind(trackpad(3.5), false)).toBe("trackpad");
      expect(wheelKind(trackpad(0, -12), false)).toBe("trackpad");
      expect(wheelKind(notch(1), false)).toBe("wheel");
      expect(wheelKind({ ...notch(1), deltaMode: 1, deltaY: 3 }, false)).toBe("wheel");
      expect(wheelKind(pinch(-4), false)).toBe("pinch");
      // Control held down here: Control plus scroll, not a pinch.
      expect(wheelKind(pinch(-4), true)).toBe("trackpad");
      // No legacy fields: taken as a trackpad.
      expect(wheelKind({ deltaX: 0, deltaY: 2, deltaMode: 0, ctrlKey: false }, false)).toBe(
        "trackpad",
      );
    });

    it("sends a trackpad scroll as one gesture with its fractions, folded between sends", () => {
      const input = new ControlInput();
      input.wheel(trackpad(0.4), at, 0, true);
      input.wheel(trackpad(0.35), at, 8, true);
      input.wheel(trackpad(1.25), at, 16, true);
      expect(input.take()).toEqual([{ t: "scroll", dx: 0, dy: 2, ...at, phase: "begin" }]);
      input.wheel(trackpad(-0.5, 0.25), at, 40, true);
      input.wheel(trackpad(-0.5, 0.25), at, 48, true);
      expect(input.take()).toEqual([{ t: "scroll", dx: 0.5, dy: -1, ...at, phase: "change" }]);
      input.tick(48 + 100);
      expect(input.take()).toEqual([]);
      input.tick(48 + GESTURE_QUIET_MS + 1);
      expect(input.take()).toEqual([{ t: "scroll", dx: 0, dy: 0, ...at, phase: "end" }]);
      // The next scroll is a new gesture.
      input.wheel(trackpad(3), at, 400, true);
      expect(input.take()).toEqual([{ t: "scroll", dx: 0, dy: 3, ...at, phase: "begin" }]);
    });

    it("sends a notched wheel as whole steps, and ends a trackpad scroll it interrupts", () => {
      const input = new ControlInput();
      input.wheel(trackpad(5), at, 0, true);
      input.wheel(notch(2), at, 10, true);
      input.wheel(notch(-1), at, 20, true);
      expect(input.take()).toEqual([
        { t: "scroll", dx: 0, dy: 5, ...at, phase: "begin" },
        { t: "scroll", dx: 0, dy: 0, ...at, phase: "end" },
        { t: "scroll", dx: 0, dy: 2, ...at, unit: "line" },
        { t: "scroll", dx: 0, dy: -1, ...at, unit: "line" },
      ]);
      expect(wheelSteps({ deltaX: 0, deltaY: -3, deltaMode: 1, ctrlKey: false })).toEqual({
        x: 0,
        y: -1,
      });
      // A source that sends a fraction of a line at a time adds up to whole steps.
      const fine = new ControlInput();
      for (let index = 0; index < 6; index += 1)
        fine.wheel({ deltaX: 0, deltaY: 1, deltaMode: 1, ctrlKey: false }, at, index, true);
      expect(fine.take()).toEqual([
        { t: "scroll", dx: 0, dy: 1, ...at, unit: "line" },
        { t: "scroll", dx: 0, dy: 1, ...at, unit: "line" },
      ]);
    });

    it("sends a pinch as a zoom that begins, grows and ends", () => {
      const input = new ControlInput();
      input.wheel(pinch(-10), at, 0, true);
      input.wheel(pinch(-10), at, 8, true);
      const [first] = input.take();
      expect(first).toMatchObject({ t: "zoom", phase: "begin", ...at });
      // Two steps of e^0.1 make about 22% bigger.
      expect(first?.t === "zoom" ? first.scale : 0).toBeCloseTo(Math.exp(0.2) - 1, 3);
      expect(pinchScale(1e6)).toBe(-0.5);
      input.releaseAll();
      expect(input.take()).toEqual([{ t: "zoom", phase: "end", scale: 0, ...at }]);
    });

    it("lets go of a gesture under way with everything else", () => {
      const input = new ControlInput();
      input.wheel(trackpad(4), at, 0, true);
      input.take();
      input.releaseAll();
      expect(input.take()).toEqual([{ t: "scroll", dx: 0, dy: 0, ...at, phase: "end" }]);
    });

    it("sends an older machine pixels as before, and no pinch", () => {
      const input = new ControlInput();
      input.wheel(trackpad(2.6), at, 0, false);
      input.wheel(notch(1), at, 8, false);
      input.wheel(pinch(-10), at, 16, false);
      input.tick(1_000);
      expect(input.take()).toEqual([
        { t: "scroll", dx: 0, dy: 3, ...at },
        { t: "scroll", dx: 0, dy: 100, ...at },
      ]);
    });
  });

  describe("key order and latency (1519)", () => {
    const moves = (input: ControlInput, count: number) => {
      for (let index = 0; index < count; index += 1)
        input.push({ t: "move", x: index / 100, y: 0.5 });
    };

    it("sends a key after many moves now, in one record after the latest move", () => {
      const input = new ControlInput();
      moves(input, 50);
      expect(input.urgent).toBe(false);
      input.key({ code: "KeyA", down: true }, 7);
      expect(input.urgent).toBe(true);
      const records = drainControlInput(input, new ControlSendPacer(), 0);
      expect(records).toEqual([
        {
          events: [
            { t: "move", x: 0.49, y: 0.5 },
            { t: "key", code: "KeyA", down: true },
          ],
          pressedAt: 7,
        },
      ]);
      expect(input.pending).toBe(false);
    });

    it("never folds or reorders two keys", () => {
      const input = new ControlInput();
      input.key({ code: "KeyA", down: true });
      input.key({ code: "KeyB", down: true });
      input.key({ code: "KeyA", down: false });
      input.key({ code: "KeyA", down: true });
      input.key({ code: "KeyB", down: false });
      expect(input.take()).toEqual([
        { t: "key", code: "KeyA", down: true },
        { t: "key", code: "KeyB", down: true },
        { t: "key", code: "KeyA", down: false },
        { t: "key", code: "KeyA", down: true },
        { t: "key", code: "KeyB", down: false },
      ]);
    });

    it("sends the moves queued before a button or a key-up first, in the same record", () => {
      const input = new ControlInput();
      input.push({ t: "button", button: "left", down: true, x: 0.1, y: 0.1 });
      drainControlInput(input, new ControlSendPacer(), 0);
      moves(input, 3);
      input.push({ t: "button", button: "left", down: false, x: 0.2, y: 0.2 });
      expect(input.urgent).toBe(true);
      expect(input.take()).toEqual([
        { t: "move", x: 0.02, y: 0.5 },
        { t: "button", button: "left", down: false, x: 0.2, y: 0.2 },
      ]);
      input.key({ code: "KeyC", down: true });
      input.take();
      moves(input, 2);
      input.key({ code: "KeyC", down: false });
      expect(input.urgent).toBe(true);
      expect(input.take()).toEqual([
        { t: "move", x: 0.01, y: 0.5 },
        { t: "key", code: "KeyC", down: false },
      ]);
    });

    it("keeps a move after a key apart from the moves before it", () => {
      const input = new ControlInput();
      moves(input, 2);
      input.key({ code: "KeyA", down: true });
      moves(input, 2);
      expect(input.take()).toEqual([
        { t: "move", x: 0.01, y: 0.5 },
        { t: "key", code: "KeyA", down: true },
        { t: "move", x: 0.01, y: 0.5 },
      ]);
    });

    it("holds everything while an earlier record is still on its way, except when control ends", () => {
      const input = new ControlInput();
      const pacer = new ControlSendPacer();
      input.key({ code: "KeyA", down: true });
      input.key({ code: "KeyA", down: false });
      // A picture draw holds the last record: nothing more goes, nothing is lost or counted.
      expect(drainControlInput(input, pacer, 0, false, true)).toEqual([]);
      expect(input.urgent).toBe(true);
      expect(drainControlInput(input, pacer, 5)).toHaveLength(1);
      input.key({ code: "KeyB", down: true });
      // Control ends: what lets go goes whatever is on its way.
      expect(drainControlInput(input, pacer, 10, true, true)).toHaveLength(1);
    });

    it("keeps under the machine's record limit and holds the rest, in order, for the next tick", () => {
      expect(CONTROL_RECORDS_PER_SECOND).toBeLessThan(120);
      const input = new ControlInput();
      const pacer = new ControlSendPacer(2);
      input.key({ code: "KeyA", down: true });
      expect(drainControlInput(input, pacer, 0)).toHaveLength(1);
      input.key({ code: "KeyA", down: false });
      expect(drainControlInput(input, pacer, 10)).toHaveLength(1);
      input.key({ code: "KeyB", down: true });
      input.key({ code: "KeyB", down: false });
      // Over the limit: nothing is dropped, the record waits.
      expect(drainControlInput(input, pacer, 20)).toEqual([]);
      expect(input.urgent).toBe(true);
      expect(drainControlInput(input, pacer, 1_000)).toEqual([
        {
          events: [
            { t: "key", code: "KeyB", down: true },
            { t: "key", code: "KeyB", down: false },
          ],
        },
      ]);
    });

    it("sends everything past the limit when control ends", () => {
      const input = new ControlInput();
      const pacer = new ControlSendPacer(1);
      input.key({ code: "KeyA", down: true });
      drainControlInput(input, pacer, 0);
      input.releaseAll();
      expect(drainControlInput(input, pacer, 1, true)).toEqual([
        { events: [{ t: "key", code: "KeyA", down: false }] },
      ]);
    });
  });

  describe("typing as characters (1519 text)", () => {
    const plain = { metaKey: false, ctrlKey: false };

    it("sends a letter the browser composed with its marks as one character", () => {
      // U+1E0D U+0307: one character, two code points, already NFC (the UI Events example).
      const composed = "\u1e0d\u0307";
      expect(composed.normalize("NFC")).toBe(composed);
      expect(characterOf({ key: composed, ...plain })).toBe(composed);
      expect(characterOf({ key: "e\u0301", ...plain })).toBe("e\u0301");
      expect(characterOf({ key: "👍🏽", ...plain })).toBe("👍🏽");
      // Two characters are not one key's character, and nothing past the wire limit goes.
      expect(characterOf({ key: "ab", ...plain })).toBeNull();
      expect(characterOf({ key: "a" + "\u0301".repeat(20), ...plain })).toBeNull();
      expect(characterOf({ key: composed, metaKey: true, ctrlKey: false })).toBeNull();
    });

    it("says Command is held on the machine while an Option+Tab chord holds it there", () => {
      const input = new ControlInput({ keys2: true });
      expect(input.commandThere).toBe(false);
      input.key({ code: "AltLeft", down: true });
      expect(input.commandThere).toBe(false);
      input.key({ code: "Tab", down: true });
      input.key({ code: "Tab", down: false });
      // The browser says Option, not Command; the machine holds Command for the chord.
      expect(input.commandThere).toBe(true);
      input.key({ code: "AltLeft", down: false });
      expect(input.commandThere).toBe(false);
      input.key({ code: "MetaLeft", down: true });
      expect(input.commandThere).toBe(true);
    });

    it("ends a chord whose Option-up was missed once the browser says Option is up", () => {
      const input = new ControlInput({ keys2: true });
      input.key({ code: "AltLeft", down: true });
      input.key({ code: "Tab", down: true });
      input.key({ code: "Tab", down: false });
      input.take();
      // The next key says nothing is held: the chord ends there before the key is looked at.
      input.reconcile({ shiftKey: false, ctrlKey: false, altKey: false, metaKey: false }, "KeyQ");
      expect(input.commandThere).toBe(false);
      expect(input.take()).toEqual([{ t: "key", code: "MetaLeft", down: false }]);
    });

    it("sends the character a key typed here, and keys for shortcuts and keys that type none", () => {
      for (const key of ["a", "A", "й", "Й", "é", "™", "1", "!", "😀"])
        expect(characterOf({ key, ...plain }), key).toBe(key);
      for (const key of [
        " ",
        "Enter",
        "Tab",
        "Backspace",
        "Delete",
        "Escape",
        "ArrowLeft",
        "F5",
        "Dead",
        "Process",
        "Unidentified",
        "Shift",
        "",
      ])
        expect(characterOf({ key, ...plain }), key).toBeNull();
      expect(characterOf({ key: "c", metaKey: true, ctrlKey: false })).toBeNull();
      expect(characterOf({ key: "c", metaKey: false, ctrlKey: true })).toBeNull();
      expect(characterOf({ key: "a", ...plain, isComposing: true })).toBeNull();
    });

    it("sends text at once, holds nothing for it, and never sends its key-up", () => {
      const input = new ControlInput({ keys2: true });
      input.push({ t: "move", x: 0.2, y: 0.2 });
      input.key({ code: "ShiftLeft", down: true }, 1);
      input.text("Й", 2);
      expect(input.urgent).toBe(true);
      input.key({ code: "KeyQ", down: false });
      input.key({ code: "ShiftLeft", down: false });
      expect(input.takeRecord()).toEqual({
        events: [
          { t: "move", x: 0.2, y: 0.2 },
          { t: "key", code: "ShiftLeft", down: true },
          { t: "text", text: "Й" },
          { t: "key", code: "ShiftLeft", down: false },
        ],
        pressedAt: 1,
      });
      expect(input.held).toBe(false);
      // The next record's first press keeps its own time: text was counted as a press.
      input.text("b", 9);
      expect(input.takeRecord()).toEqual({ events: [{ t: "text", text: "b" }], pressedAt: 9 });
      expect(holdsPress([{ t: "text", text: "b" }])).toBe(true);
    });

    it("refuses text that cannot go as one event", () => {
      const input = new ControlInput();
      input.text("x".repeat(21));
      input.text("\n");
      input.text("");
      expect(input.take()).toEqual([]);
    });
  });
});
