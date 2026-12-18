// Navigation, focus and typing loops for restart-load.mjs: what the owner feels when
// switching threads and windows, measured in the page (no round trip in the clock).
//
// Definitions (written into summary.json as `definitions`):
//   thread_switch_cold_ms   trusted pointerdown on a sidebar row until the first frame that
//                           shows a timeline row of that thread; the thread was never
//                           opened in this window
//   thread_switch_warm_ms   the same, cycling A,B,C: the thread was opened two switches ago,
//                           so it is out of the 2 remembered timelines but in the 3
//                           retained snapshots
//   thread_return_ms        the same, alternating A,B: the thread was opened one switch
//                           ago (remembered timeline)
//   big_thread_open_ms      the same for the 30,000-item thread, reopened after 3 other
//                           threads (first open cold, later ones from the client cache)
//   focus_ms                pointerdown until the composer editor is document.activeElement
//                           (focusin time); focus_miss_count when it is not within 1.5 s
//                           of the content frame
//   first_key_ms            one key pressed the moment the composer takes focus after a
//                           switch (16 switches back to threads loaded earlier, 4 of them
//                           the big thread, so the key can meet the data commit): keydown
//                           timeStamp until the frame after the editor shows the
//                           character (rAF, then a message-channel task).
//                           first_key_lost_count: switches where focus never came, so no
//                           key could be typed; first_key_slow_share: keys over 16.7 ms
//   typing_p90_ms           p90 of that latency over 5 x 30 characters typed at 10/s,
//                           starting the moment the composer takes focus
//   window_refocus_ms       visibilitychange to visible plus window focus, until the main
//                           thread is free (end of the last long task within 1 s, else two
//                           frames)
//   window_refocus_evicted_ms  the same after a simulated 2-minute hide: the page's
//                           1-2.5 minute timers are fired while hidden (the 2-minute timeline
//                           eviction included); thread_switch_after_hide_ms is the switch back
//                           to the previous thread right after
//   *_mean_ms               the trimmed mean (middle 80%) of the same loop: frame
//                           quantization makes a loop's p50 jump between frame counts,
//                           the trimmed mean does not, so A/B verdicts should use it
//   *_commit_ms             pointerdown until the DOM change that adds the thread's rows
//                           (not frame-bound)
//   longtask_ms_per_min / longtask_count_per_min  renderer long tasks over the phase
//   heap_mb                 renderer JS heap after a forced GC at the end of the phase
//   server_eld_p50/p99/max_ms  server event-loop delay during the phase (1 ms resolution)
//   server_sql_statements / server_sql_ms  node:sqlite statements and their sync time
//   shell_frames_per_s / ws_frames_per_s / ws_kb_per_s  websocket traffic into the page
import { percentile, probe, sleep, startStreaming } from "./lib.mjs";

export const DEFINITIONS_NOTE =
  "See the header of scripts/studio-bench/hillclimb/switchLoop.mjs for each metric.";

