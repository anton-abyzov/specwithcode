import { describe, expect, it } from "vite-plus/test";

import {
  fitWithin,
  LOCK_FRAME_MIN_NON_BLACK,
  makeFrameGrabber,
  makeLockWatch,
  nonBlackShare,
  pointerInFrame,
  SAME_PICTURE,
  type LockState,
  type Still,
} from "./screenCapture.logic.ts";

describe("frame size", () => {
  it("fits the longer side within the limit and never enlarges", () => {
    expect(fitWithin(3024, 1964, 1920)).toEqual({ width: 1920, height: 1247 });
    expect(fitWithin(1080, 1920, 1920)).toEqual({ width: 1080, height: 1920 });
    expect(fitWithin(1440, 3440, 1920)).toEqual({ width: 804, height: 1920 });
    expect(fitWithin(1280, 800, 1920)).toEqual({ width: 1280, height: 800 });
    expect(fitWithin(0, 0, 1920)).toEqual({ width: 0, height: 0 });
  });
});

describe("a look at the lock screen", () => {
  const look = { viewport: null, previousDigest: null, lockScreenView: true } as const;
  const noPicture = { kind: "locked", picture: false };
  const picture = {
    jpeg: new Uint8Array([1, 2, 3]),
    width: 100,
    height: 100,
    digest: "lock",
    nonBlack: LOCK_FRAME_MIN_NON_BLACK,
  };
  const fixture = () => {
    const state = {
      before: "locked" as LockState,
      after: "locked" as LockState,
      result: picture as Still | typeof SAME_PICTURE | null,
      failed: false,
      taken: 0,
    };
    const grab = makeFrameGrabber({
      lockState: () => state.before,
      still: () => {
        state.taken += 1;
        state.before = state.after;
        if (state.failed) return Promise.reject(new Error("no picture"));
        return Promise.resolve(state.result);
      },
      pointer: () => ({ x: 2, y: 8 }),
      digest: () => "jpeg",
    });
    return { state, grab };
  };

  it("counts non-black pixels, ignoring alpha, near-black noise and short bitmaps", () => {
    const pixels = new Uint8Array(4 * 80 * 80).fill(16);
    for (let offset = 3; offset < pixels.length; offset += 4) pixels[offset] = 255;
    expect(nonBlackShare(pixels, 80, 80)).toBe(0);
    pixels[0] = 17;
    pixels[4 * 8 + 2] = 255;
    expect(nonBlackShare(pixels, 80, 80)).toBe(0.02);
    expect(nonBlackShare(pixels.subarray(0, 8), 80, 80)).toBe(0);
    expect(nonBlackShare(new Uint8Array(0), 0, 0)).toBe(0);
  });

  it("accepts a lock frame at the threshold and recognizes only the same validated picture", async () => {
    const { state, grab } = fixture();
    const previous = { ...look, previousDigest: "lock" };
    expect(await grab("1", look)).toEqual({
      kind: "lock_frame",
      jpeg: picture.jpeg,
      width: 100,
      height: 100,
      digest: "lock",
      pointer: { x: 2, y: 8 },
    });
    state.result = SAME_PICTURE;
    expect(await grab("1", previous)).toEqual({ kind: "lock_same" });
    expect(await grab("2", previous)).toEqual(noPicture);
    state.result = null;
    expect(await grab("1", previous)).toEqual(noPicture);
    state.result = SAME_PICTURE;
    expect(await grab("1", previous)).toEqual(noPicture);
  });

  it("refuses the last desktop bitmap on that display, including a skipped encode", async () => {
    const { state, grab } = fixture();
    state.before = state.after = "unlocked";
    state.result = { ...picture, digest: "desktop" };
    expect(await grab("1")).toMatchObject({ kind: "frame", digest: "desktop" });
    state.before = state.after = "locked";
    expect(await grab("1", look)).toEqual(noPicture);
    expect(await grab("2", look)).toMatchObject({ kind: "lock_frame" });
    state.result = SAME_PICTURE;
    expect(await grab("1", { ...look, previousDigest: "desktop" })).toEqual(noPicture);
  });

  it("reports no picture on a failed, missing, empty, unmeasured or dark capture", async () => {
    const { state, grab } = fixture();
    for (const result of [
      null,
      { ...picture, jpeg: new Uint8Array(0) },
      { jpeg: picture.jpeg, width: 100, height: 100 },
      { ...picture, nonBlack: 0 },
      { ...picture, nonBlack: 0.019 },
    ]) {
      state.result = result;
      expect(await grab("1", look)).toEqual(noPicture);
    }
    state.failed = true;
    expect(await grab("1", look)).toEqual(noPicture);
  });

  it("requires a locked reading on both sides and never takes an unknown picture", async () => {
    for (const other of ["unknown", "unlocked"] as const) {
      const { state, grab } = fixture();
      state.before = other;
      expect(await grab("1", look)).toEqual(noPicture);
      expect(state.taken).toBe(0);
      state.before = "locked";
      state.after = other;
      expect(await grab("1", look)).toEqual(noPicture);
      expect(state.taken).toBe(1);
    }
  });

  it("drops a frame across a short unlock even when both readings are locked", async () => {
    let answer = "unknown";
    const watch = makeLockWatch(() => answer);
    watch.onLock();
    expect(watch.state()).toBe("unknown");
    answer = "locked";
    const grab = makeFrameGrabber({
      lockState: watch.state,
      generation: watch.generation,
      still: () => {
        watch.onUnlock();
        watch.onLock();
        return Promise.resolve(picture);
      },
      pointer: () => undefined,
      digest: () => "jpeg",
    });
    expect(await grab("1", look)).toEqual(noPicture);
  });
});

