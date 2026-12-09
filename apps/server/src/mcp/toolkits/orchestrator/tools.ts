import {
  OrchestratorMcpAdvisorInput,
  OrchestratorMcpAdvisorResult,
  OrchestratorMcpCapabilitiesInput,
  OrchestratorMcpCapabilitiesResult,
  OrchestratorMcpCreateThreadsInput,
  OrchestratorMcpCreateThreadsResult,
  OrchestratorMcpDelegateTaskInput,
  OrchestratorMcpDelegateTaskResult,
  OrchestratorMcpDeleteScheduledTaskInput,
  OrchestratorMcpDeleteScheduledTaskResult,
  OrchestratorMcpAskUserInput,
  OrchestratorMcpAskUserResult,
  OrchestratorMcpRequestSecretInput,
  OrchestratorMcpRequestAccessInput,
  OrchestratorMcpRequestAccessResult,
  OrchestratorMcpRequestSecretResult,
  OrchestratorMcpFailure,
  OrchestratorMcpListScheduledTasksInput,
  OrchestratorMcpListScheduledTasksResult,
  OrchestratorMcpScheduleTaskInput,
  OrchestratorMcpScheduleTaskResult,
  OrchestratorMcpTaskCancelInput,
  OrchestratorMcpTaskCancelResult,
  OrchestratorMcpUpdateScheduledTaskInput,
  OrchestratorMcpTaskStatusInput,
  OrchestratorMcpThreadInterruptInput,
  OrchestratorMcpThreadInterruptResult,
  OrchestratorMcpThreadListInput,
  OrchestratorMcpThreadListResult,
  OrchestratorMcpHandoffReadyListInput,
  OrchestratorMcpHandoffReadyListResult,
  OrchestratorMcpThreadContinueHereInput,
  OrchestratorMcpThreadContinueHereResult,
  OrchestratorMcpThreadMigrateInput,
  OrchestratorMcpThreadMigrateResult,
  OrchestratorMcpThreadReadInput,
  OrchestratorMcpThreadReadResult,
  OrchestratorMcpThreadSendInput,
  OrchestratorMcpThreadSendResult,
  OrchestratorMcpThreadWaitInput,
  OrchestratorMcpThreadWaitResult,
  OrchestratorMcpThreadsBulkResult,
  OrchestratorMcpThreadsContinueAllInput,
  OrchestratorMcpThreadsStopAllInput,
  ThreadMetadataMcpUpdateInput,
  ThreadMetadataMcpUpdateResult,
  SPECWEAVE_SETUP_INSTRUCTION,
  SpecweaveNeededLaunchResult,
} from "@specweave-studio/contracts";
import * as Schema from "effect/Schema";
import { Tool, Toolkit } from "effect/ai";

import * as HandoffMode from "../../../handoff/HandoffMode.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import { INCREMENT_LAUNCH_INSTRUCTION } from "../../../project/launchIncrement.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import { DELEGATED_RESULT_VERIFY_SENTENCE } from "../../../orchestration-v2/DelegatedCompletionText.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as OrchestratorMcpService from "../../OrchestratorMcpService.ts";
import * as AccessRequests from "../../../access/AccessRequests.ts";
import * as ComputerUseBroker from "../../../computerUse/ComputerUseBroker.ts";
import * as DeviceService from "../../../device/DeviceService.ts";
import * as ThreadMetadataMcpService from "../../ThreadMetadataMcpService.ts";
import { ThreadsWaitInput, ThreadsWaitResult } from "./threadsWait.ts";

const dependencies = [
  McpInvocationContext.McpInvocationContext,
  ThreadManagementService.ThreadManagementService,
  OrchestratorMcpService.OrchestratorMcpService,
];
const threadMetadataDependencies = [
  McpInvocationContext.McpInvocationContext,
  ThreadManagementService.ThreadManagementService,
  ThreadMetadataMcpService.ThreadMetadataMcpService,
];

