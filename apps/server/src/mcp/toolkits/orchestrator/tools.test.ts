import { assert, describe, it } from "@effect/vitest";
import { Tool } from "effect/ai";

import {
  CreateThreadsTool,
  DelegateTaskTool,
  OrchestratorToolkit,
  ScheduleTaskTool,
} from "./tools.ts";
import { INCREMENT_LAUNCH_INSTRUCTION } from "../../../project/launchIncrement.ts";
import { ProjectToolkit } from "../project/tools.ts";

describe("orchestrator MCP tool guidance", () => {
  it("asks for an increment on every launch tool in a SpecWeave project", () => {
    for (const description of [
      DelegateTaskTool.description,
      CreateThreadsTool.description,
      ProjectToolkit.tools.studio_thread_launch.description,
    ]) {
      assert.include(description ?? "", INCREMENT_LAUNCH_INSTRUCTION);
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
