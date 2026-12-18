import { describe, expect, it } from "vite-plus/test";

import { SWITCH_FOCUS_MAX_FRAMES, startSwitchComposerFocus } from "./switchComposerFocus";

function frames() {
  let next = 1;
  const queue = new Map<number, () => void>();
  return {
    requestFrame: (callback: () => void) => {
      queue.set(next, callback);
      return next++;
    },
    cancelFrame: (frame: number) => void queue.delete(frame),
    run: () => {
      const pending = [...queue.values()];
      queue.clear();
      for (const callback of pending) callback();
    },
    pending: () => queue.size,
  };
}

describe("startSwitchComposerFocus", () => {
  it("focuses inside the commit when the editor is ready, with no frame", () => {
    const scheduler = frames();
    let focused = 0;
    startSwitchComposerFocus({
      focus: () => ++focused > 0,
      canTakeFocus: () => true,
      eventTarget: new EventTarget(),
      ...scheduler,
    });
    expect(focused).toBe(1);
    expect(scheduler.pending()).toBe(0);
  });

  it("retries a not-ready editor for a bounded number of frames", () => {
    const scheduler = frames();
    let ready = false;
    let calls = 0;
    startSwitchComposerFocus({
      focus: () => (calls++, ready),
      canTakeFocus: () => true,
      eventTarget: new EventTarget(),
      ...scheduler,
    });
    scheduler.run();
    ready = true;
    scheduler.run();
    expect(calls).toBe(3);
    expect(scheduler.pending()).toBe(0);

    calls = 0;
    startSwitchComposerFocus({
      focus: () => (calls++, false),
      canTakeFocus: () => true,
      eventTarget: new EventTarget(),
      ...scheduler,
    });
    for (let index = 0; index < SWITCH_FOCUS_MAX_FRAMES + 5; index += 1) scheduler.run();
    expect(calls).toBe(SWITCH_FOCUS_MAX_FRAMES + 1);
  });

  it("gives up at once when another owner holds focus, even if it lets go a frame later", () => {
    const scheduler = frames();
    let otherOwner = true;
    let focused = 0;
    startSwitchComposerFocus({
      focus: () => ++focused > 0,
      canTakeFocus: () => !otherOwner,
      eventTarget: new EventTarget(),
      ...scheduler,
    });
    // A popup that closes right after the switch hands focus back to whatever it came from.
    otherOwner = false;
    scheduler.run();
    expect(focused).toBe(0);
    expect(scheduler.pending()).toBe(0);
  });

  it.each(["pointerdown", "keydown", "wheel", "touchstart", "focusin"])(
    "stops retrying on %s from the person or another owner",
    (type) => {
      const scheduler = frames();
      const eventTarget = new EventTarget();
      let calls = 0;
      startSwitchComposerFocus({
        focus: () => (calls++, false),
        canTakeFocus: () => true,
        eventTarget,
        ...scheduler,
      });
      eventTarget.dispatchEvent(new Event(type));
      scheduler.run();
      expect(calls).toBe(1);
      expect(scheduler.pending()).toBe(0);
    },
  );

  it("is not stopped by the focusin its own focus call raises", () => {
    const scheduler = frames();
    const eventTarget = new EventTarget();
    let calls = 0;
    startSwitchComposerFocus({
      // The first call moves focus (focusin) but the editor is not the one that got it yet.
      focus: () => {
        calls += 1;
        eventTarget.dispatchEvent(new Event("focusin"));
        return calls > 1;
      },
      canTakeFocus: () => true,
      eventTarget,
      ...scheduler,
    });
    scheduler.run();
    expect(calls).toBe(2);
  });
});
