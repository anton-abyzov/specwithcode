/**
 * 1519 AC-45: a viewer from after `keys2` controlling a machine from before it. That machine
 * ends the session on any input record it cannot read, so what this viewer sends to a machine
 * that did not announce `keys2` must decode with that machine's own parser.
 *
 * `frozenParseInputRecord` below is the machine's parser as shipped in v1.1.5, the last release
 * before `keys2` (`git show v1.1.5:apps/desktop/src/screenShare/screenControl.logic.ts`), with
 * its key list from that release's contracts. It is copied, not imported, so later changes to
 * the parser cannot make this test pass. Do not edit it.
 */
import { describe, expect, it } from "vite-plus/test";

import { ControlInput } from "./screenControlInput.logic";

// ---- Frozen: v1.1.5 machine parser (packages/contracts SCREEN_SHARE_KEY_CODES and
// SCREEN_SHARE_INPUT_MAX_EVENTS, apps/desktop/src/screenShare/screenControl.logic.ts). ----
const V115_INPUT_MAX_EVENTS = 64;
const V115_KEY_CODES: ReadonlySet<string> = new Set([
  ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").map((letter) => `Key${letter}`),
  ..."0123456789".split("").map((digit) => `Digit${digit}`),
  ..."0123456789".split("").map((digit) => `Numpad${digit}`),
  ...Array.from({ length: 19 }, (_, index) => `F${index + 1}`),
  "Enter",
  "Escape",
  "Backspace",
  "Tab",
  "Space",
  "Minus",
  "Equal",
  "BracketLeft",
  "BracketRight",
  "Backslash",
  "IntlBackslash",
  "Semicolon",
  "Quote",
  "Backquote",
  "Comma",
  "Period",
  "Slash",
  "CapsLock",
  "ShiftLeft",
  "ShiftRight",
  "ControlLeft",
  "ControlRight",
  "AltLeft",
  "AltRight",
  "MetaLeft",
  "MetaRight",
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "Delete",
  "NumpadDecimal",
  "NumpadMultiply",
  "NumpadAdd",
  "NumpadDivide",
  "NumpadEnter",
  "NumpadSubtract",
  "NumpadEqual",
]);
type V115Phase = "begin" | "change" | "end";
const SCROLL_MAX = 10_000;
const EDGE_SLACK = 0.05;
const LINE_MAX = 100;
const ZOOM_MAX = 1;
const isFraction = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= -EDGE_SLACK &&
  value <= 1 + EDGE_SLACK;
const isScroll = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= SCROLL_MAX;
const isPhase = (value: unknown): value is V115Phase =>
  value === "begin" || value === "change" || value === "end";

const parseEvent = (value: unknown): unknown => {
  if (typeof value !== "object" || value === null) return null;
  const event = value as Record<string, unknown>;
  switch (event.t) {
    case "move":
      return isFraction(event.x) && isFraction(event.y)
        ? { t: "move", x: event.x, y: event.y }
        : null;
    case "button":
      return (event.button === "left" || event.button === "right" || event.button === "middle") &&
        typeof event.down === "boolean" &&
        isFraction(event.x) &&
        isFraction(event.y)
        ? { t: "button", button: event.button, down: event.down, x: event.x, y: event.y }
        : null;
    case "scroll": {
      if (
        !isScroll(event.dx) ||
        !isScroll(event.dy) ||
        !isFraction(event.x) ||
        !isFraction(event.y)
      )
        return null;
      if (event.unit !== undefined && event.unit !== "line") return null;
      if (event.phase !== undefined && !isPhase(event.phase)) return null;
      if (
        event.unit === "line" &&
        (event.phase !== undefined ||
          !Number.isInteger(event.dx) ||
          !Number.isInteger(event.dy) ||
          Math.abs(event.dx) > LINE_MAX ||
          Math.abs(event.dy) > LINE_MAX)
      )
        return null;
      return {
        t: "scroll",
        dx: event.dx,
        dy: event.dy,
        x: event.x,
        y: event.y,
        ...(event.unit === "line" ? { unit: "line" as const } : {}),
        ...(event.phase === undefined ? {} : { phase: event.phase }),
      };
    }
    case "zoom":
      return isPhase(event.phase) &&
        typeof event.scale === "number" &&
        Number.isFinite(event.scale) &&
        Math.abs(event.scale) <= ZOOM_MAX &&
        isFraction(event.x) &&
        isFraction(event.y)
        ? { t: "zoom", phase: event.phase, scale: event.scale, x: event.x, y: event.y }
        : null;
    case "key":
      return typeof event.code === "string" &&
        V115_KEY_CODES.has(event.code) &&
        typeof event.down === "boolean"
        ? { t: "key", code: event.code, down: event.down }
        : null;
    default:
      return null;
  }
};

