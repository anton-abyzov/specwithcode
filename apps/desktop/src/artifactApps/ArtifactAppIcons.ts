/**
 * The pure parts of an installed page's own icon: the colour a page gets, the
 * character it shows, the icon a page's file may declare, the script that draws
 * the icon on a canvas, and the icns and ico containers the drawings go in.
 * Nothing here touches Electron or the disk.
 */

import { html as parse5Html, parse as parseHtml } from "parse5";
import { isArtifactAppInstallId } from "./ArtifactAppUrl.ts";

/** The folder under the desktop state folder that holds per-install icons and markers. */
export const ARTIFACT_APP_ICONS_FOLDER = "artifact-app-icons";

/** Where an install's icon file for the page's window and launcher is, on Windows and Linux. */
export function artifactAppIconFile(
  path: { readonly join: (...parts: ReadonlyArray<string>) => string },
  stateDir: string,
  installId: string,
  platform: NodeJS.Platform,
): string | null {
  if (platform === "darwin" || !isArtifactAppInstallId(installId)) return null;
  const extension = platform === "win32" ? "ico" : "png";
  return path.join(stateDir, ARTIFACT_APP_ICONS_FOLDER, `${installId}.${extension}`);
}

/** A declared icon is a PNG no larger than this. */
export const ARTIFACT_APP_DECLARED_ICON_MAX_BYTES = 256 * 1024;
const DECLARED_ICON_MIN_SIZE = 16;
const DECLARED_ICON_MAX_SIZE = 1024;
// Only the start of the file is searched: the icon belongs in the head, and a page can be 32 MiB.
const DECLARED_ICON_SCAN_CHARS = 1024 * 1024;
const BASE64_MAX_CHARS = Math.ceil(ARTIFACT_APP_DECLARED_ICON_MAX_BYTES / 3) * 4;

/** The sizes an icon is drawn at for macOS, and the icns entry each one fills. */
export const ARTIFACT_APP_ICNS_ENTRIES = [
  { type: "icp4", size: 16 },
  { type: "icp5", size: 32 },
  { type: "ic11", size: 32 },
  { type: "ic12", size: 64 },
  { type: "ic07", size: 128 },
  { type: "ic13", size: 256 },
  { type: "ic08", size: 256 },
  { type: "ic14", size: 512 },
  { type: "ic09", size: 512 },
  { type: "ic10", size: 1024 },
] as const;

/** The sizes of a Windows icon. */
export const ARTIFACT_APP_ICO_SIZES = [16, 24, 32, 48, 64, 128, 256] as const;

/** The size of a Linux icon. */
export const ARTIFACT_APP_LINUX_ICON_SIZE = 512;

/** Every size the drawing script is asked for, per shape. */
export const ARTIFACT_APP_ICON_SIZES = {
  squircle: [...new Set(ARTIFACT_APP_ICNS_ENTRIES.map((entry) => entry.size))],
  full: [...new Set(ARTIFACT_APP_ICNS_ENTRIES.map((entry) => entry.size))],
  rounded: [...new Set<number>([...ARTIFACT_APP_ICO_SIZES, ARTIFACT_APP_LINUX_ICON_SIZE])],
} as const;

export type ArtifactAppIconShape = keyof typeof ARTIFACT_APP_ICON_SIZES;

/** Darwin 25 is macOS 26, the first to mask every app icon to its own shape. */
const DARWIN_MASKS_ICONS = 25;

/**
 * The icon shape for this system. macOS 26 and later mask an app icon
 * themselves and put one that does not fill the canvas inside a grey frame, so
 * they get a full square; older macOS shows the icon as drawn, so it gets the
 * squircle on the icon grid. `release` is the kernel release (`os.release()`).
 */
export function artifactAppIconShape(
  platform: NodeJS.Platform,
  release: string,
): ArtifactAppIconShape {
  if (platform !== "darwin") return "rounded";
  const major = Number.parseInt(release, 10);
  return Number.isFinite(major) && major >= DARWIN_MASKS_ICONS ? "full" : "squircle";
}

/**
 * The hue (0 to 359) of a page's icon, from what identifies the page, so the
 * same page keeps its colour when it is installed again.
 */
export function artifactAppIconHue(identity: string): number {
  let hue = 0;
  for (const character of identity) {
    hue = (hue * 31 + (character.codePointAt(0) ?? 0)) % 360;
  }
  return hue;
}

