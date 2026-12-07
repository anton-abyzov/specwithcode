import { describe, expect, it } from "vite-plus/test";

import {
  applyMeaningRanks,
  filterByFinderQuery,
  finderContentLookupQuery,
  finderThreadKeys,
  type FinderContentMatch,
  rankProjectsByMeaning,
  rankThreadsByMeaning,
  threadActiveInWindow,
} from "./finderSearch";

// Frozen clock: Monday, December 7, 2026, noon local time.
const NOW = new Date(2026, 11, 7, 12);
const at = (month: number, day: number) => new Date(2026, month - 1, day, 10).toISOString();

const thread = (id: string, title: string, created: string, updated = created) => ({
  environmentId: "env-a",
  id,
  title,
  createdAt: created,
  updatedAt: updated,
});

// Synthetic histories: the target, a same-topic distractor from September,
// an unrelated thread from last week, and two threads found only by content.
const target = thread("t-fix", "Fix iPhone notification badge", at(12, 2), at(12, 3));
const oldDistractor = thread("t-old", "iPhone notification design", at(9, 10), at(9, 12));
const unrelated = thread("t-android", "Android build cache", at(12, 3));
const contentRecent = thread("t-triage", "Morning triage", at(12, 1));
const contentOld = thread("t-cleanup", "Old cleanup", at(8, 4));
const threads = [unrelated, oldDistractor, contentOld, target, contentRecent];

const match = (threadId: string, projectId: string, messageAt: string): FinderContentMatch => ({
  environmentId: "env-a",
  threadId,
  projectId,
  messageCreatedAt: messageAt,
});
// Server order, as returned: the old one first, to prove the time clue reorders and nothing else does.
const contentMatches = [
  match("t-cleanup", "p-app", at(8, 4)),
  match("t-triage", "p-app", at(12, 1)),
];

describe("rankThreadsByMeaning", () => {
  it("finds the thread a spoken sentence describes, ahead of an older thread on the same topic", () => {
    const ranked = rankThreadsByMeaning({
      threads,
      query: "the thread where we fixed the iPhone notifications last week",
      now: NOW,
      contentMatches,
    });
    expect(ranked.map((entry) => entry.id)).toEqual(["t-fix", "t-triage", "t-old", "t-cleanup"]);
  });

  it("without a time clue keeps title meaning first and the server's content order after it", () => {
    const ranked = rankThreadsByMeaning({
      threads,
      query: "iphone notifications",
      now: NOW,
      contentMatches,
    });
    // Both titles carry both words (stems): input order breaks the tie; content keeps server order.
    expect(ranked.map((entry) => entry.id)).toEqual(["t-old", "t-fix", "t-cleanup", "t-triage"]);
  });

  it("does not match a sentence on one stray word", () => {
    const ranked = rankThreadsByMeaning({
      threads,
      query: "where did we fix the android notifications on iphone",
      now: NOW,
    });
    // "Android build cache" shares only "android" of four meaningful words.
    expect(ranked.map((entry) => entry.id)).not.toContain("t-android");
  });

  it("leaves out exact matches the caller lists first, and threads it does not list", () => {
    const ranked = rankThreadsByMeaning({
      threads: [target, contentRecent],
      query: "iphone notifications",
      now: NOW,
      contentMatches: [...contentMatches, match("t-hidden", "p-app", at(12, 2))],
      exclude: new Set(["env-a\u0000t-fix"]),
    });
    expect(ranked.map((entry) => entry.id)).toEqual(["t-triage"]);
  });

  it("lists the threads active in the window for a time-only query", () => {
    const ranked = rankThreadsByMeaning({ threads, query: "last week", now: NOW });
    expect(ranked.map((entry) => entry.id)).toEqual(["t-android", "t-fix", "t-triage"]);
  });
});

describe("threadActiveInWindow", () => {
  it("counts a thread whose life overlaps the window", () => {
    const window = { fromMs: Date.parse(at(12, 1)), toMs: Date.parse(at(12, 6)) };
    expect(threadActiveInWindow(thread("x", "x", at(11, 20), at(12, 2)), window)).toBe(true);
    expect(threadActiveInWindow(thread("x", "x", at(11, 20), at(11, 25)), window)).toBe(false);
    expect(
      threadActiveInWindow({ ...thread("x", "x", "not a date"), updatedAt: undefined }, window),
    ).toBe(false);
  });
});

describe("rankProjectsByMeaning", () => {
  const projects = [
    { key: "p-umb", name: "specweave-umb" },
    { key: "p-app", name: "SpecWithCode app" },
    { key: "p-football", name: "Football sim" },
  ];
  const rank = (query: string, matches: ReadonlyArray<FinderContentMatch> = []) =>
    rankProjectsByMeaning({
      projects,
      query,
      now: NOW,
      name: (project) => project.name,
      memberKeys: (project) => [`env-a:${project.key}`],
      contentMatches: matches,
    }).map((project) => project.key);

  it("finds a project named in a sentence", () => {
    expect(rank("open the football project")).toEqual(["p-football"]);
  });

  it("adds projects whose threads the query reaches, after name matches", () => {
    expect(rank("football and iphone notifications", contentMatches)).toEqual([
      "p-football",
      "p-app",
    ]);
  });

  it("keeps a typed two-word query narrow", () => {
    // Two typed words need both in the name, unless the name itself is one or two words long.
    expect(rank("fix login")).toEqual([]);
    expect(rank("specwithcode app")).toEqual(["p-app"]);
  });

  it("finds nothing for unrelated words", () => {
    expect(rank("quarterly tax return")).toEqual([]);
  });
});

