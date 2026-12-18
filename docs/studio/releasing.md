# Releasing Persi

The runbook for a desktop and service release, plus how releases are versioned, named and published
and how rollback copies are kept. The update mechanics are in [updates](./updates.md); the kept
identities are in [naming](./naming.md).

## One command

```sh
bash scripts/release/release.sh 1.0.37 --dry-run              # every stage and command; runs and writes nothing
bash scripts/release/release.sh 1.0.37 --stop-after drafts     # everything up to the drafts; nothing published
bash scripts/release/release.sh 1.0.37 --resume                # continue: publish, M4, desktop, M1/M3, merge, Linux workers
bash scripts/release/release.sh 1.0.37 --status                # stage markers and timings
```

Standard releases do **not** build on M4. Dispatch the **Release macOS** workflow; it runs on
the self-hosted M1 release Mac (runner label `swc-release`) from any machine. Running `release.sh`
locally on M4 is break-glass only, for a named reason recorded with the release, never the routine
path. The local form needs a checkout of `anton-abyzov/persi` with Node 22.20.0 installed
through nvm. A run stops at the first failing stage and prints the command to continue. `--resume`
skips every stage already done; `--self-test` checks the script itself with stubbed commands.

### macOS first, then Linux workers, then Windows and Linux apps

A release ships in three waves, so macOS is never held back by the slower platforms:

1. **macOS and the Mac fleet** (`release.sh`): the signed macOS app, every asset the fleet reads
   (including the Linux worker archives `studio-<version>-linux-{x64,arm64}-<sha>.tar.gz`), M4, the
   desktop app, M1 and M3, then the merge.
