import {
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@specweave-studio/contracts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { describe, expect, it } from "@effect/vitest";
import * as Threads from "../../../orchestration-v2/ThreadManagementService.ts";
import {
  NARROW_CONVERSATION_CHECK_MESSAGE,
  NARROW_CONVERSATION_PROVIDER_MESSAGE,
  NARROW_WORKER_FORK_MESSAGE,
  NARROW_WORKER_THREADS_MESSAGE,
} from "../../../project/assistantAccess.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as ScheduledTasks from "../../../scheduledTasks/ScheduledTaskService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { liveThreadShell } from "../../McpToolAccess.testkit.ts";
import { layer as handlers } from "./handlers.ts";
import { ThreadToolkit } from "./tools.ts";

// In a narrow-mode personal project, a worker holds no thread control and a
// conversation never moves itself onto another provider (1687 AC-05, round 5).
describe("thread tools in a narrow personal project", () => {
  const percy = ProjectId.make("project-percy");
  const provider = ProviderInstanceId.make("codex");
  const workerLineage = (id: ThreadId) => ({
    creationSource: "mcp" as const,
    lineage: {
      rootThreadId: id,
      parentThreadId: ThreadId.make("conversation"),
      relationshipToParent: "subagent" as const,
    },
  });

  const harness = (callerId: ThreadId, callerIsWorker: boolean) => {
    const shell = (id: ThreadId) => ({
      ...liveThreadShell(id),
      projectId: percy,
      ...(callerIsWorker && id === callerId ? workerLineage(id) : {}),
      ...(id === ("worker" as string) ? workerLineage(id) : {}),
      ...(id === ("fork" as string)
        ? { parentThreadId: ThreadId.make("parent"), relationshipToParent: "fork" as const }
        : {}),
    });
    const dispatched: unknown[] = [];
    const services = Layer.mergeAll(
      NodeCrypto.layer,
      Layer.succeed(McpInvocationContext.McpInvocationContext, {
        environmentId: EnvironmentId.make("test"),
        requestNamespace: "test",
        issuedAt: 1,
        capabilities: new Set(["orchestration" as const]),
        client: undefined,
        thread: { threadId: callerId, providerInstanceId: provider, providerSessionId: "test" },
      }),
      Layer.mock(Threads.ThreadManagementService)({
        getThreadShell: (id) => Effect.succeed(shell(id)),
        getProjectThreadRecords: ((input: { threadId: ThreadId }) =>
          Effect.succeed({ thread: shell(input.threadId), messages: [], runs: [] })) as never,
        dispatch: (command) =>
          Effect.sync(() => {
            dispatched.push(command);
            return { sequence: 1 } as never;
          }),
      }),
      Layer.mock(ProjectService.ProjectService)({
        getById: () =>
          Effect.succeed(
            Option.some({
              workspaceSettings: { kind: "personal", narrowConversations: true },
            } as never),
          ),
      }),
      Layer.mock(ScheduledTasks.ScheduledTaskService)({
        list: () =>
          Effect.succeed({
            tasks: [
              { id: "routine-with-check", projectId: percy, check: { command: "true" } },
              { id: "routine-without-check", projectId: percy, check: null },
            ],
          } as never),
      }),
    );
    const call = (tool: never, input: never) =>
      Effect.gen(function* () {
        const toolkit = yield* ThreadToolkit.pipe(
          Effect.provide(McpToolAccess.HandlersLayer.layer(handlers)),
        );
        const output = yield* toolkit.handle(tool, input).pipe(Stream.unwrap, Stream.runCollect);
        return Array.from(output).at(-1)?.result as unknown as {
          code?: string;
          message?: string;
        };
      }).pipe(Effect.provide(services));
    return { call, dispatched };
  };

  // Forking a delegate_task worker would mint a conversation on the worker's
  // full-shell provider, steered by the narrow conversation (round 7).
  it.effect("studio_thread_fork refuses forking a narrow project's worker", () => {
    const { call, dispatched } = harness(ThreadId.make("conversation"), false);
    return Effect.gen(function* () {
      const result = yield* call(
        "studio_thread_fork" as never,
        { threadId: "worker", sourcePoint: { type: "latest_stable" } } as never,
      );
      expect(result.code).toBe("capability_denied");
      expect(result.message).toContain(NARROW_WORKER_FORK_MESSAGE);
      expect(dispatched).toHaveLength(0);
    });
  });

  it.effect("studio_thread_fork keeps a conversation forking a conversation", () => {
    const { call, dispatched } = harness(ThreadId.make("conversation"), false);
    return Effect.gen(function* () {
      const result = yield* call(
        "studio_thread_fork" as never,
        { threadId: "conversation", sourcePoint: { type: "latest_stable" } } as never,
      );
      expect(result.code).toBeUndefined();
      expect(dispatched).toHaveLength(1);
    });
  });

  it.effect("studio_thread_merge_back refuses a narrow worker", () => {
    const { call } = harness(ThreadId.make("narrow-worker"), true);
    return Effect.gen(function* () {
      const result = yield* call(
        "studio_thread_merge_back" as never,
        {
          targetThreadId: "parent",
          sourceThreadId: "fork",
          sourcePoint: { type: "latest_stable" },
        } as never,
      );
      expect(result.code).toBe("capability_denied");
      expect(result.message).toContain(NARROW_WORKER_THREADS_MESSAGE);
    });
  });

  it.effect("studio_thread_configure refuses a conversation's provider change", () => {
    const { call } = harness(ThreadId.make("conversation"), false);
    return Effect.gen(function* () {
      const result = yield* call(
        "studio_thread_configure" as never,
        {
          threadId: "conversation",
          modelSelection: { instanceId: "other", model: "gpt-5" },
        } as never,
      );
      expect(result.code).toBe("capability_denied");
      expect(result.message).toContain(NARROW_CONVERSATION_PROVIDER_MESSAGE);
    });
  });

  it.effect("studio_thread_configure keeps same-provider model changes", () => {
    const { call, dispatched } = harness(ThreadId.make("conversation"), false);
    return Effect.gen(function* () {
      const result = yield* call(
        "studio_thread_configure" as never,
        {
          threadId: "conversation",
          modelSelection: { instanceId: "codex", model: "gpt-6" },
        } as never,
      );
      expect(result.code).toBeUndefined();
      expect(dispatched).toHaveLength(1);
    });
  });

  // A pre-existing check command would still run on this machine's shell
  // when the routine fires (round 6).
  it.effect("run_scheduled_task_now refuses a routine that kept a check", () => {
    const { call } = harness(ThreadId.make("conversation"), false);
    return Effect.gen(function* () {
      const result = yield* call(
        "run_scheduled_task_now" as never,
        { taskId: "routine-with-check" } as never,
      );
      expect(result.code).toBe("capability_denied");
      expect(result.message).toContain(NARROW_CONVERSATION_CHECK_MESSAGE);
    });
  });
});
