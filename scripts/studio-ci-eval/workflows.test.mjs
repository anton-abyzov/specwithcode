import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const root = new URL("../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const registry = JSON.parse(read("scripts/studio-ci-eval/workflows.json"));
const files = readdirSync(new URL(".github/workflows/", root)).filter((name) => /\.ya?ml$/.test(name));

test("every workflow has a recorded purpose, schedule and verdict", () => {
  assert.deepEqual(Object.keys(registry).sort(), [...files].sort());
  for (const [file, entry] of Object.entries(registry)) {
    for (const field of ["purpose", "runs", "reason"]) {
      assert.ok(entry[field]?.trim().length > 0, `${file} needs a ${field}`);
    }
    assert.match(entry.verdict, /^(keep|optimize|consolidate|remove)$/, file);
  }
});

// A trigger cannot filter by label, so a label-gated workflow that also triggers on
// `synchronize` or `opened` creates a run on every push that only ends as skipped.
test("opt-in workflows start only when their label is added", () => {
  for (const file of ["load-bench.yml", "chaos-nightly.yml", "platform-tests.yml"]) {
    const trigger = /\n  pull_request:\n    types: \[([^\]]*)\]/.exec(read(`.github/workflows/${file}`));
    assert.equal(trigger?.[1], "labeled", file);
  }
});

// GitHub blocks pull_request_target on public repositories by default: the run fails to start.
test("no workflow triggers on pull_request_target", () => {
  for (const file of files) {
    assert.doesNotMatch(read(`.github/workflows/${file}`), /^\s*pull_request_target:/m, file);
  }
});
