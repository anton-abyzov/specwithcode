// Headless screenshots and text checks of Settings > Persi > Writing style (1903). Run after building:
//   node node_modules/vite-plus/bin/vp build --config apps/web/tests/writing-style/vite.config.ts
//   node apps/web/tests/writing-style/verify.mjs /absolute/owned/report-dir
// Set STUDIO_TEST_CHROMIUM (or STUDIO_CHROME) to a headless Chromium. Exits non-zero
// when a scene misses an expected text or throws.
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { OLD_NAME } from "../../../../scripts/brand/persi-rename.mjs";

const { chromium } = process.env.STUDIO_PLAYWRIGHT_MODULE
  ? await import(NodeURL.pathToFileURL(process.env.STUDIO_PLAYWRIGHT_MODULE).href)
  : NodeModule.createRequire(NodePath.resolve("apps/server/package.json"))("playwright-core");
const site = NodePath.resolve(".artifacts/writing-style/site");
const output = NodePath.resolve(process.argv[2] ?? ".artifacts/writing-style/evidence");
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
  empty: {
    height: 700,
    expect: [
      "Writing style",
      "Persi can learn how you write from messages you sent",
      "nothing is sent to a model to learn",
      "Reference my writing style",
      "Learn from",
      "Gmail (sent mail)",
      "Slack (your messages in channels)",
      "Google account is not connected. Set up Google account",
      "Learn now",
      "Turn on the switch first.",
      "Nothing learned yet. Turn on Reference my writing style, then press Learn now.",
    ],
    reject: ["Delete profile", "Style guide", "Studio", OLD_NAME],
    disabled: ["Learn now"],
  },
  learned: {
    height: 900,
    expect: [
      "Gmail: 42 messages used.",
      "Slack: 57 messages used.",
      "Learned ",
      "Email",
      "robin@example.test · 42 messages",
      "Chat messages",
      "Northwind · 57 messages",
      "Style guide",
      "Edited by you",
      "Examples",
      "looks good, merging after lunch",
      "Remove",
      "Delete profile",
    ],
    reject: ["Nothing learned yet", "Turn on the switch first.", "Studio", OLD_NAME],
    disabled: [],
  },
};

const problems = [];
for (const theme of ["light", "dark"]) {
  for (const [scene, spec] of Object.entries(SCENES)) {
    const page = await browser.newPage({
      viewport: { width: 900, height: spec.height },
      deviceScaleFactor: 2,
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    await page.goto(`${origin}/?scene=${scene}&theme=${theme}`);
    await page.locator("#root > *").first().waitFor({ timeout: 15_000 });
    // Fonts settle.
    await page.waitForTimeout(300);
    const text = await page.evaluate(() => document.body.innerText);
    for (const expected of spec.expect) {
      if (!text.includes(expected)) problems.push(`${theme} ${scene}: missing "${expected}"`);
    }
    for (const rejected of spec.reject) {
      if (text.includes(rejected)) problems.push(`${theme} ${scene}: unexpected "${rejected}"`);
    }
    for (const label of spec.disabled) {
      const disabled = await page.getByRole("button", { name: label, exact: true }).isDisabled();
      if (!disabled) problems.push(`${theme} ${scene}: "${label}" should be disabled`);
    }
    if (errors.length) problems.push(`${theme} ${scene}: ${errors.join("; ")}`);
    await page.screenshot({
      path: NodePath.join(output, `writing-style-${scene}-${theme}.png`),
      fullPage: true,
    });
    console.log(theme, scene, JSON.stringify(text.split("\n").filter(Boolean).slice(0, 40)));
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
