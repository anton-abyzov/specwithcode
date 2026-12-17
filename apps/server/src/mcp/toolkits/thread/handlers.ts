import {
  isPersonalAssistantProject,
  PERSONAL_ASSISTANT_PRIVATE_MESSAGE,
} from "@specweave-studio/shared/personalAssistant";
import { assertPersonalChatBoundary } from "../../personalChatBoundary.ts";
import {
  CommandId,
  isPersonOnlyQuestionCard,
  MessageId,
  type ProjectId,
  type RuntimeRequestId,
  ThreadId,
  type OrchestrationV2ThreadProjection,
  type RunId,
  OrchestratorMcpFailure,
  type OrchestrationV2Command,
  type OrchestrationV2ServerCommand,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { modelSelectionCommandType } from "@specweave-studio/shared/model";
import { findSquashedText, squashedTextMessage } from "@specweave-studio/shared/threadReport";

import * as ProjectService from "../../../project/ProjectService.ts";
import * as Threads from "../../../orchestration-v2/ThreadManagementService.ts";
import type { ProjectionRecordField } from "../../../orchestration-v2/ProjectionStore.ts";

import * as ProviderRegistry from "../../../provider/ProviderRegistry.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import { namedOptionsRefusal } from "../../requestedOptions.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import {
  assertTargetWithinLimits,
  dispatchFailure,
  newCommandId,
  readCaller,
  readThread,
  unavailable,
  assertPersonalThreadReadable,
} from "../../threadAccess.ts";
import * as ThreadSearch from "../../../orchestration-v2/ThreadSearch.ts";
import * as ScheduledTasks from "../../../scheduledTasks/ScheduledTaskService.ts";
import { queuedRunsInDeliveryOrder } from "../../../orchestration-v2/QueuedRunOrder.ts";
import { isProjectActionRequestId } from "../../../project/projectActionRequestId.ts";
import { mcpCallerProvenance } from "../../../orchestration-v2/CardAnswerGate.ts";
import { isCloudDeleteRequestId } from "../chrome/cloudDeleteApproval.ts";
import { isProjectRouteRequestId } from "../../../project/routeApproval.ts";
import { isGmailSendRequestId } from "../google/sendApproval.ts";
import {
  assertAccountInGrant,
  assertProjectReadable,
  callerReadableProjectIds,
  projectReachable,
  refuseGrantRoutineChange,
  type WorkGrantContext,
  workGrantOf,
} from "../../workGrantAccess.ts";
import { refuseOthersRoutine } from "../../routineOwnership.ts";
import {
  refuseNarrowConversationProviderPick,
  refuseNarrowForkOfWorker,
  refuseNarrowProjectRoutineCheck,
  refuseNarrowWorkerThreadControl,
} from "../../../project/assistantAccess.ts";
import { threadIsConversation } from "../../../project/assistantNarrowMode.ts";
import { ThreadToolkit } from "./tools.ts";

function queueEntry(
  projection: Pick<OrchestrationV2ThreadProjection, "runs" | "messages">,
  runId: RunId,
  limit: number,
) {
  const run = projection.runs.find((run) => run.id === runId && run.status === "queued");
  const message = projection.messages.find((message) => message.id === run?.userMessageId);
  if (run === undefined || message === undefined) return undefined;
  const characters = Array.from(message.text);
  return {
    queuedRunId: run.id,
    text: characters.slice(0, limit).join(""),
    truncated: characters.length > limit,
    ...(run.queueHeld === true ? { held: true } : {}),
  };
}
const dispatch = Effect.fn("mcp.dispatchThreadCommand")(function* (
  threadId: ThreadId | undefined,
  // Card answers carry a server-derived answeredBy (1550) and go through their own handler.
  command: (common: {
    commandId: CommandId;
    threadId: ThreadId;
  }) => Exclude<
    OrchestrationV2Command,
    { readonly type: "runtime-request.respond" | "thread.user-input.dismiss" }
  >,
) {
  const { threads, projection } = yield* readThread(threadId);
  const result = yield* threads
    .dispatch(command({ commandId: yield* newCommandId(), threadId: projection.thread.id }))
    .pipe(Effect.mapError(dispatchFailure));
  return { sequence: result.sequence };
});

const readReadableThread = <K extends ProjectionRecordField = never>(
  threadId?: ThreadId,
  fields: ReadonlyArray<K> = [],
) =>
  Effect.gen(function* () {
    const scope = yield* McpInvocationContext.McpInvocationContext;
    const threads = yield* Threads.ThreadManagementService;
    const targetId = threadId ?? scope.thread?.threadId;
    if (targetId !== undefined) {
      const targetShell = yield* threads
        .getThreadShell(targetId)
        .pipe(Effect.orElseSucceed(() => null));
      if (targetShell !== null && targetShell !== undefined) {
        const callerShell =
          scope.thread !== undefined
            ? yield* threads
                .getThreadShell(scope.thread.threadId)
                .pipe(Effect.orElseSucceed(() => null))
            : null;
        yield* assertPersonalThreadReadable(
          callerShell?.projectId,
          targetShell.projectId,
          scope.client?.principal?.kind === "coordinator",
        );
      }
    }
    return yield* readThread(threadId, fields);
  });

const readQuestion = Effect.fn("mcp.readQuestion")(function* (input: {
  threadId?: ThreadId | undefined;
  requestId: RuntimeRequestId;
}) {
  const context = yield* readReadableThread(input.threadId, ["runtimeRequests", "turnItems"]);
  const request = context.projection.runtimeRequests.find(
    (request) =>
      request.id === input.requestId &&
      request.kind === "user_input" &&
      request.status === "pending",
  );
  const item = context.projection.turnItems.find(
    (item) => item.type === "user_input_request" && item.requestId === input.requestId,
  );
  if (request === undefined || item?.type !== "user_input_request")
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message: "The pending user-input request was not found.",
    });
  return { ...context, request, item };
});
/** A tool that changes `threadId`, or the caller's own thread when it is omitted. */
const writesThread = <P extends { readonly threadId?: ThreadId | undefined }, A, E, R>(
  handle: (params: P) => Effect.Effect<A, E, R>,
) =>
  McpToolAccess.writesThreads(
    (params: P) => [params.threadId],
    (params) =>
      Effect.gen(function* () {
        const { caller, projection } = yield* readThread(params.threadId);
        yield* assertPersonalChatBoundary(caller?.projectId, projection.thread.projectId);
        // A narrow-mode worker drives no thread but its own (1687 AC-05); its
        // own delegate_task children stay writable so it can settle them.
        if (
          caller !== undefined &&
          projection.thread.id !== caller.id &&
          !(
            projection.thread.lineage?.parentThreadId === caller.id &&
            projection.thread.lineage.relationshipToParent === "subagent"
          )
        )
          yield* refuseNarrowWorkerThreadControl(caller);
        return yield* handle(params);
      }),
  );

