import { GOOGLE_SERVICES } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  GOOGLE_CAPABILITIES,
  GOOGLE_SECURITY_BOUNDARIES,
  capabilityOf,
  describeEffectiveAccess,
  disabledGoogleToggleReason,
  effectiveProjectServices,
  formatCapabilityList,
  pendingGoogleGrants,
  servicesOfScopeSet,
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
    expect(effectiveProjectServices(["gmailDrafts"], ["gmailDrafts"])).toEqual([]);
    expect(effectiveProjectServices(["gmail", "gmailDrafts"], ["gmailDrafts"])).toEqual([]);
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

  it("identifies checked capabilities not yet granted in Google and explains disabled toggles", () => {
    expect(
      pendingGoogleGrants(
        ["gmail", "calendar", "drive"],
        new Set(["gmail", "calendar", "drive", "gmailDrafts"]),
      ),
    ).toEqual(["gmailDrafts"]);
    expect(
      pendingGoogleGrants(
        ["gmail", "calendar", "drive", "gmailDrafts"],
        new Set(["gmail", "calendar", "drive", "gmailDrafts"]),
      ),
    ).toEqual([]);

    expect(
      disabledGoogleToggleReason({ isGranted: false, canWrite: true, teamRulesLocked: false }),
    ).toEqual({ reason: "Not granted in Google", actionLabel: "Grant in Google" });
    expect(
      disabledGoogleToggleReason({ isGranted: true, canWrite: false, teamRulesLocked: false }),
    ).toEqual({ reason: "Read-only session", actionLabel: null });
    expect(
      disabledGoogleToggleReason({ isGranted: false, canWrite: true, teamRulesLocked: true }),
    ).toEqual({ reason: "Blocked by team rules", actionLabel: null });
    expect(
      disabledGoogleToggleReason({ isGranted: true, canWrite: true, teamRulesLocked: false }),
    ).toBeNull();
  });
});

describe("shared client capabilities", () => {
  it("offers no mail reading and narrow Drive and send scopes", () => {
    expect(servicesOfScopeSet("shared")).toEqual(["calendar", "drive", "gmailDrafts"]);
    expect(capabilityOf("drive", "shared").scope).toBe("drive.file");
    expect(capabilityOf("gmailDrafts", "shared").scope).toBe("gmail.send");
    expect(capabilityOf("drive").scope).toBe("drive.readonly");
  });

  it("lets send stand alone without read mail", () => {
    expect(toggleServiceWithDependencies([], "gmailDrafts", true, "shared")).toEqual([
      "gmailDrafts",
    ]);
    expect(toggleServiceWithDependencies([], "gmailDrafts", true)).toEqual([
      "gmail",
      "gmailDrafts",
    ]);
    expect(describeEffectiveAccess(["gmailDrafts"], ["gmailDrafts"], "shared").text).toBe(
      "Send approved mail",
    );
    expect(wantedServicesWithDependencies(new Map(), [], "shared").has("gmail")).toBe(false);
  });
});
