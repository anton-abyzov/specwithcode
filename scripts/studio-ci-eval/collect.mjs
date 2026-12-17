#!/usr/bin/env node
// Downloads workflow runs for a time window as JSON lines, one run per line.
//
//   GH_TOKEN="$(gh auth token)" node scripts/studio-ci-eval/collect.mjs \
//     --since 2026-12-10T00:00:00Z --until 2026-12-17T00:00:00Z --out runs.jsonl
//
// The runs API returns at most 1,000 results per query, so the window is halved until each
// slice fits. Read-only: it never re-runs or cancels anything.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    repo: { type: "string", default: "anton-abyzov/persi" },
    since: { type: "string" },
    until: { type: "string", default: new Date().toISOString() },
    out: { type: "string", default: "runs.jsonl" },
  },
});
if (!values.since) {
  console.error("usage: collect.mjs --since <ISO time> [--until <ISO time>] [--repo owner/name] [--out file]");
  process.exit(2);
}

const FIELDS =
  "{id,name,path,event,status,conclusion,head_branch,head_sha,run_attempt,created_at,run_started_at,updated_at}";
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

function page(from, to, number) {
  const output = execFileSync(
    "gh",
    [
      "api",
      `repos/${values.repo}/actions/runs?per_page=100&page=${number}&created=${iso(from)}..${iso(to)}`,
      "--jq",
      `.total_count, (.workflow_runs[] | ${FIELDS} | @json)`,
    ],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  const [total, ...lines] = output.trim().split("\n");
  return { total: Number(total), rows: lines.filter(Boolean).map((line) => JSON.parse(line)) };
}

function slice(from, to) {
  const first = page(from, to, 1);
  if (first.total > 1000 && to - from > 60_000) {
    const middle = Math.floor((from + to) / 2);
    return [...slice(from, middle), ...slice(middle + 1000, to)];
  }
  const rows = [...first.rows];
  for (let number = 2; rows.length < Math.min(first.total, 1000); number += 1) {
    const next = page(from, to, number);
    if (next.rows.length === 0) break;
    rows.push(...next.rows);
  }
  return rows;
}

const seen = new Map();
for (const row of slice(Date.parse(values.since), Date.parse(values.until))) seen.set(row.id, row);
const rows = [...seen.values()].sort((a, b) => a.created_at.localeCompare(b.created_at));
writeFileSync(values.out, rows.map((row) => JSON.stringify(row)).join("\n") + (rows.length ? "\n" : ""));
console.error(`${rows.length} runs from ${values.since} to ${values.until} -> ${values.out}`);
