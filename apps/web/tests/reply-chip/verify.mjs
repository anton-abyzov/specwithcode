// Build first: vp build --config apps/web/tests/reply-chip/vite.config.ts
//
// The project header's reply and view control, between the workers button and project
// settings. At each width, light and dark:
// - it is an icon with no text, the same size as the icon buttons beside it, and the
//   bar never overflows;
// - its accessible name states the reply style and the view level;
// - its tooltip names both settings with their current values and what they do, and
//   the menu still lists the view levels.
//
// Headless Chromium only. Usage:
// STUDIO_PLAYWRIGHT_MODULE=/abs/playwright-core/index.mjs node apps/web/tests/reply-chip/verify.mjs <report-dir> [--site <dir>] [--baseline]
import * as NodeAssert from "node:assert/strict";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

process.env.PWDEBUG = "0";
process.env.PLAYWRIGHT_HTML_OPEN = "never";
const { chromium } = await import(NodeURL.pathToFileURL(process.env.STUDIO_PLAYWRIGHT_MODULE).href);

const args = process.argv.slice(2);
const output = NodePath.resolve(args[0] ?? ".artifacts/reply-chip/evidence");
const baseline = args.includes("--baseline");
const siteArg = args.indexOf("--site");
const site =
  siteArg >= 0
    ? NodePath.resolve(args[siteArg + 1])
    : NodeURL.fileURLToPath(new URL("../../../../.artifacts/reply-chip/site", import.meta.url));
await NodeFSP.mkdir(output, { recursive: true });

const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const server = NodeHttp.createServer(async (request, response) => {
  const path = new URL(request.url ?? "/", "http://fixture").pathname;
  const file = NodePath.join(site, path === "/" ? "index.html" : path);
  try {
    const body = await NodeFSP.readFile(file);
    response.writeHead(200, {
      "content-type": types[NodePath.extname(file)] ?? "application/octet-stream",
    });
    response.end(body);
  } catch {
    response.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

const STYLES = {
  concise: ["Concise", "Lead with the result in a few plain sentences"],
  detailed: ["Detailed", "Explain the steps behind the result"],
  mixed: ["Mixed", "This project's checkouts use different styles"],
};
const failures = [];
const receipt = { baseline, cases: [] };
function check(name, fn) {
  try {
    fn();
  } catch (error) {
    failures.push(`${name}: ${error.message}`);
  }
}

const browser = await chromium.launch({
  headless: true,
  ...(process.env.STUDIO_CHROMIUM_EXECUTABLE
    ? { executablePath: process.env.STUDIO_CHROMIUM_EXECUTABLE }
    : {}),
});
try {
  for (const theme of ["light", "dark"]) {
    for (const [style, [word, meaning]] of Object.entries(STYLES)) {
      for (const width of [900, 560]) {
        const page = await browser.newPage({
          viewport: { width, height: 260 },
          deviceScaleFactor: 2,
        });
        await page.goto(`${origin}/?theme=${theme}&style=${style}`);
        await page.waitForSelector("body[data-fixture-ready]");
        const chip = page.locator("[data-timeline-detail]");
        const measured = await page.evaluate(() => {
          const chipEl = document.querySelector("[data-timeline-detail]");
          const bar = document.querySelector("[data-bar]");
          const box = chipEl.getBoundingClientRect();
          const neighbour = document
            .querySelector('[aria-label="Project settings"]')
            .getBoundingClientRect();
          return {
            text: chipEl.textContent,
            icon: chipEl.querySelector("svg") !== null,
            ariaLabel: chipEl.getAttribute("aria-label"),
            chipWidth: Math.round(box.width),
            chipHeight: Math.round(box.height),
            neighbourWidth: Math.round(neighbour.width),
            overflow: bar.scrollWidth > bar.clientWidth,
          };
        });
        const name = `${theme} ${style} ${width}px`;
        receipt.cases.push({ name, ...measured });
        await page.locator("[data-bar]").screenshot({
          path: NodePath.join(output, `bar-${theme}-${style}-${width}.png`),
        });
        if (!baseline) {
          check(`${name} no text`, () => NodeAssert.equal(measured.text, ""));
          check(`${name} icon`, () => NodeAssert.ok(measured.icon));
          check(`${name} name states both values`, () =>
            NodeAssert.equal(measured.ariaLabel, `Agent replies: ${word}. Show: Folded steps`),
          );
          check(`${name} square, sized like the settings button`, () => {
            NodeAssert.equal(measured.chipWidth, measured.chipHeight);
            NodeAssert.equal(measured.chipWidth, measured.neighbourWidth);
          });
          check(`${name} no overflow`, () => NodeAssert.equal(measured.overflow, false));
        }
        if (width === 900) {
          await chip.hover();
          await page
            .waitForSelector('[data-slot="tooltip-popup"], [role="tooltip"]', {
              timeout: 3000,
            })
            .catch(() => {});
          await page.waitForTimeout(400);
          if (!baseline) {
            const tip = await page
              .locator("[data-timeline-detail-tooltip]")
              .innerText()
              .catch(() => "");
            check(`${name} tooltip explains both settings`, () =>
              NodeAssert.deepEqual(
                tip.split("\n").map((line) => line.trim()),
                [
                  `Agent replies in this project: ${word}`,
                  meaning,
                  "Conversation shows: Folded steps",
                  "Fold finished turns and tool groups",
                ],
              ),
            );
          }
          await page.setViewportSize({ width, height: 320 });
          await page.screenshot({
            path: NodePath.join(output, `tooltip-${theme}-${style}.png`),
          });
          await page.mouse.move(0, 200);
        }
        if (theme === "light" && style === "concise" && width === 900) {
          await chip.click();
          await page.waitForSelector('[role="menu"]');
          const menu = await page.locator('[role="menu"]').innerText();
          if (!baseline)
            check("menu names the view levels", () => NodeAssert.match(menu, /Folded steps/));
          await page.setViewportSize({ width, height: 620 });
          await page.waitForTimeout(200);
          await page.screenshot({ path: NodePath.join(output, "menu-light-concise.png") });
        }
        await page.close();
      }
    }
  }
} finally {
  await browser.close();
  server.close();
}
receipt.failures = failures;
await NodeFSP.writeFile(
  NodePath.join(output, "receipt.json"),
  `${JSON.stringify(receipt, null, 2)}\n`,
);
if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log(
  `reply-chip: ${receipt.cases.length} cases passed${baseline ? " (baseline)" : ""}; ${output}`,
);
