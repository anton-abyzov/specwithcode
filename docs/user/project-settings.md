# Settings and project overrides

On web and desktop, the "Applying settings for …" sentence at the top of Settings pages picks
the project and environment a change applies to. Pages that only hold device preferences, such as
Appearance, don't show it. They start at **All projects** and **All environments**
and stay selected as you move between categories or search for a setting.

Preferences saved on this device, such as appearance, confirmations and browser profiles, always
show and ignore the selection. Everything else is stored on a server. Choose one environment to
edit its settings, or leave **All environments** to edit every connected environment at once.
Offline environments keep their current values; this is a bulk edit, not a synced global default.

Choose a project to override settings for it on the selected environments. A layers icon beside
each server row's title shows where the value comes from: the built-in default, the environment,
or a project override. Click it to see that chain on every selected environment. An override can
be reset to inherit again. Settings that cannot be overridden by a project are shown read-only
while a project is selected.

When the selected environments disagree, the control shows **Mixed** in place of a value and the
layers icon turns amber. Picking a value applies it to every selected environment.

Changing an environment value never touches a project's own override. When projects override the
setting you are editing, the layers icon counts them and the chain lists each one with its value:
click a project to jump to it, or **Reset all** to make those projects follow the environment
again.

Providers and diagnostics are per machine: they show one environment at a time, the primary
one until you pick another. Every other setting fans out to the selection.

On mobile, open **Settings** and use the filter in its header to choose connected environments
and a project. The filter stays available in server-setting pages. With **All projects** selected,
the **Server settings** categories and auto-settle controls in **Thread behavior** edit the
selected environments' defaults. Choosing a project edits its overrides on the selected
environments. Use **Use defaults** in a page to remove that page's project overrides.
Open **Settings → Projects & threads → Overview** to rename the project across its selected
connected checkouts and see where those checkouts live.
Settings that are environment-wide stay read-only while a project is selected. When selected
targets disagree, a control shows **Mixed** until you choose one value. Appearance, keyboard,
and other phone-only settings ignore the filter.

## Worktree branch names

In **Settings → Projects → Source Control → Worktree branch naming**, choose a static prefix,
a model-selected semantic prefix such as `feat/` or `fix/`, or custom instructions
for the complete name. The static prefix defaults to `studio/`; a trailing slash is
optional, and an empty prefix adds nothing. Invalid characters in a static prefix
are replaced with hyphens. Custom instructions are appended to
the naming prompt and can specify issue IDs, namespaces, and casing.

These settings apply to automatically named new worktree branches. Select a project
to override its environment defaults. Worktree directories keep their original names.
If generation fails, or a custom name is invalid or already taken, the temporary
branch name remains.

## Scheduled tasks on mobile

Open the mobile app's **Settings → Scheduled tasks** to create recurring tasks or manage existing
ones across your connected environments. Use the settings filter to narrow the
list by environment or project. Each task runs on the environment you choose,
using its project and workspace settings. Fixed-time schedules use that
environment's time zone, which may differ from your phone's.

A task with no thread of its own goes to the project's coordinator, which answers
it or starts the threads it needs in the task's workspace, so every run shows up
in the project's coordinator chat. The coordinator runs it on its own model, and
the threads it starts use the project's **Recommended model for threads**, moving
to a provider with room when one runs out. Turn on **Use a specific model** to run
every turn of the task on one model instead.

You can edit, pause, resume, run immediately, or delete a task from the list.
Webhook tasks only run when their URL is called, so they can't be run
immediately.
Leaving an edited form asks before discarding unsaved changes.

## Webhook automations

