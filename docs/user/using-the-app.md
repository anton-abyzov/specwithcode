# Using the app

A short tour of what you do after [installing Persi](./install.md), with links to the page for each part.

Before the first task, install and sign in to at least one coding agent, for example Claude Code or Codex, and install git (on a Mac it comes with the Xcode Command Line Tools). No Persi account is needed to use the app on one machine; [Persi](./remote-access.md) is optional and only joins machines and devices.

## Threads, projects and machines

- **Start a thread**: pick a folder, a provider and a model, and talk to the agent. Plans, approvals, steering, queued turns and git checkpoints work as in the agent's own app.
- **Start a project** when the work is bigger than one thread: give it a goal and let the coordinator hand tasks to workers. See [project orchestration](../studio/project-orchestration.md).
- **Add a machine**: run Persi on it, then pair it. Being reachable is not permission; every machine and browser is paired separately. To pair a browser:

  ```sh
  specwithcode auth pairing create --ttl 5m --label "My laptop" --base-url http://127.0.0.1:8319
  ```

  The output is a credential. Keep it out of chat and screenshots.

Projects keep their coordinator in the main pane, with workers beside it. For short replies, use **Settings → Instructions → Response style → Concise**. If the coordinator's model is unavailable, open its model picker to **Check again**, choose another model, or open setup for that machine; checking availability does not resend your message.

The [project handoff model](../studio/logical-projects.md) keeps one named project and coordinator window across explicitly linked machines. Threads retain their execution machine and recorded model; earlier coordinator segments remain readable. Handoffs start a fresh provider session, and unreachable machines can have history that is temporarily unavailable. Existing independent projects require explicit association.

For umbrella projects with nested repositories, see [project transfer choices](./add-a-machine.md#projects-in-an-umbrella-folder).

With SpecWeave set up in the project, its plan, task evidence and handoffs are files in the repository, so any tool can continue the work with `specweave pickup` from [SpecWeave](https://github.com/anton-abyzov/specweave). Threads show that plan as they work; see [plan and progress in threads](../studio/plan-progress.md).

## Access and permissions

The composer's access selector also controls a provider's **Allow All** setting. **Full access** enables it; all other access modes disable it. Agent mode and reasoning remain in the model-options menu. If the provider cannot confirm the permission change, the turn stops with an error. See [permission modes](./permission-modes.md).

## Providers and models

To connect Copilot, Grok or Gemini, use **Add or manage providers** in the model picker. [Provider setup](../studio/copilot-and-grok.md) explains installation, sign-in and model discovery; a connected usage source only reports quota.

The model picker distinguishes the coding harness from the model and its billing source. See the [harness integration guide](../providers/harnesses.md) for OpenCode, Pi, native adapters and verification limits.

In **Settings > Providers**, a CLI's update action opens a machine selection plan. Choose only this CLI here, or explicitly include eligible connected machines. The app uses each configured executable's owning installer and reports each outcome; see [provider updates](./updating.md#provider-clis).

## Usage limits

Automatic fallback requires an explicit configured choice before selecting ACP agents whose billing is unknown. See [when a provider runs out](./usage.md#when-a-provider-runs-out).

## Reports, skills and connections

HTML reports open from a compact preview into a focused reader. The conversation stays available through Show thread. See the [report experience](../reports/report-experience.md) for behavior and compatibility limits.

Settings > Skills manages versions and agent visibility. Claude plugin skills use the whole-plugin control; disabled plugins stay visible so you can turn them back on or Undo. Version updates require a fresh preview if the registry changes before confirmation.

A project can add local MCP servers as connections. **Check connection** discovers their tools, and you grant each tool one by one; see [project orchestration](../studio/project-orchestration.md).

Search Settings for [MCP connections](../connections-library.md) to manage servers on each machine. Before adding a server, select **Check connectors** to see what Claude Code already has through claude.ai. On a web server’s row, open **Sign in once** for instructions or select **Check sign-in** to see which tools need approval. Project **Environment** also shows project declarations, overrides and tool grants.

## The local service

The local service listens on `http://127.0.0.1:8319/` and keeps its data in `~/.specwithcode`; installs that started before that default keep using `~/.specweave-studio`. The command line tool is `specwithcode`, also installed under its original name `specweave-studio`.

The app updates itself from the repository's releases. Turn that off in **Settings → Machines → Updates**, or set `SPECWITHCODE_DISABLE_AUTO_UPDATE=true` (the older `STUDIO_DISABLE_AUTO_UPDATE` is still accepted). An install from before 1.0.0, named SpecWeave Studio (Alpha), renames itself to Persi when it updates and keeps its settings and sign-ins.
