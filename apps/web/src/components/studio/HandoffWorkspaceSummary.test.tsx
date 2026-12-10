// @vitest-environment jsdom
import { expect, it } from "vite-plus/test";
import { destinationDefaultWorktreeStorage } from "./HandoffWorkspaceSummary";


it("uses only a destination-advertised storage default, keeping older servers unknown", () => {
  expect(
    destinationDefaultWorktreeStorage({ defaultWorktreesDirectory: "/target/private/worktrees" }),
  ).toBe("/target/private/worktrees");
  expect(destinationDefaultWorktreeStorage({ worktreesDirectory: "/local/path" })).toBeNull();
  expect(destinationDefaultWorktreeStorage({ defaultWorktreesDirectory: "" })).toBeNull();
  expect(destinationDefaultWorktreeStorage({ defaultWorktreesDirectory: 42 })).toBeNull();
});
