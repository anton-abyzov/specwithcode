import { describe, expect, it } from "vite-plus/test";

import { screenViewerStatsLine } from "./screenViewer.logic";

const fps = (line: string) => line.split(" · ")[0];

describe("screenViewerStatsLine (1519)", () => {
  it("counts frames over the time they span early in a view, not a fixed 5 s", () => {
    // Ten frames a second for the first second.
    const drawnAt = Array.from({ length: 10 }, (_, index) => 1_000 + index * 100);
    expect(fps(screenViewerStatsLine({ drawnAt, bytes: 0 }, 2_000))).toBe("10.0 fps");
  });

  it("counts over 5 s once the frames span that long", () => {
    const drawnAt = Array.from({ length: 25 }, (_, index) => 10_000 + index * 200);
    // At 15 s the frame from 10 s has just left: 24 frames over the 4.8 s since 10.2 s.
    expect(fps(screenViewerStatsLine({ drawnAt, bytes: 0 }, 15_000))).toBe("5.0 fps");
    // Frames older than 5 s no longer count: 4 frames in the 4.8 s since the oldest left.
    expect(fps(screenViewerStatsLine({ drawnAt, bytes: 0 }, 19_000))).toBe("0.8 fps");
  });

  it("reads one frame, or none, over 5 s", () => {
    expect(fps(screenViewerStatsLine({ drawnAt: [1_000], bytes: 0 }, 1_100))).toBe("0.2 fps");
    expect(fps(screenViewerStatsLine({ drawnAt: [], bytes: 0 }, 1_100))).toBe("0.0 fps");
  });

  it("names the size, the machine's times, input to picture and the route", () => {
    const line = screenViewerStatsLine({ drawnAt: [0, 500], bytes: 200 * 1024 }, 1_000, {
      route: "lan",
      input: { p50: 40.4, p95: 120.6, count: 3 },
    });
    expect(line).toBe("2.0 fps · 200 KB · input 40/121 ms · lan");
  });
});
