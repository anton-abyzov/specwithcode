/**
 * The highlighted block on a Needs you card and in its increment view: what
 * the work waits on the person for, in the question's own words, how to
 * resolve it, and the button that opens the thread where the question card
 * is answered. The card shows the most pressing wait; the view lists each
 * waiting thread.
 */
import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";
import { BellRingIcon } from "lucide-react";

import type { BoardWait } from "../../../studio/boardNeedsYou";

export interface BoardNeedsYouEntry {
  readonly thread: EnvironmentThreadShell;
  readonly wait: BoardWait;
}

export function BoardNeedsYouBlock(props: {
  /** Waiting threads, most pressing first (`boardCardWaits`). */
  entries: ReadonlyArray<BoardNeedsYouEntry>;
  /** `card`: the first wait only, with a count of the rest. `view`: every wait. */
  place: "card" | "view";
  onOpenThread: (thread: EnvironmentThreadShell) => void;
}) {
  const shown = props.place === "card" ? props.entries.slice(0, 1) : props.entries;
  const rest = props.entries.length - shown.length;
  if (shown.length === 0) return null;
  return (
    <div
      className="sws-board-needs-you"
      data-place={props.place}
      role="group"
      aria-label="Needs you"
    >
      <strong className="sws-board-needs-you-title">
        <BellRingIcon aria-hidden />
        Needs you
      </strong>
      <ul className="sws-board-needs-you-list">
        {shown.map(({ thread, wait }) => (
          <li key={`${thread.environmentId}:${thread.id}`} data-reason={wait.reason}>
            <p className="sws-board-needs-you-what">
              <strong>{wait.what}</strong>
              {props.place === "view" ? <span> in {thread.title}</span> : null}
            </p>
            {wait.detail ? <p className="sws-board-needs-you-detail">{wait.detail}</p> : null}
            <p className="sws-board-needs-you-how">{wait.how}</p>
            <button
              type="button"
              className="sws-board-action sws-board-needs-you-action"
              aria-label={
                wait.action === "Open thread"
                  ? `Open thread ${thread.title}`
                  : `${wait.action} in thread ${thread.title}`
              }
              onClick={() => props.onOpenThread(thread)}
            >
              {wait.action}
            </button>
          </li>
        ))}
      </ul>
      {rest > 0 ? (
        <p className="sws-board-needs-you-more">
          {rest === 1 ? "1 more thread waits" : `${rest} more threads wait`} on you. Open the card
          to see {rest === 1 ? "it" : "them"}.
        </p>
      ) : null}
    </div>
  );
}