/** What identifies a page for its colour: its machine, its thread and its title. */
export function artifactAppIconIdentity(page: {
  readonly environmentId: string;
  readonly threadId: string;
  readonly title: string;
}): string {
  return `${page.environmentId}\u0000${page.threadId}\u0000${page.title}`;
}

/** The character an icon shows: the name's first one, uppercased; "?" for a blank name. */
export function artifactAppIconLetter(name: string): string {
  const trimmed = name.trim();
  const segments = new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(trimmed);
  const first = segments[Symbol.iterator]().next();
  if (first.done === true || first.value.segment.length === 0) return "?";
  return first.value.segment.toLocaleUpperCase();
}

/** A PNG's width and height from its header; null for anything that is not a PNG. */
export function pngDimensions(
  bytes: Uint8Array,
): { readonly width: number; readonly height: number } | null {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.byteLength < 24) return null;
  for (let index = 0; index < signature.length; index += 1) {
    if (bytes[index] !== signature[index]) return null;
  }
  // The first chunk must be IHDR.
  if (String.fromCharCode(...bytes.subarray(12, 16)) !== "IHDR") return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

/**
 * The attributes of each `<link>` element in the document's head, in order,
 * as the browser that shows the page builds them: parse5 follows the HTML
 * standard's tokenizer and tree construction, with scripting on as in the
 * page's frame. So comments, raw text, `<template>` content, character
 * references and a head the page never closes are read the browser's way.
 */
const HTML_NAMESPACE: string = parse5Html.NS.HTML;

function headLinks(html: string): Array<ReadonlyMap<string, string>> {
  const document = parseHtml(html, { scriptingEnabled: true });
  const root = document.childNodes.find((node) => node.nodeName === "html");
  const head =
    root !== undefined && "childNodes" in root
      ? root.childNodes.find((node) => node.nodeName === "head")
      : undefined;
  if (head === undefined || !("childNodes" in head)) return [];
  const links: Array<ReadonlyMap<string, string>> = [];
  for (const node of head.childNodes) {
    if (node.nodeName !== "link" || !("attrs" in node)) continue;
    if (node.namespaceURI !== HTML_NAMESPACE) continue;
    // parse5 lowercases names and keeps the first of a repeated attribute, as a browser does.
    links.push(new Map(node.attrs.map((attribute) => [attribute.name, attribute.value])));
  }
  return links;
}

// ASCII whitespace and ASCII case only, as the browser's `relList` compares tokens.
function relTokens(value: string): ReadonlyArray<string> {
  return value.replace(/[A-Z]/g, (letter) => letter.toLowerCase()).split(/[\t\n\f\r ]+/);
}

function decodeBase64(text: string): Uint8Array | null {
  const compact = text.replace(/\s+/g, "");
  if (compact.length === 0 || compact.length > BASE64_MAX_CHARS) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(compact)) return null;
  try {
    return Uint8Array.from(atob(compact), (character) => character.charCodeAt(0));
  } catch {
    return null;
  }
}

/**
 * The icon a page's file declares for its installed app:
 * `<link rel="apple-touch-icon" data-artifact-icon href="data:image/png;base64,…">`
 * in its head, a square PNG of 16 to 1024 pixels and at most 256 KB. The first
 * such link decides; anything else (an address, another image type, a wrong
 * size) declares nothing, and the page gets a drawn icon.
 */
export function readArtifactAppDeclaredIcon(html: string): Uint8Array | null {
  for (const attributes of headLinks(html.slice(0, DECLARED_ICON_SCAN_CHARS))) {
    const rel = relTokens(attributes.get("rel") ?? "");
    if (!rel.includes("apple-touch-icon") || !attributes.has("data-artifact-icon")) continue;
    const href = (attributes.get("href") ?? "").trim();
    const data = /^data:image\/png;base64,(.*)$/is.exec(href);
    if (data === null) return null;
    const bytes = decodeBase64(data[1] ?? "");
    if (bytes === null || bytes.byteLength > ARTIFACT_APP_DECLARED_ICON_MAX_BYTES) return null;
    const size = pngDimensions(bytes);
    if (
      size === null ||
      size.width !== size.height ||
      size.width < DECLARED_ICON_MIN_SIZE ||
      size.width > DECLARED_ICON_MAX_SIZE
    ) {
      return null;
    }
    return bytes;
  }
  return null;
}