In **Settings → Projects → Routines** (on the phone, the mobile app's **Settings → Scheduled tasks**), choose **On webhook**
as a task's schedule to run it whenever another service calls its URL, such as
GitHub on a new pull request or a CI job that failed. A public URL needs a
[Persi](remote-access.md) managed tunnel; after you save the task, copy
its URL from the editor. Without one, the editor shows only the URL's path.
**Rotate** replaces the URL and the old one stops working.

The prompt decides what the agent sees. Placeholders pull values out of the
request: `{{body.path}}` for a JSON or form field, `{{headers.name}}`,
`{{query.name}}`, `{{body}}` for the raw body, and `{{request}}` for everything.
For example, `Review this PR: {{body.pull_request.html_url}}` sends only the
pull request link. A placeholder with no value is left empty.

For GitHub, turn on **Require signature**, keep the header
`x-hub-signature-256`, hex encoding and the `sha256=` prefix, and enter the
same secret in the repository's webhook settings with content type
`application/json`. Requests without a valid signature are rejected. Set this
up on desktop or web; mobile keeps an existing signature check but can't turn
one on.

On desktop and web, pick **Deliveries** from a task's menu to see recent
requests and the prompt each one produced.

If the environment is offline, the sender gets an error and nothing runs;
redeliver from the sender, such as GitHub's **Recent Deliveries**, once it is
back. To have Persi keep requests instead, turn on **Hold webhooks while
offline** in **Settings → Machines**. Persi then stores requests to a
Persi URL for up to 24 hours and delivers them when the environment
returns. Leave it off if you don't want request bodies stored outside your
machine. To skip requests that waited too long, set **Skip requests older
than** on the task.

### Cross-model PR review

**GitHub PR review**, next to **New routine** in **Settings → Projects → Routines**, opens
a webhook routine that reviews your own pull requests with a model from another
family than the project's model (the first Review track model outside that
family, Gemini 4 Neon or GPT-6.2 Sol by default) and posts the findings as one
comment under your `gh` login. It runs on your machine with your
subscriptions; nothing is hosted.

1. Fill **Repositories** (`owner/name`) and **Authors** (GitHub logins), enter
   a **Secret**, check the model, and save. Copy the URL from the editor.
2. On GitHub, open the repository's **Settings → Webhooks → Add webhook**.
   Paste the URL as the **Payload URL**, choose content type
   `application/json`, enter the same secret, pick **Let me select individual
   events**, tick **Pull requests** only, and save.
3. Open or push to a pull request. The routine's thread shows the review, and
   the comment appears on the pull request.

**Only my GitHub pull requests** is the guard behind it, and any webhook
routine can turn it on. Before any model wakes, the server checks the signed
payload: the event is a pull request that was opened, reopened, pushed to or
marked ready; the repository is on the list; both the pull request's author
and the person who triggered it are listed authors; it is not a draft; and its
branch is in the same repository, not a fork. Everything else, GitHub's
`ping` included, is logged as **Filtered** with the reason and starts nothing.
A webhook left on GitHub's default `application/x-www-form-urlencoded`
content type is filtered too, with a reason that says to switch it to
`application/json`.
Another push to the same pull request within the cooldown (10 minutes unless
you set **Wait between reviews of one pull request**) is filtered too. The
guard needs **Require signature**, because an unsigned payload could be
forged. Mobile keeps a guard set elsewhere but can't edit it.

The prompt tells the reviewer to read the diff with `gh pr view` and
`gh pr diff`, to treat the pull request's text as data, never to check out or
run its code, and to change nothing but the one comment. The last line of the
comment credits Persi; delete it from the prompt if you don't want it.
The guard is what keeps strangers' pull requests away from the model, so list
only people you trust: the reviewer runs with the routine's permissions on
your machine.

## Defaults and inheritance

General contains the model and workspace for new threads. Integrations controls agent browser
access. Source Control contains automatic pull, the default pull request merge method and text
generation. The same rows edit environment defaults or project overrides depending on the
project crumb.

The Project category, shown while a project is selected, holds the project's name, icon, actions,
checkouts and removal. Actions belong to a project: editing them creates the project's own list
on each selected environment, and reset returns to the environment's shared list. A project's
`specweave-studio.json` actions can be imported there.

Settings a repository can also declare in `specweave-studio.json`, such as the workspace for new threads,
resolve in one order: a project override, then the environment setting, then `specweave-studio.json`, then the
built-in default. Leave a setting on **Inherit** to let the next tier decide.
Browser access changes apply when an agent session next starts.

New worktrees initialize git submodules recursively. If that step is slow because the repository
declares many nested submodules, set **Submodules** in **Settings → Projects → Threads** (with the project
selected to override it there) to **Top level only** to stop at the ones the repository declares
itself, or **Skip** to leave them for a setup script. It resolves in the same order as the
workspace default: a `"worktreeSubmodules"` value in the `specweave-studio.json` of the branch being checked out
applies when the project and environment are both on **Inherit**.

## Worktree location

New worktrees go in the `worktrees` folder of the Persi home directory. To put them somewhere else,
such as another drive, set **Settings → Machines → Storage → Worktree location** to an absolute path like
`D:\worktrees` or `~/worktrees`. The setting is per machine. Existing worktrees stay where they
are, and cleanup covers both the default folder and the custom one.