const frozenParseInputRecord = (value: unknown) => {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.displayId !== "string" || record.displayId.length > 128) return null;
  if (!Array.isArray(record.events) || record.events.length > V115_INPUT_MAX_EVENTS) return null;
  const events: Array<unknown> = [];
  for (const raw of record.events) {
    const event = parseEvent(raw);
    if (event === null) return null;
    events.push(event);
  }
  const n = record.n;
  return typeof n === "number" && Number.isSafeInteger(n) && n > 0
    ? { displayId: record.displayId, events, n }
    : { displayId: record.displayId, events };
};
// ---- End of the frozen parser. ----

/** The record as the viewer puts it on the wire (screenViewer.logic.ts, the `input` case). */
const wire = (events: ReadonlyArray<unknown>, n: number): unknown =>
  JSON.parse(JSON.stringify({ displayId: "1", events, n }));

/** Everything this viewer queued, as records of at most one record's events each. */
const records = (input: ControlInput) => {
  const out: Array<ReadonlyArray<unknown>> = [];
  while (input.pending) out.push(input.take());
  return out;
};

const WHEEL = { deltaMode: 0, ctrlKey: false } as const;

describe("a new viewer and a machine from before keys2 (AC-45)", () => {
  it("sends only records the v1.1.5 parser reads, whatever is typed, clicked or scrolled", () => {
    // What ScreenViewerRun passes for a machine whose live state does not name keys2.
    const input = new ControlInput({ keys2: false, capsEachEdge: true });
    const place = { x: 0.25, y: 0.75 };
    input.push({ t: "move", ...place }, 1);
    input.push({ t: "button", button: "left", down: true, ...place }, 2);
    input.push({ t: "button", button: "left", down: false, ...place }, 3);
    // Keys a keys2 viewer marks with repeat and caps, and keys only keys2 machines take.
    for (const code of ["ShiftLeft", "KeyA", "Digit1", "F12", "ArrowLeft", "Enter"])
      input.key({ code, down: true, repeat: true, caps: true }, 4);
    for (const code of ["NumpadClear", "Help", "F20", "Fn"])
      input.key({ code, down: true, caps: false }, 5);
    input.key({ code: "CapsLock", down: true, caps: true }, 6);
    input.key({ code: "CapsLock", down: false, caps: false }, 7);
    // Command+C: Command's key-up lets go of C first.
    input.key({ code: "MetaLeft", down: true }, 8);
    input.key({ code: "KeyC", down: true }, 9);
    input.key({ code: "MetaLeft", down: false }, 10);
    // Option+Tab as Command+Tab.
    input.key({ code: "AltLeft", down: true }, 11);
    input.key({ code: "Tab", down: true }, 12);
    input.key({ code: "Tab", down: false }, 13);
    input.key({ code: "AltLeft", down: false }, 14);
    // A wheel, a trackpad scroll and a pinch, to a machine without and with gestures.
    for (const gestures of [false, true]) {
      input.wheel({ ...WHEEL, deltaX: 0, deltaY: 120, wheelDeltaY: -120 }, place, 20, gestures);
      input.wheel({ ...WHEEL, deltaX: 3, deltaY: 4.5, wheelDeltaY: -13 }, place, 21, gestures);
      input.wheel({ ...WHEEL, deltaX: 0, deltaY: -8, ctrlKey: true }, place, 22, gestures);
      input.tick(1_000);
    }
    input.releaseAll();

    const sent = records(input);
    expect(sent.length).toBeGreaterThan(0);
    let n = 0;
    for (const events of sent) {
      n += 1;
      const decoded = frozenParseInputRecord(wire(events, n));
      expect(decoded, JSON.stringify(events)).not.toBeNull();
      expect(decoded!.events).toHaveLength(events.length);
      expect(decoded).toMatchObject({ displayId: "1", n });
    }
    const keys = sent.flat().filter((event) => (event as { t: string }).t === "key");
    // Nothing keys2-only went: no repeat or caps, and none of the newer keys.
    for (const key of keys) {
      expect(key).not.toHaveProperty("repeat");
      expect(key).not.toHaveProperty("caps");
      expect(V115_KEY_CODES.has((key as { code: string }).code)).toBe(true);
    }
    // And the ping that keeps a held key held is an empty record it reads too.
    expect(frozenParseInputRecord(wire([], n + 1))).toEqual({
      displayId: "1",
      events: [],
      n: n + 1,
    });
  });

  it("is the strict parser that ends a session: a keys2 key would not decode", () => {
    // The guard above means something only if the frozen parser refuses what keys2 adds.
    expect(
      frozenParseInputRecord(wire([{ t: "key", code: "NumpadClear", down: true }], 1)),
    ).toBeNull();
    expect(frozenParseInputRecord(wire([{ t: "text", text: "й" }], 1))).toBeNull();
  });
});