/** Thread ids fit the receipt's identity limit; an outside client is named by its label. */
function deliveryReporter(scope: McpInvocationContext.McpInvocationScope): string {
  const reporter =
    scope.thread !== undefined
      ? `thread:${scope.thread.threadId}`
      : `client:${scope.client?.label ?? "unknown"}`;
  return reporter.length <= 500 ? reporter : reporter.slice(0, 500);
}

/**
 * The projects a search may read for this caller: the rows of
 * studio_project_list. Fails closed: without the project list, nothing.
 */
const readableProjectIds = Effect.fn("mcp.thread.readableProjectIds")(function* (
  ownProjectId: ProjectId | undefined,
  work: WorkGrantContext | undefined,
) {
  const projects = yield* Effect.serviceOption(ProjectService.ProjectService);
  if (Option.isNone(projects)) return [];
  const snapshot = yield* projects.value.snapshot.pipe(Effect.mapError(unavailable));
  return callerReadableProjectIds(snapshot.projects, ownProjectId, work);
});

export const layer = McpToolAccess.toLayer(ThreadToolkit, {
  run_scheduled_task_now: McpToolAccess.writesEnvironment((input) =>
    Effect.gen(function* () {
      // Another machine's work runs this machine's routines only when its grant allows routines,
      // and then only in a project the grant covers.
      yield* refuseGrantRoutineChange(yield* readCaller(), undefined);
      // A routine's run is a conversation-classified thread (1687 AC-05).
      yield* refuseNarrowWorkerThreadControl((yield* readCaller()).caller);
      const scheduler = yield* ScheduledTasks.ScheduledTaskService;
      const { tasks } = yield* scheduler.list().pipe(Effect.mapError(unavailable));
      const task = tasks.find((task) => task.id === input.taskId);
      if (task === undefined)
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "The scheduled task was not found.",
        });
      // A pre-existing check of a narrow project's routine would run on this
      // machine's shell (1687 AC-05); the scheduler also refuses it at fire time.
      yield* refuseNarrowProjectRoutineCheck(task.projectId, task.check != null);
      const context = yield* readCaller();
      const work = yield* refuseGrantRoutineChange(context, task.projectId);
      // Under a grant, only a routine that grant made: the owner's routines here stay the owner's.
      yield* refuseOthersRoutine(scheduler.readGrant, work, task, "run");
      // Under a grant a run starts no broader than the caller may work: the
      // routine's modes, and a bound thread's modes as they are now, as for an
      // update. writesEnvironment already asks for a full-access caller; this
      // keeps the bar if that ever loosens.
      if (work !== undefined) {
        yield* assertTargetWithinLimits(context.limits, task);
        if (task.threadId !== null) {
          const bound = yield* context.threads
            .getThreadShell(ThreadId.make(task.threadId))
            .pipe(Effect.mapError(unavailable));
          if (bound !== null && bound.deletedAt === null)
            yield* assertTargetWithinLimits(context.limits, bound);
        }
      }
      const { caller } = context;
      yield* assertPersonalChatBoundary(caller?.projectId, task.projectId);
      // An agent's or outside client's run is code: it cannot raise the routine's thread (1550).
      const ranBy = mcpCallerProvenance(context.scope.thread?.threadId, context.scope.client);
      const { task: started } = yield* scheduler
        .runNow({ id: input.taskId }, { ranBy })
        .pipe(Effect.mapError(unavailable));
      return {
        taskId: started.id,
        threadId: started.threadId,
        lastRunStatus: started.lastRunStatus,
        runCount: started.runCount,
        nextRunAt: started.nextRunAt,
      };
    }),
  ),
  studio_thread_search: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const context = yield* readCaller();
      const { projectId: requested, allProjects, ...query } = input;
      // Like the other project tools, an omitted project means the caller's own; a client
      // outside a thread searches every project. allProjects asks for every project the
      // caller may list (studio_project_list), never more.
      const projectId = requested ?? (allProjects === true ? undefined : context.caller?.projectId);
      const isRemoteCoordinator = context.scope.client?.principal?.kind === "coordinator";
      if (projectId !== undefined) {
        yield* assertPersonalThreadReadable(
          context.caller?.projectId,
          projectId,
          isRemoteCoordinator,
        );
      }
      const work =
        projectId === undefined
          ? yield* workGrantOf(context)
          : yield* assertProjectReadable(context, projectId);
      // The permitted projects go into the search itself, before its limits, so
      // matches in other projects cannot crowd them out. Only this machine's own
      // client outside a thread, with no grant, searches without a project list.
      const projectIds =
        projectId !== undefined
          ? [projectId]
          : work === undefined && !isRemoteCoordinator && context.caller === undefined
            ? undefined
            : yield* readableProjectIds(context.caller?.projectId, work);
      const threadSearch = yield* ThreadSearch.ThreadSearch;
      const result = yield* threadSearch
        .search(query, projectIds === undefined ? undefined : { projectIds })
        .pipe(Effect.mapError(unavailable));
      // The checks below repeat the scope as a second line of defence.
      const allowedIds = projectIds === undefined ? undefined : new Set<string>(projectIds);
      const matches =
        allowedIds === undefined
          ? result.matches
          : result.matches.filter((match) => allowedIds.has(match.projectId));
      // Another machine's work sees only the projects its grant covers, never a
      // personal assistant's.
      if (work === undefined) {
        if (!isRemoteCoordinator) return { matches };
        const projects = yield* Effect.serviceOption(ProjectService.ProjectService);
        if (Option.isNone(projects)) return { matches: [] };
        const allowed = new Set<string>();
        for (const id of new Set(matches.map((match) => match.projectId))) {
          const project = yield* projects.value
            .getById(id)
            .pipe(Effect.orElseSucceed(() => Option.none()));
          if (Option.isSome(project) && !isPersonalAssistantProject(project.value)) allowed.add(id);
        }
        return { matches: matches.filter((match) => allowed.has(match.projectId)) };
      }
      const reachable = new Set<string>();
      for (const id of new Set(matches.map((match) => match.projectId))) {
        if (yield* projectReachable(work, id)) reachable.add(id);
      }
      return { matches: matches.filter((match) => reachable.has(match.projectId)) };
    }),
  ),
  studio_thread_fork: writesThread((input) =>
    Effect.gen(function* () {
      const { threads, projection, caller } = yield* readThread(input.threadId);
      // A fork is a new conversation-classified thread: a narrow-mode worker
      // may not make one, not even of itself (1687 AC-05).
      yield* refuseNarrowWorkerThreadControl(caller);
      // And a worker of a narrow project may not be forked: the fork would be
      // a conversation on the worker's full-shell provider.
      yield* refuseNarrowForkOfWorker(projection.thread);
      const commandId = yield* newCommandId();
      const targetThreadId = ThreadId.make(`${commandId}:fork`);
      const result = yield* threads
        .dispatch({
          type: "thread.fork",
          commandId,
          sourceThreadId: projection.thread.id,
          targetThreadId,
          sourcePoint: input.sourcePoint,
          ...(input.title === undefined ? {} : { title: input.title }),
          createdBy: "agent",
          creationSource: "mcp",
        })
        .pipe(Effect.mapError(dispatchFailure));
      return { sequence: result.sequence, targetThreadId };
    }),
  ),
  studio_thread_merge_back: McpToolAccess.writesThreads(
    (input) => [input.targetThreadId, input.sourceThreadId],
    (input) =>
      Effect.gen(function* () {
        const context = yield* readThread(input.targetThreadId);
        const source = yield* readThread(input.sourceThreadId);
        // Merging context into another thread is thread control (1687 AC-05).
        yield* refuseNarrowWorkerThreadControl(context.caller);
        yield* assertPersonalChatBoundary(
          context.caller?.projectId,
          context.projection.thread.projectId,
        );
        yield* assertPersonalChatBoundary(
          context.caller?.projectId,
          source.projection.thread.projectId,
        );
        const result = yield* context.threads
          .dispatch({
            type: "thread.merge_back",
            commandId: yield* newCommandId(),
            sourceThreadId: source.projection.thread.id,
            targetThreadId: input.targetThreadId,
            sourcePoint: input.sourcePoint,
            createdBy: "agent",
            creationSource: "mcp",
          })
          .pipe(Effect.mapError(dispatchFailure));
        return { sequence: result.sequence, targetThreadId: input.targetThreadId };
      }),
  ),
  studio_thread_transfers: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const { projection } = yield* readReadableThread(input.threadId, ["contextTransfers"]);
      return {
        transfers: projection.contextTransfers.map(
          ({ id, sourceThreadId, targetThreadId, status }) => ({
            id,
            sourceThreadId,
            targetThreadId,
            status,
          }),
        ),
      };
    }),
  ),
  studio_thread_configuration: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const {
        projection: { thread },
      } = yield* readReadableThread(input.threadId);
      return {
        threadId: thread.id,
        modelSelection: thread.modelSelection,
        runtimeMode: thread.runtimeMode,
        interactionMode: thread.interactionMode,
      };
    }),
  ),
  studio_thread_configure: writesThread((input) =>
    Effect.gen(function* () {
      const {
        caller,
        threads,
        projection: { thread },
      } = yield* readThread(input.threadId);
      // An agent changing a conversation's provider would move it off the one
      // that enforces the narrow mode (1687 AC-05). Same-provider model
      // changes stay allowed; the user switches providers in the model picker.
      if (
        input.modelSelection.instanceId !== thread.providerInstanceId &&
        threadIsConversation(thread)
      )
        yield* refuseNarrowConversationProviderPick(thread.projectId, true);
      // Another machine's work moves a thread only onto a sign-in its grant allows.
      yield* assertAccountInGrant(
        yield* workGrantOf(yield* readCaller()),
        input.modelSelection.instanceId,
      );
      // A speed or option named here is checked as delegate_task checks it,
      // so an unlisted Ultrafast is refused instead of saved (1907 AC-04).
      const registry = yield* Effect.serviceOption(ProviderRegistry.ProviderRegistry);
      if (Option.isSome(registry)) {
        const providers = yield* registry.value.getProviders;
        const provider = providers.find(
          ({ instanceId }) => instanceId === input.modelSelection.instanceId,
        );
        const refusal =
          provider === undefined
            ? undefined
            : namedOptionsRefusal({
                driver: provider.driver,
                instanceId: provider.instanceId,
                model: input.modelSelection.model,
                options: input.modelSelection.options,
                descriptors: provider.models.find(({ slug }) => slug === input.modelSelection.model)
                  ?.capabilities?.optionDescriptors,
              });
        if (refusal !== undefined)
          return yield* new OrchestratorMcpFailure({ code: "invalid_request", message: refusal });
      }
      // The thread stays one thread: the message queues on the new model, so this
      // turn ends as it was going to and the next runs there with the context.
      if (input.continueWith !== undefined) {
        // Another thread takes its work through studio_thread_send and its checks.
        if (caller?.id !== thread.id)
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: "continueWith is for this thread's own next turn. Use studio_thread_send.",
          });
        const squashed = findSquashedText(input.continueWith);
        if (squashed !== null)
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: squashedTextMessage(squashed),
          });
        const scope = yield* McpInvocationContext.McpInvocationContext;
        const key = `${scope.requestNamespace}:${input.clientRequestId ?? (yield* newCommandId())}`;
        const sent = yield* threads
          .sendToThread({
            projectId: thread.projectId,
            commandId: CommandId.make(`mcp:model-switch:${thread.id}:${key}`),
            threadId: thread.id,
            senderThreadId: caller.id,
            messageId: MessageId.make(`message:model-switch:${thread.id}:${key}`),
            text: input.continueWith,
            attachments: [],
            mode: "queue",
            modelSelection: input.modelSelection,
            createdBy: "agent",
            creationSource: "mcp",
          })
          .pipe(
            Effect.mapError(
              (error) =>
                new OrchestratorMcpFailure({
                  code: "orchestration_error",
                  message: `Unable to queue the next turn: ${error.message}`,
                }),
            ),
          );
        return { sequence: sent.dispatch.sequence };
      }
      // Moving the running turn's own session to another provider would stop the
      // agent that asked, with nothing left to carry the work on.
      if (caller?.id === thread.id && thread.providerInstanceId !== input.modelSelection.instanceId)
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message:
            "This would stop your own turn. Pass continueWith with what the next turn should do, then end your turn: it runs on the new model in this thread.",
        });
      const type = modelSelectionCommandType(thread.providerInstanceId, input.modelSelection);
      const result = yield* threads
        .dispatch({
          type,
          threadId: thread.id,
          commandId: yield* newCommandId(),
          modelSelection: input.modelSelection,
        })
        .pipe(Effect.mapError(dispatchFailure));
      return { sequence: result.sequence };
    }),
  ),
  studio_pending_request_list: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const { projection } = yield* readReadableThread(input.threadId, ["runtimeRequests"]);
      return {
        requestIds: projection.runtimeRequests
          .filter((request) => request.kind === "user_input" && request.status === "pending")
          .map((request) => request.id),
      };
    }),
  ),
  studio_pending_request_read: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const { item } = yield* readQuestion(input);
      return { requestId: input.requestId, questions: item.questions };
    }),
  ),
  studio_pending_request_respond: writesThread((input) =>
    Effect.gen(function* () {
      // Approval cards for project changes, and cards whose Send sends mail or
      // a Slack message, are the user's alone to answer.
      // So are an MCP server's forms: the person reviews what is sent (1481).
      const { projection: target } = yield* readReadableThread(input.threadId, ["runtimeRequests"]);
      if (
        isProjectActionRequestId(input.requestId) ||
        isGmailSendRequestId(input.requestId) ||
        isCloudDeleteRequestId(input.requestId) ||
        isProjectRouteRequestId(input.requestId) ||
        // Every person-only card, Slack sends (1769) among them, by the contracts' own rule.
        isPersonOnlyQuestionCard(input.requestId) ||
        target.runtimeRequests.some(
          (request) => request.id === input.requestId && request.kind === "mcp-elicitation",
        )
      )
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "Only the user can answer an approval card. Wait for their answer.",
        });
      const { threads, projection } = yield* readQuestion(input);
      const invocation = yield* McpInvocationContext.McpInvocationContext;
      const caller = invocation.thread;
      const result = yield* threads
        .dispatch({
          type: "runtime-request.respond",
          threadId: projection.thread.id,
          commandId: yield* newCommandId(),
          requestId: input.requestId,
          answers: input.answers,
          ...(caller?.threadId === undefined ? {} : { answeredByThreadId: caller.threadId }),
          // An agent's answer is code with its thread; the gate leaves it user_input only (1550).
          answeredBy: mcpCallerProvenance(caller?.threadId, invocation.client),
        })
        .pipe(Effect.mapError(dispatchFailure));
      return { sequence: result.sequence };
    }),
  ),
  studio_queue_list: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const { projection } = yield* readReadableThread(input.threadId, ["runs", "messages"]);
      const runs = queuedRunsInDeliveryOrder(projection);
      const cursor = input.cursor ?? 0;
      const end = cursor + (input.limit ?? 20);
      return {
        items: runs.slice(cursor, end).flatMap((run) => {
          const entry = queueEntry(projection, run.id, 1000);
          return entry === undefined ? [] : [entry];
        }),
        nextCursor: end < runs.length ? end : null,
      };
    }),
  ),
  studio_queue_read: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const { projection } = yield* readReadableThread(input.threadId, ["runs", "messages"]);
      const entry = queueEntry(projection, input.queuedRunId, 16000);
      return (
        entry ??
        (yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "The queued message was not found.",
        }))
      );
    }),
  ),
  studio_queue_edit: writesThread((input) =>
    dispatch(input.threadId, (common) => ({
      ...common,
      type: "queued-run.edit",
      runId: input.queuedRunId,
      text: input.text,
    })),
  ),
  studio_queue_cancel: writesThread((input) =>
    dispatch(input.threadId, (common) => ({
      ...common,
      type: "queued-run.cancel",
      runId: input.queuedRunId,
    })),
  ),
  studio_queue_reorder: writesThread((input) =>
    dispatch(input.threadId, (common) => ({
      ...common,
      type: "queued-run.reorder",
      runId: input.queuedRunId,
      beforeRunId: input.beforeRunId,
    })),
  ),
  studio_queue_resume: writesThread((input) =>
    dispatch(input.threadId, (common) => ({ ...common, type: "queue.resume" })),
  ),
  studio_queue_promote_to_steer: writesThread((input) =>
    dispatch(input.threadId, (common) => ({
      ...common,
      type: "queued-message.promote-to-steer",
      queuedRunId: input.queuedRunId,
      targetRunId: input.targetRunId,
    })),
  ),
  studio_thread_record_delivery: writesThread((input) =>
    Effect.gen(function* () {
      const { threads, projection, scope, caller } = yield* readThread(input.threadId);
      // Nor can the subagents and forks it started, at any depth, vouch for it.
      let ancestor = caller?.lineage.parentThreadId ?? null;
      for (let hop = 0; ancestor !== null && ancestor !== projection.thread.id && hop < 64; hop++) {
        const shell = yield* threads.getThreadShell(ancestor).pipe(Effect.mapError(unavailable));
        ancestor = shell?.lineage.parentThreadId ?? null;
      }
      if (
        scope.thread?.threadId === projection.thread.id ||
        ancestor === projection.thread.id ||
        caller?.lineage.rootThreadId === projection.thread.id
      ) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message:
            "A thread cannot vouch for its own delivery, nor can its subagents or forks. Another thread, such as the completion owner, verifies and records it.",
        });
      }
      const { threadId: _threadId, expectedRunId, ...report } = input;
      // "No code" is checked against what the app recorded, not the child's
      // word: a run with repository file changes, a commit, push or pull
      // request is code work. Provider scratch, OS temp and saved report files
      // are not (repositoryWorkIn below).
      if (report.kind === "no_code") {
        const changes = yield* threads
          .getProjectThreadRecords(
            { projectId: projection.thread.projectId, threadId: projection.thread.id },
            ["turnItems"],
            {
              turnItemTypes: ["file_change", "command_execution"],
              turnItemRunIds: [expectedRunId],
            },
          )
          .pipe(Effect.mapError(unavailable));
        const { files, published } = repositoryWorkIn(changes.turnItems);
        const pullRequests = projection.thread.pullRequests ?? [];
        if (files.length > 0 || published || pullRequests.length > 0)
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: `${
              files.length > 0
                ? `Run ${expectedRunId} changed files (${[...new Set(files)].slice(0, 5).join(", ")})`
                : published
                  ? `Run ${expectedRunId} committed, pushed or opened a pull request`
                  : "This thread has a linked pull request"
            }, so it is code work: record kind code with push, merge and deployment evidence after an independent check.`,
          });
      }
      const result = yield* threads
        .dispatch({
          type: "thread.lifecycle-receipt.record",
          commandId: yield* newCommandId(),
          threadId: projection.thread.id,
          runId: expectedRunId,
          reportedBy: deliveryReporter(scope),
          report,
        })
        .pipe(Effect.mapError(dispatchFailure));
      return { sequence: result.sequence };
    }),
  ),
  studio_thread_organize: writesThread((input) =>
    Effect.gen(function* () {
      const { threads, projection, scope } = yield* readThread(input.threadId, ["runs"]);
      const common = { commandId: yield* newCommandId(), threadId: projection.thread.id };
      let command: OrchestrationV2ServerCommand;
      switch (input.action) {
        case "snooze":
          if (input.snoozedUntil === undefined) {
            return yield* new OrchestratorMcpFailure({
              code: "invalid_request",
              message: "snooze requires snoozedUntil.",
            });
          }
          command = { ...common, type: "thread.snooze", snoozedUntil: input.snoozedUntil };
          break;
        case "unsnooze":
        case "unsettle":
          command = { ...common, type: `thread.${input.action}`, reason: "user" };
          break;
        case "mark_unread":
          command = { ...common, type: "thread.mark-unread" };
          break;
        case "settle": {
          const self = scope.thread?.threadId === projection.thread.id;
          if (self && input.expectedRunId === undefined) {
            return yield* new OrchestratorMcpFailure({
              code: "invalid_request",
              message:
                "Resolving your own thread requires expectedRunId from studio_thread_read. A delayed call cannot adopt a newer turn.",
            });
          }
          const currentRun = self
            ? projection.runs.find(
                (run) =>
                  run.id === input.expectedRunId &&
                  ["starting", "running", "waiting"].includes(run.status),
              )
            : undefined;
          if (self && currentRun === undefined) {
            return yield* new OrchestratorMcpFailure({
              code: "orchestration_error",
              message:
                "The expected run is not this thread's active turn. This delayed call cannot resolve a newer or finished turn.",
            });
          }
          if (!self && (input.expectedRunId !== undefined || input.userRequested === true)) {
            return yield* new OrchestratorMcpFailure({
              code: "invalid_request",
              message:
                "expectedRunId and userRequested are only for resolving your own running thread.",
            });
          }
          command = {
            ...common,
            ...(currentRun === undefined
              ? { type: "thread.settle" as const }
              : {
                  type: "thread.deferred-resolution.request" as const,
                  runId: currentRun.id,
                  ...(input.userRequested === true ? { userRequested: true as const } : {}),
                }),
            ...(input.note === undefined ? {} : { note: input.note }),
          };
          break;
        }
        default:
          command = { ...common, type: `thread.${input.action}` };
      }
      const result = yield* threads.dispatch(command).pipe(Effect.mapError(dispatchFailure));
      return { sequence: result.sequence };
    }),
  ),
});

