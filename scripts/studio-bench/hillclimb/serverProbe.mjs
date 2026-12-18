// Server probe for the hill-climb benchmark, preloaded into the server under test
// with `node --import <this file> <entry> serve ...` (see startServer in lib.mjs).
// It works on any build, unmodified:
//   - event-loop delay histogram (perf_hooks.monitorEventLoopDelay, 1 ms resolution)
//   - SQL statements and their synchronous time, by wrapping node:sqlite's
//     StatementSync and DatabaseSync.exec (every statev2 statement runs through them)
//   - owner phase only (PERSI_BENCH_PROBE_OWNER=1): child processes the main thread
//     starts, by command (git, gh, ...), by wrapping node:child_process (patched before
//     the app loads, then synced into its ESM exports)
//   - a per-second series since the last reset: event-loop delay p99 and max, SQL
//     statements and ms, spawns by command (5-second tick bursts, PR sync rounds)
//   - owner phase only: a network guard. Any socket connect from the main thread to a
//     host other than loopback is refused before DNS and counted, so the owner phase
//     never leaves the machine. Other phases run the app's network code unchanged.
// and, on builds that carry the BenchEventWriter layer, a door for streamed events.
// A loopback HTTP endpoint on PERSI_BENCH_PROBE_PORT answers:
//   GET  /stats          {eventLoop, sql, writes, spawns, network, uptimeMs}
//   GET  /series         per-second rows since the last reset
//   GET  /env            the server's PATH after its own PATH repair, and where gh/git resolve
//   POST /reset          clears the histogram and the counters
//   GET  /writer         {writer: boolean}
//   POST /events         JSON array of encoded domain events, written through the sink
// Only the main thread of the process that loaded it is probed; workers ignore it.
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodePerfHooks from "node:perf_hooks";
import * as NodeWorkerThreads from "node:worker_threads";

