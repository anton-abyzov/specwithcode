import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import {
  OrchestratorMcpCapabilitiesResult,
  OrchestratorMcpCreateThreadsInput,
  OrchestratorMcpDelegateTaskInput,
  OrchestratorMcpDelegateTaskResult,
  OrchestratorMcpThreadInterruptInput,
  OrchestratorMcpThreadListInput,
  OrchestratorMcpThreadReadInput,
  OrchestratorMcpThreadDetail,
  OrchestratorMcpThreadSendInput,
  OrchestratorMcpThreadWaitInput,
} from "./orchestratorMcp.ts";

const decodeCreateThreadsInput = Schema.decodeUnknownSync(OrchestratorMcpCreateThreadsInput);
const decodeDelegateTaskInput = Schema.decodeUnknownSync(OrchestratorMcpDelegateTaskInput);
const decodeDelegateTaskResult = Schema.decodeUnknownSync(OrchestratorMcpDelegateTaskResult);
const decodeThreadInterruptInput = Schema.decodeUnknownSync(OrchestratorMcpThreadInterruptInput);
const decodeThreadListInput = Schema.decodeUnknownSync(OrchestratorMcpThreadListInput);
const decodeThreadReadInput = Schema.decodeUnknownSync(OrchestratorMcpThreadReadInput);
const decodeThreadSendInput = Schema.decodeUnknownSync(OrchestratorMcpThreadSendInput);
const decodeThreadWaitInput = Schema.decodeUnknownSync(OrchestratorMcpThreadWaitInput);

describe("orchestrator MCP contracts", () => {
  it("decodes cross-provider delegated task requests and durable results", () => {
    const request = decodeDelegateTaskInput({
      task: "Inspect the workspace and report the result.",
      target: {
        providerInstanceId: "claudeAgent",
        model: "claude-sonnet-4-6",
      },
      mode: "wait",
      timeoutMs: 5_000,
      clientRequestId: "delegate-1",
      runtimeMode: "inherit",
      interactionMode: "inherit",
    });
    const result = decodeDelegateTaskResult({
      taskId: "node-task-1",
      childThreadId: "thread-child-1",
      threadLink: "[Inspect the workspace](studio://thread/thread-child-1)",
      childRunId: "run-child-1",
      childNodeId: "node-task-1",
      status: "completed",
      workState: "result_available",
      hasPendingChildRuns: false,
      providerInstanceId: "claudeAgent",
      model: "claude-sonnet-4-6",
      summary: "Workspace inspected.",
      resultContextTransferId: "context-transfer-result-1",
      latestTerminalRunId: "run-child-1",
      latestTerminalStatus: "completed",
      latestTerminalSummary: "Workspace inspected.",
      latestTerminalResultContextTransferId: "context-transfer-result-1",
      waitTimedOut: false,
    });

    expect(request.target?.providerInstanceId).toBe("claudeAgent");
    expect(result.status).toBe("completed");
    expect(result.summary).toBe("Workspace inspected.");
    expect(result.threadLink).toBe("[Inspect the workspace](studio://thread/thread-child-1)");
  });

  it("decodes target model options in canonical and shorthand shapes", () => {
    const canonical = decodeDelegateTaskInput({
      task: "Say hello.",
      target: {
        providerInstanceId: "codex",
        model: "gpt-5.6-luna",
        options: [{ id: "reasoning", value: "low" }],
      },
    });
    const shorthand = decodeDelegateTaskInput({
      task: "Say hello.",
      target: {
        providerInstanceId: "codex",
        model: "gpt-5.6-luna",
        options: { reasoning: "low", fastMode: true },
      },
    });

    expect(canonical.target?.options).toEqual([{ id: "reasoning", value: "low" }]);
    expect(shorthand.target?.options).toEqual([
      { id: "reasoning", value: "low" },
      { id: "fastMode", value: true },
    ]);
  });

  it("rejects target model options that are not strings or booleans", () => {
    expect(() =>
      decodeDelegateTaskInput({
        task: "Say hello.",
        target: {
          providerInstanceId: "codex",
          model: "gpt-5.6-luna",
          // Must fail loudly instead of being dropped like legacy persistence.
          options: { reasoning: 3 },
        },
      }),
    ).toThrow();
    expect(() =>
      decodeDelegateTaskInput({
        task: "Say hello.",
        target: {
          providerInstanceId: "codex",
          model: "gpt-5.6-luna",
          options: [{ id: "reasoning", value: null }],
        },
      }),
    ).toThrow();
  });

  it("accepts a machine on remote-capable thread tools", () => {
    expect(decodeThreadReadInput({ threadId: "thread-1", machine: "M1" }).machine).toBe("M1");
    expect(decodeThreadWaitInput({ threadId: "thread-1", machine: "m1" }).machine).toBe("m1");
    expect(
      decodeThreadSendInput({ threadId: "thread-1", message: "go", machine: "m1" }).machine,
    ).toBe("m1");
    expect(decodeThreadInterruptInput({ threadId: "thread-1", machine: "local" }).machine).toBe(
      "local",
    );
    expect(decodeThreadListInput({ machine: "m1" }).machine).toBe("m1");
    expect(decodeDelegateTaskInput({ task: "do it", machine: "local" }).machine).toBe("local");
    expect(() => decodeThreadReadInput({ threadId: "thread-1", machine: "" })).toThrow();
  });

  it("takes an increment ref on launches and reports the bound increment", () => {
    expect(decodeDelegateTaskInput({ task: "Fix it.", increment: " 0996 " }).increment).toBe(
      "0996",
    );
    expect(
      decodeCreateThreadsInput({ threads: [{ prompt: "Fix it.", increment: "new" }] }).threads[0]
        ?.increment,
    ).toBe("new");
    expect(() => decodeDelegateTaskInput({ task: "Fix it.", increment: "" })).toThrow();
    expect(() =>
      decodeDelegateTaskInput({ task: "Fix it.", increment: "x".repeat(121) }),
    ).toThrow();
    const result = decodeDelegateTaskResult({
      taskId: "node-task-1",
      childThreadId: "thread-child-1",
      threadLink: "[Fix](studio://thread/thread-child-1)",
      childRunId: null,
      childNodeId: "node-task-1",
      status: "running",
      workState: "working",
      hasPendingChildRuns: false,
      providerInstanceId: "codex",
      model: null,
      summary: null,
      resultContextTransferId: null,
      latestTerminalRunId: null,
      latestTerminalStatus: null,
      latestTerminalSummary: null,
      latestTerminalResultContextTransferId: null,
      waitTimedOut: false,
      increment: {
        incrementId: "0996-connect",
        title: null,
        specPath: "/repo/.specweave/increments/0996-connect/spec.md",
        inheritedFrom: "thread-parent",
      },
      warning: "Pass increment next time.",
    });
    expect(result.increment?.inheritedFrom).toBe("thread-parent");
    expect(result.warning).toBe("Pass increment next time.");
  });
});

