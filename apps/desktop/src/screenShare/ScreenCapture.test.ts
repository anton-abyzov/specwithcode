import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { makeScreenCapture } from "./ScreenCapture.ts";

type Size = { width: number; height: number };
const screen = vi.hoisted(() => ({
  state: "active",
  pixels: 55,
  requested: [] as Size[],
  override: undefined as Size | undefined,
  encoded: 0,
  hang: false,
  fallback: vi.fn(() => {
    throw new Error("unexpected fallback");
  }),
}));

// The same pixels at any requested size simulate a desktop frozen by the OS.
function thumbnail(size: Size, value: number) {
  return {
    isEmpty: () => false,
    getSize: () => size,
    toBitmap: () => new Uint8Array(size.width * size.height * 4).fill(value),
    resize: (next: Size) => thumbnail(next, value),
    toJPEG: () => {
      screen.encoded++;
      return new Uint8Array([value]);
    },
  };
}

vi.mock("node:child_process", () => ({ execFile: screen.fallback }));
vi.mock("electron", () => ({
  screen: {
    getAllDisplays: () => [
      {
        id: 1,
        scaleFactor: 1,
        size: { width: 1600, height: 800 },
        bounds: { x: 0, y: 0, width: 1600, height: 800 },
      },
    ],
    getCursorScreenPoint: () => ({ x: 1, y: 2 }),
  },
  powerMonitor: {
    on: vi.fn(),
    removeListener: vi.fn(),
    getSystemIdleState: () => screen.state,
  },
  desktopCapturer: {
    getSources: async ({ thumbnailSize }: { thumbnailSize: Size }) => {
      screen.requested.push(thumbnailSize);
      if (screen.hang) return new Promise<never>(() => {});
      return [
        { display_id: "1", thumbnail: thumbnail(screen.override ?? thumbnailSize, screen.pixels) },
      ];
    },
  },
}));

const desktop = {
  viewport: { width: 1600, height: 800, picture: "auto" },
  previousDigest: null,
} as const;
const locked = {
  viewport: { width: 640, height: 320, picture: "low" },
  previousDigest: null,
  lockScreenView: true,
} as const;
const refused = { kind: "locked", picture: false };

describe("source image at the desktop-to-lock transition", () => {
  beforeEach(() => {
    screen.state = "active";
    screen.override = undefined;
    screen.requested.length = 0;
    screen.pixels = 55;
    screen.encoded = 0;
    screen.hang = false;
    screen.fallback.mockClear();
  });

  it("rejects an unchanged desktop before a viewport resize and sizes a new picture for the viewer", async () => {
    const capture = makeScreenCapture();
    try {
      expect(await capture.grab("1", desktop)).toMatchObject({ kind: "frame", width: 1600 });
      screen.state = "locked";
      expect(await capture.grab("1", locked)).toEqual(refused);
      expect(screen.requested[1]).toEqual(screen.requested[0]);
      expect(screen.encoded).toBe(1);
      screen.pixels = 75;
      expect(await capture.grab("1", locked)).toMatchObject({
        kind: "lock_frame",
        width: 640,
        height: 320,
      });
      screen.pixels = 55;
      expect(await capture.grab("1", locked)).toEqual(refused);
      screen.state = "active";
      expect(await capture.grab("1", { ...desktop, viewport: locked.viewport })).toMatchObject({
        kind: "frame",
        width: 640,
      });
      expect(screen.requested.at(-1)).toEqual({ width: 640, height: 320 });
    } finally {
      capture.dispose();
    }
  });

  it("withholds a picture whose actual source size differs from the desktop baseline", async () => {
    const capture = makeScreenCapture();
    try {
      await capture.grab("1", desktop);
      screen.state = "locked";
      screen.override = { width: 800, height: 400 };
      screen.pixels = 100;
      expect(await capture.grab("1", locked)).toEqual(refused);
      expect(screen.encoded).toBe(1);
    } finally {
      capture.dispose();
    }
  });

  it("will not compare a fallback JPEG against an Electron desktop after a timeout", async () => {
    vi.useFakeTimers();
    const capture = makeScreenCapture();
    try {
      await capture.grab("1", desktop);
      screen.state = "locked";
      screen.hang = true;
      const pending = capture.grab("1", locked);
      await vi.advanceTimersByTimeAsync(2_001);
      expect(await pending).toEqual(refused);
      expect(await capture.grab("1", locked)).toEqual(refused);
      expect(screen.fallback).not.toHaveBeenCalled();
    } finally {
      capture.dispose();
      vi.useRealTimers();
    }
  });

  it("can start locked with no desktop baseline", async () => {
    screen.state = "locked";
    const capture = makeScreenCapture();
    try {
      expect(await capture.grab("1", locked)).toMatchObject({ kind: "lock_frame", width: 640 });
    } finally {
      capture.dispose();
    }
  });
});
