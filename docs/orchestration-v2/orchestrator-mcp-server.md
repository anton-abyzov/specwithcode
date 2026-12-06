# Orchestrator MCP Server

## Purpose

SpecWithCode exposes V2 orchestration through its app-owned MCP endpoint. A provider
agent can use this endpoint to:

- create an app-owned sub-agent on any supported provider instance;
- wait for or poll the sub-agent's durable result;
- cancel an active delegated task; and
- create one or more ordinary top-level SpecWithCode threads;
- list a project's threads and incrementally read any thread;
- rename threads, regenerate titles, and link or unlink pull requests;
- send or steer follow-up messages; and
- wait for or interrupt ordinary thread runs.

These are SpecWithCode orchestration operations, not provider-native sub-agent APIs.
Delegated tasks always create a SpecWithCode child thread and run. The child receives
only the supplied task prompt. Parent conversation history is not copied into
the child. The `role` field is deprecated and accepted only for compatibility:
it adds no persona line. `role: "review"` prepends a pointer to load the
`sw-review` skill when it is installed; every other value adds nothing.

`delegate_task` enforces two harness limits before it dispatches anything: a
parent run may hold at most 20 unfinished child tasks, and a chain of delegated
children may go at most 6 levels below the thread that started it. Over either
limit the call fails with `invalid_request` and a message telling the model to
finish or cancel a child, or do the step itself. A retry of a round that already
created its child is not counted again. `orchestrator_capabilities` reports both
limits as `features.maxLiveChildTasks` and `features.maxDelegationDepth`.

`ThreadManagementService` is the shared server application boundary for V2
WebSocket commands and MCP. It owns thread lookup, listing, send-mode
selection, durable send postconditions, wait polling, and interrupt selection;
`OrchestratorV2` remains the lower-level command/event processor. Transport
adapters only authenticate, resolve transport-specific inputs, and shape
responses.

## Transport And Authentication

The orchestration tools share the existing authenticated HTTP MCP endpoint:

```text
http://127.0.0.1:<server-port>/mcp
```

The provider-visible server key is `studio-code`. The endpoint registers both the
preview toolkit and the orchestration toolkit.

Before `ProviderSessionManager` opens a new V2 provider session, it asks
`McpSessionRegistry` for a credential scoped to:

- the SpecWithCode environment;
- the parent SpecWithCode thread;
- the concrete provider instance; and
- the provider session.

The credential grants `preview` and `orchestration` capabilities. Credentials
expire when idle (no MCP call or provider turn for the liveness window) and
are revoked when the provider session is released. The registry persists
only token hashes; the raw token reaches disk only in the thread's owner-only
credential file described below.

Credentials survive server restarts and in-place updates, so an agent process
or MCP bridge spawned before a restart keeps its tools after it:

- The token is an HMAC of the environment, the thread, the provider instance
  and the thread's generation under a per-install key (`mcp-credential-key` in the owner-only
  secrets directory). Issuing again (after a restart, a revoked session or a
  browser/device access change) yields the same token; the record's
  capabilities are updated in place for every holder.
- The registry persists token hashes, scopes, liveness and generations in the
  `mcp-credentials` secret (0600) and restores records still inside the
  liveness window. Neither server shutdown nor the agent releases before a
  service update (including hung turns it force-ends) revoke credentials. The state
  names its environment and a fingerprint of its key and is only trusted with
  both: a missing, truncated, mismatched or unreadable key or state rotates
  the key, retiring every token, rather than resetting generations.
- Revocations, invalidations and capability reductions must be stored
  durably. When the state cannot be written, the key is removed so the next
  start rotates it; if that fails too, every later write retries the state.
  While writes keep failing, a credential lapses one liveness window after
  its last stored sign of life, however often it is used.
- Each issue writes the thread's current `{ endpoint, authorization }` to an
  owner-only `mcp-session-*` secret. ACP agents receive its path as
  `STUDIO_ACP_MCP_CREDENTIAL_FILE`. The stdio bridge and `acp-mcp-call` read it
  first, and after a 401 or a refused connection they re-read it and retry
  once if it changed. Other transport failures are never replayed, because
  the call may already have run. The bridge also re-runs the agent's own initialize once
  when the server no longer knows its MCP session (404). Each request gets at
  most one of each recovery, so a dead credential fails fast. The in-process
  MCP-over-ACP bridge retries a 401 once with its own provider instance's
  current credential for the thread, never another instance's.
