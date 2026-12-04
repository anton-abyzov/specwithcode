// Headless check and screenshots of a pinned page (1626 AC-07). Start the fixture with
// `node node_modules/vite-plus/bin/vp dev --config apps/web/tests/pinned-page/vite.config.ts`,
// then: node apps/web/tests/pinned-page/shoot.mjs <new out dir>
import * as NodeFSP from "node:fs/promises";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";

process.env.PWDEBUG = "0";
process.env.PLAYWRIGHT_HTML_OPEN = "never";
const [output] = process.argv.slice(2).map((path) => NodePath.resolve(path));
if (!output) throw new Error("Pass a new output directory");
await NodeFSP.mkdir(output, { recursive: true });
const { chromium } = NodeModule.createRequire(import.meta.url)(
  process.env.STUDIO_PLAYWRIGHT_MODULE ?? "playwright-core",
);
const origin = `http://127.0.0.1:${process.env.PINNED_PAGE_PORT ?? 5847}`;
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.STUDIO_CHROME,
});
const failures = [];
const expect = (ok, message) => {
  if (!ok) failures.push(message);
};
const REPORT = "fixture-thread-3f6a1c2e-9b7d-4e21-8a55-0c4d2e7f9a10-html";
const GONE = "fixture-thread-0a0e0000-0000-4000-8000-00000000901e-html";
const OFFLINE = "fixture-thread-0ff11000-0000-4000-8000-0000000000ff-html";
const DELETED = "fixture-thread-de1e7ed0-0000-4000-8000-000000000de1-html";
const STAGE = "fixture-thread-57a9e000-0000-4000-8000-0000000057a9-html";