/** Init script: switch watcher, key latency, event timing, fake visibility, long timers. */
export function switchInstrumentation() {
  const sw = {
    keys: [],
    eventTimings: [],
    hidden: false,
    longTimers: new Map(),
    shellRequestIds: new Set(),
  };
  window.__sw = sw;
  const isComposer = (node) => node?.getAttribute?.("data-testid") === "composer-editor";

  // Visibility under the harness's control: headless Chromium never hides a page.
  try {
    Object.defineProperty(Document.prototype, "visibilityState", {
      configurable: true,
      get: () => (sw.hidden ? "hidden" : "visible"),
    });
    Object.defineProperty(Document.prototype, "hidden", {
      configurable: true,
      get: () => sw.hidden,
    });
    const hasFocus = Document.prototype.hasFocus;
    Document.prototype.hasFocus = function () {
      return !sw.hidden && hasFocus.call(this);
    };
  } catch {}
  sw.setHidden = (hidden) => {
    sw.hidden = hidden;
    if (hidden) window.dispatchEvent(new Event("blur"));
    document.dispatchEvent(new Event("visibilitychange"));
    if (!hidden) window.dispatchEvent(new Event("focus"));
  };

  // Timers of 1 to 2.5 minutes can be fired on demand: a simulated long hide.
  const realSetTimeout = window.setTimeout;
  const realClearTimeout = window.clearTimeout;
  window.setTimeout = function (handler, delay, ...rest) {
    if (typeof handler !== "function" || !(delay >= 60_000 && delay <= 150_000))
      return realSetTimeout.call(window, handler, delay, ...rest);
    const id = realSetTimeout.call(
      window,
      () => {
        sw.longTimers.delete(id);
        handler(...rest);
      },
      delay,
    );
    sw.longTimers.set(id, () => handler(...rest));
    return id;
  };
  window.clearTimeout = function (id) {
    sw.longTimers.delete(id);
    return realClearTimeout.call(window, id);
  };
  sw.flushLongTimers = () => {
    const due = [...sw.longTimers];
    sw.longTimers.clear();
    for (const [id, run] of due) {
      realClearTimeout.call(window, id);
      try {
        run();
      } catch {}
    }
    return due.length;
  };

  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries())
        if (entry.name === "keydown" || entry.name === "pointerdown" || entry.name === "click")
          sw.eventTimings.push({
            name: entry.name,
            start: entry.startTime,
            duration: entry.duration,
          });
    }).observe({ type: "event", durationThreshold: 16, buffered: true });
  } catch {}

  // Key latency: keydown timeStamp until the frame after the character reaches the editor.
  const afterNextPaint = (done) =>
    requestAnimationFrame(() => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => done(performance.now());
      channel.port2.postMessage(0);
    });
  document.addEventListener(
    "keydown",
    (event) => {
      if (!event.isTrusted || event.key.length !== 1) return;
      const target = document.activeElement;
      const record = {
        key: event.key,
        down: event.timeStamp,
        inComposer: isComposer(target),
        painted: null,
      };
      sw.keys.push(record);
      if (!record.inComposer) return;
      let fired = false;
      const observer = new MutationObserver(() => {
        if (fired) return;
        fired = true;
        observer.disconnect();
        afterNextPaint((at) => (record.painted = at));
      });
      observer.observe(target, { subtree: true, childList: true, characterData: true });
      realSetTimeout.call(window, () => observer.disconnect(), 3_000);
    },
    true,
  );

  sw.armSwitch = ({ id, needle, timeoutMs }) => {
    const state = { down: null, committed: null, painted: null, focused: null, focusIn: null };
    sw.current = state;
    const hasContent = () =>
      location.pathname.endsWith("/" + id) &&
      document
        .querySelector(".messages-timeline-scroll")
        ?.querySelector(`[data-timeline-row-id*="${needle}"]`) != null;
    // Commit time: the first DOM change that shows the thread's rows. Not tied to frames,
    // so it resolves differences smaller than a 16.7 ms frame.
    const commits = new MutationObserver(() => {
      if (state.down === null || state.committed !== null || !hasContent()) return;
      state.committed = performance.now();
      commits.disconnect();
    });
    commits.observe(document.body, { subtree: true, childList: true });
    document.addEventListener(
      "pointerdown",
      (event) => {
        if (event.isTrusted) state.down = event.timeStamp;
      },
      { capture: true, once: true },
    );
    const onFocusIn = (event) => {
      if (state.down !== null && state.focusIn === null && isComposer(event.target))
        state.focusIn = performance.now();
    };
    document.addEventListener("focusin", onFocusIn, true);
    const started = performance.now();
    let focusLanded;
    state.focusPromise = new Promise((resolve) => (focusLanded = resolve));
    state.done = new Promise((resolve) => {
      const frame = () => {
        const now = performance.now();
        if (state.down !== null) {
          if (state.painted === null && hasContent()) {
            state.painted = now;
            if (state.committed === null) state.committed = now;
          }
          if (state.focused === null) {
            const active = document.activeElement;
            if (isComposer(active) && active.isContentEditable) {
              state.focused = state.focusIn ?? now;
              focusLanded(true);
            }
          }
        }
        const settled =
          state.painted !== null && (state.focused !== null || now - state.painted > 1_500);
        if (settled || now - started > timeoutMs) {
          document.removeEventListener("focusin", onFocusIn, true);
          commits.disconnect();
          focusLanded(false);
          resolve({
            down: state.down,
            committed: state.committed,
            painted: state.painted,
            focused: state.focused,
            active:
              document.activeElement?.getAttribute?.("data-testid") ??
              document.activeElement?.tagName ??
              null,
          });
          return;
        }
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });
  };
}

