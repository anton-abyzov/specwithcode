#!/usr/bin/env node
// Restart and load hill-climb benchmark: two or more server bundles measured on the
// same seeded fixture, one cold restart per sample, in alternating order.
//
//   node scripts/studio-bench/hillclimb/restart-load.mjs \
//     --build baseline=<dir>/dist/bin.mjs --build candidate=<dir>/dist/bin.mjs \
//     --scale small --samples 8 --out <evidence dir> [--app-root <checkout>]
//
// Each sample copies the seed to a fresh base directory, starts the server, and
// drives headless Chromium through:
//   server_token_ms / server_ready_ms   spawn until token / until command readiness
//   home_fmc_ms / home_tti_ms           cold home: shell summary visible / main thread quiet
//   thread_cold_fmc_ms / _tti_ms        cold deep link to the big thread (restored route)
//   thread_warm_fmc_ms                  the same deep link with a warm client cache
//   restore_ms / restore_shift_px       back to a mid-thread position after visiting home
//   restore_reload_ok                   the position survives a reload
//   draft_kept                          an unsent draft survives a reload
//   home_chats                          chats the home summary counts (integrity)
// --navigation seeds coordinator histories and times sidebar switches plus warm home.
// --writer-load holds write transactions on the sample's fixture database while the
// browser runs, as running threads do.
// Results: <out>/samples.jsonl (one row per sample and build) and <out>/summary.json
// with medians and paired deltas against the first build (95% bootstrap interval).
// The browser is always headless. The builds must share this checkout's lockfile.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import {
  freePort,
  loadPlaywright,
  log,
  machine,
  median,
  pairedDelta,
  seed,
  sleep,
  startServer,
  startWriterLoad,
  stopServer,
} from "./lib.mjs";

const here = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const root = NodePath.resolve(here, "../../..");

function parseArgs(argv) {
  const options = { builds: [], scale: "small", samples: 6, out: null, appRoot: root, keep: false };
  for (let index = 0; index < argv.length; index++) {
    const flag = argv[index];
    const value = () => argv[++index];
    if (flag === "--build") {
      const [name, ...rest] = value().split("=");
      options.builds.push({ name, entry: NodePath.resolve(rest.join("=")) });
    } else if (flag === "--scale") options.scale = value();
    else if (flag === "--samples") options.samples = Number(value());
    else if (flag === "--navigation") options.navigation = true;
    else if (flag === "--out") options.out = NodePath.resolve(value());
    else if (flag === "--app-root") options.appRoot = NodePath.resolve(value());
    else if (flag === "--keep-state") options.keep = true;
    else if (flag === "--writer-load") options.writerLoad = true;
    else throw new Error(`Unknown flag ${flag}`);
  }
  if (options.builds.length < 1) throw new Error("Pass at least one --build name=path");
  if (!options.out) throw new Error("Pass --out <directory outside the repository>");
  for (const build of options.builds)
    if (!NodeFS.existsSync(build.entry)) throw new Error(`No server entry at ${build.entry}`);
  return options;
}

// Runs in the page before app scripts: text marks on the first frame after a
// watched text appears, plus long tasks for a time-to-interactive estimate.
function pageInstrumentation() {
  const marks = {};
  const watchers = [];
  const longTasks = [];
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries())
        longTasks.push({ start: entry.startTime, end: entry.startTime + entry.duration });
    }).observe({ type: "longtask", buffered: true });
  } catch {}
  const scan = (node) => {
    if (!node) return;
    for (const watcher of watchers) {
      if (watcher.seen || !(node.textContent ?? "").includes(watcher.text)) continue;
      watcher.seen = true;
      requestAnimationFrame(() => (marks[watcher.name] = performance.now()));
    }
  };
  new MutationObserver((records) => {
    if (watchers.every((watcher) => watcher.seen)) return;
    for (const record of records) {
      if (record.type === "characterData") scan(record.target.parentNode);
      else for (const node of record.addedNodes) scan(node);
    }
  }).observe(document, { childList: true, subtree: true, characterData: true });
  window.__hc = {
    marks,
    longTasks,
    watch(name, text) {
      delete marks[name];
      watchers.push({ name, text, seen: false });
      scan(document.body);
    },
  };
}

