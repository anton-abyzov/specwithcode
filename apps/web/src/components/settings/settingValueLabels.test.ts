import { DEFAULT_ADVISOR_SETTINGS } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import { formatSettingValueFor } from "./settingValueLabels";

describe("advisor value labels", () => {
  it("reads the app's whole value by its switch and what differs from the defaults", () => {
    expect(formatSettingValueFor("advisor", DEFAULT_ADVISOR_SETTINGS)).toBe("Off");
    expect(
      formatSettingValueFor("advisor", {
        ...DEFAULT_ADVISOR_SETTINGS,
        enabled: true,
        maxConsultsPerRun: 7,
      }),
    ).toBe("On, 7 consults per run");
  });
});

describe("threadModelMode value labels", () => {
  it("formats Tracks and One model for threadModelMode only", () => {
    expect(formatSettingValueFor("threadModelMode", "tracks")).toBe("Tracks");
    expect(formatSettingValueFor("threadModelMode", "model")).toBe("One model");
    expect(formatSettingValueFor("worktreeLocationMode", "model")).toBe("model");
    expect(formatSettingValueFor("worktreeLocationMode", "tracks")).toBe("tracks");
  });
});
