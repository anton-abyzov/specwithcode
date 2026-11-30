import { BACKEND_READY_CHANNEL, SYSTEM_RESUME_CHANNEL } from "../ipc/channels.ts";

/** The part of a window the broadcast needs; a BrowserWindow fits. */
export interface ResumeTarget {
  readonly isDestroyed: () => boolean;
  readonly webContents: { readonly send: (channel: string) => void };
}

/**
 * Tells every window the computer woke from sleep or was unlocked. A socket
 * to another machine opened before the sleep is usually dead without a close
 * event, and a window left in the background gets no focus change to notice:
 * before this, its retry wait (up to ten minutes) ran on after the wake.
 */
export function broadcastSystemResume(windows: ReadonlyArray<ResumeTarget>): number {
  let sent = 0;
  for (const window of windows) {
    // A frame disposed mid-reload checks its connections when it loads again.
    try {
      if (window.isDestroyed()) continue;
      window.webContents.send(SYSTEM_RESUME_CHANNEL);
      sent += 1;
    } catch {
      // Same as above: that window reconnects when it loads.
    }
  }
  return sent;
}

/**
 * Tells every window the local service answers again, so a window waiting for
 * it (the startup gate after an update) tries now instead of at its next retry.
 */
export function broadcastBackendReady(windows: ReadonlyArray<ResumeTarget>): number {
  let sent = 0;
  for (const window of windows) {
    try {
      if (window.isDestroyed()) continue;
      window.webContents.send(BACKEND_READY_CHANNEL);
      sent += 1;
    } catch {
      // That window checks the service when it loads again.
    }
  }
  return sent;
}
