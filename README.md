<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/readme/persi-lockup-dark.png" />
    <img src="assets/readme/persi-lockup-light.png" width="340" alt="Persi" />
  </picture>
</p>

<p align="center">English | <a href="README.zh-CN.md">简体中文</a></p>

<h3 align="center">One SI for all your work.</h3>

<p align="center"><b>Persi</b> is one SI (super intelligence) for all your work: the models you already use, working as one.</p>

<p align="center">Persi runs the coding agents you already use, Claude Code, Codex and Copilot, as one team on your own machines. Every project gets a coordinator: it hands out the work, can have a different model family review the result, and, with SpecWeave set up in the project, keeps the plan and the proof of done as files in your repository. The same app briefs you each morning on the mail that needs a reply and on your day, and sends only the replies you approve.</p>

<table align="center">
<tr>
<td width="112" align="center" valign="middle">
<a href="https://persi.dev/jarvis/"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/readme/persi-jarvis-mark-dark.png" /><img src="assets/readme/persi-jarvis-mark-light.png" width="96" alt="Persi Jarvis mark: a speech bubble holding a pointer" /></picture></a>
</td>
<td valign="middle">
<b>Persi Jarvis for Mac. Talk to your Mac or type a request.</b><br/>
Say “Bring up Notes” or “Make this window bigger.” Ask “Where is Export?” and Jarvis points to the button without clicking it. Move the mouse to pause. Click to confirm before Jarvis sends, pays or deletes.<br/>
Apple silicon, macOS 14 or later. Spoken requests are in English. Off until you turn it on.<br/>
<a href="https://persi.dev/jarvis/">See how Persi Jarvis works</a>
</td>
</tr>
</table>

<p align="center"><sub>From the makers of <a href="https://github.com/anton-abyzov/specweave">SpecWeave</a>. Website: <a href="https://persi.dev/">persi.dev</a>.</sub></p>

<p align="center">
  <a href="https://github.com/anton-abyzov/persi/releases/latest/download/Persi-arm64.dmg"><img alt="Download for macOS" src="https://img.shields.io/badge/Download-macOS-000000?logo=apple&logoColor=white&style=for-the-badge" /></a>
  <a href="https://github.com/anton-abyzov/persi/releases/latest"><img alt="Download for Windows" src="https://img.shields.io/badge/Download-Windows-0078D4?logo=windows&logoColor=white&style=for-the-badge" /></a>
  <a href="https://github.com/anton-abyzov/persi/releases/latest"><img alt="Download for Linux" src="https://img.shields.io/badge/Download-Linux-FCC624?logo=linux&logoColor=black&style=for-the-badge" /></a>
</p>

```sh
curl -fsSL https://specwithcode.com/install.sh | bash
```

<p align="center"><sub>On an Apple silicon Mac with macOS 13 or later: if the app is already in Applications it is opened; otherwise the line downloads the desktop app from the latest release, checks it against the release's SHA256SUMS and the Apple Developer ID signature, and opens it, and the app offers to install itself into Applications. On Linux it runs the release's server installer (x64 or arm64, with glibc and systemd), not the desktop app. Add <code>-s -- --dry-run</code> after <code>bash</code> to see the plan. <a href="docs/user/install.md">Install details</a>.</sub></p>

<p align="center">
  <img src="assets/readme/hero.webp" width="880" alt="A real run. A goal is typed to the project coordinator, it starts a Claude Code worker and a Codex worker, both finish, a Codex review starts and its findings come back." />
  <br/><sub>Real run on the 1.1.28 build, time-compressed, demonstration project. One goal, two workers on two providers, then a review. <a href="assets/readme/hero.mp4">MP4</a>.</sub>
</p>

