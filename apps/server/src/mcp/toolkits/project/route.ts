// @effect-diagnostics nodeBuiltinImport:off
import { turnStartedNarrow } from "../../../project/narrowTurns.ts";
import * as NodeCrypto from "node:crypto";
import * as NodePath from "node:path";
import {
  type ChatAttachment,
  ChatAttachmentId,
  CommandId,
  type MessageId,
  OrchestratorMcpFailure,
  type Project,
  type ProjectId,
  type ProjectWorkspaceError,
  projectAssistantAccess,
  type RunId,
  type ThreadId,
} from "@specweave-studio/contracts";
import { routedMessageNote, routedMessageText } from "@specweave-studio/shared/routedMessage";
import { formatStudioThreadLink } from "@specweave-studio/shared/studioThreadLinks";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import {
  parseAttachmentFileExtension,
  PENDING_ATTACHMENT_THREAD_SEGMENT,
  resolveAttachmentPathById,
} from "../../../attachmentStore.ts";
import { resolveAttachmentRelativePath } from "../../../attachmentPaths.ts";
import * as ServerConfig from "../../../config.ts";
import * as ProjectCoordinator from "../../../project/ProjectCoordinatorService.ts";
import * as ManagedProjectFolders from "../../../project/ManagedProjectFolders.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as ProjectActionRequests from "../../../project/ProjectActionRequests.ts";
import { conversationIsNarrow } from "../../../project/assistantNarrowMode.ts";
import { keptFromOtherProjects, repositoryNames } from "../../../project/projectRouting.ts";
import {
  peekProjectRepositories,
  warmProjectRepositories,
} from "../../../project/ProjectRepositoryDiscovery.ts";
import { storedScratchRootMatcher } from "../../../project/scratchProject.ts";
import { heldRepositories } from "../../../project/sharedRepositories.ts";
import * as ProviderRegistry from "../../../provider/ProviderRegistry.ts";
import {
  personTyped,
  projectNamedIn,
  isCleanStudioTool,
  straightThroughRefusal,
  turnItemsAreClean,
} from "../../../project/routeGuards.ts";
import {
  routeApproval,
  routeCardId,
  type RouteCardContent,
  settleRouteCard,
} from "../../../project/routeApproval.ts";
import {
  assistantFolders,
  grantingFolder,
  routeRefusalMessage,
  ROUTE_NOT_ASKED_MESSAGE,
  routeStateRefusal,
  type RouteRefusal,
  userAskedIn,
} from "../../../project/projectRouting.ts";
import { workerFollowUpText } from "../../../project/workerFollowUp.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import { toolCallsSince } from "../../RunToolLog.ts";
import { studioToolName } from "../../studioReadOnlyTools.ts";
import {
  assertTargetWithinLimits,
  type Caller,
  loadCaller,
  unavailable,
} from "../../threadAccess.ts";

const GOAL_PREVIEW_CHARS = 400;
const RECENT_THREADS = 5;

const failure = (code: OrchestratorMcpFailure["code"], message: string) =>
  new OrchestratorMcpFailure({ code, message });

/** The calling thread must be a personal assistant's coordinator. */
const requireAssistant = Effect.fn("mcp.route.requireAssistant")(function* (context: Caller) {
  const caller = context.caller;
  if (caller === undefined)
    return yield* failure(
      "invalid_request",
      "Only a personal assistant's coordinator routes requests between projects.",
    );
  const projects = yield* ProjectService.ProjectService;
  const found = yield* projects.getById(caller.projectId).pipe(Effect.mapError(unavailable));
  const assistant = Option.getOrUndefined(found);
  if (
    assistant === undefined ||
    assistant.workspaceSettings?.kind !== "personal" ||
    assistant.workspaceSettings.coordinatorThreadId !== caller.id
  )
    return yield* failure(
      "capability_denied",
      "Only a personal assistant's coordinator routes requests between projects. A project coordinator starts its own workers with delegate_task.",
    );
  return { caller, assistant };
});

/** Real paths of the assistant's own and approved folders; a missing folder is no evidence. */
const realFolders = Effect.fn("mcp.route.realFolders")(function* (assistant: Project) {
  const fileSystem = yield* FileSystem.FileSystem;
  const entries = yield* Effect.forEach(assistantFolders(assistant), (folder) =>
    fileSystem.realPath(folder).pipe(
      Effect.map((real) => [{ folder, real }]),
      Effect.orElseSucceed(() => []),
    ),
  );
  return entries.flat();
});

