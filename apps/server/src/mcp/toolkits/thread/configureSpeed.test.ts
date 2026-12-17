import {
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type ServerProvider,
} from "@specweave-studio/contracts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { describe, expect, it } from "@effect/vitest";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as Threads from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ProviderRegistry from "../../../provider/ProviderRegistry.ts";
import * as ScheduledTasks from "../../../scheduledTasks/ScheduledTaskService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { liveThreadShell } from "../../McpToolAccess.testkit.ts";
import { layer as handlers } from "./handlers.ts";
import { ThreadToolkit } from "./tools.ts";

// studio_thread_configure checks a named speed as delegate_task does (1907 AC-04).
describe("studio_thread_configure speed check", () => {
  const codex = ProviderInstanceId.make("codex");
  const claude = ProviderInstanceId.make("claudeAgent");
  const model = (slug: string, tiers: string[]) => ({
    slug,
    name: slug,
    isCustom: false,
    capabilities: {
      optionDescriptors: [
        {
          id: "serviceTier",
          type: "select" as const,
          label: "Speed",
          options: tiers.map((id) => ({ id, label: id })),
        },
      ],
    },
  });
  const providers = [
    {
      instanceId: codex,
      driver: "codex",
      models: [
        model("gpt-6.3-astra", ["default", "priority"]),
        model("gpt-6.2-sol", ["default", "priority", "ultrafast"]),
        { slug: "gpt-6-luna", name: "Luna", isCustom: false, capabilities: null },
      ],
    },
    {
      instanceId: claude,
      driver: "claudeAgent",
      models: [
        {
          slug: "claude-opus-5-5",
          name: "Opus",
          isCustom: false,
          capabilities: {
            optionDescriptors: [
              {
                id: "effort",
                type: "select",
                label: "Effort",
                options: [
                  { id: "high", label: "High" },
                  { id: "max", label: "Max" },
                ],
              },
            ],
          },
        },
      ],
    },
  ] as unknown as ReadonlyArray<ServerProvider>;

  const configure = (modelSelection: unknown) => {
    const threadId = ThreadId.make("target");
    const shell = {
      ...liveThreadShell(threadId),
      runtimeMode: "approval-required" as const,
      projectId: ProjectId.make("code"),
    };
    const dispatched: unknown[] = [];
    const services = Layer.mergeAll(
      NodeCrypto.layer,
      Layer.mock(ProjectService.ProjectService)({
        getById: () =>
          Effect.succeed(Option.some({ workspaceSettings: { kind: "code" } } as never)),
      }),
      Layer.succeed(McpInvocationContext.McpInvocationContext, {
        environmentId: EnvironmentId.make("test"),
        requestNamespace: "test",
        issuedAt: 1,
        capabilities: new Set(["orchestration" as const]),
        client: undefined,
        thread: undefined,
      }),
      Layer.mock(Threads.ThreadManagementService)({
        getThreadShell: () => Effect.succeed(shell),
        getProjectThreadRecords: (() =>
          Effect.succeed({ thread: shell, messages: [], runs: [] })) as never,
        dispatch: (command) =>
          Effect.sync(() => {
            dispatched.push(command);
            return { sequence: 1 } as never;
          }),
      }),
      Layer.mock(ProviderRegistry.ProviderRegistry)({ getProviders: Effect.succeed(providers) }),
      Layer.mock(ScheduledTasks.ScheduledTaskService)({}),
    );
    return Effect.gen(function* () {
      const toolkit = yield* ThreadToolkit.pipe(
        Effect.provide(McpToolAccess.HandlersLayer.layer(handlers)),
      );
      const output = yield* toolkit
        .handle("studio_thread_configure", { threadId, modelSelection } as never)
        .pipe(Stream.unwrap, Stream.runCollect);
      const result = Array.from(output).at(-1)?.result as { code?: string; message?: string };
      return { result, dispatched };
    }).pipe(Effect.provide(services));
  };

  it.effect("refuses Ultrafast on a model that lists only Fast and saves nothing", () =>
    Effect.gen(function* () {
      const { result, dispatched } = yield* configure({
        instanceId: codex,
        model: "gpt-6.3-astra",
        options: [{ id: "serviceTier", value: "ultrafast" }],
      });
      expect(result).toMatchObject({
        code: "invalid_request",
        message: 'Codex speed "ultrafast" is unavailable for gpt-6.3-astra on codex.',
      });
      expect(dispatched).toEqual([]);
    }),
  );

  it.effect("saves Ultrafast unchanged on a model that lists it", () =>
    Effect.gen(function* () {
      const selection = {
        instanceId: codex,
        model: "gpt-6.2-sol",
        options: [{ id: "serviceTier", value: "ultrafast" }],
      };
      const { result, dispatched } = yield* configure(selection);
      expect(result).toMatchObject({ sequence: 1 });
      expect(dispatched).toMatchObject([{ modelSelection: selection }]);
    }),
  );

  it.effect("saves a listed option on a non-Codex model and refuses an unknown one", () =>
    Effect.gen(function* () {
      const selection = {
        instanceId: claude,
        model: "claude-opus-5-5",
        options: [{ id: "effort", value: "max" }],
      };
      const saved = yield* configure(selection);
      expect(saved.result).toMatchObject({ sequence: 1 });
      expect(saved.dispatched).toMatchObject([{ modelSelection: selection }]);
      const refused = yield* configure({
        ...selection,
        options: [{ id: "serviceTier", value: "ultrafast" }],
      });
      expect(refused.result).toMatchObject({ code: "invalid_request" });
      expect(refused.dispatched).toEqual([]);
    }),
  );

  it.effect("refuses a faster speed named beside Standard on a model with no speed choice", () =>
    Effect.gen(function* () {
      const { result, dispatched } = yield* configure({
        instanceId: codex,
        model: "gpt-6-luna",
        options: [
          { id: "serviceTier", value: "ultrafast" },
          { id: "serviceTier", value: "default" },
        ],
      });
      expect(result).toMatchObject({ code: "invalid_request" });
      expect(dispatched).toEqual([]);
    }),
  );
});
