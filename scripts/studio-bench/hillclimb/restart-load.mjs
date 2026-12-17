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
// --switch-loop measures what the owner feels, per phase (idle, and with
// --streaming-threads N other threads streaming through the server's own sink):
// cold/warm/return/big-thread switches, composer focus, first-key and typing latency,
// window refocus (also after a simulated 2-minute hide), renderer long tasks and heap,
// server event-loop delay and SQL time, websocket traffic. Definitions are in
// switchLoop.mjs and in summary.json. With --switch-loop the older cold deep link,
// restore and draft checks run only with --legacy. --scale heavy (the owner-shaped
// fixture) implies --switch-loop, and there --writer-load means the streaming phase.
// --phases owner runs the owner phase (ownerPhase.mjs) on --scale owner (implied): the
// background sweeps over 4,700 active threads, 5 unreachable saved environments and the
// pull request loop over 150 worktrees, with a session-check probe, one thread open per
// second and 20 window refocus cycles. Its server gets a home that cannot reach the
// network (lib.mjs ownerHome). Options: --owner-seconds 200, --owner-opens 90,
// --owner-focus-cycles 20, --owner-stream-rate 1, --owner-stream-threads 2,
// --owner-rpc-interval 75 (ms).
// Results: <out>/samples.jsonl (one row per sample and build) and <out>/summary.json
// with medians and paired deltas against the first build (95% bootstrap interval).
// The browser is always headless. The builds must share this checkout's lockfile.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import {
  copySeed,
  freePort,
  loadPlaywright,
  log,
  machine,
  median,
  ownerHome,
  pairedDelta,
  probe,
  seed,
  sleep,
  startServer,
  startWriterLoad,
  stopServer,
} from "./lib.mjs";
import {
  DEFINITIONS_NOTE,
  measurePhase,
  navigationPlan,
  streamingPlan,
  switchInstrumentation,
} from "./switchLoop.mjs";
import { OWNER_METRICS, OWNER_NETWORK_FIELDS, measureOwnerPhase } from "./ownerPhase.mjs";

const here = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const root = NodePath.resolve(here, "../../..");

