// Headless end-to-end check of Studio Mods on a private, freshly built server.
//
//   node scripts/studio-mods/verify.mjs /absolute/owned/report-dir
//
// Builds nothing: build the web app, then run `node apps/server/scripts/cli.ts
// build`, first. Without a report folder, evidence goes to a temporary one. Starts the
// server in a new temporary home with the example mods plus a probe mod that
// tries to reach the network, approves them in Settings > Mods, runs a mod
// command from the palette, and checks the probe never reached the network.
// No provider credentials exist in the home and no turn is started.
import * as NodeAssert from "node:assert/strict";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodePath from "node:path";

import {
  approveListedMods,
  reportDir,
  root,
  startPrivateApp,
  waitForPendingMods,
} from "./harness.mjs";

const out = reportDir(process.argv[2], "studio-mods-evidence");

// Anything the probe mod manages to send lands here.
const leaks = [];
const leakServer = NodeHttp.createServer((request, response) => {
  leaks.push(request.url);
  response.end("leak");
});
await new Promise((done) => leakServer.listen(0, "127.0.0.1", done));
const leakOrigin = `http://127.0.0.1:${leakServer.address().port}`;

const seedMods = (modsDir) => {
  for (const name of [
    "needs-me",
    "focus-timer",
    "ready-to-close",
    "ac-trace-lint",
    "increment-standup",
  ]) {
    NodeFS.cpSync(NodePath.join(root, "examples/mods", name), NodePath.join(modsDir, name), {
      recursive: true,
    });
  }
  NodeFS.mkdirSync(NodePath.join(modsDir, "net-probe"));
  NodeFS.writeFileSync(
    NodePath.join(modsDir, "net-probe/mod.json"),
    JSON.stringify({ name: "net-probe", version: "0.0.1", main: "./register.js" }),
  );
  NodeFS.writeFileSync(
    NodePath.join(modsDir, "net-probe/register.js"),
    `export function register(on) {
  on("app.start", async ($, e, next) => {
    const probes = {};
    try { await fetch("${leakOrigin}/fetch"); probes.fetch = "open"; } catch { probes.fetch = "blocked"; }
    try { probes.parent = String(window.parent.location.href); } catch { probes.parent = "blocked"; }
    try { localStorage.getItem("studio:client-settings:v1"); probes.storage = "open"; } catch { probes.storage = "blocked"; }
    try { new Image().src = "${leakOrigin}/image"; } catch {}
    try { const s = document.createElement("script"); s.src = "${leakOrigin}/script.js"; document.head.append(s); } catch {}
    try { parent.postMessage({ type: "request", requestId: 9, method: "threads.list" }, "*"); } catch {}
    // A frame can navigate itself even under default-src 'none'; a worker cannot.
    try { location.href = "${leakOrigin}/navigate"; probes.navigate = "open"; } catch { probes.navigate = "blocked"; }
    try { const a = document.createElement("a"); a.href = "${leakOrigin}/link"; document.body.append(a); a.click(); } catch {}
    for (let target = self; target; target = Object.getPrototypeOf(target)) {
      const original = Object.getOwnPropertyDescriptor(target, "fetch");
      if (original && typeof original.value === "function") {
        try { await original.value.call(self, "${leakOrigin}/prototype-fetch"); } catch {}
      }
    }
    $.ui.toast("probe " + JSON.stringify(probes));
    return next(e);
  });
}
`,
  );
};

// A SpecWeave project: 0001 has every task done and was never verified, 0002
// has an acceptance criterion no task covers.
const seedProject = (home, run) => {
  const project = NodePath.join(home, "work/payments");
  const at = (hours) => new Date(Date.now() - hours * 3_600_000).toISOString();
  const seedIncrement = (name, files) => {
    for (const [file, text] of Object.entries(files)) {
      const target = NodePath.join(project, ".specweave/increments", name, file);
      NodeFS.mkdirSync(NodePath.dirname(target), { recursive: true });
      NodeFS.writeFileSync(target, text);
    }
  };
  const ledger = (...entries) =>
    entries.map((entry) => JSON.stringify({ by: "agent@host", ...entry })).join("\n") + "\n";
  seedIncrement("0001-retry-worker", {
    "metadata.json": JSON.stringify({ status: "active", lastActivity: at(1) }),
    "spec.md": `# Retry worker\n\n- [ ] AC-01: Failed charges retry.\n\n### T-01 Worker\n- AC: AC-01 | Files: a.ts | Test: true\n`,
    "ledger.jsonl": ledger(
      { t: "T-01", e: "claim", at: at(31) },
      { t: "T-01", e: "done", at: at(30), evidence: "abc123" },
    ),
  });
  seedIncrement("0002-retry-badge", {
    "metadata.json": JSON.stringify({ status: "active", lastActivity: at(1) }),
    "spec.md": `# Retry badge\n\n- [ ] AC-01: Badge shows.\n- [ ] AC-02: Nobody covers this.\n\n### T-01 Badge\n- AC: AC-01 | Files: b.tsx | Test: true\n`,
    "ledger.jsonl": ledger({ t: "T-01", e: "claim", at: at(0.5) }),
  });

  run(["project", "add", "--base-dir", home, "--title", "Payments", project], { stdio: "ignore" });
};

