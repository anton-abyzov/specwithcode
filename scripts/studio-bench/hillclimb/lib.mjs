// Shared helpers for the restart, load and reclaim hill-climb benchmarks.
// Standalone Node scripts: no Effect runtime, no app imports.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const here = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
export const SERVER_PROBE = NodePath.join(here, "serverProbe.mjs");

export const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
export const log = (...parts) => console.error("[hillclimb]", ...parts);

export const freePort = () =>
  new Promise((done, reject) => {
    const server = NodeNet.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => done(port));
    });
  });

export function loadPlaywright(root) {
  const require = NodeModule.createRequire(import.meta.url);
  const candidates = [
    process.env.STUDIO_PLAYWRIGHT_MODULE,
    "playwright",
    NodePath.join(root, "node_modules/playwright"),
    NodePath.join(root, "apps/server/node_modules/playwright-core"),
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      return require(candidate);
    } catch {}
  }
  throw new Error("Playwright not found; set STUDIO_PLAYWRIGHT_MODULE");
}

/**
 * Copies a seeded state directory. On APFS (macOS) every file is a copy-on-write
 * clone, so a multi-gigabyte seed copies in milliseconds; elsewhere it falls back to
 * a byte copy.
 */
export function copySeed(seedDir, baseDir) {
  NodeFS.cpSync(seedDir, baseDir, { recursive: true, mode: NodeFS.constants.COPYFILE_FICLONE });
}

/** Seeds a fresh state directory with the measured checkout's own seeder. */
export function seed(appRoot, baseDir, scale) {
  const seeder = NodePath.join(appRoot, "apps/server/integration/loadBenchSeed.ts");
  const output = NodeChildProcess.execFileSync(process.execPath, [seeder, baseDir, scale], {
    cwd: NodePath.dirname(seeder),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 64 << 20,
  });
  return JSON.parse(output.trim().split("\n").at(-1));
}

const servers = new Set();
const killAll = () => {
  for (const child of servers) if (child.exitCode === null) child.kill("SIGKILL");
};
process.once("exit", killAll);
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => {
    killAll();
    process.exit(130);
  });

/**
 * Starts `entry serve` on a throwaway base directory. Returns spawn-to-token and
 * spawn-to-ready times; ready means the environment descriptor answers 200, which
 * the server only does after command readiness.
 */
export async function startServer({
  entry,
  baseDir,
  port,
  extraEnv = {},
  probePort = null,
  setupHome = null,
}) {
  const home = NodePath.join(baseDir, "home");
  NodeFS.mkdirSync(home, { recursive: true });
  const homeEnv = setupHome ? setupHome(home) : {};
  const started = performance.now();
  // The probe is preloaded into the server's main thread only (serverProbe.mjs).
  const probe = probePort ? ["--import", NodeURL.pathToFileURL(SERVER_PROBE).href] : [];
  const child = NodeChildProcess.spawn(
    process.execPath,
    [
      ...probe,
      entry,
      "serve",
      "--host",
      "127.0.0.1",
      "--port",
      String(port),
      "--base-dir",
      baseDir,
      "--no-browser",
    ],
    {
      cwd: baseDir,
      env: {
        PATH: `${NodePath.dirname(process.execPath)}:/usr/bin:/bin:/usr/sbin:/sbin`,
        HOME: home,
        TMPDIR: NodePath.join(baseDir, "tmp"),
        LANG: "en_US.UTF-8",
        GIT_CONFIG_NOSYSTEM: "1",
        STUDIO_AUTO_BOOTSTRAP_PROJECT_FROM_CWD: "false",
        STUDIO_DISABLE_AUTO_UPDATE: "true",
        STUDIO_TRACE_SAMPLE_RATE: "1",
        ...(probePort ? { PERSI_BENCH_PROBE_PORT: String(probePort) } : {}),
        ...homeEnv,
        ...extraEnv,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  NodeFS.mkdirSync(NodePath.join(baseDir, "tmp"), { recursive: true });
  servers.add(child);
  child.once("exit", () => servers.delete(child));
  const logFile = NodeFS.createWriteStream(NodePath.join(baseDir, "server.log"), { flags: "a" });
  let buffer = "";
  let tokenMs = null;
  const credential = await new Promise((done, reject) => {
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`server did not print a token in 600 s: ${buffer.slice(-2000)}`));
    }, 600_000);
    const observe = (chunk) => {
      logFile.write(chunk);
      buffer = (buffer + chunk).slice(-65536);
      const match = buffer.match(/(?:^|\n)Token: ([^\s]+)/);
      if (match && tokenMs === null) {
        tokenMs = performance.now() - started;
        clearTimeout(timer);
        done(match[1]);
      }
    };
    child.stdout.on("data", observe);
    child.stderr.on("data", observe);
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`server exited ${code}: ${buffer.slice(-2000)}`));
    });
  });
  const readyMs = await waitReady(port, started, 600_000);
  return { child, credential, tokenMs, readyMs, probePort };
}