/** Waits until no long task ran in the last `quietMs` (at least `minMs`, at most `maxMs`). */
async function settle(page, { minMs = 300, quietMs = 250, maxMs = 3_000 } = {}) {
  await page.evaluate(
    async ({ minMs, quietMs, maxMs }) => {
      const started = performance.now();
      await new Promise((done) => setTimeout(done, minMs));
      while (performance.now() - started < maxMs) {
        const now = performance.now();
        const last = window.__hc.longTasks.reduce((max, task) => Math.max(max, task.end), 0);
        if (now - last >= quietMs) return;
        await new Promise((done) => setTimeout(done, 50));
      }
    },
    { minMs, quietMs, maxMs },
  );
}

function rowLocator(page, title) {
  return page.locator(".sws-side-row-label").getByText(title, { exact: true }).first();
}

/**
 * One sidebar switch. Returns {switch_ms, focus_ms, focus_miss} measured in the page.
 * The row needle is `<threadId>:`, which every row id of the thread carries.
 */
export async function switchTo(page, thread, { timeoutMs = 20_000, onFocus = null } = {}) {
  await page.evaluate(
    ({ id, needle, timeoutMs }) => window.__sw.armSwitch({ id, needle, timeoutMs }),
    { id: thread.id, needle: `${thread.id}:`, timeoutMs },
  );
  await rowLocator(page, thread.title).click({ timeout: timeoutMs });
  // Typing starts the moment the composer takes focus, as a person typing on arrival.
  let typed = null;
  if (onFocus && (await page.evaluate(() => window.__sw.current.focusPromise)))
    typed = await onFocus();
  const result = await page.evaluate(() => window.__sw.current.done);
  if (result.down === null || result.painted === null)
    throw new Error(`switch to ${thread.title} did not render (${JSON.stringify(result)})`);
  return {
    typed,
    switch_ms: result.painted - result.down,
    commit_ms: result.committed - result.down,
    focus_ms: result.focused === null ? null : result.focused - result.down,
    focus_miss: result.focused === null,
    active: result.active,
  };
}

/** Types `text` where focus is (the composer, called once it has focus); returns the keys' start index. */
async function typeNow(page, text, { delay = 0 } = {}) {
  const from = await page.evaluate(() => window.__sw.keys.length);
  if (delay > 0) await page.keyboard.type(text, { delay });
  else await page.keyboard.press(text);
  return from;
}

/** Latencies of the keys typed since `from`, then clears the composer. */
async function collectAndClear(page, from) {
  await sleep(250);
  const keys = await page.evaluate((from) => window.__sw.keys.slice(from), from);
  const focused = await page.evaluate(
    () => document.activeElement?.getAttribute?.("data-testid") === "composer-editor",
  );
  if (focused) {
    await page.keyboard.press("Meta+A");
    await page.keyboard.press("Backspace");
  }
  return keys
    .filter((key) => key.inComposer && key.painted !== null)
    .map((key) => key.painted - key.down);
}

/** Visible again after a hide; returns ms until the main thread is free. */
async function refocus(page, { evict }) {
  await page.evaluate(() => window.__sw.setHidden(true));
  await sleep(evict ? 1_500 : 1_000);
  const fired = evict ? await page.evaluate(() => window.__sw.flushLongTimers()) : 0;
  if (evict) await sleep(500);
  const shown = await page.evaluate(async () => {
    const at = performance.now();
    window.__sw.setHidden(false);
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    const frames = performance.now();
    await new Promise((done) => setTimeout(done, 1_000));
    const tasks = window.__hc.longTasks.filter(
      (task) => task.start >= at && task.start <= at + 1_000,
    );
    const end = Math.max(frames, ...tasks.map((task) => task.end));
    return end - at;
  });
  return { ms: shown, fired };
}

/**
 * Mean of the middle 80% (at least the extremes from 5 values). Switch times are frame-quantized (16.7 ms), so a loop's
 * median jumps between two frame counts from sample to sample; the trimmed mean
 * moves smoothly with the share of switches that make the earlier frame.
 */
export function trimmedMean(values, trim = 0.1) {
  const sorted = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  // From 5 values on, the extremes always go.
  const cut = sorted.length >= 5 ? Math.max(1, Math.floor(sorted.length * trim)) : 0;
  const kept = sorted.slice(cut, sorted.length - cut);
  return kept.reduce((sum, value) => sum + value, 0) / kept.length;
}

const stat = (values) => ({
  p50: percentile(values, 50),
  p90: percentile(values, 90),
  mean: trimmedMean(values),
  n: values.filter((value) => Number.isFinite(value)).length,
});
const rounded = (values) => values.map((value) => Math.round(value * 10) / 10);

