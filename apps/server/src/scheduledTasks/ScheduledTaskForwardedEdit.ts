/**
 * Who a routine change names when a machine that keeps a copy sends it to the
 * routine's runner (1550 AC-10).
 *
 * The sending machine puts its caller's provenance on the save, as an optional
 * field a runner on an older version drops on decode. The runner reads the
 * request under the sending machine's credential, a coordinator principal, and
 * that is code whatever the claim says (AC-02): a person on the sending machine
 * is a person there, not here, and taking the claim at its word would let that
 * machine's code raise a thread here as a person. So a forwarded change always
 * names code from the sending machine, keeping the claim's thread when an
 * agent made it. A forwarded change is a direct edit, judged by
 * `refuseOwnThreadRaise` like code saving here; replication (copies the
 * runner sends its standbys, a move's steps) names no one and is not judged.
 */
import type { CardAnswerProvenance, ScheduledTaskGrantedBy } from "@specweave-studio/contracts";

/** The options the runner passes to the scheduler's own save. */
export interface RoutineUpsertOptions {
  readonly grantedBy?: ScheduledTaskGrantedBy | null | undefined;
  /** Server only: who saved this definition (1550 AC-10). */
  readonly savedBy?: CardAnswerProvenance | undefined;
}

/**
 * What a forwarded change names on the runner. `claimed` is the sending
 * machine's word for its caller, absent from a sender on an older version.
 */
export const forwardedEditProvenance = (
  claimed: CardAnswerProvenance | undefined,
  sourceEnvironmentId: string,
): CardAnswerProvenance => ({
  presence: "code",
  // The sending machine's management key carried it here; the refusal then
  // names this machine, not the sender's label.
  route: "management-key",
  machineId: sourceEnvironmentId,
  ...(claimed?.machineLabel !== undefined && claimed.machineId === sourceEnvironmentId
    ? { machineLabel: claimed.machineLabel }
    : {}),
  ...(claimed?.threadId === undefined ? {} : { threadId: claimed.threadId }),
});
