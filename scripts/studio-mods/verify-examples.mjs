// Headless check of every mod under examples/mods, in the real sandbox.
//
//   node scripts/studio-mods/verify-examples.mjs /absolute/owned/report-dir
//
// Builds nothing: build the web app, then run `node apps/server/scripts/cli.ts
// build`, first. Without a report folder, evidence goes to a temporary one. For each
// folder it runs `specweave-studio mods validate`, then starts the built
// server in a new private home with all of them installed, approves each in
// Settings > Mods and runs every command the mod registered from the palette,
// three times over:
//
//   1. with the empty data of a new home: every pane must say something;
//   2. with a small fixture per permission: the main pane is saved as
//      <report-dir>/<mod>.png, light theme;
//   3. with every list at the host's cap and every text at its longest.
//
// Fixtures are posted to the mod's own frame as the host posts them, so the
// mod's code, the frame, the worker, the host's checks and its renderer are
// the real ones. A mod fails on an error, on a tree the host would not draw
// (dropped or over a limit), on a blank pane, or on going over a limit for
// commands, panes, stats or toasts. The receipt lists each mod's result.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { runExampleCases } from "./example-cases.mjs";
import { buildFixtures, PERMISSION_EVENTS, SIGNED_OUT_WITH_READINGS } from "./example-fixtures.mjs";
import {
  approveListedMods,
  loadAppModule,
  reportDir,
  root,
  serverBin,
  startPrivateApp,
  waitForPendingMods,
} from "./harness.mjs";

const out = reportDir(process.argv[2], "studio-mod-examples");

// The host's own message and tree checks and its worker script, so a mod is
// judged by the code that decides whether the app runs and draws it.
const protocol = await loadAppModule("apps/web/src/mods/protocol.ts");
const { buildModScript } = await loadAppModule("apps/web/src/mods/sandbox.ts");

