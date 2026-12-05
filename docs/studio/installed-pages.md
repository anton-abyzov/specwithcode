# Installed pages

A page from a chat can be installed as an app. It gets a launcher in the system's app folder and opens in its own window, with no chat around it.

## Where launchers go

| System                   | Launcher                                                                             | How it opens                                                                                |
| ------------------------ | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| macOS, packaged app      | `~/Applications/SpecWithCode Apps/<Name>.app`, built from Electron's app shim loader | The page runs as its own app: its own Dock icon, app switcher entry, menu bar and Command-Q |
| macOS, development build | the same folder, a shell script that opens `studio-dev://app/artifact-app/<id>`      | A window of SpecWithCode                                                                    |
| Windows                  | a Start menu shortcut                                                                | A window of SpecWithCode, grouped under the page's own taskbar id                           |
| Linux                    | a `.desktop` entry that runs `xdg-open studio://app/artifact-app/<id>`               | A window of SpecWithCode, shown in the dock under the page's own entry                      |

## Icons

Every installed page has an icon of its own. It shows in the Dock, Finder, Spotlight and the app switcher on macOS, in the Start menu, on the Desktop shortcut and on the taskbar on Windows, and in the dock and on the window on Linux.

The icon is made once, when the page is installed, from the version being installed.

- **A page can declare its icon.** Put this link in the page's `<head>`:

  ```html
  <link rel="apple-touch-icon" data-artifact-icon href="data:image/png;base64,…" />
  ```

  The image must be a square PNG of 16 to 1024 pixels and at most 256 KB, inlined as a data URL. The first such link in the head counts; one inside a comment, a script or another raw-text element does not. A link to an address, a relative path, another image type, or a wrong size declares nothing. Claude's artifacts use the same link, so a page made for them keeps its icon here.

  The page's file is read on the machine that installs it, so only a page published on that machine can declare its icon. A page installed from another machine's thread gets the letter icon.

- **Otherwise the icon is the name's first character**, uppercased, in white on a colour gradient. The colour comes from the page's machine, thread and title, so different pages get different colours and the same page keeps its colour when it is installed again.

The icon is drawn on a canvas in a blank, sandboxed page with no access to the network. On macOS 26 and later it is a full square that the system masks to its own shape; a smaller shape would sit inside a grey frame there. Older macOS gets the rounded square on the system's icon grid. Either way it is written into the launcher as `Contents/Resources/AppIcon.icns` before the bundle is signed. On Windows and Linux it is a rounded square, kept as `artifact-app-icons/<install id>.ico` or `.png` in the desktop state folder; the shortcut, the desktop entry and the page's window point at it. Uninstall removes it.

A later version of the page does not change the icon. When the icon cannot be drawn (no renderer, or no answer within 10 seconds), the page is installed with SpecWithCode's icon.