/**
 * A bench home that cannot reach the network through git or gh (the owner phase):
 *   - ~/.gitconfig refuses every git transport (protocol.allow=never), so a fetch,
 *     push or ls-remote against the fixture's GitHub-shaped remotes fails at once;
 *   - <home>/bin/gh is a stub that logs its arguments and answers `auth token` the way gh
 *     does without a login ("no oauth token"), so no GitHub credential exists and the
 *     GitHub API client never sends a request; every other gh call fails the same way;
 *   - the login shell files put <home>/bin first, because the server rebuilds its PATH
 *     from the login shell (fixPath), which would otherwise find a real gh.
 * Returns the env additions (PATH with the stub first). The probe's /env reports where
 * gh resolved inside the server, and its network guard refuses non-loopback connects.
 */
export function ownerHome(home) {
  const bin = NodePath.join(home, "bin");
  const log = NodePath.join(home, "gh-calls.log");
  NodeFS.mkdirSync(bin, { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(home, ".gitconfig"),
    [
      "[user]",
      "\tname = Load Bench",
      "\temail = bench@example.invalid",
      "[protocol]",
      "\tallow = never",
      "[credential]",
      "\thelper =",
      "[core]",
      "\taskPass =",
      "",
    ].join("\n"),
  );
  NodeFS.writeFileSync(
    NodePath.join(bin, "gh"),
    [
      "#!/bin/sh",
      `printf '%s\\n' "$*" >> '${log}'`,
      'case "$1" in',
      "  --version) echo 'gh version 0.0.0-persi-bench (stub)'; exit 0 ;;",
      "esac",
      "echo 'no oauth token found for github.com' >&2",
      "exit 1",
      "",
    ].join("\n"),
    { mode: 0o755 },
  );
  const line = `export PATH="${bin}:$PATH"\n`;
  for (const file of [".zshenv", ".zprofile", ".zshrc", ".bash_profile", ".bashrc", ".profile"])
    NodeFS.writeFileSync(NodePath.join(home, file), line);
  return {
    PATH: `${bin}:${NodePath.dirname(process.execPath)}:/usr/bin:/bin:/usr/sbin:/sbin`,
    GIT_TERMINAL_PROMPT: "0",
    GH_PROMPT_DISABLED: "1",
    STUDIO_DISABLE_HOSTED_SERVICES: "true",
  };
}

/** gh calls the stub saw (one line per call), or 0 when none. */
export function ghStubCalls(home) {
  try {
    return NodeFS.readFileSync(NodePath.join(home, "gh-calls.log"), "utf8")
      .split("\n")
      .filter(Boolean);
  } catch {
    return [];
  }
}

/** Every record of the server's trace file and its rotations, oldest file first. */
export function readTrace(baseDir) {
  const dir = NodePath.join(baseDir, "userdata", "logs");
  let names = [];
  try {
    names = NodeFS.readdirSync(dir).filter((name) => name.startsWith("server.trace.ndjson"));
  } catch {
    return [];
  }
  const order = (name) => Number(name.split(".").at(-1)) || 0;
  names.sort((a, b) => order(b) - order(a));
  const records = [];
  for (const name of names)
    for (const line of NodeFS.readFileSync(NodePath.join(dir, name), "utf8").split("\n")) {
      if (!line) continue;
      try {
        records.push(JSON.parse(line));
      } catch {}
    }
  return records;
}

/** Calls the preloaded server probe (serverProbe.mjs). */
export async function probe(port, path, init = {}) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    ...init,
    signal: AbortSignal.timeout(10_000),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(`probe ${path}: ${body.error ?? response.status}`);
  return body;
}

/**
 * Streams assistant and tool deltas into `threadIds` through the server's own event
 * sink (apps/server/integration/loadBenchStream.ts of the measured checkout).
 * Resolves `stop()` with the driver's achieved rates.
 */
export function startStreaming({ appRoot, probePort, threadIds, rate = 2.5, tag }) {
  const driver = NodePath.join(appRoot, "apps/server/integration/loadBenchStream.ts");
  const child = NodeChildProcess.spawn(
    process.execPath,
    [
      driver,
      "--port",
      String(probePort),
      "--threads",
      threadIds.join(","),
      "--rate",
      String(rate),
      "--tag",
      tag,
    ],
    { cwd: NodePath.dirname(driver), stdio: ["ignore", "pipe", "pipe"] },
  );
  servers.add(child);
  let output = "";
  let errors = "";
  child.stdout.on("data", (chunk) => (output += chunk));
  child.stderr.on("data", (chunk) => (errors = (errors + chunk).slice(-4000)));
  const exited = new Promise((done) => child.once("exit", done));
  return {
    async stop() {
      if (child.exitCode === null) child.kill("SIGTERM");
      const timeout = sleep(20_000).then(() => "timeout");
      if ((await Promise.race([exited, timeout])) === "timeout") child.kill("SIGKILL");
      servers.delete(child);
      const line = output.trim().split("\n").at(-1);
      try {
        return JSON.parse(line);
      } catch {
        return { error: `stream driver gave no result: ${errors.slice(-500)}` };
      }
    },
  };
}

