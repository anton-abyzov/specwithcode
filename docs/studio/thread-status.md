# Thread status in Persi

All thread status surfaces derive their primary group, wait target, and idle reason from the shared canonical engine in `packages/client-runtime/src/state/threadStatusEngine.ts` (`classifyCanonicalThreadStatus`, `resolveIdleReason`, `buildThreadDependencyGraph`, `buildDependencyTimeline`).

## Canonical thread groups

| Group     | Meaning                                                                                                                                                                                                                                                                                                                     |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Needs you | A current approval, unanswered question, sign-in, proposed plan, usage limit, or explicit decision in the latest report requires the owner. Never includes dependency waits, held queues, or ordinary run failures.                                                                                                         |
| Working   | The thread's own turn is actively executing (`preparing`, `queued`, `starting`, `running`).                                                                                                                                                                                                                                 |
| Waiting   | The thread is blocked on another thread (`activeWork.waitThreadId`), live subagents, workflows, background tasks, reported external waits (CI/review), or watched open pull requests. The row names the dependency chain and links each hop.                                                                                |
| Offline   | The host cannot provide current state (`Not reachable from here`).                                                                                                                                                                                                                                                          |
| Idle      | No current execution, dependency wait, or user request is active. Carries an explicit sub-state cue when applicable: `Out of memory` / `Run failed`, `Stalled`, `Queue held`, `Stopped` / `Interrupted`, `Result not read`, `Ready to resolve` (merged PR or all tracked tasks done, never auto-resolved), or quiet `Idle`. |
| Resolved  | The conversation is settled or archived.                                                                                                                                                                                                                                                                                    |

## Cross-surface alignment

| Surface      | Primary module                                          | Behavior                                                                                                                                                                                                                             |
| ------------ | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Threads pane | `apps/web/src/components/studio/shell/ThreadsPane.tsx`  | Renders all 6 canonical groups, separate Working and Waiting summary counters, clickable multi-hop dependency chips, Idle triage filter pills, and an opt-in List / Timeline (Gantt) toggle.                                         |
| Board pane   | `apps/web/src/components/studio/shell/BoardThreads.tsx` | Passes full delegation, attention, and dependency graph context into thread tone, group, and status word so cards waiting on subagents, peer threads, or PR watches show `Waiting on ...` instead of false idle warnings.            |
| Sidebar      | `apps/web/src/components/Sidebar.logic.ts`              | Splits `runtime.status === "waiting"`, peer waits, `reportedWait`, and watched open PRs into the `Waiting` pill instead of pulsing `Working`, while preserving higher-priority owner-attention pills and settled/stopped precedence. |
| Overview     | `apps/web/src/studio/overviewModel.ts`                  | Uses the canonical classifier to display specific `Waiting on ...` labels, `Out of memory` with RAM-limit detail, and `Stopped` / `Interrupted` instead of `Ready`.                                                                  |
| Chat banner  | `apps/web/src/components/ChatView.tsx`                  | Loads peer wait targets alongside subagent delegation so waiting threads open directly to the blocking thread or subagent from the background-work strip.                                                                            |
| Mobile list  | `apps/mobile/src/features/threads/threadListV2.ts`      | Applies the same `waiting` classification for `runtime.status === "waiting"`, peer waits, `reportedWait`, and watched open PRs as web Sidebar.                                                                                       |

## Board columns vs Threads groups

Board columns describe **increment lifecycle** (`Planned`, `Active`, `Ready to close`, `Done`), while Threads groups describe **thread runtime state**:

| Board column   | Expected thread groups on linked cards                                                                                                                        |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Planned        | `Idle` (or `Needs you` when a proposed plan awaits approval)                                                                                                  |
| Active         | `Needs you`, `Working`, `Waiting` (counts as active work via `tone: "background"`), or `Idle` (surfaces `No active runner` / failure / stopped / held cue)    |
| Ready to close | `Idle` with `Ready to resolve` cue (e.g. merged PR or 100% tasks complete) or `Waiting` on final CI/PR watch; never auto-resolved without explicit settlement |
| Done           | `Resolved` (or `Idle` with `Ready to resolve` until explicitly settled)                                                                                       |

