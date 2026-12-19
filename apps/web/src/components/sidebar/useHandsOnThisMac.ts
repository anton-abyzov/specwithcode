import { isThisMachineTarget } from "../../connection/desktopLocal";
import { usePrimaryEnvironment } from "../../state/environments";
import { readLiveAgentBridge } from "../settings/liveAgentBridge";

/** Only the Mac app showing its own machine can start a session. */
export function useHandsOnThisMac(): boolean {
  const primary = usePrimaryEnvironment();
  return (
    !!readLiveAgentBridge() &&
    primary?.entry?.target._tag === "PrimaryConnectionTarget" &&
    isThisMachineTarget(primary.entry)
  );
}
