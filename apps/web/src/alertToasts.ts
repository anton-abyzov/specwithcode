/**
 * Needs-you toasts shown in this window. They have no timeout, so the person
 * sees the question in the window they are using even if they look away for a
 * while; they close once the question is answered or withdrawn, or the thread
 * is opened. Kept apart from system notifications, which drive the dock badge
 * and are cleared whenever the window takes focus.
 *
 * @module alertToasts
 */

export interface AlertToastRegistry {
  /**
   * Records a thread's toast, closing the one it shows already for the same
   * request family, if any. A host and its subagents share one tag, so a
   * subagent's request never closes the host's toast for another one.
   */
  readonly remember: (
    tag: string,
    actionKey: string | null,
    toastId: string,
    family?: string,
  ) => void;
  /**
   * Closes a thread's toasts. With an action key, only the toast raised for
   * that action, so a newer question's toast survives the older one's end.
   */
  readonly withdraw: (tag: string, actionKey?: string | null) => void;
}

interface ShownToast {
  readonly toastId: string;
  readonly actionKey: string | null;
}

export function createAlertToastRegistry(close: (toastId: string) => void): AlertToastRegistry {
  const shown = new Map<string, Map<string, ShownToast>>();
  return {
    remember: (tag, actionKey, toastId, family = "") => {
      const families = shown.get(tag) ?? new Map<string, ShownToast>();
      const previous = families.get(family);
      if (previous && previous.toastId !== toastId) close(previous.toastId);
      families.set(family, { toastId, actionKey });
      shown.set(tag, families);
    },
    withdraw: (tag, actionKey) => {
      const families = shown.get(tag);
      if (!families) return;
      for (const [family, current] of families) {
        if (actionKey !== undefined && current.actionKey !== actionKey) continue;
        families.delete(family);
        close(current.toastId);
      }
      if (families.size === 0) shown.delete(tag);
    },
  };
}
