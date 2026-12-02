import { describe, expect, it } from "vite-plus/test";
import { resolveChatCanvasLayout, type ChatCanvasPreview } from "./chatCanvasLayout";
import { resizePreviewMiniPlayer } from "../preview/previewMiniPlayerLayout";
import {
  resolveThreadDetailsCardDensity,
  resolveThreadDetailsCardLayout,
} from "./threadDetailsCardLayout";

const preview: ChatCanvasPreview = {
  key: "browser:one",
  width: 320,
  position: null,
  source: { width: 1600, height: 1000 },
};
const resolve = (width: number, player: ChatCanvasPreview | null = preview, height = 900) =>
  resolveChatCanvasLayout({ container: { width, height }, preview: player, composerHeight: 180 });
const expectClear = (result: ReturnType<typeof resolve>) => {
  const frame = result.frame!;
  const chat = result.chat;
  expect(frame.x + frame.width <= chat.left - 12 || frame.x >= chat.left + chat.width + 12).toBe(
    true,
  );
};

describe("chat canvas layout", () => {
  it("lifts a growing preview above the composer without snapping at the chat boundary", () => {
    let previous: ReturnType<typeof resolve> | undefined;
    for (let width = 480; width <= 1100; width++) {
      const result = resolve(1344, {
        ...preview,
        width,
        lastInteraction: "resize",
        position: { x: 1332 - width, y: 888 - Math.round(width / 1.6) },
      });
      const frame = result.frame!;
      if (frame.x < result.chat.left + result.chat.width + 12) {
        expect(frame.y + frame.height).toBeLessThanOrEqual(708);
      }
      expect(result.chat.left).toBeLessThanOrEqual(288);
      expect(result.chat.width).toBeGreaterThanOrEqual(640);
      if (previous) {
        expect(Math.abs(frame.y - previous.frame!.y)).toBeLessThanOrEqual(3);
        expect(Math.abs(frame.width - previous.frame!.width)).toBeLessThanOrEqual(2);
        expect(Math.abs(result.chat.width - previous.chat.width)).toBeLessThanOrEqual(1);
      }
      previous = result;
    }
    expect(previous!.overlapsChat).toBe(true);
    expect(previous!.frame!.width).toBe(1100);
  });

  it("centers chat in the whole container without a preview", () => {
    expect(resolve(1344, null).chat).toEqual({ left: 288, width: 768, insetStart: 0, insetEnd: 0 });
    expect(resolve(390, null).chat).toEqual({ left: 20, width: 350, insetStart: 0, insetEnd: 0 });
  });
  it("does not move chat when a bottom-right preview fits in its margin", () => {
    const result = resolve(1600);
    expect(result.chat.insetEnd).toBe(0);
    expect(result.frame!.y + result.frame!.height).toBe(888);
    expectClear(result);
  });
  it("moves chat only as far as the preview requires", () => {
    const result = resolve(1344);
    expect(result.chat).toEqual({ left: 232, width: 768, insetStart: 0, insetEnd: 112 });
    expectClear(result);
  });
  it("shrinks chat modestly after using the left margin", () => {
    const result = resolve(1200, { ...preview, width: 480 });
    expect(result.chat.width).toBe(676);
    expect(result.chat.left).toBe(20);
    expectClear(result);
  });
  it("lets a drag reach every column and never pushes chat to the right", () => {
    const centered = resolve(1344, null).chat;
    for (const x of [1100, 800, 672, 600, 400, 12, -100]) {
      const result = resolve(1344, { ...preview, position: { x, y: 300 } });
      expect(result.frame!.x).toBe(Math.max(12, Math.min(x, 1344 - 320 - 12)));
      expect(result.frame!.y).toBe(300);
      expect(result.chat.left).toBeLessThanOrEqual(centered.left);
      expect(result.chat.insetStart).toBe(0);
      if (result.overlapsChat) expect(result.chat).toEqual(centered);
      else {
        expect(result.chat.width).toBeGreaterThanOrEqual(640);
        expectClear(result);
      }
    }
    expect(resolve(1344, { ...preview, position: { x: 672, y: 300 } }).overlapsChat).toBe(false);
    expect(resolve(1344, { ...preview, position: { x: 671, y: 300 } }).overlapsChat).toBe(true);
  });
  it("holds chat still during a drag and leaves the player where release will rest it", () => {
    const start = resolve(1344);
    expect(start.chat.left).toBe(232);
    for (let x = 1012; x >= 12; x -= 5) {
      const position = { x, y: 600 };
      const moving = resolve(1344, { ...preview, position, heldChat: start.chat });
      const released = resolve(1344, { ...preview, position });
      expect(moving.chat).toEqual(start.chat);
      expect(moving.frame).toEqual(released.frame);
    }
    expect(resolve(1344, { ...preview, position: { x: 12, y: 600 } }).chat).toEqual(
      resolve(1344, null).chat,
    );
  });
  it("does not move or resize a tall player when the pointer lifts", () => {
    // 1500 x 650 with a 180 px composer: a 9:16 player dragged beside the lane.
    const tall = { ...preview, width: null, source: { width: 900, height: 1600 }, chrome: 28 };
    const at = (heldChat?: ReturnType<typeof resolve>["chat"]) =>
      resolveChatCanvasLayout({
        container: { width: 1500, height: 650 },
        composerHeight: 180,
        preview: { ...tall, position: { x: 800, y: 100 }, ...(heldChat ? { heldChat } : {}) },
      });
    const before = resolveChatCanvasLayout({
      container: { width: 1500, height: 650 },
      composerHeight: 180,
      preview: tall,
    });
    expect(at(before.chat).frame).toEqual(at().frame);
  });
  it("moves sideways in a chat area too narrow for a lane beside the player", () => {
    // 760 wide: the old chat-lane stop (672) lay beyond the right edge and pinned the player there.
    const portrait = { ...preview, width: 240, source: { width: 612, height: 792 } };
    for (const x of [508, 400, 200, 12]) {
      const result = resolve(760, { ...portrait, position: { x, y: 100 } });
      expect(result.frame!.x).toBe(x);
      expect(result.frame!.y).toBe(100);
      expect(result.chat).toEqual(resolve(760, null).chat);
      expect(result.overlapsChat).toBe(true);
    }
  });
  it("keeps its place when a drag follows a resize", () => {
    const resized = resolve(900, {
      ...preview,
      width: 400,
      position: { x: 300, y: 200 },
      lastInteraction: "resize",
    });
    expect(resized.frame).toMatchObject({ x: 300, y: 200, width: 400 });
    const dragged = resolve(900, {
      ...preview,
      width: 400,
      position: { x: 293, y: 200 },
      lastInteraction: "drag",
    });
    expect(dragged.frame).toMatchObject({ x: 293, y: 200, width: 400 });
  });
  it("keeps a player dragged over chat above the composer", () => {
    const result = resolve(1000, { ...preview, position: { x: 12, y: 700 } });
    expect(result.chat).toEqual(resolve(1000, null).chat);
    expect(result.frame!.x).toBe(12);
    expect(result.frame!.y + result.frame!.height).toBeLessThanOrEqual(708);
  });
  it("lets a player in the margin beside the composer reach the bottom", () => {
    const result = resolve(1600, { ...preview, width: 240, position: { x: 12, y: 800 } });
    expect(result.frame).toMatchObject({ x: 12, y: 900 - 150 - 12 });
    expect(result.overlapsChat).toBe(false);
    expect(result.chat).toEqual(resolve(1600, null).chat);
  });
  it("allows message overlap on narrow screens while excluding the composer", () => {
    const result = resolve(1000);
    expect(result.overlapsChat).toBe(true);
    expect(result.chat.insetStart).toBe(0);
    expect(result.chat.insetEnd).toBe(0);
    expect(result.frame!.y + result.frame!.height).toBeLessThanOrEqual(900 - 180 - 12);
    expect(result.frame!.width / result.frame!.height).toBeCloseTo(1.6);
  });
  it("restores the preferred width when the container grows again", () => {
    const player = { ...preview, width: 480 };
    expect(resolve(1200, player).chat.width).toBeLessThan(768);
    expect(resolve(1800, player).chat.width).toBe(768);
    expect(player.width).toBe(480);
  });
  it("uses the same stable side-by-side frame even as the composer grows", () => {
    const result = resolve(1344);
    expect(
      resolveChatCanvasLayout({
        container: { width: 1344, height: 900 },
        preview,
        composerHeight: 400,
      }),
    ).toEqual(result);
  });
  it("constrains a dragged preview below the full top-right card instead of folding it", () => {
    const result = resolveChatCanvasLayout({
      container: { width: 1584, height: 988 },
      maxChatWidth: 736,
      composerHeight: 180,
      detailsCard: { left: 1260, right: 1572, bottom: 339 },
      preview: {
        ...preview,
        width: 240,
        source: { width: 240, height: 365 },
        position: { x: 1260, y: 240 },
      },
    });
    expect(result.frame).toEqual({ x: 1260, y: 351, width: 240, height: 365 });
    expect(result.overlapsDetailsCard).toBe(false);
    expect(result.chat).toEqual({ left: 424, width: 736, insetStart: 0, insetEnd: 0 });
  });
  it("uses space beside the full card if a tall preview cannot fit below it", () => {
    const result = resolveChatCanvasLayout({
      container: { width: 1584, height: 988 },
      maxChatWidth: 736,
      composerHeight: 180,
      detailsCard: { left: 1260, right: 1572, bottom: 339 },
      preview: {
        ...preview,
        width: 240,
        source: { width: 240, height: 700 },
        position: { x: 1260, y: 100 },
      },
    });
    expect(result.frame).toEqual({ x: 1008, y: 100, width: 240, height: 700 });
    expect(result.overlapsDetailsCard).toBe(false);
    expectClear(result);
  });
  it("keeps a large player when clearing the full card would leave no readable chat", () => {
    const container = { width: 1584, height: 988 };
    const source = { width: 1000, height: 1523 };
    const layout = (width: number) => {
      const resized = resizePreviewMiniPlayer({
        start: { x: 1332, y: 610, width: 240, height: 366 },
        direction: "northwest",
        delta: { x: 240 - width, y: ((240 - width) * source.height) / source.width },
        container,
        source,
      });
      return resolveChatCanvasLayout({
        container,
        maxChatWidth: 736,
        composerHeight: 206,
        detailsCard: { left: 1260, right: 1572, bottom: 339 },
        preview: { ...preview, width: resized.width, position: resized, source },
      });
    };
    const shifted = layout(460);
    expect(shifted.frame!.width).toBe(460);
    expect(shifted.chat.left).toBeLessThan(424);
    expect(shifted.overlapsDetailsCard).toBe(false);
    expectClear(shifted);

    const narrowed = layout(560);
    expect(narrowed.frame!.width).toBe(560);
    expect(narrowed.chat.width).toBe(656);
    expect(narrowed.overlapsDetailsCard).toBe(false);
    expectClear(narrowed);

    const grown = layout(600);
    expect(grown.frame!.width).toBe(600);
    expect(grown.overlapsDetailsCard).toBe(true);
    expect(grown.overlapsChat).toBe(false);
    expectClear(grown);
    expect(layout(560)).toEqual(narrowed);
  });
  it.each(["west", "north"] as const)(
    "folds the card before moving a %s resize beside it",
    (direction) => {
      const container = { width: 1584, height: 988 };
      const source = { width: 1000, height: 1523 };
      const layout = (width: number) => {
        const resized = resizePreviewMiniPlayer({
          start: { x: 1332, y: 611, width: 240, height: 365 },
          direction,
          delta: { x: 240 - width, y: ((240 - width) * source.height) / source.width },
          container,
          source,
        });
        return resolveChatCanvasLayout({
          container,
          maxChatWidth: 736,
          composerHeight: 206,
          detailsCard: { left: 1260, right: 1572, bottom: 339 },
          preview: {
            ...preview,
            width: resized.width,
            position: resized,
            source,
            lastInteraction: "resize",
          },
        });
      };
      const density = (result: ReturnType<typeof layout>) => {
        const card = resolveThreadDetailsCardLayout({
          container,
          lane: { padding: 20, minChatWidth: 640 },
          frame: result.frame,
          overlapsDetailsCard: result.overlapsDetailsCard,
        });
        return card
          ? resolveThreadDetailsCardDensity(card.height, { full: 327, compact: 182 })
          : "hidden";
      };
      expect(density(layout(400))).toBe("full");
      const compact = layout(460);
      expect(compact.frame!.x + compact.frame!.width).toBe(1572);
      expect(compact.frame!.width).toBe(460);
      expect(compact.chat.left).toBe(364);
      expect(compact.overlapsDetailsCard).toBe(true);
      expect(density(compact)).toBe("compact");
      expectClear(compact);
      expect(density(layout(500))).toBe("compact");
      expect(density(layout(520))).toBe("essential");
      expect(density(layout(540))).toBe("hidden");
      expect(layout(600).frame!.width).toBe(600);
      expect(layout(460)).toEqual(compact);
      expect(density(layout(400))).toBe("full");
    },
  );
  it("requests card folding only when no full-card slot fits and keeps the composer clear", () => {
    const result = resolveChatCanvasLayout({
      container: { width: 1584, height: 988 },
      maxChatWidth: 736,
      composerHeight: 180,
      detailsCard: { left: 1260, right: 1572, bottom: 600 },
      preview: {
        ...preview,
        width: 1300,
        source: { width: 1300, height: 400 },
        position: { x: 12, y: 12 },
      },
    });
    expect(result.overlapsDetailsCard).toBe(true);
    expect(result.overlapsChat).toBe(true);
    expect(result.frame).toEqual({ x: 12, y: 396, width: 1300, height: 400 });
  });
});

