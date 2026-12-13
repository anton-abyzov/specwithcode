# Native Claude workflows

Persi's native Claude workflow policy is separate from reasoning effort:

- **Disabled** removes workflow preapprovals and denies the Workflow tool. A native disable flag also prevents advanced launch settings from enabling it.
- **On request** keeps workflows available for explicit requests and saved workflow commands. Existing native permission checks still approve or deny each launch.
- **Automatic** enables Claude's ultracode orchestration setting for threads that leave the Ultracode toggle unset, on models that offer Ultracode. Other models (Sonnet, Haiku) run without it. It preserves the selected reasoning effort and native permission policy.

The workflow mode is shared across machines. Changing the global mode in Settings writes it to every connected machine, and Settings flags a machine that still holds another value so you can apply yours there. A project's override of the mode is not part of this shared value: it is written wherever that project's settings scope writes it (every machine with the project for a linked project, one checkout otherwise).

## Ultracode toggle

Claude Code models that support Ultracode (those with Extra High effort, such as Opus 5.5) show an **Ultracode** toggle in the model's traits menu, next to reasoning effort. The composer then reads, for example, "Opus 5.5 · Medium · Ultracode". The toggle sends Claude Code's `ultracode` session setting, which keeps the chosen effort.

- An explicit On or Off wins over the workflow mode, except that **Disabled** always turns Ultracode off, because Claude Code needs workflows for it.
- Left unset, it follows the mode: on in Automatic for a model that offers Ultracode, off otherwise.
- Older selections that stored "Ultracode" as the effort read as Extra High with Ultracode on, which is how they ran.
- Left unset, the menu marks neither choice and says it follows the workflow mode.
- Ultracode is launch context, like the workflow mode: an idle query reopens with resume when the effective value changes, and a running background workflow keeps the value it started with until it settles.

## Ultracode on a track row

A project whose new threads use Tracks has no single model to carry the toggle, so each Daily, Complex and Review track row has its own **Ultracode** switch beside its effort level, in Settings > Models and in Project settings. It shows only where the row's own source lists the model with Ultracode: Claude Code models with Extra High effort. The same model through GitHub Copilot or Cursor has none.

- A review picked from the Review order (the review of a finished increment, a review `delegate_task` without a model, a review continued after a limit) launches with its row's Ultracode and Codex speed. Both are fitted to the model and account that run: a row moved to a newer release or another account drops an option that model does not list, so the review is never refused for it.
- A review that names its model takes nothing from a Review row, like any launch that names a model.

- On saves `ultracode: true` in that track entry's options. A thread started on the entry without a named model (a new draft, `delegate_task`, `studio_thread_launch`, `create_threads`) starts with the toggle On, also when the entry is the model the launch already had.
- Off removes the option, so such a thread follows the workflow mode.
- A launch that names the option, or a thread that already carries it, keeps its own value. A launch that names a model takes nothing from a row.
- A routine's own thread never takes a row's Ultracode. Pin a model with the option on the routine to run it there.
- It uses more of the Claude limit: every task becomes a multi-agent workflow.

On a Tracks project the Models popover on the coordinator's model shows the first Daily model with its effort and Ultracode, and opens Project settings to change them.

Environment and project instructions are additive. Persi includes mandatory runtime rules, both instruction additions, and attached Persi MCP guidance in the main system append and the documented `--append-subagent-system-prompt` flag. The native agent's default system prompt and user/project/local Claude configuration remain enabled. A main SDK system append alone does not reach workflow workers.

Existing inline or file-based worker prompt additions are preserved in that compiled context. Persi reads a configured file relative to the project directory, limits it to 256 KiB, and passes one inline append; it never sends the conflicting inline and file flags together. Read failures report a fixed error without file contents.

Changing effective instructions or workflow policy changes the native query identity. An idle query is reopened with fresh instructions; an active native background workflow blocks replacement until it settles or the user stops it. System prompt snapshots are disabled so a resumed session uses the current instructions rather than its first prompt.

Only actual user messages originating from Persi web or mobile are stamped as human input. Scheduled tasks, peer messages and other relayed text retain their original provenance. Claude's keyword trigger can therefore distinguish a typed `ultracode` prompt from relayed content. An explicit “use a workflow” request remains the route for programmatic smoke tests.

Native workflow tasks remain on the provider thread's background roster after the lead's first result. The roster displays native phase/worker progress and clears on a native completion, failure or stop notification. Persi does not invent agent identities or pause/resume handles that the current SDK does not expose.

The native path uses Claude Code authentication. Anthropic Managed Agents beta workflows use a separate API-authenticated executor; a subscription session is not an API credential.

## Local candidate

`specweave-studio-workflows` starts a separate local candidate and prints its loopback URL. Open that URL, then Settings → Instructions. The command does not open a browser automatically. Its default profile is `~/.local/share/specweave-studio-workflow-candidate`; projects and settings in the regular Persi profile are separate.

The installed candidate is retained under `~/.local/share/specweave-studio-workflows/releases/`, including its web client and runtime dependencies. Its launcher does not depend on a development worktree. The regular `specweave-studio` command continues to select the regular installation.
