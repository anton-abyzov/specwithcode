import {
  type ModelSelection,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import { lockedSelection } from "./reviewFallbackLock.ts";

const SOL = "gpt-6.2-sol";
const speed = (ids: ReadonlyArray<string>) => ({
  optionDescriptors: [
    {
      id: "serviceTier",
      label: "Speed",
      type: "select" as const,
      options: ids.map((id) => ({ id, label: id })),
    },
  ],
});
const codex = (instanceId: string, tiers: ReadonlyArray<string>): ServerProvider =>
  ({
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    models: [{ slug: SOL, name: SOL, isCustom: false, capabilities: speed(tiers) }],
  }) as unknown as ServerProvider;

describe("lockedSelection", () => {
  // A review locked to OpenAI continues on Sol through a second Codex account (1807).
  const fast = codex("codex", ["default", "ultrafast"]);
  const standard = codex("codex_work", ["default"]);
  const effort = { id: "reasoningEffort", value: "high" };
  const ultrafast = { id: "serviceTier", value: "ultrafast" };
  const thread = {
    providerInstanceId: "codex",
    modelSelection: { instanceId: fast.instanceId, model: SOL, options: [effort, ultrafast] },
    routing: { reviewFamily: "openai" as const },
  };

  it("keeps the review's effort and drops a speed the next account does not list", () => {
    const target: ModelSelection = { instanceId: standard.instanceId, model: SOL };
    expect(lockedSelection(thread, [fast, standard], target)).toEqual({
      ...target,
      options: [effort],
    });
  });

  it("keeps the review's speed where the account lists it", () => {
    const second = codex("codex_2", ["default", "ultrafast"]);
    const target: ModelSelection = { instanceId: second.instanceId, model: SOL };
    expect(lockedSelection(thread, [fast, second], target)?.options).toEqual([effort, ultrafast]);
  });
});