// ---- no_code delivery check ----
// Kept in this module: a new module in the thread toolkit's import graph shifts how
// `--checkers 2` splits files and trips server.ts's layer inference (see its comments).

/**
 * What `studio_thread_record_delivery` may set aside when it checks a
 * `no_code` claim. A provider's own scratch and cache folders and the OS temp
 * folder are not the repository, and a review or research run that saved its
 * report under an increment's `reports/` folder, `.specweave/reports/threads/`
 * or `~/.specwithcode/<machine>/evidence/` did no code work. Everything else a
 * run wrote still counts, and so does a commit, push or pull request.
 */
export interface NoCodePathContext {
  readonly home: string;
  readonly tempDirs: ReadonlyArray<string>;
}

/** The OS temp folders on macOS, Linux and Windows. */
export const defaultNoCodePathContext = (): NoCodePathContext => {
  // The same home folder `os.homedir()` reads, without importing Node here.
  const env = globalThis.process?.env ?? {};
  const home = env.HOME ?? env.USERPROFILE ?? "";
  return {
    home,
    tempDirs: [
      "/tmp",
      "/private/tmp",
      "/var/folders",
      "/private/var/folders",
      ...[env.TMPDIR, env.TEMP, env.TMP].flatMap((folder) =>
        folder === undefined || folder === "" ? [] : [folder],
      ),
      ...(home === "" ? [] : [`${home}/AppData/Local/Temp`]),
    ],
  };
};