export interface ArtifactAppIconDrawing {
  /** The character shown when there is no image. */
  readonly letter: string;
  readonly hue: number;
  /** A declared PNG as a data URL, drawn instead of the letter. */
  readonly image: string | null;
  readonly shape: ArtifactAppIconShape;
  readonly sizes: ReadonlyArray<number>;
}

/**
 * The script a blank sandboxed page runs to draw the icon. It resolves to
 * `{ [size]: "data:image/png;base64,…" }`, one PNG per size asked for.
 *
 * The art is drawn once at 1024 pixels and scaled down. A "squircle" sits on
 * the macOS icon grid: an 824-pixel superellipse centred on the canvas, with a
 * soft shadow. A "full" icon is an opaque square the system masks itself. A
 * "rounded" icon fills the canvas as a rounded square, as Windows and Linux
 * icons do.
 */
export function artifactAppIconScript(drawing: ArtifactAppIconDrawing): string {
  return `(${DRAW_ICON_SOURCE})(${JSON.stringify(drawing)})`;
}

// Kept as source text, not a function, so no bundler helper can end up inside it:
// it runs in the blank drawing page, which has nothing but the browser.
const DRAW_ICON_SOURCE = String.raw`async function (input) {
  const full = 1024;
  const canvas = document.createElement("canvas");
  canvas.width = full;
  canvas.height = full;
  const context = canvas.getContext("2d");
  if (context === null) throw new Error("no 2d context");
  const squircle = input.shape === "squircle";
  const inset = squircle ? 100 : input.shape === "full" ? 0 : 24;
  const side = full - inset * 2;
  const outline = new Path2D();
  if (squircle) {
    // A superellipse with exponent 5 is close to the system's continuous corners.
    const half = side / 2;
    const centre = full / 2;
    const steps = 360;
    for (let step = 0; step <= steps; step += 1) {
      const angle = (step / steps) * Math.PI * 2;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const x = centre + half * Math.sign(cos) * Math.pow(Math.abs(cos), 0.4);
      const y = centre + half * Math.sign(sin) * Math.pow(Math.abs(sin), 0.4);
      if (step === 0) outline.moveTo(x, y);
      else outline.lineTo(x, y);
    }
    outline.closePath();
    context.save();
    context.shadowColor = "rgba(0, 0, 0, 0.28)";
    context.shadowBlur = 24;
    context.shadowOffsetY = 10;
    context.fillStyle = "#000";
    context.fill(outline);
    context.restore();
  } else if (input.shape === "full") {
    outline.rect(0, 0, full, full);
  } else {
    outline.roundRect(inset, inset, side, side, side * 0.2);
  }

  context.save();
  context.clip(outline);
  if (input.image !== null) {
    const image = new Image();
    // Waits for load, not the image's decode method: that never settles in a view that is not on screen.
    await new Promise(function (resolve, reject) {
      image.onload = resolve;
      image.onerror = function () {
        reject(new Error("the declared icon could not be read"));
      };
      image.src = input.image;
    });
    context.fillStyle = "#fff";
    context.fillRect(inset, inset, side, side);
    context.imageSmoothingQuality = "high";
    context.drawImage(image, inset, inset, side, side);
  } else {
    const background = context.createLinearGradient(0, inset, 0, inset + side);
    background.addColorStop(0, "hsl(" + input.hue + " 76% 63%)");
    background.addColorStop(1, "hsl(" + ((input.hue + 30) % 360) + " 72% 43%)");
    context.fillStyle = background;
    context.fillRect(inset, inset, side, side);
    const sheen = context.createRadialGradient(full / 2, inset, 0, full / 2, inset, side * 0.9);
    sheen.addColorStop(0, "rgba(255, 255, 255, 0.28)");
    sheen.addColorStop(1, "rgba(255, 255, 255, 0)");
    context.fillStyle = sheen;
    context.fillRect(inset, inset, side, side);

    const font = function (size) {
      return "600 " + size + "px ui-rounded, -apple-system, 'SF Pro Rounded', 'Segoe UI', system-ui, sans-serif";
    };
    let fontSize = side * 0.58;
    context.font = font(fontSize);
    const widest = side * 0.72;
    const measured = context.measureText(input.letter).width;
    if (measured > widest) {
      fontSize = fontSize * (widest / measured);
      context.font = font(fontSize);
    }
    context.textAlign = "center";
    context.textBaseline = "alphabetic";
    context.shadowColor = "rgba(0, 0, 0, 0.22)";
    context.shadowBlur = side * 0.03;
    context.shadowOffsetY = side * 0.012;
    context.fillStyle = "#fff";
    // Centred on the glyph's own box, not the line's, so capitals sit in the middle.
    const metrics = context.measureText(input.letter);
    const y = full / 2 + (metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2;
    context.fillText(input.letter, full / 2, y);
  }
  context.restore();

  const out = {};
  for (const size of input.sizes) {
    if (size === full) {
      out[String(size)] = canvas.toDataURL("image/png");
      continue;
    }
    const scaled = document.createElement("canvas");
    scaled.width = size;
    scaled.height = size;
    const small = scaled.getContext("2d");
    if (small === null) throw new Error("no 2d context");
    small.imageSmoothingEnabled = true;
    small.imageSmoothingQuality = "high";
    small.drawImage(canvas, 0, 0, size, size);
    out[String(size)] = scaled.toDataURL("image/png");
  }
  return out;
}`;