2. **Linux workers** (`fleet-linux`, the last stage): each inventory entry with `"os": "linux"` runs
   its own `specweave-studio update <version> --yes` over SSH (`scripts/studio-fleet/linux_rollout.py`).
   Best effort: a worker whose service still runs work is skipped, since the update restarts it, and
   one that is unreachable or fails only warns. An active service is restarted with `--if-idle`: right
   before the restart it atomically closes admission and waits for already admitted commands to
   persist and terminal opens/restarts to register. Running terminals refuse the conditional restart
   and are left running. It holds only an idle service, under a unique lease that is checked again immediately
   before the stop. Older services without lease acknowledgement are refused. A busy or refused
   update leaves the service selection unchanged. A worker whose service state cannot be read (no user bus, or a state
   other than active, inactive or failed) is skipped. A worker counts as updated only when its live
   server runs the version, healthy, as the launcher selected it, not when the unit names it. Workers
   on 1.0.105 or earlier cannot hold themselves this way: while their service runs, they are skipped
   until updated by hand once (docs/user/linux-worker.md). The release is already done and the stage
   never fails it. Retry with `python3 -B scripts/studio-fleet/linux_rollout.py --version <v>` once
   the worker is idle; `--dry-run` prints the SSH commands.
   Once a worker's service runs the version, its `.deb` desktop app follows
   (`desktop_app_update_linux.sh`, skipped with `--no-desktop-apps`): it downloads
   `SpecWithCode-<v>-<arch>.deb` and its `.asc` from the public release, checks the sha256 from
   `SHA256SUMS-windows-linux` and the signature, quits the app only if it runs, installs through
   the signed update helper the `.deb` ships (`pkexec /usr/lib/specwithcode/update-helper`, no
   password in the user's active session), reads the version back from dpkg and reopens the app.
   A worker without the helper (an app older than the helper) or where polkit wants a password is
   reported with that reason and is updated by hand once. The `.deb` is attached by Release
   Windows and Linux after publish, so a run before that reports it missing; the app's own
   updater also installs it through the helper once the app is idle.
3. **Windows and Linux desktop apps** (Release Windows and Linux, below): one real run is
   dispatched per release once it is published, and a daily catch-up run at 07:23 UTC builds them
   for the newest release if it still lacks them. Until they are attached, Windows and Linux
   desktop installs stay on their version (their update check finds no feed).
4. **Download page** (specwithcode.com): `release.sh` starts `deploy-docs.yml` in
   anton-abyzov/specweave once the release is public. That build reads the newest published release
   (`docs-site/scripts/sync-specwithcode-release.mjs`), so the page links this release with no
   commit. A token that may not start a workflow there only warns: that repository's
   `specwithcode-release-watch.yml` compares the deployed page with the releases every 15 minutes
   and starts the same deploy, also once the Windows and Linux apps are attached.
   `RELEASE_SITE_DEPLOY_DISPATCH=0` turns the dispatch off.

A Linux worker entry in `hosts.json` (kept outside the repository):

```json
"ministorm": {"os": "linux", "host": "ministorm", "sshConfig": true,
              "studioHome": "/home/<user>/.specwithcode/ministorm", "unit": "studio.service"}
```

`"sshConfig": true` reaches `host` as an alias of the M4's own `~/.ssh/config`; without it the
entry needs `user` and uses the pinned fleet key and `known_hosts`, as M1 and M3 do. `unit`
defaults to `studio.service`.

### Before the first release on a Mac

1. Copy `scripts/release/release.env.example` to `~/.config/skill-studio-release/release.env`,
   `chmod 600` it and fill in the paths and ids. It holds no secret: the certificate passphrase,
   the notarization key and the Google OAuth pair stay in their own mode-600 files that it names.
   Set `GOOGLE_OAUTH_SOURCE_ENV` once and preflight copies only the two Google lines out of that
   env file into `GOOGLE_OAUTH_ENV_FILE`.
2. The fleet inventory and key (`~/.local/share/specweave/fleet/`) and the public mirror rules
   (`~/.local/share/specweave/specwithcode-public/rules.json`) must exist.
3. The first run makes the persistent trees in `~/.specwithcode/release.noindex/` (`build`,
   `test` and a clone of the public repository; the `.noindex` folder keeps Spotlight out of their
   `node_modules`). The trees stage gives the public clone its own commit identity, the owner's
   GitHub noreply address (`PUBLIC_GIT_NAME` and `PUBLIC_GIT_EMAIL` in release.env override it);
   a noreply `user.email` already set there is kept.

### From GitHub Actions

The **Release macOS** workflow (`.github/workflows/release-macos.yml`) runs `release.sh --ci` on
the self-hosted **M1** release Mac, so a release needs neither the M4 nor anyone at it. This is
how releases are made. `main` is released four times a day by itself (Release scheduled, 05:07,
11:07, 17:07 and 23:07 UTC; [release-train](./release-train.md)), so after a merge there is
nothing to ask for:

```bash
bash scripts/release/request-release.sh --by "<who asks>"   # dispatches nothing; prints the next window
bash scripts/release/request-release.sh --by "<who asks>" --urgent "<reason>"   # releases now: joins the waiting run, or dispatches one with no version
bash scripts/release/request-release.sh --released <commit>   # exit 0 once a release holds the commit
bash scripts/release/request-release.sh --dry-run             # what a run would decide now; dispatches nothing
```

`--wait` after `--by` stays until a release holds the head of main the request saw, and exits 1
when a run fails; a release takes about 25 minutes, so run it in the background. A run can end
green without that head (it finished an older release first), so `--wait` then asks again, three
runs at most.

A request joins the run that is already waiting for its turn, when there is one. That run has not
read main yet, so it releases everything main holds when it starts, and one more run behind it
would find nothing left. Sessions ask more often than a release takes (ten runs were waiting on
2026-11-12, and a run asked for at 21:40 UTC was still waiting an hour after 1.0.268 had shipped
its change), so this keeps one run waiting behind the one that releases. Only a run this helper
dispatched is joined (its title ends with the helper's label), and only while it is a first
attempt with no jobs: a run dispatched by hand may carry `stop_after` or `resume`, which its title
does not show. When GitHub does not answer, the request dispatches a run of its own.

Nobody who dispatches it picks the version, and nobody needs to check whether a release is
running. Several people and agent sessions release from this repository, and each used to compute
"newest tag plus one" itself, so two of them dispatched the same version (1.0.260 twice, 1.0.261
three times). Now:

- Every run waits its turn in one queue (the `release-macos` concurrency group with `queue: max`:
  every waiting run is kept, oldest first).
- The run's first job, `plan` (`scripts/release/release_plan.py plan`, on a hosted runner, a few
  seconds), decides inside that queue. With no version it releases the next patch after the
  highest `v1.x.y` tag when main has changes since that tag; it ends green without using the M1
  when main is already released; and when the newest release is published but its
  `release/<version>` pull request is not merged, it finishes that release first, or refuses when
  that pull request conflicts with main (resolve and merge it, then dispatch again). A newest
  release counts as owing its merge while that pull request is open, or was never opened and the
  `release/<version>` branch exists; one closed without merging, or a tag made by hand, owes
  nothing. While a merge is owed, a dispatch that names a new version is refused too.
- So ten requests during one release make one more release, not ten: the first one in the queue
  cuts it and the rest find main released.
- On the M1, before the toolchain steps, `release_plan.py attempt` looks for a staging folder of
  the planned version, which an attempt that did not finish leaves behind. It continues that
  attempt (`--resume`) when it already published, when its release branch holds a fix commit, or
  when main has not moved since its candidate was cut (a flaky failure; once per candidate). When
  main has moved and the attempt holds only the bump, it retires the staging folder and starts the
  version over from main, so a fix merged to main reaches the release. It refuses a candidate that
  failed, was continued once and has not changed, and a release stopped on purpose with
  `stop_after`: both wait for a dispatch that names the version with `resume` (the stop mark is
  cleared by the continued run that works, not by one that fails). Before it retires a staging
  folder it stops the server suite that attempt left running. A `resume` with no staging folder
  of that version on the M1 is refused with what to do: merge `release/<version>` by pull request.
- A run with no version that continued an older candidate asks for one more run at the end when
  main holds changes that candidate does not, so a green run means main as it was at dispatch is
  released. `--released <commit>` is the check that a given change shipped.

Set `version` only with `resume`, to continue a release by name, or to jump to a version on
purpose (1.1.0). A version that is already tagged, or below the newest tag, is refused by `plan`
in seconds. `release.sh <version>` on a Mac, the section above, is the fallback when Actions
cannot run: start it only when nothing is queued or running in Release macOS.

`--ci` needs no fleet files and skips `quit-desktop`, `fleet-m4`, `fleet-workers`, `desktop`
and `fleet-linux`, so a published release is not an installed one. Each Mac's update agent downloads
it from the public feed on its next hourly check, and installs it only when that Mac's desktop app
has "Install automatically" on (Settings, General), once no session is working or, where updates
may pause running work, after that wait. With the switch off the
agent stops at `downloaded` and the release waits for the app's Update now or a rollout request.
A run that ends green therefore says nothing about any machine: after `--released <commit>`
names the version, confirm delivery by reading the installed version back on the machine
(`specweave-studio --version`, or `installedVersion` in its `updates/state.json`).
`fleet_rollout.py --version <v>` on the M4 asks the Macs at once over Persi
(add `--ssh-fallback` to also update the M1 and M3 apps, [desktop apps on M1 and M3](#desktop-apps-on-m1-and-m3)); `linux_rollout.py
--version <v>` does the same for Linux workers, which have no update agent. The workflow writes
release.env, the certificate, the notarization key, the Google pair and the mirror rules from
repository secrets into the runner's temp folder and deletes them at the end; its header lists the
secret names. It runs on the `swc-release` label of the M1 self-hosted runner (`m1-release`).
`RELEASE_MACOS_RUNNER` must stay set to `swc-release`; the workflow also falls back to that
label if the variable is missing, so a deleted variable queues for M1 instead of silently
building somewhere else. Change the variable only when deliberately moving releases to a
replacement self-hosted Mac, and update this runbook in the same change. On M1, `resume`
continues a failed run from its surviving staging folder. Logs and timings are kept as a
workflow artifact.

The **Release (staged)** workflow (`.github/workflows/release.yml`) runs the same release as one
job per stage of the release graph (`release.sh <v> --stage <id> --resume` on the same runner), and
owns the ship from end to end: its last job, `verify.release`, runs the checks `release.sh ship
studio` runs after the release script (`v<v>` published on both repositories, the private one with
`studio-update.json`, `SHA256SUMS` and the dmg, and the tagged commit on main) and records them in
the run record. Both workflows share one concurrency group and its queue, but the staged workflow
has no `plan` job: it still takes the version from whoever dispatches it, so two dispatches of it
can name the same version. Until it has shipped a release and takes its version the same way,
Release macOS is the way to release and the staged workflow is for trying it out. Check it first with `dry_run`:

```bash
gh workflow run release.yml -R anton-abyzov/persi --ref main -f version=<v> -f dry_run=true
```

A dry run passes `--dry-run` to every stage instead of `--resume`, gives no stage a release
secret, takes no release lock, writes no staging state, run record or log artifact, and has its
own concurrency group. Its jobs run on the same M1 runner, one at a time, so a release dispatched
during a dry run waits for the runner between jobs: dispatch a dry run when no release is running.

### Stages

State for a release lives in `~/.specwithcode/release-staging/<version>/`: `release.json`, a
marker per finished stage, `logs/<stage>.log` (appended, with a header per run, never
overwritten), `timings/stages.json` and the assets. release.sh refuses a staging folder it did not
make, and refuses to start a second run of a version without `--resume`.

| Stage           | What it does                                                                                                                                                                                                                                                                                                                                            | Runs again              |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| preflight       | version policy, release.env and the files it names, toolchain, `gh auth`; free disk for the update on M4 (plus 10 GiB build headroom, `RELEASE_BUILD_HEADROOM_GIB`), M1 and M3 (`preflight_fleet.py`: M4's `update.py room`, the workers' `fleet room` over Persi; a host that cannot be asked fails); drops anaconda from PATH; warns on high load     | every run               |
| trees           | makes or checks the build, test and public trees                                                                                                                                                                                                                                                                                                        | every run               |
| prev            | downloads the previous release's plan, helpers manifest and `SHA256SUMS`; checks them (sums or GitHub's digest)                                                                                                                                                                                                                                         | once                    |
| bump            | `release/<version>` from `main`, the version bump commit                                                                                                                                                                                                                                                                                                | once                    |
| candidate       | pushes HEAD to `release/<version>`, checks it out in the test tree, cleans and installs both, checks Electron                                                                                                                                                                                                                                           | per candidate           |
| stage1          | contrast tests first, then each package's tests, the typecheck gate and fleet tests, longest first, four at a time                                                                                                                                                                                                                                      | per candidate           |
| server          | `test-sharded.mjs --shards 4` in the background, alongside build to drafts                                                                                                                                                                                                                                                                              | per candidate           |
| build           | the Electron check, the Google pair only, then `APP_VERSION=<version> vp run build:desktop`                                                                                                                                                                                                                                                             | per candidate           |
| bundle          | for macOS and then each Linux target, `resource-monitor-helper.mjs build` (native for the Mac, a static helper linked on the Mac for Linux) and `bundle.mjs` with it, `verify-bundle.mjs` on each archive (it must hold its helper: in place, executable, right target; the Mac one also gives a reading), the Google sign-in check, all before signing | per candidate           |
| sign            | `build-desktop-artifact.ts --signed --skip-build` on the verified build, `mac-signature.mjs`                                                                                                                                                                                                                                                            | per candidate           |
| helpers         | `make_helpers.py`, compared with the previous manifest                                                                                                                                                                                                                                                                                                  | per candidate           |
| plan            | copies `scripts/install.sh`, `SHA256SUMS`, `make_update_plan.py --previous-plan`, the plan added, every asset checked                                                                                                                                                                                                                                   | per candidate           |
| drafts          | `notes.md`, both draft releases with every asset, a `publish.mjs` check without `--tag`/`--push`                                                                                                                                                                                                                                                        | per candidate           |
| server-wait     | waits for the server suite; when it failed, deletes both drafts                                                                                                                                                                                                                                                                                         | per candidate           |
| quit-desktop    | quits `/Applications/SpecWithCode.app` (TERM to its own pid)                                                                                                                                                                                                                                                                                            | until the desktop stage |
| publish-private | checks the draft's `SHA256SUMS`, publishes the private release, checks the tag is the candidate                                                                                                                                                                                                                                                         | once                    |
| publish-public  | `publish.mjs --tag --push`, checks the draft's `SHA256SUMS`, then the public release                                                                                                                                                                                                                                                                    | once                    |
| fleet-m4        | `fleet_rollout.py --only m4`: with M4's pause setting on, drains and holds M4 as Update now does, then a forced 15-minute request; off, holds M4 only when idle                                                                                                                                                                                         | once                    |
| desktop         | record grants, rollback copy, swap the app in `/Applications`, check its signature, grants and version, open it                                                                                                                                                                                                                                         | once                    |
| fleet-workers   | `fleet_rollout.py --only workers`: M1 and M3 together over Persi, polled the same way; their desktop apps only with `RELEASE_FLEET_SSH=1`                                                                                                                                                                                                               | once                    |
| merge           | the `release/<version>` pull request into `main`                                                                                                                                                                                                                                                                                                        | once                    |
| fleet-linux     | `linux_rollout.py`: Linux workers, best effort; a skipped or failed worker only warns                                                                                                                                                                                                                                                                   | once                    |

Preflight checks each file and value exists without printing any. The candidate stage fails when
`pnpm install --frozen-lockfile` would change `pnpm-lock.yaml`; stage 1 runs every workspace
package with a test script except the root and `apps/server`, so a new package cannot be left out.
Nothing is public before publish-public, and nothing installs anywhere before publish-private.
The fleet stages come after publish-public, and refuse to start while the public release is not
published: the hosts' update agents read the public feed (`update_agent.DEFAULT_REPOSITORY`), so
they cannot see a release that is only private. Releases up to 1.0.39 ran the fleet first and
published public by hand; a staging folder from that order resumes at its first unmarked stage.

The desktop app is swapped right after M4 installs, before M1 and M3 (up to 1.0.41 it came last).
The M1 and M3 apps follow their own services in fleet-workers. Before that step existed only the
M4 app was updated: on October 21, 2026 the services ran 1.0.68 while the M3 app was 1.0.65 and
the M1 app 1.0.48, and the release was reported done.
From 1.0.41 the app manages the M4 service: opened against an older M4 it writes its own
normal-mode install request, which can replace fleet-m4's forced one, so it never opens before M4
runs the release. And M1 or M3 failing no longer leaves the Mac without its app (1.0.39 and 1.0.41
ended that way). When the old app's own updater already swapped the release in as it quit, the
stage keeps that app and makes no rollback copy of it, which would hold the new version and prune
the previous one. It first waits up to 60 seconds for that update to finish: an unsigned build's
swap (`SpecWithCode.app.studio-update-old` gone) or a signed build's Squirrel.Mac install (the
`ShipIt` running from the app's own `Squirrel.framework` gone). It keeps the app only when
`codesign --verify --deep --strict` passes too. An install cut short is moved aside to
`SpecWithCode.app.partial-<time>` (not deleted, not zipped, and not probed for grants) and the zip
installed again: one that reports the release but fails that check (cut short after it wrote
`Info.plist`), or one with no readable version (cut short before).

Stage 1 starts the contrast tests first, then the longest jobs by this release's or the previous
release's last times, and the fleet runner starts its longest tests first by the newest fleet
results (`run-tests.sh --history`). The server suite's shards are split by the recorded file
times in `apps/server/src/testUtils/shardWeights.json`; refresh them from a full run's reports
when the shards drift apart. The server stage prints the command; run it from the checkout you
commit the change in, since its `--out` names that checkout's file, not the test tree's.
`RELEASE_SERVER_SHARDS` (1 to 6) overrides the four shards.

Before a draft is published, its own `SHA256SUMS` is downloaded, compared with the one built and
checked to list `studio-update.json` and the helpers manifest. 1.0.38 shipped sums without the
plan: it was uploaded on its own afterwards with `make_update_plan.py --upload`, which now writes
the plan's line into `SHA256SUMS` and uploads both. A previous release whose sums leave out the
plan is still handled: the prev stage accepts the plan only when it matches the sha256 digest
GitHub recorded for that asset, and stops when there is none.

pnpm runs Electron's postinstall only when it links the package, and the build tree keeps
`node_modules`, so an Electron download that an earlier install skipped stays missing. The
candidate stage checks the runtime with `apps/desktop/scripts/ensure-electron-runtime.mjs
--check`, runs Electron's own `install.js` when it is incomplete, and stops with the missing paths
when it still is. The build stage checks again, so a folder whose candidate stage ran before the
check existed is covered when it resumes.

The plan passes `--allow-project-migrations` and `--allow-existing-browser-heartbeat` to
`update.py`, as the plans of 1.0.30 to 1.0.37 did. Without the first, a release that migrates
fails and rolls back on every host, also on one that skipped the migrating release.
`--no-project-migrations` leaves it out for `update.py`'s stricter whole-database check; give it
only when no host upgrades across a migration, on the run that reaches the plan stage.

### When a stage fails

A flaky test does not stop the run. In stage 1, when one or two jobs of the whole stage fail, each
runs once more, alone, on the same candidate; its first try is kept in `stage1/<sha>-<time>/try-1/`.
The two count across the stage: on `--resume` the last attempt's failures run first as a group of
their own, and their retries count toward the two. In the server suite, when at most five files
failed and no shard crashed or timed out, only those files run once more as one shard
(`server/<sha>-<time>/retry-1/`), and the drafts stay. A job or file that passes on its retry is a
FLAKE: the stage passes, the run goes on, and the timing table names it. A second failure fails the
stage with the usual message; more failed jobs or files than that, or a crashed shard, are a break
and get no retry. `--no-retry` turns retries off, to reproduce a flaky test; a server suite already
running for the candidate with retries on is restarted without them (and one running with
`--no-retry` is restarted with them by a run that leaves the flag out). `RELEASE_RETRY_MAX_JOBS` and
`RELEASE_RETRY_MAX_FILES` change the two limits. No other stage is retried: publishing, the fleet,
the desktop and the merge have side effects, and the rest are deterministic. Releases 1.0.39 and
1.0.40 lost about 40 minutes to four such flakes, most of it waiting for someone to run `--resume`.

A run that dies with the runner ("The self-hosted runner lost communication with the server") leaves
its lock in the staging folder, and every later run stops in seconds with `release.sh X.Y.Z has a
stale lock (pid N); review and remove that lock before resuming`. Nothing reaps that lock on its
own. To free it without a shell on the release Mac, dispatch **Release unstick**
(`.github/workflows/release-unstick.yml`) with that version and that pid:

```sh
gh workflow run release-unstick.yml -R anton-abyzov/persi -f version=X.Y.Z -f pid=N
```

It waits its turn in the release queue, then runs `scripts/release/release_unstick.py` on the
release Mac, which removes the lock only when it names exactly that pid, that process is gone and no
`release.sh` for the version is running; otherwise it refuses and changes nothing. It gets no
release secret. Then ask for the release again with `scripts/release/request-release.sh --urgent "<reason>"`: when
`main` moved since the lost attempt and that attempt holds no fix of its own, the version starts
over from `main`; an attempt that would continue unchanged a second time needs the version and
`resume`, as its refusal says.

Fix the cause in the build tree and commit there; the commit is the new candidate. Then run
`--resume`. The candidate stages run again for it: stage 1 runs the jobs that failed last time
first, then the rest; the signed build runs again; the server suite runs only the files vitest ties
to changes since its last green commit (`--changed`), or in full when `pnpm-lock.yaml` or
`patches/` changed. Once the private release is published the candidate is fixed: a later change
is the next version.

Commit new files with the fix: the candidate stage cleans the build tree, so a new candidate with
untracked files is refused before anything is deleted. The bump stage refuses a local
`release/<version>` that holds commits other than its own bump. Once the server suite has failed,
the release stops before the next of bundle, sign, helpers, plan and drafts, so a failed run does
not go on to sign and upload, and an earlier candidate's drafts are deleted.
`fleet_rollout.py` stops when a host reports that the install it asked for failed, and names the
receipt; that host stays on its old version. Before each request or check the host installs the
update agent its release ships when its own agent is older (`docs/studio/updates.md`), and the rollout
says so in a line, such as `m1: installed the update agent its release ships over an older one`; a host
that could not install it still gets the request, which the agent it has handles. A worker that stops
on an unexpected error fails the rollout with its host's name instead of dropping out of the results.
A worker whose app could not be updated fails fleet-workers once every service is done, and
`--resume` runs the stage again: the services are already on the release, so only the apps are
retried ([desktop apps on M1 and M3](#desktop-apps-on-m1-and-m3)). When publish-public's push failed after `publish.mjs`
tagged, `--resume` drops the tag left in the public clone, since the remote has none.

Every host ends `fleet_rollout.py` with a row: `installed`, `already-installed`, `deferred` (busy
with its pause setting off, see below) or `not-updated` with a reason. M4, M1 and M3 are required: when one of them is unreachable, skipped or failed, the run
prints `"result": "partial"`, one `fleet_rollout: not updated: <host> (required): ...` line per host,
and exits 1, so fleet-workers fails instead of reporting success with M3 left behind. `--optional m3`
relaxes one for a run. Other machines (ministorm, a Connect-only Mac) may end `not-updated` without
failing it. A worker restarting after its install may stay silent for up to five minutes before it
counts as lost, and a request the host does not acknowledge is sent again after a minute, three
times at most. One rollout runs at a time (`updates/fleet-rollout.lock` in M4's home; a release's
run waits up to 75 minutes for it). Whenever M4's update agent finalizes a version, whether a release,
Update now or the hourly check installed it, it starts `fleet_rollout.py --version <v> --reconcile`
from that release's helpers (log: `updates/reconcile/<v>/reconcile.log`), so M1 and M3 are asked
even when nobody ran the workers stage. A reconcile gives up at once while another rollout covers
the workers, and `STUDIO_FLEET_RECONCILE=0` turns it off.

A machine decides for itself whether an update may pause its running work: **Pause running work for
updates**, off by default (`pauseWorkForUpdates` in its server settings, `docs/user/updating.md`). The
rollout obeys it and never overrides it from the command line.

M4: the rollout asks M4's own service for the setting (`service prepare-update --json`, which stops
nothing). On, or a service older than the setting (it does not report it): M4 is drained and held as
described above. Off: M4 is held only when idle (`--hold --if-idle`), and nothing is interrupted. No
answer from the service: M4 is also held only when idle, because nothing is paused on a guess. That is
not the owner's choice, so if M4 never installs, it ends as a normal failure.

Workers: each worker reports the setting in its status over Connect. A worker with it off is never
sent a forced request, also with `--worker-force`. Over pinned SSH the setting cannot be read
(`update_request.py` answers there, not the service), so a worker reached that way is never forced
either: it gets a plain request and the rollout says so. A Linux boot service applies the setting
itself: after its 30-minute wait for quiet it gives up as busy (off, and running work kept it), or
stops its work, installs and continues the turns (on). A wait that ended for any other reason, such
as another update's hold or a failed check of what runs there, is a failure in both positions.

Every host keeps its full deadline: 115 minutes for M4, 60 for a worker. A host with the setting off
that is still busy with running work after 30 minutes, with nothing held or started, ends `deferred`
with the reason. A host that fails for any other reason (its updater errored, it is unreachable, it
never offered the version) still ends `not-updated` and fails the run.

A deferred worker does not fail the run, required or not. When deferred hosts are all that is left,
the summary prints `"result": "deferred"` and the run exits 0. The worker's row carries a skipped
desktop app step. A deferred M4 exits 1, because the stages after it need M4 on the version; its row
says `deferred`.

`--require-all` makes a deferred required host exit 1 as well, with the same summary. `release.sh`
passes it on the candidate channel, where nothing is finalized before M4, M1 and M3 are verified: a
worker left for later stops the release before `publish-private`, with GitHub and `stable.json`
untouched. Its request stays in place, so it installs once it is quiet, and `--resume` then finds it
on the version and goes on. That wait is the owner's setting at work. Report it as a fact with the
machine and its version, and resume later; do not ask anyone to force it.

A deferred Mac installs by itself once it is quiet, because its update agent keeps trying. A deferred
Linux machine installs with the next rollout or **Update now**. Report a deferred machine with its
version, never as a blocker or a question.

### Connect first, SSH on request

The disk preflight and the worker stage ask M1 and M3 over Persi, through M4's own
installed CLI (the `cliWrapper` and `studioHome` of its `installation.json`), so a stale address in
`~/.local/share/specweave/fleet/hosts.json` no longer stops a release. Each worker is matched to M4's
`studio-fleet.json` by machine id or label. `preflight_fleet.py` runs `fleet room <machine> --version
<v> --full-read <this checkout's FULL_READ migrations, or none> --connect-only --json` for each, and
`fleet_rollout.py` sends each status read and request as `fleet update ... --connect-only --json`.
A worker missing there, without a Connect address or a proof-bound management token, or one Connect
cannot ask (unreachable, unauthorized, unsupported) fails with the machine and the reason, for example
`m3: FAILED, could not be asked over Persi (machine <id>): unsupported: <error>`.
A worker Connect leaves unanswered (`unreachable`) is first asked again with backoff (5, 10, 20, then
every 30 seconds) for up to three minutes, since its relay takes about two minutes to come back after
its service restarts (M1 in 1.0.192, updated by a reconcile run just before the worker stage); the
rollout does this for its first status read of each worker, the preflight for `fleet room` (both only
read; a request or check, which may have been delivered, is never sent again this way). A refusal
(unauthorized, identity mismatch, unsupported) still fails at once.

`RELEASE_FLEET_SSH=1` makes release.sh pass `--ssh-fallback` to both: a worker Connect could not
ask is then asked over the pinned fleet SSH from `hosts.json` (the preflight says
`m3: Persi could not ask (<reason>); using pinned fleet SSH`), the rollout falls back
the same way after a failed initial status read, and the desktop app step runs. Without it the step
is skipped on each confirmed worker, `desktop app skipped: needs pinned fleet SSH (pass
--ssh-fallback); its own updater installs <v> on quit`, which fails nothing.

Bootstrap: until M4 and a worker run a release that has `fleet room`, the disk check reports
`unsupported` for that worker. Run that one release with `RELEASE_FLEET_SSH=1`:

```sh
RELEASE_FLEET_SSH=1 bash scripts/release/release.sh <v>
```

### What keeps a release from failing late

Three different failures stopped 1.0.44, each after the expensive stages had run. These guards
are there so each one fails a pull request instead:

- **main requires PR Gate and PR Gate (typecheck).** A PR merged before its gate finished put a
  failing test on main, and stage 1 then refused the release. `gh pr merge` now waits until both
  checks pass, so don't merge with `--admin`. A PR that changes only Markdown, `docs/` or issue
  templates skips both checks, which counts as passing. The release's own merge stage waits for
  the checks, which skip `release/` branches. An admin can still merge past them, so the bump
  stage stops first when the pull request that made main's head has a failed or still running
  required check.
- **Every stubbed command exists.** The self-test fails when a command a stub run recorded is not
  on PATH (a misspelled `pyhton3`), apart from the macOS tools and pnpm the release Mac provides.
- **Malformed calls are refused.** `x`, `q` and `t` stop when the command is missing or starts
  with `-`. That is how the typo `x sums --python3` reached a release: dry and stub runs only
  record commands, so they never ran it. **PR Gate (release)** runs `release.sh --self-test` on a
  Mac for every PR that touches the release scripts. The self-test exercises every stage and also
  checks the source for an option written straight after a label.
- **Signing gets a second try.** When `mac-signature.mjs` refuses the build, the sign stage signs
  once more before failing. One run produced a DMG without the stapled notarization ticket while
  the zip from the same run had it. A second refusal stops the release.

Edit `notes.md` in the staging folder while the suites run; publish-private and publish-public
take it as it is then, and the public copy is checked against the mirror's deny list.

### Timings

Each run appends per-stage start, end, result and attempt to `timings/stages.jsonl`, writes
`timings/stages.json` and prints it beside the previous release's, marking a stage `SLOWER` when it
took more than 25% and at least 10 seconds longer. Retries go to `timings/retries.jsonl` and into
`stages.json` (`retries`, and `flakes` per stage); the table notes each stage's flakes and lists
every `FLAKY (passed only on retry)` and `Failed again on retry` with its first try's log, and
`REPEAT FLAKE` when the previous release had the same one. A full green server run prints the
command that refreshes the recorded shard weights from its reports.

### By hand

`fleet_rollout.py --version <v> --dry-run` prints the rollout order and commands, with the
`service prepare-update` command that drains and holds M4 first (`--no-hold` skips it), each
host's route under `routes` (Persi, or `skipped` with the reason), and under
`desktopApps` the reason the app step is skipped; with `--ssh-fallback`, the ssh command for each
worker's app and where the zip's sha256 will come from instead (`null` with `--no-desktop-apps`). It
fetches nothing and contacts no host. `preflight_fleet.py --version <v>` runs the disk check alone
(add `--ssh-fallback` for pinned SSH where Connect cannot ask). A rollout
never asks M4 for a forced install it could not hold: an unheld request stops no running work and
leaves `update.py --reap` nothing it may stop, so a busy M4 waits for quiet and fails its guarded
checks as new work starts. When M4's installed release predates the command (it first shipped in
1.0.45), the rollout and its dry run say so before contacting any host, and a service that does not
answer, refuses or does not hold stops the rollout before the request. This applies to the drain
and hold, which M4 gets when its **Pause running work for updates** setting is on or its service is
older than the setting; with it off, or when the service does not answer, M4 is held only when
idle (see below). Then choose **Update now** in
the Persi app on M4, which drains and holds through the same `prepareServiceUpdate` call and
writes the forced request, wait until `fleet_rollout.py --version <v> --only m4` reports M4
installed (it joins an install of that version already under way, and one Update now asks for while it
waits: it neither holds nor asks again while that held request stands), and run `--only workers`;
`--no-hold` is the explicit opt-in to an unheld request;
`update_request.py status --identity <id>` reads one host's updater state; its `installFinalized`
needs the agent's verified receipt. Receipts and the agent's snapshots carry the guarded rows,
which grow with the service's threads (1.2 MB on M4 at 887 threads), so the agent and `status`
read them up to 64 MiB. For a host whose agent
cannot install a release on its own, copy the assets to `<studio root>/release-staging/<version>/`
on that host and run `/usr/bin/python3 -B scripts/studio-fleet/remote_update.py --identity <id>
--version <v> --runtime <runtime archive> --helpers <helpers archive>`; it checks the staged files,
backs up the database through `live_database.py` and runs the release's own `update.py`.
A worker's app alone is updated by hand with the commands in
[desktop apps on M1 and M3](#desktop-apps-on-m1-and-m3).

## Versions

The 0.1.x and 0.2.x releases were the alpha line. 1.0.x was the first line; it is frozen at its last
release once 1.1.0 exists. There is [one release channel](./release-train.md): from 1.1.0 every build is
published as a prerelease and becomes Latest as soon as it is complete. `scripts/studio-projects/version.mjs` and `scripts/studio-fleet/release_policy.py`
accept exactly these; 0.3.x, 2.x and suffixed versions such as `1.0.0-rc.1` are refused by the
service installer and updater. The update agent runs the incoming release's own helpers, so a
release that widens the gate can install itself.

## Publishing

Every release goes to both repositories: the private `anton-abyzov/persi` (where the
next release's prev stage finds this one) and the public `anton-abyzov/persi` (the desktop
feed for 0.2.11 and later, and the service update agent's default,
`update_agent.DEFAULT_REPOSITORY`), with the GitHub flags from the version. The public snapshot
leaves out `.github/workflows`, so no workflow runs there:

```sh
node scripts/studio-projects/release-flags.mjs 1.0.37   # --latest --prerelease=false
```

A plain `1.0.x` gets `--latest --prerelease=false`, so `releases/latest` and the
`releases/latest/download/SpecWithCode-arm64.dmg` link in the README and on the website resolve to
it. From 1.1.0 a plain version gets `--prerelease --latest=false`: it stays a prerelease until its
macOS files are published, then `scripts/release/release_train.py` promotes the same release to
Latest with Windows and Linux pending until their files are attached
([release channel](./release-train.md)). A suffixed version gets `--prerelease --latest=false`. Drafts are ignored by every updater.
A machine with **Include pre-releases** off, the default, never takes an unpromoted build. The
setting is `includePrereleases` in that machine's `userdata/settings.json`: the service and
`specweave-studio update` read their own home's file, the app the file of the service it is
attached to (its own when none), and the service agent the file of the service it updates. A
machine with it on takes one as soon as the files its updater needs are attached: Macs and the
macOS service at publish, Windows and Linux once their attach lands, which is usually after the
train has promoted the build anyway. That includes signed Macs, whose app is pointed at a feed
pinned to the release because electron-updater's own lookup reads only Latest
([Include pre-releases](./release-train.md#include-pre-releases)). The train normally promotes a
build minutes after publish, so the setting mostly gains those minutes. A published build still
reaches opted-in machines first: hold a bad build at once with `release_train.py hold`, which
every updater honors, then ship a higher version.

### npm

`npm i -g specwithcode` installs the published runtime archive (`studio-<version>-<sha12>.tar.gz`)
as one package with the `specwithcode` and `specweave-studio` commands. It runs on Node.js 22.16 or
newer (23.11+, or 24.10+) on macOS and Linux, x64 and arm64: the archive's native dependencies carry
prebuilds for all of them.

**Release npm** (`.github/workflows/release-npm.yml`) publishes it for every release. A published
`X.Y.Z` release starts a run by itself; a manual run takes `version` and is a dry run unless
`dry_run` is off and it runs from `main`:

```sh
gh workflow run release-npm.yml -f version=1.0.233                   # dry run: npm publish --dry-run
gh workflow run release-npm.yml -f version=1.0.233 -f dry_run=false  # publish
```

A run waits up to an hour for the release to hold its runtime archive and a `SHA256SUMS` that lists
it, checks the archive against that line, builds the tarball, installs it and runs both commands,
publishes, and then, in a separate job outside the publish group, waits up to two hours for
`npm view specwithcode@X.Y.Z version` to answer: npm can take an hour to serve the package. A version already on
npm is skipped without failing. A version older than npm's `latest` is refused, since publishing it
would move `latest` back. Pre-releases are not published.

It signs in with npm trusted publishing (OIDC), with no token or secret: on npmjs.com, the
`specwithcode` package's trusted publisher is `anton-abyzov/persi` with the workflow file
`release-npm.yml`, so that file name must not change. Trusted publishing needs npm 11.5.1 or newer
(the workflow's Node 24 ships it) and adds provenance by itself.

By hand, build it from the release's own assets and publish the tarball as written:

```sh
sha=$(grep " studio-1.0.43-043e9db88a6e.tar.gz$" SHA256SUMS | cut -d' ' -f1)
node scripts/studio-fleet/npm-package.mjs --archive studio-1.0.43-043e9db88a6e.tar.gz \
  --sha256 "$sha" --output-dir "$(mktemp -d)/npm"
npm publish <output-dir>/specwithcode-1.0.43.tgz
```

The script copies pnpm's symlinked dependency store into a flat `node_modules` and leaves source
maps out; `npm publish <dir>` would drop that `node_modules`, the tarball keeps it. Before
publishing, install the tarball with `npm i -g --prefix "$(mktemp -d)" <tarball>` and check
`specwithcode --version` and `specwithcode fleet invite --help`.

## Desktop assets

The sign stage writes `SpecWithCode-<version>-arm64.dmg`, the `.zip` and their blockmaps,
`latest-mac.yml`, and `SpecWithCode-arm64.dmg`, the same installer under a name without the
version. All of them are uploaded to the public release; the private one gets all but the
version-free DMG, which only serves the public `releases/latest/download` link (`SHA256SUMS` still
lists it). Updaters download the zip that `latest-mac.yml` names and never read the version-free
DMG.

Windows and Linux come from **Release Windows and Linux**
(`.github/workflows/release-windows-linux.yml`), not from `release.sh`. Given a version, it builds
the commit tagged `v<version>` on GitHub-hosted runners of each architecture: `windows-2025` and
`windows-11-arm` for the NSIS installers (`SpecWithCode-<version>-x64.exe` and `-arm64.exe`, their
blockmaps and one `latest.yml` for both), `ubuntu-22.04` and `ubuntu-22.04-arm` for the AppImage
and `.deb` with `latest-linux.yml` and `latest-linux-arm64.yml`, and the CLI archives
`studio-<version>-win32-{x64,arm64}.zip` that `scripts/install.ps1` installs. It checks that each
package's `app-update.yml` polls `anton-abyzov/persi` and that every file the feeds name
matches its hash, then adds the files and `SHA256SUMS-windows-linux` to both releases once they are
published. It never uploads or replaces a name `release.sh` uses and checks afterwards that
`latest-mac.yml` and `SHA256SUMS` are unchanged.

Each installer is also attached under a name without the version, a byte copy made by the helper's
`collect` step: `SpecWithCode-x64.exe`, `SpecWithCode-arm64.exe`, `Persi-x86_64.AppImage`,
`SpecWithCode-arm64.AppImage`, `Persi-amd64.deb` and `SpecWithCode-arm64.deb`, so
`releases/latest/download/<name>` links reach the newest one as `SpecWithCode-arm64.dmg` does on the
Mac. `SHA256SUMS-windows-linux` lists them; no feed names them, so updaters never read them. The
run also attaches `scripts/install.ps1` from the release's commit as `install.ps1`. A new attach
without these is refused; a release attached before them still counts as complete.

How it runs:

- **Once per release, dispatched.** After a release is published, the release tooling dispatches a
  real run (`gh workflow run release-windows-linux.yml -f version=<version> -f dry_run=false`).
  A manual dispatch is a dry run (assets kept as the workflow artifact
  `windows-linux-release-<version>`) unless `dry_run` is off; `replace` overwrites this workflow's
  own assets from an earlier run.
- **Daily catch-up.** At 07:23 UTC it checks the newest published `X.Y.Z` release. When both
  copies already hold a complete attach it stops in the plan job within seconds; when neither holds
  any of it (the dispatch failed or never happened) it builds and attaches them; anything in
  between fails with the `replace` dispatch that repairs it. Versions released in between are
  skipped, since the feeds only need the newest. The repository variable
  `RELEASE_WINDOWS_LINUX_CATCH_UP` set to `false` turns it off.
- **On publish** (repository variable `RELEASE_WINDOWS_LINUX_ON_PUBLISH` set to `true`): the
  published release starts the real run itself, about 2.5 minutes sooner than the release-macos
  post-job can, and `release.sh` then skips its own dispatch. The post-job still dispatches when
  that run failed or was cancelled.
- **Retry after a failed on-publish run.** The post-job usually runs while the on-publish run is
  still building, counts it as started and dispatches nothing. So when that run fails, or a job
  of it runs into its timeout, its last job (`retry`) dispatches one real run for the version
  itself. It does nothing when a person cancelled the run, when the release is a draft, a
  prerelease or gone, when a dispatched run for the version is going or has succeeded, or when
  the release already holds the apps. A release that holds only part of them fails the job with
  the `replace` dispatch that repairs it. A dispatched run that fails is not retried, so there is
  one retry per published release (re-running the failed run by hand may dispatch once more);
  after that the daily catch-up is the only automatic attempt, and only for the newest release.
  Near 07:23 UTC the retry and the catch-up can both build the newest release. The second to
  upload finds the files there: a catch-up run then ends green, a dispatched run red, and the
  release is complete either way.

Until it has run, Windows and Linux desktop installs find no `latest.yml` or `latest-linux.yml` on
the new Latest release, report a failed update check and stay on their version. The slowest leg
sets the attach time (v1.0.132: Windows x64 12.6 min, Windows arm64 15.2, Linux x64 6.4, Linux
arm64 5.3). The Rust helpers come from `native-cache.yml`, which builds them for all four targets
on every change to `native/`, so no release waits for Rust or the Spectre-mitigated MSVC libraries.

### Linux glibc floor

The Linux legs build on Ubuntu 22.04 (glibc 2.35), the oldest system
[install](../user/install.md) supports: a native binary linked against a newer glibc does not load
on an older one. v1.0.132 was built on 24.04 and shipped `studio-kde-snap-shot` needing
`GLIBC_2.39`, which refuses to start on Ubuntu 22.04 (arm64) or only warns (x64). The Linux cache
keys carry the floor (`...-glibc2.35-...`), so a helper built on a newer runner is never restored
into a release, and the **Check the glibc floor** step fails a build when anything this repository
compiles needs more than 2.35. Two prebuilt binaries that npm packages ship are over it and only
warn: `@crowecawcaw/xa11y` (2.39; the snap-shot accessibility tree) and, on arm64, the Cursor SDK's
`cursorsandbox` (2.39). They do not load on Ubuntu 22.04 or Debian 12.

### Linux .deb update signing

An installed `.deb` updates as root with no password. `/usr/lib/specwithcode/update-helper` runs
through `pkexec` under the polkit action `com.specwithcode.studio.update`, which an active local
session may use without authenticating; anywhere else it needs admin authentication. Any process of
that session can run the helper, so it installs only a package signed by the pinned key
`/usr/lib/specwithcode/update-key.gpg`, named `studio`, of this machine's architecture and newer than
the installed version. It reads the caller's files as the caller and works on a root-only copy.

The release Linux job signs the `.deb` with the `LINUX_UPDATE_SIGNING_KEY` secret (armored private
key, fingerprint `B10CBBD0F4893ACD3FF6F256563A3A098EE4C0D7`), checks the signature against the key
inside that package, and adds it to the feed as `debSignature`. A real release fails without it. An
install with the helper refuses an unsigned or badly signed package and does not fall back to the
password prompt. The private key grants root on every Linux install at its next update: keep it
only in the secret and the maintainer's Keychain, never in a file, log or chat.
`apps/desktop/resources/linux/update-key.gpg` must hold this key's public half, and
`scripts/linux-update-helper.test.ts` fails when its fingerprint is not the one above.

Rotating takes three releases. First, export both public keys into
`apps/desktop/resources/linux/update-key.gpg` and release, still signed by the old key. Next, change
the secret to the new key and release. Last, drop the old key from the file and release. The release
checks the signature against the key file inside its own package, and installs check it against the
file they already have, so both must hold the signing key at every step. If the old key is lost or
leaked, change the file and the secret at once: installs on the old key refuse the update and need a
by-hand `sudo apt install ./<new>.deb`.

### Windows code signing

Windows builds are signed with Azure Trusted Signing (Microsoft now also calls it Azure Artifact
Signing) when the repository has all seven secrets below, and built unsigned, with a notice, when
it has none. Some but not all of them fail the plan job, so a setup mistake never ships an unsigned
release by accident.

| Secret                                           | Value                                                                      |
| ------------------------------------------------ | -------------------------------------------------------------------------- |
| `AZURE_TENANT_ID`                                | Directory (tenant) ID of the app registration                              |
| `AZURE_CLIENT_ID`                                | Application (client) ID of the app registration                            |
| `AZURE_CLIENT_SECRET`                            | A client secret of that app registration                                   |
| `AZURE_TRUSTED_SIGNING_ENDPOINT`                 | The account's region endpoint, such as `https://eus.codesigning.azure.net` |
| `AZURE_TRUSTED_SIGNING_ACCOUNT_NAME`             | The Trusted Signing account name                                           |
| `AZURE_TRUSTED_SIGNING_CERTIFICATE_PROFILE_NAME` | The Public Trust certificate profile name                                  |
| `AZURE_TRUSTED_SIGNING_PUBLISHER_NAME`           | The certificate's subject CN, exactly as the validated identity shows it   |

What gets signed: electron-builder signs `SpecWithCode.exe`, every other `.exe` it packs (the
resource monitor and the bundled helpers), the uninstaller and the installer, and only then writes
the blockmap and the `sha512` in `latest.yml`, so the feed describes the signed bytes.
`build-cli-archive.ts` signs `specweave-studio.exe` and the workflow signs the CLI zip's
`studio-resource-monitor.exe`. The **Check the Windows signatures** step then requires a valid
signature from the publisher name on the installer, the app, its resource monitor, and the CLI
zip's `specweave-studio.exe` and `studio-resource-monitor.exe`. The CLI zip's third-party `.exe`
files (node-pty's `OpenConsole.exe`, `@cursor/sdk`'s `cursorsandbox.exe` and `rg.exe`) ship as
their packages publish them, unsigned or signed by their vendor, and are not checked.

The publisher name is also written into the app's `app-update.yml`, and electron-updater refuses
an update whose installer is not signed by that name. Once a signed release is out, keep signing
on and keep the publisher name: an unsigned or differently signed later release does not install
over it. Installs from unsigned releases accept the first signed update.

Setup, once (about $10 a month for the Basic plan):

1. In the Azure portal, register the resource provider `Microsoft.CodeSigning` on the subscription,
   then create a **Trusted Signing account** (Basic SKU) in a region near the runners, such as East
   US. Its overview page shows the account name and the endpoint URI.
2. Give your own user the **Trusted Signing Identity Verifier** role on the account (newer portals
   say Artifact Signing), then open
   **Identity validation** and validate a **Public** identity: an individual (government ID
   through Microsoft's verification partner) or an organization (legal and tax details). Approval
   takes from hours to a few business days. The validated name becomes the certificate's subject
   CN; that exact text is `AZURE_TRUSTED_SIGNING_PUBLISHER_NAME`.
3. Under **Certificate profiles**, create a **Public Trust** profile on that validated identity.
   Its name is `AZURE_TRUSTED_SIGNING_CERTIFICATE_PROFILE_NAME`.
4. In Microsoft Entra ID, create an **App registration** (single tenant, no redirect URI) for
   GitHub Actions and add a client secret under **Certificates & secrets**. Note the tenant ID,
   the client ID and the secret value (shown once).
5. On the Trusted Signing account (or only the certificate profile), **Access control (IAM)** >
   **Add role assignment**: **Trusted Signing Certificate Profile Signer** (or **Artifact Signing
   Certificate Profile Signer**) to that app registration.
6. Add the seven repository secrets to `anton-abyzov/persi` (the repository's Settings > Secrets and
   variables > Actions), for example `gh secret set AZURE_TENANT_ID -R anton-abyzov/persi`.
7. Dispatch a dry run (`gh workflow run release-windows-linux.yml -f version=<latest version>`)
   and check that the plan says "signed with Azure Trusted Signing" and that **Check the Windows
   signatures** passes on both Windows legs. The next release ships signed.

Renew the client secret before it expires (the portal shows the date); an expired one fails the
signing step, and the release attach waits until it is replaced.

### Linux signatures and build provenance

`release-windows-linux.yml` signs each AppImage and `.deb` and `SHA256SUMS-windows-linux` with the
GPG release key in the `LINUX_UPDATE_SIGNING_KEY` secret (armored, no passphrase; ed25519
`B10CBBD0F4893ACD3FF6F256563A3A098EE4C0D7`, expires November 5, 2029). It uploads the detached
`.asc` signatures and the public key as `specwithcode-release-key.asc`, checks every signature with
`gpgv` first, and refuses a real run without the secret. After the upload it also signs each
release's own `SHA256SUMS` (written by `release.sh`) with the same key and uploads only
`SHA256SUMS.asc`; `SHA256SUMS` is never changed. That is its own job (Sign the macOS checksums),
which also runs on a daily catch-up that finds the attach complete, so a missing `SHA256SUMS.asc` or
one that no longer verifies is redone by the next run. The version-free AppImage and `.deb` copies
get their own `.asc` too. Replacing the key means a new public key on every later release and a new
fingerprint in [install](../user/install.md#verify-a-download).

While the repository is public, `actions/attest-build-provenance` attests every Windows and Linux
file a real run uploads, and `attest-macos.yml` (called by `release.yml` and `release-macos.yml`,
or run by hand with a version) attests the files `release.sh` publishes. A private repository
skips both with a notice. Check one with
`gh attestation verify <file> --owner anton-abyzov`. The publish job also adds the
SHA-256 of each download to the notes under "Verify your download".

Release DMGs are built with `--signed`: Developer ID Application, team `NMCB2JZ7QG`, hardened
runtime, notarized and stapled. The environment is in
[desktop app](./desktop-app.md#signing-and-notarization). macOS ties the `studio Safe Storage`
Keychain item and the privacy grants to the app's designated requirement. An unsigned build is
signed ad hoc, its requirement is its code hash, and every update then asks for the login keychain
password again. `mac-signature.mjs` checks both the DMG and the zip; never publish a macOS build it
refuses. Keep the team and bundle id fixed: changing either makes the next update a different app
to macOS.

Computer use needs Accessibility and Screen Recording, and the user grants them once. They carry
over to every release because each one has the same designated requirement:

```
identifier "com.specweave.studio" and anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] /* exists */ and certificate leaf[field.1.2.840.113635.100.6.1.13] /* exists */ and certificate leaf[subject.OU] = NMCB2JZ7QG
```

`mac-signature.mjs` refuses a build whose requirement differs from that text, or whose nested
code (the Electron helpers, frameworks, `studio-voice`, `studio-resource-monitor`) is ad hoc or
signed by another team. The desktop stage runs
`mac-upgrade-grant.mjs before` on the installed app and `after` on the new one. It launches each
app's own executable in Node mode through Launch Services and asks only `AXIsProcessTrusted` and
`CGPreflightScreenCaptureAccess`, so it shows no prompt and captures nothing. It stops the release
when the new app fails the old app's requirement, or when a grant that was on is now off. It never
writes the TCC database. macOS still asks again after the user revokes a grant or resets TCC, and
it periodically shows its own screen-capture reminder for every app that records the screen.

## Swapping the desktop app

The desktop stage never leaves `/Applications/SpecWithCode.app` broken or in the Trash. It unpacks
the zip into `/Applications/.SpecWithCode.app-<version>-unpack` (same volume, hidden from Launch
Services) and checks its signature there. Only then does it rename the installed app to
`SpecWithCode.app.release-old`, rename the new one in, and move the old one to the Trash. A ditto
cut short, for example by a full disk, stops the stage with the installed app untouched. A run
stopped between the two renames is repaired on `--resume`: the old app goes back when nothing
took its place, or to the Trash when the new one did.

Never install the desktop app by hand by trashing the installed bundle and then unzipping over
`/Applications`. On October 27, 2026 that order, with 239 MB free, trashed 1.0.101 and left a
three-file `SpecWithCode.app`, so macOS refused to open it ("in the Trash"). Run the desktop stage,
or follow the same order: unpack elsewhere on the volume, `codesign --verify --deep --strict`, then
rename.

## Desktop apps on M1 and M3

With `--ssh-fallback` (`RELEASE_FLEET_SSH=1` in a release), `fleet_rollout.py` updates
`/Applications/SpecWithCode.app` on each worker once it has confirmed that worker's service on the
version, whether this run installed it or it already ran it. Without the flag the step needs SSH the
run does not use, so each worker reports it skipped and its app's own updater installs the version
on quit. M4's app is the desktop stage's. The step uses the pinned fleet ssh from `hosts.json`: it streams
`scripts/studio-fleet/desktop_app_update_remote.sh` to the worker's `/bin/bash -s`, with the
version, the zip's sha256 and the public repository in a preamble. Each value is checked before it
reaches a shell (digits and dots, 64 hex digits, owner/name) and again on the worker.

The sha256 is the zip's line in the release's `SHA256SUMS`, found the way the desktop stage finds
its zip: `<staging root>/<version>/published.sha` names the published candidate, and its
`assets-<sha12>/SHA256SUMS` is the file publish-private and publish-public checked against both
releases. A rollout run on its own for a release with no staging folder on this Mac (a `--ci`
release, or one pruned) reads `SHA256SUMS` from the public release instead. On the worker the
script follows the desktop stage's order:

1. Repairs a run cut short: an unpack folder left behind is removed, and
   `SpecWithCode.app.release-old` goes back when nothing took its place, or to the Trash when the
   new app did.
2. Waits while the app's own update runs (its Squirrel `ShipIt`, or an unsigned build's swap), and
   stops when the installed app is already the version and passes the checks of step 4. A copy of
   the version that fails one (an ad hoc build, say) is replaced like an older one. Squirrel.Mac
   starts `ShipIt` as soon as the app has staged an update, and that `ShipIt` waits for the app to
   quit: while the app runs, the script does not wait for it here but lets it install at the quit
   of step 5. A previous app still at `SpecWithCode.app.release-old` (step 1 could not move it to
   the Trash) stops the run here, before anything is downloaded or quit.
3. Downloads `SpecWithCode-<version>-arm64.zip` from the public release, over https only, into
   `~/.specwithcode/backups/desktop-app-updates/` (a rerun reuses a zip whose sha256 matches; a
   finished run removes it). Nothing changes until its sha256 matches and there is room for the
   unpacked app plus 512 MiB.
4. Unpacks it into `/Applications/.SpecWithCode.app-<version>-unpack` and checks that copy: its
   version, `codesign --verify --deep --strict`, the designated requirement above, and Gatekeeper
   (`spctl -a -t exec`). A copy that fails is removed and the installed app stays as it was.
5. Quits the app when it runs: TERM to the processes running its own executable, then up to 60
   seconds, and waits up to 90 seconds for the app's own updater. When that installs the version
   as the app quits and the app passes the same checks, it is kept.
6. Otherwise renames the installed app to `SpecWithCode.app.release-old`, renames the checked copy
   in and checks it there (a failure puts the previous app back), then moves the previous app to
   the Trash, never `rm`. A previous app that cannot go to the Trash stays where it is, and the next
   run retries it first and stops at step 2 when it still cannot.
7. Reopens the app only when it was running. A run that fails after it quit the app opens
   whichever app is in place again, unless the app's own updater is still running, or a copy that
   failed its check after the rename could not be moved aside (the reason then says which app to
   move to the Trash and which to rename back).

One run at a time holds `~/.specwithcode/backups/desktop-app-updates/.lock`, which names the run by
its pid and start time. A lock whose record is not all written yet is a run that is starting, for
10 seconds. A lock left by a run that is gone (a power loss, a reboot that gave its pid to another
process) is taken over, and one its run releases meanwhile is taken, but a lock another run made
while this one judged it stays with that run. Each run reads its record again 2 seconds after
writing it and stops (exit 4) when another run's record replaced it, or when its lock went before it
wrote its record, so of two runs that take over the same lock at once only one goes on, unless one
of them stalls for more than those 2 seconds. A run with no room to make the lock, the folder it
goes in or its record stops with exit 5 and says so. A dropped ssh session (or a closed terminal,
for a run started from one) does not stop a run halfway, and the lines it could not print reach
nothing the run reads. The rollout prints the worker's lines as `m1: app: <line>`, then one result
per worker:

```
m1: desktop app 1.0.40 -> 1.0.41: unpacked and checked beside the app, then swapped in; reopened, as it was running
m3: desktop app 1.0.40 -> 1.0.41: its own updater installed it as the app quit; reopened, as it was running
```

For an app already on the release it prints `m1: desktop app already on 1.0.41`. Each worker's
JSON result has `desktopApp`: `result` (`already-current`, `updater-on-quit`, `swapped`, or
`failed` with an `error`), `before`, `after` and `relaunched`. A worker whose app could not be
updated (unreachable, no sums or a checksum mismatch, a copy that fails a check, an app that does
not quit, 30 minutes passed) fails the rollout once every service is done: it prints
`fleet_rollout: every service is on <v>, but m3: desktop app not updated to <v>: <reason>` and
exits 1. Continue the release with `bash scripts/release/release.sh <v> --resume`: the services
are already on the release, so only the apps are retried, and the merge stage still runs. Outside
a release, `--only workers --ssh-fallback` retries them the same way. `--no-desktop-apps` leaves the apps alone.

To update one worker's app by hand, take the zip's line from the release's `SHA256SUMS`:

```sh
sha=$(curl -fsSL https://github.com/anton-abyzov/persi/releases/download/v1.0.41/SHA256SUMS |
  awk '$2 == "SpecWithCode-1.0.41-arm64.zip" { print $1 }')
ssh <worker> "DRY_RUN=1 V=1.0.41 SHA=$sha /bin/bash -s" < scripts/studio-fleet/desktop_app_update_remote.sh
ssh <worker> "V=1.0.41 SHA=$sha /bin/bash -s" < scripts/studio-fleet/desktop_app_update_remote.sh
```

`DRY_RUN=1` reads and reports only: nothing is downloaded, quit, renamed, trashed or opened. The
last line is `RESULT before=<v> after=<v> how=<how> relaunched=<yes|no|failed>`, or `FAIL <reason>`
with exit 2 for a bad value or missing tool, 3 for the download or its sha256, 4 when another run,
the app, its own updater or a previous app left at `SpecWithCode.app.release-old` is in the way, 5
for no room or a copy that cannot be unpacked or fails a check (before the rename, or after it with
the previous app back in place), and 6 when a rename failed; its reason says where each app is.
The update cache or its lock that `mkdir` refuses for another reason than no room (a permission, a
file in the way) ends with exit 1 and `mkdir`'s own reason; a stop nobody planned says
`stopped unexpectedly (exit <n>) at: <command>`. `kill` on the worker (SIGTERM), or Ctrl-C at a
terminal there (SIGINT), stops a run once the command it waits on ends, with exit 143 or 130 and
`stopped by SIGTERM` or `stopped by SIGINT`; a run that quit the app opens it again once it has gone,
unless the app's own updater runs. From the swap's first rename until the app renamed in passes its
checks, a stop is ignored and the run goes on to the end. Ctrl-C at the terminal of the `ssh`
commands above, or of the rollout, ends only `ssh`: the run goes on as one whose session dropped.
To stop such a run, send it SIGTERM on the worker, after checking that the lock's record (its pid,
then its start time) names a live run:

```sh
ssh <worker> 'r=~/.specwithcode/backups/desktop-app-updates/.lock/pid; p=$(sed -n 1p "$r")
  [ "$(ps -o lstart= -p "$p" | xargs)" = "$(sed -n 2p "$r")" ] && kill -TERM "$p"'
```

## Rollback copies

Never leave a copy of the desktop app as a loose `.app`, anywhere. Spotlight lists it as another
Persi, Launch Services registers it, and because every copy has the bundle id
`com.specweave.studio`, `open -b` or a notification click can start an old copy that then pairs
with the running service.

Keep a rollback copy with `scripts/studio-fleet/desktop_backup.py`. The desktop stage of
`scripts/release/release.sh` runs both commands before it replaces the installed app; nothing in
the app or its updater does.

```sh
python3 -B scripts/studio-fleet/desktop_backup.py snapshot "/Applications/SpecWithCode.app"
python3 -B scripts/studio-fleet/desktop_backup.py prune --keep 1
```

`snapshot` clones the bundle with `cp -c` into
`~/.specwithcode/backups/desktop.noindex/<version>-<time>.noindex`. On APFS that takes well under a
second and uses no new disk space until the installed app changes. The folder holds the bundle's
`Contents` under a name without `.app`, so Launch Services does not take it for an app, and the
`.noindex` folders keep Spotlight out. Where APFS cannot clone it there (another volume or file
system), it writes `<version>-<time>.zip` with `ditto` instead. `prune` keeps the most recently
made copy of either kind by default; the copy `snapshot` just wrote is never pruned. `--keep` goes
before or after the command.

To restore, quit the app and move the installed bundle to the Trash first, then restore either
kind of copy:

```sh
osascript -e 'tell application "Finder" to delete POSIX file "/Applications/SpecWithCode.app"'
python3 -B scripts/studio-fleet/desktop_backup.py restore <copy>
```

`restore` refuses while that app still exists, because extracting over the current app leaves a
mix of both versions with a broken signature. A zip comes back under the name it was zipped
under: a 0.2.x copy comes back as `SpecWeave Studio (Alpha).app`, and the next 1.x update renames
it again. A clone comes back under its `CFBundleName`. Leave no `SpecWithCode.app` beside an older
copy, or that copy's next launch moves the older one to the Trash.

To clean up copies that earlier release sessions left behind, run `migrate` once. It clones or zips
every loose `.app` under `~/.specwithcode/backups/` (top level and `desktop-*` folders) and any
`--extra` path, deletes the loose copy, removes it from Launch Services and prunes:

```sh
python3 -B scripts/studio-fleet/desktop_backup.py migrate \
  --extra "/Applications/.specweave-studio-backup-<version>-<time>"
```

It only handles bundles with the id `com.specweave.studio`, and never touches an app directly in
`/Applications` or `~/Applications`, or one that is running. A copy it archived but could not delete
is listed under `failed` with its archive; the rest still run.
The service updater's `pre-*` database backups are separate and stay where they are.

## Google sign-in packaging gate

Official release builds must receive both `STUDIO_GOOGLE_OAUTH_CLIENT_ID` and `STUDIO_GOOGLE_OAUTH_CLIENT_SECRET`. Isolated worktrees do not inherit another checkout's ignored `.env`. Inject only this pair into the build environment from the approved release configuration (release.sh reads only those two names from `GOOGLE_OAUTH_ENV_FILE`); never copy the full `.env`, print its contents or put it in an artifact. The server build embeds the Desktop-app OAuth client; no Google account refresh token belongs in the build.

After building, run `STUDIO_TEST_REQUIRE_BUILTIN_GOOGLE=1 node scripts/studio-google/verify.mjs <fresh-evidence-directory>` (the bundle stage does, before signing). The private test server has no runtime Google client variables and must report its compiled Persi client as configured. The headless check also verifies the optional own-client override and that removing it restores the compiled client. An official release without this receipt must not be published. Real account access additionally requires the user's Google consent and per-project grants.

## Idle-only fleet rollout

For a rollout that must preserve running turns, use `STUDIO_FLEET_WAIT_FOR_IDLE=1 bash scripts/release/release.sh ship studio` from the umbrella, or pass `--wait-for-idle` to `fleet_rollout.py`. M4 then uses the installed service's `--hold --if-idle` admission fence. A busy reply waits; it never falls back to `--stop-work` or sends an unheld forced request. An old CLI without this capability refuses safely. The existing deadline still bounds the wait. Other machines keep their normal quiet-install policy; their configured automatic-pause policy is independent of this option. A machine with **Pause running work for updates** off gets this idle-only hold without the flag.

If an idle-only rollout fails, it cancels only its own install request. It does not use an unconditional hold release, which could release a different caller's replacement hold. The service settles the cancelled request or expires its two-minute idle lease when no request arrived. Explicit interactive Update now retains its existing interruption confirmation.

## Completed release artifacts

Release build outputs are reproducible artifacts, not database backups. After publication, fleet rollout and merge all complete, staging cleanup may remove generated runtime, asset and verification directories while retaining the release record, published commit, markers, logs and timing history. Failed, unfinished, locked, foreign and unrecognized stages remain intact. Cleanup uses the release's ownership lock and refuses ambiguous ownership; it never removes a lock to force progress.

Inspect the plan with `python3 scripts/release/staging_retention.py --root ~/.specwithcode/release-staging --finished`; add `--apply` only to execute that verified plan through the same guarded helper. The release lifecycle also runs this after successful completion. This does not remove live installations, the installed app, project worktrees or the database rollback snapshot. Human-created verification homes do not become disposable merely because an unrelated release succeeded.

## Requesting a release (agent summary)

There is one release channel (docs/studio/release-train.md). Every requested release is published as a GitHub prerelease and becomes Latest by itself as soon as its macOS files are complete, usually minutes later, with Windows and Linux pending until their files are attached; there is no soak, no daily limit and no hotfix path. `release-daily.yml` (Release scheduled) requests a release of main four times a day (05:07, 11:07, 17:07 and 23:07 UTC) when main holds unreleased commits, so merged work goes out together at the next window; do not request a release after a merge. Never make a release Latest by hand. Only an urgent fix (a broken install or update, data loss, security, a crash or a blocker, or the owner asks) is requested in between: `bash scripts/release/request-release.sh --by "<session or thread>" --urgent "<reason>"`. A plain request dispatches nothing and prints the next window. An urgent one joins the run already waiting for its turn, or dispatches Release macOS with no version; the workflow picks the version, runs wait in one queue, and a run that finds main already released ends green, so never choose a version or check for a running release first, and never dispatch a version you computed. Confirm a change shipped with `bash scripts/release/request-release.sh --released <commit>`; `--dry-run` prints what a run would decide, and `--wait` with `--urgent` (in the background) stays until the run ends. Pass a version only to continue a failed release (`-f version=X.Y.Z -f resume=true`). `bash scripts/release/release.sh <version>` on a Mac is the fallback when Actions cannot run, with nothing queued or running in Release macOS. The runbook is docs/studio/releasing.md.
