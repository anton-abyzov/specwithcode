import { describe, expect, it } from "vite-plus/test";

import { shortName } from "./shortName.ts";

const words = (name: string) => name.split("-").length;

describe("shortName (1555)", () => {
  it("keeps a short title whole", () => {
    expect(shortName("Add Login Form")).toBe("add-login-form");
  });

  it("drops fillers and caps a long title at 5 words and 40 characters", () => {
    const titles: ReadonlyArray<readonly [string, string]> = [
      [
        "A waiting phone shows its approval code on every screen and the machines popup says where to find it",
        "waiting-phone-shows-approval-code",
      ],
      [
        "Prevent main-process crashes from setTypeOfService and network errors",
        "prevent-main-process-crashes",
      ],
      [
        "Antigravity is the Gemini path: current Google runtime, model and thinking options",
        "antigravity-gemini-path-current-google",
      ],
      ["Gemini sign-in reports Google's refusal", "gemini-sign-in-reports-googles"],
    ];
    for (const [title, expected] of titles) {
      const name = shortName(title);
      expect(name).toBe(expected);
      expect(words(name)).toBeLessThanOrEqual(5);
      expect(name.length).toBeLessThanOrEqual(40);
    }
  });

  it("cuts at a word boundary, and cuts a single overlong word", () => {
    expect(shortName("internationalization localization accessibility responsiveness")).toBe(
      "internationalization-localization",
    );
    expect(shortName("x".repeat(60))).toBe("x".repeat(40));
  });

  it("keeps every word of a title of 5 words or fewer", () => {
    expect(shortName("Fix CAN bus error")).toBe("fix-can-bus-error");
    expect(shortName("Fix the login form")).toBe("fix-the-login-form");
  });

  it("kebab-cases a chosen name", () => {
    expect(shortName("my_feature", { from: "name" })).toBe("my-feature");
    expect(shortName("Card-Answer", { from: "name" })).toBe("card-answer");
  });

  it("only caps a chosen name", () => {
    expect(shortName("card-answer-provenance", { from: "name" })).toBe("card-answer-provenance");
    expect(shortName("fix-the-login-form", { from: "name" })).toBe("fix-the-login-form");
    expect(shortName("one-two-three-four-five-six", { from: "name" })).toBe(
      "one-two-three-four-five",
    );
  });

  it("returns nothing usable for a title with no ASCII letters", () => {
    expect(shortName("!!!")).toBe("");
  });
});
