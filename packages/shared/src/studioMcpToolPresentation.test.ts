import { describe, expect, it } from "vite-plus/test";

import {
  STUDIO_MCP_TOOL_NAMES,
  resolveStudioMcpToolPresentation,
} from "./studioMcpToolPresentation.ts";

describe("resolveStudioMcpToolPresentation", () => {
  it("recognizes every SpecWithCode tool across provider prefixes and completion suffixes", () => {
    for (const tool of STUDIO_MCP_TOOL_NAMES) {
      const presentation = resolveStudioMcpToolPresentation(tool);
      for (const prefix of [
        "mcp__studio-code__",
        "mcp__studio_code__",
        "mcp__studio__",
        "mcp__studiocode__",
        "Studio-code.",
        "studio_code/",
        "studio:",
        "studiocode:",
        "mcp_studio-code_",
        "Studio Code ",
        "SpecWeave Studio ",
        "studio-code · ",
      ]) {
        expect(resolveStudioMcpToolPresentation(`${prefix}${tool} completed`), tool).toEqual(
          presentation,
        );
      }
      expect(resolveStudioMcpToolPresentation(`mcp__another-server__${tool}`), tool).toBeNull();
    }
  });

  it("matches OpenCode 2's per-thread server names, whose thread ids hold underscores", () => {
    expect(
      resolveStudioMcpToolPresentation("studio-code-thread_opencode2-adapter_delegate_task")
        ?.displayName,
    ).toBe("Delegate a child task");
    expect(
      resolveStudioMcpToolPresentation("studio-code-thread_opencode2-adapter_not_a_tool"),
    ).toBeNull();
  });

  it("keeps unknown MCP tools on the generic renderer path", () => {
    expect(resolveStudioMcpToolPresentation("mcp__github__search_issues")).toBeNull();
    expect(resolveStudioMcpToolPresentation("studio-code.not_a_real_tool")).toBeNull();
  });
});
