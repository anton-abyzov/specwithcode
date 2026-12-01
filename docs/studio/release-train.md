# Release channel and cadence

Decision, November 30, 2026. SpecWithCode has one release channel. A build reaches everyone as soon
as it is complete, there is one automatic release a day, and anyone can ask for another at any
time. This page is the decision and the runbook. The mechanics of a single release run are in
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

## How a build becomes Latest

1. Release macOS publishes the build as a GitHub **prerelease** that is not Latest
   (`scripts/studio-projects/release-flags.mjs`). The Windows and Linux apps are attached 20 to 60
   minutes later, and a Mac-only Latest would make the website's
   `releases/latest/download/SpecWithCode-x64.exe` links answer 404. Every client passes a
   prerelease by, so nobody sees the build yet.
2. Release Windows and Linux attaches its files. Its last step starts
   [`.github/workflows/release-train.yml`](../../.github/workflows/release-train.yml).
3. Release train promotes the newest build that
   - is above the current Latest release and at or above 1.1.0,
   - carries all four update manifests (`latest-mac.yml`, `latest.yml`, `latest-linux.yml`,
     `latest-linux-arm64.yml`), each fully uploaded,
   - has a Windows and Linux attach that checks out: every asset uploaded, each digest matching
     `SHA256SUMS-windows-linux`, the feeds naming this version (`release-state` in
     `scripts/release-windows-linux.ts`). An attach whose verification failed, or a `replace=true`
     repair still uploading, fails this check. That build is passed over with a warning naming
     the repair, and the next newest build that checks out is promoted instead, and
   - is not held. Just before the edit the files are checked again, the release is read once more,
     and it must still be unheld and hold the very assets that check saw (same ids and digests).
     A GitHub read error fails the run instead of passing the build over; the next run tries again.

   It promotes the same release: no rebuild, not a prerelease, Latest. The notes list the builds it
   includes when it passes over some. Then it asks `release-npm.yml` for the oldest promoted build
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

- **Daily.** [`.github/workflows/release-daily.yml`](../../.github/workflows/release-daily.yml)
  runs at 15:00 UTC. It requests a release of `main` when `main` holds commits that are not
  released yet and no Release macOS run is queued or running. Otherwise it ends green.
- **Any time.** `bash scripts/release/request-release.sh --by "<session or thread>"` requests a
  release now. There is no rate limit and no approval step; use it when a fix should not wait
  for the daily run. `--hotfix` is accepted and ignored.

## Holding a build

A build that misbehaves can be held while it is still a prerelease, and the promotion skips it:

```sh
python3 -B scripts/release/release_train.py hold --repo anton-abyzov/specwithcode --version 1.1.4 --reason "login loops on Windows"
python3 -B scripts/release/release_train.py unhold --repo anton-abyzov/specwithcode --version 1.1.4
python3 -B scripts/release/release_train.py status --repo anton-abyzov/specwithcode
```

`hold` works only before promotion, which is a window of 20 to 60 minutes. The attach job and the
train both read the notes again right before they write them, so a hold written meanwhile is kept.
GitHub has no compare-and-set on a release, so a hold that lands in the second between that read and
the write can still be lost: check `status` after holding. For the same reason, hold a build
before repairing it with `replace=true`, and unhold it once the repair is verified. A build that is Latest
cannot be held or recalled: electron-updater has no recall, so the fix for a bad release is a
higher version. Request one.

## Who releases

- **Builds:** anyone. Sessions run `request-release.sh`; the Release macOS queue picks the version
  and cuts one build at a time on the release Mac. Nobody coordinates builds.
- **Latest:** only the Release train workflow. No machine or session edits a release to Latest by
  hand. `release-flags.mjs` publishes every 1.1+ build as a prerelease, and only
  `release_train.py` turns a complete one into Latest.

## Versions

- **1.0.x is frozen** at its last release. Nothing is deleted or rewritten. The release plan counts
  from the 1.1 line, and a dispatch below the newest version is refused.
- **Numbers.** One series: 1.1.0, 1.1.1, 1.1.2 and so on, one per build. Latest can skip a number
  when a build was held or a newer one was complete first. The minor goes up for a release worth
  announcing, by dispatching Release macOS with that version once (1.2.0).
- **Website.** The download page shows GitHub's Latest release.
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
