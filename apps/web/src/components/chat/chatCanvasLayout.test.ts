import { describe, expect, it } from "vite-plus/test";
import { resolveChatCanvasLayout, type ChatCanvasPreview } from "./chatCanvasLayout";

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

  it("centers chat in the whole container without a preview", () => {
    expect(resolve(1344, null).chat).toEqual({ left: 288, width: 768, insetStart: 0, insetEnd: 0 });
    expect(resolve(390, null).chat).toEqual({ left: 20, width: 350, insetStart: 0, insetEnd: 0 });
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
  it("keeps a dragged player off the message box as chat makes room", () => {
    // 1500 x 650 with a 180 px composer and a 9:16 player with a title bar.
    const tall = { ...preview, width: null, source: { width: 900, height: 1600 }, chrome: 28 };
    for (let x = 1248; x >= 12; x -= 4) {
      const result = resolveChatCanvasLayout({
        container: { width: 1500, height: 650 },
        composerHeight: 180,
        preview: { ...tall, position: { x, y: 183 } },
      });
      const frame = result.frame!;
      const overComposer =
        frame.x < result.chat.left + result.chat.width && frame.x + frame.width > result.chat.left;
      if (overComposer) expect(frame.y + frame.height).toBeLessThanOrEqual(650 - 180 - 12);
    }
  });
  it("allows message overlap on narrow screens while excluding the composer", () => {
    const result = resolve(1000);
    expect(result.overlapsChat).toBe(true);
    expect(result.chat.insetStart).toBe(0);
    expect(result.chat.insetEnd).toBe(0);
    expect(result.frame!.y + result.frame!.height).toBeLessThanOrEqual(900 - 180 - 12);
    expect(result.frame!.width / result.frame!.height).toBeCloseTo(1.6);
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
  it("moves chat left only as far as the card requires", () => {
    expect(withCard(1383).chat).toEqual({ left: 323, width: 736, insetStart: 0, insetEnd: 1 });
    expect(withCard(1147).chat).toEqual({ left: 87, width: 736, insetStart: 0, insetEnd: 237 });
  });
});
