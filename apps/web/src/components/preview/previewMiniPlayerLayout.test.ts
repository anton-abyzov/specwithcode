import { FILL_PREVIEW_VIEWPORT } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  clampPreviewMiniPlayerPosition,
  PREVIEW_MINI_PLAYER_EDGE_GAP,
  type PreviewMiniPlayerObstacles,
  resizePreviewMiniPlayer,
  resolveDeviceMiniPlayerSourceSize,
  resolvePreviewMiniPlayerFrame,
  resolvePreviewMiniPlayerSourceSize,
} from "./previewMiniPlayerLayout";

const container = { width: 1_000, height: 700 };
const source = { width: 1_600, height: 1_000 };
const gap = PREVIEW_MINI_PLAYER_EDGE_GAP;
// A centered composer stack with margins on each side.
const composer = { left: 100, right: 900, height: 150 };
const obstacles: PreviewMiniPlayerObstacles = { composer, detailsCard: null };
const tallComposer: PreviewMiniPlayerObstacles = {
  composer: { ...composer, height: 300 },
  detailsCard: null,
};
// The inline details card docked to the top-right corner.
const detailsCard = { left: 680, right: 988, bottom: 260 };
const withCard: PreviewMiniPlayerObstacles = { composer, detailsCard };

describe("resolvePreviewMiniPlayerSourceSize", () => {
  it("uses the device viewport scaled by zoom", () => {
    expect(
      resolvePreviewMiniPlayerSourceSize({ _tag: "freeform", width: 390, height: 844 }, null, 2),
    ).toEqual({ width: 780, height: 1_688 });
  });

  it("uses the size the fill viewport had when it was floated", () => {
    expect(
      resolvePreviewMiniPlayerSourceSize(
        FILL_PREVIEW_VIEWPORT,
        { x: 0, y: 0, width: 640, height: 400, scale: 0.5, scrollLeft: 0, scrollTop: 0 },
        1,
      ),
    ).toEqual({ width: 1_280, height: 800 });
  });
});

describe("resolveDeviceMiniPlayerSourceSize", () => {
  it("turns a rotated screen into a landscape box", () => {
    const screen = { width: 1_179, height: 2_556, orientation: "landscape_left" } as const;
    expect(resolveDeviceMiniPlayerSourceSize("ios", screen)).toEqual({
      width: 2_556,
      height: 1_179,
    });
    expect(
      resolveDeviceMiniPlayerSourceSize("android", { ...screen, orientation: "portrait" }),
    ).toEqual({ width: 1_179, height: 2_556 });
  });
});

describe("resolvePreviewMiniPlayerFrame", () => {
  it("opens at the source aspect ratio in the top-right corner", () => {
    expect(
      resolvePreviewMiniPlayerFrame({ width: null, position: null, source, container }),
    ).toEqual({ x: 668, y: PREVIEW_MINI_PLAYER_EDGE_GAP, width: 320, height: 200 });
  });

  it("keeps a tall source at the minimum width instead of the default box", () => {
    expect(
      resolvePreviewMiniPlayerFrame({
        width: null,
        position: null,
        source: { width: 390, height: 844 },
        container,
      }),
    ).toEqual({ x: 748, y: PREVIEW_MINI_PLAYER_EDGE_GAP, width: 240, height: 519 });
  });

  it("derives height from the stored width", () => {
    expect(
      resolvePreviewMiniPlayerFrame({ width: 480, position: { x: 100, y: 80 }, source, container }),
    ).toEqual({ x: 100, y: 80, width: 480, height: 300 });
  });

  it("shrinks to the space above the composer without losing the stored width", () => {
    const frame = resolvePreviewMiniPlayerFrame({
      width: 800,
      position: { x: 100, y: 80 },
      source,
      container,
      obstacles: tallComposer,
    });
    expect(frame).toEqual({ x: 100, y: PREVIEW_MINI_PLAYER_EDGE_GAP, width: 602, height: 376 });
  });
});

