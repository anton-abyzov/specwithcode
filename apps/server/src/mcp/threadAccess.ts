import type { ProjectionRecordField } from "../orchestration-v2/ProjectionStore.ts";
import { PERSONAL_CHAT_PUSH_REFUSAL } from "./personalChatBoundary.ts";
import {
  CommandId,
  OrchestratorMcpFailure,
  type ProjectId,
  type ProviderInteractionMode,
  type RuntimeMode,
  type ThreadId,
  type OrchestrationV2ThreadShell,
} from "@specweave-studio/contracts";
import * as Crypto from "effect/Crypto";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import {
  isPersonalAssistantProject,
  PERSONAL_ASSISTANT_PRIVATE_MESSAGE,
} from "@specweave-studio/shared/personalAssistant";

import type { OrchestratorV2Error } from "../orchestration-v2/Orchestrator.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as OrchestrationMcp from "./OrchestratorMcpService.ts";
import * as HandoffMode from "../handoff/HandoffMode.ts";
import { assertAssistantMayRead } from "../project/assistantAccess.ts";
import * as ProjectService from "../project/ProjectService.ts";
import {
  afterStop,
  type CallerLiveness,
  callerLiveness,
  lastTurnWasStopped,
} from "./McpCallerLiveness.ts";
import * as McpInvocationContext from "./McpInvocationContext.ts";
import { assertThreadReadable } from "./workGrantAccess.ts";

export const unavailable = () =>
  new OrchestratorMcpFailure({
    code: "orchestration_error",
    message: "The operation could not be completed.",
  });

/** Decider string rejections are public; wrapped storage and hydration causes are not. */
export const dispatchFailure = (error: OrchestratorV2Error) =>
  (error._tag === "OrchestratorDispatchError" ||
    error._tag === "OrchestratorCommandRejectedError") &&
  typeof error.cause === "string" &&
  error.cause.length > 0
    ? new OrchestratorMcpFailure({
        code: "orchestration_error",
        message: Array.from(error.cause).slice(0, 1000).join(""),
      })
    : unavailable();

/**
 * The most a caller may hand to the threads it targets. A thread caller is
 * capped by its own thread's modes; an OAuth client by the ceiling chosen
 * when it was approved.
 */
export interface CallerLimits {
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: ProviderInteractionMode;
}

export interface Caller {
  readonly scope: McpInvocationContext.McpInvocationScope;
  readonly threads: ThreadManagement.ThreadManagementService["Service"];
  /** The calling thread, absent for a client signed in from outside Studio. */
  readonly caller: OrchestrationV2ThreadShell | undefined;
  readonly limits: CallerLimits;
}

export const readCaller = Effect.fn("mcp.readCaller")(function* () {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  if (!scope.capabilities.has("orchestration")) {
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message: "This credential cannot control threads.",
    });
  }
  return yield* loadCaller();
});

/**
 * The caller and its limits, whichever tools its credential grants. Tools
 * check their own capability; `McpToolAccess` uses this for every tool.
 */
export const loadCaller = Effect.fn("mcp.loadCaller")(function* () {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const threads = yield* ThreadManagement.ThreadManagementService;
  if (scope.thread === undefined) {
    return {
      scope,
      threads,
      caller: undefined,
      limits: {
        runtimeMode: McpInvocationContext.clientRuntimeModeCeiling(scope.client),
        interactionMode: "default",
      },
    } satisfies Caller;
  }
  const caller = yield* threads
    .getThreadShell(scope.thread.threadId)
    .pipe(Effect.mapError(unavailable));
  if (caller === null || caller.deletedAt !== null) {
    return yield* new OrchestratorMcpFailure({
      code: "thread_not_found",
      message: "The calling thread was not found.",
    });
  }
  return {
    scope,
    threads,
    caller,
    limits: { runtimeMode: caller.runtimeMode, interactionMode: caller.interactionMode },
  } satisfies Caller;
});

/**
 * A caller may change another thread only if that thread runs within the
 * caller's own modes. Its own thread is always within them.
 */
export const assertTargetWithinLimits = (
  limits: CallerLimits,
  target: { readonly runtimeMode: RuntimeMode; readonly interactionMode: ProviderInteractionMode },
) =>
  OrchestrationMcp.resolveRuntimeMode(limits.runtimeMode, target.runtimeMode).pipe(
    Effect.andThen(
      OrchestrationMcp.resolveInteractionMode(limits.interactionMode, target.interactionMode),
    ),
    Effect.asVoid,
  );

/**
 * A thread caller acts only while it is the provider that runs its thread,
 * which is not archived: the instance of its live turn, or between turns the
 * thread's own instance through a session still attached here (a provider's
 * background agents keep working after their turn). A provider token that
 * outlived its session, or belongs to a provider the thread left, cannot act.
 * An OAuth client has no run; its session and ceiling are its authority.
 */
