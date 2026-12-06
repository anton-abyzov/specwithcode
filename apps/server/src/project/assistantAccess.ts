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

/**
 * The per-project switch "Percy can read and send work here" (1687). Off, the
 * personal assistant neither lists the project, reads its threads, routines or
 * pull requests, nor routes to it. The person sets it in that project's
 * settings; a project they marked shared or work starts off.
 */
type AccessProject = Pick<Project, "workspaceSettings">;

export const assistantMayReach = (project: AccessProject): boolean =>
  projectAssistantAccess(project.workspaceSettings);

export const assistantAccessOffMessage = (title: string): string =>
  `${title} is switched off for the personal assistant: the user turned off "Percy can read and send work here" in that project's settings, or marked it a shared or work project. Only they can turn it on; tell them, and do not read it or start its work another way.`;

/**
 * Refuses when a personal assistant's thread reaches for a project that is
 * switched off for it. Any other caller passes. Fails closed: when the
 * caller's project cannot be read, a switched-off project stays closed.
 */
export const assertAssistantMayRead = Effect.fn("project.assertAssistantMayRead")(function* (
  callerProjectId: ProjectId | undefined,
  target: (AccessProject & Pick<Project, "id" | "title">) | undefined,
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
      message: assistantAccessOffMessage(target.title),
    });
});
