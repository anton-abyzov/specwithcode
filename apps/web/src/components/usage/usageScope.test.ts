import { describe, expect, it } from "vite-plus/test";

import {
  driversWithoutCost,
  unmeasuredDrivers,
  keepsDriver,
  keepsProject,
  notAppliedNotes,
  usageKindOfDriver,
  usageKindsOfDrivers,
} from "./usageScope";

const none = {
  drivers: new Set<string>(),
  modelQuery: "",
  projects: new Set<string>(),
  machinesNarrowed: false,
};

describe("drivers", () => {
  it("maps Cost's transcript kinds to drivers and back", () => {
    expect(usageKindOfDriver("claudeAgent")).toBe("claude");
    expect(usageKindOfDriver("copilot")).toBeNull();
    expect(
      [...usageKindsOfDrivers(new Set(["claudeAgent", "copilot", "codex"]))].toSorted(),
    ).toEqual(["claude", "codex"]);
  });
  it("keeps everything with an empty selection", () => {
    expect(keepsDriver(new Set(), "x")).toBe(true);
    expect(keepsDriver(new Set(["codex"]), "x")).toBe(false);
    expect(keepsProject(new Set(), null)).toBe(true);
    expect(keepsProject(new Set(["specweave"]), null)).toBe(false);
  });
  it("distinguishes unpriced usage from no tokens and keeps recorded sources separate", () => {
    const selected = new Set(["acpRegistry:gemini", "acpRegistry:copilot"]);
    const keys = new Map([
      ["a", "acpRegistry:gemini"],
      ["b", "acpRegistry:copilot"],
    ]);
    const environments = [
      {
        summary: {
          buckets: [
            { provider: "other" as const, sourcePath: "a", records: 2, unpricedRecords: 2 },
            { provider: "other" as const, sourcePath: "b", records: 2, unpricedRecords: 1 },
          ],
        },
      },
    ];
    expect(unmeasuredDrivers(selected, "cost", environments, keys)).toEqual(["acpRegistry:gemini"]);
    expect(unmeasuredDrivers(selected, "tokens", environments, keys)).toEqual([]);
  });
  it("names selected providers with no measured cost", () => {
    expect(driversWithoutCost(new Set(["copilot", "claudeAgent"]), ["claude"])).toEqual([
      "copilot",
    ]);
  });
});

describe("notAppliedNotes", () => {
  it("says nothing when no filter is active", () => {
    expect(notAppliedNotes("cost", none)).toEqual([]);
  });
  it("names a project filter Cost cannot apply, with the reason", () => {
    expect(notAppliedNotes("cost", { ...none, projects: new Set(["specweave"]) })).toEqual([
      "Project is not applied on Cost: its records carry no project.",
    ]);
  });
  it("applies every filter on Delivered", () => {
    expect(
      notAppliedNotes("delivered", {
        drivers: new Set(["codex"]),
        modelQuery: "opus",
        projects: new Set(["specweave"]),
        machinesNarrowed: true,
      }),
    ).toEqual([]);
  });
});
