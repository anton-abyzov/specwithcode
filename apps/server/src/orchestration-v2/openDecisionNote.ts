import type { OrchestrationV2ThreadShell } from "@specweave-studio/contracts";
import { reportWaitReason } from "@specweave-studio/shared/reportDocument";
import { parseStudioThreadHref } from "@specweave-studio/shared/studioThreadLinks";

type ReportingThread = Pick<OrchestrationV2ThreadShell, "lineage"> & {
  readonly creationSource?: OrchestrationV2ThreadShell["creationSource"] | undefined;
};
type DecisionThread = ReportingThread & Pick<OrchestrationV2ThreadShell, "reportedBlocker">;

/**
 * Whether an agent, not the person, reads this thread's report: a
 * provider's own subagent, or a child of a thread that is not a project
 * coordinator. Its parent settles what it asks, so its blocker is never a
 * decision the person owes and never outlives the next message.
 */
export function reportGoesToParentAgent(thread: ReportingThread): boolean {
  if (thread.lineage?.relationshipToParent !== "subagent") return false;
  if (thread.creationSource === "provider") return true;
  const parent = thread.lineage.parentThreadId;
  return typeof parent === "string" && !parent.startsWith("project-coordinator:");
}

/**
 * The decision a thread still shows the person, from its shell: the report
 * blocker, unless it names a wait on something else or the thread's report
 * goes to a parent agent (a provider's own subagent, or a child of a thread
 * that is not a project coordinator), which settles it instead of the person.
 */
export function openDecisionOf(thread: DecisionThread | null | undefined): string | null {
  const blocker = thread?.reportedBlocker?.trim();
  if (!thread || !blocker || reportWaitReason(blocker) !== null) return null;
  return reportGoesToParentAgent(thread) ? null : blocker;
}

/**
 * A message the person sent from their phone through the project's Telegram
 * bot (TelegramChannel): relayed by the server, written by them.
 */
export function sentFromPersonsPhone(messageId: string): boolean {
  return messageId.startsWith("telegram-message:");
}

/**
 * A command or skill line is read by the provider from the start of the
 * text, so nothing may go in front of it. A path such as `/tmp/x` is treated
 * the same way: a missed note costs nothing, a broken command does.
 */
const COMMAND_LINE = /^\s*[/$]/u;

/** The fixed start and end of the open-decision note, so it can be taken off again. */
const NOTE_HEAD =
  "[Persi: this thread still shows the user a decision your earlier report asked for: ";
const NOTE_TAIL =
  ' End your reply with a **Blockers:** paragraph that restates whatever is still unanswered, or "**Blockers:** none" once the user\'s answer settles all of it.]';

/**
 * The provider text with one leading note about the decision the thread
 * still shows the person, so a turn that does not answer it does not drop
 * it: the report must restate what is still open or say none is. An open
 * decision ends only on that verdict or the person's dismissal, so without
 * the note an agent that simply answers the new message would leave it open
 * (correct) and never learn it may close it. Only the text sent to the
 * provider carries the note; the stored message keeps its words.
 */
/** Whether a turn of this thread with this text could get the note at all. */
export function canCarryOpenDecisionNote(thread: ReportingThread, text: string): boolean {
  return !reportGoesToParentAgent(thread) && !COMMAND_LINE.test(text);
}

/** A topic an open decision links, as the decision names it. */
export interface LinkedTopic {
  readonly label: string;
  /** Thread IDs the link may name, most likely first (see parseStudioThreadHref). */
  readonly candidates: readonly string[];
}

const TOPIC_LINK = /\[([^\]\n]{1,200})\]\((studio:\/\/thread\/[^)\s]+)\)/gu;

/**
 * The topics on this machine an open decision links. A coordinator that
 * passes on a worker's question links the worker, so its decision is only as
 * open as that worker's. A link to another machine's thread is left out: its
 * state cannot be read here.
 */
export function linkedTopicsOf(openDecision: string): LinkedTopic[] {
  const topics: LinkedTopic[] = [];
  for (const match of openDecision.matchAll(TOPIC_LINK)) {
    const candidates = parseStudioThreadHref(match[2]!);
    if (candidates === null) continue;
    const label = match[1]!.trim();
    if (label.length === 0) continue;
    if (topics.some((topic) => topic.candidates[0] === candidates[0])) continue;
    topics.push({ label, candidates });
  }
  return topics;
}

/**
 * Whether a linked topic shows the person nothing now: no card, no plan to
 * review, no Blockers part (not even a wait) and no turn running that could
 * ask one. A topic that cannot be read, or whose live copy is elsewhere
 * (handed off to another machine, or moved to another project), is never
 * settled: its stub here says nothing of what the live copy asks.
 */
export function topicShowsNothingOpen(
  shell:
    | (Pick<OrchestrationV2ThreadShell, "activeRunId" | "pendingRuntimeRequest"> &
        Partial<
          Pick<
            OrchestrationV2ThreadShell,
            "hasActionableProposedPlan" | "movedTo" | "executionState"
          >
        > & {
          readonly reportedBlocker?: string | null | undefined;
        })
    | null
    | undefined,
): boolean {
  return (
    shell != null &&
    shell.activeRunId === null &&
    shell.pendingRuntimeRequest === null &&
    shell.hasActionableProposedPlan !== true &&
    shell.movedTo == null &&
    shell.executionState !== "fenced" &&
    !shell.reportedBlocker?.trim()
  );
}

export function withOpenDecisionNote(input: {
  readonly text: string;
  readonly openDecision: string | null;
  /** Whether the person typed the message that starts this turn. */
  readonly sentByPerson: boolean;
  /**
   * Labels of topics the decision links that show the person nothing open
   * now. An agent that passed on a topic's question restates it otherwise,
   * turn after turn, long after the topic was answered (1772).
   */
  readonly settledTopics?: readonly string[];
}): string {
  if (input.openDecision === null || COMMAND_LINE.test(input.text)) return input.text;
  const sender = input.sentByPerson
    ? "The user's message below may answer it, part of it, or something else."
    : "The message below is not from the user, so it is not their answer unless it quotes one.";
  const settled = input.settledTopics ?? [];
  const settledNote =
    settled.length === 0
      ? ""
      : ` Persi shows the user nothing open in ${settled.map((label) => JSON.stringify(label)).join(", ")} now: no open card, no Blockers and no running turn. A question you passed on from ${settled.length === 1 ? "that topic" : "those topics"} is settled: do not ask it again.`;
  const note = `${NOTE_HEAD}${JSON.stringify(input.openDecision)}. It stays open until a report of yours says otherwise.${settledNote} ${sender}${NOTE_TAIL}`;
  return input.text.length === 0 ? note : `${note}\n\n${input.text}`;
}

/**
 * The text without the open-decision note withOpenDecisionNote put in front
 * of it: the words the message itself carries. The decision and the settled
 * labels are JSON strings, so neither can hold the tail unescaped, and the
 * first tail after the head always ends the note.
 */
export function stripOpenDecisionNote(text: string): string {
  if (!text.startsWith(NOTE_HEAD)) return text;
  const tail = text.indexOf(NOTE_TAIL, NOTE_HEAD.length);
  if (tail === -1) return text;
  const rest = text.slice(tail + NOTE_TAIL.length);
  return rest.startsWith("\n\n") ? rest.slice(2) : rest;
}
