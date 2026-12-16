// @effect-diagnostics nodeBuiltinImport:off -- This macOS platform boundary spawns native capture tools and reads their temporary output with Node.

import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";

import * as Electron from "electron";
import type { ActiveWindow } from "./ActiveWindow.ts";

const MAC_SCREEN_CAPTURE_PATH = "/usr/sbin/screencapture";
const MAC_SCREEN_CAPTURE_TIMEOUT_MS = 15_000;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export type MacSnapShotSource = {
  readonly appIcon?: Electron.NativeImage;
  readonly name: string;
};

export function macSnapShotArguments(windowId: number, outputPath: string): string[] {
  return ["-l", String(windowId), "-o", "-x", "-t", "png", outputPath];
}

function runMacSnapShot(windowId: number, outputPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    NodeChildProcess.execFile(
      MAC_SCREEN_CAPTURE_PATH,
      macSnapShotArguments(windowId, outputPath),
      { timeout: MAC_SCREEN_CAPTURE_TIMEOUT_MS },
      (error) => {
        if (error) reject(error);
        else resolve();
      },
    );
  });
}

export async function captureMacWindowSnapshot(
  active: ActiveWindow,
  outputPath: string,
  // Pixel safety bound, independent of the window bounds (macOS points).
  // Keep Retina text intact; provider byte limits are applied at delivery.
  maxSize: Electron.Size = { width: 8_000, height: 8_000 },
): Promise<{
  readonly source: MacSnapShotSource;
  readonly png: Buffer;
  readonly imageSize: Electron.Size;
}> {
  await runMacSnapShot(active.id, outputPath);
  const capturedPng = await NodeFSP.readFile(outputPath);
  if (
    capturedPng.length < PNG_SIGNATURE.length ||
    !capturedPng.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)
  ) {
    throw new Error("macOS returned an invalid snapshot.");
  }
  const { png, imageSize } = prepareMacSnapShot(capturedPng, maxSize);
  if (png !== capturedPng) await NodeFSP.writeFile(outputPath, png);
  return {
    source: {
      name: active.title.trim() || active.owner.name.trim() || "Window",
    },
    png,
    imageSize,
  };
}

/** Bound physical image pixels, never the window's point dimensions. */
export function fitMacSnapShot(
  capturedPng: Buffer,
  maxSize: Electron.Size = { width: 8_000, height: 8_000 },
): Buffer {
  return prepareMacSnapShot(capturedPng, maxSize).png;
}

// Carry the decoded dimensions to accessibility so the main process doesn't
// decode the same pixels again just to measure them.
function prepareMacSnapShot(capturedPng: Buffer, maxSize: Electron.Size) {
  const image = Electron.nativeImage.createFromBuffer(capturedPng);
  if (image.isEmpty()) throw new Error("macOS returned an invalid snapshot.");
  const size = image.getSize();
  const scale = Math.min(maxSize.width / size.width, maxSize.height / size.height, 1);
  if (scale >= 1) return { png: capturedPng, imageSize: size };
  const resized = image.resize({
    width: Math.max(1, Math.round(size.width * scale)),
    height: Math.max(1, Math.round(size.height * scale)),
    quality: "best",
  });
  return { png: resized.toPNG(), imageSize: resized.getSize() };
}
