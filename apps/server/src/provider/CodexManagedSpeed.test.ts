import { describe, expect, it } from "@effect/vitest";

import { MANAGED_SPEED_FIX, withManagedSpeedUnavailable } from "./CodexManagedSpeed.ts";

const effort = {
  id: "reasoningEffort",
  label: "Reasoning",
  type: "select" as const,
  options: [{ id: "low", label: "Low", isDefault: true }],
};
const speed = (ids: ReadonlyArray<string>) => ({
  id: "serviceTier",
  label: "Speed",
  type: "select" as const,
  options: ids.map((id) => ({ id, label: id === "default" ? "Standard" : id })),
});
const model = (slug: string, tiers: ReadonlyArray<string>) => ({
  slug,
  name: slug,
  isCustom: false,
  capabilities: { optionDescriptors: [effort, speed(tiers)] },
});

describe("speed on a managed Codex sign-in (1570)", () => {
  it("moves each model's own listed tiers out of the selectable options", () => {
    const sol = withManagedSpeedUnavailable(
      model("gpt-6.2-sol", ["default", "priority", "ultrafast"]),
    );
    expect(sol.capabilities?.optionDescriptors?.map(({ id }) => id)).toEqual(["reasoningEffort"]);
    expect(sol.capabilities?.unavailableSpeed?.options.map(({ id }) => id)).toEqual([
      "default",
      "priority",
      "ultrafast",
    ]);
    expect(sol.capabilities?.unavailableSpeed?.fix).toBe(MANAGED_SPEED_FIX);
    // Astra lists Fast only, so only Fast is shown as unavailable.
    const astra = withManagedSpeedUnavailable(model("gpt-6.2-astra", ["default", "priority"]));
    expect(astra.capabilities?.unavailableSpeed?.options.map(({ id }) => id)).toEqual([
      "default",
      "priority",
    ]);
  });

  it("adds nothing for a model that lists no faster tier", () => {
    const plain = withManagedSpeedUnavailable(model("gpt-6.1-terra", ["default"]));
    expect(plain.capabilities?.unavailableSpeed).toBeUndefined();
    expect(plain.capabilities?.optionDescriptors?.map(({ id }) => id)).toEqual(["reasoningEffort"]);
    const bare = { slug: "x", name: "x", isCustom: false, capabilities: null };
    expect(withManagedSpeedUnavailable(bare)).toBe(bare);
  });
});
