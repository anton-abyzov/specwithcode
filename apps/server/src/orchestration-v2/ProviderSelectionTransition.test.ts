import { describe, expect, it } from "@effect/vitest";

import { type ModelSelection, ProviderInstanceId } from "@specweave-studio/contracts";

import { AcpProviderCapabilitiesV2 } from "./Adapters/AcpAdapterV2.ts";
import { acpSelectionTransition } from "./ProviderSelectionTransition.ts";

const selection = (model: string, effort = "medium"): ModelSelection => ({
  instanceId: ProviderInstanceId.make("acp_test"),
  model,
  options: [{ id: "effort", value: effort }],
});

describe("acpSelectionTransition", () => {
  it("allows option-only changes to be applied through ACP config options", () => {
    expect(
      acpSelectionTransition({
        current: selection("same", "medium"),
        target: selection("same", "high"),
        sessionCapabilities: AcpProviderCapabilitiesV2,
      }),
    ).toEqual({ type: "apply_on_next_turn" });
  });
});