<p align="center">
  <a href="https://github.com/anton-abyzov/persi"><img alt="GitHub stars" src="https://img.shields.io/github/stars/anton-abyzov/persi?style=social" /></a>
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-blue" /></a>
  <a href="https://github.com/anton-abyzov/persi/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/anton-abyzov/persi" /></a>
  <a href="https://apps.apple.com/app/specwithcode/id6824245458"><img alt="iPhone and iPad app on the App Store" src="https://img.shields.io/badge/App%20Store-iPhone%20and%20iPad-0D96F6?logo=apple&logoColor=white" /></a>
  <a href="https://play.google.com/store/apps/details?id=com.specwithcode.android"><img alt="Android app on Google Play" src="https://img.shields.io/badge/Google%20Play-Android-34A853?logo=googleplay&logoColor=white" /></a>
  <a href="https://persi.dev/?utm_source=github&utm_medium=readme&utm_campaign=persi-dec9"><img alt="Website persi.dev" src="https://img.shields.io/badge/persi.dev-6D4FB5" /></a>
</p>

<p align="center">Open source under MIT. No account needed on one machine. Your own subscriptions or API keys; Persi sells no inference.</p>

<p align="center"><b>If it is useful to you, <a href="https://github.com/anton-abyzov/persi">star the repository</a>.</b> It is how other people find it.</p>

## What it does

In a project's Threads pane, **Resolve** can close a failed thread even when a usage limit holds its queue. It uses no model or credits. **Reopen** leaves those messages paused. Resume the queue or send a message when you want them to run. Routine deliveries cannot release this hold.

