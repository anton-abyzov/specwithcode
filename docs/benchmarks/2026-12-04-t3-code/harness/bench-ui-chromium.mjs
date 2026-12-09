#!/usr/bin/env node
/**
 * Reproducible Headless Chromium UI Benchmark Harness
 * Measures B2a (cold web load empty DB), B2b (cold web load 500-thread DB),
 * B7b (500-thread sidebar DOM count, scroll main-thread cost & long tasks),
 * and B8 (thread switch click-to-paint & long tasks).
 *
 * Strictly headless Chromium; labels UI metrics honestly as headless Chromium
 * main-thread cost / long tasks / click-to-paint (not 120 Hz GPU compositor frames).
 */
import { spawn, execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const SCRATCH = process.env.BENCH_SCRATCH || path.join(os.tmpdir(), "specwithcode-speed-bench");
// A SpecWithCode checkout with dependencies installed; ws and playwright-core are loaded from it.
const CHECKOUT = process.env.BENCH_CHECKOUT || process.cwd();
const SW_APP = path.join(SCRATCH, "SpecWithCode-isolated.app");
const T3_APP = path.join(SCRATCH, "t3code/desktop/T3 Code (Beta).app");
const OUT_FILE = path.join(SCRATCH, "results-ui-chromium.json");

const CHROME_BIN = path.join(
  os.homedir(),
  "Library/Caches/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell",
);
const PW_PATH = path.join(
  CHECKOUT,
  "node_modules/.pnpm/playwright-core@1.60.0/node_modules/playwright-core/index.mjs",
);
const { chromium } = await import(PW_PATH);

const TARGETS = {
  specwithcode: {
    cmd: [
      path.join(SW_APP, "Contents/MacOS/SpecWithCode"),
      path.join(SW_APP, "Contents/Resources/app.asar/apps/server/dist/bin.mjs"),
    ],
    env: { ELECTRON_RUN_AS_NODE: "1" },
  },
  t3code: {
    cmd: [
      path.join(T3_APP, "Contents/MacOS/T3 Code (Beta)"),
      path.join(T3_APP, "Contents/Resources/app.asar/apps/server/dist/bin.mjs"),
    ],
    env: {
      ELECTRON_RUN_AS_NODE: "1",
      NODE_COMPILE_CACHE: path.join(T3_APP, "Contents/Resources/server-compile-cache"),
    },
  },
};

function stats(arr) {
  if (!arr.length) return { n: 0 };
  const s = [...arr].sort((a, b) => a - b);
  const sum = s.reduce((a, b) => a + b, 0);
  const pct = (p) => s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))];
  const mid = Math.floor(s.length / 2);
  const median = s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  return {
    n: s.length,
    min: Number(s[0].toFixed(2)),
    median: Number(median.toFixed(2)),
    mean: Number((sum / s.length).toFixed(2)),
    p95: Number(pct(95).toFixed(2)),
    max: Number(s[s.length - 1].toFixed(2)),
    samples: s.map((v) => Number(v.toFixed(2))),
  };
}

// BENCH_PORT_BASE moves the local ports when another run already holds them.
let portCounter = Number(process.env.BENCH_PORT_BASE || 49200) + 400;
async function startServer(key, baseDir, { reset = false } = {}) {
  const t = TARGETS[key];
  if (reset) fs.rmSync(baseDir, { recursive: true, force: true });
  fs.mkdirSync(baseDir, { recursive: true });
  const port = portCounter++;
  const proc = spawn(
    t.cmd[0],
    [
      ...t.cmd.slice(1),
      "serve",
      "--no-browser",
      "--host",
      "127.0.0.1",
      "--port",
      String(port),
      "--base-dir",
      baseDir,
    ],
    { env: { ...process.env, ...t.env }, stdio: ["ignore", "pipe", "pipe"] },
  );
  let buf = "";
  const token = await new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`${key} start timeout: ${buf.slice(-400)}`)),
      25000,
    );
    const onData = (c) => {
      buf += c.toString();
      const m = buf.match(/Token:\s*(\S+)/);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    };
    proc.stdout.on("data", onData);
    proc.stderr.on("data", onData);
  });
  const deadline = performance.now() + 15000;
  while (performance.now() < deadline) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(500) });
      if (r.status === 200) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 20));
  }
  const authRes = await fetch(`http://127.0.0.1:${port}/api/auth/browser-session`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: `http://127.0.0.1:${port}` },
    body: JSON.stringify({ credential: token }),
  });
  const setCookie = authRes.headers.get("set-cookie");
  const cookiePair = setCookie.split(";")[0];
  const eqIdx = cookiePair.indexOf("=");
  const cookieName = cookiePair.slice(0, eqIdx);
  const cookieValue = cookiePair.slice(eqIdx + 1);
  return { proc, port, token, cookieName, cookieValue };
}

