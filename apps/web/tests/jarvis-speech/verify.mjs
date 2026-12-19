// Headless screenshots and text checks of Speech to text in Settings > Persi Jarvis, with the
// local speech model in each state where it is offered. Run after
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
const PRICE = "Audio costs $0.017 per minute, outside the session cap.";
const OPENAI_LABEL = "OpenAI real-time transcription (GPT-Live Transcribe)";
const NEVER_AUDIO = "Audio, Persi's own windows and password fields are never sent.";
const SENDS_AUDIO =
  "The microphone audio of each spoken request goes to OpenAI for speech to text. Persi's own windows and password fields are never sent.";
const SPEECH_AGAIN = "Your speech settings changed. Review them and agree again.";
const PLANNER = "Uses the OpenAI API key saved for the model.";
const NO_KEY = "Until then, speech recognition runs on this Mac.";
const LOCAL = "On this Mac (local model)";
const MISSING =
  "The local speech model is missing. Speech recognition on this Mac is used until it is downloaded again.";
const NOT_PUBLISHED =
  "This model is no longer published where the app expects it. Update Persi to download it.";
const LIVE_LABEL = "GPT-Live voice";
const LIVE_PRICE =
  "$0.05 a minute while the session is open, billed to your OpenAI API key, not your ChatGPT plan. It counts toward the spend cap per session.";
const LIVE_AUDIO =
  "Microphone audio streams to OpenAI GPT-Live for the whole open session, not only during requests. Persi's replies, which describe the screen, go to OpenAI as text to be spoken.";
