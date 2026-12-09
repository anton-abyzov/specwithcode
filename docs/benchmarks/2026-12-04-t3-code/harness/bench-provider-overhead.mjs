#!/usr/bin/env node
/**
 * Reproducible Real Provider Turn Dispatch Overhead Benchmark (B9)
 * Compares SpecWithCode 1.1.28 vs T3 Code 0.1.13 vs raw `claude -p` CLI baseline
 * on the same prompt and model (claude-sonnet-4-6) in interleaved A/B/C rounds.
 *
 * Separates app dispatch overhead from upstream Anthropic API latency.
 */
import { spawn, execSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const SCRATCH = process.env.BENCH_SCRATCH || path.join(os.tmpdir(), "specwithcode-speed-bench");
// A SpecWithCode checkout with dependencies installed; ws and playwright-core are loaded from it.
const CHECKOUT = process.env.BENCH_CHECKOUT || process.cwd();
const SW_APP = path.join(SCRATCH, "SpecWithCode-isolated.app");
const T3_APP = path.join(SCRATCH, "t3code/desktop/T3 Code (Beta).app");
const REPO_SMALL = path.join(SCRATCH, "fixtures/repo-small");
const OUT_FILE = path.join(SCRATCH, "results-provider-overhead.json");

const wsPath = execSync(
  `find "${CHECKOUT}/node_modules/.pnpm" -name 'wrapper.mjs' -path '*/ws/*'`,
  { encoding: "utf8" },
)
  .trim()
  .split("\n")[0];
const { default: WebSocket } = await import(wsPath);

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
let portCounter = Number(process.env.BENCH_PORT_BASE || 49200) + 500;
async function startServer(key, baseDir) {
  const t = TARGETS[key];
  fs.rmSync(baseDir, { recursive: true, force: true });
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
    const timer = setTimeout(() => reject(new Error(`${key} start timeout`)), 25000);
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
  const cookie = authRes.headers.get("set-cookie").split(";")[0];
  return { proc, port, cookie };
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

async function connectRpc(port, cookie) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?orchestrationProtocol=2`, {
    headers: { Cookie: cookie, Origin: `http://127.0.0.1:${port}` },
  });
  await new Promise((res, rej) => {
    ws.once("open", res);
    ws.once("error", rej);
  });
  let nextId = 1;
  const pending = new Map();
  const listeners = new Map();
  ws.on("message", (data) => {
    const raw = data.toString();
    const text = raw.startsWith("\x1e") ? raw.slice(1) : raw;
    let msg;
    try {
      msg = JSON.parse(text);
    } catch {
      return;
    }
    const id = msg.requestId;
    if (id !== undefined && listeners.has(id)) listeners.get(id)(msg);
    if (id !== undefined && pending.has(id) && msg._tag === "Exit") {
      const p = pending.get(id);
      pending.delete(id);
      if (msg.exit?._tag === "Success") p.resolve(msg.exit.value);
      else p.reject(new Error(JSON.stringify(msg.exit)));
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
    listeners.set(id, (msg) => {
      if (msg._tag === "Chunk") ws.send(JSON.stringify({ _tag: "Ack", requestId: id }));
      onMsg(msg);
    });
    ws.send(JSON.stringify({ _tag: "Request", id, tag, payload, headers: [] }));
    return id;
  };
  return { ws, call, subscribe };
}

async function runRawClaudeTurn(prompt) {
  const t0 = performance.now();
  let ttftMs = null;
  return new Promise((resolve, reject) => {
    const p = spawn(
      "claude",
      ["-p", "--model", "claude-sonnet-4-6", "--output-format", "stream-json", "--verbose", prompt],
      { cwd: REPO_SMALL, stdio: ["ignore", "pipe", "pipe"] },
    );
    let buf = "";
    let errBuf = "";
    p.stdout.on("data", (c) => {
      buf += c.toString();
      const lines = buf.split("\n");
      buf = lines.pop() || "";
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const ev = JSON.parse(line);
          if (ttftMs === null && (ev.type === "assistant" || ev.type === "content_block_delta")) {
            ttftMs = performance.now() - t0;
          }
        } catch {}
      }
    });
    p.stderr.on("data", (c) => {
      errBuf += c.toString();
    });
    p.on("exit", (code) => {
      const totalMs = performance.now() - t0;
      if (code !== 0) reject(new Error(`claude exit ${code}: ${errBuf.slice(-300)}`));
      else resolve({ ttftMs: ttftMs ?? totalMs, totalMs });
    });
  });
}

