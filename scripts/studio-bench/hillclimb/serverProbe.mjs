// Server probe for the hill-climb benchmark, preloaded into the server under test
// with `node --import <this file> <entry> serve ...` (see startServer in lib.mjs).
// It works on any build, unmodified:
//   - event-loop delay histogram (perf_hooks.monitorEventLoopDelay, 1 ms resolution)
//   - SQL statements and their synchronous time, by wrapping node:sqlite's
//     StatementSync and DatabaseSync.exec (every statev2 statement runs through them)
// and, on builds that carry the BenchEventWriter layer, a door for streamed events.
// A loopback HTTP endpoint on PERSI_BENCH_PROBE_PORT answers:
//   GET  /stats          {eventLoop, sql, writes, uptimeMs}
//   POST /reset          clears the histogram and the counters
//   GET  /writer         {writer: boolean}
//   POST /events         JSON array of encoded domain events, written through the sink
// Only the main thread of the process that loaded it is probed; workers ignore it.
import * as NodeHttp from "node:http";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { isMainThread } from "node:worker_threads";
import { createRequire } from "node:module";

const port = Number(process.env.PERSI_BENCH_PROBE_PORT);
if (isMainThread && Number.isFinite(port) && port > 0) {
  // Children (providers, git, workers) must not inherit the probe.
  delete process.env.PERSI_BENCH_PROBE_PORT;
  const sqlite = createRequire(import.meta.url)("node:sqlite");
  const loop = monitorEventLoopDelay({ resolution: 1 });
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
  for (const method of ["all", "get", "run", "iterate"]) time(sqlite.StatementSync.prototype, method);
  time(sqlite.DatabaseSync.prototype, "exec");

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
  });
  const reset = () => {
    loop.reset();
    Object.assign(sql, { statements: 0, ms: 0, maxMs: 0, slow: 0 });
    Object.assign(writes, { batches: 0, events: 0, failures: 0, ms: 0, lastError: null });
    since = performance.now();
  };
  const reply = (response, status, body) => {
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(body));
  };

  const server = NodeHttp.createServer((request, response) => {
    if (request.method === "GET" && request.url === "/stats") return reply(response, 200, stats());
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
        if (writer === null) return reply(response, 503, { error: "no event writer in this build" });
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
