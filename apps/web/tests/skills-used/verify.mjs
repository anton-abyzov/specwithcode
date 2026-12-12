// Headless screenshots and text checks of the skills a thread used (1781). Run after building:
//   node node_modules/vite-plus/bin/vp build --config apps/web/tests/skills-used/vite.config.ts
//   node apps/web/tests/skills-used/verify.mjs /absolute/owned/report-dir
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
const site = NodePath.resolve(".artifacts/skills-used/site");
const output = NodePath.resolve(process.argv[2] ?? ".artifacts/skills-used/evidence");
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

/** Each scene: whether to open the header menu, the texts it must show and those it must not. */
const SCENES = {
  activity: {
    open: true,
    expect: [
      "Implementation",
      "GPT-6.3 Astra",
      "8 runs",
      "Fable 5.2",
      "Fallback",
      "Adversarial review",
      "Gemini 4 Neon",
      "Antigravity",
      "2 runs",
      "Skills used",
      "check-diff",
    ],
    reject: ["No linked review", "Model history not recorded"],
  },
  imported: {
    open: true,
    expect: ["Model history not recorded", "Review history not recorded"],
    reject: ["No linked review", "No runs yet"],
  },
  menu: {
    open: true,
    expect: [
      "Skills used",
      "Model history unavailable",
      "Showing the most recent uses.",
      "Used",
      "sw-review",
      "2 versions",
      "v3.2.0",
      "v3.1.1",
      "4f9c2e7",
      "a1b2c3d",
      "Worker: Review the settings change",
      "Subagent: Explore the tests",
      "This thread",
      "version not recorded",
      "no version",
      "Gemini CLI",
      "3 times",
      "Read",
      "The agent read the skill file. Some agents give no other signal.",
      "docs-style",
    ],
    reject: ["No skill use recorded"],
  },
  empty: {
    open: true,
    expect: [
      "Skills used",
      "No skill use recorded",
      "Some agents give no signal when they load a skill.",
      "No runs yet",
      "No linked review",
    ],
    reject: ["sw-review", "none"],
  },
  timeline: {
    open: false,
    expect: ["Skill sw-review", "v3.1.1", "Activated plan-writer", "77e01d9"],
    reject: [],
  },
  board: {
    open: false,
    expect: [
      "Skills",
      "sw-review",
      "v3.2.0",
      "v3.1.1",
      "2 threads",
      "plan-writer",
      "docs-style",
      "version not recorded",
      "No skill use recorded",
    ],
    reject: [],
  },
};

const problems = [];
for (const theme of ["light", "dark"]) {
  for (const [scene, spec] of Object.entries(SCENES)) {
    const page = await browser.newPage({
      viewport: { width: 760, height: scene === "menu" || scene === "activity" ? 760 : 420 },
      deviceScaleFactor: 2,
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    await page.goto(`${origin}/?scene=${scene}&theme=${theme}`);
    await page.locator("#root > *").first().waitFor({ timeout: 15_000 });
    if (spec.open) {
      await page.locator("[data-skills-used]").click();
      await page.locator("[data-skills-used-panel]").waitFor({ timeout: 5_000 });
    }
    // Popovers and fonts settle.
    await page.waitForTimeout(500);
    const text = await page.evaluate(() => document.body.innerText);
    // Headings set in capitals by CSS keep their own case in the DOM text.
    const content = await page.evaluate(() => document.body.textContent ?? "");
    const lines = text.split("\n").map((line) => line.trim());
    for (const expected of spec.expect) {
      if (!text.includes(expected) && !content.includes(expected))
        problems.push(`${theme} ${scene}: missing "${expected}"`);
    }
    for (const rejected of spec.reject) {
      // A bare word is rejected only as a whole line, so "none" never matches inside a sentence.
      const found = /\s/.test(rejected) ? text.includes(rejected) : lines.includes(rejected);
      if (found) problems.push(`${theme} ${scene}: unexpected "${rejected}"`);
    }
    if (spec.open) {
      const label = await page.locator("[data-skills-used]").getAttribute("aria-label");
      const skillCount = scene === "menu" ? 3 : scene === "activity" ? 2 : 0;
      const want = "Models and reviews. Skills used" + (skillCount ? `: ${skillCount} skills` : "");
      if (label !== want)
        problems.push(`${theme} ${scene}: button label "${label}", want "${want}"`);
    }
    if (errors.length) problems.push(`${theme} ${scene}: ${errors.join("; ")}`);
    await page.screenshot({ path: NodePath.join(output, `skills-used-${scene}-${theme}.png`) });
    console.log(theme, scene, JSON.stringify(lines.filter(Boolean).slice(0, 60)));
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
