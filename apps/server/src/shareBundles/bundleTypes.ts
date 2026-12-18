import { shareBundlePathKey } from "@specweave-studio/shared/shareBundlePath";

const plain = "text/plain; charset=utf-8";
const html = "text/html; charset=utf-8";
const js = "text/javascript; charset=utf-8";
const types: Readonly<Record<string, string>> = {
  html,
  htm: html,
  svg: "image/svg+xml",
  xhtml: plain,
  xml: plain,
  xsl: plain,
  xslt: plain,
  mhtml: plain,
  txt: plain,
  md: plain,
  markdown: plain,
  js,
  mjs: js,
  cjs: js,
  wasm: "application/wasm",
  css: "text/css; charset=utf-8",
  json: "application/json",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  ico: "image/x-icon",
  bmp: "image/bmp",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
  mp4: "video/mp4",
  webm: "video/webm",
  mp3: "audio/mpeg",
  pdf: "application/pdf",
};
const ranged = new Set(["mp4", "webm", "mp3", "pdf"]);
export function bundleType(path: string, scripts: boolean, permission: "view" | "copy") {
  const leaf = shareBundlePathKey(path.slice(path.lastIndexOf("/") + 1));
  const dot = leaf.lastIndexOf(".");
  const ext = dot < 0 ? "" : leaf.slice(dot + 1);
  const known = Object.hasOwn(types, ext);
  const contentType = known ? types[ext]! : "application/octet-stream";
  return {
    contentType,
    disposition: known ? "inline" : "attachment",
    allowed: known ? scripts || (contentType !== js && ext !== "wasm") : permission === "copy",
    svg: ext === "svg",
    ranged: ranged.has(ext),
  } as const;
}
