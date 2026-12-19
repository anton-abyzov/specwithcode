// Headless screenshots and text checks of Who does what in Settings > Persi Jarvis: the three
// jobs, each mark inside its job, and the two Change buttons in their usual Tab order. Run after
// building:
//   node node_modules/vite-plus/bin/vp build --config apps/web/tests/jarvis-model-roles/vite.config.ts --outDir /abs/site
//   node apps/web/tests/jarvis-model-roles/verify.mjs /abs/site /abs/screenshots
// Set STUDIO_TEST_CHROMIUM (or STUDIO_CHROME) to a headless Chromium, or let playwright-core
// find its own. Exits non-zero when a state misses an expected text, shows a rejected one,
// scrolls sideways, throws, changes the Tab order, or a screenshot is missing.
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const { chromium } = process.env.STUDIO_PLAYWRIGHT_MODULE
  ? await import(NodeURL.pathToFileURL(process.env.STUDIO_PLAYWRIGHT_MODULE).href)
  : NodeModule.createRequire(NodePath.resolve("apps/server/package.json"))("playwright-core");
const [siteArg, outputArg] = process.argv.slice(2);
if (!siteArg || !outputArg || !NodePath.isAbsolute(siteArg) || !NodePath.isAbsolute(outputArg)) {
  console.error("usage: verify.mjs <absolute site directory> <absolute output directory>");
  process.exit(2);
}
const site = NodePath.resolve(siteArg);
const output = NodePath.resolve(outputArg);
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
// Headless only: a launch failure is reported, never retried with a visible window.
const browser = await chromium.launch({
  headless: true,
  ...(executablePath ? { executablePath } : {}),
});

const NOTE =
  "Voice models listen and talk, but they cannot see your screen or act, so they cannot plan.";
const JOBS = ["Plans and acts", "Hears you", "Speaks", "Action risk check"];
const APPLE = "Apple speech on this Mac";
const STATES = {
  "openai-key": {
    expect: [
      NOTE,
      ...JOBS,
      "GPT-6.1 Terra with your OpenAI key",
      "About 1.7 s a step in testing.",
      APPLE,
      "Off",
    ],
    marks: { model: "recommended", hears: "default", speaks: "default" },
  },
  "chatgpt-plan": {
    expect: [NOTE, "GPT-6.1 Terra, Faster on your ChatGPT plan", APPLE, "Same model"],
    marks: { model: "recommended", hears: "default", speaks: "default" },
  },
  "plan-openai-speech": {
    expect: [
      "OpenAI transcription (GPT-Live Transcribe)",
      "Paid with your OpenAI API key, $0.017 a minute.",
      "Your Mac voice",
    ],
    reject: [APPLE],
    marks: { model: "recommended", hears: null, speaks: null },
  },
  "plan-other-model": {
    expect: ["GPT-6.2 Sol on your ChatGPT plan", "GPT-6.1 Terra is recommended for it."],
    marks: { model: null },
  },
  claude: {
    expect: [
      "Claude Sonnet 5.5 with your Anthropic key",
      "GPT-6.1 Terra is recommended for it. About 1.7 s a step in testing.",
    ],
    marks: { model: null },
  },
  "own-server": {
    expect: ["llava on your own server"],
    marks: { model: null },
  },
};
// Never in this block: a bare mark, a speed claim (Faster is a plan speed name), or another
// product's name.
const NEVER = [
  /^Recommended$/m,
  /\bfast(est)?\b/i,
  /Studio|SpecWithCode|experimental|beta/i, // persi-rename-keep
  /\u2014/,
];
const TAB = ["Change the planning model", "Change Action risk check"];

const problems = [];
const shots = [];
for (const theme of ["light", "dark"]) {
  for (const [state, spec] of Object.entries(STATES)) {
    const page = await browser.newPage({
      viewport: { width: 760, height: 640 },
      deviceScaleFactor: 2,
      colorScheme: theme,
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    await page.goto(`${origin}/?state=${state}&theme=${theme}`);
    await page.locator("#live-agent-glance").waitFor({ timeout: 15_000 });
    await page.waitForTimeout(300);
    const text = await page.locator("#live-agent-glance").innerText();
    for (const want of spec.expect)
      if (!text.includes(want)) problems.push(`${theme} ${state}: missing "${want}"`);
    for (const reject of spec.reject ?? [])
      if (text.includes(reject)) problems.push(`${theme} ${state}: unexpected "${reject}"`);
    for (const never of NEVER)
      if (never.test(text)) problems.push(`${theme} ${state}: shows ${never}`);
    for (const [row, mark] of Object.entries(spec.marks)) {
      const seen = await page
        .locator(`[data-glance="${row}"] [data-mark]`)
        .getAttribute("data-mark", { timeout: 500 })
        .catch(() => null);
      if (seen !== mark) problems.push(`${theme} ${state}: ${row} mark ${seen}, want ${mark}`);
    }
    // The recommended mark says its job.
    const recommended = await page.locator('[data-mark="recommended"]').allInnerTexts();
    if (recommended.some((label) => label !== "Recommended for planning"))
      problems.push(`${theme} ${state}: mark reads ${JSON.stringify(recommended)}`);
    // Tab reaches only the two Change buttons, model first.
    const order = [];
    await page.evaluate(() => document.body.focus());
    for (let i = 0; i < TAB.length + 1; i++) {
      await page.keyboard.press("Tab");
      order.push(
        await page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? null),
      );
    }
    if (JSON.stringify(order.slice(0, TAB.length)) !== JSON.stringify(TAB) || order[TAB.length])
      problems.push(`${theme} ${state}: Tab order ${JSON.stringify(order)}`);
    const sideways = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    if (sideways) problems.push(`${theme} ${state}: scrolls sideways`);
    if (errors.length) problems.push(`${theme} ${state}: ${errors.join("; ")}`);
    await page.evaluate(() => document.activeElement?.blur());
    const file = NodePath.join(output, `jarvis-model-roles-${state}-${theme}.png`);
    await page.screenshot({ path: file, fullPage: true });
    shots.push(file);
    console.log(theme, state, JSON.stringify(text.split("\n").filter(Boolean)));
    await page.close();
  }
}
await browser.close();
server.close();
for (const file of shots) {
  const size = await NodeFSP.stat(file)
    .then((s) => s.size)
    .catch(() => 0);
  if (size === 0) problems.push(`missing screenshot ${file}`);
}
if (shots.length !== Object.keys(STATES).length * 2) problems.push("not every state was shot");
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`ok: ${shots.length} screenshots in ${output}`);
