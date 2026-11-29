import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { formatViewerDate, viewerIso } from "./viewerDate";

const NOW = new Date("2026-11-28T12:00:00Z");

describe("formatViewerDate", () => {
  it.each([null, undefined, "", "not a date", "2026-13-45T99:00:00Z"])(
    "returns null for %j",
    (input) => {
      expect(formatViewerDate(input, NOW)).toBeNull();
    },
  );

  it("shows month and day for a date in the current year", () => {
    const iso = "2026-10-15T12:00:00Z";
    const expected = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(
      new Date(iso),
    );
    expect(formatViewerDate(iso, NOW)).toBe(expected);
    expect(formatViewerDate(iso, NOW)).not.toContain("2026");
  });

  it("adds the year for a date in another year", () => {
    const iso = "2025-10-15T12:00:00Z";
    const expected = new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
    }).format(new Date(iso));
    expect(formatViewerDate(iso, NOW)).toBe(expected);
    expect(formatViewerDate(iso, NOW)).toContain("2025");
  });
});

describe("viewerIso", () => {
  it("returns null for a missing value", () => {
    expect(viewerIso(null)).toBeNull();
    expect(viewerIso(undefined)).toBeNull();
  });

  it("passes text through as it is", () => {
    expect(viewerIso("2026-10-15T12:00:00.000Z")).toBe("2026-10-15T12:00:00.000Z");
    expect(viewerIso("anything")).toBe("anything");
  });

  it("formats a DateTime as ISO text", () => {
    const value = DateTime.makeUnsafe("2026-10-15T12:34:56.000Z");
    expect(viewerIso(value)).toBe("2026-10-15T12:34:56.000Z");
  });
});