async function stopServer(proc) {
  if (!proc || proc.exitCode !== null) return;
  proc.kill("SIGTERM");
  await new Promise((r) => {
    const t = setTimeout(() => {
      try {
        proc.kill("SIGKILL");
      } catch {}
      r();
    }, 3000);
    proc.once("exit", () => {
      clearTimeout(t);
      r();
    });
  });
}

async function measureColdLoad(browser, srv, { expectThreadText = null } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addCookies([
    { name: srv.cookieName, value: srv.cookieValue, domain: "127.0.0.1", path: "/" },
  ]);
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Network.enable");
  let httpBytes = 0;
  let wsBytes = 0;
  cdp.on("Network.loadingFinished", (ev) => {
    httpBytes += ev.encodedDataLength || 0;
  });
  cdp.on("Network.webSocketFrameReceived", (ev) => {
    wsBytes += ev.response?.payloadData ? Buffer.byteLength(ev.response.payloadData, "utf8") : 0;
  });

  await page.addInitScript(() => {
    window.__longTasks = [];
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          window.__longTasks.push({ start: e.startTime, duration: e.duration });
        }
      }).observe({ type: "longtask", buffered: true });
    } catch {}
  });

  const t0 = performance.now();
  await page.goto(`http://127.0.0.1:${srv.port}/`, { waitUntil: "domcontentloaded" });
  const dclMs = performance.now() - t0;

  if (expectThreadText) {
    await page.waitForFunction(
      (needle) => document.body && document.body.innerText.includes(needle),
      expectThreadText,
      { timeout: 15000 },
    );
  } else {
    await page.waitForFunction(
      () => document.querySelectorAll("button, a, [role='button'], aside, nav").length >= 3,
      { timeout: 15000 },
    );
  }
  await page.evaluate(
    () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
  );
  const readyMs = performance.now() - t0;

  const perf = await page.evaluate(() => {
    const fcp = performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? null;
    const domNodes = document.querySelectorAll("*").length;
    const longTasks = window.__longTasks || [];
    const tbtMs = longTasks.reduce((acc, t) => acc + Math.max(0, t.duration - 50), 0);
    return { fcp, domNodes, longTaskCount: longTasks.length, tbtMs };
  });
  const heap = await cdp.send("Runtime.getHeapUsage").catch(() => ({ usedSize: 0 }));

  await ctx.close();
  return {
    dclMs,
    fcpMs: perf.fcp,
    readyMs,
    httpBytes,
    wsBytes,
    totalWireBytes: httpBytes + wsBytes,
    domNodes: perf.domNodes,
    longTaskCount: perf.longTaskCount,
    tbtMs: perf.tbtMs,
    jsHeapMb: Number(((heap.usedSize || 0) / (1024 * 1024)).toFixed(2)),
  };
}

