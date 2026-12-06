import { describe, expect, it } from "vite-plus/test";
import { projectAssistantAccess } from "@specweave-studio/contracts";

import { assistantAccessOffMessage, assistantMayReach } from "./assistantAccess.ts";

describe("assistant access switch", () => {
  it("is on by default, off for a shared or work project until the person turns it on", () => {
    expect(projectAssistantAccess(undefined)).toBe(true);
    expect(projectAssistantAccess(null)).toBe(true);
    expect(projectAssistantAccess({})).toBe(true);
    expect(projectAssistantAccess({ assistantAccess: false })).toBe(false);
    expect(projectAssistantAccess({ sharedOrWork: true })).toBe(false);
    expect(projectAssistantAccess({ sharedOrWork: true, assistantAccess: true })).toBe(true);
    expect(projectAssistantAccess({ sharedOrWork: false, assistantAccess: false })).toBe(false);
    expect(assistantMayReach({ workspaceSettings: undefined })).toBe(true);
  });

  it("tells the assistant who controls it", () => {
    expect(assistantAccessOffMessage("Acme")).toContain("Only they can turn it on");
  });
});
