// Headless check of the quick pop-up (1678) in the built desktop app.
//
// Launches apps/desktop/dist-electron against a new private home with every window
// offscreen (STUDIO_DESKTOP_TEST_OFFSCREEN=1, see apps/desktop/OFFSCREEN-TESTING.md),
// drives it over the DevTools protocol, registers the offline agent that
// scripts/desktop-e2e/installed-e2e.mjs uses, and then:
//   1. opens the pop-up the way the app menu and the tray do, and checks its window role,
//      its size and that it started a draft in a plain chat (a new home has no Persi);
//   2. sends a message with Enter and waits for the reply in the pop-up, which grows;
//   3. hands the conversation to the main window with "Open in SpecWithCode";
//   4. checks the shortcut rules: a free chord is accepted, a system chord is refused;
//   5. opens Settings > Quick ask;
//   6. reopens the pop-up and checks it was on screen within 200 ms.
// Screenshots in light and dark go to the evidence folder with result.json.
//
// Proof limits: an offscreen window has no system glass, no real focus and no other app
// in front of it, so the material, focus return and full-screen overlay are not shown
// here. The shortcut is registered for real while the check runs.
//
// Usage: node apps/desktop/tests/quick-entry/check.mjs <evidence-dir>
//   Build first: `vp run --filter @specweave-studio/desktop --filter specweave-studio build`.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { walkFirstRun } from "../../../../scripts/studio-verify/first-run-walk.mjs";
import { resolveElectronLaunchCommand } from "../../scripts/electron-launcher.mjs";

process.env.PWDEBUG = "0";
process.env.PLAYWRIGHT_HTML_OPEN = "never";
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const out = path.resolve(process.argv[2] ?? path.join(os.tmpdir(), "quick-entry-evidence"));
fs.mkdirSync(out, { recursive: true });
const { chromium } = createRequire(path.join(repo, "apps/server/package.json"))("playwright-core");

const PROVIDER = "e2e-fake";
const TOKEN = "E2E-quick";
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const waitFor = async (what, read, ms = 90_000) => {
  const end = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(250);
  }
};
const freePort = () =>
  new Promise((done, reject) => {
    const socket = createServer();
    socket.once("error", reject);
    socket.listen(0, "127.0.0.1", () => {
      const { port } = socket.address();
      socket.close(() => done(port));
    });
  });

const root = fs.mkdtempSync(path.join(os.tmpdir(), "quick-entry-"));
const home = path.join(root, "home");
const studioHome = path.join(home, ".specweave-studio");
fs.mkdirSync(studioHome, { recursive: true });
const debugPort = await freePort();
const mainJs = path.join(repo, "apps/desktop/dist-electron/boot.cjs");
assert.ok(fs.existsSync(mainJs), "build the desktop app first");
const launch = resolveElectronLaunchCommand([
  mainJs,
  ...(process.platform === "darwin" ? ["--use-mock-keychain"] : []),
  `--remote-debugging-port=${debugPort}`,
]);
const logFile = path.join(out, "desktop.log");
fs.writeFileSync(logFile, "");
const child = spawn(launch.electronPath, launch.args, {
  stdio: ["ignore", "pipe", "pipe"],
  detached: process.platform !== "win32",
  env: {
    // A STUDIO_* variable inherited from a running app would point this one at it.
    ...Object.fromEntries(
      Object.entries(process.env).filter(
        ([key]) => !key.startsWith("STUDIO_") && key !== "ELECTRON_RUN_AS_NODE",
      ),
    ),
    HOME: home,
    USERPROFILE: home,
    APPDATA: path.join(home, "AppData", "Roaming"),
    XDG_CONFIG_HOME: path.join(home, ".config"),
    XDG_DATA_HOME: path.join(home, ".local", "share"),
    STUDIO_HOME: studioHome,
    STUDIO_DESKTOP_TEST_OFFSCREEN: "1",
    VITE_DEV_SERVER_URL: "",
    ELECTRON_ENABLE_LOGGING: "1",
  },
});
let log = "";
for (const stream of [child.stdout, child.stderr]) {
  stream.on("data", (chunk) => {
    log += chunk;
    fs.appendFileSync(logFile, chunk);
  });
}
let stopped = false;
const stop = () => {
  if (stopped) return;
  stopped = true;
  try {
    if (process.platform === "win32") child.kill();
    else process.kill(-child.pid, "SIGTERM");
  } catch {
    // Already gone.
  }
};
process.on("exit", stop);
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => (stop(), process.exit(1)));

