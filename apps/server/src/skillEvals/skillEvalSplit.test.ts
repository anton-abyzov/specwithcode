import type { SkillEvalCase } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  assignNewSkillEvalGroups,
  checkSkillEvalSplit,
  digestCaseSet,
  drawSkillEvalSplit,
  findBrokenGroups,
  findNearDuplicates,
  normaliseCaseText,
  seededRandom,
  skillEvalGroupKey,
  skillEvalStratum,
  tokenShingles,
} from "./skillEvalSplit.ts";

const WORDS = [
  "apple",
  "river",
  "stone",
  "cloud",
  "maple",
  "ember",
  "harbor",
  "violet",
  "quartz",
  "falcon",
  "meadow",
  "copper",
  "lantern",
  "orbit",
  "willow",
  "summit",
  "glacier",
  "thistle",
  "canyon",
  "pebble",
  "saffron",
  "tundra",
  "marble",
  "cobalt",
  "juniper",
  "nectar",
  "obsidian",
  "prairie",
  "raven",
  "sable",
];

const makeCase = (index: number, overrides: Partial<SkillEvalCase> = {}): SkillEvalCase => ({
  id: `case-${String(index).padStart(2, "0")}`,
  // Distinct vocabulary per case so no two prompts are near duplicates.
  prompt: `Describe ${WORDS[index % WORDS.length]} ${WORDS[(index * 7 + 3) % WORDS.length]} number ${index}`,
  expected: `answer ${index}`,
  grader: "exact",
  checks: [],
  split: null,
  source: "hand-written",
  tags: [],
  verified: true,
  ...overrides,
});

describe("group and stratum", () => {
  it("uses the group, else the id; the first tag, else the source", () => {
    expect(skillEvalGroupKey({ id: "a", group: "seed-1" })).toBe("seed-1");
    expect(skillEvalGroupKey({ id: "a", group: "  " })).toBe("a");
    expect(skillEvalStratum({ tags: ["billing", "x"], source: "generated" })).toBe("tag:billing");
    expect(skillEvalStratum({ tags: [], source: "generated" })).toBe("source:generated");
  });
});

describe("drawSkillEvalSplit", () => {
  it("does not split below 15 cases", () => {
    const cases = Array.from({ length: 14 }, (_, i) => makeCase(i));
    const result = drawSkillEvalSplit(cases, seededRandom(1));
    expect(result.status).toBe("too-few-cases");
    expect(result.cases.every((c) => c.split === null)).toBe(true);
  });

  it("puts about 40% of groups in holdout and is reproducible for a seed", () => {
    const cases = Array.from({ length: 30 }, (_, i) =>
      makeCase(i, { tags: [i % 2 ? "odd" : "even"] }),
    );
    const a = drawSkillEvalSplit(cases, seededRandom(7));
    const b = drawSkillEvalSplit(cases, seededRandom(7));
    expect(a).toEqual(b);
    if (a.status !== "split") throw new Error("expected a split");
    expect(a.holdoutGroups).toBe(12);
    expect(a.devGroups).toBe(18);
    // Stratified: each tag gets its share (15 groups each, 6 in holdout).
    const holdoutOdd = a.cases.filter((c) => c.split === "holdout" && c.tags[0] === "odd").length;
    expect(holdoutOdd).toBe(6);
  });

  it("keeps a seed and its variants on one side for many seeds", () => {
    const cases = Array.from({ length: 30 }, (_, i) =>
      makeCase(i, { group: `seed-${Math.floor(i / 3)}` }),
    );
    for (let seed = 1; seed <= 25; seed += 1) {
      const result = drawSkillEvalSplit(cases, seededRandom(seed));
      expect(findBrokenGroups(result.cases)).toEqual([]);
      expect(result.status).toBe("split");
    }
  });
});

describe("assignNewSkillEvalGroups", () => {
  const frozen = () => {
    const drawn = drawSkillEvalSplit(
      Array.from({ length: 20 }, (_, i) => makeCase(i, { group: `g-${Math.floor(i / 2)}` })),
      seededRandom(3),
    );
    if (drawn.status !== "split") throw new Error("expected a split");
    return drawn.cases;
  };

  it("leaves a set with no side or every side alone", () => {
    const none = Array.from({ length: 16 }, (_, i) => makeCase(i));
    expect(assignNewSkillEvalGroups(none, seededRandom(1))).toEqual({
      cases: none,
      assignedGroups: 0,
    });
    const all = frozen();
    expect(assignNewSkillEvalGroups(all, seededRandom(1)).cases).toBe(all);
  });

  it("moves nobody, puts a case in a known group on that side and sides a new group", () => {
    const old = frozen();
    const holdoutGroup = old.find((c) => c.split === "holdout")?.group as string;
    const added = [
      ...old,
      makeCase(40, { group: holdoutGroup }),
      makeCase(41, { group: "g-new" }),
      makeCase(42, { group: "g-new" }),
    ];
    for (let seed = 1; seed <= 20; seed += 1) {
      const result = assignNewSkillEvalGroups(added, seededRandom(seed));
      expect(result.assignedGroups).toBe(1);
      expect(result.cases.slice(0, old.length)).toEqual(old);
      expect(result.cases.every((c) => c.split !== null)).toBe(true);
      expect(result.cases[old.length]?.split).toBe("holdout");
      expect(findBrokenGroups(result.cases)).toEqual([]);
    }
  });

  it("keeps the holdout near 40% of groups as groups are added", () => {
    const old = frozen();
    const added = [...old, ...Array.from({ length: 10 }, (_, i) => makeCase(50 + i))];
    const result = assignNewSkillEvalGroups(added, seededRandom(9));
    const holdoutGroups = new Set(
      result.cases.filter((c) => c.split === "holdout").map((c) => skillEvalGroupKey(c)),
    );
    // 10 old groups and 10 new ones: round(0.4 × 20) = 8 groups in holdout.
    expect(holdoutGroups.size).toBe(8);
  });
});

