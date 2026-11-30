import { describe, expect, it } from "vite-plus/test";

import {
  formatCountdown,
  formatResetMoment,
  resetBannerModel,
  resetPlan,
  spentNote,
} from "./resetBanner.logic";

const zone = { timeZone: "America/New_York", locale: "en-US" } as const;
// November 30, 2026 at 1:19 PM EST.
const now = Date.parse("2026-11-30T18:19:00.000Z");
const nov30 = "2026-11-30T20:15:00.000Z"; // 3:15 PM EST
const dec1 = "2026-12-01T22:44:00.000Z"; // 5:44 PM EST
const weeklyDec3 = Date.parse("2026-12-03T15:19:00.000Z"); // 10:19 AM EST

const model = (overrides: Partial<Parameters<typeof resetBannerModel>[0]> = {}) =>
  resetBannerModel({
    expiring: [
      { id: "c1", expiresAt: nov30 },
      { id: "c2", expiresAt: dec1 },
    ],
    available: 4,
    laterExpiresAt: Date.parse("2026-12-12T22:38:00.000Z"),
    weekly: { usedPercent: 61, resetsAt: weeklyDec3 },
    clock: { now, ...zone },
    ...overrides,
  })!;

describe("reset banner", () => {
  it("shows each expiring reset on its own row with time, zone and countdown", () => {
    const { rows } = model();
    expect(rows.map((row) => [row.ordinal, row.when, row.countdown, row.next])).toEqual([
      [1, "Mon, Nov 30 at 3:15 PM EST", "1 h 56 min left", true],
      [2, "Tue, Dec 1 at 5:44 PM EST", "1 d 4 h 25 min left", false],
    ]);
  });

  it("says Use reset spends one reset and the rest stay banked", () => {
    const banner = model();
    expect(banner.title).toBe("2 full resets expire within 48 hours");
    expect(banner.explain).toContain("Use reset spends one reset, the one that expires first");
    expect(banner.explain).toContain("The others stay banked");
    expect(banner.laterNote).toBe(
      "2 more resets banked, the next expiring Sat, Dec 12 at 5:38 PM EST.",
    );
  });

  it("names what the confirmation spends, what the limit becomes and what stays banked", () => {
    expect(model().confirm).toEqual({
      title: "Use reset 1 now?",
      spends: "Spends 1 reset: reset 1, which expires Mon, Nov 30 at 3:15 PM EST.",
      limit: "Weekly goes from 61% used to 0% used (100% left) right away.",
      banked:
        "3 resets stay banked; the next expires Tue, Dec 1 at 5:44 PM EST. This does not use them.",
    });
  });

  it("does not promise a specific reset when the host lets Codex pick", () => {
    const banner = model({ exact: false });
    expect(banner.useLabel).toBe("Use 1 reset");
    expect(banner.explain).toContain("Codex picks which: usually the one that expires first");
    expect(banner.confirm).toEqual({
      title: "Use 1 reset now?",
      spends:
        "Spends 1 reset, and Codex picks which, usually the one that expires first (Mon, Nov 30 at 3:15 PM EST). SpecWithCode on this account's machine cannot choose it; update it to choose exactly.",
      limit: "Weekly goes from 61% used to 0% used (100% left) right away.",
      banked: "3 resets stay banked. This does not use them.",
    });
  });

  it("names the reset that was used, or says Codex chose", () => {
    const before = model().rows;
    expect(spentNote({ before, after: [before[1]!], exactId: "c1", now })).toBe(
      "Used the reset that would have expired Mon, Nov 30 at 3:15 PM EST. Your weekly limit is back to 100%.",
    );
    // Codex picked: the one that left the list is the one used.
    expect(spentNote({ before, after: [before[0]!], exactId: null, now })).toBe(
      "Used the reset that would have expired Tue, Dec 1 at 5:44 PM EST. Your weekly limit is back to 100%.",
    );
    // Nothing visibly left the list (the used one was banked further out).
    expect(spentNote({ before, after: before, exactId: null, now })).toBe(
      "Used 1 reset; Codex chose which. Your weekly limit is back to 100%.",
    );
  });

  it("suggests one reset today and the next tomorrow, never both at once", () => {
    expect(model().plan).toBe(
      "Weekly is 61% used and starts over Thu, Dec 3 at 10:19 AM EST. Suggested: use reset 1 before 3:15 PM EST today. Then use reset 2 before 5:44 PM EST tomorrow, after you have used the limit again. Using both at once gives back almost nothing the second time.",
    );
  });

  it("says to keep them when the weekly limit starts over first, and to wait when little is used", () => {
    const rows = [{ ordinal: 1, expiresAt: Date.parse(dec1) }];
    expect(
      resetPlan(rows, { usedPercent: 90, resetsAt: Date.parse(nov30) }, { now, ...zone }),
    ).toBe(
      "Weekly starts over Mon, Nov 30 at 3:15 PM EST before these expire, so keep them for when you run out.",
    );
    expect(resetPlan(rows, { usedPercent: 8, resetsAt: weeklyDec3 }, { now, ...zone })).toBe(
      "Weekly is only 8% used, so a reset now gives back little. Use reset 1 once you run low, before 5:44 PM EST tomorrow.",
    );
    expect(resetPlan(rows, null, { now, ...zone })).toBe(
      "Use one reset when you run low, the one that expires first, before 5:44 PM EST tomorrow.",
    );
  });

  it("handles one reset and nothing banked after it", () => {
    const one = model({
      expiring: [{ id: "c1", expiresAt: nov30 }],
      available: 1,
      laterExpiresAt: null,
    });
    expect(one.title).toBe("1 full reset expires within 48 hours");
    expect(one.laterNote).toBeNull();
    expect(one.confirm.banked).toBe("No resets stay banked after this one.");
    expect(
      resetBannerModel({
        ...{ expiring: [], available: 0, laterExpiresAt: null, weekly: null },
        clock: { now },
      }),
    ).toBeNull();
  });

  it("formats moments and countdowns", () => {
    expect(formatResetMoment(Date.parse(nov30), { now, timeZone: "UTC", locale: "en-US" })).toBe(
      "Mon, Nov 30 at 8:15 PM UTC",
    );
    expect(formatCountdown(12 * 60_000)).toBe("12 min left");
    expect(formatCountdown(2 * 24 * 3_600_000)).toBe("2 d left");
    expect(formatCountdown(0)).toBe("expired");
    expect(formatCountdown(24 * 3_600_000 + 59 * 60_000)).toBe("1 d 0 h 59 min left");
  });

  it("says tomorrow for the next calendar day across a clock change", () => {
    // 11:30 PM EST on Saturday, March 7, 2026; clocks go forward on Sunday, March 8.
    const sat = Date.parse("2026-03-08T04:30:00.000Z");
    const sunNight = Date.parse("2026-03-09T03:30:00.000Z"); // Sun 11:30 PM EDT
    const monEarly = Date.parse("2026-03-09T04:15:00.000Z"); // Mon 12:15 AM EDT
    const plan = (at: number) =>
      resetPlan([{ ordinal: 1, expiresAt: at }], null, { now: sat, ...zone });
    expect(plan(sunNight)).toContain("before 11:30 PM EDT tomorrow");
    expect(plan(monEarly)).toContain("before 12:15 AM EDT on Mon, Mar 9");
  });
});
