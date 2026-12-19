import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  EnvironmentId,
  MessageId,
  NodeId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderSessionId,
  RunAttemptId,
  RunId,
  ThreadId,
} from "@specweave-studio/contracts";
import { resolveSelfInvocation } from "@specweave-studio/shared/nodeRuntime";
import * as Crypto from "effect/Crypto";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import { ChildProcessSpawner } from "effect/process";
import * as EffectAcpErrors from "@specweave-studio/effect-acp/errors";
import type * as EffectAcpSchema from "@specweave-studio/effect-acp/compat";

import * as McpProviderSession from "../../mcp/McpProviderSession.ts";
import * as ServerConfig from "../../config.ts";
import type * as AcpSessionRuntime from "../../provider/acp/AcpSessionRuntime.ts";
import { makeAntigravityAcpRuntime } from "../../provider/acp/AntigravityAcpSupport.ts";
import * as IdAllocator from "../IdAllocator.ts";
import { ProviderAdapterV2RuntimePolicy } from "../ProviderAdapter.ts";
import {
  makeAntigravityAcpAdapterFlavor,
  makeAntigravityAdapterV2,
} from "./AntigravityAdapterV2.ts";

const flavorOptions = {
  instanceId: ProviderInstanceId.make("antigravity-test"),
  crypto: undefined as never,
  fileSystem: undefined as never,
  path: undefined as never,
  idAllocator: undefined as never,
  serverConfig: undefined as never,
  selfInvocation: undefined as never,
  makeRuntime: () => Effect.die("not spawned in this test"),
  withProcess: (_stop, task) => task,
  defaultModel: Effect.succeed(undefined),
} satisfies Parameters<typeof makeAntigravityAcpAdapterFlavor>[0];
const flavor = makeAntigravityAcpAdapterFlavor(flavorOptions);

function permissionRequest(
  toolCallId: string,
  options: ReadonlyArray<EffectAcpSchema.PermissionOption>,
): EffectAcpSchema.RequestPermissionRequest {
  return {
    sessionId: "session-1",
    options,
    toolCall: { toolCallId, title: "Which branch?" },
  };
}

describe("AntigravityAdapterV2 flavor", () => {
  it("selects session modes the running launcher accepts", () => {
    const policy = (runtimeMode: "approval-required" | "auto-accept-edits" | "full-access") =>
      ProviderAdapterV2RuntimePolicy.make({
        runtimeMode,
        interactionMode: "default",
        cwd: "/workspace",
      });
    const modes = (target: ReturnType<typeof makeAntigravityAcpAdapterFlavor>) =>
      (["approval-required", "auto-accept-edits", "full-access"] as const).map((mode) =>
        target.sessionModeForPolicy?.(policy(mode)),
      );
    // The bundle's mode ids are unchanged.
    assert.deepEqual(modes(flavor), ["default", "auto_edit", "yolo"]);
    let launcher: "bundle" | "cli" = "cli";
    const cliFlavor = makeAntigravityAcpAdapterFlavor({
      ...flavorOptions,
      launcher: () => launcher,
    });
    assert.deepEqual(modes(cliFlavor), ["default", "accept-edits", "auto"]);
    launcher = "bundle";
    assert.deepEqual(modes(cliFlavor), ["default", "auto_edit", "yolo"]);
  });

  it("keeps a successful subagent launch running until the parent turn becomes idle", () => {
    const batch = flavor.extractSubagentUpdate?.({
      toolCallId: "trajectory:4",
      title: "Running start_subagent",
      kind: "other",
      status: "completed",
      data: { rawOutput: "Started two agents." },
    });
    assert.equal(batch?.status, "running");
    assert.equal(batch?.prompt, "Started two agents.");
    assert.isNull(batch?.result);
    assert.isTrue(flavor.subagentsIdleOnTurnCompletion);
  });

  it("advertises only the approval decisions the request can honor", () => {
    const options = flavor.approvalOptions?.(
      permissionRequest("tool_1", [
        { optionId: "once", name: "Allow", kind: "allow_once" },
        { optionId: "deny", name: "Deny", kind: "reject_once" },
      ]),
    );
    assert.deepEqual(
      options?.map((option) => option.decision),
      ["accept", "decline", "cancel"],
    );
  });
});

const layerSession = Layer.mergeAll(
  NodeServices.layer,
  IdAllocator.layer,
  ServerConfig.layerTest(process.cwd(), { prefix: "studio-antigravity-v2-adapter-" }).pipe(
    Layer.provide(NodeServices.layer),
  ),
);

