# Shared projects

A shared project is one project with a copy on more than one machine: the same
name, one coordinator and one list of threads. Each machine keeps its own
folder, provider sign-ins and files. Nothing is copied between machines except
what the steps below say.

Two projects that point at the same repository are not shared just because
they match. You link them yourself, once, from either machine.

## Roles

Every copy of a shared project has one role. The sidebar shows the project once;
hover its row to see each machine and what its copy does, for example
`M4: coordinator · M3: runs workers`.

| Role            | What it means                                                                                                                                                                                                                                                               |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Coordinator     | One runs, on the machine you kept. The other machine's coordinator conversation becomes read-only history: the kept coordinator does not take it over, so carry over anything it was in the middle of. That copy runs workers once **Allow workers** is on for its machine. |
| Runs workers    | Ordinary threads and workers run here as before. This copy's own coordinator is kept as read-only history and takes no messages.                                                                                                                                            |
| Handoff pending | A coordinator handoff has started and not finished. Reconnect both machines to finish it.                                                                                                                                                                                   |

**Settings > Projects > Project > Machines** lists every copy with its machine, folder and
role.

## Link two copies

Use this when two machines each have their own project for the same work, for
example an EasyChamp folder on the M4 and another on the M3.

1. Connect both machines to the app you are using, with permission to change
   settings and run work (**Settings > Machines**). Both must run a version
   of Persi that can link projects; an older one shows "Update
   Persi on <machine> to link projects."
2. Start the link from any of these, on either machine:
   - **The sidebar.** A project that is the same repository as a project on
     another machine shows **Link** on its row. Point at it to read which
     project and machine it means, and click it. The row's menu (also reachable
     by keyboard) has the same action, **Link with <project> on <machine>…**,
     and **Not the same project**, which stops the offer.
   - **The machine menu** under the message box (the chip with the machine's
     name). A machine whose copy is not linked is listed as "not linked", and
     **This project** offers **Link <machine> to this project…** for each
     other machine that has a project for exactly the same repository. That
     machine's project joins this one as a copy: you confirm what it gives up
     (its own goal and instructions are no longer used, and its own coordinator
     stops, with that conversation kept there as history). Linking never
     changes which machine is main.
   - **Settings > Projects > Project > Machines**, opened from the project's settings:
     **Link…** next to **Link with a project on another machine**.
3. Pick the other copy. Projects on your other machines are listed, the likely
   copies first, with how their repositories compare, for example "Same root
   repository; 28 of 36 repositories match, 8 missing here." Nothing links until
   you pick one and confirm.
4. Choose **Review link**, then choose which coordinator stays. The default is
   the copy whose coordinator was used most recently. Check it names the
   machine you want before you confirm: that copy's goal, instructions and
   routines are the ones that stay in force.
5. Review the notes:
   - Notes only the other copy has are copied to the copy that keeps its
     coordinator.
   - Notes with the same name and different text are shown side by side. Pick
     **Keep <machine>** for either side, or **Keep both**, which saves the other
     copy's text next to it as `<name>-<machine>.md`. Link stays disabled until
     every such note has a choice.
   - The kept copy keeps its own goal and instructions. The other copy's text is
     shown so you can copy anything you need into them.
   - Routines the other copy runs are listed, because they stop running:
     a project's routines run only on the coordinator's machine.
6. Confirm and choose **Link, keep coordinator on <machine>**. The dialog ends on
   **Projects linked**; choose **Done**.

### What becomes one, and what stays where it is

| Part                  | After linking                                                                                                                                                                                                                                                                                                                                                                                                                            |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The project           | One row in the sidebar, with both machines in its machine menu. Each machine keeps its own folder.                                                                                                                                                                                                                                                                                                                                       |
| Coordinator           | One runs, on the machine you kept. The other machine's coordinator conversation becomes read-only history, and that copy runs workers.                                                                                                                                                                                                                                                                                                   |
| Threads               | Not moved. Each thread stays on the machine that ran it and keeps running there; the project lists them together.                                                                                                                                                                                                                                                                                                                        |
| Project memory        | Merged both ways. Notes only one copy had go to the other. For a note both had with different text, both machines end up with what you chose: the kept machine's text, the other machine's text, or both (the second as `<name>-<machine>.md`). If the review says the other copy has more notes than one link can carry, the notes it did not list are merged afterwards by the regular sync, which keeps both texts where they differ. |
| Goal and instructions | The kept copy's stay in force. The other copy's text is not merged; it is shown in the review so you can copy from it, and stays stored on that machine, where it applies again if that copy ever takes the coordinator over.                                                                                                                                                                                                            |
| Routines              | The kept copy's keep running. The other copy's stop: they stay listed on that machine, where you can turn them off or delete them, and are not moved. Create the ones you still need on the coordinator's machine.                                                                                                                                                                                                                       |
| Settings              | Each machine keeps its own project settings (folder, models, access). Nothing is overwritten.                                                                                                                                                                                                                                                                                                                                            |
| Files                 | Not copied or changed. To bring an older folder up to date, use **Copy to another machine…** and pick the existing folder: it shows what differs and asks before touching uncommitted changes. If you keep what is there, the newer commits arrive on a branch named `swc/from-<machine>/<branch>` for you to merge; your branch, edits and untracked files are left as they are.                                                        |

