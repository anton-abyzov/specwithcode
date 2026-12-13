import { describe, expect, it } from "vite-plus/test";

import { makeCodexFileChangeApprovalGuard } from "./codexFileChangeApprovalGuard.ts";

const target = { threadId: "thread-1", turnId: "turn-1", itemId: "item-1" };
const other = { threadId: "thread-2", turnId: "turn-2", itemId: "item-2" };

const approvedGuard = () => {
  const guard = makeCodexFileChangeApprovalGuard();
  guard.record(target.turnId, target.itemId, true, ["src/a.ts"]);
  guard.record(other.turnId, other.itemId, true, ["src/b.ts"]);
  expect(guard.revision(target)).not.toBeNull();
  return guard;
};

describe("makeCodexFileChangeApprovalGuard rejectNotification", () => {
  it("revokes earlier narrower approvals when a rejected file change lacks an item id", () => {
    const turnOnly = approvedGuard();
    turnOnly.rejectNotification("item/fileChange/patchUpdated", {
      threadId: target.threadId,
      turnId: target.turnId,
    });
    expect(turnOnly.revision(target)).toBeNull();
    expect(turnOnly.scope(target)).toEqual([]);
    expect(turnOnly.revision(other)).not.toBeNull();

    const threadOnly = approvedGuard();
    threadOnly.rejectNotification("item/fileChange/patchUpdated", { threadId: target.threadId });
    expect(threadOnly.revision(target)).toBeNull();
    expect(threadOnly.revision(other)).not.toBeNull();

    const unidentified = approvedGuard();
    unidentified.rejectNotification("item/fileChange/patchUpdated", {});
    expect(unidentified.revision(target)).toBeNull();
    expect(unidentified.revision(other)).toBeNull();
  });
});
