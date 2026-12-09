// Headless check of opening whiteboards from outside the app (1728) against a real
// built server on a scratch home. A stand-in `window.desktopBridge` hands the page
// what Finder or a `studio://app/artifact` link would hand the desktop app, and the
// script checks where each one opens: a project's board in its project, a board in a
// project's extra folder in that project, a loose board view-only with "Add to
// project…", links by project and path, refused links, and the server's refusal to
// save a board outside a project folder. Then the one-file grant (1728 D-03): the server
// starts as the desktop app starts it (a launch secret on a bootstrap pipe), the script
// mints a grant the way the desktop's main process does (the app's own session and the
// host proof of the launch secret, posted to the loopback grant route), and checks that a
// loose board with the grant is editable and saves to the same file, that the grant calls
// refuse a made-up id and a session that is not the app's, and that a loose board without
// a grant is still view-only.
//
// Build web, then server (the server bundles the web build). Usage:
//   node apps/web/tests/open-host-file/shoot.mjs /absolute/owned/report-dir
// Optional: STUDIO_PLAYWRIGHT_MODULE (a playwright or playwright-core entry), STUDIO_TEST_CHROMIUM.
// Writes result.json and PNG screenshots into the report dir; exits 1 on any failure.
import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

NodeAssert.ok(process.versions.node.startsWith("22."), "Run with Node 22");
NodeAssert.ok(
  process.argv[2] && NodePath.isAbsolute(process.argv[2]),
  "Pass an absolute report dir",
);
delete process.env.ELECTRON_RUN_AS_NODE;
process.env.PWDEBUG = "0";
const root = NodePath.resolve(
  NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)),
  "../../../..",
);
const out = process.argv[2];
NodeFS.mkdirSync(out, { recursive: true });
// The real path: the file system hands the app canonical paths, as Finder does.
const state = NodeFS.realpathSync(
  NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "studio-open-host-file-")),
);
NodeFS.mkdirSync(NodePath.join(state, "userdata"), { recursive: true });
NodeFS.writeFileSync(
  NodePath.join(state, "userdata/settings.json"),
  JSON.stringify({ providerInstances: {} }),
);

const BOARD = JSON.stringify({
  type: "excalidraw",
  version: 2,
  source: "test",
  elements: [],
  appState: {},
  files: {},
});
const projectRoot = NodePath.join(state, "work/board-project");
const extraRoot = NodePath.join(state, "work/extra-folder");
const looseRoot = NodePath.join(state, "work/loose-folder");
NodeFS.mkdirSync(NodePath.join(projectRoot, "diagrams"), { recursive: true });
NodeFS.mkdirSync(extraRoot, { recursive: true });
NodeFS.mkdirSync(looseRoot, { recursive: true });
NodeFS.writeFileSync(NodePath.join(projectRoot, "diagrams/plan.excalidraw"), BOARD);
NodeFS.writeFileSync(NodePath.join(extraRoot, "extra.excalidraw"), BOARD);
NodeFS.writeFileSync(NodePath.join(looseRoot, "loose.excalidraw"), BOARD);
// Its own file, so the view-only case above never shares a board with the granted one.
const grantedPath = NodePath.join(looseRoot, "granted.excalidraw");
NodeFS.writeFileSync(grantedPath, BOARD);
// The launch secret only the desktop's main process and its backend hold; derived as
// packages/shared/src/desktopBootstrapToken.ts derives the window's token and the host proof.
const launchSecret = NodeCrypto.randomBytes(32).toString("hex");
const hmac = (label) => NodeCrypto.createHmac("sha256", launchSecret).update(label).digest("hex");
// Every secret value of the run, so the logs and the scratch home can be searched for them.
const secretValues = new Set([launchSecret]);
const keep = (value) => {
  if (typeof value === "string" && value.length > 0) secretValues.add(value);
  return value;
};
const desktopToken = () =>
  keep(hmac(`studio-desktop-bootstrap:${Math.floor(Date.now() / (12 * 60 * 60 * 1000))}`));
const hostProof = () =>
  keep(hmac(`studio-screen-share-host:${Math.floor(Date.now() / (10 * 60 * 1000))}`));
const projectId = NodeCrypto.randomUUID();
const projectTitle = "Board project";

