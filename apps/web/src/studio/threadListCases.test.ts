import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";
import { EnvironmentId, ProjectId } from "@specweave-studio/contracts";
import cases from "@specweave-studio/shared/threadList.cases.json";
import { describe, expect, it } from "vite-plus/test";

import { logicalProjectThreads } from "./projectDomain";
import { projectThreadGroup } from "./projectWorkspaceModel";

type ThreadGroup = ReturnType<typeof projectThreadGroup>;

/**
 * The shared iOS fixture still uses the legacy 5-group taxonomy where Failed,
 * Stopped, Planned, and Finished collapse into "Idle". Web classifies those
 * into the 9 canonical groups; map them back when checking iPhone parity.
 */
function legacyIphoneGroup(group: ThreadGroup): string {
  switch (group) {
    case "Failed":
    case "Stopped":
    case "Planned":
    case "Finished":
      return "Idle";
    case "Unknown":
      return "Offline";
    default:
      return group;
  }
}

const CANONICAL_ATTENTION_GROUPS: Readonly<Record<string, ThreadGroup>> = {
  "provider failure": "Failed",
  "interrupted with an empty queue": "Stopped",
  "held after Stop": "Stopped",
  "handed off after a limit": "Failed",
};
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
    const group = projectThreadGroup(row);
    expect(group).toBe(CANONICAL_ATTENTION_GROUPS[input.name] ?? input.group);
    expect(legacyIphoneGroup(group)).toBe(input.group);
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
    const group = projectThreadGroup(row!);
    expect(group).toBe(thread.group === "Idle" ? "Planned" : thread.group);
    expect(legacyIphoneGroup(group)).toBe(thread.group);
    expect(
      modelLabel(providers.get(thread.provider) ?? null, thread.provider, thread.model).full,
    ).toBe(thread.label);
  });
});
