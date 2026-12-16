import { describe, expect, it } from "@effect/vitest";
import { ProjectId, ThreadId, type OrchestrationV2ThreadShell } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import { guardTopicLaunch } from "../mcp/topicLaunch.ts";
import { coordinatorTurnNote, topicOwner, topicRefusal } from "./coordinatorRouting.ts";

const parent = { id: ThreadId.make("coordinator"), projectId: ProjectId.make("p") };
const topic = {
  id: ThreadId.make("rlhf"),
  projectId: parent.projectId,
  title: "RLHF and rewards",
  status: "completed",
  archivedAt: null,
  deletedAt: null,
  lineage: { parentThreadId: parent.id },
} as OrchestrationV2ThreadShell;

describe("coordinator routing", () => {
  it("distinguishes a tutorial from simple answers, decisions, and worker events", () => {
    const note = (words: string | null, completion = false) =>
      coordinatorTurnNote({ coordinator: true, words, completion });
    expect(note("Объясни подробно RLHF со схемами")).toContain("studio_thread_list");
    expect(note("What does RLHF mean?")).toBe("");
    expect(note("Briefly, what is a deep dive?")).toBe("");
    expect(note(null)).toBe("");
    expect(note("Explain in detail", true)).toContain("End silently");
    expect(note("Explain in detail", true)).not.toContain("start one");
  });
  it("ignores unrelated, archived, moved, advisor and foreign topics and respects holds", () => {
    const others = [
      { title: "Screenshot identification" },
      { archivedAt: {} },
      { deletedAt: {} },
      { movedTo: {} },
      { purpose: "advisor" },
      { projectId: "other" },
    ].map((change) => ({ ...topic, ...change }) as OrchestrationV2ThreadShell);
    expect(topicOwner(parent, topic.title, others)).toBeUndefined();
    expect(topicOwner(parent, "RLHF  AND rewards", [...others, topic])).toBe(topic);
    expect(topicRefusal({ ...topic, heldQueuedCount: 1 })).not.toContain("studio_thread_send");
    expect(topicRefusal({ ...topic, status: "interrupted" })).toContain("Respect Stop");
  });
  it.effect("serializes competing starts and lets a replay reach its command receipt", () =>
    Effect.gen(function* () {
      const peers: OrchestrationV2ThreadShell[] = [];
      const launch = (id: ThreadId) =>
        guardTopicLaunch(
          {
            parent,
            title: topic.title,
            threadId: id,
            coordinator: true,
            threads: { listProjectThreads: () => Effect.succeed([...peers]) },
          },
          Effect.yieldNow.pipe(
            Effect.map(() => {
              if (!peers.some((p) => p.id === id)) peers.push({ ...topic, id });
              return id;
            }),
          ),
        );
      const results = yield* Effect.all(
        [launch(topic.id), launch(ThreadId.make("second"))].map((effect) => Effect.result(effect)),
        { concurrency: "unbounded" },
      );
      expect(peers).toHaveLength(1);
      expect(results.map((r) => r._tag).sort()).toEqual(["Failure", "Success"]);
      expect(yield* launch(peers[0]!.id)).toEqual(peers[0]!.id);
    }),
  );
});
