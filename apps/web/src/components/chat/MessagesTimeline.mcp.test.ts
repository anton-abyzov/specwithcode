import { describe, expect, it } from "vite-plus/test";
import { resolveTimelineToolPresentation } from "./MessagesTimeline.logic";

describe("resolveTimelineToolPresentation", () => {
  it("pretty prints Claude and Cursor Persi MCP tool names", () => {
    expect(resolveTimelineToolPresentation("mcp__studio-code__studio_thread_read")).toEqual({
      displayName: "Read a Persi thread",
      logo: "studio-code",
    });
  });

  it("pretty prints Codex Persi MCP tool names", () => {
    expect(resolveTimelineToolPresentation("studio-code.create_threads")).toEqual({
      displayName: "Create Persi threads",
      logo: "studio-code",
    });
  });

  it("pretty prints bare Persi MCP toolkit names", () => {
    expect(resolveTimelineToolPresentation("list_scheduled_tasks")).toEqual({
      displayName: "List routines",
      logo: "studio-code",
    });
  });

  it("keeps unknown MCP tools on the generic renderer path", () => {
    expect(resolveTimelineToolPresentation("mcp__github__search_issues")).toBeNull();
    // Native toolkit registers studio_project_list; this branding prefix is not an alias.
    expect(resolveTimelineToolPresentation("Studio-code.specweave-studio_project_list")).toBeNull();
  });
});
