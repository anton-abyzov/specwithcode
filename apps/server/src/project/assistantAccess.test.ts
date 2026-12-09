import { describe, expect, it } from "vite-plus/test";
import { type ProjectId, projectAssistantAccess } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import {
  ASSISTANT_ACCESS_OFF_MESSAGE,
  assertAssistantMayReadId,
  assistantMayReach,
  NARROW_WORKER_THREADS_MESSAGE,
  NARROW_WORKER_TOOLS_MESSAGE,
  NARROW_CONVERSATION_CHECK_MESSAGE,
  NARROW_CONVERSATION_PROVIDER_MESSAGE,
  NARROW_CONVERSATION_PROJECT_WRITE_MESSAGE,
  NARROW_CONVERSATION_ROUTING_MESSAGE,
  NARROW_CONVERSATION_TRANSFER_MESSAGE,
  NARROW_PROJECT_SCRIPTS_MESSAGE,
  refuseNarrowConversationProviderPick,
  refuseNarrowConversationRouting,
  refuseNarrowProjectEnvironmentWrite,
  refuseNarrowProjectFileTransfer,
  refuseNarrowProjectRoutineCheck,
  refuseNarrowProjectScriptsChange,
  refuseNarrowWorkerThreadControl,
  refuseNarrowWorkerTools,
} from "./assistantAccess.ts";
import * as ProjectService from "./ProjectService.ts";

describe("assistant access switch", () => {
  it("is on by default, off for a shared or work project until the person turns it on", () => {
    expect(projectAssistantAccess(undefined)).toBe(true);
    expect(projectAssistantAccess(null)).toBe(true);
    expect(projectAssistantAccess({})).toBe(true);
    expect(projectAssistantAccess({ assistantAccess: false })).toBe(false);
    expect(projectAssistantAccess({ sharedOrWork: true })).toBe(false);
    expect(projectAssistantAccess({ sharedOrWork: true, assistantAccess: true })).toBe(true);
    expect(projectAssistantAccess({ sharedOrWork: false, assistantAccess: false })).toBe(false);
    expect(assistantMayReach({ workspaceSettings: undefined })).toBe(true);
  });

  it("tells the assistant who controls it", () => {
    expect(ASSISTANT_ACCESS_OFF_MESSAGE).toContain("Only they can turn it on");
  });
});

describe("assertAssistantMayReadId", () => {
  const percy = "percy" as ProjectId;
  const code = "code" as ProjectId;
  const gone = "gone" as ProjectId;
  const projects = new Map([
    [percy, { id: percy, workspaceSettings: { kind: "personal" } }],
    [code, { id: code, workspaceSettings: { kind: "code" } }],
  ]);
  const projectsLayer = Layer.succeed(ProjectService.ProjectService, {
    getById: (projectId: ProjectId) =>
      Effect.sync(() => Option.fromNullishOr(projects.get(projectId))),
  } as unknown as ProjectService.ProjectService["Service"]);
  const run = (callerId: ProjectId, targetId: ProjectId, layer = projectsLayer) =>
    Effect.runSyncExit(assertAssistantMayReadId(callerId, targetId).pipe(Effect.provide(layer)));
  const refused = (exit: Exit.Exit<unknown, unknown>) => {
    expect(Exit.isFailure(exit)).toBe(true);
    expect(String(exit)).toContain("switched off for the personal assistant");
  };

  it("fails closed for an assistant when the target cannot be read", () => {
    refused(run(percy, gone));
  });

  it("fails closed when the project service is unavailable", () => {
    refused(Effect.runSyncExit(assertAssistantMayReadId(percy, code)));
  });

  it("lets a non-assistant caller pass a missing target", () => {
    expect(Exit.isSuccess(run(code, gone))).toBe(true);
    expect(Exit.isSuccess(run(gone, "gone-too" as ProjectId))).toBe(true);
  });
});

describe("refuseNarrowWorkerTools", () => {
  const narrow = "narrow" as ProjectId;
  const open = "open" as ProjectId;
  const code = "code" as ProjectId;
  const projects = new Map([
    [narrow, { id: narrow, workspaceSettings: { kind: "personal", narrowConversations: true } }],
    [open, { id: open, workspaceSettings: { kind: "personal" } }],
    [code, { id: code, workspaceSettings: { kind: "code", narrowConversations: true } }],
  ]);
  const projectsLayer = Layer.succeed(ProjectService.ProjectService, {
    getById: (projectId: ProjectId) =>
      Effect.sync(() => Option.fromNullishOr(projects.get(projectId))),
  } as unknown as ProjectService.ProjectService["Service"]);
  const thread = (projectId: ProjectId, worker: boolean) => ({
    projectId,
    creationSource: worker ? ("mcp" as const) : ("web" as const),
    lineage: { relationshipToParent: worker ? ("subagent" as const) : null },
  });
  const run = (input: Parameters<typeof refuseNarrowWorkerTools>[0]) =>
    Effect.runSyncExit(refuseNarrowWorkerTools(input).pipe(Effect.provide(projectsLayer)));

  it("refuses a delegated worker of a narrow personal project", () => {
    const exit = run(thread(narrow, true));
    expect(Exit.isFailure(exit)).toBe(true);
    expect(String(exit)).toContain(NARROW_WORKER_TOOLS_MESSAGE);
  });

  it("passes the conversation itself, workers of open or code projects, and no caller", () => {
    expect(Exit.isSuccess(run(thread(narrow, false)))).toBe(true);
    expect(Exit.isSuccess(run(thread(open, true)))).toBe(true);
    expect(Exit.isSuccess(run(thread(code, true)))).toBe(true);
    expect(Exit.isSuccess(run(undefined))).toBe(true);
  });

  it("fails closed for a worker whose project cannot be read", () => {
    const exit = Effect.runSyncExit(refuseNarrowWorkerTools(thread(narrow, true)));
    expect(Exit.isFailure(exit)).toBe(true);
  });

  it("refuses thread control to the same worker, with the thread message", () => {
    const exit = Effect.runSyncExit(
      refuseNarrowWorkerThreadControl(thread(narrow, true)).pipe(Effect.provide(projectsLayer)),
    );
    expect(Exit.isFailure(exit)).toBe(true);
    expect(String(exit)).toContain(NARROW_WORKER_THREADS_MESSAGE);
    expect(
      Exit.isSuccess(
        Effect.runSyncExit(
          refuseNarrowWorkerThreadControl(thread(narrow, false)).pipe(
            Effect.provide(projectsLayer),
          ),
        ),
      ),
    ).toBe(true);
  });
});

