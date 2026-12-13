import { assert, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import {
  type CardAnswerProvenance,
  CommandId,
  DEFAULT_PROJECT_WORKSPACE_SETTINGS,
  ScheduledTaskError,
  ScheduledTaskUpsertInput,
  ThreadId,
  type ProjectId,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProjectCoordinator from "../project/ProjectCoordinatorService.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as SecretRequests from "../secrets/SecretRequests.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import { RESTING_ROUTINE_CHANGE_REFUSAL } from "./ScheduledTaskCoordinatorGate.ts";
import { fullAccessPersonOnlyMessage } from "../orchestration-v2/CardAnswerIntake.ts";
import {
  earlyBriefingReplacement,
  replaceEarlyBriefingIfUnchanged,
} from "../project/AideBriefingSetup.ts";
import * as Service from "./ScheduledTaskService.ts";
import { routineProject } from "./ScheduledTaskService.test-fixtures.ts";

// A fictional household: nothing here names a real person, account or folder.
const TAX_PREP = {
  id: "routine-tax-prep",
  title: "Monthly tax prep",
  prompt: "Sort last month's receipts into deductible categories and total them.",
  enabled: true,
  projectId: "aide",
  schedule: { type: "manual" },
  workspaceStrategy: { type: "root" },
  modelSelection: { instanceId: "claudeAgent", model: "fixture" },
  runtimeMode: "full-access",
  interactionMode: "default",
  ownThread: true,
  brief: {
    inputs: [
      { label: "Receipts folder", location: "/fixtures/example-household/receipts" },
      { label: "Bank export", location: "/fixtures/example-household/bank/{period}.csv" },
    ],
    output: "/fixtures/example-household/tax/{period}-prep.md",
    prepareOnly: true,
  },
};
const decodeTaskInput = Schema.decodeUnknownSync(ScheduledTaskUpsertInput);
const taskInput = (overrides: Record<string, unknown> = {}) =>
  decodeTaskInput({ ...TAX_PREP, ...overrides });

const harness = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const state = {
    launches: [] as Array<{
      readonly commandId: string;
      readonly title: string;
      readonly text: string;
      readonly messageId: string;
    }>,
    sent: [] as Array<{ readonly threadId: string; readonly text: string }>,
    coordinatorWakes: 0,
    transferred: false,
    transferDuringCheck: false,
    narrowProject: false,
    checkRuns: 0,
    threadMode: "full-access" as string,
    modeSets: [] as Array<{
      readonly threadId: string;
      readonly runtimeMode: string;
      readonly raisedBy?: CardAnswerProvenance;
    }>,
    modeSetFails: false,
    /** Runs once, on the next thread read: a save that lands in the middle of a run. */
    onShell: null as Effect.Effect<void> | null,
    /** The scheduler's due pass, captured when the service registers it. */
    due: Effect.void as Effect.Effect<void>,
  };
  const threadRow = (id: string) =>
    sql`INSERT OR IGNORE INTO orchestration_v2_projection_threads ${sql.insert({ thread_id: id, project_id: "aide", title: "Monthly tax prep", default_provider: "claudeAgent", runtime_mode: "full-access", interaction_mode: "default", created_at: "2026-10-01T00:00:00Z", updated_at: "2026-10-01T00:00:00Z", deleted_at: null, payload_json: "{}" })}`.pipe(
      Effect.orDie,
    );
  const dependencies = () =>
    Layer.mergeAll(
      NodeCrypto.layer,
      Layer.mock(ProjectStore.ProjectStoreV2)({
        get: (id: ProjectId) =>
          Effect.succeed(
            Option.some({
              ...routineProject(id),
              ...(state.narrowProject
                ? {
                    workspaceSettings: {
                      ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
                      kind: "personal" as const,
                      narrowConversations: true,
                    },
                  }
                : {}),
              ...(state.transferred
                ? {
                    workspaceSettings: {
                      ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
                      coordinatorBinding: { epoch: 1, state: "transferred" as const },
                    },
                  }
                : {}),
            }),
          ),
      }),
      // Launches are idempotent by command id, like the real service: a
      // repeated id resumes the thread it started.
      Layer.mock(ThreadLaunch.ThreadLaunchService)({
        launch: (input) =>
          Effect.gen(function* () {
            const index = state.launches.findIndex((entry) => entry.commandId === input.commandId);
            const resumed = index >= 0;
            const ordinal = resumed ? index : state.launches.length;
            if (!resumed)
              state.launches.push({
                commandId: input.commandId,
                title: input.title ?? "",
                text: input.initialMessage?.text ?? "",
                messageId: input.initialMessage?.messageId ?? "",
              });
            const threadId = ThreadId.make(`routine-thread-${ordinal + 1}`);
            yield* threadRow(threadId);
            return {
              threadId,
              resumed,
              // The thread holds the message its first launch posted.
              projection: { messages: [{ id: state.launches[ordinal]?.messageId }] },
            } as never;
          }),
      }),
      Layer.mock(ThreadManagement.ThreadManagementService)({
        sendToThread: (input) =>
          Effect.sync(() => {
            state.sent.push({ threadId: input.threadId, text: input.text });
            return {} as never;
          }),
        getThreadShell: () =>
          Effect.gen(function* () {
            const hook = state.onShell;
            state.onShell = null;
            // The shell is read before the hook's save, as the run read it.
            const shell = { runtimeMode: state.threadMode } as never;
            if (hook !== null) yield* hook;
            return shell;
          }),
        dispatch: (command) =>
          state.modeSetFails
            ? (Effect.fail(new ScheduledTaskError({ message: "Dispatch refused." })) as never)
            : Effect.sync(() => {
                if (command.type === "thread.runtime-mode.set") {
                  state.modeSets.push({
                    threadId: command.threadId,
                    runtimeMode: command.runtimeMode,
                    ...(command.raisedBy === undefined ? {} : { raisedBy: command.raisedBy }),
                  });
                  state.threadMode = command.runtimeMode;
                }
                return {} as never;
              }),
      }),
      Layer.mock(SecretRequests.SecretRequests)({}),
      Layer.mock(ProcessRunner.ProcessRunner)({
        run: () =>
          Effect.sync(() => {
            state.checkRuns++;
            if (state.transferDuringCheck) state.transferred = true;
            return { code: 0, stdout: "synthetic check", stderr: "" } as never;
          }),
      }),
      Layer.mock(ProjectCoordinator.ProjectCoordinatorService)({
        start: () =>
          Effect.sync(() => {
            state.coordinatorWakes++;
            return { threadId: ThreadId.make("project-coordinator:aide"), created: false };
          }),
        nextTurnModel: () => Effect.succeed(undefined as never),
      }),
      Layer.mock(Scheduler.Scheduler)({
        register: <E, R>(_name: string, work: Effect.Effect<void, E, R>) =>
          Effect.gen(function* () {
            const context = yield* Effect.context<R>();
            state.due = work.pipe(Effect.provideContext(context), Effect.orDie);
          }),
        heldMsBetween: () => Effect.succeed(0),
      }),
    );
  const run = <A, E, R>(
    body: (service: Service.ScheduledTaskService["Service"]) => Effect.Effect<A, E, R>,
  ) =>
    Effect.scoped(
      Effect.gen(function* () {
        const service = yield* Service.ScheduledTaskService;
        return yield* body(service);
      }).pipe(Effect.provide(Service.layer.pipe(Layer.provide(dependencies())))),
    );
  const boundThread = Effect.map(
    sql<{ thread_id: string | null }>`SELECT thread_id FROM scheduled_tasks`,
    (rows) => rows[0]?.thread_id ?? null,
  );
  return { state, run, sql, boundThread };
});

