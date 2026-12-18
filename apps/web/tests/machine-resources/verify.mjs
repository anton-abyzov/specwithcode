// Headless screenshots of the machine resource pill, its pinned popover and the Overview
// leaderboard (1904). Run after building:
//   node node_modules/vite-plus/bin/vp build --config apps/web/tests/machine-resources/vite.config.ts
//   node apps/web/tests/machine-resources/verify.mjs /absolute/owned/report-dir
// Set STUDIO_TEST_CHROMIUM (or STUDIO_CHROME) to a headless Chromium. Exits non-zero
// when a scene misses an expected text or throws.
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";

const { chromium } = NodeModule.createRequire(NodePath.resolve("apps/server/package.json"))(
  "playwright-core",
);
const site = NodePath.resolve(".artifacts/machine-resources/site");
const output = NodePath.resolve(process.argv[2] ?? ".artifacts/machine-resources/evidence");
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

const POPOVER_TEXT = [
  "Work Mac · 18 cores · 128 GB RAM",
  "System RAM 29.8 of 128 GB",
  "16.5 of 18 cores",
  "physical footprint",
  "Hidden preview tab still drawing",
  "Open thread",
  "Open leaderboard",
  "Disk space 373 GB free of 1.81 TB",
  "By project",
  "3 threads · 2 working · 31 processes",
  "Persi itself: 0.20 cores · 4.0 GB RAM",
];
const failures = [];
try {
  for (const theme of ["light", "dark"]) {
    for (const width of [1280, 390]) {
      const page = await browser.newPage({
        viewport: { width, height: 620 },
        deviceScaleFactor: 2,
      });
      page.on("pageerror", (error) => failures.push(`${theme}-${width}: ${error.message}`));
      await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
      await page.goto(`${origin}/?state=hot&theme=${theme}`);
      const pill = page.locator("button.mr-pill");
      await pill.waitFor();
      const label = await pill.getAttribute("aria-label");
      if (!label?.includes("12.4 of 18 cores"))
        failures.push(`${theme}-${width}: pill label ${label}`);
      // A click pins the popover; it stays open after the pointer leaves.
      await pill.click();
      await page.mouse.move(5, 600);
      const popup = page.locator('[data-slot="popover-popup"]');
      await popup.waitFor();
      await page.waitForTimeout(400);
      const text = await popup.innerText();
      for (const expected of POPOVER_TEXT) {
        if (!text.includes(expected)) failures.push(`${theme}-${width}: missing "${expected}"`);
      }
      if (/spec\s*with\s*code/i.test(text)) failures.push(`${theme}-${width}: old product name`);
      // The text check cannot see clipping: the footer link must sit inside the window.
      const link = await popup.getByRole("button", { name: "Open leaderboard" }).boundingBox();
      if (!link || link.y + link.height > 620 || link.x + link.width > width)
        failures.push(`${theme}-${width}: "Open leaderboard" is outside the window`);
      await page.screenshot({ path: NodePath.join(output, `pill-${theme}-${width}.png`) });
      await page.close();
    }
  }
  // Hover opens it, a click pins it past the pointer leaving, Escape closes it; the keyboard
  // opens it with Enter.
  {
    const page = await browser.newPage({ viewport: { width: 1280, height: 620 } });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`${origin}/?state=hot&theme=light`);
    const pill = page.locator("button.mr-pill");
    const popup = page.locator('[data-slot="popover-popup"]');
    await pill.hover();
    await popup.waitFor({ state: "visible" });
    await pill.click();
    await page.mouse.move(5, 600);
    await page.waitForTimeout(600);
    if (!(await popup.isVisible())) failures.push("hover then click: did not stay pinned");
    await page.keyboard.press("Escape");
    await popup.waitFor({ state: "hidden" });
    await pill.focus();
    await page.keyboard.press("Enter");
    await popup.waitFor({ state: "visible" });
    await page.keyboard.press("Escape");
    await popup.waitFor({ state: "hidden" });
    await page.mouse.move(5, 600);
    await pill.hover();
    await popup.waitFor({ state: "visible" });
    await page.mouse.move(5, 600);
    await popup.waitFor({ state: "hidden" });
    await page.close();
  }
  // Rows open onto their processes with the keyboard, stay open across closing the popover,
  // and "Open thread" stays a separate control.
  for (const width of [1280, 390]) {
    const page = await browser.newPage({
      viewport: { width, height: 760 },
      deviceScaleFactor: 2,
    });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`${origin}/?state=hot&theme=light`);
    const pill = page.locator("button.mr-pill");
    const popup = page.locator('[data-slot="popover-popup"]');
    await pill.click();
    await popup.waitFor();
    const toggle = popup.getByRole("button", {
      name: "Character demo with WebGL: show processes",
    });
    await toggle.focus();
    await page.keyboard.press("Enter");
    await popup.locator(".mr-procs").first().waitFor();
    const focused = await page.evaluate(() =>
      document.activeElement?.getAttribute("aria-expanded"),
    );
    if (focused !== "true") failures.push(`rows-${width}: focus left the row after opening it`);
    let text = await popup.innerText();
    for (const expected of [
      "The agent is idle. Processes it started are still running.",
      "Preview tab: Lighthouse Run",
      "12.4 cores",
      "Show 1 more",
      "and 6 smaller, counted in the total",
    ]) {
      if (!text.includes(expected)) failures.push(`rows-${width}: missing "${expected}"`);
    }
    if ((await popup.getByRole("button", { name: "Open thread" }).count()) < 1)
      failures.push(`rows-${width}: "Open thread" is gone`);
    const overflow = await popup.evaluate((el) => el.scrollWidth - el.clientWidth);
    if (overflow > 1) failures.push(`rows-${width}: the popover scrolls sideways by ${overflow}px`);
    await page.screenshot({ path: NodePath.join(output, `pill-rows-open-${width}.png`) });
    await popup.getByRole("button", { name: "Show 1 more" }).click();
    text = await popup.innerText();
    if (!text.includes("Show fewer")) failures.push(`rows-${width}: "Show fewer" missing`);
    await page.keyboard.press("Escape");
    await popup.waitFor({ state: "hidden" });
    await pill.click();
    await popup.waitFor();
    if ((await popup.locator(".mr-procs").count()) !== 1)
      failures.push(`rows-${width}: the open row did not stay open after closing the popover`);
    await popup.getByRole("button", { name: "Lighthouse Run: show processes" }).click();
    await popup
      .getByRole("button", { name: "Build and test the desktop app: show processes" })
      .click();
    await page.waitForTimeout(200);
    await page.screenshot({ path: NodePath.join(output, `pill-rows-several-${width}.png`) });
    await page.close();
  }
  // Low disk space: said in words in the popover, in both modes.
  for (const theme of ["light", "dark"]) {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 700 },
      deviceScaleFactor: 2,
    });
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await page.goto(`${origin}/?state=lowdisk&theme=${theme}`);
    await page.locator("button.mr-pill").click();
    const popup = page.locator('[data-slot="popover-popup"]');
    await popup.waitFor();
    await page.waitForTimeout(400);
    const text = await popup.innerText();
    for (const expected of ["8.2 GB free of 1.81 TB", "Almost full"]) {
      if (!text.includes(expected)) failures.push(`lowdisk-${theme}: missing "${expected}"`);
    }
    await page.screenshot({ path: NodePath.join(output, `pill-lowdisk-${theme}-1280.png`) });
    await page.close();
  }
  // The other two pill states, closed, for comparison.
  for (const state of ["quiet", "app"]) {
    for (const theme of ["light", "dark"]) {
      const page = await browser.newPage({
        viewport: { width: 1280, height: 60 },
        deviceScaleFactor: 2,
      });
      await page.emulateMedia({ colorScheme: theme });
      await page.goto(`${origin}/?state=${state}&theme=${theme}`);
      await page.locator("button.mr-pill").waitFor();
      await page.screenshot({ path: NodePath.join(output, `pill-${state}-${theme}-1280.png`) });
      await page.close();
    }
  }
  // The Overview leaderboard, first row expanded, at both widths and in both modes.
  const LEADERBOARD_TEXT = [
    "Machine resources",
    "16.5 of 18 cores",
    "Character demo with WebGL",
    "Hidden preview tab still drawing",
    "Preview tab: Lighthouse Run • Cast studio",
    "PID 15934",
    "Close preview",
    "Pause preview",
    "Open thread",
    "physical footprint, as in Activity Monitor",
  ];
  for (const theme of ["light", "dark"]) {
    for (const width of [1280, 390]) {
      const page = await browser.newPage({
        viewport: { width, height: 1400 },
        deviceScaleFactor: 2,
      });
      page.on("pageerror", (error) => failures.push(`board-${theme}-${width}: ${error.message}`));
      await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
      await page.goto(`${origin}/?view=leaderboard&theme=${theme}`);
      const section = page.locator("#machine-resources");
      await section.waitFor();
      const text = await section.innerText();
      for (const expected of LEADERBOARD_TEXT) {
        if (!text.includes(expected))
          failures.push(`board-${theme}-${width}: missing "${expected}"`);
      }
      if (/spec\s*with\s*code/i.test(text))
        failures.push(`board-${theme}-${width}: old product name`);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      if (overflow > 0) failures.push(`board-${theme}-${width}: ${overflow}px horizontal overflow`);
      if ((await page.locator(".mr-badge[data-badge=other]").count()) < 5)
        failures.push(`board-${theme}-${width}: OTHER badges missing`);
      await section.screenshot({
        path: NodePath.join(output, `leaderboard-${theme}-${width}.png`),
      });
      await page.close();
    }
  }
  // A long leaderboard keeps its place when a sample re-sorts the rows: parked mid-list and at
  // the last row, at a desktop and a phone width.
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 700 } });
    page.on("pageerror", (error) => failures.push(`live-${width}: ${error.message}`));
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`${origin}/?view=leaderboard-live`);
    await page.locator("#machine-resources tr.mr-lb-owner").first().waitFor();
    const place = () =>
      page.evaluate(() => {
        const scroller = document.querySelector(".fixture-scroll");
        return {
          top: Math.round(scroller.scrollTop),
          end: scroller.scrollHeight - scroller.clientHeight,
          first: document.querySelector("#machine-resources tr.mr-lb-owner .mr-lb-label")
            ?.textContent,
        };
      });
    const start = await place();
    if (start.end < 2000) failures.push(`live-${width}: the list is not long (${start.end}px)`);
    for (const park of ["middle", "end"]) {
      await page.evaluate((to) => {
        const scroller = document.querySelector(".fixture-scroll");
        scroller.scrollTop = to === "end" ? scroller.scrollHeight : 1500;
      }, park);
      await page.waitForTimeout(150);
      const before = await place();
      await page.evaluate(() => window.nextSample());
      await page.waitForTimeout(400);
      const after = await place();
      if (after.first === before.first)
        failures.push(`live-${width}-${park}: rows did not re-sort`);
      if (Math.abs(after.top - before.top) > 2)
        failures.push(
          `live-${width}-${park}: a sample moved the list from ${before.top} to ${after.top}`,
        );
      await page.screenshot({
        path: NodePath.join(output, `leaderboard-live-${park}-${width}.png`),
      });
    }
    await page.close();
  }
  // Live Processes "By work" (1920): projects, chats, the assistant and a shared browser, a
  // thread opened to its processes.
  const BY_WORK_TEXT = [
    "By work",
    "my-app",
    "docs-site",
    "Chats",
    "Personal assistant",
    "Shared by several threads",
    "Persi app",
    "Other apps",
    "Compare two pricing pages",
    "Morning briefing",
    "Each process is counted once",
    "Using the most CPU right now",
    "Short-lived processes",
    "runs vp",
    "373 GB free of 1.81 TB",
    "Persi itself:",
    "working",
  ];
  for (const theme of ["light", "dark"]) {
    for (const width of [1280, 390]) {
      const page = await browser.newPage({
        viewport: { width, height: 1400 },
        deviceScaleFactor: 2,
      });
      page.on("pageerror", (error) => failures.push(`work-${theme}-${width}: ${error.message}`));
      await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
      await page.goto(`${origin}/?view=by-work&theme=${theme}`);
      const section = page.locator('section[aria-labelledby="lp-by-work-title"]');
      await section.waitFor();
      const closed = await section.locator(".mr-lb-child").count();
      if (closed !== 0)
        failures.push(`work-${theme}-${width}: ${closed} process rows before opening`);
      await section.getByRole("button", { name: /Character demo with WebGL/ }).click();
      const opened = await section.locator(".mr-lb-child").count();
      if (opened === 0) failures.push(`work-${theme}-${width}: thread did not open`);
      await section.getByRole("button", { name: /Preview browser/ }).click();
      const sharers = await section.locator(".mr-shared-thread").count();
      if (sharers !== 2)
        failures.push(
          `work-${theme}-${width}: ${sharers} sharing threads under the shared browser`,
        );
      const text = await section.innerText();
      for (const expected of BY_WORK_TEXT) {
        if (!text.includes(expected))
          failures.push(`work-${theme}-${width}: missing "${expected}"`);
      }
      if (/spec\s*with\s*code/i.test(text))
        failures.push(`work-${theme}-${width}: old product name`);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      if (overflow > 0) failures.push(`work-${theme}-${width}: ${overflow}px horizontal overflow`);
      await section.screenshot({ path: NodePath.join(output, `by-work-${theme}-${width}.png`) });
      await page.close();
    }
  }
} finally {
  await browser.close();
  server.close();
}
if (failures.length > 0) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log(`ok: screenshots in ${output}`);
