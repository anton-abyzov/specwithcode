/**
 * `projects.assistantReachPropose`: the "Use all my projects" button in a
 * personal assistant's Environment settings (1687 AC-07). Changes nothing
 * itself: it shows the person the all-projects card in the assistant's
 * conversation, and only their answer there decides. Registered apart from
 * ws.ts (see `WsAssistantReachRpcGroup`).
 *
 * @module project/AssistantReachRpc
 */
import {
  type ProjectAssistantReachProposeInput,
  ProjectWorkspaceError,
  WS_METHODS,
  WsAssistantReachRpcGroup,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { RpcInstrumentation } from "../observability/RpcInstrumentation.ts";
import * as ProjectActionRequests from "./ProjectActionRequests.ts";
import * as ProjectService from "./ProjectService.ts";

export const proposeAssistantReach = (input: ProjectAssistantReachProposeInput) =>
  Effect.gen(function* () {
    const failure = (code: "not_found" | "invalid" | "operation_failed", detail?: string) =>
      new ProjectWorkspaceError({
        code,
        projectId: input.projectId,
        ...(detail === undefined ? {} : { detail }),
      });
    const projects = yield* ProjectService.ProjectService;
    const project = yield* projects
      .getById(input.projectId)
      .pipe(Effect.mapError(() => failure("operation_failed")));
    if (Option.isNone(project) || project.value.deletedAt !== null)
      return yield* failure("not_found");
    const settings = project.value.workspaceSettings;
    if (settings?.kind !== "personal")
      return yield* failure("invalid", "Only a personal assistant has an all-projects reach.");
    if (settings.reach === "all")
      return yield* failure("invalid", "The assistant already reaches all your projects.");
    const coordinatorThreadId = settings.coordinatorThreadId;
    if (coordinatorThreadId === null)
      return yield* failure(
        "invalid",
        "The assistant has no conversation yet. Send it any message first.",
      );
    const requests = yield* ProjectActionRequests.ProjectActionRequests;
    const { requestId } = yield* requests
      .request({
        threadId: coordinatorThreadId,
        projectId: input.projectId,
        action: "assistant_reach",
        reason: "You asked from the assistant's settings.",
        runPick: "latest",
      })
      .pipe(Effect.mapError((error) => failure("invalid", error.message)));
    return { requestId: requestId as string, coordinatorThreadId };
  });

export const layerRpcHandlers = WsAssistantReachRpcGroup.middleware(RpcInstrumentation).toLayer(
  Effect.succeed({
    [WS_METHODS.projectsAssistantReachPropose]: proposeAssistantReach,
  }),
);
