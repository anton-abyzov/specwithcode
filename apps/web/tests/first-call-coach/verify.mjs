// Headless screenshots and checks of the Persi Jarvis first-call hint and steps. Run after building:
//   node node_modules/vite-plus/bin/vp build --config apps/web/tests/first-call-coach/vite.config.ts --outDir /tmp/persi-first-call/site
//   node apps/web/tests/first-call-coach/verify.mjs /tmp/persi-first-call/site /absolute/owned/report-dir [label]
// Set STUDIO_TEST_CHROMIUM (or STUDIO_CHROME) to a headless Chromium. Each shot is cropped to the
// popup. Exits non-zero when a view misses an expected text, shows a rejected one or throws.
// With the label "before" the words are only printed, for a shot of the earlier copy.
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const { chromium } = process.env.STUDIO_PLAYWRIGHT_MODULE
  ? await import(NodeURL.pathToFileURL(process.env.STUDIO_PLAYWRIGHT_MODULE).href)
  : NodeModule.createRequire(NodePath.resolve("apps/server/package.json"))("playwright-core");
const site = NodePath.resolve(process.argv[2] ?? "/tmp/persi-first-call/site");
const output = NodePath.resolve(process.argv[3] ?? "/tmp/persi-first-call/evidence");
const label = process.argv[4] ?? "after";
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

// No step may send typing to Persi's own chat, or say "Type" without saying where.
const NEVER = ["Studio", "chat", "composer", "Type “"];
const HOW = "Click in the Persi Jarvis bar, type it and press Return.";
const VIEWS = [
  {
    name: "hint",
    query: "view=hint",
    expect: [
      "the Persi Jarvis bar appears. Click in it to type",
      "Command + Shift + Space",
      "never on Persi",
    ],
  },
  {
    name: "coach-1",
    query: "view=coach&step=1",
    expect: [
      "Try it, 1 of 5",
      "Open Persi releases on GitHub in a new tab.",
      HOW,
      "Command + Shift + Space",
      "Show the bar",
    ],
  },
  { name: "coach-2", query: "view=coach&step=2", expect: ["Try it, 2 of 5", "Scroll down.", HOW] },
  {
    name: "coach-3",
    query: "view=coach&step=3",
    expect: [
      "Try it, 3 of 5",
      "Point to the latest release.",
      "It points in the window in front.",
      HOW,
    ],
  },
  {
    name: "coach-4",
    query: "view=coach&step=4",
    expect: ["Try it, 4 of 5", "Point to Maya’s message about the launch.", HOW],
  },
  {
    name: "coach-5",
    query: "view=coach&step=5",
    expect: [
      "Try it, 5 of 5",
      "Make this window bigger.",
      "Persi Jarvis suggests one",
      "Show the bar",
      HOW,
    ],
    reject: ["Click a Calendar window first", "select a window", "click a window"],
  },
  {
    name: "coach-1-open",
    query: "view=coach&step=1&bar=open",
    expect: ["Show the bar"],
    press: "The bar is open, but it could not take the keyboard. Click in it to type.",
  },
  {
    name: "coach-1-failed",
    query: "view=coach&step=1&bar=failed",
    expect: ["Show the bar"],
    press:
      "Persi Jarvis could not show the bar. If you don't see it, click the Persi Jarvis button.",
  },
  {
    name: "coach-5-no-shortcut",
    query: "view=coach&step=5&shortcut=0",
    expect: ["Or click the microphone in the bar and say it."],
    reject: ["Command +"],
  },
];

const problems = [];
for (const theme of ["light", "dark"]) {
  for (const view of VIEWS) {
    const page = await browser.newPage({
      viewport: { width: 760, height: 560 },
      deviceScaleFactor: 2,
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    await page.goto(`${origin}/?${view.query}&theme=${theme}`);
    const popup = page.locator(`[data-first-call="${view.name === "hint" ? "hint" : "coach"}"]`);
    await popup.waitFor({ timeout: 15_000 });
    // The earlier coach had no initial step: walk to it with Next.
    const want = Number(new URLSearchParams(view.query).get("step") ?? "1");
    if (label === "before" && view.name.startsWith("coach")) {
      for (let i = 1; i < want; i++) await page.getByRole("button", { name: "Next" }).click();
    }
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all(
        document
          .getAnimations()
          .filter((a) => a.effect?.getTiming().iterations !== Infinity)
          .map((a) => a.finished.catch(() => {})),
      );
    });
    const text = await popup.innerText();
    console.log(theme, view.name, JSON.stringify(text.split("\n").filter(Boolean)));
    if (label !== "before") {
      for (const expected of view.expect)
        if (!text.includes(expected)) problems.push(`${theme} ${view.name}: missing "${expected}"`);
      for (const rejected of [...NEVER, ...(view.reject ?? [])])
        if (text.includes(rejected))
          problems.push(`${theme} ${view.name}: unexpected "${rejected}"`);
      if (view.name === "coach-1" || view.name === "coach-5") {
        await page.getByRole("button", { name: "Show the bar" }).click();
        const calls = await page.evaluate(() => window.showBar);
        const rect = await popup.boundingBox();
        if (
          calls.length !== 1 ||
          !rect ||
          !calls[0] ||
          Math.abs(calls[0].x - rect.x) > 1 ||
          Math.abs(calls[0].y - rect.y) > 1 ||
          Math.abs(calls[0].w - rect.width) > 1 ||
          Math.abs(calls[0].h - rect.height) > 1
        )
          problems.push("Show the bar missed the coach bounds");
      }
      if (view.press) {
        // The line after a press that did not reach the bar, shot with the card.
        await page.getByRole("button", { name: "Show the bar" }).click();
        await page
          .getByText(view.press)
          .waitFor({ timeout: 5_000 })
          .catch(() => {
            problems.push(`${theme} ${view.name}: missing "${view.press}"`);
          });
      }
    }
    // Cropped to the popup with a small margin, never the whole page.
    const box = await popup.boundingBox();
    await page.screenshot({
      path: NodePath.join(output, `${label}-${view.name}-${theme}.png`),
      clip: { x: box.x - 8, y: box.y - 8, width: box.width + 16, height: box.height + 16 },
    });
    if (errors.length) problems.push(`${theme} ${view.name}: ${errors.join("; ")}`);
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
