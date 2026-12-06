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
