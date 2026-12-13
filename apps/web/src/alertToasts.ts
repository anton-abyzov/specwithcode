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
  /** Records a thread's toast, closing the one it shows already, if any. */
  readonly remember: (tag: string, actionKey: string | null, toastId: string) => void;
  /**
   * Closes a thread's toast. With an action key, only when the toast was raised
   * for that action, so a newer question's toast survives the older one's end.
   */
  readonly withdraw: (tag: string, actionKey?: string | null) => void;
}

export function createAlertToastRegistry(close: (toastId: string) => void): AlertToastRegistry {
  const shown = new Map<string, { readonly toastId: string; readonly actionKey: string | null }>();
  return {
    remember: (tag, actionKey, toastId) => {
      const previous = shown.get(tag);
      if (previous && previous.toastId !== toastId) close(previous.toastId);
      shown.set(tag, { toastId, actionKey });
    },
    withdraw: (tag, actionKey) => {
      const current = shown.get(tag);
      if (!current) return;
      if (actionKey !== undefined && current.actionKey !== actionKey) return;
      shown.delete(tag);
      close(current.toastId);
    },
  };
}
