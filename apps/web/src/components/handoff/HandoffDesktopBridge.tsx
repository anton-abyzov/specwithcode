import { DESKTOP_HANDOFF_MACHINE_ACTION } from "@specweave-studio/contracts";
import { useEffect } from "react";

import { usePrimaryEnvironmentId } from "../../state/environments";
import { awayIntentForMenuAction, requestAway } from "../../studio/awayRequest";
import { onDesktopMenuAction } from "../studio/guidedTour/desktopMenuActions";
import { requestHandOffMachine } from "./HandOffMachineDialog";

/**
 * Desktop menu actions: "Move Running Threads..." opens the dialog. "Leave
 * This Machine..." and "Bring Work Back", from the File menu or the tray, open
 * the Away dialog. The Mac going to sleep is not an action: it moves nothing.
 */
export function HandoffDesktopBridge() {
  const environmentId = usePrimaryEnvironmentId();
  useEffect(() => {
    const unsubscribe = onDesktopMenuAction(window.desktopBridge, (action) => {
      const intent = awayIntentForMenuAction(action);
      if (intent !== null) requestAway(intent);
    });
    return () => unsubscribe?.();
  }, []);
  useEffect(() => {
    if (environmentId === null) return;
    const unsubscribe = onDesktopMenuAction(window.desktopBridge, (action) => {
      if (action === DESKTOP_HANDOFF_MACHINE_ACTION) requestHandOffMachine(environmentId);
    });
    return () => unsubscribe?.();
  }, [environmentId]);
  return null;
}
