#!/usr/bin/env node
// Prints the CI scorecard for a runs file, or compares it with a saved one.
//
//   node scripts/studio-ci-eval/score.mjs runs.jsonl                       # scorecard as JSON
//   node scripts/studio-ci-eval/score.mjs runs.jsonl --against baseline.json
//
// With --against it prints one line per metric and exits 1 when a metric got worse outside the
// tolerance, or when a check that used to run on green pushes no longer does (--allow-dropped
// "Name" accepts a removal that was decided on purpose).
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";

import { compare, score } from "./lib.mjs";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    against: { type: "string" },
    tolerance: { type: "string", default: "0.05" },
    "allow-dropped": { type: "string", multiple: true, default: [] },
  },
});
if (positionals.length !== 1) {
  console.error("usage: score.mjs <runs.jsonl> [--against baseline.json] [--allow-dropped <workflow>]");
  process.exit(2);
}

const rows = readFileSync(positionals[0], "utf8")
  .split("\n")
  .filter(Boolean)
  .map((line) => JSON.parse(line));
const card = score(rows);

if (!values.against) {
  console.log(JSON.stringify(card, null, 2));
  process.exit(0);
}

const tolerance = Number(values.tolerance);
if (values.tolerance.trim() === "" || !Number.isFinite(tolerance) || tolerance < 0) {
  console.error(`--tolerance must be a number of 0 or more, got "${values.tolerance}"`);
  process.exit(2);
}
const baseline = JSON.parse(readFileSync(values.against, "utf8"));
const result = compare(baseline, card, {
  tolerance,
  allowDropped: values["allow-dropped"],
});
for (const row of result.rows) {
  console.log(`${row.verdict.padEnd(8)} ${row.metric.padEnd(22)} ${row.before} -> ${row.after}`);
}
console.log(
  `merge-ready median interval: ${JSON.stringify(baseline.mergeReadyInterval)} -> ${JSON.stringify(card.mergeReadyInterval)}` +
    ` (${baseline.samples.greenPushes} -> ${card.samples.greenPushes} green pushes)`,
);
for (const name of result.dropped) console.log(`dropped  ${name} no longer runs on green pushes`);
for (const name of result.absent) {
  console.log(`note     ${name} did not run in this window (path-filtered in the baseline)`);
}
console.log(result.pass ? "PASS" : "FAIL");
process.exit(result.pass ? 0 : 1);