async function runAppTurn(rpc, projectId, appKey, idx, prompt) {
  const threadId = `thread-b9-${appKey}-${idx}-${crypto.randomUUID().slice(0, 6)}`;
  await rpc.call("orchestration.dispatchCommand", {
    type: "thread.create",
    commandId: `cmd-${crypto.randomUUID()}`,
    threadId,
    projectId,
    title: `B9 Turn ${idx}`,
    modelSelection: { provider: "claudeAgent", model: "claude-sonnet-4-6" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    createdBy: "user",
    creationSource: "web",
    createdAt: new Date().toISOString(),
  });

  let ttftMs = null;
  let runningMs = null;
  let totalMs = null;
  let rpcAckMs = null;
  let finalStatus = null;
  let errorDetail = null;
  let sawStart = false;
  let timer = null;

  const done = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`${appKey} turn ${idx} timeout`)), 90000);
    rpc.subscribe("orchestration.subscribeThread", { threadId, afterSequence: 0 }, (msg) => {
      if (msg._tag !== "Chunk") return;
      for (const val of msg.values || []) {
        if (val?.kind !== "event" || !val.event) continue;
        const ev = val.event;
        const p = ev.payload || ev;
        if (ev.type === "run.created" || ev.type === "run.updated") {
          const st = p.status || p.run?.status;
          if (!sawStart && (st === "starting" || st === "running")) {
            sawStart = true;
            if (runningMs === null) runningMs = performance.now() - tStart;
          }
          if (st === "running" && runningMs === null) {
            runningMs = performance.now() - tStart;
          }
          if (st === "completed" || st === "failed" || st === "cancelled") {
            finalStatus = st;
            if (st !== "completed") {
              errorDetail =
                p.error || p.lastError || p.run?.error || JSON.stringify(p).slice(0, 200);
            }
            totalMs = performance.now() - tStart;
            clearTimeout(timer);
            resolve();
          }
        }
        if (ev.type === "message.updated" || ev.type === "assistant_message") {
          const role = p.role || p.message?.role;
          const text = p.text ?? p.message?.text ?? "";
          if (
            ttftMs === null &&
            (role === "assistant" || ev.type === "assistant_message") &&
            String(text).length > 0
          ) {
            ttftMs = performance.now() - tStart;
          }
        }
      }
    });
  });

  await new Promise((r) => setTimeout(r, 150));
  const tStart = performance.now();
  try {
    await rpc.call("orchestration.dispatchCommand", {
      type: "message.dispatch",
      commandId: `cmd-${crypto.randomUUID()}`,
      threadId,
      messageId: `msg-${crypto.randomUUID()}`,
      text: prompt,
      attachments: [],
      modelSelection: { provider: "claudeAgent", model: "claude-sonnet-4-6" },
      dispatchMode: { type: "start_immediately" },
      createdBy: "user",
      creationSource: "web",
      createdAt: new Date().toISOString(),
    });
  } catch (err) {
    clearTimeout(timer);
    throw err;
  }
  rpcAckMs = performance.now() - tStart;
  await done;
  if (finalStatus !== "completed") {
    throw new Error(`${appKey} turn ${idx} ended with status=${finalStatus}: ${errorDetail}`);
  }
  return { rpcAckMs, runningMs, ttftMs: ttftMs ?? totalMs, totalMs };
}

const PROMPT = "Reply with the single word: OK";
const swSrv = await startServer("specwithcode", path.join(SCRATCH, "b9-sw"));
const t3Srv = await startServer("t3code", path.join(SCRATCH, "b9-t3"));

