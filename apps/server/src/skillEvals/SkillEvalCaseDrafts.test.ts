import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { describe, expect } from "vite-plus/test";

import {
  ProviderInstanceId,
  type SkillEvalCase,
  TextGenerationError,
} from "@specweave-studio/contracts";
import { createModelSelection } from "@specweave-studio/shared/model";

import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import type { EvalCasesGenerationInput } from "../textGeneration/TextGeneration.ts";
import {
  draftEvalCases,
  runBlockers,
  skillDescription,
  suiteLabel,
} from "./SkillEvalCaseDrafts.ts";

const BODY_SENTINEL = "BODY-SENTINEL-7f3a91";
const SKILL_MARKDOWN = [
  "---",
  "name: unit-converter",
  "description: Convert lengths between metric and imperial units.",
  "---",
  "",
  `# Unit converter`,
  `Always answer in the house format ${BODY_SENTINEL}.`,
].join("\n");

const modelSelection = createModelSelection(ProviderInstanceId.make("claude"), "claude-sonnet-4-5");

const humanCase = (id: string, overrides: Partial<SkillEvalCase> = {}): SkillEvalCase => ({
  id,
  prompt: `How many centimetres are in ${id}?`,
  expected: "2.54",
  grader: "exact",
  checks: [],
  split: null,
  source: "hand-written",
  tags: ["length"],
  verified: true,
  ...overrides,
});

const fakeGeneration = (
  reply: (
    input: EvalCasesGenerationInput,
  ) => ReturnType<NonNullable<TextGeneration.TextGeneration["Service"]["generateEvalCases"]>>,
) => {
  const calls: Array<EvalCasesGenerationInput> = [];
  const layer = Layer.succeed(
    TextGeneration.TextGeneration,
    TextGeneration.TextGeneration.of({
      generateCommitMessage: () => Effect.die("not used"),
      generatePrContent: () => Effect.die("not used"),
      generateBranchName: () => Effect.die("not used"),
      generateThreadTitle: () => Effect.die("not used"),
      generateEvalCases: (input) => {
        calls.push(input);
        return reply(input);
      },
    }),
  );
  return { calls, layer: Layer.merge(layer, NodeCrypto.layer) };
};

