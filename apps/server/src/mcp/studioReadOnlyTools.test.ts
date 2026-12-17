import * as Context from "effect/Context";
import { Tool } from "effect/ai";
import { assert, describe, it } from "@effect/vitest";

import { DesignScreenshotToolkit, DesignToolkit } from "./toolkits/design/tools.ts";
import { DecisionToolkit } from "./toolkits/decision/tools.ts";
import { EnvironmentToolkit } from "./toolkits/environment/tools.ts";
import { GoogleToolkit } from "./toolkits/google/tools.ts";
import { HtmlToolkit } from "./toolkits/html/tools.ts";
import { OfficeToolkit } from "./toolkits/office/tools.ts";
import { FormToolkit } from "./toolkits/office/form.ts";
import { WhiteboardToolkit } from "./toolkits/office/whiteboard.ts";
import { DocumentToolkit } from "./toolkits/office/document.ts";
import { MachinesToolkit } from "./toolkits/machines/tools.ts";
import { OrchestratorToolkit } from "./toolkits/orchestrator/tools.ts";
import { PreviewControlsToolkit } from "./toolkits/previewControls/tools.ts";
import { ProjectToolkit } from "./toolkits/project/tools.ts";
import { ProjectKnowledgeToolkit } from "./toolkits/projectKnowledge/tools.ts";
import { ProjectMemoryToolkit } from "./toolkits/projectMemory/tools.ts";
import { ProjectPlanToolkit } from "./toolkits/projectPlan/tools.ts";
import { SlackToolkit } from "./toolkits/slack/tools.ts";
import { SpecweaveToolkit } from "./toolkits/specweave/tools.ts";
import { ThreadToolkit } from "./toolkits/thread/tools.ts";
import { WorktreeToolkit } from "./toolkits/worktree/tools.ts";
import { WritingStyleToolkit } from "./toolkits/writingStyle/tools.ts";
import {
  STUDIO_READ_ONLY_TOOLS,
  THREAD_CONTENT_TOOLS,
  studioToolName,
} from "./studioReadOnlyTools.ts";

const TOOLS = [
  OrchestratorToolkit,
  ThreadToolkit,
  WorktreeToolkit,
  ProjectToolkit,
  ProjectMemoryToolkit,
  ProjectKnowledgeToolkit,
  ProjectPlanToolkit,
  EnvironmentToolkit,
  PreviewControlsToolkit,
  HtmlToolkit,
  OfficeToolkit,
  WhiteboardToolkit,
  FormToolkit,
  DocumentToolkit,
  MachinesToolkit,
  DecisionToolkit,
  DesignToolkit,
  DesignScreenshotToolkit,
  GoogleToolkit,
  SlackToolkit,
  SpecweaveToolkit,
  WritingStyleToolkit,
].flatMap((toolkit) => Object.values(toolkit.tools));

// Annotated as a write only because reading a finished result acknowledges its delivery.
const ACKNOWLEDGING_READS = ["task_status"];

describe("STUDIO_READ_ONLY_TOOLS", () => {
  it("holds only real tools that read, or acknowledge a delivered result", () => {
    const byName = new Map(TOOLS.map((tool) => [tool.name, tool]));
    for (const name of STUDIO_READ_ONLY_TOOLS) {
      const tool = byName.get(name);
      assert.isDefined(tool, name);
      if (tool === undefined) continue;
      assert.isFalse(Context.get(tool.annotations, Tool.Destructive), name);
      if (!ACKNOWLEDGING_READS.includes(name))
        assert.isTrue(Context.get(tool.annotations, Tool.Readonly), name);
    }
  });

  it("takes only Google's status, never mail, files or calendar content", () => {
    const google = Object.values(GoogleToolkit.tools).map((tool) => tool.name);
    assert.deepEqual(
      google.filter((name) => STUDIO_READ_ONLY_TOOLS.has(name)),
      ["studio_google_status"],
    );
  });

  it("takes only Slack's status, never messages or a send (1769)", () => {
    const slack = Object.values(SlackToolkit.tools).map((tool) => tool.name);
    assert.deepEqual(
      slack.filter((name) => STUDIO_READ_ONLY_TOOLS.has(name)),
      ["studio_slack_status"],
    );
  });

  it("takes the writing style read, which holds a guide and sanitized examples only (1903)", () => {
    assert.deepEqual(
      Object.values(WritingStyleToolkit.tools).map((tool) => tool.name),
      ["studio_writing_style_read"],
    );
    assert.isTrue(STUDIO_READ_ONLY_TOOLS.has("studio_writing_style_read"));
  });

  it("keeps the SpecWeave ledger writes behind approval, and has no done, verify or pickup tool (1497)", () => {
    const names = Object.values(SpecweaveToolkit.tools).map((tool) => tool.name);
    assert.deepEqual(names.toSorted(), [
      "specweave_next_task",
      "specweave_task_block",
      "specweave_task_claim",
      "specweave_task_release",
      "specweave_task_status",
    ]);
    for (const name of ["specweave_task_claim", "specweave_task_release", "specweave_task_block"]) {
      assert.isFalse(STUDIO_READ_ONLY_TOOLS.has(name), name);
      const tool = Object.values(SpecweaveToolkit.tools).find((entry) => entry.name === name)!;
      assert.isFalse(Context.get(tool.annotations, Tool.Readonly), name);
    }
  });

  it("keeps other threads' transcripts behind approval", () => {
    for (const name of ["studio_thread_read", ...THREAD_CONTENT_TOOLS])
      assert.isFalse(STUDIO_READ_ONLY_TOOLS.has(name), name);
  });

  it("needs the server in the title", () => {
    assert.equal(studioToolName("mcp__studio_code__task_status"), "task_status");
    assert.isNull(studioToolName("task_status"));
    assert.isNull(studioToolName("mcp__studio_code__"));
  });
});
