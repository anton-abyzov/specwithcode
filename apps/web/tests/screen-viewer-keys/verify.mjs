// Headless checks and screenshots of the screen viewer's Keys bar and Mac shortcuts chip (1975).
// Run after building:
//   node node_modules/vite-plus/bin/vp build --config apps/web/tests/screen-viewer-keys/vite.config.ts
//   node apps/web/tests/screen-viewer-keys/verify.mjs /absolute/owned/report-dir
// Set STUDIO_TEST_CHROMIUM (or STUDIO_CHROME) to a headless Chromium. Exits non-zero
// when a scene misses an expected control, sends the wrong action or loses focus.
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const { chromium } = process.env.STUDIO_PLAYWRIGHT_MODULE
  ? await import(NodeURL.pathToFileURL(process.env.STUDIO_PLAYWRIGHT_MODULE).href)
  : NodeModule.createRequire(NodePath.resolve("apps/server/package.json"))("playwright-core");
const site = NodePath.resolve(".artifacts/screen-viewer-keys/site");
const output = NodePath.resolve(process.argv[2] ?? ".artifacts/screen-viewer-keys/evidence");
await NodeFSP.mkdir(output, { recursive: true });
const MIME = { ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2" };
const server = NodeHttp.createServer(async (req, res) => {
  try {
    const pathname = new URL(req.url, "http://localhost").pathname;
    const file = NodePath.resolve(site, `.${pathname === "/" ? "/index.html" : pathname}`);
    if (!file.startsWith(site + NodePath.sep)) return void res.writeHead(403).end();
    const body = await NodeFSP.readFile(file);
    res.writeHead(200, { "Content-Type": MIME[NodePath.extname(file)] ?? "text/html" }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const origin = `http://127.0.0.1:${server.address().port}`;
const executablePath = process.env.STUDIO_TEST_CHROMIUM ?? process.env.STUDIO_CHROME;
const browser = await chromium.launch({
  headless: true,
  ...(executablePath ? { executablePath } : {}),
});

const WINDOW_ACTIONS = ["next_window", "previous_window", "app_windows"];
const problems = [];
const open = async (query, theme = "light") => {
  const page = await browser.newPage({
    viewport: { width: 1100, height: 600 },
    deviceScaleFactor: 2,
  });
  page.on("pageerror", (error) => problems.push(`${query}: ${String(error)}`));
  await page.goto(`${origin}/?${query}&theme=${theme}`);
  await page.locator("[data-screen-actions]").waitFor({ timeout: 15_000 });
  return page;
};
const shot = (page, name) => page.screenshot({ path: NodePath.join(output, `${name}.png`) });
const chip = (page) => page.locator("[data-screen-mac-shortcuts]");
const picture = (page) => page.locator("[tabindex='0']").filter({ has: page.locator("canvas") });
// Exactly the picture area: the body holds the canvas too, so "contains a canvas" is not enough.
const pictureFocused = (page) =>
  page.evaluate(() => {
    const active = document.activeElement;
    return (
      active !== null &&
      active !== document.body &&
      active.hasAttribute("data-screen-controlling") &&
      active.querySelector("canvas") !== null
    );
  });
const check = (ok, words) => void (ok ? null : problems.push(words));

for (const theme of ["light", "dark"]) {
  // A machine that names window_keys, with the capture armed.
  const page = await open("features=windows&capture=armed", theme);
  const bar = await page
    .locator("[data-screen-actions] > button[data-screen-action]")
    .allInnerTexts();
  check(
    bar.join("|") === "Dock|Mission Control|Apps|Spotlight|Desktop|Next window",
    `${theme}: bar reads ${bar.join("|")}`,
  );
  check(
    (await chip(page).getAttribute("data-screen-mac-shortcuts")) === "click_picture",
    `${theme}: before a click the chip should ask for a click on the screen`,
  );
  await shot(page, `keys-bar-windows-unfocused-${theme}`);
  await picture(page).click();
  check(await pictureFocused(page), `${theme}: a click on the picture focuses it`);
  check(
    (await chip(page).innerText()) === "Mac shortcuts go to studio-host, including ⌘Tab and ⌘`",
    `${theme}: armed chip reads "${await chip(page).innerText()}"`,
  );
  // A bar button sends its action and leaves the keyboard on the picture.
  await page.locator('[data-screen-action="next_window"]').first().click();
  check(await pictureFocused(page), `${theme}: Next window took focus from the picture`);
  check(
    (await chip(page).getAttribute("data-screen-mac-shortcuts")) === "sent",
    `${theme}: the capture should stay armed after a bar click`,
  );
  await shot(page, `keys-bar-windows-armed-${theme}`);
  // The Keys menu lists the three window actions and closes onto the picture.
  await page.locator("[data-screen-keys-menu]").click();
  await page.locator("[role='menuitem']").first().waitFor();
  const menu = await page.locator("[role='menuitem']").allInnerTexts();
  check(
    menu.slice(0, 4).join("|") ===
      "Switch app (Command+Tab)|Next window (Command+`)|Previous window (Command+Shift+`)|App windows (Control+Down Arrow)",
    `${theme}: Keys menu starts ${menu.slice(0, 4).join("|")}`,
  );
  await page.waitForTimeout(300);
  await shot(page, `keys-menu-windows-${theme}`);
  await page.locator('[role="menuitem"][data-screen-action="previous_window"]').click();
  await page.locator("[role='menu']").waitFor({ state: "detached" });
  await page.waitForTimeout(200);
  check(await pictureFocused(page), `${theme}: the Keys menu did not close onto the picture`);
  await page.locator("[data-screen-keys-menu]").click();
  await page.locator('[role="menuitem"][data-screen-action="app_windows"]').click();
  await page.locator("[role='menu']").waitFor({ state: "detached" });
  await page.waitForTimeout(200);
  check(await pictureFocused(page), `${theme}: App windows did not close onto the picture`);
  // A press outside the open Keys menu only closes it (it is modal). The closing menu leaves the
  // keyboard on nothing, so it goes to the picture and the capture arms again.
  await page.locator("[data-screen-keys-menu]").click();
  await page.locator("[role='menuitem']").first().waitFor();
  await page
    .locator('[data-screen-actions] > [data-screen-action="show_dock"]')
    .click({ force: true });
  await page.locator("[role='menu']").waitFor({ state: "detached" });
  await page.waitForTimeout(300);
  check(
    await pictureFocused(page),
    `${theme}: a press outside the Keys menu stranded the keyboard`,
  );
  check(
    (await chip(page).getAttribute("data-screen-mac-shortcuts")) === "sent",
    `${theme}: the capture should arm again after a press outside the Keys menu`,
  );
  // A "Keys go" choice closes the menu onto the picture too.
  await page.locator("[data-screen-keys-menu]").click();
  await page.locator('[data-screen-keys-mode="keys"]').click();
  await page.locator("[role='menu']").waitFor({ state: "detached" });
  await page.waitForTimeout(300);
  check(await pictureFocused(page), `${theme}: a Keys go choice stranded the keyboard`);
  // Escape closes the menu onto its own button, as before.
  await page.locator("[data-screen-keys-menu]").click();
  await page.locator("[role='menuitem']").first().waitFor();
  await page.keyboard.press("Escape");
  await page.locator("[role='menu']").waitFor({ state: "detached" });
  await page.waitForTimeout(300);
  check(
    await page.evaluate(() => document.activeElement?.hasAttribute("data-screen-keys-menu")),
    `${theme}: Escape did not close the Keys menu onto its button`,
  );
  // Shift+Tab out of the menu leaves the keyboard on the Keys button; it is not pulled to the picture.
  await page.keyboard.press("Enter");
  await page.locator("[role='menuitem']").first().waitFor();
  await page.keyboard.press("Shift+Tab");
  await page.locator("[role='menu']").waitFor({ state: "detached" });
  await page.waitForTimeout(300);
  check(
    !(await pictureFocused(page)),
    `${theme}: Shift+Tab out of the Keys menu jumped to the picture`,
  );
  await page.locator("[data-screen-keys-menu]").focus();
  // The chip asking for a click on the screen gives the picture the keyboard and flips nothing.
  check(
    (await chip(page).getAttribute("data-screen-mac-shortcuts")) === "click_picture",
    `${theme}: with the keyboard on the Keys button the chip should ask for a click`,
  );
  await chip(page).click();
  check(
    (await chip(page).getAttribute("data-screen-mac-shortcuts")) === "sent",
    `${theme}: a click on the asking chip should arm the capture, not turn it off`,
  );
  // An app icon keeps focus on the picture too.
  await page.locator('[data-screen-app="com.example.notes"]').click();
  check(await pictureFocused(page), `${theme}: an app icon took focus from the picture`);
  const sent = await page.evaluate(() => window.sent.map((action) => action.name));
  check(
    sent.join("|") === "next_window|previous_window|app_windows|activate",
    `${theme}: sent ${sent.join("|")}`,
  );
  await page.close();

  // An older machine: none of the window actions is offered.
  const older = await open("features=older&capture=armed", theme);
  const olderBar = await older
    .locator("[data-screen-actions] > button[data-screen-action]")
    .allInnerTexts();
  check(
    olderBar.join("|") === "Dock|Mission Control|Apps|Spotlight|Desktop",
    `${theme}: older bar reads ${olderBar.join("|")}`,
  );
  await older.locator("[data-screen-keys-menu]").click();
  await older.locator("[role='menuitem']").first().waitFor();
  for (const name of WINDOW_ACTIONS)
    check(
      (await older.locator(`[data-screen-action="${name}"]`).count()) === 0,
      `${theme}: an older machine is offered ${name}`,
    );
  await older.waitForTimeout(300);
  await shot(older, `keys-menu-older-machine-${theme}`);
  await older.close();

  // The chip names what keeps Mac shortcuts on this Mac.
  for (const [capture, expected, words] of [
    [
      "needsAccess",
      "needs_access",
      "Mac shortcuts stay on this Mac until Persi is allowed in Accessibility",
    ],
    ["off", "off", "Mac shortcuts stay on this Mac. Click to send ⌘Tab and ⌘` to studio-host"],
    ["idle", "starting", "Mac system shortcuts stay on this Mac"],
  ]) {
    const scene = await open(`features=windows&capture=${capture}`, theme);
    await picture(scene).click();
    check(
      (await chip(scene).getAttribute("data-screen-mac-shortcuts")) === expected,
      `${theme} ${capture}: chip case ${await chip(scene).getAttribute("data-screen-mac-shortcuts")}`,
    );
    check(
      (await chip(scene).innerText()) === words,
      `${theme} ${capture}: chip reads "${await chip(scene).innerText()}"`,
    );
    await shot(scene, `chip-${expected}-${theme}`);
    await scene.close();
  }
}

await browser.close();
server.close();
if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`screen viewer keys: all checks passed, screenshots in ${output}`);