Pages installed before page icons existed get theirs at the next start, once. A marker in the same folder records that an install has had its icon made, also when drawing failed, so an install is never drawn again on every start. On macOS the launcher is rebuilt, signed and its hash recorded again, as for any upgrade (see [Upgrades](#upgrades)); a rebuild for another reason keeps the icon the bundle has. On Windows the shortcuts are written again, and an install whose shortcut Windows refused gets no marker, so it is tried again at the next start; on Linux the entry's `Icon=` line is written again. A launcher whose files were changed by hand is left alone, and so is an icon changed in Finder (Get Info), until the launcher has to be rebuilt, because SpecWithCode moved or its launcher changed: the rebuilt bundle is signed, and a Finder icon cannot be part of a signed bundle, so the icon file the bundle already had takes its place. An `AppIcon.icns` replaced inside the bundle cannot be told from an older SpecWithCode icon and is replaced once. Development builds, whose macOS launchers are scripts, are not given icons at start.

## Updated notice

When a page's window opens a version other than the one it showed last time, its header says "Updated" for four seconds, counted from when the new version's own page reports from the frame (the script SpecWithCode adds to every published page sends its size); an error response or a failed load never reports, so it neither shows the notice nor uses it up. A version that arrives while the notice shows starts its own four seconds. The window remembers the last version it showed in its own local storage, so the first version ever shown is never called an update.

## Installing the same page twice

Install as app on a page that is already installed (the same environment, thread and title) opens that app. No dialog is shown and nothing is written.

A page with the same title in another thread is checked before the usual "Install <Name> as an app?" question. Titles match as app names do: after sanitizing, ignoring case, spacing, punctuation and look-alike characters, so "Morning dashboard" and "MORNING DASHBOARD" match. Only recorded installs count, and only those whose launcher is still the one SpecWithCode wrote; an app of the same name that SpecWithCode did not install never counts. When one matches, a single dialog says "<Name> is already installed." and offers:

- **Open <Name>** (the default): opens the installed app; nothing new is written.
- **Install another copy:** installs a second app, named "<Name> 2", that follows this page. The install question is not asked again.
- **Cancel** (and Escape): nothing changes.

When several installs match, the most recently installed one is offered. The other thread's install is never changed or removed by this check.

## Uninstall

Uninstall is not a button in the page's window. It is in two quieter places:

- the window's **More** menu (the "…" button in its header), on every system: **Uninstall <Name>…**;
- on macOS, the page's own app menu: **Uninstall <Name>…**.

Both open the same confirm inside the page's window: "Uninstall <Name>?", with Cancel as the default. Confirming removes the launcher (to the Trash on macOS), forgets the install and closes the window; the page stays in its thread and can be installed again. The macOS menu item does not uninstall by itself: SpecWithCode focuses the page's window and asks it to show the confirm (`desktop:artifact-app-uninstall-request`), because a dialog from SpecWithCode, running in the background, could open behind the page. The page asks on `desktop:artifact-app-uninstall-ack` to show the confirm, and shows it only when the main process hands it over; a late answer is refused, so the page never opens a second confirm. If it does not answer within a second (it is still loading, crashed, or cannot show it), or it has no window, SpecWithCode opens the window if it can and shows the same question as a native sheet on it, with Cancel as the default.

## macOS: one app per page

The launcher's executable is a copy of `app_shim_loader` from SpecWithCode's Electron framework. Its `Info.plist` names the running SpecWithCode.app (`ElectronAppShimHostPath`), its bundle id, and the shim server's name (`<bundle id>.artifact-apps`).

When the page's app starts, the loader connects to SpecWithCode. If SpecWithCode is not running, the loader starts it first. SpecWithCode then creates the page's window inside the shim process, so macOS treats the page as an app of its own.

Every launcher is ad-hoc signed when it is written. Its code hash is kept in `artifact-app-shims.json` (mode 0600) in the desktop state folder, never in the install record the client sees. Any process of the same user can connect to the shim server, so SpecWithCode opens a window only when both of these hold:

- the shim's bundle path is the launcher of a recorded install, and the launcher on disk is exactly what SpecWithCode wrote;
- the running shim process meets the code requirement `cdhash H"<recorded hash>"`.

Anything else is turned away with `shim.quit()` and opens nothing. Checks wait until the main window exists, like every other launch.

When SpecWithCode itself starts a page's app (reopening it after a restart, or a second install of the same page), it first verifies the bundle against its signature with `codesign --verify --strict` and compares the hash with the recorded one. A bundle whose executable was changed is never started.

The checks defend against other processes connecting to the shim server or changing a launcher. They do not defend against a process that can rewrite SpecWithCode's own state folder: such a process can already change the install records, grants and settings kept there. A process that swaps a launcher in the moment between that check and Launch Services starting it gets only its own code started, which it could start itself; its window is still refused when it connects.

### What the page's app does

- **Menu bar:** the app menu is named after the page and has About, Show App in Finder, Uninstall <Name>… (which shows the confirm in the page's window, see [Uninstall](#uninstall)), Hide, Hide Others, Show All and Quit. Edit, View (Reload, zoom, full screen) and Window menus follow.
- **Command-Q** quits the page's app only. SpecWithCode keeps running.
- **Closing the window** quits the page's app, so no Dock icon is left with no window.
- **Clicking its Dock icon,** or opening it again, brings its window forward or reopens it.
- **Pages that were open come back** when SpecWithCode restarts. Their install ids are kept in `artifact-apps-reopen.json` and removed once read.

SpecWithCode itself opens normally when a page's app starts it.

### Upgrades

At start, SpecWithCode rebuilds every recorded install's launcher as a shim. That covers older script launchers, shims that point at a SpecWithCode.app path which is no longer the running one, and launchers that do not have their page's own icon yet (see [Icons](#icons)). A launcher that was changed by hand or is missing is left alone and logged. The new bundle is staged and signed, swapped in, and then its hash is recorded; the old one goes to the Trash. A failed swap or a failed record write puts the old launcher back. If SpecWithCode stops part way through, the next start puts a launcher left aside back in place, but only one that is exactly what the install's records describe, and rebuilds a new bundle that has no record yet rather than trusting it. Old copies an upgrade set aside are trashed on every start once the launcher is current, and first thing when the page is uninstalled; never through a linked folder. An empty launcher path beside a copy that an uninstall could not trash is left empty. A page's app that was already running the old bundle (it started SpecWithCode, for example after SpecWithCode was moved) is still accepted with the old hash until SpecWithCode quits.

If the shim server cannot start, new installs get script launchers that open windows of SpecWithCode.

If SpecWithCode was updated on disk while it was running, a page's app cannot load the new framework. SpecWithCode then shows "<Name> could not open because SpecWithCode was updated." once per page, and the fix is to quit and reopen SpecWithCode.

### Limits

- Electron's app shim API is experimental.
- In a shim window, SpecWithCode's own menu and its shortcuts do not apply; the page's menu does.
- A shim window has no parent or modal windows, no progress bar and no `flashFrame`.

## Other systems

Windows and Linux windows belong to SpecWithCode. On macOS, a window that is not in a shim (an old launcher, or a development build) catches Command-Q and closes only the page.

### Linux: the page's own dock entry

The entry is `~/.local/share/applications/specwithcode-app-<id>.desktop` (under `$XDG_DATA_HOME` when set). Its `Exec` line opens the launch URL with `xdg-open`, so it keeps working when the app moves, and the `studio` scheme handler (`DesktopLinuxUrlHandler.ts`, or the `.deb`'s own entry) passes it to the running SpecWithCode.

The page's window reports `specwithcode-app-<id>` as its Wayland app id and its X11 `WM_CLASS`, and the entry names the same value in `StartupWMClass`. GNOME, KDE and other docks match a window to the entry with that id, so the page shows as its own app with its own name and icon, as Chrome's installed web apps do. Electron takes both values from `CHROME_DESKTOP` while it constructs a window and has no per-window option, so `LinuxWindowIdentity.ts` points that variable at the page's entry for the one synchronous constructor call and puts SpecWithCode's own value back straight after.

The window takes the page's identity only while the entry is on disk. Without it, the dock would show an unknown app, so the window stays SpecWithCode's. Entries written before this change have no `StartupWMClass` line; they still match by file name, and uninstall still recognizes them, because the comparison leaves out the `Icon` and `StartupWMClass` lines.

## Pin a page to the side panel

A report page in a chat also has **Pin to side panel**, beside **Install as app**. A presentation (stage) page has none: in the thread it runs only after Play, and a pinned copy would have no such gate. It opens the page as a tab in the thread's right panel, titled with the page's title, so it stays in sight beside the chat while the chat scrolls.

- Pinning the same page again selects its existing tab; there is one tab per page.
- The tab's close button unpins it. A closed tab can be reopened like any other panel tab.
- The tab is saved with the panel's other tabs (`studio:right-panel-state:v2`), so it is still there after the app restarts. As with every panel, the panel itself comes back closed; opening it shows the tab.
- The tab draws the page with the transcript's own frame (`HtmlRenderDocument`): the same `sandbox="allow-scripts allow-forms"`, the same content policy from the server, and no sound or fullscreen. The frame's address is fixed to the page's attachment, so a pinned page cannot move to another version. Evidence links open only for a page pinned in its own thread, as in the transcript.
- Each time the tab opens it asks the server for a fresh link, because a cached link can outlive a deleted attachment. If the server answers that the attachment is gone, the tab says "This page is no longer available" and offers Close, instead of the server's raw "404 Not Found". Any other failure to load (no connection yet, no file access) shows "Unable to load" with Try again, so a good page is never offered for closing as missing.
- A tab holds only this thread's own page: an id of the form `<thread segment>-<uuid>-html`. Saved tabs and closed-tab history are checked on every load; a damaged or edited entry is dropped and its unknown fields are not kept.
- The tab scrolls the whole page: as in the focused reader, the frame takes the page's measured height.

Code: `apps/web/src/pinnedPages.ts` (the `page` surface, its validation when read back from storage), `apps/web/src/components/chat/PinnedPageTab.tsx` (the tab body), the button in `apps/web/src/components/chat/HtmlRenderFrame.tsx`. Headless check: start `node node_modules/vite-plus/bin/vp dev --config apps/web/tests/pinned-page/vite.config.ts`, then run `node apps/web/tests/pinned-page/shoot.mjs <new output folder>`.

## Code

- `apps/desktop/src/artifactApps/ArtifactAppLaunchers.ts`: launcher file generators.
- `apps/desktop/src/artifactApps/ArtifactAppIcons.ts`: the declared-icon reader, the colour and letter, the drawing script, and the icns and ico files.
- `apps/desktop/src/artifactApps/ArtifactAppIconFiles.ts`: drawing an install's icon, its files and its marker.
- `apps/web/src/components/artifactApps/artifactAppUpdated.ts`: the "Updated" notice's memory.
- `apps/desktop/src/artifactApps/ArtifactAppInstaller.ts`: install, the same-title check, ownership checks, signing, hash records, upgrade.
- `apps/desktop/src/artifactApps/ArtifactAppShims.ts`: shim server, verification, page menu (and its uninstall request to the window), reopen and update message.
- `apps/web/src/components/artifactApps/ArtifactAppView.tsx`: the page window's header.
- `apps/web/src/components/artifactApps/ArtifactAppUninstall.tsx`: the header's More menu, the Uninstall confirm and the app menu's uninstall request.
- `apps/desktop/src/artifactApps/ArtifactAppWindows.ts`: page windows, in a shim or not.
- `apps/desktop/src/electron/LinuxWindowIdentity.ts`: a Linux window's app id and `WM_CLASS`.
- `apps/desktop/src/artifactApps/ArtifactAppShimRecords.ts`: the private hash and reopen files.
