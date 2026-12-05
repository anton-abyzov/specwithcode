import { GOOGLE_SERVICES } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  GOOGLE_CAPABILITIES,
  GOOGLE_SECURITY_BOUNDARIES,
  describeEffectiveAccess,
  effectiveProjectServices,
  formatCapabilityList,
  servicesToGrantFor,
  toggleServiceWithDependencies,
  wantedServicesWithDependencies,
} from "./googleAccountCapabilities";

describe("googleAccountCapabilities", () => {
  it("defines action-oriented labels and exact Google OAuth scopes for every service", () => {
    for (const service of GOOGLE_SERVICES) {
      const cap = GOOGLE_CAPABILITIES[service];
      expect(cap.label.length).toBeGreaterThan(0);
      expect(cap.summary.length).toBeGreaterThan(0);
      expect(cap.scopeUrl).toContain(cap.scope);
    }
    expect(GOOGLE_CAPABILITIES.gmail.label).toBe("Read mail");
    expect(GOOGLE_CAPABILITIES.gmail.scope).toBe("gmail.readonly");
    expect(GOOGLE_CAPABILITIES.gmailDrafts.label).toBe("Draft replies (you send)");
    expect(GOOGLE_CAPABILITIES.gmailDrafts.scope).toBe("gmail.compose");
    expect(GOOGLE_CAPABILITIES.gmailDrafts.requires).toEqual(["gmail"]);
    expect(GOOGLE_CAPABILITIES.calendar.scope).toBe("calendar.readonly");
    expect(GOOGLE_CAPABILITIES.drive.scope).toBe("drive.readonly");
    expect(GOOGLE_SECURITY_BOUNDARIES.blockedByApp).toContain("Send");
    expect(GOOGLE_SECURITY_BOUNDARIES.staysLocal).toContain("never synced");
  });

  it("enforces Draft replies dependency on Read mail when toggling", () => {
    expect(toggleServiceWithDependencies([], "gmailDrafts", true)).toEqual([
      "gmail",
      "gmailDrafts",
    ]);
    expect(toggleServiceWithDependencies(["calendar"], "gmailDrafts", true)).toEqual([
      "gmail",
      "calendar",
      "gmailDrafts",
    ]);
    expect(
      toggleServiceWithDependencies(["gmail", "calendar", "gmailDrafts"], "gmail", false),
    ).toEqual(["calendar"]);
    expect(
      toggleServiceWithDependencies(["gmail", "calendar", "gmailDrafts"], "gmailDrafts", false),
    ).toEqual(["gmail", "calendar"]);
  });

  it("includes Read mail when requesting Draft replies via Grant in Google or scope choices", () => {
    expect(servicesToGrantFor(["calendar"], "gmailDrafts")).toEqual([
      "gmail",
      "calendar",
      "gmailDrafts",
    ]);
    const choices = new Map<keyof typeof GOOGLE_CAPABILITIES, boolean>([
      ["gmail", false],
      ["gmailDrafts", true],
    ]);
    expect([...wantedServicesWithDependencies(choices, ["calendar"])]).toEqual([
      "gmail",
      "calendar",
      "drive",
      "gmailDrafts",
    ]);
  });

  it("summarizes effective access and names the blocking gate when Google has not granted a scope", () => {
    expect(effectiveProjectServices(["gmail", "calendar"], ["gmail", "gmailDrafts"])).toEqual([
      "gmail",
    ]);
    expect(describeEffectiveAccess(["gmail", "calendar"], []).text).toBe("No access");
    expect(describeEffectiveAccess(["gmail", "calendar"], ["gmail", "calendar"]).text).toBe(
      "Read mail, Read calendar",
    );
    expect(describeEffectiveAccess(["calendar"], ["gmailDrafts"]).text).toBe(
      "Off: Draft replies not granted in Google",
    );
    expect(describeEffectiveAccess(["gmail"], ["gmail", "gmailDrafts"]).text).toBe(
      "Read mail (Draft replies not granted in Google)",
    );
    expect(formatCapabilityList(["drive", "gmail"], true)).toBe("Read mail, Read Drive");
  });
});
