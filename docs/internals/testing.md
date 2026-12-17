# Testing

What earns a permanent place in the suite, how tests wait, and what review may ask for. The shape
of orchestration tests (real orchestrator, replayed provider transport) is in
[Testing Strategy](../orchestration-v2/testing-strategy.md); this page does not repeat it.

## The keep bar

A test case, or one row of a table, is committed only when both answers are yes:

1. Would it catch a realistic regression that TypeScript, schemas, lint and the tests we already
   keep would miss?
2. Would a normal user hit that regression and would we stop other work to fix it, or does it guard
   a high-consequence area?

High-consequence areas: auth, permissions and secrets; data loss or corruption; persistence and
migrations; orchestration and event sourcing (commands, events, projections, receipts, outbox);
stuck or lost runs; provider protocol translation; git and worktree safety; handoff, fleet sync and
machine grants; payments and entitlements; a documented performance or budget guard.

Leave out:

- What a type or a schema decode already guarantees.
- Getters, constants, wrappers and pass-throughs with no branch.
- Mock mirrors: asserting a mock was called with what the test passed in, with no real collaborator.
- UI wording, labels, class names, spacing, order, truncation thresholds, focus and scroll polish.
- A second test of a branch another test already takes, at this layer or another one.
- Table rows that take the same branch as a row that stays.
- Exotic edges: rare Unicode or encodings, symlink swaps, many-way races with a harmless fallback.
- A guard for one past typo or null check that will not come back.
- Tests of dev, CI and release helper scripts whose failure shows the moment the script runs
  (release and update-safety checks stay).
- Reading a source file as text and asserting on its contents instead of running it.
- One-off proof harnesses that no workflow or documented command runs.

## Proof of a fix is not a permanent test

Every change needs proof that it works, and that proof goes in the pull request's Verification
section or the increment's `reports/`: the repro command and its output, a temporary test you ran
and then removed, a trace, before and after captures. Commit the test only if it clears the keep
bar. For a narrow fix, zero new tests is a normal outcome; write "Tests kept: none" and say why.

Changes to orchestration, persistence, auth, git and worktree safety or provider protocol main
flows still ship with a focused test of the new behaviour.

## Where a test goes

- Extend before you add. When an existing test or table covers the area, add a row or an
  assertion there. A new test file for a single bug fix is almost never right.
- Test at the lowest layer that fails on `main`, and at one layer only. When a shared helper fixes
  several callers, test the helper or one representative caller, not every wrapper.
- Logic a component calls gets a plain unit test beside it; render a component only for behaviour
  that needs the component.

## How a test waits

The server is event sourced: a command commits, then the effect worker does the I/O. Tests wait for
the milestone, never for time.

- Drain the worker: `yield* (yield* EffectWorker.OrchestrationEffectWorkerV2).drain()`, with
  `EffectWorker` imported from `apps/server/src/orchestration-v2/EffectWorker.ts`.
- Or await the persisted event, the `Deferred` or the `Queue` item that marks the milestone.
- `it.effect` runs on a `TestClock`. Move time with `TestClock.adjust` or `TestClock.setTime`
  (`effect/testing/TestClock`); `Effect.sleep` only advances that way. `it.live` is for real
  subprocess or network fixtures.
- Outside Effect, use `vi.useFakeTimers()` and advance them, or `vi.waitFor` on a condition.

Never:

- sleep (`setTimeout` in a promise, `sleep(ms)`, `waitForTimeout`, `Effect.sleep` on the real clock);
- poll in a loop with a sleep, `yieldNow` or a deadline;
- read the wall clock to measure (`Date.now()` or `performance.now()` deltas); assert on events
  and counts instead;
- pass a per-test timeout or a `retry` option. The project timeout is the ceiling. A test that
  needs more time or a retry is wrong and gets fixed or deleted.

## Files and state

Each test file already gets its own `TMPDIR` (`packages/shared/src/testing/isolatedTempDir.ts`).
Make every folder a test writes a fresh private one under it (`fs.makeTempDirectoryScoped`), never
a fixed path shared with another test, and never a live store, credential folder or OAuth token.

## Skips

`it.skipIf(...)` and `it.runIf(...)` on a platform or tool condition need no comment. Any other
`skip` or `todo` carries a quarantine line directly above it, naming the issue or increment that
will fix or delete it, and why it cannot run today:

```ts
// quarantine: #1234 the Windows runner has no long-path support yet
it.skip("restores a 300-character worktree path", ...);
```

`<issue>` is a GitHub issue (`#1234`), an increment number (`1744`) or a link. `only` is never
committed.

## Lint

`oxlint-plugin-studio` enforces the waiting and skip rules in test files:
`studio/no-real-time-wait-in-tests`, `studio/no-wall-clock-in-tests`,
`studio/no-test-timeout-or-retry`, `studio/no-polling-loop-in-tests` and
`studio/no-unreasoned-skip`. Files that broke a rule before the rule existed are listed with their
count in `oxlint-plugin-studio/test-signal-baseline.json`. A count may only go down: a new hit in
any file fails `vp lint` and the `Test-signal lint` step of PR Gate (packages 1/3). After removing
hits, lower the file with `node oxlint-plugin-studio/test-signal-baseline.mjs`. Renaming a
listed file moves its entry to the new path in the same pull request.

A documented performance or budget guard that has to measure time says so on its line:
`// oxlint-disable-next-line studio/no-wall-clock-in-tests -- <the budget it guards>`.

## In review

A reviewer who asks for a test names the realistic future regression and why the existing checks
miss it. Do not ask for tests of exotic edges, wording, layout, thresholds or focus, or to cover an
optional review nit; authors may decline those. Do flag a new test that fails the keep bar, and
name the fix: delete it, fold it into an existing case or table, keep one layer, or move logic out
of a rendered test.
