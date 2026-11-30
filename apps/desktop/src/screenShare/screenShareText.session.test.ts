import { SCREEN_SHARE_FEATURES, SCREEN_SHARE_RECORD } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import { live, makeDevice, rig, SID, type Rig } from "./screenShareSession.testkit.ts";

/** A live view whose person at the machine then allowed control for good. */
async function controlling(r: Rig) {
  const viewer = await live(r, await makeDevice());
  await viewer.tell(SCREEN_SHARE_RECORD.controlRequest, {});
  await r.sessions.answerPrompt(SID, "always");
  await viewer.drain();
  return viewer;
}

describe("text and the input source on the machine (1519 text)", () => {
  it("announces text only where control can work", async () => {
    const r = rig({ control: true });
    const viewer = await live(r, await makeDevice());
    const state = viewer.states.findLast((each) => each.phase === "live");
    expect(state?.phase === "live" ? state.features : []).toContain(SCREEN_SHARE_FEATURES.text);
    const s = rig();
    const viewing = await live(s, await makeDevice());
    const plain = viewing.states.findLast((each) => each.phase === "live");
    expect(plain?.phase === "live" ? plain.features : []).not.toContain(SCREEN_SHARE_FEATURES.text);
  });

  it("passes text to the helper in order with keys, and holds nothing for it", async () => {
    const r = rig({ control: true });
    const viewer = await controlling(r);
    await viewer.tell(SCREEN_SHARE_RECORD.input, {
      displayId: "1",
      events: [
        { t: "key", code: "ShiftLeft", down: true },
        { t: "text", text: "Й" },
        { t: "key", code: "ShiftLeft", down: false },
        { t: "text", text: "😀 ok" },
      ],
    });
    expect(r.control.posted.at(-1)).toEqual([
      { t: "key", code: "ShiftLeft", down: true },
      { t: "text", text: "Й" },
      { t: "key", code: "ShiftLeft", down: false },
      { t: "text", text: "😀 ok" },
    ]);
    // Nothing is held after text: no release is needed when the viewer goes quiet.
    await r.advance(6_000);
    expect(r.control.releases).toEqual([]);
    expect(r.closes).toEqual([]);
  });

  it("ends the session on text over the limit, with a control character or a lone surrogate", async () => {
    for (const text of ["x".repeat(21), "a\nb", "\ud83d", ""]) {
      const r = rig({ control: true });
      const viewer = await controlling(r);
      await viewer.tell(SCREEN_SHARE_RECORD.input, {
        displayId: "1",
        events: [{ t: "text", text }],
      });
      expect(r.closes.at(-1)?.reason, JSON.stringify(text)).toBe("protocol_error");
      expect(r.control.posted.flat().some((event) => event.t === "text")).toBe(false);
    }
  });

  it("drops text while the machine is locked, as it drops a key press", async () => {
    const r = rig({ control: true });
    const viewer = await controlling(r);
    r.state.grabs.push({ kind: "locked" });
    await r.advance(400);
    const posted = r.control.posted.length;
    await viewer.tell(SCREEN_SHARE_RECORD.input, {
      displayId: "1",
      events: [{ t: "text", text: "secret" }],
    });
    expect(r.control.posted.slice(posted).flat()).toEqual([]);
  });

  it("tells the input source in the controlling state, again only when it changes", async () => {
    const r = rig({ control: true });
    const viewer = await live(r, await makeDevice());
    await viewer.tell(SCREEN_SHARE_RECORD.controlRequest, {});
    const answered = r.sessions.answerPrompt(SID, "always");
    // Told while the helper starts: the first controlling state already has it.
    await viewer.drain();
    await answered;
    r.control.onInputSource?.({ name: "ABC" });
    await viewer.drain();
    const before = viewer.controls.length;
    r.control.onInputSource?.({ name: "ABC" });
    await viewer.drain();
    expect(viewer.controls.length).toBe(before);
    r.control.onInputSource?.({ name: "Russian" });
    r.control.onBlocked?.("locked");
    await viewer.drain();
    expect(viewer.controls.at(-2)).toEqual({
      mode: "controlling",
      inputSource: { name: "Russian" },
      text: true,
    });
    // A block keeps the input source in the state.
    expect(viewer.controls.at(-1)).toEqual({
      mode: "controlling",
      blocked: "locked",
      inputSource: { name: "Russian" },
      text: true,
    });
  });

  it("includes an input source told while the helper was starting in the first controlling state", async () => {
    const r = rig({ control: true });
    let open: () => void = () => {};
    r.control.heldStart = new Promise<void>((resolve) => {
      open = resolve;
    });
    const viewer = await live(r, await makeDevice());
    await viewer.tell(SCREEN_SHARE_RECORD.controlRequest, {});
    const answered = r.sessions.answerPrompt(SID, "always");
    await viewer.drain();
    r.control.onInputSource?.({ name: "ABC" });
    open();
    await answered;
    await viewer.drain();
    expect(viewer.controls.find((control) => control.mode === "controlling")).toEqual({
      mode: "controlling",
      inputSource: { name: "ABC" },
      text: true,
    });
  });
});
