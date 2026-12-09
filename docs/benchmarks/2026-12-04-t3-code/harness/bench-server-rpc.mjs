#!/usr/bin/env node
/**
 * Reproducible Server & RPC Speed Benchmark Harness
 * Compares SpecWithCode 1.1.28 vs T3 Code 0.1.13 (Desktop Server w/ & w/o compile cache + CLI)
 * + raw git & Claude CLI baselines on M5 Max.
 *
 * Strictly isolated: uses scratch --base-dir and scratch git clones only.
 * Never touches live SpecWithCode userdata/statev2.sqlite* or shared checkouts.
 */
import { spawn, execSync, execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const SCRATCH = process.env.BENCH_SCRATCH || path.join(os.tmpdir(), "specwithcode-speed-bench");
// A SpecWithCode checkout with dependencies installed; ws and playwright-core are loaded from it.
const CHECKOUT = process.env.BENCH_CHECKOUT || process.cwd();
const SW_APP = path.join(SCRATCH, "SpecWithCode-isolated.app");
const T3_APP = path.join(SCRATCH, "t3code/desktop/T3 Code (Beta).app");
const T3_CLI = path.join(SCRATCH, "t3code/cli/t3-0.1.13-darwin-arm64/t3");
const REPO_SMALL = path.join(SCRATCH, "fixtures/repo-small");
const REPO_LARGE = path.join(SCRATCH, "fixtures/repo-large");
const OUT_FILE = path.join(SCRATCH, "results-server-rpc.json");

const wsPath = execSync(
  `find "${CHECKOUT}/node_modules/.pnpm" -name 'wrapper.mjs' -path '*/ws/*'`,
  { encoding: "utf8" },
)
  .trim()
  .split("\n")[0];
const { default: WebSocket } = await import(wsPath);

const TARGETS = {
  specwithcode: {
    label: "SpecWithCode 1.1.28 (Desktop Server)",
    cmd: [
      path.join(SW_APP, "Contents/MacOS/SpecWithCode"),
      path.join(SW_APP, "Contents/Resources/app.asar/apps/server/dist/bin.mjs"),
    ],
    env: { ELECTRON_RUN_AS_NODE: "1" },
  },
  t3code_desktop_cached: {
    label: "T3 Code 0.1.13 (Desktop Server + shipped server-compile-cache)",
    cmd: [
      path.join(T3_APP, "Contents/MacOS/T3 Code (Beta)"),
      path.join(T3_APP, "Contents/Resources/app.asar/apps/server/dist/bin.mjs"),
    ],
    env: {
      ELECTRON_RUN_AS_NODE: "1",
      NODE_COMPILE_CACHE: path.join(T3_APP, "Contents/Resources/server-compile-cache"),
    },
  },
  t3code_desktop_nocache: {
    label: "T3 Code 0.1.13 (Desktop Server, no compile cache)",
    cmd: [
      path.join(T3_APP, "Contents/MacOS/T3 Code (Beta)"),
      path.join(T3_APP, "Contents/Resources/app.asar/apps/server/dist/bin.mjs"),
    ],
    env: { ELECTRON_RUN_AS_NODE: "1" },
  },
  t3code_cli: {
    label: "T3 Code 0.1.13 (Standalone t3 CLI binary)",
    cmd: [T3_CLI],
    env: {},
  },
};

function stats(arr) {
  if (!arr.length) return { n: 0 };
  const s = [...arr].sort((a, b) => a - b);
  const sum = s.reduce((a, b) => a + b, 0);
  const pct = (p) => {
    const idx = Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1));
    return s[idx];
  };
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
let portCounter = Number(process.env.BENCH_PORT_BASE || 49200) + 0;
function nextPort() {
  return portCounter++;
}

async function waitForHttp200(url, timeoutMs = 25000) {
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(500) });
      if (res.status === 200) return performance.now();
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error(`HTTP 200 timeout on ${url}`);
}

