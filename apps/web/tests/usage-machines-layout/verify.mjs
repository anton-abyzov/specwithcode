// Headless checks of Usage > Machines on invented data (increment 1938). Run after building:
//   node node_modules/vite-plus/bin/vp build --config apps/web/tests/usage-machines-layout/vite.config.ts
//   node apps/web/tests/usage-machines-layout/verify.mjs /absolute/owned/report-dir
// Checks ten scenes (loaded, first visit, warm first visit, partial, refreshing, settling one machine at a time,
// every machine failed) at three widths and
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

const SCENES = [
  "loaded",
  "pending",
  "warm-pending",
  "partial",
  "refreshing",
  "settling",
  "failed",
  "failed-warm",
  "retry-warm",
  "needs-update",
];
const problems = [];
for (const scene of SCENES) {
  if (only && scene !== only) continue;
  for (const theme of ["light", "dark"]) {
    for (const width of [360, 768, 1280]) {
      for (const size of [100, 200]) {
        if (
          theme === "dark" &&
          !((width === 1280 && size === 100) || (width === 360 && size === 200))
        )
          continue;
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
        if (scene === "settling") {
          // Midway, some machines have answered and the rest still read.
          await page
            .locator("[data-use='reading']")
            .first()
            .waitFor({ timeout: 10_000 })
            .catch(() => {});
          await page.screenshot({
            path: NodePath.join(output, `${scene}-midway-${theme}-${width}-${size}.png`),
            fullPage: true,
          });
          const midway = await page.locator("[data-use='reading']").count();
          if (midway === 0)
            problems.push(`${scene} ${theme} ${width}px ${size}%: no row reads midway`);
          await page.waitForFunction(
            () =>
              !document.querySelector(
                "[data-use='reading'], [data-machines-skeleton], [data-machines-updating]",
              ),
            null,
            { timeout: 10_000 },
          );
          await page.waitForTimeout(150);
        }
        const tag = `${scene} ${theme} ${width}px ${size}%`;
        for (const p of await page.evaluate(layoutProblems)) problems.push(`${tag}: ${p}`);
        const text = await page.evaluate(
          () => document.querySelector("[data-fixture-ready]").innerText,
        );
        const has = (pattern) => pattern.test(text);
        // Loading and failure never read as no use.
        // A machine that already answered may say "No use"; one still reading may not. The
        // refresh and settled scenes have answers on every row that says it.
        if (["pending", "warm-pending", "partial", "failed", "retry-warm"].includes(scene)) {
          if (has(/no use in this period/i))
            problems.push(`${tag}: says "No use in this period" before every machine answered`);
          if (has(/No subscription use recorded/))
            problems.push(`${tag}: says no use was recorded while machines are reading or failed`);
        }
        if (scene === "pending" || scene === "warm-pending") {
          if ((await page.locator("[data-machines-skeleton]").count()) === 0)
            problems.push(`${tag}: the first load shows no skeleton`);
          if ((await page.locator("[aria-busy='true']").count()) === 0)
            problems.push(`${tag}: the first load is not marked busy`);
        }
        if (scene === "refreshing" || scene === "partial") {
          const status = await page.locator("[role='status']").allInnerTexts();
          if (!status.some((line) => /Updating: \d+ of \d+ machines answered/.test(line)))
            problems.push(`${tag}: a refresh does not say how many machines answered`);
          if ((await page.locator("[data-machines-skeleton]").count()) > 0)
            problems.push(`${tag}: a refresh hides the loaded view behind a skeleton`);
        }
        if (scene === "refreshing") {
          if ((await page.locator("[data-use='some']").count()) === 0)
            problems.push(`${tag}: a refresh drops the use already shown`);
        }
        if (scene === "settling" && has(/Reading…|Updating/))
          problems.push(`${tag}: still says reading after every machine answered`);
        if (scene === "loaded" || scene === "settling") {
          // Each machine's account rows add up to its report, straight from the cells.
          const sums = await page.evaluate(() => {
            const shown = {};
            for (const row of document.querySelectorAll("[data-machine-row]")) {
              const use = row.querySelector("[data-use-tokens]");
              if (!use) continue;
              const id = row.getAttribute("data-machine-row");
              shown[id] = (shown[id] ?? 0) + Number(use.getAttribute("data-use-tokens"));
            }
            return { shown, held: window.heldTokens };
          });
          for (const [id, held] of Object.entries(sums.held))
            if (Math.abs((sums.shown[id] ?? 0) - held) > 0.5)
              problems.push(
                `${tag}: ${id} rows sum to ${sums.shown[id] ?? 0} tokens, report holds ${held}`,
              );
        }
        if (scene === "partial" || scene === "retry-warm") {
          // The status line is always mounted; it must say something while machines read.
          const status = (await page.locator("[role='status']").allInnerTexts()).join(" ").trim();
          if (!status) problems.push(`${tag}: nothing tells assistive tech the view is loading`);
          if (/\bno report\b/i.test(text))
            problems.push(`${tag}: a machine still reading says "no report"`);
        }
        if (scene === "retry-warm" && !has(/Reading…, showing its last report/))
          problems.push(`${tag}: a machine reading again over its kept report does not say so`);
        // A machine with no report shows no amount and no share, in the cards.
        const unknownRows = await page.evaluate(() =>
          [...document.querySelectorAll(".usage-share-machine")]
            .map((row) => row.innerText)
            .filter((line) => /Use not known/.test(line) && /\$|%/.test(line)),
        );
        for (const line of unknownRows)
          problems.push(
            `${tag}: a machine with no report shows an amount: ${line.replace(/\s+/g, " ")}`,
          );
        if (has(/No use in this period[\s\S]{0,80}no price/i))
          problems.push(`${tag}: use with no price is called no use`);
        if (scene === "failed-warm") {
          if ((await page.locator("[data-machines-some-failed]").count()) === 0)
            problems.push(`${tag}: reads that failed behind kept reports are not named`);
          if ((await page.getByRole("button", { name: "Try again" }).count()) === 0)
            problems.push(`${tag}: reads that failed behind kept reports offer no retry`);
        }
        if (scene === "needs-update") {
          // DeepSeek is held by Studio Mac (no report) and Office iMac (no use): its use is not known.
          const idle = await page.locator("[data-share-idle]").allInnerTexts();
          if (idle.some((line) => /DeepSeek/.test(line)))
            problems.push(`${tag}: an account held by a machine with no report is called idle`);
        }
        if (["loaded", "refreshing", "needs-update"].includes(scene)) {
          // Each subscription's machine shares and the estimate make up the whole bar.
          const sums = await page.evaluate(() =>
            [...document.querySelectorAll("[data-share-bar]")].map((bar) =>
              [...bar.querySelectorAll("[data-share]")].reduce(
                (sum, part) => sum + Number(part.getAttribute("data-share")),
                0,
              ),
            ),
          );
          if (sums.length === 0) problems.push(`${tag}: no subscription bar to check`);
          for (const sum of sums)
            if (Math.abs(sum - 1) > 1e-6) problems.push(`${tag}: a bar's shares sum to ${sum}`);
        }
        if (scene === "failed") {
          if (!has(/could not|couldn['’]t/i))
            problems.push(`${tag}: a failed read is not named as a failure`);
          const retry = page.getByRole("button", { name: "Try again" });
          if ((await retry.count()) === 0) problems.push(`${tag}: a failed read offers no retry`);
          else if (width === 1280 && size === 100 && theme === "light") {
            await retry.click();
            const retries = await page.locator("[data-fixture-ready]").getAttribute("data-retries");
            if (retries !== "1") problems.push(`${tag}: Try again does not read again`);
          }
        }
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
        if (["loaded", "partial", "refreshing", "needs-update"].includes(scene)) {
          // The table view: grouped by subscription, each group naming its unit.
          await page
            .getByRole("radio", { name: "Table" })
            .or(page.getByRole("button", { name: "Table" }))
            .first()
            .click();
          await page.waitForTimeout(200);
          for (const p of await page.evaluate(layoutProblems)) problems.push(`${tag} table: ${p}`);
          const groups = await page.locator("[data-share-table-group]").allInnerTexts();
          if (groups.length === 0)
            problems.push(`${tag} table: rows are not grouped by subscription`);
          for (const group of groups)
            if (!/API-equivalent cost|tokens|requests/.test(group))
              problems.push(`${tag} table: "${group.trim()}" names no unit`);
          // A machine with no report shows why, never $0.00 or 0%.
          for (const row of await page.locator("[data-use-known='no']").allInnerTexts())
            if (/\$|%/.test(row) || !/Not known/.test(row))
              problems.push(
                `${tag} table: a machine with no report reads "${row.replace(/\s+/g, " ")}"`,
              );
          if (
            scene === "needs-update" &&
            (await page.locator("[data-use-known='no']").count()) === 0
          )
            problems.push(`${tag} table: the machine that cannot report is not marked unknown`);
          await page.screenshot({
            path: NodePath.join(output, `${scene}-table-${theme}-${width}-${size}.png`),
            fullPage: true,
          });
          // Back to the charts, so the scene's own screenshot shows them.
          await page
            .getByRole("radio", { name: "Charts" })
            .or(page.getByRole("button", { name: "Charts" }))
            .first()
            .click();
          await page.waitForTimeout(200);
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
// Skeletons pulse only when motion is welcome.
for (const reducedMotion of ["reduce", "no-preference"]) {
  if (only && only !== "pending") break;
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion });
  await page.goto(`${origin}/?scene=pending&theme=light`);
  await page.locator("[data-fixture-ready]").waitFor({ timeout: 15_000 });
  if ((await page.locator("[data-machines-skeleton]").count()) === 0) {
    problems.push(`pending ${reducedMotion}: no skeleton to check for motion`);
    await page.close();
    continue;
  }
  const animated = await page.evaluate(() =>
    [...document.querySelectorAll("[data-machines-skeleton] *")].some(
      (element) => getComputedStyle(element).animationName !== "none",
    ),
  );
  if (animated !== (reducedMotion === "no-preference"))
    problems.push(
      `pending ${reducedMotion}: skeletons ${animated ? "move" : "stay still"} when motion is ${reducedMotion}`,
    );
  await page.close();
}
await browser.close();
server.close();
await NodeFSP.writeFile(NodePath.join(output, "problems.txt"), problems.join("\n") + "\n");
if (problems.length) {
  console.error(`${problems.length} problems; first 30:\n` + problems.slice(0, 30).join("\n"));
  process.exit(1);
}
console.log(`ok: screenshots in ${output}`);
