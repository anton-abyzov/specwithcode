import { describe, expect, it } from "vite-plus/test";

import { PROVIDER_DISPLAY_NAMES, savedProviderDisplayName } from "./model.ts";

describe("Grok Build provider names (1639)", () => {
  it("gives every driver its own name, since lists and charts show them side by side", () => {
    const names = Object.values(PROVIDER_DISPLAY_NAMES);
    expect(new Set(names).size).toBe(names.length);
  });

  it("reads a saved name that is only the former default as unset", () => {
    // Older Add provider dialogs saved the driver's name of the day.
    expect(savedProviderDisplayName("cursor", "Cursor")).toBeUndefined();
    expect(savedProviderDisplayName("grok", " Grok ")).toBeUndefined();
    // A name a person chose stays, and so does every other driver's.
    expect(savedProviderDisplayName("cursor", "Cursor Work")).toBe("Cursor Work");
    expect(savedProviderDisplayName("grok", "Grok Build")).toBe("Grok Build");
    expect(savedProviderDisplayName("codex", "Grok")).toBe("Grok");
    expect(savedProviderDisplayName("toString", "Cursor")).toBe("Cursor");
    expect(savedProviderDisplayName("cursor", "  ")).toBeUndefined();
    expect(savedProviderDisplayName("cursor", null)).toBeUndefined();
  });
});
