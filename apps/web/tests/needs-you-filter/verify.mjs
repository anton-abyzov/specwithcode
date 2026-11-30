// Build first: vp build --config apps/web/tests/needs-you-filter/vite.config.ts
// Supply the installed Playwright entry via STUDIO_PLAYWRIGHT_MODULE. Always headless.
// Usage: node apps/web/tests/needs-you-filter/verify.mjs [/absolute/evidence-dir] [label]
// NEEDS_YOU_MEASURE_ONLY=1 records what a build shows without asserting (a before capture).
import * as NodeAssert from "node:assert/strict";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
process.env.PWDEBUG = "0";
process.env.PLAYWRIGHT_HTML_OPEN = "never";
const { chromium } = await import(NodeURL.pathToFileURL(process.env.STUDIO_PLAYWRIGHT_MODULE).href);
const measureOnly = process.env.NEEDS_YOU_MEASURE_ONLY === "1";
const root = NodePath.resolve(".artifacts/needs-you-filter/site");
const output = NodePath.resolve(process.argv[2] ?? ".artifacts/needs-you-filter/evidence");
const label = process.argv[3] ?? (measureOnly ? "before" : "after");
await NodeFSP.mkdir(output, { recursive: true });
const MIME = { ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2" };
const server = NodeHttp.createServer(async (req, res) => {
  try {
    const pathname = new URL(req.url, "http://localhost").pathname;
    const file = NodePath.resolve(root, `.${pathname === "/" ? "/index.html" : pathname}`);
    if (!file.startsWith(`${root}${NodePath.sep}`)) {
      res.writeHead(403).end();
      return;
    }
    const body = await NodeFSP.readFile(file);
    res.writeHead(200, { "Content-Type": MIME[NodePath.extname(file)] ?? "text/html" });
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({
  headless: true,
  ...(process.env.STUDIO_CHROMIUM_EXECUTABLE
    ? { executablePath: process.env.STUDIO_CHROMIUM_EXECUTABLE }
    : {}),
});
const receipt = { headless: true, measureOnly, label, checks: [], states: [], screenshots: [] };
const check = (name, fn) => {
  if (measureOnly) return;
  fn();
  receipt.checks.push(name);
};

// What the header says and offers, and which rows each group lists.
const readPane = () => {
  const text = (el) => el?.textContent.replace(/\s+/g, " ").trim() ?? null;
  const groups = {};
  const counts = {};
  for (const section of document.querySelectorAll("section[data-group]")) {
    const group = section.dataset.group;
    counts[group] = Number.parseInt(text(section.querySelector(".sws-group-count")) ?? "0", 10);
    groups[group] = [...section.querySelectorAll("[data-thread-id]")].map((row) => ({
      id: row.dataset.threadId,
      tone: row.dataset.tone,
      status: text(row.querySelector(".sws-thread-status")),
    }));
  }
  return {
    summary: text(document.querySelector(".sws-threads-head [role=status]")),
    elsewhere: text(document.querySelector("[data-waiting-elsewhere]")),
    chips: [...document.querySelectorAll("[data-machine-choice]")].map((chip) => ({
      machine: chip.dataset.machineChoice,
      pressed: chip.getAttribute("aria-pressed"),
      label: chip.getAttribute("aria-label"),
      text: text(chip),
    })),
    groups,
    counts,
  };
};

try {
  for (const theme of ["light", "dark"]) {
    const page = await browser.newPage({
      viewport: { width: 560, height: 1180 },
      colorScheme: theme,
    });
    await page.goto(`${origin}/?theme=${theme}`);
    await page.waitForSelector("body[data-fixture-ready]");
    await page.waitForTimeout(150);
    const state = await page.evaluate(readPane);
    receipt.states.push({ theme, step: "filtered", ...state });
    const shot = NodePath.join(output, `${label}-${theme}.png`);
    await page.screenshot({ path: shot, fullPage: true });
    receipt.screenshots.push(shot);
    if (theme === "light") {
      check("header names the ten waiting on m4 and offers Show all", () =>
        NodeAssert.equal(state.elsewhere, "10 more on m4 · Show all"),
      );
      check("the m4 chip counts what it hides", () =>
        NodeAssert.match(
          state.chips.find((chip) => chip.machine === "env-m4")?.label ?? "",
          /10 need you/,
        ),
      );
      check("the usage-limit stop is under Needs you with the limit tone", () => {
        const limited = state.groups["Needs you"]?.find((row) => row.id === "limited");
        NodeAssert.equal(limited?.tone, "limited");
        NodeAssert.equal(limited?.status, "Usage limit reached");
        NodeAssert.ok(!(state.groups.Idle ?? []).some((row) => row.id === "limited"));
      });
      if (!measureOnly || state.elsewhere) {
        await page.click("[data-waiting-elsewhere]");
        await page.waitForTimeout(150);
        const shown = await page.evaluate(readPane);
        receipt.states.push({ theme, step: "show-all", ...shown });
        const all = NodePath.join(output, `${label}-show-all-${theme}.png`);
        await page.screenshot({ path: all, fullPage: true });
        receipt.screenshots.push(all);
        check("Show all lists all twelve under Needs you", () =>
          NodeAssert.equal(shown.counts["Needs you"], 12),
        );
      }
    }
    await page.close();
  }
} finally {
  await browser.close();
  server.close();
}
await NodeFSP.writeFile(
  NodePath.join(output, `${label}-receipt.json`),
  `${JSON.stringify(receipt, null, 2)}\n`,
);
console.log(JSON.stringify({ label, checks: receipt.checks, screenshots: receipt.screenshots }));
