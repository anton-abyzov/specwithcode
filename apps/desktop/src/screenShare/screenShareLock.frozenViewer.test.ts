import { expect, it } from "vite-plus/test";
import { connect, makeDevice, rig } from "./screenShareSession.testkit.ts";

// Frozen at 1519. This viewer knows viewport (20) and controlRequest (21).
// Unknown feature names have no effect. It never sends the new opt-in.
it("keeps a pre-lock-screen viewer on its placard even with a new helper and every grant", async () => {
  const r = rig({ control: true, lockScreen: true });
  const d = await makeDevice();
  d.device = { ...d.device, linked: true };
  r.store.addGrant(d.device);
  r.store.addControlGrant(d.device);
  r.store.addUnlockGrant(d.device.thumbprint);
  const v = (await connect(r, d))!;
  await v.tell(20, { width: 1024, height: 768, picture: "auto" });
  await v.tell(21, {});
  expect(v.controls.at(-1)?.mode).toBe("controlling");
  r.state.lockState = "locked";
  r.control.onGate?.("lock_screen");
  r.control.onBlocked?.("locked");
  r.state.grabs.push(
    { kind: "locked" },
    { kind: "lock_frame", jpeg: new Uint8Array([4]), width: 1, height: 1, digest: "private" },
  );
  await r.advance(1200);
  await v.drain();
  expect(v.states.at(-1)).toEqual({ phase: "locked" });
  expect(v.states.some((s) => "lockScreen" in s)).toBe(false);
  expect(r.state.looks.some((look) => look?.lockScreenView)).toBe(false);
  expect(r.control.configs.some((c) => c.lockScreen || c.lockClicks)).toBe(false);
  expect(v.frames).toHaveLength(0);
  expect(r.closes).toHaveLength(0);
});