describe("workspace card beside chat", () => {
  const withCard = (width: number, player: ChatCanvasPreview | null = null, maxChatWidth = 736) =>
    resolveChatCanvasLayout({
      container: { width, height: 900 },
      maxChatWidth,
      composerHeight: 180,
      detailsCard: { left: width - 292, right: width - 12, bottom: 400 },
      preview: player,
    });
  it("keeps chat centered while the card fits beside it", () => {
    expect(withCard(1384).chat).toEqual({ left: 324, width: 736, insetStart: 0, insetEnd: 0 });
  });
  it("moves chat left only as far as the card requires", () => {
    expect(withCard(1383).chat).toEqual({ left: 323, width: 736, insetStart: 0, insetEnd: 1 });
    expect(withCard(1147).chat).toEqual({ left: 87, width: 736, insetStart: 0, insetEnd: 237 });
  });
  it("narrows chat only after it reaches the left padding", () => {
    expect(withCard(1080).chat).toMatchObject({ left: 20, width: 736 });
    expect(withCard(1000).chat).toEqual({ left: 20, width: 656, insetStart: 0, insetEnd: 304 });
    expect(withCard(984).chat).toMatchObject({ left: 20, width: 640 });
  });
  it("keeps a full-width chat clear of the card", () => {
    expect(withCard(1147, null, 10_000).chat).toEqual({
      left: 20,
      width: 803,
      insetStart: 0,
      insetEnd: 304,
    });
  });
  it("keeps centered chat in place when a new preview opens below the card", () => {
    expect(withCard(1440, preview)).toEqual({
      chat: { left: 352, width: 736, insetStart: 0, insetEnd: 0 },
      frame: { x: 1108, y: 688, width: 320, height: 200 },
      overlapsChat: false,
      overlapsDetailsCard: false,
    });
  });
});
