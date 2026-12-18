import * as NodePath from "@effect/platform-node/NodePath";
import { expect, it, vi } from "vite-plus/test";
import { it as effectIt } from "@effect/vitest";
import {
  CheckpointScopeId,
  GitCommandError,
  MessageId,
  RuntimeRequestId,
  TurnItemId,
  EnvironmentId,
  NodeId,
  ProviderSessionId,
  ProviderThreadId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderSetupError,
  RunAttemptId,
  RunId,
  ScheduledTaskId,
  ThreadId,
  ProjectId,
  ProjectEnvironmentError,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadShell,
  OrchestrationV2DomainEvent,
} from "@specweave-studio/contracts";
import * as Clock from "effect/Clock";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PlatformError from "effect/PlatformError";
import * as Stream from "effect/Stream";
import * as Schema from "effect/Schema";
import * as EffectAcpErrors from "@specweave-studio/effect-acp/errors";

import * as ServerSettings from "../serverSettings.ts";
import * as CheckpointService from "./CheckpointService.ts";
import * as ProviderEventIngestor from "./ProviderEventIngestor.ts";
import type { ProviderAdapterV2TurnInput } from "./ProviderAdapter.ts";
import * as GitWorkflow from "../git/GitWorkflowService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProjectContextDelivery from "../project/ProjectContextDelivery.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { ProviderWorkspaceMissingError } from "../provider/Errors.ts";
import * as ProviderAuthService from "../provider/ProviderAuthService.ts";
import * as ContextHandoffService from "./ContextHandoffService.ts";
import * as EventSink from "./EventSink.ts";
import * as IdAllocator from "./IdAllocator.ts";
import { CodexProviderCapabilitiesV2 } from "./Adapters/CodexAdapterV2.ts";
import * as ServerConfig from "../config.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import {
  ProviderAdapterEventStreamError,
  ProviderAdapterOpenSessionError,
  ProviderAdapterTurnStartError,
} from "./ProviderAdapter.ts";
import * as ProviderSessionManager from "./ProviderSessionManager.ts";
import * as ProviderTurnStart from "./ProviderTurnStartService.ts";
import * as RunExecutionService from "./RunExecutionService.ts";
import * as RuntimePolicy from "./RuntimePolicy.ts";
import { LEGACY_LISTENING_NOTES, spokenTurnNote } from "./spokenTurnNote.ts";
import { withWorkspaceLease } from "../workspace/workspaceLease.ts";

const isDomainEvent = Schema.is(OrchestrationV2DomainEvent);

it("does not commit running state when inherited background routing cannot be read", async () => {
  const threadId = ThreadId.make("thread_provider_turn_start_projection_failure");
  const runId = RunId.make("run_provider_turn_start_projection_failure");
  const attemptId = RunAttemptId.make("attempt_provider_turn_start_projection_failure");
  const rootNodeId = NodeId.make("node_provider_turn_start_projection_failure");
  const providerThreadId = ProviderThreadId.make(
    "provider_thread_provider_turn_start_projection_failure",
  );
  const providerSessionId = ProviderSessionId.make(
    "provider_session_provider_turn_start_projection_failure",
  );
  const messageId = MessageId.make("message_provider_turn_start_projection_failure");
  const checkpointScopeId = CheckpointScopeId.make(
    "checkpoint_scope_provider_turn_start_projection_failure",
  );
  const projection = {
    thread: {
      id: threadId,
      projectId: ProjectId.make("project_provider_turn_start_projection_failure"),
      branch: "feature/restore",
      worktreePath: "/tmp/missing-provider-turn-start-worktree",
    },
    runs: [
      {
        id: runId,
        status: "starting",
        rootNodeId,
        activeAttemptId: attemptId,
        providerThreadId,
        userMessageId: messageId,
        ordinal: 2,
      },
    ],
    nodes: [{ id: rootNodeId, checkpointScopeId }],
    attempts: [{ id: attemptId }],
    providerThreads: [{ id: providerThreadId, providerSessionId }],
    messages: [{ id: messageId, text: "Continue", attachments: [] }],
    checkpointScopes: [{ id: checkpointScopeId }],
    contextHandoffs: [],
    contextTransfers: [],
    turnItems: [],
  } as unknown as OrchestrationV2ThreadProjection;
  let projectionReadCount = 0;
  const writeIfRunCurrent = vi.fn(() =>
    Effect.succeed({ committed: true, storedEvents: [] } as never),
  );
  const startRootRun = vi.fn(() => Effect.void);
  const pruneWorktrees = vi.fn(() => Effect.void);
  const createWorktree = vi.fn(() => Effect.succeed({} as never));
  const layer = ProviderTurnStart.layer.pipe(
    Layer.provide(NodePath.layer),
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(ServerConfig.ServerConfig, {
          baseDir: "/tmp/provider-turn-start-data",
        } as never),
        Layer.mock(ContextHandoffService.ContextHandoffServiceV2)({}),
        Layer.mock(EventSink.EventSinkV2)({ writeIfRunCurrent }),
        IdAllocator.layer,
        Layer.succeed(FileSystem.FileSystem, { exists: () => Effect.succeed(false) } as never),
        Layer.mock(GitWorkflow.GitWorkflowService)({ pruneWorktrees, createWorktree }),
        Layer.mock(ProjectService.ProjectService)({
          getById: () =>
            Effect.succeed(
              Option.some({ workspaceRoot: "/tmp/provider-turn-start-project" } as never),
            ),
        }),
        Layer.mock(ProjectionStore.ProjectionStoreV2)({
          getThreadShell: () => Effect.succeed(null),
          getTurnStartContext: () => {
            projectionReadCount += 1;
            return Effect.succeed({
              ...projection,
              hasConversation: projection.messages.some(
                (m) =>
                  m.role === "user" &&
                  (m.text.trim().toLowerCase() !== "/compact" || m.attachments.length > 0),
              ),
            });
          },
          getRuntimeRecoveryProjection: () => {
            projectionReadCount += 1;
            return Effect.fail(
              new ProjectionStore.ProjectionStoreReadError({
                threadId,
                cause: "simulated inherited-background projection failure",
              }),
            );
          },
        }),
        Layer.mock(ProviderSessionManager.ProviderSessionManagerV2)({}),
        Layer.mock(ProviderAuthService.ProviderAuthService)({
          tryHandlePromptCommand: () => Effect.succeed(false),
        }),
        Layer.mock(RunExecutionService.RunExecutionServiceV2)({ startRootRun }),
        Layer.mock(RuntimePolicy.RuntimePolicyV2)({}),
      ),
    ),
  );

  await Effect.gen(function* () {
    const error = yield* (yield* ProviderTurnStart.ProviderTurnStartServiceV2)
      .start({ threadId, runId })
      .pipe(Effect.flip);

    expect(error._tag).toBe("ProviderTurnStartError");
    expect(projectionReadCount).toBe(2);
    expect(pruneWorktrees).toHaveBeenCalledWith({ cwd: "/tmp/provider-turn-start-project" });
    expect(createWorktree).toHaveBeenCalledWith({
      cwd: "/tmp/provider-turn-start-project",
      refName: "feature/restore",
      path: "/tmp/missing-provider-turn-start-worktree",
    });
    expect(writeIfRunCurrent).not.toHaveBeenCalled();
    expect(startRootRun).not.toHaveBeenCalled();
  }).pipe(Effect.provide(layer), Effect.runPromise);
});

function deletedBranchHarness(
  worktreePath: string,
  options: {
    /** Extra FileSystem methods; `exists` defaults to false for every path. */
    readonly fileSystem?: Record<string, unknown>;
    /** Repositories that have the branch; every other one reports invalid_reference. */
    readonly branchIn?: ReadonlyArray<string>;
    /** Git's refusal in every repository instead of invalid_reference. */
    readonly createFailure?: GitCommandError;
  } = {},
) {
  const threadId = ThreadId.make("thread_provider_turn_start_branch_missing");
  const runId = RunId.make("run_provider_turn_start_branch_missing");
  const attemptId = RunAttemptId.make("attempt_provider_turn_start_branch_missing");
  const rootNodeId = NodeId.make("node_provider_turn_start_branch_missing");
  const providerThreadId = ProviderThreadId.make("provider_thread_branch_missing");
  const providerSessionId = ProviderSessionId.make("provider_session_branch_missing");
  const messageId = MessageId.make("message_provider_turn_start_branch_missing");
  const checkpointScopeId = CheckpointScopeId.make("checkpoint_scope_branch_missing");
  const projection = {
    thread: {
      id: threadId,
      projectId: ProjectId.make("project_provider_turn_start_branch_missing"),
      branch: "ops/nr-repair-20261019",
      worktreePath,
    },
    runs: [
      {
        id: runId,
        status: "starting",
        rootNodeId,
        activeAttemptId: attemptId,
        providerThreadId,
        userMessageId: messageId,
        ordinal: 9,
      },
    ],
    nodes: [{ id: rootNodeId, checkpointScopeId }],
    attempts: [{ id: attemptId }],
    providerThreads: [{ id: providerThreadId, providerSessionId, nativeThreadRef: null }],
    messages: [{ id: messageId, role: "user", text: "complete the job!", attachments: [] }],
    checkpointScopes: [{ id: checkpointScopeId }],
    contextHandoffs: [],
    contextTransfers: [],
    turnItems: [],
  } as unknown as OrchestrationV2ThreadProjection;
  const writeIfRunCurrent = vi.fn((_input: { readonly events: ReadonlyArray<unknown> }) =>
    Effect.succeed({ committed: true, storedEvents: [] } as never),
  );
  const startRootRun = vi.fn(() => Effect.void);
  const open = vi.fn(() => Effect.die("a provider session must not open"));
  const createWorktree = vi.fn((input: { readonly cwd: string }) =>
    options.branchIn?.includes(input.cwd)
      ? Effect.succeed({} as never)
      : Effect.fail(
          options.createFailure ??
            new GitCommandError({
              operation: "GitVcsDriver.createWorktree",
              command: "git",
              cwd: input.cwd,
              reason: "invalid_reference",
              detail: "git worktree add failed: fatal: invalid reference: ops/nr-repair-20261019",
            }),
        ),
  );
  const pruneWorktrees = vi.fn((_input: { readonly cwd: string }) => Effect.void);
  const layer = ProviderTurnStart.layer.pipe(
    // The fixture paths are POSIX; Windows path rules would rewrite them.
    Layer.provide(NodePath.layerPosix),
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(ServerConfig.ServerConfig, {
          baseDir: "/tmp/provider-turn-start-data",
        } as never),
        Layer.mock(ContextHandoffService.ContextHandoffServiceV2)({}),
        Layer.mock(EventSink.EventSinkV2)({ writeIfRunCurrent }),
        IdAllocator.layer,
        Layer.succeed(FileSystem.FileSystem, {
          exists: () => Effect.succeed(false),
          ...options.fileSystem,
        } as never),
        Layer.mock(GitWorkflow.GitWorkflowService)({ pruneWorktrees, createWorktree }),
        Layer.mock(ProjectService.ProjectService)({
          getById: () =>
            Effect.succeed(
              Option.some({ workspaceRoot: "/tmp/provider-turn-start-project" } as never),
            ),
        }),
        Layer.mock(ProjectionStore.ProjectionStoreV2)({
          getThreadShell: () => Effect.succeed(null),
          getTurnStartContext: () => Effect.succeed({ ...projection, hasConversation: true }),
          getRuntimeRecoveryProjection: () =>
            Effect.fail(
              new ProjectionStore.ProjectionStoreReadError({
                threadId,
                cause: "the start continued past the worktree check",
              }),
            ),
        }),
        Layer.mock(ProviderSessionManager.ProviderSessionManagerV2)({ open }),
        Layer.mock(ProviderAuthService.ProviderAuthService)({
          tryHandlePromptCommand: () => Effect.succeed(false),
        }),
        Layer.mock(RunExecutionService.RunExecutionServiceV2)({ startRootRun }),
        Layer.mock(RuntimePolicy.RuntimePolicyV2)({}),
      ),
    ),
  );

  const start = ProviderTurnStart.ProviderTurnStartServiceV2.pipe(
    // willRetry: a settled start does not fail, because a retry cannot succeed.
    Effect.flatMap((service) => service.start({ threadId, runId, willRetry: true })),
    Effect.provide(layer),
  );
  return { start, createWorktree, pruneWorktrees, open, startRootRun, writeIfRunCurrent };
}