/** PNG bytes from a `data:image/png;base64,` URL; null for anything else. */
export function pngFromDataUrl(value: unknown): Uint8Array | null {
  if (typeof value !== "string") return null;
  const match = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (match === null) return null;
  const bytes = Uint8Array.from(atob(match[1] ?? ""), (character) => character.charCodeAt(0));
  return pngDimensions(bytes) === null ? null : bytes;
}

/** The PNG of each size a drawing produced, or null when one is missing or not a PNG of that size. */
export function readArtifactAppIconDrawing(
  result: unknown,
  sizes: ReadonlyArray<number>,
): ReadonlyMap<number, Uint8Array> | null {
  if (typeof result !== "object" || result === null) return null;
  const pngs = new Map<number, Uint8Array>();
  for (const size of sizes) {
    const png = pngFromDataUrl((result as Record<string, unknown>)[String(size)]);
    const dimensions = png === null ? null : pngDimensions(png);
    if (png === null || dimensions?.width !== size || dimensions.height !== size) return null;
    pngs.set(size, png);
  }
  return pngs;
}

function concat(parts: ReadonlyArray<Uint8Array>): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

function fourCc(type: string): Uint8Array {
  return Uint8Array.from(type, (character) => character.charCodeAt(0));
}

function uint32(value: number): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value);
  return out;
}

/** An icns file whose every entry is a PNG, as macOS reads since 10.7. */
export function encodeIcns(pngs: ReadonlyMap<number, Uint8Array>): Uint8Array {
  const entries: Array<Uint8Array> = [];
  for (const { type, size } of ARTIFACT_APP_ICNS_ENTRIES) {
    const png = pngs.get(size);
    if (png === undefined) throw new Error(`missing ${size} px drawing`);
    entries.push(fourCc(type), uint32(png.byteLength + 8), png);
  }
  const body = concat(entries);
  return concat([fourCc("icns"), uint32(body.byteLength + 8), body]);
}

/** An ico file whose every image is a PNG, as Windows reads since Vista. */
export function encodeIco(pngs: ReadonlyMap<number, Uint8Array>): Uint8Array {
  const images = ARTIFACT_APP_ICO_SIZES.map((size) => {
    const png = pngs.get(size);
    if (png === undefined) throw new Error(`missing ${size} px drawing`);
    return { size, png };
  });
  const header = new Uint8Array(6);
  const headerView = new DataView(header.buffer);
  headerView.setUint16(2, 1, true);
  headerView.setUint16(4, images.length, true);
  const directory = new Uint8Array(16 * images.length);
  const view = new DataView(directory.buffer);
  let offset = header.byteLength + directory.byteLength;
  images.forEach(({ size, png }, index) => {
    const at = index * 16;
    // 0 means 256 in an icon directory.
    view.setUint8(at, size >= 256 ? 0 : size);
    view.setUint8(at + 1, size >= 256 ? 0 : size);
    view.setUint16(at + 4, 1, true);
    view.setUint16(at + 6, 32, true);
    view.setUint32(at + 8, png.byteLength, true);
    view.setUint32(at + 12, offset, true);
    offset += png.byteLength;
  });
  return concat([header, directory, ...images.map((image) => image.png)]);
}