describe("the pointer", () => {
  const second = { x: 1512, y: -200, width: 2560, height: 1440 };
  it("maps screen points to frame pixels on a second, larger display", () => {
    expect(pointerInFrame({ x: 1512, y: -200 }, second, { width: 1920, height: 1080 })).toEqual({
      x: 0,
      y: 0,
    });
    expect(pointerInFrame({ x: 2792, y: 520 }, second, { width: 1920, height: 1080 })).toEqual({
      x: 960,
      y: 540,
    });
  });
  it("is absent when the pointer is on another display", () => {
    expect(
      pointerInFrame({ x: 100, y: 100 }, second, { width: 1920, height: 1080 }),
    ).toBeUndefined();
    expect(
      pointerInFrame({ x: 4072, y: 0 }, second, { width: 1920, height: 1080 }),
    ).toBeUndefined();
  });
});

describe("lock state", () => {
  it("is locked when either the event or the question says so, and unknown on anything odd", () => {
    let answer = "active";
    const watch = makeLockWatch(() => answer);
    expect(watch.state()).toBe("unlocked");
    answer = "idle";
    expect(watch.state()).toBe("unlocked");
    answer = "locked";
    expect(watch.state()).toBe("locked");
    answer = "active";
    watch.onLock();
    expect(watch.state()).toBe("locked");
    watch.onUnlock();
    expect(watch.state()).toBe("unlocked");
    answer = "unknown";
    expect(watch.state()).toBe("unknown");
    const broken = makeLockWatch(() => {
      throw new Error("no session");
    });
    expect(broken.state()).toBe("unknown");
  });
});

describe("one look at a display", () => {
  const still = { jpeg: new Uint8Array([1, 2, 3]), width: 1920, height: 1200 };
  const grabber = (states: Array<LockState>, taken: { count: number }) =>
    makeFrameGrabber({
      lockState: () => states.shift() ?? "unlocked",
      still: () => {
        taken.count += 1;
        return Promise.resolve(still);
      },
      pointer: () => ({ x: 5, y: 6 }),
      digest: (jpeg) => `d${jpeg.length}`,
    });

  it("gives the picture, its size, the pointer and a digest", async () => {
    expect(await grabber(["unlocked", "unlocked"], { count: 0 })("1")).toEqual({
      kind: "frame",
      jpeg: still.jpeg,
      width: 1920,
      height: 1200,
      pointer: { x: 5, y: 6 },
      digest: "d3",
    });
  });

  it("takes no picture at all while locked or while the state is unknown", async () => {
    for (const state of ["locked", "unknown"] as const) {
      const taken = { count: 0 };
      expect(await grabber([state], taken)("1")).toEqual({ kind: "locked" });
      expect(taken.count).toBe(0);
    }
  });

  it("throws away a picture when the Mac locked while it was being taken", async () => {
    for (const after of ["locked", "unknown"] as const) {
      const taken = { count: 0 };
      expect(await grabber(["unlocked", after], taken)("1")).toEqual({ kind: "locked" });
      expect(taken.count).toBe(1);
    }
  });

  it("gives nothing when the capture fails or comes back empty", async () => {
    const failing = makeFrameGrabber({
      lockState: () => "unlocked",
      still: () => Promise.reject(new Error("no grant")),
      pointer: () => undefined,
      digest: () => "",
    });
    expect(await failing("1")).toEqual({ kind: "none" });
    const empty = makeFrameGrabber({
      lockState: () => "unlocked",
      still: () => Promise.resolve({ jpeg: new Uint8Array(0), width: 0, height: 0 }),
      pointer: () => undefined,
      digest: () => "",
    });
    expect(await empty("1")).toEqual({ kind: "none" });
  });

  it("passes on an unchanged picture as `same` and keeps the capture's own digest and times", async () => {
    const look = { viewport: null, previousDigest: "x" };
    const same = makeFrameGrabber({
      lockState: () => "unlocked",
      still: (_displayId, asked) => Promise.resolve(asked === look ? SAME_PICTURE : null),
      pointer: () => undefined,
      digest: () => "",
    });
    expect(await same("1", look)).toEqual({ kind: "same" });
    const timed = makeFrameGrabber({
      lockState: () => "unlocked",
      still: () =>
        Promise.resolve({ ...still, digest: "bitmap", grabMs: 40, encodeMs: 9, quality: 55 }),
      pointer: () => undefined,
      digest: () => "jpeg-digest",
    });
    expect(await timed("1", look)).toMatchObject({
      kind: "frame",
      digest: "bitmap",
      grabMs: 40,
      encodeMs: 9,
      quality: 55,
    });
  });
});