const result = { headless: true, offscreen: true, checks: {}, screenshots: [] };
// This computer's name is on every screen; the pictures cover it so they can be shared.
let machineName = null;
const shot = async (page, name) => {
  const file = path.join(out, `${name}.png`);
  const named =
    machineName === null
      ? []
      : [page.locator(`xpath=//*[text()[contains(., ${JSON.stringify(machineName)})]]`)];
  await page.screenshot({ path: file, animations: "disabled", mask: named, maskColor: "#8c8c8c" });
  result.screenshots.push(file);
};
let side;
let failure;
try {
  await waitFor(
    "the backend and the main window",
    () => log.includes("backend ready") && log.includes("main window created"),
  );
  const browser = await waitFor("the DevTools endpoint", () =>
    chromium.connectOverCDP(`http://127.0.0.1:${debugPort}`).catch(() => null),
  );
  const pages = () => browser.contexts().flatMap((context) => context.pages());
  const role = (page) =>
    page.evaluate(() => window.desktopBridge?.getWindowRole?.()).catch(() => null);
  const pageWithRole = async (wanted) => {
    for (const page of pages()) if ((await role(page)) === wanted) return page;
    return null;
  };
  const main = await waitFor("the main window's page", () => pageWithRole("main"));
  const nav = main.getByRole("navigation", { name: "Projects and chats" });
  result.checks.firstRunSteps = await walkFirstRun(main, {
    until: () => nav.isVisible().catch(() => false),
    appearTimeoutMs: 60_000,
    timeoutMs: 60_000,
  });
  await nav.waitFor({ state: "visible", timeout: 60_000 });

  // The offline agent, registered and signed in over a paired browser session.
  const bootstraps = await main.evaluate(() =>
    window.desktopBridge.getLocalEnvironmentBootstraps(),
  );
  const baseUrl = String(bootstraps.find((entry) => entry.httpBaseUrl)?.httpBaseUrl ?? "").replace(
    /\/$/,
    "",
  );
  assert.match(baseUrl, /^http:\/\/127\.0\.0\.1:\d+$/, "local backend address");
  const agentDir = path.join(root, "agent");
  fs.mkdirSync(agentDir);
  const agentScript = path.join(agentDir, "fake-acp-agent.mjs");
  fs.copyFileSync(path.join(repo, "scripts/desktop-e2e/fake-acp-agent.mjs"), agentScript);
  const commandPath = path.join(agentDir, "fixture-agent");
  fs.writeFileSync(
    commandPath,
    `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(agentScript)} "$@"\n`,
  );
  fs.chmodSync(commandPath, 0o755);
  const pairing = spawnSync(
    process.execPath,
    [
      path.join(repo, "apps/server/dist/bin.mjs"),
      ...["auth", "pairing", "create", "--base-dir", studioHome, "--ttl", "30m"],
      ...["--label", "fixture", "--base-url", baseUrl, "--json"],
    ],
    { encoding: "utf8", env: { ...process.env, HOME: home } },
  );
  const pairUrl = JSON.parse(
    pairing.stdout.slice(pairing.stdout.indexOf("{"), pairing.stdout.lastIndexOf("}") + 1),
  ).pairUrl;
  side = await chromium.launch({ headless: true });
  const sidePage = await (await side.newContext()).newPage();
  await sidePage.goto(pairUrl, { waitUntil: "domcontentloaded" });
  const rpc = (tag, payload) =>
    sidePage.evaluate(
      async ({ tag, payload }) => {
        const socket = new WebSocket(
          `${location.origin.replace("http", "ws")}/ws?clientSurface=web&clientAppVersion=0.0.0&clientDeviceType=desktop&connectionMethod=direct&orchestrationProtocol=2`,
        );
        await new Promise((opened, failed) => {
          socket.addEventListener("open", opened, { once: true });
          socket.addEventListener("error", () => failed(new Error("socket error")), { once: true });
          setTimeout(() => failed(new Error("socket did not open")), 15_000);
        });
        return await new Promise((done) => {
          const timer = setTimeout(() => (socket.close(), done({ _tag: "Timeout" })), 30_000);
          socket.addEventListener("message", (event) => {
            for (const message of [JSON.parse(String(event.data))].flat()) {
              if (message._tag === "Ping") socket.send(JSON.stringify({ _tag: "Pong" }));
              if (message._tag !== "Exit") continue;
              clearTimeout(timer);
              socket.close();
              done(message.exit);
            }
          });
          socket.send(JSON.stringify({ _tag: "Request", id: "1", tag, payload, headers: [] }));
        });
      },
      { tag, payload },
    );
  const provider = async () =>
    ((await rpc("server.getConfig", {})).value?.providers ?? []).find(
      (entry) => entry.instanceId === PROVIDER,
    );
  // The page signs in with its pairing link first; until then the socket is refused.
  await waitFor("the paired session", () =>
    rpc("server.getConfig", {}).then(
      (exit) => exit._tag === "Success",
      () => false,
    ),
  );
  await rpc("server.updateSettings", {
    patch: {},
    providerInstanceMutation: {
      operation: "upsert",
      instanceId: PROVIDER,
      instance: {
        driver: "acpRegistry",
        displayName: "Fixture agent",
        enabled: true,
        config: { source: "local", agentId: "", commandPath, commandArgs: [] },
      },
    },
  });
  await waitFor("the fixture agent", async () => ((await provider())?.models ?? []).length > 0);
  await rpc("provider.auth.start", { instanceId: PROVIDER, methodId: "e2e-sign-in" });
  await waitFor(
    "the fixture agent's sign-in",
    async () => (await provider())?.auth?.status === "authenticated",
  );

  const state = () => main.evaluate(() => window.desktopBridge.getQuickAskState());
  const first = await state();
  result.checks.initialState = first;
  assert.equal(first.enabled, true, "on by default");

  // Glass off through the settings page: an offscreen window has no desktop behind it,
  // so a clear page would photograph as grey. The pop-up reads the saved value.
  await main.evaluate(() => (location.hash = "#/settings/quick-ask"));
  await main.getByRole("switch", { name: "Glass background" }).waitFor({ timeout: 30_000 });
  await main.addStyleTag({ content: '[data-slot="toast-portal"]{display:none!important}' });
  await main.getByRole("switch", { name: "Glass background" }).click();
  await waitFor("glass to turn off", async () => (await state()).glass === false, 15_000);
  await main.evaluate(() => (location.hash = "#/"));

  // 1. Open it as the app menu and the tray do.
  await main.evaluate(() => window.desktopBridge.showQuickAsk());
  const quick = await waitFor("the pop-up's page", () => pageWithRole("quick-ask"), 30_000);
  // Measured in the main process, from the request to the window being shown.
  result.checks.firstShowMs = (await state()).lastShowMs;
  assert.ok(result.checks.firstShowMs <= 200, "first shown within 200 ms");
  const errors = [];
  quick.on("pageerror", (error) => errors.push(String(error)));
  const editor = quick.locator('[data-testid="composer-editor"]').first();
  await editor.waitFor({ state: "visible", timeout: 30_000 });
  // A new home asks once how much the agent may do; the main app asks the same.
  const keepSupervised = quick.getByRole("button", { name: "Keep Supervised" });
  if (await keepSupervised.isVisible().catch(() => false)) await keepSupervised.click();
  machineName = await quick
    .locator("[data-quick-ask-machine]")
    .getAttribute("data-quick-ask-machine")
    .catch(() => null);
  result.checks.machineShown = machineName !== null;
  const size = () => quick.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  result.checks.composeSize = await size();
  assert.deepEqual(result.checks.composeSize, { width: 680, height: 196 }, "input-only size");
  assert.match(quick.url(), /#\/draft\//, "the pop-up opened a draft");
  result.checks.target = await quick
    .locator("[data-quick-ask-target]")
    .getAttribute("data-quick-ask-target");
  assert.equal(result.checks.target, "chat", "no Persi in a new home: plain chat");
  assert.equal(
    await quick.locator("[data-quick-ask-open]").isDisabled(),
    true,
    "nothing to open yet",
  );
  await shot(quick, "01-pop-up-light");
  await quick.emulateMedia({ colorScheme: "dark" });
  await sleep(600);
  await shot(quick, "02-pop-up-dark");
  await quick.emulateMedia({ colorScheme: "light" });

  // 2. Send with Enter; the reply arrives in the pop-up and the window grows.
  // The fixture agent counts as billed per use, so it runs only when named.
  await quick.getByText("Fake E2E 1").first().click();
  await quick
    .getByRole("option", { name: /Fake E2E 1/ })
    .first()
    .click();
  await editor.click();
  await quick.keyboard.type(`What is the capital of France? ${TOKEN}`);
  await quick.keyboard.press("Enter");
  await quick.getByText(`E2E fake agent reply ${TOKEN}`).waitFor({ timeout: 60_000 });
  await waitFor("the pop-up to grow", async () => (await size()).height > 196, 15_000);
  result.checks.conversationSize = await size();
  // The 70% display cap is covered by quickEntryPlacement.test.ts; a page here has no real screen.
  assert.ok(result.checks.conversationSize.height <= 620, "no taller than the conversation size");
  const threadMatch = quick.url().match(/#\/([^/]+)\/([^/]+)$/);
  assert.ok(threadMatch, `the draft became a thread: ${quick.url()}`);
  await shot(quick, "03-reply-light");
  await quick.emulateMedia({ colorScheme: "dark" });
  await sleep(600);
  await shot(quick, "04-reply-dark");
  await quick.emulateMedia({ colorScheme: "light" });

  // 3. Open in SpecWithCode: the main window shows the same conversation.
  await quick.locator("[data-quick-ask-open]").click();
  await main.getByText(`E2E fake agent reply ${TOKEN}`).first().waitFor({ timeout: 30_000 });
  result.checks.openedInApp = main.url();
  await main
    .getByText(`What is the capital of France? ${TOKEN}`)
    .last()
    .waitFor({ timeout: 15_000 });
  await sleep(1_000);
  await shot(main, "05-opened-in-app");

  // 4. Shortcut rules, as the settings page asks them.
  const check = (chord) =>
    main.evaluate((shortcut) => window.desktopBridge.checkQuickAskShortcut(shortcut), {
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      modKey: false,
      ...chord,
    });
  result.checks.shortcut = {
    registered: first.shortcutRegistered,
    own: await check({ key: "space", altKey: true, shiftKey: true }),
    free: await check({ key: "f9", ctrlKey: true, altKey: true, shiftKey: true }),
    reserved: await check(
      process.platform === "darwin"
        ? { key: "space", metaKey: true }
        : { key: "tab", altKey: true },
    ),
    noModifier: await check({ key: "k", shiftKey: true }),
    menu: await check({ key: ",", modKey: true }),
  };
  assert.equal(result.checks.shortcut.own.available, true, "its own chord stays available");
  assert.equal(result.checks.shortcut.free.available, true, "a free chord is accepted");
  assert.equal(result.checks.shortcut.reserved.available, false, "a system chord is refused");
  assert.equal(result.checks.shortcut.noModifier.available, false, "Shift alone is refused");
  assert.equal(result.checks.shortcut.menu.available, false, "the app menu's chord is refused");

  // 5. Settings > Quick ask.
  await main.evaluate(() => (location.hash = "#/settings/quick-ask"));
  await main.getByRole("switch", { name: "Enable Quick ask" }).waitFor({ timeout: 30_000 });
  // An agent update notice from the machine would cover the page's first row.
  await main.addStyleTag({ content: '[data-slot="toast-portal"]{display:none!important}' });
  await shot(main, "06-settings");

  // 6. Reopen: the window is kept, so it is back at once, with the conversation.
  await main.evaluate(() => window.desktopBridge.showQuickAsk());
  const reopened = await state();
  result.checks.reopenMs = reopened.lastShowMs;
  assert.ok(reopened.lastShowMs !== null && reopened.lastShowMs <= 200, "shown within 200 ms");
  assert.equal(await pageWithRole("quick-ask"), quick, "the same window");
  await quick.getByText(`E2E fake agent reply ${TOKEN}`).waitFor({ timeout: 10_000 });

  // Turning it off closes the window and frees the shortcut.
  await main.getByRole("switch", { name: "Enable Quick ask" }).click();
  const off = await waitFor("Quick ask to turn off", async () => {
    const next = await state();
    return next.enabled ? null : next;
  });
  assert.equal(off.shortcutRegistered, false, "no shortcut while off");
  await waitFor(
    "the pop-up window to close",
    async () => (await pageWithRole("quick-ask")) === null,
  );
  result.checks.pageErrors = errors;
  assert.deepEqual(errors, [], "no page errors in the pop-up");
  assert.ok(!log.includes("[desktop-test-offscreen] failure:"), "no window was shown natively");
  await browser.close();
} catch (error) {
  failure = error;
  result.error = String(error?.stack ?? error);
} finally {
  await side?.close().catch(() => undefined);
  const exited = new Promise((done) => child.once("exit", done));
  stop();
  // The app still writes to its home while it shuts down.
  if (child.exitCode === null) await Promise.race([exited, sleep(10_000)]);
  try {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  } catch {
    // A leftover private home in the temp folder is not a failed check.
  }
}
result.ok = failure === undefined;
fs.writeFileSync(path.join(out, "result.json"), `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