/** Null when the folder cannot be resolved: a lexical path could hide a symlink out. */
const realPathOrNull = (path: string) =>
  FileSystem.FileSystem.pipe(
    Effect.flatMap((fileSystem) => fileSystem.realPath(path)),
    Effect.orElseSucceed(() => null),
  );

/** Named as the grant when the reach setting, not a folder, lets a route through. */
export const REACH_GRANT_LABEL = "all my projects";

/**
 * All-projects reach (1687 AC-06): the assistant's reach is "all" and this
 * conversation is verifiably narrow — no shell, writes kept in the assistant's
 * own folder, on a provider that enforces it. From any other conversation the
 * folder rule stands unchanged.
 */
const reachesAllProjects = Effect.fn("mcp.route.reachesAllProjects")(function* (
  assistant: Project,
  caller: NonNullable<Caller["caller"]>,
) {
  if (assistant.workspaceSettings?.reach !== "all") return false;
  const providers = yield* (yield* ProviderRegistry.ProviderRegistry).getProviders;
  const driver = providers.find(
    (provider) => provider.instanceId === caller.providerInstanceId,
  )?.driver;
  // The live setting is not enough: a turn that started before narrow mode
  // was turned on keeps its shell until it ends.
  return (
    conversationIsNarrow({ project: assistant, thread: caller, driver }) &&
    turnStartedNarrow(caller.id, caller.activeRunId)
  );
});

interface Evaluated {
  readonly project: Project;
  readonly refusal: RouteRefusal | null;
  readonly grantedBy: string | null;
}

const evaluate = (
  assistant: Project,
  folders: ReadonlyArray<{ readonly folder: string; readonly real: string }>,
  project: Project,
  allReach: boolean,
) =>
  Effect.gen(function* () {
    // A project with no folder is reached through no folder grant.
    const real =
      project.workspaceRoot === null ? null : yield* realPathOrNull(project.workspaceRoot);
    const grantedBy = real === null ? null : grantingFolder(folders, real);
    // The reach setting covers what a folder grant does not, except another
    // personal assistant's project, which stays its own (1687 AC-06).
    const reached =
      grantedBy !== null || (allReach && project.workspaceSettings?.kind !== "personal");
    const refusal = routeStateRefusal(assistant, project) ?? (reached ? null : "outside_folders");
    return { project, refusal, grantedBy } satisfies Evaluated;
  });

type WarmEntry = Parameters<typeof warmProjectRepositories>[0][number];

/**
 * The repository names a project's folder holds, from what was already read:
 * listing targets never runs Git (1771). A project never read, or read too long
 * ago, is queued to be read in the background, so a later call sees it.
 */
const repositoriesOf = (project: Project, unread: Array<WarmEntry>): ReadonlyArray<string> => {
  if (project.workspaceRoot === null) return [];
  const saved = project.workspaceSettings?.environment.repositories ?? [];
  const known = peekProjectRepositories(project.id, project.workspaceRoot, saved);
  if (known === undefined || known.stale)
    unread.push({ projectId: project.id, workspaceRoot: project.workspaceRoot, saved });
  return repositoryNames(heldRepositories(known?.value ?? null));
};

/** The user message the caller's live turn answers, when the user wrote it. */
const turnMessageId = (threads: Caller["threads"], threadId: ThreadId, activeRunId: RunId | null) =>
  Effect.gen(function* () {
    if (activeRunId === null) return undefined;
    const { runs } = yield* threads
      .getThreadRecords(threadId, ["runs"])
      .pipe(Effect.mapError(unavailable));
    return runs.find((run) => run.id === activeRunId)?.userMessageId;
  });

/**
 * True when the live turn has called nothing that could bring outside text in:
 * mail, a page, a connection, a file, a shell, another thread or a worker's
 * report. Read from the server's own log of this thread's tool calls and from
 * the turn's saved items; when either cannot be read, the turn is not clean.
 */