describe("applyMeaningRanks", () => {
  it("ranks the reached items below every word match, in the order given", () => {
    const items = [{ value: "a" }, { value: "b" }, { value: "c" }];
    const ranked = applyMeaningRanks(items, ["c", "a"]);
    expect(ranked[1]).toBe(items[1]);
    const rankOf = (value: string) =>
      (ranked.find((item) => item.value === value) as { meaningRank?: number }).meaningRank!;
    expect(rankOf("c")).toBeGreaterThan(rankOf("a"));
    expect(rankOf("a")).toBeLessThan(0);
  });
});

describe("filterByFinderQuery", () => {
  const rows = [
    { title: "Android build cache", project: "SpecWithCode app" },
    { title: "Fix iPhone notification badge", project: "SpecWithCode app" },
    { title: "Morning triage", project: "specweave-umb" },
  ];
  const find = (query: string, contentTitles: ReadonlyArray<string> = []) =>
    filterByFinderQuery(rows, query, {
      kind: "thread",
      texts: (row) => [row.title, row.project],
      contentMatch: (row) => contentTitles.includes(row.title),
    }).map((row) => row.title);

  it("keeps an exact typed result as it was, and reaches by meaning, then content, otherwise", () => {
    expect(find("triage", ["Fix iPhone notification badge"])).toEqual(["Morning triage"]);
    expect(find("where we fixed the iphone notifications", ["Morning triage"])).toEqual([
      "Fix iPhone notification badge",
      "Morning triage",
    ]);
  });

  it("lists everything for an empty query and nothing for unrelated words", () => {
    expect(find("  ")).toHaveLength(3);
    expect(find("quarterly tax return")).toEqual([]);
  });
});

describe("finderThreadKeys", () => {
  it("keeps title matches and meaning matches, including in-window threads for a time-only query", () => {
    expect(finderThreadKeys({ threads, query: "" })).toBeNull();
    const keys = finderThreadKeys({ threads, query: "last week", now: NOW })!;
    expect([...keys].map((key) => key.split("\u0000")[1]).toSorted()).toEqual([
      "t-android",
      "t-fix",
      "t-triage",
    ]);
    const spoken = finderThreadKeys({
      threads,
      query: "the thread where we fixed the iPhone notifications",
      now: NOW,
      contentMatches,
    })!;
    expect(spoken.has("env-a\u0000t-fix")).toBe(true);
    expect(spoken.has("env-a\u0000t-android")).toBe(false);
  });
});

describe("filler-only queries", () => {
  const filler = ["the thread where we", "the one we talked about", "can you find the thing"];

  it("match no thread, project or flat row, and ask the server nothing", () => {
    for (const query of filler) {
      expect(rankThreadsByMeaning({ threads, query, now: NOW }), query).toEqual([]);
      expect(finderThreadKeys({ threads, query, now: NOW }), query).toEqual(new Set());
      expect(
        rankProjectsByMeaning({
          projects: [{ name: "Football sim" }, { name: "The thread app" }],
          query,
          now: NOW,
          name: (project) => project.name,
          memberKeys: () => [],
        }),
        query,
      ).toEqual([]);
      expect(
        filterByFinderQuery([{ title: "Find the thread" }, { title: "Old cleanup" }], query, {
          kind: "thread",
          texts: (row) => [row.title],
        }),
        query,
      ).toEqual([]);
      expect(finderContentLookupQuery(query), query).toBe("");
    }
  });

  it("still lets server message matches through for a typed exact phrase", () => {
    // Filler-only text that appears verbatim in a message is an exact hit, listed as before.
    expect(
      rankThreadsByMeaning({
        threads,
        query: "the thread where we",
        now: NOW,
        contentMatches: [
          { environmentId: "env-a", threadId: "t-old", projectId: "p", messageCreatedAt: null },
        ],
      }).map((entry) => entry.id),
    ).toEqual(["t-old"]);
  });

  it("sends a lookup only with a meaningful word, phrases only where one word stays exact", () => {
    expect(finderContentLookupQuery("x")).toBe("");
    expect(finderContentLookupQuery("notifications")).toBe("notifications");
    expect(finderContentLookupQuery("notifications", { phrasesOnly: true })).toBe("");
    expect(finderContentLookupQuery(" iphone notifications ", { phrasesOnly: true })).toBe(
      "iphone notifications",
    );
  });
});

