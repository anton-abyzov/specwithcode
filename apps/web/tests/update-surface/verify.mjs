// Headless screenshots and checks of Settings > Machines > Updates with "Include pre-releases"
// (1730). Build first:
//   node node_modules/vite-plus/bin/vp build --config apps/web/tests/update-surface/vite.config.ts
//   node apps/web/tests/update-surface/verify.mjs /absolute/report-dir
// Always headless. Serves the fixture only; every other request is aborted. Fictional data.
import * as NodeAssert from "node:assert/strict";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const assert = NodeAssert.default;
const { extname, isAbsolute, join, resolve, sep } = NodePath;

const output = process.argv[2];
if (!output || !isAbsolute(output)) {
  console.error("usage: node apps/web/tests/update-surface/verify.mjs /absolute/report-dir");
  process.exit(2);
}
const repository = resolve(".");
if (resolve(output) === repository || resolve(output).startsWith(repository + sep)) {
  console.error("The report directory must be outside the repository.");
  process.exit(2);
}

process.env.PWDEBUG = "0";
const { chromium } = process.env.STUDIO_PLAYWRIGHT_MODULE
  ? await import(NodeURL.pathToFileURL(process.env.STUDIO_PLAYWRIGHT_MODULE).href)
  : NodeModule.createRequire(resolve("apps/server/package.json"))("playwright-core");

const root = resolve(".artifacts/update-surface/site");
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
const NOW = new Date("2026-12-17T17:00:00Z");
const HELP =
  "Pre-releases arrive earlier and may be unstable or incomplete on some platforms. Turning this off never installs an older build.";

const checks = [];
const screenshots = [];
const executablePath = process.env.STUDIO_TEST_CHROMIUM ?? process.env.STUDIO_CHROME;
const browser = await chromium.launch({
  headless: true,
  ...(executablePath ? { executablePath } : {}),
});
let passed = false;
try {
  for (const theme of ["light", "dark"]) {
    const errors = [];
    const context = await browser.newContext({
      reducedMotion: "reduce",
      timezoneId: "America/New_York",
      locale: "en-US",
      colorScheme: theme,
      viewport: { width: 1000, height: 900 },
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
    await page.goto(`${origin}/?theme=${theme}`);
    const machine = (id) => page.locator(`[data-fixture-machine="${id}"]`);
    const prerelease = (id) =>
      machine(id).getByRole("switch", { name: "Include pre-releases", exact: true });
    await prerelease("this-mac").waitFor();
    await page.waitForTimeout(300);
    const file = join(output, `update-surface-${theme}.png`);
    await page.screenshot({ path: file, fullPage: true });
    screenshots.push(file);

    const check = async (name, run) => {
      await run();
      checks.push(`${theme}: ${name}`);
    };
    const state = async (id) => ({
      checked: (await prerelease(id).getAttribute("aria-checked")) === "true",
      disabled: await prerelease(id).isDisabled(),
    });
    await check("one pre-release switch on every card", async () => {
      for (const id of ["this-mac", "office-mac", "build-box", "old-linux"])
        assert.equal(await prerelease(id).count(), 1, id);
    });
    await check("the other update switches show around it on this Mac", async () => {
      for (const name of [
        "Check for updates automatically",
        "Download updates in the background",
        "Install updates automatically",
        "Restart automatically when idle",
        "Pause running work for updates",
      ])
        assert.equal(await machine("this-mac").getByRole("switch", { name }).count(), 1, name);
      await machine("this-mac").getByText("Persi service", { exact: true }).waitFor();
    });
    await check("help text is visible on every card", async () => {
      assert.equal(await page.getByText(HELP, { exact: false }).count(), 4);
    });
    await check("on, running a pre-release: switch on and the note shows", async () => {
      assert.deepEqual(await state("this-mac"), { checked: true, disabled: false });
      const note = machine("this-mac").getByRole("note");
      assert.equal(
        (await note.allInnerTexts()).join("\n"),
        "This machine runs 1.2.6, a pre-release. It stays on it until a newer release is out.",
      );
    });
    await check("off by default on another machine, and no note there", async () => {
      assert.deepEqual(await state("office-mac"), { checked: false, disabled: false });
      assert.equal(await machine("office-mac").getByRole("note").count(), 0);
    });
    await check("on for another machine", async () => {
      assert.deepEqual(await state("build-box"), { checked: true, disabled: false });
      assert.equal(await machine("build-box").getByRole("note").count(), 0);
    });
    await check("unsupported machine: off, disabled, with the reason", async () => {
      assert.deepEqual(await state("old-linux"), { checked: false, disabled: true });
      await machine("old-linux")
        .getByText(
          "Old Linux box runs a Persi version without this setting. Update Old Linux box first.",
        )
        .first()
        .waitFor();
    });
    await check("the switch lines up with the pause switch above it", async () => {
      const pause = await machine("office-mac")
        .getByRole("switch", { name: "Pause running work for updates" })
        .boundingBox();
      const own = await prerelease("office-mac").boundingBox();
      assert.ok(pause && own);
      assert.ok(Math.abs(pause.x + pause.width - (own.x + own.width)) < 1, "right edges");
      assert.ok(own.y > pause.y, "below the pause row");
    });
    await check("no sideways scroll", async () => {
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
        false,
      );
    });
    if (theme === "light") {
      await check("turning it off on this Mac checks the app and the service", async () => {
        await prerelease("this-mac").click();
        await page.waitForFunction(() => window.fixtureChecks.app === 1);
        assert.deepEqual(await page.evaluate(() => window.fixtureChecks), {
          app: 1,
          service: 1,
        });
        assert.equal((await state("this-mac")).checked, false);
      });
      await check("changing another machine checks nothing here", async () => {
        await prerelease("office-mac").click();
        await page.waitForTimeout(200);
        assert.equal((await state("office-mac")).checked, true);
        assert.deepEqual(await page.evaluate(() => window.fixtureChecks), {
          app: 1,
          service: 1,
        });
      });
    }
    await check("no page errors", async () => assert.deepEqual(errors, []));
    await context.close();
  }
  passed = true;
} finally {
  await browser.close();
  server.close();
}
for (const name of checks) console.log(`ok: ${name}`);
for (const file of screenshots) console.log(`screenshot: ${file}`);
console.log(passed ? "passed" : "failed");
