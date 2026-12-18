import { expect, it } from "@effect/vitest";
import {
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
  expect(entryHeaders(view, bundleType("a.html", true, "view"))).toEqual({
    ...base,
    "content-type": "text/html; charset=utf-8",
    "content-security-policy": `sandbox allow-scripts; default-src 'none'; script-src ${f} 'unsafe-inline'; style-src ${f} 'unsafe-inline'; img-src ${f} data: blob:; media-src ${f} data: blob:; font-src ${f} data: blob:; connect-src ${f}; form-action 'none'; base-uri 'none'; frame-src 'none'; worker-src 'none'; object-src 'none'; frame-ancestors 'self'`,
  });
  expect(entryHeaders(view, bundleType("a.svg", true, "view"))).toEqual({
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
  expect(html.match(/<h2>a&amp;b\/<\/h2>/g)).toHaveLength(1);
  expect(html).toContain(`href="${wrapper}/?open=a%26b/100%25%20%23&#39;.html"`);
  expect(html).toContain(`src="${files}/f/a%26b/100%25%20%23&#39;.html"`);
  expect(html.match(/unlock/g)).toHaveLength(1);
  expect(html).toContain("not shown on a view link");
  expect(html).not.toContain("<script");
  expect(html).toContain('sandbox="allow-scripts"');
});
it("streams 20,000 entries by folder", () => {
  const rows = Array.from({ length: 20000 }, (_, i) => ({ path: (i % 500) + "/" + i + ".html" }));
  const start = performance.now();
  let count = 0;
  for (const row of wrapperDocument(view, "Large", rows.sort(byFolder), "0/0.html"))
    if (row.startsWith("<li>")) count++;
  const ms = performance.now() - start;
  console.info("20,000 wrapper entries (ms)", ms);
  expect(count).toBe(20000);
  expect(ms).toBeLessThan(3000);
});
it("checks destinations for every type", () => {
  expect(entryDestination("document")).toBe(302);
  for (const dest of [undefined, "", "worker", "sharedworker", "serviceworker", "object", "embed"])
    expect(entryDestination(dest)).toBe(403);
  for (const dest of ["iframe", "image", "audio", "video", "font", "style", "script", "empty"])
    expect(entryDestination(dest)).toBe(200);
});
