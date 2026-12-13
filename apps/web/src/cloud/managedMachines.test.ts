import { describe, expect, it } from "vite-plus/test";

import { managedMachineIds } from "./managedMachines";

describe("managedMachineIds", () => {
  it("collects the environments of cloud machines and SSH hosts, skipping those not joined yet", () => {
    const ids = managedMachineIds({
      environments: [{ environmentId: "env-vm" }, { environmentId: null }],
      sshHosts: [{ environmentId: "env-ssh" }, { environmentId: "" }],
    } as never);
    expect([...ids].sort()).toEqual(["env-ssh", "env-vm"]);
  });

  it("is empty with no list and with an older server's list without SSH hosts", () => {
    expect(managedMachineIds(null).size).toBe(0);
    expect(managedMachineIds({ environments: [] } as never).size).toBe(0);
  });
});
