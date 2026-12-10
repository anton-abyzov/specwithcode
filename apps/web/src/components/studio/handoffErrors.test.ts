import { describe, expect, it } from "vite-plus/test";
import { handoffErrorMarksStep, plainHandoffError } from "./handoffErrors";

const places = { source: "M4", destination: "ministorm" };

describe("plainHandoffError", () => {
  it("says where to send secrets from when this window's grant cannot send them", () => {
    expect(
      plainHandoffError("This connection requires access:write.", "copy", {
        source: "m4",
        destination: "m5",
      }),
    ).toBe(
      "Only SpecWithCode on m4 can send secrets. Untick Secrets to copy without them, or start this copy in the SpecWithCode window on m4.",
    );
    expect(
      plainHandoffError("This connection requires settings:write.", "copy", { source: "m4" }),
    ).toBe(
      "This window's sign-in on m4 doesn't allow this step (settings:write). Start this copy in the SpecWithCode window on m4.",
    );
  });

  it("keeps a sentence that already says what to do", () => {
    expect(plainHandoffError("Choose an empty folder on ministorm.")).toBe(
      "Choose an empty folder on ministorm.",
    );
    expect(plainHandoffError("Source changed. Review the new commits.", "move", places)).toBe(
      "Source changed. Review the new commits.",
    );
  });
});

describe("handoffErrorMarksStep", () => {
  it("marks the step for a recognised refusal, or any error while starting or choosing", () => {
    expect(handoffErrorMarksStep("The copy failed: socket hang up", "copying")).toBe(true);
    expect(handoffErrorMarksStep("EACCES: permission denied, mkdir '/x'", "copying")).toBe(true);
    expect(handoffErrorMarksStep("Choose an empty folder on ministorm.", "setup")).toBe(true);
  });

  it("leaves the step alone for a status check that failed while the machines work", () => {
    expect(handoffErrorMarksStep("fetch failed", "copying")).toBe(false);
  });

  it("never marks Where red for a problem with the source folder", () => {
    expect(handoffErrorMarksStep("The source folder cannot be read.", "setup")).toBe(false);
  });
});