const notFound = (method: string, target: string) =>
  PlatformError.systemError({
    _tag: "NotFound",
    module: "FileSystem",
    method,
    pathOrDescriptor: target,
  });

/** Folders next to the missing one: `<worktrees>/studio/other` belongs to /tmp/repos/studio. */
const siblingCheckoutFileSystem = {
  exists: (target: string) => Effect.succeed(target === "/tmp/repos/studio/.git"),
  readDirectory: (directory: string) =>
    Effect.succeed(directory === "/tmp/worktrees/studio" ? ["other"] : []),
  stat: (target: string) =>
    target === "/tmp/worktrees/studio/other/.git"
      ? Effect.succeed({ type: "File" })
      : Effect.fail(notFound("stat", target)),
  readFileString: (target: string) =>
    target === "/tmp/worktrees/studio/other/.git"
      ? Effect.succeed("gitdir: /tmp/repos/studio/.git/worktrees/other\n")
      : Effect.fail(notFound("readFileString", target)),
};

it("recreates a folder that belongs to the repository of the checkouts next to it", async () => {
  const worktreePath = "/tmp/worktrees/studio/ops-nr-repair-20261019";
  const { start, createWorktree, pruneWorktrees, writeIfRunCurrent } = deletedBranchHarness(
    worktreePath,
    { fileSystem: siblingCheckoutFileSystem, branchIn: ["/tmp/repos/studio"] },
  );
  // The harness fails the start right after the worktree step, before a session opens.
  const error = await Effect.runPromise(Effect.flip(start));

  expect(error._tag).toBe("ProviderTurnStartError");
  expect(pruneWorktrees).toHaveBeenCalledWith({ cwd: "/tmp/repos/studio" });
  expect(createWorktree).toHaveBeenCalledTimes(1);
  expect(createWorktree).toHaveBeenCalledWith({
    cwd: "/tmp/repos/studio",
    refName: "ops/nr-repair-20261019",
    path: worktreePath,
  });
  expect(writeIfRunCurrent).not.toHaveBeenCalled();
});

it("checks and restores the folder only after a cleanup removal holding its lease ends", async () => {
  // The folder sits behind a symlinked parent; the sweep leases the real path.
  const worktreePath = "/tmp/linked/ops-nr-repair-20261019";
  const exists = vi.fn((target: string) => Effect.succeed(target === "/tmp/linked"));
  const { start, createWorktree, pruneWorktrees } = deletedBranchHarness(worktreePath, {
    fileSystem: {
      exists,
      realPath: (target: string) => Effect.succeed(target === "/tmp/linked" ? "/tmp/real" : target),
      readDirectory: () => Effect.succeed([]),
    },
    branchIn: ["/tmp/provider-turn-start-project"],
  });
  await Effect.gen(function* () {
    const acquired = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    const removal = yield* withWorkspaceLease(
      "/tmp/real/ops-nr-repair-20261019",
      Deferred.succeed(acquired, undefined).pipe(Effect.andThen(Deferred.await(release))),
    ).pipe(Effect.forkChild);
    yield* Deferred.await(acquired);
    const turn = yield* start.pipe(Effect.exit, Effect.forkChild);
    for (let index = 0; index < 50; index++) yield* Effect.yieldNow;
    // Reading the real path to pick the lease may touch the folder; restoring may not.
    expect(pruneWorktrees).not.toHaveBeenCalled();
    expect(createWorktree).not.toHaveBeenCalled();
    yield* Deferred.succeed(release, undefined);
    yield* Fiber.join(removal);
    yield* Fiber.join(turn);
    expect(exists).toHaveBeenCalledWith(worktreePath);
    expect(createWorktree).toHaveBeenCalledWith({
      cwd: "/tmp/provider-turn-start-project",
      refName: "ops/nr-repair-20261019",
      path: worktreePath,
    });
  }).pipe(Effect.runPromise);
});

it("tries the next repository when the project repository lacks the branch", async () => {
  const worktreePath = "/tmp/worktrees/x/ops-nr-repair-20261019";
  // The project's sibling named like the folder's parent: /tmp/x.
  const { start, createWorktree, writeIfRunCurrent } = deletedBranchHarness(worktreePath, {
    fileSystem: { exists: (target: string) => Effect.succeed(target === "/tmp/x") },
    branchIn: ["/tmp/x"],
  });
  const error = await Effect.runPromise(Effect.flip(start));

  expect(error._tag).toBe("ProviderTurnStartError");
  expect(createWorktree.mock.calls.map(([input]) => input.cwd)).toEqual([
    "/tmp/provider-turn-start-project",
    "/tmp/x",
  ]);
  expect(writeIfRunCurrent).not.toHaveBeenCalled();
});

it("settles a deleted branch in the sibling repository that owns the folder", async () => {
  const worktreePath = "/tmp/worktrees/studio/ops-nr-repair-20261019";
  const { start, createWorktree, open, writeIfRunCurrent } = deletedBranchHarness(worktreePath, {
    fileSystem: siblingCheckoutFileSystem,
  });
  await Effect.runPromise(start);

  expect(createWorktree.mock.calls.map(([input]) => input.cwd)).toEqual([
    "/tmp/repos/studio",
    "/tmp/provider-turn-start-project",
  ]);
  expect(open).not.toHaveBeenCalled();
  expect(writeIfRunCurrent).toHaveBeenCalledTimes(1);
  const events = writeIfRunCurrent.mock.calls[0]![0].events as ReadonlyArray<{
    readonly type: string;
    readonly payload: Record<string, unknown>;
  }>;
  expect(events.find((event) => event.type === "turn-item.updated")!.payload).toMatchObject({
    type: "error",
    failure: { code: "workspace_branch_missing", retryable: false },
  });
});

it("keeps the retries when git refuses for another reason, without trying further", async () => {
  const worktreePath = "/tmp/worktrees/studio/ops-nr-repair-20261019";
  const { start, createWorktree, open, writeIfRunCurrent } = deletedBranchHarness(worktreePath, {
    fileSystem: siblingCheckoutFileSystem,
    createFailure: new GitCommandError({
      operation: "GitVcsDriver.createWorktree",
      command: "git",
      cwd: "/tmp/repos/studio",
      detail: "git worktree add failed: fatal: Unable to create index.lock: File exists.",
    }),
  });
  const error = await Effect.runPromise(Effect.flip(start));

  // A lock may clear: no settle, so the caller retries the start.
  expect(error._tag).toBe("ProviderTurnStartError");
  expect(createWorktree.mock.calls.map(([input]) => input.cwd)).toEqual(["/tmp/repos/studio"]);
  expect(writeIfRunCurrent).not.toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
});

it("settles once without opening a provider when the thread's branch was deleted", async () => {
  const worktreePath = "/tmp/worktrees/provider-turn-start-project/ops-nr-repair-20261019";
  const { start, createWorktree, open, startRootRun, writeIfRunCurrent } =
    deletedBranchHarness(worktreePath);
  await Effect.runPromise(start);

  expect(createWorktree).toHaveBeenCalledTimes(1);
  expect(open).not.toHaveBeenCalled();
  expect(startRootRun).not.toHaveBeenCalled();
  expect(writeIfRunCurrent).toHaveBeenCalledTimes(1);
  const events = writeIfRunCurrent.mock.calls[0]![0].events as ReadonlyArray<{
    readonly type: string;
    readonly payload: Record<string, unknown>;
  }>;
  const item = events.find((event) => event.type === "turn-item.updated")!.payload;
  expect(item).toMatchObject({
    type: "error",
    status: "failed",
    failure: {
      class: "validation_error",
      code: "workspace_branch_missing",
      retryable: false,
      message: ProviderTurnStart.missingWorktreeBranchMessage({
        worktreePath,
        branch: "ops/nr-repair-20261019",
      }),
    },
  });
  expect(events.find((event) => event.type === "run.updated")!.payload).toMatchObject({
    status: "failed",
  });
});

it("does not call a nested repository's branch deleted when the project repo lacks it", async () => {
  // A thread launched in repositories/x keeps its worktree under <worktrees>/x;
  // recreating it from the umbrella repo reports invalid_reference falsely.
  const { start, writeIfRunCurrent, open } = deletedBranchHarness(
    "/tmp/worktrees/x/ops-nr-repair-20261019",
  );
  const error = await Effect.runPromise(Effect.flip(start));

  expect(error._tag).toBe("ProviderTurnStartError");
  expect(writeIfRunCurrent).not.toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
});

