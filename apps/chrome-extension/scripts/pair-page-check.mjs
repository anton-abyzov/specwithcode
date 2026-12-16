/**
 * Headless check of the unpacked extension's pairing page in a throwaway profile, against a stub
 * relay on loopback and a synthetic code. Never touches a real Chrome profile.
 *   node apps/chrome-extension/scripts/pair-page-check.mjs <repo root> <evidence dir> [extracted zip directory]
 * Set CHROMIUM_PATH to a Chromium (Chrome for Testing) build; branded Chrome ignores --load-extension.
 */
import { createRequire } from "node:module";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
const [, , repo, out] = process.argv;
const require = createRequire(path.join(repo, "package.json"));
const { chromium } = require(path.join(repo, "node_modules/.pnpm/node_modules/playwright-core"));
const { WebSocketServer } = require(path.join(repo, "node_modules/.pnpm/node_modules/ws"));
const ext = process.argv[4] ?? path.join(repo, "apps/chrome-extension");
fs.mkdirSync(out, { recursive: true });
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
};

const hellos = [];
const renames = [];
let activeSocket = null;
let expectedKeptTabs = [];
const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
await new Promise((r) => wss.once("listening", r));
wss.on("connection", (socket) => {
  socket.on("message", (data) => {
    const msg = JSON.parse(String(data));
    if (msg.method === "hello" && msg.params.token.startsWith("bad")) {
      socket.close(4401, "pairing code rejected");
    } else if (msg.method === "hello") {
      activeSocket = socket;
      const reported = Array.isArray(msg.params.agentTabs) ? msg.params.agentTabs : [];
      hellos.push({
        label: msg.params.label,
        sessionId: msg.params.sessionId,
        agentTabs: reported,
      });
      const kept = reported.filter((id) => expectedKeptTabs.includes(id));
      socket.send(
        JSON.stringify({
          method: "welcome",
          params: { machine: "Test Mac", heartbeat: true, liveRename: true, keptAgentTabs: kept },
        }),
      );
    } else if (msg.method === "rename") {
      renames.push(msg.params.label);
      socket.send(JSON.stringify({ method: "renamed", params: { label: msg.params.label } }));
    } else if (msg.method === "ping") socket.send(JSON.stringify({ method: "pong" }));
  });
});
const port = wss.address().port;
const makeCode = (t) =>
  "swc-chrome:1:" +
  Buffer.from(
    JSON.stringify({ u: `ws://127.0.0.1:${port}/api/browser-relay`, t, m: "Test Mac" }),
  ).toString("base64url");
const badCode = makeCode("bad".padEnd(40, "y"));
const code =
  "swc-chrome:1:" +
  Buffer.from(
    JSON.stringify({
      u: `ws://127.0.0.1:${port}/api/browser-relay`,
      t: "x".repeat(40),
      m: "Test Mac",
    }),
  ).toString("base64url");