const PROVIDER_SCRATCH = [".gemini/tmp", ".codex", ".claude"];

/** POSIX-style normalization: `.` dropped, `..` resolved where it can be. */
const normalize = (value: string) => {
  const absolute = value.startsWith("/");
  const parts: string[] = [];
  for (const part of value.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === ".." && parts.length > 0 && parts.at(-1) !== "..") parts.pop();
    else if (part === ".." && absolute) continue;
    else parts.push(part);
  }
  return `${absolute ? "/" : ""}${parts.join("/")}`;
};

/** Forward slashes, `..` resolved, and a drive-letter path compared case-insensitively. */
const canonical = (value: string) => {
  const posix = normalize(value.replace(/\\/g, "/"));
  return /^[a-z]:\//i.test(posix) ? posix.toLowerCase() : posix;
};

const within = (file: string, folder: string) => {
  const root = canonical(folder).replace(/\/+$/, "");
  return root.length > 0 && file.startsWith(`${root}/`);
};

const isAbsolute = (file: string) => file.startsWith("/") || /^[a-z]:\//i.test(file);

/** Inside a project: an increment's reports folder or the thread reports folder. */
const PROJECT_REPORT_PATH =
  /(?:^|\/)\.specweave\/(?:increments\/[^/]+\/reports|reports\/threads)\/[^/]/;