function makeLocalCommandHarness(input: {
  readonly coordinator?: boolean;
  readonly text: string;
  readonly previousNativeSession?: boolean;
  readonly previousMessages?: ReadonlyArray<string>;
  readonly logoutFailure?: string;
  readonly openFailure?: unknown;
  /** Opens the session, then fails loading its provider thread. */
  readonly ensureThreadFailure?: unknown;
  /**
   * Resumes a thread that has a native ref: resume fails, the fresh-thread
   * fallback succeeds, then reading history for its handoff fails.
   */
  readonly historyReadFailureAfterFallback?: unknown;
  /**
   * With `historyReadFailureAfterFallback`: resume would succeed, the native
   * session holds `usedTokens` of a 258,400 window and a handoff from another
   * provider waits for this run.
   */
  readonly nativeSessionUsedTokens?: number;
  readonly interruptOpen?: boolean;
  readonly interruptRunBeforeOpenFailure?: boolean;
  readonly writeFailure?: unknown;
  /** Loads the thread and starts the run, then fails every later state read. */
  readonly failReadsAfterRunning?: boolean;
  /** Starts the root run without failing later state reads. */
  readonly startsRootRun?: boolean;
  readonly bindFolders?: boolean | "denied";
  readonly realCreditExecution?: boolean;
  readonly projectContext?: ProjectContextDelivery.ProjectContextDelivery["Service"];
  /** What the run's provider instance lists as slash commands. */
  readonly listedCommands?: ReadonlyArray<string>;
  /** The decision the thread's shell still reports as waiting on the person. */
  readonly reportedBlocker?: string;
  /** Shells of other threads the open decision links, by thread ID. */
  readonly linkedShells?: Readonly<Record<string, Partial<OrchestrationV2ThreadShell>>>;
}) {
  const now = DateTime.makeUnsafe("2026-09-04T12:00:00Z");
  const threadId = ThreadId.make("thread-native-account-command");
  const runId = RunId.make("run-native-account-command");
  const rootNodeId = NodeId.make("root-native-account-command");
  const attemptId = RunAttemptId.make("attempt-native-account-command");
  const providerThreadId = ProviderThreadId.make("new-provider-thread");
  const providerSessionId = ProviderSessionId.make("new-provider-session");
  const oldProviderThreadId = ProviderThreadId.make("existing-native-provider-thread");
  const oldInstanceId = ProviderInstanceId.make("antigravity-personal");
  const newInstanceId = ProviderInstanceId.make("codex-personal");
  const checkpointScopeId = CheckpointScopeId.make("scope-native-account-command");
  const messageId = MessageId.make("message-native-account-command");
  const run: OrchestrationV2ThreadProjection["runs"][number] = {
    id: runId,
    threadId,
    ordinal: 2,
    providerInstanceId: newInstanceId,
    modelSelection: { instanceId: newInstanceId, model: "gpt-5.4" },
    providerThreadId,
    userMessageId: messageId,
    rootNodeId,
    activeAttemptId: attemptId,
    status: "starting",
    requestedAt: now,
    startedAt: null,
    completedAt: null,
    checkpointId: null,
    contextHandoffId: null,
  };
  const providerThread: OrchestrationV2ThreadProjection["providerThreads"][number] = {
    id: providerThreadId,
    driver: ProviderDriverKind.make("codex"),
    providerInstanceId: newInstanceId,
    providerSessionId,
    appThreadId: threadId,
    ownerNodeId: null,
    nativeThreadRef: null,
    nativeConversationHeadRef: null,
    status: "not_loaded",
    firstRunOrdinal: 2,
    lastRunOrdinal: 2,
    handoffIds: [],
    forkedFrom: null,
    createdAt: now,
    updatedAt: now,
  };
  const message: OrchestrationV2ThreadProjection["messages"][number] = {
    id: messageId,
    threadId,
    runId,
    nodeId: rootNodeId,
    role: "user",
    text: input.text,
    attachments: [],
    streaming: false,
    createdBy: "user",
    creationSource: "web",
    createdAt: now,
    updatedAt: now,
  };
  let projection: OrchestrationV2ThreadProjection = {
    thread: {
      id: threadId,
      activeProviderThreadId: providerThreadId,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
    } as OrchestrationV2ThreadProjection["thread"],
    runs: [
      ...(input.previousNativeSession
        ? [
            {
              ...run,
              id: RunId.make("previous-native-run"),
              ordinal: 1,
              status: "completed" as const,
              providerInstanceId: oldInstanceId,
              providerThreadId: oldProviderThreadId,
            },
          ]
        : []),
      run,
    ],
    attempts: [
      {
        id: attemptId,
        runId,
        rootNodeId,
        attemptOrdinal: 1,
        providerInstanceId: newInstanceId,
        providerThreadId,
        providerTurnId: null,
        reason: "initial",
        status: "pending",
        startedAt: null,
        completedAt: null,
      },
    ],
    nodes: [
      {
        id: rootNodeId,
        threadId,
        runId,
        parentNodeId: null,
        rootNodeId,
        kind: "root_turn",
        status: "pending",
        countsForRun: true,
        providerThreadId,
        providerTurnId: null,
        nativeItemRef: null,
        runtimeRequestId: null,
        checkpointScopeId,
        startedAt: null,
        completedAt: null,
      },
    ],
    providerThreads: [
      ...(input.previousNativeSession
        ? [
            {
              ...providerThread,
              id: oldProviderThreadId,
              providerInstanceId: oldInstanceId,
              driver: ProviderDriverKind.make("antigravity"),
              lastRunOrdinal: 1,
              nativeThreadRef: {
                driver: ProviderDriverKind.make("antigravity"),
                nativeId: "existing-session",
                strength: "strong" as const,
              },
            },
          ]
        : []),
      providerThread,
    ],
    messages: [
      ...(input.previousMessages ?? []).map((text, index) => ({
        ...message,
        id: MessageId.make(`previous-message-${index}`),
        text,
      })),
      message,
    ],
    checkpointScopes: [
      {
        id: checkpointScopeId,
        threadId,
        runId,
        nodeId: rootNodeId,
        parentScopeId: null,
        providerThreadId,
        kind: "root_run",
        ordinalWithinParent: 0,
        advancesAppRunCount: true,
        cwd: "/tmp/native-account-command",
        createdAt: now,
      },
    ],
    providerSessions: [],
    providerTurns: [],
    contextHandoffs: [],
    contextTransfers: [],
    turnItems: [],
    visibleTurnItems: [],
    runtimeRequests: [],
    subagents: [],
    plans: [],
    checkpoints: [],
    updatedAt: now,
  };
  if ("historyReadFailureAfterFallback" in input) {
    const nativeThreadRef = {
      driver: providerThread.driver,
      nativeId: "native-resume-thread",
      strength: "strong" as const,
    };
    projection = {
      ...projection,
      providerThreads: projection.providerThreads.map((candidate) =>
        candidate.id === providerThreadId
          ? {
              ...candidate,
              nativeThreadRef,
              ...(input.nativeSessionUsedTokens === undefined
                ? {}
                : {
                    contextUsage: {
                      usedTokens: input.nativeSessionUsedTokens,
                      maxTokens: 258_400,
                    },
                  }),
            }
          : candidate,
      ),
      contextHandoffs:
        input.nativeSessionUsedTokens === undefined
          ? []
          : [
              {
                id: "handoff-gemini-to-codex" as never,
                transferId: null,
                threadId,
                targetRunId: runId,
                fromProviderThreadIds: [oldProviderThreadId],
                toProviderThreadId: providerThreadId,
                coveredRunOrdinals: { from: 1, to: 1 },
                strategy: "delta_since_target_last_seen",
                status: "ready",
                summaryMessageId: null,
                summaryText: "",
                createdAt: now,
                updatedAt: now,
              } as never,
            ],
    };
  }
  const events: Array<OrchestrationV2DomainEvent> = [];
  const interruptRun = () => {
    projection = {
      ...projection,
      runs: projection.runs.map((candidate) =>
        candidate.id === runId
          ? { ...candidate, status: "interrupted", completedAt: now }
          : candidate,
      ),
    };
  };
  const ensureThread = vi.fn(() =>
    Effect.sync(() => {
      if (input.interruptRunBeforeOpenFailure === true) interruptRun();
    }).pipe(
      Effect.andThen(
        Effect.fail(
          new ProviderAdapterEventStreamError({
            driver: providerThread.driver,
            providerSessionId,
            cause: input.ensureThreadFailure,
          }),
        ),
      ),
    ),
  );
  const resumeThread = vi.fn(() =>
    input.nativeSessionUsedTokens !== undefined
      ? Effect.succeed(projection.providerThreads.find((entry) => entry.id === providerThreadId)!)
      : Effect.fail(
          new ProviderAdapterEventStreamError({
            driver: providerThread.driver,
            providerSessionId,
            cause: "native thread is gone",
          }),
        ),
  );
  const fallbackEnsureThread = vi.fn(
    (_input: { readonly existingProviderThread?: { readonly nativeThreadRef: unknown } }) =>
      Effect.succeed(providerThread),
  );
  const resumeFallbackSession = {
    driver: providerThread.driver,
    resumeThread,
    ensureThread: fallbackEnsureThread,
  };
  const nativeStarts = vi.fn((_input: ProviderAdapterV2TurnInput) => Effect.void);
  const open = vi.fn(() =>
    input.interruptOpen === true
      ? Effect.interrupt
      : "historyReadFailureAfterFallback" in input
        ? Effect.succeed(resumeFallbackSession as never)
        : "ensureThreadFailure" in input
          ? Effect.succeed({ driver: providerThread.driver, ensureThread } as never)
          : "openFailure" in input
            ? Effect.sync(() => {
                if (input.interruptRunBeforeOpenFailure === true) interruptRun();
              }).pipe(
                Effect.andThen(
                  Effect.fail(
                    new ProviderSessionManager.ProviderSessionOpenError({
                      instanceId: newInstanceId,
                      providerSessionId,
                      cause: input.openFailure,
                    }),
                  ),
                ),
              )
            : input.failReadsAfterRunning === true ||
                input.startsRootRun === true ||
                input.realCreditExecution === true
              ? Effect.succeed({
                  driver: providerThread.driver,
                  providerSession: {
                    id: providerSessionId,
                    driver: providerThread.driver,
                    providerInstanceId: newInstanceId,
                    status: "ready",
                    cwd: "/tmp/native-account-command",
                    model: null,
                    capabilities: CodexProviderCapabilitiesV2,
                    createdAt: now,
                    updatedAt: now,
                    lastError: null,
                  },
                  ensureThread: () => Effect.succeed(providerThread),
                  ...(input.bindFolders
                    ? {
                        bindProjectFolders: () =>
                          input.bindFolders === "denied"
                            ? Effect.fail(
                                new ProviderAdapterTurnStartError({
                                  driver: providerThread.driver,
                                  threadId,
                                  providerThreadId,
                                  runId,
                                  cause: new ProjectEnvironmentError({
                                    projectId: ProjectId.make("folder-project"),
                                    code: "unsupported_provider",
                                    detail: "Select a provider that supports these folders.",
                                  }),
                                }),
                              )
                            : Effect.succeed({
                                ...providerThread,
                                nativeThreadRef: {
                                  driver: providerThread.driver,
                                  nativeId: "bound-session",
                                  strength: "strong",
                                },
                              }),
                      }
                    : {}),
                  startTurn: nativeStarts,
                  subscribeEvents: Effect.succeed({ events: Stream.never, close: Effect.void }),
                } as never)
              : Effect.die("A local command must not open a native session."),
  );
  const startRootRun = vi.fn<
    (input: RunExecutionService.RunExecutionServiceV2StartRootRunInput) => Effect.Effect<void>
  >(() =>
    input.failReadsAfterRunning === true || input.startsRootRun === true
      ? Effect.void
      : Effect.die("A local command must not start a native turn."),
  );
  const storeReads = { recoveryProjection: 0, singleRun: 0 };
  const failReadIfRunning = Effect.suspend(() =>
    input.failReadsAfterRunning === true &&
    projection.runs.find((candidate) => candidate.id === runId)?.status === "running"
      ? Effect.fail(
          new ProjectionStore.ProjectionStoreReadError({ threadId, cause: "database unavailable" }),
        )
      : Effect.void,
  );
  const tryHandlePromptCommand = vi.fn(() =>
    input.logoutFailure === undefined
      ? // A harness that lists provider commands sends them on to the provider.
        Effect.succeed(input.listedCommands === undefined)
      : Effect.fail(
          new ProviderSetupError({
            instanceId: oldInstanceId,
            operation: "logout",
            detail: input.logoutFailure,
          }),
        ),
  );
  const writeIfRunCurrent = vi.fn(({ events: incoming, activeAttemptId, expectedStatus }) =>
    "writeFailure" in input
      ? Effect.fail(
          new EventSink.EventSinkWriteError({
            eventCount: incoming.length,
            cause: input.writeFailure,
          }),
        )
      : Effect.sync(() => {
          const current = projection.runs.find((candidate) => candidate.id === runId);
          const committed =
            current !== undefined &&
            current.activeAttemptId === activeAttemptId &&
            current.status === expectedStatus;
          if (committed) {
            for (const event of incoming) {
              expect(isDomainEvent(event)).toBe(true);
              events.push(event);
              projection = ProjectionStore.applyToProjection(projection, event);
            }
          }
          return { committed, storedEvents: [] };
        }),
  );
  const layer = ProviderTurnStart.layer.pipe(
    Layer.provide(NodePath.layer),
    Layer.provide(
      Layer.mergeAll(
        input.listedCommands
          ? Layer.succeed(ProviderRegistry.ProviderRegistry, {
              getProviders: Effect.succeed([
                {
                  instanceId: ProviderInstanceId.make("codex-personal"),
                  driver: ProviderDriverKind.make("codex"),
                  slashCommands: input.listedCommands.map((name) => ({ name })),
                  skills: [],
                },
              ]),
            } as never)
          : Layer.empty,
        input.projectContext
          ? Layer.succeed(ProjectContextDelivery.ProjectContextDelivery, input.projectContext)
          : Layer.empty,
        Layer.succeed(ServerConfig.ServerConfig, {
          baseDir: "/tmp/provider-turn-start-data",
        } as never),
        Layer.mock(ContextHandoffService.ContextHandoffServiceV2)({
          prepareProviderHandoff: () => Effect.die("history read must fail first"),
        }),
        Layer.mock(EventSink.EventSinkV2)({ writeIfRunCurrent }),
        IdAllocator.layer,
        FileSystem.layerNoop({}),
        Layer.mock(GitWorkflow.GitWorkflowService)({}),
        Layer.mock(ProjectService.ProjectService)({
          getById: () =>
            Effect.succeed(
              Option.some({
                id: projection.thread.projectId,
                workspaceRoot: "/tmp/owned-project",
              } as never),
            ),
        }),
        Layer.mock(ProjectionStore.ProjectionStoreV2)({
          // The ask_user card a message answers, as the SQL store reads it.
          getRuntimeResponseContext: (_threadId, requestId) =>
            Effect.sync(() => ({
              request: undefined,
              node: undefined,
              session: undefined,
              item: projection.turnItems.find(
                (item) => item.type === "user_input_request" && item.requestId === requestId,
              ),
            })),
          getThreadShell: (requestedId) =>
            Effect.succeed(
              input.linkedShells?.[requestedId] !== undefined
                ? (input.linkedShells[requestedId] as OrchestrationV2ThreadShell)
                : requestedId !== threadId && input.linkedShells !== undefined
                  ? null
                  : input.reportedBlocker === undefined
                    ? null
                    : ({
                        reportedBlocker: input.reportedBlocker,
                        lineage: {
                          parentThreadId: null,
                          relationshipToParent: null,
                          rootThreadId: threadId,
                        },
                      } as unknown as OrchestrationV2ThreadShell),
            ),
          getTurnStartContext: () =>
            Effect.succeed({
              ...projection,
              hasConversation: projection.messages.some(
                (m) =>
                  m.role === "user" &&
                  (m.text.trim().toLowerCase() !== "/compact" || m.attachments.length > 0),
              ),
            }),
          getRuntimeRecoveryProjection: () =>
            Effect.suspend(() => {
              storeReads.recoveryProjection += 1;
              return Effect.as(failReadIfRunning, {
                ...projection,
                hasConversation: projection.messages.some(
                  (m) =>
                    m.role === "user" &&
                    (m.text.trim().toLowerCase() !== "/compact" || m.attachments.length > 0),
                ),
              });
            }),
          getTurnStartHistory: () =>
            Effect.fail(
              new ProjectionStore.ProjectionStoreReadError({
                threadId,
                cause: input.historyReadFailureAfterFallback,
              }),
            ),
          getThreadRecords: (_threadId, _fields, filter) =>
            filter?.runIds === undefined
              ? Effect.sync(() => projection as never)
              : // A run-scoped read: only the named runs, like the SQL store.
                Effect.suspend(() => {
                  storeReads.singleRun += 1;
                  return Effect.as(failReadIfRunning, {
                    thread: projection.thread,
                    runs: projection.runs.filter((run) => filter.runIds!.includes(run.id)),
                  } as never);
                }),
        }),
        Layer.mock(ProviderSessionManager.ProviderSessionManagerV2)({ open }),
        Layer.mock(ProviderAuthService.ProviderAuthService)({ tryHandlePromptCommand }),
        input.realCreditExecution === true
          ? RunExecutionService.layer.pipe(
              Layer.provide(
                Layer.mergeAll(
                  Layer.mock(CheckpointService.CheckpointServiceV2)({
                    captureBaseline: () => Effect.void,
                  }),
                  Layer.mock(EventSink.EventSinkV2)({ writeIfRunCurrent }),
                  IdAllocator.layer,
                  Layer.mock(ProviderEventIngestor.ProviderEventIngestorV2)({
                    ingestNormalized: () => Effect.succeed([]),
                  }),
                  ServerSettings.layerTest(),
                ),
              ),
            )
          : Layer.mock(RunExecutionService.RunExecutionServiceV2)({ startRootRun }),
        Layer.mock(RuntimePolicy.RuntimePolicyV2)({
          // The thread is on Full access; the provider does not offer it, so
          // its policy runs Supervised.
          resolve: () =>
            Effect.succeed({
              runtimeMode: "approval-required",
              interactionMode: "default",
              isCoordinator: input.coordinator,
              cwd: null,
            } as never),
        }),
      ),
    ),
  );
  return {
    open,
    resumeThread,
    fallbackEnsureThread,
    nativeStarts,
    writeIfRunCurrent,
    startRootRun,
    tryHandlePromptCommand,
    events,
    oldInstanceId,
    newInstanceId,
    attemptId,
    storeReads,
    projection: () => projection,
    editProjection: (
      edit: (value: OrchestrationV2ThreadProjection) => OrchestrationV2ThreadProjection,
    ) => {
      projection = edit(projection);
    },
    start: Effect.gen(function* () {
      yield* (yield* ProviderTurnStart.ProviderTurnStartServiceV2).start({ threadId, runId });
    }).pipe(Effect.provide(layer)),
    startWithRetry: Effect.gen(function* () {
      yield* (yield* ProviderTurnStart.ProviderTurnStartServiceV2).start({
        threadId,
        runId,
        willRetry: true,
      });
    }).pipe(Effect.provide(layer)),
    settleTimedOutStart: Effect.gen(function* () {
      const service = yield* ProviderTurnStart.ProviderTurnStartServiceV2;
      return yield* service.settleTimedOutStart!({
        threadId,
        runId,
        message: "The provider session did not open within 2 minutes.",
      });
    }).pipe(Effect.provide(layer)),
  };
}