- Archiving or deleting a thread invalidates it: its generation advances, its
  records and credential file are removed, and the old token can never be
  honored again. Archive and delete always queue a durable, replay-safe
  `mcp-credential.invalidate` effect, independent of session status, so a
  credential restored after a restart (whose sessions are already `stopped`)
  is retired too. The effect fails, and is retried, until the retirement is
  stored, and a service update never cancels it. On startup the registry also
  retires the persisted credentials (expired ones included) of threads that
  are archived, deleted or unknown; if that check fails, it retires every
  restored credential (a still-active thread's next session gets a new token,
  which its bridge reads from the credential file). A revocation that could
  not be stored at all is retried in the background until a write lands. Deleting `mcp-credential-key` and `mcp-credentials` while the
  server is stopped revokes every agent credential on the install.

A thread can hold several provider sessions at once: a limit switch, a
context handoff, or a run on another provider leaves the first provider's
session attached, and its background agents keep working. Each provider
instance keeps its own credential and its own slot in `McpProviderSession`:
preparing one instance revokes only that instance's earlier records. Claude
reads only its own instance's credential; the other adapters still read the
instance prepared last, which is their own because every turn prepares its
instance again before the adapter reads. A credential is never
revoked to stop another instance from acting, because a 401 makes Claude
Code's MCP client give up on the server for the rest of the process; who may
change things is decided per call instead (below). When a reused Claude
process reports SpecWithCode's server as `failed` or `needs-auth`, the next
turn reconnects it before prompting.

The MCP HTTP server resolves the bearer token and supplies the resulting
`McpInvocationScope` to tool handlers. Orchestration handlers additionally
check the `orchestration` capability before reading or mutating state.

Reads are open to every honored credential. A thread caller changes things
(`McpCallerLiveness`) only while it is the provider that runs its thread,
which is not archived:

- during a turn, the provider instance running that turn;
- between turns, the thread's own provider instance, through the provider
  session attached for it in this server. A provider's own background agents
  and workflows (Claude Code's background Agent and Workflow tools, Codex
  subagents) outlive the turn that started them, and their calls are the
  thread's work.

Anything else is refused with `parent_not_active` and a message that says
who runs the thread now or that the session is no longer attached, and that
the thread's next message reattaches it. After a restart no session is
attached until that message, so a restored credential reads but does not act.

Stop ends the between-turns case too: once Stop reaches the thread's last
turn (the turn ended interrupted, or Stop came after it ended), nothing that
turn left running changes anything until the thread's next message, and its
calls are refused the same way.

## Provider Injection

### Codex V2

Codex app-server receives the remote MCP server through command-line config
overrides:

```text
-c mcp_servers.specweave-studio-code.url=http://127.0.0.1:<port>/mcp
-c mcp_servers.specweave-studio-code.bearer_token_env_var="STUDIO_MCP_BEARER_TOKEN"
```

The provider-session token is placed in `STUDIO_MCP_BEARER_TOKEN`. Both the
production Codex launcher and the injectable test launcher use the same
projection helper.

### Claude Agent SDK V2

Claude receives an HTTP MCP server in its query options:

```ts
{
  mcpServers: {
    "studio-code": {
      type: "http",
      url: "http://127.0.0.1:<port>/mcp",
      headers: {
        Authorization: "Bearer <provider-session-token>",
      },
    },
  },
  allowedTools: [
    // existing allowed tools
    "mcp__studio-code__*",
  ],
}
```

The adapter logs only whether MCP configuration exists; it does not log the
server headers or token.

### Cursor Agent SDK V2

Cursor receives the same authenticated HTTP MCP endpoint through the SDK's
`mcpServers` agent and send options. The adapter passes the authorization header
to the SDK but projects only redacted option metadata into protocol diagnostics.

### Grok ACP V2

Grok receives the authenticated HTTP MCP endpoint through the ACP
`session/new`, `session/load`, and `session/fork` `mcpServers` field. The shared
ACP adapter owns standard protocol behavior; the Grok flavor adds xAI extension
requests such as structured user questions.

ACP does not define native subagents or active steering. Grok therefore uses
orchestrator-owned child threads and implements steering through
cancel-and-restart. Its current driver also lacks `session/fork`, so app forks
use portable context transfer. These are orchestrator policies, not
provider-specific MCP tools.

### ACP Registry V2

