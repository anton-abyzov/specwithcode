// Headless screenshots of the Artifacts menu on a report (1776). Run after building:
//   node node_modules/vite-plus/bin/vp build --config apps/web/tests/artifact-report-install/vite.config.ts
//   node apps/web/tests/artifact-report-install/verify.mjs /absolute/report-dir [name-prefix]
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const { chromium } = process.env.STUDIO_PLAYWRIGHT_MODULE
  ? await import(NodeURL.pathToFileURL(process.env.STUDIO_PLAYWRIGHT_MODULE).href)
  : NodeModule.createRequire(NodePath.resolve("apps/server/package.json"))("playwright-core");
const site = NodePath.resolve(".artifacts/artifact-report-install/site");
const output = NodePath.resolve(process.argv[2] ?? ".artifacts/artifact-report-install/evidence");
const prefix = process.argv[3] ?? "artifacts-menu";
// "file" opens the .html file's menu instead of the report's.
const want = process.argv[4] ?? "report";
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
const problems = [];
for (const theme of ["light", "dark"]) {
  const page = await browser.newPage({
    viewport: { width: 1000, height: 560 },
    deviceScaleFactor: 2,
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.goto(`${origin}/?theme=${theme}`);
  await page.locator('[aria-label^="More for "]').first().waitFor({ timeout: 15_000 });
  await page.waitForTimeout(400);
  const rows = await page.evaluate(() =>
    [...document.querySelectorAll('[aria-label^="More for "]')].map((el) =>
      el.getAttribute("aria-label").slice("More for ".length),
    ),
  );
  // The report when the list has it; otherwise the .html file, the closest a build without 1776 lists.
  const target =
    (want === "file" ? rows.find((name) => name.endsWith(".html")) : undefined) ??
    rows.find((name) => name.includes("weekly report")) ??
    rows.find((name) => name.endsWith(".html")) ??
    rows[0];
  const trigger = page.locator(`[aria-label="More for ${target}"]`);
  await trigger.hover();
  await trigger.click();
  await page.waitForTimeout(400);
  const items = await page.evaluate(() =>
    [...document.querySelectorAll('[role="menuitem"]')].map((el) => el.textContent.trim()),
  );
  if (errors.length) problems.push(`${theme}: ${errors.join("; ")}`);
  await page.screenshot({ path: NodePath.join(output, `${prefix}-${theme}.png`) });
  console.log(theme, JSON.stringify({ rows, target, items }));
  await page.close();
}
await browser.close();
server.close();
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
