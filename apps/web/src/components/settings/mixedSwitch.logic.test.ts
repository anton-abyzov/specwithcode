import { describe, expect, it } from "vite-plus/test";

import { MIXED_SWITCH_HINT, mixedSwitchWords } from "./mixedSwitch.logic";

describe("mixedSwitchWords", () => {
  it("returns null when every target agrees", () => {
    expect(mixedSwitchWords([], "machines")).toBeNull();
    expect(
      mixedSwitchWords(
        [
          { label: "M4", on: true },
          { label: "M5", on: true },
        ],
        "machines",
      ),
    ).toBeNull();
  });

  it("counts and names the machines that are on and off", () => {
    const words = mixedSwitchWords(
      [
        { label: "M4", on: true },
        { label: "M5", on: false },
        { label: "linux-mini", on: false },
      ],
      "machines",
    );
    expect(words?.label).toBe("On for {on} of {total} machines");
    expect(words?.labelValues).toEqual({ on: 1, total: 3 });
    expect(words?.hint).toContain("Switching sets it on for every machine.");
    expect(words?.hintValues).toEqual({ onNames: "M4", offNames: "M5, linux-mini" });
  });

  it("names the machines on a project page, each once, and never says copies", () => {
    const words = mixedSwitchWords(
      [
        { label: "M4", on: true },
        { label: "M4", on: true },
        { label: "M5", on: true },
        { label: "win", on: false },
      ],
      "project",
    );
    expect(words?.label).toBe("On for {names}");
    expect(words?.labelValues).toEqual({ names: "M4 and M5" });
    expect(words?.hint).toContain("every machine");
    expect(`${words?.label} ${words?.hint} ${MIXED_SWITCH_HINT}`).not.toContain("cop");
    expect(words?.hintValues).toEqual({ onNames: "M4, M5", offNames: "win" });
  });

  it("shows at most three machine names, then how many more", () => {
    const words = mixedSwitchWords(
      [
        ...["a", "b", "c", "d", "e"].map((label) => ({ label, on: true })),
        { label: "f", on: false },
      ],
      "project",
    );
    expect(words?.labelValues).toEqual({ names: "a, b, c +2 more" });
    expect(words?.hintValues.onNames).toBe("a, b, c, d, e");
  });
});
