import type { EnvironmentId } from "@specweave-studio/contracts";
import { useEffect, useState } from "react";

import { backgroundActivityClientId } from "../../lib/backgroundActivityReporter";
import { isNotificationTarget, readNotificationTarget } from "../../notificationTarget";
import { isNotificationOwner } from "../../threadNotifications";

// The host elects the app. Unlike thread alerts there is no second copy on the
// owner. An older host without an election may interrupt only its own window.
export async function shouldPromptHere(host: EnvironmentId, local: boolean) {
  const read = await readNotificationTarget(host);
  return (
    document.visibilityState === "visible" &&
    document.hasFocus() &&
    isNotificationOwner() &&
    (isNotificationTarget(read, backgroundActivityClientId()) ??
      (local && read.status === "unknown"))
  );
}

// A renderer has several independent host pollers. Only the first may interrupt.
// A concurrent list stays available in Settings instead of opening another modal
// when this one closes. No dismissal or approval is sent for those other hosts.
let occupied = false;
export function useApprovalSlot(key: string | null) {
  const [selected, select] = useState<string | null>(null);
  useEffect(() => {
    if (key === null || occupied) {
      select(null);
      return;
    }
    occupied = true;
    select(key);
    return () => {
      occupied = false;
    };
  }, [key]);
  return key !== null && selected === key;
}
