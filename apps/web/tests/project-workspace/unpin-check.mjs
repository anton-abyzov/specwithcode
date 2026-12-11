// Run against serve.mjs. A pinned topic (`?personal&pinned`) is unpinned from its own row:
// a right-click opens the app's thread menu instead of the system text menu, Shift+F10
// opens it from the keyboard, and the row's pin unpins in one click. A project's threads
// (`?pinned`) get the same menu. Screenshots go to UI_EVIDENCE_DIR or PROJECT_UI_OUTPUT.
import * as NodeAssert from "node:assert/strict";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE
    ? NodeURL.pathToFileURL(process.env.PLAYWRIGHT_MODULE).href
    : "playwright"
);
process.env.PWDEBUG = "0";
process.env.PLAYWRIGHT_HTML_OPEN = "never";
const output =
  process.env.UI_EVIDENCE_DIR ?? process.env.PROJECT_UI_OUTPUT ?? "/tmp/studio-project-ui";
const origin = `http://127.0.0.1:${process.env.PROJECT_UI_PORT ?? 5788}`;
await NodeFSP.mkdir(output, { recursive: true });
const browser = await chromium.launch({
  headless: true,
  ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH
    ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH }
    : {}),
});
const shot = (page, name) =>
  page.screenshot({ path: NodePath.join(output, `unpin-${name}.png`), fullPage: false });
const ROW = '.sws-thread-row[data-thread-id="idle"]';
const MENU = 'div.dropdown-glass[data-level="0"]';
const menuLabels = (page) =>
  page.$$eval(`${MENU} button`, (items) => items.map((item) => item.textContent.trim()));
const groupOf = (page) =>
  page.$eval(ROW, (row) => row.closest("[data-group]").getAttribute("data-group"));
const calls = (page, command) =>
  page.evaluate(
    (name) => window.__projectCalls.filter((call) => call.command === name).length,
    command,
  );
const choose = async (page, label) => {
  await page.locator(`${MENU} button`, { hasText: label }).click();
  await page.locator(MENU).waitFor({ state: "detached" });
};

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));

  await page.goto(`${origin}/?personal&pinned`);
  await page.getByRole("tab", { name: /Topics/ }).waitFor({ timeout: 90_000 });
  await page.locator(ROW).waitFor();
  NodeAssert.equal(await groupOf(page), "Pinned");
  const pin = page.locator(`${ROW} .sws-thread-pin-action`);
  NodeAssert.equal(await pin.getAttribute("aria-label"), "Unpin topic");
  await shot(page, "pinned-row");

  // The right-click is the app's own menu, with Unpin and without Rename.
  await page.locator(`${ROW} .sws-thread-open strong`).click({ button: "right" });
  await page.locator(MENU).waitFor();
  let labels = await menuLabels(page);
  NodeAssert.ok(labels.includes("Unpin topic"), labels.join(", "));
  NodeAssert.ok(!labels.includes("Pin topic"), labels.join(", "));
  NodeAssert.ok(!labels.some((label) => /^Rename/.test(label)), labels.join(", "));
  NodeAssert.ok(!labels.some((label) => /\bthread\b/i.test(label)), labels.join(", "));
  await page.waitForTimeout(150);
  await shot(page, "menu");
  await choose(page, "Unpin topic");
  await page.waitForFunction(
    (row) => document.querySelector(row).closest("[data-group]").dataset.group !== "Pinned",
    ROW,
  );
  NodeAssert.equal(await page.locator('[data-group="Pinned"]').count(), 0);
  NodeAssert.equal(await pin.count(), 0);
  NodeAssert.equal(await calls(page, "unpin"), 1);
  await shot(page, "unpinned");

  // The same menu pins it back, this time from the keyboard.
  await page.locator(`${ROW} .sws-thread-open`).focus();
  await page.keyboard.press("Shift+F10");
  await page.locator(MENU).waitFor();
  labels = await menuLabels(page);
  NodeAssert.ok(labels.includes("Pin topic"), labels.join(", "));
  await choose(page, "Pin topic");
  await pin.waitFor();
  NodeAssert.equal(await groupOf(page), "Pinned");

  // The row's pin unpins in one click, and resolves nothing.
  await pin.click();
  await pin.waitFor({ state: "detached" });
  NodeAssert.equal(await calls(page, "unpin"), 2);
  NodeAssert.notEqual(await groupOf(page), "Resolved");

  // Escape closes the menu and changes nothing.
  await page.locator(ROW).click({ button: "right", position: { x: 30, y: 10 } });
  await page.locator(MENU).waitFor();
  await page.keyboard.press("Escape");
  await page.locator(MENU).waitFor({ state: "detached" });
  NodeAssert.equal(await calls(page, "pin"), 1);

  // A project's threads get the menu too; pinned state has no row mark there.
  await page.goto(`${origin}/?pinned`);
  await page.getByRole("tab", { name: /Threads/ }).waitFor({ timeout: 90_000 });
  await page.locator(ROW).waitFor();
  NodeAssert.equal(await page.locator(".sws-thread-pin-action").count(), 0);
  await page.locator(`${ROW} .sws-thread-open strong`).click({ button: "right" });
  await page.locator(MENU).waitFor();
  labels = await menuLabels(page);
  NodeAssert.ok(labels.includes("Unpin thread"), labels.join(", "));
  await page.waitForTimeout(150);
  await shot(page, "project-menu");
  await choose(page, "Unpin thread");
  NodeAssert.equal(await calls(page, "unpin"), 1);

  NodeAssert.deepEqual(errors, []);
  console.log("unpin-check: ok");
} finally {
  await browser.close();
}
