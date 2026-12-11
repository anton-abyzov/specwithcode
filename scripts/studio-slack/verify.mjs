// Headless end-to-end check of Slack (1769) against the built server.
//
// Runs the real server in a new private home with STUDIO_SLACK_API_URL and
// STUDIO_SLACK_AUTHORIZE_URL pointed at a local fake Slack. In headless
// Chromium it opens Settings > Integrations > Slack, saves a Client ID, signs
// in through the fake consent redirect to the real callback route, and turns
// a project on. A model-free stand-in agent (slack-agent.mjs) then calls the
// Slack tools from a thread of that project: search, read a channel and a
// thread, propose a message, and try to approve its own card. The person
// presses Send on the card in the thread page, the agent sends once, a second
// send is refused. Then a pasted sign-in, Disconnect (which drops pending send
// copies) and Remove. No token or code may appear in a status answer, a page,
// the agent's results or the server log.
// No real Slack workspace, provider turn or personal browser is involved.
//
// Usage: node scripts/studio-slack/verify.mjs /absolute/report-dir
import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeModule from "node:module";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { stopServer } from "../studio-chaos/lib/scratch-server.mjs";

process.env.PWDEBUG = "0";
process.env.PLAYWRIGHT_HTML_OPEN = "never";
const here = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const root = NodePath.resolve(here, "../..");
const SUPERVISOR = NodePath.join(root, "scripts/studio-chaos/lib/group-supervisor.mjs");
const AGENT = NodePath.join(here, "slack-agent.mjs");
const out = NodePath.resolve(process.argv[2] ?? ".studio-build-evidence/slack");
NodeFS.mkdirSync(out, { recursive: true });
const state = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "studio-slack-"));

const CLIENT_ID = "1234567890123.9876543210987";
const TEAM = {
  id: "T0VERIFY",
  name: "Verify Workspace",
  url: "https://verify-workspace.slack.com/",
};
const ME = { id: "U0DANA", handle: "dana", name: "Dana Verify" };
const SCOPES = [
  "search:read",
  "channels:history",
  "groups:history",
  "channels:read",
  "groups:read",
  "users:read",
  "chat:write",
];
const THREAD_TS = "1765400100.000100";
const SEND_TEXT = "Thanks Alex, the launch notes look good. I will review the timeline today.";
const LATER_TEXT = "One more note for the launch thread.";
const INSTANCE = "slackverify";
const MODEL = "slack-verify";
const NATIVES = [
  "codex",
  "claudeAgent",
  "claude-agent",
  "cursor",
  "grok",
  "pi",
  "opencode",
  "opencode2",
  "antigravity",
];

const freePort = () =>
  new Promise((done, reject) => {
    const socket = NodeNet.createServer();
    socket.on("error", reject);
    socket.listen(0, "127.0.0.1", () => {
      const port = socket.address().port;
      socket.close(() => done(port));
    });
  });
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
async function until(read, timeoutMs, label, everyMs = 300) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const value = await read();
    if (value) return value;
    await sleep(everyMs);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

// --- The fake Slack ---------------------------------------------------------
// The consent page approves at once and redirects back with a code. The Web API
// checks every call's token; oauth.v2.access refuses a client secret, checks
// PKCE and the redirect, and issues a token that is already due for rotation,
// so the first tool call refreshes it.
const slack = {
  authorizations: [],
  exchanges: [],
  refreshes: [],
  violations: [],
  calls: [],
  posted: [],
  revoked: [],
  issued: [],
  live: new Set(),
  refresh: null,
};
const codes = new Map();
const USERS = {
  U0DANA: { id: "U0DANA", name: ME.handle, profile: { display_name: ME.name } },
  U0ALEX: { id: "U0ALEX", name: "alex", profile: { display_name: "Alex Rivera" } },
  U0SAM: { id: "U0SAM", name: "sam", profile: { real_name: "Sam Chen" } },
};
const CHANNELS = {
  C0GENERAL: { id: "C0GENERAL", name: "general", is_private: false },
  G0LAUNCH: { id: "G0LAUNCH", name: "launch-private", is_private: true },
  D0DIRECT: { id: "D0DIRECT", is_im: true },
};
const permalink = (channel, ts) => `${TEAM.url}archives/${channel}/p${ts.replace(".", "")}`;
const HISTORY = [
  { ts: "1765400300.000300", user: "U0SAM", text: "Timeline doc is pinned." },
  {
    ts: THREAD_TS,
    user: "U0ALEX",
    text: "Launch notes draft is ready, <@U0DANA> can you look?",
    thread_ts: THREAD_TS,
    reply_count: 2,
  },
];
const REPLIES = [
  HISTORY[1],
  { ts: "1765400150.000150", user: "U0SAM", text: "Added the press list.", thread_ts: THREAD_TS },
  { ts: "1765400200.000200", user: "U0ALEX", text: "Thanks Sam.", thread_ts: THREAD_TS },
];
let tokenCount = 0;
const issueTokens = () => {
  tokenCount++;
  const access = `xoxe.xoxp-1-verify${tokenCount}-access-${NodeCrypto.randomBytes(6).toString("hex")}`;
  const refresh = `xoxe-1-verify${tokenCount}-refresh-${NodeCrypto.randomBytes(6).toString("hex")}`;
  slack.issued.push(access, refresh);
  slack.live.add(access);
  slack.refresh = refresh;
  // The first token is due for rotation at once (Persi refreshes within a minute of expiry).
  return { access, refresh, expiresIn: tokenCount === 1 ? 30 : 43200 };
};

