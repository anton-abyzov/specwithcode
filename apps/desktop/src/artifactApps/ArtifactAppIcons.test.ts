import { describe, expect, it } from "vite-plus/test";

import {
  ARTIFACT_APP_DECLARED_ICON_MAX_BYTES,
  ARTIFACT_APP_ICNS_ENTRIES,
  ARTIFACT_APP_ICO_SIZES,
  ARTIFACT_APP_ICON_SIZES,
  artifactAppIconHue,
  artifactAppIconIdentity,
  artifactAppIconLetter,
  artifactAppIconScript,
  artifactAppIconShape,
  encodeIcns,
  encodeIco,
  pngDimensions,
  readArtifactAppDeclaredIcon,
  readArtifactAppIconDrawing,
} from "./ArtifactAppIcons.ts";

// The PNG signature and an IHDR chunk naming the size, padded to `length` bytes.
function fakePng(width: number, height: number, length = 64): Uint8Array {
  const bytes = new Uint8Array(Math.max(length, 33));
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
const dataUrl = (bytes: Uint8Array) => `data:image/png;base64,${base64(bytes)}`;
const page = (head: string, body = "<p>hi</p>") =>
  `<!doctype html><html><head><title>Timer</title>${head}</head><body>${body}</body></html>`;
const declared = (href: string, extra = "data-artifact-icon") =>
  `<link rel="apple-touch-icon" ${extra} href="${href}">`;

describe("artifactAppIconShape", () => {
  it("fills the canvas where macOS masks icons itself and keeps the grid before", () => {
    expect(artifactAppIconShape("darwin", "25.0.0")).toBe("full");
    expect(artifactAppIconShape("darwin", "27.2.0")).toBe("full");
    expect(artifactAppIconShape("darwin", "24.6.0")).toBe("squircle");
    expect(artifactAppIconShape("darwin", "")).toBe("squircle");
    expect(artifactAppIconShape("win32", "10.0.26100")).toBe("rounded");
    expect(artifactAppIconShape("linux", "6.8.0")).toBe("rounded");
  });
});

describe("artifactAppIconHue", () => {
  it("gives the same page the same hue and different pages different ones", () => {
    const a = artifactAppIconIdentity({ environmentId: "e", threadId: "t1", title: "Timer" });
    const b = artifactAppIconIdentity({ environmentId: "e", threadId: "t2", title: "Timer" });
    expect(artifactAppIconHue(a)).toBe(artifactAppIconHue(a));
    expect(artifactAppIconHue(a)).not.toBe(artifactAppIconHue(b));
    for (const identity of [a, b, "", "x".repeat(5000)]) {
      const hue = artifactAppIconHue(identity);
      expect(hue).toBeGreaterThanOrEqual(0);
      expect(hue).toBeLessThan(360);
      expect(Number.isInteger(hue)).toBe(true);
    }
  });
});

describe("artifactAppIconLetter", () => {
  it.each([
    ["pomodoro timer", "P"],
    ["  morning dashboard", "M"],
    ["élan", "É"],
    ["日報", "日"],
    ["👩‍💻 Dev board", "👩‍💻"],
    ["", "?"],
    ["   ", "?"],
  ])("%j shows %j", (name, letter) => {
    expect(artifactAppIconLetter(name)).toBe(letter);
  });
});

describe("pngDimensions", () => {
  it("reads a PNG's size and refuses anything else", () => {
    expect(pngDimensions(fakePng(180, 120))).toEqual({ width: 180, height: 120 });
    expect(pngDimensions(new Uint8Array(10))).toBeNull();
    const jpeg = fakePng(10, 10);
    jpeg[0] = 0xff;
    expect(pngDimensions(jpeg)).toBeNull();
  });
});

describe("readArtifactAppDeclaredIcon", () => {
  const icon = fakePng(180, 180);

  it("takes a square PNG data URL from the head", () => {
    expect(readArtifactAppDeclaredIcon(page(declared(dataUrl(icon))))).toEqual(icon);
  });

  it("accepts the attributes in any order, quoted either way, with other rel tokens", () => {
    const html = page(
      `<link data-artifact-icon='' href='${dataUrl(icon)}' rel='icon apple-touch-icon'>`,
    );
    expect(readArtifactAppDeclaredIcon(html)).toEqual(icon);
  });

  it.each([
    ["an address", declared("https://example.com/icon.png")],
    ["a relative path", declared("icon.png")],
    ["a JPEG", declared(`data:image/jpeg;base64,${base64(icon)}`)],
    ["an SVG", declared("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=")],
    ["no data-artifact-icon", declared(dataUrl(icon), "")],
    ["another rel", `<link rel="icon" data-artifact-icon href="${dataUrl(icon)}">`],
    ["a non-square PNG", declared(dataUrl(fakePng(180, 90)))],
    ["a PNG under 16 px", declared(dataUrl(fakePng(8, 8)))],
    ["a PNG over 1024 px", declared(dataUrl(fakePng(2048, 2048)))],
    [
      "a file over 256 KB",
      declared(dataUrl(fakePng(512, 512, ARTIFACT_APP_DECLARED_ICON_MAX_BYTES + 1))),
    ],
    ["broken base64", declared("data:image/png;base64,@@@")],
  ])("ignores %s", (_label, link) => {
    expect(readArtifactAppDeclaredIcon(page(link))).toBeNull();
  });

  it.each([
    ["a comment", (link: string) => `<!-- ${link} -->`],
    ["an unclosed comment", (link: string) => `<!-- ${link}`],
    ["a script", (link: string) => `<script>const s = '${link}';</script>`],
    ["a template", (link: string) => `<template>${link}</template>`],
    ["the title", (link: string) => `<title>${link}</title>`],
    [
      "a template inside a template",
      (link: string) => `<template><template></template>${link}</template>`,
    ],
    ["a style", (link: string) => `<style>/* ${link} */</style>`],
  ])("ignores a link inside %s", (_label, wrap) => {
    expect(readArtifactAppDeclaredIcon(page(wrap(declared(dataUrl(icon)))))).toBeNull();
  });

  it("takes the real link after a commented-out one", () => {
    const other = fakePng(64, 64);
    const html = page(`<!-- ${declared(dataUrl(other))} -->${declared(dataUrl(icon))}`);
    expect(readArtifactAppDeclaredIcon(html)).toEqual(icon);
  });

  it.each([
    ["a script holding a comment opener", '<script>const marker = "<!--";</script>'],
    ["a script holding a head end tag", "<script>const end = '</head>';</script>"],
    ["a closed template", "<template><p>x</p></template>"],
    ["an empty comment", "<!---->"],
    ["a short comment", "<!-->"],
    ["an attribute holding a >", '<meta name="note" content="a > b">'],
  ])("still takes the link after %s", (_label, before) => {
    expect(readArtifactAppDeclaredIcon(page(before + declared(dataUrl(icon))))).toEqual(icon);
  });

  it("ignores a link in the body", () => {
    expect(readArtifactAppDeclaredIcon(page("", declared(dataUrl(icon))))).toBeNull();
  });

  // Read the way the browser builds the page, not by matching text (review, round 3).
  it.each([
    ["body content in a head never closed", "<p>Body text</p>"],
    ["text in a head never closed", "Body text "],
    ["a noscript after the head ended", "</head><noscript></noscript>"],
  ])("ignores a link after %s", (_label, before) => {
    const html = `<!doctype html><head><title>Demo</title>${before}${declared(dataUrl(icon))}`;
    expect(readArtifactAppDeclaredIcon(html)).toBeNull();
  });

  it("ends a comment at --!> as a browser does", () => {
    const html = `<head><!-- note --!>${declared(dataUrl(icon))}</head>`;
    expect(readArtifactAppDeclaredIcon(html)).toEqual(icon);
  });

  it("does not take a link written inside an end tag's attribute", () => {
    const other = fakePng(64, 64);
    const html = `<head><script>0</script data-test='${declared(dataUrl(other))}'>${declared(dataUrl(icon))}</head>`;
    expect(readArtifactAppDeclaredIcon(html)).toEqual(icon);
  });

  it("reads character references in attributes", () => {
    const other = fakePng(64, 64);
    const html = page(
      `<link rel="apple&#45;touch-icon" data-artifact-icon href="${dataUrl(icon)}">` +
        declared(dataUrl(other)),
    );
    expect(readArtifactAppDeclaredIcon(html)).toEqual(icon);
  });

  it("takes a link after the head's end tag and before the body", () => {
    const html = `<!doctype html><head><title>Demo</title></head>${declared(dataUrl(icon))}<body></body>`;
    expect(readArtifactAppDeclaredIcon(html)).toEqual(icon);
  });

  it("treats noscript as text, as a frame that runs scripts does", () => {
    expect(
      readArtifactAppDeclaredIcon(page(`<noscript>${declared(dataUrl(icon))}</noscript>`)),
    ).toBeNull();
  });

  it("lets the first declared link decide", () => {
    const html = page(declared("https://example.com/a.png") + declared(dataUrl(icon)));
    expect(readArtifactAppDeclaredIcon(html)).toBeNull();
  });

  it("finds nothing in a page that declares nothing", () => {
    expect(readArtifactAppDeclaredIcon(page(""))).toBeNull();
    expect(readArtifactAppDeclaredIcon("")).toBeNull();
  });
});

describe("artifactAppIconScript", () => {
  it("passes the drawing as JSON to a self-contained function", () => {
    const script = artifactAppIconScript({
      letter: '"</script>',
      hue: 42,
      image: null,
      shape: "squircle",
      sizes: ARTIFACT_APP_ICON_SIZES.squircle,
    });
    expect(script.startsWith("(async function (input)")).toBe(true);
    expect(script).toContain(JSON.stringify('"</script>'));
    expect(script).not.toMatch(/\b(require|import|fetch|XMLHttpRequest)\b/);
    // decode() never settles in the detached view the shell draws in (1.0.473 timed out on it).
    expect(script).not.toMatch(/\.decode\(/);
  });
});

describe("readArtifactAppIconDrawing", () => {
  it("returns one PNG per size and refuses a missing or wrong-sized one", () => {
    const sizes = [16, 32];
    const good = { "16": dataUrl(fakePng(16, 16)), "32": dataUrl(fakePng(32, 32)) };
    expect(readArtifactAppIconDrawing(good, sizes)?.size).toBe(2);
    expect(readArtifactAppIconDrawing({ "16": good["16"] }, sizes)).toBeNull();
    expect(
      readArtifactAppIconDrawing({ ...good, "32": dataUrl(fakePng(16, 16)) }, sizes),
    ).toBeNull();
    expect(readArtifactAppIconDrawing({ ...good, "32": "data:text/plain,hi" }, sizes)).toBeNull();
    expect(readArtifactAppIconDrawing(null, sizes)).toBeNull();
  });
});

describe("encodeIcns", () => {
  it("writes every entry as a PNG with its type and length", () => {
    const pngs = new Map(
      ARTIFACT_APP_ICON_SIZES.squircle.map((size) => [size, fakePng(size, size, 40 + size)]),
    );
    const icns = encodeIcns(pngs);
    const view = new DataView(icns.buffer);
    expect(String.fromCharCode(...icns.subarray(0, 4))).toBe("icns");
    expect(view.getUint32(4)).toBe(icns.byteLength);
    let offset = 8;
    const seen: Array<string> = [];
    while (offset < icns.byteLength) {
      const type = String.fromCharCode(...icns.subarray(offset, offset + 4));
      const length = view.getUint32(offset + 4);
      const png = icns.subarray(offset + 8, offset + length);
      const size = ARTIFACT_APP_ICNS_ENTRIES.find((entry) => entry.type === type)?.size;
      expect(pngDimensions(png)).toEqual({ width: size, height: size });
      seen.push(type);
      offset += length;
    }
    expect(offset).toBe(icns.byteLength);
    expect(seen).toEqual(ARTIFACT_APP_ICNS_ENTRIES.map((entry) => entry.type));
  });

  it("refuses a drawing with a size missing", () => {
    expect(() => encodeIcns(new Map([[16, fakePng(16, 16)]]))).toThrow();
  });
});

describe("encodeIco", () => {
  it("writes a directory of PNG images, 256 px as 0", () => {
    const pngs = new Map(
      ARTIFACT_APP_ICON_SIZES.rounded.map((size) => [size, fakePng(size, size, 40 + size)]),
    );
    const ico = encodeIco(pngs);
    const view = new DataView(ico.buffer);
    expect(view.getUint16(0, true)).toBe(0);
    expect(view.getUint16(2, true)).toBe(1);
    expect(view.getUint16(4, true)).toBe(ARTIFACT_APP_ICO_SIZES.length);
    ARTIFACT_APP_ICO_SIZES.forEach((size, index) => {
      const at = 6 + index * 16;
      expect(view.getUint8(at)).toBe(size === 256 ? 0 : size);
      const length = view.getUint32(at + 8, true);
      const offset = view.getUint32(at + 12, true);
      const png = ico.subarray(offset, offset + length);
      expect(pngDimensions(png)).toEqual({ width: size, height: size });
    });
  });
});
