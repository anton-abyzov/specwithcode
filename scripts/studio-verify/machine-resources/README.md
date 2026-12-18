# Machine resources accuracy grader

Checks what a running Persi shows for CPU, memory and disk against what macOS itself reports, over the same seconds and the same processes (increment 1922). It reads; it changes nothing in the app.

## What is compared

| Check                 | The app's figure                                                                      | Independent source                                                                     | Tolerance                                                                                                                                                                    |
| --------------------- | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Conservation          | owners add up to the machine total in every frame                                     | arithmetic                                                                             | 0.02 cores, 1 MB                                                                                                                                                             |
| One owner per process | process list                                                                          | arithmetic                                                                             | 0 duplicates                                                                                                                                                                 |
| Host CPU              | `cpuCoresBusy`, integrated over the window                                            | kernel `HOST_CPU_LOAD_INFO` ticks                                                      | 2% or 0.1 cores                                                                                                                                                              |
| Process CPU           | `cpuCores` × interval, per pid and start time, this user's processes                  | `ps` cumulative `time`, interpolated to the frame times                                | median 2%, p95 10%, total 2%                                                                                                                                                 |
| Thread CPU            | thread owner, integrated, minus its finished-children part when the build reports one | `ps` over every process carrying the thread marker and its descendants                 | 10% or 1 CPU-s when all its processes lived through the window; otherwise only "not below `ps`". A thread whose agent process serves several threads is reported, not graded |
| Readable CPU          | all owners except the system one                                                      | between what `ps` saw and kernel total minus other users                               | inside the bounds, 5% slack                                                                                                                                                  |
| Attribution           | owner of each listed process that `ps` saw with the same start time                   | the thread marker in its environment or an ancestor's                                  | 0 wrong; orphans under 0.5% of thread CPU; shared-agent children counted apart                                                                                               |
| Process memory        | `memoryBytes` (physical footprint), this user's processes                             | `top -stats pid,mem`                                                                   | median 2%, p95 10%, total 3%                                                                                                                                                 |
| Host memory           | `memoryUsedBytes`                                                                     | `vm_stat`: anonymous − purgeable + wired + compressor                                  | 3%                                                                                                                                                                           |
| Disk                  | `totals.disk`                                                                         | `df -k`                                                                                | 0.5% of the disk                                                                                                                                                             |
| Known answer          | the workload's thread owner, above its median idle level                              | `getrusage` of the workload parent (self + reaped children) and the bytes it allocated | 5% or 1 CPU-s, 3% memory                                                                                                                                                     |

Units: the app shows CPU in cores (1.0 = one core fully busy). Activity Monitor's process column is percent of one core (100% = 1.0 cores) and its footer is percent of the whole machine. `ps %cpu` is a decaying average and is never used here. Memory is physical footprint, Activity Monitor's "Memory" column; resident size (`ps rss`) is larger because it counts shared pages in every process.

Other users' processes are not readable without privileges. The app shows them as labelled estimates outside its totals; the grader reports them under `systemEstimates` and does not grade them.

The conservation rows hold by construction (the system owner is the remainder), so they catch arithmetic slips only. Extra CPU on a thread would show as a smaller system owner, not as a conservation failure. The process, thread and known-answer rows are the ones that test attribution.

`ps` cannot see CPU a process used after its last sighting, so for owners whose processes start and exit the `ps` figure is only a lower bound. The known-answer workload closes that gap: its parent reads the kernel's own accounting for children it reaped.

## Run

```sh
# 1. A temporary read-only session on the running app (diagnostics scope only).
persi pair --json --scope diagnostics:read --ttl 5m --label "resource grader" > <private-dir>/run/pair.json
node scripts/studio-verify/machine-resources/session.mjs <private-dir>/run

# 2. Record, with the known-answer workload started from an agent thread's shell.
node scripts/studio-verify/machine-resources/collect.mjs --seconds 300 --out <private-dir>/run1 \
  --session <private-dir>/run/session.json --ws "$PWD/node_modules/.pnpm/node_modules/ws/wrapper.mjs"
python3 -I scripts/studio-verify/machine-resources/workload.py <private-dir>/run1/workload.json

# 3. Grade.
node scripts/studio-verify/machine-resources/grade.mjs <private-dir>/run1
node scripts/studio-verify/machine-resources/grade-workload.mjs <private-dir>/run1
```

Revoke the session afterwards in Settings > Machines, or with `persi auth session revoke <id>`.

The recorded frames hold thread and project titles and `ps` output: keep the run folder outside the repository. `grade.json` and `grade-workload.json` name no thread, project or path.
