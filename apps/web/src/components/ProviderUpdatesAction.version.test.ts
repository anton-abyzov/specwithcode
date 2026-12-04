import { describe, expect, it } from "vite-plus/test";

import {
  describeProviderVersionChange,
  summarizeProviderUpdateBatch,
} from "./ProviderUpdatesAction.logic";

describe("provider update version line", () => {
  it("never draws an arrow down to an older registry version (Grok 2.0.5 on m4)", () => {
    expect(describeProviderVersionChange("2.0.5", "1.0.100")).toBe("2.0.5 (newer than 1.0.100)");
  });

  it("compares numerically, not as text", () => {
    expect(describeProviderVersionChange("1.0.78", "1.0.100")).toBe("1.0.78 → 1.0.100");
    expect(describeProviderVersionChange("v1.0.100", "1.0.100")).toBe("1.0.100 (latest)");
  });

  it("says what is unknown instead of Unknown → Unknown", () => {
    expect(describeProviderVersionChange(null, null)).toBe("Version unknown");
    expect(describeProviderVersionChange(null, "1.0.100")).toBe("Not detected · latest 1.0.100");
  });
});

describe("provider update batch summary", () => {
  it("answers every click", () => {
    expect(summarizeProviderUpdateBatch([])).toBeNull();
    expect(summarizeProviderUpdateBatch([{ text: "Updated", tone: "success" }])).toBe(
      "Finished: 1 updated.",
    );
    expect(
      summarizeProviderUpdateBatch([
        { text: "nothing changed", tone: "warning" },
        { text: "Failed: x", tone: "error" },
      ]),
    ).toBe("Finished: 1 unchanged, 1 failed. See each row for why.");
  });
});
