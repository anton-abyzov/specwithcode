import assert from "node:assert/strict";
import { test } from "node:test";

import { compare, medianInterval, percentile, pushes, score } from "./lib.mjs";

const at = (minute) =>
  `2026-12-10T${String(10 + Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}:00Z`;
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
const release = (part, version, conclusion, start, end) =>
  run(`Release ${part} ${version}`, "main", conclusion, start, end, {
    event: "workflow_dispatch",
    path: `.github/workflows/release-${part === "npm" ? "npm" : "windows-linux"}.yml`,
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
  // Red pushes; a timeout is a failure.
  run("Checks", "c", "failure", 2, 6, { run_attempt: 2 }),
  run("Checks", "t", "timed_out", 2, 62),
  // Green push, 20 minutes.
  run("Checks", "d", "success", 10, 30),
  // The same workflow twice on one commit, an hour apart: not one push's wait.
  run("Checks", "e", "success", 0, 10),
  run("Checks", "e", "success", 60, 70, { id: "again" }),
  run("Checks", "main", "success", 40, 41, { event: "push" }),
  run("Nightly", "main", "failure", 42, 44, { event: "schedule" }),
  // One complete release (14 minutes), one that failed early, one still missing npm.
  release("Windows and Linux", "1.2.3", "success", 45, 55),
  release("npm", "1.2.3", "success", 55, 59),
  release("Windows and Linux", "1.2.4", "failure", 60, 62),
  release("Windows and Linux", "1.2.5", "success", 70, 80),
];

// Six green pushes of about `minutes` each, enough for an interval.
const window = (minutes, extra = []) =>
  score([
    ...[0, 1, 2, 3, 4, 5].flatMap((index) => [
      run("Checks", `w${index}`, "success", index, index + minutes + (index % 3)),
      run("Desktop", `w${index}`, "success", index, index + 5),
    ]),
    ...extra,
  ]);

test("percentile interpolates and tolerates an empty list", () => {
  assert.equal(percentile([], 50), null);
  assert.equal(percentile([10, 20], 50), 15);
  assert.equal(percentile([5, 1, 3], 95), 5);
});

test("a push is timed only when every run finished and none was cancelled", () => {
  const bySha = Object.fromEntries(pushes(rows).map((push) => [push.sha, push]));
  assert.equal(bySha.a.green, true);
  assert.equal(bySha.a.feedbackSeconds, 720);
  assert.equal(bySha.a.gate, "Checks");
  assert.equal(bySha.a.empty, 2);
  assert.equal(bySha.b.settled, false);
  assert.equal(bySha.c.green, false);
  assert.equal(bySha.t.settled, true);
  assert.equal(bySha.t.green, false);
  assert.equal(bySha.e.repeated, true);
});

test("the scorecard counts empty runs, failures and complete releases", () => {
  const card = score(rows);
  // Pushes a and d; e is left out because Checks ran twice on it.
  assert.equal(card.samples.greenPushes, 2);
  assert.equal(card.metrics.mergeReadyP50Seconds, 960);
  assert.equal(card.mergeReadyInterval, null);
  assert.equal(card.metrics.emptyRunsPerPush, 0.33);
  assert.equal(card.counts.startupFailures, 1);
  // Ran: a x2, b Desktop, c, t, d, e x2 = 8, of which c and t failed.
  assert.equal(card.metrics.prFailureRate, 0.25);
  assert.equal(card.metrics.mainFailureRate, 0.3333);
  assert.equal(card.metrics.releaseP50Seconds, 840);
  assert.equal(card.metrics.releaseFailureRate, 0.25);
  assert.deepEqual(card.coverage, { Checks: 1, Desktop: 0.5 });
  assert.equal(card.workflows["release-npm.yml [workflow_dispatch]"].runs, 1);
  assert.equal(card.workflows["checks.yml [pr]"].failure, 2);
});

test("removing empty runs moves only the empty-run metrics", () => {
  const before = score(rows);
  const after = score(rows.filter((row) => !["skipped", "startup_failure"].includes(row.conclusion)));
  const verdicts = Object.fromEntries(compare(before, after).rows.map((row) => [row.metric, row.verdict]));
  assert.equal(verdicts.emptyRunsPerPush, "better");
  assert.equal(verdicts.startupFailureRate, "better");
  assert.equal(before.metrics.prRerunRate, 0.125);
  assert.equal(after.metrics.prRerunRate, before.metrics.prRerunRate);
  assert.equal(verdicts.prFailureRate, "same");
  assert.equal(after.cancelledShare, before.cancelledShare);
  assert.equal(compare(before, after).pass, true);
});

test("the interval is reproducible and needs five samples", () => {
  assert.equal(medianInterval([1, 2, 3]), null);
  const values = [700, 720, 760, 800, 810, 830, 900, 1200];
  assert.deepEqual(medianInterval(values), medianInterval(values));
});

test("the headline moves only when both intervals exist and do not overlap", () => {
  const headline = (base, next) => compare(base, next).rows.find((row) => row.metric === "mergeReadyP50Seconds");
  const slow = window(20);
  assert.ok(slow.mergeReadyInterval);
  assert.equal(headline(slow, window(10)).verdict, "better");
  assert.equal(headline(window(10), slow).verdict, "worse");
  // Two minutes apart is about 10%, past the tolerance, yet the intervals touch.
  assert.equal(headline(slow, window(18)).verdict, "same");
  assert.equal(headline(window(18), slow).verdict, "same");
  // Two green pushes say nothing, however fast they were.
  assert.equal(headline(slow, score(rows)).verdict, "no data");
  assert.equal(headline(score(rows), slow).verdict, "no data");
});

test("compare fails on a worse rate or a dropped always-on check", () => {
  const base = window(20, [run("Android", "w0", "success", 0, 4)]);
  assert.equal(compare(base, base).pass, true);

  const worse = structuredClone(base);
  worse.metrics.prFailureRate = 0.4;
  base.metrics.prFailureRate = 0.2;
  assert.deepEqual(compare(base, worse).worse, ["prFailureRate"]);
  worse.metrics.prFailureRate = 0.2;

  // Android ran on one push in six: missing it from a window is a note, not a failure.
  const withoutAndroid = structuredClone(worse);
  delete withoutAndroid.coverage.Android;
  assert.deepEqual(compare(base, withoutAndroid).absent, ["Android"]);
  assert.equal(compare(base, withoutAndroid).pass, true);

  const withoutDesktop = structuredClone(worse);
  delete withoutDesktop.coverage.Desktop;
  assert.deepEqual(compare(base, withoutDesktop).dropped, ["Desktop"]);
  assert.equal(compare(base, withoutDesktop).pass, false);
  assert.equal(compare(base, withoutDesktop, { allowDropped: ["Desktop"] }).pass, true);
});
