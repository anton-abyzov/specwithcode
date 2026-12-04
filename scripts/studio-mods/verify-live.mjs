// Headless end-to-end check of a mod made from chat: proposed by an agent,
// approved by a person on its card, running in the open window with no
// reload, and paused by an edit.
//
//   node scripts/studio-mods/verify-live.mjs /absolute/owned/report-dir
//   node scripts/studio-mods/verify-live.mjs --fake-agent   (what the server runs)
//
// Builds nothing: build the web app and `node apps/server/scripts/cli.ts build`
// first. It starts the built server in a new temporary home whose only agent
// is a scripted stand-in (this file with --fake-agent), so nothing reaches a
// model, the network, a live store or a credential folder. In one thread, in
// one window that loads once:
//
//   1. the agent calls the real `mod_propose` twice in one turn. The first
//      card is closed, one card waits, and it shows the second proposal's
//      source; the composer offers no Approve of its own;
//   2. the module is edited on disk: the waiting card says the contents
//      changed and Approve is off. The proposed bytes are put back and it is
//      offered again;
//   3. a session that is not a person's (the startup link) is told where to
//      approve and has no working Approve (`verify.mjs` proves the server's
//      own refusal of that session's call);
//   4. the person presses Approve on the card. The mod's toast shows it
//      running and its pane opens as a tab beside the thread:
//      `approveToRunningMs`, target 2,000;
//   5. the module is edited again: the card says "Changed, paused" and the
//      mod's frame is gone: `editToPausedMs`, target 5,000.
//
// The timings land in receipt.json.
import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";
import * as NodeURL from "node:url";

const SCRIPT = NodeURL.fileURLToPath(import.meta.url);
const root = NodePath.resolve(NodePath.dirname(SCRIPT), "../..");

const RUNNING_TARGET_MS = 2000;
const PAUSED_TARGET_MS = 5000;
const MOD = "usage-pane";
/** What the person types; the stand-in agent proposes one mod per mark it finds. */
const ASK = "Make me a usage pane.";
const PROPOSE = /\bPROPOSE:(\w+)/g;

const manifest = {
  name: MOD,
  version: "0.1.0",
  description: "Says when it runs and opens one pane",
  main: "./register.js",
};
const moduleSource = (mark) => `export function register(on) {
  on("app.start", ($, e, next) => {
    $.ui.toast("${MOD} runs ${mark}");
    $.ui.open({ id: "usage", title: "Usage" });
    return next(e);
  });
  on("ui.render", { component: "Pane", requestId: "usage" }, () =>
    h("Text", { tone: "strong" }, "Usage pane ${mark}"),
  );
}
`;

// ── The stand-in agent: ACP over stdio, and the app's own tools over HTTP ─────

/** One call of an app tool, the way an agent's MCP client makes it. */
async function callAppTool(server, name, args) {
  const env = Object.fromEntries((server.env ?? []).map((entry) => [entry.name, entry.value]));
  const headers = Object.fromEntries(
    (server.headers ?? []).map((entry) => [entry.name, entry.value]),
  );
  const url = server.url ?? env.STUDIO_ACP_MCP_ENDPOINT;
  const authorization = headers.Authorization ?? env.STUDIO_ACP_MCP_AUTHORIZATION;
  if (!url || !authorization) {
    throw new Error(
      `no app tool server in the session: ${JSON.stringify(Object.keys(server ?? {}))}`,
    );
  }
  let sessionId;
  let protocolVersion;
  const post = async (body) => {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization,
        ...(sessionId ? { "mcp-session-id": sessionId } : {}),
        ...(protocolVersion ? { "mcp-protocol-version": protocolVersion } : {}),
      },
      body: JSON.stringify({ jsonrpc: "2.0", ...body }),
    });
    sessionId = response.headers.get("mcp-session-id") ?? sessionId;
    const text = await response.text();
    if (!response.ok)
      throw new Error(`app tools answered ${response.status}: ${text.slice(0, 200)}`);
    if (body.id === undefined) return null;
    const payloads = (response.headers.get("content-type") ?? "").includes("text/event-stream")
      ? text
          .split(/\r?\n\r?\n/u)
          .flatMap((block) =>
            block
              .split(/\r?\n/u)
              .filter((entry) => entry.startsWith("data:"))
              .map((entry) => entry.slice(5).trim()),
          )
          .filter((entry) => entry.length > 0)
          .map((entry) => JSON.parse(entry))
      : [JSON.parse(text)];
    const answer = payloads.flat().find((payload) => payload?.id === body.id);
    protocolVersion = answer?.result?.protocolVersion ?? protocolVersion;
    return answer ?? null;
  };
  await post({
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "mods-live-e2e", version: "0.0.0" },
    },
  });
  await post({ method: "notifications/initialized" });
  const answer = await post({ id: 2, method: "tools/call", params: { name, arguments: args } });
  const result = answer?.result ?? answer;
  const text = (result?.content ?? []).map((part) => part.text ?? "").join("");
  return result?.structuredContent ?? (text.startsWith("{") ? JSON.parse(text) : { text });
}

