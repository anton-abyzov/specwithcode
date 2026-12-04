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
const REPORT = "fixture-thread-report.html";
const GONE = "fixture-thread-gone.html";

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

  // Unpin is the tab's close button.
  await page.locator("[data-right-panel-tab-list] [data-active-tab=true]").hover();
  await page.getByRole("button", { name: "Close Season setup and registration" }).click();
  expect((await page.evaluate(() => window.panelState().surfaces.length)) === 0, `${theme}: unpin`);
  await context.close();
}
await browser.close();
console.log(failures.length ? failures.join("\n") : "pinned page: all cases pass");
process.exit(failures.length ? 1 : 0);
