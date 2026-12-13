import { describe, expect, it } from "vite-plus/test";

import {
  htmlFileLinkScope,
  isInsideHtmlFileLinkScope,
  readHtmlFileLinkRequest,
  resolveHtmlFileLink,
} from "./htmlFileLinks.ts";

const reports = "/Users/me/umb/.specweave/increments/1581-video-factory/reports";
const gallery = `${reports}/gallery/index.html`;
const loose = "/Users/me/Movies/live/cue-sheet.html";

describe("htmlFileLinkScope", () => {
  it("widens a page inside an increment's reports to that reports folder", () => {
    expect(htmlFileLinkScope(gallery)).toBe(reports);
    expect(htmlFileLinkScope(`${reports}/index.html`)).toBe(reports);
    expect(htmlFileLinkScope(`${reports}/a/b/c/page.html`)).toBe(reports);
  });

  it("keeps any other page to its own folder", () => {
    expect(htmlFileLinkScope(loose)).toBe("/Users/me/Movies/live");
    expect(htmlFileLinkScope("/Users/me/umb/.specweave/increments/1581/spec.html")).toBe(
      "/Users/me/umb/.specweave/increments/1581",
    );
    // A folder merely named reports is not an increment's.
    expect(htmlFileLinkScope("/Users/me/reports/x/page.html")).toBe("/Users/me/reports/x");
  });

  it("reads Windows paths", () => {
    expect(
      htmlFileLinkScope("C:\\umb\\.specweave\\increments\\0001-a\\reports\\gallery\\index.html"),
    ).toBe("C:\\umb\\.specweave\\increments\\0001-a\\reports");
    expect(htmlFileLinkScope("C:\\me\\page.html")).toBe("C:\\me");
  });
});

describe("isInsideHtmlFileLinkScope", () => {
  it("is true only below the scope", () => {
    expect(isInsideHtmlFileLinkScope(`${reports}/out/a.mp4`, reports)).toBe(true);
    expect(isInsideHtmlFileLinkScope(reports, reports)).toBe(false);
    expect(isInsideHtmlFileLinkScope(`${reports}-evil/a.mp4`, reports)).toBe(false);
    expect(isInsideHtmlFileLinkScope("C:\\A\\b\\x.png", "c:\\a")).toBe(true);
  });
});

describe("resolveHtmlFileLink", () => {
  it("opens the gallery's sibling links inside its reports tree", () => {
    expect(resolveHtmlFileLink("../scripts/b1a/edl.json", gallery)).toEqual({
      kind: "file",
      path: `${reports}/scripts/b1a/edl.json`,
    });
    expect(resolveHtmlFileLink("./../posts/b1/posts.md?x=1#top", gallery)).toEqual({
      kind: "file",
      path: `${reports}/posts/b1/posts.md`,
    });
    expect(resolveHtmlFileLink("posters/a%20b.jpg", gallery)).toEqual({
      kind: "file",
      path: `${reports}/gallery/posters/a b.jpg`,
    });
    expect(resolveHtmlFileLink(`${reports}/out/b1a/b1a_9x16.mp4`, gallery)).toEqual({
      kind: "file",
      path: `${reports}/out/b1a/b1a_9x16.mp4`,
    });
    expect(resolveHtmlFileLink(`file://${reports}/report.md`, gallery)).toEqual({
      kind: "file",
      path: `${reports}/report.md`,
    });
  });

  it("names a link that climbs out of the scope as outside", () => {
    expect(resolveHtmlFileLink("../../spec.md", gallery)).toEqual({
      kind: "outside",
      path: "/Users/me/umb/.specweave/increments/1581-video-factory/spec.md",
    });
    expect(resolveHtmlFileLink("/etc/passwd", gallery)).toEqual({
      kind: "outside",
      path: "/etc/passwd",
    });
    expect(resolveHtmlFileLink("../thumb.jpg", loose)).toEqual({
      kind: "outside",
      path: "/Users/me/Movies/thumb.jpg",
    });
  });

  it("refuses links that are not local files", () => {
    for (const href of [
      "",
      "#top",
      "https://example.com/a",
      "mailto:a@example.com",
      "javascript:alert(1)",
      "//cdn.example.com/a.png",
      "file://server/share/a.png",
      "~/secret.md",
      "%7E/secret.md",
      "a%00b.md",
      "../../../../../../../../../x",
      "%E0%A4%A",
    ]) {
      expect(resolveHtmlFileLink(href, gallery), href).toEqual({ kind: "invalid" });
    }
  });

  it("resolves Windows links on a Windows page", () => {
    const page = "C:\\umb\\.specweave\\increments\\0001-a\\reports\\gallery\\index.html";
    expect(resolveHtmlFileLink("../out/a.mp4", page)).toEqual({
      kind: "file",
      path: "C:\\umb\\.specweave\\increments\\0001-a\\reports\\out\\a.mp4",
    });
    expect(resolveHtmlFileLink("file:///C:/umb/x.md", page)).toEqual({
      kind: "outside",
      path: "C:\\umb\\x.md",
    });
    expect(resolveHtmlFileLink("\\\\server\\share\\a.md", page)).toEqual({ kind: "invalid" });
  });
});

describe("readHtmlFileLinkRequest", () => {
  it("reads only the link script's shape", () => {
    const ok = {
      jsonrpc: "2.0",
      id: "studio-file-link-1",
      method: "specwithcode/open-file-link",
      params: { href: "../a.md" },
    };
    expect(readHtmlFileLinkRequest(ok)).toEqual({ id: "studio-file-link-1", href: "../a.md" });
    expect(readHtmlFileLinkRequest({ ...ok, id: 1 })).toBeUndefined();
    expect(readHtmlFileLinkRequest({ ...ok, method: "ui/open-link" })).toBeUndefined();
    expect(readHtmlFileLinkRequest({ ...ok, params: { href: "" } })).toBeUndefined();
    expect(readHtmlFileLinkRequest({ ...ok, params: { href: "x".repeat(4097) } })).toBeUndefined();
    expect(readHtmlFileLinkRequest(null)).toBeUndefined();
  });
});