function fakeAgent() {
  const send = (message) =>
    process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  const models = {
    availableModels: [{ modelId: "default", name: "Default" }],
    currentModelId: "default",
  };
  const servers = new Map();
  const toolLog = process.env.MODS_LIVE_E2E_TOOL_LOG;
  let sessions = 0;
  NodeReadline.createInterface({ input: process.stdin }).on("line", async (line) => {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    const { id, method, params = {} } = message;
    if (method === undefined) return;
    if (method === "initialize")
      return send({
        id,
        result: {
          protocolVersion: 1,
          agentCapabilities: {
            loadSession: false,
            promptCapabilities: {},
            mcpCapabilities: { http: true, sse: false },
          },
          authMethods: [],
          agentInfo: { name: "mods-live-e2e", version: "0.0.0" },
        },
      });
    if (method === "session/new") {
      const sessionId = `mods-live-${process.pid}-${++sessions}`;
      servers.set(
        sessionId,
        (params.mcpServers ?? []).find((server) => server.name === "studio-code"),
      );
      return send({ id, result: { sessionId, models } });
    }
    if (method.startsWith("session/set_") || method === "authenticate")
      return send({ id, result: {} });
    if (method === "session/prompt") {
      const text = (params.prompt ?? []).map((part) => part.text ?? "").join(" ");
      const replies = [];
      for (const [, mark] of text.matchAll(PROPOSE)) {
        let outcome;
        try {
          outcome = await callAppTool(servers.get(params.sessionId), "mod_propose", {
            name: MOD,
            manifest,
            source: moduleSource(mark),
            scope: "machine",
          });
        } catch (error) {
          outcome = { status: "failed", error: String(error?.message ?? error) };
        }
        if (toolLog) NodeFS.appendFileSync(toolLog, `${JSON.stringify({ mark, outcome })}\n`);
        replies.push(`Proposed ${mark}: ${outcome.status}.`);
      }
      send({
        method: "session/update",
        params: {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: replies.join(" ") || "Nothing to do." },
          },
        },
      });
      return send({ id, result: { stopReason: "end_turn" } });
    }
    if (method === "session/cancel") return;
    if (id !== undefined)
      send({ id, error: { code: -32601, message: `Method not found: ${method}` } });
  });
  process.stdin.on("end", () => process.exit(0));
}

// ── The run ──────────────────────────────────────────────────────────────────

const freePort = () =>
  new Promise((done, reject) => {
    const socket = NodeNet.createServer();
    socket.on("error", reject);
    socket.listen(0, "127.0.0.1", () => {
      const { port } = socket.address();
      socket.close(() => done(port));
    });
  });
const delay = (ms) => new Promise((done) => setTimeout(done, ms));

async function until(what, read, timeoutMs = 60_000) {
  const end = Date.now() + timeoutMs;
  let last;
  while (Date.now() < end) {
    last = await read();
    if (last.ok) return last.value;
    await delay(250);
  }
  throw new Error(
    `${what}: not reached in ${timeoutMs} ms (${JSON.stringify(last?.seen ?? null).slice(0, 600)})`,
  );
}

/** One RPC over the app's WebSocket, with a ticket from a signed-in session. */
async function rpc(session, tag, payload = {}) {
  const ticket = await fetch(`${session.origin}/api/auth/websocket-ticket`, {
    method: "POST",
    headers: { Origin: session.origin, Cookie: session.cookie },
  });
  NodeAssert.equal(ticket.status, 200, "ticket exchange failed");
  const url = new URL(session.origin);
  url.protocol = "ws:";
  url.pathname = "/ws";
  url.searchParams.set("wsTicket", (await ticket.json()).ticket);
  url.searchParams.set("orchestrationProtocol", "2");
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const timer = setTimeout(() => {
      ws.close();
      reject(new Error(`${tag}: timed out`));
    }, 30_000);
    ws.addEventListener("open", () =>
      ws.send(JSON.stringify({ _tag: "Request", id: "1", tag, payload, headers: [] })),
    );
    ws.addEventListener("error", () => reject(new Error(`${tag}: transport failed`)));
    ws.addEventListener("message", (event) => {
      for (const item of [JSON.parse(event.data)].flat()) {
        if (item._tag !== "Exit" || String(item.requestId) !== "1") continue;
        clearTimeout(timer);
        ws.close();
        if (item.exit?._tag === "Success") resolve(item.exit.value);
        else reject(new Error(`${tag} failed: ${JSON.stringify(item.exit).slice(0, 400)}`));
      }
    });
  });
}