async function waitMark(page, name, timeoutMs) {
  await page.waitForFunction((mark) => window.__hc?.marks[mark] !== undefined, name, {
    timeout: timeoutMs,
    polling: 25,
  });
  return page.evaluate((mark) => window.__hc.marks[mark], name);
}

/** Time to interactive: the end of the last long task before a 1 s quiet window. */
async function waitInteractive(page, after, timeoutMs = 20_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const state = await page.evaluate((from) => {
      const tasks = window.__hc.longTasks.filter((task) => task.end > from);
      const lastEnd = tasks.length ? Math.max(...tasks.map((task) => task.end)) : from;
      return { lastEnd, now: performance.now() };
    }, after);
    if (state.now - state.lastEnd >= 1000) return Math.max(after, state.lastEnd);
    await sleep(100);
  }
  return null;
}

async function newContext(browser, origin, session) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    reducedMotion: "reduce",
    serviceWorkers: "block",
  });
  await context.addInitScript(() => {
    try {
      if (!localStorage.getItem("studio:client-settings:v1"))
        localStorage.setItem(
          "studio:client-settings:v1",
          JSON.stringify({ onboardingCompletedAt: "2026-10-09T00:00:00.000Z" }),
        );
    } catch {}
  });
  await context.addInitScript(pageInstrumentation);
  if (session.cookies) await context.addCookies(session.cookies);
  else {
    const auth = await context.request.post(origin + "/api/auth/browser-session", {
      data: { credential: session.credential },
      headers: { Origin: origin },
    });
    if (auth.status() !== 200) throw new Error(`browser session failed: ${await auth.text()}`);
    session.cookies = await context.cookies();
  }
  return context;
}

// The English overview groups thousands. Matching just the last run of
// digits turns "3,209 chats" into 209 and invalidates the large fixture.
function readHomeCount(text) {
  const match = document.body.innerText.match(new RegExp(`([\\d,]+)${text}`));
  if (!match || !/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(match[1])) return null;
  return Number(match[1].replaceAll(",", ""));
}

const TIMELINE = ".messages-timeline-scroll";

/** The timeline row nearest the top of its viewport (by row id), and its offset. */
function readAnchor(selector) {
  const scroller = document.querySelector(selector);
  if (!scroller) return null;
  const box = scroller.getBoundingClientRect();
  for (let y = box.top + 80; y < box.bottom - 80; y += 20) {
    const row = document
      .elementFromPoint(box.left + box.width / 2, y)
      ?.closest("[data-timeline-row-id]");
    if (row && scroller.contains(row))
      return {
        id: row.getAttribute("data-timeline-row-id"),
        top: row.getBoundingClientRect().top - box.top,
      };
  }
  return null;
}

/** Where that row is now, relative to the timeline top, or null when not on screen. */
function locateAnchor({ selector, id }) {
  const scroller = document.querySelector(selector);
  if (!scroller) return null;
  const row = scroller.querySelector(`[data-timeline-row-id="${CSS.escape(id)}"]`);
  if (!row) return null;
  const box = scroller.getBoundingClientRect();
  const top = row.getBoundingClientRect().top - box.top;
  return top > -box.height && top < box.height ? top : null;
}