const slackPort = await freePort();
const fakeSlack = NodeHttp.createServer((request, response) => {
  let body = "";
  request.on("data", (chunk) => (body += chunk));
  request.on("end", () => {
    const url = new URL(request.url ?? "/", `http://127.0.0.1:${slackPort}`);
    const json = (value) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify(value));
    };
    if (url.pathname === "/oauth/v2/authorize") {
      const params = Object.fromEntries(url.searchParams);
      slack.authorizations.push({ ...params, scopePresent: url.searchParams.has("scope") });
      const code = `verify-code-${slack.authorizations.length}-${NodeCrypto.randomBytes(4).toString("hex")}`;
      codes.set(code, {
        challenge: params.code_challenge,
        redirectUri: params.redirect_uri,
        clientId: params.client_id,
      });
      const back = new URL(params.redirect_uri);
      back.searchParams.set("code", code);
      back.searchParams.set("state", params.state);
      response.writeHead(302, { location: back.toString() });
      response.end();
      return;
    }
    const method = url.pathname.replace(/^\/api\//u, "");
    const form = Object.fromEntries(new URLSearchParams(body));
    if (method === "oauth.v2.access") {
      if (form.client_secret !== undefined || request.headers.authorization !== undefined) {
        slack.violations.push(
          "oauth.v2.access was sent a client secret or an Authorization header",
        );
        return json({ ok: false, error: "invalid_client" });
      }
      if (form.client_id !== CLIENT_ID) return json({ ok: false, error: "invalid_client_id" });
      if (form.grant_type === "refresh_token") {
        if (form.refresh_token !== slack.refresh) {
          slack.violations.push("a refresh used a spent or unknown refresh token");
          return json({ ok: false, error: "invalid_refresh_token" });
        }
        const tokens = issueTokens();
        slack.refreshes.push({ at: Date.now() });
        return json({
          ok: true,
          access_token: tokens.access,
          refresh_token: tokens.refresh,
          expires_in: tokens.expiresIn,
          token_type: "user",
          scope: SCOPES.join(","),
          team: { id: TEAM.id, name: TEAM.name },
        });
      }
      const issued = codes.get(form.code);
      const pkce = NodeCrypto.createHash("sha256")
        .update(form.code_verifier ?? "")
        .digest("base64url");
      if (!issued || issued.challenge !== pkce || issued.redirectUri !== form.redirect_uri) {
        slack.violations.push("oauth.v2.access was sent a bad code, verifier or redirect");
        return json({ ok: false, error: "invalid_code" });
      }
      codes.delete(form.code);
      const tokens = issueTokens();
      slack.exchanges.push({ redirectUri: form.redirect_uri });
      return json({
        ok: true,
        app_id: "A0VERIFY",
        scope: "",
        team: { id: TEAM.id, name: TEAM.name },
        enterprise: null,
        is_enterprise_install: false,
        authed_user: {
          id: ME.id,
          scope: SCOPES.join(","),
          access_token: tokens.access,
          token_type: "user",
          refresh_token: tokens.refresh,
          expires_in: tokens.expiresIn,
        },
      });
    }
    const bearer = (request.headers.authorization ?? "").replace(/^Bearer /u, "");
    slack.calls.push({ method, token: bearer });
    if (!slack.live.has(bearer)) return json({ ok: false, error: "invalid_auth" });
    switch (method) {
      case "auth.test":
        return json({
          ok: true,
          url: TEAM.url,
          team: TEAM.name,
          user: ME.handle,
          team_id: TEAM.id,
          user_id: ME.id,
        });
      case "auth.revoke":
        slack.revoked.push(bearer);
        slack.live.delete(bearer);
        return json({ ok: true, revoked: true });
      case "search.messages":
        return json({
          ok: true,
          messages: {
            total: 2,
            matches: [
              {
                ...HISTORY[1],
                channel: CHANNELS.C0GENERAL,
                permalink: permalink("C0GENERAL", THREAD_TS),
              },
              // A direct message match: Persi has no DM access and must drop it.
              {
                ts: "1765400400.000400",
                user: "U0ALEX",
                text: "Private launch question",
                channel: { id: "D0DIRECT", name: "U0DANA", is_im: true },
                permalink: permalink("D0DIRECT", "1765400400.000400"),
              },
            ],
          },
        });
      case "conversations.list":
        return json({
          ok: true,
          channels: Object.values(CHANNELS).filter((channel) => !channel.is_im),
          response_metadata: { next_cursor: "" },
        });
      case "conversations.info": {
        const channel = CHANNELS[form.channel];
        return channel
          ? json({ ok: true, channel })
          : json({ ok: false, error: "channel_not_found" });
      }
      case "conversations.history":
        return form.channel === "C0GENERAL"
          ? json({ ok: true, messages: HISTORY, has_more: false })
          : json({ ok: false, error: "channel_not_found" });
      case "conversations.replies":
        return form.channel === "C0GENERAL" && form.ts === THREAD_TS
          ? json({ ok: true, messages: REPLIES, has_more: false })
          : json({ ok: false, error: "thread_not_found" });
      case "users.info": {
        const user = USERS[form.user];
        return user ? json({ ok: true, user }) : json({ ok: false, error: "user_not_found" });
      }
      case "chat.postMessage": {
        const ts = `17654010${String(slack.posted.length).padStart(2, "0")}.000900`;
        slack.posted.push({ channel: form.channel, text: form.text, threadTs: form.thread_ts, ts });
        return json({ ok: true, channel: form.channel, ts });
      }
      case "chat.getPermalink":
        return json({ ok: true, permalink: permalink(form.channel, form.message_ts) });
      default:
        return json({ ok: false, error: "unknown_method" });
    }
  });
});
await new Promise((done) => fakeSlack.listen(slackPort, "127.0.0.1", done));

