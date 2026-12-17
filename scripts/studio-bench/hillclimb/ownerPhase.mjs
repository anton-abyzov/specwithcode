// The "owner" phase of restart-load.mjs: the background conditions an analysis of the
// owner's live traces found behind the app feeling stuck, reproduced in the bench home,
// with metrics that show them. Run it with --phases owner (it implies --scale owner).
//
// Conditions:
//   1. Background sweeps read the full shell of about 4,700 active threads at their
//      normal cadence (ProviderFallbackWorker, TaskRoutingEscalationWorker,
//      ContextOverflowRecoveryWorker every 30 s, ClaudeIdleCompactionReactor every 60 s,
//      sharing one cached read). Two threads stream through the server's own sink at
//      --owner-stream-rate writes/s, as running threads do, so each 30-second cache age
//      ends with a projection write behind it and the next sweep reads again.
//   2. Five saved remote environments (bearer routes to closed 127.0.0.1 ports, stored in
//      the page's own connection catalog) that refuse every connection; 20 window
//      hide/show cycles.
//   3. 150 threads on their own branch and worktree in throwaway repositories with
//      GitHub-shaped remotes, 25 of the worktrees deleted, so the pull request loop does
//      its minute rounds of branch lookups. Nothing leaves the machine: see ownerHome in
//      lib.mjs (git refuses every transport, gh is a stub without a login, so the GitHub
//      API client never has a credential), the probe's network guard in the server and
//      a route guard in the browser context, all counted in the results.
//   4. The 5-second scheduler tick runs as shipped.
// Timeline of the measured window (--owner-seconds, default 200 s, enough for 3 rounds of
// the 1-minute pull request loop): a Node worker sends GET /api/auth/session with the
// page's cookie every --owner-rpc-interval ms (default 75) for the whole window; the
// page opens a thread every second for --owner-opens switches (default 90); then the 20
// focus cycles; then idle until the window ends.
//
// Metrics (all lower is better; *_count are counts in the window):
//   rpc_probe_p50/p90/p99/max_ms, rpc_probe_over_100/over_250_count
//       latency of the authenticated session check (it reads the auth session row
//       through a SQLite read connection), from a separate client, so it shows waits
//       behind sweeps' shell reads
//   thread_open_under_load_p50/p90/p99/max/mean_ms, _over_100/_over_250_count
//       pointerdown on a sidebar row until the frame that shows that thread's rows,
//       one open per second, cycling the 24 newest threads (each reopened after 23 others)
//   refocus_reconnect_attempts   requests and sockets the page opened to the 5 remote
//                                environments during the 20 cycles (2 s after each show)
//   refocus_reconnect_attempts_per_min  the same over the whole window (retries included)
//   refocus_reconnect_longtask_ms / _max_ms  renderer long-task ms in the 2 s after each
//                                show: mean of the 20 cycles, and the worst cycle
//   refocus_reconnect_composer_ms / _p90_ms  show until the composer is editable and a
//                                frame has painted after it
//   pr_sync_rounds               pull request rounds in the window: synchronize spans that
//                                start within 30 s of each other are one round, measured by
//                                the one with the most branch lookups (no lookup floor)
//   pr_sync_lookups_per_min / pr_sync_failed_lookups_per_min /
//   pr_sync_unauthenticated_lookups_per_min  every branch lookup under any synchronize span
//                                in the window, per minute (0 when none ran)
//   pr_sync_git_spawns_per_min   all git processes the server's main thread started, per
//                                minute (PR sync, settlement sweep and git status together)
//   pr_sync_round_git_spawns     git processes in the seconds a round spans (median round)
//   pr_sync_lookups_per_round / pr_sync_failed_lookups_per_round  branch lookups, and
//                                those that failed in git (deleted worktrees: "not a git
//                                repository"), per round (median round, 0 without rounds);
//                                pr_sync_unauthenticated_lookups_per_round counts the rest,
//                                which stop at "No GitHub credential" (the bench has no
//                                login; on the owner's machine these reach GitHub)
//   pr_sync_round_ms             duration of a round (median)
//   pr_sync_round_eld_p99_ms / _max_ms  server event-loop delay in the seconds of the
//                                rounds (worst per-second p99, and max)
//   tick_sql_per_5s_max          SQL statements in the busiest 5 seconds (sliding)
//   tick_sql_per_5s_p90          p90 of statements per 5-second bucket
//   tick_sql_ms_per_5s_max       synchronous SQL ms in the busiest 5 seconds
//   enrichment_requests_per_min  ProjectEnrichmentService.request spans per minute
//   owner_shell_reads            sweep spans of 100 ms or more (a full shell read)
//   owner_shell_read_ms / _max_ms  their median and longest duration
//   owner_tx_over_300_count      sql.transaction spans of 300 ms or more
//   server_eld_p99_ms / server_eld_max_ms / server_sql_statements  whole window
// Network proof, recorded per sample. Must be 0: owner_browser_external (page requests to
// other hosts that reached the route guard), owner_http_client_spans (the server's outgoing
// HTTP client spans) and owner_github_api_sends (GitHubApi.send spans; with no credential
// they fail before any request). Expected nonzero: owner_net_refused, connects from the
// server main thread to other hosts that the probe's guard refused before DNS (startup
// checks such as GitHub status and Tailscale; see owner_net_refused_hosts). A refused
// connect never left the machine. Recorded too: owner_gh_stub_calls.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeWorkerThreads from "node:worker_threads";
import {
  freePort,
  ghStubCalls,
  percentile,
  probe,
  readTrace,
  sleep,
  startStreaming,
} from "./lib.mjs";
import { switchTo, trimmedMean } from "./switchLoop.mjs";

