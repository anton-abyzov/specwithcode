import { TeamRulesCarried } from "./teamRules.ts";
import { ExecutionEnvironmentPlatformArch, ExecutionEnvironmentPlatformOs } from "./environment.ts";
import {
  OrchestratorMcpMachineHardware,
  OrchestratorMcpMachineLoad,
  OrchestratorMcpMachineLoadSample,
} from "./studioFleet.ts";
import { LifecycleGoal } from "./threadLifecycleEvidence.ts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";

import {
  ContextTransferId,
  EnvironmentId,
  IsoDateTime,
  MessageId,
  NodeId,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  RunId,
  RuntimeRequestId,
  ScheduledTaskId,
  SecretRef,
  ThreadId,
  TrimmedNonEmptyString,
  TurnItemId,
} from "./baseSchemas.ts";
import {
  ScheduledTaskBrief,
  ScheduledTaskCheck,
  ScheduledTaskDefinitionHash,
  ScheduledTaskRunStatus,
  ScheduledTaskSchedule,
  ScheduledTaskUpsertSchedule,
} from "./scheduledTask.ts";
import { HandoffMachineThreadOutcome } from "./handoffMode.ts";
import { ProviderModelTier } from "./adversarialReview.ts";
import { AdvisorConsultInput, AdvisorConsultResult } from "./advisor.ts";
import { ModelSelection } from "./modelSelection.ts";
import {
  LearnedModelPreference,
  LearnedModelPreferenceAction,
  ModelLane,
  PreferenceKeyword,
  TaskClass,
  TaskRoutingDecision,
} from "./taskRouting.ts";
import { ProviderInteractionMode, RuntimeMode } from "./providerPolicy.ts";
import { ThreadLinkedPullRequest } from "./threadPullRequest.ts";
import {
  ThreadExecutionHistoryEntry,
  ThreadExecutionState,
  ThreadSourceRoot,
} from "./threadExecution.ts";
import { ThreadTitleRegeneration } from "./threadTitle.ts";
import {
  OrchestrationV2Actor,
  OrchestrationV2CreationSource,
  OrchestrationV2RunStatus,
  OrchestrationV2TurnItemStatus,
} from "./orchestrationV2.ts";
import {
  ProviderOptionDescriptor,
  ProviderOptionSelection,
  ProviderOptionSelectionValue,
} from "./model.ts";
import { ProviderDriverKind, ProviderInstanceId } from "./providerInstance.ts";

const OrchestratorMcpPrompt = TrimmedNonEmptyString.check(Schema.isMaxLength(120_000)).annotate({
  description: "Complete task or message text for the target agent.",
});
const OrchestratorMcpTitle = TrimmedNonEmptyString.check(Schema.isMaxLength(512)).annotate({
  description: "Optional concise display title.",
});
/**
 * How an agent names a thread. The title is how the user finds the thread for
 * as long as it lives, so it names what the thread owns, not the first ask.
 */
export const THREAD_TITLE_RULE =
  "3-6 words naming the lasting goal the thread owns, not the wording of the first ask: no deadlines, time windows, dates, version, PR or run numbers, review rounds, or status words such as done or finished.";
const ORCHESTRATOR_MCP_THREAD_TITLE_DESCRIPTION = `The thread's name: ${THREAD_TITLE_RULE} Omit it only when no short name fits; the thread is then named from its task.`;
const OrchestratorMcpThreadTitle = TrimmedNonEmptyString.check(Schema.isMaxLength(512)).annotate({
  description: ORCHESTRATOR_MCP_THREAD_TITLE_DESCRIPTION,
});
const OrchestratorMcpClientRequestId = TrimmedNonEmptyString.check(
  Schema.isMaxLength(256),
).annotate({ description: "Stable idempotency key to reuse when retrying this mutation." });

/**
 * Another of the user's machines, as `studio_machine_list` names it: its fleet
 * id or its label (case-insensitive), or "local" for this machine.
 */
export const OrchestratorMcpMachineTarget = TrimmedNonEmptyString.check(
  Schema.isMaxLength(80),
).annotate({
  description:
    "Machine to act on: a fleet id or label from studio_machine_list, or 'local'. Omit for this machine.",
});
export type OrchestratorMcpMachineTarget = typeof OrchestratorMcpMachineTarget.Type;

/** The machine a remote thread lives on, as tool results report it. */
export const OrchestratorMcpMachineRef = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  environmentId: EnvironmentId,
});
export type OrchestratorMcpMachineRef = typeof OrchestratorMcpMachineRef.Type;

/**
 * What a machine says about itself for placing work on it. Absent from older
 * machines, and `iosSimulators` is absent while it is not known yet: both read
 * as unknown, never as "cannot".
 */
export const OrchestratorMcpMachinePlatform = Schema.Struct({
  os: ExecutionEnvironmentPlatformOs,
  arch: ExecutionEnvironmentPlatformArch,
  /** macOS whose selected Xcode has a working `simctl`, so iOS Simulators can run there. */
  iosSimulators: Schema.optional(Schema.Boolean),
  /** macOS with a full Xcode selected, so `xcodebuild` runs; Command Line Tools alone is false. */
  xcodeBuild: Schema.optional(Schema.Boolean),
});
export type OrchestratorMcpMachinePlatform = typeof OrchestratorMcpMachinePlatform.Type;

export {
  OrchestratorMcpMachineHardware,
  OrchestratorMcpMachineLoad,
  OrchestratorMcpMachineLoadSample,
};

/**
 * What a thread's work needs from the machine it runs on: "ios_simulator" is
 * macOS that can run iOS Simulators, "macos" is any Mac, best one with full Xcode.
 */
export const OrchestratorMcpLaunchNeed = Schema.Literals(["ios_simulator", "macos"]);
export type OrchestratorMcpLaunchNeed = typeof OrchestratorMcpLaunchNeed.Type;

/** The most machines one chain of remote launches may name. */
export const ORCHESTRATOR_MCP_DELEGATION_MAX_PATH = 16;

/**
 * Which machines a remote launch came through, oldest first, ending with the
 * machine that sends it, and how many machine hops it has made. Set by
 * Persi itself on launches between machines; the receiving machine
 * refuses a launch whose path already names it or whose hops exceed what it
 * allows the sender.
 */
export const OrchestratorMcpDelegation = Schema.Struct({
  path: Schema.Array(EnvironmentId).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(ORCHESTRATOR_MCP_DELEGATION_MAX_PATH),
  ),
  hops: PositiveInt.check(Schema.isLessThanOrEqualTo(ORCHESTRATOR_MCP_DELEGATION_MAX_PATH)),
  singleHop: Schema.optionalKey(Schema.Literal(true)),
  /** The ceiling the work carries. An older machine ignores it, so the sender checks first. */
  carried: Schema.optional(TeamRulesCarried),
}).annotate({
  description:
    "Set by Persi between machines; agents never pass it. The machines this launch came through and its hop count.",
});
export type OrchestratorMcpDelegation = typeof OrchestratorMcpDelegation.Type;

/**
 * Who on the sending machine asked for a launch there: the outside client's
 * name, or the thread that started it. Display text for the new thread's
 * badge only; the machine that runs it trusts nothing else in it, and a
 * machine from before it ignores it.
 */
export const OrchestratorMcpOriginHint = Schema.Struct({
  clientLabel: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
  parentThreadId: Schema.optional(ThreadId),
  /** The starting thread's project, named for a machine that has no copy of it. */
  projectLabel: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
}).annotate({
  description:
    "Set by Persi between machines; agents never pass it. Who on the sending machine started this launch, shown on the new thread.",
});
export type OrchestratorMcpOriginHint = typeof OrchestratorMcpOriginHint.Type;

/**
 * OpenCode 1.15 has been observed serializing nested MCP union objects as JSON
 * strings. Keep the structured object as the documented form while accepting
 * that compatibility shape at the tool boundary and decoding it immediately.
 */
const OrchestratorMcpScheduleFromJsonString = Schema.fromJsonString(
  ScheduledTaskUpsertSchedule,
).annotate({
  description:
    "Compatibility-only JSON encoding of the schedule object. Prefer a structured object.",
});

const OrchestratorMcpSchedule = Schema.Union([
  ScheduledTaskUpsertSchedule,
  OrchestratorMcpScheduleFromJsonString,
]).annotate({
  description:
    "Trigger object: {type:'interval', everyMs}, {type:'fixed_time', timeOfDay, weekdays?} (repeats every matching day), {type:'once', at} for a one-time run at an ISO date-time (turns itself off after it runs), {type:'monthly', dayOfMonth (1-28), timeOfDay}, {type:'manual'} to run only when asked (Run now or run_scheduled_task_now), or {type:'webhook'} to run on each request to a generated URL. Never stringify it unless the provider requires the compatibility form.",
});

/**
 * Shorthand `{ id: value }` record form for target model options. Unlike the
 * legacy-tolerant `ProviderOptionSelections` persistence schema, this decodes
 * strictly: a value that is not a string or boolean fails the request rather
 * than being silently dropped.
 */
const OrchestratorMcpTargetOptionsFromRecord = Schema.Record(
  Schema.String,
  ProviderOptionSelectionValue,
).pipe(
  Schema.decodeTo(
    Schema.Array(ProviderOptionSelection),
    SchemaTransformation.transformEffect({
      decode: (record) =>
        Effect.succeed(Object.entries(record).map(([id, value]) => ({ id, value }))),
      encode: (selections: ReadonlyArray<ProviderOptionSelection>) =>
        Effect.succeed(
          Object.fromEntries(selections.map((selection) => [selection.id, selection.value])),
        ),
    }),
  ),
);

export const OrchestratorMcpTargetOptions = Schema.Union([
  Schema.Array(ProviderOptionSelection),
  OrchestratorMcpTargetOptionsFromRecord,
]);
export type OrchestratorMcpTargetOptions = typeof OrchestratorMcpTargetOptions.Type;

export const OrchestratorMcpTierHint = ProviderModelTier.annotate({
  description:
    "With a provider named and no model: regular starts on that provider's everyday model, frontier on its strongest. Omitted means frontier when taskLane is complex, else regular. A named model always wins.",
});