After linking, the coordinator that stayed can start workers in the other copy
once **Allow workers** is on for that machine ([Add a machine](./add-a-machine.md)).
The other copy's threads keep running; its coordinator conversation stays
readable.

### When linking is refused

| Message                                                        | What to do                                                                                       |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| "Connect <machine> first."                                     | Connect that machine in **Settings > Machines**, then try again.                                 |
| "Update Persi on <machine> to link projects."                  | Update the app or server on that machine.                                                        |
| "… needs permission to change settings and run work."          | Pair again with a link that grants those permissions.                                            |
| "The copy on <machine> is already shared with other machines." | A copy can join only one shared project. Unlink it there first, or keep its coordinator instead. |
| "These folders are not copies of one project."                 | The root repositories differ. Pick the right folder.                                             |
| "A coordinator handoff is in progress on <machine>."           | Finish or retry the handoff first.                                                               |
| "The coordinator on <machine> is working."                     | Let it finish or stop it, then link.                                                             |

A folder that holds only some of the repositories is still a valid copy; the
match summary lists the ones missing there.

### If a machine drops off while linking

Linking runs in three steps: the kept machine prepares, the other machine
joins, the kept machine lists it. Each step can be retried safely; **Retry link**
reuses the same operation.

If the kept machine goes offline after the other copy joined, the other copy
already defers to the kept coordinator and sending messages keeps working.
**Settings > Projects > Project > Machines** then shows "Joined, but <machine> does not list
it yet." with **Finish linking**, which completes the last step when that machine
is back.

## Add a folder that is already a copy

When you add a folder on one machine, the app reads which repositories it holds
(a root repository or a plain folder of repositories, nested repositories,
linked worktrees counted under their main repository, folder links skipped) and
compares it with the projects on your other connected machines. When one
matches, it suggests **Link as a copy of <project> on <machine>**, with the match
summary and the repositories missing here, each with **Clone from origin**. The
app never links or clones without your click.

## Unlink a copy

In **Settings > Projects > Project > Machines**, choose **Unlink** next to a copy that runs
workers. That copy becomes its own project again: it gets a new identity and an
active coordinator, with a copy of the kept notes it lacks (and a second, named
copy of any note whose text differs). Its own notes are never replaced. The
coordinator that stayed stops listing it.

Unlink needs the copy's machine connected. If the coordinator's machine is
offline, the copy still unlinks, without the notes; when that machine is back,
its **Machines** list shows "This copy was unlinked on <machine>." with
**Remove** to finish.

Apart from Unlink and a takeover (below), a copy that runs workers gets an
active coordinator only through a [handoff](./portable-handoffs.md) from the
current coordinator. Project settings cannot clear that.

## Keeping copies in step

The machines keep their copies in step on their own, about once a minute, even
when no Persi window is open: the coordinator's notes, goal and
instructions, project memory, and task claims. One of the two machines does
the work for each pair of copies; nothing is sent when nothing changed.

This needs each machine to have added the other, so it can reach it. If a
machine runs an older version of Persi, or has not added the other, the
open app keeps the copies in step instead, as before, while it can reach both
machines.

## When the coordinator's machine is gone

Each copy that runs workers keeps a read-only copy of the coordinator's notes,
goal and instructions. It is refreshed when you link, and whenever the
coordinator's notes, goal or instructions change while the two machines can
reach each other.

If the coordinator's machine has been unreachable for at least 10 minutes,
**Settings > Projects > Project > Machines** shows **Take over coordinator here** next to
each copy that runs workers. Before then it says how many minutes are left.
Choose it and confirm once. That copy becomes the coordinator and starts from
the notes, goal and instructions it last copied. A note of its own with
different text is kept under a second name ending in `-before-takeover`.
This button never acts on its own. Only a standby you turned on (below) takes
over without a click.

When the old coordinator's machine is reachable again, the app makes it give
way: it becomes a copy that runs workers. Any coordinator turns it ran while
the two machines could not see each other are listed. Choose **Review turns**
on its row to see them, and move any work that still matters to the new
coordinator. Code stays in git on each machine; nothing is merged for you.

The machine you take over on must run a version of Persi with takeover;
an older one shows **Update Persi on <machine> to take over.**

