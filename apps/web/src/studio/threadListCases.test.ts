import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";
import { EnvironmentId, ProjectId } from "@specweave-studio/contracts";
import cases from "@specweave-studio/shared/threadList.cases.json";
import { describe, expect, it } from "vite-plus/test";

import { logicalProjectThreads } from "./projectDomain";
import { projectThreadGroup } from "./projectWorkspaceModel";
import { modelLabel, type ProviderNameSource } from "./shellModel";

// One project's thread list, shared with the iPhone
// (apps/ios/SWCKit/Tests/SWCFeaturesTests/ThreadListCasesTests.swift): which
// threads are listed, the group each sits in and the line under its title.

type ThreadCase = (typeof cases.threads)[number] & {
  parent?: string;
  imported?: boolean;
  settled?: boolean;
  deleted?: boolean;
  group?: string;
  label?: string;
};

const at = "2026-11-10T15:00:00.000Z";

function shell(
  thread: ThreadCase,
  attention?: (typeof cases.attention)[number],
): EnvironmentThreadShell {
  return {
    id: thread.id,
    environmentId: cases.environmentId,
    projectId: cases.projectId,
    title: thread.title,
    createdBy: thread.createdBy,
    lineage: {
      parentThreadId: thread.parent ?? null,
      relationshipToParent: thread.parent ? "subagent" : null,
      rootThreadId: thread.parent ?? thread.id,
    },
    forkedFrom: null,
    modelSelection: { instanceId: thread.provider, model: thread.model },
    runtime: attention
      ? { status: attention.status, lastErrorClass: attention.error ?? null }
      : null,
    heldQueuedCount: attention?.held,
    reportedBlocker: attention?.blocker ?? null,
    executionState: attention?.fenced ? "fenced" : "running",
    latestRun: null,
    latestUserMessageAt: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: attention?.plan ?? false,
    pendingBackgroundTasks: [],
    historyOrigin: thread.imported ? "v1_import" : undefined,
    settledOverride: thread.settled || attention?.resolved ? "settled" : null,
    archivedAt: null,
    deletedAt: thread.deleted ? at : null,
    createdAt: at,
    updatedAt: at,
  } as unknown as EnvironmentThreadShell;
}

const providers = new Map<string, ProviderNameSource>(
  cases.providers.map((provider) => [
    provider.instanceId,
    { driverKind: provider.driver, displayName: provider.displayName, models: provider.models },
  ]),
);

describe("thread list, shared cases", () => {
  const threads: ThreadCase[] = cases.threads;
  const listed = logicalProjectThreads(
    threads.map((thread) => shell(thread)),
    [
      {
        environmentId: EnvironmentId.make(cases.environmentId),
        projectId: ProjectId.make(cases.projectId),
        coordinatorThreadId: null,
      },
    ],
    true,
  );

  it.each(cases.attention)("groups $name like the iPhone", (input) => {
    const row = shell(
      threads.find((thread) => thread.id === "thr_login")!,
      input,
    );
    expect(projectThreadGroup(row)).toBe(input.group);
  });

  it("lists the threads the iPhone lists", () => {
    expect(listed.map((thread) => thread.id).sort()).toEqual(
      threads
        .filter((thread) => thread.listed)
        .map((thread) => thread.id)
        .sort(),
    );
  });

  it.each(threads.filter((thread) => thread.listed))("groups and labels $name", (thread) => {
    const row = listed.find((candidate) => candidate.id === thread.id);
    expect(row).toBeDefined();
    expect(projectThreadGroup(row!)).toBe(thread.group);
    expect(
      modelLabel(providers.get(thread.provider) ?? null, thread.provider, thread.model).full,
    ).toBe(thread.label);
  });
});