describe("narrow project guards (routine check, provider pick, project write)", () => {
  const narrow = "narrow" as ProjectId;
  const open = "open" as ProjectId;
  const projects = new Map([
    [narrow, { id: narrow, workspaceSettings: { kind: "personal", narrowConversations: true } }],
    [open, { id: open, workspaceSettings: { kind: "personal" } }],
  ]);
  const projectsLayer = Layer.succeed(ProjectService.ProjectService, {
    getById: (projectId: ProjectId) =>
      Effect.sync(() => Option.fromNullishOr(projects.get(projectId))),
  } as unknown as ProjectService.ProjectService["Service"]);
  const run = <E>(effect: Effect.Effect<void, E>) =>
    Effect.runSyncExit(effect.pipe(Effect.provide(projectsLayer)));

  it("refuses a routine check from a narrow project, passes without one or elsewhere", () => {
    const exit = run(refuseNarrowProjectRoutineCheck(narrow, true));
    expect(Exit.isFailure(exit)).toBe(true);
    expect(String(exit)).toContain(NARROW_CONVERSATION_CHECK_MESSAGE);
    expect(Exit.isSuccess(run(refuseNarrowProjectRoutineCheck(narrow, false)))).toBe(true);
    expect(Exit.isSuccess(run(refuseNarrowProjectRoutineCheck(open, true)))).toBe(true);
    expect(Exit.isSuccess(run(refuseNarrowProjectRoutineCheck(undefined, true)))).toBe(true);
  });

  it("refuses a provider pick from a narrow project, passes without one or elsewhere", () => {
    const exit = run(refuseNarrowConversationProviderPick(narrow, true));
    expect(Exit.isFailure(exit)).toBe(true);
    expect(String(exit)).toContain(NARROW_CONVERSATION_PROVIDER_MESSAGE);
    expect(Exit.isSuccess(run(refuseNarrowConversationProviderPick(narrow, false)))).toBe(true);
    expect(Exit.isSuccess(run(refuseNarrowConversationProviderPick(open, true)))).toBe(true);
  });

  it("refuses project creation from a narrow project, passes elsewhere", () => {
    const exit = run(refuseNarrowProjectEnvironmentWrite(narrow));
    expect(Exit.isFailure(exit)).toBe(true);
    expect(String(exit)).toContain(NARROW_CONVERSATION_PROJECT_WRITE_MESSAGE);
    expect(Exit.isSuccess(run(refuseNarrowProjectEnvironmentWrite(open)))).toBe(true);
    expect(Exit.isSuccess(run(refuseNarrowProjectEnvironmentWrite(undefined)))).toBe(true);
  });

  it("refuses a scripts write on a narrow project, passes without one or elsewhere", () => {
    const exit = run(refuseNarrowProjectScriptsChange(narrow, true));
    expect(Exit.isFailure(exit)).toBe(true);
    expect(String(exit)).toContain(NARROW_PROJECT_SCRIPTS_MESSAGE);
    expect(Exit.isSuccess(run(refuseNarrowProjectScriptsChange(narrow, false)))).toBe(true);
    expect(Exit.isSuccess(run(refuseNarrowProjectScriptsChange(open, true)))).toBe(true);
  });

  it("refuses routing steering from a narrow project, passes without one or elsewhere", () => {
    const exit = run(refuseNarrowConversationRouting(narrow, true));
    expect(Exit.isFailure(exit)).toBe(true);
    expect(String(exit)).toContain(NARROW_CONVERSATION_ROUTING_MESSAGE);
    expect(Exit.isSuccess(run(refuseNarrowConversationRouting(narrow, false)))).toBe(true);
    expect(Exit.isSuccess(run(refuseNarrowConversationRouting(open, true)))).toBe(true);
  });

  it("refuses a file transfer from a narrow project, passes elsewhere", () => {
    const exit = run(refuseNarrowProjectFileTransfer(narrow));
    expect(Exit.isFailure(exit)).toBe(true);
    expect(String(exit)).toContain(NARROW_CONVERSATION_TRANSFER_MESSAGE);
    expect(Exit.isSuccess(run(refuseNarrowProjectFileTransfer(narrow, true)))).toBe(true);
    expect(Exit.isFailure(Effect.runSyncExit(refuseNarrowProjectFileTransfer(narrow, true)))).toBe(
      true,
    );
    expect(Exit.isSuccess(run(refuseNarrowProjectFileTransfer(open)))).toBe(true);
    expect(Exit.isSuccess(run(refuseNarrowProjectFileTransfer(undefined)))).toBe(true);
  });

  it("fails closed when the project cannot be read", () => {
    const exit = Effect.runSyncExit(refuseNarrowProjectRoutineCheck(narrow, true));
    expect(Exit.isFailure(exit)).toBe(true);
  });
});
