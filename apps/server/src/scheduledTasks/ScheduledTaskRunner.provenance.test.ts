/**
 * A change sent to a routine's runner by a machine that keeps a copy names who
 * asked for it (1550 AC-10). The runner reads it under the sending machine's
 * credential, so it is code there whatever the sender says: it can never
 * raise the routine's own thread on the runner to Full access, and a sender
 * that names no one is judged the same. Replication names no one and still
 * follows the runner.
 */
import { assert, it } from "@effect/vitest";
import type { CardAnswerProvenance, RuntimeMode, ScheduledTask } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import { fullAccessPersonOnlyMessage } from "../orchestration-v2/CardAnswerIntake.ts";
import { routineCopyOf } from "./ScheduledTaskCopies.ts";
import { definitionHashOf } from "./ScheduledTaskDefinitionHash.ts";
import { forwardedEditProvenance } from "./ScheduledTaskForwardedEdit.ts";
import { fleet, type Machine, ROUTINE } from "./ScheduledTaskRunner.testkit.ts";
import { taskInput } from "./ScheduledTaskService.coordinatorGate.testkit.ts";

const NOON = "2026-11-03T12:00:00.000Z";
const OWN = "routine-own-thread";
const person: CardAnswerProvenance = { presence: "person", route: "own-app" };
const listed = (machine: Machine) =>
  machine.service
    .list()
    .pipe(Effect.map((list) => list.tasks.find((task) => task.id === ROUTINE) as ScheduledTask));
const seenOn = (shown: ScheduledTask) => ({
  ...(shown.revision === undefined ? {} : { expectedRevision: shown.revision }),
  ...(shown.definitionHash === undefined ? {} : { expectedDefinition: shown.definitionHash }),
});
const messageOf = (result: { readonly _tag: string; readonly failure?: unknown }) =>
  result._tag === "Failure" ? (result.failure as { readonly message: string }).message : "";
const saverOn = (machine: Machine) =>
  machine.sql<{ by: string | null }>`
    SELECT json_extract(run_policy_json, '$.modeSetBy') AS by
    FROM scheduled_tasks WHERE task_id = ${ROUTINE}`.pipe(
    Effect.map((rows) => (rows[0]?.by == null ? null : JSON.parse(rows[0].by))),
    Effect.orDie,
  );

/** Alpha runs the routine in its own thread, in approval mode; beta rests a copy. */
const runnerAndCopy = Effect.gen(function* () {
  yield* TestClock.setTime(Date.parse(NOON));
  const { machines, network } = yield* fleet(["alpha", "beta"]);
  const [alpha, beta] = machines as [Machine, Machine];
  const thread = { mode: "approval-required" as RuntimeMode };
  network.threadMode = (machine, threadId) =>
    machine === "alpha" && threadId === OWN ? thread.mode : null;
  const own = { threadId: OWN, ownThread: true, runtimeMode: "approval-required" };
  yield* alpha.seed(own);
  yield* beta.seed({ runtimeMode: "approval-required" });
  yield* alpha.runner.reconcile({ force: true });
  assert.equal((yield* alpha.record)?.state, "settled");
  assert.equal((yield* beta.record)?.state, "disarmed");
  return { alpha, beta, thread };
});

it("a forwarded change names code from the sending machine, whatever it claims", () => {
  for (const claimed of [person, { presence: "system" } as const, undefined])
    assert.deepStrictEqual(forwardedEditProvenance(claimed, "env-beta"), {
      presence: "code",
      route: "management-key",
      machineId: "env-beta",
    });
  assert.deepStrictEqual(
    forwardedEditProvenance(
      {
        presence: "code",
        route: "worker-grant",
        threadId: "thread-9",
        machineLabel: "Beta",
        machineId: "env-beta",
      },
      "env-beta",
    ),
    {
      presence: "code",
      route: "management-key",
      machineId: "env-beta",
      machineLabel: "Beta",
      threadId: "thread-9",
    },
  );
});

it.effect("a change forwarded to the runner never raises its own thread to Full access", () =>
  Effect.gen(function* () {
    const { alpha, beta } = yield* runnerAndCopy;
    // A person on beta raises the routine; at alpha it arrives under beta's credential.
    const raised = yield* beta.service
      .upsert(
        taskInput({
          id: ROUTINE,
          projectId: beta.projectId,
          runtimeMode: "full-access",
          ...seenOn(yield* listed(beta)),
        }),
        { savedBy: person },
      )
      .pipe(Effect.result);
    assert.include(messageOf(raised), fullAccessPersonOnlyMessage());
    assert.equal((yield* listed(alpha)).runtimeMode, "approval-required");

    // A sender that names no one (an older version) is refused the same way.
    const held = yield* listed(alpha);
    const copy = routineCopyOf({ ...held, ownThread: true })!;
    const unnamed = yield* beta
      .post(
        alpha.environmentId,
        "",
        {
          op: "runner-edit",
          routineId: ROUTINE,
          seen: definitionHashOf(copy),
          edit: { kind: "save", routine: { ...copy, runtimeMode: "full-access" } },
        },
        1_000,
      )
      .pipe(Effect.result);
    assert.equal(unnamed._tag, "Failure");
    assert.include(messageOf(unnamed), fullAccessPersonOnlyMessage());
    assert.equal((yield* listed(alpha)).runtimeMode, "approval-required");
    assert.equal((yield* listed(alpha)).threadId, OWN);
  }),
);

it.effect("replication still follows the runner, and a forwarded edit records its machine", () =>
  Effect.gen(function* () {
    const { alpha, beta, thread } = yield* runnerAndCopy;
    // A person on the runner raises the routine there: allowed, and named.
    yield* alpha.service.upsert(
      taskInput({
        id: ROUTINE,
        projectId: alpha.projectId,
        threadId: OWN,
        ownThread: true,
        runtimeMode: "full-access",
      }),
      { savedBy: person },
    );
    assert.deepStrictEqual(yield* saverOn(alpha), person);
    // The copy follows: replication names no one and is not judged.
    yield* alpha.runner.reconcile({ force: true });
    assert.equal((yield* listed(beta)).runtimeMode, "full-access");

    // With the thread already on Full access, beta's edit that keeps the mode
    // is made, and the runner records it as code from beta, not the claim.
    thread.mode = "full-access";
    const edited = yield* beta.service
      .upsert(
        taskInput({
          id: ROUTINE,
          projectId: beta.projectId,
          title: "Edited on beta",
          runtimeMode: "full-access",
          ...seenOn(yield* listed(beta)),
        }),
        { savedBy: person },
      )
      .pipe(Effect.result);
    assert.equal(edited._tag, "Success");
    const runner = yield* listed(alpha);
    assert.equal(runner.title, "Edited on beta");
    assert.equal(runner.threadId, OWN);
    assert.deepStrictEqual(yield* saverOn(alpha), {
      presence: "code",
      route: "management-key",
      machineId: beta.environmentId,
    });
  }),
);
