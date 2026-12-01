// @effect-diagnostics globalTimers:off -- Tests wait a few real milliseconds for streams and crypto.
/**
 * 1519 security review of screen control at v1.1.12 (`review-security-v1112-1.md`): the banner
 * stays until the helper has exited, a banner counts only once its page said it is ready, the
 * receive queue is bounded, and one rescue owner for a helper that went away.
 */
import { SCREEN_SHARE_RECORD, SCREEN_SHARE_WIRE } from "@specweave-studio/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { INBOX_BYTES, INBOX_RECORDS } from "./screenShareSession.logic.ts";
import {
  encoder,
  frame,
  live,
  makeDevice,
  rig,
  SID,
  SID2,
  connect,
  type Rig,
} from "./screenShareSession.testkit.ts";

async function controlling(r: Rig) {
  const viewer = await live(r, await makeDevice());
  await viewer.tell(SCREEN_SHARE_RECORD.controlRequest, {});
  await r.sessions.answerPrompt(SID, "always");
  await viewer.drain();
  return viewer;
}

const deferred = <T = void>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

const keyDown = { displayId: "1", events: [{ t: "key", code: "KeyA", down: true }] };

/** Sends a sealed record without waiting for the session to go idle (a helper exit may be held). */
async function send(viewer: Awaited<ReturnType<typeof live>>, r: Rig, type: number, body: unknown) {
  const record = await viewer.sealer.seal(type, encoder.encode(JSON.stringify(body)));
  r.sessions.received(viewer.sid, new Uint8Array([SCREEN_SHARE_WIRE.sealed, ...record]));
}

describe("Stop keeps the indicator until the helper is gone (major 2)", () => {
  it("Stop at the machine: the banner stays until the helper exits, then goes", async () => {
    const r = rig({ control: true });
    await controlling(r);
    const exit = deferred();
    r.control.heldExit = exit.promise;
    r.sessions.stop();
    expect(r.control.stops).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(r.state.bannerVisible).toBe(true);
    exit.resolve();
    await vi.waitFor(() => expect(r.state.bannerVisible).toBe(false));
    expect(r.closes.at(-1)?.reason).toBe("stopped_at_machine");
  });

  it("back to viewing: the banner says controlling until the helper exits", async () => {
    const r = rig({ control: true });
    const viewer = await controlling(r);
    const exit = deferred();
    r.control.heldExit = exit.promise;
    await send(viewer, r, SCREEN_SHARE_RECORD.controlEnd, {});
    await vi.waitFor(() => expect(r.control.stops).toBe(1));
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(r.banners.at(-1)?.controlling).toBe(true);
    exit.resolve();
    await viewer.drain();
    expect(r.banners.at(-1)?.controlling).toBeUndefined();
    expect(viewer.controls.at(-1)).toEqual({ mode: "viewing", reason: "ended" });
  });

  it("no new session opens while the last one's helper is still on its way out", async () => {
    const r = rig({ control: true });
    await controlling(r);
    const exit = deferred();
    r.control.heldExit = exit.promise;
    r.sessions.stop();
    await vi.waitFor(() => expect(r.closes).toHaveLength(1));
    expect(r.state.bannerVisible).toBe(true);
    expect(r.sessions.status().busy).toBe(true);
    // Its banner still says who controlled: nobody else's session starts under it.
    expect(await connect(r, await makeDevice("Phone"), { sid: SID2 })).toBeNull();
    expect(r.closes.at(-1)).toEqual({ sid: SID2, reason: "busy" });
    exit.resolve();
    await r.sessions.controlGone();
    await vi.waitFor(() => expect(r.state.bannerVisible).toBe(false));
    expect(r.sessions.status().busy).toBe(false);
  });

  it("a second end while the helper is still on its way out keeps the banner too (round 2)", async () => {
    const r = rig({ control: true });
    const viewer = await controlling(r);
    const exit = deferred();
    r.control.heldExit = exit.promise;
    // The viewer ends control, then the owner presses Stop before the helper is gone.
    await send(viewer, r, SCREEN_SHARE_RECORD.controlEnd, {});
    await vi.waitFor(() => expect(r.control.stops).toBe(1));
    r.sessions.stop();
    await vi.waitFor(() => expect(r.closes).toHaveLength(1));
    expect(r.state.bannerVisible).toBe(true);
    expect(r.banners.at(-1)?.controlling).toBe(true);
    exit.resolve();
    await r.sessions.controlGone();
    await vi.waitFor(() => expect(r.state.bannerVisible).toBe(false));
  });
});

