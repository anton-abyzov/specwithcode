// Grades the known-answer workload: the app's figures for the workload's thread against
// the CPU the workload's parent read from getrusage, and the memory it allocated.
import * as NodeFS from "node:fs";
const dir = process.argv[2];
const TOL = { cpuRel: 0.05, cpuSeconds: 1, memoryRel: 0.03, settleMs: 6500 };
const work = JSON.parse(NodeFS.readFileSync(`${dir}/workload.json`, "utf8"));
const seen = new Set();
const frames = NodeFS.readFileSync(`${dir}/frames.jsonl`, "utf8")
  .split("\n")
  .filter(Boolean)
  .map((l) => JSON.parse(l).value.snapshot)
  .map((s) => ({ ...s, t: Date.parse(s.readAt) }))
  .filter((f) => !seen.has(f.t) && seen.add(f.t));
const ownerAt = (f) => f.owners.find((o) => o.threadId === work.thread);
/** CPU-seconds the app gave the owner between two times: each frame covers the time since the one before. */
const integrate = (from, to) => {
  let s = 0;
  for (let i = 1; i < frames.length; i++) {
    const lo = Math.max(from, frames[i - 1].t),
      hi = Math.min(to, frames[i].t);
    if (hi > lo) s += ((ownerAt(frames[i])?.cpuCores ?? 0) * (hi - lo)) / 1000;
  }
  return s;
};
const idle = work.phases.filter((p) => p.name.startsWith("idle"));
// Baseline: what the thread's other processes (the agent, this recorder) use while the workload sleeps.
// The median, not the mean: the recorder's own start and end commands (top, the marker scan)
// run inside the idle phases and would otherwise be charged to the workload.
const idleCores = frames
  .filter((f) => idle.some((p) => f.t >= p.startMs + TOL.settleMs && f.t <= p.endMs))
  .map((f) => ownerAt(f)?.cpuCores ?? 0)
  .toSorted((x, y) => x - y);
const baseline = idleCores[Math.floor(idleCores.length / 2)] ?? 0;
const round = (x, d = 2) => +x.toFixed(d);
const rows = [];
for (const p of work.phases.filter((p) => p.name === "steady" || p.name === "churn")) {
  // The frame that straddles the start holds the phase's first CPU averaged over its whole
  // interval: start at that frame's beginning and take the baseline off the same span.
  const from = frames.findLast((f) => f.t <= p.startMs)?.t ?? p.startMs,
    to = p.endMs + TOL.settleMs,
    app = integrate(from, to) - (baseline * (to - from)) / 1000;
  const peak = Math.max(
    ...frames.filter((f) => f.t >= p.startMs && f.t <= to).map((f) => ownerAt(f)?.cpuCores ?? 0),
  );
  rows.push({
    phase: p.name,
    children: p.children ?? 2,
    knownCpuSeconds: round(p.cpuSeconds),
    appCpuSeconds: round(app),
    diffPercent: round(100 * (app / p.cpuSeconds - 1)),
    peakCores: round(peak),
    knownMeanCores: round(p.cpuSeconds / ((p.endMs - p.startMs) / 1000)),
    pass: Math.abs(app - p.cpuSeconds) <= Math.max(TOL.cpuSeconds, TOL.cpuRel * p.cpuSeconds),
  });
}
const m = work.phases.find((p) => p.name === "memory");
const mem = (from, to) =>
  frames.filter((f) => f.t >= from && f.t <= to).map((f) => ownerAt(f)?.memoryBytes ?? 0);
const median = (v) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)];
const before = median(mem(m.startMs - 8000, m.startMs)),
  during = median(mem(m.startMs + 6000, m.endMs));
const processRow = frames
  .filter((f) => f.t >= m.startMs + 6000 && f.t <= m.endMs)
  .flatMap((f) => f.processes.filter((x) => x.pid === m.pid))
  .at(-1);
rows.push({
  phase: "memory",
  knownBytes: m.bytes,
  appOwnerRiseBytes: during - before,
  appProcessBytes: processRow?.memoryBytes ?? null,
  diffPercent: round(100 * ((during - before) / m.bytes - 1)),
  pass: Math.abs((during - before) / m.bytes - 1) <= TOL.memoryRel,
});
const report = {
  tolerances: TOL,
  baselineCores: round(baseline, 3),
  intervalMs: frames.at(-1).intervalMs,
  rows,
  pass: rows.every((r) => r.pass),
};
NodeFS.writeFileSync(`${dir}/grade-workload.json`, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 1));
