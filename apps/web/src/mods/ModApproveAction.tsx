/**
 * The Approve press for a mod in Settings > Mods, and what a window that may
 * not approve shows instead.
 *
 * Only a person's own session approves a mod. The machine says who this
 * window's session counts as; a session it counts as code (a window opened
 * with the service's startup link, for one) would be refused, so it reads
 * where to approve and gets no working button.
 */
import type { CardAnswerPresence } from "@specweave-studio/contracts";

import { Button } from "../components/ui/button";
import { useTx } from "../i18n";

/**
 * Whether this window's Approve would be refused. Unknown presence (not loaded
 * yet, or a service from before it was reported) does not block: the machine
 * itself still refuses a session that is not a person's.
 */
export function modApproveBlocked(presence: CardAnswerPresence | null | undefined): boolean {
  return presence != null && presence !== "person";
}

export function ModApproveAction(props: {
  readonly blocked: boolean;
  readonly onApprove: () => void;
}) {
  const tx = useTx();
  return (
    <>
      {props.blocked ? (
        <span role="note" data-mod-approve-blocked="" className="text-muted-foreground text-xs">
          {tx(
            "Only a person can approve a mod, and this window does not count as one. Approve it in the SpecWithCode desktop app on this machine, or pair this window or a phone with it first.",
          )}
        </span>
      ) : null}
      <Button disabled={props.blocked} onClick={props.onApprove}>
        {tx("Approve")}
      </Button>
    </>
  );
}
