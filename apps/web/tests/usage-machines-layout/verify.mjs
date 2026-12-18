// Headless checks of Usage > Machines on invented data (increment 1938). Run after building:
//   node node_modules/vite-plus/bin/vp build --config apps/web/tests/usage-machines-layout/vite.config.ts
//   node apps/web/tests/usage-machines-layout/verify.mjs /absolute/owned/report-dir
// Checks four scenes (loaded, first load, partial, every machine failed) at three widths and
// two text sizes: nothing is cut off, split mid-word, wider than the page or drawn over
// other text; loading never reads as "no use"; identities stay distinct; cost says it is an
// equivalent. Writes screenshots and problems.txt, and exits non-zero on a miss.
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const { chromium } = process.env.STUDIO_PLAYWRIGHT_MODULE
  ? await import(NodeURL.pathToFileURL(process.env.STUDIO_PLAYWRIGHT_MODULE).href)
  : NodeModule.createRequire(NodePath.resolve("apps/server/package.json"))("playwright-core");
const site = NodePath.resolve(".artifacts/usage-machines-layout/site");
const output = NodePath.resolve(process.argv[2] ?? ".artifacts/usage-machines-layout/evidence");
const only = process.argv[3] ?? null; // optional scene filter
await NodeFSP.mkdir(output, { recursive: true });
const MIME = { ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2" };
const server = NodeHttp.createServer(async (req, res) => {
  try {
    const pathname = new URL(req.url, "http://localhost").pathname;
    const file = NodePath.resolve(site, `.${pathname === "/" ? "/index.html" : pathname}`);
    if (!file.startsWith(site + NodePath.sep)) return void res.writeHead(403).end();
    const body = await NodeFSP.readFile(file);
    res.writeHead(200, { "Content-Type": MIME[NodePath.extname(file)] ?? "text/html" }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const origin = `http://127.0.0.1:${server.address().port}`;
const executablePath = process.env.STUDIO_TEST_CHROMIUM ?? process.env.STUDIO_CHROME;
const browser = await chromium.launch({
  headless: true,
  ...(executablePath ? { executablePath } : {}),
});

/** Runs in the page: layout problems, in words. */
function layoutProblems() {
  const out = [];
  const root = document.querySelector("[data-fixture-ready]");
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return (
      r.width > 1 &&
      r.height > 1 &&
      s.visibility !== "hidden" &&
      s.display !== "none" &&
      s.opacity !== "0"
    );
  };
  const textLeaves = [...root.querySelectorAll("*")].filter(
    (el) =>
      visible(el) &&
      !el.closest(".sr-only,[aria-hidden='true']") &&
      [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()),
  );
  const name = (el) => (el.textContent || el.tagName).trim().replace(/\s+/g, " ").slice(0, 48);
  if (document.documentElement.scrollWidth > window.innerWidth + 1)
    out.push(
      `page is ${document.documentElement.scrollWidth}px wide in a ${window.innerWidth}px window`,
    );
  for (const el of textLeaves) {
    const s = getComputedStyle(el);
    if (s.textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth + 1)
      out.push(`"${name(el)}" is cut off`);
    if (
      s.overflow === "hidden" &&
      s.textOverflow !== "ellipsis" &&
      el.scrollWidth > el.clientWidth + 2 &&
      s.whiteSpace === "nowrap"
    )
      out.push(`"${name(el)}" is clipped`);
    for (const node of el.childNodes) {
      if (node.nodeType !== 3) continue;
      for (const match of node.textContent.matchAll(/\S+/g)) {
        if (/[@\-/·•]/.test(match[0])) continue;
        const range = document.createRange();
        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        const tops = new Set([...range.getClientRects()].map((rect) => Math.round(rect.top)));
        if (tops.size > 1) out.push(`"${match[0]}" is split over two lines`);
      }
    }
  }
  // Text drawn over other text.
  const boxes = textLeaves.map((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return { el, rects: [...range.getClientRects()].filter((r) => r.width > 1 && r.height > 1) };
  });
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i],
        b = boxes[j];
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      const hit = a.rects.some((p) =>
        b.rects.some(
          (q) =>
            Math.min(p.right, q.right) - Math.max(p.left, q.left) > 2 &&
            Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 2,
        ),
      );
      if (hit) out.push(`"${name(a.el)}" overlaps "${name(b.el)}"`);
    }
  return [...new Set(out)];
}

const SCENES = ["loaded", "pending", "partial", "failed"];
const problems = [];
for (const scene of SCENES) {
  if (only && scene !== only) continue;
  for (const theme of ["light", "dark"]) {
    for (const width of [360, 768, 1280]) {
      for (const size of [100, 200]) {
        if (theme === "dark" && (width !== 1280 || size !== 100)) continue;
        const page = await browser.newPage({
          viewport: { width, height: 900 },
          deviceScaleFactor: 2,
          reducedMotion: "reduce",
        });
        const errors = [];
        page.on("pageerror", (error) => errors.push(String(error)));
        await page.goto(`${origin}/?scene=${scene}&theme=${theme}`);
        await page.locator("[data-fixture-ready]").waitFor({ timeout: 15_000 });
        await page.evaluate((pct) => (document.documentElement.style.fontSize = `${pct}%`), size);
        await page.waitForTimeout(250);
        const tag = `${scene} ${theme} ${width}px ${size}%`;
        for (const p of await page.evaluate(layoutProblems)) problems.push(`${tag}: ${p}`);
        const text = await page.evaluate(
          () => document.querySelector("[data-fixture-ready]").innerText,
        );
        const has = (pattern) => pattern.test(text);
        // Loading and failure never read as no use.
        if (scene !== "loaded") {
          if (has(/No use in this period/))
            problems.push(`${tag}: says "No use in this period" before every machine answered`);
          if (has(/No subscription use recorded/))
            problems.push(`${tag}: says no use was recorded while machines are reading or failed`);
        }
        if (scene === "pending" || scene === "partial") {
          const busy = await page.locator("[aria-busy='true'], [role='status']").count();
          if (busy === 0) problems.push(`${tag}: nothing tells assistive tech the view is loading`);
          if (/\bno report\b/i.test(text))
            problems.push(`${tag}: a machine still reading says "no report"`);
        }
        if (scene === "failed" && !has(/could not|couldn['’]t/i))
          problems.push(`${tag}: a failed read is not named as a failure`);
        if (scene === "loaded") {
          if (!has(/#1/) || !has(/#2/))
            problems.push(`${tag}: two accounts that mask alike are not told apart`);
          if (!has(/API-equivalent/i))
            problems.push(`${tag}: cost is not named as an API-equivalent`);
          for (const expected of [
            "Travel Laptop With A Very Long Machine Name",
            "Grok Build Agent With An Unusually Long Registry Name",
            "ChatGPT Pro 500 Subscription",
          ])
            if (!text.includes(expected)) problems.push(`${tag}: "${expected}" is not shown whole`);
        }
        if (errors.length) problems.push(`${tag}: ${errors.join("; ")}`);
        await page.screenshot({
          path: NodePath.join(output, `${scene}-${theme}-${width}-${size}.png`),
          fullPage: true,
        });
        await page.close();
      }
    }
  }
}
await browser.close();
server.close();
await NodeFSP.writeFile(NodePath.join(output, "problems.txt"), problems.join("\n") + "\n");
if (problems.length) {
  console.error(`${problems.length} problems; first 30:\n` + problems.slice(0, 30).join("\n"));
  process.exit(1);
}
console.log(`ok: screenshots in ${output}`);