describe("a date alone (T-10)", () => {
  // Typed as "yesterday", dictated as "Yesterday." or "Last week." (capital, full stop).
  const yesterdayThread = {
    ...thread("t-yday", "Release checklist", at(12, 6)),
    projectId: "p-umb",
  };
  const lastWeekThread = { ...target, projectId: "p-app" };
  const oldThread = { ...oldDistractor, projectId: "p-football" };
  const local = [yesterdayThread, lastWeekThread, oldThread];
  const projects = [
    { key: "p-umb", name: "specweave-umb" },
    { key: "p-app", name: "SpecWithCode app" },
    { key: "p-football", name: "Football sim" },
  ];
  const rankProjects = (
    query: string,
    options: { server?: FinderContentMatch[]; local?: boolean },
  ) =>
    rankProjectsByMeaning({
      projects,
      query,
      now: NOW,
      name: (project) => project.name,
      memberKeys: (project) => [`env-a:${project.key}`],
      contentMatches: options.server ?? [],
      ...(options.local ? { threads: local } : {}),
    }).map((project) => project.key);

  it("sends the server lookup for typed and dictated dates, one word included", () => {
    for (const query of ["yesterday", "Yesterday.", "last week", "Last week."]) {
      expect(finderContentLookupQuery(query, { now: NOW }), query).toBe(query.trim());
      expect(finderContentLookupQuery(query, { now: NOW, phrasesOnly: true }), query).toBe(
        query.trim(),
      );
    }
  });

  it("keeps filler, short input and plain one-word rules", () => {
    expect(finderContentLookupQuery("the thread where we", { now: NOW })).toBe("");
    expect(finderContentLookupQuery("y", { now: NOW })).toBe("");
    expect(finderContentLookupQuery("badge", { now: NOW, phrasesOnly: true })).toBe("");
  });

  it("lists projects from the server's in-window matches (sidebar scope menu, palette)", () => {
    const server = [match("t-yday", "p-umb", at(12, 6))];
    for (const query of ["yesterday", "Yesterday."]) {
      expect(rankProjects(query, { server }), query).toEqual(["p-umb"]);
    }
  });

  it("lists projects with a thread active then even without a server answer (palette pickers)", () => {
    expect(rankProjects("yesterday", { local: true })).toEqual(["p-umb"]);
    expect(rankProjects("Last week.", { local: true })).toEqual(["p-umb", "p-app"]);
    // No date: local activity adds nothing, names still decide.
    expect(rankProjects("football", { local: true })).toEqual(["p-football"]);
    expect(rankProjects("the thread where we", { local: true })).toEqual([]);
  });

  it("uses local activity alone only when the query has no topic", () => {
    const query = "the iPhone notifications from yesterday";
    const server = [match("t-fix", "p-app", at(12, 6))];
    expect(rankProjects(query, { local: true, server })).toEqual(["p-app"]);
    expect(rankProjects(query, { local: true })).toEqual([]);
    expect(rankProjects("Yesterday.", { local: true })).toEqual(["p-umb"]);
  });

  it("keeps the threads active then in a thread pane, typed or dictated", () => {
    for (const query of ["yesterday", "Yesterday."]) {
      const keys = finderThreadKeys({ threads: local, query, now: NOW })!;
      expect([...keys], query).toEqual(["env-a\u0000t-yday"]);
    }
    // A title that contains the word stays the exact result.
    const titled = [...local, thread("t-title", "Yesterday notes", at(8, 1))];
    expect([...finderThreadKeys({ threads: titled, query: "yesterday", now: NOW })!]).toEqual([
      "env-a\u0000t-title",
    ]);
  });
});

describe("filterByFinderQuery with activity dates (T-12)", () => {
  const rows = [
    { title: "Release checklist", at: at(12, 6) },
    { title: "Pricing page", at: at(11, 2) },
    { title: "Fix iPhone notification badge", at: at(12, 2) },
    { title: "iPhone notification design", at: at(9, 10) },
  ];
  const find = (query: string) =>
    filterByFinderQuery(rows, query, {
      kind: "thread",
      texts: (row) => [row.title],
      activity: (row) => [row.at],
      now: NOW,
    }).map((row) => row.title);

  it("lists the rows active on a date alone, typed or dictated", () => {
    expect(find("yesterday")).toEqual(["Release checklist"]);
    expect(find("Yesterday.")).toEqual(["Release checklist"]);
    expect(find("Last week.")).toEqual(["Release checklist", "Fix iPhone notification badge"]);
  });

  it("puts in-window meaning matches first and keeps exact and filler rules", () => {
    expect(find("the iphone notifications from last week")).toEqual([
      "Fix iPhone notification badge",
      "iPhone notification design",
    ]);
    expect(find("pricing")).toEqual(["Pricing page"]);
    expect(find("the thread where we")).toEqual([]);
  });

  it("ignores date clues without activity, as before", () => {
    expect(
      filterByFinderQuery(rows, "yesterday", {
        kind: "thread",
        texts: (row) => [row.title],
        now: NOW,
      }),
    ).toEqual([]);
  });
});