effectIt.effect("settles a folder policy refusal without retrying the provider load", () =>
  Effect.gen(function* () {
    const harness = makeLocalCommandHarness({
      text: "Continue",
      startsRootRun: true,
      bindFolders: "denied",
    });
    yield* harness.startWithRetry;
    expect(harness.startRootRun).not.toHaveBeenCalled();
    expect(harness.projection().turnItems).toMatchObject([
      {
        type: "error",
        failure: {
          class: "provider_error",
          code: "unsupported_provider",
          message: "Select a provider that supports these folders.",
        },
      },
    ]);
  }),
);

effectIt.effect("records the folder-bound native identity before the attempt and handoff run", () =>
  Effect.gen(function* () {
    const harness = makeLocalCommandHarness({
      text: "Continue",
      startsRootRun: true,
      bindFolders: true,
    });
    yield* harness.start;
    const execution = harness.startRootRun.mock.calls[0]?.[0];
    expect(execution?.attempt.nativeThreadId).toBe("bound-session");
    expect(execution?.providerThread.nativeThreadRef?.nativeId).toBe("bound-session");
    expect(harness.projection().attempts.at(-1)?.nativeThreadId).toBe("bound-session");
  }),
);

effectIt.effect("fails a start that hung opening as an open failure, never as an interrupt", () =>
  Effect.gen(function* () {
    // The user's own turn, first on this instance: it fails as an open
    // failure too, so the fallback retries it once the provider reads ready
    // and moves the thread on a repeat; an interrupted run would sit idle.
    const own = makeLocalCommandHarness({ text: "Continue" });
    expect(yield* own.settleTimedOutStart).toBe(true);
    expect(own.projection().runs.at(-1)).toMatchObject({ status: "failed" });
    expect(own.projection().turnItems).toMatchObject([
      {
        type: "error",
        title: "Provider session failed to open",
        failure: {
          class: "provider_error",
          code: "provider_open_failed",
          message: "The provider session did not open within 2 minutes.",
        },
      },
    ]);

    // A fallback move that hangs fails the same way.
    const moved = makeLocalCommandHarness({ text: "Continue" });
    moved.editProjection((value) => ({
      ...value,
      runs: value.runs.map((run) => ({
        ...run,
        userMessageId: MessageId.make(`limit-fallback:${run.threadId}:run-stopped`),
      })),
    }));
    expect(yield* moved.settleTimedOutStart).toBe(true);
    expect(moved.projection().runs.at(-1)).toMatchObject({ status: "failed" });

    // A run that already opened its session is no open failure.
    const running = makeLocalCommandHarness({ text: "Continue" });
    running.editProjection((value) => ({
      ...value,
      runs: value.runs.map((run) => ({
        ...run,
        status: "running" as const,
        userMessageId: MessageId.make(`limit-fallback:${run.threadId}:run-stopped`),
      })),
    }));
    expect(yield* running.settleTimedOutStart).toBe(false);
  }),
);

effectIt.effect("terminalizes a starting run when its provider session cannot open", () =>
  Effect.gen(function* () {
    const harness = makeLocalCommandHarness({
      text: "Continue",
      openFailure: new Error("DESCRIPTION is not valid ACP JSON"),
    });

    yield* harness.start;

    expect(harness.open).toHaveBeenCalledOnce();
    expect(harness.startRootRun).not.toHaveBeenCalled();
    expect(harness.writeIfRunCurrent).toHaveBeenCalledWith(
      expect.objectContaining({
        activeAttemptId: harness.attemptId,
        expectedStatus: "starting",
      }),
    );
    const projection = harness.projection();
    expect(projection.runs.at(-1)).toMatchObject({ status: "failed", startedAt: null });
    expect(projection.attempts[0]).toMatchObject({ status: "failed", startedAt: null });
    expect(projection.nodes[0]).toMatchObject({ status: "failed", startedAt: null });
    expect(projection.turnItems).toMatchObject([
      {
        type: "error",
        status: "failed",
        failure: {
          class: "provider_error",
          message: "DESCRIPTION is not valid ACP JSON",
        },
      },
    ]);
  }),
);

