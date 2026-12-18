// Grades one recorded run of collect.mjs: the app's frames against independent OS samples (1922).
//   node grade.mjs <private-run-dir>   -> prints the report and writes grade.json there
// Tolerances are fixed here, before any run is read. Output carries no thread or project names.
import * as NodeFS from "node:fs";
const dir = process.argv[2];
const TOL = {
  conservationCores: 0.02,
  conservationMemoryBytes: 1 << 20,
  hostCpuRel: 0.02,
  hostCpuCores: 0.1,
  processCpuMedianRel: 0.02,
  processCpuP95Rel: 0.1,
  processCpuAggregateRel: 0.02,
  processMinCpuSeconds: 1,
  ownerCpuRel: 0.1,
  ownerCpuSeconds: 1,
  readableCpuRel: 0.05,
  memoryMedianRel: 0.02,
  memoryP95Rel: 0.1,
  memoryAggregateRel: 0.03,
  memoryMinBytes: 50 << 20,
  hostMemoryRel: 0.03,
  diskRel: 0.005,
  orphanCpuShare: 0.005,
};
const lines = (name) =>
  NodeFS.readFileSync(`${dir}/${name}`, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));
const json = (name) => JSON.parse(NodeFS.readFileSync(`${dir}/${name}`, "utf8"));
const uid = process.getuid();
const MONTHS = {
  Jan: 0,
  Feb: 1,
  Mar: 2,
  Apr: 3,
  May: 4,
  Jun: 5,
  Jul: 6,
  Aug: 7,
  Sep: 8,
  Oct: 9,
  Nov: 10,
  Dec: 11,
};
const cpuSeconds = (text) => {
  const [days, rest] = text.includes("-") ? text.split("-") : ["0", text];
  return rest.split(":").reduce((s, part) => s * 60 + Number(part), 0) + Number(days) * 86400;
};
const parsePs = (stdout) => {
  const rows = new Map();
  for (const line of stdout.split("\n")) {
    const m = line.match(
      /^\s*(\d+)\s+(\d+)\s+(\d+)\s+\w{3}\s+(\w{3})\s+(\d+)\s+(\d+):(\d+):(\d+)\s+(\d{4})\s+(\S+)\s+(\d+)\s+(.*)$/,
    );
    if (!m) continue;
    const start = `${m[9]}-${MONTHS[m[4]]}-${m[5]}T${m[6]}:${m[7]}:${m[8]}`;
    rows.set(`${m[1]}@${start}`, {
      startIso: new Date(+m[9], MONTHS[m[4]], +m[5], +m[6], +m[7], +m[8]).toISOString(),
      pid: +m[1],
      ppid: +m[2],
      uid: +m[3],
      start,
      cpu: cpuSeconds(m[10]),
      rssBytes: +m[11] * 1024,
      comm: m[12],
    });
  }
  return rows;
};
const quantile = (values, q) => {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
};
const round = (x, d = 3) => (x === null || x === undefined ? x : +x.toFixed(d));
const rel = (a, b) => (b === 0 ? (a === 0 ? 0 : Infinity) : a / b - 1);

// Frames, one per reading. The first is the cached reading from before the subscription.
const seen = new Set();
const frames = lines("frames.jsonl")
  .map((f) => ({
    arrivedAtMs: f.arrivedAtMs,
    bytes: f.bytes,
    ...f.value.snapshot,
    t: Date.parse(f.value.snapshot.readAt),
  }))
  .filter((f) => f.status === "ok" && !seen.has(f.t) && seen.add(f.t));
const parseWithChildren = (stdout) =>
  new Map(
    (stdout ?? "")
      .split("\n")
      .map((l) => l.trim().split(/\s+/))
      .filter((p) => p.length === 2)
      .map(([pid, time]) => [+pid, cpuSeconds(time)]),
  );