function parseArgs(argv) {
  const options = {
    builds: [],
    scale: "small",
    samples: 6,
    out: null,
    appRoot: root,
    keep: false,
    phases: ["idle", "streaming"],
    streamingThreads: 5,
    streamRate: 2.5,
    owner: {
      seconds: 200,
      opens: 90,
      focusCycles: 20,
      streamRate: 1,
      streamThreads: 2,
      rpcIntervalMs: 75,
    },
  };
  let scaleGiven = false;
  for (let index = 0; index < argv.length; index++) {
    const flag = argv[index];
    const value = () => argv[++index];
    if (flag === "--build") {
      const [name, ...rest] = value().split("=");
      options.builds.push({ name, entry: NodePath.resolve(rest.join("=")) });
    } else if (flag === "--scale") {
      options.scale = value();
      scaleGiven = true;
    } else if (flag === "--owner-seconds") options.owner.seconds = Number(value());
    else if (flag === "--owner-opens") options.owner.opens = Number(value());
    else if (flag === "--owner-focus-cycles") options.owner.focusCycles = Number(value());
    else if (flag === "--owner-stream-rate") options.owner.streamRate = Number(value());
    else if (flag === "--owner-stream-threads") options.owner.streamThreads = Number(value());
    else if (flag === "--owner-rpc-interval") options.owner.rpcIntervalMs = Number(value());
    else if (flag === "--samples") options.samples = Number(value());
    else if (flag === "--navigation") options.navigation = true;
    else if (flag === "--out") options.out = NodePath.resolve(value());
    else if (flag === "--app-root") options.appRoot = NodePath.resolve(value());
    else if (flag === "--keep-state") options.keep = true;
    else if (flag === "--writer-load") options.writerLoad = true;
    else if (flag === "--switch-loop") options.switchLoop = true;
    else if (flag === "--seed-from") options.seedFrom = NodePath.resolve(value());
    else if (flag === "--legacy") options.legacy = true;
    else if (flag === "--phases") options.phases = value().split(",").filter(Boolean);
    else if (flag === "--streaming-threads") options.streamingThreads = Number(value());
    else if (flag === "--stream-rate") options.streamRate = Number(value());
    else throw new Error(`Unknown flag ${flag}`);
  }
  if (options.builds.length < 1) throw new Error("Pass at least one --build name=path");
  if (!options.out) throw new Error("Pass --out <directory outside the repository>");
  // The heavy fixture exists for the switch loop; there --writer-load means the
  // streaming phase (the cross-process writer would only block the server's own writes).
  if (options.phases.includes("owner")) {
    if (!scaleGiven) options.scale = "owner";
    if (options.scale !== "owner") throw new Error("--phases owner runs on --scale owner");
  }
  if (options.scale === "heavy" || options.scale === "owner") options.switchLoop = true;
  if (options.switchLoop && options.writerLoad) {
    options.writerLoad = false;
    if (!options.phases.includes("streaming")) options.phases.push("streaming");
  }
  if (options.phases.some((phase) => !["idle", "streaming", "owner"].includes(phase)))
    throw new Error("--phases takes idle, streaming and/or owner");
  if (options.streamingThreads < 1)
    options.phases = options.phases.filter((p) => p !== "streaming");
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
  await context.addInitScript(switchInstrumentation);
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
      // Toward whichever end of the loaded window has more room, up to two screens.
      scroller.scrollTop =
        before >= max - before ? Math.max(0, before - screens) : Math.min(max, before + screens);
      return { moved: Math.abs(before - scroller.scrollTop), height: scroller.scrollHeight, max };
    }, TIMELINE);
  let { moved, height } = await scrollAway();
  result.restore_mode = "window";
  if (moved < 300) {
    // The opening window fits on screen (one long folded turn): read earlier
    // steps, as a reader going back through a long thread does.
    const earlier = page.getByRole("button", { name: /Load earlier/ }).first();
    if ((await earlier.count()) > 0) {
      await earlier.click();
      await sleep(1500);
      result.restore_mode = "earlier-page";
      ({ moved, height } = await scrollAway());
    }
  }
  await sleep(800);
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
  // The heavy fixture reports its coordinator turn counts and newest threads.
  const coordinatorTurn = (project) =>
    fixture.coordinatorTurns?.[project] ?? fixture.bigThreadTurns + project + 1;
  const next = fixture.recentThreads?.[0] ?? {
    title: `Bench thread ${last}.${small}`,
    id: `load-bench-thread-${last - 1}-${small - 1}`,
    turns: 1,
  };
  for (const [name, title, turn, id] of [
    ["coordinator_first", "load-bench-1", coordinatorTurn(0)],
    ["coordinator_next", "load-bench-2", coordinatorTurn(1)],
    ["coordinator_return", "load-bench-1", coordinatorTurn(0)],
    ["thread_first", fixture.bigThreadTitle, fixture.bigThreadTurns, fixture.bigThreadId],
    ["thread_next", next.title, next.turns, next.id],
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
            timeline.querySelector(`[data-timeline-row-id*="${id}:"]`) &&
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
  copySeed(seedDir, baseDir);
  const port = await freePort();
  const probePort = options.switchLoop ? await freePort() : null;
  const owner = options.phases.includes("owner") && options.switchLoop;
  const server = await startServer({
    entry: build.entry,
    baseDir,
    port,
    probePort,
    // No git transport, a gh stub without a login, no hosted services (lib.mjs).
    setupHome: owner ? ownerHome : null,
    // Every span is written (sample rate 1); keep the whole phase's trace on disk.
    // The probe counts spawns and refuses non-loopback connects only in this phase.
    extraEnv: owner
      ? {
          STUDIO_TRACE_MAX_BYTES: String(256 << 20),
          STUDIO_TRACE_MAX_FILES: "20",
          PERSI_BENCH_PROBE_OWNER: "1",
        }
      : {},
  });
  const origin = `http://127.0.0.1:${port}`;
  const row = {
    build: build.name,
    sample: index,
    server_token_ms: server.tokenMs,
    server_ready_ms: server.readyMs,
    page_errors: 0,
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
    const legacy = !options.switchLoop || options.legacy;

    // Cold home: empty storage, a fresh window.
    const home = await newContext(browser, origin, session);
    try {
      const page = await home.newPage();
      page.on("pageerror", () => row.page_errors++);
      await page.addInitScript((text) => window.__hc.watch("home", text), homeText);
      await page.goto(origin + "/", { waitUntil: "commit", timeout: timeoutMs });
      row.home_fmc_ms = await waitMark(page, "home", timeoutMs);
      row.home_tti_ms = await waitInteractive(page, row.home_fmc_ms);
      row.home_chats = await page.evaluate((text) => {
        const match = document.body.innerText.match(new RegExp(`(\\d+)${text}`));
        return match ? Number(match[1]) : null;
      }, homeText);
      if (options.navigation) await measureNavigation(page, fixture, row, timeoutMs);
      if (legacy) {
        // Warm deep link: the same window, its cache now filled.
        await page.addInitScript(
          (text) => window.__hc.watch("thread", text),
          fixture.lastAnswerMarker,
        );
        await page.goto(threadUrl, { waitUntil: "commit", timeout: timeoutMs });
        row.thread_warm_fmc_ms = await waitMark(page, "thread", timeoutMs);
      }
    } finally {
      await home.close();
    }

    if (legacy) {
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
    }

    if (options.switchLoop) {
      if (options.phases.includes("streaming") && !(await probe(probePort, "/writer")).writer)
        throw new Error(
          `${build.name} has no BenchEventWriter: streaming needs it (ab.sh overlays it)`,
        );
      const streamingThreads = streamingPlan(fixture, options.streamingThreads);
      const plan = navigationPlan(fixture, streamingThreads);
      // Alternate the phase order by sample so neither phase always gets a cold server.
      const phases = index % 2 === 0 ? options.phases : [...options.phases].reverse();
      row.phase_order = phases.join(",");
      for (const phase of phases) {
        const context = await newContext(browser, origin, session);
        try {
          const result =
            phase === "owner"
              ? await measureOwnerPhase({
                  context,
                  origin,
                  fixture,
                  plan,
                  probePort,
                  appRoot: options.appRoot,
                  tag: `${build.name}-${index}-owner`,
                  homeText,
                  waitMark,
                  waitInteractive,
                  timeoutMs,
                  session,
                  baseDir,
                  settings: options.owner,
                })
              : await measurePhase({
                  context,
                  origin,
                  fixture,
                  plan,
                  streamingThreads,
                  streaming: phase === "streaming",
                  probePort,
                  appRoot: options.appRoot,
                  rate: options.streamRate,
                  tag: `${build.name}-${index}-${phase}`,
                  homeText,
                  waitMark,
                  waitInteractive,
                  timeoutMs,
                });
          if (phase === "owner")
            for (const field of OWNER_NETWORK_FIELDS)
              if (result[field] !== 0)
                log(`WARNING ${build.name}#${index}: ${field} = ${JSON.stringify(result[field])}`);
          row.page_errors += result.page_errors;
          for (const [key, value] of Object.entries(result))
            if (key !== "page_errors") row[`${key}@${phase}`] = value;
        } finally {
          await context.close();
        }
      }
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
const LEGACY_METRICS = [
  "thread_warm_fmc_ms",
  "thread_cold_fmc_ms",
  "thread_cold_tti_ms",
  "restore_ms",
  "restore_shift_px",
];
// Per-phase metrics of --switch-loop, lower is better for every one of them.
const PHASE_METRICS = [
  "thread_switch_cold_mean_ms",
  "thread_switch_cold_commit_mean_ms",
  "thread_switch_warm_mean_ms",
  "thread_switch_warm_commit_mean_ms",
  "thread_return_mean_ms",
  "thread_return_commit_mean_ms",
  "big_thread_open_mean_ms",
  "big_thread_open_commit_mean_ms",
  "focus_mean_ms",
  "first_key_mean_ms",
  "typing_mean_ms",
  "window_refocus_mean_ms",
  "window_refocus_evicted_mean_ms",
  "thread_switch_after_hide_mean_ms",
  "thread_switch_cold_ms",
  "thread_switch_cold_commit_ms",
  "thread_switch_cold_p90_ms",
  "thread_switch_warm_ms",
  "thread_switch_warm_commit_ms",
  "thread_switch_warm_p90_ms",
  "thread_return_ms",
  "thread_return_commit_ms",
  "thread_return_p90_ms",
  "big_thread_open_ms",
  "big_thread_open_commit_ms",
  "big_thread_open_p90_ms",
  "focus_ms",
  "focus_p90_ms",
  "focus_miss_count",
  "first_key_ms",
  "first_key_p90_ms",
  "first_key_slow_share",
  "first_key_lost_count",
  "typing_p90_ms",
  "window_refocus_ms",
  "window_refocus_evicted_ms",
  "thread_switch_after_hide_ms",
  "longtask_ms_per_min",
  "longtask_count_per_min",
  "heap_mb",
  "server_eld_p50_ms",
  "server_eld_p99_ms",
  "server_eld_max_ms",
  "server_sql_statements",
  "server_sql_ms",
  "shell_frames_per_s",
  "ws_frames_per_s",
  "ws_kb_per_s",
];
const legacyOn = !options.switchLoop || options.legacy;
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
  ...(legacyOn ? LEGACY_METRICS : []),
  ...(options.switchLoop
    ? options.phases.flatMap((phase) =>
        (phase === "owner" ? OWNER_METRICS : PHASE_METRICS).map((metric) => `${metric}@${phase}`),
      )
    : []),
];
const RATES = legacyOn ? ["restore_ok", "restore_reload_ok", "draft_kept"] : [];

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
      // The noise floor: half the interval's width, also as a share of the base median.
      if (delta.low !== null && delta.high !== null) {
        delta.half_width = (delta.high - delta.low) / 2;
        delta.half_width_pct = baseMedian
          ? Math.round((1000 * delta.half_width) / Math.abs(baseMedian)) / 10
          : null;
        delta.detects_10pct = delta.half_width_pct !== null && delta.half_width_pct < 10;
      }
      summary.deltas[other][metric] = delta;
    }
  }
  return summary;
}

