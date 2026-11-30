// Headless screenshots of the full-reset banner. Run after building:
//   node node_modules/vite-plus/bin/vp build --config apps/web/tests/reset-banner/vite.config.ts
//   node apps/web/tests/reset-banner/verify.mjs /absolute/owned/report-dir
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const { chromium } = process.env.STUDIO_PLAYWRIGHT_MODULE
  ? await import(NodeURL.pathToFileURL(process.env.STUDIO_PLAYWRIGHT_MODULE).href)
  : NodeModule.createRequire(NodePath.resolve("apps/server/package.json"))("playwright-core");
const site = NodePath.resolve(".artifacts/reset-banner/site");
const output = NodePath.resolve(process.argv[2] ?? ".artifacts/reset-banner/evidence");
await NodeFSP.mkdir(output, { recursive: true });
const MIME = { ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2" };
const server = NodeHttp.createServer(async (req, res) => {
  try {
    const pathname = new URL(req.url, "http://localhost").pathname;
    const file = NodePath.resolve(site, `.${pathname === "/" ? "/index.html" : pathname}`);
    if (!file.startsWith(site + NodePath.sep)) return void res.writeHead(403).end();
    res
      .writeHead(200, { "Content-Type": MIME[NodePath.extname(file)] ?? "text/html" })
      .end(await NodeFSP.readFile(file));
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
for (const [name, query, width] of [
  ["banner-light-1280", "theme=light", 1280],
  ["banner-dark-1280", "theme=dark", 1280],
  ["banner-light-390", "theme=light", 390],
  ["confirm-light-1280", "theme=light&confirm=1", 1280],
  ["after-reset-light-1280", "theme=light&spent=1", 1280],
]) {
  const page = await browser.newPage({ viewport: { width, height: 720 }, deviceScaleFactor: 2 });
  await page.goto(`${origin}/?${query}`);
  await page.waitForSelector('[data-testid="reset-expiry-banner"]');
  await page.waitForTimeout(300);
  const facts = await page.evaluate(() => ({
    buttons: document.querySelectorAll('[data-testid="reset-expiry-use"]').length,
    rows: document.querySelectorAll('[data-testid="reset-expiry-row"]').length,
    sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth,
  }));
  if (facts.buttons !== 1) problems.push(`${name}: ${facts.buttons} Use buttons`);
  if (facts.sideways) problems.push(`${name}: sideways scroll`);
  await page.screenshot({ path: NodePath.join(output, `${name}.png`) });
  console.log(name, JSON.stringify(facts));
  await page.close();
}
await browser.close();
server.close();
if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log("ok");