/**
 * Thread pools for one phase, from the fixture's newest threads (they head the
 * sidebar). Streaming threads are never navigated.
 */
export function navigationPlan(fixture, streamingThreads) {
  const recent = fixture.recentThreads ?? [];
  const streamingIds = new Set(streamingThreads.map((thread) => thread.id));
  const pool = recent.filter((thread) => !streamingIds.has(thread.id));
  const take = (count) => {
    if (pool.length < count) throw new Error("fixture has too few recent threads for the plan");
    return pool.splice(0, count);
  };
  const cold = take(12);
  const warm = take(3);
  const back = take(2);
  const big = {
    id: fixture.bigThreadId,
    title: fixture.bigThreadTitle,
  };
  // Fillers push the big thread out of the 3 retained snapshots between opens.
  const fillers = cold.slice(0, 12);
  return { cold, warm, back, big, fillers };
}

/**
 * The streaming threads: the long threads first (5,000-10,000 items, so every streamed
 * event re-projects a heavy shell, as on the owner's machine), then recent small ones.
 * All of them head the sidebar and none is navigated.
 */
export function streamingPlan(fixture, count) {
  const long = fixture.longThreads ?? [];
  const recent = (fixture.recentThreads ?? []).slice(-Math.max(0, count - long.length));
  return [...long, ...recent].slice(0, count);
}

/**
 * One measured phase in a fresh window: loops of switches with focus and key latency,
 * typing, window refocus, long tasks, heap, server loop delay and SQL, and websocket
 * traffic. `streaming` starts the stream driver on the plan's streaming threads first.
 */