export const isNonRepositoryWrite = (
  fileName: string,
  context: NoCodePathContext = defaultNoCodePathContext(),
): boolean => {
  const raw = fileName.trim();
  const expanded = /^~(?:$|[\\/])/.test(raw) ? `${context.home}${raw.slice(1)}` : raw;
  const file = canonical(expanded);
  // A path that climbs out of its folder is never set aside.
  if (file.split("/").includes("..")) return false;
  if (PROJECT_REPORT_PATH.test(file)) return true;
  if (!isAbsolute(file)) return false;
  const home = canonical(context.home).replace(/\/+$/, "");
  const specwithcode = `${home}/.specwithcode`;
  // Without a known home folder only the temp folders are set aside.
  const underHome = home !== "" && home !== "/";
  return (
    (underHome && PROVIDER_SCRATCH.some((folder) => within(file, `${home}/${folder}`))) ||
    (underHome &&
      within(file, specwithcode) &&
      /^\/[^/]+\/evidence\/[^/]/.test(file.slice(specwithcode.length))) ||
    context.tempDirs.some((folder) => within(file, folder))
  );
};

/** git global options that take the next word as their value. */
const GIT_OPTION_WITH_VALUE = new Set([
  "-C",
  "-c",
  "--git-dir",
  "--work-tree",
  "--namespace",
  "--exec-path",
  "--config-env",
  "--super-prefix",
]);
/** git subcommands that write history or a remote. */
const GIT_HISTORY_COMMANDS = new Set([
  "commit",
  "push",
  "merge",
  "cherry-pick",
  "revert",
  "rebase",
  "am",
  "pull",
  "reset",
]);
const GH_OPTION_WITH_VALUE = new Set(["-R", "--repo", "--hostname"]);
/** Words that run the command after them, and their options that take a value. */
const COMMAND_WRAPPERS = new Set([
  "env",
  "sudo",
  "command",
  "exec",
  "nohup",
  "time",
  "nice",
  "{",
  "!",
  // Shell keywords that start a command after them.
  "if",
  "then",
  "else",
  "elif",
  "do",
  "while",
  "until",
]);
const WRAPPER_OPTION_WITH_VALUE = new Set(["-u", "-g", "-C", "-n", "--unset", "--user"]);
const SEPARATORS = new Set(["\n", ";", "&", "|", "(", ")"]);
/** Used when the command cannot be read word by word, so an unreadable command still counts. */
const PUBLISH_FALLBACK =
  /\bgit(?:\.exe)?\b[\s\S]*\b(?:commit|push|merge|cherry-pick|revert|rebase|am|pull|reset)\b|\bgh(?:\.exe)?\b[\s\S]*\bpr\b[\s\S]*\b(?:create|merge)\b/i;

