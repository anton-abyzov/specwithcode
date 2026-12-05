# The command line

`specwithcode` is SpecWithCode driven from a terminal. The command that the desktop app installs runs the app's own copy of the tool, so it is always the same version as the app. It talks to the app that is already running. It is not a second copy of SpecWithCode, and it needs no separate sign-in.

You need it to add or join a machine over SSH or on a server with no screen, to link Connect from a terminal, to pair a phone, to check the background service, and in scripts and agents. You do not need it for anything you do in the app's own windows.

## Install it from the app

Open **Settings > Machines > Command line** and choose **Install command-line tool**. The last step of first-run setup offers the same button.

What installing changes on disk, with no administrator password:

| System                   | What the app writes                                                                                                        |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| macOS and Linux (`.deb`) | `~/.local/bin/specwithcode`, a link to the command inside the app                                                          |
| Linux AppImage           | `~/.local/bin/specwithcode`, a small launcher that opens the AppImage and runs the command inside it (AppImages need FUSE) |
| Windows                  | `%LOCALAPPDATA%\SpecWithCode\bin\specwithcode.cmd`, and that folder added to your user `PATH`                              |

Open a new terminal window afterwards and check it:

```bash
specwithcode --version
```

### When the folder is not on PATH

macOS does not put `~/.local/bin` on a terminal's `PATH` by default. When a new terminal would not find the command, the card says so and offers two ways forward:

- **Add it to `<file>`** appends one line to your shell's startup file, marked `# Added by SpecWithCode`. The app only edits the file after you click: `~/.zprofile` for zsh on macOS (`~/.zshrc` on Linux), `~/.bash_profile` for bash on macOS (or `~/.profile` when that is the file bash reads; `~/.bashrc` on Linux), and its own `~/.config/fish/conf.d/specwithcode.fish` for fish.
- Or copy the line and add it yourself:

```bash
export PATH="$HOME/.local/bin:$PATH" # Added by SpecWithCode
```

The card checks the kind of shell a new terminal window starts: a login shell on macOS, an interactive non-login shell on Linux (which reads `~/.bashrc`). A Linux login shell, such as an SSH session, reads `~/.profile` instead; most distributions' default `~/.profile` already adds `~/.local/bin` when that folder exists.

On Windows, a new terminal window picks up the user `PATH` change. If the `PATH` step did not happen, the card shows **Add to PATH** to try it again. A `.cmd` command cannot pass every argument through untouched: an argument with `%NAME%` in it, or with an embedded double quote, may arrive changed. Use PowerShell quoting or put such values in a file.

## Updates, moves and repairs

Updates keep the command current: it points at the app's location, not at a version. If the app moves (for example from Downloads into Applications) or an old copy is deleted, the app points the command at itself the next time it opens. The card shows **Repair** for a command that points at a copy of the app that is gone, and **Use this copy** when it runs a different copy that still exists.

The app does not install the command while it runs from a disk image (any read-only volume) or a translocated folder. Move SpecWithCode to Applications first.

Before it replaces or deletes its own command, the app checks the file is still the one it looked at. If something else was put there in the meantime, it stops and changes nothing.

## What the app never touches

- A `specwithcode` launcher that `install.sh` or the fleet installer wrote. That install keeps its own command up to date, so the card says so and leaves it.
- Any other file or link at the same path.
- Another `specwithcode` earlier on your `PATH`, such as an npm global install. The card names it, so you know which one a terminal runs.

## Remove it

**Remove** on the same card deletes the app's command and the `PATH` change the app made: the marked line in every shell startup file it knows (even if you changed shells since), the app's two lines in the fish file (the file goes only if nothing else is left in it), or the Windows user `PATH` entry. It leaves `~/.local/bin` and everything else in it. If a startup file cannot be changed, for example because it is read-only, the card says which file still has the marked line so you can delete it yourself.

## Common commands

| Task                                             | Example                                                                   |
| ------------------------------------------------ | ------------------------------------------------------------------------- |
| Show the version                                 | `specwithcode --version`                                                  |
| Make a line to add this machine to your main one | `specwithcode fleet invite --coordinator '<main-machine-environment-id>'` |
| Add a machine from its line                      | `specwithcode fleet add '<line>'`                                         |
| Link this machine to Connect                     | `specwithcode connect link`                                               |
| Pair a phone                                     | `specwithcode pair`                                                       |
| Check the background service                     | `specwithcode service status`                                             |
| Start a thread and wait for its answer           | `specwithcode thread start -m "Fix the failing test" --wait`              |
| See what differs from the checked-in setup file  | `specwithcode plan`                                                       |
| Full reference                                   | `specwithcode --help`                                                     |

## Threads, worktrees and routines