The `acpRegistry` driver is the generic flavor of the same shared ACP adapter.
Each provider instance names an agent from the official ACP Registry. Settings
searches the registry through the connected server, then prepares a compatible
distribution before persisting the provider instance. Binary distributions use
a managed, versioned cache; declared checksums are verified when present.
Version-pinned `npx` packages install globally through `npm`; `uvx` packages use
`uv tool install`. ACP launches the resulting global command directly, so the
same command is available for terminal authentication. A local executable may
override the installed command without changing the registry-declared arguments
or environment.

Search, preparation, provider status, and session startup share one
server-scoped catalog service. This keeps platform selection and registry
validation identical across settings and runtime use. Catalog inspection never
starts an ACP process, probes models, or performs authentication. The managed
provider snapshot creates a disposable `session/new` through the normal provider
refresh lifecycle, using success as the authentication-readiness proof and
projecting advertised models into the snapshot. Terminal-only login remains a
manual operation on the connected server.

Capabilities such as session loading, session forking, models, modes, and MCP
transport are enabled only when the selected agent advertises them. Missing
features degrade through V2 policy: steering uses interrupt-and-restart,
forking uses portable context when native `session/fork` is unavailable, and
subagents use orchestrator-owned child threads. Registry agents do not receive
provider-specific extensions; those remain in flavors such as Grok.

### Pi V2

Pi core has no MCP client. When a provider session credential exists, the
adapter writes a SpecWithCode-owned extension into the server cache and spawns
`pi --mode rpc --extension <cache>/pi-studio-mcp-extension.ts` with:

```text
STUDIO_MCP_URL=http://127.0.0.1:<port>/mcp
STUDIO_MCP_BEARER_TOKEN=<provider-session-token>
```

The extension connects to that HTTP endpoint, lists tools, and registers each
one with `pi.registerTool` under a `mcp__studio-code__` namespace
(`mcp__studio-code__delegate_task`, `mcp__studio-code__studio_thread_launch`, and the rest).
The bridge calls the original MCP tool name over HTTP. Follow-up requests send
`mcp-protocol-version: 2025-06-18`; Effect's MCP transport returns 400
without it. The first turn of a session also receives the shared SpecWithCode
orchestration instructions.

Pi keeps ownership of native extension discovery. SpecWithCode does not replace Pi's
`subagent` tool or reproduce Pi's package and project-trust loader. Durable
delegation goes through the namespaced SpecWithCode MCP `delegate_task` tool and the
shared orchestration child-thread lifecycle. When Pi's example `subagent`
extension is installed, the adapter observes its documented `details.results`
shape and projects task cards with no child thread id. Unknown result shapes
remain ordinary dynamic tool output.

### Provider Support

A provider instance can run child tasks when its live `ProviderInstance`
exposes a V2 `orchestrationAdapter` — the same registration the orchestrator
resolves when a `delegated_task.request` executes. That covers Codex, Claude
Agent SDK, Cursor Agent SDK, Grok, generic registry agents over ACP, OpenCode,
OpenCode 2, Pi, Antigravity, and any future driver that builds an adapter.
Capability discovery still reports other registered provider instances, but
marks them unavailable for orchestration when no adapter resolves. This keeps
provider selection model-visible without allowing a request that cannot run.

## Tool Surface

The server exposes eleven orchestration tools.

### `orchestrator_capabilities`

Returns:

- the inherited provider instance and model;
- the parent runtime and interaction modes;
- registered provider instances and advertised models;
- whether each provider can run a child task; and
- feature flags for polling, cancellation, and batch thread creation.

Unavailable providers include model-visible constraints such as missing V2
adapter support, disabled state, missing executable, or missing authentication.

### `delegate_task`

Creates a SpecWithCode-owned child thread and immediately dispatches the supplied task
prompt.

```ts
type DelegateTaskInput = {
  task: string;
  target?: {
    providerInstanceId?: string;
    driverKind?: string;
    model?: string;
  };
  title?: string;
  role?: "implementation" | "research" | "review" | "design" | "test" | "general";
  mode?: "async" | "wait";
  timeoutMs?: number;
  clientRequestId?: string;
  runtimeMode?: "inherit" | "approval-required" | "auto-accept-edits" | "full-access";
  interactionMode?: "inherit" | "plan" | "default";
};
```

