/**
 * Windows their own module takes down, never the app-wide `destroyAll` (1519 security review
 * round 2). The screen sharing banner must stay until the control helper has exited, which the
 * screen sharing module waits for as it shuts down; destroying it first, as the quit does with
 * every other window, would hide the indicator while input could still be posted.
 */
import type * as Electron from "electron";

const closedByOwner = new WeakSet<Electron.BrowserWindow>();

/** `destroyAll` leaves this window; its owner destroys it. */
export const closeOnlyByOwner = (window: Electron.BrowserWindow): void => {
  closedByOwner.add(window);
};

export const isClosedOnlyByOwner = (window: Electron.BrowserWindow): boolean =>
  closedByOwner.has(window);
