# Install SpecWithCode

Replace `<main-machine-environment-id>` with the environment ID from Settings > Machines on your main machine. This explicitly approves that machine to manage access here.

SpecWithCode runs coding agents on your computer and lets you control them from its
desktop or web app. Set up the machine where the agents will work first.

## Requirements

You need an installed, authenticated provider before starting a thread. You can
launch SpecWithCode and configure providers afterwards.

## Desktop app

Public desktop installers support macOS 13 or later on Apple silicon, Windows 10 and 11
on x64 and arm64, and Linux on x64 and arm64 with glibc 2.35 or newer (Ubuntu 22.04, Debian 12 or
later). Choose your platform below. There is no Intel Mac desktop build.
The desktop app starts the local service for you.

### macOS

Download [SpecWithCode-arm64.dmg](https://github.com/anton-abyzov/specwithcode/releases/latest/download/SpecWithCode-arm64.dmg),
the latest release, and drag SpecWithCode to Applications. It runs on Apple
silicon Macs with macOS 13 or later. Releases are signed with an Apple Developer ID and notarized,
so the app opens without a security override. The desktop app starts the local service for you.
There is no Intel Mac build.

Or get it from a terminal with one line:

```bash
curl -fsSL https://specwithcode.com/install.sh | bash
```

It downloads the same `SpecWithCode-arm64.dmg`, checks it against the release's `SHA256SUMS`, the
Apple Developer ID signature and notarization, and opens the app, which offers to install itself into
Applications. On a Mac that already has SpecWithCode it only opens it. Add `-s -- --dry-run` after
`bash` to see what it would do. On Linux the same line runs the [command-line installer](#command-line)
below, which sets up the server and not the desktop app.

With [Homebrew](https://brew.sh):

```bash
brew install --cask anton-abyzov/tap/specwithcode
```

The cask in [anton-abyzov/homebrew-tap](https://github.com/anton-abyzov/homebrew-tap) installs the same
signed DMG, checked against the SHA-256 published with the release, and follows the latest Stable
release within about an hour. The app updates itself after that, so `brew upgrade` leaves it alone
unless you pass `--greedy`. Remove it with `brew uninstall --cask specwithcode`.

### Windows

Download [SpecWithCode-x64.exe](https://github.com/anton-abyzov/specwithcode/releases/latest/download/SpecWithCode-x64.exe)
(or [SpecWithCode-arm64.exe](https://github.com/anton-abyzov/specwithcode/releases/latest/download/SpecWithCode-arm64.exe)
for Windows on Arm), the latest release, and run it. Older releases have only the versioned
`SpecWithCode-<version>-x64.exe` on the [releases page](https://github.com/anton-abyzov/specwithcode/releases). It
installs for your user only, so it needs no administrator, into
`%LOCALAPPDATA%\Programs\studio`, and adds Start menu and desktop shortcuts. It runs on
64-bit Windows 10 and 11. For a silent install, run it with `/S`.
Until the 1.1 release train, a new release gets its Windows and Linux files about twenty minutes after
the Mac ones; if a link answers 404 in that window, take the file from the previous release on the
[releases page](https://github.com/anton-abyzov/specwithcode/releases).

Releases are signed by **EasyChamp, Inc.** with Azure Trusted Signing: the installer's
**Properties** > **Digital Signatures** tab names the publisher, and later updates must carry the
same one. To check a download, see [Verify a download](#verify-a-download).

### Linux

Download one of these from the latest release (x64 or arm64, glibc 2.35 or newer). Each link
always fetches the newest one; the [releases page](https://github.com/anton-abyzov/specwithcode/releases)
also has them under their versioned names (`Persi-<version>-amd64.deb`; `SpecWithCode-<version>-amd64.deb` before the rename).

- [SpecWithCode-amd64.deb](https://github.com/anton-abyzov/specwithcode/releases/latest/download/SpecWithCode-amd64.deb)
  (or [SpecWithCode-arm64.deb](https://github.com/anton-abyzov/specwithcode/releases/latest/download/SpecWithCode-arm64.deb))
  for Debian and Ubuntu: `sudo apt install ./SpecWithCode-amd64.deb`. The app goes to
  `/opt/SpecWithCode` with a menu entry; the package is named `studio`, so remove it with
  `sudo apt remove studio`.
- [SpecWithCode-x86_64.AppImage](https://github.com/anton-abyzov/specwithcode/releases/latest/download/SpecWithCode-x86_64.AppImage)
  (or [SpecWithCode-arm64.AppImage](https://github.com/anton-abyzov/specwithcode/releases/latest/download/SpecWithCode-arm64.AppImage))
  for other distributions: `chmod +x` it and run it. AppImages need FUSE 2 (`libfuse2`, or
  `libfuse2t64` on Ubuntu 24.04).

The glibc 2.35 floor applies to releases built after 1.0.132. Releases up to and including 1.0.132
were built on Ubuntu 24.04 and need glibc 2.39 (Ubuntu 24.04, Debian 13 or later). Even on newer
releases, two parts that come prebuilt from third-party packages need glibc 2.39 and do not load on
Ubuntu 22.04 or Debian 12: the accessibility tree behind snap-shots, and, on arm64, the Cursor
provider's sandbox. Ubuntu 24.04 and Debian 13 have neither limit.

### Verify a download

Every release lists the SHA-256 of each download in its notes, in `SHA256SUMS` (macOS app, CLI)
and in `SHA256SUMS-windows-linux` (Windows and Linux apps). While the repository is public, every
file also has a build provenance attestation that ties it to the GitHub Actions run that built it.

macOS: the app is signed with an Apple Developer ID and notarized.

```sh
spctl -a -vv /Applications/Persi.app   # source=Notarized Developer ID
shasum -a 256 SpecWithCode-arm64.dmg          # compare with SHA256SUMS
```

Newer releases also carry a detached signature of `SHA256SUMS`, `SHA256SUMS.asc`, made with the same
release key as the Linux files below: `gpg --verify SHA256SUMS.asc SHA256SUMS`.

Windows (PowerShell): the status must be `Valid` and the signer `EasyChamp, Inc.`.

```powershell
Get-AuthenticodeSignature .\SpecWithCode-x64.exe | Format-List Status, SignerCertificate
Get-FileHash .\SpecWithCode-x64.exe   # compare with SHA256SUMS-windows-linux
```

Linux: each AppImage and `.deb`, and `SHA256SUMS-windows-linux`, has a detached GPG signature
(`.asc`) beside it. Download `specwithcode-release-key.asc` from the same release, check its
fingerprint is `B10C BBD0 F489 3ACD 3FF6  F256 563A 3A09 8EE4 C0D7`, then:

```sh
gpg --import specwithcode-release-key.asc
gpg --verify Persi-<version>-amd64.deb.asc Persi-<version>-amd64.deb
gpg --verify SHA256SUMS-windows-linux.asc SHA256SUMS-windows-linux
sha256sum --check --ignore-missing SHA256SUMS-windows-linux
```

Any platform, with the [GitHub CLI](https://cli.github.com):

```sh
gh attestation verify Persi-<version>-amd64.deb --repo anton-abyzov/specwithcode
```

### What differs on Windows and Linux

Threads, the project coordinator, providers, pairing other devices, adding machines, the
terminal and source control work as on macOS. These do not:

- [Computer use](./computer-use.md) controls a Mac's screen and is macOS only. Windows and Linux
  apps say so instead of offering it.
- Updates: the Windows app, the AppImage and the `.deb` install update themselves from the
  release, as on macOS. The `.deb` updates without a password in your desktop session: it checks
  the release's signature and installs only a newer `studio` package. The first update onto a
  release that has this asks for your password one last time. A background service installed
  from the command line on Linux is updated with `specwithcode update`, not from the app.
- The background service is a scheduled task for your user on Windows and a systemd user service
  on Linux ([Running in the background](./background-service.md)). The tray keeps it running when
  you close the window.
- Windows installs the command line with its own PowerShell one-liner:
  `irm https://github.com/anton-abyzov/specwithcode/releases/latest/download/install.ps1 | iex`.
  It installs the CLI only, not the service; see [Command line](#command-line).

To use this computer as a worker for a main machine you already have, see
[Add a machine](./add-a-machine.md). From 1.0.44 the first screen offers **Join my existing
machines**; on 1.0.43, [one Terminal command](./add-a-machine.md#desktop-app-1043) makes the line.

## Command line

On an Apple silicon Mac, or on Linux (x64 or arm64, with glibc and systemd), install SpecWithCode
and start it as a [background service](./background-service.md) with one line:

```bash
curl -fsSL https://github.com/anton-abyzov/specwithcode/releases/latest/download/install.sh | bash
```

It downloads the server archive and `SHA256SUMS` from the latest release, checks the archive,
and unpacks it under `~/.specwithcode/runtime`. The archive needs Node.js 22, so a private copy
of Node.js 22.20.0 from nodejs.org, checked against a pinned SHA-256, goes beside it; pass
`--node /path/to/node` to use your own Node.js 22.20 or later 22.x instead. It puts `specwithcode`
in `~/.local/bin` and tells you if that folder is not on your `PATH`. Your projects, threads and
settings are not touched, and it leaves a Mac alone that already runs the desktop app or a managed
service. Run the same line again to move to a newer release. Add `-s -- --dry-run` after `bash`
to see what it would do, or `-s -- --no-service` to skip the service. Releases up to 1.0.43 do not
carry `install.sh`; for those use [npm](#npm) or the desktop app.

An interrupted download is resumed once from where it stopped, and the archive is checked against
`SHA256SUMS` afterwards. If the installer fails, it prints a "Report this failure" link that opens a
new GitHub issue with the error filled in; nothing is sent unless you submit it.

On Windows, install the command line in PowerShell:

```powershell
irm https://github.com/anton-abyzov/specwithcode/releases/latest/download/install.ps1 | iex
```

It reads the newest stable release, checks the archive against `SHA256SUMS-windows-linux` and puts
`specweave-studio` in `~\.local\bin`. Set `STUDIO_VERSION` for an exact version. It does not install the
background service.

### Join your existing machines from the terminal

To let your main machine start work on this one, run the installer with `--join` (1.0.44 and
later). To only reach this machine from your other devices, run `specwithcode connect` instead;
see [Remote access](./remote-access.md#specwithcode-connect).

```bash
curl -fsSL https://github.com/anton-abyzov/specwithcode/releases/latest/download/install.sh | bash -s -- --join --coordinator '<main-machine-environment-id>'
```

1. It sets up [Tailscale](https://tailscale.com/download) first, the route this installer uses.
   (SpecWithCode Connect alone is also enough; see [Add a machine](./add-a-machine.md) for
   joining without Tailscale.) If Tailscale is missing, it asks
   to install it (Tailscale's signed package on macOS, Tailscale's own installer on Linux; both
   ask for your password). If Tailscale is signed out, it opens the sign-in page in your
   browser and waits. Sign in with the account your main machine uses. Add `--yes` to install
   Tailscale without the question.
2. It installs and starts SpecWithCode as above, then runs `specwithcode fleet invite --coordinator '<main-machine-environment-id>'`, which
   publishes this machine on its Tailscale name and prints one line starting with `swc-machine-`.
   On a machine that already runs SpecWithCode, it only prints that line. Treat it like a password.
3. On your main machine, run the `specwithcode fleet add <line>` it shows, or paste the line into
   **Settings > Machines > Add a machine**.

Later you can print a new line with `specwithcode fleet invite --coordinator '<main-machine-environment-id>'` on its own. Every other way to
join, including over SpecWithCode Connect, the optional Tailscale settings and troubleshooting are in
[Add a machine](./add-a-machine.md).

### npm

With Node.js 22.16 or later (23.11+ or 24.10+) on macOS or Linux, install the server and its command from npm:

```bash
npm i -g specwithcode
```

Then start it with `specwithcode serve`, or make a line for your main machine with
`specwithcode fleet invite --coordinator '<main-machine-environment-id>'` ([Add a machine](./add-a-machine.md#with-npm)). On a Mac that already
runs the desktop app, do not start a second server: run only `specwithcode fleet invite --coordinator '<main-machine-environment-id>'`, which
uses the server the app is running. To keep an npm install running after you close
Terminal or restart, run `specwithcode service install` (1.0.46 and later): the service pins a
copy of the installed package under `~/.specwithcode/runtime/versions/<version>` and runs it with
the Node.js that ran the install.

Once `specwithcode` is on your `PATH` (from the installer, npm, built from source, or the desktop
app's **Settings > Machines > Command line > Install command-line tool**; see
[The command line](./command-line.md)), these commands cover the basics.
The same tool is also installed under its original name, `specweave-studio`, so older scripts keep working.

| Task                                                      | Command                                                             |
| --------------------------------------------------------- | ------------------------------------------------------------------- |
| Start the server and open the web app                     | `specwithcode`                                                      |
| Start the server without a browser                        | `specwithcode serve`                                                |
| Keep it running in the background (macOS, Windows, Linux) | `specwithcode service install` ([details](./background-service.md)) |
| Move to a newer release                                   | Run the installer again, or see [Updating](./updating.md)           |
| Remove it again                                           | `specwithcode uninstall`                                            |

Run `specwithcode help` or `specwithcode --help` for the full reference. To start in a new working
directory, use an explicit path such as `specwithcode ./my-project`. A bare directory name
is accepted only if it already exists.

If SpecWithCode already runs on this machine (the desktop app, the service or another terminal),
`specwithcode` and `specwithcode start` open that server in your browser rather than starting a
second one; with `--no-browser` they print where it runs. Versions 1.0.43 and 1.0.44 instead stop
with "A SpecWithCode server is already running for …": open the app or run `specwithcode pair`. Use a
different `--base-dir` for an independent server.

The npm package is `specwithcode`; there is no `specweave-studio` package on npm.

### Build from source

Build the server with Node.js 22.20 or a later 22.x
release and pnpm 11.10.0. `package.json` pins both, and Corepack runs that pnpm. The
[AGENTS.md](../../AGENTS.md#commands) lists the build commands:

```bash
git clone https://github.com/anton-abyzov/specwithcode
cd specwithcode
corepack pnpm install --frozen-lockfile
(cd apps/web && node ../../node_modules/vite-plus/bin/vp build)
node apps/server/scripts/cli.ts build
node apps/server/dist/bin.mjs
```

The background service does not apply to a server run this way; update it with
`git pull` and a rebuild.

There is no `specwithcode` executable for Intel Macs, so building from source is the only
way to run a server there.

## Linux server

Releases ship a server archive for Linux x64 and arm64 (`studio-<version>-linux-<arch>-<commit>.tar.gz`).
It runs on Node.js 22.20 or later 22.x and needs no compiler. For a server-only install,
control it from the desktop app on another computer, the web app or a phone. [Linux worker](./linux-worker.md)
walks through install, the user service and pairing it with your main computer as a fleet worker.
To only reach it from your other devices, [SpecWithCode Connect](./remote-access.md#specwithcode-connect)
needs no Tailscale.

## Windows Subsystem for Linux

In the Windows desktop app, choose a WSL distro in **Settings → Machines** to run agents and projects
there. Install the provider CLIs inside that distro. SpecWithCode installs its own
server runtime there automatically; the first launch after an app update can
take longer.

## Open a project from a terminal

With the desktop app already running on the same machine:

```bash
specwithcode app
```

This opens a new thread for the current directory, adding the project if needed.
Pass a path, such as `specwithcode app ../my-project`, to open another directory. It requires
the desktop app, so a standalone server or an SSH session is not enough. If the
command cannot reach the app, start or update the desktop app and try again.

## Phone app

SpecWithCode has a phone app for iPhone and Android. Open
[specwithcode.com/get](https://specwithcode.com/get) on the phone: it opens the App Store on
an iPhone and Google Play on an Android phone. You can also search the store for
"SpecWithCode".

To reach a computer from the phone:

1. On the computer, sign in to SpecWithCode Connect. First-run setup in the desktop app offers this on
   its first screen, and **Settings → Machines → Your phone** shows it later. Signing in links that
   computer to your account.
2. Get the app on the phone. **Your phone** on the Machines page shows a code to scan that
   leads to the right store.
3. Sign in on the phone with the same account. The computer shows up there by itself, and the
   phone shows up on the Machines page. There is nothing to scan or type.

If you cannot use SpecWithCode Connect, pair over your own network instead: see
[remote access](./remote-access.md). The phone's browser also works, through the same page.

If the app crashes during launch, open Settings → Diagnostics on the next launch that
succeeds. It lists startup crashes from the last 7 days with the error and component stack.
Copy the report and paste it into a GitHub issue. Error messages can quote values from the
app, so read it over before sharing.

## Providers

Open **Settings → Providers** in the web or desktop app, select the environment,
and enable the provider you want. Installation, login, and configuration belong
to that environment's machine, even when you connect from a phone or another
computer.

| Provider    | Install and authenticate                                                                                                                                                                                       |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Codex       | [Connect with ChatGPT](./providers-codex.md#connect-with-chatgpt), or install [Codex CLI](https://developers.openai.com/codex/cli) and run `codex login`.                                                      |
| Claude      | Install [Claude Code](https://claude.com/product/claude-code), then run `claude auth login`.                                                                                                                   |
| Grok Build  | Install [Grok Build CLI](https://x.ai/cli), then run `grok login`. With a Cursor account instead: sign in from **Settings → Providers → Grok Build (Cursor account)**, or set `CURSOR_API_KEY`; no CLI needed. |
| OpenCode    | Install [OpenCode](https://opencode.ai), then run `opencode auth login`.                                                                                                                                       |
| Antigravity | Install and sign in with Google from SpecWithCode's provider settings.                                                                                                                                         |
| Pi          | Install [Pi](https://pi.dev), then run `pi` once to finish its login or API-key setup.                                                                                                                         |

### Signing in to an agent on macOS, Windows and Linux

An agent signs in on the machine that runs it, as the user that runs SpecWithCode there. A
sign-in on another computer, or on your phone, does not carry over.

- **Claude.** SpecWithCode uses the Claude Code command line, not the Claude desktop app.
  Being signed in to the Claude desktop app is a separate sign-in and is not enough. Choose
  **Sign in with Claude** in first-run setup or in Settings > Providers: the app runs Claude
  Code's own sign-in and opens its page in your browser, with no terminal. **Show command**
  gives `claude auth login` for those who prefer a terminal.
- **Codex.** If the Codex CLI on the machine is already signed in, SpecWithCode uses that
  sign-in and asks for nothing. Otherwise **Sign in with ChatGPT** in first-run setup
  (**Continue with ChatGPT** in Settings) opens the sign-in page in your browser and returns
  to the app by itself in the desktop app.
- **Other agents.** First-run setup lists every agent it finds on the machine. **Sign in**
  starts that agent's own sign-in: a browser page, a code, or its command running in a panel
  under the list. Agents that are not installed are named in one line.
- **macOS.** Sign-ins are kept per user account. An agent installed with a version manager
  may not be on the app's `PATH`; set its **Binary path** in provider settings.
- **Windows.** A sign-in inside WSL, or under another Windows user, does not count for an
  app that runs on Windows itself. Sign in from a Windows terminal as the same user.
- **Linux.** Sign in as the user that runs SpecWithCode on that machine.

Provider CLIs must be on the server's `PATH`. If SpecWithCode cannot find one, set its
**Binary path** in provider settings, especially when using a version manager.

A CLI you install after the app started is picked up by itself within a few seconds while
the app window is in front, with no restart. For a provider that is not installed,
**Settings → Providers** shows its install command with **Copy** and **Run in terminal**,
which runs it on that provider's machine. **Check again** also reads your login shell's
`PATH` again, for an installer that added a new folder to it.

Grok Build with a Cursor account runs through the Cursor SDK as a local agent, so it needs no CLI. Install the
[Cursor CLI](https://cursor.com/cli) and run `agent login` with the same account only if you
want Cursor history and limits on **Usage**. Codex connected through ChatGPT and Antigravity can use their
managed runtimes without a `PATH` entry.

SpecWithCode warns when a provider version has known compatibility problems with your
release. Check **Settings → Providers** on that environment for the recommended
version or range. When its package manager supports installing a specific version,
you can install the recommendation there. Otherwise use the provider's installer
on the environment's machine. An unlisted version is unverified.

When a provider CLI is behind its latest release, its provider card shows the
available version. **Update now** runs the installer that owns the CLI
(Homebrew, or a global npm, pnpm, Yarn, Bun, Volta, or Vite+ install), or the
CLI's own update command when SpecWithCode cannot tell. Update a CLI installed with
mise through mise. Cursor and Antigravity update with SpecWithCode. Homebrew installs
compare against the version Homebrew offers, which can trail the npm release by
a few hours.

Add another provider instance for a separate account or configuration. Each
instance can have its own environment variables, such as API keys or a custom
base URL. Mark secret values as sensitive; after saving, SpecWithCode does not display
their original values.

For provider-specific setup and accounts, see [Codex](./providers-codex.md),
[Claude](./providers-claude.md), [OpenCode](./providers-opencode.md),
[Antigravity](./providers-antigravity.md), and [Pi](./providers-pi.md).

## Next steps

- [Working with threads](./thread-sidebar.md): start tasks and organize parallel work.
- [Permission modes](./permission-modes.md): choose when agents ask before acting.
- [Remote access](./remote-access.md): connect from another device.
- [Add a machine](./add-a-machine.md): let your main machine start work on your other computers.
- [Linux worker](./linux-worker.md): run workers on a Linux machine or VPS.
- [Running in the background](./background-service.md): keep a Windows, Linux or macOS host available.
- [Updating SpecWithCode](./updating.md): update the app and connected servers.