Provider, model, runtime mode, and interaction mode inherit from the parent
when omitted. A driver-only target inherits the parent's provider instance
when it can run child tasks, and otherwise selects an available instance of
that driver; an explicit `providerInstanceId` is honored exactly and fails
when unavailable. Selecting a different provider without a model uses that
provider's first advertised model.

Each delegated review round uses a new `delegate_task` call with the original brief,
prior findings, responses, and unresolved objections. Track each round by its own `taskId` and use
a distinct `clientRequestId` per round, stable across retries of that round.
`childThreadId` is backing storage, not a target for another review round through
`studio_thread_send`. Ordinary thread messaging remains available for user-requested
conversations; it does not reopen a completed task. There is no task-level follow-up
API for preserving the same reviewer session.

Review rounds are counted per branch: a recorded review counts when its commit is on the
branch under review, so the pull requests of one increment each have their own count. Every
round starts automatically; no agent asks a person to approve a review, a re-review or
another round. The changed files set how many rounds a change usually needs and where a
review that does not converge stops by itself:

| Change                                                   | Usual rounds | Stops by itself after |
| -------------------------------------------------------- | ------------ | --------------------- |
| Documentation, copy and increment files only             | 1            | 4                     |
| A standard change                                        | 2            | 6                     |
| Auth, security, crypto, fleet sync, grants or migrations | 4            | 8                     |

A commit that already has a recorded review is not reviewed again: commit the fixes first.
At the stop `delegate_task` refuses and tells the agent to settle the findings itself or end
its turn with them in its result for its coordinator. A run started by the project
coordinator's message, or by a person's own, may start one more round. The project
coordinator is the lead that stop reports to, so its own review delegation passes the stop
once in each of its runs, whoever woke it; on a commit that was already reviewed it is told
to send the report's findings to the worker instead. No stop ends at a person. Rounds after
the first read only the change since the last reviewed commit.

The instructions every provider receives repeat the rule (`StudioOrchestrationInstructions.ts`):
an agent never asks the user to approve a review, a re-review, merging a green pull request, a
retry or planned work, in a card or in chat. Which model reviews is set by the project's Review
track (Settings > Adversarial review), and whether a finished feature is reviewed by the
project's and the thread's review mode.

Before a reviewer is picked, usage is read again for reviewer-order entries whose reading is
stale or failed, waiting at most 4 seconds. An entry whose stale reading showed room (under
80% used, taken within the last hour, no refusal since) keeps its place in the order.

Delegation attaches the task to the caller's live turn. Between turns (a
background agent or workflow calling after its turn ended) it attaches to the
thread's last turn when that turn completed and nothing ran, failed or was
stopped after it; the task's result then wakes the thread like any task that
outlives its turn. A stopped or failed last turn takes no new delegated task
until the thread's next message. The request becomes the V2 command
`delegated_task.request`.

`mode: "async"` returns the current durable state immediately.
`mode: "wait"` waits for the task result, including nested work and completion follow-ups, or until
the timeout expires. A wait timeout does not cancel the child; the result sets
`waitTimedOut: true`, and the caller can continue with `task_status`.

```ts
type DelegateTaskResult = {
  taskId: string;
  childThreadId: string;
  childRunId: string | null;
  childNodeId: string;
  status: "queued" | "running" | "waiting" | "completed" | "failed" | "cancelled" | "interrupted";
  workState: "working" | "waiting_for_children" | "result_available";
  hasPendingChildRuns: boolean;
  providerInstanceId: string;
  model: string | null;
  summary: string | null;
  resultContextTransferId: string | null;
  latestTerminalRunId: string | null;
  latestTerminalStatus: "completed" | "failed" | "cancelled" | "interrupted" | null;
  latestTerminalSummary: string | null;
  latestTerminalResultContextTransferId: string | null;
  waitTimedOut: boolean;
};
```

### `task_status`

Reads a delegated task from the parent thread's durable projection. A task ID
from another parent thread is rejected. `childRunId` identifies the original
run. `workState` distinguishes active work, a finished turn waiting for children,
and an available result. The task remains nonterminal until its known work
finishes. Its published `summary` and result transfer then remain stable across
later follow-ups. `hasPendingChildRuns` reports later queued or executing turns;
`latestTerminal*` exposes later executed, non-monitor results without replacing
the published task result.

### `task_cancel`

Stops the child thread with the internal `thread.stop` command, then stops every
task the child delegated, and disposes automatic parent delivery. Like a user Stop,
`thread.stop` interrupts the running turn, holds queued turns, and ends pull request
watches. A nonterminal task with no interruptible run is rejected. A terminal task
returns its existing status, and its child thread still stops, including later
runs and watch wakes. Published task results remain available. It accepts an
optional cancellation reason.

