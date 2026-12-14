// Headless check that the needs-you entry points open the thread that holds the ask
// (increment 1863): the Threads pane's worker pill and the coordinator's status chip.
// Run with the fixture served (serve.mjs); PWDEBUG=0, PLAYWRIGHT_HTML_OPEN=never.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

process.env.PWDEBUG = "0";
process.env.PLAYWRIGHT_HTML_OPEN = "never";
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
const output = process.env.UI_EVIDENCE_DIR ?? "/tmp/swc-needs-you-entry-evidence";
await fs.mkdir(output, { recursive: true });
const browser = await chromium.launch({
  headless: true,
  ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH
    ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH }
    : {}),
});
const base = `http://127.0.0.1:${process.env.PROJECT_UI_PORT ?? 5788}/`;
const openThread = (page) => page.evaluate(() => new URL(location.href).searchParams.get("thread"));
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  // The personal assistant: one topic holds a plan to review, Persi itself asks nothing.
  await page.goto(`${base}?personal&routed`);
  const pill = page.locator("[data-worker-ask]");
  await pill.waitFor();
  assert.equal(await pill.count(), 1);
  assert.match(await pill.textContent(), /Review the landing page · Plan ready/);
  // Persi asks nothing itself, so no pill names it and its chip keeps its own state.
  assert.equal(await page.locator("[data-coordinator-ask]").count(), 0);
  const chip = page.locator("button.sws-state");
  assert.match(await chip.textContent(), /Idle · 1 topic needs you/);
  assert.doesNotMatch(await chip.textContent(), /thread/);
  // The composer's line has no room for the words: they are for the tooltip and readers.
  assert.equal(await chip.locator("[data-worker-asks]").getAttribute("class"), "sr-only");
  assert.equal(await chip.getAttribute("data-opens"), "thread");
  await page.screenshot({ path: path.join(output, "worker-pill.png") });

  assert.equal(await openThread(page), null);
  await pill.click();
  await page.waitForFunction(() => new URL(location.href).searchParams.has("thread"));
  const fromPill = await openThread(page);
  await page.screenshot({ path: path.join(output, "worker-pill-opened.png") });

  // The chip leads to the same topic, by keyboard too.
  await page.goto(`${base}?personal&routed`);
  await chip.waitFor();
  await chip.focus();
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => new URL(location.href).searchParams.has("thread"));
  assert.equal(await openThread(page), fromPill);

  // The summary's needs-you figure is a button that opens the same topic.
  await page.goto(`${base}?personal&routed`);
  const figure = page.locator('[data-figure="needs-you"]');
  await figure.waitFor();
  assert.match(await figure.textContent(), /1 needs you/);
  await figure.click();
  await page.waitForFunction(() => new URL(location.href).searchParams.has("thread"));
  assert.equal(await openThread(page), fromPill);
  console.log(JSON.stringify({ opened: fromPill, output }));
} finally {
  await browser.close();
}
