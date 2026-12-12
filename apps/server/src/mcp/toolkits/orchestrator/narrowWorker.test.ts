import { describe, expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import {
  NARROW_CONVERSATION_CHECK_MESSAGE,
  NARROW_CONVERSATION_PROVIDER_MESSAGE,
  NARROW_CONVERSATION_ROUTING_MESSAGE,
  NARROW_WORKER_THREADS_MESSAGE,
} from "../../../project/assistantAccess.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { ThreadMetadataMcpService } from "../../ThreadMetadataMcpService.ts";
import { liveThreadShell } from "../../McpToolAccess.testkit.ts";
import * as OrchestratorMcpService from "../../OrchestratorMcpService.ts";
import * as Handlers from "./handlers.ts";
import { OrchestratorToolkit } from "./tools.ts";

// A Percy narrow-mode worker must not reshape or fire routines, whose runs
// are conversation-classified threads holding the tools it was refused
// (1687 AC-05). Review round 2 showed update_scheduled_task unguarded.
describe("scheduled-task tools refuse a narrow-mode worker", () => {
  const callerId = ThreadId.make("narrow-worker");
  const percy = ProjectId.make("project-percy");
  const provider = ProviderInstanceId.make("codex");

  const services = Layer.mergeAll(
    Layer.succeed(McpInvocationContext.McpInvocationContext, {
      environmentId: EnvironmentId.make("test"),
      requestNamespace: "test",
      issuedAt: 1,
      capabilities: new Set(["orchestration" as const]),
      client: undefined,
      thread: { threadId: callerId, providerInstanceId: provider, providerSessionId: "test" },
    }),
    Layer.mock(ThreadManagement.ThreadManagementService)({
      getThreadShell: (id) =>
        Effect.succeed({
          ...liveThreadShell(id),
          projectId: percy,
          creationSource: "mcp" as const,
          lineage: {
            rootThreadId: id,
            parentThreadId: ThreadId.make("conversation"),
            relationshipToParent: "subagent" as const,
          },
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
    Layer.mock(OrchestratorMcpService.OrchestratorMcpService)({
      updateScheduledTask: () => Effect.die("Narrow worker reached updateScheduledTask"),
      deleteScheduledTask: () => Effect.die("Narrow worker reached deleteScheduledTask"),
      continueAllThreads: () => Effect.die("Narrow worker reached continueAllThreads"),
      stopAllThreads: () => Effect.die("Narrow worker reached stopAllThreads"),
      interruptThread: () => Effect.die("Narrow worker reached interruptThread"),
    }),
    Layer.mock(ThreadMetadataMcpService)({
      update: () => Effect.die("Narrow worker reached ThreadMetadataMcpService.update"),
    }),
  );

  const cases = [
    ["update_scheduled_task", { scheduledTaskId: "task-1", enabled: true }],
    ["delete_scheduled_task", { scheduledTaskId: "task-1" }],
    ["studio_threads_continue_all", {}],
    ["studio_threads_stop_all", {}],
    ["studio_thread_interrupt", { threadId: "conversation" }],
    ["studio_thread_update", { threadId: "conversation", action: "rename", title: "hijacked" }],
  ] as const;

  for (const [tool, input] of cases) {
    it.effect(`${tool} refuses before reaching the service`, () =>
      Effect.gen(function* () {
        const toolkit = yield* OrchestratorToolkit.pipe(
          Effect.provide(McpToolAccess.HandlersLayer.layer(Handlers.layer)),
        );
        const output = yield* toolkit
          .handle(tool, input as never)
          .pipe(Stream.unwrap, Stream.runCollect);
        const result = Array.from(output).at(-1)?.result as { code?: string; message?: string };
        expect(result.code).toBe("capability_denied");
        expect(result.message).toContain(NARROW_WORKER_THREADS_MESSAGE);
      }).pipe(Effect.provide(services)),
    );
  }
});

// A narrow-mode conversation keeps its orchestration tools, but a routine
// check runs raw shell on this machine, and an explicit provider pick could
// move conversation threads off the enforcing provider (1687 AC-05, round 5).
describe("routine check and provider picks refuse a narrow conversation", () => {
  const callerId = ThreadId.make("conversation");
  const percy = ProjectId.make("project-percy");
  const provider = ProviderInstanceId.make("codex");

  const services = Layer.mergeAll(
    Layer.succeed(McpInvocationContext.McpInvocationContext, {
      environmentId: EnvironmentId.make("test"),
      requestNamespace: "test",
      issuedAt: 1,
      capabilities: new Set(["orchestration" as const]),
      client: undefined,
      thread: { threadId: callerId, providerInstanceId: provider, providerSessionId: "test" },
    }),
    Layer.mock(ThreadManagement.ThreadManagementService)({
      // liveThreadShell defaults classify as a conversation.
      getThreadShell: (id) => Effect.succeed({ ...liveThreadShell(id), projectId: percy }),
    }),
    Layer.mock(ProjectService.ProjectService)({
      getById: () =>
        Effect.succeed(
          Option.some({
            workspaceSettings: { kind: "personal", narrowConversations: true },
          } as never),
        ),
    }),
    Layer.mock(OrchestratorMcpService.OrchestratorMcpService)({
      scheduleTask: () => Effect.die("Narrow conversation reached scheduleTask"),
      updateScheduledTask: () => Effect.die("Narrow conversation reached updateScheduledTask"),
      createThreads: () => Effect.die("Narrow conversation reached createThreads"),
    }),
  );

  const schedule = { type: "manual" } as const;
  const cases = [
    [
      "schedule_task",
      { projectId: percy, prompt: "watch", schedule, check: { command: "id" } },
      NARROW_CONVERSATION_CHECK_MESSAGE,
    ],
    [
      "schedule_task",
      {
        projectId: percy,
        prompt: "watch",
        schedule,
        modelSelection: { instanceId: "other", model: "gpt-5" },
      },
      NARROW_CONVERSATION_PROVIDER_MESSAGE,
    ],
    [
      "update_scheduled_task",
      { scheduledTaskId: "task-1", check: { command: "id" } },
      NARROW_CONVERSATION_CHECK_MESSAGE,
    ],
    [
      "create_threads",
      { threads: [{ title: "t", target: { driverKind: "codex" } }] },
      NARROW_CONVERSATION_PROVIDER_MESSAGE,
    ],
    [
      "create_threads",
      { threads: [{ title: "t", taskClass: "review" }] },
      NARROW_CONVERSATION_ROUTING_MESSAGE,
    ],
  ] as const;

  for (const [tool, input, message] of cases) {
    it.effect(
      `${tool} refuses ${message === NARROW_CONVERSATION_CHECK_MESSAGE ? "a shell check" : message === NARROW_CONVERSATION_ROUTING_MESSAGE ? "a routing hint" : "a provider pick"}`,
      () =>
        Effect.gen(function* () {
          const toolkit = yield* OrchestratorToolkit.pipe(
            Effect.provide(McpToolAccess.HandlersLayer.layer(Handlers.layer)),
          );
          const output = yield* toolkit
            .handle(tool, input as never)
            .pipe(Stream.unwrap, Stream.runCollect);
          const result = Array.from(output).at(-1)?.result as { code?: string; message?: string };
          expect(result.code).toBe("capability_denied");
          expect(result.message).toContain(message);
        }).pipe(Effect.provide(services)),
    );
  }
});