async function measureRestore(page, timeoutMs) {
  const result = {
    restore_ms: null,
    restore_shift_px: null,
    restore_ok: false,
    restore_reload_ok: false,
  };
  // Mid-thread: two screens away from where the thread opens, so the default
  // landing can never pass for a restored position.
  const landing = await page.evaluate(readAnchor, TIMELINE);
  const scrollAway = () =>
    page.evaluate((selector) => {
      const scroller = document.querySelector(selector);
      const before = scroller.scrollTop;
      const max = scroller.scrollHeight - scroller.clientHeight;
      const screens = 2 * scroller.clientHeight;
      // Only move up. Scrolling down to the live edge saves a follow-end
      // position, which is not a mid-history reading position on reload.
      scroller.scrollTop = Math.max(0, before - screens);
      return { moved: Math.abs(before - scroller.scrollTop), height: scroller.scrollHeight, max };
    }, TIMELINE);
  let { moved, height } = await scrollAway();
  result.restore_mode = "window";
  result.anchor_pages_requested = 0;
  while (moved < 300 && result.anchor_pages_requested < 2) {
    // The opening window fits on screen (one long folded turn): read earlier
    // steps, as a reader going back through a long thread does.
    const earlier = page.getByRole("button", { name: /Load earlier/ }).first();
    if (!(await earlier.count()) || !(await earlier.isEnabled())) break;
    result.anchor_pages_requested++;
    await earlier.click();
    await sleep(1500);
    // Prepending can leave the viewport at either edge. Establish a
    // measured tail first so the following upward movement is real.
    await page.evaluate(async (selector) => {
      const scroller = document.querySelector(selector);
      scroller.scrollTop = scroller.scrollHeight;
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
    }, TIMELINE);
    result.restore_mode = "earlier-page";
    ({ moved, height } = await scrollAway());
  }
  await sleep(800);
  const away = await page.evaluate((selector) => {
    const scroller = document.querySelector(selector);
    return scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
  }, TIMELINE);
  result.anchor_from_end_px = away;
  if (away < 300) return { ...result, restore_error: "reading position too close to live edge" };
  const anchor = await page.evaluate(readAnchor, TIMELINE);
  if (!anchor) return { ...result, restore_error: "no anchor row" };
  if (anchor.id === landing?.id || moved < 300)
    return {
      ...result,
      restore_error: `cannot leave the landing row (moved ${moved}px of ${height}px)`,
    };
  result.anchor_moved_px = moved;
  result.anchor_id = anchor.id;
  result.anchor_top = anchor.top;
  // Leave for home through the app, then come back through history.
  await page.getByRole("link", { name: "Overview" }).first().click();
  await page.waitForFunction((selector) => !document.querySelector(selector), TIMELINE, {
    timeout: timeoutMs,
  });
  await sleep(300);
  const backAt = await page.evaluate(() => performance.now());
  await page.goBack();
  const deadline = Date.now() + timeoutMs;
  let restoredAt = null;
  while (Date.now() < deadline) {
    const top = await page.evaluate(locateAnchor, { selector: TIMELINE, id: anchor.id });
    if (top !== null && Math.abs(top - anchor.top) <= 48) {
      restoredAt = await page.evaluate(() => performance.now());
      break;
    }
    await sleep(25);
  }
  if (restoredAt !== null) {
    result.restore_ok = true;
    result.restore_ms = restoredAt - backAt;
    // Scroll stability: the anchor's largest drift over the next second.
    let shift = 0;
    for (let frame = 0; frame < 20; frame++) {
      const top = await page.evaluate(locateAnchor, { selector: TIMELINE, id: anchor.id });
      shift = Math.max(shift, top === null ? Infinity : Math.abs(top - anchor.top));
      await sleep(50);
    }
    result.restore_shift_px = Number.isFinite(shift) ? shift : null;
  }
  // A reload is a restart of the window: is the reader still there?
  await page.reload();
  await page.waitForSelector(TIMELINE, { timeout: timeoutMs });
  await sleep(2500);
  const top = await page.evaluate(locateAnchor, { selector: TIMELINE, id: anchor.id });
  result.restore_reload_ok = top !== null && Math.abs(top - anchor.top) <= 48;
  return result;
}

