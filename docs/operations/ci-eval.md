# Scoring and improving CI

`scripts/studio-ci-eval/` scores GitHub Actions from its own run records. It calls no model and costs nothing to run: the same runs file always gives the same scorecard. Use it before and after any change to `.github/workflows/`, so a change is kept because a number moved and not because it looked faster.

## What is free and what is not

This repository is public. Standard GitHub-hosted runners (Linux, Windows, macOS) and the self-hosted release Mac cost nothing per minute, so runner minutes are not a reason to gate, serialize or skip a check. The real costs are:

- Time to a merge-ready pull request and to a published release.
- Attention: every run a push creates is a row someone reads, including runs that only end as skipped.
- Concurrency: jobs queue when many pull requests run at once, so a change that adds jobs needs its queue time checked.
- Cache space: 10 GB per repository is included; raising the limit is billed.
- Money outside Actions: Windows code signing, the relay's hosting, and larger runners if anyone adds them. No workflow calls a model API.

## The scorecard

```sh
GH_TOKEN="$(gh auth token)" node scripts/studio-ci-eval/collect.mjs \
  --since 2026-12-03T00:00:00Z --until 2026-12-17T15:00:00Z --out runs.jsonl
node scripts/studio-ci-eval/score.mjs runs.jsonl > scorecard.json
node scripts/studio-ci-eval/score.mjs new-runs.jsonl --against scorecard.json
```

A case is one pull request push (a head commit). Lower is better for every metric.

| Metric                 | Meaning                                                                                   |
| ---------------------- | ----------------------------------------------------------------------------------------- |
| `mergeReadyP50Seconds` | Headline. First run created to last run finished, on pushes where every run passed.       |
| `mergeReadyP95Seconds` | The slow tail of the same.                                                                |
| `emptyRunsPerPush`     | Runs a push creates that do no work (skipped, or refused at startup).                     |
| `startupFailureRate`   | Share of runs GitHub refused to start. Always a workflow or policy fault.                 |
| `prFailureRate`        | Failed pull request runs over finished ones. Mixes real failures with flakes.             |
| `prRerunRate`          | Share of runs that ran and were re-run: the closest signal for flakes.                    |
| `mainFailureRate`      | Failed push, schedule, dispatch and release runs.                                         |
| `releaseP50Seconds`    | Windows and Linux build through npm publish, for releases where both passed. No macOS.    |
| `releaseFailureRate`   | Failed versioned release runs over all of them.                                           |

`--against` prints `better`, `same`, `worse` or `no data` per metric and exits 1 when anything is worse or when a check that ran on at least half of the baseline's green pushes no longer runs at all (`coverage`). A path-filtered check missing from a short window is printed as a note. Two rules keep noise from reading as a result: a metric must move by more than 5% of the baseline, and for the headline the two 95% intervals (`mergeReadyInterval`, a seeded bootstrap of the median) must not overlap. Below five green pushes there is no interval and the headline reads `no data`. `--allow-dropped "<workflow name>"` accepts a check removed on purpose.

A timed-out run counts as a failure. A commit on which the same workflow ran twice (reopened, marked ready) or that was re-run is left out of the headline, because its span is not one push's wait. `counts` holds the raw numbers behind the rates.

Superseded runs are cancelled by design and are reported as `cancelledShare`, not scored. `shapes` gives the median per set of workflows that ran, because a window with more iOS or desktop pull requests is slower for reasons no CI change caused. `gates` counts which workflow finished last.

## The loop

1. Collect at least a week and save the scorecard as the baseline.
2. Read the scorecard: `gates` names the workflow to shorten, `workflows` its median, `emptyRunsPerPush` and `startupFailureRate` the noise.
3. Change one thing. State the metric it should move and by how much before running anything.
4. Open the pull request. `Checks` on that pull request is the first sample; a change to `checks.yml` runs the whole server suite, so its own run does not show a saving for ordinary pull requests.
5. After merge, collect a new window of at least 30 green pushes and compare with `--against`. Keep the change when the target is `better` and nothing is `worse`. Revert it when the target is `same` after two windows.
6. Record the round: the change, the prediction, both scorecards.

Do not tune against one run, drop a check to make the headline faster, or compare windows with different pull request mixes without reading `shapes`.

## Every workflow has a reason

`scripts/studio-ci-eval/workflows.json` records each workflow's purpose, when it runs, and a verdict (`keep`, `optimize`, `consolidate`, `remove`) with the evidence. `workflows.test.mjs` fails when a workflow is added without an entry, when a label-gated workflow triggers on every push, or when a workflow uses `pull_request_target`, which GitHub blocks on public repositories.

## Why a push starts several runs

GitHub creates one run per workflow whose trigger matches, before any job condition is read. `Checks` runs on every push and gates its own jobs by changed paths. `Desktop Windows and Linux`, `Scripts on macOS`, `iOS Device Layout`, `Android` and a few others have `paths` filters, so they appear only when their area changes. A run shows as cancelled when a newer push to the same pull request replaced it. A run shows as skipped when its trigger matched but every job's `if` was false; that is the pattern to avoid, because a trigger cannot filter by label.
