import { describe, expect, it } from "vite-plus/test";

import { addDevicePlan, PRIVATE_PAIRING_TARGET } from "./AddDeviceDialog.logic";
import { PHONE_APP_URL } from "./PhoneConnect.logic";

const on = { kind: "on", account: "sam@example.com" } as const;
const machine = "M4";

describe("addDevicePlan", () => {
  it("gives a phone the store code, the account and the private QR as the way around", () => {
    const plan = addDevicePlan({ choice: "phone", connect: on, phones: 0, machine });
    expect(plan.needsConnect).toBe(false);
    expect(plan.url).toBe(PHONE_APP_URL);
    expect(plan.shownUrl).toBe("specwithcode.com/get");
    expect(plan.steps.map((step) => step.text)).toEqual([
      "Scan the code with the phone's camera. It opens the App Store on an iPhone and Google Play on Android.",
      "Sign in as {account}.",
      "{machine} shows up on the phone by itself, and the phone shows up here.",
    ]);
    expect(plan.steps[1]!.values).toEqual({ account: "sam@example.com" });
    expect(plan.fallback.target).toBe(PRIVATE_PAIRING_TARGET);
    expect(plan.fallback.action.text).toBe("Pair with a private QR code");
  });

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