const SWEEPS = new Set([
  "ProviderFallbackWorker.sweep",
  "TaskRoutingEscalationWorker.sweep",
  "ContextOverflowRecoveryWorker.sweep",
  "UsageLimitRecoveryWorker.sweep",
  "ClaudeIdleCompactionReactor.sweep",
]);

// The session check runs in a worker so the harness's own event loop (Playwright
// traffic) never sits in its clock.
const RPC_WORKER = `
const { parentPort, workerData } = require("node:worker_threads");
const { url, cookie, intervalMs } = workerData;
let stop = false;
parentPort.on("message", () => (stop = true));
(async () => {
  const samples = [];
  let errors = 0;
  while (!stop) {
    const started = performance.now();
    const at = Date.now();
    try {
      const response = await fetch(url, { headers: { cookie }, signal: AbortSignal.timeout(10000) });
      await response.arrayBuffer();
      if (response.status !== 200) errors++;
    } catch {
      errors++;
    }
    const ms = performance.now() - started;
    samples.push([at, Math.round(ms * 100) / 100]);
    const wait = intervalMs - ms;
    if (wait > 0) await new Promise((done) => setTimeout(done, wait));
  }
  parentPort.postMessage({ samples, errors });
})();
`;

function startRpcProbe({ origin, cookie, intervalMs }) {
  const worker = new NodeWorkerThreads.Worker(RPC_WORKER, {
    eval: true,
    workerData: { url: `${origin}/api/auth/session`, cookie, intervalMs },
  });
  const done = new Promise((resolve, reject) => {
    worker.once("message", resolve);
    worker.once("error", reject);
  });
  return {
    async stop() {
      worker.postMessage("stop");
      const result = await done;
      await worker.terminate();
      return result;
    },
  };
}

/** Five saved environments on closed loopback ports, written into the page's catalog. */
async function saveRemoteEnvironments(page, remotes) {
  return page.evaluate(async (remotes) => {
    const name = "studio:connection-runtime";
    const deadline = performance.now() + 30_000;
    // The app creates the database and its stores; never create it here.
    while (!(await indexedDB.databases()).some((entry) => entry.name === name)) {
      if (performance.now() > deadline) throw new Error("the app never opened its catalog");
      await new Promise((done) => setTimeout(done, 100));
    }
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open(name);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const done = (request) =>
      new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    const transaction = db.transaction("catalog", "readwrite");
    const store = transaction.objectStore("catalog");
    const raw = await done(store.get("document"));
    const document = raw
      ? JSON.parse(raw)
      : {
          schemaVersion: 1,
          targets: [],
          profiles: [],
          credentials: [],
          remoteDpopTokens: [],
          disabledEnvironmentIds: [],
        };
    const before = document.targets.length;
    for (const remote of remotes) {
      const base = {
        environmentId: remote.environmentId,
        label: remote.label,
        connectionId: remote.connectionId,
      };
      document.targets.push({ _tag: "BearerConnectionTarget", ...base });
      document.profiles.push({
        _tag: "BearerConnectionProfile",
        ...base,
        httpBaseUrl: `http://127.0.0.1:${remote.port}`,
        wsBaseUrl: `ws://127.0.0.1:${remote.port}`,
      });
      document.credentials.push({
        connectionId: remote.connectionId,
        credential: { _tag: "BearerConnectionCredential", token: "persi-bench-unreachable" },
      });
    }
    await done(store.put(JSON.stringify(document), "document"));
    await new Promise((resolve, reject) => {
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
    });
    db.close();
    return { before, after: document.targets.length };
  }, remotes);
}

