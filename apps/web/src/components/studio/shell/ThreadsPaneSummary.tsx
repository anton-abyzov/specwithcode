import type { EnvironmentId, ThreadId } from "@specweave-studio/contracts";
import type { AttentionReason } from "@specweave-studio/shared/projectAttention";

import { needsYouOpeners, type HeaderAsks } from "./ThreadsPaneAskPills";

/**
 * Which thread each pane's needs-you figure opens next. Kept outside the component:
 * opening a thread replaces the pane, and the next press must still move on.
 */
const nextByScope = new Map<string, number>();

/** Where the moving figures start: " · 2 working", " · 1 waiting", or " · 1 waiting on threads". */
const MOVING = / · (?=\d+ (?:working|waiting\b))/u;

/** The summary line cut into what needs the person and what is moving. */
export function summaryFigures(text: string): { lead: string; moving: string } {
  const cut = text.search(MOVING);
  return cut < 0
    ? { lead: text, moving: "" }
    : { lead: text.slice(0, cut), moving: text.slice(cut + 3) };
}

type MovingSegment = {
  readonly text: string;
  readonly target: "working" | "waiting" | null;
};

/** Splits the moving tail into working, waiting, and trailing plain segments. */
export function movingSummarySegments(moving: string): readonly MovingSegment[] {
  if (!moving) return [];
  return moving.split(" · ").map((segment) => {
    if (/^\d+ working\b/u.test(segment)) return { text: segment, target: "working" };
    if (/^\d+ waiting\b/u.test(segment)) return { text: segment, target: "waiting" };
    return { text: segment, target: null };
  });
}

/**
 * The pane's summary line with its figures as buttons (increment 1863): the needs-you
 * figure opens the first thread that needs the person, then the next on each press, and
 * the working/waiting figures scroll to those groups. With nothing to open it is plain text.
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
  /** Whether the list below has a Waiting group to show. */
  waitingListed?: boolean | undefined;
  /** Optional jump handler (used when jumping from Timeline back to List view). */
  onJumpToGroup?: ((group: "Working" | "Waiting") => void) | undefined;
  onOpen: (id: ThreadId, environmentId?: EnvironmentId) => void;
  onOpenAction: (id: ThreadId, environmentId: EnvironmentId, reason: AttentionReason) => void;
}) {
  if (props.plain) return <>{props.text}</>;
  // One opener per thread that needs the person, in the order the pills show them.
  const needsYou = needsYouOpeners(props.asks, props.onOpen, props.onOpenAction);
  const { lead, moving } = summaryFigures(props.text);
  const segments = movingSummarySegments(moving);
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
      {segments.map((segment, index) => {
        const prefix = index === 0 ? " · " : " · ";
        const isWorking = segment.target === "working" && props.workingListed;
        const isWaiting = segment.target === "waiting" && (props.waitingListed ?? false);
        const elementId = isWorking
          ? "sws-threads-working"
          : isWaiting
            ? "sws-threads-waiting"
            : null;
        return (
          <span key={`${segment.target ?? "plain"}-${index}`}>
            {prefix}
            {elementId ? (
              <button
                type="button"
                className="sws-threads-figure"
                data-figure={segment.target}
                onClick={() => {
                  if (props.onJumpToGroup) {
                    props.onJumpToGroup(isWorking ? "Working" : "Waiting");
                    return;
                  }
                  document.getElementById(elementId)?.scrollIntoView({ block: "nearest" });
                }}
              >
                {segment.text}
              </button>
            ) : (
              segment.text
            )}
          </span>
        );
      })}
    </>
  );
}