const OrchestratorMcpTargetFields = {
  providerInstanceId: Schema.optional(
    ProviderInstanceId.annotate({
      description: "Configured provider instance id from orchestrator_capabilities.",
    }),
  ),
  driverKind: Schema.optional(
    ProviderDriverKind.annotate({
      description: "Provider driver kind; prefer providerInstanceId when available.",
    }),
  ),
  model: Schema.optional(
    TrimmedNonEmptyString.annotate({
      description: "Model id advertised for the selected provider instance.",
    }),
  ),
  /**
   * Model option selections for the child (for example reasoning effort).
   * Accepts the canonical `[{ id, value }]` array or the shorthand
   * `{ id: value }` record; valid ids come from the option descriptors
   * advertised by orchestrator_capabilities. When omitted, options inherit
   * from the parent only when the child runs the parent's provider and model.
   */
  options: Schema.optional(
    OrchestratorMcpTargetOptions.annotate({
      description: "Model option selections advertised by orchestrator_capabilities.",
    }),
  ),
  effort: Schema.optional(TrimmedNonEmptyString).annotate({
    description:
      "Reasoning effort the user asked for, e.g. 'low', 'medium', 'high', 'xhigh' (extra high) or 'max'. Mapped to the model's own effort option; when the model lacks that level the nearest one it offers is used, and a model without an effort setting is rejected.",
  }),
  tier: Schema.optional(OrchestratorMcpTierHint),
};
// An unknown key (for example `reasoningEffort`) must fail the call instead
// of being dropped, or the child silently runs at the default.
export const OrchestratorMcpTarget = Schema.StructWithRest(
  Schema.Struct(OrchestratorMcpTargetFields),
  [Schema.Record(Schema.String, Schema.Unknown)],
).check(
  Schema.makeFilter((value) => {
    const unknown = Object.keys(value).filter((key) => !(key in OrchestratorMcpTargetFields));
    return unknown.length === 0
      ? true
      : `Unknown target key(s): ${unknown.join(", ")}. Use target.effort for reasoning effort and target.options for other model options.`;
  }),
);
export type OrchestratorMcpTarget = typeof OrchestratorMcpTarget.Type;

export const OrchestratorMcpRuntimeMode = Schema.Union([Schema.Literal("inherit"), RuntimeMode]);
export type OrchestratorMcpRuntimeMode = typeof OrchestratorMcpRuntimeMode.Type;

export const OrchestratorMcpInteractionMode = Schema.Union([
  Schema.Literal("inherit"),
  ProviderInteractionMode,
]);
export type OrchestratorMcpInteractionMode = typeof OrchestratorMcpInteractionMode.Type;

export const OrchestratorMcpTaskRole = Schema.Literals([
  "implementation",
  "research",
  "review",
  "design",
  "test",
  "general",
]);
export type OrchestratorMcpTaskRole = typeof OrchestratorMcpTaskRole.Type;

export const OrchestratorMcpDelegatedTaskStatus = Schema.Literals([
  "queued",
  "running",
  "waiting",
  "completed",
  "failed",
  "cancelled",
  "interrupted",
]);
export type OrchestratorMcpDelegatedTaskStatus = typeof OrchestratorMcpDelegatedTaskStatus.Type;

export const OrchestratorMcpTerminalDelegatedTaskStatus = Schema.Literals([
  "completed",
  "failed",
  "cancelled",
  "interrupted",
]);
export type OrchestratorMcpTerminalDelegatedTaskStatus =
  typeof OrchestratorMcpTerminalDelegatedTaskStatus.Type;

export const OrchestratorMcpTaskClassHint = TaskClass.annotate({
  description:
    "Optional kind of work, used only when Auto model routing is on and no model is named: translation, transcript (speech or transcript processing; audio is transcribed by a speech-to-text tool first, never by the text model), summary, research, animation-draft, animation-final, code, review, design or general. A named model always wins.",
});

/**
 * Shown on the increment parameter of delegate_task and create_threads. A
 * description on the refined string does not reach the published JSON Schema,
 * so those fields annotate the optional key with it as well (1757).
 */
export const ORCHESTRATOR_MCP_INCREMENT_REF_DESCRIPTION =
  'SpecWeave increment for this work: an open increment number (NNNN) or full folder name, "new" when it must be planned first (anything past a small fix), or "none" for a question, a review or a small fix. Omitted, a worker inherits the increment its caller is bound to. A ref that does not resolve, or names a closed increment, launches nothing. In a project without SpecWeave, "new" starts nothing and returns launched false with needs "specweave"; call request_specweave_setup instead, and never run `specweave create-increment` there. Post the returned spec as [NNNN](<specPath>).';

export const OrchestratorMcpIncrementRef = TrimmedNonEmptyString.check(
  Schema.isMaxLength(120),
).annotate({ description: ORCHESTRATOR_MCP_INCREMENT_REF_DESCRIPTION });

export const OrchestratorMcpLaunchIncrement = Schema.Struct({
  incrementId: Schema.String,
  title: Schema.NullOr(Schema.String),
  specPath: Schema.String.annotate({
    description:
      "Absolute path of the increment's spec.md (its folder when it has none). Post it to the user as [NNNN](<specPath>).",
  }),
  inheritedFrom: Schema.optional(
    ThreadId.annotate({
      description: "Set when no increment was passed and the worker inherited its caller's.",
    }),
  ),
}).annotate({ description: "The SpecWeave increment the new thread is bound to." });
export type OrchestratorMcpLaunchIncrement = typeof OrchestratorMcpLaunchIncrement.Type;

const OrchestratorMcpLaunchWarning = Schema.String.annotate({
  description: "Something the caller should fix next time, such as a missing increment.",
});

export const OrchestratorMcpTaskLaneHint = ModelLane.annotate({
  description:
    "Your judgement of the task, used when no model is named and the user's model lanes are set: complex for hard, open-ended or creative work (architecture, a new design, deep debugging, research synthesis, anything where a stronger model changes the result), routine for well-specified work (small fixes, docs, releases by a documented process, translation, summaries, status checks). The worker starts on the first available model of that lane. Omit it to let the app classify the task; a named model always wins.",
});

export const OrchestratorMcpDelegateTaskInput = Schema.Struct({
  task: OrchestratorMcpPrompt.annotate({
    description: "Self-contained task for one delegated child agent/subagent.",
  }),
  target: Schema.optional(OrchestratorMcpTarget),
  taskClass: Schema.optional(OrchestratorMcpTaskClassHint),
  taskLane: Schema.optional(OrchestratorMcpTaskLaneHint),
  // The refined string's description does not reach the JSON Schema; the key carries it (1757).
  title: Schema.optional(OrchestratorMcpThreadTitle).annotate({
    description: ORCHESTRATOR_MCP_THREAD_TITLE_DESCRIPTION,
  }),
  role: Schema.optional(
    OrchestratorMcpTaskRole.annotate({
      description:
        "Deprecated; accepted for compatibility. Put what the child should do in task. review only adds a pointer to the sw-review skill; other values add nothing.",
    }),
  ),
  mode: Schema.optional(
    Schema.Literals(["async", "wait"]).annotate({
      description:
        "Defaults to async. Use wait only when this turn needs the child's result before you can continue.",
    }),
  ),
  timeoutMs: Schema.optional(Schema.Finite).annotate({
    description:
      "Wait budget for mode=wait only. Default 4 minutes. Elapsing it returns waitTimedOut=true on that call and does not cancel the child.",
  }),
  clientRequestId: Schema.optional(OrchestratorMcpClientRequestId),
  runtimeMode: Schema.optional(OrchestratorMcpRuntimeMode),
  interactionMode: Schema.optional(OrchestratorMcpInteractionMode),
  machine: Schema.optional(
    OrchestratorMcpMachineTarget.annotate({
      description:
        "Only 'local' is accepted: delegated children always run on this machine. Start work on another machine with studio_thread_launch and machine.",
    }),
  ),
  increment: Schema.optional(OrchestratorMcpIncrementRef).annotate({
    description: ORCHESTRATOR_MCP_INCREMENT_REF_DESCRIPTION,
  }),
});
export type OrchestratorMcpDelegateTaskInput = typeof OrchestratorMcpDelegateTaskInput.Type;

/** The `advisor` tool: a stronger model reviews the calling thread's work so far. */
export const OrchestratorMcpAdvisorInput = AdvisorConsultInput;
export type OrchestratorMcpAdvisorInput = typeof OrchestratorMcpAdvisorInput.Type;
export const OrchestratorMcpAdvisorResult = AdvisorConsultResult;
export type OrchestratorMcpAdvisorResult = typeof OrchestratorMcpAdvisorResult.Type;

const OrchestratorMcpThreadLink = Schema.String.annotate({
  description:
    "Ready-made Markdown link to this thread, [title](studio://thread/<encoded id>). Copy it verbatim when naming the thread to the user; never build a thread link by hand.",
});

export const OrchestratorMcpDelegateReview = Schema.Struct({
  reviewer: Schema.String.annotate({
    description: "The reviewing model and the provider serving it.",
  }),
  reviewerFamily: Schema.String,
  authorFamily: Schema.String.annotate({
    description: "Family of the calling thread's model, whose work is reviewed.",
  }),
  crossFamily: Schema.Boolean,
  chosenBy: Schema.Literals(["review-order", "caller"]).annotate({
    description:
      "review-order: picked from the project's reviewer order (Settings > Models > Tracks > Adversarial review) and the increment's review policy; caller: the model named in target.",
  }),
  policy: Schema.optional(
    Schema.String.annotate({ description: "The increment's spec.md `## Review` policy." }),
  ),
  skipped: Schema.Array(Schema.Struct({ reviewer: Schema.String, reason: Schema.String })).annotate(
    {
      description:
        "Reviewers passed over before this one, with why. Tell the user when a preferred reviewer was skipped.",
    },
  ),
  warning: Schema.optional(
    Schema.String.annotate({
      description:
        "Set when the review is the author's own family or not what the policy asks for; tell the user.",
    }),
  ),
});
export type OrchestratorMcpDelegateReview = typeof OrchestratorMcpDelegateReview.Type;