const examplesDir = NodePath.join(root, "examples/mods");
const names = NodeFS.readdirSync(examplesDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

/** name -> { problems, checks, permissions } */
const results = new Map(
  names.map((name) => [name, { problems: [], checks: [], permissions: [], panes: [] }]),
);
const fail = (name, problem) => results.get(name).problems.push(problem);
const pass = (name, check) => results.get(name).checks.push(check);

// 1. The files, as `specweave-studio mods validate` and the docs require them.
const MAX_MODULE_BYTES = 256 * 1024;
for (const name of names) {
  const folder = NodePath.join(examplesDir, name);
  try {
    NodeChildProcess.execFileSync(process.execPath, [serverBin, "mods", "validate", folder], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    pass(name, "mods validate");
  } catch (error) {
    fail(name, `mods validate: ${String(error.stderr || error.message).trim()}`);
    continue;
  }
  const manifest = JSON.parse(NodeFS.readFileSync(NodePath.join(folder, "mod.json"), "utf8"));
  results.get(name).permissions = manifest.permissions ?? [];
  const source = NodeFS.readFileSync(NodePath.join(folder, manifest.main), "utf8");
  if (!(typeof manifest.description === "string" && manifest.description.length > 0))
    fail(name, "mod.json has no description");
  if (!source.startsWith("//")) fail(name, "the module does not open with a comment");
  if (/^\s*import[\s{*"']/mu.test(source) || /\bimport\s*\(/u.test(source))
    fail(name, "the module imports something");
  if (/^await\b/mu.test(source)) fail(name, "the module uses top-level await");
  if (Buffer.byteLength(source) > MAX_MODULE_BYTES / 4)
    fail(name, `the module is ${Buffer.byteLength(source)} bytes, not well under 256 KB`);
}

// 2. Cases the browser pass cannot reach: readings in a combination the
// fixtures do not hold, and behaviour over hours, on a clock the case moves.
const sources = new Map(
  names
    .filter((name) => results.get(name).problems.length === 0)
    .map((name) => [
      name,
      NodeFS.readFileSync(NodePath.join(examplesDir, name, "register.js"), "utf8"),
    ]),
);
const cases = await runExampleCases({ buildModScript, protocol, sources });
for (const { mod, title, problem } of cases) {
  if (problem !== null) fail(mod, `case "${title}": ${problem}`);
}
for (const name of new Set(cases.map((entry) => entry.mod))) {
  const own = cases.filter((entry) => entry.mod === name);
  pass(name, `${own.filter((entry) => entry.problem === null).length} of ${own.length} cases hold`);
}

// Every message a mod's frame posts to the app, recorded beside the app's own listener.
const recordModMessages = () => {
  if (window !== window.top) return;
  window.__modLog = [];
  const modOf = (source) => {
    for (const frame of document.querySelectorAll('iframe[title^="SpecWithCode mod "]')) {
      if (frame.contentWindow === source) return frame.title.slice("SpecWithCode mod ".length);
    }
    return null;
  };
  window.addEventListener("message", (event) => {
    const mod = modOf(event.source);
    if (mod !== null) window.__modLog.push({ mod, at: Date.now(), data: event.data });
  });
  // The app posts events to a mod's frame from this window; so does a fixture.
  window.__modPost = (mod, message) => {
    const frame = document.querySelector(`iframe[title="SpecWithCode mod ${mod}"]`);
    if (!frame || !frame.contentWindow) throw new Error(`No frame for ${mod}`);
    frame.contentWindow.postMessage(message, "*");
  };
};

const runnable = names.filter((name) => sources.has(name));
const app = await startPrivateApp({
  initScript: recordModMessages,
  prepare: ({ modsDir }) => {
    for (const name of runnable) {
      NodeFS.cpSync(NodePath.join(examplesDir, name), NodePath.join(modsDir, name), {
        recursive: true,
      });
    }
  },
});
const { page, origin } = app;

const logLength = () => page.evaluate(() => window.__modLog.length);
const logSince = (name, from) =>
  page.evaluate(
    ([mod, start]) =>
      window.__modLog
        .slice(start)
        .filter((entry) => entry.mod === mod)
        .map((entry) => ({ at: entry.at, data: entry.data })),
    [name, from],
  );
const waitForMessage = async (name, from, matches, timeout) => {
  const deadline = Date.now() + timeout;
  for (;;) {
    const found = (await logSince(name, from)).map((entry) => entry.data).findLast(matches);
    if (found !== undefined) return found;
    if (Date.now() > deadline) return null;
    await page.waitForTimeout(100);
  }
};
// Toasts are dialogs too; a pane is the app's dialog popup.
const dialog = page.locator('[data-slot="dialog-popup"]');
const closePane = async () => {
  if ((await dialog.count()) === 0) return;
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
};
/** The pane's words, without the title and "From the ... mod" the app adds. */
const paneText = async (name, title) =>
  (await dialog.innerText())
    .replace(title, "")
    .replace(`From the ${name} mod`, "")
    .replace(/\s+/gu, " ")
    .trim();

/** Posts each permission's readings to the mod's frame, one round at a time. */
const deliver = async (name, fixtures) => {
  const permissions = results
    .get(name)
    .permissions.filter((permission) => permission in PERMISSION_EVENTS);
  const rounds = Math.max(0, ...permissions.map((permission) => fixtures[permission].length));
  for (let round = 0; round < rounds; round++) {
    for (const permission of permissions) {
      const readings = fixtures[permission];
      // A shorter series has said all it has; the mod keeps its last reading.
      if (round >= readings.length) continue;
      await page.evaluate(
        ([mod, message]) => window.__modPost(mod, message),
        [name, { type: "event", event: PERMISSION_EVENTS[permission], e: readings[round] }],
      );
    }
    await page.waitForTimeout(150);
  }
  await page.waitForTimeout(200);
};

/** Runs one palette command; returns the pane it opened, drawn, or null. */
const runCommand = async (name, command) => {
  const from = await logLength();
  await page.keyboard.press("ControlOrMeta+k");
  await page.locator("input:focus").fill(command.description);
  await page.getByText(command.description, { exact: true }).first().click();
  const opened = await waitForMessage(name, from, (data) => data?.type === "ui.open", 1500);
  if (opened === null) return null;
  const tree = await waitForMessage(
    name,
    from,
    (data) => data?.type === "ui.tree" && data.id === opened.id,
    10000,
  );
  await dialog.waitFor({ timeout: 10000 });
  return { id: opened.id, title: String(opened.title), sentTree: tree !== null };
};

const receipt = {
  headless: true,
  privateHome: app.home,
  pid: app.pid,
  nativeTurns: 0,
  evidence: out,
  mods: [],
};
let crashed = null;
const stopped = new Set();
try {
  await waitForPendingMods(page, origin, runnable);
  await approveListedMods(page, runnable);
  await page.goto(origin + "/");
  for (const name of runnable) {
    const started = await waitForMessage(name, 0, (data) => data?.type === "started", 30000);
    if (started === null) {
      fail(name, "the mod never started");
      stopped.add(name);
    } else pass(name, "started in the sandbox");
  }

  for (const name of runnable) {
    const result = results.get(name);
    // A failed case does not spare a mod the browser pass.
    if (stopped.has(name)) continue;
    const commands = (await logSince(name, 0))
      .map((entry) => protocol.parseFrameMessage(entry.data))
      .filter((message) => message?.type === "command.register");
    if (commands.length === 0) fail(name, "the mod registers no palette command");
    if (commands.length > protocol.MAX_MOD_COMMANDS)
      fail(name, `${commands.length} commands, over the limit of ${protocol.MAX_MOD_COMMANDS}`);
    const hasData = result.permissions.some((permission) => permission in PERMISSION_EVENTS);
    /** command name -> { id, title, emptyText } for commands that open a pane */
    const panes = new Map();

    const openAndCheck = async (command, pass_) => {
      const pane = await runCommand(name, command);
      if (pane === null) return null;
      const text = await paneText(name, pane.title);
      if (!pane.sentTree) fail(name, `${pass_}: pane "${pane.id}" was never drawn`);
      else if (text.includes("Nothing to show yet."))
        fail(name, `${pass_}: the app did not draw pane "${pane.id}" (dropped or over a limit)`);
      else if (text.length < 12) fail(name, `${pass_}: pane "${pane.id}" is blank`);
      return { ...pane, text };
    };

    // Empty data: what a new home gives every mod.
    for (const command of commands) {
      const pane = await openAndCheck(command, "empty data");
      if (pane !== null) {
        panes.set(command.name, { ...pane, emptyText: pane.text });
        await closePane();
      }
    }
    if (panes.size === 0) fail(name, "no command opens a pane");
    if (panes.size > protocol.MAX_MOD_PANES)
      fail(name, `${panes.size} panes, over the limit of ${protocol.MAX_MOD_PANES}`);
    result.panes = [...panes.values()].map((pane) => pane.id);
    pass(name, `empty data: ${panes.size} ${panes.size === 1 ? "pane" : "panes"} say something`);

    const paneCommands = commands.filter((command) => panes.has(command.name));
    for (const set of ["small", "max"]) {
      if (hasData) await deliver(name, buildFixtures(set));
      for (const [index, command] of paneCommands.entries()) {
        let pane = await openAndCheck(command, `${set} fixtures`);
        // The app may post its own empty reading over a fixture; post it again once.
        if (hasData && pane !== null && pane.text === panes.get(command.name).emptyText) {
          await deliver(name, buildFixtures(set));
          await page.waitForTimeout(300);
          pane = { ...pane, text: await paneText(name, pane.title) };
        }
        if (pane === null) {
          fail(name, `${set} fixtures: "${command.description}" opened no pane`);
          continue;
        }
        if (hasData && pane.text === panes.get(command.name).emptyText)
          fail(name, `${set} fixtures: pane "${pane.id}" shows none of the data`);
        // The signed-out provider's old readings are the fullest in the small set.
        if (set === "small" && pane.text.includes(`${SIGNED_OUT_WITH_READINGS.percent}%`))
          fail(name, `pane "${pane.id}" shows a signed-out provider's old reading as live`);
        // The largest data must replace the small data, or this pass proves nothing.
        if (set === "small") panes.get(command.name).smallText = pane.text;
        else if (hasData && pane.text === panes.get(command.name).smallText)
          fail(name, `max fixtures: pane "${pane.id}" still shows the small data`);
        if (set === "small" && index === 0) {
          // The close button holds focus when a pane opens; its ring is not part of the mod.
          await page.evaluate(() => document.activeElement?.blur?.());
          await dialog.screenshot({ path: NodePath.join(out, `${name}.png`) });
        }
        // A pressable row or button must not break the mod, whatever the host answers.
        const row = dialog.locator('tr[role="button"]').first();
        if ((await row.count()) > 0) {
          await row.click();
          await page.waitForTimeout(400);
        }
        await closePane();
      }
      pass(name, `${set} fixtures: ${paneCommands.length} drawn`);
    }

    // Everything the mod sent, judged by the host's own checks.
    const log = await logSince(name, 0);
    for (const { data } of log) {
      if (data?.type === "error") fail(name, `error: ${String(data.message).slice(0, 300)}`);
      if (data?.type === "ui.tree") {
        if (data.tree === null || data.tree === undefined)
          fail(name, `pane "${data.id}" rendered nothing`);
        else if (protocol.parseModTree(data.tree) === null)
          fail(name, `pane "${data.id}" sent a tree over a limit; the app drops it`);
      }
      if (data?.type === "ui.status" && Array.isArray(data.stats)) {
        if (data.stats.length > protocol.MAX_MOD_STATS)
          fail(name, `${data.stats.length} stats, over the limit of ${protocol.MAX_MOD_STATS}`);
        const kept = protocol.parseModStats(data.stats)?.length ?? 0;
        const meant = data.stats.filter((stat) => stat?.count > 0).length;
        if (kept !== meant) fail(name, "the app dropped a stat the mod reported");
      }
    }
    for (const { data } of log) {
      const said = data?.type === "ui.status" || data?.type === "ui.toast" ? data.text : null;
      if (typeof said === "string" && said.includes(SIGNED_OUT_WITH_READINGS.name))
        fail(name, `a signed-out provider's old reading was announced: "${said}"`);
    }
    const toasts = log.filter(({ data }) => data?.type === "ui.toast").map(({ at }) => at);
    if (toasts.some((at, index) => index >= 3 && at - toasts[index - 3] < 10_000))
      fail(name, "more than three toasts in ten seconds");
    const trees = log.filter(({ data }) => data?.type === "ui.tree").length;
    pass(name, `${trees} trees accepted by the host's checks, ${toasts.length} toasts`);
    result.problems = [...new Set(result.problems)];
  }
  if (app.errors.length > 0)
    for (const name of runnable) fail(name, `page error: ${app.errors[0]}`);
} catch (error) {
  crashed = error;
  await page.screenshot({ path: NodePath.join(out, "failure.png") }).catch(() => {});
} finally {
  for (const name of names) {
    const result = results.get(name);
    receipt.mods.push({
      name,
      ok: crashed === null && result.problems.length === 0,
      permissions: result.permissions,
      panes: result.panes,
      checks: result.checks,
      problems: result.problems,
    });
  }
  NodeFS.writeFileSync(NodePath.join(out, "receipt.json"), `${JSON.stringify(receipt, null, 2)}\n`);
  await app.close();
}

for (const mod of receipt.mods) {
  console.log(`${mod.ok ? "pass" : "FAIL"}  ${mod.name}`);
  for (const problem of mod.problems) console.log(`      - ${problem}`);
}
if (crashed !== null) throw crashed;
const failed = receipt.mods.filter((mod) => !mod.ok);
if (failed.length > 0) {
  console.error(`${failed.length} of ${receipt.mods.length} example mods failed; see ${out}`);
  process.exit(1);
}
console.log(`${receipt.mods.length} example mods verified headless; evidence in ${out}`);