for (const theme of ["light", "dark"]) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();
  await page.goto(`${origin}/?theme=${theme}`);
  const pin = page.locator(`[data-pin-page="${REPORT}"]`);
  await pin.waitFor();
  expect((await pin.innerText()).includes("Pin to side panel"), `${theme}: button label`);
  await pin.click();

  const tab = page.locator(`[data-pinned-page="${REPORT}"] iframe`);
  await tab.waitFor();
  const panelTab = page.locator("[data-right-panel-tab-list] [data-active-tab=true]");
  await panelTab.waitFor();
  expect(
    (await panelTab.innerText()).trim().startsWith("Season setup and"),
    `${theme}: tab title ${await panelTab.innerText()}`,
  );
  // The same frame component, the same sandbox and policy as the transcript copy.
  const transcriptFrame = page.locator("main iframe").first();
  const attrs = (frame) =>
    frame.evaluate((node) => ({
      sandbox: node.getAttribute("sandbox"),
      allow: node.getAttribute("allow"),
      path: new URL(node.src).pathname,
    }));
  const pinned = await attrs(tab);
  const transcript = await attrs(transcriptFrame);
  expect(pinned.sandbox === "allow-scripts allow-forms", `${theme}: sandbox ${pinned.sandbox}`);
  expect(pinned.sandbox === transcript.sandbox, `${theme}: sandbox differs from transcript`);
  expect(pinned.allow === null, `${theme}: pinned frame has extra powers: ${pinned.allow}`);
  expect(pinned.path === transcript.path, `${theme}: frame address differs`);

  // The tab scrolls the whole page: its frame takes the page's measured height.
  const scroller = page.locator(`[data-pinned-page="${REPORT}"]`);
  await page.waitForFunction((id) => {
    const frame = document.querySelector(`[data-pinned-page="${id}"] iframe`);
    return frame && frame.getBoundingClientRect().height > 1000;
  }, REPORT);
  const reach = await scroller.evaluate((node) => {
    node.scrollTop = node.scrollHeight;
    const frame = node.querySelector("iframe").getBoundingClientRect();
    const box = node.getBoundingClientRect();
    return { frameBottom: frame.bottom, boxBottom: box.bottom, left: frame.left - box.left };
  });
  expect(reach.frameBottom <= reach.boxBottom, `${theme}: page end not reachable`);
  expect(reach.left >= 12, `${theme}: no gutter (${reach.left}px)`);
  await page.screenshot({ path: NodePath.join(output, `pinned-page-end-${theme}.png`) });
  await scroller.evaluate((node) => {
    node.scrollTop = 0;
  });

  // Pinning again focuses the existing tab.
  await pin.click();
  expect(
    (await page.evaluate(() => window.panelState().surfaces.length)) === 1,
    `${theme}: dedupe`,
  );
  await page.waitForTimeout(800);
  await page.screenshot({ path: NodePath.join(output, `pinned-page-${theme}.png`) });

  // A restart: the panel comes back closed with the tab inside.
  await page.reload();
  await page.locator(`[data-pin-page="${REPORT}"]`).waitFor();
  const restored = await page.evaluate(() => window.panelState());
  expect(
    restored.surfaces.length === 1 && restored.surfaces[0].id === `page:${REPORT}`,
    `${theme}: tab lost after restart`,
  );
  await page.evaluate(() => window.showPanel());
  await page.locator(`[data-pinned-page="${REPORT}"] iframe`).waitFor();
  await page.waitForTimeout(800);
  await page.screenshot({ path: NodePath.join(output, `pinned-page-after-restart-${theme}.png`) });

  // A page whose attachment is gone.
  await page.locator(`[data-pin-page="${GONE}"]`).click();
  const missing = page.locator(`[data-pinned-page-missing="${GONE}"]`);
  await missing.waitFor();
  expect(
    (await missing.innerText()).includes("This page is no longer available"),
    `${theme}: missing text`,
  );
  await page.screenshot({ path: NodePath.join(output, `pinned-page-missing-${theme}.png`) });
  await missing.getByRole("button", { name: "Close" }).click();
  const after = await page.evaluate(() =>
    window.panelState().surfaces.map((surface) => surface.id),
  );
  expect(JSON.stringify(after) === JSON.stringify([`page:${REPORT}`]), `${theme}: close ${after}`);

  // Any other failure keeps the page: "Unable to load" with a retry, never "no longer available".
  await page.locator(`[data-pin-page="${OFFLINE}"]`).click();
  const unavailable = page.locator(`[data-pinned-page-unavailable="${OFFLINE}"]`);
  await unavailable.waitFor();
  expect(
    !(await unavailable.innerText()).includes("no longer available"),
    `${theme}: an unreachable page is called missing`,
  );
  await unavailable.getByRole("button", { name: "Try again" }).waitFor();
  await unavailable.getByRole("button", { name: "Close" }).click();

  // Deleted while its link is still cached: the open-time check says missing, no raw 404.
  await page.locator(`[data-pin-page="${DELETED}"]`).click();
  const deleted = page.locator(`[data-pinned-page-missing="${DELETED}"]`);
  await deleted.waitFor();
  expect(
    (await deleted.innerText()).includes("This page is no longer available"),
    `${theme}: cached link to a deleted page`,
  );
  await deleted.getByRole("button", { name: "Close" }).click();

  // A stage page runs only after Play, so it offers no Pin.
  await page.locator('[data-html-render-stage="true"]').waitFor();
  expect(
    (await page.locator(`[data-pin-page="${STAGE}"]`).count()) === 0,
    `${theme}: stage page offers Pin`,
  );

  // Unpin is the tab's close button.
  await page.locator("[data-right-panel-tab-list] [data-active-tab=true]").hover();
  await page.getByRole("button", { name: "Close Season setup and registration" }).click();
  expect((await page.evaluate(() => window.panelState().surfaces.length)) === 0, `${theme}: unpin`);
  await context.close();
}
// Damaged saved entries are dropped on load; the page works and nothing throws.
{
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.goto(`${origin}/?damaged=1`);
  await page.locator(`[data-pin-page="${REPORT}"]`).waitFor();
  const state = await page.evaluate(() => ({
    surfaces: window.panelState().surfaces.length,
    closed: window.closedViews().length,
  }));
  expect(state.surfaces === 0, `damaged: page tab kept (${state.surfaces})`);
  expect(state.closed === 0, `damaged: closed tab kept (${state.closed})`);
  await page.locator(`[data-pin-page="${REPORT}"]`).click();
  await page.locator(`[data-pinned-page="${REPORT}"] iframe`).waitFor();
  expect(errors.length === 0, `damaged: page errors ${errors.join("; ")}`);
  await context.close();
}
await browser.close();
console.log(failures.length ? failures.join("\n") : "pinned page: all cases pass");
process.exit(failures.length ? 1 : 0);
