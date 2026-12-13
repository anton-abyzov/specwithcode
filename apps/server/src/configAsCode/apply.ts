/**
 * Runs a plan's changes in order and keeps the state file's contents in step.
 *
 * It stops at the first change the app refuses. What ran before it stays, the
 * state says so, and a second `apply` picks up from there: every operation is
 * planned from what the app has, so a re-run converges.
 *
 * @module configAsCode/apply
 */
import * as Effect from "effect/Effect";

import { type ApplyContext, type LiveWorkspace } from "./live.ts";
import { type Change, type Plan, planBlocked } from "./plan.ts";
import { type WorkspaceState, withEntries, withoutKeys } from "./state.ts";

export interface ApplyResult {
  readonly state: WorkspaceState;
  readonly applied: ReadonlyArray<Change>;
  /** The change the app refused, and why. Changes after it did not run. */
  readonly failed: { readonly change: Change; readonly reason: string } | null;
  readonly remaining: ReadonlyArray<Change>;
}

export const applyPlan = (input: {
  readonly plan: Plan;
  readonly state: WorkspaceState;
  readonly live: LiveWorkspace;
  readonly context: ApplyContext;
  /** Called after each change that ran, with the state so far, so progress survives a crash. */
  readonly onProgress?: (change: Change, state: WorkspaceState) => Effect.Effect<void>;
}): Effect.Effect<ApplyResult> =>
  Effect.gen(function* () {
    const { plan } = input;
    if (planBlocked(plan)) {
      return { state: input.state, applied: [], failed: null, remaining: plan.changes };
    }
    // What the plan only notes (an entry already as asked, a flag such as
    // `deletionProtection: false`, a record to drop) is written once every change has
    // run. A run that stops part way records the changes it made and nothing else, so
    // it can never arm a deletion or claim a resource its own change did not reach.
    let state = input.state;
    const recorded = new Set<string>();
    const applied: Array<Change> = [];
    for (const [index, change] of plan.changes.entries()) {
      const outcome = yield* input.live.run(change.operation, input.context).pipe(Effect.result);
      if (outcome._tag === "Failure") {
        return {
          state,
          applied,
          failed: { change, reason: outcome.failure.message },
          remaining: plan.changes.slice(index + 1),
        };
      }
      if (change.record !== undefined) {
        const { id } = outcome.success;
        state = withEntries(state, {
          [change.record.key]: {
            ...change.record.entry,
            ...(id === undefined ? {} : { id }),
          },
        });
        recorded.add(change.record.key);
      }
      if (change.forget !== undefined) state = withoutKeys(state, change.forget);
      applied.push(change);
      if (input.onProgress !== undefined) yield* input.onProgress(change, state);
    }
    const adopted = Object.fromEntries(
      Object.entries(plan.adopt).filter(([key]) => !recorded.has(key)),
    );
    state = withEntries(
      withoutKeys(
        state,
        plan.forget.filter((key) => !recorded.has(key)),
      ),
      adopted,
    );
    return { state, applied, failed: null, remaining: [] };
  });
