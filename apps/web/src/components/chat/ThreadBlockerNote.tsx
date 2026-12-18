import { useTx } from "../../i18n";
import { HandIcon } from "lucide-react";
import { useState } from "react";

import { InlineButton } from "../ui/button";

/**
 * Long notes start folded to one line, or two when the actions sit below
 * the text in a narrow pane.
 */
const CLAMP_AFTER_CHARS = 90;

/**
 * Shown in the thread header or just above the coordinator composer.
 * Lists say Blocked from the same value, so the thread always shows why.
 * The note sits in the banner lane that overlays the timeline, so its
 * background must be opaque: a see-through tint lets scrolled rows show
 * through and overlap its text.
 */
export function ThreadBlockerNote({
  blocker,
  decision = false,
  onDismiss,
}: {
  blocker: string;
  /**
   * The blocker is a decision the person owes, which stays through later
   * turns, so it reads "Waiting on you". Anything else reads "Blocked".
   */
  decision?: boolean;
  /**
   * Closes a decision the person no longer owes: they answered it elsewhere
   * or dropped it. Without it the note has no button, as for a wait the
   * thread itself ends.
   */
  onDismiss?: (() => void) | undefined;
}) {
  const tx = useTx();
  const long = blocker.length > CLAMP_AFTER_CHARS;
  const [expanded, setExpanded] = useState(false);
  const clamped = long && !expanded;
  return (
    <section
      className="@container pointer-events-auto flex items-start gap-2 rounded-xl border border-warning/40 lane-surface px-3 py-1.5 text-sm shadow-xs [--lane-tint:color-mix(in_srgb,var(--warning)_8%,transparent)] dark:[--lane-tint:color-mix(in_srgb,var(--warning)_16%,transparent)]"
      aria-label={decision ? tx("Waiting on you") : tx("Blocked")}
      data-thread-blocker
    >
      <HandIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-warning-foreground" />
      <div className="flex min-w-0 flex-1 flex-col items-start gap-1 @md:flex-row @md:gap-2">
        <p
          className={`w-full min-w-0 wrap-anywhere text-foreground/90 @md:flex-1 ${clamped ? "line-clamp-2 @md:line-clamp-1" : "max-h-[40vh] overflow-y-auto"}`}
          data-thread-blocker-text
        >
          <span className="font-medium text-warning-foreground">
            {decision ? tx("Waiting on you:") : tx("Blocked:")}{" "}
          </span>
          {blocker}
        </p>
        {long || onDismiss ? (
          <span className="flex flex-wrap gap-x-3 gap-y-1 text-xs @md:mt-0.5 @md:shrink-0">
            {long ? (
              <InlineButton
                tone="muted"
                aria-expanded={expanded}
                onClick={() => setExpanded((value) => !value)}
              >
                {expanded ? tx("Show less") : tx("Show more")}
              </InlineButton>
            ) : null}
            {onDismiss ? (
              <InlineButton tone="muted" onClick={onDismiss} data-thread-blocker-dismiss>
                {tx("Dismiss")}
              </InlineButton>
            ) : null}
          </span>
        ) : null}
      </div>
    </section>
  );
}
