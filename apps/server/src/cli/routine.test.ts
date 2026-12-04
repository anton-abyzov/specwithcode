import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { buildSchedule, describeSchedule, type ScheduleFlags } from "./routine.ts";
import { PROJECTS, runCliAgainst, withFakeStudio } from "./studioMcp.testkit.ts";

const flags = (overrides: Partial<ScheduleFlags>): ScheduleFlags => ({
  every: undefined,
  at: undefined,
  weekdays: undefined,
  monthly: undefined,
  once: undefined,
  manual: false,
  webhook: false,
  ...overrides,
});

const task = (overrides: Record<string, unknown> = {}) => ({
  scheduledTaskId: "routine-1",
  title: "Disk watch",
  prompt: "Check the disk",
  enabled: true,
  projectId: "project-1",
  boundThreadId: null,
  schedule: { type: "interval", everyMs: 1_800_000 },
  nextRunAt: "2026-12-04T11:00:00.000Z",
  lastRunStatus: "never",
  ...overrides,
});

describe("routine triggers", () => {
  it("builds each trigger from its flags", () => {
    assert.deepStrictEqual(buildSchedule(flags({ every: "30m" })), {
      ok: true,
      value: { type: "interval", everyMs: 1_800_000 },
    });
    assert.deepStrictEqual(buildSchedule(flags({ at: "09:30" })), {
      ok: true,
      value: { type: "fixed_time", timeOfDay: "09:30" },
    });
    assert.deepStrictEqual(buildSchedule(flags({ at: "09:30", weekdays: "fri,Mon,1" })), {
      ok: true,
      value: { type: "fixed_time", timeOfDay: "09:30", weekdays: [1, 5] },
    });
    assert.deepStrictEqual(buildSchedule(flags({ at: "07:00", monthly: 1 })), {
      ok: true,
      value: { type: "monthly", dayOfMonth: 1, timeOfDay: "07:00" },
    });
    assert.deepStrictEqual(buildSchedule(flags({ once: "2027-01-15T09:00:00-05:00" })), {
      ok: true,
      value: { type: "once", at: "2027-01-15T14:00:00.000Z" },
    });
    assert.deepStrictEqual(buildSchedule(flags({ manual: true })), {
      ok: true,
      value: { type: "manual" },
    });
    assert.deepStrictEqual(buildSchedule(flags({ webhook: true })), {
      ok: true,
      value: { type: "webhook" },
    });
    assert.deepStrictEqual(buildSchedule(flags({})), { ok: true, value: undefined });
  });

  it("refuses triggers the app would refuse or that name two", () => {
    for (const bad of [
      flags({ every: "30s" }),
      flags({ every: "soon" }),
      flags({ at: "25:00" }),
      flags({ at: "09:30", weekdays: "someday" }),
      flags({ at: "09:30", monthly: 31 }),
      flags({ monthly: 3 }),
      flags({ weekdays: "mon" }),
      flags({ once: "tomorrow-ish" }),
      flags({ every: "1h", manual: true }),
      flags({ at: "09:30", monthly: 1, weekdays: "mon" }),
    ]) {
      assert.strictEqual(buildSchedule(bad).ok, false, JSON.stringify(bad));
    }
  });

  it("describes a stored trigger in a few words", () => {
    assert.strictEqual(describeSchedule({ type: "interval", everyMs: 7_200_000 }), "every 2h");
    assert.strictEqual(describeSchedule({ type: "interval", everyMs: 300_000 }), "every 5m");
    assert.strictEqual(
      describeSchedule({ type: "fixed_time", timeOfDay: "09:30", weekdays: [1, 5] }),
      "at 09:30 on mon,fri",
    );
    assert.strictEqual(describeSchedule({ type: "manual" }), "manual");
  });
});

describe("routine verbs against a running app", () => {
  it.effect("creates a routine with a check in the named project", () =>
    withFakeStudio({ studio_project_list: () => PROJECTS, schedule_task: () => task() }, (studio) =>
      Effect.gen(function* () {
        const run = yield* runCliAgainst(studio, [
          "routine",
          "create",
          "--project",
          "project-1",
          "-m",
          "Check the disk",
          "--every",
          "30m",
          "--check",
          "test $(df -P / | awk 'NR==2{print $5+0}') -gt 90",
          "--stop-after-pass",
          "--title",
          "Disk watch",
        ]);
        assert.strictEqual(run.failure, null);
        assert.include(run.out, "Created routine routine-1 (Disk watch): every 30m, on.");
        assert.deepStrictEqual(studio.calls[1], {
          name: "schedule_task",
          args: {
            projectId: "project-1",
            prompt: "Check the disk",
            schedule: { type: "interval", everyMs: 1_800_000 },
            ownThread: true,
            title: "Disk watch",
            check: {
              command: "test $(df -P / | awk 'NR==2{print $5+0}') -gt 90",
              stopAfterPass: true,
            },
          },
        });
      }),
    ),
  );

  it.effect("needs a trigger to create, and calls nothing without one", () =>
    withFakeStudio({ studio_project_list: () => PROJECTS, schedule_task: () => task() }, (studio) =>
      Effect.gen(function* () {
        const run = yield* runCliAgainst(studio, ["routine", "create", "-m", "Do it"]);
        assert.strictEqual(run.exitCode, 1);
        assert.include(run.failure ?? "", "Give the routine a trigger");
        assert.strictEqual(studio.calls.length, 0);
      }),
    ),
  );

  it.effect("lists, updates with the definition last read, runs and deletes", () =>
    withFakeStudio(
      {
        list_scheduled_tasks: () => ({ tasks: [task({ definitionHash: "hash-1" })] }),
        update_scheduled_task: () => task({ enabled: false }),
        run_scheduled_task_now: () => ({
          taskId: "routine-1",
          threadId: "thread-7",
          lastRunStatus: "running",
        }),
        delete_scheduled_task: () => ({ scheduledTaskId: "routine-1", deleted: true }),
      },
      (studio) =>
        Effect.gen(function* () {
          const listed = yield* runCliAgainst(studio, ["schedule", "list"]);
          assert.include(
            listed.out,
            "routine-1  yes  every 30m  never     2026-12-04 11:00  Disk watch",
          );
          const updated = yield* runCliAgainst(studio, [
            "routine",
            "update",
            "routine-1",
            "--disable",
            "--no-check",
          ]);
          assert.include(updated.out, "Updated routine routine-1 (Disk watch): every 30m, off.");
          assert.deepStrictEqual(studio.calls.at(-1)?.args, {
            scheduledTaskId: "routine-1",
            enabled: false,
            check: null,
            definitionHash: "hash-1",
          });
          const ran = yield* runCliAgainst(studio, ["routine", "run", "routine-1"]);
          assert.include(ran.out, "Started routine routine-1 in thread thread-7.");
          assert.deepStrictEqual(studio.calls.at(-1)?.args, { taskId: "routine-1" });
          const deleted = yield* runCliAgainst(studio, [
            "routine",
            "delete",
            "routine-1",
            "--json",
          ]);
          assert.deepStrictEqual(JSON.parse(deleted.out), {
            scheduledTaskId: "routine-1",
            deleted: true,
          });
          assert.deepStrictEqual(studio.calls.at(-1)?.args, {
            scheduledTaskId: "routine-1",
            definitionHash: "hash-1",
          });
        }),
    ),
  );
});