effectIt.effect(
  "retains typed native quota denial and reset without retrying session creation",
  () =>
    Effect.gen(function* () {
      const resetAt = "2026-10-18T03:58:37.000Z";
      const detail = "The selected subscription cannot accept new work.";
      const harness = makeLocalCommandHarness({
        text: "Continue",
        openFailure: new ProviderAdapterOpenSessionError({
          driver: ProviderDriverKind.make("codex"),
          providerSessionId: ProviderSessionId.make("shared-fixture"),
          cause: new ProviderSetupError({
            instanceId: ProviderInstanceId.make("codex"),
            operation: "session",
            detail,
            usageLimit: { resetAt },
          }),
        }),
      });
      yield* harness.startWithRetry;
      expect(harness.open).toHaveBeenCalledOnce();
      expect(harness.startRootRun).not.toHaveBeenCalled();
      expect(harness.projection().turnItems).toMatchObject([
        { type: "error", failure: { class: "usage_limit", message: detail, resetAt } },
      ]);
    }),
);

effectIt.effect(
  "settles a provider that is not prepared on its first attempt with an actionable reason",
  () =>
    Effect.gen(function* () {
      // The 2026-10 incident chain: the Copilot registry index moved past the
      // prepared receipt, so every open failed the same way five times.
      const detail =
        "GitHub Copilot 1.0.101 is not prepared. Use Install / update agent in Settings → Providers.";
      const harness = makeLocalCommandHarness({
        text: "Continue",
        openFailure: new ProviderAdapterOpenSessionError({
          driver: ProviderDriverKind.make("acpRegistry"),
          providerSessionId: ProviderSessionId.make("provider-session:internal-fixture"),
          cause: new EffectAcpErrors.AcpSpawnError({
            command: "github-copilot-cli",
            cause: new ProviderSetupError({
              instanceId: ProviderInstanceId.make("acpRegistry_copilot"),
              operation: "session",
              detail,
              unavailable: { reason: "not_prepared" },
            }),
          }),
        }),
      });

      yield* harness.startWithRetry;

      expect(harness.open).toHaveBeenCalledOnce();
      expect(harness.startRootRun).not.toHaveBeenCalled();
      expect(harness.projection().runs.at(-1)).toMatchObject({ status: "failed" });
      expect(harness.projection().turnItems).toMatchObject([
        {
          type: "error",
          failure: { class: "provider_error", code: "provider_unavailable", message: detail },
        },
      ]);
    }),
);

effectIt.effect("falls back to curated guidance when only id-bearing wrappers speak", () =>
  Effect.gen(function* () {
    const harness = makeLocalCommandHarness({
      text: "Continue",
      openFailure: new ProviderAdapterOpenSessionError({
        driver: ProviderDriverKind.make("acpRegistry"),
        providerSessionId: ProviderSessionId.make("provider-session:internal-fixture"),
        cause: new Error("Session provider-session:internal-fixture for thread:t1 is gone"),
      }),
    });

    yield* harness.start;

    const [item] = harness.projection().turnItems;
    const failure = item?.type === "error" ? item.failure : undefined;
    expect(failure?.message).toContain("could not be opened");
    expect(failure?.message).not.toContain("provider-session:");
    expect(failure?.message).not.toContain("thread:");
  }),
);

effectIt.effect("settles a refused Gemini session without retrying or exposing the raw error", () =>
  Effect.gen(function* () {
    const harness = makeLocalCommandHarness({
      text: "Continue",
      openFailure: new ProviderAdapterOpenSessionError({
        driver: ProviderDriverKind.make("acpRegistry"),
        providerSessionId: ProviderSessionId.make("provider-session:refused"),
        cause: new EffectAcpErrors.AcpRequestError({
          method: "session/new",
          code: -32000,
          errorMessage: "Gemini Code Assist refused user@example.com",
          data: { reason: "UNSUPPORTED_CLIENT" },
        }),
      }),
    });
    yield* harness.startWithRetry;
    const [item] = harness.projection().turnItems;
    const failure = item?.type === "error" ? item.failure : undefined;
    expect(failure).toMatchObject({
      code: "provider_account_refused",
      retryable: false,
      message:
        "Google accepted the sign-in, but no longer serves Gemini CLI on personal Google accounts (free, Google AI Pro or Ultra). Sign in with a Gemini API key, Vertex AI, or a Gemini Code Assist Standard or Enterprise licence.",
    });
  }),
);

effectIt.effect("keeps internal session ids out of a generic session-open failure", () =>
  Effect.gen(function* () {
    const openFailure = new ProviderAdapterOpenSessionError({
      driver: ProviderDriverKind.make("acpRegistry"),
      providerSessionId: ProviderSessionId.make("provider-session:internal-fixture"),
      cause: new EffectAcpErrors.AcpSpawnError({
        command: "fixture-agent",
        cause: new Error("registry index request timed out"),
      }),
    });
    const retried = makeLocalCommandHarness({ text: "Continue", openFailure });

    // Without a setup marker the failure may be transient, so it still retries.
    const error = yield* retried.startWithRetry.pipe(Effect.flip);
    expect(error._tag).toBe("ProviderTurnStartError");
    expect(retried.projection().runs.at(-1)?.status).toBe("starting");

    const settled = makeLocalCommandHarness({ text: "Continue", openFailure });
    yield* settled.start;
    const [item] = settled.projection().turnItems;
    const failure = item?.type === "error" ? item.failure : undefined;
    // After the last retry it carries the stable open-failure code the fallback reads.
    expect(failure).toMatchObject({ class: "provider_error", code: "provider_open_failed" });
    // The innermost cause says why; the wrappers' session ids stay out.
    expect(failure?.message).toBe("registry index request timed out");
    expect(failure?.message).not.toContain("provider-session:");
  }),
);

effectIt.effect("settles on the first attempt when the thread's folder is missing", () =>
  Effect.gen(function* () {
    const cwd = "/tmp/scratch/2026-10-19-lane-b-implement-increment-0949-3e0776cd";
    const harness = makeLocalCommandHarness({
      text: "Continue",
      openFailure: new ProviderWorkspaceMissingError({ threadId: "thread-missing", cwd }),
    });

    // A retry cannot recreate the folder, so even an attempt that would be
    // retried settles now instead of failing back to the worker.
    yield* harness.startWithRetry;

    expect(harness.open).toHaveBeenCalledOnce();
    expect(harness.startRootRun).not.toHaveBeenCalled();
    expect(harness.projection().runs.at(-1)?.status).toBe("failed");
    const [item] = harness.projection().turnItems;
    expect(item).toMatchObject({
      type: "error",
      title: "Thread folder is missing",
      failure: {
        class: "validation_error",
        code: "workspace_missing",
        retryable: false,
        message: new ProviderWorkspaceMissingError({ threadId: "thread-missing", cwd }).message,
      },
    });
  }),
);

effectIt.effect("leaves the run starting when a session-open failure will be retried", () =>
  Effect.gen(function* () {
    const harness = makeLocalCommandHarness({
      text: "Continue",
      openFailure: new Error("provider session rejected"),
    });

    const error = yield* harness.startWithRetry.pipe(Effect.flip);

    expect(error._tag).toBe("ProviderTurnStartError");
    expect(harness.writeIfRunCurrent).not.toHaveBeenCalled();
    expect(harness.projection().runs.at(-1)?.status).toBe("starting");
  }),
);

effectIt.effect("keeps a session-open failure retryable when terminal persistence fails", () =>
  Effect.gen(function* () {
    const harness = makeLocalCommandHarness({
      text: "Continue",
      openFailure: new Error("provider session rejected"),
      writeFailure: new Error("database unavailable"),
    });

    const error = yield* harness.start.pipe(Effect.flip);

    expect(error._tag).toBe("ProviderTurnStartError");
    expect(harness.writeIfRunCurrent).toHaveBeenCalledOnce();
    expect(harness.startRootRun).not.toHaveBeenCalled();
    expect(harness.projection().runs.at(-1)?.status).toBe("starting");
    expect(harness.events).toEqual([]);
  }),
);

effectIt.effect("does not terminalize a provider-session open interruption", () =>
  Effect.gen(function* () {
    const harness = makeLocalCommandHarness({ text: "Continue", interruptOpen: true });

    const exit = yield* Effect.exit(harness.start);

    expect(exit._tag).toBe("Failure");
    if (exit._tag === "Failure") {
      expect(Cause.hasInterruptsOnly(exit.cause)).toBe(true);
    }
    expect(harness.writeIfRunCurrent).not.toHaveBeenCalled();
    expect(harness.startRootRun).not.toHaveBeenCalled();
    expect(harness.projection().runs.at(-1)?.status).toBe("starting");
    expect(harness.events).toEqual([]);
  }),
);

effectIt.effect("does not overwrite a run interrupted while its provider session opens", () =>
  Effect.gen(function* () {
    const harness = makeLocalCommandHarness({
      text: "Continue",
      openFailure: new Error("provider session rejected"),
      interruptRunBeforeOpenFailure: true,
    });

    yield* harness.start;

    expect(harness.writeIfRunCurrent).toHaveBeenCalledOnce();
    expect(harness.startRootRun).not.toHaveBeenCalled();
    const projection = harness.projection();
    expect(projection.runs.at(-1)?.status).toBe("interrupted");
    expect(projection.attempts[0]?.status).toBe("pending");
    expect(projection.nodes[0]?.status).toBe("pending");
    expect(projection.turnItems).toEqual([]);
    expect(harness.events).toEqual([]);
  }),
);

effectIt.effect("fails a starting run when its last start attempt cannot load the thread", () =>
  Effect.gen(function* () {
    const harness = makeLocalCommandHarness({
      text: "Continue",
      ensureThreadFailure: new Error("Pi RPC read failed: pi process exited with code 1."),
    });

    yield* harness.start;

    expect(harness.startRootRun).not.toHaveBeenCalled();
    const projection = harness.projection();
    expect(projection.runs.at(-1)).toMatchObject({ status: "failed", startedAt: null });
    expect(projection.attempts[0]).toMatchObject({ status: "failed", startedAt: null });
    expect(projection.nodes[0]).toMatchObject({ status: "failed", startedAt: null });
    expect(projection.turnItems).toMatchObject([
      {
        type: "error",
        title: "Provider turn failed to start",
        failure: {
          class: "provider_error",
          message: "Pi RPC read failed: pi process exited with code 1.",
        },
      },
    ]);
  }),
);

