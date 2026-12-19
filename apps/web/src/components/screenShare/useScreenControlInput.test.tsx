// @vitest-environment jsdom
import type { ScreenCaptureKeyMessage, ScreenShareInputEvent } from "@specweave-studio/contracts";
import { act, useRef } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import { useScreenControlInput } from "./useScreenControlInput";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("takes keys only from the armed, focused picture and restores DOM input after capture ends", () => {
  vi.useFakeTimers();
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  let focus = "";
  let onEvent: (id: string, message: ScreenCaptureKeyMessage) => void = () => {};
  const captureKeys = vi.fn(async (lease: { focus: string; on: boolean }) => {
    if (lease.on) focus = lease.focus;
  });
  vi.stubGlobal("desktopBridge", {
    screenShare: {
      captureKeys,
      onCaptureKey: (fn: typeof onEvent) => {
        onEvent = fn;
        return () => {};
      },
    },
  });
  const events: ScreenShareInputEvent[] = [];
  const noop = () => {};
  function Picture() {
    const area = useRef<HTMLDivElement>(null);
    const canvas = useRef<HTMLCanvasElement>(null);
    useScreenControlInput({
      enabled: true,
      sendShortcuts: true,
      onCapture: noop,
      onToggleCapture: noop,
      token: "test-view",
      keys2: true,
      focusRef: area,
      canvasRef: canvas,
      displayId: "1",
      send: (_, input) => events.push(...input),
    });
    return (
      <div ref={area} tabIndex={0}>
        <canvas ref={canvas} />
      </div>
    );
  }
  const dom = (code: string, down: boolean) =>
    host.firstChild!.dispatchEvent(
      new KeyboardEvent(down ? "keydown" : "keyup", { code, bubbles: true, cancelable: true }),
    );
  const chord = (id: string, code: string) => {
    for (const down of [true, false]) {
      onEvent(id, { t: "key", code, down, repeat: false, caps: false });
      dom(code, down);
    }
  };
  try {
    act(() => root.render(<Picture />));
    expect(focus).not.toBe("");
    onEvent(focus, { t: "armed" });
    chord(focus, "Tab");
    chord(focus, "Space");
    chord("stale-focus", "KeyA");
    onEvent(focus, { t: "disarmed" });
    dom("KeyB", true);
    dom("KeyB", false);
    // A helper that ended on its own is started again, under a fresh focus, after 2 seconds.
    const ended = focus;
    act(() => vi.advanceTimersByTime(2_300));
    expect(focus).not.toBe(ended);
    onEvent(focus, { t: "armed" });
    onEvent(focus, { t: "escape" });
    expect(document.activeElement).not.toBe(host.firstChild);
    expect(captureKeys.mock.lastCall?.[0].on).toBe(false);
    onEvent(focus, { t: "key", code: "KeyC", down: true, repeat: false, caps: false });
    expect(events.filter((e) => e.t === "key").map((e) => [e.code, e.down])).toEqual([
      ["Tab", true],
      ["Tab", false],
      ["Space", true],
      ["Space", false],
      ["KeyB", true],
      ["KeyB", false],
    ]);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

it("keeps the capture off while keys go as characters, so this device's layout decides", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const captureKeys = vi.fn(async () => {});
  vi.stubGlobal("desktopBridge", {
    screenShare: { captureKeys, onCaptureKey: () => () => {} },
  });
  const events: ScreenShareInputEvent[] = [];
  const noop = () => {};
  const onToggleCapture = vi.fn();
  function Picture() {
    const area = useRef<HTMLDivElement>(null);
    const canvas = useRef<HTMLCanvasElement>(null);
    useScreenControlInput({
      enabled: true,
      sendShortcuts: true,
      characters: true,
      onCapture: noop,
      onToggleCapture,
      token: "test-view",
      keys2: true,
      focusRef: area,
      canvasRef: canvas,
      displayId: "1",
      send: (_, input) => events.push(...input),
    });
    return (
      <div ref={area} tabIndex={0}>
        <canvas ref={canvas} />
      </div>
    );
  }
  try {
    act(() => root.render(<Picture />));
    expect(captureKeys).not.toHaveBeenCalled();
    // A French layout: the key at the physical Q types "a".
    for (const type of ["keydown", "keyup"])
      host.firstChild!.dispatchEvent(
        new KeyboardEvent(type, { code: "KeyQ", key: "a", bubbles: true, cancelable: true }),
      );
    expect(events.filter((e) => e.t === "text" || e.t === "key")).toEqual([
      { t: "text", text: "a" },
    ]);
    // Control+Option+K leaves the saved capture setting alone while the capture is off here.
    host.firstChild!.dispatchEvent(
      new KeyboardEvent("keydown", {
        code: "KeyK",
        key: "˚",
        ctrlKey: true,
        altKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(onToggleCapture).not.toHaveBeenCalled();
    expect(events.filter((e) => e.t === "text" || e.t === "key")).toHaveLength(1);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it("keeps a held modifier held past the machine's 5 s silence with its own pings (AC-41)", () => {
  vi.useFakeTimers();
  // The hook times its pings with performance.now; follow the fake clock.
  vi.spyOn(performance, "now").mockImplementation(() => Date.now());
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const sent: Array<{ at: number; events: ReadonlyArray<ScreenShareInputEvent> }> = [];
  const noop = () => {};
  function Picture() {
    const area = useRef<HTMLDivElement>(null);
    const canvas = useRef<HTMLCanvasElement>(null);
    useScreenControlInput({
      enabled: true,
      sendShortcuts: false,
      onCapture: noop,
      onToggleCapture: noop,
      token: "test-view",
      focusRef: area,
      canvasRef: canvas,
      displayId: "1",
      send: (_, events) => sent.push({ at: Date.now(), events }),
    });
    return (
      <div ref={area} tabIndex={0}>
        <canvas ref={canvas} />
      </div>
    );
  }
  const key = (code: string, down: boolean) =>
    host.firstChild!.dispatchEvent(
      new KeyboardEvent(down ? "keydown" : "keyup", {
        code,
        key: "Shift",
        shiftKey: down,
        bubbles: true,
        cancelable: true,
      }),
    );
  try {
    act(() => root.render(<Picture />));
    const start = Date.now();
    act(() => void key("ShiftLeft", true));
    expect(sent.flatMap((record) => record.events)).toEqual([
      { t: "key", code: "ShiftLeft", down: true },
    ]);
    // Nothing else happens here for 12 s: the hook alone sends the empty records.
    act(() => vi.advanceTimersByTime(12_000));
    const pings = sent.slice(1);
    expect(pings.length).toBeGreaterThanOrEqual(5);
    expect(pings.every((record) => record.events.length === 0)).toBe(true);
    // The machine lets go after SCREEN_SHARE_HELD_SILENCE_MS (5 s) without a record; no gap
    // between records comes near it, and none is a key-up.
    const times = [start, ...pings.map((record) => record.at)];
    const gaps = times.slice(1).map((at, index) => at - times[index]!);
    expect(Math.max(...gaps)).toBeLessThan(2_500);
    expect(Date.now() - times.at(-1)!).toBeLessThan(2_500);
    // Let go here: the key-up goes, and the pings stop.
    act(() => void key("ShiftLeft", false));
    const released = sent.length;
    expect(sent.at(-1)!.events).toEqual([{ t: "key", code: "ShiftLeft", down: false }]);
    act(() => vi.advanceTimersByTime(10_000));
    expect(sent).toHaveLength(released);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
    vi.useRealTimers();
  }
});

it("holds a modifier 10 s with no other input, and keeps C held past Command (AC-41)", () => {
  vi.useFakeTimers();
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  let focus = "";
  let onEvent: (id: string, message: ScreenCaptureKeyMessage) => void = () => {};
  vi.stubGlobal("desktopBridge", {
    screenShare: {
      captureKeys: async (lease: { focus: string; on: boolean }) => {
        if (lease.on) focus = lease.focus;
      },
      onCaptureKey: (fn: typeof onEvent) => {
        onEvent = fn;
        return () => {};
      },
    },
  });
  const records: ScreenShareInputEvent[][] = [];
  const noop = () => {};
  function Picture() {
    const area = useRef<HTMLDivElement>(null);
    const canvas = useRef<HTMLCanvasElement>(null);
    useScreenControlInput({
      enabled: true,
      sendShortcuts: true,
      onCapture: noop,
      onToggleCapture: noop,
      token: "test-view",
      keys2: true,
      heldKeys: true,
      focusRef: area,
      canvasRef: canvas,
      displayId: "1",
      send: (_, input) => records.push([...input]),
    });
    return (
      <div ref={area} tabIndex={0}>
        <canvas ref={canvas} />
      </div>
    );
  }
  const key = (code: string, down: boolean, held?: string[]) =>
    onEvent(focus, {
      t: "key",
      code,
      down,
      repeat: false,
      caps: false,
      ...(held ? { held } : {}),
    });
  const keys = () =>
    records
      .flat()
      .flatMap((e) => (e.t === "key" ? [[e.code, e.down, e.keepPressed === true]] : []));
  try {
    act(() => root.render(<Picture />));
    onEvent(focus, { t: "armed", sampling: true });
    key("ShiftLeft", true);
    act(() => vi.advanceTimersByTime(10_000));
    // Shift went down once and was never let go; empty records kept the machine holding it.
    expect(keys()).toEqual([["ShiftLeft", true, false]]);
    expect(records.filter((record) => record.length === 0).length).toBeGreaterThanOrEqual(4);
    key("ShiftLeft", false);
    act(() => vi.advanceTimersByTime(100));
    expect(keys().at(-1)).toEqual(["ShiftLeft", false, false]);
    records.length = 0;
    // Command let go before C, with C still down on this Mac: C stays held there.
    key("MetaLeft", true);
    key("KeyC", true);
    key("MetaLeft", false, ["KeyC"]);
    act(() => vi.advanceTimersByTime(3_000));
    expect(keys()).toEqual([
      ["MetaLeft", true, false],
      ["KeyC", true, false],
      ["MetaLeft", false, true],
    ]);
    // The capture saw C let go (its key-up, or a sample of the keyboard): only then it goes up.
    key("KeyC", false);
    act(() => vi.advanceTimersByTime(100));
    expect(keys().at(-1)).toEqual(["KeyC", false, false]);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

it("keeps a local field focused across control and display changes, even with late native key events", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  let keyFromTap: (id: string, message: ScreenCaptureKeyMessage) => void = () => {};
  const captureKeys = vi.fn(async (_lease: { focus: string; on: boolean }) => {});
  vi.stubGlobal("desktopBridge", {
    screenShare: {
      captureKeys,
      onCaptureKey: (fn: typeof keyFromTap) => {
        keyFromTap = fn;
        return () => {};
      },
    },
  });
  const events: ScreenShareInputEvent[] = [];
  const noop = () => {};
  function Picture({ id }: { id: string }) {
    const area = useRef<HTMLDivElement>(null);
    const canvas = useRef<HTMLCanvasElement>(null);
    useScreenControlInput({
      enabled: id !== "",
      autoFocus: false,
      sendShortcuts: true,
      onCapture: noop,
      onToggleCapture: noop,
      token: "test-view",
      focusRef: area,
      canvasRef: canvas,
      displayId: id,
      send: (_, input) => events.push(...input),
    });
    return (
      <>
        <input type="password" autoComplete="off" />
        <div ref={area} tabIndex={0}>
          <canvas ref={canvas} />
        </div>
      </>
    );
  }
  try {
    act(() => root.render(<Picture id="" />));
    const field = host.querySelector("input")!;
    const area = host.querySelector("div")!;
    field.focus();
    for (const id of ["1", "2"]) {
      act(() => root.render(<Picture id={id} />));
      expect(document.activeElement).toBe(field);
      expect(captureKeys).not.toHaveBeenCalled();
    }
    area.focus();
    const focus = captureKeys.mock.lastCall![0].focus;
    keyFromTap(focus, { t: "armed" });
    field.focus();
    expect(captureKeys.mock.lastCall![0].on).toBe(false);
    keyFromTap(focus, { t: "key", code: "KeyA", down: true, repeat: false, caps: false });
    for (const target of [field, area]) {
      const key = new KeyboardEvent("keydown", { code: "KeyA", bubbles: true, cancelable: true });
      target.dispatchEvent(key);
      expect(key.defaultPrevented).toBe(false);
    }
    expect(events).toEqual([]);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it("pushes from the last visible row and the lower margin only during desktop mouse control", () => {
  vi.useFakeTimers();
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const sent: ScreenShareInputEvent[] = [];
  const noop = () => {};
  function Picture({ enabled = true, edge = true }) {
    const area = useRef<HTMLDivElement>(null);
    const canvas = useRef<HTMLCanvasElement>(null);
    useScreenControlInput({
      enabled,
      edge,
      token: "viewer",
      sendShortcuts: false,
      onCapture: noop,
      onToggleCapture: noop,
      focusRef: area,
      canvasRef: canvas,
      displayId: "1",
      send: (_, events) => sent.push(...events),
    });
    return (
      <>
        <div className="viewer-overlay-backdrop" />
        <div data-screen-viewer-overlay="">
          <div ref={area} tabIndex={0}>
            <canvas width={1600} height={900} ref={canvas} />
            <button type="button">Local</button>
          </div>
        </div>
      </>
    );
  }
  try {
    act(() => root.render(<Picture />));
    const canvas = host.querySelector("canvas")!;
    const area = canvas.parentElement!;
    const overlay = host.querySelector("button")!;
    canvas.getBoundingClientRect = () => new DOMRect(100, 50, 800, 450);
    const move = (target: Element, x: number, y: number, init: PointerEventInit = {}) =>
      target.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          pointerType: "mouse",
          clientX: x,
          clientY: y,
          ...init,
        }),
      );
    const leave = (relatedTarget: Element | null) =>
      canvas.dispatchEvent(
        new PointerEvent("pointerleave", {
          pointerType: "mouse",
          clientX: 500,
          clientY: 501,
          relatedTarget,
        }),
      );
    const drain = () => {
      vi.advanceTimersByTime(34);
      return sent.splice(0);
    };
    move(canvas, 500, 499);
    expect(drain()).toEqual([{ t: "move", x: 0.5, y: 1.05 }]);
    move(canvas, 550, 499);
    move(canvas, 600, 499.5);
    expect(drain()).toEqual([{ t: "move", x: 0.625, y: 1.05 }]);
    move(canvas, 600, 455);
    expect(drain()).toEqual([{ t: "move", x: 0.625, y: 0.9 }]);
    leave(null);
    expect(drain()).toEqual([{ t: "move", x: 0.5, y: 1.05 }]);
    move(area, 300, 505);
    expect(drain()).toEqual([{ t: "move", x: 0.25, y: 1.05 }]);
    // A fast exit crosses the dialog border before the next 33 ms flush.
    const backdrop = host.querySelector(".viewer-overlay-backdrop")!;
    move(canvas, 500, 499);
    leave(area.parentElement);
    expect(drain()).toEqual([{ t: "move", x: 0.5, y: 1.05 }]);
    leave(backdrop);
    move(backdrop, 700, 515);
    expect(drain()).toEqual([{ t: "move", x: 0.75, y: 1.05 }]);
    move(area, 20, 505);
    move(overlay, 500, 510);
    expect(drain()).toEqual([]);
    leave(overlay);
    expect(drain()).toEqual([{ t: "move", x: 0.5, y: 1 }]);
    move(canvas, 500, 501, { buttons: 1 });
    expect(drain()).toEqual([{ t: "move", x: 0.5, y: 1 }]);
    move(canvas, 500, 501, { pointerType: "touch" });
    expect(drain()).toEqual([{ t: "move", x: 0.5, y: 1 }]);
    act(() => root.render(<Picture edge={false} />));
    leave(area);
    move(area, 500, 501);
    expect(drain()).toEqual([{ t: "move", x: 0.5, y: 1 }]);
    act(() => root.render(<Picture enabled={false} />));
    move(canvas, 500, 499);
    leave(area);
    expect(drain()).toEqual([]);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
  }
});
