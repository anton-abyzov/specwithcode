import { ProviderInstanceId } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import { resolveThreadActivityMetadata } from "./thread-activity-row-presentation";

describe("thread activity row presentation", () => {
  it("falls back to the provider instance and removes duplicate metadata", () => {
    expect(
      resolveThreadActivityMetadata({
        providerDriver: null,
        providerInstanceId: ProviderInstanceId.make("custom-agent"),
        model: "custom-agent",
      }),
    ).toBe("custom-agent");
  });
});
