// Build with vp build --config apps/web/tests/floating-preview/vite.config.ts first.
// Supply the installed Playwright entry via STUDIO_PLAYWRIGHT_MODULE.
import * as fs from "node:fs/promises";
import * as http from "node:http";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
process.env.PWDEBUG = "0";
process.env.PLAYWRIGHT_HTML_OPEN = "never";
const { chromium } = await import(pathToFileURL(process.env.STUDIO_PLAYWRIGHT_MODULE).href);
const root = path.resolve(".artifacts/floating-preview/site");
const output = path.resolve(".artifacts/floating-preview/evidence");
await fs.mkdir(output, { recursive: true });
const server = http.createServer(async (req, res) => {
  try {
    const pathname = new URL(req.url, "http://localhost").pathname;
    const file = path.resolve(root, `.${pathname === "/" ? "/index.html" : pathname}`);
    if (!file.startsWith(`${root}${path.sep}`)) {
      res.writeHead(403).end();
      return;
    }
    const mime = file.endsWith(".js")
      ? "text/javascript"
      : file.endsWith(".css")
        ? "text/css"
        : "text/html";
    res.writeHead(200, { "Content-Type": mime });
    res.end(await fs.readFile(file));
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({
  headless: true,
  ...(process.env.STUDIO_CHROMIUM_EXECUTABLE
    ? { executablePath: process.env.STUDIO_CHROMIUM_EXECUTABLE }
    : {}),
});
const receipt = { headless: true, checks: [], screenshots: [] };
const GAP = 12;
const COMPOSER = 120;
const near = (actual, expected, slack = 1.5) =>
  assert.ok(
    Math.abs(actual - expected) <= slack,
    `expected ${actual} to be within ${slack} of ${expected}`,
  );

async function open(query, size) {
  const page = await browser.newPage({ viewport: { width: size.w + 80, height: size.h + 80 } });
  await page.route("**/*", (route) =>
    route.request().url().startsWith(origin) ? route.continue() : route.abort(),
  );
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${origin}/?w=${size.w}&h=${size.h}&${query}`);
  await page.getByRole("toolbar", { name: "Floating preview controls" }).waitFor();
  const box = async (selector) => {
    const [base, target] = await Promise.all([
      page.locator('[data-case="floating"]').boundingBox(),
      page.locator(selector).boundingBox(),
    ]);
    return {
      x: target.x - base.x,
      y: target.y - base.y,
      width: target.width,
      height: target.height,
    };
  };
  const frame = () => box("[data-preview-mini-player]");
  /** Presses at a point given in page coordinates and moves by a delta, in steps. */
  const drag = async (from, delta, { release = true } = {}) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + delta.x, from.y + delta.y, { steps: 12 });
    if (release) await page.mouse.up();
  };
  const titlePoint = async () => {
    const title = await page.locator("[data-preview-mini-player-title]").boundingBox();
    return { x: title.x + Math.min(40, title.width / 2), y: title.y + title.height / 2 };
  };
  const shot = async (name) => {
    const file = path.join(output, `${name}.png`);
    await page.locator('[data-case="floating"]').screenshot({ path: file });
    receipt.screenshots.push(file);
  };
  return { page, errors, box, frame, drag, titlePoint, shot };
}

async function movement({ theme, size, source }) {
  const name = `${theme}-${size.w}-${source}`;
  const { page, errors, box, frame, drag, titlePoint, shot } = await open(
    `theme=${theme}&source=${source}`,
    size,
  );
  const ratio = source === "portrait" ? 612 / 792 : 1280 / 800;
  const toolbar = page.getByRole("toolbar", { name: "Floating preview controls" });
  const dock = page.getByRole("button", { name: "Dock preview in right panel" });

  // Controls are visible with the pointer elsewhere and sit above the page, never over it.
  await page.mouse.move(5, 5);
  assert.equal(await toolbar.evaluate((node) => getComputedStyle(node).opacity), "1");
  assert.match(await dock.innerText(), /Dock/);
  const initial = await frame();
  const bar = await box("[data-preview-mini-player-toolbar]");
  const content = await box("[data-preview-mini-player-content]");
  const pageToolbar = await box("[data-page-toolbar]");
  near(bar.y, initial.y);
  near(bar.width, initial.width);
  near(content.y, bar.y + bar.height);
  near(pageToolbar.y, content.y);
  near(content.y + content.height, initial.y + initial.height);
  assert.ok(
    Math.abs(content.width / content.height - ratio) < 0.02,
    "content keeps the source ratio",
  );
  await shot(`${name}-1-start`);

  // Every column and row is reachable, on both sides of the old chat-lane stop.
  await drag(await titlePoint(), { x: -2000, y: -2000 });
  let at = await frame();
  near(at.x, GAP);
  near(at.y, GAP);
  await shot(`${name}-2-top-left`);
  await drag(await titlePoint(), { x: 2000, y: 0 });
  at = await frame();
  near(at.x, size.w - at.width - GAP);
  near(at.y, GAP);
  const middle = Math.round((size.w - at.width) / 2);
  await drag(await titlePoint(), { x: middle - at.x, y: 40 });
  at = await frame();
  near(at.x, middle);
  near(at.y, GAP + 40);
  near(at.width, initial.width);
  await shot(`${name}-3-middle`);

  // Over the chat column the frame stops above the message box.
  await drag(await titlePoint(), { x: 0, y: 2000 });
  at = await frame();
  near(at.x, middle);
  assert.ok(at.y + at.height <= size.h - COMPOSER - GAP + 1.5, "stays above the message box");

  // A drag that starts on a button moves the frame and does not press the button.
  const dockBox = await dock.boundingBox();
  await drag(
    { x: dockBox.x + dockBox.width / 2, y: dockBox.y + dockBox.height / 2 },
    { x: -60, y: -30 },
  );
  const afterButtonDrag = await frame();
  near(afterButtonDrag.x, at.x - 60);
  near(afterButtonDrag.y, at.y - 30);
  assert.equal(await page.evaluate(() => document.body.dataset.docked), undefined);

  const popOut = page.getByRole("button", { name: "Pop preview into separate window" });
  const popBox = await popOut.boundingBox();
  await drag({ x: popBox.x + popBox.width / 2, y: popBox.y + popBox.height / 2 }, { x: 60, y: 30 });
  near((await frame()).x, at.x);
  assert.equal(await page.evaluate(() => document.body.dataset.popped), undefined);
  await popOut.click();
  assert.equal(await page.evaluate(() => document.body.dataset.popped), "1");

  // Chat holds still while a drag runs and settles once, on release.
  const chatLeft = () => page.evaluate(() => Number(document.body.dataset.chatLeft));
  const heldAt = await chatLeft();
  const sweep = await titlePoint();
  await page.mouse.move(sweep.x, sweep.y);
  await page.mouse.down();
  for (const dx of [200, 400, -100, -300, 0]) {
    await page.mouse.move(sweep.x + dx, sweep.y, { steps: 6 });
    assert.equal(await chatLeft(), heldAt, "chat moved during a drag");
  }
  await page.mouse.up();
  const rest = await frame();
  near(rest.x, at.x);

  // Escape puts the frame back; the shield covers the page only while the gesture runs.
  assert.equal(await page.locator("[data-preview-mini-player-shield]").count(), 0);
  const start = await titlePoint();
  await drag(start, { x: -90, y: -50 }, { release: false });
  assert.equal(await page.locator("[data-preview-mini-player-shield]").count(), 1);
  assert.equal(
    await page
      .locator("[data-preview-mini-player]")
      .getAttribute("data-preview-mini-player-gesture"),
    "drag",
  );
  near((await frame()).x, rest.x - 90);
  await page.keyboard.press("Escape");
  near((await frame()).x, rest.x);
  near((await frame()).y, rest.y);
  await page.mouse.move(start.x - 200, start.y - 100, { steps: 4 });
  near((await frame()).x, rest.x);
  assert.equal(await page.locator("[data-preview-mini-player-shield]").count(), 0);
  await page.mouse.up();

  // A release that never arrives: the next move with no button held ends the gesture.
  const lost = await titlePoint();
  await drag(lost, { x: -20, y: 0 }, { release: false });
  near((await frame()).x, rest.x - 20);
  await page.locator("[data-preview-mini-player-title]").evaluate((node, point) => {
    node.dispatchEvent(
      new PointerEvent("pointermove", {
        pointerId: 1,
        buttons: 0,
        bubbles: true,
        clientX: point.x - 21,
        clientY: point.y,
      }),
    );
  }, lost);
  await page.mouse.move(lost.x - 150, lost.y, { steps: 4 });
  near((await frame()).x, rest.x - 20);
  await page.mouse.up();

  // Edges and corners resize at the source ratio with the opposite edge anchored.
  let before = await frame();
  const west = await page.locator('[data-preview-mini-player-resize="west"]').boundingBox();
  await drag(
    { x: west.x + west.width / 2, y: west.y + west.height / 2 },
    { x: -48, y: 0 },
    { release: false },
  );
  assert.equal(await page.locator("[data-preview-mini-player-shield]").count(), 1);
  await page.mouse.up();
  at = await frame();
  near(at.width, before.width + 48);
  near(at.x + at.width, before.x + before.width);
  const grown = await box("[data-preview-mini-player-content]");
  assert.ok(Math.abs(grown.width / grown.height - ratio) < 0.02, "resized content keeps the ratio");
  near((await box("[data-preview-mini-player-toolbar]")).height, bar.height);
  before = at;
  const corner = await page.locator('[data-preview-mini-player-resize="northwest"]').boundingBox();
  await drag({ x: corner.x + 4, y: corner.y + 4 }, { x: 40, y: 40 / ratio });
  at = await frame();
  assert.ok(at.width < before.width - 20, "the corner shrinks the frame");
  near(at.x + at.width, before.x + before.width);
  near(at.y + at.height, before.y + before.height, 2.5);
  await shot(`${name}-4-resized`);

  // Keyboard: arrows move, Shift plus arrows resize.
  const handle = page.getByRole("button", { name: "Move floating preview" });
  await handle.focus();
  before = await frame();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowUp");
  at = await frame();
  near(at.x, before.x - 32);
  near(at.y, before.y - 16);
  await page.keyboard.press("Shift+ArrowRight");
  near((await frame()).width, at.width + 16);
  await page.keyboard.press("Shift+ArrowLeft");
  near((await frame()).width, at.width);
  for (let index = 0; index < 200; index++) await page.keyboard.press("ArrowLeft");
  near((await frame()).x, GAP);

  // Double-click on the bar returns the default size and place.
  const title = await titlePoint();
  await page.mouse.dblclick(title.x, title.y);
  at = await frame();
  near(at.x, initial.x);
  near(at.y, initial.y);
  near(at.width, initial.width);

  // The buttons still work with a plain click.
  await dock.click();
  assert.equal(await page.evaluate(() => document.body.dataset.docked), "1");
  await page.getByRole("button", { name: "Close floating preview" }).click();
  assert.equal(await page.locator("[data-preview-mini-player]").count(), 0);
  assert.deepEqual(errors, []);
  receipt.checks.push({ case: name, ok: true });
  await page.close();
}

try {
  for (const theme of ["light", "dark"]) {
    // 760 is narrower than the old stop allowed any travel in; 1344 is the wide side of it.
    for (const size of [
      { w: 760, h: 620 },
      { w: 1344, h: 820 },
    ]) {
      for (const source of ["landscape", "portrait"]) await movement({ theme, size, source });
    }
    for (const query of ["recording=1", "kind=device&source=portrait"]) {
      const { page, errors, shot } = await open(`theme=${theme}&${query}`, { w: 760, h: 620 });
      assert.equal(
        await page.getByRole("status", { name: "Recording preview" }).count(),
        query === "recording=1" ? 1 : 0,
      );
      await shot(`${theme}-${query.replace(/[^a-z]+/g, "-")}`);
      assert.deepEqual(errors, []);
      receipt.checks.push({ case: `${theme}-${query}`, ok: true });
      await page.close();
    }
  }
} finally {
  await browser.close();
  server.close();
}
await fs.writeFile(path.join(output, "receipt.json"), JSON.stringify(receipt, null, 2));
console.log(JSON.stringify(receipt, null, 2));