const ps = lines("ps.jsonl").map((s) => {
  const rows = parsePs(s.stdout),
    total = parseWithChildren(s.withChildren);
  // `ps -S` adds the CPU of children the process has reaped; the difference is that credit.
  for (const row of rows.values())
    row.reaped = Math.max(0, (total.get(row.pid) ?? row.cpu) - row.cpu);
  return { t: (s.before + s.after) / 2, tookMs: s.after - s.before, rows };
});
// Kernel tick counters are 32-bit and wrap (about every 27 days per core at 100 Hz): unwrap them.
const ticks = lines("hostticks.jsonl");
for (let i = 1; i < ticks.length; i++)
  for (const k of ["user", "system", "nice", "idle"])
    while (ticks[i][k] < ticks[i - 1][k]) ticks[i][k] += 2 ** 32;
const a = 1,
  b = frames.findLastIndex((f) => f.t <= ps.at(-1).t);
const tA = frames[a].t,
  tB = frames[b].t,
  windowSeconds = (tB - tA) / 1000;

/** Independent cumulative CPU of one process at time t, by interpolation between ps samples. */
const pidStart = new Map();
for (const s of ps) for (const [key, row] of s.rows) if (!pidStart.has(key)) pidStart.set(key, row);
const series = new Map();
for (const s of ps)
  for (const [key, row] of s.rows)
    (series.get(key) ?? series.set(key, []).get(key)).push([s.t, row.cpu, row.cpu + row.reaped]);
const at = (points, t, col = 1) => {
  if (t < points[0][0] - 1500 || t > points.at(-1)[0] + 1500) return null;
  let i = points.findIndex((p) => p[0] >= t);
  if (i <= 0) return i === 0 ? points[0][col] : points.at(-1)[col];
  const p0 = points[i - 1],
    p1 = points[i];
  return p0[col] + ((p1[col] - p0[col]) * (t - p0[0])) / (p1[0] - p0[0]);
};
/**
 * Independent CPU-seconds of a set of processes in the window, as far as ps can see them.
 * A process alive at both ends contributes its exact rise. One that started or exited
 * contributes what was observed between its first and last sighting, so this is a lower
 * bound: CPU burnt between the last sighting and the exit is invisible to ps (macOS `ps -S`
 * returned no reaped-children time in this check). The known-answer workload covers that part.
 */
const windowCpu = (keys) => {
  let seconds = 0,
    steady = 0,
    churn = 0;
  for (const key of keys) {
    const points = series.get(key),
      first = at(points, tA),
      last = at(points, tB);
    if (first !== null && last !== null) {
      seconds += last - first;
      steady += 1;
      continue;
    }
    churn += 1;
    const bornInWindow =
      points[0][0] > tA + 1500 && Date.parse(pidStart.get(key).startIso) >= tA - 2000;
    seconds += (last ?? points.at(-1)[1]) - (first ?? (bornInWindow ? 0 : points[0][1]));
  }
  return { seconds, steady, churn };
};
const psDelta = new Map(),
  partial = new Map();
for (const [key, points] of series) {
  const c0 = at(points, tA),
    c1 = at(points, tB);
  if (c0 !== null && c1 !== null) psDelta.set(key, c1 - c0);
  else partial.set(key, points.at(-1)[1] - points[0][1]);
}
// The app keys a process by pid and start; ps prints start to the second.
const keyOfPid = new Map();
for (const key of series.keys()) {
  const pid = +key.split("@")[0];
  (keyOfPid.get(pid) ?? keyOfPid.set(pid, []).get(pid)).push(key);
}
const psKey = (pid) => {
  const keys = keyOfPid.get(pid);
  return keys?.length === 1 ? keys[0] : null;
};