const SPEED = ["Fastest", "fastest", "faster", "speed", "Experimental", "experimental", "Beta"];
const STATES = {
  "flag-off": {
    expect: ["Speech to text", "On this Mac", "Your audio never leaves this Mac.", "Speak replies"],
    reject: ["OpenAI", "radio"],
  },
  "on-this-mac": {
    expect: ["On this Mac", OPENAI_LABEL, "does not cover it", PRICE, "radio"],
    reject: ["OpenAI API key for speech"],
    checked: "On this Mac",
  },
  "on-this-mac-saved-key": {
    expect: [
      "OpenAI API key for speech",
      "Saved",
      "Remove",
      "Not used now: speech runs on this Mac.",
    ],
    reject: [FALLBACK],
    checked: "On this Mac",
  },
  "openai-no-key": {
    expect: ["OpenAI API key for speech", "No key saved", NO_KEY, FALLBACK, PRICE],
    reject: [PLANNER],
    checked: OPENAI_LABEL,
  },
  "openai-on-plan": {
    expect: [
      NO_KEY,
      "Your ChatGPT plan keeps running the model. It cannot pay for this transcription choice",
      "It is not a GPT-Live voice conversation",
      "Create an OpenAI API key",
      "What a ChatGPT plan covers in other apps",
    ],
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
  // GPT-Live voice (1953) with its build switch forced on: never chosen by default, its price
  // line beside it, the model picker only once it is chosen.
  "live-on-this-mac": {
    expect: ["On this Mac", OPENAI_LABEL, LIVE_LABEL, LIVE_PRICE],
    reject: ["GPT-Live model", "OpenAI API key for speech", ...SPEED],
    checked: "On this Mac",
  },
  "live-voice": {
    expect: [
      LIVE_LABEL,
      LIVE_PRICE,
      "GPT-Live model",
      "GPT-Live 1.2",
      "Recommended",
      "GPT-Live 1.1",
      "OpenAI API key for speech",
      PLANNER,
      "OpenAI bills at least 15 seconds of every session.",
    ],
    reject: [FALLBACK, ...SPEED],
    checked: LIVE_LABEL,
    // The model picker works from the keyboard and keeps focus inside it.
    after: async (page, where) => {
      const group = page.locator("#live-agent-live-model");
      await group.locator("[role=radio][aria-checked=true]").focus();
      await page.keyboard.press("ArrowDown");
      await page.waitForTimeout(100);
      const picked = await group
        .locator("label", { has: page.locator("[aria-checked=true]") })
        .innerText()
        .catch(() => "");
      if (!picked.includes("GPT-Live 1.1")) problems.push(`${where}: arrow picked "${picked}"`);
      const inside = await page.evaluate(
        () => !!document.activeElement?.closest("#live-agent-live-model"),
      );
      if (!inside) problems.push(`${where}: focus left the model picker`);
    },
  },
  "consent-live": {
    expect: [
      "Who receives your screen, audio and replies",
      "OpenAI GPT-Live",
      LIVE_AUDIO,
      LIVE_PRICE,
    ],
    reject: [NEVER_AUDIO, SENDS_AUDIO, ...SPEED],
    checked: LIVE_LABEL,
  },
  // The local speech model (1923) beside the Mac's recognizer, cloud speech off. `local` is the
  // model's state in the stand-in host; `localDisabled` whether its option can be chosen yet.
  "local-absent": {
    query: "state=flag-off&localmodel=absent",
    expect: [LOCAL, "NVIDIA Parakeet", "Needs a one-time 671 MB download.", "Download"],
    reject: ["OpenAI", MISSING],
    checked: "Apple speech recognition",
    localDisabled: true,
    // Download is the only way a download starts; one click asks the host once.
    after: async (page, where) => {
      await page.getByRole("button", { name: "Download", exact: true }).click();
      await page.getByRole("progressbar").waitFor({ timeout: 3_000 });
      const calls = await page.evaluate(() => window.__localSpeech);
      if (calls?.download !== 1) problems.push(`${where}: download asked ${calls?.download} times`);
    },
  },
  "local-partial": {
    query: "state=flag-off&localmodel=partial",
    expect: [LOCAL, "Stopped at 288 MB of 671 MB. Download continues from there.", "Download"],
    reject: [MISSING],
    localDisabled: true,
  },
  "local-downloading": {
    query: "state=flag-off&localmodel=downloading",
    expect: [LOCAL, "42% of 671 MB", "Cancel"],
    reject: [MISSING],
    localDisabled: true,
  },
  "local-verifying": {
    query: "state=flag-off&localmodel=verifying",
    expect: [LOCAL, "Checking the download"],
    reject: ["Cancel", "Download"],
    localDisabled: true,
  },
  "local-failed": {
    query: "state=flag-off&localmodel=failed",
    expect: [LOCAL, NOT_PUBLISHED, "Try again"],
    reject: ["connection", "Connection"],
    localDisabled: true,
    error: NOT_PUBLISHED,
  },
  "local-ready": {
    query: "state=flag-off&localmodel=ready",
    expect: [LOCAL, "Uses 671 MB.", "Downloaded to this Mac.", "Remove"],
    reject: [MISSING, "Needs a one-time"],
    checked: "Apple speech recognition",
    localDisabled: false,
  },
  "local-ready-in-use": {
    query: "state=flag-off&localmodel=ready&localsaved=1",
    expect: [LOCAL, "Uses 671 MB."],
    reject: [MISSING, "Remove"],
    checked: "NVIDIA Parakeet",
    localDisabled: false,
  },
  "local-missing": {
    query: "state=flag-off&localmodel=absent&localsaved=1",
    expect: [MISSING, "Download"],
    localDisabled: true,
  },
  "local-no-access": {
    query: "state=flag-off&localmodel=absent&localscope=read",
    expect: [LOCAL, "Your access to this Mac does not include downloading the model."],
    reject: ["Download"],
    localDisabled: true,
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
    await page.goto(`${origin}/?${spec.query ?? `state=${state}`}&theme=${theme}`);
    await page.locator("#live-agent-speech").waitFor({ timeout: 15_000 });
    await page.waitForTimeout(300);
    const text = await page.evaluate(() => document.body.innerText);
    const radios = await page.locator("#live-agent-speech [role=radio]").count();
    const seen = (want) => (want === "radio" ? radios > 0 : text.includes(want));
    for (const want of spec.expect)
      if (!seen(want)) problems.push(`${theme} ${state}: missing "${want}"`);
    for (const reject of spec.reject ?? [])
      if (seen(reject)) problems.push(`${theme} ${state}: unexpected "${reject}"`);
    if (spec.checked) {
      const checked = await page
        .locator("#live-agent-speech label", { has: page.locator("[aria-checked=true]") })
        .innerText()
        .catch(() => "");
      if (!checked.includes(spec.checked))
        problems.push(`${theme} ${state}: selected "${checked}", want "${spec.checked}"`);
    }
    if (spec.localDisabled !== undefined) {
      const radio = page
        .locator("#live-agent-speech label", { hasText: LOCAL })
        .locator("[role=radio]");
      const disabled =
        (await radio.getAttribute("aria-disabled").catch(() => null)) === "true" ||
        (await radio.getAttribute("data-disabled").catch(() => null)) !== null;
      if (disabled !== spec.localDisabled)
        problems.push(`${theme} ${state}: local option disabled ${disabled}`);
    }
    if (spec.error) {
      const color = await page
        .getByText(spec.error)
        .evaluate((el) => el.className)
        .catch(() => "");
      if (!color.includes("text-error-foreground"))
        problems.push(`${theme} ${state}: the error is not in the error colour`);
    }
    const sideways = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    if (sideways) problems.push(`${theme} ${state}: scrolls sideways`);
    if (errors.length) problems.push(`${theme} ${state}: ${errors.join("; ")}`);
    const file = NodePath.join(output, `jarvis-speech-${state}-${theme}.png`);
    await page.screenshot({ path: file, fullPage: true });
    shots.push(file);
    if (spec.after) await spec.after(page, `${theme} ${state}`);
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