describe("one control attempt at a time (round 2)", () => {
  it("an attempt cancelled while its banner loads never starts a helper on the next one's readiness", async () => {
    const r = rig({ control: true });
    const viewer = await controlling(r);
    await viewer.tell(SCREEN_SHARE_RECORD.controlEnd, {});
    expect(r.control.starts).toBe(1);
    // With the saved grant: ask, cancel while the banner loads, ask again; one readiness for both.
    const ready = deferred<boolean>();
    r.state.heldBannerReady = ready.promise;
    await send(viewer, r, SCREEN_SHARE_RECORD.controlRequest, {});
    await send(viewer, r, SCREEN_SHARE_RECORD.controlEnd, {});
    r.state.heldBannerReady = ready.promise;
    await send(viewer, r, SCREEN_SHARE_RECORD.controlRequest, {});
    await new Promise((resolve) => setTimeout(resolve, 5));
    ready.resolve(true);
    await viewer.drain();
    expect(r.control.starts).toBe(2);
    expect(r.control.stops).toBe(1);
    expect(viewer.controls.at(-1)).toEqual({ mode: "controlling", text: true });
  });
});

describe("a frame in flight when the banner stops counting is dropped (round 2)", () => {
  it("a look that finishes after readiness dropped sends nothing", async () => {
    const r = rig();
    const grab = deferred<ReturnType<typeof frame>>();
    // The first look, taken as the view goes live, waits; the banner stops counting meanwhile.
    r.state.heldGrab = grab.promise;
    const going = live(r, await makeDevice());
    await vi.waitFor(() => expect(r.state.grabbed).toHaveLength(1));
    r.state.bannerReady = false;
    grab.resolve(frame("late"));
    const viewer = await going;
    expect(viewer.states.at(-1)?.phase).toBe("live");
    expect(viewer.frames).toEqual([]);
  });
});

describe("a banner counts once its page said it is ready (major 3)", () => {
  it("no look at the screen and no input while the banner page is not ready; both resume once it is", async () => {
    const r = rig({ control: true });
    r.state.bannerReady = false;
    r.state.grabs.push(frame("a"));
    const viewer = await live(r, await makeDevice());
    await r.advance(1_000);
    expect(r.state.grabbed).toEqual([]);
    r.state.bannerReady = true;
    await r.advance(1_000);
    expect(r.state.grabbed.length).toBeGreaterThan(0);
    expect(viewer.states.at(-1)?.phase).toBe("live");
  });

  it("control waits for the controlling banner to be ready before the helper starts", async () => {
    const r = rig({ control: true });
    const viewer = await live(r, await makeDevice());
    const ready = deferred<boolean>();
    r.state.heldBannerReady = ready.promise;
    await viewer.tell(SCREEN_SHARE_RECORD.controlRequest, {});
    const answering = r.sessions.answerPrompt(SID, "always");
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(r.control.starts).toBe(0);
    ready.resolve(true);
    await answering;
    await viewer.drain();
    expect(r.control.starts).toBe(1);
    expect(viewer.controls.at(-1)).toEqual({ mode: "controlling", text: true });
  });

  it("a controlling banner that never gets ready ends the session, and no helper starts", async () => {
    const r = rig({ control: true });
    const viewer = await live(r, await makeDevice());
    r.state.heldBannerReady = Promise.resolve(false);
    await viewer.tell(SCREEN_SHARE_RECORD.controlRequest, {});
    await r.sessions.answerPrompt(SID, "always");
    await viewer.drain();
    expect(r.control.starts).toBe(0);
    expect(r.closes.at(-1)?.reason).toBe("banner_lost");
  });

  it("while in control with no banner ready only key-ups go; presses are dropped", async () => {
    const r = rig({ control: true });
    const viewer = await controlling(r);
    await viewer.tell(SCREEN_SHARE_RECORD.input, keyDown);
    r.state.bannerReady = false;
    await viewer.tell(SCREEN_SHARE_RECORD.input, {
      displayId: "1",
      events: [
        { t: "key", code: "KeyB", down: true },
        { t: "key", code: "KeyA", down: false },
      ],
    });
    expect(r.control.posted).toEqual([
      [{ t: "key", code: "KeyA", down: true }],
      [{ t: "key", code: "KeyA", down: false }],
    ]);
  });
});

