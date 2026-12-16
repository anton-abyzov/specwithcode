// Run from the repository root. Titles pin existing outcome assertions: deleting,
// renaming, skipping or duplicating a control must not silently raise a score.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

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
const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "core-outcomes-"));
try {
  const report = NodePath.join(home, "results.json");
  const suites = Object.values(controls);
  const result = NodeChildProcess.spawnSync(
    process.execPath,
    [
      "node_modules/vite-plus/bin/vp",
      "test",
      "run",
      "--silent=false",
      "--reporter=default",
      "--reporter=json",
      "--outputFile.json=" + report,
      ...suites.map(([name]) => file(name)),
      "-t",
      suites.flatMap(([, titles]) => titles).join("|"),
    ],
    {
      env: { ...process.env, HOME: home, FORCE_COLOR: "0" },
      encoding: "utf8",
      stdio: ["ignore", "pipe", "inherit"],
    },
  );
  process.stdout.write(result.stdout ?? "");
  if (result.error) throw result.error;
  if (result.status !== 0) process.exitCode = 1;
  const { testResults } = JSON.parse(NodeFS.readFileSync(report, "utf8"));
  const lines = ["### Core outcomes"];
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
      process.exitCode = 1;
    }
    if (workflow !== "lifecycle")
      lines.push("- " + workflow + " " + (titles.length - failed.length) + "/" + titles.length);
  }
  for (const key of ["send", "stop", "routing", "retry", "history"]) {
    const rows = result.stdout
      .split("\n")
      .filter((line) => line.startsWith("core-eval " + key + " "));
    if (rows.length !== 1 || !/^core-eval \w+ 5 \/ 5 seed \d+$/.test(rows[0])) process.exitCode = 1;
    lines.push("- " + (rows[0] ?? key + " missing"));
  }
  const summary = lines.join("\n") + "\n";
  console.log(summary);
  if (process.env.GITHUB_STEP_SUMMARY)
    NodeFS.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
} finally {
  NodeFS.rmSync(home, { recursive: true, force: true });
}
