// Build first: node node_modules/vite-plus/bin/vp build --config apps/web/tests/integrations-layout/vite.config.ts
// Then: node apps/web/tests/integrations-layout/verify.mjs /absolute/evidence-dir
// Always headless. Serves the fixture only; every other request is aborted. Fictional data.
import * as NodeAssert from "node:assert/strict";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { auditLayout, tabOrder } from "./audit.mjs";

process.env.PWDEBUG = "0";
process.env.PLAYWRIGHT_HTML_OPEN = "never";
const { chromium } = process.env.STUDIO_PLAYWRIGHT_MODULE
  ? await import(NodeURL.pathToFileURL(process.env.STUDIO_PLAYWRIGHT_MODULE).href)
  : NodeModule.createRequire(NodePath.resolve("apps/server/package.json"))("playwright-core");

const root = NodePath.resolve(".artifacts/integrations-layout/site");
if (!process.argv[2]) throw new Error("Pass an absolute evidence directory outside the checkout.");
const output = NodePath.resolve(process.argv[2]);
NodeAssert.ok(
  !output.startsWith(process.cwd() + NodePath.sep),
  "Keep evidence outside the checkout",
);
await NodeFSP.mkdir(output, { recursive: true });
const MIME = { ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2" };
const server = NodeHttp.createServer(async (req, res) => {
  try {
    const pathname = new URL(req.url, "http://localhost").pathname;
    const file = NodePath.resolve(root, `.${pathname === "/" ? "/index.html" : pathname}`);
    if (!file.startsWith(root + NodePath.sep)) return void res.writeHead(403).end();
    const body = await NodeFSP.readFile(file);
    res.writeHead(200, { "Content-Type": MIME[NodePath.extname(file)] ?? "text/html" }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const origin = `http://127.0.0.1:${server.address().port}`;

const WIDTHS = [360, 390, 560, 728, 1100, 1600];
const THEMES = ["light", "dark"];
const LOCALES = ["en", "de", "ru"];
const HEIGHT_BUDGET = 1800;
/** Each view the gate measures: a tab as it opens, and the guided add after a paste. */
const VIEWS = [
  { name: "access", tab: "access" },
  { name: "mcp", tab: "mcp" },
  {
    name: "mcp-add",
    tab: "mcp",
    prepare: async (page) => {
      const card = page.getByTestId("add-server");
      await card.getByRole("textbox").fill("https://mcp.higgsfield.ai/mcp");
      // The button after the box, whatever the language calls it.
      await card.getByRole("textbox").locator("xpath=following::button[1]").click();
      await card.getByTestId("add-summary").waitFor({ timeout: 5000 });
    },
  },
  { name: "devices", tab: "devices" },
  { name: "preview", tab: "preview" },
];

const only = process.env.LAYOUT_ONLY?.split(",");
const failures = [];
const errors = [];
let runs = 0;
let browser;
try {
  browser = await chromium.launch({
    headless: true,
    ...(process.env.STUDIO_TEST_CHROMIUM
      ? { executablePath: process.env.STUDIO_TEST_CHROMIUM }
      : { channel: "chrome" }),
  });
  const open = async (view, { width, height = 800, theme, locale }) => {
    const page = await browser.newPage({ viewport: { width, height }, reducedMotion: "reduce" });
    page.on("pageerror", (error) => errors.push(`${view.name}: ${error}`));
    await page.route("**/*", (route) =>
      route.request().url().startsWith(origin) ? route.continue() : route.abort(),
    );
    await page.goto(`${origin}/?${new URLSearchParams({ tab: view.tab, theme, locale })}`);
    await page.getByRole("tabpanel").waitFor();
    await view.prepare?.(page);
    await page.evaluate(() => document.fonts.ready);
    return page;
  };

  // The gate first proves it sees each kind of defect, planted in a real tab.
  {
    const page = await open(VIEWS[0], { width: 560, theme: "light", locale: "en" });
    await page.evaluate(() => {
      const panel = document.querySelector("[role=tabpanel]");
      panel.insertAdjacentHTML(
        "beforeend",
        `<div style="width:200px">
           <div style="width:400px">planted wide</div>
           <p style="font-size:11px">planted small</p>
           <p style="color:#999;background:#fff">planted faint</p>
           <p style="width:60px;overflow:hidden;white-space:nowrap">planted clipped label text</p>
           <button style="min-height:0;height:20px">planted short</button>
           <button aria-disabled="true">planted fake</button>
           <div role="button" tabindex="-1">planted unreachable</div>
           <button disabled style="color:#ccc;background:#fff">planted off</button>
         </div>`,
      );
    });
    const seen = [...(await page.evaluate(auditLayout)), ...(await tabOrder(page))];
    for (const [defect, pattern] of [
      ["an element wider than its container", /wider than its container: div "planted wide"/],
      ["text under 12 px", /text at 11 px: p "planted small"/],
      ["low contrast", /contrast 2\.\d+: p "planted faint"/],
      ["a clipped label", /clipped: p "planted clipped/],
      ["a short button", /20 px tall: button "planted short"/],
      [
        "a control that only looks disabled",
        /marked disabled but still takes keys: button "planted fake"/,
      ],
      ["a control the keyboard cannot reach", /Tab never reaches: div "planted unreachable"/],
    ])
      NodeAssert.ok(
        seen.some((line) => pattern.test(line)),
        `the gate missed ${defect}`,
      );
    NodeAssert.ok(
      !seen.some((line) => line.includes("planted off")),
      "a really disabled button was not exempt",
    );
    await page.close();
  }

  for (const view of VIEWS) {
    if (only && !only.includes(view.name)) continue;
    for (const width of WIDTHS)
      for (const theme of THEMES)
        for (const locale of LOCALES) {
          const label = `${view.name}-${width}-${theme}-${locale}`;
          let page;
          try {
            page = await open(view, { width, theme, locale });
          } catch (error) {
            failures.push(`${label}: did not open: ${String(error).split("\n")[0]}`);
            continue;
          }
          const found = await page.evaluate(auditLayout);
          // The keyboard walk does not depend on the theme, so it runs once per width and language.
          if (theme === "light") found.push(...(await tabOrder(page)));
          runs += 1;
          if (found.length > 0) {
            failures.push(...found.map((line) => `${label}: ${line}`));
            await page.screenshot({
              path: NodePath.join(output, `fail-${label}.png`),
              fullPage: true,
            });
          } else if (locale === "en" && (width === 360 || width === 1100)) {
            await page.screenshot({ path: NodePath.join(output, `${label}.png`), fullPage: true });
          }
          await page.close();
        }
  }

  // The height budget: no tab is taller than 1,800 px in a 560 by 800 window.
  const heights = {};
  for (const view of VIEWS) {
    if (view.prepare || (only && !only.includes(view.name))) continue;
    for (const locale of LOCALES) {
      const page = await open(view, { width: 560, theme: "light", locale });
      const height = await page.evaluate(() =>
        Math.max(
          document.documentElement.scrollHeight,
          ...Array.from(document.querySelectorAll("*"), (element) =>
            /auto|scroll/.test(getComputedStyle(element).overflowY) ? element.scrollHeight : 0,
          ),
        ),
      );
      heights[`${view.name}-${locale}`] = height;
      if (height > HEIGHT_BUDGET)
        failures.push(`${view.name}-560-${locale}: ${height} px tall, over ${HEIGHT_BUDGET}`);
      await page.close();
    }
  }

  const report = {
    ok: failures.length === 0 && errors.length === 0,
    headless: true,
    runs,
    heights,
    failures,
    errors,
  };
  await NodeFSP.writeFile(NodePath.join(output, "layout.json"), JSON.stringify(report, null, 2));
  if (!report.ok) {
    const unique = [...new Set(failures.map((line) => line.slice(line.indexOf(": ") + 2)))];
    console.error(`${failures.length} findings, ${unique.length} distinct:`);
    for (const line of unique.slice(0, 80))
      console.error(
        `- ${line} [${failures.filter((entry) => entry.endsWith(line)).length}x, first ${failures.find((entry) => entry.endsWith(line)).split(": ")[0]}]`,
      );
    for (const line of errors.slice(0, 10)) console.error(`page error: ${line}`);
    process.exitCode = 1;
  } else console.log(JSON.stringify({ ok: true, runs, heights }));
} finally {
  await browser?.close();
  await new Promise((done) => server.close(done));
}
