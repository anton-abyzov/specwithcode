import { describe, expect, it } from "vite-plus/test";
import { handwrite, handwriteCommands } from "./handwriting.ts";
import { LIVE_AGENT_MAX_GESTURE_MS, LIVE_AGENT_MAX_STROKES } from "./limits.ts";
import { readAgentCommand } from "./protocol.ts";
import { gestureMs, strokeLength } from "./strokes.ts";

const box = { x: 120, y: 120, w: 760, h: 300 };

describe("handwriting", () => {
  it("writes inside the box, the same way every time, in whole pixels", () => {
    const strokes = handwrite("HELLO", box);
    expect(handwrite("HELLO", box)).toEqual(strokes);
    for (const p of strokes.flat()) {
      expect(Number.isInteger(p.x) && Number.isInteger(p.y)).toBe(true);
      expect(p.x >= box.x - 1 && p.x <= box.x + box.w + 1).toBe(true);
      expect(p.y >= box.y - 1 && p.y <= box.y + box.h + 1).toBe(true);
    }
    expect(handwrite("HELLO", { ...box, x: 200 })).not.toEqual(strokes);
  });

  it("draws every mark long enough not to be a click, dots included", () => {
    for (const stroke of handwrite("OK. YES! 3:30", { x: 10, y: 10, w: 400, h: 30 }))
      expect(stroke.length >= 2 && strokeLength(stroke) >= 8).toBe(true);
  });

  it("refuses words it cannot write, so the model can type them instead", () => {
    expect(() => handwrite("café", box)).toThrow("no handwriting for 'é'");
    expect(() => handwrite("HELLO", { x: 0, y: 0, w: 40, h: 8 })).toThrow("too small");
    expect(() => handwrite("A".repeat(81), box)).toThrow("at most 80");
    expect(() => handwrite("A\nB\nC\nD", box)).toThrow("at most 3 lines");
    expect(() => handwrite("HI", box, { slant: 45 })).toThrow("slant");
  });

  it("splits a long text into draw commands that each fit one step", () => {
    const text = "THE QUICK BROWN FOX JUMPS OVER\nTHE LAZY DOG 0123456789 ?!+=/";
    const commands = handwriteCommands(text, { x: 10, y: 10, w: 1200, h: 400 });
    expect(commands.length).toBeGreaterThan(1);
    expect(commands.flatMap((c) => c.strokes)).toEqual(
      handwrite(text, { x: 10, y: 10, w: 1200, h: 400 }),
    );
    for (const c of commands) {
      expect(c.strokes.length).toBeLessThanOrEqual(LIVE_AGENT_MAX_STROKES);
      expect(gestureMs(c)).toBeLessThanOrEqual(LIVE_AGENT_MAX_GESTURE_MS);
      expect(readAgentCommand(c)).not.toBeNull();
    }
  });
});
