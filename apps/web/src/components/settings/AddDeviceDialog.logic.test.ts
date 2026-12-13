import { describe, expect, it } from "vite-plus/test";

import { addDevicePlan } from "./AddDeviceDialog.logic";

const machine = "M4";

describe("addDevicePlan", () => {

  it("asks for Connect first while this machine is signed out or off", () => {
    for (const connect of [
      { kind: "signed-out" } as const,
      { kind: "off", account: "sam@example.com" } as const,
      { kind: "unknown" } as const,
    ]) {
      for (const choice of ["phone", "computer"] as const) {
        const plan = addDevicePlan({ choice, connect, phones: null, machine });
        expect(plan.needsConnect).toBe(true);
        expect(plan.ready).toBeNull();
      }
    }
  });

  it("asks for nothing in a build without Connect: the fallback is the way in", () => {
    const plan = addDevicePlan({
      choice: "phone",
      connect: { kind: "unavailable" },
      phones: null,
      machine,
    });
    expect(plan.needsConnect).toBe(false);
    expect(plan.ready).toBeNull();
  });
});
