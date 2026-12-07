# SpecWithCode Mods

Mods customize the workbench: they add command palette entries, a short status in the sidebar, toasts, and panes. They are shaped like [Claude Code mods](https://code.claude.com/docs/en/plugins/mods/overview): one module exports `register(on)`, and every hook is `($, e, next)`.

A mod belongs to a SpecWithCode host. Every client of that host (browser, desktop app) runs the same approved mods. In this first version clients run the mods of their primary environment only.

## Install a mod

1. Check it: `specweave-studio mods validate path/to/my-mod`. It prints the mod's permissions and a content hash, or what is wrong.
2. Copy the folder into the host's mods folder, `<studio home>/userdata/mods/<name>/`. `specweave-studio mods list` prints that folder and each mod's status.
3. Open **Settings > Mods**, read what the mod asks for, and approve it. The dialog shows the same content hash as the validate command.

A mod runs only after you approve its exact contents. Editing `mod.json` or the module afterwards pauses the mod ("Changed, paused") until you approve again. **Turn off** stops a mod without deleting it. Approvals are stored in `<studio home>/userdata/mod-approvals.json`, outside the mods folder, so a mod cannot approve itself.

Twenty starter mods ship in [`examples/mods`](../../examples/mods). Each is one `mod.json` and one `register.js`, asks for the fewest permissions it can, and says something useful before any data arrives.

| Reads                | Mods                                                                                                                                                                                                      |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Usage limits         | `quota-gauge` (how full each limit is, with the fullest provider in the sidebar), `headroom` (which provider has the most room), `quota-trend` (a line since the app started), `reset-countdown` (toasts) |
| Sessions             | `needs-me` (a sidebar count of sessions waiting on you), `fleet-board` (working, waiting and idle), `stale-sessions` (untouched for days)                                                                 |
| Git                  | `pr-radar` (linked pull requests, failing checks first), `checks-watch` (a toast when checks turn), `branch-hygiene` (behind, ahead or uncommitted)                                                       |
| SpecWeave            | `increment-standup`, `increment-progress`, `blocked-tasks`, `ready-to-close`, `verify-watch`, `ac-trace-lint`                                                                                             |
| Several of the above | `morning-brief` (what needs you, failing checks, blocked tasks and usage in one pane), `project-pulse` (one row per project)                                                                              |
| The open session     | `artifact-shelf` (what it produced, by kind)                                                                                                                                                              |
| Nothing              | `focus-timer` (a 25 minute timer; it asks for no permissions)                                                                                                                                             |

A mod has no storage, so `quota-trend` and `checks-watch` keep what they have seen in memory and start over when the app restarts. `node scripts/studio-mods/verify-examples.mjs <report-dir>` validates every example, runs it headless in the sandbox with empty data, with a small fixture and with every list at its cap, saves a picture of each main pane, and runs the cases in `example-cases.mjs`: readings the host can send that a fixture does not hold (a signed-out provider that still carries its last readings, the same increment id in two projects) and behaviour over hours.

## Write a mod

```
my-mod/
  mod.json
  register.js
```

`mod.json`:

```json
{
  "name": "my-mod",
  "version": "0.1.0",
  "description": "What it does, in one line",
  "main": "./register.js",
  "permissions": ["threads:read"]
}
```

The name must match the folder: lowercase letters, digits and dashes. The module is one plain JavaScript file (no imports) of at most 256 KB. It runs in a worker, so it has timers but no `document` or `window`, and top-level `await` is not available.

`register.js`:

```js
export function register(on) {
  let count = 0;
  on("app.start", ($, e, next) => {
    $.command.register({ name: "count", description: "Open the counter" });
    return next(e);
  });
  on("command.run", { name: "count" }, ($) => $.ui.open({ id: "counter", title: "Counter" }));
  on("ui.render", { component: "Pane", requestId: "counter" }, () =>
    h(
      "Box",
      { direction: "row", gap: 2 },
      h("Text", { tone: "strong" }, `Pressed ${count}`),
      h(
        "Button",
        {
          onPress: () => {
            count++;
          },
        },
        "Press",
      ),
    ),
  );
}
```

`on(event, matcher?, hook)` adds a hook. A matcher is an object whose keys must equal the event's fields. A hook that returns without calling `next` answers for itself; `next({ ...e, x })` passes a changed event on.

### Events

| Event               | Fields                                        | Notes                                              |
| ------------------- | --------------------------------------------- | -------------------------------------------------- |
| `app.start`         | `surface` (`web` or `desktop`), `permissions` | Once, when the mod starts                          |
| `command.run`       | `name`                                        | The user picked one of the mod's palette commands  |
| `ui.render`         | `component: "Pane"`, `requestId`              | Return a tree for an open pane                     |
| `threads.changed`   | `threads`                                     | Needs `threads:read`; sent when sessions change    |
| `specweave.changed` | `increments`, `truncated`                     | Needs `specweave:read`; sent when progress changes |
| `usage.changed`     | `providers`, `truncated`                      | Needs `usage:read`; sent when a reading changes    |
| `git.changed`       | `projects`, `truncated`                       | Needs `git:read`; sent when a project changes      |
| `artifacts.changed` | `threads`, `truncated`                        | Needs `artifacts:read`; sent when the list changes |

Open panes redraw after every event and after a button press.

### `$`

| Call                                                             | What it does                                                             |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `$.command.register({ name, description })`                      | Adds a palette entry (up to 16)                                          |
| `$.ui.status(text)`                                              | Short sidebar status (40 characters); `undefined` clears it              |
| `$.ui.status(stats)`                                             | Counts as sidebar icons; see Stats                                       |
| `$.ui.toast(text)`                                               | A toast; at most three per ten seconds                                   |
| `$.ui.open({ id, title })`, `$.ui.close(id)`, `$.ui.redraw(id?)` | Panes (up to four per mod)                                               |
| `$.threads.list()`                                               | Needs `threads:read`                                                     |
| `$.threads.open(id)`                                             | Needs `threads:open`; only within five seconds of the user using the mod |
| `$.specweave.list()`                                             | Needs `specweave:read`; the same summary `specweave.changed` carries     |
| `$.usage.summary()`                                              | Needs `usage:read`; the same summary `usage.changed` carries             |
| `$.git.summary()`                                                | Needs `git:read`; the same summary `git.changed` carries                 |
| `$.artifacts.list()`                                             | Needs `artifacts:read`; the same summary `artifacts.changed` carries     |
| `$.mod()`                                                        | The mod's name, surface and permissions                                  |

### Stats

Report counts as a list instead of text. Each stat is a glyph and a count in the sidebar: its label and detail are the tooltip, and pressing it runs `onPress`. An icon exists only while its count is above zero. A count must open exactly what it counts and match something the user can see. `needs-me` counts sessions waiting on you, which the sidebar lists, and pressing its count opens exactly those. The SpecWeave and Git examples count tasks, increments, branches and pull requests, which the sidebar never lists, so they open from the palette and report no count.

```js
$.ui.status([
  {
    glyph: "blocked", // blocked, verify, gap, waiting or ready
    count: 8,
    label: "Blocked", // 40 characters
    detail: "Tasks in open increments marked blocked.", // part of the tooltip, 160 characters
    onPress: () => $.ui.open({ id: "blocked", title: "Blocked tasks" }), // optional
  },
]);
```

A mod names a glyph and never ships artwork; the host picks its color and order. A mod sends up to eight stats, and one with an unknown glyph, no label or a count that is not a positive whole number is dropped. A list with nothing left clears the status.

### UI trees

`h(type, props, ...children)` builds a tree. The workbench draws it with its own components, so a mod's UI follows the theme. Elements: `Box` (`direction: "row" | "column"`, `gap: 0-6`), `Text` (`tone: default | muted | strong | success | warning | danger`, `mono`), `Button` (`onPress`, `variant: default | outline | ghost`, `disabled`). Strings and numbers are text. Other elements and props are dropped; text is never rendered as HTML. A tree holds at most 400 nodes, 12 levels deep, 2000 characters per text and 8000 characters of text in total; a tree over a limit is not drawn, so keep long lists short.

Four elements show data. They take their content from props, and any children other than a Badge's text are ignored.

| Element     | Props                                                                | Notes                                                                         |
| ----------- | -------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `Badge`     | `tone`                                                               | Its text children are the label, up to 80 characters; each child is one node  |
| `Progress`  | `value` (0 to 1), `label`, `tone`                                    | A value outside the range is clamped; anything that is not a number is 0      |
| `Sparkline` | `values` (numbers), `label`, `tone`                                  | The newest 120 finite numbers are drawn; the label is read by screen readers  |
| `Table`     | `columns` (texts), `rows` (arrays of cells, or `{ cells, onPress }`) | Up to 12 columns; a cell is text or a `Badge`, anything else is an empty cell |

```js
h("Table", {
  columns: ["Provider", "Used"],
  rows: providers.map((provider) => ({
    cells: [provider.name, h("Badge", { tone: "warning" }, `${provider.usedPercent}%`)],
    onPress: () => {
      picked = provider.name; // optional; the whole row becomes pressable
    },
  })),
});
h("Progress", { value: 0.82, label: "Weekly: 82%", tone: "warning" });
h("Sparkline", { values: history, label: "Usage over time", tone: "success" });
```

A table counts toward the tree's limits like any other part of it: one node for the table, one per column, one per row and one per cell, so a table of five columns holds about 65 rows. A Badge is one node plus one per child. A Sparkline keeps each point between -1e15 and 1e15. A table row with `onPress` can be reached with Tab and pressed with Enter or Space. Header, cell, badge and label text all count toward the 8000 characters. The host draws the line of a Sparkline and the bar of a Progress from the numbers alone; a mod never supplies a color, a size, a style or a link.

### Permissions

| Permission       | Grants                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `threads:read`   | Session titles, project names, state and attention on this host. Never messages, files or paths                                                                                                                                                                                                                                                                                                                                                                     |
| `threads:open`   | Opening one of those sessions, right after the user used the mod                                                                                                                                                                                                                                                                                                                                                                                                    |
| `specweave:read` | SpecWeave increments of this host's projects: titles, status, acceptance criteria, task titles, task state and the last verify result. Never files, paths, spec prose, who claimed a task, evidence or commands                                                                                                                                                                                                                                                     |
| `usage:read`     | Each provider that is on: its kind ("Claude", "Codex", and "Claude 2" for a second sign-in), whether it is signed in, how full its quota windows are and when they reset. Never the name you gave the provider, the account, its email or login, the plan, credits, tokens or any account identifier                                                                                                                                                                |
| `git:read`       | The branch names and pull request titles of every project on this machine: each project's title, its branch, how far it is ahead and behind, how many files changed, and the number, title, state and checks of the pull requests linked to its sessions. Branch names and pull request titles are your words about your work, in every project, not only the one that is open. Never file names, paths, diffs, remotes, URLs, repository names, commits or authors |
| `artifacts:read` | The titles and kinds of what the session open in this window produced. The session's own title only when the mod also has `threads:read`. Never paths, URLs or parts of one, contents, the messages that named them, or anything of a personal assistant session                                                                                                                                                                                                    |

### SpecWeave progress

With `specweave:read` a mod sees the increments under `<project>/.specweave/increments/` of every project on the host that is not archived: open ones, plus those closed in the last seven days (up to 25 per project and 60 in all). The server reads `metadata.json`, `spec.md` (or an older increment's `tasks.md`), `ledger.jsonl` and `reports/verify.json`; it never runs the SpecWeave CLI and never writes. Task state follows the ledger's rules: a claim older than two hours is `stale`, and done or skipped is final. The summary is re-read every 30 seconds while such a mod runs.

```ts
{
  increments: Array<{
    project: string; // the SpecWithCode project's title
    id: string; // "0894-consolidate-agent-skills"
    title: string | null;
    status: string; // metadata.json status: active, planned, completed...
    updatedAt: string | null;
    readable: boolean; // false when no tasks could be read
    criteria: Array<{ id: string; text: string }>;
    tasks: Array<{
      id: string;
      title: string;
      status: "planned" | "claimed" | "stale" | "done" | "released" | "skipped" | "blocked";
      criteria: string[]; // AC ids the task cites
      changedAt: string | null; // when the ledger last changed it
      note: string | null; // block or skip reason
    }>;
    malformedLedgerLines: number;
    verify: { ok: boolean; ranAt: string } | null;
  }>;
  truncated: boolean;
}
```

### Usage, Git and artifacts

Each summary is built and bounded by the host, and a mod never chooses what is read: none of the three calls takes input. Every text is cut to a fixed length and every list to a fixed size; `truncated` says that more existed.

```ts
// $.usage.summary() and usage.changed, re-read every 60 seconds
{
  providers: Array<{
    // up to 24, those that are on
    name: string; // the provider's kind, numbered when there are several: "Claude", "Claude 2"
    signedIn: boolean | null; // null when the last check could not tell
    usedPercent: number | null; // the fullest window, 0 to 100
    resetsAt: string | null; // ISO time that window resets
    windows: Array<{
      // up to 8
      kind: "session" | "weekly" | "monthly" | "other";
      label: string;
      usedPercent: number;
      resetsAt: string | null;
    }>;
  }>;
  truncated: boolean;
}

// $.git.summary() and git.changed, re-read every 30 seconds
{
  projects: Array<{
    // up to 20: your projects on this host that are Git repositories
    project: string; // the SpecWithCode project's title
    branch: string | null; // null on a detached head
    ahead: number;
    behind: number;
    changedFiles: number; // a count; the files are never named
    pullRequests: Array<{
      // up to 12, open ones first
      number: number;
      title: string;
      state: "open" | "closed" | "merged";
      draft: boolean;
      checks: "passing" | "failing" | "pending" | null;
    }>;
    unreadPullRequests: number; // linked pull requests the app has not read yet
  }>;
  truncated: boolean;
}

// $.artifacts.list() and artifacts.changed
{
  threads: Array<{
    // the session open in this window, when it is on this host
    thread: string; // its title, or "Open session" without `threads:read`
    artifacts: Array<{ title: string; kind: string }>; // up to 40, newest first
  }>;
  truncated: boolean;
}
```

Usage comes from the readings the host already shows in its own usage bars; nothing is fetched for a mod. A provider is named after its kind from a fixed list, and a second one of the same kind gets a number; the name you typed for it ("Claude - Work") is never read. An agent from the ACP registry is "ACP Registry", whichever agent it is.

A Git read never leaves the machine, never asks a pull request host anything and changes nothing in the app. It covers each project's own folder, not the worktrees of its threads, and leaves out archived projects, the personal assistant and projects a check or an agent made for itself. Each folder is asked one thing, `git status`, with Git's own fetching of missing objects turned off: the branch, a count of changed files, and ahead and behind against the upstream ref as it was last fetched. Nothing is fetched, so those two numbers are as old as the last fetch, and a branch with no upstream has neither. It is not the app's own status read, so no cache is dropped and no window is told anything. Pull requests are those linked to the project's threads, as the app last read them for its own use; one it has not read yet is counted in `unreadPullRequests` and not looked up. The same number in two repositories is two pull requests. `truncated` is true when a project or a pull request was left out. Folders that are not repositories take no place among the 20, and at most 60 folders are looked at in one read.

Artifacts are files, pages, documents and links the open session's replies name: `kind` is one of `image`, `video`, `audio`, `html`, `markdown`, `pdf`, `sheet`, `whiteboard`, `form`, `code`, `file`, `link` or `native`. A file's title is its name without its folders. A link's title is the label the reply gave it when that label is plain words; a link with no label, or with a label that holds an address, a host or file name, a numbered or local host with or without a port, `?`, `#`, `@` or a folder, is titled "Link". Relative files are found from the session's working copy, or from its project's folder when it has none. A host from before these summaries answers each call with an error that says to update it.

## Security

Each approved mod runs in its own `<iframe sandbox="allow-scripts">` without `allow-same-origin`, so it has an opaque origin: no workbench DOM, cookies, storage, session or credentials. The frame's content policy is `default-src 'none'` with inline scripts only, which blocks every fetch, WebSocket, image, frame and form.

The mod's code does not run in that frame. A frame can navigate itself (`location.href = …`, a link click, a meta refresh) and no content policy directive prevents it, so code in the frame could carry data out in a URL. The frame only holds a bridge that starts the mod in a dedicated worker and relays its messages. A worker has no document and cannot navigate; it inherits the frame's policy, so its fetches are blocked as well. Network constructors such as `fetch`, `XMLHttpRequest` and `WebSocket` are also removed from the worker and its prototypes before the mod runs. If a mod frame ever loads a second document, the workbench stops that mod. The only way out is `postMessage` to the workbench, which checks every message, bounds every text, and enforces permissions itself.

Only a person's own session can approve a mod: the app on this machine, a window or phone paired with it, or an approved SpecWithCode Connect device. An agent, a routine, the command line and another machine's key are refused, even when they know the mod's name and fingerprint. A window opened with the service's startup link cannot approve either: Settings > Mods tells it to use the desktop app or to pair a window or phone first. Turning a mod off stays open to all of them.

The server reads a mod only from a real folder inside the mods folder. A link in the mods folder (to a folder, to a file or to nothing), or a linked `mod.json` or module, is listed as invalid and never runs, so the fingerprint you approve is always the fingerprint of the files in that folder.

A mod can never answer approvals, grant folder access, choose accounts, change settings or start a provider turn; none of those calls exist. The server only reads and hashes mod files; it never runs them.

`node scripts/studio-mods/verify.mjs <report-dir>` checks all of this headless against a freshly built server in a private home, including a probe mod that tries to reach the network and to navigate.