async function savedRemoteCount(page) {
  return page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open("studio:connection-runtime");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const raw = await new Promise((resolve, reject) => {
      const request = db.transaction("catalog", "readonly").objectStore("catalog").get("document");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    db.close();
    return raw
      ? JSON.parse(raw).targets.filter((t) => t.label?.startsWith("Bench remote")).length
      : 0;
  });
}

const latencyStats = (values, prefix) => ({
  [`${prefix}_p50_ms`]: percentile(values, 50),
  [`${prefix}_p90_ms`]: percentile(values, 90),
  [`${prefix}_p99_ms`]: percentile(values, 99),
  [`${prefix}_max_ms`]: values.length ? Math.max(...values) : null,
  [`${prefix}_over_100_count`]: values.filter((value) => value > 100).length,
  [`${prefix}_over_250_count`]: values.filter((value) => value > 250).length,
  [`${prefix}_n`]: values.length,
});

const spanStart = (record) => Number(BigInt(record.startTimeUnixNano) / 1_000_000n);
const spanEnd = (record) => Number(BigInt(record.endTimeUnixNano) / 1_000_000n);

/** Pull request rounds, sweeps and request counts from the server's trace, in the window. */
export function analyzeTrace(records, from, to) {
  const inWindow = records.filter((record) => {
    if (record.type !== "effect-span") return false;
    const end = spanEnd(record);
    return end >= from && end <= to;
  });
  const byId = new Map(inWindow.map((record) => [record.spanId, record]));
  const rounds = new Map();
  for (const record of inWindow) {
    if (record.name !== "branchPullRequest") continue;
    let parent = byId.get(record.parentSpanId);
    for (let depth = 0; parent && depth < 40; depth++) {
      if (parent.name === "ThreadPullRequestServiceV2.synchronize") break;
      parent = byId.get(parent.parentSpanId);
    }
    if (!parent || parent.name !== "ThreadPullRequestServiceV2.synchronize") continue;
    const round = rounds.get(parent.spanId) ?? {
      start: spanStart(parent),
      end: spanEnd(parent),
      ms: parent.durationMs,
      lookups: 0,
      failed: 0,
      unauthenticated: 0,
    };
    round.lookups++;
    if (record.exit?._tag !== "Success") {
      const cause = JSON.stringify(record.exit);
      // A deleted worktree: git finds no repository there (the live trace's failures).
      if (/not a git repository|not_a_repository/i.test(cause)) round.failed++;
      // The bench has no GitHub login, so every lookup that reaches GitHub stops here.
      else if (/No GitHub credential/i.test(cause)) round.unauthenticated++;
      else round.failed++;
    }
    rounds.set(parent.spanId, round);
  }
  // One round per minute schedule: synchronize spans starting within 30 s of each other
  // are one round, represented by the one with the most lookups.
  const fullRounds = [];
  for (const round of [...rounds.values()].sort((a, b) => a.start - b.start)) {
    const last = fullRounds.at(-1);
    if (last && round.start - last.firstStart < 30_000) {
      if (round.lookups > last.lookups)
        fullRounds[fullRounds.length - 1] = { ...round, firstStart: last.firstStart };
    } else fullRounds.push({ ...round, firstStart: round.start });
  }
  const allRounds = [...rounds.values()];
  const lookupTotals = {
    lookups: sum(allRounds.map((round) => round.lookups)),
    failed: sum(allRounds.map((round) => round.failed)),
    unauthenticated: sum(allRounds.map((round) => round.unauthenticated)),
  };
  const shellReads = inWindow
    .filter((record) => SWEEPS.has(record.name) && record.durationMs >= 100)
    .map((record) => record.durationMs);
  const count = (name) => inWindow.filter((record) => record.name === name).length;
  return {
    fullRounds,
    lookupTotals,
    synchronizeRuns: count("ThreadPullRequestServiceV2.synchronize"),
    shellReads,
    shellReadSweeps: Object.fromEntries(
      [...SWEEPS].map((name) => [
        name,
        inWindow.filter((record) => record.name === name && record.durationMs >= 100).length,
      ]),
    ),
    transactionsOver300: inWindow.filter(
      (record) => record.name === "sql.transaction" && record.durationMs >= 300,
    ).length,
    enrichmentRequests: count("ProjectEnrichmentService.request"),
    githubApiSends: count("GitHubApi.send"),
    httpClientSpans: inWindow.filter((record) => record.name.startsWith("http.client")).length,
    sweepRuns: Object.fromEntries([...SWEEPS].map((name) => [name, count(name)])),
  };
}

