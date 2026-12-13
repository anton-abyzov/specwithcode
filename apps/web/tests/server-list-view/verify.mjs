// Headless screenshots of the MCP server list (1759). Run from the app repository after building:
//   node node_modules/vite-plus/bin/vp build --config apps/web/tests/server-list-view/vite.config.ts
//   node apps/web/tests/server-list-view/verify.mjs /absolute/owned/report-dir [name-prefix]
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const { chromium } = process.env.STUDIO_PLAYWRIGHT_MODULE
  ? await import(NodeURL.pathToFileURL(process.env.STUDIO_PLAYWRIGHT_MODULE).href)
  : NodeModule.createRequire(NodePath.resolve("apps/server/package.json"))("playwright-core");
const site = NodePath.resolve(".artifacts/server-list-view/site");
const output = NodePath.resolve(process.argv[2] ?? ".artifacts/server-list-view/evidence");
const prefix = process.argv[3] ?? "server-list";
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
for (const [theme, width] of [
  ["light", 1000],
  ["dark", 1000],
  ["light", 390],
]) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, deviceScaleFactor: 2 });
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.goto(`${origin}/?theme=${theme}`);
  await page.waitForSelector('[data-testid="server-list"]');
  const facts = await page.evaluate(() => ({
    rows: document.querySelectorAll('[data-testid="server-row"]').length,
    listHeight: Math.round(
      document.querySelector('[data-testid="server-list"]').getBoundingClientRect().height,
    ),
    sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth,
  }));
  if (facts.sideways) problems.push(`${theme}/${width}: sideways scroll`);
  if (errors.length) problems.push(`${theme}/${width}: ${errors.join("; ")}`);
  await page.screenshot({ path: NodePath.join(output, `${prefix}-${theme}-${width}.png`) });
  await page.screenshot({
    path: NodePath.join(output, `${prefix}-${theme}-${width}-full.png`),
    fullPage: true,
  });
  // Open every collapsed group, as a person would, and show the whole list.
  const toggles = await page.$$('[data-testid="server-group"] > button[aria-expanded="false"]');
  for (const toggle of toggles) await toggle.click();
  await page.waitForTimeout(300);
  if (toggles.length > 0) {
    facts.openRows = await page.evaluate(
      () => document.querySelectorAll('[data-testid="server-row"]').length,
    );
    facts.openHeight = await page.evaluate(() =>
      Math.round(
        document.querySelector('[data-testid="server-list"]').getBoundingClientRect().height,
      ),
    );
    await page.screenshot({
      path: NodePath.join(output, `${prefix}-${theme}-${width}-open-full.png`),
      fullPage: true,
    });
  }
  console.log(theme, width, JSON.stringify(facts));
  await page.close();
}
await browser.close();
server.close();
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`ok: screenshots in ${output}`);
