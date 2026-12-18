import { expect, it } from "@effect/vitest";
import { bundleType } from "./bundleTypes.ts";
const table = {
  "html htm": "text/html; charset=utf-8",
  "xml xhtml xsl xslt mhtml txt md markdown": "text/plain; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  "jpg jpeg": "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  ico: "image/x-icon",
  bmp: "image/bmp",
  "js mjs cjs": "text/javascript; charset=utf-8",
  wasm: "application/wasm",
  css: "text/css; charset=utf-8",
  json: "application/json",
  mp4: "video/mp4",
  webm: "video/webm",
  mp3: "audio/mpeg",
  pdf: "application/pdf",
  woff: "font/woff",
  woff2: "font/woff2",
  otf: "font/otf",
  ttf: "font/ttf",
};
it("uses only the fixed extension table, including folded names", () => {
  for (const [names, contentType] of Object.entries(table))
    for (const ext of names.split(" ")) {
      const path = "folder.xml/x." + ext.toUpperCase();
      expect(bundleType(path, true, "view")).toEqual({
        contentType,
        allowed: true,
        disposition: "inline",
        svg: ext === "svg",
        ranged: ["mp4", "mp3", "webm", "pdf"].includes(ext),
      });
      expect(bundleType(path, false, "copy").allowed).toBe(
        !["js", "mjs", "cjs", "wasm"].includes(ext),
      );
    }
  expect(bundleType("file.ＪＳ", false, "copy").allowed).toBe(false);
});
it("downloads unknown files only with copy permission", () => {
  for (const path of ["a.html.bin", "a.pdf/noext", "a.constructor", "x.__proto__"]) {
    expect(bundleType(path, true, "copy")).toEqual({
      contentType: "application/octet-stream",
      allowed: true,
      disposition: "attachment",
      svg: false,
      ranged: false,
    });
    expect(bundleType(path, true, "view").allowed).toBe(false);
  }
});