async function startServerTimed(targetKey, baseDir, { reset = false } = {}) {
  const target = TARGETS[targetKey];
  if (reset) fs.rmSync(baseDir, { recursive: true, force: true });
  fs.mkdirSync(baseDir, { recursive: true });
  const port = nextPort();
  const t0 = performance.now();
  const proc = spawn(
    target.cmd[0],
    [
      ...target.cmd.slice(1),
      "serve",
      "--no-browser",
      "--host",
      "127.0.0.1",
      "--port",
      String(port),
      "--base-dir",
      baseDir,
    ],
    { env: { ...process.env, ...target.env }, stdio: ["ignore", "pipe", "pipe"] },
  );
  let token = null;
  let outBuf = "";
  const tokenPromise = new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`${targetKey} token timeout: ${outBuf.slice(-400)}`)),
      25000,
    );
    const onData = (c) => {
      outBuf += c.toString();
      const m = outBuf.match(/Token:\s*(\S+)/);
      if (m && !token) {
        token = m[1];
        clearTimeout(timer);
        resolve(token);
      }
    };
    proc.stdout.on("data", onData);
    proc.stderr.on("data", onData);
    proc.on("exit", (code) => {
      if (!token) {
        clearTimeout(timer);
        reject(new Error(`${targetKey} exited ${code}: ${outBuf.slice(-400)}`));
      }
    });
  });

  // Uniform readiness criterion: first HTTP 200 on /
  const tHttpReady = await waitForHttp200(`http://127.0.0.1:${port}/`);
  const httpReadyMs = tHttpReady - t0;
  await tokenPromise;

  const authRes = await fetch(`http://127.0.0.1:${port}/api/auth/browser-session`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: `http://127.0.0.1:${port}` },
    body: JSON.stringify({ credential: token }),
  });
  const cookie = authRes.headers.get("set-cookie")?.split(";")[0];
  return { proc, port, token, cookie, httpReadyMs, loadAvg: os.loadavg()[0] };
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

async function connectRpc(port, cookie, query = "orchestrationProtocol=2") {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?${query}`, {
    headers: { Cookie: cookie, Origin: `http://127.0.0.1:${port}` },
  });
  await new Promise((res, rej) => {
    ws.once("open", res);
    ws.once("error", rej);
  });
  let nextId = 1;
  const pending = new Map();
  const streamListeners = new Map();
  ws.on("message", (data) => {
    const raw = data.toString();
    const byteLen = Buffer.byteLength(raw, "utf8");
    const text = raw.startsWith("\x1e") ? raw.slice(1) : raw;
    let msg;
    try {
      msg = JSON.parse(text);
    } catch {
      return;
    }
    const id = msg.requestId;
    if (id !== undefined && streamListeners.has(id)) {
      streamListeners.get(id)(msg, byteLen);
    }
    if (id !== undefined && pending.has(id)) {
      const p = pending.get(id);
      if (msg._tag === "Exit") {
        pending.delete(id);
        if (msg.exit?._tag === "Success") p.resolve(msg.exit.value);
        else p.reject(new Error(JSON.stringify(msg.exit)));
      }
    }
  });
  const call = (tag, payload) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ _tag: "Request", id, tag, payload, headers: [] }));
    });
  const subscribe = (tag, payload, onMsg) => {
    const id = nextId++;
    streamListeners.set(id, (msg, byteLen) => {
      if (msg._tag === "Chunk") {
        ws.send(JSON.stringify({ _tag: "Ack", requestId: id }));
      }
      onMsg(msg, byteLen);
    });
    ws.send(JSON.stringify({ _tag: "Request", id, tag, payload, headers: [] }));
    return id;
  };
  return { ws, call, subscribe };
}

function getProcessTreePids(rootPid) {
  const pids = new Set([rootPid]);
  try {
    const out = execSync("ps -eo pid=,ppid=", { encoding: "utf8" });
    const children = new Map();
    for (const line of out.trim().split("\n")) {
      const [pidStr, ppidStr] = line.trim().split(/\s+/);
      const pid = Number(pidStr),
        ppid = Number(ppidStr);
      if (!children.has(ppid)) children.set(ppid, []);
      children.get(ppid).push(pid);
    }
    const queue = [rootPid];
    while (queue.length) {
      const cur = queue.shift();
      for (const ch of children.get(cur) || []) {
        if (!pids.has(ch)) {
          pids.add(ch);
          queue.push(ch);
        }
      }
    }
  } catch {}
  return [...pids];
}

function measureTreeMemoryAndCpu(rootPid) {
  const pids = getProcessTreePids(rootPid);
  let totalRssKb = 0;
  let totalCpuPct = 0;
  let totalFootprintMb = null;
  try {
    const out = execSync(`ps -p ${pids.join(",")} -o pid=,rss=,pcpu=`, { encoding: "utf8" });
    for (const line of out.trim().split("\n")) {
      const parts = line.trim().split(/\s+/);
      if (parts.length >= 3) {
        totalRssKb += Number(parts[1]) || 0;
        totalCpuPct += Number(parts[2]) || 0;
      }
    }
  } catch {}
  try {
    let sumBytes = 0;
    let ok = false;
    for (const pid of pids) {
      const out = execFileSync("/usr/bin/footprint", ["--pid", String(pid), "-f", "bytes"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      });
      const m =
        out.match(/phys_footprint:\s*([\d,]+)\s*B/i) || out.match(/Footprint:\s*([\d,]+)\s*B/i);
      if (m) {
        sumBytes += Number(m[1].replace(/,/g, ""));
        ok = true;
      }
    }
    if (ok) totalFootprintMb = Number((sumBytes / (1024 * 1024)).toFixed(2));
  } catch {}
  return {
    pids,
    rssMb: Number((totalRssKb / 1024).toFixed(2)),
    physFootprintMb: totalFootprintMb,
    cpuPct: Number(totalCpuPct.toFixed(2)),
  };
}

