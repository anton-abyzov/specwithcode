import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeAssert from "node:assert/strict";
import { JSDOM } from "jsdom";

// URL resolution silently clamps excess parent segments at the origin root.
export function staysInside(name, raw) {
  const path = decodeURIComponent(raw.trim().split(/[?#]/, 1)[0]).replaceAll("\\", "/");
  if (path.startsWith("/")) return false;
  let depth = name.split("/").length - 1;
  for (const part of path.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (--depth < 0) return false;
    } else depth++;
  }
  return true;
}

// No scripts or subresource loads. Resolve against a synthetic origin so that
// URL queries and fragments never accidentally become part of a disk path.
export async function checkLinks(root, entries) {
  const paths = new Set(entries.map((e) => e.path)),
    pages = new Map(),
    broken = [];
  let links = 0,
    chapters = 0;
  for (const name of paths)
    if (name.endsWith(".html")) {
      const html = await NodeFSP.readFile(NodePath.join(root, name), "utf8");
      pages.set(
        name,
        new JSDOM(html, {
          url: "https://fixture.invalid/" + name.split("/").map(encodeURIComponent).join("/"),
        }).window.document,
      );
    }
  for (const [name, page] of pages) {
    for (const node of page.querySelectorAll("[href],[src]")) {
      const raw = node.getAttribute("href") ?? node.getAttribute("src");
      if (/^data:/i.test(raw.trimStart())) continue;
      NodeAssert.ok(
        staysInside(name, raw),
        name + " needs a relative path inside the course: " + raw,
      );
      const url = new URL(raw, page.URL);
      links++;
      const path = decodeURIComponent(url.pathname.slice(1));
      const anchor = decodeURIComponent(url.hash.slice(1));
      if (
        url.origin !== page.location.origin ||
        !paths.has(path) ||
        (anchor && !pages.get(path)?.getElementById(anchor))
      )
        broken.push({ name, raw });
      if (url.searchParams.has("chapter") && anchor) chapters++;
    }
  }
  NodeAssert.deepEqual(broken, []);
  return { pages: pages.size, links, chapters, broken: broken.length };
}