describe("draftEvalCases", () => {
  it.effect("returns generated, unverified cases drafted by the selected model", () => {
    const fake = fakeGeneration(() =>
      Effect.succeed({
        cases: [
          { prompt: "Convert 3 feet to metres.", expected: "0.9144", tags: ["Length", " "] },
          { prompt: "One inch in mm?", expected: "25.4", tags: ["length"], group: "seed-1" },
          { prompt: "", expected: "dropped", tags: [] },
          { prompt: "Extra beyond count", expected: "1", tags: [] },
        ],
      }),
    );
    return Effect.gen(function* () {
      const seed = humanCase("inch", { group: "inch-root" });
      const drafted = yield* draftEvalCases({
        cwd: "/tmp/drafts",
        skillName: "unit-converter",
        skillMarkdown: SKILL_MARKDOWN,
        existingCases: [seed, humanCase("draft", { source: "generated", verified: false })],
        count: 2,
        modelSelection,
      });
      expect(drafted).toHaveLength(2);
      for (const testCase of drafted) {
        expect(testCase.source).toBe("generated");
        expect(testCase.verified).toBe(false);
        expect(testCase.draftedBy).toBe("claude-sonnet-4-5");
        expect(testCase.grader).toBe("exact");
        expect(testCase.split).toBeNull();
        expect(testCase.id).toMatch(/^gen-[0-9a-f]{12}$/);
      }
      expect(drafted[0]?.tags).toEqual(["length"]);
      expect(drafted[0]?.group).toBeUndefined();
      // A variant of seed-1 joins the seed's group, so the split keeps them together.
      expect(drafted[1]?.group).toBe("inch-root");
      expect(new Set(drafted.map((testCase) => testCase.id)).size).toBe(2);

      const brief = fake.calls[0]?.prompt ?? "";
      expect(fake.calls[0]?.count).toBe(2);
      expect(brief).toContain("Convert lengths between metric and imperial units.");
      expect(brief).toContain("[seed-1]");
      // Generated cases are never seeds.
      expect(brief).not.toContain("[seed-2]");
    }).pipe(Effect.provide(fake.layer));
  });

  it.effect("never sends the skill body to the drafter", () => {
    const fake = fakeGeneration(() =>
      Effect.succeed({ cases: [{ prompt: "Convert 1 mile.", expected: "1.609 km", tags: [] }] }),
    );
    return Effect.gen(function* () {
      yield* draftEvalCases({
        cwd: "/tmp/drafts",
        skillName: "unit-converter",
        skillMarkdown: SKILL_MARKDOWN,
        existingCases: [],
        count: 1,
        modelSelection,
      });
      expect(fake.calls).toHaveLength(1);
      expect(JSON.stringify(fake.calls[0])).not.toContain(BODY_SENTINEL);
      expect(fake.calls[0]?.prompt).not.toContain("house format");
    }).pipe(Effect.provide(fake.layer));
  });

  it.effect("refuses counts outside 1 to 10 and maps model failures", () => {
    const fake = fakeGeneration(() =>
      Effect.fail(new TextGenerationError({ operation: "generateEvalCases", detail: "quota" })),
    );
    return Effect.gen(function* () {
      const base = {
        cwd: "/tmp/drafts",
        skillName: "unit-converter",
        skillMarkdown: SKILL_MARKDOWN,
        existingCases: [],
        modelSelection,
      };
      const tooMany = yield* Effect.flip(draftEvalCases({ ...base, count: 11 }));
      expect(tooMany.reason).toBe("invalid");
      const failed = yield* Effect.flip(draftEvalCases({ ...base, count: 3 }));
      expect(failed.reason).toBe("generation_failed");
      expect(fake.calls).toHaveLength(1);
    }).pipe(Effect.provide(fake.layer));
  });
});

describe("skillDescription", () => {
  it("reads only the frontmatter description", () => {
    expect(skillDescription(SKILL_MARKDOWN)).toBe(
      "Convert lengths between metric and imperial units.",
    );
    expect(skillDescription(`# No frontmatter ${BODY_SENTINEL}`)).toBe("");
  });
});

describe("suiteLabel", () => {
  it("labels a suite with no human-written case as synthetic only", () => {
    const generated = humanCase("a", { source: "generated" });
    expect(suiteLabel([generated])).toBe("synthetic only");
    expect(suiteLabel([generated, humanCase("b")])).toBeNull();
    expect(suiteLabel([generated, humanCase("c", { source: "production-derived" })])).toBeNull();
  });
});

describe("runBlockers", () => {
  it("refuses an empty suite", () => {
    expect(runBlockers([]).map((blocker) => blocker.reason)).toEqual(["no_cases"]);
  });

  it("refuses unverified cases and same-family gold without approval", () => {
    const drafted = humanCase("d", {
      source: "generated",
      verified: false,
      draftedBy: "claude-opus-4-1",
    });
    expect(runBlockers([humanCase("a")], { armModel: "claude-sonnet-4-5" })).toEqual([]);
    const blockers = runBlockers([humanCase("a"), drafted], { armModel: "claude-sonnet-4-5" });
    expect(blockers.map((blocker) => blocker.reason)).toEqual([
      "unverified_cases",
      "unverified_cases",
    ]);
    expect(blockers[1]?.detail).toContain("same model family");
    // Another family is still blocked as unverified, but not as same-family gold.
    const other = runBlockers([{ ...drafted, draftedBy: "gpt-5" }], {
      armModel: "claude-sonnet-4-5",
    });
    expect(other).toHaveLength(1);
    // Once a person approves it, the same-family case no longer blocks.
    expect(
      runBlockers([{ ...drafted, verified: true }], { armModel: "claude-sonnet-4-5" }),
    ).toEqual([]);
  });
});