A shell script, a CI job or an agent outside the app can do what an agent inside a thread does. These commands talk to the app running on this machine and need nothing else set up. Each one calls the same tool an agent in a thread calls, so the same limits and refusals apply.

```bash
# Start a thread in the project that holds this folder, in its own worktree, and watch it work.
specwithcode thread start -m "Add a /health route with a test" --worktree add-health-route --follow

# Pick the project and the model.
specwithcode thread start --project "Shop API" --model claudeAgent/claude-opus-5-5 --effort high -m "Review the open migrations"

# Message a thread. A running thread is steered; an idle one starts a turn.
specwithcode thread send <thread> "Also cover the empty-cart case"
specwithcode thread steer <thread> "Use pnpm, not npm"
git diff | specwithcode thread send <thread> -

# List, read, wait and stop.
specwithcode thread list --open
specwithcode thread show <thread>
specwithcode thread wait <thread-a> <thread-b> --timeout 30m
specwithcode thread follow <thread>
specwithcode thread stop <thread>
```

| Command                                             | What it does                                                                                            |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `project list`                                      | Projects with their ids, titles and folders                                                             |
| `thread start`                                      | Start a thread: `--project`, `--model <provider>/<model>`, `--effort`, `--mode`, `--plan`, `--machine`  |
| `thread start --worktree <branch>`                  | Run it in a new worktree: `--base <ref>`, `--from-origin`, `--repository <path>`                        |
| `thread send`, `thread steer`                       | Send a message: `--mode auto`, `queue`, `steer` or `restart`; `-` reads standard input                  |
| `thread list`, `thread show`                        | A project's threads; one thread's status, folder and messages (`--activity` adds tool calls)            |
| `thread wait`, `thread follow`                      | Block until threads settle; print messages as they arrive                                               |
| `thread stop`                                       | Interrupt the running turn                                                                              |
| `worktree create --branch <name>`                   | A new branch in its own folder, owned by a new idle thread; prints the folder                           |
| `worktree list <thread>`, `worktree owners`         | Branches and their folders; which threads use a folder                                                  |
| `routine list`, `create`, `update`, `run`, `delete` | Routines: `--every 30m`, `--at 09:30 --weekdays mon,fri`, `--once <date-time>`, `--manual`, `--webhook` |
| `routine create --check "<command>"`                | Run a shell check first and wake the agent only when it exits 0                                         |
| `mcp tools`, `mcp call <tool> key=value`            | List and call any tool the app offers                                                                   |
| `agent-context --json`                              | Every command above and every tool with its arguments, for an agent to read                             |

A thread is named by its id or by the `studio://thread/...` link a command printed. A project is named by its id, its title or its folder; left out, it is the project that holds the current directory.

Add `--json` to any of these for the tool's own result. `--follow` prints text, so it is refused together with `--json`; use `--wait`. Exit codes: 0 done, 1 refused or failed, 2 timed out while waiting. A timeout stops the waiting, never the thread.

```bash
thread=$(specwithcode thread start -m "Bump the patch version" --json | jq -r .threadId)
specwithcode thread wait "$thread" --timeout 20m && specwithcode thread show "$thread" --limit 1
```

`worktree create` needs the project's **Use worktrees** setting on. The app owns the worktree: it belongs to the thread the command prints, and the app's cleanup follows that thread. A worktree made with `git worktree add` has no owner the app knows.

Tools that act on the calling thread (the preview browser, desktop control and devices) answer a caller outside a thread with a refusal, which `mcp call` prints as it is. Give that work to a thread: `thread start -m "Open the preview and check the checkout page"`.

### The whole setup as one file

`specwithcode export`, `plan` and `apply` keep a machine's projects, model tracks, routines, connections and skills in a checked-in `.specwithcode/workspace.yaml`. See [config as code](config-as-code.md).

### How it signs in

For the app on this machine there is nothing to set up. The first of these commands asks the running app for an MCP client token named **SpecWithCode CLI**, valid for 7 days, and keeps it in the app's own secrets folder, readable only by you. It is replaced when it expires or is refused. `specwithcode auth mcp-token list` shows it and `auth mcp-token revoke` ends it. By default it may do what you can do in the app; `--access read-only` (or another permission mode) makes one call ask for less.

For another machine, mint a token there and pass it with the machine's address:

```bash
# On that machine:
specwithcode auth mcp-token create --label "CI" --access auto

# On this one:
export SPECWITHCODE_MCP_URL=https://that-machine.example
export SPECWITHCODE_MCP_TOKEN=<the token>
specwithcode thread list --project "Shop API"
```

Prefer the variables to `--token`: a flag is visible in the process list. See [outside agents](outside-agents.md) for what a token may do.