const rounds = { specwithcode: [], t3code: [], raw_claude_cli: [] };
try {
  const swRpc = await connectRpc(swSrv.port, swSrv.cookie);
  const t3Rpc = await connectRpc(t3Srv.port, t3Srv.cookie);
  await swRpc.call("projects.mutate", {
    type: "project.create",
    commandId: `cmd-${crypto.randomUUID()}`,
    projectId: "proj-b9-sw",
    title: "B9",
    workspaceRoot: REPO_SMALL,
    createdAt: new Date().toISOString(),
  });
  await t3Rpc.call("projects.mutate", {
    type: "project.create",
    commandId: `cmd-${crypto.randomUUID()}`,
    projectId: "proj-b9-t3",
    title: "B9",
    workspaceRoot: REPO_SMALL,
    createdAt: new Date().toISOString(),
  });

  console.log(
    "=== B9: Real Claude Turn Dispatch Overhead (5 interleaved rounds, claude-sonnet-4-6) ===",
  );
  for (let i = 0; i < 5; i++) {
    const order =
      i % 2 === 0
        ? ["specwithcode", "t3code", "raw_claude_cli"]
        : ["raw_claude_cli", "t3code", "specwithcode"];
    for (const target of order) {
      try {
        if (target === "raw_claude_cli") {
          const r = await runRawClaudeTurn(PROMPT);
          rounds.raw_claude_cli.push(r);
          console.log(
            `  round ${i} raw_claude_cli: ttft=${r.ttftMs.toFixed(0)}ms total=${r.totalMs.toFixed(0)}ms`,
          );
        } else {
          const rpc = target === "specwithcode" ? swRpc : t3Rpc;
          const pid = target === "specwithcode" ? "proj-b9-sw" : "proj-b9-t3";
          const r = await runAppTurn(rpc, pid, target, i, PROMPT);
          rounds[target].push(r);
          console.log(
            `  round ${i} ${target}: ack=${r.rpcAckMs.toFixed(1)}ms running=${r.runningMs?.toFixed(0)}ms ttft=${r.ttftMs.toFixed(0)}ms total=${r.totalMs.toFixed(0)}ms`,
          );
        }
      } catch (e) {
        console.error(`  round ${i} ${target} FAILED:`, e.message);
        rounds[target].push({ error: e.message });
      }
    }
  }
  swRpc.ws.close();
  t3Rpc.ws.close();
} finally {
  await stopServer(swSrv.proc);
  await stopServer(t3Srv.proc);
}

const ok = (arr) => arr.filter((x) => !x.error);
const output = {
  meta: {
    timestamp: new Date().toISOString(),
    model: "claude-sonnet-4-6",
    prompt: PROMPT,
    loadAvg: os.loadavg(),
  },
  results: {
    specwithcode: {
      rpcAckMs: stats(ok(rounds.specwithcode).map((x) => x.rpcAckMs)),
      runningMs: stats(
        ok(rounds.specwithcode)
          .map((x) => x.runningMs)
          .filter((x) => x != null),
      ),
      ttftMs: stats(ok(rounds.specwithcode).map((x) => x.ttftMs)),
      totalMs: stats(ok(rounds.specwithcode).map((x) => x.totalMs)),
      raw: rounds.specwithcode,
    },
    t3code: {
      rpcAckMs: stats(ok(rounds.t3code).map((x) => x.rpcAckMs)),
      runningMs: stats(
        ok(rounds.t3code)
          .map((x) => x.runningMs)
          .filter((x) => x != null),
      ),
      ttftMs: stats(ok(rounds.t3code).map((x) => x.ttftMs)),
      totalMs: stats(ok(rounds.t3code).map((x) => x.totalMs)),
      raw: rounds.t3code,
    },
    raw_claude_cli: {
      ttftMs: stats(ok(rounds.raw_claude_cli).map((x) => x.ttftMs)),
      totalMs: stats(ok(rounds.raw_claude_cli).map((x) => x.totalMs)),
      raw: rounds.raw_claude_cli,
    },
  },
};

fs.writeFileSync(OUT_FILE, JSON.stringify(output, null, 2));
console.log(`\nSaved provider overhead results to ${OUT_FILE}`);