<table>
<tr>
<td colspan="2">
<h3>Persi Jarvis for Mac</h3>
<p>Click the speech bubble beside your account or choose <b>File → Persi Jarvis…</b>. In setup, try the mic to see your words without running a command. Testing the shortcut leaves the mic off. After setup, press Control+Option+H or your chosen shortcut for one request. Click the microphone beside Stop to keep listening between requests. Click Stop or press Esc twice to end the session.</p>
<p><b>Your Mac recognizes speech locally.</b> If it misses part of a request, Jarvis drops the whole request. Say it again or type it. Direct commands like opening Notes run without a model call and send no screen image. When a model plans a step, it receives a picture of the display under the pointer, your request as text, the app in front, control names and positions, the pointer location and recent steps. It can also see up to four earlier requests and their results from this session. Local commands stay out of this history. On follow-ups, it may receive the workspace name from the window title. For drawing requests, it may receive the names of installed drawing apps.</p>
<p><b>For follow-ups,</b> your Mac remembers what the last five requests opened for up to ten minutes, even after a session times out. Say “Start over” to clear that memory.</p>
<p><b>Choose a model in setup.</b> Use your ChatGPT plan through Codex, an OpenAI API key, OpenRouter, Ollama on your Mac or a custom OpenAI-compatible server. With OpenRouter, both OpenRouter and the model provider receive the picture and your words. A separate safety check, such as Jev on OpenRouter, receives your request, action, target and app as text only.</p>
<p>If you turn on spoken replies, your Mac reads them aloud with its built-in voice. In setup, <b>Try ElevenLabs</b> under <b>Voice options</b> sends one fixed sample sentence to ElevenLabs and uses your credits. This check is optional.</p>
<p><b>Drag and drop, drawing, handwriting and window layouts</b> need support from the Mac’s native helper. Moving a file or dragging an item into another app requires confirmation. Jarvis can press keys but cannot hold keys down. It never types in a terminal or acts in Persi itself.</p>
<p>Dragging and drawing have only been tested on sample pages in a browser. Clicks, typing and scrolling were unreliable in testing. Check the result.</p>
<p><a href="docs/user/computer-use.md#persi-jarvis-on-mac">Setup, permissions and limits</a></p>
</td>
</tr>
<tr>
<td colspan="2">
<h3>A personal assistant in the same app</h3>
<p>Persi briefs you each morning on the mail that needs a reply and on your day, with drafts ready, and sends only the replies you approve. Talk to it on the desktop, on your phone (iPhone or Android) or through your own Telegram bot. It runs on your computer, so it answers while that computer is awake.</p>
<p>While both machines are online, use <a href="docs/studio/aide-chat-separation.md#continue-on-another-machine">Continue on…</a> to copy your main conversation or a topic to another linked machine and keep the original.</p>
<p><a href="docs/studio/google-account.md">Docs</a> · <a href="docs/studio/telegram-channel.md">Telegram</a> · <a href="docs/studio/slack.md">Slack</a></p>
</td>
</tr>
<tr>
<td width="42%" valign="top">
<h3>A coordinator for every project</h3>
<p>Give one goal to the project's coordinator. It starts worker threads on the agents you are signed in to, each with its own provider and model, and reports back in one conversation.</p>
<p><a href="docs/studio/project-orchestration.md">Docs</a></p>
</td>
<td width="58%">
<img src="assets/readme/coordinator.webp" alt="The coordinator of the shop-web demonstration project reports that a Claude Code worker and a Codex worker are done." />
<br/><sub>Real run. One worker on Claude Code, one on Codex, both started by the coordinator.</sub>
</td>
</tr>
<tr>
<td width="42%" valign="top">
<h3>Review by another model family</h3>
<p>Start a review from the thread menu, or let one start when an increment finishes (off by default). A reviewer from the author's own model family is refused when the app can tell the family. Open the sparkles in the thread header to see which models worked and reviewed, and which skills they used.</p>
<p>To test a skill, open <strong>Settings &gt; Skills</strong>, choose the skill and select <strong>Evals</strong>. Check the expected answers, then run Dev on your Claude subscription. Use the holdout once after editing. Compare the gain with the noise floor, time and output tokens per call.</p>
<p><a href="docs/studio/adversarial-review.md">Docs</a></p>
</td>
<td width="58%">
<img src="assets/readme/review.webp" alt="The coordinator relays three defects found by a Codex review of a change written by Claude Code." />
<br/><sub>Real run. Codex on GPT-6.2-Sol reviewed the change Claude Code wrote and found three defects.</sub>
</td>
</tr>
<tr>
<td width="42%" valign="top">
<h3>Keep going when a plan runs out</h3>
<p>Models sit on Daily, Complex and Review tracks. When a plan hits its limit, the project's rule can continue the thread on another eligible signed-in provider that has room, offer that and wait for you, or wait for the reset. <a href="#the-conditions">Conditions</a>.</p>
<p><a href="docs/user/usage.md#when-a-provider-runs-out">Docs</a></p>
</td>
<td width="58%">
<img src="assets/readme/tracks.webp" alt="Settings, Models: the Daily, Complex and Review tracks with Claude and Codex models in order." />
<br/><sub>Settings, Models. Daily is where a limited thread continues, when the project uses tracks and its limit rule allows switching.</sub>
</td>
</tr>
<tr>
<td width="42%" valign="top">
<h3>Sheets, whiteboards, forms and designs, built in</h3>
<p>Agents make them with the app's own tools and they stay on the project's Artifacts shelf: sheets that export to .xlsx and .csv, Excalidraw whiteboards, forms with a responses sheet, designs, documents and HTML reports.</p>
<p><a href="docs/user/html-renders.md">Docs</a></p>
</td>
<td width="58%">
<img src="assets/readme/artifacts-shelf.webp" alt="The Artifacts panel lists a whiteboard, two sheets, a form and a design beside the coordinator's message." />
<br/><sub>Real run. The coordinator saved five artifacts and lists them beside the conversation.</sub>
</td>
</tr>
<tr>
<td colspan="2">
<h3>The plan and the proof live in git</h3>
<p>With <a href="https://github.com/anton-abyzov/specweave">SpecWeave</a> set up in the project, the spec, acceptance criteria and task record are files you commit, shown on a Board. Any tool can pick the work up from them. No picture here: the demonstration run did not use a Board.</p>
<p><a href="docs/user/plans-and-board.md">Docs</a></p>
</td>
</tr>
<tr>
<td colspan="2">
<h3>Your machines, your phone</h3>
<p>Hover over the CPU and memory meter in the project header to see who is using your machine. Open the leaderboard in Overview to compare tasks and other apps, inspect a process tree or pause a busy preview. Select a connected machine to see its own readings.</p>
<p>Join a Mac, a Linux box or a Windows PC and run a thread where the code already is. Approve a command from the <a href="https://apps.apple.com/app/specwithcode/id6824245458">iPhone and iPad app</a> or the <a href="https://play.google.com/store/apps/details?id=com.specwithcode.android">Android app</a>. Connect reaches a machine through a managed link: 3 per account are free (founders keep 10 while the free pool has room), and an extra link will cost $8 a month or $80 a year once checkout opens. Tailscale or your own Cloudflare tunnel needs no link. An Apple Watch app is in the source as an opt-in build and is not in the App Store build yet. No picture here: the capture rig runs on one machine, with no phone attached.</p>
<p><a href="docs/user/add-a-machine.md">Docs</a></p>
</td>
</tr>
</table>