// G1 conservation in every frame.
const conservation = {
  frames: 0,
  maxCpuGapCores: 0,
  maxMemoryGapBytes: 0,
  duplicatePids: 0,
  clamped: 0,
  maxKindGapCores: 0,
};
for (const f of frames) {
  conservation.frames += 1;
  const cpu = f.owners.reduce((s, o) => s + o.cpuCores, 0),
    mem = f.owners.reduce((s, o) => s + o.memoryBytes, 0);
  const kinds = Object.values(f.totals.byKind).reduce((s, k) => s + k.cpuCores, 0);
  if (f.totals.cpuCoresBusy >= f.totals.cpuCount - 1e-9) conservation.clamped += 1;
  else
    conservation.maxCpuGapCores = Math.max(
      conservation.maxCpuGapCores,
      Math.abs(cpu - f.totals.cpuCoresBusy),
    );
  conservation.maxKindGapCores = Math.max(conservation.maxKindGapCores, Math.abs(kinds - cpu));
  conservation.maxMemoryGapBytes = Math.max(
    conservation.maxMemoryGapBytes,
    Math.abs(mem - f.totals.memoryUsedBytes),
  );
  conservation.duplicatePids +=
    f.processes.length - new Set(f.processes.map((p) => `${p.pid}@${p.startTimeMs}`)).size;
}

// Integrals over [tA, tB].
const appProcess = new Map(),
  appOwner = new Map(),
  ownerOfPid = new Map(),
  listedIn = new Map(),
  appStart = new Map(),
  appParent = new Map(),
  appRole = new Map(),
  finishedOwner = new Map();
let reportsFinished = false;
let appBusy = 0,
  listedCpu = 0;
const busySeries = [];
for (let i = a + 1; i <= b; i++) {
  const f = frames[i],
    dt = (f.t - frames[i - 1].t) / 1000;
  appBusy += f.totals.cpuCoresBusy * dt;
  busySeries.push(f.totals.cpuCoresBusy);
  for (const o of f.owners) {
    appOwner.set(o.id, (appOwner.get(o.id) ?? 0) + o.cpuCores * dt);
    if (o.finishedCpuCores !== undefined) {
      finishedOwner.set(o.id, (finishedOwner.get(o.id) ?? 0) + o.finishedCpuCores * dt);
      reportsFinished = true;
    }
  }
  for (const p of f.processes) {
    appProcess.set(p.pid, (appProcess.get(p.pid) ?? 0) + p.cpuCores * dt);
    listedCpu += p.cpuCores * dt;
    listedIn.set(p.pid, (listedIn.get(p.pid) ?? 0) + 1);
    ownerOfPid.set(p.pid, p.ownerId);
    appStart.set(p.pid, p.startTimeMs);
    appParent.set(p.pid, p.ppid);
    appRole.set(p.pid, p.role);
  }
}
const steps = b - a;

// G2 host CPU against kernel ticks.
const tickAt = (t) => {
  const i = ticks.findIndex((x) => x.atMs >= t);
  const p = ticks[Math.max(0, i - 1)],
    n = ticks[i < 0 ? ticks.length - 1 : i];
  const w = n.atMs === p.atMs ? 0 : (t - p.atMs) / (n.atMs - p.atMs);
  const mix = (k) => p[k] + (n[k] - p[k]) * w;
  return { busy: mix("user") + mix("system") + mix("nice"), idle: mix("idle") };
};
const k0 = tickAt(tA),
  k1 = tickAt(tB);
const cpuCount = frames[b].totals.cpuCount;
const hostCores = ((k1.busy - k0.busy) / (k1.busy - k0.busy + k1.idle - k0.idle)) * cpuCount;
const appCores = appBusy / windowSeconds;

// G3 per-process CPU, for processes listed in every frame of the window.
const processRows = [];
for (const [pid, appSeconds] of appProcess) {
  const key = psKey(pid);
  if (key === null || !psDelta.has(key) || listedIn.get(pid) !== steps) continue;
  processRows.push({ pid, appSeconds, psSeconds: psDelta.get(key), uid: pidStart.get(key).uid });
}
// Other users' processes are not readable without privileges: the app shows them as labelled
// estimates from its own ps reading, outside its totals. They are reported, not graded.
const graded = processRows.filter((r) => r.uid === uid && r.psSeconds >= TOL.processMinCpuSeconds);
const estimates = processRows.filter(
  (r) => r.uid !== uid && r.psSeconds >= TOL.processMinCpuSeconds,
);
const processRel = graded.map((r) => Math.abs(rel(r.appSeconds, r.psSeconds)));
const sum = (rows, k) => rows.reduce((s, r) => s + r[k], 0);

