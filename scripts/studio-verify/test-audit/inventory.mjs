#!/usr/bin/env node
// Lists every test case in the test files under the given paths.
//
//   node scripts/studio-verify/test-audit/inventory.mjs <path>... [--json|--tsv|--shapes]
//
// Default output is the per-file totals. --json prints one JSON record per case and --tsv one
// tab-separated row per case on stdout; add --totals for the per-file totals on stderr.
// --shapes prints how often each call shape and each dynamic flag occurs.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { collect, listTestFiles, repoRoot, toRecord } from "./lib.mjs";

const TSV_COLUMNS = [
  "file",
  "describe_path",
  "title",
  "occurrence",
  "kind",
  "start_line",
  "end_line",
  "lines",
  "rows",
  "executed_estimate",
  "dynamic",
  "skipped",
  "timers",
  "wall_clock",
  "called_with",
  "reads_source",
  "expects",
];

export function inventory(root, paths) {
  const files = [];
  for (const file of listTestFiles(root, paths)) {
    const text = NodeFS.readFileSync(NodePath.join(root, file), "utf8");
    const { cases } = collect(file, text);
    const records = cases.map(toRecord);
    files.push({
      file,
      lines: text.split("\n").length,
      cases: records.length,
      executed_estimate: records.reduce((n, r) => n + r.executed_estimate, 0),
      dynamic_cases: records.filter((r) => r.dynamic.length > 0).length,
      skipped: records.filter((r) => r.skipped).length,
      records,
    });
  }
  return files;
}

function totalsText(files) {
  const lines = ["file\tcases\texecuted_estimate\tdynamic_cases\tskipped\tlines"];
  const sum = { cases: 0, executed_estimate: 0, dynamic_cases: 0, skipped: 0, lines: 0 };
  for (const f of files) {
    lines.push(
      [f.file, f.cases, f.executed_estimate, f.dynamic_cases, f.skipped, f.lines].join("\t"),
    );
    for (const key of Object.keys(sum)) sum[key] += f[key];
  }
  lines.push(
    [
      `TOTAL (${files.length} files)`,
      sum.cases,
      sum.executed_estimate,
      sum.dynamic_cases,
      sum.skipped,
      sum.lines,
    ].join("\t"),
  );
  return lines.join("\n");
}

function shapesText(files) {
  const kinds = new Map();
  const flags = new Map();
  let total = 0;
  for (const f of files) {
    for (const r of f.records) {
      total += 1;
      kinds.set(r.kind, (kinds.get(r.kind) ?? 0) + 1);
      for (const flag of r.dynamic) flags.set(flag, (flags.get(flag) ?? 0) + 1);
      if (r.rows === null) flags.set("table-not-inline", (flags.get("table-not-inline") ?? 0) + 1);
    }
  }
  const table = (map) =>
    [...map]
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => `${name}\t${count}`)
      .join("\n");
  return `cases\t${total}\n\n# kind\n${table(kinds)}\n\n# dynamic flag\n${table(flags)}`;
}

function main(argv) {
  const flags = new Set(argv.filter((a) => a.startsWith("--")));
  const paths = argv.filter((a) => !a.startsWith("--"));
  if (paths.length === 0 || flags.has("--help")) {
    console.error("usage: inventory.mjs <path>... [--json|--tsv|--shapes] [--totals]");
    return 2;
  }
  const files = inventory(repoRoot(), paths);
  if (flags.has("--shapes")) {
    console.log(shapesText(files));
  } else if (flags.has("--json")) {
    for (const f of files) for (const r of f.records) console.log(JSON.stringify(r));
    if (flags.has("--totals")) console.error(totalsText(files));
  } else if (flags.has("--tsv")) {
    console.log(TSV_COLUMNS.join("\t"));
    for (const f of files) {
      for (const r of f.records) {
        console.log(
          TSV_COLUMNS.map((c) => (Array.isArray(r[c]) ? r[c].join(",") : (r[c] ?? ""))).join("\t"),
        );
      }
    }
    if (flags.has("--totals")) console.error(totalsText(files));
  } else {
    console.log(totalsText(files));
  }
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    // Piping into `head` closes stdout early; that is not an error.
    process.stdout.on("error", (error) => {
      if (error.code === "EPIPE") process.exit(0);
      throw error;
    });
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
