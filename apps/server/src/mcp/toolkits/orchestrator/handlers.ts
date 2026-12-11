import { listFederatedProjectThreads } from "./federatedProjectThreads.ts";
import { continueHere, listHandoffReady } from "./continueHere.ts";
import { migrateThreads } from "./migrate.ts";
import { OrchestratorToolkit } from "./tools.ts";
import { requestAccess } from "./requestAccess.ts";
import { isSpecweaveNeeded } from "./requestSpecweaveSetup.ts";
import { waitThreads } from "./threadsWait.ts";
import * as Effect from "effect/Effect";
import { OrchestratorMcpFailure, type ProjectId, ThreadId } from "@specweave-studio/contracts";
import { findSquashedText, squashedTextMessage } from "@specweave-studio/shared/threadReport";
import * as Option from "effect/Option";

import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { untilClientSessionEnds } from "../../untilClientSessionEnds.ts";
import * as OrchestratorMcpService from "../../OrchestratorMcpService.ts";
import * as ThreadMetadataMcpService from "../../ThreadMetadataMcpService.ts";
import {
  assertLocalDelegation,
  interruptRemote,
  localThreadIdOf,
  listRemote,
  readRemote,
  routeThread,
  sendRemote,
  waitRemote,
  withoutMachine,
} from "./remote.ts";
import * as RemoteWorkers from "../../../fleet/RemoteWorkers.ts";
import {
  busyMachineNote,
  projectHolders,
  projectMayMoveWork,
} from "../../../fleet/busyMachineNote.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import { accountInGrant } from "../../../fleet/workGrantPolicy.ts";
import { thisMachineHardware } from "../../../fleet/thisMachineHardware.ts";
import { thisMachineLoadSample } from "../../../fleet/thisMachineLoad.ts";
import { thisMachinePlatform } from "../../../fleet/thisMachinePlatform.ts";
import {
  assertPersonalThreadReadable,
  type Caller,
  loadCaller,
  unavailable,
} from "../../threadAccess.ts";
import {
  assertAccountInGrant,
  assertProjectInGrant,
  assertThreadInGrant,
  assertThreadSignInInGrant,
  assertThreadWritable,
  refusePrivateCallerRemote,
  workGrantOf,
} from "../../workGrantAccess.ts";
import {
  refuseNarrowConversationProviderPick,
  refuseNarrowConversationRouting,
  refuseNarrowProjectRoutineCheck,
  refuseNarrowWorkerThreadControl,
} from "../../../project/assistantAccess.ts";
/** Another project's thread or a remote coordinator cannot read a personal assistant's threads. */
const assertPersonalAssistantProjectAccess = (caller: Caller, targetProjectId: ProjectId) =>
  assertPersonalThreadReadable(
    caller.caller?.projectId,
    targetProjectId,
    caller.scope.client?.principal?.kind === "coordinator",
  );

/**
 * Work another machine started here reaches only threads in the projects
 * its grant covers. A thread that does not exist is the handler's to report.
 */
const guardThread = (threadId: string, access: "read" | "write" | "send" = "read") =>
  Effect.gen(function* () {
    const caller = yield* loadCaller();
    const shell = yield* caller.threads
      .getThreadShell(localThreadIdOf(threadId))
      .pipe(Effect.mapError(unavailable));
    if (shell !== null) {
      yield* assertPersonalAssistantProjectAccess(caller, shell.projectId as ProjectId);
    }
    const work = yield* workGrantOf(caller);
    if (work === undefined) return;
    if (shell === null) return;
    yield* assertThreadInGrant(work, shell);
    if (access === "read") return;
    yield* assertThreadWritable(work, shell);
    // A message runs the thread on its own sign-in.
    if (access === "send") yield* assertThreadSignInInGrant(work, shell);
  });

/**
 * The busy note for a delegated child, which always runs here. Work another
 * machine sent here is that machine's to place, so it gets none.
 */
const delegateLoadNote: Effect.Effect<
  string | undefined,
  never,
  McpInvocationContext.McpInvocationContext
> = Effect.gen(function* () {
  const caller = yield* loadCaller();
  const projectId = caller.caller?.projectId;
  if (projectId === undefined || (yield* workGrantOf(caller)) !== undefined) return undefined;
  const projects = yield* Effect.serviceOption(ProjectService.ProjectService);
  if (Option.isNone(projects)) return undefined;
  const project = Option.getOrUndefined(yield* projects.value.getById(projectId));
  if (!projectMayMoveWork(project)) return undefined;
  return yield* busyMachineNote(projectHolders(project?.workspaceSettings));
}).pipe(Effect.catchCause(() => Effect.succeed(undefined)));

