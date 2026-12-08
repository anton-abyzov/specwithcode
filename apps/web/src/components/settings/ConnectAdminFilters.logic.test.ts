import { describe, expect, it } from "vite-plus/test";

import { englishPhrase } from "~/i18n";
import {
  adminFilterParams,
  parseAdminAccountsView,
  readDates,
  readRange,
  viewChips,
  viewFilters,
  viewWith,
  viewWithoutFilters,
  writeRange,
} from "./ConnectAdminFilters.logic";

const NOW = Date.parse("2026-12-08T12:00:00.000Z");

describe("the Accounts view in the URL", () => {
  it("reads ranges as at least, at most, between or exactly", () => {
    expect(readRange("2-")).toEqual({ min: 2, max: null });
    expect(readRange("-3")).toEqual({ min: null, max: 3 });
    expect(readRange("2-5")).toEqual({ min: 2, max: 5 });
    expect(readRange("2")).toEqual({ min: 2, max: 2 });
    for (const bad of ["-", "5-2", "a-", "2.5-", "", "1-2-3", "2000000-", "-9999999"]) {
      expect(readRange(bad)).toBeNull();
    }
    expect(writeRange({ min: 2, max: null })).toBe("2-");
    expect(writeRange({ min: 4, max: 4 })).toBe("4");
    expect(writeRange({ min: null, max: null })).toBeUndefined();
  });

  it("reads dates as the last N days or a date range", () => {
    expect(readDates("7d")).toEqual({ kind: "days", days: 7 });
    expect(readDates("2026-12-01..2026-12-08")).toEqual({
      kind: "between",
      from: "2026-12-01",
      to: "2026-12-08",
    });
    expect(readDates("..2026-12-08")).toEqual({ kind: "between", from: null, to: "2026-12-08" });
    for (const bad of ["0d", "..", "2026-12-08..2026-12-01", "yesterday", "2026-13-45.."]) {
      expect(readDates(bad)).toBeNull();
    }
  });

  it("keeps only the values it can read, so a hand-edited URL cannot break the page", () => {
    expect(
      parseAdminAccountsView({
        machines: "2-",
        phones: "lots",
        founder: "1-50",
        plan: "gold",
        limit: 10,
        seen: "7d",
        joined: "2026-12-01..",
        by: "machines",
        dir: "sideways",
        project: "kept-by-settings",
      }),
    ).toEqual({
      machines: "2-",
      founder: "1-50",
      limit: "10",
      seen: "7d",
      joined: "2026-12-01..",
      by: "machines",
    });
  });

  it("turns the view into the relay's filter, days relative to now", () => {
    expect(
      adminFilterParams(
        { machines: "2-", phones: "-0", founder: "1-50", plan: "founder", seen: "7d" },
        NOW,
      ),
    ).toEqual({
      machinesMin: "2",
      phonesMax: "0",
      founder: "yes",
      founderMin: "1",
      founderMax: "50",
      plan: "founder",
      lastSeenFrom: "2026-12-01T12:00:00.000Z",
    });
    expect(adminFilterParams({ founder: "no", by: "last_seen" }, NOW)).toEqual({
      founder: "no",
      sort: "last_seen",
      order: "desc",
    });
    expect(adminFilterParams({}, NOW)).toEqual({});
  });

  it("includes the whole end day of a date range, in the reader's time zone", () => {
    const params = adminFilterParams({ joined: "2026-12-01..2026-12-08" }, NOW);
    expect(params.firstSeenFrom).toBe(new Date(2026, 11, 1).toISOString());
    expect(params.firstSeenBefore).toBe(new Date(2026, 11, 9).toISOString());
  });

  it("names each filter as a chip and clears filters but keeps the sort", () => {
    const view = parseAdminAccountsView({
      seen: "7d",
      machines: "2-",
      founder: "yes",
      plan: "free",
      by: "machines",
    });
    expect(viewChips(englishPhrase, view, (date) => date).map((chip) => chip.label)).toEqual([
      "Machines: 2 or more",
      "Founders only",
      "Plan: Free plan",
      "Last seen: last 7 days",
    ]);
    expect(
      viewChips(englishPhrase, { founder: "3-9", limit: "-5" }, (date) => date).map(
        (chip) => chip.label,
      ),
    ).toEqual(["Founder: #3 to #9", "Machine limit: at most 5"]);
    expect(viewFilters(view)).toBe(true);
    expect(viewWithoutFilters(view)).toEqual({ by: "machines" });
    expect(viewFilters(viewWithoutFilters(view))).toBe(false);
    expect(viewWith(view, "machines", undefined).machines).toBeUndefined();
    expect(viewWith({}, "phones", "1-").phones).toBe("1-");
  });
});
