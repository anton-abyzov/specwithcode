<p align="center">
  <img src="assets/prod/black-macos-1024.png" width="88" height="88" alt="SpecWithCode app icon" />
</p>

<h1 align="center">SpecWithCode</h1>

<p align="center"><b>Your subscriptions. Your machines. One coordinator.</b><br/>Claude Code, Codex, GitHub Copilot and your other coding agents in one desktop app, on your own accounts.</p>

<p align="center">
  <a href="https://specwithcode.com/?utm_source=github&utm_medium=readme&utm_campaign=stars-nov26">Website</a> ·
  <a href="#install">Install</a> ·
  <a href="docs/README.md">Docs</a> ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/readme/hero-dark.webp" />
    <img src="assets/readme/hero-light.webp" width="760" alt="Animated diagram in two scenes. First, plans you pay for: you give the coordinator one goal, it writes a plan of four tasks and starts threads on Claude Code on a Mac, Codex on a Windows PC and GitHub Copilot on a Linux server. When the Claude plan reaches 99% used, the next task, Refunds, goes to Copilot, which has room. Second, with free plans in the mix: Claude Code on your Claude plan works on the Mac, a Windows PC on DeepSeek with your API key and a Linux server on Copilot Free join, and when Claude Code reaches 99%, Codex on a free ChatGPT account picks up the same thread with its recent history. One task ends waiting for you because two tests fail." />
  </picture>
  <br/><sub>Illustration of the flow, 25 s loop. A thread moves on only to a provider you are signed in to that has room, under the project's rule and in the order you set.</sub>
</p>

<p align="center">
  <a href="https://github.com/anton-abyzov/specwithcode/releases/latest/download/SpecWithCode-arm64.dmg"><img alt="Download for macOS" src="https://img.shields.io/badge/Download-macOS-6D4FB5?logo=apple&logoColor=white&style=for-the-badge" /></a>
  <a href="https://github.com/anton-abyzov/specwithcode/releases/latest"><img alt="Download for Windows" src="https://img.shields.io/badge/Download-Windows-6D4FB5?logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI%2BPHBhdGggZmlsbD0iI2ZmZiIgZD0iTTAgMGgxMS40djExLjRIMHpNMTIuNiAwSDI0djExLjRIMTIuNnpNMCAxMi42aDExLjRWMjRIMHpNMTIuNiAxMi42SDI0VjI0SDEyLjZ6Ii8%2BPC9zdmc%2B&style=for-the-badge" /></a>
  <a href="https://github.com/anton-abyzov/specwithcode/releases/latest"><img alt="Download for Linux" src="https://img.shields.io/badge/Download-Linux-6D4FB5?logo=linux&logoColor=white&style=for-the-badge" /></a>
  <br/>
  <a href="https://apps.apple.com/app/specwithcode/id6824245458"><img alt="SpecWithCode on the App Store" src="https://img.shields.io/badge/iPhone-App_Store-6D4FB5?logo=appstore&logoColor=white&style=for-the-badge" /></a>
  <a href="https://play.google.com/store/apps/details?id=com.specwithcode.android"><img alt="SpecWithCode on Google Play" src="https://img.shields.io/badge/Android-Google_Play-6D4FB5?logo=googleplay&logoColor=white&style=for-the-badge" /></a>
</p>

<p align="center">
  <a href="https://github.com/anton-abyzov/specwithcode"><img alt="GitHub stars" src="https://img.shields.io/github/stars/anton-abyzov/specwithcode?style=social" /></a>
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-blue" /></a>
  <a href="https://github.com/anton-abyzov/specwithcode/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/anton-abyzov/specwithcode" /></a>
</p>

## Get more out of the plans you already pay for

One coordinator takes your goal and starts Claude Code and Codex threads across the machines you join. When a plan nears its limit, the project's rule decides: the thread moves on to another provider you are signed in to that still has room, in the order you set, or it offers the switch, or it waits for the reset.

- **Your subscriptions.** Sign in with the Claude, ChatGPT and GitHub Copilot plans you have, or use your own API keys. SpecWithCode sells no model access and adds no markup.
- **One coordinator.** Give it a goal. It plans the work, starts the threads and reports back, so you review pull requests instead of chat logs.
- **Your machines.** A Mac, a Windows PC or a Linux server you own can join and take threads. The work runs where your code and sign-ins already are.

Free and open source under MIT. If it saves you time, a ⭐ helps other developers find it.

## What you get

