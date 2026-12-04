import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import {
  buildThreadLaunchArguments,
  buildThreadSendArguments,
  formatThreadList,
  formatTimelineItem,
  modelSelectionOf,
  type ThreadStartInput,
} from "./thread.ts";
import { PROJECTS, refuse, runCliAgainst, withFakeStudio } from "./studioMcp.testkit.ts";

const start = (overrides: Partial<ThreadStartInput>): ThreadStartInput => ({
  projectId: "project-1",
  message: "Fix the login bug\nDetails follow.",
  title: undefined,
  model: undefined,
  provider: undefined,
  effort: undefined,
  runtimeMode: undefined,
  plan: false,
  machine: undefined,
  worktree: undefined,
  base: undefined,
  fromOrigin: false,
  repository: undefined,
  root: false,
  ...overrides,
});

const item = (position: number, type: string, text: string, status = "completed") => ({
  position,
  type,
  text,
  title: null,
  status,
  textTruncated: false,
});

describe("thread arguments", () => {
  it("maps start flags onto studio_thread_launch", () => {
    assert.deepStrictEqual(buildThreadLaunchArguments(start({})), {
      ok: true,
      value: {
        projectId: "project-1",
        title: "Fix the login bug",
        message: "Fix the login bug\nDetails follow.",
      },
    });
    assert.deepStrictEqual(
      buildThreadLaunchArguments(
        start({
          title: "Login",
          model: "claudeAgent/claude-opus-5-5",
          effort: "high",
          runtimeMode: "auto",
          plan: true,
          machine: "m4",
          worktree: "fix-login",
          base: "develop",
          fromOrigin: true,
          repository: "apps/web",
        }),
      ),
      {
        ok: true,
        value: {
          projectId: "project-1",
          title: "Login",
          message: "Fix the login bug\nDetails follow.",
          modelSelection: { instanceId: "claudeAgent", model: "claude-opus-5-5" },
          effort: "high",
          runtimeMode: "auto",
          interactionMode: "plan",
          machine: "m4",
          workspaceStrategy: {
            type: "worktree",
            baseRef: "develop",
            branch: "fix-login",
            startFromOrigin: true,
            repository: "apps/web",
          },
        },
      },
    );
    const idle = buildThreadLaunchArguments(start({ message: undefined, worktree: "spike" }));
    assert.deepStrictEqual(idle, {
      ok: true,
      value: {
        projectId: "project-1",
        title: "spike",
        workspaceStrategy: { type: "worktree", baseRef: "main", branch: "spike" },
      },
    });
    assert.deepStrictEqual(buildThreadLaunchArguments(start({ root: true })).ok && true, true);
  });

  it("refuses flag sets that name no single folder or model", () => {
    assert.strictEqual(buildThreadLaunchArguments(start({ root: true, worktree: "x" })).ok, false);
    assert.strictEqual(buildThreadLaunchArguments(start({ base: "main" })).ok, false);
    assert.strictEqual(buildThreadLaunchArguments(start({ model: "opus" })).ok, false);
    assert.deepStrictEqual(modelSelectionOf("gpt-6", "codex"), {
      ok: true,
      value: { modelSelection: { instanceId: "codex", model: "gpt-6" } },
    });
    assert.deepStrictEqual(modelSelectionOf(undefined, "codex"), {
      ok: true,
      value: { provider: "codex" },
    });
  });

  it("maps send flags onto studio_thread_send", () => {
    assert.deepStrictEqual(
      buildThreadSendArguments({
        thread: "[T](studio://thread/t-1)",
        message: "Also add a test",
        mode: "steer",
        machine: undefined,
      }),
      { threadId: "studio://thread/t-1", message: "Also add a test", mode: "steer" },
    );
  });

  it("prints messages as a transcript and activity as one line", () => {
    assert.strictEqual(formatTimelineItem(item(1, "user_message", "Hi")), "user:\nHi\n");
    assert.strictEqual(formatTimelineItem(item(2, "assistant_message", "  ")), null);
    assert.strictEqual(
      formatTimelineItem({ ...item(3, "tool_call", ""), title: "Read file" }),
      "· tool call: Read file",
    );
    assert.strictEqual(formatThreadList({ threads: [] }), "No threads match.");
  });
});

const launched = {
  threadId: "thread-9",
  threadLink: "[Fix](studio://thread/thread-9)",
  projectId: "project-1",
  modelSelection: { instanceId: "claudeAgent", model: "claude-opus-5-5" },
  runId: "run-1",
  status: "running",
};

