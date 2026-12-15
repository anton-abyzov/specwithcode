import { expect, it } from "@effect/vitest";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  CommandId,
  MessageId,
  ORCHESTRATION_V2_WS_METHODS,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  WsRpcGroup,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as RpcTest from "effect/rpc/RpcTest";
import * as RpcAuthorization from "./RpcAuthorization.ts";

const launch = ORCHESTRATION_V2_WS_METHODS.launchThread;
const group = WsRpcGroup.omit(
  ...[...WsRpcGroup.requests.keys()].filter(
    (tag): tag is Exclude<keyof typeof RpcAuthorization.RPC_REQUIRED_SCOPES, typeof launch> =>
      tag !== launch,
  ),
);

it.effect("a read-only session cannot start a project conversation, even in approval mode", () =>
  Effect.gen(function* () {
    const client = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(
        Layer.mergeAll(
          group.toLayerHandler(launch, () => Effect.die("A read-only launch reached its handler")),
          RpcAuthorization.layer([AuthOrchestrationReadScope]),
        ),
      ),
    );
    const refused = yield* client[launch]({
      commandId: CommandId.make("launch"),
      threadId: ThreadId.make("conversation"),
      projectId: ProjectId.make("project"),
      title: "Ask Persi",
      creationSource: "web",
      runtimeMode: "approval-required",
      interactionMode: "default",
      workspaceStrategy: { type: "root" },
      modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "fixture" },
      initialMessage: {
        messageId: MessageId.make("first"),
        text: "Find the tests",
        attachments: [],
      },
    }).pipe(Effect.flip);
    expect(refused).toMatchObject({ requiredPermission: AuthOrchestrationOperateScope });
  }).pipe(Effect.scoped),
);
