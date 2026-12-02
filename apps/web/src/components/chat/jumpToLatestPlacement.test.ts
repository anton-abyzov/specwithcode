import { describe, expect, it } from "vite-plus/test";

import { resolveJumpToLatestShift } from "./jumpToLatestPlacement";

const base = {
  container: { width: 1000, height: 800 },
  insetStart: 0,
  insetEnd: 0,
  bottom: 150,
  pill: { width: 150, height: 40 },
};
// The pill's usual box: x 425..575, y 610..650.
const shift = (frame: { x: number; y: number; width: number; height: number } | null) =>
  resolveJumpToLatestShift({ ...base, frame });

describe("resolveJumpToLatestShift", () => {
  it("stays put with no preview or a preview elsewhere", () => {
    expect(shift(null)).toEqual({ x: 0, lift: 0 });
    expect(shift({ x: 700, y: 300, width: 280, height: 340 })).toEqual({ x: 0, lift: 0 });
    expect(shift({ x: 300, y: 100, width: 400, height: 300 })).toEqual({ x: 0, lift: 0 });
  });
  it("moves beside a preview that covers it, into the wider free part of the lane", () => {
    // Covers 500..820: free 8..492 on the left, 828..992 on the right.
    expect(shift({ x: 500, y: 300, width: 320, height: 340 })).toEqual({ x: -250, lift: 0 });
    // Covers 180..560: the right part is wider.
    expect(shift({ x: 180, y: 300, width: 380, height: 340 })).toEqual({ x: 280, lift: 0 });
  });
  it("sits above a preview that leaves no room on either side", () => {
    expect(shift({ x: 100, y: 400, width: 800, height: 240 })).toEqual({ x: 0, lift: 258 });
  });
  it("stays put when the preview fills the lane to the top", () => {
    expect(shift({ x: 100, y: 12, width: 800, height: 628 })).toEqual({ x: 0, lift: 0 });
  });
  it("centres in a lane that chat insets have narrowed", () => {
    // Lane 0..700, centre 350; a preview at 300..620 leaves 8..292.
    expect(
      resolveJumpToLatestShift({
        ...base,
        insetEnd: 300,
        frame: { x: 300, y: 300, width: 320, height: 340 },
      }),
    ).toEqual({ x: -200, lift: 0 });
  });
});
