import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vite-plus/test";
import { PersiMark } from "../PersiMark";
import { AskPersiMark } from "./AskPersiMark";
import { JARVIS_MARK, JARVIS_MARK_SMALL, JARVIS_TONES } from "./askPersiMarkPaths";

const MASTERS = import.meta.glob<string>("../../../../../assets/brand/persi-jarvis/*.svg", {
  query: "?raw",
  import: "default",
  eager: true,
});
const master = (name: string) => MASTERS[`../../../../../assets/brand/persi-jarvis/${name}`]!;
const outlines = (svg: string) => [...svg.matchAll(/ d="([^"]+)"/g)].map((match) => match[1]);
const numbers = (d: string) => [...d.matchAll(/-?\d*\.?\d+/g)].map((match) => Number(match[0]));

// askPersiMarkPaths.ts and the masters come from one generator. If one changes, both must.
it("draws the Persi Jarvis masters on their own pixel grid in Persi's colours", () => {
  for (const [shape, light, dark, mono] of [
    [JARVIS_MARK, "mark-light.svg", "mark-dark.svg", "mono.svg"],
    [JARVIS_MARK_SMALL, "mark-small-light.svg", "mark-small-dark.svg", "mono-small.svg"],
  ] as const) {
    const grid = shape.viewBox.w;
    for (const [name, tone] of [
      [light, JARVIS_TONES.light],
      [dark, JARVIS_TONES.dark],
    ] as const) {
      const svg = master(name);
      expect(svg).toContain(`viewBox="0 0 ${grid} ${grid}"`);
      expect(outlines(svg)).toEqual([shape.bubble, shape.cursor]);
      expect(svg).toContain(`fill="${tone.bubble}"`);
      expect(svg).toContain(`fill="${tone.cursor}"`);
    }
    expect(outlines(master(mono))).toEqual([shape.bubble + shape.cursor]);
    // The round of the bubble sits on whole pixels, and every outline stays on the grid.
    const { cx, cy, r } = shape.circle;
    for (const edge of [cx - r, cx + r, cy - r, cy + r]) expect(Number.isInteger(edge)).toBe(true);
    for (const d of [shape.bubble, shape.cursor, shape.voice]) {
      for (const n of numbers(d)) expect(n).toBeLessThanOrEqual(grid);
    }
  }
});

it("swaps the pointer for voice bars while listening and turns gold while acting", () => {
  const idle = renderToStaticMarkup(<AskPersiMark />);
  expect(idle.match(/data-chevron=""/g)).toHaveLength(2);
  expect(idle).not.toContain("data-voice");
  expect(idle).toContain(JARVIS_TONES.light.bubble);
  const listening = renderToStaticMarkup(<AskPersiMark state="listening" />);
  expect(listening.match(/data-voice=""/g)).toHaveLength(2);
  expect(listening).toContain(JARVIS_MARK.voice);
  // The pointer group stays, hidden, so a caller's lean and flight still find it.
  expect(
    listening.match(/data-chevron="" style="transform-box:view-box" opacity="0"/g),
  ).toHaveLength(2);
  const active = renderToStaticMarkup(<AskPersiMark state="active" />);
  expect(active).toContain(JARVIS_TONES.light.activeBubble);
  expect(active).toContain(JARVIS_TONES.dark.activeBubble);
  expect(active).not.toContain(`fill="${JARVIS_TONES.light.bubble}"`);
  const small = renderToStaticMarkup(<AskPersiMark small pointerAway />);
  expect(small).toContain(`viewBox="0 0 16 16"`);
  expect(small).toContain(JARVIS_MARK_SMALL.bubble);
  expect(small.match(/opacity="0"/g)).toHaveLength(2);
  const persi = outlines(renderToStaticMarkup(<PersiMark ground="light" />));
  expect(persi).not.toContain(JARVIS_MARK.cursor);
  expect(persi).not.toContain(JARVIS_MARK.bubble);
});
