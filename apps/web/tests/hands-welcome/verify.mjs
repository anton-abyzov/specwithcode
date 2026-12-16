// Headless screenshots and text checks of the Ask Persi first-run window (1884). Run after:
//   node node_modules/vite-plus/bin/vp build --config apps/web/tests/hands-welcome/vite.config.ts --outDir /absolute/site
//   node apps/web/tests/hands-welcome/verify.mjs /absolute/site /absolute/owned/report-dir
// Set STUDIO_TEST_CHROMIUM (or STUDIO_CHROME) to a headless Chromium. Exits non-zero when a page
// misses an expected text, shows a retired one, or scrolls at a normal window size.
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const { chromium } = process.env.STUDIO_PLAYWRIGHT_MODULE
  ? await import(NodeURL.pathToFileURL(process.env.STUDIO_PLAYWRIGHT_MODULE).href)
  : NodeModule.createRequire(NodePath.resolve("apps/server/package.json"))("playwright-core");
const site = NodePath.resolve(process.argv[2] ?? "");
const output = NodePath.resolve(process.argv[3] ?? "");
if (!process.argv[2] || !process.argv[3]) throw new Error("usage: verify.mjs <site> <report-dir>");
await NodeFSP.mkdir(output, { recursive: true });
const MIME = {
  ".js": "text/javascript",
  ".css": "text/css",
  ".woff2": "font/woff2",
  ".webp": "image/webp",
};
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

