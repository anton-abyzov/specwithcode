// Headless screenshots and text checks of the Persi Jarvis first-run window (1884): welcome, model
// (with every ChatGPT plan status), access (0 to 3 of 3 allowed), voice and review. Run after:
//   node node_modules/vite-plus/bin/vp build --config apps/web/tests/hands-welcome/vite.config.ts --outDir /absolute/site
//   node apps/web/tests/hands-welcome/verify.mjs /absolute/site /absolute/owned/report-dir
// Set STUDIO_TEST_CHROMIUM (or STUDIO_CHROME) to a headless Chromium. Exits non-zero when a page
// misses an expected text, shows a retired one, or scrolls at 960 by 700. It runs in light, dark
// and light with reduced motion, at 390, 960 and 1440 wide, shoots the sidebar button, the
// chevron's flight into the window, the voice practice and the permission ticks, walks the setup
// by keyboard only, shoots every ending of the voice check (words, sound without words, silence
// and each reason recognition is unavailable), and writes the frame times of the opening and of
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
  // Persi's Settings, not macOS System Settings: this window links nowhere else. The one place
  // named is where Codex is installed, as a path to follow.
  /(?<!System )Settings(?! > Providers)/,
];
const SIZES = [
  [390, 844],
  [960, 700],
  [1440, 900],
];
const PLAN_STATES = {
  ready: ["Codex is signed in with ChatGPT", "No API key is needed"],
  codex_missing: ["Codex is not installed", "Settings > Providers > Codex"],
  signed_out: ["Not signed in", "codex login", "Sign in with ChatGPT"],
  api_key: ["Signed in with an API key", "bills per use", "codex login"],
  untested_version: [
    "Untested Codex version",
    "Codex 0.180.0 has not been tested with Persi Jarvis",
    "It was tested with 0.177.3, 0.177.4, 0.178.0 and 0.179.0",
    "Choose another model, or check again after a Persi update",
  ],
  no_model: ["Model not offered", "does not offer GPT-6.1 Terra"],
  limit_reached: ["Limit reached", "Steps are refused until it resets at"],
  check_failed: ["Couldn’t check", "Check again"],
};
const LOCAL_NOT_PUBLISHED =
  "This model is no longer published where the app expects it. Update Persi to download it.";