/**
 * The command's words per shell segment, read the way a POSIX shell reads
 * them: quotes and backslash escapes, `#` comments and heredoc bodies (data,
 * not commands). Returns undefined when a quote or heredoc never closes.
 */
const segmentsOf = (command: string): ReadonlyArray<ReadonlyArray<string>> | undefined => {
  const segments: string[][] = [];
  const heredocs: Array<{ readonly delimiter: string; readonly stripTabs: boolean }> = [];
  let words: string[] = [];
  let word = "";
  let quoted = false;
  let quote: "'" | '"' | null = null;
  const endWord = () => {
    if (word.length > 0 || quoted) words.push(word);
    word = "";
    quoted = false;
  };
  const endSegment = () => {
    endWord();
    if (words.length > 0) segments.push(words);
    words = [];
  };
  let index = 0;
  while (index < command.length) {
    const char = command[index]!;
    if (quote === "'") {
      if (char === "'") quote = null;
      else word += char;
      index++;
      continue;
    }
    if (char === "\\") {
      const next = command[index + 1];
      if (next === undefined) return undefined;
      if (next === "\n") {
        index += 2;
        continue;
      }
      // Inside double quotes a backslash escapes only these. Unquoted before a
      // letter or digit it is kept, so a Windows path (`C:\Git\bin\git.exe`) reads whole.
      if (quote === '"' ? !'"\\$`'.includes(next) : /[A-Za-z0-9]/.test(next)) word += char;
      word += next;
      index += 2;
      continue;
    }
    if (quote === '"') {
      if (char === '"') quote = null;
      else word += char;
      index++;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      quoted = true;
      index++;
      continue;
    }
    if (char === "#" && word.length === 0 && !quoted) {
      while (index < command.length && command[index] !== "\n") index++;
      continue;
    }
    if (command.startsWith("<<<", index)) {
      // A here-string: its word is data on the same line, not a heredoc.
      endWord();
      index += 3;
      continue;
    }
    if (command.startsWith("<<", index)) {
      const header = /^<<(-?)[ \t]*(?:'([^']*)'|"([^"]*)"|\\?([^\s;&|()<>]+))/.exec(
        command.slice(index),
      );
      if (header === null) return undefined;
      heredocs.push({
        delimiter: header[2] ?? header[3] ?? header[4]!,
        stripTabs: header[1] === "-",
      });
      endWord();
      index += header[0].length;
      continue;
    }
    if (char === "\n" && heredocs.length > 0) {
      endSegment();
      index++;
      // Skip each pending heredoc body up to its delimiter line.
      for (const { delimiter, stripTabs } of heredocs.splice(0)) {
        for (;;) {
          if (index >= command.length) return undefined;
          const lineEnd = command.indexOf("\n", index);
          const line = command.slice(index, lineEnd === -1 ? command.length : lineEnd);
          index = lineEnd === -1 ? command.length : lineEnd + 1;
          if ((stripTabs ? line.replace(/^\t+/, "") : line) === delimiter) break;
        }
      }
      continue;
    }
    if (SEPARATORS.has(char)) endSegment();
    else if (/\s/.test(char)) endWord();
    else word += char;
    index++;
  }
  if (quote !== null || heredocs.length > 0) return undefined;
  endSegment();
  return segments;
};

