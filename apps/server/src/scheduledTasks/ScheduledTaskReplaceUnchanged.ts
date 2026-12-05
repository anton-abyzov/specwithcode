/**
 * Replace a routine the app saved for itself, only if nobody changed it since
 * it was read (1550 AC-10, review round 3).
 *
 * The early briefing rewrite reads a row, decides, then saves today's
 * briefing and deletes the early one. Done as separate steps, an owner's edit
 * or disable landing in between was lost: the replacement came from the stale
 * read and the edited row was deleted. Here the row is read again, the
 * caller's decision is made on that fresh row, and the replacement and the
 * delete are written in one transaction under the runner's lock, so either
 * the row is still as read and all of it happens, or none of it does.
 *
 * @module ScheduledTaskReplaceUnchanged
 */
import {
  type ScheduledTask,
  type ScheduledTaskDeleteInput,
  type ScheduledTaskDeleteResult,
  type ScheduledTaskError,
  ScheduledTaskId,
  type ScheduledTaskMutationResult,
  type ScheduledTaskUpsertInput,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";

import type { RoutineWithSaver } from "./ScheduledTaskOwnThread.ts";
import type { RoutineRunner } from "./ScheduledTaskRunner.ts";
import { runsHere } from "./ScheduledTaskRunnerRecords.ts";
import { taskError } from "./ScheduledTaskStorage.ts";

/** Save `input` in place of the routine, update the row in place, or only delete the routine. */
export type UnchangedReplacement =
  | { readonly kind: "replace"; readonly input: ScheduledTaskUpsertInput }
  | { readonly kind: "update"; readonly input: ScheduledTaskUpsertInput }
  | { readonly kind: "drop" };

type FindTask = (id: ScheduledTaskId) => Effect.Effect<ScheduledTask | null, ScheduledTaskError>;

/**
 * Decides on the routine as it is now, inside the transaction: null leaves it
 * as it is. `findTask` reads in the same transaction.
 */
export type ReplaceDecision = (
  fresh: RoutineWithSaver,
  findTask: FindTask,
) => Effect.Effect<UnchangedReplacement | null, ScheduledTaskError>;

/** "left" when the routine changed, went, or is not this machine's to replace. */
export type ReplaceUnchangedOutcome = "replaced" | "dropped" | "left";

export type ReplaceUnchanged = (
  id: ScheduledTaskId,
  decide: ReplaceDecision,
) => Effect.Effect<ReplaceUnchangedOutcome, ScheduledTaskError>;

export interface ReplaceUnchangedDeps {
  readonly runner: Pick<RoutineRunner, "locked" | "records" | "hold">;
  readonly findWithSaver: (
    id: ScheduledTaskId,
  ) => Effect.Effect<RoutineWithSaver | null, ScheduledTaskError>;
  readonly findTask: FindTask;
  /** The work grant the routine was made or last changed under, if any. */
  readonly readGrant: (id: ScheduledTaskId) => Effect.Effect<unknown, ScheduledTaskError>;
  /** The scheduler's own save, which takes the app's own save option. */
  readonly upsert: (
    input: ScheduledTaskUpsertInput,
    options: { readonly appOwnSave: true },
  ) => Effect.Effect<ScheduledTaskMutationResult, ScheduledTaskError>;
  /** The scheduler's own delete of the row. */
  readonly remove: (
    input: ScheduledTaskDeleteInput,
  ) => Effect.Effect<ScheduledTaskDeleteResult, ScheduledTaskError>;
}

/** The id `upsert` saves the input under, or null when it would make a new one. */
const replacementIdOf = (input: ScheduledTaskUpsertInput): ScheduledTaskId | null =>
  input.id ?? (input.commandId ? ScheduledTaskId.make(`scheduled-task:${input.commandId}`) : null);

export const makeReplaceUnchanged =
  (deps: ReplaceUnchangedDeps): ReplaceUnchanged =>
  (id, decide) =>
    // The lock orders this with every change made through the runner here;
    // the transaction with every other write to the row.
    deps.runner.locked(
      Effect.gen(function* () {
        const { records } = deps.runner;
        const record = yield* records.readStrict(id);
        // Run, moved or copied by the fleet: the delete must reach other
        // machines, so it is not replaced here (it stays as it is).
        // A peer asked to rest its copy whose answer was lost counts too: the
        // record is what rearms it (review round 4).
        if (
          record !== null &&
          !(runsHere(record) && record.acked.length === 0 && (record.asked ?? []).length === 0)
        )
          return "left";
        return yield* records.atomically(
          Effect.gen(function* () {
            const fresh = yield* deps.findWithSaver(id);
            if (fresh === null) return "left" as const;
            // Resting here, waiting on a handover or a runner: not this
            // machine's to change, as a guarded save would refuse (review round 3).
            if ((yield* deps.runner.hold(fresh.task)) !== null) return "left" as const;
            // Made or changed under another machine's work grant: a save here
            // would drop the grant, and the replacement would run without its
            // limits (review round 4).
            if ((yield* deps.readGrant(id)) !== undefined) return "left" as const;
            const step = yield* decide(fresh, deps.findTask);
            if (step === null) return "left" as const;
            if (step.kind === "update") {
              const asSaved = { ...fresh.task, ownThread: true, id };
              if ((yield* deps.runner.hold(asSaved)) !== null) return "left" as const;
              yield* deps.upsert({ ...step.input, id }, { appOwnSave: true });
              return "replaced" as const;
            }
            if (step.kind === "replace") {
              // The replacement is saved under its own id, which a peer may
              // already rest a copy of before its row arrives: any fleet
              // record there leaves both as they are (review round 5).
              const savedId = replacementIdOf(step.input);
              if (savedId !== null && (yield* records.readStrict(savedId)) !== null)
                return "left" as const;
              // It keeps the row's project and schedule but always runs in its
              // own thread, which the coordinator gate may hold where the row
              // was not: judge it as it will be saved (review round 4).
              const asSaved = { ...fresh.task, ownThread: true, id: savedId ?? fresh.task.id };
              if ((yield* deps.runner.hold(asSaved)) !== null) return "left" as const;
              yield* deps.upsert(step.input, { appOwnSave: true });
            }
            yield* deps.remove({ id });
            // The row, its runner record and its count go together (see guardDelete).
            yield* records.remove(id);
            yield* records.dropRevision(id);
            return step.kind === "replace" ? ("replaced" as const) : ("dropped" as const);
          }),
        );
      }).pipe(
        Effect.mapError((error) =>
          error._tag === "ScheduledTaskError"
            ? error
            : taskError("Could not replace the routine.", { taskId: id, cause: error }),
        ),
      ),
    );
