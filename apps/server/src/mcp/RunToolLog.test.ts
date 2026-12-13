import { beforeEach, describe, expect, it } from "vite-plus/test";

import { clearToolCalls, recordToolCall, toolCallsSince } from "./RunToolLog.ts";

describe("RunToolLog", () => {
  beforeEach(clearToolCalls);

  it("returns one thread's calls from a moment on, in order", () => {
    recordToolCall("a", "studio_google_gmail_read", 100);
    recordToolCall("a", "studio_route_targets", 200);
    recordToolCall("b", "delegate_task", 250);
    recordToolCall("a", "studio_project_route", 300);
    expect(toolCallsSince("a", 200)).toEqual(["studio_route_targets", "studio_project_route"]);
    expect(toolCallsSince("a", 0)).toHaveLength(3);
    expect(toolCallsSince("b", 0)).toEqual(["delegate_task"]);
    expect(toolCallsSince("nobody", 0)).toEqual([]);
  });

  it("forgets calls older than six hours and keeps at most 512 per thread", () => {
    recordToolCall("a", "old", 0);
    recordToolCall("a", "new", 6 * 60 * 60_000);
    expect(toolCallsSince("a", 0)).toEqual(["new"]);
    for (let index = 0; index < 600; index += 1) recordToolCall("b", `t${index}`, 1_000 + index);
    expect(toolCallsSince("b", 0)).toHaveLength(512);
    expect(toolCallsSince("b", 0).at(-1)).toBe("t599");
  });
});
