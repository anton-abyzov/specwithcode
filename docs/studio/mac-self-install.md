# Installing from the disk image on macOS

When someone opens Persi straight from the downloaded disk image, or macOS runs it from an
App Translocation copy, the app shows one native "Install Persi" alert before it starts
anything else: before the backend, the bundle rename and the update check. Code:
`apps/desktop/src/install/macSelfInstall.ts`, strings in nine languages in
`apps/desktop/src/install/macSelfInstallCopy.ts`, called from `apps/desktop/src/app/DesktopApp.ts`
right after Electron is ready.

## What each answer does

- **Install** copies the running bundle to `<Applications>/.SpecWithCode.app-<version>-install`
  without the disk image's quarantine flag, checks it with `codesign --verify --deep --strict` and
  compares its bundle id and version with the running app. Only then does it rename an installed
  copy to `SpecWithCode.app.install-old`, rename the new one in and move the old one to the Trash,
  the order of "Swapping the desktop app" in `docs/studio/releasing.md`. A failed copy or check
  leaves Applications as it was and the app keeps running from the disk image.
- **Not now** starts the app as before. Updates stay off while it runs from the disk image
  (`apps/desktop/src/updates/macSwapInstall.ts`, `assertReplaceable`). The alert comes back on the
  next launch from the disk image.

Before relaunching, the step unregisters the disk-image path from Launch Services, registers the
installed app, and rewrites any `~/Library/LaunchAgents/com.specweave.studio*.plist` that names the
old path. A job whose program ran from the disk image is reloaded; one that only had it in `PATH`
picks the change up on its next load. A detached script then waits for the app to exit, opens the
installed copy with `open -n` and runs `hdiutil detach` on the disk image, only when `hdiutil info`
lists that volume as a disk image.

## Copies already installed

Copies named `SpecWithCode.app` or an earlier name from `LEGACY_BUNDLE_SUCCESSORS`, in
`/Applications` and `~/Applications`, are checked by bundle id, version and whether they run:

| Found                           | The alert offers                                            |
| ------------------------------- | ----------------------------------------------------------- |
| Nothing                         | Install                                                     |
| Older, not running              | Install, replacing it; earlier-named copies go to the Trash |
| Same or newer, not running      | Open it                                                     |
| Same or newer, running          | Switch to it                                                |
| Older, running                  | Quit it first, then Install checks again                    |
| Another app under the same name | Nothing; asks to move that app away                         |

## Without administrator rights

When `/Applications` is not writable, the app installs into `~/Applications` for that user only
and says so. An older copy in `/Applications` that this user cannot remove stays where it is.

## Why not `app.moveToApplicationsFolder()`

In Electron 44 (`shell/browser/ui/cocoa/electron_bundle_mover.mm`) it moves the installed app to
the Trash before copying the new one, always targets `/Applications` and asks for an administrator
password instead of using `~/Applications`, quits before the app can re-register anything, and does
not know the earlier bundle names. The pinned Electron 44.10.1 does include the fix for its
AppleScript injection (CVE-2026-34779, GHSA-5rqw-r77c-jp79, fixed in 38.8.6, 39.8.1, 40.8.0 and
41.0.0-beta.8 by electron/electron#50044), but the app does not call it. It does call
`app.isInApplicationsFolder()`.

## Turning it off

`STUDIO_SELF_INSTALL=off` skips the step, for automation that runs the app from a disk image.

## One Persi in the Dock

An installed Mac app takes Electron's single-instance lock for its profile folder
(`apps/desktop/src/app/macInstanceLock.ts`). macOS keeps one copy running only for opens from
Finder or the Dock at the same path. `open -n` (the install and rename relaunch scripts), a copy at
another path, or a Dock tile whose bundle moved would otherwise start a second Persi with its own
Dock icon. With the lock, the second launch quits and the running Persi comes forward. A
disk-image copy takes the lock after the install dialogs above, so "Switch to it" and "Open it"
still show. The profile folder lives under the user's `HOME` (`~/Library/Application Support`), so
a Persi started with another `HOME` still runs side by side; another Persi home folder under the
same `HOME` shares the profile and hands over to the running Persi.

Persi never edits the Dock's preferences to remove a tile. A tile left from an earlier copy, such as
the disk-image copy in the recent-apps part of the Dock, stays until the user removes it. Safe
steps for a user who sees two Persi icons:

1. With Persi open, find the live icon: it has the running dot, and its right-click menu lists
   Persi's windows and Quit.
2. Right-click the other icon, and only that one, then choose Options > Remove from Dock. If that
   was the pinned Persi, right-click the live icon and choose Options > Keep in Dock.
3. Or, without removing anything: quit Persi, then log out and back in. The Dock reloads and a tile
   for a deleted copy usually points back to the installed app.
4. A tile that opens "Install Persi" or "Persi is already open" is the disk-image copy: choose
   "Switch to it", eject the Persi disk image in Finder, then remove that tile as in step 2.
5. Do not delete `~/Library/Preferences/com.apple.dock.plist` or run `defaults delete
   com.apple.dock`: both remove every pinned app.

To tell the two cases apart without changing anything, `lsappinfo list | grep -B1 -A6
com.specweave.studio` shows one entry for one running Persi (the other icon is a stale tile) and two
for two running copies.
