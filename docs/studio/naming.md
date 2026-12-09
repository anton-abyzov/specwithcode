# Naming

The product is **Persi** (PUR-see, short for personal super intelligence): the app and the
assistant inside it share the name. It was called SpecWithCode until December 2026.

Persi is built on [SpecWeave](https://spec-weave.com). The open-source CLI and npm package
`specweave` keep their name; Persi is the workspace that runs agents on top of it.

## Renamed to Persi (December 2026)

What people read says Persi: window titles, menus, the About panel, notifications, settings, CLI
help and messages, the text agents receive, and the docs. "Formerly SpecWithCode" appears in two
places only: About (Settings > General and the macOS About panel) and the first-run screen.

Nothing an install depends on changed. Every identity in the table under "Rename scope" below
still applies, and these stay SpecWithCode as well:

| Identity                                               | Value                                                                        | Why it stays                                                                                                                                                                                                  |
| ------------------------------------------------------ | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Desktop `productName`                                  | `SpecWithCode`, `SpecWithCode (Nightly)`                                     | It names the app bundle (`/Applications/SpecWithCode.app`), its executable and the Windows executable. Release scripts, the fleet updater, the command shim and install scripts address the app by that path. |
| macOS display name                                     | `CFBundleName` and `CFBundleDisplayName` are `Persi`                         | The menu bar, permission prompts and Force Quit read these. Finder, the Dock, Spotlight and Launchpad show the bundle's file name, so they still say SpecWithCode.                                            |
| Release assets                                         | `SpecWithCode-<version>-<arch>.<ext>`                                        | Download links and install scripts name them.                                                                                                                                                                 |
| userData folder                                        | `SpecWithCode`                                                               | Chromium profile and Windows safeStorage keys.                                                                                                                                                                |
| Installed pages folder                                 | `SpecWithCode Apps`                                                          | Pages people installed and their shortcuts live there (`artifactAppsFolderName`).                                                                                                                             |
| Session label                                          | `SpecWithCode Desktop`                                                       | Saved sessions carry it and device lists match on it.                                                                                                                                                         |
| Command shim markers                                   | the lines the command installer wrote into shell startup files               | Remove finds them by their text.                                                                                                                                                                              |
| Font family in rendered pages                          | `SpecWithCode Display`                                                       | Saved pages name it.                                                                                                                                                                                          |
| Speech terms                                           | `SpecWithCode` in the voice vocabulary                                       | It corrects how the earlier name is heard.                                                                                                                                                                    |
| Commands, packages, home                               | `specwithcode`, `specweave-studio`, `@specweave-studio/*`, `~/.specwithcode` | Installed launchers, services and data.                                                                                                                                                                       |
| Mobile apps, store listings, website, Chrome extension | unchanged here                                                               | Each has its own release.                                                                                                                                                                                     |

Text that another machine or an older build wrote is read under both names (update messages,
device messages, the app's own page, user agents): see the patterns marked
`(?:Persi|SpecWithCode)`.

`node scripts/brand/persi-rename.mjs --report` lists every mention with its class and reason, and
`node scripts/studio-brand-audit.mjs` fails when the earlier name appears in visible text.

The GitHub repository is renamed to `anton-abyzov/persi` separately. The desktop updater already
asks that name first (`apps/desktop/src/updates/releaseRepository.ts`).

## The SpecWithCode rename (1.0.0)

The sections below record the earlier rename from SpecWeave Studio to SpecWithCode. They are kept
as written.

## Rename scope

The rename changed what people read: window titles, the About panel, menus, the Overview
eyebrow, settings copy, CLI help and messages, docs, the README and the marketing pages. It did
not change anything an installed copy, a running service or an update depends on. The three-Mac
fleet, saved connections and encrypted secrets keep working across the upgrade because of that.

Kept on purpose, with the reason:

| Identity                            | Value                                                                                                                                           | Why it stays                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CLI binary and npm package          | `specweave-studio`, `@specweave-studio/*`                                                                                                       | Installed launchers, service plists and scripts call it. `specwithcode` is a second bin for the same entry (npm, runtime bundle, fleet `~/.local/bin` launcher).                                                                                                                                                                                                                                                                             |
| Launch agent and systemd identities | `com.specweave.studio.*` labels, unit `Description=SpecWeave Studio server`                                                                     | Changing the unit text makes `service status` report an installed unit as needing repair.                                                                                                                                                                                                                                                                                                                                                    |
| Packaged app `package.json` name    | `studio` (no `productName` there)                                                                                                               | Electron starts under this name and, when it creates the main message loop (before `ready`), names the macOS Keychain item that holds the safeStorage key after it: service `studio Safe Storage`, account `studio` (Electron 44 `electron_browser_main_parts.cc`). A different name or a `productName` in that file would strand every encrypted saved connection. `scripts/build-desktop-artifact.ts` fails the build if it changes.       |
| Electron `app.setName` off macOS    | `SpecWeave Studio (<stage>)` on Linux and Windows (`electronAppName` in `DesktopEnvironment`)                                                   | The Linux secret-store entry may be keyed by it; it stays until that is checked. On macOS it is the display name, SpecWithCode, and it is set only after `ready` (`setsNameBeforeReady` in `DesktopAppIdentity`), so it can never rename the Keychain item.                                                                                                                                                                                  |
| Linux secret-store helper           | `g_set_application_name("SpecWeave Studio")` in `native/browser-secret`                                                                         | Same reason as above.                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Electron userData folders           | `SpecWithCode` since the release after 1.0.266; `studio-v2` before it, `studio-dev` in development, legacy `SpecWeave Studio (Alpha)` / `(Dev)` | Profile paths with Chromium databases and Windows safeStorage keys. The first start that finds no running app renames `studio-v2` to `SpecWithCode` in one step and leaves `studio-v2` as a link, so an older build opens the same profile; a rename that fails keeps `studio-v2` and is tried again at the next start (`resolveUserDataPath` in `DesktopUserData`). The Keychain item, app ids and URL scheme do not depend on this folder. |
| Dev launcher bundle                 | `SpecWeave Studio (Dev).app` in `.electron-runtime`                                                                                             | A new bundle name would be a new app to macOS, so developers would grant screen-recording and other permissions again.                                                                                                                                                                                                                                                                                                                       |
| Release manifest product            | `product: "SpecWeave Studio"` in `studio-manifest.json`                                                                                         | The server, `scripts/studio-projects/version.mjs` and the fleet updater (`scripts/studio-fleet`) reject any other value.                                                                                                                                                                                                                                                                                                                     |
| Update manifest and user agent      | `latest-mac.yml` / `nightly-mac.yml`, GitHub release feed, `SpecWeave-Studio-Updater` user agent                                                | Existing installs look for these exact names. The zip they download is whatever `latest-mac.yml` names, so asset file names can change (see below).                                                                                                                                                                                                                                                                                          |
| App IDs and URL scheme              | `com.specweave.studio` appId and bundle IDs, `studio://` / `studio-dev://`, Info.plist URL type name                                            | OS registrations and OAuth callbacks are bound to them.                                                                                                                                                                                                                                                                                                                                                                                      |
| Linux desktop identity              | `com.specweave.SpecWeaveStudio.desktop`, WM class `specweave-studio`, D-Bus name `com.specweave.SpecWeaveStudio.SnapShot`, GNOME extension uuid | Portal registrations and the capture extension trust these names.                                                                                                                                                                                                                                                                                                                                                                            |
| Mobile app config                   | `apps/mobile/app.config.ts` (Expo `name`, bundle IDs)                                                                                           | Expo derives the native project name (`SpecWeaveStudio.xcworkspace`) from `name`; renaming it is a separate mobile release.                                                                                                                                                                                                                                                                                                                  |
| Protocol client and server names    | Codex `initialize` `clientInfo` and the `/mcp` server `serverInfo` name `SpecWeave Studio`                                                      | Codex receives the client name as the caller's identity, agents already registered the MCP server under its name, and the recorded replay transcripts assert the exact `initialize` frame.                                                                                                                                                                                                                                                   |
| Session cookies, branch namespace   | `studio_session_*`, `specweave-studio/` branches                                                                                                | Live sessions and existing worktrees.                                                                                                                                                                                                                                                                                                                                                                                                        |
| Checkpoint git email                | `noreply@specweave-studio.invalid`                                                                                                              | The author name shows SpecWithCode; the email stays stable.                                                                                                                                                                                                                                                                                                                                                                                  |
| Relay infrastructure name           | `SpecWeaveStudioRelay`                                                                                                                          | Deployed resource name.                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Attribution                         | `THIRD_PARTY_NOTICES.md`, third-party notices                                                                                                   | Kept verbatim.                                                                                                                                                                                                                                                                                                                                                                                                                               |

## Changed in 1.0.0

1.0.0 is the first stable release, and the installed app drops "(Alpha)" from its name.

| What                  | Before (0.1.x and 0.2.x)                     | From 1.0.0                                                                      |
| --------------------- | -------------------------------------------- | ------------------------------------------------------------------------------- |
| Desktop `productName` | `SpecWeave Studio (Alpha)` / `(Nightly)`     | `SpecWithCode` / `SpecWithCode (Nightly)`                                       |
| Installed app         | `/Applications/SpecWeave Studio (Alpha).app` | `/Applications/SpecWithCode.app`                                                |
| Release assets        | `SpecWeave-Studio-<version>-<arch>.<ext>`    | `SpecWithCode-<version>-<arch>.<ext>`, plus `SpecWithCode-<arch>.dmg`           |
| GitHub release flag   | published as pre-releases                    | plain `X.Y.Z` published as Latest (`scripts/studio-projects/release-flags.mjs`) |

An update always installs at the running app's path, so 0.2.x updates to 1.0.0 in place as
`SpecWeave Studio (Alpha).app`. On its first launch 1.0.0 renames its own bundle to
`SpecWithCode.app` and reopens (`apps/desktop/src/updates/macBundleName.ts`). It does this only
for the old name, only where it can write, and only once per version; Launch Services forgets
the old path. When both apps sit side by side after a manual install, SpecWithCode.app moves the
older copy to the Trash. The bundle id, signature, user data folder (`studio-v2` then) and Keychain
item do not depend on the file name, so settings, connections, encrypted secrets and macOS
permissions carry over. A Dock tile pinned to the old path has to be pinned again.

Rollback copies of the desktop app are APFS clones (zips on other volumes) under
`~/.specwithcode/backups/desktop.noindex`, made by `scripts/studio-fleet/desktop_backup.py`, each
under a name without `.app`. A loose `.app` copy would show up in Spotlight
as another SpecWithCode and could be launched by bundle id. See [releasing](./releasing.md).

## One name in user-facing text

Everything a person reads says SpecWithCode, including the parts that used to carry "Studio":
SpecWithCode Connect, the SpecWithCode home, SpecWithCode mods, SpecWithCode threads, and the MCP
tool descriptions and injected prompts agents read. "Studio" and "SpecWeave Studio" stay only in
the identities in the table above and in code identifiers, file paths, package names, MCP tool
names (`studio_thread_list`, the `studio-code` server), internal log lines and past changelog
entries. "Android Studio", "Mac Studio" and "Skill Studio" are other products.

## Default storage for new installations

All data lives under `~/.specwithcode`: the standalone profile, one folder per managed service identity (`~/.specwithcode/m4`), `backups/`, and `install/` (releases and the update agent, formerly `~/.local/share/specweave-studio`). Every component resolves it through `packages/shared/src/studioIdentity.ts` or `scripts/studio-fleet/studio_paths.py`. An explicit `STUDIO_HOME` still wins. Machines installed before 1.0.35 keep using `~/.specweave-studio` until `scripts/studio-fleet/migrate_home.py --detach` moves it: two same-volume renames, with `~/.specweave-studio` and `~/.local/share/specweave-studio` left as compatibility links so recorded paths keep working. The move stops and restarts the services (a few minutes), keeps launchd labels, the bundle ID and Keychain items, records each step in `~/.specwithcode-migration.json`, can be re-run after an interruption, and `--rollback` restores the old layout. It never runs automatically during an update.
