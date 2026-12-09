import { describe, expect, it } from "vite-plus/test";

import { signedOutBanner, type SignedOutBannerMachine } from "./signedOutBannerModel";

const machine = (
  name: string,
  facts: Partial<Omit<SignedOutBannerMachine, "name">> = {},
): SignedOutBannerMachine => ({
  name,
  needsSignIn: false,
  reachableFromMachine: false,
  connected: false,
  isThisMachine: false,
  ...facts,
});

const FLEET = [
  machine("m4", { connected: true, isThisMachine: true }),
  machine("M5", { needsSignIn: true, reachableFromMachine: true }),
  machine("m1", { connected: true, reachableFromMachine: true }),
  machine("m3", { connected: true }),
  machine("linux-mini", { connected: true }),
];

describe("signedOutBanner", () => {
  it("says a machine this machine's server reaches is running, and what is still connected", () => {
    expect(signedOutBanner({ signedOut: true, machines: FLEET })).toEqual({
      title: "Signed out of SpecWithCode Connect",
      body: "M5 is running, but this window can't reach it until you sign in. This machine is not affected. Still connected: m1, m3 and linux-mini.",
      cutOff: ["M5"],
    });
  });

  it("never says running for a machine nothing here has reached", () => {
    expect(
      signedOutBanner({
        signedOut: true,
        machines: [machine("M5", { needsSignIn: true }), machine("m3", { needsSignIn: true })],
      })?.body,
    ).toBe(
      "M5 and m3 can't be reached from this window until you sign in. This machine is not affected.",
    );
  });

  it("shows nothing while signed in, or while no machine needs the sign-in", () => {
    expect(signedOutBanner({ signedOut: false, machines: FLEET })).toBeNull();
    expect(
      signedOutBanner({
        signedOut: true,
        machines: FLEET.map((entry) => ({ ...entry, needsSignIn: false })),
      }),
    ).toBeNull();
  });

  it("never lists this machine as cut off", () => {
    expect(
      signedOutBanner({
        signedOut: true,
        machines: [machine("m4", { needsSignIn: true, isThisMachine: true })],
      }),
    ).toBeNull();
  });

});

