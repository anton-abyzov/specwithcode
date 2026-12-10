import { describe, expect, it } from "vite-plus/test";

import {
  formatProviderSubagentShortStatus,
  providerSubagentStatusTone,
} from "./providerSubagentStatusDisplay";

const START = "2026-10-11T16:00:00.000Z";
const NOW = Date.parse("2026-10-11T16:00:12.000Z");

describe("formatProviderSubagentShortStatus", () => {
  it("shortens a completed run to Done and its duration", () => {
    expect(
      formatProviderSubagentShortStatus(
        { status: "completed", startedAt: START, completedAt: "2026-10-11T16:00:34.000Z" },
        NOW,
      ),
    ).toBe("Done 34s");
    expect(
      formatProviderSubagentShortStatus(
        { status: "completed", startedAt: null, completedAt: null },
        NOW,
      ),
    ).toBe("Done");
  });

});

describe("providerSubagentStatusTone", () => {
  it("shows an unreachable child as Unknown, never a ticking Working", () => {
    const unknown = { status: "unknown", startedAt: START, completedAt: null } as const;
    expect(providerSubagentStatusTone(unknown)).toBe("unknown");
    expect(formatProviderSubagentShortStatus(unknown, NOW)).toBe("Unknown (machine unreachable)");
  });

});
