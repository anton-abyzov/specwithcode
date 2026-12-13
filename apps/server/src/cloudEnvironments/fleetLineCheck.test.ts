import { describe, expect, it } from "vite-plus/test";

import { FLEET_JOIN_PREFIX } from "../studioFleetJoin.ts";
import { cloudFleetLineRefusal } from "./fleetLineCheck.ts";

const line = (fields: Record<string, unknown>) =>
  `${FLEET_JOIN_PREFIX}${Buffer.from(JSON.stringify(fields)).toString("base64url")}`;
const invite = (environmentId: string, url: string) =>
  line({ v: 2, url, environmentId, label: "build-box", redeem: "redeem-token" });

describe("broker fleet step line check (1648)", () => {
  it("accepts the linked VM's own https invitation", () => {
    expect(
      cloudFleetLineRefusal(
        invite("vm-env", "https://prod-0123456789abcdef.spec-weave.com"),
        "vm-env",
      ),
    ).toBeNull();
  });

  it("refuses a line naming another machine", () => {
    expect(
      cloudFleetLineRefusal(
        invite("other-env", "https://prod-0123456789abcdef.spec-weave.com"),
        "vm-env",
      ),
    ).toMatch(/different machine/);
  });

  it("refuses an internal http address", () => {
    // The join decoder or this check refuses it; either way nothing is contacted.
    expect(
      cloudFleetLineRefusal(invite("vm-env", "http://169.254.169.254/"), "vm-env"),
    ).not.toBeNull();
  });

  it("refuses a line it cannot read", () => {
    expect(cloudFleetLineRefusal("swc-machine-line", "vm-env")).toMatch(/could not be read/);
  });
});
