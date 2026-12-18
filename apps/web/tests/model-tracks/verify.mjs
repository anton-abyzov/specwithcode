// Headless screenshot and checks of the Tracks rows' option controls (1807). Build first:
//   node node_modules/vite-plus/bin/vp build --config apps/web/tests/model-tracks/vite.config.ts
//   node apps/web/tests/model-tracks/verify.mjs /absolute/report-dir [file-name] [--no-checks]
//     [--query=complex=empty[&fallback=off]]
// `--no-checks` only takes the screenshot, for the same fixture built on an older checkout.
// `--query` opens a fixture variant: `complex=empty` is Complex emptied by choice (1934),
// `fallback=off` turns off "Use Daily when Complex has no model".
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
const query = process.argv.find((arg) => arg.startsWith("--query="))?.slice("--query=".length);
const variant = new URLSearchParams(query ?? "");
const emptyComplex = variant.get("complex") === "empty";
const fallbackOn = variant.get("fallback") !== "off";
const root = resolve(".artifacts/model-tracks/site");
const output = resolve(args[0] ?? ".artifacts/model-tracks/evidence");
const fileName = args[1] ?? "model-tracks-after.png";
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
  await page.goto(`${origin}/?theme=light${query ? `&${query}` : ""}`);
  await page.locator("#model-track-review").waitFor();
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(output, fileName), fullPage: true });

  const card = (track) => page.locator(`#model-track-${track}`);
  const check = async (name, run) => {
    await run();
    checks.push(name);
  };
  if (runChecks) {
    for (const track of emptyComplex ? ["daily", "review"] : ["daily", "complex", "review"]) {
      await check(`${track}: Claude rows carry the Ultracode switch`, async () => {
        const switches = await card(track).locator("[data-track-ultracode]").count();
        assert.ok(switches >= 1, `${track} Ultracode switches: ${switches}`);
      });
    }
    await check("Review: Opus saved with Ultracode reads on", async () => {
      const opus = card("review").getByRole("button", { name: "Ultracode for Claude Opus 5.5" });
      assert.equal(await opus.getAttribute("aria-pressed"), "true");
    });
    await check("no effort label is a bare level id", async () => {
      const labels = await page.locator('[aria-label^="Effort for"]').allInnerTexts();
      assert.ok(labels.length >= (emptyComplex ? 4 : 8), `effort pickers: ${labels.length}`);
      for (const label of labels) assert.match(label.trim(), /^[A-Z]/, `label "${label}"`);
      assert.ok(labels.some((label) => label.trim() === "Extra High"));
    });
    await check("Complex: the Daily switch shows with its state", async () => {
      const toggle = card("complex").getByRole("switch", {
        name: "Use Daily when Complex has no model",
      });
      assert.equal(await toggle.getAttribute("aria-checked"), String(fallbackOn));
    });
    if (emptyComplex) {
      await check("Complex: the empty-state row replaces the built-in rows", async () => {
        const row = card("complex").locator("[data-track-empty]");
        assert.equal(
          (await row.innerText()).trim(),
          fallbackOn
            ? "No models. Hard work starts on the Daily track."
            : "No models. Hard work does not start until you add a model, turn on Use Daily, or name a model.",
        );
        assert.equal(await card("complex").getByText("Claude Fable 5.2").count(), 0);
        assert.equal(await card("complex").getByText("saves it as yours").count(), 0);
        await card("complex").getByRole("button", { name: "Use the built-in order" }).waitFor();
      });
    }
    await check("no long Ultrafast sentence in a row", async () => {
      assert.equal(await page.getByText("Ultrafast is unavailable").count(), 0);
    });
    await check("no sideways scroll", async () => {
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
        false,
      );
    });
    await check("no page errors", async () => assert.deepEqual(errors, []));
  }
  passed = true;
} finally {
  await browser.close();
  server.close();
}
for (const name of checks) console.log(`ok: ${name}`);
if (errors.length) console.log(`page errors: ${errors.join("; ")}`);
console.log(passed ? `screenshot: ${join(output, fileName)}` : "failed");