export const OrchestratorMcpDelegateTaskResult = Schema.Struct({
  taskId: NodeId,
  childThreadId: ThreadId,
  threadLink: OrchestratorMcpThreadLink,
  childRunId: Schema.NullOr(RunId),
  childNodeId: NodeId,
  status: OrchestratorMcpDelegatedTaskStatus,
  workState: Schema.Literals(["working", "waiting_for_children", "result_available"]),
  hasPendingChildRuns: Schema.Boolean,
  heldQueuedMessages: Schema.optional(
    NonNegativeInt.annotate({
      description:
        "Queued messages waiting in this thread's held queue (after Stop, a restart or a provider failure). They are not delivered until the queue is resumed: by the user's Resume, by studio_queue_resume, or by another message sent to the thread. Omitted when nothing is held.",
    }),
  ),
  latestTerminalRunId: Schema.NullOr(RunId),
  latestTerminalStatus: Schema.NullOr(OrchestratorMcpTerminalDelegatedTaskStatus),
  latestTerminalSummary: Schema.NullOr(Schema.String),
  latestTerminalResultContextTransferId: Schema.NullOr(ContextTransferId),
  providerInstanceId: ProviderInstanceId,
  model: Schema.NullOr(Schema.String),
  effort: Schema.optional(
    Schema.String.annotate({
      description: "Reasoning effort option the child was started with, when one was set.",
    }),
  ),
  routing: Schema.optional(
    TaskRoutingDecision.annotate({
      description:
        "Set when Auto model routing chose the model: the task class, the reason and the baseline it left. If this task fails and `escalation` is set, you may retry it once with that provider and model; it is never retried for you.",
    }),
  ),
  summary: Schema.NullOr(Schema.String),
  resultContextTransferId: Schema.NullOr(ContextTransferId),
  openQuestions: Schema.optional(
    Schema.Array(
      Schema.Struct({
        requestId: RuntimeRequestId,
        header: Schema.String,
        question: Schema.String,
      }),
    ).annotate({
      description:
        "Questions your subagent asked with ask_user that are still open. They are yours to settle, not the user's: the app stops showing them as waiting on the user once you finish a turn after the child ended. Answer one with studio_pending_request_respond (or studio_thread_send with answersRequestIds), or put a decision only the user can make in your own report's Blockers. Omitted when none are open, and always for a project coordinator: its workers' questions are the user's.",
    }),
  ),
  waitTimedOut: Schema.Boolean.annotate({
    description:
      "True only on that mode=wait call when timeoutMs elapsed. The timeout does not cancel the child. Later task_status reads return false and use status for liveness.",
  }),
  increment: Schema.optional(OrchestratorMcpLaunchIncrement),
  warning: Schema.optional(OrchestratorMcpLaunchWarning),
  loadNote: Schema.optional(
    Schema.String.annotate({
      description:
        "Set when this machine was busy as the task started: why, and which other machines allow workers and are free. Start further independent work there with studio_thread_launch {machine}.",
    }),
  ),
  review: Schema.optional(
    OrchestratorMcpDelegateReview.annotate({
      description:
        "Set for review tasks (taskClass review or role review): who reviews, whose work, and which reviewers were skipped.",
    }),
  ),
});
export type OrchestratorMcpDelegateTaskResult = typeof OrchestratorMcpDelegateTaskResult.Type;

export const OrchestratorMcpTaskStatusInput = Schema.Struct({
  taskId: NodeId,
});
export type OrchestratorMcpTaskStatusInput = typeof OrchestratorMcpTaskStatusInput.Type;

export const OrchestratorMcpTaskCancelInput = Schema.Struct({
  taskId: NodeId,
  reason: Schema.optional(Schema.String.check(Schema.isMaxLength(2_000))),
  clientRequestId: Schema.optional(OrchestratorMcpClientRequestId),
});
export type OrchestratorMcpTaskCancelInput = typeof OrchestratorMcpTaskCancelInput.Type;

export const OrchestratorMcpTaskCancelResult = Schema.Struct({
  taskId: NodeId,
  status: Schema.Literals(["cancel_requested", "completed", "failed", "cancelled", "interrupted"]),
});
export type OrchestratorMcpTaskCancelResult = typeof OrchestratorMcpTaskCancelResult.Type;

export const OrchestratorMcpCreateThreadRequest = Schema.Struct({
  prompt: Schema.optional(OrchestratorMcpPrompt),
  // The refined string's description does not reach the JSON Schema; the key carries it (1757).
  title: Schema.optional(OrchestratorMcpThreadTitle).annotate({
    description: ORCHESTRATOR_MCP_THREAD_TITLE_DESCRIPTION,
  }),
  target: Schema.optional(OrchestratorMcpTarget),
  taskClass: Schema.optional(OrchestratorMcpTaskClassHint),
  taskLane: Schema.optional(OrchestratorMcpTaskLaneHint),
  runtimeMode: Schema.optional(OrchestratorMcpRuntimeMode),
  interactionMode: Schema.optional(OrchestratorMcpInteractionMode),
  increment: Schema.optional(OrchestratorMcpIncrementRef).annotate({
    description: ORCHESTRATOR_MCP_INCREMENT_REF_DESCRIPTION,
  }),
});
export type OrchestratorMcpCreateThreadRequest = typeof OrchestratorMcpCreateThreadRequest.Type;

export const OrchestratorMcpCreateThreadsInput = Schema.Struct({
  threads: Schema.Array(OrchestratorMcpCreateThreadRequest).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(20),
  ),
  clientRequestId: Schema.optional(OrchestratorMcpClientRequestId),
});
export type OrchestratorMcpCreateThreadsInput = typeof OrchestratorMcpCreateThreadsInput.Type;

export const OrchestratorMcpCreatedThreadStatus = Schema.Union([
  Schema.Literal("idle"),
  Schema.Literal("preparing"),
  Schema.Literal("starting"),
  OrchestratorMcpDelegatedTaskStatus,
  Schema.Literal("rolled_back"),
]);
export type OrchestratorMcpCreatedThreadStatus = typeof OrchestratorMcpCreatedThreadStatus.Type;

export const OrchestratorMcpCreatedThread = Schema.Struct({
  threadId: ThreadId,
  threadLink: OrchestratorMcpThreadLink,
  runId: Schema.NullOr(RunId),
  status: OrchestratorMcpCreatedThreadStatus,
  title: Schema.String,
  createdBy: OrchestrationV2Actor,
  creationSource: OrchestrationV2CreationSource,
  providerInstanceId: ProviderInstanceId,
  model: Schema.String,
  effort: Schema.optional(
    Schema.String.annotate({
      description: "Reasoning effort option the thread was started with, when one was set.",
    }),
  ),
  routing: Schema.optional(TaskRoutingDecision),
  increment: Schema.optional(OrchestratorMcpLaunchIncrement),
  warning: Schema.optional(OrchestratorMcpLaunchWarning),
});
export type OrchestratorMcpCreatedThread = typeof OrchestratorMcpCreatedThread.Type;

export const OrchestratorMcpCreateThreadsResult = Schema.Struct({
  threads: Schema.Array(OrchestratorMcpCreatedThread),
});
export type OrchestratorMcpCreateThreadsResult = typeof OrchestratorMcpCreateThreadsResult.Type;

export const OrchestratorMcpThreadStatus = Schema.Union([
  Schema.Literal("idle"),
  OrchestrationV2RunStatus,
]);
export type OrchestratorMcpThreadStatus = typeof OrchestratorMcpThreadStatus.Type;

const OrchestratorMcpProjectTarget = Schema.optional(
  ProjectId.annotate({
    description:
      "Project to act on. Omit for the calling thread's project; required when the caller is not a Persi thread.",
  }),
);

export const OrchestratorMcpThreadListInput = Schema.Struct({
  machine: Schema.optional(
    OrchestratorMcpMachineTarget.annotate({
      description:
        "List one machine only. Omit machine for a coordinator's logical-project inventory. projectId on an explicit remote machine names its project.",
    }),
  ),
  projectId: OrchestratorMcpProjectTarget,
  statuses: Schema.optional(
    Schema.Array(OrchestratorMcpThreadStatus).check(Schema.isMaxLength(10)),
  ),
  titleContains: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(256))),
  settled: Schema.optional(Schema.Boolean),
  includeSubagents: Schema.optional(Schema.Boolean),
  includeArchived: Schema.optional(
    Schema.Boolean.annotate({
      description:
        "Include archived threads; defaults to true for a federated coordinator inventory, false for a single machine.",
    }),
  ),
  cursor: Schema.optional(NonNegativeInt),
  limit: Schema.optional(PositiveInt.check(Schema.isLessThanOrEqualTo(100))),
});
export type OrchestratorMcpThreadListInput = typeof OrchestratorMcpThreadListInput.Type;

/** Where a thread lives and runs; see threadExecution.ts. Omitted by older servers. */
const OrchestratorMcpThreadExecutionFields = {
  ownerMachineId: Schema.optional(
    EnvironmentId.annotate({
      description: "Environment id of the machine the thread lives on (its project's machine).",
    }),
  ),
  executionMachineId: Schema.optional(
    EnvironmentId.annotate({
      description:
        "Environment id of the machine that runs the thread now. Differs from ownerMachineId after a handoff.",
    }),
  ),
  executionMachineLabel: Schema.optional(Schema.String),
  executionState: Schema.optional(
    ThreadExecutionState.annotate({
      description:
        "running: the execution machine holds the thread's lease. fenced: this copy was handed off and takes no new turns. unknown: the execution machine is unreachable; executionLastSeenAt says when it last answered. Never read unknown as idle.",
    }),
  ),
  executionLastSeenAt: Schema.optional(Schema.NullOr(IsoDateTime)),
} as const;