const programName = (word: string) =>
  (word.replace(/\\/g, "/").split("/").pop() ?? "").replace(/\.exe$/i, "").toLowerCase();

/** The words left once options (and the values of `withValue` options) are skipped. */
const withoutOptions = (
  words: ReadonlyArray<string>,
  withValue: ReadonlySet<string>,
): ReadonlyArray<string> => {
  const kept: string[] = [];
  for (let index = 0; index < words.length; index++) {
    const word = words[index]!;
    if (!word.startsWith("-")) kept.push(word);
    else if (withValue.has(word)) index++;
  }
  return kept;
};

/** The script a shell runs with `-c` (or `/c`, `-Command`), when its options come before it. */
const shellScript = (
  rest: ReadonlyArray<string>,
  isScriptFlag: (word: string) => boolean,
  takesValue: (word: string) => boolean,
): ReadonlyArray<string> | undefined => {
  let script = false;
  for (let index = 0; index < rest.length; index++) {
    const word = rest[index]!;
    // The script: one quoted word, or (cmd, PowerShell) the rest of the line.
    if (script && word !== "--") return rest.slice(index);
    if (isScriptFlag(word)) script = true;
    else if (takesValue(word)) index++;
    else if (word !== "--" && !/^[-+/]/.test(word)) return undefined;
  }
  return undefined;
};

