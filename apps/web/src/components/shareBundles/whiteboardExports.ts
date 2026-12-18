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

// Include the frame's 16 px padding on every side, plus rotation and linear points.
function fitsCanvas(elements: ReadonlyArray<Record<string, unknown>>) {
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  for (const el of elements) {
    if (el.isDeleted) continue;
    const x = Number(el.x ?? 0),
      y = Number(el.y ?? 0),
      w = Number(el.width ?? 0),
      h = Number(el.height ?? 0),
      angle = Number(el.angle ?? 0);
    if (![x, y, w, h, angle].every(Number.isFinite)) return false;
    const cos = Math.cos(angle),
      sin = Math.sin(angle);
    function point(a: number, b: number) {
      const px = x + w / 2 + (a - w / 2) * cos - (b - h / 2) * sin;
      const py = y + h / 2 + (a - w / 2) * sin + (b - h / 2) * cos;
      left = Math.min(left, px);
      right = Math.max(right, px);
      top = Math.min(top, py);
      bottom = Math.max(bottom, py);
    }
    point(0, 0);
    point(w, 0);
    point(0, h);
    point(w, h);
    if (Array.isArray(el.points))
      for (const pair of el.points) {
        if (!Array.isArray(pair)) return false;
        point(Number(pair[0]), Number(pair[1]));
      }
    const width = Math.ceil(right - left) + 32,
      height = Math.ceil(bottom - top) + 32;
    if (!(width <= 8192 && height <= 8192 && width * height <= 32_000_000)) return false;
  }
  return true;
}

// The editor frame installs its own asset path and local font filter before
// loading Excalidraw. Never change the application's global FontFace.
async function draw(text: string, signal: AbortSignal) {
  const parsed = parseWhiteboard(text);
  if (!parsed.ok || Object.keys(parsed.file.heldFiles).length || !fitsCanvas(parsed.file.elements))
    return null;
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
          // The API can arrive before Excalidraw applies initialData. Exporting
          // immediately without this load produced a blank 32 x 32 image.
          try {
            api.load(scene);
            void Promise.all([api.exportPng(), api.exportSvg()]).then(
              ([png, svg]) =>
                resolve({
                  png: new Blob([png], { type: "image/png" }),
                  svg: new Blob([svg], { type: "image/svg+xml" }),
                }),
              reject,
            );
          } catch (error) {
            reject(error);
          }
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

type Pair = NonNullable<SharePreviewInput["whiteboards"]>[number];
export type DrawingCache = Map<string, { text: string; pair: Pair; size: number }>;

export async function whiteboardExports(
  files: SharePreview["files"],
  read: (path: string) => Promise<string | null>,
  parent: AbortSignal,
  cache: DrawingCache = new Map(),
) {
  if (parent.aborted) return [];
  const controller = new AbortController();
  const signal = controller.signal;
  const abort = () => controller.abort();
  parent.addEventListener("abort", abort, { once: true });
  const deadline = window.setTimeout(abort, 30_000);
  const stopped = new Promise<null>((resolve) =>
    signal.addEventListener("abort", () => resolve(null), { once: true }),
  );
  try {
    const pairs: Array<NonNullable<SharePreviewInput["whiteboards"]>[number]> = [];
    let budget = limits.maxWhiteboardBytes;
    for (const file of files
      .filter((f) => f.type === "whiteboard")
      .slice(0, limits.maxWhiteboards)) {
      if (signal.aborted) break;
      try {
        const text = await Promise.race([read(file.sourcePath), stopped]);
        if (!text || signal.aborted) continue;
        const hit = cache.get(file.sourcePath);
        if (hit?.text === text && hit.pair.path === file.path) {
          const size = hit.size;
          if (size <= budget) {
            pairs.push(hit.pair);
            budget -= size;
          }
          continue;
        }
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
        const pair = {
          path: file.path,
          pngBase64: await encode(png),
          svgBase64: await encode(svg),
        };
        if (signal.aborted) break;
        cache.set(file.sourcePath, { text, pair, size: png.size + svg.size });
        pairs.push(pair);
        budget -= png.size + svg.size;
      } catch {
        // Omit the pair. The server reports noImage for the original in the final preview.
      }
    }
    return pairs;
  } finally {
    window.clearTimeout(deadline);
    parent.removeEventListener("abort", abort);
  }
}
