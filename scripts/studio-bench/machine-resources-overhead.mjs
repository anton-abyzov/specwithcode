#!/usr/bin/env node
// Measures the machine resource leaderboard's overhead (increment 1904, AC-13) over one window.
//
// Usage:
//   node scripts/studio-bench/machine-resources-overhead.mjs \
//     --server-pid <pid> --sidecar-pid <pid> --seconds 600 [--label <name>]
//
// It reads CPU time with `ps -o time=` at the start and end of the window and prints one JSON
// line with CPU seconds and the percentage of one core for the server and the sidecar.
// The client that holds the lease (none, the pill, or the open leaderboard) is set up by the
// caller; this script only measures.
import { execFileSync } from "node:child_process";

const args = new Map();
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i], process.argv[i + 1]);
const serverPid = Number(args.get("--server-pid"));
const sidecarPid = Number(args.get("--sidecar-pid"));
const seconds = Number(args.get("--seconds") ?? 600);
const label = args.get("--label") ?? "window";
if (![serverPid, sidecarPid, seconds].every((value) => Number.isSafeInteger(value) && value > 0)) {
  console.error("Pass positive --server-pid, --sidecar-pid and --seconds values.");
  process.exit(2);
}

/** `ps` time is `[[dd-]hh:]mm:ss.cc`. */
const parseTime = (value) => {
  const [days, rest] = value.includes("-") ? value.split("-") : ["0", value];
  return (
    rest.split(":").reduce((total, part) => total * 60 + Number(part), 0) + Number(days) * 86_400
  );
};
const cpu = () => {
  const output = execFileSync("ps", ["-o", "pid=,time=", "-p", `${serverPid},${sidecarPid}`], {
    encoding: "utf8",
    env: { ...process.env, LC_ALL: "C" },
  });
  const result = {};
  for (const line of output.trim().split("\n")) {
    const [pid, time] = line.trim().split(/\s+/);
    result[pid] = parseTime(time);
  }
  if (result[serverPid] === undefined || result[sidecarPid] === undefined) {
    throw new Error("The server or the sidecar is not running.");
  }
  return result;
};
const before = cpu();
const startedAt = Date.now();
await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
const after = cpu();
const elapsed = (Date.now() - startedAt) / 1000;

const usage = (pid) => {
  const cpuSeconds = after[pid] - before[pid];
  return {
    cpuSeconds: +cpuSeconds.toFixed(2),
    percentOfOneCore: +((cpuSeconds / elapsed) * 100).toFixed(3),
  };
};
console.log(
  JSON.stringify({
    label,
    seconds: +elapsed.toFixed(1),
    server: usage(serverPid),
    sidecar: usage(sidecarPid),
  }),
);