describe("the receive queue is bounded before a payload is kept (major 4)", () => {
  it("a viewer that sends faster than records open ends its session once, and its backlog goes", async () => {
    const r = rig();
    const viewer = await live(r, await makeDevice());
    const record = await viewer.sealer.seal(
      SCREEN_SHARE_RECORD.viewport,
      encoder.encode(JSON.stringify({ width: 800, height: 600, scale: 2, picture: "sharp" })),
    );
    const payload = new Uint8Array([SCREEN_SHARE_WIRE.sealed, ...record]);
    // All in one turn: nothing is opened in between.
    for (let index = 0; index < INBOX_RECORDS * 10; index += 1) r.sessions.received(SID, payload);
    await r.sessions.idle();
    expect(r.closes).toEqual([{ sid: SID, reason: "protocol_error" }]);
    expect(r.sessions.status().busy).toBe(false);
  });

  it("bytes count too: a few large records over the budget end the session", async () => {
    const r = rig();
    await live(r, await makeDevice());
    const big = new Uint8Array(64 * 1024);
    big[0] = SCREEN_SHARE_WIRE.sealed;
    for (let index = 0; index * big.length <= INBOX_BYTES; index += 1)
      r.sessions.received(SID, big);
    await r.sessions.idle();
    expect(r.closes.map((close) => close.reason)).toEqual(["protocol_error"]);
  });
});

describe("one owner for the rescue of a helper that went away (major 1)", () => {
  it("a link that rescues itself: the session starts no second rescue", async () => {
    const r = rig({ control: true });
    r.control.helperRescues = true;
    const viewer = await controlling(r);
    await viewer.tell(SCREEN_SHARE_RECORD.input, keyDown);
    r.control.onExit?.();
    await viewer.drain();
    expect(r.control.orphaned).toEqual([]);
    expect(viewer.controls.at(-1)).toEqual({ mode: "viewing", reason: "unavailable" });
  });

  it("an older link: the session still lets go of what it holds", async () => {
    const r = rig({ control: true });
    const viewer = await controlling(r);
    await viewer.tell(SCREEN_SHARE_RECORD.input, keyDown);
    r.control.onExit?.();
    await viewer.drain();
    expect(r.control.orphaned).toEqual([{ keys: ["KeyA"], buttons: [] }]);
  });
});

describe("round 3: one barrier for every helper not yet gone", () => {
  it("a start cancelled while its helper launches holds the banner until that helper is gone", async () => {
    const r = rig({ control: true });
    const viewer = await controlling(r);
    await viewer.tell(SCREEN_SHARE_RECORD.controlEnd, {});
    // With the saved grant: ask again, and the helper takes its time to say it is ready.
    const launch = deferred();
    r.control.heldStart = launch.promise;
    await send(viewer, r, SCREEN_SHARE_RECORD.controlRequest, {});
    await vi.waitFor(() => expect(r.control.starts).toBe(2));
    // Cancelled while it launches, then the owner presses Stop.
    await send(viewer, r, SCREEN_SHARE_RECORD.controlEnd, {});
    await new Promise((resolve) => setTimeout(resolve, 5));
    r.sessions.stop();
    await vi.waitFor(() => expect(r.closes).toHaveLength(1));
    expect(r.state.bannerVisible).toBe(true);
    expect(r.sessions.status().busy).toBe(true);
    // The helper comes up stale and is told to stop; its exit is still on its way.
    const exit = deferred();
    r.control.heldExit = exit.promise;
    r.control.heldStart = null;
    launch.resolve();
    await vi.waitFor(() => expect(r.control.stops).toBe(2));
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(r.state.bannerVisible).toBe(true);
    exit.resolve();
    await r.sessions.controlGone();
    await vi.waitFor(() => expect(r.state.bannerVisible).toBe(false));
    expect(r.sessions.status().busy).toBe(false);
  });

  it("a frame whose banner stopped counting while it was sealed ends the session; it is not sent", async () => {
    const r = rig();
    r.state.grabs.push(frame("a"));
    // Readiness is read as the look starts, as it finishes, and right before sending.
    let reads = 0;
    r.state.readyHook = () => {
      reads += 1;
      return reads < 3;
    };
    const viewer = await live(r, await makeDevice());
    expect(viewer.frames).toEqual([]);
    expect(r.closes.at(-1)?.reason).toBe("banner_lost");
  });
});
