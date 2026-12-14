import {
  reportBlockerSource,
  reportBlockerVerdict,
  reportWaitReason,
} from "@specweave-studio/shared/reportDocument";

/**
 * Reports from this moment on keep their open decision across later turns.
 * An older report follows the rule it was written under (any later message
 * ended it), so a decision that was relayed and settled long ago does not
 * come back as waiting on the person.
 */
export const REPORT_BLOCKER_CARRY_SINCE = "2026-12-10T00:00:00.000Z";

interface ReportedBlockerInput {
  /** The thread's newest finished assistant message. */
  readonly latest: {
    readonly text: string;
    readonly reportedAt: string;
  } | null;
  /**
   * The newest finished assistant message created since
   * REPORT_BLOCKER_CARRY_SINCE whose text has a Blockers part.
   */
  readonly verdictReport: { readonly text: string; readonly reportedAt: string } | null;
  /** The newest user-role message, whoever sent it. */
  readonly latestUserMessageAt: string | null;
  /** When the person last dismissed the thread's open decision. */
  readonly dismissedAt: string | null;
  /**
   * False for a thread whose report an agent reads (reportGoesToParentAgent):
   * nobody can dismiss its blocker and no note asks it for a verdict, so it
   * ends at the next message, as it always did, and the thread can settle.
   */
  readonly carries: boolean;
  /**
   * True for a project coordinator. Its Blockers part that links a thread
   * points at an ask that thread holds, so it is never the coordinator's own
   * decision: the person answers it there, and a copy here would stay open
   * after they did (1863).
   */
  readonly coordinator?: boolean | undefined;
}

const THREAD_LINK = /studio:\/\/thread\/[^)\s]/u;

/**
 * A project's default coordinator, by its ID. One under a custom
 * coordinatorThreadId is not known here, as in reportGoesToParentAgent.
 */
export const isCoordinatorThread = (threadId: string): boolean =>
  threadId.startsWith("project-coordinator:");

/**
 * Whether a report's Blockers part links a thread: on a coordinator it then
 * passes on that thread's ask instead of asking its own. Read from the part
 * as written, since the verdict text is plain and cut short, and from that
 * part alone: a thread linked elsewhere in the report is not what it asks.
 */
export function blockerPointsAtThread(reportText: string): boolean {
  const part = reportBlockerSource(reportText);
  return part !== null && THREAD_LINK.test(part);
}

const atOrAfter = (later: string | null, earlier: string): boolean =>
  later !== null && Date.parse(later) >= Date.parse(earlier);

/**
 * The decision a thread still waits on the person for, or null.
 *
 * A report's Blockers part opens it. It stays open through every later turn
 * whose reports have no Blockers part, whoever sent the message that started
 * the turn: a coordinator's side question, a worker's wake and the person's
 * own question back all leave the decision unanswered. It ends when a later
 * report gives its own verdict (new text replaces it, "none" closes it) or
 * when the person dismisses it. A blocker that names a wait on something
 * else (CI, a review, other threads) still ends at the next message, which is
 * what it waited for. A coordinator's blocker that links a thread never
 * opens one: the linked thread holds that ask.
 */
export function reportedBlockerState(input: ReportedBlockerInput): string | null {
  if (input.verdictReport !== null) {
    const verdict = reportBlockerVerdict(input.verdictReport.text);
    if (verdict !== null) {
      if (verdict.kind === "none") return null;
      if (input.coordinator === true && blockerPointsAtThread(input.verdictReport.text))
        return null;
      if (atOrAfter(input.dismissedAt, input.verdictReport.reportedAt)) return null;
      // A blocker that does not carry ends at the next message, and also
      // when the turn's own later report says nothing of it, as it did when
      // only the newest report was read.
      if (!input.carries || reportWaitReason(verdict.text) !== null) {
        if (atOrAfter(input.latestUserMessageAt, input.verdictReport.reportedAt)) return null;
        const latest = input.latest;
        if (
          latest !== null &&
          (latest.reportedAt !== input.verdictReport.reportedAt ||
            latest.text !== input.verdictReport.text)
        )
          return null;
      }
      return verdict.text;
    }
  }
  // No stored verdict: a report from before the carry began, or one written
  // before this build stored verdicts. Either follows the rule it was written
  // under, read from the newest message alone.
  const latest = input.latest;
  if (latest === null) return null;
  if (atOrAfter(input.latestUserMessageAt, latest.reportedAt)) return null;
  if (atOrAfter(input.dismissedAt, latest.reportedAt)) return null;
  const verdict = reportBlockerVerdict(latest.text);
  if (verdict?.kind !== "open") return null;
  if (input.coordinator === true && blockerPointsAtThread(latest.text)) return null;
  return verdict.text;
}

/**
 * The value stored beside a finished assistant message: its Blockers verdict,
 * if it has one. A coordinator's pointer at another thread's ask has none: it
 * says nothing of the coordinator's own decision, so it must not replace an
 * earlier one as the newest verdict, nor close it.
 */
export function storedBlockerVerdict(message: {
  readonly role: string;
  readonly streaming: boolean;
  readonly text: string;
  readonly threadId?: string | undefined;
}): "open" | "none" | null {
  if (message.role !== "assistant" || message.streaming) return null;
  const kind = reportBlockerVerdict(message.text)?.kind ?? null;
  if (
    kind === "open" &&
    message.threadId !== undefined &&
    isCoordinatorThread(message.threadId) &&
    blockerPointsAtThread(message.text)
  )
    return null;
  return kind;
}