function dirSizeBytes(p) {
  const out = execSync(`du -sk "${p}"`, { encoding: "utf8" }).trim().split(/\s+/)[0];
  return Number(out) * 1024;
}

const results = {
  meta: {
    timestamp: new Date().toISOString(),
    machine: process.env.BENCH_MACHINE_LABEL || "unnamed",
    cpu: os.cpus()[0]?.model,
    cpuCount: os.cpus().length,
    totalMemGb: Number((os.totalmem() / 1024 ** 3).toFixed(1)),
    osRelease: execSync("sw_vers -productVersion", { encoding: "utf8" }).trim(),
    nodeVersion: process.version,
    gitVersion: execSync("git --version", { encoding: "utf8" }).trim(),
    claudeCliVersion: execSync("claude --version", { encoding: "utf8" }).trim(),
    initialLoadAvg: os.loadavg(),
    specwithcodeVersion: "1.1.28",
    t3codeVersion: "0.1.13 (stable release; nightlies exist)",
    claudeDesktopVersion: (() => {
      try {
        return `${execSync("defaults read /Applications/Claude.app/Contents/Info.plist CFBundleShortVersionString", { encoding: "utf8" }).trim()} (installed; not automated)`;
      } catch {
        return "not installed";
      }
    })(),
  },
  benchmarks: {},
};

console.log("=== B11: Bundle & Package Size Footprint ===");
results.benchmarks.B11_bundle_footprint = {
  specwithcode_app_mb: Number((dirSizeBytes(SW_APP) / 1024 ** 2).toFixed(1)),
  specwithcode_asar_mb: Number(
    (fs.statSync(path.join(SW_APP, "Contents/Resources/app.asar")).size / 1024 ** 2).toFixed(1),
  ),
  t3code_app_mb: Number((dirSizeBytes(T3_APP) / 1024 ** 2).toFixed(1)),
  t3code_asar_mb: Number(
    (fs.statSync(path.join(T3_APP, "Contents/Resources/app.asar")).size / 1024 ** 2).toFixed(1),
  ),
  t3code_server_compile_cache_mb: Number(
    (
      dirSizeBytes(path.join(T3_APP, "Contents/Resources/server-compile-cache")) /
      1024 ** 2
    ).toFixed(1),
  ),
  t3code_cli_dir_mb: Number((dirSizeBytes(path.dirname(T3_CLI)) / 1024 ** 2).toFixed(1)),
  claude_desktop_app_mb: Number((dirSizeBytes("/Applications/Claude.app") / 1024 ** 2).toFixed(1)),
};
console.log(results.benchmarks.B11_bundle_footprint);

console.log(
  "\n=== B1a: Server Cold Start — Fresh DB (includes migrations, 10 interleaved samples + 1 warmup) ===",
);
{
  const keys = ["specwithcode", "t3code_desktop_cached", "t3code_desktop_nocache", "t3code_cli"];
  const samples = Object.fromEntries(keys.map((k) => [k, []]));
  const loads = [];
  for (const k of keys) {
    const s = await startServerTimed(k, path.join(SCRATCH, `b1-warmup-${k}`), { reset: true });
    await stopServer(s.proc);
  }
  for (let i = 0; i < 10; i++) {
    const order = i % 2 === 0 ? keys : [...keys].reverse();
    loads.push(Number(os.loadavg()[0].toFixed(2)));
    for (const k of order) {
      const s = await startServerTimed(k, path.join(SCRATCH, `b1-fresh-${k}-${i}`), {
        reset: true,
      });
      samples[k].push(s.httpReadyMs);
      await stopServer(s.proc);
    }
  }
  results.benchmarks.B1a_server_start_fresh_db_ms = {
    unit: "ms",
    readiness: "spawn -> first HTTP 200 on / (warm disk cache, fresh DB w/ migrations)",
    loadAvgRange: [Math.min(...loads), Math.max(...loads)],
    results: Object.fromEntries(keys.map((k) => [k, stats(samples[k])])),
  };
  for (const k of keys)
    console.log(
      `  ${k}: median=${results.benchmarks.B1a_server_start_fresh_db_ms.results[k].median}ms p95=${results.benchmarks.B1a_server_start_fresh_db_ms.results[k].p95}ms`,
    );
}