describe("resizePreviewMiniPlayer", () => {
  const start = { x: 300, y: 200, width: 320, height: 200 };

  it("keeps the aspect ratio when dragging the right edge", () => {
    expect(
      resizePreviewMiniPlayer({
        start,
        direction: "east",
        delta: { x: 160, y: 0 },
        source,
        container,
      }),
    ).toEqual({ x: 300, y: 200, width: 480, height: 300 });
  });

  it("anchors the right edge when dragging from the left", () => {
    expect(
      resizePreviewMiniPlayer({
        start,
        direction: "west",
        delta: { x: -160, y: 0 },
        source,
        container,
      }),
    ).toEqual({ x: 140, y: 200, width: 480, height: 300 });
  });

  it("projects corner motion onto the aspect-ratio diagonal", () => {
    expect(
      resizePreviewMiniPlayer({
        start,
        direction: "southeast",
        delta: { x: 20, y: 100 },
        source,
        container,
      }),
    ).toEqual({ x: 300, y: 200, width: 379, height: 237 });
  });

  it("stops at the container edge in the drag direction", () => {
    expect(
      resizePreviewMiniPlayer({
        start: { x: 600, y: 12, width: 320, height: 200 },
        direction: "east",
        delta: { x: 500, y: 0 },
        source,
        container,
      }),
    ).toEqual({ x: 600, y: 12, width: 388, height: 243 });
  });

  it("stops growing downward at the composer beneath the player's columns", () => {
    expect(
      resizePreviewMiniPlayer({
        start: { x: 300, y: 100, width: 320, height: 200 },
        direction: "south",
        delta: { x: 0, y: 400 },
        source,
        container,
        obstacles: tallComposer,
      }),
    ).toEqual({ x: 300, y: 100, width: 461, height: 288 });
  });

  it("respects the minimum size", () => {
    expect(
      resizePreviewMiniPlayer({
        start,
        direction: "southeast",
        delta: { x: -300, y: -300 },
        source,
        container,
      }),
    ).toEqual({ x: 300, y: 200, width: 240, height: 150 });
  });
});

describe("a player with a title bar", () => {
  const chrome = 28;

  it("adds the bar to the frame and keeps the content at the source ratio", () => {
    const frame = resolvePreviewMiniPlayerFrame({
      width: 320,
      position: { x: 100, y: 100 },
      source,
      container,
      chrome,
    });
    expect(frame).toEqual({ x: 100, y: 100, width: 320, height: 228 });
    expect(frame.width / (frame.height - chrome)).toBeCloseTo(1.6);
  });

  it("scales only the content on a resize", () => {
    const start = { x: 100, y: 100, width: 320, height: 228 };
    const resized = resizePreviewMiniPlayer({
      start,
      direction: "south",
      delta: { x: 0, y: 50 },
      source,
      container,
      chrome,
    });
    expect(resized).toMatchObject({ width: 400, height: 278 });
    expect(
      resizePreviewMiniPlayer({
        start,
        direction: "southeast",
        delta: { x: 0, y: 0 },
        source,
        container,
        chrome,
      }),
    ).toEqual(start);
  });
});

describe("resolvePreviewMiniPlayerFrame with the details card", () => {
  it("opens under the inline details card with right edges aligned", () => {
    expect(
      resolvePreviewMiniPlayerFrame({
        width: null,
        position: null,
        source,
        container,
        obstacles: withCard,
      }),
    ).toEqual({ x: 988 - 320, y: 260 + gap, width: 320, height: 200 });
  });

  it("opens left of the card when it cannot fit beneath it", () => {
    // A tall card leaves too few rows above the composer for a full player.
    const tallCard = { ...withCard, detailsCard: { ...detailsCard, bottom: 480 } };
    expect(
      resolvePreviewMiniPlayerFrame({
        width: null,
        position: null,
        source,
        container,
        obstacles: tallCard,
      }),
    ).toEqual({ x: 680 - gap - 320, y: 700 - 150 - gap - 200, width: 320, height: 200 });
  });
});

describe("clampPreviewMiniPlayerPosition", () => {
  const player = { width: 360, height: 240 };

  it("keeps a dragged player within the chat viewport", () => {
    expect(clampPreviewMiniPlayerPosition({ x: 900, y: -40 }, container, player)).toEqual({
      x: 628,
      y: gap,
    });
  });

  it("keeps the player above a growing composer", () => {
    expect(
      clampPreviewMiniPlayerPosition({ x: 500, y: 448 }, container, player, {
        composer: { ...composer, height: 160 },
        detailsCard: null,
      }),
    ).toEqual({ x: 500, y: 288 });
  });

  it("lets the player drop into the margin beside the composer", () => {
    expect(
      clampPreviewMiniPlayerPosition(
        { x: 20, y: 500 },
        container,
        { width: 60, height: 150 },
        obstacles,
      ),
    ).toEqual({ x: 20, y: 500 });
  });

  it("slides sideways past the composer when that is the shorter move", () => {
    expect(
      clampPreviewMiniPlayerPosition(
        { x: 850, y: 500 },
        container,
        { width: 60, height: 150 },
        obstacles,
      ),
    ).toEqual({ x: composer.right + gap, y: 500 });
  });

  it("keeps the player out from under the details card", () => {
    // Dragged up into the card's columns: pushed down to its bottom edge.
    expect(clampPreviewMiniPlayerPosition({ x: 700, y: 40 }, container, player, withCard)).toEqual({
      x: 628,
      y: 260 + gap,
    });
  });
});
