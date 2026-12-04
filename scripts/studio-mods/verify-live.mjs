// Headless end-to-end check that a mod reaches an open window with no reload.
//
//   node scripts/studio-mods/verify-live.mjs /absolute/owned/report-dir
//
// Builds nothing: build the web app and `node apps/server/scripts/cli.ts build`
// first. On a private, freshly built server in a new temporary home, with one
// window open the whole time and never reloaded:
//
//   1. a mod's folder is put in place the way `mod_propose` writes it (a
//      staging folder moved into the mods folder) and the window lists it as
//      needing review;
//   2. a session that is not a person's (the startup link) is refused Approve
//      and the mod stays pending;
//   3. a person's session (a window paired with a one-time code) approves it,
//      and the mod's own toast shows it running: `approveToRunningMs`, target
//      2,000;
//   4. its module is edited on disk and the window shows "Changed, paused"
//      with the mod's frame gone: `editToPausedMs`, target 5,000.
//
// The timings land in receipt.json. No provider credentials exist in the home
// and no turn is started, so the `mod_propose` tool call and the approval card
// themselves are not driven here; their server and card tests cover them.
import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

NodeAssert.ok(process.versions.node.startsWith("22."));
process.env.PWDEBUG = "0";
process.env.PLAYWRIGHT_HTML_OPEN = "never";
const root = NodePath.resolve(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)), "../..");
const out = NodePath.resolve(process.argv[2] ?? ".studio-build-evidence/mods-live");
NodeFS.mkdirSync(out, { recursive: true });

const RUNNING_TARGET_MS = 2000;
const PAUSED_TARGET_MS = 5000;
const MOD = "usage-pane";

const freePort = () =>
  new Promise((done, reject) => {
    const socket = NodeNet.createServer();
    socket.on("error", reject);
    socket.listen(0, "127.0.0.1", () => {
      const { port } = socket.address();
      socket.close(() => done(port));
    });
  });

const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "studio-mods-live-"));
const modsDir = NodePath.join(home, "userdata/mods");
NodeFS.mkdirSync(modsDir, { recursive: true });
NodeFS.writeFileSync(
  NodePath.join(home, "userdata/settings.json"),
  JSON.stringify({ providerInstances: {} }),
);

const manifest = `${JSON.stringify(
  {
    name: MOD,
    version: "0.1.0",
    description: "Says when it runs",
    main: "./register.js",
  },
  null,
  2,
)}\n`;
const moduleSource = (mark) => `export function register(on) {
  on("app.start", ($, e, next) => {
    $.ui.toast("${MOD} runs ${mark}");
    return next(e);
  });
}
`;

/** One staging folder moved into place, as the server writes a proposal. */
const placeMod = (mark) => {
  const staging = NodePath.join(modsDir, `.proposal-${MOD}-${process.pid}-${Date.now()}`);
  NodeFS.mkdirSync(staging);
  NodeFS.writeFileSync(NodePath.join(staging, "mod.json"), manifest);
  NodeFS.writeFileSync(NodePath.join(staging, "register.js"), moduleSource(mark));
  NodeFS.renameSync(staging, NodePath.join(modsDir, MOD));
};

const port = await freePort();
const origin = `http://127.0.0.1:${port}`;
const serverEnv = {
  PATH: `${NodePath.dirname(process.execPath)}:/usr/bin:/bin:/usr/sbin:/sbin`,
  HOME: home,
  CODEX_HOME: NodePath.join(home, "codex"),
  CLAUDE_CONFIG_DIR: NodePath.join(home, "claude"),
  XDG_CONFIG_HOME: NodePath.join(home, "config"),
  XDG_CACHE_HOME: NodePath.join(home, "cache"),
  LANG: "en_US.UTF-8",
};
const bin = NodePath.join(root, "apps/server/dist/bin.mjs");
const child = NodeChildProcess.spawn(
  process.execPath,
  [bin, "serve", "--host", "127.0.0.1", "--port", String(port), "--base-dir", home, "--no-browser"],
  { cwd: home, env: serverEnv, stdio: ["ignore", "pipe", "pipe"] },
);

