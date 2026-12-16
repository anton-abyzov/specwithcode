import * as NodeAssert from "node:assert/strict";
import * as NodeTest from "node:test";
import { measure, summary } from "./core-trials.mjs";
const pass = (seed) => ({
  seed,
  ok: true,
  scores: {
    approvals: 6,
    coordinator: 2,
    recovery: 2,
    send: 5,
    stop: 5,
    routing: 5,
    retry: 5,
    history: 5,
  },
});
NodeTest.test("one pass does not claim measured noise", () => {
  const r = measure("17", "1", pass);
  NodeAssert.equal(r.passed, true);
  NodeAssert.equal(r.workflows.send.spreadPoints, null);
  NodeAssert.match(summary(r), /unmeasured/);
});
NodeTest.test("a single lost receipt among five trials vetoes the run", () => {
  const seeds = [];
  const r = measure("17", "5", (seed) => {
    seeds.push(seed);
    const result = pass(seed);
    if (seeds.length === 3) result.scores.retry--;
    return result;
  });
  NodeAssert.deepEqual(seeds, Array(5).fill("17"));
  NodeAssert.deepEqual(r.workflows.retry.scores, [5, 5, 4, 5, 5]);
  NodeAssert.equal(r.workflows.retry.spreadPoints, 20);
  NodeAssert.equal(r.workflows.send.spreadPoints, 0);
  NodeAssert.equal(r.passed, false);
});
NodeTest.test("wrong seed, failed child and missing evidence cannot turn green", () => {
  let n = 0;
  const r = measure(
    "17",
    "3",
    (seed) => [pass("18"), { ...pass(seed), ok: false }, { seed, ok: true, scores: {} }][n++],
  );
  NodeAssert.deepEqual(
    r.trials.map((t) => t.status),
    ["incomplete", "failed", "incomplete"],
  );
  NodeAssert.equal(r.workflows.routing.spreadPoints, null);
  NodeAssert.equal(r.passed, false);
  for (const count of ["", "0", "2", "3.0", "6"])
    NodeAssert.throws(() => measure("17", count, pass));
  NodeAssert.throws(() => measure("-1", "3", pass));
});
