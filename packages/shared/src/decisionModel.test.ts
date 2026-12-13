import { describe, expect, it } from "vite-plus/test";

import { readRoutingDecision, sureChoice } from "./decisionModel.ts";

const choice = (picked: string, probabilities: Record<string, number>) => ({
  type: "choice" as const,
  choice: picked,
  confidence: probabilities[picked] ?? 0,
  probabilities,
});

describe("sureChoice", () => {
  it("acts only on a listed option at the confidence floor or above", () => {
    const allowed = ["complex", "routine"] as const;
    expect(sureChoice(choice("complex", { complex: 0.7, routine: 0.3 }), allowed)).toEqual({
      value: "complex",
      probability: 0.7,
    });
    expect(sureChoice(choice("complex", { complex: 0.69, routine: 0.31 }), allowed)).toBeNull();
    expect(sureChoice(choice("other", { other: 0.99 }), allowed)).toBeNull();
    expect(sureChoice({ type: "noul", noul: 0.99 }, allowed)).toBeNull();
    expect(sureChoice(undefined, allowed)).toBeNull();
  });
});

describe("readRoutingDecision", () => {
  it("never settles on the catch-all class", () => {
    const decided = readRoutingDecision({
      model: "jev-latest",
      answers: {
        lane: choice("complex", { complex: 0.92, routine: 0.08 }),
        taskClass: choice("general", { general: 0.95 }),
      },
    });
    expect(decided.lane).toEqual({ value: "complex", probability: 0.92 });
    expect(decided.taskClass).toBeNull();
  });
});