/**
 * Worktrees of the seed whose git metadata is still there. Every sample's server points
 * at the seed's repositories (the database holds their absolute paths), so a sample that
 * removed or repaired one would change the next: the count must not move.
 */
function aliveWorktrees(fixture) {
  const root = NodePath.join(NodePath.dirname(NodePath.dirname(fixture.dbPath)), "worktrees");
  let alive = 0;
  for (const project of NodeFS.existsSync(root) ? NodeFS.readdirSync(root) : [])
    for (const name of NodeFS.readdirSync(NodePath.join(root, project))) {
      try {
        const pointer = NodeFS.readFileSync(NodePath.join(root, project, name, ".git"), "utf8");
        const adminDir = /^gitdir: (.+)$/m.exec(pointer)?.[1]?.trim();
        if (adminDir && NodeFS.existsSync(adminDir)) alive++;
      } catch {}
    }
  return alive;
}

function sum(values) {
  return values.reduce((total, value) => total + value, 0);
}

/** Statements per 5 seconds: busiest sliding window and p90 of plain buckets. */
function tickBursts(series) {
  const sliding = [];
  const slidingMs = [];
  for (let index = 0; index + 5 <= series.length; index++) {
    const window = series.slice(index, index + 5);
    sliding.push(sum(window.map((row) => row.sql)));
    slidingMs.push(sum(window.map((row) => row.sqlMs)));
  }
  const buckets = [];
  for (let index = 0; index + 5 <= series.length; index += 5)
    buckets.push(sum(series.slice(index, index + 5).map((row) => row.sql)));
  return {
    tick_sql_per_5s_max: sliding.length ? Math.max(...sliding) : null,
    tick_sql_per_5s_p90: percentile(buckets, 90),
    tick_sql_ms_per_5s_max: slidingMs.length ? Math.max(...slidingMs) : null,
  };
}

export async function measureOwnerPhase(input) {
  // The stream driver and the probe worker keep the harness alive: stop them on failure.
  const running = { stream: null, rpc: null };
  try {
    return await runOwnerPhase(input, running);
  } catch (error) {
    await running.rpc?.stop().catch(() => {});
    await running.stream?.stop().catch(() => {});
    throw error;
  }
}