export const OrchestratorMcpThreadListItem = Schema.Struct({
  threadId: ThreadId,
  /** Always use the compound reference for cross-machine reads. */
  threadRef: Schema.optional(Schema.String),
  environmentId: Schema.optional(EnvironmentId),
  projectId: Schema.optional(ProjectId),
  machine: Schema.optional(OrchestratorMcpMachineRef),
  archived: Schema.optional(Schema.Boolean),
  title: Schema.String,
  threadLink: OrchestratorMcpThreadLink,
  createdBy: OrchestrationV2Actor,
  creationSource: OrchestrationV2CreationSource,
  status: OrchestratorMcpThreadStatus,
  /** The current actionable card, absent when none is open; older peers omit it. */
  waiting: Schema.optional(Schema.Struct({ requestId: RuntimeRequestId, kind: Schema.String })),
  latestRunId: Schema.NullOr(RunId),
  providerInstanceId: ProviderInstanceId,
  model: Schema.String,
  runtimeMode: RuntimeMode,
  interactionMode: ProviderInteractionMode,
  linkedPullRequest: Schema.NullOr(ThreadLinkedPullRequest),
  settled: Schema.Boolean,
  settledAt: Schema.NullOr(IsoDateTime),
  parentThreadId: Schema.NullOr(ThreadId),
  relationshipToParent: Schema.NullOr(Schema.Literals(["fork", "subagent"])),
  itemCount: NonNegativeInt,
  heldQueuedMessages: Schema.optional(
    NonNegativeInt.annotate({
      description:
        "Queued messages waiting in this thread's held queue (after Stop, a restart or a provider failure). They are not delivered until the queue is resumed: by the user's Resume, by studio_queue_resume, or by another message sent to the thread. Omitted when nothing is held.",
    }),
  ),
  ...OrchestratorMcpThreadExecutionFields,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type OrchestratorMcpThreadListItem = typeof OrchestratorMcpThreadListItem.Type;

export const OrchestratorMcpProjectThreadInventoryMember = Schema.Struct({
  environmentId: EnvironmentId,
  projectId: ProjectId,
  machine: Schema.optional(OrchestratorMcpMachineRef),
  status: Schema.Literals(["complete", "partial", "unavailable"]),
  total: Schema.optional(NonNegativeInt),
  code: Schema.optional(Schema.String),
  message: Schema.optional(Schema.String),
});
export type OrchestratorMcpProjectThreadInventoryMember =
  typeof OrchestratorMcpProjectThreadInventoryMember.Type;

export const OrchestratorMcpThreadListResult = Schema.Struct({
  logicalProjectId: Schema.optional(Schema.String),
  /** False only when every linked binding answered completely. total is a lower bound when true. */
  partial: Schema.optional(Schema.Boolean),
  members: Schema.optional(Schema.Array(OrchestratorMcpProjectThreadInventoryMember)),
  /** Acknowledges archive support; absent on older servers. */
  includeArchived: Schema.optional(Schema.Boolean),
  machine: Schema.optional(OrchestratorMcpMachineRef),
  projectId: ProjectId,
  /** The calling thread, or null when the caller is not a Studio thread. */
  currentThreadId: Schema.NullOr(ThreadId),
  threads: Schema.Array(OrchestratorMcpThreadListItem),
  nextCursor: Schema.NullOr(NonNegativeInt),
  total: NonNegativeInt,
});
export type OrchestratorMcpThreadListResult = typeof OrchestratorMcpThreadListResult.Type;

export const OrchestratorMcpThreadReadInput = Schema.Struct({
  /** False reads without acknowledging a delegated result; omitted keeps normal read behavior. */
  acknowledgeResult: Schema.optional(Schema.Boolean),
  machine: Schema.optional(OrchestratorMcpMachineTarget),
  threadId: ThreadId,
  itemId: Schema.optional(TurnItemId),
  textOffset: Schema.optional(NonNegativeInt),
  view: Schema.optional(Schema.Literals(["messages", "activity"])),
  /** Reads forward from after this position; -1 starts at the oldest item. */
  afterPosition: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(-1))),
  /** Reads back: the newest items before this position (a result's earlierPosition). Without either cursor a read ends at the newest item. */
  beforePosition: Schema.optional(NonNegativeInt),
  limit: Schema.optional(PositiveInt.check(Schema.isLessThanOrEqualTo(100))),
  runLimit: Schema.optional(PositiveInt.check(Schema.isLessThanOrEqualTo(50))),
  maxCharsPerItem: Schema.optional(PositiveInt.check(Schema.isLessThanOrEqualTo(50_000))),
});
export type OrchestratorMcpThreadReadInput = typeof OrchestratorMcpThreadReadInput.Type;

