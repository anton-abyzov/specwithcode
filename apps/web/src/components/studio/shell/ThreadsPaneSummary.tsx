import { useRef } from "react";
import type { EnvironmentId, ThreadId } from "@specweave-studio/contracts";
import type { AttentionReason } from "@specweave-studio/shared/projectAttention";

import { needsYouOpeners, type HeaderAsks } from "./ThreadsPaneAskPills";

/**
 * The pane's summary line with its figures as buttons (increment 1863): the needs-you
 * figure opens the first thread that needs the person, then the next on each press, and
 * the rest of the line shows the working threads. With nothing to open it is plain text.
 */
export function ThreadsPaneSummary(props: {
  /** The whole line, its figures separated by " · ". */
  text: string;
  asks: HeaderAsks;
  /** Whether the list below has a Working group to show. */
  workingListed: boolean;
  onOpen: (id: ThreadId, environmentId?: EnvironmentId) => void;
  onOpenAction: (id: ThreadId, environmentId: EnvironmentId, reason: AttentionReason) => void;
}) {
  // One opener per thread that needs the person, in the order the pills show them.
  const needsYou = needsYouOpeners(props.asks, props.onOpen, props.onOpenAction);
  const next = useRef(0);
  const cut = props.text.indexOf(" · ");
  const lead = cut < 0 ? props.text : props.text.slice(0, cut);
  const rest = cut < 0 ? "" : props.text.slice(cut + 3);
  return (
    <>
      {needsYou.length > 0 ? (
        <button
          type="button"
          className="sws-threads-figure"
          data-figure="needs-you"
          title="Open the next one"
          onClick={() => {
            const open = needsYou[next.current % needsYou.length]!;
            next.current += 1;
            open();
          }}
        >
          {lead}
        </button>
      ) : (
        lead
      )}
      {rest ? " · " : null}
      {rest && props.workingListed ? (
        <button
          type="button"
          className="sws-threads-figure"
          data-figure="working"
          onClick={() =>
            document.getElementById("sws-threads-working")?.scrollIntoView({ block: "nearest" })
          }
        >
          {rest}
        </button>
      ) : (
        rest
      )}
    </>
  );
}
