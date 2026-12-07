// Headless check of voice search in the desktop finders (1702 T-02).
// Usage: node verify.mjs <evidence dir> [base URL]
import { chromium } from "../../../desktop/node_modules/playwright-core/index.mjs";
import * as NodeFSP from "node:fs/promises";
import * as NodeAssert from "node:assert/strict";

const { mkdir, writeFile } = NodeFSP;
const assert = NodeAssert;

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
  const context = await browser.newContext({ viewport: { width: 1320, height: 640 } });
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

  // 4. Real palette chrome (CommandPaletteContent): spoken words fill its input; Escape closes it and the microphone.
  {
    const { page, context } = await open("mode=darwin");
    const pane = page.locator('[data-pane="real-palette"]');
    await pane
      .getByRole("button", { name: "Search threads, projects and commands by voice" })
      .click();
    await pane.getByRole("status").filter({ hasText: "Listening" }).waitFor();
    await page.evaluate(() => window.speak());
    await page.waitForFunction(() =>
      document
        .querySelector('[data-pane="real-palette"] input[data-slot=autocomplete-input]')
        ?.value.includes("iPhone"),
    );
    const items = await ids(page, '[data-results="real-palette"] li', "data-item");
    assert.equal(items[0], "thread:t-fix", "real palette first result");
    await page.screenshot({ path: `${out}/real-palette-spoken.png` });
    await pane.locator("input[data-slot=autocomplete-input]").press("Escape");
    await page.locator("[data-real-palette-closed]").waitFor();
    await page.waitForFunction(() => document.body.dataset.microphone === "closed");
    checks.push({ finder: "real-palette", items, escapeStopsMicrophone: true });
    await context.close();
  }

  // 5. Real combobox search field (the project scope menu's): voice in the popup, closing stops it.
  {
    const { page, context } = await open(
      "mode=darwin&say=" +
        encodeURIComponent("the football project where we did goal celebrations"),
    );
    await page.getByLabel("Filter threads by project").click();
    const field = page.getByRole("combobox", { name: "Search projects" });
    await field.waitFor();
    await page.getByRole("button", { name: "Search projects by voice" }).click();
    await page.getByRole("status").filter({ hasText: "Listening" }).waitFor();
    await page.evaluate(() => window.speak());
    await page.waitForFunction(() =>
      document.querySelector('[aria-label="Search projects"]')?.value.includes("football"),
    );
    const projects = await ids(page, "[data-project]", "data-project");
    assert.deepEqual(projects, ["p-football"], "combobox meaning result");
    await page.screenshot({ path: `${out}/real-combobox-spoken.png` });
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.body.dataset.microphone === "closed");
    assert.equal(await page.evaluate(() => document.body.dataset.voiceActive), "false");
    checks.push({ finder: "real-combobox", projects, closeStopsMicrophone: true });
    await context.close();
  }

  // 6. Real ImplementFrameDialog "Find a thread": voice filters, Cancel stops the microphone.
  {
    const { page, context } = await open(
      "mode=darwin&say=" + encodeURIComponent("where we fixed the iphone notifications"),
    );
    await page.getByRole("button", { name: "Implement frame" }).click();
    const dialog = page.getByTestId("implement-frame-dialog");
    await dialog.getByRole("button", { name: "Search threads by voice" }).click();
    await dialog.getByRole("status").filter({ hasText: "Listening" }).waitFor();
    await page.evaluate(() => window.speak());
    await page.waitForFunction(() =>
      document.querySelector('[aria-label="Find a thread"]')?.value.includes("iphone"),
    );
    const titles = await dialog
      .getByRole("radio")
      .evaluateAll((nodes) => nodes.map((node) => node.textContent));
    assert.ok(titles.some((title) => title.includes("Fix iPhone notification badge")));
    assert.ok(!titles.some((title) => title.includes("Android build cache")));
    await page.screenshot({ path: `${out}/real-implement-frame-spoken.png` });
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await page.waitForFunction(() => document.body.dataset.microphone === "closed");
    checks.push({ finder: "real-implement-frame", titles, cancelStopsMicrophone: true });
    await context.close();
  }

  // 7. Real ImplementFrameDialog: a spoken date alone lists the threads active then (T-12).
  {
    const { page, context } = await open("mode=darwin&say=" + encodeURIComponent("Last week."));
    await page.getByRole("button", { name: "Implement frame" }).click();
    const dialog = page.getByTestId("implement-frame-dialog");
    await dialog.getByRole("button", { name: "Search threads by voice" }).click();
    await dialog.getByRole("status").filter({ hasText: "Listening" }).waitFor();
    await page.evaluate(() => window.speak());
    await page.waitForFunction(() =>
      document.querySelector('[aria-label="Find a thread"]')?.value.includes("Last week"),
    );
    const titles = await dialog
      .getByRole("radio")
      .evaluateAll((nodes) => nodes.map((node) => node.textContent));
    const has = (title) => titles.some((text) => text.includes(title));
    assert.ok(has("Fix iPhone notification badge"), "in window");
    assert.ok(!has("iPhone notification design"), "September stays out");
    assert.ok(!has("Release notes"), "November 1 stays out");
    await page.screenshot({ path: `${out}/real-implement-frame-date.png` });
    // Typed: an exact title still wins over the date.
    await dialog.getByRole("button", { name: "Stop dictating" }).click();
    await dialog.getByLabel("Find a thread").fill("pricing");
    const typed = await dialog
      .getByRole("radio")
      .evaluateAll((nodes) => nodes.map((node) => node.textContent));
    assert.ok(typed.some((text) => text.includes("Pricing page")));
    assert.ok(!typed.some((text) => text.includes("Fix iPhone")));
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await page.waitForFunction(() => document.body.dataset.microphone === "closed");
    checks.push({ finder: "real-implement-frame-date", spoken: "Last week.", titles, typed });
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
