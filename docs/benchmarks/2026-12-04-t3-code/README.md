# Speed measurements: SpecWithCode 1.1.28 and T3 Code 0.1.13

Measured on December 4, 2026. This folder holds the harness, the raw samples and the method, so anyone can repeat the numbers. It lists every test that was run, including the ones SpecWithCode lost.

## Setup

- Machine: Apple M5 Max (18 cores, 128 GB), macOS 27.2.1, Node 22.20.0, git 2.54.0.
- SpecWithCode 1.1.28, the released build (commit `7b5cd4437`).
- T3 Code 0.1.13, the stable release of November 26, 2026 ([release](https://github.com/pingdotgg/t3code/releases/tag/v0.1.13)).
- Both apps ran as isolated copies with their own empty data folders on local ports.
- Paired tests alternate which product goes first on every round, so background load falls on both.
- Interface tests use headless Chromium (Playwright `chromium_headless_shell-1255`) at 1440 x 900. They measure main-thread work and click-to-paint time, not dropped frames on a real display.
- The machine was busy during the server tests (load average 32 to 50 in B1a and B1b). Read the server start times as ratios, not as absolute times.
- `n` is the number of samples. Times are medians.

## Results

| Test                                 |   n | SpecWithCode 1.1.28 | T3 Code 0.1.13 | Ahead                                     |
| ------------------------------------ | --: | ------------------: | -------------: | ----------------------------------------- |
| B1a Server start, new database       |  10 |            5,662 ms |       4,701 ms | T3 Code                                   |
| B1b Server start, empty database     |  20 |            4,325 ms |       2,562 ms | T3 Code                                   |
| B1c Server start, 500 threads        |  15 |            1,922 ms |       1,019 ms | T3 Code                                   |
| B2a Web client load, empty database  |  10 |              929 ms |         601 ms | T3 Code                                   |
| B2b Web client load, 500 threads     |  10 |            1,049 ms |       1,759 ms | SpecWithCode                              |
| B3a Create a project                 |  10 |             31.3 ms |        15.6 ms | T3 Code                                   |
| B3b Create a thread                  |  25 |              5.5 ms |         4.6 ms | Close                                     |
| B4a Create a worktree, 100 files     |  20 |              247 ms |         232 ms | Close                                     |
| B4b Create a worktree, 34,467 files  |  10 |            5,506 ms |       6,310 ms | SpecWithCode                              |
| B5 Change a thread's model           |  25 |              5.6 ms |         7.0 ms | SpecWithCode                              |
| B6 Change reaches a second client    |  25 |             56.6 ms |        61.5 ms | SpecWithCode                              |
| B7a Sync 500 threads to a client     |  20 |              157 ms |          70 ms | T3 Code                                   |
| B7b Sidebar scroll, 500 threads      |  30 |             33.4 ms |        33.3 ms | Not comparable (different scroll lengths) |
| B8 Switch thread, 500 threads        |  20 |              131 ms |         262 ms | SpecWithCode                              |
| B9a Claude turn accepted             |   5 |             12.3 ms |        24.2 ms | SpecWithCode                              |
| B9b Claude turn, first text          |   5 |            1,742 ms |       1,365 ms | T3 Code                                   |
| B10a Idle server memory, empty       |   1 |             258 MiB |        274 MiB | Close                                     |
| B10b Idle server memory, 500 threads |   1 |             393 MiB |        322 MiB | T3 Code                                   |
| B11 App size on disk                 |   1 |             439 MiB |        571 MiB | SpecWithCode                              |

Notes on the three results we quote elsewhere:

- **B2b and B8, 500 threads.** One project with 500 threads. In B2b the page counts as ready when the last seeded thread appears. In B8 each of 20 clicks is checked: the address changes, the thread's title renders and two animation frames pass. T3 Code 0.1.13 renders every thread in the sidebar (15,947 page elements); SpecWithCode shows a page of them (774).
- **B4b, large repository.** A worktree of a 34,467-file repository through each app's own request. Plain `git worktree add` took 5,489 ms on the same repository. This result did not repeat: see the second run below.
- **B11, app size.** The `.app` bundle on disk. The `app.asar` inside is 177 MiB against 255 MiB.

## Second run

The scripts were run again the same day on a fresh setup built from the steps below, with the machine less busy (load average about 12). Samples are in `raw-rerun/`. The large repository had 35,695 files this time.

| Test                                    | SpecWithCode 1.1.28 | T3 Code 0.1.13 | Same result as the first run?                                                |
| --------------------------------------- | ------------------: | -------------: | ---------------------------------------------------------------------------- |
| B2b Web client load, 500 threads        |              650 ms |       1,073 ms | Yes                                                                          |
| B8 Switch thread, 500 threads           |              111 ms |         190 ms | Yes                                                                          |
| B4a Create a worktree, 100 files        |              175 ms |         180 ms | Yes, close                                                                   |
| B4b Create a worktree, large repository |            4,303 ms |       4,336 ms | No: equal this time, with samples from 2.9 to 8.9 seconds. Treat it as a tie |
| B7a Sync 500 threads to a client        |               97 ms |          47 ms | Yes, T3 Code ahead                                                           |

Not run: a long transcript scroll, typing latency and several threads working at once.

## Repeat it

You need an Apple silicon Mac, Node 22, git, SpecWithCode installed, the T3 Code 0.1.13 release archive and its `t3` command archive, a SpecWithCode checkout with dependencies installed (for `ws` and `playwright-core`), Playwright's headless Chromium, and a signed-in `claude` for B9.

```bash
export BENCH_SCRATCH="$(mktemp -d)"
export BENCH_CHECKOUT="$PWD"          # this repository, after pnpm install
mkdir -p "$BENCH_SCRATCH/fixtures" "$BENCH_SCRATCH/t3code/desktop" "$BENCH_SCRATCH/t3code/cli"

# Copies of the released apps; the installed apps and their data are not touched.
cp -R /Applications/SpecWithCode.app "$BENCH_SCRATCH/SpecWithCode-isolated.app"
# Unpack T3 Code from its release archive. A copy of an already installed T3 Code bundle was
# stopped by macOS on launch when we tried it.
ditto -xk T3-Code-0.1.13-arm64.zip "$BENCH_SCRATCH/t3code/desktop/"
# Unpack the t3 0.1.13 darwin-arm64 CLI into $BENCH_SCRATCH/t3code/cli/t3-0.1.13-darwin-arm64/

# Small repository: 100 files.
git init -b main "$BENCH_SCRATCH/fixtures/repo-small"
for i in $(seq 1 100); do echo "file $i" > "$BENCH_SCRATCH/fixtures/repo-small/file-$i.txt"; done
git -C "$BENCH_SCRATCH/fixtures/repo-small" add . && git -C "$BENCH_SCRATCH/fixtures/repo-small" commit -m init

# Large repository: a local clone of this one.
git clone --local . "$BENCH_SCRATCH/fixtures/repo-large"

node docs/benchmarks/2026-12-04-t3-code/harness/bench-server-rpc.mjs
node docs/benchmarks/2026-12-04-t3-code/harness/bench-ui-chromium.mjs
node docs/benchmarks/2026-12-04-t3-code/harness/bench-provider-overhead.mjs
```

Each script writes its results into `$BENCH_SCRATCH`. The scripts use local ports from 49200; set `BENCH_PORT_BASE` if those are taken. The samples behind the table are in `raw/` and, merged, in `raw-results.json`.

Found a mistake in the method? Open an issue.
