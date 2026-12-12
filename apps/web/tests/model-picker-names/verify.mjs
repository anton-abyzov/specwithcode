// Headless screenshots of the model picker's provider names (1761). Run after building:
//   node node_modules/vite-plus/bin/vp build --config apps/web/tests/model-picker-names/vite.config.ts
//   node apps/web/tests/model-picker-names/verify.mjs /absolute/owned/report-dir [name-prefix] [antigravity-label]
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const { chromium } = process.env.STUDIO_PLAYWRIGHT_MODULE
  ? await import(NodeURL.pathToFileURL(process.env.STUDIO_PLAYWRIGHT_MODULE).href)
  : NodeModule.createRequire(NodePath.resolve("apps/server/package.json"))("playwright-core");
const site = NodePath.resolve(".artifacts/model-picker-names/site");
const output = NodePath.resolve(process.argv[2] ?? ".artifacts/model-picker-names/evidence");
const prefix = process.argv[3] ?? "model-picker";
// The Antigravity method label a host sends; older hosts send "Agent Platform".
const label = process.argv[4];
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
    viewport: { width: 700, height: 680 },
    deviceScaleFactor: 2,
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.goto(`${origin}/?theme=${theme}${label ? `&label=${encodeURIComponent(label)}` : ""}`);
  const search = page.locator("input").first();
  await search.waitFor({ timeout: 15_000 });
  // The picker holds the height it had when the search started, as in the app.
  await page.waitForTimeout(800);
  await search.fill("neon");
  await page.waitForTimeout(500);
  const text = await page.evaluate(() => document.body.innerText);
  if (errors.length) problems.push(`${theme}: ${errors.join("; ")}`);
  await page.screenshot({ path: NodePath.join(output, `${prefix}-neon-${theme}.png`) });
  console.log(theme, JSON.stringify(text.split("\n").filter(Boolean).slice(0, 40)));
  await page.close();
}
await browser.close();
server.close();
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`ok: screenshots in ${output}`);