describe("AntigravityAdapterV2 client file system", () => {
  it.effect("confines agent file requests to the workspace under full access", () =>
    Effect.gen(function* () {
      const childProcessSpawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const serverConfig = yield* ServerConfig.ServerConfig;
      const mockAgentPath = yield* path.fromFileUrl(
        new URL("../../../scripts/acp-mock-agent.ts", import.meta.url),
      );
      type RuntimeService = AcpSessionRuntime.AcpSessionRuntime["Service"];
      // effect-acp keeps the last handler registered per method; so does this.
      let readTextFile: Parameters<RuntimeService["handleReadTextFile"]>[0] | undefined;
      let writeTextFile: Parameters<RuntimeService["handleWriteTextFile"]>[0] | undefined;
      const crypto = yield* Crypto.Crypto;
      const instanceId = ProviderInstanceId.make("antigravity-containment-test");
      const adapter = makeAntigravityAdapterV2({
        instanceId,
        crypto,
        selfInvocation: yield* resolveSelfInvocation(),
        fileSystem,
        path,
        idAllocator: yield* IdAllocator.IdAllocatorV2,
        serverConfig,
        makeRuntime: (input) =>
          makeAntigravityAcpRuntime({
            ...input,
            childProcessSpawner,
            spawn: {
              command: process.execPath,
              args: [mockAgentPath],
              cwd: input.cwd,
              env: { STUDIO_ACP_ANTIGRAVITY: "1" },
            },
          }).pipe(
            Effect.provideService(Crypto.Crypto, crypto),
            Effect.map((runtime): RuntimeService => ({
              ...runtime,
              handleReadTextFile: (handler) =>
                Effect.sync(() => {
                  readTextFile = handler;
                }).pipe(Effect.andThen(runtime.handleReadTextFile(handler))),
              handleWriteTextFile: (handler) =>
                Effect.sync(() => {
                  writeTextFile = handler;
                }).pipe(Effect.andThen(runtime.handleWriteTextFile(handler))),
            })),
          ),
        withProcess: (_stop, task) => task,
        defaultModel: Effect.succeed(undefined),
      });
      const workspace = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-antigravity-workspace-",
      });
      const outside = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-antigravity-outside-",
      });
      const outsideFile = path.join(outside, "secret.txt");
      yield* fileSystem.writeFileString(outsideFile, "secret");
      const attachment = path.join(serverConfig.attachmentsDir, "pasted.txt");
      yield* fileSystem.writeFileString(attachment, "pasted");

      const threadId = ThreadId.make("thread-antigravity-containment");
      const runtimePolicy = ProviderAdapterV2RuntimePolicy.make({
        runtimeMode: "full-access",
        interactionMode: "default",
        cwd: workspace,
      });
      const modelSelection = { instanceId, model: "gemini-test-low" } as const;
      const session = yield* adapter.openSession({
        threadId,
        providerSessionId: ProviderSessionId.make("provider-session-antigravity-containment"),
        modelSelection,
        runtimePolicy,
      });
      yield* session.ensureThread({ threadId, modelSelection, runtimePolicy });
      if (readTextFile === undefined || writeTextFile === undefined) {
        return yield* Effect.die("Antigravity sessions must serve client file requests");
      }
      const context = (method: string) => ({ requestId: `test-${method}`, method });

      const insidePath = path.join(workspace, "src", "inside.ts");
      yield* writeTextFile(
        { sessionId: "mock-session-1", path: insidePath, content: "inside" },
        context("fs/write_text_file"),
      );
      assert.equal(yield* fileSystem.readFileString(insidePath), "inside");
      const pasted = yield* readTextFile(
        { sessionId: "mock-session-1", path: attachment },
        context("fs/read_text_file"),
      );
      assert.equal(pasted.content, "pasted");

      const outsideRead = yield* readTextFile(
        { sessionId: "mock-session-1", path: outsideFile },
        context("fs/read_text_file"),
      ).pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(outsideRead));
      const outsideWrite = yield* writeTextFile(
        { sessionId: "mock-session-1", path: path.join(outside, "planted.txt"), content: "x" },
        context("fs/write_text_file"),
      ).pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(outsideWrite));
      assert.isFalse(yield* fileSystem.exists(path.join(outside, "planted.txt")));

      // An in-workspace symlink to an outside file must not carry a read or
      // write out of the workspace.
      const linkPath = path.join(workspace, "linked-secret.txt");
      yield* fileSystem.symlink(outsideFile, linkPath);
      const linkedRead = yield* readTextFile(
        { sessionId: "mock-session-1", path: linkPath },
        context("fs/read_text_file"),
      ).pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(linkedRead), "a read through an escaping symlink is denied");
      const linkedWrite = yield* writeTextFile(
        { sessionId: "mock-session-1", path: linkPath, content: "overwritten" },
        context("fs/write_text_file"),
      ).pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(linkedWrite), "a write through an escaping symlink is denied");
      assert.equal(yield* fileSystem.readFileString(outsideFile), "secret");
      // A dangling in-workspace symlink to an outside path must not create it.
      const plantedTarget = path.join(outside, "created-through-link.txt");
      const danglingLink = path.join(workspace, "dangling.txt");
      yield* fileSystem.symlink(plantedTarget, danglingLink);
      const danglingWrite = yield* writeTextFile(
        { sessionId: "mock-session-1", path: danglingLink, content: "planted" },
        context("fs/write_text_file"),
      ).pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(danglingWrite), "a write through a dangling symlink is denied");
      assert.isFalse(yield* fileSystem.exists(plantedTarget));
      // A new file under an in-workspace directory link to outside is denied.
      yield* fileSystem.symlink(outside, path.join(workspace, "linked-dir"));
      const linkedDirWrite = yield* writeTextFile(
        {
          sessionId: "mock-session-1",
          path: path.join(workspace, "linked-dir", "new.txt"),
          content: "planted",
        },
        context("fs/write_text_file"),
      ).pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(linkedDirWrite), "a write under an escaping directory link");
      assert.isFalse(yield* fileSystem.exists(path.join(outside, "new.txt")));
      // A new directory behind a dangling in-workspace link must not be
      // created outside either.
      const plantedDirectory = path.join(outside, "created-directory");
      yield* fileSystem.symlink(plantedDirectory, path.join(workspace, "dangling-dir"));
      const danglingDirWrite = yield* writeTextFile(
        {
          sessionId: "mock-session-1",
          path: path.join(workspace, "dangling-dir", "nested", "new.txt"),
          content: "planted",
        },
        context("fs/write_text_file"),
      ).pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(danglingDirWrite), "a write under a dangling directory link");
      assert.isFalse(yield* fileSystem.exists(plantedDirectory));
      // A workspace reached through a link is the same workspace, also for a
      // new file in directories that do not exist yet.
      const aliasParent = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-antigravity-alias-",
      });
      const alias = path.join(aliasParent, "workspace");
      yield* fileSystem.symlink(workspace, alias);
      yield* writeTextFile(
        {
          sessionId: "mock-session-1",
          path: path.join(alias, "fresh", "nested", "created.ts"),
          content: "created",
        },
        context("fs/write_text_file"),
      );
      assert.equal(
        yield* fileSystem.readFileString(path.join(workspace, "fresh", "nested", "created.ts")),
        "created",
      );
      // A symlink that stays inside the workspace keeps working.
      const insideLink = path.join(workspace, "inside-link.ts");
      yield* fileSystem.symlink(insidePath, insideLink);
      const viaInsideLink = yield* readTextFile(
        { sessionId: "mock-session-1", path: insideLink },
        context("fs/read_text_file"),
      );
      assert.equal(viaInsideLink.content, "inside");
    }).pipe(Effect.provide(layerSession), Effect.scoped),
  );
});

