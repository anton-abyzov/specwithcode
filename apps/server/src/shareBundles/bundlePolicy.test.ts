import { expect, it } from "@effect/vitest";
import {
  attachment,
  byFolder,
  entryDestination,
  entryHeaders,
  wrapperHeaders,
  wrapperDocument,
  type Viewing,
} from "./bundlePolicy.ts";
import { bundleType } from "./bundleTypes.ts";

const wrapper = "https://example.org/s/token";
const files = wrapper + "/u/unlock";
const view: Viewing = { wrapper, files, origin: "own", runScripts: false, permission: "view" };
const common = {
  "cache-control": "private, no-store, no-transform",
  "x-robots-tag": "noindex, nofollow",
  vary: "Sec-Fetch-Dest",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
  "x-content-type-options": "nosniff",
  "x-dns-prefetch-control": "off",
  "referrer-policy": "no-referrer",
};
it("pins every source to the unlocked folder and grants null CORS only on entries", () => {
  const f = files + "/f/";
  expect(wrapperHeaders(view)).toEqual({
    ...common,
    "content-type": "text/html; charset=utf-8",
    "content-security-policy": `default-src 'none'; style-src 'unsafe-inline'; frame-src ${f}; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
  });
  const base = {
    ...common,
    "access-control-allow-origin": "null",
    "content-disposition": "inline",
  };
  expect(entryHeaders(view, bundleType("a.html", true, "view"), "a.html")).toEqual({
    ...base,
    "content-type": "text/html; charset=utf-8",
    "content-security-policy": `sandbox allow-scripts; default-src 'none'; script-src ${f} 'unsafe-inline'; style-src ${f} 'unsafe-inline'; img-src ${f} data: blob:; media-src ${f} data: blob:; font-src ${f} data: blob:; connect-src ${f}; form-action 'none'; base-uri 'none'; frame-src 'none'; worker-src 'none'; object-src 'none'; frame-ancestors 'self'`,
  });
  expect(entryHeaders(view, bundleType("a.svg", true, "view"), "a.svg")).toEqual({
    ...base,
    "content-type": "image/svg+xml",
    "content-security-policy":
      "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
  });
});
it("keeps unlock out of links and escapes titles, groups and paths", () => {
  const path = "a&b/100% #'.html";
  const rows = [{ path }, { path: "q.bin" }, { path: "a&b/second.htm" }].sort(byFolder);
  const html = [...wrapperDocument(view, "<script>'&\"", rows, path)].join("");
  expect(html).toContain("&lt;script&gt;&#39;&amp;&quot;");
  expect(html.split("<h2><bdi>a&amp;b/</bdi></h2>")).toHaveLength(2);
  expect(html).toContain(`href="${wrapper}/?open=a%26b/100%25%20%23&#39;.html"`);
  expect(html).toContain(`src="${files}/f/a%26b/100%25%20%23&#39;.html"`);
  expect(html.match(/unlock/g)).toHaveLength(1);
  expect(html).toContain("not shown on a view link");
  expect(html).not.toContain("<script");
});
it("keeps narrow navigation scrollable above a shrinkable preview without scripts or external styles", () => {
  const path = "a".repeat(120) + "/" + "b".repeat(120) + ".html";
  const html = [...wrapperDocument(view, "Workshop", [{ path }], path)].join("");
  const css = html.match(/<style>([\s\S]+?)<\/style>/)?.[1]?.replace(/\s+/g, "");
  expect(css).toMatch(/nav\{[^}]*overflow:auto[^}]*overflow-wrap:anywhere/);
  expect(css).toMatch(/iframe\{[^}]*min-width:0[^}]*min-height:0/);
  expect(css).toMatch(
    /@media\(max-width:640px\)\{body\{grid-template-columns:minmax\(0,1fr\);grid-template-rows:min\(36vh,14rem\)minmax\(0,1fr\)/,
  );
  expect(css).toMatch(/a:focus-visible\{[^}]*outline:2px/);
  expect(html).not.toMatch(/<script|<link|@import|url\(/i);
  expect(html).toContain(`href="${wrapper}/?open=${path}"`);
});
it("streams 20,000 entries by folder", () => {
  const rows = Array.from({ length: 20000 }, (_, i) => ({ path: (i % 500) + "/" + i + ".html" }));
  let count = 0;
  for (const row of wrapperDocument(view, "Large", rows.sort(byFolder), "0/0.html"))
    if (row.startsWith("<li>")) count++;
  expect(count).toBe(20000);
});
it("checks destinations for every type", () => {
  expect(entryDestination("document")).toBe(302);
  for (const dest of [undefined, "", "worker", "sharedworker", "serviceworker", "object", "embed"])
    expect(entryDestination(dest)).toBe(403);
  for (const dest of ["iframe", "image", "audio", "video", "font", "style", "script", "empty"])
    expect(entryDestination(dest)).toBe(200);
});
it("isolates bidi titles, folders and both linked and unavailable names", () => {
  const path = "dir\u202e/summary\u202e.html";
  const html = [
    ...wrapperDocument(
      view,
      "title\u202e\u061c",
      [{ path }, { path: "dir\u202e/invoice\u202efdp.bin" }],
      path,
    ),
  ].join("");
  expect(html).not.toContain("\u202e");
  expect(html).toContain("dir%E2%80%AE/summary%E2%80%AE.html");
  for (const label of [
    "title[U+202E][U+061C]",
    "dir[U+202E]/",
    "summary[U+202E].html",
    "invoice[U+202E]fdp.bin",
  ])
    expect(html).toContain("<bdi>" + label + "</bdi>");
});
it("encodes only the leaf and keeps quotes and controls out of attachment fields", () => {
  expect(attachment("dir/é\"\r\n'.bin")).toBe(
    `attachment; filename="____'.bin"; filename*=UTF-8''%C3%A9%22%0D%0A%27.bin`,
  );
});
it("pins the app wrapper and each script mode to the app ancestors", () => {
  const app = { ...view, files: wrapper, appAncestors: "'self' studio://app studio-dev://app" };
  const f = wrapper + "/f/";
  expect(wrapperHeaders(app)).toEqual({
    ...common,
    "content-type": "text/html; charset=utf-8",
    "content-security-policy": `default-src 'none'; style-src 'unsafe-inline'; frame-src ${f}; frame-ancestors 'self' studio://app studio-dev://app; base-uri 'none'; form-action 'none'`,
  });
  const on = `sandbox allow-scripts; default-src 'none'; script-src ${f} 'unsafe-inline'; style-src ${f} 'unsafe-inline'; img-src ${f} data: blob:; media-src ${f} data: blob:; font-src ${f} data: blob:; connect-src ${f}; form-action 'none'; base-uri 'none'; frame-src 'none'; worker-src 'none'; object-src 'none'; frame-ancestors 'self' studio://app studio-dev://app`;
  const off = `sandbox; default-src 'none'; script-src 'none'; style-src ${f} 'unsafe-inline'; img-src ${f} data: blob:; media-src ${f} data: blob:; font-src ${f} data: blob:; connect-src ${f}; form-action 'none'; base-uri 'none'; frame-src 'none'; worker-src 'none'; object-src 'none'; frame-ancestors 'self' studio://app studio-dev://app`;
  for (const [origin, runScripts, csp] of [
    ["received", false, off],
    ["received", true, on],
    ["own", false, on],
  ] as const) {
    expect(
      entryHeaders(
        { ...app, origin, runScripts },
        bundleType("a.html", runScripts, "view"),
        "a.html",
      ),
    ).toEqual({
      ...common,
      "access-control-allow-origin": "null",
      "content-type": "text/html; charset=utf-8",
      "content-disposition": "inline",
      "content-security-policy": csp,
    });
  }
});

it("keeps the iframe free of a persistent sandbox for relative PDF navigation", () => {
  for (const [open, runScripts] of [
    ["lesson1.pdf", false],
    ["index.html", false],
    ["index.html", true],
    ["file.bin", false],
  ] as const) {
    const html = [
      ...wrapperDocument(
        { ...view, origin: "received", permission: "copy", runScripts },
        "Title",
        [{ path: open }],
        open,
      ),
    ].join("");
    expect(html).not.toContain("sandbox=");
  }
});