const START =
  /^(Continue|Agree and listen once|Listen once|(?:Agree and start|Start) with typing)$/;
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
          ) &&
          ![...el.querySelectorAll("[role=alert], [data-route] [role=status]")].some((a) =>
            a.textContent.trim(),
          ),
        START.source,
      );
      if (blocked) failures.push(`${where}: the way forward is disabled with no reason shown`);
      // A key is never asked for twice on one page.
      const keys = await dialog.locator("input[type=password]").count();
      if (keys > 1) failures.push(`${where}: ${keys} key fields`);
      // Only the page body scrolls. The window itself never does, and Back and the way forward
      // stay on screen at every size.
      const layout = await dialog.evaluate((el) => {
        const body = el.querySelector("[data-slot=hands-body]");
        const footer = el.querySelector("[data-slot=hands-footer]");
        const box = footer?.getBoundingClientRect();
        return {
          window: el.scrollHeight - el.clientHeight,
          body: body ? body.scrollHeight - body.clientHeight : 0,
          footerShown: !footer || (box.top >= 0 && box.bottom <= window.innerHeight + 0.5),
        };
      });
      // Nothing is cut off sideways: the page does not scroll across, and every button ends
      // inside the window.
      const sideways = await dialog.evaluate((el) => {
        const body = el.querySelector("[data-slot=hands-body]");
        const edge = el.getBoundingClientRect().right;
        return {
          body: body ? body.scrollWidth - body.clientWidth : 0,
          cut: [...el.querySelectorAll("button")]
            .filter((b) => b.getBoundingClientRect().width > 0)
            .filter((b) => b.getBoundingClientRect().right > edge + 0.5)
            .map((b) => b.textContent.trim()),
        };
      });
      if (sideways.body > 1)
        failures.push(`${where}x${height}: the page scrolls ${sideways.body}px sideways`);
      if (sideways.cut.length)
        failures.push(`${where}x${height}: cut off at the right edge: ${sideways.cut.join(", ")}`);
      if (layout.window > 1)
        failures.push(`${where}x${height}: the window scrolls ${layout.window}px`);
      if (!layout.footerShown) failures.push(`${where}x${height}: the footer is off screen`);
      if (layout.body > 1)
        (width === 960 ? failures : notes).push(
          `${where}x${height}: body scrolls ${layout.body}px`,
        );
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
    // A finished setup with access allowed opens on its summary.
    const toReview = async (heading = "Ready when you are") => {
      await button("Continue").click();
      await dialog.getByText(heading).waitFor();
    };
    const changeModel = async () => {
      await dialog.getByRole("button", { name: "Change" }).nth(0).click();
      await dialog.getByText("Choose a model").waitFor();
    };
    const count = async (where, want) => {
      const got = await dialog
        .locator("[data-count]")
        .getAttribute("data-count")
        .catch(() => null);
      if (got !== String(want))
        failures.push(`${where} ${pass} ${width}: count ${got}, not ${want}`);
    };
    // Keyboard only: Tab until the named control has focus, then press Enter.
    // The star link clears the title and the close button, and opens the repository page.
    const starLink = async (where) => {
      // Hidden on a phone width, where it would sit on the hero.
      if (width < 640) {
        if (await dialog.getByRole("button", { name: "Star on GitHub" }).isVisible())
          failures.push(`star ${pass} ${width}: shown on a narrow window on ${where}`);
        return;
      }
      const star = await dialog.getByRole("button", { name: "Star on GitHub" }).boundingBox();
      for (const other of [
        dialog.getByRole("heading").first(),
        dialog.getByRole("button", { name: "Close", exact: true }),
      ]) {
        // The heading's box spans the row, so measure its words.
        const box = await other.evaluate((el) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          const { x, y, width, height } = range.getBoundingClientRect();
          return { x, y, width, height };
        });
        if (
          !star ||
          (star.x < box.x + box.width &&
            box.x < star.x + star.width &&
            star.y < box.y + box.height &&
            box.y < star.y + star.height)
        )
          failures.push(`star ${pass} ${width}: overlaps on ${where}`);
      }
      await dialog.getByRole("button", { name: "Star on GitHub" }).click();
      const opened = await page.evaluate(() => {
        const url = document.documentElement.dataset.opened;
        delete document.documentElement.dataset.opened;
        return url;
      });
      if (opened !== "https://github.com/anton-abyzov/persi")
        failures.push(`star ${pass} ${width}: opened ${opened} on ${where}`);
    };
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
    const sidebarButton = page.getByRole("button", { name: "Open Persi Jarvis" });
    if (width === 960 && pass === "light") {
      await page.goto(`${origin}/?state=revoked&sidebar=1&navigation=1&guide=hinted`);
      await sidebarButton.click();
      const search = page.getByRole("textbox", { name: "Search" });
      await search.click(); // Releases the delayed start with focus already in the app.
      await page.locator('[data-first-call="coach"]').waitFor();
      if (!(await search.evaluate((input) => input === document.activeElement)))
        failures.push("First-call tips took focus from Search");
      await page.getByRole("button", { name: "Settings", exact: true }).click();
      await page.getByRole("heading", { name: "Settings", exact: true }).waitFor();
      await page.locator('[data-first-call="coach"]').waitFor({ state: "hidden" });
      await sidebarButton.click({ button: "right" });
      await page.getByRole("menu").waitFor();
      await page.getByRole("button", { name: "Threads", exact: true }).click();
      await page.getByRole("heading", { name: "Threads", exact: true }).waitFor();
      await page.getByRole("menu").waitFor({ state: "hidden" });
      await sidebarButton.click({ button: "right" });
      await page.getByRole("menu").waitFor();
      await search.click();
      await page.locator('[role="menu"]').waitFor({ state: "detached" });
      if (!(await search.evaluate((input) => input === document.activeElement)))
        failures.push("Closing the Jarvis menu took focus from Search");
      await page.screenshot({ path: NodePath.join(output, "active-navigation.png") });
    }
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
      await timed.getByRole("button", { name: "Open Persi Jarvis" }).waitFor();
      await timed.waitForTimeout(150);
      await frames();
      await timed.getByRole("button", { name: "Open Persi Jarvis" }).click();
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
    const zoomed = zoom.getByRole("button", { name: "Open Persi Jarvis" });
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
    // Below 640 wide the app draws the sidebar as a phone sheet, where no flight starts.
    const phone = width < 640;
    if (reduced && flying > 0) failures.push(`opening ${pass} ${width}: the chevron flies`);
    if (!reduced && !flying && !phone) failures.push(`opening ${pass} ${width}: no flight`);
    if (phone) notes.push(`opening ${pass} ${width}: flight not checked on a phone width`);
    await page.waitForTimeout(110);
    await still("00-opening-flight-b");
    await dialog.waitFor();
    await shot(
      "00-opening-landed",
      [
        "Welcome to Persi Jarvis",
        "Try the mic",
        "Try saying",
        "“Can you hear me?”",
        // Why the check comes first: what turning it on adds, in 1-2 lines.
        "Adds Control + Option + H to click and type in any app.",
        "The mic stays off until you press it.",
      ],
      ["Hello Persi", "You said"],
    );
    const hidden = await page.evaluate(
      () => getComputedStyle(document.querySelector("aside [data-chevron]")).opacity,
    );
    if (!reduced && !phone && hidden !== "0")
      failures.push(`opening ${pass} ${width}: the sidebar keeps its chevron`);
    // The voice practice: the level, the words arriving, the signature and the moment after.
    await page.getByRole("button", { name: "Try the mic" }).click();
    const spoken = page.evaluate(() => window.__practice.speak());
    await page.waitForTimeout(950);
    await still("01a-listening");
    // The words arrive under their own label while the person still speaks.
    const arriving = await dialog.innerText();
    for (const want of ["Listening…", "Cancel voice check", "You said", "“Hello"])
      if (!arriving.includes(want)) failures.push(`listening ${pass} ${width}: missing "${want}"`);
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
    await shot(
      "01d-heard",
      [
        "Persi Jarvis can hear you",
        // What was recognized, apart from the suggested phrase.
        "You said",
        "“Hello Persi”",
        "Try saying",
        "“Can you hear me?”",
        "Your words stayed on this Mac and nothing was run",
        "The microphone is off again. Later, press Control + Option + H in any app to talk or type.",
        "Heard you",
        "Try again",
      ],
      ["I can hear you"],
    );
    // Every other way the check can end has its own title, reason and a way to try again.
    for (const [name, signal, expect] of [
      [
        "01f-sound-no-words",
        "missed",
        ["Persi Jarvis heard sound, but no words", "It is off again", "then try again"],
      ],
      [
        "01g-silence",
        "silence",
        ["No sound came through", "System Settings > Sound > Input", "then try again"],
      ],
      [
        "01h-no-recognizer",
        "noRecognizer",
        [
          "Speech recognition isn’t ready on this Mac",
          "with no internet, key or plan",
          "System Settings > Keyboard",
          "then try again",
        ],
      ],
      [
        "01i-no-microphone",
        "noMicrophone",
        ["No microphone found", "System Settings > Sound > Input", "then try again"],
      ],
      [
        "01j-not-allowed",
        "noPermission",
        ["Voice is not allowed yet", "Microphone and Speech Recognition", "then try again"],
      ],
      [
        "01k-unavailable",
        "unavailable",
        ["Speech is unavailable", "on-device dictation", "then try again"],
      ],
    ]) {
      await page.getByRole("button", { name: "Try again" }).click();
      await page.evaluate((ending) => {
        window.__practice.signal("listening");
        // Words that never settled must not stay on screen with an ending that has none.
        window.__practice.signal("said:half a wor");
        window.__practice.signal(ending);
        window.__practice.finish();
      }, signal);
      await shot(
        name,
        [...expect, "Try again", "Try saying"],
        ["You said", "half a wor", "Hello Persi", "can hear you"],
      );
    }
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);
    await still("01e-closed-chevron-home");
    if (await dialog.count())
      failures.push(`close ${pass} ${width}: Escape leaves the window open`);
    // Access: Act, See and Hear tick as macOS grants each one; allowed rows stay.
    await open("configured", "&perm=0");
    await button("Continue").click();
    await dialog.getByText("Allow access on this Mac").waitFor();
    await shot(
      "02a-access-0-of-3",
      [
        "0 of 3 allowed",
        "Act",
        "See",
        "Hear",
        "Device Control and Data Access",
        "Screen Recording",
        "Microphone and Speech Recognition",
        "Optional",
        "Check again",
      ],
      ["Accessibility"],
    );
    await count("access 0", 0);
    await starLink("the access page");
    await button("Allow").first().click();
    await page.waitForTimeout(130);
    await still("02b-access-ticking");
    await shot("02c-access-1-of-3", ["1 of 3 allowed", "Allowed"]);
    await count("access 1", 1);
    await button("Allow").first().click();
    await dialog.getByText("Act and See are allowed").waitFor();
    await shot("02d-access-2-of-3", [
      "2 of 3 allowed",
      "Hear is optional",
      "Continue without Hear",
    ]);
    await count("access 2", 2);
    // Hear is two macOS prompts, Microphone then Speech Recognition, from the same row.
    await button("Allow").click();
    await shot("02d2-access-hear-half", ["2 of 3 allowed", "Allow"]);
    await button("Allow").click();
    await dialog.getByText("All set on this Mac").waitFor();
    await shot("02e-access-ready", ["3 of 3 allowed", "All set on this Mac", "Continue"]);
    await count("access 3", 3);
    if ((await dialog.locator("[data-granted]").count()) !== 3)
      failures.push(`access ${pass} ${width}: allowed rows are not all listed`);
    // Opened at 1 and 2 of 3, as a person may come back to it.
    for (const [n, title] of [
      [1, "Allow access on this Mac"],
      [2, "Act and See are allowed"],
    ]) {
      await open("configured", `&perm=${n}`);
      await button("Continue").click();
      // With Act and See allowed a finished setup opens on its summary; the Voice row's Change
      // leads to the voice step, and its Allow Hear to access.
      if (n === 2) {
        await dialog.getByText("Ready when you are").waitFor();
        await dialog.locator('[data-return="change-voice"]').click();
        await dialog.getByText("Talk to Persi Jarvis").waitFor();
        await button("Allow Hear").click();
      }
      await dialog.getByText(title).waitFor();
      await shot(`02f-access-opened-${n}-of-3`, [`${n} of 3 allowed`]);
    }
    // Turned off before: the row opens System Settings, then ticks once it is on.
    await open("configured", "&perm=1&deny=screen");
    await button("Continue").click();
    await dialog.getByText("Allow access on this Mac").waitFor();
    await shot("02g-access-denied", [
      "Open System Settings",
      "macOS blocked this. Switch on",
      "in Screen Recording",
      "1 of 3 allowed, one blocked",
    ]);
    if ((await dialog.locator("[data-denied]").count()) !== 1)
      failures.push(`access ${pass} ${width}: the blocked row has no warning tone`);
    // An older macOS names the Act list Accessibility.
    await open("configured", "&perm=0&list=accessibility");
    await button("Continue").click();
    await dialog.getByText("Allow access on this Mac").waitFor();
    await shot("02i-access-older-macos", ["Accessibility"], ["Device Control and Data Access"]);
    await open("configured", "&perm=1&deny=screen");
    await button("Continue").click();
    await dialog.getByText("Allow access on this Mac").waitFor();
    await button("Open System Settings").click();
    await dialog.getByText("2 of 3 allowed").waitFor();
    // Access lost after setup: the summary is skipped for access.
    await open("revoked");
    await button("Continue").click();
    await dialog.getByText("Allow access on this Mac").waitFor();
    await shot("02h-access-after-setup", ["Screen Recording"]);

    const chooseRoute = async (route, query = "") => {
      await open("fresh", query);
      await button("Turn on Persi Jarvis").click();
      await radio(route).click();
    };
    const modelField = dialog.getByLabel("Model name", { exact: true });
    const checkConnection = button("Check connection");
    const checkVision = button("Check pictures");
    const continueModel = button("Continue");
    const checkGate = async (name, ready = false) => {
      if ((await continueModel.isEnabled()) !== ready)
        failures.push(`model gate ${name} ${pass} ${width}`);
    };
    await chooseRoute("OpenRouter");
    await shot(
      "51-openrouter",
      ["OpenRouter API key", "Check pictures"],
      ["Server address", "Not tested with Persi Jarvis yet"],
    );
    await dialog.getByLabel("OpenRouter API key").fill("test-only");
    await checkConnection.click();
    await shot("52-listed", ["Connected. Choose a model"]);
    await modelField.click();
    await page.getByRole("option", { name: /qwen/ }).waitFor();
    await shot("53-model-list");
    await page.getByRole("option", { name: /qwen/ }).click();
    await modelField.fill("text-only");
    await modelField.press("Tab");
    await shot("53a-text-only", ["only accepts text"]);
    if (await checkVision.isEnabled()) failures.push("A text-only model was offered a picture");
    await modelField.fill("no-rates");
    await modelField.press("Tab");
    await shot("53b-missing-prices", ["both prices above zero"]);
    await checkGate("no rates");
    await modelField.fill("qwen/qwen3-vl-8b-instruct");
    await modelField.press("Tab");
    await checkGate("connection alone");
    await shot("54-openrouter-connected", ["$0.25", "$0.75", "Key accepted. Model found."]);
    if (!(await dialog.locator("[data-route] [role=status]").isVisible()))
      failures.push("A successful connection needs a status announcement");
    await checkVision.click();
    await checkGate("pass", true);
    await shot("55-openrouter-checked", [
      "Reads pictures",
      "It read the number in the test picture.",
    ]);
    await continueModel.click();
    await dialog.getByText("All set on this Mac").waitFor();
    await button("Back").click();
    await dialog.getByText("Choose a model").waitFor();
    await checkGate("keep verified server", true);
    await shot("55d-saved-checked", ["Saved", "It read the number in the last test picture."]);
    const savedModel = await modelField.inputValue();
    await modelField.fill("different");
    await modelField.fill(savedModel);
    await modelField.press("Tab");
    await checkGate("retyped model");
    await shot("55e-retyped", [
      "This model read the last test picture. Check the connection again.",
    ]);
    await open("failedPicture");
    await button("Continue").click();
    await shot("55a-failed-saved", ["failed its last picture check"]);
    if (!(await dialog.locator("[data-route] [role=alert]").isVisible()))
      failures.push("A failed picture check needs an alert");
    await checkGate("failed saved model");
    await chooseRoute("Ollama", "&connection=listed");
    await checkConnection.click();
    await shot("55b-empty-local-list", ["no local models"]);
    await chooseRoute("Ollama", "&connection=unreachable");
    await checkConnection.click();
    await shot("55c-local-offline", ["Start Ollama"]);
    await chooseRoute("Ollama");
    await shot(
      "56-ollama",
      ["Server address", "Model name"],
      ["API key (optional)", "Price to read"],
    );
    if ((await dialog.getByLabel("Server address").inputValue()) !== "http://127.0.0.1:11434/v1")
      failures.push("Ollama has the wrong address");
    const ollamaAddress = dialog.getByLabel("Server address");
    await ollamaAddress.fill("http://");
    await checkGate("incomplete Ollama address");
    await shot(
      "56a-ollama-incomplete",
      ["Enter the full Ollama address on this Mac."],
      ["Paid check"],
    );
    await ollamaAddress.fill("https://llm.example.com/v1");
    await checkGate("non-Ollama address");
    if (await checkConnection.isEnabled()) failures.push("Ollama accepted a remote address");
    await shot(
      "56b-ollama-custom",
      ["Choose Custom server above for this address."],
      ["Paid check"],
    );
    await ollamaAddress.fill("http://127.0.0.1:11434/v1");
    await modelField.fill("unknown");
    await checkConnection.click();
    await shot("57-model-missing", ["Model not found"]);
    await modelField.fill("gemma3:4b");
    await modelField.press("Tab");
    await checkVision.click();
    await checkGate("Ollama pass", true);
    await shot("58-ollama-checked", ["Reads pictures"]);
    await modelField.fill("model:cloud");
    await modelField.press("Tab");
    await checkGate("edited model");
    await shot("59-ollama-cloud", ["runs in the cloud"]);
    await chooseRoute("Custom server");
    await dialog.getByLabel("Server address").fill("http://llm.example.com/v1");
    await shot("59a-invalid-address", ["Enter an HTTPS address"]);
    await dialog.getByLabel("Server address").fill("https://llm.example.com/v1");
    await dialog.getByLabel("API key", { exact: true }).fill("test-only");
    await modelField.fill("vision-large");
    await dialog.getByLabel("Price to read").fill("0.5");
    await dialog.getByLabel("Price to write").fill("0");
    await shot("59b-invalid-rates", ["both prices above zero"]);
    await dialog.getByLabel("Price to write").fill("2");
    await checkConnection.click();
    await checkVision.click();
    await checkGate("custom pass", true);
    await shot("60-custom-checked", ["Reads pictures", "llm.example.com"]);
    await dialog.getByLabel("Server address").fill("http://localhost:1234/v1");
    if (await dialog.locator("input[type=password]").inputValue())
      failures.push("A changed address kept a typed key");
    await checkGate("edited address");
    await shot("61-custom-local", ["API key (optional)"]);
    for (const code of [
      "wait",
      "unreachable",
      "not_compatible",
      "timeout",
      "key_rejected",
      "key_missing",
    ]) {
      await chooseRoute("OpenRouter", "&connection=" + code);
      await dialog.getByLabel("OpenRouter API key").fill("test-only");
      await checkConnection.click();
      await checkGate("connection " + code);
      await shot("62-connection-" + code, [code === "wait" ? "Checking…" : "Needs you"]);
    }
    for (const code of [
      "wait",
      "wrong_answer",
      "rejected",
      "bad_output",
      "rate_limited",
      "timeout",
      "unreachable",
      "key_rejected",
      "key_missing",
    ]) {
      await chooseRoute("OpenRouter", "&vision=" + code);
      await dialog.getByLabel("OpenRouter API key").fill("test-only");
      await modelField.fill("qwen/qwen3-vl-8b-instruct");
      await checkConnection.click();
      await checkVision.click();
      await checkGate("vision " + code);
      await shot("63-vision-" + code, [code === "wait" ? "Checking…" : "Needs you"]);
    }

    // A first setup: no key yet.
    await open("fresh");
    await shot("01-welcome", [
      "Welcome to Persi Jarvis",
      "Try the mic",
      "Try saying",
      "Adds Control + Option + H to click and type in any app.",
      "The mic stays off until you press it.",
    ]);
    const introMetrics = await dialog
      .getByText("Adds Control + Option + H to click and type in any app.")
      .evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        const rects = [...range.getClientRects()].filter((r) => r.width > 0.5 && r.height > 0.5);
        const tops = [];
        for (const r of rects) {
          if (!tops.some((t) => Math.abs(t - r.top) < 2)) tops.push(r.top);
        }
        const box = el.getBoundingClientRect();
        return {
          lines: tops.length,
          overflowX: el.scrollWidth - el.clientWidth,
          width: Math.round(box.width),
          height: Math.round(box.height),
        };
      });
    console.log(
      `welcome intro ${pass} ${width}: ${introMetrics.lines} lines (${introMetrics.width}x${introMetrics.height}px, overflowX=${introMetrics.overflowX}px)`,
    );
    if (introMetrics.overflowX > 1)
      failures.push(
        `welcome intro ${pass} ${width}: horizontal overflow ${introMetrics.overflowX}px`,
      );
    if (width >= 960 && (introMetrics.lines < 1 || introMetrics.lines > 2))
      failures.push(
        `welcome intro ${pass} ${width}: wrapped to ${introMetrics.lines} lines (expected 1 or 2)`,
      );
    if (width < 640 && (introMetrics.lines < 2 || introMetrics.lines > 4))
      failures.push(
        `welcome intro ${pass} ${width}: mobile wrapped to ${introMetrics.lines} lines (expected 2 to 4)`,
      );
    await starLink("the first page");
    await button("Turn on Persi Jarvis").click();
    await dialog.getByText("Choose a model").waitFor();
    // With nothing connected the plan comes first; the key path is one click away.
    await dialog.getByText("Connect a model first").waitFor();
    await radio("GPT-6.1 Terra").click();
    await shot("05-model-no-key", [
      "Your ChatGPT plan",
      "Uses Codex, signed in with ChatGPT",
      "GPT-6.1 Terra",
      "Recommended",
      "GPT-6.3 Astra",
      "OpenAI API key",
    ]);
    await button("Continue").click();
    await shot("06-model-key-missing", ["Paste your OpenAI API key to continue."]);
    await starLink("the model page");
    await radio("Custom server").click();
    await shot("07-model-custom-server", ["Server address", "Model name"]);
    await radio("GPT-6.1 Terra").click();
    await dialog.getByPlaceholder("Paste your OpenAI API key").fill("sk-fixture-not-real");
    await button("Continue").click();
    await dialog.getByText("All set on this Mac").waitFor();
    await shot("08-access-after-model", ["3 of 3 allowed"]);
    await button("Continue").click();
    await dialog.getByText("Talk to Persi Jarvis").waitFor();
    await shot(
      "09-voice",
      [
        "Talk shortcut",
        "Control + Option + H",
        "Speech to text",
        "On this Mac",
        "In use",
        "Default",
        "GPT-Live Transcribe",
        "$0.017",
        "Also speak replies",
        "Off by default",
        "Back",
        "Continue",
      ],
      ["Download", "Cloud", "cloud", "Skip"],
    );
    await starLink("the voice step");
    if ((await dialog.locator("[data-speech-model]").count()) !== 2)
      failures.push(`voice ${pass} ${width}: a model that cannot be used is listed`);
    if (
      (await dialog
        .getByRole("switch", { name: "Also speak replies" })
        .getAttribute("aria-checked")) === "true"
    )
      failures.push(`voice ${pass} ${width}: spoken replies are on by default`);
    const expectHeld = async (count) => {
      await page.waitForFunction(
        (n) => document.querySelectorAll("kbd[data-held]").length === n,
        count,
        { timeout: 3_000 },
      );
    };
    const release = async () => {
      await page.keyboard.up("Alt");
      await page.keyboard.up("Control");
      await expectHeld(0);
    };
    const checkTestOnly = async () => {
      const { starts, practices, guarding } = await page.evaluate(() => window.__talk());
      if (starts || practices || !guarding)
        failures.push(
          `shortcut ${pass} ${width}: starts=${starts} practices=${practices} guarding=${guarding}`,
        );
    };
    await page.keyboard.down("Control");
    await page.keyboard.down("Alt");
    await page.keyboard.press("KeyJ");
    await expectHeld(2);
    await shot("09a-modifiers", ["Press these keys to test"], ["Shortcut works"]);
    await page.keyboard.down("KeyH");
    await page.keyboard.down("KeyH");
    await expectHeld(3);
    await shot("09a-held", ["Shortcut works", "This was a test. Nothing started."], ["busy"]);
    await page.keyboard.up("KeyH");
    await expectHeld(2);
    for (let i = 0; i < 8; i++) await page.keyboard.press("KeyH");
    await release();
    await shot("09a-released", ["Shortcut works"], ["busy"]);
    await checkTestOnly();
    await button("Change").click();
    await page.keyboard.press("Control+Alt+KeyX");
    await shot(
      "09a-taken",
      ["Control + Option + X is taken", "Change", "Control + Option + H"],
      ["Shortcut works"],
    );
    // Change the shortcut in place: the keys follow.
    await page.keyboard.press("Control+Alt+KeyH");
    await shot("09a-retained", ["Shortcut works"], ["is taken"]);
    await page.evaluate(() => window.__loseTalkShortcut());
    await shot(
      "09a-lost",
      ["Control + Option + H is taken", "Shortcut unavailable", "Change"],
      ["Shortcut works"],
    );
    await button("Change").click();
    await shot("09b-voice-recording", ["Press your shortcut…"]);
    await page.keyboard.down("Control");
    await page.keyboard.down("Alt");
    await page.keyboard.press("KeyK");
    await page.keyboard.up("Alt");
    await page.keyboard.up("Control");
    await dialog.getByText("Control + Option + K").first().waitFor();
    await page.keyboard.press("Control+Alt+KeyH");
    await shot("09c-voice-new-shortcut", ["Control + Option + K"], ["Shortcut works", "is taken"]);
    await page.keyboard.press("Control+Alt+KeyK");
    await shot("09d-new-tested", ["Shortcut works"], ["is taken"]);
    await button("Change").click();
    await page.keyboard.press("Control+Alt+KeyX");
    await shot("09e-unsaved", ["Control + Option + X is taken", "Control + Option + K"]);
    await checkTestOnly();
    await button("Continue").click();
    await dialog.getByText("Ready when you are").waitFor();
    if (await dialog.getByText(/is taken/).count())
      failures.push(`review ${pass} ${width}: a rejected shortcut followed the saved one`);
    await shot("10-review", [
      "GPT-6.1 Terra",
      "OpenAI Decisions (GPT-6 Luna)",
      "Uses the same OpenAI key",
      "OpenAI gets screen images, app details, your request and prior steps",
      "Speech to text on this Mac",
      "Text replies only",
      "Billed to your OpenAI API account",
      "types a password or submits a sign-in",
      "Agree and listen once",
    ]);
    await page.keyboard.press("Control+Alt+KeyK");
    await checkTestOnly();
    await shot("10a-review-shortcut", ["Shortcut works", "This was a test. Nothing started."]);
    await starLink("the summary");
    await button("More options").click();
    await shot("11-review-more", [
      "Speak replies",
      "Off by default",
      "Spending limit",
      "Voice options",
    ]);
    // Escape, Back and Done on an inner page return to the summary; the window stays open. The
    // close button always ends the setup: the fixture counts each close instead of unmounting.
    const closeInner = async (how, act) => {
      await act();
      await page.waitForTimeout(250);
      if (!(await dialog.count()) || !(await dialog.getByText("Ready when you are").count()))
        failures.push(`inner page ${pass} ${width}: ${how} does not return to the summary`);
    };
    const closeButton = dialog.getByRole("button", { name: "Close", exact: true });
    const closes = () => page.evaluate(() => window.__handsClosed ?? 0);
    const closedBefore = await closes();
    await closeButton.click();
    await page.waitForTimeout(250);
    if ((await closes()) !== closedBefore + 1)
      failures.push(`inner page ${pass} ${width}: Close on More options does not end the setup`);
    // The fixture keeps the window: Done takes it back to the summary.
    await closeInner("Done", () => button("Done").click());
    await button("More options").click();
    await closeInner("Escape on More options", () => page.keyboard.press("Escape"));
    await button("More options").click();
    await closeInner("Back on More options", () => button("Back to the summary").click());
    await changeModel();
    await closeInner("Escape on the model page", () => page.keyboard.press("Escape"));
    await dialog.getByRole("button", { name: "Change" }).nth(1).click();
    await shot("12-safety-check", [
      "Built-in rules only",
      "Same model",
      "rates each step on GPT-6 Luna",
    ]);
    await radio("Jev").click();
    await shot("13-safety-check-jev-no-provider", ["Choose where Jev runs"]);
    await dialog.getByRole("radio", { name: "OpenRouter", exact: true }).click();
    await shot("14-safety-check-jev-no-key", ["Get a key at"]);
    await dialog.getByLabel("OpenRouter API key").fill("sk-or-fixture-not-real");
    await button("Save").click();
    await shot("15-safety-check-jev-saved", ["Saved. Jev uses your OpenRouter key."]);
    await button("Done").click();
    await shot("16-review-jev", [
      "OpenRouter gets your request and each step as text",
      "OpenRouter bills Jev checks",
    ]);
    // Voice options: the same character, asking "Can you hear me?" for a sample reply.
    await button("More options").click();
    await button("Voice options").click();
    await dialog.getByText("Hear a sample reply").waitFor();
    await shot("17-sample", ["Hear a sample reply", "“Can you hear me?”", "Try Mac voice"]);

    // A saved OpenAI key and Terra; then a saved Astra choice.
    await open("configured");
    await toReview();
    await changeModel();
    await shot("18-model-saved-key", ["Your OpenAI key and this model are saved.", "Saved"]);
    await open("astra");
    await toReview();
    await shot("19-review-astra", ["GPT-6.3 Astra"]);
    await changeModel();
    await shot("20-model-saved-astra", [
      "Saved",
      "Recommended",
      "Your OpenAI key and this model are saved.",
    ]);
    // Back from the summary goes to the screen seen before it: here the first page, since access
    // was already allowed. It never lands on a step the person did not see.
    await open("configured");
    await toReview();
    await button("Back").click();
    await dialog.getByText("Welcome to Persi Jarvis").waitFor();

    // Your own server, with OpenAI Decisions: the check needs its own OpenAI key.
    await open("custom");
    await toReview("Review your setup");
    await shot("21-review-own-server-decisions", [
      "llm.example.com",
      "Add an OpenAI key below, or use Same model.",
      "OpenAI bills the check separately",
    ]);
    await dialog.getByLabel("OpenAI API key for action risk checks").fill("sk-fixture-not-real");
    await button("Save").click();
    await shot(
      "22-review-own-server-check-key-saved",
      ["Uses its own OpenAI key", "OpenAI gets your request and each step as text"],
      ["Add an OpenAI key below"],
    );
    await changeModel();
    await shot("23-model-saved-server", [
      "Server address",
      "Model saved. No picture check recorded.",
    ]);
    // The ChatGPT plan with a saved OpenAI Decisions choice and no key: the setup says the check
    // needs its own key, offers Same model, names the two bills apart and lists the no-key checks
    // first. The saved choice stays until the person picks another.
    await open("planDecisions");
    await toReview("Review your setup");
    await shot(
      "21a-review-plan-decisions-no-key",
      [
        "OpenAI Decisions (GPT-6 Luna)",
        "Needs an API key, not your plan. Use Same model",
        "Model: shared ChatGPT plan allowance",
        "Action risk check: billed to your OpenAI API account.",
      ],
      ["OpenAI bills the check separately"],
    );
    await dialog.getByRole("button", { name: "Change" }).nth(1).click();
    await dialog.getByRole("radiogroup", { name: "Action risk check" }).waitFor();
    const planChecks = await dialog.getByRole("radio").allInnerTexts();
    if (
      !planChecks[0]?.startsWith("Same model") ||
      !planChecks[1]?.startsWith("Built-in rules only") ||
      !planChecks[3]?.startsWith("OpenAI Decisions")
    )
      failures.push(
        `plan check order ${pass} ${width}: ${planChecks.map((t) => t.split("\n")[0])}`,
      );
    if ((await radio("OpenAI Decisions").getAttribute("aria-checked")) !== "true")
      failures.push(`plan check ${pass} ${width}: the saved OpenAI Decisions choice is not kept`);
    await shot("21b-plan-check-picker", [
      "GPT-6.1 Terra also rates its own steps. Nothing goes to another company. Each checked step uses one more turn of your plan.",
      "No key needed.",
      "Needs its own OpenAI API key and bills that API account, not your ChatGPT plan.",
    ]);
    await button("Done").click();
    await button("Use Same model").click();
    await dialog.getByText("Rates its own steps for risk.", { exact: false }).waitFor();
    await shot("21c-review-plan-same-model", ["Same model"], ["Paste your OpenAI API key"]);
    // A plan setup where nobody picked a check gets Same model and asks for no key.
    await open("planFresh");
    await toReview();
    await shot(
      "21d-review-plan-no-check-picked",
      ["Same model", "Rates its own steps for risk."],
      ["Paste your OpenAI API key"],
    );
    await open("local");
    await toReview();
    await shot("24-review-local-server", [
      "Persi sends nothing off this Mac",
      "No local model charge.",
    ]);

    // Jev chosen in a saved setup, without and then with its key.
    await open("jev");
    await toReview("Review your setup");
    await shot("25-review-jev-no-provider", ["Jev"]);
    await open("jev", "&jev=openrouter-key");
    await toReview();
    await shot("26-review-jev-key", [
      "OpenRouter gets your request and each step as text",
      "Agree and listen once",
    ]);

    // Probe the summary itself, including a grant revoked after the access step.
    await open("configured", "&perm=3");
    await toReview();
    const probe = async (value) =>
      page.evaluate((state) => {
        document.documentElement.dataset.probe = state;
        window.dispatchEvent(new Event("focus"));
      }, value);
    const checkStart = async (name, disabled) => {
      if ((await button(/^Agree and (listen once|start with typing)$/).isDisabled()) !== disabled)
        failures.push(`${name} ${pass} ${width}: incorrect Start availability`);
    };
    await shot("26a-granted", ["Agree and listen once"], ["Allow access", "Open System Settings"]);
    await checkStart("granted", false);
    for (const [change, expected] of [
      ["denied", ["Screen Recording", "Open System Settings"]],
      ["stop", ["Stop keys", "Input Monitoring", "Open System Settings"]],
      ["relaunch", ["Screen Recording", "Quit and reopen"]],
      ["restricted", ["administrator", "Screen Recording"]],
      ["project_call_on", ["A project call is in progress", "Wait for the call", "Check again"]],
      ["busy", ["Couldn’t check access", "Check again"]],
      ["pending", ["Checking access on this Mac"]],
    ]) {
      await probe(change);
      await dialog.getByText(expected[0], { exact: false }).first().waitFor();
      await shot(`26b-${change}`, expected, ["Allow access"]);
      await checkStart(change, true);
      if (change === "project_call_on") {
        await page.keyboard.press("Control+Alt+KeyH");
        await checkTestOnly();
        await checkStart(change, true);
        await shot("26b-shortcut-during-call", ["Shortcut works", "A project call is in progress"]);
      }
    }
    for (const [state, expected] of [
      ["ollama", ["Ollama", "Persi sends nothing off this Mac", "Text replies only"]],
      [
        "mixed",
        [
          "Ollama",
          "OpenRouter gets your request and each step as text",
          "Mac voice",
          "per session",
        ],
      ],
      [
        "router",
        [
          "Your OpenRouter key",
          "OpenRouter gets screen images",
          "OpenRouter bills the model and Jev checks",
        ],
      ],
    ]) {
      await open(state, state === "ollama" ? "" : "&jev=openrouter-key");
      await toReview();
      await shot(`26c-${state}`, expected, ["OpenAI", "Allow access"]);
      await checkStart(state, false);
    }

    // The first shortcut belongs to another app.
    await open("taken");
    await button("Turn on Persi Jarvis").click();
    await shot("27-shortcut-taken", ["Control + Option + H is taken", "Change"]);
    await button("Control + Option + K").click();
    await dialog.getByText("Choose a model").waitFor();

    await open("configured", "&lost=1");
    await shot("27a-saved-taken", ["Control + Option + H is taken", "Change"]);
    for (const [reason, description] of [
      ["live_control_on", "Live Control is open"],
      ["project_call_on", "A project call is in progress"],
      ["computer_action_on", "A computer action is running"],
    ]) {
      await open("configured", `&blocked=${reason}`);
      await button("Continue").click();
      await dialog.getByRole("alert").filter({ hasText: description }).waitFor();
      await shot(`27b-${reason}`, [description, "Wait for", "Check again"], ["is busy"]);
      await checkTestOnly();
    }

    // The ChatGPT plan: every status the check can report, each with its next step.
    for (const [state, expect] of Object.entries(PLAN_STATES)) {
      await open("fresh", `&plan=${state}`);
      await button("Turn on Persi Jarvis").click();
      await dialog.getByText("Choose a model").waitFor();
      await radio("Your ChatGPT plan").click();
      await dialog.locator(`[data-plan-state=${state}]`).waitFor();
      await shot(
        `30-plan-${state}`,
        ["Your ChatGPT plan", "covers planning only", "OpenAI, through Codex", ...expect],
        ["OpenAI API key"],
      );
      const disabled = await button("Continue").isDisabled();
      const usable = state === "ready" || state === "limit_reached";
      if (disabled === usable)
        failures.push(`plan ${state} ${pass} ${width}: Continue is ${disabled ? "off" : "on"}`);
      // A Continue that is off says why, next to it.
      const why = dialog.getByText("Continue turns on when your ChatGPT plan is ready.", {
        exact: false,
      });
      if (disabled && !(await why.isVisible()))
        failures.push(`plan ${state} ${pass} ${width}: Continue is off with no reason`);
    }
    // The plan's model and speed: Terra first and recommended, the cost of Faster and Ultrafast
    // said plainly.
    await open("fresh", "&plan=ready");
    await button("Turn on Persi Jarvis").click();
    await dialog.getByText("Choose a model").waitFor();
    await radio("Your ChatGPT plan").click();
    await dialog.locator("[data-plan-state=ready]").waitFor();
    // A first plan setup starts on the recommended Faster and says so before Continue saves it.
    await shot("35a-plan-chosen-summary", [
      "Model and speed: GPT-6.1 Terra, Faster",
      "Faster is recommended for a new setup and is saved with Continue.",
    ]);
    await dialog.locator("[data-plan-choice-open]").click();
    const choice = dialog.locator("[data-plan-choice]");
    await choice.waitFor();
    await shot("35-plan-choice", [
      "Recommended",
      "Speed",
      "Standard",
      "Faster",
      "Ultrafast",
      "Uses your plan fastest",
      "On any speed, each step also readies the next one",
      "each step uses more of your plan",
      "agree again",
      "Not tested with Persi Jarvis yet.",
    ]);
    const firstModel = await choice.getByRole("radio").first().innerText();
    if (!/Terra/.test(firstModel) || !/Recommended/.test(firstModel))
      failures.push(`plan choice ${pass} ${width}: Terra is not first and recommended`);
    if ((await choice.getByRole("radio", { name: /Luna/ }).count()) !== 0)
      failures.push(`plan choice ${pass} ${width}: a left-out model is offered`);
    // Only a model that lists Ultrafast is marked with it (the fixture's GPT-6.2 Sol).
    const sol = choice.getByRole("radio", { name: /^GPT-6.2 Sol/ });
    if (!/Ultrafast/.test(await sol.innerText()))
      failures.push(`plan choice ${pass} ${width}: GPT-6.2 Sol is not marked Ultrafast`);
    if (/Ultrafast/.test(await choice.getByRole("radio", { name: /^GPT-6.1 Terra/ }).innerText()))
      failures.push(`plan choice ${pass} ${width}: GPT-6.1 Terra is marked Ultrafast`);
    await sol.click();
    await choice.getByRole("radio", { name: /^Ultrafast/ }).click();
    await shot(
      "35b-plan-choice-sol-ultrafast",
      ["Uses your plan fastest"],
      ["has no Ultrafast tier", "Fastest answers"],
    );
    // Ultrafast on a model that lists only Faster: the note names the speed its steps run at.
    await choice.getByRole("radio", { name: /^GPT-6.1 Terra/ }).click();
    await shot("35c-plan-choice-ultrafast-fallback", [
      "GPT-6.1 Terra has no Ultrafast tier on your plan, so its steps run at Faster.",
    ]);
    await choice.getByRole("radio", { name: /^GPT-6.3 Astra/ }).click();
    await choice.getByRole("radio", { name: /^Faster/ }).click();
    await shot("36-plan-choice-astra-faster", [
      "GPT-6.3 Astra has no faster tier on your plan, so its steps run at Standard.",
    ]);
    if (
      (await choice.getByRole("radio", { name: /^GPT-6.3 Astra/ }).getAttribute("aria-checked")) !==
      "true"
    )
      failures.push(`plan choice ${pass} ${width}: Astra is not chosen`);
    await button("Done").click();
    await dialog.getByText("Model and speed: GPT-6.3 Astra, Faster").waitFor();
    await button("Continue").click();
    await dialog.getByText("All set on this Mac").waitFor();
    await button("Continue").click();
    await dialog.getByText("Talk to Persi Jarvis").waitFor();
    await button("Continue").click();
    await dialog.getByText("Ready when you are").waitFor();
    await shot("37-review-plan-new-model", ["Your ChatGPT plan", "Agree and listen once"]);

    // Check again picks up a sign-in made in Terminal.
    await open("fresh", "&plan=signed_out&planfix=1");
    await button("Turn on Persi Jarvis").click();
    await radio("Your ChatGPT plan").click();
    await dialog.locator("[data-plan-state=signed_out]").waitFor();
    await dialog.getByRole("button", { name: "Check again" }).click();
    await dialog.locator("[data-plan-state=ready]").waitFor();
    await shot("31-plan-checked-again", ["Codex is signed in with ChatGPT"]);
    await button("Continue").click();
    await dialog.getByText("All set on this Mac").waitFor();
    await button("Continue").click();
    await dialog.getByText("Talk to Persi Jarvis").waitFor();
    await button("Continue").click();
    await dialog.getByText("Ready when you are").waitFor();
    await shot(
      "32-review-plan",
      ["Your ChatGPT plan", "ChatGPT plan allowance", "OpenAI’s terms", "Same model"],
      ["per session"],
    );
    // A plan saved at its limit: the summary says when steps can run, not "ready".
    await open("fresh", "&plan=limit_reached");
    await button("Turn on Persi Jarvis").click();
    await radio("Your ChatGPT plan").click();
    await dialog.locator("[data-plan-state=limit_reached]").waitFor();
    await button("Continue").click();
    await dialog.getByText("All set on this Mac").waitFor();
    await button("Continue").click();
    await dialog.getByText("Talk to Persi Jarvis").waitFor();
    await button("Continue").click();
    await dialog.getByText("Ready after").waitFor();
    await shot(
      "34-review-plan-limit",
      ["Ready after", "Limit reached", "Steps are refused until", "never bought credits"],
      ["Ready when you are"],
    );
    // A saved plan comes back saved, with its status.
    await open("plan");
    await toReview();
    await changeModel();
    await dialog.locator("[data-plan-state=ready]").waitFor();
    await shot("33-model-plan-saved", ["Your ChatGPT plan", "Saved"], ["OpenAI API key"]);

    // Keyboard only, from the first page to the last.
    await open("fresh");
    // Enter on the first button reads the settings again until they have loaded.
    await dialog
      .getByRole("button", { name: "Try the mic" })
      .and(page.locator(":enabled"))
      .waitFor();
    if (await tabTo("Turn on Persi Jarvis")) {
      await page.keyboard.press("Enter");
      await dialog.getByText("Choose a model").waitFor();
      if (await tabTo("GPT-6.3 Astra")) {
        await page.keyboard.press("Enter");
        // Checked at once: a pick lost to a late focus move would only show on the last page.
        if ((await radio("GPT-6.3 Astra").getAttribute("aria-checked")) !== "true")
          failures.push(`keyboard ${pass} ${width}: Enter did not choose GPT-6.3 Astra`);
      }
      let typed = false;
      for (let i = 0; i < 20 && !typed; i++) {
        await page.keyboard.press("Tab");
        typed = await page.evaluate(() => document.activeElement?.type === "password");
      }
      if (!typed) failures.push(`keyboard ${pass} ${width}: Tab never reaches the key field`);
      await page.keyboard.type("sk-fixture-not-real");
      await shot("40-keyboard-model", ["GPT-6.3 Astra"]);
      if (await tabTo("Continue")) {
        await page.keyboard.press("Enter");
        await dialog.getByText("All set on this Mac").waitFor();
        await shot("41-keyboard-access");
        if (await tabTo("Continue")) {
          await page.keyboard.press("Enter");
          await dialog.getByText("Talk to Persi Jarvis").waitFor();
          await shot("42-keyboard-voice");
          if (await tabTo("Continue")) {
            await page.keyboard.press("Enter");
            await dialog.getByText("Ready when you are").waitFor();
            await tabTo("Agree and listen once");
            await shot("43-keyboard-review", ["GPT-6.3 Astra"]);
          }
        }
      }
    }
    // Keyboard only on access: every Allow is reachable and each grant ticks.
    await open("configured", "&perm=0");
    const closesBeforeAccess = await closes();
    if (await tabTo("Continue")) {
      await page.keyboard.press("Enter");
      await dialog.getByText("Allow access on this Mac").waitFor();
      // Four grants: Act, See, then Microphone and Speech Recognition for Hear. A press can be
      // dropped while the page is busy, for example reading access again on window focus, so
      // press Allow again until all three are allowed. More than one dropped press fails.
      const grant = async () => {
        const before = await dialog.innerText();
        await page.keyboard.press("Enter");
        return page
          .waitForFunction(
            (was) => document.querySelector("[data-slot=dialog-popup]")?.innerText !== was,
            before,
            { timeout: 3_000 },
          )
          .then(() => page.waitForTimeout(200))
          .then(
            () => true,
            () => false,
          );
      };
      let dropped = 0;
      for (let n = 0; n < 8 && !(await dialog.innerText()).includes("3 of 3 allowed"); n++) {
        if (!(await tabTo("Allow"))) break;
        if (!(await grant())) dropped++;
      }
      if (dropped > 1)
        failures.push(`keyboard ${pass} ${width}: ${dropped} Allow presses changed nothing`);
    }
    await shot("44-keyboard-access-ready", ["3 of 3 allowed"]);
    // The fixture stays mounted after Close. Reaching 3 of 3 on a retry can hide a lost Enter.
    if ((await closes()) !== closesBeforeAccess)
      failures.push(`keyboard ${pass} ${width}: granting access closed setup`);
    // The local speech model (1923) in the voice step, in each state it can be in. Without
    // ?localmodel= the voice step above offers Apple and OpenAI speech.
    for (const [model, expected, refuse] of [
      ["absent", ["NVIDIA Parakeet", "671 MB download.", "Download"], ["Try again"]],
      ["downloading", ["NVIDIA Parakeet", "42%", "Cancel"], ["Try again"]],
      ["failed", ["NVIDIA Parakeet", LOCAL_NOT_PUBLISHED, "Try again"], [/connection/i]],
      ["ready", ["NVIDIA Parakeet", "Uses 671 MB.", "Use"], ["Download", "Try again"]],
    ]) {
      await open("configured", `&perm=3&localmodel=${model}`);
      await toReview();
      await dialog.locator('[data-return="change-voice"]').click();
      await dialog.getByText("Talk shortcut").waitFor();
      const row = dialog.locator('[data-speech-model="parakeet-v3"]');
      await row.scrollIntoViewIfNeeded();
      await shot(`60-voice-local-${model}`, expected, ["Cloud", "cloud", "Skip", ...refuse]);
      if ((await dialog.locator("[data-speech-model]").count()) !== 3)
        failures.push(`voice local ${model} ${pass} ${width}: not three models listed`);
      if (
        model === "failed" &&
        !(await row.locator(".text-error-foreground", { hasText: LOCAL_NOT_PUBLISHED }).count())
      )
        failures.push(`voice local failed ${pass} ${width}: the error is not in the error colour`);
      if (model === "ready") {
        // Use saves the choice at once; Continue still saves only what changed on this page.
        await row.getByRole("button", { name: "Use", exact: true }).click();
        await row.getByText("In use").waitFor({ timeout: 3_000 });
        await shot(`60-voice-local-in-use`, ["In use"], ["Download"]);
      }
    }
    // Voice permission rows on the welcome page (1955, M3-02): a row stays once listed and says
    // what macOS allows, apart from whether the microphone is open or has no input.
    const voiceStatus = (name) =>
      dialog.locator(`[data-voice-row="${name}"]`).getAttribute("data-status");
    const expectVoice = async (step, microphone, speech) => {
      const got = [await voiceStatus("microphone"), await voiceStatus("speech")].join(",");
      if (got !== `${microphone},${speech}`)
        failures.push(`voice rows ${step} ${pass} ${width}: ${got}, not ${microphone},${speech}`);
    };
    await open("fresh", "&perm=2");
    await dialog.getByRole("button", { name: "Try the mic" }).click();
    await dialog.locator('[data-voice-row="speech"]').waitFor();
    await expectVoice("asked", "ask", "ask");
    await shot("70-voice-rows-not-asked", ["Microphone", "Speech Recognition"]);
    await dialog.locator('[data-voice-row="microphone"]').getByRole("button").click();
    await dialog.locator('[data-voice-row="microphone"][data-status="allowed"]').waitFor();
    await expectVoice("microphone allowed", "allowed", "ask");
    await shot("71-voice-rows-microphone-allowed", ["Microphone", "Allowed", "Off now."]);
    await dialog.locator('[data-voice-row="speech"]').getByRole("button").click();
    await dialog.locator('[data-voice-row="speech"][data-status="allowed"]').waitFor();
    await expectVoice("both allowed", "allowed", "allowed");
    await shot("72-voice-rows-both-allowed", ["Microphone", "Speech Recognition"]);
    await dialog.getByRole("button", { name: "Try the mic" }).click();
    await page.evaluate(() => window.__practice.signal("listening"));
    await dialog.locator('[data-voice-row="microphone"][data-status="listening"]').waitFor();
    await shot("73-voice-rows-listening", ["Listening now."]);
    await page.evaluate(() => {
      window.__practice.signal("noMicrophone");
      window.__practice.finish();
    });
    await dialog.locator('[data-voice-row="microphone"][data-status="noInput"]').waitFor();
    await shot("74-voice-rows-no-microphone-found", [
      "Allowed, but no microphone is sending sound.",
    ]);
    await open("fresh", "&perm=2&deny=microphone");
    await dialog.getByRole("button", { name: "Try the mic" }).click();
    await dialog.locator('[data-voice-row="microphone"][data-status="off"]').waitFor();
    await shot("75-voice-rows-turned-off", [
      "Turned off for Persi in System Settings.",
      "Open System Settings",
    ]);
    // On the OpenAI speech route Speech Recognition is the backup: offered, marked Optional.
    await open("openaispeech", "&perm=2");
    await dialog.getByRole("button", { name: "Try the mic" }).click();
    await dialog.locator('[data-voice-row="speech"][data-optional]').waitFor();
    await shot("76-voice-rows-speech-optional", ["Optional", "OpenAI hears your requests."]);
    // The model list the voice step is built for, with every download state.
    await page.goto(`${origin}/?view=speech&theme=${theme}`);
    await page.getByText("Speech to text").first().waitFor();
    await page.waitForTimeout(200);
    await page.screenshot({ path: NodePath.join(output, `50-speech-states-${pass}-${width}.png`) });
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
