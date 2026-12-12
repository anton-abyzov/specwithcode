import { describe, expect, it } from "vite-plus/test";

import { subagentModelFor, withInheritedSubagentModel } from "./ClaudeAdapterV2.ts";

describe("withInheritedSubagentModel", () => {
  it("runs a Fable thread's subagents on Opus 5.5, and every other model's on itself", () => {
    expect(withInheritedSubagentModel({}, "claude-fable-5-2")).toMatchObject({
      CLAUDE_CODE_SUBAGENT_MODEL: "claude-opus-5-5",
      CLAUDE_CODE_SUBAGENT_MODEL_FORCE: "1",
    });
    expect(subagentModelFor("claude-fable-5-2[1m]")).toBe("claude-opus-5-5");
    expect(subagentModelFor("claude-sonnet-5-5")).toBe("claude-sonnet-5-5");
    expect(subagentModelFor("qwen3-coder:30b")).toBe("qwen3-coder:30b");
  });
});