async function measureDraft(page, timeoutMs, token) {
  const editor = page.getByTestId("composer-editor").first();
  await editor.waitFor({ timeout: timeoutMs });
  await editor.click();
  await page.keyboard.type(token, { delay: 5 });
  await sleep(600);
  await page.reload();
  const again = page.getByTestId("composer-editor").first();
  await again.waitFor({ timeout: timeoutMs });
  await sleep(1500);
  const kept = ((await again.textContent()) ?? "").includes(token);
  // Leave the fixture as found.
  await again.click();
  await page.keyboard.press("Meta+A");
  await page.keyboard.press("Backspace");
  return { draft_kept: kept };
}

// The warm deep link reloads the document. Measure real sidebar clicks separately.
// A matching URL alone can leave the preceding conversation visible.
async function measureNavigation(page, fixture, row, timeout) {
  await page.reload({ waitUntil: "commit", timeout });
  row.home_warm_tti_ms = await waitInteractive(page, await waitMark(page, "home", timeout));
  const last = fixture.projects;
  const small = (fixture.threads - 1) / last - 1;
  for (const [name, title, turn, id] of [
    ["coordinator_first", "load-bench-1", fixture.bigThreadTurns + 1],
    ["coordinator_next", "load-bench-2", fixture.bigThreadTurns + 2],
    ["coordinator_return", "load-bench-1", fixture.bigThreadTurns + 1],
    ["thread_first", fixture.bigThreadTitle, fixture.bigThreadTurns, fixture.bigThreadId],
    [
      "thread_next",
      `Bench thread ${last}.${small}`,
      1,
      `load-bench-thread-${last - 1}-${small - 1}`,
    ],
    ["thread_return", fixture.bigThreadTitle, fixture.bigThreadTurns, fixture.bigThreadId],
  ]) {
    const link = id
      ? page.locator(".sws-side-row-label").filter({ hasText: title }).first()
      : page.locator("a.sws-side-row").filter({ hasText: title }).first();
    await page.evaluate(() => {
      window.__hc.down = null;
      document.addEventListener(
        "pointerdown",
        (event) => {
          if (event.isTrusted) window.__hc.down = event.timeStamp;
        },
        { capture: true, once: true },
      );
    });
    await link.click({ timeout });
    await page.waitForFunction(
      ({ title, id, marker }) => {
        if (!window.__hc.down) return false;
        if (id) {
          const timeline = document.querySelector(".messages-timeline-scroll");
          return (
            location.pathname.endsWith("/" + id) &&
            timeline?.innerText.includes(marker) &&
            timeline.querySelector(`[data-timeline-row-id*="${id}"]`) &&
            document.querySelector('[data-testid="composer-editor"]')?.isContentEditable
          );
        }
        return (
          document.querySelector(".sws-topbar h1")?.innerText === title &&
          document
            .querySelector('.project-conversation[aria-busy="false"]')
            ?.innerText.includes(marker) &&
          document.querySelector("#project-prompt:enabled:not([readonly])")
        );
      },
      { title, id, marker: `Finished load bench turn ${turn}.` },
      { timeout: 15000 },
    );
    row[name + "_ms"] = await page.evaluate(async () => {
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      return performance.now() - window.__hc.down;
    });
  }
}