export const OrchestratorMcpThreadDetail = Schema.Struct({
  /** Durable required goal work, including stable IDs for independent evidence updates. */
  goal: Schema.optional(LifecycleGoal),
  threadId: ThreadId,
  projectId: ProjectId,
  title: Schema.String,
  createdBy: OrchestrationV2Actor,
  creationSource: OrchestrationV2CreationSource,
  status: OrchestratorMcpThreadStatus,
  latestRunId: Schema.NullOr(RunId),
  activeRunId: Schema.NullOr(RunId),
  providerInstanceId: ProviderInstanceId,
  model: Schema.String,
  runtimeMode: RuntimeMode,
  interactionMode: ProviderInteractionMode,
  linkedPullRequest: Schema.NullOr(ThreadLinkedPullRequest),
  titleRegeneration: Schema.NullOr(ThreadTitleRegeneration),
  branch: Schema.NullOr(Schema.String),
  worktreePath: Schema.NullOr(Schema.String),
  parentThreadId: Schema.NullOr(ThreadId),
  relationshipToParent: Schema.NullOr(Schema.Literals(["fork", "subagent"])),
  runCount: NonNegativeInt,
  itemCount: NonNegativeInt,
  pendingRequestCount: NonNegativeInt.annotate({
    description:
      "Requests waiting on the person: questions, approvals, and secret and access cards in a run that has not ended. Secret and access cards are answered on their card in the app, never through studio_pending_request_respond.",
  }),
  heldQueuedMessages: Schema.optional(
    NonNegativeInt.annotate({
      description:
        "Queued messages waiting in this thread's held queue (after Stop, a restart or a provider failure). They are not delivered until the queue is resumed: by the user's Resume, by studio_queue_resume, or by another message sent to the thread. Omitted when nothing is held.",
    }),
  ),
  archived: Schema.Boolean,
  settled: Schema.Boolean,
  settledAt: Schema.NullOr(IsoDateTime),
  ...OrchestratorMcpThreadExecutionFields,
  /** Each stretch of execution: [machine, from, to, reason]. Omitted when it never moved. */
  executionHistory: Schema.optional(Schema.Array(ThreadExecutionHistoryEntry)),
  /** Where a continuation came from. Omitted unless it arrived through a handoff. */
  sourceRoot: Schema.optional(ThreadSourceRoot),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type OrchestratorMcpThreadDetail = typeof OrchestratorMcpThreadDetail.Type;

export const OrchestratorMcpThreadRun = Schema.Struct({
  runId: RunId,
  ordinal: PositiveInt,
  status: OrchestrationV2RunStatus,
  providerInstanceId: ProviderInstanceId,
  model: Schema.String,
  requestedAt: IsoDateTime,
  startedAt: Schema.NullOr(IsoDateTime),
  completedAt: Schema.NullOr(IsoDateTime),
});
export type OrchestratorMcpThreadRun = typeof OrchestratorMcpThreadRun.Type;

export const OrchestratorMcpThreadTimelineItem = Schema.Struct({
  position: NonNegativeInt,
  visibility: Schema.Literals(["local", "inherited", "synthetic"]),
  sourceThreadId: ThreadId,
  itemId: TurnItemId,
  runId: Schema.NullOr(RunId),
  messageId: Schema.NullOr(MessageId),
  createdBy: Schema.NullOr(OrchestrationV2Actor),
  creationSource: Schema.NullOr(OrchestrationV2CreationSource),
  type: Schema.String,
  status: OrchestrationV2TurnItemStatus,
  title: Schema.NullOr(Schema.String),
  text: Schema.NullOr(Schema.String),
  textTruncated: Schema.Boolean,
  nextTextOffset: Schema.optional(Schema.NullOr(NonNegativeInt)),
  updatedAt: IsoDateTime,
});
export type OrchestratorMcpThreadTimelineItem = typeof OrchestratorMcpThreadTimelineItem.Type;

export const OrchestratorMcpThreadReadResult = Schema.Struct({
  machine: Schema.optional(OrchestratorMcpMachineRef),
  thread: OrchestratorMcpThreadDetail,
  recentRuns: Schema.Array(OrchestratorMcpThreadRun),
  items: Schema.Array(OrchestratorMcpThreadTimelineItem),
  nextPosition: Schema.NullOr(NonNegativeInt),
  hasMore: Schema.Boolean,
  /** A backward read's older items left out to fit the result size limit; earlierPosition reaches them. A forward read reports them through hasMore instead. */
  omittedItems: Schema.optional(PositiveInt),
  /** A backward read continues with beforePosition set to this; null or omitted when nothing is older. */
  earlierPosition: Schema.optional(Schema.NullOr(NonNegativeInt)),
});
export type OrchestratorMcpThreadReadResult = typeof OrchestratorMcpThreadReadResult.Type;

export const OrchestratorMcpThreadSendInput = Schema.Struct({
  machine: Schema.optional(OrchestratorMcpMachineTarget),
  threadId: ThreadId,
  message: Schema.optional(OrchestratorMcpPrompt),
  forwardMessageId: Schema.optional(
    MessageId.annotate({
      description:
        "A user message in the calling thread to deliver unchanged, as the user's own words. Pass it instead of message to route a 'User follow-up from selected worker' message; it is the ID that message names.",
    }),
  ),
  mode: Schema.optional(Schema.Literals(["auto", "queue", "steer", "restart"])),
  clientRequestId: Schema.optional(OrchestratorMcpClientRequestId),
  answersRequestIds: Schema.optional(
    Schema.Array(RuntimeRequestId).annotate({
      description:
        "Questions this message answers, from the target's openQuestions or studio_pending_request_list. The message is delivered as usual and those cards close, so the thread stops showing them as waiting on the user.",
    }),
  ),
});
export type OrchestratorMcpThreadSendInput = typeof OrchestratorMcpThreadSendInput.Type;

export const OrchestratorMcpThreadSendResult = Schema.Struct({
  machine: Schema.optional(OrchestratorMcpMachineRef),
  threadId: ThreadId,
  /** Optional only because an older machine's answer has none. */
  threadLink: Schema.optional(OrchestratorMcpThreadLink),
  messageId: MessageId,
  runId: RunId,
  status: OrchestrationV2RunStatus,
  delivery: Schema.Literals(["started", "queued", "steered", "restarted"]),
  queueHeld: Schema.optional(
    Schema.Boolean.annotate({
      description:
        "True when the message joined the target's held queue: it was NOT delivered and waits until the queue is resumed. Tell whoever needs it, or resume the queue with studio_queue_resume when that is yours to decide.",
    }),
  ),
  heldQueuedMessages: Schema.optional(
    NonNegativeInt.annotate({
      description:
        "Queued messages waiting in this thread's held queue (after Stop, a restart or a provider failure). They are not delivered until the queue is resumed: by the user's Resume, by studio_queue_resume, or by another message sent to the thread. Omitted when nothing is held.",
    }),
  ),
  releasedHeldMessages: Schema.optional(
    NonNegativeInt.annotate({
      description: "Held queued messages this send released: they run after it, in their order.",
    }),
  ),
  openQuestions: Schema.optional(
    Schema.Array(
      Schema.Struct({
        requestId: RuntimeRequestId,
        header: Schema.String,
        question: Schema.String,
      }),
    ).annotate({
      description:
        "Questions the target still shows to the user after this send; each counts as waiting on the user until answered. If your message already answered one, answer it with studio_pending_request_respond so the card closes, and next time pass answersRequestIds with the message. Leave a question open only when it is still the user's to answer. Omitted when none are open.",
    }),
  ),
  waitingOnUser: Schema.optional(
    Schema.String.annotate({
      description:
        "The decision the target's last Blockers report asked the user for, still open after this send. Your message does not answer it: it stays open until the target's own report restates it or says none, or the user dismisses it in the thread. It is the target's to hold and shows in its thread: do not restate it as your own blocker. Omitted when nothing is open.",
    }),
  ),
  notice: Schema.optional(Schema.String),
});
export type OrchestratorMcpThreadSendResult = typeof OrchestratorMcpThreadSendResult.Type;

export const OrchestratorMcpThreadWaitInput = Schema.Struct({
  machine: Schema.optional(OrchestratorMcpMachineTarget),
  threadId: ThreadId,
  runId: Schema.optional(RunId),
  timeoutMs: Schema.optional(Schema.Finite),
});
export type OrchestratorMcpThreadWaitInput = typeof OrchestratorMcpThreadWaitInput.Type;

export const OrchestratorMcpThreadWaitResult = Schema.Struct({
  machine: Schema.optional(OrchestratorMcpMachineRef),
  threadId: ThreadId,
  runId: Schema.NullOr(RunId),
  status: OrchestratorMcpThreadStatus,
  timedOut: Schema.Boolean,
});
export type OrchestratorMcpThreadWaitResult = typeof OrchestratorMcpThreadWaitResult.Type;

export const OrchestratorMcpThreadInterruptInput = Schema.Struct({
  machine: Schema.optional(OrchestratorMcpMachineTarget),
  threadId: ThreadId,
  runId: Schema.optional(RunId),
  reason: Schema.optional(Schema.String.check(Schema.isMaxLength(2_000))),
  clientRequestId: Schema.optional(OrchestratorMcpClientRequestId),
});
export type OrchestratorMcpThreadInterruptInput = typeof OrchestratorMcpThreadInterruptInput.Type;

export const OrchestratorMcpThreadInterruptResult = Schema.Struct({
  machine: Schema.optional(OrchestratorMcpMachineRef),
  threadId: ThreadId,
  runId: Schema.NullOr(RunId),
  status: Schema.Union([
    Schema.Literal("interrupt_requested"),
    Schema.Literal("no_active_run"),
    Schema.Literals(["completed", "failed", "cancelled", "interrupted", "rolled_back"]),
  ]),
});
export type OrchestratorMcpThreadInterruptResult = typeof OrchestratorMcpThreadInterruptResult.Type;

export const OrchestratorMcpThreadsStopAllInput = Schema.Struct({
  projectId: OrchestratorMcpProjectTarget,
  reason: Schema.optional(Schema.String.check(Schema.isMaxLength(2_000))),
});
export type OrchestratorMcpThreadsStopAllInput = typeof OrchestratorMcpThreadsStopAllInput.Type;

export const OrchestratorMcpThreadsContinueAllInput = Schema.Struct({
  projectId: OrchestratorMcpProjectTarget,
});
export type OrchestratorMcpThreadsContinueAllInput =
  typeof OrchestratorMcpThreadsContinueAllInput.Type;

/** One thread a bulk stop or continue acted on, or skipped and why. */
export const OrchestratorMcpBulkThreadResult = Schema.Struct({
  threadId: ThreadId,
  title: Schema.String,
  threadLink: Schema.String,
  runId: Schema.NullOr(RunId),
  status: Schema.Literals(["stop_requested", "continued", "skipped", "failed"]),
  message: Schema.optional(Schema.String),
});
export type OrchestratorMcpBulkThreadResult = typeof OrchestratorMcpBulkThreadResult.Type;

export const OrchestratorMcpThreadsBulkResult = Schema.Struct({
  projectId: ProjectId,
  /** Threads stopped or continued; skipped and failed threads are listed but not counted. */
  count: NonNegativeInt,
  threads: Schema.Array(OrchestratorMcpBulkThreadResult),
});
export type OrchestratorMcpThreadsBulkResult = typeof OrchestratorMcpThreadsBulkResult.Type;

/** The most threads one migrate call moves, as the handoff service accepts. */
export const ORCHESTRATOR_MCP_MIGRATE_MAX_THREADS = 100;

export const OrchestratorMcpThreadMigrateInput = Schema.Struct({
  machine: OrchestratorMcpMachineTarget.annotate({
    description:
      "Destination machine: a fleet id or label from studio_machine_list. It must be another machine; it is never substituted.",
  }),
  threadIds: Schema.optional(
    Schema.Array(ThreadId)
      .check(Schema.isMinLength(1), Schema.isMaxLength(ORCHESTRATOR_MCP_MIGRATE_MAX_THREADS))
      .annotate({
        description:
          "Threads of this project to move. Omit to move every running handoff-mode thread of this project.",
      }),
  ),
  modelSelection: Schema.optional(ModelSelection).annotate({
    description:
      "Model to continue with on the destination. Only with exactly one thread; omitted keeps its model or the destination's default.",
  }),
});
export type OrchestratorMcpThreadMigrateInput = typeof OrchestratorMcpThreadMigrateInput.Type;

/** One thread a migrate call moved, left in place with the exact reason, or skipped. */
export const OrchestratorMcpThreadMigrateThreadResult = Schema.Struct({
  threadId: ThreadId,
  title: Schema.String,
  outcome: HandoffMachineThreadOutcome,
  detail: Schema.NullOr(Schema.String),
  continuedThreadId: Schema.NullOr(ThreadId),
  /** Whether the destination resumed the run; null when the handoff does not report it. */
  resumed: Schema.NullOr(Schema.Boolean),
});
export type OrchestratorMcpThreadMigrateThreadResult =
  typeof OrchestratorMcpThreadMigrateThreadResult.Type;

export const OrchestratorMcpThreadMigrateResult = Schema.Struct({
  destination: Schema.Struct({ environmentId: EnvironmentId, label: Schema.String }),
  reason: Schema.Literal("manual"),
  results: Schema.Array(OrchestratorMcpThreadMigrateThreadResult),
  /** One line, such as "2 moved, 1 stayed to Mac mini." */
  summary: Schema.String,
});
export type OrchestratorMcpThreadMigrateResult = typeof OrchestratorMcpThreadMigrateResult.Type;

export const OrchestratorMcpHandoffReadyListInput = Schema.Struct({
  includeContinued: Schema.optional(Schema.Boolean).annotate({
    description: "Also list threads this machine already continued. Defaults to false.",
  }),
});
export type OrchestratorMcpHandoffReadyListInput = typeof OrchestratorMcpHandoffReadyListInput.Type;

/** A thread another machine replicated here for this project, which this machine can continue. */
export const OrchestratorMcpHandoffReadyThread = Schema.Struct({
  source: Schema.Struct({ environmentId: EnvironmentId, label: Schema.String }),
  sourceThreadId: ThreadId,
  title: Schema.String,
  checkpointAt: IsoDateTime,
  branch: Schema.NullOr(Schema.String),
  sourceUnreachable: Schema.Boolean,
  sourceLastSeenAt: Schema.NullOr(IsoDateTime),
  /** False while the source still renews the lease: continuing now is refused as busy. */
  canContinueNow: Schema.Boolean,
  continuedThreadId: Schema.NullOr(ThreadId),
});
export type OrchestratorMcpHandoffReadyThread = typeof OrchestratorMcpHandoffReadyThread.Type;

export const OrchestratorMcpHandoffReadyListResult = Schema.Struct({
  projectId: ProjectId,
  threads: Schema.Array(OrchestratorMcpHandoffReadyThread),
});
export type OrchestratorMcpHandoffReadyListResult =
  typeof OrchestratorMcpHandoffReadyListResult.Type;

export const OrchestratorMcpThreadContinueHereInput = Schema.Struct({
  sourceThreadId: ThreadId.annotate({
    description: "The source machine's thread id, from studio_handoff_ready_list.",
  }),
  machine: Schema.optional(OrchestratorMcpMachineTarget).annotate({
    description:
      "The source machine's id or label, only needed when two machines replicated the same thread id.",
  }),
  modelSelection: Schema.optional(ModelSelection).annotate({
    description:
      "Model to continue with here; omitted keeps the thread's model or this machine's default.",
  }),
});
export type OrchestratorMcpThreadContinueHereInput =
  typeof OrchestratorMcpThreadContinueHereInput.Type;

export const OrchestratorMcpThreadContinueHereResult = Schema.Struct({
  source: Schema.Struct({ environmentId: EnvironmentId, label: Schema.String }),
  sourceThreadId: ThreadId,
  /** The thread that continues the work on this machine. */
  threadId: ThreadId,
  machineLabel: Schema.String,
  modelSelection: Schema.NullOr(ModelSelection),
  notice: Schema.NullOr(Schema.String),
});
export type OrchestratorMcpThreadContinueHereResult =
  typeof OrchestratorMcpThreadContinueHereResult.Type;

/**
 * What a machine shares about one provider's usage so another machine can
 * judge it as a limit handoff target. Never a token or an account name: the
 * account is a salted sha256 of the provider's account identity, equal on
 * every machine signed in to the same account or key.
 */
export const OrchestratorMcpProviderUsage = Schema.Struct({
  accountFingerprint: Schema.NullOr(Schema.String.check(Schema.isPattern(/^sha256:[a-f0-9]{64}$/))),
  /** The fullest live usage window, or null when the provider reports none. */
  usedPercent: Schema.NullOr(Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 100 }))),
  resetsAt: Schema.NullOr(IsoDateTime),
  signedIn: Schema.Boolean,
  /** When the usage was read; null when it never was. */
  observedAt: Schema.NullOr(IsoDateTime),
  /** The provider refused ordinary use after that read. */
  limited: Schema.optional(Schema.Boolean),
  /**
   * Limits that cap only some models (an Antigravity quota group, a Claude
   * model weekly): the fullest live window of each scope. `usedPercent`
   * above counts only account-wide windows, so it is null for a provider
   * whose every limit is scoped.
   */
  scopedUsage: Schema.optional(
    Schema.Array(
      Schema.Struct({
        scope: Schema.String,
        modelIds: Schema.optional(Schema.Array(Schema.String)),
        usedPercent: Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
        resetsAt: Schema.NullOr(IsoDateTime),
      }),
    ),
  ),
});
export type OrchestratorMcpProviderUsage = typeof OrchestratorMcpProviderUsage.Type;