### `create_threads`

Creates between one and twenty ordinary top-level SpecWithCode threads:

```ts
type CreateThreadsInput = {
  threads: Array<{
    prompt?: string;
    title?: string;
    target?: {
      providerInstanceId?: string;
      driverKind?: string;
      model?: string;
    };
    runtimeMode?: "inherit" | "approval-required" | "auto-accept-edits" | "full-access";
    interactionMode?: "inherit" | "plan" | "default";
  }>;
  clientRequestId?: string;
};
```

Each entry independently resolves provider, model, and modes. The new threads
inherit the parent's project, branch, and worktree path, but they have no
sub-agent lineage. Entries with a prompt immediately dispatch a run; entries
without a prompt remain idle.

### `studio_thread_launch`

Launches one ordinary top-level thread through the app's launch service. Use an
explicit `workspaceStrategy` to create a new worktree (`worktree` with `baseRef`),
attach an existing checkout (`existing_worktree` with `worktreePath`), or use the
project root (`root`, also the default). The thread is bound to that workspace
before the agent starts. Creating a worktree in the task prompt does not update
this binding.

Pass the task in `message`. Project, model, and modes inherit when omitted;
workspace does not. `scratch: true` launches without a project, in a folder of
its own under the environment's Scratch project. For stacked PRs, use the parent branch as `baseRef` with
`startFromOrigin: false`. The new thread may not run with broader runtime or
interaction modes than the caller. Launch has no retry key, so inspect existing threads after a failed or lost response before
launching again. `create_threads` remains the batch option for a shared checkout.

### `studio_thread_list`

Lists durable thread shells in one project, newest first: `projectId` when
given, else the calling thread's project. Callers can filter by title, run
status, and whether app-owned sub-agent threads are included. Results are
bounded and offset-paginated. Deleted threads are never listed.

### `studio_thread_read`

Reads the durable state, recent runs, and visible timeline of any thread in
the environment by thread ID. A deleted thread returns `thread_not_found`. The
default `messages` view returns user messages, assistant
messages, and proposed plans. The `activity` view also returns summarized tool,
reasoning, checkpoint, handoff, and runtime-request items. Large item text is
bounded and reports whether it was truncated. `afterPosition` and
`nextPosition` support incremental reads.

Thread and message results include required `createdBy` and `creationSource`
provenance. MCP-created threads and user-role messages use `createdBy: "agent"`
and `creationSource: "mcp"`; provider output uses `creationSource: "provider"`.
Actor and ingress are separate so agent-authored user-role messages remain
distinguishable from human-authored messages.

### `studio_thread_update`

Updates metadata for the calling thread or any other thread in the environment.
The typed actions are `rename`, `regenerate_title`, `link_pull_request`, and
`unlink_pull_request`. A link input supplies the repository, number, and URL;
the server records the target thread's project ID. Branch and workspace changes
are outside this tool. A title an agent passes here, or to `delegate_task`,
`create_threads` and `studio_thread_launch`, loses a deadline or time window at
its end ("in 3 hours", "by Friday", "today"); `create_threads` without a title
seeds a generated title from the task.

The result includes the command ID and durable event sequence together with the
resultant title, title-regeneration marker, and linked pull request. Reusing a
`clientRequestId` for the same action and thread replays the same command
receipt. Thread list and read results expose the linked pull request, and thread
detail also exposes an in-flight title regeneration.

### `studio_thread_send`

Sends a message to any ordinary or delegated thread in the environment:

- `auto` starts an idle thread, steers a fully active turn, or queues behind a
  turn that is not yet steerable;
- `queue` creates a separate follow-up run after active work;
- `steer` requires a steerable active provider turn; and
- `restart` requires an active provider turn and uses the orchestrator's
  interrupt-and-restart path.

The target runtime and interaction modes may not be broader than the caller's.
Stable command and message IDs are derived from `clientRequestId` for
idempotent retries.

### `studio_thread_wait`

Waits for a selected run to become `completed`, `failed`, `cancelled`,
`interrupted`, or `rolled_back`. Without `runId`, it pins the latest run at call
time; an idle thread returns immediately. A timeout reports the latest durable
status and does not cancel work.

### `studio_thread_interrupt`

