import type { ScreenShareFrameHeader } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import { initialScreenViewer, reduceScreenViewer } from "./screenViewer.logic";
import { ScreenViewerMeasure, timesOf, measureDesktopInput } from "./screenViewerMeasure.logic";

const header = (
  seq: number,
  stats?: Partial<NonNullable<ScreenShareFrameHeader["stats"]>>,
): ScreenShareFrameHeader => ({
  seq,
  displayId: "1",
  width: 2560,
  height: 1440,
  ...(stats === undefined
    ? {}
    : { stats: { grabMs: 80, encodeMs: 40, quality: 60, prepMs: 25, ...stats } }),
});
const keyDown = [{ t: "key", code: "KeyA", down: true }] as const;
const move = [{ t: "move", x: 0.5, y: 0.5 }] as const;

describe("what a view measures (1519)", () => {
  it("takes the middle and the slow end of a list", () => {
    expect(timesOf([])).toBeUndefined();
    expect(timesOf([5])).toEqual({ p50: 5, p95: 5, count: 1 });
    const hundred = Array.from({ length: 100 }, (_, index) => index + 1);
    expect(timesOf(hundred)).toEqual({ p50: 51, p95: 96, count: 100 });
  });

  it("times a press from its send to the first frame whose look had read it; moves are not timed", () => {
    const measure = new ScreenViewerMeasure(0);
    expect(measure.input(move, 100)).toBe(1);
    expect(measure.input(keyDown, 200)).toBe(2);
    expect(measure.input(keyDown, 300)).toBe(3);
    // A frame looked at before record 2 arrived times nothing.
    measure.frame(header(1, { input: 1 }), 1024, 5, 350);
    expect(measure.inputTimes()).toBeUndefined();
    measure.frame(header(2, { input: 3 }), 1024, 5, 500);
    // Both presses were read before that look: 300 ms and 200 ms.
    expect(measure.inputTimes()).toEqual({ p50: 300, p95: 300, count: 2 });
    // Already timed: a later frame does not time them again.
    measure.frame(header(3, { input: 3 }), 1024, 5, 900);
    expect(measure.inputTimes()?.count).toBe(2);
  });

  it("times no press the viewer dropped unsent, and keeps the ones it sent", () => {
    const measure = new ScreenViewerMeasure(0);
    // Record 1 is sent; then control ends before the next picture.
    expect(measure.input(keyDown, 100)).toBe(1);
    // Record 2 is numbered after control ended: the viewer drops it unsent.
    expect(measure.input(keyDown, 120)).toBe(2);
    measure.dropped(2);
    // Control comes back; record 3 is sent.
    expect(measure.input(keyDown, 2_000)).toBe(3);
    // The first frame after control stopped had read record 1: it is timed, 50 ms.
    measure.frame(header(1, { input: 1 }), 1024, 5, 150);
    expect(measure.inputTimes()).toEqual({ p50: 50, p95: 50, count: 1 });
    // A frame that read record 3 times it, and never the 2 s for the dropped record 2.
    measure.frame(header(2, { input: 3 }), 1024, 5, 2_100);
    expect(measure.inputTimes()?.count).toBe(2);
    expect(measure.inputTimes()?.p95).toBe(100);
  });

  it("counts keys, and keys pressed while the machine said typing was off, by why at the press", () => {
    const measure = new ScreenViewerMeasure(0);
    measure.keyPressed(undefined);
    measure.keyPressed("browser");
    measure.keyPressed("browser");
    measure.keyPressed("secure_input");
    // Sent later in one record: the counts stay as they were at each press.
    measure.input([...keyDown, ...keyDown, ...keyDown, ...keyDown], 5);
    const receipt = measure.receipt("lan", "auto", 10_000);
    expect(receipt).toMatchObject({
      controlled: true,
      keys: 4,
      keysBlocked: { browser: 2, secure_input: 1 },
    });
  });

  it("writes a receipt of numbers only: route, rate, sizes and times", () => {
    const measure = new ScreenViewerMeasure(1_000);
    measure.frame(header(1), 200 * 1024, 12, 2_000);
    measure.frame(header(2, { confirmMs: 400 }), 300 * 1024, 14, 2_500);
    measure.frame(header(3, { confirmMs: 600 }), 100 * 1024, 10, 3_000);
    expect(measure.receipt("relay", "auto", 11_000)).toEqual({
      v: 1,
      route: "relay",
      picture: "auto",
      seconds: 10,
      frames: 3,
      fps: 2,
      width: 2560,
      height: 1440,
      kilobytes: { p50: 200, p95: 300, count: 3 },
      confirm: { p50: 600, p95: 600, count: 2 },
      grab: { p50: 80, p95: 80, count: 2 },
      prep: { p50: 25, p95: 25, count: 2 },
      encode: { p50: 40, p95: 40, count: 2 },
      draw: { p50: 12, p95: 14, count: 3 },
      controlled: false,
      keys: 0,
      keysBlocked: {},
    });
  });
});

it("counts only desktop presses across a render racing a lock or unlock", () => {
  const handshake = reduceScreenViewer(initialScreenViewer(0, true), {
    t: "handshake",
    code: "123456",
    machineKey: "test",
    pinned: true,
  }).model;
  const show = (state: unknown) => ({
    t: "record" as const,
    type: 32,
    now: 1,
    data: new TextEncoder().encode(JSON.stringify(state)),
  });
  const desktop = reduceScreenViewer(
    handshake,
    show({
      phase: "live",
      displayId: "d",
      displays: [{ id: "d", label: "Display", primary: true }],
      features: ["control", "viewport", "lock_screen"],
      endsAt: 120000,
    }),
  ).model;
  const placard = reduceScreenViewer(desktop, show({ phase: "locked" })).model;
  expect(measureDesktopInput(desktop, desktop)).toBe(true);
  expect(measureDesktopInput(placard, desktop)).toBe(false);
  expect(measureDesktopInput(desktop, placard)).toBe(false);
  expect(measureDesktopInput(placard, placard)).toBe(false);
});
