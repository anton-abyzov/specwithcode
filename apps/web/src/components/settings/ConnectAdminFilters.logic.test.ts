import { describe, expect, it } from "vite-plus/test";

import {
  type AdminAccountsView,
  adminFilterParams,
  parseAdminAccountsView,
  QUICK_FILTERS,
  quickFiltersOn,
  readDates,
  readRange,
  withQuickFilters,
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
});

describe("the quick filters", () => {
  it("are values the URL keeps and the relay reads", () => {
    for (const quick of QUICK_FILTERS) {
      const view = { [quick.field]: quick.value };
      expect(parseAdminAccountsView(view)).toEqual(view);
      expect(Object.keys(adminFilterParams(view, NOW)).length).toBeGreaterThan(0);
    }
    expect(adminFilterParams({ machines: "2-", phones: "1-" }, NOW)).toMatchObject({
      machinesMin: "2",
      phonesMin: "1",
    });
  });

  it("are on only for their exact value", () => {
    expect(quickFiltersOn({ machines: "2-", seen: "7d", plan: "free" })).toEqual([
      "machines",
      "seen",
    ]);
    expect(quickFiltersOn({ machines: "3-", seen: "30d", founder: "no" })).toEqual([]);
  });

  it("turn on and off without touching other filters or a custom value", () => {
    const view: AdminAccountsView = { plan: "free", machines: "3-", by: "machines" };
    // Turning one on keeps a custom value of another field.
    expect(withQuickFilters(view, ["founder"])).toEqual({ ...view, founder: "yes" });
    // Turning off a quick filter that is not on leaves the custom value alone.
    expect(withQuickFilters(view, [])).toEqual(view);
    // Pressing a quick filter replaces a custom value of the same field.
    expect(withQuickFilters(view, ["machines"])).toEqual({ ...view, machines: "2-" });
    expect(withQuickFilters({ founder: "1-50" }, ["founder"])).toEqual({ founder: "yes" });
    expect(withQuickFilters({ seen: "7d", joined: "7d" }, ["joined"])).toEqual({ joined: "7d" });
  });
});
