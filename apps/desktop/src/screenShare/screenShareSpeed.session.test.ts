// @effect-diagnostics globalDate:off -- Test fixtures format a fixed clock.
/**
 * 1519 speed: the next look comes as soon as a changing picture was received
 * or input was read, not at the next timer; frames say which input the look
 * had seen; and the app that holds macOS secure input is named to the viewer.
 */
import {
  SCREEN_SHARE_FRAME_FAST_MS,
  SCREEN_SHARE_FRAME_MIN_MS,
  SCREEN_SHARE_RECORD,
} from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import { CONTROL_FRAME_FAST_MS } from "./screenSharePicture.logic.ts";
import { frame, live, makeDevice, rig, SID, type Rig } from "./screenShareSession.testkit.ts";

const VIEWPORT = { width: 2560, height: 1680, picture: "auto" };

async function watching(r: Rig) {
  const viewer = await live(r, await makeDevice());
  await viewer.tell(SCREEN_SHARE_RECORD.viewport, VIEWPORT);
  await viewer.tell(SCREEN_SHARE_RECORD.frameReceived, { seq: 1 });
  // The look at the slow pace that picks up the viewport.
  await r.advance(SCREEN_SHARE_FRAME_MIN_MS);
  await viewer.drain();
  return viewer;
}

async function controlling(r: Rig) {
  const viewer = await watching(r);
  await viewer.tell(SCREEN_SHARE_RECORD.controlRequest, {});
  await r.sessions.answerPrompt(SID, "always");
  await viewer.drain();
  return viewer;
}