const port = Number(process.env.PERSI_BENCH_PROBE_PORT);
if (NodeWorkerThreads.isMainThread && Number.isFinite(port) && port > 0) {
  // Children (providers, git, workers) must not inherit the probe.
  delete process.env.PERSI_BENCH_PROBE_PORT;
  const ownerMode = process.env.PERSI_BENCH_PROBE_OWNER === "1";
  delete process.env.PERSI_BENCH_PROBE_OWNER;
  const sqlite = NodeModule.createRequire(import.meta.url)("node:sqlite");
  const loop = NodePerfHooks.monitorEventLoopDelay({ resolution: 1 });
  loop.enable();
  const sql = { statements: 0, ms: 0, maxMs: 0, slow: 0 };
  const writes = { batches: 0, events: 0, failures: 0, ms: 0, lastError: null };
  let since = performance.now();

  const time = (target, method) => {
    const original = target[method];
    if (typeof original !== "function") return;
    target[method] = function probed(...args) {
      const started = performance.now();
      try {
        return original.apply(this, args);
      } finally {
        const elapsed = performance.now() - started;
        sql.statements++;
        sql.ms += elapsed;
        if (elapsed > sql.maxMs) sql.maxMs = elapsed;
        if (elapsed >= 50) sql.slow++;
      }
    };
  };
  for (const method of ["all", "get", "run", "iterate"])
    time(sqlite.StatementSync.prototype, method);
  time(sqlite.DatabaseSync.prototype, "exec");

  // Child processes by command. Patched on the CommonJS module, then synced into the
  // ESM named exports, before any app module imports them.
  const require = NodeModule.createRequire(import.meta.url);
  const childProcess = require("node:child_process");
  const spawns = { total: 0, byCommand: {} };
  const countSpawn = (command) => {
    const name = NodePath.basename(String(command ?? "?"));
    spawns.total++;
    spawns.byCommand[name] = (spawns.byCommand[name] ?? 0) + 1;
    second.spawns[name] = (second.spawns[name] ?? 0) + 1;
  };
  for (const method of ownerMode ? ["spawn", "spawnSync", "execFile", "execFileSync"] : []) {
    const original = childProcess[method];
    childProcess[method] = function probedSpawn(command, ...rest) {
      countSpawn(command);
      return original.call(this, command, ...rest);
    };
  }
  for (const method of ownerMode ? ["exec", "execSync"] : []) {
    const original = childProcess[method];
    childProcess[method] = function probedExec(command, ...rest) {
      countSpawn(String(command).trim().split(/\s+/)[0]);
      return original.call(this, command, ...rest);
    };
  }

  // Network guard: loopback only. A refused connect fails like a closed port.
  const net = require("node:net");
  const network = { refused: 0, hosts: {} };
  const loopback = (host) =>
    host === undefined ||
    host === null ||
    host === "" ||
    host === "localhost" ||
    host === "::1" ||
    /^127\./.test(host) ||
    /^::ffff:127\./.test(host);
  const connect = net.Socket.prototype.connect;
  if (ownerMode)
    net.Socket.prototype.connect = function guardedConnect(...args) {
      const first = Array.isArray(args[0]) ? args[0][0] : args[0];
      const options = typeof first === "object" && first !== null ? first : null;
      const path =
        options?.path ?? (typeof first === "string" && Number.isNaN(Number(first)) ? first : null);
      const host = options ? options.host : typeof args[1] === "string" ? args[1] : undefined;
      if (path === null && !loopback(host)) {
        network.refused++;
        network.hosts[host] = (network.hosts[host] ?? 0) + 1;
        const error = Object.assign(new Error(`persi bench: connect to ${host} refused`), {
          code: "ECONNREFUSED",
        });
        process.nextTick(() => this.destroy(error));
        return this;
      }
      return connect.apply(this, args);
    };
  if (ownerMode) NodeModule.syncBuiltinESMExports();

  // Per-second rows: loop delay of that second, SQL and spawns in it.
  const loopSecond = NodePerfHooks.monitorEventLoopDelay({ resolution: 1 });
  loopSecond.enable();
  let second = { spawns: {} };
  let sqlMark = { statements: 0, ms: 0 };
  let series = [];
  const tick = setInterval(() => {
    series.push({
      t: Date.now(),
      eldP99: Math.round((loopSecond.percentile(99) / 1e6) * 100) / 100,
      eldMax: Math.round((loopSecond.max / 1e6) * 100) / 100,
      sql: sql.statements - sqlMark.statements,
      sqlMs: Math.round((sql.ms - sqlMark.ms) * 100) / 100,
      spawns: second.spawns,
    });
    if (series.length > 3_600) series.shift();
    loopSecond.reset();
    sqlMark = { statements: sql.statements, ms: sql.ms };
    second = { spawns: {} };
  }, 1_000);
  tick.unref();

  const resolveOnPath = (name) => {
    for (const dir of (process.env.PATH ?? "").split(":")) {
      if (!dir) continue;
      try {
        NodeFS.accessSync(NodePath.join(dir, name), NodeFS.constants.X_OK);
        return NodePath.join(dir, name);
      } catch {}
    }
    return null;
  };

  let writer = null;
  globalThis.__persiBenchProbe = {
    registerEventWriter(write) {
      writer = write;
    },
  };

  const ms = (ns) => Math.round((ns / 1e6) * 100) / 100;
  const stats = () => ({
    uptimeMs: Math.round(performance.now() - since),
    eventLoop: {
      p50: ms(loop.percentile(50)),
      p90: ms(loop.percentile(90)),
      p99: ms(loop.percentile(99)),
      max: ms(loop.max),
      mean: ms(loop.mean),
      samples: loop.count,
    },
    sql: { ...sql, ms: Math.round(sql.ms * 100) / 100, maxMs: Math.round(sql.maxMs * 100) / 100 },
    writes: { ...writes, ms: Math.round(writes.ms) },
    spawns: { total: spawns.total, byCommand: { ...spawns.byCommand } },
    network: { refused: network.refused, hosts: { ...network.hosts } },
  });
  const reset = () => {
    loop.reset();
    Object.assign(sql, { statements: 0, ms: 0, maxMs: 0, slow: 0 });
    Object.assign(writes, { batches: 0, events: 0, failures: 0, ms: 0, lastError: null });
    Object.assign(spawns, { total: 0, byCommand: {} });
    Object.assign(network, { refused: 0, hosts: {} });
    series = [];
    loopSecond.reset();
    sqlMark = { statements: 0, ms: 0 };
    second = { spawns: {} };
    since = performance.now();
  };
  const reply = (response, status, body) => {
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(body));
  };

  const server = NodeHttp.createServer((request, response) => {
    if (request.method === "GET" && request.url === "/stats") return reply(response, 200, stats());
    if (request.method === "GET" && request.url === "/series")
      return reply(response, 200, { series });
    if (request.method === "GET" && request.url === "/env")
      return reply(response, 200, {
        path: process.env.PATH ?? "",
        gh: resolveOnPath("gh"),
        git: resolveOnPath("git"),
      });
    if (request.method === "GET" && request.url === "/writer")
      return reply(response, 200, { writer: writer !== null });
    if (request.method === "POST" && request.url === "/reset") {
      reset();
      return reply(response, 200, { ok: true });
    }
    if (request.method === "POST" && request.url === "/events") {
      const chunks = [];
      request.on("data", (chunk) => chunks.push(chunk));
      request.on("end", () => {
        if (writer === null)
          return reply(response, 503, { error: "no event writer in this build" });
        const started = performance.now();
        let events;
        try {
          events = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        } catch (error) {
          return reply(response, 400, { error: String(error) });
        }
        writer(events).then(
          (stored) => {
            writes.batches++;
            writes.events += stored;
            writes.ms += performance.now() - started;
            reply(response, 200, { stored });
          },
          (error) => {
            writes.failures++;
            writes.lastError = String(error?.message ?? error).slice(0, 500);
            reply(response, 500, { error: writes.lastError });
          },
        );
      });
      return;
    }
    reply(response, 404, { error: "not found" });
  });
  server.listen(port, "127.0.0.1");
  // Never keep a stopping server alive.
  server.unref();
}