The pictures on this page are headless captures of the released 1.1.28 app running a demonstration project, cropped and scaled and not otherwise edited. The command line has no picture yet; a recording waits for the release that has these commands.

### More artifacts from the same run

<table>
<tr>
<td width="50%"><img src="assets/readme/whiteboard.webp" alt="An Excalidraw whiteboard of a checkout flow from cart to payment, with PNG, SVG and .excalidraw export." /><br/><sub>Whiteboard, a plain <code>.excalidraw</code> file.</sub></td>
<td width="50%"><img src="assets/readme/sheet.webp" alt="A sheet named Promo codes with code, discount, expiry, status and source columns and export buttons for HTML, .xlsx and .csv." /><br/><sub>Sheet, with <code>.xlsx</code> and <code>.csv</code> export.</sub></td>
</tr>
<tr>
<td width="50%"><img src="assets/readme/form.webp" alt="A form named Request a promo code in Fill in mode, with required name, email and code questions." /><br/><sub>Form. Answers go to a responses sheet.</sub></td>
<td width="50%"><img src="assets/readme/design.webp" alt="A cart page design with a promo code field in the Design editor." /><br/><sub>Design, in the built-in editor.</sub></td>
</tr>
</table>

### Charts in replies and reports

Persi asks agents to lead small numeric comparisons with charts. A Markdown `chart` fence works in replies and saved reports, even offline. Use `stack` for parts of a whole. Count a shared pool once. The bar shows each part’s share of the sum.

```chart
stack | Storage | GB
Used | 80
Free | 20
```

Use `bars` in the first line for independent values. These bars start at zero and extend to the largest value, or to 100 for rates in `%`. Give 2–8 labels, one unit and nonnegative numbers with up to nine whole digits and three decimal places. A percentage stack must total 100. Incomplete or invalid data stays readable as code.

### Ask Persi to work in a project

