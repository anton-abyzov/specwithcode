import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import type * as Stream from "effect/Stream";

export type ConnectionWakeup =
  | "application-active"
  | "application-active-probe"
  | "application-active-reconnect"
  // A desktop window came back from being hidden or occluded. Its socket stayed
  // live in the background, so probing catches silently dead remote sockets and
  // route/backoff checks still run, without forcing healthy shells and open
  // threads to resubscribe and flash "Syncing...".
  | "desktop-window-active"
  | "credentials-changed"
  // The device moved to a different network (another Wi-Fi, Wi-Fi to
  // cellular) while staying online. Saved routes may have changed reach.
  | "network-changed"
  // The person is looking at the app again (a window took focus, or a
  // desktop window came back after a brief hide). It brings forward a
  // pending retry only to this machine's server or a machine connected
  // recently; a live session is neither probed nor resubscribed, so it
  // costs nothing while connected.
  | "retry-hint"
  // A page showing a machine offline asks its connection to try again (its
  // "Try again" button, and a slow timer while the notice shows). A pending
  // retry runs now, on the same rung of the ladder.
  | "retry-requested"
  // The desktop's own backend answers again after a restart. Only a
  // connection to this machine reconnects; remote ones ignore it.
  | "local-backend-ready";

function isApplicationActiveWakeup(reason: ConnectionWakeup): boolean {
  return (
    reason === "application-active" ||
    reason === "application-active-probe" ||
    reason === "application-active-reconnect" ||
    reason === "desktop-window-active"
  );
}

/**
 * A window took focus or came back into view. It says the person is looking,
 * not that a failing machine may answer now, so it does not end a retry wait
 * to another machine on its own (see `waitForRetrySignal` in supervisor.ts).
 */
export function isFocusWakeup(reason: ConnectionWakeup): boolean {
  return (
    reason === "retry-hint" || reason === "desktop-window-active" || reason === "application-active"
  );
}

/** A page asked for one more attempt now. */
export function isRetryRequest(reason: ConnectionWakeup): boolean {
  return reason === "retry-requested";
}

/** A wakeup that concerns only a connection to this machine. */
export function isLocalBackendWakeup(reason: ConnectionWakeup): boolean {
  return reason === "local-backend-ready";
}

/**
 * Conditions changed enough that a pending retry should run now, from the
 * first rung. The supervisor handles focus wakeups (`isFocusWakeup`) before
 * asking this while it waits to retry.
 */
export function resetsRetryBackoff(reason: ConnectionWakeup): boolean {
  return (
    isApplicationActiveWakeup(reason) ||
    reason === "network-changed" ||
    reason === "retry-hint" ||
    isLocalBackendWakeup(reason)
  );
}

/** Whether a live session should look for a better route after this wakeup. */
export function checksBetterRoute(reason: ConnectionWakeup): boolean {
  return isApplicationActiveWakeup(reason) || reason === "network-changed";
}

// A long resume replaces the session, and the new session subscribes on its own.
// A desktop window returning from occlusion probes the live socket and only
// resubscribes if the probe fails and replaces the session.
export function shouldResubscribeAfterWakeup(reason: ConnectionWakeup): boolean {
  return reason === "application-active" || reason === "application-active-probe";
}

export class ConnectionWakeups extends Context.Service<
  ConnectionWakeups,
  {
    readonly changes: Stream.Stream<ConnectionWakeup>;
  }
>()("@specweave-studio/client-runtime/connection/wakeups/ConnectionWakeups") {}

const make = (service: ConnectionWakeups["Service"]) => ConnectionWakeups.of(service);

export const layer = (service: ConnectionWakeups["Service"]) =>
  Layer.succeed(ConnectionWakeups, make(service));