export const OrchestratorMcpProviderCapability = Schema.Struct({
  providerInstanceId: ProviderInstanceId,
  driverKind: ProviderDriverKind,
  displayName: Schema.NullOr(Schema.String),
  models: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      label: Schema.NullOr(Schema.String),
      /** Model options a target may select (for example reasoning effort). */
      options: Schema.optional(Schema.Array(ProviderOptionDescriptor)),
      /**
       * True when this model costs money per token: a paid router or keyed API
       * serves it, or the instance itself is billed per token (API credits,
       * Bedrock, Gemini/Vertex). Older machines omit it.
       */
      paid: Schema.optional(Schema.Boolean),
      /**
       * True when this machine never starts the model unasked: it is billed per
       * token, or nothing says how its sign-in is billed. Older machines omit it.
       */
      held: Schema.optional(Schema.Boolean),
    }),
  ),
  canRunChildTask: Schema.Boolean,
  canRunCrossProviderChildTask: Schema.Boolean,
  constraints: Schema.Array(Schema.String),
  /** Usage and account pool, for limit handoff targets. Older machines omit it. */
  usage: Schema.optional(OrchestratorMcpProviderUsage),
  /** Whether the caller's work grant lets it run this provider. Omitted without a grant. */
  allowedByGrant: Schema.optional(Schema.Boolean),
  /** Every model this instance has, when models lists fewer to fit the result size limit. */
  modelCount: Schema.optional(NonNegativeInt),
});
export type OrchestratorMcpProviderCapability = typeof OrchestratorMcpProviderCapability.Type;

export const OrchestratorMcpCapabilitiesInput = Schema.Struct({
  providerInstanceId: Schema.optional(
    ProviderInstanceId.annotate({ description: "One instance in full, with model options." }),
  ),
  modelOffset: Schema.optional(
    NonNegativeInt.annotate({ description: "With providerInstanceId: nextModelOffset." }),
  ),
});
export type OrchestratorMcpCapabilitiesInput = typeof OrchestratorMcpCapabilitiesInput.Type;

export const OrchestratorMcpCapabilitiesResult = Schema.Struct({
  /** The calling thread, or null when the caller is not a Studio thread. */
  parentThreadId: Schema.NullOr(ThreadId),
  /** The calling thread's selection, or null when the caller is not a Studio thread. */
  inheritedProviderInstanceId: Schema.NullOr(ProviderInstanceId),
  inheritedModel: Schema.NullOr(Schema.String),
  runtimeMode: RuntimeMode,
  interactionMode: ProviderInteractionMode,
  providers: Schema.Array(OrchestratorMcpProviderCapability),
  /** This machine's operating system and whether it can run iOS Simulators. Older machines omit it. */
  platform: Schema.optional(OrchestratorMcpMachinePlatform),
  /** Static hardware profile of this machine. Older machines omit it. */
  hardware: Schema.optionalKey(OrchestratorMcpMachineHardware),
  /** Raw live resource utilization sample on this machine. Older machines omit it. */
  load: Schema.optionalKey(OrchestratorMcpMachineLoadSample),
  /** For another machine's work: which of this machine's projects its grant here covers. */
  grantProjects: Schema.optional(Schema.Literals(["all", "linked", "listed"])),
  features: Schema.Struct({
    appOwnedSubagents: Schema.Boolean,
    asyncPolling: Schema.Boolean,
    cancellation: Schema.Boolean,
    batchThreadCreation: Schema.Boolean,
    threadManagement: Schema.Boolean,
    incrementalThreadRead: Schema.Boolean,
    /** Positive support is required before forwarding acknowledgeResult: false. */
    readThreadWithoutAcknowledgement: Schema.optional(Schema.Boolean),
    scheduledTasks: Schema.Boolean,
    /** studio_project_create takes parentPath and github. Older machines omit it. */
    projectCreateOptions: Schema.optional(Schema.Boolean),
    /** studio_project_create takes specweave (1396). Older machines omit it. */
    projectCreateSpecweave: Schema.optional(Schema.Boolean),
    /** A link leaves both coordinators active (1390). Older machines omit it. */
    equalCoordinators: Schema.optional(Schema.Boolean),
    maxBatchThreads: Schema.Number,
    /** Most unfinished delegate_task children one parent run may hold at once. */
    maxLiveChildTasks: Schema.optional(Schema.Number),
    /** Most delegate_task levels below the thread that started the chain. */
    maxDelegationDepth: Schema.optional(Schema.Number),
  }),
  /**
   * What this result left out to fit the result size limit: "compact" lists
   * model ids without options, "instance" is one instance in full. Older
   * machines omit it and list everything.
   */
  detail: Schema.optional(
    Schema.Struct({
      view: Schema.Literals(["compact", "instance"]),
      note: Schema.optional(Schema.String),
      nextModelOffset: Schema.optional(Schema.NullOr(NonNegativeInt)),
    }),
  ),
});
export type OrchestratorMcpCapabilitiesResult = typeof OrchestratorMcpCapabilitiesResult.Type;

export const OrchestratorMcpMachineStatus = Schema.Literals([
  "ready",
  "needs_grant",
  "grant_expiring",
  "grant_revoked",
  "grant_expired",
  "unreachable",
  "identity_mismatch",
  "unsupported",
  /** The grant there is live but covers only some projects, and not this one. */
  "project_not_in_grant",
]);
export type OrchestratorMcpMachineStatus = typeof OrchestratorMcpMachineStatus.Type;

export const OrchestratorMcpMachineProject = Schema.Struct({
  match: Schema.Literals(["configured", "identity", "none", "ambiguous"]),
  projectId: Schema.optional(ProjectId),
  title: Schema.optional(Schema.String),
  candidates: Schema.optional(
    Schema.Array(Schema.Struct({ projectId: ProjectId, title: Schema.String })),
  ),
  /** Why the project does not match there (none, ambiguous). Older machines omit it. */
  reason: Schema.optional(Schema.String),
});
export type OrchestratorMcpMachineProject = typeof OrchestratorMcpMachineProject.Type;

export const OrchestratorMcpMachineProvider = Schema.Struct({
  providerInstanceId: ProviderInstanceId,
  driverKind: ProviderDriverKind,
  models: Schema.Array(Schema.String),
  available: Schema.Boolean,
  usage: Schema.optional(OrchestratorMcpProviderUsage),
  allowedByGrant: Schema.optional(Schema.Boolean),
  /** Models billed per token (by their router, API or the instance's sign-in); never a limit handoff target. */
  paidModels: Schema.optional(Schema.Array(Schema.String)),
  /** Models that machine never starts unasked: billed per token, or billing unknown. */
  heldModels: Schema.optional(Schema.Array(Schema.String)),
});
export type OrchestratorMcpMachineProvider = typeof OrchestratorMcpMachineProvider.Type;

export const OrchestratorMcpMachine = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  environmentId: EnvironmentId,
  status: OrchestratorMcpMachineStatus,
  access: Schema.NullOr(RuntimeMode),
  grantExpiresAt: Schema.NullOr(IsoDateTime),
  /**
   * Which of that machine's projects its grant lets this machine use, when it said:
   * "linked" or "listed" means it refuses clones and new projects from here.
   */
  projectScope: Schema.optional(Schema.Literals(["all", "linked", "listed"])),
  project: Schema.optional(OrchestratorMcpMachineProject),
  providers: Schema.optional(Schema.Array(OrchestratorMcpMachineProvider)),
  /** Whether the machine answered just now; absent when it was not asked (no usable grant). */
  reachable: Schema.optional(Schema.Boolean),
  /** Why this machine's Team rules refuse working with that one. */
  teamRulesRefused: Schema.optional(Schema.String),
  /** It keeps a review thread's reviewer lock when one is handed to it; absent when it did not say so. */
  handoffReviewLock: Schema.optional(Schema.Boolean),
  /** Its operating system and iOS Simulator support, when it answered and reported them. */
  platform: Schema.optional(OrchestratorMcpMachinePlatform),
  /** Static hardware profile from the capability probe or persisted peer cache. */
  hardware: Schema.optionalKey(OrchestratorMcpMachineHardware),
  /** Receiver-evaluated live load from a fresh capability probe. */
  load: Schema.optionalKey(OrchestratorMcpMachineLoad),
});
export type OrchestratorMcpMachine = typeof OrchestratorMcpMachine.Type;

