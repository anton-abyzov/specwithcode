import {
  SCREEN_SHARE_RECORD as R,
  SCREEN_SHARE_UNLOCK_PAUSE_MS,
  packScreenShareUnlock,
} from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";
import { connect, makeDevice, rig, SID, SID2, type Rig } from "./screenShareSession.testkit.ts";

const view = { width: 1200, height: 800, picture: "auto", lockScreen: true };
const key = { t: "key", code: "KeyA", down: true };
const click = { t: "button", button: "left", down: true, x: 0.4, y: 0.5 };
const lockFrame = {
  kind: "lock_frame" as const,
  digest: "lock",
  width: 10,
  height: 10,
  jpeg: new Uint8Array([31]),
};
const log = (r: Rig) => r.store.audit.flatMap((entry) => entry.lock?.map((e) => e.event) ?? []);
const setup = async (missing = "") => {
  const r = rig({ control: true, lockScreen: missing !== "gate" });
  r.state.lockState = "locked";
  r.state.grabs.push({ kind: "locked" });
  const d = await makeDevice();
  if (missing !== "proof") d.device = { ...d.device, linked: true };
  if (missing === "desktop") d.device = { ...d.device, kind: "phone" };
  r.store.addGrant(d.device);
  if (missing !== "control") r.store.addControlGrant(d.device);
  if (missing !== "grant") r.store.addUnlockGrant(d.device.thumbprint);
  const v = (await connect(r, d))!;
  return { r, d, v };
};
const start = async () => {
  const { r, d, v } = await setup();
  await v.tell(R.viewport, view);
  await v.tell(R.controlRequest, {});
  const input = (...events: unknown[]) => v.tell(R.input, { displayId: "1", events });
  const submit = async () => {
    const bytes = packScreenShareUnlock("fixture");
    if (typeof bytes === "string") throw new Error(bytes);
    try {
      await v.tellBytes(R.unlock, bytes);
    } finally {
      bytes.fill(0);
    }
  };
  const succeed = () => {
    r.control.result = { ok: true };
    return submit();
  };
  return { r, d, v, input, submit, succeed };
};