console.log("\n=== B1b: Server Cold Start — Warm Existing DB (20 interleaved samples) ===");
{
  const keys = ["specwithcode", "t3code_desktop_cached", "t3code_desktop_nocache", "t3code_cli"];
  const samples = Object.fromEntries(keys.map((k) => [k, []]));
  const loads = [];
  for (let i = 0; i < 20; i++) {
    const order = i % 2 === 0 ? keys : [...keys].reverse();
    loads.push(Number(os.loadavg()[0].toFixed(2)));
    for (const k of order) {
      const s = await startServerTimed(k, path.join(SCRATCH, `b1-warmup-${k}`), { reset: false });
      samples[k].push(s.httpReadyMs);
      await stopServer(s.proc);
    }
  }
  results.benchmarks.B1b_server_start_warm_db_ms = {
    unit: "ms",
    readiness: "spawn -> first HTTP 200 on / (warm disk cache, existing empty DB)",
    loadAvgRange: [Math.min(...loads), Math.max(...loads)],
    results: Object.fromEntries(keys.map((k) => [k, stats(samples[k])])),
  };
  for (const k of keys)
    console.log(
      `  ${k}: median=${results.benchmarks.B1b_server_start_warm_db_ms.results[k].median}ms p95=${results.benchmarks.B1b_server_start_warm_db_ms.results[k].p95}ms`,
    );
}

console.log("\n=== B1d: Claude Code CLI Cold Startup (20 samples) ===");
{
  execFileSync("claude", ["--version"], { stdio: "ignore" });
  const samples = [];
  for (let i = 0; i < 20; i++) {
    const t0 = performance.now();
    execFileSync("claude", ["--version"], { stdio: "ignore" });
    samples.push(performance.now() - t0);
  }
  results.benchmarks.B1d_claude_cli_version_ms = {
    unit: "ms",
    command: "claude --version",
    results: { claude_cli: stats(samples) },
  };
  console.log(
    `  claude --version: median=${results.benchmarks.B1d_claude_cli_version_ms.results.claude_cli.median}ms p95=${results.benchmarks.B1d_claude_cli_version_ms.results.claude_cli.p95}ms`,
  );
}

console.log("\n=== Start persistent isolated servers for B3, B4, B5, B6, B7, B10 ===");
const swDir = path.join(SCRATCH, "bench-live-specwithcode");
const t3Dir = path.join(SCRATCH, "bench-live-t3code");
const swSrv = await startServerTimed("specwithcode", swDir, { reset: true });
const t3Srv = await startServerTimed("t3code_desktop_cached", t3Dir, { reset: true });

