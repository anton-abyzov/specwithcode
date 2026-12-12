// Headless screenshot and checks of the provider cards and the Tracks chips (1804). Build first:
//   node node_modules/vite-plus/bin/vp build --config apps/web/tests/model-usage-cards/vite.config.ts
//   node apps/web/tests/model-usage-cards/verify.mjs /absolute/report-dir [file-name] [--no-checks]
// `--no-checks` only takes the screenshot, for the same fixture built on an older checkout.
// Always headless. Serves the fixture only; every other request is aborted. Fictional data.
import * as NodeAssert from "node:assert/strict";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const assert = NodeAssert.default;
const { extname, join, resolve, sep } = NodePath;

process.env.PWDEBUG = "0";
const { chromium } = process.env.STUDIO_PLAYWRIGHT_MODULE
  ? await import(NodeURL.pathToFileURL(process.env.STUDIO_PLAYWRIGHT_MODULE).href)
  : NodeModule.createRequire(resolve("apps/server/package.json"))("playwright-core");

const args = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
const runChecks = !process.argv.includes("--no-checks");
const root = resolve(".artifacts/model-usage-cards/site");
const output = resolve(args[0] ?? ".artifacts/model-usage-cards/evidence");
const fileName = args[1] ?? "models-usage-cards-after.png";
await NodeFSP.mkdir(output, { recursive: true });
const MIME = { ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2" };
const server = NodeHttp.createServer(async (req, res) => {
  try {
    const pathname = new URL(req.url, "http://localhost").pathname;
    const file = resolve(root, `.${pathname === "/" ? "/index.html" : pathname}`);
    if (!file.startsWith(root + sep)) return void res.writeHead(403).end();
    const body = await NodeFSP.readFile(file);
    res.writeHead(200, { "Content-Type": MIME[extname(file)] ?? "text/html" }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const origin = `http://127.0.0.1:${server.address().port}`;
// Friday 2 PM in New York; Copilot's monthly reset is Dec 31, 7 PM there.
const NOW = new Date("2026-12-11T19:00:00Z");

const checks = [];
const errors = [];
const executablePath = process.env.STUDIO_TEST_CHROMIUM ?? process.env.STUDIO_CHROME;
const browser = await chromium.launch({
  headless: true,
  ...(executablePath ? { executablePath } : {}),
});
let passed = false;
try {
  const context = await browser.newContext({
    reducedMotion: "reduce",
    timezoneId: "America/New_York",
    locale: "en-US",
    colorScheme: "light",
    viewport: { width: 1400, height: 900 },
    deviceScaleFactor: 2,
  });
  await context.clock.setFixedTime(NOW);
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.route("**/*", (route) =>
    route.request().url().startsWith(origin) ? route.continue() : route.abort(),
  );
  await page.goto(`${origin}/?theme=light`);
  await page.locator("[data-overview-provider]").first().waitFor();
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(output, fileName), fullPage: true });

  const cardText = (id) => page.locator(`[data-overview-provider="${id}"]`).innerText();
  const check = async (name, run) => {
    await run();
    checks.push(name);
  };
  if (runChecks) {
    await check("no card says Usage unknown", async () => {
      for (const text of await page.locator("[data-overview-provider]").allInnerTexts()) {
        assert.doesNotMatch(text, /Usage unknown/);
      }
    });
    for (const id of ["acpRegistry_github_copilot", "acpRegistry_github_copilot_2"]) {
      await check(`${id}: Ready or Signed in, Used up, resets Dec 31`, async () => {
        const text = await cardText(id);
        assert.match(text, /Ready|Signed in/);
        assert.match(text, /Used up/);
        assert.match(text, /resets [^·\n]*Dec 31/);
      });
    }
    await check("a Tracks chip names Dec 31", async () => {
      const chips = await page.getByText(/^Limit until .*Dec 31/).allInnerTexts();
      assert.ok(chips.length >= 2, `limit chips: ${JSON.stringify(chips)}`);
    });
    await check("DeepSeek shows a balance", async () => {
      assert.match(await cardText("claudeAgent_deepseek"), /Balance 12\.50 USD/);
    });
    await check("per-token cards carry the Per token mark", async () => {
      assert.match(await cardText("claudeAgent_deepseek"), /Per token/);
      assert.match(await cardText("acpRegistry_gemini"), /Per token/);
    });
    await check("Codex says Not reported", async () => {
      assert.match(await cardText("codex"), /Not reported/);
    });
    await check("no sideways scroll", async () => {
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
        false,
      );
    });
    await check("no page errors", async () => assert.deepEqual(errors, []));
  }
  const cards = await page.locator("[data-overview-provider]").allInnerTexts();
  console.log(
    JSON.stringify(
      cards.map((text) => text.replace(/\n+/g, " | ")),
      null,
      1,
    ),
  );
  passed = true;
} finally {
  await browser.close();
  server.close();
}
for (const name of checks) console.log(`ok: ${name}`);
if (errors.length) console.log(`page errors: ${errors.join("; ")}`);
console.log(passed ? `screenshot: ${join(output, fileName)}` : "failed");