// G4 whole-machine split by who can be read.
let psOwn = 0,
  psOther = 0,
  psPartialOwn = 0,
  psPartialOther = 0;
for (const [key, d] of psDelta) {
  if (pidStart.get(key).uid === uid) psOwn += d;
  else psOther += d;
}
for (const [key, d] of partial) {
  if (pidStart.get(key).uid === uid) psPartialOwn += d;
  else psPartialOther += d;
}
const ownKeys = [...pidStart].filter(([, r]) => r.uid === uid).map(([k]) => k),
  otherKeys = [...pidStart].filter(([, r]) => r.uid !== uid).map(([k]) => k);
const osOwn = windowCpu(ownKeys),
  osOther = windowCpu(otherKeys);
let appReadable = 0,
  appSystem = 0;
const kindOf = new Map(frames[b].owners.map((o) => [o.id, o.kind]));
for (const f of frames) for (const o of f.owners) kindOf.set(o.id, o.kind);
for (const [id, s] of appOwner) {
  if (kindOf.get(id) === "system") appSystem += s;
  else appReadable += s;
}
const hostSeconds = hostCores * windowSeconds;

// G5 thread owners against the thread marker each process carries.
const markers = { ...json("markers-start.json").markers, ...json("markers-end.json").markers };
const threadOf = new Map();
for (const f of frames) for (const o of f.owners) if (o.threadId) threadOf.set(o.id, o.threadId);
// A thread's processes, independently: every process carrying its marker and their descendants.
const parentOf = new Map([...pidStart.values()].map((r) => [r.pid, r.ppid]));
// A pid the system reused inside the window names two processes: its ancestry is not followed.
const reused = (pid) => (keyOfPid.get(pid)?.length ?? 0) > 1;
const markerAncestor = (pid) => {
  for (let p = pid, hops = 0; p > 1 && hops < 64; p = parentOf.get(p), hops++) {
    if (reused(p)) return undefined;
    if (markers[p]) return p;
    if (!parentOf.has(p)) break;
  }
  return undefined;
};
const markerOf = (pid) => markers[markerAncestor(pid)];
const markerKeys = new Map();
for (const [key, row] of pidStart) {
  const m = markerOf(row.pid);
  if (m) (markerKeys.get(m) ?? markerKeys.set(m, []).get(m)).push(key);
}
const owners = [...appOwner]
  .filter(([id]) => threadOf.has(id))
  .map(([id, appSeconds], index) => {
    const os = windowCpu(markerKeys.get(threadOf.get(id)) ?? []);
    return {
      owner: `thread-${index + 1}`,
      thread: threadOf.get(id),
      appSeconds,
      // What the app says came from children that had already finished (builds from 1922 on).
      finishedSeconds: finishedOwner.get(id) ?? 0,
      psSeconds: os.seconds,
      processes: os.steady + os.churn,
      churn: os.churn,
    };
  })
  .sort((x, y) => y.appSeconds - x.appSeconds);
// ps sees live processes only. An owner whose processes all lived through the window must
// match once the CPU of its finished children is set aside; a build that does not report
// that part, or an owner whose processes came and went, can only be checked from below.
const ownerPass = (o) =>
  o.sharedAgent
    ? true
    : o.churn === 0 && o.processes > 0 && reportsFinished
      ? Math.abs(o.appSeconds - o.finishedSeconds - o.psSeconds) <=
        Math.max(TOL.ownerCpuSeconds, TOL.ownerCpuRel * o.psSeconds)
      : o.appSeconds >= o.psSeconds * (1 - TOL.ownerCpuRel) - TOL.ownerCpuSeconds;