export async function measurePhase({
  context,
  origin,
  fixture,
  plan,
  streamingThreads,
  streaming,
  probePort,
  appRoot,
  rate,
  tag,
  homeText,
  waitMark,
  waitInteractive,
  timeoutMs,
}) {
  const page = await context.newPage();
  const out = { page_errors: 0 };
  page.on("pageerror", () => out.page_errors++);
  // Websocket traffic: frames of the shell subscription are counted apart.
  const traffic = { frames: 0, bytes: 0, shellFrames: 0, counting: false };
  const shellIds = new Set();
  page.on("websocket", (socket) => {
    socket.on("framesent", ({ payload }) => {
      const text = typeof payload === "string" ? payload : payload.toString("utf8");
      if (!text.includes("orchestration.subscribeShell")) return;
      // Request ids are numbers or strings depending on the RPC serializer.
      for (const match of text.matchAll(/"id":"?([\w-]+)"?,"tag":"orchestration\.subscribeShell"/g))
        shellIds.add(match[1]);
    });
    socket.on("framereceived", ({ payload }) => {
      if (!traffic.counting) return;
      const text = typeof payload === "string" ? payload : payload.toString("utf8");
      traffic.frames++;
      traffic.bytes += text.length;
      const id = /"requestId":"?([\w-]+)"?/.exec(text)?.[1];
      if (id !== undefined && shellIds.has(id)) traffic.shellFrames++;
    });
  });
  await page.addInitScript((text) => window.__hc.watch("home", text), homeText);
  await page.goto(origin + "/", { waitUntil: "commit", timeout: timeoutMs });
  await waitInteractive(page, await waitMark(page, "home", timeoutMs));

  let stream = null;
  if (streaming) {
    stream = startStreaming({
      appRoot,
      probePort,
      threadIds: streamingThreads.map((thread) => thread.id),
      rate,
      tag,
    });
    // Let the stream reach a steady state before measuring.
    await sleep(3_000);
  }
  await settle(page);
  await probe(probePort, "/reset", { method: "POST" });
  const phaseStart = await page.evaluate(() => performance.now());
  const wallStart = performance.now();
  traffic.counting = true;

  const cold = [];
  const warm = [];
  const back = [];
  const big = [];
  const commits = { cold: [], warm: [], back: [], big: [] };
  const misses = [];
  const focus = [];
  const firstKey = [];
  let focusMisses = 0;
  let switches = 0;
  let current = null;
  let lostKeys = 0;
  const record = async (
    thread,
    bucket,
    { commitBucket = null, label = "", onFocus = null } = {},
  ) => {
    // Clicking the open thread is not a switch: focus would stay on the row.
    if (thread.id === current) throw new Error(`harness clicked the open thread ${thread.title}`);
    const result = await switchTo(page, thread, { onFocus });
    current = thread.id;
    switches++;
    if (bucket) bucket.push(result.switch_ms);
    if (bucket && commitBucket) commitBucket.push(result.commit_ms);
    if (result.focus_ms !== null) focus.push(result.focus_ms);
    if (result.focus_miss) {
      focusMisses++;
      misses.push(`${label}: ${thread.title} (focus on ${result.active})`);
    }
    if (onFocus) {
      if (result.typed === null) lostKeys++;
      else result.keys = await collectAndClear(page, result.typed);
    }
    await settle(page);
    return result;
  };

  // Cold: never opened in this window.
  for (const thread of plan.cold)
    await record(thread, cold, { commitBucket: commits.cold, label: "cold" });
  // Warm: A,B,C cycles; measured once each thread was opened before.
  for (let round = 0; round < 5; round++)
    for (const thread of plan.warm)
      await record(thread, round === 0 ? null : warm, {
        commitBucket: commits.warm,
        label: "warm",
      });
  // Return: A,B alternation; measured from the third switch (20 returns).
  for (let index = 0; index < 22; index++)
    await record(plan.back[index % 2], index < 2 ? null : back, {
      commitBucket: commits.back,
      label: "return",
    });
  // Big thread, reopened after three other threads each time.
  for (let round = 0; round < 4; round++) {
    await record(plan.big, big, { commitBucket: commits.big, label: "big" });
    for (const filler of plan.fillers.slice(round * 3, round * 3 + 3))
      await record(filler, null, { label: "filler" });
  }
  // First key: pressed the moment focus lands, on 16 switches to threads opened before
  // (out of the retained snapshots, so their data commit can follow the focus).
  const keyRound = [...plan.cold.slice(0, 12)];
  for (let index = 0; index < 16; index++) {
    const thread = index % 4 === 3 ? plan.big : keyRound[(index - Math.floor(index / 4)) % 12];
    const result = await record(thread, null, {
      label: "first-key",
      onFocus: () => typeNow(page, "k"),
    });
    if (result.keys) firstKey.push(...result.keys);
  }
  // Typing on arrival: 30 characters at about 10 per second, 5 times.
  const typed = [];
  for (let round = 0; round < 5; round++) {
    const result = await record(plan.back[round % 2], null, {
      label: "typing",
      onFocus: () => typeNow(page, "the quick brown fox jumps over", { delay: 100 }),
    });
    if (result.keys) typed.push(...result.keys);
  }
  // Window refocus, plain and after a simulated 2-minute hide.
  const refocusMs = [];
  const refocusEvictedMs = [];
  const afterHide = [];
  let firedTimers = 0;
  for (let round = 0; round < 8; round++) {
    refocusMs.push((await refocus(page, { evict: false })).ms);
    await settle(page);
  }
  for (let round = 0; round < 5; round++) {
    // Leave on A, having come from B: B is a remembered timeline until the eviction.
    if (current !== plan.back[1].id) await record(plan.back[1], null, { label: "hide-prepare" });
    await record(plan.back[0], null, { label: "hide-prepare" });
    const shown = await refocus(page, { evict: true });
    refocusEvictedMs.push(shown.ms);
    firedTimers += shown.fired;
    await settle(page);
    afterHide.push((await record(plan.back[1], null, { label: "after-hide" })).switch_ms);
  }

  traffic.counting = false;
  const seconds = (performance.now() - wallStart) / 1000;
  const server = await probe(probePort, "/stats");
  const renderer = await page.evaluate((from) => {
    const tasks = window.__hc.longTasks.filter((task) => task.start >= from);
    return {
      longTaskMs: tasks.reduce((sum, task) => sum + (task.end - task.start), 0),
      longTasks: tasks.length,
      keydownEventTimingMax: Math.max(
        0,
        ...window.__sw.eventTimings
          .filter((entry) => entry.name === "keydown" && entry.start >= from)
          .map((entry) => entry.duration),
      ),
    };
  }, phaseStart);
  const cdp = await context.newCDPSession(page);
  await cdp.send("HeapProfiler.collectGarbage");
  const heap = await cdp.send("Runtime.getHeapUsage");
  const streamResult = stream ? await stream.stop() : null;
  await page.close();
  // The load must be what was asked for, or the phase means nothing.
  if (streamResult) {
    const expected = Number(rate);
    if (
      streamResult.error ||
      streamResult.failures > 0 ||
      !(streamResult.writesPerSecondPerThread >= 0.9 * expected)
    )
      throw new Error(`streaming load off target: ${JSON.stringify(streamResult)}`);
  }

  const minutes = seconds / 60;
  const coldStat = stat(cold);
  const warmStat = stat(warm);
  const backStat = stat(back);
  const bigStat = stat(big);
  const focusStat = stat(focus);
  const keyStat = stat(firstKey);
  const typingStat = stat(typed);
  Object.assign(out, {
    thread_switch_cold_mean_ms: coldStat.mean,
    thread_switch_warm_mean_ms: warmStat.mean,
    thread_return_mean_ms: backStat.mean,
    big_thread_open_mean_ms: bigStat.mean,
    focus_mean_ms: focusStat.mean,
    first_key_mean_ms: keyStat.mean,
    typing_mean_ms: typingStat.mean,
    thread_switch_cold_commit_mean_ms: trimmedMean(commits.cold),
    thread_switch_warm_commit_mean_ms: trimmedMean(commits.warm),
    thread_return_commit_mean_ms: trimmedMean(commits.back),
    big_thread_open_commit_mean_ms: trimmedMean(commits.big),
    window_refocus_mean_ms: trimmedMean(refocusMs),
    window_refocus_evicted_mean_ms: trimmedMean(refocusEvictedMs),
    thread_switch_after_hide_mean_ms: trimmedMean(afterHide),
    thread_switch_cold_ms: coldStat.p50,
    thread_switch_cold_p90_ms: coldStat.p90,
    thread_switch_warm_ms: warmStat.p50,
    thread_switch_warm_p90_ms: warmStat.p90,
    thread_return_ms: backStat.p50,
    thread_return_p90_ms: backStat.p90,
    big_thread_open_ms: bigStat.p50,
    big_thread_open_p90_ms: bigStat.p90,
    big_thread_first_open_ms: big[0] ?? null,
    focus_ms: focusStat.p50,
    focus_p90_ms: focusStat.p90,
    focus_miss_count: focusMisses,
    focus_misses: misses,
    thread_switch_cold_commit_ms: stat(commits.cold).p50,
    thread_switch_warm_commit_ms: stat(commits.warm).p50,
    thread_return_commit_ms: stat(commits.back).p50,
    big_thread_open_commit_ms: stat(commits.big).p50,
    switches,
    first_key_ms: keyStat.p50,
    first_key_p90_ms: keyStat.p90,
    first_key_n: keyStat.n,
    first_key_lost_count: lostKeys,
    first_key_slow_share: firstKey.length
      ? firstKey.filter((value) => value > 16.7).length / firstKey.length
      : null,
    keydown_event_timing_max_ms: renderer.keydownEventTimingMax,
    typing_p90_ms: typingStat.p90,
    typing_n: typingStat.n,
    window_refocus_ms: percentile(refocusMs, 50),
    window_refocus_evicted_ms: percentile(refocusEvictedMs, 50),
    thread_switch_after_hide_ms: percentile(afterHide, 50),
    hidden_timers_fired: firedTimers,
    longtask_ms_per_min: renderer.longTaskMs / minutes,
    longtask_count_per_min: renderer.longTasks / minutes,
    heap_mb: heap.usedSize / 2 ** 20,
    server_eld_p50_ms: server.eventLoop.p50,
    server_eld_p99_ms: server.eventLoop.p99,
    server_eld_max_ms: server.eventLoop.max,
    server_sql_statements: server.sql.statements,
    server_sql_ms: server.sql.ms,
    server_sql_slow_count: server.sql.slow,
    shell_frames_per_s: traffic.shellFrames / seconds,
    ws_frames_per_s: traffic.frames / seconds,
    ws_kb_per_s: traffic.bytes / 1024 / seconds,
    phase_seconds: seconds,
    stream: streamResult,
    stream_writes_per_s_per_thread: streamResult?.writesPerSecondPerThread ?? null,
    raw: {
      cold: rounded(cold),
      warm: rounded(warm),
      return: rounded(back),
      big: rounded(big),
      focus: rounded(focus),
      first_key: rounded(firstKey),
      typing: rounded(typed),
      refocus: rounded(refocusMs),
      refocus_evicted: rounded(refocusEvictedMs),
      after_hide: rounded(afterHide),
    },
  });
  return out;
}