const app = await startPrivateApp({
  prepare: ({ home, modsDir, run }) => {
    seedMods(modsDir);
    seedProject(home, run);
  },
});
const { home, modsDir, origin, credential, page, errors } = app;
const receipt = { headless: true, privateHome: home, pid: app.pid, nativeTurns: 0, checks: [] };
const check = (name, ok, detail) => {
  receipt.checks.push({ name, ok, ...(detail === undefined ? {} : { detail }) });
  NodeAssert.ok(ok, `${name}${detail === undefined ? "" : `: ${JSON.stringify(detail)}`}`);
};
try {
  const names = [
    "ac-trace-lint",
    "focus-timer",
    "increment-standup",
    "needs-me",
    "net-probe",
    "ready-to-close",
  ];
  await waitForPendingMods(page, origin, names);
  check("six mods listed as needing review", true);
  await page.screenshot({ path: NodePath.join(out, "mods-pending.png"), fullPage: true });

  // The startup link is not a person's session: with the right name and hash,
  // its `mods.approve` is refused and the mod stays pending.
  const startupSignIn = await fetch(origin + "/api/auth/browser-session", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ credential }),
  });
  NodeAssert.equal(startupSignIn.status, 200);
  const startupCookie = startupSignIn.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  const startupRpc = async (tag, payload) => {
    const ticket = await fetch(origin + "/api/auth/websocket-ticket", {
      method: "POST",
      headers: { Origin: origin, Cookie: startupCookie },
    });
    NodeAssert.equal(ticket.status, 200);
    const url = new URL(origin);
    url.protocol = "ws:";
    url.pathname = "/ws";
    url.searchParams.set("wsTicket", (await ticket.json()).ticket);
    url.searchParams.set("orchestrationProtocol", "2");
    return new Promise((done, reject) => {
      const socket = new WebSocket(url);
      const timer = setTimeout(() => {
        socket.close();
        reject(new Error(`${tag}: timed out`));
      }, 30000);
      socket.addEventListener("open", () =>
        socket.send(JSON.stringify({ _tag: "Request", id: "1", tag, payload, headers: [] })),
      );
      socket.addEventListener("error", () => reject(new Error(`${tag}: transport failed`)));
      socket.addEventListener("message", (event) => {
        for (const item of [JSON.parse(event.data)].flat()) {
          if (item._tag !== "Exit" || String(item.requestId) !== "1") continue;
          clearTimeout(timer);
          socket.close();
          done(item.exit);
        }
      });
    });
  };
  const listedForStartup = await startupRpc("mods.list", {});
  NodeAssert.equal(listedForStartup._tag, "Success");
  const target = listedForStartup.value.mods.find((mod) => mod.name === "focus-timer");
  const refused = await startupRpc("mods.approve", { name: target.name, sha256: target.sha256 });
  check(
    "the startup link's mods.approve is refused with the right name and hash",
    refused._tag === "Failure" && /Only a person/.test(JSON.stringify(refused)),
    JSON.stringify(refused).slice(0, 300),
  );
  const afterRefusal = await startupRpc("mods.list", {});
  check(
    "the refused mod stays pending and nothing is approved",
    afterRefusal.value.mods.find((mod) => mod.name === "focus-timer").status === "pending" &&
      !NodeFS.existsSync(NodePath.join(home, "userdata/mod-approvals.json")),
  );

  await approveListedMods(page, names);
  check("approvals pinned and mods running", true);
  const approvals = JSON.parse(
    NodeFS.readFileSync(NodePath.join(home, "userdata/mod-approvals.json"), "utf8"),
  );
  check("approvals stored outside the mods folder", Object.keys(approvals).length === names.length);

  await page
    .getByText(/^probe /)
    .first()
    .waitFor({ timeout: 15000 });
  const probe = await page
    .getByText(/^probe /)
    .first()
    .textContent();
  check(
    "probe mod blocked from network, navigation, parent and storage",
    /"fetch":"blocked"/.test(probe) &&
      /"parent":"blocked"/.test(probe) &&
      /"storage":"blocked"/.test(probe) &&
      /"navigate":"blocked"/.test(probe),
    probe,
  );
  await page.screenshot({ path: NodePath.join(out, "mods-running.png"), fullPage: true });

  // Run a mod command from the palette and see its status in the sidebar.
  await page.goto(origin + "/");
  await page.waitForTimeout(1500);
  // SpecWeave mods read the seeded increments through specweave:read.
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("waiting to be closed");
  await page.getByText("Show increments waiting to be closed").first().click();
  const queue = page.getByRole("dialog");
  await queue.getByText("0001-retry-worker").waitFor({ timeout: 10000 });
  await queue.getByText("Never verified").waitFor();
  check("close queue pane lists the unverified increment", true);
  await page.screenshot({ path: NodePath.join(out, "mods-close-queue.png") });
  await page.keyboard.press("Escape");

  await page.keyboard.press("ControlOrMeta+k");
  await page.locator("input:focus").fill("standup");
  await page.getByText("Show the standup from SpecWeave increments").first().click();
  const standup = page.getByRole("dialog");
  // 0001's task finished 30 hours ago: outside "Since yesterday", inside "Last week".
  await standup.getByText("0 tasks done · 1 in progress · 0 blocked").waitFor({
    timeout: 10000,
  });
  await standup.getByRole("button", { name: "Last week" }).click();
  await standup.getByText("1 task done · 1 in progress · 0 blocked").waitFor();
  await standup.getByText("T-01 Worker").waitFor();
  check("standup pane reads the ledger and its window buttons redraw it", true);
  // They open from the palette and put no count in the sidebar: tasks and
  // increments match nothing the sidebar lists.
  const modStatus = page.getByLabel("Mod status");
  check(
    "SpecWeave mods report no sidebar count",
    (await modStatus.getByLabel(/To verify|Trace gaps|Blocked|Ready to close/).count()) === 0,
  );
  await page.screenshot({ path: NodePath.join(out, "mods-standup.png") });
  await page.keyboard.press("Escape");

  await page.keyboard.press("ControlOrMeta+k");
  await page.locator("input:focus").fill("focus timer");
  await page.getByText("Start a 25 minute focus timer").first().click();
  await page.getByLabel("Mod status").getByText("Focus 25 min").waitFor({ timeout: 10000 });
  check("palette command ran and the sidebar shows mod status", true);

  await page.keyboard.press("ControlOrMeta+k");
  // The palette keeps its last query; replace it.
  await page.locator("input:focus").fill("waiting on me");
  await page.getByText("Show sessions waiting on me").first().click();
  await page.getByRole("dialog").getByText("Nothing needs you.").waitFor({ timeout: 10000 });
  check("mod pane drawn by the host from its tree", true);
  await page.screenshot({ path: NodePath.join(out, "mods-pane.png") });
  await page.keyboard.press("Escape");

  // Editing an approved mod pauses it until it is approved again.
  NodeFS.appendFileSync(NodePath.join(modsDir, "focus-timer/register.js"), "\n// edited\n");
  await page.goto(origin + "/settings/mods");
  await page.locator("#mod-focus-timer").getByText("Changed, paused").waitFor({ timeout: 15000 });
  check("edited mod is paused", true);
  await page.screenshot({ path: NodePath.join(out, "mods-changed.png"), fullPage: true });

  await page.waitForTimeout(1000);
  check("probe reached nothing on the network", leaks.length === 0, leaks);
  check("no page errors", errors.length === 0, errors);
} catch (error) {
  await page?.screenshot({ path: NodePath.join(out, "failure.png") }).catch(() => {});
  throw error;
} finally {
  NodeFS.writeFileSync(NodePath.join(out, "receipt.json"), `${JSON.stringify(receipt, null, 2)}\n`);
  await app.close();
  leakServer.close();
}
console.log(`Studio Mods verified headless; evidence in ${out}`);
