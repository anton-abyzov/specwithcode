// Build first: node node_modules/vite-plus/bin/vp build --config apps/web/tests/integrations-layout/vite.config.ts
// Then: node apps/web/tests/integrations-layout/verify.mjs /absolute/evidence-dir
// Always headless. Serves the fixture only; every other request is aborted. Fictional data.
import * as NodeAssert from "node:assert/strict";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { auditLayout, keyboardAudit, popupAudit } from "./audit.mjs";

process.env.PWDEBUG = "0";
process.env.PLAYWRIGHT_HTML_OPEN = "never";
const { chromium } = process.env.STUDIO_PLAYWRIGHT_MODULE
  ? await import(NodeURL.pathToFileURL(process.env.STUDIO_PLAYWRIGHT_MODULE).href)
  : NodeModule.createRequire(NodePath.resolve("apps/server/package.json"))("playwright-core");

const root = NodePath.resolve(".artifacts/integrations-layout/site");
if (!process.argv[2] || !NodePath.isAbsolute(process.argv[2]))
  throw new Error("Pass an absolute evidence directory outside the checkout.");
const output = NodePath.resolve(process.argv[2]);
await NodeFSP.mkdir(output, { recursive: true });
{
  // Compared as real paths, so a link back into the checkout does not pass.
  const [checkout, evidence] = await Promise.all([
    NodeFSP.realpath(process.cwd()),
    NodeFSP.realpath(output),
  ]);
  NodeAssert.ok(
    evidence !== checkout && !evidence.startsWith(checkout + NodePath.sep),
    "Keep evidence outside the checkout",
  );
}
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
/**
 * Each view the gate measures. `state` picks the machine the page is set up for
 * (see the tabs fixture): `other` is a machine you are not sitting at, `viewonly`
 * one your sign-in may not change. `popup` views open one popup and try the
 * arrows and Enter on its rows.
 */
const VIEWS = [
  { name: "access", tab: "access" },
  { name: "access-view-only", tab: "access", state: "viewonly" },
  { name: "mcp", tab: "mcp" },
  { name: "mcp-remote", tab: "mcp", state: "other" },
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
  {
    name: "mcp-machine-menu",
    tab: "mcp",
    popup: true,
    prepare: async (page) => {
      await page.locator("button[aria-haspopup=menu]").first().click({ timeout: 5000 });
      await page.getByRole("menu").waitFor({ timeout: 5000 });
    },
  },
  { name: "devices", tab: "devices" },
  { name: "devices-remote", tab: "devices", state: "other" },
  {
    name: "devices-limit-list",
    tab: "devices",
    popup: true,
    prepare: async (page) => {
      await page.locator("[role=tabpanel] [role=combobox]").first().click();
      await page.getByRole("listbox").waitFor({ timeout: 5000 });
    },
  },
  { name: "preview", tab: "preview" },
  // The rows only the desktop app switches on, switched on.
  { name: "preview-desktop", tab: "preview", desktop: true },
];

const only = process.env.LAYOUT_ONLY?.split(",");
for (const wanted of only ?? [])
  if (!VIEWS.some((view) => view.name === wanted))
    throw new Error(
      `LAYOUT_ONLY names no view: ${wanted}. Views: ${VIEWS.map((view) => view.name).join(", ")}`,
    );