async function run(out) {
  NodeAssert.ok(process.versions.node.startsWith("22."));
  process.env.PWDEBUG = "0";
  process.env.PLAYWRIGHT_HTML_OPEN = "never";
  NodeFS.mkdirSync(out, { recursive: true });

  const home = NodeFS.mkdtempSync(
    NodePath.join(NodeFS.realpathSync(NodeOS.tmpdir()), "studio-mods-live-"),
  );
  const state = NodePath.join(home, "state");
  const modsDir = NodePath.join(state, "userdata/mods");
  for (const dir of [modsDir, NodePath.join(home, "tmp"), NodePath.join(home, "Projects")])
    NodeFS.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const toolLog = NodePath.join(home, "tool-calls.jsonl");
  const fixture = { instanceId: "fixture", model: "default" };
  const natives = ["codex", "claudeAgent", "cursor", "grok", "pi", "opencode", "antigravity"];
  NodeFS.writeFileSync(
    NodePath.join(state, "userdata/settings.json"),
    JSON.stringify({
      defaultModelSelection: fixture,
      textGenerationModelSelection: fixture,
      providers: Object.fromEntries(natives.map((driver) => [driver, { enabled: false }])),
      providerInstances: {
        ...Object.fromEntries(
          natives.map((driver) => [driver, { driver, enabled: false, config: {} }]),
        ),
        fixture: {
          driver: "acpRegistry",
          enabled: true,
          displayName: "Mods live e2e",
          config: {
            source: "local",
            commandPath: process.execPath,
            commandArgs: [SCRIPT, "--fake-agent"],
            customModels: ["default"],
          },
        },
      },
    }),
    { mode: 0o600 },
  );

  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const serverEnv = {
    HOME: home,
    USER: "mods-live-e2e",
    LOGNAME: "mods-live-e2e",
    TMPDIR: NodePath.join(home, "tmp"),
    PATH: [NodePath.dirname(process.execPath), "/usr/bin", "/bin"].join(NodePath.delimiter),
    CODEX_HOME: NodePath.join(home, "codex"),
    CLAUDE_CONFIG_DIR: NodePath.join(home, "claude"),
    XDG_CONFIG_HOME: NodePath.join(home, "config"),
    XDG_CACHE_HOME: NodePath.join(home, "cache"),
    LANG: "en_US.UTF-8",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Mods live e2e",
    GIT_AUTHOR_EMAIL: "e2e@example.invalid",
    GIT_COMMITTER_NAME: "Mods live e2e",
    GIT_COMMITTER_EMAIL: "e2e@example.invalid",
    STUDIO_DISABLE_AUTO_UPDATE: "true",
    MODS_LIVE_E2E_TOOL_LOG: toolLog,
  };
  const bin = NodePath.join(root, "apps/server/dist/bin.mjs");
  const child = NodeChildProcess.spawn(
    process.execPath,
    [
      bin,
      "serve",
      "--host",
      "127.0.0.1",
      "--port",
      String(port),
      "--base-dir",
      state,
      "--no-browser",
    ],
    { cwd: state, env: serverEnv, stdio: ["ignore", "pipe", "pipe"] },
  );

  const receipt = {
    headless: true,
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
  let log = "";
  try {
    const startupLink = await new Promise((done, reject) => {
      const timer = setTimeout(() => reject(new Error("Private server did not start")), 60000);
      const observe = (chunk) => {
        log += chunk;
        const match = log.match(/(?:^|\n)Token: ([^\s]+)/);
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
    const pairedCode = () =>
      JSON.parse(
        NodeChildProcess.execFileSync(
          process.execPath,
          [bin, "auth", "pairing", "create", "--base-dir", state, "--json"],
          { cwd: state, env: serverEnv, encoding: "utf8" },
        ),
      ).credential;

    // The person's typing: the same RPCs the composer sends, from a paired session.
    const signIn = await fetch(`${origin}/api/auth/browser-session`, {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({ credential: pairedCode() }),
    });
    NodeAssert.equal(signIn.status, 200, "sign-in failed");
    const session = {
      origin,
      cookie: signIn.headers
        .getSetCookie()
        .map((value) => value.split(";")[0])
        .join("; "),
    };
    const config = await until("the stand-in agent is ready", async () => {
      const value = await rpc(session, "server.getConfig");
      const provider = value.providers.find((entry) => entry.instanceId === "fixture");
      return { ok: provider?.status === "ready", value, seen: provider?.status };
    });
    const environmentId = config.environment.environmentId;
    const made = await rpc(session, "projects.createNew", { name: "Mods live" });
    const projectId = made.projectId;
    const threadId = `mods-live-${process.pid}`;
    const send = (text, commandId) =>
      rpc(session, "orchestration.dispatchCommand", {
        type: "message.dispatch",
        commandId,
        threadId,
        messageId: `${commandId}-message`,
        text,
        attachments: [],
        dispatchMode: { type: "start_immediately" },
        createdBy: "user",
        creationSource: "web",
      });
    await rpc(session, "orchestration.dispatchCommand", {
      type: "thread.create",
      commandId: "mods-live-thread",
      threadId,
      projectId,
      title: "Usage pane",
      modelSelection: fixture,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      createdBy: "user",
      creationSource: "web",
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
    const signedIn = async (credential) => {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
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
    const modFrames = (target) => target.locator(`iframe[title="SpecWithCode mod ${MOD}"]`).count();
    const moduleFile = NodePath.join(modsDir, MOD, "register.js");

    page = await signedIn(pairedCode());
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    // The one load of this window. Everything after reaches it live.
    await page.goto(`${origin}/${environmentId}/${threadId}`);
    await page
      .locator("[data-chat-composer-form], form textarea, [contenteditable]")
      .first()
      .waitFor({
        timeout: 45000,
      });
    await page.evaluate(() => {
      window.__modsLiveLoadedOnce = true;
    });

    // 1. The agent proposes twice in one turn.
    // Full access is on, and still only the person can approve.
    await send(`${ASK} PROPOSE:v1 PROPOSE:v2`, "mods-live-ask");
    const calls = await until("the agent called mod_propose twice", async () => {
      const lines = NodeFS.existsSync(toolLog)
        ? NodeFS.readFileSync(toolLog, "utf8")
            .trim()
            .split("\n")
            .map((line) => JSON.parse(line))
        : [];
      return { ok: lines.length === 2, value: lines, seen: lines };
    });
    check(
      "mod_propose answered asked for both proposals, with different hashes",
      calls.every((call) => call.outcome.status === "asked") &&
        calls[0].outcome.sha256 !== calls[1].outcome.sha256,
      calls.map((call) => call.outcome),
    );
    const cards = page.locator("[data-mod-approval-card]");
    const waitingCard = cards.filter({ hasText: "Needs your review" });
    await waitingCard.first().waitFor({ timeout: 30000 });
    await cards.filter({ hasText: "Closed" }).first().waitFor({ timeout: 15000 });
    check(
      "two cards in the thread, one waiting and the first one closed",
      (await cards.count()) === 2 && (await waitingCard.count()) === 1,
    );
    const card = waitingCard.first();
    check(
      "the waiting card names the second proposal's hash",
      (await card.textContent()).includes(calls[1].outcome.sha256),
    );
    const approve = card.getByRole("button", { name: "Approve", exact: true });
    await approve.waitFor();
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll("[data-mod-approval-card] button")].some(
          (button) => button.textContent?.trim() === "Approve" && !button.disabled,
        ),
      undefined,
      { timeout: 15000 },
    );
    check(
      "the card is the only place that offers Approve",
      (await page.getByRole("button", { name: /^(A\.\s*)?Approve$/ }).count()) === 1 &&
        (await page.getByText("A. Approve").count()) === 0,
    );
    await card.getByText(/^Source \(/).click();
    await card.locator("pre").getByText(`${MOD} runs v2`).waitFor({ timeout: 10000 });
    check("the card shows the source it would approve", true);
    check("nothing of a pending mod runs", (await modFrames(page)) === 0);
    await page.screenshot({ path: NodePath.join(out, "live-card-waiting.png") });

    // 2. The files change under the waiting card.
    const proposed = NodeFS.readFileSync(moduleFile, "utf8");
    NodeFS.writeFileSync(moduleFile, moduleSource("tampered"));
    await card.getByText(/files changed after this card was shown/).waitFor({ timeout: 15000 });
    check("an edited mod cannot be approved from its card", await approve.isDisabled());
    check("the card no longer shows source", (await card.locator("pre").count()) === 0);
    await page.screenshot({ path: NodePath.join(out, "live-card-changed.png") });
    NodeFS.writeFileSync(moduleFile, proposed);
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll("[data-mod-approval-card] button")].some(
          (button) => button.textContent?.trim() === "Approve" && !button.disabled,
        ),
      undefined,
      { timeout: 15000 },
    );
    check("the proposed bytes put back are offered again", true);

    // 3. A session that is not a person's cannot approve it.
    const codeWindow = await signedIn(startupLink);
    await codeWindow.goto(origin + "/settings/mods");
    await codeWindow.locator(`#mod-${MOD}`).getByText("Needs review").waitFor({ timeout: 30000 });
    await codeWindow
      .locator(`#mod-${MOD}`)
      .getByRole("button", { name: "Review and approve" })
      .click();
    const refusedDialog = codeWindow.getByRole("alertdialog");
    await refusedDialog.locator("[data-mod-approve-blocked]").waitFor({ timeout: 15000 });
    check(
      "the startup link's window is told where to approve and has no working Approve",
      await refusedDialog.getByRole("button", { name: "Approve", exact: true }).isDisabled(),
    );
    await codeWindow.screenshot({ path: NodePath.join(out, "live-refused.png") });
    const approvalsPath = NodePath.join(state, "userdata/mod-approvals.json");
    check(
      "nothing was approved from the startup link's window",
      !NodeFS.existsSync(approvalsPath) ||
        JSON.parse(NodeFS.readFileSync(approvalsPath, "utf8"))[MOD] === undefined,
    );
    await codeWindow.context().close();
    check(
      "the mod is still pending",
      (await waitingCard.count()) === 1 && (await modFrames(page)) === 0,
    );

    // 4. The person approves on the card; the mod runs in this window.
    const approvedAt = Date.now();
    await approve.click();
    await page.getByText(`${MOD} runs v2`, { exact: true }).first().waitFor({ timeout: 15000 });
    receipt.timings.approveToRunningMs = Date.now() - approvedAt;
    await cards.filter({ hasText: "Running" }).first().waitFor({ timeout: 15000 });
    check("the approved mod runs in the open window", (await modFrames(page)) === 1);
    await page.locator("[data-mod-pane]").getByText("Usage pane v2").waitFor({ timeout: 15000 });
    check("its pane opened as a tab beside the thread", true);
    check(
      "the pane is not also a dialog",
      (await page.getByRole("dialog").filter({ hasText: "Usage pane v2" }).count()) === 0,
    );
    await page.screenshot({ path: NodePath.join(out, "live-running.png") });

    // 5. An edit on disk pauses it.
    const editedAt = Date.now();
    NodeFS.writeFileSync(moduleFile, moduleSource("v3"));
    await cards.filter({ hasText: "Changed, paused" }).first().waitFor({ timeout: 15000 });
    await page.waitForFunction(
      (title) => document.querySelector(`iframe[title="${title}"]`) === null,
      `SpecWithCode mod ${MOD}`,
      { timeout: 15000 },
    );
    receipt.timings.editToPausedMs = Date.now() - editedAt;
    check("the edited mod is paused and its frame is gone", true);
    check("the edited contents never ran", (await page.getByText(`${MOD} runs v3`).count()) === 0);
    check("its pane tab is gone with it", (await page.locator("[data-mod-pane]").count()) === 0);
    await page.screenshot({ path: NodePath.join(out, "live-paused.png") });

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
    receipt.ok = true;
  } catch (error) {
    receipt.ok = false;
    receipt.error = String(error?.message ?? error);
    receipt.serverLogTail = log
      .replace(/Token: \S+/g, "Token: <withheld>")
      .split("\n")
      .slice(-30)
      .join("\n");
    if (NodeFS.existsSync(toolLog)) receipt.toolCalls = NodeFS.readFileSync(toolLog, "utf8");
    await page?.screenshot({ path: NodePath.join(out, "failure.png") }).catch(() => {});
    throw error;
  } finally {
    await browser?.close();
    child.kill("SIGTERM");
    NodeFS.writeFileSync(
      NodePath.join(out, "receipt.json"),
      `${JSON.stringify(receipt, null, 2)}\n`,
    );
    NodeFS.rmSync(home, { recursive: true, force: true });
  }
  console.log(
    `A mod made from chat reaches an open window live: running ${receipt.timings.approveToRunningMs} ms after approval, paused ${receipt.timings.editToPausedMs} ms after an edit; evidence in ${out}`,
  );
}

if (process.argv[2] === "--fake-agent") fakeAgent();
else await run(NodePath.resolve(process.argv[2] ?? ".studio-build-evidence/mods-live"));
