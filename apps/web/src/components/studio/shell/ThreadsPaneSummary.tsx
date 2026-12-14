import type { EnvironmentId, ThreadId } from "@specweave-studio/contracts";
import type { AttentionReason } from "@specweave-studio/shared/projectAttention";

import { needsYouOpeners, type HeaderAsks } from "./ThreadsPaneAskPills";

/**
 * Which thread each pane's needs-you figure opens next. Kept outside the component:
 * opening a thread replaces the pane, and the next press must still move on.
 */
const nextByScope = new Map<string, number>();

/** Where the working figures start: " · 2 working" or " · 1 waiting on threads". */
const MOVING = / · (?=\d+ (?:working|waiting on ))/u;

/** The summary line cut into what needs the person and what is moving. */
export function summaryFigures(text: string): { lead: string; moving: string } {
  const cut = text.search(MOVING);
  return cut < 0
    ? { lead: text, moving: "" }
    : { lead: text.slice(0, cut), moving: text.slice(cut + 3) };
}

/**
 * The pane's summary line with its figures as buttons (increment 1863): the needs-you
 * figure opens the first thread that needs the person, then the next on each press, and
 * the working figures show the working threads. With nothing to open it is plain text.
 */
export function ThreadsPaneSummary(props: {
  /** The whole line. */
  text: string;
  /** Keeps the place between presses: the pane's project. */
  scope: string;
  /** A project that alerts for nothing: the line says so and opens nothing. */
  plain?: boolean | undefined;
  asks: HeaderAsks;
  /** Whether the list below has a Working group to show. */
  workingListed: boolean;
  onOpen: (id: ThreadId, environmentId?: EnvironmentId) => void;
  onOpenAction: (id: ThreadId, environmentId: EnvironmentId, reason: AttentionReason) => void;
}) {
  if (props.plain) return <>{props.text}</>;
  // One opener per thread that needs the person, in the order the pills show them.
  const needsYou = needsYouOpeners(props.asks, props.onOpen, props.onOpenAction);
  const { lead, moving } = summaryFigures(props.text);
  return (
    <>
      {needsYou.length > 0 ? (
        <button
          type="button"
          className="sws-threads-figure"
          data-figure="needs-you"
          title="Open the next one"
          onClick={() => {
            const at = nextByScope.get(props.scope) ?? 0;
            nextByScope.set(props.scope, at + 1);
            needsYou[at % needsYou.length]!();
          }}
        >
          {lead}
        </button>
      ) : (
        lead
      )}
      {moving ? " · " : null}
      {moving && props.workingListed ? (
        <button
          type="button"
          className="sws-threads-figure"
          data-figure="working"
          onClick={() =>
            document.getElementById("sws-threads-working")?.scrollIntoView({ block: "nearest" })
          }
        >
          {moving}
        </button>
      ) : (
        moving
      )}
    </>
  );
}