export const assertLiveCaller = Effect.fn("mcp.assertLiveCaller")(function* ({
  caller,
  scope,
  threads,
}: Caller) {
  if (caller === undefined) return;
  let verdict: CallerLiveness =
    scope.thread === undefined
      ? ({ live: false, message: "The calling provider has no thread." } as const)
      : callerLiveness({
          thread: caller,
          activeTurnProviderInstanceId:
            caller.activeRunId === null ? undefined : caller.providerInstanceId,
          caller: scope.thread,
        });
  if (verdict.live && verdict.turn === "between_turns") {
    // Stop also stops what the stopped turn left running.
    const records = yield* threads
      .getThreadRecords(caller.id, ["runs", "turnItems"], {
        turnItemTypes: ["run_interrupt_request"],
      })
      .pipe(Effect.mapError(unavailable));
    verdict = afterStop(verdict, caller.id, lastTurnWasStopped(records));
  }
  if (verdict.live) {
    // Handoff mode: another machine took the thread, or this turn's lease epoch is stale.
    const handoff = yield* Effect.serviceOption(HandoffMode.HandoffMode);
    if (Option.isSome(handoff)) {
      const epoch = yield* handoff.value.fence(caller.id, caller.activeRunId);
      if (epoch.kind === "fenced" || epoch.kind === "stale") {
        verdict = { live: false, code: "thread_fenced", message: epoch.message };
      }
    }
  }
  if (!verdict.live) {
    return yield* new OrchestratorMcpFailure({
      code: verdict.code ?? "parent_not_active",
      message: verdict.message,
    });
  }
});

/**
 * Actions that change the environment itself (projects, preferences) need full
 * access: a thread caller in full-access/default mode, or a client approved
 * with a full-access ceiling.
 */
export const assertFullAccess = (context: Caller, message: string) =>
  context.limits.runtimeMode === "full-access" && context.limits.interactionMode === "default"
    ? Effect.void
    : Effect.fail(new OrchestratorMcpFailure({ code: "capability_denied", message }));

/** A target project: the one passed, else the calling thread's. */
export const resolveProjectId = (context: Caller, projectId: ProjectId | undefined) =>
  projectId !== undefined
    ? Effect.succeed(projectId)
    : context.caller !== undefined
      ? Effect.succeed(context.caller.projectId)
      : Effect.fail(
          new OrchestratorMcpFailure({
            code: "target_required",
            message: "Pass projectId: this MCP client is not running inside a SpecWithCode thread.",
          }),
        );

/** A target thread: the one passed, else the calling thread. */
const resolveThreadId = (context: Caller, threadId: ThreadId | undefined) =>
  threadId !== undefined
    ? Effect.succeed(threadId)
    : context.caller !== undefined
      ? Effect.succeed(context.caller.id)
      : Effect.fail(
          new OrchestratorMcpFailure({
            code: "target_required",
            message: "Pass threadId: this MCP client is not running inside a SpecWithCode thread.",
          }),
        );

/** Load a target thread anywhere in the environment; an omitted id means the calling thread. */
export const readThread = Effect.fn("mcp.readThread")(function* <
  K extends ProjectionRecordField = never,
>(threadId?: ThreadId, fields: ReadonlyArray<K> = []) {
  const context = yield* readCaller();
  const targetId = yield* resolveThreadId(context, threadId);
  const shell = yield* context.threads.getThreadShell(targetId).pipe(Effect.mapError(unavailable));
  if (shell === null || shell.deletedAt !== null) {
    return yield* new OrchestratorMcpFailure({
      code: "thread_not_found",
      message: "The thread was not found.",
    });
  }
  // Another machine's work reads only threads in the projects its grant covers.
  yield* assertThreadReadable(context, shell);
  // Only the personal assistant's own threads, or a local client outside a thread, read its threads.
  yield* assertPersonalThreadReadable(
    context.caller?.projectId,
    shell.projectId,
    context.scope.client?.principal?.kind === "coordinator",
  );
  const projection = yield* context.threads
    .getProjectThreadRecords({ projectId: shell.projectId, threadId: targetId }, fields, {
      turnItemTypes: ["user_input_request"],
    })
    .pipe(
      Effect.mapError((error) =>
        error._tag === "ThreadManagementThreadNotFoundError"
          ? new OrchestratorMcpFailure({
              code: "thread_not_found",
              message: "The thread was not found.",
            })
          : unavailable(),
      ),
    );
  return { ...context, projection };
});

export const newCommandId = Effect.fn("mcp.newCommandId")(function* () {
  const crypto = yield* Crypto.Crypto;
  return CommandId.make(`mcp:${yield* crypto.randomUUIDv4.pipe(Effect.orDie)}`);
});

/** Another project's thread or a remote coordinator client cannot read a personal assistant's threads. */
export const assertPersonalThreadReadable = Effect.fn("mcp.assertPersonalThreadReadable")(
  function* (
    callerProjectId: ProjectId | undefined,
    targetProjectId: ProjectId,
    isRemoteCoordinator: boolean,
  ) {
    if (
      !isRemoteCoordinator &&
      (callerProjectId === undefined || callerProjectId === targetProjectId)
    )
      return;
    // Fail closed: when the target cannot be read, a cross-project read is refused.
    const projects = yield* Effect.serviceOption(ProjectService.ProjectService);
    const target = Option.isNone(projects)
      ? undefined
      : yield* projects.value.getById(targetProjectId).pipe(
          Effect.map(Option.getOrUndefined),
          Effect.orElseSucceed(() => null),
        );
    // A project switched off for the personal assistant is closed to its threads (1687).
    if (target !== null && !isRemoteCoordinator)
      yield* assertAssistantMayRead(callerProjectId, target);
    if (target === null || (target !== undefined && isPersonalAssistantProject(target))) {
      return yield* new OrchestratorMcpFailure({
        code: isRemoteCoordinator ? "outside_grant_scope" : "capability_denied",
        message: `${PERSONAL_ASSISTANT_PRIVATE_MESSAGE} Another project or machine cannot read the personal assistant's threads.${
          isRemoteCoordinator ? "" : ` ${PERSONAL_CHAT_PUSH_REFUSAL}`
        }`,
      });
    }
  },
);