async function main() {
  NodeFS.mkdirSync(options.out, { recursive: true });
  const scratch = NodeFS.mkdtempSync(NodePath.join(options.out, "state-"));
  const seedDir = NodePath.join(scratch, "seed");
  let fixture;
  if (options.seedFrom) {
    // A seed this harness wrote before (it keeps fixture.json next to the state).
    fixture = JSON.parse(
      NodeFS.readFileSync(NodePath.join(options.seedFrom, "fixture.json"), "utf8"),
    );
    if (
      fixture.scale !== options.scale ||
      Boolean(fixture.navigation) !== Boolean(options.navigation)
    )
      throw new Error(`--seed-from holds ${fixture.scale} (navigation ${fixture.navigation})`);
    copySeed(options.seedFrom, seedDir);
    log(`reusing seed ${options.seedFrom}`);
  } else {
    log(`seeding ${options.scale} into ${seedDir}`);
    process.env.STUDIO_BENCH_NAVIGATION = options.navigation ? "1" : "0";
    fixture = {
      ...seed(options.appRoot, seedDir, options.scale),
      navigation: Boolean(options.navigation),
    };
    NodeFS.writeFileSync(NodePath.join(seedDir, "fixture.json"), JSON.stringify(fixture));
    log(`seeded ${fixture.threads} threads, ${fixture.events} events in ${fixture.seedMs} ms`);
  }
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
        const round = (key) => (Number.isFinite(row[key]) ? Math.round(row[key]) : row[key]);
        log(
          `${build.name}#${index} ready ${round("server_ready_ms")} home ${round("home_fmc_ms")}` +
            (options.switchLoop
              ? options.phases
                  .map((phase) =>
                    phase === "owner"
                      ? ` | owner: rpc p99 ${round("rpc_probe_p99_ms@owner")} max ${round("rpc_probe_max_ms@owner")} open p90 ${round("thread_open_under_load_p90_ms@owner")} refocus attempts ${row["refocus_reconnect_attempts@owner"]} longtask ${round("refocus_reconnect_longtask_ms@owner")} pr rounds ${row["pr_sync_rounds@owner"]} git/min ${round("pr_sync_git_spawns_per_min@owner")} shell read ${round("owner_shell_read_ms@owner")}`
                      : ` | ${phase}: cold ${round(`thread_switch_cold_ms@${phase}`)} return ${round(`thread_return_ms@${phase}`)} focus ${round(`focus_ms@${phase}`)} key ${round(`first_key_ms@${phase}`)} eld99 ${round(`server_eld_p99_ms@${phase}`)} shell/s ${row[`shell_frames_per_s@${phase}`]?.toFixed?.(1)}`,
                  )
                  .join("")
              : ` thread ${round("thread_cold_fmc_ms")} restore ${row.restore_ok}`) +
            (row.error ? ` ERROR ${row.error}` : ""),
        );
      }
    }
  } finally {
    await browser.close().catch(() => {});
    if (!options.keep) NodeFS.rmSync(scratch, { recursive: true, force: true });
  }
  const summary = {
    navigation: Boolean(options.navigation),
    switchLoop: Boolean(options.switchLoop),
    phases: options.switchLoop ? options.phases : [],
    streamingThreads: options.switchLoop ? options.streamingThreads : 0,
    streamRate: options.streamRate,
    owner: options.phases.includes("owner") ? options.owner : undefined,
    scale: options.scale,
    fixture: { ...fixture, recentThreads: fixture.recentThreads?.length },
    samples: options.samples,
    browserRelaunches: relaunches,
    builds: options.builds,
    // The seeder and stream driver's tree; ab.sh's export carries its SHA in the marker.
    harness: {
      appRoot: options.appRoot,
      key: NodeFS.existsSync(NodePath.join(options.appRoot, ".persi-bench-built"))
        ? NodeFS.readFileSync(NodePath.join(options.appRoot, ".persi-bench-built"), "utf8").trim()
        : null,
    },
    machine: machine(),
    definitions: options.switchLoop ? DEFINITIONS_NOTE : undefined,
    result: summarize(rows, options.builds),
  };
  NodeFS.writeFileSync(
    NodePath.join(options.out, "summary.json"),
    JSON.stringify(summary, null, 2),
  );
  console.log(JSON.stringify(summary.result, null, 2));
  const switchMetric = (key) => key.includes("@");
  // The overview counts a bounded set of chats on the heavy fixture: require the same
  // count in every sample there, and every seeded thread elsewhere.
  const expectedChats = fixture.recentThreads ? rows[0]?.home_chats : fixture.threads;
  if (
    (options.navigation || options.switchLoop) &&
    rows.some(
      (row) =>
        row.error ||
        row.page_errors ||
        !row.home_chats ||
        row.home_chats !== expectedChats ||
        RATES.some((key) => !row[key]) ||
        METRICS.some((key) => !switchMetric(key) && !Number.isFinite(row[key])),
    )
  ) {
    process.exitCode = 1;
  }
}

await main();
