# Release channel and cadence

Decisions, November 30 and December 5, 2026. Persi has one release channel. A build reaches
everyone as soon as it is complete. `main` is released on a schedule, four times a day, so work
merged between two windows goes out together; only an urgent fix is released in between. This page is the decision and the runbook. The mechanics of a single release run are in
[releasing](./releasing.md).

## Why

From 1.1.0, by a decision of November 13, 2026, every build went to an Insiders channel first and reached everyone
else a day later, through a daily train with a 24-hour soak and a hotfix path. Few people used
Insiders, and every fix waited a day. The owner decided on November 30, 2026 to drop the second
channel: everything is released as soon as it is ready, once a day by default and faster when
needed.

## One channel

|               |                                                                   |
| ------------- | ----------------------------------------------------------------- |
| Who           | Everyone: the desktop app, the service agent, the website, npm    |
| What          | GitHub's Latest release                                           |
| Desktop app   | No setting. A saved Insiders choice (`nightly`) is read as Stable |
| Service agent | `channel: stable`. A saved `channel: preview` is read as `stable` |

Nothing ever installs an older build. A machine that ran Insiders can hold a build newer than
Latest; it stays on that build and updates again when Latest passes it.

## Each platform on its own

Decision, December 17, 2026: a build reaches each platform as soon as that platform's files are
attached and checked. macOS does not wait for Windows or Linux. A platform still building, or one
whose attach failed, is **pending** for that build: the release notes say so, and that platform's
installs and download buttons keep the newest build that has its files.

| Platform      | Reads                                                                                        |
| ------------- | -------------------------------------------------------------------------------------------- |
| macOS app     | GitHub's Latest release (`latest-mac.yml`); from 1.3.1 the newest stable release that has it |
| Windows app   | The newest stable release with `latest.yml` (`apps/desktop/src/updates/platformFeed.ts`)     |
| Linux app     | The newest stable release with `latest-linux.yml` or `latest-linux-arm64.yml` (same file)    |
| Website       | `persi.dev/download/<file>`: the newest published release that has that file                 |
| `install.ps1` | The newest stable release with the Windows zip                                               |
| `install.sh`  | Latest; the Linux CLI archives come with the macOS build, so Latest always has them          |

Signing, notarization, app verification and checksum checks still gate each platform. Independence
never skips one.

## How a build becomes Latest

1. Release macOS publishes the build as a GitHub **prerelease** that is not Latest
   (`scripts/studio-projects/release-flags.mjs`), after signing, notarization and the built-app
   check. Its last step starts Release Windows and Linux.
2. Release train promotes the newest build that
   - is above the current Latest release and at or above 1.1.0,
   - carries `latest-mac.yml`, fully uploaded,
   - has either no Windows and Linux files yet (`release-state` exits 3: they are pending) or a
     Windows and Linux attach that checks out: every asset uploaded, each digest matching
     `SHA256SUMS-windows-linux`, the feeds naming this version (`release-state` in
     `scripts/release-windows-linux.ts`). An attach whose verification failed, a half-finished
     upload, or a `replace=true` repair still uploading, fails this check. That build is passed
     over with a warning naming the repair, and the next newest build that checks out is promoted
     instead, and
   - is not held. Just before the edit the files are checked again, the release is read once more,
     and it must still be unheld and hold the very assets that check saw (same ids and digests).
     A GitHub read error fails the run instead of passing the build over; the next run tries again.

   It promotes the same release: no rebuild, not a prerelease, Latest. The notes start with
   `Available on macOS; Windows and Linux are pending.` (with a `<!-- release-train: pending: ... -->`
   marker) or `Available on macOS, Windows and Linux`, and list the builds it includes when it
   passes over some.

3. Release Windows and Linux attaches its files to the release, Latest or not, and starts
   [`.github/workflows/release-train.yml`](../../.github/workflows/release-train.yml). Every train
   run looks at the 10 newest promoted builds with the pending marker. Once a build's Windows and
   Linux files check out, it rewrites that line to `Available on macOS, Windows and Linux (Windows
   and Linux since <date>).` A failed attach stays pending and every run names the repair.
4. Each train run then asks `release-npm.yml` for the oldest promoted build
   npm does not have yet (`release_train.py npm-next`), unless a Release npm run is under way. Every
   run does this, so a failed dispatch or publish is retried within the hour, and two promotions
   during one npm run are both published, oldest first. A version whose real (not dry-run) Release
   npm run failed three times is passed by so it never blocks a newer one, and every run names it
   as an error. It can be published by hand (Release npm, `version=X.Y.Z`, `dry_run=false`) only
   until a newer version is on npm: `npm-release.mjs` never publishes below npm's latest. After that
   the version stays off npm; `npm i -g specwithcode@X.Y.Z` for it fails, and the newer version is
   the one to install.