/** Linear-interpolated percentile (0-100) of the finite values, or null. */
export function percentile(values, p) {
  const sorted = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const rank = (p / 100) * (sorted.length - 1);
  const low = Math.floor(rank);
  const high = Math.ceil(rank);
  return sorted[low] + (sorted[high] - sorted[low]) * (rank - low);
}

async function waitReady(port, started, timeoutMs) {
  const url = `http://127.0.0.1:${port}/.well-known/studio/environment`;
  while (performance.now() - started < timeoutMs) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(2_000) });
      if (response.ok) {
        await response.arrayBuffer();
        return performance.now() - started;
      }
    } catch {}
    await sleep(20);
  }
  throw new Error(`server not ready within ${timeoutMs} ms`);
}

export async function stopServer(child) {
  if (child.exitCode !== null) return;
  const exited = new Promise((done) => child.once("exit", done));
  child.kill("SIGTERM");
  const timeout = sleep(15_000).then(() => "timeout");
  if ((await Promise.race([exited, timeout])) === "timeout") child.kill("SIGKILL");
  await exited;
}

export function median(values) {
  const sorted = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const middle = sorted.length / 2;
  return sorted.length % 2 ? sorted[Math.floor(middle)] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** Deterministic PRNG so bootstrap intervals are reproducible run to run. */
function mulberry32(seedValue) {
  let state = seedValue >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Paired comparison: median of per-pair differences (candidate minus baseline)
 * with a 95% bootstrap interval. A gain counts only when the whole interval is
 * below zero (for lower-is-better metrics).
 */
export function pairedDelta(baseline, candidate, iterations = 4000) {
  const pairs = [];
  for (let index = 0; index < Math.min(baseline.length, candidate.length); index++)
    if (Number.isFinite(baseline[index]) && Number.isFinite(candidate[index]))
      pairs.push(candidate[index] - baseline[index]);
  if (pairs.length < 2) return { n: pairs.length, median: median(pairs), low: null, high: null };
  const random = mulberry32(pairs.length * 7919);
  const medians = [];
  for (let round = 0; round < iterations; round++) {
    const sample = [];
    for (let index = 0; index < pairs.length; index++)
      sample.push(pairs[Math.floor(random() * pairs.length)]);
    medians.push(median(sample));
  }
  medians.sort((a, b) => a - b);
  return {
    n: pairs.length,
    median: median(pairs),
    low: medians[Math.floor(0.025 * iterations)],
    high: medians[Math.floor(0.975 * iterations)],
  };
}

export function machine() {
  return {
    platform: NodeOS.platform(),
    arch: NodeOS.arch(),
    os: `${NodeOS.type()} ${NodeOS.release()}`,
    cpus: NodeOS.cpus().length,
    cpuModel: NodeOS.cpus()[0]?.model,
    memoryGb: Math.round(NodeOS.totalmem() / 2 ** 30),
    node: process.version,
    loadavg: NodeOS.loadavg().map((value) => Math.round(value * 100) / 100),
  };
}

/** Bytes on disk under a path (allocated blocks, like du), without following links. */
export function diskBytes(path) {
  let total = 0;
  const stack = [path];
  while (stack.length > 0) {
    const current = stack.pop();
    let stat;
    try {
      stat = NodeFS.lstatSync(current);
    } catch {
      continue;
    }
    total += stat.blocks * 512;
    if (stat.isDirectory())
      for (const name of NodeFS.readdirSync(current)) stack.push(NodePath.join(current, name));
  }
  return total;
}

// Holds write transactions on a fixture database, the way running threads write
// events: BEGIN IMMEDIATE, write, hold `holdMs`, commit, pause `gapMs`. Only ever
// pointed at a throwaway seeded database, never a live one.
const WRITER_SOURCE = `
const { DatabaseSync } = require("node:sqlite");
const [path, holdMs, gapMs] = process.argv.slice(1);
const db = new DatabaseSync(path);
db.exec("PRAGMA busy_timeout = 10000");
db.exec("CREATE TABLE IF NOT EXISTS hillclimb_writer_load (id INTEGER PRIMARY KEY, body BLOB)");
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const insert = db.prepare("INSERT INTO hillclimb_writer_load (body) VALUES (?)");
const body = Buffer.alloc(16384, 7);
for (;;) {
  db.exec("BEGIN IMMEDIATE");
  insert.run(body);
  pause(Number(holdMs));
  db.exec("COMMIT");
  pause(Number(gapMs));
}
`;

export function startWriterLoad(dbPath, { holdMs = 40, gapMs = 10 } = {}) {
  const child = NodeChildProcess.spawn(
    process.execPath,
    ["-e", WRITER_SOURCE, dbPath, String(holdMs), String(gapMs)],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  // Read stderr so a chatty child never blocks on a full pipe; keep the
  // tail to explain an unexpected exit.
  let errors = "";
  child.stderr.on("data", (chunk) => (errors = (errors + chunk).slice(-4000)));
  servers.add(child);
  child.once("exit", (code, signal) => {
    servers.delete(child);
    if (signal === null && code !== 0) {
      console.error(`writer load exited with code ${code}: ${errors.trim()}`);
    }
  });
  return () => {
    if (child.exitCode === null) child.kill("SIGKILL");
  };
}
