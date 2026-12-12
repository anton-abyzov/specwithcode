import { assert, describe, expect, it } from "@effect/vitest";
import { Tool } from "effect/ai";

import {
  CreateThreadsTool,
  DelegateTaskTool,
  OrchestratorToolkit,
  ScheduleTaskTool,
} from "./tools.ts";
import { advertisedJsonSchema } from "../../advertisedJsonSchema.ts";
import { AttachmentToolkit } from "../attachment/tools.ts";
import { ProjectConnectionsToolkit } from "../projectConnections/tools.ts";
import { ProjectToolkit } from "../project/tools.ts";

describe("orchestrator MCP tool guidance", () => {
  it("asks for an increment on every launch tool in a SpecWeave project", () => {
    for (const tool of [
      DelegateTaskTool,
      CreateThreadsTool,
      ProjectToolkit.tools.studio_thread_launch,
    ]) {
      // The published schema must carry it: a description only on the refined string is dropped.
      const descriptions: Array<string> = [];
      JSON.stringify(advertisedJsonSchema(tool), (key, value: unknown) => {
        if (key === "description" && typeof value === "string") descriptions.push(value);
        return value;
      });
      const increment =
        descriptions.find((text) => text.startsWith("SpecWeave increment for this work")) ?? "";
      assert.include(increment, '"new" when it must be planned first (anything past a small fix)');
      assert.include(increment, '"none" for a question, a review or a small fix');
      assert.include(increment, "a worker inherits the increment its caller is bound to");
      assert.include(increment, 'returns launched false with needs "specweave"');
      assert.include(increment, "call request_specweave_setup instead");
      assert.include(increment, "never run `specweave create-increment` there");
      assert.include(increment, "Post the returned spec as [NNNN](<specPath>)");
    }
  });

  it("publishes the contracts moved from tool descriptions to optional fields", () => {
    for (const [tool, path, phrase] of [
      [ProjectToolkit.tools.studio_thread_launch, "machineProjectId", "refuses a worker"],
      [ProjectToolkit.tools.studio_thread_launch, "provider", "user names a provider"],
      [ProjectToolkit.tools.studio_thread_launch, "effort", "xhigh"],
      [DelegateTaskTool, "target.properties.effort", "xhigh"],
      [AttachmentToolkit.tools.studio_thread_send_attachments, "threadId", "target_required"],
      [
        ProjectConnectionsToolkit.tools.studio_workflow_capabilities,
        "projectId",
        "another project's id is refused",
      ],
    ] as const) {
      expect(advertisedJsonSchema(tool), tool.name).toHaveProperty(
        `properties.${path}.description`,
        expect.stringContaining(phrase),
      );
    }
  });

  it("keeps every orchestrator tool description under 4,000 characters (1757)", () => {
    // Harnesses cut long descriptions near 4,096 characters, dropping the contract at the end.
    for (const tool of Object.values(OrchestratorToolkit.tools)) {
      const text = (tool as { description?: string }).description ?? "";
      assert.isBelow(text.length, 4_000, tool.name);
    }
  });

  it("never sends a review round or another process step to the user (1672)", () => {
    const delegate = DelegateTaskTool.description ?? "";
    const ask = OrchestratorToolkit.tools.ask_user.description ?? "";
    assert.include(delegate, "never ask the user to approve a review");
    assert.notMatch(delegate, /owner's call|ask them with ask_user|person's own message/iu);
    assert.include(ask, "Never ask them to approve a process step you can take yourself");
    assert.include(ask, "another review round");
    assert.include(ask, "merging a green pull request");
    assert.include(ask, "discarding work that exists nowhere else");
    // No tool description pairs a review round with asking a person for it.
    for (const tool of Object.values(OrchestratorToolkit.tools)) {
      const text = (tool as { description?: string }).description ?? "";
      assert.notMatch(text, /round[^.]*\bis the (owner|user)'s call/iu, tool.name);
      assert.notMatch(text, /ask (the owner|the user|them)[^.]*\b(review|round)[^.]*approv/iu);
    }
  });

  it("publishes an actionable schedule schema and compatibility string branch", () => {
    const schema = Tool.getJsonSchema(ScheduleTaskTool) as {
      readonly type?: unknown;
      readonly properties?: Readonly<
        Record<string, { readonly description?: unknown; readonly anyOf?: ReadonlyArray<unknown> }>
      >;
    };

    assert.equal(schema.type, "object");
    assert.isString(schema.properties?.schedule?.description);
    assert.isAtLeast(schema.properties?.schedule?.anyOf?.length ?? 0, 2);
    assert.include(ScheduleTaskTool.description ?? "", "STRUCTURED OBJECT");
    assert.include(ScheduleTaskTool.description ?? "", "nextRunAt");
  });
});