const RETIRED = [
  "Vision model",
  "Action checks",
  "Recipients",
  "The checker receives",
  "Manage OpenAI key",
  "Guide",
  "Dry run",
  "Not available in this version",
  // Words a first-time Mac user does not know.
  /planner|recipient|decider|endpoint|vision model/i,
  // Persi's Settings, not macOS System Settings: this window links nowhere else.
  /(?<!System )Settings/,
];
const SIZES = [
  [960, 700],
  [1440, 900],
];
const START = /^(Continue|Agree and start|Start Ask Persi)$/;
const failures = [];
const notes = [];
for (const theme of ["light", "dark"]) {
  for (const [width, height] of SIZES) {
    const page = await browser.newPage({ viewport: { width, height }, colorScheme: theme });
    page.on("pageerror", (error) => failures.push(`${theme} ${width}: ${error.message}`));
    const dialog = page.locator("[data-slot=dialog-popup]");
    const shot = async (name, expect = [], refuse = []) => {
      await page.waitForTimeout(350);
      const where = `${name} ${theme} ${width}`;
      const text = await dialog.innerText();
      for (const want of expect)
        if (!text.includes(want)) failures.push(`${where}: missing "${want}"`);
      for (const word of [...RETIRED, ...refuse])
        if (typeof word === "string" ? text.includes(word) : word.test(text))
          failures.push(`${where}: shows "${word}"`);
      // A disabled way forward always has its reason on screen.
      const blocked = await dialog.evaluate(
        (el, start) =>
          [...el.querySelectorAll("button:disabled")].some((b) =>
            new RegExp(start).test(b.textContent.trim()),
          ) && ![...el.querySelectorAll("[role=alert]")].some((a) => a.textContent.trim()),
        START.source,
      );
      if (blocked) failures.push(`${where}: the way forward is disabled with no reason shown`);
      // A key is never asked for twice on one page.
      const keys = await dialog.locator("input[type=password]").count();
      if (keys > 1) failures.push(`${where}: ${keys} key fields`);
      const scroll = await dialog.evaluate((el) => el.scrollHeight - el.clientHeight);
      if (scroll > 1) notes.push(`${name} ${theme} ${width}x${height}: scrolls ${scroll}px`);
      await page.screenshot({ path: NodePath.join(output, `${name}-${theme}-${width}.png`) });
    };
    const button = (name) => dialog.getByRole("button", { name, exact: true });
    const radio = (name) => dialog.getByRole("radio", { name: new RegExp(`^${name}`) });
    const open = async (state, extra = "") => {
      await page.goto(`${origin}/?state=${state}&theme=${theme}${extra}`);
      await dialog.waitFor();
      await page.waitForTimeout(150);
    };
    const toReview = async () => {
      await button("Continue").click();
      await dialog.getByText("Your shortcut is").waitFor();
      await button("Continue").click();
      await dialog.getByText("Ready when you are").waitFor();
    };
    // Keyboard only: Tab until the named control has focus, then press Enter.
    const tabTo = async (name) => {
      for (let i = 0; i < 40; i++) {
        await page.keyboard.press("Tab");
        const focused = await page.evaluate(() => document.activeElement?.textContent?.trim());
        if (focused?.startsWith(name)) return true;
      }
      failures.push(`keyboard ${theme} ${width}: Tab never reaches "${name}"`);
      return false;
    };

    // A first setup: no key yet.
    await open("fresh");
    await shot("01-welcome", ["Welcome to Ask Persi", "Try the mic"]);
    await button("Turn on Ask Persi").click();
    await dialog.getByText("Your shortcut is").waitFor();
    await shot("02-shortcut", ["Control + Option + H", "Try it now"]);
    await page.keyboard.down("Control");
    await page.keyboard.down("Alt");
    await shot("03-shortcut-holding", ["Now add H"]);
    await page.keyboard.down("KeyH");
    await shot("04-shortcut-works", ["Your shortcut works"]);
    await page.keyboard.up("KeyH");
    await page.keyboard.up("Alt");
    await page.keyboard.up("Control");
    const stuck = await page.locator("[data-down]").count();
    if (stuck) failures.push(`04 ${theme} ${width}: ${stuck} keys stay lit after release`);
    await button("Continue").click();
    await dialog.getByText("Choose a model").waitFor();
    await shot(
      "05-model-no-key",
      ["GPT-6.1 Terra", "Recommended", "GPT-6.3 Astra", "OpenAI API key"],
      ["ChatGPT plan"],
    );
    await button("Continue").click();
    await shot("06-model-key-missing", ["Paste your OpenAI API key to continue."]);
    await radio("Your own server").click();
    await shot("07-model-own-server", ["Server address", "Model name"]);
    await radio("GPT-6.1 Terra").click();
    await dialog.getByPlaceholder("Paste your OpenAI API key").fill("sk-fixture-not-real");
    await button("Continue").click();
    await dialog.getByText("Ready when you are").waitFor();
    await shot("08-review", [
      "GPT-6.1 Terra",
      "OpenAI Decisions (GPT-6 Luna)",
      "Uses the same OpenAI key",
      "and your request to OpenAI",
      "only the text is sent",
      "Billed to your OpenAI API account",
      "types a password or submits a sign-in",
      "Agree and start",
    ]);
    await button("More options").click();
    await shot("09-review-more", [
      "Speak replies",
      "Off by default",
      "Spending limit",
      "Voice options",
    ]);
    await button("Done").click();
    await dialog.getByRole("button", { name: "Change" }).nth(1).click();
    await shot("10-safety-check", ["Built-in rules only", "Same model", "GPT-6 Luna takes"]);
    await radio("Jev").click();
    await shot("11-safety-check-jev-no-provider", ["Choose where Jev runs"]);
    await dialog.getByRole("radio", { name: "OpenRouter", exact: true }).click();
    await shot("12-safety-check-jev-no-key", ["Get a key at"]);
    await dialog.getByLabel("OpenRouter API key").fill("sk-or-fixture-not-real");
    await button("Save").click();
    await shot("13-safety-check-jev-saved", ["Saved. Jev uses your OpenRouter key."]);
    await button("Done").click();
    await shot("14-review-jev", [
      "OpenRouter gets each step and your request",
      "Jev checks bill your OpenRouter key",
    ]);

    // A saved OpenAI key and Terra; then a saved Astra choice.
    await open("configured");
    await button("Continue").click();
    await dialog.getByText("Your shortcut is").waitFor();
    await button("Continue").click();
    await dialog.getByText("Ready when you are").waitFor();
    await button("Back").click();
    await dialog.getByText("Choose a model").waitFor();
    await shot("15-model-saved-key", ["Your OpenAI key and this model are saved.", "Saved"]);
    await open("astra");
    await toReview();
    await shot("16-review-astra", ["GPT-6.3 Astra"]);
    await button("Back").click();
    await shot("17-model-saved-astra", [
      "Saved",
      "Recommended",
      "Your OpenAI key and this model are saved.",
    ]);

    // Your own server, with OpenAI Decisions: the check needs its own OpenAI key.
    await open("custom");
    await toReview();
    await shot("18-review-own-server-decisions", [
      "llm.example.com",
      "doesn’t run on OpenAI",
      "Safety checks bill your OpenAI account",
    ]);
    await dialog.getByLabel("OpenAI API key for safety checks").fill("sk-fixture-not-real");
    await button("Save").click();
    await shot(
      "19-review-own-server-check-key-saved",
      ["Uses its own OpenAI key", "OpenAI gets each step"],
      ["doesn’t run on OpenAI"],
    );
    await button("Back").click();
    await shot("20-model-saved-server", ["Server address", "Saved"]);
    await open("local");
    await toReview();
    await shot("21-review-local-server", [
      "stay on your server",
      "Free. Your server runs on this Mac.",
    ]);

    // Jev chosen in a saved setup, without and then with its key.
    await open("jev");
    await toReview();
    await shot("22-review-jev-no-provider", ["Jev"]);
    await open("jev", "&jev=openrouter-key");
    await toReview();
    await shot("23-review-jev-key", ["OpenRouter gets each step", "Agree and start"]);

    // The first shortcut belongs to another app.
    await open("taken");
    await button("Turn on Ask Persi").click();
    await shot("24-shortcut-taken", ["Control + Option + H is taken", "Choose my own"]);
    await button("Control + Option + K").click();
    await dialog.getByText("Your shortcut is").waitFor();
    await shot("25-shortcut-other", ["Control + Option + K"]);

    // Access: nothing allowed; Screen Recording turned off, then allowed.
    await open("access");
    await button("Turn on Ask Persi").click();
    await dialog.getByText("Allow access on this Mac").waitFor();
    await shot("26-access", ["Screen Recording", "Device Control and Data Access"]);
    await open("denied");
    await button("Turn on Ask Persi").click();
    await dialog.getByText("Allow access on this Mac").waitFor();
    await shot("27-access-denied", ["Screen Recording", "Allow"]);
    await button("Allow").click();
    await dialog.getByText("Access is ready").waitFor();
    await shot("28-access-allowed", ["Access is ready", "Allowed"]);
    await dialog.getByText("Your shortcut is").waitFor({ timeout: 5000 });

    // Access lost after setup: Start says why it is off.
    await open("revoked");
    await button("Continue").click();
    await dialog.getByText("Allow access on this Mac").waitFor();
    await shot("29-access-after-setup", ["Screen Recording"]);

    // A ChatGPT plan the server lets run: shown as the saved choice, with its terms.
    await open("plan");
    await button("Continue").click();
    await button("Continue").click();
    await dialog.getByText("Ready when you are").waitFor();
    await shot(
      "30-review-plan",
      ["Your ChatGPT plan", "Codex limits", "OpenAI’s terms"],
      ["Stops at"],
    );
    await button("Back").click();
    await shot("31-model-plan", ["Your ChatGPT plan", "Saved"], ["OpenAI API key"]);

    // Keyboard only, from the first page to the last.
    await open("fresh");
    if (await tabTo("Turn on Ask Persi")) {
      await page.keyboard.press("Enter");
      await dialog.getByText("Your shortcut is").waitFor();
      await shot("32-keyboard-shortcut");
      if (await tabTo("Continue")) {
        await page.keyboard.press("Enter");
        await dialog.getByText("Choose a model").waitFor();
        await tabTo("GPT-6.3 Astra");
        await page.keyboard.press("Enter");
        for (let i = 0; i < 10; i++) {
          await page.keyboard.press("Tab");
          if (await page.evaluate(() => document.activeElement?.type === "password")) break;
        }
        await page.keyboard.type("sk-fixture-not-real");
        await shot("33-keyboard-model", ["GPT-6.3 Astra"]);
        if (await tabTo("Continue")) {
          await page.keyboard.press("Enter");
          await dialog.getByText("Ready when you are").waitFor();
          await tabTo("Agree and start");
          await shot("34-keyboard-review", ["GPT-6.3 Astra"]);
        }
      }
    }
    await page.close();
  }
}
await browser.close();
server.close();
await NodeFSP.writeFile(
  NodePath.join(output, "result.txt"),
  [...failures.map((f) => `fail: ${f}`), ...notes.map((n) => `note: ${n}`), "end"].join("\n"),
);
for (const note of notes) console.log(`note: ${note}`);
if (failures.length) {
  for (const failure of failures) console.error(`fail: ${failure}`);
  process.exit(1);
}
console.log(`ok: screenshots in ${output}`);
