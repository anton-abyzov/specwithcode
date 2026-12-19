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

|               |                                                                                      |
| ------------- | ------------------------------------------------------------------------------------ |
| Who           | Everyone: the desktop app, the service agent, the website, npm                       |
| What          | GitHub's Latest release                                                              |
| Desktop app   | No channel setting. A saved Insiders choice (`nightly`) is read as Stable            |
| Service agent | `channel: stable`. A saved `channel: preview` is read as `stable`                    |
| Pre-releases  | Off by default. A machine can opt in ([Include pre-releases](#include-pre-releases)) |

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
   check. Its last steps start Release Windows and Linux and then Release train. A machine passes
   a prerelease by unless it turned on [Include pre-releases](#include-pre-releases), so most
   machines see the build only once the train promotes it, usually minutes later.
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
   the version stays off npm; `npm i -g persi@X.Y.Z` for it fails, and the newer version is
   the one to install.

There is no soak, no daily limit and no hotfix path. Release train also runs every hour, so a
missed dispatch costs an hour at most. A run with nothing to promote ends green.

## Include pre-releases

Decision, December 17, 2026. There is still one channel and one stream of builds. A machine can
opt in to take a build before the train promotes it. A pre-release is the same release, earlier,
not a second track, so this is a switch and not a channel selector.

**What it gains.** Since each platform is released on its own (December 17, 2026), a build is a
pre-release only while the train has not yet confirmed its macOS files and promoted it. Release
macOS starts the train as soon as those files are published, and the train also runs every hour
at minute 37 in case that start was missed, so the window is usually a few minutes and at most
about an hour. The setting mostly gains that time, and only for updaters whose files come with the
macOS build: the Mac app, the macOS service agent and `specweave-studio update` outside Windows.
The Windows and Linux apps get their files 20 to 60 minutes after publish, when the build is
normally Latest already, so for them the setting rarely changes anything. A build stays a
pre-release longer only when the train holds it (this setting never takes a held build either),
passes it over because its Windows and Linux attach failed its checks, or cannot run.

**Where it lives.** The switch is "Include pre-releases" on each machine's card in
`Settings > Machines > Updates`. It is off by default. It is stored per machine in that machine's
server settings, a top-level `"includePrereleases": true` in `userdata/settings.json` under the
Persi home (the key is left out while it is off), not in the desktop preferences. Every updater
reads that file before each check, and only a literal `true` turns it on:

- the Persi service, for a remote Update, reads its own settings file;
- `specweave-studio update` reads the settings file of the home it runs for;
- the desktop app reads the settings file of the Persi service it is attached to on this
  computer, and its own server settings when it is attached to none, so the switch a window shows
  is the one the app follows;
- the service agent on macOS reads `<home>/userdata/settings.json` of the service it updates.

It is not a shared setting: a change reaches only the machine it names, needs `settings:write` there, and the
agent preferences tool cannot change it. A machine that supports it advertises the capability
`prereleaseUpdateSetting`; on an older one the switch shows off and disabled ("runs a Persi
version without this setting"). Team rules have no key for it. A saved `nightly` choice in the
desktop app or `channel: preview` in the agent never turns it on.

**What an opted-in machine takes.** A release is eligible when it is not a draft, its version is
above the running one, it is not [held](#holding-a-build), and the files that updater looks for
are attached. In practice that is a plain `vX.Y.Z` flagged `prerelease: true`. The highest eligible
version wins, so a promoted release above a stranded pre-release is still the one taken. Each
updater looks for its own files, and only some of them check GitHub's upload `state` (an asset
still uploading, `state` not `uploaded`, counts as absent where it is checked):

| Updater                     | Looks for                                                                                  | Upload state checked                                                    | A new build is eligible                  |
| --------------------------- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- | ---------------------------------------- |
| Desktop app, unsigned macOS | `latest-mac.yml`, then the zip it names for this Mac                                       | Both, on a pre-release; an empty manifest counts as absent too          | When it is published                     |
| Desktop app, signed macOS   | `latest-mac.yml`                                                                           | The manifest, on a pre-release; an empty one counts as absent too       | When it is published                     |
| Desktop app on Windows      | `latest.yml`                                                                               | The manifest, on a pre-release; an empty one counts as absent too       | With the attach, usually after promotion |
| Desktop app on Linux        | `latest-linux.yml` or `latest-linux-arm64.yml`                                             | The manifest, on a pre-release; an empty one counts as absent too       | With the attach, usually after promotion |
| Service agent on macOS      | `studio-update.json`, `SHA256SUMS` and the runtime and helper archives the plan names      | None; the archives are verified against `SHA256SUMS` before any install | When it is published                     |
| `specweave-studio update`   | this platform's archive in the asset list and, for a pre-release, the checksum file for it | The archive always; the checksum file on a pre-release                  | When both are uploaded                   |

The checksum file `specweave-studio update` waits for is `SHA256SUMS-windows-linux` for the
Windows zips and `SHA256SUMS` for every other archive. On Windows, Linux and a signed Mac the app
does not check the installer file itself before the download: a file still uploading fails the
sha512 check and the next check retries.

A build that the train promoted with Windows and Linux pending is Latest, not a pre-release:
every Mac takes it, and Windows and Linux keep their previous build until their files attach,
setting or not. A build passed over for a failed attach stays a pre-release: opted-in Macs can
take it, and a higher promoted release replaces it for everyone. A Windows or Linux app that finds a newer pre-release without its manifest uses the newest release that has one, or
reports up to date, with no error. Electron-updater's own GitHub lookup reads only Latest, so for
a pre-release the app points it at a feed pinned to that release's download folder; the sha512
check is the same as for any build. A `replace=true` repair under a pinned feed fails the sha512
check and the next check retries.

**Off.** Only a promoted release is eligible: `prerelease: false` with a plain version, and every
version below 1.1.0 as before. This holds in the desktop app, the service agent's own check and
its remote status check, `specweave-studio update` and the mobile app's update lookup. Earlier, the
last three read no `prerelease` flag and could offer or install an unpromoted build.

**Never a downgrade.** Every updater requires a version above the installed one. A machine that
runs a pre-release when the setting goes off stays on it until a higher promoted release exists.
An app pre-release that was found or downloaded but not installed is dropped when the setting goes
off: the next check clears it, removes the download and stops install on quit. A build that was
promoted meanwhile is kept. One exception: on a signed Mac, a pre-release that Squirrel.Mac has
already staged to install on quit (downloaded while install on quit was on) still installs at the
next quit, because Squirrel.Mac has no way to take a staged build back. The update state keeps it
as downloaded and the card says it is a pre-release. The service agent already refuses a cached
pre-release when off.

**Other machines.** A machine with the setting off refuses a remote Update to a build GitHub still
flags as a pre-release, with a reason that names the setting; when GitHub cannot be asked it
proceeds as before. An opted-in app does not offer its pre-release to a machine with the setting
off, or count that machine as behind because of it. While the app runs or has found a pre-release,
the sidebar's Update for another machine, the handoff destination's Update and the machine summary
still offer such a machine the newest promoted release above the version it runs
(`latestPromotedVersion` in the desktop update state); the machine cards in `Settings > Machines`
and the overview do not yet. Maintainer rollouts that name an exact version
(`fleet update --version`, `fleet_rollout.py`, `linux_rollout.py`, `desktop_app_rollout.py`) are not
gated: the release process installs unpromoted builds by version on purpose.

**Linux and Windows services.** They have no update timer. The setting changes what
`specweave-studio update` and a remote Update accept there; it starts nothing on its own.

**Limits.**

- Semver pre-release tags (`1.3.0-rc.1`, `1.3.0-beta.1`) are ordered correctly by the desktop
  selectors (`1.3.0-rc.1` below `1.3.0`). The service agent, fleet and CLI accept plain versions
  only. Nothing publishes such tags today. `-nightly` and `-preview` developer builds are never
  taken through this setting.
- An agent configured with a `STUDIO_UPDATE_FEED_URL` channel feed reads no GitHub release above
  that feed's stable pointer, so the setting has no effect there. No machine uses one today.
- The rule lives in `packages/shared/src/releasePromotion.ts`; the Python agent mirrors it and a
  test feeds both the same table of cases.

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

Every updater skips a held build too, including on machines that include pre-releases, which can
take a build as soon as it is published. Hold a bad build promptly.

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
- **npm.** `persi` follows Latest. The first run starts at the current stable release. For 45 days
  after the first stable Persi publication, the train also checks `specwithcode`. It retries a
  missing package at the higher of the two latest tags before requesting a newer version.
  `release-npm.yml` skips published versions independently for each package.
- **Installers.** `install.sh` reads the Latest release and `install.ps1` skips prereleases, so a
  first install is always a promoted build. `specweave-studio update` takes a promoted build only,
  unless that machine includes pre-releases.
- **Developer builds.** Suffixed `-nightly` and `-preview` builds are cut by hand, are not part
  of this channel and are never taken through Include pre-releases.
- **App Store.** The iOS app keeps its own version line and build numbers.

## Later

- Percentage rollout through electron-updater's `stagingPercentage` (start near 10%, 0% halts), and
  the same for the service agent.
