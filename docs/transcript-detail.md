# Transcript detail

Web, desktop, iOS and Android share the same three detail levels. The fixtures in `packages/shared/src/transcriptDetail.cases.json` test the underlying folds only. The web, iOS and Android transcript detail suites check those folds before the final Results only filter. Each client also tests which rows reach the screen and how much history to load.

## Two settings, two jobs

- **Replies** (`responseStyle`: Concise or Detailed) tells the agent how to write. It never hides rows.
- **Show** (`timelineDetail`: Results only, Folded steps, Everything) decides which rows the conversation shows. Each device keeps its own default for every thread, and a thread can keep its own level on that device. Nothing about Show is sent to agents or synced between devices.

## The control

One control in the conversation's header holds both, on desktop, web and the phone apps.

- **Agent replies in this project**: Concise or Detailed. It is the project's setting on every machine that has the project, so it is read-only when this connection may not change settings there, and reads "Mixed" when the project's checkouts disagree.
- **Conversation shows**: the three levels, each listed once with its description.
- **Applies to**: This thread or Every thread. A level chosen under "Every thread" is the device's default and this thread follows it. Under "This thread" it is this thread's own. Switching to "This thread" pins the level on screen; switching to "Every thread" drops the thread's own level.

On desktop and web the header button is an icon with no text, the same in a thread, the coordinator and a chat. Hover or focus it to read both settings: "Agent replies in this project: Concise" and "Conversation shows: Folded steps", each with one line on what that value does, plus "Applies to: This thread" when the thread has its own level and the shortcut for the next level. Click it for the choices. The button's accessible name always carries both values ("Agent replies: Concise. Show: Folded steps (this thread)"), and it is highlighted while the thread has its own level.

On desktop and web ⌥⌘O (Ctrl+Alt+O) moves what the open thread shows to its next level: a thread with its own level moves that level, any other moves the default. A thread opened beside its project's coordinator is the open thread; with no thread open the default moves. The toast says which ("Show: Everything", "Show in this thread: Results only"). Settings > App > Appearance > What threads show and the command palette's "Change what threads show" set the default.

### On the phone

- **iPhone**: the conversation's menu has Agent replies, Show (the three levels) and Applies to, in threads and the coordinator. The mobile app's Settings > Conversations > Show is the default for every thread on that phone.
- **Android**: the list button in the conversation's header opens the same three groups, in threads and the coordinator. The mobile app's Settings > Conversations > Show is the default for every thread on that phone.
- Both keep the default and each thread's own level on the phone only. Agent replies changes the project's setting on the machine, when that machine takes per-project changes (`projectSettingsOverrideChanges`) and the phone may operate it; otherwise it is read-only with the reason, or absent on a server that predates the setting.

## Rows

| Row                                           | Results only                                       | Folded steps (default)                                          | Everything                                         |
| --------------------------------------------- | -------------------------------------------------- | --------------------------------------------------------------- | -------------------------------------------------- |
| Your messages                                 | shown                                              | shown                                                           | shown                                              |
| The turn's reply (its last agent text)        | shown                                              | shown                                                           | shown                                              |
| Notes (agent text before the reply)           | shown in place                                     | settled: folded; running: shown                                 | shown                                              |
| Thinking                                      | never, even opened                                 | folded with the steps around it                                 | shown                                              |
| Commands, tool calls, edits, searches, agents | edits and actionable steps only                    | folded; on iOS and Android an agent still at work stays visible | shown                                              |
| A failed step                                 | shown if it needs attention                        | a count on its fold; running: on its own while latest           | shown                                              |
| The turn's own error                          | shown except client cancellation echoes            | shown                                                           | shown                                              |
| Approvals, questions, access requests         | shown (web and desktop: a card above the composer) | shown (web and desktop: a card above the composer)              | shown (web and desktop: a card above the composer) |

## Results only

Show conversation and decisions. Choose Everything for activity.

After grouping steps, filter routine rows before counting messages, placing unread markers or choosing a history window. Keep user messages, answers, useful updates, edits, actionable failures and requests in order. Hide internal report-backs, repeated client cancellations, routine queue updates, commands, retry counts and empty activity summaries. The filter changes the display only. A person quoting a cancellation or a status notice still sees their own words.

## Earlier messages

Opening a conversation and asking for earlier messages both count visible rows. Reveal local rows first. When the server has more history, continue past pages of hidden activity until a useful page is visible or history ends. Bound each load, use one request at a time and stop on an error or repeated cursor. Keep the reader's place when older messages arrive. A live reply does not count toward a request for older messages. Changing modes or reconnecting discards a stale load.

## Folds

- In Folded steps, a **settled turn** folds all its steps into one row before the reply: "Worked · Ran 2 commands · 4 tool calls".
- A **running turn** keeps its notes in place. In Folded steps each run of two or more consecutive steps is one row ("Used 3 tools" on web, "Worked · …" on iOS); a single step between two notes shows as itself. The run still being worked on is the **live row**: it names the latest step or reads "Working · …", with a spinner, even when it holds one step.
- In Folded steps, a **failed step** in a running turn stays on its own only while it is the turn's latest row, so you see what just went wrong. Once the agent has moved on (another step, a note, the reply or a question follows it), it folds with the steps around it and the fold counts it ("1 failed"), as a settled turn does. On web and desktop the latest failed step sits behind the Thinking row's disclosure instead, and the live row does not carry the count yet.
- A failed tool row on the phone shows the reason it gave ("m4 is unavailable right now."); the tool's name shows when the row is opened. For a Persi tool the server sends that reason with the row; any other tool's error text is read only on demand.
- A turn waiting on your approval or answer counts as in progress.
- Tap or click a fold to open its steps; open again to close. Opening is remembered per fold while the turn is in the same state; when a running turn settles, the settled folds start closed.
