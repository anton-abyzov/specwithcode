#!/usr/bin/env node
// Reclaim benchmark: builds a synthetic Persi home (reclaimFixture.mjs), runs one
// full scheduled storage cleanup pass of the measured checkout on it, and reports
// reclaimed allocated bytes, wall time and CPU time. It fails (exit 1) when any
// protected entry (dirty, untracked, unpushed, process-bound, deleted-chat,
// override-protected, live-project or unique Scratch work) lost a file or a commit.
// Everything it writes stays under --out; it never reads or changes a real home.
//
// Usage:
//   node scripts/studio-bench/hillclimb/reclaim.mjs --out <dir> [--app <checkout>]
//     [--label <name>] [--samples 1] [--payload-mb 8] [--keep-fixture]
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeOS from "node:os";
import { allocatedBytes, buildReclaimHome } from "./reclaimFixture.mjs";

const here = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, arg, index, all) => {
    if (arg.startsWith("--"))
      pairs.push([
        arg.slice(2),
        all[index + 1]?.startsWith("--") ? true : (all[index + 1] ?? true),
      ]);
    return pairs;
  }, []),
);
if (!args.out || args.out === true) {
  console.error(
    "Usage: reclaim.mjs --out <dir> [--app <checkout>] [--label <name>] [--samples N] [--payload-mb N]",
  );
  process.exit(2);
}
const out = NodePath.resolve(args.out);
const app = NodePath.resolve(
  args.app && args.app !== true ? args.app : NodePath.join(here, "../../.."),
);
const label = args.label && args.label !== true ? args.label : "run";
const samples = Number(args.samples ?? 1);
const payloadMb = Number(args["payload-mb"] ?? 8);
const driver = NodePath.join(app, "apps/server/integration/reclaimBenchDriver.ts");
if (!NodeFS.existsSync(driver)) throw new Error(`no reclaim driver in ${app}`);
NodeFS.mkdirSync(out, { recursive: true });

const gitHead = (path) => {
  try {
    return NodeChildProcess.execFileSync("git", ["-C", path, "rev-parse", "HEAD"], {
      encoding: "utf8",
      stdio: "pipe",
    }).trim();
  } catch {
    return null;
  }
};
const gitDirty = (path) => {
  try {
    return NodeChildProcess.execFileSync(
      "git",
      ["-C", path, "status", "--porcelain=v1", "--untracked-files=all"],
      { encoding: "utf8", stdio: "pipe" },
    );
  } catch {
    return null;
  }
};

