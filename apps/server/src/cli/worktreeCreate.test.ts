import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { PROJECTS, runCliAgainst, withFakeStudio } from "./studioMcp.testkit.ts";

describe("worktree verbs against a running app", () => {
  // On the real clock: the command sleeps between its reads of the thread.
  it.live("creates an app-owned worktree bound to a new idle thread and prints its folder", () => {
    let reads = 0;
    return withFakeStudio(
      {
        studio_project_list: () => PROJECTS,
        studio_thread_launch: () => ({
          threadId: "thread-3",
          projectId: "project-1",
          runId: null,
          status: null,
        }),
        // The folder is known only once preparation ends.
        studio_thread_read: () => {
          reads += 1;
          return {
            thread:
              reads < 2
                ? { worktreePath: null, branch: null }
                : { worktreePath: "/wt/spike", branch: "spike" },
            items: [],
          };
        },
      },
      (studio) =>
        Effect.gen(function* () {
          const run = yield* runCliAgainst(studio, [
            "worktree",
            "create",
            "--project",
            "/work/shop",
            "--branch",
            "spike",
            "--base",
            "develop",
            "--json",
          ]);
          assert.strictEqual(run.failure, null);
          assert.strictEqual(run.exitCode, 0);
          assert.deepStrictEqual(JSON.parse(run.out), {
            threadId: "thread-3",
            worktreePath: "/wt/spike",
            branch: "spike",
            projectId: "project-1",
          });
          assert.deepStrictEqual(studio.calls[1], {
            name: "studio_thread_launch",
            args: {
              projectId: "project-1",
              title: "spike",
              workspaceStrategy: { type: "worktree", baseRef: "develop", branch: "spike" },
            },
          });
        }),
    );
  });

  it.effect("exits 1 and passes on the app's note when the thread got no worktree", () =>
    withFakeStudio(
      {
        studio_project_list: () => PROJECTS,
        studio_thread_launch: () => ({
          threadId: "thread-4",
          projectId: "project-1",
          workspaceNotice: "Use worktrees is off for this project.",
        }),
      },
      (studio) =>
        Effect.gen(function* () {
          const run = yield* runCliAgainst(studio, [
            "worktree",
            "create",
            "--project",
            "project-1",
            "--branch",
            "spike",
          ]);
          assert.include(run.err, "Use worktrees is off for this project.");
          assert.strictEqual(run.exitCode, 1);
          // No worktree is coming, so the command never polls for one.
          assert.deepStrictEqual(
            studio.calls.map((call) => call.name),
            ["studio_project_list", "studio_thread_launch"],
          );
        }),
    ),
  );

  it.effect("lists a thread's branches and their folders", () =>
    withFakeStudio(
      {
        studio_worktree_list: () => ({
          refs: [
            { name: "main", current: false, isDefault: true, worktreePath: "/work/shop" },
            { name: "spike", current: true, isDefault: false, worktreePath: "/wt/spike" },
            { name: "old", current: false, isDefault: false, worktreePath: null },
          ],
          isRepo: true,
          hasPrimaryRemote: true,
          nextCursor: null,
          totalCount: 3,
        }),
      },
      (studio) =>
        Effect.gen(function* () {
          const run = yield* runCliAgainst(studio, [
            "worktree",
            "list",
            "[Spike](studio://thread/thread-3)",
            "--query",
            "s",
          ]);
          assert.strictEqual(
            run.out,
            [
              "BRANCH  CURRENT  FOLDER",
              "main             /work/shop",
              "spike   yes      /wt/spike",
              "old              -",
            ].join("\n"),
          );
          assert.deepStrictEqual(studio.calls[0]?.args, {
            threadId: "thread-3",
            refKind: "local",
            limit: 50,
            query: "s",
          });
          assert.strictEqual(studio.calls[0]?.args.threadId, "thread-3");
          const remote = yield* runCliAgainst(studio, [
            "worktree",
            "list",
            "studio://thread/env-2/thread-3",
          ]);
          assert.strictEqual(remote.exitCode, 1);
          assert.include(remote.err, "on another machine");
        }),
    ),
  );
});
