import { describe, expect, it } from "vite-plus/test";
import type { StudioWorkGrant } from "@specweave-studio/contracts/studioFleet";
import { nextGrantEndIn } from "./useGrantExpiryRefresh";

const now = Date.parse("2026-12-03T05:00:00.000Z");
const grant = (extra: Partial<StudioWorkGrant>) =>
  ({ status: "active", expiresAt: null, ...extra }) as StudioWorkGrant;
const wait = (...grants: StudioWorkGrant[]) => nextGrantEndIn({ grants }, now);

describe("nextGrantEndIn", () => {
  it("waits for nothing when no active grant ends by itself", () => {
    expect(nextGrantEndIn(null, now)).toBeNull();
    expect(wait()).toBeNull();
    expect(wait(grant({}))).toBeNull();
    // A sign-in that machine renews has no end of its own.
    expect(wait(grant({ expiresAt: "2026-12-03T06:00:00.000Z", renews: true }))).toBeNull();
    expect(wait(grant({ status: "revoked", endsAt: "2026-12-03T06:00:00.000Z" }))).toBeNull();
  });

  it("reads again a second after the earliest end: a time limit or a sign-in that cannot renew", () => {
    expect(wait(grant({ expiresAt: "2026-12-03T06:00:00.000Z" }))).toBe(3_601_000);
    expect(
      wait(
        grant({ expiresAt: "2026-12-03T06:00:00.000Z" }),
        grant({ endsAt: "2026-12-03T05:30:00.000Z", renews: true }),
      ),
    ).toBe(1_801_000);
  });

  it("reads at once for an end already passed, and never waits past a timer's limit", () => {
    expect(wait(grant({ expiresAt: "2026-12-03T04:00:00.000Z" }))).toBe(1_000);
    expect(wait(grant({ expiresAt: "2027-12-03T04:00:00.000Z" }))).toBe(2 ** 31 - 1);
  });
});