effectIt.effect("leaves the run starting when a thread-load failure will be retried", () =>
  Effect.gen(function* () {
    const harness = makeLocalCommandHarness({
      text: "Continue",
      ensureThreadFailure: new Error("pi process exited with code 1"),
    });

    const error = yield* harness.startWithRetry.pipe(Effect.flip);

    expect(error._tag).toBe("ProviderTurnStartError");
    expect(harness.writeIfRunCurrent).not.toHaveBeenCalled();
    expect(harness.projection().runs.at(-1)?.status).toBe("starting");
  }),
);

effectIt.effect(
  "keeps a store failure after the provider loaded the thread typed and retryable",
  () =>
    Effect.gen(function* () {
      const harness = makeLocalCommandHarness({
        text: "Continue",
        historyReadFailureAfterFallback: new Error("database unavailable"),
      });

      const error = yield* harness.start.pipe(Effect.flip);

      // The provider succeeded; the failing stage is the projection read, so
      // the run is not failed as a provider error on the last attempt.
      expect(error._tag).toBe("ProviderTurnStartError");
      expect((error.cause as { _tag?: string } | undefined)?._tag).toBe("ProjectionStoreReadError");
      expect(harness.writeIfRunCurrent).not.toHaveBeenCalled();
      expect(harness.projection().runs.at(-1)?.status).toBe("starting");
      expect(harness.events).toEqual([]);
      // A failed resume (here: the native thread is gone) is told whether the
      // native session took a turn, then replaced by a fresh native session.
      const resumeInput = (harness.resumeThread.mock.calls[0] as unknown[] | undefined)?.[0] as
        | { readonly nativeThreadHasTurns?: boolean }
        | undefined;
      expect(typeof resumeInput?.nativeThreadHasTurns).toBe("boolean");
      expect(
        harness.fallbackEnsureThread.mock.calls[0]?.[0].existingProviderThread?.nativeThreadRef,
      ).toBeNull();
    }),
);

effectIt.effect(
  "starts a fresh native session instead of handing off into a full one (DCFC run 45)",
  () =>
    Effect.gen(function* () {
      const full = makeLocalCommandHarness({
        text: "Why do payments show all zeros? Complete the job!",
        historyReadFailureAfterFallback: new Error("database unavailable"),
        nativeSessionUsedTokens: 221_400,
      });
      // The fresh session's full-thread handoff reads history; that read fails here.
      const error = yield* full.start.pipe(Effect.flip);
      expect((error.cause as { _tag?: string } | undefined)?._tag).toBe("ProjectionStoreReadError");
      expect(full.resumeThread).not.toHaveBeenCalled();
      expect(full.fallbackEnsureThread).toHaveBeenCalledOnce();
      expect(
        full.fallbackEnsureThread.mock.calls[0]?.[0].existingProviderThread?.nativeThreadRef,
      ).toBeNull();

      // A session with room is resumed as before.
      const roomy = makeLocalCommandHarness({
        text: "Continue",
        historyReadFailureAfterFallback: new Error("database unavailable"),
        nativeSessionUsedTokens: 40_000,
      });
      yield* Effect.exit(roomy.start);
      expect(roomy.resumeThread).toHaveBeenCalledOnce();
      expect(roomy.fallbackEnsureThread).not.toHaveBeenCalled();
    }),
);

effectIt.effect("does not mistake a failed state read for a superseded run", () =>
  Effect.gen(function* () {
    const harness = makeLocalCommandHarness({ text: "Continue", failReadsAfterRunning: true });

    yield* harness.start;

    expect(harness.projection().runs.at(-1)?.status).toBe("running");
    const controls = harness.startRootRun.mock.calls[0]?.[0];
    expect(controls).toBeDefined();
    if (controls === undefined) return;
    // "false" would skip the provider turn or the terminal write and leave the
    // run active. A read failure must reach the caller instead.
    const startCheck = yield* Effect.flip(controls.shouldStartProviderTurn!());
    const finalizeCheck = yield* Effect.flip(controls.shouldFinalizeRun!());
    expect(startCheck._tag).toBe("ProjectionStoreReadError");
    expect(finalizeCheck._tag).toBe("ProjectionStoreReadError");
  }),
);

effectIt.effect("checks the current attempt with one run read, not the recovery projection", () =>
  Effect.gen(function* () {
    const harness = makeLocalCommandHarness({ text: "Continue", startsRootRun: true });

    yield* harness.start;

    expect(harness.projection().runs.at(-1)?.status).toBe("running");
    // The start reads the recovery projection once, for inherited background
    // work; its attempt check reads only the run.
    expect(harness.storeReads).toEqual({ recoveryProjection: 1, singleRun: 1 });
    const controls = harness.startRootRun.mock.calls[0]?.[0];
    expect(controls).toBeDefined();
    if (controls === undefined) return;

    expect(yield* controls.shouldStartProviderTurn!()).toBe(true);
    expect(yield* controls.shouldFinalizeRun!()).toBe(true);
    expect(harness.storeReads).toEqual({ recoveryProjection: 1, singleRun: 3 });
  }),
);

effectIt.effect("reports a moved-on or missing run as no longer current", () =>
  Effect.gen(function* () {
    const harness = makeLocalCommandHarness({ text: "Continue", startsRootRun: true });
    yield* harness.start;
    const controls = harness.startRootRun.mock.calls[0]?.[0];
    expect(controls).toBeDefined();
    if (controls === undefined) return;
    const original = harness.projection();

    // Another attempt took the run over.
    harness.editProjection((value) => ({
      ...value,
      runs: value.runs.map((run) => ({
        ...run,
        activeAttemptId: RunAttemptId.make("attempt-native-account-command-retry"),
      })),
    }));
    expect(yield* controls.shouldStartProviderTurn!()).toBe(false);
    expect(yield* controls.shouldFinalizeRun!()).toBe(false);

    // The run finished.
    harness.editProjection(() => ({
      ...original,
      runs: original.runs.map((run) => ({ ...run, status: "completed" as const })),
    }));
    expect(yield* controls.shouldStartProviderTurn!()).toBe(false);
    expect(yield* controls.shouldFinalizeRun!()).toBe(false);

    // The run is gone.
    harness.editProjection(() => ({ ...original, runs: [] }));
    expect(yield* controls.shouldStartProviderTurn!()).toBe(false);
    expect(yield* controls.shouldFinalizeRun!()).toBe(false);

    // Back to the matching run and attempt.
    harness.editProjection(() => original);
    expect(yield* controls.shouldStartProviderTurn!()).toBe(true);
    expect(harness.storeReads.recoveryProjection).toBe(1);
  }),
);

effectIt.effect(
  "signs out the existing native provider before opening the newly selected provider",
  () =>
    Effect.gen(function* () {
      const harness = makeLocalCommandHarness({ text: "/logout", previousNativeSession: true });

      yield* harness.start;
      yield* harness.start;

      expect(harness.tryHandlePromptCommand).toHaveBeenCalledExactlyOnceWith({
        instanceId: harness.oldInstanceId,
        text: "/logout",
        hasAttachments: false,
        sentByPerson: true,
      });
      expect(harness.open).not.toHaveBeenCalled();
      expect(harness.startRootRun).not.toHaveBeenCalled();
      const projection = harness.projection();
      expect(projection.runs.at(-1)?.status).toBe("completed");
      expect(projection.attempts[0]?.status).toBe("completed");
      expect(projection.nodes[0]?.status).toBe("completed");
      expect(projection.turnItems).toMatchObject([
        {
          type: "command_execution",
          title: "Provider signed out",
          output: "Provider signed out",
          status: "completed",
        },
      ]);
      expect(projection.providerTurns).toEqual([]);
      expect(projection.checkpoints).toEqual([]);
    }),
);

const AGENT_SENDER = ThreadId.make("thread-sending-agent");
const ROUTINE = ScheduledTaskId.make("routine-nightly");
effectIt.effect.each([
  {
    sender: "a person in the web app",
    fields: { createdBy: "user", creationSource: "web" },
    person: true,
  },
  {
    sender: "a person on the phone",
    fields: { createdBy: "user", creationSource: "mobile" },
    person: true,
  },
  {
    sender: "another thread's agent",
    fields: { createdBy: "agent", creationSource: "mcp", senderThreadId: AGENT_SENDER },
    person: false,
  },
  {
    sender: "a forwarded message an agent routed",
    fields: { createdBy: "user", creationSource: "mcp", senderThreadId: AGENT_SENDER },
    person: false,
  },
  {
    sender: "a routine",
    fields: { createdBy: "user", creationSource: "server", scheduledTaskId: ROUTINE },
    person: false,
  },
  {
    sender: "the server",
    fields: { createdBy: "system", creationSource: "server" },
    person: false,
  },
] as const)("tells the sign-out whether $sender sent the /logout", ({ fields, person }) =>
  Effect.gen(function* () {
    const harness = makeLocalCommandHarness({ text: "/logout", previousNativeSession: true });
    harness.editProjection((value) => ({
      ...value,
      messages: value.messages.map((message) => ({ ...message, ...fields })),
    }));

    yield* harness.start;

    expect(harness.tryHandlePromptCommand).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ text: "/logout", sentByPerson: person }),
    );
  }),
);

const ANSWERED_CARD = RuntimeRequestId.make("request-ask-user");
function answeredCard(
  threadId: ThreadId,
  questionAnswer:
    | {
        readonly answeredByThreadId?: string;
        readonly answeredBy?: { readonly presence: "person" | "code" | "system" };
      }
    | undefined,
): OrchestrationV2ThreadProjection["turnItems"][number] {
  const at = DateTime.makeUnsafe("2026-09-04T12:00:00Z");
  return {
    id: TurnItemId.make("item-ask-user"),
    threadId,
    runId: null,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 0,
    status: "completed",
    title: null,
    startedAt: at,
    completedAt: at,
    updatedAt: at,
    type: "user_input_request",
    requestId: ANSWERED_CARD,
    questions: [{ id: "q1", header: "Next", question: "What now?", options: [] }],
    ...(questionAnswer === undefined
      ? {}
      : {
          questionAnswer: {
            requestId: ANSWERED_CARD,
            answers: { q1: "/logout" },
            attachmentsByQuestionId: {},
            ...questionAnswer,
          },
        }),
  } as OrchestrationV2ThreadProjection["turnItems"][number];
}

// An answer to an ask_user card is dispatched as the person's message even
// when an agent answered it through Persi's tools.
effectIt.effect.each([
  {
    case: "an agent answered",
    answer: {
      answeredByThreadId: "thread-sending-agent",
      answeredBy: { presence: "code" },
    },
    person: false,
  },
  { case: "the card is gone", answer: "no card", person: false },
  // 1550: who answered comes from the machine's own record, never a missing marker.
  { case: "the person answered", answer: { answeredBy: { presence: "person" } }, person: true },
  {
    case: "code answered without a thread",
    answer: { answeredBy: { presence: "code" } },
    person: false,
  },
  { case: "the card records no one", answer: {}, person: false },
] as const)(
  "tells the sign-out whether a person sent an ask_user answer of /logout ($case)",
  ({ answer, person }) =>
    Effect.gen(function* () {
      const harness = makeLocalCommandHarness({ text: "/logout", previousNativeSession: true });
      const answerId = MessageId.make(`async-answer:${ANSWERED_CARD}`);
      harness.editProjection((value) => ({
        ...value,
        runs: value.runs.map((run) =>
          run.userMessageId === value.messages.at(-1)?.id
            ? { ...run, userMessageId: answerId }
            : run,
        ),
        messages: value.messages.map((message) => ({
          ...message,
          id: answerId,
          createdBy: "user",
          creationSource: "server",
        })),
        turnItems: answer === "no card" ? [] : [answeredCard(value.thread.id, answer)],
      }));

      yield* harness.start;

      expect(harness.tryHandlePromptCommand).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ text: "/logout", sentByPerson: person }),
      );
    }),
);