/** ...and starts its subagents and threads only on the sign-ins that grant allows. */
const guardTargets = (
  targets: ReadonlyArray<
    | { readonly providerInstanceId?: string | undefined; readonly driverKind?: string | undefined }
    | undefined
  >,
) =>
  Effect.gen(function* () {
    const work = yield* workGrantOf(yield* loadCaller());
    if (work === undefined || work.grant.accounts.kind === "all") return;
    for (const target of targets) {
      // Omitted, the child keeps the calling thread's own sign-in, which the grant admitted.
      if (target?.providerInstanceId !== undefined)
        yield* assertAccountInGrant(work, target.providerInstanceId as never);
      else if (target?.driverKind !== undefined)
        return yield* new OrchestratorMcpFailure({
          code: "account_not_allowed",
          message: `This machine limits which sign-ins ${work.coordinatorLabel}'s work may use. Name the sign-in with target.providerInstanceId.`,
        });
    }
  });

/** Auto model routing stays off for work under a grant that names its sign-ins. */
const routingOptions = Effect.gen(function* () {
  const work = yield* workGrantOf(yield* loadCaller());
  return { autoRouting: work === undefined || work.grant.accounts.kind === "all" };
});

/** A thread list's project must be one the grant covers and not another project's personal assistant. */
const guardProject = (projectId: string) =>
  Effect.gen(function* () {
    const caller = yield* loadCaller();
    yield* assertPersonalAssistantProjectAccess(caller, projectId as ProjectId);
    const work = yield* workGrantOf(caller);
    if (work === undefined) return;
    const projects = yield* ProjectService.ProjectService;
    const project = yield* projects.getById(projectId as never).pipe(
      Effect.map(Option.getOrUndefined),
      Effect.orElseSucceed(() => undefined),
    );
    if (project === undefined)
      return yield* new OrchestratorMcpFailure({
        code: "outside_grant_scope",
        message: `This machine does not let ${work.coordinatorLabel} reach that project.`,
      });
    yield* assertProjectInGrant(work, project);
  });

