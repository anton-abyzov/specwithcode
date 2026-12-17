import {
  ORCHESTRATION_CACHE_SCHEMA_VERSION,
  StoredOrchestrationShellSnapshot,
} from "@specweave-studio/client-runtime/platform";
import {
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type OrchestrationV2ThreadShell,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { makeStoredShellTextEncoder } from "./shellCacheText";

const now = DateTime.makeUnsafe("2026-06-20T00:00:00.000Z");
const providerInstanceId = ProviderInstanceId.make("codex");
const plainEncode = Schema.encodeSync(Schema.fromJsonString(StoredOrchestrationShellSnapshot));

function shell(id: string, title = `Thread ${id}`): OrchestrationV2ThreadShell {
  const threadId = ThreadId.make(id);
  return {
    id: threadId,
    projectId: ProjectId.make("project-1"),
    title,
    providerInstanceId,
    modelSelection: { instanceId: providerInstanceId, model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
    forkedFrom: null,
    createdBy: "user",
    creationSource: "web",
    latestRunId: null,
    latestRunStartedAt: now,
    activeRunId: null,
    status: "idle",
    pendingRuntimeRequest: null,
    latestVisibleMessage: null,
    latestUserMessageAt: null,
    hasActionableProposedPlan: false,
    itemCount: 0,
    visibleItemCount: 0,
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: null,
    deletedAt: null,
  };
}

describe("stored shell text", () => {
  it("matches the plain encode byte for byte, also after reusing unchanged threads", () => {
    const encode = makeStoredShellTextEncoder();
    const threads = ["a", "b", "c"].map((id) => shell(id));
    const stored = {
      schemaVersion: ORCHESTRATION_CACHE_SCHEMA_VERSION,
      environmentId: "environment-1",
      snapshot: {
        schemaVersion: 1 as const,
        snapshotSequence: 7,
        projects: [],
        // Text that looks like the placeholders must survive as it is.
        threads: [...threads, shell("d", '"threads":[] \u0000threads:\u0000 $& ü')],
        archivedThreads: [shell("archived")],
      },
    } as unknown as typeof StoredOrchestrationShellSnapshot.Type;
    expect(Effect.runSync(encode(stored))).toBe(plainEncode(stored));

    const next = {
      ...stored,
      snapshot: {
        ...stored.snapshot,
        snapshotSequence: 8,
        threads: stored.snapshot.threads.map((thread, index) =>
          index === 1
            ? { ...thread, title: "Streaming", updatedAt: DateTime.add(now, { seconds: 1 }) }
            : thread,
        ),
      },
    };
    const text = Effect.runSync(encode(next));
    expect(text).toBe(plainEncode(next));
    expect(
      Schema.decodeSync(Schema.fromJsonString(StoredOrchestrationShellSnapshot))(text).snapshot
        .threads[1]?.title,
    ).toBe("Streaming");
  });
});
