import { describe, expect, it } from "vite-plus/test";

import {
  assistantMarkBody,
  distinctAssistantIconPlan,
  LEGACY_ASSISTANT_ICON,
} from "./assistantIcon.ts";

const bell = LEGACY_ASSISTANT_ICON;
const holder = (id: string, environmentId: string, createdAt: string, icon: unknown = bell) => ({
  id,
  environmentId,
  createdAt,
  icon: icon as never,
});

describe("distinct icons for existing assistants", () => {
  it("leaves the earliest on the bell and gives each other one its own icon", () => {
    const plan = distinctAssistantIconPlan([
      holder("c", "m3", "2026-03-01"),
      holder("a", "m1", "2026-01-01"),
      holder("b", "m2", "2026-02-01"),
    ]);
    expect(plan.map((change) => change.id)).toEqual(["b", "c"]);
    const glyphs = new Set([bell.name, ...plan.map((change) => change.icon.name)]);
    expect(glyphs.size).toBe(3);
  });

  it("gives every client the same plan whatever order it lists them in", () => {
    const assistants = [
      holder("a", "m1", "2026-01-01"),
      holder("b", "m2", "2026-01-01"),
      holder("c", "m3", "2026-01-01"),
    ];
    expect(distinctAssistantIconPlan(assistants)).toEqual(
      distinctAssistantIconPlan(assistants.toReversed()),
    );
  });

  it("never touches an icon somebody chose, and avoids it for the others", () => {
    const chosen = { kind: "lucide", name: "sparkles", color: "amber" };
    const plan = distinctAssistantIconPlan([
      holder("a", "m1", "2026-01-01"),
      holder("b", "m2", "2026-02-01"),
      holder("c", "m3", "2026-03-01", chosen),
      holder("d", "m4", "2026-04-01", chosen),
    ]);
    expect(plan.map((change) => change.id)).toEqual(["b"]);
    expect(plan[0]!.icon.name).not.toBe("sparkles");
    expect(plan[0]!.icon.name).not.toBe("concierge-bell");
  });

  it("has nothing left to do once applied", () => {
    const assistants = [holder("a", "m1", "2026-01-01"), holder("b", "m2", "2026-02-01")];
    const plan = distinctAssistantIconPlan(assistants);
    const after = assistants.map((assistant) => ({
      ...assistant,
      icon: (plan.find((change) => change.id === assistant.id)?.icon ?? assistant.icon) as never,
    }));
    expect(distinctAssistantIconPlan(after)).toEqual([]);
  });
});

describe("assistant icons drawn as the Persi mark", () => {
  it("draws the sparkles gold and the bell lavender, and leaves other icons alone", () => {
    expect(assistantMarkBody({ kind: "lucide", name: "sparkles", color: "amber" })).toBe("gold");
    expect(assistantMarkBody(bell)).toBe("lavender");
    expect(assistantMarkBody({ kind: "lucide", name: "compass", color: "teal" })).toBeNull();
    expect(assistantMarkBody({ kind: "emoji", emoji: "✨" })).toBeNull();
    expect(assistantMarkBody(null)).toBeNull();
  });
});