// One agent process can serve several threads (a shared app-server). It carries the marker of
// the thread that started it, and the app places its children by their working folder instead.
// Such an ancestor shows up as one marked process whose descendants sit under several threads.
const threadsUnder = new Map();
for (const [pid, ownerId] of ownerOfPid) {
  const anc = markerAncestor(pid),
    t = threadOf.get(ownerId);
  // Only a process the app itself calls an agent can be a shared one: a plain shell whose
  // children land under two threads is a wrong attribution, not a shared agent.
  if (anc !== undefined && t && appRole.get(anc) === "agent")
    (threadsUnder.get(anc) ?? threadsUnder.set(anc, new Set()).get(anc)).add(t);
}
// The app's row and the ps row must be the same process, not a later one with the same pid.
const sameProcess = (pid) => {
  const key = psKey(pid);
  return (
    key !== null && Math.abs(Date.parse(pidStart.get(key).startIso) - appStart.get(pid)) <= 2000
  );
};
// A thread that started an agent process several threads share: ps counts all that process's
// descendants under its marker, while the app places them with the threads they work for.
// The two sets differ by design, so this owner's CPU is reported and not graded.
const sharedAgentThreads = new Set(
  [...threadsUnder].filter(([, threads]) => threads.size > 1).map(([pid]) => markers[pid]),
);
for (const o of owners) o.sharedAgent = sharedAgentThreads.has(o.thread);
let wrongThread = 0,
  persiOwn = 0,
  sharedAgentChildren = 0,
  markerListed = 0,
  unmarkedInThread = 0,
  threadListed = 0,
  notMatched = 0,
  orphans = 0,
  orphanSeconds = 0;
for (const [pid, ownerId] of ownerOfPid) {
  if (!sameProcess(pid)) {
    notMatched += 1;
    continue;
  }
  const m = markerOf(pid),
    t = threadOf.get(ownerId);
  if (t) {
    threadListed += 1;
    if (!m) unmarkedInThread += 1;
  }
  if (!m) continue;
  markerListed += 1;
  if (t === m) continue;
  // The app's own server and monitor are Persi's by role, whoever's shell started them
  // (a private check server started from an agent thread's terminal).
  if (
    kindOf.get(ownerId) === "persi" &&
    ["server", "monitor", "window", "helper"].includes(appRole.get(pid))
  ) {
    persiOwn += 1;
    continue;
  }
  if (t && (threadsUnder.get(markerAncestor(pid))?.size ?? 0) > 1) sharedAgentChildren += 1;
  // Its parent exited before the app's first sample of it, and its own environment has no
  // marker: nothing ties it to the thread any more. A known limit, bounded by its CPU.
  else if (appParent.get(pid) === 1) {
    orphans += 1;
    orphanSeconds += appProcess.get(pid) ?? 0;
  } else wrongThread += 1;
}

// G6 memory per process against top's MEM column (physical footprint), nearest frame.
const top = json("top-end.json"),
  topT = (top.before + top.after) / 2;
const unit = { B: 1, K: 1 << 10, M: 1 << 20, G: 1 << 30 };
const topMem = new Map();
for (const line of top.stdout.split("\n")) {
  const m = line.match(/^\s*(\d+)\s+(\d+(?:\.\d+)?)([BKMG])[+-]?\s*$/);
  if (m) topMem.set(+m[1], Number(m[2]) * unit[m[3]]);
}
const near = frames.reduce((best, f) =>
  Math.abs(f.t - topT) < Math.abs(best.t - topT) ? f : best,
);
const lastPs = ps.reduce((best, s) => (Math.abs(s.t - topT) < Math.abs(best.t - topT) ? s : best));
const rssOf = new Map([...lastPs.rows.values()].map((r) => [r.pid, r.rssBytes]));
const ownPids = new Set([...lastPs.rows.values()].filter((r) => r.uid === uid).map((r) => r.pid));
const memRows = near.processes
  .filter((p) => topMem.has(p.pid) && ownPids.has(p.pid))
  .map((p) => ({ app: p.memoryBytes, top: topMem.get(p.pid), rss: rssOf.get(p.pid) ?? null }));
const memGraded = memRows.filter((r) => r.top >= TOL.memoryMinBytes);
const memRel = memGraded.map((r) => Math.abs(rel(r.app, r.top)));
const withRss = memGraded.filter((r) => r.rss !== null);