const OrchestratorCapabilitiesTool = Tool.make("orchestrator_capabilities", {
  description:
    "List the V2 provider instances and their current models from the same live catalog as the composer, including configured custom models, inherited runtime settings, and app-owned orchestration features available to this caller. For a separate top-level thread, use studio_thread_launch; the project's Use worktrees setting decides whether it gets a worktree. A large catalog lists model ids without options (detail.view compact); pass providerInstanceId for one instance in full, then modelOffset=detail.nextModelOffset until it is null.",
  parameters: OrchestratorMcpCapabilitiesInput,
  success: OrchestratorMcpCapabilitiesResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Get orchestration capabilities")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

export const DelegateTaskTool = Tool.make("delegate_task", {
  description:
    "Needs an agent running inside a SpecWithCode thread. Delegate one task to a SpecWithCode-owned child of THIS thread (a coordinator's child is a worker; any other thread's child is its subagent) and run it with only the supplied task prompt, without copying parent conversation history. A model change is not a delegation: to carry this thread's work on another model use studio_thread_configure with continueWith, unless the user asks for a separate thread. Choose providers and models from orchestrator_capabilities, which uses the same live catalog as the composer. Prefer native subagent tools for same-provider work only when they support the chosen model. Use this for any model missing from the native tool, including same-provider work, for cross-provider work, or for explicitly SpecWithCode-owned child tasks. For a code review pass taskClass 'review' and no model: the app picks the reviewer from the project's reviewer order (Settings > Adversarial review), another model family than this thread's, narrowed by the increment's spec.md `## Review` policy, and refuses with each reason instead of substituting a same-family model; the result's review field names the reviewer and anything skipped, so tell the user. Name a model only when the user asks for that one. For every SpecWithCode delegated review round, call delegate_task again with the original brief, the prior findings still open and your responses in the task prompt; for an increment the app adds the last reviewed commit so the reviewer reads only the change since it. Review rounds start automatically: never ask the user to approve a review, a re-review or another round. Rounds are counted per branch; a commit that was already reviewed is not reviewed again, so commit the fixes first. Most changes need 1 or 2 rounds (auth, security, fleet sync and migrations up to 4); stop reviewing once the verdict is ship or only medium and low findings remain. A loop guard ends a review that does not converge (documentation after 4 rounds, a standard change after 6, high-risk work after 8): then settle the findings yourself or end your turn with them in your result for your coordinator. Pass title; it becomes the child thread's name and stays, so name the task's subject, not this round, its deadline or a PR number. End the task prompt by asking for a final result in your response style (a plain short message when that is enough). Track each round by its own taskId (internal; when talking to the user, refer to the child with the result's threadLink copied verbatim, and never build a thread link by hand) and use a distinct clientRequestId per round, stable across retries of that round. The childThreadId is backing storage, not the target for starting another delegated review round through studio_thread_send. Provider, model, model options (see orchestrator_capabilities), runtime mode, and interaction mode inherit unless target overrides them. When the user names a reasoning effort, pass it as target.effort (e.g. 'xhigh' for extra high); it maps to the model's nearest supported level, and unknown target keys are rejected. Prefer mode='async' for long work; mode='wait' blocks until completion or timeout. timeoutMs on mode=wait is only the parent's wait budget and does not cancel the child. waitTimedOut on that wait call means the timeout fired; keep that taskId and read status on later task_status. An async child's completion wakes this thread through a notification, steered into active turns where supported or queued otherwise, so end the turn instead of polling or spawning watchers; use task_status only when the result is needed mid-turn. " +
    INCREMENT_LAUNCH_INSTRUCTION +
    " " +
    SPECWEAVE_SETUP_INSTRUCTION +
    ' With increment "new" there it starts nothing and returns launched false, needs "specweave".',
  parameters: OrchestratorMcpDelegateTaskInput,
  // increment "new" without SpecWeave starts nothing (1396 AC-06).
  success: Schema.Union([OrchestratorMcpDelegateTaskResult, SpecweaveNeededLaunchResult]),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Delegate a child task")
  .annotate(Tool.Destructive, true)
  .annotate(Tool.OpenWorld, true);

export const AdvisorTool = Tool.make("advisor", {
  description:
    "Needs an agent running inside a SpecWithCode thread whose advisor is on. Asks a stronger model to review this thread's work so far; SpecWithCode sends it a brief of the thread (what was asked, what you did, where things stand), so no arguments are needed. Pass focus only to name the one question or decision you most want checked. Good moments: once you understand the task and before the substantive work, before you report the work as done (save results first), and when you are stuck or about to change approach. Results: advice is the review, weigh it and reconcile any conflict with evidence you hold; working means the advisor needs longer, so do what does not depend on it and end your turn, and the advice arrives as your next message (calling advisor again before it arrives picks up the same consult); refused started nothing and message says why; failed means no advice came, carry on without it. Consults are limited per turn; consultsRemaining says how many are left.",
  parameters: OrchestratorMcpAdvisorInput,
  success: OrchestratorMcpAdvisorResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Consult the advisor")
  // Read-only so plan-mode and read-only-sandbox threads may consult: the
  // advisor child runs read-only and the call changes nothing in the workspace.
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false);

/** A child this thread delegated wakes it on completion; a polling loop only costs model round trips. */
export const TASK_STATUS_NO_POLLING_SENTENCE =
  "When a task this thread delegated completes, it wakes this thread, so do not call this in a loop while the child is working: end your turn, or use delegate_task mode=wait when this turn needs the result. A single read mid-turn, or reading the result after that wake, is the expected use.";

const TaskStatusTool = Tool.make("task_status", {
  description:
    "Needs an agent running inside a SpecWithCode thread. Read a SpecWithCode-owned delegated task created by this parent thread. " +
    TASK_STATUS_NO_POLLING_SENTENCE +
    " childRunId identifies the original delegated run. workState distinguishes working, waiting_for_children, and result_available; a completed turn with live nested work is not a completed task. summary is the final task result, including provider errors on failure, and remains stable after publication. When you tell the user, relay its outcome in your response style and link the child; do not paste summary verbatim, but quote provider errors, failing tests and security warnings in it exactly. A project coordinator does not relay: the result stays in the worker's thread. hasPendingChildRuns reports later queued or executing turns in the backing child thread, even after the task is terminal; it does not reopen the task, and task_cancel stops those turns too. latestTerminal* provides later non-monitor turn results. Reading a terminal result acknowledges its automatic parent delivery. " +
    DELEGATED_RESULT_VERIFY_SENTENCE,
  parameters: OrchestratorMcpTaskStatusInput,
  success: OrchestratorMcpDelegateTaskResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Get delegated task status")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const TaskCancelTool = Tool.make("task_cancel", {
  description:
    "Needs an agent running inside a SpecWithCode thread. Stop a SpecWithCode-owned delegated task and dispose its automatic parent delivery. Its child thread stops like a user Stop: the running turn is interrupted, queued turns are held, pull request watches end, and the tasks it delegated stop too. This includes later child-thread runs, even after the task is terminal. A terminal task returns its existing status, and published task results remain available.",
  parameters: OrchestratorMcpTaskCancelInput,
  success: OrchestratorMcpTaskCancelResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Cancel delegated task")
  .annotate(Tool.Destructive, true);

export const ScheduleTaskTool = Tool.make("schedule_task", {
  description:
    "Create persistent work in the app scheduler that runs even when no turn is active. Pass schedule as a STRUCTURED OBJECT, never JSON text. Timers: {type:'interval', everyMs:3600000} is hourly; {type:'fixed_time', timeOfDay:'09:00', weekdays:[1,2,3,4,5]} is weekday mornings; {type:'monthly', dayOfMonth:1, timeOfDay:'09:00'} is monthly. For a one-time task ('once', 'tomorrow at 7', 'in 2 hours') use {type:'once', at:'2026-10-22T07:00:00-04:00'} with a full ISO date-time and offset: it runs once and then turns itself off, while fixed_time repeats every matching day. Report the returned nextRunAt. Reusable work the user starts when needed (monthly bookkeeping, a report, a research brief): {type:'manual'} with a brief; it never runs on its own, and each Run now continues the routine's own thread. Never turn on a cadence the user did not ask for. Webhooks: {type:'webhook'} runs once per request to a generated URL. The run sees the request ONLY through prompt placeholders: {{body.path}} (e.g. {{body.action}}, {{body.release.tag_name}}), {{headers.name}}, {{query.name}}, {{body}}, or {{request}} (method, headers with credentials redacted, and body). For a sender that signs requests, first call request_secret so the user enters the secret privately (never ask for it in chat or invent one), then set signature with the returned secretRef, e.g. GitHub: {type:'webhook', signature:{header:'x-hub-signature-256', encoding:'hex', prefix:'sha256=', secretRef}}. The result's webhookUrl is the public URL to give the user; if it is absent, this environment has no SpecWithCode Connect managed tunnel, so tell the user to enable SpecWithCode Connect remote access rather than sharing a path. Omit projectId for this thread's project. Every routine runs in a thread of its own, titled after it: the first run starts it and later runs continue it, never in the project's coordinator. A coordinator's routines always get their own thread. A worker thread in the routine's project gets its runs in THIS thread by default (bindToCurrentThread=true), for a wake-up such as 'tell me when CI finishes'; pass false to give the routine its own thread. Runtime settings inherit from this thread. A bound thread's runs use the model its next turn would use, and an own thread starts on this thread's model; pass modelSelection only to pin one. For a watch whose condition a shell command can test (disk space, a URL's status, a file appearing), set check so the agent wakes only when the command exits 0 and quiet runs cost nothing (full-access threads only, since the command runs without approval).",
  parameters: OrchestratorMcpScheduleTaskInput,
  success: OrchestratorMcpScheduleTaskResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Schedule a recurring task")
  .annotate(Tool.Destructive, true)
  .annotate(Tool.OpenWorld, true);

const ListScheduledTasksTool = Tool.make("list_scheduled_tasks", {
  parameters: OrchestratorMcpListScheduledTasksInput,
  description:
    "List recurring scheduled tasks in a project (omit projectId for the calling thread's project, or every project when there is no calling thread), including their id, schedule, prompt, enabled state, bound thread, next run time, and last run status. Use the returned scheduledTaskId with update_scheduled_task or delete_scheduled_task.",
  success: OrchestratorMcpListScheduledTasksResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "List scheduled tasks")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const UpdateScheduledTaskTool = Tool.make("update_scheduled_task", {
  description:
    "Update an existing scheduled task by scheduledTaskId (from list_scheduled_tasks). Only the provided fields change; omit a field to leave it as-is. Use enabled=false to pause a task without deleting it. Set bindToCurrentThread to move the task between posting into this thread and sending each run to the project's coordinator.",
  parameters: OrchestratorMcpUpdateScheduledTaskInput,
  success: OrchestratorMcpScheduleTaskResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Update a scheduled task")
  .annotate(Tool.Destructive, true);

const DeleteScheduledTaskTool = Tool.make("delete_scheduled_task", {
  description:
    "Permanently delete a scheduled task by scheduledTaskId (from list_scheduled_tasks). The task stops running immediately. To keep it but stop runs, use update_scheduled_task with enabled=false instead.",
  parameters: OrchestratorMcpDeleteScheduledTaskInput,
  success: OrchestratorMcpDeleteScheduledTaskResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Delete a scheduled task")
  .annotate(Tool.Destructive, true);

const RequestSecretTool = Tool.make("request_secret", {
  description:
    "Ask the user for a secret (a token, API key, signing secret, password) through a private card in this thread, and wait for them to answer. The value is kept by the app and NEVER returned to you or shown in the transcript. When saved, the result carries a secretRef: pass it to a tool that accepts one (e.g. schedule_task's signature.secretRef). It works once. Never ask for secrets in chat, and never invent one.",
  parameters: OrchestratorMcpRequestSecretInput,
  success: OrchestratorMcpRequestSecretResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Request a secret from the user")
  .annotate(Tool.Destructive, false);

const accessDependencies = [
  ...dependencies,
  AccessRequests.AccessRequests,
  ComputerUseBroker.ComputerUseBroker,
  DeviceService.DeviceService,
];

const RequestAccessTool = Tool.make("request_access", {
  description:
    "Ask the user to let you use Mac apps (with the computer_* tools) or simulators and emulators (with the device_* tools), through one access card in this thread, and wait for Allow or Deny. Name every app and device you need in one call and give one sentence on why; the card shows each with its icon. The user picks whether the Allow lasts for this thread or always on this machine. Anything already allowed is not asked again. You do not need this before every app: opening or working in an app you were not allowed yet shows the same card by itself, but asking up front with your reason is clearer. On a Mac, when reading another app's data (Chrome or Safari profiles, Mail, Messages) fails with 'Operation not permitted', ask with permission 'full-disk-access' alone: the card explains the risk, opens System Settings for the user and returns allowed once it is on. Never tell the user to open System Settings yourself.",
  parameters: OrchestratorMcpRequestAccessInput,
  success: OrchestratorMcpRequestAccessResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: accessDependencies,
})
  .annotate(Tool.Title, "Request access to apps or devices")
  .annotate(Tool.Destructive, false);

const AskUserTool = Tool.make("ask_user", {
  description:
    "Ask the user a question you cannot answer from the request, the code or sensible defaults. Never ask the user to relay internal agent messages or handoff receipts, or repeat an answered destination decision. Use supported thread messaging for internal coordination. Ask only a necessary user-only decision or external action, explaining the exact missing capability when relevant: spending money, a public post, a payment flow, an auth change, a data migration, discarding work that exists nowhere else, deleting or shutting down a cloud project, account, billing account, domain or OAuth app (even one you just created), or a physical check only they can do. Never ask them to approve a process step you can take yourself: a review, a re-review or another review round, merging a green pull request, a retry, a release the project's rules already allow, or continuing planned work. Take the recommended option and go on. It shows a decision card in this thread: your question as the title, then lettered options (A, B, C) with a bold label and a one-line description, your recommended choice badged, and a 'reply in chat' link for a free answer. The thread shows as Needs you and the user is notified. This returns at once: the user's answer arrives as your next user message (the question, then the chosen label or their text), so end your turn or keep working on something else. Never repeat the question in chat. Write repository paths as `path/to/file` and full URLs so they open from the card.",
  parameters: OrchestratorMcpAskUserInput,
  success: OrchestratorMcpAskUserResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Ask the user a question")
  .annotate(Tool.Destructive, false);

export const CreateThreadsTool = Tool.make("create_threads", {
  description:
    "Needs an agent running inside a SpecWithCode thread. Create one or more ORDINARY TOP-LEVEL SpecWithCode conversations. This is not delegation and does not create child agents/subagents. For delegated work, choose models from orchestrator_capabilities. Prefer native subagents only when they support the chosen model; otherwise call delegate_task, including for same-provider work. Use create_threads for a batch of separate top-level threads sharing this checkout. Prefer studio_thread_launch for a single thread. Both require the user to request separate/new/top-level threads or conversations. Give each thread a title that names the lasting goal it owns. Each entry may override provider, model, options, effort (target.effort, e.g. 'xhigh'), runtime mode, and interaction mode; omitted settings inherit. Project, branch, and worktree always inherit and cannot be overridden here. For independent implementation, use studio_thread_launch and let the project's Use worktrees setting decide the workspace; never ask the agent to create a worktree or clone in its prompt. Each run of a new thread that completes or fails wakes this thread, so end the turn instead of polling. " +
    INCREMENT_LAUNCH_INSTRUCTION +
    " " +
    SPECWEAVE_SETUP_INSTRUCTION +
    ' With increment "new" there it starts nothing and returns launched false, needs "specweave".',
  parameters: OrchestratorMcpCreateThreadsInput,
  success: Schema.Union([OrchestratorMcpCreateThreadsResult, SpecweaveNeededLaunchResult]),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Create SpecWithCode threads")
  .annotate(Tool.Destructive, true)
  .annotate(Tool.OpenWorld, true);

const ThreadListTool = Tool.make("studio_thread_list", {
  description:
    "List project threads, newest first. A project coordinator with machine omitted discovers every explicit logical-project binding, including archived history. Read partial and members before treating results as complete; unavailable or unauthorized machines are explicit. Use each returned environment-scoped threadRef or threadLink for follow-up tools. Pass machine to list only that machine. Omit projectId for the calling thread's project. Filter by status, title, settled state or includeArchived, and paginate with nextCursor. Pages use current snapshots and can shift as threads change.",
  parameters: OrchestratorMcpThreadListInput,
  success: OrchestratorMcpThreadListResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [...dependencies, ProjectService.ProjectService],
})
  .annotate(Tool.Title, "List SpecWithCode threads")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const ThreadReadTool = Tool.make("studio_thread_read", {
  description:
    "Read durable state and a paginated timeline from any SpecWithCode thread in this environment. The default messages view returns user messages, assistant messages, and proposed plans; activity returns all summarized timeline items. Reading an untruncated terminal assistant result from this parent thread's direct app-owned child acknowledges that child's automatic completion delivery. Without a cursor it returns the newest items; go back with beforePosition=earlierPosition until it is null. afterPosition (-1 for the oldest) reads forward; continue with afterPosition=nextPosition while hasMore. Results are size-limited, never with gaps. Recover long item text with itemId and textOffset=nextTextOffset until nextTextOffset is null; offsets count UTF-16 code units.",
  parameters: OrchestratorMcpThreadReadInput,
  success: OrchestratorMcpThreadReadResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  // Another machine's work reaches only the projects its grant here covers.
  dependencies: [...dependencies, ProjectService.ProjectService],
})
  .annotate(Tool.Title, "Read a SpecWithCode thread")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

export const ThreadUpdateTool = Tool.make("studio_thread_update", {
  description:
    "Update metadata for a thread. Omit threadId to update this thread. Rename a thread when what it owns has changed, for example a one-off task that became a standing role, so its title still says what it is for; a thread progressing through plan, build, review and release has not changed. Use action='rename' with title, action='regenerate_title' with no extra field, action='link_pull_request' with pullRequest, or action='unlink_pull_request'. Workspace and branch changes are intentionally not supported. clientRequestId makes retries idempotent.",
  parameters: ThreadMetadataMcpUpdateInput,
  success: ThreadMetadataMcpUpdateResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [...threadMetadataDependencies, ProjectService.ProjectService],
})
  .annotate(Tool.Title, "Update SpecWithCode thread metadata")
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, false);

const ThreadSendTool = Tool.make("studio_thread_send", {
  description:
    "Send a message to any SpecWithCode thread in this environment. The target cannot have broader permission modes than the caller. Do not use a delegated task's childThreadId to start another review round here; use delegate_task with the full review context and a new clientRequestId for that round. Thread messages do not create a new delegated task or reopen a completed task. mode='auto' starts an idle thread, steers a fully active turn, or queues behind a turn that is not yet steerable. Use queue for a separate follow-up turn, steer for an in-flight update, or restart to interrupt-and-restart the active turn. clientRequestId makes retries idempotent. To route a message the user wrote, pass forwardMessageId instead of message: SpecWithCode delivers the user's words unchanged, shown as theirs and routed by you, never retyped. A thread's queue is held after Stop, a restart or a provider failure. A message sent here (other than /compact or /logout) releases it: the held messages run after this one, in their order (releasedHeldMessages). queueHeld=true means this message is waiting in a held queue and was NOT delivered; check notice and heldQueuedMessages before reporting a handoff as delivered. When you tell the user where the message went, name the thread with the result's threadLink copied verbatim, never its bare title. When your message answers a question the target asked the user (ask_user cards; see studio_pending_request_list), pass answersRequestIds so those cards close; a question left open keeps the thread under Needs you, and the result's openQuestions lists what is still open. A decision the target's Blockers report asked the user for is not answered by a message: it stays open, and waitingOnUser repeats it.",
  parameters: OrchestratorMcpThreadSendInput,
  success: OrchestratorMcpThreadSendResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  // Another machine's work reaches only the projects its grant here covers.
  dependencies: [...dependencies, ProjectService.ProjectService],
})
  .annotate(Tool.Title, "Send to a SpecWithCode thread")
  .annotate(Tool.Destructive, true)
  .annotate(Tool.OpenWorld, true);

const ThreadWaitTool = Tool.make("studio_thread_wait", {
  description:
    "Wait for a SpecWithCode thread run to reach a terminal durable state. Without runId, the latest run at call time is selected; an idle thread returns immediately. Timeout does not interrupt work, so call again or use studio_thread_read/list after timedOut=true. Waiting reports status only and does not acknowledge a delegated result. Use it for short checks, not to sit on another thread's long work: send what you need with studio_thread_send, end your turn, and its reply wakes you.",
  parameters: OrchestratorMcpThreadWaitInput,
  success: OrchestratorMcpThreadWaitResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  // Another machine's work reaches only the projects its grant here covers.
  dependencies: [...dependencies, ProjectService.ProjectService],
})
  .annotate(Tool.Title, "Wait for a SpecWithCode thread")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

export const ThreadsWaitTool = Tool.make("studio_threads_wait", {
  description:
    "Wait on several SpecWithCode threads at once, here or on other machines, such as one worker per machine started with studio_thread_launch. Pass each thread's threadRef or threadLink. mode='all' (default) returns when every thread is done, mode='any' as soon as one is. Returns one row per thread: machine, status, done, and an excerpt of its last reply (lastReplyTruncated=true means studio_thread_read has the rest). A thread that cannot be reached is reported in its row with error, not as a failure of the call. timedOut=true means the budget ran out; nothing is interrupted, so call again. Waiting reports status only and does not acknowledge a delegated result. Older machines without non-acknowledging reads return status only, with lastReply null.",
  parameters: ThreadsWaitInput,
  success: ThreadsWaitResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  // Another machine's work reaches only the projects its grant here covers.
  dependencies: [...dependencies, ProjectService.ProjectService],
})
  .annotate(Tool.Title, "Wait for several SpecWithCode threads")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const ThreadInterruptTool = Tool.make("studio_thread_interrupt", {
  description:
    "Request interruption of a running turn in any SpecWithCode thread in this environment. Without runId, the newest interruptible run is selected. Terminal runs and threads without an active turn return without another side effect. clientRequestId makes retries idempotent.",
  parameters: OrchestratorMcpThreadInterruptInput,
  success: OrchestratorMcpThreadInterruptResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  // Another machine's work reaches only the projects its grant here covers.
  dependencies: [...dependencies, ProjectService.ProjectService],
})
  .annotate(Tool.Title, "Interrupt a SpecWithCode thread")
  .annotate(Tool.Destructive, true);

const ThreadsStopAllTool = Tool.make("studio_threads_stop_all", {
  description:
    "Stop every running thread in a project (omit projectId for this thread's project), except the calling thread. Each stops like the user's Stop button: its running turn is interrupted, its queue is held, and the tasks it delegated stop too. Stopped threads never resume on their own; use studio_threads_continue_all or studio_thread_send to restart them. Threads running in broader modes than the caller are skipped. Use only when the user asks to stop all work. Returns one result per thread; link threads with their threadLink.",
  parameters: OrchestratorMcpThreadsStopAllInput,
  success: OrchestratorMcpThreadsBulkResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Stop all running SpecWithCode threads")
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, true);

const ThreadsContinueAllTool = Tool.make("studio_threads_continue_all", {
  description:
    "Continue every thread in a project (omit projectId for this thread's project), except the calling thread, whose latest run was interrupted, including runs the user stopped. Each gets the Continue button's message, 'Continue where you left off.', on its current model. Retrying continues each interrupted run once. Threads running in broader modes than the caller are skipped. Use only when the user asks to resume stopped work. Returns one result per thread; link threads with their threadLink.",
  parameters: OrchestratorMcpThreadsContinueAllInput,
  success: OrchestratorMcpThreadsBulkResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Continue all interrupted SpecWithCode threads")
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true);

const ThreadMigrateTool = Tool.make("studio_thread_migrate", {
  description:
    "Hand off threads this coordinator owns to another machine. Each thread keeps its owner, the coordinator that started it; only where it runs moves. A file the thread needs that Git does not carry (a build, a .env) goes first with studio_file_transfer. Pass threadIds, or omit them to hand off every running thread of this project that is set to hand off automatically. Returns one result per thread: moved, stayed with the exact reason, or skipped. A machine that is offline, not granted, or not signed in is refused, never substituted.",
  parameters: OrchestratorMcpThreadMigrateInput,
  success: OrchestratorMcpThreadMigrateResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [...dependencies, ProjectService.ProjectService, HandoffMode.HandoffMode],
})
  .annotate(Tool.Title, "Hand off SpecWithCode threads to another machine")
  .annotate(Tool.Destructive, true)
  .annotate(Tool.OpenWorld, true);

const HandoffReadyListTool = Tool.make("studio_handoff_ready_list", {
  description:
    "List this project's threads that have a standby copy here from another machine and that this machine can continue, such as M4's threads when M4 is closed. Each row names the source machine, the checkpoint time, whether the source is unreachable and whether it can be continued now (false while the source still renews its lease).",
  parameters: OrchestratorMcpHandoffReadyListInput,
  success: OrchestratorMcpHandoffReadyListResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [...dependencies, HandoffMode.HandoffMode],
})
  .annotate(Tool.Title, "List SpecWithCode threads ready to continue here")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, false);

const ThreadContinueHereTool = Tool.make("studio_thread_continue_here", {
  description:
    "Continue one handoff-ready thread from studio_handoff_ready_list on this machine, in one call. Returns the thread that continues the work here. Refused while the source machine still renews the thread's lease, so two machines never run it; a thread already continued here returns that thread.",
  parameters: OrchestratorMcpThreadContinueHereInput,
  success: OrchestratorMcpThreadContinueHereResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [...dependencies, ProjectService.ProjectService, HandoffMode.HandoffMode],
})
  .annotate(Tool.Title, "Continue a SpecWithCode thread on this machine")
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true);

export const OrchestratorToolkit = Toolkit.make(
  OrchestratorCapabilitiesTool,
  DelegateTaskTool,
  AdvisorTool,
  TaskStatusTool,
  TaskCancelTool,
  ScheduleTaskTool,
  ListScheduledTasksTool,
  UpdateScheduledTaskTool,
  DeleteScheduledTaskTool,
  RequestSecretTool,
  RequestAccessTool,
  AskUserTool,
  CreateThreadsTool,
  ThreadListTool,
  ThreadReadTool,
  ThreadUpdateTool,
  ThreadSendTool,
  ThreadWaitTool,
  ThreadsWaitTool,
  ThreadInterruptTool,
  ThreadsStopAllTool,
  ThreadsContinueAllTool,
  ThreadMigrateTool,
  HandoffReadyListTool,
  ThreadContinueHereTool,
);