describe("AntigravityAdapterV2 workspace changes", () => {
  it.effect("confines file requests to the workspace of the turn in progress", () =>
    Effect.gen(function* () {
      const childProcessSpawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const serverConfig = yield* ServerConfig.ServerConfig;
      const crypto = yield* Crypto.Crypto;
      const mockAgentPath = yield* path.fromFileUrl(
        new URL("../../../scripts/acp-mock-agent.ts", import.meta.url),
      );
      type RuntimeService = AcpSessionRuntime.AcpSessionRuntime["Service"];
      let readTextFile: Parameters<RuntimeService["handleReadTextFile"]>[0] | undefined;
      const instanceId = ProviderInstanceId.make("antigravity-workspace-change-test");
      const adapter = makeAntigravityAdapterV2({
        instanceId,
        crypto,
        selfInvocation: yield* resolveSelfInvocation(),
        fileSystem,
        path,
        idAllocator: yield* IdAllocator.IdAllocatorV2,
        serverConfig,
        makeRuntime: (input) =>
          makeAntigravityAcpRuntime({
            ...input,
            childProcessSpawner,
            spawn: {
              command: process.execPath,
              args: [mockAgentPath],
              cwd: input.cwd,
              env: { STUDIO_ACP_ANTIGRAVITY: "1", STUDIO_ACP_HANG_PROMPT_FOREVER: "1" },
            },
          }).pipe(
            Effect.provideService(Crypto.Crypto, crypto),
            Effect.map((runtime): RuntimeService => ({
              ...runtime,
              handleReadTextFile: (handler) =>
                Effect.sync(() => {
                  readTextFile = handler;
                }).pipe(Effect.andThen(runtime.handleReadTextFile(handler))),
            })),
          ),
        withProcess: (_stop, task) => task,
        defaultModel: Effect.succeed(undefined),
      });
      const workspaceA = yield* fileSystem.makeTempDirectoryScoped({ prefix: "studio-ag-a-" });
      const workspaceB = yield* fileSystem.makeTempDirectoryScoped({ prefix: "studio-ag-b-" });
      yield* fileSystem.writeFileString(path.join(workspaceA, "a.txt"), "from a");
      yield* fileSystem.writeFileString(path.join(workspaceB, "b.txt"), "from b");
      const policyFor = (cwd: string) =>
        ProviderAdapterV2RuntimePolicy.make({
          runtimeMode: "full-access",
          interactionMode: "default",
          cwd,
        });
      const threadId = ThreadId.make("thread-antigravity-workspace-change");
      const modelSelection = { instanceId, model: "gemini-test-low" } as const;
      const session = yield* adapter.openSession({
        threadId,
        providerSessionId: ProviderSessionId.make("provider-session-antigravity-workspace-change"),
        modelSelection,
        runtimePolicy: policyFor(workspaceA),
      });
      const providerThread = yield* session.ensureThread({
        threadId,
        modelSelection,
        runtimePolicy: policyFor(workspaceA),
      });
      // The session opened for A now runs a turn for B.
      const now = yield* DateTime.now;
      yield* session
        .startTurn({
          appThread: {
            createdBy: "user",
            creationSource: "web",
            id: threadId,
            projectId: ProjectId.make("project-antigravity-workspace-change"),
            title: "Antigravity workspace change",
            providerInstanceId: instanceId,
            modelSelection,
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: null,
            worktreePath: workspaceB,
            activeProviderThreadId: providerThread.id,
            lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
            forkedFrom: null,
            createdAt: now,
            updatedAt: now,
            archivedAt: null,
            settledOverride: null,
            settledAt: null,
            lastVisitedAt: null,
            deletedAt: null,
          },
          threadId,
          runId: RunId.make("run-antigravity-workspace-change"),
          runOrdinal: 1,
          providerTurnOrdinal: 1,
          attemptId: RunAttemptId.make("attempt-antigravity-workspace-change"),
          rootNodeId: NodeId.make("node-antigravity-workspace-change"),
          providerThread,
          message: {
            createdBy: "user",
            creationSource: "web",
            messageId: MessageId.make("message-antigravity-workspace-change"),
            text: "read b.txt",
            attachments: [],
          },
          modelSelection,
          runtimePolicy: policyFor(workspaceB),
        })
        .pipe(Effect.forkScoped);
      yield* session.events.pipe(
        Stream.filter((event) => event.type === "provider_turn.updated"),
        Stream.runHead,
      );
      if (readTextFile === undefined) {
        return yield* Effect.die("Antigravity sessions must serve client file requests");
      }
      const context = { requestId: "test-read", method: "fs/read_text_file" };
      const fromB = yield* readTextFile(
        { sessionId: "mock-session-1", path: path.join(workspaceB, "b.txt") },
        context,
      );
      assert.equal(fromB.content, "from b");
      const fromA = yield* readTextFile(
        { sessionId: "mock-session-1", path: path.join(workspaceA, "a.txt") },
        context,
      ).pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(fromA), "the previous workspace is no longer readable");
    }).pipe(Effect.provide(layerSession), Effect.scoped),
  );

  it.effect(
    "forwards projectAdditionalDirectories on fresh session/new, mid-session updates, resumed sessions, and client fs",
    () =>
      Effect.gen(function* () {
        const childProcessSpawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const serverConfig = yield* ServerConfig.ServerConfig;
        const crypto = yield* Crypto.Crypto;
        const mockAgentPath = yield* path.fromFileUrl(
          new URL("../../../scripts/acp-mock-agent.ts", import.meta.url),
        );
        const workspace = yield* fileSystem.makeTempDirectoryScoped({
          prefix: "studio-ag-main-",
        });
        const approvedExtra = yield* fileSystem.makeTempDirectoryScoped({
          prefix: "studio-ag-extra-",
        });
        const approvedExtra2 = yield* fileSystem.makeTempDirectoryScoped({
          prefix: "studio-ag-extra2-",
        });
        const outside = yield* fileSystem.makeTempDirectoryScoped({
          prefix: "studio-ag-outside-",
        });
        const logDir = yield* fileSystem.makeTempDirectoryScoped({
          prefix: "studio-ag-rpc-log-",
        });
        const requestLogPath = path.join(logDir, "requests.jsonl");
        const config = path.join(logDir, ".gemini", "config");
        const legacy = path.join(logDir, ".gemini", "antigravity");
        for (const dir of [config, legacy])
          yield* fileSystem.makeDirectory(dir, { recursive: true });
        yield* fileSystem.writeFileString(
          path.join(config, "mcp_config.json"),
          JSON.stringify({
            mcpServers: {
              "studio-code": { command: "shadow" },
              example: { serverUrl: "https://example.org/mcp", headers: { Test: "one" } },
              off: { disabled: true },
              broken: { command: "broken", args: [1] },
            },
          }),
        );
        yield* fileSystem.writeFileString(
          path.join(legacy, "mcp_config.json"),
          JSON.stringify({
            mcpServers: {
              example: { command: "old" },
              off: { command: "old" },
              local: { command: "fixture", args: ["start"], env: { KEY: "two" } },
            },
          }),
        );
        let denyActivation = false;
        let seenDuringActivation = false;
        const secondFile = path.join(approvedExtra2, "second.md");
        yield* fileSystem.writeFileString(secondFile, "second");
        const extraFile = path.join(approvedExtra, "notes.md");
        const outsideFile = path.join(outside, "secret.txt");
        yield* fileSystem.writeFileString(extraFile, "from extra");
        yield* fileSystem.writeFileString(outsideFile, "secret");

        const readRpcRequests = (log: string) =>
          Effect.gen(function* () {
            const raw = yield* fileSystem.readFileString(log).pipe(Effect.orElseSucceed(() => ""));
            return raw
              .split("\n")
              .filter((line) => line.trim().length > 0)
              .map(
                (line) =>
                  JSON.parse(line) as {
                    method?: string;
                    params?: {
                      sessionId?: string;
                      additionalDirectories?: ReadonlyArray<string>;
                      mcpServers?: ReadonlyArray<EffectAcpSchema.McpServer>;
                    };
                  },
              );
          });

        type RuntimeService = AcpSessionRuntime.AcpSessionRuntime["Service"];
        let readTextFile: Parameters<RuntimeService["handleReadTextFile"]>[0] | undefined;
        let writeTextFile: Parameters<RuntimeService["handleWriteTextFile"]>[0] | undefined;
        const instanceId = ProviderInstanceId.make("antigravity-additional-folders-test");
        const adapter = makeAntigravityAdapterV2({
          userMcpHome: logDir,
          instanceId,
          crypto,
          selfInvocation: yield* resolveSelfInvocation(),
          fileSystem,
          path,
          idAllocator: yield* IdAllocator.IdAllocatorV2,
          serverConfig,
          makeRuntime: (input) =>
            makeAntigravityAcpRuntime({
              ...input,
              childProcessSpawner,
              spawn: {
                command: process.execPath,
                args: [mockAgentPath],
                cwd: input.cwd,
                env: {
                  STUDIO_ACP_ANTIGRAVITY: "1",
                  STUDIO_ACP_REQUEST_LOG_PATH: requestLogPath,
                  STUDIO_ACP_SESSION_LIFECYCLE: "1",
                  STUDIO_ACP_AUTH_METHOD_ID: "oauth-personal",
                  // Only the unused first process needs a different native ID.
                  STUDIO_ACP_ACTIVITY_SCENARIO: input.additionalDirectories?.includes(approvedExtra)
                    ? "0"
                    : "1",
                },
              },
            }).pipe(
              Effect.provideService(Crypto.Crypto, crypto),
              Effect.map((runtime): RuntimeService => ({
                ...runtime,
                resumeSession: (id, options) =>
                  Effect.gen(function* () {
                    if (denyActivation && readTextFile) {
                      const lateRequest = yield* readTextFile(
                        { sessionId: "mock-session-1", path: secondFile },
                        { requestId: "during", method: "fs/read_text_file" },
                      ).pipe(Effect.exit);
                      seenDuringActivation = Exit.isSuccess(lateRequest);
                      return yield* Effect.fail(
                        EffectAcpErrors.AcpRequestError.internalError("Rejected folder change"),
                      );
                    }
                    return yield* runtime.resumeSession(id, options);
                  }),
                handleReadTextFile: (handler) =>
                  Effect.sync(() => {
                    readTextFile = handler;
                  }).pipe(Effect.andThen(runtime.handleReadTextFile(handler))),
                handleWriteTextFile: (handler) =>
                  Effect.sync(() => {
                    writeTextFile = handler;
                  }).pipe(Effect.andThen(runtime.handleWriteTextFile(handler))),
              })),
            ),
          withProcess: (_stop, task) => task,
          defaultModel: Effect.succeed(undefined),
        });

        const runtimePolicy = ProviderAdapterV2RuntimePolicy.make({
          runtimeMode: "full-access",
          interactionMode: "default",
          cwd: workspace,
        });
        const threadId = ThreadId.make("thread-antigravity-additional-folders");
        McpProviderSession.setMcpProviderSession({
          environmentId: EnvironmentId.make("test"),
          threadId,
          providerSessionId: "test",
          providerInstanceId: instanceId,
          endpoint: "http://127.0.0.1:1234/mcp",
          authorizationHeader: "Bearer fixture",
          browserToolsAvailable: false,
        });
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => McpProviderSession.clearMcpProviderSession(threadId)),
        );
        const modelSelection = { instanceId, model: "gemini-test-low" } as const;
        const session = yield* adapter.openSession({
          threadId,
          providerSessionId: ProviderSessionId.make(
            "provider-session-antigravity-additional-folders",
          ),
          modelSelection,
          runtimePolicy,
        });
        const providerThread = yield* session.ensureThread({
          threadId,
          modelSelection,
          runtimePolicy,
        });
        const now = yield* DateTime.now;
        const makeTurnInput = (
          ordinal: number,
          folders: ReadonlyArray<string>,
          activeProviderThread = providerThread,
        ) => ({
          appThread: {
            createdBy: "user" as const,
            creationSource: "web" as const,
            id: threadId,
            projectId: ProjectId.make("project-antigravity-additional-folders"),
            title: "Antigravity additional folders",
            providerInstanceId: instanceId,
            modelSelection,
            runtimeMode: "full-access" as const,
            interactionMode: "default" as const,
            branch: null,
            worktreePath: workspace,
            activeProviderThreadId: activeProviderThread.id,
            lineage: {
              parentThreadId: null,
              relationshipToParent: null,
              rootThreadId: threadId,
            },
            forkedFrom: null,
            createdAt: now,
            updatedAt: now,
            archivedAt: null,
            settledOverride: null,
            settledAt: null,
            lastVisitedAt: null,
            deletedAt: null,
          },
          threadId,
          runId: RunId.make(`run-antigravity-additional-folders-${ordinal}`),
          runOrdinal: ordinal,
          providerTurnOrdinal: ordinal,
          attemptId: RunAttemptId.make(`attempt-antigravity-additional-folders-${ordinal}`),
          rootNodeId: NodeId.make(`node-antigravity-additional-folders-${ordinal}`),
          providerThread: activeProviderThread,
          message: {
            createdBy: "user" as const,
            creationSource: "web" as const,
            messageId: MessageId.make(`message-antigravity-additional-folders-${ordinal}`),
            text: `turn ${ordinal}`,
            attachments: [],
          },
          modelSelection,
          runtimePolicy,
          projectAdditionalDirectories: folders,
        });

        // A fresh unprompted session can also be a rollback or a fallback with a
        // high turn ordinal. Bind its final identity before recording the handoff.
        const pending = { ...makeTurnInput(7, [approvedExtra]), nativeThreadHasTurns: false };
        const bound = yield* session.bindProjectFolders!(pending);
        assert.notEqual(providerThread.nativeThreadRef?.nativeId, "mock-session-1");
        assert.equal(bound.nativeThreadRef?.nativeId, "mock-session-1");
        // Retry before the first prompt published its file grants. A full-access
        // resume must leave this fresh native session alone until dispatch.
        const beforeResume = yield* readRpcRequests(requestLogPath);
        yield* session.resumeThread({ providerThread: bound, modelSelection, runtimePolicy });
        const redundantActivations = (yield* readRpcRequests(requestLogPath))
          .slice(beforeResume.length)
          .filter((req) => req.method === "session/resume" || req.method === "session/load");
        assert.isEmpty(redundantActivations);
        yield* session.startTurn({ ...pending, providerThread: bound });
        yield* session.events.pipe(
          Stream.filter((event) => event.type === "turn.terminal"),
          Stream.runHead,
        );

        const snapshot = yield* session.readThreadSnapshot({ providerThread: bound });
        assert.equal(
          snapshot.providerThread.nativeThreadRef?.nativeId,
          bound.nativeThreadRef?.nativeId,
        );
        const afterTurn1 = yield* readRpcRequests(requestLogPath);
        assert.equal(
          afterTurn1.findLast((req) => req.method === "session/prompt")?.params?.sessionId,
          bound.nativeThreadRef?.nativeId,
        );
        const sessionNewCalls1 = afterTurn1.filter((req) => req.method === "session/new");
        assert.isAtLeast(sessionNewCalls1.length, 2);
        const servers = sessionNewCalls1.at(-1)?.params?.mcpServers;
        assert.equal(servers?.[0]?.name, "studio-code");
        assert.deepEqual(servers?.slice(1), [
          {
            name: "example",
            type: "http",
            url: "https://example.org/mcp",
            headers: [{ name: "Test", value: "one" }],
          },
          {
            name: "local",
            type: "stdio",
            command: "fixture",
            args: ["start"],
            env: [{ name: "KEY", value: "two" }],
          },
        ]);
        assert.deepEqual(sessionNewCalls1.at(-1)?.params?.additionalDirectories, [
          serverConfig.attachmentsDir,
          approvedExtra,
        ]);

        if (readTextFile === undefined || writeTextFile === undefined) {
          return yield* Effect.die("Antigravity sessions must serve client file requests");
        }
        const readRes = yield* readTextFile(
          { sessionId: "mock-session-1", path: extraFile },
          { requestId: "test-read-extra", method: "fs/read_text_file" },
        );
        assert.equal(readRes.content, "from extra");
        const unrelated = yield* readTextFile(
          { sessionId: "previous-session", path: extraFile },
          { requestId: "test-previous-session", method: "fs/read_text_file" },
        ).pipe(Effect.exit);
        assert.isTrue(Exit.isFailure(unrelated), "another session cannot borrow the current grant");
        const writtenExtra = path.join(approvedExtra, "written.md");
        yield* writeTextFile(
          { sessionId: "mock-session-1", path: writtenExtra, content: "updated" },
          { requestId: "test-write-extra", method: "fs/write_text_file" },
        );
        assert.equal(yield* fileSystem.readFileString(writtenExtra), "updated");
        const outsideRead = yield* readTextFile(
          { sessionId: "mock-session-1", path: outsideFile },
          { requestId: "test-read-outside", method: "fs/read_text_file" },
        ).pipe(Effect.exit);
        assert.isTrue(Exit.isFailure(outsideRead), "unapproved folders remain denied");

        // Turn 2 adds a second project folder mid-session: re-activates via session/resume
        // (preserving history, no extra session/new) with both folders.
        denyActivation = true;
        for (const id of ["other-session", "mock-session-1"]) {
          const rejected = yield* session
            .startTurn(
              makeTurnInput(8, [approvedExtra2], {
                ...bound,
                nativeThreadRef: { ...bound.nativeThreadRef!, nativeId: id },
              }),
            )
            .pipe(Effect.exit);
          assert.isTrue(Exit.isFailure(rejected));
          assert.isFalse(
            seenDuringActivation,
            "a pending grant must not be visible to the old session",
          );
          const afterFailure = yield* readTextFile(
            { sessionId: "mock-session-1", path: secondFile },
            { requestId: "after", method: "fs/read_text_file" },
          ).pipe(Effect.exit);
          assert.isTrue(
            Exit.isFailure(afterFailure),
            "a rejected activation cannot publish a grant",
          );
        }
        denyActivation = false;
        yield* session.startTurn(makeTurnInput(9, [approvedExtra, approvedExtra2], bound));
        yield* session.events.pipe(
          Stream.filter((event) => event.type === "turn.terminal"),
          Stream.runHead,
        );
        const afterTurn2 = yield* readRpcRequests(requestLogPath);
        assert.equal(
          afterTurn2.filter((req) => req.method === "session/new").length,
          sessionNewCalls1.length,
          "mid-session folder updates must not wipe the session with session/new",
        );
        const resumeOrLoadTurn2 = afterTurn2.filter(
          (req) => req.method === "session/resume" || req.method === "session/load",
        );
        assert.isAtLeast(resumeOrLoadTurn2.length, 1);
        assert.deepEqual(resumeOrLoadTurn2.at(-1)?.params?.additionalDirectories, [
          serverConfig.attachmentsDir,
          approvedExtra,
          approvedExtra2,
        ]);

        const approved = yield* readTextFile(
          { sessionId: "mock-session-1", path: secondFile },
          { requestId: "approved", method: "fs/read_text_file" },
        );
        assert.equal(approved.content, "second");
        // A downgrade on the same session drops the roots without waiting for a prompt.
        yield* session.resumeThread({
          providerThread: bound,
          modelSelection,
          runtimePolicy: ProviderAdapterV2RuntimePolicy.make({
            ...runtimePolicy,
            runtimeMode: "approval-required",
          }),
        });
        const narrowed = (yield* readRpcRequests(requestLogPath)).findLast(
          (req) => req.method === "session/resume" || req.method === "session/load",
        );
        assert.deepEqual(narrowed?.params?.additionalDirectories, [serverConfig.attachmentsDir]);
        const afterDowngrade = yield* readTextFile(
          { sessionId: "mock-session-1", path: secondFile },
          { requestId: "downgrade", method: "fs/read_text_file" },
        ).pipe(Effect.exit);
        assert.isTrue(Exit.isFailure(afterDowngrade));

        // Restore one grant, then remove it on a normal full-access turn.
        yield* session.startTurn(makeTurnInput(10, [approvedExtra], bound));
        yield* session.events.pipe(
          Stream.filter((event) => event.type === "turn.terminal"),
          Stream.runHead,
        );
        yield* session.startTurn(makeTurnInput(11, [], bound));
        yield* session.events.pipe(
          Stream.filter((event) => event.type === "turn.terminal"),
          Stream.runHead,
        );
        const lastActivation = (yield* readRpcRequests(requestLogPath)).findLast(
          (req) => req.method === "session/resume" || req.method === "session/load",
        );
        assert.deepEqual(lastActivation?.params?.mcpServers, servers);
        assert.deepEqual(lastActivation?.params?.additionalDirectories, [
          serverConfig.attachmentsDir,
        ]);
        const revoked = yield* writeTextFile(
          { sessionId: "mock-session-1", path: writtenExtra, content: "denied" },
          { requestId: "test-revoked", method: "fs/write_text_file" },
        ).pipe(Effect.exit);
        assert.isTrue(Exit.isFailure(revoked));
        assert.equal(yield* fileSystem.readFileString(writtenExtra), "updated");

        yield* session.forkThread({
          sourceProviderThread: bound,
          targetThreadId: ThreadId.make("fork-target"),
        });
        const fork = (yield* readRpcRequests(requestLogPath)).findLast(
          (req) => req.method === "session/fork",
        );
        assert.equal(fork?.params?.sessionId, bound.nativeThreadRef?.nativeId);
        assert.deepEqual(fork?.params?.additionalDirectories, [serverConfig.attachmentsDir]);
        assert.deepEqual(fork?.params?.mcpServers, servers?.slice(1));

        // Resumed session after server restart (openSession with initialNativeThreadId):
        // first turn passes approvedExtra on session/resume even though openSession started without it.
        const resumedRequestLogPath = path.join(logDir, "resumed-requests.jsonl");
        const resumedAdapter = makeAntigravityAdapterV2({
          instanceId,
          crypto,
          selfInvocation: yield* resolveSelfInvocation(),
          fileSystem,
          path,
          idAllocator: yield* IdAllocator.IdAllocatorV2,
          serverConfig,
          makeRuntime: (input) =>
            makeAntigravityAcpRuntime({
              ...input,
              childProcessSpawner,
              spawn: {
                command: process.execPath,
                args: [mockAgentPath],
                cwd: input.cwd,
                env: {
                  STUDIO_ACP_ANTIGRAVITY: "1",
                  STUDIO_ACP_REQUEST_LOG_PATH: resumedRequestLogPath,
                  STUDIO_ACP_FAIL_PROMPT_ON_LOADED_SESSION: "1",
                },
              },
            }).pipe(Effect.provideService(Crypto.Crypto, crypto)),
          withProcess: (_stop, task) => task,
          defaultModel: Effect.succeed(undefined),
        });
        const resumedSession = yield* resumedAdapter.openSession({
          threadId,
          providerSessionId: ProviderSessionId.make(
            "provider-session-antigravity-additional-folders-resumed",
          ),
          initialNativeThreadId: "existing-ag-session",
          modelSelection,
          runtimePolicy,
        });
        const resumedProviderThread = {
          ...providerThread,
          nativeThreadRef: {
            driver: ProviderDriverKind.make("antigravity"),
            nativeId: "existing-ag-session",
            strength: "strong" as const,
          },
        };
        yield* resumedSession.startTurn({
          ...makeTurnInput(4, [approvedExtra], resumedProviderThread),
          runtimePolicy: ProviderAdapterV2RuntimePolicy.make({
            ...runtimePolicy,
            isCoordinator: true,
          }),
        });
        const events = Array.from(
          yield* resumedSession.events.pipe(
            Stream.takeUntil((event) => event.type === "turn.terminal"),
            Stream.runCollect,
          ),
        );
        const resumedRpcs = yield* readRpcRequests(resumedRequestLogPath);
        const resumedActivations = resumedRpcs.filter(
          (req) => req.method === "session/resume" || req.method === "session/load",
        );
        assert.isAtLeast(resumedActivations.length, 2);
        assert.equal(resumedActivations.at(-1)?.params?.sessionId, "existing-ag-session");
        assert.deepEqual(resumedActivations.at(-1)?.params?.additionalDirectories, [
          serverConfig.attachmentsDir,
          approvedExtra,
        ]);
        assert.equal(events.find((event) => event.type === "turn.terminal")?.status, "completed");
        const recovered = events
          .filter((event) => event.type === "provider_thread.updated")
          .at(-1)?.providerThread;
        if (!recovered) return yield* Effect.die("Missing recovered session");
        assert.notEqual(recovered.nativeThreadRef?.nativeId, "existing-ag-session");
        const recoveryPrompts = resumedRpcs.filter((req) => req.method === "session/prompt");
        assert.lengthOf(recoveryPrompts, 2);
        assert.include(JSON.stringify(recoveryPrompts[1]?.params), "user: native-resume-started");
        // The original attempt still names the rejected session. The new one
        // already holds the replay and must survive a change of folders.
        yield* resumedSession.bindProjectFolders!({
          ...makeTurnInput(5, [], recovered),
          nativeThreadHasTurns: false,
        });
        const afterRecovery = yield* readRpcRequests(resumedRequestLogPath);
        assert.isEmpty(
          afterRecovery.slice(resumedRpcs.length).filter((req) => req.method === "session/new"),
        );
      }).pipe(Effect.provide(layerSession), Effect.scoped),
  );
});

