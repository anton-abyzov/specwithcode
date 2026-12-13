import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("../../chat/ProviderInstanceIcon", () => ({ ProviderInstanceIcon: () => null }));

import { ledgerSourcesText } from "./SubscriptionsView";

describe("ledgerSourcesText", () => {
  it("names the machines counted and the ones left out, with why", () => {
    expect(
      ledgerSourcesText(
        ["M5", "m1", "m4"],
        [
          { name: "m3", reason: "no permission" },
          { name: "win", reason: "out of reach" },
        ],
      ),
    ).toBe("Resets counted from M5, m1, m4. Not counted: m3 (no permission), win (out of reach).");
  });
});