describe("lock-screen control", () => {
  it.each(["gate", "control", "grant", "proof", "desktop"])(
    "refuses without %s",
    async (missing) => {
      const { r, v } = await setup(missing);
      const state = v.states.find((s) => s.phase === "live");
      expect(state?.features).not.toContain("lock_screen");
      expect(state?.features?.includes("lock_screen_available")).toBe(missing !== "gate");
      await v.tell(R.viewport, view);
      await v.tell(R.controlRequest, {});
      expect(r.control.starts).toBe(0);
      expect(v.states.at(-1)).toMatchObject({ phase: "locked" });
      expect(v.frames).toHaveLength(0);
    },
  );

  it("uses the gate of the actual running helper even when the cached probe was newer", async () => {
    const { r, v } = await setup();
    r.control.helperGate3 = false;
    await v.tell(R.viewport, view);
    await v.tell(R.controlRequest, {});
    expect(v.states.findLast((s) => s.phase === "live")?.features).not.toContain("lock_screen");
    expect(v.states.at(-1)).toEqual({ phase: "locked" });
    expect(r.control.configs).toHaveLength(0);
  });

  it("starts locked with a grant, waits for a drawn picture for clicks, then revokes them on loss", async () => {
    const { r, v, input } = await start();
    expect(r.prompts).toHaveLength(0);
    expect(r.banners).toHaveLength(0);
    expect(v.states.at(-1)).toMatchObject({
      phase: "live",
      lockScreen: { state: "locked", picture: false },
    });
    expect(v.controls.at(-1)).toMatchObject({ mode: "controlling" });
    expect(v.controls.at(-1)).not.toHaveProperty("blocked");
    await input(key, click);
    expect(r.control.posted.at(-1)).toEqual([key]);
    r.state.grabs.push(lockFrame);
    await r.advance(500);
    await v.drain();
    expect(v.frames).toHaveLength(1);
    expect(v.states.at(-1)).toMatchObject({ lockScreen: { picture: true } });
    expect(r.control.configs.at(-1)).toMatchObject({ lockClicks: false });
    await v.tell(R.frameReceived, { seq: 1 });
    expect(r.control.configs.at(-1)).toMatchObject({ lockClicks: true });
    await input(click);
    expect(r.control.posted.at(-1)?.[0]).toMatchObject({ t: "button" });
    r.state.grabs.push({ kind: "locked", picture: false });
    await r.advance(500);
    await v.drain();
    expect(r.control.configs.at(-1)).toMatchObject({ lockScreen: true, lockClicks: false });
    await input(click, key);
    expect(r.control.posted.at(-1)).toEqual([key]);
    expect(r.closes).toHaveLength(0);
  });

  it.each(["unlock", "lock", "control exit"])(
    "discards a frame overtaken by %s and can send the next frame",
    async (transition) => {
      const { r, v, succeed } = await start();
      const desktop = { ...lockFrame, kind: "frame" as const, digest: "desktop" };
      if (transition === "lock") {
        await succeed();
        await r.advance(0);
      }
      const frame = transition === "lock" ? desktop : lockFrame;
      let release!: (value: typeof frame) => void;
      r.state.heldGrab = new Promise<typeof frame>((resolve) => {
        release = resolve;
      });
      const advancing = r.advance(500);
      release(frame);
      // Run the capture continuations, keeping the asynchronous seal in flight.
      for (let n = 0; n < 20; ++n) await Promise.resolve();
      expect(r.state.heldGrab).toBeNull();
      if (transition === "control exit") r.control.onExit?.();
      else {
        r.state.lockState = transition === "lock" ? "locked" : "unlocked";
        r.control.onGate?.(transition === "lock" ? "lock_screen" : null);
        r.control.onBlocked?.(transition === "lock" ? "locked" : null);
      }
      await advancing;
      await v.drain();
      expect(r.closes).toEqual([]);
      expect(v.frames).toHaveLength(0);
      expect(r.control.relocks).toBe(0);
      if (transition === "control exit") {
        expect(v.controls.at(-1)).toMatchObject({ mode: "viewing" });
        await r.sessions.controlGone();
        await v.tell(R.controlRequest, {});
      }
      if (transition === "unlock") expect(v.states.at(-1)).toMatchObject({ relock: "armed" });
      r.state.grabs.push(transition === "unlock" ? desktop : lockFrame);
      await r.advance(500);
      await v.drain();
      expect(v.frames).toHaveLength(1);
      expect(r.control.configs.at(-1)).toMatchObject({ lockClicks: false });
      await v.tell(R.frameReceived, { seq: 1 });
      expect(r.control.configs.at(-1)).toMatchObject({ lockClicks: false });
      await v.tell(R.frameReceived, { seq: 2 });
      expect(r.control.configs.at(-1)).toMatchObject({ lockClicks: transition !== "unlock" });
    },
  );

  it("drops lock input and frames while the host cannot read its own session", async () => {
    const { r, v, input, submit } = await start();
    r.state.lockState = "unknown";
    r.control.onGate?.("locked");
    await input(key);
    await submit();
    r.state.grabs.push(lockFrame);
    await r.advance(500);
    await v.drain();
    expect(v.frames).toHaveLength(0);
    expect(r.control.posted.flat()).toHaveLength(0);
    expect(r.control.unlocks).toHaveLength(0);
    expect(v.states.at(-1)).toEqual({ phase: "locked" });
    r.state.lockState = "locked";
    r.control.onGate?.("lock_screen");
    await v.drain();
    expect(v.states.at(-1)).toMatchObject({ lockScreen: { picture: false } });
  });

  it("counts a failed Return alongside two failed submissions and pauses the same device across reconnect", async () => {
    const { r, v, input, submit, d } = await start();
    await submit();
    await r.advance(9999);
    await submit();
    expect(r.control.unlocks).toHaveLength(1);
    await r.advance(1);
    await submit();
    expect(r.control.unlocks).toHaveLength(2);
    expect(r.control.unlocks.every((bytes) => bytes.every((value) => value === 0))).toBe(true);
    await input({ ...key, code: "Enter" });
    await r.advance(4999);
    expect(log(r).filter((e) => e === "unlock_failed")).toHaveLength(2);
    await r.advance(1);
    await v.drain();
    const until = r.now() + SCREEN_SHARE_UNLOCK_PAUSE_MS;
    expect(v.states.at(-1)).toMatchObject({ lockScreen: { state: "paused", pausedUntil: until } });
    expect(r.control.configs.at(-1)).toMatchObject({ lockScreen: false, lockClicks: false });
    await r.advance(5000);
    const count = r.control.posted.flat().length;
    await input(key);
    await submit();
    expect(r.control.posted.flat()).toHaveLength(count);
    expect(r.control.unlocks).toHaveLength(2);
    await v.tell(R.end, {});
    r.state.grabs.push({ kind: "locked" });
    const next = (await connect(r, d, { sid: SID2 }))!;
    await next.tell(R.viewport, view);
    await next.tell(R.controlRequest, {});
    expect(next.states.at(-1)).toMatchObject({
      lockScreen: { state: "paused", pausedUntil: until },
    });
    await next.tell(R.end, {});
    await r.advance(until - r.now());
    r.state.grabs.push({ kind: "locked" });
    const after = (await connect(r, d))!;
    await after.tell(R.viewport, view);
    await after.tell(R.controlRequest, {});
    expect(after.states.at(-1)).toMatchObject({ lockScreen: { state: "locked" } });
    expect(r.control.configs.at(-1)).toMatchObject({ lockScreen: true });
  });

  it("arms on a plain-key unlock and restores the banner before the first desktop frame", async () => {
    const { r, v, input } = await start();
    await input({ ...key, code: "NumpadEnter" });
    r.state.lockState = "unlocked";
    r.control.onGate?.(null);
    r.control.onBlocked?.(null);
    await r.advance(5000);
    await v.drain();
    expect(r.banners.at(-1)).toMatchObject({ controlling: true, unlocked: true });
    expect(v.states.at(-1)).toMatchObject({ relock: "armed" });
    expect(log(r)).toEqual(["unlock_tried", "unlock_ok"]);
    await v.tell(R.end, {});
    await r.advance(44999);
    expect(r.control.keeps).toBeGreaterThan(0);
    expect(r.control.relocks + r.control.stops).toBe(0);
    await r.advance(1);
    expect(r.control.relocks).toBe(1);
    r.state.lockState = "locked";
    await r.advance(2000);
    expect(log(r).at(-1)).toBe("relocked");
    expect(r.control.stops).toBe(1);
  });

  it("holds desktop input until the banner is ready, and locks at the two-second deadline", async () => {
    const { r, input, succeed } = await start();
    r.state.heldBannerReady = new Promise(() => {});
    await succeed();
    await input(key);
    await r.advance(1999);
    expect(r.control.posted.flat()).toHaveLength(0);
    expect(r.closes).toHaveLength(0);
    await r.advance(1);
    expect(r.closes).toEqual([{ sid: SID, reason: "banner_lost" }]);
    expect(r.control.relocks).toBe(1);
    await r.advance(2000);
    expect(log(r).at(-1)).toBe("relock_failed");
  });

  it.each(["end", "local"])("disarms only on explicit %s leave choice", async (choice) => {
    const { r, v, succeed } = await start();
    await succeed();
    if (choice === "local") r.sessions.stop();
    else await v.tell(R.end, { leaveUnlocked: true });
    await r.advance(47000);
    expect(r.control.leaves).toBe(1);
    expect(r.control.relocks).toBe(0);
  });

  it.each(["device", "permission", "banner", "shutdown"])(
    "immediately locks after %s loss",
    async (reason) => {
      const { r, succeed, d } = await start();
      await succeed();
      if (reason === "device") r.sessions.removeGrant(d.device.thumbprint);
      if (reason === "permission") await r.sessions.setUnlockGrant(d.device.thumbprint, false);
      if (reason === "banner") r.sessions.bannerLost();
      if (reason === "shutdown") r.sessions.shutdown();
      expect(r.control.relocks).toBe(1);
      await r.advance(1999);
      expect(log(r)).not.toContain("relock_failed");
      await r.advance(1);
      expect(log(r)).toContain("relock_failed");
    },
  );

  it("remembers the duty when the same approved device comes back during grace", async () => {
    const { r, d, succeed } = await start();
    await succeed();
    r.sessions.disconnected();
    await r.advance(44000);
    const v = (await connect(r, d, { sid: SID2 }))!;
    await v.tell(R.viewport, view);
    await v.tell(R.controlRequest, {});
    await r.advance(5000);
    expect(r.control.relocks).toBe(0);
    expect(v.states.at(-1)).toMatchObject({ relock: "armed" });
    await v.tell(R.controlEnd, {});
    await r.advance(45000);
    expect(r.control.relocks).toBe(1);
    await r.advance(2000);
    await v.drain();
    expect(v.states.at(-1)).toMatchObject({ relock: "failed" });
  });
});