it("thread detail keeps optional goal evidence backwards-compatible", () => {
  const decodeGoal = Schema.decodeUnknownSync(OrchestratorMcpThreadDetail.fields.goal);
  expect(decodeGoal(undefined)).toBeUndefined();
  const goal = {
    id: "disk-goal",
    scope: "Cleanup",
    scopeRevision: "goal-1",
    obligations: [
      {
        id: "cleanup",
        kind: "dependency",
        reason: "Retire worktrees",
        owner: "HOME-DISK",
        nextEvent: "Removal receipt",
        needsUserOutput: false,
        completion: { status: "pending", reason: "Still open" },
      },
    ],
  };
  expect(decodeGoal(JSON.parse(JSON.stringify(goal)))).toEqual(goal);
  expect(() => decodeGoal({ ...goal, obligations: [] })).toThrow();
});

describe("orchestrator capabilities", () => {
  const decode = Schema.decodeUnknownSync(OrchestratorMcpCapabilitiesResult);
  const base = {
    parentThreadId: null,
    inheritedProviderInstanceId: null,
    inheritedModel: null,
    runtimeMode: "full-access",
    interactionMode: "default",
    providers: [],
    features: {
      appOwnedSubagents: true,
      asyncPolling: true,
      cancellation: true,
      batchThreadCreation: true,
      threadManagement: true,
      incrementalThreadRead: true,
      scheduledTasks: true,
      maxBatchThreads: 20,
    },
  };
  it("reads projectCreateOptions, and an older machine without it", () => {
    expect(decode(base).features.projectCreateOptions).toBeUndefined();
    expect(
      decode({ ...base, features: { ...base.features, projectCreateOptions: true } }).features
        .projectCreateOptions,
    ).toBe(true);
  });
});
