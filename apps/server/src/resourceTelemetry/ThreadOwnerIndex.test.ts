import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import { makeWithSources, type ThreadOwnerSources } from "./ThreadOwnerIndex.ts";

type ThreadRows = Effect.Success<ThreadOwnerSources["readThreads"]>;

const shell = (
  id: string,
  projectId: string,
  options: {
    readonly worktreePath?: string | null;
    readonly activeRunId?: string | null;
    readonly activityRunStatus?: string | null;
    readonly deleted?: boolean;
  } = {},
) =>
  ({
    id,
    projectId,
    title: `Title ${id}`,
    worktreePath: options.worktreePath ?? null,
    activeRunId: options.activeRunId ?? null,
    activityRunStatus: options.activityRunStatus ?? null,
    deletedAt: options.deleted === true ? "2026-12-17T00:00:00.000Z" : null,
  }) as unknown as NonNullable<ThreadRows>[number];

const counting = (threads: () => ThreadRows) => {
  const reads = { threads: 0, projects: 0 };
  const titles = { projectTwo: "Project two" };
  const sources: ThreadOwnerSources = {
    readThreads: Effect.sync(() => {
      reads.threads += 1;
      return threads();
    }),
    readProjects: Effect.sync(() => {
      reads.projects += 1;
      return [
        { id: "project-1", title: "Persi" },
        { id: "project-2", title: titles.projectTwo },
      ] as never;
    }),
  };
  return { reads, titles, sources };
};

describe("ThreadOwnerIndex", () => {
  it.effect("covers threads of every project with title, project, worktree and working state", () =>
    Effect.gen(function* () {
      const { sources } = counting(() => [
        shell("thread-a", "project-1", { worktreePath: "/w/a", activeRunId: "run-1" }),
        shell("thread-b", "project-2", { activityRunStatus: "preparing" }),
        shell("thread-c", "project-2"),
        shell("thread-gone", "project-1", { deleted: true }),
      ]);
      const index = yield* makeWithSources(sources);
      yield* index.refresh;
      const threads = yield* index.get;
      assert.deepStrictEqual([...threads.keys()].toSorted(), ["thread-a", "thread-b", "thread-c"]);
      assert.deepStrictEqual(threads.get("thread-a"), {
        threadId: "thread-a",
        title: "Title thread-a",
        projectId: "project-1",
        projectTitle: "Persi",
        worktreePath: "/w/a",
        working: true,
        activeRunId: "run-1",
      });
      assert.strictEqual(threads.get("thread-b")?.projectTitle, "Project two");
      assert.strictEqual(threads.get("thread-b")?.working, true);
      assert.strictEqual(threads.get("thread-c")?.working, false);
    }),
  );

  it.effect(
    "reads at most once per 10 seconds and re-reads project titles once a minute or for a new project",
    () =>
      Effect.gen(function* () {
        let threads = [shell("thread-a", "project-1")];
        const { reads, titles, sources } = counting(() => threads);
        const index = yield* makeWithSources(sources);
        yield* index.refresh;
        const cached = yield* index.get;
        yield* TestClock.adjust("9 seconds");
        yield* index.refresh;
        assert.deepStrictEqual(reads, { threads: 1, projects: 1 });

        yield* TestClock.adjust("1 second");
        yield* index.refresh;
        assert.deepStrictEqual(reads, { threads: 2, projects: 1 });
        assert.strictEqual(yield* index.get, cached);

        threads = [shell("thread-a", "project-1"), shell("thread-b", "project-2")];
        yield* TestClock.adjust("10 seconds");
        yield* index.refresh;
        assert.deepStrictEqual(reads, { threads: 3, projects: 1 });
        assert.strictEqual((yield* index.get).get("thread-b")?.projectTitle, "Project two");

        threads = [shell("thread-a", "project-1"), shell("thread-n", "project-new")];
        yield* TestClock.adjust("10 seconds");
        yield* index.refresh;
        assert.deepStrictEqual(reads, { threads: 4, projects: 2 });

        // A project the list does not have is not asked for again on every refresh.
        yield* TestClock.adjust("10 seconds");
        yield* index.refresh;
        assert.deepStrictEqual(reads, { threads: 5, projects: 2 });

        // Titles are re-read once a minute, so a rename shows.
        titles.projectTwo = "Renamed";
        yield* TestClock.adjust("50 seconds");
        yield* index.refresh;
        assert.deepStrictEqual(reads, { threads: 6, projects: 3 });
        threads = [shell("thread-b", "project-2")];
        yield* TestClock.adjust("10 seconds");
        yield* index.refresh;
        assert.strictEqual((yield* index.get).get("thread-b")?.projectTitle, "Renamed");
      }),
  );
});
