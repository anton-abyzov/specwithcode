import { describe, expect, it } from "vite-plus/test";

import { acpAgentInstallButton } from "./AcpRegistryRepair.logic";

const provider = (fields: {
  installed: boolean;
  version?: string | null;
  registryAvailableVersion?: string;
  status?: "ready" | "warning" | "error" | "disabled";
}) => ({ version: null, status: "ready" as const, ...fields });

describe("Install / update agent button", () => {
  it("offers Install when the agent is missing", () => {
    expect(acpAgentInstallButton(provider({ installed: false }), false)).toEqual({
      action: "install",
      label: "Install",
      disabled: false,
    });
  });

  it("offers the registry's newer version", () => {
    expect(
      acpAgentInstallButton(
        provider({ installed: true, version: "0.72.0", registryAvailableVersion: "0.73.1" }),
        false,
      ),
    ).toMatchObject({ action: "update", label: "Update to v0.73.1", disabled: false });
  });

  it("is disabled and says so when the install is current (Gemini CLI on m1)", () => {
    expect(
      acpAgentInstallButton(
        provider({ installed: true, version: "0.72.0", status: "warning" }),
        false,
      ),
    ).toEqual({ action: "current", label: "Up to date (v0.72.0)", disabled: true });
  });

  it("still lets a broken install be repaired", () => {
    expect(
      acpAgentInstallButton(
        provider({ installed: true, version: "0.72.0", status: "error" }),
        false,
      ),
    ).toMatchObject({ action: "reinstall", disabled: false });
  });

  it("shows progress while it runs", () => {
    expect(
      acpAgentInstallButton(
        provider({ installed: true, version: "0.72.0", registryAvailableVersion: "0.73.1" }),
        true,
      ),
    ).toMatchObject({ label: "Updating to v0.73.1…", disabled: true });
  });
});