async function measureSidebarAndSwitch(browser, srv, appKey) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addCookies([
    { name: srv.cookieName, value: srv.cookieValue, domain: "127.0.0.1", path: "/" },
  ]);
  const page = await ctx.newPage();
  await page.addInitScript(() => {
    window.__longTasks = [];
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          window.__longTasks.push({ start: e.startTime, duration: e.duration });
        }
      }).observe({ type: "longtask", buffered: true });
    } catch {}
  });

  await page.goto(`http://127.0.0.1:${srv.port}/`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(
    () => document.body && document.body.innerText.includes("Workspace Thread #499"),
    { timeout: 15000 },
  );
  // If there's a "Show more" / "Show all" button in sidebar, note it and click it to test full 500-thread list
  const showMoreClicked = await page.evaluate(() => {
    const btns = [...document.querySelectorAll("button")];
    const more = btns.find((b) => /show (all|more)|\+\d+ more/i.test(b.innerText || ""));
    if (more) {
      more.click();
      return more.innerText.trim();
    }
    return null;
  });
  await page.waitForTimeout(500);

  const domInfo = await page.evaluate(() => {
    const allNodes = document.querySelectorAll("*").length;
    const threadNodes = [
      ...document.querySelectorAll("a, button, [role='button'], [role='listitem'], li"),
    ].filter((el) => /Workspace Thread #|Bench Thread /.test(el.textContent || "")).length;
    const sidebar =
      [...document.querySelectorAll("aside, nav, [data-sidebar], [class*='sidebar']")].find(
        (el) => el.scrollHeight > el.clientHeight + 20,
      ) ||
      [...document.querySelectorAll("div")].find(
        (el) =>
          el.scrollHeight > el.clientHeight + 200 && el.clientWidth > 150 && el.clientWidth < 450,
      );
    return {
      allNodes,
      threadNodes,
      sidebarFound: Boolean(sidebar),
      sidebarScrollHeight: sidebar ? sidebar.scrollHeight : 0,
      sidebarClientHeight: sidebar ? sidebar.clientHeight : 0,
    };
  });

  // Scroll benchmark (30 steps: 15 down, 15 back up, clamped to actual max scroll range)
  await page.evaluate(() => {
    window.__longTasks = [];
  });
  const scrollRes = await page.evaluate(async () => {
    const sidebar =
      [...document.querySelectorAll("aside, nav, [data-sidebar], [class*='sidebar']")].find(
        (el) => el.scrollHeight > el.clientHeight + 20,
      ) ||
      [...document.querySelectorAll("div")].find(
        (el) =>
          el.scrollHeight > el.clientHeight + 200 && el.clientWidth > 150 && el.clientWidth < 450,
      );
    if (!sidebar) return { error: "no scrollable sidebar found" };
    const maxScrollTop = Math.max(0, sidebar.scrollHeight - sidebar.clientHeight);
    const deltas = [];
    let clampedSteps = 0;
    for (let i = 0; i < 30; i++) {
      const requested = i < 15 ? (i + 1) * 250 : Math.max(0, (30 - i - 1) * 250);
      if (requested > maxScrollTop) clampedSteps++;
      const t0 = performance.now();
      sidebar.scrollTop = requested;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      deltas.push(performance.now() - t0);
    }
    const longTasks = window.__longTasks || [];
    const tbtMs = longTasks.reduce((acc, t) => acc + Math.max(0, t.duration - 50), 0);
    return {
      deltas,
      maxScrollTop,
      requestedMaxScrollPx: 3750,
      clampedSteps,
      longTaskCount: longTasks.length,
      tbtMs: Number(tbtMs.toFixed(2)),
    };
  });

  return {
    ctx,
    page,
    showMoreClicked,
    domInfo,
    scrollFrameDeltaMs: scrollRes.deltas ? stats(scrollRes.deltas) : scrollRes,
    scrollMaxRangePx: scrollRes.maxScrollTop ?? null,
    scrollRequestedMaxPx: scrollRes.requestedMaxScrollPx ?? null,
    scrollClampedSteps: scrollRes.clampedSteps ?? null,
    scrollLongTasks: scrollRes.longTaskCount ?? null,
    scrollTbtMs: scrollRes.tbtMs ?? null,
  };
}

async function measureInterleavedThreadSwitches(swSession, t3Session, targetTitles) {
  const out = {
    specwithcode: {
      verifiedMs: [],
      longTasksPerSwitch: [],
      tbtMsPerSwitch: [],
      samples: [],
      failedCount: 0,
    },
    t3code: {
      verifiedMs: [],
      longTasksPerSwitch: [],
      tbtMsPerSwitch: [],
      samples: [],
      failedCount: 0,
    },
  };
  const sessions = { specwithcode: swSession.page, t3code: t3Session.page };

  for (let i = 0; i < targetTitles.length; i++) {
    const title = targetTitles[i];
    const order = i % 2 === 0 ? ["specwithcode", "t3code"] : ["t3code", "specwithcode"];
    for (const app of order) {
      const page = sessions[app];
      const loc = page.locator("a, button, [role='button']").filter({ hasText: title }).first();
      await page.evaluate(() => {
        window.__longTasks = [];
      });
      const prevUrl = page.url();
      const t0 = performance.now();
      let verified = false;
      let error = null;
      let dt = null;
      try {
        await loc.scrollIntoViewIfNeeded({ timeout: 3000 });
        await loc.click({ timeout: 5000 });
        await page.waitForFunction((u) => window.location.href !== u, prevUrl, { timeout: 5000 });
        // Verify the clicked thread title is rendered in the main pane (outside sidebar) or document title
        await page.waitForFunction(
          (expected) => {
            const main = document.querySelector("main") || document.body;
            const headerOrMain = document.querySelector(
              "header, main, [data-thread-header], [role='main']",
            );
            const text = (headerOrMain?.textContent || "") + " " + (document.title || "");
            return text.includes(expected);
          },
          title,
          { timeout: 5000 },
        );
        await page.evaluate(
          () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
        );
        dt = Number((performance.now() - t0).toFixed(2));
        verified = true;
      } catch (e) {
        dt = Number((performance.now() - t0).toFixed(2));
        error = e instanceof Error ? e.message.split("\n")[0] : String(e);
      }
      const ltInfo = await page.evaluate(() => {
        const tasks = window.__longTasks || [];
        return {
          count: tasks.length,
          tbtMs: Number(tasks.reduce((acc, t) => acc + Math.max(0, t.duration - 50), 0).toFixed(2)),
        };
      });
      out[app].samples.push({
        title,
        ms: dt,
        verified,
        error,
        longTasks: ltInfo.count,
        tbtMs: ltInfo.tbtMs,
      });
      if (verified) {
        out[app].verifiedMs.push(dt);
        out[app].longTasksPerSwitch.push(ltInfo.count);
        out[app].tbtMsPerSwitch.push(ltInfo.tbtMs);
      } else {
        out[app].failedCount++;
      }
    }
  }

  return {
    targetCount: targetTitles.length,
    interleaved: true,
    specwithcode: {
      verifiedCount: out.specwithcode.verifiedMs.length,
      failedCount: out.specwithcode.failedCount,
      clickToPaintMs: stats(out.specwithcode.verifiedMs),
      totalLongTasks: out.specwithcode.longTasksPerSwitch.reduce((a, b) => a + b, 0),
      totalTbtMs: Number(out.specwithcode.tbtMsPerSwitch.reduce((a, b) => a + b, 0).toFixed(2)),
      samples: out.specwithcode.samples,
    },
    t3code: {
      verifiedCount: out.t3code.verifiedMs.length,
      failedCount: out.t3code.failedCount,
      clickToPaintMs: stats(out.t3code.verifiedMs),
      totalLongTasks: out.t3code.longTasksPerSwitch.reduce((a, b) => a + b, 0),
      totalTbtMs: Number(out.t3code.tbtMsPerSwitch.reduce((a, b) => a + b, 0).toFixed(2)),
      samples: out.t3code.samples,
    },
  };
}

const results = {
  meta: {
    timestamp: new Date().toISOString(),
    browser: "Playwright chromium_headless_shell-1255 (strictly headless)",
    viewport: "1440x900",
    loadAvg: os.loadavg(),
    note: "Headless Chromium software-composited measurements report main-thread cost, long tasks (>50ms), DOM node counts, and click-to-paint latency — not 120 Hz native GPU frame drops.",
  },
  benchmarks: {},
};

const browser = await chromium.launch({ executablePath: CHROME_BIN, headless: true });

try {
  console.log("=== B2a: Web Client Cold Load — Empty DB (10 interleaved runs) ===");
  const swEmpty = await startServer("specwithcode", path.join(SCRATCH, "ui-empty-sw"), {
    reset: true,
  });
  const t3Empty = await startServer("t3code", path.join(SCRATCH, "ui-empty-t3"), { reset: true });
  try {
    const emptyRuns = { specwithcode: [], t3code: [] };
    // 1 warmup each
    await measureColdLoad(browser, swEmpty);
    await measureColdLoad(browser, t3Empty);
    for (let i = 0; i < 10; i++) {
      const order = i % 2 === 0 ? ["specwithcode", "t3code"] : ["t3code", "specwithcode"];
      for (const app of order) {
        const m = await measureColdLoad(browser, app === "specwithcode" ? swEmpty : t3Empty);
        emptyRuns[app].push(m);
      }
    }
    const summarize = (arr) => ({
      dclMs: stats(arr.map((x) => x.dclMs)),
      fcpMs: stats(arr.map((x) => x.fcpMs).filter((x) => x !== null)),
      readyMs: stats(arr.map((x) => x.readyMs)),
      httpBytesMedian: stats(arr.map((x) => x.httpBytes)).median,
      wsBytesMedian: stats(arr.map((x) => x.wsBytes)).median,
      totalWireBytesMedian: stats(arr.map((x) => x.totalWireBytes)).median,
      domNodesMedian: stats(arr.map((x) => x.domNodes)).median,
      tbtMs: stats(arr.map((x) => x.tbtMs)),
      jsHeapMbMedian: stats(arr.map((x) => x.jsHeapMb)).median,
    });
    results.benchmarks.B2a_web_cold_load_empty_db = {
      specwithcode: summarize(emptyRuns.specwithcode),
      t3code: summarize(emptyRuns.t3code),
    };
    console.log("  Empty DB readyMs:", {
      sw: results.benchmarks.B2a_web_cold_load_empty_db.specwithcode.readyMs.median,
      t3: results.benchmarks.B2a_web_cold_load_empty_db.t3code.readyMs.median,
      swWireKB: (
        results.benchmarks.B2a_web_cold_load_empty_db.specwithcode.totalWireBytesMedian / 1024
      ).toFixed(1),
      t3WireKB: (
        results.benchmarks.B2a_web_cold_load_empty_db.t3code.totalWireBytesMedian / 1024
      ).toFixed(1),
    });
  } finally {
    await stopServer(swEmpty.proc);
    await stopServer(t3Empty.proc);
  }

  console.log("\n=== B2b, B7b, B8: 500-Thread DB Cold Load, Sidebar Scroll & Thread Switch ===");
  const sw500 = await startServer("specwithcode", path.join(SCRATCH, "bench-live-specwithcode"), {
    reset: false,
  });
  const t3500 = await startServer("t3code", path.join(SCRATCH, "bench-live-t3code"), {
    reset: false,
  });
  try {
    const runs500 = { specwithcode: [], t3code: [] };
    await measureColdLoad(browser, sw500, { expectThreadText: "Workspace Thread #499" });
    await measureColdLoad(browser, t3500, { expectThreadText: "Workspace Thread #499" });
    for (let i = 0; i < 10; i++) {
      const order = i % 2 === 0 ? ["specwithcode", "t3code"] : ["t3code", "specwithcode"];
      for (const app of order) {
        const m = await measureColdLoad(browser, app === "specwithcode" ? sw500 : t3500, {
          expectThreadText: "Workspace Thread #499",
        });
        runs500[app].push(m);
      }
    }
    const summarize = (arr) => ({
      dclMs: stats(arr.map((x) => x.dclMs)),
      fcpMs: stats(arr.map((x) => x.fcpMs).filter((x) => x !== null)),
      readyMs: stats(arr.map((x) => x.readyMs)),
      httpBytesMedian: stats(arr.map((x) => x.httpBytes)).median,
      wsBytesMedian: stats(arr.map((x) => x.wsBytes)).median,
      totalWireBytesMedian: stats(arr.map((x) => x.totalWireBytes)).median,
      domNodesMedian: stats(arr.map((x) => x.domNodes)).median,
      tbtMs: stats(arr.map((x) => x.tbtMs)),
      jsHeapMbMedian: stats(arr.map((x) => x.jsHeapMb)).median,
    });
    results.benchmarks.B2b_web_cold_load_500thread_db = {
      specwithcode: summarize(runs500.specwithcode),
      t3code: summarize(runs500.t3code),
    };
    console.log("  500-thread DB readyMs:", {
      sw: results.benchmarks.B2b_web_cold_load_500thread_db.specwithcode.readyMs.median,
      t3: results.benchmarks.B2b_web_cold_load_500thread_db.t3code.readyMs.median,
      swWsKB: (
        results.benchmarks.B2b_web_cold_load_500thread_db.specwithcode.wsBytesMedian / 1024
      ).toFixed(1),
      t3WsKB: (
        results.benchmarks.B2b_web_cold_load_500thread_db.t3code.wsBytesMedian / 1024
      ).toFixed(1),
      swDom: results.benchmarks.B2b_web_cold_load_500thread_db.specwithcode.domNodesMedian,
      t3Dom: results.benchmarks.B2b_web_cold_load_500thread_db.t3code.domNodesMedian,
    });

    const swUi = await measureSidebarAndSwitch(browser, sw500, "specwithcode");
    const t3Ui = await measureSidebarAndSwitch(browser, t3500, "t3code");
    let switchRes;
    try {
      // Pick 20 distinct visible Workspace Thread # titles present on BOTH pages
      const swTitles = await swUi.page
        .locator("a, button, [role='button']")
        .filter({ hasText: /Workspace Thread #\d+/ })
        .allInnerTexts();
      const t3Titles = await t3Ui.page
        .locator("a, button, [role='button']")
        .filter({ hasText: /Workspace Thread #\d+/ })
        .allInnerTexts();
      const extract = (arr) => [
        ...new Set(arr.map((t) => (t.match(/Workspace Thread #\d+/) || [])[0]).filter(Boolean)),
      ];
      const t3Set = new Set(extract(t3Titles));
      const commonTitles = extract(swTitles).filter((t) => t3Set.has(t));
      // Pick up to 20 distinct targets (if fewer than 20 are rendered on initial page, cycle across distinct targets so every click targets a different thread than previous)
      const targets = [];
      for (let i = 0; i < 20 && commonTitles.length > 0; i++) {
        targets.push(commonTitles[i % commonTitles.length]);
      }
      // Ensure we start on a different thread than targets[0]
      switchRes = await measureInterleavedThreadSwitches(swUi, t3Ui, targets);
    } finally {
      await swUi.ctx.close();
      await t3Ui.ctx.close();
    }
    const { ctx: _swCtx, page: _swPage, ...swUiData } = swUi;
    const { ctx: _t3Ctx, page: _t3Page, ...t3UiData } = t3Ui;
    results.benchmarks.B7b_sidebar_scroll = {
      specwithcode: swUiData,
      t3code: t3UiData,
    };
    results.benchmarks.B8_interleaved_thread_switch = switchRes;
    console.log("  Sidebar DOM & scroll:", {
      swDom: swUiData.domInfo,
      t3Dom: t3UiData.domInfo,
      swSwitch: {
        verified: switchRes.specwithcode.verifiedCount,
        failed: switchRes.specwithcode.failedCount,
        med: switchRes.specwithcode.clickToPaintMs.median,
        lt: switchRes.specwithcode.totalLongTasks,
        tbt: switchRes.specwithcode.totalTbtMs,
      },
      t3Switch: {
        verified: switchRes.t3code.verifiedCount,
        failed: switchRes.t3code.failedCount,
        med: switchRes.t3code.clickToPaintMs.median,
        lt: switchRes.t3code.totalLongTasks,
        tbt: switchRes.t3code.totalTbtMs,
      },
    });
  } finally {
    await stopServer(sw500.proc);
    await stopServer(t3500.proc);
  }
} finally {
  await browser.close();
}

fs.writeFileSync(OUT_FILE, JSON.stringify(results, null, 2));
console.log(`\nSaved UI benchmark results to ${OUT_FILE}`);