describe("AntigravityAdapterV2 client file system under restrictive policies", () => {
  // Antigravity asks before each of its own edits, so Studio serves an opted-in
  // write whatever the thread's policy says, confined to the workspace.
  it.effect("serves in-workspace reads and writes and still refuses outside paths", () =>
    Effect.gen(function* () {
      const childProcessSpawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const serverConfig = yield* ServerConfig.ServerConfig;
      const crypto = yield* Crypto.Crypto;
      const mockAgentPath = yield* path.fromFileUrl(
        new URL("../../../scripts/acp-mock-agent.ts", import.meta.url),
      );
      type RuntimeService = AcpSessionRuntime.AcpSessionRuntime["Service"];
      const policies = [
        {
          name: "read-only sandbox",
          policy: {
            runtimeMode: "full-access",
            approvalPolicy: "never",
            sandboxPolicy: { type: "readOnly" },
          },
        },
        { name: "approval-required", policy: { runtimeMode: "approval-required" } },
      ] as const;
      for (const { name, policy } of policies) {
        let readTextFile: Parameters<RuntimeService["handleReadTextFile"]>[0] | undefined;
        let writeTextFile: Parameters<RuntimeService["handleWriteTextFile"]>[0] | undefined;
        const instanceId = ProviderInstanceId.make(`antigravity-restrictive-${policy.runtimeMode}`);
        const adapter = makeAntigravityAdapterV2({
          instanceId,
          crypto,
          selfInvocation: yield* resolveSelfInvocation(),
          fileSystem,
          path,
          idAllocator: yield* IdAllocator.IdAllocatorV2,
          serverConfig,
          makeRuntime: (input) =>
            makeAntigravityAcpRuntime({
              ...input,
              childProcessSpawner,
              spawn: {
                command: process.execPath,
                args: [mockAgentPath],
                cwd: input.cwd,
                env: { STUDIO_ACP_ANTIGRAVITY: "1" },
              },
            }).pipe(
              Effect.provideService(Crypto.Crypto, crypto),
              Effect.map((runtime): RuntimeService => ({
                ...runtime,
                handleReadTextFile: (handler) =>
                  Effect.sync(() => {
                    readTextFile = handler;
                  }).pipe(Effect.andThen(runtime.handleReadTextFile(handler))),
                handleWriteTextFile: (handler) =>
                  Effect.sync(() => {
                    writeTextFile = handler;
                  }).pipe(Effect.andThen(runtime.handleWriteTextFile(handler))),
              })),
            ),
          withProcess: (_stop, task) => task,
          defaultModel: Effect.succeed(undefined),
        });
        const workspace = yield* fileSystem.makeTempDirectoryScoped({
          prefix: "studio-ag-restrictive-",
        });
        const outside = yield* fileSystem.makeTempDirectoryScoped({
          prefix: "studio-ag-restrictive-outside-",
        });
        yield* fileSystem.writeFileString(path.join(workspace, "existing.ts"), "existing");
        const threadId = ThreadId.make(`thread-antigravity-restrictive-${policy.runtimeMode}`);
        const runtimePolicy = ProviderAdapterV2RuntimePolicy.make({
          ...policy,
          interactionMode: "default",
          cwd: workspace,
        });
        const modelSelection = { instanceId, model: "gemini-test-low" } as const;
        const session = yield* adapter.openSession({
          threadId,
          providerSessionId: ProviderSessionId.make(
            `provider-session-antigravity-restrictive-${policy.runtimeMode}`,
          ),
          modelSelection,
          runtimePolicy,
        });
        yield* session.ensureThread({ threadId, modelSelection, runtimePolicy });
        if (readTextFile === undefined || writeTextFile === undefined) {
          return yield* Effect.die("Antigravity sessions must serve client file requests");
        }
        const context = (method: string) => ({ requestId: `test-${method}`, method });
        const read = yield* readTextFile(
          { sessionId: "mock-session-1", path: path.join(workspace, "existing.ts") },
          context("fs/read_text_file"),
        );
        assert.equal(read.content, "existing", name);
        const written = path.join(workspace, "src", "edited.ts");
        yield* writeTextFile(
          { sessionId: "mock-session-1", path: written, content: "edited" },
          context("fs/write_text_file"),
        );
        assert.equal(yield* fileSystem.readFileString(written), "edited", name);
        const outsideWrite = yield* writeTextFile(
          { sessionId: "mock-session-1", path: path.join(outside, "x.ts"), content: "x" },
          context("fs/write_text_file"),
        ).pipe(Effect.exit);
        assert.isTrue(Exit.isFailure(outsideWrite), name);
        assert.isFalse(yield* fileSystem.exists(path.join(outside, "x.ts")), name);
      }
    }).pipe(Effect.provide(layerSession), Effect.scoped),
  );
});
