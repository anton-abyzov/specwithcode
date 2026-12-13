// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vite-plus/test";
import { applyPlatform, currentPlatform, hasMainModifier, platformOf } from "./platformConventions";

afterEach(() => {
  delete document.documentElement.dataset.platform;
});

describe("platformOf", () => {
  it("names the three desktop systems", () => {
    expect(platformOf("MacIntel")).toBe("macos");
    expect(platformOf("Win32")).toBe("windows");
    expect(platformOf("Linux x86_64")).toBe("linux");
    expect(platformOf("")).toBe("linux");
  });

  it("puts phones with the system their conventions come from", () => {
    expect(platformOf("iPhone")).toBe("macos");
    expect(platformOf("Linux armv8l", "Mozilla/5.0 (Linux; Android 16)")).toBe("linux");
  });
});

describe("the document's platform", () => {
  it("is what the document was marked with", () => {
    applyPlatform(document.documentElement, "windows");
    expect(document.documentElement.getAttribute("data-platform")).toBe("windows");
    expect(currentPlatform()).toBe("windows");
  });
});

describe("conventions", () => {
  it("reads the main modifier per system", () => {
    expect(hasMainModifier({ metaKey: true, ctrlKey: false }, "macos")).toBe(true);
    expect(hasMainModifier({ metaKey: false, ctrlKey: true }, "macos")).toBe(false);
    expect(hasMainModifier({ metaKey: false, ctrlKey: true }, "linux")).toBe(true);
    expect(hasMainModifier({ metaKey: true, ctrlKey: true }, "windows")).toBe(false);
  });
});
