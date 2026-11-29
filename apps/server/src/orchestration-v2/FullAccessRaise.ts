/**
 * The Full access raise rule (1550 AC-10).
 *
 * Full access accepts a waiting tool approval or yes-only form as the app
 * itself. Patching every route that can raise a thread is fragile, so the rule
 * sits on the card instead: Full access accepts a card on its own only when
 *
 * 1. the card arrived while the thread was already in Full access, or
 * 2. a person made the thread's latest raise into Full access.
 *
 * A card that waited from before a raise by code (or by a caller that named no
 * one) stays with the person. Cards that arrive later, while Full access is in
 * effect, are still accepted on arrival, which keeps threads launched in Full
 * access working (0936 AC-03).
 *
 * The raise is recorded on the thread (`fullAccessRaise`) by the one place that
 * decides a mode change, `withRuntimeModeSet`, and at creation.
 *
 * @module FullAccessRaise
 */
import type {
  CardAnswerProvenance,
  OrchestrationV2AppThread,
  OrchestrationV2FullAccessRaise,
  OrchestrationV2RuntimeRequest,
  RuntimeMode,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";

const withoutRaise = (
  thread: OrchestrationV2AppThread,
): Omit<OrchestrationV2AppThread, "fullAccessRaise"> => {
  const { fullAccessRaise: _dropped, ...rest } = thread;
  return rest;
};

/**
 * The raise record a mode change leaves on a thread:
 *
 * - into Full access: the time now and who raised it (absent when unknown);
 * - Full access set again: the time stays, and a person's set makes the
 *   person the raiser, since they chose it with the cards in front of them;
 * - any other mode: no record.
 */
export const nextFullAccessRaise = (
  thread: Pick<OrchestrationV2AppThread, "runtimeMode" | "fullAccessRaise">,
  runtimeMode: RuntimeMode,
  now: DateTime.Utc,
  raisedBy: CardAnswerProvenance | undefined,
): OrchestrationV2FullAccessRaise | undefined => {
  if (runtimeMode !== "full-access") return undefined;
  if (thread.runtimeMode !== "full-access")
    return raisedBy === undefined ? { at: now } : { at: now, by: raisedBy };
  const current = thread.fullAccessRaise;
  if (raisedBy?.presence !== "person" || current?.by?.presence === "person") return current;
  return { at: current?.at ?? now, by: raisedBy };
};

/** A thread after `thread.runtime-mode.set`, with its raise record kept in step. */
export const withRuntimeModeSet = (
  thread: OrchestrationV2AppThread,
  runtimeMode: RuntimeMode,
  now: DateTime.Utc,
  raisedBy: CardAnswerProvenance | undefined,
): OrchestrationV2AppThread => {
  const raise = nextFullAccessRaise(thread, runtimeMode, now, raisedBy);
  const rest = withoutRaise(thread);
  return raise === undefined
    ? { ...rest, runtimeMode, updatedAt: now }
    : { ...rest, runtimeMode, updatedAt: now, fullAccessRaise: raise };
};

/**
 * A new thread's raise record: a thread created in Full access has been in it
 * since its creation, so every card it gets arrives during Full access.
 */
export const withCreationRaise = (thread: OrchestrationV2AppThread): OrchestrationV2AppThread => {
  const rest = withoutRaise(thread);
  return thread.runtimeMode === "full-access"
    ? { ...rest, fullAccessRaise: { at: thread.createdAt } }
    : rest;
};

/** What a card is judged against: the raise of the thread whose mode its prompts run under. */
export interface FullAccessWindow {
  readonly raise: OrchestrationV2FullAccessRaise | undefined;
  /**
   * Where a thread with no record counts from: its creation. Every raise and
   * every creation in Full access since this change leaves a record, so a
   * thread without one was created in its mode (an import) or raised before
   * records existed, when Full access accepted all that waited within its
   * 2-minute sweep. Counting from creation keeps those threads answering
   * prompts left over from before a restart (AC-04).
   */
  readonly unrecordedSince: DateTime.Utc;
}

/** Whether Full access may accept this card as the app (rules 1 and 2 above). */
export const fullAccessMayAccept = (
  request: Pick<OrchestrationV2RuntimeRequest, "createdAt">,
  window: FullAccessWindow,
): boolean =>
  window.raise?.by?.presence === "person" ||
  DateTime.toEpochMillis(request.createdAt) >=
    DateTime.toEpochMillis(window.raise?.at ?? window.unrecordedSince);
