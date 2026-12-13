import {
  OrchestratorMcpFailure,
  type Project,
  projectAssistantAccess,
  type ProjectId,
} from "@specweave-studio/contracts";
import { isPersonalAssistantProject } from "@specweave-studio/shared/personalAssistant";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as ProjectService from "./ProjectService.ts";
import {
  narrowWorkerToolsRefused,
  projectKeepsConversationsNarrow,
  threadIsConversation,
} from "./assistantNarrowMode.ts";

/**
 * The per-project switch "Persi can read and send work here" (1687). Off, the
 * personal assistant neither lists the project, reads its threads, routines or
 * pull requests, nor routes to it. The person sets it in that project's
 * settings; a project they marked shared or work starts off.
 */
type AccessProject = Pick<Project, "workspaceSettings">;

export const assistantMayReach = (project: AccessProject): boolean =>
  projectAssistantAccess(project.workspaceSettings);

/** Never names the project: a switched-off project is not shown to the assistant at all. */
const ASSISTANT_ACCESS_OFF_MESSAGE =
  'That project is switched off for the personal assistant: the user turned off "Persi can read and send work here" in its settings, or marked it a shared or work project. Only they can turn it on; tell them, and do not read it or start its work another way.';

export const ASSISTANT_OTHER_PROJECT_MESSAGE =
  "The personal assistant cannot change another project's settings, name or model rules. Route the user's request to that project with studio_project_route, or tell the user to change it in that project's settings.";

/**
 * Refuses when a personal assistant's thread reaches for a project that is
 * switched off for it. Any other caller passes. Fails closed: when the
 * caller's project cannot be read, a switched-off project stays closed.
 */
export const assertAssistantMayRead = Effect.fn("project.assertAssistantMayRead")(function* (
  callerProjectId: ProjectId | undefined,
  target: (AccessProject & Pick<Project, "id">) | undefined,
) {
  if (callerProjectId === undefined || target === undefined) return;
  if (callerProjectId === target.id || assistantMayReach(target)) return;
  const projects = yield* Effect.serviceOption(ProjectService.ProjectService);
  const caller = Option.isNone(projects)
    ? null
    : yield* projects.value.getById(callerProjectId).pipe(
        Effect.map(Option.getOrUndefined),
        Effect.orElseSucceed(() => null),
      );
  if (caller === null || (caller !== undefined && isPersonalAssistantProject(caller)))
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message: ASSISTANT_ACCESS_OFF_MESSAGE,
    });
});

const readProject = (projectId: ProjectId) =>
  Effect.serviceOption(ProjectService.ProjectService).pipe(
    Effect.flatMap((projects) =>
      Option.isNone(projects)
        ? Effect.succeed(null)
        : projects.value.getById(projectId).pipe(
            Effect.map(Option.getOrUndefined),
            Effect.orElseSucceed(() => null),
          ),
    ),
  );

/**
 * `assertAssistantMayRead` for a project known only by id. Fails closed: when
 * the target cannot be read, an assistant caller is refused all the same.
 */
export const assertAssistantMayReadId = Effect.fn("project.assertAssistantMayReadId")(function* (
  callerProjectId: ProjectId | undefined,
  projectId: ProjectId | undefined,
) {
  if (callerProjectId === undefined || projectId === undefined || callerProjectId === projectId)
    return;
  const target = yield* readProject(projectId);
  if (target != null) return yield* assertAssistantMayRead(callerProjectId, target);
  const caller = yield* readProject(callerProjectId);
  if (caller === null || isPersonalAssistantProject(caller))
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message: ASSISTANT_ACCESS_OFF_MESSAGE,
    });
});

/**
 * Message a Percy worker gets instead of the Google, Slack and connection tools
 * while the narrow mode is on: the conversation holds the personal data.
 */
export const NARROW_WORKER_TOOLS_MESSAGE =
  "This worker runs for the personal assistant, whose narrow mode keeps Google, Slack and project connections in the conversation. Finish the file or repository work and report; the assistant reads mail, calendar, Drive and Slack itself.";

/**
 * Refuses the Google, Slack and connection tools to a `delegate_task` worker of a
 * personal project whose narrow mode is on (1687 AC-05). Fails closed: a
 * worker whose project cannot be read is refused all the same.
 */
export const refuseNarrowWorkerTools = Effect.fn("project.refuseNarrowWorkerTools")(function* (
  thread:
    | (Parameters<typeof threadIsConversation>[0] & { readonly projectId: ProjectId })
    | undefined,
) {
  yield* refuseNarrowWorker(thread, NARROW_WORKER_TOOLS_MESSAGE);
});