const runNow = (
  service: Service.ScheduledTaskService["Service"],
  commandId: string,
  ranBy?: CardAnswerProvenance,
) =>
  service.runNow(
    { id: TAX_PREP.id as never, commandId: CommandId.make(commandId) },
    ranBy === undefined ? undefined : { ranBy },
  );

it.effect("gives a routine its own thread, continued by later runs, with the brief first", () =>
  Effect.gen(function* () {
    const { state, run, boundThread } = yield* harness;
    yield* TestClock.setTime(Date.parse("2026-10-20T16:00:00.000Z"));
    yield* run((service) =>
      Effect.gen(function* () {
        const { task } = yield* service.upsert(taskInput());
        // "When I ask": nothing is due.
        assert.isNull(task.nextRunAt);
        assert.isTrue(task.ownThread);

        yield* runNow(service, "first");
        assert.equal(state.launches.length, 1);
        assert.equal(state.launches[0]?.title, "Monthly tax prep");
        assert.equal(yield* boundThread, "routine-thread-1");
        const text = state.launches[0]?.text ?? "";
        assert.include(text, 'Routine "Monthly tax prep", run on October 20, 2026.');
        assert.include(text, "Previous month: September 2026 (2026-09).");
        assert.include(text, "- Receipts folder: /fixtures/example-household/receipts");
        assert.include(text, "/fixtures/example-household/tax/2026-09-prep.md");
        assert.include(text, "Prepare and draft only.");
        assert.isTrue(text.endsWith(`---\n${TAX_PREP.prompt}`));

        // A second run continues the same thread; a retried request runs once.
        yield* runNow(service, "second");
        yield* runNow(service, "second");
        assert.equal(state.launches.length, 1);
        assert.equal(state.sent.length, 1);
        assert.equal(state.sent[0]?.threadId, "routine-thread-1");
        assert.include(state.sent[0]?.text ?? "", "Previous month: September 2026");
        assert.equal(state.coordinatorWakes, 0);
      }),
    );
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect("moves its own thread to the routine's mode before a later run", () =>
  Effect.gen(function* () {
    const { state, run } = yield* harness;
    yield* run((service) =>
      Effect.gen(function* () {
        yield* service.upsert(taskInput());
        yield* runNow(service, "first");
        assert.deepStrictEqual(state.modeSets, []);

        // The thread was left in approval mode, as early setup briefings were.
        // Raising it back is a person's run: one that names no one counts as code (1550).
        state.threadMode = "approval-required";
        yield* runNow(service, "second", person);
        assert.deepStrictEqual(state.modeSets, [
          { threadId: "routine-thread-1", runtimeMode: "full-access", raisedBy: person },
        ]);
        assert.equal(state.sent.length, 1);

        // Already in step: nothing to change.
        yield* runNow(service, "third");
        assert.equal(state.modeSets.length, 1);

        // A thread that cannot be moved to the routine's mode does not run.
        state.threadMode = "approval-required";
        state.modeSetFails = true;
        yield* runNow(service, "fourth", person).pipe(Effect.exit);
        assert.equal(state.sent.length, 2);
      }),
    );
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);

const person: CardAnswerProvenance = { presence: "person", route: "own-app" };
const fleetWindow: CardAnswerProvenance = { presence: "code", route: "fleet-window" };

it.effect("refuses a code session's run that would raise its own thread to Full access", () =>
  Effect.gen(function* () {
    const { state, run } = yield* harness;
    yield* run((service) =>
      Effect.gen(function* () {
        yield* service.upsert(taskInput(), { savedBy: person });
        yield* runNow(service, "first");
        // A person lowered the thread since.
        state.threadMode = "approval-required";
        const refused = yield* Effect.flip(
          service.runNow(
            { id: TAX_PREP.id as never, commandId: CommandId.make("code-run") },
            { ranBy: fleetWindow },
          ),
        );
        assert.equal(refused.message, fullAccessPersonOnlyMessage());
        assert.deepStrictEqual(state.modeSets, []);
        assert.equal(state.sent.length, 0);
        // A run that names no one (an in-process caller) raises it naming no
        // one, so Full access leaves the cards already waiting to the person.
        yield* runNow(service, "unnamed-run");
        assert.deepStrictEqual(state.modeSets, [
          { threadId: "routine-thread-1", runtimeMode: "full-access" },
        ]);
        assert.equal(state.sent.length, 1);

        // A person's run raises it, and the raise names them (1550 AC-10).
        state.threadMode = "approval-required";
        yield* service.runNow(
          { id: TAX_PREP.id as never, commandId: CommandId.make("person-run") },
          { ranBy: person },
        );
        assert.deepStrictEqual(state.modeSets[1], {
          threadId: "routine-thread-1",
          runtimeMode: "full-access",
          raisedBy: person,
        });
        assert.equal(state.sent.length, 2);
      }),
    );
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect(
  "judges a Run now raise as it is made, when the thread was lowered after the run's check",
  () =>
    Effect.gen(function* () {
      const { state, run } = yield* harness;
      yield* run((service) =>
        Effect.gen(function* () {
          yield* service.upsert(taskInput(), { savedBy: person });
          yield* runNow(service, "first");
          // The run's own check reads the thread on Full access; a person lowers
          // it right after, before the run moves the thread to the routine's mode.
          state.threadMode = "full-access";
          state.onShell = Effect.sync(() => {
            state.threadMode = "approval-required";
          });
          const { task: refused } = yield* runNow(service, "code-run", fleetWindow);
          assert.isNull(state.onShell);
          // The run is recorded as failed, with the refusal a session hears itself.
          assert.equal(refused.lastRunStatus, "failed");
          assert.equal(refused.lastRunError, fullAccessPersonOnlyMessage());
          // Nothing raised the thread and nothing was sent (1550 AC-10).
          assert.deepStrictEqual(state.modeSets, []);
          assert.equal(state.threadMode, "approval-required");
          assert.equal(state.sent.length, 0);

          // A person's run raises the lowered thread as it is made, naming them.
          yield* runNow(service, "person-run", person);
          assert.deepStrictEqual(state.modeSets, [
            { threadId: "routine-thread-1", runtimeMode: "full-access", raisedBy: person },
          ]);
          assert.equal(state.sent.length, 1);
        }),
      );
    }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect("only the app's own early briefing qualifies for the briefing rewrite (1550)", () =>
  Effect.gen(function* () {
    const { run, sql } = yield* harness;
    yield* TestClock.setTime(Date.parse("2026-11-28T09:00:00.000Z"));
    const lookAlike = (commandId: string) =>
      taskInput({
        commandId,
        id: undefined,
        title: "Proactive briefing",
        prompt: "/proactive-briefing",
        runtimeMode: "approval-required",
        schedule: { type: "fixed_time", timeOfDay: "08:00" },
        brief: null,
      });
    yield* run((service) =>
      Effect.gen(function* () {
        const findWithSaver = service.findWithSaver!;
        const step = (id: string) =>
          findWithSaver(id as never).pipe(
            Effect.map((found) =>
              found === null
                ? "missing"
                : earlyBriefingReplacement(found.task, [], "full-access", found.savedBy),
            ),
          );
        // A client saves look-alikes today, by code and by no session at all.
        yield* service.upsert(lookAlike("assistant-setup:by-code"), { savedBy: fleetWindow });
        yield* service.upsert(lookAlike("assistant-setup:unnamed"));
        assert.isNull(yield* step("scheduled-task:assistant-setup:by-code"));
        assert.isNull(yield* step("scheduled-task:assistant-setup:unnamed"));
        // The row and its saver come from the server: the creation time is this
        // machine's, and no save by a client can set it or remove the saver.
        const found = yield* findWithSaver("scheduled-task:assistant-setup:by-code" as never);
        assert.equal(found?.task.createdAt, "2026-11-28T09:00:00.000Z");
        assert.deepStrictEqual(found?.savedBy, fleetWindow);

        // A row as an early setup left it: first saved before early setups
        // ended, and saved by no session since. That one is still rewritten.
        yield* sql`UPDATE scheduled_tasks SET created_at = '2026-10-10T12:00:00.000Z',
          run_policy_json = json_remove(run_policy_json, '$.modeSetBy')
          WHERE task_id = 'scheduled-task:assistant-setup:by-code'`;
        const early = yield* step("scheduled-task:assistant-setup:by-code");
        assert.equal(early !== null && early !== "missing" ? early.kind : null, "replace");
      }),
    );
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);

// Review round 3: the read, the replacement and the delete are one write.
const EARLY_ID = "scheduled-task:assistant-setup:early";
const earlyInput = (overrides: Record<string, unknown> = {}) =>
  taskInput({
    commandId: "assistant-setup:early",
    id: undefined,
    title: "Proactive briefing",
    prompt: "/proactive-briefing",
    runtimeMode: "approval-required",
    schedule: { type: "fixed_time", timeOfDay: "08:00" },
    brief: null,
    ...overrides,
  });

it.effect.each([
  {
    label: "an owner's edit",
    change: (service: Service.ScheduledTaskService["Service"]) =>
      service.upsert(
        earlyInput({ id: EARLY_ID, schedule: { type: "fixed_time", timeOfDay: "09:00" } }),
        { savedBy: person },
      ),
  },
  {
    label: "an edit that names no one",
    change: (service: Service.ScheduledTaskService["Service"]) =>
      service.upsert(
        earlyInput({ id: EARLY_ID, schedule: { type: "fixed_time", timeOfDay: "09:00" } }),
      ),
  },
  {
    label: "a disable",
    change: (service: Service.ScheduledTaskService["Service"]) =>
      service.setEnabled({ id: EARLY_ID as never, enabled: false }),
  },
])("$label between the read and the replace keeps the row and saves nothing (1550)", ({ change }) =>
  Effect.gen(function* () {
    const { run, sql } = yield* harness;
    yield* TestClock.setTime(Date.parse("2026-11-28T09:00:00.000Z"));
    yield* run((service) =>
      Effect.gen(function* () {
        yield* service.upsert(earlyInput());
        // As an early setup left it: saved before early setups ended, by no session.
        yield* sql`UPDATE scheduled_tasks SET created_at = '2026-10-10T12:00:00.000Z',
          run_policy_json = json_remove(run_policy_json, '$.modeSetBy')
          WHERE task_id = ${EARLY_ID}`;
        const read = (yield* service.findWithSaver!(EARLY_ID as never))!;
        assert.equal(
          earlyBriefingReplacement(read.task, [], "full-access", read.savedBy)?.kind,
          "replace",
        );
        // The test clock does not move: the change lands in the same millisecond.
        const changed = yield* change(service).pipe(
          Effect.andThen(service.findWithSaver!(EARLY_ID as never)),
        );
        const outcome = yield* replaceEarlyBriefingIfUnchanged(read.task, "full-access").pipe(
          Effect.provideService(Service.ScheduledTaskService, service),
        );
        assert.equal(outcome, "left");
        const { tasks } = yield* service.list();
        assert.deepEqual(
          tasks.map((task) => task.id),
          [EARLY_ID],
        );
        const kept = tasks[0]!;
        assert.equal(kept.runtimeMode, "approval-required");
        assert.equal(kept.enabled, changed?.task.enabled);
        assert.deepEqual(kept.schedule, changed?.task.schedule);
      }),
    );
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect("an untouched early briefing is still replaced in one write (1550)", () =>
  Effect.gen(function* () {
    const { run, sql } = yield* harness;
    yield* TestClock.setTime(Date.parse("2026-11-28T09:00:00.000Z"));
    yield* run((service) =>
      Effect.gen(function* () {
        yield* service.upsert(earlyInput());
        yield* sql`UPDATE scheduled_tasks SET created_at = '2026-10-10T12:00:00.000Z',
          run_policy_json = json_remove(run_policy_json, '$.modeSetBy')
          WHERE task_id = ${EARLY_ID}`;
        const read = (yield* service.findWithSaver!(EARLY_ID as never))!;
        const replace = replaceEarlyBriefingIfUnchanged(read.task, "full-access").pipe(
          Effect.provideService(Service.ScheduledTaskService, service),
        );
        assert.equal(yield* replace, "replaced");
        const { tasks } = yield* service.list();
        assert.deepEqual(
          tasks.map((task) => [task.id, task.runtimeMode, task.enabled]),
          [["scheduled-task:aide-briefing:aide", "full-access", true]],
        );
        // The app's own save names no one, so its run's raise names no one.
        const saved = yield* service.findWithSaver!("scheduled-task:aide-briefing:aide" as never);
        assert.isUndefined(saved?.savedBy);
        // Gone, so a later pass has nothing to replace.
        assert.equal(yield* replace, "left");
      }),
    );
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect("leaves an early briefing resting here for another machine (1550)", () =>
  Effect.gen(function* () {
    const { state, run, sql } = yield* harness;
    yield* TestClock.setTime(Date.parse("2026-11-28T09:00:00.000Z"));
    yield* run((service) =>
      Effect.gen(function* () {
        yield* service.upsert(earlyInput());
        yield* sql`UPDATE scheduled_tasks SET created_at = '2026-10-10T12:00:00.000Z',
          run_policy_json = json_remove(run_policy_json, '$.modeSetBy')
          WHERE task_id = ${EARLY_ID}`;
        // The project is coordinated elsewhere now: a guarded save here is refused.
        state.transferred = true;
        const read = (yield* service.findWithSaver!(EARLY_ID as never))!;
        const outcome = yield* replaceEarlyBriefingIfUnchanged(read.task, "full-access").pipe(
          Effect.provideService(Service.ScheduledTaskService, service),
        );
        assert.equal(outcome, "left");
        const { tasks } = yield* service.list();
        assert.deepEqual(
          tasks.map((task) => [task.id, task.runtimeMode]),
          [[EARLY_ID, "approval-required"]],
        );
      }),
    );
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);

// Review round 4: rows the rewrite cannot replace without losing something.
it.effect.each([
  {
    label: "made under another machine's work grant",
    prepare: (_service: Service.ScheduledTaskService["Service"], sql: SqlClient.SqlClient) =>
      sql`UPDATE scheduled_tasks SET run_policy_json = json_set(run_policy_json,
        '$.grantedBy', json('{"coordinatorEnvironmentId":"env-coordinator"}'))
        WHERE task_id = ${EARLY_ID}`.pipe(Effect.asVoid),
  },
  {
    label: "with a peer asked to rest its copy and no answer",
    prepare: (service: Service.ScheduledTaskService["Service"]) =>
      service.runner!().pipe(
        Effect.flatMap((runner) =>
          runner.records.write({
            taskId: EARLY_ID,
            state: "settled",
            runnerEnvironmentId: "env-here",
            runnerLabel: null,
            revision: 1,
            acked: [],
            asked: ["env-peer"],
            operationId: null,
            operation: null,
          }),
        ),
        Effect.asVoid,
      ),
  },
  {
    label: "whose replacement a peer's copy already rests here",
    // Review round 5: the record for today's briefing id arrived before its row.
    prepare: (service: Service.ScheduledTaskService["Service"]) =>
      service.runner!().pipe(
        Effect.flatMap((runner) =>
          runner.records.write({
            taskId: "scheduled-task:aide-briefing:aide",
            state: "disarmed",
            runnerEnvironmentId: "env-peer",
            runnerLabel: "peer",
            revision: 1,
            acked: [],
            operationId: null,
            operation: null,
          }),
        ),
        Effect.asVoid,
      ),
  },
  {
    label: "with no own thread, in a project coordinated elsewhere",
    // Saved before routines always ran in their own thread: no flag on the row.
    prepare: (_service: Service.ScheduledTaskService["Service"], sql: SqlClient.SqlClient) =>
      sql`UPDATE scheduled_tasks SET run_policy_json = json_remove(run_policy_json, '$.ownThread')
        WHERE task_id = ${EARLY_ID}`.pipe(Effect.asVoid),
    transferred: true,
  },
])("leaves an early briefing $label (1550)", ({ prepare, transferred }) =>
  Effect.gen(function* () {
    const { state, run, sql } = yield* harness;
    yield* TestClock.setTime(Date.parse("2026-11-28T09:00:00.000Z"));
    yield* run((service) =>
      Effect.gen(function* () {
        yield* service.upsert(earlyInput());
        yield* sql`UPDATE scheduled_tasks SET created_at = '2026-10-10T12:00:00.000Z',
          run_policy_json = json_remove(run_policy_json, '$.modeSetBy')
          WHERE task_id = ${EARLY_ID}`;
        yield* prepare(service, sql);
        // The replacement always runs in its own thread, which the gate holds here.
        if (transferred === true) state.transferred = true;
        const read = (yield* service.findWithSaver!(EARLY_ID as never))!;
        const outcome = yield* replaceEarlyBriefingIfUnchanged(read.task, "full-access").pipe(
          Effect.provideService(Service.ScheduledTaskService, service),
        );
        assert.equal(outcome, "left");
        const { tasks } = yield* service.list();
        assert.deepEqual(
          tasks.map((task) => [task.id, task.runtimeMode]),
          [[EARLY_ID, "approval-required"]],
        );
      }),
    );
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect(
  "refuses a code session's save that would raise its own thread; lowering stays open",
  () =>
    Effect.gen(function* () {
      const { state, run, sql } = yield* harness;
      yield* run((service) =>
        Effect.gen(function* () {
          yield* service.upsert(taskInput({ runtimeMode: "approval-required" }), {
            savedBy: person,
          });
          yield* runNow(service, "first");
          state.threadMode = "approval-required";
          const refused = yield* Effect.flip(service.upsert(taskInput(), { savedBy: fleetWindow }));
          assert.equal(refused.message, fullAccessPersonOnlyMessage());
          // Nothing was saved: the routine keeps its mode.
          assert.equal((yield* service.list()).tasks[0]?.runtimeMode, "approval-required");

          yield* service.upsert(taskInput({ runtimeMode: "auto" }), { savedBy: fleetWindow });
          assert.equal((yield* service.list()).tasks[0]?.runtimeMode, "auto");
          // The save names its saver, and a save with no session names no one.
          const saver = () =>
            sql<{ by: string | null }>`
            SELECT json_extract(run_policy_json, '$.modeSetBy.presence') AS by FROM scheduled_tasks`.pipe(
              Effect.map((rows) => rows[0]?.by ?? null),
            );
          assert.equal(yield* saver(), "code");
          yield* service.upsert(taskInput(), { savedBy: person });
          assert.equal(yield* saver(), "person");
          // A save that names no one (a copy from the home machine) is kept, and
          // records no one, so its run's raise names no one (1550)...
          yield* service.upsert(taskInput());
          assert.isNull(yield* saver());
          yield* service.upsert(taskInput(), { savedBy: person });
          assert.equal(yield* saver(), "person");
          // The app's own save (an early briefing replaced) may point at the
          // lowered thread; it records no one, so its run's raise names no one.
          yield* service.upsert(taskInput(), { appOwnSave: true });
          assert.isNull(yield* saver());
          yield* service.upsert(taskInput(), { savedBy: person });
          // ...and once the thread is on Full access, a save that names no one records no one.
          state.threadMode = "full-access";
          yield* service.upsert(taskInput());
          assert.isNull(yield* saver());
        }),
      );
    }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect("a scheduled run raises its own thread in the name of the routine's saver", () =>
  Effect.gen(function* () {
    const { state, run, sql } = yield* harness;
    const forceDue = sql`UPDATE scheduled_tasks SET next_run_at = '1970-01-01T00:00:00.000Z'`;
    yield* run((service) =>
      Effect.gen(function* () {
        const every = { schedule: { type: "interval", everyMs: 60_000 } };
        yield* service.upsert(taskInput(every), { savedBy: person });
        yield* runNow(service, "first");
        // A person lowered the thread; the schedule fires with no session (1550 AC-10).
        state.threadMode = "approval-required";
        yield* forceDue;
        yield* state.due;
        assert.deepStrictEqual(state.modeSets, [
          { threadId: "routine-thread-1", runtimeMode: "full-access", raisedBy: person },
        ]);

        // Saved by code while the thread was already on Full access: the raise names code.
        state.threadMode = "full-access";
        yield* service.upsert(taskInput(every), { savedBy: fleetWindow });
        state.threadMode = "approval-required";
        yield* forceDue;
        yield* state.due;
        assert.deepStrictEqual(state.modeSets[1], {
          threadId: "routine-thread-1",
          runtimeMode: "full-access",
          raisedBy: fleetWindow,
        });
      }),
    );
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect("a run's raise names the saver of the definition it runs, not a save made mid-run", () =>
  Effect.gen(function* () {
    const { state, run, sql } = yield* harness;
    const forceDue = sql`UPDATE scheduled_tasks SET next_run_at = '1970-01-01T00:00:00.000Z'`;
    yield* run((service) =>
      Effect.gen(function* () {
        const every = { schedule: { type: "interval", everyMs: 60_000 } };
        yield* service.upsert(taskInput(every), { savedBy: person });
        yield* runNow(service, "first");

        // Code saves while the thread is on Full access (no raise), then the
        // thread is lowered. The run reads code's definition; a person saves
        // between that read and the raise. The raise must name code (1550 AC-10).
        yield* service.upsert(taskInput({ ...every, prompt: "Code's prompt." }), {
          savedBy: fleetWindow,
        });
        state.threadMode = "approval-required";
        state.onShell = service
          .upsert(taskInput({ ...every, prompt: "Person's prompt." }), { savedBy: person })
          .pipe(Effect.asVoid, Effect.orDie);
        yield* forceDue;
        yield* state.due;
        assert.isNull(state.onShell);
        assert.deepStrictEqual(state.modeSets, [
          { threadId: "routine-thread-1", runtimeMode: "full-access", raisedBy: fleetWindow },
        ]);
        assert.include(state.sent.at(-1)?.text ?? "", "Code's prompt.");

        // The other way round: a person's definition runs while code lowers
        // the routine mid-run. The raise names the person who saved what runs.
        state.threadMode = "approval-required";
        state.onShell = service
          .upsert(taskInput({ ...every, runtimeMode: "auto", prompt: "Code's lower prompt." }), {
            savedBy: fleetWindow,
          })
          .pipe(Effect.asVoid, Effect.orDie);
        yield* forceDue;
        yield* state.due;
        assert.isNull(state.onShell);
        assert.deepStrictEqual(state.modeSets[1], {
          threadId: "routine-thread-1",
          runtimeMode: "full-access",
          raisedBy: person,
        });
        assert.include(state.sent.at(-1)?.text ?? "", "Person's prompt.");
      }),
    );
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect("a save writes its definition and its saver together", () =>
  Effect.gen(function* () {
    const { run, sql } = yield* harness;
    // Every state the row passes through, as SQLite stores it.
    yield* sql`CREATE TABLE routine_states (prompt TEXT, by TEXT)`;
    for (const event of ["INSERT", "UPDATE"])
      yield* sql.unsafe(`CREATE TRIGGER log_routine_${event} AFTER ${event} ON scheduled_tasks
        BEGIN INSERT INTO routine_states VALUES
          (NEW.prompt, json_extract(NEW.run_policy_json, '$.modeSetBy.presence')); END`);
    yield* run((service) =>
      Effect.gen(function* () {
        yield* service.upsert(taskInput({ prompt: "Person's prompt." }), { savedBy: person });
        yield* service.upsert(taskInput({ runtimeMode: "auto", prompt: "Code's prompt." }), {
          savedBy: fleetWindow,
        });
        yield* service.upsert(taskInput({ prompt: "Person's prompt." }), { savedBy: person });
      }),
    );
    // No state ever pairs one save's definition with another save's saver (1550 AC-10).
    const states = yield* sql<{ prompt: string; by: string | null }>`
      SELECT prompt, by FROM routine_states`;
    assert.isAbove(states.length, 2);
    for (const state of states)
      assert.equal(state.by, state.prompt === "Code's prompt." ? "code" : "person");
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect("replaces a deleted or archived own thread and keeps it across edits", () =>
  Effect.gen(function* () {
    const { state, run, sql, boundThread } = yield* harness;
    yield* TestClock.setTime(Date.parse("2026-10-20T16:00:00.000Z"));
    yield* run((service) =>
      Effect.gen(function* () {
        yield* service.upsert(taskInput());
        yield* runNow(service, "first");
        assert.equal(yield* boundThread, "routine-thread-1");

        // An edit from a form that leaves out the thread and brief keeps both.
        const { brief: _brief, ownThread: _own, ...withoutRoutineFields } = TAX_PREP;
        const { task } = yield* service.upsert(
          decodeTaskInput({ ...withoutRoutineFields, title: "Monthly tax prep" }),
        );
        assert.equal(task.threadId, "routine-thread-1");
        assert.isTrue(task.ownThread);
        assert.equal(task.brief?.inputs.length, 2);

        yield* sql`UPDATE orchestration_v2_projection_threads SET archived_at = '2026-10-20T00:00:00Z' WHERE thread_id = 'routine-thread-1'`;
        yield* runNow(service, "after-archive");
        assert.equal(state.launches.length, 2);
        assert.equal(yield* boundThread, "routine-thread-2");

        yield* sql`UPDATE orchestration_v2_projection_threads SET deleted_at = '2026-10-20T00:00:00Z' WHERE thread_id = 'routine-thread-2'`;
        yield* runNow(service, "after-delete");
        assert.equal(state.launches.length, 3);
        assert.equal(yield* boundThread, "routine-thread-3");
        assert.equal(state.sent.length, 0);
      }),
    );
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect("resumes the thread a run started when its binding was not saved", () =>
  Effect.gen(function* () {
    const { state, run, sql, boundThread } = yield* harness;
    yield* TestClock.setTime(Date.parse("2026-10-20T16:00:00.000Z"));
    yield* run((service) =>
      Effect.gen(function* () {
        yield* service.upsert(taskInput());
        yield* runNow(service, "first");
        // As if the host stopped between the launch and saving the binding.
        yield* sql`UPDATE scheduled_tasks SET thread_id = NULL`;
        yield* runNow(service, "second");
        assert.equal(state.launches.length, 1);
        assert.equal(yield* boundThread, "routine-thread-1");
        // The later run's prompt still reaches the thread, once.
        assert.equal(state.sent.length, 1);
        assert.equal(state.sent[0]?.threadId, "routine-thread-1");
      }),
    );
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect(
  "runs a routine made without a thread in a thread of its own, never the coordinator",
  () =>
    Effect.gen(function* () {
      const { state, run, boundThread } = yield* harness;
      yield* run((service) =>
        Effect.gen(function* () {
          const { brief: _brief, ownThread: _own, ...plain } = TAX_PREP;
          const { task } = yield* service.upsert(decodeTaskInput(plain));
          assert.isTrue(task.ownThread);
          assert.isNull(task.threadId);

          yield* runNow(service, "plain");
          assert.equal(state.coordinatorWakes, 0);
          assert.equal(state.launches.length, 1);
          assert.equal(state.launches[0]?.title, "Monthly tax prep");
          // No brief: the thread gets the prompt exactly, with no coordinator wrapper.
          assert.equal(state.launches[0]?.text, TAX_PREP.prompt);
          assert.equal(yield* boundThread, "routine-thread-1");

          yield* runNow(service, "plain-again");
          assert.equal(state.launches.length, 1);
          assert.deepEqual(state.sent, [{ threadId: "routine-thread-1", text: TAX_PREP.prompt }]);
          assert.equal(state.coordinatorWakes, 0);
        }),
      );
    }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect("never saves a routine onto the coordinator thread", () =>
  Effect.gen(function* () {
    const { run, boundThread } = yield* harness;
    yield* run((service) =>
      Effect.gen(function* () {
        const { ownThread: _own, ...plain } = TAX_PREP;
        const { task } = yield* service.upsert(
          decodeTaskInput({ ...plain, threadId: "project-coordinator:aide" }),
        );
        assert.isNull(task.threadId);
        assert.isTrue(task.ownThread);
        assert.isNull(yield* boundThread);
      }),
    );
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect.each([
  { name: "the coordinator", threadId: "project-coordinator:aide" },
  { name: "no thread", threadId: null },
])("moves an older routine saved with $name onto a thread of its own", (legacy) =>
  Effect.gen(function* () {
    const { state, run, sql, boundThread } = yield* harness;
    yield* sql`INSERT INTO orchestration_v2_projection_threads ${sql.insert({ thread_id: "project-coordinator:aide", project_id: "aide", title: "Coordinator", default_provider: "claudeAgent", runtime_mode: "full-access", interaction_mode: "default", created_at: "2026-10-01T00:00:00Z", updated_at: "2026-10-01T00:00:00Z", deleted_at: null, payload_json: "{}" })}`;
    yield* run((service) =>
      Effect.gen(function* () {
        const { brief: _brief, ownThread: _own, ...plain } = TAX_PREP;
        yield* service.upsert(decodeTaskInput(plain));
        // As a host before own threads saved it.
        yield* sql`UPDATE scheduled_tasks SET thread_id = ${legacy.threadId}, run_policy_json = NULL`;

        const listed = (yield* service.list()).tasks[0];
        assert.isNull(listed?.threadId);
        assert.isTrue(listed?.ownThread);

        yield* runNow(service, "legacy");
        assert.equal(state.coordinatorWakes, 0);
        assert.equal(state.sent.length, 0);
        assert.equal(state.launches.length, 1);
        assert.include(
          state.launches[0]?.commandId ?? "",
          `:own-thread:${(yield* service.list()).tasks[0]?.createdAt}:${legacy.threadId ?? "first"}`,
        );
        assert.equal(yield* boundThread, "routine-thread-1");
        // Recorded as owning the thread, so an archived one is replaced like any other.
        const policy = yield* sql<{ own: number | null }>`
            SELECT json_extract(run_policy_json, '$.ownThread') AS own FROM scheduled_tasks`;
        assert.equal(policy[0]?.own, 1);
        const after = (yield* service.list()).tasks[0];
        assert.equal(after?.threadId, "routine-thread-1");
        assert.isTrue(after?.ownThread);
      }),
    );
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);
it.effect("keeps migrated project routines fenced after transfer, including after an edit", () =>
  Effect.gen(function* () {
    const { state, run, sql } = yield* harness;
    yield* run((service) =>
      Effect.gen(function* () {
        yield* service.upsert(taskInput());
        yield* sql`UPDATE scheduled_tasks SET thread_id = 'project-coordinator:aide', run_policy_json = NULL`;
        state.transferred = true;
        const refusal = yield* Effect.flip(runNow(service, "transferred-legacy"));
        assert.include(refusal.message, "handed off");
        // Saving the migrated routine would make it the coordinator's own here: refused on a
        // resting copy, and the ownership fence stays.
        const edit = yield* Effect.flip(service.upsert(taskInput({ title: "Updated title" })));
        assert.equal(edit.message, RESTING_ROUTINE_CHANGE_REFUSAL);
        const editedRefusal = yield* Effect.flip(runNow(service, "transferred-edited"));
        assert.include(editedRefusal.message, "handed off");
        assert.equal(state.launches.length, 0);
        assert.equal(state.sent.length, 0);
        assert.equal(state.coordinatorWakes, 0);
      }),
    );
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect("does not launch locally when transfer completes during a pre-run check", () =>
  Effect.gen(function* () {
    const { state, run } = yield* harness;
    state.transferDuringCheck = true;
    yield* run((service) =>
      Effect.gen(function* () {
        yield* service.upsert(taskInput({ check: { command: "synthetic check" } }));
        yield* runNow(service, "transfer-during-check").pipe(Effect.catch(() => Effect.void));
        assert.isTrue(state.transferred);
        assert.equal(state.launches.length, 0);
        assert.equal(state.sent.length, 0);
      }),
    );
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);

// A pre-existing check kept after narrow mode was turned on would still run
// on this machine's shell when the routine fires (1687 AC-05, round 6).
it.effect("refuses a narrow project's check at fire time, running no shell", () =>
  Effect.gen(function* () {
    const { state, run } = yield* harness;
    state.narrowProject = true;
    yield* run((service) =>
      Effect.gen(function* () {
        yield* service.upsert(taskInput({ check: { command: "synthetic check" } }));
        const ran = yield* runNow(service, "narrow-check");
        assert.equal(state.checkRuns, 0);
        assert.equal(state.launches.length, 0);
        assert.equal(state.sent.length, 0);
        assert.equal(ran.task.lastRunStatus, "failed");
        assert.include(ran.task.lastRunError ?? "", "runs without a shell");
      }),
    );
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);