const chosen = VIEWS.filter((view) => !only || only.includes(view.name));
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
    const query = { tab: view.tab, theme, locale, state: view.state ?? "ready" };
    if (view.desktop) query.desktop = "1";
    await page.goto(`${origin}/?${new URLSearchParams(query)}`);
    await page.getByRole("tabpanel").waitFor({ timeout: 10_000 });
    await view.prepare?.(page);
    // Measured at rest: fonts in, and every fade and slide run to its end.
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.allSettled(document.getAnimations().map((animation) => animation.finished));
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    });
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
           <div style="position:relative;width:100px;height:20px"><div style="position:absolute;width:300px">planted placed</div></div>
           <div style="width:20px"><svg aria-label="planted drawing" width="80" height="16"><rect width="80" height="16"/></svg></div>
           <p style="font-size:11px">planted small</p>
           <p style="color:#999;background:#fff">planted faint</p>
           <div style="opacity:.5"><p style="color:#fff;background:#000">planted faded</p></div>
           <p style="width:60px;overflow:hidden;white-space:nowrap">planted clipped label text</p>
           <p style="width:60px;height:16px;line-height:16px;overflow:hidden">planted clamped label text that runs on</p>
           <input style="width:50px;font-size:10px;color:#000;background:#fff" class="placeholder:text-[#ccc]" placeholder="planted placeholder that is long">
           <button style="min-height:0;height:20px">planted short</button>
           <button style="min-height:0;height:31.75px">planted nearly</button>
           <button aria-disabled="true">planted fake</button>
           <div role="switch" aria-checked="false" aria-disabled="true" tabindex="-1"><button tabindex="-1" id="planted-inner">planted inner</button></div>
           <div role="button" tabindex="-1">planted unreachable</div>
           <div role="button" tabindex="0" onclick="void 0">planted deaf</div>
           <div role="radiogroup" aria-label="planted group"><button role="radio" aria-checked="true">planted one</button><button role="radio" aria-checked="false" tabindex="-1">planted two</button></div>
           <div role="radiogroup" aria-label="planted partial" onkeydown="if (event.key.startsWith('Arrow')) this.children[1].focus()"><button role="radio" aria-checked="true">planted first</button><button role="radio" aria-checked="false" tabindex="-1">planted second</button><button role="radio" aria-checked="false" tabindex="-1">planted three</button></div>
           <div aria-disabled="true"><button style="color:#eee;background:#fff" onclick="void 0">planted wrapped</button></div>
           <button disabled style="color:#ccc;background:#fff">planted off</button>
         </div>`,
      );
    });
    const seen = [...(await page.evaluate(auditLayout)), ...(await keyboardAudit(page))];
    for (const [defect, pattern] of [
      ["an element wider than its container", /wider than its container: div "planted wide"/],
      ["a placed element wider than its box", /wider than its container: div "planted placed"/],
      ["a drawing wider than its container", /wider than its container: svg "planted drawing"/],
      ["text under 12 px", /text at 11 px: p "planted small"/],
      ["low contrast", /contrast 2\.\d+: p "planted faint"/],
      ["low contrast through a faded group", /contrast [34]\.\d+: p "planted faded"/],
      ["a clipped label", /clipped: p "planted clipped/],
      ["a label clipped from below", /clipped from below: p "planted clamped/],
      ["a small placeholder", /text at 10 px: placeholder of input/],
      ["a faint placeholder", /contrast 1\.\d+: placeholder of input/],
      ["a clipped placeholder", /clipped: placeholder of input/],
      ["a short button", /20 px tall: button "planted short"/],
      ["a button nothing listens on", /nothing listens on: button "planted short"/],
      ["a group member the arrows skip", /arrow keys never reach: button "planted three"/],
      ["a working button under a marked wrapper", /contrast 1\.\d+: button "planted wrapped"/],
      ["a button a quarter pixel short", /31\.75 px tall: button "planted nearly"/],
      [
        "a control that only looks disabled",
        /marked disabled but still takes keys: button "planted fake"/,
      ],
      ["a control the keyboard cannot reach", /Tab never reaches: div "planted unreachable"/],
      ["a control that ignores Enter", /Enter does nothing on: div "planted deaf"/],
      ["a control that ignores Space", /Space does nothing on: div "planted deaf"/],
      ["a group without arrow keys", /arrow keys do not move inside: div "planted group"/],
    ])
      NodeAssert.ok(
        seen.some((line) => pattern.test(line)),
        `the gate missed ${defect}:\n${seen.filter((line) => line.includes("planted")).join("\n")}`,
      );
    NodeAssert.ok(
      !seen.some((line) => line.includes("planted off")),
      "a really disabled button was not exempt",
    );
    await page.close();
  }
  // The same for a popup: a row with no handler, a row the arrows cannot reach, and a
  // row whose Enter lands on another row.
  for (const [rows, keys, expected] of [
    [
      `<div role="menuitem" tabindex="-1">planted idle row</div>
       <div role="menuitem" tabindex="-1" onclick="void 0">planted far row</div>`,
      "if (event.key.startsWith('Arrow')) this.children[0].focus()",
      [
        ["a popup row nothing listens on", /nothing listens on the row: "planted idle row"/],
        ["a popup row that ignores Enter", /Enter does nothing on the row: "planted idle row"/],
        ["a popup row the arrows skip", /arrow keys never reach the row: "planted far row"/],
      ],
    ],
    [
      `<div role="menuitem" tabindex="-1" onclick="void 0">planted first row</div>
       <div role="menuitem" tabindex="-1" onclick="void 0">planted proxy row</div>`,
      "if (event.key === 'ArrowDown') this.children[1].focus(); if (event.key === 'ArrowUp') this.children[0].focus(); if (event.key === 'Enter') this.children[0].click()",
      [
        [
          "a popup row whose Enter acts on another row",
          /Enter does nothing on the row: "planted proxy row"/,
        ],
      ],
    ],
    [
      // Focus stays on the popup and the rows are only highlighted; Enter is taken by
      // the popup and clicks the first row whichever one is lit.
      `<div role="menuitem" onclick="void 0">planted top row</div>
       <div role="menuitem" onclick="void 0">planted lit row</div>`,
      "const lit = (index) => [...this.children].forEach((row, at) => row.toggleAttribute('data-highlighted', at === index)); if (event.key === 'ArrowDown') lit(1); if (event.key === 'ArrowUp') lit(0); if (event.key === 'Enter') { event.preventDefault(); this.children[0].click(); }",
      [
        [
          "a highlighted popup row whose Enter acts on another row",
          /Enter does nothing on the row: "planted lit row"/,
        ],
      ],
    ],
  ]) {
    const page = await open(VIEWS[0], { width: 560, theme: "light", locale: "en" });
    await page.evaluate(
      ({ rows, keys }) => {
        document.body.insertAdjacentHTML(
          "beforeend",
          `<div role="menu" tabindex="-1" onkeydown="${keys}">${rows}</div>`,
        );
        document.querySelector("body > [role=menu]").focus();
      },
      { rows, keys },
    );
    const seen = await popupAudit(page, async () => {});
    for (const [defect, pattern] of expected)
      NodeAssert.ok(
        seen.some((line) => pattern.test(line)),
        `the gate missed ${defect}:\n${seen.join("\n")}`,
      );
    await page.close();
  }

  // Each run has its own page and its own focus, so several go at once.
  const queue = chosen.flatMap((view) =>
    WIDTHS.flatMap((width) =>
      THEMES.flatMap((theme) => LOCALES.map((locale) => ({ view, width, theme, locale }))),
    ),
  );
  const measure = async ({ view, width, theme, locale }) => {
    const label = `${view.name}-${width}-${theme}-${locale}`;
    let page;
    try {
      page = await open(view, { width, theme, locale });
    } catch (error) {
      failures.push(`${label}: did not open: ${String(error).split("\n")[0]}`);
      return;
    }
    const found = await page.evaluate(auditLayout);
    found.push(...(await (view.popup ? popupAudit(page, view.prepare) : keyboardAudit(page))));
    runs += 1;
    if (found.length > 0) {
      failures.push(...found.map((line) => `${label}: ${line}`));
      await page.screenshot({ path: NodePath.join(output, `fail-${label}.png`), fullPage: true });
    } else if (locale === "en" && (width === 360 || width === 1100)) {
      await page.screenshot({ path: NodePath.join(output, `${label}.png`), fullPage: true });
    }
    await page.close();
  };
  const workers = Number(process.env.LAYOUT_WORKERS ?? 6);
  await Promise.all(
    Array.from({ length: workers }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) await measure(next);
    }),
  );
  failures.sort();

  // The height budget: no tab is taller than 1,800 px in a 560 by 800 window.
  const heights = {};
  for (const view of chosen) {
    if (view.prepare) continue;
    for (const theme of THEMES)
      for (const locale of LOCALES) {
        let page;
        try {
          page = await open(view, { width: 560, theme, locale });
        } catch (error) {
          failures.push(
            `${view.name}-560-${theme}-${locale}: did not open: ${String(error).split("\n")[0]}`,
          );
          continue;
        }
        const height = await page.evaluate(() =>
          Math.max(
            document.documentElement.scrollHeight,
            ...Array.from(document.querySelectorAll("*"), (element) =>
              /auto|scroll/.test(getComputedStyle(element).overflowY) ? element.scrollHeight : 0,
            ),
          ),
        );
        heights[`${view.name}-${theme}-${locale}`] = height;
        if (height > HEIGHT_BUDGET)
          failures.push(
            `${view.name}-560-${theme}-${locale}: ${height} px tall, over ${HEIGHT_BUDGET}`,
          );
        await page.close();
      }
  }
  const expected = chosen.length * WIDTHS.length * THEMES.length * LOCALES.length;
  if (runs !== expected) failures.push(`runs: ${runs} of ${expected} views were measured`);

  const report = {
    ok: failures.length === 0 && errors.length === 0,
    headless: true,
    // A filtered run proves nothing about the views it left out.
    partial: chosen.length !== VIEWS.length,
    views: chosen.map((view) => view.name),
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
  } else
    console.log(
      JSON.stringify({
        ok: true,
        partial: report.partial,
        runs,
        tallest: Math.max(0, ...Object.values(heights)),
      }),
    );
} finally {
  await browser?.close();
  await new Promise((done) => server.close(done));
}
