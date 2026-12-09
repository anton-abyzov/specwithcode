import type { OrchestrationV2ThreadShell } from "@specweave-studio/contracts";
import { reportWaitReason } from "@specweave-studio/shared/reportDocument";

type DecisionThread = Pick<OrchestrationV2ThreadShell, "reportedBlocker" | "lineage"> & {
  readonly creationSource?: OrchestrationV2ThreadShell["creationSource"] | undefined;
};

/**
 * The decision a thread still shows the person, from its shell: the report
 * blocker, unless it names a wait on something else or the thread's report
 * goes to a parent agent (a provider's own subagent, or a child of a thread
 * that is not a project coordinator), which settles it instead of the person.
 */
export function openDecisionOf(thread: DecisionThread | null | undefined): string | null {
  const blocker = thread?.reportedBlocker?.trim();
  if (!thread || !blocker || reportWaitReason(blocker) !== null) return null;
  if (thread.lineage?.relationshipToParent === "subagent") {
    if (thread.creationSource === "provider") return null;
    const parent = thread.lineage.parentThreadId;
    if (typeof parent === "string" && !parent.startsWith("project-coordinator:")) return null;
  }
  return blocker;
}

/**
 * A command or skill line is read by the provider from the start of the
 * text, so nothing may go in front of it. A path such as `/tmp/x` is treated
 * the same way: a missed note costs nothing, a broken command does.
 */
const COMMAND_LINE = /^\s*[/$]/u;

/**
 * The provider text with one leading note about the decision the thread
 * still shows the person, so a turn that does not answer it does not drop
 * it: the report must restate what is still open or say none is. An open
 * decision ends only on that verdict or the person's dismissal, so without
 * the note an agent that simply answers the new message would leave it open
 * (correct) and never learn it may close it. Only the text sent to the
 * provider carries the note; the stored message keeps its words.
 */
export function withOpenDecisionNote(input: {
  readonly text: string;
  readonly openDecision: string | null;
  /** Whether the person typed the message that starts this turn. */
  readonly sentByPerson: boolean;
}): string {
  if (input.openDecision === null || COMMAND_LINE.test(input.text)) return input.text;
  const sender = input.sentByPerson
    ? "The user's message below may answer it, part of it, or something else."
    : "The message below is not from the user, so it is not their answer unless it quotes one.";
  const note = `[SpecWithCode: this thread still shows the user a decision your earlier report asked for: ${JSON.stringify(input.openDecision)}. It stays open until a report of yours says otherwise. ${sender} End your reply with a **Blockers:** paragraph that restates whatever is still unanswered, or "**Blockers:** none" once the user's answer settles all of it.]`;
  return input.text.length === 0 ? note : `${note}\n\n${input.text}`;
}
