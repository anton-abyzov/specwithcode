import { describe, expect, it } from "vite-plus/test";

import {
  OWN_ROUTE_HINT,
  cloudCostLines,
  createBlockedReason,
  needsWindowToken,
} from "./cloudEnvironments.logic";
import { ENV, SNAPSHOT } from "./cloudEnvironments.testkit";

const createInput = {
  canWrite: true,
  snapshot: SNAPSHOT,
  slots: { used: 1, max: 3 },
  label: "build-box-2",
  sizeId: "cpx22",
  location: "hel1",
};

describe("cloud environments card", () => {
  it("states running, IPv4 and snapshot cost", () => {
    expect(cloudCostLines(ENV)).toEqual([
      "€0.0128 an hour while running, at most €7.99 a month (net).",
      "IPv4 €0.50 a month while running, released with the server.",
      "Asleep: snapshot 3.2 GB, €0.05 a month.",
    ]);
  });

  it("offers the user's own route instead of Create at the link limit", () => {
    expect(createBlockedReason(createInput)).toBeNull();
    expect(createBlockedReason({ ...createInput, slots: { used: 3, max: 3 } })).toBe(
      OWN_ROUTE_HINT,
    );
    expect(createBlockedReason({ ...createInput, slots: { used: 9, max: null } })).toBeNull();
  });

  it("needs a token, a Connect address and write scope before Create", () => {
    expect(createBlockedReason({ ...createInput, canWrite: false })).toMatch(/cannot change/);
    expect(
      createBlockedReason({ ...createInput, snapshot: { ...SNAPSHOT, tokenStored: false } }),
    ).toBe("Save a Hetzner token first.");
    expect(
      createBlockedReason({ ...createInput, snapshot: { ...SNAPSHOT, brokerAddress: null } }),
    ).toMatch(/Turn on Connect/);
  });

  it("asks the window for a token only while a VM waits or slots wait to be freed", () => {
    expect(needsWindowToken(SNAPSHOT)).toBe(false);
    // A host set up over SSH waits for the same token, with no VM or Hetzner token (1647).
    const sshHost = {
      id: "ssh-1",
      label: "VPS",
      destination: "root@vps",
      state: "linking" as const,
      detail: null,
      environmentId: null,
      fleetMachineId: null,
      slotHeld: false,
      createdAt: "2026-12-05T10:00:00.000Z",
      updatedAt: "2026-12-05T10:00:00.000Z",
    };
    expect(needsWindowToken({ ...SNAPSHOT, environments: [], sshHosts: [sshHost] })).toBe(true);
    expect(
      needsWindowToken({
        ...SNAPSHOT,
        environments: [],
        sshHosts: [{ ...sshHost, state: "running" }],
      }),
    ).toBe(false);
    expect(needsWindowToken({ ...SNAPSHOT, pendingUnlinks: 1 })).toBe(true);
    expect(needsWindowToken({ ...SNAPSHOT, environments: [{ ...ENV, state: "linking" }] })).toBe(
      true,
    );
  });
});