describe("thread verbs against a running app", () => {
  it.effect("starts a thread in the project named by title, in a worktree, and waits", () =>
    withFakeStudio(
      {
        studio_project_list: () => PROJECTS,
        studio_thread_launch: () => launched,
        studio_threads_wait: () => ({
          mode: "all",
          timedOut: false,
          threads: [
            {
              ref: "thread-9",
              machine: "local",
              threadId: "thread-9",
              runId: "run-1",
              status: "completed",
              done: true,
              lastReply: "Fixed in login.ts.",
              lastReplyTruncated: false,
            },
          ],
        }),
      },
      (studio) =>
        Effect.gen(function* () {
          const run = yield* runCliAgainst(studio, [
            "thread",
            "start",
            "--project",
            "Shop API",
            "-m",
            "Fix the login bug",
            "--model",
            "claudeAgent/claude-opus-5-5",
            "--worktree",
            "fix-login",
            "--from-origin",
            "--wait",
            "--timeout",
            "30s",
          ]);
          assert.strictEqual(run.failure, null);
          assert.strictEqual(run.exitCode, 0);
          assert.include(run.out, "Started thread thread-9 in Shop API on claude-opus-5-5.");
          assert.include(run.out, "Fixed in login.ts.");
          assert.deepStrictEqual(studio.calls[1], {
            name: "studio_thread_launch",
            args: {
              projectId: "project-2",
              title: "Fix the login bug",
              message: "Fix the login bug",
              modelSelection: { instanceId: "claudeAgent", model: "claude-opus-5-5" },
              workspaceStrategy: {
                type: "worktree",
                baseRef: "main",
                branch: "fix-login",
                startFromOrigin: true,
              },
            },
          });
          assert.deepStrictEqual(studio.calls[2]?.args, {
            threads: ["studio://thread/thread-9"],
            mode: "all",
            timeoutMs: 30_000,
          });
        }),
    ),
  );

  it.effect("prints the tool's JSON with --json and exits 2 when a wait times out", () =>
    withFakeStudio(
      {
        studio_threads_wait: () => ({
          mode: "any",
          timedOut: true,
          threads: [
            {
              ref: "t-1",
              machine: "local",
              threadId: "t-1",
              runId: "r",
              status: "running",
              done: false,
              lastReply: null,
              lastReplyTruncated: false,
            },
          ],
        }),
      },
      (studio) =>
        Effect.gen(function* () {
          const run = yield* runCliAgainst(studio, [
            "thread",
            "wait",
            "[One](studio://thread/t-1)",
            "t-2",
            "--any",
            "--json",
          ]);
          assert.strictEqual(run.exitCode, 2);
          assert.strictEqual((JSON.parse(run.out) as { timedOut: boolean }).timedOut, true);
          assert.deepStrictEqual(studio.calls[0]?.args, {
            threads: ["studio://thread/t-1", "t-2"],
            mode: "any",
            timeoutMs: 600_000,
          });
        }),
    ),
  );

  it.effect("sends, steers and reports a held queue", () =>
    withFakeStudio(
      {
        studio_thread_send: (args) => ({
          threadId: args.threadId,
          messageId: "m",
          runId: "r",
          status: "running",
          delivery: args.mode === "steer" ? "steered" : "queued",
          ...(args.mode === "queue" ? { queueHeld: true } : {}),
        }),
      },
      (studio) =>
        Effect.gen(function* () {
          const steered = yield* runCliAgainst(studio, ["thread", "steer", "t-1", "Use pnpm"]);
          assert.include(steered.out, "Message steered in t-1.");
          assert.deepStrictEqual(studio.calls[0]?.args, {
            threadId: "t-1",
            message: "Use pnpm",
            mode: "steer",
          });
          const held = yield* runCliAgainst(studio, [
            "thread",
            "send",
            "t-1",
            "Later",
            "--mode",
            "queue",
          ]);
          assert.strictEqual(held.exitCode, 1);
          assert.include(held.out, "its queue is held");
          const heldJson = yield* runCliAgainst(studio, [
            "thread",
            "send",
            "t-1",
            "Later",
            "--mode",
            "queue",
            "--wait",
            "--json",
          ]);
          assert.strictEqual(heldJson.exitCode, 1);
          assert.strictEqual((JSON.parse(heldJson.out) as { queueHeld: boolean }).queueHeld, true);
          const both = yield* runCliAgainst(studio, [
            "thread",
            "send",
            "t-1",
            "Now",
            "--follow",
            "--json",
          ]);
          assert.strictEqual(both.exitCode, 1);
          assert.include(both.err, "--follow prints the thread as text");
        }),
    ),
  );

  it.effect("keeps --json whole: a launch that starts nothing exits 1 with the result", () =>
    withFakeStudio(
      {
        studio_project_list: () => PROJECTS,
        studio_thread_launch: (args) =>
          args.message === undefined
            ? { threadId: "thread-5", projectId: "project-1", runId: null, status: null }
            : { launched: false, message: "This project needs SpecWeave first." },
      },
      (studio) =>
        Effect.gen(function* () {
          const start = ["thread", "start", "--project", "project-1", "--wait", "--json"];
          const refused = yield* runCliAgainst(studio, [...start, "-m", "Plan it"]);
          assert.strictEqual(refused.exitCode, 1);
          assert.strictEqual(
            (JSON.parse(refused.out) as { message: string }).message,
            "This project needs SpecWeave first.",
          );
          // An idle thread has no run to wait for; the launch result is still printed.
          const idle = yield* runCliAgainst(studio, start);
          assert.strictEqual(idle.exitCode, 0);
          assert.strictEqual((JSON.parse(idle.out) as { threadId: string }).threadId, "thread-5");
        }),
    ),
  );

  it.effect("sets the exit code from the wait under --json too", () => {
    let outcome: Record<string, unknown> = {};
    return withFakeStudio(
      {
        studio_project_list: () => PROJECTS,
        studio_thread_launch: () => launched,
        studio_thread_send: () => ({ threadId: "t-1", delivery: "started" }),
        studio_threads_wait: () => outcome,
      },
      (studio) =>
        Effect.gen(function* () {
          const start = ["thread", "start", "--project", "project-1", "-m", "Go", "--wait"];
          outcome = { timedOut: true, threads: [{ threadId: "thread-9", status: "running" }] };
          const late = yield* runCliAgainst(studio, [...start, "--json"]);
          assert.strictEqual(late.exitCode, 2);
          assert.strictEqual(
            (JSON.parse(late.out) as { waited: { timedOut: boolean } }).waited.timedOut,
            true,
          );
          outcome = { timedOut: false, threads: [{ threadId: "t-1", status: "failed" }] };
          const failed = yield* runCliAgainst(studio, [
            "thread",
            "send",
            "t-1",
            "Go",
            "--wait",
            "--json",
          ]);
          assert.strictEqual(failed.exitCode, 1);
          assert.strictEqual((JSON.parse(failed.out) as { delivery: string }).delivery, "started");
        }),
    );
  });

  it.effect("follows from now: a reply still streaming at attach is printed when it ends", () => {
    const timeline = [
      item(1, "user_message", "Go"),
      item(2, "assistant_message", "Work", "running"),
    ];
    return withFakeStudio(
      {
        studio_thread_wait: () => {
          timeline[1] = item(2, "assistant_message", "Work is done.");
          return { threadId: "t-1", status: "completed", timedOut: false };
        },
        studio_thread_read: (args) => {
          const after = typeof args.afterPosition === "number" ? args.afterPosition : -1;
          return { items: timeline.filter((entry) => entry.position > after), hasMore: false };
        },
      },
      (studio) =>
        Effect.gen(function* () {
          const run = yield* runCliAgainst(studio, ["thread", "follow", "t-1"]);
          assert.strictEqual(run.exitCode, 0);
          assert.strictEqual(run.out, "assistant:\nWork is done.\n");
        }),
    );
  });

  it.effect("send --follow prints a reply that lands as the message is sent", () => {
    const timeline = [item(1, "user_message", "Go"), item(2, "assistant_message", "Done.")];
    return withFakeStudio(
      {
        studio_thread_send: () => {
          timeline.push(
            item(3, "user_message", "More"),
            item(4, "assistant_message", "More done."),
          );
          return {
            threadId: "t-1",
            threadLink: "[T](studio://thread/env-2/t-1)",
            delivery: "started",
          };
        },
        studio_thread_wait: () => ({ threadId: "t-1", status: "completed", timedOut: false }),
        studio_thread_read: (args) => {
          const after = typeof args.afterPosition === "number" ? args.afterPosition : -1;
          const items = timeline.filter((entry) => entry.position > after);
          return { items, hasMore: false };
        },
      },
      (studio) =>
        Effect.gen(function* () {
          const run = yield* runCliAgainst(studio, ["thread", "send", "t-1", "More", "--follow"]);
          assert.strictEqual(run.exitCode, 0);
          assert.include(run.out, "user:\nMore\n");
          assert.include(run.out, "assistant:\nMore done.\n");
          assert.notInclude(run.out, "assistant:\nDone.\n");
          // After the send the thread is addressed by its link, which also reaches another machine.
          assert.strictEqual(
            studio.calls.find((call) => call.name === "studio_thread_wait")?.args.threadId,
            "studio://thread/env-2/t-1",
          );
        }),
    );
  });

  it.effect("lists a project's threads and shows one", () =>
    withFakeStudio(
      {
        studio_project_list: () => PROJECTS,
        studio_thread_list: () => ({
          projectId: "project-1",
          currentThreadId: null,
          total: 1,
          nextCursor: null,
          threads: [
            {
              threadId: "t-1",
              title: "Fix login",
              status: "idle",
              model: "claude-opus-5-5",
              updatedAt: "2026-12-04T10:15:00.000Z",
            },
          ],
        }),
        studio_thread_read: () => ({
          thread: {
            threadId: "t-1",
            title: "Fix login",
            status: "idle",
            model: "claude-opus-5-5",
            runtimeMode: "auto",
            branch: "fix-login",
            worktreePath: "/wt/fix-login",
          },
          items: [item(1, "user_message", "Fix it"), item(2, "assistant_message", "Done.")],
          hasMore: false,
          nextPosition: null,
        }),
      },
      (studio) =>
        Effect.gen(function* () {
          const listed = yield* runCliAgainst(studio, [
            "thread",
            "list",
            "--project",
            "project-1",
            "--status",
            "idle,running",
            "--open",
          ]);
          assert.include(
            listed.out,
            "t-1     idle    claude-opus-5-5  2026-12-04 10:15  Fix login",
          );
          assert.deepStrictEqual(studio.calls[1]?.args, {
            projectId: "project-1",
            limit: 30,
            statuses: ["idle", "running"],
            settled: false,
          });
          const shown = yield* runCliAgainst(studio, ["thread", "show", "t-1"]);
          assert.include(shown.out, "Fix login (t-1)");
          assert.include(shown.out, "folder /wt/fix-login");
          assert.include(shown.out, "assistant:\nDone.");
          assert.strictEqual(studio.calls[2]?.args.acknowledgeResult, false);
        }),
    ),
  );

  it.effect(
    "follows a thread: prints each finished message once, in order, until the run settles",
    () => {
      const timeline = [
        item(1, "user_message", "Go"),
        item(2, "assistant_message", "Working", "running"),
      ];
      let waits = 0;
      return withFakeStudio(
        {
          studio_thread_wait: () => {
            waits += 1;
            if (waits === 2) {
              timeline[1] = item(2, "assistant_message", "Working on it.");
              timeline.push(item(3, "assistant_message", "All done."));
            }
            return {
              threadId: "t-1",
              runId: "r",
              status: waits >= 2 ? "completed" : "running",
              timedOut: waits < 2,
            };
          },
          studio_thread_read: (args) => {
            const after = typeof args.afterPosition === "number" ? args.afterPosition : -1;
            return { items: timeline.filter((entry) => entry.position > after), hasMore: false };
          },
        },
        (studio) =>
          Effect.gen(function* () {
            const run = yield* runCliAgainst(studio, ["thread", "follow", "t-1", "--history"]);
            assert.strictEqual(run.exitCode, 0);
            assert.strictEqual(
              run.out,
              ["user:\nGo\n", "assistant:\nWorking on it.\n", "assistant:\nAll done.\n"].join("\n"),
            );
          }),
      );
    },
  );

  it.effect("exits 1 with the tool's words when the app refuses", () =>
    withFakeStudio(
      { studio_thread_interrupt: () => refuse("thread_not_found", "No thread t-9 here.") },
      (studio) =>
        Effect.gen(function* () {
          const run = yield* runCliAgainst(studio, ["thread", "stop", "t-9"]);
          assert.strictEqual(run.exitCode, 1);
          assert.strictEqual(run.err, "No thread t-9 here. (thread_not_found)");
        }),
    ),
  );

  it.effect("asks for a token when only --url is given", () =>
    Effect.gen(function* () {
      const run = yield* runCliAgainst(null, [
        "thread",
        "show",
        "t-1",
        "--url",
        "http://127.0.0.1:9",
      ]);
      assert.strictEqual(run.exitCode, 1);
      assert.include(run.err, "--url needs a token");
    }),
  );
});
