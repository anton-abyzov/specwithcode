/**
 * "Approve from <this machine>" beside a device code (1724). A cloud VM or SSH
 * host in this machine's fleet has no screen to type the code on, so this
 * machine's server forwards the code there with its own fleet key. Kept out of
 * inlineApprovalCode so the cards that show a code stay light on imports.
 */
import { AuthAccessWriteScope, type EnvironmentId } from "@specweave-studio/contracts";
import { useRef, useState } from "react";

import { environmentCatalog } from "../../connection/catalog";
import { useTx } from "../../i18n";
import { useEnvironment, usePrimaryEnvironmentId } from "../../state/environments";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { approveDeviceOnFleetMachine, usePrimaryFleetSnapshot } from "../../studio/fleet";
import { Button } from "../ui/button";

type Outcome =
  | { readonly kind: "idle" }
  | { readonly kind: "busy" }
  | { readonly kind: "approved" }
  | { readonly kind: "said"; readonly text: string };

export function ApproveFromFleetMachine({
  environmentId,
  machine,
  code,
}: {
  /** The machine waiting for this device's code. */
  environmentId: EnvironmentId;
  machine: string;
  code: string;
}) {
  const tx = useTx();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const local = useEnvironment(primaryEnvironmentId);
  const fleet = usePrimaryFleetSnapshot(primaryEnvironmentId);
  const canManage = useEnvironmentScope(primaryEnvironmentId, AuthAccessWriteScope);
  const retry = useAtomCommand(environmentCatalog.retryNow, { reportFailure: false });
  const [outcome, setOutcome] = useState<Outcome>({ kind: "idle" });
  // A new code is a new request: what was said about the last one no longer holds.
  const [shownFor, setShownFor] = useState(code);
  // The code on screen now: an answer about an older code is dropped.
  const currentCode = useRef(code);
  currentCode.current = code;
  if (shownFor !== code) {
    setShownFor(code);
    setOutcome({ kind: "idle" });
  }
  const target =
    primaryEnvironmentId === null || environmentId === primaryEnvironmentId
      ? undefined
      : fleet?.machines.find((entry) => entry.environmentId === environmentId);
  if (!target || !canManage || primaryEnvironmentId === null) return null;
  const here = local?.label ?? tx("this machine");

  const approve = async () => {
    setOutcome({ kind: "busy" });
    const asked = code;
    try {
      const answer = await approveDeviceOnFleetMachine(primaryEnvironmentId, {
        machineId: target.id,
        code: asked,
      });
      if (currentCode.current !== asked) return;
      if (answer.status === "approved") {
        setOutcome({ kind: "approved" });
        // Ask again now instead of waiting for the next beat.
        void retry(environmentId);
        return;
      }
      setOutcome({
        kind: "said",
        text:
          answer.status === "not-found"
            ? tx("{machine} no longer waits on this code. Wait for a new code, then try again.", {
                machine,
              })
            : answer.status === "paused"
              ? tx(
                  "{machine} paused approvals after too many wrong codes. Wait a few minutes, then try again.",
                  { machine },
                )
              : tx("{machine} cannot approve its own code.", { machine }),
      });
    } catch (error) {
      if (currentCode.current !== asked) return;
      setOutcome({
        kind: "said",
        text: error instanceof Error ? error.message : tx("Could not approve this device."),
      });
    }
  };

  return (
    <div className="mt-3 space-y-1.5" data-approve-from-fleet={target.id}>
      <Button
        size="sm"
        disabled={outcome.kind === "busy" || outcome.kind === "approved"}
        onClick={() => void approve()}
      >
        {outcome.kind === "busy"
          ? tx("Approving…")
          : tx("Approve from {machine}", { machine: here })}
      </Button>
      {outcome.kind === "approved" ? (
        <p className="text-xs text-muted-foreground" data-approve-from-fleet-done="">
          {tx("{machine} approved this device. Connecting…", { machine })}
        </p>
      ) : outcome.kind === "said" ? (
        <p role="alert" className="text-xs text-destructive-foreground">
          {outcome.text}
        </p>
      ) : null}
    </div>
  );
}
