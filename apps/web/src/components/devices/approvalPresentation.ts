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
let owner: symbol | null = null;
export function useApprovalSlot(key: string | null) {
  const [token] = useState(() => Symbol());
  const [selected, select] = useState(false);
  const open = key !== null;
  // Keep the dialog (and any in-flight action) mounted across changes to this
  // host's list. Only the code field resets when the requests change.
  useEffect(() => {
    if (!open) return;
    return () => {
      if (owner === token) owner = null;
    };
  }, [open, token]);
  useEffect(() => {
    if (key !== null && owner === null) owner = token;
    select(owner === token);
  }, [key, token]);
  return open && selected;
}
