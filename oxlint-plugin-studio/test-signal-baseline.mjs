#!/usr/bin/env node
// Keeps oxlint-plugin-studio/test-signal-baseline.json: for each test file, how many hits of each
// test-signal rule it had when the rule landed. vite.config.ts turns every entry into that file's
// `maxOccurrences`, so a new hit anywhere fails lint while old ones wait to be fixed.
//
//   node oxlint-plugin-studio/test-signal-baseline.mjs            lower counts to today's hits (default)
//   node oxlint-plugin-studio/test-signal-baseline.mjs --compare <ref>
//                                                                 fail if the file grew since <ref>
//   node oxlint-plugin-studio/test-signal-baseline.mjs --check [files...]
//                                                                 fail on hits over the baseline (all test files
//                                                                 when none are named); the PR gate runs this
//   node oxlint-plugin-studio/test-signal-baseline.mjs --init     write it from scratch (rule landing only)
//
// The default never adds a file or raises a count: the baseline only shrinks.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

export const RULES = [
  "no-real-time-wait-in-tests",
  "no-wall-clock-in-tests",
  "no-test-timeout-or-retry",
  "no-polling-loop-in-tests",
  "no-unreasoned-skip",
];

const ROOT = NodePath.join(import.meta.dirname, "..");
const BASELINE = "oxlint-plugin-studio/test-signal-baseline.json";
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/u;
// Mirrors lint.ignorePatterns in vite.config.ts for paths that can hold test files.
const IGNORED = [/^\.repos\//u, /(?:^|\/)node_modules\//u, /^apps\/mobile\/(?:android|ios)\//u];

const git = (...args) =>
  NodeChildProcess.execFileSync("git", args, { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 28 });

const testFiles = () =>
  git("ls-files", "-z")
    .split("\0")
    .filter((file) => TEST_FILE.test(file) && !IGNORED.some((pattern) => pattern.test(file)))
    .filter((file) => NodeFS.existsSync(NodePath.join(ROOT, file)));

/** Runs only the test-signal rules, with no baseline, and counts hits per file and rule. */
const countHits = (only) => {
  const oxlintPackage = NodeModule.createRequire(
    NodeModule.createRequire(import.meta.url).resolve("vite-plus/package.json"),
  ).resolve("oxlint/package.json");
  const oxlint = NodePath.join(NodePath.dirname(oxlintPackage), "bin", "oxlint");
  const scratch = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "test-signal-"));
  const config = NodePath.join(scratch, "oxlintrc.json");
  NodeFS.writeFileSync(
    config,
    JSON.stringify({
      jsPlugins: [
        { name: "studio", specifier: NodePath.join(ROOT, "oxlint-plugin-studio/index.ts") },
      ],
      categories: { correctness: "off", suspicious: "off", perf: "off" },
      plugins: [],
      rules: Object.fromEntries(RULES.map((rule) => [`studio/${rule}`, "error"])),
    }),
  );
  const counts = {};
  const files = only ?? testFiles();
  try {
    for (let start = 0; start < files.length; start += 400) {
      const batch = files.slice(start, start + 400);
      const run = NodeChildProcess.spawnSync(
        process.execPath,
        [oxlint, "--config", config, "--format", "json", ...batch],
        { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 28 },
      );
      if (run.status !== 0 && run.status !== 1) {
        throw new Error(`oxlint exited with ${run.status}: ${run.stderr}`);
      }
      for (const diagnostic of JSON.parse(run.stdout).diagnostics) {
        const rule = /^studio\((.+)\)$/u.exec(diagnostic.code)?.[1];
        if (!rule || !RULES.includes(rule)) continue;
        const file = diagnostic.filename.replaceAll("\\", "/");
        counts[file] ??= {};
        counts[file][rule] = (counts[file][rule] ?? 0) + 1;
      }
    }
  } finally {
    NodeFS.rmSync(scratch, { recursive: true, force: true });
  }
  return counts;
};

const sorted = (baseline) =>
  Object.fromEntries(
    Object.keys(baseline)
      .sort()
      .map((file) => [
        file,
        Object.fromEntries(
          RULES.filter((rule) => baseline[file][rule]).map((rule) => [rule, baseline[file][rule]]),
        ),
      ]),
  );

const read = () => JSON.parse(NodeFS.readFileSync(NodePath.join(ROOT, BASELINE), "utf8"));
const write = (baseline) =>
  NodeFS.writeFileSync(
    NodePath.join(ROOT, BASELINE),
    `${JSON.stringify(sorted(baseline), null, 2)}\n`,
  );

const total = (baseline) =>
  Object.values(baseline).reduce(
    (sum, rules) => sum + Object.values(rules).reduce((a, b) => a + b, 0),
    0,
  );

/** Entries at HEAD that are new or higher than at `ref`. */
export const growth = (before, after) => {
  const grown = [];
  for (const [file, rules] of Object.entries(after)) {
    for (const [rule, count] of Object.entries(rules)) {
      const was = before[file]?.[rule] ?? 0;
      if (count > was) grown.push(`${file}: ${rule} ${was} -> ${count}`);
    }
  }
  return grown;
};

const main = (args) => {
  if (args[0] === "--compare") {
    const ref = args[1];
    if (!ref) throw new Error("--compare needs a git ref");
    let before = {};
    try {
      before = JSON.parse(git("show", `${ref}:${BASELINE}`));
    } catch {
      // The baseline did not exist at ref; every entry counts as new.
    }
    const grown = growth(before, read());
    for (const line of grown) console.log(line);
    process.exitCode = grown.length > 0 ? 1 : 0;
    return;
  }
  if (args[0] === "--check") {
    const named = args
      .slice(1)
      .filter((file) => TEST_FILE.test(file) && NodeFS.existsSync(NodePath.join(ROOT, file)));
    if (args.length > 1 && named.length === 0) {
      console.log("No test files to check.");
      return;
    }
    const over = growth(read(), countHits(args.length > 1 ? named : undefined));
    for (const line of over) console.log(`over the baseline: ${line}`);
    if (over.length > 0) {
      console.log(
        "Fix the new hits (docs/internals/testing.md); `vp lint <file>` shows where they are.",
      );
    }
    process.exitCode = over.length > 0 ? 1 : 0;
    return;
  }
  const current = countHits();
  if (args[0] === "--init") {
    write(current);
    console.log(
      `Wrote ${BASELINE}: ${total(current)} hits in ${Object.keys(current).length} files.`,
    );
    return;
  }
  const previous = read();
  const next = {};
  for (const [file, rules] of Object.entries(previous)) {
    for (const [rule, count] of Object.entries(rules)) {
      const now = Math.min(count, current[file]?.[rule] ?? 0);
      if (now > 0) (next[file] ??= {})[rule] = now;
    }
  }
  write(next);
  console.log(`${BASELINE}: ${total(previous)} -> ${total(next)} hits.`);
  const over = growth(previous, current);
  if (over.length > 0) {
    console.log("Over the baseline (fix these; the baseline does not grow):");
    for (const line of over) console.log(`  ${line}`);
  }
};

if (process.argv[1] && NodePath.resolve(process.argv[1]) === import.meta.filename) {
  main(process.argv.slice(2));
}