async function sample({ browser, build, seedDir, scratch, fixture, index }) {
  const baseDir = NodePath.join(scratch, `${build.name}-${index}`);
  NodeFS.cpSync(seedDir, baseDir, { recursive: true });
  const port = await freePort();
  const server = await startServer({ entry: build.entry, baseDir, port });
  const origin = `http://127.0.0.1:${port}`;
  const row = {
    build: build.name,
    sample: index,
    server_token_ms: server.tokenMs,
    server_ready_ms: server.readyMs,
  };
  const timeoutMs = 120_000;
  const session = { credential: server.credential, cookies: null };
  // Running threads writing while the window opens: held write transactions.
  const stopWriter = options.writerLoad
    ? startWriterLoad(NodePath.join(baseDir, "userdata", "statev2.sqlite"))
    : () => {};
  row.writer_load = Boolean(options.writerLoad);
  try {
    const descriptor = await (await fetch(origin + "/.well-known/studio/environment")).json();
    const threadUrl = `${origin}/${descriptor.environmentId}/${fixture.bigThreadId}`;
    const homeText = ` chats in ${fixture.projects} projects`;

    // Cold home: empty storage, a fresh window.
    const home = await newContext(browser, origin, session);
    try {
      const page = await home.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.addInitScript((text) => window.__hc.watch("home", text), homeText);
      await page.goto(origin + "/", { waitUntil: "commit", timeout: timeoutMs });
      row.home_fmc_ms = await waitMark(page, "home", timeoutMs);
      row.home_tti_ms = await waitInteractive(page, row.home_fmc_ms);
      row.home_chats = await page.evaluate(readHomeCount, homeText);
      if (options.navigation) await measureNavigation(page, fixture, row, timeoutMs);
      // Warm deep link: the same window, its cache now filled.
      await page.addInitScript(
        (text) => window.__hc.watch("thread", text),
        fixture.lastAnswerMarker,
      );
      await page.goto(threadUrl, { waitUntil: "commit", timeout: timeoutMs });
      row.thread_warm_fmc_ms = await waitMark(page, "thread", timeoutMs);
      row.page_errors = errors.length;
    } finally {
      await home.close();
    }

    // Cold deep link: a restored window opening straight on the long thread.
    const thread = await newContext(browser, origin, session);
    try {
      const page = await thread.newPage();
      page.on("pageerror", () => row.page_errors++);
      await page.addInitScript(
        (text) => window.__hc.watch("thread", text),
        fixture.lastAnswerMarker,
      );
      await page.goto(threadUrl, { waitUntil: "commit", timeout: timeoutMs });
      row.thread_cold_fmc_ms = await waitMark(page, "thread", timeoutMs);
      row.thread_cold_tti_ms = await waitInteractive(page, row.thread_cold_fmc_ms);
      Object.assign(row, await measureRestore(page, timeoutMs));
      Object.assign(row, await measureDraft(page, timeoutMs, `hc-draft-${build.name}-${index}`));
    } finally {
      await thread.close();
    }
  } catch (error) {
    row.error = String(error?.message ?? error).slice(0, 500);
  } finally {
    stopWriter();
    await stopServer(server.child);
    if (!options.keep) NodeFS.rmSync(baseDir, { recursive: true, force: true });
  }
  return row;
}

const options = parseArgs(process.argv.slice(2));
const METRICS = [
  ...(options.navigation
    ? [
        "home_warm_tti_ms",
        "coordinator_first_ms",
        "coordinator_next_ms",
        "coordinator_return_ms",
        "thread_first_ms",
        "thread_next_ms",
        "thread_return_ms",
      ]
    : []),
  "server_token_ms",
  "server_ready_ms",
  "home_fmc_ms",
  "home_tti_ms",
  "thread_warm_fmc_ms",
  "thread_cold_fmc_ms",
  "thread_cold_tti_ms",
  "restore_ms",
  "restore_shift_px",
];
const RATES = ["restore_ok", "restore_reload_ok", "draft_kept"];