// G7 host memory against Activity Monitor's definition from vm_stat.
const vm = json("vm-end.json");
const page = +vm.stdout.match(/page size of (\d+)/)[1];
const pages = (name) => +vm.stdout.match(new RegExp(`${name}:\\s+(\\d+)`))[1];
const usedByDefinition =
  (pages("Anonymous pages") -
    pages("Pages purgeable") +
    pages("Pages wired down") +
    pages("Pages occupied by compressor")) *
  page;
const vmFrame = frames.reduce((best, f) =>
  Math.abs(f.t - vm.atMs) < Math.abs(best.t - vm.atMs) ? f : best,
);

// G8 disk space against df, when this build reports it.
// A build from 1922 on must send one: it is recognised by its finished-children figures, or
// named with --require-disk. An older build is skipped, never passed on a broken reading.
const requireDisk = reportsFinished || process.argv.includes("--require-disk");
let diskCheck = {
  id: "disk-space",
  pass: !requireDisk,
  skipped: !requireDisk,
  value: "this build sends no disk reading",
  tolerance: `${TOL.diskRel * 100}%`,
};
try {
  const df = json("df-end.json");
  const cells = df.stdout.trim().split("\n").at(-1).split(/\s+/);
  const dfTotal = +cells[1] * 1024,
    dfAvailable = +cells[3] * 1024;
  const diskFrame = frames.reduce((best, f) =>
    Math.abs(f.t - df.atMs) < Math.abs(best.t - df.atMs) ? f : best,
  );
  const disk = diskFrame.totals.disk;
  if (disk)
    diskCheck = {
      id: "disk-space",
      pass:
        Math.abs(rel(disk.totalBytes, dfTotal)) <= TOL.diskRel &&
        Math.abs(disk.availableBytes - dfAvailable) <= TOL.diskRel * dfTotal,
      value: `app ${round(disk.availableBytes / 2 ** 30, 1)} free of ${round(disk.totalBytes / 2 ** 30, 1)} GiB vs df ${round(dfAvailable / 2 ** 30, 1)} of ${round(dfTotal / 2 ** 30, 1)} GiB`,
      tolerance: `${TOL.diskRel * 100}% of the disk (the app rereads every 30 s)`,
    };
} catch (error) {
  // A run recorded before df was added has no file; anything else is a broken comparison.
  if (NodeFS.existsSync(`${dir}/df-end.json`))
    diskCheck = {
      ...diskCheck,
      pass: false,
      skipped: false,
      value: `df not readable: ${error.message}`,
    };
}

const threadSeconds = [...appOwner]
  .filter(([id]) => kindOf.get(id) === "thread")
  .reduce((sum, [, v]) => sum + v, 0);
