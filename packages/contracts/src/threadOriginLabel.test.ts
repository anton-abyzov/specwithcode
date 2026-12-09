import { describe, expect, it } from "vite-plus/test";

import { threadOriginDisplayLabel } from "./threadOriginLabel.ts";

describe("threadOriginDisplayLabel", () => {
  it("shows fleet work recorded under the former app name as Persi", () => {
    expect(threadOriginDisplayLabel({ kind: "fleet_machine", label: "SpecWithCode" })).toBe(
      "Persi",
    );
    expect(threadOriginDisplayLabel({ kind: "fleet_machine", label: "Persi" })).toBe("Persi");
  });

  it("keeps any other label as recorded", () => {
    expect(threadOriginDisplayLabel({ kind: "fleet_machine", label: "Claude.ai" })).toBe(
      "Claude.ai",
    );
    expect(threadOriginDisplayLabel({ kind: "mcp_client", label: "SpecWithCode" })).toBe(
      "SpecWithCode",
    );
  });
});