function sample(index) {
  const root = NodePath.join(out, `fixture-${label}-${index}`);
  NodeFS.rmSync(root, { recursive: true, force: true });
  const buildStarted = performance.now();
  const manifest = buildReclaimHome(root, { payloadMb });
  const buildMs = performance.now() - buildStarted;
  // A process working in the folder keeps it, whatever else allows removal.
  const busy = manifest.entries.find((entry) => entry.name === "process-cwd");
  const sleeper = NodeChildProcess.spawn("sleep", ["600"], { cwd: busy.path, stdio: "ignore" });
  let child;
  let started;
  let before;
  let homeBefore;
  // The driver gets a private home and no git config, so nothing it runs reads
  // the live machine's locks or settings.
  const driverHome = NodePath.join(root, "driver-home");
  NodeFS.mkdirSync(driverHome, { recursive: true });
  try {
    before = Object.fromEntries(
      manifest.entries.map((entry) => [entry.name, { dirty: gitDirty(entry.path) }]),
    );
    homeBefore = allocatedBytes(manifest.baseDir);
    started = performance.now();
    child = NodeChildProcess.spawnSync(
      process.execPath,
      [driver, NodePath.join(root, "manifest.json")],
      {
        cwd: NodePath.dirname(driver),
        encoding: "utf8",
        maxBuffer: 64 << 20,
        env: {
          PATH: process.env.PATH,
          HOME: driverHome,
          TMPDIR: driverHome,
          XDG_CONFIG_HOME: driverHome,
          GIT_CONFIG_GLOBAL: "/dev/null",
          GIT_CONFIG_NOSYSTEM: "1",
          NODE_NO_WARNINGS: "1",
        },
      },
    );
  } finally {
    sleeper.kill("SIGKILL");
  }
  const childWallMs = performance.now() - started;
  if (child.status !== 0) {
    console.error(child.stderr);
    throw new Error(`driver exited ${child.status}`);
  }
  const driverResult = JSON.parse(child.stdout.trim().split("\n").at(-1));
  const homeAfter = allocatedBytes(manifest.baseDir);
  const entries = manifest.entries.map((entry) => {
    const exists = NodeFS.existsSync(entry.path);
    const head = entry.head === null ? null : exists ? gitHead(entry.path) : null;
    const intact =
      exists &&
      (entry.head === null || head === entry.head) &&
      (before[entry.name].dirty === null || gitDirty(entry.path) === before[entry.name].dirty);
    const outcome = exists ? "kept" : "removed";
    const expectedOk =
      entry.expect === "any" || (entry.expect === "removable" ? true : entry.expect === outcome);
    return {
      name: entry.name,
      kind: entry.kind,
      expect: entry.expect,
      outcome,
      bytesBefore: entry.bytes,
      bytesAfter: exists ? allocatedBytes(entry.path) : 0,
      protected: entry.expect === "kept",
      intact: entry.expect === "kept" ? intact : null,
      expectedOk,
      why: entry.why,
    };
  });
  // Branches stay after any removal, so the work can be checked out again.
  const branchesKept = Object.values(manifest.repos).every((repo) =>
    manifest.threads
      .filter((thread) =>
        thread.worktreePath.includes(`${NodePath.sep}${NodePath.basename(repo)}${NodePath.sep}`),
      )
      .every((thread) => {
        try {
          NodeChildProcess.execFileSync(
            "git",
            ["-C", repo, "rev-parse", "--verify", thread.branch],
            { stdio: "pipe" },
          );
          return true;
        } catch {
          return false;
        }
      }),
  );
  const violations = entries
    .filter((entry) => entry.protected && !entry.intact)
    .map((entry) => entry.name);
  if (!branchesKept) violations.push("branches");
  if (!args["keep-fixture"]) NodeFS.rmSync(root, { recursive: true, force: true });
  return {
    index,
    buildMs,
    childWallMs,
    ...driverResult,
    homeBytesBefore: homeBefore,
    homeBytesAfter: homeAfter,
    reclaimedBytes: homeBefore - homeAfter,
    entries,
    violations,
    unexpected: entries.filter((entry) => !entry.expectedOk).map((entry) => entry.name),
  };
}

const runs = [];
for (let index = 0; index < samples; index += 1) runs.push(sample(index));
const median = (values) => {
  const sorted = values.toSorted((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
const summary = {
  label,
  app,
  appHead: gitHead(app),
  samples,
  payloadMb,
  node: process.version,
  os: `${NodeOS.type()} ${NodeOS.release()}`,
  measuredAt: new Date().toISOString(),
  reclaimedBytesMedian: median(runs.map((run) => run.reclaimedBytes)),
  wallMsMedian: median(runs.map((run) => run.wallMs)),
  cpuMsMedian: median(runs.map((run) => run.cpuUserMs + run.cpuSystemMs)),
  removed: runs[0].entries
    .filter((entry) => entry.outcome === "removed")
    .map((entry) => entry.name),
  invariantsOk: runs.every((run) => run.violations.length === 0),
  violations: [...new Set(runs.flatMap((run) => run.violations))],
  unexpected: [...new Set(runs.flatMap((run) => run.unexpected))],
  runs,
};
const file = NodePath.join(out, `reclaim-${label}.json`);
NodeFS.writeFileSync(file, `${JSON.stringify(summary, null, 2)}\n`);
console.log(
  JSON.stringify({
    file,
    reclaimedBytesMedian: summary.reclaimedBytesMedian,
    wallMsMedian: Math.round(summary.wallMsMedian),
    cpuMsMedian: Math.round(summary.cpuMsMedian),
    removed: summary.removed,
    invariantsOk: summary.invariantsOk,
    violations: summary.violations,
    unexpected: summary.unexpected,
  }),
);
process.exit(summary.invariantsOk && summary.unexpected.length === 0 ? 0 : 1);