const turnIsClean = (threads: Caller["threads"], threadId: ThreadId, activeRunId: RunId | null) =>
  Effect.gen(function* () {
    if (activeRunId === null) return false;
    const records = yield* threads.getThreadRecords(threadId, ["runs", "turnItems"], {
      turnItemRunId: activeRunId,
    });
    const run = records.runs.find((candidate) => candidate.id === activeRunId);
    if (run === undefined) return false;
    const since = DateTime.toEpochMillis(run.requestedAt);
    return (
      toolCallsSince(threadId, since).every(isCleanStudioTool) &&
      turnItemsAreClean(
        records.turnItems.filter((item) => item.runId === activeRunId),
        studioToolName,
      )
    );
  }).pipe(Effect.orElseSucceed(() => false));

export const routeTargets = Effect.fn("mcp.route.targets")(function* () {
  const context = yield* loadCaller();
  const { caller, assistant } = yield* requireAssistant(context);
  const projects = yield* ProjectService.ProjectService;
  const turnMessage = yield* turnMessageId(context.threads, caller.id, caller.activeRunId);
  const snapshot = yield* projects.snapshot.pipe(Effect.mapError(unavailable));
  const folders = yield* realFolders(assistant);
  const allReach = yield* reachesAllProjects(assistant, caller);
  const managed = yield* ManagedProjectFolders.ManagedProjectFolders;
  const config = yield* Effect.serviceOption(ServerConfig.ServerConfig);
  const isScratchRoot = Option.isSome(config)
    ? storedScratchRootMatcher(config.value.baseDir)
    : () => false;
  // The chats' Scratch project and another assistant take no routed work and
  // are not named here: a chat's titles and another person's topics stay theirs.
  const hidden = (project: Project) =>
    project.workspaceSettings?.kind === "personal" ||
    (project.workspaceRoot !== null && isScratchRoot(project.workspaceRoot));
  const rows = yield* Effect.forEach(
    snapshot.projects.filter(
      (project) => project.deletedAt === null && project.id !== assistant.id && !hidden(project),
    ),
    (project) => evaluate(assistant, folders, project, allReach),
  );
  // A project switched off for the assistant is not named to it at all,
  // whatever else refuses it; a chat's Scratch folder, a personal assistant and
  // an automated check show no repositories, as in the owner check (1771).
  const namedToAssistant = (project: Project) => projectAssistantAccess(project.workspaceSettings);
  const unread: Array<WarmEntry> = [];
  const repositories = new Map(
    rows
      .filter(
        ({ project }) =>
          namedToAssistant(project) && !keptFromOtherProjects(project, isScratchRoot),
      )
      .map(({ project }) => [project.id, repositoriesOf(project, unread)] as const),
  );
  if (unread.length > 0) warmProjectRepositories(unread);
  const targets = yield* Effect.forEach(
    rows.filter((row) => row.refusal === null),
    ({ project, grantedBy }) =>
      Effect.gen(function* () {
        const settings = project.workspaceSettings;
        const shells = yield* context.threads
          .listProjectThreads({ projectId: project.id, includeSubagents: false })
          .pipe(Effect.orElseSucceed(() => []));
        const coordinatorId = settings?.coordinatorThreadId ?? null;
        const coordinator = shells.find((shell) => shell.id === coordinatorId);
        // Titles and statuses only: who owns what. The project's memory stays its own.
        const recent = shells
          .filter((shell) => shell.id !== coordinatorId && shell.archivedAt === null)
          .toSorted(
            (left, right) =>
              DateTime.toEpochMillis(right.updatedAt) - DateTime.toEpochMillis(left.updatedAt),
          )
          .slice(0, RECENT_THREADS)
          .map((shell) => ({
            title: shell.title,
            status: shell.status,
            threadLink: formatStudioThreadLink(shell.id, shell.title),
          }));
        const goal = (yield* managed.isScratch(project.id)) ? "" : (settings?.goal ?? "");
        return {
          projectId: project.id,
          title: project.title,
          kind: settings?.kind ?? "code",
          // Granted through its folder, or through the reach setting (grantedBy
          // then names the reach, and a folderless project has no root).
          workspaceRoot: project.workspaceRoot ?? grantedBy,
          grantedBy: grantedBy ?? REACH_GRANT_LABEL,
          goal:
            goal.length > GOAL_PREVIEW_CHARS ? `${goal.slice(0, GOAL_PREVIEW_CHARS - 1)}…` : goal,
          repositories: repositories.get(project.id) ?? [],
          coordinatorLink:
            coordinator === undefined
              ? null
              : formatStudioThreadLink(coordinator.id, coordinator.title),
          recentThreads: recent,
        };
      }),
  );
  return {
    assistant: assistant.title,
    turnMessageId: turnMessage ?? null,
    targets,
    unavailable: rows
      .filter((row) => row.refusal !== null && namedToAssistant(row.project))
      .map(({ project, refusal }) => ({
        projectId: project.id,
        title: project.title,
        repositories: repositories.get(project.id) ?? [],
        reason: routeRefusalMessage(refusal!, {
          assistant: assistant.title,
          target: project.title,
        }),
      })),
  };
});

