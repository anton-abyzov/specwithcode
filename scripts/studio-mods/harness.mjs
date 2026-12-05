// What verify.mjs and verify-examples.mjs share: a freshly built server in a
// new private home, and a headless browser signed in as a window paired with
// that machine by a one-time code, which is a person's session and may
// approve mods. No provider credentials exist in the home and no turn starts.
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

export const root = NodePath.resolve(
  NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)),
  "../..",
);
export const serverBin = NodePath.join(root, "apps/server/dist/bin.mjs");

/**
 * Loads one of the app's own TypeScript modules that has no runtime imports,
 * so a check here judges a mod by the code the app runs.
 */
export async function loadAppModule(relativePath) {
  const source = NodeFS.readFileSync(NodePath.join(root, relativePath), "utf8");
  const emitWarning = process.emitWarning;
  process.emitWarning = () => {};
  const code = NodeModule.stripTypeScriptTypes(source, { mode: "transform" });
  process.emitWarning = emitWarning;
  const directory = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "studio-mod-module-"));
  const file = NodePath.join(directory, "module.mjs");
  NodeFS.writeFileSync(file, code);
  try {
    return await import(NodeURL.pathToFileURL(file).href);
  } finally {
    NodeFS.rmSync(directory, { recursive: true, force: true });
  }
}

/** Where evidence goes: the folder named on the command line, or a new temporary one. */
export const reportDir = (argument, name) => {
  const out =
    argument === undefined
      ? NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), `${name}-`))
      : NodePath.resolve(argument);
  NodeFS.mkdirSync(out, { recursive: true });
  return out;
};

const freePort = () =>
  new Promise((done, reject) => {
    const socket = NodeNet.createServer();
    socket.on("error", reject);
    socket.listen(0, "127.0.0.1", () => {
      const { port } = socket.address();
      socket.close(() => done(port));
    });
  });

/**
 * Starts the built server in a new temporary home and opens a paired browser
 * window on it. `prepare({ home, modsDir, run })` fills the home before the
 * server starts; `run(args)` calls the server's own command line there.
 * `initScript` runs in every frame of every page before the app does.
 */
export async function startPrivateApp({ prepare, initScript } = {}) {
  NodeAssert.ok(
    NodeFS.existsSync(serverBin),
    "Build the server first: node apps/server/scripts/cli.ts build",
  );
  // The server build bundles the web app only when it is already built; without
  // it the server starts and every page is empty.
  NodeAssert.ok(
    NodeFS.existsSync(NodePath.join(root, "apps/server/dist/client/index.html")),
    "The server build has no web app. Build it first (from apps/web: node ../../node_modules/vite-plus/bin/vp build), then run node apps/server/scripts/cli.ts build again.",
  );
  const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "studio-mods-"));
  const modsDir = NodePath.join(home, "userdata/mods");
  NodeFS.mkdirSync(modsDir, { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(home, "userdata/settings.json"),
    JSON.stringify({ providerInstances: {} }),
  );
  const serverEnv = {
    PATH: `${NodePath.dirname(process.execPath)}:/usr/bin:/bin:/usr/sbin:/sbin`,
    HOME: home,
    CODEX_HOME: NodePath.join(home, "codex"),
    CLAUDE_CONFIG_DIR: NodePath.join(home, "claude"),
    XDG_CONFIG_HOME: NodePath.join(home, "config"),
    XDG_CACHE_HOME: NodePath.join(home, "cache"),
    LANG: "en_US.UTF-8",
  };
  const run = (args, options = {}) =>
    NodeChildProcess.execFileSync(process.execPath, [serverBin, ...args], {
      cwd: home,
      env: serverEnv,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      ...options,
    });
  let child;
  let browser;
  const close = async () => {
    await browser?.close().catch(() => {});
    child?.kill("SIGTERM");
    NodeFS.rmSync(home, { recursive: true, force: true });
  };
  try {
    await prepare?.({ home, modsDir, run });
    const port = await freePort();
    const origin = `http://127.0.0.1:${port}`;
    child = NodeChildProcess.spawn(
      process.execPath,
      [
        serverBin,
        "serve",
        "--host",
        "127.0.0.1",
        "--port",
        String(port),
        "--base-dir",
        home,
        "--no-browser",
      ],
      { cwd: home, env: serverEnv, stdio: ["ignore", "pipe", "pipe"] },
    );
    // The startup link's credential; it signs a window in but is not a person's session.
    const credential = await new Promise((done, reject) => {
      let output = "";
      const timer = setTimeout(
        () => reject(new Error("Private server did not become ready")),
        45000,
      );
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

    const { chromium } = NodeModule.createRequire(NodePath.join(root, "apps/server/package.json"))(
      "playwright-core",
    );
    browser = await chromium.launch({
      headless: true,
      ...(process.env.STUDIO_TEST_CHROMIUM
        ? { executablePath: process.env.STUDIO_TEST_CHROMIUM }
        : {}),
    });
    const context = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      reducedMotion: "reduce",
      colorScheme: "light",
    });
    // Init scripts run in every frame; mod frames have no storage by design.
    await context.addInitScript(() => {
      if (window !== window.top) return;
      if (!localStorage.getItem("studio:client-settings:v1"))
        localStorage.setItem(
          "studio:client-settings:v1",
          JSON.stringify({ onboardingCompletedAt: "2026-10-09T00:00:00.000Z" }),
        );
      localStorage.setItem("studio:theme", "light");
    });
    if (initScript) await context.addInitScript(initScript);
    // Only a person's session may approve a mod, and the startup link is not one:
    // the browser signs in as a window paired with this machine by a one-time code.
    const paired = JSON.parse(run(["auth", "pairing", "create", "--base-dir", home, "--json"]));
    const auth = await context.request.post(origin + "/api/auth/browser-session", {
      data: { credential: paired.credential },
      headers: { Origin: origin },
    });
    NodeAssert.equal(auth.status(), 200);
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    return { home, modsDir, origin, credential, pid: child.pid, page, errors, run, close };
  } catch (error) {
    await close();
    throw error;
  }
}

/** Opens Settings > Mods and waits until each named mod is listed as needing review. */
export async function waitForPendingMods(page, origin, names) {
  await page.goto(origin + "/settings/mods");
  for (const name of names) {
    await page.locator(`#mod-${name}`).getByText("Needs review").waitFor({ timeout: 30000 });
  }
}

/** Approves each listed mod in Settings > Mods, as a person does, and waits until it runs. */
export async function approveListedMods(page, names) {
  for (const name of names) {
    await page.locator(`#mod-${name}`).getByRole("button", { name: "Review and approve" }).click();
    const dialog = page.getByRole("alertdialog");
    await dialog.getByText(`Approve ${name}?`).waitFor();
    await dialog.getByRole("button", { name: "Approve", exact: true }).click();
    await page.locator(`#mod-${name}`).getByText("Running").waitFor({ timeout: 15000 });
  }
}
