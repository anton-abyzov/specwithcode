import { describe, expect, it } from "vite-plus/test";
import type { LiveAgentPermissionReport } from "@specweave-studio/shared/liveAgent/protocol";
import { canStart, mergeVoiceGrants, setupReadiness } from "./askPersiReadiness";

const report: LiveAgentPermissionReport = {
  permissions: {
    accessibility: "granted",
    screen: "granted",
    microphone: "granted",
    speech: "granted",
    inputMonitoring: "notRequired",
  },
  required: ["accessibility", "screen"],
  ready: true,
  modes: [],
};
const saved = {
  report,
  check: "idle",
  consent: true,
  status: { ready: true, recipients: ["Local server"] },
} as const;

describe("Mac access before a start", () => {
  it("separates consent from macOS grants and never requires voice to type", () => {
    expect(setupReadiness(saved).kind).toBe("ready");
    const first = setupReadiness({
      ...saved,
      consent: false,
      status: { ...saved.status, ready: false, reason: "consent_required" },
      report: { ...report, permissions: { ...report.permissions, speech: "denied" } },
    });
    expect(first.kind).toBe("consent");
    expect(canStart(first)).toBe(true);
    expect(
      canStart(
        setupReadiness({
          ...saved,
          status: { ...saved.status, ready: false, reason: "no_decision_key" },
        }),
      ),
    ).toBe(false);
  });
  it("never treats a missing or stale reading as either granted or denied", () => {
    for (const prior of [null, report, { ...report, ready: false }]) {
      expect(setupReadiness({ ...saved, report: prior, check: "checking" }).kind).toBe("checking");
      const failed = setupReadiness({ ...saved, report: prior, check: "failed" });
      expect(failed.kind).toBe("unknown");
      expect(canStart(failed)).toBe(false);
    }
  });
  it("distinguishes a host-only grant, denial and an administrator restriction", () => {
    const partial = setupReadiness({
      ...saved,
      report: {
        ...report,
        ready: false,
        controlList: "accessibility",
        permissions: { ...report.permissions, accessibility: "denied", screen: "relaunch" },
      },
    });
    expect(partial).toMatchObject({
      kind: "access",
      items: [
        { name: "accessibility", macName: "Accessibility", action: "settings" },
        { name: "screen", action: "relaunch" },
      ],
    });
    expect(
      setupReadiness({
        ...saved,
        report: {
          ...report,
          ready: false,
          permissions: { ...report.permissions, screen: "restricted" },
        },
      }),
    ).toMatchObject({ kind: "access", items: [{ name: "screen", action: "none" }] });
  });
  it("keeps a required stop tap even after a successful practice in another mode", () => {
    const lost: LiveAgentPermissionReport = {
      ...report,
      ready: false,
      required: [...report.required, "inputMonitoring"],
      permissions: { ...report.permissions, inputMonitoring: "missing", speech: "missing" },
    };
    const merged = mergeVoiceGrants(lost, report);
    expect(merged?.permissions.speech).toBe("granted");
    const result = setupReadiness({ ...saved, report: merged });
    expect(result).toMatchObject({
      kind: "access",
      items: [{ name: "inputMonitoring", macName: "Input Monitoring" }],
    });
    expect(canStart(result)).toBe(false);
    expect(mergeVoiceGrants(null, report)).toBeNull();
  });
});
