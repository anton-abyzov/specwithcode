import { assert, describe, it } from "@effect/vitest";
import { Tool } from "effect/ai";

import {
  CreateThreadsTool,
  DelegateTaskTool,
  OrchestratorToolkit,
  ScheduleTaskTool,
  TASK_STATUS_NO_POLLING_SENTENCE,
  ThreadUpdateTool,
} from "./tools.ts";
import { INCREMENT_LAUNCH_INSTRUCTION } from "../../../project/launchIncrement.ts";
import { ProjectToolkit } from "../project/tools.ts";

describe("orchestrator MCP tool guidance", () => {
  it("asks for a short structured report and a relay instead of a pasted one", () => {
    assert.include(
      DelegateTaskTool.description ?? "",
      "asking for a final result in your response style (a plain short message when that is enough)",
    );
    assert.include(
      OrchestratorToolkit.tools.task_status.description ?? "",
      "relay its outcome in your response style and link the child; do not paste summary verbatim, but quote provider errors, failing tests and security warnings in it exactly",
    );
    assert.include(
      OrchestratorToolkit.tools.task_status.description ?? "",
      "A project coordinator does not relay: the result stays in the worker's thread.",
    );
    // A completion wakes the parent: polling a working child costs model round trips.
    assert.include(
      OrchestratorToolkit.tools.task_status.description ?? "",
      TASK_STATUS_NO_POLLING_SENTENCE,
    );
    // Detailed may include steps, so the fixed tool text must not forbid them.
    assert.notInclude(DelegateTaskTool.description ?? "", "not a replay of steps");
  });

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

  it("directs subagent requests to delegation instead of ordinary threads", () => {
    assert.include(DelegateTaskTool.description ?? "", "a coordinator's child is a worker");
    assert.include(DelegateTaskTool.description ?? "", "cross-provider");
    assert.include(CreateThreadsTool.description ?? "", "not delegation");
    assert.include(CreateThreadsTool.description ?? "", "call delegate_task");
    assert.include(DelegateTaskTool.description ?? "", "waitTimedOut");
    assert.include(DelegateTaskTool.description ?? "", "does not cancel the child");
    assert.include(DelegateTaskTool.description ?? "", "keep that taskId");
    assert.include(DelegateTaskTool.description ?? "", "call delegate_task again");
    assert.include(DelegateTaskTool.description ?? "", "childThreadId is backing storage");
    assert.include(
      OrchestratorToolkit.tools.studio_thread_send.description ?? "",
      "Do not use a delegated task's childThreadId to start another review round",
    );
    assert.include(
      OrchestratorToolkit.tools.task_cancel.description ?? "",
      "This includes later child-thread runs, even after the task is terminal",
    );
  });

  it("documents wait timeout as a parent budget, not a child failure", () => {
    const schema = Tool.getJsonSchema(DelegateTaskTool) as {
      readonly properties?: Readonly<
        Record<
          string,
          {
            readonly description?: unknown;
            readonly anyOf?: ReadonlyArray<{ readonly description?: unknown }>;
          }
        >
      >;
    };
    const mode = schema.properties?.mode;
    const timeoutMs = schema.properties?.timeoutMs;
    const modeText = [mode?.description, ...(mode?.anyOf ?? []).map((entry) => entry.description)]
      .filter((value) => typeof value === "string")
      .join(" ");
    const timeoutText = [
      timeoutMs?.description,
      ...(timeoutMs?.anyOf ?? []).map((entry) => entry.description),
    ]
      .filter((value) => typeof value === "string")
      .join(" ");
    assert.include(modeText, "Defaults to async");
    assert.include(timeoutText, "does not cancel the child");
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

  it("publishes thread metadata actions from an object-root schema", () => {
    const schema = Tool.getJsonSchema(ThreadUpdateTool) as {
      readonly type?: unknown;
      readonly properties?: Readonly<Record<string, unknown>>;
    };

    assert.equal(schema.type, "object");
    assert.hasAllKeys(schema.properties ?? {}, [
      "threadId",
      "action",
      "title",
      "pullRequest",
      "clientRequestId",
    ]);
    assert.include(ThreadUpdateTool.description ?? "", "Workspace and branch changes");
  });
});