async function runOwnerPhase(
  {
    context,
    origin,
    fixture,
    probePort,
    appRoot,
    tag,
    homeText,
    waitMark,
    waitInteractive,
    timeoutMs,
    session,
    baseDir,
    settings,
  },
  running,
) {
  const out = { page_errors: 0 };
  const windowSeconds = settings.seconds;

  // Requests to anything but this machine are aborted and counted.
  let browserExternal = 0;
  await context.route(
    (url) => !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname),
    (route) => {
      browserExternal++;
      return route.abort("connectionrefused");
    },
  );

  // Closed ports: each is free when picked and nothing listens on it afterwards.
  const remotes = [];
  for (let index = 0; index < 5; index++)
    remotes.push({
      port: await freePort(),
      environmentId: `persi-bench-remote-${index + 1}`,
      connectionId: `persi-bench-remote-${index + 1}`,
      label: `Bench remote ${index + 1}`,
    });
  const remotePorts = new Set(remotes.map((remote) => String(remote.port)));
  const remoteHits = [];
  const page = await context.newPage();
  page.on("pageerror", () => out.page_errors++);
  const noteRemote = (url, kind) => {
    try {
      if (remotePorts.has(new URL(url).port)) remoteHits.push({ at: Date.now(), kind });
    } catch {}
  };
  page.on("request", (request) => noteRemote(request.url(), "http"));
  page.on("websocket", (socket) => noteRemote(socket.url(), "ws"));

  await page.addInitScript((text) => window.__hc.watch("home", text), homeText);
  await page.goto(origin + "/", { waitUntil: "commit", timeout: timeoutMs });
  await waitInteractive(page, await waitMark(page, "home", timeoutMs));
  const saved = await saveRemoteEnvironments(page, remotes);
  await page.reload({ waitUntil: "commit", timeout: timeoutMs });
  await waitInteractive(page, await waitMark(page, "home", timeoutMs));
  out.refocus_remote_envs_saved = await savedRemoteCount(page);
  out.refocus_catalog_targets = saved.after;
  if (out.refocus_remote_envs_saved !== remotes.length)
    throw new Error(
      `saved ${out.refocus_remote_envs_saved} of ${remotes.length} remote environments`,
    );

  // Running threads: projection writes, so the sweeps' 30-second cache age applies.
  if (!(await probe(probePort, "/writer")).writer)
    throw new Error("owner phase needs the BenchEventWriter layer (ab.sh overlays it)");
  // The sidebar lists the 30 newest chats; the two streaming threads (older ones) move
  // into that list once they write, so the opens use the 24 newest.
  const recent = fixture.recentThreads ?? [];
  const streamThreads = recent.slice(-settings.streamThreads);
  const streamIds = new Set(streamThreads.map((thread) => thread.id));
  const pool = recent.filter((thread) => !streamIds.has(thread.id)).slice(0, 24);
  if (pool.length < 10) throw new Error("fixture has too few recent threads for the owner phase");
  const stream = startStreaming({
    appRoot,
    probePort,
    threadIds: streamThreads.map((thread) => thread.id),
    rate: settings.streamRate,
    tag,
  });
  running.stream = stream;
  await sleep(3_000);

  const cookie = (session.cookies ?? []).map((entry) => `${entry.name}=${entry.value}`).join("; ");
  await probe(probePort, "/reset", { method: "POST" });
  const wallStart = Date.now();
  const rpc = startRpcProbe({ origin, cookie, intervalMs: settings.rpcIntervalMs });
  running.rpc = rpc;

  // One thread open per second.
  const opens = [];
  const openCommits = [];
  let current = null;
  const opensStart = performance.now();
  for (let index = 0; index < settings.opens; index++) {
    const due = opensStart + index * 1_000;
    const wait = due - performance.now();
    if (wait > 0) await sleep(wait);
    let thread = pool[index % pool.length];
    if (thread.id === current) thread = pool[(index + 1) % pool.length];
    const result = await switchTo(page, thread, { timeoutMs: 20_000 });
    current = thread.id;
    opens.push(result.switch_ms);
    openCommits.push(result.commit_ms);
  }

  // Window hide and show with the five unreachable environments saved.
  const cycles = [];
  for (let index = 0; index < settings.focusCycles; index++) {
    await page.evaluate(() => window.__sw.setHidden(true));
    await sleep(700);
    const shownAt = Date.now();
    const cycle = await page.evaluate(async () => {
      const at = performance.now();
      window.__sw.setHidden(false);
      let ready = null;
      while (performance.now() - at < 5_000) {
        await new Promise(requestAnimationFrame);
        const editor = document.querySelector('[data-testid="composer-editor"]');
        if (editor?.isContentEditable) {
          ready = await new Promise((done) => {
            const channel = new MessageChannel();
            channel.port1.onmessage = () => done(performance.now());
            channel.port2.postMessage(0);
          });
          break;
        }
      }
      const left = 2_000 - (performance.now() - at);
      if (left > 0) await new Promise((done) => setTimeout(done, left));
      const tasks = window.__hc.longTasks.filter(
        (task) => task.start >= at && task.start <= at + 2_000,
      );
      return {
        composer: ready === null ? null : ready - at,
        longTaskMs: tasks.reduce((total, task) => total + (task.end - task.start), 0),
      };
    });
    cycle.attempts = remoteHits.filter(
      (hit) => hit.at >= shownAt && hit.at <= shownAt + 2_000,
    ).length;
    cycles.push(cycle);
  }

  const idle = wallStart + windowSeconds * 1_000 - Date.now();
  if (idle > 0) await sleep(idle);
  const wallEnd = Date.now();
  running.rpc = null;
  const rpcResult = await rpc.stop();
  const server = await probe(probePort, "/stats");
  const { series } = await probe(probePort, "/series");
  const env = await probe(probePort, "/env");
  running.stream = null;
  const streamResult = await stream.stop();
  await page.close();
  if (streamResult.error || streamResult.failures > 0)
    throw new Error(`owner stream failed: ${JSON.stringify(streamResult)}`);

  const minutes = (wallEnd - wallStart) / 60_000;
  const trace = analyzeTrace(readTrace(baseDir), wallStart, wallEnd);
  const rpcLatencies = rpcResult.samples.map(([, ms]) => ms);
  const secondsOf = (from, to) =>
    series.filter((row) => row.t >= from - 1_000 && row.t <= to + 1_000);
  const roundStats = trace.fullRounds.map((round) => {
    const rows = secondsOf(round.start, round.end);
    return {
      ...round,
      gitSpawns: sum(rows.map((row) => row.spawns.git ?? 0)),
      eldP99: rows.length ? Math.max(...rows.map((row) => row.eldP99)) : null,
      eldMax: rows.length ? Math.max(...rows.map((row) => row.eldMax)) : null,
    };
  });
  const roundMedian = (key) =>
    roundStats.length
      ? percentile(
          roundStats.map((round) => round[key]),
          50,
        )
      : 0;
  const composer = cycles.map((cycle) => cycle.composer).filter((value) => value !== null);
  const ghCalls = ghStubCalls(NodePath.join(baseDir, "home"));

  Object.assign(out, {
    ...latencyStats(rpcLatencies, "rpc_probe"),
    rpc_probe_errors: rpcResult.errors,
    ...latencyStats(opens, "thread_open_under_load"),
    thread_open_under_load_mean_ms: trimmedMean(opens),
    thread_open_under_load_commit_mean_ms: trimmedMean(openCommits),
    refocus_reconnect_attempts: sum(cycles.map((cycle) => cycle.attempts)),
    refocus_reconnect_attempts_per_min:
      remoteHits.filter((hit) => hit.at >= wallStart && hit.at <= wallEnd).length / minutes,
    refocus_reconnect_longtask_ms: cycles.length
      ? sum(cycles.map((cycle) => cycle.longTaskMs)) / cycles.length
      : null,
    refocus_reconnect_longtask_max_ms: cycles.length
      ? Math.max(...cycles.map((cycle) => cycle.longTaskMs))
      : null,
    refocus_reconnect_composer_ms: trimmedMean(composer),
    refocus_reconnect_composer_p90_ms: percentile(composer, 90),
    refocus_reconnect_composer_missing_count: cycles.length - composer.length,
    pr_sync_rounds: roundStats.length,
    pr_sync_synchronize_runs: trace.synchronizeRuns,
    pr_sync_lookups_per_min: trace.lookupTotals.lookups / minutes,
    pr_sync_failed_lookups_per_min: trace.lookupTotals.failed / minutes,
    pr_sync_unauthenticated_lookups_per_min: trace.lookupTotals.unauthenticated / minutes,
    pr_sync_git_spawns_per_min: (server.spawns.byCommand.git ?? 0) / minutes,
    pr_sync_gh_spawns: server.spawns.byCommand.gh ?? 0,
    pr_sync_round_git_spawns: roundMedian("gitSpawns"),
    pr_sync_lookups_per_round: roundMedian("lookups"),
    pr_sync_failed_lookups_per_round: roundMedian("failed"),
    pr_sync_unauthenticated_lookups_per_round: roundMedian("unauthenticated"),
    pr_sync_round_ms: roundStats.length ? roundMedian("ms") : null,
    pr_sync_round_eld_p99_ms: roundStats.length
      ? Math.max(...roundStats.map((round) => round.eldP99 ?? 0))
      : null,
    pr_sync_round_eld_max_ms: roundStats.length
      ? Math.max(...roundStats.map((round) => round.eldMax ?? 0))
      : null,
    ...tickBursts(series),
    enrichment_requests_per_min: trace.enrichmentRequests / minutes,
    owner_shell_reads: trace.shellReads.length,
    owner_shell_read_ms: percentile(trace.shellReads, 50),
    owner_shell_read_max_ms: trace.shellReads.length ? Math.max(...trace.shellReads) : null,
    owner_tx_over_300_count: trace.transactionsOver300,
    server_eld_p99_ms: server.eventLoop.p99,
    server_eld_max_ms: server.eventLoop.max,
    server_sql_statements: server.sql.statements,
    server_sql_ms: server.sql.ms,
    owner_net_refused: server.network.refused,
    owner_net_refused_hosts: server.network.hosts,
    owner_browser_external: browserExternal,
    owner_github_api_sends: trace.githubApiSends,
    owner_http_client_spans: trace.httpClientSpans,
    owner_gh_stub_calls: ghCalls.length,
    owner_gh_stub_commands: [
      ...new Set(ghCalls.map((line) => line.split(" ").slice(0, 2).join(" "))),
    ],
    owner_worktrees_alive: aliveWorktrees(fixture),
    owner_server_gh: env.gh,
    owner_server_git: env.git,
    owner_spawns: server.spawns.byCommand,
    owner_sweep_runs: trace.sweepRuns,
    owner_shell_read_sweeps: trace.shellReadSweeps,
    owner_stream: streamResult,
    phase_seconds: (wallEnd - wallStart) / 1000,
    raw: {
      rpc_probe_slowest: [...rpcResult.samples].sort((a, b) => b[1] - a[1]).slice(0, 20),
      thread_open: opens.map((value) => Math.round(value * 10) / 10),
      refocus: cycles,
      pr_rounds: roundStats,
      shell_reads: trace.shellReads.map((value) => Math.round(value)),
      series: series.map((row) => [row.t - wallStart, row.sql, row.eldMax, row.spawns.git ?? 0]),
    },
  });
  return out;
}