const receipt = {
  headless: true,
  privateHome: home,
  nativeTurns: 0,
  targets: { approveToRunningMs: RUNNING_TARGET_MS, editToPausedMs: PAUSED_TARGET_MS },
  timings: {},
  checks: [],
};
const check = (name, ok, detail) => {
  receipt.checks.push({ name, ok, ...(detail === undefined ? {} : { detail }) });
  NodeAssert.ok(ok, `${name}${detail === undefined ? "" : `: ${JSON.stringify(detail)}`}`);
};
let browser;
let page;
try {
  const startupLink = await new Promise((done, reject) => {
    let output = "";
    const timer = setTimeout(() => reject(new Error("Private server did not become ready")), 45000);
    const observe = (chunk) => {
      output += chunk;
      const match = output.match(/(?:^|\n)Token: ([^\s]+)/);
      if (match) {
        clearTimeout(timer);
        done(match[1]);
      }
    };
    child.stdout.on("data", observe);
    child.stderr.on("data", observe);
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Private server exited: ${code}`));
    });
  });
  // A window paired on this machine with a one-time code is a person's session.
  const paired = JSON.parse(
    NodeChildProcess.execFileSync(
      process.execPath,
      [bin, "auth", "pairing", "create", "--base-dir", home, "--json"],
      { cwd: home, env: serverEnv, encoding: "utf8" },
    ),
  );

  const { chromium } = NodeModule.createRequire(NodePath.join(root, "apps/server/package.json"))(
    "playwright-core",
  );
  browser = await chromium.launch({
    headless: true,
    ...(process.env.STUDIO_TEST_CHROMIUM
      ? { executablePath: process.env.STUDIO_TEST_CHROMIUM }
      : {}),
  });
  const signedIn = async (credential) => {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      reducedMotion: "reduce",
    });
    // Init scripts run in every frame; mod frames have no storage by design.
    await context.addInitScript(() => {
      if (window !== window.top) return;
      if (!localStorage.getItem("studio:client-settings:v1"))
        localStorage.setItem(
          "studio:client-settings:v1",
          JSON.stringify({ onboardingCompletedAt: "2026-10-09T00:00:00.000Z" }),
        );
    });
    const auth = await context.request.post(origin + "/api/auth/browser-session", {
      data: { credential },
      headers: { Origin: origin },
    });
    NodeAssert.equal(auth.status(), 200);
    return context.newPage();
  };
  const reviewAndApprove = async (target) => {
    await target.locator(`#mod-${MOD}`).getByRole("button", { name: "Review and approve" }).click();
    const dialog = target.getByRole("alertdialog");
    await dialog.getByText(`Approve ${MOD}?`).waitFor();
    return dialog.getByRole("button", { name: "Approve", exact: true });
  };
  const modFrames = (target) => target.locator(`iframe[title="SpecWithCode mod ${MOD}"]`).count();

  page = await signedIn(paired.credential);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  // The one load of this window. Everything after reaches it live.
  await page.goto(origin + "/settings/mods");
  await page.getByText("No mods on this host yet.").first().waitFor({ timeout: 30000 });
  await page.evaluate(() => {
    window.__modsLiveLoadedOnce = true;
  });

  // 1. The proposal's files arrive.
  const placedAt = Date.now();
  placeMod("v1");
  await page.locator(`#mod-${MOD}`).getByText("Needs review").waitFor({ timeout: 15000 });
  receipt.timings.placedToListedMs = Date.now() - placedAt;
  check("a new mod is listed as needing review with no reload", true);
  check("nothing of a pending mod runs", (await modFrames(page)) === 0);
  await page.screenshot({ path: NodePath.join(out, "live-pending.png"), fullPage: true });

  // 2. A session that is not a person's cannot approve it.
  const codeWindow = await signedIn(startupLink);
  await codeWindow.goto(origin + "/settings/mods");
  await codeWindow.locator(`#mod-${MOD}`).getByText("Needs review").waitFor({ timeout: 30000 });
  await (await reviewAndApprove(codeWindow)).click();
  await codeWindow
    .getByText(/Only a person using SpecWithCode can approve a mod/)
    .first()
    .waitFor({ timeout: 15000 });
  await codeWindow.screenshot({ path: NodePath.join(out, "live-refused.png"), fullPage: true });
  const approvalsPath = NodePath.join(home, "userdata/mod-approvals.json");
  check(
    "the startup link's Approve is refused and nothing is approved",
    !NodeFS.existsSync(approvalsPath) ||
      JSON.parse(NodeFS.readFileSync(approvalsPath, "utf8"))[MOD] === undefined,
  );
  await codeWindow.context().close();
  check(
    "the mod is still pending in the person's window",
    (await page.locator(`#mod-${MOD}`).getByText("Needs review").count()) === 1 &&
      (await modFrames(page)) === 0,
  );

  // 3. The person approves; the mod runs in this window.
  const approve = await reviewAndApprove(page);
  const approvedAt = Date.now();
  await approve.click();
  await page.getByText(`${MOD} runs v1`).first().waitFor({ timeout: 15000 });
  receipt.timings.approveToRunningMs = Date.now() - approvedAt;
  await page.locator(`#mod-${MOD}`).getByText("Running").waitFor({ timeout: 15000 });
  check("the approved mod runs in the open window", (await modFrames(page)) === 1);
  await page.screenshot({ path: NodePath.join(out, "live-running.png"), fullPage: true });

  // 4. An edit on disk pauses it.
  const editedAt = Date.now();
  NodeFS.writeFileSync(NodePath.join(modsDir, MOD, "register.js"), moduleSource("v2"));
  await page.locator(`#mod-${MOD}`).getByText("Changed, paused").waitFor({ timeout: 15000 });
  await page.waitForFunction(
    (title) => document.querySelector(`iframe[title="${title}"]`) === null,
    `SpecWithCode mod ${MOD}`,
    { timeout: 15000 },
  );
  receipt.timings.editToPausedMs = Date.now() - editedAt;
  check("the edited mod is paused and its frame is gone", true);
  check("the edited contents never ran", (await page.getByText(`${MOD} runs v2`).count()) === 0);
  await page.screenshot({ path: NodePath.join(out, "live-paused.png"), fullPage: true });

  check(
    "the window was never reloaded",
    await page.evaluate(() => window.__modsLiveLoadedOnce === true),
  );
  check(
    `running within ${RUNNING_TARGET_MS} ms of approval`,
    receipt.timings.approveToRunningMs <= RUNNING_TARGET_MS,
    receipt.timings.approveToRunningMs,
  );
  check(
    `paused within ${PAUSED_TARGET_MS} ms of an edit`,
    receipt.timings.editToPausedMs <= PAUSED_TARGET_MS,
    receipt.timings.editToPausedMs,
  );
  check("no page errors", errors.length === 0, errors);
} catch (error) {
  await page?.screenshot({ path: NodePath.join(out, "failure.png") }).catch(() => {});
  throw error;
} finally {
  await browser?.close();
  child.kill("SIGTERM");
  NodeFS.writeFileSync(NodePath.join(out, "receipt.json"), `${JSON.stringify(receipt, null, 2)}\n`);
  NodeFS.rmSync(home, { recursive: true, force: true });
}
console.log(
  `Mods reach an open window live: running ${receipt.timings.approveToRunningMs} ms after approval, paused ${receipt.timings.editToPausedMs} ms after an edit; evidence in ${out}`,
);
