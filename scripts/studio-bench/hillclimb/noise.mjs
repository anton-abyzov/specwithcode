// Renders the A/A noise floor from a restart-load summary.json as a markdown table.
import * as NodeFS from "node:fs";
const summary = JSON.parse(NodeFS.readFileSync(process.argv[2], "utf8"));
const [base, head] = Object.keys(summary.result.builds);
const deltas = summary.result.deltas[head];
const rows = [
  [
    "metric",
    "phase",
    `${base} median`,
    `${head} median`,
    "delta median",
    "95% CI",
    "half-width",
    "half-width %",
    "detects 10%",
  ],
];
const fmt = (v, d = 1) =>
  v === null || v === undefined || !Number.isFinite(v) ? "n/a" : Number(v).toFixed(d);
for (const [metric, delta] of Object.entries(deltas)) {
  const [name, phase = "-"] = metric.split("@");
  rows.push([
    name,
    phase,
    fmt(summary.result.builds[base][metric]),
    fmt(summary.result.builds[head][metric]),
    fmt(delta.median),
    `[${fmt(delta.low)}, ${fmt(delta.high)}]`,
    fmt(delta.half_width),
    fmt(delta.half_width_pct),
    delta.detects_10pct ? "yes" : "no",
  ]);
}
console.log(
  rows
    .map(
      (r, i) => `| ${r.join(" | ")} |` + (i === 0 ? `\n|${r.map(() => " --- ").join("|")}|` : ""),
    )
    .join("\n"),
);
