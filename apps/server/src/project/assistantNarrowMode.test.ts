import { describe, expect, it } from "@effect/vitest";

import { conversationIsNarrow, threadIsConversation } from "./assistantNarrowMode.ts";

const conversation = {
  creationSource: "web",
  lineage: { relationshipToParent: null },
} as const;
const delegatedWorker = {
  creationSource: "mcp",
  lineage: { relationshipToParent: "subagent" },
} as const;
const nativeSubagent = {
  creationSource: "provider",
  lineage: { relationshipToParent: "subagent" },
} as const;
const percy = (narrowConversations?: boolean) => ({
  workspaceSettings: { kind: "personal", narrowConversations },
});

describe("threadIsConversation", () => {
  it("counts chats, forks and native subagents as conversations", () => {
    expect(threadIsConversation(conversation)).toBe(true);
    expect(
      threadIsConversation({ creationSource: "web", lineage: { relationshipToParent: "fork" } }),
    ).toBe(true);
    expect(threadIsConversation(nativeSubagent)).toBe(true);
  });

  it("excludes a delegate_task worker", () => {
    expect(threadIsConversation(delegatedWorker)).toBe(false);
  });
});

describe("conversationIsNarrow", () => {
  it("is narrow for a Percy conversation with the mode on, on Claude", () => {
    expect(
      conversationIsNarrow({ project: percy(true), thread: conversation, driver: "claudeAgent" }),
    ).toBe(true);
  });

  it("is not narrow with the mode off or absent", () => {
    expect(
      conversationIsNarrow({ project: percy(false), thread: conversation, driver: "claudeAgent" }),
    ).toBe(false);
    expect(
      conversationIsNarrow({ project: percy(), thread: conversation, driver: "claudeAgent" }),
    ).toBe(false);
  });

  it("is not narrow for a worker, a code project, a missing project or another provider", () => {
    expect(
      conversationIsNarrow({
        project: percy(true),
        thread: delegatedWorker,
        driver: "claudeAgent",
      }),
    ).toBe(false);
    expect(
      conversationIsNarrow({
        project: { workspaceSettings: { kind: "code", narrowConversations: true } },
        thread: conversation,
        driver: "claudeAgent",
      }),
    ).toBe(false);
    expect(
      conversationIsNarrow({ project: null, thread: conversation, driver: "claudeAgent" }),
    ).toBe(false);
    expect(
      conversationIsNarrow({ project: percy(true), thread: conversation, driver: "codex" }),
    ).toBe(false);
  });
});