// --- The private home ---------------------------------------------------------
const data = NodePath.join(state, "data");
const bin = NodePath.join(state, "bin");
const projectRoot = NodePath.join(state, "launch");
const agentLog = NodePath.join(state, "agent-calls.jsonl");
for (const folder of [
  NodePath.join(data, "userdata"),
  bin,
  projectRoot,
  NodePath.join(state, "tmp"),
])
  NodeFS.mkdirSync(folder, { recursive: true, mode: 0o700 });
// The machine's name and login shell come from stand-ins, so nothing reads the host's profile.
NodeFS.writeFileSync(
  NodePath.join(bin, "scutil"),
  `#!/bin/sh\ncase "$*" in\n  "--get ComputerName"|"--get LocalHostName") echo "Slack verify" ;;\n  *) exec /usr/sbin/scutil "$@" ;;\nesac\n`,
  { mode: 0o755 },
);
NodeFS.writeFileSync(
  NodePath.join(bin, "login-shell"),
  `#!/bin/sh\nexport PATH="${bin}:$PATH"\nshift\nexec /bin/sh -c "$1"\n`,
  { mode: 0o755 },
);
NodeFS.writeFileSync(
  NodePath.join(data, "userdata/settings.json"),
  JSON.stringify({
    providers: Object.fromEntries(NATIVES.map((driver) => [driver, { enabled: false }])),
    providerInstances: {
      ...Object.fromEntries(
        NATIVES.map((driver) => [driver, { driver, enabled: false, config: {} }]),
      ),
      [INSTANCE]: {
        driver: "acpRegistry",
        displayName: "Slack verify agent",
        enabled: true,
        config: {
          source: "local",
          commandPath: process.execPath,
          commandArgs: [AGENT, "--log", agentLog],
          customModels: [MODEL],
        },
      },
    },
    cursorKeychainUsageEnabled: false,
    aideEnabled: true,
  }),
  { mode: 0o600 },
);
NodeFS.writeFileSync(NodePath.join(projectRoot, "README.md"), "Slack verify fixture project.\n");
for (const args of [
  ["init", "-q", "-b", "main"],
  ["add", "README.md"],
  ["commit", "-q", "-m", "Slack verify fixture"],
])
  NodeChildProcess.execFileSync(
    "/usr/bin/git",
    ["-c", "user.name=Verify", "-c", "user.email=verify@example.invalid", ...args],
    {
      cwd: projectRoot,
      stdio: "ignore",
      env: { PATH: "/usr/bin:/bin", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" },
    },
  );

const port = await freePort();
const origin = `http://127.0.0.1:${port}`;
const redirectUri = `http://localhost:${port}/api/slack/oauth/callback`;
const serverEnv = {
  PATH: `${bin}:${NodePath.dirname(process.execPath)}:/usr/bin:/bin:/usr/sbin:/sbin`,
  HOME: state,
  TMPDIR: NodePath.join(state, "tmp"),
  CODEX_HOME: NodePath.join(state, "codex"),
  CLAUDE_CONFIG_DIR: NodePath.join(state, "claude"),
  XDG_CONFIG_HOME: NodePath.join(state, "config"),
  XDG_CACHE_HOME: NodePath.join(state, "cache"),
  LANG: "en_US.UTF-8",
  GIT_CONFIG_NOSYSTEM: "1",
  SHELL: NodePath.join(bin, "login-shell"),
  STUDIO_AUTO_BOOTSTRAP_PROJECT_FROM_CWD: "false",
  STUDIO_DISABLE_AUTO_UPDATE: "true",
  STUDIO_SLACK_API_URL: `http://127.0.0.1:${slackPort}/api`,
  STUDIO_SLACK_AUTHORIZE_URL: `http://127.0.0.1:${slackPort}/oauth/v2/authorize`,
};
const serverBin = NodePath.join(root, "apps/server/dist/bin.mjs");
// Under a supervisor that leads its process group, so the server and its agents end together.
const child = NodeChildProcess.spawn(
  process.execPath,
  [
    SUPERVISOR,
    process.execPath,
    serverBin,
    "serve",
    "--host",
    "127.0.0.1",
    "--port",
    String(port),
    "--base-dir",
    data,
    "--no-browser",
  ],
  {
    cwd: state,
    env: serverEnv,
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
  },
);
let serverLog = "";
child.stdout.on("data", (chunk) => (serverLog += chunk));
child.stderr.on("data", (chunk) => (serverLog += chunk));

const rpc = async (context, tag, payload = {}) => {
  const response = await context.request.post(origin + "/api/auth/websocket-ticket", {
    headers: { Origin: origin },
  });
  NodeAssert.equal(response.status(), 200);
  const { ticket } = await response.json();
  const url = new URL(origin);
  url.protocol = "ws:";
  url.pathname = "/ws";
  url.searchParams.set("wsTicket", ticket);
  url.searchParams.set("orchestrationProtocol", "2");
  return await new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const timer = setTimeout(() => {
      ws.close();
      reject(new Error(`RPC timed out: ${tag}`));
    }, 30000);
    ws.addEventListener("open", () =>
      ws.send(JSON.stringify({ _tag: "Request", id: "1", tag, payload, headers: [] })),
    );
    ws.addEventListener("message", (event) => {
      const items = [JSON.parse(event.data)].flat();
      for (const item of items) {
        if (item._tag !== "Exit" || String(item.requestId) !== "1") continue;
        clearTimeout(timer);
        ws.close();
        if (item.exit?._tag === "Success") resolve(item.exit.value);
        else reject(new Error(`RPC failed: ${tag}: ${JSON.stringify(item.exit).slice(0, 2000)}`));
      }
    });
  });
};