describe("digestCaseSet", () => {
  const cases = [makeCase(1), makeCase(2, { checks: [], grader: "exact" })];

  it("ignores order, whitespace, labels and the verified flag", () => {
    const reordered = [
      cases[1] as SkillEvalCase,
      { ...(cases[0] as SkillEvalCase), verified: false, name: "x" },
    ];
    const spaced = cases.map((c) => ({ ...c, prompt: `  ${c.prompt.replace(/ /g, "   ")} ` }));
    expect(digestCaseSet(reordered)).toBe(digestCaseSet(cases));
    expect(digestCaseSet(spaced)).toBe(digestCaseSet(cases));
  });

  it("changes when the split, the expected answer or grader settings change", () => {
    const base = digestCaseSet(cases);
    expect(digestCaseSet(cases.map((c) => ({ ...c, split: "dev" as const })))).not.toBe(base);
    expect(
      digestCaseSet([
        { ...(cases[0] as SkillEvalCase), expected: "other" },
        cases[1] as SkillEvalCase,
      ]),
    ).not.toBe(base);
    expect(
      digestCaseSet([
        {
          ...(cases[0] as SkillEvalCase),
          grader: "structured",
          checks: [{ path: "a", equals: 1 }],
        },
        cases[1] as SkillEvalCase,
      ]),
    ).not.toBe(base);
    expect(base).toMatch(/^v1-[0-9a-f]{64}$/);
  });
});

describe("near duplicates", () => {
  it("normalises case, punctuation and spacing", () => {
    expect(normaliseCaseText("  Hello,   WORLD!! ")).toBe("hello world");
    expect(tokenShingles("a b").size).toBe(1);
    expect(tokenShingles("a b c d").size).toBe(2);
  });

  it("flags identical-after-normalising and high-Jaccard dev/holdout pairs only", () => {
    const pairs = findNearDuplicates([
      { id: "d1", split: "dev", prompt: "Review the login form for errors." },
      { id: "h1", split: "holdout", prompt: "review the LOGIN form, for errors" },
      {
        id: "d2",
        split: "dev",
        prompt: "You are a reviewer. Check the payment page for broken totals and taxes today",
      },
      {
        id: "h2",
        split: "holdout",
        prompt: "You are a reviewer. Check the payment page for broken totals and taxes now",
      },
      { id: "h3", split: "holdout", prompt: "Summarise this changelog in three bullet points" },
      { id: "d3", split: "dev", prompt: "Summarise this changelog in three bullet points" },
    ]);
    const ids = pairs.map((p) => `${p.devCaseId}/${p.holdoutCaseId}`);
    expect(ids).toContain("d1/h1");
    expect(ids).toContain("d2/h2");
    expect(ids).toContain("d3/h3");
    expect(ids).not.toContain("d1/h3");
    expect(pairs.find((p) => p.devCaseId === "d1" && p.holdoutCaseId === "h1")?.identical).toBe(
      true,
    );
    const near = pairs.find((p) => p.devCaseId === "d2");
    expect(near?.identical).toBe(false);
    expect(near?.similarity).toBeGreaterThanOrEqual(0.6);
  });
});

describe("checkSkillEvalSplit", () => {
  const split = (i: number): SkillEvalCase["split"] => (i % 5 < 2 ? "holdout" : "dev");

  it("passes below 15 cases without a split", () => {
    expect(checkSkillEvalSplit(Array.from({ length: 5 }, (_, i) => makeCase(i)))).toEqual({
      ok: true,
      hasSplit: false,
    });
  });

  it("refuses an unsplit set of 15 or more", () => {
    const result = checkSkillEvalSplit(Array.from({ length: 15 }, (_, i) => makeCase(i)));
    expect(result.ok === false && result.reason).toBe("split_not_frozen");
  });

  it("refuses a seed in dev with its variant in holdout", () => {
    const cases = Array.from({ length: 15 }, (_, i) => makeCase(i, { split: split(i) }));
    cases[0] = { ...(cases[0] as SkillEvalCase), group: "seed-x", split: "dev" };
    cases[1] = { ...(cases[1] as SkillEvalCase), group: "seed-x", split: "holdout" };
    const result = checkSkillEvalSplit(cases);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("near_duplicate_split");
    expect(result.brokenGroups.map((g) => g.group)).toEqual(["seed-x"]);
  });

  it("refuses a near-duplicate pair and accepts a clean split", () => {
    const clean = Array.from({ length: 15 }, (_, i) => makeCase(i, { split: split(i) }));
    expect(checkSkillEvalSplit(clean)).toEqual({ ok: true, hasSplit: true });
    const leaky = clean.map((c, i) =>
      i === 1 ? { ...c, prompt: (clean[2] as SkillEvalCase).prompt.toUpperCase() } : c,
    );
    const result = checkSkillEvalSplit(leaky);
    expect(result.ok === false && result.nearDuplicates.length).toBe(1);
  });
});
