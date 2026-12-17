import assert from "node:assert/strict";
import { test } from "node:test";

import { compare, medianInterval, percentile, pushes, score } from "./lib.mjs";

const at = (minute) => `2026-12-10T10:${String(minute).padStart(2, "0")}:00Z`;
const run = (name, sha, conclusion, start, end, extra = {}) => ({
  id: `${name}-${sha}-${start}`,
  name,
  path: `.github/workflows/${name.toLowerCase().replaceAll(" ", "-")}.yml`,
  event: "pull_request",
  status: "completed",
  conclusion,
  head_branch: `branch-${sha}`,
  head_sha: sha,
  run_attempt: 1,
  created_at: at(start),
  run_started_at: at(start),
  updated_at: at(end),
  ...extra,
});

const rows = [
  // Green push: merge-ready when the slowest check ends, 12 minutes after the first run.
  run("Checks", "a", "success", 0, 12),
  run("Desktop", "a", "success", 0, 9),
  run("Platform tests", "a", "skipped", 0, 0),
  run("PR Labels", "a", "startup_failure", 0, 0, { event: "pull_request_target" }),
  // Superseded push: the cancelled run keeps it out of the timing.
  run("Checks", "b", "cancelled", 1, 3),
  run("Desktop", "b", "success", 1, 8),
  // Red push.
  run("Checks", "c", "failure", 2, 6),
  // Green push, 20 minutes.
  run("Checks", "d", "success", 10, 30),
  run("Checks", "main", "success", 40, 41, { event: "push" }),
  run("Nightly", "main", "failure", 42, 44, { event: "schedule" }),
  run("Release npm 1.2.3", "main", "success", 45, 50, { event: "workflow_dispatch", path: ".github/workflows/release-npm.yml" }),
  run("Release Windows and Linux 1.2.3", "main", "failure", 45, 59, { event: "workflow_dispatch", path: ".github/workflows/release-windows-linux.yml" }),
];

test("percentile interpolates and tolerates an empty list", () => {
  assert.equal(percentile([], 50), null);
  assert.equal(percentile([10, 20], 50), 15);
  assert.equal(percentile([5, 1, 3], 95), 5);
});

test("a push is timed only when every run finished and none was cancelled", () => {
  const byName = Object.fromEntries(pushes(rows).map((push) => [push.sha, push]));
  assert.equal(byName.a.green, true);
  assert.equal(byName.a.feedbackSeconds, 720);
  assert.equal(byName.a.gate, "Checks");
  assert.equal(byName.a.empty, 2);
  assert.equal(byName.b.settled, false);
  assert.equal(byName.c.settled, true);
  assert.equal(byName.c.green, false);
});

test("the scorecard counts empty runs, failures and release time", () => {
  const card = score(rows);
  assert.equal(card.metrics.mergeReadyP50Seconds, 960);
  assert.equal(card.samples.greenPushes, 2);
  assert.equal(card.metrics.emptyRunsPerPush, 0.5);
  assert.equal(card.metrics.startupFailures, 1);
  assert.equal(card.metrics.prFailureRate, 0.2);
  assert.equal(card.metrics.mainFailureRate, 0.5);
  assert.equal(card.metrics.releaseP50Seconds, 840);
  assert.equal(card.metrics.releaseFailedRuns, 1);
  assert.deepEqual(card.coverage, ["Checks", "Desktop"]);
  assert.equal(card.workflows["release-npm.yml [workflow_dispatch]"].runs, 1);
  assert.equal(card.workflows["checks.yml [pr]"].cancelled, 1);
});

test("the interval is reproducible and needs five samples", () => {
  assert.equal(medianInterval([1, 2, 3]), null);
  const values = [700, 720, 760, 800, 810, 830, 900, 1200];
  assert.deepEqual(medianInterval(values), medianInterval(values));
});

test("compare fails on a worse metric or a dropped check, and treats noise as the same", () => {
  const base = score(rows);
  assert.equal(compare(base, base).pass, true);

  const noisy = structuredClone(base);
  noisy.metrics.mergeReadyP50Seconds = 970;
  assert.equal(compare(base, noisy).rows[0].verdict, "same");

  const slower = structuredClone(base);
  slower.metrics.prFailureRate = 0.4;
  assert.deepEqual(compare(base, slower).worse, ["prFailureRate"]);

  const thinner = structuredClone(base);
  thinner.coverage = ["Checks"];
  assert.deepEqual(compare(base, thinner).dropped, ["Desktop"]);
  assert.equal(compare(base, thinner, { allowDropped: ["Desktop"] }).pass, true);

  const faster = structuredClone(base);
  faster.metrics.emptyRunsPerPush = 0;
  assert.equal(compare(base, faster).rows.find((row) => row.metric === "emptyRunsPerPush").verdict, "better");
});