export const OrchestratorMcpMachineListInput = Schema.Struct({
  projectId: Schema.optional(
    ProjectId.annotate({
      description:
        "Project whose match on each machine to report. Omit for the calling thread's project.",
    }),
  ),
});
export type OrchestratorMcpMachineListInput = typeof OrchestratorMcpMachineListInput.Type;

export const OrchestratorMcpIncomingMachine = Schema.Struct({
  label: Schema.String,
  environmentId: EnvironmentId,
  status: Schema.Literal("needs_reverse_grant"),
  /** What the user does on that machine so this one may use it. */
  allow: Schema.String,
});
export type OrchestratorMcpIncomingMachine = typeof OrchestratorMcpIncomingMachine.Type;

export const OrchestratorMcpMachineListResult = Schema.Struct({
  local: Schema.Struct({
    id: Schema.Literal("local"),
    label: Schema.String,
    environmentId: EnvironmentId,
    platform: Schema.optional(OrchestratorMcpMachinePlatform),
    hardware: Schema.optionalKey(OrchestratorMcpMachineHardware),
    load: Schema.optionalKey(OrchestratorMcpMachineLoad),
  }),
  machines: Schema.Array(OrchestratorMcpMachine),
  /** The first other machine this project's coordinator starts workers on, or null for this one. */
  projectWorkerMachine: Schema.NullOr(Schema.String),
  /**
   * Every machine this project's workers may run on, in the order a launch
   * without machine tries them; "local" is this machine. Absent from older hosts.
   */
  projectWorkerMachines: Schema.optional(Schema.Array(Schema.String)),
  /**
   * Machines that run work on this one but that this one may not use yet,
   * with the one step on that machine that allows it. Absent from older hosts.
   */
  incoming: Schema.optional(Schema.Array(OrchestratorMcpIncomingMachine)),
});
export type OrchestratorMcpMachineListResult = typeof OrchestratorMcpMachineListResult.Type;

export const OrchestratorMcpScheduleTaskInput = Schema.Struct({
  projectId: OrchestratorMcpProjectTarget,
  prompt: OrchestratorMcpPrompt.annotate({
    description: "Prompt executed on every scheduled run.",
  }),
  schedule: OrchestratorMcpSchedule,
  title: Schema.optional(OrchestratorMcpTitle),
  enabled: Schema.optional(
    Schema.Boolean.annotate({ description: "Whether the schedule starts enabled; defaults true." }),
  ),
  /**
   * For a worker caller, true (the default) fires each run into the calling
   * thread: the "wake up in this thread" behaviour. A coordinator caller is
   * never bound; its routines always get a thread of their own.
   */
  bindToCurrentThread: Schema.optional(
    Schema.Boolean.annotate({
      description:
        "From a worker thread, true (default) posts each run into this thread; false gives the routine its own thread. Ignored from a coordinator, whose routines always get their own thread.",
    }),
  ),
  ownThread: Schema.optional(
    Schema.Boolean.annotate({
      description:
        "Give the routine a thread of its own, titled after it: the first run starts it and later runs continue it. Every routine not bound to a worker thread has one; true also implies bindToCurrentThread false.",
    }),
  ),
  brief: Schema.optional(ScheduledTaskBrief).annotate({
    description:
      "Inputs the user named (label and location), the output location and prepareOnly. Every run opens with it and checks the inputs before working.",
  }),
  check: Schema.optional(ScheduledTaskCheck).annotate({
    description:
      "Make this a command routine: run the shell command on each trigger and wake the agent with the prompt (and the command's output) only when it exits 0. Quiet runs use no AI provider. Prefer this for watches such as disk space, a URL's status or a file's existence. For a one-shot watch (a PR merging, a release finishing) set stopAfterPass so the routine turns itself off when the check passes.",
  }),
  modelSelection: Schema.optional(ModelSelection).annotate({
    description:
      "Pin every run to this provider and model. Omit (recommended) so each run uses the model the thread's next turn would use and never switches its provider.",
  }),
  clientRequestId: Schema.optional(OrchestratorMcpClientRequestId),
});
export type OrchestratorMcpScheduleTaskInput = typeof OrchestratorMcpScheduleTaskInput.Type;

/** Summary of a scheduled task returned by the schedule/list/update tools. */
export const OrchestratorMcpScheduledTask = Schema.Struct({
  scheduledTaskId: ScheduledTaskId,
  title: Schema.String,
  prompt: Schema.String,
  enabled: Schema.Boolean,
  projectId: ProjectId,
  boundThreadId: Schema.NullOr(ThreadId),
  schedule: ScheduledTaskSchedule,
  nextRunAt: Schema.NullOr(IsoDateTime),
  lastRunStatus: ScheduledTaskRunStatus,
  /** For webhook tasks: the public Studio Connect URL. Absent when this environment has no managed tunnel. */
  webhookUrl: Schema.optional(Schema.String).annotate({
    description:
      "Public URL to give the sender. Absent when this environment has no Persi managed tunnel; the user must enable Persi remote access first.",
  }),
  webhookSignature: Schema.optional(Schema.Literals(["none", "set"])).annotate({
    description: "Whether requests must carry a valid signature.",
  }),
  check: Schema.optional(ScheduledTaskCheck),
  brief: Schema.optional(ScheduledTaskBrief),
  ownThread: Schema.optional(Schema.Boolean),
  /** Present only when runs are pinned to one model instead of following the thread. */
  pinnedModel: Schema.optional(ModelSelection),
  definitionHash: Schema.optional(ScheduledTaskDefinitionHash).annotate({
    description:
      "Present when another machine runs this routine. Pass it back to update_scheduled_task or delete_scheduled_task: a change made on a definition that has changed since is refused.",
  }),
});
export type OrchestratorMcpScheduledTask = typeof OrchestratorMcpScheduledTask.Type;

export const OrchestratorMcpScheduleTaskResult = OrchestratorMcpScheduledTask;
export type OrchestratorMcpScheduleTaskResult = typeof OrchestratorMcpScheduleTaskResult.Type;

export const OrchestratorMcpListScheduledTasksInput = Schema.Struct({
  projectId: Schema.optional(
    ProjectId.annotate({
      description:
        "Only list this project's tasks. Omit for the calling thread's project, or for every project when the caller is not a Persi thread.",
    }),
  ),
});
export type OrchestratorMcpListScheduledTasksInput =
  typeof OrchestratorMcpListScheduledTasksInput.Type;

export const OrchestratorMcpListScheduledTasksResult = Schema.Struct({
  tasks: Schema.Array(OrchestratorMcpScheduledTask),
});
export type OrchestratorMcpListScheduledTasksResult =
  typeof OrchestratorMcpListScheduledTasksResult.Type;

export const OrchestratorMcpUpdateScheduledTaskInput = Schema.Struct({
  scheduledTaskId: ScheduledTaskId,
  prompt: Schema.optional(OrchestratorMcpPrompt),
  title: Schema.optional(OrchestratorMcpTitle),
  schedule: Schema.optional(OrchestratorMcpSchedule),
  enabled: Schema.optional(Schema.Boolean),
  bindToCurrentThread: Schema.optional(Schema.Boolean),
  ownThread: Schema.optional(Schema.Boolean),
  brief: Schema.optional(Schema.NullOr(ScheduledTaskBrief)).annotate({
    description: "Set the routine's brief (see schedule_task), or null to remove it.",
  }),
  check: Schema.optional(Schema.NullOr(ScheduledTaskCheck)).annotate({
    description: "Set a shell check (see schedule_task), or null to remove it.",
  }),
  modelSelection: Schema.optional(Schema.NullOr(ModelSelection)).annotate({
    description:
      "Pin runs to this model, or null to unpin so runs follow the thread's next-turn model.",
  }),
  definitionHash: Schema.optional(ScheduledTaskDefinitionHash).annotate({
    description:
      "The routine's definitionHash as you last read it. Required when the routine has one: another machine runs it and makes the change only on that definition.",
  }),
});
export type OrchestratorMcpUpdateScheduledTaskInput =
  typeof OrchestratorMcpUpdateScheduledTaskInput.Type;

export const OrchestratorMcpRequestSecretInput = Schema.Struct({
  label: TrimmedNonEmptyString.annotate({
    description: "What you need, shown as the card's title, e.g. 'GitHub webhook secret'.",
  }),
  reason: TrimmedNonEmptyString.annotate({
    description:
      "One or two sentences on what it is for and where the user gets or also enters it.",
  }),
  placeholder: Schema.optional(TrimmedNonEmptyString).annotate({
    description: "Hint inside the input, e.g. 'Paste your GitHub token'.",
  }),
  timeoutMs: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1_000, maximum: 60 * 60 * 1_000 })),
  ).annotate({ description: "How long to wait for the user. Default 10 minutes." }),
  clientRequestId: Schema.optional(OrchestratorMcpClientRequestId).annotate({
    description:
      "Reuse when retrying a call that lost its result, so the user sees one card and its answer is returned again. Use a new id to ask again after timed_out or cancelled.",
  }),
});
export type OrchestratorMcpRequestSecretInput = typeof OrchestratorMcpRequestSecretInput.Type;

export const OrchestratorMcpRequestSecretResult = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("saved").annotate({ description: "secretRef holds the value." }),
    secretRef: SecretRef.annotate({
      description:
        "Pass it to a tool that accepts a secretRef; it works once, and you never see the value.",
    }),
  }),
  Schema.Struct({
    status: Schema.Literals(["declined", "cancelled", "timed_out"]).annotate({
      description:
        "declined: the user chose not to. cancelled: the request ended with the run. timed_out: the user did not answer in time; the card is closed, so ask again with a new clientRequestId if still needed.",
    }),
  }),
]);
export type OrchestratorMcpRequestSecretResult = typeof OrchestratorMcpRequestSecretResult.Type;

