import type {
  ScreenShareMachineReadiness,
  ScreenShareReadiness,
} from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  askSetupWords,
  machineReadinessModel,
  readinessWithoutAsking,
} from "./screenShareReadiness.logic";

const MACHINE = "Mac Studio";
const ready: ScreenShareReadiness = {
  screenRecording: true,
  control: null,
  controlList: "device_control",
  controlWasAllowed: false,
};
const attached = (
  over: Partial<ScreenShareMachineReadiness> = {},
  readiness: Partial<ScreenShareReadiness> | null = {},
): ScreenShareMachineReadiness => ({
  app: "attached",
  supported: true,
  enabled: true,
  ...(readiness === null ? {} : { readiness: { ...ready, ...readiness } }),
  ...over,
});
const fill = (words: { text: string; params?: Readonly<Record<string, string>> }) =>
  words.text.replace(/\{(\w+)\}/g, (_, key: string) => words.params?.[key] ?? `{${key}}`);

describe("machineReadinessModel (1519)", () => {
  it("is ready with nothing to do", () => {
    const model = machineReadinessModel(attached(), MACHINE);
    expect(model.tone).toBe("ready");
    expect(fill(model.summary)).toBe("Ready to view and control.");
    expect(model.steps).toEqual([]);
    expect(model.askable).toBe(false);
  });

  it("names the control list in that Mac's words, with every step on that machine", () => {
    const model = machineReadinessModel(attached({}, { control: "accessibility" }), MACHINE);
    expect(fill(model.summary)).toBe(
      "Viewing ready · control needs Device Control and Data Access on Mac Studio",
    );
    expect(model.steps.map(fill)).toEqual([
      "On Mac Studio: turn on SpecWithCode in System Settings > Privacy & Security > Device Control and Data Access.",
      "On Mac Studio: if it already reads as on, turn it off and on again. If control is still refused, click Reset and ask again in Screen sharing settings, or remove SpecWithCode from that list and add it again.",
    ]);
    expect(model.askable).toBe(true);
    const older = machineReadinessModel(
      attached({}, { control: "accessibility", controlList: "accessibility" }),
      MACHINE,
    );
    expect(fill(older.steps[0]!)).toContain("Privacy & Security > Accessibility.");
  });

  it("lists every missing step in the order they are done, toggle first for a stale switch", () => {
    const model = machineReadinessModel(
      attached(
        { enabled: false },
        { screenRecording: false, control: "accessibility", controlWasAllowed: true },
      ),
      MACHINE,
    );
    expect(fill(model.summary)).toBe("Screen sharing is off on Mac Studio.");
    const steps = model.steps.map(fill);
    expect(steps).toHaveLength(4);
    expect(steps.every((step) => step.startsWith("On Mac Studio: "))).toBe(true);
    expect(steps[0]).toContain("turn on Screen sharing");
    expect(steps[1]).toContain("Screen & System Audio Recording, then quit and reopen");
    expect(steps[1]).not.toMatch(/minus|remove/i);
    expect(steps[3]!.indexOf("off and on again")).toBeLessThan(steps[3]!.indexOf("Reset"));
  });

  it("says what it can when the machine cannot answer fully", () => {
    expect(fill(machineReadinessModel("old", MACHINE).summary)).toBe(
      "Update SpecWithCode on Mac Studio to see what screen sharing needs there.",
    );
    // Not approved there, or out of reach, is not a reason to update.
    expect(fill(machineReadinessModel("refused", MACHINE).summary)).toContain("approved list");
    expect(fill(machineReadinessModel("unreachable", MACHINE).summary)).toBe(
      "Cannot reach Mac Studio to see what screen sharing needs.",
    );
    expect(machineReadinessModel("refused", MACHINE).askable).toBe(false);
    expect(fill(machineReadinessModel(attached({}, null), MACHINE).summary)).toContain("Update");
    const closed = machineReadinessModel(
      { app: "not_running", supported: false, enabled: false },
      MACHINE,
    );
    expect(closed.steps.map(fill)).toEqual(["On Mac Studio: open SpecWithCode."]);
    expect(closed.askable).toBe(false);
    expect(machineReadinessModel(attached({ supported: false }), MACHINE).summary.text).toContain(
      "cannot share",
    );
    // A machine whose capabilities say it cannot share (Windows, Linux) says so on its card (AC-25).
    const other = machineReadinessModel("unsupported", MACHINE);
    expect(fill(other.summary)).toBe("Mac Studio cannot share its screen.");
    expect(other.askable).toBe(false);
    expect(other.steps).toEqual([]);
    const helper = machineReadinessModel(attached({}, { control: "helper_missing" }), MACHINE);
    expect(helper.steps.map(fill)).toEqual(["On Mac Studio: update SpecWithCode."]);
  });
});

describe("askSetupWords (1519)", () => {
  it("says what happened to the ask", () => {
    expect(askSetupWords({ asked: true }, MACHINE).kind).toBe("success");
    expect(fill(askSetupWords({ asked: false, reason: "too_soon" }, MACHINE).title)).toContain(
      "10 minutes",
    );
    expect(askSetupWords(null, MACHINE).kind).toBe("error");
    expect(fill(askSetupWords({ asked: false, reason: "unsupported" }, MACHINE).title)).toBe(
      `${MACHINE} cannot share its screen.`,
    );
    for (const reason of ["not_running", "old_app", "nothing_missing", "unsupported"] as const)
      expect(askSetupWords({ asked: false, reason }, MACHINE).kind).toBe("info");
  });
});

describe("readinessWithoutAsking", () => {
  it("says Windows and Linux cannot share, even from an app older than the capability", () => {
    for (const os of ["windows", "linux"]) {
      expect(readinessWithoutAsking({ platform: { os }, capabilities: {} })).toBe("unsupported");
      expect(
        readinessWithoutAsking({ platform: { os }, capabilities: { screenShare: false } }),
      ).toBe("unsupported");
    }
  });

  it("tells a Mac without the capability to update", () => {
    expect(readinessWithoutAsking({ platform: { os: "darwin" }, capabilities: {} })).toBe("old");
    expect(readinessWithoutAsking({ platform: { os: "darwin" } })).toBe("old");
  });
});
