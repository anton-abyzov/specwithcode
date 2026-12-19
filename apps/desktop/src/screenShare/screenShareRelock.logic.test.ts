import { describe, expect, it, vi } from "vite-plus/test";
import { ScreenShareRelock } from "./screenShareRelock.logic.ts";

const owner = { sid: "one", device: { thumbprint: "desk" } };
const helper = () => ({
  configure: vi.fn(),
  keepAlive: vi.fn(),
  leaveUnlocked: vi.fn(async () => true),
  relock: vi.fn(async () => true),
  lockState: vi.fn(async () => ({ screenLocked: true, lockScreen: true })),
  stop: vi.fn(async () => {}),
});

const testClock = () => {
  let now = 0;
  const timers = new Set<{ at: number; run: () => void }>();
  const pending: Promise<unknown>[] = [];
  const result = vi.fn();
  const verifyOrphan = vi.fn(async () => true);
  const relock = new ScreenShareRelock({
    after: (ms, run) => {
      const timer = { at: now + ms, run };
      timers.add(timer);
      return () => timers.delete(timer);
    },
    result,
    verifyOrphan,
    track: (p) => pending.push(p),
  });
  const advance = async (ms: number) => {
    const end = now + ms;
    for (;;) {
      const tick = [...timers].filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!tick) break;
      now = tick.at;
      timers.delete(tick);
      tick.run();
      await Promise.all(pending);
    }
    now = end;
    await Promise.all(pending);
  };
  const link = helper();
  relock.arm(owner, link);
  return { advance, link, relock, result, verifyOrphan };
};

describe("Re-lock after remote control", () => {
  it.each(["viewer_ended", "viewer_silent", "no_host", "time_limit"] as const)(
    "holds the helper through 45 seconds after %s",
    async (reason) => {
      const { link, relock, result, advance } = testClock();
      expect(relock.end(owner, link, reason)).toBe(true);
      expect(link.configure).toHaveBeenCalledWith({
        lockScreen: false,
        lockClicks: false,
        relockOnExit: true,
      });
      await advance(44_999);
      expect(link.keepAlive).toHaveBeenCalledOnce();
      expect(link.stop).not.toHaveBeenCalled();
      expect(link.relock).not.toHaveBeenCalled();
      await advance(1);
      expect(link.relock).toHaveBeenCalledOnce();
      await advance(1_999);
      expect(result).not.toHaveBeenCalled();
      await advance(1);
      expect(link.lockState).toHaveBeenCalledOnce();
      expect(result).toHaveBeenCalledWith(owner.sid, true);
      expect(link.stop).toHaveBeenCalledOnce();
    },
  );

  it.each(["device_removed", "banner_lost", "grant_removed", "app_quit", "turned_off"] as const)(
    "starts right away on %s and detects a failed lock",
    async (reason) => {
      const { link, relock, result, advance } = testClock();
      link.lockState.mockResolvedValue({ screenLocked: false, lockScreen: false });
      relock.end(owner, link, reason);
      expect(link.relock).toHaveBeenCalledOnce();
      await advance(2_000);
      expect(result).toHaveBeenCalledWith(owner.sid, false);
    },
  );

  it.each(["viewer_ended", "stopped_at_machine"] as const)(
    "honours explicit leave or local Stop (%s)",
    async (reason) => {
      const { link, relock, advance } = testClock();
      relock.end(owner, link, reason, reason === "viewer_ended");
      await advance(60_000);
      expect(link.leaveUnlocked).toHaveBeenCalledOnce();
      expect(link.stop).toHaveBeenCalledOnce();
      expect(link.relock).not.toHaveBeenCalled();
    },
  );

  it("a new helper takes over an outstanding host-only check before grace expires", async () => {
    const { relock, link, advance, verifyOrphan } = testClock();
    relock.end(owner, link, "stopped_at_machine");
    relock.arm(owner, undefined);
    expect(relock.end(owner, undefined, "viewer_ended", false, 5000)).toBe(false);
    await advance(39_999);
    const next = { ...owner, sid: "two" };
    relock.reconnect(next);
    const fresh = helper();
    relock.replace(next, fresh);
    await advance(45_000);
    expect(verifyOrphan).not.toHaveBeenCalled();
    expect(fresh.keepAlive).toHaveBeenCalledOnce();
    relock.force();
    expect(fresh.relock).toHaveBeenCalledOnce();
  });

  it("keeps the old helper until the same device has an armed replacement", async () => {
    const { link, relock, advance } = testClock();
    relock.end(owner, link, "no_host");
    const next = { ...owner, sid: "two" };
    const other = { sid: "other", device: { thumbprint: "another" } };
    expect(relock.blocks(other)).toBe(true);
    relock.reconnect(other);
    expect(relock.armed(other)).toBe(false);
    relock.reconnect(next);
    await advance(90_000);
    expect(link.relock).not.toHaveBeenCalled();
    expect(link.stop).not.toHaveBeenCalled();
    const fresh = helper();
    relock.replace(next, fresh);
    expect(fresh.configure).toHaveBeenCalledWith(expect.objectContaining({ relockOnExit: true }));
    await advance(1);
    expect(link.leaveUnlocked).toHaveBeenCalledOnce();
    expect(link.stop).toHaveBeenCalledOnce();
    relock.end(next, fresh, "viewer_silent");
    await advance(45_000);
    expect(fresh.relock).toHaveBeenCalledOnce();
  });

  it("checks the lock after losing a parked helper and cancels the old timer", async () => {
    const { link, relock, advance, verifyOrphan, result } = testClock();
    relock.end(owner, link, "viewer_ended");
    relock.gone(link);
    await advance(60_000);
    expect(verifyOrphan).toHaveBeenCalledOnce();
    expect(result).toHaveBeenCalledWith(owner.sid, true);
    expect(link.relock).not.toHaveBeenCalled();
  });

  it("settled waits for independent verification after the helper exits", async () => {
    const { link, relock, result, verifyOrphan } = testClock();
    let finish!: (locked: boolean) => void;
    verifyOrphan.mockReturnValueOnce(
      new Promise<boolean>((resolve) => {
        finish = resolve;
      }),
    );
    relock.gone(link);
    const settled = vi.fn();
    const waiting = relock.settled().then(settled);
    await Promise.resolve();
    expect(settled).not.toHaveBeenCalled();
    finish(false);
    await waiting;
    expect(result).toHaveBeenCalledWith(owner.sid, false);
    expect(settled).toHaveBeenCalledOnce();
  });

  it("a grant removal during grace ends it only for that device", async () => {
    const { link, relock, advance } = testClock();
    relock.end(owner, link, "no_host");
    relock.force("other");
    expect(link.relock).not.toHaveBeenCalled();
    relock.force(owner.device.thumbprint);
    expect(link.relock).toHaveBeenCalledOnce();
    await advance(60_000);
    expect(link.relock).toHaveBeenCalledOnce();
  });
});
