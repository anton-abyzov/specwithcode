// @vitest-environment jsdom
import { act, createElement } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { StudioWorkGrant } from "@specweave-studio/contracts/studioFleet";
import { GRANT_END_RETRY_MS, nextGrantEndIn, useGrantExpiryRefresh } from "./useGrantExpiryRefresh";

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

describe("useGrantExpiryRefresh", () => {
  type Snapshot = { grants: StudioWorkGrant[] };
  const refresh = vi.fn();
  let rendered: ReactTestRenderer;
  function Probe({ snapshot }: { snapshot: Snapshot | null }) {
    useGrantExpiryRefresh(snapshot, refresh);
    return null;
  }
  const show = (snapshot: Snapshot | null) =>
    act(async () => {
      if (rendered) rendered.update(createElement(Probe, { snapshot }));
      else rendered = create(createElement(Probe, { snapshot }));
    });
  const pass = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));
  const ending = (): Snapshot => ({ grants: [grant({ expiresAt: "2026-12-03T05:01:00.000Z" })] });
  const total = GRANT_END_RETRY_MS.reduce((sum, ms) => sum + ms, 0);

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    refresh.mockClear();
    rendered = undefined as never;
  });
  afterEach(async () => {
    await act(async () => rendered?.unmount());
    vi.useRealTimers();
  });

  it("reads once, a second after the end", async () => {
    await show(ending());
    await pass(60_000);
    expect(refresh).not.toHaveBeenCalled();
    await pass(1_000);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("backs off and then stops while the server keeps answering that the same end is active", async () => {
    await show(ending());
    await pass(61_000);
    expect(refresh).toHaveBeenCalledTimes(1);
    // A server whose clock is behind answers afresh with the same active end, each time.
    for (const [index, wait] of GRANT_END_RETRY_MS.entries()) {
      await show(ending());
      await pass(wait - 1);
      expect(refresh).toHaveBeenCalledTimes(index + 1);
      await pass(1);
      expect(refresh).toHaveBeenCalledTimes(index + 2);
    }
    await show(ending());
    await pass(24 * 3_600_000);
    expect(refresh).toHaveBeenCalledTimes(GRANT_END_RETRY_MS.length + 1);
  });

  it("reads again after a read that failed and changed nothing", async () => {
    await show(ending());
    await pass(61_000);
    expect(refresh).toHaveBeenCalledTimes(1);
    // The failed read left the same snapshot in place: nothing re-renders.
    await pass(GRANT_END_RETRY_MS[0]);
    expect(refresh).toHaveBeenCalledTimes(2);
    // The grant now reads as ended: no more reads.
    await show({ grants: [grant({ status: "expired", expiresAt: null })] });
    await pass(total);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("starts over for a different end, and stops on unmount", async () => {
    await show(ending());
    await pass(61_000);
    await show({ grants: [grant({ expiresAt: "2026-12-03T06:00:00.000Z" })] });
    await pass(total);
    expect(refresh).toHaveBeenCalledTimes(1);
    await act(async () => rendered.unmount());
    rendered = undefined as never;
    await pass(24 * 3_600_000);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("still reads for a later end after an earlier one used up its reads", async () => {
    const later = "2026-12-03T07:00:00.000Z";
    const both = (): Snapshot => ({
      grants: [
        grant({
          coordinatorEnvironmentId: "env-a" as never,
          expiresAt: "2026-12-03T05:01:00.000Z",
        }),
        grant({ coordinatorEnvironmentId: "env-b" as never, expiresAt: later }),
      ],
    });
    await show(both());
    await pass(61_000);
    for (const wait of GRANT_END_RETRY_MS) {
      await show(both());
      await pass(wait);
    }
    const used = GRANT_END_RETRY_MS.length + 1;
    expect(refresh).toHaveBeenCalledTimes(used);
    // The first end is spent; the second still gets its read a second after it ends.
    await show(both());
    await pass(Date.parse(later) - Date.now());
    expect(refresh).toHaveBeenCalledTimes(used);
    await pass(1_000);
    expect(refresh).toHaveBeenCalledTimes(used + 1);
  });

  it("gives another machine's grant with the same end its own reads", async () => {
    const at = (coordinator: string): Snapshot => ({
      grants: [
        grant({
          coordinatorEnvironmentId: coordinator as never,
          expiresAt: "2026-12-03T05:01:00.000Z",
        }),
      ],
    });
    await show(at("env-a"));
    await pass(61_000);
    for (const wait of GRANT_END_RETRY_MS) {
      await show(at("env-a"));
      await pass(wait);
    }
    const used = GRANT_END_RETRY_MS.length + 1;
    expect(refresh).toHaveBeenCalledTimes(used);
    await show(at("env-b"));
    await pass(0);
    expect(refresh).toHaveBeenCalledTimes(used + 1);
  });

  it("reads when the window comes back into view", async () => {
    await show(null);
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