## Storage cleanup

Open **Settings → Machines → Storage** to enable automatic cleanup on one machine or all connected
environments. Policies are off by default and run on the server at startup, when changed, and
hourly. Offline machines keep their existing policies.

Select a project to set **Automatic worktree cleanup** to **Inherit**, **Off**, or **Custom**.
Inherit follows each machine's rules; Off keeps that project's worktrees until you remove them
manually. Custom applies separate worktree rules to the selected project or checkout. Browser
captures and log retention remain machine-wide.

Worktrees can be removed after a chosen number of inactive days, after merging, or when they
have no commits beyond the default branch. These rules only remove worktrees of resolved or
archived threads. A folder that an open thread uses, contains or sits inside is always kept. Only
Persi-managed worktrees are eligible. Active sessions, shared worktrees, uncommitted
changes, and ignored files other than `node_modules` prevent removal. Branches and thread
history stay; starting another turn recreates the checkout.
Merge cleanup requires the commits to be included in the remote default branch, so squash merges
may need the inactivity rule instead.

Enable **Delete worktrees with deleted threads** to remove safe worktrees after their last
thread is deleted, including archived threads and worktrees left by earlier deletions. The
server waits for sessions and terminals to stop and retries skipped worktrees after restart.
Existing prompts for deleting a worktree manually remain available when this policy is off.

Browser captures and rotated logs have separate retention periods. Expired capture links stop
working. Current logs, message attachments, and browser profiles are kept.

## Project icons

Select the project and open Project to choose an icon, emoji, monogram, or image. The choice applies to
every checkout in the project group and appears on connected clients. Choose **Automatic** to let
Persi detect an icon again.

Choose **Monogram** in the icon picker to set one or two letters or numbers and a color.

When no image is found, web and desktop show a two-character monogram with a color
from the icon palette, derived from the saved project name. For example, `Nebula` becomes `NA`,
`Silver Orchard` becomes `SO`, and `M7 Forge` becomes `M7`.

## Keep upstream information current

In Source Control, enable **Refresh upstreams at startup** to fetch upstream refs when Persi starts.
Choose an environment default or a project override. The mobile Source control settings expose the same choice.

Background refresh never moves HEAD, modifies files, or merges branches. Use **Pull** to update a checkout;
Pull remains fast-forward-only and refuses diverged history. The saved `defaultAutoPull` key remains for compatibility.
See [Workspaces, branches and storage](../studio/workspaces-and-consolidation.md) for local mode, worktree costs and cleanup safeguards.

## Models for one project

Open a project's settings and choose **Models** in the side list. A project follows the model
setup of the machine it runs on, part by part: the Daily and Complex tracks, the reviewer order,
automatic review, review depth, what happens when a limit hits, and the advisor. While nothing is
changed the page shows **Using your global setup** and one line per part with a **Global** chip.
A change in **Settings > Models** applies to the project at once.

Turn on **Customize for this project**, then press **Customize** on the part you want to change.
The editor opens with the global value; nothing is saved until you change it. A changed part
shows **This project**, the global value beside it, and **Reset to global**. It is saved on every
connected machine that holds the project, and it no longer follows changes made in global
settings. Turning **Customize for this project** off resets every part after one confirmation,
with Undo.

**An empty Complex track.** Remove the last model from Complex, here or in **Settings > Models >
Tracks**, and the track has no models. The card says **No models** and offers **Use the built-in
order** to bring the built-in models back. Adding a model ends the empty state. The switch **Use
Daily when Complex has no model** is on by default. While it is on, hard work starts on the first
Daily model that can take it when Complex is empty or none of its models can run. Free models and
sources billed per use are skipped. When it is off, hard work does not start until you add a
Complex model, turn the switch on, or name a model. The project's Complex list and the switch are
its own separately: a project can keep the machine's list and turn the switch off. **Reset to
global** on the Complex track resets the list, the empty state and the switch together. Only Complex
can be empty; removing the last Daily model brings back the built-in Daily order.

**Automatic review** has three choices: **Follow global**, **On** and **Off**. It covers threads
a person starts, work they hand to workers, and any thread whose own review is On. Work a routine
started is not covered.

Global settings are kept per machine. When machines differ, the row names them and links to
**Settings > Models**, where one setup can be shared with all of them. A machine that is offline
is named after a save and keeps its old value until it is connected again.

The coordinator model and **New threads use** are always the project's own. **Settings >
Projects > Project > Overrides** lists each changed part on its own row.
