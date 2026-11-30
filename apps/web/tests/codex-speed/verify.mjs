// Headless check of the composer's Speed section for Codex (1570): a sign-in
// without speed tiers shows Speed disabled with the reason and the fix, a Codex CLI Sol offers
// Standard, Fast and Ultrafast, and Astra offers Standard and Fast with a note.
// Always headless; serves the fixture only and aborts every other request.
//   node node_modules/vite-plus/bin/vp build --config apps/web/tests/codex-speed/vite.config.ts
//   node apps/web/tests/codex-speed/verify.mjs /absolute/owned/report-dir
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const { chromium } = process.env.STUDIO_PLAYWRIGHT_MODULE
  ? await import(NodeURL.pathToFileURL(process.env.STUDIO_PLAYWRIGHT_MODULE).href)
  : NodeModule.createRequire(NodePath.resolve("apps/server/package.json"))("playwright-core");
const site = NodePath.resolve(".artifacts/codex-speed/site");
const output = NodePath.resolve(process.argv[2] ?? ".artifacts/codex-speed/evidence");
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
const report = [];
try {
  for (const model of ["unavailable-sol", "sol", "astra"]) {
    for (const theme of ["light", "dark"]) {
      const page = await browser.newPage({
        viewport: { width: 760, height: 1100 },
        deviceScaleFactor: 2,
      });
      await page.route("**/*", (route) =>
        route.request().url().startsWith(origin) ? route.continue() : route.abort(),
      );
      const errors = [];
      page.on("pageerror", (error) => errors.push(String(error)));
      await page.goto(`${origin}/?model=${model}&theme=${theme}`);
      await page.locator("[data-fixture-composer] button").last().click();
      const menu = page.locator("[role=menu]").first();
      await menu.waitFor();
      await page.waitForTimeout(300);
      const text = await menu.innerText();
      const rows = await menu.locator("[role=menuitemradio]").evaluateAll((items) =>
        items.map((item) => ({
          text: item.textContent.trim(),
          disabled:
            item.getAttribute("aria-disabled") === "true" || item.hasAttribute("data-disabled"),
        })),
      );
      const file = NodePath.join(output, `composer-speed-${model}-${theme}.png`);
      await page.screenshot({ path: file });
      const speedRows = rows.filter(({ text }) => /^(Standard|Fast|Ultrafast)/.test(text));
      report.push({ model, theme, file, speedRows, errors });
      const where = `${model} ${theme}`;
      if (errors.length) problems.push(`${where}: ${errors.join("; ")}`);
      if (!/Speed/.test(text)) problems.push(`${where}: no Speed section`);
      if (model === "unavailable-sol") {
        if (speedRows.length !== 3 || speedRows.some(({ disabled }) => !disabled))
          problems.push(
            `${where}: unavailable rows must be Standard, Fast, Ultrafast, all disabled`,
          );
        if (!/codex login/.test(text)) problems.push(`${where}: the fix is missing`);
      } else {
        const want = model === "sol" ? 3 : 2;
        if (speedRows.length !== want || speedRows.some(({ disabled }) => disabled))
          problems.push(`${where}: expected ${want} selectable speed rows`);
        if (model === "astra" && !/Ultrafast is unavailable/.test(text))
          problems.push(`${where}: Astra's note is missing`);
      }
      await page.close();
    }
  }
} finally {
  await browser.close();
  server.close();
}
await NodeFSP.writeFile(
  NodePath.join(output, "report.json"),
  JSON.stringify({ problems, report }, null, 2),
);
console.log(
  JSON.stringify(
    {
      problems,
      report: report.map(({ model, theme, speedRows }) => ({ model, theme, speedRows })),
    },
    null,
    2,
  ),
);
if (problems.length) process.exit(1);