export const OrchestratorMcpRequestAccessDevice = Schema.Struct({
  deviceId: TrimmedNonEmptyString.annotate({
    description:
      "The device id or name from device_list, e.g. a simulator UDID or 'iPhone 17 Pro'.",
  }),
  hostId: Schema.optional(TrimmedNonEmptyString).annotate({
    description: "The device host from device_list. Omit for this machine.",
  }),
});
export type OrchestratorMcpRequestAccessDevice = typeof OrchestratorMcpRequestAccessDevice.Type;

export const OrchestratorMcpRequestAccessInput = Schema.Struct({
  reason: TrimmedNonEmptyString.annotate({
    description:
      "One sentence the user reads on the card: what you will do with the access, e.g. 'To check which process is using the CPU.'",
  }),
  apps: Schema.optional(
    Schema.Array(TrimmedNonEmptyString).check(Schema.isMinLength(1), Schema.isMaxLength(8)),
  ).annotate({
    description:
      "Mac apps to control with the computer_* tools, by name as macOS shows it, e.g. ['System Settings', 'Activity Monitor'].",
  }),
  devices: Schema.optional(
    Schema.Array(OrchestratorMcpRequestAccessDevice).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(4),
    ),
  ).annotate({ description: "Simulators or emulators to drive with the device_* tools." }),
  permission: Schema.optional(Schema.Literals(["full-disk-access"])).annotate({
    description:
      "A macOS privacy permission, asked for alone: 'full-disk-access' when a read of another app's data (Chrome or Safari profiles, Mail, Messages, ~/Library/Containers) failed with 'Operation not permitted'. The card tells the user what it unlocks and that every agent on this machine gets it; it resolves allowed once System Settings grants it.",
  }),
  timeoutMs: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1_000, maximum: 60 * 60 * 1_000 })),
  ).annotate({ description: "How long to wait for the user. Default 10 minutes." }),
  clientRequestId: Schema.optional(OrchestratorMcpClientRequestId).annotate({
    description:
      "Reuse when retrying a call that lost its result, so the user sees one card. Use a new id to ask again after denied, timed_out or cancelled.",
  }),
});
export type OrchestratorMcpRequestAccessInput = typeof OrchestratorMcpRequestAccessInput.Type;

export const OrchestratorMcpRequestAccessResult = Schema.Struct({
  status: Schema.Literals([
    "allowed",
    "denied",
    "cancelled",
    "timed_out",
    "not_applicable",
  ]).annotate({
    description:
      "allowed: use what you asked for. denied: the user said no; do not ask again for the same thing in this turn. cancelled: the request ended with the run. timed_out: the user did not answer in time. not_applicable: nothing to grant on this machine (a permission off macOS); the failure has another cause.",
  }),
  scope: Schema.optional(Schema.Literals(["thread", "machine"])).annotate({
    description: "How long an Allow lasts: this thread, or every thread on this machine.",
  }),
  allowed: Schema.Array(Schema.String).annotate({
    description: "What you may now use, by name, including anything allowed before this call.",
  }),
  note: Schema.optional(Schema.String),
});
export type OrchestratorMcpRequestAccessResult = typeof OrchestratorMcpRequestAccessResult.Type;

const OrchestratorMcpAskUserOption = Schema.Struct({
  label: TrimmedNonEmptyString.annotate({
    description: "A short choice, e.g. 'Clear caches'. Shown in bold after its letter (A, B, C).",
  }),
  description: Schema.optional(TrimmedNonEmptyString).annotate({
    description:
      "One line on what this choice does. Markdown links, URLs and `path/to/file` are clickable.",
  }),
  recommended: Schema.optional(Schema.Boolean).annotate({
    description: "Mark the one choice you recommend; it gets a Recommended badge.",
  }),
});

const OrchestratorMcpAskUserQuestion = Schema.Struct({
  question: TrimmedNonEmptyString.annotate({
    description:
      "The question, shown as the card's title. Markdown links, URLs and `path/to/file` are clickable.",
  }),
  header: Schema.optional(TrimmedNonEmptyString).annotate({
    description: "A one or two word topic, e.g. 'Disk space'. Defaults to 'Question'.",
  }),
  options: Schema.Array(OrchestratorMcpAskUserOption).check(Schema.isMaxLength(9)).annotate({
    description:
      "Up to nine distinct choices; two to five read best. Leave empty for a free-text answer; the user can always reply in chat instead.",
  }),
  multiSelect: Schema.optional(Schema.Boolean).annotate({
    description: "Let the user pick more than one option.",
  }),
});

export const OrchestratorMcpAskUserInput = Schema.Struct({
  questions: Schema.Array(OrchestratorMcpAskUserQuestion)
    .check(Schema.isMinLength(1), Schema.isMaxLength(4))
    .annotate({ description: "Usually one question; at most four asked together." }),
  clientRequestId: Schema.optional(OrchestratorMcpClientRequestId).annotate({
    description: "Reuse when retrying a call that lost its result, so the user sees one card.",
  }),
});
export type OrchestratorMcpAskUserInput = typeof OrchestratorMcpAskUserInput.Type;

export const OrchestratorMcpAskUserResult = Schema.Struct({
  requestId: RuntimeRequestId,
  status: Schema.Literals(["asked", "answered", "dismissed"]).annotate({
    description:
      "asked: the card is waiting; the user's answer arrives as your next user message, so end your turn or carry on with other work. answered/dismissed: a retried clientRequestId found a card already closed.",
  }),
});
export type OrchestratorMcpAskUserResult = typeof OrchestratorMcpAskUserResult.Type;

export const OrchestratorMcpDeleteScheduledTaskInput = Schema.Struct({
  scheduledTaskId: ScheduledTaskId,
  definitionHash: Schema.optional(ScheduledTaskDefinitionHash).annotate({
    description:
      "The routine's definitionHash as you last read it. Required when the routine has one: another machine runs it and makes the change only on that definition.",
  }),
});
export type OrchestratorMcpDeleteScheduledTaskInput =
  typeof OrchestratorMcpDeleteScheduledTaskInput.Type;

export const OrchestratorMcpDeleteScheduledTaskResult = Schema.Struct({
  scheduledTaskId: ScheduledTaskId,
  deleted: Schema.Boolean,
});
export type OrchestratorMcpDeleteScheduledTaskResult =
  typeof OrchestratorMcpDeleteScheduledTaskResult.Type;

export const OrchestratorMcpModelPreferenceAction = Schema.Literals(["record", "list", "delete"]);
export type OrchestratorMcpModelPreferenceAction = typeof OrchestratorMcpModelPreferenceAction.Type;

export const OrchestratorMcpModelPreferenceInput = Schema.Struct({
  action: OrchestratorMcpModelPreferenceAction.annotate({
    description:
      "Action to perform: 'record' saves what the user said about which model to use or avoid for a kind of task, 'list' lists the project's learned rules, 'delete' removes one by id.",
  }),
  projectId: Schema.optional(
    ProjectId.annotate({
      description: "Target project. Omit for the calling thread's project.",
    }),
  ),
  id: Schema.optional(
    TrimmedNonEmptyString.check(Schema.isMaxLength(64)).annotate({
      description: "Rule id to delete. Required when action is 'delete'.",
    }),
  ),
  keywords: Schema.optional(
    Schema.Array(PreferenceKeyword).check(Schema.isMaxLength(6)).annotate({
      description:
        "Words or short phrases that trigger this rule, e.g. ['database', 'migration']. Up to 6.",
    }),
  ),
  taskClass: Schema.optional(
    OrchestratorMcpTaskClassHint.annotate({
      description: "Optional task class this rule applies to.",
    }),
  ),
  lane: Schema.optional(
    OrchestratorMcpTaskLaneHint.annotate({
      description: "Optional lane this rule is restricted to.",
    }),
  ),
  preference: Schema.optional(
    LearnedModelPreferenceAction.annotate({
      description:
        "What to do when the rule matches: {kind:'prefer', model:{...}} to prefer a model, {kind:'avoid', model:{...}} to skip one, or {kind:'lane', lane:'complex'|'routine'} to set the lane.",
    }),
  ),
  note: Schema.optional(
    TrimmedNonEmptyString.check(Schema.isMaxLength(300)).annotate({
      description: "The user's words or feedback context, kept for reference.",
    }),
  ),
});
export type OrchestratorMcpModelPreferenceInput = typeof OrchestratorMcpModelPreferenceInput.Type;

export const OrchestratorMcpModelPreferenceResult = Schema.Struct({
  action: OrchestratorMcpModelPreferenceAction,
  projectId: ProjectId,
  preferences: Schema.Array(LearnedModelPreference),
  recorded: Schema.optional(LearnedModelPreference),
  deleted: Schema.optional(Schema.Boolean),
});
export type OrchestratorMcpModelPreferenceResult = typeof OrchestratorMcpModelPreferenceResult.Type;

export class OrchestratorMcpFailure extends Schema.TaggedError<OrchestratorMcpFailure>()(
  "OrchestratorMcpFailure",
  {
    code: Schema.Literals([
      "capability_denied",
      "parent_not_active",
      "provider_unavailable",
      "model_unavailable",
      "runtime_mode_escalation_denied",
      "interaction_mode_escalation_denied",
      "task_not_found",
      "task_not_cancellable",
      "thread_not_found",
      "run_not_found",
      "thread_not_sendable",
      "thread_not_interruptible",
      "invalid_request",
      "orchestration_error",
      "thread_credential_required",
      "target_required",
      "unknown_machine",
      "machine_unreachable",
      "machine_identity_mismatch",
      "machine_not_authorized",
      "machine_unsupported",
      "project_unavailable_on_machine",
      "project_ambiguous_on_machine",
      "model_unavailable_on_machine",
      "remote_launch_unconfirmed",
      "delegation_is_local",
      "worker_machine_set",
      "delegation_cycle",
      "delegation_limit",
      "outside_grant_scope",
      "account_not_allowed",
      "thread_fenced",
    ]),
    message: Schema.String,
  },
) {}