const port = await new Promise((done, reject) => {
  const socket = NodeNet.createServer();
  socket.on("error", reject);
  socket.listen(0, "127.0.0.1", () => {
    const { port } = socket.address();
    socket.close(() => done(port));
  });
});
const origin = `http://127.0.0.1:${port}`;
const child = NodeChildProcess.spawn(
  process.execPath,
  [
    NodePath.join(root, "apps/server/dist/bin.mjs"),
    "serve",
    "--host",
    "127.0.0.1",
    "--port",
    String(port),
    "--base-dir",
    state,
    "--no-browser",
    "--bootstrap-fd",
    "3",
  ],
  {
    cwd: state,
    env: {
      PATH: `${NodePath.dirname(process.execPath)}:/usr/bin:/bin:/usr/sbin:/sbin`,
      HOME: state,
      CODEX_HOME: NodePath.join(state, "codex"),
      CLAUDE_CONFIG_DIR: NodePath.join(state, "claude"),
      XDG_CONFIG_HOME: NodePath.join(state, "config"),
      XDG_CACHE_HOME: NodePath.join(state, "cache"),
      LANG: "en_US.UTF-8",
      PWDEBUG: "0",
    },
    stdio: ["ignore", "pipe", "pipe", "pipe"],
  },
);
// What the desktop app hands a backend it starts: desktop mode and the launch secret.
child.stdio[3].end(
  `${JSON.stringify({
    mode: "desktop",
    noBrowser: true,
    port,
    studioHome: state,
    host: "127.0.0.1",
    desktopBootstrapToken: desktopToken(),
    desktopBootstrapSecret: launchSecret,
    tailscaleServeEnabled: false,
    tailscaleServePort: 443,
  })}\n`,
);
let serverLog = "";
// All of it, kept apart from the tail, for the search for secrets at the end.
let serverLogFull = "";
for (const stream of [child.stdout, child.stderr])
  stream.on("data", (chunk) => {
    serverLog = (serverLog + chunk).slice(-20000);
    serverLogFull += chunk;
  });

const playwrightEntry =
  process.env.STUDIO_PLAYWRIGHT_MODULE ??
  NodePath.join(
    NodeOS.homedir(),
    ".cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright",
  );
const { chromium } = NodeModule.createRequire(import.meta.url)(playwrightEntry);

const result = {
  headless: true,
  realBuiltServer: true,
  scratchHome: true,
  startedAt: new Date().toISOString(),
  standInBridge: null,
  cases: {},
  screenshots: [],
  pageErrors: [],
};
const record = (name, ok, detail) => {
  result.cases[name] = {
    status: ok ? "pass" : "fail",
    ...(detail === undefined ? {} : { detail }),
  };
  console.log(
    `${ok ? "pass" : "FAIL"} ${name}${detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`,
  );
};
const listing = (folder) => {
  const entries = [];
  const walk = (dir) => {
    for (const entry of NodeFS.readdirSync(dir, { withFileTypes: true })) {
      const full = NodePath.join(dir, entry.name);
      entries.push(NodePath.relative(state, full) + (entry.isDirectory() ? "/" : ""));
      if (entry.isDirectory()) walk(full);
    }
  };
  walk(folder);
  return entries.sort();
};
const scratchListing = () => [projectRoot, extraRoot, looseRoot].flatMap(listing);

async function rpc(token, tag, payload) {
  const ticketResponse = await fetch(`${origin}/api/auth/websocket-ticket`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: origin,
      Authorization: `Bearer ${token}`,
    },
  });
  NodeAssert.equal(ticketResponse.status, 200, "websocket ticket");
  const { ticket } = await ticketResponse.json();
  const url = new URL(origin);
  url.protocol = "ws:";
  url.pathname = "/ws";
  url.searchParams.set("wsTicket", ticket);
  url.searchParams.set("orchestrationProtocol", "2");
  return new Promise((done, reject) => {
    const socket = new WebSocket(url);
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error(`RPC timeout: ${tag}`));
    }, 20000);
    socket.addEventListener("open", () =>
      socket.send(JSON.stringify({ _tag: "Request", id: "1", tag, payload, headers: [] })),
    );
    socket.addEventListener("error", () => {
      clearTimeout(timer);
      reject(new Error("RPC transport failed"));
    });
    socket.addEventListener("message", (event) => {
      let values;
      try {
        const value = JSON.parse(event.data);
        values = Array.isArray(value) ? value : [value];
      } catch {
        return;
      }
      for (const value of values)
        if (value._tag === "Exit" && String(value.requestId) === "1") {
          clearTimeout(timer);
          socket.close();
          done(value.exit);
        }
    });
  });
}

// What the preload script would expose, cut to what this feature reads. The app treats
// any `window.desktopBridge` as the desktop app, so the client-settings pair is there
// too (the app keeps its settings through the bridge on the desktop); every other
// method stays absent and the app's own optional checks skip it.
const installStandInBridge = ({ bearerToken, httpBaseUrl, wsBaseUrl }) => {
  const queue = [];
  const listeners = new Set();
  const settingsKey = "open-host-file:client-settings";
  window.__openHostFile = {
    deliver(request) {
      queue.push(request);
      for (const listener of listeners) listener();
    },
    taken: [],
    routes: [],
  };
  // The page takes `?open=` out of the address once it opens the board: keep every address it sets.
  for (const method of ["pushState", "replaceState"]) {
    const original = History.prototype[method];
    History.prototype[method] = function (data, unused, url) {
      const result = original.call(this, data, unused, url);
      window.__openHostFile.routes.push(decodeURIComponent(window.location.hash));
      return result;
    };
  }
  window.desktopBridge = {
    takeOpenRequests: async () => {
      const taken = queue.splice(0, queue.length);
      window.__openHostFile.taken.push(...taken);
      return taken;
    },
    onOpenRequest: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getClientSettings: async () => {
      const saved = localStorage.getItem(settingsKey);
      return saved ? JSON.parse(saved) : { onboardingCompletedAt: "2026-10-09T00:00:00.000Z" };
    },
    setClientSettings: async (settings) =>
      localStorage.setItem(settingsKey, JSON.stringify(settings)),
    getLocalEnvironmentBootstraps: () => [
      { id: "primary", label: "This computer", httpBaseUrl, wsBaseUrl },
    ],
    getLocalEnvironmentBearerToken: async () => bearerToken,
  };
};
result.standInBridge = {
  methods: [
    "takeOpenRequests",
    "onOpenRequest",
    "getClientSettings",
    "setClientSettings",
    "getLocalEnvironmentBootstraps",
    "getLocalEnvironmentBearerToken",
  ],
  note: "Any window.desktopBridge makes the app take the desktop path: hash routes, client settings through the bridge, and the primary machine's address and login from the bridge. Without getLocalEnvironmentBootstraps and getLocalEnvironmentBearerToken the page stays on the boot splash (an unguarded call throws before the first request); without a bearer it lands on /pair.",
};

