import {
  SHARE_BUNDLE_LIMITS as limits,
  type SharePreview,
  type SharePreviewInput,
} from "@specweave-studio/contracts";
import { parseWhiteboard } from "@specweave-studio/shared/officeWhiteboard";
import {
  WHITEBOARD_HOST_PROPERTY,
  whiteboardFrameUrl,
  type WhiteboardFrameElement,
} from "../office/whiteboard/bridge";

async function encode(blob: Blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let data = "";
  for (let i = 0; i < bytes.length; i += 8192)
    data += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(data);
}

// The editor frame installs its own asset path and local font filter before
// loading Excalidraw. Never change the application's global FontFace.
async function draw(text: string, signal: AbortSignal) {
  const parsed = parseWhiteboard(text);
  if (!parsed.ok || Object.keys(parsed.file.heldFiles).length) return null;
  const frame: WhiteboardFrameElement = document.createElement("iframe");
  frame.inert = true;
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText =
    "position:fixed;left:-2000px;top:0;width:800px;height:600px;visibility:hidden";
  const scene = JSON.stringify({
    ...parsed.file.raw,
    elements: parsed.file.elements.map((el) => ({ ...el, link: null })),
    files: parsed.file.files,
  });
  let timer: number | undefined;
  let cancel = () => {};
  try {
    return await new Promise<{ png: Blob; svg: Blob } | null>((resolve, reject) => {
      cancel = () => resolve(null);
      timer = window.setTimeout(cancel, 15000);
      signal.addEventListener("abort", cancel, { once: true });
      frame[WHITEBOARD_HOST_PROPERTY] = {
        text: scene,
        theme: "light",
        viewOnly: true,
        onEdit: () => {},
        onError: cancel,
        onReady(api) {
          api.load(scene);
          void Promise.all([api.exportPng(), api.exportSvg()]).then(
            ([png, svg]) =>
              resolve({
                png: new Blob([png], { type: "image/png" }),
                svg: new Blob([svg], { type: "image/svg+xml" }),
              }),
            reject,
          );
        },
      };
      frame.src = whiteboardFrameUrl();
      document.body.append(frame);
    });
  } finally {
    window.clearTimeout(timer);
    signal.removeEventListener("abort", cancel);
    delete frame[WHITEBOARD_HOST_PROPERTY];
    frame.remove();
  }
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
      const drawing = await draw(text, signal);
      if (!drawing || signal.aborted) continue;
      const { png, svg } = drawing;
      if (
        !png.size ||
        !svg.size ||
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
