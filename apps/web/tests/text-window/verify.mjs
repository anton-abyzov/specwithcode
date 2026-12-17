// Headless screenshots and checks of the Persi Jarvis text window settings (1909). Run after building:
//   node node_modules/vite-plus/bin/vp build --config apps/web/tests/text-window/vite.config.ts
//   node apps/web/tests/text-window/verify.mjs /absolute/owned/report-dir
// Set STUDIO_TEST_CHROMIUM (or STUDIO_CHROME) to a headless Chromium. Exits non-zero
// when a scene misses an expected text or throws.
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const { chromium } = process.env.STUDIO_PLAYWRIGHT_MODULE
  ? await import(NodeURL.pathToFileURL(process.env.STUDIO_PLAYWRIGHT_MODULE).href)
  : NodeModule.createRequire(NodePath.resolve("apps/server/package.json"))("playwright-core");
const site = NodePath.resolve(".artifacts/text-window/site");
const output = NodePath.resolve(process.argv[2] ?? ".artifacts/text-window/evidence");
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

/** Each scene: the texts it must show and those it must not. */
const SCENES = {
  default: {
    expect: [
      "Text window",
      "Off by default. A separate window with Persi Jarvis's replies and your request",
      "Text window font",
      "System",
      "Text window size",
      "Points, from 12 to 160.",
      "Reset text window",
      "Reset",
    ],
    reject: ["Studio", "SpecWithCode", "Font name"],
    checked: false,
  },
  custom: {
    expect: ["Text window", "Installed font…", "Reset text window"],
    reject: ["Studio", "SpecWithCode"],
    checked: true,
  },
};

const problems = [];
for (const theme of ["light", "dark"]) {
  for (const [scene, spec] of Object.entries(SCENES)) {
    const page = await browser.newPage({
      viewport: { width: 900, height: 520 },
      deviceScaleFactor: 2,
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    await page.goto(`${origin}/?scene=${scene}&theme=${theme}`);
    await page.locator("#root > *").first().waitFor({ timeout: 15_000 });
    await page.waitForTimeout(300);
    const text = await page.evaluate(() => document.body.innerText);
    for (const expected of spec.expect) {
      if (!text.includes(expected)) problems.push(`${theme} ${scene}: missing "${expected}"`);
    }
    for (const rejected of spec.reject) {
      if (text.includes(rejected)) problems.push(`${theme} ${scene}: unexpected "${rejected}"`);
    }
    const toggle = page.getByRole("switch", { name: "Text window", exact: true });
    if ((await toggle.getAttribute("aria-checked")) !== String(spec.checked))
      problems.push(`${theme} ${scene}: switch should be ${spec.checked ? "on" : "off"}`);
    const size = page.getByRole("textbox", { name: "Text window size" });
    if (scene === "custom") {
      if ((await page.getByRole("textbox", { name: "Font name" }).inputValue()) !== "Georgia")
        problems.push(`${theme} ${scene}: font name should read Georgia`);
      if ((await size.inputValue()) !== "96")
        problems.push(`${theme} ${scene}: size should read 96`);
    }
    await page.screenshot({
      path: NodePath.join(output, `text-window-settings-${scene}-${theme}.png`),
      fullPage: true,
    });
    if (scene === "default" && theme === "light") {
      // Live use: turn it on, type a large size, then reset.
      await toggle.click();
      await size.fill("120");
      await size.press("Enter");
      await page.getByRole("button", { name: "Reset", exact: true }).click();
      const saved = await page.evaluate(() => window.saved);
      const want = [
        { textWindow: true },
        { textSize: 120 },
        { textFont: "system", textSize: 22, textReset: 1 },
      ];
      if (JSON.stringify(saved) !== JSON.stringify(want))
        problems.push(`saves: ${JSON.stringify(saved)}`);
      await page.screenshot({
        path: NodePath.join(output, "text-window-settings-after-use-light.png"),
        fullPage: true,
      });
    }
    if (errors.length) problems.push(`${theme} ${scene}: ${errors.join("; ")}`);
    console.log(theme, scene, JSON.stringify(text.split("\n").filter(Boolean)));
    await page.close();
  }
}
await browser.close();
server.close();
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`ok: screenshots in ${output}`);
