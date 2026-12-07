// Headless check of voice search in the desktop finders (1702 T-02).
// Usage: node verify.mjs <evidence dir> [base URL]
import { chromium } from "../../../desktop/node_modules/playwright-core/index.mjs";
import { mkdir, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";

const out = process.argv[2];
const base = process.argv[3] ?? "http://127.0.0.1:18424";
if (!out) throw new Error("Pass an absolute evidence directory");
await mkdir(out, { recursive: true });
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.STUDIO_TEST_CHROMIUM,
});
const checks = [];
const errors = [];

async function open(query = "") {
  const context = await browser.newContext({ viewport: { width: 860, height: 520 } });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`${query}: ${error.message}`));
  await page.goto(`${base}/?${query}`);
  await page.locator("#ready").waitFor();
  return { page, context };
}
const ids = (page, selector, attribute) =>
  page
    .locator(selector)
    .evaluateAll((nodes, name) => nodes.map((node) => node.getAttribute(name)), attribute);

try {
  // 1. Sidebar thread search: speak a sentence, see ranked threads, correct the words, clear.
  {
    const { page, context } = await open("mode=darwin");
    const sidebar = page.locator('[data-pane="sidebar"]');
    const field = sidebar.getByLabel("Search threads", { exact: true });
    await field.click();
    await sidebar.getByRole("button", { name: "Search threads by voice" }).click();
    await sidebar.getByRole("status").filter({ hasText: "Listening" }).waitFor();
    assert.equal(await page.evaluate(() => document.body.dataset.microphone), "opened");
    await page.evaluate(() => window.speak());
    await page.waitForFunction(() =>
      document.querySelector('[aria-label="Search threads"]').value.includes("iPhone"),
    );
    const spoken = await field.inputValue();
    const ranked = await ids(page, '[data-results="sidebar"] li', "data-thread");
    assert.deepEqual(
      ranked,
      ["t-fix", "t-triage", "t-old", "t-cleanup"],
      "spoken sentence ranking",
    );
    await page.screenshot({ path: `${out}/sidebar-spoken-results.png` });
    // Stop, then correct the transcript by typing: the same search runs on the edit.
    await sidebar.getByRole("button", { name: "Stop dictating" }).click();
    await page.waitForFunction(() => document.body.dataset.microphone === "closed");
    await field.fill("iphone notifications");
    const typed = await ids(page, '[data-results="sidebar"] li', "data-thread");
    assert.deepEqual(typed, ["t-old", "t-fix", "t-cleanup", "t-triage"], "typed short query");
    await field.fill("badge");
    assert.deepEqual(
      await ids(page, '[data-results="sidebar"] li', "data-thread"),
      ["t-fix"],
      "exact typed",
    );
    // Clearing while listening turns the microphone off.
    await sidebar.getByRole("button", { name: "Search threads by voice" }).click();
    await sidebar.getByRole("status").filter({ hasText: "Listening" }).waitFor();
    await sidebar.getByRole("button", { name: "Clear thread search" }).click();
    await page.waitForFunction(() => document.body.dataset.microphone === "closed");
    assert.equal(await page.evaluate(() => document.body.dataset.voiceActive), "false");
    checks.push({ finder: "sidebar", spoken, ranked, typed, clearStopsMicrophone: true });
    await context.close();
  }

  // 2. Palette finder: threads and projects (name and related work); closing stops recording.
  {
    const { page, context } = await open(
      "mode=darwin&say=" +
        encodeURIComponent("the football project where we did goal celebrations"),
    );
    const palette = page.locator('[data-pane="palette"]');
    await palette.getByLabel("Search", { exact: true }).click();
    await palette
      .getByRole("button", { name: "Search threads, projects and commands by voice" })
      .click();
    await palette.getByRole("status").filter({ hasText: "Listening" }).waitFor();
    await page.evaluate(() => window.speak());
    await page.waitForFunction(() => document.querySelector('[data-item="project:p-football"]'));
    const projects = await ids(page, '[data-group="projects-search"] li', "data-item");
    const threads = await ids(page, '[data-group="threads-search"] li', "data-item");
    assert.equal(projects[0], "project:p-football");
    assert.equal(threads[0], "thread:t-goal");
    await page.screenshot({ path: `${out}/palette-spoken-results.png` });
    // Speak again, then close the finder with Escape before stopping.
    await page.evaluate(() => window.speak());
    await palette.getByLabel("Search", { exact: true }).press("Escape");
    await page.waitForFunction(() => document.body.dataset.microphone === "closed");
    assert.equal(await page.evaluate(() => document.body.dataset.voiceActive), "false");
    await page.screenshot({ path: `${out}/palette-closed-microphone-off.png` });
    checks.push({ finder: "palette", projects, threads, closeStopsMicrophone: true });
    await context.close();
  }

  // 3. No desktop speech bridge: no microphone buttons, typed search unchanged.
  {
    const { page, context } = await open("mode=browser");
    assert.equal(await page.locator("button[data-finder-dictation]").count(), 0);
    await page.getByLabel("Search threads", { exact: true }).fill("badge");
    assert.deepEqual(await ids(page, '[data-results="sidebar"] li', "data-thread"), ["t-fix"]);
    await page.screenshot({ path: `${out}/browser-no-microphone.png` });
    checks.push({ finder: "browser", microphoneButtons: 0, typedSearch: true });
    await context.close();
  }
  assert.deepEqual(errors, []);
  await writeFile(`${out}/summary.json`, `${JSON.stringify({ ok: true, checks }, null, 2)}\n`);
  console.log(JSON.stringify({ ok: true, checks: checks.length }));
} catch (error) {
  await writeFile(
    `${out}/summary.json`,
    `${JSON.stringify({ ok: false, error: String(error), checks, errors }, null, 2)}\n`,
  );
  throw error;
} finally {
  await browser.close();
}
