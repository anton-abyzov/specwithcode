---
name: ci-hillclimb
description: Score GitHub Actions for this repository and improve it one measured change at a time - merge-ready time, empty runs, failures, release time. Use when asked to speed up or clean up CI, explain why a push starts so many runs, check whether a workflow change helped, or add, remove or gate a workflow.
---

# CI hill-climb

The eval is deterministic: it grades GitHub's run records, not model output. Never call a paid model API for it. Full reference: `docs/operations/ci-eval.md`. This is the CI instance of the general loop published as `anton-abyzov/vskill/hillclimb` (`npx vskill install anton-abyzov/vskill/hillclimb`).

## Rules

- The repository is public, so runner minutes are free. Optimize time to merge-ready and to release; never gate or serialize a check to save minutes.
- Use `GH_TOKEN="$(gh auth token --user <login>)" gh ...` per command. Never switch the active gh account. Collecting is read-only: never re-run or cancel someone else's run to get a sample.
- One change per round, with the metric and the expected size written down first.
- A result counts only when `score.mjs --against` says `better` and nothing is `worse`. "Same" is a valid result: report it and revert.
- Never drop or weaken a check to move the headline. Removing one needs a reason in `scripts/studio-ci-eval/workflows.json` and `--allow-dropped`.
- A new workflow needs an entry in `workflows.json`. A label-gated workflow triggers on `labeled` only. No `pull_request_target`.

## Steps

1. Baseline: `node scripts/studio-ci-eval/collect.mjs --since <ISO> --out runs.jsonl`, then `node scripts/studio-ci-eval/score.mjs runs.jsonl > baseline.json`. Use at least a week.
2. Diagnose from the scorecard: `gates` (which workflow finishes last), `workflows` (median and failure rate per file and event), `shapes`, `emptyRunsPerPush`, `startupFailures`. For the slow workflow, read job timings with `gh run view <id> --json jobs` on five green runs before proposing anything.
3. For a failing workflow, read the failure itself: `gh run view <id> --log-failed`. A startup failure has no log; its message is the annotation on the run page.
4. Edit, run `node --test scripts/studio-ci-eval/*.test.mjs`, open the pull request, and read its own runs.
5. After merge, collect at least 30 green pushes and compare. Record the change, the prediction and both scorecards in the increment's report.