const profile = fs.mkdtempSync(path.join(os.tmpdir(), "swc-1387-chrome-"));
const context = await chromium.launchPersistentContext(profile, {
  headless: true,
  channel: "chromium",
  executablePath: process.env.CHROMIUM_PATH,
  viewport: { width: 1100, height: 820 },
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
try {
  let [worker] = context.serviceWorkers();
  if (!worker) worker = await context.waitForEvent("serviceworker", { timeout: 15000 });
  const manifest = await worker.evaluate(() => chrome.runtime.getManifest());
  check(
    "Chrome loads the Persi name and toolbar title",
    [manifest.name, manifest.short_name, manifest.action.default_title].every(
      (title) => title === "Persi",
    ),
    manifest.version,
  );
  const id = new URL(worker.url()).host;
  const pairUrl = `chrome-extension://${id}/src/pair.html`;
  const deadline = Date.now() + 10000;
  let page;
  while (Date.now() < deadline && !page) {
    page = context.pages().find((p) => p.url().startsWith(pairUrl));
    if (!page) await new Promise((r) => setTimeout(r, 200));
  }
  check("first install opens the pairing page by itself", !!page, page?.url());
  await page.waitForLoadState("domcontentloaded");
  await page.waitForTimeout(500);
  const active = await page.evaluate(() => document.activeElement?.id);
  check("code field has focus", active === "code", `activeElement=${active}`);
  const where = await page.locator(".where").textContent();
  check(
    "page says where to copy the code",
    where.trim() === "Copy the code from Persi: first-run setup, or Settings > Machines > Chrome.",
    where.trim(),
  );
  check("name field starts empty", (await page.locator("#label").inputValue()) === "");
  check("Pair is off without a name", await page.locator("#pair-button").isDisabled());
  await page.screenshot({ path: path.join(out, "pair-page-first-install.png") });

  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${id}/src/popup.html`);
  const pairTabs = () => context.pages().filter((p) => p.url().startsWith(pairUrl)).length;
  const extra = await context.newPage();
  await extra.goto(pairUrl);
  await extra.waitForTimeout(800);
  check(
    "a pairing page opened by hand closes the older one",
    pairTabs() === 1 && page.isClosed(),
    `tabs=${pairTabs()}`,
  );
  page = extra;

  // Paste and Enter with no name moves to the name; a suggestion then lets Enter pair.
  await page.locator("#code").focus();
  await page.locator("#code").fill(code);
  await page.keyboard.press("Enter");
  const afterEnter = await page.evaluate(() => document.activeElement?.id);
  check(
    "Enter without a name moves focus to the name",
    afterEnter === "label" && hellos.length === 0,
    `activeElement=${afterEnter}`,
  );
  check("the name hint shows", await page.locator("#name-hint").isVisible());
  await page.screenshot({ path: path.join(out, "pair-page-needs-name.png") });
  await page.locator('[data-name="Agents"]').click();
  check("Pair turns on once there is a name", !(await page.locator("#pair-button").isDisabled()));
  // A refused code brings the form back with the reason, ready for another code.
  await page.locator("#code").fill(badCode);
  await page.locator("#code").focus();
  await page.keyboard.press("Enter");
  await page.locator("#pair-form:not([hidden])").waitFor({ timeout: 8000 });
  await page.waitForFunction(() => document.getElementById("error").textContent.length > 0, null, {
    timeout: 8000,
  });
  const refusal = (await page.locator("#error").textContent()).trim();
  check("a refused code brings the form back", /did not accept/.test(refusal), refusal);
  await page.locator("#code").fill(code);
  await page.locator("#code").focus();
  await page.keyboard.press("Enter");
  await page.locator("#done-status[data-phase=connected]").waitFor({ timeout: 8000 });
  const done = (await page.locator("#done-detail").textContent()).trim();
  check(
    "pairs and reports the live phase",
    hellos.at(-1)?.label === "Agents",
    `${done}; hello label=${hellos.at(-1)?.label}`,
  );
  await page.screenshot({ path: path.join(out, "pair-page-paired.png") });

  // The popup of a paired profile collapses replace-pairing and shows what pairing again replaces.
  await popup.reload();
  await popup.waitForTimeout(1200);
  check(
    "replace-pairing form is collapsed by default when paired",
    !(await popup.locator("#repair-details").evaluate((el) => el.open)),
  );
  const replaces = (await popup.locator("#replaces").textContent()).trim();
  check(
    "popup warns what pairing again replaces",
    replaces === "This profile is paired with Test Mac. Pairing here replaces that.",
    replaces,
  );
  check(
    "popup label prefilled with the chosen name",
    (await popup.locator("#label").inputValue()) === "Agents",
  );
  const renameForm = popup.locator("#rename-form");
  check("a named profile starts with the rename form hidden", await renameForm.isHidden());
  await popup.locator("#rename-toggle").click();
  check("Rename opens the form", await renameForm.isVisible());
  await popup.locator("#rename-cancel").click();
  await renameForm.waitFor({ state: "hidden", timeout: 3000 });
  check("Cancel closes the rename form", await renameForm.isHidden());
  await popup.setViewportSize({ width: 372, height: 640 });
  await popup.screenshot({ path: path.join(out, "popup-paired.png") });

  // An old profile named "Chrome" is asked for a name inline, and saving renames in place.
  await worker.evaluate(() => chrome.storage.local.set({ label: "Chrome" }));
  await popup.evaluate(() => chrome.runtime.sendMessage({ type: "reconnect" }));
  await popup.reload();
  await popup.waitForTimeout(1500);
  check(
    "a profile named Chrome is asked for a name",
    await popup.locator("#name-needed").isVisible(),
  );
  check(
    "the name field is not prefilled with Chrome",
    (await popup.locator("#rename-input").inputValue()) === "",
  );
  await popup.screenshot({ path: path.join(out, "popup-needs-name.png") });

  const hellosBeforeRename = hellos.length;
  await popup.locator('[data-rename-suggestion="Work"]').click();
  await popup.locator("#rename-save").click();
  await popup.waitForTimeout(600);
  check(
    "inline rename updates profile live without disconnecting",
    renames.at(-1) === "Work" &&
      hellos.length === hellosBeforeRename &&
      !(await popup.locator("#name-needed").isVisible()),
    `renames=${renames.join(",")}, hellos=${hellos.length} (was ${hellosBeforeRename})`,
  );

  // Open a real agent tab, attach/group it via the relay, drop the socket, and verify the group survives reconnect.
  const agentPage = await context.newPage();
  await agentPage.goto("about:blank");
  const agentTabId = await worker.evaluate(async () => {
    const tabs = await chrome.tabs.query({});
    return tabs.find((t) => t.url === "about:blank")?.id ?? null;
  });
  expectedKeptTabs = agentTabId ? [agentTabId] : [];
  if (agentTabId) {
    activeSocket?.send(
      JSON.stringify({
        id: 901,
        method: "chrome.debugger.attach",
        params: [{ tabId: agentTabId }, "1.3"],
      }),
    );
    await popup.waitForTimeout(600);
  }
  const groupBeforeDrop = agentTabId
    ? await worker.evaluate(async (tabId) => {
        const tab = await chrome.tabs.get(tabId);
        const group = tab.groupId > 0 ? await chrome.tabGroups.get(tab.groupId) : null;
        return { groupId: tab.groupId, title: group?.title ?? null, color: group?.color ?? null };
      }, agentTabId)
    : { groupId: -1, title: null, color: null };
  check(
    "agent tab is placed in a Persi blue tab group",
    groupBeforeDrop.groupId > 0 &&
      typeof groupBeforeDrop.title === "string" &&
      groupBeforeDrop.title.startsWith("Persi") &&
      groupBeforeDrop.color === "blue",
    JSON.stringify(groupBeforeDrop),
  );

  // Transient server drop reconnects with the same sessionId and preserves the grouped agent tab.
  const sessionBeforeDrop = hellos.at(-1)?.sessionId;
  const hellosBeforeDrop = hellos.length;
  activeSocket?.terminate();
  await popup.waitForTimeout(2500);
  const groupAfterDrop = agentTabId
    ? await worker.evaluate(async (tabId) => {
        const tab = await chrome.tabs.get(tabId);
        const group = tab.groupId > 0 ? await chrome.tabGroups.get(tab.groupId) : null;
        return { groupId: tab.groupId, title: group?.title ?? null, color: group?.color ?? null };
      }, agentTabId)
    : { groupId: -1, title: null, color: null };
  check(
    "transient drop reconnects with the same sessionId and preserves agent tab group",
    hellos.length === hellosBeforeDrop + 1 &&
      hellos.at(-1)?.sessionId === sessionBeforeDrop &&
      groupAfterDrop.groupId === groupBeforeDrop.groupId &&
      groupAfterDrop.title === groupBeforeDrop.title &&
      groupAfterDrop.color === "blue" &&
      hellos.at(-1)?.agentTabs?.includes(agentTabId),
    `sessionId=${hellos.at(-1)?.sessionId}, group=${JSON.stringify(groupAfterDrop)}, agentTabs=${JSON.stringify(hellos.at(-1)?.agentTabs)}`,
  );

  // MV3 service worker restart: stop the worker via CDP ServiceWorker.stopWorker
  // (preserving chrome.storage.session), wake a fresh worker via a popup message, and confirm
  // sessionId, agentTabs and the Persi tab group survive across the restart.
  const hellosBeforeWorkerRestart = hellos.length;
  const cdp = await context.newCDPSession(popup);
  let swVersionId = null;
  let sawStopped = false;
  cdp.on("ServiceWorker.workerVersionUpdated", ({ versions }) => {
    for (const v of versions) {
      if (v.scriptURL === worker.url()) {
        if (v.runningStatus === "running") swVersionId = v.versionId;
        if (v.runningStatus === "stopped") sawStopped = true;
      }
    }
  });
  await cdp.send("ServiceWorker.enable");
  await popup.waitForTimeout(300);
  if (!swVersionId) throw new Error("service worker versionId not reported by CDP");
  await cdp.send("ServiceWorker.stopWorker", { versionId: swVersionId });
  for (let i = 0; i < 30 && !sawStopped; i++) await popup.waitForTimeout(100);
  await popup
    .evaluate(() => chrome.runtime.sendMessage({ type: "status" }).catch(() => null))
    .catch(() => {});
  for (let i = 0; i < 40 && hellos.length <= hellosBeforeWorkerRestart; i++) {
    await popup.waitForTimeout(150);
  }
  const restartedWorker = context.serviceWorkers()[0] ?? worker;
  const groupAfterRestart = agentTabId
    ? await restartedWorker.evaluate(async (tabId) => {
        const tab = await chrome.tabs.get(tabId);
        const group = tab.groupId > 0 ? await chrome.tabGroups.get(tab.groupId) : null;
        return { groupId: tab.groupId, title: group?.title ?? null, color: group?.color ?? null };
      }, agentTabId)
    : { groupId: -1, title: null, color: null };
  check(
    "MV3 worker restart reconnects with the same sessionId and preserves agent tab group",
    sawStopped &&
      hellos.length >= hellosBeforeWorkerRestart + 1 &&
      hellos.at(-1)?.sessionId === sessionBeforeDrop &&
      groupAfterRestart.groupId === groupBeforeDrop.groupId &&
      groupAfterRestart.title === groupBeforeDrop.title &&
      groupAfterRestart.color === "blue" &&
      hellos.at(-1)?.agentTabs?.includes(agentTabId),
    `sawStopped=${sawStopped}, hellos=${hellos.length} (was ${hellosBeforeWorkerRestart}), sessionId=${hellos.at(-1)?.sessionId}, group=${JSON.stringify(groupAfterRestart)}, agentTabs=${JSON.stringify(hellos.at(-1)?.agentTabs)}`,
  );
} finally {
  await context.close();
  wss.close();
  fs.rmSync(profile, { recursive: true, force: true });
  fs.writeFileSync(path.join(out, "results.json"), JSON.stringify(results, null, 2));
}
process.exit(results.every((r) => r.ok) ? 0 : 1);