## Automatic takeover (off by default)

You can choose one copy that takes over the coordinator on its own when the
coordinator's machine goes quiet, for example while your laptop lid is closed.
It is off until you turn it on, and only the Persi desktop app can turn
it on, with full access to every machine involved.

In **Settings > Projects > Project > Machines**, under **If this Mac goes quiet**, pick the
copy in **Take over automatically on**, then pick **After**: 5 (the default), 15, 30 or 60
minutes. The app then asks each machine that runs this project's workers to let
that copy reach them. Each row shows **Ready** or **Not ready**, with the reason,
such as a machine that did not answer. **Allow** tries again. Nothing is turned
on until every row is ready. The access each machine gives covers only its copy
of this project, never more than the coordinator itself has there. The setup
access the app uses for this is removed when it is done. That access lapses
after about 30 days without renewal; choose **Allow** again then.

While it is on:

- The coordinator tells the standby every 30 seconds that it is still there.
  When it stops for an update or the Mac sleeps, it says so first, and the
  standby waits.
- The standby takes over only after the whole delay passes in silence while the
  standby itself was awake. A standby that just woke up waits to hear from the
  coordinator again first.
- After the takeover the standby is the coordinator. It starts from the notes,
  goal and instructions it last copied, and the workers on other machines report
  to it. Threads in handoff mode continue there from their last copy. Other
  threads wait for the old machine. Edits that were never copied stay on the old
  machine.
- Routines go with the coordinator. The coordinator copies its routines (the
  ones with a thread of their own) to the standby along with its notes. On the
  standby they show **Not run on this machine: another machine runs this
  project's coordinator.** and skip their runs until it takes over; from then on they run
  there. Webhook routines and routines bound to a worker's thread stay on their
  own machine, and so do a webhook's URL and signing secret.
- When the old machine comes back, it gives way and runs workers. Its row says
  **<standby> took over while this Mac was away.** Choose **Review turns** to see
  what it ran meanwhile, or **Make this Mac the coordinator again** to hand the
  coordinator back. Nothing hands it back on its own. Its routines rest from
  then on, so each routine runs on one machine only; until it hears that it gave
  way, they wait instead of running. A routine deleted on the new coordinator is
  also removed from the old machine's copy once it stands by again.
- A daily or monthly routine whose time passed while its Mac was off or asleep
  is skipped, and shows **Skipped the 09:00 run: this machine was off or asleep
  at that time.** until its next run; one that waited for the standby says so
  instead. A routine that repeats every few minutes or
  hours runs once when the Mac wakes.

**The standby must stay awake.** The coordinator pauses itself shortly before
the standby could act if it cannot reach the standby, so two coordinators never
run at once. You then see **Checking with <standby> before running.** Choose
**Run here anyway** to run on this Mac; this turns off automatic takeover. If
both machines sleep, nothing moves.

Turning it off, changing the standby, unlinking, archiving or a coordinator
handoff first tells the standby to stand down. If it does not answer, the change
waits for you to choose **Change anyway**.

Automatic takeover needs both machines to run a version of Persi with it.
The machines reach each other over Tailscale or over Persi Connect.

## How remote workers find the project

When a coordinator starts work on another machine, the app has to find the
project there:

- **A shared project** uses only its listed copies. The other machine's copy
  must list the same project and itself, so a project that merely has the same
  repository is never used. Link the copies first.
- **A project that is not shared** is matched by its repository: the same remote
  and the same place inside it, or the project chosen on that machine for this
  one.

## Repositories in each copy

A project folder can hold more Git repositories than its own root: an
umbrella's `repositories/<owner>/<name>`, or clones anywhere else inside it,
such as `apps/api`. The app keeps the list and shares it; it never copies or
clones them for you.

- **The list is a project note.** The app reads the clones in the coordinator's
  folder and keeps them in the note `repositories.md`: each repository's name,
  remote and path. Notes travel to every linked copy, so each machine knows the
  list even when its folder never held the repositories. A repository the note
  names but the folder lacks stays listed; delete its row to drop it.
- **Workers clone what they need.** A worker started on another machine is
  told the project's repositories and their remotes. It uses a clone that
  machine already has, wherever it is, and clones one its task needs from the
  remote, wherever suits that machine. It does not need the coordinator's
  layout.
- **Settings > Projects > Project > Machines** says, for every other copy, which
  repositories it holds, compared by remote and found anywhere in that copy's
  folder. **Clone from origin on <machine>** clones the missing ones there with
  that machine's own Git sign-in, only when you click it.

Code moves only through Git. A clone gets what is pushed to the remote;
uncommitted or unpushed work stays on its machine. Clones without a remote
cannot be cloned anywhere else.
