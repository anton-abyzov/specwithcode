import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import { AuthOrchestrationOperateScope } from "./auth.ts";
import { clientRpcRequiredScopes } from "./clientRpcPermissions.ts";
import { ProjectNativePlan, ProjectPlanTask } from "./projectPlan.ts";
import { WS_METHODS } from "./rpc.ts";

const decodeTask = Schema.decodeUnknownSync(ProjectPlanTask);
const decodePlan = Schema.decodeUnknownSync(ProjectNativePlan);

describe("linked plan contracts", () => {
  it("requires operate to merge a peer plan; exporting needs only the server's read grant", () => {
    expect(clientRpcRequiredScopes(WS_METHODS.projectLinkPlanMerge, {})).toEqual([
      AuthOrchestrationOperateScope,
    ]);
    expect(clientRpcRequiredScopes(WS_METHODS.projectLinkPlanExport, {})).toEqual([]);
  });
  it("decodes plans and tasks written before claims carried a machine", () => {
    const task = decodeTask({
      id: "T-1",
      title: "Build",
      criterionIds: [],
      verification: null,
      owner: { kind: "thread", threadId: "t-1" },
      status: "in_progress",
      note: "",
      evidence: [],
    });
    expect(task.owner).toEqual({ kind: "thread", threadId: "t-1" });
    expect(task.claimedAt).toBeUndefined();
    const plan = decodePlan({
      spec: "",
      criteria: [],
      tasks: [task],
      contentRevision: 0,
    });
    expect(plan.machines).toBeUndefined();
  });
});