const scriptPublishes = (script: ReadonlyArray<string> | undefined): boolean =>
  script !== undefined &&
  (script.length === 1 ? isRepositoryPublishCommand(script[0]!) : publishes(script));

const publishes = (segment: ReadonlyArray<string>): boolean => {
  let start = 0;
  for (;;) {
    const word = segment[start];
    if (word === undefined) return false;
    if (/^\w+=/.test(word)) start++;
    else if (COMMAND_WRAPPERS.has(programName(word))) {
      start++;
      while (segment[start]?.startsWith("-"))
        start += WRAPPER_OPTION_WITH_VALUE.has(segment[start]!) ? 2 : 1;
    } else break;
  }
  const rest = segment.slice(start + 1);
  switch (programName(segment[start]!)) {
    case "sh":
    case "bash":
    case "zsh":
    case "dash": {
      // `-o pipefail`, `-euo pipefail`: the option bundle ending in `o` takes a value.
      const script = shellScript(
        rest,
        (word) => /^-[a-z]*c[a-z]*$/.test(word),
        (word) => /^[-+][a-z]*o$/.test(word),
      );
      return script !== undefined && isRepositoryPublishCommand(script[0]!);
    }
    case "cmd": {
      return scriptPublishes(
        shellScript(
          rest,
          (word) => /^\/[ck]$/i.test(word),
          () => false,
        ),
      );
    }
    case "pwsh":
    case "powershell": {
      return scriptPublishes(
        shellScript(
          rest,
          (word) => /^-c(?:ommand)?$/i.test(word),
          (word) =>
            /^-(?:ExecutionPolicy|ep|WindowStyle|w|ConfigurationName|WorkingDirectory|wd|OutputFormat|InputFormat|Version|PSConsoleFile)$/i.test(
              word,
            ),
        ),
      );
    }
    case "git": {
      // Global options come before the subcommand.
      let index = 0;
      while (rest[index]?.startsWith("-")) index += GIT_OPTION_WITH_VALUE.has(rest[index]!) ? 2 : 1;
      const subcommand = rest[index];
      return subcommand !== undefined && GIT_HISTORY_COMMANDS.has(subcommand);
    }
    case "gh": {
      // `gh -R o/r pr create` and `gh pr -R o/r create` both count.
      const [group, action] = withoutOptions(rest, GH_OPTION_WITH_VALUE);
      return group === "pr" && (action === "create" || action === "merge");
    }
    default:
      return false;
  }
};

/**
 * A shell command that commits, pushes, rewrites history or opens or merges a
 * pull request. A command that cannot be read word by word is matched by
 * pattern, so an unreadable command still counts.
 */
export const isRepositoryPublishCommand = (command: string): boolean => {
  const segments = segmentsOf(command);
  return segments === undefined ? PUBLISH_FALLBACK.test(command) : segments.some(publishes);
};

/** Minimal shapes of the run's recorded items that the check reads. */
type RecordedItem =
  | {
      readonly type: "file_change";
      readonly fileName: string;
      readonly changes?: ReadonlyArray<{ readonly path: string; readonly oldPath?: string }>;
    }
  | { readonly type: "command_execution"; readonly input: string }
  | { readonly type: string };

/**
 * The repository files a run changed (every path a patch touched, including a
 * move's source, less scratch and report files) and whether it committed,
 * pushed or opened or merged a pull request.
 */
export const repositoryWorkIn = (
  items: ReadonlyArray<RecordedItem>,
  context: NoCodePathContext = defaultNoCodePathContext(),
): { readonly files: ReadonlyArray<string>; readonly published: boolean } => {
  const files: string[] = [];
  let published = false;
  for (const item of items) {
    if (item.type === "file_change" && "fileName" in item) {
      const paths = [item.fileName];
      for (const change of item.changes ?? []) {
        paths.push(change.path);
        if (change.oldPath !== undefined) paths.push(change.oldPath);
      }
      files.push(...paths.filter((file) => !isNonRepositoryWrite(file, context)));
    } else if (item.type === "command_execution" && "input" in item) {
      published ||= isRepositoryPublishCommand(item.input);
    }
  }
  return { files, published };
};