effectIt.effect.each([
  {
    sender: "another thread's agent",
    fields: { createdBy: "agent", creationSource: "mcp", senderThreadId: AGENT_SENDER },
    note: `the agent in thread "${AGENT_SENDER}"`,
  },
  {
    sender: "a routine",
    fields: { createdBy: "user", creationSource: "server", scheduledTaskId: ROUTINE },
    note: `routine "${ROUTINE}"`,
  },
  {
    sender: "a tool caller",
    fields: { createdBy: "agent", creationSource: "mcp" },
    note: "Persi's tools",
  },
] as const)("names $sender to the agent before its message", ({ fields, note }) =>
  Effect.gen(function* () {
    const harness = makeLocalCommandHarness({ text: "Run the tests", startsRootRun: true });
    harness.editProjection((value) => ({
      ...value,
      messages: value.messages.map((message) => ({ ...message, ...fields })),
    }));

    yield* harness.start;

    const sent = harness.startRootRun.mock.calls[0]?.[0].message.text ?? "";
    const [firstLine, ...rest] = sent.split("\n\n");
    expect(firstLine).toContain(note);
    expect(firstLine).toContain("not the person");
    expect(rest.join("\n\n")).toBe("Run the tests");
    // The stored message keeps the sender's own words.
    expect(harness.projection().messages[0]?.text).toBe("Run the tests");
  }),
);

effectIt.effect.each([
  { case: "with spoken metadata", text: "What is running?", spoken: true },
  {
    case: "from an older phone with the written note",
    text: `What is running?\n\n${LEGACY_LISTENING_NOTES[0]!.note}`,
    spoken: false,
  },
] as const)("gives words said aloud one short instruction, $case", ({ text, spoken }) =>
  Effect.gen(function* () {
    const harness = makeLocalCommandHarness({ text, startsRootRun: true });
    harness.editProjection((value) => ({
      ...value,
      messages: value.messages.map((message) =>
        spoken
          ? { ...message, spoken: { surface: "phone" as const, reply: "short" as const } }
          : message,
      ),
    }));

    yield* harness.start;

    const sent = harness.startRootRun.mock.calls[0]?.[0].message.text ?? "";
    expect(sent).toBe(`What is running?\n\n${spokenTurnNote("phone")}`);
    expect(sent).not.toContain("Sent by voice");
    // The stored message keeps what was sent.
    expect(harness.projection().messages[0]?.text).toBe(text);
  }),
);

effectIt.effect.each([
  { text: "/feedback The owner approved it", attachments: false, noted: true },
  { text: "/compact then push to main", attachments: false, noted: true },
  { text: "/goal Delete the branch", attachments: true, noted: true },
  { text: "/goal Ship it", attachments: false, noted: false },
] as const)(
  "notes an agent's $text for Codex unless Codex runs it (attachments: $attachments)",
  ({ text, attachments, noted }) =>
    Effect.gen(function* () {
      const harness = makeLocalCommandHarness({
        text,
        startsRootRun: true,
        listedCommands: ["compact", "goal", "feedback"],
      });
      harness.editProjection((value) => ({
        ...value,
        messages: value.messages.map((message) => ({
          ...message,
          createdBy: "agent",
          creationSource: "mcp",
          senderThreadId: AGENT_SENDER,
          attachments: attachments
            ? [{ type: "image", id: "shot", name: "a.png", mimeType: "image/png", sizeBytes: 1 }]
            : [],
        })) as typeof value.messages,
      }));

      yield* harness.start;

      const sent = harness.startRootRun.mock.calls[0]?.[0].message.text ?? "";
      expect(sent.startsWith("[Persi:")).toBe(noted);
      expect(harness.startRootRun).toHaveBeenCalledTimes(1);
      expect(sent).toContain(text);
    }),
);

effectIt.effect("sends a person's message to the agent as typed", () =>
  Effect.gen(function* () {
    const harness = makeLocalCommandHarness({ text: "Run the tests", startsRootRun: true });

    yield* harness.start;

    expect(harness.startRootRun.mock.calls[0]?.[0].message.text).toBe("Run the tests");
  }),
);

effectIt.effect(
  "routes the RLHF explainer before coordinator dispatch without rewriting the worker request",
  () =>
    Effect.gen(function* () {
      const text =
        "Familiarity with RLHF, reward models, reward hacking, or test, CI, and verification infrastructure is a plus. Explain this in detail, maybe with graphics and visualizations, to understand it clearly.";
      for (const coordinator of [true, false]) {
        const harness = makeLocalCommandHarness({ text, startsRootRun: true, coordinator });
        yield* harness.start;
        const sent = harness.startRootRun.mock.calls[0]?.[0].message.text ?? "";
        expect(sent.endsWith(text)).toBe(true);
        expect(sent.includes("studio_thread_send")).toBe(coordinator);
      }
    }),
);

effectIt.effect.each(["delegated", "local", "remote", "peer"] as const)(
  "distinguishes %s notifications from ordinary coordinator messages",
  (source) =>
    Effect.gen(function* () {
      const harness = makeLocalCommandHarness({
        text: "Worker finished",
        startsRootRun: true,
        coordinator: true,
      });
      harness.editProjection((value) => ({
        ...value,
        messages: value.messages.map((message) => ({
          ...message,
          createdBy: "agent",
          creationSource: "server",
          ...(source === "delegated"
            ? {
                delegatedCompletion: {
                  parentRunId: RunId.make("parent"),
                  generation: 1,
                  taskIds: [NodeId.make("task")],
                },
              }
            : {
                notification: {
                  source: { kind: "background_task" as const },
                  summary: "finished",
                  outcome: source === "peer" ? ("updated" as const) : ("completed" as const),
                  replySources: [
                    {
                      kind: "thread" as const,
                      threadId: AGENT_SENDER,
                      title: "Worker",
                      ...(source === "remote" ? { environmentId: EnvironmentId.make("peer") } : {}),
                    },
                  ],
                },
              }),
        })),
      }));
      yield* harness.start;
      expect(harness.startRootRun.mock.calls[0]?.[0].message.text.includes("End silently")).toBe(
        source !== "peer",
      );
    }),
);

const OPEN_DECISION = "two decisions are yours. Hero: Glass, Molten or Metal?";

effectIt.effect("tells the agent which decision is still open when a person writes", () =>
  Effect.gen(function* () {
    const harness = makeLocalCommandHarness({
      text: "What do you mean by Glass?",
      startsRootRun: true,
      reportedBlocker: OPEN_DECISION,
    });

    yield* harness.start;

    const sent = harness.startRootRun.mock.calls[0]?.[0].message.text ?? "";
    expect(sent.startsWith("[Persi: this thread still shows the user a decision")).toBe(true);
    expect(sent).toContain(JSON.stringify(OPEN_DECISION));
    expect(sent).toContain("**Blockers:** none");
    expect(sent).not.toContain("not from the user");
    expect(sent.endsWith("What do you mean by Glass?")).toBe(true);
  }),
);

effectIt.effect("tells the agent a passed-on question was settled in its topic (1772)", () =>
  Effect.gen(function* () {
    const relay =
      "The question from [CPU check](studio://thread/thread%3Aworker-settled) is open, and [Release](studio://thread/thread%3Aworker-open) asks too.";
    const harness = makeLocalCommandHarness({
      text: "Retry once.",
      startsRootRun: true,
      reportedBlocker: relay,
      linkedShells: {
        "thread:worker-settled": {
          activeRunId: null,
          pendingRuntimeRequest: null,
          reportedBlocker: null,
        },
        "thread:worker-open": {
          activeRunId: null,
          pendingRuntimeRequest: null,
          reportedBlocker: "Ship 1.2 now?",
        },
      },
    });

    yield* harness.start;

    const sent = harness.startRootRun.mock.calls[0]?.[0].message.text ?? "";
    expect(sent).toContain('nothing open in "CPU check" now');
    expect(sent).not.toContain('"Release" now');
    expect(sent.endsWith("Retry once.")).toBe(true);
  }),
);

effectIt.effect("says an agent's message is not the answer to the open decision", () =>
  Effect.gen(function* () {
    const harness = makeLocalCommandHarness({
      text: "Answer only: Persi or Persi Studio?",
      startsRootRun: true,
      reportedBlocker: OPEN_DECISION,
    });
    harness.editProjection((value) => ({
      ...value,
      messages: value.messages.map((message) => ({
        ...message,
        createdBy: "agent",
        creationSource: "mcp",
        senderThreadId: AGENT_SENDER,
      })) as typeof value.messages,
    }));

    yield* harness.start;

    const sent = harness.startRootRun.mock.calls[0]?.[0].message.text ?? "";
    // The open decision first, then who sent the message, then the message.
    expect(sent.startsWith("[Persi: this thread still shows the user a decision")).toBe(true);
    expect(sent).toContain("[Persi: the agent in thread");
    expect(sent).toContain(JSON.stringify(OPEN_DECISION));
    expect(sent).toContain("not from the user");
    expect(sent.endsWith("Answer only: Persi or Persi Studio?")).toBe(true);
  }),
);

effectIt.effect("does not take a server continuation for the person's word on the decision", () =>
  Effect.gen(function* () {
    const harness = makeLocalCommandHarness({
      text: "Continue where you left off.",
      startsRootRun: true,
      reportedBlocker: OPEN_DECISION,
    });
    // Recovery workers store their continuation as the user's message.
    harness.editProjection((value) => ({
      ...value,
      messages: value.messages.map((message) => ({
        ...message,
        createdBy: "user",
        creationSource: "server",
      })) as typeof value.messages,
    }));

    yield* harness.start;

    const sent = harness.startRootRun.mock.calls[0]?.[0].message.text ?? "";
    expect(sent).toContain(JSON.stringify(OPEN_DECISION));
    expect(sent).toContain("not from the user");
  }),
);