The four drawings illustrate real screens in the app. [The real app](#the-real-app) is below them.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/feature-coordinator-dark.webp" />
  <img align="right" width="460" src="assets/readme/feature-coordinator-light.webp" alt="Illustration. On the left, the same project context pasted into six chats. On the right, a project keeps its goal, instructions and memory once, and the coordinator runs three threads on Claude Code, Codex and GitHub Copilot: one resolved, one working, one that needs you." />
</picture>

### Threads that already know the project

A project keeps its goal, instructions and memory in one place. The coordinator splits a goal into threads, each on its own provider and model, and every thread starts with that context. Turn on **Use worktrees** and each thread also gets its own git worktree. You paste nothing.

[How projects work](docs/studio/project-orchestration.md)

<br clear="both" />

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/feature-limits-dark.webp" />
  <img align="left" width="460" src="assets/readme/feature-limits-light.webp" alt="Illustration of Usage, Limits. Claude Max is at 99% used, ChatGPT Pro at 58% and Claude Pro at 23%. A note says Claude Max is at 99% and this thread continued on Codex. Under When a provider runs out, Switch automatically is selected; the other choices are Offer the fallback and Wait for the reset." />
</picture>

### Keep working when a plan hits its limit

Usage › Limits shows the usage and reset times your providers report. For each project you choose what happens near a limit: switch to another provider you are signed in to that has room, offer the switch, or wait for the reset. The default threshold is 99% used, and by default a thread waits instead when every full limit resets within 30 minutes. When it switches, the thread continues with its recent conversation.

[When a provider runs out](docs/user/usage.md#when-a-provider-runs-out) · [Watch a real run, 15 s](assets/readme/demo.gif)

<br clear="both" />

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/feature-machines-dark.webp" />
  <img align="right" width="460" src="assets/readme/feature-machines-light.webp" alt="Illustration. Machines for workers, in order: Linux server, then Windows PC. A Mac with full access runs the coordinator, the Linux server is offline and skipped, and the Windows PC, supervised, takes the Email templates thread." />
</picture>

### Every machine you own, on the same job

Add a spare laptop, a Windows PC or a Linux server. The coordinator places threads on them in the order you set, and each machine sets what other machines may run on it. Follow threads and answer approvals from the iPhone and Android apps.

[Add a machine](docs/user/add-a-machine.md) · [Your own VPS](docs/user/linux-worker.md)

<br clear="both" />

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/feature-agents-dark.webp" />
  <img align="left" width="460" src="assets/readme/feature-agents-light.webp" alt="Illustration of one thread, Fix checkout rounding, with the model picker open: Claude Code, Codex, GitHub Copilot and Gemini CLI. Codex is selected and a note says Continued on Codex with the recent conversation." />
</picture>

### Every agent in one window

Claude Code, Codex, GitHub Copilot, Cursor, Gemini CLI and more run side by side, each with its own sign-in, tools and approvals. Pick another model you are signed in to in the middle of a thread, and it continues with the recent conversation.

[Harnesses and models](docs/providers/harnesses.md) · [Provider setup](docs/studio/copilot-and-grok.md)

<br clear="both" />

**Also in the app:** the plan and the proof saved in your repository as [SpecWeave](https://github.com/anton-abyzov/specweave) files any agent can continue from · Percy, a personal assistant with routines and optional read-only Gmail, Calendar and Drive · a Designs canvas per project · skills managed per agent · a Telegram channel to the coordinator through your own bot.

## The real app

<p align="center">
  <img src="assets/readme/app-window.webp" width="800" alt="The real SpecWithCode desktop app: a project's coordinator conversation in the middle, its worker threads on Claude Code and Codex on the right." />
  <br/><sub>Real app, demonstration project. The drawings above illustrate the same screens. <a href="assets/readme/demo.gif">Real run of a limit switch</a> · <a href="https://specwithcode.com/?utm_source=github&utm_medium=readme&utm_campaign=stars-nov26">longer demo on the site</a></sub>
</p>

## Install

1. **Download** [SpecWithCode-arm64.dmg](https://github.com/anton-abyzov/specwithcode/releases/latest/download/SpecWithCode-arm64.dmg) for an Apple silicon Mac (macOS 13 or later), or take the Windows or Linux installer from the [latest release](https://github.com/anton-abyzov/specwithcode/releases/latest).
2. **Install and sign in to at least one coding agent**, for example Claude Code or Codex, then open the app. You also need git; on a Mac it comes with the Xcode Command Line Tools. No SpecWithCode account is needed on one machine.
3. **Start small:** open a project folder, pick a provider and a model, and ask for one change you can review.

<details>
<summary>Platform notes, the one-command server install and updates</summary>

- The Mac app is signed with an Apple Developer ID and notarized. Intel Macs are not supported.
- Installers for Windows 10 and 11 (x64 and arm64) and Linux (x64 and arm64, AppImage and .deb) join each release after the Mac app. The Windows installers are signed by EasyChamp, Inc.; the Linux files carry detached GPG signatures. See [Verify a download](docs/user/install.md#verify-a-download).
- Server only, on an Apple silicon Mac or Linux (x64 or arm64, glibc and systemd): this installs the local server and its background service, not the desktop app. [Read what the installer does](docs/user/install.md#command-line) first.

  ```sh
  curl -fsSL https://github.com/anton-abyzov/specwithcode/releases/latest/download/install.sh | bash
  ```

- The app updates itself from this repository's releases. Turn that off in **Settings → About** or set `SPECWITHCODE_DISABLE_AUTO_UPDATE=true`.

</details>

More: [install](docs/user/install.md) · [first run](docs/user/welcome-wizard.md) · [using the app](docs/user/using-the-app.md) · [providers](docs/user/providers-claude.md) · [remote access](docs/user/remote-access.md) · [outside agents over MCP](docs/user/outside-agents.md) · [updating](docs/user/updating.md)

## Compared with what you use today

|                                                       | One agent's own app | tmux and worktrees by hand | Cloud agents      | **SpecWithCode**                                         |
| ----------------------------------------------------- | ------------------- | -------------------------- | ----------------- | -------------------------------------------------------- |
| Claude Code, Codex, Copilot and more in one window    | One vendor          | Yes, many terminals        | One vendor        | **Yes**                                                  |
| A coordinator splits one goal into parallel tasks     | Within one vendor   | You do it                  | Within one vendor | **Yes, across vendors**                                  |
| Continues on another provider when one hits its limit | No                  | You re-explain the task    | No                | **Yes, by your rule, to a signed-in provider with room** |
| Runs on your own machines and sign-ins                | Yes, one machine    | Yes                        | No, vendor cloud  | **Yes, Mac, Linux and Windows**                          |
| Plan and evidence saved in your repo                  | No                  | Only if you write it       | No                | **Yes, spec in git**                                     |
| Price                                                 | Your plan           | Free                       | Your plan         | **Free, MIT**                                            |

SpecWithCode is not a cloud service: work runs on the machine you choose and stops when it sleeps.

<details>
<summary><b>Built with itself:</b> the numbers from October 9 to November 7, 2026</summary>

SpecWithCode is developed in SpecWithCode. A coordinator thread holds each feature's brief, worker threads on Claude Code, Codex and Copilot write the change in their own worktrees and open the pull request, and the spec, acceptance criteria and task evidence are committed as SpecWeave increments.

|                                                                                           | Count                                                                             | Where to check                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SpecWithCode increments (spec.md, numbered acceptance criteria, task ledger)              | **302**, 215 completed                                                            | [`.specweave/increments`](https://github.com/anton-abyzov/specweave-umb/tree/main/.specweave/increments) in the public planning repo, e.g. [thread handoff mode](https://github.com/anton-abyzov/specweave-umb/tree/main/.specweave/increments/0967-thread-handoff-mode) and [subscription change recovery](https://github.com/anton-abyzov/specweave-umb/tree/main/.specweave/increments/1071-same-cli-subscription-change-recovery) |
| Pull requests merged into the app                                                         | **1,393**, including 169 release PRs                                              | the development repository, private until the MIT switch on November 7; new work lands as public pull requests [here](https://github.com/anton-abyzov/specwithcode/pulls)                                                                                                                                                                                                                                                             |
| Of those, linked in the app's own records to a SpecWithCode worker thread on the main Mac | **at least 418**, from 204 threads: 278 Claude Code, 127 Codex, 13 GitHub Copilot | thread records on that machine                                                                                                                                                                                                                                                                                                                                                                                                        |
| Machines                                                                                  | a Mac and a Linux server, paired over SpecWithCode Connect                        | [handoff end-to-end test](https://specwithcode.com/?utm_source=github&utm_medium=readme&utm_campaign=stars-nov26#built-with-itself)                                                                                                                                                                                                                                                                                                   |

The 418 is a floor, not the total: PRs from threads on the Linux worker, threads deleted since, and release automation are not in that count, and some changes were made outside the app.

</details>

<details>
<summary><b>Build from source</b></summary>

Node 22.20 or later and pnpm 11.

```sh
pnpm install --frozen-lockfile
pnpm dev            # server and web app
pnpm dev:desktop    # desktop app
```

For app-only work (most lanes), `pnpm run install:lane` installs everything except `infra/relay`: it skips the Alchemy/Cloudflare deploy toolchain (about 2 GiB of packages). Add the relay later with `pnpm run install:relay`. In an existing full checkout, run `pnpm run clean` first: pnpm will not shrink an already-linked tree on a scope switch. Release and CI always run the full install.

Contributor notes, architecture and focused checks are in [AGENTS.md](AGENTS.md).

</details>

## Privacy

Folders, sessions and project data stay on your machine. Telemetry and the hosted relay are off by default. Model calls go to the providers you choose, as they would from your terminal. See [security boundaries](docs/studio/security.md) and [telemetry](docs/user/telemetry.md).

<details>
<summary><b>Status:</b> early access</summary>

Projects, providers, usage limits, machines, routines and the Telegram and Google connections are in the current build and in daily use. Live project runs are recorded with Codex and Claude Code; Grok Build and OpenCode have tutorial runs; Cursor and Antigravity workers have no recorded project run yet. See the [changelog](CHANGELOG.md).

</details>

## Contributing

Contributions are welcome. Start with an issue labelled [good first issue](https://github.com/anton-abyzov/specwithcode/labels/good%20first%20issue), read [CONTRIBUTING.md](CONTRIBUTING.md) and the [code of conduct](CODE_OF_CONDUCT.md), and share ideas in [Discussions](https://github.com/anton-abyzov/specwithcode/discussions/categories/ideas).

## License

SpecWithCode is open source under the [MIT License](LICENSE). Third-party code and assets keep their own licenses and notices in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Provider names and logos belong to their owners; SpecWithCode is an independent project, not affiliated with or endorsed by them.
