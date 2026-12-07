// @effect-diagnostics globalDate:off -- Fixed wall-clock dates for time-window cases.
import { describe, expect, it } from "vite-plus/test";

import {
  matchesSearchTerms,
  meaningfulSearchTerms,
  minimumSearchTermMatches,
  rankNamesByMeaning,
  searchTimeWindow,
  stemSearchWord,
} from "./meaningfulSearch.ts";

// Monday, December 7, 2026, 15:00 UTC.
const NOW = new Date(Date.UTC(2026, 11, 7, 15, 0));
const utc = { timeZoneOffsetMinutes: 0 };
const day = (month: number, date: number, hour = 0) => Date.UTC(2026, month, date, hour);

describe("meaningfulSearchTerms", () => {
  it("keeps the subject of a spoken sentence", () => {
    expect(
      meaningfulSearchTerms("The thread where we fixed the iPhone notifications last week"),
    ).toEqual(["fix", "iphone", "notification"]);
    expect(meaningfulSearchTerms("um, find the project about voice search please")).toEqual([
      "voice",
      "search",
    ]);
    expect(meaningfulSearchTerms("what did I do 3 days ago with the release script")).toEqual([
      "release",
      "script",
    ]);
  });

  it("keeps typed words, digits and short known roots", () => {
    expect(meaningfulSearchTerms("1702 db pr")).toEqual(["1702", "db", "pr"]);
    expect(meaningfulSearchTerms("thread")).toEqual([]);
    expect(meaningfulSearchTerms("the one where we")).toEqual([]);
    expect(meaningfulSearchTerms("ne%le")).toEqual([]);
    expect(meaningfulSearchTerms("yesterday")).toEqual([]);
  });

  it("stems common endings", () => {
    expect(
      [
        "fixes",
        "fixing",
        "fixed",
        "stopped",
        "queries",
        "query",
        "querying",
        "dependencies",
        "installed",
        "status",
        "play",
      ].map(stemSearchWord),
    ).toEqual([
      "fix",
      "fix",
      "fix",
      "stop",
      "quer",
      "quer",
      "quer",
      "dependenc",
      "install",
      "status",
      "play",
    ]);
  });

  it("matches every form of a stemmed word", () => {
    expect(
      matchesSearchTerms("bump the dependencies", meaningfulSearchTerms("update dependency")),
    ).toBe(2);
    expect(matchesSearchTerms("slow queries", meaningfulSearchTerms("query"))).toBe(1);
    expect(
      matchesSearchTerms("Where is the one config file", meaningfulSearchTerms("the one where we")),
    ).toBe(0);
  });
});

describe("matchesSearchTerms", () => {
  const terms = meaningfulSearchTerms("fixed the iPhone notifications");

  it("matches paraphrases through stems and synonyms", () => {
    expect(matchesSearchTerms("Repair push alerts on iOS", terms)).toBe(3);
    expect(matchesSearchTerms("The bug where mobile toasts never notify", terms)).toBe(3);
    expect(matchesSearchTerms("Android notification sounds", terms)).toBe(1);
    expect(matchesSearchTerms("Kitchen renovation budget", terms)).toBe(0);
  });

  it("matches word starts only and keeps short roots whole", () => {
    expect(matchesSearchTerms("prefix suffix", ["fix"])).toBe(0);
    expect(matchesSearchTerms("open the PR", ["merg"])).toBe(1);
    expect(matchesSearchTerms("price list", ["merg"])).toBe(0);
    expect(matchesSearchTerms("machine setup", ["desktop"])).toBe(0);
    expect(matchesSearchTerms("mac setup", ["desktop"])).toBe(1);
  });

  it("needs most terms of a sentence", () => {
    expect([1, 2, 3, 4, 5].map(minimumSearchTermMatches)).toEqual([1, 2, 2, 2, 3]);
  });
});

describe("searchTimeWindow", () => {
  const contains = (query: string, at: number) => {
    const window = searchTimeWindow(query, NOW, utc);
    return window !== null && at >= window.fromMs && at <= window.toMs;
  };

  it("reads relative days and weeks", () => {
    expect(contains("yesterday", day(11, 6, 12))).toBe(true);
    expect(contains("yesterday", day(11, 4, 12))).toBe(false);
    expect(contains("today", day(11, 7, 9))).toBe(true);
    expect(contains("last week", day(11, 2, 12))).toBe(true);
    expect(contains("last week", day(10, 25, 12))).toBe(false);
    expect(contains("this week", day(11, 7, 10))).toBe(true);
    expect(contains("3 days ago", day(11, 4, 12))).toBe(true);
    expect(contains("three days ago", day(11, 1, 12))).toBe(false);
    expect(contains("two weeks ago", day(10, 23, 12))).toBe(true);
    expect(contains("in the last 2 days", day(11, 6, 1))).toBe(true);
    expect(contains("recently", day(11, 3))).toBe(true);
  });

  it("reads weekdays and months", () => {
    // Today is Monday; "last Friday" is December 4.
    expect(contains("on Friday", day(11, 4, 12))).toBe(true);
    expect(contains("last Monday", day(10, 30, 12))).toBe(true);
    expect(contains("in November", day(10, 15))).toBe(true);
    expect(contains("in November", day(11, 5))).toBe(false);
    expect(contains("last month", day(10, 10))).toBe(true);
    // "in March" is last March, not a future one.
    expect(contains("in March", day(2, 10))).toBe(true);
  });

  it("ignores queries without time words", () => {
    expect(searchTimeWindow("may we ship the March build", NOW, utc)).toBeNull();
    expect(searchTimeWindow("iphone notifications", NOW, utc)).toBeNull();
  });

  it("uses the given time zone for day edges", () => {
    // 01:00 on December 7 in UTC is still December 6 in New York (UTC-5).
    const newYork = searchTimeWindow("today", NOW, { timeZoneOffsetMinutes: 300 })!;
    expect(newYork.fromMs).toBe(day(11, 7, 5) - 3 * 3_600_000);
  });
});

describe("rankNamesByMeaning", () => {
  const projects = ["Kitchen remodel", "specwithcode", "iOS push alerts", "Notification sounds"];

  it("ranks names by meaning and keeps exact matches first", () => {
    expect(
      rankNamesByMeaning(projects, (name) => name, "the iPhone notifications project"),
    ).toEqual(["iOS push alerts"]);
    expect(rankNamesByMeaning(projects, (name) => name, "spec")).toEqual(["specwithcode"]);
    expect(rankNamesByMeaning(projects, (name) => name, "")).toEqual(projects);
  });
});
