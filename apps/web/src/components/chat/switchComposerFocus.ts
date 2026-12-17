/** About a quarter second at 60 Hz: long enough for a replaced editor to arrive. */
export const SWITCH_FOCUS_MAX_FRAMES = 15;

/**
 * Puts focus in the composer when a thread opens: at once, inside the commit
 * that shows the thread, so keys typed right after the click land in it, then
 * once a frame while the editor is not ready yet (Tiptap can replace a late
 * editor on the next render), for at most SWITCH_FOCUS_MAX_FRAMES frames.
 *
 * It never takes focus from another owner: each attempt first asks
 * `canTakeFocus` (nothing that takes typing, no dialog or popup holds focus),
 * and a pointer press anywhere ends the attempts, since the person chose where
 * focus goes.
 */
export function startSwitchComposerFocus(input: {
  /** Focuses the composer; true once it holds focus. */
  readonly focus: () => boolean;
  readonly canTakeFocus: () => boolean;
  readonly requestFrame: (callback: () => void) => number;
  readonly cancelFrame: (frame: number) => void;
  readonly pointerTarget: Pick<EventTarget, "addEventListener" | "removeEventListener">;
  readonly maxFrames?: number;
}): () => void {
  const maxFrames = input.maxFrames ?? SWITCH_FOCUS_MAX_FRAMES;
  let frame: number | null = null;
  let frames = 0;
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    if (frame !== null) input.cancelFrame(frame);
    frame = null;
    input.pointerTarget.removeEventListener("pointerdown", stop, true);
  };
  const attempt = () => {
    frame = null;
    if (stopped) return;
    if (input.canTakeFocus() && input.focus()) {
      stop();
      return;
    }
    if (frames >= maxFrames) {
      stop();
      return;
    }
    frames += 1;
    frame = input.requestFrame(attempt);
  };
  input.pointerTarget.addEventListener("pointerdown", stop, true);
  attempt();
  return stop;
}