/** One stable identity per (assistant thread, message, target project). */
export function routeKey(input: {
  readonly threadId: string;
  readonly messageId: string;
  readonly projectId: string;
}): string {
  return NodeCrypto.createHash("sha256")
    .update(JSON.stringify([input.threadId, input.messageId, input.projectId]))
    .digest("hex")
    .slice(0, 32);
}

function uuidFrom(key: string, attachmentId: string): string {
  const hash = NodeCrypto.createHash("sha256")
    .update(JSON.stringify([key, attachmentId]))
    .digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-${hash.slice(12, 16)}-${hash.slice(16, 20)}-${hash.slice(20, 32)}`;
}

/**
 * Copies the source message's saved files to pending uploads whose IDs derive
 * from the route, so a retry stages the same IDs and the coordinator send's
 * receipt recognises it. The bytes stay on this host; nothing is re-uploaded.
 */
const restageAttachments = Effect.fn("mcp.route.restageAttachments")(function* (
  key: string,
  attachments: ReadonlyArray<ChatAttachment>,
) {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  return yield* Effect.forEach(
    attachments,
    (attachment) =>
      Effect.gen(function* () {
        const unavailableFile = failure(
          "invalid_request",
          `The file "${attachment.name}" on that message is no longer stored here. Ask the user to attach it again in the target project.`,
        );
        const source = resolveAttachmentPathById({
          attachmentsDir: config.attachmentsDir,
          attachmentId: attachment.id,
        });
        if (source === null) return yield* unavailableFile;
        const extension = parseAttachmentFileExtension(attachment.id);
        const pendingId = `${PENDING_ATTACHMENT_THREAD_SEGMENT}-${uuidFrom(key, attachment.id)}${
          extension === null ? "" : `-${extension}`
        }`;
        const target = resolveAttachmentRelativePath({
          attachmentsDir: config.attachmentsDir,
          relativePath: `${pendingId}${NodePath.extname(source)}`,
        });
        if (target === null) return yield* unavailableFile;
        // Always a fresh copy of the saved upload, never a file already sitting at the
        // derived name: that name is predictable, so it is no proof of what it holds.
        const partial = `${target}.${NodeCrypto.randomUUID()}.part`;
        yield* fileSystem.copyFile(source, partial).pipe(
          Effect.andThen(fileSystem.rename(partial, target)),
          Effect.tapError(() => fileSystem.remove(partial).pipe(Effect.ignore)),
          Effect.mapError(() => unavailableFile),
          Effect.uninterruptible,
        );
        return { ...attachment, id: ChatAttachmentId.make(pendingId) } satisfies ChatAttachment;
      }),
    { concurrency: 1 },
  );
});

const routeFailure = (error: ProjectWorkspaceError, target: string) => {
  switch (error.code) {
    case "paused":
    case "archived":
    case "transferred":
      return failure(
        "invalid_request",
        routeRefusalMessage(error.code, { assistant: "this assistant", target }),
      );
    case "model_required":
    case "unsupported_provider":
      return failure(
        "invalid_request",
        `${target} has no coordinator model that can run on this machine. The user picks one in that project; tell them.`,
      );
    case "attachment_unavailable":
    case "invalid_attachments":
    case "attachment_limit":
      return failure(
        "invalid_request",
        "The message's files could not be passed on. Ask the user to attach them in the target project.",
      );
    case "update_in_progress":
      return failure(
        "orchestration_error",
        "Persi is installing an update. Route the message again once it finishes; it will be delivered once.",
      );
    case "conflict":
      return failure(
        "invalid_request",
        "This message was already routed to that project with different content; it was not sent again.",
      );
    default:
      return unavailable();
  }
};

export const routeToProject = Effect.fn("mcp.route.toProject")(function* (input: {
  readonly projectId: ProjectId;
  readonly forwardMessageId?: MessageId | undefined;
  readonly note?: string | undefined;
  readonly userAsked: string;
}) {
  const context = yield* loadCaller();
  const { caller, assistant } = yield* requireAssistant(context);
  const projects = yield* ProjectService.ProjectService;
  const target = Option.getOrUndefined(
    yield* projects.getById(input.projectId).pipe(Effect.mapError(unavailable)),
  );
  const stateRefusal = routeStateRefusal(assistant, target);
  const names = {
    assistant: assistant.title,
    target:
      target === undefined || stateRefusal === "assistant_off" ? "That project" : target.title,
  };
  if (stateRefusal !== null || target === undefined)
    return yield* failure(
      "invalid_request",
      routeRefusalMessage(stateRefusal ?? "not_found", names),
    );
  const allReach = yield* reachesAllProjects(assistant, caller);
  const evaluated = yield* evaluate(assistant, yield* realFolders(assistant), target, allReach);
  if (evaluated.refusal !== null)
    return yield* failure("invalid_request", routeRefusalMessage(evaluated.refusal, names));

  // Only what the user wrote here is routed as theirs. Omitted: the message
  // that started this turn, the one the assistant is answering.
  const turnMessage = yield* turnMessageId(context.threads, caller.id, caller.activeRunId);
  const forwardMessageId = input.forwardMessageId ?? turnMessage;
  if (forwardMessageId === undefined)
    return yield* failure(
      "invalid_request",
      "This turn did not start from a message the user wrote. Pass forwardMessageId.",
    );
  const { messages } = yield* context.threads
    .getThreadRecords(caller.id, ["messages"], {
      messageIds: turnMessage === undefined ? [forwardMessageId] : [forwardMessageId, turnMessage],
    })
    .pipe(Effect.mapError(unavailable));
  const userWrote = (id: MessageId | undefined) => {
    const found = messages.find((candidate) => candidate.id === id);
    return found !== undefined && found.role === "user" && found.createdBy === "user"
      ? found
      : undefined;
  };
  const message = userWrote(forwardMessageId);
  if (message === undefined)
    return yield* failure(
      "invalid_request",
      `Message ${forwardMessageId} is not a message the user wrote in this conversation.`,
    );
  const words = (workerFollowUpText(message) ?? message.text).trim();
  if (words === "" && message.attachments.length === 0)
    return yield* failure("invalid_request", "That message has nothing to route.");
  const note = routedMessageNote(input.note);
  const key = routeKey({
    threadId: caller.id,
    messageId: forwardMessageId,
    projectId: target.id,
  });
  const card: RouteCardContent = {
    threadId: caller.id,
    routeKey: key,
    projectId: target.id,
    projectTitle: target.title,
    words,
    note,
    attachmentNames: message.attachments.map((attachment) => attachment.name),
  };
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const cardInput = { assistantTitle: assistant.title, forwardMessageId };
  const { runtimeRequests } = yield* context.threads
    .getThreadRecords(caller.id, ["runtimeRequests"])
    .pipe(Effect.mapError(unavailable));
  const approval = routeApproval(routeCardId(card), runtimeRequests);
  // A card that is waiting or was refused answers the call by itself.
  if (approval === "pending" || approval === "declined")
    yield* settleRouteCard(scope, card, cardInput);
  // A person who confirmed this exact project, text and note on the card has asked.
  const confirmed = approval === "approved";
  const reply = userWrote(turnMessage);
  if (!confirmed) {
    // The assistant's chat stays apart from project chats: it posts into one only
    // when the user asked, in the routed message or in the reply that started this
    // turn (a yes to an offer to send it).
    const asked = [
      words,
      ...(reply === undefined ? [] : [workerFollowUpText(reply) ?? reply.text]),
    ];
    if (reply === undefined || !userAskedIn(input.userAsked, asked))
      return yield* failure("invalid_request", ROUTE_NOT_ASKED_MESSAGE);
  }

  const coordinator = yield* ProjectCoordinator.ProjectCoordinatorService;
  const modes = yield* coordinator
    .coordinatorModes(target.id)
    .pipe(Effect.mapError((error) => routeFailure(error, target.title)));
  // Under the all-projects reach the caller's narrow conversation is not the
  // ceiling (1687 AC-08): the user asked or confirmed the card, and the target
  // runs in its own modes. Routed text arrives as a message either way.
  if (!allReach)
    yield* assertTargetWithinLimits(context.limits, modes).pipe(
      Effect.mapError((error) =>
        error.code === "interaction_mode_escalation_denied"
          ? failure(
              "interaction_mode_escalation_denied",
              `${target.title}'s coordinator runs in ${modes.interactionMode} mode, broader than this conversation's ${context.limits.interactionMode}. The user can send it there directly.`,
            )
          : failure(
              "runtime_mode_escalation_denied",
              `${target.title}'s coordinator runs in ${modes.runtimeMode} mode, broader than this conversation's ${context.limits.runtimeMode}. The user can send it there directly.`,
            ),
      ),
    );

  if (!confirmed) {
    // Straight through only for the message the person just typed, when it names
    // this project, nothing is added and the turn read nothing else (1687). The
    // model chose the project, the message and the note; those are not evidence.
    const snapshot = yield* projects.snapshot.pipe(Effect.mapError(unavailable));
    const reason = straightThroughRefusal({
      forwardsTurnMessage: forwardMessageId === turnMessage,
      typed: personTyped(message),
      named: projectNamedIn(words, target, snapshot.projects),
      hasNote: note !== undefined,
      turnIsClean: yield* turnIsClean(context.threads, caller.id, caller.activeRunId),
    });
    // Fails with the card's refusal unless a person already confirmed it.
    if (reason !== null) yield* settleRouteCard(scope, card, cardInput);
  }

  const attachments = yield* restageAttachments(key, message.attachments);
  const result = yield* coordinator
    .route({
      projectId: target.id,
      commandId: CommandId.make(`route:${key}`),
      text: routedMessageText(
        {
          assistantTitle: assistant.title,
          threadId: caller.id,
          messageId: forwardMessageId,
          note,
        },
        words,
      ),
      senderThreadId: caller.id,
      attachments,
    })
    .pipe(Effect.mapError((error) => routeFailure(error, target.title)));
  const shell = yield* context.threads
    .getThreadShell(result.threadId)
    .pipe(Effect.orElseSucceed(() => null));
  const title = shell?.title || `${target.title} coordinator`;
  return {
    projectId: target.id,
    projectTitle: target.title,
    grantedBy: evaluated.grantedBy ?? REACH_GRANT_LABEL,
    coordinatorThreadId: result.threadId,
    coordinatorLink: formatStudioThreadLink(result.threadId, title),
    coordinatorCreated: result.created,
    messageId: result.messageId,
    attachments: attachments.length,
  };
});

/**
 * Offers the all-projects reach (1687 AC-07): shows the person the one
 * confirmation card, in this conversation, that can turn it on. Called when the
 * project that owns a request is outside the approved folders, whether listed
 * unavailable or refused on a route (1771). The card is the person's alone; a
 * declined card is not raised here again.
 */
export const routeReachPropose = Effect.fn("mcp.route.reachPropose")(function* (input: {
  readonly reason: string;
}) {
  const context = yield* loadCaller();
  const { caller, assistant } = yield* requireAssistant(context);
  const settings = assistant.workspaceSettings;
  if (settings?.reach === "all")
    return yield* failure(
      "invalid_request",
      `${assistant.title} already reaches all the user's projects. Call studio_route_targets for what it may route to.`,
    );
  if (settings?.reachCardAnswered === true)
    return yield* failure(
      "invalid_request",
      `The user already answered the all-projects card; do not ask again. Tell the user in one line which project owns the request and that they can approve its folder, or turn on the reach, under ${assistant.title}'s settings > Environment. Do not start its work here or in a topic.`,
    );
  const requests = yield* ProjectActionRequests.ProjectActionRequests;
  const { requestId } = yield* requests
    .request({
      threadId: caller.id,
      projectId: assistant.id,
      action: "assistant_reach",
      reason: input.reason,
    })
    .pipe(Effect.mapError((error) => failure("invalid_request", error.message)));
  return {
    requestId,
    status: "awaiting_user" as const,
    message:
      "The user sees the all-projects card in this conversation. End your turn now; their decision arrives as their answer.",
  };
});
