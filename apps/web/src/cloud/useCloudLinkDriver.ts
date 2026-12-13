import { useAuth } from "@clerk/react";
import type {
  CloudEnvironmentsSnapshot,
  CloudSlotUse,
  EnvironmentId,
} from "@specweave-studio/contracts";
import { useEffect, useRef } from "react";

import { cloudEnvironments } from "../state/cloudEnvironments";
import { useAtomCommand } from "../state/use-atom-command";
import { needsWindowToken } from "./cloudEnvironments.logic";
import { resolveRelayClerkTokenOptions } from "./publicConfig";

/** How often the window hands the server a fresh Connect token while a VM waits. */
const LINK_STEP_EVERY_MS = 40_000;

/**
 * The server holds no Connect sign-in of its own on most desktops: while a VM
 * waits to link or slots wait to be freed, the window hands it a fresh token
 * every 40 seconds. Every mount also reads the slot count. `environmentId` null
 * turns it off.
 */
export function useCloudLinkDriver(
  environmentId: EnvironmentId | null,
  snapshot: CloudEnvironmentsSnapshot | null,
  setSlots: (slots: CloudSlotUse | null) => void,
  refresh: () => void,
) {
  const { getToken, isSignedIn } = useAuth({ treatPendingAsSignedOut: false });
  const linkStep = useAtomCommand(cloudEnvironments.linkStep, { reportFailure: false });
  // Clerk replaces getToken as the session refreshes; the loop reads the latest.
  const getTokenRef = useRef(getToken);
  useEffect(() => {
    getTokenRef.current = getToken;
  }, [getToken]);
  const waiting = snapshot !== null && needsWindowToken(snapshot);
  const waitingId =
    snapshot?.environments.find(
      (entry) =>
        entry.state === "linking" || entry.state === "creating" || entry.state === "waking",
    )?.id ?? null;
  // Slots of destroyed VMs still free with the Hetzner token removed, and a host set up
  // over SSH needs no Hetzner token at all.
  const ready = snapshot !== null && (snapshot.tokenStored || waiting);
  useEffect(() => {
    if (environmentId === null || !ready || isSignedIn !== true) return;
    let cancelled = false;
    const step = async () => {
      const clerkToken = await getTokenRef
        .current(resolveRelayClerkTokenOptions())
        .catch(() => null);
      if (cancelled || !clerkToken) return;
      const result = await linkStep({
        environmentId,
        input: waitingId === null ? { clerkToken } : { id: waitingId, clerkToken },
      });
      if (cancelled || result._tag === "Failure") return;
      setSlots(result.value.slots ?? null);
      if (result.value.outcome === "linked") refresh();
    };
    void step();
    if (!waiting) return () => void (cancelled = true);
    const timer = setInterval(() => void step(), LINK_STEP_EVERY_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [environmentId, ready, isSignedIn, waiting, waitingId, linkStep, setSlots, refresh]);
}
