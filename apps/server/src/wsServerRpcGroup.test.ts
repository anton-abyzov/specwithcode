// @effect-diagnostics nodeBuiltinImport:off -- reads ws.ts as text to check it serves this group.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { describe, expect, it } from "@effect/vitest";
import {
  AuthAdministrativeScopes,
  type CardAnswerProvenance,
  CommandId,
  type ScheduledTaskUpsertInput,
  ScheduledTaskId,
  WS_METHODS,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import * as RpcTest from "effect/rpc/RpcTest";

import * as RpcAuthorization from "./auth/RpcAuthorization.ts";
import { rpcDeadlineLayer } from "./observability/RpcDeadline.ts";
import { rpcInstrumentationLayer } from "./observability/RpcInstrumentation.ts";
import {
  RESERVED_COMMAND_ID_MESSAGE,
  RESERVED_COMMAND_ID_REFUSALS,
  ReservedCommandIds,
  reservedCommandIdsLayer,
} from "./orchestration-v2/CardAnswerIntake.ts";
import * as ScheduledTaskRpc from "./scheduledTasks/ScheduledTaskRpc.ts";
import { ScheduledTaskService } from "./scheduledTasks/ScheduledTaskService.ts";
import { ServerWsRpcGroup } from "./wsServerRpcGroup.ts";

type ServedTag = typeof ServerWsRpcGroup extends RpcGroup.RpcGroup<infer R> ? R["_tag"] : never;
type RoutineTag = typeof WS_METHODS.scheduledTasksUpsert | typeof WS_METHODS.scheduledTasksRunNow;
const ROUTINE_TAGS: ReadonlySet<string> = new Set([
  WS_METHODS.scheduledTasksUpsert,
  WS_METHODS.scheduledTasksRunNow,
]);
// The served group cut down to the two routine calls, middleware and all, so
// the client needs only their handlers.
const RoutineCalls = ServerWsRpcGroup.omit(
  ...([...ServerWsRpcGroup.requests.keys()].filter((tag) => !ROUTINE_TAGS.has(tag)) as Array<
    Exclude<ServedTag, RoutineTag>
  >),
);

describe("the group /ws serves (1550 AC-05)", () => {
  it("is the group ws.ts hands to the RPC server", () => {
    const source = NodeFS.readFileSync(NodePath.join(import.meta.dirname, "ws.ts"), "utf8");
    expect(source).toContain('import { ServerWsRpcGroup } from "./wsServerRpcGroup.ts";');
    expect(source).toContain("RpcServer.make(ServerWsRpcGroup, WS_RPC_SERVER_OPTIONS)");
    expect(source).toContain("CardAnswerIntake.reservedCommandIdsLayer");
    // No second definition in ws.ts that could drop the middleware.
    expect(source).not.toMatch(/const ServerWsRpcGroup\b/);
  });

  it("installs the reserved command id middleware on every call", () => {
    const missing = [...ServerWsRpcGroup.requests.values()]
      .filter((rpc) => !rpc.middlewares.has(ReservedCommandIds))
      .map((rpc) => rpc._tag);
    expect(missing).toEqual([]);
    for (const tag of Object.keys(RESERVED_COMMAND_ID_REFUSALS))
      expect(
        ServerWsRpcGroup.requests.get(tag as never)?.middlewares.has(ReservedCommandIds),
        tag,
      ).toBe(true);
  });

  it.effect(
    "refuses a server: id on a routine save and run whose handlers register on another group",
    () =>
      Effect.gen(function* () {
        const reached: Array<string> = [];
        const by: CardAnswerProvenance = { presence: "person", route: "own-app" };
        const savedBy: Array<CardAnswerProvenance | undefined> = [];
        // The real handlers, registered as ws.ts registers them, on a mock service.
        const handlers = ScheduledTaskRpc.layerRpcHandlers(
          AuthAdministrativeScopes,
          Effect.succeed(by),
        ).pipe(
          Layer.provide(
            Layer.mock(ScheduledTaskService)({
              upsert: (_input, options) =>
                Effect.sync(() => {
                  reached.push("upsert");
                  savedBy.push(options?.savedBy);
                  return { task: {} as never };
                }),
              runNow: (_input, options) =>
                Effect.sync(() => {
                  reached.push("run");
                  savedBy.push(options?.ranBy);
                  return { task: {} as never };
                }),
            }),
          ),
        );
        const client = yield* RpcTest.makeClient(RoutineCalls).pipe(
          Effect.provide(
            Layer.mergeAll(
              handlers,
              RpcAuthorization.layer(AuthAdministrativeScopes),
              rpcDeadlineLayer,
              rpcInstrumentationLayer,
              reservedCommandIdsLayer,
            ),
          ),
        );
        const upsert = (commandId: string) =>
          client[WS_METHODS.scheduledTasksUpsert]({
            commandId: CommandId.make(commandId),
            title: "Synthetic routine",
            prompt: "Say hello.",
            enabled: true,
            projectId: "project-1",
            schedule: { type: "manual" },
            workspaceStrategy: { type: "root" },
            modelSelection: { instanceId: "codex", model: "fixture" },
            runtimeMode: "auto",
            interactionMode: "default",
          } as unknown as ScheduledTaskUpsertInput);
        const runNow = (commandId: string) =>
          client[WS_METHODS.scheduledTasksRunNow]({
            id: ScheduledTaskId.make("task-1"),
            commandId: CommandId.make(commandId),
          });
        const messageOf = (exit: Exit.Exit<unknown, unknown>) => {
          const error = Exit.findErrorOption(exit);
          return error._tag === "None" ? null : String((error.value as Error).message);
        };
        expect(messageOf(yield* Effect.exit(upsert("server:forged")))).toBe(
          RESERVED_COMMAND_ID_MESSAGE,
        );
        expect(messageOf(yield* Effect.exit(runNow("server:forged")))).toBe(
          RESERVED_COMMAND_ID_MESSAGE,
        );
        expect(reached).toEqual([]);
        yield* upsert("client:1");
        yield* runNow("client:1");
        expect(reached).toEqual(["upsert", "run"]);
        // Each carries the session's own provenance (1550 AC-10).
        expect(savedBy).toEqual([by, by]);
      }),
  );
});
