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
 * decides a mode change, `withRuntimeModeSet`, and at creation. "Arrived
 * during Full access" is decided by persisted order, not wall time: the raise
 * lists the cards waiting when it was applied (`pendingAtRaise`), so a card
 * recorded in the same millisecond, or a clock stepped back, changes nothing.
 *
 * @module FullAccessRaise
 */
import type {
  CardAnswerProvenance,
  OrchestrationV2AppThread,
  OrchestrationV2FullAccessRaise,
  OrchestrationV2RuntimeRequest,
  RuntimeMode,
  RuntimeRequestId,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";

const withoutRaise = (
  thread: OrchestrationV2AppThread,
): Omit<OrchestrationV2AppThread, "fullAccessRaise"> => {
  const { fullAccessRaise: _dropped, ...rest } = thread;
  return rest;
};

/** Whether this mode change takes a thread into Full access, so it must list its waiting cards. */
export const entersFullAccess = (
  thread: Pick<OrchestrationV2AppThread, "runtimeMode">,
  runtimeMode: RuntimeMode,
): boolean => runtimeMode === "full-access" && thread.runtimeMode !== "full-access";

/**
 * The raise record a mode change leaves on a thread:
 *
 * - into Full access: the time now, who raised it (absent when unknown) and
 *   the cards waiting at that moment (`pendingAtRaise`, see `entersFullAccess`);
 * - Full access set again: the time and the list stay, and a person's set
 *   makes the person the raiser, since they chose it with the cards in front
 *   of them;
 * - any other mode: no record.
 */
export const nextFullAccessRaise = (
  thread: Pick<OrchestrationV2AppThread, "runtimeMode" | "fullAccessRaise">,
  runtimeMode: RuntimeMode,
  now: DateTime.Utc,
  raisedBy: CardAnswerProvenance | undefined,
  pendingAtRaise?: ReadonlyArray<RuntimeRequestId>,
): OrchestrationV2FullAccessRaise | undefined => {
  if (runtimeMode !== "full-access") return undefined;
  if (entersFullAccess(thread, runtimeMode))
    return {
      at: now,
      ...(raisedBy === undefined ? {} : { by: raisedBy }),
      ...(pendingAtRaise === undefined ? {} : { pendingAtRaise }),
    };
  const current = thread.fullAccessRaise;
  if (raisedBy?.presence !== "person" || current?.by?.presence === "person") return current;
  return { ...current, at: current?.at ?? now, by: raisedBy };
};

/** A thread after `thread.runtime-mode.set`, with its raise record kept in step. */
export const withRuntimeModeSet = (
  thread: OrchestrationV2AppThread,
  runtimeMode: RuntimeMode,
  now: DateTime.Utc,
  raisedBy: CardAnswerProvenance | undefined,
  pendingAtRaise?: ReadonlyArray<RuntimeRequestId>,
): OrchestrationV2AppThread => {
  const raise = nextFullAccessRaise(thread, runtimeMode, now, raisedBy, pendingAtRaise);
  const rest = withoutRaise(thread);
  return raise === undefined
    ? { ...rest, runtimeMode, updatedAt: now }
    : { ...rest, runtimeMode, updatedAt: now, fullAccessRaise: raise };
};

/**
 * A new thread's raise record: a thread created in Full access has been in it
 * since its creation, so every card it gets arrives during Full access. A new
 * thread has no card waiting, so its list is empty.
 */
export const withCreationRaise = (thread: OrchestrationV2AppThread): OrchestrationV2AppThread => {
  const rest = withoutRaise(thread);
  return thread.runtimeMode === "full-access"
    ? { ...rest, fullAccessRaise: { at: thread.createdAt, pendingAtRaise: [] } }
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

/**
 * Whether Full access may accept this card as the app (rules 1 and 2 above).
 *
 * A card listed as waiting at the raise stays with the person; any other card
 * arrived after it. A raise recorded before the list existed counts only cards
 * created strictly after it, so a tie stays with the person.
 */
export const fullAccessMayAccept = (
  request: Pick<OrchestrationV2RuntimeRequest, "id" | "createdAt">,
  window: FullAccessWindow,
): boolean => {
  const raise = window.raise;
  if (raise?.by?.presence === "person") return true;
  const createdAt = DateTime.toEpochMillis(request.createdAt);
  if (raise === undefined) return createdAt >= DateTime.toEpochMillis(window.unrecordedSince);
  if (raise.pendingAtRaise !== undefined) return !raise.pendingAtRaise.includes(request.id);
  return createdAt > DateTime.toEpochMillis(raise.at);
};