try {
  const swRpc = await connectRpc(swSrv.port, swSrv.cookie);
  const t3Rpc = await connectRpc(t3Srv.port, t3Srv.cookie);

  await new Promise((r) => setTimeout(r, 3000));
  const idleEmpty = {
    specwithcode: measureTreeMemoryAndCpu(swSrv.proc.pid),
    t3code: measureTreeMemoryAndCpu(t3Srv.proc.pid),
  };

  console.log("\n=== B3: Project Create (10 samples) & Thread Create (25 samples) ===");
  const projCreate = { specwithcode: [], t3code: [] };
  const threadCreate = { specwithcode: [], t3code: [] };
  for (let i = 0; i < 10; i++) {
    const order = i % 2 === 0 ? ["specwithcode", "t3code"] : ["t3code", "specwithcode"];
    for (const app of order) {
      const rpc = app === "specwithcode" ? swRpc : t3Rpc;
      const pid = `proj-b3-${i}-${crypto.randomUUID().slice(0, 8)}`;
      const dir = path.join(SCRATCH, `fixtures/dummy-proj-${app}-${i}`);
      fs.mkdirSync(dir, { recursive: true });
      const t0 = performance.now();
      await rpc.call("projects.mutate", {
        type: "project.create",
        commandId: `cmd-${crypto.randomUUID()}`,
        projectId: pid,
        title: `DummyProj ${i}`,
        workspaceRoot: dir,
        createdAt: new Date().toISOString(),
      });
      projCreate[app].push(performance.now() - t0);
    }
  }
  const swProjId = `proj-small-sw`;
  const t3ProjId = `proj-small-t3`;
  await swRpc.call("projects.mutate", {
    type: "project.create",
    commandId: `cmd-${crypto.randomUUID()}`,
    projectId: swProjId,
    title: "BenchSmall",
    workspaceRoot: REPO_SMALL,
    createdAt: new Date().toISOString(),
  });
  await t3Rpc.call("projects.mutate", {
    type: "project.create",
    commandId: `cmd-${crypto.randomUUID()}`,
    projectId: t3ProjId,
    title: "BenchSmall",
    workspaceRoot: REPO_SMALL,
    createdAt: new Date().toISOString(),
  });

  const createdThreads = { specwithcode: [], t3code: [] };
  for (let i = 0; i < 25; i++) {
    const order = i % 2 === 0 ? ["specwithcode", "t3code"] : ["t3code", "specwithcode"];
    for (const app of order) {
      const rpc = app === "specwithcode" ? swRpc : t3Rpc;
      const projectId = app === "specwithcode" ? swProjId : t3ProjId;
      const threadId = `thread-b3-${app}-${i}`;
      const t0 = performance.now();
      await rpc.call("orchestration.dispatchCommand", {
        type: "thread.create",
        commandId: `cmd-${crypto.randomUUID()}`,
        threadId,
        projectId,
        title: `Bench Thread ${i}`,
        modelSelection: { provider: "claudeAgent", model: "claude-sonnet-4-6" },
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        createdBy: "user",
        creationSource: "web",
        createdAt: new Date().toISOString(),
      });
      threadCreate[app].push(performance.now() - t0);
      createdThreads[app].push(threadId);
    }
  }
  results.benchmarks.B3a_project_create_rpc_ms = {
    unit: "ms",
    results: { specwithcode: stats(projCreate.specwithcode), t3code: stats(projCreate.t3code) },
  };
  results.benchmarks.B3b_thread_create_rpc_ms = {
    unit: "ms",
    results: { specwithcode: stats(threadCreate.specwithcode), t3code: stats(threadCreate.t3code) },
  };
  console.log(
    `  project.create: sw=${results.benchmarks.B3a_project_create_rpc_ms.results.specwithcode.median}ms t3=${results.benchmarks.B3a_project_create_rpc_ms.results.t3code.median}ms`,
  );
  console.log(
    `  thread.create:  sw=${results.benchmarks.B3b_thread_create_rpc_ms.results.specwithcode.median}ms t3=${results.benchmarks.B3b_thread_create_rpc_ms.results.t3code.median}ms`,
  );

  console.log("\n=== B5: Model Switch RPC Latency (25 interleaved samples) ===");
  const modelSwitch = { specwithcode: [], t3code: [] };
  for (let i = 0; i < 25; i++) {
    const model = i % 2 === 0 ? "claude-opus-4-6" : "claude-sonnet-4-6";
    const order = i % 2 === 0 ? ["specwithcode", "t3code"] : ["t3code", "specwithcode"];
    for (const app of order) {
      const rpc = app === "specwithcode" ? swRpc : t3Rpc;
      const threadId = createdThreads[app][0];
      const t0 = performance.now();
      await rpc.call("orchestration.dispatchCommand", {
        type: "thread.model-selection.set",
        commandId: `cmd-${crypto.randomUUID()}`,
        threadId,
        modelSelection: { provider: "claudeAgent", model },
        createdAt: new Date().toISOString(),
      });
      modelSwitch[app].push(performance.now() - t0);
    }
  }
  results.benchmarks.B5_model_switch_rpc_ms = {
    unit: "ms",
    results: { specwithcode: stats(modelSwitch.specwithcode), t3code: stats(modelSwitch.t3code) },
  };
  console.log(
    `  model-switch: sw=${results.benchmarks.B5_model_switch_rpc_ms.results.specwithcode.median}ms t3=${results.benchmarks.B5_model_switch_rpc_ms.results.t3code.median}ms`,
  );

  console.log("\n=== B6: Second-Client Loopback Propagation (25 interleaved samples) ===");
  {
    const prop = { specwithcode: [], t3code: [] };
    const swClient2 = await connectRpc(swSrv.port, swSrv.cookie);
    const t3Client2 = await connectRpc(t3Srv.port, t3Srv.cookie);
    const waiters = { specwithcode: null, t3code: null };
    const onShell = (app) => (msg) => {
      if (msg._tag === "Chunk" && waiters[app]) {
        const str = JSON.stringify(msg.values);
        if (str.includes(waiters[app].needle)) {
          const w = waiters[app];
          waiters[app] = null;
          w.resolve(performance.now());
        }
      }
    };
    swClient2.subscribe(
      "orchestration.subscribeShell",
      { afterSequence: 0, requestCompletionMarker: true },
      onShell("specwithcode"),
    );
    t3Client2.subscribe(
      "orchestration.subscribeShell",
      { afterSequence: 0, requestCompletionMarker: true },
      onShell("t3code"),
    );
    await new Promise((r) => setTimeout(r, 400));

    for (let i = 0; i < 25; i++) {
      const order = i % 2 === 0 ? ["specwithcode", "t3code"] : ["t3code", "specwithcode"];
      for (const app of order) {
        const rpc = app === "specwithcode" ? swRpc : t3Rpc;
        const threadId = createdThreads[app][0];
        const needle = `PropTitle-${app}-${i}-${crypto.randomUUID().slice(0, 6)}`;
        const p = new Promise((resolve, reject) => {
          const t = setTimeout(() => reject(new Error(`prop timeout ${app} ${i}`)), 5000);
          waiters[app] = {
            needle,
            resolve: (ts) => {
              clearTimeout(t);
              resolve(ts);
            },
          };
        });
        const t0 = performance.now();
        await rpc.call("orchestration.dispatchCommand", {
          type: "thread.metadata.update",
          commandId: `cmd-${crypto.randomUUID()}`,
          threadId,
          title: needle,
        });
        const tRecv = await p;
        prop[app].push(tRecv - t0);
      }
    }
    swClient2.ws.close();
    t3Client2.ws.close();
    results.benchmarks.B6_second_client_propagation_ms = {
      unit: "ms",
      description:
        "Client A thread.metadata.update -> Client B orchestration.subscribeShell push received over loopback",
      results: { specwithcode: stats(prop.specwithcode), t3code: stats(prop.t3code) },
    };
    console.log(
      `  2nd-client prop: sw=${results.benchmarks.B6_second_client_propagation_ms.results.specwithcode.median}ms t3=${results.benchmarks.B6_second_client_propagation_ms.results.t3code.median}ms`,
    );
  }

  console.log(
    "\n=== B4a: Worktree Creation — Small Repo (100 files, 20 interleaved samples + raw git baseline) ===",
  );
  {
    const wtSmall = { specwithcode: [], t3code: [], raw_git: [] };
    for (let i = 0; i < 20; i++) {
      const order =
        i % 2 === 0 ? ["specwithcode", "t3code", "raw_git"] : ["raw_git", "t3code", "specwithcode"];
      for (const app of order) {
        const br = `bench-wt-s-${app}-${i}-${Date.now()}`;
        if (app === "raw_git") {
          const wtPath = path.join(SCRATCH, `raw-wt-s-${i}`);
          fs.rmSync(wtPath, { recursive: true, force: true });
          const t0 = performance.now();
          execFileSync("git", ["-C", REPO_SMALL, "worktree", "add", "-b", br, wtPath, "main"], {
            stdio: "ignore",
          });
          wtSmall.raw_git.push(performance.now() - t0);
          execFileSync("git", ["-C", REPO_SMALL, "worktree", "remove", "--force", wtPath], {
            stdio: "ignore",
          });
          execFileSync("git", ["-C", REPO_SMALL, "branch", "-D", br], { stdio: "ignore" });
        } else {
          const rpc = app === "specwithcode" ? swRpc : t3Rpc;
          const t0 = performance.now();
          const res = await rpc.call("vcs.createWorktree", {
            cwd: REPO_SMALL,
            refName: "main",
            newRefName: br,
            path: null,
          });
          wtSmall[app].push(performance.now() - t0);
          if (res?.worktree?.path) {
            await rpc
              .call("vcs.removeWorktree", { cwd: REPO_SMALL, path: res.worktree.path, force: true })
              .catch(() => {});
          }
          try {
            execFileSync("git", ["-C", REPO_SMALL, "branch", "-D", br], { stdio: "ignore" });
          } catch {}
        }
      }
    }
    results.benchmarks.B4a_worktree_small_100files_ms = {
      unit: "ms",
      repo: "fixtures/repo-small (100 tracked files, local ref main)",
      results: {
        specwithcode: stats(wtSmall.specwithcode),
        t3code: stats(wtSmall.t3code),
        raw_git: stats(wtSmall.raw_git),
      },
    };
    console.log(
      `  wt-small: sw=${stats(wtSmall.specwithcode).median}ms t3=${stats(wtSmall.t3code).median}ms raw_git=${stats(wtSmall.raw_git).median}ms`,
    );
  }

  console.log(
    "\n=== B4b: Worktree Creation — Large Repo (34,467 files, 10 interleaved samples + raw git baseline) ===",
  );
  {
    const largeBranch = execFileSync(
      "git",
      ["-C", REPO_LARGE, "rev-parse", "--abbrev-ref", "HEAD"],
      { encoding: "utf8" },
    ).trim();
    const wtLarge = { specwithcode: [], t3code: [], raw_git: [] };
    for (let i = 0; i < 10; i++) {
      const order =
        i % 2 === 0 ? ["specwithcode", "t3code", "raw_git"] : ["raw_git", "t3code", "specwithcode"];
      for (const app of order) {
        const br = `bench-wt-l-${app}-${i}-${Date.now()}`;
        if (app === "raw_git") {
          const wtPath = path.join(SCRATCH, `raw-wt-l-${i}`);
          fs.rmSync(wtPath, { recursive: true, force: true });
          const t0 = performance.now();
          execFileSync(
            "git",
            ["-C", REPO_LARGE, "worktree", "add", "-b", br, wtPath, largeBranch],
            { stdio: "ignore" },
          );
          wtLarge.raw_git.push(performance.now() - t0);
          execFileSync("git", ["-C", REPO_LARGE, "worktree", "remove", "--force", wtPath], {
            stdio: "ignore",
          });
          execFileSync("git", ["-C", REPO_LARGE, "branch", "-D", br], { stdio: "ignore" });
        } else {
          const rpc = app === "specwithcode" ? swRpc : t3Rpc;
          const t0 = performance.now();
          const res = await rpc.call("vcs.createWorktree", {
            cwd: REPO_LARGE,
            refName: largeBranch,
            newRefName: br,
            path: null,
          });
          wtLarge[app].push(performance.now() - t0);
          if (res?.worktree?.path) {
            try {
              execFileSync(
                "git",
                ["-C", REPO_LARGE, "worktree", "remove", "--force", res.worktree.path],
                { stdio: "ignore" },
              );
            } catch {}
            fs.rmSync(res.worktree.path, { recursive: true, force: true });
          }
          try {
            execFileSync("git", ["-C", REPO_LARGE, "worktree", "prune"], { stdio: "ignore" });
          } catch {}
          try {
            execFileSync("git", ["-C", REPO_LARGE, "branch", "-D", br], { stdio: "ignore" });
          } catch {}
        }
      }
    }
    results.benchmarks.B4b_worktree_large_34kfiles_ms = {
      unit: "ms",
      repo: `fixtures/repo-large (34,467 tracked files, local ref ${largeBranch})`,
      results: {
        specwithcode: stats(wtLarge.specwithcode),
        t3code: stats(wtLarge.t3code),
        raw_git: stats(wtLarge.raw_git),
      },
    };
    console.log(
      `  wt-large: sw=${stats(wtLarge.specwithcode).median}ms t3=${stats(wtLarge.t3code).median}ms raw_git=${stats(wtLarge.raw_git).median}ms`,
    );
  }

  if (process.env.SKIP_500_SEED === "1") {
    results.benchmarks.B10_idle_resource_footprint = { emptyDb: idleEmpty };
    swRpc.ws.close();
    t3Rpc.ws.close();
    await stopServer(swSrv.proc);
    await stopServer(t3Srv.proc);
    const outPath = process.env.OUT_FILE || path.join(SCRATCH, "results-server-part1.json");
    fs.writeFileSync(outPath, JSON.stringify(results, null, 2));
    console.log(`\nSaved Part 1 server/RPC results to ${outPath}`);
    process.exit(0);
  }

  console.log(
    "\n=== B7: Seed 500 Threads via RPC & Measure Shell Snapshot Sync + Wire Bytes (20 samples) ===",
  );
  {
    const seedTime = { specwithcode: 0, t3code: 0 };
    for (const app of ["specwithcode", "t3code"]) {
      const rpc = app === "specwithcode" ? swRpc : t3Rpc;
      const projectId = app === "specwithcode" ? swProjId : t3ProjId;
      const t0 = performance.now();
      for (let b = 0; b < 475; b += 25) {
        await Promise.all(
          Array.from({ length: 25 }, (_, j) => {
            const idx = 25 + b + j;
            return rpc.call("orchestration.dispatchCommand", {
              type: "thread.create",
              commandId: `cmd-seed-${app}-${idx}`,
              threadId: `thread-500-${app}-${idx}`,
              projectId,
              title: `Workspace Thread #${String(idx).padStart(3, "0")} — Feature ${idx % 20}`,
              modelSelection: { provider: "claudeAgent", model: "claude-sonnet-4-6" },
              runtimeMode: "full-access",
              interactionMode: "default",
              branch: null,
              worktreePath: null,
              createdBy: "user",
              creationSource: "web",
              createdAt: new Date(Date.now() - (500 - idx) * 60000).toISOString(),
            });
          }),
        );
      }
      seedTime[app] = Number((performance.now() - t0).toFixed(1));
    }
    console.log(`  Seeded 500 threads: sw=${seedTime.specwithcode}ms t3=${seedTime.t3code}ms`);

    const syncMs = { specwithcode: [], t3code: [] };
    const syncBytes = { specwithcode: [], t3code: [] };
    const syncKinds = { specwithcode: {}, t3code: {} };
    for (let i = 0; i < 20; i++) {
      const order = i % 2 === 0 ? ["specwithcode", "t3code"] : ["t3code", "specwithcode"];
      for (const app of order) {
        const srv = app === "specwithcode" ? swSrv : t3Srv;
        const c = await connectRpc(srv.port, srv.cookie);
        let bytes = 0;
        const t0 = performance.now();
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error(`shell sync timeout ${app}`)), 10000);
          c.subscribe(
            "orchestration.subscribeShell",
            { afterSequence: 0, requestCompletionMarker: true },
            (msg, bLen) => {
              bytes += bLen;
              if (msg._tag === "Chunk") {
                const vals = msg.values || [];
                for (const v of vals) {
                  const k = v?.kind || "unknown";
                  syncKinds[app][k] = (syncKinds[app][k] || 0) + 1;
                }
                if (vals.some((v) => v?.kind === "synchronized")) {
                  clearTimeout(timer);
                  resolve();
                }
              }
            },
          );
        });
        syncMs[app].push(performance.now() - t0);
        syncBytes[app].push(bytes);
        c.ws.close();
      }
    }
    results.benchmarks.B7a_500thread_shell_snapshot_ms = {
      unit: "ms",
      seed475ThreadsBatchMs: seedTime,
      syncFrameKindsAcross20Samples: syncKinds,
      wireBytesMedian: {
        specwithcode: stats(syncBytes.specwithcode).median,
        t3code: stats(syncBytes.t3code).median,
      },
      results: {
        specwithcode: stats(syncMs.specwithcode),
        t3code: stats(syncMs.t3code),
      },
    };
    console.log(
      `  500-thread shell sync: sw=${stats(syncMs.specwithcode).median}ms (${stats(syncBytes.specwithcode).median} B) t3=${stats(syncMs.t3code).median}ms (${stats(syncBytes.t3code).median} B)`,
    );

    await new Promise((r) => setTimeout(r, 3000));
    const idle500 = {
      specwithcode: measureTreeMemoryAndCpu(swSrv.proc.pid),
      t3code: measureTreeMemoryAndCpu(t3Srv.proc.pid),
    };
    results.benchmarks.B10_idle_resource_footprint = {
      emptyDb: idleEmpty,
      threads500Db: idle500,
    };
    console.log(
      `  Idle 500-thread footprint: sw=${JSON.stringify(idle500.specwithcode)} t3=${JSON.stringify(idle500.t3code)}`,
    );
  }

  swRpc.ws.close();
  t3Rpc.ws.close();
} finally {
  await stopServer(swSrv.proc);
  await stopServer(t3Srv.proc);
}