describe("the next look does not wait for the timer (1519)", () => {
  it("a changing picture is looked at again as soon as the viewer received it", async () => {
    const r = rig();
    r.state.grabs.push(frame("a"), frame("b"), frame("c"));
    const viewer = await watching(r);
    expect(viewer.frames).toHaveLength(2);
    const looks = r.state.grabbed.length;
    await viewer.tell(SCREEN_SHARE_RECORD.frameReceived, { seq: 2 });
    await r.advance(0);
    await viewer.drain();
    expect(r.state.grabbed.length).toBe(looks + 1);
    expect(viewer.frames).toHaveLength(3);
  });

  it("a viewer that never said its viewport keeps slice 1's pace after a confirm", async () => {
    const r = rig();
    r.state.grabs.push(frame("a"), frame("b"));
    const viewer = await live(r, await makeDevice());
    expect(viewer.frames).toHaveLength(1);
    const looks = r.state.grabbed.length;
    await viewer.tell(SCREEN_SHARE_RECORD.frameReceived, { seq: 1 });
    await r.advance(SCREEN_SHARE_FRAME_FAST_MS);
    expect(r.state.grabbed.length).toBe(looks);
    await r.advance(SCREEN_SHARE_FRAME_MIN_MS);
    expect(r.state.grabbed.length).toBe(looks + 1);
    expect(r.closes).toEqual([]);
  });

  it("classic keeps the slice 1 pace after a confirm and after input", async () => {
    const r = rig({ control: true });
    r.state.grabs.push(frame("a"), frame("b"), frame("c"), frame("d"));
    const viewer = await live(r, await makeDevice());
    await viewer.tell(SCREEN_SHARE_RECORD.viewport, { ...VIEWPORT, picture: "classic" });
    await viewer.tell(SCREEN_SHARE_RECORD.frameReceived, { seq: 1 });
    await r.advance(SCREEN_SHARE_FRAME_MIN_MS);
    await viewer.drain();
    await viewer.tell(SCREEN_SHARE_RECORD.controlRequest, {});
    await r.sessions.answerPrompt(SID, "always");
    await viewer.drain();
    const looks = r.state.grabbed.length;
    await viewer.tell(SCREEN_SHARE_RECORD.frameReceived, { seq: viewer.frames.at(-1)!.header.seq });
    await viewer.tell(SCREEN_SHARE_RECORD.input, {
      displayId: "1",
      events: [{ t: "key", code: "KeyA", down: true }],
      n: 1,
    });
    await r.advance(SCREEN_SHARE_FRAME_FAST_MS);
    expect(r.state.grabbed.length).toBe(looks);
    expect(r.closes).toEqual([]);
  });

  it("turning to classic after a quick look was armed keeps the slice 1 pace from the last look", async () => {
    const r = rig();
    r.state.grabs.push(frame("a"), frame("b"), frame("c"), frame("d"));
    const viewer = await watching(r);
    expect(viewer.frames).toHaveLength(2);
    // A quick look right after the confirm: the last look is now.
    await viewer.tell(SCREEN_SHARE_RECORD.frameReceived, { seq: 2 });
    await r.advance(0);
    await viewer.drain();
    expect(viewer.frames).toHaveLength(3);
    const looks = r.state.grabbed.length;
    // Its confirm arms another quick look, then the viewer turns to classic before it runs.
    await viewer.tell(SCREEN_SHARE_RECORD.frameReceived, { seq: 3 });
    await viewer.tell(SCREEN_SHARE_RECORD.viewport, { ...VIEWPORT, picture: "classic" });
    await r.advance(0);
    expect(r.state.grabbed.length).toBe(looks);
    await r.advance(SCREEN_SHARE_FRAME_MIN_MS);
    expect(r.state.grabbed.length).toBe(looks + 1);
    expect(r.closes).toEqual([]);
  });

  it("input is looked at within a frame's time, the looks after it stay quick, and the frame names the input", async () => {
    const r = rig({ control: true });
    r.state.grabs.push(frame("a"), frame("b"));
    const viewer = await controlling(r);
    await viewer.tell(SCREEN_SHARE_RECORD.frameReceived, { seq: 2 });
    // Quiet: the quick looks run out.
    for (let index = 0; index < 4; index += 1) await r.advance(SCREEN_SHARE_FRAME_FAST_MS);
    const looks = r.state.grabbed.length;
    r.state.grabs.push(frame("typed"), frame("typed-more"));
    await viewer.tell(SCREEN_SHARE_RECORD.input, {
      displayId: "1",
      events: [{ t: "key", code: "KeyA", down: true }],
      n: 7,
    });
    await r.advance(16);
    await viewer.drain();
    expect(r.state.grabbed.length).toBe(looks + 1);
    expect(viewer.frames.at(-1)!.header.stats?.input).toBe(7);
    await viewer.tell(SCREEN_SHARE_RECORD.frameReceived, { seq: viewer.frames.at(-1)!.header.seq });
    await r.advance(CONTROL_FRAME_FAST_MS);
    expect(r.state.grabbed.length).toBeGreaterThanOrEqual(looks + 2);
    expect(r.closes).toEqual([]);
  });

  it("a record number that is not a positive whole number is not echoed", async () => {
    const r = rig({ control: true });
    r.state.grabs.push(frame("a"), frame("b"), frame("c"));
    const viewer = await controlling(r);
    await viewer.tell(SCREEN_SHARE_RECORD.frameReceived, { seq: 2 });
    await viewer.tell(SCREEN_SHARE_RECORD.input, {
      displayId: "1",
      events: [{ t: "key", code: "KeyA", down: true }],
      n: -3,
    });
    await r.advance(SCREEN_SHARE_FRAME_MIN_MS);
    await viewer.drain();
    expect(viewer.frames.at(-1)!.header.stats).not.toHaveProperty("input");
    expect(r.closes).toEqual([]);
  });
});

describe("the app holding secure input is named (1519)", () => {
  it("says which app turned secure input on, and drops the name with any other block", async () => {
    const r = rig({ control: true });
    r.state.grabs.push(frame("a"), frame("b"));
    const viewer = await controlling(r);
    r.control.onBlocked?.("secure_input", "Terminal");
    r.control.onBlocked?.("secure_input", "Terminal");
    r.control.onBlocked?.("secure_input", "1Password");
    r.control.onBlocked?.("browser", "Terminal");
    r.control.onBlocked?.(null);
    await viewer.drain();
    expect(viewer.controls.slice(-4)).toEqual([
      { mode: "controlling", blocked: "secure_input", holder: "Terminal" },
      { mode: "controlling", blocked: "secure_input", holder: "1Password" },
      { mode: "controlling", blocked: "browser" },
      { mode: "controlling" },
    ]);
  });
});