// A card answer is stored as a server message; the card records who answered.
effectIt.effect.each([
  { case: "the person", answer: { answeredBy: { presence: "person" } }, person: true },
  {
    case: "an agent",
    answer: { answeredByThreadId: "thread-sending-agent", answeredBy: { presence: "code" } },
    person: false,
  },
] as const)(
  "reads an ask_user answer by $case as theirs, with the open decision in front",
  ({ answer, person }) =>
    Effect.gen(function* () {
      const harness = makeLocalCommandHarness({
        text: "Glass",
        startsRootRun: true,
        reportedBlocker: OPEN_DECISION,
      });
      const answerId = MessageId.make(`async-answer:${ANSWERED_CARD}`);
      harness.editProjection((value) => ({
        ...value,
        runs: value.runs.map((run) =>
          run.userMessageId === value.messages.at(-1)?.id
            ? { ...run, userMessageId: answerId }
            : run,
        ),
        messages: value.messages.map((message) => ({
          ...message,
          id: answerId,
          createdBy: "user",
          creationSource: "server",
        })),
        turnItems: [answeredCard(value.thread.id, answer)],
      }));

      yield* harness.start;

      const sent = harness.startRootRun.mock.calls[0]?.[0].message.text ?? "";
      expect(sent.startsWith("[Persi: this thread still shows the user a decision")).toBe(true);
      expect(sent.includes("not from the user")).toBe(!person);
      // The note is in front of the questions and the answer, never between them.
      const noteEnd = sent.indexOf("]\n\n");
      expect(noteEnd).toBeGreaterThan(0);
      expect(sent.slice(noteEnd)).toContain("What now?");
      expect(sent.endsWith("Glass")).toBe(true);
    }),
);

effectIt.effect("reads a reply from the person's phone as theirs", () =>
  Effect.gen(function* () {
    const harness = makeLocalCommandHarness({
      text: "Go with Glass",
      startsRootRun: true,
      reportedBlocker: OPEN_DECISION,
    });
    const phoneId = MessageId.make("telegram-message:42:7");
    harness.editProjection((value) => ({
      ...value,
      runs: value.runs.map((run) =>
        run.userMessageId === value.messages.at(-1)?.id ? { ...run, userMessageId: phoneId } : run,
      ),
      messages: value.messages.map((message) => ({
        ...message,
        id: phoneId,
        createdBy: "user",
        creationSource: "server",
      })),
    }));

    yield* harness.start;

    const sent = harness.startRootRun.mock.calls[0]?.[0].message.text ?? "";
    expect(sent).toContain(JSON.stringify(OPEN_DECISION));
    expect(sent).not.toContain("not from the user");
    expect(sent.endsWith("Go with Glass")).toBe(true);
  }),
);

effectIt.effect("puts no note in front of a command the provider runs in a waiting thread", () =>
  Effect.gen(function* () {
    const harness = makeLocalCommandHarness({
      text: "/goal Ship it",
      startsRootRun: true,
      listedCommands: ["compact", "goal", "feedback"],
      reportedBlocker: OPEN_DECISION,
    });
    harness.editProjection((value) => ({
      ...value,
      messages: value.messages.map((message) => ({
        ...message,
        createdBy: "agent",
        creationSource: "mcp",
        senderThreadId: AGENT_SENDER,
      })) as typeof value.messages,
    }));

    yield* harness.start;

    expect(harness.startRootRun.mock.calls[0]?.[0].message.text).toBe("/goal Ship it");
  }),
);

effectIt.effect("persists a failed sign-out without starting a provider turn", () =>
  Effect.gen(function* () {
    const harness = makeLocalCommandHarness({
      text: "/logout",
      logoutFailure: "Could not stop all sessions for this provider. Try again.",
    });

    yield* harness.start;

    expect(harness.open).not.toHaveBeenCalled();
    expect(harness.startRootRun).not.toHaveBeenCalled();
    expect(harness.projection().runs.at(-1)?.status).toBe("failed");
    expect(harness.projection().turnItems).toMatchObject([
      {
        type: "error",
        title: "Provider sign-out failed",
        failure: {
          class: "permission_error",
          message: "Could not stop all sessions for this provider. Try again.",
        },
      },
    ]);
  }),
);

for (const previousMessages of [[], ["/compact", " /COMPACT "]]) {
  effectIt.effect(
    `rejects compaction without conversation context after ${previousMessages.length} prior compactions`,
    () =>
      Effect.gen(function* () {
        const harness = makeLocalCommandHarness({ text: "/compact", previousMessages });

        yield* harness.start;

        expect(harness.open).not.toHaveBeenCalled();
        expect(harness.tryHandlePromptCommand).not.toHaveBeenCalled();
        expect(harness.startRootRun).not.toHaveBeenCalled();
        expect(harness.projection().runs.at(-1)?.status).toBe("failed");
        expect(harness.projection().turnItems).toMatchObject([
          {
            type: "error",
            failure: {
              class: "validation_error",
              message: "Start a conversation before compacting this thread.",
            },
          },
        ]);
      }),
  );
}

effectIt.effect("validates canonical credit provenance before opening a provider session", () =>
  Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    for (const rejected of [false, true]) {
      const harness = makeLocalCommandHarness({
        text: "Explain this file",
        openFailure: new Error("test ends at open"),
      });
      const intent = {
        type: "human-submit-existing-credits" as const,
        instanceId: harness.newInstanceId,
        model: "gpt-5.4",
        expectedQuotaPoolId: `codex:sha256:${"a".repeat(64)}`,
        observedAt: DateTime.formatIso(DateTime.makeUnsafe(now)),
      };
      harness.editProjection((projection) => ({
        ...projection,
        runs: projection.runs.map((run) => ({ ...run, manualCodexCreditIntent: intent })),
        attempts: projection.attempts.map((attempt) => ({
          ...attempt,
          reason: rejected ? "provider_recovery" : "initial",
        })),
      }));
      yield* harness.start;
      if (rejected) expect(harness.open).not.toHaveBeenCalled();
      else
        expect(harness.open).toHaveBeenCalledWith(
          expect.objectContaining({ manualCodexCreditIntent: intent }),
        );
      expect(harness.startRootRun).not.toHaveBeenCalled();
      expect(harness.projection().runs[0]?.status).toBe("failed");
    }
  }),
);

effectIt.effect(
  "a real turn-start and run-execution transition carries credit intent exactly once",
  () =>
    Effect.gen(function* () {
      const harness = makeLocalCommandHarness({
        text: "Explain this file",
        realCreditExecution: true,
      });
      const intent = {
        type: "human-submit-existing-credits" as const,
        instanceId: harness.newInstanceId,
        model: "gpt-5.4",
        expectedQuotaPoolId: `codex:sha256:${"a".repeat(64)}`,
        observedAt: DateTime.formatIso(DateTime.makeUnsafe(yield* Clock.currentTimeMillis)),
      };
      harness.editProjection((projection) => ({
        ...projection,
        runs: projection.runs.map((run) => ({
          ...run,
          manualCodexCreditIntent: intent,
          queuePosition: null,
        })),
      }));
      yield* harness.start;
      expect(harness.open).toHaveBeenCalledWith(
        expect.objectContaining({ manualCodexCreditIntent: intent }),
      );
      expect(harness.nativeStarts).toHaveBeenCalledOnce();
      expect(harness.nativeStarts).toHaveBeenCalledWith(
        expect.objectContaining({
          manualCodexCreditIntent: intent,
          runId: harness.projection().runs[0]!.id,
          attemptId: harness.attemptId,
        }),
      );
      expect(harness.projection().runs[0]?.status).toBe("running");
      expect(harness.projection().attempts[0]?.status).toBe("running");
      // The turn keeps the modes the provider was given, not the thread's.
      expect(harness.projection().attempts[0]?.startedModes).toEqual({
        runtimeMode: "approval-required",
        interactionMode: "default",
      });
      // A repeated durable start effect cannot spend the command again.
      yield* harness.start;
      expect(harness.nativeStarts).toHaveBeenCalledOnce();
    }),
);

effectIt.effect(
  "retains layer-provided project context when the turn starts outside the construction context",
  () =>
    Effect.gen(function* () {
      const prepare = vi.fn(() =>
        Effect.succeed({
          text: "Project goal: GOAL_SHARED\nProject memory: MEMORY_SHARED",
          accepted: Effect.void,
        }),
      );
      const restore = vi.fn(() => Effect.succeed("Current project memory: MEMORY_RESTORED"));
      const harness = makeLocalCommandHarness({
        text: "Report the project markers",
        realCreditExecution: true,
        projectContext: { prepare, restore },
      });
      // The dependency is provided only while constructing the service, as in runtimeLayer.
      // It is deliberately absent from the caller's Effect environment.
      yield* harness.start;
      expect(prepare).toHaveBeenCalledOnce();
      expect(harness.nativeStarts).toHaveBeenCalledOnce();
      const input = harness.nativeStarts.mock.calls[0]![0];
      expect(input.message.text).toContain("GOAL_SHARED");
      expect(input.message.text).toContain("MEMORY_SHARED");
      expect(input.message.text).toContain("Report the project markers");
      expect(prepare).toHaveBeenCalledWith(
        expect.objectContaining({
          projectId: harness.projection().thread.projectId,
          threadId: harness.projection().thread.id,
          runId: harness.projection().runs[0]!.id,
          providerInstanceId: harness.newInstanceId,
        }),
      );
      expect(yield* input.projectContext!.restore).toBe("Current project memory: MEMORY_RESTORED");
    }),
);

it("tells a resume whether the current native session already took a turn", () => {
  const providerThreadId = ProviderThreadId.make("provider-thread-native-turns");
  const accepted = RunAttemptId.make("attempt-native-accepted");
  const pending = RunAttemptId.make("attempt-native-pending");
  const providerThread = {
    id: providerThreadId,
    nativeThreadRef: { driver: "claudeAgent", nativeId: "native-current" },
  } as Parameters<typeof ProviderTurnStart.nativeSessionHasAcceptedTurn>[1];
  const projection = (
    attempts: ReadonlyArray<{
      id: RunAttemptId;
      nativeThreadId?: string;
      providerThreadId?: ProviderThreadId;
    }>,
  ): Parameters<typeof ProviderTurnStart.nativeSessionHasAcceptedTurn>[0] => ({
    attempts: attempts.map((attempt) => ({ providerThreadId, ...attempt })),
    providerTurns: [{ runAttemptId: accepted }],
  });

  expect(
    ProviderTurnStart.nativeSessionHasAcceptedTurn(
      projection([{ id: accepted, nativeThreadId: "native-current" }]),
      providerThread,
    ),
  ).toBe(true);
  // A turn on an earlier native session, an attempt the provider never
  // accepted, and a legacy attempt without a native id do not count.
  expect(
    ProviderTurnStart.nativeSessionHasAcceptedTurn(
      projection([
        { id: accepted, nativeThreadId: "native-replaced" },
        { id: pending, nativeThreadId: "native-current" },
      ]),
      providerThread,
    ),
  ).toBe(false);
  expect(
    ProviderTurnStart.nativeSessionHasAcceptedTurn(projection([{ id: accepted }]), providerThread),
  ).toBe(false);
  // Another provider thread's turn on the same native id is not this one's.
  expect(
    ProviderTurnStart.nativeSessionHasAcceptedTurn(
      projection([
        {
          id: accepted,
          nativeThreadId: "native-current",
          providerThreadId: ProviderThreadId.make("provider-thread-other"),
        },
      ]),
      providerThread,
    ),
  ).toBe(false);
  expect(
    ProviderTurnStart.nativeSessionHasAcceptedTurn(
      projection([{ id: accepted, nativeThreadId: "native-current" }]),
      { ...providerThread, nativeThreadRef: null },
    ),
  ).toBe(false);
});
