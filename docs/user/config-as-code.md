# Config as code

A machine's Persi setup can live in one checked-in file, `.specwithcode/workspace.yaml`: its projects, model tracks, routines, connections and skills. Three commands work on it:

| Command               | What it does                                                              |
| --------------------- | ------------------------------------------------------------------------- |
| `specwithcode export` | Writes the file from this machine as it is now                            |
| `specwithcode plan`   | Shows what differs between the file and this machine, and changes nothing |
| `specwithcode apply`  | Makes this machine match the file                                         |

The file is written in Persi's own terms and names models as `<provider>/<model>`, so one file can put Claude, Codex, Gemini and any other provider you have signed in side by side. Nothing in it belongs to one vendor.

The commands talk to the app running on this machine. They add nothing to the app: every change goes through a route, tool or call the app already offers, so the app's own checks, limits and Team rules apply to a change made from the file exactly as they do in Settings.

![A terminal session: export writes the file, an edit adds tracks and a signed webhook routine, plan lists the changes, apply makes them, a second plan reports no changes, and removing a protected routine is refused.](../../assets/readme/config-as-code.gif)

## Start from a machine you already set up

```bash
cd ~/work/shop
specwithcode export        # writes .specwithcode/workspace.yaml
specwithcode plan          # No changes. This machine matches .specwithcode/workspace.yaml.
```

`export` includes the projects whose folder is inside this repository, and this machine's model tracks. `--all` includes every project on the machine, `--out <file>` writes somewhere else, and `--out -` prints the file. It refuses to replace a file that is already there unless you pass `--force`.

Applying an export to the machine it came from changes nothing. From there, edit the file, read the plan, apply it and commit it.

## The file

```yaml
version: 1
target:
  environmentId: 56faba07-5590-4952-be4c-ece1b853b30d

tracks:
  daily:
    - codex/gpt-6.2
    - antigravity/gemini-4-neon
  complex:
    - model: claudeAgent/claude-opus-5-5
      ultracode: true
      options:
        reasoningEffort: high
  review:
    - muse/muse-wonder-1.0

skills:
  installScope: project

teamRules: .specwithcode/team-rules.json

projects:
  - name: Shop
    folder: .
    worktrees: true
    tracks:
      daily: [codex/gpt-6.2]
    connections:
      - id: github
        command: npx
        args: [-y, "@modelcontextprotocol/server-github"]
        env:
          GITHUB_TOKEN: env:SHOP_GITHUB_TOKEN
        allowedTools: [search_issues]
    skills:
      - sw-review
      - name: copywriting
        repo: acme/skills
    routines:
      - name: Disk watch
        prompt: Report which folders grew the most since yesterday.
        every: 30m
        check: test "$(df -P / | awk 'NR==2 {print $5+0}')" -gt 90
      - name: Weekly summary
        prompt: Summarise this week's merged pull requests.
        at: "09:30"
        weekdays: [mon]
        model: codex/gpt-6.2
      - name: PR review
        prompt: Review {{body.pull_request.html_url}}
        webhook:
          signature:
            header: x-hub-signature-256
            prefix: sha256=
            secretRef: env:GITHUB_WEBHOOK_SECRET
```

