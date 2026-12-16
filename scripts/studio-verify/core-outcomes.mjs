// Run from the repository root. Titles pin existing outcome assertions: deleting,
// renaming, skipping or duplicating a control must not silently raise a score.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { measure, summary } from "./core-trials.mjs";

const controls = {
  lifecycle: [
    "Orchestrator.queueFollowsThread",
    ["core outcomes survive lost acknowledgements across Stop and provider fallback"],
  ],
  approvals: [
    "CardAnswerProvenance.integration",
    [
      "tool approval: accept from own-app is accepted",
      ...[
        "management-key",
        "fleet-window",
        "cli-desktop-bootstrap",
        "local-cli-credential",
        "startup-link",
      ].map((route) => route + " is refused, so a waiting approval stays waiting"),
    ],
  ],
  coordinator: [
    "coordinatorIdleRestart",
    [
      "starts a large Claude coordinator fresh once its prompt cache has lapsed",
      "keeps the session that still holds a background result no turn delivered",
    ],
  ],
  recovery: [
    "ProjectionRecovery",
    [
      "recovers terminal subagent results until their cross-thread transfer exists",
      "marks fork descendants unreadable when their source is missing or corrupt",
    ],
  ],
};
const file = (name) => "apps/server/src/orchestration-v2/" + name + ".test.ts";
function run(seed) {
  let ok = true;
  const scores = {};
  const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "core-outcomes-"));
  try {
    const report = NodePath.join(home, "results.json");
    const outcomes = NodePath.join(home, "outcomes.json");
    const suites = Object.values(controls);
    const result = NodeChildProcess.spawnSync(
      process.execPath,
      [
        "node_modules/vite-plus/bin/vp",
        "test",
        "run",
        "--reporter=default",
        "--reporter=json",
        "--outputFile.json=" + report,
        ...suites.map(([name]) => file(name)),
        "-t",
        suites
          .flatMap(([, titles]) => titles)
          .map((title) => title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
          .join("|"),
      ],
      {
        cwd: NodePath.resolve(import.meta.dirname, "../.."),
        env: { ...process.env, HOME: home, PERSI_EVAL_REPORT: outcomes, PERSI_EVAL_SEED: seed },
        stdio: "inherit",
      },
    );
    if (result.error) throw result.error;
    if (result.status !== 0) ok = false;
    if (!NodeFS.existsSync(report)) throw new Error("Vitest produced no core outcome report");
    const { testResults } = JSON.parse(NodeFS.readFileSync(report, "utf8"));

    for (const [workflow, [name, titles]] of Object.entries(controls)) {
      const rows = testResults
        .filter((suite) => suite.name.replaceAll("\\", "/").endsWith("/" + file(name)))
        .flatMap((suite) => suite.assertionResults);
      const failed = titles.filter((title) => {
        const matches = rows.filter((row) => row.title === title);
        return matches.length !== 1 || matches[0].status !== "passed";
      });
      if (failed.length) {
        console.error(workflow, failed);
        ok = false;
      }
      if (workflow !== "lifecycle") scores[workflow] = titles.length - failed.length;
    }
    const lifecycle = NodeFS.existsSync(outcomes)
      ? JSON.parse(NodeFS.readFileSync(outcomes, "utf8"))
      : null;
    const expected = ["control", "mixed-stop", "inherited", "override", "validation-" + seed];
    if (lifecycle?.seed !== seed) {
      console.error("Missing lifecycle results or wrong seed", seed);
      ok = false;
    }

    for (const key of ["send", "stop", "routing", "retry", "history"]) {
      const rows = lifecycle?.passed?.[key];
      if (!Array.isArray(rows) || !rows.every((x) => typeof x === "string"))
        throw new Error("Missing results for " + key);
      const missing = expected.filter((name) => !rows.includes(name));
      if (missing.length || rows.length !== expected.length) {
        console.error(key, "expected exactly one pass per case", { missing, rows });
        ok = false;
      }
      scores[key] = expected.length - missing.length;
    }
    return { scores, ok, seed: lifecycle?.seed };
  } finally {
    NodeFS.rmSync(home, { recursive: true, force: true });
  }
}
const result = measure(
  process.env.PERSI_EVAL_SEED ?? "1890",
  process.env.PERSI_EVAL_REPEATS ?? "1",
  run,
);
const markdown = summary(result);
console.log(markdown);
if (process.env.GITHUB_STEP_SUMMARY)
  NodeFS.appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown);
if (process.env.PERSI_EVAL_OUTPUT)
  NodeFS.writeFileSync(process.env.PERSI_EVAL_OUTPUT, JSON.stringify(result, null, 2) + "\n", {
    flag: "wx",
    mode: 0o600,
  });
if (!result.passed) process.exitCode = 1;
