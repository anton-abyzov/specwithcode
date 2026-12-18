import {
  SHARE_BUNDLE_LIMITS as limits,
  type SharePreview,
  type SharePreviewInput,
} from "@specweave-studio/contracts";
import { parseWhiteboard } from "@specweave-studio/shared/officeWhiteboard";
import type { BinaryFiles } from "@excalidraw/excalidraw/types";

async function encode(blob: Blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let data = "";
  for (let i = 0; i < bytes.length; i += 8192)
    data += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(data);
}

export async function whiteboardExports(
  files: SharePreview["files"],
  read: (path: string) => Promise<string | null>,
  signal: AbortSignal,
) {
  const pairs: Array<NonNullable<SharePreviewInput["whiteboards"]>[number]> = [];
  let budget = limits.maxWhiteboardBytes;
  for (const file of files.filter((f) => f.type === "whiteboard").slice(0, limits.maxWhiteboards)) {
    if (signal.aborted) break;
    try {
      const text = await read(file.sourcePath);
      if (!text || signal.aborted) continue;
      const parsed = parseWhiteboard(text);
      if (!parsed.ok || Object.keys(parsed.file.heldFiles).length) continue;
      const { exportScene, restoreElements, getNonDeletedElements } =
        await import("@excalidraw/excalidraw");
      const elements = getNonDeletedElements(
        restoreElements(parsed.file.elements as never, null, { repairBindings: true }),
      );
      const color = parsed.file.appState.viewBackgroundColor;
      const background = typeof color === "string" ? color : "#ffffff";
      const data = {
        elements,
        files: parsed.file.files as unknown as BinaryFiles,
        appState: { viewBackgroundColor: background },
      };
      const config = { padding: 16, canvasBackgroundColor: background };
      const png = await exportScene({ data, config, type: "png" });
      const svg = new Blob([
        new XMLSerializer().serializeToString(await exportScene({ data, config, type: "svg" })),
      ]);
      if (
        png.size > limits.maxPngBytes ||
        svg.size > limits.maxSvgBytes ||
        png.size + svg.size > budget
      )
        continue;
      pairs.push({ path: file.path, pngBase64: await encode(png), svgBase64: await encode(svg) });
      budget -= png.size + svg.size;
    } catch {
      // Omit the pair. The server reports noImage for the original in the final preview.
    }
  }
  return pairs;
}