| Key                      | Meaning                                                                                                                                           |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `target`                 | The machine this file is for. See [the target guard](#the-target-guard)                                                                           |
| `tracks`                 | This machine's Daily, Complex and Review tracks, each an ordered list. A track left out is not managed; an empty list is the app's built-in order |
| `skills.installScope`    | Where a new skill installs: `project` or `user`                                                                                                   |
| `teamRules`              | The repository's Team rules file. `plan` checks the manifest's models and connections against the rules in force for this repository              |
| `projects[].folder`      | The project's folder: absolute, or relative to the repository root (`.` is the root). A project is recognised by its folder, so `name` can change |
| `projects[].worktrees`   | Whether new threads start in their own worktree                                                                                                   |
| `projects[].tracks`      | The project's own tracks. A track left out follows the machine's                                                                                  |
| `projects[].connections` | The project's MCP connections: the command to run, its arguments, the variables it is given and the tools agents may call                         |
| `projects[].skills`      | Skills the project needs. A missing skill with a `repo` is installed from that connected skill repository; without one, `plan` reports it         |
| `projects[].routines`    | Routines that run in a thread of their own. One trigger each: `every`, `at` (with `weekdays` or `monthly`), `once`, `manual: true` or `webhook`   |
| `deletionProtection`     | On a project or a routine. See [deleting](#deleting-takes-two-applies)                                                                            |

In `tracks`, `complex: []` is always the built-in order. A manifest cannot write a Complex track that is empty by choice or the **Use Daily when Complex has no model** switch; set both in **Settings > Models > Tracks**. A Complex track emptied there shows in `plan` as `complex: []`, and applying the manifest leaves it empty and keeps the switch. A manifest that sets Complex models ends the empty state.

A model row is `<provider>/<model>` as text, or a mapping with `model`, `ultracode` and `options` when it carries options. The provider is the name the app shows for a provider instance; `plan` lists the ones this machine has when a row names one it lacks.

An unknown key is an error that names its place in the file. A typo never becomes a setting that is silently ignored.

## Plan and apply

```bash
specwithcode plan
```

```text
~ this machine's model tracks
    daily: the built-in order -> codex/gpt-6.2
~ routine "Disk watch" in Shop
    trigger: every 30m -> every 1h
+ routine "PR review" in Shop
    signed webhook
    signing secret: written from env:GITHUB_WEBHOOK_SECRET (the value is never shown)

Plan: 1 to create, 2 to change, 0 to delete.
```

`+` creates, `~` changes and `-` deletes. `plan` exits 0 when nothing differs, 2 when changes are pending and 1 when the file or a check is refused, so a CI job can fail on drift:

```bash
specwithcode plan || echo "this machine has drifted from the file"
```

`apply` prints the same plan and then makes the changes in order. If the app refuses one, `apply` stops there, says which change it was and how many ran before it, and exits 1. Run it again after fixing the cause: it plans from what the app has now and continues.

`--file <path>` reads another manifest. `--json` prints the plan as data.

## The four guardrails

### The target guard

The file names the machine it is for. `export` writes this machine's id. `plan` and `apply` compare it with this machine's own id before they open any connection to the app, and refuse a file for another machine:

```text
This file is for the machine 56faba07-…, and this machine is 9c1e44d2-…. Nothing was read or changed.
```

The only way around it is the word `unchecked` in the file (`target: unchecked`, or `export --unchecked`), for a file meant to be applied on any machine. There is no flag or environment variable for it, and every run with an unchecked target says so.

### Secrets only by reference

The file never holds a secret. It names where `apply` finds one on the machine:

```yaml
secretRef: env:GITHUB_WEBHOOK_SECRET # an environment variable of the command
secretRef: file:.secrets/webhook # a file, relative to the repository root
```

A manifest with a secret value in it (a `secret:`, `token:` or `value:` key, or a connection variable set to anything but a reference) is refused when it is read, with the place of the field and without printing the value.

`apply` reads a referenced secret only when a change needs it: when the routine or connection is created, when the reference changes, or when you raise `secretVersion` to rotate it. `plan` looks at the same references, and only those, to tell you when one cannot be read. The value goes to the app's own secret store. It never appears in plan output, `--json`, the state file or an error. The app never returns a stored secret, so `export` writes a reference name for you to point at your own source, and an export applied as it is reads no secret at all.

When a connection's command, arguments or variables change, the app drops the values stored for it, so that a token given to one command never reaches another. The plan shows those values being written again.

### Deleting takes two applies

A project and a routine are protected unless the file says `deletionProtection: false`. Removing a protected entry from the file does not delete it:

```text
Refused: projects[0].routines: routine "Disk watch" is protected, so removing it from the file does not delete it. Put it back with deletionProtection: false, apply, then remove it.
```

A refusal stops the whole run: nothing else in that plan is applied. To delete, set `deletionProtection: false` on the entry and apply; then remove the entry and apply again. Deleting a project removes its routines and connections from the app. The folder and its files stay.

A project that still has threads is a third step. Deleting it deletes those threads, so `apply` stops there and says so until you run `specwithcode apply --delete-threads`. The app still refuses while one of those threads is working.

A run that stops part way records only the changes it made. Lowering `deletionProtection` in a run that fails does not count as the first apply.

Only what an earlier `apply` managed can ever be deleted. A routine or project that was never in the file is left alone, and the plan says how many there are.

A connection removed from the file is turned off (revoked) and its stored values removed. A project's own track removed from the file goes back to following the machine's.

### Wiring checks at plan time

`plan` reports what would fail or misbehave once applied, each with its place in the file:

- a track or routine naming a provider this machine does not have;
- a model or connection the Team rules in force for the repository forbid;
- a skill that is not installed and names no repository to install it from;
- two projects with one folder or name, two routines with one name, a repeated connection id;
- a project folder that does not exist on this machine;
- a secret reference that cannot be read, when a change needs it;
- a GitHub guard on a webhook with no signature check.

These are errors, and `apply` changes nothing while one stands. Warnings do not stop it: a webhook routine on a machine with no public address (before the machine has any webhook routine the plan cannot tell, and says that instead), a `once` time already past, an allowed tool the connection did not offer when the app last checked it.

## What `apply` remembers

The app has no field that says a routine came from the file or that its owner allowed deleting it. `apply` keeps that memory in one small file per machine in its own data folder (`<data folder>/config-as-code/<environment id>.json`, or `--state <path>`): which entries it manages, their ids, their protection, and the text of their secret references. It holds no secret value.

With no state, for example on a new CI runner, nothing is ever deleted: entries that match what the app has are adopted as they are, and removals are ignored. Keep the state file with the machine, not in the repository.

## Limits

- Each machine applies its own file. The commands do not take `--url`: model tracks, connections and skills are not reachable with a token for another machine.
- A routine runs on the machine it is applied on.
- A routine is recognised by its name. Renaming one in the file creates a new routine; add `id:` (from `routine list`) to rename in place. `export` adds `id` only where two routines share a name.
- Routines tied to one thread are left out of an export; the file describes routines that run in a thread of their own.
- Skills are install-only. Removing a skill from the file reports nothing and uninstalls nothing, and `export` does not list installed skills.
- Team rules are checked, never written. The machine's own rules file is owned by an administrator, and the repository's file is already checked in. Committed repository rules take effect from the default branch's remote-tracking ref, so a rules edit in the same branch is checked for form only until it lands.
- Provider sign-ins, accounts and everything else in Settings are not in the file.
