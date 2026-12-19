import type {
  AgentCommand,
  ObserveFrame,
  ScreenElement,
} from "@specweave-studio/shared/liveAgent/protocol";

// A single directional goal, with no destination, count or second instruction to verify.
export function scrollGoal(words: string): number {
  const match =
    /^(?:please )?scroll (?:the page |this page )?(up|down)(?: (?:a bit|a little|please))?[.!]?$/i.exec(
      words.trim(),
    );
  return !match ? 0 : match[1]?.toLowerCase() === "down" ? 1 : -1;
}

export function scrollDirection(command: AgentCommand): number {
  if (command.verb === "scroll" && !command.dx) return Math.sign(command.dy);
  if (command.verb !== "press" || command.keys.length !== 1) return 0;
  return command.keys[0] === "pagedown" ? 1 : command.keys[0] === "pageup" ? -1 : 0;
}

export type ScrollWindow = Pick<ObserveFrame, "app" | "window"> & {
  frame: Pick<ObserveFrame["frame"], "width" | "height">;
};

export function sameScrollWindow(a: ScrollWindow, b: ScrollWindow): boolean {
  return (
    !!a.window?.frame &&
    !!b.window?.frame &&
    a.app.pid === b.app.pid &&
    a.app.bundleId === b.app.bundleId &&
    a.window.id === b.window.id &&
    a.window.title === b.window.title &&
    a.frame.width === b.frame.width &&
    a.frame.height === b.frame.height &&
    a.window.frame.x === b.window.frame.x &&
    a.window.frame.y === b.window.frame.y &&
    a.window.frame.w === b.window.frame.w &&
    a.window.frame.h === b.window.frame.h
  );
}

// Two distinct rows must have moved together in the requested direction. A repaint,
// a new focus or a posted Page Down has no bearing on this check.
export function contentScrolled(
  before: ObserveFrame,
  after: ObserveFrame,
  direction: number,
): boolean {
  if (
    !sameScrollWindow(before, after) ||
    before.controlsComplete === false ||
    after.controlsComplete === false
  )
    return false;
  const frame = before.window!.frame!;
  function unique(elements: readonly ScreenElement[]) {
    const rows = new Map<string, ScreenElement | null>();
    for (const e of elements) {
      if (
        !e.name.trim() ||
        e.x < frame.x ||
        e.y < frame.y ||
        e.x + e.w > frame.x + frame.w ||
        e.y + e.h > frame.y + frame.h
      )
        continue;
      const key = JSON.stringify([e.role, e.name]);
      rows.set(key, rows.has(key) ? null : e);
    }
    return rows;
  }
  const next = unique(after.elements);
  const moved = new Map<number, ScreenElement>();
  for (const [key, a] of unique(before.elements)) {
    const b = next.get(key);
    if (!a || !b || a.x !== b.x || a.w !== b.w || a.h !== b.h) continue;
    const delta = (a.y - b.y) * direction;
    if (delta < 8) continue;
    // Independently rounded accessibility coordinates can differ by one pixel.
    for (const distance of [delta - 1, delta, delta + 1]) {
      const prior = moved.get(distance);
      if (prior && (prior.y + prior.h <= a.y || a.y + a.h <= prior.y)) return true;
    }
    moved.set(delta, a);
  }
  return false;
}