Open a project and choose **Ask Persi** beside the voice menu. Type a task or enable calls for that project and choose **Call Persi** on Mac or Linux. The first message starts a project thread with its own history, separate from the coordinator and your private chats. Use **Open full thread** to review work and approve requests. [How project calls work](docs/user/computer-use.md#ask-persi-in-a-project).

### Find a control on your Mac

Open **File → Live Control** (⌃⌘L) on Mac. The floating microphone listens for local commands like “Make it bigger.” Choose a supported window to type instead. Persi points to the match and asks for a separate click before each supported press. [See supported apps, models and privacy](docs/user/computer-use.md#live-control-on-mac).

### Schedule a routine

In **Settings > Projects > Routines**, [choose a track](docs/user/routine-routing.md) for each routine. Lightweight tries subscription Haiku and Sonnet first. A command check can skip a run without calling a model.

### The command line

The `thread`, `worktree`, `routine` and `agent-context` commands in this section are on `main` and ship in the release after 1.1.28. The 1.1.28 CLI does not have these commands yet.

`specwithcode` starts, messages, reads and waits on threads from a shell, creates app-owned worktrees and manages routines. Each command calls the same tool an agent inside the app calls, so a script, a CI job or an outside agent works under the same limits. It is also the operations tool: safe reads of the live database, one gate for heavy checks per machine, machine joins and team rules. The [SpecWeave](https://github.com/anton-abyzov/specweave) CLI covers the spec-to-ship steps.

```sh
specwithcode thread start -m "Add a /health route with a test" --worktree add-health-route --follow
specwithcode thread send <thread> "Also cover the empty-cart case" --wait
specwithcode routine create -m "Check the nightly build" --at 08:00 --weekdays mon,tue,wed,thu,fri
specwithcode agent-context --json   # every command and tool, for an agent to read
```

A machine's setup can also live in the repository. `export` writes `.specwithcode/workspace.yaml` from a machine as it is; `plan` shows what differs and `apply` makes the machine match. The file names models as `<provider>/<model>`, so it holds any mix of providers, and it never holds a secret: it names where `apply` finds one. [Config as code](docs/user/config-as-code.md).

<img src="assets/readme/config-as-code.gif" width="800" alt="A real terminal session. export writes the setup file, an edit adds model tracks and a signed webhook routine, plan lists three changes, apply makes them, a second plan reports no changes, and removing a protected routine from the file is refused." />

```sh
specwithcode export          # this machine's projects, tracks, routines and connections as a file
specwithcode plan            # what apply would create, change and delete; exit 2 on drift
specwithcode apply           # make the machine match the file
```

[Docs](docs/user/command-line.md)

### The conditions

- **Continuing on another provider** is a project rule ("Switch automatically" is the default; the others are "Offer the fallback" and "Wait for the reset"). It continues on the fallback model you chose, or without one on another eligible signed-in provider that is not full. A Claude sign-in billed per token is never picked that way, and an ACP agent whose billing is unknown takes over only when you named it. A limit that resets within the project's wait window, 30 minutes by default, is waited out on the same provider. The new provider starts a new turn with the recent conversation, not the old turn's reasoning or tool state. [All the rules](docs/user/usage.md#when-a-provider-runs-out).
- **Review** is started by hand or turned on per project. It needs a signed-in reviewer from another family.
- **The record in git** needs SpecWeave set up in the project, and you commit the files.
- **The mail briefing** reads Gmail only through your own Google OAuth client; the built-in client can send a reply you approve but cannot read mail. Replies are approved in the app, not from Telegram. [Google setup](docs/studio/google-account.md).
- **Slack** needs a Slack app of your own, made from a prefilled manifest in a few clicks; a workspace admin may have to approve it. Agents read the channels you can see, never direct messages, and post only a message you approve. [Slack setup](docs/studio/slack.md).
- **Other machines** are each paired separately. Being reachable is not permission.

## How it compares

Checked December 4, 2026, by reading each project's source and docs: [T3 Code](https://github.com/pingdotgg/t3code) at tag `v0.1.13`, [Orca](https://github.com/stablyai/orca) `main` at commit `a3a55ca` and [bb](https://github.com/get-bb/bb) `main` at commit `a4c237e`. The app was at 1.1.28. Every cell about another product links to the file it was read from. An empty cell means it was not checked; no cell claims that a product cannot do something. All three move fast.

|                                          | Persi                                                                                                     | T3 Code                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Orca                                                                                                                                                                                                                                                                                               | bb                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| When a plan hits its limit               | The thread can continue on another provider by itself, under [the conditions](#the-conditions)            | The thread is marked limited. With a known reset time you [resume it once the reset has passed, or opt in to "Resume at reset"; without one you retry by hand](https://github.com/pingdotgg/t3code/blob/v0.1.13/apps/web/src/components/chat/UsageLimitRecoveryBanner.tsx). An eligible configured [fallback model](https://github.com/pingdotgg/t3code/blob/v0.1.13/packages/shared/src/usageLimits.ts) can be used for new threads that inherit the exhausted default model | An optional setting [sends "continue" when the limit resets](https://github.com/stablyai/orca/blob/a3a55cab9d18d895c282a2c33b97b4c86f2787c0/src/renderer/src/components/settings/chat/chat-behavior-search.ts), when the reset time is known                                                       | A plugin [retries after the reported reset](https://github.com/get-bb/bb/blob/a4c237e1aa09b59d5b262dc059b5a404f431cb80/plugins/provider-retry/PLUGIN_OVERVIEW.md), within its configured wait. An [Experimental](https://github.com/get-bb/bb/blob/a4c237e1aa09b59d5b262dc059b5a404f431cb80/docs/configuration.md) [Account Pooler](https://github.com/get-bb/bb/blob/a4c237e1aa09b59d5b262dc059b5a404f431cb80/plugins/account-pool/PLUGIN_OVERVIEW.md) switches between your accounts of one provider |
| Review of a change                       | By a different model family, by hand or by itself when an increment finishes (off by default)             | [Review guides](https://github.com/pingdotgg/t3code/blob/v0.1.13/docs/user/source-control.md), on request                                                                                                                                                                                                                                                                                                                                                                     | [Line notes sent to an agent you pick](https://github.com/stablyai/orca/blob/a3a55cab9d18d895c282a2c33b97b4c86f2787c0/docs/site/content/docs/review/annotate-ai-diff.mdx)                                                                                                                          | ["Review with agent"](https://github.com/get-bb/bb/blob/a4c237e1aa09b59d5b262dc059b5a404f431cb80/plugins/github/PLUGIN_OVERVIEW.md) on a pull request                                                                                                                                                                                                                                                                                                                                                  |
| The plan for a piece of work             | Spec, acceptance criteria and task record as files in the repository, with SpecWeave                      | [Plan mode](https://github.com/pingdotgg/t3code/blob/v0.1.13/packages/contracts/src/providerPolicy.ts)                                                                                                                                                                                                                                                                                                                                                                        | [Orchestration tasks carry a spec](https://github.com/stablyai/orca/blob/a3a55cab9d18d895c282a2c33b97b4c86f2787c0/docs/site/content/docs/cli/orchestration.mdx)                                                                                                                                    | A [Tasks plugin](https://github.com/get-bb/bb/blob/a4c237e1aa09b59d5b262dc059b5a404f431cb80/plugins/tasks/README.md)                                                                                                                                                                                                                                                                                                                                                                                   |
| Handing a task to another vendor's agent | From a standing project coordinator                                                                       | [From an agent running in T3 Code](https://github.com/pingdotgg/t3code/blob/v0.1.13/docs/user/outside-agents.md)                                                                                                                                                                                                                                                                                                                                                              | [Orchestration workers](https://github.com/stablyai/orca/blob/a3a55cab9d18d895c282a2c33b97b4c86f2787c0/docs/site/content/docs/cli/orchestration.mdx), Experimental                                                                                                                                 |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Start and message threads from the shell | After 1.1.28: [`thread start/send/wait/follow`](docs/user/command-line.md#threads-worktrees-and-routines) | [`t3 thread start/send/show/list`](https://github.com/pingdotgg/t3code/blob/v0.1.13/docs/user/outside-agents.md)                                                                                                                                                                                                                                                                                                                                                              | [Orchestration from the `orca` CLI](https://github.com/stablyai/orca/blob/a3a55cab9d18d895c282a2c33b97b4c86f2787c0/docs/site/content/docs/cli/orchestration.mdx)                                                                                                                                   | [`bb thread spawn` and `tell`](https://github.com/get-bb/bb/blob/a4c237e1aa09b59d5b262dc059b5a404f431cb80/plugins/bb-guide/skills/bb-cli/references/command-index.md)                                                                                                                                                                                                                                                                                                                                  |
| **Where the others are ahead**           |                                                                                                           |                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |                                                                                                                                                                                                                                                                                                    |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Issues in the app                        | No issue list; pull requests only                                                                         | [An issues page](https://github.com/pingdotgg/t3code/blob/v0.1.13/docs/user/source-control.md)                                                                                                                                                                                                                                                                                                                                                                                | [A task page for issue trackers](https://github.com/stablyai/orca/tree/a3a55cab9d18d895c282a2c33b97b4c86f2787c0/src/renderer/src/components/task-page), [Linear](https://github.com/stablyai/orca/blob/a3a55cab9d18d895c282a2c33b97b4c86f2787c0/docs/site/content/docs/review/linear.mdx) included | [Send an agent on a GitHub issue](https://github.com/get-bb/bb/blob/a4c237e1aa09b59d5b262dc059b5a404f431cb80/plugins/github/PLUGIN_OVERVIEW.md)                                                                                                                                                                                                                                                                                                                                                        |
| Share links for artifacts                | No                                                                                                        |                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | [`orca artifacts share`](https://github.com/stablyai/orca/blob/a3a55cab9d18d895c282a2c33b97b4c86f2787c0/src/cli/specs/artifacts.ts) for HTML and Markdown                                                                                                                                          |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Intel Macs                               | No                                                                                                        |                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | [Yes](https://github.com/stablyai/orca/blob/a3a55cab9d18d895c282a2c33b97b4c86f2787c0/README.md)                                                                                                                                                                                                    | [Through `npx`](https://github.com/get-bb/bb/blob/a4c237e1aa09b59d5b262dc059b5a404f431cb80/README.md)                                                                                                                                                                                                                                                                                                                                                                                                  |
| GitHub stars                             | 29                                                                                                        | [89,120](https://github.com/pingdotgg/t3code)                                                                                                                                                                                                                                                                                                                                                                                                                                 | [155,760](https://github.com/stablyai/orca)                                                                                                                                                                                                                                                        | [6,414](https://github.com/get-bb/bb)                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

All four are MIT-licensed. Star counts are from the GitHub API on December 4, 2026. No speed is claimed here for any of them.

## Built with itself

Persi is developed in Persi. Between November 7 and December 4, 2026: 1,171 pull requests merged into this repository and 400 releases, both countable on the [pull requests](https://github.com/anton-abyzov/persi/pulls?q=is%3Apr+is%3Amerged) and [releases](https://github.com/anton-abyzov/persi/releases) pages. The public planning repository holds 1,305 completed increments, each a spec with numbered acceptance criteria and a task record: [`.specweave/increments`](https://github.com/anton-abyzov/specweave-umb/tree/main/.specweave/increments).

## Install

1. **Mac.** Download [Persi-arm64.dmg](https://github.com/anton-abyzov/persi/releases/latest/download/Persi-arm64.dmg) and drag the app to Applications. Apple silicon, macOS 13 or later. Signed with an Apple Developer ID and notarized. Intel Macs are not supported.
2. **Windows and Linux.** Take the installer from the [latest release](https://github.com/anton-abyzov/persi/releases/latest). Windows 10 and 11, x64 and arm64, signed by EasyChamp, Inc. Linux x64 and arm64 as AppImage and .deb, each with a detached GPG signature. [How to verify a download](docs/user/install.md).
3. **An agent.** Install and sign in to at least one coding agent, for example Claude Code or Codex. You also need git.

Then open a project folder, pick a provider and a model, and ask for one small change you can review.

More: [using the app](docs/user/using-the-app.md), [first run](docs/user/welcome-wizard.md), [providers](docs/user/providers-claude.md), [remote access](docs/user/remote-access.md), [your own VPS](docs/user/linux-worker.md), [updating](docs/user/updating.md), [all docs](docs/README.md).

## Privacy

Folders, sessions and project data stay on your machine. Product usage data and the hosted relay are off by default; crash and error reports are on by default. Model calls go to the providers you choose, as they would from your terminal. See [security boundaries](docs/studio/security.md) and [telemetry](docs/user/telemetry.md).

## Build from source

Node 22.20 or later and pnpm 11.

```sh
pnpm install --frozen-lockfile
pnpm dev            # server and web app
pnpm dev:desktop    # desktop app
```

For app-only work, `pnpm run install:lane` skips the relay's deploy toolchain. Contributor notes, architecture and focused checks are in [AGENTS.md](AGENTS.md).

## Status

Early access, in daily use. Live project runs are recorded with Codex and Claude Code; Grok Build (Cursor account) and Antigravity workers have no recorded project run yet. Persi is not a cloud service: work runs on the machine you choose and stops when it sleeps. See the [changelog](CHANGELOG.md).

## Contributing

Contributions are welcome. Start with an issue labelled [good first issue](https://github.com/anton-abyzov/persi/labels/good%20first%20issue), read [CONTRIBUTING.md](CONTRIBUTING.md) and the [code of conduct](CODE_OF_CONDUCT.md), and share ideas in [Discussions](https://github.com/anton-abyzov/persi/discussions/categories/ideas).

## License

Persi is open source under the [MIT License](LICENSE). Third-party code and assets keep their own licenses and notices in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Provider names and logos belong to their owners; Persi is an independent project, not affiliated with or endorsed by them.
