/** About a quarter second at 60 Hz: long enough for a replaced editor to arrive. */
export const SWITCH_FOCUS_MAX_FRAMES = 15;

/** Any of these means the person acted, so focus is theirs to place. */
const USER_INPUT_EVENTS = ["pointerdown", "keydown", "wheel", "touchstart"] as const;

/**
 * Puts focus in the composer when a thread opens: at once, inside the commit
 * that shows the thread, so keys typed right after the click land in it, then
 * once a frame while the editor is not ready yet (Tiptap can replace a late
 * editor on the next render), for at most SWITCH_FOCUS_MAX_FRAMES frames.
 *
 * It never takes focus from another owner: the first attempt that finds
 * `canTakeFocus` false ends them all (a dialog, menu, search field or terminal
 * holds focus). Any input from the person (a press, a key, a scroll) or focus
 * moving anywhere else also ends them, since the person or that other owner
 * chose where focus goes. `focus` must have no side effect while it fails.
 */
export function startSwitchComposerFocus(input: {
  /** Focuses the composer; true once it holds focus. */
  readonly focus: () => boolean;
  readonly canTakeFocus: () => boolean;
  readonly requestFrame: (callback: () => void) => number;
  readonly cancelFrame: (frame: number) => void;
  readonly eventTarget: Pick<EventTarget, "addEventListener" | "removeEventListener">;
  readonly maxFrames?: number;
}): () => void {
  const maxFrames = input.maxFrames ?? SWITCH_FOCUS_MAX_FRAMES;
  let frame: number | null = null;
  let frames = 0;
  let stopped = false;
  let focusing = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    if (frame !== null) input.cancelFrame(frame);
    frame = null;
    for (const type of USER_INPUT_EVENTS) {
      input.eventTarget.removeEventListener(type, stop, true);
    }
    input.eventTarget.removeEventListener("focusin", onFocusIn, true);
  };
  // The composer taking focus from `focus` below raises focusin too; only
  // focus that moves on its own ends the attempts.
  function onFocusIn() {
    if (!focusing) stop();
  }
  const attempt = () => {
    frame = null;
    if (stopped) return;
    if (!input.canTakeFocus()) {
      stop();
      return;
    }
    focusing = true;
    let focused: boolean;
    try {
      focused = input.focus();
    } finally {
      focusing = false;
    }
    if (focused || frames >= maxFrames) {
      stop();
      return;
    }
    frames += 1;
    frame = input.requestFrame(attempt);
  };
  for (const type of USER_INPUT_EVENTS) {
    input.eventTarget.addEventListener(type, stop, true);
  }
  input.eventTarget.addEventListener("focusin", onFocusIn, true);
  attempt();
  return stop;
}