Interrupts a selected active run through the normal V2 `run.interrupt` command.
Without `runId`, it selects the newest interruptible run. A terminal run is
returned unchanged, and a thread with no active provider turn returns
`no_active_run`.

## Delegated Task Lifecycle

The MCP server is a command ingress into V2. It does not call provider adapters
directly.

```text
provider model
  -> MCP tools/call delegate_task
  -> authenticated OrchestratorMcpService
  -> shared ThreadManagementService
  -> V2 delegated_task.request command
  -> child thread + child run
  -> parent app_owned subagent projection
  -> parent/child execution nodes
  -> consumed subagent_spawn context transfer
  -> normal provider effect and runtime ingestion
  -> child run reaches a terminal state
  -> parent subagent/node/turn item finalized
  -> consumed subagent_result context transfer
  -> wait result or later task_status result
```

The child thread has lineage relationship `subagent` and points back to the
parent node. The parent gets an `app_owned` sub-agent projection and a
sub-agent turn item so the existing debug UI can render progress.

Terminal provider events trigger finalization. The event stream first replays
persisted events and then follows live events, so finalization also runs after
a server restart. An existing `subagent_result` transfer makes finalization
idempotent.

A failed run exposes its provider error before any progress text. Successful
results use the latest assistant content from the final work turn.

## Policy And Idempotency

- A child runtime mode may stay equal to or become narrower than the parent
  mode. It may not escalate privileges.
- A child interaction mode may stay equal to or narrow from `default` to
  `plan`. It may not escalate from `plan` to `default`.
- Thread tools take any thread in the environment as a target. For a thread
  caller, list and search cover one project: its own unless `projectId` is given.
- A tool that changes another thread needs the calling provider to run its
  own thread (its live turn, or between turns its attached session), and the
  target's runtime and interaction modes may not be broader than the caller's.
  This is the same privilege ceiling as child creation.
- Provider instances must be enabled, installed, available, authenticated, and
  backed by a V2 adapter.
- A requested model must be advertised by the selected provider when the
  provider publishes a model list.
- `clientRequestId` derives stable command, thread, and message IDs within the
  provider session. Retrying the same call returns the same durable work.
- Calls without `clientRequestId` receive a generated request key and create
  new work.

Expected denials use the typed `OrchestratorMcpFailure` result:

```text
capability_denied
parent_not_active
provider_unavailable
model_unavailable
runtime_mode_escalation_denied
interaction_mode_escalation_denied
task_not_found
task_not_cancellable
thread_not_found
run_not_found
thread_not_sendable
thread_not_interruptible
invalid_request
orchestration_error
```

## Code Ownership

- Shared schemas: `packages/contracts/src/orchestratorMcp.ts` and
  `packages/contracts/src/threadMetadataMcp.ts`
- MCP services: `apps/server/src/mcp/OrchestratorMcpService.ts` and the focused
  `apps/server/src/mcp/ThreadMetadataMcpService.ts`
- Tool definitions and handlers:
  `apps/server/src/mcp/toolkits/orchestrator/`
- HTTP registration and authentication:
  `apps/server/src/mcp/McpHttpServer.ts`
- Credential lifecycle: `apps/server/src/mcp/McpSessionRegistry.ts`
- Provider injection:
  `apps/server/src/orchestration-v2/ProviderSessionManager.ts` and V2 adapters
- Durable delegated-task command and finalization:
  `apps/server/src/orchestration-v2/Orchestrator.ts`

## Verification

The integration test uses the real MCP toolkit registration, V2 orchestrator,
SQL persistence, event ingestion, projections, and checkpoints. Only the
external provider adapters are deterministic test implementations.

Coverage includes:

- capability discovery;
- cross-provider delegated completion;
- prompt-only child context;
- parent and child lineage projections;
- spawn and result context transfers;
- async status polling;
- cancellation;
- batch ordinary-thread creation;
- thread listing and timeline reads, including another project's threads;
- ordinary-thread send, wait, steering, and interruption;
- inheritance and per-thread provider overrides; and
- idempotent retries.

Provider adapter tests separately verify Codex, Claude, Cursor, Grok, and ACP
Registry behavior and MCP injection. The provider-session manager test verifies
that credentials exist before an adapter opens, are revoked when it closes and
survive a server shutdown. `McpCredentialRestart.test.ts` runs a stdio bridge
against a real MCP endpoint across a server restart, a port move and a thread
invalidation.
