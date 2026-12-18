import { describe, expect, it } from "@effect/vitest";

import type {
  EnvironmentId,
  OrchestrationV2ThreadShell,
  Project,
  ThreadId,
} from "@specweave-studio/contracts";
import { ProviderInstanceId, RuntimeRequestId } from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";

import { projectThreadAwarenessV2 } from "./agentAwareness.ts";

const NOW = "2026-05-22T12:00:00.000Z";

const project = {
  title: "studio",
} satisfies Pick<Project, "title">;

describe("projectThreadAwarenessV2", () => {
  const updatedAt = DateTime.makeUnsafe(NOW);
  const v2Thread = (
    overrides: Partial<
      Pick<
        OrchestrationV2ThreadShell,
        | "activityRunStatus"
        | "status"
        | "pendingBackgroundTasks"
        | "pendingRuntimeRequest"
        | "lineage"
        | "creationSource"
        | "purpose"
      >
    > = {},
  ) => ({
    id: "thread-2" as ThreadId,
    lineage: {
      rootThreadId: "thread-2" as ThreadId,
      parentThreadId: null,
      relationshipToParent: null,
    },
    title: "Integrate orchestration",
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    creationSource: "web" as const,
    status: "running" as const,
    pendingRuntimeRequest: null,
    updatedAt,
    ...overrides,
  });

  it.each(["running", "completed", "failed"] as const)(
    "does not publish %s subagent activity",
    (status) => {
      expect(
        projectThreadAwarenessV2({
          environmentId: "env-1" as EnvironmentId,
          project,
          thread: v2Thread({
            status,
            lineage: {
              rootThreadId: "parent" as ThreadId,
              parentThreadId: "parent" as ThreadId,
              relationshipToParent: "subagent",
            },
          }),
        }),
      ).toBeNull();
    },
  );

  it("keeps an older activity run visible over a newer cancelled run", () => {
    expect(
      projectThreadAwarenessV2({
        environmentId: "env-1" as EnvironmentId,
        project,
        thread: v2Thread({ status: "cancelled", activityRunStatus: "running" }),
      }),
    ).toMatchObject({ phase: "running", headline: "Agent is working" });
  });

  it.each([
    ["only a dev server", "completed", [{ taskId: "dev", kind: "command" }]],
    ["a monitor", "running", [{ taskId: "watch", kind: "monitor" }]],
    [
      "a dev server and a subagent",
      "running",
      [
        { taskId: "dev", kind: "command" },
        { taskId: "review", kind: "subagent" },
      ],
    ],
  ] as const)("reports a completed run waiting on %s as %s", (_case, phase, tasks) => {
    expect(
      projectThreadAwarenessV2({
        environmentId: "env-1" as EnvironmentId,
        project,
        thread: v2Thread({ status: "completed", pendingBackgroundTasks: tasks }),
      }),
    ).toMatchObject({ phase });
  });

  it("prioritizes V2 user-input requests", () => {
    expect(
      projectThreadAwarenessV2({
        environmentId: "env-1" as EnvironmentId,
        project,
        thread: v2Thread({
          pendingRuntimeRequest: {
            id: RuntimeRequestId.make("request-1"),
            kind: "user_input",
            createdAt: updatedAt,
          },
        }),
      }),
    ).toMatchObject({ phase: "waiting_for_input", headline: "Waiting for input" });
  });

  it("does not present authentication refreshes as user approvals", () => {
    expect(
      projectThreadAwarenessV2({
        environmentId: "env-1" as EnvironmentId,
        project,
        thread: v2Thread({
          pendingRuntimeRequest: {
            id: RuntimeRequestId.make("request-auth-refresh"),
            kind: "auth_refresh",
            createdAt: updatedAt,
          },
        }),
      }),
    ).toMatchObject({ phase: "running", headline: "Agent is working" });
  });

  const delegatedLineage = {
    rootThreadId: "parent" as ThreadId,
    parentThreadId: "parent" as ThreadId,
    relationshipToParent: "subagent" as const,
  };
  const coordinatorWorkerLineage = {
    rootThreadId: "project-coordinator:proj-1" as ThreadId,
    parentThreadId: "project-coordinator:proj-1" as ThreadId,
    relationshipToParent: "subagent" as const,
  };

  it.each([
    ["a secret", "user_input", "turn-item:secret-request:worker:1", "waiting_for_input"],
    [
      "a checkout payment review",
      "user_input",
      "payment:v1:" + "b".repeat(64) + ":1",
      "waiting_for_input",
    ],
    ["a cloud delete confirmation", "user_input", "cloud-delete:v1:1", "waiting_for_input"],
    ["an access request", "permission", "turn-item:access-request:1", "waiting_for_approval"],
    ["a command approval", "command", "request-worker", "waiting_for_approval"],
  ] as const)("tells the owner when a nested subagent waits on %s", (_case, kind, id, phase) => {
    expect(
      projectThreadAwarenessV2({
        environmentId: "env-1" as EnvironmentId,
        project,
        thread: v2Thread({
          creationSource: "mcp",
          lineage: delegatedLineage,
          pendingRuntimeRequest: {
            id: RuntimeRequestId.make(id),
            kind,
            createdAt: updatedAt,
          },
        }),
      }),
    ).toMatchObject({ phase, threadId: "thread-2" });
  });

  it("keeps nested subagents quiet on ordinary user_input questions, unreadable-page cards, and advisor consults", () => {
    for (const thread of [
      v2Thread({
        creationSource: "mcp",
        lineage: delegatedLineage,
        pendingRuntimeRequest: {
          id: RuntimeRequestId.make("ask-user:nested:1"),
          kind: "user_input",
          createdAt: updatedAt,
        },
      }),
      v2Thread({
        creationSource: "mcp",
        lineage: delegatedLineage,
        pendingRuntimeRequest: {
          id: RuntimeRequestId.make("payment:v1:" + "a".repeat(64) + ":1"),
          kind: "user_input",
          unreadablePage: true,
          createdAt: updatedAt,
        },
      }),
      {
        ...v2Thread({
          creationSource: "mcp",
          lineage: coordinatorWorkerLineage,
          pendingRuntimeRequest: {
            id: RuntimeRequestId.make("ask-user:advisor:1"),
            kind: "user_input",
            createdAt: updatedAt,
          },
        }),
        purpose: "advisor" as const,
      },
    ]) {
      expect(
        projectThreadAwarenessV2({
          environmentId: "env-1" as EnvironmentId,
          project,
          thread,
        }),
      ).toBeNull();
    }
  });

  it("tells the owner when a direct coordinator worker asks an ordinary user_input question", () => {
    expect(
      projectThreadAwarenessV2({
        environmentId: "env-1" as EnvironmentId,
        project,
        thread: v2Thread({
          creationSource: "mcp",
          lineage: coordinatorWorkerLineage,
          pendingRuntimeRequest: {
            id: RuntimeRequestId.make("ask-user:worker:1"),
            kind: "user_input",
            createdAt: updatedAt,
          },
        }),
      }),
    ).toMatchObject({ phase: "waiting_for_input", threadId: "thread-2" });
    // Custom coordinator id configured on project workspaceSettings also counts.
    expect(
      projectThreadAwarenessV2({
        environmentId: "env-1" as EnvironmentId,
        project: {
          ...project,
          workspaceSettings: { coordinatorThreadId: "parent" as ThreadId },
        },
        thread: v2Thread({
          creationSource: "mcp",
          lineage: delegatedLineage,
          pendingRuntimeRequest: {
            id: RuntimeRequestId.make("ask-user:worker:custom"),
            kind: "user_input",
            createdAt: updatedAt,
          },
        }),
      }),
    ).toMatchObject({ phase: "waiting_for_input", threadId: "thread-2" });
  });

  it("keeps a delegated worker quiet while it refreshes authentication", () => {
    expect(
      projectThreadAwarenessV2({
        environmentId: "env-1" as EnvironmentId,
        project,
        thread: v2Thread({
          creationSource: "mcp",
          lineage: delegatedLineage,
          pendingRuntimeRequest: {
            id: RuntimeRequestId.make("request-worker-auth"),
            kind: "auth_refresh",
            createdAt: updatedAt,
          },
        }),
      }),
    ).toBeNull();
  });

  it("keeps a delegated worker quiet while the app answers its tool call", () => {
    expect(
      projectThreadAwarenessV2({
        environmentId: "env-1" as EnvironmentId,
        project,
        thread: v2Thread({
          creationSource: "mcp",
          lineage: delegatedLineage,
          pendingRuntimeRequest: {
            id: RuntimeRequestId.make("request-worker-tool"),
            kind: "dynamic_tool_call",
            createdAt: updatedAt,
          },
        }),
      }),
    ).toBeNull();
  });

  it("leaves a provider's own subagent request to its parent thread", () => {
    expect(
      projectThreadAwarenessV2({
        environmentId: "env-1" as EnvironmentId,
        project,
        thread: v2Thread({
          creationSource: "provider",
          lineage: delegatedLineage,
          pendingRuntimeRequest: {
            id: RuntimeRequestId.make("request-native"),
            kind: "command",
            createdAt: updatedAt,
          },
        }),
      }),
    ).toBeNull();
  });

  it("keeps an advisor thread quiet for ordinary questions and run lifecycle while surfacing genuine person-only approvals", () => {
    const advisorBase = {
      creationSource: "mcp" as const,
      purpose: "advisor" as const,
      lineage: {
        parentThreadId: "project-coordinator:proj-1" as ThreadId,
        rootThreadId: "project-coordinator:proj-1" as ThreadId,
        relationshipToParent: "subagent" as const,
      },
    };
    expect(
      projectThreadAwarenessV2({
        environmentId: "env-1" as EnvironmentId,
        project,
        thread: v2Thread({
          ...advisorBase,
          pendingRuntimeRequest: {
            id: RuntimeRequestId.make("ask-user:advisor:ordinary"),
            kind: "user_input",
            createdAt: updatedAt,
          },
        }),
      }),
    ).toBeNull();
    expect(
      projectThreadAwarenessV2({
        environmentId: "env-1" as EnvironmentId,
        project,
        thread: v2Thread({
          ...advisorBase,
          pendingRuntimeRequest: {
            id: RuntimeRequestId.make(`payment:v1:${"a".repeat(64)}:1`),
            kind: "user_input",
            unreadablePage: true,
            createdAt: updatedAt,
          },
        }),
      }),
    ).toBeNull();
    expect(
      projectThreadAwarenessV2({
        environmentId: "env-1" as EnvironmentId,
        project,
        thread: v2Thread({
          ...advisorBase,
          pendingRuntimeRequest: {
            id: RuntimeRequestId.make("cmd:advisor:1"),
            kind: "command",
            createdAt: updatedAt,
          },
        }),
      }),
    ).toMatchObject({ phase: "waiting_for_approval", threadId: "thread-2" });
    expect(
      projectThreadAwarenessV2({
        environmentId: "env-1" as EnvironmentId,
        project,
        thread: v2Thread({
          ...advisorBase,
          pendingRuntimeRequest: {
            id: RuntimeRequestId.make(`payment:v1:${"b".repeat(64)}:1`),
            kind: "user_input",
            createdAt: updatedAt,
          },
        }),
      }),
    ).toMatchObject({ phase: "waiting_for_input", threadId: "thread-2" });
  });
});
