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
      pointerTarget: new EventTarget(),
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
      pointerTarget: new EventTarget(),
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
      pointerTarget: new EventTarget(),
      ...scheduler,
    });
    for (let index = 0; index < SWITCH_FOCUS_MAX_FRAMES + 5; index += 1) scheduler.run();
    expect(calls).toBe(SWITCH_FOCUS_MAX_FRAMES + 1);
  });

  it("never takes focus from another owner, and stops when the person presses elsewhere", () => {
    const scheduler = frames();
    const pointerTarget = new EventTarget();
    let otherOwner = true;
    let focused = 0;
    startSwitchComposerFocus({
      focus: () => ++focused > 0,
      canTakeFocus: () => !otherOwner,
      pointerTarget,
      ...scheduler,
    });
    scheduler.run();
    expect(focused).toBe(0);
    pointerTarget.dispatchEvent(new Event("pointerdown"));
    otherOwner = false;
    scheduler.run();
    expect(focused).toBe(0);
    expect(scheduler.pending()).toBe(0);
  });
});