const lag = frames.slice(a).map((f) => f.arrivedAtMs - f.t);
const run = json("run.json");
const checks = [
  {
    id: "conservation-cpu",
    pass:
      conservation.maxCpuGapCores <= TOL.conservationCores &&
      conservation.maxKindGapCores <= TOL.conservationCores,
    value: `${round(conservation.maxCpuGapCores, 4)} cores worst gap in ${conservation.frames} frames`,
    tolerance: `${TOL.conservationCores} cores`,
  },
  {
    id: "conservation-memory",
    pass: conservation.maxMemoryGapBytes <= TOL.conservationMemoryBytes,
    value: `${conservation.maxMemoryGapBytes} bytes worst gap`,
    tolerance: `${TOL.conservationMemoryBytes} bytes`,
  },
  {
    id: "one-owner-per-process",
    pass: conservation.duplicatePids === 0,
    value: `${conservation.duplicatePids} duplicates`,
    tolerance: "0",
  },
  {
    id: "host-cpu",
    pass: Math.abs(appCores - hostCores) <= Math.max(TOL.hostCpuCores, TOL.hostCpuRel * hostCores),
    value: `app ${round(appCores)} vs kernel ${round(hostCores)} cores (${round(100 * rel(appCores, hostCores), 2)}%)`,
    tolerance: `${TOL.hostCpuRel * 100}% or ${TOL.hostCpuCores} cores`,
  },
  {
    id: "process-cpu",
    pass:
      graded.length > 0 &&
      quantile(processRel, 0.5) <= TOL.processCpuMedianRel &&
      quantile(processRel, 0.95) <= TOL.processCpuP95Rel &&
      Math.abs(rel(sum(graded, "appSeconds"), sum(graded, "psSeconds"))) <=
        TOL.processCpuAggregateRel,
    value: `${graded.length} processes: median ${round(100 * quantile(processRel, 0.5), 2)}%, p95 ${round(100 * quantile(processRel, 0.95), 2)}%, worst ${round(100 * Math.max(...processRel), 2)}%, total app ${round(sum(graded, "appSeconds"), 1)} vs ps ${round(sum(graded, "psSeconds"), 1)} CPU-s`,
    tolerance: `median ${TOL.processCpuMedianRel * 100}%, p95 ${TOL.processCpuP95Rel * 100}%, total ${TOL.processCpuAggregateRel * 100}%`,
  },
  {
    id: "thread-owner-cpu",
    // At least one owner must really be graded: a run where every thread is set aside proves nothing.
    pass: owners.every(ownerPass) && (owners.length === 0 || owners.some((o) => !o.sharedAgent)),
    value: `${owners.filter((o) => !o.sharedAgent && ownerPass(o)).length} of ${owners.filter((o) => !o.sharedAgent).length} thread owners within tolerance; ${owners.filter((o) => o.churn > 0).length} had processes start or exit; ${owners.filter((o) => o.sharedAgent).length} not graded (its agent process serves several threads)`,
    tolerance: `${TOL.ownerCpuRel * 100}% or ${TOL.ownerCpuSeconds} CPU-s`,
  },
  {
    id: "readable-cpu",
    pass:
      appReadable >= osOwn.seconds * (1 - TOL.readableCpuRel) &&
      appReadable <= hostSeconds - osOther.seconds * (1 - TOL.readableCpuRel),
    value: `app ${round(appReadable, 1)} CPU-s for this user's processes; ps saw at least ${round(osOwn.seconds, 1)}, kernel total minus other users allows at most ${round(hostSeconds - osOther.seconds, 1)}`,
    tolerance: `inside the bounds, ${TOL.readableCpuRel * 100}% slack`,
  },
  {
    id: "thread-attribution",
    pass: wrongThread === 0 && orphanSeconds <= TOL.orphanCpuShare * threadSeconds,
    value: `${wrongThread} of ${markerListed} listed marked processes under another owner; ${orphans} orphaned before first sight (${round(orphanSeconds, 2)} of ${round(threadSeconds, 0)} thread CPU-s); ${sharedAgentChildren} children of an agent process shared by several threads, placed by working folder; ${persiOwn} of Persi's own processes started from a thread's shell`,
    tolerance: `0 wrong; orphans under ${TOL.orphanCpuShare * 100}% of thread CPU`,
  },
  {
    id: "process-memory",
    pass:
      memGraded.length > 0 &&
      quantile(memRel, 0.5) <= TOL.memoryMedianRel &&
      quantile(memRel, 0.95) <= TOL.memoryP95Rel &&
      Math.abs(rel(sum(memGraded, "app"), sum(memGraded, "top"))) <= TOL.memoryAggregateRel,
    value: `${memGraded.length} processes: median ${round(100 * quantile(memRel, 0.5), 2)}%, p95 ${round(100 * quantile(memRel, 0.95), 2)}%, total app ${round(sum(memGraded, "app") / 2 ** 30, 2)} vs top ${round(sum(memGraded, "top") / 2 ** 30, 2)} GiB`,
    tolerance: `median ${TOL.memoryMedianRel * 100}%, p95 ${TOL.memoryP95Rel * 100}%, total ${TOL.memoryAggregateRel * 100}%`,
  },
  {
    id: "host-memory",
    pass: Math.abs(rel(vmFrame.totals.memoryUsedBytes, usedByDefinition)) <= TOL.hostMemoryRel,
    value: `app ${round(vmFrame.totals.memoryUsedBytes / 2 ** 30, 2)} vs vm_stat ${round(usedByDefinition / 2 ** 30, 2)} GiB (${round(100 * rel(vmFrame.totals.memoryUsedBytes, usedByDefinition), 2)}%)`,
    tolerance: `${TOL.hostMemoryRel * 100}%`,
  },
  diskCheck,
];
const report = {
  window: {
    seconds: round(windowSeconds, 1),
    frames: steps,
    intervalMs: frames[b].intervalMs,
    cpuCount,
    frameLagMs: { median: quantile(lag, 0.5), max: Math.max(...lag) },
    psTookMs: {
      median: quantile(
        ps.map((s) => s.tookMs),
        0.5,
      ),
    },
    frameBytes: {
      median: quantile(
        frames.map((f) => f.bytes),
        0.5,
      ),
      max: Math.max(...frames.map((f) => f.bytes)),
    },
  },
  tolerances: TOL,
  checks,
  hostCpu: {
    appCores: round(appCores),
    kernelCores: round(hostCores),
    busyMin: round(Math.min(...busySeries), 2),
    busyMax: round(Math.max(...busySeries), 2),
    shareOfMachinePercent: round((100 * appCores) / cpuCount, 1),
  },
  cpuSecondsSplit: {
    window: round(hostSeconds, 1),
    kernelBusy: round(hostSeconds, 1),
    psOwnUser: round(psOwn, 1),
    psOtherUsers: round(psOther, 1),
    psStartedOrExited: round(psPartialOwn + psPartialOther, 1),
    notInAnyProcess: round(hostSeconds - psOwn - psOther - psPartialOwn - psPartialOther, 1),
    psOwnObserved: round(osOwn.seconds, 1),
    psOtherObserved: round(osOther.seconds, 1),
    appReadableOwners: round(appReadable, 1),
    appSystemOwner: round(appSystem, 1),
    appListedProcesses: round(listedCpu, 1),
  },
  byKindCores: Object.fromEntries(
    ["thread", "persi", "app", "system"].map((k) => [
      k,
      round(
        [...appOwner].filter(([id]) => kindOf.get(id) === k).reduce((s, [, v]) => s + v, 0) /
          windowSeconds,
      ),
    ]),
  ),
  threadOwners: owners.map(({ thread: _thread, ...o }) => ({
    ...o,
    appSeconds: round(o.appSeconds, 2),
    psSeconds: round(o.psSeconds, 2),
    diffPercent: o.psSeconds ? round(100 * rel(o.appSeconds, o.psSeconds), 1) : null,
    pass: ownerPass({ ...o, thread: _thread }),
  })),
  attribution: {
    listedProcesses: ownerOfPid.size,
    listedUnderThreads: threadListed,
    listedWithMarker: markerListed,
    underAnotherOwner: wrongThread,
    persiOwnStartedFromThread: persiOwn,
    sharedAgentChildren,
    orphanedBeforeFirstSight: orphans,
    notSeenByPs: notMatched,
    inThreadWithoutMarker: unmarkedInThread,
  },
  processes: {
    osCount: lastPs.rows.size,
    appCount: near.owners.reduce((s, o) => s + o.processCount, 0),
    listedInFrame: near.processes.length,
    gradedForCpu: graded.length,
    startedOrExited: partial.size,
  },
  memory: {
    definition: near.memoryMetric,
    graded: memGraded.length,
    rssOverFootprint: round(sum(withRss, "rss") / sum(withRss, "top"), 3),
    hostUsedGiB: round(vmFrame.totals.memoryUsedBytes / 2 ** 30, 2),
    ownersGiB: Object.fromEntries(
      Object.entries(vmFrame.totals.byKind).map(([k, v]) => [k, round(v.memoryBytes / 2 ** 30, 2)]),
    ),
  },
  // Other users' processes: the app labels these rows as estimates and keeps them out of totals.
  systemEstimates: {
    processes: estimates.length,
    appSeconds: round(sum(estimates, "appSeconds"), 1),
    psSeconds: round(sum(estimates, "psSeconds"), 1),
  },
  observer: { collectorCpuSeconds: round(run.collectorCpuSeconds, 2) },
  pass: checks.every((c) => c.pass),
};
NodeFS.writeFileSync(`${dir}/grade.json`, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 1));
