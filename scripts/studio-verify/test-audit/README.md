# Test audit tools

Three commands for auditing the test suite and removing the tests an audit rejects. Deletions are never hand edits: an audit writes a ledger, and `apply.mjs` matches each ledger row on the TypeScript AST by describe path, title and occurrence.

Run them from the repository root with Node 22. They parse with `typescript-legacy` (TypeScript 6), which `scripts/` already depends on, because TypeScript 7 ships no JavaScript parser.

## Commands

```
node scripts/studio-verify/test-audit/inventory.mjs <path>... [--json|--tsv|--shapes] [--totals]
node scripts/studio-verify/test-audit/apply.mjs <ledger.tsv>... [--dry-run] [--no-fmt]
node scripts/studio-verify/test-audit/check-refs.mjs <ledger.tsv>... [--git]
```

### inventory

Lists every test case in the `*.test.*` files under the paths. Without a flag it prints the per-file totals. `--json` prints one JSON record per case and `--tsv` one row per case; `--totals` adds the per-file totals on stderr. `--shapes` counts the call shapes and dynamic flags.

A record has `file`, `describe_path` (nested titles joined with `>`), `title`, `occurrence` (1-based among cases with the same file, describe path and title), `kind` (`it`, `it.effect`, `it.each`, `test`, `it.skipIf` and so on), `start_line`, `end_line`, `lines`, `rows` (table rows of an `.each`; empty when the table is not an inline array), `executed_estimate`, `dynamic`, `skipped`, and the static signals `timers`, `wall_clock`, `called_with`, `reads_source` and `expects`.

It knows `describe`, `it`, `test` and `suite` from `vite-plus/test`, `vitest`, `@effect/vitest` and `node:test`, renamed imports (`it as effectIt`), `it.layer(L)("name", (it) => ...)`, `layer(L)(...)`, `const layer = it.layer(L)`, and the `.each`, `.for`, `.skipIf` and `.runIf` forms. An `it.layer` block counts as a describe. A title that is not a plain string is recorded as its source text, so it still matches.

The `dynamic` flags say where the static count and the executed count part ways:

| Flag                      | Meaning                                                                          |
| ------------------------- | -------------------------------------------------------------------------------- |
| `each`, `describe-each`   | One call runs once per table row.                                                |
| `loop`                    | The call sits in a loop or a `forEach`/`map` callback.                           |
| `helper`                  | The call sits in a helper function that may be called several times.             |
| `title`, `describe-title` | The title is computed.                                                           |
| `conditional`             | `skipIf` or `runIf`.                                                             |
| `not-a-statement`         | The call is a loop body, an arrow body or part of a ternary. `apply` refuses it. |

### apply

Applies the rows whose verdict is `delete`; other verdicts are counted and left for hand work. Every row of every ledger is resolved against the unchanged files first. If one row cannot be matched exactly once, nothing is written and the exit code is 1.

For each file it removes the matched call statements with the comment block directly above each, then describe blocks left with no test, then the imports, helpers and locals that only the removed tests used, repeating until nothing changes. A file left with no test is deleted. It then runs `vp fmt` on the edited files.

What it will not do, and reports instead:

- It only edits `*.test.*` files. Un-exporting production symbols is the `knip:check` step.
- A declaration that became unused stays when its initializer may have a side effect (`const server = startServer()`), or when it is still assigned somewhere (`let dir` set in `beforeEach`). The summary lists each one as `left unused`.
- A file whose last case went but that still calls something at the top level (a shared suite function) stays, with a warning.
- A file's leading comment and directives such as `// @vitest-environment` stay; a `-next-line` directive goes with its statement.

### Ledger

Tab-separated, the format of the audit rubric:

```
file	describe_path	title	occurrence	verdict	category	reason	twin_or_target
```

Copy `file`, `describe_path`, `title` and `occurrence` from the inventory; never retype a title. A row with title `*` deletes the file.

One row of an `.each` table: category `each-row` and occurrence `N/rowM` (case occurrence N, 1-based table row M). The row is removed only when the table is an inline array literal without spreads and either the call has explicit type arguments or a kept row has the same shape, so the inferred row type cannot change. Otherwise it is reported as skipped. Rows asked for in one table are removed together or not at all.

Cuts in a high-consequence area wait for the over-cut review: keep them in a separate ledger file (`<chunk>.over-cut-review.tsv`) and pass it to `apply` only after the review.

### check-refs

For every file a ledger deletes, lists the lines that still name it in `.github/`, any `package.json`, `scripts/studio-verify/pr-gate.sh`, `apps/server/src/testUtils/shardWeights.json`, `knip.jsonc` and `docs/`, and names each workspace package that would be left with no test file (the PR gate's coverage guard fails on a `test` script that runs nothing). `--git` adds the test files already deleted in the working tree, which covers files `apply` removed because their last case went. Exit code 1 on a path reference or an emptied package.

## Lane workflow

1. Cut a branch from a fresh `origin/main` and note the commit: the ledger is only valid for it.
2. Inventory: `inventory.mjs <folder> --json > inventory.jsonl`.
3. Audit every case against the rubric and write the ledger. Run `apply.mjs --dry-run` on each chunk as it is written.
4. Over-cut review of the high-consequence rows by a reviewer from another model family.
5. Apply: `apply.mjs <ledgers>`.
6. `check-refs.mjs <ledgers> --git`, and fix every reference in the same PR.
7. Clear the `left unused` list by hand, then run the package's tests.
8. Typecheck gate: `bash scripts/studio-verify/typecheck-gate.sh --package <dir>`.
9. `vp run knip:check`; un-export or delete what only the removed tests used, with no production behaviour change.
10. Open the PR and dispatch the full run: `gh workflow run checks.yml --ref <branch>`. Merge on green.

If `main` moved under a file before the apply, rerun the dry run: a test added with the same title shifts `occurrence`, and `apply` refuses a row that no longer matches.

## Limits

- Python and shell tests are not parsed. Audit those by hand.
- Tests defined by a loop or a helper are one case here, however many times they run.
- A describe title holding `>` or two titles that differ only in line breaks cannot be told apart; `occurrence` still separates them.