export const OWNER_METRICS = [
  "rpc_probe_p50_ms",
  "rpc_probe_p90_ms",
  "rpc_probe_p99_ms",
  "rpc_probe_max_ms",
  "rpc_probe_over_100_count",
  "rpc_probe_over_250_count",
  "thread_open_under_load_mean_ms",
  "thread_open_under_load_p50_ms",
  "thread_open_under_load_p90_ms",
  "thread_open_under_load_p99_ms",
  "thread_open_under_load_max_ms",
  "thread_open_under_load_over_100_count",
  "thread_open_under_load_over_250_count",
  "refocus_reconnect_attempts",
  "refocus_reconnect_attempts_per_min",
  "refocus_reconnect_longtask_ms",
  "refocus_reconnect_longtask_max_ms",
  "refocus_reconnect_composer_ms",
  "refocus_reconnect_composer_p90_ms",
  "pr_sync_rounds",
  "pr_sync_lookups_per_min",
  "pr_sync_failed_lookups_per_min",
  "pr_sync_git_spawns_per_min",
  "pr_sync_round_git_spawns",
  "pr_sync_lookups_per_round",
  "pr_sync_failed_lookups_per_round",
  "pr_sync_round_ms",
  "pr_sync_round_eld_p99_ms",
  "pr_sync_round_eld_max_ms",
  "tick_sql_per_5s_max",
  "tick_sql_per_5s_p90",
  "tick_sql_ms_per_5s_max",
  "enrichment_requests_per_min",
  "owner_shell_reads",
  "owner_shell_read_ms",
  "owner_shell_read_max_ms",
  "owner_tx_over_300_count",
  "server_eld_p99_ms",
  "server_eld_max_ms",
  "server_sql_statements",
];

/** Network proof fields that must be 0 in every owner sample (owner_net_refused is not one). */
export const OWNER_NETWORK_FIELDS = [
  "owner_browser_external",
  "owner_http_client_spans",
  "owner_github_api_sends",
];