/**
 * Message a Percy worker gets instead of the thread-starting and
 * thread-steering tools: a fork, launch or send would make or drive a
 * conversation thread that holds the tools the narrow mode keeps from
 * workers.
 */
export const NARROW_WORKER_THREADS_MESSAGE =
  "This worker runs for the personal assistant, whose narrow mode keeps workers out of other threads: a forked, launched or messaged thread would hold the conversation's tools. Finish the work and report to the conversation.";

/**
 * Refuses the thread-starting and thread-steering tools (fork, launch,
 * create_threads, send, and writes to another thread) to a narrow-mode
 * worker, closing the escape where a worker spawns or drives a
 * conversation-classified thread to regain the refused tools. Same
 * fail-closed read as `refuseNarrowWorkerTools`.
 */
export const refuseNarrowWorkerThreadControl = Effect.fn("project.refuseNarrowWorkerThreadControl")(
  function* (
    thread:
      | (Parameters<typeof threadIsConversation>[0] & { readonly projectId: ProjectId })
      | undefined,
  ) {
    yield* refuseNarrowWorker(thread, NARROW_WORKER_THREADS_MESSAGE);
  },
);

const refuseNarrowWorker = Effect.fn("project.refuseNarrowWorker")(function* (
  thread:
    | (Parameters<typeof threadIsConversation>[0] & { readonly projectId: ProjectId })
    | undefined,
  message: string,
) {
  if (thread === undefined || threadIsConversation(thread)) return;
  const project = yield* readProject(thread.projectId);
  // A failed read (null) refuses; a deleted project (undefined) has no settings to honour.
  if (project === null || (project !== undefined && narrowWorkerToolsRefused({ project, thread })))
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message,
    });
});

/**
 * Refuses a personal assistant's thread that changes another project. Its
 * route trusts project titles and settings as the person's (1687), so the
 * assistant, which reads mail and pages, must not be able to rewrite them.
 * Fails closed when the caller's project cannot be read.
 */
export const refuseAssistantChangingOtherProject = Effect.fn(
  "project.refuseAssistantChangingOtherProject",
)(function* (callerProjectId: ProjectId | undefined, projectId: ProjectId) {
  if (callerProjectId === undefined || callerProjectId === projectId) return;
  const caller = yield* readProject(callerProjectId);
  if (caller === null || (caller !== undefined && isPersonalAssistantProject(caller)))
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message: ASSISTANT_OTHER_PROJECT_MESSAGE,
    });
});

/**
 * Server-side escapes from the narrow mode's no-shell, own-folder promise
 * (1687 AC-05): a routine's check command runs on this machine's shell, an
 * agent's provider pick would move a conversation onto a provider that does
 * not enforce the mode, and creating or cloning a project writes outside the
 * assistant's folder. Each is refused for every thread of a personal project
 * whose narrow mode is on, failing closed when the project cannot be read.
 */
export const NARROW_CONVERSATION_CHECK_MESSAGE =
  "This personal assistant runs without a shell, and a routine's check command runs on this machine's shell. Schedule the routine without check, or route the watch to a project with studio_project_route.";

export const NARROW_CONVERSATION_PROVIDER_MESSAGE =
  "This personal assistant's narrow mode holds only on providers that enforce it, so an agent may not pick or change the provider of its conversations. Leave the model choice out; the user picks a provider in the thread's model picker.";

export const NARROW_CONVERSATION_PROJECT_WRITE_MESSAGE =
  "This personal assistant writes files only inside its own folder, and creating or cloning a project writes elsewhere. Ask the user to create it, or route the request to a project with studio_project_route.";

export const NARROW_PROJECT_SCRIPTS_MESSAGE =
  "This personal assistant runs without a shell, and a project's setup scripts run on this machine's shell when a thread is prepared. Its scripts are the user's to change in project settings.";

export const NARROW_CONVERSATION_ROUTING_MESSAGE =
  "This personal assistant's narrow mode holds only on providers that enforce it, so an agent may not steer which provider or model its conversations run on - not with taskClass, taskLane or tier, and not by recording model preferences or saving model defaults. Leave those out; the user picks providers and models in settings.";

export const NARROW_CONVERSATION_TRANSFER_MESSAGE =
  "A Persi conversation can fetch a file into the transfer inbox. Use direction get and omit destinationPath. Its delegated workers cannot transfer files.";

export const NARROW_WORKER_FORK_MESSAGE =
  "This personal assistant's narrow mode keeps shell work in delegate_task workers, and a fork of a worker would be a conversation on the worker's provider, holding its shell and the conversation's tools together. Fork a conversation, or let the worker finish and report.";

