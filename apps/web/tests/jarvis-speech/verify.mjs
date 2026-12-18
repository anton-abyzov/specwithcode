// Headless screenshots and text checks of Speech to text in Settings > Persi Jarvis. Run after
// building:
//   node node_modules/vite-plus/bin/vp build --config apps/web/tests/jarvis-speech/vite.config.ts --outDir /abs/site
//   node apps/web/tests/jarvis-speech/verify.mjs /abs/site /abs/screenshots
// Set STUDIO_TEST_CHROMIUM (or STUDIO_CHROME) to a headless Chromium, or let playwright-core
// find its own. Exits non-zero when a state misses an expected text, shows a rejected one,
// scrolls sideways, throws, or a screenshot is missing.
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

const FALLBACK =
  "When OpenAI cannot transcribe a request, Persi Jarvis uses speech recognition on this Mac for that request and shows a note.";
const PRICE =
  "OpenAI lists $0.017 per minute of audio. It does not count toward the spend cap per session.";
const OPENAI_LABEL = "OpenAI real-time transcription (GPT-Live Transcribe)";
const NEVER_AUDIO = "Audio, Persi's own windows and password fields are never sent.";
const SENDS_AUDIO =
  "The microphone audio of each spoken request goes to OpenAI for speech to text. Persi's own windows and password fields are never sent.";
const SPEECH_AGAIN = "You changed where speech becomes text. Agree again.";
const PLANNER = "Uses the OpenAI API key saved above.";
const NO_KEY = "Until then Persi Jarvis uses speech recognition on this Mac.";
const STATES = {
  "flag-off": {
    expect: ["Speech to text", "On this Mac", "Your audio never leaves this Mac.", "Speak replies"],
    reject: ["OpenAI", "radio"],
  },
  "on-this-mac": {
    expect: ["On this Mac", OPENAI_LABEL, "does not cover it", "radio"],
    reject: ["OpenAI API key for speech", PRICE],
    checked: "On this Mac",
  },
  "on-this-mac-saved-key": {
    expect: [
      "OpenAI API key for speech",
      "Saved",
      "Remove",
      "Not used now: speech runs on this Mac.",
    ],
    reject: [PRICE, FALLBACK],
    checked: "On this Mac",
  },
  "openai-no-key": {
    expect: ["OpenAI API key for speech", "No key saved", NO_KEY, FALLBACK, PRICE],
    reject: [PLANNER],
    checked: OPENAI_LABEL,
  },
  "openai-planner-key": {
    expect: ["OpenAI API key for speech", PLANNER, FALLBACK, PRICE],
    reject: [NO_KEY],
    checked: OPENAI_LABEL,
  },
  "openai-own-key": {
    expect: ["OpenAI API key for speech", "Saved", "Speech uses this key.", "Remove", PRICE],
    reject: [NO_KEY, PLANNER],
    checked: OPENAI_LABEL,
  },
  "consent-on-this-mac": {
    expect: ["Who receives your screen", NEVER_AUDIO, "Agree and allow"],
    reject: [SENDS_AUDIO, SPEECH_AGAIN],
    checked: "On this Mac",
  },
  "consent-openai": {
    expect: ["Who receives your screen", SENDS_AUDIO, SPEECH_AGAIN, "Agree and allow"],
    reject: [NEVER_AUDIO],
    checked: OPENAI_LABEL,
  },
};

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
    await page.locator("#live-agent-speech").waitFor({ timeout: 15_000 });
    await page.waitForTimeout(300);
    const text = await page.evaluate(() => document.body.innerText);
    const radios = await page.locator("#live-agent-speech [role=radio]").count();
    const seen = (want) => (want === "radio" ? radios > 0 : text.includes(want));
    for (const want of spec.expect)
      if (!seen(want)) problems.push(`${theme} ${state}: missing "${want}"`);
    for (const reject of spec.reject)
      if (seen(reject)) problems.push(`${theme} ${state}: unexpected "${reject}"`);
    if (spec.checked) {
      const checked = await page
        .locator("#live-agent-speech label", { has: page.locator("[aria-checked=true]") })
        .innerText()
        .catch(() => "");
      if (!checked.includes(spec.checked))
        problems.push(`${theme} ${state}: selected "${checked}", want "${spec.checked}"`);
    }
    const sideways = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    if (sideways) problems.push(`${theme} ${state}: scrolls sideways`);
    if (errors.length) problems.push(`${theme} ${state}: ${errors.join("; ")}`);
    const file = NodePath.join(output, `jarvis-speech-${state}-${theme}.png`);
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
