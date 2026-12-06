import { describe, expect, it } from "vite-plus/test";

import { mixedSwitchWords } from "./mixedSwitch.logic";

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

  it("speaks of copies on a project page and names each machine once", () => {
    const words = mixedSwitchWords(
      [
        { label: "M4", on: true },
        { label: "M4", on: true },
        { label: "M5", on: false },
      ],
      "copies",
    );
    expect(words?.label).toBe("On for {on} of {total} copies");
    expect(words?.hint).toContain("every copy");
    expect(words?.hintValues.onNames).toBe("M4");
  });
});