const handlers = {
  orchestrator_capabilities: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      const [platform, hardware, load] = yield* Effect.all([
        thisMachinePlatform,
        thisMachineHardware,
        thisMachineLoadSample,
      ]);
      // Another machine places simulator, Xcode, and load-aware work by what this one reports here.
      const capabilities = {
        ...(yield* service.capabilities(scope, input)),
        ...(platform === undefined ? {} : { platform }),
        hardware,
        ...(load === undefined ? {} : { load }),
      };
      // Another machine judging this one as a limit handoff target needs to know which sign-ins its grant allows.
      const work = yield* workGrantOf(yield* loadCaller());
      if (work === undefined) return capabilities;
      return {
        ...capabilities,
        // A coordinator says up front when this machine refuses clones and other projects.
        grantProjects: work.grant.projects.kind,
        providers: capabilities.providers.map((provider) => ({
          ...provider,
          allowedByGrant: accountInGrant(work.grant.accounts, provider.providerInstanceId),
        })),
      };
    }),
  ),
  delegate_task: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      yield* assertLocalDelegation(input);
      yield* guardTargets([input.target]);
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      const result = yield* service.delegateTask(
        scope,
        withoutMachine(input),
        yield* routingOptions,
      );
      // The child always runs here: say when here is busy and where is free.
      // A refused start (SpecWeave setup needed) started nothing to place.
      if (isSpecweaveNeeded(result)) return result;
      const loadNote = yield* delegateLoadNote;
      const noted: typeof result = loadNote === undefined ? result : { ...result, loadNote };
      return noted;
    }),
  ),
  advisor: McpToolAccess.consults((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      return yield* service.consultAdvisor(scope, input);
    }),
  ),
  task_status: McpToolAccess.actsAsCaller(({ taskId }) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      return yield* service.taskStatus(scope, taskId);
    }),
  ),
  task_cancel: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      return yield* service.cancelTask(scope, input);
    }),
  ),
  schedule_task: McpToolAccess.startsThreads(
    // A scheduled task runs with the caller's own modes.
    () => ({}),
    (input) =>
      Effect.gen(function* () {
        // A routine's runs are conversation-classified threads (1687 AC-05).
        const { caller } = yield* loadCaller();
        yield* refuseNarrowWorkerThreadControl(caller);
        // A routine's check runs on this machine's shell, and a pinned model
        // could move the runs off the enforcing provider (1687 AC-05).
        yield* refuseNarrowProjectRoutineCheck(caller?.projectId, input.check !== undefined);
        yield* refuseNarrowConversationProviderPick(
          caller?.projectId,
          input.modelSelection !== undefined,
        );
        const scope = yield* McpInvocationContext.McpInvocationContext;
        const service = yield* OrchestratorMcpService.OrchestratorMcpService;
        return yield* service.scheduleTask(scope, input);
      }),
  ),
  list_scheduled_tasks: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      return yield* service.listScheduledTasks(scope, input);
    }),
  ),
  update_scheduled_task: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      // A routine's runs are conversation-classified threads (1687 AC-05).
      const { caller } = yield* loadCaller();
      yield* refuseNarrowWorkerThreadControl(caller);
      // Clearing check or modelSelection (null) narrows; setting one does not.
      yield* refuseNarrowProjectRoutineCheck(caller?.projectId, input.check != null);
      yield* refuseNarrowConversationProviderPick(caller?.projectId, input.modelSelection != null);
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      return yield* service.updateScheduledTask(scope, input);
    }),
  ),
  delete_scheduled_task: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      // A routine's runs are conversation-classified threads (1687 AC-05).
      yield* refuseNarrowWorkerThreadControl((yield* loadCaller()).caller);
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      return yield* service.deleteScheduledTask(scope, input);
    }),
  ),
  request_secret: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      return yield* service.requestSecret(scope, input);
    }),
  ),
  request_access: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      return yield* requestAccess(scope, input);
    }),
  ),
  ask_user: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      return yield* service.askUser(scope, input);
    }),
  ),
  create_threads: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      // A narrow-mode worker starts no conversation-classified threads (1687 AC-05).
      const { caller } = yield* loadCaller();
      yield* refuseNarrowWorkerThreadControl(caller);
      // The threads land in the caller's project as conversations: a named
      // target could put one on a provider that does not enforce the narrow
      // mode (1687 AC-05). Omitted, they keep the project's own model.
      yield* refuseNarrowConversationProviderPick(
        caller?.projectId,
        input.threads.some((thread) => thread.target !== undefined),
      );
      // taskClass and taskLane steer the same resolution without naming a provider.
      yield* refuseNarrowConversationRouting(
        caller?.projectId,
        input.threads.some(
          (thread) => thread.taskClass !== undefined || thread.taskLane !== undefined,
        ),
      );
      yield* guardTargets(input.threads.map((thread) => thread.target));
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      return yield* service.createThreads(scope, input, yield* routingOptions);
    }),
  ),
  studio_thread_list: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const workers = yield* RemoteWorkers.RemoteWorkers;
      const target = yield* workers.resolveMachine(input.machine);
      if (target.kind === "remote") return yield* listRemote(target.machine, withoutMachine(input));
      if (input.projectId !== undefined) yield* guardProject(input.projectId);
      const listed = yield* listFederatedProjectThreads(input);
      yield* guardProject(listed.projectId);
      return listed;
    }),
  ),
  // Reading a child's finished result also acknowledges its delivery to the
  // reader's own thread. That is bookkeeping on the caller's own subagent, not
  // a change to anything it reads, so this stays a read.
  studio_thread_read: McpToolAccess.reads((input) =>
    routeThread(
      input,
      (local) =>
        Effect.gen(function* () {
          yield* guardThread(local.threadId);
          const scope = yield* McpInvocationContext.McpInvocationContext;
          const service = yield* OrchestratorMcpService.OrchestratorMcpService;
          return yield* service.readThread(scope, local);
        }),
      readRemote,
    ),
  ),
  studio_thread_update: McpToolAccess.writesThreads(
    (input) => [input.threadId === undefined ? undefined : localThreadIdOf(input.threadId)],
    (input) =>
      Effect.gen(function* () {
        // A narrow-mode worker retitles no thread but its own (1687 AC-05).
        const { caller } = yield* loadCaller();
        if (caller !== undefined && input.threadId !== undefined && input.threadId !== caller.id)
          yield* refuseNarrowWorkerThreadControl(caller);
        if (input.threadId !== undefined) yield* guardThread(input.threadId, "write");
        const scope = yield* McpInvocationContext.McpInvocationContext;
        const service = yield* ThreadMetadataMcpService.ThreadMetadataMcpService;
        return yield* service.update(scope, input);
      }),
  ),
  studio_thread_send: McpToolAccess.writesThreads(
    (input) => [localThreadIdOf(input.threadId)],
    (input) =>
      Effect.gen(function* () {
        // A narrow-mode worker steers no other thread, local or remote (1687 AC-05).
        yield* refuseNarrowWorkerThreadControl((yield* loadCaller()).caller);
        return yield* routeThread(
          input,
          (local) =>
            Effect.gen(function* () {
              yield* guardThread(local.threadId, "send");
              const scope = yield* McpInvocationContext.McpInvocationContext;
              const service = yield* OrchestratorMcpService.OrchestratorMcpService;
              return yield* service.sendToThread(scope, local);
            }),
          // The other machine cannot read this thread, so it receives the user's words.
          (machine, remote) =>
            Effect.gen(function* () {
              yield* refusePrivateCallerRemote(yield* loadCaller());
              if (remote.forwardMessageId === undefined) {
                const squashed = findSquashedText(remote.message ?? "");
                if (squashed !== null)
                  return yield* Effect.fail(
                    new OrchestratorMcpFailure({
                      code: "invalid_request",
                      message: squashedTextMessage(squashed),
                    }),
                  );
                return yield* sendRemote(machine, remote);
              }
              if (remote.message !== undefined)
                return yield* Effect.fail(
                  new OrchestratorMcpFailure({
                    code: "invalid_request",
                    message: "Pass either message or forwardMessageId to studio_thread_send.",
                  }),
                );
              const scope = yield* McpInvocationContext.McpInvocationContext;
              const service = yield* OrchestratorMcpService.OrchestratorMcpService;
              const { forwardMessageId, ...rest } = remote;
              return yield* sendRemote(machine, {
                ...rest,
                message: yield* service.forwardedMessageText(scope, forwardMessageId),
                clientRequestId:
                  rest.clientRequestId ??
                  `forward:${forwardMessageId}:${rest.threadId}`.slice(0, 256),
              });
            }),
        );
      }),
  ),
  // A wait runs up to an hour, so a client whose sign-in is revoked meanwhile stops waiting.
  studio_thread_wait: McpToolAccess.reads((input) =>
    untilClientSessionEnds(
      routeThread(
        input,
        (local) =>
          Effect.gen(function* () {
            yield* guardThread(local.threadId);
            const scope = yield* McpInvocationContext.McpInvocationContext;
            const service = yield* OrchestratorMcpService.OrchestratorMcpService;
            return yield* service.waitForThread(scope, local);
          }),
        waitRemote,
      ),
    ),
  ),
  // Each thread goes through the same routed wait and read as the single-thread tools.
  studio_threads_wait: McpToolAccess.reads((input) =>
    untilClientSessionEnds(
      waitThreads(input, {
        wait: (ref, timeoutMs) =>
          routeThread(
            { threadId: ThreadId.make(ref), timeoutMs },
            (local) =>
              Effect.gen(function* () {
                yield* guardThread(local.threadId);
                const scope = yield* McpInvocationContext.McpInvocationContext;
                const service = yield* OrchestratorMcpService.OrchestratorMcpService;
                return yield* service.waitForThread(scope, local);
              }),
            waitRemote,
          ),
        read: (ref, page) =>
          routeThread(
            { threadId: ThreadId.make(ref), ...page, acknowledgeResult: false },
            (local) =>
              Effect.gen(function* () {
                yield* guardThread(local.threadId);
                const scope = yield* McpInvocationContext.McpInvocationContext;
                const service = yield* OrchestratorMcpService.OrchestratorMcpService;
                return yield* service.readThread(scope, local);
              }),
            readRemote,
          ),
      }),
    ),
  ),
  studio_thread_interrupt: McpToolAccess.writesThreads(
    (input) => [localThreadIdOf(input.threadId)],
    (input) =>
      Effect.gen(function* () {
        // A narrow-mode worker stops no thread but its own (1687 AC-05).
        const { caller } = yield* loadCaller();
        if (caller !== undefined && localThreadIdOf(input.threadId) !== caller.id)
          yield* refuseNarrowWorkerThreadControl(caller);
        return yield* routeThread(
          input,
          (local) =>
            Effect.gen(function* () {
              yield* guardThread(local.threadId, "write");
              const scope = yield* McpInvocationContext.McpInvocationContext;
              const service = yield* OrchestratorMcpService.OrchestratorMcpService;
              return yield* service.interruptThread(scope, local);
            }),
          interruptRemote,
        );
      }),
  ),
  studio_threads_stop_all: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      // Stopping other threads is thread control (1687 AC-05).
      yield* refuseNarrowWorkerThreadControl((yield* loadCaller()).caller);
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      return yield* service.stopAllThreads(scope, input);
    }),
  ),
  studio_threads_continue_all: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      // Continuing other threads is thread control (1687 AC-05).
      yield* refuseNarrowWorkerThreadControl((yield* loadCaller()).caller);
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      return yield* service.continueAllThreads(scope, input);
    }),
  ),
  studio_thread_migrate: McpToolAccess.writesThreads(
    (input) => (input.threadIds ?? []).map(localThreadIdOf),
    migrateThreads,
  ),
  studio_handoff_ready_list: McpToolAccess.readsAsCaller(listHandoffReady),
  studio_thread_continue_here: McpToolAccess.writes(continueHere),
} satisfies McpToolAccess.Handlers<typeof OrchestratorToolkit.tools>;

export const layer = McpToolAccess.toLayer(OrchestratorToolkit, handlers);
