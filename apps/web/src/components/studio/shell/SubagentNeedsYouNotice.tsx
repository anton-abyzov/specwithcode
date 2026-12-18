/**
 * Subagents of the open thread that wait on the person, named above the
 * thread: their cards live in their own transcripts, so each row opens one.
 */
import type { ThreadId } from "@specweave-studio/contracts";
import { HandIcon } from "lucide-react";

import {
  subagentEntryLabel,
  type SubagentAwaitingPerson,
  type SubagentEntry,
} from "../../../studio/threadSubagents";

const NEEDS: Record<SubagentAwaitingPerson, string> = {
  approval: "approval",
  answer: "answer",
  "sign-in": "sign-in",
};

export function SubagentNeedsYouNotice(props: {
  readonly entries: readonly SubagentEntry[] | undefined;
  readonly onPeek: ((threadId: ThreadId) => void) | undefined;
  /** The subagent open in the slide-over: its own card is on screen already. */
  readonly openThreadId?: ThreadId | null;
}) {
  const waiting = (props.entries ?? []).filter(
    (entry) =>
      entry.awaitingPerson !== undefined &&
      entry.leadHandles !== true &&
      entry.childThreadId !== null &&
      entry.childThreadId !== props.openThreadId,
  );
  if (waiting.length === 0 || props.onPeek === undefined) return null;
  const onPeek = props.onPeek;
  return (
    <ul
      className="sws-access-wait-list"
      style={{ flex: "none", margin: "8px 12px" }}
      aria-label="Subagents waiting for you"
      data-subagent-needs-you=""
    >
      {waiting.map((entry) => {
        const title = entry.title.trim() || "A subagent";
        const text = `${title} needs your ${NEEDS[entry.awaitingPerson!]}`;
        return (
          <li key={entry.key} data-subagent-needs-you={entry.childThreadId!}>
            <div className="sws-access-wait" role="group" aria-label={text}>
              <span className="sws-access-wait-tile" aria-hidden>
                <HandIcon />
              </span>
              <span className="sws-access-wait-text">
                <span className="sws-access-wait-title">{text}</span>
                <span className="sws-access-wait-subtitle">{subagentEntryLabel(entry)}</span>
              </span>
              <button
                type="button"
                className="sws-access-wait-open"
                aria-label={`Open subagent ${title}`}
                onClick={() => onPeek(entry.childThreadId!)}
              >
                Open
              </button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
