// Headless screenshots and text checks of the Ask Persi first-run window (1884). Run after:
//   node node_modules/vite-plus/bin/vp build --config apps/web/tests/hands-welcome/vite.config.ts --outDir /absolute/site
//   node apps/web/tests/hands-welcome/verify.mjs /absolute/site /absolute/owned/report-dir
// Set STUDIO_TEST_CHROMIUM (or STUDIO_CHROME) to a headless Chromium. Exits non-zero when a page
// misses an expected text, shows a retired one, or scrolls at 960 by 700. It runs in light, dark
// and light with reduced motion, shoots the sidebar button, the chevron's flight into the window,
// the voice practice and the permission ticks, and writes the frame times of the opening and of
// the hero's recognition moment to frames.json.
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
// Headless Chromium draws in software, where every backdrop blur is redrawn each frame. Frame
// times are also taken with the GPU, closer to the Mac app; this one is only for timing.
const gpu = await chromium
  .launch({
    headless: true,
    ...(executablePath ? { executablePath } : {}),
    args: ["--use-angle=metal", "--enable-gpu-rasterization", "--ignore-gpu-blocklist"],
  })
  .catch(() => null);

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
const timings = [];
const stats = (frames) => {
  const sorted = [...frames].sort((a, b) => a - b);
  const at = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0;
  return {
    frames: sorted.length,
    medianMs: +at(0.5).toFixed(2),
    p95Ms: +at(0.95).toFixed(2),
    maxMs: +(sorted.at(-1) ?? 0).toFixed(2),
  };
};
// HANDS_ONLY=light,960 runs a single pass and size while working on the window.
const only = (process.env.HANDS_ONLY ?? "").split(",").filter(Boolean);
for (const pass of ["light", "dark", "reduced"].filter((p) => !only[0] || only.includes(p))) {
  const theme = pass === "dark" ? "dark" : "light";
  const reduced = pass === "reduced";
  for (const [width, height] of SIZES.filter(([w]) => !only[1] || only.includes(String(w)))) {
    const page = await browser.newPage({
      viewport: { width, height },
      colorScheme: theme,
      reducedMotion: reduced ? "reduce" : "no-preference",
    });
    page.on("pageerror", (error) => failures.push(`${pass} ${width}: ${error.message}`));
    const dialog = page.locator("[data-slot=dialog-popup]");
    const shot = async (name, expect = [], refuse = []) => {
      await page.waitForTimeout(350);
      const where = `${name} ${pass} ${width}`;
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
      if (scroll > 1)
        (width === 960 ? failures : notes).push(`${where}x${height}: scrolls ${scroll}px`);
      await page.screenshot({ path: NodePath.join(output, `${name}-${pass}-${width}.png`) });
    };
    // A frame of an animation, taken at once.
    const still = (name, clip) =>
      page.screenshot({ path: NodePath.join(output, `${name}-${pass}-${width}.png`), clip });

    const button = (name) => dialog.getByRole("button", { name, exact: true });
    const radio = (name) => dialog.getByRole("radio", { name: new RegExp(`^${name}`) });
    const open = async (state, extra = "") => {
      await page.goto(`${origin}/?state=${state}&theme=${theme}${extra}`);
      await dialog.waitFor();
      // The dialog moves focus to its first control once its entrance ends; wait for that, or a
      // Tab pressed before it is undone.
      await page.waitForTimeout(400);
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
        // A moment for the page to settle, so a busy machine does not drop the next key.
        if (focused?.startsWith(name)) return true;
      }
      failures.push(`keyboard ${pass} ${width}: Tab never reaches "${name}"`);
      return false;
    };

    // The sidebar button, its chevron leaning toward the pointer, and the flight into the window.
    const sidebarButton = page.getByRole("button", { name: "Open Ask Persi" });
    const fromSidebar = async () => {
      await page.goto(`${origin}/?state=fresh&theme=${theme}&sidebar=1`);
      await sidebarButton.waitFor();
      await page.waitForTimeout(150);
    };
    // Timing first, with no screenshot in the way: the opening, then the recognition moment.
    for (const [renderer, engine] of [
      ["software", browser],
      ["gpu", gpu],
    ]) {
      if (!engine) continue;
      const timed =
        engine === browser
          ? page
          : await engine.newPage({
              viewport: { width, height },
              colorScheme: theme,
              reducedMotion: reduced ? "reduce" : "no-preference",
            });
      const frames = () =>
        timed.evaluate(() => {
          const list = [];
          let last = performance.now();
          window.__frames = list;
          window.__recording = true;
          const loop = (time) => {
            list.push(time - last);
            last = time;
            if (window.__recording) requestAnimationFrame(loop);
          };
          requestAnimationFrame(loop);
        });
      const stop = () =>
        timed.evaluate(() => {
          window.__recording = false;
          return window.__frames.slice(1);
        });
      await timed.goto(`${origin}/?state=fresh&theme=${theme}&sidebar=1`);
      await timed.getByRole("button", { name: "Open Ask Persi" }).waitFor();
      await timed.waitForTimeout(150);
      await frames();
      await timed.getByRole("button", { name: "Open Ask Persi" }).click();
      await timed.waitForTimeout(1400);
      timings.push({ renderer, pass, width, moment: "opening", ...stats(await stop()) });
      await timed.getByRole("button", { name: "Try the mic" }).click();
      await timed.waitForTimeout(80);
      await frames();
      await timed.evaluate(() => window.__practice.speak());
      await timed.waitForTimeout(2000);
      timings.push({ renderer, pass, width, moment: "hero", ...stats(await stop()) });
      if (timed !== page) await timed.close();
    }

    // The button up close, at three times the size, at rest and with the pointer on it.
    const zoom = await browser.newPage({
      viewport: { width, height },
      colorScheme: theme,
      reducedMotion: reduced ? "reduce" : "no-preference",
      deviceScaleFactor: 3,
    });
    await zoom.goto(`${origin}/?state=fresh&theme=${theme}&sidebar=1`);
    const zoomed = zoom.getByRole("button", { name: "Open Ask Persi" });
    await zoomed.waitFor();
    const zbox = await zoomed.boundingBox();
    const area = { x: zbox.x - 200, y: zbox.y - 50, width: 420, height: 92 };
    await zoom.waitForTimeout(150);
    await zoom.screenshot({
      path: NodePath.join(output, `00-sidebar-idle-${pass}-${width}.png`),
      clip: area,
    });
    // From above right, onto the button's upper right: the chevron leans that way.
    await zoom.mouse.move(zbox.x + zbox.width + 12, zbox.y - 12, { steps: 4 });
    await zoom.mouse.move(zbox.x + zbox.width * 0.82, zbox.y + zbox.height * 0.22, { steps: 3 });
    await zoom.waitForTimeout(900);
    await zoom.screenshot({
      path: NodePath.join(output, `00-sidebar-hover-${pass}-${width}.png`),
      clip: area,
    });
    const lean = await zoom.evaluate(() =>
      [...document.querySelectorAll("aside [data-chevron]")]
        .map((g) => g.getAttribute("transform") ?? "")
        .join(" "),
    );
    if (!/translate\((?!0\.0 0\.0)/.test(lean))
      failures.push(`hover ${pass} ${width}: no lean (${lean})`);
    await zoom.close();

    await fromSidebar();
    const box = await sidebarButton.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.up();
    const flyer = page.locator(".z-\\[102\\] > div").nth(1);
    await page.waitForTimeout(70);
    await still("00-opening-flight-a");
    const flying = await flyer.evaluate((el) => +getComputedStyle(el).opacity).catch(() => 0);
    if (reduced && flying > 0) failures.push(`opening ${pass} ${width}: the chevron flies`);
    if (!reduced && !flying) failures.push(`opening ${pass} ${width}: no flight`);
    await page.waitForTimeout(110);
    await still("00-opening-flight-b");
    await dialog.waitFor();
    await shot("00-opening-landed", ["Welcome to Ask Persi", "Try the mic", "“Hello Persi”"]);
    const hidden = await page.evaluate(
      () => getComputedStyle(document.querySelector("aside [data-chevron]")).opacity,
    );
    if (!reduced && hidden !== "0")
      failures.push(`opening ${pass} ${width}: the sidebar keeps its chevron`);
    // The voice practice: the level, the words arriving, the signature and the moment after.
    await page.getByRole("button", { name: "Try the mic" }).click();
    const spoken = page.evaluate(() => window.__practice.speak());
    await page.waitForTimeout(950);
    await still("01a-listening");
    await spoken;
    await page.waitForTimeout(reduced ? 60 : 420);
    await still("01b-signing");
    if (reduced) {
      const line = await dialog.evaluate((el) => {
        const path = el.querySelector("svg path[stroke-linecap=round][stroke-width='2.6']");
        return { opacity: path?.style.opacity, offset: path?.style.strokeDashoffset };
      });
      if (line.opacity !== "1" || line.offset !== "0")
        failures.push(`heard ${pass} ${width}: the signature is not whole at once`);
    }
    await page.waitForTimeout(reduced ? 300 : 650);
    await still("01c-heard-moment");
    if (reduced && (await dialog.locator(".z-20.rounded-dialog").count()))
      failures.push(`heard ${pass} ${width}: a wave of light runs with reduced motion`);
    await shot("01d-heard", ["I can hear you", "Heard you", "Try again"]);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);
    await still("01e-closed-chevron-home");
    if (await dialog.count())
      failures.push(`close ${pass} ${width}: Escape leaves the window open`);
    // Each permission ticks as macOS grants it.
    await open("access");
    await button("Turn on Ask Persi").click();
    await dialog.getByText("Allow access on this Mac").waitFor();
    await shot("01f-access", ["Screen Recording", "Device Control and Data Access"]);
    await button("Allow").first().click();
    await page.waitForTimeout(130);
    await still("01g-access-ticking");
    await button("Allow").click();
    await dialog.getByText("Access is ready").waitFor();
    await shot("01h-access-ready", ["Access is ready", "Allowed"]);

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
    if (stuck) failures.push(`04 ${pass} ${width}: ${stuck} keys stay lit after release`);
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
    // Voice options: the same character, asking "Can you hear me?" for a sample reply.
    await button("More options").click();
    await button("Voice options").click();
    await dialog.getByText("Hear a sample reply").waitFor();
    await shot("14b-voice", ["Hear a sample reply", "“Can you hear me?”", "Try Mac voice"]);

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
        let typed = false;
        for (let i = 0; i < 20 && !typed; i++) {
          await page.keyboard.press("Tab");
          typed = await page.evaluate(() => document.activeElement?.type === "password");
        }
        if (!typed) failures.push(`keyboard ${pass} ${width}: Tab never reaches the key field`);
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
await gpu?.close();
server.close();
await NodeFSP.writeFile(NodePath.join(output, "frames.json"), JSON.stringify(timings, null, 2));
for (const t of timings)
  console.log(
    `frames ${t.renderer} ${t.pass} ${t.width} ${t.moment}: median ${t.medianMs} ms, p95 ${t.p95Ms} ms, max ${t.maxMs} ms (${t.frames})`,
  );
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