There is no soak, no daily limit and no hotfix path. Release train also runs every hour, so a
missed dispatch costs an hour at most. A run with nothing to promote ends green.

## Cadence

Decision, December 5, 2026. Releases had been going out one per merge: 318 in the 30 days before
it, 29 on the busiest day. Each one keeps the release Mac busy for about 45 minutes and offers
every machine another update. Merged work is now released together.

- **Every 6 hours.** [`.github/workflows/release-daily.yml`](../../.github/workflows/release-daily.yml)
  (Release scheduled) runs at 05:07, 11:07, 17:07 and 23:07 UTC: midnight, 6 AM, noon and 6 PM
  Eastern standard time, one hour later in local time during daylight saving. It requests a
  release of `main` when `main` holds commits that are not released yet. Otherwise it ends
  green, so a quiet window makes no release. When a release is still running at a window (an
  urgent one, or a slow one), the request queues one more run behind it, which releases what
  was merged since that run started, or ends green in seconds when nothing was. The midnight
  Eastern window is the nightly one: it carries the evening's work.
- **After a merge, do nothing.** The next window releases it. A plain
  `bash scripts/release/request-release.sh --by "<session or thread>"` dispatches nothing: it
  prints the next window and exits 0 (with `--wait`, 2). Only `main` is scheduled: a branch
  ships after it is merged. Check that a change shipped with
  `--released <commit>`.
- **Urgent.** `bash scripts/release/request-release.sh --by "<session or thread>" --urgent "<reason>"`
  releases now, with no approval step. The reason is shown in the run's title. Urgent means a
  broken install or update, data loss, a security fix, a crash or a blocker for people using the
  app, or the owner asking for it now. A feature, a small fix or a wish to see one's own change
  live is not urgent. `--hotfix` is accepted and ignored.
- **Changing the windows.** The hours are in the workflow's `cron` line and in
  `RELEASE_WINDOW_HOURS_UTC` in `request-release.sh`; `scripts/release/test-release-plan.py` fails
  when they differ.

GitHub does not bill for any of this: the repository is public, so its hosted runners and release
storage are free, and the macOS build runs on the project's own Mac. The cadence is about the
release Mac's time and how often people are asked to update, not about money.

## Holding a build

A build that misbehaves can be held while it is still a prerelease, and the promotion skips it:

```sh
python3 -B scripts/release/release_train.py hold --repo anton-abyzov/persi --version 1.1.4 --reason "login loops on Windows"
python3 -B scripts/release/release_train.py unhold --repo anton-abyzov/persi --version 1.1.4
python3 -B scripts/release/release_train.py status --repo anton-abyzov/persi
```

`hold` works only before promotion, which now comes minutes after Release macOS publishes the
build: hold early, or hold the next build instead. The attach job and the
train both read the notes again right before they write them, so a hold written meanwhile is kept.
GitHub has no compare-and-set on a release, so a hold that lands in the second between that read and
the write can still be lost: check `status` after holding. For the same reason, hold a build
before repairing it with `replace=true`, and unhold it once the repair is verified. A build that is Latest
cannot be held or recalled: electron-updater has no recall, so the fix for a bad release is a
higher version. Request one.

## Who releases

- **Builds:** the schedule. Sessions leave merged work to the next window and run
  `request-release.sh --urgent "<reason>"` only for an urgent fix; the Release macOS queue picks
  the version and cuts one build at a time on the release Mac. Nobody coordinates builds.
- **Latest:** only the Release train workflow. No machine or session edits a release to Latest by
  hand. `release-flags.mjs` publishes every 1.1+ build as a prerelease, and only
  `release_train.py` turns one with complete macOS files into Latest.

## Versions

- **1.0.x is frozen** at its last release. Nothing is deleted or rewritten. The release plan counts
  from the 1.1 line, and a dispatch below the newest version is refused.
- **Numbers.** One series: 1.1.0, 1.1.1, 1.1.2 and so on, one per build. Latest can skip a number
  when a build was held or a newer one was complete first. The minor goes up for a release worth
  announcing, by dispatching Release macOS with that version once (1.2.0).
- **Website.** The download page shows GitHub's Latest release; each button goes through
  `persi.dev/download/<file>` to the newest release that has that file.
- **npm.** `specwithcode` on npm follows Latest: Release train asks `release-npm.yml` for each
  promoted version. `release-npm.yml` leaves a prerelease alone and skips a version already on npm.
- **Installers.** `install.sh` reads the Latest release; `install.ps1` and the CLI's own update
  skip prereleases.
- **Developer builds.** Suffixed `-nightly` and `-preview` builds are cut by hand and are not part
  of this channel.
- **App Store.** The iOS app keeps its own version line and build numbers.

## Later

- Percentage rollout through electron-updater's `stagingPercentage` (start near 10%, 0% halts), and
  the same for the service agent.