## Dependency chains and opt-in Timeline view

`buildThreadDependencyGraph` walks multi-hop edges cycle-safely (up to depth 8): peer thread waits (`activeWork.waitThreadId`), nested subagents and sub-subagents, pending workflows and background tasks, active watched open PRs, and reported external waits. Intermediate completed nodes with active descendants are promoted to `waiting` so rows preserve full multi-hop chains (`Build pipeline -> Lint subagent`).

The Threads pane defaults to the grouped list view and offers an opt-in `Timeline` toggle (`ThreadDependencyTimeline.tsx`) that renders an indented Gantt timeline of active and recent dependency chains across threads, subagents, workflows, and PR watches.

## Idle sub-states and settlement safety

Unverified threads are never auto-resolved. Open threads whose latest run completed and whose pull requests are merged (with no open PRs) or whose tracked plan tasks reached 100% display a `Ready to resolve` cue and can be narrowed using the Idle triage pills (`All`, `Ready to resolve`, `Failed`, `Stopped`, `Held`, `Quiet`). Out-of-memory failures (`ENOMEM`, `SIGKILL`, exit code 137, heap/memory limit errors) display `Out of memory` with actionable guidance.

## Ownership, attention, and subagent receipts

A request has one owner: the thread that holds it. A project coordinator's report whose Blockers part links another thread points at that thread's request, so it does not put the coordinator under Needs you and does not carry across turns; the linked thread shows it. A coordinator's own decision, with no thread link, still does.

A worker the project started on another machine counts under the project that started it. When its thread is loaded here it is a row, under the project it is filed in. When it is not loaded here at all, the follower's "waiting on you" status counts it once and the pane header shows a pill that opens it on its machine. Only a run still followed, on a live machine that answers, counts: never a stopped row's last status or an unreachable machine's last word. That status is confirmed about 15 seconds after it is first seen, and first seen at the follower's next check, up to two minutes. If a machine's workers could not all be read, the header names the machine ("m4 not fully read") instead of "partial".

A dependency never adds to the user-attention count or creates an input notification. A genuine unanswered child request still does. Expand a row's requests to open the child that owns the current card.

The subagent chip's total includes history. Its breakdown distinguishes working, queued, waiting on work, completed, failed, stopped, interrupted, unknown, and requests for the person. Only running execution counts as working. An unreachable child stays unknown.

Terminal native-child receipts carry their completion time into the shell summary. They suppress stale roots, while a newer child execution stays visible. The same verdict drives the collapsed list, header chip, and expanded child list.

An answer applies to every update-restored copy of that same request. Answered copies no longer drive attention or current question cards. Different questions and approvals remain separate. Historical reports and receipts are retained.

Pending coordinator requests are live controls, not paged history. The bounded thread snapshot retains their approval/question cards as dependencies even if their original turn lies outside the current history window. Answer receipts from a restored request's family travel with it, so the same pending-request derivation can suppress answered copies. Dependencies do not move history cursors or inflate visible rows. The Threads summary explicitly breaks an actionable total into coordinators and workers when a coordinator is included; worker group counts remain counts of worker rows.

The subagent popup scopes to the selected thread's lineage subtree and that thread's own workflow records, across all runs. Known projection records belonging to another thread or conflicting with a known child's lineage are excluded; native/app-owned copies of the same child share one entry. Current and recent work is first: user input, live/queued/dependency work, unknown state, then work finished within 30 minutes. Entire ancestry branches move together, so a completed parent never hides an active descendant. Older terminal branches stay under collapsed History, ordered newest first. Counts include both sections; workflow/subagent kinds stay explicit. Switching threads remounts the popup and collapses history. No runtime state or Stop hold changes.
