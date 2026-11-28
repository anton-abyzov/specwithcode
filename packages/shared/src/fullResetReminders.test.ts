import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  dueFullResetReminders,
  fullResetHint,
  fullResetReminderKey,
  fullResetReminderText,
  fullResetWeekly,
} from "./fullResetReminders.ts";

const HOUR = 60 * 60_000;
const NOW = Date.parse("2026-11-28T21:00:00.000Z");
const iso = (at: number) => DateTime.formatIso(DateTime.makeUnsafe(at));

const credits = (...expiries: Array<[string, number]>) => ({
  availableCount: expiries.length,
  fullResetExpiries: expiries.map(([id, at]) => ({ id, expiresAt: iso(at) })),
});

describe("dueFullResetReminders", () => {
  it("names the 48h stage two days out and the 24h stage one day out", () => {
    const due = dueFullResetReminders(
      credits(["a", NOW + 47 * HOUR], ["b", NOW + 23 * HOUR], ["c", NOW + 72 * HOUR]),
      NOW,
    );
    expect(due).toEqual([
      { creditId: "b", expiresAt: NOW + 23 * HOUR, stage: "24h" },
      { creditId: "a", expiresAt: NOW + 47 * HOUR, stage: "48h" },
    ]);
  });

  it("includes the boundaries and says nothing in the last hour or after expiry", () => {
    expect(dueFullResetReminders(credits(["a", NOW + 48 * HOUR]), NOW)[0]?.stage).toBe("48h");
    expect(dueFullResetReminders(credits(["a", NOW + 24 * HOUR]), NOW)[0]?.stage).toBe("24h");
    expect(dueFullResetReminders(credits(["a", NOW + 30 * 60_000]), NOW)).toEqual([]);
    expect(dueFullResetReminders(credits(["a", NOW - HOUR]), NOW)).toEqual([]);
  });

  it("ignores accounts with nothing available, duplicate ids and missing lists", () => {
    expect(
      dueFullResetReminders({ ...credits(["a", NOW + 10 * HOUR]), availableCount: 0 }, NOW),
    ).toEqual([]);
    expect(dueFullResetReminders({ availableCount: 2 }, NOW)).toEqual([]);
    expect(dueFullResetReminders(null, NOW)).toEqual([]);
    expect(
      dueFullResetReminders(credits(["a", NOW + 10 * HOUR], ["a", NOW + 11 * HOUR]), NOW),
    ).toHaveLength(1);
  });
});

describe("fullResetHint", () => {
  const expiresAt = NOW + 20 * HOUR;
  it("says to use it when much of the weekly is used and it resets after expiry", () => {
    expect(
      fullResetHint(
        { usedPercent: 68, resetsAt: NOW + 4 * 24 * HOUR },
        expiresAt,
        "America/New_York",
      ),
    ).toBe(
      "Weekly is 68% used and starts over December 2, after this reset expires. Using it before then refills the limit now.",
    );
    expect(fullResetHint({ usedPercent: 68, resetsAt: null }, expiresAt)).toBe(
      "Weekly is 68% used. Using the reset before it expires refills the limit now.",
    );
  });
  it("says it gives back little under 20% used", () => {
    expect(fullResetHint({ usedPercent: 12, resetsAt: NOW + 4 * 24 * HOUR }, expiresAt)).toMatch(
      /only 12% used/,
    );
  });
  it("says to keep it when the weekly starts over first", () => {
    expect(
      fullResetHint({ usedPercent: 90, resetsAt: NOW + 10 * HOUR }, expiresAt, "America/New_York"),
    ).toBe(
      "Weekly starts over November 29, before this reset expires, so keep it unless you run out first.",
    );
  });
  it("says nothing without a weekly reading", () => {
    expect(fullResetHint(null, expiresAt)).toBeNull();
  });
});

describe("fullResetWeekly", () => {
  it("reads the live account-wide weekly window", () => {
    expect(
      fullResetWeekly(
        [
          { id: "s", kind: "session", label: "5-hour", usedPercent: 90 },
          { id: "f", kind: "weekly", label: "Weekly · X", usedPercent: 80, modelScope: "x" },
          {
            id: "w",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 26.4,
            resetsAt: iso(NOW + HOUR),
          },
        ],
        NOW,
      ),
    ).toEqual({ usedPercent: 26, resetsAt: NOW + HOUR });
    expect(
      fullResetWeekly(
        [{ id: "w", kind: "weekly", label: "Weekly", usedPercent: 20, resetsAt: iso(NOW - 1) }],
        NOW,
      ),
    ).toBeNull();
  });
});

describe("fullResetReminderText", () => {
  it("names the stage, the expiry and the hint, and never an email", () => {
    const text = fullResetReminderText(
      { expiresAt: Date.parse("2026-11-30T20:15:00.000Z"), stage: "24h" },
      { usedPercent: 68, resetsAt: Date.parse("2026-12-03T15:19:00.000Z") },
      { label: "Codex Pro", timeZone: "America/New_York" },
    );
    expect(text.title).toBe("A full reset expires in 1 day");
    expect(text.body).toBe(
      "Codex Pro: it expires November 30 at 3:15 PM. Weekly is 68% used and starts over December 3, after this reset expires. Using it before then refills the limit now. Use it on the Usage page.",
    );
    expect(text.body).not.toMatch(/@/);
    expect(fullResetReminderKey("codex|k", { creditId: "c1", stage: "48h" })).toBe(
      "full-reset|codex|k|c1|48h",
    );
  });
});