function summarize(rows, builds) {
  const byBuild = Object.fromEntries(builds.map((build) => [build.name, []]));
  for (const row of rows) byBuild[row.build].push(row);
  const summary = { builds: {}, deltas: {} };
  for (const [name, list] of Object.entries(byBuild)) {
    const entry = { samples: list.length, errors: list.filter((row) => row.error).length };
    for (const metric of METRICS) entry[metric] = median(list.map((row) => row[metric]));
    for (const rate of RATES)
      entry[rate] = `${list.filter((row) => row[rate] === true).length}/${list.length}`;
    entry.home_chats = [...new Set(list.map((row) => row.home_chats))];
    summary.builds[name] = entry;
  }
  const [base, ...others] = builds.map((build) => build.name);
  for (const other of others) {
    summary.deltas[other] = {};
    for (const metric of METRICS) {
      // Pair by sample index: both builds ran back to back in that slot.
      const indexes = [...new Set(rows.map((row) => row.sample))].sort((a, b) => a - b);
      const pick = (name) =>
        indexes.map(
          (index) => rows.find((row) => row.build === name && row.sample === index)?.[metric],
        );
      const delta = pairedDelta(pick(base), pick(other));
      // A verdict needs 6+ pairs, an interval clear of zero, and an effect of at
      // least 5% of the baseline median (A/A runs on a loaded machine move ~3%).
      const baseMedian = summary.builds[base][metric];
      const big = Math.abs(delta.median ?? 0) >= Math.max(0.05 * Math.abs(baseMedian ?? 0), 1);
      delta.verdict =
        delta.n < 6 || !big
          ? "noise"
          : delta.high !== null && delta.high < 0
            ? "better"
            : delta.low !== null && delta.low > 0
              ? "worse"
              : "noise";
      summary.deltas[other][metric] = delta;
    }
  }
  return summary;
}

async function main() {
  NodeFS.mkdirSync(options.out, { recursive: true });
  const scratch = NodeFS.mkdtempSync(NodePath.join(options.out, "state-"));
  const seedDir = NodePath.join(scratch, "seed");
  log(`seeding ${options.scale} into ${seedDir}`);
  process.env.STUDIO_BENCH_NAVIGATION = options.navigation ? "1" : "0";
  const fixture = seed(options.appRoot, seedDir, options.scale);
  log(`seeded ${fixture.threads} threads, ${fixture.events} events in ${fixture.seedMs} ms`);
  const playwright = loadPlaywright(options.appRoot);
  const launch = () =>
    playwright.chromium.launch({
      headless: true,
      ...(process.env.STUDIO_TEST_CHROMIUM
        ? { executablePath: process.env.STUDIO_TEST_CHROMIUM }
        : {}),
    });
  let browser = await launch();
  let relaunches = 0;
  const rows = [];
  const samplesFile = NodePath.join(options.out, "samples.jsonl");
  try {
    for (let index = 0; index < options.samples; index++) {
      // ABBA order: neither build always runs first on a warming machine.
      const order = index % 2 === 0 ? options.builds : [...options.builds].reverse();
      for (const build of order) {
        // A crashed browser would fail every later sample; start a new one.
        if (!browser.isConnected()) {
          relaunches++;
          log(`browser disconnected; relaunching (${relaunches})`);
          browser = await launch();
        }
        const row = await sample({ browser, build, seedDir, scratch, fixture, index });
        row.loadavg = machine().loadavg[0];
        rows.push(row);
        NodeFS.appendFileSync(samplesFile, JSON.stringify(row) + "\n");
        log(
          `${build.name}#${index} ready ${Math.round(row.server_ready_ms)} home ${Math.round(row.home_fmc_ms)} thread ${Math.round(row.thread_cold_fmc_ms)} restore ${row.restore_ok} reload ${row.restore_reload_ok} draft ${row.draft_kept}${row.error ? ` ERROR ${row.error}` : ""}`,
        );
      }
    }
  } finally {
    await browser.close().catch(() => {});
    if (!options.keep) NodeFS.rmSync(scratch, { recursive: true, force: true });
  }
  const summary = {
    navigation: Boolean(options.navigation),
    scale: options.scale,
    fixture,
    samples: options.samples,
    browserRelaunches: relaunches,
    builds: options.builds,
    machine: machine(),
    result: summarize(rows, options.builds),
  };
  NodeFS.writeFileSync(
    NodePath.join(options.out, "summary.json"),
    JSON.stringify(summary, null, 2),
  );
  console.log(JSON.stringify(summary.result, null, 2));
  if (
    options.navigation &&
    rows.some(
      (row) =>
        row.error ||
        row.page_errors ||
        row.home_chats !== fixture.threads ||
        RATES.some((key) => !row[key]) ||
        METRICS.some((key) => !Number.isFinite(row[key])),
    )
  ) {
    process.exitCode = 1;
  }
}

await main();
