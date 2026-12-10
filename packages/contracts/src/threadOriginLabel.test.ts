import { describe, expect, it } from "vite-plus/test";

import { threadOriginDisplayLabel } from "./threadOriginLabel.ts";

// The name stored by releases up to 1.1.x.
const FORMER_APP_LABEL = "SpecWithCode"; // persi-rename-keep

describe("threadOriginDisplayLabel", () => {
  it("shows fleet work recorded under the former app name as Persi", () => {
    expect(threadOriginDisplayLabel({ kind: "fleet_machine", label: FORMER_APP_LABEL })).toBe(
      "Persi",
    );
    expect(threadOriginDisplayLabel({ kind: "fleet_machine", label: "Persi" })).toBe("Persi");
  });

  it("keeps any other label as recorded", () => {
    expect(threadOriginDisplayLabel({ kind: "fleet_machine", label: "Claude.ai" })).toBe(
      "Claude.ai",
    );
    expect(threadOriginDisplayLabel({ kind: "mcp_client", label: FORMER_APP_LABEL })).toBe(
      FORMER_APP_LABEL,
    );
  });
});
