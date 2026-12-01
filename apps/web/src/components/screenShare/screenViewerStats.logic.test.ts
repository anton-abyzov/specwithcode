import { describe, expect, it } from "vite-plus/test";

import { screenViewerStatsLine } from "./screenViewer.logic";

const fps = (line: string) => line.split(" · ")[0];

describe("screenViewerStatsLine (1519)", () => {
  it("counts frames over the time they span early in a view, not a fixed 5 s", () => {
    // Ten frames a second for the first second.
    const drawnAt = Array.from({ length: 10 }, (_, index) => 1_000 + index * 100);
    expect(fps(screenViewerStatsLine({ drawnAt, bytes: 0 }, 1_900))).toBe("10.0 fps");
  });

  it("does not read high right after a frame", () => {
    // Two frames 200 ms apart, read as the second one lands: 5 a second, not 10.
    expect(fps(screenViewerStatsLine({ drawnAt: [1_000, 1_200], bytes: 0 }, 1_200))).toBe(
      "5.0 fps",
    );
  });

  it("counts over 5 s once the frames span that long", () => {
    const drawnAt = Array.from({ length: 25 }, (_, index) => 10_000 + index * 200);
    // Read as the last frame lands: the frame from 10 s has left, 23 gaps over 4.6 s.
    expect(fps(screenViewerStatsLine({ drawnAt, bytes: 0 }, 14_800))).toBe("5.0 fps");
    // The picture stopped changing: 3 gaps in the 4.8 s since the oldest recent frame.
    expect(fps(screenViewerStatsLine({ drawnAt, bytes: 0 }, 19_000))).toBe("0.6 fps");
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
    expect(line).toBe("1.0 fps · 200 KB · input 40/121 ms · lan");
  });

  it("names the machine's prepare time between capture and encode, when it sent one (AC-28)", () => {
    const header = {
      seq: 1,
      displayId: "1",
      width: 2560,
      height: 1440,
      stats: { grabMs: 30, prepMs: 7, encodeMs: 12, quality: 70, confirmMs: 95 },
    };
    expect(
      screenViewerStatsLine({ drawnAt: [0, 500], bytes: 100 * 1024, header }, 1_000, {
        route: "relay",
      }),
    ).toBe(
      "1.0 fps · 100 KB · 95 ms · 2560x1440 · capture 30 ms · prepare 7 ms · encode 12 ms · q70 · relay",
    );
    // An older machine sends no prepare time: the segment is left out.
    const { prepMs: _prep, ...older } = header.stats;
    expect(
      screenViewerStatsLine(
        { drawnAt: [0, 500], bytes: 100 * 1024, header: { ...header, stats: older } },
        1_000,
      ),
    ).toBe("1.0 fps · 100 KB · 95 ms · 2560x1440 · capture 30 ms · encode 12 ms · q70");
  });
});