export const NARROW_PROJECT_WORKTREE_MESSAGE =
  "This personal assistant runs without a shell and writes files only inside its own folder. A worktree handoff, a repository checkout or a thread-environment change would run setup on this machine's shell or move the thread's folder; the user changes worktrees in project settings.";

const refuseNarrowProject = Effect.fn("project.refuseNarrowProject")(function* (
  projectId: ProjectId | undefined,
  message: string,
) {
  if (projectId === undefined) return;
  const project = yield* readProject(projectId);
  // A failed read (null) refuses; a deleted project (undefined) has no settings to honour.
  if (project === null || (project !== undefined && projectKeepsConversationsNarrow(project)))
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message,
    });
});

/** Refuses a routine check command scheduled from a narrow personal project's thread. */
export const refuseNarrowProjectRoutineCheck = (
  projectId: ProjectId | undefined,
  hasCheck: boolean,
) => (hasCheck ? refuseNarrowProject(projectId, NARROW_CONVERSATION_CHECK_MESSAGE) : Effect.void);

/**
 * Refuses an agent picking or changing the provider or model of a
 * conversation-classified thread of a narrow personal project.
 */
export const refuseNarrowConversationProviderPick = (
  projectId: ProjectId | undefined,
  picked: boolean,
) => (picked ? refuseNarrowProject(projectId, NARROW_CONVERSATION_PROVIDER_MESSAGE) : Effect.void);

/** Refuses project creation and cloning from a narrow personal project's thread. */
export const refuseNarrowProjectEnvironmentWrite = (projectId: ProjectId | undefined) =>
  refuseNarrowProject(projectId, NARROW_CONVERSATION_PROJECT_WRITE_MESSAGE);

/**
 * Refuses a scripts write on a narrow personal project: a saved setup script
 * runs on this machine's shell the next time a thread is prepared, whoever
 * saved it, so only the user changes a narrow project's scripts.
 */
export const refuseNarrowProjectScriptsChange = (
  projectId: ProjectId | undefined,
  hasScripts: boolean,
) => (hasScripts ? refuseNarrowProject(projectId, NARROW_PROJECT_SCRIPTS_MESSAGE) : Effect.void);

/**
 * Refuses an agent steering which provider or model a narrow project's
 * conversations resolve to indirectly: routing hints (taskClass, taskLane,
 * tier), recorded model preferences and saved model defaults all move later
 * threads between providers without naming one.
 */
export const refuseNarrowConversationRouting = (
  projectId: ProjectId | undefined,
  steered: boolean,
) => (steered ? refuseNarrowProject(projectId, NARROW_CONVERSATION_ROUTING_MESSAGE) : Effect.void);

/** Permit narrow conversations to receive into the app-managed inbox only. */
export const refuseNarrowProjectFileTransfer = Effect.fn("project.checkFileTransfer")(function* (
  projectId: ProjectId | undefined,
  inboxGetByConversation = false,
) {
  if (projectId === undefined) return;
  const project = yield* readProject(projectId);
  if (project === null || (projectKeepsConversationsNarrow(project) && !inboxGetByConversation))
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message: NARROW_CONVERSATION_TRANSFER_MESSAGE,
    });
});

/**
 * Refuses forking a `delegate_task` worker of a narrow personal project: the
 * fork would be conversation-classified (`threadIsConversation`) on the
 * worker's own provider, so a narrow conversation could mint itself a
 * full-shell conversation holding the personal data tools (1687 AC-05). A
 * fork of a conversation keeps its source's access and stays allowed.
 */
export const refuseNarrowForkOfWorker = Effect.fn("project.refuseNarrowForkOfWorker")(function* (
  source:
    | (Parameters<typeof threadIsConversation>[0] & { readonly projectId: ProjectId })
    | undefined,
) {
  if (source === undefined || threadIsConversation(source)) return;
  yield* refuseNarrowProject(source.projectId, NARROW_WORKER_FORK_MESSAGE);
});

/**
 * Refuses a worktree handoff, repository checkout or thread-environment-mode
 * change on a narrow personal project: each runs setup scripts on this
 * machine's shell or rebinds the thread's folder, the narrow mode's writable
 * root (1687 AC-05).
 */
export const refuseNarrowProjectWorktreeChange = (
  projectId: ProjectId | undefined,
  changed: boolean,
) => (changed ? refuseNarrowProject(projectId, NARROW_PROJECT_WORKTREE_MESSAGE) : Effect.void);
