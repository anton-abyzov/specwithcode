// Headless screenshots of the composer chip's account badge (1798). Run after building:
//   node node_modules/vite-plus/bin/vp build --config apps/web/tests/account-badge/vite.config.ts
//   node apps/web/tests/account-badge/verify.mjs /absolute/owned/report-dir [name-prefix]
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const { chromium } = process.env.STUDIO_PLAYWRIGHT_MODULE
  ? await import(NodeURL.pathToFileURL(process.env.STUDIO_PLAYWRIGHT_MODULE).href)
  : NodeModule.createRequire(NodePath.resolve("apps/server/package.json"))("playwright-core");
const site = NodePath.resolve(".artifacts/account-badge/site");
const output = NodePath.resolve(process.argv[2] ?? ".artifacts/account-badge/evidence");
const prefix = process.argv[3] ?? "account-badge";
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
    viewport: { width: 560, height: 300 },
    deviceScaleFactor: 3,
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.goto(`${origin}/?theme=${theme}`);
  await page.locator("[data-fixture-name]").first().waitFor({ timeout: 15_000 });
  await page.waitForTimeout(600);
  const report = await page.$$eval("[data-fixture-chip]", (chips) =>
    chips.map((chip) => ({
      caption: chip.firstElementChild?.textContent,
      badge:
        chip.querySelector("[data-chat-provider-model-picker-icon] span.absolute")?.textContent ??
        null,
      name: chip.querySelector("button[aria-label]")?.getAttribute("aria-label"),
    })),
  );
  if (errors.length) problems.push(`${theme}: ${errors.join("; ")}`);
  await page.screenshot({ path: NodePath.join(output, `${prefix}-${theme}.png`) });
  console.log(theme, JSON.stringify(report));
  // The tooltip on the second chip says what its badge means.
  await page.locator("[data-fixture-chip] button[aria-label]").nth(1).hover();
  await page.waitForTimeout(1_200);
  await page.screenshot({ path: NodePath.join(output, `${prefix}-tooltip-${theme}.png`) });
  await page.close();
}
await browser.close();
server.close();
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`ok: screenshots in ${output}`);