console.log("\n=== B1c: Server Cold Start — Large 500-Thread DB (15 interleaved samples) ===");
{
  const samples = { specwithcode: [], t3code_desktop_cached: [], t3code_desktop_nocache: [] };
  for (let i = 0; i < 15; i++) {
    const order =
      i % 2 === 0
        ? ["specwithcode", "t3code_desktop_cached", "t3code_desktop_nocache"]
        : ["t3code_desktop_nocache", "t3code_desktop_cached", "specwithcode"];
    for (const k of order) {
      const dir = k === "specwithcode" ? swDir : t3Dir;
      const s = await startServerTimed(k, dir, { reset: false });
      samples[k].push(s.httpReadyMs);
      await stopServer(s.proc);
    }
  }
  results.benchmarks.B1c_server_start_500thread_db_ms = {
    unit: "ms",
    readiness: "spawn -> first HTTP 200 on / (500-thread SQLite DB)",
    results: {
      specwithcode: stats(samples.specwithcode),
      t3code_desktop_cached: stats(samples.t3code_desktop_cached),
      t3code_desktop_nocache: stats(samples.t3code_desktop_nocache),
    },
  };
  for (const [k, v] of Object.entries(
    results.benchmarks.B1c_server_start_500thread_db_ms.results,
  )) {
    console.log(`  ${k}: median=${v.median}ms p95=${v.p95}ms`);
  }
}

fs.writeFileSync(OUT_FILE, JSON.stringify(results, null, 2));
console.log(`\nSaved server/RPC results to ${OUT_FILE}`);
