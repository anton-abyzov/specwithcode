// Build first: vp build --config apps/web/tests/project-board/vite.config.ts
// Usage: node apps/web/tests/project-board/needs-you-shots.mjs /absolute/evidence-dir
// Always headless. Captures the Board side by side, a ready-to-close card's view
// and a waiting card's view, and prints which group each fixture card sits in.
// Playwright comes from STUDIO_PLAYWRIGHT_MODULE, else apps/server's playwright-core.
import * as NodeAssert from "node:assert/strict";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const { chromium } = process.env.STUDIO_PLAYWRIGHT_MODULE
  ? await import(NodeURL.pathToFileURL(process.env.STUDIO_PLAYWRIGHT_MODULE).href)
  : NodeModule.createRequire(NodePath.resolve("apps/server/package.json"))("playwright-core");
NodeAssert.ok(process.argv[2], "pass an evidence folder");
const output = NodePath.resolve(process.argv[2]);
await NodeFSP.mkdir(output, { recursive: true });
const root = NodePath.resolve(".artifacts/project-board/site");
const server = NodeHttp.createServer(async (req, res) => {
  try {
    const pathname = new URL(req.url, "http://localhost").pathname;
    const file = NodePath.resolve(root, `.${pathname === "/" ? "/index.html" : pathname}`);
    NodeAssert.ok(file.startsWith(root + NodePath.sep));
    const types = { ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2" };
    res.setHeader("Content-Type", types[NodePath.extname(file)] ?? "text/html");
    res.end(await NodeFSP.readFile(file));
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
const errors = [];
try {
  const context = await browser.newContext({
    viewport: { width: 1680, height: 1050 },
    locale: "en-US",
    timezoneId: "UTC",
    colorScheme: "light",
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.goto(`${origin}/?theme=light&lanes=1`);
  await page.locator(".sws-board-card").first().waitFor();
  await page.waitForTimeout(800);
  const where = await page.evaluate(() =>
    Object.fromEntries(
      [...document.querySelectorAll(".sws-board-card")].map((node) => [
        node.dataset.increment,
        node.closest("[data-group]")?.dataset.group ?? null,
      ]),
    ),
  );
  console.log(JSON.stringify(where, null, 2));
  await page.screenshot({ path: NodePath.join(output, "board.png") });
  for (const [id, name] of [
    ["0029-retry-failed-sync", "view-ready-to-close"],
    ["0033-weekly-usage-chart", "view-needs-you"],
  ]) {
    await page.locator(`[data-board-card="${id}"]`).click();
    await page.locator(".sws-board-view").first().waitFor();
    await page.waitForTimeout(700);
    await page.mouse.move(0, 0);
    await page.screenshot({ path: NodePath.join(output, `${name}.png`) });
    const card = page.locator(`.sws-board-card[data-increment="${id}"]`);
    if ((await card.count()) > 0)
      await card.screenshot({ path: NodePath.join(output, `card-${name.slice(5)}.png`) });
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
  }
  await context.close();
} finally {
  await browser.close();
  server.close();
}
if (errors.length > 0) {
  console.error(`page errors: ${errors.join(" | ")}`);
  process.exitCode = 1;
}