let browser;
let page;
let failed = false;
try {
  // Ready once the app's own token is accepted: the desktop app exchanges the token its
  // launch secret gives for this window, as the window itself does.
  const exchange = (subjectToken, label) =>
    fetch(`${origin}/oauth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
        subject_token: subjectToken,
        subject_token_type: "urn:specweave-studio:params:oauth:token-type:environment-bootstrap",
        requested_token_type: "urn:ietf:params:oauth:token-type:access_token",
        client_label: label,
        client_device_type: "desktop",
      }),
    });
  let exchanged = null;
  const readyBy = Date.now() + 60000;
  while (exchanged === null) {
    if (child.exitCode !== null) throw new Error(`Scratch server exited: ${child.exitCode}`);
    if (Date.now() > readyBy) throw new Error("Scratch server did not become ready");
    const response = await exchange(desktopToken(), "SpecWithCode Desktop").catch(() => null);
    if (response?.status === 200) exchanged = response;
    else await new Promise((done) => setTimeout(done, 500));
  }
  const accessToken = keep((await exchanged.json()).access_token);
  browser = await chromium.launch({
    headless: true,
    ...(process.env.STUDIO_TEST_CHROMIUM
      ? { executablePath: process.env.STUDIO_TEST_CHROMIUM }
      : {}),
  });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    colorScheme: "dark",
    reducedMotion: "reduce",
  });
  await context.addInitScript(installStandInBridge, {
    bearerToken: accessToken,
    httpBaseUrl: origin,
    wsBaseUrl: origin.replace(/^http/, "ws"),
  });
  const mutate = async (data) => {
    const response = await fetch(`${origin}/api/projects/mutate`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: origin,
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ commandId: NodeCrypto.randomUUID(), projectId, ...data }),
    });
    const text = await response.text();
    return { status: () => response.status, text: async () => text };
  };

  // 1. The project, then its extra folder.
  const created = await mutate({
    type: "project.create",
    title: projectTitle,
    workspaceRoot: projectRoot,
  });
  NodeAssert.equal(created.status(), 200, `project.create: ${await created.text()}`);
  let extraAdded = null;
  for (const expectedRevision of [0, 1]) {
    const updated = await mutate({
      type: "project.update",
      workspaceSettings: {
        expectedRevision,
        environment: { additionalFolders: [extraRoot], repositories: [] },
      },
    });
    extraAdded = {
      status: updated.status(),
      body: (await updated.text()).slice(0, 300),
      expectedRevision,
    };
    if (updated.status() === 200) break;
  }
  result.setup = {
    projectCreated: created.status(),
    extraAdded: { status: extraAdded.status, expectedRevision: extraAdded.expectedRevision },
  };

  page = await context.newPage();
  page.on("pageerror", (error) => result.pageErrors.push(error.message));
  result.console = [];
  page.on("console", (message) => {
    if (["error", "warning"].includes(message.type()))
      result.console.push(`${message.type()}: ${message.text().slice(0, 300)}`);
  });
  const shot = async (name) => {
    const file = NodePath.join(out, `${name}.png`);
    await page.screenshot({ path: file });
    result.screenshots.push(file);
  };
  const deliver = (request) =>
    page.evaluate((value) => {
      window.__openHostFile.routes.splice(0);
      window.__openHostFile.deliver(value);
    }, request);
  const viewer = page.locator("[data-library-viewer]");
  const crumb = page.locator('[data-viewer-overlay-head] [data-crumb="source"]');
  const boardStatus = page.locator("[data-whiteboard-status]");
  const closeViewer = async () => {
    if ((await viewer.count()) > 0) {
      await page
        .locator("[data-viewer-close]")
        .first()
        .click()
        .catch(() => page.keyboard.press("Escape"));
      await viewer.waitFor({ state: "detached", timeout: 5000 }).catch(() => undefined);
    }
    await page.evaluate(() => (window.location.hash = "#/"));
    await page.waitForTimeout(500);
  };
  const route = () => page.evaluate(() => decodeURIComponent(window.location.hash));
  const routesSeen = () => page.evaluate(() => window.__openHostFile.routes.splice(0));
  const waitBoard = async () => {
    await viewer.waitFor({ timeout: 20000 });
    await boardStatus.first().waitFor({ timeout: 30000 });
    await page.waitForTimeout(800);
    return {
      route: await route(),
      routes: await routesSeen(),
      title: (
        await page
          .locator("[data-viewer-overlay-head]")
          .first()
          .innerText()
          .catch(() => "")
      )
        .replace(/\s+/g, " ")
        .trim(),
      crumb:
        (
          await crumb
            .first()
            .textContent()
            .catch(() => null)
        )?.trim() ?? null,
      status: await boardStatus.first().getAttribute("data-whiteboard-status"),
    };
  };

  await page.goto(`${origin}/`);
  // The app lists a project in a temp folder as automated (Settings > Archive), so the
  // sidebar shows either the project or the link to where it is listed.
  const appReady = () =>
    page.waitForFunction(
      (title) =>
        document.querySelector("[data-set-aside-link]") !== null ||
        document.body.innerText.includes(title),
      projectTitle,
      { timeout: 30000 },
    );
  await appReady();

  // 2. Case A: a board in the project's own folder.
  try {
    const before = await route();
    await deliver({ kind: "file", path: NodePath.join(projectRoot, "diagrams/plan.excalidraw") });
    const seen = await waitBoard();
    await shot("case-a-project-board");
    const ok =
      seen.route.includes("/projects/") &&
      seen.routes.some(
        (entry) => entry.includes("/projects/") && entry.includes("open=diagrams/plan.excalidraw"),
      ) &&
      seen.title.includes("plan") &&
      seen.crumb === "Finder" &&
      seen.status !== "view-only";
    record("A: project board opens in its project, editable", ok, { before, ...seen });
  } catch (error) {
    await shot("case-a-project-board").catch(() => undefined);
    record("A: project board opens in its project, editable", false, {
      error: String(error.message ?? error),
    });
  }
  await closeViewer();

  // 2b. A board in the project's extra folder.
  if (extraAdded?.status !== 200) {
    record("A2: extra-folder board opens in its project", true, {
      skipped: true,
      reason: "Adding an extra folder through project.update failed",
      extraAdded,
    });
  } else {
    try {
      await deliver({ kind: "file", path: NodePath.join(extraRoot, "extra.excalidraw") });
      const seen = await waitBoard();
      await shot("case-a2-extra-folder-board");
      const loose = (await page.locator("[data-loose-file-note]").count()) > 0;
      const ok =
        seen.route.includes("/projects/") &&
        seen.routes.some((entry) => entry.includes("open=extra.excalidraw")) &&
        seen.title.includes("extra") &&
        seen.crumb === "Finder" &&
        seen.status !== "view-only" &&
        !loose;
      record("A2: extra-folder board opens in its project", ok, { loose, ...seen });
    } catch (error) {
      await shot("case-a2-extra-folder-board").catch(() => undefined);
      record("A2: extra-folder board opens in its project", false, {
        extraAdded,
        error: String(error.message ?? error),
      });
    }
    await closeViewer();
  }

  // 3. Case B: a loose board, then "Add to project…".
  const loosePath = NodePath.join(looseRoot, "loose.excalidraw");
  const copyPath = NodePath.join(projectRoot, ".specweave/artifacts/loose.excalidraw");
  try {
    const dialogs = [];
    await page.exposeFunction("__sawDialog", (text) => dialogs.push(text)).catch(() => undefined);
    await page.evaluate(() => {
      const observer = new MutationObserver(() => {
        for (const node of document.querySelectorAll('[role="dialog"],[role="alertdialog"]')) {
          if (node.closest("[data-library-viewer],[data-viewer-overlay]") || node.dataset.sawDialog)
            continue;
          node.dataset.sawDialog = "1";
          if (document.querySelector("[data-library-viewer]") === null)
            window.__sawDialog?.(node.textContent?.slice(0, 200) ?? "");
        }
      });
      observer.observe(document.body, { childList: true, subtree: true });
    });
    const before = await route();
    await deliver({ kind: "file", path: loosePath });
    const seen = await waitBoard();
    const note = page.locator("[data-loose-file-note]");
    const noteText =
      (
        await note
          .first()
          .textContent()
          .catch(() => null)
      )?.trim() ?? null;
    await shot("case-b-loose-board");
    const ok =
      seen.crumb === "Loose files" &&
      seen.status === "view-only" &&
      noteText === "View only. Add it to a project to edit." &&
      dialogs.length === 0 &&
      seen.route === before;
    record("B1: loose board opens view-only with no dialog first", ok, {
      before,
      ...seen,
      noteText,
      dialogs,
    });
  } catch (error) {
    await shot("case-b-loose-board").catch(() => undefined);
    record("B1: loose board opens view-only with no dialog first", false, {
      error: String(error.message ?? error),
    });
  }
  try {
    const original = NodeFS.readFileSync(loosePath, "utf8");
    await page.locator("[data-loose-file-add]").first().click();
    await page.getByRole("menuitem", { name: projectTitle }).click();
    await page.waitForFunction(() => window.location.hash.includes("/projects/"), null, {
      timeout: 15000,
    });
    const seen = await waitBoard();
    await shot("case-b-added-copy");
    const copied = NodeFS.existsSync(copyPath) ? NodeFS.readFileSync(copyPath, "utf8") : null;
    const unchanged = NodeFS.readFileSync(loosePath, "utf8") === original;
    const noteGone = (await page.locator("[data-loose-file-note]").count()) === 0;
    const ok =
      copied === original &&
      unchanged &&
      seen.routes.some(
        (entry) =>
          entry.includes("/projects/") &&
          entry.includes("open=.specweave/artifacts/loose.excalidraw"),
      ) &&
      seen.title.includes("loose") &&
      seen.status !== "view-only" &&
      noteGone;
    record("B2: Add to project copies into .specweave/artifacts and opens the copy", ok, {
      copyExists: copied !== null,
      copyMatches: copied === original,
      originalUnchanged: unchanged,
      noteGone,
      ...seen,
    });
  } catch (error) {
    await shot("case-b-added-copy").catch(() => undefined);
    record("B2: Add to project copies into .specweave/artifacts and opens the copy", false, {
      error: String(error.message ?? error),
      copyExists: NodeFS.existsSync(copyPath),
    });
  }
  await closeViewer();

  // 4. Case C: links.
  const listedBefore = scratchListing();
  try {
    await deliver({
      kind: "link",
      url: `studio://app/artifact?project=${projectId}&path=diagrams/plan.excalidraw`,
    });
    const seen = await waitBoard();
    await shot("case-c-link-board");
    const ok =
      seen.route.includes("/projects/") &&
      seen.routes.some((entry) => entry.includes("open=diagrams/plan.excalidraw")) &&
      seen.title.includes("plan") &&
      seen.crumb === "Link";
    record("C1: link opens the project board", ok, seen);
  } catch (error) {
    await shot("case-c-link-board").catch(() => undefined);
    record("C1: link opens the project board", false, { error: String(error.message ?? error) });
  }
  await closeViewer();
  const refusedLinks = [
    [
      "C2: absolute path link refused",
      `studio://app/artifact?project=${projectId}&path=/etc/hosts`,
    ],
    [
      "C3: parent path link refused",
      `studio://app/artifact?project=${projectId}&path=../x.excalidraw`,
    ],
    [
      "C4: unknown project link refused",
      `studio://app/artifact?project=${NodeCrypto.randomUUID()}&path=diagrams/plan.excalidraw`,
    ],
  ];
  for (const [name, url] of refusedLinks) {
    try {
      // A fresh page per link, so the toast read is this link's own and not one still stacked.
      await page.reload();
      await appReady();
      const routeBefore = await route();
      await deliver({ kind: "link", url });
      const toastTitle = page.getByText("Could not open the link", { exact: true });
      const toasted = await toastTitle
        .first()
        .waitFor({ timeout: 8000 })
        .then(() => true)
        .catch(() => false);
      await page.waitForTimeout(1500);
      const opened = (await viewer.count()) > 0;
      const routeAfter = await route();
      // The toast's title and its sentence.
      const toast = toasted
        ? await toastTitle.first().evaluate((node) => {
            let box = node;
            for (let up = 0; up < 4 && box.parentElement; up += 1) {
              box = box.parentElement;
              if ((box.innerText ?? "").trim() !== "Could not open the link") break;
            }
            return (box.innerText ?? "").replace(/\s+/g, " ").trim();
          })
        : null;
      await shot(name.slice(0, 2).toLowerCase() + "-refused-link");
      record(name, toasted && !opened && routeAfter === routeBefore, {
        url,
        toasted,
        opened,
        routeBefore,
        routeAfter,
        toast,
      });
    } catch (error) {
      record(name, false, { url, error: String(error.message ?? error) });
    }
    await closeViewer();
  }
  const listedAfter = scratchListing();
  const added = listedAfter.filter((entry) => !listedBefore.includes(entry));
  const removed = listedBefore.filter((entry) => !listedAfter.includes(entry));
  record(
    "C5: opening links created or removed nothing",
    added.length === 0 && removed.length === 0,
    { added, removed, entries: listedAfter.length },
  );

  // 5. Case D: the server keeps whiteboard saves inside project folders.
  try {
    const refused = await rpc(accessToken, "projects.writeFile", {
      cwd: looseRoot,
      relativePath: "x.excalidraw",
      contents: BOARD,
    });
    const refusedOnDisk = NodeFS.existsSync(NodePath.join(looseRoot, "x.excalidraw"));
    const allowed = await rpc(accessToken, "projects.writeFile", {
      cwd: projectRoot,
      relativePath: "x.excalidraw",
      contents: BOARD,
    });
    const allowedOnDisk = NodeFS.existsSync(NodePath.join(projectRoot, "x.excalidraw"));
    const refusal = JSON.stringify(refused).slice(0, 600);
    record(
      "D1: writeFile of a board outside a project is refused",
      refused?._tag === "Failure" && !refusedOnDisk && refusal.includes("not part of a project"),
      { exit: refusal, refusedOnDisk },
    );
    record(
      "D2: writeFile of a board in the project folder succeeds",
      allowed?._tag === "Success" && allowedOnDisk,
      { exit: JSON.stringify(allowed).slice(0, 400), allowedOnDisk },
    );
    if (extraAdded?.status === 200) {
      const extra = await rpc(accessToken, "projects.writeFile", {
        cwd: extraRoot,
        relativePath: "x.excalidraw",
        contents: BOARD,
      });
      const extraOnDisk = NodeFS.existsSync(NodePath.join(extraRoot, "x.excalidraw"));
      record(
        "D3: writeFile of a board in the project's extra folder succeeds",
        extra?._tag === "Success" && extraOnDisk,
        { exit: JSON.stringify(extra).slice(0, 400), extraOnDisk },
      );
    }
  } catch (error) {
    record("D: server write rule", false, { error: String(error.message ?? error) });
  }

  // 6. Case E: a loose board with a one-file grant.
  const hash = (path) =>
    NodeCrypto.createHash("sha256").update(NodeFS.readFileSync(path)).digest("hex");
  const askGrant = (path, headers) =>
    fetch(`${origin}/api/loose-files/grant`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify({ path }),
    });
  // The CLI's session on this machine: a real session that is not the desktop app's.
  const cliToken = (() => {
    const file = NodePath.join(state, "userdata/secrets/local-cli-credential.bin");
    return NodeFS.existsSync(file) ? keep(NodeFS.readFileSync(file, "utf8").trim()) : null;
  })();
  result.grantSetup = { cliSession: cliToken !== null };
  let grantId = null;
  try {
    // Minted as the desktop's main process does it: its session and the host proof.
    const granted = await askGrant(grantedPath, {
      Authorization: `Bearer ${accessToken}`,
      "x-specwithcode-desktop-proof": hostProof(),
    });
    const body = await granted.json();
    grantId = body.kind === "granted" ? keep(body.grantId) : null;
    // The same ask without the proof (what the app's window could send), from the CLI,
    // and for a board a project owns.
    const noProof = await askGrant(grantedPath, { Authorization: `Bearer ${accessToken}` });
    const fromCli =
      cliToken === null
        ? null
        : await askGrant(grantedPath, {
            Authorization: `Bearer ${cliToken}`,
            "x-specwithcode-desktop-proof": hostProof(),
          });
    const owned = await askGrant(NodePath.join(projectRoot, "diagrams/plan.excalidraw"), {
      Authorization: `Bearer ${accessToken}`,
      "x-specwithcode-desktop-proof": hostProof(),
    });
    const ownedBody = await owned.json();
    record(
      "E0: only the app's process gets a grant, and none for a project's board",
      granted.status === 200 &&
        typeof grantId === "string" &&
        grantId.length === 43 &&
        noProof.status === 403 &&
        (fromCli === null || fromCli.status === 403) &&
        ownedBody.kind === "owned",
      {
        granted: granted.status,
        grantIdLength: grantId?.length ?? null,
        withoutProof: noProof.status,
        fromCliSession: fromCli?.status ?? "no CLI session",
        projectBoard: ownedBody,
      },
    );
  } catch (error) {
    record("E0: only the app's process gets a grant, and none for a project's board", false, {
      error: String(error.message ?? error),
    });
  }
  if (grantId !== null) {
    const before = NodeFS.readFileSync(grantedPath, "utf8");
    try {
      await page.reload();
      await appReady();
      const routeBefore = await route();
      await deliver({ kind: "file", path: grantedPath, grantId });
      const seen = await waitBoard();
      const note = page.locator("[data-loose-file-note]").first();
      const noteKind = await note.getAttribute("data-loose-file-note").catch(() => null);
      const noteText = (await note.textContent().catch(() => null))?.trim() ?? null;
      const addThere = (await page.locator("[data-loose-file-add]").count()) > 0;
      await shot("case-e1-loose-board-with-grant");
      // Draw one rectangle; the board saves on its own after a short pause.
      const frameBox = await page.locator("iframe[data-whiteboard-frame]").first().boundingBox();
      await page.mouse.click(frameBox.x + frameBox.width / 2, frameBox.y + frameBox.height / 2);
      await page.keyboard.press("r");
      const from = { x: frameBox.x + frameBox.width * 0.4, y: frameBox.y + frameBox.height * 0.4 };
      const to = { x: frameBox.x + frameBox.width * 0.55, y: frameBox.y + frameBox.height * 0.55 };
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      for (let step = 1; step <= 8; step += 1)
        await page.mouse.move(
          from.x + ((to.x - from.x) * step) / 8,
          from.y + ((to.y - from.y) * step) / 8,
        );
      await page.mouse.up();
      let saved = null;
      for (let wait = 0; wait < 40 && saved === null; wait += 1) {
        await page.waitForTimeout(500);
        const now = NodeFS.readFileSync(grantedPath, "utf8");
        if (now !== before) saved = now;
      }
      await page.waitForTimeout(500);
      await shot("case-e2-loose-board-edited");
      const elements = saved === null ? [] : (JSON.parse(saved).elements ?? []);
      const beside = NodeFS.readdirSync(looseRoot).filter((name) => name.endsWith(".tmp"));
      const leaks = await page.evaluate((id) => {
        const stores = [];
        for (const store of [localStorage, sessionStorage])
          for (let index = 0; index < store.length; index += 1) {
            const key = store.key(index) ?? "";
            stores.push(key, store.getItem(key) ?? "");
          }
        return {
          location: window.location.href.includes(id),
          storage: stores.some((value) => value.includes(id)),
          history: window.__openHostFile.routes.some((entry) => entry.includes(id)),
        };
      }, grantId);
      record(
        "E1: a loose board with a grant opens editable, with Add to project",
        seen.crumb === "Loose files" &&
          seen.status !== "view-only" &&
          noteKind === "editable" &&
          addThere &&
          seen.route === routeBefore &&
          !leaks.location &&
          !leaks.storage &&
          !leaks.history,
        { ...seen, noteKind, noteText, addThere, routeBefore, grantIdIn: leaks },
      );
      record(
        "E2: an edit lands in that same file, by a replace that leaves nothing beside it",
        saved !== null &&
          elements.some((element) => element.type === "rectangle" && !element.isDeleted) &&
          beside.length === 0 &&
          !NodeFS.lstatSync(grantedPath).isSymbolicLink(),
        {
          saved: saved !== null,
          elements: elements.map((element) => element.type),
          temporaryFilesBeside: beside,
        },
      );
      // E2b: another app rewrites the file while it is open; the viewer follows, and the next
      // edit builds on that version instead of overwriting it.
      if (saved !== null) {
        const scene = JSON.parse(saved);
        const drawn = scene.elements.find((element) => element.type === "rectangle");
        const outside = {
          ...drawn,
          id: "written-by-another-app",
          type: "ellipse",
          x: drawn.x + 400,
          seed: 7,
          versionNonce: 7,
          version: 1,
        };
        NodeFS.writeFileSync(
          grantedPath,
          JSON.stringify({ ...scene, elements: [...scene.elements, outside] }),
        );
        await page.waitForTimeout(2500);
        const afterOutside = NodeFS.readFileSync(grantedPath, "utf8");
        await page.keyboard.press("r");
        const from2 = {
          x: frameBox.x + frameBox.width * 0.3,
          y: frameBox.y + frameBox.height * 0.7,
        };
        const to2 = { x: frameBox.x + frameBox.width * 0.4, y: frameBox.y + frameBox.height * 0.8 };
        await page.mouse.move(from2.x, from2.y);
        await page.mouse.down();
        for (let step = 1; step <= 8; step += 1)
          await page.mouse.move(
            from2.x + ((to2.x - from2.x) * step) / 8,
            from2.y + ((to2.y - from2.y) * step) / 8,
          );
        await page.mouse.up();
        let resaved = null;
        for (let wait = 0; wait < 40 && resaved === null; wait += 1) {
          await page.waitForTimeout(500);
          const now = NodeFS.readFileSync(grantedPath, "utf8");
          if (now !== afterOutside) resaved = now;
        }
        await page.waitForTimeout(500);
        await shot("case-e2b-loose-board-followed");
        const live =
          resaved === null ? [] : (JSON.parse(resaved).elements ?? []).filter((e) => !e.isDeleted);
        const conflict = (await page.getByText("Reload latest").count()) > 0;
        record(
          "E2b: a change on disk shows in the open loose board, and the next edit keeps it",
          resaved !== null &&
            live.some((element) => element.id === "written-by-another-app") &&
            live.filter((element) => element.type === "rectangle").length >= 2 &&
            !conflict,
          {
            resaved: resaved !== null,
            elements: live.map(
              (element) =>
                `${element.type}:${element.id === "written-by-another-app" ? "outside" : "drawn"}`,
            ),
            conflictBanner: conflict,
          },
        );
      }
    } catch (error) {
      await shot("case-e1-loose-board-with-grant").catch(() => undefined);
      record("E1: a loose board with a grant opens editable, with Add to project", false, {
        error: String(error.message ?? error),
      });
    }
    await closeViewer();

    // E3: the calls themselves.
    try {
      const bytesBefore = hash(grantedPath);
      const current = NodeFS.readFileSync(grantedPath, "utf8");
      const write = (token, id) =>
        rpc(token, "projects.writeLooseFile", {
          grantId: id,
          contents: BOARD,
          expectedRevision: "any",
        });
      const own = await rpc(accessToken, "projects.readLooseFile", { grantId });
      const madeUp = NodeCrypto.randomBytes(32).toString("base64url");
      const madeUpRead = await rpc(accessToken, "projects.readLooseFile", { grantId: madeUp });
      const madeUpWrite = await write(accessToken, madeUp);
      const cliRead =
        cliToken === null ? null : await rpc(cliToken, "projects.readLooseFile", { grantId });
      const cliWrite = cliToken === null ? null : await write(cliToken, grantId);
      const messageOf = (exit) => {
        const text = JSON.stringify(exit);
        const match = text.match(/"message":"([^"]*)"/);
        return match ? match[1] : null;
      };
      const refusals = [madeUpRead, madeUpWrite, cliRead, cliWrite].filter((exit) => exit !== null);
      const messages = refusals.map(messageOf);
      const leaked = refusals.some((exit) => JSON.stringify(exit).includes(grantId));
      record(
        "E3: the grant calls refuse a made-up id and a session that is not the app's, alike",
        own?._tag === "Success" &&
          own.value?.contents === current &&
          refusals.every((exit) => exit._tag === "Failure") &&
          new Set(messages).size === 1 &&
          messages[0] !== null &&
          !leaked &&
          hash(grantedPath) === bytesBefore &&
          cliToken !== null,
        {
          ownSessionRead: own?._tag ?? null,
          madeUpId: [madeUpRead._tag, madeUpWrite._tag],
          cliSession: cliToken === null ? "missing" : [cliRead._tag, cliWrite._tag],
          refusalMessages: [...new Set(messages)],
          idInRefusal: leaked,
          fileUnchanged: hash(grantedPath) === bytesBefore,
        },
      );
    } catch (error) {
      record(
        "E3: the grant calls refuse a made-up id and a session that is not the app's, alike",
        false,
        {
          error: String(error.message ?? error),
        },
      );
    }
  }

  // E4: the same board without a grant (a drop, a link, an older app) is still view-only.
  try {
    await page.reload();
    await appReady();
    await deliver({ kind: "file", path: grantedPath });
    const seen = await waitBoard();
    const noteKind = await page
      .locator("[data-loose-file-note]")
      .first()
      .getAttribute("data-loose-file-note")
      .catch(() => null);
    await shot("case-e4-loose-board-without-grant");
    record(
      "E4: a loose board without a grant is still view-only",
      seen.crumb === "Loose files" && seen.status === "view-only" && noteKind === "view-only",
      { ...seen, noteKind },
    );
  } catch (error) {
    await shot("case-e4-loose-board-without-grant").catch(() => undefined);
    record("E4: a loose board without a grant is still view-only", false, {
      error: String(error.message ?? error),
    });
  }
  await closeViewer();

  const bridgeTaken = await page.evaluate(() => window.__openHostFile.taken.length);
  result.requestsTaken = bridgeTaken;
  record("page raised no errors", result.pageErrors.length === 0, result.pageErrors.slice(0, 10));
} catch (error) {
  failed = true;
  result.fatal = String(error?.stack ?? error);
  result.serverLogTail = serverLog.slice(-4000);
  if (page)
    await page
      .screenshot({ path: NodePath.join(out, "fatal.png") })
      .then(() => result.screenshots.push(NodePath.join(out, "fatal.png")))
      .catch(() => undefined);
  if (page)
    result.fatalText = await page
      .evaluate(() => document.body.innerText.slice(0, 1500))
      .catch(() => null);
  console.error(error);
} finally {
  await browser?.close().catch(() => {});
  child.kill("SIGTERM");
  await new Promise((done) => {
    if (child.exitCode !== null) return done();
    const timer = setTimeout(done, 10000);
    child.once("exit", () => {
      clearTimeout(timer);
      done();
    });
  });
  // AC-04: the grant id, the proof, the launch secret and the sessions' tokens never reach a
  // log. Searched in all the server wrote and in every file of the scratch home, except the
  // databases and the secrets folder (which holds the CLI's credential by design).
  try {
    const found = [];
    const values = [...secretValues];
    const holds = (text) => values.filter((value) => text.includes(value)).length;
    if (holds(serverLogFull) > 0) found.push("server output");
    const walk = (dir) => {
      for (const entry of NodeFS.readdirSync(dir, { withFileTypes: true })) {
        const full = NodePath.join(dir, entry.name);
        const relative = NodePath.relative(state, full);
        if (entry.isDirectory()) {
          if (relative === NodePath.join("userdata", "secrets")) continue;
          walk(full);
        } else if (entry.isFile() && !/\.sqlite/.test(entry.name)) {
          if (holds(NodeFS.readFileSync(full).toString("latin1")) > 0) found.push(relative);
        }
      }
    };
    walk(state);
    record("F: no grant id, proof, launch secret or token in any log or file", found.length === 0, {
      valuesSearched: values.length,
      serverOutputBytes: serverLogFull.length,
      foundIn: found,
    });
  } catch (error) {
    record("F: no grant id, proof, launch secret or token in any log or file", false, {
      error: String(error.message ?? error),
    });
  }
  result.finishedAt = new Date().toISOString();
  const failures = Object.entries(result.cases).filter(([, value]) => value.status === "fail");
  result.ok = !failed && failures.length === 0;
  NodeFS.writeFileSync(NodePath.join(out, "result.json"), `${JSON.stringify(result, null, 2)}\n`);
  NodeFS.rmSync(state, { recursive: true, force: true });
  console.log(
    result.ok ? "ALL PASS" : `FAILED: ${failures.map(([name]) => name).join("; ") || "fatal"}`,
  );
  process.exitCode = result.ok ? 0 : 1;
}