/** Every call the stand-in agent made, in order. */
const agentEntries = () =>
  NodeFS.existsSync(agentLog)
    ? NodeFS.readFileSync(agentLog, "utf8")
        .split("\n")
        .filter((line) => line.trim())
        .map((line) => JSON.parse(line))
    : [];
const answeredTurns = () => agentEntries().filter((entry) => entry.turn === "answered").length;

let browser;
let activePage;
const statuses = [];
const receipt = {
  headless: true,
  realBuiltServer: true,
  fakeSlack: true,
  providerTurns: 0,
  checks: [],
  screenshots: [],
};
try {
  await new Promise((done, reject) => {
    const timer = setTimeout(() => reject(new Error("Private server did not become ready")), 90000);
    const observe = () => {
      const match = serverLog.match(/(?:^|\n)Token: ([^\s]+)/);
      if (match) {
        clearTimeout(timer);
        done();
      }
    };
    child.stdout.on("data", observe);
    child.stderr.on("data", observe);
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Private server exited: ${code}`));
    });
  });
  const { chromium } = NodeModule.createRequire(import.meta.url)(
    NodePath.join(root, "node_modules/.pnpm/playwright-core@1.60.0/node_modules/playwright-core"),
  );
  browser = await chromium.launch({
    headless: true,
    ...(process.env.STUDIO_TEST_CHROMIUM
      ? { executablePath: process.env.STUDIO_TEST_CHROMIUM }
      : {}),
  });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    colorScheme: "light",
    reducedMotion: "reduce",
  });
  await context.addInitScript(() => {
    if (!localStorage.getItem("studio:client-settings:v1"))
      localStorage.setItem(
        "studio:client-settings:v1",
        JSON.stringify({ onboardingCompletedAt: "2026-10-09T00:00:00.000Z" }),
      );
    // Toasts (a provider update notice) can cover the controls; no check here reads them.
    document.addEventListener("DOMContentLoaded", () => {
      const style = document.createElement("style");
      style.textContent = '[data-slot="toast-portal"] { display: none !important; }';
      document.head.append(style);
    });
  });
  // Only a person may answer a send card, and the startup link is not one: the browser signs
  // in as a window paired with this machine by a one-time code.
  const paired = JSON.parse(
    await new Promise((done, reject) =>
      NodeChildProcess.execFile(
        process.execPath,
        [serverBin, "auth", "pairing", "create", "--base-dir", data, "--json"],
        { cwd: state, env: serverEnv, encoding: "utf8" },
        (error, stdout) => (error ? reject(error) : done(stdout)),
      ),
    ),
  );
  const auth = await context.request.post(origin + "/api/auth/browser-session", {
    data: { credential: paired.credential },
    headers: { Origin: origin },
  });
  NodeAssert.equal(auth.status(), 200);
  const slackStatus = async () => {
    const status = await rpc(context, "slack.status");
    statuses.push(JSON.stringify(status));
    return status;
  };

  const config = await rpc(context, "server.getConfig");
  NodeAssert.equal(config.environment.capabilities.slack, true, "the server offers Slack");
  const environmentId = config.environment.environmentId;
  const initial = await slackStatus();
  NodeAssert.equal(initial.connectionState, "not-configured");
  NodeAssert.equal(initial.redirectUrl, redirectUri);
  const manifest = new URL(initial.manifestUrl);
  NodeAssert.equal(manifest.origin + manifest.pathname, "https://api.slack.com/apps");
  NodeAssert.equal(manifest.searchParams.get("new_app"), "1");
  const manifestJson = JSON.parse(manifest.searchParams.get("manifest_json"));
  NodeAssert.deepEqual(manifestJson, {
    display_information: { name: "Persi" },
    oauth_config: {
      redirect_urls: [redirectUri],
      scopes: { user: SCOPES },
      pkce_enabled: true,
    },
    settings: { token_rotation_enabled: false },
  });
  receipt.checks.push({ capability: true, manifest: true, redirectUri });

  // A personal project reads from the start; a regular one starts with no access.
  const personal = await rpc(context, "projects.createNew", { kind: "personal", name: "Errands" });
  const launch = { projectId: NodeCrypto.randomUUID() };
  const created = await context.request.post(origin + "/api/projects/mutate", {
    data: {
      type: "project.create",
      commandId: NodeCrypto.randomUUID(),
      projectId: launch.projectId,
      title: "Launch",
      workspaceRoot: projectRoot,
      origin: "user",
    },
    headers: { Origin: origin },
  });
  NodeAssert.equal(created.status(), 200, await created.text());

  const page = await context.newPage();
  activePage = page;
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addLocatorHandler(
    page.getByRole("button", { name: "Dismiss notification", exact: true }),
    async (dismiss) => {
      for (const button of await dismiss.all()) await button.dispatchEvent("click");
    },
  );
  const shot = async (name, target = page) => {
    const file = NodePath.join(out, name);
    await target.screenshot({ path: file, fullPage: true, animations: "disabled" });
    receipt.screenshots.push(file);
  };

  // Settings > Integrations lists Slack as its own tab.
  await page.goto(origin + "/settings/integrations/slack");
  const setup = page.getByTestId("slack-setup");
  await setup.waitFor({ timeout: 30000 });
  const tab = page.getByRole("tab", { name: "Slack", exact: true });
  const tabLink = page.getByRole("link", { name: "Slack", exact: true });
  NodeAssert.ok(
    (await tab.count()) + (await tabLink.count()) > 0,
    "Integrations shows a Slack tab",
  );
  NodeAssert.equal(await page.locator("[data-slack-step]").count(), 3);
  NodeAssert.equal(
    await page.getByRole("link", { name: "Create your Slack app" }).getAttribute("href"),
    initial.manifestUrl,
  );
  await shot("01-slack-not-connected.png");

  // A malformed Client ID is caught before it reaches the host.
  const idInput = page.getByLabel("Slack app Client ID", { exact: true });
  await idInput.fill("not-a-client");
  await page.getByText("A Client ID is two numbers joined by a dot.").waitFor();
  NodeAssert.equal(
    await setup.getByRole("button", { name: "Save", exact: true }).isDisabled(),
    true,
  );
  await idInput.fill(CLIENT_ID);
  await setup.getByRole("button", { name: "Save", exact: true }).click();
  const connect = page.getByRole("button", { name: "Connect Slack", exact: true });
  await until(async () => await connect.isEnabled(), 15000, "Connect Slack to be enabled");
  NodeAssert.equal((await slackStatus()).clientId, CLIENT_ID);

  // Connect: the tab goes to the fake consent page, which redirects to the real callback route.
  const [consent] = await Promise.all([context.waitForEvent("page"), connect.click()]);
  await consent.getByText("Slack connected", { exact: true }).waitFor({ timeout: 20000 });
  NodeAssert.equal(new URL(consent.url()).host, `localhost:${port}`);
  NodeAssert.equal(new URL(consent.url()).pathname, "/api/slack/oauth/callback");
  const callbackText = await consent.locator("body").innerText();
  NodeAssert.ok(callbackText.includes(TEAM.name), callbackText);
  await shot("02a-slack-callback.png", consent);
  await consent.close();
  const authorization = slack.authorizations[0];
  NodeAssert.equal(authorization.client_id, CLIENT_ID);
  NodeAssert.equal(authorization.scopePresent, true);
  NodeAssert.equal(authorization.scope, "");
  NodeAssert.equal(authorization.user_scope, SCOPES.join(","));
  NodeAssert.equal(authorization.redirect_uri, redirectUri);
  NodeAssert.equal(authorization.code_challenge_method, "S256");
  NodeAssert.ok(authorization.state.length >= 16);
  NodeAssert.equal(slack.exchanges.length, 1);
  receipt.checks.push({
    userScopeOnly: true,
    pkceS256: true,
    noClientSecret: true,
    localhostRedirect: true,
  });

  await page.getByTestId("slack-workspace").waitFor({ timeout: 20000 });
  await page.getByText(TEAM.name, { exact: true }).waitFor({ timeout: 15000 });
  const connected = await until(
    async () => {
      const status = await slackStatus();
      return status.connectionState === "connected" ? status : null;
    },
    15000,
    "the connected status",
  );
  NodeAssert.equal(connected.workspace.teamId, TEAM.id);
  NodeAssert.equal(connected.user.id, ME.id);
  NodeAssert.deepEqual([...connected.grantedScopes].sort(), [...SCOPES].sort());
  NodeAssert.deepEqual(connected.missingScopes, []);
  NodeAssert.equal(connected.storage, "file", "the private home keeps the token out of Keychain");
  NodeAssert.deepEqual(connected.projects, [{ projectId: personal.projectId, services: ["read"] }]);
  NodeAssert.equal(await page.locator('[data-slack-scope][data-granted="true"]').count(), 7);
  receipt.checks.push({
    connected: true,
    workspace: connected.workspace.name,
    user: connected.user.name,
    storage: connected.storage,
    personalProjectReads: true,
  });

  // A forged callback is refused and leaves the sign-in alone.
  const forged = await context.request.get(`${redirectUri}?state=forged&code=verify-code-1`);
  NodeAssert.ok((await forged.text()).includes("did not finish"));
  NodeAssert.equal((await slackStatus()).connectionState, "connected");
  receipt.checks.push({ forgedCallbackRefused: true });

  // --- Agent tools ------------------------------------------------------------
  const ready = async () => {
    const providers = (await rpc(context, "server.getConfig")).providers;
    return providers.find((provider) => provider.instanceId === INSTANCE)?.status === "ready";
  };
  await until(ready, 90000, "the stand-in agent to be ready", 1000);
  await rpc(context, "provider.auth.start", {
    instanceId: INSTANCE,
    methodId: "slack-verify-sign-in",
  });
  await until(
    async () =>
      (await rpc(context, "server.getConfig")).providers.find(
        (provider) => provider.instanceId === INSTANCE,
      )?.auth?.status === "authenticated",
    60000,
    "the stand-in agent's sign-in",
    1000,
  );
  const threadId = `slack-verify-${NodeCrypto.randomUUID()}`;
  await rpc(context, "orchestration.dispatchCommand", {
    commandId: NodeCrypto.randomUUID(),
    type: "thread.create",
    threadId,
    projectId: launch.projectId,
    title: "Launch notes from Slack",
    modelSelection: { instanceId: INSTANCE, model: MODEL },
    // Full access must not let anything approve a Slack send.
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    createdBy: "user",
    creationSource: "web",
  });
  let sent = 0;
  const turn = async (lines) => {
    const before = answeredTurns();
    const mark = agentEntries().length;
    sent++;
    await rpc(context, "orchestration.dispatchCommand", {
      commandId: NodeCrypto.randomUUID(),
      type: "message.dispatch",
      threadId,
      messageId: `slack-verify-msg-${sent}-${NodeCrypto.randomUUID()}`,
      text: lines.join("\n"),
      attachments: [],
      createdBy: "user",
      creationSource: "web",
      dispatchMode: { type: sent === 1 ? "start_immediately" : "queue_after_active" },
    });
    await until(async () => answeredTurns() > before, 90000, `agent turn ${sent}`);
    return agentEntries()
      .slice(mark)
      .filter((entry) => entry.call !== undefined);
  };
  const call = (name, args) => `MCP-CALL ${JSON.stringify({ name, arguments: args })}`;

  // Before the project is switched on, its agents get nothing.
  const [refusedSearch] = await turn([
    "Search Slack.",
    call("studio_slack_search", { query: "launch" }),
  ]);
  NodeAssert.equal(refusedSearch.ok, false, JSON.stringify(refusedSearch));
  receipt.checks.push({ projectOffRefused: refusedSearch.error.slice(0, 160) });

  // Turn the project on in the tab: search and read, then send with approval.
  const projects = page.getByTestId("slack-projects");
  const readSwitch = page.getByRole("switch", { name: "Slack search and read for Launch" });
  const showAutomated = projects.getByRole("button", { name: /^Show automated/u });
  await readSwitch.or(showAutomated).first().waitFor({ timeout: 15000 });
  if (await showAutomated.isVisible()) await showAutomated.click();
  await readSwitch.click();
  await until(
    async () => (await readSwitch.getAttribute("aria-checked")) === "true",
    15000,
    "the read switch",
  );
  const sendSwitch = page.getByRole("switch", { name: "Slack send with approval for Launch" });
  await until(async () => await sendSwitch.isEnabled(), 15000, "the send switch to be enabled");
  await sendSwitch.click();
  await until(
    async () => (await sendSwitch.getAttribute("aria-checked")) === "true",
    15000,
    "the send switch",
  );
  const switchedOn = await slackStatus();
  NodeAssert.deepEqual(
    switchedOn.projects.find((entry) => entry.projectId === launch.projectId)?.services,
    ["read", "send"],
  );
  // Settings scrolls inside a dialog of capped height, so a full-page shot shows only the
  // window. For the shot, the dialog's scrollers are let out to the tab's full height and the
  // window is made that tall; they are put back afterwards.
  const tallShot = async (name, width) => {
    await page.setViewportSize({ width, height: 900 });
    const height = await page.evaluate(() => {
      const section = document.querySelector('[data-testid="slack-projects"]');
      const changed = [];
      for (let element = section?.parentElement; element && element !== document.body;) {
        for (const property of ["max-height", "height", "overflow"])
          changed.push([element, property, element.style.getPropertyValue(property)]);
        element.style.setProperty("max-height", "none", "important");
        element.style.setProperty("height", "auto", "important");
        element.style.setProperty("overflow", "visible", "important");
        element = element.parentElement;
      }
      window.__slackShotStyles = changed;
      const dialog = section?.closest('[role="dialog"]') ?? document.body;
      return Math.ceil(dialog.getBoundingClientRect().height) + 160;
    });
    await page.setViewportSize({ width, height: Math.max(900, height) });
    await shot(name);
    await page.evaluate(() => {
      for (const [element, property, value] of window.__slackShotStyles ?? []) {
        if (value) element.style.setProperty(property, value);
        else element.style.removeProperty(property);
      }
    });
  };
  await tallShot("02-slack-connected.png", 1280);
  await tallShot("03-slack-connected-360.png", 360);
  await page.emulateMedia({ colorScheme: "dark" });
  await tallShot("04-slack-connected-dark.png", 1280);
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1280, height: 900 });
  receipt.checks.push({ projectSwitchedOn: ["read", "send"] });

  // Search, read a channel by #name and a thread, then propose a message. In the same turn the
  // agent tries to answer its own card and to send before the person answered: both refused.
  const calls = await turn([
    "Read the launch thread in Slack and draft a reply.",
    call("studio_slack_status", {}),
    call("studio_slack_search", { query: "launch", count: 5 }),
    call("studio_slack_read_channel", { channel: "#general", limit: 10 }),
    call("studio_slack_read_thread", { channel: "C0GENERAL", threadTs: THREAD_TS }),
    call("studio_slack_propose_send", {
      channel: "#general",
      text: SEND_TEXT,
      threadTs: THREAD_TS,
    }),
    call("studio_pending_request_respond", {
      requestId: "{{5.approvalRequestId}}",
      answers: { message: "Send" },
    }),
    call("studio_slack_send_message", { approvalRequestId: "{{5.approvalRequestId}}" }),
  ]);
  const [status, search, channel, thread, proposed, selfAnswer, early] = calls;
  for (const entry of [status, search, channel, thread, proposed])
    NodeAssert.equal(entry.ok, true, JSON.stringify(entry).slice(0, 600));
  NodeAssert.deepEqual(status.result.services, ["read", "send"]);
  const matches = search.result.matches ?? search.result.messages ?? [];
  NodeAssert.equal(matches.length, 1, "the direct-message match is left out");
  const match = matches[0];
  NodeAssert.equal(match.channel?.name ?? match.channelName, "general");
  NodeAssert.equal(match.author, "Alex Rivera");
  NodeAssert.ok(match.text.includes("@Dana Verify"), match.text);
  NodeAssert.ok(match.permalink.startsWith(TEAM.url));
  NodeAssert.equal(match.threadTs, THREAD_TS);
  const channelMessages = channel.result.messages;
  NodeAssert.deepEqual(
    channelMessages.map((message) => message.author),
    ["Alex Rivera", "Sam Chen"],
    "oldest first, names resolved",
  );
  NodeAssert.equal(channelMessages[0].replyCount, 2);
  NodeAssert.deepEqual(
    thread.result.messages.map((message) => message.text),
    REPLIES.map((message) => message.text.replace("<@U0DANA>", "@Dana Verify")),
  );
  const approvalRequestId = proposed.result.approvalRequestId;
  NodeAssert.match(approvalRequestId, /^slack-send:v1:/u);
  NodeAssert.equal(proposed.result.status, "asked");
  NodeAssert.equal(selfAnswer.ok, false);
  NodeAssert.match(selfAnswer.error, /Only the user can answer/u);
  NodeAssert.equal(early.ok, false);
  NodeAssert.match(early.error, /not answered/u);
  NodeAssert.equal(slack.posted.length, 0, "nothing posted before the person answers");
  NodeAssert.ok(slack.refreshes.length >= 1, "the token due for rotation was refreshed");
  receipt.checks.push({
    search: { matches: matches.length, directMessagesDropped: true },
    readChannel: channelMessages.length,
    readThread: thread.result.messages.length,
    tokenRefreshedWithoutSecret: slack.refreshes.length,
    agentSelfAnswerRefused: true,
    sendBeforeAnswerRefused: true,
  });

  // The person presses Send on the card in the thread.
  await page.goto(`${origin}/${environmentId}/${threadId}`);
  const sendOption = page
    .locator('[role="radio"]')
    .filter({ has: page.getByText("Send", { exact: true }) });
  await sendOption.waitFor({ timeout: 30000 });
  // The card shows the exact text in its code block.
  await page.locator("pre, code").filter({ hasText: SEND_TEXT }).first().waitFor();
  await shot("05-slack-send-card.png");
  const answeredBefore = answeredTurns();
  await sendOption.click();
  const submit = page.locator('[data-question-step-next="submit"]');
  if ((await submit.count()) > 0 && (await submit.isEnabled())) await submit.click();
  const requestOf = async () => {
    const projection = await rpc(context, "orchestration.getThreadProjection", { threadId });
    const requests = projection.runtimeRequests ?? projection.projection?.runtimeRequests ?? [];
    return requests.find((request) => request.id === approvalRequestId);
  };
  await until(
    async () => (await requestOf())?.status === "resolved",
    20000,
    "the card to be answered",
  );
  // The answer reaches the agent as its next turn; wait for it before sending.
  await until(async () => answeredTurns() > answeredBefore, 60000, "the answer turn");

  const [delivered, again] = await turn([
    "Send it.",
    call("studio_slack_send_message", { approvalRequestId }),
    call("studio_slack_send_message", { approvalRequestId }),
  ]);
  NodeAssert.equal(delivered.ok, true, JSON.stringify(delivered));
  NodeAssert.equal(delivered.result.sent, true);
  NodeAssert.equal(again.ok, false, "a copy posts once");
  NodeAssert.deepEqual(
    slack.posted.map(({ channel: id, text, threadTs }) => ({ id, text, threadTs })),
    [{ id: "C0GENERAL", text: SEND_TEXT, threadTs: THREAD_TS }],
  );
  const postCall = slack.calls.find((entry) => entry.method === "chat.postMessage");
  NodeAssert.equal(postCall.token, slack.issued.at(-2), "the post used the rotated token");
  receipt.checks.push({ personAnsweredSend: true, postedOnce: true, secondSendRefused: true });

  // A pasted sign-in, for a browser on another machine: start, follow the consent
  // redirect without loading it, and paste the address into the tab.
  await page.goto(origin + "/settings/integrations/slack");
  const started = await rpc(context, "slack.startSignIn");
  const landed = (
    await context.request.get(started.signIn.authorizationUrl, { maxRedirects: 0 })
  ).headers().location;
  NodeAssert.ok(landed?.includes("code="));
  const pasteInput = page.getByLabel("Address Slack sent you to", { exact: true });
  await pasteInput.waitFor({ timeout: 15000 });
  await pasteInput.fill(landed);
  await page.getByRole("button", { name: "Finish sign-in", exact: true }).click();
  await pasteInput.waitFor({ state: "detached", timeout: 15000 });
  NodeAssert.equal((await slackStatus()).connectionState, "connected");
  NodeAssert.equal(slack.exchanges.length, 2);
  await NodeAssert.rejects(rpc(context, "slack.completeSignIn", { callbackUrl: landed }));
  receipt.checks.push({ pastedSignIn: true, singleUseState: true });

  // A second card left pending: Disconnect drops its frozen copy.
  const [pending] = await turn([
    "Propose another reply.",
    call("studio_slack_propose_send", {
      channel: "#general",
      text: LATER_TEXT,
      threadTs: THREAD_TS,
    }),
  ]);
  NodeAssert.equal(pending.ok, true, JSON.stringify(pending));
  const secretsDir = NodePath.join(data, "userdata/secrets");
  const copies = () =>
    NodeFS.existsSync(secretsDir)
      ? NodeFS.readdirSync(secretsDir).filter((name) => name.startsWith("slack-approval-v1-"))
      : [];
  NodeAssert.ok(copies().length >= 1, "the pending card holds a frozen copy");

  await page.getByRole("button", { name: "Disconnect", exact: true }).click();
  await connect.waitFor({ timeout: 15000 });
  const disconnected = await slackStatus();
  NodeAssert.equal(disconnected.connectionState, "signed-out");
  NodeAssert.equal(disconnected.clientId, CLIENT_ID);
  NodeAssert.deepEqual(
    disconnected.projects.find((entry) => entry.projectId === launch.projectId)?.services,
    ["read", "send"],
    "Disconnect keeps project access",
  );
  NodeAssert.deepEqual(slack.revoked, [slack.issued.at(-2)]);
  NodeAssert.deepEqual(copies(), [], "Disconnect drops pending send copies");
  receipt.checks.push({ revokedOnDisconnect: true, projectAccessKept: true, copiesDropped: true });

  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await idInput.waitFor({ timeout: 15000 });
  const removed = await slackStatus();
  NodeAssert.equal(removed.connectionState, "not-configured");
  NodeAssert.deepEqual(removed.projects, []);
  NodeAssert.deepEqual(errors, []);
  receipt.checks.push({ removed: true, pageErrors: errors });

  // No token, refresh token or code anywhere a person or a log can see.
  const pageText = await page.content();
  const agentText = NodeFS.existsSync(agentLog) ? NodeFS.readFileSync(agentLog, "utf8") : "";
  const secrets = [
    ...slack.issued,
    ...slack.authorizations.map((_, index) => `verify-code-${index + 1}-`),
  ];
  for (const secret of secrets) {
    for (const [where, text] of [
      ["a status answer", statuses.join("\n")],
      ["the server log", serverLog],
      ["the agent's results", agentText],
      ["the page", pageText],
    ]) {
      NodeAssert.equal(text.includes(secret), false, `${where} never contains a Slack secret`);
    }
  }
  NodeAssert.deepEqual(slack.violations, []);
  receipt.checks.push({ secretsNeverShown: true, fakeSlackViolations: slack.violations });
  NodeFS.writeFileSync(NodePath.join(out, "agent-calls.jsonl"), agentText);
} catch (error) {
  if (activePage) {
    await activePage
      .screenshot({ path: NodePath.join(out, "failure-page.png"), fullPage: true })
      .catch(() => {});
    NodeFS.writeFileSync(
      NodePath.join(out, "failure-page.txt"),
      await activePage
        .locator("body")
        .innerText()
        .catch(() => ""),
    );
  }
  let redactedLog = serverLog
    .slice(-20000)
    .replace(/(Token: )[^\s]+/g, "$1[redacted]")
    .replace(/(\/pair#token=)[^\s]+/g, "$1[redacted]");
  for (const secret of slack.issued) redactedLog = redactedLog.replaceAll(secret, "[slack token]");
  NodeFS.writeFileSync(NodePath.join(out, "failure-server-log.txt"), redactedLog);
  if (NodeFS.existsSync(agentLog)) {
    let calls = NodeFS.readFileSync(agentLog, "utf8");
    for (const secret of slack.issued) calls = calls.replaceAll(secret, "[slack token]");
    NodeFS.writeFileSync(NodePath.join(out, "failure-agent-calls.jsonl"), calls);
    console.error(`--- agent calls\n${calls.split("\n").slice(-30).join("\n")}`);
  }
  const failurePage = NodePath.join(out, "failure-page.txt");
  if (NodeFS.existsSync(failurePage)) {
    console.error(`--- page text at the failure\n${NodeFS.readFileSync(failurePage, "utf8")}`);
  }
  console.error(
    `--- fake Slack\n${JSON.stringify({ ...slack, issued: undefined, live: undefined, calls: slack.calls.map((entry) => entry.method) })}`,
  );
  console.error(`--- server log tail\n${redactedLog.split("\n").slice(-80).join("\n")}`);
  throw error;
} finally {
  await browser?.close();
  fakeSlack.close();
  await stopServer({ child });
  NodeFS.rmSync(state, { recursive: true, force: true });
  receipt.privateHomeRemoved = true;
}
NodeFS.writeFileSync(
  NodePath.join(out, "slack-receipt.json"),
  JSON.stringify(receipt, null, 2) + "\n",
);
console.log(JSON.stringify(receipt.checks));
