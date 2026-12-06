import { describe, expect, it } from "vite-plus/test";

import { nextNeedsYouKey, orderNeedsYou } from "./nextNeedsYou";

const waiting = [
  { key: "env:c", since: 3_000 },
  { key: "env:a", since: 1_000 },
  { key: "env:b", since: 2_000 },
];

describe("nextNeedsYouKey", () => {
  it("opens the longest waiting thread from a thread that does not wait", () => {
    expect(nextNeedsYouKey(waiting, null)).toBe("env:a");
    expect(nextNeedsYouKey(waiting, "env:other")).toBe("env:a");
  });

  it("skips the current thread and moves on in waiting order", () => {
    expect(nextNeedsYouKey(waiting, "env:a")).toBe("env:b");
    expect(nextNeedsYouKey(waiting, "env:b")).toBe("env:c");
  });

  it("wraps from the newest wait back to the oldest", () => {
    expect(nextNeedsYouKey(waiting, "env:c")).toBe("env:a");
  });

  it("walks every waiting thread once before repeating", () => {
    const seen: Array<string> = [];
    let current: string | null = null;
    for (let press = 0; press < 3; press += 1) {
      current = nextNeedsYouKey(waiting, current);
      seen.push(current!);
    }
    expect(seen).toEqual(["env:a", "env:b", "env:c"]);
  });

  it("keeps sidebar order for equal waits", () => {
    const tied = [
      { key: "env:y", since: 5 },
      { key: "env:x", since: 5 },
    ];
    expect(nextNeedsYouKey(tied, null)).toBe("env:y");
    expect(nextNeedsYouKey(tied, "env:y")).toBe("env:x");
  });

  it("puts items without an ask time after timed ones, in sidebar order", () => {
    const mixed = [
      { key: "env:plan", since: null },
      { key: "env:late", since: 9_000 },
      { key: "env:blocker", since: null },
      { key: "env:early", since: 1_000 },
    ];
    expect(orderNeedsYou(mixed).map((entry) => entry.key)).toEqual([
      "env:early",
      "env:late",
      "env:plan",
      "env:blocker",
    ]);
    expect(nextNeedsYouKey(mixed, "env:late")).toBe("env:plan");
    expect(nextNeedsYouKey(mixed, "env:blocker")).toBe("env:early");
  });

  it("skips items another machine's app raises", () => {
    const shared = [
      { key: "env:theirs", since: 1, raised: false },
      { key: "env:mine", since: 2, raised: true },
      { key: "env:unknown", since: 3 },
    ];
    expect(nextNeedsYouKey(shared, null)).toBe("env:mine");
    expect(nextNeedsYouKey(shared, "env:unknown")).toBe("env:mine");
    expect(nextNeedsYouKey([{ key: "env:theirs", since: 1, raised: false }], null)).toBeNull();
  });

  it("returns null when nothing waits or only the current thread does", () => {
    expect(nextNeedsYouKey([], null)).toBeNull();
    expect(nextNeedsYouKey([], "env:a")).toBeNull();
    expect(nextNeedsYouKey([{ key: "env:a", since: 1 }], "env:a")).toBeNull();
  });
});
